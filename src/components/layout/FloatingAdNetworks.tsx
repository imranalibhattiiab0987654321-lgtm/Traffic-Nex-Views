import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calculator, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { AdNetworkCompany, AdNetworksResponse, RpmCountryCode } from '../../types';

const COUNTRIES: Array<{ code: RpmCountryCode; label: string }> = [
  { code: 'AU', label: 'AU · Australia' },
  { code: 'US', label: 'US · United States' },
  { code: 'GB', label: 'GB · UK' },
  { code: 'CH', label: 'CH · Switzerland' },
  { code: 'CA', label: 'CA · Canada' },
  { code: 'DE', label: 'DE · Germany' },
  { code: 'FR', label: 'FR · France' },
  { code: 'ES', label: 'ES · Spain' },
  { code: 'JP', label: 'JP · Japan' },
];

const CATEGORIES: Array<{ id: 'all' | AdNetworkCompany['category']; label: string }> = [
  { id: 'all', label: 'All (16)' },
  { id: 'Display & Header Bidding', label: 'Display & Bidding' },
  { id: 'Direct Link & SmartLink', label: 'Direct Link & Pop' },
  { id: 'Native & Discovery', label: 'Native' },
];

/** Distinct geometric trigger logo placed above AI Assistant on the right side */
const AdNetworksTriggerLogo: React.FC = () => (
  <svg viewBox="0 0 28 28" className="w-5 h-5 shrink-0" aria-hidden="true">
    <rect x="2" y="2" width="24" height="24" rx="6" fill="currentColor" fillOpacity="0.14" />
    <path d="M7 19V14" stroke="#2DD4BF" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M12.5 19V10" stroke="#22C55E" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M18 19V7.5" stroke="#F59E0B" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="21" cy="7.5" r="2.2" fill="#2DD4BF" />
  </svg>
);

/** Distinct inline SVG emblem per publisher ad-network company (zero external image URLs) */
const CompanyBrandMark: React.FC<{ company: AdNetworkCompany }> = ({ company }) => {
  return (
    <svg
      viewBox="0 0 40 40"
      className="w-9 h-9 shrink-0 rounded-lg"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" fill={company.brandColor} fillOpacity="0.18" />
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="9"
        fill="none"
        stroke={company.brandColor}
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      {company.category === 'Display & Header Bidding' && (
        <path
          d="M9 28L16 19L22 23L31 11"
          fill="none"
          stroke={company.accentColor}
          strokeWidth="2"
          strokeOpacity="0.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {company.category === 'Direct Link & SmartLink' && (
        <circle
          cx="30"
          cy="10"
          r="5"
          fill="none"
          stroke={company.accentColor}
          strokeWidth="1.6"
          strokeOpacity="0.45"
        />
      )}
      {company.category === 'Native & Discovery' && (
        <path
          d="M8 10H18M8 30H26"
          stroke={company.accentColor}
          strokeWidth="1.6"
          strokeOpacity="0.45"
          strokeLinecap="round"
        />
      )}
      <text
        x="20"
        y="24"
        textAnchor="middle"
        fill={company.brandColor}
        fontSize="13"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {company.shortMark}
      </text>
    </svg>
  );
};

interface FloatingAdNetworksProps {
  open: boolean;
  onToggle: (nextOpen: boolean) => void;
}

export const FloatingAdNetworks: React.FC<FloatingAdNetworksProps> = ({ open, onToggle }) => {
  const [country, setCountry] = useState<RpmCountryCode>('AU');
  const [category, setCategory] = useState<'all' | AdNetworkCompany['category']>('all');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'companies' | 'calculator'>('companies');
  const [expandedId, setExpandedId] = useState<string | null>('google-adsense');
  const [calcCompanyId, setCalcCompanyId] = useState<string>('google-adsense');
  const [dailyPageviews, setDailyPageviews] = useState<string>('10000');

  const networksQuery = useQuery({
    queryKey: ['ad-networks', country, category, search],
    queryFn: () => {
      const params = new URLSearchParams({ country, category, search });
      return apiFetch<AdNetworksResponse>(`/api/v1/analytics/ad-networks?${params.toString()}`);
    },
    enabled: open,
  });

  const companies = networksQuery.data?.companies ?? [];

  const calcCompany = useMemo(
    () => companies.find((c) => c.id === calcCompanyId) ?? companies[0] ?? null,
    [companies, calcCompanyId],
  );

  const viewsNum = Math.max(0, Number(dailyPageviews) || 0);
  const calcRpm = calcCompany?.countryRpmUsd[country] ?? { min: 14.5, max: 28.5 };
  const dailyMinUsd = (viewsNum / 1000) * calcRpm.min;
  const dailyMaxUsd = (viewsNum / 1000) * calcRpm.max;
  const dailyMidUsd = (dailyMinUsd + dailyMaxUsd) / 2;

  return (
    <>
      {open ? (
        <div
          role="dialog"
          aria-label="Publisher Ad Networks and RPM Directory"
          className="w-[93vw] sm:w-[460px] h-[560px] max-h-[76vh] rounded-2xl border border-[var(--tn-border)] bg-[var(--tn-surface)] shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <AdNetworksTriggerLogo />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--tn-text)] truncate">
                  Ad Networks &amp; Companies RPM
                </div>
                <div className="text-[11px] text-[var(--tn-muted)] truncate">
                  {networksQuery.data?.totalCount ?? 16} Monetization Companies · {country} Benchmarks
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onToggle(false)}
              aria-label="Close ad networks RPM directory"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-text)] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Mode Tabs + Country Switcher */}
          <div className="px-3.5 py-2.5 border-b border-[var(--tn-border)] bg-[var(--tn-surface)] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-0.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)]">
                <button
                  type="button"
                  onClick={() => setViewMode('companies')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    viewMode === 'companies'
                      ? 'bg-[var(--tn-accent)] text-[#0B0F17] font-semibold'
                      : 'text-[var(--tn-muted)] hover:text-[var(--tn-text)]'
                  }`}
                >
                  Companies &amp; RPM
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('calculator')}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    viewMode === 'calculator'
                      ? 'bg-[var(--tn-accent)] text-[#0B0F17] font-semibold'
                      : 'text-[var(--tn-muted)] hover:text-[var(--tn-text)]'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5" />
                  RPM Estimator
                </button>
              </div>

              <select
                aria-label="Select benchmark country"
                value={country}
                onChange={(e) => setCountry(e.target.value as RpmCountryCode)}
                className="h-8 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2 text-xs font-mono text-[var(--tn-text)]"
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {COUNTRIES.map((c) => {
                const selected = country === c.code;
                return (
                  <button
                    key={c.code}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCountry(c.code)}
                    className={`px-2 py-1 rounded text-[10px] font-mono border whitespace-nowrap shrink-0 transition-colors ${
                      selected
                        ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                        : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
                    }`}
                  >
                    {c.code}
                  </button>
                );
              })}
            </div>

            {viewMode === 'companies' && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--tn-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search AdSense, Adsterra, Monetag, Mediavine..."
                    className="w-full h-8 pl-8 pr-3 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs focus:outline-none focus:ring-2 focus:ring-[var(--tn-accent)]"
                  />
                </div>
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                        category === cat.id
                          ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                          : 'bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-[var(--tn-border)] hover:text-[var(--tn-text)]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Main Body */}
          {viewMode === 'companies' ? (
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--tn-border)]">
              {networksQuery.isLoading ? (
                <div className="p-4 text-xs text-[var(--tn-muted)]">Loading ad network RPM directory...</div>
              ) : networksQuery.isError ? (
                <div className="p-4 text-xs text-[var(--tn-danger)]">Unable to load ad networks directory.</div>
              ) : companies.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--tn-muted)]">
                  No matching ad network companies found.
                </div>
              ) : (
                companies.map((company) => {
                  const rpm = company.countryRpmUsd[country];
                  const isExpanded = expandedId === company.id;
                  return (
                    <div key={company.id} className="bg-[var(--tn-surface)]">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : company.id)}
                        className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[var(--tn-surface-2)]/60 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <CompanyBrandMark company={company} />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--tn-text)] truncate">
                              {company.name}
                            </div>
                            <div className="text-[11px] text-[var(--tn-muted)] truncate">
                              {company.formats.slice(0, 3).join(' · ')}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--tn-muted)] mt-0.5">
                              Min ${company.minPayoutUsd} · {company.payoutSchedule}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0 flex items-center gap-2">
                          <div>
                            <div className="text-xs font-bold font-mono tabular-nums text-[var(--tn-success)]">
                              ${rpm.min.toFixed(2)}–${rpm.max.toFixed(2)}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-[var(--tn-muted)]">
                              {country} RPM · Avg ${company.globalAvgRpmUsd.toFixed(2)}
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-[var(--tn-muted)]" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--tn-muted)]" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-3.5 pb-3.5 pt-1 bg-[var(--tn-surface-2)]/50 border-t border-[var(--tn-border)]/70 space-y-2.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--tn-muted)]">
                            <span>Traffic Req: <strong className="text-[var(--tn-text)]">{company.minTraffic}</strong></span>
                            <span className="font-mono">{company.websiteDomain}</span>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums">
                            {(['AU', 'US', 'GB', 'CH', 'CA', 'DE'] as const).map((cc) => {
                              const r = company.countryRpmUsd[cc];
                              return (
                                <div
                                  key={cc}
                                  className={`px-2 py-1 rounded border text-[10px] flex items-center justify-between ${
                                    cc === country
                                      ? 'border-[var(--tn-accent)] bg-[var(--tn-accent)]/10 text-[var(--tn-text)]'
                                      : 'border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-muted)]'
                                  }`}
                                >
                                  <span>{cc}</span>
                                  <span className="text-[var(--tn-success)]">${r.min.toFixed(0)}–{r.max.toFixed(0)}</span>
                                </div>
                              );
                            })}
                          </div>

                          <p className="text-[var(--tn-muted)] leading-snug">{company.qaPolicyNote}</p>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] text-[var(--tn-muted)]">{company.category}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setCalcCompanyId(company.id);
                                setViewMode('calculator');
                              }}
                              className="px-2.5 py-1 rounded-md bg-[var(--tn-accent)] text-[#0B0F17] text-[11px] font-semibold whitespace-nowrap"
                            >
                              Estimate {country} Revenue →
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="calc-company" className="text-xs font-medium text-[var(--tn-text)]">
                  Ad Network / Company
                </label>
                <select
                  id="calc-company"
                  value={calcCompany?.id ?? calcCompanyId}
                  onChange={(e) => setCalcCompanyId(e.target.value)}
                  className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (${c.countryRpmUsd[country].min.toFixed(2)}–${c.countryRpmUsd[country].max.toFixed(2)} {country} RPM)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="calc-views" className="text-xs font-medium text-[var(--tn-text)]">
                  Daily Pageviews / Impressions
                </label>
                <input
                  id="calc-views"
                  type="number"
                  min={0}
                  max={100000000}
                  value={dailyPageviews}
                  onChange={(e) => setDailyPageviews(e.target.value)}
                  className="w-full h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {['1000', '5000', '10000', '50000', '100000'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDailyPageviews(preset)}
                      className={`px-2.5 py-1 rounded border text-[11px] font-mono ${
                        dailyPageviews === preset
                          ? 'bg-[var(--tn-primary)] text-white border-[var(--tn-primary)]'
                          : 'bg-[var(--tn-surface-2)] border-[var(--tn-border)] text-[var(--tn-muted)]'
                      }`}
                    >
                      {Number(preset).toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--tn-muted)]">{country} Reference RPM</span>
                  <span className="font-mono tabular-nums font-semibold text-[var(--tn-accent)]">
                    ${calcRpm.min.toFixed(2)} – ${calcRpm.max.toFixed(2)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--tn-border)]">
                  <div>
                    <div className="text-[11px] text-[var(--tn-muted)]">Est. Daily Revenue</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[var(--tn-success)] mt-0.5">
                      ${dailyMidUsd.toFixed(2)}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[var(--tn-muted)]">
                      ${dailyMinUsd.toFixed(0)}–${dailyMaxUsd.toFixed(0)} range
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--tn-muted)]">Est. Monthly (30d)</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[var(--tn-text)] mt-0.5">
                      ${(dailyMidUsd * 30).toFixed(0)}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[var(--tn-muted)]">
                      ${(dailyMinUsd * 30).toFixed(0)}–${(dailyMaxUsd * 30).toFixed(0)} range
                    </div>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[var(--tn-muted)] leading-relaxed">
                Formula: <span className="font-mono">(Pageviews / 1,000) × RPM</span>. Figures represent industry reference benchmarks across verified Tier-1 human engagement traffic.
              </p>
            </div>
          )}

          {/* Footer Reference Disclaimer */}
          <div className="px-3.5 py-2 border-t border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[10px] text-[var(--tn-muted)] flex items-center justify-between gap-2">
            <span>Estimated industry RPM benchmarks (reference)</span>
            <span className="font-mono tabular-nums">{companies.length} shown</span>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onToggle(true)}
          aria-label="Open Ad Networks and RPM Companies"
          className="inline-flex items-center gap-2.5 px-3.5 h-11 rounded-xl border border-[var(--tn-accent)]/70 bg-[var(--tn-surface)] text-[var(--tn-text)] text-xs font-semibold shadow-lg hover:border-[var(--tn-accent)] hover:bg-[var(--tn-surface-2)] transition-colors whitespace-nowrap"
        >
          <AdNetworksTriggerLogo />
          <span>Ad Networks · RPM</span>
        </button>
      )}
    </>
  );
};
