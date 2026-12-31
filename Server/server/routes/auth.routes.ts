import { Router } from 'express';
import { authService } from '../services/auth.service.ts';
import { centralService, getStoreLoginBlockReason } from '../services/central.service.ts';
import { settingsService } from '../services/settings.service.ts';
import { runWithStoreDb } from '../db/index.ts';
import { resolveStoreDbPath } from '../db/central.ts';
import { loginSchema, setupAdminSchema } from '../../shared/schemas.ts';
import { clearSessionCookie, encodeStoreSessionCookie, setSessionCookie } from '../utils/session.ts';
import { extractIp, requireAuth } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const authRouter = Router();

authRouter.get(
  '/status',
  asyncHandler((req, res) => {
    const storeInfo = req.store ? centralService.getPublicStoreInfo(req.store.slug) : null;
    res.json({
      needsSetup: authService.needsSetup(),
      user: req.user || null,
      store: storeInfo,
      settings: settingsService.get(),
    });
  })
);

authRouter.post(
  '/setup',
  asyncHandler(async (req, res) => {
    const parsed = setupAdminSchema.parse(req.body);
    const { user, token } = await authService.setupFirstAdmin({
      username: parsed.username,
      fullName: parsed.fullName,
      password: parsed.password,
      shopName: parsed.shopName,
      seedSampleData: parsed.seedSampleData ?? true,
      features: parsed.features,
      ipAddress: extractIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });
    setSessionCookie(req, res, token);
    res.status(201).json({ user, settings: settingsService.get() });
  })
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.parse(req.body);
    const { user, token } = await authService.login({
      username: parsed.username,
      password: parsed.password,
      ipAddress: extractIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });
    setSessionCookie(req, res, token);
    res.json({ user, settings: settingsService.get() });
  })
);

authRouter.post(
  '/store/:slug/login',
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const store = centralService.getStoreRowBySlug(slug);
    if (!store) {
      throw new AppError('فروشگاهی با این لینک اختصاصی یافت نشد.', 404, 'STORE_NOT_FOUND');
    }
    const blocked = getStoreLoginBlockReason(store);
    if (blocked) {
      throw new AppError(blocked, 403, 'STORE_LICENSE_BLOCKED');
    }

    const parsed = loginSchema.parse(req.body);
    const dbPath = resolveStoreDbPath(store.db_filename);
    const result = await runWithStoreDb(store.slug, dbPath, async () => {
      const { user, token } = await authService.login({
        username: parsed.username,
        password: parsed.password,
        ipAddress: extractIp(req),
        userAgent: String(req.headers['user-agent'] || ''),
      });
      return { user, token, settings: settingsService.get() };
    });

    centralService.recordStoreLogin(store.id);
    setSessionCookie(req, res, encodeStoreSessionCookie(store.slug, result.token));
    res.json({
      user: result.user,
      settings: result.settings,
      store: centralService.getPublicStoreInfo(store.slug),
    });
  })
);

authRouter.post(
  '/logout',
  asyncHandler((req, res) => {
    authService.logout(req.sessionTokenHash, req.user, extractIp(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler((req, res) => {
    res.json({
      user: req.user,
      store: req.store ? centralService.getPublicStoreInfo(req.store.slug) : null,
      settings: settingsService.get(),
    });
  })
);
