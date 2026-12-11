import crypto from 'node:crypto';
import { config } from '../config.ts';

export interface KeyRing {
  activeKeyId: string;
  keys: Record<string, Buffer>;
}

const defaultKeyRing: KeyRing = {
  activeKeyId: config.encryptionKeyId,
  keys: {
    [config.encryptionKeyId]: config.encryptionKey,
  },
};

export function encryptField(plaintext: string, keyRing: KeyRing = defaultKeyRing): string {
  const key = keyRing.keys[keyRing.activeKeyId];
  if (!key || key.length !== 32) {
    throw new Error(`Invalid encryption key for keyId=${keyRing.activeKeyId}`);
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, tag, ciphertext]).toString('base64url');
  return `${keyRing.activeKeyId}:${payload}`;
}

export function decryptField(encoded: string, keyRing: KeyRing = defaultKeyRing): string {
  const parts = encoded.split(':');
  if (parts.length !== 2) {
    throw new Error('Malformed encrypted payload');
  }
  const [keyId, payloadB64] = parts;
  const key = keyRing.keys[keyId];
  if (!key || key.length !== 32) {
    throw new Error(`Unknown or invalid encryption keyId=${keyId}`);
  }
  const combined = Buffer.from(payloadB64, 'base64url');
  if (combined.length < 28) {
    throw new Error('Encrypted payload too short');
  }
  const iv = combined.subarray(0, 12);
  const tag = combined.subarray(12, 28);
  const ciphertext = combined.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
