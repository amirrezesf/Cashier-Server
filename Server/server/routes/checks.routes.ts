import { Router } from 'express';
import { checksService } from '../services/checks.service.ts';
import { checkTransitionSchema, createCheckSchema } from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { CheckDirection, CheckStatus } from '../../shared/types.ts';

export const checksRouter = Router();

const VALID_DIRECTIONS = new Set<CheckDirection>(['receivable', 'payable']);
const VALID_STATUSES = new Set<CheckStatus>([
  'received',
  'deposited',
  'cashed',
  'bounced',
  'endorsed',
  'returned',
  'issued',
  'cleared',
  'cancelled',
]);

function extractCheckFilters(query: Record<string, unknown>) {
  const rawDir = typeof query.direction === 'string' ? query.direction.trim() : '';
  if (rawDir && !VALID_DIRECTIONS.has(rawDir as CheckDirection)) {
    throw new AppError('نوع چک نامعتبر است.', 400);
  }
  const direction = rawDir ? (rawDir as CheckDirection) : undefined;

  const rawStatus = typeof query.status === 'string' ? query.status.trim() : '';
  if (rawStatus && !VALID_STATUSES.has(rawStatus as CheckStatus)) {
    throw new AppError('وضعیت چک نامعتبر است.', 400);
  }
  const status = rawStatus ? (rawStatus as CheckStatus) : undefined;

  const partyId = parsePositiveInt(query.partyId) ?? undefined;

  const rawFromDueDate = typeof query.fromDueDate === 'string' ? query.fromDueDate.trim() : '';
  if (rawFromDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawFromDueDate)) {
    throw new AppError('تاریخ شروع سررسید نامعتبر است.', 400);
  }
  const fromDueDate = rawFromDueDate || undefined;

  const rawToDueDate = typeof query.toDueDate === 'string' ? query.toDueDate.trim() : '';
  if (rawToDueDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawToDueDate)) {
    throw new AppError('تاریخ پایان سررسید نامعتبر است.', 400);
  }
  const toDueDate = rawToDueDate || undefined;

  const search = typeof query.search === 'string' ? query.search.trim() : undefined;
  const sortBy = typeof query.sortBy === 'string' && query.sortBy ? query.sortBy : 'dueDate';
  const sortDir: 'ASC' | 'DESC' = query.sortDir === 'DESC' ? 'DESC' : 'ASC';
  return { filters: { direction, status, partyId, fromDueDate, toDueDate }, search, sortBy, sortDir };
}

checksRouter.get(
  '/',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['dueDate', 'amountRial', 'status', 'createdAt'],
      'dueDate',
      'ASC'
    );
    const { filters } = extractCheckFilters(req.query as Record<string, unknown>);
    res.json(checksService.list(query, filters));
  })
);

checksRouter.get(
  '/export',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler(async (req, res) => {
    const { filters, search, sortBy, sortDir } = extractCheckFilters(
      req.query as Record<string, unknown>
    );
    const { filename, buffer } = await checksService.exportToExcel(
      filters,
      search,
      sortBy,
      sortDir
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  })
);

checksRouter.get(
  '/print-data',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const { filters, search, sortBy, sortDir } = extractCheckFilters(
      req.query as Record<string, unknown>
    );
    res.json(checksService.listAll(filters, search, sortBy, sortDir));
  })
);

checksRouter.get(
  '/:id',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه چک نامعتبر است.', 400);
    res.json(checksService.getById(id));
  })
);

checksRouter.post(
  '/',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const parsed = createCheckSchema.parse(req.body);
    if (parsed.direction === 'payable' && req.user!.role === 'cashier') {
      throw new AppError('صندوق‌دار مجوز ثبت چک صادره ندارد.', 403);
    }
    res.status(201).json(checksService.create(parsed, req.user!, extractIp(req)));
  })
);

checksRouter.post(
  '/:id/transition',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه چک نامعتبر است.', 400);
    const parsed = checkTransitionSchema.parse(req.body);
    res.json(checksService.transition(id, parsed, req.user!, extractIp(req)));
  })
);
