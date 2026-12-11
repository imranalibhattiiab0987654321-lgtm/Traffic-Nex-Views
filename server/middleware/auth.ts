import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.ts';
import { store, type Role, type UserRecord } from '../db/store.ts';
import { ApiError } from './errors.ts';

declare global {
  namespace Express {
    interface Request {
      user?: UserRecord;
      authJti?: string;
    }
  }
}

interface TokenClaims {
  jti: string;
  sub: string;
  email: string;
  name: string;
  exp: number;
}

export function issueSessionToken(user: Pick<UserRecord, 'id' | 'email' | 'displayName'>): string {
  const claims: TokenClaims = {
    jti: crypto.randomUUID(),
    sub: user.id,
    email: user.email,
    name: user.displayName,
    exp: Math.floor(Date.now() / 1000) + 86400 * 30,
  };
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', config.sessionSigningSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', config.sessionSigningSecret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TokenClaims;
    if (!claims.sub || !claims.email || claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (claims.jti && store.revokedTokenIds.has(claims.jti)) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function upsertUserFromClaims(email: string, displayName: string): UserRecord {
  const normalized = email.trim().toLowerCase();
  const isSoleOwner = normalized === config.ownerEmail;
  for (const existing of store.users.values()) {
    if (existing.email.toLowerCase() === normalized) {
      if (isSoleOwner) {
        existing.role = 'owner';
      } else if (existing.role === 'owner') {
        existing.role = 'analyst';
      }
      return existing;
    }
  }
  const role: Role = isSoleOwner ? 'owner' : 'analyst';
  const user: UserRecord = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    email: normalized,
    displayName: displayName || normalized.split('@')[0],
    role,
    emailVerified: true,
    authProvider: 'google',
    createdAt: new Date().toISOString(),
  };
  store.users.set(user.id, user);
  store.ensureUserPersonalSite(user);
  store.appendAudit(user.id, 'USER_PROVISIONED', `user:${user.id}`, { email: user.email, role: user.role });
  return user;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    next(new ApiError(401, 'UNAUTHORIZED', 'Missing or malformed Authorization: Bearer token'));
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const claims = verifySessionToken(token);
  if (!claims) {
    next(new ApiError(401, 'INVALID_TOKEN', 'Session token is invalid or expired'));
    return;
  }
  const user = store.users.get(claims.sub) ?? upsertUserFromClaims(claims.email, claims.name);
  if (user.email.toLowerCase() === config.ownerEmail) {
    user.role = 'owner';
  } else if (user.role === 'owner') {
    user.role = 'analyst';
  }
  req.user = user;
  req.authJti = claims.jti;
  next();
}
