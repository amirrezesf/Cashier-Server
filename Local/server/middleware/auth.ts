import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.ts';
import { getDb } from '../db/index.ts';
import { hashSessionToken } from '../utils/session.ts';
import { AppError } from '../utils/errors.ts';
import { canSeeCostPrice, type AuthUser, type UserRole } from '../../shared/types.ts';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '';
}

export function extractIp(req: Request): string {
  return getClientIp(req);
}

/**
 * Verify CSRF protection on cookie-authenticated mutating requests.
 * Requires either matching Origin host or custom X-Requested-With header.
 */
export function verifyCsrf(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'XMLHttpRequest' || requestedWith === 'fetch') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // Invalid origin URL falls through to error
    }
  }

  next(new AppError('درخواست نامعتبر است (بررسی امنیتی انجام نشد). صفحه را بازخوانی کنید.', 403, 'CSRF_REJECTED'));
}

export function attachOptionalUser(req: Request, _res: Response, next: NextFunction): void {
  const rawToken = req.cookies?.[config.cookieName];
  if (!rawToken || typeof rawToken !== 'string') {
    next();
    return;
  }
  const tokenHash = hashSessionToken(rawToken);
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        id: number;
        username: string;
        full_name: string;
        role: UserRole;
        is_active: number;
        created_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row || !row.is_active || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    next();
    return;
  }

  req.user = {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };
  req.sessionTokenHash = tokenHash;
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new AppError('برای ادامه ابتدا وارد حساب کاربری شوید.', 401, 'UNAUTHORIZED'));
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('برای ادامه ابتدا وارد حساب کاربری شوید.', 401, 'UNAUTHORIZED'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError('شما دسترسی لازم برای انجام این عملیات را ندارید.', 403, 'FORBIDDEN'));
      return;
    }
    next();
  };
}

export function userCanSeeCost(req: Request): boolean {
  return req.user ? canSeeCostPrice(req.user.role) : false;
}
