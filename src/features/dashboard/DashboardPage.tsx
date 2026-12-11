import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Copy, Download, ExternalLink, Gauge, Globe, Link2, Pause, Play, Radio, Shield, Square, Tv, Video } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { useWatchAd } from '../../components/ads/WatchAdModal';
import { TrafficSeriesChart } from '../../components/charts/TrafficSeriesChart';
import { WorldVisitorMap } from '../../components/charts/WorldVisitorMap';
import { MiniBrowserScreen } from '../../components/ui/MiniBrowserScreen';
import { ErrorState, InlineRecoverBanner, LoadingSkeleton } from '../../components/ui/StateViews';
import { downloadPortableRunnerScript } from '../landing/LandingPortal';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { measureAndAutoScaleSpeed } from '../../lib/speedTest';
import type {
  AnalyticsOverview,
  QaRunnerState,
  SiteRecord,
  TargetUrlItem,
  TrafficEvent,
  TrafficRunnerConfig,
  UserViewQuota,
  WatchQuotaResponse,
} from '../../types';

function formatRuntime(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const TIER1_RPM_COUNTRIES = [
  { code: 'AU', name: 'Australia', rpm: '$18–$28' },
  { code: 'US', name: 'United States', rpm: '$20–$32' },
  { code: 'CH', name: 'Switzerland', rpm: '$17–$26' },
  { code: 'GB', name: 'United Kingdom', rpm: '$16–$25' },
  { code: 'CA', name: 'Canada', rpm: '$15–$24' },
  { code: 'DE', name: 'Germany', rpm: '$13–$21' },
  { code: 'FR', name: 'France', rpm: '$12–$19' },
  { code: 'ES', name: 'Spain', rpm: '$8–$15' },
];

export const DashboardPage: React.FC<{ activeSite: SiteRecord | undefined }> = ({ activeSite }) => {
  const { user } = useAuth();
  const isOwner = Boolean(user && user.role === 'owner' && user.email.toLowerCase() === 'imranaliking1126@gmail.com');
  const siteId = activeSite?.id ?? 'site-tn-main';
  const [filter, setFilter] = useState<'all' | 'valid' | 'suspicious'>('all');
  const [sseConnected, setSseConnected] = useState(false);
  const [liveEvents, setLiveEvents] = useState<TrafficEvent[]>([]);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [selectedUrlId, setSelectedUrlId] = useState<string | null>(null);
  const [urlDropdownOpen, setUrlDropdownOpen] = useState(false);
  const [speedTesting, setSpeedTesting] = useState(false);
  const [customTabsInput, setCustomTabsInput] = useState<string>('');
  const [tabsPage, setTabsPage] = useState(0);
  const [jumpTabInput, setJumpTabInput] = useState('');
  const { directAdUrl, startDirectAdWatch } = useWatchAd();
  const urlDropdownRef = useRef<HTMLDivElement | null>(null);
  const autoMeasuredOnceRef = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!urlDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (urlDropdownRef.current && !urlDropdownRef.current.contains(e.target as Node)) {
        setUrlDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUrlDropdownOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [urlDropdownOpen]);

  const overviewQuery = useQuery({
    queryKey: ['analytics-overview', siteId, filter],
    queryFn: () =>
      apiFetch<AnalyticsOverview>(`/api/v1/analytics/overview?siteId=${encodeURIComponent(siteId)}&filter=${filter}`),
    refetchInterval: 8_000,
  });

  const sessionsQuery = useQuery({
    queryKey: ['qa-sessions'],
    queryFn: () =>
      apiFetch<{ runner: QaRunnerState; config: TrafficRunnerConfig; viewQuota?: UserViewQuota }>('/api/v1/sessions'),
    refetchInterval: 2_500,
  });

  const watchQuotaQuery = useQuery({
    queryKey: ['watch-quota'],
    queryFn: () => apiFetch<WatchQuotaResponse>('/api/v1/ads/watch-quota'),
    refetchInterval: 10_000,
  });

  const urlsQuery = useQuery({
    queryKey: ['target-urls', siteId],
    queryFn: () =>
      apiFetch<{
        websiteUrls: TargetUrlItem[];
        directLinkUrls: TargetUrlItem[];
        videoLinkUrls?: TargetUrlItem[];
      }>(`/api/v1/urls?siteId=${encodeURIComponent(siteId)}`),
  });

  const snippetQuery = useQuery({
    queryKey: ['site-snippet', siteId],
    queryFn: () =>
      apiFetch<{ scriptTag: string; verifyToken: string }>(`/api/v1/sites/${encodeURIComponent(siteId)}/snippet`),
    enabled: Boolean(siteId),
  });

  const selectTargetUrlMutation = useMutation({
    mutationFn: (urlId: string) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ selectedUrlId: urlId }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const startRunnerMutation = useMutation({
    mutationFn: (preferredUrlId?: string) =>
      apiFetch<{ runner: QaRunnerState; viewQuota?: UserViewQuota }>('/api/v1/sessions/start', {
        method: 'POST',
        body: JSON.stringify({ siteId, preferredUrlId, clientOnline: navigator.onLine }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
    },
    onError: () => {},
  });

  const updateTabsCountMutation = useMutation({
    mutationFn: (concurrentTabs: number) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ concurrentTabs, autoScaleBySpeed: false }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const toggleAutoScaleMutation = useMutation({
    mutationFn: (autoScaleBySpeed: boolean) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ autoScaleBySpeed }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const runSpeedCalibration = async (applyToConfig = true) => {
    setSpeedTesting(true);
    try {
      await measureAndAutoScaleSpeed(applyToConfig);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
        queryClient.invalidateQueries({ queryKey: ['traffic-config'] }),
      ]);
    } catch {
      // Keep manual scale fallback if offline/probe interrupted
    } finally {
      setSpeedTesting(false);
    }
  };

  useEffect(() => {
    const cfgLoaded = sessionsQuery.data?.config;
    if (cfgLoaded?.concurrentTabs) {
      setCustomTabsInput((prev) => (prev === '' ? String(cfgLoaded.concurrentTabs) : prev));
    }
    if (cfgLoaded && cfgLoaded.autoScaleBySpeed !== false && !cfgLoaded.detectedSpeedMbps && !autoMeasuredOnceRef.current) {
      autoMeasuredOnceRef.current = true;
      void runSpeedCalibration(true);
    }
  }, [sessionsQuery.data]);

  const activeQuota = sessionsQuery.data?.viewQuota ?? watchQuotaQuery.data?.quota;
  const remainingViews = activeQuota?.remainingViews ?? 0;

  const handleStartRunner = () => {
    if (remainingViews <= 0) {
      return;
    }
    startRunnerMutation.mutate(selectedTargetItem?.id);
  };

  const pauseRunnerMutation = useMutation({
    mutationFn: () => apiFetch<{ runner: QaRunnerState }>('/api/v1/sessions/pause', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
  });

  const stopRunnerMutation = useMutation({
    mutationFn: () => apiFetch<{ runner: QaRunnerState }>('/api/v1/sessions/stop', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
  });

  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let active = true;
    let lastOverviewSyncAt = 0;

    async function connectSse() {
      if (!active) return;
      try {
        const { ticket } = await apiFetch<{ ticket: string }>('/api/v1/realtime/ticket', {
          method: 'POST',
          body: JSON.stringify({ siteId }),
        });
        if (!active) return;
        es = new EventSource(`/api/v1/realtime/stream?ticket=${encodeURIComponent(ticket)}`);
        es.addEventListener('connected', () => setSseConnected(true));
        es.addEventListener('traffic_event', (msg) => {
          try {
            const parsed = JSON.parse((msg as MessageEvent<string>).data) as TrafficEvent;
            setLiveEvents((prev) => [parsed, ...prev].slice(0, 10));
            const now = Date.now();
            if (now - lastOverviewSyncAt >= 4_000) {
              lastOverviewSyncAt = now;
              void queryClient.invalidateQueries({ queryKey: ['analytics-overview', siteId] });
            }
          } catch {
            // ignore
          }
        });
        es.addEventListener('notification', () => {
          void queryClient.invalidateQueries({ queryKey: ['notifications', siteId] });
        });
        es.onerror = () => {
          setSseConnected(false);
          es?.close();
          es = null;
          if (active && !reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              void connectSse();
            }, 10_000);
          }
        };
      } catch {
        setSseConnected(false);
        if (active && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            void connectSse();
          }, 10_000);
        }
      }
    }

    void connectSse();
    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
      setSseConnected(false);
    };
  }, [siteId, queryClient]);

  if (overviewQuery.isLoading && !overviewQuery.data) return <LoadingSkeleton rows={5} />;
  if (overviewQuery.isError && !overviewQuery.data) {
    return <ErrorState error={overviewQuery.error} onRetry={() => void overviewQuery.refetch()} />;
  }

  const data = overviewQuery.data!;
  const runner = sessionsQuery.data?.runner;
  const cfg = sessionsQuery.data?.config;

  const validRatio =
    data.totals.totalEvents > 0 ? Math.round((data.totals.validEvents / data.totals.totalEvents) * 100) : 0;
  const displayedQualityScore =
    runner && runner.qualityScore > 0 ? runner.qualityScore : validRatio;

  const gaugeRadius = 46;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc - (displayedQualityScore / 100) * gaugeCirc;

  const enginesEnabledCount = cfg
    ? Object.values(cfg.engines).filter(Boolean).length
    : 7;

  const subMetrics = runner && runner.analysisStep > 0
    ? runner.subMetrics
    : {
        trafficQuality: validRatio,
        sessionConsistency: 0,
        geoMatching: 0,
        engagementScore: 0,
        botDetection: data.totals.riskSharePct,
        blocklistStatus: (data.totals.totalEvents > 0 ? 'Clean' : 'Standby') as 'Clean' | 'Standby',
      };

  const activeSlots = runner?.activeSlots ?? [];
  const primarySlot = activeSlots[0];
  const websiteUrls = urlsQuery.data?.websiteUrls ?? [];
  const directLinkUrls = urlsQuery.data?.directLinkUrls ?? [];
  const videoLinkUrls = urlsQuery.data?.videoLinkUrls ?? [];
  const allTargetUrls = [...websiteUrls, ...directLinkUrls, ...videoLinkUrls];
  const cfgSelectedUrlId = sessionsQuery.data?.config?.selectedUrlId;
  const selectedTargetItem =
    allTargetUrls.find((u) => u.id === selectedUrlId) ??
    allTargetUrls.find((u) => u.id === cfgSelectedUrlId) ??
    allTargetUrls.find((u) => u.url === primarySlot?.targetUrl) ??
    allTargetUrls[0] ??
    null;
  const displayedTargetUrl =
    selectedTargetItem?.url ?? primarySlot?.targetUrl ?? `https://${activeSite?.domain ?? 'trafficnex.app'}/`;
  const activeCountries = Array.from(new Set(activeSlots.map((s) => s.countryCode)));
  const eventsToDisplay = [...liveEvents, ...data.recentEvents].slice(0, 10);

  return (
    <div className="space-y-6">
      {isOwner && (
        <div className="rounded-xl border border-[var(--tn-primary)]/40 bg-[var(--tn-primary)]/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Shield className="w-5 h-5 text-[var(--tn-primary)] shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-[var(--tn-text)]">
                Owner Control Active ({user?.email})
              </div>
              <div className="text-xs text-[var(--tn-muted)]">
                Watch the live 300–2,000 AI Defense Video Stream, supervise all joined members, Stop/Resume member work, and assign Manager/Supervisor roles.
              </div>
            </div>
          </div>
          <Link
            to="/owner-control"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
          >
            <Video className="w-4 h-4" />
            Open Owner Live Video &amp; Members
          </Link>
        </div>
      )}

      {(overviewQuery.isError || sessionsQuery.isError) && (
        <InlineRecoverBanner
          onRetry={() => {
            void overviewQuery.refetch();
            void sessionsQuery.refetch();
          }}
        />
      )}
      {/* Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--tn-muted)]">
          <span>Site: {activeSite?.domain ?? 'trafficnex.app'}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">Updated {new Date(data.freshness).toLocaleTimeString()}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            {sseConnected && <span className="w-2 h-2 rounded-full bg-[var(--tn-success)]" aria-hidden="true" />}
            {sseConnected ? 'SSE Live Stream Active' : 'Polling Active'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)]">
            {(['all', 'valid', 'suspicious'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3 py-1.5 min-h-[36px] rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-[var(--tn-primary)] text-white'
                    : 'text-[var(--tn-muted)] hover:text-[var(--tn-text)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <Link
            to="/sessions"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-medium hover:bg-[var(--tn-surface-2)] whitespace-nowrap"
          >
            Open Live Tabs ({activeSlots.length})
          </Link>
        </div>
      </div>

      {/* DECK 1: Overall Quality Score Gauge + 50-Step Analysis Engine + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Quality Score Ring */}
        <div className="lg:col-span-3 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 flex flex-col items-center justify-center text-center">
          <div className="text-xs text-[var(--tn-muted)] font-medium">Overall Quality Score</div>
          <div className="relative w-36 h-36 mt-3 flex items-center justify-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
              <circle cx="60" cy="60" r={gaugeRadius} fill="none" stroke="var(--tn-border)" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r={gaugeRadius}
                fill="none"
                stroke={
                  displayedQualityScore >= 80
                    ? 'var(--tn-success)'
                    : displayedQualityScore >= 50
                    ? 'var(--tn-warning)'
                    : 'var(--tn-primary)'
                }
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={gaugeCirc}
                strokeDashoffset={gaugeOffset}
                className="transition-all duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-bold font-mono tabular-nums text-[var(--tn-text)]">
                {displayedQualityScore}
              </span>
              <span className="text-[11px] font-mono text-[var(--tn-muted)]">/100</span>
            </div>
          </div>
          <div className="text-xs font-semibold text-[var(--tn-success)] mt-1">
            {displayedQualityScore >= 85 ? 'EXCELLENT' : displayedQualityScore >= 60 ? 'AVERAGE' : 'ANALYZING'}
          </div>
          <p className="text-[11px] text-[var(--tn-muted)] mt-1.5">
            Dwell Window: {cfg?.dwellMinSec ?? 10}s–{cfg?.dwellMaxSec ?? 60}s
          </p>
        </div>

        {/* Center 50-Step Analysis Engine */}
        <div className="lg:col-span-5 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--tn-text)]">TrafficNexViews Advanced Analysis Engine</h2>
                <p className="text-xs text-[var(--tn-muted)]">Real-Time Traffic Quality &amp; Compatibility Scanner</p>
              </div>
              <span className="text-xs font-mono tabular-nums text-[var(--tn-accent)]">
                {runner?.analysisStep ?? 0} / {runner?.analysisTotal ?? 50}
              </span>
            </div>

            <div className="w-full h-2.5 rounded-full bg-[var(--tn-surface-2)] border border-[var(--tn-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--tn-primary)] transition-all duration-300"
                style={{ width: `${Math.round(((runner?.analysisStep ?? 0) / 50) * 100)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
              <div className="text-[11px] text-[var(--tn-muted)]">Active Device Models</div>
              <div className="font-semibold text-[var(--tn-text)] mt-1 truncate">
                {activeSlots.length > 1
                  ? `${new Set(activeSlots.map((s) => s.deviceLabel)).size} Models · ${new Set(activeSlots.map((s) => s.browser)).size} Browsers`
                  : primarySlot?.deviceLabel ?? 'All 90 Models · 20 Browsers'}
              </div>
              <div className="text-[11px] text-[var(--tn-muted)] truncate">
                {activeSlots.length > 1
                  ? `${Array.from(new Set(activeSlots.map((s) => s.os))).join(' · ')}`
                  : 'Android · iOS · Web · Desktop'}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
              <div className="text-[11px] text-[var(--tn-muted)]">QA Engines</div>
              <div className="text-base font-bold font-mono tabular-nums mt-1 text-[var(--tn-success)]">
                {enginesEnabledCount}/7 Active
              </div>
              <div className="text-[11px] text-[var(--tn-muted)]">Depth: {cfg?.engagementDepth ?? 'HIGH'}</div>
            </div>

            <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
              <div className="text-[11px] text-[var(--tn-muted)]">RPM Region Tier</div>
              <div className="text-base font-bold font-mono tabular-nums mt-1 text-[var(--tn-accent)]">
                {cfg?.focusCountries?.[0] ?? 'AU'} · {cfg?.rpmPreset === 'maximum_rpm' ? 'Tier-1' : 'Multi-Region'}
              </div>
              <div className="text-[11px] text-[var(--tn-muted)]">{cfg?.rpmPreset ?? 'maximum_rpm'}</div>
            </div>
          </div>
        </div>

        {/* Live Activity Feed */}
        <div className="lg:col-span-4 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[var(--tn-text)]">Live Activity Feed</h3>
            <span className="text-[11px] font-mono text-[var(--tn-muted)]">
              {runner?.status === 'running' ? 'RUNNING' : runner?.status === 'paused' ? 'PAUSED' : 'READY'}
            </span>
          </div>
          <div className="flex-1 max-h-48 overflow-y-auto space-y-2 pr-1">
            {(runner?.activityFeed ?? []).slice(0, 10).map((item) => (
              <div
                key={item.id}
                className="p-2 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[11px]"
              >
                <div className="flex items-center justify-between font-mono text-[var(--tn-muted)]">
                  <span>[{item.tag}]</span>
                  <span className="tabular-nums">{item.time}</span>
                </div>
                <div className="text-[var(--tn-text)] mt-0.5 leading-snug">{item.message}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* DECK 2: 6 Analysis Sub-Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Traffic Quality</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--tn-success)]">
            {subMetrics.trafficQuality}%
          </div>
        </div>
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Session Consistency</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--tn-primary)]">
            {subMetrics.sessionConsistency}%
          </div>
        </div>
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Geo Matching</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--tn-accent)]">
            {subMetrics.geoMatching}%
          </div>
        </div>
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Engagement Score</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--tn-text)]">
            {subMetrics.engagementScore}%
          </div>
        </div>
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Bot Detection</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--tn-success)]">
            {subMetrics.botDetection}%
          </div>
        </div>
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="text-xs text-[var(--tn-muted)]">Blocklist Status</div>
          <div
            className={`text-xl font-bold mt-1 ${
              subMetrics.blocklistStatus === 'Clean'
                ? 'text-[var(--tn-success)]'
                : 'text-[var(--tn-warning)]'
            }`}
          >
            {subMetrics.blocklistStatus}
          </div>
        </div>
      </div>

      {/* DECK 3: Current Target URL + Real-Time Visitor World Map + Browser Distribution & Start/Pause/Stop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Current Target URL & Specs */}
        <div className="lg:col-span-4 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--tn-text)]">Current Target URL</h3>
              <Link
                to="/urls"
                className="text-[11px] font-medium text-[var(--tn-primary)] hover:underline whitespace-nowrap"
              >
                {allTargetUrls.length > 0 ? `${allTargetUrls.length} Added · Manage` : '+ Add URLs'}
              </Link>
            </div>

            <div className="relative" ref={urlDropdownRef}>
              <button
                type="button"
                onClick={() => setUrlDropdownOpen((prev) => !prev)}
                aria-expanded={urlDropdownOpen}
                aria-haspopup="listbox"
                aria-label="Show all added target URLs"
                className="w-full flex items-center justify-between gap-2 p-2.5 min-h-[42px] rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] hover:border-[var(--tn-primary)] transition-colors text-left"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {selectedTargetItem?.type === 'direct_link' ? (
                    <Link2 className="w-3.5 h-3.5 text-[var(--tn-accent)] shrink-0" />
                  ) : selectedTargetItem?.type === 'video_link' ? (
                    <Video className="w-3.5 h-3.5 text-[var(--tn-success)] shrink-0" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-[var(--tn-primary)] shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono text-[var(--tn-primary)] truncate">{displayedTargetUrl}</div>
                    {selectedTargetItem && (
                      <div className="text-[10px] text-[var(--tn-muted)] truncate">
                        {selectedTargetItem.type === 'direct_link'
                          ? 'Direct Link'
                          : selectedTargetItem.type === 'video_link'
                          ? 'Video Link (No Scroll)'
                          : 'Website'}{' '}
                        · {selectedTargetItem.label} · {selectedTargetItem.minDwellSec}–{selectedTargetItem.maxDwellSec}s
                      </div>
                    )}
                  </div>
                </div>
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[var(--tn-surface)] border border-[var(--tn-border)] text-[var(--tn-text)] shrink-0">
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${urlDropdownOpen ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>

              {urlDropdownOpen && (
                <div
                  role="listbox"
                  aria-label="Added Website, Direct Link, and Video URLs"
                  className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] shadow-xl overflow-hidden"
                >
                  <div className="px-3 py-2 border-b border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center justify-between text-[11px] text-[var(--tn-muted)]">
                    <span className="font-medium text-[var(--tn-text)]">All Added Links ({allTargetUrls.length})</span>
                    <span>
                      Web: {websiteUrls.length} · Direct: {directLinkUrls.length} · Video: {videoLinkUrls.length}
                    </span>
                  </div>

                  {allTargetUrls.length === 0 ? (
                    <div className="p-3.5 text-xs text-[var(--tn-muted)] space-y-2">
                      <p>No Website, Direct Link, or Video URLs added yet.</p>
                      <Link
                        to="/urls"
                        onClick={() => setUrlDropdownOpen(false)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--tn-primary)] hover:underline"
                      >
                        Add Website, Direct, or Video Link →
                      </Link>
                    </div>
                  ) : (
                    <div className="max-h-60 overflow-y-auto divide-y divide-[var(--tn-border)]">
                      {allTargetUrls.map((item) => {
                        const isSelected = selectedTargetItem?.id === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setSelectedUrlId(item.id);
                              selectTargetUrlMutation.mutate(item.id);
                              setUrlDropdownOpen(false);
                            }}
                            className={`w-full px-3 py-2.5 text-left flex items-start justify-between gap-2 transition-colors hover:bg-[var(--tn-surface-2)] ${
                              isSelected ? 'bg-[var(--tn-surface-2)]' : ''
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--tn-text)]">
                                {item.type === 'direct_link' ? (
                                  <Link2 className="w-3.5 h-3.5 text-[var(--tn-accent)] shrink-0" />
                                ) : item.type === 'video_link' ? (
                                  <Video className="w-3.5 h-3.5 text-[var(--tn-success)] shrink-0" />
                                ) : (
                                  <Globe className="w-3.5 h-3.5 text-[var(--tn-primary)] shrink-0" />
                                )}
                                <span className="truncate">{item.label}</span>
                                <span className="text-[10px] font-mono text-[var(--tn-muted)] shrink-0">
                                  ({item.type === 'direct_link'
                                    ? 'Direct Link'
                                    : item.type === 'video_link'
                                    ? 'Video'
                                    : 'Website'}
                                  {item.contentRating === 'adult_18plus' ? ' · 18+' : ''})
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[var(--tn-primary)] truncate">{item.url}</div>
                              <div className="text-[10px] font-mono tabular-nums text-[var(--tn-muted)]">
                                Visits: {item.targetVisits} · Dwell: {item.minDwellSec}s–{item.maxDwellSec}s
                              </div>
                            </div>
                            {isSelected && <Check className="w-4 h-4 text-[var(--tn-success)] shrink-0 mt-0.5" />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="px-3 py-2 border-t border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center justify-between text-[11px]">
                    <Link
                      to="/urls"
                      onClick={() => setUrlDropdownOpen(false)}
                      className="font-semibold text-[var(--tn-primary)] hover:underline"
                    >
                      Add / Edit Links →
                    </Link>
                    {/^https?:\/\//i.test(displayedTargetUrl) && (
                      <a
                        href={displayedTargetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
                      >
                        Open
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-[var(--tn-muted)]">Active Tabs:</span>{' '}
                <span className="font-mono tabular-nums font-semibold">
                  {activeSlots.length} / {runner?.totalQueued || cfg?.concurrentTabs || 24}
                </span>
              </div>
              <div>
                <span className="text-[var(--tn-muted)]">Completed:</span>{' '}
                <span className="font-mono tabular-nums font-semibold text-[var(--tn-success)]">
                  {runner?.completedVisits ?? 0}
                </span>
              </div>
              <div>
                <span className="text-[var(--tn-muted)]">Runtime:</span>{' '}
                <span className="font-mono tabular-nums text-[var(--tn-accent)]">
                  {formatRuntime(runner?.totalRuntimeSec ?? 0)}
                </span>
              </div>
              <div>
                <span className="text-[var(--tn-muted)]">Loop Mode:</span>{' '}
                <span className="font-mono text-[var(--tn-success)]">Until Stopped</span>
              </div>
            </div>
          </div>

          {snippetQuery.data && (
            <div className="pt-3 border-t border-[var(--tn-border)]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--tn-text)]">Cookieless Tracker Snippet</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(snippetQuery.data.scriptTag);
                    setCopiedSnippet(true);
                    setTimeout(() => setCopiedSnippet(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 text-[var(--tn-primary)] hover:underline"
                >
                  {copiedSnippet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSnippet ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="mt-1.5 p-2 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[11px] font-mono overflow-x-auto">
                {snippetQuery.data.scriptTag}
              </pre>
            </div>
          )}
        </div>

        {/* Real-Time Visitor Map + Top Countries */}
        <div className="lg:col-span-5 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--tn-text)]">Real-Time Visitor Map</h3>
            <span className="text-xs font-mono tabular-nums text-[var(--tn-muted)]">
              {data.totals.validEvents} verified visits
            </span>
          </div>

          <WorldVisitorMap
            geoScorecard={data.geoScorecard}
            activeCountries={activeCountries}
            activeSlots={activeSlots}
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
            {data.geoScorecard.slice(0, 4).map((g) => (
              <div
                key={g.country}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]"
              >
                <span className="font-mono font-semibold">{g.country}</span>
                <span className="font-mono tabular-nums text-[var(--tn-accent)]">{g.valid}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Browser Distribution & Primary Start/Pause/Stop Deck */}
        <div className="lg:col-span-3 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[var(--tn-text)]">Browser &amp; Device Mix</h3>
            <div className="mt-3 space-y-2 text-xs">
              {runner?.browserDistribution?.length ? (
                runner.browserDistribution.map((b) => (
                  <div key={b.label} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--tn-text)] truncate">{b.label}</span>
                      <span className="font-mono tabular-nums text-[var(--tn-muted)]">{b.pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--tn-surface-2)] overflow-hidden">
                      <div className="h-full bg-[var(--tn-accent)]" style={{ width: `${b.pct}%` }} />
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3 text-[11px] text-[var(--tn-muted)]">
                  Start active tabs to measure live browser &amp; device distribution.
                </div>
              )}
            </div>
          </div>

            <div className="space-y-2 pt-2 border-t border-[var(--tn-border)]">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--tn-muted)]">Concurrent Tabs Scale</span>
                <span className="font-mono tabular-nums font-semibold text-[var(--tn-text)]">
                  {cfg?.concurrentTabs ?? 24} tabs
                </span>
              </div>

              <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-pressed={cfg?.autoScaleBySpeed !== false}
                    onClick={() => {
                      const next = !(cfg?.autoScaleBySpeed !== false);
                      toggleAutoScaleMutation.mutate(next);
                      if (next) void runSpeedCalibration(true);
                    }}
                    className={`inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors ${
                      cfg?.autoScaleBySpeed !== false ? 'text-[var(--tn-success)]' : 'text-[var(--tn-muted)]'
                    }`}
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    Auto-Scale by Speed: {cfg?.autoScaleBySpeed !== false ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runSpeedCalibration(true)}
                    disabled={speedTesting}
                    className="px-2 py-0.5 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[10px] font-medium text-[var(--tn-accent)] hover:border-[var(--tn-accent)] disabled:opacity-50"
                  >
                    {speedTesting ? 'Testing...' : 'Detect Speed'}
                  </button>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-[var(--tn-muted)] flex items-center justify-between gap-1">
                  <span>
                    {cfg?.detectedSpeedMbps
                      ? `${cfg.detectedSpeedMbps} Mbps · ${cfg.detectedLatencyMs ?? 12}ms`
                      : 'Detecting device & speed...'}
                  </span>
                  <span className="text-[var(--tn-text)] truncate">
                    {cfg?.recommendedTabs
                      ? `Optimal: ${cfg.recommendedTabs} tabs · ${cfg.recommendedWorkers ?? 4} workers`
                      : ''}
                  </span>
                </div>
                {cfg?.speedTierLabel && (
                  <div className="text-[10px] text-[var(--tn-accent)] truncate">{cfg.speedTierLabel}</div>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {cfg?.recommendedTabs && (
                  <button
                    type="button"
                    onClick={() => {
                      const rec = Math.max(1, Math.min(2000, cfg.recommendedTabs!));
                      setCustomTabsInput(String(rec));
                      updateTabsCountMutation.mutate(rec);
                    }}
                    className="px-2 py-1 rounded text-[11px] font-mono border border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)] font-semibold"
                  >
                    Auto ({cfg.recommendedTabs})
                  </button>
                )}
                {[12, 24, 50, 100, 500, 1000, 1500, 2000].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setCustomTabsInput(String(n));
                      updateTabsCountMutation.mutate(n);
                    }}
                    className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors ${
                      (cfg?.concurrentTabs ?? 24) === n
                        ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                        : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)] hover:text-[var(--tn-text)]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const safe = Math.max(1, Math.min(2000, Number(customTabsInput) || cfg?.concurrentTabs || 24));
                  setCustomTabsInput(String(safe));
                  updateTabsCountMutation.mutate(safe);
                }}
                className="flex items-center gap-1.5 pt-1"
              >
                <label htmlFor="dashboard-custom-tabs" className="text-[10px] text-[var(--tn-muted)] whitespace-nowrap">
                  Custom (1–2000):
                </label>
                <input
                  id="dashboard-custom-tabs"
                  type="number"
                  min={1}
                  max={2000}
                  value={customTabsInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') {
                      setCustomTabsInput('');
                      return;
                    }
                    const clamped = Math.max(1, Math.min(2000, Number(val) || 1));
                    setCustomTabsInput(String(clamped));
                  }}
                  className="w-20 h-7 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-[11px] font-mono text-[var(--tn-text)]"
                />
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/15 text-[10px] font-semibold text-[var(--tn-primary)] hover:bg-[var(--tn-primary)]/25"
                >
                  Apply
                </button>
              </form>
            </div>

          {/* View Quota & Watch Ad (+500 Views · 15s Wait) Gate */}
          <AdSlotRenderer slotId="slot_4_watch_banner" compact />
          <div className="rounded-lg border border-[var(--tn-accent)]/40 bg-[var(--tn-surface-2)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="font-semibold text-[var(--tn-text)] truncate">
                Views Balance: {remainingViews.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono text-[var(--tn-muted)] truncate">
                Ads Watched: {activeQuota?.adsWatchedCount ?? 0} · 15s=+500 · 20s=+600 · 30s=+1k · 60s=+2k
              </div>
            </div>
            <a
              href={directAdUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => startDirectAdWatch()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[var(--tn-primary)] text-white text-[11px] font-semibold hover:opacity-90 shrink-0"
            >
              <Tv className="w-3.5 h-3.5" />
              Watch Ad (+500 Views)
            </a>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-[var(--tn-border)]">
            {runner?.status !== 'running' ? (
              remainingViews <= 0 ? (
                <a
                  href={directAdUrl}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  onClick={() => startDirectAdWatch()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold hover:opacity-90"
                >
                  <Play className="w-4 h-4" />
                  WATCH AD TO START (+500 Views)
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartRunner()}
                  disabled={startRunnerMutation.isPending}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold hover:opacity-90"
                >
                  <Play className="w-4 h-4" />
                  {startRunnerMutation.isPending ? 'Starting...' : 'START'}
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => pauseRunnerMutation.mutate()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-warning)] text-[#0B0F17] text-xs font-bold"
              >
                <Pause className="w-4 h-4" />
                Pause
              </button>
            )}
            <button
              type="button"
              onClick={() => stopRunnerMutation.mutate()}
              disabled={runner?.status === 'idle'}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[var(--tn-danger)] text-[var(--tn-danger)] text-xs font-semibold disabled:opacity-40"
            >
              <Square className="w-3.5 h-3.5" />
              Stop
            </button>
          </div>
          {startRunnerMutation.isError && (
            <p className="text-[11px] text-[var(--tn-danger)]">
              {startRunnerMutation.error instanceof Error
                ? startRunnerMutation.error.message
                : 'Active internet connection required to start live server.'}
            </p>
          )}
        </div>
      </div>

      {/* DECK 4: Live Active Multi-Tab Viewport Strip with Mini Live Screens */}
      {activeSlots.length > 0 && (
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--tn-text)]">
                Live Multi-Tab Browser Execution ({activeSlots.length} {cfg?.backgroundMode ? 'Headless Screens' : 'Live Webpage Tabs'} · {runner?.totalQueued} Queued)
              </h3>
              <p className="text-xs text-[var(--tn-muted)]">
                Real Visits Delivered:{' '}
                <span className="font-mono font-semibold text-[var(--tn-success)] tabular-nums">
                  {runner?.deliveredHttpHits ?? 0} Confirmed
                </span>
                {' · '}
                Chromium JS:{' '}
                <span className="font-mono font-semibold text-[var(--tn-accent)] tabular-nums">
                  {runner?.chromiumDeliveredHits ?? 0}
                </span>
                {' · '}
                Browser:{' '}
                <span className="font-mono font-semibold text-[var(--tn-text)] tabular-nums">
                  {runner?.browserDeliveredHits ?? 0}
                </span>
                {' · '}
                Ad Slots QA:{' '}
                <span className="font-mono font-semibold text-[var(--tn-success)] tabular-nums">
                  {runner?.adSlotsObserved ?? 0}
                </span>
                {' · '}
                Safe Rotations:{' '}
                <span className="font-mono font-semibold text-[var(--tn-warning)] tabular-nums">
                  {runner?.verificationGatesRotated ?? 0}
                </span>
                {' · '}
                Cycles:{' '}
                <span className="font-mono tabular-nums">{runner?.completedVisits ?? 0}</span>
                {' · '}
                Internet:{' '}
                <span className="font-mono font-semibold text-[var(--tn-accent)]">
                  {runner?.internetConnected !== false ? 'Online' : 'Offline'}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => downloadPortableRunnerScript(displayedTargetUrl)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-surface-2)] text-[11px] font-semibold text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/10 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Local Browser Server (.mjs)
              </button>
              <Link to="/sessions" className="text-xs font-semibold text-[var(--tn-primary)] hover:underline whitespace-nowrap">
                Full Screen Matrix ({activeSlots.length}) →
              </Link>
            </div>
          </div>

          {(() => {
            const pageSize = 48;
            const totalPages = Math.max(1, Math.ceil(activeSlots.length / pageSize));
            const safePage = Math.min(tabsPage, totalPages - 1);
            const pageStart = safePage * pageSize;
            const visibleSlots = activeSlots.slice(pageStart, pageStart + pageSize);

            return (
              <>
                {activeSlots.length > pageSize && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 py-2 text-xs">
                    <div className="font-mono tabular-nums text-[var(--tn-text)]">
                      Live Screens <span className="font-semibold text-[var(--tn-accent)]">{pageStart + 1}–{Math.min(pageStart + pageSize, activeSlots.length)}</span> of <span className="font-semibold text-[var(--tn-success)]">{activeSlots.length}</span> Active Tabs
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={safePage === 0}
                        onClick={() => setTabsPage((p) => Math.max(0, p - 1))}
                        className="px-2.5 py-1 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-text)] disabled:opacity-40"
                      >
                        Prev 48
                      </button>
                      <span className="font-mono text-[11px] text-[var(--tn-muted)]">
                        Page {safePage + 1} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages - 1}
                        onClick={() => setTabsPage((p) => Math.min(totalPages - 1, p + 1))}
                        className="px-2.5 py-1 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-text)] disabled:opacity-40"
                      >
                        Next 48
                      </button>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const targetTab = Math.max(1, Math.min(activeSlots.length, Number(jumpTabInput) || 1));
                          setTabsPage(Math.floor((targetTab - 1) / pageSize));
                        }}
                        className="flex items-center gap-1"
                      >
                        <input
                          type="number"
                          min={1}
                          max={activeSlots.length}
                          value={jumpTabInput}
                          onChange={(e) => setJumpTabInput(e.target.value)}
                          placeholder={`Tab # (1-${activeSlots.length})`}
                          className="w-28 h-7 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2 text-[11px] font-mono text-[var(--tn-text)]"
                        />
                        <button
                          type="submit"
                          className="h-7 px-2 rounded border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/15 text-[10px] font-semibold text-[var(--tn-primary)]"
                        >
                          Go
                        </button>
                      </form>
                    </div>
                  </div>
                )}

                {runner?.chromiumAvailable && runner?.serverEgressAvailable && (
                  <div className="rounded-lg border border-[var(--tn-success)]/40 bg-[var(--tn-success)]/10 px-3.5 py-2 text-xs text-[var(--tn-text)] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-[var(--tn-success)]">Server Chromium Engine Active:</strong> Real headless Chromium tabs are opening your URLs with full JavaScript execution (Google Analytics, Blogger &amp; Ad scripts), human scrolling, and live previews.
                    </span>
                    {displayedTargetUrl.includes('trafficnex.app') && (
                      <Link to="/urls" className="font-semibold text-[var(--tn-primary)] hover:underline whitespace-nowrap">
                        Add your real Website URL →
                      </Link>
                    )}
                  </div>
                )}

                {runner?.serverEgressAvailable === false && (
                  <div className="rounded-lg border border-[var(--tn-warning)]/40 bg-[var(--tn-warning)]/10 px-3.5 py-2.5 text-xs text-[var(--tn-text)] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-[var(--tn-warning)]">Live Delivery Mode:</strong> Direct server outbound is restricted here, so your browser&apos;s Live Tabs &amp; HTTP Dispatcher are delivering requests. For sites blocking iframes, run <strong>Local Browser Server (.mjs)</strong> with Chromium.
                    </span>
                    {displayedTargetUrl.includes('trafficnex.app') && (
                      <Link to="/urls" className="font-semibold text-[var(--tn-primary)] hover:underline whitespace-nowrap">
                        Add your real Website URL →
                      </Link>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {visibleSlots.map((slot, slotIdx) => (
                    <div
                      key={slot.slotIndex}
                      className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] overflow-hidden text-xs flex flex-col"
                    >
                      <div className="px-3 py-2 border-b border-[var(--tn-border)] bg-[var(--tn-surface)] flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[var(--tn-text)] truncate">
                          Tab #{slot.slotIndex} · {slot.countryCode} · {slot.browser}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--tn-muted)] truncate">
                          {slot.deviceLabel}
                        </span>
                      </div>

                      <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                        {/* Live Target Webpage Tab (Headless OFF) or QA Inspector (Headless ON) */}
                        <MiniBrowserScreen
                          slot={slot}
                          compact
                          headlessMode={Boolean(cfg?.backgroundMode)}
                          slotIndexOffset={slotIdx}
                          totalSlots={visibleSlots.length}
                        />

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className="text-[var(--tn-accent)]">{slot.phase}</span>
                            <span className="font-semibold text-[var(--tn-text)]">
                              {slot.elapsedSec}s / {slot.dwellSec}s
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--tn-border)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--tn-success)] transition-all duration-300"
                              style={{ width: `${slot.scrollPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* DECK 5: Time-Series Chart + High-RPM Australia Tier-1 Benchmarks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <TrafficSeriesChart data={data.series} />
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
          <h3 className="text-sm font-semibold text-[var(--tn-text)]">High-RPM Countries (AU Tier-1 Standard)</h3>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">Estimated industry CPM/RPM benchmarks (reference)</p>
          <div className="mt-3 space-y-2">
            {TIER1_RPM_COUNTRIES.map((c) => {
              const live = data.geoScorecard.find((g) => g.country === c.code);
              return (
                <div
                  key={c.code}
                  className="flex items-center justify-between text-xs py-1 border-b border-[var(--tn-border)]/60 last:border-0"
                >
                  <div>
                    <span className="font-mono font-semibold text-[var(--tn-text)] mr-2">{c.code}</span>
                    <span>{c.name}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[var(--tn-muted)]">
                    <span className="text-[var(--tn-accent)]">{c.rpm}</span> · {live?.valid ?? 0} visits
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Classified Telemetry Table */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--tn-border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-[var(--tn-primary)]" />
            <h3 className="text-sm font-semibold">Recent Classified Telemetry</h3>
          </div>
          <span className="text-xs text-[var(--tn-muted)] tabular-nums">Showing {eventsToDisplay.length} events</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-b border-[var(--tn-border)]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Time</th>
                <th className="py-2.5 px-4 font-medium">Path</th>
                <th className="py-2.5 px-4 font-medium">Geo</th>
                <th className="py-2.5 px-4 font-medium">Device &amp; Browser</th>
                <th className="py-2.5 px-4 font-medium">Verdict</th>
                <th className="py-2.5 px-4 font-medium text-right">Dwell</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tn-border)]">
              {eventsToDisplay.map((ev) => (
                <tr key={ev.id} className="hover:bg-[var(--tn-surface-2)]/60">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-[var(--tn-muted)] whitespace-nowrap">
                    {new Date(ev.createdAt).toLocaleTimeString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[var(--tn-text)]">{ev.path}</td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {ev.country} · {ev.city}
                  </td>
                  <td className="py-2.5 px-4 text-[var(--tn-muted)] whitespace-nowrap">
                    {ev.deviceBrand} {ev.deviceModel} · {ev.os} · {ev.browser}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        ev.quality === 'valid'
                          ? 'text-[var(--tn-success)]'
                          : ev.quality === 'suspicious'
                          ? 'text-[var(--tn-warning)]'
                          : 'text-[var(--tn-danger)]'
                      }`}
                    >
                      {ev.quality === 'valid' ? 'Valid' : ev.quality === 'suspicious' ? 'Suspicious' : 'Bot'}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{ev.engagementSec}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
};
