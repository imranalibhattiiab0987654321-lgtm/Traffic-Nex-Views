import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.ts';
import { MemoryNonceStore, verifyHmacRequest } from '../lib/hmac.ts';
import { ApiError } from './errors.ts';

export const internalNonceStore = new MemoryNonceStore();

export function requireInternalHmac(req: Request, _res: Response, next: NextFunction): void {
  const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  const result = verifyHmacRequest({
    secret: config.internalHmacSecret,
    timestampHeader: req.header('x-tn-timestamp'),
    nonceHeader: req.header('x-tn-nonce'),
    signatureHeader: req.header('x-tn-signature'),
    rawBody,
    nonceStore: internalNonceStore,
  });

  if (!result.ok) {
    next(new ApiError(401, 'HMAC_VERIFICATION_FAILED', result.reason));
    return;
  }
  next();
}
