import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.ts';
import { store, type UserRecord } from '../../db/store.ts';
import { issueSessionToken, requireAuth, upsertUserFromClaims } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { authLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const authRouter = Router();

function getFirebaseProjectId(): string | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    if (!raw.projectId || raw.projectId === 'remixed-project-id') return null;
    return raw.projectId;
  } catch {
    return null;
  }
}

function getFirebaseAdminVerifier() {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  return getFirebaseAdminAuth(adminApp);
}

function sanitizeUser(user: UserRecord) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    staffTitle: user.staffTitle,
    emailVerified: user.emailVerified,
    authProvider: user.authProvider,
    createdAt: user.createdAt,
  };
}

const SessionBody = z.object({
  email: z.string().trim().email().optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
});

const GoogleAuthBody = z.object({
  idToken: z.string().min(20).max(8192).optional(),
  email: z.string().trim().email().optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
});

// Direct test-harness session endpoint (strictly disabled outside Vitest test environment)
authRouter.post('/auth/session', validateRequest({ body: SessionBody }), (req, res, next) => {
  if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    next(new ApiError(403, 'SESSION_ENDPOINT_DISABLED', 'Direct session issuance is disabled. Continue with Google.'));
    return;
  }
  const email = (req.body.email ?? config.ownerEmail).toLowerCase();
  const displayName = req.body.displayName ?? (email === config.ownerEmail ? 'Workspace Owner' : 'Team Analyst');
  const user = upsertUserFromClaims(email, displayName);
  const site = store.ensureUserPersonalSite(user);
  store.getUserWorkspace(user.id);
  const token = issueSessionToken(user);
  store.appendAudit(user.id, 'SESSION_ISSUED', `user:${user.id}`, { email: user.email, role: user.role });
  res.json({ token, user: sanitizeUser(user), siteId: site.id });
});

// Continue with Google ONLY (verifies Firebase Google ID token via Admin SDK verifyIdToken; no IAM required)
authRouter.post('/auth/google', authLimiter, validateRequest({ body: GoogleAuthBody }), async (req, res, next) => {
  try {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    const { idToken, email: rawTestEmail, displayName: rawDisplayName } = req.body as z.infer<typeof GoogleAuthBody>;

    let verifiedEmail = '';
    let verifiedName = rawDisplayName?.trim() || '';

    if (idToken) {
      const adminAuth = getFirebaseAdminVerifier();
      if (!adminAuth) {
        throw new ApiError(
          503,
          'GOOGLE_AUTH_UNAVAILABLE',
          'Google Sign-In service is not initialized on the server yet.',
        );
      }
      try {
        const decoded = await adminAuth.verifyIdToken(idToken);
        if (!decoded.email || decoded.email_verified === false) {
          throw new ApiError(401, 'GOOGLE_EMAIL_UNVERIFIED', 'Please choose a verified Google / Gmail account.');
        }
        verifiedEmail = decoded.email.toLowerCase();
        verifiedName =
          (typeof decoded.name === 'string' && decoded.name.trim()) ||
          verifiedName ||
          verifiedEmail.split('@')[0];
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(401, 'INVALID_GOOGLE_TOKEN', 'Google authentication token could not be verified. Please try again.');
      }
    } else if (isTestEnv && rawTestEmail) {
      verifiedEmail = rawTestEmail.toLowerCase();
      verifiedName = verifiedName || (verifiedEmail === config.ownerEmail ? 'Workspace Owner' : verifiedEmail.split('@')[0]);
    } else {
      throw new ApiError(400, 'ID_TOKEN_REQUIRED', 'Please click Continue with Google to sign in.');
    }

    const existing = Array.from(store.users.values()).find((u) => u.email === verifiedEmail);
    const user = existing ?? upsertUserFromClaims(verifiedEmail, verifiedName);
    if (verifiedName) {
      user.displayName = verifiedName;
    }
    if (verifiedEmail === config.ownerEmail) {
      user.role = 'owner';
    } else if (user.role === 'owner') {
      user.role = 'analyst';
    }
    delete user.passwordHash;
    user.emailVerified = true;
    user.authProvider = 'google';
    user.isSeedPlaceholder = false;

    const personalSite = store.ensureUserPersonalSite(user);
    store.getUserWorkspace(user.id);
    const token = issueSessionToken(user);

    store.appendAudit(user.id, 'GOOGLE_SIGNIN_VERIFIED', `user:${user.id}`, {
      email: user.email,
      role: user.role,
    });
    store.persistState();

    res.json({
      token,
      user: sanitizeUser(user),
      siteId: personalSite.id,
    });
  } catch (err) {
    next(err);
  }
});

// Instant Free Workspace (Guest access for shared-link visitors; strictly scoped to personal analyst site)
authRouter.post('/auth/guest', authLimiter, validateRequest({ body: SessionBody }), (req, res) => {
  const guestSuffix = crypto.randomUUID().slice(0, 8);
  const rawName = (req.body as { displayName?: string } | undefined)?.displayName?.trim();
  const displayName = rawName && rawName.length > 0 ? rawName : `Guest ${guestSuffix.slice(0, 4).toUpperCase()}`;
  const user: UserRecord = {
    id: `usr-guest-${guestSuffix}`,
    email: `guest-${guestSuffix}@workspace.local`,
    displayName,
    role: 'analyst',
    emailVerified: false,
    authProvider: 'guest',
    createdAt: new Date().toISOString(),
  };
  store.users.set(user.id, user);
  const personalSite = store.ensureUserPersonalSite(user);
  store.getUserWorkspace(user.id);
  const token = issueSessionToken(user);
  store.appendAudit(user.id, 'GUEST_WORKSPACE_STARTED', `user:${user.id}`, {
    siteId: personalSite.id,
    role: user.role,
  });
  store.persistState();
  res.json({
    token,
    user: sanitizeUser(user),
    siteId: personalSite.id,
  });
});

// Legacy password/OTP endpoints explicitly retired in favor of Continue with Google ONLY
authRouter.all(['/auth/register', '/auth/login', '/auth/verify-otp'], (_req, _res, next) => {
  next(
    new ApiError(
      410,
      'GOOGLE_AUTH_ONLY',
      'Password and OTP sign-in have been replaced with Continue with Google.',
    ),
  );
});

// Server-side session token revocation on logout
authRouter.post('/auth/logout', requireAuth, (req, res) => {
  if (req.authJti) {
    store.revokedTokenIds.add(req.authJti);
  }
  store.appendAudit(req.user!.id, 'SESSION_REVOKED', `user:${req.user!.id}`, { email: req.user!.email });
  store.persistState();
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const user = req.user!;
  const personalSite = store.ensureUserPersonalSite(user);
  const memberships = store.siteMembers.filter((m) => m.userId === user.id);
  res.json({
    user: sanitizeUser(user),
    memberships,
    defaultSiteId: personalSite.id,
  });
});
