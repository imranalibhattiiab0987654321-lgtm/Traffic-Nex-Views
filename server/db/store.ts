import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { createInitialProxies, type ProxyNode } from '../data/proxies.ts';
import { DEVICE_PROFILES, type DeviceProfile } from '../data/devices.ts';
import { encryptField } from '../lib/crypto.ts';
import type { TrafficQuality } from '../lib/botdetect.ts';

export type Role = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface UserRecord {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  staffTitle?: string;
  passwordHash?: string;
  emailVerified: boolean;
  authProvider: 'google' | 'password' | 'guest';
  isSeedPlaceholder?: boolean;
  createdAt: string;
}

export interface EmailOtpRecord {
  email: string;
  codeHash: string;
  expiresAt: number;
  purpose: 'register' | 'login';
  attempts: number;
}

export interface SiteRecord {
  id: string;
  name: string;
  domain: string;
  siteKey: string;
  allowedHostnames: string[];
  verified: boolean;
  verifyToken: string;
  honorDntGpc: boolean;
  retentionDays: number;
  createdAt: string;
}

export interface SiteMemberRecord {
  siteId: string;
  userId: string;
  role: Role;
}

export interface AuditEntry {
  id: number;
  actorId: string;
  action: string;
  resource: string;
  details: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface TrafficEvent {
  id: string;
  siteId: string;
  sessionId: string;
  visitorHash: string;
  eventName: string;
  path: string;
  referrer: string;
  country: string;
  city: string;
  deviceBrand: string;
  deviceModel: string;
  os: string;
  browser: string;
  quality: TrafficQuality;
  reasons: string[];
  engagementSec: number;
  createdAt: string;
}

export interface CampaignRecord {
  id: string;
  siteId: string;
  name: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  costUsd: number;
  status: 'active' | 'paused';
  createdAt: string;
}

export interface LinkDestination {
  url: string;
  weight: number;
  label: string;
}

export interface ShortLinkRecord {
  id: string;
  siteId: string;
  slug: string;
  destinations: LinkDestination[];
  enabled: boolean;
  expiresAt: string | null;
  clicks: number;
  validClicks: number;
  createdAt: string;
}

export interface MonitorRecord {
  id: string;
  siteId: string;
  name: string;
  url: string;
  intervalSec: number;
  status: 'up' | 'degraded' | 'down';
  latencyMs: number;
  uptimePct: number;
  heartbeatToken: string;
  lastCheckedAt: string;
}

export interface ApiKeyRecord {
  id: string;
  siteId: string;
  name: string;
  prefix: string;
  keyHash: string;
  encryptedMeta: string;
  scopes: string[];
  createdBy: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface ActiveSessionBinding {
  id: string;
  proxyId: string;
  deviceId: string;
  siteId: string;
  createdAt: string;
}

export interface TargetUrlItem {
  id: string;
  siteId: string;
  type: 'website' | 'direct_link' | 'video_link';
  url: string;
  label: string;
  targetVisits: number;
  minDwellSec: number;
  maxDwellSec: number;
  ctaText: string;
  platform?: string;
  embedUrl?: string;
  contentRating?: 'standard' | 'adult_18plus';
  adultSignals?: string[];
  isDemoSeed?: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  siteId: string;
  type: 'adult_link_detected' | 'qa_runner' | 'security_alert' | 'system';
  severity: 'warning' | 'info' | 'success';
  title: string;
  message: string;
  url?: string;
  signals?: string[];
  read: boolean;
  createdAt: string;
}

export interface TrafficRunnerEngines {
  viewportRefresh: boolean;
  viewability: boolean;
  mediaPlayback: boolean;
  overlayHandler: boolean;
  humanEngagement: boolean;
  userPersonas: boolean;
  multiPageJourney: boolean;
}

export type NextStepMode = 'auto_fill_or_rotate' | 'fill_only' | 'rotate_immediately';
export type SafeClickMode = 'articles_and_images' | 'images_zoom_only' | 'articles_only' | 'off';

export interface TrafficRunnerConfig {
  concurrentTabs: number;
  rpmPreset: 'maximum_rpm' | 'balanced' | 'high_volume';
  backgroundMode: boolean;
  sourceMode: 'Mixed' | 'Social' | 'Organic' | 'Direct';
  deviceRotation: 'single' | 'rotation';
  nextStepMode: NextStepMode;
  safeClickMode: SafeClickMode;
  focusCountries: string[];
  selectedOs: Array<'Android' | 'iOS' | 'Web' | 'Desktop'>;
  selectedPlatforms: string[];
  engagementDepth: 'LOW' | 'MEDIUM' | 'HIGH';
  dwellMinSec: number;
  dwellMaxSec: number;
  buttonText: string;
  skipWebsiteToDirect: boolean;
  directLinkOverrideUrl: string;
  selectedUrlId?: string;
  proxyEnabled: boolean;
  autoScaleBySpeed: boolean;
  detectedSpeedMbps?: number;
  detectedLatencyMs?: number;
  recommendedTabs?: number;
  recommendedWorkers?: number;
  speedTierLabel?: string;
  engines: TrafficRunnerEngines;
}

export const VIEWS_PER_AD_SECOND = 20;
export const VIEWS_PER_AD_WATCH = 500;
export const ACCOUNT_CREATION_VIEWS = 1500;

export function calculateWatchViewsForSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 15) return 0;
  return Math.floor(((seconds * VIEWS_PER_AD_WATCH) / 15) / 100) * 100;
}

export type AdPlacementId =
  | 'slot_1_top_banner'
  | 'slot_2_sidebar_card'
  | 'slot_3_native_feed'
  | 'slot_4_watch_banner'
  | 'slot_5_partner_button'
  | 'slot_6_social_bar'
  | 'slot_7_watch_reward_1'
  | 'slot_8_watch_reward_2'
  | 'slot_9_watch_reward_3'
  | 'slot_10_watch_reward_4';

export interface AdPlacementSlot {
  id: AdPlacementId;
  name: string;
  format: 'banner' | 'sidebar' | 'native' | 'button_cta' | 'script_bar';
  enabled: boolean;
  adUrl: string;
  scriptHtml?: string;
  buttonLabel?: string;
  updatedAt: string;
}

export interface UserViewQuota {
  adsWatchedCount: number;
  earnedViewsTotal: number;
  consumedViewsTotal: number;
  remainingViews: number;
  viewsPerAd: number;
  isUnlimited: boolean;
  lastAdWatchedAt: string | null;
}

export interface PendingAdWatchSession {
  id: string;
  userId: string;
  slotId: AdPlacementId;
  startedAt: number;
  minWaitMs: number;
  maxDurationSec: number;
  creditedSeconds: number;
  creditedViews?: number;
  countedAsCompletedAd?: boolean;
  claimed: boolean;
  forfeited?: boolean;
  adClicked?: boolean;
  accountBonusClaimed?: boolean;
}

export interface AiHealerIncident {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category: 'memory' | 'proxy_pool' | 'chromium' | 'session_stall' | 'route_exception' | 'runtime';
  summary: string;
  actionTaken: string;
  aiDiagnosis?: string;
  status: 'healed' | 'monitoring' | 'degraded';
  createdAt: string;
  resolvedAt?: string;
}

export interface AiHealerState {
  enabled: boolean;
  running: boolean;
  cyclesCompleted: number;
  healsPerformed: number;
  lastCycleAt: string | null;
  lastAiAnalysisAt: string | null;
  memoryHeapMb: number;
  activeWorkspacesCount: number;
  incidents: AiHealerIncident[];
}

export interface QaSessionSlot {
  slotIndex: number;
  targetUrl: string;
  urlType: 'website' | 'direct_link' | 'video_link';
  countryCode: string;
  proxyEndpoint: string;
  deviceLabel: string;
  browser: string;
  os: string;
  viewport?: string;
  dpr?: number;
  manualControl?: boolean;
  dwellSec: number;
  elapsedSec: number;
  scrollPct: number;
  phase: 'Initializing' | 'Loading URL' | 'Scrolling' | 'Handling Step' | 'Checking CTA' | 'Dwell Active' | 'Completed';
  ctaText: string;
  contentRating?: 'standard' | 'adult_18plus';
  nextStepAction?: string;
  handledStepsCount?: number;
  stepOutcome?: 'filled' | 'rotated' | 'monitoring';
  probeStatus?: number;
  probeTitle?: string;
  probeSnippet?: string;
  ctaFound?: boolean;
  deliveredHttpHits?: number;
  browserDispatchedHits?: number;
  serverDispatchedHits?: number;
  chromiumHits?: number;
  snapshotVersion?: number;
  jsExecuted?: boolean;
  iframeAllowed?: boolean;
  lastHttpStatus?: number;
  lastLatencyMs?: number;
  deliveryVerified?: boolean;
  adSlotsDetected?: number;
  adSlotsVisible?: number;
  adLayoutStatus?: 'rendered' | 'hidden' | 'none';
  noScroll?: boolean;
  platform?: string;
  appContext?: string;
  embedUrl?: string;
  isDirectVideoFile?: boolean;
  mediaDetected?: boolean;
  mediaPlaying?: boolean;
  mediaCurrentTimeSec?: number;
  safeClickTarget?: 'article' | 'image_zoom' | 'none';
  safeClickAction?: string;
  imageZoomed?: boolean;
  safeClicksCount?: number;
  imagesClickedCount?: number;
  verificationPromptDetected?: boolean;
  verificationReason?: string;
  cyclesCompleted: number;
  status: 'Running' | 'Completed' | 'Paused';
}

export interface QaRunnerState {
  status: 'idle' | 'running' | 'paused';
  activeSiteId: string;
  continuousLoop: boolean;
  startedAt: string | null;
  totalRuntimeSec: number;
  totalQueued: number;
  completedVisits: number;
  deliveredHttpHits: number;
  browserDeliveredHits: number;
  chromiumDeliveredHits: number;
  failedHttpHits: number;
  dispatchQueueSize?: number;
  internetConnected: boolean;
  serverEgressAvailable: boolean;
  chromiumAvailable: boolean;
  adSlotsObserved: number;
  verificationGatesRotated: number;
  analysisStep: number;
  analysisTotal: number;
  qualityScore: number;
  subMetrics: {
    trafficQuality: number;
    sessionConsistency: number;
    geoMatching: number;
    engagementScore: number;
    botDetection: number;
    blocklistStatus: 'Standby' | 'Checking' | 'Clean';
  };
  browserDistribution: Array<{ label: string; count: number; pct: number }>;
  activeSlots: QaSessionSlot[];
  activityFeed: Array<{ id: string; time: string; tag: string; message: string }>;
}

export interface CollectorStats {
  bufferedEvents: number;
  droppedEvents: number;
}

function computeAuditHash(
  prevHash: string,
  createdAt: string,
  actorId: string,
  action: string,
  resource: string,
  details: Record<string, unknown>,
): string {
  const payload = `${prevHash}|${createdAt}|${actorId}|${action}|${resource}|${JSON.stringify(details)}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function createStore() {
  const users = new Map<string, UserRecord>();
  const emailOtps = new Map<string, EmailOtpRecord>();
  const revokedTokenIds = new Set<string>();
  const sites = new Map<string, SiteRecord>();
  const siteMembers: SiteMemberRecord[] = [];
  const auditLog: AuditEntry[] = [];
  const dailySalts = new Map<string, string>();
  const events: TrafficEvent[] = [];
  const campaigns = new Map<string, CampaignRecord>();
  const links = new Map<string, ShortLinkRecord>();
  const monitors = new Map<string, MonitorRecord>();
  const apiKeys = new Map<string, ApiKeyRecord>();
  const proxies: ProxyNode[] = createInitialProxies();
  const encryptedProxySecrets = new Map<string, string>();
  const devices: DeviceProfile[] = [...DEVICE_PROFILES];
  const sessionBindings: ActiveSessionBinding[] = [];
  const targetUrls: TargetUrlItem[] = [];
  const notifications: NotificationItem[] = [
    {
      id: 'notif-init-1',
      siteId: 'site-tn-main',
      type: 'system',
      severity: 'info',
      title: 'TrafficNexViews Alerts Ready',
      message: 'Adult (18+) URL auto-detection, Next-Step QA rotation, and 1,080+ Tier-1 proxies + live harvester are active.',
      read: true,
      createdAt: new Date().toISOString(),
    },
  ];
  const collectorStats: CollectorStats = { bufferedEvents: 0, droppedEvents: 0 };

  function addNotification(
    input: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>,
  ): NotificationItem {
    const item: NotificationItem = {
      ...input,
      id: `notif-${crypto.randomUUID().slice(0, 8)}`,
      read: false,
      createdAt: new Date().toISOString(),
    };
    notifications.unshift(item);
    if (notifications.length > 100) {
      notifications.splice(100);
    }
    return item;
  }

  function createDefaultRunnerConfig(): TrafficRunnerConfig {
    return {
      concurrentTabs: 24,
      rpmPreset: 'maximum_rpm',
      backgroundMode: false,
      sourceMode: 'Mixed',
      deviceRotation: 'rotation',
      nextStepMode: 'auto_fill_or_rotate',
      safeClickMode: 'articles_and_images',
      focusCountries: [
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
        'IT',
        'ES',
        'JP',
        'SG',
        'PK',
      ],
      selectedOs: ['Android', 'iOS', 'Web', 'Desktop'],
      selectedPlatforms: [
        'Google',
        'YouTube',
        'Facebook',
        'Instagram',
        'Pinterest',
        'Reddit',
        'Quora',
        'LinkedIn',
        'X (Twitter)',
        'TikTok',
        'GitHub',
        'Medium',
      ],
      engagementDepth: 'HIGH',
      dwellMinSec: 10,
      dwellMaxSec: 60,
      buttonText: 'Read More',
      skipWebsiteToDirect: false,
      directLinkOverrideUrl: '',
      proxyEnabled: true,
      autoScaleBySpeed: true,
      engines: {
        viewportRefresh: true,
        viewability: true,
        mediaPlayback: true,
        overlayHandler: true,
        humanEngagement: true,
        userPersonas: true,
        multiPageJourney: true,
      },
    };
  }

  function createInitialQaRunner(siteId = 'site-tn-main'): QaRunnerState {
    return {
      status: 'idle',
      activeSiteId: siteId,
      continuousLoop: true,
      startedAt: null,
      totalRuntimeSec: 0,
      totalQueued: 0,
      completedVisits: 0,
      deliveredHttpHits: 0,
      browserDeliveredHits: 0,
      chromiumDeliveredHits: 0,
      failedHttpHits: 0,
      internetConnected: true,
      serverEgressAvailable: true,
      chromiumAvailable: false,
      adSlotsObserved: 0,
      verificationGatesRotated: 0,
      analysisStep: 0,
      analysisTotal: 50,
      qualityScore: 0,
      subMetrics: {
        trafficQuality: 0,
        sessionConsistency: 0,
        geoMatching: 0,
        engagementScore: 0,
        botDetection: 0,
        blocklistStatus: 'Standby',
      },
      browserDistribution: [],
      activeSlots: [],
      activityFeed: [
        {
          id: 'feed-init-1',
          time: new Date().toLocaleTimeString(),
          tag: 'READY',
          message: 'QA Engine armed · AU/US/UK/CH/DE/CA/FR/ES + PK proxies ready',
        },
      ],
    };
  }

  const runnerConfig: TrafficRunnerConfig = createDefaultRunnerConfig();
  const qaRunner: QaRunnerState = createInitialQaRunner('site-tn-main');

  // Seed owner account
  const ownerId = 'usr-owner-01';
  users.set(ownerId, {
    id: ownerId,
    email: config.ownerEmail,
    displayName: 'Workspace Owner',
    role: 'owner',
    emailVerified: true,
    authProvider: 'google',
    isSeedPlaceholder: true,
    createdAt: new Date().toISOString(),
  });

  // Seed primary verified site
  const primarySiteId = 'site-tn-main';
  const primarySite: SiteRecord = {
    id: primarySiteId,
    name: 'TrafficNexViews Main Portal',
    domain: 'trafficnex.app',
    siteKey: 'tn_live_9a8f7e6d5c4b3a21',
    allowedHostnames: ['trafficnex.app', 'www.trafficnex.app', 'localhost'],
    verified: true,
    verifyToken: 'tn-verify-9f8d7c6b5a4e3d2c',
    honorDntGpc: true,
    retentionDays: 90,
    createdAt: new Date().toISOString(),
  };
  sites.set(primarySiteId, primarySite);
  siteMembers.push({ siteId: primarySiteId, userId: ownerId, role: 'owner' });

  // Seed sample website URL & direct link URL
  targetUrls.push(
    {
      id: 'url-web-01',
      siteId: primarySiteId,
      type: 'website',
      url: 'https://trafficnex.app/blog/australia-tier1-analytics',
      label: 'Primary Website Article',
      targetVisits: 25,
      minDwellSec: 15,
      maxDwellSec: 60,
      ctaText: 'Read More',
      isDemoSeed: true,
      enabled: true,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'url-dir-01',
      siteId: primarySiteId,
      type: 'direct_link',
      url: 'https://trafficnex.app/pricing?ref=direct-qa',
      label: 'Direct Landing QA URL',
      targetVisits: 20,
      minDwellSec: 10,
      maxDwellSec: 45,
      ctaText: 'Explore Plan',
      isDemoSeed: true,
      enabled: true,
      createdAt: new Date().toISOString(),
    },
  );

  let auditFloorPrevHash = 'GENESIS_00000000';
  let nextAuditId = 1;

  function appendAudit(actorId: string, action: string, resource: string, details: Record<string, unknown> = {}): AuditEntry {
    const prevHash = auditLog.length > 0 ? auditLog[auditLog.length - 1].entryHash : auditFloorPrevHash;
    const createdAt = new Date().toISOString();
    const entryHash = computeAuditHash(prevHash, createdAt, actorId, action, resource, details);
    const entry: AuditEntry = {
      id: nextAuditId++,
      actorId,
      action,
      resource,
      details,
      prevHash,
      entryHash,
      createdAt,
    };
    auditLog.push(entry);
    if (auditLog.length > 5000) {
      const dropped = auditLog.splice(0, auditLog.length - 5000);
      auditFloorPrevHash = dropped[dropped.length - 1].entryHash;
    }
    return entry;
  }

  function verifyAuditChain(): { valid: boolean; totalEntries: number; brokenAtId?: number } {
    let expectedPrev = auditFloorPrevHash;
    for (const entry of auditLog) {
      if (entry.prevHash !== expectedPrev) {
        return { valid: false, totalEntries: auditLog.length, brokenAtId: entry.id };
      }
      const recomputed = computeAuditHash(
        entry.prevHash,
        entry.createdAt,
        entry.actorId,
        entry.action,
        entry.resource,
        entry.details,
      );
      if (recomputed !== entry.entryHash) {
        return { valid: false, totalEntries: auditLog.length, brokenAtId: entry.id };
      }
      expectedPrev = entry.entryHash;
    }
    return { valid: true, totalEntries: auditLog.length };
  }

  function getDailySalt(dateStr?: string): string {
    const day = dateStr ?? new Date().toISOString().slice(0, 10);
    let salt = dailySalts.get(day);
    if (!salt) {
      salt = crypto.randomBytes(32).toString('hex');
      dailySalts.set(day, salt);
      if (dailySalts.size > 30) {
        const oldestKey = dailySalts.keys().next().value;
        if (oldestKey) dailySalts.delete(oldestKey);
      }
    }
    return salt;
  }

  function hashVisitor(siteId: string, ip: string, userAgent: string): string {
    const salt = getDailySalt();
    return crypto.createHmac('sha256', salt).update(`${siteId}|${ip}|${userAgent}`).digest('hex');
  }

  // Seed initial traffic history across AU, US, GB, CA, CH, DE, FR, ES, JP
  const sampleCountries = [
    { cc: 'AU', city: 'Sydney' },
    { cc: 'US', city: 'New York' },
    { cc: 'US', city: 'Ashburn' },
    { cc: 'GB', city: 'London' },
    { cc: 'CH', city: 'Zurich' },
    { cc: 'CA', city: 'Toronto' },
    { cc: 'DE', city: 'Frankfurt' },
    { cc: 'FR', city: 'Paris' },
    { cc: 'ES', city: 'Madrid' },
    { cc: 'JP', city: 'Tokyo' },
  ];
  const samplePaths = ['/', '/pricing', '/docs', '/blog/proxy-routing', '/campaigns/q4', '/checkout'];
  const sampleRefs = ['https://google.com', 'https://duckduckgo.com', 'https://github.com', '', 'https://leadsleap.com'];

  const nowMs = Date.now();
  for (let i = 0; i < 50; i++) {
    const geo = sampleCountries[i % sampleCountries.length];
    const dev = devices[i % devices.length];
    const isSuspicious = i % 12 === 0;
    const isBot = i % 21 === 0;
    const quality: TrafficQuality = isBot ? 'bot' : isSuspicious ? 'suspicious' : 'valid';
    const ts = new Date(nowMs - (50 - i) * 18 * 60 * 1000).toISOString();

    events.push({
      id: `evt-seed-${i + 1}`,
      siteId: primarySiteId,
      sessionId: `sess-${Math.floor(i / 2) + 1}`,
      visitorHash: crypto.createHash('sha256').update(`seed-${i}`).digest('hex').slice(0, 24),
      eventName: 'pageview',
      path: samplePaths[i % samplePaths.length],
      referrer: sampleRefs[i % sampleRefs.length],
      country: geo.cc,
      city: geo.city,
      deviceBrand: dev.brand,
      deviceModel: dev.model,
      os: dev.os,
      browser: dev.browser,
      quality,
      reasons: isBot ? ['bot_user_agent'] : isSuspicious ? ['risk_referrer:leadsleap.com'] : [],
      engagementSec: quality === 'valid' ? 18 + ((i * 7) % 42) : 4,
      createdAt: ts,
    });
  }

  campaigns.set('cmp-01', {
    id: 'cmp-01',
    siteId: primarySiteId,
    name: 'AU, US & UK Tier-1 Launch',
    utmSource: 'linkedin',
    utmMedium: 'cpc',
    utmCampaign: 'tier1_rpm_launch',
    costUsd: 420,
    status: 'active',
    createdAt: new Date(nowMs - 86400_000 * 3).toISOString(),
  });

  links.set('lnk-01', {
    id: 'lnk-01',
    siteId: primarySiteId,
    slug: 'launch-tier1',
    destinations: [
      { label: 'Variant A (AU/US)', url: 'https://trafficnex.app/pricing?v=a', weight: 60 },
      { label: 'Variant B (UK/CH)', url: 'https://trafficnex.app/pricing?v=b', weight: 40 },
    ],
    enabled: true,
    expiresAt: null,
    clicks: 412,
    validClicks: 394,
    createdAt: new Date(nowMs - 86400_000 * 2).toISOString(),
  });

  monitors.set('mon-01', {
    id: 'mon-01',
    siteId: primarySiteId,
    name: 'Primary Edge Gateway',
    url: 'https://trafficnex.app/health',
    intervalSec: 60,
    status: 'up',
    latencyMs: 38,
    uptimePct: 99.98,
    heartbeatToken: 'hb_edge_primary_01',
    lastCheckedAt: new Date().toISOString(),
  });

  const rawKey = 'tn_key_demo_workspace_84f2a9c1';
  apiKeys.set('key-01', {
    id: 'key-01',
    siteId: primarySiteId,
    name: 'CI/CD Collector Token',
    prefix: rawKey.slice(0, 12),
    keyHash: crypto.createHash('sha256').update(rawKey).digest('hex'),
    encryptedMeta: encryptField(JSON.stringify({ issuedBy: ownerId, note: 'Default workspace key' })),
    scopes: ['sites:read', 'analytics:read', 'proxies:read'],
    createdBy: ownerId,
    createdAt: new Date().toISOString(),
    revokedAt: null,
  });

  const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  const stateFilePath = path.resolve(process.cwd(), '.data', 'state.json');

  function createDefaultViewQuota(): UserViewQuota {
    return {
      adsWatchedCount: 0,
      earnedViewsTotal: 0,
      consumedViewsTotal: 0,
      remainingViews: 0,
      viewsPerAd: VIEWS_PER_AD_WATCH,
      isUnlimited: false,
      lastAdWatchedAt: null,
    };
  }

  interface UserWorkspace {
    userId: string;
    runnerConfig: TrafficRunnerConfig;
    qaRunner: QaRunnerState;
    viewQuota: UserViewQuota;
    activeRunCountries?: string[];
    activePreferredUrlId?: string;
    suspendedByOwner?: boolean;
    suspendedAt?: string;
    lastActiveAt: number;
  }

  const pendingAdWatchSessions = new Map<string, PendingAdWatchSession>();

  const userWorkspaces = new Map<string, UserWorkspace>();
  userWorkspaces.set(ownerId, {
    userId: ownerId,
    runnerConfig,
    qaRunner,
    viewQuota: createDefaultViewQuota(),
    lastActiveAt: Date.now(),
  });

  function ensureUserPersonalSite(user: UserRecord): SiteRecord {
    if (user.role === 'owner' || user.id === ownerId) {
      return primarySite;
    }
    const existingMember = siteMembers.find((m) => m.userId === user.id);
    if (existingMember) {
      const existingSite = sites.get(existingMember.siteId);
      if (existingSite) return existingSite;
    }
    const personalSiteId = `site-${user.id}`;
    const existingById = sites.get(personalSiteId);
    if (existingById) {
      if (!siteMembers.some((m) => m.siteId === personalSiteId && m.userId === user.id)) {
        siteMembers.push({ siteId: personalSiteId, userId: user.id, role: 'owner' });
      }
      return existingById;
    }
    const personalSite: SiteRecord = {
      id: personalSiteId,
      name: `${user.displayName}'s Workspace`,
      domain: 'trafficnex.app',
      siteKey: `tn_live_${crypto.randomBytes(8).toString('hex')}`,
      allowedHostnames: ['trafficnex.app', 'localhost'],
      verified: true,
      verifyToken: `tn-verify-${crypto.randomBytes(8).toString('hex')}`,
      honorDntGpc: true,
      retentionDays: 90,
      createdAt: new Date().toISOString(),
    };
    sites.set(personalSiteId, personalSite);
    siteMembers.push({ siteId: personalSiteId, userId: user.id, role: 'owner' });
    return personalSite;
  }

  function getUserWorkspace(userId: string): UserWorkspace {
    const userObj = users.get(userId);
    if (userId === ownerId) {
      const ownerWs = userWorkspaces.get(ownerId)!;
      ownerWs.viewQuota.isUnlimited = false;
      ownerWs.viewQuota.remainingViews = Math.max(
        0,
        ownerWs.viewQuota.earnedViewsTotal - ownerWs.viewQuota.consumedViewsTotal,
      );
      ownerWs.lastActiveAt = Date.now();
      return ownerWs;
    }
    let ws = userWorkspaces.get(userId);
    if (!ws) {
      const personalSite = userObj ? ensureUserPersonalSite(userObj) : primarySite;
      ws = {
        userId,
        runnerConfig: createDefaultRunnerConfig(),
        qaRunner: createInitialQaRunner(personalSite.id),
        viewQuota: createDefaultViewQuota(),
        lastActiveAt: Date.now(),
      };
      userWorkspaces.set(userId, ws);

      // Evict stale idle workspaces beyond 800 concurrent entries so memory stays strictly bounded
      if (userWorkspaces.size > 800) {
        const cutoff = Date.now() - 20 * 60_000;
        for (const [uid, entry] of userWorkspaces.entries()) {
          if (uid === ownerId || entry.qaRunner.status === 'running') continue;
          if (entry.lastActiveAt < cutoff || userWorkspaces.size > 1200) {
            userWorkspaces.delete(uid);
          }
          if (userWorkspaces.size <= 800) break;
        }
      }
    }
    ws.viewQuota.isUnlimited = false;
    ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
    ws.lastActiveAt = Date.now();
    return ws;
  }

  function resolveAccessibleSiteId(user: UserRecord, requestedSiteId?: string): string {
    if (user.role === 'owner' || user.id === ownerId) {
      if (requestedSiteId && sites.has(requestedSiteId)) {
        return requestedSiteId;
      }
      return primarySiteId;
    }
    if (requestedSiteId && requestedSiteId !== primarySiteId) {
      return requestedSiteId;
    }
    return ensureUserPersonalSite(user).id;
  }

  const aiHealerState: AiHealerState = {
    enabled: true,
    running: false,
    cyclesCompleted: 0,
    healsPerformed: 0,
    lastCycleAt: null,
    lastAiAnalysisAt: null,
    memoryHeapMb: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
    activeWorkspacesCount: userWorkspaces.size,
    incidents: [],
  };

  const BANNER_728X90_HTML = `<script>
  atOptions = {
    'key' : 'fa1c901ba84ef24abe322853d61e3626',
    'format' : 'iframe',
    'height' : 90,
    'width' : 728,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/fa1c901ba84ef24abe322853d61e3626"></script>`;

  const BANNER_300X250_HTML = `<script>
  atOptions = {
    'key' : 'aee0a746f741b845c1b721e0d786e771',
    'format' : 'iframe',
    'height' : 250,
    'width' : 300,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/aee0a746f741b845c1b721e0d786e771"></script>`;

  const BANNER_320X50_HTML = `<script>
  atOptions = {
    'key' : '3ad014a6ee031edff6f564469280f264',
    'format' : 'iframe',
    'height' : 50,
    'width' : 320,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/3ad014a6ee031edff6f564469280f264"></script>`;

  const NATIVE_BANNER_HTML =
    '<script async fetchpriority="high" data-cfasync="false" src="https://bauval.org/21/bfd47ba45d92facd390e79e2f0e29ffc"></script>\n<div id="container-bfd47ba45d92facd390e79e2f0e29ffc"></div>';
  const SOCIAL_BAR_HTML =
    '<script data-cfasync="false" src="https://bauval.org/14/89e6489a11b608a0dbacc169b2bef437"></script>';
  const POPUNDER_HTML =
    '<script data-cfasync="false" src="https://abscloud.org/1/40b8bcfecc19f90af3af901b79e2fece"></script>';
  const SMARTLINK_URL_1 = 'https://araplhn.org/4/05121f5f958250eb543e3f6cc9a34652';
  const SMARTLINK_URL_2 = 'https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009';
  const SMARTLINK_URL_3 = 'https://auctionr.org/4/199b3eddae12ef640cb62ce2e30b3080';
  const SMARTLINK_URL_4 = 'https://asiafilm.org/4/3b08dab60d50129d132334cdc9ff53b1';
  const SMARTLINK_URL_5 = 'https://asiafilm.org/4/ca776f09c50f6dc0fbe3d11e1d915a2a';

  const adPlacements: AdPlacementSlot[] = [
    {
      id: 'slot_1_top_banner',
      name: 'Top Header Banner (728x90)',
      format: 'banner',
      enabled: true,
      adUrl: SMARTLINK_URL_2,
      scriptHtml: BANNER_728X90_HTML,
      buttonLabel: 'Sponsored Partner',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_2_sidebar_card',
      name: 'Sidebar Card Ad (300x250)',
      format: 'sidebar',
      enabled: true,
      adUrl: SMARTLINK_URL_3,
      scriptHtml: BANNER_300X250_HTML,
      buttonLabel: 'Featured Offer',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_3_native_feed',
      name: 'Native Content Feed Ad',
      format: 'native',
      enabled: true,
      adUrl: SMARTLINK_URL_4,
      scriptHtml: NATIVE_BANNER_HTML,
      buttonLabel: 'Sponsored Feed',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_4_watch_banner',
      name: 'Runner & Watch Panel Banner (320x50)',
      format: 'banner',
      enabled: true,
      adUrl: SMARTLINK_URL_5,
      scriptHtml: BANNER_320X50_HTML,
      buttonLabel: 'Watch Sponsored Ad',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_5_partner_button',
      name: 'SmartLink Partner Button (Click CTA)',
      format: 'button_cta',
      enabled: true,
      adUrl: SMARTLINK_URL_1,
      scriptHtml: '',
      buttonLabel: 'Sponsored Partner Offer',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_6_social_bar',
      name: 'Social Bar / Popunder Global Tag',
      format: 'script_bar',
      enabled: true,
      adUrl: SMARTLINK_URL_5,
      scriptHtml: `${SOCIAL_BAR_HTML}\n${POPUNDER_HTML}`,
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_7_watch_reward_1',
      name: 'Watch Ad Gate #1 (300x250 Banner + Popunder · +500 Views · 15s)',
      format: 'banner',
      enabled: true,
      adUrl: SMARTLINK_URL_1,
      scriptHtml: `${BANNER_300X250_HTML}\n${POPUNDER_HTML}`,
      buttonLabel: 'Open Partner Ad #1',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_8_watch_reward_2',
      name: 'Watch Ad Gate #2 (728x90 Banner + Social Bar · +500 Views · 15s)',
      format: 'banner',
      enabled: true,
      adUrl: SMARTLINK_URL_2,
      scriptHtml: `${BANNER_728X90_HTML}\n${SOCIAL_BAR_HTML}`,
      buttonLabel: 'Open Partner Ad #2',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_9_watch_reward_3',
      name: 'Watch Ad Gate #3 (Native Banner · +500 Views · 15s)',
      format: 'native',
      enabled: true,
      adUrl: SMARTLINK_URL_3,
      scriptHtml: NATIVE_BANNER_HTML,
      buttonLabel: 'Open Partner Ad #3',
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'slot_10_watch_reward_4',
      name: 'Watch Ad Gate #4 (320x50 + SmartLink + Popunder · +500 Views · 15s)',
      format: 'button_cta',
      enabled: true,
      adUrl: SMARTLINK_URL_4,
      scriptHtml: `${BANNER_320X50_HTML}\n${POPUNDER_HTML}`,
      buttonLabel: 'Open Partner Ad #4',
      updatedAt: new Date().toISOString(),
    },
  ];

  interface PersistedStoreState {
    users?: UserRecord[];
    sites?: SiteRecord[];
    siteMembers?: SiteMemberRecord[];
    revokedTokenIds?: string[];
    targetUrls?: TargetUrlItem[];
    runnerConfig?: Partial<TrafficRunnerConfig>;
    userConfigs?: Record<string, Partial<TrafficRunnerConfig>>;
    userViewQuotas?: Record<string, Partial<UserViewQuota>>;
    suspendedUserIds?: string[];
    adPlacements?: AdPlacementSlot[];
    liveProxies?: ProxyNode[];
  }

  function hydratePersistedState() {
    if (isTestEnv) return;
    try {
      if (!fs.existsSync(stateFilePath)) return;
      const raw = fs.readFileSync(stateFilePath, 'utf8');
      const saved = JSON.parse(raw) as PersistedStoreState;

      if (Array.isArray(saved.sites)) {
        for (const s of saved.sites) {
          if (!s || typeof s.id !== 'string' || !s.name) continue;
          if (s.id === primarySiteId && s.name === 'TrafficNex Main Portal') {
            s.name = 'TrafficNexViews Main Portal';
          }
          sites.set(s.id, s);
        }
      }

      if (Array.isArray(saved.users)) {
        for (const u of saved.users) {
          if (!u || typeof u.id !== 'string' || typeof u.email !== 'string') continue;
          const normalizedEmail = u.email.trim().toLowerCase();
          for (const [existingId, existingUser] of users.entries()) {
            if (existingUser.email.toLowerCase() === normalizedEmail && existingId !== u.id) {
              users.delete(existingId);
            }
          }
          const enforcedRole: Role =
            normalizedEmail === config.ownerEmail
              ? 'owner'
              : u.role === 'owner'
              ? 'analyst'
              : u.role;
          users.set(u.id, {
            ...u,
            email: normalizedEmail,
            role: enforcedRole,
            staffTitle: normalizedEmail === config.ownerEmail ? 'Platform Owner' : u.staffTitle,
          });
        }
      }

      if (Array.isArray(saved.siteMembers)) {
        for (const m of saved.siteMembers) {
          if (!m || !m.siteId || !m.userId || !users.has(m.userId)) continue;
          if (!siteMembers.some((cur) => cur.siteId === m.siteId && cur.userId === m.userId)) {
            siteMembers.push(m);
          }
        }
      }

      const activeOwnerUser = Array.from(users.values()).find((u) => u.email === config.ownerEmail);
      if (activeOwnerUser) {
        for (let i = siteMembers.length - 1; i >= 0; i--) {
          if (siteMembers[i].siteId === primarySiteId && !users.has(siteMembers[i].userId)) {
            siteMembers.splice(i, 1);
          }
        }
        if (!siteMembers.some((m) => m.siteId === primarySiteId && m.userId === activeOwnerUser.id)) {
          siteMembers.push({ siteId: primarySiteId, userId: activeOwnerUser.id, role: 'owner' });
        }
      }

      if (Array.isArray(saved.revokedTokenIds)) {
        for (const jti of saved.revokedTokenIds.slice(-500)) {
          if (typeof jti === 'string' && jti) {
            revokedTokenIds.add(jti);
          }
        }
      }

      if (Array.isArray(saved.targetUrls)) {
        targetUrls.splice(0, targetUrls.length, ...saved.targetUrls);
      }

      if (saved.runnerConfig && typeof saved.runnerConfig === 'object') {
        const { engines, ...rest } = saved.runnerConfig;
        Object.assign(runnerConfig, rest);
        if (engines && typeof engines === 'object') {
          Object.assign(runnerConfig.engines, engines);
        }
      }

      if (saved.userConfigs && typeof saved.userConfigs === 'object') {
        for (const [uid, cfgObj] of Object.entries(saved.userConfigs)) {
          if (!cfgObj || typeof cfgObj !== 'object' || uid === ownerId) continue;
          const ws = getUserWorkspace(uid);
          const { engines, ...rest } = cfgObj;
          Object.assign(ws.runnerConfig, rest);
          if (engines && typeof engines === 'object') {
            Object.assign(ws.runnerConfig.engines, engines);
          }
        }
      }

      if (Array.isArray(saved.suspendedUserIds)) {
        for (const uid of saved.suspendedUserIds) {
          if (!uid || uid === ownerId) continue;
          const ws = getUserWorkspace(uid);
          ws.suspendedByOwner = true;
          ws.qaRunner.status = 'paused';
        }
      }

      if (saved.userViewQuotas && typeof saved.userViewQuotas === 'object') {
        for (const [uid, q] of Object.entries(saved.userViewQuotas)) {
          if (!q || typeof q !== 'object') continue;
          const ws = getUserWorkspace(uid);
          const watched = Math.max(0, Math.floor(Number(q.adsWatchedCount) || 0));
          const rawEarned = Math.max(0, Math.floor(Number(q.earnedViewsTotal) || 0));
          const hasActivity = watched > 0 || Boolean(q.lastAdWatchedAt);
          const earned = hasActivity ? Math.min(rawEarned, 5_000_000) : 0;
          const consumed = Math.max(0, Math.min(earned, Math.floor(Number(q.consumedViewsTotal) || 0)));
          ws.viewQuota.adsWatchedCount = watched;
          ws.viewQuota.earnedViewsTotal = earned;
          ws.viewQuota.consumedViewsTotal = consumed;
          ws.viewQuota.remainingViews = Math.max(0, earned - consumed);
          ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
          ws.viewQuota.isUnlimited = false;
          ws.viewQuota.lastAdWatchedAt = typeof q.lastAdWatchedAt === 'string' ? q.lastAdWatchedAt : null;
        }
      }

      if (Array.isArray(saved.adPlacements)) {
        for (const savedSlot of saved.adPlacements) {
          const target = adPlacements.find((p) => p.id === savedSlot.id);
          if (target) {
            const defaultName = target.name;
            Object.assign(target, savedSlot);
            if (target.id.startsWith('slot_7_') || target.id.startsWith('slot_8_') || target.id.startsWith('slot_9_') || target.id.startsWith('slot_10_')) {
              target.name = defaultName;
            }
          }
        }
      }

      if (Array.isArray(saved.liveProxies)) {
        const existingHostPorts = new Set(proxies.map((p) => `${p.host}:${p.port}`));
        const restoredLive: ProxyNode[] = [];
        for (const lp of saved.liveProxies) {
          if (!lp || lp.isDemoSeed || (!lp.liveVerified && !lp.custom) || lp.status !== 'Online') continue;
          const key = `${lp.host}:${lp.port}`;
          if (existingHostPorts.has(key)) continue;
          existingHostPorts.add(key);
          restoredLive.push(lp);
        }
        if (restoredLive.length > 0) {
          proxies.unshift(...restoredLive);
        }
      }
    } catch {
      // Fall back to fresh defaults if persisted state cannot be parsed
    }
  }

  function persistState() {
    if (isTestEnv) return;
    try {
      const dir = path.dirname(stateFilePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const userConfigs: Record<string, TrafficRunnerConfig> = {};
      const userViewQuotas: Record<string, UserViewQuota> = {};
      const suspendedUserIds: string[] = [];
      for (const [uid, ws] of userWorkspaces.entries()) {
        userViewQuotas[uid] = ws.viewQuota;
        if (uid !== ownerId) {
          userConfigs[uid] = ws.runnerConfig;
          if (ws.suspendedByOwner) {
            suspendedUserIds.push(uid);
          }
        }
      }
      const payload: PersistedStoreState = {
        users: Array.from(users.values()).filter((u) => !u.isSeedPlaceholder),
        sites: Array.from(sites.values()),
        siteMembers: siteMembers.filter((m) => users.has(m.userId)),
        revokedTokenIds: Array.from(revokedTokenIds).slice(-500),
        targetUrls,
        runnerConfig,
        userConfigs,
        userViewQuotas,
        suspendedUserIds,
        adPlacements,
        liveProxies: proxies
          .filter((p) => !p.isDemoSeed && (p.liveVerified || p.custom) && p.status === 'Online')
          .slice(0, 5000),
      };
      const tmpPath = `${stateFilePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, stateFilePath);
    } catch {
      // Non-fatal in read-only or restricted environments
    }
  }

  hydratePersistedState();

  appendAudit(ownerId, 'WORKSPACE_BOOTSTRAPPED', `site:${primarySiteId}`, {
    ownerEmail: config.ownerEmail,
    proxiesSeeded: proxies.length,
    devicesSeeded: devices.length,
  });

  return {
    users,
    emailOtps,
    revokedTokenIds,
    sites,
    siteMembers,
    auditLog,
    events,
    campaigns,
    links,
    monitors,
    apiKeys,
    proxies,
    encryptedProxySecrets,
    devices,
    sessionBindings,
    targetUrls,
    notifications,
    addNotification,
    runnerConfig,
    qaRunner,
    userWorkspaces,
    adPlacements,
    pendingAdWatchSessions,
    aiHealerState,
    ensureUserPersonalSite,
    getUserWorkspace,
    resolveAccessibleSiteId,
    collectorStats,
    appendAudit,
    verifyAuditChain,
    getDailySalt,
    hashVisitor,
    persistState,
  };
}

export type AppStore = ReturnType<typeof createStore>;
export const store = createStore();
