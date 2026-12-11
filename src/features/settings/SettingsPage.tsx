import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Globe, LogOut, Megaphone, Moon, Plus, Save, Sliders, Sun, Tv, UserCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { useWatchAd } from '../../components/ads/WatchAdModal';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useTheme } from '../../lib/theme';
import type { AdPlacementSlot, SiteRecord, TrafficRunnerConfig, UserViewQuota } from '../../types';

const OWNER_EMAIL = 'imranaliking1126@gmail.com';

export const SettingsPage: React.FC<{
  sites: SiteRecord[];
  activeSite: SiteRecord | undefined;
  onSelectSite: (id: string) => void;
}> = ({ sites, activeSite, onSelectSite }) => {
  const { user, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const queryClient = useQueryClient();
  const { directAdUrl, startDirectAdWatch } = useWatchAd();

  const isOwner = Boolean(user && user.role === 'owner' && user.email?.toLowerCase() === OWNER_EMAIL);

  const [siteName, setSiteName] = useState('');
  const [siteDomain, setSiteDomain] = useState('');
  const [siteError, setSiteError] = useState<string | null>(null);
  const [runnerSavedMsg, setRunnerSavedMsg] = useState<string | null>(null);
  const [adsFeedback, setAdsFeedback] = useState<string | null>(null);
  const [adsError, setAdsError] = useState<string | null>(null);
  const [quickDirectUrl, setQuickDirectUrl] = useState('');

  const configQuery = useQuery({
    queryKey: ['traffic-config'],
    queryFn: () => apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config'),
  });

  const quotaQuery = useQuery({
    queryKey: ['watch-quota'],
    queryFn: () => apiFetch<{ quota: UserViewQuota }>('/api/v1/ads/watch-quota'),
    refetchInterval: 10_000,
  });

  const publicAdsQuery = useQuery({
    queryKey: ['public-ad-placements'],
    queryFn: () => apiFetch<{ placements: AdPlacementSlot[] }>('/api/v1/ads/placements'),
  });

  const ownerAdsQuery = useQuery({
    queryKey: ['owner-ads-placements'],
    queryFn: () => apiFetch<{ ownerEmail: string; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/placements'),
    enabled: isOwner,
  });

  const [runnerForm, setRunnerForm] = useState<Partial<TrafficRunnerConfig>>({
    concurrentTabs: 24,
    rpmPreset: 'maximum_rpm',
    backgroundMode: false,
    dwellMinSec: 10,
    dwellMaxSec: 60,
    buttonText: 'Continue',
    skipWebsiteToDirect: false,
  });

  useEffect(() => {
    if (configQuery.data?.config) {
      setRunnerForm(configQuery.data.config);
    }
  }, [configQuery.data]);

  const updateConfigMutation = useMutation({
    mutationFn: (payload: Partial<TrafficRunnerConfig>) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setRunnerSavedMsg('QA runner configuration updated.');
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
  });

  const enableAllAdsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ enabledCount: number; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/enable-all', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setAdsError(null);
      setAdsFeedback(`All ${res.enabledCount} ad slots enabled and live.`);
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => setAdsError(err instanceof Error ? err.message : 'Unable to enable ads'),
  });

  const toggleSingleSlotMutation = useMutation({
    mutationFn: (slot: AdPlacementSlot) =>
      apiFetch<{ placement: AdPlacementSlot }>(`/api/v1/owner/ads/placements/${encodeURIComponent(slot.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: !slot.enabled,
          adUrl: slot.adUrl ?? '',
          scriptHtml: slot.scriptHtml ?? '',
          buttonLabel: slot.buttonLabel ?? '',
        }),
      }),
    onSuccess: () => {
      setAdsError(null);
      setAdsFeedback('Ad slot status updated.');
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => setAdsError(err instanceof Error ? err.message : 'Unable to update slot'),
  });

  const applyQuickUrlMutation = useMutation({
    mutationFn: (adUrl: string) =>
      apiFetch<{ updatedCount: number; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/bulk-url', {
        method: 'PUT',
        body: JSON.stringify({ adUrl }),
      }),
    onSuccess: (res) => {
      setAdsError(null);
      setAdsFeedback(`Applied Direct Link across all ${res.updatedCount} active slots.`);
      setQuickDirectUrl('');
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => setAdsError(err instanceof Error ? err.message : 'Unable to apply direct link'),
  });

  const createSiteMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ site: SiteRecord }>('/api/v1/sites', {
        method: 'POST',
        body: JSON.stringify({ name: siteName.trim(), domain: siteDomain.trim(), honorDntGpc: true }),
      }),
    onSuccess: (res) => {
      setSiteError(null);
      setSiteName('');
      setSiteDomain('');
      void queryClient.invalidateQueries({ queryKey: ['sites'] });
      onSelectSite(res.site.id);
    },
    onError: (err) => setSiteError(err instanceof Error ? err.message : 'Unable to add site'),
  });

  const verifyMutation = useMutation({
    mutationFn: (siteId: string) =>
      apiFetch<{ verified: boolean; detail: string }>(`/api/v1/sites/${encodeURIComponent(siteId)}/verify`, {
        method: 'POST',
        body: JSON.stringify({ method: 'demo_confirm' }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sites'] });
    },
  });

  const quota = quotaQuery.data?.quota;
  const activeAdsCount = publicAdsQuery.data?.placements.length ?? 0;
  const ownerSlots = ownerAdsQuery.data?.placements ?? [];

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Appearance & Account */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
          <h2 className="text-sm font-semibold">Workspace Appearance</h2>
          <p className="text-xs text-[var(--tn-muted)]">
            Dark-first interface with WCAG AA light mode toggle and 100% free access across every tool.
          </p>
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            Current Theme: {theme === 'dark' ? 'Dark Mode' : 'Light Mode'} (Switch)
          </button>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[var(--tn-primary)]" />
            <h2 className="text-sm font-semibold">Verified Account Session</h2>
          </div>
          <div className="text-xs text-[var(--tn-muted)] space-y-1">
            <div>
              Signed in as <span className="font-medium text-[var(--tn-text)]">{user?.email}</span>
            </div>
            <div>
              Provider: <span className="font-mono text-[var(--tn-accent)]">{user?.authProvider ?? 'google'}</span> · Role{' '}
              <span className="font-mono text-[var(--tn-text)]">{user?.role}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => signOut()}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium hover:text-[var(--tn-danger)]"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out / Switch Account
          </button>
        </div>
      </div>

      {/* Sponsored Ads & Watch-Reward Settings */}
      <div className="rounded-xl border border-[var(--tn-accent)]/40 bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[var(--tn-accent)]" />
            <h2 className="text-sm font-semibold">Sponsored Ads &amp; Watch-Reward Settings</h2>
          </div>
          <span className="px-2.5 py-1 rounded-md border border-[var(--tn-success)]/40 bg-[var(--tn-success)]/15 text-[var(--tn-success)] text-[11px] font-mono font-semibold">
            {activeAdsCount} Active Ad Slots Live
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3">
            <div className="text-[var(--tn-muted)]">Scaled Watch Rewards</div>
            <div className="text-base font-bold font-mono text-[var(--tn-success)] mt-0.5">+500 Views / 15s</div>
            <div className="text-[11px] text-[var(--tn-muted)] mt-0.5">20s = +600 · 30s = +1,000 · 60s = +2,000 Views</div>
          </div>
          <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3">
            <div className="text-[var(--tn-muted)]">Early Return Rule (&lt; 15s)</div>
            <div className="text-base font-bold font-mono text-[var(--tn-warning)] mt-0.5">0 Views</div>
            <div className="text-[11px] text-[var(--tn-muted)] mt-0.5">Stay at least 15s (longer stay earns more!)</div>
          </div>
          <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3">
            <div className="text-[var(--tn-muted)]">Your Current Balance</div>
            <div className="text-base font-bold font-mono text-[var(--tn-text)] mt-0.5">
              {(quota?.remainingViews ?? 0).toLocaleString()} Views
            </div>
            <div className="text-[11px] text-[var(--tn-muted)] mt-0.5">
              Ads watched: {quota?.adsWatchedCount ?? 0}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <a
            href={directAdUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => startDirectAdWatch()}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-bold hover:opacity-90"
          >
            <Tv className="w-4 h-4" />
            Watch Ad (+500/15s · +1k/30s · +2k/1m)
          </a>
          {isOwner && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={enableAllAdsMutation.isPending}
                onClick={() => enableAllAdsMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)] text-xs font-semibold hover:bg-[var(--tn-success)]/25 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {enableAllAdsMutation.isPending ? 'Enabling...' : 'Enable All 10 Ad Slots'}
              </button>
              <Link
                to="/owner-control"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-semibold hover:border-[var(--tn-primary)]"
              >
                Open Full Owner Ad Manager
              </Link>
            </div>
          )}
        </div>

        <AdSlotRenderer slotId="slot_4_watch_banner" />

        {isOwner && (
          <div className="pt-3 border-t border-[var(--tn-border)] space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={quickDirectUrl}
                onChange={(e) => setQuickDirectUrl(e.target.value)}
                placeholder="Quick Direct Ad URL for all 10 slots (https://...)"
                className="flex-1 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
              />
              <button
                type="button"
                disabled={!quickDirectUrl.trim() || applyQuickUrlMutation.isPending}
                onClick={() => applyQuickUrlMutation.mutate(quickDirectUrl.trim())}
                className="px-3.5 h-9 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold disabled:opacity-50"
              >
                {applyQuickUrlMutation.isPending ? 'Applying...' : 'Apply to All Slots'}
              </button>
            </div>

            {adsFeedback && <div className="text-xs text-[var(--tn-success)]">{adsFeedback}</div>}
            {adsError && <div className="text-xs text-[var(--tn-danger)]">{adsError}</div>}

            {ownerSlots.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {ownerSlots.map((slot) => (
                  <div
                    key={slot.id}
                    className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--tn-text)] truncate">{slot.name}</div>
                      <div className="text-[10px] font-mono text-[var(--tn-muted)] truncate">
                        {slot.adUrl || 'Script-only slot'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={toggleSingleSlotMutation.isPending}
                      onClick={() => toggleSingleSlotMutation.mutate(slot)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border shrink-0 ${
                        slot.enabled
                          ? 'bg-[var(--tn-success)]/15 border-[var(--tn-success)]/50 text-[var(--tn-success)]'
                          : 'bg-[var(--tn-surface)] border-[var(--tn-border)] text-[var(--tn-muted)]'
                      }`}
                    >
                      {slot.enabled ? 'Active' : 'Disabled'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* QA Runner & Execution Settings */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          updateConfigMutation.mutate({
            concurrentTabs: Number(runnerForm.concurrentTabs ?? 24),
            rpmPreset: runnerForm.rpmPreset ?? 'maximum_rpm',
            backgroundMode: Boolean(runnerForm.backgroundMode),
            dwellMinSec: Number(runnerForm.dwellMinSec ?? 10),
            dwellMaxSec: Number(runnerForm.dwellMaxSec ?? 60),
            buttonText: runnerForm.buttonText ?? 'Read More',
            skipWebsiteToDirect: Boolean(runnerForm.skipWebsiteToDirect),
            directLinkOverrideUrl: runnerForm.directLinkOverrideUrl ?? '',
          });
        }}
        className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[var(--tn-accent)]" />
            <h2 className="text-sm font-semibold">QA Runner &amp; Scale Settings (1–2,000 Active Tabs)</h2>
          </div>
          <span className="text-xs text-[var(--tn-muted)]">Free tier · No usage charges</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--tn-text)]">Concurrent Active Tabs (1–2,000)</label>
            <input
              type="number"
              min={1}
              max={2000}
              value={runnerForm.concurrentTabs ?? 24}
              onChange={(e) => setRunnerForm((f) => ({ ...f, concurrentTabs: Number(e.target.value) }))}
              className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--tn-text)]">RPM Country Preset</label>
            <select
              value={runnerForm.rpmPreset ?? 'maximum_rpm'}
              onChange={(e) => setRunnerForm((f) => ({ ...f, rpmPreset: e.target.value as TrafficRunnerConfig['rpmPreset'] }))}
              className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            >
              <option value="maximum_rpm">Maximum Tier-1 RPM (AU, US, CH, GB)</option>
              <option value="balanced">Balanced Multi-Region (AU, CA, DE, FR, ES)</option>
              <option value="high_volume">High Volume Global Mix</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--tn-text)]">Button Text on Your Page</label>
            <input
              type="text"
              value={runnerForm.buttonText ?? 'Read More'}
              onChange={(e) => setRunnerForm((f) => ({ ...f, buttonText: e.target.value }))}
              className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--tn-text)]">Min Dwell Window (5–3600s)</label>
            <input
              type="number"
              min={5}
              max={3600}
              value={runnerForm.dwellMinSec ?? 10}
              onChange={(e) => setRunnerForm((f) => ({ ...f, dwellMinSec: Number(e.target.value) }))}
              className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[var(--tn-text)]">Max Dwell Window (5–3600s)</label>
            <input
              type="number"
              min={5}
              max={3600}
              value={runnerForm.dwellMaxSec ?? 60}
              onChange={(e) => setRunnerForm((f) => ({ ...f, dwellMaxSec: Number(e.target.value) }))}
              className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono tabular-nums"
            />
          </div>

          <div className="flex flex-col justify-end gap-2 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(runnerForm.backgroundMode)}
                onChange={(e) => setRunnerForm((f) => ({ ...f, backgroundMode: e.target.checked }))}
              />
              <span>Headless Mode (Hide live webpage tabs — saves RAM)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(runnerForm.skipWebsiteToDirect)}
                onChange={(e) => setRunnerForm((f) => ({ ...f, skipWebsiteToDirect: e.target.checked }))}
              />
              <span>Skip website — send directly to Direct URL</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[var(--tn-text)]">
            Fallback Direct Landing URL (optional override)
          </label>
          <input
            type="url"
            placeholder="https://yoursite.com/direct-landing"
            value={runnerForm.directLinkOverrideUrl ?? ''}
            onChange={(e) => setRunnerForm((f) => ({ ...f, directLinkOverrideUrl: e.target.value }))}
            className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--tn-border)]">
          {runnerSavedMsg ? <span className="text-xs text-[var(--tn-success)]">{runnerSavedMsg}</span> : <span />}
          <button
            type="submit"
            disabled={updateConfigMutation.isPending}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            Save Runner Defaults
          </button>
        </div>
      </form>

      {/* Registered Sites */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold">Sites &amp; Ownership Verification</h2>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">
            Register domains for cookieless collection, CORS origin enforcement, and DNS / .well-known verification.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            createSiteMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <input
            type="text"
            required
            placeholder="Site name (e.g. Storefront AU)"
            value={siteName}
            onChange={(e) => setSiteName(e.target.value)}
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Domain (e.g. example.com)"
            value={siteDomain}
            onChange={(e) => setSiteDomain(e.target.value)}
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={createSiteMutation.isPending}
            className="h-11 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add Site
          </button>
        </form>
        {siteError && <p className="text-xs text-[var(--tn-danger)]">{siteError}</p>}

        <div className="divide-y divide-[var(--tn-border)] border-t border-[var(--tn-border)]">
          {sites.map((s) => (
            <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-medium text-[var(--tn-text)] flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-[var(--tn-primary)]" />
                  {s.name} ({s.domain})
                  {activeSite?.id === s.id && <span className="text-[var(--tn-accent)]">· Active</span>}
                </div>
                <div className="font-mono text-[var(--tn-muted)] mt-0.5">
                  Site Key: {s.siteKey} · Token: {s.verifyToken}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {s.verified ? (
                  <span className="inline-flex items-center gap-1 text-[var(--tn-success)] font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    Verified
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => verifyMutation.mutate(s.id)}
                    className="px-3 py-1.5 rounded-md bg-[var(--tn-accent)] text-[#0B0F17] font-semibold"
                  >
                    Verify Domain
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
