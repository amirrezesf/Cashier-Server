import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { config, ensureDirectories } from '../config.ts';
import {
  generateLicenseKey,
  generateStoreApiKey,
  getBootstrapCredentialsPath,
  getCentralDb,
  hashApiKey,
  resolveStoreBackupPath,
  resolveStoreDbPath,
} from '../db/central.ts';
import { closeStoreDb, openStoreDb, runWithStoreDb } from '../db/index.ts';
import { seedDatabase } from '../db/seed.ts';
import { seedDemoData } from '../db/seedDemo.ts';
import { hashPassword, verifyPassword } from '../utils/password.ts';
import { generateSessionToken, hashSessionToken, sessionExpiryIso } from '../utils/session.ts';
import { AppError } from '../utils/errors.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import { DEFAULT_FEATURES } from '../../shared/features.ts';
import {
  getLicensePublicKeyPem,
  signEntitlementPayload,
  type SignedEntitlementEnvelope,
  type V1LicenseStatus,
} from './entitlementSigner.ts';
import type {
  AuthUser,
  CentralAuditLog,
  CentralOverviewStats,
  CentralOwner,
  PublicStoreInfo,
  StoreBackupItem,
  StoreBackupSource,
  StoreDeviceInfo,
  StoreHealthMetrics,
  StoreLicenseEvent,
  StoreLicenseStatus,
  StoreSummary,
  UserRole,
} from '../../shared/types.ts';

const REQUIRED_STORE_TABLES = ['products', 'users', 'settings', 'invoices', 'stock_movements', 'accounts'];

export interface StoreDbRow {
  id: number;
  slug: string;
  name: string;
  owner_name: string;
  phone: string;
  address: string;
  notes: string;
  is_active: number;
  license_key: string;
  license_id: string | null;
  license_status: StoreLicenseStatus;
  license_expires_at: string;
  max_users: number;
  max_devices: number;
  api_key_hash: string;
  api_key_prefix: string;
  db_filename: string;
  last_backup_at: string | null;
  last_sync_at: string | null;
  store_uuid: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

function safeCompareHexHashes(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function formatLicenseExpiresAtIso(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const trimmed = isoDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.999Z`;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function toV1LicenseStatus(row: StoreDbRow): V1LicenseStatus {
  if (!row.is_active) return 'SUSPENDED';
  const eff = computeEffectiveLicenseStatus(row.license_status, row.license_expires_at);
  if (eff === 'suspended') return 'SUSPENDED';
  if (eff === 'expired') return 'EXPIRED';
  return 'ACTIVE';
}

function ensureStoreIdentity(row: StoreDbRow): { storeUuid: string; licenseId: string } {
  const db = getCentralDb();
  let storeUuid = row.store_uuid;
  let licenseId = row.license_id;
  if (!storeUuid || !licenseId) {
    storeUuid = storeUuid || crypto.randomUUID();
    licenseId = licenseId || `lic_${row.id}_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('UPDATE stores SET store_uuid = ?, license_id = ? WHERE id = ?').run(storeUuid, licenseId, row.id);
    row.store_uuid = storeUuid;
    row.license_id = licenseId;
  }
  return { storeUuid, licenseId };
}

function buildSignedEntitlement(
  row: StoreDbRow,
  overrideStatus?: V1LicenseStatus
): SignedEntitlementEnvelope {
  const { storeUuid, licenseId } = ensureStoreIdentity(row);
  const status = overrideStatus ?? toV1LicenseStatus(row);
  return signEntitlementPayload({
    store_id: storeUuid,
    license_id: licenseId,
    status,
    expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
    features: ['inventory', 'products', 'treasury', 'reports', 'sync'],
    issued_at: new Date().toISOString(),
    max_devices: Math.max(1, Number(row.max_devices) || config.defaultMaxDevices),
  });
}

function formatStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
}

function addDaysIso(isoDate: string, days: number): string {
  const base = isoDate.slice(0, 10);
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function computeDaysUntilExpiry(licenseExpiresAt: string): number {
  const today = new Date(`${todayIsoDate()}T00:00:00Z`).getTime();
  const exp = new Date(`${licenseExpiresAt.slice(0, 10)}T00:00:00Z`).getTime();
  return Math.ceil((exp - today) / (24 * 60 * 60 * 1000));
}

export function computeEffectiveLicenseStatus(
  storedStatus: StoreLicenseStatus,
  licenseExpiresAt: string
): StoreLicenseStatus {
  if (storedStatus === 'suspended') return 'suspended';
  if (storedStatus === 'expired') return 'expired';
  if (computeDaysUntilExpiry(licenseExpiresAt) < 0) return 'expired';
  return 'active';
}

export function getStoreLoginBlockReason(row: StoreDbRow): string | null {
  if (!row.is_active) {
    return 'دسترسی این فروشگاه موقتاً توسط مدیریت سرور غیرفعال شده است.';
  }
  const effective = computeEffectiveLicenseStatus(row.license_status, row.license_expires_at);
  if (effective === 'suspended') {
    return 'لایسنس این فروشگاه تعلیق شده است. لطفاً با پشتیبانی تماس بگیرید.';
  }
  if (effective === 'expired') {
    return 'اعتبار لایسنس این فروشگاه به پایان رسیده است. لطفاً برای تمدید با پشتیبانی تماس بگیرید.';
  }
  return null;
}

function logCentralAudit(params: {
  actorId?: number | null;
  actorUsername: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  details?: string;
  ipAddress?: string;
}): void {
  const db = getCentralDb();
  db.prepare(
    `INSERT INTO central_audit_logs (actor_id, actor_username, action, entity_type, entity_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.actorId ?? null,
    params.actorUsername,
    params.action,
    params.entityType,
    String(params.entityId ?? ''),
    params.details ?? '',
    params.ipAddress ?? '',
    new Date().toISOString()
  );
}

function readStoreHealthMetrics(row: StoreDbRow): StoreHealthMetrics {
  const fallback: StoreHealthMetrics = {
    productCount: 0,
    warehouseCount: 0,
    userCount: 0,
    pendingChecksCount: 0,
    dbSizeBytes: 0,
  };
  try {
    const dbPath = resolveStoreDbPath(row.db_filename);
    if (!fs.existsSync(dbPath)) return fallback;
    const stat = fs.statSync(dbPath);
    const storeDb = openStoreDb(dbPath);
    const productCount = (storeDb.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
    const warehouseCount = (storeDb.prepare('SELECT COUNT(*) as c FROM warehouses').get() as { c: number }).c;
    const userCount = (storeDb.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const pendingChecksCount = (
      storeDb
        .prepare("SELECT COUNT(*) as c FROM checks WHERE status IN ('received', 'deposited', 'issued')")
        .get() as { c: number }
    ).c;
    return {
      productCount,
      warehouseCount,
      userCount,
      pendingChecksCount,
      dbSizeBytes: stat.size,
    };
  } catch {
    return fallback;
  }
}

function mapStoreSummary(row: StoreDbRow): StoreSummary {
  const central = getCentralDb();
  const backupStats = central
    .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(size_bytes), 0) as totalBytes FROM store_backups WHERE store_id = ?')
    .get(row.id) as { cnt: number; totalBytes: number };
  const deviceStats = central
    .prepare('SELECT COUNT(*) as cnt FROM store_devices WHERE store_id = ? AND is_active = 1')
    .get(row.id) as { cnt: number };
  const effectiveLicenseStatus = computeEffectiveLicenseStatus(row.license_status, row.license_expires_at);
  return {
    id: row.id,
    slug: row.slug,
    storeUuid: row.store_uuid,
    licenseId: row.license_id,
    name: row.name,
    ownerName: row.owner_name,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    isActive: Boolean(row.is_active),
    licenseKey: row.license_key,
    licenseStatus: row.license_status,
    effectiveLicenseStatus,
    licenseExpiresAt: row.license_expires_at,
    daysUntilExpiry: computeDaysUntilExpiry(row.license_expires_at),
    maxUsers: row.max_users,
    maxDevices: Math.max(1, Number(row.max_devices) || config.defaultMaxDevices),
    activeDeviceCount: deviceStats.cnt,
    apiKeyPrefix: row.api_key_prefix,
    backupCount: backupStats.cnt,
    backupTotalBytes: backupStats.totalBytes,
    lastBackupAt: row.last_backup_at,
    lastSyncAt: row.last_sync_at,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    metrics: readStoreHealthMetrics(row),
  };
}

function validateStoreSlug(raw: string): string {
  const slug = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/.test(slug) && !/^[a-z0-9]{2,3}$/.test(slug)) {
    throw new AppError(
      'شناسه لینک فروشگاه (slug) باید فقط شامل حروف کوچک انگلیسی، عدد و خط تیره باشد (۲ تا ۴۲ کاراکتر).',
      400
    );
  }
  const reserved = new Set(['admin', 'owner', 'login', 'api', 'setup', 'static', 'assets', 'sync', 'backups', 'health']);
  if (reserved.has(slug)) {
    throw new AppError('این شناسه رزرو شده است. شناسه دیگری انتخاب کنید.', 400);
  }
  return slug;
}

function validateSqliteBuffer(buffer: Buffer): void {
  if (!buffer || buffer.length < 100) {
    throw new AppError('فایل انتخاب‌شده یک دیتابیس SQLite معتبر نیست.', 400);
  }
  ensureDirectories();
  const tempPath = path.resolve(config.storeBackupsDir, `.tmp-validate-${crypto.randomUUID()}.db`);
  fs.writeFileSync(tempPath, buffer);
  let testDb: DatabaseSync | null = null;
  try {
    testDb = new DatabaseSync(tempPath, { readOnly: true });
    const check = testDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
    if (check?.integrity_check !== 'ok') {
      throw new AppError('یکپارچگی فایل دیتابیس تأیید نشد.', 400);
    }
    const tableRows = testDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const present = new Set(tableRows.map((t) => t.name));
    for (const required of REQUIRED_STORE_TABLES) {
      if (!present.has(required)) {
        throw new AppError('ساختار دیتابیس انتخاب‌شده با این سامانه همخوانی ندارد.', 400);
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('فایل انتخاب‌شده یک دیتابیس معتبر این سامانه نیست.', 400);
  } finally {
    if (testDb) {
      try {
        testDb.close();
      } catch {
        // Ignore close errors
      }
    }
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export const centralService = {
  // ---------------- OWNER AUTH ----------------
  getOwnerFromSessionToken(rawToken: string | undefined): { owner: CentralOwner; tokenHash: string } | null {
    if (!rawToken) return null;
    const db = getCentralDb();
    const tokenHash = hashSessionToken(rawToken);
    const row = db
      .prepare(
        `SELECT o.id, o.username, o.full_name, o.created_at, o.updated_at, s.expires_at
         FROM owner_sessions s
         JOIN owners o ON o.id = s.owner_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          id: number;
          username: string;
          full_name: string;
          created_at: string;
          updated_at: string;
          expires_at: string;
        }
      | undefined;

    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return {
      owner: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      tokenHash,
    };
  },

  async loginOwner(input: {
    username: string;
    password: string;
    ipAddress: string;
    userAgent: string;
  }): Promise<{ owner: CentralOwner; token: string }> {
    const db = getCentralDb();
    db.prepare('DELETE FROM owner_sessions WHERE expires_at <= ?').run(new Date().toISOString());
    const row = db
      .prepare('SELECT * FROM owners WHERE username = ?')
      .get(input.username.trim()) as
      | {
          id: number;
          username: string;
          full_name: string;
          password_hash: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) {
      throw new AppError('نام کاربری یا رمز عبور مالک سرور اشتباه است.', 401, 'INVALID_CREDENTIALS');
    }
    const ok = await verifyPassword(input.password, row.password_hash);
    if (!ok) {
      throw new AppError('نام کاربری یا رمز عبور مالک سرور اشتباه است.', 401, 'INVALID_CREDENTIALS');
    }
    const token = generateSessionToken();
    db.prepare(
      `INSERT INTO owner_sessions (token_hash, owner_id, expires_at, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      hashSessionToken(token),
      row.id,
      sessionExpiryIso(),
      input.ipAddress,
      input.userAgent,
      new Date().toISOString()
    );
    logCentralAudit({
      actorId: row.id,
      actorUsername: row.username,
      action: 'owner_login',
      entityType: 'owner',
      entityId: row.id,
      ipAddress: input.ipAddress,
    });
    return {
      owner: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      token,
    };
  },

  logoutOwner(tokenHash: string | undefined, owner?: CentralOwner, ipAddress?: string): void {
    if (!tokenHash) return;
    getCentralDb().prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(tokenHash);
    if (owner) {
      logCentralAudit({
        actorId: owner.id,
        actorUsername: owner.username,
        action: 'owner_logout',
        entityType: 'owner',
        entityId: owner.id,
        ipAddress,
      });
    }
  },

  async changeOwnerPassword(
    owner: CentralOwner,
    currentPassword: string,
    newPassword: string,
    ipAddress: string
  ): Promise<void> {
    if (newPassword.length < 6) {
      throw new AppError('رمز عبور جدید باید حداقل ۶ کاراکتر باشد.', 400);
    }
    const db = getCentralDb();
    const row = db.prepare('SELECT password_hash FROM owners WHERE id = ?').get(owner.id) as
      | { password_hash: string }
      | undefined;
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      throw new AppError('رمز عبور فعلی صحیح نیست.', 400);
    }
    const nextHash = await hashPassword(newPassword);
    db.prepare('UPDATE owners SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      nextHash,
      new Date().toISOString(),
      owner.id
    );
    // Clean up bootstrap file once password is changed
    const bootstrapFile = getBootstrapCredentialsPath();
    if (fs.existsSync(bootstrapFile)) {
      try {
        fs.unlinkSync(bootstrapFile);
      } catch {
        // Ignore cleanup errors
      }
    }
    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'owner_password_changed',
      entityType: 'owner',
      entityId: owner.id,
      ipAddress,
    });
  },

  // ---------------- SETTINGS & OVERVIEW ----------------
  getCentralSettings(): { serverTitle: string; backupKeepCount: number } {
    const db = getCentralDb();
    const rows = db.prepare('SELECT key, value FROM central_settings').all() as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      serverTitle: map.get('serverTitle') || 'پنل مدیریت مرکزی فروشگاه‌ها',
      backupKeepCount: Math.max(1, Number(map.get('backupKeepCount')) || config.storeBackupKeepCount),
    };
  },

  updateCentralSettings(
    patch: { serverTitle?: string; backupKeepCount?: number },
    owner: CentralOwner,
    ipAddress: string
  ): { serverTitle: string; backupKeepCount: number } {
    const db = getCentralDb();
    const now = new Date().toISOString();
    if (typeof patch.serverTitle === 'string' && patch.serverTitle.trim()) {
      db.prepare(
        `INSERT INTO central_settings (key, value, updated_at) VALUES ('serverTitle', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(patch.serverTitle.trim(), now);
    }
    if (typeof patch.backupKeepCount === 'number' && Number.isFinite(patch.backupKeepCount)) {
      const clamped = Math.min(200, Math.max(1, Math.floor(patch.backupKeepCount)));
      db.prepare(
        `INSERT INTO central_settings (key, value, updated_at) VALUES ('backupKeepCount', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(String(clamped), now);
    }
    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'update_central_settings',
      entityType: 'settings',
      entityId: 'global',
      details: JSON.stringify(patch),
      ipAddress,
    });
    return this.getCentralSettings();
  },

  getOverviewStats(): CentralOverviewStats {
    const db = getCentralDb();
    const stores = db.prepare('SELECT * FROM stores').all() as unknown as StoreDbRow[];
    let activeStores = 0;
    let expiringSoonStores = 0;
    let expiredOrSuspendedStores = 0;
    let totalStorageBytes = 0;

    for (const s of stores) {
      const eff = computeEffectiveLicenseStatus(s.license_status, s.license_expires_at);
      const days = computeDaysUntilExpiry(s.license_expires_at);
      if (!s.is_active || eff === 'suspended' || eff === 'expired') {
        expiredOrSuspendedStores++;
      } else {
        activeStores++;
        if (days <= 30) expiringSoonStores++;
      }
      try {
        const dbPath = resolveStoreDbPath(s.db_filename);
        if (fs.existsSync(dbPath)) totalStorageBytes += fs.statSync(dbPath).size;
      } catch {
        // Ignore
      }
    }

    const backupAgg = db
      .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(size_bytes), 0) as totalBytes FROM store_backups')
      .get() as { cnt: number; totalBytes: number };
    totalStorageBytes += backupAgg.totalBytes;

    return {
      totalStores: stores.length,
      activeStores,
      expiringSoonStores,
      expiredOrSuspendedStores,
      totalBackups: backupAgg.cnt,
      totalStorageBytes,
      backupKeepCount: this.getCentralSettings().backupKeepCount,
    };
  },

  listAuditLogs(limit = 100): CentralAuditLog[] {
    const rows = getCentralDb()
      .prepare('SELECT * FROM central_audit_logs ORDER BY id DESC LIMIT ?')
      .all(Math.min(500, Math.max(1, limit))) as Array<{
      id: number;
      actor_username: string;
      action: string;
      entity_type: string;
      entity_id: string;
      details_json: string;
      ip_address: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      actorUsername: r.actor_username,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      details: r.details_json,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
    }));
  },

  // ---------------- STORES ----------------
  getStoreRowById(id: number): StoreDbRow | undefined {
    return getCentralDb().prepare('SELECT * FROM stores WHERE id = ?').get(id) as StoreDbRow | undefined;
  },

  getStoreRowBySlug(slug: string): StoreDbRow | undefined {
    return getCentralDb()
      .prepare('SELECT * FROM stores WHERE slug = ?')
      .get(slug.trim().toLowerCase()) as StoreDbRow | undefined;
  },

  getPublicStoreInfo(slug: string): PublicStoreInfo | null {
    const row = this.getStoreRowBySlug(slug);
    if (!row) return null;
    const effectiveLicenseStatus = computeEffectiveLicenseStatus(row.license_status, row.license_expires_at);
    const blockedReason = getStoreLoginBlockReason(row);
    return {
      slug: row.slug,
      name: row.name,
      isActive: Boolean(row.is_active),
      effectiveLicenseStatus,
      licenseExpiresAt: row.license_expires_at,
      canLogin: blockedReason === null,
      blockedReason,
    };
  },

  listStores(search?: string): StoreSummary[] {
    const db = getCentralDb();
    const q = (search || '').trim();
    const rows = q
      ? (db
          .prepare(
            `SELECT * FROM stores
             WHERE name LIKE ? OR slug LIKE ? OR owner_name LIKE ? OR phone LIKE ? OR license_key LIKE ?
             ORDER BY created_at DESC`
          )
          .all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`) as unknown as StoreDbRow[])
      : (db.prepare('SELECT * FROM stores ORDER BY created_at DESC').all() as unknown as StoreDbRow[]);
    return rows.map(mapStoreSummary);
  },

  getStoreById(id: number): StoreSummary {
    const row = this.getStoreRowById(id);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    return mapStoreSummary(row);
  },

  async createStore(
    input: {
      slug: string;
      name: string;
      ownerName?: string;
      phone?: string;
      address?: string;
      notes?: string;
      licenseDays?: number;
      licenseExpiresAt?: string;
      maxUsers?: number;
      maxDevices?: number;
      adminUsername: string;
      adminFullName?: string;
      adminPassword: string;
      seedSampleData?: boolean;
    },
    owner: CentralOwner,
    ipAddress: string
  ): Promise<{ store: StoreSummary; apiKey: string }> {
    const slug = validateStoreSlug(input.slug);
    if (!input.name.trim()) throw new AppError('نام فروشگاه الزامی است.', 400);
    if (!input.adminUsername.trim() || input.adminUsername.trim().length < 3 || input.adminUsername.trim().length > 80) {
      throw new AppError('نام کاربری مدیر فروشگاه باید بین ۳ تا ۸۰ کاراکتر باشد.', 400);
    }
    if (!input.adminPassword || input.adminPassword.length < 8) {
      throw new AppError('رمز عبور مدیر فروشگاه باید حداقل ۸ کاراکتر باشد.', 400);
    }
    if (this.getStoreRowBySlug(slug)) {
      throw new AppError('این شناسه لینک فروشگاه قبلاً ثبت شده است.', 409);
    }

    const db = getCentralDb();
    const now = new Date().toISOString();
    const licenseExpiresAt =
      input.licenseExpiresAt && /^\d{4}-\d{2}-\d{2}$/.test(input.licenseExpiresAt)
        ? input.licenseExpiresAt
        : addDaysIso(todayIsoDate(), Math.max(1, input.licenseDays ?? 365));
    const maxUsers = Math.max(1, Math.min(100, Math.floor(input.maxUsers ?? 5)));
    const maxDevices = Math.max(1, Math.min(50, Math.floor(input.maxDevices ?? config.defaultMaxDevices)));
    const storeUuid = crypto.randomUUID();
    const licenseId = `lic_${crypto.randomBytes(6).toString('hex')}`;
    const licenseKey = generateLicenseKey();
    const apiKey = generateStoreApiKey();
    const dbFilename = `${slug}.db`;
    const dbPath = resolveStoreDbPath(dbFilename);

    if (fs.existsSync(dbPath)) {
      throw new AppError('فایل دیتابیس با این شناسه قبلاً وجود دارد.', 409);
    }

    const adminHash = await hashPassword(input.adminPassword);

    const info = db
      .prepare(
        `INSERT INTO stores (
           slug, name, owner_name, phone, address, notes, is_active,
           store_uuid, license_id, max_devices,
           license_key, license_status, license_expires_at, max_users,
           api_key_hash, api_key_prefix, db_filename, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        slug,
        input.name.trim(),
        (input.ownerName || '').trim(),
        (input.phone || '').trim(),
        (input.address || '').trim(),
        (input.notes || '').trim(),
        storeUuid,
        licenseId,
        maxDevices,
        licenseKey,
        licenseExpiresAt,
        maxUsers,
        apiKey.hash,
        apiKey.prefix,
        dbFilename,
        now,
        now
      );

    const storeId = Number(info.lastInsertRowid);
    db.prepare(
      `INSERT INTO store_license_events (
         store_id, action, previous_expires_at, new_expires_at,
         previous_status, new_status, note, actor_username, created_at
       ) VALUES (?, 'created', NULL, ?, NULL, 'active', 'ایجاد فروشگاه و صدور لایسنس اولیه', ?, ?)`
    ).run(storeId, licenseExpiresAt, owner.username, now);

    // Initialize isolated DB for this store
    const storeDb = openStoreDb(dbPath, input.name.trim());
    const userInsert = storeDb
      .prepare(
        `INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', 1, ?, ?)`
      )
      .run(
        input.adminUsername.trim(),
        (input.adminFullName || input.ownerName || `مدیر ${input.name.trim()}`).trim(),
        adminHash,
        now,
        now
      );
    const adminId = Number(userInsert.lastInsertRowid);

    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('shopName', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(input.name.trim(), now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('phone', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run((input.phone || '').trim(), now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('address', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run((input.address || '').trim(), now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('features', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(DEFAULT_FEATURES), now);

    if (input.seedSampleData) {
      runWithStoreDb(slug, dbPath, () => {
        seedDatabase(storeDb, adminId);
        seedDemoData(
          {
            id: adminId,
            username: input.adminUsername.trim(),
            fullName: (input.adminFullName || input.ownerName || 'مدیر فروشگاه').trim(),
            role: 'admin',
            isActive: true,
            createdAt: now,
          },
          ipAddress
        );
      });
    }

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'create_store',
      entityType: 'store',
      entityId: storeId,
      details: `slug=${slug}, name=${input.name.trim()}`,
      ipAddress,
    });

    return { store: this.getStoreById(storeId), apiKey: apiKey.rawKey };
  },

  updateStore(
    id: number,
    patch: {
      name?: string;
      ownerName?: string;
      phone?: string;
      address?: string;
      notes?: string;
      isActive?: boolean;
      maxUsers?: number;
      maxDevices?: number;
    },
    owner: CentralOwner,
    ipAddress: string
  ): StoreSummary {
    const row = this.getStoreRowById(id);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const now = new Date().toISOString();
    const nextName = patch.name !== undefined ? patch.name.trim() : row.name;
    if (!nextName) throw new AppError('نام فروشگاه نمی‌تواند خالی باشد.', 400);

    getCentralDb()
      .prepare(
        `UPDATE stores
         SET name = ?, owner_name = ?, phone = ?, address = ?, notes = ?,
             is_active = ?, max_users = ?, max_devices = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextName,
        patch.ownerName !== undefined ? patch.ownerName.trim() : row.owner_name,
        patch.phone !== undefined ? patch.phone.trim() : row.phone,
        patch.address !== undefined ? patch.address.trim() : row.address,
        patch.notes !== undefined ? patch.notes.trim() : row.notes,
        patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : row.is_active,
        patch.maxUsers !== undefined ? Math.max(1, Math.min(100, Math.floor(patch.maxUsers))) : row.max_users,
        patch.maxDevices !== undefined
          ? Math.max(1, Math.min(50, Math.floor(patch.maxDevices)))
          : Math.max(1, Number(row.max_devices) || config.defaultMaxDevices),
        now,
        id
      );

    // Keep store DB's shopName synchronized
    try {
      const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename));
      storeDb
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES ('shopName', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(nextName, now);
    } catch {
      // Non-fatal
    }

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'update_store',
      entityType: 'store',
      entityId: id,
      details: JSON.stringify(patch),
      ipAddress,
    });

    return this.getStoreById(id);
  },

  deleteStore(id: number, owner: CentralOwner, ipAddress: string): void {
    const row = this.getStoreRowById(id);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const dbPath = resolveStoreDbPath(row.db_filename);
    closeStoreDb(dbPath);

    getCentralDb().prepare('DELETE FROM stores WHERE id = ?').run(id);

    for (const suffix of ['', '-wal', '-shm']) {
      const p = `${dbPath}${suffix}`;
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // Ignore
        }
      }
    }

    const backupDir = path.resolve(config.storeBackupsDir, row.slug);
    if (backupDir.startsWith(config.storeBackupsDir + path.sep) && fs.existsSync(backupDir)) {
      try {
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch {
        // Ignore
      }
    }

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'delete_store',
      entityType: 'store',
      entityId: id,
      details: `slug=${row.slug}, name=${row.name}`,
      ipAddress,
    });
  },

  // ---------------- LICENSES ----------------
  updateStoreLicense(
    id: number,
    input: {
      action: 'renew_days' | 'set_expiry' | 'suspend' | 'activate' | 'regenerate_key';
      days?: number;
      licenseExpiresAt?: string;
      maxUsers?: number;
      note?: string;
    },
    owner: CentralOwner,
    ipAddress: string
  ): StoreSummary {
    const row = this.getStoreRowById(id);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);

    const db = getCentralDb();
    const now = new Date().toISOString();
    const today = todayIsoDate();

    let nextStatus: StoreLicenseStatus = row.license_status;
    let nextExpiry = row.license_expires_at;
    let nextKey = row.license_key;
    const nextMaxUsers =
      input.maxUsers !== undefined ? Math.max(1, Math.min(100, Math.floor(input.maxUsers))) : row.max_users;

    if (input.action === 'renew_days') {
      const addDays = Math.max(1, Math.min(3650, Math.floor(input.days ?? 30)));
      const base = row.license_expires_at > today ? row.license_expires_at : today;
      nextExpiry = addDaysIso(base, addDays);
      if (nextStatus === 'expired') nextStatus = 'active';
    } else if (input.action === 'set_expiry') {
      if (!input.licenseExpiresAt || !/^\d{4}-\d{2}-\d{2}$/.test(input.licenseExpiresAt)) {
        throw new AppError('تاریخ انقضای لایسنس نامعتبر است.', 400);
      }
      nextExpiry = input.licenseExpiresAt;
      nextStatus = computeDaysUntilExpiry(nextExpiry) >= 0 ? 'active' : 'expired';
    } else if (input.action === 'suspend') {
      nextStatus = 'suspended';
    } else if (input.action === 'activate') {
      nextStatus = computeDaysUntilExpiry(nextExpiry) >= 0 ? 'active' : 'expired';
      if (nextStatus === 'expired') {
        // Reactivating an expired store grants 30 days automatically if no explicit date passed
        nextExpiry =
          input.licenseExpiresAt && /^\d{4}-\d{2}-\d{2}$/.test(input.licenseExpiresAt)
            ? input.licenseExpiresAt
            : addDaysIso(today, 30);
        nextStatus = 'active';
      }
    } else if (input.action === 'regenerate_key') {
      nextKey = generateLicenseKey();
    }

    db.prepare(
      `UPDATE stores
       SET license_key = ?, license_status = ?, license_expires_at = ?, max_users = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextKey, nextStatus, nextExpiry, nextMaxUsers, now, id);

    db.prepare(
      `INSERT INTO store_license_events (
         store_id, action, previous_expires_at, new_expires_at,
         previous_status, new_status, note, actor_username, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.action,
      row.license_expires_at,
      nextExpiry,
      row.license_status,
      nextStatus,
      (input.note || '').trim(),
      owner.username,
      now
    );

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: `license_${input.action}`,
      entityType: 'license',
      entityId: id,
      details: `slug=${row.slug}, expiry=${nextExpiry}, status=${nextStatus}`,
      ipAddress,
    });

    return this.getStoreById(id);
  },

  listLicenseEvents(storeId: number): StoreLicenseEvent[] {
    const rows = getCentralDb()
      .prepare('SELECT * FROM store_license_events WHERE store_id = ? ORDER BY id DESC LIMIT 100')
      .all(storeId) as Array<{
      id: number;
      store_id: number;
      action: string;
      previous_expires_at: string | null;
      new_expires_at: string | null;
      previous_status: StoreLicenseStatus | null;
      new_status: StoreLicenseStatus | null;
      note: string;
      actor_username: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      action: r.action,
      previousExpiresAt: r.previous_expires_at,
      newExpiresAt: r.new_expires_at,
      previousStatus: r.previous_status,
      newStatus: r.new_status,
      note: r.note,
      actorUsername: r.actor_username,
      createdAt: r.created_at,
    }));
  },

  rotateStoreApiKey(storeId: number, owner: CentralOwner, ipAddress: string): { apiKey: string; prefix: string } {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const key = generateStoreApiKey();
    getCentralDb()
      .prepare('UPDATE stores SET api_key_hash = ?, api_key_prefix = ?, updated_at = ? WHERE id = ?')
      .run(key.hash, key.prefix, new Date().toISOString(), storeId);
    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'rotate_api_key',
      entityType: 'store',
      entityId: storeId,
      details: `slug=${row.slug}`,
      ipAddress,
    });
    return { apiKey: key.rawKey, prefix: key.prefix };
  },

  verifyStoreApiKey(slug: string, rawApiKey: string): StoreDbRow | null {
    const row = this.getStoreRowBySlug(slug);
    if (!row || !rawApiKey) return null;
    const providedHash = hashApiKey(rawApiKey.trim());
    const a = Buffer.from(providedHash, 'hex');
    const b = Buffer.from(row.api_key_hash, 'hex');
    if (a.length !== b.length) return null;
    return crypto.timingSafeEqual(a, b) ? row : null;
  },

  // ---------------- STORE USERS (managed by Owner) ----------------
  listStoreUsers(storeId: number): AuthUser[] {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename));
    const users = storeDb
      .prepare('SELECT id, username, full_name, role, is_active, created_at FROM users ORDER BY id ASC')
      .all() as Array<{
      id: number;
      username: string;
      full_name: string;
      role: UserRole;
      is_active: number;
      created_at: string;
    }>;
    return users.map((u) => ({
      id: u.id,
      username: u.username,
      fullName: u.full_name,
      role: u.role,
      isActive: Boolean(u.is_active),
      createdAt: u.created_at,
    }));
  },

  async createStoreUser(
    storeId: number,
    input: { username: string; fullName: string; password: string; role: UserRole },
    owner: CentralOwner,
    ipAddress: string
  ): Promise<AuthUser> {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename));
    const activeCount = (storeDb.prepare('SELECT COUNT(*) as c FROM users WHERE is_active = 1').get() as { c: number }).c;
    if (activeCount >= row.max_users) {
      throw new AppError(`سقف تعداد کاربران فعال این فروشگاه (${row.max_users} نفر) پر شده است.`, 400);
    }
    const existing = storeDb.prepare('SELECT id FROM users WHERE username = ?').get(input.username.trim());
    if (existing) throw new AppError('این نام کاربری در این فروشگاه قبلاً ثبت شده است.', 409);

    const passwordHash = await hashPassword(input.password);
    const now = new Date().toISOString();
    const res = storeDb
      .prepare(
        `INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(input.username.trim(), input.fullName.trim(), passwordHash, input.role, now, now);
    const createdId = Number(res.lastInsertRowid);

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'create_store_user',
      entityType: 'store',
      entityId: storeId,
      details: `username=${input.username.trim()}, role=${input.role}`,
      ipAddress,
    });

    return {
      id: createdId,
      username: input.username.trim(),
      fullName: input.fullName.trim(),
      role: input.role,
      isActive: true,
      createdAt: now,
    };
  },

  async resetStoreUserPassword(
    storeId: number,
    userId: number,
    newPassword: string,
    owner: CentralOwner,
    ipAddress: string
  ): Promise<void> {
    if (!newPassword || newPassword.length < 8) {
      throw new AppError('رمز عبور جدید باید حداقل ۸ کاراکتر باشد.', 400);
    }
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename));
    const user = storeDb.prepare('SELECT id, username FROM users WHERE id = ?').get(userId) as
      | { id: number; username: string }
      | undefined;
    if (!user) throw new AppError('کاربر مورد نظر یافت نشد.', 404);

    const passwordHash = await hashPassword(newPassword);
    storeDb.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
    storeDb.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'reset_store_user_password',
      entityType: 'store',
      entityId: storeId,
      details: `user=${user.username}`,
      ipAddress,
    });
  },

  toggleStoreUserActive(
    storeId: number,
    userId: number,
    isActive: boolean,
    owner: CentralOwner,
    ipAddress: string
  ): void {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename));
    storeDb.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, userId);
    if (!isActive) {
      storeDb.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: isActive ? 'activate_store_user' : 'deactivate_store_user',
      entityType: 'store',
      entityId: storeId,
      details: `userId=${userId}`,
      ipAddress,
    });
  },

  // ---------------- STORE BACKUPS ----------------
  listBackups(storeId?: number): StoreBackupItem[] {
    const db = getCentralDb();
    const sql = storeId
      ? `SELECT b.*, s.slug as store_slug, s.name as store_name
         FROM store_backups b
         JOIN stores s ON s.id = b.store_id
         WHERE b.store_id = ?
         ORDER BY b.created_at DESC`
      : `SELECT b.*, s.slug as store_slug, s.name as store_name
         FROM store_backups b
         JOIN stores s ON s.id = b.store_id
         ORDER BY b.created_at DESC`;
    const rows = (storeId ? db.prepare(sql).all(storeId) : db.prepare(sql).all()) as Array<{
      id: number;
      store_id: number;
      store_slug: string;
      store_name: string;
      filename: string;
      size_bytes: number;
      source: StoreBackupSource;
      note: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      storeSlug: r.store_slug,
      storeName: r.store_name,
      filename: r.filename,
      sizeBytes: r.size_bytes,
      source: r.source,
      note: r.note,
      createdAt: r.created_at,
    }));
  },

  async createStoreBackup(
    storeId: number,
    source: StoreBackupSource = 'manual',
    note = '',
    actorUsername = 'system',
    ipAddress = ''
  ): Promise<StoreBackupItem> {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    ensureDirectories();

    const storeDbPath = resolveStoreDbPath(row.db_filename);
    const storeDb = openStoreDb(storeDbPath);
    const storeBackupDir = path.resolve(config.storeBackupsDir, row.slug);
    fs.mkdirSync(storeBackupDir, { recursive: true });

    const filename = `${row.slug}-${source}-${formatStamp()}-${crypto.randomBytes(2).toString('hex')}.db`;
    const destPath = resolveStoreBackupPath(row.slug, filename);
    const tmpDest = path.resolve(storeBackupDir, `.tmp-${crypto.randomUUID()}.db`);

    try {
      await sqliteBackup(storeDb, tmpDest);
      fs.renameSync(tmpDest, destPath);
    } catch (err) {
      if (fs.existsSync(tmpDest)) {
        try {
          fs.unlinkSync(tmpDest);
        } catch {
          // Ignore
        }
      }
      throw err;
    }

    const stat = fs.statSync(destPath);
    const now = new Date().toISOString();
    const central = getCentralDb();
    const res = central
      .prepare(
        `INSERT INTO store_backups (store_id, filename, size_bytes, source, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(storeId, filename, stat.size, source, note.trim(), now);
    central
      .prepare('UPDATE stores SET last_backup_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, storeId);

    this.pruneStoreBackups(storeId);

    logCentralAudit({
      actorUsername,
      action: 'create_store_backup',
      entityType: 'backup',
      entityId: Number(res.lastInsertRowid),
      details: `slug=${row.slug}, source=${source}, size=${stat.size}`,
      ipAddress,
    });

    return {
      id: Number(res.lastInsertRowid),
      storeId,
      storeSlug: row.slug,
      storeName: row.name,
      filename,
      sizeBytes: stat.size,
      source,
      note: note.trim(),
      createdAt: now,
    };
  },

  async uploadStoreBackup(
    storeId: number,
    buffer: Buffer,
    source: StoreBackupSource,
    note: string,
    restoreImmediately: boolean,
    actorUsername: string,
    ipAddress: string
  ): Promise<StoreBackupItem> {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    validateSqliteBuffer(buffer);

    const storeBackupDir = path.resolve(config.storeBackupsDir, row.slug);
    fs.mkdirSync(storeBackupDir, { recursive: true });
    const filename = `${row.slug}-${source}-${formatStamp()}-${crypto.randomBytes(2).toString('hex')}.db`;
    const destPath = resolveStoreBackupPath(row.slug, filename);
    fs.writeFileSync(destPath, buffer);

    const now = new Date().toISOString();
    const central = getCentralDb();
    const res = central
      .prepare(
        `INSERT INTO store_backups (store_id, filename, size_bytes, source, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(storeId, filename, buffer.length, source, note.trim(), now);
    const backupId = Number(res.lastInsertRowid);

    const updateCol = source === 'sync' ? 'last_backup_at = ?, last_sync_at = ?' : 'last_backup_at = ?';
    if (source === 'sync') {
      central.prepare(`UPDATE stores SET ${updateCol}, updated_at = ? WHERE id = ?`).run(now, now, now, storeId);
    } else {
      central.prepare(`UPDATE stores SET ${updateCol}, updated_at = ? WHERE id = ?`).run(now, now, storeId);
    }

    if (restoreImmediately) {
      await this.restoreStoreFromBackupId(storeId, backupId, actorUsername, ipAddress);
    }

    this.pruneStoreBackups(storeId);

    logCentralAudit({
      actorUsername,
      action: 'upload_store_backup',
      entityType: 'backup',
      entityId: backupId,
      details: `slug=${row.slug}, source=${source}, restored=${restoreImmediately}`,
      ipAddress,
    });

    return {
      id: backupId,
      storeId,
      storeSlug: row.slug,
      storeName: row.name,
      filename,
      sizeBytes: buffer.length,
      source,
      note: note.trim(),
      createdAt: now,
    };
  },

  getBackupFilePath(backupId: number): { filePath: string; filename: string } {
    const central = getCentralDb();
    const row = central
      .prepare(
        `SELECT b.filename, s.slug as store_slug
         FROM store_backups b
         JOIN stores s ON s.id = b.store_id
         WHERE b.id = ?`
      )
      .get(backupId) as { filename: string; store_slug: string } | undefined;
    if (!row) throw new AppError('فایل پشتیبان یافت نشد.', 404);
    const filePath = resolveStoreBackupPath(row.store_slug, row.filename);
    if (!fs.existsSync(filePath)) throw new AppError('فایل پشتیبان روی دیسک یافت نشد.', 404);
    return { filePath, filename: row.filename };
  },

  async restoreStoreFromBackupId(
    storeId: number,
    backupId: number,
    actorUsername: string,
    ipAddress: string
  ): Promise<void> {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const { filePath } = this.getBackupFilePath(backupId);
    const buffer = fs.readFileSync(filePath);
    validateSqliteBuffer(buffer);

    // Take safety snapshot before replacing active store DB
    const safety = await this.createStoreBackup(
      storeId,
      'pre-restore',
      'پشتیبان ایمنی خودکار پیش از بازیابی',
      actorUsername,
      ipAddress
    );
    const safetyPath = resolveStoreBackupPath(row.slug, safety.filename);
    const targetDbPath = resolveStoreDbPath(row.db_filename);

    closeStoreDb(targetDbPath);
    try {
      for (const suffix of ['-wal', '-shm']) {
        const aux = `${targetDbPath}${suffix}`;
        if (fs.existsSync(aux)) fs.unlinkSync(aux);
      }
      fs.writeFileSync(targetDbPath, buffer);
      openStoreDb(targetDbPath, row.name);
    } catch (err) {
      try {
        for (const suffix of ['-wal', '-shm']) {
          const aux = `${targetDbPath}${suffix}`;
          if (fs.existsSync(aux)) fs.unlinkSync(aux);
        }
        fs.copyFileSync(safetyPath, targetDbPath);
        openStoreDb(targetDbPath, row.name);
      } catch (rollbackErr) {
        console.error('[Store Restore Rollback Error]', rollbackErr);
      }
      throw err;
    }

    logCentralAudit({
      actorUsername,
      action: 'restore_store_backup',
      entityType: 'store',
      entityId: storeId,
      details: `slug=${row.slug}, backupId=${backupId}`,
      ipAddress,
    });
  },

  deleteBackup(backupId: number, owner: CentralOwner, ipAddress: string): void {
    const central = getCentralDb();
    const row = central
      .prepare(
        `SELECT b.*, s.slug as store_slug
         FROM store_backups b
         JOIN stores s ON s.id = b.store_id
         WHERE b.id = ?`
      )
      .get(backupId) as { id: number; filename: string; store_slug: string } | undefined;
    if (!row) throw new AppError('فایل پشتیبان یافت نشد.', 404);
    try {
      const filePath = resolveStoreBackupPath(row.store_slug, row.filename);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore missing file on disk
    }
    central.prepare('DELETE FROM store_backups WHERE id = ?').run(backupId);
    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'delete_store_backup',
      entityType: 'backup',
      entityId: backupId,
      details: `file=${row.filename}`,
      ipAddress,
    });
  },

  pruneStoreBackups(storeId: number): void {
    const keepCount = this.getCentralSettings().backupKeepCount;
    const central = getCentralDb();
    const rows = central
      .prepare(
        `SELECT b.id, b.filename, s.slug as store_slug
         FROM store_backups b
         JOIN stores s ON s.id = b.store_id
         WHERE b.store_id = ?
         ORDER BY b.created_at DESC`
      )
      .all(storeId) as Array<{ id: number; filename: string; store_slug: string }>;
    const toRemove = rows.slice(keepCount);
    for (const item of toRemove) {
      try {
        const filePath = resolveStoreBackupPath(item.store_slug, item.filename);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // Ignore
      }
      central.prepare('DELETE FROM store_backups WHERE id = ?').run(item.id);
    }
  },

  ensureDailyBackupsSchedule(): NodeJS.Timeout {
    const runSafe = async () => {
      const todayPrefix = new Date().toISOString().slice(0, 10);
      const stores = getCentralDb().prepare('SELECT id, slug FROM stores').all() as Array<{
        id: number;
        slug: string;
      }>;
      for (const s of stores) {
        const existingToday = getCentralDb()
          .prepare(
            `SELECT id FROM store_backups
             WHERE store_id = ? AND source = 'auto' AND created_at LIKE ?`
          )
          .get(s.id, `${todayPrefix}%`);
        if (existingToday) continue;
        try {
          await this.createStoreBackup(s.id, 'auto', 'پشتیبان روزانه خودکار سرور مرکزی', 'system');
        } catch (err) {
          console.error(`[Central Daily Backup Error] store=${s.slug}`, err);
        }
      }
    };
    void runSafe();
    return setInterval(() => void runSafe(), 6 * 60 * 60 * 1000);
  },

  recordStoreLogin(storeId: number): void {
    const now = new Date().toISOString();
    getCentralDb().prepare('UPDATE stores SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, storeId);
  },

  // ---------------- LICENSING / V1 API ----------------
  getLicensePublicKey(): string {
    return getLicensePublicKeyPem();
  },

  findStoreByLicenseKey(licenseKey: string): StoreDbRow | undefined {
    return getCentralDb()
      .prepare('SELECT * FROM stores WHERE license_key = ?')
      .get(licenseKey.trim()) as StoreDbRow | undefined;
  },

  findStoreByUuid(storeUuid: string): StoreDbRow | undefined {
    return getCentralDb()
      .prepare('SELECT * FROM stores WHERE store_uuid = ?')
      .get(storeUuid.trim()) as StoreDbRow | undefined;
  },

  createDeviceTokenHash(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  },

  hashEnrollmentToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  },

  generateEnrollmentToken(): string {
    return `ent_${crypto.randomBytes(24).toString('hex')}`;
  },

  generateDeviceId(): string {
    return `dev_${crypto.randomBytes(16).toString('hex')}`;
  },

  /**
   * Verifies a revocable Bearer device_token for machine-to-machine routes (e.g. backup sync).
   */
  verifyDeviceToken(rawToken: string): { store: StoreDbRow; deviceId: string; machineId: string } | null {
    const token = rawToken.trim();
    if (!token) return null;
    const tokenHash = this.createDeviceTokenHash(token);
    const db = getCentralDb();
    const dev = db
      .prepare(
        `SELECT device_id, store_id, machine_id, device_token_hash, is_active
         FROM store_devices
         WHERE device_token_hash = ?`
      )
      .get(tokenHash) as
      | { device_id: string; store_id: number; machine_id: string; device_token_hash: string; is_active: number }
      | undefined;
    if (!dev || !dev.is_active || !safeCompareHexHashes(dev.device_token_hash, tokenHash)) {
      return null;
    }
    const store = this.getStoreRowById(dev.store_id);
    if (!store) return null;
    return { store, deviceId: dev.device_id, machineId: dev.machine_id };
  },

  listStoreDevices(storeId: number): StoreDeviceInfo[] {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const rows = getCentralDb()
      .prepare(
        `SELECT device_id, store_id, machine_id, device_name, app_version, platform, node_version,
                remote_admin_username, is_active, deactivated_reason, revoked_at, created_at, last_seen_at
         FROM store_devices
         WHERE store_id = ?
         ORDER BY is_active DESC, last_seen_at DESC`
      )
      .all(storeId) as Array<{
      device_id: string;
      store_id: number;
      machine_id: string;
      device_name: string;
      app_version: string;
      platform: string;
      node_version: string;
      remote_admin_username: string | null;
      is_active: number;
      deactivated_reason: string | null;
      revoked_at: string | null;
      created_at: string;
      last_seen_at: string;
    }>;
    return rows.map((d) => ({
      deviceId: d.device_id,
      storeId: d.store_id,
      machineId: d.machine_id,
      deviceName: d.device_name,
      appVersion: d.app_version,
      platform: d.platform,
      nodeVersion: d.node_version,
      remoteAdminUsername: d.remote_admin_username,
      isActive: Boolean(d.is_active),
      deactivatedReason: d.deactivated_reason,
      revokedAt: d.revoked_at,
      createdAt: d.created_at,
      lastSeenAt: d.last_seen_at,
    }));
  },

  revokeStoreDevice(
    storeId: number,
    deviceId: string,
    owner: CentralOwner,
    ipAddress: string,
    reason = 'لغو دسترسی توسط مالک سرور مرکزی'
  ): void {
    const row = this.getStoreRowById(storeId);
    if (!row) throw new AppError('فروشگاه مورد نظر یافت نشد.', 404);
    const db = getCentralDb();
    const existing = db
      .prepare('SELECT device_id FROM store_devices WHERE device_id = ? AND store_id = ?')
      .get(deviceId, storeId) as { device_id: string } | undefined;
    if (!existing) throw new AppError('دستگاه مورد نظر یافت نشد.', 404);

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE store_devices
       SET is_active = 0, deactivated_reason = ?, revoked_at = ?, last_seen_at = ?
       WHERE device_id = ? AND store_id = ?`
    ).run(reason, now, now, deviceId, storeId);

    logCentralAudit({
      actorId: owner.id,
      actorUsername: owner.username,
      action: 'revoke_store_device',
      entityType: 'device',
      entityId: deviceId,
      details: `slug=${row.slug}, reason=${reason}`,
      ipAddress,
    });
  },

  activateLicenseV1(params: {
    licenseKey: string;
    machineId: string;
    appVersion: string;
    platform: string;
    nodeVersion: string;
    deviceName?: string;
    ipAddress: string;
  }): {
    store_id: string;
    store_name?: string;
    store_slug: string;
    panel_path: string;
    license_id: string;
    license_status: V1LicenseStatus;
    license_expires_at: string | null;
    enrollment_token: string;
    entitlement: SignedEntitlementEnvelope;
  } {
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByLicenseKey(params.licenseKey);
    if (!row) {
      throw new AppError('کلید لایسنس نامعتبر است.', 403, 'LICENSE_INVALID');
    }

    const v1Status = toV1LicenseStatus(row);
    if (v1Status === 'SUSPENDED') {
      throw new AppError('لایسنس این فروشگاه تعلیق یا غیرفعال شده است.', 403, 'LICENSE_SUSPENDED');
    }
    if (v1Status === 'EXPIRED') {
      throw new AppError('اعتبار لایسنس این فروشگاه منقضی شده است.', 403, 'LICENSE_EXPIRED');
    }

    const { storeUuid, licenseId } = ensureStoreIdentity(row);

    const enrollmentToken = this.generateEnrollmentToken();
    const tokenHash = this.hashEnrollmentToken(enrollmentToken);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15-minute single-use setup token

    db.prepare(
      `INSERT INTO store_enrollment_tokens (token_hash, store_id, machine_id, device_id, expires_at, created_at)
       VALUES (?, ?, ?, NULL, ?, ?)`
    ).run(tokenHash, row.id, params.machineId, expiresAt, now);

    logCentralAudit({
      actorUsername: 'system',
      action: 'license_activate_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, machine_id=${params.machineId}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: storeUuid,
      store_name: row.name || undefined,
      store_slug: row.slug,
      panel_path: `/login/${row.slug}`,
      license_id: licenseId,
      license_status: v1Status,
      license_expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
      enrollment_token: enrollmentToken,
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  enrollDeviceV1(params: {
    storeUuid: string;
    machineId: string;
    deviceName: string;
    appVersion: string;
    enrollmentToken: string;
    ipAddress: string;
  }): {
    store_id: string;
    machine_id: string;
    device_id: string;
    registration_status: 'DEVICE_ENROLLED';
    entitlement: SignedEntitlementEnvelope;
  } {
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByUuid(params.storeUuid);
    if (!row) {
      throw new AppError('شناسه فروشگاه معتبر نیست.', 404, 'STORE_NOT_FOUND');
    }

    const v1Status = toV1LicenseStatus(row);
    if (v1Status !== 'ACTIVE') {
      throw new AppError('لایسنس این فروشگاه فعال نیست.', 403, `LICENSE_${v1Status}`);
    }

    const tokenHash = this.hashEnrollmentToken(params.enrollmentToken);
    const tokenRow = db
      .prepare('SELECT * FROM store_enrollment_tokens WHERE token_hash = ? AND store_id = ? AND used_at IS NULL')
      .get(tokenHash, row.id) as
      | {
          token_hash: string;
          store_id: number;
          machine_id: string;
          device_id: string | null;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        }
      | undefined;

    if (!tokenRow) {
      throw new AppError('توکن ثبت‌نام دستگاه معتبر نیست یا قبلاً مصرف شده است.', 401, 'INVALID_ENROLLMENT_TOKEN');
    }
    if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      throw new AppError('مهلت استفاده از توکن ثبت‌نام به پایان رسیده است.', 401, 'ENROLLMENT_TOKEN_EXPIRED');
    }
    if (tokenRow.machine_id !== params.machineId) {
      throw new AppError('شناسه دستگاه با توکن ثبت‌نام مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }

    // Idempotent retry before remote-admin step completes
    if (tokenRow.device_id) {
      const existingDev = db
        .prepare('SELECT device_id FROM store_devices WHERE device_id = ? AND store_id = ?')
        .get(tokenRow.device_id, row.id) as { device_id: string } | undefined;
      if (existingDev) {
        db.prepare('UPDATE store_devices SET device_name = ?, app_version = ?, last_seen_at = ? WHERE device_id = ?').run(
          params.deviceName,
          params.appVersion,
          now,
          existingDev.device_id
        );
        return {
          store_id: row.store_uuid!,
          machine_id: params.machineId,
          device_id: existingDev.device_id,
          registration_status: 'DEVICE_ENROLLED',
          entitlement: buildSignedEntitlement(row, v1Status),
        };
      }
    }

    const maxDevices = Math.max(1, Number(row.max_devices) || config.defaultMaxDevices);
    const activeDevices = (
      db
        .prepare('SELECT COUNT(*) as c FROM store_devices WHERE store_id = ? AND is_active = 1')
        .get(row.id) as { c: number }
    ).c;
    if (activeDevices >= maxDevices) {
      throw new AppError(
        `سقف مجاز تعداد دستگاه‌های فعال این فروشگاه (${maxDevices} دستگاه) تکمیل شده است.`,
        403,
        'MAX_DEVICES_REACHED'
      );
    }

    const deviceId = this.generateDeviceId();
    // Placeholder token hash until /v1/accounts/remote-admin finishes and issues the real revocable token
    const pendingHash = this.createDeviceTokenHash(crypto.randomBytes(32).toString('hex'));

    db.prepare(
      `INSERT INTO store_devices (
         device_id, store_id, machine_id, device_name, device_token_hash, app_version,
         is_active, created_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(deviceId, row.id, params.machineId, params.deviceName, pendingHash, params.appVersion, now, now);

    // Bind device_id onto the enrollment token WITHOUT marking used_at yet,
    // because Local sends the same enrollment_token in /v1/accounts/remote-admin next.
    db.prepare('UPDATE store_enrollment_tokens SET device_id = ? WHERE token_hash = ?').run(deviceId, tokenHash);
    db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

    logCentralAudit({
      actorUsername: 'system',
      action: 'device_enroll_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, device_id=${deviceId}, machine_id=${params.machineId}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: row.store_uuid!,
      machine_id: params.machineId,
      device_id: deviceId,
      registration_status: 'DEVICE_ENROLLED',
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  async setupRemoteAdminV1(params: {
    storeUuid: string;
    machineId: string;
    deviceId: string;
    enrollmentToken?: string | null;
    username: string;
    password: string;
    mode?: 'create' | 'associate';
    ipAddress: string;
  }): Promise<{
    store_id: string;
    store_slug: string;
    panel_path: string;
    machine_id: string;
    device_id: string;
    device_token: string;
    remote_admin_username: string;
    license_status: V1LicenseStatus;
    license_expires_at: string | null;
    registration_status: 'REGISTERED';
    entitlement: SignedEntitlementEnvelope;
  }> {
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByUuid(params.storeUuid);
    if (!row) {
      throw new AppError('شناسه فروشگاه معتبر نیست.', 404, 'STORE_NOT_FOUND');
    }

    const v1Status = toV1LicenseStatus(row);
    if (v1Status !== 'ACTIVE') {
      throw new AppError('لایسنس این فروشگاه فعال نیست.', 403, `LICENSE_${v1Status}`);
    }

    if (!params.enrollmentToken) {
      throw new AppError('توکن موقت ثبت‌نام (enrollment_token) الزامی است.', 401, 'ENROLLMENT_TOKEN_REQUIRED');
    }

    const tokenHash = this.hashEnrollmentToken(params.enrollmentToken);
    const tokenRow = db
      .prepare('SELECT * FROM store_enrollment_tokens WHERE token_hash = ? AND store_id = ? AND used_at IS NULL')
      .get(tokenHash, row.id) as
      | {
          token_hash: string;
          store_id: number;
          machine_id: string;
          device_id: string | null;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;

    if (!tokenRow) {
      throw new AppError('توکن ثبت‌نام معتبر نیست یا قبلاً مصرف شده است.', 401, 'INVALID_ENROLLMENT_TOKEN');
    }
    if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      throw new AppError('مهلت استفاده از توکن ثبت‌نام به پایان رسیده است.', 401, 'ENROLLMENT_TOKEN_EXPIRED');
    }
    if (tokenRow.machine_id !== params.machineId) {
      throw new AppError('شناسه نصب با توکن ثبت‌نام مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }
    if (tokenRow.device_id && tokenRow.device_id !== params.deviceId) {
      throw new AppError('شناسه دستگاه با توکن ثبت‌نام مطابقت ندارد.', 403, 'DEVICE_ID_MISMATCH');
    }

    const deviceRecord = db
      .prepare('SELECT device_id, machine_id FROM store_devices WHERE device_id = ? AND store_id = ?')
      .get(params.deviceId, row.id) as { device_id: string; machine_id: string } | undefined;
    if (!deviceRecord) {
      throw new AppError('دستگاه ثبت‌شده یافت نشد. لطفاً مجدداً مرحله ثبت دستگاه را انجام دهید.', 404, 'DEVICE_NOT_FOUND');
    }
    if (deviceRecord.machine_id !== params.machineId) {
      throw new AppError('شناسه نصب با دستگاه ثبت‌شده مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }

    // Create or verify the remote administrator inside this store's isolated database
    const cleanUsername = params.username.trim();
    const mode = params.mode || 'create';
    const storeDb = openStoreDb(resolveStoreDbPath(row.db_filename), row.name);

    if (mode === 'associate') {
      const existingUser = storeDb
        .prepare('SELECT id, username, password_hash, role, is_active FROM users WHERE username = ?')
        .get(cleanUsername) as
        | { id: number; username: string; password_hash: string; role: UserRole; is_active: number }
        | undefined;
      if (!existingUser) {
        throw new AppError('حساب کاربری با این نام کاربری در فروشگاه یافت نشد.', 404, 'USER_NOT_FOUND');
      }
      if (!existingUser.is_active) {
        throw new AppError('این حساب کاربری غیرفعال است.', 403, 'USER_INACTIVE');
      }
      if (existingUser.role !== 'admin') {
        throw new AppError('فقط حساب مدیر (admin) قابل اتصال به عنوان مدیر از راه دور است.', 403, 'NOT_ADMIN');
      }
      const passwordOk = await verifyPassword(params.password, existingUser.password_hash);
      if (!passwordOk) {
        throw new AppError('نام کاربری یا رمز عبور حساب مدیر فروشگاه صحیح نیست.', 401, 'INVALID_CREDENTIALS');
      }
    } else {
      const duplicate = storeDb
        .prepare('SELECT id FROM users WHERE username = ?')
        .get(cleanUsername) as { id: number } | undefined;
      if (duplicate) {
        throw new AppError(
          'این نام کاربری قبلاً در فروشگاه وجود دارد. از گزینه اتصال به حساب موجود استفاده کنید یا نام کاربری دیگری انتخاب نمایید.',
          409,
          'USERNAME_EXISTS'
        );
      }
      const activeCount = (storeDb.prepare('SELECT COUNT(*) as c FROM users WHERE is_active = 1').get() as { c: number }).c;
      if (activeCount >= row.max_users) {
        throw new AppError(`سقف تعداد کاربران فعال این فروشگاه (${row.max_users} نفر) پر شده است.`, 403, 'MAX_USERS_REACHED');
      }
      const passwordHash = await hashPassword(params.password);
      storeDb
        .prepare(
          `INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at)
           VALUES (?, ?, ?, 'admin', 1, ?, ?)`
        )
        .run(cleanUsername, `مدیر راه دور (${cleanUsername})`, passwordHash, now, now);
    }

    const maxDevices = Math.max(1, Number(row.max_devices) || config.defaultMaxDevices);
    const activeDevices = (
      db
        .prepare('SELECT COUNT(*) as c FROM store_devices WHERE store_id = ? AND is_active = 1 AND device_id != ?')
        .get(row.id, deviceRecord.device_id) as { c: number }
    ).c;
    if (activeDevices >= maxDevices) {
      throw new AppError(
        `سقف مجاز تعداد دستگاه‌های فعال این فروشگاه (${maxDevices} دستگاه) تکمیل شده است.`,
        403,
        'MAX_DEVICES_REACHED'
      );
    }

    const deviceToken = `dct_${crypto.randomBytes(24).toString('hex')}`;
    const deviceTokenHash = this.createDeviceTokenHash(deviceToken);

    db.prepare(
      `UPDATE store_devices
       SET device_token_hash = ?, remote_admin_username = ?, is_active = 1,
           deactivated_reason = NULL, revoked_at = NULL, last_seen_at = ?
       WHERE device_id = ? AND store_id = ?`
    ).run(deviceTokenHash, cleanUsername, now, deviceRecord.device_id, row.id);

    // Consume single-use enrollment_token now that registration is complete
    db.prepare('UPDATE store_enrollment_tokens SET used_at = ? WHERE token_hash = ? AND store_id = ?').run(
      now,
      tokenHash,
      row.id
    );
    db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

    logCentralAudit({
      actorUsername: 'system',
      action: 'remote_admin_setup_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, device_id=${deviceRecord.device_id}, username=${cleanUsername}, mode=${mode}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: row.store_uuid!,
      store_slug: row.slug,
      panel_path: `/login/${row.slug}`,
      machine_id: params.machineId,
      device_id: deviceRecord.device_id,
      device_token: deviceToken,
      remote_admin_username: cleanUsername,
      license_status: v1Status,
      license_expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
      registration_status: 'REGISTERED',
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  getDeviceStatusV1(params: {
    deviceToken: string;
    ipAddress: string;
  }): {
    store_id: string;
    store_slug: string;
    panel_path: string;
    license_id: string;
    license_status: V1LicenseStatus;
    license_expires_at: string | null;
    device_authorized: boolean;
    entitlement: SignedEntitlementEnvelope;
  } {
    if (!params.deviceToken) {
      throw new AppError('توکن دستگاه ارسال نشده است.', 401, 'DEVICE_TOKEN_MISSING');
    }
    const db = getCentralDb();
    const tokenHash = this.createDeviceTokenHash(params.deviceToken);
    const dev = db
      .prepare('SELECT device_id, store_id, device_token_hash, is_active FROM store_devices WHERE device_token_hash = ?')
      .get(tokenHash) as
      | { device_id: string; store_id: number; device_token_hash: string; is_active: number }
      | undefined;

    if (!dev || !safeCompareHexHashes(dev.device_token_hash, tokenHash)) {
      throw new AppError('توکن دستگاه معتبر نیست.', 401, 'INVALID_DEVICE_TOKEN');
    }
    const row = this.getStoreRowById(dev.store_id);
    if (!row) {
      throw new AppError('فروشگاه مربوط به این دستگاه یافت نشد.', 404, 'STORE_NOT_FOUND');
    }

    const { storeUuid, licenseId } = ensureStoreIdentity(row);
    const v1Status: V1LicenseStatus = dev.is_active ? toV1LicenseStatus(row) : 'REVOKED';
    const deviceAuthorized = Boolean(dev.is_active) && v1Status === 'ACTIVE';

    if (dev.is_active) {
      db.prepare('UPDATE store_devices SET last_seen_at = ? WHERE device_id = ?').run(
        new Date().toISOString(),
        dev.device_id
      );
    }

    return {
      store_id: storeUuid,
      store_slug: row.slug,
      panel_path: `/login/${row.slug}`,
      license_id: licenseId,
      license_status: v1Status,
      license_expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
      device_authorized: deviceAuthorized,
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  validateLicenseV1(params: {
    storeUuid: string;
    machineId: string;
    appVersion: string;
    deviceToken: string;
    ipAddress: string;
  }): {
    store_id: string;
    store_slug: string;
    panel_path: string;
    license_id: string;
    license_status: V1LicenseStatus;
    license_expires_at: string | null;
    device_authorized: boolean;
    entitlement: SignedEntitlementEnvelope;
  } {
    if (!params.deviceToken) {
      throw new AppError('توکن دستگاه ارسال نشده است.', 401, 'DEVICE_TOKEN_MISSING');
    }
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByUuid(params.storeUuid);
    if (!row) {
      throw new AppError('شناسه فروشگاه معتبر نیست.', 404, 'STORE_NOT_FOUND');
    }

    const deviceTokenHash = this.createDeviceTokenHash(params.deviceToken);
    const deviceRow = db
      .prepare('SELECT device_id, store_id, machine_id, device_token_hash, is_active FROM store_devices WHERE device_token_hash = ? AND store_id = ?')
      .get(deviceTokenHash, row.id) as
      | { device_id: string; store_id: number; machine_id: string; device_token_hash: string; is_active: number }
      | undefined;

    if (!deviceRow || !safeCompareHexHashes(deviceRow.device_token_hash, deviceTokenHash)) {
      throw new AppError('توکن دستگاه معتبر نیست.', 401, 'INVALID_DEVICE_TOKEN');
    }

    if (deviceRow.machine_id !== params.machineId) {
      throw new AppError('شناسه نصب با توکن دستگاه مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }

    const { storeUuid, licenseId } = ensureStoreIdentity(row);
    const v1Status: V1LicenseStatus = deviceRow.is_active ? toV1LicenseStatus(row) : 'REVOKED';
    const deviceAuthorized = Boolean(deviceRow.is_active) && v1Status === 'ACTIVE';

    if (deviceRow.is_active) {
      db.prepare('UPDATE store_devices SET app_version = ?, last_seen_at = ? WHERE device_id = ?').run(
        params.appVersion,
        now,
        deviceRow.device_id
      );
      db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    }

    logCentralAudit({
      actorUsername: 'system',
      action: 'license_validate_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, device_id=${deviceRow.device_id}, status=${v1Status}, authorized=${deviceAuthorized}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: storeUuid,
      store_slug: row.slug,
      panel_path: `/login/${row.slug}`,
      license_id: licenseId,
      license_status: v1Status,
      license_expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
      device_authorized: deviceAuthorized,
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  rotateDeviceTokenV1(params: {
    storeUuid: string;
    machineId: string;
    deviceId: string;
    currentDeviceToken: string;
    ipAddress: string;
  }): {
    store_id: string;
    device_id: string;
    device_token: string;
    expires_at: string | null;
  } {
    if (!params.currentDeviceToken) {
      throw new AppError('توکن دستگاه فعلی ارسال نشده است.', 401, 'DEVICE_TOKEN_MISSING');
    }
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByUuid(params.storeUuid);
    if (!row) {
      throw new AppError('شناسه فروشگاه معتبر نیست.', 404, 'STORE_NOT_FOUND');
    }

    const currentHash = this.createDeviceTokenHash(params.currentDeviceToken);
    const deviceRow = db
      .prepare('SELECT device_id, machine_id, device_token_hash, is_active FROM store_devices WHERE device_id = ? AND store_id = ?')
      .get(params.deviceId, row.id) as
      | { device_id: string; machine_id: string; device_token_hash: string; is_active: number }
      | undefined;

    if (!deviceRow || !deviceRow.is_active || !safeCompareHexHashes(deviceRow.device_token_hash, currentHash)) {
      throw new AppError('توکن دستگاه فعلی نامعتبر یا غیرفعال است.', 401, 'INVALID_DEVICE_TOKEN');
    }
    if (deviceRow.machine_id !== params.machineId) {
      throw new AppError('شناسه نصب با دستگاه مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }

    const newDeviceToken = `dct_${crypto.randomBytes(24).toString('hex')}`;
    const newHash = this.createDeviceTokenHash(newDeviceToken);

    db.prepare(
      `UPDATE store_devices SET device_token_hash = ?, last_seen_at = ? WHERE device_id = ? AND store_id = ?`
    ).run(newHash, now, params.deviceId, row.id);
    db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

    logCentralAudit({
      actorUsername: 'system',
      action: 'device_token_rotate_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, device_id=${params.deviceId}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: row.store_uuid!,
      device_id: params.deviceId,
      device_token: newDeviceToken,
      expires_at: null,
    };
  },

  reactivateDeviceV1(params: {
    licenseKey: string;
    expectedStoreUuid?: string | null;
    machineId: string;
    deviceName: string;
    appVersion: string;
    replaceDeviceId?: string | null;
    ipAddress: string;
  }): {
    store_id: string;
    store_name?: string;
    store_slug: string;
    panel_path: string;
    license_id: string;
    device_id: string;
    device_token: string;
    license_status: V1LicenseStatus;
    license_expires_at: string | null;
    registration_status: 'REGISTERED';
    entitlement: SignedEntitlementEnvelope;
  } {
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByLicenseKey(params.licenseKey);
    if (!row) {
      throw new AppError('کلید لایسنس نامعتبر است.', 403, 'LICENSE_INVALID');
    }

    const { storeUuid, licenseId } = ensureStoreIdentity(row);

    if (params.expectedStoreUuid && storeUuid !== params.expectedStoreUuid) {
      throw new AppError('کلید لایسنس متعلق به فروشگاه دیگری است.', 409, 'STORE_ID_MISMATCH');
    }

    const v1Status = toV1LicenseStatus(row);
    if (v1Status !== 'ACTIVE') {
      throw new AppError('لایسنس فعال نیست و امکان بازیابی دستگاه وجود ندارد.', 403, `LICENSE_${v1Status}`);
    }

    // Deactivate replaced device first so slot count reflects replacement and PK never collides
    if (params.replaceDeviceId) {
      db.prepare(
        `UPDATE store_devices
         SET is_active = 0, deactivated_reason = 'جایگزینی با دستگاه جدید', revoked_at = ?, last_seen_at = ?
         WHERE device_id = ? AND store_id = ?`
      ).run(now, now, params.replaceDeviceId, row.id);
    }

    const maxDevices = Math.max(1, Number(row.max_devices) || config.defaultMaxDevices);
    const activeDevices = (
      db
        .prepare('SELECT COUNT(*) as c FROM store_devices WHERE store_id = ? AND is_active = 1')
        .get(row.id) as { c: number }
    ).c;
    if (activeDevices >= maxDevices) {
      throw new AppError(
        `سقف مجاز تعداد دستگاه‌های فعال این فروشگاه (${maxDevices} دستگاه) تکمیل شده است.`,
        403,
        'MAX_DEVICES_REACHED'
      );
    }

    const deviceToken = `dct_${crypto.randomBytes(24).toString('hex')}`;
    const deviceTokenHash = this.createDeviceTokenHash(deviceToken);
    const newDeviceId = this.generateDeviceId();

    db.prepare(
      `INSERT INTO store_devices (
         device_id, store_id, machine_id, device_name, device_token_hash, app_version,
         is_active, created_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(newDeviceId, row.id, params.machineId, params.deviceName, deviceTokenHash, params.appVersion, now, now);

    db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

    logCentralAudit({
      actorUsername: 'system',
      action: 'device_reactivate_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, new_device_id=${newDeviceId}, replaced=${params.replaceDeviceId || ''}`,
      ipAddress: params.ipAddress,
    });

    return {
      store_id: storeUuid,
      store_name: row.name || undefined,
      store_slug: row.slug,
      panel_path: `/login/${row.slug}`,
      license_id: licenseId,
      device_id: newDeviceId,
      device_token: deviceToken,
      license_status: v1Status,
      license_expires_at: formatLicenseExpiresAtIso(row.license_expires_at),
      registration_status: 'REGISTERED',
      entitlement: buildSignedEntitlement(row, v1Status),
    };
  },

  deactivateDeviceV1(params: {
    storeUuid: string;
    machineId: string;
    deviceId: string;
    deviceToken: string;
    reason: string;
    ipAddress: string;
  }): { ok: boolean; status: string } {
    if (!params.deviceToken) {
      throw new AppError('توکن دستگاه ارسال نشده است.', 401, 'DEVICE_TOKEN_MISSING');
    }
    const db = getCentralDb();
    const now = new Date().toISOString();
    const row = this.findStoreByUuid(params.storeUuid);
    if (!row) {
      throw new AppError('شناسه فروشگاه معتبر نیست.', 404, 'STORE_NOT_FOUND');
    }

    const deviceTokenHash = this.createDeviceTokenHash(params.deviceToken);
    const deviceRow = db
      .prepare('SELECT device_id, machine_id, device_token_hash, is_active FROM store_devices WHERE device_id = ? AND store_id = ?')
      .get(params.deviceId, row.id) as
      | { device_id: string; machine_id: string; device_token_hash: string; is_active: number }
      | undefined;

    if (!deviceRow || !deviceRow.is_active || !safeCompareHexHashes(deviceRow.device_token_hash, deviceTokenHash)) {
      throw new AppError('توکن دستگاه معتبر نیست.', 401, 'INVALID_DEVICE_TOKEN');
    }
    if (deviceRow.machine_id !== params.machineId) {
      throw new AppError('شناسه نصب با دستگاه مطابقت ندارد.', 403, 'MACHINE_ID_MISMATCH');
    }

    db.prepare(
      `UPDATE store_devices
       SET is_active = 0, deactivated_reason = ?, revoked_at = ?, last_seen_at = ?
       WHERE device_id = ? AND store_id = ?`
    ).run(params.reason, now, now, params.deviceId, row.id);
    db.prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

    logCentralAudit({
      actorUsername: 'system',
      action: 'device_deactivate_v1',
      entityType: 'store',
      entityId: row.id,
      details: `slug=${row.slug}, device_id=${params.deviceId}, reason=${params.reason}`,
      ipAddress: params.ipAddress,
    });

    return { ok: true, status: 'DEACTIVATED' };
  },
};