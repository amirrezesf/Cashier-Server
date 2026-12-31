import { Router } from 'express';
import { stockCountsService } from '../services/stockCounts.service.ts';
import { createStockCountSchema, stockCountEntrySchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery } from '../utils/query.ts';
import { AppError } from '../utils/errors.ts';
import type { StockCountStatus } from '../../shared/types.ts';

export const stockCountsRouter = Router();

stockCountsRouter.use(requireAuth);

stockCountsRouter.get(
  '/',
  asyncHandler((req, res) => {
    const q = parseListQuery(req.query as Record<string, unknown>, ['id'], 'id', 'DESC');
    const status = (req.query.status as StockCountStatus) || undefined;
    res.json(stockCountsService.list(q, status));
  })
);

stockCountsRouter.get(
  '/:id',
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه جلسه نامعتبر است.', 400);
    res.json(stockCountsService.getDetail(id));
  })
);

stockCountsRouter.post(
  '/',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const parsed = createStockCountSchema.parse(req.body);
    res.status(201).json(stockCountsService.createSession(parsed, req.user!, extractIp(req)));
  })
);

stockCountsRouter.post(
  '/:id/items',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه جلسه نامعتبر است.', 400);
    const parsed = stockCountEntrySchema.parse(req.body);
    res.json(stockCountsService.recordEntry(id, parsed, req.user!, extractIp(req)));
  })
);

stockCountsRouter.post(
  '/:id/approve',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه جلسه نامعتبر است.', 400);
    res.json(stockCountsService.approveSession(id, req.user!, extractIp(req)));
  })
);

stockCountsRouter.post(
  '/:id/cancel',
  requireRole('admin', 'warehouse'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه جلسه نامعتبر است.', 400);
    res.json(stockCountsService.cancelSession(id, req.user!, extractIp(req)));
  })
);
