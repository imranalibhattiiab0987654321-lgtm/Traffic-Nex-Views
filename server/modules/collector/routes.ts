import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { classifyVisit } from '../../lib/botdetect.ts';
import { realtimeHub } from '../../lib/sse-hub.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { requireSiteMembership } from '../../middleware/rbac.ts';
import { collectorLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const collectorRouter = Router();

const TRACKER_SCRIPT = `(()=>{if(window.__tnLoaded)return;window.__tnLoaded=true;var s=document.currentScript;if(!s)return;var k=s.getAttribute('data-site');if(!k)return;var dnt=navigator.doNotTrack==='1'||window.doNotTrack==='1'||navigator.globalPrivacyControl===true;if(dnt)return;try{if(localStorage.getItem('tn_ignore')==='1')return;}catch(e){}function cleanUrl(){var u=new URL(location.href);var keep=new URLSearchParams();u.searchParams.forEach(function(v,n){if(n.indexOf('utm_')===0||n==='ref')keep.set(n,v);});return u.pathname+(keep.toString()?'?'+keep.toString():'');}function send(ev,props,hb){var payload=JSON.stringify({siteKey:k,eventName:ev,path:cleanUrl(),referrer:document.referrer||'',webdriver:Boolean(navigator.webdriver),tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'',hb:Boolean(hb),props:props||{}});if(navigator.sendBeacon){navigator.sendBeacon('/api/collect',new Blob([payload],{type:'application/json'}));}else{fetch('/api/collect',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:true}).catch(function(){});}}send('pageview',{},false);var beats=0;setInterval(function(){if(document.visibilityState==='visible'&&beats<120){beats++;send('heartbeat',{},true);}},15000);window.tn=function(name,props){var p={};if(props&&typeof props==='object'){Object.keys(props).slice(0,5).forEach(function(x){p[x]=props[x];});}send(String(name||'custom'),p,false);};})();`;

const CollectBody = z.object({
  siteKey: z.string().min(4).max(64),
  eventName: z.string().min(1).max(64).default('pageview'),
  path: z.string().min(1).max(512).default('/'),
  referrer: z.string().max(512).optional().default(''),
  webdriver: z.boolean().optional().default(false),
  tz: z.string().max(64).optional().default(''),
  hb: z.boolean().optional().default(false),
  props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

collectorRouter.get('/tn.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(TRACKER_SCRIPT);
});

collectorRouter.post(
  '/api/collect',
  collectorLimiter,
  express.json({ limit: '2kb' }),
  validateRequest({ body: CollectBody }),
  (req, res) => {
    const ua = req.header('user-agent') ?? '';
    if (req.header('x-trafficnex-diagnostic') || ua.includes('TrafficNexDiag')) {
      res.status(204).end();
      return;
    }

    const body = req.body as z.infer<typeof CollectBody>;
    const site = Array.from(store.sites.values()).find((s) => s.siteKey === body.siteKey);
    if (!site) {
      res.status(204).end();
      return;
    }

    const origin = req.header('origin');
    if (origin) {
      try {
        const host = new URL(origin).hostname.toLowerCase();
        if (!site.allowedHostnames.some((h) => h.toLowerCase() === host)) {
          res.status(204).end();
          return;
        }
      } catch {
        res.status(204).end();
        return;
      }
    }

    const rawIp = req.ip || req.socket.remoteAddress || '0.0.0.0';
    const visitorHash = store.hashVisitor(site.id, rawIp, ua).slice(0, 24);
    const recentSameVisitor = store.events.filter(
      (e) => e.visitorHash === visitorHash && Date.now() - Date.parse(e.createdAt) < 60_000,
    ).length;

    const classification = classifyVisit({
      userAgent: ua,
      webdriver: body.webdriver,
      referrer: body.referrer,
      burstCount: recentSameVisitor,
      timezone: body.tz,
      hasEngagementHeartbeat: body.hb,
    });

    const event = {
      id: `evt-${crypto.randomUUID().slice(0, 10)}`,
      siteId: site.id,
      sessionId: `sess-${visitorHash.slice(0, 10)}`,
      visitorHash,
      eventName: body.eventName,
      path: body.path,
      referrer: body.referrer,
      country: 'US',
      city: 'Ashburn',
      deviceBrand: 'Browser',
      deviceModel: 'Web Client',
      os: ua.includes('Android') ? 'Android' : ua.includes('iPhone') ? 'iOS' : 'Desktop',
      browser: ua.includes('Firefox') ? 'Firefox' : ua.includes('Safari') && !ua.includes('Chrome') ? 'Safari' : 'Chrome',
      quality: classification.quality,
      reasons: classification.reasons,
      engagementSec: body.hb ? 15 : 0,
      createdAt: new Date().toISOString(),
    };

    store.events.push(event);
    if (store.events.length > 5000) {
      store.events.shift();
      store.collectorStats.droppedEvents += 1;
    }

    realtimeHub.broadcast(site.id, 'traffic_event', event);
    res.status(204).end();
  },
);

const TicketBody = z.object({
  siteId: z.string().min(1),
});

collectorRouter.post(
  '/api/v1/realtime/ticket',
  express.json({ limit: '10kb' }),
  requireAuth,
  validateRequest({ body: TicketBody }),
  requireSiteMembership,
  (req, res) => {
    const { siteId } = req.body as z.infer<typeof TicketBody>;
    const issued = realtimeHub.issueTicket(req.user!.id, siteId);
    res.json(issued);
  },
);

collectorRouter.get('/api/v1/realtime/stream', (req, res) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const record = realtimeHub.consumeTicket(ticket);
  if (!record) {
    res.status(401).json({
      error: {
        code: 'INVALID_SSE_TICKET',
        message: 'Single-use SSE ticket is invalid or expired',
        requestId: req.requestId,
      },
    });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const clientId = realtimeHub.addClient(record.siteId, res);
  res.write(`event: connected\ndata: ${JSON.stringify({ siteId: record.siteId, connectedAt: new Date().toISOString() })}\n\n`);

  const hb = setInterval(() => {
    res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
  }, 20_000);

  req.on('close', () => {
    clearInterval(hb);
    realtimeHub.removeClient(clientId);
  });
});
