import { Router } from 'express';
import { serialsService } from '../services/serials.service.ts';
import { bulkSerialsSchema, createSerialSchema, updateSerialSchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery } from '../utils/query.ts';
import { AppError } from '../utils/errors.ts';
import type { SerialStatus } from '../../shared/types.ts';

export const serialsRouter = Router();

serialsRouter.use(requireAuth);

serialsRouter.get(
  '/missing',
  asyncHandler((req, res) => {
    const includeUntracked = req.query.includeUntracked === 'true';
    res.json({ items: serialsService.listMissing(includeUntracked) });
  })
);

serialsRouter.post(
  '/bulk',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const parsed = bulkSerialsSchema.parse(req.body);
    const created = serialsService.createBulk(parsed, req.user!, extractIp(req));
    res.status(201).json({ items: created });
  })
);

serialsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const q = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'serialNumber', 'status', 'productName', 'updatedAt'],
      'id',
      'DESC'
    );
    const productId = req.query.productId ? Number(req.query.productId) : undefined;
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : undefined;
    const status = (req.query.status as SerialStatus) || undefined;
    res.json(serialsService.list(q, { productId, warehouseId, status }));
  })
);

serialsRouter.post(
  '/',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const parsed = createSerialSchema.parse(req.body);
    res.status(201).json(serialsService.create(parsed, req.user!, extractIp(req)));
  })
);

serialsRouter.put(
  '/:id',
  requireRole('admin', 'warehouse', 'cashier'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه سریال نامعتبر است.', 400);
    const parsed = updateSerialSchema.parse(req.body);
    res.json(serialsService.update(id, parsed, req.user!, extractIp(req)));
  })
);
