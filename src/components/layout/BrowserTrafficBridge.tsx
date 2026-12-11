import React, { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { QaRunnerState, TrafficRunnerConfig } from '../../types';

interface PendingBatchEntry {
  slotIndex: number;
  mode: 'iframe' | 'http_ping' | 'playwright';
  latencyMs?: number;
  hitsCount: number;
}

interface PendingBrowserJob {
  slotIndex: number;
  targetUrl: string;
  cycle: number;
}

/**
 * Dispatches real outbound HTTP visits directly from the user's browser across ALL
 * active open tabs (1 to 2,000+) using a continuous bounded worker pool and batched
 * confirmations so every selected tab generates real browser-side views without lag.
 */
export const BrowserTrafficBridge: React.FC = () => {
  const queryClient = useQueryClient();
  const lastDispatchedCycleRef = useRef<Map<number, number>>(new Map());
  const queuedKeysRef = useRef<Set<string>>(new Set());
  const pendingJobsRef = useRef<PendingBrowserJob[]>([]);
  const pendingBatchRef = useRef<Map<number, PendingBatchEntry>>(new Map());
  const flushingRef = useRef(false);
  const pumpingRef = useRef(false);
  const runnerStatusRef = useRef<string>('idle');

  const sessionsQuery = useQuery({
    queryKey: ['qa-sessions'],
    queryFn: () => apiFetch<{ runner: QaRunnerState; config: TrafficRunnerConfig }>('/api/v1/sessions'),
    refetchInterval: 2_500,
  });

  const runner = sessionsQuery.data?.runner;
  runnerStatusRef.current = runner?.status ?? 'idle';

  // Flush aggregated browser load confirmations every 2s in batches of up to 500
  useEffect(() => {
    if (!runner || runner.status !== 'running') {
      pendingBatchRef.current.clear();
      pendingJobsRef.current = [];
      queuedKeysRef.current.clear();
      return;
    }

    const flushTimer = setInterval(() => {
      if (flushingRef.current || pendingBatchRef.current.size === 0) return;
      const entries = Array.from(pendingBatchRef.current.values());
      const batch = entries.slice(0, 500);
      for (const item of batch) {
        pendingBatchRef.current.delete(item.slotIndex);
      }
      flushingRef.current = true;

      void apiFetch<{ ok: boolean; quotaExhausted?: boolean }>('/api/v1/sessions/confirm-browser-load', {
        method: 'POST',
        body: JSON.stringify({ batch }),
      })
        .then((res) => {
          void queryClient.invalidateQueries({ queryKey: ['watch-quota'] });
          if (res?.quotaExhausted) {
            pendingBatchRef.current.clear();
            pendingJobsRef.current = [];
            queuedKeysRef.current.clear();
            void queryClient.invalidateQueries({ queryKey: ['qa-sessions'] });
          }
        })
        .catch(() => {
          // Non-fatal: next tick continues reporting
        })
        .finally(() => {
          flushingRef.current = false;
        });
    }, 2_000);

    return () => clearInterval(flushTimer);
  }, [runner?.status]);

  useEffect(() => {
    if (!runner || runner.status !== 'running') {
      lastDispatchedCycleRef.current.clear();
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    const enqueueConfirmation = (slotIndex: number, latencyMs: number) => {
      const existing = pendingBatchRef.current.get(slotIndex);
      if (existing) {
        existing.hitsCount += 1;
        existing.latencyMs = latencyMs;
      } else {
        pendingBatchRef.current.set(slotIndex, {
          slotIndex,
          mode: 'http_ping',
          latencyMs,
          hitsCount: 1,
        });
      }
    };

    const slots = runner.activeSlots ?? [];
    for (const slot of slots) {
      if (!/^https?:\/\//i.test(slot.targetUrl)) continue;
      if (slot.targetUrl.includes('trafficnex.app')) continue;

      const lastCycle = lastDispatchedCycleRef.current.get(slot.slotIndex) ?? 0;
      if (slot.cyclesCompleted <= lastCycle) continue;

      const jobKey = `${slot.slotIndex}:${slot.cyclesCompleted}`;
      if (queuedKeysRef.current.has(jobKey)) continue;
      queuedKeysRef.current.add(jobKey);
      lastDispatchedCycleRef.current.set(slot.slotIndex, slot.cyclesCompleted);

      if (pendingJobsRef.current.length < 4000) {
        pendingJobsRef.current.push({
          slotIndex: slot.slotIndex,
          targetUrl: slot.targetUrl,
          cycle: slot.cyclesCompleted,
        });
      }
    }

    const pumpWorkers = async () => {
      if (pumpingRef.current) return;
      pumpingRef.current = true;
      try {
        const isMobileOrTablet = typeof window !== 'undefined' && window.innerWidth < 1024;
        const lowMem =
          typeof navigator !== 'undefined' &&
          typeof (navigator as unknown as { deviceMemory?: number }).deviceMemory === 'number' &&
          ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
        const workerCount = isMobileOrTablet || lowMem ? 12 : 32;

        const runWorker = async () => {
          while (runnerStatusRef.current === 'running') {
            const job = pendingJobsRef.current.shift();
            if (!job) break;
            queuedKeysRef.current.delete(`${job.slotIndex}:${job.cycle}`);
            const started = performance.now();
            try {
              await fetch(job.targetUrl, {
                method: 'GET',
                mode: 'no-cors',
                cache: 'no-store',
                credentials: 'omit',
                referrerPolicy: 'no-referrer-when-downgrade',
              });
              enqueueConfirmation(job.slotIndex, Math.round(performance.now() - started));
            } catch {
              // Ignore cross-origin abort/timeout cleanly and keep draining queue
            }
          }
        };

        const activeCount = Math.min(workerCount, Math.max(1, pendingJobsRef.current.length));
        await Promise.all(Array.from({ length: activeCount }, () => runWorker()));
      } finally {
        pumpingRef.current = false;
        if (runnerStatusRef.current === 'running' && pendingJobsRef.current.length > 0) {
          setTimeout(() => {
            void pumpWorkers();
          }, 150);
        }
      }
    };

    if (pendingJobsRef.current.length > 0) {
      void pumpWorkers();
    }
  }, [runner]);

  return null;
};
