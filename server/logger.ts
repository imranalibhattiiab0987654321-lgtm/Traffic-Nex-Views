import pino from 'pino';
import { config } from './config.ts';

export const logger = pino({
  level: config.nodeEnv === 'test' ? 'silent' : 'info',
  redact: {
    paths: [
      'authorization',
      'cookie',
      'token',
      'password',
      'secret',
      'key',
      '*.authorization',
      '*.cookie',
      '*.token',
      '*.password',
      '*.secret',
      '*.key',
      'headers.authorization',
      'headers.cookie',
      'req.headers.authorization',
      'req.headers.cookie',
    ],
    censor: '[REDACTED]',
  },
});
