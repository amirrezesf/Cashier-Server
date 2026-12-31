import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from '../config.ts';
import { withTransaction } from '../db/index.ts';
import { syncRepo } from '../repositories/sync.repo.ts';
import { backupService } from './backup.service.ts';
import { registrationService } from './registration.service.ts';
import { logAudit } from './audit.service.ts';
import {
  getSyncHandler,
  listSupportedSyncOperations,
  SyncConflictError,
  SyncPermanentError,
  SyncTransientError,
} from './syncHandlers.ts';
import { AppError } from '../utils/errors.ts';
import type { ListQuery } from '../utils/query.ts';
import type { AuthUser, PaginatedResult } from '../../shared/types.ts';
import type {
  SyncBatchDetailResponse,
  SyncBatchRecord,
  SyncChangeHistoryRecord,
  SyncEnqueueItemResult,
  SyncEnqueueResult,
  SyncLogLevel,
  SyncLogRecord,
  SyncProcessSummary,
  SyncRequestRecord,
  SyncRequestStatus,
  SyncRestorePointRecord,
  SyncStatusSummary,
} from '../../shared/sync.ts';

export interface EnqueueRequestInput {
  id?: string;
  operationType: string;
  payload: Record<string, unknown>;
  recordVersion?: number | null;
  source?: string;
  maxAttempts?: number;
}

let isWorkerRunning = false;

function isTransientError(err: unknown): boolean {
  if (err instanceof SyncTransientError) return true;
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return (
    msg.includes('sqlite_busy') ||
    msg.includes('database is locked') ||
    msg.includes('sqlite_locked') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('eio')
  );
}

function computeBackoffIso(attemptCount: number): string {
  const baseMs = Math.min(60_000, 2_000 * Math.pow(2, Math.max(0, attemptCount - 1)));
  return new Date(Date.now() + baseMs).toISOString();
}

export const syncService = {
  /**
   * Transport-agnostic entry point to enqueue one or more sync requests.
   * Deduplicates by UUID immediately against both sync_processed_ids and sync_requests.
   */
  async enqueueBatch(
    input: {
      source?: string;
      note?: string;
      autoProcess?: boolean;
      requests: EnqueueRequestInput[];
    },
    actor: AuthUser | null
  ): Promise<SyncEnqueueResult> {
    const batchId = crypto.randomUUID();
    const source = input.source || 'api';
    const note = input.note || '';

    const { accepted, duplicates, items, needsBatch } = withTransaction((db) => {
      const results: SyncEnqueueItemResult[] = [];
      let acceptedCount = 0;
      let duplicateCount = 0;
      let batchCreated = false;

      const ensureBatch = () => {
        if (!batchCreated) {
          syncRepo.createBatch(
            {
              id: batchId,
              source,
              note,
              totalCount: 0,
              createdBy: actor?.id ?? null,
              createdByName: actor?.fullName ?? null,
            },
            db
          );
          batchCreated = true;
        }
      };

      for (const req of input.requests) {
        const requestId = req.id || crypto.randomUUID();
        const existingProcessed = syncRepo.findProcessedId(requestId, db);
        if (existingProcessed) {
          duplicateCount += 1;
          results.push({
            id: requestId,
            status: 'SYNCED',
            duplicate: true,
            message: 'این درخواست قبلاً با موفقیت پردازش شده و دوباره اجرا نشد.',
          });
          syncRepo.insertLog(
            {
              level: 'info',
              event: 'duplicate_skipped',
              requestUuid: requestId,
              message: `درخواست تکراری (${requestId}) نادیده گرفته شد.`,
            },
            db
          );
          continue;
        }

        const existingReq = syncRepo.findRequestById(requestId, db);
        if (existingReq) {
          duplicateCount += 1;
          results.push({
            id: requestId,
            status: existingReq.status,
            duplicate: true,
            message: 'این شناسه درخواست قبلاً در صف ثبت شده است.',
          });
          syncRepo.insertLog(
            {
              level: 'info',
              event: 'duplicate_skipped',
              batchId: existingReq.batchId,
              requestUuid: requestId,
              message: `درخواست با شناسه تکراری (${requestId}) قبلاً در صف وجود داشت.`,
            },
            db
          );
          continue;
        }

        ensureBatch();
        const handler = getSyncHandler(req.operationType);
        syncRepo.insertRequest(
          {
            id: requestId,
            batchId,
            operationType: req.operationType,
            entityType: handler?.entityType || 'unknown',
            recordVersion: req.recordVersion ?? null,
            payloadJson: JSON.stringify(req.payload ?? {}),
            source: req.source || source,
            maxAttempts: req.maxAttempts ?? 3,
            createdBy: actor?.id ?? null,
            createdByName: actor?.fullName ?? null,
          },
          db
        );
        acceptedCount += 1;
        results.push({
          id: requestId,
          status: 'PENDING',
          duplicate: false,
        });
      }

      if (batchCreated) {
        const identity = registrationService.getSyncIdentity();
        syncRepo.recalculateBatchStats(batchId, db);
        syncRepo.insertLog(
          {
            level: 'info',
            event: 'batch_enqueued',
            batchId,
            message: `دسته جدید با ${acceptedCount} درخواست ثبت شد (${duplicateCount} مورد تکراری رد شد).`,
            details: {
              source,
              note,
              accepted: acceptedCount,
              duplicates: duplicateCount,
              storeId: identity.storeId,
              machineId: identity.machineId,
              deviceId: identity.deviceId,
            },
          },
          db
        );
      }

      return {
        accepted: acceptedCount,
        duplicates: duplicateCount,
        items: results,
        needsBatch: batchCreated,
      };
    });

    let processed: SyncProcessSummary | undefined;
    if (needsBatch && input.autoProcess !== false) {
      processed = await this.processPending({ batchId, actor });
    }

    return {
      batchId: needsBatch ? batchId : '',
      accepted,
      duplicates,
      items,
      processed,
    };
  },

  /**
   * Detects requests left in PROCESSING after a crash or disconnect.
   * Checks sync_processed_ids to determine the true state rather than blindly re-running.
   */
  recoverStaleProcessing(options: { forceAll?: boolean } = {}): number {
    const thresholdIso = options.forceAll
      ? null
      : new Date(Date.now() - config.syncStaleProcessingMs).toISOString();

    return withTransaction((db) => {
      const stale = syncRepo.listStaleProcessing(thresholdIso, db);
      const touchedBatches = new Set<string>();

      for (const req of stale) {
        const processed = syncRepo.findProcessedId(req.id, db);
        if (processed) {
          let parsedResult: unknown = null;
          try {
            parsedResult = processed.resultJson ? JSON.parse(processed.resultJson) : null;
          } catch {
            parsedResult = null;
          }
          syncRepo.markRequestSynced(
            req.id,
            {
              entityType: processed.entityType,
              entityId: processed.entityId,
              result: parsedResult,
            },
            db
          );
          syncRepo.insertLog(
            {
              level: 'warn',
              event: 'recovery_marked_synced',
              batchId: req.batchId,
              requestUuid: req.id,
              message: `درخواست ناتمام (${req.id}) پس از بررسی شناسه پردازش‌شده به وضعیت اعمال‌شده اصلاح شد.`,
            },
            db
          );
        } else {
          syncRepo.rescheduleRequestPending(
            req.id,
            {
              errorCode: 'INTERRUPTED_RECOVERY',
              errorMessage: 'پردازش قبلی قطع شده بود؛ درخواست برای اجرای ایمن مجدد به صف بازگشت.',
              nextRetryAt: null,
              isRetryable: true,
            },
            db
          );
          syncRepo.insertLog(
            {
              level: 'warn',
              event: 'recovery_requeued',
              batchId: req.batchId,
              requestUuid: req.id,
              message: `درخواست قطع‌شده (${req.id}) برای پردازش ایمن مجدد به وضعیت در انتظار بازگردانده شد.`,
            },
            db
          );
        }
        if (req.batchId) touchedBatches.add(req.batchId);
      }

      for (const bId of touchedBatches) {
        syncRepo.recalculateBatchStats(bId, db);
      }
      return stale.length;
    });
  },

  /**
   * Creates an online SQLite restore point before applying a sync batch.
   * Verifies backup integrity and prunes older restore points according to retention config.
   */
  async createRestorePoint(options: {
    batchId?: string | null;
    note?: string;
    actor?: AuthUser | null;
  }): Promise<SyncRestorePointRecord> {
    const backup = await backupService.createBackup('restore-point', {
      batchId: options.batchId || undefined,
    });
    const verification = backupService.verifyBackup(backup.filename);
    const id = crypto.randomUUID();
    const note =
      options.note ||
      (options.batchId
        ? `نقطه بازیابی خودکار پیش از اعمال دسته ${options.batchId.slice(0, 8)}`
        : 'نقطه بازیابی دستی');

    const record = withTransaction((db) => {
      const rp = syncRepo.insertRestorePoint(
        {
          id,
          batchId: options.batchId ?? null,
          filename: backup.filename,
          sizeBytes: verification.sizeBytes,
          integrityStatus: verification.ok ? 'ok' : 'failed',
          integrityMessage: verification.message,
          note,
          createdBy: options.actor?.id ?? null,
          createdByName: options.actor?.fullName ?? null,
        },
        db
      );

      if (options.batchId) {
        syncRepo.setBatchRestorePoint(options.batchId, rp.id, db);
      }

      // Sync DB metadata with pruned files on disk
      const existingOnDisk = new Set(
        backupService
          .listBackups()
          .filter((b) => b.kind === 'restore-point')
          .map((b) => b.filename)
      );
      const allDbRows = syncRepo.listRestorePointRows(db);
      const deletedMissing = allDbRows
        .filter((r) => !existingOnDisk.has(r.filename))
        .map((r) => r.filename);
      if (deletedMissing.length > 0) {
        syncRepo.deleteRestorePointsByFilenames(deletedMissing, db);
      }

      syncRepo.insertLog(
        {
          level: verification.ok ? 'info' : 'error',
          event: 'restore_point_created',
          batchId: options.batchId ?? null,
          message: verification.ok
            ? `نقطه بازیابی «${backup.filename}» ایجاد و سلامت آن تأیید شد.`
            : `نقطه بازیابی «${backup.filename}» ایجاد شد اما بررسی سلامت آن ناموفق بود: ${verification.message}`,
          details: { restorePointId: rp.id, sizeBytes: verification.sizeBytes, ok: verification.ok },
        },
        db
      );

      logAudit(
        {
          actor: options.actor ?? null,
          action: 'create',
          entityType: 'backup',
          entityId: rp.filename,
          after: { restorePointId: rp.id, batchId: options.batchId ?? null, integrityOk: verification.ok },
          ipAddress: 'sync',
        },
        db
      );

      return rp;
    });

    if (!verification.ok) {
      throw new AppError(
        `ایجاد نقطه بازیابی سالم ناموفق بود: ${verification.message}`,
        500,
        'RESTORE_POINT_INVALID'
      );
    }

    return {
      ...record,
      kind: 'restore-point',
      fileExists: true,
    };
  },

  /**
   * Processes due pending requests. Never throws for individual request errors.
   * Creates an automatic Restore Point before applying each batch.
   */
  async processPending(
    options: {
      batchId?: string;
      actor?: AuthUser | null;
      forceStaleRecovery?: boolean;
      limit?: number;
      /**
       * Optional hook used by tests to simulate transient or runtime failures.
       */
      _debugExecuteOverride?: (req: SyncRequestRecord) => void;
    } = {}
  ): Promise<SyncProcessSummary> {
    const recoveredCount = this.recoverStaleProcessing({
      forceAll: options.forceStaleRecovery,
    });

    const due = syncRepo.listDuePendingRequests({
      batchId: options.batchId,
      limit: options.limit ?? 200,
    });

    const summary: SyncProcessSummary = {
      recoveredCount,
      processedCount: 0,
      syncedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      retriedCount: 0,
      batchId: options.batchId ?? null,
      restorePointId: null,
    };

    if (due.length === 0) return summary;

    // Group by batch so each batch gets its own Restore Point before any mutation
    const batchGroups = new Map<string, SyncRequestRecord[]>();
    for (const req of due) {
      const key = req.batchId || `auto-${crypto.randomUUID().slice(0, 8)}`;
      const list = batchGroups.get(key) || [];
      list.push(req);
      batchGroups.set(key, list);
    }

    for (const [groupKey, requests] of batchGroups.entries()) {
      const realBatchId = requests[0].batchId;
      let batchRestorePointId: string | null = null;

      if (realBatchId) {
        const existingBatch = syncRepo.findBatchById(realBatchId);
        if (existingBatch?.restorePointId) {
          batchRestorePointId = existingBatch.restorePointId;
        }
      }

      if (!batchRestorePointId) {
        const rp = await this.createRestorePoint({
          batchId: realBatchId,
          actor: options.actor ?? null,
          note: realBatchId
            ? `نقطه بازیابی خودکار پیش از اعمال دسته ${realBatchId.slice(0, 8)}`
            : `نقطه بازیابی خودکار پیش از پردازش ${requests.length} درخواست`,
        });
        batchRestorePointId = rp.id;
      }
      summary.restorePointId = batchRestorePointId;

      if (realBatchId) {
        syncRepo.markBatchStarted(realBatchId);
      }

      let batchSynced = 0;
      let batchConflicts = 0;
      let batchFailed = 0;
      for (const req of requests) {
        summary.processedCount += 1;
        const outcome = this.processSingleRequest(req.id, options.actor ?? null, options._debugExecuteOverride);
        if (outcome === 'SYNCED') {
          summary.syncedCount += 1;
          batchSynced += 1;
        } else if (outcome === 'CONFLICT') {
          summary.conflictCount += 1;
          batchConflicts += 1;
        } else if (outcome === 'FAILED') {
          summary.failedCount += 1;
          batchFailed += 1;
        } else if (outcome === 'RETRY') {
          summary.retriedCount += 1;
        }
      }

      if (realBatchId) {
        syncRepo.recalculateBatchStats(realBatchId);
        syncRepo.insertLog({
          level: 'info',
          event: 'batch_processed',
          batchId: realBatchId,
          message: `پردازش دسته ${realBatchId.slice(0, 8)} پایان یافت (موفق: ${batchSynced}، تعارض: ${batchConflicts}، ناموفق: ${batchFailed}).`,
          details: {
            batchId: realBatchId,
            groupKey,
            restorePointId: batchRestorePointId,
            synced: batchSynced,
            conflicts: batchConflicts,
            failed: batchFailed,
          },
        });
      }
    }

    return summary;
  },

  processSingleRequest(
    requestId: string,
    actor: AuthUser | null,
    _debugExecuteOverride?: (req: SyncRequestRecord) => void
  ): 'SYNCED' | 'CONFLICT' | 'FAILED' | 'RETRY' | 'SKIPPED' {
    try {
      return withTransaction((db) => {
        const req = syncRepo.findRequestById(requestId, db);
        if (!req || req.status !== 'PENDING') return 'SKIPPED';

        // Double-check idempotency inside transaction before doing any work
        const alreadyProcessed = syncRepo.findProcessedId(req.id, db);
        if (alreadyProcessed) {
          let prevResult: unknown = null;
          try {
            prevResult = alreadyProcessed.resultJson ? JSON.parse(alreadyProcessed.resultJson) : null;
          } catch {
            prevResult = null;
          }
          syncRepo.markRequestSynced(
            req.id,
            {
              entityType: alreadyProcessed.entityType,
              entityId: alreadyProcessed.entityId,
              result: prevResult,
            },
            db
          );
          syncRepo.insertLog(
            {
              level: 'info',
              event: 'duplicate_skipped',
              batchId: req.batchId,
              requestUuid: req.id,
              message: `اجرای مجدد درخواست (${req.id}) متوقف شد چون قبلاً ثبت شده است.`,
            },
            db
          );
          return 'SYNCED';
        }

        const claimed = syncRepo.claimRequestForProcessing(req.id, db);
        if (!claimed) return 'SKIPPED';
        const claimedReq = syncRepo.findRequestById(req.id, db)!;

        // Parse payload
        let payload: Record<string, unknown>;
        try {
          const parsed = JSON.parse(claimedReq.payloadJson);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new SyncPermanentError('ساختار payload باید یک شیء JSON باشد.', 'INVALID_PAYLOAD');
          }
          payload = parsed as Record<string, unknown>;
        } catch (err) {
          const msg = err instanceof SyncPermanentError ? err.message : 'داده JSON درخواست نامعتبر است.';
          syncRepo.markRequestFailed(
            claimedReq.id,
            { errorCode: 'INVALID_PAYLOAD', errorMessage: msg, isRetryable: false },
            db
          );
          syncRepo.insertLog(
            {
              level: 'error',
              event: 'request_failed',
              batchId: claimedReq.batchId,
              requestUuid: claimedReq.id,
              message: msg,
            },
            db
          );
          return 'FAILED';
        }

        const handler = getSyncHandler(claimedReq.operationType);
        if (!handler) {
          const msg = `نوع عملیات «${claimedReq.operationType}» پشتیبانی نمی‌شود.`;
          syncRepo.markRequestFailed(
            claimedReq.id,
            { errorCode: 'UNSUPPORTED_OPERATION', errorMessage: msg, isRetryable: false },
            db
          );
          syncRepo.insertLog(
            {
              level: 'error',
              event: 'request_failed',
              batchId: claimedReq.batchId,
              requestUuid: claimedReq.id,
              message: msg,
            },
            db
          );
          return 'FAILED';
        }

        // Savepoint guarantees any partial writes inside handler roll back while keeping status/log updates
        db.exec('SAVEPOINT sync_op;');
        try {
          if (_debugExecuteOverride) {
            _debugExecuteOverride(claimedReq);
          }
          const outcome = handler.execute(payload, claimedReq, actor, db);

          syncRepo.recordProcessedId(
            {
              requestUuid: claimedReq.id,
              operationType: claimedReq.operationType,
              entityType: outcome.entityType,
              entityId: outcome.entityId,
              result: outcome.result,
            },
            db
          );

          syncRepo.insertChangeHistory(
            {
              requestUuid: claimedReq.id,
              batchId: claimedReq.batchId,
              operationType: claimedReq.operationType,
              entityType: outcome.entityType,
              entityId: outcome.entityId,
              recordVersion: outcome.recordVersion ?? claimedReq.recordVersion ?? 1,
              before: outcome.before ?? null,
              after: outcome.after,
              undoable: outcome.undoable,
            },
            db
          );

          syncRepo.markRequestSynced(
            claimedReq.id,
            {
              entityType: outcome.entityType,
              entityId: outcome.entityId,
              result: outcome.result,
            },
            db
          );

          syncRepo.insertLog(
            {
              level: 'info',
              event: 'request_synced',
              batchId: claimedReq.batchId,
              requestUuid: claimedReq.id,
              message: `عملیات ${claimedReq.operationType} با موفقیت اعمال شد (شناسه رکورد: ${outcome.entityId}).`,
              details: outcome.result,
            },
            db
          );

          db.exec('RELEASE SAVEPOINT sync_op;');
          return 'SYNCED';
        } catch (err) {
          db.exec('ROLLBACK TO SAVEPOINT sync_op;');
          db.exec('RELEASE SAVEPOINT sync_op;');

          if (err instanceof SyncConflictError) {
            syncRepo.markRequestConflict(
              claimedReq.id,
              {
                errorCode: err.code,
                errorMessage: err.message,
                details: err.details,
              },
              db
            );
            syncRepo.insertLog(
              {
                level: 'warn',
                event: 'request_conflict',
                batchId: claimedReq.batchId,
                requestUuid: claimedReq.id,
                message: err.message,
                details: err.details,
              },
              db
            );
            return 'CONFLICT';
          }

          if (err instanceof SyncPermanentError) {
            syncRepo.markRequestFailed(
              claimedReq.id,
              {
                errorCode: err.code,
                errorMessage: err.message,
                isRetryable: false,
              },
              db
            );
            syncRepo.insertLog(
              {
                level: 'error',
                event: 'request_failed',
                batchId: claimedReq.batchId,
                requestUuid: claimedReq.id,
                message: err.message,
              },
              db
            );
            return 'FAILED';
          }

          const message = err instanceof Error ? err.message : 'خطای پیش‌بینی‌نشده در پردازش درخواست';
          if (isTransientError(err)) {
            if (claimedReq.attemptCount < claimedReq.maxAttempts) {
              const nextRetryAt = computeBackoffIso(claimedReq.attemptCount);
              syncRepo.rescheduleRequestPending(
                claimedReq.id,
                {
                  errorCode: 'TRANSIENT_ERROR',
                  errorMessage: message,
                  nextRetryAt,
                  isRetryable: true,
                },
                db
              );
              syncRepo.insertLog(
                {
                  level: 'warn',
                  event: 'request_retry_scheduled',
                  batchId: claimedReq.batchId,
                  requestUuid: claimedReq.id,
                  message: `خطای موقت در پردازش (${claimedReq.attemptCount}/${claimedReq.maxAttempts})؛ تلاش مجدد در صف قرار گرفت.`,
                  details: { error: message, nextRetryAt },
                },
                db
              );
              return 'RETRY';
            }
            syncRepo.markRequestFailed(
              claimedReq.id,
              {
                errorCode: 'TRANSIENT_EXHAUSTED',
                errorMessage: `پس از ${claimedReq.attemptCount} تلاش ناموفق بود: ${message}`,
                isRetryable: true,
              },
              db
            );
            syncRepo.insertLog(
              {
                level: 'error',
                event: 'request_failed',
                batchId: claimedReq.batchId,
                requestUuid: claimedReq.id,
                message: `حداکثر تلاش برای درخواست به پایان رسید: ${message}`,
              },
              db
            );
            return 'FAILED';
          }

          syncRepo.markRequestFailed(
            claimedReq.id,
            {
              errorCode: 'UNEXPECTED_ERROR',
              errorMessage: message,
              isRetryable: true,
            },
            db
          );
          syncRepo.insertLog(
            {
              level: 'error',
              event: 'request_failed',
              batchId: claimedReq.batchId,
              requestUuid: claimedReq.id,
              message,
            },
            db
          );
          return 'FAILED';
        }
      });
    } catch (outerErr) {
      // Never let sync errors propagate out to crash local POS/shop operations
      console.error('[Sync Worker Error]', requestId, outerErr);
      return 'FAILED';
    }
  },

  async retryRequest(requestId: string, actor: AuthUser): Promise<{ request: SyncRequestRecord; summary: SyncProcessSummary }> {
    const req = syncRepo.findRequestById(requestId);
    if (!req) throw new AppError('درخواست همگام‌سازی یافت نشد.', 404);
    if (req.status === 'SYNCED') {
      throw new AppError('این درخواست قبلاً با موفقیت اعمال شده است.', 400);
    }
    if (req.status === 'PROCESSING') {
      throw new AppError('این درخواست هم‌اکنون در حال پردازش است.', 409);
    }

    withTransaction((db) => {
      syncRepo.resetRequestForManualRetry(requestId, db);
      if (req.batchId) syncRepo.recalculateBatchStats(req.batchId, db);
      syncRepo.insertLog(
        {
          level: 'info',
          event: 'manual_retry',
          batchId: req.batchId,
          requestUuid: requestId,
          message: `تلاش مجدد برای درخواست ${requestId.slice(0, 8)} توسط ${actor.fullName} آغاز شد.`,
        },
        db
      );
    });

    const summary = await this.processPending({
      batchId: req.batchId || undefined,
      actor,
    });
    const updated = syncRepo.findRequestById(requestId)!;
    return { request: updated, summary };
  },

  undoChange(changeId: number, actor: AuthUser): { message: string } {
    return withTransaction((db) => {
      const entry = syncRepo.findChangeHistoryById(changeId, db);
      if (!entry) throw new AppError('رکورد تاریخچه تغییر یافت نشد.', 404);
      if (entry.undoneAt) throw new AppError('این تغییر قبلاً بازگردانی شده است.', 400);
      if (!entry.undoable) {
        throw new AppError('این تغییر قابل بازگردانی خودکار نیست.', 400);
      }

      const handler = getSyncHandler(entry.operationType);
      if (!handler || !handler.undo) {
        throw new AppError('برای این نوع عملیات، امکان بازگردانی تکی پیاده‌سازی نشده است.', 400);
      }

      let result: { message: string };
      try {
        result = handler.undo(entry, actor, db);
      } catch (err) {
        if (err instanceof SyncConflictError) {
          throw new AppError(err.message, 409, err.code, err.details);
        }
        if (err instanceof SyncPermanentError) {
          throw new AppError(err.message, 400, err.code);
        }
        throw err;
      }

      syncRepo.markChangeUndone(changeId, { id: actor.id, fullName: actor.fullName }, db);
      syncRepo.insertLog(
        {
          level: 'info',
          event: 'change_undone',
          batchId: entry.batchId,
          requestUuid: entry.requestUuid,
          message: `تغییر #${changeId} (${entry.operationType}) توسط ${actor.fullName} بازگردانی شد.`,
        },
        db
      );
      return result;
    });
  },

  getStatusSummary(): SyncStatusSummary {
    const counts = syncRepo.getStatusCounts();
    const restorePoints = backupService.listBackups().filter((b) => b.kind === 'restore-point');

    let health: SyncStatusSummary['health'] = 'healthy';
    if (counts.processingCount > 0) health = 'processing';
    else if (counts.failedCount > 0) health = 'error';
    else if (counts.conflictCount > 0 || counts.pendingCount > 0) health = 'attention';

    const identity = registrationService.getSyncIdentity();
    return {
      health,
      pendingCount: counts.pendingCount,
      processingCount: counts.processingCount,
      syncedCount: counts.syncedCount,
      conflictCount: counts.conflictCount,
      failedCount: counts.failedCount,
      lastSuccessfulSyncAt: counts.lastSuccessfulSyncAt,
      lastOperation: counts.lastOperation,
      restorePointCount: restorePoints.length,
      supportedOperations: listSupportedSyncOperations(),
      autoWorkerEnabled: config.syncWorkerEnabled,
      storeId: identity.storeId,
      machineId: identity.machineId,
      deviceId: identity.deviceId,
    };
  },

  listRequests(
    query: ListQuery,
    filters: { status?: SyncRequestStatus; batchId?: string; operationType?: string }
  ): PaginatedResult<SyncRequestRecord> {
    return syncRepo.listRequests(query, filters);
  },

  getRequestDetail(id: string): SyncRequestRecord {
    const req = syncRepo.findRequestById(id);
    if (!req) throw new AppError('درخواست همگام‌سازی یافت نشد.', 404);
    return req;
  },

  listBatches(query: ListQuery): PaginatedResult<SyncBatchRecord> {
    return syncRepo.listBatches(query);
  },

  getBatchDetail(id: string): SyncBatchDetailResponse {
    const batch = syncRepo.findBatchById(id);
    if (!batch) throw new AppError('دسته همگام‌سازی یافت نشد.', 404);
    const requests = syncRepo.listRequestsByBatch(id);
    let restorePoint: SyncRestorePointRecord | null = null;
    if (batch.restorePointId) {
      const rp = syncRepo.findRestorePointById(batch.restorePointId);
      if (rp) {
        let fileExists = false;
        try {
          fileExists = fs.existsSync(backupService.getBackupFilePath(rp.filename));
        } catch {
          fileExists = false;
        }
        restorePoint = { ...rp, kind: 'restore-point', fileExists };
      }
    }
    return { batch, restorePoint, requests };
  },

  listChangeHistory(
    query: ListQuery,
    filters: { entityType?: string; batchId?: string } = {}
  ): PaginatedResult<SyncChangeHistoryRecord> {
    return syncRepo.listChangeHistory(query, filters);
  },

  listRestorePoints(): SyncRestorePointRecord[] {
    const diskBackups = backupService.listBackups();
    const dbRows = syncRepo.listRestorePointRows();
    const byFilename = new Map(dbRows.map((r) => [r.filename, r]));
    const items: SyncRestorePointRecord[] = [];
    const seen = new Set<string>();

    for (const file of diskBackups) {
      seen.add(file.filename);
      const meta = byFilename.get(file.filename);
      items.push({
        id: meta?.id || `file:${file.filename}`,
        batchId: meta?.batchId ?? null,
        filename: file.filename,
        sizeBytes: file.sizeBytes,
        integrityStatus: meta?.integrityStatus || 'unknown',
        integrityMessage: meta?.integrityMessage || '',
        note: meta?.note || '',
        kind: file.kind,
        fileExists: true,
        createdBy: meta?.createdBy ?? null,
        createdByName: meta?.createdByName ?? null,
        createdAt: meta?.createdAt || file.createdAt,
      });
    }

    // Keep deleted/missing restore point records visible for audit transparency
    for (const meta of dbRows) {
      if (seen.has(meta.filename)) continue;
      items.push({
        ...meta,
        kind: 'restore-point',
        fileExists: false,
      });
    }

    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  verifyRestorePoint(idOrFilename: string): { ok: boolean; message: string; sizeBytes: number } {
    const dbMeta = syncRepo.findRestorePointById(idOrFilename);
    const filename = dbMeta
      ? dbMeta.filename
      : idOrFilename.startsWith('file:')
        ? idOrFilename.slice(5)
        : idOrFilename;

    const result = backupService.verifyBackup(filename);
    if (dbMeta) {
      syncRepo.updateRestorePointIntegrity(
        dbMeta.id,
        result.ok ? 'ok' : 'failed',
        result.message,
        result.sizeBytes
      );
    }
    syncRepo.insertLog({
      level: result.ok ? 'info' : 'error',
      event: 'backup_verified',
      batchId: dbMeta?.batchId ?? null,
      message: result.ok
        ? `سلامت فایل پشتیبان «${filename}» تأیید شد.`
        : `فایل پشتیبان «${filename}» سالم نیست: ${result.message}`,
    });
    return result;
  },

  async restoreFromRestorePoint(
    idOrFilename: string,
    actor: AuthUser,
    ipAddress: string
  ): Promise<{ filename: string }> {
    const dbMeta = syncRepo.findRestorePointById(idOrFilename);
    const filename = dbMeta
      ? dbMeta.filename
      : idOrFilename.startsWith('file:')
        ? idOrFilename.slice(5)
        : idOrFilename;

    await backupService.restoreFromFilename(filename, actor, ipAddress);

    // Log AFTER reopen so the restored DB contains an explicit record of the rollback
    try {
      syncRepo.insertLog({
        level: 'warn',
        event: 'database_restored',
        batchId: dbMeta?.batchId ?? null,
        message: `دیتابیس توسط ${actor.fullName} از نسخه «${filename}» بازیابی شد (پشتیبان ایمنی پیش از بازیابی ایجاد شده است).`,
        details: { filename, actorId: actor.id, actorName: actor.fullName },
      });
    } catch {
      // Do not fail restore response if logging hits an edge case
    }
    return { filename };
  },

  listLogs(
    query: ListQuery,
    filters: { level?: SyncLogLevel; batchId?: string; requestUuid?: string } = {}
  ): PaginatedResult<SyncLogRecord> {
    return syncRepo.listLogs(query, filters);
  },

  /**
   * Starts a resilient background sync worker.
   * All errors are isolated so the shop app keeps working even if sync fails.
   */
  startWorker(): NodeJS.Timeout | null {
    if (!config.syncWorkerEnabled) return null;

    const tick = () => {
      if (isWorkerRunning) return;
      isWorkerRunning = true;
      this.processPending()
        .catch((err) => {
          console.error('[Sync Background Worker Error]', err);
        })
        .finally(() => {
          isWorkerRunning = false;
        });
    };

    // Recover stale PROCESSING rows immediately on startup, then poll periodically
    try {
      this.recoverStaleProcessing({ forceAll: true });
    } catch (err) {
      console.error('[Sync Startup Recovery Error]', err);
    }

    return setInterval(tick, config.syncWorkerIntervalMs);
  },
};
