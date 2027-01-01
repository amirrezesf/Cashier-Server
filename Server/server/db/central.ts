import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ensureDirectories } from '../config.ts';
import { hashPasswordSync } from '../utils/password.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import { seedDatabase } from './seed.ts';
import { seedDemoData } from './seedDemo.ts';
import { openStoreDb, runWithStoreDb } from './index.ts';
import { DEFAULT_FEATURES } from '../../shared/features.ts';

let centralDbInstance: DatabaseSync | null = null;

function configureCentralPragmas(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
}

function runCentralMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS owners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS owner_sessions (
      token_hash TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      owner_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      license_key TEXT NOT NULL UNIQUE,
      license_status TEXT NOT NULL DEFAULT 'active' CHECK (license_status IN ('active', 'suspended', 'expired')),
      license_expires_at TEXT NOT NULL,
      max_users INTEGER NOT NULL DEFAULT 5,
      api_key_hash TEXT NOT NULL,
      api_key_prefix TEXT NOT NULL,
      db_filename TEXT NOT NULL UNIQUE,
      last_backup_at TEXT,
      last_sync_at TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'upload', 'sync', 'auto', 'pre-restore')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_license_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      previous_expires_at TEXT,
      new_expires_at TEXT,
      previous_status TEXT,
      new_status TEXT,
      note TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS central_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS central_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_username TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_store_backups_store ON store_backups(store_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_store_license_events_store ON store_license_events(store_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_central_audit_created ON central_audit_logs(created_at DESC);
  `);

  // --- Licensing / device registration schema (v1 API) ---
  const storeCols = db.prepare('PRAGMA table_info(stores)').all() as Array<{ name: string }>;
  const storeColNames = new Set(storeCols.map((c) => c.name));
  if (!storeColNames.has('store_uuid')) {
    // SQLite doesn't support UNIQUE on ALTER TABLE ADD COLUMN, so add column plain,
    // backfill, then enforce uniqueness via a unique index (NULLs are distinct in SQLite).
    db.exec('ALTER TABLE stores ADD COLUMN store_uuid TEXT');
  }
  if (!storeColNames.has('license_id')) {
    db.exec('ALTER TABLE stores ADD COLUMN license_id TEXT');
  }
  if (!storeColNames.has('max_devices')) {
    db.exec(`ALTER TABLE stores ADD COLUMN max_devices INTEGER NOT NULL DEFAULT ${Math.max(1, config.defaultMaxDevices)}`);
  }

  // Backfill store_uuid and license_id for any existing stores missing them
  const storesMissingIds = db
    .prepare('SELECT id, store_uuid, license_id FROM stores WHERE store_uuid IS NULL OR license_id IS NULL')
    .all() as Array<{ id: number; store_uuid: string | null; license_id: string | null }>;
  for (const s of storesMissingIds) {
    const nextUuid = s.store_uuid || crypto.randomUUID();
    const nextLicId = s.license_id || `lic_${s.id}_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('UPDATE stores SET store_uuid = ?, license_id = ? WHERE id = ?').run(nextUuid, nextLicId, s.id);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_store_uuid ON stores(store_uuid);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_license_id ON stores(license_id);

    CREATE TABLE IF NOT EXISTS store_devices (
      device_id TEXT PRIMARY KEY,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      device_token_hash TEXT NOT NULL,
      app_version TEXT NOT NULL DEFAULT '',
      platform TEXT NOT NULL DEFAULT '',
      node_version TEXT NOT NULL DEFAULT '',
      remote_admin_username TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      deactivated_reason TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_store_devices_store ON store_devices(store_id);
    CREATE INDEX IF NOT EXISTS idx_store_devices_token ON store_devices(device_token_hash);

    CREATE TABLE IF NOT EXISTS store_enrollment_tokens (
      token_hash TEXT PRIMARY KEY,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      machine_id TEXT NOT NULL,
      device_id TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_store_enrollment_tokens_store ON store_enrollment_tokens(store_id);
  `);

  // Ensure existing databases get the newly added device & enrollment columns
  const devCols = new Set(
    (db.prepare('PRAGMA table_info(store_devices)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!devCols.has('platform')) db.exec("ALTER TABLE store_devices ADD COLUMN platform TEXT NOT NULL DEFAULT ''");
  if (!devCols.has('node_version')) db.exec("ALTER TABLE store_devices ADD COLUMN node_version TEXT NOT NULL DEFAULT ''");
  if (!devCols.has('remote_admin_username')) db.exec('ALTER TABLE store_devices ADD COLUMN remote_admin_username TEXT');
  if (!devCols.has('deactivated_reason')) db.exec('ALTER TABLE store_devices ADD COLUMN deactivated_reason TEXT');
  if (!devCols.has('revoked_at')) db.exec('ALTER TABLE store_devices ADD COLUMN revoked_at TEXT');

  const enrollCols = new Set(
    (db.prepare('PRAGMA table_info(store_enrollment_tokens)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!enrollCols.has('device_id')) db.exec('ALTER TABLE store_enrollment_tokens ADD COLUMN device_id TEXT');

  // --- Two-way conflict-free event sync log (scoped per store) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS store_sync_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL,
      origin TEXT NOT NULL CHECK (origin IN ('local', 'server')),
      device_id TEXT,
      event_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (store_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_store_sync_events_store_seq
      ON store_sync_events(store_id, seq);
  `);
}

export function generateLicenseKey(): string {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `CASH-${seg()}-${seg()}-${seg()}-${seg()}`;
}

export function generateStoreApiKey(): { rawKey: string; hash: string; prefix: string } {
  const rawKey = `csk_${crypto.randomBytes(24).toString('hex')}`;
  const hash = crypto.createHash('sha256').update(rawKey).digest('hex');
  return { rawKey, hash, prefix: rawKey.slice(0, 12) };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getBootstrapCredentialsPath(): string {
  return path.resolve(path.dirname(config.centralDbPath), '.bootstrap-credentials.txt');
}

function writeBootstrapNote(lines: string[]): void {
  try {
    const file = getBootstrapCredentialsPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.join('\n') + '\n', { mode: 0o600 });
  } catch {
    // Non-fatal in restricted environments
  }
}

function ensureDefaultOwnerAndSettings(db: DatabaseSync): void {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO central_settings (key, value, updated_at) VALUES (?, ?, ?)'
  ).run('backupKeepCount', String(config.storeBackupKeepCount), now);
  db.prepare(
    'INSERT OR IGNORE INTO central_settings (key, value, updated_at) VALUES (?, ?, ?)'
  ).run('serverTitle', 'پنل مدیریت مرکزی فروشگاه‌ها', now);

  const ownerCount = (db.prepare('SELECT COUNT(*) as c FROM owners').get() as { c: number }).c;
  if (ownerCount > 0) return;

  const username = config.ownerUsername || 'owner';
  const envPassword = config.ownerPassword.trim();
  const initialPassword =
    envPassword || `Owner-${crypto.randomBytes(6).toString('base64url')}`;
  const passwordHash = hashPasswordSync(initialPassword);

  db.prepare(
    `INSERT INTO owners (username, full_name, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(username, 'مالک سرور مرکزی', passwordHash, now, now);

  if (!envPassword) {
    console.log(
      `[Central Server] Initial owner account created -> username: ${username} | password: ${initialPassword}`
    );
    writeBootstrapNote([
      `Central Owner Login (/login):`,
      `username=${username}`,
      `password=${initialPassword}`,
      '',
    ]);
  }
}

function seedSampleStoresIfEmpty(db: DatabaseSync): void {
  const storeCount = (db.prepare('SELECT COUNT(*) as c FROM stores').get() as { c: number }).c;
  if (storeCount > 0) return;

  const now = new Date().toISOString();
  const today = todayIsoDate();
  const sampleStores = [
    {
      slug: 'arya',
      name: 'فروشگاه تجهیزات آشپزخانه آریا',
      ownerName: 'امیرحسین رضایی',
      phone: '09123456789',
      address: 'تهران، خیابان شریعتی، پلاک ۲۱۴',
      notes: 'فروشگاه نمونه با داده‌های کامل انبار، کالا، چک و گزارش‌ها',
      licenseExpiresAt: addDaysIso(today, 365),
      licenseStatus: 'active' as const,
      maxUsers: 8,
      adminUsername: 'admin',
      adminFullName: 'مدیر فروشگاه آریا',
      seedDemo: true,
    },
    {
      slug: 'pars',
      name: 'لوازم خانگی پارس (شعبه کرج)',
      ownerName: 'سارا محمدی',
      phone: '09129876543',
      address: 'کرج، گوهردشت، بلوار موذن، پلاک ۵۲',
      notes: 'فروشگاه نمونه در آستانه انقضای لایسنس برای تست هشدار تمدید',
      licenseExpiresAt: addDaysIso(today, 9),
      licenseStatus: 'active' as const,
      maxUsers: 5,
      adminUsername: 'admin',
      adminFullName: 'مدیر شعبه کرج',
      seedDemo: true,
    },
  ];

  const noteLines: string[] = [];

  for (const s of sampleStores) {
    const dbFilename = `${s.slug}.db`;
    const dbPath = path.resolve(config.storesDir, dbFilename);
    const licenseKey = generateLicenseKey();
    const apiKey = generateStoreApiKey();
    const adminPassword = `Store-${crypto.randomBytes(5).toString('base64url')}`;

    const info = db
      .prepare(
        `INSERT INTO stores (
           slug, name, owner_name, phone, address, notes, is_active,
           store_uuid, license_id, max_devices,
           license_key, license_status, license_expires_at, max_users,
           api_key_hash, api_key_prefix, db_filename, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        s.slug,
        s.name,
        s.ownerName,
        s.phone,
        s.address,
        s.notes,
        crypto.randomUUID(),
        `lic_${crypto.randomBytes(6).toString('hex')}`,
        config.defaultMaxDevices,
        licenseKey,
        s.licenseStatus,
        s.licenseExpiresAt,
        s.maxUsers,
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
       ) VALUES (?, 'created', NULL, ?, NULL, ?, 'ایجاد فروشگاه نمونه اولیه', 'system', ?)`
    ).run(storeId, s.licenseExpiresAt, s.licenseStatus, now);

    // Initialize isolated SQLite DB for this store
    const storeDb = openStoreDb(dbPath, s.name);
    const adminHash = hashPasswordSync(adminPassword);
    const userInsert = storeDb
      .prepare(
        `INSERT INTO users (username, full_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', 1, ?, ?)`
      )
      .run(s.adminUsername, s.adminFullName, adminHash, now, now);
    const adminId = Number(userInsert.lastInsertRowid);

    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('shopName', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(s.name, now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('phone', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(s.phone, now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('address', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(s.address, now);
    storeDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('features', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(DEFAULT_FEATURES), now);

    if (s.seedDemo) {
      runWithStoreDb(s.slug, dbPath, () => {
        seedDatabase(storeDb, adminId);
        seedDemoData(
          {
            id: adminId,
            username: s.adminUsername,
            fullName: s.adminFullName,
            role: 'admin',
            isActive: true,
            createdAt: now,
          },
          '127.0.0.1'
        );
      });
    }

    noteLines.push(
      `Store Login (/login/${s.slug}) - ${s.name}:`,
      `username=${s.adminUsername}`,
      `password=${adminPassword}`,
      ''
    );
  }

  if (noteLines.length > 0) {
    try {
      const file = getBootstrapCredentialsPath();
      const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      fs.writeFileSync(file, existing + noteLines.join('\n') + '\n', { mode: 0o600 });
      console.log(`[Central Server] Seeded ${sampleStores.length} sample stores (credentials saved in ${file})`);
    } catch {
      // Non-fatal
    }
  }
}

export function getCentralDb(): DatabaseSync {
  if (centralDbInstance) return centralDbInstance;
  ensureDirectories();
  const db = new DatabaseSync(config.centralDbPath);
  configureCentralPragmas(db);
  runCentralMigrations(db);
  ensureDefaultOwnerAndSettings(db);
  seedSampleStoresIfEmpty(db);
  centralDbInstance = db;
  return db;
}

export function closeCentralDb(): void {
  if (centralDbInstance) {
    try {
      centralDbInstance.close();
    } finally {
      centralDbInstance = null;
    }
  }
}

export function resolveStoreDbPath(dbFilename: string): string {
  const base = path.basename(dbFilename);
  if (!base || base !== dbFilename || !base.endsWith('.db')) {
    throw new Error('Invalid store database filename');
  }
  const resolved = path.resolve(config.storesDir, base);
  if (!resolved.startsWith(config.storesDir + path.sep)) {
    throw new Error('Store database path escapes storesDir');
  }
  return resolved;
}

export function resolveStoreBackupPath(storeSlug: string, filename: string): string {
  const safeSlug = path.basename(storeSlug);
  const safeFile = path.basename(filename);
  if (!safeSlug || safeSlug !== storeSlug || !safeFile || safeFile !== filename || !safeFile.endsWith('.db')) {
    throw new Error('Invalid store backup path');
  }
  const dir = path.resolve(config.storeBackupsDir, safeSlug);
  const resolved = path.resolve(dir, safeFile);
  if (!resolved.startsWith(config.storeBackupsDir + path.sep)) {
    throw new Error('Backup path escapes storeBackupsDir');
  }
  return resolved;
}
