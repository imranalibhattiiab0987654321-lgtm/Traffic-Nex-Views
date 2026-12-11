import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Browser } from 'playwright-core';
import { isBlockedAdNetworkUrl } from './policy.ts';
import { isBlockedIp, validateAndPinTarget } from './ssrf.ts';

const CANDIDATE_CHROMIUM_PATHS = [
  process.env.CHROMIUM_EXECUTABLE_PATH ?? '',
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

function discoverChromiumExecutable(): string | null {
  for (const p of CANDIDATE_CHROMIUM_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  try {
    const msRoot = '/ms-playwright';
    if (fs.existsSync(msRoot)) {
      for (const entry of fs.readdirSync(msRoot)) {
        const shellPath = path.join(msRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
        if (fs.existsSync(shellPath)) return shellPath;
        const chromePath = path.join(msRoot, entry, 'chrome-linux', 'chrome');
        if (fs.existsSync(chromePath)) return chromePath;
      }
    }
  } catch {
    // ignore scan error
  }
  return null;
}

let browserPromise: Promise<Browser | null> | null = null;
let lastChromiumError: string | null = null;
let activeContexts = 0;
let visitsSinceLaunch = 0;

const MAX_VISITS_BEFORE_RECYCLE = 50;

const slotSnapshots = new Map<string, { buffer: Buffer; url: string; updatedAt: number }>();

function makeSnapshotKey(slotIndex: number, ownerKey = 'default'): string {
  return `${ownerKey}:${slotIndex}`;
}

function setSlotSnapshotBounded(slotIndex: number, buffer: Buffer, url: string, ownerKey = 'default') {
  const key = makeSnapshotKey(slotIndex, ownerKey);
  if (slotSnapshots.has(key)) {
    slotSnapshots.delete(key);
  } else if (slotSnapshots.size >= 96) {
    const oldestKey = slotSnapshots.keys().next().value;
    if (oldestKey !== undefined) slotSnapshots.delete(oldestKey);
  }
  slotSnapshots.set(key, { buffer, url, updatedAt: Date.now() });
}

export function getSlotSnapshot(
  slotIndex: number,
  ownerKey = 'default',
): { buffer: Buffer; url: string; updatedAt: number } | null {
  return slotSnapshots.get(makeSnapshotKey(slotIndex, ownerKey)) ?? null;
}

export function clearAllSlotSnapshots(ownerKey?: string): void {
  if (!ownerKey) {
    slotSnapshots.clear();
    return;
  }
  const prefix = `${ownerKey}:`;
  for (const key of slotSnapshots.keys()) {
    if (key.startsWith(prefix)) {
      slotSnapshots.delete(key);
    }
  }
}

export function getChromiumStatus(): {
  available: boolean;
  executablePath: string | null;
  lastError: string | null;
  activeContexts: number;
  visitsSinceLaunch: number;
} {
  const executablePath = discoverChromiumExecutable();
  return {
    available: Boolean(executablePath),
    executablePath,
    lastError: lastChromiumError,
    activeContexts,
    visitsSinceLaunch,
  };
}

export async function getBrowserHealth(): Promise<{
  available: boolean;
  connected: boolean;
  snapshotsCached: number;
  activeContexts: number;
  visitsSinceLaunch: number;
  lastError: string | null;
}> {
  const available = Boolean(discoverChromiumExecutable());
  let connected = false;
  if (browserPromise) {
    try {
      const b = await browserPromise;
      connected = Boolean(b && b.isConnected());
    } catch {
      connected = false;
    }
  }
  return {
    available,
    connected,
    snapshotsCached: slotSnapshots.size,
    activeContexts,
    visitsSinceLaunch,
    lastError: lastChromiumError,
  };
}

async function getSharedBrowser(): Promise<Browser | null> {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
    return null;
  }
  if (browserPromise) {
    const existing = await browserPromise;
    if (existing && existing.isConnected()) {
      if (visitsSinceLaunch >= MAX_VISITS_BEFORE_RECYCLE && activeContexts === 0) {
        await closeSharedBrowser();
      } else {
        return existing;
      }
    } else {
      browserPromise = null;
    }
  }

  const executablePath = discoverChromiumExecutable();
  if (!executablePath) {
    lastChromiumError = 'Chromium binary not found on host';
    return null;
  }

  browserPromise = (async () => {
    try {
      const pw = await import('playwright-core');
      const browser = await pw.chromium.launch({
        executablePath,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
          '--mute-audio',
          '--disable-extensions',
          '--disable-component-update',
          '--disable-background-networking',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--renderer-process-limit=2',
          '--js-flags=--max-old-space-size=256',
          '--autoplay-policy=no-user-gesture-required',
        ],
      });
      visitsSinceLaunch = 0;
      browser.on('disconnected', () => {
        browserPromise = null;
        activeContexts = 0;
      });
      lastChromiumError = null;
      return browser;
    } catch (err) {
      lastChromiumError = err instanceof Error ? err.message : 'Failed to launch Chromium';
      browserPromise = null;
      return null;
    }
  })();

  return browserPromise;
}

export async function closeSharedBrowser(): Promise<void> {
  if (!browserPromise) return;
  try {
    const b = await browserPromise;
    await Promise.race([
      b?.close(),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch {
    // ignore close error
  } finally {
    browserPromise = null;
    activeContexts = 0;
    visitsSinceLaunch = 0;
  }
}

export async function recycleSharedBrowserIfIdle(): Promise<boolean> {
  if (!browserPromise || activeContexts > 0) return false;
  await closeSharedBrowser();
  return true;
}

export interface ChromiumVisitParams {
  ownerKey?: string;
  slotIndex: number;
  url: string;
  userAgent: string;
  os: string;
  locale: string;
  viewport?: string;
  dpr?: number;
  referrer?: string;
  ctaText?: string;
  captureSnapshot?: boolean;
  settleMs?: number;
  noScroll?: boolean;
  safeClickMode?: 'articles_and_images' | 'images_zoom_only' | 'articles_only' | 'off';
  proxy?: {
    server: string;
    username?: string;
    password?: string;
  };
}

export function parseDeviceViewport(rawViewport: string | undefined, isMobile: boolean): { width: number; height: number } {
  if (rawViewport) {
    const match = /^(\d{3,4})\s*[x×]\s*(\d{3,4})$/i.exec(rawViewport.trim());
    if (match) {
      const width = Math.max(320, Math.min(2560, Number(match[1])));
      const height = Math.max(480, Math.min(1800, Number(match[2])));
      return { width, height };
    }
  }
  return isMobile ? { width: 390, height: 844 } : { width: 1280, height: 760 };
}

export interface ChromiumVisitResult {
  ok: boolean;
  status: number;
  title: string;
  latencyMs: number;
  jsExecuted: boolean;
  snapshotUpdated: boolean;
  adSlotsDetected?: number;
  adSlotsVisible?: number;
  adLayoutStatus?: 'rendered' | 'hidden' | 'none';
  mediaDetected?: boolean;
  mediaPlaying?: boolean;
  mediaCurrentTimeSec?: number;
  safeClickTarget?: 'article' | 'image_zoom' | 'none';
  safeClickAction?: string;
  imageZoomed?: boolean;
  safeClicksDone?: number;
  imagesClickedCount?: number;
  verificationPromptDetected?: boolean;
  verificationReason?: string;
  error?: string;
}

function isHostBlockedForBrowser(hostname: string): boolean {
  const lower = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.internal') || lower.endsWith('.local')) {
    return true;
  }
  if (net.isIP(lower)) {
    return isBlockedIp(lower);
  }
  return false;
}

export async function runChromiumVisit(params: ChromiumVisitParams): Promise<ChromiumVisitResult> {
  const started = Date.now();
  const adCheck = isBlockedAdNetworkUrl(params.url);
  if (adCheck.blocked) {
    return {
      ok: false,
      status: 403,
      title: 'Blocked by policy',
      latencyMs: Date.now() - started,
      jsExecuted: false,
      snapshotUpdated: false,
      error: `Blocked domain: ${adCheck.matchedDomain}`,
    };
  }

  try {
    await validateAndPinTarget(params.url);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      title: 'Blocked URL',
      latencyMs: Date.now() - started,
      jsExecuted: false,
      snapshotUpdated: false,
      error: err instanceof Error ? err.message : 'Invalid target URL',
    };
  }

  const browser = await getSharedBrowser();
  if (!browser) {
    return {
      ok: false,
      status: 0,
      title: 'Chromium unavailable',
      latencyMs: Date.now() - started,
      jsExecuted: false,
      snapshotUpdated: false,
      error: lastChromiumError ?? 'Chromium browser unavailable',
    };
  }

  const isMobile = params.os === 'iOS' || params.os === 'Android';
  const viewport = parseDeviceViewport(params.viewport, isMobile);
  const contextRef: { current: Awaited<ReturnType<Browser['newContext']>> | null } = { current: null };
  let hardTimer: ReturnType<typeof setTimeout> | null = null;
  activeContexts += 1;
  visitsSinceLaunch += 1;

  const executeVisit = async (): Promise<ChromiumVisitResult> => {
    const context = await browser.newContext({
      userAgent: params.userAgent,
      viewport,
      deviceScaleFactor: params.dpr ? Math.max(1, Math.min(3, params.dpr)) : 1,
      locale: params.locale.split(',')[0]?.trim() || 'en-US',
      hasTouch: isMobile,
      isMobile,
      ignoreHTTPSErrors: Boolean(params.proxy),
      ...(params.proxy ? { proxy: params.proxy } : {}),
      extraHTTPHeaders: {
        'Accept-Language': params.locale,
        ...(params.referrer ? { Referer: params.referrer } : {}),
      },
    });
    contextRef.current = context;
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(12_000);

    const page = await context.newPage();
    page.on('pageerror', () => {});
    page.on('crash', () => {});
    await page.route('**/*', async (route) => {
      try {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.protocol !== 'http:' && reqUrl.protocol !== 'https:' && reqUrl.protocol !== 'data:' && reqUrl.protocol !== 'blob:') {
          await route.abort();
          return;
        }
        if ((reqUrl.protocol === 'http:' || reqUrl.protocol === 'https:') && isHostBlockedForBrowser(reqUrl.hostname)) {
          await route.abort();
          return;
        }
      } catch {
        await route.abort();
        return;
      }
      await route.continue();
    });

    const response = await page.goto(params.url, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });

    // Give analytics / media / page JS tags time to execute & flush beacons
    const settleMs = Math.min(4000, Math.max(1200, params.settleMs ?? (params.noScroll ? 2800 : 1800)));
    await page.waitForTimeout(settleMs);

    // Safe first-party own-site consent / GDPR / age-gate prompt handling (strictly avoids ads & external CAPTCHAs)
    const consentHandled = await page
      .evaluate(() => {
        const hasExternalGate = Boolean(
          document.querySelector(
            'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], [data-sitekey], #cf-challenge-running',
          ),
        );
        if (hasExternalGate) return false;
        const rejectPattern = /(ad|sponsor|promo|recaptcha|hcaptcha|checkout|pay|buy|logout|delete|unsubscribe|decline|reject)/i;
        const acceptPattern = /^(accept( all)?|i agree|agree( & continue)?|allow( all)?( cookies)?|got it|ok|continue|enter site|confirm age|yes, i am 18\+|i am over 18)$/i;
        const buttons = Array.from(
          document.querySelectorAll(
            '#onetrust-accept-btn-handler, .fc-cta-consent, [id*="accept" i], [class*="consent" i] button, [role="dialog"] button, button, a[role="button"]',
          ),
        ) as HTMLElement[];
        for (const btn of buttons.slice(0, 40)) {
          const style = window.getComputedStyle(btn);
          const rect = btn.getBoundingClientRect();
          if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 24 || rect.height < 16) {
            continue;
          }
          const txt = (btn.innerText || btn.getAttribute('aria-label') || '').trim();
          const attrs = `${btn.id} ${btn.className} ${txt}`;
          if (rejectPattern.test(attrs)) continue;
          if (
            btn.id === 'onetrust-accept-btn-handler' ||
            btn.classList.contains('fc-cta-consent') ||
            acceptPattern.test(txt)
          ) {
            btn.click();
            return true;
          }
        }
        return false;
      })
      .catch(() => false);
    if (consentHandled) {
      await page.waitForTimeout(350);
    }

    let safeClickTarget: 'article' | 'image_zoom' | 'none' = 'none';
    let safeClickAction: string | undefined;
    let imageZoomed = false;
    let safeClicksDone = 0;
    let imagesClickedCount = 0;

    if (!params.noScroll) {
      // Human-like scroll & safe first-party organic article/image QA (strictly excluding ads & verification gates)
      await page.mouse.wheel(0, 380).catch(() => {});
      await page.waitForTimeout(400);

      const safeMode = params.safeClickMode ?? 'articles_and_images';
      if (safeMode !== 'off') {
        const allowImageZoom = safeMode === 'articles_and_images' || safeMode === 'images_zoom_only';
        const allowArticleClick = safeMode === 'articles_and_images' || safeMode === 'articles_only';

        if (allowImageZoom) {
          const originHost = new URL(params.url).hostname;
          const discoveredImages = await page
            .evaluate(() => {
              const adPattern = /(adsbygoogle|ad-slot|ad-banner|adsterra|googlesyndication|doubleclick|highperformanceformat|effectivegatecpm|monetag|propeller|sponsor|promo|logout|checkout|cart|pay|recaptcha|hcaptcha|cloudflare)/i;
              const imgs = Array.from(document.querySelectorAll('img'));
              const rawMatches: Array<{ el: HTMLImageElement; alt: string; isArticlePic: boolean }> = [];
              for (const img of imgs) {
                const rect = img.getBoundingClientRect();
                const style = window.getComputedStyle(img);
                if (
                  style.display === 'none' ||
                  style.visibility === 'hidden' ||
                  Number(style.opacity || '1') === 0 ||
                  rect.width < 80 ||
                  rect.height < 60
                ) {
                  continue;
                }
                if (img.naturalWidth > 0 && img.naturalWidth < 70) continue;
                const src = img.currentSrc || img.src || '';
                const ownAttr = `${img.id} ${img.className} ${src} ${img.alt || ''}`;
                if (adPattern.test(ownAttr)) continue;
                const badAncestor = img.closest(
                  'ins.adsbygoogle, [data-ad-slot], [data-ad-client], [id*="google_ads"], [class*="ad-"], [class*="ads"], iframe',
                );
                if (badAncestor) continue;
                const parentAnchor = img.closest('a');
                if (parentAnchor) {
                  try {
                    const hrefUrl = new URL(parentAnchor.href, window.location.href);
                    if (hrefUrl.hostname !== window.location.hostname || adPattern.test(hrefUrl.href)) continue;
                  } catch {
                    continue;
                  }
                }
                const isArticlePic = Boolean(
                  img.closest('article, main, figure, .post, .entry-content, .article-content, [class*="article"], [class*="post"]'),
                );
                rawMatches.push({
                  el: img,
                  alt: (img.alt || (isArticlePic ? 'Article Picture' : 'Page Picture')).slice(0, 28),
                  isArticlePic,
                });
              }

              // Prioritize article/content pictures first, then any remaining safe page pictures
              rawMatches.sort((a, b) => Number(b.isArticlePic) - Number(a.isArticlePic));
              const matched: Array<{ idx: number; alt: string; isArticlePic: boolean }> = [];
              rawMatches.slice(0, 12).forEach((entry, seq) => {
                entry.el.setAttribute('data-tn-safe-img', String(seq));
                matched.push({ idx: seq, alt: entry.alt, isArticlePic: entry.isArticlePic });
              });
              return matched;
            })
            .catch(() => [] as Array<{ idx: number; alt: string; isArticlePic: boolean }>);

          let lastAlt = '';
          for (const item of discoveredImages) {
            // Confirm we stayed on first-party origin before clicking each subsequent picture
            const curHost = (() => {
              try {
                return new URL(page.url()).hostname;
              } catch {
                return '';
              }
            })();
            if (curHost && curHost !== originHost) break;

            const clickedItem = await page
              .evaluate((targetIdx: number) => {
                // Restore previous picture zoom cleanly before selecting next picture
                document.querySelectorAll('img[data-tn-zoomed="1"]').forEach((prev) => {
                  const p = prev as HTMLElement;
                  p.style.transform = '';
                  p.style.outline = '';
                  p.removeAttribute('data-tn-zoomed');
                });

                const el = document.querySelector(`img[data-tn-safe-img="${targetIdx}"]`) as HTMLImageElement | null;
                if (!el) return null;
                el.scrollIntoView({ behavior: 'instant', block: 'center' });
                el.click();
                el.setAttribute('data-tn-zoomed', '1');
                el.style.transition = 'transform 180ms ease-out, outline 180ms ease';
                el.style.position = 'relative';
                el.style.zIndex = '20';
                el.style.outline = '2px solid #22c55e';
                el.style.transform = 'scale(1.08)';
                return { clicked: true, alt: (el.alt || `Picture #${targetIdx + 1}`).slice(0, 28) };
              }, item.idx)
              .catch(() => null);

            if (clickedItem?.clicked) {
              // Gradual step-by-step zoom ("thora thora zoom"): 1.08x -> 1.16x -> 1.25x
              for (const zoomScale of ['1.16', '1.25']) {
                await page.waitForTimeout(160);
                await page
                  .evaluate(
                    ({ targetIdx, scale }) => {
                      const el = document.querySelector(`img[data-tn-safe-img="${targetIdx}"]`) as HTMLImageElement | null;
                      if (el) el.style.transform = `scale(${scale})`;
                    },
                    { targetIdx: item.idx, scale: zoomScale },
                  )
                  .catch(() => {});
              }
              await page.waitForTimeout(180);

              imagesClickedCount += 1;
              safeClicksDone += 1;
              imageZoomed = true;
              lastAlt = clickedItem.alt || item.alt;

              // If clicking a picture opened an on-page lightbox/modal gallery image, click & gradually zoom it too
              const modalClicked = await page
                .evaluate(() => {
                  const adPattern = /(adsbygoogle|ad-slot|ad-banner|adsterra|googlesyndication|doubleclick|recaptcha|hcaptcha)/i;
                  const modalImgs = Array.from(
                    document.querySelectorAll(
                      '[role="dialog"] img, dialog[open] img, [class*="lightbox"] img, [class*="modal"] img, [class*="gallery"] img',
                    ),
                  ) as HTMLImageElement[];
                  for (const mImg of modalImgs) {
                    if (mImg.getAttribute('data-tn-modal-clicked') === '1') continue;
                    const rect = mImg.getBoundingClientRect();
                    if (rect.width < 120 || rect.height < 90) continue;
                    if (adPattern.test(`${mImg.id} ${mImg.className} ${mImg.src}`)) continue;
                    mImg.setAttribute('data-tn-modal-clicked', '1');
                    mImg.click();
                    mImg.style.transition = 'transform 220ms ease-out';
                    mImg.style.transform = 'scale(1.12)';
                    return true;
                  }
                  return false;
                })
                .catch(() => false);
              if (modalClicked) {
                await page.waitForTimeout(160);
                await page
                  .evaluate(() => {
                    document
                      .querySelectorAll('img[data-tn-modal-clicked="1"]')
                      .forEach((m) => ((m as HTMLElement).style.transform = 'scale(1.25)'));
                  })
                  .catch(() => {});
                imagesClickedCount += 1;
                safeClicksDone += 1;
                await page.waitForTimeout(180);
              }
            }
          }

          if (imagesClickedCount > 0) {
            safeClickTarget = 'image_zoom';
            safeClickAction =
              imagesClickedCount === 1
                ? `Article Picture Clicked & Gradual Zoom 1.08x→1.25x (${lastAlt || 'Photo'})`
                : `Clicked All ${imagesClickedCount} Article Pictures & Gradual Zoom 1.08x→1.25x`;
          }
        }

        if (allowArticleClick) {
          const targetKeyword = (params.ctaText ?? '').trim();
          const articleHref = await page
            .evaluate((writtenText: string) => {
              const adPattern = /(adsbygoogle|ad-slot|ad-banner|adsterra|googlesyndication|doubleclick|highperformanceformat|effectivegatecpm|monetag|propeller|sponsor|promo|logout|checkout|cart|pay|recaptcha|hcaptcha)/i;
              const needle = writtenText.trim().toLowerCase();
              const needleWords = needle
                .split(/\s+/)
                .map((w) => w.replace(/[^a-z0-9\u0600-\u06ff\u0900-\u097f]/gi, ''))
                .filter((w) => w.length >= 2);

              const candidates = Array.from(
                document.querySelectorAll(
                  'article a[href], main a[href], .post-title a[href], .entry-title a[href], h1 a[href], h2 a[href], h3 a[href], a[href]',
                ),
              ) as HTMLAnchorElement[];

              let best: { href: string; title: string; score: number; matchedKeyword: boolean } | null = null;
              for (const a of candidates) {
                const rect = a.getBoundingClientRect();
                if (rect.width < 24 || rect.height < 12) continue;
                const text = (a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '').trim();
                const cardTitle = (
                  a.closest('article, .post, .entry, section')?.querySelector('h1, h2, h3, h4')?.textContent || ''
                ).trim();
                const combinedText = `${text} ${cardTitle}`.trim();
                if (!combinedText || combinedText.length < 2) continue;
                if (a.closest('ins.adsbygoogle, [data-ad-slot], [data-ad-client], [id*="google_ads"], [class*="ad-"], [class*="ads"]')) {
                  continue;
                }
                try {
                  const u = new URL(a.href, window.location.href);
                  if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
                  if (u.hostname !== window.location.hostname) continue;
                  if (u.pathname === window.location.pathname && u.hash) continue;
                  if (adPattern.test(`${u.href} ${a.className} ${a.id}`)) continue;

                  const haystack = `${text} ${cardTitle} ${decodeURIComponent(u.pathname)}`.toLowerCase();
                  let score = a.closest('article, main, h1, h2, h3, .post-title, .entry-title') ? 15 : 5;
                  let matchedKeyword = false;

                  if (needle) {
                    if (text.toLowerCase() === needle || cardTitle.toLowerCase() === needle) {
                      score = 100;
                      matchedKeyword = true;
                    } else if (haystack.includes(needle)) {
                      score = 80;
                      matchedKeyword = true;
                    } else if (needleWords.length > 0) {
                      const hits = needleWords.filter((w) => haystack.includes(w)).length;
                      if (hits > 0) {
                        score = 40 + Math.round((hits / needleWords.length) * 35);
                        matchedKeyword = true;
                      }
                    }
                  }

                  if (!best || score > best.score) {
                    best = {
                      href: u.toString(),
                      title: (text || cardTitle || u.pathname).slice(0, 38),
                      score,
                      matchedKeyword,
                    };
                  }
                } catch {
                  continue;
                }
              }
              return best;
            }, targetKeyword)
            .catch(() => null);

          if (articleHref?.href) {
            await page.goto(articleHref.href, { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {});
            await page.waitForTimeout(550);
            safeClicksDone += 1;
            safeClickTarget = 'article';
            safeClickAction = articleHref.matchedKeyword
              ? imageZoomed
                ? `Picture Gradual Zoom + Written Article ("${articleHref.title}")`
                : `Clicked Written Article ("${articleHref.title}")`
              : imageZoomed
              ? `Picture Gradual Zoom + Article ("${articleHref.title}")`
              : `Safe Article Open ("${articleHref.title}")`;
          }
        }
      }
    } else {
      // Video playback mode: trigger HTML5 video playback or player play control (no scrolling, no ad clicks)
      const needsPlayTap = await page
        .evaluate(async () => {
          const v = document.querySelector('video') as HTMLVideoElement | null;
          if (v) {
            v.muted = true;
            v.playsInline = true;
            try {
              await v.play();
            } catch {
              // fallback to player control click
            }
            return v.paused;
          }
          return true;
        })
        .catch(() => false);

      if (needsPlayTap) {
        const playTrigger = await page.$(
          '[data-e2e="video-play"], .ytp-large-play-button, .ytp-play-button, .vjs-big-play-button, button[aria-label*="play" i], video',
        );
        if (playTrigger) {
          await playTrigger.click({ timeout: 1200 }).catch(() => {});
        }
      }
      await page.waitForTimeout(1300);
    }

    const status = response?.status() ?? 200;
    const title = (await page.title().catch(() => '')) || new URL(params.url).hostname;

    // Strictly read-only DOM QA check: inspect ad container rendering, media playback, and verification prompts (no ad clicks or gate interaction)
    const qaInspect = await page
      .evaluate(() => {
        const adSelectors = [
          'ins.adsbygoogle',
          '[id*="google_ads"]',
          '[data-ad-slot]',
          '[data-ad-client]',
          '[class*="ad-slot"]',
          '[class*="ad-banner"]',
          'iframe[src*="googlesyndication"]',
          'iframe[src*="doubleclick"]',
          'iframe[id*="google_ads"]',
        ];
        const matched = new Set<Element>();
        for (const sel of adSelectors) {
          document.querySelectorAll(sel).forEach((el) => matched.add(el));
        }

        let visibleCount = 0;
        matched.forEach((el) => {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            Number(style.opacity || '1') > 0 &&
            rect.width >= 40 &&
            rect.height >= 20
          ) {
            visibleCount += 1;
          }
        });

        const gateSelectors = [
          'iframe[src*="challenges.cloudflare.com"]',
          'iframe[src*="recaptcha"]',
          'iframe[src*="hcaptcha"]',
          'iframe[title*="challenge" i]',
          '#cf-challenge-running',
          '.cf-browser-verification',
          '[data-sitekey]',
        ];
        const hasGateElement = gateSelectors.some((sel) => document.querySelector(sel) !== null);
        const bodyText = (document.body?.innerText || '').slice(0, 4000).toLowerCase();
        const titleText = (document.title || '').toLowerCase();
        const textGate =
          titleText.includes('just a moment') ||
          titleText.includes('attention required') ||
          bodyText.includes('verify you are human') ||
          bodyText.includes('checking your browser before accessing') ||
          bodyText.includes('complete the security check');

        const videoEl = document.querySelector('video') as HTMLVideoElement | null;
        const playerIframe = document.querySelector(
          'iframe[src*="youtube.com"], iframe[src*="youtu.be"], iframe[src*="tiktok.com"], iframe[src*="vimeo.com"], iframe[src*="dailymotion.com"], iframe[src*="twitch.tv"], iframe[src*="instagram.com"], iframe[src*="player"]',
        ) as HTMLIFrameElement | null;
        if (videoEl && videoEl.paused) {
          videoEl.muted = true;
          videoEl.playsInline = true;
          void videoEl.play().catch(() => {});
        }
        const iframeRect = playerIframe?.getBoundingClientRect();
        const playerIframeVisible = Boolean(iframeRect && iframeRect.width >= 160 && iframeRect.height >= 100);
        const mediaDetected = Boolean(videoEl || playerIframe);
        const mediaPlaying = Boolean(
          (videoEl && !videoEl.paused && (videoEl.readyState >= 2 || videoEl.currentTime > 0)) || playerIframeVisible,
        );
        const mediaCurrentTimeSec = videoEl ? Number(videoEl.currentTime.toFixed(1)) : 0;

        return {
          adSlotsDetected: matched.size,
          adSlotsVisible: visibleCount,
          mediaDetected,
          mediaPlaying,
          mediaCurrentTimeSec,
          verificationPromptDetected: hasGateElement || textGate,
          verificationReason: hasGateElement
            ? 'Verification widget detected — paused without interaction & rotated'
            : textGate
            ? 'Verification prompt detected — paused without interaction & rotated'
            : undefined,
        };
      })
      .catch(() => ({
        adSlotsDetected: 0,
        adSlotsVisible: 0,
        mediaDetected: false,
        mediaPlaying: false,
        mediaCurrentTimeSec: 0,
        verificationPromptDetected: false,
        verificationReason: undefined,
      }));

    const adLayoutStatus: 'rendered' | 'hidden' | 'none' =
      qaInspect.adSlotsVisible > 0
        ? 'rendered'
        : qaInspect.adSlotsDetected > 0
        ? 'hidden'
        : 'none';

    let snapshotUpdated = false;
    if (params.captureSnapshot !== false && status >= 200 && status < 400) {
      try {
        const shot = await page.screenshot({ type: 'jpeg', quality: 45 });
        if (shot.byteLength > 0 && shot.byteLength <= 250_000) {
          setSlotSnapshotBounded(params.slotIndex, shot, params.url, params.ownerKey);
          snapshotUpdated = true;
        }
      } catch {
        // Snapshot optional; visit still succeeded
      }
    }

    return {
      ok: status >= 200 && status < 400,
      status,
      title,
      latencyMs: Date.now() - started,
      jsExecuted: true,
      snapshotUpdated,
      adSlotsDetected: qaInspect.adSlotsDetected,
      adSlotsVisible: qaInspect.adSlotsVisible,
      adLayoutStatus,
      mediaDetected: qaInspect.mediaDetected,
      mediaPlaying: qaInspect.mediaPlaying,
      mediaCurrentTimeSec: qaInspect.mediaCurrentTimeSec,
      safeClickTarget,
      safeClickAction,
      imageZoomed,
      safeClicksDone,
      imagesClickedCount,
      verificationPromptDetected: qaInspect.verificationPromptDetected,
      verificationReason: qaInspect.verificationReason,
    };
  };

  try {
    return await Promise.race([
      executeVisit(),
      new Promise<ChromiumVisitResult>((_, reject) => {
        hardTimer = setTimeout(() => {
          reject(new Error('Chromium visit watchdog timeout (22s)'));
        }, 22_000);
        hardTimer.unref();
      }),
    ]);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      title: 'Chromium load error',
      latencyMs: Date.now() - started,
      jsExecuted: false,
      snapshotUpdated: false,
      error: err instanceof Error ? err.message : 'Chromium navigation error',
    };
  } finally {
    if (hardTimer) clearTimeout(hardTimer);
    activeContexts = Math.max(0, activeContexts - 1);
    const activeCtx = contextRef.current;
    if (activeCtx) {
      contextRef.current = null;
      await Promise.race([
        activeCtx.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    if (visitsSinceLaunch >= MAX_VISITS_BEFORE_RECYCLE && activeContexts === 0) {
      void closeSharedBrowser();
    }
  }
}

export interface ChromiumControlParams {
  ownerKey?: string;
  slotIndex: number;
  url: string;
  action: 'snapshot' | 'goto' | 'click' | 'scroll' | 'reload';
  userAgent: string;
  os: string;
  locale: string;
  viewport?: string;
  dpr?: number;
  xPct?: number;
  yPct?: number;
  deltaY?: number;
  proxy?: {
    server: string;
    username?: string;
    password?: string;
  };
}

export async function runChromiumControlAction(params: ChromiumControlParams): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  title: string;
  snapshotUpdated: boolean;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  const adCheck = isBlockedAdNetworkUrl(params.url);
  if (adCheck.blocked) {
    return {
      ok: false,
      status: 403,
      finalUrl: params.url,
      title: 'Blocked by policy',
      snapshotUpdated: false,
      latencyMs: Date.now() - started,
      error: `Blocked domain: ${adCheck.matchedDomain}`,
    };
  }

  try {
    await validateAndPinTarget(params.url);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: params.url,
      title: 'Blocked URL',
      snapshotUpdated: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'Invalid target URL',
    };
  }

  const browser = await getSharedBrowser();
  if (!browser) {
    return {
      ok: false,
      status: 0,
      finalUrl: params.url,
      title: 'Chromium unavailable',
      snapshotUpdated: false,
      latencyMs: Date.now() - started,
      error: lastChromiumError ?? 'Chromium browser unavailable',
    };
  }

  const isMobile = params.os === 'iOS' || params.os === 'Android';
  const viewport = parseDeviceViewport(params.viewport, isMobile);
  const contextRef: { current: Awaited<ReturnType<Browser['newContext']>> | null } = { current: null };
  let hardTimer: ReturnType<typeof setTimeout> | null = null;
  activeContexts += 1;
  visitsSinceLaunch += 1;

  const executeControl = async () => {
    const context = await browser.newContext({
      userAgent: params.userAgent,
      viewport,
      deviceScaleFactor: params.dpr ? Math.max(1, Math.min(3, params.dpr)) : 1,
      locale: params.locale.split(',')[0]?.trim() || 'en-US',
      hasTouch: isMobile,
      isMobile,
      ignoreHTTPSErrors: Boolean(params.proxy),
      ...(params.proxy ? { proxy: params.proxy } : {}),
      extraHTTPHeaders: {
        'Accept-Language': params.locale,
      },
    });
    contextRef.current = context;
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(12_000);

    const page = await context.newPage();
    page.on('pageerror', () => {});
    page.on('crash', () => {});
    await page.route('**/*', async (route) => {
      try {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.protocol !== 'http:' && reqUrl.protocol !== 'https:' && reqUrl.protocol !== 'data:' && reqUrl.protocol !== 'blob:') {
          await route.abort();
          return;
        }
        if ((reqUrl.protocol === 'http:' || reqUrl.protocol === 'https:') && isHostBlockedForBrowser(reqUrl.hostname)) {
          await route.abort();
          return;
        }
      } catch {
        await route.abort();
        return;
      }
      await route.continue();
    });

    const response = await page.goto(params.url, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    await page.waitForTimeout(1000);

    if (params.action === 'scroll') {
      const dy = Math.max(-2400, Math.min(2400, params.deltaY ?? 380));
      await page.mouse.wheel(0, dy).catch(() => {});
      await page.waitForTimeout(550);
    } else if (params.action === 'click' && params.xPct !== undefined && params.yPct !== undefined) {
      const px = Math.round(viewport.width * Math.max(0.01, Math.min(0.99, params.xPct)));
      const py = Math.round(viewport.height * Math.max(0.01, Math.min(0.99, params.yPct)));
      await page.mouse.click(px, py).catch(() => {});
      await page.waitForTimeout(1100);
    }

    let finalUrl = page.url() || params.url;
    try {
      const finalCheck = isBlockedAdNetworkUrl(finalUrl);
      if (finalCheck.blocked) finalUrl = params.url;
    } catch {
      finalUrl = params.url;
    }

    const status = response?.status() ?? 200;
    const title = (await page.title().catch(() => '')) || new URL(finalUrl).hostname;
    let snapshotUpdated = false;
    try {
      const shot = await page.screenshot({ type: 'jpeg', quality: 60 });
      if (shot.byteLength > 0 && shot.byteLength <= 350_000) {
        setSlotSnapshotBounded(params.slotIndex, shot, finalUrl, params.ownerKey);
        snapshotUpdated = true;
      }
    } catch {
      // ignore screenshot failure
    }

    return {
      ok: status >= 200 && status < 400,
      status,
      finalUrl,
      title,
      snapshotUpdated,
      latencyMs: Date.now() - started,
    };
  };

  try {
    return await Promise.race([
      executeControl(),
      new Promise<{
        ok: boolean;
        status: number;
        finalUrl: string;
        title: string;
        snapshotUpdated: boolean;
        latencyMs: number;
        error?: string;
      }>((_, reject) => {
        hardTimer = setTimeout(() => {
          reject(new Error('Chromium control watchdog timeout (18s)'));
        }, 18_000);
        hardTimer.unref();
      }),
    ]);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: params.url,
      title: 'Chromium control error',
      snapshotUpdated: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'Control action failed',
    };
  } finally {
    if (hardTimer) clearTimeout(hardTimer);
    activeContexts = Math.max(0, activeContexts - 1);
    const activeCtx = contextRef.current;
    if (activeCtx) {
      contextRef.current = null;
      await Promise.race([
        activeCtx.close().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
  }
}
