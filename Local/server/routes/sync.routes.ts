import { Router } from 'express';
import {
  syncBatchInputSchema,
  syncCreateRestorePointSchema,
  syncRequestInputSchema,
  type SyncLogLevel,
  type SyncRequestStatus,
} from '../../shared/sync.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { AppError } from '../utils/errors.ts';
import { syncService } from '../services/sync.service.ts';
import { eventSyncService } from '../services/eventSync.service.ts';
import { backupService } from '../services/backup.service.ts';
import { syncRepo } from '../repositories/sync.repo.ts';

export const syncRouter = Router();

syncRouter.use(requireAuth);
syncRouter.use(requireRole('admin'));

// Sync Status (admin only)
syncRouter.get(
  '/status',
  asyncHandler((_req, res) => {
    res.json(syncService.getStatusSummary());
  })
);

// Two-way Event Sync (Local <-> Server live warehouse & catalog sync)
syncRouter.get(
  '/events/status',
  asyncHandler((_req, res) => {
    res.json(eventSyncService.getStatus());
  })
);

syncRouter.post(
  '/events/sync-now',
  asyncHandler(async (_req, res) => {
    const result = await eventSyncService.syncNow();
    res.json({ ...result, status: eventSyncService.getStatus() });
  })
);

syncRouter.post(
  '/events/retry-failed',
  asyncHandler(async (_req, res) => {
    const queued = eventSyncService.retryFailed();
    const result = await eventSyncService.syncNow();
    res.json({ ...result, queued, status: eventSyncService.getStatus() });
  })
);

// Transport-agnostic ingress for receiving a single sync request
syncRouter.post(
  '/requests',
  asyncHandler(async (req, res) => {
    const parsed = syncRequestInputSchema.parse(req.body);
    const autoProcess = req.body?.autoProcess !== false;
    const result = await syncService.enqueueBatch(
      {
        source: parsed.source || 'api',
        autoProcess,
        requests: [parsed],
      },
      req.user!
    );
    res.status(result.duplicates > 0 && result.accepted === 0 ? 200 : 201).json(result);
  })
);

// Transport-agnostic ingress for receiving a batch of sync requests
syncRouter.post(
  '/batches',
  asyncHandler(async (req, res) => {
    const parsed = syncBatchInputSchema.parse(req.body);
    const result = await syncService.enqueueBatch(
      {
        source: parsed.source,
        note: parsed.note,
        autoProcess: parsed.autoProcess,
        requests: parsed.requests,
      },
      req.user!
    );
    res.status(result.duplicates > 0 && result.accepted === 0 ? 200 : 201).json(result);
  })
);

// Trigger processing of pending requests immediately
syncRouter.post(
  '/process',
  asyncHandler(async (req, res) => {
    const batchId = typeof req.body?.batchId === 'string' && req.body.batchId.trim()
      ? req.body.batchId.trim()
      : undefined;
    const summary = await syncService.processPending({
      batchId,
      actor: req.user!,
      forceStaleRecovery: Boolean(req.body?.forceRecovery),
    });
    res.json(summary);
  })
);

// ============================================================
// ADVANCED SYNC MANAGEMENT (ADMIN ONLY)
// ============================================================

syncRouter.get(
  '/requests',
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['created_at', 'updated_at', 'status'],
      'created_at',
      'DESC',
      100
    );
    const rawStatus = String(req.query.status || '').toUpperCase();
    const validStatuses: SyncRequestStatus[] = [
      'PENDING',
      'PROCESSING',
      'SYNCED',
      'CONFLICT',
      'FAILED',
    ];
    const status = validStatuses.includes(rawStatus as SyncRequestStatus)
      ? (rawStatus as SyncRequestStatus)
      : undefined;
    const batchId = typeof req.query.batchId === 'string' && req.query.batchId.trim()
      ? req.query.batchId.trim()
      : undefined;
    const operationType =
      typeof req.query.operationType === 'string' && req.query.operationType.trim()
        ? req.query.operationType.trim()
        : undefined;

    res.json(syncService.listRequests(query, { status, batchId, operationType }));
  })
);

syncRouter.get(
  '/requests/:id',
  asyncHandler((req, res) => {
    res.json(syncService.getRequestDetail(req.params.id));
  })
);

syncRouter.post(
  '/requests/:id/retry',
  asyncHandler(async (req, res) => {
    const result = await syncService.retryRequest(req.params.id, req.user!);
    res.json(result);
  })
);

syncRouter.get(
  '/batches',
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['created_at'],
      'created_at',
      'DESC',
      100
    );
    res.json(syncService.listBatches(query));
  })
);

syncRouter.get(
  '/batches/:id',
  asyncHandler((req, res) => {
    res.json(syncService.getBatchDetail(req.params.id));
  })
);

syncRouter.get(
  '/history',
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['created_at'],
      'created_at',
      'DESC',
      100
    );
    const entityType =
      typeof req.query.entityType === 'string' && req.query.entityType.trim()
        ? req.query.entityType.trim()
        : undefined;
    const batchId =
      typeof req.query.batchId === 'string' && req.query.batchId.trim()
        ? req.query.batchId.trim()
        : undefined;
    res.json(syncService.listChangeHistory(query, { entityType, batchId }));
  })
);

syncRouter.post(
  '/history/:id/undo',
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه تغییر نامعتبر است.', 400);
    const result = syncService.undoChange(id, req.user!);
    res.json({ ok: true, ...result });
  })
);

syncRouter.get(
  '/restore-points',
  asyncHandler((_req, res) => {
    res.json({ items: syncService.listRestorePoints() });
  })
);

syncRouter.post(
  '/restore-points',
  asyncHandler(async (req, res) => {
    const parsed = syncCreateRestorePointSchema.parse(req.body ?? {});
    const created = await syncService.createRestorePoint({
      note: parsed.note,
      actor: req.user!,
    });
    res.status(201).json(created);
  })
);

syncRouter.post(
  '/restore-points/:id/verify',
  asyncHandler((req, res) => {
    const result = syncService.verifyRestorePoint(req.params.id);
    res.json(result);
  })
);

syncRouter.get(
  '/restore-points/:id/download',
  asyncHandler((req, res) => {
    const meta = syncRepo.findRestorePointById(req.params.id);
    const filename = meta
      ? meta.filename
      : req.params.id.startsWith('file:')
        ? req.params.id.slice(5)
        : req.params.id;
    const filePath = backupService.getBackupFilePath(filename);
    res.download(filePath, filename);
  })
);

syncRouter.post(
  '/restore-points/:id/restore',
  asyncHandler(async (req, res) => {
    const result = await syncService.restoreFromRestorePoint(
      req.params.id,
      req.user!,
      extractIp(req)
    );
    res.json({
      ok: true,
      filename: result.filename,
      message: 'بازیابی دیتابیس با موفقیت انجام شد. یک نسخه پشتیبان ایمنی پیش از بازیابی نیز ذخیره شد.',
    });
  })
);

syncRouter.get(
  '/logs',
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['created_at'],
      'created_at',
      'DESC',
      200
    );
    const rawLevel = String(req.query.level || '').toLowerCase();
    const level = (['info', 'warn', 'error'] as SyncLogLevel[]).includes(rawLevel as SyncLogLevel)
      ? (rawLevel as SyncLogLevel)
      : undefined;
    const batchId =
      typeof req.query.batchId === 'string' && req.query.batchId.trim()
        ? req.query.batchId.trim()
        : undefined;
    const requestUuid =
      typeof req.query.requestUuid === 'string' && req.query.requestUuid.trim()
        ? req.query.requestUuid.trim()
        : undefined;
    res.json(syncService.listLogs(query, { level, batchId, requestUuid }));
  })
);
