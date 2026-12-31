import { Router } from 'express';
import { deliveriesService } from '../services/deliveries.service.ts';
import { updateDeliverySchema } from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { DeliveryStatus } from '../../shared/types.ts';

export const deliveriesRouter = Router();

deliveriesRouter.get(
  '/',
  requireAuth,
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'scheduledDate', 'status'],
      'id',
      'DESC'
    );
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? (req.query.status as DeliveryStatus)
        : undefined;
    const needsInstallation = req.query.needsInstallation === 'true';
    res.json(deliveriesService.list(query, { status, needsInstallation }));
  })
);

deliveriesRouter.put(
  '/:id',
  requireRole('admin', 'warehouse', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه ارسال نامعتبر است.', 400);
    const parsed = updateDeliverySchema.parse(req.body);
    const updated = deliveriesService.update(id, parsed, req.user!, extractIp(req));
    res.json(updated);
  })
);
