import { Router } from 'express';
import { reportsService, type ReportFilterParams } from '../services/reports.service.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { parsePositiveInt } from '../utils/query.ts';
import { assertFeatureEnabled } from '../services/features.service.ts';
import { REPORT_FEATURE_MAP } from '../../shared/features.ts';
import type { ReportKey } from '../../shared/types.ts';

export const reportsRouter = Router();

reportsRouter.use(requireAuth);
reportsRouter.use(requireRole('admin', 'accountant', 'cashier'));

const VALID_KEYS = new Set<ReportKey>([
  'journal',
  'ledger',
  'trial-balance',
  'profit-loss',
  'balance-sheet',
  'party-statement',
  'aging-receivables',
  'sales-by-day',
  'sales-by-product',
  'sales-by-brand',
  'sales-by-user',
  'profit-by-invoice',
  'profit-by-product',
  'inventory-value',
  'stock-card',
  'slow-moving',
  'reorder-list',
  'checks-report',
  'installments-report',
  'vat-summary',
]);

function extractFilters(query: Record<string, unknown>): ReportFilterParams {
  return {
    fromDate: typeof query.fromDate === 'string' && query.fromDate ? query.fromDate : undefined,
    toDate: typeof query.toDate === 'string' && query.toDate ? query.toDate : undefined,
    accountId: parsePositiveInt(query.accountId) ?? undefined,
    partyId: parsePositiveInt(query.partyId) ?? undefined,
    productId: parsePositiveInt(query.productId) ?? undefined,
    warehouseId: parsePositiveInt(query.warehouseId) ?? undefined,
    days: parsePositiveInt(query.days) ?? undefined,
    direction: typeof query.direction === 'string' ? query.direction : undefined,
    status: typeof query.status === 'string' ? query.status : undefined,
    search: typeof query.search === 'string' ? query.search.trim() : undefined,
  };
}

reportsRouter.get(
  '/:key/export',
  asyncHandler(async (req, res) => {
    const key = req.params.key as ReportKey;
    if (!VALID_KEYS.has(key)) {
      res.status(404).json({ error: 'گزارش درخواستی یافت نشد.' });
      return;
    }
    const requiredFeature = REPORT_FEATURE_MAP[key];
    if (requiredFeature) assertFeatureEnabled(requiredFeature);
    const { filename, buffer } = await reportsService.exportToExcel(
      key,
      extractFilters(req.query as Record<string, unknown>),
      req.user!.role
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  })
);

reportsRouter.get(
  '/:key',
  asyncHandler((req, res) => {
    const key = req.params.key as ReportKey;
    if (!VALID_KEYS.has(key)) {
      res.status(404).json({ error: 'گزارش درخواستی یافت نشد.' });
      return;
    }
    const requiredFeature = REPORT_FEATURE_MAP[key];
    if (requiredFeature) assertFeatureEnabled(requiredFeature);
    const result = reportsService.generate(
      key,
      extractFilters(req.query as Record<string, unknown>),
      req.user!.role
    );
    res.json(result);
  })
);
