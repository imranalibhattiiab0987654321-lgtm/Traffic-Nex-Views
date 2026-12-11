import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { safeFetch } from '../../lib/ssrf.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireRole } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const diagnosticsRouter = Router();
diagnosticsRouter.use(['/api/v1/diagnostics', '/api/v1/monitors'], express.json({ limit: '100kb' }));

const InspectBody = z.object({
  url: z.string().url(),
});

const CreateMonitorBody = z.object({
  siteId: z.string().default('site-tn-main'),
  name: z.string().min(2).max(60),
  url: z.string().url(),
  intervalSec: z.coerce.number().int().min(30).max(3600).default(60),
});

const SpeedScaleBody = z.object({
  speedMbps: z.coerce.number().min(0.1).max(10_000),
  latencyMs: z.coerce.number().min(1).max(10_000).default(35),
  applyToConfig: z.boolean().default(true),
  deviceMemoryGb: z.coerce.number().min(0.25).max(512).optional(),
  hardwareConcurrency: z.coerce.number().int().min(1).max(256).optional(),
  isMobile: z.boolean().optional(),
});

export function computeRecommendedTabsFromSpeed(
  speedMbps: number,
  latencyMs: number,
  device?: { deviceMemoryGb?: number; hardwareConcurrency?: number; isMobile?: boolean },
): {
  recommendedTabs: number;
  recommendedWorkers: number;
  tierLabel: string;
} {
  let recommendedTabs = 12;
  let recommendedWorkers = 2;
  let tierLabel = 'Low-Bandwidth Safe (< 2 Mbps)';

  if (speedMbps >= 180 && latencyMs <= 60) {
    recommendedTabs = 2000;
    recommendedWorkers = 12;
    tierLabel = 'Ultra Max 2000 (180+ Mbps)';
  } else if (speedMbps >= 100 && latencyMs <= 90) {
    recommendedTabs = 1500;
    recommendedWorkers = 10;
    tierLabel = 'Fiber / Ultra (100+ Mbps)';
  } else if (speedMbps >= 60) {
    recommendedTabs = 1000;
    recommendedWorkers = 8;
    tierLabel = 'Gigabit / High-Speed (60+ Mbps)';
  } else if (speedMbps >= 30) {
    recommendedTabs = 500;
    recommendedWorkers = 6;
    tierLabel = 'Fast Broadband (30+ Mbps)';
  } else if (speedMbps >= 15) {
    recommendedTabs = 100;
    recommendedWorkers = 4;
    tierLabel = 'Standard Broadband (15+ Mbps)';
  } else if (speedMbps >= 6) {
    recommendedTabs = 50;
    recommendedWorkers = 3;
    tierLabel = 'Moderate / 4G LTE (6+ Mbps)';
  } else if (speedMbps >= 2) {
    recommendedTabs = 24;
    recommendedWorkers = 2;
    tierLabel = 'Basic Mobile / 3G+ (2+ Mbps)';
  }

  // Respect constrained mobile / low-RAM devices gracefully so tabs never freeze the user's device
  if (device?.deviceMemoryGb !== undefined && device.deviceMemoryGb <= 2) {
    recommendedTabs = Math.min(recommendedTabs, 100);
    recommendedWorkers = Math.min(recommendedWorkers, 3);
    tierLabel = `${tierLabel} · Low-RAM Guard`;
  } else if (device?.isMobile && (device.deviceMemoryGb ?? 4) <= 4) {
    recommendedTabs = Math.min(recommendedTabs, 250);
    recommendedWorkers = Math.min(recommendedWorkers, 4);
    tierLabel = `${tierLabel} · Mobile Safe`;
  }

  return {
    recommendedTabs: Math.max(1, Math.min(2000, recommendedTabs)),
    recommendedWorkers: Math.max(1, Math.min(12, recommendedWorkers)),
    tierLabel,
  };
}

diagnosticsRouter.post(
  '/api/v1/diagnostics/inspect',
  requireAuth,
  validateRequest({ body: InspectBody }),
  async (req, res, next) => {
    try {
      const { url } = req.body as z.infer<typeof InspectBody>;
      const started = Date.now();
      const result = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024 });
      const latencyMs = Date.now() - started;

      store.appendAudit(req.user!.id, 'DIAGNOSTIC_FETCH', url, {
        status: result.status,
        pinnedIp: result.pinnedIp,
        latencyMs,
      });

      res.json({
        status: result.status,
        finalUrl: result.finalUrl,
        pinnedIp: result.pinnedIp,
        latencyMs,
        byteLength: result.byteLength,
        headers: result.headers,
        preview: result.bodyText.slice(0, 600),
      });
    } catch (err) {
      next(err);
    }
  },
);

// Real live bandwidth speed probe endpoint (serves non-compressible payload for accurate Mbps measurement)
diagnosticsRouter.get('/api/v1/diagnostics/speed-probe', (req, res) => {
  const bytes = Math.min(262_144, Math.max(32_768, Number(req.query.bytes) || 131_072));
  const payload = crypto.randomBytes(bytes);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.send(payload);
});

diagnosticsRouter.get('/api/v1/diagnostics/internet-status', requireAuth, async (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  const started = Date.now();
  try {
    const check = await safeFetch('https://www.google.com/generate_204', {
      method: 'GET',
      timeoutMs: 3000,
      maxBytes: 16_384,
    });
    const rttMs = Date.now() - started;
    const online = check.status >= 200 && check.status < 400;
    ws.qaRunner.internetConnected = online;
    res.json({
      online,
      rttMs,
      probeStatus: check.status,
      detectedSpeedMbps: ws.runnerConfig.detectedSpeedMbps ?? null,
      recommendedTabs: ws.runnerConfig.recommendedTabs ?? ws.runnerConfig.concurrentTabs,
      recommendedWorkers: ws.runnerConfig.recommendedWorkers ?? 4,
    });
  } catch {
    ws.qaRunner.internetConnected = false;
    res.json({
      online: false,
      rttMs: Date.now() - started,
      probeStatus: 0,
      detectedSpeedMbps: ws.runnerConfig.detectedSpeedMbps ?? null,
      recommendedTabs: ws.runnerConfig.recommendedTabs ?? ws.runnerConfig.concurrentTabs,
      recommendedWorkers: ws.runnerConfig.recommendedWorkers ?? 2,
    });
  }
});

diagnosticsRouter.post(
  '/api/v1/diagnostics/speed-scale',
  requireAuth,
  validateRequest({ body: SpeedScaleBody }),
  (req, res) => {
    const ws = store.getUserWorkspace(req.user!.id);
    const body = req.body as z.infer<typeof SpeedScaleBody>;
    const roundedMbps = Math.round(body.speedMbps * 10) / 10;
    const roundedLatency = Math.round(body.latencyMs);
    const { recommendedTabs, recommendedWorkers, tierLabel } = computeRecommendedTabsFromSpeed(
      roundedMbps,
      roundedLatency,
      {
        deviceMemoryGb: body.deviceMemoryGb,
        hardwareConcurrency: body.hardwareConcurrency,
        isMobile: body.isMobile,
      },
    );

    ws.runnerConfig.detectedSpeedMbps = roundedMbps;
    ws.runnerConfig.detectedLatencyMs = roundedLatency;
    ws.runnerConfig.recommendedTabs = recommendedTabs;
    ws.runnerConfig.recommendedWorkers = recommendedWorkers;
    ws.runnerConfig.speedTierLabel = tierLabel;

    if (body.applyToConfig && ws.runnerConfig.autoScaleBySpeed) {
      ws.runnerConfig.concurrentTabs = recommendedTabs;
    }

    store.appendAudit(req.user!.id, 'SPEED_AUTO_SCALED', 'runner:speed', {
      speedMbps: roundedMbps,
      latencyMs: roundedLatency,
      recommendedTabs,
      recommendedWorkers,
      concurrentTabs: ws.runnerConfig.concurrentTabs,
    });
    store.persistState();

    res.json({
      speedMbps: roundedMbps,
      latencyMs: roundedLatency,
      recommendedTabs,
      recommendedWorkers,
      tierLabel,
      concurrentTabs: ws.runnerConfig.concurrentTabs,
      autoScaleBySpeed: ws.runnerConfig.autoScaleBySpeed,
    });
  },
);

diagnosticsRouter.get('/api/v1/monitors', requireAuth, (req, res) => {
  const siteId = (req.query.siteId as string) || 'site-tn-main';
  const monitors = Array.from(store.monitors.values()).filter((m) => m.siteId === siteId);
  res.json({ monitors });
});

diagnosticsRouter.post(
  '/api/v1/monitors',
  requireAuth,
  requireRole('analyst'),
  validateRequest({ body: CreateMonitorBody }),
  (req, res) => {
    const body = req.body as z.infer<typeof CreateMonitorBody>;
    const monitor = {
      id: `mon-${crypto.randomUUID().slice(0, 6)}`,
      siteId: body.siteId,
      name: body.name,
      url: body.url,
      intervalSec: body.intervalSec,
      status: 'up' as const,
      latencyMs: 41,
      uptimePct: 100,
      heartbeatToken: `hb_${crypto.randomBytes(8).toString('hex')}`,
      lastCheckedAt: new Date().toISOString(),
    };
    store.monitors.set(monitor.id, monitor);
    store.appendAudit(req.user!.id, 'MONITOR_CREATED', `monitor:${monitor.id}`, { name: monitor.name });
    res.status(201).json({ monitor });
  },
);

// Public heartbeat & status routes
diagnosticsRouter.all('/hb/:token', (req, res, next) => {
  const monitor = Array.from(store.monitors.values()).find((m) => m.heartbeatToken === req.params.token);
  if (!monitor) {
    next(new ApiError(404, 'HEARTBEAT_NOT_FOUND', 'Unknown heartbeat token'));
    return;
  }
  monitor.status = 'up';
  monitor.lastCheckedAt = new Date().toISOString();
  res.json({ ok: true, monitorId: monitor.id, recordedAt: monitor.lastCheckedAt });
});

diagnosticsRouter.get('/status/:slug', (req, res) => {
  const site =
    Array.from(store.sites.values()).find((s) => s.id === req.params.slug || s.domain === req.params.slug) ??
    Array.from(store.sites.values())[0];

  const monitors = Array.from(store.monitors.values()).filter((m) => m.siteId === site.id);
  const allUp = monitors.every((m) => m.status === 'up');

  res.json({
    siteName: site.name,
    domain: site.domain,
    overallStatus: allUp ? 'operational' : 'degraded',
    monitors: monitors.map(({ id, name, status, uptimePct, latencyMs, lastCheckedAt }) => ({
      id,
      name,
      status,
      uptimePct,
      latencyMs,
      lastCheckedAt,
    })),
  });
});
