import type { Request, Response, NextFunction } from 'express';
import { assertFeatureEnabled } from '../services/features.service.ts';
import type { FeatureKey } from '../../shared/features.ts';

export function requireFeature(key: FeatureKey) {
  return (_req: Request, _res: Response, next: NextFunction): void => {
    try {
      assertFeatureEnabled(key);
      next();
    } catch (err) {
      next(err);
    }
  };
}
