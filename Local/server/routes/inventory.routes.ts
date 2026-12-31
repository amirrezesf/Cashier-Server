import { Router } from 'express';
import { inventoryService } from '../services/inventory.service.ts';
import { createMovementSchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole, userCanSeeCost } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery } from '../utils/query.ts';
import { assertFeatureEnabled } from '../services/features.service.ts';
import type { MovementType } from '../../shared/types.ts';

export const inventoryRouter = Router();

inventoryRouter.use(requireAuth);

inventoryRouter.get(
  '/',
  asyncHandler((req, res) => {
    const q = parseListQuery(
      req.query as Record<string, unknown>,
      ['id', 'movementDate', 'quantity', 'movementType', 'productName', 'warehouseName'],
      'id',
      'DESC'
    );
    const productId = req.query.productId ? Number(req.query.productId) : undefined;
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : undefined;
    const movementType = (req.query.movementType as MovementType) || undefined;
    const fromDate = typeof req.query.fromDate === 'string' && req.query.fromDate ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' && req.query.toDate ? req.query.toDate : undefined;

    res.json(
      inventoryService.listMovements(
        q,
        { productId, warehouseId, movementType, fromDate, toDate },
        userCanSeeCost(req)
      )
    );
  })
);

inventoryRouter.post(
  '/',
  requireRole('admin', 'warehouse', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = createMovementSchema.parse(req.body);
    if (parsed.movementType === 'transfer') {
      assertFeatureEnabled('warehouses');
    }
    if (parsed.movementType === 'consignment_out' || parsed.movementType === 'consignment_in') {
      assertFeatureEnabled('consignment');
    }
    if (parsed.serialNumbers && parsed.serialNumbers.length > 0) {
      assertFeatureEnabled('serials');
    }
    const created = inventoryService.recordMovement(
      parsed,
      req.user!,
      extractIp(req),
      userCanSeeCost(req)
    );
    res.status(201).json({ items: created });
  })
);
