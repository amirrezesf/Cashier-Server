import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const rootDir = process.cwd();
const rawDbPath = process.env.DB_PATH || './data/shop.db';
const rawBackupDir = process.env.BACKUP_DIR || './data/backups';
const rawUploadsDir = process.env.UPLOADS_DIR || './data/uploads';
const rawCredentialsDir = process.env.CREDENTIALS_DIR || './data/.credentials';

function readAppVersion(): string {
  try {
    const pkgPath = path.resolve(rootDir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const config = {
  port: Number(process.env.PORT) || 3000,
  appVersion: process.env.APP_VERSION || readAppVersion(),
  dbPath: path.resolve(rootDir, rawDbPath),
  backupDir: path.resolve(rootDir, rawBackupDir),
  uploadsDir: path.resolve(rootDir, rawUploadsDir),
  credentialsDir: path.resolve(rootDir, rawCredentialsDir),
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  isProduction: process.env.NODE_ENV === 'production',
  dailyBackupKeepCount: 14,
  restorePointKeepCount: Number(process.env.RESTORE_POINT_KEEP_COUNT) || 20,
  syncWorkerEnabled: process.env.SYNC_WORKER_DISABLED !== 'true',
  syncWorkerIntervalMs: Number(process.env.SYNC_WORKER_INTERVAL_MS) || 15_000,
  syncStaleProcessingMs: Number(process.env.SYNC_STALE_PROCESSING_MS) || 2 * 60 * 1000,
  sessionTtlDays: 7,
  cookieName: 'shop_session',
  licensing: {
    apiBaseUrl: (process.env.SERVER_URL || process.env.LICENSE_API_BASE_URL || '').trim().replace(/\/+$/, ''),
    publicKeyPem: (process.env.LICENSE_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim(),
    publicKeyPath: (process.env.LICENSE_PUBLIC_KEY_PATH || '').trim()
      ? path.resolve(rootDir, (process.env.LICENSE_PUBLIC_KEY_PATH || '').trim())
      : '',
    offlineGraceDays: Math.max(1, Number(process.env.LICENSE_OFFLINE_GRACE_DAYS) || 7),
    requestTimeoutMs: Math.max(1000, Number(process.env.LICENSE_REQUEST_TIMEOUT_MS) || 12_000),
    requireLicenseInSetup: process.env.REQUIRE_LICENSE_ACTIVATION === 'true',
  },
  sms: {
    provider: process.env.SMS_PROVIDER || 'log',
    apiKey: process.env.SMS_API_KEY || '',
    senderNumber: process.env.SMS_SENDER_NUMBER || '',
    baseUrl: process.env.SMS_BASE_URL || '',
  },
};

export function ensureDirectories(): void {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(config.backupDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.credentialsDir, { recursive: true, mode: 0o700 });
}
