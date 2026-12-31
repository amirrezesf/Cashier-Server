import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { centralService } from '../services/central.service.ts';
import { extractIp, requireOwner } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { clearOwnerSessionCookie, setOwnerSessionCookie } from '../utils/session.ts';
import { AppError } from '../utils/errors.ts';

export const centralAdminRouter = Router();
export const publicStoresRouter = Router();
export const syncBackupRouter = Router();

const dbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024 },
});

const ownerLoginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const createStoreSchema = z.object({
  slug: z.string().trim().min(2).max(42),
  name: z.string().trim().min(2).max(160),
  ownerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
  licenseDays: z.number().int().min(1).max(3650).optional(),
  licenseExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maxUsers: z.number().int().min(1).max(100).optional(),
  adminUsername: z.string().trim().min(3).max(60),
  adminFullName: z.string().trim().max(120).optional(),
  adminPassword: z.string().min(4).max(120),
  seedSampleData: z.boolean().optional(),
});

const updateStoreSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  ownerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
  isActive: z.boolean().optional(),
  maxUsers: z.number().int().min(1).max(100).optional(),
});

const licenseActionSchema = z.object({
  action: z.enum(['renew_days', 'set_expiry', 'suspend', 'activate', 'regenerate_key']),
  days: z.number().int().min(1).max(3650).optional(),
  licenseExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maxUsers: z.number().int().min(1).max(100).optional(),
  note: z.string().trim().max(300).optional(),
});

const createStoreUserSchema = z.object({
  username: z.string().trim().min(3).max(60),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(4).max(120),
  role: z.enum(['admin', 'cashier', 'warehouse', 'accountant']),
});

// ---------------- PUBLIC STORE LOOKUP (for /login/:slug) ----------------
publicStoresRouter.get(
  '/:slug',
  asyncHandler((req, res) => {
    const info = centralService.getPublicStoreInfo(String(req.params.slug || ''));
    if (!info) {
      throw new AppError('فروشگاهی با این شناسه یافت نشد.', 404, 'STORE_NOT_FOUND');
    }
    res.json(info);
  })
);

// ---------------- STORE LOCAL PC SYNC BACKUP (API key auth) ----------------
syncBackupRouter.post(
  '/backup',
  dbUpload.single('file'),
  asyncHandler(async (req, res) => {
    const slug = String(req.headers['x-store-slug'] || req.body?.slug || '').trim().toLowerCase();
    const apiKey = String(req.headers['x-store-api-key'] || '').trim();
    if (!slug || !apiKey) {
      throw new AppError('هدرهای x-store-slug و x-store-api-key الزامی هستند.', 401);
    }
    const store = centralService.verifyStoreApiKey(slug, apiKey);
    if (!store) {
      throw new AppError('کلید همگام‌سازی یا شناسه فروشگاه نامعتبر است.', 403);
    }
    if (!req.file) {
      throw new AppError('فایل پشتیبان (.db) ارسال نشده است.', 400);
    }
    const restoreImmediately = String(req.body?.restore || 'true') === 'true';
    const note = String(req.body?.note || 'ارسال خودکار از کامپیوتر فروشگاه').trim();
    const created = await centralService.uploadStoreBackup(
      store.id,
      req.file.buffer,
      'sync',
      note,
      restoreImmediately,
      `sync:${store.slug}`,
      extractIp(req)
    );
    res.status(201).json({ ok: true, backup: created, restored: restoreImmediately });
  })
);

// ---------------- CENTRAL OWNER AUTH ----------------
centralAdminRouter.get(
  '/auth/status',
  asyncHandler((req, res) => {
    res.json({
      owner: req.owner || null,
      settings: centralService.getCentralSettings(),
    });
  })
);

centralAdminRouter.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const parsed = ownerLoginSchema.parse(req.body);
    const { owner, token } = await centralService.loginOwner({
      username: parsed.username,
      password: parsed.password,
      ipAddress: extractIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });
    setOwnerSessionCookie(req, res, token);
    res.json({ owner, settings: centralService.getCentralSettings() });
  })
);

centralAdminRouter.post(
  '/auth/logout',
  asyncHandler((req, res) => {
    centralService.logoutOwner(req.ownerSessionTokenHash, req.owner, extractIp(req));
    clearOwnerSessionCookie(req, res);
    res.json({ ok: true });
  })
);

// Everything below requires authenticated central owner
centralAdminRouter.use(requireOwner);

centralAdminRouter.get(
  '/overview',
  asyncHandler((_req, res) => {
    res.json({
      stats: centralService.getOverviewStats(),
      stores: centralService.listStores(),
      settings: centralService.getCentralSettings(),
    });
  })
);

centralAdminRouter.get(
  '/audit',
  asyncHandler((req, res) => {
    const limit = Number(req.query.limit) || 100;
    res.json({ items: centralService.listAuditLogs(limit) });
  })
);

centralAdminRouter.patch(
  '/settings',
  asyncHandler((req, res) => {
    const schema = z.object({
      serverTitle: z.string().trim().min(2).max(120).optional(),
      backupKeepCount: z.number().int().min(1).max(200).optional(),
    });
    const parsed = schema.parse(req.body);
    const updated = centralService.updateCentralSettings(parsed, req.owner!, extractIp(req));
    res.json(updated);
  })
);

centralAdminRouter.post(
  '/auth/password',
  asyncHandler(async (req, res) => {
    const schema = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(6).max(120),
    });
    const parsed = schema.parse(req.body);
    await centralService.changeOwnerPassword(
      req.owner!,
      parsed.currentPassword,
      parsed.newPassword,
      extractIp(req)
    );
    res.json({ ok: true });
  })
);

// ---------------- STORES CRUD ----------------
centralAdminRouter.get(
  '/stores',
  asyncHandler((req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ items: centralService.listStores(q) });
  })
);

centralAdminRouter.get(
  '/stores/:id',
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    res.json({
      store: centralService.getStoreById(id),
      users: centralService.listStoreUsers(id),
      licenseEvents: centralService.listLicenseEvents(id),
      backups: centralService.listBackups(id),
    });
  })
);

centralAdminRouter.post(
  '/stores',
  asyncHandler(async (req, res) => {
    const parsed = createStoreSchema.parse(req.body);
    const created = await centralService.createStore(parsed, req.owner!, extractIp(req));
    res.status(201).json(created);
  })
);

centralAdminRouter.patch(
  '/stores/:id',
  asyncHandler((req, res) => {
    const parsed = updateStoreSchema.parse(req.body);
    const updated = centralService.updateStore(Number(req.params.id), parsed, req.owner!, extractIp(req));
    res.json({ store: updated });
  })
);

centralAdminRouter.delete(
  '/stores/:id',
  asyncHandler((req, res) => {
    centralService.deleteStore(Number(req.params.id), req.owner!, extractIp(req));
    res.json({ ok: true });
  })
);

// ---------------- LICENSES ----------------
centralAdminRouter.post(
  '/stores/:id/license',
  asyncHandler((req, res) => {
    const parsed = licenseActionSchema.parse(req.body);
    const updated = centralService.updateStoreLicense(
      Number(req.params.id),
      parsed,
      req.owner!,
      extractIp(req)
    );
    res.json({ store: updated });
  })
);

centralAdminRouter.get(
  '/stores/:id/license/events',
  asyncHandler((req, res) => {
    res.json({ items: centralService.listLicenseEvents(Number(req.params.id)) });
  })
);

centralAdminRouter.post(
  '/stores/:id/api-key/rotate',
  asyncHandler((req, res) => {
    const rotated = centralService.rotateStoreApiKey(Number(req.params.id), req.owner!, extractIp(req));
    res.json(rotated);
  })
);

// ---------------- STORE USERS ----------------
centralAdminRouter.get(
  '/stores/:id/users',
  asyncHandler((req, res) => {
    res.json({ items: centralService.listStoreUsers(Number(req.params.id)) });
  })
);

centralAdminRouter.post(
  '/stores/:id/users',
  asyncHandler(async (req, res) => {
    const parsed = createStoreUserSchema.parse(req.body);
    const user = await centralService.createStoreUser(
      Number(req.params.id),
      parsed,
      req.owner!,
      extractIp(req)
    );
    res.status(201).json({ user });
  })
);

centralAdminRouter.post(
  '/stores/:id/users/:userId/password',
  asyncHandler(async (req, res) => {
    const schema = z.object({ newPassword: z.string().min(4).max(120) });
    const parsed = schema.parse(req.body);
    await centralService.resetStoreUserPassword(
      Number(req.params.id),
      Number(req.params.userId),
      parsed.newPassword,
      req.owner!,
      extractIp(req)
    );
    res.json({ ok: true });
  })
);

centralAdminRouter.patch(
  '/stores/:id/users/:userId',
  asyncHandler((req, res) => {
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.parse(req.body);
    centralService.toggleStoreUserActive(
      Number(req.params.id),
      Number(req.params.userId),
      parsed.isActive,
      req.owner!,
      extractIp(req)
    );
    res.json({ ok: true });
  })
);

// ---------------- BACKUPS ----------------
centralAdminRouter.get(
  '/backups',
  asyncHandler((req, res) => {
    const storeId = req.query.storeId ? Number(req.query.storeId) : undefined;
    res.json({ items: centralService.listBackups(storeId && Number.isFinite(storeId) ? storeId : undefined) });
  })
);

centralAdminRouter.post(
  '/stores/:id/backups',
  asyncHandler(async (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : 'پشتیبان دستی از پنل مرکزی';
    const created = await centralService.createStoreBackup(
      Number(req.params.id),
      'manual',
      note,
      req.owner!.username,
      extractIp(req)
    );
    res.status(201).json({ backup: created });
  })
);

centralAdminRouter.post(
  '/stores/:id/backups/upload',
  dbUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('فایل پشتیبان (.db) را انتخاب کنید.', 400);
    const restoreImmediately = String(req.body?.restore || 'false') === 'true';
    const note = typeof req.body?.note === 'string' ? req.body.note : 'آپلود از پنل مرکزی';
    const created = await centralService.uploadStoreBackup(
      Number(req.params.id),
      req.file.buffer,
      'upload',
      note,
      restoreImmediately,
      req.owner!.username,
      extractIp(req)
    );
    res.status(201).json({ backup: created, restored: restoreImmediately });
  })
);

centralAdminRouter.get(
  '/backups/:backupId/download',
  asyncHandler((req, res) => {
    const { filePath, filename } = centralService.getBackupFilePath(Number(req.params.backupId));
    res.download(filePath, filename);
  })
);

centralAdminRouter.post(
  '/stores/:id/backups/:backupId/restore',
  asyncHandler(async (req, res) => {
    await centralService.restoreStoreFromBackupId(
      Number(req.params.id),
      Number(req.params.backupId),
      req.owner!.username,
      extractIp(req)
    );
    res.json({ ok: true, message: 'بازیابی دیتابیس فروشگاه با موفقیت انجام شد.' });
  })
);

centralAdminRouter.delete(
  '/backups/:backupId',
  asyncHandler((req, res) => {
    centralService.deleteBackup(Number(req.params.backupId), req.owner!, extractIp(req));
    res.json({ ok: true });
  })
);

// ================= V1 LICENSING / DEVICE REGISTRATION API =================
// Called by Local store app (store_devices, store_enrollment_tokens tables)
// These are NOT owner-admin routes — they validate license keys / device tokens directly.
// NOTE: body fields match Local/shared/licensing.ts contracts (snake_case).

const v1ActivateSchema = z.object({
  license_key: z.string().trim().min(1),
  machine_id: z.string().trim().min(1),
  app_version: z.string().trim().min(1),
  platform: z.string().trim().min(1),
  node_version: z.string().trim().min(1),
  device_name: z.string().trim().max(160).optional(),
});

const v1EnrollSchema = z.object({
  store_id: z.string().uuid().min(1),
  machine_id: z.string().trim().min(1),
  device_name: z.string().trim().min(1).max(160),
  app_version: z.string().trim().min(1),
  enrollment_token: z.string().trim().min(1),
});

const v1RemoteAdminSetupSchema = z.object({
  store_id: z.string().uuid().min(1),
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
  device_name: z.string().trim().max(160).optional().default(''),
  enrollment_token: z.string().trim().min(1).optional(),
  username: z.string().trim().min(3).max(60),
  password: z.string().min(4).max(120),
  mode: z.enum(['create', 'associate']).optional(),
});

const v1ValidateSchema = z.object({
  store_id: z.string().uuid().min(1),
  machine_id: z.string().trim().min(1),
  app_version: z.string().trim().min(1),
});

const v1RotateTokenSchema = z.object({
  store_id: z.string().uuid().min(1),
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
});

const v1ReactivateSchema = z.object({
  license_key: z.string().trim().min(1),
  expected_store_id: z.string().uuid().optional(),
  machine_id: z.string().trim().min(1),
  device_name: z.string().trim().min(1).max(160),
  app_version: z.string().trim().min(1),
  replace_device_id: z.string().trim().min(1).optional(),
});

const v1DeactivateSchema = z.object({
  store_id: z.string().uuid().min(1),
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(300),
});

export const v1LicensingRouter = Router();

// 1. POST /licenses/activate — local app activates its license key, gets store_id + enrollment_token
v1LicensingRouter.post(
  '/licenses/activate',
  asyncHandler(async (req, res) => {
    const parsed = v1ActivateSchema.parse(req.body);
    const result = centralService.activateLicenseV1({
      licenseKey: parsed.license_key,
      machineId: parsed.machine_id,
      appVersion: parsed.app_version,
      platform: parsed.platform,
      nodeVersion: parsed.node_version,
      deviceName: parsed.device_name,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        store_name: result.storeName,
        license_id: result.licenseId,
        license_status: result.licenseStatus.toLowerCase() as any,
        license_expires_at: result.licenseExpiresAt,
        enrollment_token: result.enrollmentToken,
      },
    });
  })
);

// 2. POST /devices/enroll — local app enrolls this machine/device using the enrollment token
v1LicensingRouter.post(
  '/devices/enroll',
  asyncHandler(async (req, res) => {
    const parsed = v1EnrollSchema.parse(req.body);
    const result = centralService.enrollDeviceV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceName: parsed.device_name,
      appVersion: parsed.app_version,
      enrollmentToken: parsed.enrollment_token,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        machine_id: result.machineId,
        device_id: result.deviceId,
        device_token: result.deviceToken,
        registration_status: result.registrationStatus,
      },
    });
  })
);

// 3. POST /accounts/remote-admin — local app sets up remote admin credentials for this device
v1LicensingRouter.post(
  '/accounts/remote-admin',
  asyncHandler(async (req, res) => {
    const parsed = v1RemoteAdminSetupSchema.parse(req.body);
    const result = centralService.setupRemoteAdminV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      deviceName: parsed.device_name,
      enrollmentToken: parsed.enrollment_token,
      username: parsed.username,
      password: parsed.password,
      mode: parsed.mode,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        machine_id: result.machineId,
        device_id: result.deviceId,
        device_token: result.deviceToken,
        remote_admin_username: result.remoteAdminUsername,
        license_status: 'active',
        license_expires_at: null,
        registration_status: result.registrationStatus,
      },
    });
  })
);

// 4. POST /v1/licenses/validate — local app validates license + device token (bearer auth)
v1LicensingRouter.post(
  '/licenses/validate',
  asyncHandler(async (req, res) => {
    const bearer = String(req.headers['authorization'] || '');
    let deviceToken = '';
    if (bearer.startsWith('*** ')) {
      deviceToken = bearer.slice(7).trim();
    } else if (bearer.startsWith('Bearer ')) {
      deviceToken = bearer.slice(7).trim();
    }

    const parsed = v1ValidateSchema.parse(req.body);
    const result = centralService.validateLicenseV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      appVersion: parsed.app_version,
      deviceToken,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        license_id: result.licenseId,
        license_status: result.licenseStatus.toLowerCase() as any,
        license_expires_at: result.licenseExpiresAt,
        device_authorized: result.deviceAuthorized,
      },
    });
  })
);

// 4b. GET /v1/devices/status — registration status check (bearer auth)
v1LicensingRouter.get(
  '/devices/status',
  asyncHandler(async (_req, res) => {
    res.json({
      ok: true,
      data: {
        status: 'DEVICE_ENROLLED',
        message: 'Use POST /v1/licenses/validate to validate license + device token.',
      },
    });
  })
);

// 5. POST /v1/devices/token/rotate — rotate the device token for a device (bearer auth)
v1LicensingRouter.post(
  '/devices/token/rotate',
  asyncHandler(async (req, res) => {
    const bearer = String(req.headers['authorization'] || '');
    let deviceToken = '';
    if (bearer.startsWith('*** ')) {
      deviceToken = bearer.slice(7).trim();
    } else if (bearer.startsWith('Bearer ')) {
      deviceToken = bearer.slice(7).trim();
    }

    const parsed = v1RotateTokenSchema.parse(req.body);
    const result = centralService.rotateDeviceTokenV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      currentDeviceToken: deviceToken,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        device_id: result.deviceId,
        device_token: result.deviceToken,
        expires_at: result.expiresAt,
      },
    });
  })
);

// 6. POST /v1/devices/reactivate — reactivate a device with a license key (e.g. after reinstall)
v1LicensingRouter.post(
  '/devices/reactivate',
  asyncHandler(async (req, res) => {
    const parsed = v1ReactivateSchema.parse(req.body);
    const result = centralService.reactivateDeviceV1({
      licenseKey: parsed.license_key,
      expectedStoreUuid: parsed.expected_store_id,
      machineId: parsed.machine_id,
      deviceName: parsed.device_name,
      appVersion: parsed.app_version,
      replaceDeviceId: parsed.replace_device_id,
      ipAddress: extractIp(req),
    });
    res.json({
      ok: true,
      data: {
        store_id: result.storeUuid,
        store_name: result.storeName,
        license_id: result.licenseId,
        device_id: result.deviceId,
        device_token: result.deviceToken,
        license_status: result.licenseStatus.toLowerCase() as any,
        license_expires_at: result.licenseExpiresAt,
        registration_status: result.registrationStatus,
      },
    });
  })
);

// 7. POST /v1/devices/deactivate — deactivate a device (logout / uninstall) (bearer auth)
v1LicensingRouter.post(
  '/devices/deactivate',
  asyncHandler(async (req, res) => {
    const bearer = String(req.headers['authorization'] || '');
    let deviceToken = '';
    if (bearer.startsWith('*** ')) {
      deviceToken = bearer.slice(7).trim();
    } else if (bearer.startsWith('Bearer ')) {
      deviceToken = bearer.slice(7).trim();
    }

    const parsed = v1DeactivateSchema.parse(req.body);
    const result = centralService.deactivateDeviceV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      deviceToken,
      reason: parsed.reason,
      ipAddress: extractIp(req),
    });
    res.json({ ok: true, data: result });
  })
);
