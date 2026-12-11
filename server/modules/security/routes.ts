import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { decryptField, encryptField } from '../../lib/crypto.ts';
import { validateAndPinTarget } from '../../lib/ssrf.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireRole } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const securityRouter = Router();

const SsrfTestBody = z.object({
  url: z.string().min(1).max(512),
});

const CreateApiKeyBody = z.object({
  siteId: z.string().default('site-tn-main'),
  name: z.string().min(2).max(60),
  scopes: z.array(z.string()).min(1).max(8),
});

securityRouter.use(['/audit', '/security', '/apikeys'], requireAuth);

securityRouter.get('/audit', (req, res) => {
  const entries =
    req.user!.role === 'owner'
      ? store.auditLog.slice(-50).reverse()
      : store.auditLog
          .filter((e) => e.actorId === req.user!.id)
          .slice(-50)
          .reverse();
  res.json({
    entries,
    verification: store.verifyAuditChain(),
  });
});

securityRouter.get('/audit/verify', (_req, res) => {
  const result = store.verifyAuditChain();
  res.json(result);
});

securityRouter.post('/security/ssrf-test', validateRequest({ body: SsrfTestBody }), async (req, res) => {
  const { url } = req.body as z.infer<typeof SsrfTestBody>;
  try {
    const pinned = await validateAndPinTarget(url);
    res.json({
      allowed: true,
      url: pinned.url.toString(),
      pinnedIp: pinned.pinnedIp,
      family: pinned.family,
      message: 'URL passed SSRF policy and DNS pinning validation',
    });
  } catch (err) {
    res.json({
      allowed: false,
      url,
      reason: err instanceof Error ? err.message : 'Blocked by SSRF policy',
    });
  }
});

securityRouter.post('/security/crypto-selftest', (req, res) => {
  const sample = `tn-selftest-${crypto.randomBytes(8).toString('hex')}`;
  const encrypted = encryptField(sample);
  const decrypted = decryptField(encrypted);
  const chain = store.verifyAuditChain();
  store.appendAudit(req.user!.id, 'SECURITY_SELFTEST_RUN', 'security:crypto', {
    aesMatch: sample === decrypted,
    chainValid: chain.valid,
  });

  res.json({
    aes256GcmPassed: sample === decrypted,
    keyIdPrefix: encrypted.split(':')[0],
    auditChainValid: chain.valid,
    auditEntries: chain.totalEntries,
  });
});

securityRouter.get('/apikeys', (req, res, next) => {
  const siteId = (req.query.siteId as string) || 'site-tn-main';
  const isMember =
    req.user!.role === 'owner' ||
    store.siteMembers.some((m) => m.siteId === siteId && m.userId === req.user!.id);
  if (!isMember) {
    next(new ApiError(403, 'SITE_ACCESS_DENIED', 'Not a member of this site'));
    return;
  }
  const keys = Array.from(store.apiKeys.values())
    .filter((k) => k.siteId === siteId)
    .map(({ keyHash: _kh, encryptedMeta: _em, ...safe }) => safe);
  res.json({ apiKeys: keys });
});

securityRouter.post('/apikeys', requireRole('admin'), validateRequest({ body: CreateApiKeyBody }), (req, res) => {
  const body = req.body as z.infer<typeof CreateApiKeyBody>;
  const rawSecret = `tn_sec_${crypto.randomBytes(20).toString('hex')}`;
  const keyRecord = {
    id: `key-${crypto.randomUUID().slice(0, 8)}`,
    siteId: body.siteId,
    name: body.name,
    prefix: rawSecret.slice(0, 12),
    keyHash: crypto.createHash('sha256').update(rawSecret).digest('hex'),
    encryptedMeta: encryptField(JSON.stringify({ createdBy: req.user!.id, scopes: body.scopes })),
    scopes: body.scopes,
    createdBy: req.user!.id,
    createdAt: new Date().toISOString(),
    revokedAt: null,
  };
  store.apiKeys.set(keyRecord.id, keyRecord);
  store.appendAudit(req.user!.id, 'API_KEY_CREATED', `apikey:${keyRecord.id}`, {
    name: keyRecord.name,
    scopes: keyRecord.scopes,
  });

  res.status(201).json({
    apiKey: {
      id: keyRecord.id,
      siteId: keyRecord.siteId,
      name: keyRecord.name,
      prefix: keyRecord.prefix,
      scopes: keyRecord.scopes,
      createdAt: keyRecord.createdAt,
    },
    plainTextOnce: rawSecret,
  });
});

securityRouter.delete('/apikeys/:keyId', requireRole('admin'), (req, res, next) => {
  const key = store.apiKeys.get(req.params.keyId);
  if (!key) {
    next(new ApiError(404, 'API_KEY_NOT_FOUND', 'API key not found'));
    return;
  }
  key.revokedAt = new Date().toISOString();
  store.appendAudit(req.user!.id, 'API_KEY_REVOKED', `apikey:${key.id}`, { name: key.name });
  res.json({ revoked: true, id: key.id });
});
