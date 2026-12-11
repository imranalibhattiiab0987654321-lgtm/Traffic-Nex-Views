import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, Check, Megaphone, Pause, Play, RefreshCw, Shield, Sparkles, Square, UserPlus, Users } from 'lucide-react';
import { AdSlotRenderer } from '../../components/ads/AdSlotRenderer';
import { LiveWorkersVideoMonitor } from '../../components/owner/LiveWorkersVideoMonitor';
import { SystemHealthMonitor } from '../../components/owner/SystemHealthMonitor';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { AdPlacementSlot, AiHealerStatus, OwnerMembersResponse } from '../../types';

const STAFF_ROLE_OPTIONS = ['Manager', 'Supervisor', 'Team Lead', 'Moderator', 'Member'] as const;

interface SlotDraft {
  enabled: boolean;
  adUrl: string;
  scriptHtml: string;
  buttonLabel: string;
}

export const OwnerControlPage: React.FC = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, SlotDraft>>({});
  const [savedSlotId, setSavedSlotId] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [assignEmail, setAssignEmail] = useState('');
  const [assignTitle, setAssignTitle] = useState<string>('Manager');
  const [roleFeedback, setRoleFeedback] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [bulkDirectUrl, setBulkDirectUrl] = useState('');
  const [probeSummary, setProbeSummary] = useState<string | null>(null);

  const isOwner = user?.role === 'owner' && user?.email.toLowerCase() === 'imranaliking1126@gmail.com';

  const adsQuery = useQuery({
    queryKey: ['owner-ads-placements'],
    queryFn: () => apiFetch<{ ownerEmail: string; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/placements'),
    enabled: Boolean(isOwner),
  });

  const aiQuery = useQuery({
    queryKey: ['owner-ai-workers'],
    queryFn: () => apiFetch<{ status: AiHealerStatus }>('/api/v1/owner/ai-workers'),
    enabled: Boolean(isOwner),
    refetchInterval: 4_000,
  });

  const membersQuery = useQuery({
    queryKey: ['owner-members'],
    queryFn: () => apiFetch<OwnerMembersResponse>('/api/v1/owner/members'),
    enabled: Boolean(isOwner),
    refetchInterval: 4_000,
  });

  useEffect(() => {
    if (!adsQuery.data?.placements) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const slot of adsQuery.data.placements) {
        if (!next[slot.id]) {
          next[slot.id] = {
            enabled: slot.enabled,
            adUrl: slot.adUrl ?? '',
            scriptHtml: slot.scriptHtml ?? '',
            buttonLabel: slot.buttonLabel ?? '',
          };
        }
      }
      return next;
    });
  }, [adsQuery.data]);

  const updateSlotMutation = useMutation({
    mutationFn: ({ slotId, payload }: { slotId: string; payload: SlotDraft }) =>
      apiFetch<{ placement: AdPlacementSlot }>(`/api/v1/owner/ads/placements/${encodeURIComponent(slotId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (_res, vars) => {
      setSlotError(null);
      setSavedSlotId(vars.slotId);
      setTimeout(() => setSavedSlotId((cur) => (cur === vars.slotId ? null : cur)), 2000);
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => {
      setSlotError(err instanceof Error ? err.message : 'Unable to save ad slot');
    },
  });

  const bulkUrlMutation = useMutation({
    mutationFn: (adUrl: string) =>
      apiFetch<{ updatedCount: number; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/bulk-url', {
        method: 'PUT',
        body: JSON.stringify({ adUrl }),
      }),
    onSuccess: (res) => {
      setSlotError(null);
      const next: Record<string, SlotDraft> = {};
      for (const slot of res.placements) {
        next[slot.id] = {
          enabled: slot.enabled,
          adUrl: slot.adUrl ?? '',
          scriptHtml: slot.scriptHtml ?? '',
          buttonLabel: slot.buttonLabel ?? '',
        };
      }
      setDrafts(next);
      setProbeSummary(`Applied Direct Link across all ${res.updatedCount} slots.`);
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => {
      setSlotError(err instanceof Error ? err.message : 'Unable to update direct link');
    },
  });

  const probeUrlMutation = useMutation({
    mutationFn: (url: string) =>
      apiFetch<{ status: number; finalUrl: string; byteLength: number; hasContent: boolean }>('/api/v1/owner/ads/probe', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }),
    onSuccess: (res) => {
      setSlotError(null);
      setProbeSummary(
        res.hasContent
          ? `Live Fill Active: HTTP ${res.status} · ${res.byteLength.toLocaleString()} bytes (${res.finalUrl})`
          : `Empty Fill (0 bytes, HTTP ${res.status}): Ad network returned 0 bytes — check website verification/approval in your ad network dashboard or test a fresh Direct Link.`,
      );
    },
    onError: (err) => {
      setSlotError(err instanceof Error ? err.message : 'Unable to test ad URL');
    },
  });

  const enableAllAdsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ enabledCount: number; placements: AdPlacementSlot[] }>('/api/v1/owner/ads/enable-all', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setSlotError(null);
      const next: Record<string, SlotDraft> = {};
      for (const slot of res.placements) {
        next[slot.id] = {
          enabled: slot.enabled,
          adUrl: slot.adUrl ?? '',
          scriptHtml: slot.scriptHtml ?? '',
          buttonLabel: slot.buttonLabel ?? '',
        };
      }
      setDrafts(next);
      setProbeSummary(`Enabled all ${res.enabledCount} publisher ad slots.`);
      void queryClient.invalidateQueries({ queryKey: ['owner-ads-placements'] });
      void queryClient.invalidateQueries({ queryKey: ['public-ad-placements'] });
    },
    onError: (err) => {
      setSlotError(err instanceof Error ? err.message : 'Unable to enable all ad slots');
    },
  });

  const healNowMutation = useMutation({
    mutationFn: () => apiFetch<{ result: { actionsTaken: string[] }; status: AiHealerStatus }>('/api/v1/owner/ai-workers/heal', {
      method: 'POST',
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['owner-ai-workers'] });
    },
  });

  const toggleHealerMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      apiFetch<{ status: AiHealerStatus }>('/api/v1/owner/ai-workers/toggle', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['owner-ai-workers'] });
    },
  });

  const memberControlMutation = useMutation({
    mutationFn: ({ userId, action }: { userId: string; action: 'stop' | 'pause' | 'resume' }) =>
      apiFetch<OwnerMembersResponse>(`/api/v1/owner/members/${encodeURIComponent(userId)}/control`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: () => {
      setRoleError(null);
      void queryClient.invalidateQueries({ queryKey: ['owner-members'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-ai-workers'] });
    },
    onError: (err) => {
      setRoleError(err instanceof Error ? err.message : 'Unable to update member work status');
    },
  });

  const updateMemberRoleMutation = useMutation({
    mutationFn: ({ userId, staffTitle }: { userId: string; staffTitle: string }) =>
      apiFetch<OwnerMembersResponse>(`/api/v1/owner/members/${encodeURIComponent(userId)}/role`, {
        method: 'POST',
        body: JSON.stringify({ staffTitle }),
      }),
    onSuccess: (_res, vars) => {
      setRoleError(null);
      setRoleFeedback(`Updated member role to ${vars.staffTitle}.`);
      setTimeout(() => setRoleFeedback(null), 3000);
      void queryClient.invalidateQueries({ queryKey: ['owner-members'] });
    },
    onError: (err) => {
      setRoleFeedback(null);
      setRoleError(err instanceof Error ? err.message : 'Unable to update member role');
    },
  });

  const assignGmailRoleMutation = useMutation({
    mutationFn: ({ email, staffTitle }: { email: string; staffTitle: string }) =>
      apiFetch<OwnerMembersResponse>('/api/v1/owner/members/assign', {
        method: 'POST',
        body: JSON.stringify({ email, staffTitle }),
      }),
    onSuccess: (_res, vars) => {
      setRoleError(null);
      setRoleFeedback(`Assigned ${vars.email} as ${vars.staffTitle}.`);
      setAssignEmail('');
      setTimeout(() => setRoleFeedback(null), 3500);
      void queryClient.invalidateQueries({ queryKey: ['owner-members'] });
    },
    onError: (err) => {
      setRoleFeedback(null);
      setRoleError(err instanceof Error ? err.message : 'Unable to assign Gmail role');
    },
  });

  if (!isOwner) {
    return (
      <div className="rounded-xl border border-[var(--tn-danger)]/40 bg-[var(--tn-surface)] p-6 text-center space-y-2">
        <Shield className="w-8 h-8 text-[var(--tn-danger)] mx-auto" />
        <h2 className="text-base font-semibold text-[var(--tn-text)]">Owner Access Only</h2>
        <p className="text-xs text-[var(--tn-muted)]">
          Monetization Ad Slots, Live AI Video Stream, and Member Work Control are restricted exclusively to the platform owner.
        </p>
      </div>
    );
  }

  if (adsQuery.isLoading && !adsQuery.data) return <LoadingSkeleton rows={6} />;
  if (adsQuery.isError && !adsQuery.data) {
    return <ErrorState error={adsQuery.error} onRetry={() => void adsQuery.refetch()} />;
  }

  const placements = adsQuery.data?.placements ?? [];
  const aiStatus = aiQuery.data?.status;
  const membersData = membersQuery.data;
  const filteredMembers = (membersData?.members ?? []).filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return m.email.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--tn-text)]">
            Owner Control: Live AI Video Monitor, Members Supervision &amp; Adsterra Slots
          </h2>
          <p className="text-xs text-[var(--tn-muted)] mt-1">
            Exclusive to <span className="font-mono text-[var(--tn-accent)]">{user?.email}</span>. Ads render strictly on TrafficNexViews UI for human visitors while all platform members and backend AI workers are supervised here.
          </p>
        </div>
      </div>

      {/* Real-Time Live Video Stream of 300–2,000 Backend AI Workers */}
      <LiveWorkersVideoMonitor
        aiStatus={aiStatus}
        totalActiveMembers={membersData?.summary.activeMembers ?? 0}
      />

      {/* Dedicated System Health & 300+ AI Workers Uptime Monitor */}
      <SystemHealthMonitor
        aiStatus={aiStatus}
        ownerEmail={user?.email ?? 'imranaliking1126@gmail.com'}
      />

      {/* Owner-Only Platform Members & Work Control */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[var(--tn-accent)]" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--tn-text)]">
                Platform Members &amp; Live Work Control ({membersData?.summary.totalMembers ?? 0} Joined Members)
              </h3>
              <p className="text-xs text-[var(--tn-muted)]">
                Track every member who joined TrafficNexViews, see their running tabs &amp; delivered visits in real time, and Stop, Pause, or Resume any member&apos;s work anytime.
              </p>
            </div>
          </div>
          <input
            type="search"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
            placeholder="Search member email or name..."
            className="h-9 w-full sm:w-64 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs text-[var(--tn-text)]"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Joined Members</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-text)]">
              {membersData?.summary.totalMembers ?? 0}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Actively Working Now</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-success)]">
              {membersData?.summary.activeMembers ?? 0}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Stopped / Paused by You</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-warning)]">
              {membersData?.summary.pausedByOwnerCount ?? 0}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Total Open Tabs (All Users)</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-accent)]">
              {membersData?.summary.totalActiveTabs ?? 0}
            </div>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = assignEmail.trim();
            if (!trimmed) {
              setRoleError('Please enter a Gmail address to assign a role.');
              return;
            }
            assignGmailRoleMutation.mutate({ email: trimmed, staffTitle: assignTitle });
          }}
          className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3.5 space-y-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--tn-text)] flex items-center gap-1.5">
              <UserPlus className="w-4 h-4 text-[var(--tn-accent)]" />
              Assign Gmail as Manager / Supervisor / Team Lead
            </span>
            <span className="text-[11px] text-[var(--tn-muted)]">
              Sole permanent Owner: <span className="font-mono text-[var(--tn-accent)]">imranaliking1126@gmail.com</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              required
              value={assignEmail}
              onChange={(e) => setAssignEmail(e.target.value)}
              placeholder="teammate@gmail.com"
              className="h-9 flex-1 min-w-[210px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs text-[var(--tn-text)]"
            />
            <select
              value={assignTitle}
              onChange={(e) => setAssignTitle(e.target.value)}
              aria-label="Staff role to assign"
              className="h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs font-semibold text-[var(--tn-text)]"
            >
              {STAFF_ROLE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={assignGmailRoleMutation.isPending}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {assignGmailRoleMutation.isPending ? 'Assigning...' : 'Assign Role'}
            </button>
          </div>
          {roleFeedback && (
            <div className="text-[11px] font-medium text-[var(--tn-success)]">{roleFeedback}</div>
          )}
          {roleError && (
            <div className="text-[11px] font-medium text-[var(--tn-danger)]">{roleError}</div>
          )}
        </form>

        <div className="divide-y divide-[var(--tn-border)] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)]/60 overflow-hidden">
          {filteredMembers.length === 0 ? (
            <div className="p-4 text-xs text-[var(--tn-muted)]">
              No matching member accounts found yet. New members appear automatically as soon as they join with Google, or when you assign a Gmail role above.
            </div>
          ) : (
            filteredMembers.map((m) => (
              <div
                key={m.userId}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--tn-text)] truncate">{m.displayName}</span>
                    <span className="font-mono text-[11px] text-[var(--tn-accent)] truncate">{m.email}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                        m.suspendedByOwner
                          ? 'bg-[var(--tn-danger)]/15 text-[var(--tn-danger)]'
                          : m.runnerStatus === 'running'
                          ? 'bg-[var(--tn-success)]/15 text-[var(--tn-success)]'
                          : 'bg-[var(--tn-surface)] text-[var(--tn-muted)]'
                      }`}
                    >
                      {m.suspendedByOwner ? 'STOPPED BY OWNER' : m.runnerStatus}
                    </span>
                    {m.isOwner ? (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--tn-primary)]/20 text-[var(--tn-primary)] text-[10px] font-mono font-bold">
                        PLATFORM OWNER
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--tn-accent)]/15 text-[var(--tn-accent)] text-[10px] font-mono font-semibold">
                        {m.staffTitle || 'Member'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--tn-muted)] tabular-nums">
                    Open Tabs: {m.activeTabsCount} · Completed Visits: {m.completedVisits} · Delivered Hits:{' '}
                    {m.deliveredHttpHits} · Links: {m.urlsCount} · Ads Watched: {m.adsWatchedCount ?? 0} · Remaining Views:{' '}
                    {(m.remainingViews ?? 0).toLocaleString()}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!m.isOwner && (
                    <>
                      <select
                        aria-label={`Role for ${m.email}`}
                        value={m.staffTitle || 'Member'}
                        disabled={updateMemberRoleMutation.isPending}
                        onChange={(e) =>
                          updateMemberRoleMutation.mutate({ userId: m.userId, staffTitle: e.target.value })
                        }
                        className="h-8 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2 text-xs font-semibold text-[var(--tn-text)]"
                      >
                        {!STAFF_ROLE_OPTIONS.includes(
                          (m.staffTitle || 'Member') as (typeof STAFF_ROLE_OPTIONS)[number],
                        ) && <option value={m.staffTitle}>{m.staffTitle}</option>}
                        {STAFF_ROLE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>

                      {m.suspendedByOwner ? (
                        <button
                          type="button"
                          disabled={memberControlMutation.isPending}
                          onClick={() => memberControlMutation.mutate({ userId: m.userId, action: 'resume' })}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold hover:opacity-90 disabled:opacity-50"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Allow / Resume
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={memberControlMutation.isPending}
                            onClick={() => memberControlMutation.mutate({ userId: m.userId, action: 'pause' })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--tn-warning)]/60 bg-[var(--tn-warning)]/15 text-[var(--tn-warning)] text-xs font-semibold hover:bg-[var(--tn-warning)]/25 disabled:opacity-50"
                          >
                            <Pause className="w-3.5 h-3.5" />
                            Pause Work
                          </button>
                          <button
                            type="button"
                            disabled={memberControlMutation.isPending}
                            onClick={() => memberControlMutation.mutate({ userId: m.userId, action: 'stop' })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--tn-danger)]/60 bg-[var(--tn-danger)]/15 text-[var(--tn-danger)] text-xs font-semibold hover:bg-[var(--tn-danger)]/25 disabled:opacity-50"
                          >
                            <Square className="w-3.5 h-3.5" />
                            Stop Work
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Autonomous Backend AI Auto-Healer Workers */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-[var(--tn-success)]" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--tn-text)]">
                {aiStatus?.workerCount ?? 300} Autonomous Backend AI Agent Workers (300–2,000 Dynamic Pool)
              </h3>
              <p className="text-xs text-[var(--tn-muted)]">
                {aiStatus?.coreWorkerCount ?? 12} Core SRE Supervisors + {aiStatus?.tabWorkerCount ?? 288} Dynamic Tab-Shard Watchdogs scaling automatically with open tabs ({aiStatus?.activeTabsMonitored ?? 0} live tabs supervised).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => toggleHealerMutation.mutate(!(aiStatus?.enabled ?? true))}
              disabled={toggleHealerMutation.isPending}
              className={`px-3.5 py-2 min-h-[38px] rounded-lg border text-xs font-semibold ${
                aiStatus?.enabled !== false
                  ? 'border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)]'
                  : 'border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-muted)]'
              }`}
            >
              Auto-Heal Watchdog: {aiStatus?.enabled !== false ? 'ACTIVE' : 'PAUSED'}
            </button>

            <button
              type="button"
              onClick={() => healNowMutation.mutate()}
              disabled={healNowMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${healNowMutation.isPending ? 'animate-spin' : ''}`} />
              {healNowMutation.isPending ? 'Healing...' : 'Run AI Heal Sweep'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Total AI Workers</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-text)]">
              {aiStatus?.workerCount ?? 300}{' '}
              <span className="text-xs font-normal text-[var(--tn-muted)]">
                ({aiStatus?.workerPool?.activeShardWorkers ?? 0} active)
              </span>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Issues Auto-Healed</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-success)]">
              {aiStatus?.healsPerformed ?? 0}{' '}
              <span className="text-xs font-normal text-[var(--tn-muted)]">(#{aiStatus?.cyclesCompleted ?? 0})</span>
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Heap / Loop Lag</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-accent)]">
              {aiStatus?.memoryHeapMb ?? 0} MB · {aiStatus?.eventLoopLagMs ?? 0}ms
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Tabs / Tenants</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-text)]">
              {aiStatus?.activeTabsMonitored ?? 0} tabs · {aiStatus?.activeWorkspacesCount ?? 1}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Live Verified Proxies</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--tn-success)]">
              {aiStatus?.liveProxiesCount ?? 0}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)]">
            <div className="text-[var(--tn-muted)]">Gemini Diagnostic</div>
            <div className="text-sm font-bold font-mono mt-1 text-[var(--tn-accent)]">
              {aiStatus?.geminiConnected ? 'Gemini 4 Ready' : 'Deterministic SRE'}
            </div>
          </div>
        </div>

        {(aiStatus?.workers?.length ?? 0) > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {aiStatus!.workers!.map((worker) => (
              <div
                key={worker.id}
                className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--tn-text)] truncate">{worker.name}</span>
                  <span
                    className={`font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      worker.status === 'healing'
                        ? 'bg-[var(--tn-warning)]/20 text-[var(--tn-warning)]'
                        : 'bg-[var(--tn-success)]/15 text-[var(--tn-success)]'
                    }`}
                  >
                    {worker.status}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--tn-muted)] truncate">{worker.specialty}</div>
                <div className="text-[11px] text-[var(--tn-accent)] truncate">{worker.lastAction}</div>
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[var(--tn-muted)] pt-0.5">
                  <span>Checks: {worker.checksCompleted}</span>
                  <span className="text-[var(--tn-success)]">Healed: {worker.issuesFixed}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {(aiStatus?.workerPool?.sampleShards?.length ?? 0) > 0 && (
          <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--tn-text)]">
                Dynamic Tab-Shard Worker Pool ({aiStatus?.tabWorkerCount ?? 288} Watchdog Workers · Range 300–2,000)
              </span>
              <span className="font-mono text-[11px] text-[var(--tn-accent)]">
                Active Shards: {aiStatus?.workerPool?.activeShardWorkers ?? 0} · Warm Standby:{' '}
                {aiStatus?.workerPool?.standbyShardWorkers ?? 0}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {aiStatus!.workerPool!.sampleShards.slice(0, 12).map((sh) => (
                <div
                  key={sh.id}
                  className="rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2.5 py-1.5 text-[11px] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-semibold text-[var(--tn-text)] truncate">{sh.name}</span>
                    <span
                      className={`font-mono text-[9px] uppercase ${
                        sh.status === 'standby' ? 'text-[var(--tn-muted)]' : 'text-[var(--tn-success)]'
                      }`}
                    >
                      {sh.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-[var(--tn-muted)] truncate">{sh.lastAction}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {aiStatus?.adHealth && (
          <div className="rounded-lg border border-sky-400/35 bg-[var(--tn-surface-2)] p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--tn-text)] inline-flex items-center gap-1.5">
                <Megaphone className="w-4 h-4 text-[var(--tn-accent)]" />
                AI Ad Watchdog Squad ({aiStatus.adHealth.adWorkerCount ?? 15} Dedicated Ad Workers · {aiStatus.adHealth.activeSlots}/{aiStatus.adHealth.totalSlots} Slots Active)
              </span>
              <span className="font-mono text-[11px] text-[var(--tn-success)] tabular-nums">
                Ad Auto-Heals: {aiStatus.adHealth.totalAdHeals} · 3s Continuous Guard
              </span>
            </div>
            {(aiStatus.adHealth.adWorkers?.length ?? 0) > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {aiStatus.adHealth.adWorkers!.map((w) => (
                  <div
                    key={w.id}
                    className="rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2.5 py-1.5 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--tn-text)] truncate">{w.name}</span>
                      <span
                        className={`font-mono text-[9px] uppercase shrink-0 ${
                          w.status === 'healing' ? 'text-[var(--tn-warning)]' : 'text-[var(--tn-success)]'
                        }`}
                      >
                        {w.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--tn-muted)] truncate">{w.lastAction}</div>
                    <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-[var(--tn-muted)]">
                      <span>Checks: {w.checksCompleted}</span>
                      <span className="text-[var(--tn-success)]">Fixed: {w.issuesFixed}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {aiStatus.adHealth.slots.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {aiStatus.adHealth.slots.slice(0, 10).map((s) => (
                  <div
                    key={s.slotId}
                    className="rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] px-2.5 py-1.5 text-[11px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-semibold text-[var(--tn-text)] truncate">{s.slotId}</span>
                      <span
                        className={`font-mono text-[9px] uppercase ${
                          s.status === 'active'
                            ? 'text-[var(--tn-success)]'
                            : s.status === 'healing'
                            ? 'text-[var(--tn-warning)]'
                            : 'text-[var(--tn-danger)]'
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--tn-muted)] truncate">{s.lastAction}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(aiStatus?.incidents?.length ?? 0) > 0 && (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {aiStatus!.incidents.slice(0, 12).map((inc) => (
              <div
                key={inc.id}
                className="p-3 rounded-lg bg-[var(--tn-surface-2)] border border-[var(--tn-border)] text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[var(--tn-success)]">
                    <Activity className="w-3.5 h-3.5" />
                    [{inc.category.toUpperCase()}] · {inc.status.toUpperCase()}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--tn-muted)]">
                    {new Date(inc.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                <div className="text-[var(--tn-text)]">{inc.summary}</div>
                <div className="text-[11px] text-[var(--tn-accent)]">Action: {inc.actionTaken}</div>
                {inc.aiDiagnosis && (
                  <div className="text-[11px] text-[var(--tn-muted)] flex items-start gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--tn-accent)] shrink-0 mt-0.5" />
                    <span>Gemini SRE: {inc.aiDiagnosis}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 10 Adsterra / Publisher Ad Placement Slots */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <Megaphone className="w-5 h-5 text-[var(--tn-accent)]" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--tn-text)]">
                10 Publisher Ad Placement Slots (Adsterra Links, Banners, Scripts &amp; Scaled +500/15s Views Gate)
              </h3>
              <p className="text-xs text-[var(--tn-muted)]">
                Paste your 10 Adsterra Direct/SmartLink URLs or Banner/Native/Social Bar HTML snippets below. Slots 1–6 appear on public &amp; workspace views, and Slots 7–10 (plus 1–6) rotate inside Watch Ad (15s=+500, 20s=+600, 30s=+1,000, 60s=+2,000 Views; &lt;15s=0).
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={enableAllAdsMutation.isPending}
            onClick={() => enableAllAdsMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--tn-success)]/50 bg-[var(--tn-success)]/15 text-[var(--tn-success)] text-xs font-semibold hover:bg-[var(--tn-success)]/25 disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            {enableAllAdsMutation.isPending ? 'Enabling...' : 'Enable All 10 Ad Slots'}
          </button>
        </div>

        {slotError && (
          <div className="rounded-lg border border-[var(--tn-danger)]/40 bg-[var(--tn-danger)]/10 px-4 py-2 text-xs text-[var(--tn-danger)]">
            {slotError}
          </div>
        )}

        {/* Quick High-RPM Direct Link Update & Live Fill Test */}
        <div className="rounded-xl border border-[var(--tn-primary)]/40 bg-[var(--tn-surface-2)] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-[var(--tn-text)]">
            Quick Direct Link Update &amp; Live Ad Fill Check
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={bulkDirectUrl}
              onChange={(e) => setBulkDirectUrl(e.target.value)}
              placeholder="Paste a fresh Direct Link / SmartLink URL (https://...)"
              className="flex-1 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs font-mono text-[var(--tn-text)]"
            />
            <button
              type="button"
              disabled={!bulkDirectUrl.trim() || probeUrlMutation.isPending}
              onClick={() => probeUrlMutation.mutate(bulkDirectUrl.trim())}
              className="px-3.5 h-9 rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-accent)]/15 text-[var(--tn-accent)] text-xs font-semibold hover:bg-[var(--tn-accent)]/25 disabled:opacity-50 whitespace-nowrap"
            >
              {probeUrlMutation.isPending ? 'Testing...' : 'Test Ad Fill'}
            </button>
            <button
              type="button"
              disabled={!bulkDirectUrl.trim() || bulkUrlMutation.isPending}
              onClick={() => bulkUrlMutation.mutate(bulkDirectUrl.trim())}
              className="px-3.5 h-9 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              {bulkUrlMutation.isPending ? 'Applying...' : 'Apply to All Slots'}
            </button>
          </div>
          {probeSummary && (
            <div className="text-[11px] font-mono text-[var(--tn-muted)] break-all">{probeSummary}</div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {placements.map((slot) => {
            const draft = drafts[slot.id] ?? {
              enabled: slot.enabled,
              adUrl: slot.adUrl ?? '',
              scriptHtml: slot.scriptHtml ?? '',
              buttonLabel: slot.buttonLabel ?? '',
            };
            const setField = (patch: Partial<SlotDraft>) =>
              setDrafts((prev) => ({
                ...prev,
                [slot.id]: { ...draft, ...patch },
              }));

            return (
              <div
                key={slot.id}
                className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[var(--tn-text)]">{slot.name}</div>
                    <div className="text-[11px] font-mono text-[var(--tn-muted)]">{slot.id}</div>
                  </div>
                  <button
                    type="button"
                    aria-pressed={draft.enabled}
                    onClick={() => setField({ enabled: !draft.enabled })}
                    className={`px-3 py-1 rounded-md text-xs font-semibold border ${
                      draft.enabled
                        ? 'bg-[var(--tn-success)]/15 border-[var(--tn-success)]/50 text-[var(--tn-success)]'
                        : 'bg-[var(--tn-surface)] border-[var(--tn-border)] text-[var(--tn-muted)]'
                    }`}
                  >
                    {draft.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="space-y-2 text-xs">
                  <div>
                    <label className="block text-[11px] text-[var(--tn-muted)] mb-1">
                      Adsterra Direct / SmartLink URL (https://...)
                    </label>
                    <input
                      type="url"
                      value={draft.adUrl}
                      onChange={(e) => setField({ adUrl: e.target.value })}
                      placeholder="https://www.highperformanceformat.com/... or SmartLink URL"
                      className="w-full h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs font-mono text-[var(--tn-text)]"
                    />
                  </div>

                  {slot.id !== 'slot_5_partner_button' && (
                    <div>
                      <label className="block text-[11px] text-[var(--tn-muted)] mb-1">
                        Optional AdSense / Adsterra Banner, Native, or Social Bar Script HTML
                      </label>
                      <textarea
                        rows={3}
                        value={draft.scriptHtml}
                        onChange={(e) => setField({ scriptHtml: e.target.value })}
                        placeholder="<script type='text/javascript' src='//...'></script>"
                        className="w-full rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] p-2.5 text-[11px] font-mono text-[var(--tn-text)]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] text-[var(--tn-muted)] mb-1">
                      Button / Card Label (shown on CTA or link card)
                    </label>
                    <input
                      type="text"
                      value={draft.buttonLabel}
                      onChange={(e) => setField({ buttonLabel: e.target.value })}
                      placeholder="Featured Partner Offer"
                      className="w-full h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] px-3 text-xs text-[var(--tn-text)]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] font-mono text-[var(--tn-muted)]">
                    Updated: {new Date(slot.updatedAt).toLocaleTimeString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateSlotMutation.mutate({ slotId: slot.id, payload: draft })}
                    disabled={updateSlotMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                  >
                    {savedSlotId === slot.id ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Saved
                      </>
                    ) : (
                      'Save Slot'
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <AdSlotRenderer slotId="slot_4_watch_banner" />
    </div>
  );
};
