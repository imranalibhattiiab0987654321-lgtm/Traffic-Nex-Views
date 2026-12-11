import { Router } from 'express';
import { z } from 'zod';
import { store } from '../../db/store.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { validateRequest } from '../../middleware/validate.ts';

export const notificationsRouter = Router();

const NotificationIdParams = z.object({
  id: z.string().min(1),
});

notificationsRouter.use('/notifications', requireAuth);

function canAccessSite(userId: string, role: string, siteId: string): boolean {
  if (role === 'owner') return true;
  return store.siteMembers.some((m) => m.siteId === siteId && m.userId === userId);
}

function getAllowedSiteIds(userId: string, role: string): Set<string> | null {
  if (role === 'owner') return null;
  return new Set(store.siteMembers.filter((m) => m.userId === userId).map((m) => m.siteId));
}

notificationsRouter.get('/notifications', (req, res) => {
  const user = req.user!;
  const siteId = req.query.siteId as string | undefined;
  const allowed = getAllowedSiteIds(user.id, user.role);

  const list = store.notifications.filter((n) => {
    if (allowed && !allowed.has(n.siteId)) return false;
    if (!siteId) return true;
    return user.role === 'owner' ? n.siteId === siteId || n.siteId === 'site-tn-main' : n.siteId === siteId;
  });

  const unreadCount = list.filter((n) => !n.read).length;
  res.json({
    notifications: list,
    unreadCount,
  });
});

notificationsRouter.post('/notifications/read-all', (req, res) => {
  const user = req.user!;
  const siteId = (req.body as { siteId?: string })?.siteId;
  const allowed = getAllowedSiteIds(user.id, user.role);
  let updated = 0;
  for (const n of store.notifications) {
    if (allowed && !allowed.has(n.siteId)) continue;
    const matchesTarget = !siteId || (user.role === 'owner' ? n.siteId === siteId || n.siteId === 'site-tn-main' : n.siteId === siteId);
    if (matchesTarget && !n.read) {
      n.read = true;
      updated += 1;
    }
  }
  res.json({ ok: true, updated });
});

notificationsRouter.post('/notifications/:id/read', validateRequest({ params: NotificationIdParams }), (req, res) => {
  const user = req.user!;
  const found = store.notifications.find((n) => n.id === req.params.id);
  if (found && canAccessSite(user.id, user.role, found.siteId)) {
    found.read = true;
  }
  res.json({ ok: true });
});

notificationsRouter.delete('/notifications', (req, res) => {
  const user = req.user!;
  const siteId = req.query.siteId as string | undefined;
  const allowed = getAllowedSiteIds(user.id, user.role);
  for (let i = store.notifications.length - 1; i >= 0; i--) {
    const n = store.notifications[i];
    if (allowed && !allowed.has(n.siteId)) continue;
    if (!siteId || n.siteId === siteId) {
      store.notifications.splice(i, 1);
    }
  }
  res.json({ ok: true });
});
