import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Link2, Plus, QrCode } from 'lucide-react';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import type { CampaignRecord, MonitorRecord, ShortLinkRecord } from '../../types';

export const CampaignsPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const queryClient = useQueryClient();
  const [slug, setSlug] = useState('');
  const [destUrl, setDestUrl] = useState('https://trafficnex.app/pricing');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [inspectUrl, setInspectUrl] = useState('https://example.com');

  const campaignsQuery = useQuery({
    queryKey: ['campaigns', activeSiteId],
    queryFn: () =>
      apiFetch<{ campaigns: CampaignRecord[]; links: ShortLinkRecord[] }>(
        `/api/v1/campaigns?siteId=${encodeURIComponent(activeSiteId)}`,
      ),
  });

  const monitorsQuery = useQuery({
    queryKey: ['monitors', activeSiteId],
    queryFn: () =>
      apiFetch<{ monitors: MonitorRecord[] }>(`/api/v1/monitors?siteId=${encodeURIComponent(activeSiteId)}`),
  });

  const createLinkMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ link: ShortLinkRecord }>('/api/v1/links', {
        method: 'POST',
        body: JSON.stringify({
          siteId: activeSiteId,
          slug: slug.trim().toLowerCase(),
          destinations: [{ label: 'Primary', url: destUrl.trim(), weight: 100 }],
        }),
      }),
    onSuccess: () => {
      setLinkError(null);
      setSlug('');
      void queryClient.invalidateQueries({ queryKey: ['campaigns', activeSiteId] });
    },
    onError: (err) => setLinkError(err instanceof Error ? err.message : 'Unable to create short link'),
  });

  const inspectMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ status: number; pinnedIp: string; latencyMs: number; byteLength: number }>(
        '/api/v1/diagnostics/inspect',
        {
          method: 'POST',
          body: JSON.stringify({ url: inspectUrl }),
        },
      ),
  });

  const loadQr = async (linkId: string) => {
    const svg = await apiFetch<string>(`/api/v1/links/${encodeURIComponent(linkId)}/qr`);
    setQrSvg(svg);
  };

  if ((campaignsQuery.isLoading && !campaignsQuery.data) || (monitorsQuery.isLoading && !monitorsQuery.data)) {
    return <LoadingSkeleton rows={5} />;
  }
  if (campaignsQuery.isError && !campaignsQuery.data) {
    return <ErrorState error={campaignsQuery.error} onRetry={() => void campaignsQuery.refetch()} />;
  }

  const { campaigns, links } = campaignsQuery.data!;
  const monitors = monitorsQuery.data?.monitors ?? [];

  return (
    <div className="space-y-6">
      {/* Short Links & Rotator */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold">Short Links &amp; Weighted Rotator</h2>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">
            Sticky per-visitor hash routing · Blocks ad-network redirect domains automatically · Server-generated QR SVG
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            createLinkMutation.mutate();
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <input
            type="text"
            required
            placeholder="slug (lowercase, e.g. promo-uk)"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <input
            type="url"
            required
            placeholder="https://trafficnex.app/landing"
            value={destUrl}
            onChange={(e) => setDestUrl(e.target.value)}
            className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={createLinkMutation.isPending}
            className="h-11 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Create Short Link
          </button>
        </form>
        {linkError && <p className="text-xs text-[var(--tn-danger)]">{linkError}</p>}

        <div className="divide-y divide-[var(--tn-border)] border-t border-[var(--tn-border)]">
          {links.map((lnk) => (
            <div key={lnk.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-mono font-semibold text-[var(--tn-text)] flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[var(--tn-primary)]" />
                  /r/{lnk.slug}
                </div>
                <div className="text-[var(--tn-muted)] mt-0.5">
                  {lnk.destinations.map((d) => `${d.label} (${d.weight}%)`).join(' · ')}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono tabular-nums text-[var(--tn-muted)]">
                  {lnk.validClicks}/{lnk.clicks} valid clicks
                </span>
                <button
                  type="button"
                  onClick={() => void loadQr(lnk.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)]"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  QR SVG
                </button>
              </div>
            </div>
          ))}
        </div>

        {qrSvg && (
          <div className="pt-3 border-t border-[var(--tn-border)] flex items-center gap-4">
            <div
              className="p-2 bg-white rounded-lg border border-[var(--tn-border)] w-28 h-28 flex items-center justify-center"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <div className="text-xs text-[var(--tn-muted)]">
              <div className="font-semibold text-[var(--tn-text)]">Server-Generated SVG QR Code</div>
              <p className="mt-1">Scan to test sticky weighted routing via /r/:slug.</p>
            </div>
          </div>
        )}
      </div>

      {/* Campaigns + Diagnostics / Uptime */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
          <h3 className="text-sm font-semibold">Active Campaigns</h3>
          <div className="mt-3 divide-y divide-[var(--tn-border)]">
            {campaigns.map((c) => (
              <div key={c.id} className="py-3 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-[var(--tn-text)]">{c.name}</div>
                  <div className="font-mono text-[var(--tn-muted)] mt-0.5">
                    utm_source={c.utmSource} · utm_medium={c.utmMedium} · utm_campaign={c.utmCampaign}
                  </div>
                </div>
                <span className="font-mono tabular-nums font-medium">${c.costUsd}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Uptime Monitors &amp; SafeFetch Diagnostics</h3>
            <p className="text-xs text-[var(--tn-muted)] mt-0.5">
              DNS-pinned outbound inspection blocking private &amp; cloud metadata endpoints
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="url"
              value={inspectUrl}
              onChange={(e) => setInspectUrl(e.target.value)}
              className="flex-1 h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => inspectMutation.mutate()}
              disabled={inspectMutation.isPending}
              className="px-4 h-10 rounded-lg bg-[var(--tn-accent)] text-[#0B0F17] text-xs font-semibold whitespace-nowrap"
            >
              {inspectMutation.isPending ? 'Checking...' : 'Safe Inspect'}
            </button>
          </div>
          {inspectMutation.isError && (
            <p className="text-xs text-[var(--tn-danger)]">
              {inspectMutation.error instanceof Error ? inspectMutation.error.message : 'Inspection blocked'}
            </p>
          )}
          {inspectMutation.data && (
            <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-xs font-mono">
              HTTP {inspectMutation.data.status} · Pinned IP {inspectMutation.data.pinnedIp} ·{' '}
              {inspectMutation.data.latencyMs}ms · {inspectMutation.data.byteLength} bytes
            </div>
          )}

          <div className="divide-y divide-[var(--tn-border)] border-t border-[var(--tn-border)]">
            {monitors.map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-[var(--tn-success)]" />
                  <span className="font-medium">{m.name}</span>
                </div>
                <span className="font-mono tabular-nums text-[var(--tn-muted)]">
                  {m.uptimePct}% · {m.latencyMs}ms
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />
    </div>
  );
};
