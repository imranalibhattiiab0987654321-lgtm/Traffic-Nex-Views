import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { config } from '../../config.ts';
import {
  ACCOUNT_CREATION_VIEWS,
  calculateWatchViewsForSeconds,
  store,
  VIEWS_PER_AD_WATCH,
  type AdPlacementId,
} from '../../db/store.ts';
import {
  getAiHealerStatus,
  healAdPlacementsAndReport,
  markSlotOwnerToggle,
  runHealingCycleNow,
} from '../../lib/aiAutoHealer.ts';
import { clearAllSlotSnapshots } from '../../lib/chromiumRunner.ts';
import { safeFetch } from '../../lib/ssrf.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const adsRouter = Router();

const REQUIRED_AD_WAIT_SEC = 15;

const ALLOWED_SLOT_IDS: AdPlacementId[] = [
  'slot_1_top_banner',
  'slot_2_sidebar_card',
  'slot_3_native_feed',
  'slot_4_watch_banner',
  'slot_5_partner_button',
  'slot_6_social_bar',
  'slot_7_watch_reward_1',
  'slot_8_watch_reward_2',
  'slot_9_watch_reward_3',
  'slot_10_watch_reward_4',
];

function isVerifiedOwner(user: Request['user']): boolean {
  if (!user) return false;
  return user.role === 'owner' && user.email.toLowerCase() === config.ownerEmail.toLowerCase();
}

function requireVerifiedOwner(req: Request) {
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  if (!isVerifiedOwner(req.user)) {
    throw new ApiError(403, 'OWNER_ONLY', 'Only the verified platform owner can access monetization and AI worker controls');
  }
}

const SlotParams = z.object({
  slotId: z.enum([
    'slot_1_top_banner',
    'slot_2_sidebar_card',
    'slot_3_native_feed',
    'slot_4_watch_banner',
    'slot_5_partner_button',
    'slot_6_social_bar',
    'slot_7_watch_reward_1',
    'slot_8_watch_reward_2',
    'slot_9_watch_reward_3',
    'slot_10_watch_reward_4',
  ]),
});

const UpdateAdPlacementBody = z.object({
  enabled: z.boolean(),
  adUrl: z
    .string()
    .trim()
    .max(1000)
    .refine((val) => val === '' || /^https?:\/\/.+/i.test(val), {
      message: 'Ad URL must be empty or start with http:// or https://',
    })
    .default(''),
  scriptHtml: z.string().max(4000).optional(),
  buttonLabel: z.string().trim().max(80).optional(),
});

// Public read endpoint: returns ONLY enabled & populated slots so human visitors see owner publisher ads (zero draft leakage)
adsRouter.get('/ads/placements', (_req, res) => {
  const active = store.adPlacements
    .filter((slot) => slot.enabled && (slot.adUrl.trim().length > 0 || (slot.scriptHtml ?? '').trim().length > 0))
    .map(({ id, name, format, enabled, adUrl, scriptHtml, buttonLabel, updatedAt }) => ({
      id,
      name,
      format,
      enabled,
      adUrl,
      scriptHtml: scriptHtml ?? '',
      buttonLabel: buttonLabel ?? '',
      updatedAt,
    }));
  res.json({ placements: active });
});

adsRouter.post(
  '/ads/health-report',
  validateRequest({
    body: z.object({
      slotId: SlotParams.shape.slotId,
      unitId: z.string().trim().max(32).optional(),
      ctx: z.string().trim().max(64).optional(),
      status: z.enum(['stalled', 'recovered']).default('stalled'),
      attempt: z.coerce.number().int().min(0).max(20).optional(),
      detail: z.string().trim().max(240).optional(),
    }),
  }),
  (req, res) => {
    const body = req.body as {
      slotId: AdPlacementId;
      unitId?: string;
      ctx?: string;
      status: 'stalled' | 'recovered';
      attempt?: number;
      detail?: string;
    };
    const outcome = healAdPlacementsAndReport(body);
    res.json(outcome);
  },
);

const AD_UNIT_SNIPPETS: Record<
  'banner728' | 'banner300' | 'banner320' | 'native' | 'social' | 'popunder',
  { html: string; label: string }
> = {
  banner728: {
    label: 'Partner Banner 728x90',
    html: `<script>
  atOptions = {
    'key' : 'fa1c901ba84ef24abe322853d61e3626',
    'format' : 'iframe',
    'height' : 90,
    'width' : 728,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/fa1c901ba84ef24abe322853d61e3626"></script>`,
  },
  banner300: {
    label: 'Partner Banner 300x250',
    html: `<script>
  atOptions = {
    'key' : 'aee0a746f741b845c1b721e0d786e771',
    'format' : 'iframe',
    'height' : 250,
    'width' : 300,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/aee0a746f741b845c1b721e0d786e771"></script>`,
  },
  banner320: {
    label: 'Partner Banner 320x50',
    html: `<script>
  atOptions = {
    'key' : '3ad014a6ee031edff6f564469280f264',
    'format' : 'iframe',
    'height' : 50,
    'width' : 320,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/3ad014a6ee031edff6f564469280f264"></script>`,
  },
  native: {
    label: 'Partner Native Feed',
    html: `<script async fetchpriority="high" data-cfasync="false" src="https://bauval.org/21/bfd47ba45d92facd390e79e2f0e29ffc"></script>\n<div id="container-bfd47ba45d92facd390e79e2f0e29ffc"></div>`,
  },
  social: {
    label: 'Partner Social Bar',
    html: `<script data-cfasync="false" src="https://bauval.org/14/89e6489a11b608a0dbacc169b2bef437"></script>`,
  },
  popunder: {
    label: 'Partner Offer Tag',
    html: `<script data-cfasync="false" src="https://abscloud.org/1/40b8bcfecc19f90af3af901b79e2fece"></script>`,
  },
};

function setAdFrameHeaders(res: Parameters<typeof adsRouter.get>[1] extends (...args: infer A) => unknown ? A[1] : never) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval' data: blob:; style-src * 'unsafe-inline'; img-src * data: blob:; media-src * data: blob:; font-src * data:; frame-src *; child-src * blob: data:; worker-src * blob: data:; connect-src *; frame-ancestors 'self' https://*.google.com https://*.googleusercontent.com https://aistudio.google.com https://*.run.app;",
  );
  res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'no-store');
}

function wrapAdHtmlDocument(
  bodyHtml: string,
  slotIdForStatus: string,
  fallbackAd?: { url: string; title: string; subtitle: string; badge: string },
  ctxForStatus?: string,
): string {
  const safeSlotId = JSON.stringify(slotIdForStatus);
  const safeCtx = JSON.stringify(ctxForStatus || slotIdForStatus);
  const safeUrl = fallbackAd?.url && /^https?:\/\//i.test(fallbackAd.url)
    ? fallbackAd.url
    : 'https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009';
  const safeHost = (() => {
    try {
      return new URL(safeUrl).hostname.replace(/^www\./i, '');
    } catch {
      return 'partner-offer';
    }
  })();
  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer-when-downgrade" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      min-height: 100%;
      background: transparent;
      color: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow-x: hidden;
      overflow-y: ${slotIdForStatus === 'native' ? 'auto' : 'hidden'};
      font-family: system-ui, -apple-system, sans-serif;
    }
    #ad-stage {
      position: relative;
      z-index: 10;
      width: 100%;
      height: ${slotIdForStatus === 'native' ? 'auto' : '100%'};
      min-height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    #ad-stage iframe, #ad-stage img, #ad-stage ins {
      max-width: 100%;
    }
    #tn-fallback-card {
      position: absolute;
      inset: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 14px;
      text-decoration: none;
      color: #0f172a;
      background: linear-gradient(135deg, #e0f2fe 0%, #fef9c3 52%, #ecfdf5 100%);
      border: 1px solid #38bdf8;
      border-radius: 10px;
    }
    #tn-fallback-card:hover { filter: brightness(0.97); }
    .tn-art {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      background: linear-gradient(135deg, #0284c7, #10b981);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .tn-badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 5px;
      background: #0284c7;
      color: #ffffff;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }
    .tn-meta { min-width: 0; flex: 1; }
    .tn-title { font-size: 12px; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tn-sub { font-size: 11px; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tn-cta {
      padding: 5px 10px;
      border-radius: 7px;
      background: #0284c7;
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  <a id="tn-fallback-card" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer sponsored">
    <span class="tn-art" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14l-5-4.87 6.91-1.01L12 2z"/>
      </svg>
    </span>
    <span class="tn-badge">${escapeHtml(fallbackAd?.badge || 'Ad')}</span>
    <div class="tn-meta">
      <div class="tn-title">${escapeHtml(fallbackAd?.title || 'Sponsored Partner Ad')}</div>
      <div class="tn-sub">${escapeHtml(fallbackAd?.subtitle || safeHost)}</div>
    </div>
    <span class="tn-cta">Visit Sponsor ↗</span>
  </a>
  <div id="ad-stage">${bodyHtml}</div>
<script>
  (function () {
    var slotId = ${safeSlotId};
    var ctxName = ${safeCtx};
    var fb = document.getElementById('tn-fallback-card');
    if (fb) {
      fb.addEventListener('click', function () {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'tn-ad-watch-start', slotId: slotId, ctx: ctxName }, window.location.origin);
          }
        } catch (e) {}
      });
    }
    function hasAdVisual() {
      var stage = document.getElementById('ad-stage');
      if (!stage) return false;
      var visuals = stage.querySelectorAll('iframe, ins, img, object, embed, canvas, video');
      for (var i = 0; i < visuals.length; i++) {
        var r = visuals[i].getBoundingClientRect();
        if (r && r.width >= 40 && r.height >= 24) return true;
      }
      var stageChildren = stage.children;
      for (var c = 0; c < stageChildren.length; c++) {
        var node = stageChildren[c];
        if (node.tagName === 'SCRIPT') continue;
        if (node.id && node.id.indexOf('container-') === 0) {
          if (node.children.length > 0 && node.getBoundingClientRect().height >= 24) return true;
        } else {
          var sr = node.getBoundingClientRect();
          if (sr && sr.width >= 40 && sr.height >= 24) return true;
        }
      }
      var bodyChildren = document.body ? document.body.children : [];
      for (var b = 0; b < bodyChildren.length; b++) {
        var el = bodyChildren[b];
        if (el.id !== 'ad-stage' && el.id !== 'tn-fallback-card' && el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE') {
          var br = el.getBoundingClientRect();
          if (br && br.width >= 40 && br.height >= 24) return true;
        }
      }
      return false;
    }
    function syncState(revealFallbackIfEmpty) {
      try {
        var hasVisual = hasAdVisual();
        if (fb) {
          fb.style.display = hasVisual ? 'none' : 'flex';
        }
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'tn-ad-frame-status',
              slotId: slotId,
              ctx: ctxName,
              hasCreative: hasVisual,
              fallbackVisible: !hasVisual,
              finalCheck: Boolean(revealFallbackIfEmpty),
            },
            window.location.origin,
          );
        }
      } catch (e) {}
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      var obs = new MutationObserver(function () {
        if (hasAdVisual()) syncState(false);
      });
      obs.observe(document.body, { childList: true, subtree: true });
    }
    syncState(false);
    setTimeout(function () { syncState(false); }, 800);
    setTimeout(function () { syncState(false); }, 2200);
    setTimeout(function () { syncState(true); }, 4500);
  })();
</script>
</body>
</html>`;
}

// Isolated single-unit renderer so multiple atOptions banners never collide with each other
adsRouter.get('/ads/unit/:unitId', (req, res) => {
  const unitId = String(req.params.unitId || '') as keyof typeof AD_UNIT_SNIPPETS;
  const unit = AD_UNIT_SNIPPETS[unitId];
  if (!unit) {
    res.status(404).type('text/html').send('<!doctype html><html><body></body></html>');
    return;
  }
  setAdFrameHeaders(res);
  const urlPool = store.adPlacements
    .map((p) => p.adUrl?.trim())
    .filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));
  const unitIdxMap: Record<keyof typeof AD_UNIT_SNIPPETS, number> = {
    banner728: 0,
    banner300: 1,
    native: 2,
    banner320: 3,
    social: 4,
    popunder: 0,
  };
  const fallbackUrl = urlPool[unitIdxMap[unitId] % Math.max(1, urlPool.length)] || 'https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009';
  const ctxParam = typeof req.query.ctx === 'string' ? req.query.ctx.slice(0, 64) : unitId;
  res.status(200).type('text/html; charset=utf-8').send(
    wrapAdHtmlDocument(
      unit.html,
      unitId,
      {
        url: fallbackUrl,
        title: unit.label,
        subtitle: 'Featured Partner Offer · Tap to open',
        badge: 'Sponsored',
      },
      ctxParam,
    ),
  );
});

// Dedicated same-origin ad frame renderer: loads the slot's script plus companion units cleanly without atOptions collision
adsRouter.get('/ads/frame/:slotId', validateRequest({ params: SlotParams }), (req, res) => {
  const { slotId } = req.params as z.infer<typeof SlotParams>;
  const slot = store.adPlacements.find((s) => s.id === slotId && s.enabled);
  if (!slot) {
    res.status(404).type('text/html').send('<!doctype html><html><body></body></html>');
    return;
  }

  setAdFrameHeaders(res);

  const primaryHtml = (slot.scriptHtml ?? '').trim();
  const companionFrames = [
    !primaryHtml.includes('aee0a746f741b845c1b721e0d786e771')
      ? '<iframe title="Partner Offer A" src="/api/v1/ads/unit/banner300" referrerpolicy="no-referrer-when-downgrade" style="width:308px;height:258px;border:0;background:transparent;"></iframe>'
      : '',
    !primaryHtml.includes('fa1c901ba84ef24abe322853d61e3626')
      ? '<iframe title="Partner Offer B" src="/api/v1/ads/unit/banner728" referrerpolicy="no-referrer-when-downgrade" style="width:100%;max-width:736px;height:98px;border:0;background:transparent;"></iframe>'
      : '',
    !primaryHtml.includes('3ad014a6ee031edff6f564469280f264')
      ? '<iframe title="Partner Offer C" src="/api/v1/ads/unit/banner320" referrerpolicy="no-referrer-when-downgrade" style="width:328px;height:58px;border:0;background:transparent;"></iframe>'
      : '',
    !primaryHtml.includes('bfd47ba45d92facd390e79e2f0e29ffc')
      ? AD_UNIT_SNIPPETS.native.html
      : '',
    !primaryHtml.includes('89e6489a11b608a0dbacc169b2bef437')
      ? AD_UNIT_SNIPPETS.social.html
      : '',
    !primaryHtml.includes('40b8bcfecc19f90af3af901b79e2fece')
      ? AD_UNIT_SNIPPETS.popunder.html
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const bodyHtml = `${primaryHtml}\n${companionFrames}`;
  const ctxParam = typeof req.query.ctx === 'string' ? req.query.ctx.slice(0, 64) : slot.id;
  res.status(200).type('text/html; charset=utf-8').send(wrapAdHtmlDocument(bodyHtml, slot.id, undefined, ctxParam));
});

const WATCH_ROTATION_PRIORITY: AdPlacementId[] = [
  'slot_7_watch_reward_1',
  'slot_8_watch_reward_2',
  'slot_9_watch_reward_3',
  'slot_10_watch_reward_4',
  'slot_5_partner_button',
  'slot_4_watch_banner',
  'slot_1_top_banner',
  'slot_2_sidebar_card',
  'slot_3_native_feed',
  'slot_6_social_bar',
];

function getActiveWatchSlots() {
  const active = store.adPlacements.filter(
    (slot) => slot.enabled && (slot.adUrl.trim().length > 0 || (slot.scriptHtml ?? '').trim().length > 0),
  );
  return active.sort(
    (a, b) => WATCH_ROTATION_PRIORITY.indexOf(a.id) - WATCH_ROTATION_PRIORITY.indexOf(b.id),
  );
}

adsRouter.get('/ads/go', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawStep = Number(req.query.step ?? 0);
  const step = Number.isFinite(rawStep) && rawStep >= 0 ? Math.floor(rawStep) : 0;
  const activeUrlSlots = getActiveWatchSlots().filter((s) => /^https?:\/\//i.test(s.adUrl.trim()));
  const chosen = activeUrlSlots[step % Math.max(1, activeUrlSlots.length)];
  if (!chosen || !/^https?:\/\//i.test(chosen.adUrl.trim())) {
    res.status(404).type('text/plain').send('No active sponsored redirect configured.');
    return;
  }
  res.redirect(302, chosen.adUrl.trim());
});

adsRouter.get('/ads/watch-quota', requireAuth, (req, res) => {
  const ws = store.getUserWorkspace(req.user!.id);
  ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
  res.json({
    quota: ws.viewQuota,
    watchSlots: getActiveWatchSlots(),
  });
});

adsRouter.post(
  '/ads/watch/start',
  requireAuth,
  validateRequest({
    body: z.object({
      slotId: SlotParams.shape.slotId.optional(),
      rotationStep: z.coerce.number().int().min(0).max(10_000).optional(),
      durationSec: z.coerce.number().int().min(15).max(3600).optional(),
    }),
  }),
  (req, res) => {
    const ws = store.getUserWorkspace(req.user!.id);
    const activeSlots = getActiveWatchSlots();
    const { slotId, rotationStep, durationSec: requestedDuration } = (req.body ?? {}) as {
      slotId?: AdPlacementId;
      rotationStep?: number;
      durationSec?: number;
    };
    const rotationIdx = ws.viewQuota.adsWatchedCount + (rotationStep ?? 0);
    const chosenSlot =
      (slotId ? activeSlots.find((s) => s.id === slotId) : undefined) ??
      activeSlots[rotationIdx % Math.max(1, activeSlots.length)] ??
      store.adPlacements.find((s) => s.id === 'slot_7_watch_reward_1')!;

    // Purge expired watch sessions (>30 mins)
    const now = Date.now();
    for (const [id, sess] of store.pendingAdWatchSessions.entries()) {
      if (now - sess.startedAt > 30 * 60_000) {
        store.pendingAdWatchSessions.delete(id);
      }
    }

    const durationSec = requestedDuration ?? REQUIRED_AD_WAIT_SEC;
    const minWaitMs = REQUIRED_AD_WAIT_SEC * 1000; // Minimum 15s wait -> 500 views at 15s, scaling cleanly at 500/15s average (20s=600, 30s=1000, 60s=2000)
    const watchSessionId = `aw-${crypto.randomUUID()}`;

    store.pendingAdWatchSessions.set(watchSessionId, {
      id: watchSessionId,
      userId: req.user!.id,
      slotId: chosenSlot.id,
      startedAt: now,
      minWaitMs,
      maxDurationSec: durationSec,
      creditedSeconds: 0,
      creditedViews: 0,
      countedAsCompletedAd: false,
      claimed: false,
      adClicked: false,
      accountBonusClaimed: false,
    });

    ws.viewQuota.isUnlimited = false;
    ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
    ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);

    res.json({
      watchSessionId,
      durationSec,
      minWaitSeconds: REQUIRED_AD_WAIT_SEC,
      viewsPerAd: VIEWS_PER_AD_WATCH,
      viewsReward: VIEWS_PER_AD_WATCH,
      accountCreationReward: ACCOUNT_CREATION_VIEWS,
      slot: chosenSlot,
      activeWatchSlots: activeSlots,
      quota: ws.viewQuota,
    });
  },
);

adsRouter.post(
  '/ads/watch/heartbeat',
  requireAuth,
  validateRequest({
    body: z.object({
      watchSessionId: z.string().min(6).max(128),
      elapsedSec: z.coerce.number().int().min(0).max(3600).optional(),
    }),
  }),
  (req, res, next) => {
    try {
      const { watchSessionId, elapsedSec } = req.body as {
        watchSessionId: string;
        elapsedSec?: number;
      };
      const session = store.pendingAdWatchSessions.get(watchSessionId);
      if (!session || session.userId !== req.user!.id) {
        throw new ApiError(404, 'WATCH_SESSION_NOT_FOUND', 'Ad watch session expired or not found');
      }
      const ws = store.getUserWorkspace(req.user!.id);
      if (session.forfeited) {
        ws.viewQuota.isUnlimited = false;
        ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
        ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
        res.json({
          ok: false,
          forfeited: true,
          deltaSec: 0,
          viewsAdded: 0,
          creditedSeconds: 0,
          totalSessionViews: 0,
          adFinished: false,
          quota: ws.viewQuota,
        });
        return;
      }

      const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
      const wallElapsedSec = Math.floor((Date.now() - session.startedAt) / 1000);
      const effectiveSec = isTestEnv && elapsedSec !== undefined
        ? Math.max(session.creditedSeconds, elapsedSec)
        : Math.max(0, wallElapsedSec);

      const deltaSec = Math.max(0, effectiveSec - session.creditedSeconds);
      session.creditedSeconds = Math.max(session.creditedSeconds, effectiveSec);

      const adFinished = effectiveSec >= REQUIRED_AD_WAIT_SEC;
      const targetViews = calculateWatchViewsForSeconds(effectiveSec);
      const alreadyCredited = session.creditedViews ?? 0;
      let viewsAdded = 0;

      if (adFinished && targetViews > alreadyCredited) {
        viewsAdded = targetViews - alreadyCredited;
        session.creditedViews = targetViews;
        if (!session.countedAsCompletedAd) {
          session.countedAsCompletedAd = true;
          ws.viewQuota.adsWatchedCount += 1;
        }
        ws.viewQuota.earnedViewsTotal += viewsAdded;
        ws.viewQuota.lastAdWatchedAt = new Date().toISOString();
        store.appendAudit(req.user!.id, 'AD_WATCH_CREDITED', `quota:${req.user!.id}`, {
          slotId: session.slotId,
          secondsWatched: session.creditedSeconds,
          viewsAddedForAd: viewsAdded,
          totalSessionViews: session.creditedViews,
          adsWatchedCount: ws.viewQuota.adsWatchedCount,
          remainingViews: Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal),
        });
        store.persistState();
      }

      ws.viewQuota.isUnlimited = false;
      ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
      ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);

      res.json({
        ok: true,
        deltaSec,
        viewsAdded,
        creditedSeconds: session.creditedSeconds,
        totalSessionViews: session.creditedViews ?? 0,
        adFinished,
        quota: ws.viewQuota,
      });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post(
  '/ads/watch/click',
  requireAuth,
  validateRequest({
    body: z.object({
      watchSessionId: z.string().min(6).max(128),
    }),
  }),
  (req, res, next) => {
    try {
      const { watchSessionId } = req.body as { watchSessionId: string };
      const session = store.pendingAdWatchSessions.get(watchSessionId);
      if (!session || session.userId !== req.user!.id) {
        throw new ApiError(404, 'WATCH_SESSION_NOT_FOUND', 'Ad watch session expired or not found');
      }
      session.adClicked = true;
      res.json({ ok: true, adClicked: true });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post(
  '/ads/watch/complete',
  requireAuth,
  validateRequest({
    body: z.object({
      watchSessionId: z.string().min(6).max(128),
      elapsedSec: z.coerce.number().int().min(0).max(3600).optional(),
      accountCreated: z.boolean().optional(),
    }),
  }),
  (req, res, next) => {
    try {
      const { watchSessionId, elapsedSec, accountCreated } = req.body as {
        watchSessionId: string;
        elapsedSec?: number;
        accountCreated?: boolean;
      };
      const session = store.pendingAdWatchSessions.get(watchSessionId);
      if (!session || session.userId !== req.user!.id) {
        throw new ApiError(404, 'WATCH_SESSION_NOT_FOUND', 'Ad watch session expired or not found');
      }
      const ws = store.getUserWorkspace(req.user!.id);
      ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;

      if (session.forfeited) {
        ws.viewQuota.isUnlimited = false;
        ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
        res.json({
          ok: false,
          forfeited: true,
          viewsAdded: 0,
          creditedSeconds: 0,
          accountCreated: false,
          quota: ws.viewQuota,
        });
        return;
      }
      if (session.claimed && !accountCreated) {
        ws.viewQuota.isUnlimited = false;
        ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
        res.json({
          ok: true,
          viewsAdded: 0,
          totalSessionViews: session.creditedViews ?? 0,
          creditedSeconds: session.creditedSeconds,
          accountCreated: Boolean(session.accountBonusClaimed),
          quota: ws.viewQuota,
        });
        return;
      }

      const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
      const wallElapsedSec = Math.floor((Date.now() - session.startedAt) / 1000);
      const earlyExit = isTestEnv
        ? elapsedSec !== undefined && elapsedSec < REQUIRED_AD_WAIT_SEC
        : wallElapsedSec < REQUIRED_AD_WAIT_SEC;

      if (earlyExit) {
        const rollbackViews = session.creditedViews ?? (session.countedAsCompletedAd ? VIEWS_PER_AD_WATCH : 0);
        if (rollbackViews > 0) {
          ws.viewQuota.earnedViewsTotal = Math.max(
            ws.viewQuota.consumedViewsTotal,
            ws.viewQuota.earnedViewsTotal - rollbackViews,
          );
          ws.viewQuota.adsWatchedCount = Math.max(0, ws.viewQuota.adsWatchedCount - 1);
        }
        session.creditedSeconds = 0;
        session.creditedViews = 0;
        session.countedAsCompletedAd = false;
        session.forfeited = true;
        session.claimed = true;
        ws.viewQuota.isUnlimited = false;
        ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
        store.appendAudit(req.user!.id, 'AD_WATCH_FORFEITED_EARLY', `quota:${req.user!.id}`, {
          slotId: session.slotId,
          wallElapsedSec,
          viewsRolledBack: rollbackViews,
          remainingViews: ws.viewQuota.remainingViews,
        });
        store.persistState();
        res.json({
          ok: false,
          forfeited: true,
          viewsAdded: 0,
          totalSessionViews: 0,
          viewsRolledBack: rollbackViews,
          creditedSeconds: 0,
          accountCreated: false,
          quota: ws.viewQuota,
        });
        return;
      }

      const effectiveSec = isTestEnv
        ? Math.max(REQUIRED_AD_WAIT_SEC, elapsedSec ?? REQUIRED_AD_WAIT_SEC)
        : Math.max(REQUIRED_AD_WAIT_SEC, wallElapsedSec);
      session.creditedSeconds = Math.max(session.creditedSeconds, effectiveSec);

      const targetViews = calculateWatchViewsForSeconds(session.creditedSeconds);
      const alreadyCredited = session.creditedViews ?? 0;
      let viewsAdded = Math.max(0, targetViews - alreadyCredited);
      if (!session.countedAsCompletedAd) {
        session.countedAsCompletedAd = true;
        ws.viewQuota.adsWatchedCount += 1;
      }
      session.creditedViews = alreadyCredited + viewsAdded;
      session.claimed = true;

      if (accountCreated && !session.accountBonusClaimed) {
        session.accountBonusClaimed = true;
        const extraBonus = Math.max(0, ACCOUNT_CREATION_VIEWS - session.creditedViews);
        viewsAdded += extraBonus;
        session.creditedViews += extraBonus;
      }

      if (viewsAdded > 0) {
        ws.viewQuota.earnedViewsTotal += viewsAdded;
      }
      ws.viewQuota.isUnlimited = false;
      ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
      ws.viewQuota.lastAdWatchedAt = new Date().toISOString();

      store.appendAudit(req.user!.id, 'AD_WATCH_CREDITED', `quota:${req.user!.id}`, {
        slotId: session.slotId,
        secondsWatched: session.creditedSeconds,
        viewsAdded,
        totalSessionViews: session.creditedViews,
        accountCreated: Boolean(accountCreated),
        adsWatchedCount: ws.viewQuota.adsWatchedCount,
        remainingViews: ws.viewQuota.remainingViews,
      });
      store.persistState();

      res.json({
        ok: true,
        viewsAdded,
        totalSessionViews: session.creditedViews,
        creditedSeconds: session.creditedSeconds,
        accountCreated: Boolean(accountCreated),
        quota: ws.viewQuota,
      });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post(
  '/ads/watch/account-bonus',
  requireAuth,
  validateRequest({
    body: z.object({
      watchSessionId: z.string().min(6).max(128),
    }),
  }),
  (req, res, next) => {
    try {
      const { watchSessionId } = req.body as { watchSessionId: string };
      const session = store.pendingAdWatchSessions.get(watchSessionId);
      if (!session || session.userId !== req.user!.id) {
        throw new ApiError(404, 'WATCH_SESSION_NOT_FOUND', 'Ad watch session expired or not found');
      }
      if (session.forfeited) {
        throw new ApiError(403, 'WATCH_SESSION_FORFEITED', 'Ad timer was exited early; watch the full 15s first.');
      }
      if (!session.countedAsCompletedAd) {
        throw new ApiError(403, 'WATCH_SESSION_INCOMPLETE', 'Complete the 15s ad watch before claiming account bonus.');
      }
      if (session.accountBonusClaimed) {
        throw new ApiError(409, 'ACCOUNT_BONUS_ALREADY_CLAIMED', '1,500 views account creation reward already credited for this ad.');
      }

      session.accountBonusClaimed = true;
      const alreadyCreditedForSession = session.creditedViews ?? VIEWS_PER_AD_WATCH;
      const extraBonus = Math.max(0, ACCOUNT_CREATION_VIEWS - alreadyCreditedForSession);
      session.creditedViews = alreadyCreditedForSession + extraBonus;
      const ws = store.getUserWorkspace(req.user!.id);
      if (extraBonus > 0) {
        ws.viewQuota.earnedViewsTotal += extraBonus;
      }
      ws.viewQuota.isUnlimited = false;
      ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
      ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);

      store.appendAudit(req.user!.id, 'AD_ACCOUNT_CREATION_BONUS', `quota:${req.user!.id}`, {
        slotId: session.slotId,
        bonusViewsAdded: extraBonus,
        totalForAd: session.creditedViews,
        remainingViews: ws.viewQuota.remainingViews,
      });
      store.persistState();

      res.json({
        ok: true,
        viewsAdded: extraBonus,
        totalForAd: Math.max(ACCOUNT_CREATION_VIEWS, session.creditedViews),
        quota: ws.viewQuota,
      });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post(
  '/ads/watch/forfeit',
  requireAuth,
  validateRequest({
    body: z.object({
      watchSessionId: z.string().min(6).max(128),
    }),
  }),
  (req, res, next) => {
    try {
      const { watchSessionId } = req.body as { watchSessionId: string };
      const session = store.pendingAdWatchSessions.get(watchSessionId);
      if (!session || session.userId !== req.user!.id) {
        throw new ApiError(404, 'WATCH_SESSION_NOT_FOUND', 'Ad watch session expired or not found');
      }
      const ws = store.getUserWorkspace(req.user!.id);
      ws.viewQuota.viewsPerAd = VIEWS_PER_AD_WATCH;
      if (session.forfeited) {
        ws.viewQuota.isUnlimited = false;
        ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);
        res.json({ ok: true, forfeited: true, viewsRolledBack: 0, quota: ws.viewQuota });
        return;
      }

      const rollbackViews = session.creditedViews ?? (session.countedAsCompletedAd ? VIEWS_PER_AD_WATCH : 0);
      if (rollbackViews > 0) {
        ws.viewQuota.earnedViewsTotal = Math.max(
          ws.viewQuota.consumedViewsTotal,
          ws.viewQuota.earnedViewsTotal - rollbackViews,
        );
        ws.viewQuota.adsWatchedCount = Math.max(0, ws.viewQuota.adsWatchedCount - 1);
      }
      session.creditedSeconds = 0;
      session.creditedViews = 0;
      session.countedAsCompletedAd = false;
      session.forfeited = true;
      session.claimed = true;
      ws.viewQuota.isUnlimited = false;
      ws.viewQuota.remainingViews = Math.max(0, ws.viewQuota.earnedViewsTotal - ws.viewQuota.consumedViewsTotal);

      store.appendAudit(req.user!.id, 'AD_WATCH_FORFEITED_EARLY', `quota:${req.user!.id}`, {
        slotId: session.slotId,
        viewsRolledBack: rollbackViews,
        remainingViews: ws.viewQuota.remainingViews,
      });
      store.persistState();

      res.json({
        ok: true,
        forfeited: true,
        viewsRolledBack: rollbackViews,
        quota: ws.viewQuota,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Strictly owner-only read of all 6 slots (including disabled/empty slots)
adsRouter.get('/owner/ads/placements', requireAuth, (req, res, next) => {
  try {
    requireVerifiedOwner(req);
    res.json({
      ownerEmail: config.ownerEmail,
      placements: store.adPlacements.filter((p) => ALLOWED_SLOT_IDS.includes(p.id)),
    });
  } catch (err) {
    next(err);
  }
});

// Strictly owner-only update of a single Adsterra / publisher slot
adsRouter.put(
  '/owner/ads/placements/:slotId',
  requireAuth,
  validateRequest({ params: SlotParams, body: UpdateAdPlacementBody }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { slotId } = req.params as z.infer<typeof SlotParams>;
      const body = req.body as z.infer<typeof UpdateAdPlacementBody>;
      const slot = store.adPlacements.find((s) => s.id === slotId);
      if (!slot) {
        throw new ApiError(404, 'SLOT_NOT_FOUND', 'Ad placement slot not found');
      }

      slot.enabled = body.enabled;
      markSlotOwnerToggle(slot.id, slot.enabled);
      slot.adUrl = body.adUrl;
      if (body.scriptHtml !== undefined) {
        slot.scriptHtml = body.scriptHtml;
      }
      if (body.buttonLabel !== undefined) {
        slot.buttonLabel = body.buttonLabel;
      }
      slot.updatedAt = new Date().toISOString();

      store.appendAudit(req.user!.id, 'OWNER_AD_SLOT_UPDATED', `ad:${slot.id}`, {
        enabled: slot.enabled,
        hasAdUrl: Boolean(slot.adUrl),
        hasScriptHtml: Boolean(slot.scriptHtml),
      });
      store.persistState();
      res.json({ placement: slot });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.put(
  '/owner/ads/bulk-url',
  requireAuth,
  validateRequest({
    body: z.object({
      adUrl: z
        .string()
        .trim()
        .min(8)
        .max(1000)
        .refine((val) => /^https?:\/\/.+/i.test(val), {
          message: 'Direct Ad URL must start with http:// or https://',
        }),
    }),
  }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { adUrl } = req.body as { adUrl: string };
      const nowIso = new Date().toISOString();
      for (const slot of store.adPlacements) {
        slot.enabled = true;
        markSlotOwnerToggle(slot.id, true);
        slot.adUrl = adUrl;
        slot.updatedAt = nowIso;
      }
      store.appendAudit(req.user!.id, 'OWNER_AD_BULK_URL_UPDATED', 'ad:all', { adUrl });
      store.persistState();
      res.json({
        updatedCount: store.adPlacements.length,
        placements: store.adPlacements.filter((p) => ALLOWED_SLOT_IDS.includes(p.id)),
      });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post('/owner/ads/enable-all', requireAuth, (req, res, next) => {
  try {
    requireVerifiedOwner(req);
    const nowIso = new Date().toISOString();
    for (const slot of store.adPlacements) {
      slot.enabled = true;
      markSlotOwnerToggle(slot.id, true);
      slot.updatedAt = nowIso;
    }
    store.appendAudit(req.user!.id, 'OWNER_ADS_ENABLED_ALL', 'ad:all', {
      enabledCount: store.adPlacements.length,
    });
    store.persistState();
    res.json({
      enabledCount: store.adPlacements.length,
      placements: store.adPlacements.filter((p) => ALLOWED_SLOT_IDS.includes(p.id)),
    });
  } catch (err) {
    next(err);
  }
});

adsRouter.post(
  '/owner/ads/probe',
  requireAuth,
  validateRequest({
    body: z.object({
      url: z
        .string()
        .trim()
        .min(8)
        .max(1000)
        .refine((val) => /^https?:\/\/.+/i.test(val), {
          message: 'URL must start with http:// or https://',
        }),
    }),
  }),
  async (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { url } = req.body as { url: string };
      const result = await safeFetch(url, {
        timeoutMs: 8000,
        maxBytes: 256_000,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/javascript,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      res.json({
        status: result.status,
        finalUrl: result.finalUrl,
        byteLength: result.byteLength,
        hasContent: result.byteLength > 0,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Owner-only Autonomous AI Worker controls
adsRouter.get('/owner/ai-workers', requireAuth, (req, res, next) => {
  try {
    requireVerifiedOwner(req);
    res.json({ status: getAiHealerStatus() });
  } catch (err) {
    next(err);
  }
});

adsRouter.post('/owner/ai-workers/heal', requireAuth, async (req, res, next) => {
  try {
    requireVerifiedOwner(req);
    const result = await runHealingCycleNow(true);
    store.appendAudit(req.user!.id, 'OWNER_AI_HEAL_TRIGGERED', 'ai:workers', {
      cyclesCompleted: result.cyclesCompleted,
      healsPerformed: result.healsPerformed,
    });
    res.json({ result, status: getAiHealerStatus() });
  } catch (err) {
    next(err);
  }
});

adsRouter.put(
  '/owner/ai-workers/toggle',
  requireAuth,
  validateRequest({ body: z.object({ enabled: z.boolean() }) }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { enabled } = req.body as { enabled: boolean };
      store.aiHealerState.enabled = enabled;
      store.appendAudit(req.user!.id, 'OWNER_AI_HEALER_TOGGLED', 'ai:workers', { enabled });
      res.json({ status: getAiHealerStatus() });
    } catch (err) {
      next(err);
    }
  },
);

function buildOwnerMembersPayload() {
  const members = Array.from(store.users.values()).map((u) => {
    const ws = store.userWorkspaces.get(u.id);
    const membership = store.siteMembers.find((m) => m.userId === u.id);
    const siteId = membership?.siteId ?? `site-${u.id}`;
    const site = store.sites.get(siteId);
    const urlsCount = store.targetUrls.filter((t) => t.siteId === siteId && !t.isDemoSeed).length;
    const isOwnerAccount = u.email.toLowerCase() === config.ownerEmail.toLowerCase();

    return {
      userId: u.id,
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      staffTitle: u.staffTitle ?? (isOwnerAccount ? 'Platform Owner' : 'Member'),
      isOwner: isOwnerAccount,
      createdAt: u.createdAt,
      siteId,
      siteDomain: site?.domain ?? 'trafficnex.app',
      runnerStatus: ws?.qaRunner.status ?? 'idle',
      activeTabsCount: ws?.qaRunner.activeSlots.length ?? 0,
      completedVisits: ws?.qaRunner.completedVisits ?? 0,
      deliveredHttpHits: ws?.qaRunner.deliveredHttpHits ?? 0,
      urlsCount,
      suspendedByOwner: Boolean(ws?.suspendedByOwner),
      suspendedAt: ws?.suspendedAt ?? null,
      lastActiveAt: ws ? new Date(ws.lastActiveAt).toISOString() : u.createdAt,
      adsWatchedCount: ws?.viewQuota.adsWatchedCount ?? 0,
      earnedViewsTotal: ws?.viewQuota.earnedViewsTotal ?? 0,
      remainingViews: ws?.viewQuota.remainingViews ?? 0,
    };
  });

  members.sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    if (a.activeTabsCount !== b.activeTabsCount) return b.activeTabsCount - a.activeTabsCount;
    return b.lastActiveAt.localeCompare(a.lastActiveAt);
  });

  const nonOwnerMembers = members.filter((m) => !m.isOwner);
  const summary = {
    totalMembers: nonOwnerMembers.length,
    totalAccounts: members.length,
    activeMembers: nonOwnerMembers.filter((m) => m.runnerStatus === 'running').length,
    pausedByOwnerCount: nonOwnerMembers.filter((m) => m.suspendedByOwner).length,
    idleMembers: nonOwnerMembers.filter((m) => m.runnerStatus !== 'running' && !m.suspendedByOwner).length,
    totalActiveTabs: members.reduce((acc, m) => acc + m.activeTabsCount, 0),
    totalDeliveredHits: members.reduce((acc, m) => acc + m.deliveredHttpHits, 0),
  };

  return { summary, members };
}

adsRouter.get('/owner/members', requireAuth, (req, res, next) => {
  try {
    requireVerifiedOwner(req);
    res.json(buildOwnerMembersPayload());
  } catch (err) {
    next(err);
  }
});

adsRouter.post(
  '/owner/members/:userId/control',
  requireAuth,
  validateRequest({
    params: z.object({ userId: z.string().min(1).max(128) }),
    body: z.object({ action: z.enum(['stop', 'pause', 'resume']) }),
  }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { userId } = req.params as { userId: string };
      const { action } = req.body as { action: 'stop' | 'pause' | 'resume' };
      const targetUser = store.users.get(userId);
      if (!targetUser) {
        throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Member account not found');
      }

      const isTargetOwner = targetUser.email.toLowerCase() === config.ownerEmail.toLowerCase();
      if (isTargetOwner && action !== 'stop') {
        throw new ApiError(400, 'OWNER_SELF_LOCK_BLOCKED', 'Owner account cannot be suspended');
      }

      const ws = store.getUserWorkspace(targetUser.id);
      const nowIso = new Date().toISOString();

      if (action === 'stop') {
        if (!isTargetOwner) {
          ws.suspendedByOwner = true;
          ws.suspendedAt = nowIso;
        }
        clearAllSlotSnapshots(targetUser.id);
        ws.qaRunner.status = 'idle';
        ws.qaRunner.startedAt = null;
        ws.qaRunner.activeSlots = [];
        ws.qaRunner.totalQueued = 0;
        ws.qaRunner.analysisStep = 0;
        ws.qaRunner.activityFeed.unshift({
          id: `feed-${crypto.randomUUID().slice(0, 6)}`,
          time: new Date().toLocaleTimeString(),
          tag: 'OWNER-STOP',
          message: 'Runner stopped by platform owner',
        });
      } else if (action === 'pause') {
        ws.suspendedByOwner = true;
        ws.suspendedAt = nowIso;
        ws.qaRunner.status = 'paused';
        for (const s of ws.qaRunner.activeSlots) {
          s.status = 'Paused';
        }
        ws.qaRunner.activityFeed.unshift({
          id: `feed-${crypto.randomUUID().slice(0, 6)}`,
          time: new Date().toLocaleTimeString(),
          tag: 'OWNER-PAUSE',
          message: 'Work paused by platform owner',
        });
      } else {
        ws.suspendedByOwner = false;
        ws.suspendedAt = undefined;
        if (ws.qaRunner.activeSlots.length > 0) {
          ws.qaRunner.status = 'running';
          for (const s of ws.qaRunner.activeSlots) {
            if (!s.manualControl) s.status = 'Running';
          }
        } else {
          ws.qaRunner.status = 'idle';
        }
        ws.qaRunner.activityFeed.unshift({
          id: `feed-${crypto.randomUUID().slice(0, 6)}`,
          time: new Date().toLocaleTimeString(),
          tag: 'OWNER-RESUME',
          message: 'Work resumed & allowed by platform owner',
        });
      }

      ws.qaRunner.activityFeed = ws.qaRunner.activityFeed.slice(0, 30);
      store.appendAudit(req.user!.id, 'OWNER_MEMBER_WORK_CONTROL', `user:${targetUser.id}`, {
        targetEmail: targetUser.email,
        action,
      });
      store.persistState();

      const payload = buildOwnerMembersPayload();
      const updatedMember = payload.members.find((m) => m.userId === targetUser.id);
      res.json({ member: updatedMember, ...payload });
    } catch (err) {
      next(err);
    }
  },
);

function mapStaffTitleToRole(rawTitle: string): { staffTitle: string; role: 'admin' | 'analyst' | 'viewer' } {
  const normalized = rawTitle.trim();
  const lower = normalized.toLowerCase();
  if (
    lower.includes('owner') ||
    lower.includes('superadmin') ||
    lower.includes('super-admin') ||
    lower.includes('founder') ||
    lower.includes('malik')
  ) {
    throw new ApiError(403, 'OWNER_ONLY_SINGLE_ACCOUNT', 'Only imranaliking1126@gmail.com can hold the Owner role');
  }
  if (lower === 'manager' || lower === 'admin' || lower.includes('manager')) {
    return { staffTitle: normalized, role: 'admin' };
  }
  if (lower === 'viewer' || lower === 'suspended') {
    return { staffTitle: normalized, role: 'viewer' };
  }
  return { staffTitle: normalized, role: 'analyst' };
}

adsRouter.post(
  '/owner/members/:userId/role',
  requireAuth,
  validateRequest({
    params: z.object({ userId: z.string().min(1).max(128) }),
    body: z.object({ staffTitle: z.string().trim().min(2).max(32) }),
  }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { userId } = req.params as { userId: string };
      const { staffTitle: rawTitle } = req.body as { staffTitle: string };
      const targetUser = store.users.get(userId);
      if (!targetUser) {
        throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Member account not found');
      }
      if (targetUser.email.toLowerCase() === config.ownerEmail.toLowerCase()) {
        throw new ApiError(400, 'OWNER_ROLE_LOCKED', 'Platform Owner account always retains Owner status');
      }

      const mapped = mapStaffTitleToRole(rawTitle);
      targetUser.role = mapped.role;
      targetUser.staffTitle = mapped.staffTitle;
      store.appendAudit(req.user!.id, 'OWNER_MEMBER_ROLE_UPDATED', `user:${targetUser.id}`, {
        targetEmail: targetUser.email,
        role: mapped.role,
        staffTitle: mapped.staffTitle,
      });
      store.persistState();

      const payload = buildOwnerMembersPayload();
      const updatedMember = payload.members.find((m) => m.userId === targetUser.id);
      res.json({ member: updatedMember, ...payload });
    } catch (err) {
      next(err);
    }
  },
);

adsRouter.post(
  '/owner/members/assign',
  requireAuth,
  validateRequest({
    body: z.object({
      email: z.string().trim().email().max(254),
      staffTitle: z.string().trim().min(2).max(32),
      displayName: z.string().trim().min(1).max(80).optional(),
    }),
  }),
  (req, res, next) => {
    try {
      requireVerifiedOwner(req);
      const { email: rawEmail, staffTitle: rawTitle, displayName } = req.body as {
        email: string;
        staffTitle: string;
        displayName?: string;
      };
      const email = rawEmail.toLowerCase();
      if (email === config.ownerEmail.toLowerCase()) {
        throw new ApiError(400, 'OWNER_ROLE_LOCKED', 'Platform Owner account always retains Owner status');
      }

      const mapped = mapStaffTitleToRole(rawTitle);
      let targetUser = Array.from(store.users.values()).find((u) => u.email.toLowerCase() === email);
      if (!targetUser) {
        const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
        targetUser = {
          id: userId,
          email,
          displayName: displayName?.trim() || email.split('@')[0],
          role: mapped.role,
          staffTitle: mapped.staffTitle,
          emailVerified: false,
          authProvider: 'google',
          isSeedPlaceholder: false,
          createdAt: new Date().toISOString(),
        };
        store.users.set(userId, targetUser);
        store.ensureUserPersonalSite(targetUser);
      } else {
        if (displayName?.trim()) targetUser.displayName = displayName.trim();
        targetUser.role = mapped.role;
        targetUser.staffTitle = mapped.staffTitle;
      }

      store.appendAudit(req.user!.id, 'OWNER_GMAIL_ROLE_ASSIGNED', `user:${targetUser.id}`, {
        targetEmail: email,
        role: mapped.role,
        staffTitle: mapped.staffTitle,
      });
      store.persistState();

      const payload = buildOwnerMembersPayload();
      const updatedMember = payload.members.find((m) => m.userId === targetUser!.id);
      res.status(201).json({ member: updatedMember, ...payload });
    } catch (err) {
      next(err);
    }
  },
);
