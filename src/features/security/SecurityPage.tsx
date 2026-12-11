import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, KeyRound, Lock, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import type { AuditEntry } from '../../types';

interface AuditResponse {
  entries: AuditEntry[];
  verification: { valid: boolean; totalEntries: number; brokenAtId?: number };
}

interface ApiKeySafe {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  revokedAt: string | null;
}

export const SecurityPage: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const queryClient = useQueryClient();
  const [ssrfUrl, setSsrfUrl] = useState('http://169.254.169.254/latest/meta-data');
  const [keyName, setKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const auditQuery = useQuery({
    queryKey: ['audit-log'],
    queryFn: () => apiFetch<AuditResponse>('/api/v1/audit'),
  });

  const apiKeysQuery = useQuery({
    queryKey: ['api-keys', activeSiteId],
    queryFn: () => apiFetch<{ apiKeys: ApiKeySafe[] }>(`/api/v1/apikeys?siteId=${encodeURIComponent(activeSiteId)}`),
  });

  const ssrfMutation = useMutation({
    mutationFn: (url: string) =>
      apiFetch<{ allowed: boolean; pinnedIp?: string; reason?: string; message?: string }>(
        '/api/v1/security/ssrf-test',
        {
          method: 'POST',
          body: JSON.stringify({ url }),
        },
      ),
  });

  const selfTestMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ aes256GcmPassed: boolean; keyIdPrefix: string; auditChainValid: boolean; auditEntries: number }>(
        '/api/v1/security/crypto-selftest',
        { method: 'POST' },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['audit-log'] });
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ apiKey: ApiKeySafe; plainTextOnce: string }>('/api/v1/apikeys', {
        method: 'POST',
        body: JSON.stringify({
          siteId: activeSiteId,
          name: keyName.trim(),
          scopes: ['sites:read', 'analytics:read', 'proxies:read'],
        }),
      }),
    onSuccess: (res) => {
      setRevealedKey(res.plainTextOnce);
      setKeyName('');
      void queryClient.invalidateQueries({ queryKey: ['api-keys', activeSiteId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-log'] });
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/apikeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['api-keys', activeSiteId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-log'] });
    },
  });

  if ((auditQuery.isLoading && !auditQuery.data) || (apiKeysQuery.isLoading && !apiKeysQuery.data)) {
    return <LoadingSkeleton rows={6} />;
  }
  if (auditQuery.isError && !auditQuery.data) {
    return <ErrorState error={auditQuery.error} onRetry={() => void auditQuery.refetch()} />;
  }

  const audit = auditQuery.data!;
  const keys = apiKeysQuery.data?.apiKeys ?? [];

  return (
    <div className="space-y-6">
      {/* Top Security Posture Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--tn-muted)]">Hash-Chained Audit Log</span>
            <ShieldCheck className="w-4 h-4 text-[var(--tn-success)]" />
          </div>
          <div className="text-lg font-bold mt-1 text-[var(--tn-success)]">
            {audit.verification.valid ? 'Chain Verified' : 'Chain Broken'}
          </div>
          <p className="text-xs font-mono text-[var(--tn-muted)] mt-1 tabular-nums">
            {audit.verification.totalEntries} SHA-256 linked entries
          </p>
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--tn-muted)]">Field Encryption &amp; HMAC</span>
            <Lock className="w-4 h-4 text-[var(--tn-primary)]" />
          </div>
          <div className="text-lg font-bold mt-1">AES-256-GCM</div>
          <button
            type="button"
            onClick={() => selfTestMutation.mutate()}
            className="mt-2 text-xs font-medium text-[var(--tn-primary)] hover:underline"
          >
            {selfTestMutation.isPending ? 'Verifying...' : 'Run Live Crypto Self-Test'}
          </button>
          {selfTestMutation.data && (
            <p className="text-xs text-[var(--tn-success)] mt-1 font-mono">
              Key {selfTestMutation.data.keyIdPrefix} verified ({selfTestMutation.data.auditEntries} logs)
            </p>
          )}
        </div>

        <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--tn-muted)]">HTTP &amp; Outbound Policy</span>
            <ShieldAlert className="w-4 h-4 text-[var(--tn-accent)]" />
          </div>
          <div className="text-lg font-bold mt-1">CSP · SSRF · Rate Limits</div>
          <p className="text-xs text-[var(--tn-muted)] mt-1">
            Helmet CSP, Bearer RBAC, 5-min HMAC nonces &amp; Pino redaction active
          </p>
        </div>
      </div>

      {/* Interactive SSRF Guard Tester */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold">SSRF Outbound URL Guard Verifier</h3>
          <p className="text-xs text-[var(--tn-muted)] mt-0.5">
            Blocks loopback, private CIDRs, cloud metadata (169.254.169.254), IPv6 ::1, octal/decimal/hex IP obfuscations, and DNS rebinding.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            'http://127.0.0.1:8080',
            'http://169.254.169.254/latest/meta-data',
            'http://[::1]/admin',
            'http://2130706433/',
            'https://example.com',
          ].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setSsrfUrl(preset);
                ssrfMutation.mutate(preset);
              }}
              className="px-2.5 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[11px] font-mono hover:opacity-85"
            >
              {preset}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            ssrfMutation.mutate(ssrfUrl);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={ssrfUrl}
            onChange={(e) => setSsrfUrl(e.target.value)}
            className="flex-1 h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={ssrfMutation.isPending}
            className="h-11 px-5 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium whitespace-nowrap"
          >
            Test URL Policy
          </button>
        </form>

        {ssrfMutation.data && (
          <div
            className={`p-3 rounded-lg border text-xs font-mono ${
              ssrfMutation.data.allowed
                ? 'border-[var(--tn-success)]/40 bg-[var(--tn-success)]/10 text-[var(--tn-success)]'
                : 'border-[var(--tn-danger)]/40 bg-[var(--tn-danger)]/10 text-[var(--tn-danger)]'
            }`}
          >
            {ssrfMutation.data.allowed
              ? `ALLOWED · Pinned IP ${ssrfMutation.data.pinnedIp} · ${ssrfMutation.data.message}`
              : `BLOCKED BY SSRF GUARD · ${ssrfMutation.data.reason}`}
          </div>
        )}
      </div>

      {/* Scoped API Keys */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[var(--tn-primary)]" />
          <h3 className="text-sm font-semibold">Write-Only Scoped API Keys</h3>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (keyName.trim()) createKeyMutation.mutate();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            required
            placeholder="Key label (e.g. Probe Agent US-East)"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            className="flex-1 h-11 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs"
          />
          <button
            type="submit"
            disabled={createKeyMutation.isPending}
            className="h-11 px-4 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-medium whitespace-nowrap"
          >
            Issue Scoped Key
          </button>
        </form>

        {revealedKey && (
          <div className="p-3 rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-surface-2)] text-xs">
            <div className="font-semibold text-[var(--tn-accent)]">Copy your new API key now (shown once):</div>
            <div className="font-mono mt-1 break-all select-all">{revealedKey}</div>
          </div>
        )}

        <div className="divide-y divide-[var(--tn-border)]">
          {keys.map((k) => (
            <div key={k.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-medium text-[var(--tn-text)]">{k.name}</div>
                <div className="font-mono text-[var(--tn-muted)] mt-0.5">
                  {k.prefix}•••• · {k.scopes.join(', ')} {k.revokedAt ? '· REVOKED' : ''}
                </div>
              </div>
              {!k.revokedAt && (
                <button
                  type="button"
                  onClick={() => revokeKeyMutation.mutate(k.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--tn-border)] text-[var(--tn-danger)] hover:bg-[var(--tn-danger)]/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Audit Log */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--tn-border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[var(--tn-success)]" />
            <h3 className="text-sm font-semibold">Tamper-Evident Audit Ledger</h3>
          </div>
          <span className="text-xs font-mono text-[var(--tn-muted)]">Latest {audit.entries.length} entries</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--tn-surface-2)] text-[var(--tn-muted)] border-b border-[var(--tn-border)]">
              <tr>
                <th className="py-2.5 px-4 font-medium">#</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Resource</th>
                <th className="py-2.5 px-4 font-medium">Entry Hash</th>
                <th className="py-2.5 px-4 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tn-border)]">
              {audit.entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2 px-4 font-mono tabular-nums text-[var(--tn-muted)]">{entry.id}</td>
                  <td className="py-2 px-4 font-mono font-medium text-[var(--tn-text)]">{entry.action}</td>
                  <td className="py-2 px-4 font-mono text-[var(--tn-muted)]">{entry.resource}</td>
                  <td className="py-2 px-4 font-mono text-[11px] text-[var(--tn-muted)]">
                    {entry.entryHash.slice(0, 18)}…
                  </td>
                  <td className="py-2 px-4 font-mono tabular-nums text-right text-[var(--tn-muted)] whitespace-nowrap">
                    {new Date(entry.createdAt).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />
    </div>
  );
};
