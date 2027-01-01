import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const rootDir = process.cwd();
const rawDbPath = process.env.DB_PATH || './data/shop.db';
const rawBackupDir = process.env.BACKUP_DIR || './data/backups';
const rawUploadsDir = process.env.UPLOADS_DIR || './data/uploads';
const rawCentralDbPath = process.env.CENTRAL_DB_PATH || './data/central.db';
const rawStoresDir = process.env.STORES_DIR || './data/stores';
const rawStoreBackupsDir = process.env.STORE_BACKUPS_DIR || './data/store-backups';
const rawKeysDir = process.env.KEYS_DIR || './data/.keys';

export const config = {
  port: Number(process.env.PORT) || 3000,
  dbPath: path.resolve(rootDir, rawDbPath),
  backupDir: path.resolve(rootDir, rawBackupDir),
  uploadsDir: path.resolve(rootDir, rawUploadsDir),
  centralDbPath: path.resolve(rootDir, rawCentralDbPath),
  storesDir: path.resolve(rootDir, rawStoresDir),
  storeBackupsDir: path.resolve(rootDir, rawStoreBackupsDir),
  keysDir: path.resolve(rootDir, rawKeysDir),
  ownerUsername: process.env.OWNER_USERNAME || 'owner',
  ownerPassword: process.env.OWNER_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  licensePrivateKeyPem: process.env.LICENSE_PRIVATE_KEY || '',
  licensePublicKeyPem: process.env.LICENSE_PUBLIC_KEY || '',
  defaultMaxDevices: Math.max(1, Number(process.env.DEFAULT_MAX_DEVICES) || 3),
  isProduction: process.env.NODE_ENV === 'production',
  dailyBackupKeepCount: 14,
  storeBackupKeepCount: 20,
  sessionTtlDays: 7,
  cookieName: 'central_store_session',
  ownerCookieName: 'central_owner_session',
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
  fs.mkdirSync(path.dirname(config.centralDbPath), { recursive: true });
  fs.mkdirSync(config.storesDir, { recursive: true });
  fs.mkdirSync(config.storeBackupsDir, { recursive: true });
  fs.mkdirSync(config.keysDir, { recursive: true, mode: 0o700 });
}
