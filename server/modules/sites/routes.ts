import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { safeFetch } from '../../lib/ssrf.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireRole, requireSiteMembership } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const sitesRouter = Router();

const CreateSiteBody = z.object({
  name: z.string().min(2).max(80),
  domain: z.string().min(3).max(253).regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, 'Invalid domain format'),
  honorDntGpc: z.boolean().default(true),
});

const SiteIdParams = z.object({
  siteId: z.string().min(1),
});

const VerifyBody = z.object({
  method: z.enum(['dns_txt', 'well_known', 'demo_confirm']).default('well_known'),
});

sitesRouter.use('/sites', requireAuth);

sitesRouter.get('/sites', (req, res) => {
  const user = req.user!;
  const sites = Array.from(store.sites.values()).filter(
    (s) => user.role === 'owner' || store.siteMembers.some((m) => m.siteId === s.id && m.userId === user.id),
  );
  res.json({ sites });
});

sitesRouter.post('/sites', requireRole('admin'), validateRequest({ body: CreateSiteBody }), (req, res) => {
  const { name, domain, honorDntGpc } = req.body as z.infer<typeof CreateSiteBody>;
  const cleanDomain = domain.toLowerCase();
  const id = `site-${crypto.randomUUID().slice(0, 8)}`;
  const site = {
    id,
    name,
    domain: cleanDomain,
    siteKey: `tn_live_${crypto.randomBytes(8).toString('hex')}`,
    allowedHostnames: [cleanDomain, `www.${cleanDomain}`, 'localhost'],
    verified: false,
    verifyToken: `tn-verify-${crypto.randomBytes(8).toString('hex')}`,
    honorDntGpc,
    retentionDays: 90,
    createdAt: new Date().toISOString(),
  };
  store.sites.set(id, site);
  store.siteMembers.push({ siteId: id, userId: req.user!.id, role: 'owner' });
  store.appendAudit(req.user!.id, 'SITE_CREATED', `site:${id}`, { domain: cleanDomain });
  res.status(201).json({ site });
});

sitesRouter.post(
  '/sites/:siteId/verify',
  requireRole('admin'),
  validateRequest({ params: SiteIdParams, body: VerifyBody }),
  requireSiteMembership,
  async (req, res, next) => {
    try {
      const site = store.sites.get(req.params.siteId);
      if (!site) throw new ApiError(404, 'SITE_NOT_FOUND', 'Site not found');
      const { method } = req.body as z.infer<typeof VerifyBody>;

      let verified = false;
      let detail = '';

      if (method === 'dns_txt') {
        try {
          const records = await dns.resolveTxt(`_trafficnex.${site.domain}`);
          const flat = records.flat();
          verified = flat.some((r) => r.includes(site.verifyToken));
          detail = verified ? 'Matched DNS TXT record' : 'DNS TXT record not found yet';
        } catch {
          detail = 'DNS lookup failed for _trafficnex.' + site.domain;
        }
      } else if (method === 'well_known') {
        try {
          const resp = await safeFetch(`https://${site.domain}/.well-known/trafficnex.txt`, {
            allowedHosts: [site.domain],
            timeoutMs: 5000,
          });
          verified = resp.status >= 200 && resp.status < 300 && resp.bodyText.includes(site.verifyToken);
          detail = verified ? 'Verified via /.well-known/trafficnex.txt' : `HTTP ${resp.status} token not matched`;
        } catch (err) {
          detail = err instanceof Error ? err.message : 'Verification fetch failed';
        }
      } else {
        verified = true;
        detail = 'Marked verified in workspace sandbox';
      }

      if (verified) {
        site.verified = true;
        store.appendAudit(req.user!.id, 'SITE_VERIFIED', `site:${site.id}`, { method, domain: site.domain });
      }
      res.json({ verified, detail, site });
    } catch (err) {
      next(err);
    }
  },
);

sitesRouter.get(
  '/sites/:siteId/snippet',
  validateRequest({ params: SiteIdParams }),
  requireSiteMembership,
  (req, res, next) => {
    const site = store.sites.get(req.params.siteId);
    if (!site) {
      next(new ApiError(404, 'SITE_NOT_FOUND', 'Site not found'));
      return;
    }
    const scriptTag = `<script defer src="/tn.js" data-site="${site.siteKey}"></script>`;
    res.json({
      siteKey: site.siteKey,
      verifyToken: site.verifyToken,
      dnsRecord: `_trafficnex.${site.domain} TXT "${site.verifyToken}"`,
      wellKnownPath: `https://${site.domain}/.well-known/trafficnex.txt`,
      scriptTag,
    });
  },
);
