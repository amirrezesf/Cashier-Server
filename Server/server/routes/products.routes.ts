import { Router } from 'express';
import { productsService } from '../services/products.service.ts';
import { bulkPriceService } from '../services/bulkPrice.service.ts';
import {
  attachBarcodeSchema,
  bulkPriceSchema,
  bulkPriceUndoSchema,
  productSchema,
} from '../../shared/schemas.ts';
import type { ApiGetResponseMap } from '../../shared/api.ts';
import { extractIp, requireAuth, requireRole, userCanSeeCost } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery } from '../utils/query.ts';
import { AppError } from '../utils/errors.ts';

export const productsRouter = Router();

productsRouter.use(requireAuth);

productsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const q = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'name', 'sku', 'brand', 'retailPriceRial', 'totalStock', 'warehouseStock', 'createdAt', 'updatedAt'],
      'id',
      'DESC'
    );
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : undefined;
    const rawWarehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : undefined;
    const warehouseId =
      rawWarehouseId && Number.isInteger(rawWarehouseId) && rawWarehouseId > 0
        ? rawWarehouseId
        : undefined;
    const includeWarehouseBreakdown = req.query.includeWarehouseBreakdown === 'true';
    const status = (req.query.status as 'all' | 'active' | 'inactive') || 'all';
    const lowStockOnly = req.query.lowStockOnly === 'true';
    const tracksSerial =
      req.query.tracksSerial === 'true'
        ? true
        : req.query.tracksSerial === 'false'
          ? false
          : undefined;
    const withoutBarcode = req.query.withoutBarcode === 'true';

    res.json(
      productsService.list(
        q,
        {
          categoryId,
          warehouseId,
          includeWarehouseBreakdown,
          status,
          lowStockOnly,
          tracksSerial,
          withoutBarcode,
        },
        userCanSeeCost(req)
      )
    );
  })
);

productsRouter.get(
  '/lookup/barcode/:code',
  asyncHandler((req, res) => {
    const code = decodeURIComponent(req.params.code || '').trim();
    if (!code) throw new AppError('بارکد وارد نشده است.', 400);
    const product = productsService.lookupByBarcode(code, userCanSeeCost(req));
    if (!product) {
      res.status(404).json({ error: 'کالایی با این بارکد یافت نشد.', code: 'BARCODE_NOT_FOUND', barcode: code });
      return;
    }
    res.json(product);
  })
);

productsRouter.get(
  '/brands',
  requireRole('admin'),
  asyncHandler((_req, res) => {
    const body = { items: bulkPriceService.listBrands() } satisfies ApiGetResponseMap['/api/products/brands'];
    res.json(body);
  })
);

productsRouter.get(
  '/bulk-price/last',
  requireRole('admin'),
  asyncHandler((_req, res) => {
    const body = bulkPriceService.getLast() satisfies ApiGetResponseMap['/api/products/bulk-price/last'];
    res.json(body);
  })
);

productsRouter.post(
  '/bulk-price/preview',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = bulkPriceSchema.parse(req.body);
    res.json(bulkPriceService.preview(parsed));
  })
);

productsRouter.post(
  '/bulk-price/apply',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = bulkPriceSchema.parse(req.body);
    const result = bulkPriceService.apply(parsed, req.user!, extractIp(req));
    res.status(201).json(result);
  })
);

productsRouter.post(
  '/bulk-price/undo',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = bulkPriceUndoSchema.parse(req.body || {});
    const result = bulkPriceService.undoLast(parsed.batchId, req.user!, extractIp(req));
    res.json(result);
  })
);

productsRouter.get(
  '/:id',
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کالا نامعتبر است.', 400);
    res.json(productsService.getDetail(id, userCanSeeCost(req)));
  })
);

productsRouter.post(
  '/',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = productSchema.parse(req.body);
    const created = productsService.create(
      {
        ...parsed,
        categoryId: parsed.categoryId ?? null,
      },
      req.user!,
      extractIp(req),
      userCanSeeCost(req)
    );
    res.status(201).json(created);
  })
);

productsRouter.put(
  '/:id',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کالا نامعتبر است.', 400);
    const parsed = productSchema.parse(req.body);
    const updated = productsService.update(
      id,
      {
        ...parsed,
        categoryId: parsed.categoryId ?? null,
      },
      req.user!,
      extractIp(req),
      userCanSeeCost(req)
    );
    res.json(updated);
  })
);

productsRouter.patch(
  '/:id/active',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کالا نامعتبر است.', 400);
    const isActive = Boolean(req.body?.isActive);
    productsService.setActive(id, isActive, req.user!, extractIp(req));
    res.json({ ok: true, isActive });
  })
);

productsRouter.post(
  '/:id/barcodes',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کالا نامعتبر است.', 400);
    const parsed = attachBarcodeSchema.parse(req.body);
    const barcode = productsService.attachBarcode(
      id,
      parsed.barcode,
      parsed.label,
      parsed.isPrimary,
      req.user!,
      extractIp(req)
    );
    res.status(201).json(barcode);
  })
);

productsRouter.post(
  '/:id/generate-barcode',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کالا نامعتبر است.', 400);
    const barcode = productsService.generateBarcode(id, req.user!, extractIp(req));
    res.status(201).json(barcode);
  })
);

