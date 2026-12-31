import { Router } from 'express';
import { treasuryService } from '../services/treasury.service.ts';
import {
  accountTransferSchema,
  cashBankSchema,
  dailyCashClosingSchema,
  expenseCategorySchema,
  treasuryPaymentSchema,
} from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import type { PaymentDirection, PaymentMethod } from '../../shared/types.ts';

export const treasuryRouter = Router();

treasuryRouter.get(
  '/accounts',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const activeOnly = req.query.activeOnly === 'true';
    res.json({ items: treasuryService.listAccounts(activeOnly) });
  })
);

treasuryRouter.post(
  '/accounts',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = cashBankSchema.parse(req.body);
    res.status(201).json(treasuryService.createAccount(parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.put(
  '/accounts/:id',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه حساب نامعتبر است.', 400);
    const parsed = cashBankSchema.parse(req.body);
    res.json(treasuryService.updateAccount(id, parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.get(
  '/expense-categories',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const activeOnly = req.query.activeOnly === 'true';
    res.json({ items: treasuryService.listExpenseCategories(activeOnly) });
  })
);

treasuryRouter.post(
  '/expense-categories',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = expenseCategorySchema.parse(req.body);
    res.status(201).json(treasuryService.createExpenseCategory(parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.put(
  '/expense-categories/:id',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه سرفصل هزینه نامعتبر است.', 400);
    const parsed = expenseCategorySchema.parse(req.body);
    res.json(treasuryService.updateExpenseCategory(id, parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.get(
  '/transactions',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['paymentDate', 'amountRial', 'id'],
      'paymentDate',
      'DESC'
    );
    const cashBankId = parsePositiveInt(req.query.cashBankId) ?? undefined;
    const direction =
      typeof req.query.direction === 'string' && req.query.direction
        ? (req.query.direction as PaymentDirection)
        : undefined;
    const method =
      typeof req.query.method === 'string' && req.query.method
        ? (req.query.method as PaymentMethod)
        : undefined;
    const fromDate = typeof req.query.fromDate === 'string' && req.query.fromDate ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' && req.query.toDate ? req.query.toDate : undefined;
    res.json(
      treasuryService.listTransactions(query, { cashBankId, direction, method, fromDate, toDate })
    );
  })
);

treasuryRouter.post(
  '/payments',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const parsed = treasuryPaymentSchema.parse(req.body);
    res.status(201).json(treasuryService.recordPayment(parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.post(
  '/transfers',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = accountTransferSchema.parse(req.body);
    res.status(201).json(treasuryService.recordTransfer(parsed, req.user!, extractIp(req)));
  })
);

treasuryRouter.get(
  '/closings/preview',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const cashBankId = parsePositiveInt(req.query.cashBankId);
    const closingDate = typeof req.query.closingDate === 'string' ? req.query.closingDate : '';
    if (!cashBankId || closingDate.length < 8) {
      throw new AppError('حساب و تاریخ بستن صندوق الزامی است.', 400);
    }
    res.json(treasuryService.previewClosing(cashBankId, closingDate));
  })
);

treasuryRouter.get(
  '/closings',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((_req, res) => {
    res.json({ items: treasuryService.listClosings(100) });
  })
);

treasuryRouter.post(
  '/closings',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((req, res) => {
    const parsed = dailyCashClosingSchema.parse(req.body);
    res.status(201).json(treasuryService.submitClosing(parsed, req.user!, extractIp(req)));
  })
);
