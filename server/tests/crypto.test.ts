import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, type KeyRing } from '../lib/crypto.ts';

describe('AES-256-GCM field encryption', () => {
  const ring1: KeyRing = {
    activeKeyId: 'k1',
    keys: {
      k1: crypto.randomBytes(32),
      k2: crypto.randomBytes(32),
    },
  };

  it('encrypts and decrypts with matching key id', () => {
    const encrypted = encryptField('secret-token-value', ring1);
    expect(encrypted.startsWith('k1:')).toBe(true);
    expect(decryptField(encrypted, ring1)).toBe('secret-token-value');
  });

  it('rejects decryption with wrong key', () => {
    const encrypted = encryptField('secret-token-value', ring1);
    const wrongRing: KeyRing = {
      activeKeyId: 'k1',
      keys: { k1: crypto.randomBytes(32) },
    };
    expect(() => decryptField(encrypted, wrongRing)).toThrow();
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptField('secret-token-value', ring1);
    const parts = encrypted.split(':');
    const tampered = `${parts[0]}:${parts[1].slice(0, -2)}AA`;
    expect(() => decryptField(tampered, ring1)).toThrow();
  });
});
