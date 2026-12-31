import { Router } from 'express';
import { invoicesService } from '../services/invoices.service.ts';
import {
  finalizeInvoiceSchema,
  invoiceDraftSchema,
  reverseInvoiceSchema,
} from '../../shared/schemas.ts';
import { parseListQuery, parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';
import { assertFeatureEnabled } from '../services/features.service.ts';
import type { InvoiceSettlement, InvoiceStatus, InvoiceType } from '../../shared/types.ts';

function assertInvoicePayloadFeatures(input: {
  type?: InvoiceType;
  settlements?: Array<{ method: string }>;
  delivery?: unknown;
  items?: Array<{ serialNumbers?: string[] }>;
}): void {
  if (input.type === 'proforma') assertFeatureEnabled('proforma');
  if (input.type === 'consignment') assertFeatureEnabled('consignment');
  if (input.delivery) assertFeatureEnabled('delivery');
  if (input.settlements?.some((s) => s.method === 'check')) assertFeatureEnabled('checks');
  if (input.settlements?.some((s) => s.method === 'installment')) assertFeatureEnabled('installments');
  if (input.items?.some((item) => (item.serialNumbers?.length || 0) > 0)) {
    assertFeatureEnabled('serials');
  }
}

export const invoicesRouter = Router();

invoicesRouter.get(
  '/',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const query = parseListQuery(
      req.query as Record<string, unknown>,
      ['invoiceNumber', 'invoiceDate', 'totalRial', 'status', 'type', 'createdAt'],
      'invoiceDate',
      'DESC'
    );
    const type = typeof req.query.type === 'string' && req.query.type ? (req.query.type as InvoiceType) : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? (req.query.status as InvoiceStatus)
        : undefined;
    const partyId = parsePositiveInt(req.query.partyId) ?? undefined;
    const fromDate = typeof req.query.fromDate === 'string' && req.query.fromDate ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' && req.query.toDate ? req.query.toDate : undefined;
    res.json(invoicesService.list(query, { type, status, partyId, fromDate, toDate }, req.user!));
  })
);

invoicesRouter.get(
  '/:id',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه فاکتور نامعتبر است.', 400);
    res.json(invoicesService.getById(id, req.user!));
  })
);

invoicesRouter.post(
  '/',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const parsed = invoiceDraftSchema.parse(req.body);
    assertInvoicePayloadFeatures(parsed);
    const created = invoicesService.createDraft(
      {
        ...parsed,
        settlements: parsed.settlements.map((s) => ({
          ...s,
          cashBankId: s.cashBankId ?? null,
          dueDate: s.dueDate ?? null,
        })) as InvoiceSettlement[],
      },
      req.user!,
      extractIp(req)
    );
    res.status(201).json(created);
  })
);

invoicesRouter.put(
  '/:id',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه فاکتور نامعتبر است.', 400);
    const parsed = invoiceDraftSchema.parse(req.body);
    assertInvoicePayloadFeatures(parsed);
    const updated = invoicesService.updateDraft(
      id,
      {
        ...parsed,
        settlements: parsed.settlements.map((s) => ({
          ...s,
          cashBankId: s.cashBankId ?? null,
          dueDate: s.dueDate ?? null,
        })) as InvoiceSettlement[],
      },
      req.user!,
      extractIp(req)
    );
    res.json(updated);
  })
);

invoicesRouter.delete(
  '/:id',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه فاکتور نامعتبر است.', 400);
    invoicesService.deleteDraft(id, req.user!, extractIp(req));
    res.json({ ok: true });
  })
);

invoicesRouter.post(
  '/:id/finalize',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه فاکتور نامعتبر است.', 400);
    const parsed = finalizeInvoiceSchema.parse(req.body || {});
    assertInvoicePayloadFeatures({
      settlements: parsed.settlements,
      delivery: parsed.delivery,
    });
    const finalized = invoicesService.finalize(
      id,
      {
        settlements: parsed.settlements?.map((s) => ({
          ...s,
          cashBankId: s.cashBankId ?? null,
          dueDate: s.dueDate ?? null,
        })) as InvoiceSettlement[] | undefined,
        delivery: parsed.delivery,
        overrideCreditLimit: parsed.overrideCreditLimit,
      },
      req.user!,
      extractIp(req)
    );
    res.json(finalized);
  })
);

invoicesRouter.post(
  '/:id/convert-to-sale',
  requireRole('admin', 'cashier', 'accountant'),
  asyncHandler((req, res) => {
    assertFeatureEnabled('proforma');
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه پیش‌فاکتور نامعتبر است.', 400);
    const sale = invoicesService.convertProformaToSale(id, req.user!, extractIp(req));
    res.status(201).json(sale);
  })
);

invoicesRouter.post(
  '/:id/reverse',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه فاکتور نامعتبر است.', 400);
    const parsed = reverseInvoiceSchema.parse(req.body || {});
    const rev = invoicesService.reverse(id, parsed, req.user!, extractIp(req));
    res.status(201).json(rev);
  })
);
