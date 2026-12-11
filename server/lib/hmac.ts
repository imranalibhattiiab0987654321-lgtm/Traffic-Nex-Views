import crypto from 'node:crypto';

export interface NonceStore {
  has(nonce: string, nowMs?: number): boolean;
  add(nonce: string, expiresAtMs: number): void;
}

export class MemoryNonceStore implements NonceStore {
  private readonly nonces = new Map<string, number>();

  has(nonce: string, nowMs: number = Date.now()): boolean {
    for (const [k, exp] of this.nonces.entries()) {
      if (exp <= nowMs) {
        this.nonces.delete(k);
      }
    }
    return this.nonces.has(nonce);
  }

  add(nonce: string, expiresAtMs: number): void {
    this.nonces.set(nonce, expiresAtMs);
  }
}

export function signHmacPayload(secret: string, timestampSec: number, rawBody: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
}

export interface VerifyHmacInput {
  secret: string;
  timestampHeader: string | undefined;
  nonceHeader: string | undefined;
  signatureHeader: string | undefined;
  rawBody: string;
  nonceStore: NonceStore;
  nowMs?: number;
  maxSkewSec?: number;
}

export function verifyHmacRequest(input: VerifyHmacInput): { ok: true } | { ok: false; reason: string } {
  const maxSkewSec = input.maxSkewSec ?? 300;
  const nowMs = input.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  if (!input.timestampHeader || !input.nonceHeader || !input.signatureHeader) {
    return { ok: false, reason: 'Missing required HMAC headers' };
  }
  const ts = Number(input.timestampHeader);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > maxSkewSec) {
    return { ok: false, reason: 'HMAC timestamp outside 5-minute replay window' };
  }
  if (input.nonceHeader.length < 8 || input.nonceHeader.length > 128) {
    return { ok: false, reason: 'Invalid HMAC nonce format' };
  }
  if (input.nonceStore.has(input.nonceHeader, nowMs)) {
    return { ok: false, reason: 'HMAC nonce replay detected' };
  }

  const expected = signHmacPayload(input.secret, ts, input.rawBody);
  const actualBuf = Buffer.from(input.signatureHeader, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: 'HMAC signature mismatch' };
  }

  input.nonceStore.add(input.nonceHeader, (ts + maxSkewSec) * 1000);
  return { ok: true };
}
