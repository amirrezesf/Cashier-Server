import { Router } from 'express';
import multer from 'multer';
import { backupService } from '../services/backup.service.ts';
import { backupUploadService } from '../services/backupUpload.service.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { BackupFileInfo } from '../../shared/types.ts';

export const backupRouter = Router();

const dbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

backupRouter.use(requireRole('admin'));

backupRouter.get(
  '/',
  asyncHandler((_req, res) => {
    res.json({
      items: backupService.listBackups(),
      uploadSummary: backupUploadService.getSummary(),
      cloudConfigured: backupUploadService.isCloudConfigured(),
      hasDeviceToken: backupUploadService.hasDeviceToken(),
    });
  })
);

backupRouter.post(
  '/',
  asyncHandler(async (_req, res) => {
    const created = await backupService.createBackup('manual');
    res.status(201).json(created);
  })
);

backupRouter.get(
  '/download/current',
  asyncHandler(async (_req, res) => {
    const info = await backupService.createBackup('manual', { queueUpload: false });
    const filePath = backupService.getBackupFilePath(info.filename);
    res.download(filePath, info.filename);
  })
);

backupRouter.get(
  '/download/:filename',
  asyncHandler((req, res) => {
    const filePath = backupService.getBackupFilePath(req.params.filename);
    res.download(filePath, req.params.filename);
  })
);

backupRouter.post(
  '/restore',
  dbUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('فایل پشتیبان (.db) را انتخاب کنید.', 400);
    await backupService.restoreFromBuffer(req.file.buffer, req.user!, extractIp(req));
    res.json({ ok: true, message: 'بازیابی اطلاعات با موفقیت انجام شد.' });
  })
);

backupRouter.post(
  '/restore/:filename',
  asyncHandler(async (req, res) => {
    await backupService.restoreFromFilename(req.params.filename, req.user!, extractIp(req));
    res.json({ ok: true, message: 'بازیابی اطلاعات با موفقیت انجام شد.' });
  })
);

function inferBackupKind(filename: string): BackupFileInfo['kind'] {
  if (filename.includes('-daily-')) return 'daily';
  if (filename.includes('-pre-restore-')) return 'pre-restore';
  if (filename.includes('-restore-point-')) return 'restore-point';
  return 'manual';
}

backupRouter.post(
  '/upload-pending',
  asyncHandler((_req, res) => {
    const queued = backupUploadService.retryAll();
    res.json({
      ok: true,
      queued,
      uploadSummary: backupUploadService.getSummary(),
    });
  })
);

backupRouter.post(
  '/:filename/upload',
  asyncHandler((req, res) => {
    const filename = req.params.filename;
    backupService.getBackupFilePath(filename);
    const row = backupUploadService.enqueueBackup(filename, inferBackupKind(filename), {
      forceRetry: true,
    });
    res.status(202).json({
      ok: true,
      status: row?.status ?? 'PENDING',
    });
  })
);
