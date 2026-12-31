import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  SyncBatchDetailResponse,
  SyncChangeHistoryRecord,
  SyncEnqueueResult,
  SyncProcessSummary,
  SyncRequestRecord,
  SyncRestorePointRecord,
  SyncStatusSummary,
} from '../shared/sync.ts';
import type { PaginatedResult, Product } from '../shared/types.ts';

describe('Sync Management system integration tests', () => {
  let tmpDir = '';
  let backupDir = '';
  let server: Server | null = null;
  let baseUrl = '';
  let adminCookie = '';
  let cashierCookie = '';
  let closeDbFn: (() => void) | null = null;
  let getDbFn: typeof import('../server/db/index.ts')['getDb'] | null = null;
  let syncServiceRef: typeof import('../server/services/sync.service.ts')['syncService'] | null = null;

  async function api<T>(
    urlPath: string,
    opts: { method?: string; body?: unknown; cookie?: string } = {}
  ): Promise<{ status: number; json: T; headers: Headers }> {
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (opts.cookie) headers.Cookie = opts.cookie;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = (text ? JSON.parse(text) : undefined) as T;
    return { status: res.status, json, headers: res.headers };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-sync-test-'));
    backupDir = path.join(tmpDir, 'backups');
    process.env.DB_PATH = path.join(tmpDir, 'test.db');
    process.env.BACKUP_DIR = backupDir;
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
    process.env.SYNC_WORKER_DISABLED = 'true';

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { ensureDirectories } = await import('../server/config.ts');
    const { getDb, closeDb } = await import('../server/db/index.ts');
    const { attachOptionalUser, verifyCsrf } = await import('../server/middleware/auth.ts');
    const { errorHandler } = await import('../server/middleware/errorHandler.ts');
    const { authRouter } = await import('../server/routes/auth.routes.ts');
    const { usersRouter } = await import('../server/routes/users.routes.ts');
    const { productsRouter } = await import('../server/routes/products.routes.ts');
    const { syncRouter } = await import('../server/routes/sync.routes.ts');
    const { syncService } = await import('../server/services/sync.service.ts');
    const { DEFAULT_FEATURES } = await import('../shared/features.ts');

    closeDbFn = closeDb;
    getDbFn = getDb;
    syncServiceRef = syncService;

    ensureDirectories();
    getDb();

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use(cookieParser());
    app.use('/api', attachOptionalUser);
    app.use('/api', verifyCsrf);
    app.use('/api/auth', authRouter);
    app.use('/api/users', usersRouter);
    app.use('/api/products', productsRouter);
    app.use('/api/sync', syncRouter);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Setup admin user
    const setup = await api('/api/auth/setup', {
      method: 'POST',
      body: {
        shopName: 'فروشگاه تست همگام‌سازی',
        username: 'admin',
        fullName: 'مدیر سیستم',
        password: '1234',
        seedSampleData: false,
        features: { ...DEFAULT_FEATURES },
      },
    });
    expect(setup.status).toBe(201);
    adminCookie = (setup.headers.get('set-cookie') || '').split(';')[0];

    // Create cashier user for RBAC & non-admin sync status verification
    const cashier = await api('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        username: 'cashier1',
        fullName: 'صندوقدار',
        password: '1234',
        role: 'cashier',
        isActive: true,
      },
    });
    expect(cashier.status).toBe(201);

    const loginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'cashier1', password: '1234' },
    });
    expect(loginCashier.status).toBe(200);
    cashierCookie = (loginCashier.headers.get('set-cookie') || '').split(';')[0];
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (closeDbFn) closeDbFn();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('1) receives and automatically applies a valid CREATE_PRODUCT request', async () => {
    const reqUuid = crypto.randomUUID();
    const res = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        id: reqUuid,
        operationType: 'CREATE_PRODUCT',
        source: 'test-client',
        payload: {
          sku: 'SYNC-P-001',
          name: 'هود مخفی اخوان تست',
          barcode: '6261111000001',
          retailPriceRial: 15_000_000,
          brand: 'اخوان',
        },
      },
    });

    expect(res.status).toBe(201);
    expect(res.json.accepted).toBe(1);
    expect(res.json.duplicates).toBe(0);
    expect(res.json.processed?.syncedCount).toBe(1);

    const reqDetail = await api<SyncRequestRecord>(`/api/sync/requests/${reqUuid}`, {
      cookie: adminCookie,
    });
    expect(reqDetail.status).toBe(200);
    expect(reqDetail.json.status).toBe('SYNCED');
    expect(reqDetail.json.entityId).toBeTruthy();

    // Verify product actually exists via normal products endpoint
    const products = await api<PaginatedResult<Product>>('/api/products?search=SYNC-P-001', {
      cookie: adminCookie,
    });
    expect(products.status).toBe(200);
    expect(products.json.total).toBe(1);
    expect(products.json.items[0].name).toBe('هود مخفی اخوان تست');
    expect(products.json.items[0].primaryBarcode).toBe('6261111000001');
  });

  it('2) prevents re-execution of duplicate request UUIDs (idempotency)', async () => {
    const duplicateUuid = crypto.randomUUID();

    const first = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        id: duplicateUuid,
        operationType: 'CREATE_PRODUCT',
        payload: {
          sku: 'SYNC-IDEMP-001',
          name: 'کالای یکتا برای تست تکرار',
          barcode: '6261111000002',
          retailPriceRial: 5_000_000,
        },
      },
    });
    expect(first.status).toBe(201);
    expect(first.json.accepted).toBe(1);
    expect(first.json.processed?.syncedCount).toBe(1);

    // Send exact same UUID again
    const second = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        id: duplicateUuid,
        operationType: 'CREATE_PRODUCT',
        payload: {
          sku: 'SYNC-IDEMP-001',
          name: 'کالای یکتا برای تست تکرار',
          barcode: '6261111000002',
          retailPriceRial: 5_000_000,
        },
      },
    });
    expect(second.status).toBe(200);
    expect(second.json.accepted).toBe(0);
    expect(second.json.duplicates).toBe(1);
    expect(second.json.items[0].status).toBe('SYNCED');
    expect(second.json.items[0].duplicate).toBe(true);

    const products = await api<PaginatedResult<Product>>('/api/products?search=SYNC-IDEMP-001', {
      cookie: adminCookie,
    });
    expect(products.json.total).toBe(1);
  });

  it('3) marks duplicate barcode as CONFLICT without overwriting existing product', async () => {
    const conflictUuid = crypto.randomUUID();
    const res = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        id: conflictUuid,
        operationType: 'CREATE_PRODUCT',
        payload: {
          sku: 'SYNC-CONFLICT-001',
          name: 'کالای متعارض بارکد',
          barcode: '6261111000001', // Same barcode as SYNC-P-001
          retailPriceRial: 99_000_000,
        },
      },
    });

    expect(res.status).toBe(201);
    expect(res.json.processed?.conflictCount).toBe(1);

    const reqDetail = await api<SyncRequestRecord>(`/api/sync/requests/${conflictUuid}`, {
      cookie: adminCookie,
    });
    expect(reqDetail.json.status).toBe('CONFLICT');
    expect(reqDetail.json.errorCode).toBe('DUPLICATE_BARCODE');
    expect(reqDetail.json.conflictDetailsJson).toContain('6261111000001');

    // Original product must remain intact
    const orig = await api<PaginatedResult<Product>>('/api/products?search=SYNC-P-001', {
      cookie: adminCookie,
    });
    expect(orig.json.items[0].name).toBe('هود مخفی اخوان تست');
    expect(orig.json.items[0].retailPriceRial).toBe(15_000_000);
  });

  it('4) marks incomplete/invalid payload as FAILED permanently (non-retryable)', async () => {
    const badUuid = crypto.randomUUID();
    const res = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        id: badUuid,
        operationType: 'CREATE_PRODUCT',
        payload: {
          // Missing required sku and name
          retailPriceRial: -500,
        },
      },
    });

    expect(res.status).toBe(201);
    expect(res.json.processed?.failedCount).toBe(1);

    const reqDetail = await api<SyncRequestRecord>(`/api/sync/requests/${badUuid}`, {
      cookie: adminCookie,
    });
    expect(reqDetail.json.status).toBe('FAILED');
    expect(reqDetail.json.errorCode).toBe('VALIDATION_ERROR');
    expect(reqDetail.json.isRetryable).toBe(false);
  });

  it('5 & 6) processes a multi-request batch and creates a verified Restore Point before applying it', async () => {
    const batchRes = await api<SyncEnqueueResult>('/api/sync/batches', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        source: 'batch-test',
        note: 'دسته ترکیبی تست',
        autoProcess: true,
        requests: [
          {
            operationType: 'CREATE_PRODUCT',
            payload: {
              sku: 'BATCH-OK-1',
              name: 'سینک ظرفشویی تست ۱',
              barcode: '6262222000001',
              retailPriceRial: 10_000_000,
            },
          },
          {
            operationType: 'CREATE_PRODUCT',
            payload: {
              sku: 'BATCH-OK-2',
              name: 'سینک ظرفشویی تست ۲',
              barcode: '6262222000002',
              retailPriceRial: 12_000_000,
            },
          },
          {
            operationType: 'CREATE_PRODUCT',
            payload: {
              sku: 'BATCH-CONFLICT-1',
              name: 'تعارض درون دسته',
              barcode: '6261111000001', // duplicate of SYNC-P-001
              retailPriceRial: 2_000_000,
            },
          },
          {
            operationType: 'CREATE_PRODUCT',
            payload: {
              sku: '',
              name: 'ا', // too short
            },
          },
        ],
      },
    });

    expect(batchRes.status).toBe(201);
    expect(batchRes.json.accepted).toBe(4);
    expect(batchRes.json.processed?.syncedCount).toBe(2);
    expect(batchRes.json.processed?.conflictCount).toBe(1);
    expect(batchRes.json.processed?.failedCount).toBe(1);
    expect(batchRes.json.processed?.restorePointId).toBeTruthy();

    // Verify batch detail links to a verified restore point file on disk
    const detail = await api<SyncBatchDetailResponse>(`/api/sync/batches/${batchRes.json.batchId}`, {
      cookie: adminCookie,
    });
    expect(detail.status).toBe(200);
    expect(detail.json.batch.status).toBe('COMPLETED_WITH_ERRORS');
    expect(detail.json.batch.totalCount).toBe(4);
    expect(detail.json.batch.syncedCount).toBe(2);
    expect(detail.json.batch.conflictCount).toBe(1);
    expect(detail.json.batch.failedCount).toBe(1);
    expect(detail.json.restorePoint).not.toBeNull();
    expect(detail.json.restorePoint?.integrityStatus).toBe('ok');
    expect(detail.json.restorePoint?.fileExists).toBe(true);
    expect(
      fs.existsSync(path.join(backupDir, detail.json.restorePoint!.filename))
    ).toBe(true);
  });

  it('7) restores database cleanly from a Restore Point and creates a pre-restore safety backup', async () => {
    // Take a manual restore point BEFORE adding a temporary product
    const rpRes = await api<SyncRestorePointRecord>('/api/sync/restore-points', {
      method: 'POST',
      cookie: adminCookie,
      body: { note: 'نقطه پیش از افزودن کالای موقت' },
    });
    expect(rpRes.status).toBe(201);
    expect(rpRes.json.integrityStatus).toBe('ok');

    // Add a product via normal endpoint AFTER the restore point
    const tempProd = await api<Product>('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        sku: 'BEFORE-RESTORE-TEMP',
        name: 'کالای بعد از نقطه بازیابی',
        retailPriceRial: 7_000_000,
      },
    });
    expect(tempProd.status).toBe(201);

    // Confirm it exists now
    const checkBefore = await api<PaginatedResult<Product>>(
      '/api/products?search=BEFORE-RESTORE-TEMP',
      { cookie: adminCookie }
    );
    expect(checkBefore.json.total).toBe(1);

    // Restore from the restore point
    const restoreRes = await api<{ ok: boolean }>(`/api/sync/restore-points/${rpRes.json.id}/restore`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.json.ok).toBe(true);

    // Product created after the restore point must no longer exist
    const checkAfter = await api<PaginatedResult<Product>>(
      '/api/products?search=BEFORE-RESTORE-TEMP',
      { cookie: adminCookie }
    );
    expect(checkAfter.json.total).toBe(0);

    // Safety pre-restore backup file must exist on disk
    const backupsOnDisk = fs.readdirSync(backupDir);
    expect(backupsOnDisk.some((f) => f.includes('-pre-restore-'))).toBe(true);

    // Post-restore log entry should exist in restored DB
    const logs = await api<PaginatedResult<{ event: string }>>('/api/sync/logs?search=database_restored', {
      cookie: adminCookie,
    });
    expect(logs.json.total).toBeGreaterThanOrEqual(1);
  });

  it('8) recovers stale PROCESSING requests accurately after simulated disconnect/crash', async () => {
    const db = getDbFn!();
    const now = new Date().toISOString();

    // Case A: Interrupted AFTER commit into sync_processed_ids (must become SYNCED, not re-run)
    const alreadyDoneUuid = crypto.randomUUID();
    db.prepare(
      `INSERT INTO sync_processed_ids (request_uuid, operation_type, entity_type, entity_id, result_json, processed_at)
       VALUES (?, 'CREATE_PRODUCT', 'product', '9999', ?, ?)`
    ).run(alreadyDoneUuid, JSON.stringify({ productId: 9999, recovered: true }), now);

    db.prepare(
      `INSERT INTO sync_requests (
         id, operation_type, entity_type, payload_json, status, attempt_count, max_attempts,
         source, created_at, started_at, updated_at
       ) VALUES (?, 'CREATE_PRODUCT', 'product', ?, 'PROCESSING', 1, 3, 'crash-test', ?, ?, ?)`
    ).run(
      alreadyDoneUuid,
      JSON.stringify({ sku: 'CRASH-ALREADY-DONE', name: 'نباید دوباره ساخته شود' }),
      now,
      now,
      now
    );

    // Case B: Interrupted BEFORE commit (not in sync_processed_ids -> must requeue and execute once)
    const needsRequeueUuid = crypto.randomUUID();
    db.prepare(
      `INSERT INTO sync_requests (
         id, operation_type, entity_type, payload_json, status, attempt_count, max_attempts,
         source, created_at, started_at, updated_at
       ) VALUES (?, 'CREATE_PRODUCT', 'product', ?, 'PROCESSING', 1, 3, 'crash-test', ?, ?, ?)`
    ).run(
      needsRequeueUuid,
      JSON.stringify({
        sku: 'CRASH-RECOVER-OK',
        name: 'بازیابی پس از قطع ارتباط',
        barcode: '6263333000001',
        retailPriceRial: 3_000_000,
      }),
      now,
      now,
      now
    );

    const processRes = await api<SyncProcessSummary>('/api/sync/process', {
      method: 'POST',
      cookie: adminCookie,
      body: { forceRecovery: true },
    });
    expect(processRes.status).toBe(200);
    expect(processRes.json.recoveredCount).toBe(2);

    const recA = await api<SyncRequestRecord>(`/api/sync/requests/${alreadyDoneUuid}`, {
      cookie: adminCookie,
    });
    expect(recA.json.status).toBe('SYNCED');
    // Confirm it did NOT insert a duplicate/new product for Case A
    const prodA = await api<PaginatedResult<Product>>('/api/products?search=CRASH-ALREADY-DONE', {
      cookie: adminCookie,
    });
    expect(prodA.json.total).toBe(0);

    const recB = await api<SyncRequestRecord>(`/api/sync/requests/${needsRequeueUuid}`, {
      cookie: adminCookie,
    });
    expect(recB.json.status).toBe('SYNCED');
    const prodB = await api<PaginatedResult<Product>>('/api/products?search=CRASH-RECOVER-OK', {
      cookie: adminCookie,
    });
    expect(prodB.json.total).toBe(1);
  });

  it('9) keeps normal shop operations working even with sync errors, enforces RBAC, and supports single-change Undo', async () => {
    // Trigger a failing unsupported operation + a transient failure simulation
    const badOp = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        operationType: 'UNKNOWN_OP_XYZ',
        payload: { foo: 'bar' },
      },
    });
    expect(badOp.status).toBe(201);
    expect(badOp.json.processed?.failedCount).toBe(1);

    // Normal product creation & listing continue to work without issue
    const normalProd = await api<Product>('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        sku: 'LOCAL-NORMAL-001',
        name: 'فروش و عملیات عادی محلی',
        retailPriceRial: 8_500_000,
      },
    });
    expect(normalProd.status).toBe(201);

    // Cashier CANNOT access any /api/sync/* endpoint (admin-only)
    const cashierStatus = await api<SyncStatusSummary>('/api/sync/status', {
      cookie: cashierCookie,
    });
    expect(cashierStatus.status).toBe(403);

    const cashierRequests = await api('/api/sync/requests', { cookie: cashierCookie });
    expect(cashierRequests.status).toBe(403);

    const cashierRestorePoints = await api('/api/sync/restore-points', { cookie: cashierCookie });
    expect(cashierRestorePoints.status).toBe(403);

    // Admin can still read status summary normally
    const adminStatus = await api<SyncStatusSummary>('/api/sync/status', {
      cookie: adminCookie,
    });
    expect(adminStatus.status).toBe(200);
    expect(adminStatus.json.failedCount).toBeGreaterThanOrEqual(1);

    // Single-change Undo for a synced CREATE_PRODUCT
    const undoTarget = await api<SyncEnqueueResult>('/api/sync/requests', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        operationType: 'CREATE_PRODUCT',
        payload: {
          sku: 'UNDO-ME-001',
          name: 'کالای قابل بازگردانی تکی',
          barcode: '6264444000001',
          retailPriceRial: 4_000_000,
        },
      },
    });
    expect(undoTarget.json.processed?.syncedCount).toBe(1);

    const historyRes = await api<PaginatedResult<SyncChangeHistoryRecord>>(
      '/api/sync/history?search=UNDO-ME-001',
      { cookie: adminCookie }
    );
    expect(historyRes.json.total).toBe(1);
    const changeId = historyRes.json.items[0].id;

    const undoRes = await api<{ ok: boolean }>(`/api/sync/history/${changeId}/undo`, {
      method: 'POST',
      cookie: adminCookie,
    });
    expect(undoRes.status).toBe(200);
    expect(undoRes.json.ok).toBe(true);

    const afterUndo = await api<PaginatedResult<Product>>('/api/products?search=UNDO-ME-001', {
      cookie: adminCookie,
    });
    expect(afterUndo.json.total).toBe(0);

    // Transient error retries cleanly
    const transientRes = await syncServiceRef!.enqueueBatch(
      {
        source: 'transient-test',
        autoProcess: false,
        requests: [
          {
            operationType: 'CREATE_PRODUCT',
            maxAttempts: 2,
            payload: {
              sku: 'TRANSIENT-OK-1',
              name: 'کالای بازیابی‌شده پس از خطای موقت',
              retailPriceRial: 1_000_000,
            },
          },
        ],
      },
      null
    );
    const reqId = transientRes.items[0].id;
    const firstTry = syncServiceRef!.processSingleRequest(reqId, null, () => {
      throw new Error('SQLITE_BUSY: database is locked');
    });
    expect(firstTry).toBe('RETRY');

    const db = getDbFn!();
    db.prepare('UPDATE sync_requests SET next_retry_at = NULL WHERE id = ?').run(reqId);
    const secondTry = syncServiceRef!.processSingleRequest(reqId, null);
    expect(secondTry).toBe('SYNCED');
  });
});
