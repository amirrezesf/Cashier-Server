import { getDb } from '../db/index.ts';
import { inventoryRepo } from '../repositories/inventory.repo.ts';
import { serialsRepo } from '../repositories/serials.repo.ts';
import { stockCountsRepo } from '../repositories/stockCounts.repo.ts';
import { treasuryRepo } from '../repositories/treasury.repo.ts';
import { remindersService } from './reminders.service.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import type { DashboardSeriesPoint, DashboardSummary } from '../../shared/types.ts';

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export const dashboardService = {
  getSummary(includeCost: boolean): DashboardSummary {
    const db = getDb();
    const today = todayIsoDate();
    const monthStart = addDays(today, -29);
    const seriesStart = addDays(today, -13);

    const prodStats = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) as active
         FROM products`
      )
      .get() as unknown as { total: number; active: number };

    const totalWarehouses = (
      db.prepare('SELECT COUNT(*) as c FROM warehouses WHERE is_active = 1').get() as unknown as { c: number }
    ).c;

    const unitsAndVal = db
      .prepare(
        `SELECT
           COALESCE(SUM(agg.qty), 0) as total_units,
           COALESCE(SUM(CASE WHEN agg.qty > 0 THEN agg.qty * p.avg_cost_rial ELSE 0 END), 0) as inv_val
         FROM (
           SELECT product_id, SUM(quantity) as qty
           FROM stock_movements
           GROUP BY product_id
         ) agg
         JOIN products p ON p.id = agg.product_id`
      )
      .get() as unknown as { total_units: number; inv_val: number };

    const lowStockProducts = db
      .prepare(
        `SELECT
           p.id, p.sku, p.name, p.brand, p.min_stock as minStock, p.unit,
           COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) as totalStock
         FROM products p
         WHERE p.is_active = 1 AND p.min_stock > 0
           AND COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) <= p.min_stock
         ORDER BY (COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) - p.min_stock) ASC
         LIMIT 8`
      )
      .all() as unknown as DashboardSummary['lowStockProducts'];

    const lowStockCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c
           FROM products p
           WHERE p.is_active = 1 AND p.min_stock > 0
             AND COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) <= p.min_stock`
        )
        .get() as unknown as { c: number }
    ).c;

    // Today & 30-day sales summary
    const todaySale = db
      .prepare(
        `SELECT COUNT(*) as cnt, COALESCE(SUM(total_rial), 0) as total
         FROM invoices
         WHERE status = 'finalized' AND is_reversal = 0 AND type = 'sale' AND invoice_date = ?`
      )
      .get(today) as unknown as { cnt: number; total: number };

    const monthAgg = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.total_rial WHEN i.type = 'sale_return' THEN -i.total_rial ELSE 0 END), 0) as sales_total,
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN (i.subtotal_rial - i.discount_rial + i.delivery_fee_rial + i.installation_fee_rial)
                             WHEN i.type = 'sale_return' THEN -(i.subtotal_rial - i.discount_rial + i.delivery_fee_rial + i.installation_fee_rial) ELSE 0 END), 0) as rev_ex_vat,
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN (SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_rial), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id)
                             WHEN i.type = 'sale_return' THEN -(SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_rial), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id) ELSE 0 END), 0) as cogs_total
         FROM invoices i
         WHERE i.status = 'finalized' AND i.is_reversal = 0
           AND i.type IN ('sale','sale_return') AND i.invoice_date >= ?`
      )
      .get(monthStart) as unknown as { sales_total: number; rev_ex_vat: number; cogs_total: number };

    // 14-day sales & profit chart series
    const rawSeries = db
      .prepare(
        `SELECT i.invoice_date as dt,
           COUNT(CASE WHEN i.type = 'sale' THEN 1 END) as cnt,
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.total_rial WHEN i.type = 'sale_return' THEN -i.total_rial ELSE 0 END), 0) as sales_total,
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN (i.subtotal_rial - i.discount_rial + i.delivery_fee_rial + i.installation_fee_rial)
                             WHEN i.type = 'sale_return' THEN -(i.subtotal_rial - i.discount_rial + i.delivery_fee_rial + i.installation_fee_rial) ELSE 0 END), 0) as rev_ex_vat,
           COALESCE(SUM(CASE WHEN i.type = 'sale' THEN (SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_rial), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id)
                             WHEN i.type = 'sale_return' THEN -(SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_rial), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id) ELSE 0 END), 0) as cogs_total
         FROM invoices i
         WHERE i.status = 'finalized' AND i.is_reversal = 0
           AND i.type IN ('sale','sale_return') AND i.invoice_date >= ?
         GROUP BY i.invoice_date`
      )
      .all(seriesStart) as unknown as Array<{
      dt: string;
      cnt: number;
      sales_total: number;
      rev_ex_vat: number;
      cogs_total: number;
    }>;

    const byDate = new Map(rawSeries.map((r) => [r.dt, r]));
    const salesSeries: DashboardSeriesPoint[] = [];
    for (let i = 13; i >= 0; i--) {
      const dt = addDays(today, -i);
      const row = byDate.get(dt);
      const salesRial = Math.round(row?.sales_total ?? 0);
      const costRial = Math.round(row?.cogs_total ?? 0);
      const profitRial = Math.round((row?.rev_ex_vat ?? 0) - costRial);
      const point: DashboardSeriesPoint = {
        date: dt,
        salesRial,
        invoiceCount: row?.cnt ?? 0,
      };
      if (includeCost) {
        point.costRial = costRial;
        point.profitRial = profitRial;
      }
      salesSeries.push(point);
    }

    // Cash & bank balances
    const accounts = treasuryRepo.listAccounts(true, db);
    const totalCashBalanceRial = accounts
      .filter((a) => a.type === 'cash')
      .reduce((s, a) => s + a.currentBalanceRial, 0);
    const totalBankBalanceRial = accounts
      .filter((a) => a.type === 'bank' || a.type === 'pos')
      .reduce((s, a) => s + a.currentBalanceRial, 0);

    // Reminders count
    const reminders = remindersService.getSummary(7);

    const summary: DashboardSummary = {
      totalProducts: prodStats.total,
      activeProducts: prodStats.active,
      totalWarehouses,
      lowStockCount,
      totalSerialsInStock: serialsRepo.countInStock(db),
      totalUnitsInStock: Math.round((unitsAndVal.total_units ?? 0) * 1000) / 1000,
      openStockCounts: stockCountsRepo.countOpen(db),
      todaySalesRial: Math.round(todaySale?.total ?? 0),
      todayInvoiceCount: todaySale?.cnt ?? 0,
      monthSalesRial: Math.round(monthAgg?.sales_total ?? 0),
      totalCashBalanceRial,
      totalBankBalanceRial,
      totalCashAndBankRial: totalCashBalanceRial + totalBankBalanceRial,
      dueOverdueCount: reminders.overdueCount,
      dueSoonCount: reminders.dueSoonCount,
      dueTotalBadgeCount: reminders.totalBadgeCount,
      salesSeries,
      lowStockProducts,
      recentMovements: inventoryRepo.recent(8, includeCost, db),
    };

    if (includeCost) {
      summary.inventoryValueRial = Math.round(unitsAndVal.inv_val ?? 0);
      summary.monthProfitRial = Math.round((monthAgg?.rev_ex_vat ?? 0) - (monthAgg?.cogs_total ?? 0));
    }

    return summary;
  },
};
