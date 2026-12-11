import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Download, Gauge, Globe, Hand, Layers, Monitor, Pause, Play, Search, Square, Tv } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { useWatchAd } from '../../components/ads/WatchAdModal';
import { MiniBrowserScreen } from '../../components/ui/MiniBrowserScreen';
import { ErrorState, InlineRecoverBanner, LoadingSkeleton } from '../../components/ui/StateViews';
import { TakeControlModal } from '../../components/ui/TakeControlModal';
import { downloadPortableRunnerScript } from '../landing/LandingPortal';
import { apiFetch } from '../../lib/api';
import { measureAndAutoScaleSpeed } from '../../lib/speedTest';
import type {
  DeviceProfile,
  NextStepMode,
  QaRunnerState,
  QaSessionSlot,
  SafeClickMode,
  TargetUrlItem,
  TrafficRunnerConfig,
  UserViewQuota,
  WatchQuotaResponse,
} from '../../types';

const COUNTRY_CHIPS = [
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
];

function formatRuntime(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const SessionsPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [requestedSessions, setRequestedSessions] = useState(24);
  const [syncedFromConfig, setSyncedFromConfig] = useState(false);
  const [focusCountries, setFocusCountries] = useState<string[]>(COUNTRY_CHIPS);
  const [selectedUrlId, setSelectedUrlId] = useState<string>('');
  const [dwellMinSec, setDwellMinSec] = useState(10);
  const [dwellMaxSec, setDwellMaxSec] = useState(60);
  const [articleKeyword, setArticleKeyword] = useState<string>('Read More');
  const [inspectNote, setInspectNote] = useState<string | null>(null);
  const [speedTesting, setSpeedTesting] = useState(false);
  const [controlSlot, setControlSlot] = useState<QaSessionSlot | null>(null);
  const { directAdUrl, startDirectAdWatch } = useWatchAd();
  const [tabsPage, setTabsPage] = useState(0);
  const [jumpTabInput, setJumpTabInput] = useState('');
  const autoCalibratedRef = useRef(false);
  const handledControlParamRef = useRef<string | null>(null);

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
    queryKey: ['target-urls', activeSiteId],
    queryFn: () =>
      apiFetch<{
        websiteUrls: TargetUrlItem[];
        directLinkUrls: TargetUrlItem[];
        videoLinkUrls?: TargetUrlItem[];
      }>(`/api/v1/urls?siteId=${encodeURIComponent(activeSiteId)}`),
  });

  const devicesQuery = useQuery({
    queryKey: ['devices-all'],
    queryFn: () => apiFetch<{ devices: DeviceProfile[] }>('/api/v1/devices'),
  });

  const runSpeedDetection = async (applyToConfig = true): Promise<number | null> => {
    setSpeedTesting(true);
    try {
      const res = await measureAndAutoScaleSpeed(applyToConfig);
      if (applyToConfig) {
        setRequestedSessions(res.concurrentTabs);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
        queryClient.invalidateQueries({ queryKey: ['traffic-config'] }),
      ]);
      return res.concurrentTabs;
    } catch {
      return null;
    } finally {
      setSpeedTesting(false);
    }
  };

  useEffect(() => {
    if (!syncedFromConfig && sessionsQuery.data?.config) {
      if (sessionsQuery.data.config.concurrentTabs) {
        setRequestedSessions(sessionsQuery.data.config.concurrentTabs);
      }
      if (sessionsQuery.data.config.focusCountries?.length) {
        setFocusCountries(sessionsQuery.data.config.focusCountries);
      }
      if (sessionsQuery.data.config.selectedUrlId) {
        setSelectedUrlId(sessionsQuery.data.config.selectedUrlId);
      }
      if (sessionsQuery.data.config.buttonText) {
        setArticleKeyword(sessionsQuery.data.config.buttonText);
      }
      if (sessionsQuery.data.config.dwellMinSec) {
        setDwellMinSec(sessionsQuery.data.config.dwellMinSec);
      }
      if (sessionsQuery.data.config.dwellMaxSec) {
        setDwellMaxSec(sessionsQuery.data.config.dwellMaxSec);
      }
      setSyncedFromConfig(true);
      if (
        sessionsQuery.data.config.autoScaleBySpeed !== false &&
        !sessionsQuery.data.config.detectedSpeedMbps &&
        !autoCalibratedRef.current
      ) {
        autoCalibratedRef.current = true;
        void runSpeedDetection(true);
      }
    }
  }, [sessionsQuery.data, syncedFromConfig]);

  useEffect(() => {
    const devParam = searchParams.get('takeControlDevice');
    if (!devParam || handledControlParamRef.current === devParam) return;
    handledControlParamRef.current = devParam;
    void apiFetch<{ slot: QaSessionSlot }>('/api/v1/sessions/take-control', {
      method: 'POST',
      body: JSON.stringify({
        slotIndex: sessionsQuery.data?.runner.activeSlots[0]?.slotIndex ?? 1,
        enabled: true,
        siteId: activeSiteId,
        deviceId: devParam,
      }),
    })
      .then((res) => {
        setControlSlot(res.slot);
        void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('takeControlDevice');
        setSearchParams(nextParams, { replace: true });
      })
      .catch(() => {});
  }, [searchParams, setSearchParams, activeSiteId, queryClient, sessionsQuery.data]);

  const allUrls = [
    ...(urlsQuery.data?.websiteUrls ?? []),
    ...(urlsQuery.data?.directLinkUrls ?? []),
    ...(urlsQuery.data?.videoLinkUrls ?? []),
  ];
  const effectiveSelectedUrlId = selectedUrlId || sessionsQuery.data?.config?.selectedUrlId || allUrls[0]?.id || '';

  const selectUrlMutation = useMutation({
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

  const startMutation = useMutation({
    mutationFn: (tabsCount: number) =>
      apiFetch<{ runner: QaRunnerState; viewQuota?: UserViewQuota }>('/api/v1/sessions/start', {
        method: 'POST',
        body: JSON.stringify({
          siteId: activeSiteId,
          requestedSessions: tabsCount,
          focusCountries,
          preferredUrlId: effectiveSelectedUrlId || undefined,
          clientOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        }),
      }),
    onSuccess: () => {
      setInspectNote(null);
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to launch tabs right now, please try again.';
      setInspectNote(msg);
    },
  });

  const activeQuota = sessionsQuery.data?.viewQuota ?? watchQuotaQuery.data?.quota;
  const remainingViews = activeQuota?.remainingViews ?? 0;

  const handleLaunchTabs = () => {
    if (remainingViews <= 0) {
      return;
    }
    const safeTabs = Math.max(1, Math.min(2000, Number(requestedSessions) || 1));
    startMutation.mutate(safeTabs);
  };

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

  const pauseMutation = useMutation({
    mutationFn: () => apiFetch<{ runner: QaRunnerState }>('/api/v1/sessions/pause', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
  });

  const stopMutation = useMutation({
    mutationFn: () => apiFetch<{ runner: QaRunnerState }>('/api/v1/sessions/stop', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] }),
  });

  const nextStepMutation = useMutation({
    mutationFn: (nextStepMode: NextStepMode) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ nextStepMode }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const safeClickMutation = useMutation({
    mutationFn: (payload: { safeClickMode?: SafeClickMode; buttonText?: string }) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const inspectMutation = useMutation({
    mutationFn: (payload: { url: string; ctaText: string }) =>
      apiFetch<{ url: string; status: number; title: string; ctaFound: boolean }>('/api/v1/sessions/inspect', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setInspectNote(
        `Verified ${res.url} · HTTP ${res.status} · "${res.title}" · CTA Match: ${res.ctaFound ? 'Found' : 'Checked'}`,
      );
    },
  });

  const countriesConfigMutation = useMutation({
    mutationFn: (countries: string[]) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ focusCountries: countries }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const dwellConfigMutation = useMutation({
    mutationFn: (payload: { dwellMinSec: number; dwellMaxSec: number }) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setDwellMinSec(res.config.dwellMinSec);
      setDwellMaxSec(res.config.dwellMaxSec);
      setInspectNote(`Session timer updated to ${res.config.dwellMinSec}s – ${res.config.dwellMaxSec}s across active tabs.`);
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const openTakeControl = async (targetSlot?: QaSessionSlot) => {
    try {
      const res = await apiFetch<{ slot: QaSessionSlot }>('/api/v1/sessions/take-control', {
        method: 'POST',
        body: JSON.stringify({
          slotIndex: targetSlot?.slotIndex ?? runner.activeSlots[0]?.slotIndex ?? 1,
          enabled: true,
          siteId: activeSiteId,
          countryCode: focusCountries[0] ?? 'PK',
        }),
      });
      setControlSlot(res.slot);
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
    } catch (err) {
      setInspectNote(err instanceof Error ? err.message : 'Unable to start Take Control mode');
    }
  };

  const toggleCountry = (code: string) => {
    const next = focusCountries.includes(code)
      ? focusCountries.length > 1
        ? focusCountries.filter((c) => c !== code)
        : focusCountries
      : [...focusCountries, code];
    setFocusCountries(next);
    countriesConfigMutation.mutate(next);
  };

  if (sessionsQuery.isLoading && !sessionsQuery.data) return <LoadingSkeleton rows={6} />;
  if (sessionsQuery.isError && !sessionsQuery.data) {
    return <ErrorState error={sessionsQuery.error} onRetry={() => void sessionsQuery.refetch()} />;
  }

  const runner = sessionsQuery.data!.runner;

  return (
    <div className="space-y-6">
      {sessionsQuery.isError && <InlineRecoverBanner onRetry={() => void sessionsQuery.refetch()} />}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Live Multi-Tab QA Sessions (1–2,000 Active Tabs · Unlimited Loop)</h2>
          <p className="text-xs text-[var(--tn-muted)] mt-1">
            All selected tabs up to 2,000 run actively across live-verified PK, AU &amp; Tier-1 real proxies, 90 rotated Android, iOS, Web &amp; Desktop models across 20 browsers, and live screens until you click Stop.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AdSlotRenderer slotId="slot_5_partner_button" />
          <button
            type="button"
            onClick={() => void openTakeControl()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg border border-[var(--tn-primary)] bg-[var(--tn-primary)]/15 text-[var(--tn-primary)] text-xs font-semibold hover:bg-[var(--tn-primary)]/25"
          >
            <Hand className="w-4 h-4" />
            Take Control Browser
          </button>
          {remainingViews <= 0 ? (
            <a
              href={directAdUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => startDirectAdWatch()}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-semibold"
            >
              <Play className="w-4 h-4" />
              Watch Ad to Launch (+500 Views)
            </a>
          ) : (
            <button
              type="button"
              onClick={() => void handleLaunchTabs()}
              disabled={startMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-semibold"
            >
              <Play className="w-4 h-4" />
              {startMutation.isPending ? 'Launching...' : `Launch ${requestedSessions} Tabs`}
            </button>
          )}
          {runner.status === 'running' && (
            <button
              type="button"
              onClick={() => pauseMutation.mutate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg bg-[var(--tn-warning)] text-[#0B0F17] text-xs font-semibold"
            >
              <Pause className="w-4 h-4" />
              Pause
            </button>
          )}
          <button
            type="button"
            onClick={() => stopMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] rounded-lg border border-[var(--tn-danger)] text-[var(--tn-danger)] text-xs font-semibold"
          >
            <Square className="w-4 h-4" />
            Stop
          </button>
        </div>
      </div>

      {/* Watch Ad to Earn Views Quota Strip (+500 Views · 15s Wait) */}
      <div className="rounded-xl border border-[var(--tn-accent)]/40 bg-[var(--tn-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Tv className="w-5 h-5 text-[var(--tn-accent)] shrink-0 mt-0.5" />
          <div className="text-xs space-y-0.5">
            <div className="font-semibold text-[var(--tn-text)]">
              Available Views: {remainingViews.toLocaleString()} · Ads Watched: {activeQuota?.adsWatchedCount ?? 0} (Total Earned: {(activeQuota?.earnedViewsTotal ?? 0).toLocaleString()})
            </div>
            <div className="text-[var(--tn-muted)]">
              Stay <strong>15s</strong> = <strong>+500 Views</strong> · Stay longer for more: <strong>20s = +600</strong> · <strong>30s = +1,000</strong> · <strong>60s = +2,000 Views</strong> (&lt;15s = 0 Views).
            </div>
          </div>
        </div>
        <a
          href={directAdUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => startDirectAdWatch()}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
        >
          <Tv className="w-4 h-4" />
          Watch Ad (+500 Views)
        </a>
      </div>

      {/* Batch Configuration */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        {/* Strict Selected Link Lock */}
        {allUrls.length > 0 && (
          <div className="rounded-lg border border-[var(--tn-primary)]/40 bg-[var(--tn-surface-2)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <span className="font-semibold text-[var(--tn-text)]">Active Link Across All Tabs:</span>{' '}
              <span className="text-[var(--tn-muted)]">Only this selected link will open across every tab</span>
            </div>
            <select
              value={effectiveSelectedUrlId}
              onChange={(e) => {
                setSelectedUrlId(e.target.value);
                selectUrlMutation.mutate(e.target.value);
              }}
              aria-label="Active target link locked for all tabs"
              className="h-10 w-full sm:w-auto sm:min-w-[260px] max-w-full min-w-0 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs font-mono text-[var(--tn-primary)]"
            >
              {allUrls.map((u) => (
                <option key={u.id} value={u.id}>
                  [{u.type === 'direct_link' ? 'Direct' : u.type === 'video_link' ? 'Video' : 'Web'}] {u.label} — {u.url}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Internet Speed Auto-Scaling Bar */}
        <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              aria-pressed={sessionsQuery.data?.config?.autoScaleBySpeed !== false}
              onClick={() => {
                const next = !(sessionsQuery.data?.config?.autoScaleBySpeed !== false);
                toggleAutoScaleMutation.mutate(next);
                if (next) void runSpeedDetection(true);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-semibold transition-colors ${
                sessionsQuery.data?.config?.autoScaleBySpeed !== false
                  ? 'bg-[var(--tn-success)]/15 border-[var(--tn-success)]/50 text-[var(--tn-success)]'
                  : 'bg-[var(--tn-surface)] border-[var(--tn-border)] text-[var(--tn-muted)]'
              }`}
            >
              <Gauge className="w-3.5 h-3.5" />
              Auto-Scale by Internet Speed: {sessionsQuery.data?.config?.autoScaleBySpeed !== false ? 'ON' : 'OFF'}
            </button>
            <span className="font-mono tabular-nums text-[var(--tn-text)]">
              {sessionsQuery.data?.config?.detectedSpeedMbps
                ? `${sessionsQuery.data.config.detectedSpeedMbps} Mbps · ${sessionsQuery.data.config.detectedLatencyMs ?? 12}ms → Optimal: ${sessionsQuery.data.config.recommendedTabs ?? requestedSessions} tabs · ${sessionsQuery.data.config.recommendedWorkers ?? 4} parallel workers`
                : 'Ready to measure live internet speed'}
            </span>
            {sessionsQuery.data?.config?.speedTierLabel && (
              <span className="text-[var(--tn-accent)] font-medium">{sessionsQuery.data.config.speedTierLabel}</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void runSpeedDetection(true)}
            disabled={speedTesting}
            className="px-3 py-1.5 rounded-md border border-[var(--tn-accent)]/50 bg-[var(--tn-surface)] text-xs font-medium text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/10 disabled:opacity-50"
          >
            {speedTesting ? 'Measuring Speed...' : 'Detect Speed & Scale'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--tn-muted)]">Concurrent Tabs / Batch Scale:</span>
            {sessionsQuery.data?.config?.recommendedTabs && (
              <button
                type="button"
                onClick={() => {
                  const rec = Math.max(1, Math.min(2000, sessionsQuery.data!.config.recommendedTabs!));
                  setRequestedSessions(rec);
                  toggleAutoScaleMutation.mutate(true);
                }}
                className="px-3 py-1.5 min-h-[36px] rounded-md text-xs font-mono border border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)] font-semibold"
              >
                Auto ({sessionsQuery.data.config.recommendedTabs})
              </button>
            )}
            {[12, 24, 50, 100, 500, 1000, 1500, 2000].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setRequestedSessions(n);
                  if (sessionsQuery.data?.config?.autoScaleBySpeed !== false) {
                    toggleAutoScaleMutation.mutate(false);
                  }
                }}
                className={`px-3 py-1.5 min-h-[36px] rounded-md text-xs font-mono border ${
                  requestedSessions === n
                    ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                    : 'bg-[var(--tn-surface-2)] text-[var(--tn-text)] border-[var(--tn-border)]'
                }`}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="custom-batch" className="text-xs text-[var(--tn-muted)]">
              Custom (Max 2,000):
            </label>
            <input
              id="custom-batch"
              type="number"
              min={1}
              max={2000}
              value={requestedSessions}
              onChange={(e) => {
                setRequestedSessions(Math.max(1, Math.min(2000, Number(e.target.value) || 1)));
                if (sessionsQuery.data?.config?.autoScaleBySpeed !== false) {
                  toggleAutoScaleMutation.mutate(false);
                }
              }}
              className="w-24 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[var(--tn-muted)]">
            High-RPM Auto-Location Rotation (Different Location &amp; IP per Device):
          </span>
          <button
            type="button"
            onClick={() => {
              setFocusCountries(COUNTRY_CHIPS);
              countriesConfigMutation.mutate(COUNTRY_CHIPS);
            }}
            className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-semibold border transition-colors ${
              focusCountries.length >= COUNTRY_CHIPS.length - 1
                ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                : 'bg-[var(--tn-surface-2)] text-[var(--tn-accent)] border-[var(--tn-accent)]/50 hover:bg-[var(--tn-accent)]/10'
            }`}
          >
            All High-RPM ({COUNTRY_CHIPS.length})
          </button>
          {COUNTRY_CHIPS.map((code) => {
            const selected = focusCountries.includes(code);
            return (
              <button
                key={code}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleCountry(code)}
                className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-mono border transition-colors ${
                  selected
                    ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                    : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
                }`}
              >
                {code === 'PK' ? 'PK · Pakistan' : code}
              </button>
            );
          })}
        </div>

        {/* Custom Run Duration (Seconds System: 5s–3600s) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--tn-border)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--tn-muted)] mr-1">
              <Clock className="w-3.5 h-3.5 text-[var(--tn-accent)]" />
              Run Duration (Seconds):
            </span>
            {[5, 15, 30, 60, 120, 300, 600].map((sec) => {
              const active = dwellMinSec === sec && dwellMaxSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => {
                    setDwellMinSec(sec);
                    setDwellMaxSec(sec);
                    dwellConfigMutation.mutate({ dwellMinSec: sec, dwellMaxSec: sec });
                  }}
                  className={`px-2.5 py-1 min-h-[32px] rounded-md text-xs font-mono border transition-colors ${
                    active
                      ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)] font-semibold'
                      : 'bg-[var(--tn-surface-2)] text-[var(--tn-text)] border-[var(--tn-border)] hover:border-[var(--tn-primary)]'
                  }`}
                >
                  {sec}s
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const safeMin = Math.max(5, Math.min(3600, Number(dwellMinSec) || 5));
              const safeMax = Math.max(safeMin, Math.min(3600, Number(dwellMaxSec) || safeMin));
              setDwellMinSec(safeMin);
              setDwellMaxSec(safeMax);
              dwellConfigMutation.mutate({ dwellMinSec: safeMin, dwellMaxSec: safeMax });
            }}
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            <label htmlFor="dwell-min-sec" className="text-[var(--tn-muted)]">Min:</label>
            <input
              id="dwell-min-sec"
              type="number"
              min={5}
              max={3600}
              value={dwellMinSec}
              onChange={(e) => setDwellMinSec(Math.max(5, Math.min(3600, Number(e.target.value) || 5)))}
              className="w-20 h-[34px] rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-xs font-mono text-center"
            />
            <label htmlFor="dwell-max-sec" className="text-[var(--tn-muted)]">Max:</label>
            <input
              id="dwell-max-sec"
              type="number"
              min={5}
              max={3600}
              value={dwellMaxSec}
              onChange={(e) => setDwellMaxSec(Math.max(5, Math.min(3600, Number(e.target.value) || 5)))}
              className="w-20 h-[34px] rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-xs font-mono text-center"
            />
            <span className="text-[var(--tn-muted)] font-mono">sec</span>
            <button
              type="submit"
              disabled={dwellConfigMutation.isPending}
              className="h-[34px] px-3 rounded-md bg-[var(--tn-success)] text-[#0B0F17] font-semibold hover:opacity-90"
            >
              Apply Seconds
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--tn-border)]">
          <span className="text-xs font-medium text-[var(--tn-muted)]">Next-Step Behavior on All Devices:</span>
          {(
            [
              { id: 'auto_fill_or_rotate', label: 'Auto-Fill Steps or Rotate' },
              { id: 'fill_only', label: 'Fill Own-Site Steps' },
              { id: 'rotate_immediately', label: 'Instant Rotate' },
            ] as const
          ).map((mode) => {
            const current = sessionsQuery.data?.config.nextStepMode ?? 'auto_fill_or_rotate';
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => nextStepMutation.mutate(mode.id)}
                className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-medium border transition-colors ${
                  current === mode.id
                    ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                    : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)] hover:text-[var(--tn-text)]'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--tn-border)]">
          <span className="text-xs font-medium text-[var(--tn-muted)]">Safe Auto-Click &amp; Photo Zoom (Non-Ad):</span>
          {(
            [
              { id: 'articles_and_images', label: 'Articles + All Pictures 1.25x' },
              { id: 'images_zoom_only', label: 'Click All Pictures + Zoom' },
              { id: 'articles_only', label: 'Articles Only' },
              { id: 'off', label: 'Off' },
            ] as const
          ).map((mode) => {
            const current = sessionsQuery.data?.config.safeClickMode ?? 'articles_and_images';
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => safeClickMutation.mutate({ safeClickMode: mode.id })}
                className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-medium border transition-colors ${
                  current === mode.id
                    ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                    : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)] hover:text-[var(--tn-text)]'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              safeClickMutation.mutate({ buttonText: articleKeyword.trim() || 'Read More' });
            }}
            className="flex items-center gap-1.5 ml-auto"
          >
            <input
              type="text"
              value={articleKeyword}
              onChange={(e) => setArticleKeyword(e.target.value)}
              placeholder="Article title / text to click..."
              aria-label="Written article title or CTA keyword to click"
              className="h-[34px] w-48 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs text-[var(--tn-text)]"
            />
            <button
              type="submit"
              className="h-[34px] px-2.5 rounded-md border border-[var(--tn-accent)]/60 bg-[var(--tn-surface-2)] text-xs font-medium text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/10"
            >
              Set Article Text
            </button>
          </form>
        </div>
      </div>

      {inspectNote && (
        <div className="rounded-lg border border-[var(--tn-accent)]/40 bg-[var(--tn-surface)] px-4 py-2.5 text-xs text-[var(--tn-accent)] font-mono">
          {inspectNote}
        </div>
      )}

      <AdSlotRenderer slotId="slot_4_watch_banner" />

      {/* Multi-Tab Live Browser Viewport Matrix */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--tn-border)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[var(--tn-primary)]" />
            <h3 className="text-sm font-semibold">
              Active Browser Tabs ({runner.activeSlots.length} {sessionsQuery.data?.config?.backgroundMode ? 'Headless' : 'Live Tabs'} · {runner.totalQueued} total queued)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <span className="text-[var(--tn-success)] font-semibold">
              Real Visits: {runner.deliveredHttpHits ?? 0} (Chromium JS: {runner.chromiumDeliveredHits ?? 0} · Browser: {runner.browserDeliveredHits ?? 0})
            </span>
            {(runner.dispatchQueueSize ?? 0) > 0 && (
              <span className="text-[var(--tn-accent)]">
                Dispatch Queue: {runner.dispatchQueueSize} tabs firing
              </span>
            )}
            <span className="text-[var(--tn-accent)]">
              Internet: {runner.internetConnected !== false ? 'Online' : 'Offline'} · {formatRuntime(runner.totalRuntimeSec ?? 0)}
            </span>
            <span className="text-[var(--tn-muted)]">
              Analysis: {runner.analysisStep}/{runner.analysisTotal}
            </span>
            <span className="text-[var(--tn-text)]">Cycles: {runner.completedVisits}</span>
            <button
              type="button"
              onClick={() => downloadPortableRunnerScript(runner.activeSlots[0]?.targetUrl)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--tn-accent)]/50 text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/10"
            >
              <Download className="w-3 h-3" />
              Local Browser Server
            </button>
          </div>
        </div>

        {runner.status === 'running' &&
          runner.activeSlots.length > 0 &&
          runner.activeSlots.every((s) => s.targetUrl.includes('trafficnex.app')) && (
            <div className="mx-5 mt-4 rounded-lg border border-[var(--tn-warning)]/40 bg-[var(--tn-warning)]/10 px-3.5 py-2.5 text-xs text-[var(--tn-text)]">
              <strong className="text-[var(--tn-warning)]">Demo URL Active (`trafficnex.app`):</strong> Add your own real Website, Direct Link, or Video URL in <strong>Website &amp; Direct URLs</strong> so all {runner.activeSlots.length} open tabs deliver real external visits to your link.
            </div>
          )}

        {runner.chromiumAvailable && runner.serverEgressAvailable && runner.status === 'running' && (
          <div className="mx-5 mt-4 rounded-lg border border-[var(--tn-success)]/40 bg-[var(--tn-success)]/10 px-3.5 py-2 text-xs text-[var(--tn-text)]">
            <strong className="text-[var(--tn-success)]">Server Chromium &amp; Multi-Worker Engine Active:</strong> Up to 120 concurrent HTTP workers + real Chromium JS contexts are dispatching visits across all {runner.activeSlots.length} active tabs without skipping slots.
          </div>
        )}

        {runner.serverEgressAvailable === false && runner.status === 'running' && (
          <div className="mx-5 mt-4 rounded-lg border border-[var(--tn-warning)]/40 bg-[var(--tn-warning)]/10 px-3.5 py-2.5 text-xs text-[var(--tn-text)]">
            <strong className="text-[var(--tn-warning)]">Browser Delivery Active:</strong> Direct server outbound is restricted here, so visits are currently sent from your browser&apos;s Live Tabs &amp; HTTP Dispatcher. For sites that block iframe embedding or require Google Analytics JS execution, run the downloadable <strong>Local Browser Server (.mjs)</strong> with Playwright.
          </div>
        )}

        {runner.activeSlots.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Monitor className="w-8 h-8 text-[var(--tn-muted)] mx-auto" />
            <div className="text-sm font-semibold text-[var(--tn-text)]">No Active Browser Windows Running</div>
            <p className="text-xs text-[var(--tn-muted)] max-w-md mx-auto">
              Select 24, 50, 100, or up to 2,000 active sessions above and click Launch Tabs to start live webpage screens &amp; real verified visits until stopped.
            </p>
          </div>
        ) : (
          (() => {
            const pageSize = 48;
            const totalPages = Math.max(1, Math.ceil(runner.activeSlots.length / pageSize));
            const safePage = Math.min(tabsPage, totalPages - 1);
            const pageStart = safePage * pageSize;
            const visibleSlots = runner.activeSlots.slice(pageStart, pageStart + pageSize);

            return (
              <div className="space-y-3 p-4">
                {runner.activeSlots.length > pageSize && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3.5 py-2 text-xs">
                    <div className="font-mono tabular-nums text-[var(--tn-text)]">
                      Showing Live Screens <span className="font-semibold text-[var(--tn-accent)]">{pageStart + 1}–{Math.min(pageStart + pageSize, runner.activeSlots.length)}</span> of <span className="font-semibold text-[var(--tn-success)]">{runner.activeSlots.length}</span> Active Tabs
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
                          const targetTab = Math.max(1, Math.min(runner.activeSlots.length, Number(jumpTabInput) || 1));
                          setTabsPage(Math.floor((targetTab - 1) / pageSize));
                        }}
                        className="flex items-center gap-1"
                      >
                        <input
                          type="number"
                          min={1}
                          max={runner.activeSlots.length}
                          value={jumpTabInput}
                          onChange={(e) => setJumpTabInput(e.target.value)}
                          placeholder={`Tab # (1-${runner.activeSlots.length})`}
                          className="w-28 h-7 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2 text-[11px] font-mono text-[var(--tn-text)]"
                        />
                        <button
                          type="submit"
                          className="h-7 px-2.5 rounded border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/15 text-[10px] font-semibold text-[var(--tn-primary)]"
                        >
                          Jump
                        </button>
                      </form>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {visibleSlots.map((slot, slotIdx) => (
                    <div
                      key={slot.slotIndex}
                      className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] overflow-hidden flex flex-col"
                    >
                      {/* Browser Titlebar */}
                      <div className="px-3 py-2 bg-[var(--tn-surface)] border-b border-[var(--tn-border)] flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <Globe className="w-3.5 h-3.5 text-[var(--tn-primary)] shrink-0" />
                          <span className="font-semibold truncate">
                            Tab #{slot.slotIndex} · {slot.deviceLabel} ({slot.os})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => inspectMutation.mutate({ url: slot.targetUrl, ctaText: slot.ctaText })}
                          title="Run live safe HTTP probe"
                          className="inline-flex items-center gap-1 min-h-[36px] px-1.5 text-[11px] font-mono text-[var(--tn-accent)] hover:underline shrink-0"
                        >
                          <Search className="w-3 h-3" />
                          Probe
                        </button>
                      </div>

                      {/* Live Webpage Viewport Screen + Running Seconds */}
                      <div className="p-3 space-y-2.5 text-xs flex-1 flex flex-col justify-between">
                        <MiniBrowserScreen
                          slot={slot}
                          headlessMode={Boolean(sessionsQuery.data?.config?.backgroundMode)}
                          slotIndexOffset={slotIdx}
                          totalSlots={visibleSlots.length}
                          onTakeControl={(target) => void openTakeControl(target)}
                        />

                        <div className="space-y-1.5">
                          <div className="text-[11px] text-[var(--tn-muted)] flex items-center justify-between">
                            <span>
                              {slot.browser}
                              {slot.viewport ? ` · ${slot.viewport}` : ''}
                            </span>
                            <span className="font-mono truncate max-w-[175px]">{slot.proxyEndpoint}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--tn-surface)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--tn-primary)] transition-all duration-300"
                              style={{ width: `${slot.scrollPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-[var(--tn-muted)]">
                            <span>
                              {slot.manualControl ? 'Manual Take Control' : `CTA: "${slot.ctaText}" · Loop #${slot.cyclesCompleted ?? 1}`}
                            </span>
                            <span className="font-mono tabular-nums font-semibold text-[var(--tn-text)]">
                              {slot.elapsedSec}s / {slot.dwellSec}s
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()
        )}
      </div>

      {controlSlot && (
        <TakeControlModal
          slot={runner.activeSlots.find((s) => s.slotIndex === controlSlot.slotIndex) ?? controlSlot}
          activeSiteId={activeSiteId}
          devices={devicesQuery.data?.devices ?? []}
          onClose={() => setControlSlot(null)}
          onSlotUpdated={(updated) => {
            setControlSlot(updated);
            void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
          }}
        />
      )}

    </div>
  );
};
