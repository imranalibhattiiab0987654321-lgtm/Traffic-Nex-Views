import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { ApiError } from '../../middleware/errors.ts';
import { requireSiteMembership } from '../../middleware/rbac.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const devicesRouter = Router();

const DeviceQuery = z.object({
  category: z.enum(['ALL', 'mobile', 'tablet', 'desktop']).default('ALL'),
  os: z.string().default('ALL'),
  brand: z.string().default('ALL'),
  browser: z.string().default('ALL'),
  search: z.string().optional(),
});

const PairBody = z.object({
  proxyId: z.string().min(1),
  deviceId: z.string().min(1),
  siteId: z.string().default('site-tn-main'),
});

devicesRouter.use('/devices', requireAuth);

devicesRouter.get('/devices', validateRequest({ query: DeviceQuery }), (req, res) => {
  const category = (req.query.category as string) || 'ALL';
  const os = (req.query.os as string) || 'ALL';
  const brand = (req.query.brand as string) || 'ALL';
  const browser = (req.query.browser as string) || 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const filtered = store.devices.filter((d) => {
    if (category !== 'ALL' && d.category !== category) return false;
    if (os !== 'ALL' && d.os.toLowerCase() !== os.toLowerCase()) return false;
    if (brand !== 'ALL' && d.brand.toLowerCase() !== brand.toLowerCase()) return false;
    if (browser !== 'ALL' && d.browser.toLowerCase() !== browser.toLowerCase()) return false;
    if (search) {
      const hay = `${d.brand} ${d.model} ${d.os} ${d.osVersion} ${d.browser} ${d.webglRenderer}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const brands = Array.from(new Set(store.devices.map((d) => d.brand))).sort();
  const osList = Array.from(new Set(store.devices.map((d) => d.os))).sort();
  const browsers = Array.from(new Set(store.devices.map((d) => d.browser))).sort();

  res.json({
    totalCount: store.devices.length,
    filteredCount: filtered.length,
    brands,
    osList,
    browsers,
    devices: filtered,
    activeBindings: store.sessionBindings.slice(-10).reverse(),
  });
});

devicesRouter.post('/devices/pair', validateRequest({ body: PairBody }), requireSiteMembership, (req, res, next) => {
  const body = req.body as z.infer<typeof PairBody>;
  const proxy = store.proxies.find((p) => p.id === body.proxyId);
  const device = store.devices.find((d) => d.id === body.deviceId);
  if (!proxy) {
    next(new ApiError(404, 'PROXY_NOT_FOUND', 'Selected proxy not found'));
    return;
  }
  if (!device) {
    next(new ApiError(404, 'DEVICE_NOT_FOUND', 'Selected device profile not found'));
    return;
  }

  const binding = {
    id: `sess-bind-${crypto.randomUUID().slice(0, 8)}`,
    proxyId: proxy.id,
    deviceId: device.id,
    siteId: body.siteId,
    createdAt: new Date().toISOString(),
  };
  store.sessionBindings.push(binding);
  store.appendAudit(req.user!.id, 'PROXY_DEVICE_PAIRED', `binding:${binding.id}`, {
    proxy: `${proxy.countryCode}:${proxy.host}:${proxy.port}`,
    device: `${device.brand} ${device.model} (${device.os}/${device.browser})`,
  });

  res.status(201).json({
    binding,
    proxy,
    device,
    launchConfig: {
      proxyEndpoint: `${proxy.protocol.toLowerCase()}://${proxy.host}:${proxy.port}`,
      country: proxy.country,
      city: proxy.city,
      userAgent: device.userAgent,
      viewport: device.viewport,
      dpr: device.dpr,
      platform: device.os,
      webglRenderer: device.webglRenderer,
    },
  });
});
