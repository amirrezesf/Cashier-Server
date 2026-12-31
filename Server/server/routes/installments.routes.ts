import { Router } from 'express';
import { installmentsService } from '../services/installments.service.ts';
import { createInstallmentPlanSchema, payInstallmentSchema } from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { InstallmentPlanStatus } from '../../shared/types.ts';

export const installmentsRouter = Router();

installmentsRouter.get(
  '/late',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((_req, res) => {
    res.json({ items: installmentsService.listLate() });
  })
);

installmentsRouter.get(
  '/',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'startDate', 'status'],
      'id',
      'DESC'
    );
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? (req.query.status as InstallmentPlanStatus)
        : undefined;
    const partyId = parsePositiveInt(req.query.partyId) ?? undefined;
    const onlyOverdue = req.query.onlyOverdue === 'true';
    res.json(installmentsService.listPlans(query, { status, partyId, onlyOverdue }));
  })
);

installmentsRouter.get(
  '/:id',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه قرارداد اقساط نامعتبر است.', 400);
    res.json(installmentsService.getPlanById(id));
  })
);

installmentsRouter.post(
  '/',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const parsed = createInstallmentPlanSchema.parse(req.body);
    res.status(201).json(installmentsService.createPlan(parsed, req.user!, extractIp(req)));
  })
);

installmentsRouter.post(
  '/:id/pay',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه قرارداد اقساط نامعتبر است.', 400);
    const parsed = payInstallmentSchema.parse(req.body);
    res.json(installmentsService.recordPayment(id, parsed, req.user!, extractIp(req)));
  })
);

installmentsRouter.post(
  '/:id/cancel',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه قرارداد اقساط نامعتبر است.', 400);
    res.json(installmentsService.cancelPlan(id, req.user!, extractIp(req)));
  })
);
