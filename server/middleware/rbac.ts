import type { NextFunction, Request, Response } from 'express';
import { store, type Role } from '../db/store.ts';
import { ApiError } from './errors.ts';

const ROLE_WEIGHT: Record<Role, number> = {
  viewer: 1,
  analyst: 2,
  admin: 3,
  owner: 4,
};

export function requireRole(minRole: Role) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new ApiError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (ROLE_WEIGHT[req.user.role] < ROLE_WEIGHT[minRole]) {
      next(new ApiError(403, 'FORBIDDEN', `Role ${minRole} or higher required`));
      return;
    }
    next();
  };
}

export function requireSiteMembership(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new ApiError(401, 'UNAUTHORIZED', 'Authentication required'));
    return;
  }
  const siteId = (req.params.siteId || req.query.siteId || (req.body as { siteId?: string })?.siteId) as
    | string
    | undefined;
  if (!siteId) {
    next();
    return;
  }
  const site = store.sites.get(siteId);
  if (!site) {
    next(new ApiError(404, 'SITE_NOT_FOUND', 'Site not found'));
    return;
  }
  const member = store.siteMembers.find((m) => m.siteId === siteId && m.userId === req.user!.id);
  if (!member && req.user.role !== 'owner') {
    next(new ApiError(403, 'SITE_ACCESS_DENIED', 'Not a member of this site'));
    return;
  }
  next();
}
