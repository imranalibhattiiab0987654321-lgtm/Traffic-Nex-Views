import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Sparkles } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { AdPlacementId, AdPlacementSlot } from '../../types';
import { useOptionalWatchAd } from './WatchAdModal';

type AdUnitId = 'banner728' | 'banner300' | 'native' | 'banner320' | 'social' | 'popunder';

const DEFAULT_SOCIAL_SCRIPT = 'https://bauval.org/14/89e6489a11b608a0dbacc169b2bef437';
const DEFAULT_POPUNDER_SCRIPT = 'https://abscloud.org/1/40b8bcfecc19f90af3af901b79e2fece';
const DEFAULT_NATIVE_SCRIPT = 'https://bauval.org/21/bfd47ba45d92facd390e79e2f0e29ffc';
const DEFAULT_NATIVE_CONTAINER_ID = 'container-bfd47ba45d92facd390e79e2f0e29ffc';

function useMediaMatches(query: string, defaultMatches = true): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return defaultMatches;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

function buildAdFrameUrl(slot: AdPlacementSlot, ctx: string, version = '1', healNonce = 0): string {
  return `/api/v1/ads/frame/${encodeURIComponent(slot.id)}?ctx=${encodeURIComponent(ctx)}&v=${encodeURIComponent(version)}${healNonce > 0 ? `&heal=${healNonce}` : ''}`;
}

function extractScriptUrls(html?: string): string[] {
  if (!html) return [];
  const matches = html.matchAll(/<script[^>]+src=["']([^"']+)["'][^>]*>/gi);
  const urls: string[] = [];
  for (const m of matches) {
    const src = m[1]?.trim();
    if (src && /^https?:\/\//i.test(src) && !urls.includes(src)) {
      urls.push(src);
    }
  }
  return urls;
}

function injectScriptOnce(parent: HTMLElement, src: string) {
  if (typeof document === 'undefined') return;
  if (document.querySelector(`script[data-tn-ad-src="${CSS.escape(src)}"]`)) return;
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  s.setAttribute('data-cfasync', 'false');
  s.setAttribute('data-tn-ad-src', src);
  s.referrerPolicy = 'no-referrer-when-downgrade';
  parent.appendChild(s);
}

async function reportAdHealth(payload: {
  slotId: AdPlacementId;
  unitId: string;
  ctx: string;
  status: 'stalled' | 'recovered';
  attempt: number;
  detail?: string;
}): Promise<{ recommendedUnit?: string; freshTs?: number } | null> {
  try {
    return await apiFetch<{ recommendedUnit?: string; freshTs?: number }>('/api/v1/ads/health-report', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch {
    return null;
  }
}

/**
 * Mounts enabled Social Bar + Popunder external ad scripts once on document.body
 * so floating bar creatives and popunders function natively.
 */
export const GlobalAdScriptsHost: React.FC = () => {
  const { data } = useQuery({
    queryKey: ['public-ad-placements'],
    queryFn: () => apiFetch<{ placements: AdPlacementSlot[] }>('/api/v1/ads/placements'),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  useEffect(() => {
    const placements = data?.placements ?? [];
    if (placements.length === 0 || !document.body) return;

    const urls = new Set<string>();
    const socialSlot = placements.find((p) => p.id === 'slot_6_social_bar' && p.enabled);
    if (socialSlot) {
      for (const src of extractScriptUrls(socialSlot.scriptHtml)) {
        urls.add(src);
      }
      urls.add(DEFAULT_SOCIAL_SCRIPT);
      urls.add(DEFAULT_POPUNDER_SCRIPT);
    }

    const rewardPopunderActive = placements.some(
      (p) =>
        p.enabled &&
        (p.id === 'slot_7_watch_reward_1' || p.id === 'slot_10_watch_reward_4' || p.scriptHtml?.includes('40b8bcfecc19f90af3af901b79e2fece')),
    );
    if (rewardPopunderActive) {
      urls.add(DEFAULT_POPUNDER_SCRIPT);
    }

    for (const src of urls) {
      injectScriptOnce(document.body, src);
    }

    const verifyTimer = window.setTimeout(() => {
      if (!document.body) return;
      let missingOrBroken = 0;
      for (const src of urls) {
        const node = document.querySelector(`script[data-tn-ad-src="${CSS.escape(src)}"]`) as HTMLScriptElement | null;
        if (!node) {
          missingOrBroken += 1;
          const retry = document.createElement('script');
          retry.async = true;
          retry.src = `${src}${src.includes('?') ? '&' : '?'}heal=${Date.now()}`;
          retry.setAttribute('data-cfasync', 'false');
          retry.setAttribute('data-tn-ad-src', src);
          retry.referrerPolicy = 'no-referrer-when-downgrade';
          document.body.appendChild(retry);
        }
      }
      if (missingOrBroken > 0) {
        void reportAdHealth({
          slotId: 'slot_6_social_bar',
          unitId: 'social',
          ctx: 'global_social_popunder',
          status: 'stalled',
          attempt: 1,
          detail: 'global_script_reinjected',
        });
      }
    }, 4500);

    return () => window.clearTimeout(verifyTimer);
  }, [data]);

  return null;
};

/**
 * Renders a crisp, zero-blank sponsored partner backdrop underneath the live Adsterra iframe
 * so no ad slot EVER displays an empty gap while scripts load, rotate, or encounter temporary no-fill.
 */
const SponsoredBannerBackdrop: React.FC<{
  unitId: AdUnitId;
  fallbackUrl?: string;
  label?: string;
  onVisit?: () => void;
}> = ({ unitId, fallbackUrl, label, onVisit }) => {
  const safeHref =
    fallbackUrl && /^https?:\/\//i.test(fallbackUrl)
      ? fallbackUrl
      : 'https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009';
  const host = useMemo(() => {
    try {
      return new URL(safeHref).hostname.replace(/^www\./i, '');
    } catch {
      return 'partner-offer';
    }
  }, [safeHref]);

  const isTall = unitId === 'banner300' || unitId === 'native';

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer sponsored"
      onClick={() => onVisit?.()}
      className={`absolute inset-0 z-0 flex ${
        isTall ? 'flex-col justify-between p-3.5 text-center items-center' : 'items-center justify-between gap-2.5 px-3 py-1.5'
      } rounded-lg border border-sky-400/50 bg-gradient-to-r from-sky-50 via-amber-50/90 to-emerald-50 text-slate-900 hover:brightness-95 transition-all overflow-hidden`}
    >
      <div className={`flex items-center gap-2 min-w-0 ${isTall ? 'flex-col' : ''}`}>
        <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-500 to-emerald-500 text-white flex items-center justify-center shrink-0 shadow-sm">
          <Sparkles className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-extrabold text-slate-900 truncate">
            {label?.trim() || 'Featured Partner Offer'}
          </div>
          <div className="text-[10px] font-mono text-slate-600 truncate">
            Sponsored · {host}
          </div>
        </div>
      </div>
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-600 text-white text-[11px] font-bold whitespace-nowrap shrink-0 shadow-sm">
        Open Offer
        <ExternalLink className="w-3 h-3" />
      </span>
    </a>
  );
};

/**
 * Renders a single isolated Adsterra unit iframe monitored by an autonomous AI Ad Watchdog.
 * If an Adsterra script stalls or returns empty fill, it stays visually active with the
 * Sponsored Partner card and periodically re-arms Adsterra in the background without blanking.
 */
const LiveAdUnitFrame: React.FC<{
  slotId: AdPlacementId;
  unitId: AdUnitId;
  ctx: string;
  version: string;
  title: string;
  className: string;
  delayMs?: number;
  fallbackUrl?: string;
  fallbackLabel?: string;
  onVisit?: () => void;
}> = ({ slotId, unitId, ctx, version, title, className, delayMs = 0, fallbackUrl, fallbackLabel, onVisit }) => {
  const [ready, setReady] = useState(delayMs <= 0);
  const [activeUnit, setActiveUnit] = useState<AdUnitId>(unitId);
  const [healAttempt, setHealAttempt] = useState(0);
  const [healNonce, setHealNonce] = useState(0);
  const creativeLoadedRef = useRef(false);
  const healInFlightRef = useRef(false);
  const healAttemptRef = useRef(0);

  useEffect(() => {
    setActiveUnit(unitId);
    setHealAttempt(0);
    setHealNonce(0);
    creativeLoadedRef.current = false;
    healAttemptRef.current = 0;
  }, [unitId, version]);

  useEffect(() => {
    if (delayMs <= 0) {
      setReady(true);
      return;
    }
    const timer = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  useEffect(() => {
    if (!ready) return;

    const triggerHeal = async (reason: string, forceBackgroundRetry = false) => {
      if (creativeLoadedRef.current || healInFlightRef.current) return;
      if (!forceBackgroundRetry && healAttemptRef.current >= 2) return;
      healInFlightRef.current = true;
      const nextAttempt = healAttemptRef.current + 1;
      const res = await reportAdHealth({
        slotId,
        unitId: activeUnit,
        ctx,
        status: 'stalled',
        attempt: nextAttempt,
        detail: reason,
      });
      healInFlightRef.current = false;
      if (creativeLoadedRef.current) return;

      healAttemptRef.current = nextAttempt;
      setHealAttempt(nextAttempt);
      setHealNonce(res?.freshTs || Date.now());

      if (nextAttempt >= 2) {
        if (res?.recommendedUnit) {
          const nextUnit = res.recommendedUnit as AdUnitId;
          // Preserve horizontal geometry on leaderboard/320 slots
          if (unitId === 'banner728' && (nextUnit === 'banner728' || nextUnit === 'banner320')) {
            setActiveUnit(nextUnit);
          } else if (unitId !== 'banner728' && (nextUnit === 'banner728' || nextUnit === 'banner300' || nextUnit === 'banner320' || nextUnit === 'native')) {
            setActiveUnit(nextUnit);
          }
        }
        void reportAdHealth({
          slotId,
          unitId: activeUnit,
          ctx,
          status: 'recovered',
          attempt: nextAttempt,
          detail: 'sponsor_fallback_live',
        });
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as {
        type?: string;
        ctx?: string;
        slotId?: string;
        hasCreative?: boolean;
        finalCheck?: boolean;
      } | null;
      if (!payload || payload.type !== 'tn-ad-frame-status') return;
      if (payload.ctx !== ctx) return;

      if (payload.hasCreative) {
        const wasHealed = healAttemptRef.current > 0;
        creativeLoadedRef.current = true;
        if (wasHealed) {
          void reportAdHealth({
            slotId,
            unitId: activeUnit,
            ctx,
            status: 'recovered',
            attempt: healAttemptRef.current,
          });
        }
      } else if (payload.finalCheck && healAttemptRef.current < 2) {
        void triggerHeal('zero_visual_after_4_5s');
      }
    };

    window.addEventListener('message', onMessage);
    const watchdogTimer = window.setTimeout(() => {
      if (healAttemptRef.current < 2) {
        void triggerHeal('frame_heartbeat_timeout_6_5s');
      }
    }, 6500);

    // Continuous 15-Worker AI Ad Watchdog: every 15s quietly re-probes stalled units to restore external ad creatives while backdrop keeps 0s downtime
    const backgroundRecoveryTimer = window.setInterval(() => {
      if (!creativeLoadedRef.current && healAttemptRef.current >= 2) {
        void triggerHeal('periodic_ai_watchdog_reprobe', true);
      }
    }, 15_000);

    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(watchdogTimer);
      window.clearInterval(backgroundRecoveryTimer);
    };
  }, [ready, slotId, activeUnit, unitId, ctx, healAttempt]);

  return (
    <div className={`relative overflow-hidden rounded-lg ${className}`}>
      <SponsoredBannerBackdrop
        unitId={activeUnit}
        fallbackUrl={fallbackUrl}
        label={fallbackLabel}
        onVisit={onVisit}
      />
      {ready && (
        <iframe
          title={title}
          src={`/api/v1/ads/unit/${activeUnit}?ctx=${encodeURIComponent(ctx)}&v=${encodeURIComponent(version)}&heal=${healAttempt}&ts=${healNonce}`}
          referrerPolicy="no-referrer-when-downgrade"
          className="relative z-10 w-full h-full border-0 opacity-100 pointer-events-auto bg-transparent"
        />
      )}
    </div>
  );
};

/**
 * Mounts the Adsterra Native Banner container & async script once directly in visible page DOM,
 * and falls back cleanly to an isolated native frame via AI Ad Watchdog if SPA navigation stalls it.
 */
const NativeBannerHost: React.FC<{
  scriptHtml?: string;
  version: string;
  fallbackUrl?: string;
  fallbackLabel?: string;
  onVisit?: () => void;
}> = ({ scriptHtml, version, fallbackUrl, fallbackLabel, onVisit }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [useIsolatedNativeFrame, setUseIsolatedNativeFrame] = useState(false);

  const { containerId, scriptUrl } = useMemo(() => {
    const matchedContainer = scriptHtml?.match(/id=["'](container-[^"']+)["']/i)?.[1];
    const matchedScripts = extractScriptUrls(scriptHtml);
    return {
      containerId: matchedContainer || DEFAULT_NATIVE_CONTAINER_ID,
      scriptUrl: matchedScripts[0] || DEFAULT_NATIVE_SCRIPT,
    };
  }, [scriptHtml]);

  useEffect(() => {
    setUseIsolatedNativeFrame(false);
    const el = hostRef.current;
    if (!el) return;
    injectScriptOnce(el, scriptUrl);

    const verifyContainerVisual = () => {
      const container = document.getElementById(containerId);
      const hasVisual = Boolean(
        container && container.children.length > 0 && container.getBoundingClientRect().height >= 24,
      );
      if (!hasVisual) {
        void reportAdHealth({
          slotId: 'slot_3_native_feed',
          unitId: 'native',
          ctx: 'slot_3_native_feed',
          status: 'stalled',
          attempt: 1,
          detail: 'in_dom_native_container_empty',
        });
        setUseIsolatedNativeFrame(true);
      }
    };

    const checkTimer = window.setTimeout(verifyContainerVisual, 3500);
    const continuousTimer = window.setInterval(verifyContainerVisual, 15_000);

    return () => {
      window.clearTimeout(checkTimer);
      window.clearInterval(continuousTimer);
    };
  }, [scriptUrl, containerId, version]);

  if (useIsolatedNativeFrame) {
    return (
      <LiveAdUnitFrame
        slotId="slot_3_native_feed"
        unitId="native"
        ctx="slot_3_native_feed_heal"
        version={version}
        title="Sponsored Native Feed"
        fallbackUrl={fallbackUrl}
        fallbackLabel={fallbackLabel}
        onVisit={onVisit}
        className="w-full min-h-[116px] h-[160px] bg-transparent"
      />
    );
  }

  return (
    <div
      ref={hostRef}
      className="relative w-full min-h-[116px] rounded-lg border border-violet-400/30 bg-[var(--tn-surface-2)]/40 p-2 flex flex-col items-center justify-center overflow-hidden"
    >
      <SponsoredBannerBackdrop
        unitId="banner728"
        fallbackUrl={fallbackUrl}
        label={fallbackLabel}
        onVisit={onVisit}
      />
      <div
        id={containerId}
        className="relative z-10 w-full min-h-[100px] flex flex-wrap items-center justify-center gap-3 overflow-hidden"
      />
    </div>
  );
};

const DirectLinksShowcaseStrip: React.FC<{
  placements: AdPlacementSlot[];
  onVisit?: () => void;
}> = ({ placements, onVisit }) => {
  const uniqueOffers = useMemo(() => {
    const seenUrls = new Set<string>();
    const list: Array<{ slotId: AdPlacementId; url: string; label: string; host: string }> = [];
    for (const p of placements) {
      if (!p.enabled || !p.adUrl || !/^https?:\/\//i.test(p.adUrl.trim())) continue;
      const cleanUrl = p.adUrl.trim();
      if (seenUrls.has(cleanUrl)) continue;
      seenUrls.add(cleanUrl);
      let host = 'ad-partner';
      try {
        host = new URL(cleanUrl).hostname.replace(/^www\./i, '');
      } catch {
        host = 'ad-partner';
      }
      list.push({
        slotId: p.id,
        url: cleanUrl,
        label: p.buttonLabel?.trim() || 'Sponsored Ad',
        host,
      });
    }
    return list;
  }, [placements]);

  if (uniqueOffers.length === 0) return null;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 w-full">
      {uniqueOffers.map((offer) => (
        <a
          key={`${offer.slotId}-${offer.url}`}
          href={offer.url}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => {
            onVisit?.();
            void reportAdHealth({
              slotId: offer.slotId,
              unitId: 'direct_sponsor',
              ctx: 'sponsor_strip',
              status: 'recovered',
              attempt: 0,
            });
          }}
          className="group flex items-center gap-2 rounded-lg border border-sky-400/40 bg-[var(--tn-surface-2)]/85 hover:border-sky-400 hover:bg-[var(--tn-surface-2)] px-2.5 py-2 transition-all min-w-0"
        >
          <span className="px-1.5 py-1 rounded bg-sky-600 text-white text-[10px] font-mono font-bold uppercase shrink-0 shadow-sm">
            Ad
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold text-[var(--tn-text)] truncate group-hover:text-[var(--tn-accent)]">
              {offer.label}
            </div>
            <div className="text-[10px] font-mono text-[var(--tn-muted)] truncate">
              {offer.host}
            </div>
          </div>
          <ExternalLink className="w-3 h-3 text-[var(--tn-muted)] group-hover:text-[var(--tn-accent)] shrink-0" />
        </a>
      ))}
    </div>
  );
};

export const AdSlotRenderer: React.FC<{
  slotId: AdPlacementId;
  className?: string;
  compact?: boolean;
}> = ({ slotId, className = '', compact = false }) => {
  const watchAd = useOptionalWatchAd();
  const isTabletOrDesktop = useMediaMatches('(min-width: 768px)', true);
  const isLargeSidebarVisible = useMediaMatches('(min-width: 1024px)', true);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as { type?: string } | null;
      if (payload?.type === 'tn-ad-watch-start') {
        watchAd?.startDirectAdWatch();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [watchAd]);

  const { data } = useQuery({
    queryKey: ['public-ad-placements'],
    queryFn: () => apiFetch<{ placements: AdPlacementSlot[] }>('/api/v1/ads/placements'),
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const placements = data?.placements ?? [];
  const slot = placements.find((p) => p.id === slotId && p.enabled);
  if (!slot) return null;

  const hasScript = Boolean(slot.scriptHtml && slot.scriptHtml.trim().length > 0);
  const hasUrl = Boolean(slot.adUrl && /^https?:\/\//i.test(slot.adUrl.trim()));
  if (!hasScript && !hasUrl) return null;

  // Use content signature instead of updatedAt so background AI heals never cause endless frame reloads
  const contentSigRaw = `${slot.adUrl || ''}::${slot.scriptHtml || ''}::${slot.buttonLabel || ''}`;
  let contentHash = 0;
  for (let i = 0; i < contentSigRaw.length; i++) {
    contentHash = ((contentHash << 5) - contentHash + contentSigRaw.charCodeAt(i)) | 0;
  }
  const versionQuery = String(Math.abs(contentHash));

  if (compact && slot.id === 'slot_5_partner_button' && hasUrl) {
    return (
      <a
        href={slot.adUrl}
        target="_blank"
        rel="noopener noreferrer sponsored"
        onClick={() => {
          watchAd?.startDirectAdWatch();
          void reportAdHealth({
            slotId: slot.id,
            unitId: 'direct_sponsor',
            ctx: 'slot_5_compact',
            status: 'recovered',
            attempt: 0,
          });
        }}
        className={`inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-lg border border-sky-400 bg-sky-500 text-white text-xs font-bold hover:bg-sky-600 shadow-sm whitespace-nowrap shrink-0 ${className}`}
        title={slot.buttonLabel?.trim() || slot.name}
      >
        <Sparkles className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden md:inline">{slot.buttonLabel?.trim() || 'Partner Ad'}</span>
        <span className="md:hidden">Ad</span>
        <ExternalLink className="w-3 h-3 shrink-0" />
      </a>
    );
  }

  if (slot.id === 'slot_5_partner_button') {
    if (hasUrl && !hasScript) {
      return (
        <a
          href={slot.adUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => {
            watchAd?.startDirectAdWatch();
            void reportAdHealth({
              slotId: slot.id,
              unitId: 'direct_sponsor',
              ctx: 'slot_5_partner_button',
              status: 'recovered',
              attempt: 0,
            });
          }}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-sky-300 bg-gradient-to-r from-sky-50 via-white to-cyan-50 text-slate-900 text-xs font-bold hover:brightness-95 shadow-sm transition-all ${className}`}
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          <span>{slot.buttonLabel?.trim() || 'Featured Partner Offer'}</span>
          <ExternalLink className="w-3.5 h-3.5 text-sky-600 shrink-0" />
        </a>
      );
    }
    return (
      <div className={`rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] p-2 flex flex-col gap-2 ${className}`}>
        {hasScript && (
          <div className="relative w-[324px] max-w-full h-[64px] rounded-lg overflow-hidden">
            <SponsoredBannerBackdrop
              unitId="banner320"
              fallbackUrl={slot.adUrl}
              label={slot.buttonLabel || 'Sponsored Partner Offer'}
              onVisit={() => watchAd?.startDirectAdWatch()}
            />
            <iframe
              title={slot.name}
              src={buildAdFrameUrl(slot, 'slot_5_partner_button', versionQuery)}
              referrerPolicy="no-referrer-when-downgrade"
              className="relative z-10 w-full h-full border-0 bg-transparent opacity-100 pointer-events-auto"
            />
          </div>
        )}
        {hasUrl && (
          <a
            href={slot.adUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => {
              watchAd?.startDirectAdWatch();
              void reportAdHealth({
                slotId: slot.id,
                unitId: 'direct_sponsor',
                ctx: 'slot_5_partner_button',
                status: 'recovered',
                attempt: 0,
              });
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-sky-300 bg-gradient-to-r from-sky-50 via-white to-cyan-50 text-slate-900 text-xs font-bold hover:brightness-95 shadow-sm"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>{slot.buttonLabel?.trim() || 'Featured Partner Offer'}</span>
            <ExternalLink className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          </a>
        )}
      </div>
    );
  }

  if (slot.id === 'slot_6_social_bar') {
    if (!hasUrl) return null;
    return (
      <div
        className={`fixed bottom-20 sm:bottom-4 left-3 sm:left-4 z-30 max-w-[calc(100vw-24px)] flex flex-col items-start gap-1.5 ${className}`}
        aria-label="Sponsored notification bar"
      >
        <a
          href={slot.adUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => {
            watchAd?.startDirectAdWatch();
            void reportAdHealth({
              slotId: slot.id,
              unitId: 'social',
              ctx: 'slot_6_social_bar',
              status: 'recovered',
              attempt: 0,
            });
          }}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-sky-300 bg-white shadow-lg text-xs font-semibold text-slate-900 hover:border-sky-500 truncate max-w-full"
        >
          <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono uppercase shrink-0">Ad</span>
          <span className="truncate">{slot.buttonLabel?.trim() || 'Partner Highlight'}</span>
          <ExternalLink className="w-3.5 h-3.5 text-sky-600 shrink-0" />
        </a>
      </div>
    );
  }

  // Sidebar Card (slot_2_sidebar_card): Dedicated 300x250 zone on desktop (>=1024px) — zero duplicate zone collisions
  if (slot.id === 'slot_2_sidebar_card') {
    if (!isLargeSidebarVisible) return null;
    const isCustomScript = hasScript && !slot.scriptHtml?.includes('aee0a746f741b845c1b721e0d786e771');

    return (
      <div
        className={`rounded-xl border border-emerald-400/45 bg-[var(--tn-surface-2)] p-2 flex flex-col gap-2 ${className}`}
        aria-label="Sponsored sidebar ads"
      >
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wide text-[var(--tn-muted)] px-0.5">
          <span>Sponsored Partners</span>
          {hasUrl && (
            <a
              href={slot.adUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => watchAd?.startDirectAdWatch()}
              className="inline-flex items-center gap-1 text-[var(--tn-accent)] hover:underline normal-case font-sans font-semibold"
            >
              Visit
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        <div className="w-full h-[180px] rounded-lg border border-emerald-400/30 bg-transparent overflow-hidden flex justify-center">
          {isCustomScript ? (
            <div className="relative w-[304px] h-[256px] shrink-0 origin-top scale-[0.68] rounded-lg overflow-hidden">
              <SponsoredBannerBackdrop
                unitId="banner300"
                fallbackUrl={slot.adUrl}
                label={slot.buttonLabel || 'Sponsored Partner'}
                onVisit={() => watchAd?.startDirectAdWatch()}
              />
              <iframe
                title={`${slot.name} Custom`}
                src={buildAdFrameUrl(slot, 'slot_2_sidebar_card', versionQuery)}
                referrerPolicy="no-referrer-when-downgrade"
                className="relative z-10 w-full h-full border-0 opacity-100 pointer-events-auto bg-transparent"
              />
            </div>
          ) : (
            <LiveAdUnitFrame
              slotId={slot.id}
              unitId="banner300"
              ctx="slot_2_sidebar_card"
              version={versionQuery}
              title={`${slot.name} Primary`}
              delayMs={150}
              fallbackUrl={slot.adUrl}
              fallbackLabel={slot.buttonLabel || 'Sponsored Partner'}
              onVisit={() => watchAd?.startDirectAdWatch()}
              className="w-[304px] h-[256px] shrink-0 origin-top scale-[0.68] bg-transparent"
            />
          )}
        </div>
      </div>
    );
  }

  // Top Header Leaderboard (slot_1_top_banner):
  // Clean single-line Leaderboard (728x90 Desktop/Tablet, 320x50 Mobile) so it never duplicates banner300/native zones.
  if (slot.id === 'slot_1_top_banner') {
    const isCustomTop = hasScript && !slot.scriptHtml?.includes('fa1c901ba84ef24abe322853d61e3626');

    return (
      <div
        className={`w-full rounded-xl border border-sky-400/35 bg-[var(--tn-surface)] p-2.5 sm:p-3 flex flex-col gap-2 shadow-sm ${className}`}
        aria-label="Sponsored content"
      >
        <div className="w-full flex items-center justify-between text-[10px] font-mono uppercase tracking-wide text-[var(--tn-muted)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--tn-text)]">
            <Sparkles className="w-3.5 h-3.5 text-[var(--tn-accent)]" />
            Sponsored Partners
          </span>
          {hasUrl && (
            <a
              href={slot.adUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => watchAd?.startDirectAdWatch()}
              className="inline-flex items-center gap-1 text-[var(--tn-accent)] hover:underline normal-case font-sans font-semibold"
            >
              Visit Highlight
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        <div className="w-full flex justify-center overflow-hidden">
          {isCustomTop ? (
            <div className="relative w-full max-w-[736px] h-[108px] rounded-lg overflow-hidden">
              <SponsoredBannerBackdrop
                unitId="banner728"
                fallbackUrl={slot.adUrl}
                label={slot.buttonLabel || 'Sponsored Partner'}
                onVisit={() => watchAd?.startDirectAdWatch()}
              />
              <iframe
                title={`${slot.name} Custom`}
                src={buildAdFrameUrl(slot, 'slot_1_top_banner', versionQuery)}
                referrerPolicy="no-referrer-when-downgrade"
                className="relative z-10 w-full h-full border-0 rounded-lg opacity-100 pointer-events-auto bg-transparent"
              />
            </div>
          ) : isTabletOrDesktop ? (
            <LiveAdUnitFrame
              slotId={slot.id}
              unitId="banner728"
              ctx="slot_1_top_banner"
              version={versionQuery}
              title={`${slot.name} Desktop 728x90`}
              fallbackUrl={slot.adUrl}
              fallbackLabel={slot.buttonLabel || 'Top Featured Partner Offer'}
              onVisit={() => watchAd?.startDirectAdWatch()}
              className="w-[732px] max-w-full h-[96px] bg-transparent"
            />
          ) : (
            <LiveAdUnitFrame
              slotId={slot.id}
              unitId="banner320"
              ctx="slot_1_top_banner_m"
              version={versionQuery}
              title={`${slot.name} Mobile 320x50`}
              fallbackUrl={slot.adUrl}
              fallbackLabel={slot.buttonLabel || 'Featured Partner Offer'}
              onVisit={() => watchAd?.startDirectAdWatch()}
              className="w-[324px] max-w-full h-[56px] bg-transparent"
            />
          )}
        </div>

        <DirectLinksShowcaseStrip placements={placements} onVisit={() => watchAd?.startDirectAdWatch()} />
      </div>
    );
  }

  // Bottom Native Feed (slot_3_native_feed):
  // Dedicated in-DOM Native Multi-Card Showcase (4–5 sponsored partner boxes in a row) + Diverse Direct Partner Icons
  if (slot.id === 'slot_3_native_feed') {
    return (
      <div
        className={`w-full rounded-xl border border-violet-400/35 bg-[var(--tn-surface)] p-3 sm:p-3.5 flex flex-col gap-2.5 shadow-sm ${className}`}
        aria-label="Sponsored content"
      >
        <div className="w-full flex items-center justify-between text-[10px] font-mono uppercase tracking-wide text-[var(--tn-muted)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--tn-text)]">
            <Sparkles className="w-3.5 h-3.5 text-[var(--tn-accent)]" />
            Sponsored Partners
          </span>
          {hasUrl && (
            <a
              href={slot.adUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={() => watchAd?.startDirectAdWatch()}
              className="inline-flex items-center gap-1 text-[var(--tn-accent)] hover:underline normal-case font-sans font-semibold"
            >
              Visit Highlight
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        <NativeBannerHost
          scriptHtml={slot.scriptHtml}
          version={versionQuery}
          fallbackUrl={slot.adUrl}
          fallbackLabel={slot.buttonLabel || 'Sponsored Native Highlight'}
          onVisit={() => watchAd?.startDirectAdWatch()}
        />
        <DirectLinksShowcaseStrip placements={placements} onVisit={() => watchAd?.startDirectAdWatch()} />
      </div>
    );
  }

  // Watch / Runner Banner (slot_4_watch_banner):
  // Desktop (>=1024px, where sidebar owns banner300 & top owns banner728) -> dedicated banner320 strip.
  // Tablet/Mobile (<1024px, where sidebar is hidden) -> dedicated banner300 card.
  // Guarantees ZERO duplicate zone keys across every viewport!
  const isCustomWatch = hasScript && !slot.scriptHtml?.includes('3ad014a6ee031edff6f564469280f264');
  const watchUnitId: AdUnitId = isLargeSidebarVisible ? 'banner320' : 'banner300';

  return (
    <div
      className={`w-full rounded-xl border border-sky-400/35 bg-[var(--tn-surface)] p-2.5 sm:p-3 flex flex-col gap-2 shadow-sm ${className}`}
      aria-label="Sponsored content"
    >
      <div className="w-full flex items-center justify-between text-[10px] font-mono uppercase tracking-wide text-[var(--tn-muted)]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--tn-text)]">
          <Sparkles className="w-3.5 h-3.5 text-[var(--tn-accent)]" />
          Sponsored Partners
        </span>
        {hasUrl && (
          <a
            href={slot.adUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            onClick={() => watchAd?.startDirectAdWatch()}
            className="inline-flex items-center gap-1 text-[var(--tn-accent)] hover:underline normal-case font-sans font-semibold"
          >
            Watch Ad
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      <div className="w-full flex justify-center overflow-hidden">
        {isCustomWatch ? (
          <div className="relative w-full max-w-[736px] h-[108px] rounded-lg overflow-hidden">
            <SponsoredBannerBackdrop
              unitId={watchUnitId}
              fallbackUrl={slot.adUrl}
              label={slot.buttonLabel || 'Watch Sponsored Ad'}
              onVisit={() => watchAd?.startDirectAdWatch()}
            />
            <iframe
              title={`${slot.name} Custom`}
              src={buildAdFrameUrl(slot, 'slot_4_watch_banner', versionQuery)}
              referrerPolicy="no-referrer-when-downgrade"
              className="relative z-10 w-full h-full border-0 rounded-lg opacity-100 pointer-events-auto bg-transparent"
            />
          </div>
        ) : watchUnitId === 'banner320' ? (
          <LiveAdUnitFrame
            slotId={slot.id}
            unitId="banner320"
            ctx="slot_4_watch_banner_320"
            version={versionQuery}
            title={`${slot.name} 320x50`}
            delayMs={200}
            fallbackUrl={slot.adUrl}
            fallbackLabel={slot.buttonLabel || 'Sponsored Watch Offer'}
            onVisit={() => watchAd?.startDirectAdWatch()}
            className="w-[324px] max-w-full h-[56px] bg-transparent"
          />
        ) : (
          <LiveAdUnitFrame
            slotId={slot.id}
            unitId="banner300"
            ctx="slot_4_watch_banner_300"
            version={versionQuery}
            title={`${slot.name} 300x250`}
            delayMs={200}
            fallbackUrl={slot.adUrl}
            fallbackLabel={slot.buttonLabel || 'Sponsored Watch Offer'}
            onVisit={() => watchAd?.startDirectAdWatch()}
            className="w-[304px] max-w-full h-[256px] bg-transparent"
          />
        )}
      </div>

      {!compact && <DirectLinksShowcaseStrip placements={placements} onVisit={() => watchAd?.startDirectAdWatch()} />}
    </div>
  );
};
