import { Router } from 'express';
import { categoriesService } from '../services/categories.service.ts';
import { categorySchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const categoriesRouter = Router();

categoriesRouter.use(requireAuth);

categoriesRouter.get(
  '/',
  asyncHandler((_req, res) => {
    res.json({ items: categoriesService.list() });
  })
);

categoriesRouter.post(
  '/',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = categorySchema.parse(req.body);
    const created = categoriesService.create(parsed, req.user!, extractIp(req));
    res.status(201).json(created);
  })
);

categoriesRouter.put(
  '/:id',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه دسته‌بندی نامعتبر است.', 400);
    const parsed = categorySchema.parse(req.body);
    res.json(categoriesService.update(id, parsed, req.user!, extractIp(req)));
  })
);

categoriesRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه دسته‌بندی نامعتبر است.', 400);
    categoriesService.delete(id, req.user!, extractIp(req));
    res.json({ ok: true });
  })
);
