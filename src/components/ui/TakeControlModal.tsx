import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Hand,
  Laptop,
  Maximize2,
  Minimize2,
  MousePointerClick,
  RefreshCw,
  Smartphone,
  Tablet,
  Unlock,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, normalizeUrlInput } from '../../lib/api';
import type { DeviceProfile, QaSessionSlot } from '../../types';

const COUNTRY_OPTIONS = [
  { code: 'PK', label: 'PK · Pakistan' },
  { code: 'AU', label: 'AU · Australia' },
  { code: 'US', label: 'US · United States' },
  { code: 'GB', label: 'GB · United Kingdom' },
  { code: 'CA', label: 'CA · Canada' },
  { code: 'CH', label: 'CH · Switzerland' },
  { code: 'DE', label: 'DE · Germany' },
  { code: 'FR', label: 'FR · France' },
  { code: 'ES', label: 'ES · Spain' },
  { code: 'JP', label: 'JP · Japan' },
  { code: 'NL', label: 'NL · Netherlands' },
  { code: 'SG', label: 'SG · Singapore' },
];

function parseViewportDimensions(viewport?: string, os?: string): { width: number; height: number } {
  if (viewport) {
    const match = /^(\d{3,4})\s*[x×]\s*(\d{3,4})$/i.exec(viewport.trim());
    if (match) {
      return {
        width: Math.max(320, Math.min(2560, Number(match[1]))),
        height: Math.max(480, Math.min(1800, Number(match[2]))),
      };
    }
  }
  const isMobile = os === 'iOS' || os === 'Android';
  return isMobile ? { width: 390, height: 844 } : { width: 1280, height: 760 };
}

interface TakeControlModalProps {
  slot: QaSessionSlot;
  activeSiteId: string;
  devices: DeviceProfile[];
  onClose: () => void;
  onSlotUpdated: (slot: QaSessionSlot) => void;
}

export const TakeControlModal: React.FC<TakeControlModalProps> = ({
  slot,
  activeSiteId,
  devices,
  onClose,
  onSlotUpdated,
}) => {
  const [urlInput, setUrlInput] = useState(slot.targetUrl);
  const [selectedCountry, setSelectedCountry] = useState(slot.countryCode || 'PK');
  const [exactOneToOne, setExactOneToOne] = useState(false);
  const [mode, setMode] = useState<'live' | 'chromium'>(slot.iframeAllowed === false ? 'chromium' : 'live');
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const latestBlobRef = React.useRef<string | null>(null);
  const [windowBounds, setWindowBounds] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    setUrlInput(slot.targetUrl);
    setSelectedCountry(slot.countryCode);
  }, [slot.targetUrl, slot.countryCode]);

  useEffect(() => {
    const onResize = () => {
      setWindowBounds({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!slot.snapshotVersion) return;
    let active = true;
    let objectUrl: string | null = null;
    const token = getAuthToken();
    void fetch(`/api/v1/sessions/snapshot/${slot.slotIndex}?v=${slot.snapshotVersion}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        latestBlobRef.current = objectUrl;
        setSnapshotUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return objectUrl;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [slot.slotIndex, slot.snapshotVersion]);

  useEffect(() => {
    return () => {
      if (latestBlobRef.current) {
        URL.revokeObjectURL(latestBlobRef.current);
        latestBlobRef.current = null;
      }
    };
  }, []);

  const currentDevice = useMemo(
    () =>
      devices.find((d) => `${d.brand} ${d.model}` === slot.deviceLabel) ??
      devices[0],
    [devices, slot.deviceLabel],
  );

  const dims = parseViewportDimensions(slot.viewport ?? currentDevice?.viewport, slot.os);
  const isCompactScreen = windowBounds.w < 640;
  const maxStageW = Math.max(240, windowBounds.w - (isCompactScreen ? 40 : 96));
  const maxStageH = Math.max(260, windowBounds.h - (isCompactScreen ? 290 : 250));
  const fitScale = Math.min(1, maxStageW / dims.width, maxStageH / dims.height);
  const activeScale = exactOneToOne ? 1 : fitScale;

  const isVideoSlot = Boolean(slot.noScroll || slot.urlType === 'video_link');
  const safeHref = /^https?:\/\//i.test(slot.targetUrl) ? slot.targetUrl : '#';

  const applyTakeControlPatch = async (patch: {
    enabled: boolean;
    deviceId?: string;
    url?: string;
    countryCode?: string;
  }) => {
    setBusy(true);
    setStatusError(null);
    try {
      const res = await apiFetch<{ slot: QaSessionSlot }>('/api/v1/sessions/take-control', {
        method: 'POST',
        body: JSON.stringify({
          slotIndex: slot.slotIndex,
          siteId: activeSiteId,
          ...patch,
        }),
      });
      onSlotUpdated(res.slot);
      if (!patch.enabled) {
        onClose();
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to update control state');
    } finally {
      setBusy(false);
    }
  };

  const runControlAction = async (payload: {
    action: 'snapshot' | 'goto' | 'click' | 'scroll' | 'reload';
    url?: string;
    xPct?: number;
    yPct?: number;
    deltaY?: number;
  }) => {
    setBusy(true);
    setStatusError(null);
    try {
      const res = await apiFetch<{ ok: boolean; slot: QaSessionSlot }>('/api/v1/sessions/control-action', {
        method: 'POST',
        body: JSON.stringify({
          slotIndex: slot.slotIndex,
          ...payload,
        }),
      });
      onSlotUpdated(res.slot);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Action blocked or failed');
    } finally {
      setBusy(false);
    }
  };

  const handleChromiumClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / rect.width));
    const yPct = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / rect.height));
    void runControlAction({ action: 'click', xPct, yPct });
  };

  const DeviceIcon =
    currentDevice?.category === 'tablet'
      ? Tablet
      : currentDevice?.category === 'desktop'
      ? Laptop
      : Smartphone;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col p-3 sm:p-5 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Take Control Device Browser"
    >
      {/* Top Interactive Browser Control Bar */}
      <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-3 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--tn-success)]/15 border border-[var(--tn-success)]/50 text-[var(--tn-success)] text-xs font-semibold">
              <Hand className="w-3.5 h-3.5" />
              Take Control · Tab #{slot.slotIndex}
            </span>
            <DeviceIcon className="w-4 h-4 text-[var(--tn-primary)] shrink-0" />
            <span className="text-xs font-mono text-[var(--tn-text)]">
              {dims.width} × {dims.height} px ({slot.dpr ?? 1}x DPR · {slot.os})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setExactOneToOne((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs font-mono hover:border-[var(--tn-primary)]"
              title="Toggle between Fit-to-Window scaling and exact 1:1 device pixel size"
            >
              {exactOneToOne ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {exactOneToOne ? 'Exact 1:1 Size' : `Fit (${Math.round(activeScale * 100)}%)`}
            </button>

            <button
              type="button"
              onClick={() => setMode((m) => (m === 'live' ? 'chromium' : 'live'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--tn-accent)]/50 bg-[var(--tn-surface-2)] text-xs font-medium text-[var(--tn-accent)]"
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              {mode === 'live' ? 'Mode: Live Browser' : 'Mode: Remote Chromium'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void applyTakeControlPatch({ enabled: false })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold hover:opacity-90"
            >
              <Unlock className="w-3.5 h-3.5" />
              Release Control
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Minimize Take Control Window"
              className="p-1.5 rounded-md border border-[var(--tn-border)] text-[var(--tn-muted)] hover:text-[var(--tn-text)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Device Model Selector + Country Selector + URL Address Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
          <select
            value={currentDevice?.id ?? ''}
            onChange={(e) => {
              void applyTakeControlPatch({ enabled: true, deviceId: e.target.value });
            }}
            aria-label="Select device model and exact viewport size"
            className="lg:col-span-4 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs"
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.brand} {d.model} · {d.viewport} ({d.os} / {d.browser})
              </option>
            ))}
          </select>

          <select
            value={selectedCountry}
            onChange={(e) => {
              const cc = e.target.value;
              setSelectedCountry(cc);
              void applyTakeControlPatch({ enabled: true, countryCode: cc });
            }}
            aria-label="Select country location"
            className="lg:col-span-2 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-2.5 text-xs font-mono"
          >
            {COUNTRY_OPTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const normalized = normalizeUrlInput(urlInput);
              if (!normalized) return;
              setUrlInput(normalized);
              void runControlAction({ action: 'goto', url: normalized });
            }}
            className="lg:col-span-6 flex items-center gap-1.5"
          >
            <input
              type="text"
              inputMode="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://yoursite.com/..."
              aria-label="Manual browser address bar"
              className="flex-1 h-9 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] px-3 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={busy}
              className="h-9 px-3 rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold"
            >
              Go
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runControlAction({ action: 'reload' })}
              aria-label="Reload current URL"
              className="h-9 px-2.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            </button>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-2.5 rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-xs inline-flex items-center gap-1 text-[var(--tn-primary)]"
              title="Open in new external tab"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </form>
        </div>

        {statusError && (
          <div className="text-xs text-[var(--tn-danger)] bg-[var(--tn-danger)]/10 border border-[var(--tn-danger)]/30 rounded-md px-3 py-1.5">
            {statusError}
          </div>
        )}
      </div>

      {/* Exact Device Viewport Container */}
      <div className="flex-1 overflow-auto flex items-center justify-center p-4">
        <div
          className="relative shrink-0 rounded-2xl border-4 border-[var(--tn-border)] bg-black shadow-2xl overflow-hidden transition-all duration-200"
          style={{
            width: `${Math.round(dims.width * activeScale)}px`,
            height: `${Math.round(dims.height * activeScale)}px`,
          }}
        >
          <div
            className="origin-top-left bg-white"
            style={{
              width: `${dims.width}px`,
              height: `${dims.height}px`,
              transform: `scale(${activeScale})`,
            }}
          >
            {mode === 'chromium' && snapshotUrl ? (
              <div className="w-full h-full relative bg-black">
                <img
                  src={snapshotUrl}
                  alt={`Interactive Chromium screen (${dims.width}x${dims.height})`}
                  onClick={handleChromiumClick}
                  className="w-full h-full object-contain object-top cursor-crosshair select-none"
                />
                <div className="absolute bottom-3 right-3 flex items-center gap-1.5 bg-black/80 border border-white/20 rounded-lg p-1.5 text-white text-xs">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runControlAction({ action: 'scroll', deltaY: -400 })}
                    className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 inline-flex items-center gap-1"
                  >
                    <ArrowUp className="w-3 h-3" /> Up
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runControlAction({ action: 'scroll', deltaY: 400 })}
                    className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 inline-flex items-center gap-1"
                  >
                    <ArrowDown className="w-3 h-3" /> Down
                  </button>
                </div>
              </div>
            ) : isVideoSlot && slot.isDirectVideoFile && safeHref !== '#' ? (
              <video
                key={`ctrl-vid-${slot.slotIndex}-${safeHref}-${reloadNonce}`}
                src={safeHref}
                autoPlay
                controls
                playsInline
                className="w-full h-full object-contain bg-black"
              />
            ) : isVideoSlot && slot.embedUrl ? (
              <iframe
                key={`ctrl-embed-${slot.slotIndex}-${slot.embedUrl}-${reloadNonce}`}
                src={slot.embedUrl}
                title={`Take Control Video (${dims.width}x${dims.height})`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                className="w-full h-full border-0 bg-black"
              />
            ) : safeHref !== '#' ? (
              <iframe
                key={`ctrl-iframe-${slot.slotIndex}-${slot.targetUrl}-${reloadNonce}`}
                src={safeHref}
                title={`Take Control Browser (${dims.width}x${dims.height})`}
                sandbox="allow-scripts allow-forms allow-popups allow-same-origin"
                referrerPolicy="no-referrer-when-downgrade"
                className="w-full h-full border-0 bg-white"
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};
