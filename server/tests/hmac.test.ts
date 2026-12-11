import { describe, expect, it } from 'vitest';
import { MemoryNonceStore, signHmacPayload, verifyHmacRequest } from '../lib/hmac.ts';

describe('HMAC verification & replay protection', () => {
  const secret = 'test-hmac-secret-32-bytes-minimum';

  it('accepts valid signed request and blocks nonce replay', () => {
    const store = new MemoryNonceStore();
    const nowMs = 1_700_000_000_000;
    const ts = Math.floor(nowMs / 1000);
    const body = '{"source":"tick"}';
    const sig = signHmacPayload(secret, ts, body);

    const first = verifyHmacRequest({
      secret,
      timestampHeader: String(ts),
      nonceHeader: 'nonce-12345678',
      signatureHeader: sig,
      rawBody: body,
      nonceStore: store,
      nowMs,
    });
    expect(first.ok).toBe(true);

    const replay = verifyHmacRequest({
      secret,
      timestampHeader: String(ts),
      nonceHeader: 'nonce-12345678',
      signatureHeader: sig,
      rawBody: body,
      nonceStore: store,
      nowMs,
    });
    expect(replay.ok).toBe(false);
  });

  it('rejects timestamps outside 5-minute window', () => {
    const store = new MemoryNonceStore();
    const nowMs = 1_700_000_000_000;
    const staleTs = Math.floor(nowMs / 1000) - 400;
    const body = '{}';
    const sig = signHmacPayload(secret, staleTs, body);

    const res = verifyHmacRequest({
      secret,
      timestampHeader: String(staleTs),
      nonceHeader: 'nonce-stale-1234',
      signatureHeader: sig,
      rawBody: body,
      nonceStore: store,
      nowMs,
    });
    expect(res.ok).toBe(false);
  });
});
