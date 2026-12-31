import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  activateLicenseInputSchema,
  deactivateInputSchema,
  enrollDeviceInputSchema,
  reactivateInputSchema,
  remoteAdminInputSchema,
} from '../../shared/licensing.ts';
import { authService } from '../services/auth.service.ts';
import { registrationService } from '../services/registration.service.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const registrationRouter = Router();

/**
 * Allows access during initial Setup Wizard (when no local admin exists yet).
 * Once initial setup is finished, strictly restricts access to authenticated admins.
 */
function requireSetupOrAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (authService.needsSetup()) {
    next();
    return;
  }
  if (!req.user) {
    next(new AppError('لطفاً ابتدا وارد حساب کاربری شوید.', 401, 'UNAUTHORIZED'));
    return;
  }
  if (req.user.role !== 'admin') {
    next(new AppError('دسترسی به تنظیمات ثبت‌نام و لایسنس فقط برای مدیر مجاز است.', 403, 'FORBIDDEN'));
    return;
  }
  next();
}

// Non-secret registration progress/status (available during Setup Wizard or to admin)
registrationRouter.get(
  '/status',
  requireSetupOrAdmin,
  asyncHandler((_req, res) => {
    res.json(registrationService.getPublicInfo());
  })
);

// Step A + B: Activate license key via central HTTPS API
registrationRouter.post(
  '/activate',
  requireSetupOrAdmin,
  asyncHandler(async (req, res) => {
    const parsed = activateLicenseInputSchema.parse(req.body);
    const info = await registrationService.activateLicense(
      parsed,
      req.user || null,
      extractIp(req)
    );
    res.json(info);
  })
);

// Step C: Enroll local installation using single-use enrollment_token
registrationRouter.post(
  '/enroll',
  requireSetupOrAdmin,
  asyncHandler(async (req, res) => {
    const parsed = enrollDeviceInputSchema.parse(req.body);
    const info = await registrationService.enrollDevice(
      parsed,
      req.user || null,
      extractIp(req)
    );
    res.json(info);
  })
);

// Step D + E: Create or associate remote admin account and complete registration
registrationRouter.post(
  '/remote-account',
  requireSetupOrAdmin,
  asyncHandler(async (req, res) => {
    const parsed = remoteAdminInputSchema.parse(req.body);
    const deviceName =
      typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined;
    const info = await registrationService.setupRemoteAdminAndComplete(
      {
        username: parsed.username,
        password: parsed.password,
        mode: parsed.mode,
        deviceName,
      },
      req.user || null,
      extractIp(req)
    );
    res.json(info);
  })
);

// Reactivation / device replacement (also usable during fresh reinstall setup)
registrationRouter.post(
  '/reactivate',
  requireSetupOrAdmin,
  asyncHandler(async (req, res) => {
    const parsed = reactivateInputSchema.parse(req.body);
    const info = await registrationService.reactivateOrReplaceDevice(
      parsed,
      req.user || null,
      extractIp(req)
    );
    res.json(info);
  })
);

// ============================================================
// ADMIN-ONLY POST-SETUP MANAGEMENT
// ============================================================
registrationRouter.get(
  '/info',
  requireRole('admin'),
  asyncHandler((_req, res) => {
    res.json(registrationService.getPublicInfo());
  })
);

registrationRouter.post(
  '/validate',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await registrationService.validateLicenseOnline(
      req.user!,
      extractIp(req)
    );
    res.json(result);
  })
);

registrationRouter.post(
  '/rotate-token',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const info = await registrationService.rotateDeviceToken(req.user!, extractIp(req));
    res.json(info);
  })
);

registrationRouter.post(
  '/deactivate',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const parsed = deactivateInputSchema.parse(req.body ?? {});
    const info = await registrationService.deactivateDevice(
      parsed.reason,
      req.user!,
      extractIp(req)
    );
    res.json(info);
  })
);
