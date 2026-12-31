import { Router } from 'express';
import { heldCartsRepo } from '../repositories/heldCarts.repo.ts';
import { heldCartSchema } from '../../shared/schemas.ts';
import { parsePositiveInt } from '../utils/query.ts';
import { requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const heldCartsRouter = Router();

heldCartsRouter.get(
  '/',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    res.json(heldCartsRepo.list(req.user!.role === 'admin' ? null : req.user!.id));
  })
);

heldCartsRouter.post(
  '/',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = heldCartSchema.parse(req.body);
    const created = heldCartsRepo.create(parsed.label, parsed.payloadJson, req.user!.id);
    res.status(201).json(created);
  })
);

heldCartsRouter.delete(
  '/:id',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه سبد نامعتبر است.', 400);
    const existing = heldCartsRepo.findById(id);
    if (!existing) throw new AppError('سبد معلق یافت نشد.', 404);
    if (req.user!.role !== 'admin' && existing.createdBy !== req.user!.id) {
      throw new AppError('شما مجوز حذف سبد معلق کاربر دیگری را ندارید.', 403);
    }
    heldCartsRepo.delete(id);
    res.json({ ok: true });
  })
);
