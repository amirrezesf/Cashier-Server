import { Router } from 'express';
import { authService } from '../services/auth.service.ts';
import { settingsService } from '../services/settings.service.ts';
import { loginSchema, setupAdminSchema } from '../../shared/schemas.ts';
import { clearSessionCookie, setSessionCookie } from '../utils/session.ts';
import { extractIp, requireAuth } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { config } from '../config.ts';
import { registrationService } from '../services/registration.service.ts';
import { AppError } from '../utils/errors.ts';

export const authRouter = Router();

authRouter.get(
  '/status',
  asyncHandler((req, res) => {
    res.json({
      needsSetup: authService.needsSetup(),
      user: req.user || null,
      settings: settingsService.get(),
    });
  })
);

authRouter.post(
  '/setup',
  asyncHandler(async (req, res) => {
    if (
      config.licensing.requireLicenseInSetup &&
      registrationService.getPublicInfo().registrationStatus !== 'REGISTERED'
    ) {
      throw new AppError(
        'برای تکمیل راه‌اندازی اولیه، ابتدا باید لایسنس و ثبت‌نام فروشگاه با سرویس مرکزی تکمیل شود.',
        403,
        'REGISTRATION_REQUIRED'
      );
    }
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
    res.json({ user: req.user, settings: settingsService.get() });
  })
);
