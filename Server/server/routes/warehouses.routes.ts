import { Router } from 'express';
import { warehousesService } from '../services/warehouses.service.ts';
import { warehouseSchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole, userCanSeeCost } from '../middleware/auth.ts';
import { requireFeature } from '../middleware/features.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { ApiGetResponseMap } from '../../shared/api.ts';

export const warehousesRouter = Router();

warehousesRouter.use(requireAuth);

warehousesRouter.get(
  '/',
  asyncHandler((req, res) => {
    const activeOnly = req.query.activeOnly === 'true';
    res.json(
      { items: warehousesService.list(userCanSeeCost(req), activeOnly) } satisfies ApiGetResponseMap['/api/warehouses']
    );
  })
);

warehousesRouter.get(
  '/:id/stock',
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه انبار نامعتبر است.', 400);
    res.json(warehousesService.getStockBreakdown(id));
  })
);

warehousesRouter.post(
  '/',
  requireRole('admin'),
  requireFeature('warehouses'),
  asyncHandler((req, res) => {
    const parsed = warehouseSchema.parse(req.body);
    res.status(201).json(warehousesService.create(parsed, req.user!, extractIp(req)));
  })
);

warehousesRouter.put(
  '/:id',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه انبار نامعتبر است.', 400);
    const parsed = warehouseSchema.parse(req.body);
    res.json(warehousesService.update(id, parsed, req.user!, extractIp(req)));
  })
);
