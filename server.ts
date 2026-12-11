import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from './server/config.ts';
import { createApp } from './server/app.ts';
import { reportSystemIssue, startAiAutoHealer } from './server/lib/aiAutoHealer.ts';
import { syncLiveProxiesNow } from './server/lib/liveProxies.ts';
import { logger } from './server/logger.ts';

async function bootstrap() {
  const app = createApp();

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, watch: null },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = app.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port, env: config.nodeEnv }, 'TrafficNex server listening');
    startAiAutoHealer();

    // Defer live proxy harvesting briefly so startup health & initial page loads remain instant even on slow internet
    const initialSyncTimer = setTimeout(() => {
      void syncLiveProxiesNow(false)
        .then((res) => {
          logger.info(res, 'Live country proxies synced');
        })
        .catch((err) => {
          logger.warn({ err }, 'Initial live proxy sync skipped');
        });
    }, 500);
    initialSyncTimer.unref();

    const proxySyncTimer = setInterval(() => {
      void syncLiveProxiesNow(false);
    }, 10 * 60_000);
    proxySyncTimer.unref();
  });

  httpServer.keepAliveTimeout = 61_000;
  httpServer.headersTimeout = 62_000;
  httpServer.requestTimeout = 30_000;
  httpServer.on('clientError', (err, socket) => {
    logger.debug({ err }, 'Handled client socket error');
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } else {
      socket.destroy();
    }
  });
  httpServer.on('error', (err) => {
    logger.error({ err }, 'HTTP server error captured safely');
    reportSystemIssue({
      severity: 'critical',
      category: 'runtime',
      summary: `HTTP server error: ${err.message}`,
      autoAction: 'Captured HTTP listener error without terminating TrafficNex process',
    });
  });
}

process.on('unhandledRejection', (reason) => {
  logger.warn({ reason }, 'Captured unhandled promise rejection');
  reportSystemIssue({
    severity: 'warning',
    category: 'runtime',
    summary: `Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
    autoAction: 'Process isolated rejected promise cleanly without crashing Express server',
  });
});

process.on('uncaughtException', (err) => {
  logger.error({ err }, 'Captured uncaught exception');
  reportSystemIssue({
    severity: 'critical',
    category: 'runtime',
    summary: `Uncaught exception: ${err.message}`,
    autoAction: 'Captured exception in safety boundary and initiated emergency AI health sweep',
  });
});

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start server');
  process.exit(1);
});
