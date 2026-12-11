import compression from 'compression';
import express from 'express';
import { store } from './db/store.ts';
import { corsMiddleware } from './middleware/cors.ts';
import { securityHeaders } from './middleware/csp.ts';
import { errorHandler } from './middleware/errors.ts';
import { apiLimiter } from './middleware/rateLimit.ts';
import { requestIdMiddleware } from './middleware/requestId.ts';
import { adsRouter } from './modules/ads/routes.ts';
import { aiRouter } from './modules/ai/routes.ts';
import { analyticsRouter } from './modules/analytics/routes.ts';
import { authRouter } from './modules/auth/routes.ts';
import { campaignsRouter } from './modules/campaigns/routes.ts';
import { collectorRouter } from './modules/collector/routes.ts';
import { devicesRouter } from './modules/devices/routes.ts';
import { diagnosticsRouter } from './modules/diagnostics/routes.ts';
import { jobsRouter } from './modules/jobs/routes.ts';
import { notificationsRouter } from './modules/notifications/routes.ts';
import { proxiesRouter } from './modules/proxies/routes.ts';
import { securityRouter } from './modules/security/routes.ts';
import { sessionsRouter } from './modules/sessions/routes.ts';
import { sitesRouter } from './modules/sites/routes.ts';
import { urlsRouter } from './modules/urls/routes.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(securityHeaders);
  app.use(corsMiddleware);
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.path.includes('/realtime/stream')) return false;
        return compression.filter(req, res);
      },
    }),
  );

  // Public health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'trafficnex',
      proxiesCount: store.proxies.length,
      devicesCount: store.devices.length,
      timestamp: new Date().toISOString(),
    });
  });

  // Public tracker, collector, short links, heartbeat & status routes
  app.use(collectorRouter);
  app.use(campaignsRouter);
  app.use(diagnosticsRouter);

  // AI multimodal route (allows base64 image/video attachments before 100kb parser)
  app.use('/api/v1', aiRouter);

  // Default 100kb JSON body limit for all remaining API routes
  app.use(express.json({ limit: '100kb' }));

  // Internal HMAC-protected scheduler routes
  app.use('/api', jobsRouter);

  // Versioned API v1
  app.use('/api/v1', apiLimiter);
  app.use('/api/v1', authRouter);
  app.use('/api/v1', sitesRouter);
  app.use('/api/v1', analyticsRouter);
  app.use('/api/v1', proxiesRouter);
  app.use('/api/v1', devicesRouter);
  app.use('/api/v1', securityRouter);
  app.use('/api/v1', urlsRouter);
  app.use('/api/v1', sessionsRouter);
  app.use('/api/v1', notificationsRouter);
  app.use('/api/v1', adsRouter);

  // API 404 handler
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.originalUrl} not found`,
        requestId: req.requestId,
      },
    });
  });

  app.use(errorHandler);
  return app;
}
