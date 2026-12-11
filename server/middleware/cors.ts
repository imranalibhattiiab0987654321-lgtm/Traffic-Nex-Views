import type { NextFunction, Request, Response } from 'express';
import { store } from '../db/store.ts';

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.header('origin');

  // Public collector & tracker script allow registered site origins
  if (req.path === '/api/collect' || req.path === '/tn.js') {
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).hostname.toLowerCase();
      } catch {
        host = '';
      }
      const allowed = Array.from(store.sites.values()).some((site) =>
        site.allowedHostnames.some((h) => h.toLowerCase() === host),
      );
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  // Admin API: strictly same-origin
  if (origin) {
    const requestHost = req.header('x-forwarded-host') || req.header('host') || '';
    try {
      const originHost = new URL(origin).host;
      if (originHost === requestHost) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
      }
    } catch {
      // Ignore malformed origin
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}
