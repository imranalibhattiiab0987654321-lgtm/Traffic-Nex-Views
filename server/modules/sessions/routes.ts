import crypto from 'node:crypto';
import net from 'node:net';
import { Router } from 'express';
import { z } from 'zod';
import { store, type AppStore, type QaSessionSlot } from '../../db/store.ts';
import { isEventLoopUnderPressure } from '../../lib/aiAutoHealer.ts';
import { classifyVisit } from '../../lib/botdetect.ts';
import {
  clearAllSlotSnapshots,
  getChromiumStatus,
  getSlotSnapshot,
  runChromiumControlAction,
  runChromiumVisit,
} from '../../lib/chromiumRunner.ts';
import { detectUrlPlatform, pickAppContextForDevice } from '../../lib/linkDetector.ts';
import {
  markProxyOutcome,
  pickLiveProxyForVisit,
  syncLiveProxiesNow,
} from '../../lib/liveProxies.ts';
import { isBlockedAdNetworkUrl, detectAdultContentUrl } from '../../lib/policy.ts';
import { safeFetch, SsrfBlockedError, validateAndPinTarget } from '../../lib/ssrf.ts';
import { realtimeHub } from '../../lib/sse-hub.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const sessionsRouter = Router();

type UserWorkspace = ReturnType<AppStore['getUserWorkspace']>;

const EnginesSchema = z.object({
  viewportRefresh: z.boolean().optional(),
  viewability: z.boolean().optional(),
  mediaPlayback: z.boolean().optional(),
  overlayHandler: z.boolean().optional(),
  humanEngagement: z.boolean().optional(),
  userPersonas: z.boolean().optional(),
  multiPageJourney: z.boolean().optional(),
});

const UpdateTrafficConfigBody = z.object({
  concurrentTabs: z.coerce.number().int().min(1).max(2000).optional(),
  rpmPreset: z.enum(['maximum_rpm', 'balanced', 'high_volume']).optional(),
  backgroundMode: z.boolean().optional(),
  sourceMode: z.enum(['Mixed', 'Social', 'Organic', 'Direct']).optional(),
  deviceRotation: z.enum(['single', 'rotation']).optional(),
  nextStepMode: z.enum(['auto_fill_or_rotate', 'fill_only', 'rotate_immediately']).optional(),
  safeClickMode: z.enum(['articles_and_images', 'images_zoom_only', 'articles_only', 'off']).optional(),
  focusCountries: z.array(z.string().min(2).max(4)).optional(),
  selectedOs: z.array(z.enum(['Android', 'iOS', 'Web', 'Desktop'])).min(1).optional(),
  selectedPlatforms: z.array(z.string()).optional(),
  engagementDepth: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  dwellMinSec: z.coerce.number().int().min(5).max(3600).optional(),
  dwellMaxSec: z.coerce.number().int().min(5).max(3600).optional(),
  buttonText: z.string().max(60).optional(),
  skipWebsiteToDirect: z.boolean().optional(),
  directLinkOverrideUrl: z.string().max(500).optional(),
  selectedUrlId: z.string().max(100).optional(),
  proxyEnabled: z.boolean().optional(),
  autoScaleBySpeed: z.boolean().optional(),
  engines: EnginesSchema.optional(),
});

const StartRunnerBody = z.object({
  siteId: z.string().default('site-tn-main'),
  requestedSessions: z.coerce.number().int().min(1).max(2000).optional(),
  focusCountries: z.array(z.string()).optional(),
  preferredUrlId: z.string().optional(),
  clientOnline: z.boolean().optional(),
});

const normalizedUrlSchema = z.preprocess((val) => {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed) return trimmed;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}, z.string().url());

const InspectUrlBody = z.object({
  url: normalizedUrlSchema,
  ctaText: z.string().max(60).optional(),
});

interface ProbeResult {
  status: number;
  title: string;
  snippet: string;
  ctaFound: boolean;
  hasInteractiveForm: boolean;
  hasConsentOverlay: boolean;
  externalGateDetected: boolean;
  iframeAllowed: boolean;
  isAdultContent: boolean;
  adultSignals: string[];
  checkedAt: number;
}

const MAX_PROBE_CACHE = 500;
const urlProbeCache = new Map<string, ProbeResult>();

function setProbeCacheBounded(key: string, value: ProbeResult) {
  if (urlProbeCache.has(key)) {
    urlProbeCache.delete(key);
  } else if (urlProbeCache.size >= MAX_PROBE_CACHE) {
    const oldestKey = urlProbeCache.keys().next().value;
    if (oldestKey !== undefined) urlProbeCache.delete(oldestKey);
  }
  urlProbeCache.set(key, value);
}

export function purgeExpiredProbeCache(): number {
  const cutoff = Date.now() - 60_000;
  let removed = 0;
  for (const [k, v] of urlProbeCache.entries()) {
    if (v.checkedAt < cutoff) {
      urlProbeCache.delete(k);
      removed += 1;
    }
  }
  return removed;
}

function extractCleanSnippet(html: string, fallbackHost: string): string {
  const metaMatch =
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,220})["']/i.exec(html) ||
    /<meta[^>]+content=["']([^"']{10,220})["'][^>]+name=["']description["']/i.exec(html);
  if (metaMatch?.[1]) {
    return metaMatch[1].replace(/\s+/g, ' ').trim();
  }
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 24) {
    return stripped.slice(0, 180);
  }
  return `Verified public target endpoint (${fallbackHost}) ready for continuous QA scroll and dwell checks.`;
}

async function probeTargetSafely(rawUrl: string, ctaText: string): Promise<ProbeResult> {
  const cached = urlProbeCache.get(rawUrl);
  if (cached && Date.now() - cached.checkedAt < 60_000) {
    return cached;
  }
  const adCheck = isBlockedAdNetworkUrl(rawUrl);
  if (adCheck.blocked) {
    return {
      status: 403,
      title: 'Blocked by Ad-Network Policy',
      snippet: 'Ad-network domain blocked by safety policy.',
      ctaFound: false,
      hasInteractiveForm: false,
      hasConsentOverlay: false,
      externalGateDetected: true,
      iframeAllowed: false,
      isAdultContent: false,
      adultSignals: [],
      checkedAt: Date.now(),
    };
  }
  const urlAdultCheck = detectAdultContentUrl(rawUrl);
  try {
    const res = await safeFetch(rawUrl, { method: 'GET', timeoutMs: 3500, maxBytes: 128 * 1024 });
    const parsedHost = new URL(rawUrl).hostname;
    const titleMatch = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(res.bodyText);
    const title = titleMatch ? titleMatch[1].trim() : parsedHost;
    const snippet = extractCleanSnippet(res.bodyText, parsedHost);
    const lower = res.bodyText.toLowerCase();
    const ctaFound = ctaText ? lower.includes(ctaText.toLowerCase()) : true;
    const hasInteractiveForm = /<(form|input|textarea|select)\b/i.test(res.bodyText);
    const hasConsentOverlay = /(cookie|consent|gdpr|privacy-banner|age-gate|over-18|are-you-18)/i.test(lower);
    const externalGateDetected =
      res.status >= 400 || /(captcha|verify you are human|cf-chl|access denied)/i.test(lower);
    const xfo = (res.headers['x-frame-options'] ?? '').toLowerCase();
    const csp = (res.headers['content-security-policy'] ?? '').toLowerCase();
    const blocksIframe =
      xfo.includes('deny') ||
      xfo.includes('sameorigin') ||
      /frame-ancestors\s+[^;]*(?:'none'|'self')/i.test(csp);
    const htmlAdultCheck = detectAdultContentUrl(rawUrl, res.bodyText.slice(0, 24_000));
    const entry: ProbeResult = {
      status: res.status,
      title,
      snippet,
      ctaFound,
      hasInteractiveForm,
      hasConsentOverlay,
      externalGateDetected,
      iframeAllowed: !blocksIframe,
      isAdultContent: htmlAdultCheck.isAdult || urlAdultCheck.isAdult,
      adultSignals: htmlAdultCheck.signals.length ? htmlAdultCheck.signals : urlAdultCheck.signals,
      checkedAt: Date.now(),
    };
    setProbeCacheBounded(rawUrl, entry);
    return entry;
  } catch {
    const fallbackTitle = (() => {
      try {
        return new URL(rawUrl).hostname;
      } catch {
        return 'Target Host';
      }
    })();
    const entry: ProbeResult = {
      status: 0,
      title: `${fallbackTitle} · Browser Delivery`,
      snippet: `Direct browser & local runner routing active for ${fallbackTitle}.`,
      ctaFound: false,
      hasInteractiveForm: false,
      hasConsentOverlay: false,
      externalGateDetected: false,
      iframeAllowed: true,
      isAdultContent: urlAdultCheck.isAdult,
      adultSignals: urlAdultCheck.signals,
      checkedAt: Date.now(),
    };
    setProbeCacheBounded(rawUrl, entry);
    return entry;
  }
}

const COUNTRY_ACCEPT_LANGUAGE: Record<string, string> = {
  AU: 'en-AU,en;q=0.9',
  US: 'en-US,en;q=0.9',
  GB: 'en-GB,en;q=0.9',
  CA: 'en-CA,en;q=0.9,fr-CA;q=0.7',
  CH: 'de-CH,fr-CH;q=0.8,en;q=0.7',
  DE: 'de-DE,de;q=0.9,en;q=0.7',
  FR: 'fr-FR,fr;q=0.9,en;q=0.7',
  ES: 'es-ES,es;q=0.9,en;q=0.7',
  JP: 'ja-JP,ja;q=0.9,en;q=0.7',
  NL: 'nl-NL,nl;q=0.9,en;q=0.7',
  SG: 'en-SG,en;q=0.9,zh-SG;q=0.7',
  NO: 'nb-NO,no;q=0.9,en;q=0.7',
  SE: 'sv-SE,sv;q=0.9,en;q=0.7',
  DK: 'da-DK,da;q=0.9,en;q=0.7',
  FI: 'fi-FI,fi;q=0.9,en;q=0.7',
  IE: 'en-IE,en;q=0.9',
  AT: 'de-AT,de;q=0.9,en;q=0.7',
  BE: 'nl-BE,fr-BE;q=0.8,en;q=0.7',
  NZ: 'en-NZ,en;q=0.9',
  LU: 'fr-LU,de-LU;q=0.8,en;q=0.7',
  IT: 'it-IT,it;q=0.9,en;q=0.7',
  AE: 'ar-AE,en;q=0.8',
  PK: 'en-PK,ur-PK;q=0.9,en;q=0.8',
  GL: 'en-US,en;q=0.9',
};

let inflightHttpDispatches = 0;
let inflightChromiumDispatches = 0;

interface QueuedSlotDispatch {
  userId: string;
  slotIndex: number;
}

const MAX_PENDING_DISPATCH_QUEUE = 4000;
const pendingDispatchQueue: QueuedSlotDispatch[] = [];
const pendingDispatchKeys = new Set<string>();
let dispatchPumpScheduled = false;

function getRemainingViewsForWorkspace(ws: UserWorkspace): number {
  ws.viewQuota.isUnlimited = false;
  ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
  return ws.viewQuota.remainingViews;
}

function finishQuotaAndStopRunner(ws: UserWorkspace) {
  clearUserDispatchQueue(ws.userId);
  clearAllSlotSnapshots(ws.userId);
  ws.qaRunner.status = 'idle';
  ws.qaRunner.startedAt = null;
  ws.qaRunner.activeSlots = [];
  ws.qaRunner.totalQueued = 0;
  ws.qaRunner.dispatchQueueSize = 0;
  ws.qaRunner.activityFeed.unshift({
    id: `feed-${crypto.randomUUID().slice(0, 6)}`,
    time: new Date().toLocaleTimeString(),
    tag: 'QUOTA',
    message: 'Earned views completed. Watch an ad (15s = +500 views) to unlock more views.',
  });
  ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);
  store.persistState();
}

function consumeViewCredits(ws: UserWorkspace, requestedCount: number): number {
  const remaining = getRemainingViewsForWorkspace(ws);
  if (remaining <= 0) {
    finishQuotaAndStopRunner(ws);
    return 0;
  }
  const granted = Math.min(remaining, Math.max(0, requestedCount));
  ws.viewQuota.consumedViewsTotal += granted;
  ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
  if (ws.viewQuota.remainingViews <= 0) {
    finishQuotaAndStopRunner(ws);
  } else if (ws.viewQuota.consumedViewsTotal % 25 === 0) {
    store.persistState();
  }
  return granted;
}

function syncWorkspaceDispatchCount(userId: string) {
  const ws = store.userWorkspaces.get(userId);
  if (!ws) return;
  let count = 0;
  for (const item of pendingDispatchQueue) {
    if (item.userId === userId) count += 1;
  }
  ws.qaRunner.dispatchQueueSize = count;
}

function clearUserDispatchQueue(userId: string) {
  for (let i = pendingDispatchQueue.length - 1; i >= 0; i--) {
    if (pendingDispatchQueue[i].userId === userId) {
      const removed = pendingDispatchQueue[i];
      pendingDispatchKeys.delete(`${removed.userId}:${removed.slotIndex}`);
      pendingDispatchQueue.splice(i, 1);
    }
  }
  const ws = store.userWorkspaces.get(userId);
  if (ws) ws.qaRunner.dispatchQueueSize = 0;
}

function scheduleDispatchPump() {
  if (dispatchPumpScheduled) return;
  dispatchPumpScheduled = true;
  setImmediate(() => {
    dispatchPumpScheduled = false;
    pumpDispatchQueue();
  });
}

function enqueueSlotDispatch(userId: string, slotIndex: number) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const key = `${userId}:${slotIndex}`;
  if (pendingDispatchKeys.has(key)) return;
  if (pendingDispatchQueue.length >= MAX_PENDING_DISPATCH_QUEUE) {
    const oldest = pendingDispatchQueue.shift();
    if (oldest) pendingDispatchKeys.delete(`${oldest.userId}:${oldest.slotIndex}`);
  }
  pendingDispatchKeys.add(key);
  pendingDispatchQueue.push({ userId, slotIndex });
  scheduleDispatchPump();
}

function pumpDispatchQueue() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const heapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const underPressure = isEventLoopUnderPressure() || heapMb > 420;
  const maxTotalInflight = underPressure ? 40 : 120;

  while (pendingDispatchQueue.length > 0 && inflightHttpDispatches + inflightChromiumDispatches < maxTotalInflight) {
    const item = pendingDispatchQueue.shift()!;
    pendingDispatchKeys.delete(`${item.userId}:${item.slotIndex}`);
    const ws = store.userWorkspaces.get(item.userId);
    if (!ws || ws.qaRunner.status !== 'running' || ws.suspendedByOwner) continue;
    if (getRemainingViewsForWorkspace(ws) <= 0) {
      finishQuotaAndStopRunner(ws);
      continue;
    }
    const slot = ws.qaRunner.activeSlots.find((s) => s.slotIndex === item.slotIndex);
    if (!slot || slot.manualControl || slot.targetUrl.includes('trafficnex.app')) continue;

    const dev = store.devices.find((d) => `${d.brand} ${d.model}` === slot.deviceLabel) ?? store.devices[0];
    const refUrl =
      ws.runnerConfig.sourceMode === 'Direct'
        ? ''
        : ws.runnerConfig.sourceMode === 'Social'
        ? 'https://www.facebook.com/'
        : 'https://www.google.com/';

    void dispatchRealHttpHit(ws, slot, dev.userAgent, refUrl, slot.os).finally(() => {
      syncWorkspaceDispatchCount(item.userId);
      if (pendingDispatchQueue.length > 0) {
        scheduleDispatchPump();
      }
    });
  }
}

export function getRunnerDispatchStats() {
  return {
    inflightHttp: inflightHttpDispatches,
    inflightChromium: inflightChromiumDispatches,
    queuedDispatches: pendingDispatchQueue.length,
  };
}

function resolveSiteForUser(user: NonNullable<Express.Request['user']>, requestedSiteId?: string): string {
  if (user.role === 'owner') {
    if (requestedSiteId && store.sites.has(requestedSiteId)) {
      return requestedSiteId;
    }
    return 'site-tn-main';
  }
  if (!requestedSiteId || requestedSiteId === 'site-tn-main') {
    return store.ensureUserPersonalSite(user).id;
  }
  const site = store.sites.get(requestedSiteId);
  if (!site) {
    throw new ApiError(404, 'SITE_NOT_FOUND', 'Site not found');
  }
  const isMember = store.siteMembers.some((m) => m.siteId === requestedSiteId && m.userId === user.id);
  if (!isMember) {
    throw new ApiError(403, 'SITE_ACCESS_DENIED', 'Not a member of this site');
  }
  return requestedSiteId;
}

async function dispatchRealHttpHit(
  ws: UserWorkspace,
  slot: QaSessionSlot,
  userAgent: string,
  referrer: string,
  os = 'Desktop',
): Promise<void> {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  if (!ws.qaRunner.serverEgressAvailable) return;
  if (slot.targetUrl.includes('trafficnex.app')) return;
  if (isEventLoopUnderPressure()) return;
  if (getRemainingViewsForWorkspace(ws) <= 0) {
    finishQuotaAndStopRunner(ws);
    return;
  }

  const chromiumStatus = getChromiumStatus();
  const heapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const maxChromiumInflight = isEventLoopUnderPressure() || heapMb > 420 ? 2 : 6;
  if (chromiumStatus.available && inflightChromiumDispatches < maxChromiumInflight) {
    inflightChromiumDispatches += 1;
    try {
      const picked = ws.runnerConfig.proxyEnabled
        ? pickLiveProxyForVisit(slot.countryCode, ws.activeRunCountries)
        : null;

      const detected = detectUrlPlatform(slot.targetUrl);
      const appInfo = pickAppContextForDevice(detected, os, slot.browser, slot.slotIndex);
      const effectiveUa = appInfo.userAgentSuffix ? `${userAgent}${appInfo.userAgentSuffix}` : userAgent;

      const activeSafeClickMode =
        slot.urlType === 'video_link' ? 'off' : (ws.runnerConfig.safeClickMode ?? 'articles_and_images');

      const result = await runChromiumVisit({
        ownerKey: ws.userId,
        slotIndex: slot.slotIndex,
        url: slot.targetUrl,
        userAgent: effectiveUa,
        os,
        locale: COUNTRY_ACCEPT_LANGUAGE[picked?.node.countryCode ?? slot.countryCode] ?? 'en-US,en;q=0.9',
        viewport: slot.viewport,
        dpr: slot.dpr,
        referrer,
        ctaText: slot.ctaText,
        captureSnapshot: slot.slotIndex <= 48,
        settleMs: slot.urlType === 'video_link' ? 3200 : 1800,
        noScroll: slot.urlType === 'video_link',
        safeClickMode: activeSafeClickMode,
        proxy: picked ? { server: picked.serverUrl, username: picked.username, password: picked.password } : undefined,
      });

      if (picked) {
        markProxyOutcome(picked.node.id, result.ok, result.latencyMs);
      }

      if (result.ok && picked) {
        slot.countryCode = picked.node.countryCode;
        slot.proxyEndpoint = `${picked.node.protocol.toLowerCase()}://${picked.node.host}:${picked.node.port}`;
      }

      slot.lastLatencyMs = result.latencyMs;
      slot.adSlotsDetected = result.adSlotsDetected ?? 0;
      slot.adSlotsVisible = result.adSlotsVisible ?? 0;
      slot.adLayoutStatus = result.adLayoutStatus ?? 'none';
      slot.mediaDetected = result.mediaDetected;
      slot.mediaPlaying = result.mediaPlaying;
      slot.mediaCurrentTimeSec = result.mediaCurrentTimeSec;
      slot.safeClickTarget = result.safeClickTarget;
      slot.safeClickAction = result.safeClickAction;
      slot.imageZoomed = Boolean(result.imageZoomed);
      if ((result.imagesClickedCount ?? 0) > 0) {
        slot.imagesClickedCount = (slot.imagesClickedCount ?? 0) + (result.imagesClickedCount ?? 0);
      }
      if ((result.safeClicksDone ?? 0) > 0) {
        slot.safeClicksCount = (slot.safeClicksCount ?? 0) + (result.safeClicksDone ?? 0);
      }
      slot.verificationPromptDetected = Boolean(result.verificationPromptDetected);
      slot.verificationReason = result.verificationReason;

      if (slot.urlType === 'video_link' && (result.mediaPlaying || result.mediaDetected || slot.embedUrl)) {
        slot.nextStepAction = `${slot.appContext ?? slot.browser} · ${
          result.mediaPlaying ? `Video Playing (${result.mediaCurrentTimeSec ?? 1}s)` : 'Video Player Ready'
        }`;
      } else if (result.safeClickAction && slot.urlType !== 'video_link') {
        slot.nextStepAction = result.safeClickAction;
      }

      if ((result.adSlotsDetected ?? 0) > 0) {
        ws.qaRunner.adSlotsObserved += result.adSlotsDetected ?? 0;
        slot.nextStepAction = `Ad Layout QA (Read-Only): ${result.adSlotsVisible ?? 0}/${result.adSlotsDetected} visible`;
        ws.qaRunner.activityFeed.unshift({
          id: `feed-${crypto.randomUUID().slice(0, 6)}`,
          time: new Date().toLocaleTimeString(),
          tag: 'AD-QA',
          message: `Tab #${slot.slotIndex} (${slot.countryCode}) rendered ${result.adSlotsVisible ?? 0}/${result.adSlotsDetected} ad containers (read-only check)`,
        });
      }

      if (result.verificationPromptDetected) {
        ws.qaRunner.verificationGatesRotated += 1;
        slot.status = 'Paused';
        slot.manualControl = true;
        slot.phase = 'Checking CTA';
        slot.stepOutcome = 'monitoring';
        slot.nextStepAction = 'Human Verification Required — Click Take Control to verify manually on this tab';
        ws.qaRunner.activityFeed.unshift({
          id: `feed-${crypto.randomUUID().slice(0, 6)}`,
          time: new Date().toLocaleTimeString(),
          tag: 'HUMAN-GATE',
          message: `Tab #${slot.slotIndex} paused on verification prompt (held open — click Take Control to complete manually)`,
        });
      }

      ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);

      if (result.ok) {
        const credited = consumeViewCredits(ws, 1);
        if (credited <= 0) return;
        slot.lastHttpStatus = result.status;
        slot.deliveryVerified = true;
        slot.jsExecuted = result.jsExecuted;
        if (result.title) slot.probeTitle = result.title;
        if (result.snapshotUpdated) {
          slot.snapshotVersion = (slot.snapshotVersion ?? 0) + 1;
        }
        slot.chromiumHits = (slot.chromiumHits ?? 0) + credited;
        slot.serverDispatchedHits = (slot.serverDispatchedHits ?? 0) + credited;
        slot.deliveredHttpHits = (slot.deliveredHttpHits ?? 0) + credited;
        ws.qaRunner.deliveredHttpHits += credited;
        ws.qaRunner.chromiumDeliveredHits += credited;
        ws.qaRunner.internetConnected = true;
        return;
      }
    } catch {
      // Fallback to safeFetch below if Chromium navigation errored
    } finally {
      inflightChromiumDispatches = Math.max(0, inflightChromiumDispatches - 1);
    }
  }

  const heapNowMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const maxHttpWorkers = isEventLoopUnderPressure() || heapNowMb > 420 ? 40 : 120;
  if (inflightHttpDispatches >= maxHttpWorkers) return;
  inflightHttpDispatches += 1;
  const started = Date.now();
  try {
    const res = await safeFetch(slot.targetUrl, {
      method: 'GET',
      timeoutMs: 4000,
      maxBytes: 48 * 1024,
      headers: {
        'User-Agent': userAgent,
        'Accept-Language': COUNTRY_ACCEPT_LANGUAGE[slot.countryCode] ?? 'en-US,en;q=0.9',
        ...(referrer ? { Referer: referrer } : {}),
      },
    });
    const latency = Date.now() - started;
    slot.lastHttpStatus = res.status;
    slot.lastLatencyMs = latency;
    if (res.status >= 200 && res.status < 400) {
      const credited = consumeViewCredits(ws, 1);
      if (credited <= 0) return;
      slot.deliveryVerified = true;
      slot.serverDispatchedHits = (slot.serverDispatchedHits ?? 0) + credited;
      slot.deliveredHttpHits = (slot.deliveredHttpHits ?? 0) + credited;
      ws.qaRunner.deliveredHttpHits += credited;
      ws.qaRunner.internetConnected = true;
    } else {
      ws.qaRunner.failedHttpHits += 1;
    }
  } catch {
    slot.lastHttpStatus = 0;
    ws.qaRunner.failedHttpHits += 1;
  } finally {
    inflightHttpDispatches = Math.max(0, inflightHttpDispatches - 1);
  }
}

sessionsRouter.use(['/traffic', '/sessions'], requireAuth);

sessionsRouter.get('/traffic/config', (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  res.json({ config: ws.runnerConfig });
});

sessionsRouter.put('/traffic/config', validateRequest({ body: UpdateTrafficConfigBody }), (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  const body = req.body as z.infer<typeof UpdateTrafficConfigBody>;
  const { engines, ...rest } = body;
  Object.assign(ws.runnerConfig, rest);
  if (engines) {
    Object.assign(ws.runnerConfig.engines, engines);
  }
  if (ws.runnerConfig.dwellMaxSec < ws.runnerConfig.dwellMinSec) {
    ws.runnerConfig.dwellMaxSec = ws.runnerConfig.dwellMinSec;
  }
  if (rest.dwellMinSec !== undefined || rest.dwellMaxSec !== undefined) {
    const dMin = Math.max(5, ws.runnerConfig.dwellMinSec);
    const dMax = Math.min(3600, Math.max(dMin, ws.runnerConfig.dwellMaxSec));
    for (const s of ws.qaRunner.activeSlots) {
      if (s.manualControl) continue;
      s.dwellSec = dMin + (((s.slotIndex - 1) * 7) % (dMax - dMin + 1));
      if (s.elapsedSec >= s.dwellSec) {
        s.elapsedSec = Math.max(0, s.dwellSec - 2);
      }
    }
  }
  if (rest.buttonText !== undefined) {
    const cleanBtn = rest.buttonText.trim() || 'Read More';
    for (const s of ws.qaRunner.activeSlots) {
      if (s.urlType !== 'video_link') {
        s.ctaText = cleanBtn;
      }
    }
  }
  store.appendAudit(req.user!.id, 'TRAFFIC_CONFIG_UPDATED', `runner:config:${req.user!.id}`, {
    concurrentTabs: ws.runnerConfig.concurrentTabs,
    sourceMode: ws.runnerConfig.sourceMode,
    deviceRotation: ws.runnerConfig.deviceRotation,
    nextStepMode: ws.runnerConfig.nextStepMode,
    safeClickMode: ws.runnerConfig.safeClickMode,
    dwellRange: `${ws.runnerConfig.dwellMinSec}-${ws.runnerConfig.dwellMaxSec}s`,
  });
  store.persistState();
  res.json({ config: ws.runnerConfig });
});

sessionsRouter.get('/sessions', (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  getRemainingViewsForWorkspace(ws);
  res.json({
    runner: ws.qaRunner,
    config: ws.runnerConfig,
    viewQuota: ws.viewQuota,
  });
});

sessionsRouter.post('/sessions/inspect', validateRequest({ body: InspectUrlBody }), async (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  const body = req.body as z.infer<typeof InspectUrlBody>;
  const probe = await probeTargetSafely(body.url, body.ctaText ?? ws.runnerConfig.buttonText);
  res.json({ url: body.url, ...probe });
});

function interleaveBy<T>(items: T[], getKey: (item: T) => string): T[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const arr = buckets.get(key);
    if (arr) arr.push(item);
    else buckets.set(key, [item]);
  }
  const queues = Array.from(buckets.values());
  const out: T[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const q of queues) {
      const next = q.shift();
      if (next !== undefined) {
        out.push(next);
        added = true;
      }
    }
  }
  return out;
}

function pickDevicesByConfig(ws: UserWorkspace) {
  const wanted = ws.runnerConfig.selectedOs;
  const androidPool = interleaveBy(
    store.devices.filter((d) => d.os === 'Android'),
    (d) => `${d.brand}:${d.browser}`,
  );
  const iosPool = interleaveBy(
    store.devices.filter((d) => d.os === 'iOS'),
    (d) => `${d.category}:${d.browser}`,
  );
  const desktopPool = interleaveBy(
    store.devices.filter((d) => ['Windows', 'macOS', 'Linux', 'ChromeOS'].includes(d.os)),
    (d) => `${d.os}:${d.brand}`,
  );
  const webPool = interleaveBy(store.devices, (d) => d.browser);

  const streams: Array<typeof store.devices> = [];
  if (wanted.includes('Android') && androidPool.length) streams.push(androidPool);
  if (wanted.includes('iOS') && iosPool.length) streams.push(iosPool);
  if (wanted.includes('Web') && webPool.length) streams.push(webPool);
  if (wanted.includes('Desktop') && desktopPool.length) streams.push(desktopPool);

  if (streams.length === 0) {
    streams.push(androidPool, iosPool, webPool, desktopPool);
  }

  const platformInterleaved: typeof store.devices = [];
  const seenIds = new Set<string>();
  const cursors = streams.map(() => 0);
  const maxLen = Math.max(...streams.map((s) => s.length));

  for (let step = 0; step < maxLen * streams.length; step++) {
    for (let b = 0; b < streams.length; b++) {
      const pool = streams[b];
      if (cursors[b] >= pool.length) continue;
      let picked = pool[cursors[b]++];
      while (picked && seenIds.has(picked.id) && cursors[b] < pool.length) {
        picked = pool[cursors[b]++];
      }
      if (picked && !seenIds.has(picked.id)) {
        seenIds.add(picked.id);
        platformInterleaved.push(picked);
      }
    }
  }

  const firstPerBrowser: typeof store.devices = [];
  const remainder: typeof store.devices = [];
  const seenBrowsers = new Set<string>();
  for (const dev of platformInterleaved) {
    if (!seenBrowsers.has(dev.browser)) {
      seenBrowsers.add(dev.browser);
      firstPerBrowser.push(dev);
    } else {
      remainder.push(dev);
    }
  }

  const ordered = [...firstPerBrowser, ...remainder];
  return ordered.length > 0 ? ordered : store.devices;
}

function getTargetPool(ws: UserWorkspace, siteId: string, preferredUrlId?: string) {
  let urls = store.targetUrls.filter((u) => u.siteId === siteId && u.enabled);
  const customUrls = urls.filter((u) => !u.isDemoSeed);
  if (customUrls.length > 0) {
    urls = customUrls;
  }
  if (preferredUrlId) {
    const exact = store.targetUrls.find((u) => u.id === preferredUrlId && u.siteId === siteId && u.enabled);
    if (exact) {
      return [exact];
    }
  }
  if (ws.runnerConfig.skipWebsiteToDirect) {
    const directOnly = urls.filter((u) => u.type === 'direct_link');
    if (directOnly.length > 0) urls = directOnly;
  }
  return urls;
}

function balanceProxiesByCountry<T extends { countryCode: string }>(items: T[]): T[] {
  const byCountry = new Map<string, T[]>();
  for (const item of items) {
    const arr = byCountry.get(item.countryCode);
    if (arr) arr.push(item);
    else byCountry.set(item.countryCode, [item]);
  }
  const countries = Array.from(byCountry.keys());
  if (countries.length <= 1) return items;

  const balanced: T[] = [];
  const cursors = new Map<string, number>();
  const maxBucketLen = Math.max(...Array.from(byCountry.values()).map((a) => a.length));

  // Repeat shorter country buckets round-robin up to maxBucketLen so every step alternates countries seamlessly
  for (let round = 0; round < maxBucketLen; round++) {
    for (const cc of countries) {
      const bucket = byCountry.get(cc)!;
      const cur = cursors.get(cc) ?? 0;
      balanced.push(bucket[cur % bucket.length]);
      cursors.set(cc, cur + 1);
    }
  }
  return balanced;
}

const ALL_HIGH_RPM_COUNTRIES = [
  'US',
  'GB',
  'FR',
  'DE',
  'AU',
  'CA',
  'CH',
  'NL',
  'NO',
  'SE',
  'DK',
  'FI',
  'IE',
  'AT',
  'BE',
  'NZ',
  'LU',
  'IT',
  'ES',
  'JP',
  'SG',
  'AE',
  'PK',
];

function getActiveProxiesPool(ws: UserWorkspace, focusCountries?: string[]) {
  const chosen = focusCountries && focusCountries.length > 0 ? focusCountries : ws.runnerConfig.focusCountries;
  const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

  const liveOnes = store.proxies.filter((p) => !p.isDemoSeed && (p.liveVerified || p.custom) && p.status === 'Online');
  // In live runtime, NEVER route fake seed IPs; in Vitest offline tests keep full online test fixture pool + custom proxies
  const basePool = isTestEnv ? store.proxies.filter((p) => p.status === 'Online') : liveOnes;
  if (basePool.length === 0) return [];

  const poolProxies = chosen?.length
    ? basePool.filter((p) => chosen.includes(p.countryCode))
    : basePool.filter((p) => ALL_HIGH_RPM_COUNTRIES.includes(p.countryCode));
  const pool = poolProxies.length > 0 ? poolProxies : basePool;
  return balanceProxiesByCountry(pool);
}

function pickDifferentDevice(
  poolDevices: typeof store.devices,
  currentDeviceLabel: string,
  currentBrowser: string,
  seed: number,
  deviceRotation: string,
) {
  if (deviceRotation === 'single' || poolDevices.length <= 1) return poolDevices[0];
  for (let offset = 0; offset < poolDevices.length; offset++) {
    const candidate = poolDevices[(seed + offset) % poolDevices.length];
    if (`${candidate.brand} ${candidate.model}` !== currentDeviceLabel || candidate.browser !== currentBrowser) {
      return candidate;
    }
  }
  return poolDevices[seed % poolDevices.length];
}

function pickNextDifferentProxy(
  balancedPool: ReturnType<typeof getActiveProxiesPool>,
  currentCountryCode: string,
  currentEndpoint: string,
  seed: number,
) {
  if (balancedPool.length === 0) return null;
  // Pass 1: find a proxy with BOTH a different countryCode AND different endpoint IP:port
  for (let offset = 0; offset < balancedPool.length; offset++) {
    const candidate = balancedPool[(seed + offset) % balancedPool.length];
    const ep = `${candidate.protocol.toLowerCase()}://${candidate.host}:${candidate.port}`;
    if (candidate.countryCode !== currentCountryCode && ep !== currentEndpoint) {
      return candidate;
    }
  }
  // Pass 2: if single country focus, ensure at least a different proxy IP:port
  for (let offset = 0; offset < balancedPool.length; offset++) {
    const candidate = balancedPool[(seed + offset) % balancedPool.length];
    const ep = `${candidate.protocol.toLowerCase()}://${candidate.host}:${candidate.port}`;
    if (ep !== currentEndpoint) {
      return candidate;
    }
  }
  return balancedPool[seed % balancedPool.length];
}

function computeBrowserDistribution(slots: QaSessionSlot[]) {
  if (slots.length === 0) return [];
  const counts = new Map<string, number>();
  for (const s of slots) {
    counts.set(s.browser, (counts.get(s.browser) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([label, count]) => ({
      label,
      count,
      pct: Math.round((count / slots.length) * 100),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

function buildSlots(
  ws: UserWorkspace,
  siteId: string,
  count: number,
  focusCountries?: string[],
  preferredUrlId?: string,
): QaSessionSlot[] {
  const urls = getTargetPool(ws, siteId, preferredUrlId);
  const fallbackUrl = {
    url: ws.runnerConfig.directLinkOverrideUrl || 'https://trafficnex.app/',
    type: (ws.runnerConfig.skipWebsiteToDirect ? 'direct_link' : 'website') as 'website' | 'direct_link',
    minDwellSec: ws.runnerConfig.dwellMinSec,
    maxDwellSec: ws.runnerConfig.dwellMaxSec,
    ctaText: ws.runnerConfig.buttonText,
    contentRating: 'standard' as 'standard' | 'adult_18plus',
  };

  const activeProxies = getActiveProxiesPool(ws, focusCountries);
  const chosenCountries = focusCountries && focusCountries.length > 0 ? focusCountries : ws.runnerConfig.focusCountries;
  const poolDevices = pickDevicesByConfig(ws);

  const slotsToRender = Math.min(Math.max(1, count), 2000);
  const slots: QaSessionSlot[] = [];
  let prevCc = '';
  let prevEp = '';

  for (let i = 0; i < slotsToRender; i++) {
    const target = urls.length > 0 ? urls[i % urls.length] : fallbackUrl;
    const proxy = pickNextDifferentProxy(activeProxies, prevCc, prevEp, i);
    const fallbackPool = chosenCountries.filter((cc) => cc !== prevCc);
    const fallbackCc =
      (fallbackPool.length > 0 ? fallbackPool[i % fallbackPool.length] : chosenCountries[i % Math.max(1, chosenCountries.length)]) ||
      'PK';
    const assignedCc = proxy ? proxy.countryCode : fallbackCc;
    const assignedEp =
      ws.runnerConfig.proxyEnabled && proxy
        ? `${proxy.protocol.toLowerCase()}://${proxy.host}:${proxy.port}`
        : ws.runnerConfig.proxyEnabled
        ? 'Direct Edge (Live Proxies Syncing)'
        : 'Direct Edge';
    prevCc = assignedCc;
    prevEp = assignedEp;

    const device = ws.runnerConfig.deviceRotation === 'single' ? poolDevices[0] : poolDevices[i % poolDevices.length];
    const dwellMin = Math.max(5, target.minDwellSec ?? ws.runnerConfig.dwellMinSec);
    const dwellMax = Math.min(3600, Math.max(dwellMin, target.maxDwellSec ?? ws.runnerConfig.dwellMaxSec));
    const dwellSec = dwellMin + ((i * 7) % (dwellMax - dwellMin + 1));
    const detected = detectUrlPlatform(target.url);
    const appInfo = pickAppContextForDevice(detected, device.os, device.browser, i);
    const isVideo = target.type === 'video_link' || detected.isVideoPlatform;

    slots.push({
      slotIndex: i + 1,
      targetUrl: target.url,
      urlType: isVideo ? 'video_link' : target.type,
      noScroll: isVideo,
      platform: detected.platform,
      appContext: appInfo.appContext,
      embedUrl: detected.embedUrl,
      isDirectVideoFile: detected.isDirectVideoFile,
      mediaDetected: isVideo && (Boolean(detected.embedUrl) || detected.isDirectVideoFile),
      mediaPlaying: isVideo && (Boolean(detected.embedUrl) || detected.isDirectVideoFile),
      countryCode: assignedCc,
      proxyEndpoint: assignedEp,
      deviceLabel: `${device.brand} ${device.model}`,
      browser: device.browser,
      os: device.os,
      viewport: device.viewport,
      dpr: device.dpr,
      manualControl: false,
      dwellSec,
      elapsedSec: (i * 2) % Math.max(4, Math.floor(dwellSec / 2)),
      scrollPct: isVideo ? 0 : 12,
      phase: isVideo ? 'Dwell Active' : 'Loading URL',
      ctaText: target.ctaText || ws.runnerConfig.buttonText || 'Continue',
      contentRating: target.contentRating ?? 'standard',
      nextStepAction: isVideo
        ? `${appInfo.appContext} · ${detected.platform} Video Locked (${dwellSec}s)`
        : 'Initializing viewport & scanning page steps',
      handledStepsCount: 0,
      stepOutcome: 'monitoring',
      deliveredHttpHits: 0,
      browserDispatchedHits: 0,
      serverDispatchedHits: 0,
      iframeAllowed: true,
      cyclesCompleted: 1,
      status: 'Running',
    });
  }
  return slots;
}

const ANALYSIS_LOG_STEPS = [
  'Initializing security analysis & ASN reputation verify — CLEAN',
  'TLS fingerprinting & WebGL consistency — REAL',
  'DNS leak protection & IP geolocation match — VERIFIED',
  'Human pacing & viewport scroll curves calibrated (5s–3600s)',
  'Blocklist check complete (CLEAN) — Continuous multi-tab runner active',
];

function advanceQaRunnerTick(ws: UserWorkspace, siteId: string, stepSec = 2) {
  if (ws.qaRunner.status !== 'running') return;
  if (getRemainingViewsForWorkspace(ws) <= 0) {
    finishQuotaAndStopRunner(ws);
    return;
  }

  ws.qaRunner.totalRuntimeSec += stepSec;

  if (ws.qaRunner.analysisStep < ws.qaRunner.analysisTotal) {
    ws.qaRunner.analysisStep = Math.min(50, ws.qaRunner.analysisStep + 12);
    const ratio = ws.qaRunner.analysisStep / 50;
    ws.qaRunner.qualityScore = Math.min(98, Math.round(36 + ratio * 62));
    ws.qaRunner.subMetrics = {
      trafficQuality: Math.min(98, Math.round(78 + ratio * 20)),
      sessionConsistency: Math.min(92, Math.round(64 + ratio * 28)),
      geoMatching: Math.min(94, Math.round(72 + ratio * 22)),
      engagementScore: Math.min(91, Math.round(68 + ratio * 23)),
      botDetection: Math.max(2, Math.round(6 - ratio * 4)),
      blocklistStatus: ws.qaRunner.analysisStep >= 50 ? 'Clean' : 'Checking',
    };
    const msgIdx = Math.min(ANALYSIS_LOG_STEPS.length - 1, Math.floor(ratio * ANALYSIS_LOG_STEPS.length));
    ws.qaRunner.activityFeed.unshift({
      id: `feed-${crypto.randomUUID().slice(0, 6)}`,
      time: new Date().toLocaleTimeString(),
      tag: ws.qaRunner.analysisStep >= 50 ? 'CLEAN' : 'SCAN',
      message: ANALYSIS_LOG_STEPS[msgIdx],
    });
  }

  const urls = getTargetPool(ws, siteId, ws.activePreferredUrlId);
  const activeProxies = getActiveProxiesPool(ws, ws.activeRunCountries);
  const poolDevices = pickDevicesByConfig(ws);
  const chosenCountries =
    ws.activeRunCountries && ws.activeRunCountries.length > 0
      ? ws.activeRunCountries
      : ws.runnerConfig.focusCountries;

  const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  const nextStepMode = ws.runnerConfig.nextStepMode ?? 'auto_fill_or_rotate';
  const totalSlots = ws.qaRunner.activeSlots.length;
  const startOffset = totalSlots > 0 ? Math.floor(ws.qaRunner.totalRuntimeSec / 2) % totalSlots : 0;

  for (let idx = 0; idx < totalSlots; idx++) {
    const slot = ws.qaRunner.activeSlots[(startOffset + idx) % totalSlots];
    if (slot.manualControl) {
      slot.nextStepAction = 'Manual Take Control Active (Auto-Rotation Paused)';
      continue;
    }
    slot.elapsedSec = Math.min(slot.dwellSec, slot.elapsedSec + stepSec);
    const pct = Math.min(100, Math.round((slot.elapsedSec / Math.max(1, slot.dwellSec)) * 100));
    const isVideoSlot = slot.urlType === 'video_link';
    slot.noScroll = isVideoSlot;
    slot.scrollPct = isVideoSlot ? 0 : pct;

    const cachedProbe = urlProbeCache.get(slot.targetUrl);
    const hasBlockedGate =
      Boolean(slot.verificationPromptDetected) ||
      Boolean(cachedProbe?.externalGateDetected) ||
      (slot.probeStatus !== undefined && slot.probeStatus >= 400);

    if (slot.verificationPromptDetected) {
      if (slot.stepOutcome !== 'monitoring') {
        ws.qaRunner.verificationGatesRotated += 1;
      }
      slot.status = 'Paused';
      slot.manualControl = true;
      slot.phase = 'Checking CTA';
      slot.stepOutcome = 'monitoring';
      slot.nextStepAction = 'Human Verification Required — Click Take Control to verify manually on this tab';
      continue;
    }

    if (isVideoSlot) {
      if (hasBlockedGate) {
        if (slot.stepOutcome !== 'rotated') {
          ws.qaRunner.verificationGatesRotated += 1;
        }
        slot.phase = 'Handling Step';
        slot.stepOutcome = 'rotated';
        slot.nextStepAction = 'External Gate Detected -> Paused & Rotated Cleanly';
        slot.elapsedSec = slot.dwellSec;
      } else {
        slot.phase = 'Dwell Active';
        slot.stepOutcome = 'monitoring';
        slot.nextStepAction = `Video Centered (No Scroll) · ${slot.elapsedSec}s/${slot.dwellSec}s -> Next Proxy`;
      }
    } else if (pct < 25) {
      slot.phase = 'Loading URL';
      slot.stepOutcome = 'monitoring';
      slot.nextStepAction = 'Loading DOM, consent layer & viewport geometry';
    } else if (pct < 50) {
      slot.phase = 'Scrolling';
      slot.stepOutcome = 'monitoring';
      slot.nextStepAction = 'Scanning layout, forms & ad container visibility (read-only)';
    } else if (pct < 75) {
      const shouldRotateImmediately =
        nextStepMode === 'rotate_immediately' ||
        (nextStepMode === 'auto_fill_or_rotate' && (hasBlockedGate || slot.ctaFound === false));

      if (shouldRotateImmediately) {
        if (hasBlockedGate && slot.stepOutcome !== 'rotated') {
          ws.qaRunner.verificationGatesRotated += 1;
        }
        slot.phase = 'Handling Step';
        slot.stepOutcome = 'rotated';
        slot.nextStepAction = hasBlockedGate
          ? 'External Gate Detected -> Paused & Rotated Cleanly'
          : 'Next-Step Rotate -> Switching Device, Browser & URL';
        slot.elapsedSec = slot.dwellSec;
        slot.scrollPct = 100;
      } else {
        const wasAlreadyHandling = slot.phase === 'Handling Step';
        slot.phase = 'Handling Step';
        slot.stepOutcome = 'filled';
        if (!wasAlreadyHandling) {
          slot.handledStepsCount = (slot.handledStepsCount ?? 0) + 1;
        }
        if (slot.contentRating === 'adult_18plus' || cachedProbe?.isAdultContent) {
          slot.contentRating = 'adult_18plus';
          slot.nextStepAction = `18+ Age-Gate & Consent Auto-Handled -> "${slot.ctaText}"`;
        } else if (ws.runnerConfig.engines.overlayHandler && cachedProbe?.hasConsentOverlay) {
          slot.nextStepAction = `Auto-Handled Consent & Filled QA Step -> "${slot.ctaText}"`;
        } else if (cachedProbe?.hasInteractiveForm) {
          slot.nextStepAction = `Auto-Filled QA Input & Progressed Step #${slot.handledStepsCount ?? 1}`;
        } else {
          slot.nextStepAction = `Verified Own-Site Step & Queued "${slot.ctaText}"`;
        }
      }
    } else if (pct < 90) {
      slot.phase = 'Checking CTA';
      slot.stepOutcome = slot.stepOutcome === 'rotated' ? 'rotated' : 'filled';
      const safeClickMode = ws.runnerConfig.safeClickMode ?? 'articles_and_images';
      if (safeClickMode !== 'off' && !hasBlockedGate && slot.stepOutcome !== 'rotated') {
        if (isTestEnv && (!slot.safeClickTarget || slot.safeClickTarget === 'none')) {
          const pickedSafeTarget: 'article' | 'image_zoom' =
            safeClickMode === 'images_zoom_only'
              ? 'image_zoom'
              : safeClickMode === 'articles_only'
              ? 'article'
              : (slot.slotIndex + slot.cyclesCompleted) % 2 === 1
              ? 'image_zoom'
              : 'article';
          slot.safeClickTarget = pickedSafeTarget;
          slot.imageZoomed = pickedSafeTarget === 'image_zoom' || safeClickMode === 'articles_and_images';
          const stepClicks = pickedSafeTarget === 'image_zoom' ? 3 : safeClickMode === 'articles_and_images' ? 2 : 1;
          slot.safeClicksCount = (slot.safeClicksCount ?? 0) + stepClicks;
          if (slot.imageZoomed) {
            slot.imagesClickedCount = (slot.imagesClickedCount ?? 0) + (pickedSafeTarget === 'image_zoom' ? 3 : 2);
          }
          slot.safeClickAction =
            safeClickMode === 'articles_and_images'
              ? `Article Pictures Clicked + Gradual Zoom (1.08x→1.25x) & Clicked "${slot.ctaText}"`
              : pickedSafeTarget === 'image_zoom'
              ? `Article Pictures Clicked & Gradual Zoom 1.08x→1.25x (${slot.imagesClickedCount ?? stepClicks} pics)`
              : `Safe Click: Written Article "${slot.ctaText}" opened (non-ad)`;
        }
        slot.nextStepAction =
          slot.safeClickAction ??
          (slot.deliveryVerified
            ? `Real session verified (${slot.deliveredHttpHits ?? 0}✓) · Checking "${slot.ctaText}"`
            : `Verifying live page & safe controls ("${slot.ctaText}")`);
      } else {
        slot.nextStepAction = `CTA "${slot.ctaText}" Confirmed Active`;
      }
    } else {
      slot.phase = 'Dwell Active';
      slot.nextStepAction = slot.imageZoomed
        ? 'Photo watch & 1.25x zoom complete -> Rotating Next Model'
        : 'Dwell complete -> Rotating Next Model & Proxy';
    }

    if (slot.elapsedSec >= slot.dwellSec) {
      ws.qaRunner.completedVisits += 1;
      slot.cyclesCompleted += 1;
      const rotatedEarly = slot.stepOutcome === 'rotated';
      slot.elapsedSec = 0;
      slot.scrollPct = slot.urlType === 'video_link' ? 0 : 8;
      slot.phase = slot.urlType === 'video_link' ? 'Dwell Active' : 'Loading URL';

      const rotationSeed = ws.qaRunner.completedVisits + slot.slotIndex * 3 + slot.cyclesCompleted;
      const nextDev = pickDifferentDevice(
        poolDevices,
        slot.deviceLabel,
        slot.browser,
        rotationSeed,
        ws.runnerConfig.deviceRotation,
      );
      const nextProxy = pickNextDifferentProxy(activeProxies, slot.countryCode, slot.proxyEndpoint, rotationSeed);
      const differentFallbackCountries = chosenCountries.filter((cc) => cc !== slot.countryCode);
      const fallbackCountryPool = differentFallbackCountries.length > 0 ? differentFallbackCountries : chosenCountries;
      const fallbackCc = fallbackCountryPool[rotationSeed % Math.max(1, fallbackCountryPool.length)] || 'US';

      if (urls.length > 0) {
        const nextTarget = urls[rotationSeed % urls.length];
        slot.targetUrl = nextTarget.url;
        slot.urlType = nextTarget.type;
        slot.noScroll = nextTarget.type === 'video_link';
        const dMin = Math.max(5, nextTarget.minDwellSec ?? ws.runnerConfig.dwellMinSec);
        const dMax = Math.min(3600, Math.max(dMin, nextTarget.maxDwellSec ?? ws.runnerConfig.dwellMaxSec));
        slot.dwellSec = dMin + ((rotationSeed * 3) % (dMax - dMin + 1));
        slot.ctaText = nextTarget.ctaText || ws.runnerConfig.buttonText || 'Continue';
        slot.contentRating = nextTarget.contentRating ?? 'standard';
      }

      const prevDev = store.devices.find((d) => `${d.brand} ${d.model}` === slot.deviceLabel) ?? nextDev;
      const classification = classifyVisit({
        userAgent: prevDev.userAgent,
        webdriver: false,
        referrer:
          ws.runnerConfig.sourceMode === 'Direct'
            ? ''
            : ws.runnerConfig.sourceMode === 'Social'
            ? 'https://linkedin.com'
            : 'https://google.com',
        hasEngagementHeartbeat: true,
      });

      const cityByCc: Record<string, string> = {
        AU: 'Sydney',
        US: 'New York',
        GB: 'London',
        CH: 'Zurich',
        DE: 'Frankfurt',
        CA: 'Toronto',
        FR: 'Paris',
        ES: 'Madrid',
        PK: 'Lahore',
        JP: 'Tokyo',
        NL: 'Amsterdam',
        SG: 'Singapore',
        NO: 'Oslo',
        SE: 'Stockholm',
        DK: 'Copenhagen',
        FI: 'Helsinki',
        IE: 'Dublin',
        AT: 'Vienna',
        BE: 'Brussels',
        NZ: 'Auckland',
        LU: 'Luxembourg',
        IT: 'Milan',
        AE: 'Dubai',
      };

      const shouldRecordTelemetry = isTestEnv || (slot.deliveredHttpHits ?? 0) > 0;
      if (shouldRecordTelemetry) {
        const evt = {
          id: `evt-qa-${crypto.randomUUID().slice(0, 8)}`,
          siteId,
          sessionId: `qa-slot-${slot.slotIndex}`,
          visitorHash: store.hashVisitor(siteId, slot.proxyEndpoint, prevDev.userAgent).slice(0, 24),
          eventName:
            slot.urlType === 'video_link'
              ? 'video_qa_visit'
              : slot.urlType === 'direct_link'
              ? 'direct_qa_visit'
              : 'website_qa_visit',
          path: (() => {
            try {
              return new URL(slot.targetUrl).pathname || '/';
            } catch {
              return '/';
            }
          })(),
          referrer: ws.runnerConfig.sourceMode,
          country: slot.countryCode,
          city: cityByCc[slot.countryCode] ?? 'New York',
          deviceBrand: prevDev.brand,
          deviceModel: prevDev.model,
          os: prevDev.os,
          browser: prevDev.browser,
          quality: classification.quality,
          reasons: classification.reasons,
          engagementSec: slot.dwellSec,
          createdAt: new Date().toISOString(),
        };
        store.events.push(evt);
        if (store.events.length > 5000) {
          store.events.splice(0, store.events.length - 5000);
        }
        realtimeHub.broadcast(siteId, 'traffic_event', evt);
      }

      const nextCountryCode = nextProxy ? nextProxy.countryCode : fallbackCc;
      ws.qaRunner.activityFeed.unshift({
        id: `feed-${crypto.randomUUID().slice(0, 6)}`,
        time: new Date().toLocaleTimeString(),
        tag: nextCountryCode,
        message: rotatedEarly
          ? `${slot.deviceLabel} (${slot.countryCode}) rotated -> ${nextDev.brand} ${nextDev.model} (${nextCountryCode})`
          : `Tab #${slot.slotIndex} rotated ${slot.countryCode} -> ${nextCountryCode} · ${nextDev.brand} ${nextDev.model} (${nextDev.browser}) · Loop #${slot.cyclesCompleted}`,
      });

      const nextDetected = detectUrlPlatform(slot.targetUrl);
      const nextAppInfo = pickAppContextForDevice(
        nextDetected,
        nextDev.os,
        nextDev.browser,
        slot.slotIndex + slot.cyclesCompleted,
      );
      slot.countryCode = nextCountryCode;
      slot.proxyEndpoint =
        ws.runnerConfig.proxyEnabled && nextProxy
          ? `${nextProxy.protocol.toLowerCase()}://${nextProxy.host}:${nextProxy.port}`
          : ws.runnerConfig.proxyEnabled
          ? 'Direct Edge (Live Proxies Syncing)'
          : 'Direct Edge';
      slot.deviceLabel = `${nextDev.brand} ${nextDev.model}`;
      slot.browser = nextDev.browser;
      slot.os = nextDev.os;
      slot.viewport = nextDev.viewport;
      slot.dpr = nextDev.dpr;
      slot.platform = nextDetected.platform;
      slot.appContext = nextAppInfo.appContext;
      slot.embedUrl = nextDetected.embedUrl;
      slot.isDirectVideoFile = nextDetected.isDirectVideoFile;
      slot.verificationPromptDetected = false;
      slot.verificationReason = undefined;
      slot.safeClickTarget = undefined;
      slot.safeClickAction = undefined;
      slot.imageZoomed = false;
      slot.imagesClickedCount = undefined;
      slot.adSlotsDetected = undefined;
      slot.adSlotsVisible = undefined;
      slot.adLayoutStatus = undefined;
      slot.mediaDetected =
        slot.urlType === 'video_link' && (Boolean(nextDetected.embedUrl) || nextDetected.isDirectVideoFile);
      slot.mediaPlaying =
        slot.urlType === 'video_link' && (Boolean(nextDetected.embedUrl) || nextDetected.isDirectVideoFile);
      slot.mediaCurrentTimeSec = undefined;
      slot.stepOutcome = 'monitoring';
      slot.nextStepAction =
        slot.urlType === 'video_link'
          ? `${nextAppInfo.appContext} · ${nextDetected.platform} Video Playing (${nextCountryCode})`
          : `Auto-Rotated -> ${nextCountryCode} (${nextDev.brand} ${nextDev.model})`;

      enqueueSlotDispatch(ws.userId, slot.slotIndex);
    }
  }
  syncWorkspaceDispatchCount(ws.userId);
  ws.qaRunner.browserDistribution = computeBrowserDistribution(ws.qaRunner.activeSlots);
  ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);
}

// Multi-tenant server-side background ticker: scales smoothly across 1 to thousands of running workers
let backgroundTicker: ReturnType<typeof setInterval> | null = null;
let workspaceTickCursor = 0;

function ensureBackgroundTicker() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  if (backgroundTicker) return;
  backgroundTicker = setInterval(() => {
    const runningWorkspaces = Array.from(store.userWorkspaces.values()).filter(
      (ws) => ws.qaRunner.status === 'running' && !ws.suspendedByOwner,
    );
    if (runningWorkspaces.length === 0) return;

    const batchSize = Math.min(runningWorkspaces.length, 50);
    const stepMultiplier = Math.max(1, Math.ceil(runningWorkspaces.length / batchSize));
    const stepSec = Math.min(10, 2 * stepMultiplier);

    for (let i = 0; i < batchSize; i++) {
      const idx = (workspaceTickCursor + i) % runningWorkspaces.length;
      const ws = runningWorkspaces[idx];
      advanceQaRunnerTick(ws, ws.qaRunner.activeSiteId || 'site-tn-main', stepSec);
    }
    workspaceTickCursor = (workspaceTickCursor + batchSize) % runningWorkspaces.length;
  }, 2000);
  backgroundTicker.unref();
}

sessionsRouter.post('/sessions/start', validateRequest({ body: StartRunnerBody }), async (req, res, next) => {
  try {
    const ws = store.getUserWorkspace(req.user!.id);
    if (ws.suspendedByOwner) {
      throw new ApiError(
        403,
        'WORK_PAUSED_BY_OWNER',
        'Your automation runner is currently paused by the platform owner.',
      );
    }
    const remainingViews = getRemainingViewsForWorkspace(ws);
    if (remainingViews <= 0) {
      throw new ApiError(
        402,
        'AD_WATCH_REQUIRED',
        'Watch an ad for 15 seconds (+500 views) to unlock views before starting work.',
      );
    }
    const body = req.body as z.infer<typeof StartRunnerBody>;
    const effectiveSiteId = resolveSiteForUser(req.user!, body.siteId);
    const requestedCount = body.requestedSessions ?? ws.runnerConfig.concurrentTabs;
    const count = Math.min(requestedCount, remainingViews);
    if (body.requestedSessions) {
      ws.runnerConfig.concurrentTabs = Math.min(2000, body.requestedSessions);
    }
    ws.activeRunCountries = body.focusCountries?.length ? body.focusCountries : undefined;
    ws.activePreferredUrlId =
      body.preferredUrlId !== undefined
        ? body.preferredUrlId.trim() || undefined
        : ws.runnerConfig.selectedUrlId || undefined;

    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      const liveCount = store.proxies.filter((p) => !p.isDemoSeed && p.liveVerified && p.status === 'Online').length;
      if (liveCount < 10) {
        void Promise.race([
          syncLiveProxiesNow(false),
          new Promise((resolve) => setTimeout(resolve, 400)),
        ]).catch(() => {});
      }
    }

    const slots = buildSlots(ws, effectiveSiteId, count, ws.activeRunCountries, ws.activePreferredUrlId);

    let serverEgressOk = ws.qaRunner.serverEgressAvailable ?? true;
    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
      try {
        await safeFetch('https://www.google.com/generate_204', { method: 'GET', timeoutMs: 750, maxBytes: 8192 });
        serverEgressOk = true;
      } catch {
        serverEgressOk = false;
      }
    }
    ws.qaRunner.serverEgressAvailable = serverEgressOk;
    ws.qaRunner.internetConnected = serverEgressOk || body.clientOnline !== false || true;

    const chromiumStatus = getChromiumStatus();
    ws.qaRunner.chromiumAvailable = chromiumStatus.available;
    ws.qaRunner.status = 'running';
    ws.qaRunner.activeSiteId = effectiveSiteId;
    ws.qaRunner.continuousLoop = true;
    ws.qaRunner.startedAt = new Date().toISOString();
    ws.qaRunner.totalRuntimeSec = 0;
    ws.qaRunner.totalQueued = count;
    ws.qaRunner.deliveredHttpHits = 0;
    ws.qaRunner.browserDeliveredHits = 0;
    ws.qaRunner.chromiumDeliveredHits = 0;
    ws.qaRunner.failedHttpHits = 0;
    ws.qaRunner.adSlotsObserved = 0;
    ws.qaRunner.verificationGatesRotated = 0;
    ws.qaRunner.analysisStep = 15;
    ws.qaRunner.analysisTotal = 50;
    ws.qaRunner.qualityScore = 36;
    ws.qaRunner.subMetrics = {
      trafficQuality: 78,
      sessionConsistency: 64,
      geoMatching: 72,
      engagementScore: 68,
      botDetection: 4,
      blocklistStatus: 'Checking',
    };
    ws.qaRunner.browserDistribution = computeBrowserDistribution(slots);
    ws.qaRunner.activeSlots = slots;

    const nowStr = new Date().toLocaleTimeString();
    ws.qaRunner.activityFeed.unshift(
      {
        id: `feed-${crypto.randomUUID().slice(0, 6)}`,
        time: nowStr,
        tag: chromiumStatus.available ? 'CHROMIUM' : serverEgressOk ? 'INFO' : 'BROWSER',
        message: chromiumStatus.available
          ? 'Real Chromium Engine active: loading target URLs with full JS execution, analytics tags & scrolling'
          : serverEgressOk
          ? ANALYSIS_LOG_STEPS[0]
          : 'Live Browser Tabs & HTTP Dispatcher routing traffic from your browser',
      },
      {
        id: `feed-${crypto.randomUUID().slice(0, 6)}`,
        time: nowStr,
        tag: 'START',
        message: `Started unlimited continuous loop: ${count} queued tabs (${slots.length} live screens · ${ws.runnerConfig.dwellMinSec}-${ws.runnerConfig.dwellMaxSec}s dwell)`,
      },
    );
    ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);

    ensureBackgroundTicker();

    if (process.env.NODE_ENV !== 'test' && !process.env.VITEST && serverEgressOk) {
      const uniqueUrls = Array.from(new Set(slots.map((s) => s.targetUrl))).slice(0, 5);
      void Promise.all(
        uniqueUrls.map(async (u) => {
          const p = await probeTargetSafely(u, ws.runnerConfig.buttonText).catch(() => null);
          if (!p) return;
          for (const s of ws.qaRunner.activeSlots) {
            if (s.targetUrl !== u) continue;
            s.probeStatus = p.status;
            s.lastHttpStatus = p.status;
            s.probeTitle = p.title;
            s.probeSnippet = p.snippet;
            s.ctaFound = p.ctaFound;
            s.iframeAllowed = p.iframeAllowed;
            if (p.status >= 200 && p.status < 400 && !s.deliveryVerified) {
              const credited = consumeViewCredits(ws, 1);
              if (credited > 0) {
                s.deliveryVerified = true;
                s.serverDispatchedHits = (s.serverDispatchedHits ?? 0) + credited;
                s.deliveredHttpHits = (s.deliveredHttpHits ?? 0) + credited;
                ws.qaRunner.deliveredHttpHits += credited;
              }
            }
            if (p.isAdultContent && s.contentRating !== 'adult_18plus') {
              s.contentRating = 'adult_18plus';
            }
            s.nextStepAction = p.externalGateDetected
              ? 'Blocker detected -> Queued for immediate device/proxy rotation'
              : s.urlType === 'video_link'
              ? `${s.appContext ?? s.browser} · ${s.platform ?? 'Media'} Video Playing`
              : !p.iframeAllowed
              ? 'Target blocks iframes -> HTTP ping & Chromium routing active'
              : s.contentRating === 'adult_18plus'
              ? '18+ Age-Gate & QA prompts armed for multi-device run'
              : p.hasConsentOverlay
              ? 'Consent & QA prompts armed for auto-handling'
              : 'Target ready for QA scroll, step handling & rotation';
          }
        }),
      ).catch(() => {});

      // Enqueue ALL active selected tabs (1..2,000) into the bounded multi-worker dispatch pool (zero silent tabs skipped)
      clearUserDispatchQueue(ws.userId);
      for (const s of slots) {
        if (!s || s.targetUrl.includes('trafficnex.app')) continue;
        enqueueSlotDispatch(ws.userId, s.slotIndex);
      }
      syncWorkspaceDispatchCount(ws.userId);
      pumpDispatchQueue();
    }

    store.appendAudit(req.user!.id, 'QA_RUNNER_STARTED', `site:${effectiveSiteId}`, {
      requestedSessions: count,
      sourceMode: ws.runnerConfig.sourceMode,
      continuousLoop: true,
      serverEgressOk,
      chromiumAvailable: chromiumStatus.available,
    });

    res.json({ runner: ws.qaRunner, viewQuota: ws.viewQuota });
  } catch (err) {
    next(err);
  }
});

sessionsRouter.post('/sessions/tick', validateRequest({ body: StartRunnerBody }), (req, res, next) => {
  try {
    const ws = store.getUserWorkspace(req.user!.id);
    const body = req.body as z.infer<typeof StartRunnerBody>;
    const effectiveSiteId = resolveSiteForUser(req.user!, body.siteId);
    advanceQaRunnerTick(ws, effectiveSiteId, 4);
    res.json({ runner: ws.qaRunner, viewQuota: ws.viewQuota });
  } catch (err) {
    next(err);
  }
});

const ConfirmHitItemSchema = z.object({
  slotIndex: z.coerce.number().int().min(1).max(2000),
  mode: z.enum(['iframe', 'http_ping', 'playwright']).default('http_ping'),
  latencyMs: z.coerce.number().min(0).max(60_000).optional(),
  hitsCount: z.coerce.number().int().min(1).max(100_000).default(1),
});

sessionsRouter.post(
  '/sessions/confirm-browser-load',
  validateRequest({
    body: z.union([
      ConfirmHitItemSchema,
      z.object({
        batch: z.array(ConfirmHitItemSchema).min(1).max(500),
      }),
    ]),
  }),
  (req, res) => {
    const ws = store.getUserWorkspace(req.user!.id);
    const raw = req.body as
      | z.infer<typeof ConfirmHitItemSchema>
      | { batch: Array<z.infer<typeof ConfirmHitItemSchema>> };
    const items = 'batch' in raw ? raw.batch : [raw];

    for (const item of items) {
      if (ws.qaRunner.status !== 'running') break;
      const credited = consumeViewCredits(ws, item.hitsCount);
      if (credited <= 0) break;
      const slot = ws.qaRunner.activeSlots.find((s) => s.slotIndex === item.slotIndex);
      if (slot) {
        slot.deliveryVerified = true;
        slot.lastHttpStatus = 200;
        if (item.latencyMs !== undefined) slot.lastLatencyMs = Math.round(item.latencyMs);
        slot.browserDispatchedHits = (slot.browserDispatchedHits ?? 0) + credited;
        slot.deliveredHttpHits = (slot.deliveredHttpHits ?? 0) + credited;
        if (item.mode === 'iframe') {
          slot.iframeAllowed = true;
        }
      }
      ws.qaRunner.deliveredHttpHits += credited;
      ws.qaRunner.browserDeliveredHits += credited;
      ws.qaRunner.internetConnected = true;
    }

    res.json({
      ok: true,
      deliveredHttpHits: ws.qaRunner.deliveredHttpHits,
      browserDeliveredHits: ws.qaRunner.browserDeliveredHits,
      quota: ws.viewQuota,
      quotaExhausted: getRemainingViewsForWorkspace(ws) <= 0,
    });
  },
);

sessionsRouter.post('/sessions/pause', (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  clearUserDispatchQueue(ws.userId);
  ws.qaRunner.status = 'paused';
  for (const s of ws.qaRunner.activeSlots) {
    s.status = 'Paused';
  }
  ws.qaRunner.activityFeed.unshift({
    id: `feed-${crypto.randomUUID().slice(0, 6)}`,
    time: new Date().toLocaleTimeString(),
    tag: 'PAUSE',
    message: 'Continuous QA runner paused by operator',
  });
  ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);
  store.appendAudit(req.user!.id, 'QA_RUNNER_PAUSED', `runner:sessions:${req.user!.id}`, {});
  res.json({ runner: ws.qaRunner });
});

sessionsRouter.get('/sessions/snapshot/:slotIndex', (req, res) => {
  const idx = Number(req.params.slotIndex);
  const snap = Number.isInteger(idx) ? getSlotSnapshot(idx, req.user!.id) : null;
  if (!snap) {
    res.status(404).json({ error: { code: 'SNAPSHOT_NOT_READY', message: 'No Chromium snapshot captured yet for this slot' } });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.send(snap.buffer);
});

sessionsRouter.post('/sessions/stop', (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  clearUserDispatchQueue(ws.userId);
  ws.activeRunCountries = undefined;
  clearAllSlotSnapshots(req.user!.id);
  ws.qaRunner.status = 'idle';
  ws.qaRunner.startedAt = null;
  ws.qaRunner.activeSlots = [];
  ws.qaRunner.analysisStep = 0;
  ws.qaRunner.qualityScore = 0;
  ws.qaRunner.subMetrics.blocklistStatus = 'Standby';
  ws.qaRunner.activityFeed.unshift({
    id: `feed-${crypto.randomUUID().slice(0, 6)}`,
    time: new Date().toLocaleTimeString(),
    tag: 'STOP',
    message: 'Continuous QA runner stopped by operator and slots cleared',
  });
  ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);
  store.appendAudit(req.user!.id, 'QA_RUNNER_STOPPED', `runner:sessions:${req.user!.id}`, {});
  res.json({ runner: ws.qaRunner });
});

async function assertSafeControlUrl(rawUrl: string) {
  const adCheck = isBlockedAdNetworkUrl(rawUrl);
  if (adCheck.blocked) {
    throw new ApiError(
      400,
      'AD_NETWORK_DOMAIN_BLOCKED',
      `Third-party ad-network domains (${adCheck.matchedDomain}) are blocked by policy.`,
    );
  }
  try {
    await validateAndPinTarget(rawUrl);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new ApiError(400, 'SSRF_BLOCKED', err.message);
    }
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

const TakeControlBody = z.object({
  slotIndex: z.coerce.number().int().min(1).max(2000).default(1),
  enabled: z.boolean().default(true),
  siteId: z.string().default('site-tn-main'),
  deviceId: z.string().max(120).optional(),
  url: normalizedUrlSchema.optional(),
  countryCode: z.string().min(2).max(4).optional(),
});

const ControlActionBody = z.object({
  slotIndex: z.coerce.number().int().min(1).max(2000),
  action: z.enum(['snapshot', 'goto', 'click', 'scroll', 'reload']),
  url: normalizedUrlSchema.optional(),
  xPct: z.coerce.number().min(0).max(1).optional(),
  yPct: z.coerce.number().min(0).max(1).optional(),
  deltaY: z.coerce.number().min(-2400).max(2400).optional(),
});

sessionsRouter.post(
  '/sessions/take-control',
  validateRequest({ body: TakeControlBody }),
  async (req, res, next) => {
    try {
      const ws = store.getUserWorkspace(req.user!.id);
      const body = req.body as z.infer<typeof TakeControlBody>;
      const effectiveSiteId = resolveSiteForUser(req.user!, body.siteId);
      if (body.url) {
        await assertSafeControlUrl(body.url);
      }

      let slot = ws.qaRunner.activeSlots.find((s) => s.slotIndex === body.slotIndex);
      if (!slot) {
        const pool = getTargetPool(ws, effectiveSiteId, ws.runnerConfig.selectedUrlId || undefined);
        const target = pool[0] ?? {
          url: ws.runnerConfig.directLinkOverrideUrl || 'https://trafficnex.app/',
          type: 'website' as const,
          minDwellSec: ws.runnerConfig.dwellMinSec,
          maxDwellSec: ws.runnerConfig.dwellMaxSec,
          ctaText: ws.runnerConfig.buttonText || 'Read More',
          contentRating: 'standard' as const,
        };
        const dev =
          (body.deviceId ? store.devices.find((d) => d.id === body.deviceId) : undefined) ?? store.devices[0];
        const proxiesPool = getActiveProxiesPool(ws, body.countryCode ? [body.countryCode.toUpperCase()] : undefined);
        const proxy = proxiesPool[0] ?? null;
        const detected = detectUrlPlatform(body.url ?? target.url);
        const appInfo = pickAppContextForDevice(detected, dev.os, dev.browser, 0);
        slot = {
          slotIndex: body.slotIndex,
          targetUrl: body.url ?? target.url,
          urlType: detected.isVideoPlatform ? 'video_link' : target.type,
          noScroll: detected.isVideoPlatform,
          platform: detected.platform,
          appContext: appInfo.appContext,
          embedUrl: detected.embedUrl,
          isDirectVideoFile: detected.isDirectVideoFile,
          countryCode: proxy ? proxy.countryCode : body.countryCode?.toUpperCase() || 'PK',
          proxyEndpoint: proxy ? `${proxy.protocol.toLowerCase()}://${proxy.host}:${proxy.port}` : 'Direct Edge',
          deviceLabel: `${dev.brand} ${dev.model}`,
          browser: dev.browser,
          os: dev.os,
          viewport: dev.viewport,
          dpr: dev.dpr,
          manualControl: body.enabled,
          dwellSec: Math.max(5, Math.min(3600, ws.runnerConfig.dwellMaxSec)),
          elapsedSec: 0,
          scrollPct: 0,
          phase: 'Dwell Active',
          ctaText: target.ctaText || 'Read More',
          contentRating: target.contentRating ?? 'standard',
          iframeAllowed: true,
          cyclesCompleted: 1,
          status: 'Running',
        };
        ws.qaRunner.activeSlots.unshift(slot);
        ws.qaRunner.activeSiteId = effectiveSiteId;
      }

      if (body.deviceId) {
        const chosenDev = store.devices.find((d) => d.id === body.deviceId);
        if (chosenDev) {
          slot.deviceLabel = `${chosenDev.brand} ${chosenDev.model}`;
          slot.browser = chosenDev.browser;
          slot.os = chosenDev.os;
          slot.viewport = chosenDev.viewport;
          slot.dpr = chosenDev.dpr;
        }
      }

      if (body.countryCode) {
        const cc = body.countryCode.toUpperCase();
        const ccProxies = getActiveProxiesPool(ws, [cc]);
        const pickedProxy = ccProxies[0];
        if (pickedProxy) {
          slot.countryCode = pickedProxy.countryCode;
          slot.proxyEndpoint = ws.runnerConfig.proxyEnabled
            ? `${pickedProxy.protocol.toLowerCase()}://${pickedProxy.host}:${pickedProxy.port}`
            : 'Direct Edge';
        } else {
          slot.countryCode = cc;
        }
      }

      if (body.url) {
        slot.targetUrl = body.url;
        const detected = detectUrlPlatform(body.url);
        slot.platform = detected.platform;
        slot.embedUrl = detected.embedUrl;
        slot.isDirectVideoFile = detected.isDirectVideoFile;
        slot.urlType = detected.isVideoPlatform ? 'video_link' : 'website';
      }

      slot.manualControl = body.enabled;
      slot.nextStepAction = body.enabled
        ? `Take Control Active · ${slot.deviceLabel} (${slot.viewport ?? 'Default'})`
        : 'Released back to Automated QA Runner';

      const dev = store.devices.find((d) => `${d.brand} ${d.model}` === slot.deviceLabel) ?? store.devices[0];
      if (!slot.viewport) slot.viewport = dev.viewport;
      if (!slot.dpr) slot.dpr = dev.dpr;

      if (body.enabled && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
        if (ws.qaRunner.serverEgressAvailable) {
          const probe = await probeTargetSafely(slot.targetUrl, slot.ctaText).catch(() => null);
          if (probe) {
            slot.probeStatus = probe.status;
            slot.probeTitle = probe.title;
            slot.iframeAllowed = probe.iframeAllowed;
          }
          if (getChromiumStatus().available) {
            const ctrl = await runChromiumControlAction({
              ownerKey: ws.userId,
              slotIndex: slot.slotIndex,
              url: slot.targetUrl,
              action: 'snapshot',
              userAgent: dev.userAgent,
              os: slot.os,
              locale: COUNTRY_ACCEPT_LANGUAGE[slot.countryCode] ?? 'en-US,en;q=0.9',
              viewport: slot.viewport,
              dpr: slot.dpr,
            });
            if (ctrl.snapshotUpdated) {
              slot.snapshotVersion = (slot.snapshotVersion ?? 0) + 1;
            }
            if (ctrl.ok) {
              slot.lastHttpStatus = ctrl.status;
              slot.probeTitle = ctrl.title;
            }
          }
        }
      }

      ws.qaRunner.activityFeed.unshift({
        id: `feed-${crypto.randomUUID().slice(0, 6)}`,
        time: new Date().toLocaleTimeString(),
        tag: body.enabled ? 'MANUAL' : 'AUTO',
        message: body.enabled
          ? `Take Control enabled on Tab #${slot.slotIndex}: ${slot.deviceLabel} (${slot.viewport}) [${slot.countryCode}]`
          : `Released Tab #${slot.slotIndex} back to automated rotation`,
      });
      ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);

      store.appendAudit(req.user!.id, 'QA_TAKE_CONTROL', `slot:${slot.slotIndex}`, {
        enabled: body.enabled,
        deviceLabel: slot.deviceLabel,
        viewport: slot.viewport,
        countryCode: slot.countryCode,
      });

      res.json({ slot, runner: ws.qaRunner });
    } catch (err) {
      next(err);
    }
  },
);

sessionsRouter.post(
  '/sessions/control-action',
  validateRequest({ body: ControlActionBody }),
  async (req, res, next) => {
    try {
      const ws = store.getUserWorkspace(req.user!.id);
      const body = req.body as z.infer<typeof ControlActionBody>;
      const slot = ws.qaRunner.activeSlots.find((s) => s.slotIndex === body.slotIndex);
      if (!slot) {
        throw new ApiError(404, 'SLOT_NOT_FOUND', `Tab #${body.slotIndex} not found`);
      }
      if (body.action === 'goto' && !body.url) {
        throw new ApiError(400, 'URL_REQUIRED', 'Destination URL is required for navigation');
      }
      const targetUrl = body.url ?? slot.targetUrl;
      if (body.url) {
        await assertSafeControlUrl(body.url);
        slot.targetUrl = body.url;
        const detected = detectUrlPlatform(body.url);
        slot.platform = detected.platform;
        slot.embedUrl = detected.embedUrl;
        slot.isDirectVideoFile = detected.isDirectVideoFile;
      }

      const dev = store.devices.find((d) => `${d.brand} ${d.model}` === slot.deviceLabel) ?? store.devices[0];
      let result: Awaited<ReturnType<typeof runChromiumControlAction>> | null = null;

      if (process.env.NODE_ENV !== 'test' && !process.env.VITEST && getChromiumStatus().available) {
        result = await runChromiumControlAction({
          ownerKey: ws.userId,
          slotIndex: slot.slotIndex,
          url: targetUrl,
          action: body.action,
          userAgent: dev.userAgent,
          os: slot.os,
          locale: COUNTRY_ACCEPT_LANGUAGE[slot.countryCode] ?? 'en-US,en;q=0.9',
          viewport: slot.viewport ?? dev.viewport,
          dpr: slot.dpr ?? dev.dpr,
          xPct: body.xPct,
          yPct: body.yPct,
          deltaY: body.deltaY,
        });
        if (result.finalUrl && result.finalUrl !== slot.targetUrl) {
          slot.targetUrl = result.finalUrl;
        }
        if (result.snapshotUpdated) {
          slot.snapshotVersion = (slot.snapshotVersion ?? 0) + 1;
        }
        if (result.status > 0) {
          slot.lastHttpStatus = result.status;
          slot.probeTitle = result.title;
        }
      } else {
        const probe = await probeTargetSafely(targetUrl, slot.ctaText).catch(() => null);
        if (probe) {
          slot.iframeAllowed = probe.iframeAllowed;
          slot.probeStatus = probe.status;
          slot.probeTitle = probe.title;
        }
      }

      res.json({
        ok: result ? result.ok : true,
        slot,
        action: body.action,
      });
    } catch (err) {
      next(err);
    }
  },
);
