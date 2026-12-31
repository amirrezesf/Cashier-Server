import { Router } from 'express';
import { dashboardService } from '../services/dashboard.service.ts';
import { requireAuth, userCanSeeCost } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

dashboardRouter.get(
  '/summary',
  asyncHandler((req, res) => {
    res.json(dashboardService.getSummary(userCanSeeCost(req)));
  })
);
