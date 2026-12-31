import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

interface StoredSecrets {
  deviceToken?: string;
  enrollmentToken?: string;
  updatedAt: string;
}

export interface CredentialStoreAdapter {
  readonly backendName: string;
  getDeviceToken(): string | null;
  setDeviceToken(token: string): void;
  clearDeviceToken(): void;
  getEnrollmentToken(): string | null;
  setEnrollmentToken(token: string): void;
  clearEnrollmentToken(): void;
  clearAll(): void;
}

function getCredentialsDir(): string {
  const dir = process.env.CREDENTIALS_DIR
    ? path.resolve(process.cwd(), process.env.CREDENTIALS_DIR)
    : config.credentialsDir;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function getEncryptionKey(dir: string): Buffer {
  const envKey = (process.env.DEVICE_CREDENTIAL_KEY || '').trim();
  if (envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  const keyFile = path.resolve(dir, '.cred.key');
  if (!keyFile.startsWith(dir + path.sep)) {
    throw new Error('Invalid credentials key path');
  }
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile);
    if (raw.length === 32) return raw;
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, generated, { mode: 0o600 });
  return generated;
}

function getStorePath(dir: string): string {
  const file = path.resolve(dir, 'device.enc');
  if (!file.startsWith(dir + path.sep)) {
    throw new Error('Invalid credentials store path');
  }
  return file;
}

function readSecrets(): StoredSecrets {
  const dir = getCredentialsDir();
  const file = getStorePath(dir);
  if (!fs.existsSync(file)) return { updatedAt: new Date().toISOString() };
  try {
    const raw = fs.readFileSync(file);
    // Format: [12-byte IV][16-byte AuthTag][ciphertext]
    if (raw.length < 29) return { updatedAt: new Date().toISOString() };
    const key = getEncryptionKey(dir);
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as StoredSecrets;
    return parsed && typeof parsed === 'object' ? parsed : { updatedAt: new Date().toISOString() };
  } catch {
    return { updatedAt: new Date().toISOString() };
  }
}

function writeSecrets(secrets: StoredSecrets): void {
  const dir = getCredentialsDir();
  const file = getStorePath(dir);
  const key = getEncryptionKey(dir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(
    JSON.stringify({ ...secrets, updatedAt: new Date().toISOString() }),
    'utf8'
  );
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, tag, encrypted]);
  const tmpFile = path.resolve(dir, `.tmp-${crypto.randomUUID()}.enc`);
  fs.writeFileSync(tmpFile, payload, { mode: 0o600 });
  fs.renameSync(tmpFile, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Best-effort permission tightening
  }
}

/**
 * Backend-boundary encrypted credential store.
 *
 * IMPORTANT:
 * - Browser localStorage/sessionStorage are never used for device credentials.
 * - Tokens are never written to SQLite app_registration, audit_logs, or API responses.
 * - For desktop/Electron packaging, replace or wrap this adapter with OS keychain
 *   backends (Windows Credential Manager / macOS Keychain / Linux Secret Service).
 */
export const encryptedFileCredentialStore: CredentialStoreAdapter = {
  backendName: 'backend-encrypted-file (AES-256-GCM)',

  getDeviceToken() {
    const token = readSecrets().deviceToken;
    return typeof token === 'string' && token.length > 0 ? token : null;
  },

  setDeviceToken(token: string) {
    const current = readSecrets();
    current.deviceToken = token;
    writeSecrets(current);
  },

  clearDeviceToken() {
    const current = readSecrets();
    delete current.deviceToken;
    writeSecrets(current);
  },

  getEnrollmentToken() {
    const token = readSecrets().enrollmentToken;
    return typeof token === 'string' && token.length > 0 ? token : null;
  },

  setEnrollmentToken(token: string) {
    const current = readSecrets();
    current.enrollmentToken = token;
    writeSecrets(current);
  },

  clearEnrollmentToken() {
    const current = readSecrets();
    delete current.enrollmentToken;
    writeSecrets(current);
  },

  clearAll() {
    const dir = getCredentialsDir();
    const file = getStorePath(dir);
    if (fs.existsSync(file)) {
      try {
        fs.unlinkSync(file);
      } catch {
        // Ignore cleanup errors
      }
    }
  },
};

let activeStore: CredentialStoreAdapter = encryptedFileCredentialStore;

export function getCredentialStore(): CredentialStoreAdapter {
  return activeStore;
}

export function setCredentialStoreAdapter(adapter: CredentialStoreAdapter): void {
  activeStore = adapter;
}
