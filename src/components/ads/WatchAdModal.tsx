import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { AdPlacementSlot, UserViewQuota } from '../../types';

const FALLBACK_DIRECT_AD_URLS = [
  'https://araplhn.org/4/05121f5f958250eb543e3f6cc9a34652',
  'https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009',
  'https://auctionr.org/4/199b3eddae12ef640cb62ce2e30b3080',
  'https://asiafilm.org/4/3b08dab60d50129d132334cdc9ff53b1',
  'https://asiafilm.org/4/ca776f09c50f6dc0fbe3d11e1d915a2a',
];
const REQUIRED_WAIT_SEC = 15;
const VIEWS_PER_AD_WATCH = 500;

export function calculateWatchViewsForSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < REQUIRED_WAIT_SEC) return 0;
  return Math.floor(((seconds * VIEWS_PER_AD_WATCH) / REQUIRED_WAIT_SEC) / 100) * 100;
}

const WATCH_URL_ORDER = [
  'slot_7_watch_reward_1',
  'slot_8_watch_reward_2',
  'slot_9_watch_reward_3',
  'slot_10_watch_reward_4',
  'slot_4_watch_banner',
  'slot_5_partner_button',
  'slot_1_top_banner',
  'slot_2_sidebar_card',
  'slot_3_native_feed',
  'slot_6_social_bar',
];

export function useDirectAdUrls(): string[] {
  const { data } = useQuery({
    queryKey: ['public-ad-placements'],
    queryFn: () => apiFetch<{ placements: AdPlacementSlot[] }>('/api/v1/ads/placements'),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const sorted = [...(data?.placements ?? [])].sort(
    (a, b) => WATCH_URL_ORDER.indexOf(a.id) - WATCH_URL_ORDER.indexOf(b.id),
  );
  const uniqueUrls: string[] = [];
  for (const p of sorted) {
    const clean = p.adUrl?.trim() || '';
    if (p.enabled && /^https?:\/\//i.test(clean) && !uniqueUrls.includes(clean)) {
      uniqueUrls.push(clean);
    }
  }
  return uniqueUrls.length > 0 ? uniqueUrls : FALLBACK_DIRECT_AD_URLS;
}

export function useDirectAdUrl(): string {
  return useDirectAdUrls()[0];
}

type WatchStripStatus = 'idle' | 'counting' | 'completed' | 'forfeited';

interface WatchAdContextValue {
  directAdUrl: string;
  status: WatchStripStatus;
  elapsedSec: number;
  secondsRemaining: number;
  sessionEarnedViews: number;
  startDirectAdWatch: () => void;
  dismissStrip: () => void;
}

const WatchAdContext = createContext<WatchAdContextValue | null>(null);

export function useWatchAd(): WatchAdContextValue {
  const ctx = useContext(WatchAdContext);
  if (!ctx) {
    throw new Error('useWatchAd must be used inside WatchAdProvider');
  }
  return ctx;
}

export function useOptionalWatchAd(): WatchAdContextValue | null {
  return useContext(WatchAdContext);
}

interface WatchStartResponse {
  watchSessionId: string;
  quota: UserViewQuota;
}

interface WatchHeartbeatResponse {
  ok: boolean;
  forfeited?: boolean;
  creditedSeconds: number;
  totalSessionViews: number;
  adFinished?: boolean;
  quota: UserViewQuota;
}

interface WatchCompleteResponse {
  ok: boolean;
  forfeited?: boolean;
  viewsAdded: number;
  totalSessionViews?: number;
  creditedSeconds: number;
  quota: UserViewQuota;
}

export const WatchAdProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const directAdUrls = useDirectAdUrls();
  const [rotationIndex, setRotationIndex] = useState<number>(0);
  const directAdUrl = directAdUrls[rotationIndex % Math.max(1, directAdUrls.length)] || FALLBACK_DIRECT_AD_URLS[0];
  const [status, setStatus] = useState<WatchStripStatus>('idle');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [sessionEarnedViews, setSessionEarnedViews] = useState<number>(0);

  const statusRef = useRef<WatchStripStatus>('idle');
  const sessionIdRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(0);
  const leftAppRef = useRef<boolean>(false);
  const pendingForfeitRef = useRef<boolean>(false);
  const heartbeatInFlightRef = useRef<boolean>(false);
  const lastSyncedViewsRef = useRef<number>(0);
  const rotationIndexRef = useRef<number>(0);

  const setStripStatus = useCallback((next: WatchStripStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const forfeitActiveWatch = useCallback(
    async (wallSec: number) => {
      if (statusRef.current !== 'counting') return;
      setStripStatus('forfeited');
      setElapsedSec(wallSec);
      setSessionEarnedViews(0);
      lastSyncedViewsRef.current = 0;
      const currentId = sessionIdRef.current;
      sessionIdRef.current = null;
      if (!currentId) {
        pendingForfeitRef.current = true;
        return;
      }
      try {
        await apiFetch('/api/v1/ads/watch/forfeit', {
          method: 'POST',
          body: JSON.stringify({ watchSessionId: currentId }),
        });
      } catch {
        // Ignore network errors while ensuring local zero-view forfeit state
      } finally {
        void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
        void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      }
    },
    [queryClient, setStripStatus],
  );

  const syncHeartbeat = useCallback(
    async (sessionId: string): Promise<WatchHeartbeatResponse | null> => {
      if (!sessionId || heartbeatInFlightRef.current || statusRef.current !== 'counting') return null;
      heartbeatInFlightRef.current = true;
      try {
        const res = await apiFetch<WatchHeartbeatResponse>('/api/v1/ads/watch/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ watchSessionId: sessionId }),
        });
        if (res.forfeited) {
          setStripStatus('forfeited');
          setSessionEarnedViews(0);
          lastSyncedViewsRef.current = 0;
          sessionIdRef.current = null;
          return res;
        }
        if (sessionIdRef.current === sessionId && statusRef.current === 'counting') {
          setElapsedSec(res.creditedSeconds);
          const totalViews = res.totalSessionViews ?? calculateWatchViewsForSeconds(res.creditedSeconds);
          lastSyncedViewsRef.current = Math.max(lastSyncedViewsRef.current, totalViews);
          setSessionEarnedViews(totalViews);
          void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
          void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
        }
        return res;
      } catch {
        return null;
      } finally {
        heartbeatInFlightRef.current = false;
      }
    },
    [queryClient, setStripStatus],
  );

  const finalizeCompletedWatch = useCallback(
    async (wallSec: number) => {
      if (statusRef.current !== 'counting') return;
      const currentId = sessionIdRef.current;
      const finalSec = Math.max(REQUIRED_WAIT_SEC, wallSec);
      const expectedTotal = calculateWatchViewsForSeconds(finalSec);
      setStripStatus('completed');
      setElapsedSec(finalSec);
      setSessionEarnedViews(Math.max(lastSyncedViewsRef.current, expectedTotal));
      if (!currentId) return;
      sessionIdRef.current = null;
      try {
        const res = await apiFetch<WatchCompleteResponse>('/api/v1/ads/watch/complete', {
          method: 'POST',
          body: JSON.stringify({ watchSessionId: currentId }),
        });
        if (res.forfeited) {
          setStripStatus('forfeited');
          setSessionEarnedViews(0);
          lastSyncedViewsRef.current = 0;
        } else {
          const total = res.totalSessionViews ?? Math.max(expectedTotal, lastSyncedViewsRef.current + res.viewsAdded);
          lastSyncedViewsRef.current = total;
          setSessionEarnedViews(total);
        }
      } catch {
        setSessionEarnedViews(Math.max(lastSyncedViewsRef.current, expectedTotal));
      } finally {
        void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
        void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
      }
    },
    [queryClient, setStripStatus],
  );

  const startDirectAdWatch = useCallback(() => {
    const now = Date.now();
    const currentStep = rotationIndexRef.current;
    rotationIndexRef.current = currentStep + 1;
    setRotationIndex(currentStep + 1);
    startedAtRef.current = now;
    leftAppRef.current = false;
    pendingForfeitRef.current = false;
    heartbeatInFlightRef.current = false;
    lastSyncedViewsRef.current = 0;
    sessionIdRef.current = null;
    setElapsedSec(0);
    setSessionEarnedViews(0);
    setStripStatus('counting');

    void apiFetch<WatchStartResponse>('/api/v1/ads/watch/start', {
      method: 'POST',
      body: JSON.stringify({ durationSec: REQUIRED_WAIT_SEC, rotationStep: currentStep }),
    })
      .then((res) => {
        if (pendingForfeitRef.current || statusRef.current === 'forfeited') {
          pendingForfeitRef.current = false;
          void apiFetch('/api/v1/ads/watch/forfeit', {
            method: 'POST',
            body: JSON.stringify({ watchSessionId: res.watchSessionId }),
          })
            .then(() => {
              void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
              void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
            })
            .catch(() => {});
          return;
        }
        sessionIdRef.current = res.watchSessionId;
        void apiFetch('/api/v1/ads/watch/click', {
          method: 'POST',
          body: JSON.stringify({ watchSessionId: res.watchSessionId }),
        }).catch(() => {});
      })
      .catch(() => {
        // Keep top line reactive even if network is transiently slow
      });
  }, [queryClient, setStripStatus]);

  useEffect(() => {
    if (status !== 'counting') return;

    const markLeft = () => {
      if (Date.now() - startedAtRef.current >= 40) {
        leftAppRef.current = true;
      }
    };

    const handleReturnCheck = () => {
      if (statusRef.current !== 'counting') return;
      if (document.visibilityState !== 'visible') return;
      if (!leftAppRef.current) return;
      const wallSec = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
      if (wallSec < REQUIRED_WAIT_SEC) {
        void forfeitActiveWatch(wallSec);
      } else {
        void finalizeCompletedWatch(wallSec);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markLeft();
      } else if (document.visibilityState === 'visible') {
        handleReturnCheck();
      }
    };

    const timer = setInterval(() => {
      if (statusRef.current !== 'counting') return;
      const wallSec = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setElapsedSec(wallSec);

      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        markLeft();
      } else if (leftAppRef.current && document.visibilityState === 'visible' && document.hasFocus()) {
        handleReturnCheck();
        return;
      }

      const projectedViews = calculateWatchViewsForSeconds(wallSec);
      setSessionEarnedViews(projectedViews);
      if (projectedViews > lastSyncedViewsRef.current && sessionIdRef.current) {
        void syncHeartbeat(sessionIdRef.current);
      }
    }, 1000);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', markLeft);
    window.addEventListener('focus', handleReturnCheck);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', markLeft);
      window.removeEventListener('focus', handleReturnCheck);
    };
  }, [status, forfeitActiveWatch, finalizeCompletedWatch, syncHeartbeat]);

  const dismissStrip = useCallback(() => {
    setStripStatus('idle');
    setElapsedSec(0);
    setSessionEarnedViews(0);
    lastSyncedViewsRef.current = 0;
    sessionIdRef.current = null;
    pendingForfeitRef.current = false;
  }, [setStripStatus]);

  const secondsRemaining = Math.max(0, REQUIRED_WAIT_SEC - elapsedSec);

  return (
    <WatchAdContext.Provider
      value={{
        directAdUrl,
        status,
        elapsedSec,
        secondsRemaining,
        sessionEarnedViews,
        startDirectAdWatch,
        dismissStrip,
      }}
    >
      {children}
    </WatchAdContext.Provider>
  );
};

export const TopWatchAdStrip: React.FC = () => {
  const { status, elapsedSec, secondsRemaining, sessionEarnedViews, dismissStrip } = useWatchAd();

  if (status === 'idle') return null;

  const isCounting = status === 'counting';
  const timerDone = elapsedSec >= REQUIRED_WAIT_SEC;
  const isCompleted = status === 'completed';
  const isForfeited = status === 'forfeited';

  const toneClass = isForfeited
    ? 'bg-[var(--tn-danger)]/15 border-[var(--tn-danger)]/40 text-[var(--tn-danger)]'
    : isCompleted || (isCounting && timerDone)
    ? 'bg-[var(--tn-success)]/15 border-[var(--tn-success)]/40 text-[var(--tn-success)]'
    : 'bg-[var(--tn-warning)]/15 border-[var(--tn-warning)]/40 text-[var(--tn-warning)]';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`px-3 sm:px-6 py-1.5 border-b text-xs font-medium flex items-center justify-between gap-2 shrink-0 ${toneClass}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {isForfeited ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        ) : isCompleted || timerDone ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Clock className="w-3.5 h-3.5 shrink-0 animate-pulse" />
        )}
        <span className="truncate font-mono tabular-nums">
          {isForfeited
            ? `Returned before 15s (${elapsedSec}s) — 0 Views earned (stay 15s=+500, 30s=+1,000, 60s=+2,000)`
            : isCompleted
            ? `Completed ${elapsedSec}s — +${(sessionEarnedViews || VIEWS_PER_AD_WATCH).toLocaleString()} Views credited! Watch again anytime.`
            : timerDone
            ? `${elapsedSec}s (+${(sessionEarnedViews || VIEWS_PER_AD_WATCH).toLocaleString()} Views earned) — keep staying: 20s=+600 · 30s=+1,000 · 60s=+2,000`
            : `Counting: ${secondsRemaining}s left for +500 Views (stay longer: 20s=+600 · 30s=+1,000 · 60s=+2,000)`}
        </span>
      </div>

      {!isCounting && (
        <button
          type="button"
          onClick={dismissStrip}
          aria-label="Dismiss timer notice"
          className="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-black/15 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
