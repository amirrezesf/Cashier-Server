import { Router } from 'express';
import { accountingService } from '../services/accounting.service.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import {
  accountSchema,
  closeFiscalYearSchema,
  createFiscalYearSchema,
  createManualVoucherSchema,
} from '../../shared/schemas.ts';

export const accountingRouter = Router();

accountingRouter.use(requireAuth);
accountingRouter.use(requireRole('admin', 'accountant'));

// Chart of Accounts
accountingRouter.get(
  '/accounts',
  asyncHandler((_req, res) => {
    res.json(accountingService.listAccounts(true));
  })
);

accountingRouter.post(
  '/accounts',
  asyncHandler((req, res) => {
    const parsed = accountSchema.parse(req.body);
    const created = accountingService.createAccount(parsed, req.user!, extractIp(req));
    res.status(201).json(created);
  })
);

accountingRouter.put(
  '/accounts/:id',
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'شناسه حساب نامعتبر است.' });
      return;
    }
    const parsed = accountSchema.parse(req.body);
    const updated = accountingService.updateAccount(id, parsed, req.user!, extractIp(req));
    res.json(updated);
  })
);

// Journal Entries (Vouchers)
accountingRouter.get(
  '/vouchers',
  asyncHandler((req, res) => {
    const q = parseListQuery(req.query, ['entry_date', 'id', 'entry_no'], 'entry_date', 'DESC');
    const result = accountingService.listVouchers(q, {
      fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
      toDate: typeof req.query.toDate === 'string' ? req.query.toDate : undefined,
      referenceType: typeof req.query.referenceType === 'string' ? req.query.referenceType : undefined,
      fiscalYearId: parsePositiveInt(req.query.fiscalYearId) ?? undefined,
      onlyManual: req.query.onlyManual === 'true',
    });
    res.json(result);
  })
);

accountingRouter.get(
  '/vouchers/:id',
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'شناسه سند نامعتبر است.' });
      return;
    }
    res.json(accountingService.getVoucherById(id));
  })
);

accountingRouter.post(
  '/vouchers',
  asyncHandler((req, res) => {
    const parsed = createManualVoucherSchema.parse(req.body);
    const created = accountingService.createManualVoucher(parsed, req.user!, extractIp(req));
    res.status(201).json(created);
  })
);

accountingRouter.post(
  '/backfill',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const result = accountingService.backfillExistingDocuments(req.user!, extractIp(req));
    res.json(result);
  })
);

// Fiscal Years
accountingRouter.get(
  '/fiscal-years',
  asyncHandler((_req, res) => {
    res.json(accountingService.listFiscalYears());
  })
);

accountingRouter.post(
  '/fiscal-years',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const parsed = createFiscalYearSchema.parse(req.body);
    const created = accountingService.createFiscalYear(parsed, req.user!, extractIp(req));
    res.status(201).json(created);
  })
);

accountingRouter.post(
  '/fiscal-years/:id/close',
  requireRole('admin'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'شناسه سال مالی نامعتبر است.' });
      return;
    }
    const parsed = closeFiscalYearSchema.parse(req.body);
    const result = accountingService.closeFiscalYear(id, parsed, req.user!, extractIp(req));
    res.json(result);
  })
);
