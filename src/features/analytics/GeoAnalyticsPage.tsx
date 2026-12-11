import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Download, Globe } from 'lucide-react';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import type { AnalyticsOverview } from '../../types';

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export const GeoAnalyticsPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const query = useQuery({
    queryKey: ['analytics-geo', activeSiteId],
    queryFn: () => apiFetch<AnalyticsOverview>(`/api/v1/analytics/overview?siteId=${encodeURIComponent(activeSiteId)}&filter=all`),
  });

  if (query.isLoading && !query.data) return <LoadingSkeleton rows={6} />;
  if (query.isError && !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;

  const data = query.data!;
  const au = data.geoScorecard.find((g) => g.country === 'AU') ?? { country: 'AU', valid: 0, suspicious: 0, total: 0 };
  const us = data.geoScorecard.find((g) => g.country === 'US') ?? { country: 'US', valid: 0, suspicious: 0, total: 0 };
  const uk = data.geoScorecard.find((g) => g.country === 'GB') ?? { country: 'GB', valid: 0, suspicious: 0, total: 0 };

  const handleExportCsv = () => {
    const rows: string[] = ['Country,Valid,Flagged,Total,SuspiciousPct'];
    for (const g of data.geoScorecard) {
      const share = g.total > 0 ? ((g.suspicious / g.total) * 100).toFixed(1) : '0.0';
      rows.push([csvEscape(g.country), g.valid, g.suspicious, g.total, share].join(','));
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trafficnex-geo-${activeSiteId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Geo Quality &amp; High-RPM Country Analytics</h2>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">
            Australia (AU), US, and UK quality breakdown with referrer-spam monitoring
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-medium hover:bg-[var(--tn-surface-2)] whitespace-nowrap"
        >
          <Download className="w-4 h-4 text-[var(--tn-accent)]" />
          Export Geo CSV
        </button>
      </div>

      {data.totals.riskAlertTriggered && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--tn-warning)]/50 bg-[var(--tn-warning)]/10 p-4 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-[var(--tn-warning)] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-[var(--tn-text)]">
              Risk Source Share Exceeds 2% Threshold ({data.totals.riskSharePct}%)
            </h3>
            <p className="text-xs text-[var(--tn-muted)] mt-1">
              Traffic exchange or referrer-spam domains were detected in incoming referrer headers. Review top pages and block flagged referrers before routing monetization placements.
            </p>
          </div>
        </div>
      )}

      {/* AU vs US vs UK Scorecard */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[var(--tn-accent)]">Australia (AU Standard)</span>
            <span className="text-xs font-mono text-[var(--tn-muted)] tabular-nums">{au.total} total events</span>
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums mt-2">{au.valid}</div>
          <div className="text-xs text-[var(--tn-muted)] mt-1 tabular-nums">
            Valid visits · {au.suspicious} flagged events
          </div>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[var(--tn-us)]">United States (US)</span>
            <span className="text-xs font-mono text-[var(--tn-muted)] tabular-nums">{us.total} total events</span>
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums mt-2">{us.valid}</div>
          <div className="text-xs text-[var(--tn-muted)] mt-1 tabular-nums">
            Valid visits · {us.suspicious} flagged events
          </div>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[var(--tn-uk)]">United Kingdom (UK)</span>
            <span className="text-xs font-mono text-[var(--tn-muted)] tabular-nums">{uk.total} total events</span>
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums mt-2">{uk.valid}</div>
          <div className="text-xs text-[var(--tn-muted)] mt-1 tabular-nums">
            Valid visits · {uk.suspicious} flagged events
          </div>
        </div>
      </div>

      {/* Country Breakdown & Top Pages */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--tn-border)] flex items-center gap-2">
            <Globe className="w-4 h-4 text-[var(--tn-primary)]" />
            <h3 className="text-sm font-semibold">Country Quality Breakdown</h3>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-b border-[var(--tn-border)]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Country</th>
                <th className="py-2.5 px-4 font-medium text-right">Valid</th>
                <th className="py-2.5 px-4 font-medium text-right">Flagged</th>
                <th className="py-2.5 px-4 font-medium text-right">Suspicious %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tn-border)]">
              {data.geoScorecard.map((row) => {
                const share = row.total > 0 ? ((row.suspicious / row.total) * 100).toFixed(1) : '0.0';
                return (
                  <tr key={row.country}>
                    <td className="py-2.5 px-4 font-mono font-medium">{row.country}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{row.valid}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[var(--tn-warning)]">{row.suspicious}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{share}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--tn-border)]">
            <h3 className="text-sm font-semibold">Top Landing Pages</h3>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-b border-[var(--tn-border)]">
              <tr>
                <th className="py-2.5 px-4 font-medium">Path</th>
                <th className="py-2.5 px-4 font-medium text-right">Views</th>
                <th className="py-2.5 px-4 font-medium text-right">Valid</th>
                <th className="py-2.5 px-4 font-medium text-right">Flagged</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tn-border)]">
              {data.topPages.map((p) => (
                <tr key={p.path}>
                  <td className="py-2.5 px-4 font-mono">{p.path}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{p.views}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right">{p.valid}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[var(--tn-warning)]">{p.suspicious}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />

      <p className="text-xs text-[var(--tn-muted)]">
        IP Geolocation by DB-IP (CC BY 4.0) · Privacy-preserving daily-salted hashing active.
      </p>
    </div>
  );
};
