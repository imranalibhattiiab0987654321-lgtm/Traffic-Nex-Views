import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CheckCheck, Info, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { NotificationItem } from '../../types';

interface NotificationsResponse {
  notifications: NotificationItem[];
  unreadCount: number;
}

export const NotificationsBell: React.FC<{ activeSiteId: string }> = ({ activeSiteId }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const queryClient = useQueryClient();

  const notifQuery = useQuery({
    queryKey: ['notifications', activeSiteId],
    queryFn: () => apiFetch<NotificationsResponse>(`/api/v1/notifications?siteId=${encodeURIComponent(activeSiteId)}`),
    refetchInterval: 8000,
  });

  const markAllReadMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/notifications/read-all', {
        method: 'POST',
        body: JSON.stringify({ siteId: activeSiteId }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications', activeSiteId] }),
  });

  const markOneReadMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications', activeSiteId] }),
  });

  const clearMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/notifications?siteId=${encodeURIComponent(activeSiteId)}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications', activeSiteId] }),
  });

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const notifications = notifQuery.data?.notifications ?? [];
  const unreadCount = notifQuery.data?.unreadCount ?? 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        className="relative inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-text)] hover:opacity-85 transition-opacity shrink-0"
      >
        <Bell className={`w-4 h-4 ${unreadCount > 0 ? 'text-[var(--tn-warning)]' : ''}`} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--tn-warning)] text-[#0B0F17] text-[10px] font-bold font-mono tabular-nums flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 top-full mt-2 w-[90vw] sm:w-[380px] rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] shadow-2xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[var(--tn-border)] bg-[var(--tn-surface-2)] flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--tn-text)]">
                Notifications ({notifications.length})
              </div>
              <div className="text-[11px] text-[var(--tn-muted)]">
                {unreadCount > 0 ? `${unreadCount} unread alert(s)` : 'All caught up'}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => markAllReadMutation.mutate()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--tn-border)] bg-[var(--tn-surface)] text-[11px] font-medium text-[var(--tn-text)] hover:border-[var(--tn-primary)]"
                >
                  <CheckCheck className="w-3 h-3 text-[var(--tn-success)]" />
                  Mark read
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearMutation.mutate()}
                  aria-label="Clear notifications"
                  className="inline-flex items-center justify-center w-7 h-7 rounded border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[var(--tn-border)]">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--tn-muted)]">
                No notifications yet. Adult (18+) URL detections and system alerts appear here automatically.
              </div>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    if (!n.read) markOneReadMutation.mutate(n.id);
                  }}
                  className={`w-full px-4 py-3 text-left flex items-start gap-2.5 transition-colors hover:bg-[var(--tn-surface-2)]/70 ${
                    !n.read ? 'bg-[var(--tn-warning)]/5' : ''
                  }`}
                >
                  {n.type === 'adult_link_detected' || n.severity === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-[var(--tn-warning)] shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-[var(--tn-accent)] shrink-0 mt-0.5" />
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--tn-text)] truncate">{n.title}</span>
                      {!n.read && <span className="w-2 h-2 rounded-full bg-[var(--tn-warning)] shrink-0" />}
                    </div>
                    <p className="text-[11px] text-[var(--tn-muted)] leading-snug">{n.message}</p>
                    {n.url && (
                      <div className="text-[10px] font-mono text-[var(--tn-primary)] truncate">{n.url}</div>
                    )}
                    <div className="text-[10px] font-mono text-[var(--tn-muted)]">
                      {new Date(n.createdAt).toLocaleTimeString()}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
