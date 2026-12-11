import crypto from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { classifyVisit } from '../../lib/botdetect.ts';
import { isBlockedAdNetworkUrl } from '../../lib/policy.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireRole, requireSiteMembership } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const campaignsRouter = Router();

const CreateCampaignBody = z.object({
  siteId: z.string().default('site-tn-main'),
  name: z.string().min(2).max(80),
  utmSource: z.string().regex(/^[a-z0-9_-]{2,40}$/, 'UTM source must be lowercase alphanumeric/underscore/hyphen'),
  utmMedium: z.string().regex(/^[a-z0-9_-]{2,40}$/, 'UTM medium must be lowercase alphanumeric/underscore/hyphen'),
  utmCampaign: z.string().regex(/^[a-z0-9_-]{2,64}$/, 'UTM campaign must be lowercase alphanumeric/underscore/hyphen'),
  costUsd: z.coerce.number().min(0).max(1_000_000).default(0),
});

const CreateLinkBody = z.object({
  siteId: z.string().default('site-tn-main'),
  slug: z.string().regex(/^[a-z0-9-]{3,48}$/, 'Slug must be lowercase letters, numbers, or hyphens'),
  destinations: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        url: z.string().url(),
        weight: z.coerce.number().int().min(1).max(100),
      }),
    )
    .min(1)
    .max(5),
});

export function pickWeightedDestination<T extends { weight: number }>(items: T[], visitorHash: string): T {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  const digest = crypto.createHash('sha256').update(visitorHash).digest();
  const bucket = digest.readUInt32BE(0) % total;
  let running = 0;
  for (const item of items) {
    running += item.weight;
    if (bucket < running) return item;
  }
  return items[0];
}

campaignsRouter.get('/api/v1/campaigns', requireAuth, (req, res) => {
  const siteId = (req.query.siteId as string) || 'site-tn-main';
  const list = Array.from(store.campaigns.values()).filter((c) => c.siteId === siteId);
  const links = Array.from(store.links.values()).filter((l) => l.siteId === siteId);
  res.json({ campaigns: list, links });
});

campaignsRouter.post(
  '/api/v1/campaigns',
  requireAuth,
  requireRole('analyst'),
  validateRequest({ body: CreateCampaignBody }),
  requireSiteMembership,
  (req, res) => {
    const body = req.body as z.infer<typeof CreateCampaignBody>;
    const campaign = {
      id: `cmp-${crypto.randomUUID().slice(0, 6)}`,
      siteId: body.siteId,
      name: body.name,
      utmSource: body.utmSource,
      utmMedium: body.utmMedium,
      utmCampaign: body.utmCampaign,
      costUsd: body.costUsd,
      status: 'active' as const,
      createdAt: new Date().toISOString(),
    };
    store.campaigns.set(campaign.id, campaign);
    store.appendAudit(req.user!.id, 'CAMPAIGN_CREATED', `campaign:${campaign.id}`, { name: campaign.name });
    res.status(201).json({ campaign });
  },
);

campaignsRouter.post(
  '/api/v1/links',
  requireAuth,
  requireRole('analyst'),
  validateRequest({ body: CreateLinkBody }),
  requireSiteMembership,
  (req, res, next) => {
    const body = req.body as z.infer<typeof CreateLinkBody>;
    for (const dest of body.destinations) {
      const check = isBlockedAdNetworkUrl(dest.url);
      if (check.blocked) {
        next(new ApiError(400, 'AD_NETWORK_DOMAIN_BLOCKED', `Destination domain blocked by policy: ${check.matchedDomain}`));
        return;
      }
    }
    const existing = Array.from(store.links.values()).find((l) => l.slug === body.slug);
    if (existing) {
      next(new ApiError(409, 'SLUG_EXISTS', `Slug '${body.slug}' already exists`));
      return;
    }

    const link = {
      id: `lnk-${crypto.randomUUID().slice(0, 6)}`,
      siteId: body.siteId,
      slug: body.slug,
      destinations: body.destinations,
      enabled: true,
      expiresAt: null,
      clicks: 0,
      validClicks: 0,
      createdAt: new Date().toISOString(),
    };
    store.links.set(link.id, link);
    store.appendAudit(req.user!.id, 'SHORT_LINK_CREATED', `link:${link.id}`, { slug: link.slug });
    res.status(201).json({ link });
  },
);

campaignsRouter.get('/api/v1/links/:linkId/qr', requireAuth, async (req, res, next) => {
  try {
    const link = store.links.get(req.params.linkId);
    if (!link) throw new ApiError(404, 'LINK_NOT_FOUND', 'Short link not found');
    const origin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const svg = await QRCode.toString(`${origin}/r/${link.slug}`, {
      type: 'svg',
      margin: 1,
      width: 200,
      color: { dark: '#0B0F17', light: '#FFFFFF' },
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

// Public short-link rotator
campaignsRouter.get('/r/:slug', (req, res) => {
  const link = Array.from(store.links.values()).find((l) => l.slug === req.params.slug);
  if (!link || !link.enabled || (link.expiresAt && Date.parse(link.expiresAt) < Date.now())) {
    res.status(404).json({ error: { code: 'LINK_NOT_FOUND', message: 'Link unavailable', requestId: req.requestId } });
    return;
  }

  const ua = req.header('user-agent') ?? '';
  const ip = req.ip || req.socket.remoteAddress || '0.0.0.0';
  const visitorHash = store.hashVisitor(link.siteId, ip, ua);
  const verdict = classifyVisit({ userAgent: ua, hasEngagementHeartbeat: true });

  link.clicks += 1;
  if (verdict.quality === 'valid') {
    link.validClicks += 1;
  }

  const chosen = pickWeightedDestination(link.destinations, visitorHash);
  const check = isBlockedAdNetworkUrl(chosen.url);
  if (check.blocked) {
    res.status(403).json({ error: { code: 'BLOCKED_DESTINATION', message: 'Blocked destination', requestId: req.requestId } });
    return;
  }

  res.redirect(302, chosen.url);
});
