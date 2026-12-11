import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, Globe, Hand, Lock, Monitor, MousePointerClick, Radio, Smartphone } from 'lucide-react';
import { getAuthToken } from '../../lib/api';
import type { QaSessionSlot } from '../../types';

interface MiniBrowserScreenProps {
  slot: QaSessionSlot;
  compact?: boolean;
  headlessMode?: boolean;
  slotIndexOffset?: number;
  totalSlots?: number;
  onTakeControl?: (slot: QaSessionSlot) => void;
}

export const MiniBrowserScreen: React.FC<MiniBrowserScreenProps> = ({
  slot,
  compact = false,
  headlessMode = false,
  slotIndexOffset = 0,
  totalSlots = 1,
  onTakeControl,
}) => {
  const safeHref = /^https?:\/\//i.test(slot.targetUrl) ? slot.targetUrl : '#';
  const [viewMode, setViewMode] = useState<'live' | 'chromium' | 'qa'>(headlessMode ? 'qa' : 'live');
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [isNearViewport, setIsNearViewport] = useState<boolean>(true);
  const screenContainerRef = useRef<HTMLDivElement | null>(null);
  const latestBlobRef = useRef<string | null>(null);

  useEffect(() => {
    setIsNearViewport(true);
  }, [slot.slotIndex, totalSlots, slotIndexOffset]);

  useEffect(() => {
    if (!slot.snapshotVersion) return;
    let active = true;
    let objectUrl: string | null = null;
    const token = getAuthToken();

    void fetch(`/api/v1/sessions/snapshot/${slot.slotIndex}?v=${slot.snapshotVersion}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.blob();
      })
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

  const effectiveView = headlessMode
    ? 'qa'
    : viewMode === 'live' && slot.iframeAllowed === false && snapshotUrl
      ? 'chromium'
      : viewMode;

  const hostname = (() => {
    try {
      return new URL(slot.targetUrl).hostname;
    } catch {
      return slot.targetUrl;
    }
  })();
  const isMobile = slot.os === 'iOS' || slot.os === 'Android';
  const isVideoSlot = Boolean(slot.noScroll || slot.urlType === 'video_link');
  const scrollShiftPct = isVideoSlot ? 0 : Math.min(46, Math.round(slot.scrollPct * 0.46));
  const isCtaActive = slot.phase === 'Checking CTA' || slot.phase === 'Dwell Active' || slot.phase === 'Handling Step';
  const stepTone =
    slot.stepOutcome === 'rotated'
      ? 'text-[var(--tn-warning)]'
      : slot.stepOutcome === 'filled'
      ? 'text-[var(--tn-success)]'
      : 'text-[var(--tn-muted)]';

  const httpStatus = slot.lastHttpStatus ?? slot.probeStatus ?? 0;
  const httpTone = httpStatus >= 200 && httpStatus < 400 ? 'text-[var(--tn-success)]' : httpStatus > 0 ? 'text-[var(--tn-warning)]' : 'text-[var(--tn-muted)]';

  const cycleViewMode = () => {
    setViewMode((prev) => {
      if (prev === 'live') return snapshotUrl ? 'chromium' : 'qa';
      if (prev === 'chromium') return 'qa';
      return 'live';
    });
  };

  return (
    <div className="rounded-lg border border-[var(--tn-border)] bg-[var(--tn-bg)] overflow-hidden">
      {/* Mini Browser Window Chrome */}
      <div className="px-2.5 py-1.5 border-b border-[var(--tn-border)] bg-[var(--tn-surface)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isMobile ? (
            <Smartphone className="w-3 h-3 text-[var(--tn-accent)] shrink-0" />
          ) : (
            <Monitor className="w-3 h-3 text-[var(--tn-primary)] shrink-0" />
          )}
          <Lock className="w-2.5 h-2.5 text-[var(--tn-success)] shrink-0" />
          <span className="text-[10px] font-mono text-[var(--tn-muted)] truncate">{hostname}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono">
          {onTakeControl && (
            <button
              type="button"
              onClick={() => onTakeControl(slot)}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-semibold transition-colors ${
                slot.manualControl
                  ? 'border-[var(--tn-success)] bg-[var(--tn-success)] text-[#0B0F17]'
                  : 'border-[var(--tn-primary)]/60 bg-[var(--tn-primary)]/15 text-[var(--tn-primary)] hover:bg-[var(--tn-primary)]/25'
              }`}
              title={`Take interactive browser control (${slot.viewport ?? 'Device Size'})`}
            >
              <Hand className="w-2.5 h-2.5" />
              {slot.manualControl ? 'In Control' : 'Take Control'}
            </button>
          )}
          {!headlessMode && (
            <button
              type="button"
              onClick={cycleViewMode}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--tn-border)] bg-[var(--tn-surface-2)] text-[var(--tn-text)] hover:border-[var(--tn-accent)]"
              title="Switch between Live Tab, Chromium Render, and QA Telemetry"
            >
              <Eye className="w-2.5 h-2.5 text-[var(--tn-accent)]" />
              {effectiveView === 'live' ? 'Live' : effectiveView === 'chromium' ? 'Chromium' : 'QA'}
            </button>
          )}
          <span className={`${httpTone} tabular-nums`}>
            {httpStatus > 0 ? `HTTP ${httpStatus}` : 'Wait'}
            {slot.deliveredHttpHits ? ` · ${slot.deliveredHttpHits}✓` : ''}
          </span>
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            title="Open target URL in a full external browser tab"
            className="inline-flex items-center gap-0.5 text-[var(--tn-primary)] hover:underline"
          >
            Open
            <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      </div>

      {/* Live Target Webpage Tab, Real Chromium Render, OR QA Telemetry View */}
      <div
        ref={screenContainerRef}
        className={`relative overflow-hidden bg-[var(--tn-surface-2)] ${compact ? 'h-32' : 'h-44'}`}
      >
        {effectiveView === 'chromium' && snapshotUrl ? (
          <div className="w-full h-full relative bg-white">
            <img
              src={snapshotUrl}
              alt={`Chromium live capture of ${hostname}`}
              className="w-full h-full object-cover object-top"
            />
            <div className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-emerald-950/85 text-emerald-300 text-[9px] font-mono">
              Chromium JS · {slot.chromiumHits ?? 1}x
            </div>
            <div className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono inline-flex items-center gap-1">
              <Radio className="w-2.5 h-2.5 text-emerald-400" />
              {slot.countryCode} · {slot.browser}
            </div>
          </div>
        ) : effectiveView === 'live' && !isNearViewport ? (
          snapshotUrl ? (
            <div className="w-full h-full relative bg-white">
              <img
                src={snapshotUrl}
                alt={`Captured preview of ${hostname}`}
                className="w-full h-full object-cover object-top"
              />
              <div className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono inline-flex items-center gap-1">
                <Radio className="w-2.5 h-2.5 text-emerald-400" />
                {slot.countryCode} · {slot.browser}
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-3 text-center bg-[var(--tn-surface-2)]">
              <Globe className="w-4 h-4 text-[var(--tn-primary)]" />
              <div className="text-[11px] font-medium text-[var(--tn-text)] truncate max-w-full">
                {slot.probeTitle || hostname}
              </div>
              <button
                type="button"
                onClick={() => setIsNearViewport(true)}
                className="px-2 py-1 rounded border border-[var(--tn-primary)]/50 bg-[var(--tn-primary)]/15 text-[10px] font-semibold text-[var(--tn-primary)] hover:bg-[var(--tn-primary)]/25"
              >
                Show Live Screen Now
              </button>
            </div>
          )
        ) : effectiveView === 'live' && isVideoSlot && slot.isDirectVideoFile && safeHref !== '#' ? (
          <div className="w-full h-full relative bg-black">
            <video
              key={`${slot.slotIndex}-${safeHref}-${slot.cyclesCompleted}`}
              src={safeHref}
              autoPlay
              muted
              loop
              playsInline
              controls
              className="w-full h-full object-contain bg-black"
            />
            <div className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono inline-flex items-center gap-1">
              <Radio className="w-2.5 h-2.5 text-emerald-400" />
              {slot.appContext ?? slot.browser}
            </div>
          </div>
        ) : effectiveView === 'live' && isVideoSlot && slot.embedUrl ? (
          <div className="w-full h-full relative bg-black">
            <iframe
              key={`${slot.slotIndex}-${slot.embedUrl}-${slot.cyclesCompleted}`}
              src={slot.embedUrl}
              title={`Video Player #${slot.slotIndex} - ${slot.platform ?? hostname}`}
              loading="lazy"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              referrerPolicy="no-referrer-when-downgrade"
              className="w-full h-full border-0 bg-black"
            />
            <div className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono inline-flex items-center gap-1">
              <Radio className="w-2.5 h-2.5 text-emerald-400" />
              {slot.countryCode} · {slot.appContext ?? slot.browser}
            </div>
          </div>
        ) : effectiveView === 'live' && safeHref !== '#' ? (
          <div className="w-full h-full relative bg-white">
            <iframe
              key={`${slot.slotIndex}-${slot.targetUrl}-${slot.cyclesCompleted}`}
              src={safeHref}
              title={`Live Tab #${slot.slotIndex} - ${hostname}`}
              loading="lazy"
              sandbox="allow-scripts allow-forms allow-same-origin"
              referrerPolicy="no-referrer-when-downgrade"
              className="w-full h-full border-0 bg-white"
            />
            <div className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono inline-flex items-center gap-1">
              <Radio className="w-2.5 h-2.5 text-emerald-400" />
              {slot.countryCode} · {slot.appContext ?? slot.browser}
            </div>
            {slot.iframeAllowed === false && (
              <div className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-950/90 text-amber-200 text-[9px] font-mono">
                {slot.chromiumHits ? `Chromium JS Sent (${slot.chromiumHits}✓)` : 'Iframe blocked · Chromium routing'}
              </div>
            )}
          </div>
        ) : (
          <div
            className="p-2.5 space-y-2 transition-transform duration-500 ease-out will-change-transform"
            style={{ transform: `translateY(-${scrollShiftPct}%)` }}
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--tn-border)]/70">
              <div className="flex items-center gap-1.5 min-w-0">
                <Globe className="w-3 h-3 text-[var(--tn-primary)] shrink-0" />
                <span className="text-[10px] font-semibold text-[var(--tn-text)] truncate">
                  {slot.probeTitle || hostname}
                </span>
              </div>
              <span className="text-[9px] font-mono text-[var(--tn-muted)] shrink-0">
                {slot.contentRating === 'adult_18plus' ? `18+ · ${slot.countryCode}` : slot.countryCode}
              </span>
            </div>

            <p className="text-[10px] leading-snug text-[var(--tn-muted)] line-clamp-2">
              {slot.probeSnippet ||
                `Live ${slot.os} ${slot.browser} QA session active on ${hostname} via ${slot.proxyEndpoint}.`}
            </p>

            <div className="space-y-1.5 pt-0.5">
              <div className="h-1.5 w-11/12 rounded bg-[var(--tn-border)]/70" />
              <div className="h-1.5 w-3/4 rounded bg-[var(--tn-border)]/50" />
              <div className="pt-1 flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold transition-all ${
                    isCtaActive
                      ? 'bg-[var(--tn-success)] text-[#0B0F17] shadow-sm'
                      : 'bg-[var(--tn-primary)]/20 text-[var(--tn-primary)] border border-[var(--tn-primary)]/40'
                  }`}
                >
                  <MousePointerClick className="w-2.5 h-2.5" />
                  {slot.ctaText || 'Read More'}
                </span>
                <span className="text-[9px] font-mono text-[var(--tn-muted)] truncate">{slot.deviceLabel}</span>
              </div>
              <div className="h-1.5 w-5/6 rounded bg-[var(--tn-border)]/50" />
            </div>
          </div>
        )}

        {/* Bottom Mini-Screen Live Telemetry Strip */}
        <div className="absolute inset-x-0 bottom-0 px-2.5 py-1 bg-[var(--tn-surface)]/95 border-t border-[var(--tn-border)] space-y-0.5 text-[10px] font-mono tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--tn-accent)] truncate">
              {slot.phase} · Hits: {slot.deliveredHttpHits ?? 0}
              {slot.chromiumHits ? ` (${slot.chromiumHits} JS)` : ''}
              {slot.lastLatencyMs ? ` · ${slot.lastLatencyMs}ms` : ''}
            </span>
            <span className="text-[var(--tn-text)] font-semibold shrink-0">
              {isVideoSlot
                ? `Video ${slot.elapsedSec}s/${slot.dwellSec}s`
                : `${slot.elapsedSec}s / ${slot.dwellSec}s (${slot.scrollPct}%)`}
            </span>
          </div>
          {(slot.nextStepAction || (slot.adSlotsDetected ?? 0) > 0 || slot.verificationPromptDetected || slot.mediaDetected || slot.imageZoomed || (slot.safeClicksCount ?? 0) > 0) && (
            <div className="flex items-center justify-between gap-2 text-[9px]">
              <span className={`${stepTone} truncate`}>
                {slot.verificationPromptDetected
                  ? 'Human Check · Paused (Take Control)'
                  : slot.nextStepAction}
              </span>
              <span className="flex items-center gap-2 shrink-0">
                {(slot.imagesClickedCount ?? 0) > 0 && (
                  <span className="text-[var(--tn-success)] font-semibold">Pics: {slot.imagesClickedCount}✓</span>
                )}
                {slot.imageZoomed && (
                  <span className="text-[var(--tn-success)] font-semibold">Zoom 1.25x</span>
                )}
                {(slot.safeClicksCount ?? 0) > 0 && (
                  <span className="text-[var(--tn-accent)]">Safe Click: {slot.safeClicksCount}</span>
                )}
                {(slot.mediaDetected || isVideoSlot) && (
                  <span className={slot.mediaPlaying ? 'text-[var(--tn-success)] font-semibold' : 'text-[var(--tn-accent)]'}>
                    {slot.mediaPlaying
                      ? `${slot.platform && slot.platform !== 'Web' ? `${slot.platform} ` : ''}Playing${
                          slot.mediaCurrentTimeSec ? ` (${slot.mediaCurrentTimeSec}s)` : ''
                        }`
                      : 'Player Ready'}
                  </span>
                )}
                {(slot.adSlotsDetected ?? 0) > 0 && (
                  <span
                    className={
                      slot.adLayoutStatus === 'rendered'
                        ? 'text-[var(--tn-success)]'
                        : 'text-[var(--tn-warning)]'
                    }
                  >
                    Ads: {slot.adSlotsVisible ?? 0}/{slot.adSlotsDetected}
                  </span>
                )}
                {(slot.handledStepsCount ?? 0) > 0 && (
                  <span className="text-[var(--tn-muted)]">Steps: {slot.handledStepsCount}</span>
                )}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

