import { apiFetch } from './api';

export interface SpeedScaleResult {
  speedMbps: number;
  latencyMs: number;
  recommendedTabs: number;
  recommendedWorkers: number;
  tierLabel: string;
  concurrentTabs: number;
  autoScaleBySpeed: boolean;
}

/**
 * Measures real live internet latency (/health RTT) and download throughput
 * (/api/v1/diagnostics/speed-probe), blends with browser NetworkInformation downlink
 * and device hardware hints, and calibrates concurrentTabs + parallel workers safely.
 */
export async function measureAndAutoScaleSpeed(applyToConfig = true): Promise<SpeedScaleResult> {
  // 1. Measure RTT latency
  const pingStart = performance.now();
  await fetch('/health', { cache: 'no-store' });
  const latencyMs = Math.max(5, Math.round(performance.now() - pingStart));

  // 2. Measure live payload download throughput (128 KB binary buffer)
  const dlStart = performance.now();
  const res = await fetch(`/api/v1/diagnostics/speed-probe?bytes=131072&t=${Date.now()}`, {
    cache: 'no-store',
  });
  const buf = await res.arrayBuffer();
  const elapsedSec = Math.max(0.015, (performance.now() - dlStart) / 1000);
  const measuredMbps = (buf.byteLength * 8) / (elapsedSec * 1_000_000);

  // Check browser NetworkInformation API and hardware hints if exposed
  const navAny = navigator as Navigator & {
    connection?: { downlink?: number };
    deviceMemory?: number;
  };
  const browserDownlink =
    typeof navAny.connection?.downlink === 'number' && navAny.connection.downlink > 0
      ? navAny.connection.downlink
      : null;
  const deviceMemoryGb = typeof navAny.deviceMemory === 'number' ? navAny.deviceMemory : undefined;
  const hardwareConcurrency =
    typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined;
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

  // Use measured speed bounded gently when browser reports downlink constraint
  const effectiveMbps = browserDownlink
    ? Math.min(measuredMbps, Math.max(browserDownlink * 4, 15))
    : Math.min(measuredMbps, 250);

  return apiFetch<SpeedScaleResult>('/api/v1/diagnostics/speed-scale', {
    method: 'POST',
    body: JSON.stringify({
      speedMbps: Math.max(0.5, Math.round(effectiveMbps * 10) / 10),
      latencyMs,
      applyToConfig,
      deviceMemoryGb,
      hardwareConcurrency,
      isMobile,
    }),
  });
}
