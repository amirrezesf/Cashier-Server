import { Router } from 'express';
import { authService } from '../services/auth.service.ts';
import { createUserSchema, updateUserSchema } from '../../shared/schemas.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const usersRouter = Router();

usersRouter.use(requireRole('admin'));

usersRouter.get(
  '/',
  asyncHandler((_req, res) => {
    res.json({ items: authService.listUsers() });
  })
);

usersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = createUserSchema.parse(req.body);
    const user = await authService.createUser(parsed, req.user!, extractIp(req));
    res.status(201).json(user);
  })
);

usersRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('شناسه کاربر نامعتبر است.', 400);
    const parsed = updateUserSchema.parse(req.body);
    const user = await authService.updateUser(
      id,
      {
        fullName: parsed.fullName,
        password: parsed.password || undefined,
        role: parsed.role,
        isActive: parsed.isActive,
      },
      req.user!,
      extractIp(req)
    );
    res.json(user);
  })
);
