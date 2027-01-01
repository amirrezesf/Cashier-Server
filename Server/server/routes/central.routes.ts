import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { centralService } from '../services/central.service.ts';
import { serverEventSyncService } from '../services/eventSync.service.ts';
import { resolveStoreDbPath } from '../db/central.ts';
import { syncPushEventsRequestSchema } from '../../shared/eventSync.ts';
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
  maxDevices: z.number().int().min(1).max(50).optional(),
  adminUsername: z
    .string()
    .trim()
    .min(3, 'نام کاربری مدیر فروشگاه باید حداقل ۳ کاراکتر باشد.')
    .max(80, 'نام کاربری بیش از حد طولانی است.'),
  adminFullName: z.string().trim().max(120).optional(),
  adminPassword: z
    .string()
    .min(8, 'رمز عبور مدیر فروشگاه باید حداقل ۸ کاراکتر باشد.')
    .max(128, 'رمز عبور بیش از حد طولانی است.'),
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
  maxDevices: z.number().int().min(1).max(50).optional(),
});

const licenseActionSchema = z.object({
  action: z.enum(['renew_days', 'set_expiry', 'suspend', 'activate', 'regenerate_key']),
  days: z.number().int().min(1).max(3650).optional(),
  licenseExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maxUsers: z.number().int().min(1).max(100).optional(),
  note: z.string().trim().max(300).optional(),
});

const createStoreUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'نام کاربری باید حداقل ۳ کاراکتر باشد.')
    .max(80, 'نام کاربری بیش از حد طولانی است.'),
  fullName: z.string().trim().min(2, 'نام و نام خانوادگی را وارد کنید.').max(120),
  password: z
    .string()
    .min(8, 'رمز عبور باید حداقل ۸ کاراکتر باشد.')
    .max(128, 'رمز عبور بیش از حد طولانی است.'),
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

function extractBearerToken(req: import('express').Request): string {
  const header = String(req.headers.authorization || '').trim();
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function handleSyncBackupUpload(req: import('express').Request, res: import('express').Response): Promise<void> {
  let store = undefined;
  let actorLabel = 'sync';

  const bearerToken = extractBearerToken(req);
  if (bearerToken) {
    const verified = centralService.verifyDeviceToken(bearerToken);
    if (!verified) {
      throw new AppError('توکن دستگاه برای همگام‌سازی نامعتبر یا غیرفعال است.', 401, 'INVALID_DEVICE_TOKEN');
    }
    store = verified.store;
    actorLabel = `device:${store.slug}:${verified.deviceId}`;
  } else {
    const slug = String(req.headers['x-store-slug'] || req.body?.slug || '').trim().toLowerCase();
    const apiKey = String(req.headers['x-store-api-key'] || '').trim();
    if (!slug || !apiKey) {
      throw new AppError('هدر Authorization (Bearer device_token) یا هدرهای x-store-slug و x-store-api-key الزامی هستند.', 401, 'SYNC_AUTH_REQUIRED');
    }
    store = centralService.verifyStoreApiKey(slug, apiKey) || undefined;
    if (!store) {
      throw new AppError('کلید همگام‌سازی یا شناسه فروشگاه نامعتبر است.', 403, 'INVALID_SYNC_API_KEY');
    }
    actorLabel = `sync:${store.slug}`;
  }

  if (!req.file) {
    throw new AppError('فایل پشتیبان (.db) ارسال نشده است.', 400, 'BACKUP_FILE_REQUIRED');
  }
  const restoreImmediately = String(req.body?.restore ?? 'false') === 'true';
  const note = String(req.body?.note || 'ارسال خودکار از کامپیوتر فروشگاه').trim();
  const created = await centralService.uploadStoreBackup(
    store.id,
    req.file.buffer,
    'sync',
    note,
    restoreImmediately,
    actorLabel,
    extractIp(req)
  );
  res.status(201).json({ ok: true, backup: created, restored: restoreImmediately });
}

// ---------------- STORE LOCAL PC SYNC BACKUP (Bearer device_token OR API key auth) ----------------
syncBackupRouter.post(
  '/backup',
  dbUpload.single('file'),
  asyncHandler(handleSyncBackupUpload)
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
      licensePublicKey: centralService.getLicensePublicKey(),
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
      devices: centralService.listStoreDevices(id),
      licenseEvents: centralService.listLicenseEvents(id),
      backups: centralService.listBackups(id),
    });
  })
);

centralAdminRouter.get(
  '/stores/:id/devices',
  asyncHandler((req, res) => {
    res.json({ items: centralService.listStoreDevices(Number(req.params.id)) });
  })
);

centralAdminRouter.post(
  '/stores/:id/devices/:deviceId/revoke',
  asyncHandler((req, res) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : 'لغو دسترسی توسط مالک سرور مرکزی';
    centralService.revokeStoreDevice(
      Number(req.params.id),
      String(req.params.deviceId || ''),
      req.owner!,
      extractIp(req),
      reason
    );
    res.json({ ok: true });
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
    const schema = z.object({
      newPassword: z
        .string()
        .min(8, 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد.')
        .max(128, 'رمز عبور بیش از حد طولانی است.'),
    });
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
// Called by Local store app (Local/server/services/registrationClient.ts).
// Responses are flat JSON matching Local/shared/licensing.ts contracts (snake_case, UPPERCASE status).

const uuidV4Schema = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'شناسه فروشگاه (UUIDv4) نامعتبر است.');

const v1ActivateSchema = z.object({
  license_key: z.string().trim().min(1),
  machine_id: z.string().trim().min(1),
  app_version: z.string().trim().min(1),
  platform: z.string().trim().min(1),
  node_version: z.string().trim().min(1),
  device_name: z.string().trim().max(160).optional(),
});

const v1EnrollSchema = z.object({
  store_id: uuidV4Schema,
  machine_id: z.string().trim().min(1),
  device_name: z.string().trim().min(1).max(160),
  app_version: z.string().trim().min(1),
  enrollment_token: z.string().trim().min(1),
});

const v1RemoteAdminSetupSchema = z.object({
  store_id: uuidV4Schema,
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
  enrollment_token: z.string().trim().min(1).nullish(),
  username: z.string().trim().min(3).max(80),
  password: z.string().min(8).max(128),
  mode: z.enum(['create', 'associate']).optional(),
});

const v1ValidateSchema = z.object({
  store_id: uuidV4Schema,
  machine_id: z.string().trim().min(1),
  app_version: z.string().trim().min(1),
});

const v1RotateTokenSchema = z.object({
  store_id: uuidV4Schema,
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
});

const v1ReactivateSchema = z.object({
  license_key: z.string().trim().min(1),
  expected_store_id: uuidV4Schema.nullish(),
  machine_id: z.string().trim().min(1),
  device_name: z.string().trim().min(1).max(160),
  app_version: z.string().trim().min(1),
  replace_device_id: z.string().trim().min(1).nullish(),
});

const v1DeactivateSchema = z.object({
  store_id: uuidV4Schema,
  machine_id: z.string().trim().min(1),
  device_id: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(300),
});

export const v1LicensingRouter = Router();

// 1. POST /v1/licenses/activate — validates license key, returns store_id + enrollment_token + signed entitlement
v1LicensingRouter.post(
  '/licenses/activate',
  asyncHandler((req, res) => {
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
    res.json(result);
  })
);

// 2. POST /v1/devices/enroll — enrolls device using single-use enrollment_token (kept valid for step 3)
v1LicensingRouter.post(
  '/devices/enroll',
  asyncHandler((req, res) => {
    const parsed = v1EnrollSchema.parse(req.body);
    const result = centralService.enrollDeviceV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceName: parsed.device_name,
      appVersion: parsed.app_version,
      enrollmentToken: parsed.enrollment_token,
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 3. POST /v1/accounts/remote-admin — creates/verifies store admin account, consumes enrollment_token, issues device_token
v1LicensingRouter.post(
  '/accounts/remote-admin',
  asyncHandler(async (req, res) => {
    const parsed = v1RemoteAdminSetupSchema.parse(req.body);
    const result = await centralService.setupRemoteAdminV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      enrollmentToken: parsed.enrollment_token ?? null,
      username: parsed.username,
      password: parsed.password,
      mode: parsed.mode,
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 4. GET /v1/devices/status — checks device registration & license entitlement (Bearer device_token)
v1LicensingRouter.get(
  '/devices/status',
  asyncHandler((req, res) => {
    const result = centralService.getDeviceStatusV1({
      deviceToken: extractBearerToken(req),
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 5. POST /v1/licenses/validate — validates license + device token + machine binding (Bearer device_token)
v1LicensingRouter.post(
  '/licenses/validate',
  asyncHandler((req, res) => {
    const parsed = v1ValidateSchema.parse(req.body);
    const result = centralService.validateLicenseV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      appVersion: parsed.app_version,
      deviceToken: extractBearerToken(req),
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 6. POST /v1/devices/token/rotate — rotates revocable device_token (Bearer device_token)
v1LicensingRouter.post(
  '/devices/token/rotate',
  asyncHandler((req, res) => {
    const parsed = v1RotateTokenSchema.parse(req.body);
    const result = centralService.rotateDeviceTokenV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      currentDeviceToken: extractBearerToken(req),
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 7. POST /v1/devices/reactivate — reactivates/replaces a device using license_key + expected_store_id check
v1LicensingRouter.post(
  '/devices/reactivate',
  asyncHandler((req, res) => {
    const parsed = v1ReactivateSchema.parse(req.body);
    const result = centralService.reactivateDeviceV1({
      licenseKey: parsed.license_key,
      expectedStoreUuid: parsed.expected_store_id ?? null,
      machineId: parsed.machine_id,
      deviceName: parsed.device_name,
      appVersion: parsed.app_version,
      replaceDeviceId: parsed.replace_device_id ?? null,
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 8. POST /v1/devices/deactivate — deactivates a device (Bearer device_token)
v1LicensingRouter.post(
  '/devices/deactivate',
  asyncHandler((req, res) => {
    const parsed = v1DeactivateSchema.parse(req.body);
    const result = centralService.deactivateDeviceV1({
      storeUuid: parsed.store_id,
      machineId: parsed.machine_id,
      deviceId: parsed.device_id,
      deviceToken: extractBearerToken(req),
      reason: parsed.reason,
      ipAddress: extractIp(req),
    });
    res.json(result);
  })
);

// 9. POST /v1/sync/backup — alias accepting Bearer device_token (or x-store-slug + x-store-api-key)
v1LicensingRouter.post(
  '/sync/backup',
  dbUpload.single('file'),
  asyncHandler(handleSyncBackupUpload)
);

// 10. POST /v1/sync/events/push — apply conflict-free events from Local PC (Bearer device_token)
v1LicensingRouter.post(
  '/sync/events/push',
  asyncHandler((req, res) => {
    const bearerToken = extractBearerToken(req);
    if (!bearerToken) {
      throw new AppError('هدر Authorization (Bearer device_token) الزامی است.', 401, 'SYNC_AUTH_REQUIRED');
    }
    const verified = centralService.verifyDeviceToken(bearerToken);
    if (!verified) {
      throw new AppError('توکن دستگاه برای همگام‌سازی نامعتبر یا غیرفعال است.', 401, 'INVALID_DEVICE_TOKEN');
    }
    const parsed = syncPushEventsRequestSchema.parse(req.body ?? {});
    const result = serverEventSyncService.pushEventsFromDevice({
      storeId: verified.store.id,
      storeSlug: verified.store.slug,
      storeDbPath: resolveStoreDbPath(verified.store.db_filename),
      deviceId: verified.deviceId,
      events: parsed.events,
    });
    res.json(result);
  })
);

// 11. GET /v1/sync/events/pull — pull online warehouse/catalog events since cursor (Bearer device_token)
v1LicensingRouter.get(
  '/sync/events/pull',
  asyncHandler((req, res) => {
    const bearerToken = extractBearerToken(req);
    if (!bearerToken) {
      throw new AppError('هدر Authorization (Bearer device_token) الزامی است.', 401, 'SYNC_AUTH_REQUIRED');
    }
    const verified = centralService.verifyDeviceToken(bearerToken);
    if (!verified) {
      throw new AppError('توکن دستگاه برای همگام‌سازی نامعتبر یا غیرفعال است.', 401, 'INVALID_DEVICE_TOKEN');
    }
    const sinceSeq = Math.max(0, Number(req.query.sinceSeq) || 0);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const result = serverEventSyncService.pullEventsForDevice({
      storeId: verified.store.id,
      deviceId: verified.deviceId,
      sinceSeq,
      limit,
    });
    res.json(result);
  })
);
