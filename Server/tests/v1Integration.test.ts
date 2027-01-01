import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { backup as sqliteBackup } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isUuidV4 } from '../../Local/shared/licensing.ts';

describe('Server <-> Local End-to-End API Integration (v1 Licensing, Entitlements, Sync)', () => {
  let tmpDir = '';
  let serverDir = '';
  let localDir = '';
  let centralServer: Server | null = null;
  let centralBaseUrl = '';

  let closeCentralDbFn: typeof import('../server/db/central.ts')['closeCentralDb'];
  let closeAllStoreDbsFn: typeof import('../server/db/index.ts')['closeAllStoreDbs'];
  let closeLocalDbFn: typeof import('../../Local/server/db/index.ts')['closeDb'];
  let centralServiceRef: typeof import('../server/services/central.service.ts')['centralService'];
  let localRegService: typeof import('../../Local/server/services/registration.service.ts')['registrationService'];
  let localRegClient: typeof import('../../Local/server/services/registrationClient.ts')['registrationClient'];
  let localGetDb: typeof import('../../Local/server/db/index.ts')['getDb'];
  let verifySignedEntitlementFn: typeof import('../../Local/server/services/entitlement.service.ts')['verifySignedEntitlement'];

  let ownerObj: { id: number; username: string; fullName: string; createdAt: string; updatedAt: string };
  let storeA: { id: number; slug: string; storeUuid: string; licenseKey: string; apiKey: string };
  let storeB: { id: number; slug: string; storeUuid: string; licenseKey: string; apiKey: string };

  const adminActor = {
    id: 1,
    username: 'local_admin',
    fullName: 'Local Admin',
    role: 'admin' as const,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cashier-e2e-'));
    serverDir = path.join(tmpDir, 'server');
    localDir = path.join(tmpDir, 'local');
    fs.mkdirSync(serverDir, { recursive: true });
    fs.mkdirSync(localDir, { recursive: true });

    // Generate deterministic Ed25519 keypair for signing/verification across both servers
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    // Configure Server env
    process.env.CENTRAL_DB_PATH = path.join(serverDir, 'central.db');
    process.env.DB_PATH = path.join(serverDir, 'shop.db');
    process.env.BACKUP_DIR = path.join(serverDir, 'backups');
    process.env.UPLOADS_DIR = path.join(serverDir, 'uploads');
    process.env.STORES_DIR = path.join(serverDir, 'stores');
    process.env.STORE_BACKUPS_DIR = path.join(serverDir, 'store-backups');
    process.env.KEYS_DIR = path.join(serverDir, 'keys');
    process.env.LICENSE_PRIVATE_KEY = privPem;
    process.env.LICENSE_PUBLIC_KEY = pubPem;
    process.env.OWNER_PASSWORD = 'OwnerTestPassword!123';
    process.env.DEFAULT_MAX_DEVICES = '2';

    // Configure Local env (credentials + public key)
    process.env.CREDENTIALS_DIR = path.join(localDir, 'creds');
    process.env.DEVICE_CREDENTIAL_KEY = 'local-test-device-cred-key-1234567890';
    process.env.LICENSE_OFFLINE_GRACE_DAYS = '7';
    process.env.SYNC_WORKER_DISABLED = 'true';

    // Dynamically import Server modules first so Server config reads serverDir paths
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { ensureDirectories: ensureServerDirs } = await import('../server/config.ts');
    const { getCentralDb, closeCentralDb } = await import('../server/db/central.ts');
    const { closeAllStoreDbs } = await import('../server/db/index.ts');
    const { verifyCsrf, attachOptionalOwner } = await import('../server/middleware/auth.ts');
    const { errorHandler } = await import('../server/middleware/errorHandler.ts');
    const { centralService } = await import('../server/services/central.service.ts');
    const { resetEntitlementKeyCache } = await import('../server/services/entitlementSigner.ts');
    const {
      centralAdminRouter,
      publicStoresRouter,
      syncBackupRouter,
      v1LicensingRouter,
    } = await import('../server/routes/central.routes.ts');

    resetEntitlementKeyCache();
    ensureServerDirs();
    getCentralDb();

    closeCentralDbFn = closeCentralDb;
    closeAllStoreDbsFn = closeAllStoreDbs;
    centralServiceRef = centralService;

    const app = express();
    app.use(express.json({ limit: '15mb' }));
    app.use(cookieParser());
    app.use('/api', verifyCsrf);
    app.use('/api/sync', syncBackupRouter);
    app.use('/api/stores/public', publicStoresRouter);
    app.use('/v1', v1LicensingRouter);
    app.use('/api/admin', attachOptionalOwner, centralAdminRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      centralServer = app.listen(0, '127.0.0.1', () => {
        const addr = centralServer!.address() as { port: number };
        centralBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    process.env.LICENSE_API_BASE_URL = centralBaseUrl;

    // Seed two isolated stores on Central Server
    const ownerLogin = await centralService.loginOwner({
      username: 'owner',
      password: 'OwnerTestPassword!123',
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });
    ownerObj = ownerLogin.owner;

    const createdA = await centralService.createStore(
      {
        slug: 'e2e-alpha',
        name: 'فروشگاه آلفا',
        adminUsername: 'alpha_admin',
        adminPassword: 'AlphaPassword!99',
        licenseDays: 90,
        maxUsers: 5,
        maxDevices: 2,
      },
      ownerObj,
      '127.0.0.1'
    );
    storeA = {
      id: createdA.store.id,
      slug: createdA.store.slug,
      storeUuid: createdA.store.storeUuid!,
      licenseKey: createdA.store.licenseKey,
      apiKey: createdA.apiKey,
    };

    const createdB = await centralService.createStore(
      {
        slug: 'e2e-beta',
        name: 'فروشگاه بتا',
        adminUsername: 'beta_admin',
        adminPassword: 'BetaPassword!99',
        licenseDays: 90,
        maxUsers: 5,
        maxDevices: 1,
      },
      ownerObj,
      '127.0.0.1'
    );
    storeB = {
      id: createdB.store.id,
      slug: createdB.store.slug,
      storeUuid: createdB.store.storeUuid!,
      licenseKey: createdB.store.licenseKey,
      apiKey: createdB.apiKey,
    };

    // Dynamically import Local modules with Local DB path
    process.env.DB_PATH = path.join(localDir, 'shop.db');
    process.env.BACKUP_DIR = path.join(localDir, 'backups');
    process.env.UPLOADS_DIR = path.join(localDir, 'uploads');

    const localDbMod = await import('../../Local/server/db/index.ts');
    const localRegMod = await import('../../Local/server/services/registration.service.ts');
    const localClientMod = await import('../../Local/server/services/registrationClient.ts');
    const localEntMod = await import('../../Local/server/services/entitlement.service.ts');

    localGetDb = localDbMod.getDb;
    closeLocalDbFn = localDbMod.closeDb;
    localRegService = localRegMod.registrationService;
    localRegClient = localClientMod.registrationClient;
    verifySignedEntitlementFn = localEntMod.verifySignedEntitlement;

    const localDb = localGetDb();
    const nowIso = new Date().toISOString();
    localDb
      .prepare(
        `INSERT INTO users (id, username, full_name, password_hash, role, is_active, created_at, updated_at)
         VALUES (1, 'local_admin', 'Local Admin', 'hash_placeholder', 'admin', 1, ?, ?)`
      )
      .run(nowIso, nowIso);
  });

  afterAll(async () => {
    closeLocalDbFn?.();
    closeAllStoreDbsFn?.();
    closeCentralDbFn?.();
    if (centralServer) {
      await new Promise<void>((resolve) => centralServer!.close(() => resolve()));
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects invalid license keys and keeps Local unregistered', async () => {
    await expect(
      localRegService.activateLicense({ licenseKey: 'CASH-BAD0-BAD0-BAD0-BAD0', deviceName: 'POS-1' }, null, '127.0.0.1')
    ).rejects.toMatchObject({ status: 403, code: 'LICENSE_INVALID' });

    const info = localRegService.getPublicInfo();
    expect(info.registrationStatus).toBe('UNREGISTERED');
    expect(info.storeId).toBeNull();
  });

  it('completes full activate -> enroll (idempotent) -> remote-admin (create) flow with Ed25519 signed entitlements', async () => {
    // 1. Activate
    const activated = await localRegService.activateLicense(
      { licenseKey: storeA.licenseKey, deviceName: 'POS-Alpha-1' },
      null,
      '127.0.0.1'
    );
    expect(activated.storeId).toBe(storeA.storeUuid);
    expect(activated.storeSlug).toBe(storeA.slug);
    expect(activated.panelUrl).toBe(`${centralBaseUrl}/login/${storeA.slug}`);
    expect(isUuidV4(activated.storeId!)).toBe(true);
    expect(activated.licenseStatus).toBe('ACTIVE');
    expect(activated.registrationStatus).toBe('LICENSE_ACTIVATED');
    expect(activated.hasEnrollmentToken).toBe(true);
    expect(activated.licenseExpiresAt).toMatch(/T23:59:59\.999Z$/);

    // 2. Enroll
    const enrolled = await localRegService.enrollDevice({ deviceName: 'POS-Alpha-1' }, null, '127.0.0.1');
    expect(enrolled.registrationStatus).toBe('DEVICE_ENROLLED');
    expect(enrolled.deviceId).toBeTruthy();

    // Verify idempotent enrollment retry works via raw client using same enrollment_token
    const credStore = (await import('../../Local/server/services/credentialStore.ts')).getCredentialStore();
    const rawEnrollToken = credStore.getEnrollmentToken()!;
    const retryRes = await localRegClient.enrollDevice({
      store_id: enrolled.storeId!,
      machine_id: enrolled.machineId,
      device_name: 'POS-Alpha-1',
      app_version: '1.0.0',
      enrollment_token: rawEnrollToken,
    });
    expect(retryRes.device_id).toBe(enrolled.deviceId);

    // 3. Wrong password in 'associate' mode fails without consuming enrollment_token
    await expect(
      localRegService.setupRemoteAdminAndComplete(
        { username: 'alpha_admin', password: 'WrongPassword!123', mode: 'associate' },
        null,
        '127.0.0.1'
      )
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
    expect(credStore.getEnrollmentToken()).toBe(rawEnrollToken);

    // 4. Duplicate username in 'create' mode fails cleanly with 409 USERNAME_EXISTS
    await expect(
      localRegService.setupRemoteAdminAndComplete(
        { username: 'alpha_admin', password: 'NewPassword!123', mode: 'create' },
        null,
        '127.0.0.1'
      )
    ).rejects.toMatchObject({ status: 409, code: 'USERNAME_EXISTS' });

    // 5. Creating a brand new remote admin succeeds, creates user in store DB, consumes token, issues device_token
    const registered = await localRegService.setupRemoteAdminAndComplete(
      { username: 'remote_alpha', password: 'RemotePassword!99', mode: 'create' },
      null,
      '127.0.0.1'
    );
    expect(registered.registrationStatus).toBe('REGISTERED');
    expect(registered.remoteAdminUsername).toBe('remote_alpha');
    expect(registered.hasDeviceToken).toBe(true);
    expect(registered.hasEnrollmentToken).toBe(false);
    expect(registered.offlinePolicyAllowed).toBe(true);

    // Confirm user actually exists in Server's isolated store A DB
    const storeAUsers = centralServiceRef.listStoreUsers(storeA.id);
    expect(storeAUsers.some((u) => u.username === 'remote_alpha' && u.role === 'admin')).toBe(true);

    // Confirm single-use enrollment_token cannot be replayed
    await expect(
      localRegClient.setupRemoteAdmin({
        store_id: storeA.storeUuid,
        machine_id: registered.machineId,
        device_id: registered.deviceId!,
        enrollment_token: rawEnrollToken,
        username: 'attacker_admin',
        password: 'AttackerPassword!99',
        mode: 'create',
      })
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_ENROLLMENT_TOKEN' });

    // Confirm Central devices list shows active device with remote admin username
    const devices = centralServiceRef.listStoreDevices(storeA.id);
    expect(devices.length).toBe(1);
    expect(devices[0].isActive).toBe(true);
    expect(devices[0].remoteAdminUsername).toBe('remote_alpha');
  });

  it('supports GET /v1/devices/status, POST /v1/licenses/validate, machine binding check, and token rotation', async () => {
    const authHeaders = localRegService.getAuthenticatedCentralHeaders()!;
    const oldToken = authHeaders.Authorization.replace('Bearer ', '');

    // 1. GET /v1/devices/status returns real flat response + verified signed entitlement
    const status = await localRegClient.getRegistrationStatus(oldToken);
    expect(status.store_id).toBe(storeA.storeUuid);
    expect(status.license_status).toBe('ACTIVE');
    expect(status.device_authorized).toBe(true);
    expect(status.entitlement).toBeTruthy();
    expect(verifySignedEntitlementFn(status.entitlement!, storeA.storeUuid).ok).toBe(true);

    // 2. Machine mismatch on validate is rejected with 403 MACHINE_ID_MISMATCH
    await expect(
      localRegClient.validateLicense(oldToken, {
        store_id: storeA.storeUuid,
        machine_id: crypto.randomUUID(),
        app_version: '1.0.0',
      })
    ).rejects.toMatchObject({ status: 403, code: 'MACHINE_ID_MISMATCH' });

    // 3. Normal online validation succeeds
    const valRes = await localRegService.validateLicenseOnline(adminActor, '127.0.0.1');
    expect(valRes.online).toBe(true);
    expect(valRes.info.licenseStatus).toBe('ACTIVE');

    // 4. Token rotation invalidates old token and activates new token
    await localRegService.rotateDeviceToken(adminActor, '127.0.0.1');
    const newToken = localRegService.getAuthenticatedCentralHeaders()!.Authorization.replace('Bearer ', '');
    expect(newToken).not.toBe(oldToken);

    await expect(localRegClient.getRegistrationStatus(oldToken)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_DEVICE_TOKEN',
    });
    const statusWithNew = await localRegClient.getRegistrationStatus(newToken);
    expect(statusWithNew.device_authorized).toBe(true);
  });

  it('accepts Local SQLite backup uploads on /v1/sync/backup (Bearer device_token) and /api/sync/backup (API key)', async () => {
    const localDb = localGetDb();
    localDb.prepare(
      `INSERT INTO categories (name, sort_order, created_at) VALUES (?, 1, ?)`
    ).run('دسته تست سینک', new Date().toISOString());

    const snapshotPath = path.join(localDir, 'snapshot-for-sync.db');
    await sqliteBackup(localDb, snapshotPath);
    const dbBuffer = fs.readFileSync(snapshotPath);

    // A) Upload via /v1/sync/backup with Bearer device_token
    const form1 = new FormData();
    form1.append('file', new Blob([dbBuffer]), 'shop.db');
    form1.append('restore', 'false');
    form1.append('note', 'test bearer sync');
    const bearerRes = await fetch(`${centralBaseUrl}/v1/sync/backup`, {
      method: 'POST',
      headers: localRegService.getAuthenticatedCentralHeaders()!,
      body: form1,
    });
    expect(bearerRes.status).toBe(201);
    const bearerJson = (await bearerRes.json()) as { ok: boolean; backup: { id: number } };
    expect(bearerJson.ok).toBe(true);

    // B) Upload via /api/sync/backup with x-store-slug + x-store-api-key (no CSRF header needed!)
    const form2 = new FormData();
    form2.append('file', new Blob([dbBuffer]), 'shop.db');
    form2.append('restore', 'true');
    form2.append('note', 'test api key sync');
    const apiKeyRes = await fetch(`${centralBaseUrl}/api/sync/backup`, {
      method: 'POST',
      headers: {
        'x-store-slug': storeA.slug,
        'x-store-api-key': storeA.apiKey,
      },
      body: form2,
    });
    expect(apiKeyRes.status).toBe(201);
    const apiKeyJson = (await apiKeyRes.json()) as { ok: boolean; restored: boolean };
    expect(apiKeyJson.ok).toBe(true);
    expect(apiKeyJson.restored).toBe(true);
  });

  it('queues manual backups locally, retries with backoff when central server is unreachable, recovers stuck rows, and uploads once back online', async () => {
    const { backupService } = await import('../../Local/server/services/backup.service.ts');
    const { backupUploadService } = await import('../../Local/server/services/backupUpload.service.ts');
    const { backupUploadsRepo } = await import('../../Local/server/repositories/backupUploads.repo.ts');

    const prevServerUrl = process.env.SERVER_URL;
    const prevBase = localRegService.getPublicInfo();
    expect(prevBase.registrationStatus).toBe('REGISTERED');

    // 1. Create a local manual backup without kicking the async worker so test controls timing deterministically
    const created = await backupService.createBackup('manual', { queueUpload: false });
    expect(fs.existsSync(backupService.getBackupFilePath(created.filename))).toBe(true);
    const queued = backupUploadService.enqueueBackup(created.filename, 'manual', { kick: false });
    expect(queued?.status).toBe('PENDING');

    // 2. Simulate central server unreachable (closed local port)
    process.env.SERVER_URL = 'http://127.0.0.1:1';
    try {
      const offlineRun = await backupUploadService.processPendingQueue();
      expect(offlineRun.uploaded).toBe(0);
      expect(offlineRun.retried).toBe(1);

      const afterOffline = backupUploadsRepo.getMapByFilename().get(created.filename)!;
      expect(afterOffline.status).toBe('PENDING');
      expect(afterOffline.attempt_count).toBe(1);
      expect(afterOffline.last_error).toBeTruthy();
      expect(afterOffline.next_attempt_at).toBeTruthy();
      expect(Date.parse(afterOffline.next_attempt_at!)).toBeGreaterThan(Date.now());
    } finally {
      if (prevServerUrl === undefined) delete process.env.SERVER_URL;
      else process.env.SERVER_URL = prevServerUrl;
    }

    // 3. Simulate a crash leaving the row stuck in UPLOADING, then recover on boot
    localGetDb()
      .prepare("UPDATE backup_uploads SET status = 'UPLOADING' WHERE filename = ?")
      .run(created.filename);
    const resetCount = backupUploadsRepo.resetStuckUploading();
    expect(resetCount).toBeGreaterThanOrEqual(1);
    expect(backupUploadsRepo.getMapByFilename().get(created.filename)?.status).toBe('PENDING');

    // 4. Central server is back online: retryAll makes it immediately due, then processPendingQueue uploads it
    const retried = backupUploadService.retryAll();
    expect(retried).toBeGreaterThanOrEqual(1);
    const onlineRun = await backupUploadService.processPendingQueue();
    // Note: retryAll also calls setImmediate(kickWorker), so wait briefly if the background kick claimed it first
    if (onlineRun.skippedReason === 'busy') {
      await new Promise((r) => setTimeout(r, 400));
    }

    // Wait up to 2s in case kickWorker is finishing the upload
    let finalRow = backupUploadsRepo.getMapByFilename().get(created.filename);
    for (let i = 0; i < 20 && finalRow?.status !== 'UPLOADED'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      finalRow = backupUploadsRepo.getMapByFilename().get(created.filename);
    }

    expect(finalRow?.status).toBe('UPLOADED');
    expect(finalRow?.remote_backup_id).toBeTypeOf('number');
    expect(finalRow?.uploaded_at).toBeTruthy();
    expect(finalRow?.last_error).toBeNull();

    const listed = backupService.listBackups().find((b) => b.filename === created.filename);
    expect(listed?.uploadStatus).toBe('UPLOADED');
    expect(listed?.remoteBackupId).toBe(finalRow?.remote_backup_id);

    const centralBackups = centralServiceRef.listBackups(storeA.id);
    expect(centralBackups.some((b) => b.id === finalRow?.remote_backup_id)).toBe(true);
  });

  it('converges concurrent offline store sales and online remote warehouse updates to identical real stock with zero conflicts', async () => {
    const { warehousesService: localWarehouses } = await import('../../Local/server/services/warehouses.service.ts');
    const { productsService: localProducts } = await import('../../Local/server/services/products.service.ts');
    const { inventoryService: localInventory } = await import('../../Local/server/services/inventory.service.ts');
    const { inventoryRepo: localInventoryRepo } = await import('../../Local/server/repositories/inventory.repo.ts');
    const { productsRepo: localProductsRepo } = await import('../../Local/server/repositories/products.repo.ts');
    const { eventSyncService: localEventSync } = await import('../../Local/server/services/eventSync.service.ts');

    const { resolveStoreDbPath, getCentralDb } = await import('../server/db/central.ts');
    const { runWithStoreDb, getDb: serverGetDb } = await import('../server/db/index.ts');
    const { warehousesRepo: serverWhRepo } = await import('../server/repositories/warehouses.repo.ts');
    const { productsRepo: serverProdRepo } = await import('../server/repositories/products.repo.ts');
    const { inventoryService: serverInventory } = await import('../server/services/inventory.service.ts');
    const { inventoryRepo: serverInvRepo } = await import('../server/repositories/inventory.repo.ts');
    const { productsService: serverProducts } = await import('../server/services/products.service.ts');

    const today = new Date().toISOString().slice(0, 10);
    const localActor = {
      id: 1,
      username: 'local_admin',
      fullName: 'Local Admin',
      role: 'admin' as const,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    // 1. Setup on Local: remote warehouse + product + opening stock (Shop=10, Remote=5)
    const remoteWh = localWarehouses.create(
      { name: 'انبار راه دور', code: 'WH-REMOTE', type: 'storage', address: 'خارج شهر', isActive: true },
      localActor,
      '127.0.0.1'
    );
    const shopWh = localGetDb()
      .prepare("SELECT id, code FROM warehouses WHERE code = 'SHOP-01' LIMIT 1")
      .get() as { id: number; code: string };

    const product = localProducts.create(
      {
        sku: 'SKU-SYNC-001',
        name: 'اجاق گاز رومیزی آزمایشی',
        categoryId: null,
        brand: 'تست',
        model: 'X1',
        color: 'مشکی',
        unit: 'عدد',
        secondaryUnit: '',
        secondaryUnitRatio: 0,
        retailPriceRial: 10_000_000,
        colleaguePriceRial: 9_000_000,
        installerPriceRial: 9_500_000,
        minStock: 2,
        maxStock: 50,
        warrantyMonths: 12,
        tracksSerial: false,
        isActive: true,
        description: '',
        barcodes: [],
        specs: [],
      },
      localActor,
      '127.0.0.1',
      true
    );

    localInventory.recordMovement(
      { movementType: 'opening', productId: product.id, warehouseId: shopWh.id, quantity: 10, movementDate: today, note: 'موجودی فروشگاه' },
      localActor,
      '127.0.0.1',
      true
    );
    localInventory.recordMovement(
      { movementType: 'opening', productId: product.id, warehouseId: remoteWh.id, quantity: 5, movementDate: today, note: 'موجودی انبار دور' },
      localActor,
      '127.0.0.1',
      true
    );

    // Sync initial baseline from Local -> Server
    const initialSync = await localEventSync.syncNow();
    expect(initialSync).toMatchObject({ ok: true, failed: 0 });

    // 2. Simultaneous offline changes!
    // 2a. Local cashier sells 2 from SHOP-01 while offline (don't sync yet)
    localInventory.recordMovement(
      { movementType: 'issue', productId: product.id, warehouseId: shopWh.id, quantity: 2, movementDate: today, note: 'فروش آفلاین فروشگاه' },
      localActor,
      '127.0.0.1',
      true
    );
    expect(localInventoryRepo.getProductStockInWarehouse(product.id, shopWh.id)).toBe(8);

    // 2b. Remote warehouse worker logs +10 receipt & transfers 4 from WH-REMOTE -> SHOP-01 online,
    //     AND updates retail price on Server online panel!
    const storeRow = getCentralDb()
      .prepare('SELECT id, slug, db_filename FROM stores WHERE id = ?')
      .get(storeA.id) as { id: number; slug: string; db_filename: string };
    const serverStoreDbPath = resolveStoreDbPath(storeRow.db_filename);

    runWithStoreDb(storeRow.slug, serverStoreDbPath, () => {
      const sDb = serverGetDb();
      const sProd = serverProdRepo.findById(
        (sDb.prepare("SELECT id FROM products WHERE sku = 'SKU-SYNC-001'").get() as { id: number }).id,
        true,
        sDb
      )!;
      const sShopId = (sDb.prepare("SELECT id FROM warehouses WHERE code = 'SHOP-01'").get() as { id: number }).id;
      const sRemoteId = (sDb.prepare("SELECT id FROM warehouses WHERE code = 'WH-REMOTE'").get() as { id: number }).id;
      expect(serverWhRepo.findById(sRemoteId, false, sDb)?.code).toBe('WH-REMOTE');

      const sAdmin = (sDb.prepare('SELECT id, username, full_name, role FROM users LIMIT 1').get() as
        | { id: number; username: string; full_name: string; role: 'admin' }
        | undefined) ?? { id: 1, username: 'admin', full_name: 'Admin', role: 'admin' as const };
      const sActor = {
        id: sAdmin.id,
        username: sAdmin.username,
        fullName: sAdmin.full_name,
        role: sAdmin.role,
        isActive: true,
        createdAt: new Date().toISOString(),
      };

      // Receive +10 at remote warehouse
      serverInventory.recordMovement(
        { movementType: 'receipt', productId: sProd.id, warehouseId: sRemoteId, quantity: 10, movementDate: today, note: 'رسید انبار دور' },
        sActor,
        '127.0.0.1',
        true
      );
      // Transfer 4 from remote warehouse -> shop
      serverInventory.recordMovement(
        {
          movementType: 'transfer',
          productId: sProd.id,
          warehouseId: sRemoteId,
          targetWarehouseId: sShopId,
          quantity: 4,
          movementDate: today,
          note: 'انتقال به فروشگاه',
        },
        sActor,
        '127.0.0.1',
        true
      );
      // Update retail price online
      serverProducts.update(
        sProd.id,
        {
          sku: sProd.sku,
          name: sProd.name,
          categoryId: sProd.categoryId,
          brand: sProd.brand,
          model: sProd.model,
          color: sProd.color,
          unit: sProd.unit,
          secondaryUnit: sProd.secondaryUnit,
          secondaryUnitRatio: sProd.secondaryUnitRatio,
          retailPriceRial: 12_500_000,
          colleaguePriceRial: sProd.colleaguePriceRial,
          installerPriceRial: sProd.installerPriceRial,
          minStock: sProd.minStock,
          maxStock: sProd.maxStock,
          warrantyMonths: sProd.warrantyMonths,
          tracksSerial: sProd.tracksSerial,
          isActive: sProd.isActive,
          description: 'بروزرسانی شده از پنل آنلاین',
          barcodes: [],
          specs: [],
        },
        sActor,
        '127.0.0.1',
        true
      );
    });

    // 3. Shop reconnects -> automatic bidirectional sync!
    const convergeSync = await localEventSync.syncNow();
    expect(convergeSync.ok).toBe(true);
    expect(convergeSync.failed).toBe(0);
    expect(convergeSync.pushed).toBeGreaterThanOrEqual(1);
    expect(convergeSync.applied).toBeGreaterThanOrEqual(4); // receipt + transfer_out + transfer_in + product update

    // 4. Verify EXACT real stock convergence on BOTH Local and Server:
    //    SHOP-01:   10 - 2 + 4  = 12
    //    WH-REMOTE:  5 + 10 - 4 = 11
    //    TOTAL:                  23
    expect(localInventoryRepo.getProductStockInWarehouse(product.id, shopWh.id)).toBe(12);
    expect(localInventoryRepo.getProductStockInWarehouse(product.id, remoteWh.id)).toBe(11);
    expect(localInventoryRepo.getProductTotalStock(product.id)).toBe(23);

    // Verify online price & description propagated cleanly back to Local
    const localProdAfter = localProductsRepo.findById(product.id, true)!;
    expect(localProdAfter.retailPriceRial).toBe(12_500_000);
    expect(localProdAfter.description).toBe('بروزرسانی شده از پنل آنلاین');

    // Verify Server matches Local identically
    runWithStoreDb(storeRow.slug, serverStoreDbPath, () => {
      const sDb = serverGetDb();
      const sProdId = (sDb.prepare("SELECT id FROM products WHERE sku = 'SKU-SYNC-001'").get() as { id: number }).id;
      const sShopId = (sDb.prepare("SELECT id FROM warehouses WHERE code = 'SHOP-01'").get() as { id: number }).id;
      const sRemoteId = (sDb.prepare("SELECT id FROM warehouses WHERE code = 'WH-REMOTE'").get() as { id: number }).id;
      expect(serverInvRepo.getProductStockInWarehouse(sProdId, sShopId, sDb)).toBe(12);
      expect(serverInvRepo.getProductStockInWarehouse(sProdId, sRemoteId, sDb)).toBe(11);
      expect(serverInvRepo.getProductTotalStock(sProdId, sDb)).toBe(23);
    });

    // 5. Idempotency: running syncNow again must NOT double-apply anything
    const repeatSync = await localEventSync.syncNow();
    expect(repeatSync.ok).toBe(true);
    expect(repeatSync.pushed).toBe(0);
    expect(repeatSync.applied).toBe(0);
    expect(localInventoryRepo.getProductTotalStock(product.id)).toBe(23);
  });

  it('propagates license suspension immediately to Local validation and blocks offline grace', async () => {
    centralServiceRef.updateStoreLicense(storeA.id, { action: 'suspend', note: 'e2e suspend test' }, ownerObj, '127.0.0.1');
    try {
      const res = await localRegService.validateLicenseOnline(adminActor, '127.0.0.1');
      expect(res.online).toBe(true);
      expect(res.info.licenseStatus).toBe('SUSPENDED');
      expect(res.info.offlinePolicyAllowed).toBe(false);
    } finally {
      centralServiceRef.updateStoreLicense(storeA.id, { action: 'activate', note: 'e2e restore test' }, ownerObj, '127.0.0.1');
    }
    const restored = await localRegService.validateLicenseOnline(adminActor, '127.0.0.1');
    expect(restored.info.licenseStatus).toBe('ACTIVE');
    expect(restored.info.offlinePolicyAllowed).toBe(true);
  });

  it('enforces store_id immutability, device replacement without PK collision, and clean deactivation', async () => {
    const before = localRegService.getPublicInfo();
    const oldDeviceId = before.deviceId!;

    // 1. Reactivating with another store's license key is rejected with 409 STORE_ID_MISMATCH
    await expect(
      localRegService.reactivateOrReplaceDevice(
        { licenseKey: storeB.licenseKey, deviceName: 'Wrong-PC', replaceDeviceId: oldDeviceId },
        adminActor,
        '127.0.0.1'
      )
    ).rejects.toMatchObject({ status: 409, code: 'STORE_ID_MISMATCH' });

    // 2. Reactivating with valid key & replaceDeviceId deactivates old device and issues new device_id
    const reactivated = await localRegService.reactivateOrReplaceDevice(
      { licenseKey: storeA.licenseKey, deviceName: 'Replaced-POS', replaceDeviceId: oldDeviceId },
      adminActor,
      '127.0.0.1'
    );
    expect(reactivated.storeId).toBe(storeA.storeUuid);
    expect(reactivated.deviceId).not.toBe(oldDeviceId);
    expect(reactivated.registrationStatus).toBe('REGISTERED');

    const devices = centralServiceRef.listStoreDevices(storeA.id);
    expect(devices.find((d) => d.deviceId === oldDeviceId)?.isActive).toBe(false);
    expect(devices.find((d) => d.deviceId === reactivated.deviceId)?.isActive).toBe(true);

    // 3. Enforce max_devices limit on store B (maxDevices = 1)
    const bAct1 = await localRegClient.activateLicense({
      license_key: storeB.licenseKey,
      machine_id: crypto.randomUUID(),
      app_version: '1.0.0',
      platform: 'linux',
      node_version: process.version,
    });
    const bMachine1 = crypto.randomUUID();
    const bActFor1 = await localRegClient.activateLicense({
      license_key: storeB.licenseKey,
      machine_id: bMachine1,
      app_version: '1.0.0',
      platform: 'linux',
      node_version: process.version,
    });
    const bEnr1 = await localRegClient.enrollDevice({
      store_id: bActFor1.store_id,
      machine_id: bMachine1,
      device_name: 'Beta-PC-1',
      app_version: '1.0.0',
      enrollment_token: bActFor1.enrollment_token,
    });
    await localRegClient.setupRemoteAdmin({
      store_id: bActFor1.store_id,
      machine_id: bMachine1,
      device_id: bEnr1.device_id,
      enrollment_token: bActFor1.enrollment_token,
      username: 'beta_admin',
      password: 'BetaPassword!99',
      mode: 'associate',
    });
    expect(bAct1.store_id).toBe(storeB.storeUuid);

    const bMachine2 = crypto.randomUUID();
    const bAct2 = await localRegClient.activateLicense({
      license_key: storeB.licenseKey,
      machine_id: bMachine2,
      app_version: '1.0.0',
      platform: 'linux',
      node_version: process.version,
    });
    await expect(
      localRegClient.enrollDevice({
        store_id: bAct2.store_id,
        machine_id: bMachine2,
        device_name: 'Beta-PC-2',
        app_version: '1.0.0',
        enrollment_token: bAct2.enrollment_token,
      })
    ).rejects.toMatchObject({ status: 403, code: 'MAX_DEVICES_REACHED' });

    // Fresh reinstall reactivation with expected_store_id: null & replace_device_id: null must NOT fail Zod validation
    const freshAct = await localRegClient.reactivateDevice({
      license_key: storeA.licenseKey,
      expected_store_id: null,
      machine_id: crypto.randomUUID(),
      device_name: 'Fresh-PC',
      app_version: '1.0.0',
      replace_device_id: null,
    });
    expect(freshAct.store_id).toBe(storeA.storeUuid);
    expect(freshAct.registration_status).toBe('REGISTERED');

    // 4. Clean deactivation revokes token on central server while preserving store_id locally
    const activeTokenBefore = localRegService.getAuthenticatedCentralHeaders()!.Authorization.replace('Bearer ', '');
    const deactivated = await localRegService.deactivateDevice('انتقال به رایانه جدید', adminActor, '127.0.0.1');
    expect(deactivated.registrationStatus).toBe('DEACTIVATED');
    expect(deactivated.storeId).toBe(storeA.storeUuid);

    const statusAfter = await localRegClient.getRegistrationStatus(activeTokenBefore);
    expect(statusAfter.device_authorized).toBe(false);
    expect(statusAfter.license_status).toBe('REVOKED');
  });

  it('enforces 8-character minimum password for central store accounts matching setup rules', async () => {
    await expect(
      centralServiceRef.createStore(
        {
          name: 'Short Pass Store',
          slug: 'short-pass-store',
          adminUsername: 'shortadmin',
          adminFullName: 'Short Admin',
          adminPassword: '1234',
        },
        ownerObj,
        '127.0.0.1'
      )
    ).rejects.toThrow(/۸|8/);
  });
});
