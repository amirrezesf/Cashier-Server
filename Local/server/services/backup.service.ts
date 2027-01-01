import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { config, ensureDirectories } from '../config.ts';
import { closeDb, getDb, reopenDb } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { backupUploadService } from './backupUpload.service.ts';
import type { AuthUser, BackupFileInfo } from '../../shared/types.ts';

const REQUIRED_TABLES = ['products', 'users', 'settings', 'invoices', 'stock_movements', 'accounts'];

function isTempBackupFile(filename: string): boolean {
  return filename.startsWith('_upload_') || filename.startsWith('.tmp-');
}

function safeBackupPath(filename: string): string {
  const base = path.basename(filename);
  if (!base || base !== filename || !base.endsWith('.db') || isTempBackupFile(base)) {
    throw new AppError('نام فایل پشتیبان نامعتبر است.', 400);
  }
  const resolved = path.resolve(config.backupDir, base);
  if (!resolved.startsWith(config.backupDir + path.sep)) {
    throw new AppError('دسترسی به مسیر فایل مجاز نیست.', 403);
  }
  return resolved;
}

function formatStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
}

export const backupService = {
  async createBackup(
    kind: 'manual' | 'daily' | 'pre-restore' | 'restore-point' = 'manual',
    options?: { batchId?: string; queueUpload?: boolean }
  ): Promise<BackupFileInfo> {
    ensureDirectories();
    const db = getDb();
    const safeBatch = options?.batchId
      ? options.batchId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
      : '';
    const stamp =
      kind === 'daily'
        ? new Date().toISOString().slice(0, 10)
        : `${formatStamp()}-${crypto.randomBytes(2).toString('hex')}`;
    const filename =
      kind === 'restore-point' && safeBatch
        ? `shop-restore-point-${safeBatch}-${stamp}.db`
        : `shop-${kind}-${stamp}.db`;
    const destPath = path.resolve(config.backupDir, filename);
    const shouldQueue = (kind === 'manual' || kind === 'daily') && options?.queueUpload !== false;

    if (fs.existsSync(destPath) && kind === 'daily') {
      const stat = fs.statSync(destPath);
      const queued = shouldQueue ? backupUploadService.enqueueBackup(filename, kind) : null;
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        kind,
        uploadStatus: queued?.status,
        uploadAttempts: queued?.attempt_count,
        uploadNextAttemptAt: queued?.next_attempt_at ?? null,
        uploadedAt: queued?.uploaded_at ?? null,
        uploadError: queued?.last_error ?? null,
        remoteBackupId: queued?.remote_backup_id ?? null,
      };
    }

    const tmpDest = path.resolve(config.backupDir, `.tmp-${crypto.randomUUID()}.db`);
    try {
      await sqliteBackup(db, tmpDest);
      fs.renameSync(tmpDest, destPath);
    } catch (err) {
      if (fs.existsSync(tmpDest)) {
        try {
          fs.unlinkSync(tmpDest);
        } catch {
          // Ignore cleanup errors
        }
      }
      throw err;
    }

    if (kind === 'daily') {
      this.pruneDailyBackups();
    } else if (kind === 'restore-point') {
      this.pruneRestorePoints();
    }
    const stat = fs.statSync(destPath);
    const queued = shouldQueue ? backupUploadService.enqueueBackup(filename, kind) : null;
    return {
      filename,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
      kind,
      uploadStatus: queued?.status,
      uploadAttempts: queued?.attempt_count,
      uploadNextAttemptAt: queued?.next_attempt_at ?? null,
      uploadedAt: queued?.uploaded_at ?? null,
      uploadError: queued?.last_error ?? null,
      remoteBackupId: queued?.remote_backup_id ?? null,
    };
  },

  verifyBackup(filename: string): { ok: boolean; message: string; sizeBytes: number } {
    const full = this.getBackupFilePath(filename);
    const stat = fs.statSync(full);
    if (stat.size < 100) {
      return { ok: false, message: 'حجم فایل پشتیبان نامعتبر است.', sizeBytes: stat.size };
    }
    let testDb: DatabaseSync | null = null;
    try {
      testDb = new DatabaseSync(full, { readOnly: true });
      const check = testDb.prepare('PRAGMA integrity_check;').get() as
        | { integrity_check: string }
        | undefined;
      if (check?.integrity_check !== 'ok') {
        return {
          ok: false,
          message: `بررسی سلامت فایل ناموفق بود: ${check?.integrity_check || 'نامشخص'}`,
          sizeBytes: stat.size,
        };
      }
      const tableRows = testDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as unknown as Array<{ name: string }>;
      const present = new Set(tableRows.map((t) => t.name));
      for (const required of REQUIRED_TABLES) {
        if (!present.has(required)) {
          return {
            ok: false,
            message: `جدول ضروری ${required} در فایل پشتیبان وجود ندارد.`,
            sizeBytes: stat.size,
          };
        }
      }
      return { ok: true, message: 'سالم و قابل بازیابی', sizeBytes: stat.size };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'خواندن فایل پشتیبان ناموفق بود.',
        sizeBytes: stat.size,
      };
    } finally {
      if (testDb) {
        try {
          testDb.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  },

  pruneDailyBackups(): void {
    ensureDirectories();
    const files = fs
      .readdirSync(config.backupDir)
      .filter((f) => f.startsWith('shop-daily-') && f.endsWith('.db'))
      .sort()
      .reverse();

    const toDelete = files.slice(config.dailyBackupKeepCount);
    for (const file of toDelete) {
      try {
        fs.unlinkSync(path.resolve(config.backupDir, file));
      } catch {
        // Ignore cleanup errors
      }
    }
  },

  pruneRestorePoints(keepCount = config.restorePointKeepCount): string[] {
    ensureDirectories();
    const files = fs
      .readdirSync(config.backupDir)
      .filter((f) => f.startsWith('shop-restore-point-') && f.endsWith('.db'))
      .map((filename) => ({
        filename,
        mtimeMs: fs.statSync(path.resolve(config.backupDir, filename)).mtimeMs,
      }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const deleted: string[] = [];
    const toDelete = files.slice(Math.max(1, keepCount));
    for (const file of toDelete) {
      try {
        fs.unlinkSync(path.resolve(config.backupDir, file.filename));
        deleted.push(file.filename);
      } catch {
        // Ignore cleanup errors
      }
    }
    return deleted;
  },

  listBackups(): BackupFileInfo[] {
    ensureDirectories();
    const uploadMap = backupUploadService.getUploadMap();
    const files = fs
      .readdirSync(config.backupDir)
      .filter((f) => f.endsWith('.db') && !isTempBackupFile(f));
    return files
      .map((filename) => {
        const full = path.resolve(config.backupDir, filename);
        const stat = fs.statSync(full);
        const kind: BackupFileInfo['kind'] = filename.includes('-daily-')
          ? 'daily'
          : filename.includes('-pre-restore-')
            ? 'pre-restore'
            : filename.includes('-restore-point-')
              ? 'restore-point'
              : 'manual';
        const upload = uploadMap.get(filename);
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
          kind,
          ...(upload
            ? {
                uploadStatus: upload.status,
                uploadAttempts: upload.attempt_count,
                uploadNextAttemptAt: upload.next_attempt_at,
                uploadedAt: upload.uploaded_at,
                uploadError: upload.last_error,
                remoteBackupId: upload.remote_backup_id,
              }
            : {}),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  getBackupFilePath(filename: string): string {
    const full = safeBackupPath(filename);
    if (!fs.existsSync(full)) {
      throw new AppError('فایل پشتیبان یافت نشد.', 404);
    }
    return full;
  },

  async restoreFromBuffer(buffer: Buffer, actor: AuthUser, ipAddress: string): Promise<void> {
    if (!buffer || buffer.length < 100) {
      throw new AppError('فایل انتخاب‌شده یک دیتابیس معتبر این سامانه نیست.', 400);
    }
    ensureDirectories();
    const tempPath = path.resolve(config.backupDir, `.tmp-restore-${crypto.randomUUID()}.db`);
    fs.writeFileSync(tempPath, buffer);

    try {
      // Validate SQLite integrity & required schema tables before overwriting active DB
      let testDb: DatabaseSync | null = null;
      try {
        testDb = new DatabaseSync(tempPath, { readOnly: true });
        const check = testDb.prepare('PRAGMA integrity_check;').get() as
          | { integrity_check: string }
          | undefined;
        if (check?.integrity_check !== 'ok') {
          throw new AppError('فایل انتخاب‌شده یک دیتابیس معتبر یا سالم نیست.', 400);
        }
        const tableRows = testDb
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all() as unknown as Array<{ name: string }>;
        const present = new Set(tableRows.map((t) => t.name));
        for (const required of REQUIRED_TABLES) {
          if (!present.has(required)) {
            throw new AppError('ساختار دیتابیس انتخاب‌شده با این سامانه همخوانی ندارد.', 400);
          }
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError('فایل انتخاب‌شده یک دیتابیس معتبر این سامانه نیست.', 400);
      } finally {
        if (testDb) {
          try {
            testDb.close();
          } catch {
            // Ignore close errors
          }
        }
      }

      // Take safety pre-restore backup before touching active DB
      const safetyBackup = await this.createBackup('pre-restore');
      const safetyPath = path.resolve(config.backupDir, safetyBackup.filename);

      closeDb();
      try {
        // Remove stale WAL/SHM files before replacing main DB
        for (const suffix of ['-wal', '-shm']) {
          const aux = `${config.dbPath}${suffix}`;
          if (fs.existsSync(aux)) fs.unlinkSync(aux);
        }
        fs.copyFileSync(tempPath, config.dbPath);
        reopenDb();
      } catch (err) {
        // Attempt rollback from safety pre-restore backup
        try {
          for (const suffix of ['-wal', '-shm']) {
            const aux = `${config.dbPath}${suffix}`;
            if (fs.existsSync(aux)) fs.unlinkSync(aux);
          }
          fs.copyFileSync(safetyPath, config.dbPath);
          reopenDb();
        } catch (rollbackErr) {
          console.error('[Restore Rollback Error]', rollbackErr);
        }
        throw err;
      }

      logAudit({
        actor,
        action: 'restore',
        entityType: 'backup',
        entityId: path.basename(config.dbPath),
        ipAddress,
      });
    } finally {
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Ignore temp cleanup
        }
      }
    }
  },

  async restoreFromFilename(filename: string, actor: AuthUser, ipAddress: string): Promise<void> {
    const full = this.getBackupFilePath(filename);
    const buffer = fs.readFileSync(full);
    await this.restoreFromBuffer(buffer, actor, ipAddress);
  },

  ensureDailyBackupSchedule(): NodeJS.Timeout {
    const runSafe = () => {
      this.createBackup('daily').catch((err) => {
        console.error('[Daily Backup Error]', err);
      });
    };
    runSafe();
    // Check every 6 hours so a daily backup is reliably created on long-running shop PCs
    return setInterval(runSafe, 6 * 60 * 60 * 1000);
  },
};
