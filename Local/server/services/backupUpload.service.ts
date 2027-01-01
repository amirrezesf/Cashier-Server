import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { backupUploadsRepo, type BackupUploadRow } from '../repositories/backupUploads.repo.ts';
import { getCredentialStore } from './credentialStore.ts';
import { CentralApiError, isLicenseApiConfigured, registrationClient } from './registrationClient.ts';
import { AppError } from '../utils/errors.ts';
import type { BackupFileInfo, BackupUploadSummary } from '../../shared/types.ts';

let isProcessing = false;

function resolveExistingBackupPath(filename: string): string {
  const base = path.basename(filename);
  if (!base || base !== filename || !base.endsWith('.db')) {
    throw new AppError('نام فایل پشتیبان نامعتبر است.', 400);
  }
  const full = path.resolve(config.backupDir, base);
  if (!full.startsWith(config.backupDir + path.sep) || !fs.existsSync(full)) {
    throw new AppError('فایل پشتیبان روی سیستم محلی یافت نشد.', 404);
  }
  return full;
}

function buildUploadNote(kind: BackupFileInfo['kind'], filename: string): string {
  if (kind === 'daily') return `پشتیبان خودکار روزانه (${filename})`;
  if (kind === 'manual') return `پشتیبان دستی فروشگاه (${filename})`;
  if (kind === 'pre-restore') return `پشتیبان ایمنی پیش از بازیابی (${filename})`;
  return `نقطه بازیابی (${filename})`;
}

export const backupUploadService = {
  isCloudConfigured(): boolean {
    return isLicenseApiConfigured();
  },

  hasDeviceToken(): boolean {
    return Boolean(getCredentialStore().getDeviceToken());
  },

  getSummary(): BackupUploadSummary {
    return backupUploadsRepo.getSummary();
  },

  getUploadMap(): Map<string, BackupUploadRow> {
    return backupUploadsRepo.getMapByFilename();
  },

  /**
   * Queues a backup file for background upload to the central server.
   * Never throws or blocks local backup creation.
   */
  enqueueBackup(
    filename: string,
    kind: BackupFileInfo['kind'],
    options?: { forceRetry?: boolean; kick?: boolean }
  ): BackupUploadRow | null {
    try {
      const row = backupUploadsRepo.enqueue(filename, kind, { forceRetry: options?.forceRetry });
      if (options?.kick !== false) {
        this.kickWorker();
      }
      return row;
    } catch (err) {
      console.error('[BackupUpload Enqueue Error]', err);
      return null;
    }
  },

  /**
   * Triggers a single non-blocking background drain of due pending uploads.
   */
  kickWorker(): void {
    setImmediate(() => {
      void this.processPendingQueue();
    });
  },

  /**
   * Queues today's daily backup if one already exists on disk without an upload record.
   */
  backfillLatestDailyBackup(): void {
    try {
      const todayStamp = `shop-daily-${new Date().toISOString().slice(0, 10)}.db`;
      const full = path.resolve(config.backupDir, todayStamp);
      if (fs.existsSync(full)) {
        backupUploadsRepo.enqueue(todayStamp, 'daily');
      }
    } catch (err) {
      console.error('[BackupUpload Backfill Error]', err);
    }
  },

  /**
   * Drains all due PENDING uploads sequentially.
   * If the central server is unreachable, records the error and schedules exponential backoff
   * so local operations continue unaffected and upload resumes automatically once online.
   */
  async processPendingQueue(): Promise<{
    uploaded: number;
    retried: number;
    failed: number;
    skippedReason?: string;
  }> {
    if (isProcessing) {
      return { uploaded: 0, retried: 0, failed: 0, skippedReason: 'busy' };
    }
    if (!isLicenseApiConfigured()) {
      return { uploaded: 0, retried: 0, failed: 0, skippedReason: 'server_url_not_configured' };
    }
    const deviceToken = getCredentialStore().getDeviceToken();
    if (!deviceToken) {
      return { uploaded: 0, retried: 0, failed: 0, skippedReason: 'device_token_missing' };
    }

    isProcessing = true;
    let uploaded = 0;
    let retried = 0;
    let failed = 0;

    try {
      // Process up to 5 due backups per tick to keep background work bounded
      for (let i = 0; i < 5; i++) {
        const due = backupUploadsRepo.findNextDue();
        if (!due) break;

        const claimed = backupUploadsRepo.claimForUpload(due.id);
        if (!claimed) continue;

        let filePath: string;
        try {
          filePath = resolveExistingBackupPath(claimed.filename);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'فایل پشتیبان یافت نشد.';
          backupUploadsRepo.markRetryOrFailed(claimed.id, claimed.attempt_count, claimed.max_attempts, msg, true);
          failed += 1;
          continue;
        }

        try {
          const buffer = fs.readFileSync(filePath);
          const result = await registrationClient.uploadBackupFile(deviceToken, {
            buffer,
            filename: claimed.filename,
            // Disaster-recovery backup only: never overwrite live online warehouse changes
            restore: false,
            note: buildUploadNote(claimed.kind, claimed.filename),
          });
          const remoteId = typeof result?.backup?.id === 'number' ? result.backup.id : null;
          backupUploadsRepo.markUploaded(claimed.id, remoteId);
          uploaded += 1;
        } catch (err) {
          let message = 'خطای نامشخص در ارسال پشتیبان به سرور مرکزی.';
          let permanent = false;

          if (err instanceof CentralApiError) {
            message = err.message;
            // Retry on unreachable/timeout/5xx/429; stop retrying on 400/401/403/404 until fixed or manually retried
            permanent = !err.isNetworkError && err.status >= 400 && err.status < 500 && err.status !== 429;
          } else if (err instanceof AppError) {
            message = err.message;
            permanent = err.status >= 400 && err.status < 500;
          } else if (err instanceof Error) {
            message = err.message;
          }

          const nextStatus = backupUploadsRepo.markRetryOrFailed(
            claimed.id,
            claimed.attempt_count,
            claimed.max_attempts,
            message,
            permanent
          );
          if (nextStatus === 'FAILED') failed += 1;
          else retried += 1;

          // If the server is unreachable right now, stop draining remaining items this tick
          if (err instanceof CentralApiError && err.isNetworkError) {
            break;
          }
        }
      }
    } finally {
      isProcessing = false;
    }

    return { uploaded, retried, failed };
  },

  retryAll(): number {
    const count = backupUploadsRepo.retryAllFailedOrPending();
    this.kickWorker();
    return count;
  },

  /**
   * Starts the lightweight in-process background worker (no Redis/Celery required).
   */
  startWorker(): NodeJS.Timeout | null {
    backupUploadsRepo.resetStuckUploading();
    this.backfillLatestDailyBackup();

    if (!config.syncWorkerEnabled) {
      return null;
    }

    const intervalMs = Math.max(5_000, Number(process.env.BACKUP_UPLOAD_INTERVAL_MS) || 30_000);
    // Run shortly after startup so already-queued backups upload quickly once online
    const startupTimer = setTimeout(() => {
      void this.processPendingQueue();
    }, 3_000);
    startupTimer.unref();

    const timer = setInterval(() => {
      void this.processPendingQueue();
    }, intervalMs);
    timer.unref();
    return timer;
  },
};
