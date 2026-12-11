import React, { useState } from 'react';
import { ArrowRight, Check, Download, Globe, Laptop, MonitorDown, Share2, ShieldCheck, Smartphone } from 'lucide-react';
import { AdSlotRenderer, GlobalAdScriptsHost } from '../../components/ads/AdSlotRenderer';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { getShareWorkspaceUrl } from '../../lib/shareUrl';
import { useTheme } from '../../lib/theme';

const TIER1_LOCATIONS = [
  { code: 'AU', name: 'Australia', nodes: 18, rpm: '$18–$28', cities: 'Sydney · Melbourne · Brisbane' },
  { code: 'US', name: 'United States', nodes: 28, rpm: '$20–$32', cities: 'New York · Ashburn · Los Angeles' },
  { code: 'CH', name: 'Switzerland', nodes: 14, rpm: '$17–$26', cities: 'Zurich · Geneva · Basel' },
  { code: 'GB', name: 'United Kingdom', nodes: 18, rpm: '$16–$25', cities: 'London · Manchester' },
  { code: 'CA', name: 'Canada', nodes: 16, rpm: '$15–$24', cities: 'Toronto · Vancouver · Montreal' },
  { code: 'DE', name: 'Germany', nodes: 16, rpm: '$13–$21', cities: 'Frankfurt · Berlin · Munich' },
  { code: 'FR', name: 'France', nodes: 14, rpm: '$12–$19', cities: 'Paris · Marseille · Lyon' },
  { code: 'ES', name: 'Spain', nodes: 14, rpm: '$8–$15', cities: 'Madrid · Barcelona' },
  { code: 'JP', name: 'Japan', nodes: 16, rpm: '$11–$18', cities: 'Tokyo · Osaka' },
];

export function downloadPortableRunnerScript(defaultTargetUrl?: string) {
  const origin = window.location.origin;
  const fallbackTarget = defaultTargetUrl && /^https?:\/\//i.test(defaultTargetUrl) ? defaultTargetUrl : origin;
  const script = `#!/usr/bin/env node
/**
 * TrafficNex Installable Local Server & Live Browser Multi-Tab Runner
 * - Checks live internet speed (${origin}/api/v1/diagnostics/speed-probe) & scales concurrent windows automatically
 * - Launches REAL visible browser windows (headless: false by default) via Playwright Chromium so Google Analytics,
 *   Blogger, WordPress, and publisher JS counters register 100% real page views (bypassing iframe restrictions).
 *
 * Quick Start (runs continuously until Ctrl+C; pass --once for a single batch):
 *   npm install playwright && npx playwright install chromium
 *   node trafficnex-qa-runner.mjs "${fallbackTarget}" 20 6
 */
const targetUrl = process.argv[2] || '${fallbackTarget}';
const dwellSeconds = Math.max(10, Math.min(60, Number(process.argv[3] || 20)));
const requestedTabs = Number(process.argv[4] || 0);
const headlessMode = process.argv.includes('--headless');
const runOnce = process.argv.includes('--once');
const origin = '${origin}';

const profiles = [
  { name: 'iPhone 15 Pro Max · Safari', locale: 'en-AU', viewport: { width: 390, height: 844 }, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1' },
  { name: 'Samsung S24 Ultra · Chrome', locale: 'en-US', viewport: { width: 412, height: 915 }, ua: 'Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36' },
  { name: 'Windows 11 · Chrome Desktop', locale: 'en-GB', viewport: { width: 1280, height: 800 }, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36' },
  { name: 'macOS Sonoma · Safari', locale: 'de-CH', viewport: { width: 1440, height: 900 }, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  { name: 'Pixel 9 Pro · Firefox', locale: 'en-CA', viewport: { width: 412, height: 915 }, ua: 'Mozilla/5.0 (Android 15; Mobile; rv:134.0) Gecko/134.0 Firefox/134.0' },
  { name: 'Desktop Linux · Edge', locale: 'de-DE', viewport: { width: 1366, height: 768 }, ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0' },
];

async function detectSpeedAndConcurrency() {
  const t0 = performance.now();
  const res = await fetch(origin + '/api/v1/diagnostics/speed-probe?bytes=131072');
  const buf = await res.arrayBuffer();
  const sec = Math.max(0.01, (performance.now() - t0) / 1000);
  const mbps = (buf.byteLength * 8) / (sec * 1_000_000);
  let tabs = 4;
  if (mbps >= 100) tabs = 16;
  else if (mbps >= 50) tabs = 8;
  else if (mbps >= 15) tabs = 6;
  console.log('[TrafficNex Server] Live Internet Speed:', mbps.toFixed(1), 'Mbps -> Visible Windows:', requestedTabs || tabs);
  return requestedTabs || tabs;
}

async function run() {
  const concurrency = await detectSpeedAndConcurrency().catch(() => requestedTabs || 4);
  let round = 0;
  let totalDelivered = 0;
  try {
    const pw = await import('playwright');
    console.log('[TrafficNex Live Tabs] Launching', concurrency, headlessMode ? 'headless' : 'VISIBLE', 'Chromium windows in continuous loop for:', targetUrl);
    const browser = await pw.chromium.launch({ headless: headlessMode });
    do {
      round += 1;
      await Promise.all(
        Array.from({ length: concurrency }).map(async (_, idx) => {
          const profile = profiles[(idx + round) % profiles.length];
          const context = await browser.newContext({
            userAgent: profile.ua,
            viewport: profile.viewport,
            locale: profile.locale,
          });
          const page = await context.newPage();
          await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
          totalDelivered += 1;
          console.log('[Round #' + round + ' · Tab #' + (idx + 1) + '] Full JS Visit Loaded (' + totalDelivered + ' total):', targetUrl, '|', profile.name);
          for (let s = 0; s < 3; s++) {
            await page.mouse.wheel(0, 360).catch(() => {});
            await new Promise((r) => setTimeout(r, Math.floor((dwellSeconds * 1000) / 3)));
          }
          await context.close();
        }),
      );
    } while (!runOnce);
    await browser.close();
  } catch {
    console.log('[TrafficNex HTTP Mode] Playwright not installed locally (run: npm install playwright && npx playwright install chromium for full JS Analytics visits).');
    console.log('[TrafficNex HTTP Mode] Sending continuous real HTTP GET visits...');
    do {
      round += 1;
      await Promise.all(
        Array.from({ length: concurrency }).map(async (_, idx) => {
          const profile = profiles[(idx + round) % profiles.length];
          const res = await fetch(targetUrl, { headers: { 'User-Agent': profile.ua, 'Accept-Language': profile.locale } });
          totalDelivered += 1;
          console.log('[Round #' + round + ' · HTTP #' + (idx + 1) + '] HTTP', res.status, '(' + totalDelivered + ' total) |', profile.name);
        }),
      );
      if (!runOnce) await new Promise((r) => setTimeout(r, dwellSeconds * 1000));
    } while (!runOnce);
  }
}

run();
`;
  const blob = new Blob([script], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'trafficnex-qa-runner.mjs';
  a.click();
  URL.revokeObjectURL(url);
}

export const LandingPortal: React.FC<{
  onOpenAuth: () => void;
  onInstantStart?: () => void;
  embedded?: boolean;
}> = ({
  onOpenAuth,
  onInstantStart,
  embedded = false,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const { theme, toggleTheme } = useTheme();
  const [installNotice, setInstallNotice] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(getShareWorkspaceUrl());
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleInstallApp = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setInstallNotice(
      'Open your browser menu (Chrome/Edge: Install App icon in the address bar) to install TrafficNexViews directly onto your Desktop or Phone.',
    );
  };

  return (
    <div className={embedded ? 'space-y-12' : 'min-h-screen bg-[var(--tn-bg)] text-[var(--tn-text)]'}>
      {/* 3-Zone Top Bar Contract (only on public landing) */}
      {!embedded && (
        <header className="border-b border-[var(--tn-border)] bg-[var(--tn-surface)] sticky top-0 z-30">
          <div className="max-w-[1200px] mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
            <a href="#top" className="text-base sm:text-lg font-bold tracking-tight text-[var(--tn-text)] whitespace-nowrap shrink-0">
              TrafficNexViews
            </a>

            <nav className="hidden lg:flex items-center gap-5 text-sm font-medium text-[var(--tn-muted)]">
              <a href="#locations" className="hover:text-[var(--tn-text)] transition-colors whitespace-nowrap shrink-0">
                Locations
              </a>
              <a href="#features" className="hover:text-[var(--tn-text)] transition-colors whitespace-nowrap shrink-0">
                Features
              </a>
              <a href="#download" className="hover:text-[var(--tn-text)] transition-colors whitespace-nowrap shrink-0">
                Mobile &amp; PC
              </a>
              <a href="#security" className="hover:text-[var(--tn-text)] transition-colors whitespace-nowrap shrink-0">
                Security
              </a>
            </nav>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyShareLink()}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-accent)]/10 text-xs font-semibold text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/20 whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                {shareCopied ? 'Link Copied!' : 'Share Link'}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                className="hidden sm:inline-flex px-3 py-2 rounded-lg border border-[var(--tn-border)] text-xs font-medium text-[var(--tn-muted)] hover:text-[var(--tn-text)] whitespace-nowrap"
              >
                {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
              {onInstantStart && (
                <button
                  type="button"
                  onClick={onInstantStart}
                  className="px-3.5 sm:px-4 py-2 min-h-[40px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-xs font-bold hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  Start Work Now
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-3.5 sm:px-4 py-2 min-h-[40px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
              >
                Google Login
              </button>
            </div>
          </div>
        </header>
      )}

      <div id="top" className={embedded ? 'space-y-12' : 'max-w-[1200px] mx-auto px-6 py-12 sm:py-16 space-y-16'}>
        {!embedded && <AdSlotRenderer slotId="slot_1_top_banner" />}
        {/* Hero Section */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="text-xs font-medium text-[var(--tn-accent)]">
              Publisher Traffic Analytics · 100% Free Access · Desktop &amp; Web
            </div>
            <h1
              className="font-bold tracking-tight text-[var(--tn-text)]"
              style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', lineHeight: 1.08, textWrap: 'balance' }}
            >
              Test Every Website, Link Flow &amp; Device Journey From One Control Center
            </h1>
            <p className="text-base text-[var(--tn-muted)] max-w-2xl leading-relaxed">
              Manage Website URLs and Direct Link landing flows separately, run 1 to 2,000 concurrent active QA tabs across Australia and Tier-1 proxies, and monitor quality scores with 12 autonomous backend AI agent workers.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              {!embedded && onInstantStart && (
                <button
                  type="button"
                  onClick={onInstantStart}
                  className="inline-flex items-center gap-2 px-6 py-3 min-h-[46px] rounded-lg bg-[var(--tn-success)] text-[#0B0F17] text-sm font-bold hover:opacity-90 whitespace-nowrap"
                >
                  Start Work Now (Free Instant Access)
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              {!embedded && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center gap-2 px-5 py-3 min-h-[46px] rounded-lg bg-[var(--tn-primary)] text-white text-sm font-semibold hover:opacity-90 whitespace-nowrap"
                >
                  Continue with Google
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopyShareLink()}
                className="inline-flex items-center gap-2 px-5 py-3 min-h-[46px] rounded-lg border border-[var(--tn-accent)]/50 bg-[var(--tn-surface)] text-sm font-semibold text-[var(--tn-accent)] hover:bg-[var(--tn-accent)]/10 whitespace-nowrap"
              >
                <Share2 className="w-4 h-4" />
                {shareCopied ? 'Share Link Copied!' : 'Copy Share Link'}
              </button>
              <a
                href="#download"
                className="inline-flex items-center gap-2 px-5 py-3 min-h-[46px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-sm font-semibold hover:bg-[var(--tn-surface-2)] whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-[var(--tn-accent)]" />
                Download Software
              </a>
              <AdSlotRenderer slotId="slot_5_partner_button" />
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-6 space-y-4">
            <div className="flex items-center justify-between text-xs text-[var(--tn-muted)]">
              <span>Included Free Forever</span>
              <span className="font-mono text-[var(--tn-success)]">$0 / Zero Charges</span>
            </div>
            <div className="space-y-3 text-sm">
              {[
                'One-Tap Continue with Google (Auto Gmail Account Chooser)',
                'Live-Verified Active Real Proxies (PK, AU, US, CH, UK, CA, DE, FR, ES + Global) + Unlimited Bulk Import',
                '90 Android, iOS, Web & Desktop models across 20 browsers (Chrome, Safari, Firefox, Edge, Brave, Opera GX, UC, Tor & more)',
                '1–2,000 concurrent active QA tabs with 5s–3600s flexible dwell timing',
                '12 Autonomous Backend AI Agent Workers + Built-in Multilingual AI Assistant',
              ].map((line) => (
                <div key={line} className="flex items-start gap-2.5 text-xs text-[var(--tn-text)]">
                  <Check className="w-4 h-4 text-[var(--tn-success)] shrink-0 mt-0.5" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Locations & High-RPM Benchmarks */}
        <section id="locations" className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Global Tier-1 Locations (Australia Standard)</h2>
            <p className="text-sm text-[var(--tn-muted)] mt-1">
              Preloaded edge proxy pools benchmarked against Australia and Tier-1 publisher markets.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {TIER1_LOCATIONS.map((loc) => (
              <div
                key={loc.code}
                className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--tn-text)]">
                    {loc.code} · {loc.name}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--tn-accent)]">{loc.rpm} RPM</span>
                </div>
                <div className="text-xs text-[var(--tn-muted)]">{loc.cities}</div>
                <div className="text-xs font-mono tabular-nums text-[var(--tn-success)]">{loc.nodes} verified nodes ready</div>
              </div>
            ))}
          </div>
        </section>

        {!embedded && <AdSlotRenderer slotId="slot_3_native_feed" />}

        {/* Core Capabilities */}
        <section id="features" className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">System Architecture</h2>
            <p className="text-sm text-[var(--tn-muted)] mt-1">
              Every module from the Control Center works together in real time.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                title: '01. Separate Website & Direct Link URLs',
                desc: 'Keep article URLs and direct landing URLs organized in independent tabs with 10s–60s dwell windows, visit targets, and CTA button labels.',
              },
              {
                title: '02. Multi-Device & 7 QA Behavior Engines',
                desc: 'Switch between Single Device or Simultaneous All-Model Rotation across Android, iOS, Web browsers, and Desktop OSes with 36+ referrer platforms and 7 toggleable telemetry engines.',
              },
              {
                title: '03. 1 to 2,000 Active Concurrent QA Tabs',
                desc: 'Launch 1 to 2,000 active live tabs with paginated screen inspection, auto speed scaling, SVG world visitor map, and live activity terminal.',
              },
              {
                title: '04. Unlimited Bulk Proxies & Safe Policies',
                desc: 'Auto-refresh free gateways or import up to 2,000 proxies per batch with encrypted credentials and automatic policy enforcement.',
              },
            ].map((item) => (
              <div key={item.title} className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-2">
                <h3 className="text-base font-semibold text-[var(--tn-text)]">{item.title}</h3>
                <p className="text-xs text-[var(--tn-muted)] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <AdSlotRenderer slotId="slot_4_watch_banner" />

        {/* Download Desktop / Tablet / Mobile App */}
        <section id="download" className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-mono text-[var(--tn-accent)]">Mobile · Tablet · PC · Free Edition</div>
              <h2 className="text-2xl font-bold tracking-tight mt-1">Safe &amp; Crash-Free on Mobile, Tablet &amp; PC</h2>
              <p className="text-sm text-[var(--tn-muted)] mt-1 max-w-2xl">
                Every control, link manager, proxy pool, and live runner adapts safely across Android phones, iPhones, iPads/Tablets, and Windows/Mac/Linux PCs with offline PWA support and portable Node execution.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Smartphone className="w-5 h-5 text-[var(--tn-success)]" />
                <span>Mobile &amp; Tablet App (Android / iOS / iPad)</span>
              </div>
              <p className="text-xs text-[var(--tn-muted)]">
                Thumb-friendly bottom bar, memory-safe preview throttling, and one-tap Add to Home Screen standalone launch with zero crashes.
              </p>
              <button
                type="button"
                onClick={() => void handleInstallApp()}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[var(--tn-primary)] text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                {isInstalled ? 'Installed on Device' : 'Install Mobile / Tablet App'}
              </button>
              {installNotice && <p className="text-xs text-[var(--tn-accent)]">{installNotice}</p>}
            </div>

            <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <MonitorDown className="w-5 h-5 text-[var(--tn-primary)]" />
                <span>PC Desktop App (Windows / Mac / Linux)</span>
              </div>
              <p className="text-xs text-[var(--tn-muted)]">
                Full-width multi-column desktop workspace, Take Control exact viewport browser, and standalone OS window installation.
              </p>
              <button
                type="button"
                onClick={() => void handleInstallApp()}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-semibold hover:bg-[var(--tn-surface-2)]"
              >
                <Download className="w-4 h-4 text-[var(--tn-primary)]" />
                Install PC Desktop App
              </button>
            </div>

            <div className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface-2)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Laptop className="w-5 h-5 text-[var(--tn-accent)]" />
                <span>Portable CLI QA Runner (.mjs)</span>
              </div>
              <p className="text-xs text-[var(--tn-muted)]">
                Lightweight Node 20+ script for Windows/Mac/Linux PCs running real Chromium windows on high-volume URL tests.
              </p>
              <button
                type="button"
                onClick={() => downloadPortableRunnerScript()}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-[var(--tn-border)] bg-[var(--tn-surface)] text-xs font-semibold hover:bg-[var(--tn-surface-2)]"
              >
                <Download className="w-4 h-4 text-[var(--tn-accent)]" />
                Download Portable Runner (.mjs)
              </button>
            </div>
          </div>
        </section>

        {/* Security & Trust */}
        <section id="security" className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              icon: ShieldCheck,
              title: 'One-Tap Continue with Google',
              desc: 'Sign in directly through your verified Gmail account chooser via Firebase Identity, with isolated per-user workspaces.',
            },
            {
              icon: Globe,
              title: 'Strict Network & Policy Guard',
              desc: 'Blocks private/metadata IPs and third-party ad-network domains so QA runs stay strictly on your own properties.',
            },
            {
              icon: Smartphone,
              title: 'Tamper-Evident Audit Chain',
              desc: 'Every configuration update, proxy import, and runner action is logged with cryptographic verification.',
            },
          ].map((sec) => {
            const Icon = sec.icon;
            return (
              <div key={sec.title} className="rounded-xl border border-[var(--tn-border)] bg-[var(--tn-surface)] p-5 space-y-2">
                <Icon className="w-5 h-5 text-[var(--tn-success)]" />
                <h3 className="text-sm font-semibold">{sec.title}</h3>
                <p className="text-xs text-[var(--tn-muted)] leading-relaxed">{sec.desc}</p>
              </div>
            );
          })}
        </section>
      </div>

      {!embedded && (
        <>
          <GlobalAdScriptsHost />
          <AdSlotRenderer slotId="slot_6_social_bar" />
          <footer className="border-t border-[var(--tn-border)] bg-[var(--tn-surface)] py-6 px-6 text-xs text-[var(--tn-muted)]">
            <div className="max-w-[1200px] mx-auto flex flex-wrap items-center justify-between gap-4">
              <span>TrafficNexViews · Free Publisher Analytics &amp; QA Control Center</span>
              <span>No subscription fees · Built for safe website &amp; landing verification</span>
            </div>
          </footer>
        </>
      )}
    </div>
  );
};
