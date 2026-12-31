import { Router } from 'express';
import multer from 'multer';
import {
  commitImport,
  exportProductsToExcel,
  parseUploadBuffer,
  previewImport,
  type ColumnMapping,
} from '../services/importExport.service.ts';
import { settingsService } from '../services/settings.service.ts';
import { extractIp, requireAuth, requireRole, userCanSeeCost } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const importExportRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

importExportRouter.use(requireAuth);

importExportRouter.get(
  '/export/products',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler(async (req, res) => {
    const settings = settingsService.get();
    const buf = await exportProductsToExcel(settings.displayCurrency, userCanSeeCost(req));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="products-${new Date().toISOString().slice(0, 10)}.xlsx"`
    );
    res.send(buf);
  })
);

importExportRouter.post(
  '/import/parse',
  requireRole('admin', 'warehouse', 'accountant'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('فایل اکسل یا CSV را انتخاب کنید.', 400);
    const parsed = await parseUploadBuffer(req.file.buffer, req.file.originalname);
    res.json(parsed);
  })
);

importExportRouter.post(
  '/import/preview',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const { rows, mapping, priceUnit } = req.body as {
      rows: Record<string, string>[];
      mapping: ColumnMapping;
      priceUnit: 'toman' | 'rial';
    };
    if (!Array.isArray(rows) || !mapping?.sku || !mapping?.name) {
      throw new AppError('نگاشت ستون‌های کد کالا (SKU) و نام کالا الزامی است.', 400);
    }
    res.json(previewImport(rows, mapping, priceUnit === 'rial' ? 'rial' : 'toman'));
  })
);

importExportRouter.post(
  '/import/commit',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const { rows, mapping, warehouseId, priceUnit } = req.body as {
      rows: Record<string, string>[];
      mapping: ColumnMapping;
      warehouseId?: number | null;
      priceUnit: 'toman' | 'rial';
    };
    if (!Array.isArray(rows) || !mapping?.sku || !mapping?.name) {
      throw new AppError('نگاشت ستون‌های کد کالا و نام کالا الزامی است.', 400);
    }
    const result = commitImport(
      rows,
      mapping,
      warehouseId ? Number(warehouseId) : null,
      priceUnit === 'rial' ? 'rial' : 'toman',
      req.user!,
      extractIp(req),
      userCanSeeCost(req)
    );
    res.json(result);
  })
);
