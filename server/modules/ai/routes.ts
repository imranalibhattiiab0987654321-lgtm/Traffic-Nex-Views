import { GoogleGenAI, type Content } from '@google/genai';
import express, { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config.ts';
import { store } from '../../db/store.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { aiLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const aiRouter = Router();

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'model']),
  text: z.string().min(1).max(8000),
});

const AttachmentSchema = z.object({
  mimeType: z.string().regex(/^(image|video|audio|text)\/[a-zA-Z0-9.+-]+$/),
  dataBase64: z.string().min(1).max(20_000_000),
  fileName: z.string().max(120).optional(),
});

const AiChatBody = z.object({
  message: z.string().min(1).max(8000),
  history: z.array(ChatMessageSchema).max(20).optional().default([]),
  siteId: z.string().default('site-tn-main'),
  includeWorkspaceContext: z.boolean().default(true),
  attachment: AttachmentSchema.optional(),
});

const INSTALLED_SOFTWARE_GUIDE = `Installed TrafficNexViews Software & Features (100% Free, Zero Charges):
1. Authentication & Security (/auth):
   - Continue with Google ONLY (automatic Google account chooser powered by Firebase Authentication and server-side ID token verification).
   - Role-based access (owner, admin, analyst, viewer), AES-256-GCM encryption for stored secrets, SSRF-protected safeFetch, and SHA-256 hash-chained Audit Log.
2. Dashboard (/):
   - Overall Quality Score ring (0-100), TrafficNexViews 50-Step Advanced Analysis Engine (0/50 -> 50/50), and 6 sub-metrics (Traffic Quality, Session Consistency, Geo Matching, Engagement Score, Bot Detection, Blocklist Status).
   - Current Target URL selector with downward arrow dropdown showing ALL added Website URLs and Direct Link URLs (plus active tabs, completed count, proxy mode, geo match, and cookieless tn.js tracker snippet).
   - Real-Time Visitor World Map, Browser & Device Mix, Automatic Internet Speed Tab Scaling (measures live Mbps/latency and adjusts concurrent tabs from 12 to 1,500+ dynamically), START / Pause / Stop controls, Floating Live Ad Preview screen (rotating every 10–60s as visitors interact), Live Multi-Tab Browser Execution strip, Time-Series chart, Australia Tier-1 High-RPM Benchmarks, and Recent Classified Telemetry via SSE live stream.
3. QA Sessions (/sessions):
   - Scale concurrent QA sessions from 1 up to 1,500+ queued tabs.
   - Live Multi-Tab Browser Window viewports with real-time phase (Loading URL -> Scrolling -> Handling Step -> Checking CTA -> Dwell Active), external Open links, live Probe verification, and configurable Next-Step Automation (Auto-Fill QA Steps / Dismiss Consent Overlays OR Instant Safe Rotation to next device/browser/proxy/URL when external gates appear).
4. URLs Manager (/urls) & Topbar Notifications Bell:
   - Dedicated tabs for Website URLs and Direct Link URLs with per-URL Target Visits, Min/Max Dwell (10s-60s), CTA Button Text, Bulk Import URLs, Save All URLs, Clear Current Tab, and How It Works guide.
   - Automatically detects 18+ / Adult URLs (on add, bulk import, or live HTML probe), sends an instant alert into the topbar Notification Center bell, and runs them on the same continuous multi-device, multi-browser & age-gate QA runner workflow.
   - Enforces public-domain SSRF protection and ad-network domain policy guardrails.
5. Traffic & Devices (/traffic):
   - Traffic modes (Mixed, Social, Organic, Direct), Single vs Rotation device mode, Next-Step Automation Mode (Auto-Fill or Rotate / Fill Only / Instant Rotate), Android / iOS / Web / Desktop filters, 90 real Device & Browser Fingerprint profiles across 20 browser names (Chrome, Safari, Firefox, Edge, Brave, Opera, Opera GX, Samsung Internet, Vivaldi, Arc, DuckDuckGo, UC Browser, Yandex Browser, Tor Browser, Kiwi Browser, Phoenix Browser, Puffin, Chromium, Aloha Browser, Dolphin), 36+ referrer platforms, and 7 QA Telemetry Engines.
6. Proxies (/proxies):
   - 360+ free, 100% active & safe Tier-1 proxies led by Australia (AU), US, GB, CH, CA, DE, FR, ES, JP, NL, SG.
   - Proxy System toggle, Auto-Refresh Free Proxies, Add Single Proxy, and Bulk Import Unlimited (up to 2,000 entries per batch) with encrypted credentials.
7. Ad Networks & RPM Directory (Right-side Floating Button above AI Assistant):
   - Shows 16 major publisher ad networks (Google AdSense, Mediavine, Raptive, Ezoic, Setupad, PubMatic, Adsterra, Monetag, PropellerAds, HilltopAds, Taboola, Outbrain, MGID, AdMaven, ExoClick, PopAds) with country-by-country RPM ranges (AU, US, GB, CH, CA, DE, FR, ES, JP), payout thresholds, and a live Daily/Monthly RPM Revenue Estimator.
8. Live Internet Verification, Real HTTP Delivery & Downloadable Multi-Window Runner (/download):
   - Measures live internet Mbps & RTT latency to auto-scale tabs (12–1,500+), sends real SSRF-safe HTTP/HTTPS page visits with rotated User-Agents & country Accept-Language headers, renders live embedded target webpage tabs when Headless Mode is OFF, and includes an installable Node/Playwright live-browser launcher.`;

aiRouter.get('/ai/status', requireAuth, (_req, res) => {
  const apiKey = config.geminiApiKey || process.env.GEMINI_API_KEY;
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 8);
  res.json({
    configured,
    model: 'gemini-4-hydrogen',
    envVarName: 'GEMINI_API_KEY',
  });
});

function buildSystemInstruction(userId: string, siteId: string, includeWorkspaceContext: boolean): string {
  const base =
    'You are the TrafficNexViews Universal AI Assistant — an expert, friendly, all-knowledge assistant built into the TrafficNexViews platform. ' +
    'You can answer ANY question the user asks: detailed questions about everything installed inside TrafficNexViews (every screen, button, URL flow, live verified proxy node, 90 Android/iOS/Web/Desktop profiles across 20 browsers, 16 Ad Networks & RPM directory, 7 QA engines, 1,500+ sessions, desktop/portable download, security, and troubleshooting), as well as any general question across software engineering, analytics, SEO, marketing, business, math, or everyday topics. ' +
    'Always match the user language naturally (English, Urdu, Roman Urdu, Hindi, etc.). Be accurate, practical, and honest — never invent fake metrics or bypass safety/ad-network policies.\n\n' +
    INSTALLED_SOFTWARE_GUIDE;

  if (!includeWorkspaceContext) return base;

  const ws = store.getUserWorkspace(userId);
  const site = store.sites.get(siteId);
  const siteEvents = store.events.filter((e) => e.siteId === siteId);
  const validEvents = siteEvents.filter((e) => e.quality === 'valid').length;
  const suspiciousEvents = siteEvents.filter((e) => e.quality !== 'valid').length;
  const siteUrls = store.targetUrls.filter((u) => u.siteId === siteId);
  const websiteUrlCount = siteUrls.filter((u) => u.type === 'website').length;
  const directUrlCount = siteUrls.filter((u) => u.type === 'direct_link').length;

  const urlListSummary =
    siteUrls.length > 0
      ? siteUrls
          .slice(0, 20)
          .map(
            (u) =>
              `  * [${u.type === 'direct_link' ? 'Direct Link' : u.type === 'video_link' ? 'Video Link' : 'Website'}] ${u.label}: ${u.url} (visits=${u.targetVisits}, dwell=${u.minDwellSec}-${u.maxDwellSec}s, enabled=${u.enabled})`,
          )
          .join('\n')
      : '  * None added yet';

  const liveProxies = store.proxies.filter((p) => !p.isDemoSeed && p.liveVerified && p.status === 'Online');
  const countryBreakdown = new Map<string, number>();
  for (const p of liveProxies) {
    countryBreakdown.set(p.countryCode, (countryBreakdown.get(p.countryCode) ?? 0) + 1);
  }
  const proxySummary = Array.from(countryBreakdown.entries())
    .slice(0, 20)
    .map(([cc, count]) => `${cc}:${count}`)
    .join(', ');

  const cfg = ws.runnerConfig;
  const activeEngines = Object.entries(cfg.engines)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);

  return (
    `${base}\n\n` +
    `Live Workspace Snapshot (Site: ${site?.name ?? 'Default'} / ${site?.domain ?? 'unknown'}, verified=${String(site?.verified ?? false)}):\n` +
    `- Configured Target URLs (${siteUrls.length} total: ${websiteUrlCount} Website, ${directUrlCount} Direct Link):\n${urlListSummary}\n` +
    `- QA Runner State: status=${ws.qaRunner.status}, analysisStep=${ws.qaRunner.analysisStep}/${ws.qaRunner.analysisTotal}, qualityScore=${ws.qaRunner.qualityScore}, activeViewports=${ws.qaRunner.activeSlots.length}, totalQueued=${ws.qaRunner.totalQueued}, completedVisits=${ws.qaRunner.completedVisits}\n` +
    `- Runner Config: concurrentTabs=${cfg.concurrentTabs}, rpmPreset=${cfg.rpmPreset}, sourceMode=${cfg.sourceMode}, deviceRotation=${cfg.deviceRotation}, os=${cfg.selectedOs.join('/')}, dwell=${cfg.dwellMinSec}-${cfg.dwellMaxSec}s, proxyEnabled=${cfg.proxyEnabled}, skipWebsiteToDirect=${cfg.skipWebsiteToDirect}, activeEngines=${activeEngines.length}/7 (${activeEngines.join(', ')})\n` +
    `- Traffic Events Recorded: ${siteEvents.length} (valid=${validEvents}, flagged/bot=${suspiciousEvents})\n` +
    `- Live Verified Proxy Pool: ${liveProxies.length} active nodes (${proxySummary || 'harvesting'})\n` +
    `- Device & Browser Profiles: ${store.devices.length} profiles\n` +
    `- Security Audit Chain: ${store.auditLog.length} entries, valid=${store.verifyAuditChain().valid}`
  );
}

aiRouter.post(
  '/ai/chat',
  requireAuth,
  aiLimiter,
  express.json({ limit: '16mb' }),
  validateRequest({ body: AiChatBody }),
  async (req, res, next) => {
    try {
      const apiKey = config.geminiApiKey || process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        throw new ApiError(
          503,
          'GEMINI_NOT_CONFIGURED',
          'Gemini AI service is not configured. Please add GEMINI_API_KEY in Settings > Secrets.',
        );
      }

      const body = req.body as z.infer<typeof AiChatBody>;
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const contents: Content[] = body.history.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      }));

      const userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (body.attachment) {
        userParts.push({
          inlineData: {
            mimeType: body.attachment.mimeType,
            data: body.attachment.dataBase64,
          },
        });
      }
      userParts.push({ text: body.message });
      contents.push({ role: 'user', parts: userParts });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction: buildSystemInstruction(req.user!.id, body.siteId, body.includeWorkspaceContext),
        },
      });

      const reply = response.text ?? 'I processed your request, but no text output was returned.';

      store.appendAudit(req.user!.id, 'AI_ASSISTANT_QUERY', `site:${body.siteId}`, {
        hasAttachment: Boolean(body.attachment),
        attachmentMime: body.attachment?.mimeType ?? null,
      });

      res.json({
        reply,
        model: 'Gemini 4 Hydrogen',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof ApiError) {
        next(err);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gemini request failed';
      next(new ApiError(502, 'AI_UPSTREAM_ERROR', msg));
    }
  },
);
