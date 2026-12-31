import { Router } from 'express';
import { partiesService } from '../services/parties.service.ts';
import { partySchema } from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { ApiGetResponseMap } from '../../shared/api.ts';
import type { PartyType } from '../../shared/types.ts';

export const partiesRouter = Router();

partiesRouter.get(
  '/cash-banks',
  requireAuth,
  asyncHandler((_req, res) => {
    res.json(partiesService.listCashBanks() satisfies ApiGetResponseMap['/api/parties/cash-banks']);
  })
);

partiesRouter.get(
  '/',
  requireAuth,
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['code', 'fullName', 'type', 'creditLimitRial', 'createdAt'],
      'createdAt',
      'DESC'
    );
    const type = typeof req.query.type === 'string' && req.query.type ? (req.query.type as PartyType) : undefined;
    const activeOnly = req.query.activeOnly === 'true';
    res.json(partiesService.list(query, { type, activeOnly }) satisfies ApiGetResponseMap['/api/parties']);
  })
);

partiesRouter.get(
  '/:id',
  requireAuth,
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه طرف حساب نامعتبر است.', 400);
    res.json(partiesService.getById(id));
  })
);

partiesRouter.get(
  '/:id/history',
  requireAuth,
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه طرف حساب نامعتبر است.', 400);
    const includeCost = ['admin', 'accountant'].includes(req.user!.role);
    res.json(partiesService.getHistory(id, includeCost));
  })
);

partiesRouter.post(
  '/',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = partySchema.parse(req.body);
    const created = partiesService.create(parsed, req.user!, extractIp(req));
    res.status(201).json(created);
  })
);

partiesRouter.put(
  '/:id',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه طرف حساب نامعتبر است.', 400);
    const parsed = partySchema.parse(req.body);
    const updated = partiesService.update(id, parsed, req.user!, extractIp(req));
    res.json(updated);
  })
);
