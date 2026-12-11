import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.ts';
import { config } from '../config.ts';
import { signHmacPayload } from '../lib/hmac.ts';

const app = createApp();

async function watchAds(token: string, count = 1) {
  for (let i = 0; i < count; i++) {
    const ws = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${token}`).send({});
    expect(ws.status).toBe(200);
    const wc = await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ws.body.watchSessionId });
    expect(wc.status).toBe(200);
  }
}

describe('TrafficNex API integration', () => {
  it('GET /health returns ok with 1000+ proxies and 60+ devices', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.proxiesCount).toBeGreaterThanOrEqual(1000);
    expect(res.body.devicesCount).toBeGreaterThanOrEqual(60);
  });

  it('rejects unauthenticated access to protected routes with uniform error shape', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('enforces Continue with Google ONLY and retires legacy email/password/OTP routes', async () => {
    const regRes = await request(app).post('/api/v1/auth/register').send({
      email: `qa-user-${Date.now()}@gmail.com`,
      displayName: 'QA Operator',
      password: 'StrongPassword#2026',
    });
    expect(regRes.status).toBe(410);
    expect(regRes.body.error.code).toBe('GOOGLE_AUTH_ONLY');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: config.ownerEmail,
      password: 'StrongPassword#2026',
    });
    expect(loginRes.status).toBe(410);
    expect(loginRes.body.error.code).toBe('GOOGLE_AUTH_ONLY');

    const googleRes = await request(app).post('/api/v1/auth/google').send({
      email: config.ownerEmail,
      displayName: 'Owner Google',
    });
    expect(googleRes.status).toBe(200);
    expect(googleRes.body.user.authProvider).toBe('google');
    expect(googleRes.body.user.role).toBe('owner');
    expect(googleRes.body.user.emailVerified).toBe(true);
  });

  it('includes Australia high-RPM proxies, supports bulk import with SSRF filter, and verifies audit chain', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const auRes = await request(app)
      .get('/api/v1/proxies?countryCode=AU')
      .set('Authorization', `Bearer ${token}`);
    expect(auRes.status).toBe(200);
    expect(auRes.body.proxies.length).toBeGreaterThanOrEqual(15);

    const bulkRes = await request(app)
      .post('/api/v1/proxies/bulk')
      .set('Authorization', `Bearer ${token}`)
      .send({
        defaultCountryCode: 'AU',
        defaultProtocol: 'HTTPS',
        rawList: 'https://198.51.100.77:8443\n127.0.0.1:8080\n203.0.113.45:8000:user1:pass1',
      });
    expect(bulkRes.status).toBe(201);
    expect(bulkRes.body.added).toBe(2);
    expect(bulkRes.body.rejectedCount).toBe(1);

    const auditRes = await request(app)
      .get('/api/v1/audit/verify')
      .set('Authorization', `Bearer ${token}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.valid).toBe(true);
  });

  it('manages Website & Direct Link URLs (create, edit, clear), configures 7 QA engines, and scales runner to 1000+ with 50-step progress', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const blockedAd = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'direct_link',
        url: 'https://adsterra.com/direct-test',
        label: 'Blocked Ad URL',
        minDwellSec: 15,
        maxDwellSec: 45,
      });
    expect(blockedAd.status).toBe(400);
    expect(blockedAd.body.error.code).toBe('AD_NETWORK_DOMAIN_BLOCKED');

    const addedDirect = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'direct_link',
        url: 'https://myblog.blogspot.com/2026/12/guide.html',
        label: 'Blogger Landing Check',
        targetVisits: 30,
        minDwellSec: 10,
        maxDwellSec: 60,
        ctaText: 'Read More',
      });
    expect(addedDirect.status).toBe(201);
    const createdId = addedDirect.body.item.id as string;

    const updatedDirect = await request(app)
      .put(`/api/v1/urls/${createdId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ targetVisits: 50, minDwellSec: 12, maxDwellSec: 48 });
    expect(updatedDirect.status).toBe(200);
    expect(updatedDirect.body.item.targetVisits).toBe(50);

    const cfgRes = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({
        concurrentTabs: 1200,
        engines: { viewportRefresh: true, humanEngagement: true, multiPageJourney: true },
      });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.config.concurrentTabs).toBe(1200);

    // Owner starts at 0 views (no Unlimited bypass) and unlocks 1,500 views by watching 5 ads (15s * 20 = 300/ad)
    const initialQuota = await request(app).get('/api/v1/ads/watch-quota').set('Authorization', `Bearer ${token}`);
    expect(initialQuota.status).toBe(200);
    expect(initialQuota.body.quota.isUnlimited).toBe(false);
    expect(initialQuota.body.quota.remainingViews).toBe(0);

    await watchAds(token, 5);

    const runnerRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        requestedSessions: 1200,
        focusCountries: ['AU', 'US', 'CH', 'GB'],
      });
    expect(runnerRes.status).toBe(200);
    expect(runnerRes.body.runner.status).toBe('running');
    expect(runnerRes.body.runner.totalQueued).toBe(1200);
    expect(runnerRes.body.runner.analysisStep).toBeGreaterThan(0);

    const tickRes = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    expect(tickRes.status).toBe(200);
    expect(tickRes.body.runner.analysisStep).toBeGreaterThan(runnerRes.body.runner.analysisStep);

    const clearRes = await request(app)
      .delete('/api/v1/urls/clear?siteId=site-tn-main&type=direct_link')
      .set('Authorization', `Bearer ${token}`);
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.cleared).toBeGreaterThanOrEqual(1);
  });

  it('blocks analyst from admin-only site creation (RBAC)', async () => {
    const analystSession = await request(app).post('/api/v1/auth/session').send({
      email: 'analyst@example.com',
      displayName: 'Analyst',
    });
    const token = analystSession.body.token as string;
    const res = await request(app)
      .post('/api/v1/sites')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Blocked Site', domain: 'blocked.example.com' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('protects /api/internal/tick with HMAC signature and nonce replay', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = { source: 'vitest' };
    const sig = signHmacPayload(config.internalHmacSecret, ts, JSON.stringify(body));

    const ok = await request(app)
      .post('/api/internal/tick')
      .set('x-tn-timestamp', String(ts))
      .set('x-tn-nonce', 'vitest-nonce-987654')
      .set('x-tn-signature', sig)
      .send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);

    const replay = await request(app)
      .post('/api/internal/tick')
      .set('x-tn-timestamp', String(ts))
      .set('x-tn-nonce', 'vitest-nonce-987654')
      .set('x-tn-signature', sig)
      .send(body);
    expect(replay.status).toBe(401);
  });

  it('returns both website and direct_link URLs for dashboard dropdown and prioritizes preferredUrlId on start', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const webRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        url: 'https://example-blog.org/article-one',
        label: 'Primary Website Article',
        targetVisits: 20,
        minDwellSec: 12,
        maxDwellSec: 35,
      });
    expect(webRes.status).toBe(201);

    const directRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'direct_link',
        url: 'https://example-landing.org/offer-page',
        label: 'Direct Link Two',
        targetVisits: 40,
        minDwellSec: 15,
        maxDwellSec: 55,
      });
    expect(directRes.status).toBe(201);
    const preferredId = directRes.body.item.id as string;

    const listRes = await request(app)
      .get('/api/v1/urls?siteId=site-tn-main')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.websiteUrls.some((u: { id: string }) => u.id === webRes.body.item.id)).toBe(true);
    expect(listRes.body.directLinkUrls.some((u: { id: string }) => u.id === preferredId)).toBe(true);

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 4, preferredUrlId: preferredId });
    expect(startRes.status).toBe(200);
    expect(
      (startRes.body.runner.activeSlots as Array<{ targetUrl: string }>).every(
        (s) => s.targetUrl === 'https://example-landing.org/offer-page',
      ),
    ).toBe(true);

    const tickRes = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    expect(tickRes.status).toBe(200);
    expect(
      (tickRes.body.runner.activeSlots as Array<{ targetUrl: string }>).every(
        (s) => s.targetUrl === 'https://example-landing.org/offer-page',
      ),
    ).toBe(true);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${webRes.body.item.id}`).set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${preferredId}`).set('Authorization', `Bearer ${token}`);
  });

  it('serves 1000+ 100%-active safe Elite proxies across AU/US/UK/CA/CH/DE/FR/ES and runs continuously until stopped', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const pxRes = await request(app).get('/api/v1/proxies').set('Authorization', `Bearer ${token}`);
    expect(pxRes.status).toBe(200);
    expect(pxRes.body.totalCount).toBeGreaterThanOrEqual(1000);
    expect(typeof pxRes.body.liveVerifiedCount).toBe('number');
    const proxies = pxRes.body.proxies as Array<{
      countryCode: string;
      status: string;
      tlsVerified: boolean;
      dnsLeakSafe: boolean;
      anonymity: string;
    }>;
    expect(proxies.every((p) => p.status === 'Online' && p.tlsVerified && p.dnsLeakSafe && p.anonymity === 'Elite')).toBe(
      true,
    );
    for (const cc of ['AU', 'US', 'GB', 'CA', 'CH', 'DE', 'FR', 'ES']) {
      expect(proxies.some((p) => p.countryCode === cc)).toBe(true);
    }

    const refreshRes = await request(app).post('/api/v1/proxies/refresh').set('Authorization', `Bearer ${token}`);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.refreshedCount).toBeGreaterThanOrEqual(1000);
    expect(typeof refreshRes.body.verifiedAdded).toBe('number');
    expect(typeof refreshRes.body.totalLiveVerified).toBe('number');

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 24 });
    expect(startRes.status).toBe(200);
    expect(startRes.body.runner.activeSlots.length).toBe(24);
    expect(startRes.body.runner.continuousLoop).toBe(true);
    const activeSlots = startRes.body.runner.activeSlots as Array<{
      deviceLabel: string;
      os: string;
      browser: string;
      countryCode: string;
    }>;
    expect(new Set(activeSlots.map((s) => s.deviceLabel)).size).toBeGreaterThanOrEqual(20);
    expect(new Set(activeSlots.map((s) => s.os)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(activeSlots.map((s) => s.browser)).size).toBeGreaterThanOrEqual(15);
    expect(new Set(activeSlots.map((s) => s.countryCode)).size).toBeGreaterThanOrEqual(6);

    let lastRunner = startRes.body.runner;
    for (let i = 0; i < 16; i++) {
      const tick = await request(app)
        .post('/api/v1/sessions/tick')
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId: 'site-tn-main' });
      expect(tick.status).toBe(200);
      lastRunner = tick.body.runner;
    }
    expect(lastRunner.status).toBe('running');
    expect(lastRunner.totalRuntimeSec).toBeGreaterThanOrEqual(60);
    expect(lastRunner.completedVisits).toBeGreaterThanOrEqual(1);

    const stopRes = await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.runner.status).toBe('idle');
  });

  it('returns 16 publisher ad networks with country RPM benchmarks and validates bulk URL imports', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const netRes = await request(app)
      .get('/api/v1/analytics/ad-networks?country=AU')
      .set('Authorization', `Bearer ${token}`);
    expect(netRes.status).toBe(200);
    expect(netRes.body.totalCount).toBeGreaterThanOrEqual(16);
    const names = (netRes.body.companies as Array<{ name: string }>).map((c) => c.name);
    expect(names).toContain('Google AdSense');
    expect(names).toContain('Mediavine');
    expect(names).toContain('Adsterra');
    expect(names).toContain('Monetag');

    const bulkUrls = await request(app)
      .post('/api/v1/urls/bulk')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        rawList: 'https://example-publisher.org/post-1\nhttps://adsterra.com/blocked\nhttp://127.0.0.1/local',
        targetVisits: 15,
        minDwellSec: 12,
        maxDwellSec: 40,
      });
    expect(bulkUrls.status).toBe(201);
    expect(bulkUrls.body.added).toBe(1);
    expect(bulkUrls.body.rejectedCount).toBe(2);

    for (const item of bulkUrls.body.items as Array<{ id: string }>) {
      await request(app).delete(`/api/v1/urls/${item.id}`).set('Authorization', `Bearer ${token}`);
    }
  });

  it('supports nextStepMode auto-fill QA steps and instant safe device/browser rotation without stalling', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    // 1) Test fill_only step handling across device/browser slots
    const cfgFill = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ nextStepMode: 'fill_only' });
    expect(cfgFill.status).toBe(200);
    expect(cfgFill.body.config.nextStepMode).toBe('fill_only');

    const startFill = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 6 });
    expect(startFill.status).toBe(200);

    let sawStepHandled = false;
    for (let i = 0; i < 6; i++) {
      const tick = await request(app)
        .post('/api/v1/sessions/tick')
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId: 'site-tn-main' });
      const slots = tick.body.runner.activeSlots as Array<{
        phase: string;
        nextStepAction?: string;
        handledStepsCount?: number;
      }>;
      if (slots.some((s) => s.phase === 'Handling Step' || (s.handledStepsCount ?? 0) > 0)) {
        sawStepHandled = true;
      }
    }
    expect(sawStepHandled).toBe(true);

    // 2) Test rotate_immediately triggers clean device/browser rotation instead of getting stuck
    const cfgRotate = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ nextStepMode: 'rotate_immediately' });
    expect(cfgRotate.status).toBe(200);
    expect(cfgRotate.body.config.nextStepMode).toBe('rotate_immediately');

    let rotatedVisits = 0;
    for (let i = 0; i < 5; i++) {
      const tick = await request(app)
        .post('/api/v1/sessions/tick')
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId: 'site-tn-main' });
      rotatedVisits = tick.body.runner.completedVisits as number;
    }
    expect(rotatedVisits).toBeGreaterThanOrEqual(1);

    // Restore default auto_fill_or_rotate and stop clean
    await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ nextStepMode: 'auto_fill_or_rotate' });
    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
  });

  it('auto-detects 18+ adult links, pushes alert to notifications API, and runs same multi-device QA workflow', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const addAdultRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'direct_link',
        url: 'https://example-18plus-portal.org/adult/entry',
        label: '18+ Partner Page',
        targetVisits: 20,
        minDwellSec: 12,
        maxDwellSec: 40,
      });
    expect(addAdultRes.status).toBe(201);
    expect(addAdultRes.body.adultDetected).toBe(true);
    expect(addAdultRes.body.item.contentRating).toBe('adult_18plus');

    const notifRes = await request(app)
      .get('/api/v1/notifications?siteId=site-tn-main')
      .set('Authorization', `Bearer ${token}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.unreadCount).toBeGreaterThanOrEqual(1);
    expect(
      (notifRes.body.notifications as Array<{ type: string; url?: string }>).some(
        (n) => n.type === 'adult_link_detected' && n.url === 'https://example-18plus-portal.org/adult/entry',
      ),
    ).toBe(true);

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        requestedSessions: 4,
        preferredUrlId: addAdultRes.body.item.id,
      });
    expect(startRes.status).toBe(200);
    expect(startRes.body.runner.activeSlots[0].contentRating).toBe('adult_18plus');

    const readRes = await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    expect(readRes.status).toBe(200);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${addAdultRes.body.item.id}`).set('Authorization', `Bearer ${token}`);
  });

  it('measures real speed-probe payload and dynamically auto-scales concurrent tabs by internet speed', async () => {
    const probeRes = await request(app).get('/api/v1/diagnostics/speed-probe?bytes=32768');
    expect(probeRes.status).toBe(200);
    expect(probeRes.headers['cache-control']).toContain('no-store');
    expect(Buffer.byteLength(probeRes.body as Buffer)).toBeGreaterThanOrEqual(32768);

    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const slowScale = await request(app)
      .post('/api/v1/diagnostics/speed-scale')
      .set('Authorization', `Bearer ${token}`)
      .send({ speedMbps: 3, latencyMs: 60, applyToConfig: true });
    expect(slowScale.status).toBe(200);
    expect(slowScale.body.recommendedTabs).toBe(24);
    expect(slowScale.body.concurrentTabs).toBe(24);

    const fiberScale = await request(app)
      .post('/api/v1/diagnostics/speed-scale')
      .set('Authorization', `Bearer ${token}`)
      .send({ speedMbps: 120, latencyMs: 12, applyToConfig: true });
    expect(fiberScale.status).toBe(200);
    expect(fiberScale.body.recommendedTabs).toBe(1500);
    expect(fiberScale.body.concurrentTabs).toBe(1500);

    // Restore sensible default concurrentTabs after test
    await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ concurrentTabs: 24, autoScaleBySpeed: true });

    const aiStatus = await request(app).get('/api/v1/ai/status').set('Authorization', `Bearer ${token}`);
    expect(aiStatus.status).toBe(200);
    expect(aiStatus.body.envVarName).toBe('GEMINI_API_KEY');
    expect(typeof aiStatus.body.configured).toBe('boolean');
    expect(aiStatus.body.apiKey).toBeUndefined();
  });

  it('allows outbound frame-src & connect-src in CSP, prioritizes custom URLs over demo seeds, and confirms browser deliveries', async () => {
    const healthRes = await request(app).get('/health');
    expect(healthRes.headers['content-security-policy']).toContain('frame-src');
    expect(healthRes.headers['content-security-policy']).toContain('https:');
    expect(healthRes.headers['content-security-policy']).toContain('connect-src');

    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const customRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        url: 'https://custom-publisher-site.org/post-live',
        label: 'Custom Real Publisher',
        targetVisits: 25,
        minDwellSec: 12,
        maxDwellSec: 40,
      });
    expect(customRes.status).toBe(201);

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 6, clientOnline: true });
    expect(startRes.status).toBe(200);
    const activeSlots = startRes.body.runner.activeSlots as Array<{ targetUrl: string; slotIndex: number }>;
    expect(activeSlots.length).toBe(6);
    expect(activeSlots.every((s) => s.targetUrl === 'https://custom-publisher-site.org/post-live')).toBe(true);

    const confirmRes = await request(app)
      .post('/api/v1/sessions/confirm-browser-load')
      .set('Authorization', `Bearer ${token}`)
      .send({ slotIndex: 1, mode: 'http_ping', latencyMs: 42, hitsCount: 2 });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);
    expect(confirmRes.body.browserDeliveredHits).toBeGreaterThanOrEqual(2);

    const sessRes = await request(app).get('/api/v1/sessions').set('Authorization', `Bearer ${token}`);
    expect(sessRes.status).toBe(200);
    expect(typeof sessRes.body.runner.adSlotsObserved).toBe('number');
    expect(typeof sessRes.body.runner.verificationGatesRotated).toBe('number');

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${customRes.body.item.id}`).set('Authorization', `Bearer ${token}`);

    // Video URL no-scroll 20-25s QA mode check
    const videoRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'video_link',
        url: 'https://example.org/watch/demo-video',
        label: 'Demo Video Player QA',
        targetVisits: 10,
        minDwellSec: 20,
        maxDwellSec: 25,
      });
    expect(videoRes.status).toBe(201);
    const listVideoRes = await request(app).get('/api/v1/urls?siteId=site-tn-main').set('Authorization', `Bearer ${token}`);
    expect(listVideoRes.body.videoLinkUrls.some((u: { id: string }) => u.id === videoRes.body.item.id)).toBe(true);

    const startVideoRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 2, preferredUrlId: videoRes.body.item.id });
    expect(startVideoRes.status).toBe(200);
    expect(startVideoRes.body.runner.activeSlots[0].urlType).toBe('video_link');
    expect(startVideoRes.body.runner.activeSlots[0].scrollPct).toBe(0);

    const tickVideoRes = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    expect(tickVideoRes.status).toBe(200);
    expect(tickVideoRes.body.runner.activeSlots[0].scrollPct).toBe(0);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${videoRes.body.item.id}`).set('Authorization', `Bearer ${token}`);
  });

  it('rejects missing Google ID token outside bypass, strips passwordHash, and revokes tokens on logout', async () => {
    const noTokenRes = await request(app).post('/api/v1/auth/google').send({});
    expect(noTokenRes.status).toBe(400);
    expect(noTokenRes.body.error.code).toBe('ID_TOKEN_REQUIRED');

    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.user.passwordHash).toBeUndefined();
    const token = sessionRes.body.token as string;

    const meBefore = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.user.passwordHash).toBeUndefined();

    const logoutRes = await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${token}`);
    expect(logoutRes.status).toBe(200);

    const meAfter = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(meAfter.status).toBe(401);
    expect(meAfter.body.error.code).toBe('INVALID_TOKEN');
  });

  it('auto-detects TikTok/YouTube video links, switches to video_link mode, and routes across matched device apps', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const tiktokRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        url: 'https://www.tiktok.com/@creator/video/7412345678901234567',
        label: 'Target URL',
        targetVisits: 15,
        minDwellSec: 10,
        maxDwellSec: 60,
      });
    expect(tiktokRes.status).toBe(201);
    expect(tiktokRes.body.detectedPlatform).toBe('TikTok');
    expect(tiktokRes.body.autoSwitchedToVideo).toBe(true);
    expect(tiktokRes.body.item.type).toBe('video_link');
    expect(tiktokRes.body.item.minDwellSec).toBe(20);
    expect(tiktokRes.body.item.maxDwellSec).toBe(25);
    expect(tiktokRes.body.item.embedUrl).toContain('tiktok.com/embed/v2/7412345678901234567');

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 6, preferredUrlId: tiktokRes.body.item.id });
    expect(startRes.status).toBe(200);
    const slots = startRes.body.runner.activeSlots as Array<{
      platform?: string;
      appContext?: string;
      embedUrl?: string;
      urlType: string;
      scrollPct: number;
      mediaPlaying?: boolean;
    }>;
    expect(slots.every((s) => s.urlType === 'video_link' && s.scrollPct === 0 && s.platform === 'TikTok')).toBe(true);
    expect(slots.some((s) => (s.appContext ?? '').includes('TikTok'))).toBe(true);
    expect(slots.every((s) => s.mediaPlaying === true)).toBe(true);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${tiktokRes.body.item.id}`).set('Authorization', `Bearer ${token}`);
  });

  it('supports safeClickMode for first-party article clicks & 1.25x photo zoom while skipping video_link slots', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    const cfgZoom = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ safeClickMode: 'images_zoom_only', nextStepMode: 'fill_only' });
    expect(cfgZoom.status).toBe(200);
    expect(cfgZoom.body.config.safeClickMode).toBe('images_zoom_only');

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 4 });
    expect(startRes.status).toBe(200);

    let sawZoomOrSafeClick = false;
    for (let i = 0; i < 12; i++) {
      const tick = await request(app)
        .post('/api/v1/sessions/tick')
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId: 'site-tn-main' });
      const slots = tick.body.runner.activeSlots as Array<{
        imageZoomed?: boolean;
        safeClicksCount?: number;
        imagesClickedCount?: number;
        safeClickTarget?: string;
      }>;
      if (
        slots.some(
          (s) =>
            s.imageZoomed === true &&
            (s.safeClicksCount ?? 0) >= 1 &&
            (s.imagesClickedCount ?? 0) >= 1,
        )
      ) {
        sawZoomOrSafeClick = true;
      }
    }
    expect(sawZoomOrSafeClick).toBe(true);

    const cfgArticleText = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ safeClickMode: 'articles_and_images', buttonText: 'Latest Tech Guide' });
    expect(cfgArticleText.status).toBe(200);
    expect(cfgArticleText.body.config.buttonText).toBe('Latest Tech Guide');

    const checkSession = await request(app).get('/api/v1/sessions').set('Authorization', `Bearer ${token}`);
    expect((checkSession.body.runner.activeSlots as Array<{ ctaText: string }>).every((s) => s.ctaText === 'Latest Tech Guide')).toBe(true);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);

    // Verify video_link slots remain isolated from safe-click & scroll/zoom
    const ytRes = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'video_link',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        label: 'YT Isolation Check',
        targetVisits: 5,
        minDwellSec: 20,
        maxDwellSec: 25,
      });
    expect(ytRes.status).toBe(201);

    await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 2, preferredUrlId: ytRes.body.item.id });

    const videoTick = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    const vSlots = videoTick.body.runner.activeSlots as Array<{
      scrollPct: number;
      imageZoomed?: boolean;
      imagesClickedCount?: number;
    }>;
    expect(vSlots.every((s) => s.scrollPct === 0 && !s.imageZoomed && !s.imagesClickedCount)).toBe(true);

    // Restore default settings
    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${ytRes.body.item.id}`).set('Authorization', `Bearer ${token}`);
    await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ safeClickMode: 'articles_and_images', nextStepMode: 'auto_fill_or_rotate' });
  });

  it('supports Pakistan (PK) location proxies, flexible custom seconds (5-3600s), and Take Control with exact device viewport', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    // 1. Verify Pakistan (PK) proxies exist and can be targeted in sessions
    const pkProxies = await request(app)
      .get('/api/v1/proxies?countryCode=PK')
      .set('Authorization', `Bearer ${token}`);
    expect(pkProxies.status).toBe(200);
    expect(pkProxies.body.proxies.length).toBeGreaterThanOrEqual(50);

    // 2. Verify custom seconds range (e.g. 5s to 300s) on URL & live config
    const customUrl = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        url: 'https://example.org/pk-custom-seconds',
        label: 'PK Custom Timer',
        targetVisits: 10,
        minDwellSec: 5,
        maxDwellSec: 300,
      });
    expect(customUrl.status).toBe(201);
    expect(customUrl.body.item.minDwellSec).toBe(5);
    expect(customUrl.body.item.maxDwellSec).toBe(300);

    const secCfg = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ dwellMinSec: 5, dwellMaxSec: 180, focusCountries: ['PK'] });
    expect(secCfg.status).toBe(200);
    expect(secCfg.body.config.dwellMinSec).toBe(5);
    expect(secCfg.body.config.dwellMaxSec).toBe(180);

    const pkStart = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        requestedSessions: 3,
        focusCountries: ['PK'],
        preferredUrlId: customUrl.body.item.id,
      });
    expect(pkStart.status).toBe(200);
    expect(
      (pkStart.body.runner.activeSlots as Array<{ countryCode: string; viewport?: string }>).every(
        (s) => s.countryCode === 'PK' && Boolean(s.viewport),
      ),
    ).toBe(true);

    // Live dwell update applies to running non-manual slots immediately
    const liveDwellUpdate = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ dwellMinSec: 240, dwellMaxSec: 240 });
    expect(liveDwellUpdate.status).toBe(200);
    const afterUpdate = await request(app).get('/api/v1/sessions').set('Authorization', `Bearer ${token}`);
    expect((afterUpdate.body.runner.activeSlots as Array<{ dwellSec: number }>)[0].dwellSec).toBe(240);

    // 3. Take Control with specific device (Apple iPhone 16 Pro Max 440x956) pauses auto-rotation on that slot
    const tcOn = await request(app)
      .post('/api/v1/sessions/take-control')
      .set('Authorization', `Bearer ${token}`)
      .send({
        slotIndex: 1,
        enabled: true,
        siteId: 'site-tn-main',
        deviceId: 'dev-apple-ip16pm-safari',
        countryCode: 'PK',
      });
    expect(tcOn.status).toBe(200);
    expect(tcOn.body.slot.manualControl).toBe(true);
    expect(tcOn.body.slot.deviceLabel).toBe('Apple iPhone 16 Pro Max');
    expect(tcOn.body.slot.viewport).toBe('440x956');
    expect(tcOn.body.slot.countryCode).toBe('PK');

    const elapsedBefore = tcOn.body.slot.elapsedSec as number;
    const tickRes = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main' });
    const slot1AfterTick = (tickRes.body.runner.activeSlots as Array<{ slotIndex: number; elapsedSec: number; manualControl?: boolean }>).find(
      (s) => s.slotIndex === 1,
    );
    expect(slot1AfterTick?.manualControl).toBe(true);
    expect(slot1AfterTick?.elapsedSec).toBe(elapsedBefore);

    // Control action enforces SSRF / ad-network safety policy
    const blockedGoto = await request(app)
      .post('/api/v1/sessions/control-action')
      .set('Authorization', `Bearer ${token}`)
      .send({
        slotIndex: 1,
        action: 'goto',
        url: 'http://127.0.0.1:8080/admin',
      });
    expect(blockedGoto.status).toBe(400);

    // Release Control resumes automation
    const tcOff = await request(app)
      .post('/api/v1/sessions/take-control')
      .set('Authorization', `Bearer ${token}`)
      .send({ slotIndex: 1, enabled: false, siteId: 'site-tn-main' });
    expect(tcOff.status).toBe(200);
    expect(tcOff.body.slot.manualControl).toBe(false);

    // Cleanup
    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${customUrl.body.item.id}`).set('Authorization', `Bearer ${token}`);
    await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({
        dwellMinSec: 10,
        dwellMaxSec: 60,
        focusCountries: ['AU', 'US', 'GB', 'CH', 'CA', 'DE', 'FR', 'ES'],
      });
  });

  it('runs smoothly from 1 tab to 100 tabs, normalizes URLs without https://, batches confirmations, and never hits 429 during polling bursts', async () => {
    const sessionRes = await request(app).post('/api/v1/auth/session').send({
      email: config.ownerEmail,
      displayName: 'Owner',
    });
    const token = sessionRes.body.token as string;

    // 1. URL without https:// auto-normalizes cleanly
    const noProtoUrl = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${token}`)
      .send({
        siteId: 'site-tn-main',
        type: 'website',
        url: 'example.org/smooth-test',
        label: 'No Proto URL',
      });
    expect(noProtoUrl.status).toBe(201);
    expect(noProtoUrl.body.item.url).toBe('https://example.org/smooth-test');

    // 2. Launching 1 tab succeeds even if iframe clientOnline false-alarms
    const oneTab = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 1, clientOnline: false });
    expect(oneTab.status).toBe(200);
    expect(oneTab.body.runner.activeSlots.length).toBe(1);
    expect(oneTab.body.runner.totalQueued).toBe(1);

    // 3. Launching 100 tabs succeeds smoothly and creates all 100 live tab slots
    const hundredTabs = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 100 });
    expect(hundredTabs.status).toBe(200);
    expect(hundredTabs.body.runner.activeSlots.length).toBe(100);
    expect(hundredTabs.body.runner.totalQueued).toBe(100);

    // 4. Batched confirm-browser-load updates multiple slots in a single call
    const batchConfirm = await request(app)
      .post('/api/v1/sessions/confirm-browser-load')
      .set('Authorization', `Bearer ${token}`)
      .send({
        batch: [
          { slotIndex: 1, mode: 'http_ping', latencyMs: 32, hitsCount: 2 },
          { slotIndex: 2, mode: 'http_ping', latencyMs: 41, hitsCount: 3 },
        ],
      });
    expect(batchConfirm.status).toBe(200);
    expect(batchConfirm.body.browserDeliveredHits).toBeGreaterThanOrEqual(5);

    // 5. High-frequency polling burst (>260 requests) never triggers 429 RATE_LIMITED
    const burst = await Promise.all(
      Array.from({ length: 260 }, (_v, idx) =>
        request(app)
          .get(idx % 2 === 0 ? '/api/v1/sessions' : '/api/v1/analytics/overview?siteId=site-tn-main&filter=all')
          .set('Authorization', `Bearer ${token}`),
      ),
    );
    expect(burst.every((r) => r.status === 200)).toBe(true);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
    await request(app).delete(`/api/v1/urls/${noProtoUrl.body.item.id}`).set('Authorization', `Bearer ${token}`);
  });

  it('isolates workspaces & sites per public Google user without cross-tenant leakage', async () => {
    const userA = await request(app).post('/api/v1/auth/google').send({
      email: `worker-a-${Date.now()}@gmail.com`,
      displayName: 'Worker A',
    });
    const userB = await request(app).post('/api/v1/auth/google').send({
      email: `worker-b-${Date.now()}@gmail.com`,
      displayName: 'Worker B',
    });
    expect(userA.status).toBe(200);
    expect(userB.status).toBe(200);

    const tokenA = userA.body.token as string;
    const tokenB = userB.body.token as string;
    const siteA = userA.body.siteId as string;
    const siteB = userB.body.siteId as string;
    expect(siteA).not.toBe(siteB);

    // Worker A adds a personal URL & starts 2 tabs
    const urlA = await request(app)
      .post('/api/v1/urls')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        siteId: siteA,
        type: 'website',
        url: 'https://worker-a-blog.org/article',
        label: 'Worker A Article',
      });
    expect(urlA.status).toBe(201);

    // Worker A is blocked until watching an ad first (+500 views per 15s ad)
    const blockedStartA = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ siteId: siteA, requestedSessions: 2 });
    expect(blockedStartA.status).toBe(402);
    expect(blockedStartA.body.error.code).toBe('AD_WATCH_REQUIRED');

    const watchStartA = await request(app)
      .post('/api/v1/ads/watch/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(watchStartA.status).toBe(200);
    const watchCompleteA = await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ watchSessionId: watchStartA.body.watchSessionId, elapsedSec: 15 });
    expect(watchCompleteA.status).toBe(200);
    expect(watchCompleteA.body.viewsAdded).toBe(500);

    const startA = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ siteId: siteA, requestedSessions: 2 });
    expect(startA.status).toBe(200);
    expect(startA.body.runner.activeSlots.length).toBe(2);

    // Worker B still sees idle runner and cannot access Worker A site
    const sessB = await request(app).get('/api/v1/sessions').set('Authorization', `Bearer ${tokenB}`);
    expect(sessB.status).toBe(200);
    expect(sessB.body.runner.status).toBe('idle');
    expect(sessB.body.runner.activeSlots.length).toBe(0);

    const crossSiteRead = await request(app)
      .get(`/api/v1/urls?siteId=${encodeURIComponent(siteA)}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossSiteRead.status).toBe(403);
    expect(crossSiteRead.body.error.code).toBe('SITE_ACCESS_DENIED');

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${tokenA}`);
  });

  it('enforces owner-only access to 6 publisher Adsterra slots and autonomous AI auto-healer workers', async () => {
    const worker = await request(app).post('/api/v1/auth/google').send({
      email: `non-owner-${Date.now()}@gmail.com`,
      displayName: 'Regular User',
    });
    const workerToken = worker.body.token as string;

    const owner = await request(app).post('/api/v1/auth/google').send({
      email: config.ownerEmail,
      displayName: 'Imran Ali',
    });
    const ownerToken = owner.body.token as string;

    // Non-owner is strictly blocked from owner monetization & AI endpoints
    const blockedGet = await request(app)
      .get('/api/v1/owner/ads/placements')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(blockedGet.status).toBe(403);
    expect(blockedGet.body.error.code).toBe('OWNER_ONLY');

    const blockedPut = await request(app)
      .put('/api/v1/owner/ads/placements/slot_1_top_banner')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ enabled: true, adUrl: 'https://example.org/ad' });
    expect(blockedPut.status).toBe(403);

    const blockedAi = await request(app)
      .get('/api/v1/owner/ai-workers')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(blockedAi.status).toBe(403);

    // Owner updates Slot 1 & Slot 5 and public endpoint returns only enabled populated slots
    const ownerAll = await request(app)
      .get('/api/v1/owner/ads/placements')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerAll.status).toBe(200);
    expect(ownerAll.body.placements.length).toBe(10);

    const putSlot1 = await request(app)
      .put('/api/v1/owner/ads/placements/slot_1_top_banner')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        enabled: true,
        adUrl: 'https://partner-offer.example.com/banner-1',
        buttonLabel: 'Sponsored Offer',
      });
    expect(putSlot1.status).toBe(200);
    expect(putSlot1.body.placement.enabled).toBe(true);

    const publicAds = await request(app).get('/api/v1/ads/placements');
    expect(publicAds.status).toBe(200);
    expect(publicAds.body.placements.some((p: { id: string }) => p.id === 'slot_1_top_banner')).toBe(true);
    expect(publicAds.body.placements.every((p: { enabled: boolean }) => p.enabled === true)).toBe(true);

    // Reset slot 1 cleanly
    await request(app)
      .put('/api/v1/owner/ads/placements/slot_1_top_banner')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ enabled: false, adUrl: '' });

    // Owner triggers AI auto-healer cycle & inspects 300–2,000 Dynamic AI Worker Pool
    const healRes = await request(app)
      .post('/api/v1/owner/ai-workers/heal')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(healRes.status).toBe(200);
    expect(healRes.body.status.enabled).toBe(true);
    expect(healRes.body.status.cyclesCompleted).toBeGreaterThanOrEqual(1);
    expect(healRes.body.status.coreWorkerCount).toBe(12);
    expect(healRes.body.status.tabWorkerCount).toBeGreaterThanOrEqual(288);
    expect(healRes.body.status.workerCount).toBeGreaterThanOrEqual(300);
    expect(Array.isArray(healRes.body.status.workers)).toBe(true);
    expect(healRes.body.status.workers.length).toBe(12);
    expect(typeof healRes.body.status.eventLoopLagMs).toBe('number');
    const workerIds = (healRes.body.status.workers as Array<{ id: string }>).map((w) => w.id);
    expect(workerIds).toContain('agent-01-heap');
    expect(workerIds).toContain('agent-02-crash');
    expect(workerIds).toContain('agent-03-loop');
    expect(workerIds).toContain('agent-08-consent');
    expect(workerIds).toContain('agent-09-gates');
    expect(healRes.body.status.apiKey).toBeUndefined();

    // Opening 2,000 tabs scales backend AI workers dynamically to 2,000 (watch 7 ads = 2,100 views first)
    await watchAds(ownerToken, 7);
    const startMax = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId: 'site-tn-main', requestedSessions: 2000 });
    expect(startMax.status).toBe(200);

    const scaledAi = await request(app)
      .get('/api/v1/owner/ai-workers')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(scaledAi.status).toBe(200);
    expect(scaledAi.body.status.activeTabsMonitored).toBeGreaterThanOrEqual(2000);
    expect(scaledAi.body.status.workerCount).toBe(2000);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${ownerToken}`);

    // Non-owner cannot view or control platform members
    const blockedMembers = await request(app)
      .get('/api/v1/owner/members')
      .set('Authorization', `Bearer ${workerToken}`);
    expect(blockedMembers.status).toBe(403);
    expect(blockedMembers.body.error.code).toBe('OWNER_ONLY');

    // Worker watches 1 ad to unlock 500 views, starts 3 tabs; Owner inspects joined members and stops Worker's job
    const wStartAd = await request(app)
      .post('/api/v1/ads/watch/start')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({});
    await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ watchSessionId: wStartAd.body.watchSessionId });

    const workerStart = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ siteId: worker.body.siteId, requestedSessions: 3 });
    expect(workerStart.status).toBe(200);

    const membersRes = await request(app)
      .get('/api/v1/owner/members')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(membersRes.status).toBe(200);
    expect(membersRes.body.summary.totalMembers).toBeGreaterThanOrEqual(1);
    const workerRow = (membersRes.body.members as Array<{ userId: string; activeTabsCount: number; runnerStatus: string }>).find(
      (m) => m.userId === worker.body.user.id,
    );
    expect(workerRow).toBeTruthy();
    expect(workerRow?.activeTabsCount).toBe(3);
    expect(workerRow?.runnerStatus).toBe('running');

    const stopMember = await request(app)
      .post(`/api/v1/owner/members/${encodeURIComponent(worker.body.user.id)}/control`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'stop' });
    expect(stopMember.status).toBe(200);
    expect(stopMember.body.member.runnerStatus).toBe('idle');
    expect(stopMember.body.member.suspendedByOwner).toBe(true);

    const restartBlocked = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ siteId: worker.body.siteId, requestedSessions: 2 });
    expect(restartBlocked.status).toBe(403);
    expect(restartBlocked.body.error.code).toBe('WORK_PAUSED_BY_OWNER');

    const resumeMember = await request(app)
      .post(`/api/v1/owner/members/${encodeURIComponent(worker.body.user.id)}/control`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'resume' });
    expect(resumeMember.status).toBe(200);
    expect(resumeMember.body.member.suspendedByOwner).toBe(false);

    const restartAllowed = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ siteId: worker.body.siteId, requestedSessions: 2 });
    expect(restartAllowed.status).toBe(200);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${workerToken}`);

    // Non-owner cannot assign roles or promote Gmails
    const blockedRoleUpdate = await request(app)
      .post(`/api/v1/owner/members/${encodeURIComponent(worker.body.user.id)}/role`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ staffTitle: 'Manager' });
    expect(blockedRoleUpdate.status).toBe(403);
    expect(blockedRoleUpdate.body.error.code).toBe('OWNER_ONLY');

    const blockedAssign = await request(app)
      .post('/api/v1/owner/members/assign')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({ email: `sub-${Date.now()}@gmail.com`, staffTitle: 'Supervisor' });
    expect(blockedAssign.status).toBe(403);
    expect(blockedAssign.body.error.code).toBe('OWNER_ONLY');

    // Owner updates worker to Manager -> role='admin', staffTitle='Manager', while Owner remains sole Owner
    const promoteManager = await request(app)
      .post(`/api/v1/owner/members/${encodeURIComponent(worker.body.user.id)}/role`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ staffTitle: 'Manager' });
    expect(promoteManager.status).toBe(200);
    expect(promoteManager.body.member.staffTitle).toBe('Manager');
    expect(promoteManager.body.member.role).toBe('admin');
    expect(promoteManager.body.member.isOwner).toBe(false);

    expect(config.ownerEmail).toBe('imranaliking1126@gmail.com');

    // Owner cannot transfer Owner or Owner-equivalent role to any other Gmail
    const ownerBlockedAssign = await request(app)
      .post('/api/v1/owner/members/assign')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: `other-owner-${Date.now()}@gmail.com`, staffTitle: 'Owner' });
    expect(ownerBlockedAssign.status).toBe(403);
    expect(ownerBlockedAssign.body.error.code).toBe('OWNER_ONLY_SINGLE_ACCOUNT');

    const coOwnerBlocked = await request(app)
      .post('/api/v1/owner/members/assign')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: `co-owner-${Date.now()}@gmail.com`, staffTitle: 'Co-Owner' });
    expect(coOwnerBlocked.status).toBe(403);
    expect(coOwnerBlocked.body.error.code).toBe('OWNER_ONLY_SINGLE_ACCOUNT');

    // Owner pre-assigns a Gmail as Supervisor and Google sign-in preserves Supervisor status
    const supEmail = `supervisor-${Date.now()}@gmail.com`;
    const assignSup = await request(app)
      .post('/api/v1/owner/members/assign')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: supEmail, staffTitle: 'Supervisor' });
    expect(assignSup.status).toBe(201);
    expect(assignSup.body.member.email).toBe(supEmail);
    expect(assignSup.body.member.staffTitle).toBe('Supervisor');
    expect(assignSup.body.member.role).toBe('analyst');
    expect(assignSup.body.member.isOwner).toBe(false);

    const supLogin = await request(app).post('/api/v1/auth/google').send({
      email: supEmail,
      displayName: 'Lead Supervisor',
    });
    expect(supLogin.status).toBe(200);
    expect(supLogin.body.user.staffTitle).toBe('Supervisor');
    expect(supLogin.body.user.role).toBe('analyst');
    expect(supLogin.body.user.role).not.toBe('owner');
  });

  it('assigns distinct High-RPM locations and continuously rotates locations, IPs, and devices across ALL open tabs', async () => {
    const userRes = await request(app).post('/api/v1/auth/google').send({
      email: `rotator-${Date.now()}@gmail.com`,
      displayName: 'Rotator Operator',
    });
    expect(userRes.status).toBe(200);
    const token = userRes.body.token as string;
    const siteId = userRes.body.siteId as string;

    // Verify expanded Tier-1 High-RPM country pool (US, GB, FR, DE, NO, SE, CH, AU, etc.)
    const pxRes = await request(app).get('/api/v1/proxies').set('Authorization', `Bearer ${token}`);
    expect(pxRes.status).toBe(200);
    const countrySet = new Set((pxRes.body.proxies as Array<{ countryCode: string }>).map((p) => p.countryCode));
    for (const cc of ['US', 'GB', 'FR', 'DE', 'AU', 'CA', 'CH', 'NL', 'NO', 'SE', 'DK', 'FI', 'IE', 'AT', 'BE', 'NZ', 'PK']) {
      expect(countrySet.has(cc)).toBe(true);
    }

    // Configure short dwell (5-6s) and focus multiple High-RPM countries with 18 open tabs (> 12 screens)
    await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({
        dwellMinSec: 5,
        dwellMaxSec: 6,
        deviceRotation: 'rotation',
        focusCountries: ['US', 'GB', 'FR', 'DE', 'AU', 'CA', 'CH', 'NL', 'NO', 'SE'],
      });

    // Watch 7 ads (7 * 300 = 2,100 views) so rotator can launch up to 2,000 concurrent tabs
    for (let w = 0; w < 7; w++) {
      const wsRes = await request(app)
        .post('/api/v1/ads/watch/start')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(wsRes.status).toBe(200);
      const wcRes = await request(app)
        .post('/api/v1/ads/watch/complete')
        .set('Authorization', `Bearer ${token}`)
        .send({ watchSessionId: wsRes.body.watchSessionId });
      expect(wcRes.status).toBe(200);
    }

    const startRes = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId, requestedSessions: 18 });
    expect(startRes.status).toBe(200);
    const initialSlots = startRes.body.runner.activeSlots as Array<{
      slotIndex: number;
      countryCode: string;
      proxyEndpoint: string;
      deviceLabel: string;
      cyclesCompleted: number;
    }>;
    expect(initialSlots.length).toBe(18);
    // Consecutive devices start in strictly different locations and IPs
    for (let i = 1; i < initialSlots.length; i++) {
      expect(initialSlots[i].countryCode).not.toBe(initialSlots[i - 1].countryCode);
      expect(initialSlots[i].proxyEndpoint).not.toBe(initialSlots[i - 1].proxyEndpoint);
    }

    const prevBySlot = new Map(
      initialSlots.map((s) => [s.slotIndex, { cc: s.countryCode, ep: s.proxyEndpoint, cycles: s.cyclesCompleted }]),
    );
    const rotatedSlots = new Set<number>();

    // Advance enough ticks so ALL 18 open tabs complete rotations, verifying each transition changes location & IP
    for (let t = 0; t < 4; t++) {
      const tickRes = await request(app)
        .post('/api/v1/sessions/tick')
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId });
      expect(tickRes.status).toBe(200);
      const tickSlots = tickRes.body.runner.activeSlots as typeof initialSlots;
      for (const s of tickSlots) {
        const prev = prevBySlot.get(s.slotIndex)!;
        if (s.cyclesCompleted > prev.cycles) {
          rotatedSlots.add(s.slotIndex);
          expect(s.countryCode).not.toBe(prev.cc);
          expect(s.proxyEndpoint).not.toBe(prev.ep);
          prevBySlot.set(s.slotIndex, { cc: s.countryCode, ep: s.proxyEndpoint, cycles: s.cyclesCompleted });
        }
      }
    }
    expect(rotatedSlots.size).toBe(18);

    // Verify speed-scale returns recommendedWorkers & 2000 strict max cap
    const ultraScale = await request(app)
      .post('/api/v1/diagnostics/speed-scale')
      .set('Authorization', `Bearer ${token}`)
      .send({ speedMbps: 220, latencyMs: 12, applyToConfig: true });
    expect(ultraScale.status).toBe(200);
    expect(ultraScale.body.recommendedTabs).toBe(2000);
    expect(ultraScale.body.recommendedWorkers).toBeGreaterThanOrEqual(8);

    const overLimit = await request(app)
      .put('/api/v1/traffic/config')
      .set('Authorization', `Bearer ${token}`)
      .send({ concurrentTabs: 2001 });
    expect(overLimit.status).toBe(400);

    // Launching 2,000 tabs activates ALL 2,000 tabs in activeSlots (no 250 truncation) and ticks cleanly
    const launch2000 = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId, requestedSessions: 2000 });
    expect(launch2000.status).toBe(200);
    expect(launch2000.body.runner.activeSlots.length).toBe(2000);
    expect(launch2000.body.runner.totalQueued).toBe(2000);
    expect(launch2000.body.runner.activeSlots[1999].slotIndex).toBe(2000);

    const tick2000 = await request(app)
      .post('/api/v1/sessions/tick')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId });
    expect(tick2000.status).toBe(200);
    expect(tick2000.body.runner.activeSlots.length).toBe(2000);

    await request(app).post('/api/v1/sessions/stop').set('Authorization', `Bearer ${token}`);
  });

  it('enforces Watch-Ad-First 15s = +500 views repeatable quota (<15s = 0 views), account bonus 1500, and stops cleanly on exhaustion', async () => {
    const memberRes = await request(app).post('/api/v1/auth/google').send({
      email: `quota-worker-${Date.now()}@gmail.com`,
      displayName: 'Quota Worker',
    });
    expect(memberRes.status).toBe(200);
    const token = memberRes.body.token as string;
    const siteId = memberRes.body.siteId as string;

    // 0 ads watched -> cannot start work
    const initialStart = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${token}`)
      .send({ siteId, requestedSessions: 5 });
    expect(initialStart.status).toBe(402);
    expect(initialStart.body.error.code).toBe('AD_WATCH_REQUIRED');

    // Strict 15s gate: 5s (<15s) credits 0 views; 15s credits flat +500 views
    const ad1Start = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${token}`).send({});
    expect(ad1Start.status).toBe(200);
    expect(ad1Start.body.viewsPerAd).toBe(500);
    expect(ad1Start.body.viewsReward).toBe(500);

    const hb5 = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad1Start.body.watchSessionId, elapsedSec: 5 });
    expect(hb5.status).toBe(200);
    expect(hb5.body.viewsAdded).toBe(0);
    expect(hb5.body.adFinished).toBe(false);
    expect(hb5.body.quota.remainingViews).toBe(0);

    const hb15 = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad1Start.body.watchSessionId, elapsedSec: 15 });
    expect(hb15.status).toBe(200);
    expect(hb15.body.viewsAdded).toBe(500);
    expect(hb15.body.totalSessionViews).toBe(500);
    expect(hb15.body.adFinished).toBe(true);
    expect(hb15.body.quota.adsWatchedCount).toBe(1);
    expect(hb15.body.quota.remainingViews).toBe(500);

    // Staying longer on the same ad scales continuously: 20s -> 600, 30s -> 1000, 60s -> 2000
    const hb20 = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad1Start.body.watchSessionId, elapsedSec: 20 });
    expect(hb20.status).toBe(200);
    expect(hb20.body.totalSessionViews).toBe(600);
    expect(hb20.body.viewsAdded).toBe(100);
    expect(hb20.body.quota.remainingViews).toBe(600);

    const hb30 = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad1Start.body.watchSessionId, elapsedSec: 30 });
    expect(hb30.status).toBe(200);
    expect(hb30.body.totalSessionViews).toBe(1000);
    expect(hb30.body.viewsAdded).toBe(400);
    expect(hb30.body.quota.remainingViews).toBe(1000);

    const complete60 = await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad1Start.body.watchSessionId, elapsedSec: 60 });
    expect(complete60.status).toBe(200);
    expect(complete60.body.totalSessionViews).toBe(2000);
    expect(complete60.body.viewsAdded).toBe(1000);
    expect(complete60.body.quota.adsWatchedCount).toBe(1);
    expect(complete60.body.quota.remainingViews).toBe(2000);

    // Watching a 2nd 15s ad earns another +500 views (repeatable every time -> 2,500 total)
    const ad2Start = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${token}`).send({});
    expect(ad2Start.status).toBe(200);
    const hb2 = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${token}`)
      .send({ watchSessionId: ad2Start.body.watchSessionId, elapsedSec: 15 });
    expect(hb2.status).toBe(200);
    expect(hb2.body.viewsAdded).toBe(500);
    expect(hb2.body.adFinished).toBe(true);
    expect(hb2.body.quota.adsWatchedCount).toBe(2);
    expect(hb2.body.quota.earnedViewsTotal).toBe(2500);
    expect(hb2.body.quota.remainingViews).toBe(2500);

    // Fresh user watches 1x 15s ad (500 views), consumes all 500 views, and stops cleanly at 0
    const drainUser = await request(app).post('/api/v1/auth/google').send({
      email: `drain-worker-${Date.now()}@gmail.com`,
      displayName: 'Drain Worker',
    });
    const dToken = drainUser.body.token as string;
    const dSite = drainUser.body.siteId as string;

    const ds = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${dToken}`).send({});
    await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: ds.body.watchSessionId, elapsedSec: 15 });

    const dStart = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ siteId: dSite, requestedSessions: 10 });
    expect(dStart.status).toBe(200);

    const confirmDrain = await request(app)
      .post('/api/v1/sessions/confirm-browser-load')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ slotIndex: 1, mode: 'http_ping', latencyMs: 25, hitsCount: 600 });
    expect(confirmDrain.status).toBe(200);
    expect(confirmDrain.body.deliveredHttpHits).toBe(500);
    expect(confirmDrain.body.quotaExhausted).toBe(true);
    expect(confirmDrain.body.quota.remainingViews).toBe(0);

    const afterExhaust = await request(app)
      .post('/api/v1/sessions/start')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ siteId: dSite, requestedSessions: 5 });
    expect(afterExhaust.status).toBe(402);
    expect(afterExhaust.body.error.code).toBe('AD_WATCH_REQUIRED');

    // Account creation on an ad credits 1,500 free views
    const accStart = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${dToken}`).send({});
    expect(accStart.status).toBe(200);
    expect(accStart.body.accountCreationReward).toBe(1500);
    const clickRes = await request(app)
      .post('/api/v1/ads/watch/click')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: accStart.body.watchSessionId });
    expect(clickRes.status).toBe(200);

    const accDone = await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: accStart.body.watchSessionId, elapsedSec: 15, accountCreated: true });
    expect(accDone.status).toBe(200);
    expect(accDone.body.viewsAdded).toBe(1500);
    expect(accDone.body.quota.remainingViews).toBe(1500);

    // Post-completion account creation bonus (+1,000 extra after +500 = 1,500 total) works once per ad watch
    const stdStart = await request(app).post('/api/v1/ads/watch/start').set('Authorization', `Bearer ${dToken}`).send({});
    await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: stdStart.body.watchSessionId, elapsedSec: 15 });
    const bonusRes = await request(app)
      .post('/api/v1/ads/watch/account-bonus')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: stdStart.body.watchSessionId });
    expect(bonusRes.status).toBe(200);
    expect(bonusRes.body.viewsAdded).toBe(1000);
    expect(bonusRes.body.totalForAd).toBe(1500);
    expect(bonusRes.body.quota.remainingViews).toBe(3000);

    const dupBonus = await request(app)
      .post('/api/v1/ads/watch/account-bonus')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: stdStart.body.watchSessionId });
    expect(dupBonus.status).toBe(409);

    // Early return before 15s (<15s) yields 0 views and forfeits session cleanly
    const quotaBeforeForfeit = dupBonus.body.quota?.remainingViews ?? 3000;
    const earlyStart = await request(app)
      .post('/api/v1/ads/watch/start')
      .set('Authorization', `Bearer ${dToken}`)
      .send({});
    expect(earlyStart.status).toBe(200);

    const earlyHb = await request(app)
      .post('/api/v1/ads/watch/heartbeat')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: earlyStart.body.watchSessionId, elapsedSec: 7 });
    expect(earlyHb.status).toBe(200);
    expect(earlyHb.body.viewsAdded).toBe(0);

    const forfeitRes = await request(app)
      .post('/api/v1/ads/watch/forfeit')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: earlyStart.body.watchSessionId });
    expect(forfeitRes.status).toBe(200);
    expect(forfeitRes.body.forfeited).toBe(true);
    expect(forfeitRes.body.viewsRolledBack).toBe(0);
    expect(forfeitRes.body.quota.remainingViews).toBe(quotaBeforeForfeit);

    const earlyComplete = await request(app)
      .post('/api/v1/ads/watch/start')
      .set('Authorization', `Bearer ${dToken}`)
      .send({});
    const completeTooSoon = await request(app)
      .post('/api/v1/ads/watch/complete')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: earlyComplete.body.watchSessionId, elapsedSec: 12 });
    expect(completeTooSoon.status).toBe(200);
    expect(completeTooSoon.body.forfeited).toBe(true);
    expect(completeTooSoon.body.viewsAdded).toBe(0);
    expect(completeTooSoon.body.quota.remainingViews).toBe(quotaBeforeForfeit);

    const afterForfeitBonus = await request(app)
      .post('/api/v1/ads/watch/account-bonus')
      .set('Authorization', `Bearer ${dToken}`)
      .send({ watchSessionId: earlyStart.body.watchSessionId });
    expect(afterForfeitBonus.status).toBe(403);

    // Same-origin ad frame renderer serves full Adsterra HTML + companion units + permissive CSP + no-referrer-when-downgrade
    const adFrameOk = await request(app).get('/api/v1/ads/frame/slot_7_watch_reward_1');
    expect(adFrameOk.status).toBe(200);
    expect(adFrameOk.headers['content-type']).toContain('text/html');
    expect(adFrameOk.headers['content-security-policy']).toContain("'unsafe-eval'");
    expect(adFrameOk.headers['referrer-policy']).toBe('no-referrer-when-downgrade');
    expect(adFrameOk.text).toContain('bauval.org/22/aee0a746f741b845c1b721e0d786e771');
    expect(adFrameOk.text).toContain('/api/v1/ads/unit/banner728');
    expect(adFrameOk.text).toContain('/api/v1/ads/unit/banner320');
    expect(adFrameOk.text).toContain('bauval.org/21/bfd47ba45d92facd390e79e2f0e29ffc');

    // Isolated single-unit ad renderers serve each Adsterra unit without atOptions collisions
    for (const [unitId, expectedHostFragment] of [
      ['banner300', 'bauval.org/22/aee0a746f741b845c1b721e0d786e771'],
      ['banner728', 'bauval.org/22/fa1c901ba84ef24abe322853d61e3626'],
      ['banner320', 'bauval.org/22/3ad014a6ee031edff6f564469280f264'],
      ['native', 'bauval.org/21/bfd47ba45d92facd390e79e2f0e29ffc'],
      ['social', 'bauval.org/14/89e6489a11b608a0dbacc169b2bef437'],
      ['popunder', 'abscloud.org/1/40b8bcfecc19f90af3af901b79e2fece'],
    ] as const) {
      const unitRes = await request(app).get(`/api/v1/ads/unit/${unitId}`);
      expect(unitRes.status).toBe(200);
      expect(unitRes.headers['content-security-policy']).toContain("'unsafe-eval'");
      expect(unitRes.headers['referrer-policy']).toBe('no-referrer-when-downgrade');
      expect(unitRes.text).toContain(expectedHostFragment);
    }

    const unknownUnit = await request(app).get('/api/v1/ads/unit/unknown_unit');
    expect(unknownUnit.status).toBe(404);

    const adFrameMissing = await request(app).get('/api/v1/ads/frame/nonexistent_slot');
    expect(adFrameMissing.status).toBe(400);

    // Public placements include all 5 Direct Links and /api/v1/ads/go rotates cleanly through them
    const pubPlacements = await request(app).get('/api/v1/ads/placements');
    expect(pubPlacements.status).toBe(200);
    const activeUrls = new Set(
      (pubPlacements.body.placements as Array<{ adUrl: string }>).map((p) => p.adUrl),
    );
    expect(activeUrls.has('https://araplhn.org/4/05121f5f958250eb543e3f6cc9a34652')).toBe(true);
    expect(activeUrls.has('https://asiafilm.org/4/1007e97d86ff387f273b2f489e2e8009')).toBe(true);
    expect(activeUrls.has('https://auctionr.org/4/199b3eddae12ef640cb62ce2e30b3080')).toBe(true);
    expect(activeUrls.has('https://asiafilm.org/4/3b08dab60d50129d132334cdc9ff53b1')).toBe(true);
    expect(activeUrls.has('https://asiafilm.org/4/ca776f09c50f6dc0fbe3d11e1d915a2a')).toBe(true);

    // Server-side direct ad redirect endpoint returns 302 straight to the active offer URLs in rotation
    const goTargets = new Set<string>();
    for (let step = 0; step < 5; step++) {
      const goRes = await request(app).get(`/api/v1/ads/go?step=${step}`);
      expect(goRes.status).toBe(302);
      expect(goRes.headers.location).toMatch(/^https?:\/\//i);
      goTargets.add(goRes.headers.location);
    }
    expect(goTargets.size).toBeGreaterThanOrEqual(4);

    // Autonomous AI Ad Watchdog heals stalled ad banners and logs recovery without altering 12-agent roster count
    const stallReport = await request(app).post('/api/v1/ads/health-report').send({
      slotId: 'slot_1_top_banner',
      unitId: 'banner728',
      ctx: 'slot_1_top_banner',
      status: 'stalled',
      attempt: 1,
      detail: 'zero_visual_after_5_5s',
    });
    expect(stallReport.status).toBe(200);
    expect(stallReport.body.ok).toBe(true);
    expect(stallReport.body.healed).toBe(true);
    expect(stallReport.body.recommendedUnit).toBe('banner728');

    const stallAttempt2 = await request(app).post('/api/v1/ads/health-report').send({
      slotId: 'slot_1_top_banner',
      unitId: 'banner728',
      ctx: 'slot_1_top_banner',
      status: 'stalled',
      attempt: 2,
      detail: 'frame_heartbeat_timeout_7s',
    });
    expect(stallAttempt2.status).toBe(200);
    expect(stallAttempt2.body.healed).toBe(true);
    expect(stallAttempt2.body.recommendedUnit).toBe('banner320');

    const recoverReport = await request(app).post('/api/v1/ads/health-report').send({
      slotId: 'slot_1_top_banner',
      unitId: 'banner320',
      ctx: 'slot_1_top_banner',
      status: 'recovered',
      attempt: 2,
    });
    expect(recoverReport.status).toBe(200);
    expect(recoverReport.body.ok).toBe(true);
    expect(recoverReport.body.healed).toBe(false);

    const ownerCheck = await request(app).post('/api/v1/auth/google').send({
      email: config.ownerEmail,
      displayName: 'Imran Ali',
    });
    const aiAfterAdHeal = await request(app)
      .get('/api/v1/owner/ai-workers')
      .set('Authorization', `Bearer ${ownerCheck.body.token}`);
    expect(aiAfterAdHeal.status).toBe(200);
    expect(aiAfterAdHeal.body.status.coreWorkerCount).toBe(12);
    expect(aiAfterAdHeal.body.status.adHealth.adWorkerCount).toBe(15);
    expect(aiAfterAdHeal.body.status.adHealth.adWorkers).toHaveLength(15);
    expect(aiAfterAdHeal.body.status.adHealth.totalAdHeals).toBeGreaterThanOrEqual(2);
  });
});



