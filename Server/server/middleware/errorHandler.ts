import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AppError, isSqliteFkError, isSqliteUniqueError } from '../utils/errors.ts';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: err.message,
      message: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const msg = first?.message || 'اطلاعات وارد شده نامعتبر است.';
    res.status(400).json({
      error: msg,
      message: msg,
      code: 'VALIDATION_ERROR',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  if (isSqliteUniqueError(err)) {
    const msg = 'این مقدار قبلاً ثبت شده است و تکراری است.';
    res.status(409).json({
      error: msg,
      message: msg,
      code: 'DUPLICATE_ENTRY',
    });
    return;
  }

  if (isSqliteFkError(err)) {
    const msg = 'به دلیل ارتباط این مورد با اطلاعات دیگر، انجام عملیات ممکن نیست.';
    res.status(400).json({
      error: msg,
      message: msg,
      code: 'REFERENCE_CONSTRAINT',
    });
    return;
  }

  const multerErr = err as { code?: string; message?: string };
  if (multerErr?.code === 'LIMIT_FILE_SIZE') {
    const msg = 'حجم فایل بیشتر از حد مجاز است.';
    res.status(400).json({ error: msg, message: msg });
    return;
  }

  console.error('[API Error]', err);
  const msg = 'خطای داخلی سرور رخ داد. لطفاً دوباره تلاش کنید.';
  res.status(500).json({
    error: msg,
    message: msg,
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
