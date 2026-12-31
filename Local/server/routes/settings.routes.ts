import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { Router } from 'express';
import { settingsService } from '../services/settings.service.ts';
import { updateSettingsSchema } from '../../shared/schemas.ts';
import { config, ensureDirectories } from '../config.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const logoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureDirectories();
    cb(null, config.uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.png';
    cb(null, `shop-logo-${crypto.randomUUID().slice(0, 10)}${safeExt}`);
  },
});

const uploadLogo = multer({
  storage: logoStorage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
      cb(new AppError('فقط تصاویر JPG، PNG یا WebP مجاز هستند.', 400));
      return;
    }
    cb(null, true);
  },
});

export const settingsRouter = Router();

settingsRouter.get(
  '/',
  requireAuth,
  asyncHandler((_req, res) => {
    res.json(settingsService.get());
  })
);

settingsRouter.put(
  '/',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = updateSettingsSchema.parse(req.body);
    const updated = settingsService.update(parsed, req.user!, extractIp(req));
    res.json(updated);
  })
);

settingsRouter.post(
  '/logo',
  requireRole('admin'),
  uploadLogo.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) {
      throw new AppError('فایل لوگو انتخاب نشده است.', 400);
    }
    const url = `/api/uploads/${req.file.filename}`;
    const updated = settingsService.update({ shopLogoUrl: url }, req.user!, extractIp(req));
    res.json(updated);
  })
);
