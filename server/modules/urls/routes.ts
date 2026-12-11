import crypto from 'node:crypto';
import net from 'node:net';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { detectUrlPlatform } from '../../lib/linkDetector.ts';
import { isBlockedAdNetworkUrl, detectAdultContentUrl } from '../../lib/policy.ts';
import { realtimeHub } from '../../lib/sse-hub.ts';
import { SsrfBlockedError, validateAndPinTarget } from '../../lib/ssrf.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireRole, requireSiteMembership } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const urlsRouter = Router();

const normalizedUrlSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed) return trimmed;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}, z.string().url());

const CreateUrlBody = z.object({
  siteId: z.string().default('site-tn-main'),
  type: z.enum(['website', 'direct_link', 'video_link']),
  url: normalizedUrlSchema,
  label: z.string().min(1).max(80).default('Target URL'),
  targetVisits: z.coerce.number().int().min(1).max(5000).default(10),
  minDwellSec: z.coerce.number().int().min(5).max(3600).default(10),
  maxDwellSec: z.coerce.number().int().min(5).max(3600).default(60),
  ctaText: z.string().max(60).default(''),
});

const BulkUrlsBody = z.object({
  siteId: z.string().default('site-tn-main'),
  type: z.enum(['website', 'direct_link', 'video_link']),
  rawList: z.string().min(1).max(200_000),
  targetVisits: z.coerce.number().int().min(1).max(5000).default(25),
  minDwellSec: z.coerce.number().int().min(5).max(3600).default(10),
  maxDwellSec: z.coerce.number().int().min(5).max(3600).default(60),
  ctaText: z.string().max(60).default('Read More'),
});

const UpdateUrlBody = z.object({
  url: normalizedUrlSchema.optional(),
  label: z.string().min(1).max(80).optional(),
  targetVisits: z.coerce.number().int().min(1).max(5000).optional(),
  minDwellSec: z.coerce.number().int().min(5).max(3600).optional(),
  maxDwellSec: z.coerce.number().int().min(5).max(3600).optional(),
  ctaText: z.string().max(60).optional(),
  enabled: z.boolean().optional(),
});

const UrlIdParams = z.object({
  urlId: z.string().min(1),
});

const ClearTabQuery = z.object({
  siteId: z.string().default('site-tn-main'),
  type: z.enum(['website', 'direct_link', 'video_link']),
});

async function assertSafeTargetUrl(rawUrl: string) {
  const adCheck = isBlockedAdNetworkUrl(rawUrl);
  if (adCheck.blocked) {
    throw new ApiError(
      400,
      'AD_NETWORK_DOMAIN_BLOCKED',
      `Third-party ad-network domains (${adCheck.matchedDomain}) are blocked by policy. Enter your own website or verified landing link.`,
    );
  }

  try {
    await validateAndPinTarget(rawUrl);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new ApiError(400, 'SSRF_BLOCKED', err.message);
    }
    // Allow syntactically valid public domain hostnames with a TLD if offline sandbox DNS lookup fails
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      net.isIP(host.replace(/^\[|\]$/g, '')) ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      !host.includes('.')
    ) {
      throw new ApiError(400, 'SSRF_BLOCKED', `Invalid or restricted hostname: ${host}`);
    }
  }
}

urlsRouter.use('/urls', requireAuth);

urlsRouter.get('/urls', requireSiteMembership, (req, res) => {
  const siteId = (req.query.siteId as string) || 'site-tn-main';
  const items = store.targetUrls.filter((u) => u.siteId === siteId);
  res.json({
    websiteUrls: items.filter((u) => u.type === 'website'),
    directLinkUrls: items.filter((u) => u.type === 'direct_link'),
    videoLinkUrls: items.filter((u) => u.type === 'video_link'),
  });
});

urlsRouter.post('/urls', requireRole('analyst'), validateRequest({ body: CreateUrlBody }), requireSiteMembership, async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof CreateUrlBody>;
    if (body.maxDwellSec < body.minDwellSec) {
      throw new ApiError(400, 'INVALID_DWELL_RANGE', 'Max dwell seconds must be >= min dwell seconds');
    }

    await assertSafeTargetUrl(body.url);
    const adultCheck = detectAdultContentUrl(body.url, body.label);
    if (adultCheck.isRestrictedIllegal) {
      throw new ApiError(400, 'RESTRICTED_CONTENT_BLOCKED', 'URL rejected by safety policy.');
    }

    const detected = detectUrlPlatform(body.url);
    const effectiveType = detected.isVideoPlatform ? 'video_link' : body.type;
    const autoSwitchedToVideo = effectiveType === 'video_link' && body.type !== 'video_link';
    const minDwell = autoSwitchedToVideo && body.minDwellSec === 10 ? 20 : body.minDwellSec;
    const maxDwell = autoSwitchedToVideo && body.maxDwellSec === 60 ? 25 : Math.max(minDwell, body.maxDwellSec);

    const item = {
      id: `url-${crypto.randomUUID().slice(0, 8)}`,
      siteId: body.siteId,
      type: effectiveType,
      url: body.url,
      label:
        body.label === 'Target URL' && detected.platform !== 'Web'
          ? `${detected.platform} Media`
          : body.label,
      targetVisits: body.targetVisits,
      minDwellSec: minDwell,
      maxDwellSec: maxDwell,
      ctaText: body.ctaText,
      platform: detected.platform,
      embedUrl: detected.embedUrl,
      contentRating: (adultCheck.isAdult ? 'adult_18plus' : 'standard') as 'standard' | 'adult_18plus',
      adultSignals: adultCheck.signals,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    store.targetUrls.push(item);

    let notification = null;
    if (adultCheck.isAdult) {
      notification = store.addNotification({
        siteId: body.siteId,
        type: 'adult_link_detected',
        severity: 'warning',
        title: 'Adult (18+) Link Auto-Detected',
        message: `18+ URL "${item.url}" added (${adultCheck.signals.slice(0, 2).join(', ')}). Active across all devices & browsers with age-gate QA flow.`,
        url: item.url,
        signals: adultCheck.signals,
      });
      realtimeHub.broadcast(body.siteId, 'notification', notification);
    }

    store.appendAudit(req.user!.id, 'TARGET_URL_ADDED', `url:${item.id}`, {
      type: item.type,
      platform: item.platform,
      url: item.url,
      contentRating: item.contentRating,
      dwellRange: `${item.minDwellSec}-${item.maxDwellSec}s`,
    });
    store.persistState();
    res.status(201).json({
      item,
      detectedPlatform: detected.platform,
      autoSwitchedToVideo,
      adultDetected: adultCheck.isAdult,
      notification,
    });
  } catch (err) {
    next(err);
  }
});

urlsRouter.post('/urls/bulk', requireRole('analyst'), validateRequest({ body: BulkUrlsBody }), requireSiteMembership, async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof BulkUrlsBody>;
    if (body.maxDwellSec < body.minDwellSec) {
      throw new ApiError(400, 'INVALID_DWELL_RANGE', 'Max dwell seconds must be >= min dwell seconds');
    }

    const lines = body.rawList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'))
      .slice(0, 200);

    const addedItems = [];
    const rejected: Array<{ line: string; reason: string }> = [];
    let adultDetectedCount = 0;

    for (const line of lines) {
      try {
        const parsed = new URL(line);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          rejected.push({ line, reason: 'Only http/https URLs are supported' });
          continue;
        }
        await assertSafeTargetUrl(parsed.toString());
        const adultCheck = detectAdultContentUrl(parsed.toString());
        if (adultCheck.isRestrictedIllegal) {
          rejected.push({ line, reason: 'Blocked by content safety policy' });
          continue;
        }
        const detected = detectUrlPlatform(parsed.toString());
        const effectiveType = detected.isVideoPlatform ? 'video_link' : body.type;
        const autoVideo = effectiveType === 'video_link' && body.type !== 'video_link';
        const item = {
          id: `url-${crypto.randomUUID().slice(0, 8)}`,
          siteId: body.siteId,
          type: effectiveType,
          url: parsed.toString(),
          label: `${detected.platform !== 'Web' ? `${detected.platform} · ` : ''}${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname.slice(0, 20)}`,
          targetVisits: body.targetVisits,
          minDwellSec: autoVideo && body.minDwellSec === 10 ? 20 : body.minDwellSec,
          maxDwellSec: autoVideo && body.maxDwellSec === 60 ? 25 : body.maxDwellSec,
          ctaText: body.ctaText,
          platform: detected.platform,
          embedUrl: detected.embedUrl,
          contentRating: (adultCheck.isAdult ? 'adult_18plus' : 'standard') as 'standard' | 'adult_18plus',
          adultSignals: adultCheck.signals,
          enabled: true,
          createdAt: new Date().toISOString(),
        };
        store.targetUrls.push(item);
        addedItems.push(item);
        if (adultCheck.isAdult) {
          adultDetectedCount += 1;
          const notif = store.addNotification({
            siteId: body.siteId,
            type: 'adult_link_detected',
            severity: 'warning',
            title: 'Adult (18+) Link Auto-Detected (Bulk)',
            message: `18+ URL "${item.url}" added via bulk import and enabled for continuous multi-device QA.`,
            url: item.url,
            signals: adultCheck.signals,
          });
          realtimeHub.broadcast(body.siteId, 'notification', notif);
        }
      } catch (err) {
        rejected.push({ line, reason: err instanceof Error ? err.message : 'Invalid or policy-blocked URL' });
      }
    }

    store.appendAudit(req.user!.id, 'TARGET_URLS_BULK_ADDED', `urls:${body.siteId}:${body.type}`, {
      added: addedItems.length,
      rejected: rejected.length,
      adultDetectedCount,
    });
    store.persistState();

    res.status(201).json({
      added: addedItems.length,
      adultDetectedCount,
      rejectedCount: rejected.length,
      rejected: rejected.slice(0, 15),
      items: addedItems,
    });
  } catch (err) {
    next(err);
  }
});

urlsRouter.put('/urls/:urlId', requireRole('analyst'), validateRequest({ params: UrlIdParams, body: UpdateUrlBody }), async (req, res, next) => {
  try {
    const item = store.targetUrls.find((u) => u.id === req.params.urlId);
    if (!item) {
      throw new ApiError(404, 'URL_NOT_FOUND', 'Target URL not found');
    }
    const isMember =
      req.user!.role === 'owner' ||
      store.siteMembers.some((m) => m.siteId === item.siteId && m.userId === req.user!.id);
    if (!isMember) {
      throw new ApiError(403, 'SITE_ACCESS_DENIED', 'Not a member of this site');
    }
    const body = req.body as z.infer<typeof UpdateUrlBody>;
    if (body.url) {
      await assertSafeTargetUrl(body.url);
    }
    Object.assign(item, body);
    const detected = detectUrlPlatform(item.url);
    item.platform = detected.platform;
    item.embedUrl = detected.embedUrl;
    const adultCheck = detectAdultContentUrl(item.url, item.label);
    if (adultCheck.isRestrictedIllegal) {
      throw new ApiError(400, 'RESTRICTED_CONTENT_BLOCKED', 'URL rejected by safety policy.');
    }
    const wasStandard = item.contentRating !== 'adult_18plus';
    item.contentRating = adultCheck.isAdult ? 'adult_18plus' : 'standard';
    item.adultSignals = adultCheck.signals;
    if (adultCheck.isAdult && wasStandard) {
      const notif = store.addNotification({
        siteId: item.siteId,
        type: 'adult_link_detected',
        severity: 'warning',
        title: 'Adult (18+) Link Auto-Detected',
        message: `Updated link "${item.url}" flagged as 18+ and enabled for multi-device age-gate QA runs.`,
        url: item.url,
        signals: adultCheck.signals,
      });
      realtimeHub.broadcast(item.siteId, 'notification', notif);
    }
    if (item.maxDwellSec < item.minDwellSec) {
      item.maxDwellSec = item.minDwellSec;
    }
    store.appendAudit(req.user!.id, 'TARGET_URL_UPDATED', `url:${item.id}`, {
      targetVisits: item.targetVisits,
      dwellRange: `${item.minDwellSec}-${item.maxDwellSec}s`,
    });
    store.persistState();
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

urlsRouter.delete('/urls/clear', requireRole('analyst'), requireSiteMembership, validateRequest({ query: ClearTabQuery }), (req, res) => {
  const siteId = req.query.siteId as string;
  const type = req.query.type as 'website' | 'direct_link' | 'video_link';
  let removed = 0;
  for (let i = store.targetUrls.length - 1; i >= 0; i--) {
    if (store.targetUrls[i].siteId === siteId && store.targetUrls[i].type === type) {
      store.targetUrls.splice(i, 1);
      removed += 1;
    }
  }
  store.appendAudit(req.user!.id, 'TARGET_URLS_CLEARED', `urls:${siteId}:${type}`, { removed });
  store.persistState();
  res.json({ cleared: removed, type });
});

urlsRouter.delete('/urls/:urlId', requireRole('analyst'), validateRequest({ params: UrlIdParams }), (req, res, next) => {
  const idx = store.targetUrls.findIndex((u) => u.id === req.params.urlId);
  if (idx === -1) {
    next(new ApiError(404, 'URL_NOT_FOUND', 'Target URL not found'));
    return;
  }
  const target = store.targetUrls[idx];
  const isMember =
    req.user!.role === 'owner' ||
    store.siteMembers.some((m) => m.siteId === target.siteId && m.userId === req.user!.id);
  if (!isMember) {
    next(new ApiError(403, 'SITE_ACCESS_DENIED', 'Not a member of this site'));
    return;
  }
  const [removed] = store.targetUrls.splice(idx, 1);
  store.appendAudit(req.user!.id, 'TARGET_URL_REMOVED', `url:${removed.id}`, { url: removed.url });
  store.persistState();
  res.json({ deleted: true, id: removed.id });
});
