import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Hand, Laptop, Link2, Save, Search, Smartphone, Tablet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import type { DeviceProfile, ProxyNode, TrafficRunnerConfig, TrafficRunnerEngines } from '../../types';

interface DevicesResponse {
  totalCount: number;
  filteredCount: number;
  brands: string[];
  osList: string[];
  browsers: string[];
  devices: DeviceProfile[];
}

const PLATFORMS = [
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
  'Bing',
  'DuckDuckGo',
  'Yahoo',
  'Substack',
  'Product Hunt',
  'Hacker News',
  'Tumblr',
  'Flipboard',
  'Mix',
  'Imgur',
  'Mastodon',
  'Threads',
  'Telegram',
  'WhatsApp',
  'Discord',
  'Vimeo',
  'Twitch',
  'DailyMotion',
  'StackOverflow',
  'Dev.to',
  'Hashnode',
  'Pocket',
  'Feedly',
  'Baidu',
];

const AUDIENCE_COUNTRIES = [
  { code: 'AU', name: 'Australia' },
  { code: 'US', name: 'USA' },
  { code: 'GB', name: 'UK' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'ES', name: 'Spain' },
  { code: 'JP', name: 'Japan' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'SG', name: 'Singapore' },
  { code: 'PK', name: 'Pakistan' },
];

const QA_ENGINES: Array<{
  key: keyof TrafficRunnerEngines;
  title: string;
  desc: string;
  tag: string;
}> = [
  { key: 'viewportRefresh', title: 'Viewport Refresh', desc: 'Periodic layout stability check every 20–60s', tag: 'Stability' },
  { key: 'viewability', title: 'Viewability', desc: 'MRC / IAB scroll-in-view telemetry validation', tag: 'Telemetry' },
  { key: 'mediaPlayback', title: 'Media Playback', desc: 'Verifies embedded media & video readiness', tag: 'Media QA' },
  { key: 'overlayHandler', title: 'Overlay Handler', desc: 'Tests clean dismissal of own-site modals', tag: 'UX Flow' },
  { key: 'humanEngagement', title: 'Human Engagement', desc: 'Natural scroll curve & 10–60s dwell pacing', tag: 'Pacing' },
  { key: 'userPersonas', title: '20+ User Personas', desc: 'Rotates realistic reading speed & cursor paths', tag: 'Personas' },
  { key: 'multiPageJourney', title: 'Journey System', desc: 'Multi-page CTA link & navigation checks', tag: 'Navigation' },
];

export const TrafficDevicesPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [category, setCategory] = useState<'ALL' | 'mobile' | 'tablet' | 'desktop'>('ALL');
  const [os, setOs] = useState('ALL');
  const [brand, setBrand] = useState('ALL');
  const [browser, setBrowser] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedProxyId, setSelectedProxyId] = useState<string>('');
  const [previewDeviceId, setPreviewDeviceId] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [pairedResult, setPairedResult] = useState<{
    proxyEndpoint: string;
    country: string;
    city: string;
    userAgent: string;
    viewport: string;
    dpr: number;
    platform: string;
    webglRenderer: string;
  } | null>(null);

  const configQuery = useQuery({
    queryKey: ['traffic-config'],
    queryFn: () => apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config'),
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', category, os, brand, browser, search],
    queryFn: () => {
      const q = new URLSearchParams({ category, os, brand, browser, search });
      return apiFetch<DevicesResponse>(`/api/v1/devices?${q.toString()}`);
    },
  });

  const proxiesQuery = useQuery({
    queryKey: ['proxies-compact'],
    queryFn: () => apiFetch<{ proxies: ProxyNode[] }>('/api/v1/proxies?countryCode=ALL'),
  });

  const updateConfigMutation = useMutation({
    mutationFn: (patch: Omit<Partial<TrafficRunnerConfig>, 'engines'> & { engines?: Partial<TrafficRunnerEngines> }) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => {
      setSavedToast('Traffic, Device & 7 QA Engine settings saved.');
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
      void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
    },
  });

  const pairMutation = useMutation({
    mutationFn: (deviceId: string) =>
      apiFetch<{ launchConfig: NonNullable<typeof pairedResult> }>('/api/v1/devices/pair', {
        method: 'POST',
        body: JSON.stringify({
          proxyId: selectedProxyId || proxiesQuery.data?.proxies[0]?.id,
          deviceId,
          siteId: activeSiteId,
        }),
      }),
    onSuccess: (res) => setPairedResult(res.launchConfig),
  });

  if ((devicesQuery.isLoading && !devicesQuery.data) || (configQuery.isLoading && !configQuery.data)) {
    return <LoadingSkeleton rows={6} />;
  }
  if ((devicesQuery.isError && !devicesQuery.data) || (configQuery.isError && !configQuery.data)) {
    return <ErrorState error={devicesQuery.error ?? configQuery.error} onRetry={() => void devicesQuery.refetch()} />;
  }

  const data = devicesQuery.data!;
  const cfg = configQuery.data!.config;
  const proxies = proxiesQuery.data?.proxies ?? [];
  const previewDevice = data.devices.find((d) => d.id === previewDeviceId) ?? data.devices[0];
  const activeEngineCount = Object.values(cfg.engines ?? {}).filter(Boolean).length;

  const togglePlatform = (name: string) => {
    const next = cfg.selectedPlatforms.includes(name)
      ? cfg.selectedPlatforms.filter((p) => p !== name)
      : [...cfg.selectedPlatforms, name];
    updateConfigMutation.mutate({ selectedPlatforms: next });
  };

  const toggleOsBucket = (bucket: 'Android' | 'iOS' | 'Web' | 'Desktop') => {
    const exists = cfg.selectedOs.includes(bucket);
    if (exists && cfg.selectedOs.length === 1) return;
    const next = exists ? cfg.selectedOs.filter((o) => o !== bucket) : [...cfg.selectedOs, bucket];
    updateConfigMutation.mutate({ selectedOs: next });
  };

  const activeCountries = cfg.focusCountries ?? ['AU', 'US', 'GB', 'CH', 'CA', 'DE', 'FR', 'ES'];
  const toggleAudienceCountry = (code: string) => {
    const exists = activeCountries.includes(code);
    if (exists && activeCountries.length === 1) return;
    const next = exists ? activeCountries.filter((c) => c !== code) : [...activeCountries, code];
    updateConfigMutation.mutate({ focusCountries: next });
  };

  return (
    <div className="space-y-6">
      {/* 1. Traffic Source Mode & Rotation Strategy */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Traffic Source &amp; Device Emulation</h2>
            <p className="text-xs text-[var(--tn-muted)] mt-0.5">
              Choose traffic channel, single or rotated devices, operating systems, and engagement depth.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[var(--tn-muted)]">Mode:</span>
            {(['single', 'rotation'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateConfigMutation.mutate({ deviceRotation: m })}
                className={`px-3 py-1.5 min-h-[36px] rounded-md border capitalize ${
                  cfg.deviceRotation === m
                    ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                    : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)]'
                }`}
              >
                {m === 'single' ? 'Single Device' : 'Rotation (Mix)'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(['Mixed', 'Social', 'Organic', 'Direct'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => updateConfigMutation.mutate({ sourceMode: mode })}
              className={`p-3 rounded-lg border text-left transition-colors ${
                cfg.sourceMode === mode
                  ? 'border-[var(--tn-primary)] bg-[var(--tn-primary)]/15 text-[var(--tn-text)]'
                  : 'border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-muted)]'
              }`}
            >
              <div className="text-xs font-semibold">{mode}</div>
              <div className="text-[11px] opacity-80 mt-0.5">
                {mode === 'Mixed'
                  ? 'All channels balanced'
                  : mode === 'Social'
                  ? 'Social media referrers'
                  : mode === 'Organic'
                  ? 'Search engine queries'
                  : 'Direct URL entry'}
              </div>
            </button>
          ))}
        </div>

        {/* Platform Category Toggles (Android / iOS / Web / Desktop — All Models) */}
        <div className="space-y-2 pt-2 border-t border-[var(--tn-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--tn-muted)] font-medium">
              Active Device &amp; Web Platforms ({cfg.selectedOs.length}/4 active across all {data.totalCount} models)
            </span>
            <button
              type="button"
              onClick={() => updateConfigMutation.mutate({ selectedOs: ['Android', 'iOS', 'Web', 'Desktop'], deviceRotation: 'rotation' })}
              className="px-2.5 py-1 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[11px] font-medium hover:border-[var(--tn-primary)]"
            >
              Enable All (Android + iOS + Web + Desktop)
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['Android', 'iOS', 'Web', 'Desktop'] as const).map((bucket) => {
              const active = cfg.selectedOs.includes(bucket);
              return (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => toggleOsBucket(bucket)}
                  className={`h-10 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                      : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)]'
                  }`}
                >
                  {bucket} {active ? '· All Models' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Next-Step Prompt Handling or Immediate Safe Rotation */}
        <div className="space-y-2 pt-2 border-t border-[var(--tn-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--tn-muted)] font-medium">
              Next-Step Page Prompts &amp; Model Rotation Behavior (Across All Devices &amp; Browsers)
            </span>
            <span className="text-[11px] font-mono text-[var(--tn-accent)]">
              Never stalls on popups or gates
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: 'auto_fill_or_rotate',
                  title: 'Auto-Fill Steps or Rotate',
                  desc: 'Fills own-site QA forms/consent prompts & presses CTA, or rotates instantly on blockers.',
                },
                {
                  id: 'fill_only',
                  title: 'Fill QA Steps & Complete Dwell',
                  desc: 'Handles consent modals, fills inputs & completes full 10–60s dwell before rotating.',
                },
                {
                  id: 'rotate_immediately',
                  title: 'Instant Rotate on Next Step',
                  desc: 'Rotates right away to next phone/PC model, browser, proxy & URL when any step appears.',
                },
              ] as const
            ).map((opt) => {
              const active = (cfg.nextStepMode ?? 'auto_fill_or_rotate') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateConfigMutation.mutate({ nextStepMode: opt.id })}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    active
                      ? 'border-[var(--tn-accent)] bg-[var(--tn-accent)]/15 text-[var(--tn-text)]'
                      : 'border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-muted)]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--tn-text)]">{opt.title}</div>
                  <div className="text-[11px] opacity-85 mt-0.5 leading-snug">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Safe Auto-Click & Image Watch / Zoom (First-Party Articles & Photos Only) */}
        <div className="space-y-2 pt-2 border-t border-[var(--tn-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--tn-muted)] font-medium">
              Safe Auto-Click &amp; Photo Zoom (First-Party Articles &amp; Images Only)
            </span>
            <span className="text-[11px] font-mono text-[var(--tn-success)]">
              Hard-excludes ads, external links &amp; verification prompts
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {(
              [
                {
                  id: 'articles_and_images',
                  title: 'Articles + Click All Pictures (1.25x)',
                  desc: 'Selects & clicks every non-ad page picture sequentially with 1.25x zoom, plus safe first-party articles.',
                },
                {
                  id: 'images_zoom_only',
                  title: 'Click All Page Pictures + Zoom',
                  desc: 'Selects each visible non-ad picture on the website, clicks all pictures one by one, and zooms 1.25x.',
                },
                {
                  id: 'articles_only',
                  title: 'First-Party Articles Only',
                  desc: 'Clicks same-origin article links only while ignoring all ad containers & external URLs.',
                },
                {
                  id: 'off',
                  title: 'Safe Click Off',
                  desc: 'Performs scroll & dwell telemetry only with no link or image interactions.',
                },
              ] as const
            ).map((opt) => {
              const active = (cfg.safeClickMode ?? 'articles_and_images') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateConfigMutation.mutate({ safeClickMode: opt.id })}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    active
                      ? 'border-[var(--tn-success)] bg-[var(--tn-success)]/15 text-[var(--tn-text)]'
                      : 'border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-muted)]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--tn-text)]">{opt.title}</div>
                  <div className="text-[11px] opacity-85 mt-0.5 leading-snug">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Country Audience Selector (Green Selected / SkyBlue Unselected) */}
        <div className="space-y-2 pt-2 border-t border-[var(--tn-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--tn-muted)] font-medium">
              Target Country Audience ({activeCountries.length}/{AUDIENCE_COUNTRIES.length} active)
            </span>
            <button
              type="button"
              onClick={() => updateConfigMutation.mutate({ focusCountries: AUDIENCE_COUNTRIES.map((c) => c.code) })}
              className="px-2.5 py-1 rounded border border-[var(--tn-skyblue-border)] bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] text-[11px] font-medium hover:brightness-105"
            >
              Select All Countries
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {AUDIENCE_COUNTRIES.map((c) => {
              const selected = activeCountries.includes(c.code);
              return (
                <button
                  key={c.code}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleAudienceCountry(c.code)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-md text-xs font-mono border transition-colors ${
                    selected
                      ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                      : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
                  }`}
                >
                  {c.code} · {c.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Device Preview Strip */}
        {previewDevice && (
          <div className="rounded-lg border border-[var(--tn-primary)]/40 bg-[var(--tn-surface-2)] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="text-[11px] text-[var(--tn-muted)]">Active Device Preview</div>
              <div className="text-sm font-semibold text-[var(--tn-text)]">
                {previewDevice.brand} {previewDevice.model}
              </div>
              <div className="font-mono text-[11px] text-[var(--tn-muted)]">
                Screen {previewDevice.viewport} ({previewDevice.dpr}x) · {previewDevice.os} {previewDevice.osVersion} ·{' '}
                {previewDevice.browser} {previewDevice.browserVersion}
              </div>
            </div>
            <div className="font-mono text-[11px] text-[var(--tn-accent)]">
              Tier-1 Ready · {previewDevice.recommendedCountries.join(', ')}
            </div>
          </div>
        )}
      </div>

      {/* 2. Referrer Platforms Matrix */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold">
            Referrer Platforms ({cfg.selectedPlatforms.length}/{PLATFORMS.length} selected)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => updateConfigMutation.mutate({ selectedPlatforms: [...PLATFORMS] })}
              className="px-3 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={() => updateConfigMutation.mutate({ selectedPlatforms: [] })}
              className="px-3 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium"
            >
              Deselect All
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PLATFORMS.map((plat) => {
            const active = cfg.selectedPlatforms.includes(plat);
            return (
              <button
                key={plat}
                type="button"
                onClick={() => togglePlatform(plat)}
                className={`px-2.5 py-1.5 rounded-md text-xs border transition-colors ${
                  active
                    ? 'bg-[var(--tn-accent)]/20 border-[var(--tn-accent)] text-[var(--tn-text)] font-medium'
                    : 'bg-[var(--tn-surface-2)] border-[var(--tn-border)] text-[var(--tn-muted)]'
                }`}
              >
                {plat}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 7 QA Telemetry & Simulation Engines */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">
              QA Telemetry &amp; Behavior Engines ({activeEngineCount}/7 Active)
            </h3>
            <p className="text-xs text-[var(--tn-muted)] mt-0.5">
              Enable engines to verify scroll pacing, viewability, media readiness, and multi-page user journeys.
            </p>
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[var(--tn-muted)] mr-1">Engagement Level:</span>
            {(['LOW', 'MEDIUM', 'HIGH'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => updateConfigMutation.mutate({ engagementDepth: lvl })}
                className={`px-3 py-1.5 rounded-md font-mono border ${
                  cfg.engagementDepth === lvl
                    ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                    : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)]'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {QA_ENGINES.map((eng) => {
            const enabled = cfg.engines?.[eng.key] ?? true;
            return (
              <button
                key={eng.key}
                type="button"
                onClick={() =>
                  updateConfigMutation.mutate({
                    engines: { [eng.key]: !enabled },
                  })
                }
                className={`p-3.5 rounded-lg border text-left transition-colors flex flex-col justify-between gap-2 ${
                  enabled
                    ? 'border-[var(--tn-success)]/60 bg-[var(--tn-success)]/10'
                    : 'border-[var(--tn-border)] bg-[var(--tn-surface-2)] opacity-75'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--tn-text)]">{eng.title}</span>
                  <span
                    className={`text-[11px] font-mono ${
                      enabled ? 'text-[var(--tn-success)]' : 'text-[var(--tn-muted)]'
                    }`}
                  >
                    {enabled ? 'ON' : 'OFF'}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--tn-muted)] leading-snug">{eng.desc}</div>
                <div className="text-[10px] font-mono text-[var(--tn-accent)]">{eng.tag}</div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--tn-border)]">
          {savedToast ? (
            <span className="text-xs text-[var(--tn-success)] inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" />
              {savedToast}
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => updateConfigMutation.mutate({ engagementDepth: cfg.engagementDepth })}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold"
          >
            <Save className="w-3.5 h-3.5" />
            Save All Settings
          </button>
        </div>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />

      {/* 4. Multi-Device & Browser Matrix (76 Real Profiles) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-[var(--tn-text)]">
            All Companies, Phones, PCs &amp; Browsers ({data.totalCount} Profiles)
          </h3>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">
            Apple iOS, Samsung, Google Pixel, Xiaomi, OnePlus, OPPO, Vivo, Huawei, Dell, HP, Lenovo, ASUS, Acer, MSI, Surface, Razer
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="pair-proxy-select" className="text-xs text-[var(--tn-muted)] whitespace-nowrap">
            Target Proxy:
          </label>
          <select
            id="pair-proxy-select"
            value={selectedProxyId || proxies[0]?.id || ''}
            onChange={(e) => setSelectedProxyId(e.target.value)}
            className="h-10 max-w-[260px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs"
          >
            {proxies.slice(0, 80).map((p) => (
              <option key={p.id} value={p.id}>
                {p.countryCode} · {p.city} ({p.protocol} {p.host})
              </option>
            ))}
          </select>
        </div>
      </div>

      {pairedResult && (
        <div className="rounded-xl border border-[var(--tn-accent)]/50 bg-[var(--tn-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--tn-accent)]">Active Proxy + Device Session Profile Ready</h3>
              <p className="text-xs text-[var(--tn-muted)] mt-0.5">
                {pairedResult.country} ({pairedResult.city}) · {pairedResult.platform} · Viewport {pairedResult.viewport}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(JSON.stringify(pairedResult, null, 2))}
              className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[var(--tn-accent)] text-[#0B0F17] text-xs font-semibold"
            >
              Copy Config JSON
            </button>
          </div>
          <pre className="mt-3 p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[11px] font-mono overflow-x-auto">
            {JSON.stringify(pairedResult, null, 2)}
          </pre>
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--tn-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            placeholder="Search phone, PC, GPU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-11 pl-9 pr-3 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-sm"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All Types (Mobile, Tablet, PC)</option>
          <option value="mobile">Mobile Phones</option>
          <option value="tablet">Tablets &amp; iPads</option>
          <option value="desktop">PCs &amp; Laptops</option>
        </select>
        <select
          value={os}
          onChange={(e) => setOs(e.target.value)}
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All OS</option>
          {data.osList.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All Companies ({data.brands.length})</option>
          {data.brands.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select
          value={browser}
          onChange={(e) => setBrowser(e.target.value)}
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All Browsers ({data.browsers.length})</option>
          {data.browsers.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </div>

      {/* Devices Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {data.devices.map((dev) => {
          const Icon = dev.category === 'mobile' ? Smartphone : dev.category === 'tablet' ? Tablet : Laptop;
          return (
            <div
              key={dev.id}
              onClick={() => setPreviewDeviceId(dev.id)}
              className={`rounded-xl border bg-[var(--tn-surface)] p-4 flex flex-col justify-between gap-3 cursor-pointer transition-colors ${
                previewDevice?.id === dev.id ? 'border-[var(--tn-primary)]' : 'border-[var(--tn-border)]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-[var(--tn-text)]">
                      {dev.brand} {dev.model}
                    </h4>
                    <p className="text-xs text-[var(--tn-muted)] mt-0.5">
                      {dev.os} {dev.osVersion} · {dev.browser} {dev.browserVersion}
                    </p>
                  </div>
                  <Icon className="w-4 h-4 text-[var(--tn-primary)] shrink-0 mt-0.5" />
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-[var(--tn-muted)]">
                  <div>Viewport: {dev.viewport}</div>
                  <div>DPR: {dev.dpr}x</div>
                  <div>RAM: {dev.memoryGb} GB</div>
                </div>
                <div className="mt-2 p-2 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-[11px] font-mono text-[var(--tn-muted)] line-clamp-2">
                  {dev.userAgent}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/sessions?takeControlDevice=${encodeURIComponent(dev.id)}`);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-semibold hover:opacity-90 whitespace-nowrap"
                  title={`Open interactive browser at ${dev.viewport} (${dev.brand} ${dev.model})`}
                >
                  <Hand className="w-3.5 h-3.5" />
                  Take Control
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    pairMutation.mutate(dev.id);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium hover:opacity-90 whitespace-nowrap"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Pair Proxy
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard.writeText(dev.userAgent);
                    setCopiedId(dev.id);
                    setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium whitespace-nowrap"
                >
                  {copiedId === dev.id ? <Check className="w-3.5 h-3.5 text-[var(--tn-success)]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === dev.id ? 'Copied' : 'UA'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
