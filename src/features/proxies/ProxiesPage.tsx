import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Check, Copy, Download, Layers, Plus, RefreshCw, Search, Server, Shield, ShieldCheck } from 'lucide-react';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, InlineRecoverBanner, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import type { ProxyNode, TrafficRunnerConfig } from '../../types';

interface ProxiesResponse {
  totalCount: number;
  filteredCount: number;
  liveVerifiedCount?: number;
  harvestStats?: {
    candidatesDetected: number;
    candidatesChecked: number;
    targetLiveCount: number;
    liveVerifiedCount: number;
    inProgress: boolean;
  };
  countries: Array<{ countryCode: string; country: string; count: number; online: number }>;
  proxies: ProxyNode[];
}

const COUNTRY_MAP: Record<string, string> = {
  US: 'United States',
  GB: 'United Kingdom',
  FR: 'France',
  DE: 'Germany',
  AU: 'Australia',
  CA: 'Canada',
  CH: 'Switzerland',
  NL: 'Netherlands',
  NO: 'Norway',
  SE: 'Sweden',
  DK: 'Denmark',
  FI: 'Finland',
  IE: 'Ireland',
  AT: 'Austria',
  BE: 'Belgium',
  NZ: 'New Zealand',
  LU: 'Luxembourg',
  IT: 'Italy',
  ES: 'Spain',
  JP: 'Japan',
  SG: 'Singapore',
  AE: 'United Arab Emirates',
  PK: 'Pakistan',
};

export const ProxiesPage: React.FC = () => {
  const [countryCode, setCountryCode] = useState('ALL');
  const [protocol, setProtocol] = useState<'ALL' | 'HTTPS' | 'SOCKS5' | 'HTTP'>('ALL');
  const [anonymity, setAnonymity] = useState<'ALL' | 'Elite' | 'Anonymous'>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [panelMode, setPanelMode] = useState<'none' | 'single' | 'bulk'>('none');

  const [formState, setFormState] = useState({
    country: 'Australia',
    countryCode: 'AU',
    city: 'Sydney',
    host: '',
    port: '8443',
    protocol: 'HTTPS',
    isp: 'Custom Verified Fiber',
    username: '',
    password: '',
  });
  const [bulkText, setBulkText] = useState('');
  const [bulkCountry, setBulkCountry] = useState('AU');
  const [bulkProtocol, setBulkProtocol] = useState<'HTTPS' | 'SOCKS5' | 'HTTP'>('HTTPS');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const queryClient = useQueryClient();

  const proxiesQuery = useQuery({
    queryKey: ['proxies', countryCode, protocol, anonymity, search],
    queryFn: () => {
      const params = new URLSearchParams({
        countryCode,
        protocol,
        anonymity,
        search,
      });
      return apiFetch<ProxiesResponse>(`/api/v1/proxies?${params.toString()}`);
    },
    refetchInterval: (query) => (query.state.data?.harvestStats?.inProgress ? 4000 : false),
  });

  const configQuery = useQuery({
    queryKey: ['traffic-config'],
    queryFn: () => apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config'),
  });

  const toggleProxySystemMutation = useMutation({
    mutationFn: (proxyEnabled: boolean) =>
      apiFetch<{ config: TrafficRunnerConfig }>('/api/v1/traffic/config', {
        method: 'PUT',
        body: JSON.stringify({ proxyEnabled }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['traffic-config'] });
    },
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        refreshedCount: number;
        verifiedAdded?: number;
        totalLiveVerified?: number;
        refreshedAt: string;
      }>('/api/v1/proxies/refresh', { method: 'POST' }),
    onSuccess: (res) => {
      setStatusMessage(
        `Live-verified ${res.totalLiveVerified ?? 0} real country proxies (+${res.verifiedAdded ?? 0} new) across ${res.refreshedCount} total nodes at ${new Date(res.refreshedAt).toLocaleTimeString()}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['proxies'] });
    },
  });

  const probeMutation = useMutation({
    mutationFn: (proxyId: string) =>
      apiFetch<{ proxy: ProxyNode }>(`/api/v1/proxies/${encodeURIComponent(proxyId)}/probe`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['proxies'] });
    },
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ proxy: ProxyNode }>('/api/v1/proxies', {
        method: 'POST',
        body: JSON.stringify({
          country: formState.country,
          countryCode: formState.countryCode,
          city: formState.city,
          host: formState.host,
          port: Number(formState.port),
          protocol: formState.protocol,
          isp: formState.isp,
          username: formState.username.trim() || undefined,
          password: formState.password.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      setFormError(null);
      setStatusMessage('Custom safe proxy registered and encrypted.');
      setPanelMode('none');
      setFormState((s) => ({ ...s, host: '', username: '', password: '' }));
      void queryClient.invalidateQueries({ queryKey: ['proxies'] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to add proxy');
    },
  });

  const bulkMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ added: number; rejectedCount: number; totalCount: number }>('/api/v1/proxies/bulk', {
        method: 'POST',
        body: JSON.stringify({
          rawList: bulkText,
          defaultCountryCode: bulkCountry,
          defaultProtocol: bulkProtocol,
        }),
      }),
    onSuccess: (res) => {
      setFormError(null);
      setStatusMessage(
        `Bulk import finished: ${res.added} added, ${res.rejectedCount} unsafe/invalid skipped. Total pool: ${res.totalCount}.`,
      );
      setBulkText('');
      setPanelMode('none');
      void queryClient.invalidateQueries({ queryKey: ['proxies'] });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Bulk import failed');
    },
  });

  const handleExportTxt = (proxies: ProxyNode[]) => {
    const lines = proxies.map(
      (p) => `${p.protocol.toLowerCase()}://${p.host}:${p.port} # ${p.countryCode} ${p.city} (${p.rpmBenchmark ?? p.anonymity})`,
    );
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trafficnex-proxies-${countryCode.toLowerCase()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (proxiesQuery.isLoading && !proxiesQuery.data) return <LoadingSkeleton rows={8} />;
  if (proxiesQuery.isError && !proxiesQuery.data) return <ErrorState error={proxiesQuery.error} onRetry={() => void proxiesQuery.refetch()} />;

  const data = proxiesQuery.data!;
  const proxyEnabled = configQuery.data?.config.proxyEnabled ?? true;
  const pageSize = 100;
  const totalPages = Math.max(1, Math.ceil(data.proxies.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedProxies = data.proxies.slice((safePage - 1) * pageSize, safePage * pageSize);
  const quickCountries = data.countries.slice(0, 12);

  return (
    <div className="space-y-5">
      {proxiesQuery.isError && <InlineRecoverBanner onRetry={() => void proxiesQuery.refetch()} />}
      {/* Header & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--tn-text)]">
            Live-Verified Active Real Proxies ({data.totalCount.toLocaleString()} Online)
          </h2>
          <p className="text-xs text-[var(--tn-muted)] mt-1">
            {(data.liveVerifiedCount ?? 0).toLocaleString()} Real Outbound Gateways Verified Live
            {data.harvestStats && data.harvestStats.candidatesDetected > 0
              ? ` · ${data.harvestStats.candidatesDetected.toLocaleString()} Detected in Live Feeds${
                  data.harvestStats.inProgress ? ' (Verifying real live nodes...)' : ''
                }`
              : ''}{' '}
            · PK, AU, US, CH, UK, CA, DE, FR, ES + Global · Zero Fake IPs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => toggleProxySystemMutation.mutate(!proxyEnabled)}
            disabled={toggleProxySystemMutation.isPending}
            className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border text-xs font-medium whitespace-nowrap ${
              proxyEnabled
                ? 'border-[var(--tn-success)]/50 bg-[var(--tn-success)]/10 text-[var(--tn-success)]'
                : 'border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-muted)]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Proxy System: {proxyEnabled ? 'Enabled' : 'Disabled'}
          </button>

          <button
            type="button"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-medium hover:bg-[var(--tn-surface-2)] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
            Auto-Refresh Free Proxies
          </button>

          <button
            type="button"
            onClick={() => handleExportTxt(data.proxies)}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-medium hover:bg-[var(--tn-surface-2)] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export ({data.filteredCount})
          </button>

          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setPanelMode((m) => (m === 'bulk' ? 'none' : 'bulk'));
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/10 text-[var(--tn-primary)] text-xs font-semibold hover:opacity-90 whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5" />
            Bulk Import Unlimited
          </button>

          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setPanelMode((m) => (m === 'single' ? 'none' : 'single'));
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium hover:opacity-90 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Safe Proxy
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-[var(--tn-success)]/40 bg-[var(--tn-success)]/10 px-4 py-2.5 text-xs text-[var(--tn-success)]">
          {statusMessage}
        </div>
      )}

      {/* Bulk Import Panel */}
      {panelMode === 'bulk' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            bulkMutation.mutate();
          }}
          className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Unlimited Bulk Proxy Import</h3>
              <p className="text-xs text-[var(--tn-muted)]">
                Paste up to 2,000 lines per batch: <span className="font-mono">host:port</span>,{' '}
                <span className="font-mono">protocol://host:port</span>, or{' '}
                <span className="font-mono">host:port:username:password</span>. Private/SSRF IPs are blocked automatically.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={bulkCountry}
                onChange={(e) => setBulkCountry(e.target.value)}
                aria-label="Default country for bulk import"
                className="h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs"
              >
                {Object.entries(COUNTRY_MAP).map(([code, name]) => (
                  <option key={code} value={code}>
                    {code} · {name}
                  </option>
                ))}
              </select>
              <select
                value={bulkProtocol}
                onChange={(e) => setBulkProtocol(e.target.value as typeof bulkProtocol)}
                aria-label="Default protocol for bulk import"
                className="h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs"
              >
                <option value="HTTPS">HTTPS</option>
                <option value="SOCKS5">SOCKS5</option>
                <option value="HTTP">HTTP</option>
              </select>
            </div>
          </div>

          <textarea
            rows={5}
            required
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={`https://103.88.41.12:8443\n203.44.91.18:8080:proxyuser:proxypass\nsocks5://198.51.100.44:1080`}
            className="w-full rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[var(--tn-primary)]"
          />

          <div className="flex items-center justify-between gap-3">
            {formError ? <p className="text-xs text-[var(--tn-danger)]">{formError}</p> : <span />}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPanelMode('none')}
                className="px-3.5 py-2 rounded-lg border border-[var(--tn-border)] text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bulkMutation.isPending || !bulkText.trim()}
                className="px-4 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold disabled:opacity-50"
              >
                {bulkMutation.isPending ? 'Validating & Importing...' : 'Import Validated Pool'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Add Single Custom Proxy Panel */}
      {panelMode === 'single' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addMutation.mutate();
          }}
          className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Register External Proxy Endpoint (SSRF-Protected)</h3>
            <span className="text-xs text-[var(--tn-muted)]">Credentials encrypted at rest via AES-256-GCM</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <select
              value={formState.countryCode}
              onChange={(e) => {
                const code = e.target.value;
                setFormState((s) => ({ ...s, countryCode: code, country: COUNTRY_MAP[code] ?? code }));
              }}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            >
              {Object.entries(COUNTRY_MAP).map(([code, name]) => (
                <option key={code} value={code}>
                  {name} ({code})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="City (e.g. Sydney)"
              value={formState.city}
              onChange={(e) => setFormState((s) => ({ ...s, city: e.target.value }))}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Public Host / IP"
              value={formState.host}
              onChange={(e) => setFormState((s) => ({ ...s, host: e.target.value }))}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                min={1}
                max={65535}
                placeholder="Port"
                value={formState.port}
                onChange={(e) => setFormState((s) => ({ ...s, port: e.target.value }))}
                className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
              />
              <select
                value={formState.protocol}
                onChange={(e) => setFormState((s) => ({ ...s, protocol: e.target.value }))}
                className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
              >
                <option value="HTTPS">HTTPS</option>
                <option value="SOCKS5">SOCKS5</option>
                <option value="HTTP">HTTP</option>
              </select>
            </div>
            <input
              type="text"
              placeholder="Optional Auth Username"
              value={formState.username}
              onChange={(e) => setFormState((s) => ({ ...s, username: e.target.value }))}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
            />
            <input
              type="password"
              placeholder="Optional Auth Password"
              value={formState.password}
              onChange={(e) => setFormState((s) => ({ ...s, password: e.target.value }))}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
            />
            <input
              type="text"
              placeholder="ISP Name"
              value={formState.isp}
              onChange={(e) => setFormState((s) => ({ ...s, isp: e.target.value }))}
              className="h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
            />
            <button
              type="submit"
              disabled={addMutation.isPending}
              className="h-10 rounded-lg bg-[var(--tn-accent)] text-[#0B0F17] text-xs font-semibold hover:opacity-90"
            >
              {addMutation.isPending ? 'Validating...' : 'Save Proxy Node'}
            </button>
          </div>
          {formError && <p className="text-xs text-[var(--tn-danger)]">{formError}</p>}
        </form>
      )}

      {/* Country Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setCountryCode('ALL');
            setPage(1);
          }}
          className={`px-3 py-2 min-h-[38px] rounded-lg text-xs border transition-colors whitespace-nowrap ${
            countryCode === 'ALL'
              ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
              : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
          }`}
        >
          All Countries ({data.totalCount.toLocaleString()})
        </button>
        {quickCountries.map((c) => (
          <button
            key={c.countryCode}
            type="button"
            onClick={() => {
              setCountryCode(c.countryCode);
              setPage(1);
            }}
            className={`px-3 py-2 min-h-[38px] rounded-lg text-xs border transition-colors whitespace-nowrap tabular-nums ${
              countryCode === c.countryCode
                ? 'bg-[var(--tn-success)] text-[#0B0F17] border-[var(--tn-success)] font-semibold'
                : 'bg-[var(--tn-skyblue-bg)] text-[var(--tn-skyblue-text)] border-[var(--tn-skyblue-border)] font-medium hover:brightness-105'
            }`}
          >
            {c.countryCode} · {c.country} ({c.count})
          </button>
        ))}
        {data.countries.length > quickCountries.length && (
          <select
            value={countryCode}
            onChange={(e) => {
              setCountryCode(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by any harvested country"
            className="h-[38px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2.5 text-xs"
          >
            <option value="ALL">More Countries ({data.countries.length})...</option>
            {data.countries.map((c) => (
              <option key={c.countryCode} value={c.countryCode}>
                {c.countryCode} · {c.country} ({c.count})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Search & Protocol Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--tn-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            placeholder="Search city, IP, ISP, RPM..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full h-11 pl-9 pr-3 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--tn-primary)]"
          />
        </div>
        <select
          value={protocol}
          onChange={(e) => {
            setProtocol(e.target.value as typeof protocol);
            setPage(1);
          }}
          aria-label="Filter by protocol"
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All Protocols (HTTPS, SOCKS5, HTTP)</option>
          <option value="HTTPS">HTTPS Only (TLS Verified)</option>
          <option value="SOCKS5">SOCKS5 Only</option>
          <option value="HTTP">HTTP Only</option>
        </select>
        <select
          value={anonymity}
          onChange={(e) => {
            setAnonymity(e.target.value as typeof anonymity);
            setPage(1);
          }}
          aria-label="Filter by anonymity"
          className="h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-sm"
        >
          <option value="ALL">All Anonymity Tiers</option>
          <option value="Elite">Elite (High Privacy)</option>
          <option value="Anonymous">Anonymous</option>
        </select>
      </div>

      {/* Empty / Live-Harvesting State (Zero Fake IPs) */}
      {pagedProxies.length === 0 && (
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-8 text-center space-y-3">
          <Server className="w-8 h-8 text-[var(--tn-accent)] mx-auto" />
          <div className="text-sm font-semibold text-[var(--tn-text)]">
            {data.totalCount === 0
              ? 'Actively Verifying Real Public Proxies Across PK, AU, US, GB & Global...'
              : 'No Live-Verified Proxies Match Current Filters'}
          </div>
          <p className="text-xs text-[var(--tn-muted)] max-w-lg mx-auto">
            TrafficNexViews displays strictly real, handshake-verified active proxies with ZERO fake or offline fallback IPs.
            {data.harvestStats?.inProgress
              ? ` Checked ${data.harvestStats.candidatesChecked.toLocaleString()} / ${data.harvestStats.candidatesDetected.toLocaleString()} live feed candidates so far.`
              : ''}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => refreshMutation.mutate()}
              disabled={refreshMutation.isPending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
              {refreshMutation.isPending ? 'Syncing Real Feeds...' : 'Sync Live Proxies Now'}
            </button>
            {data.totalCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCountryCode('ALL');
                  setProtocol('ALL');
                  setAnonymity('ALL');
                  setSearch('');
                }}
                className="px-4 py-2 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-medium"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* Proxy Table */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-b border-[var(--tn-border)]">
              <tr>
                <th className="py-3 px-4 font-medium">Location</th>
                <th className="py-3 px-4 font-medium">Endpoint</th>
                <th className="py-3 px-4 font-medium">Protocol &amp; Tier</th>
                <th className="py-3 px-4 font-medium">RPM Tier</th>
                <th className="py-3 px-4 font-medium">ISP / ASN</th>
                <th className="py-3 px-4 font-medium text-right">Latency</th>
                <th className="py-3 px-4 font-medium text-right">Uptime</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tn-border)]">
              {pagedProxies.map((proxy) => {
                const endpoint = `${proxy.protocol.toLowerCase()}://${proxy.host}:${proxy.port}`;
                return (
                  <tr key={proxy.id} className="hover:bg-[var(--tn-surface-2)]/60">
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="font-medium text-[var(--tn-text)]">
                        {proxy.countryCode} · {proxy.city}, {proxy.region}
                      </div>
                      <div className="text-[11px] text-[var(--tn-muted)]">{proxy.country}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap text-[var(--tn-text)]">
                      {proxy.host}:{proxy.port}
                      {proxy.hasAuth && (
                        <span className="ml-1.5 text-[10px] text-[var(--tn-accent)] font-sans">[AUTH]</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="font-medium text-[var(--tn-text)]">{proxy.protocol}</span>
                      <span className="text-[var(--tn-muted)]"> · {proxy.anonymity}</span>
                      {proxy.liveVerified && (
                        <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--tn-success)]">
                          [LIVE]
                        </span>
                      )}
                      {proxy.tlsVerified && (
                        <span className="inline-flex items-center gap-1 ml-2 text-[var(--tn-success)]">
                          <Shield className="w-3 h-3" />
                          TLS
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-[var(--tn-accent)] font-medium">
                      {proxy.rpmBenchmark ?? 'Tier-1 Standard'}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-[var(--tn-muted)]">
                      {proxy.isp} <span className="font-mono">AS{proxy.asn}</span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                      <span
                        className={
                          proxy.latencyMs < 60
                            ? 'text-[var(--tn-success)]'
                            : proxy.latencyMs < 110
                            ? 'text-[var(--tn-text)]'
                            : 'text-[var(--tn-warning)]'
                        }
                      >
                        {proxy.latencyMs} ms
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[var(--tn-text)]">
                      {proxy.uptimePct}%
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(endpoint);
                            setCopiedId(proxy.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] hover:opacity-85"
                        >
                          {copiedId === proxy.id ? <Check className="w-3 h-3 text-[var(--tn-success)]" /> : <Copy className="w-3 h-3" />}
                          {copiedId === proxy.id ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => probeMutation.mutate(proxy.id)}
                          disabled={probeMutation.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] hover:opacity-85"
                        >
                          <Activity className="w-3 h-3 text-[var(--tn-accent)]" />
                          Check
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs text-[var(--tn-muted)]">
            <span>
              Showing {((safePage - 1) * pageSize + 1).toLocaleString()}–
              {Math.min(safePage * pageSize, data.proxies.length).toLocaleString()} of{' '}
              {data.proxies.length.toLocaleString()} matching proxies
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-text)] disabled:opacity-40"
              >
                Previous
              </button>
              <span className="font-mono">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[var(--tn-text)] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />
    </div>
  );
};
