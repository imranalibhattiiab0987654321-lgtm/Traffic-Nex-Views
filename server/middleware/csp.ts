import helmet from 'helmet';
import { config } from '../config.ts';

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'data:', 'blob:', 'https:', 'http:'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https:', 'http:'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https:', 'http:', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'http:'],
      mediaSrc: ["'self'", 'blob:', 'data:', 'https:', 'http:'],
      connectSrc: ["'self'", 'https:', 'http:'],
      frameSrc: ["'self'", 'blob:', 'https:', 'http:'],
      childSrc: ["'self'", 'blob:', 'https:', 'http:'],
      workerSrc: ["'self'", 'blob:', 'https:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      upgradeInsecureRequests: null,
      frameAncestors: [
        "'self'",
        'https://*.google.com',
        'https://*.googleusercontent.com',
        'https://aistudio.google.com',
        'https://*.run.app',
      ],
    },
  },
  frameguard: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  hsts: config.nodeEnv === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'no-referrer-when-downgrade' },
});
