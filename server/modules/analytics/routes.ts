import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { AD_NETWORK_COMPANIES } from '../../data/adNetworks.ts';
import { store } from '../../db/store.ts';
import { classifyVisit } from '../../lib/botdetect.ts';
import { realtimeHub } from '../../lib/sse-hub.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireSiteMembership } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const analyticsRouter = Router();

const OverviewQuery = z.object({
  siteId: z.string().default('site-tn-main'),
  filter: z.enum(['all', 'valid', 'suspicious']).default('all'),
});

const SimulateBody = z.object({
  siteId: z.string().default('site-tn-main'),
  proxyId: z.string().optional(),
  deviceId: z.string().optional(),
  path: z.string().default('/'),
  referrer: z.string().default('https://google.com'),
});

analyticsRouter.use('/analytics', requireAuth);

analyticsRouter.get('/analytics/overview', validateRequest({ query: OverviewQuery }), requireSiteMembership, (req, res) => {
  const siteId = (req.query.siteId as string) || 'site-tn-main';
  const filter = (req.query.filter as 'all' | 'valid' | 'suspicious') || 'all';

  const siteEvents = store.events.filter((e) => e.siteId === siteId);
  const filtered = siteEvents.filter((e) => {
    if (filter === 'valid') return e.quality === 'valid';
    if (filter === 'suspicious') return e.quality === 'suspicious' || e.quality === 'bot';
    return true;
  });

  const validCount = siteEvents.filter((e) => e.quality === 'valid').length;
  const suspiciousCount = siteEvents.filter((e) => e.quality === 'suspicious').length;
  const botCount = siteEvents.filter((e) => e.quality === 'bot').length;
  const uniqueVisitors = new Set(filtered.map((e) => e.visitorHash)).size;
  const avgEngagementSec =
    filtered.length > 0 ? Math.round(filtered.reduce((acc, e) => acc + e.engagementSec, 0) / filtered.length) : 0;

  // US vs UK and top countries scorecard
  const geoMap = new Map<string, { country: string; valid: number; suspicious: number; total: number }>();
  for (const e of siteEvents) {
    const cur = geoMap.get(e.country) ?? { country: e.country, valid: 0, suspicious: 0, total: 0 };
    cur.total += 1;
    if (e.quality === 'valid') cur.valid += 1;
    else cur.suspicious += 1;
    geoMap.set(e.country, cur);
  }

  // Hourly bucket series (last 12 buckets)
  const buckets = new Map<string, { label: string; valid: number; suspicious: number }>();
  for (const e of siteEvents) {
    const d = new Date(e.createdAt);
    const key = `${String(d.getUTCHours()).padStart(2, '0')}:00`;
    const cur = buckets.get(key) ?? { label: key, valid: 0, suspicious: 0 };
    if (e.quality === 'valid') cur.valid += 1;
    else cur.suspicious += 1;
    buckets.set(key, cur);
  }

  // Top pages
  const pageMap = new Map<string, { path: string; views: number; valid: number; suspicious: number }>();
  for (const e of filtered) {
    const cur = pageMap.get(e.path) ?? { path: e.path, views: 0, valid: 0, suspicious: 0 };
    cur.views += 1;
    if (e.quality === 'valid') cur.valid += 1;
    else cur.suspicious += 1;
    pageMap.set(e.path, cur);
  }

  // Risk referrers check (2% threshold)
  const riskEvents = siteEvents.filter((e) => e.reasons.some((r) => r.startsWith('risk_referrer:')));
  const riskSharePct = siteEvents.length > 0 ? Number(((riskEvents.length / siteEvents.length) * 100).toFixed(2)) : 0;

  res.json({
    siteId,
    freshness: new Date().toISOString(),
    totals: {
      totalEvents: siteEvents.length,
      validEvents: validCount,
      suspiciousEvents: suspiciousCount,
      botEvents: botCount,
      uniqueVisitors,
      avgEngagementSec,
      suspiciousSharePct:
        siteEvents.length > 0 ? Number((((suspiciousCount + botCount) / siteEvents.length) * 100).toFixed(1)) : 0,
      riskSharePct,
      riskAlertTriggered: riskSharePct >= 2,
    },
    geoScorecard: Array.from(geoMap.values()).sort((a, b) => b.total - a.total),
    series: Array.from(buckets.values()).slice(-12),
    topPages: Array.from(pageMap.values()).sort((a, b) => b.views - a.views),
    recentEvents: filtered.slice(-25).reverse(),
  });
});

analyticsRouter.post(
  '/analytics/simulate-event',
  validateRequest({ body: SimulateBody }),
  requireSiteMembership,
  (req, res, next) => {
    const body = req.body as z.infer<typeof SimulateBody>;
    const site = store.sites.get(body.siteId);
    if (!site) {
      next(new ApiError(404, 'SITE_NOT_FOUND', 'Site not found'));
      return;
    }
    const proxy = store.proxies.find((p) => p.id === body.proxyId) ?? store.proxies[0] ?? {
      asn: 13335,
      host: '1.1.1.1',
      countryCode: 'US',
      city: 'New York',
    };
    const device = store.devices.find((d) => d.id === body.deviceId) ?? store.devices[0];
    const classification = classifyVisit({
      userAgent: device.userAgent,
      webdriver: false,
      asn: proxy.asn,
      referrer: body.referrer,
      hasEngagementHeartbeat: true,
    });

    const event = {
      id: `evt-sim-${crypto.randomUUID().slice(0, 8)}`,
      siteId: site.id,
      sessionId: `sess-${crypto.randomUUID().slice(0, 8)}`,
      visitorHash: store.hashVisitor(site.id, proxy.host, device.userAgent).slice(0, 24),
      eventName: 'pageview',
      path: body.path,
      referrer: body.referrer,
      country: proxy.countryCode,
      city: proxy.city,
      deviceBrand: device.brand,
      deviceModel: device.model,
      os: device.os,
      browser: device.browser,
      quality: classification.quality,
      reasons: classification.reasons,
      engagementSec: 64,
      createdAt: new Date().toISOString(),
    };

    store.events.push(event);
    if (store.events.length > 5000) {
      store.events.splice(0, store.events.length - 5000);
    }
    realtimeHub.broadcast(site.id, 'traffic_event', event);
    res.status(201).json({ event });
  },
);

const AdNetworksQuery = z.object({
  country: z.enum(['AU', 'US', 'GB', 'CH', 'CA', 'DE', 'FR', 'ES', 'JP']).default('AU'),
  category: z.enum(['all', 'Display & Header Bidding', 'Direct Link & SmartLink', 'Native & Discovery']).default('all'),
  search: z.string().max(80).default(''),
});

analyticsRouter.get('/analytics/ad-networks', validateRequest({ query: AdNetworksQuery }), (req, res) => {
  const country = (req.query.country as keyof (typeof AD_NETWORK_COMPANIES)[0]['countryRpmUsd']) || 'AU';
  const category = (req.query.category as string) || 'all';
  const search = ((req.query.search as string) || '').trim().toLowerCase();

  const filtered = AD_NETWORK_COMPANIES.filter((company) => {
    if (category !== 'all' && company.category !== category) return false;
    if (search) {
      const hay = `${company.name} ${company.category} ${company.formats.join(' ')} ${company.websiteDomain}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  }).sort((a, b) => b.countryRpmUsd[country].max - a.countryRpmUsd[country].max);

  res.json({
    country,
    totalCount: AD_NETWORK_COMPANIES.length,
    filteredCount: filtered.length,
    freshness: new Date().toISOString(),
    disclaimer: 'Estimated industry RPM benchmarks for publisher QA and revenue planning (reference ranges).',
    companies: filtered,
  });
});

