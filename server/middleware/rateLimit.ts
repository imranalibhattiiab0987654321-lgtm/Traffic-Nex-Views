import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const HIGH_FREQUENCY_EXEMPT_PREFIXES = [
  '/sessions',
  '/notifications',
  '/analytics/overview',
  '/realtime/',
  '/diagnostics/speed-',
  '/diagnostics/internet-status',
  '/traffic/config',
  '/ads/placements',
];

export const apiLimiter = rateLimit({
  windowMs: 60_000,
  max: 2400,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const auth = req.header('authorization');
    if (auth && auth.length > 16) {
      return `tok:${auth.slice(-24)}`;
    }
    return ipKeyGenerator(req.ip || '127.0.0.1');
  },
  skip: (req) => HIGH_FREQUENCY_EXEMPT_PREFIXES.some((prefix) => req.path.startsWith(prefix)),
  handler: (req, res) => {
    res.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many API requests, please wait a moment.',
        requestId: req.requestId || 'unknown',
      },
    });
  },
});

export const collectorLimiter = rateLimit({
  windowMs: 60_000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      error: {
        code: 'COLLECTOR_RATE_LIMITED',
        message: 'Collector rate limit exceeded.',
        requestId: req.requestId || 'unknown',
      },
    });
  },
});

export const aiLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      error: {
        code: 'AI_RATE_LIMITED',
        message: 'AI assistant request limit reached. Please pause briefly.',
        requestId: req.requestId || 'unknown',
      },
    });
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = ipKeyGenerator(req.ip || '127.0.0.1');
    const rawEmail = typeof (req.body as { email?: unknown })?.email === 'string'
      ? (req.body as { email: string }).email.trim().toLowerCase()
      : '';
    return rawEmail ? `${ip}:${rawEmail}` : ip;
  },
  handler: (req, res) => {
    res.status(429).json({
      error: {
        code: 'AUTH_RATE_LIMITED',
        message: 'Too many authentication attempts. Please wait before trying again.',
        requestId: req.requestId || 'unknown',
      },
    });
  },
});
