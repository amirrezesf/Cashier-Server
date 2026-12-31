import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AppError, isSqliteFkError, isSqliteUniqueError } from '../utils/errors.ts';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    res.status(400).json({
      error: first?.message || 'اطلاعات وارد شده نامعتبر است.',
      code: 'VALIDATION_ERROR',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  if (isSqliteUniqueError(err)) {
    res.status(409).json({
      error: 'این مقدار قبلاً ثبت شده است و تکراری است.',
      code: 'DUPLICATE_ENTRY',
    });
    return;
  }

  if (isSqliteFkError(err)) {
    res.status(400).json({
      error: 'به دلیل ارتباط این مورد با اطلاعات دیگر، انجام عملیات ممکن نیست.',
      code: 'REFERENCE_CONSTRAINT',
    });
    return;
  }

  const multerErr = err as { code?: string; message?: string };
  if (multerErr?.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: 'حجم فایل بیشتر از حد مجاز است.' });
    return;
  }

  console.error('[API Error]', err);
  res.status(500).json({
    error: 'خطای داخلی سرور رخ داد. لطفاً دوباره تلاش کنید.',
    code: 'INTERNAL_ERROR',
  });
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
