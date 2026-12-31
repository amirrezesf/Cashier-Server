import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config.ts';

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', config.sessionSecret).update(token).digest('hex');
}

export function sessionExpiryIso(): string {
  const expires = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);
  return expires.toISOString();
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || proto === 'https';
}

function appendSetCookie(res: Response, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

function buildCookie(req: Request, name: string, value: string, maxAgeSeconds: number): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSeconds = config.sessionTtlDays * 24 * 60 * 60;
  appendSetCookie(res, buildCookie(req, config.cookieName, token, maxAgeSeconds));
}

export function clearSessionCookie(req: Request, res: Response): void {
  appendSetCookie(res, buildCookie(req, config.cookieName, '', 0));
}

export function setOwnerSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSeconds = config.sessionTtlDays * 24 * 60 * 60;
  appendSetCookie(res, buildCookie(req, config.ownerCookieName, token, maxAgeSeconds));
}

export function clearOwnerSessionCookie(req: Request, res: Response): void {
  appendSetCookie(res, buildCookie(req, config.ownerCookieName, '', 0));
}

export function parseStoreSessionCookie(rawCookie: unknown): { storeSlug: string; token: string } | null {
  if (typeof rawCookie !== 'string' || !rawCookie) return null;
  const dotIdx = rawCookie.indexOf('.');
  if (dotIdx <= 0 || dotIdx >= rawCookie.length - 1) return null;
  const storeSlug = rawCookie.slice(0, dotIdx);
  const token = rawCookie.slice(dotIdx + 1);
  if (!/^[a-z0-9-]+$/i.test(storeSlug) || token.length < 16) return null;
  return { storeSlug: storeSlug.toLowerCase(), token };
}

export function encodeStoreSessionCookie(storeSlug: string, token: string): string {
  return `${storeSlug.toLowerCase()}.${token}`;
}
