import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isUuidV4,
  type RegistrationPublicInfo,
  type SignedEntitlementEnvelope,
  type SignedEntitlementPayload,
} from '../shared/licensing.ts';
import type { PaginatedResult, Product } from '../shared/types.ts';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

describe('Local License Activation, Store Registration & Device Identity', () => {
  let tmpDir = '';
  let dbPath = '';
  let credsDir = '';
  let appServer: Server | null = null;
  let appBaseUrl = '';

  let centralServer: http.Server | null = null;
  let centralBaseUrl = '';

  // Ephemeral test Ed25519 keypair (never shipped in production)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  // Official central-issued IDs for the test stub
  const OFFICIAL_STORE_ID = crypto.randomUUID();
  const OTHER_STORE_ID = crypto.randomUUID();
  const LICENSE_ID = 'lic_001_test';
  const VALID_LICENSE_KEY = 'SHOP-VALID-2026-KEY1';
  const INVALID_LICENSE_KEY = 'SHOP-BAD-KEY-0000';
  const OTHER_STORE_KEY = 'SHOP-OTHER-STORE-KEY';
  const REMOTE_PASSWORD = 'RemoteStrongPassword!99';
  const LOCAL_ADMIN_PASSWORD = '4321';

  let nextEnrollmentToken = `enr_${crypto.randomBytes(16).toString('hex')}`;
  let issuedDeviceToken = `dev_${crypto.randomBytes(24).toString('hex')}`;
  let rotatedDeviceToken = `dev_${crypto.randomBytes(24).toString('hex')}`;
  let replacedDeviceToken = `dev_${crypto.randomBytes(24).toString('hex')}`;
  let enrolledDeviceId = 'dev_rec_001';
  let replacedDeviceId = 'dev_rec_002';

  // Stub state & captured requests for assertions
  let centralCalls: Array<{ path: string; method: string; auth?: string; body: Record<string, unknown> }> = [];
  let forceEnrollFail = false;
  let forceTamperedSignature = false;
  let forceRevokedOnValidate = false;
  let forceHttp401OnValidate = false;
  let stubDeviceActive = true;

  let getDbFn: typeof import('../server/db/index.ts')['getDb'];
  let closeDbFn: typeof import('../server/db/index.ts')['closeDb'];
  let registrationServiceRef: typeof import('../server/services/registration.service.ts')['registrationService'];
  let configRef: typeof import('../server/config.ts')['config'];

  let adminCookie = '';
  let cashierCookie = '';

  function signEntitlement(payload: SignedEntitlementPayload, tamper = false): SignedEntitlementEnvelope {
    const canonical = JSON.stringify(canonicalize(payload));
    const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey);
    const sigBase64 = tamper
      ? Buffer.from(sig.map((b, i) => (i === 0 ? b ^ 0xff : b))).toString('base64')
      : sig.toString('base64');
    return {
      payload,
      signature: sigBase64,
      algorithm: 'ed25519',
    };
  }

  function buildEntitlement(storeId = OFFICIAL_STORE_ID, status: SignedEntitlementPayload['status'] = 'ACTIVE') {
    const now = new Date();
    const exp = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    const payload: SignedEntitlementPayload = {
      store_id: storeId,
      license_id: LICENSE_ID,
      status,
      expires_at: exp.toISOString(),
      features: ['inventory', 'sync'],
      issued_at: now.toISOString(),
      max_devices: 3,
    };
    return signEntitlement(payload, forceTamperedSignature);
  }

  async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  }

  function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  async function api<T>(
    urlPath: string,
    opts: { method?: string; body?: unknown; cookie?: string } = {}
  ): Promise<{ status: number; json: T; headers: Headers }> {
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (opts.cookie) headers.Cookie = opts.cookie;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${appBaseUrl}${urlPath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = (text ? JSON.parse(text) : undefined) as T;
    return { status: res.status, json, headers: res.headers };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-licensing-test-'));
    dbPath = path.join(tmpDir, 'test.db');
    credsDir = path.join(tmpDir, 'credentials');

    // Start ephemeral local HTTP stub simulating the external Central Licensing API
    centralServer = http.createServer(async (req, res) => {
      const urlPath = req.url || '/';
      const method = req.method || 'GET';
      const body = method === 'POST' ? await readJsonBody(req) : {};
      centralCalls.push({
        path: urlPath,
        method,
        auth: req.headers.authorization,
        body,
      });

      if (urlPath === '/v1/licenses/activate' && method === 'POST') {
        if (body.license_key === INVALID_LICENSE_KEY) {
          return sendJson(res, 403, { code: 'LICENSE_INVALID', message: 'کلید لایسنس نامعتبر است.' });
        }
        if (body.license_key !== VALID_LICENSE_KEY) {
          return sendJson(res, 404, { code: 'LICENSE_NOT_FOUND', message: 'لایسنس یافت نشد.' });
        }
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          store_name: 'فروشگاه مرکزی تست',
          license_id: LICENSE_ID,
          license_status: 'ACTIVE',
          license_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          enrollment_token: nextEnrollmentToken,
          entitlement: buildEntitlement(OFFICIAL_STORE_ID, 'ACTIVE'),
        });
      }

      if (urlPath === '/v1/devices/enroll' && method === 'POST') {
        if (forceEnrollFail) {
          return sendJson(res, 503, { code: 'TEMP_UNAVAILABLE', message: 'خطای موقت در ثبت دستگاه.' });
        }
        if (body.enrollment_token !== nextEnrollmentToken) {
          return sendJson(res, 401, { code: 'INVALID_ENROLLMENT_TOKEN', message: 'enrollment_token نامعتبر است.' });
        }
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          machine_id: body.machine_id,
          device_id: enrolledDeviceId,
          registration_status: 'DEVICE_ENROLLED',
          entitlement: buildEntitlement(OFFICIAL_STORE_ID, 'ACTIVE'),
        });
      }

      if (urlPath === '/v1/accounts/remote-admin' && method === 'POST') {
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          machine_id: body.machine_id,
          device_id: body.device_id || enrolledDeviceId,
          device_token: issuedDeviceToken,
          remote_admin_username: body.username,
          license_status: 'ACTIVE',
          license_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          registration_status: 'REGISTERED',
          entitlement: buildEntitlement(OFFICIAL_STORE_ID, 'ACTIVE'),
        });
      }

      if (urlPath === '/v1/licenses/validate' && method === 'POST') {
        if (forceHttp401OnValidate) {
          return sendJson(res, 401, { code: 'DEVICE_REVOKED', message: 'توکن دستگاه لغو شده است.' });
        }
        if (req.headers.authorization !== `Bearer ${issuedDeviceToken}` &&
            req.headers.authorization !== `Bearer ${rotatedDeviceToken}` &&
            req.headers.authorization !== `Bearer ${replacedDeviceToken}`) {
          return sendJson(res, 401, { code: 'UNAUTHORIZED_DEVICE', message: 'دستگاه مجاز نیست.' });
        }
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          license_id: LICENSE_ID,
          license_status: forceRevokedOnValidate ? 'REVOKED' : 'ACTIVE',
          license_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          device_authorized: !forceRevokedOnValidate && stubDeviceActive,
          entitlement: buildEntitlement(OFFICIAL_STORE_ID, forceRevokedOnValidate ? 'REVOKED' : 'ACTIVE'),
        });
      }

      if (urlPath === '/v1/devices/token/rotate' && method === 'POST') {
        if (req.headers.authorization !== `Bearer ${issuedDeviceToken}`) {
          return sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'توکن نامعتبر است.' });
        }
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          device_id: enrolledDeviceId,
          device_token: rotatedDeviceToken,
        });
      }

      if (urlPath === '/v1/devices/reactivate' && method === 'POST') {
        if (body.license_key === OTHER_STORE_KEY) {
          return sendJson(res, 200, {
            store_id: OTHER_STORE_ID,
            store_name: 'فروشگاه دیگر',
            license_id: 'lic_other',
            device_id: 'dev_other',
            device_token: 'dev_other_tok',
            license_status: 'ACTIVE',
            license_expires_at: null,
            registration_status: 'REGISTERED',
          });
        }
        if (body.license_key !== VALID_LICENSE_KEY) {
          return sendJson(res, 403, { code: 'LICENSE_INVALID', message: 'کلید لایسنس نامعتبر است.' });
        }
        stubDeviceActive = true;
        return sendJson(res, 200, {
          store_id: OFFICIAL_STORE_ID,
          store_name: 'فروشگاه مرکزی تست',
          license_id: LICENSE_ID,
          device_id: replacedDeviceId,
          device_token: replacedDeviceToken,
          license_status: 'ACTIVE',
          license_expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          registration_status: 'REGISTERED',
          entitlement: buildEntitlement(OFFICIAL_STORE_ID, 'ACTIVE'),
        });
      }

      if (urlPath === '/v1/devices/deactivate' && method === 'POST') {
        stubDeviceActive = false;
        return sendJson(res, 200, { ok: true, status: 'DEACTIVATED' });
      }

      return sendJson(res, 404, { message: 'Not found' });
    });

    await new Promise<void>((resolve) => {
      centralServer!.listen(0, '127.0.0.1', () => {
        const addr = centralServer!.address() as { port: number };
        centralBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    process.env.DB_PATH = dbPath;
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
    process.env.CREDENTIALS_DIR = credsDir;
    process.env.DEVICE_CREDENTIAL_KEY = 'test-credential-master-key-very-secret-123456';
    process.env.LICENSE_API_BASE_URL = centralBaseUrl;
    process.env.LICENSE_PUBLIC_KEY = publicKeyPem;
    process.env.LICENSE_OFFLINE_GRACE_DAYS = '7';
    process.env.REQUIRE_LICENSE_ACTIVATION = 'true';
    process.env.SYNC_WORKER_DISABLED = 'true';

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { config, ensureDirectories } = await import('../server/config.ts');
    const { getDb, closeDb } = await import('../server/db/index.ts');
    const { attachOptionalUser, verifyCsrf } = await import('../server/middleware/auth.ts');
    const { errorHandler } = await import('../server/middleware/errorHandler.ts');
    const { authRouter } = await import('../server/routes/auth.routes.ts');
    const { usersRouter } = await import('../server/routes/users.routes.ts');
    const { productsRouter } = await import('../server/routes/products.routes.ts');
    const { registrationRouter } = await import('../server/routes/registration.routes.ts');
    const { registrationService } = await import('../server/services/registration.service.ts');

    configRef = config;
    getDbFn = getDb;
    closeDbFn = closeDb;
    registrationServiceRef = registrationService;

    ensureDirectories();
    getDb();

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use(cookieParser());
    app.use('/api', attachOptionalUser);
    app.use('/api', verifyCsrf);
    app.use('/api/auth', authRouter);
    app.use('/api/users', usersRouter);
    app.use('/api/products', productsRouter);
    app.use('/api/registration', registrationRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => {
        const addr = appServer!.address() as { port: number };
        appBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    closeDbFn?.();
    if (appServer) {
      await new Promise<void>((resolve) => appServer!.close(() => resolve()));
    }
    if (centralServer) {
      await new Promise<void>((resolve) => centralServer!.close(() => resolve()));
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates a random UUIDv4 machine_id and blocks setup completion when license is required', async () => {
    const statusRes = await api<RegistrationPublicInfo>('/api/registration/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.json.registrationStatus).toBe('UNREGISTERED');
    expect(statusRes.json.storeId).toBeNull();
    expect(isUuidV4(statusRes.json.machineId)).toBe(true);
    expect(statusRes.json.apiConfigured).toBe(true);
    expect(statusRes.json.requireLicenseInSetup).toBe(true);

    // Completing setup before license registration must fail with 403 REGISTRATION_REQUIRED
    const blockedSetup = await api<{ code: string }>('/api/auth/setup', {
      method: 'POST',
      body: {
        shopName: 'فروشگاه غیرمجاز',
        username: 'admin',
        fullName: 'مدیر',
        password: LOCAL_ADMIN_PASSWORD,
      },
    });
    expect(blockedSetup.status).toBe(403);
    expect(blockedSetup.json.code).toBe('REGISTRATION_REQUIRED');
  });

  it('rejects an invalid license key without changing registration state or setting Store ID', async () => {
    const res = await api<{ code: string }>('/api/registration/activate', {
      method: 'POST',
      body: { licenseKey: INVALID_LICENSE_KEY, deviceName: 'POS-01' },
    });
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('LICENSE_INVALID');

    const statusRes = await api<RegistrationPublicInfo>('/api/registration/status');
    expect(statusRes.json.registrationStatus).toBe('UNREGISTERED');
    expect(statusRes.json.storeId).toBeNull();
    expect(statusRes.json.hasEnrollmentToken).toBe(false);
  });

  it('rejects a tampered Ed25519 entitlement signature from the central API', async () => {
    forceTamperedSignature = true;
    try {
      const res = await api<{ code: string }>('/api/registration/activate', {
        method: 'POST',
        body: { licenseKey: VALID_LICENSE_KEY, deviceName: 'POS-01' },
      });
      expect(res.status).toBe(400);
      expect(res.json.code).toBe('INVALID_ENTITLEMENT_SIGNATURE');
    } finally {
      forceTamperedSignature = false;
    }

    const statusRes = await api<RegistrationPublicInfo>('/api/registration/status');
    expect(statusRes.json.registrationStatus).toBe('UNREGISTERED');
    expect(statusRes.json.storeId).toBeNull();
  });

  it('blocks insecure non-HTTPS central URLs in production mode and metadata SSRF hosts', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevUrl = process.env.LICENSE_API_BASE_URL;
    try {
      process.env.LICENSE_API_BASE_URL = 'http://169.254.169.254';
      const ssrf = await api<{ code: string }>('/api/registration/activate', {
        method: 'POST',
        body: { licenseKey: VALID_LICENSE_KEY, deviceName: 'POS-01' },
      });
      expect(ssrf.status).toBe(400);
      expect(ssrf.json.code).toBe('BLOCKED_LICENSE_API_URL');

      process.env.NODE_ENV = 'production';
      process.env.LICENSE_API_BASE_URL = 'http://example.com';
      const httpBlock = await api<{ code: string }>('/api/registration/activate', {
        method: 'POST',
        body: { licenseKey: VALID_LICENSE_KEY, deviceName: 'POS-01' },
      });
      expect(httpBlock.status).toBe(400);
      expect(httpBlock.json.code).toBe('INSECURE_LICENSE_API_URL');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.LICENSE_API_BASE_URL = prevUrl;
    }
  });

  it('activates a valid license, persists official Store ID, and keeps machine_id across DB restart', async () => {
    const before = await api<RegistrationPublicInfo>('/api/registration/status');
    const originalMachineId = before.json.machineId;

    const res = await api<RegistrationPublicInfo>('/api/registration/activate', {
      method: 'POST',
      body: { licenseKey: VALID_LICENSE_KEY, deviceName: 'Main-Counter-PC' },
    });
    expect(res.status).toBe(200);
    expect(res.json.storeId).toBe(OFFICIAL_STORE_ID);
    expect(isUuidV4(res.json.storeId!)).toBe(true);
    expect(res.json.licenseId).toBe(LICENSE_ID);
    expect(res.json.licenseStatus).toBe('ACTIVE');
    expect(res.json.registrationStatus).toBe('LICENSE_ACTIVATED');
    expect(res.json.hasEnrollmentToken).toBe(true);
    expect(res.json.hasDeviceToken).toBe(false);
    // Secret enrollment_token must never leak in API response
    expect(JSON.stringify(res.json)).not.toContain(nextEnrollmentToken);

    // Simulate application restart by closing and reopening SQLite DB
    closeDbFn();
    getDbFn();

    const afterRestart = await api<RegistrationPublicInfo>('/api/registration/status');
    expect(afterRestart.status).toBe(200);
    expect(afterRestart.json.machineId).toBe(originalMachineId);
    expect(afterRestart.json.storeId).toBe(OFFICIAL_STORE_ID);
    expect(afterRestart.json.registrationStatus).toBe('LICENSE_ACTIVATED');
    expect(afterRestart.json.hasEnrollmentToken).toBe(true);
  });

  it('recovers cleanly after interrupted device enrollment without re-activating the license', async () => {
    centralCalls = [];
    forceEnrollFail = true;

    const failedEnroll = await api<{ code: string }>('/api/registration/enroll', {
      method: 'POST',
      body: { deviceName: 'Main-Counter-PC' },
    });
    expect(failedEnroll.status).toBe(503);

    // Still LICENSE_ACTIVATED with enrollment_token intact
    const mid = await api<RegistrationPublicInfo>('/api/registration/status');
    expect(mid.json.registrationStatus).toBe('LICENSE_ACTIVATED');
    expect(mid.json.hasEnrollmentToken).toBe(true);

    // Retry succeeds without calling /v1/licenses/activate again
    forceEnrollFail = false;
    const retryEnroll = await api<RegistrationPublicInfo>('/api/registration/enroll', {
      method: 'POST',
      body: { deviceName: 'Main-Counter-PC' },
    });
    expect(retryEnroll.status).toBe(200);
    expect(retryEnroll.json.registrationStatus).toBe('DEVICE_ENROLLED');
    expect(retryEnroll.json.deviceId).toBe(enrolledDeviceId);
    expect(centralCalls.some((c) => c.path === '/v1/licenses/activate')).toBe(false);
    expect(centralCalls.filter((c) => c.path === '/v1/devices/enroll').length).toBe(2);
  });

  it('associates remote admin securely, encrypts device_token outside SQLite, and prevents password/token leaks', async () => {
    centralCalls = [];
    const res = await api<RegistrationPublicInfo>('/api/registration/remote-account', {
      method: 'POST',
      body: {
        username: 'remote_owner',
        password: REMOTE_PASSWORD,
        confirmPassword: REMOTE_PASSWORD,
        mode: 'create',
      },
    });
    expect(res.status).toBe(200);
    expect(res.json.registrationStatus).toBe('REGISTERED');
    expect(res.json.remoteAdminUsername).toBe('remote_owner');
    expect(res.json.hasDeviceToken).toBe(true);
    expect(res.json.hasEnrollmentToken).toBe(false);

    // Ensure response does not leak password, enrollment token, or device token
    const serialized = JSON.stringify(res.json);
    expect(serialized).not.toContain(REMOTE_PASSWORD);
    expect(serialized).not.toContain(issuedDeviceToken);
    expect(serialized).not.toContain(nextEnrollmentToken);

    // Inspect SQLite tables: no password, no device_token, no enrollment_token
    const db = getDbFn();
    const regRow = db.prepare('SELECT * FROM app_registration WHERE id = 1').get() as Record<string, unknown>;
    expect(JSON.stringify(regRow)).not.toContain(REMOTE_PASSWORD);
    expect(JSON.stringify(regRow)).not.toContain(issuedDeviceToken);
    expect(JSON.stringify(regRow)).not.toContain(nextEnrollmentToken);

    const auditRows = db.prepare('SELECT * FROM audit_logs').all() as Array<Record<string, unknown>>;
    expect(JSON.stringify(auditRows)).not.toContain(REMOTE_PASSWORD);
    expect(JSON.stringify(auditRows)).not.toContain(issuedDeviceToken);
    expect(JSON.stringify(auditRows)).not.toContain(nextEnrollmentToken);

    // Verify encrypted credential store exists and does NOT store plaintext token or password
    const encFile = path.join(credsDir, 'device.enc');
    expect(fs.existsSync(encFile)).toBe(true);
    const encRaw = fs.readFileSync(encFile).toString('utf8');
    expect(encRaw).not.toContain(issuedDeviceToken);
    expect(encRaw).not.toContain(REMOTE_PASSWORD);

    // Backend helper returns Authorization: Bearer <device_token>
    expect(registrationServiceRef.getAuthenticatedCentralHeaders()).toEqual({
      Authorization: `Bearer ${issuedDeviceToken}`,
    });

    // Verify password was sent only to /v1/accounts/remote-admin
    const remoteCall = centralCalls.find((c) => c.path === '/v1/accounts/remote-admin');
    expect(remoteCall).toBeTruthy();
    expect(remoteCall!.body.password).toBe(REMOTE_PASSWORD);
  });

  it('prevents duplicate registration and immutable store_id tampering', async () => {
    const dupActivate = await api<{ code: string }>('/api/registration/activate', {
      method: 'POST',
      body: { licenseKey: VALID_LICENSE_KEY, deviceName: 'Duplicate-PC' },
    });
    expect(dupActivate.status).toBe(409);
    expect(dupActivate.json.code).toBe('ALREADY_REGISTERED');

    const dupEnroll = await api<{ code: string }>('/api/registration/enroll', {
      method: 'POST',
      body: { deviceName: 'Duplicate-PC' },
    });
    expect(dupEnroll.status).toBe(409);
    expect(dupEnroll.json.code).toBe('ALREADY_REGISTERED');

    const dupRemote = await api<{ code: string }>('/api/registration/remote-account', {
      method: 'POST',
      body: {
        username: 'another_owner',
        password: REMOTE_PASSWORD,
        confirmPassword: REMOTE_PASSWORD,
      },
    });
    expect(dupRemote.status).toBe(409);
    expect(dupRemote.json.code).toBe('ALREADY_REGISTERED');

    // Direct SQLite UPDATE trying to change store_id must be blocked by immutable trigger
    const db = getDbFn();
    expect(() => {
      db.prepare('UPDATE app_registration SET store_id = ? WHERE id = 1').run(OTHER_STORE_ID);
    }).toThrow(/store_id/i);
  });

  it('completes local admin setup without transmitting local admin credentials and enforces RBAC', async () => {
    centralCalls = [];
    const setupRes = await api<{ user: { username: string; role: string } }>('/api/auth/setup', {
      method: 'POST',
      body: {
        shopName: 'فروشگاه مرکزی تست',
        username: 'local_admin',
        fullName: 'مدیر محلی',
        password: LOCAL_ADMIN_PASSWORD,
      },
    });
    expect(setupRes.status).toBe(201);
    adminCookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];

    // Confirm local admin credentials were NEVER transmitted to the central API
    expect(centralCalls.length).toBe(0);
    expect(JSON.stringify(centralCalls)).not.toContain(LOCAL_ADMIN_PASSWORD);
    expect(JSON.stringify(centralCalls)).not.toContain('local_admin');

    // Confirm initial snapshot sync events were enqueued for existing warehouses/catalog after setup
    const dbAfterSetup = getDbFn();
    const initFlag = dbAfterSetup
      .prepare("SELECT value FROM event_sync_state WHERE key = 'initial_snapshot_enqueued'")
      .get() as { value: string } | undefined;
    expect(initFlag?.value).toBe('1');
    const outboxWhCount = dbAfterSetup
      .prepare("SELECT COUNT(*) AS cnt FROM event_sync_outbox WHERE event_type = 'WAREHOUSE_UPSERT'")
      .get() as { cnt: number };
    expect(outboxWhCount.cnt).toBeGreaterThanOrEqual(1);

    // Create cashier user and verify RBAC blocks non-admins from /api/registration/*
    const createCashier = await api('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'cashier1',
        fullName: 'صندوق‌دار تست',
        password: '5678',
        role: 'cashier',
      },
    });
    expect(createCashier.status).toBe(201);

    const loginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'cashier1', password: '5678' },
    });
    expect(loginCashier.status).toBe(200);
    cashierCookie = (loginCashier.headers.get('set-cookie') || '').split(';')[0];

    // Unauthenticated & cashier denied
    expect((await api('/api/registration/status')).status).toBe(401);
    expect((await api('/api/registration/info', { cookie: cashierCookie })).status).toBe(403);
    expect((await api('/api/registration/validate', { method: 'POST', cookie: cashierCookie })).status).toBe(403);

    // Admin allowed, token still never exposed
    const infoRes = await api<RegistrationPublicInfo>('/api/registration/info', { cookie: adminCookie });
    expect(infoRes.status).toBe(200);
    expect(infoRes.json.storeId).toBe(OFFICIAL_STORE_ID);
    expect(infoRes.json.hasDeviceToken).toBe(true);
    expect(JSON.stringify(infoRes.json)).not.toContain(issuedDeviceToken);
  });

  it('supports online license validation, token rotation, and offline operation within/beyond grace period', async () => {
    // 1. Online validation succeeds with Authorization: Bearer <device_token>
    centralCalls = [];
    const valOk = await api<{ info: RegistrationPublicInfo; online: boolean }>(
      '/api/registration/validate',
      { method: 'POST', cookie: adminCookie }
    );
    expect(valOk.status).toBe(200);
    expect(valOk.json.online).toBe(true);
    expect(valOk.json.info.licenseStatus).toBe('ACTIVE');
    expect(valOk.json.info.offlinePolicyAllowed).toBe(true);
    expect(centralCalls[0].auth).toBe(`Bearer ${issuedDeviceToken}`);

    // 2. Token rotation swaps the credential cleanly
    const rotRes = await api<RegistrationPublicInfo>('/api/registration/rotate-token', {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(rotRes.status).toBe(200);
    expect(registrationServiceRef.getAuthenticatedCentralHeaders()).toEqual({
      Authorization: `Bearer ${rotatedDeviceToken}`,
    });

    // 3. Offline mode (central server unreachable): normal app DB still works & grace allowed within 7 days
    const prevUrl = process.env.LICENSE_API_BASE_URL;
    process.env.LICENSE_API_BASE_URL = 'http://127.0.0.1:1'; // Guaranteed unreachable port
    try {
      const offlineVal = await api<{ info: RegistrationPublicInfo; online: boolean }>(
        '/api/registration/validate',
        { method: 'POST', cookie: adminCookie }
      );
      expect(offlineVal.status).toBe(200);
      expect(offlineVal.json.online).toBe(false);
      expect(offlineVal.json.info.offlinePolicyAllowed).toBe(true);
      expect(offlineVal.json.info.storeId).toBe(OFFICIAL_STORE_ID);

      // Normal local product operations continue working offline
      const prodCreate = await api<Product>('/api/products', {
        method: 'POST',
        cookie: adminCookie,
        body: {
          sku: 'OFFLINE-SKU-1',
          name: 'کالای آفلاین تست',
          unit: 'عدد',
          retailPriceRial: 150000,
          barcodes: [{ barcode: '6260000111222', isPrimary: true, label: 'اصلی' }],
        },
      });
      expect(prodCreate.status).toBe(201);

      const listRes = await api<PaginatedResult<Product>>('/api/products', { cookie: adminCookie });
      expect(listRes.status).toBe(200);
      expect(listRes.json.items.some((p) => p.sku === 'OFFLINE-SKU-1')).toBe(true);

      // 4. Simulate > 7 days without verification: offlinePolicyAllowed becomes false without deleting data
      const db = getDbFn();
      const tenDaysAgo = new Date(Date.now() - (configRef.licensing.offlineGraceDays + 3) * 86_400_000).toISOString();
      db.prepare('UPDATE app_registration SET entitlement_verified_at = ?, last_license_validation_at = ? WHERE id = 1')
        .run(tenDaysAgo, tenDaysAgo);

      const expiredGrace = await api<{ info: RegistrationPublicInfo; online: boolean }>(
        '/api/registration/validate',
        { method: 'POST', cookie: adminCookie }
      );
      expect(expiredGrace.status).toBe(200);
      expect(expiredGrace.json.online).toBe(false);
      expect(expiredGrace.json.info.offlinePolicyAllowed).toBe(false);
      expect(expiredGrace.json.info.storeId).toBe(OFFICIAL_STORE_ID);

      // Local data remains intact
      const stillThere = await api<PaginatedResult<Product>>('/api/products', { cookie: adminCookie });
      expect(stillThere.json.items.some((p) => p.sku === 'OFFLINE-SKU-1')).toBe(true);
    } finally {
      process.env.LICENSE_API_BASE_URL = prevUrl;
    }
  });

  it('flags revoked or unauthorized devices without deleting local store data', async () => {
    forceRevokedOnValidate = true;
    try {
      const revRes = await api<{ info: RegistrationPublicInfo; online: boolean }>(
        '/api/registration/validate',
        { method: 'POST', cookie: adminCookie }
      );
      expect(revRes.status).toBe(200);
      expect(revRes.json.online).toBe(true);
      expect(revRes.json.info.licenseStatus).toBe('REVOKED');
      expect(revRes.json.info.registrationStatus).toBe('REACTIVATION_REQUIRED');
      expect(revRes.json.info.offlinePolicyAllowed).toBe(false);
      expect(revRes.json.info.storeId).toBe(OFFICIAL_STORE_ID);
    } finally {
      forceRevokedOnValidate = false;
    }

    forceHttp401OnValidate = true;
    try {
      const unauthRes = await api<{ info: RegistrationPublicInfo; online: boolean }>(
        '/api/registration/validate',
        { method: 'POST', cookie: adminCookie }
      );
      expect(unauthRes.status).toBe(200);
      expect(unauthRes.json.info.licenseStatus).toBe('REVOKED');
      expect(unauthRes.json.info.registrationStatus).toBe('REACTIVATION_REQUIRED');
    } finally {
      forceHttp401OnValidate = false;
    }

    // Local product data is still untouched
    const listRes = await api<PaginatedResult<Product>>('/api/products', { cookie: adminCookie });
    expect(listRes.json.items.some((p) => p.sku === 'OFFLINE-SKU-1')).toBe(true);
  });

  it('supports controlled reactivation/device replacement without creating a new Store ID', async () => {
    // Reject reactivation attempt returning a DIFFERENT Store ID
    const mismatch = await api<{ code: string }>('/api/registration/reactivate', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        licenseKey: OTHER_STORE_KEY,
        deviceName: 'Replacement-PC',
        replaceDeviceId: enrolledDeviceId,
      },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.json.code).toBe('STORE_ID_MISMATCH');

    // Valid reactivation preserves exact same Store ID and machine_id, issues new device_id & token
    const before = await api<RegistrationPublicInfo>('/api/registration/info', { cookie: adminCookie });
    const reactivated = await api<RegistrationPublicInfo>('/api/registration/reactivate', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        licenseKey: VALID_LICENSE_KEY,
        deviceName: 'Replacement-PC',
        replaceDeviceId: enrolledDeviceId,
      },
    });
    expect(reactivated.status).toBe(200);
    expect(reactivated.json.storeId).toBe(OFFICIAL_STORE_ID);
    expect(reactivated.json.machineId).toBe(before.json.machineId);
    expect(reactivated.json.deviceId).toBe(replacedDeviceId);
    expect(reactivated.json.registrationStatus).toBe('REGISTERED');
    expect(reactivated.json.licenseStatus).toBe('ACTIVE');
    expect(registrationServiceRef.getAuthenticatedCentralHeaders()).toEqual({
      Authorization: `Bearer ${replacedDeviceToken}`,
    });
  });

  it('deactivates device cleanly while retaining Store ID and Machine ID for future reactivation', async () => {
    const res = await api<RegistrationPublicInfo>('/api/registration/deactivate', {
      method: 'POST',
      cookie: adminCookie,
      body: { reason: 'انتقال به سیستم جدید' },
    });
    expect(res.status).toBe(200);
    expect(res.json.registrationStatus).toBe('DEACTIVATED');
    expect(res.json.hasDeviceToken).toBe(false);
    expect(res.json.storeId).toBe(OFFICIAL_STORE_ID);
    expect(registrationServiceRef.getAuthenticatedCentralHeaders()).toBeNull();
  });
});
