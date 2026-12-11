export type Role = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  staffTitle?: string;
  emailVerified?: boolean;
  authProvider?: 'google' | 'password' | 'guest';
  createdAt: string;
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

export interface ProxyNode {
  id: string;
  country: string;
  countryCode: string;
  city: string;
  region: string;
  host: string;
  port: number;
  protocol: 'HTTPS' | 'SOCKS5' | 'HTTP';
  anonymity: 'Elite' | 'Anonymous';
  latencyMs: number;
  uptimePct: number;
  tlsVerified: boolean;
  dnsLeakSafe: boolean;
  isp: string;
  asn: number;
  bandwidthMbps: number;
  rpmBenchmark?: string;
  status: 'Online' | 'Standby' | 'Checking';
  lastCheckedAt: string;
  custom?: boolean;
  hasAuth?: boolean;
  liveVerified?: boolean;
  outboundIp?: string;
}

export interface DeviceProfile {
  id: string;
  brand: string;
  model: string;
  category: 'mobile' | 'tablet' | 'desktop';
  os: string;
  osVersion: string;
  browser: string;
  browserVersion: string;
  viewport: string;
  dpr: number;
  cpuCores: number;
  memoryGb: number;
  touchSupport: boolean;
  webglRenderer: string;
  userAgent: string;
  recommendedCountries: string[];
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
  quality: 'valid' | 'suspicious' | 'bot';
  reasons: string[];
  engagementSec: number;
  createdAt: string;
}

export interface AnalyticsOverview {
  siteId: string;
  freshness: string;
  totals: {
    totalEvents: number;
    validEvents: number;
    suspiciousEvents: number;
    botEvents: number;
    uniqueVisitors: number;
    avgEngagementSec: number;
    suspiciousSharePct: number;
    riskSharePct: number;
    riskAlertTriggered: boolean;
  };
  geoScorecard: Array<{ country: string; valid: number; suspicious: number; total: number }>;
  series: Array<{ label: string; valid: number; suspicious: number }>;
  topPages: Array<{ path: string; views: number; valid: number; suspicious: number }>;
  recentEvents: TrafficEvent[];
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

export interface ShortLinkRecord {
  id: string;
  siteId: string;
  slug: string;
  destinations: Array<{ label: string; url: string; weight: number }>;
  enabled: boolean;
  expiresAt: string | null;
  clicks: number;
  validClicks: number;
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
  safeClickMode?: SafeClickMode;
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
  autoScaleBySpeed?: boolean;
  detectedSpeedMbps?: number;
  detectedLatencyMs?: number;
  recommendedTabs?: number;
  recommendedWorkers?: number;
  speedTierLabel?: string;
  engines: TrafficRunnerEngines;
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
  deliveredHttpHits?: number;
  browserDeliveredHits?: number;
  chromiumDeliveredHits?: number;
  failedHttpHits?: number;
  dispatchQueueSize?: number;
  internetConnected?: boolean;
  serverEgressAvailable?: boolean;
  chromiumAvailable?: boolean;
  adSlotsObserved?: number;
  verificationGatesRotated?: number;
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

export type RpmCountryCode = 'AU' | 'US' | 'GB' | 'CH' | 'CA' | 'DE' | 'FR' | 'ES' | 'JP';

export interface AdNetworkCompany {
  id: string;
  name: string;
  shortMark: string;
  brandColor: string;
  accentColor: string;
  category: 'Display & Header Bidding' | 'Direct Link & SmartLink' | 'Native & Discovery';
  websiteDomain: string;
  formats: string[];
  minTraffic: string;
  minPayoutUsd: number;
  payoutSchedule: string;
  globalAvgRpmUsd: number;
  countryRpmUsd: Record<RpmCountryCode, { min: number; max: number }>;
  qaPolicyNote: string;
}

export interface AdNetworksResponse {
  country: RpmCountryCode;
  totalCount: number;
  filteredCount: number;
  freshness: string;
  disclaimer: string;
  companies: AdNetworkCompany[];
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

export interface WatchQuotaResponse {
  quota: UserViewQuota;
  watchSlots: AdPlacementSlot[];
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

export interface AiAgentWorkerInfo {
  id: string;
  name: string;
  specialty: string;
  status: 'active' | 'healing' | 'standby';
  checksCompleted: number;
  issuesFixed: number;
  lastAction: string;
  lastRunAt: string;
}

export interface AiHealerStatus {
  enabled: boolean;
  running: boolean;
  cyclesCompleted: number;
  healsPerformed: number;
  lastCycleAt: string | null;
  lastAiAnalysisAt: string | null;
  memoryHeapMb: number;
  eventLoopLagMs?: number;
  activeWorkspacesCount: number;
  runningWorkspacesCount: number;
  liveProxiesCount: number;
  geminiConnected: boolean;
  model: string;
  coreWorkerCount?: number;
  tabWorkerCount?: number;
  workerCount?: number;
  activeTabsMonitored?: number;
  workerPool?: {
    minWorkers: number;
    maxWorkers: number;
    activeShardWorkers: number;
    standbyShardWorkers: number;
    sampleShards: AiAgentWorkerInfo[];
  };
  adHealth?: {
    totalSlots: number;
    activeSlots: number;
    totalAdHeals: number;
    adWorkerCount?: number;
    adWorkers?: AiAgentWorkerInfo[];
    slots: Array<{
      slotId: string;
      activeUnitId: string;
      status: 'active' | 'healing' | 'stalled';
      stallsDetected: number;
      healsApplied: number;
      lastEventAt: string;
      lastAction: string;
    }>;
  };
  workers?: AiAgentWorkerInfo[];
  incidents: AiHealerIncident[];
}

export interface OwnerMemberSummary {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  staffTitle?: string;
  isOwner: boolean;
  createdAt: string;
  siteId: string;
  siteDomain: string;
  runnerStatus: 'idle' | 'running' | 'paused';
  activeTabsCount: number;
  completedVisits: number;
  deliveredHttpHits: number;
  urlsCount: number;
  suspendedByOwner: boolean;
  suspendedAt: string | null;
  lastActiveAt: string;
  adsWatchedCount?: number;
  earnedViewsTotal?: number;
  remainingViews?: number;
}

export interface OwnerMembersResponse {
  summary: {
    totalMembers: number;
    totalAccounts: number;
    activeMembers: number;
    pausedByOwnerCount: number;
    idleMembers: number;
    totalActiveTabs: number;
    totalDeliveredHits: number;
  };
  members: OwnerMemberSummary[];
}


