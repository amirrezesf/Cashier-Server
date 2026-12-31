import { Router } from 'express';
import { featuresService } from '../services/features.service.ts';
import { featureFlagsSchema } from '../../shared/schemas.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';

export const featuresRouter = Router();

featuresRouter.get(
  '/',
  requireAuth,
  asyncHandler((_req, res) => {
    res.json(featuresService.getStatus());
  })
);

featuresRouter.put(
  '/',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = featureFlagsSchema.parse(req.body || {});
    const result = featuresService.update(parsed, req.user!, extractIp(req));
    res.json(result);
  })
);
