import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.string().default('http://localhost:3000'),
  OWNER_EMAIL: z.string().email().default('imranaliking1126@gmail.com'),
  GEMINI_API_KEY: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  IPINFO_TOKEN: z.string().optional(),
  FIELD_ENCRYPTION_KEY: z.string().optional(),
  FIELD_ENCRYPTION_KEY_ID: z.string().default('k1'),
  INTERNAL_HMAC_SECRET: z.string().optional(),
  SESSION_SIGNING_SECRET: z.string().optional(),
});

const parsed = EnvSchema.parse(process.env);

function loadOrCreatePersistentSecrets(): {
  encryptionKeyHex: string;
  hmacSecret: string;
  sessionSecret: string;
} {
  if (parsed.NODE_ENV === 'test' || Boolean(process.env.VITEST)) {
    return {
      encryptionKeyHex: crypto.randomBytes(32).toString('hex'),
      hmacSecret: crypto.randomBytes(32).toString('hex'),
      sessionSecret: crypto.randomBytes(32).toString('hex'),
    };
  }
  const dataDir = path.resolve(process.cwd(), '.data');
  const secretsFile = path.join(dataDir, 'secrets.json');
  try {
    if (fs.existsSync(secretsFile)) {
      const saved = JSON.parse(fs.readFileSync(secretsFile, 'utf8')) as Partial<{
        encryptionKeyHex: string;
        hmacSecret: string;
        sessionSecret: string;
      }>;
      if (saved.encryptionKeyHex && saved.hmacSecret && saved.sessionSecret) {
        return {
          encryptionKeyHex: saved.encryptionKeyHex,
          hmacSecret: saved.hmacSecret,
          sessionSecret: saved.sessionSecret,
        };
      }
    }
  } catch {
    // Regenerate below if unreadable
  }

  const fresh = {
    encryptionKeyHex: crypto.randomBytes(32).toString('hex'),
    hmacSecret: crypto.randomBytes(32).toString('hex'),
    sessionSecret: crypto.randomBytes(32).toString('hex'),
  };
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(secretsFile, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  } catch {
    // Ignore read-only filesystem edge cases
  }
  return fresh;
}

const persistedSecrets = loadOrCreatePersistentSecrets();
const ephemeralEncryptionKey = Buffer.from(persistedSecrets.encryptionKeyHex, 'hex');
const ephemeralHmacSecret = persistedSecrets.hmacSecret;
const ephemeralSessionSecret = persistedSecrets.sessionSecret;

function decodeKeyMaterial(raw?: string): Buffer {
  if (!raw || raw.trim().length === 0) {
    return ephemeralEncryptionKey;
  }
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  return crypto.createHash('sha256').update(trimmed).digest();
}

const resolvedPort =
  parsed.NODE_ENV !== 'production' ||
  (process.env.NGINX_PORT && String(parsed.PORT) === String(process.env.NGINX_PORT))
    ? Number(process.env.DEFAULT_APP_PORT || 3000)
    : parsed.PORT;

const SOLE_PLATFORM_OWNER_EMAIL = 'imranaliking1126@gmail.com' as const;

export const config = {
  nodeEnv: parsed.NODE_ENV,
  port: resolvedPort,
  appUrl: parsed.APP_URL,
  ownerEmail: SOLE_PLATFORM_OWNER_EMAIL,
  geminiApiKey: parsed.GEMINI_API_KEY && parsed.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY' ? parsed.GEMINI_API_KEY : undefined,
  databaseUrl: parsed.DATABASE_URL || undefined,
  ipinfoToken: parsed.IPINFO_TOKEN || undefined,
  encryptionKeyId: parsed.FIELD_ENCRYPTION_KEY_ID,
  encryptionKey: decodeKeyMaterial(parsed.FIELD_ENCRYPTION_KEY),
  internalHmacSecret:
    parsed.INTERNAL_HMAC_SECRET && parsed.INTERNAL_HMAC_SECRET.length >= 16
      ? parsed.INTERNAL_HMAC_SECRET
      : ephemeralHmacSecret,
  sessionSigningSecret:
    parsed.SESSION_SIGNING_SECRET && parsed.SESSION_SIGNING_SECRET.length >= 16
      ? parsed.SESSION_SIGNING_SECRET
      : ephemeralSessionSecret,
};
