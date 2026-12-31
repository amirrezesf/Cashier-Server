import ExcelJS from 'exceljs';
import { getDb } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { getPartyLedger, PARTY_TX_DELTA_SQL } from './partyBalance.ts';
import { safeExcelText } from '../utils/excel.ts';
import { formatJalali, todayIsoDate } from '../../shared/jalali.ts';
import {
  CHECK_STATUS_LABELS,
  INSTALLMENT_STATUS_LABELS,
  MOVEMENT_TYPE_LABELS,
  type CheckStatus,
  type InstallmentStatus,
  type MovementType,
  type ReportKey,
  type ReportResponse,
  type UserRole,
} from '../../shared/types.ts';

export interface ReportFilterParams {
  fromDate?: string;
  toDate?: string;
  accountId?: number;
  partyId?: number;
  productId?: number;
  warehouseId?: number;
  days?: number;
  direction?: string;
  status?: string;
  search?: string;
}

const ACCOUNTING_ONLY_REPORTS = new Set<ReportKey>([
  'journal',
  'ledger',
  'trial-balance',
  'profit-loss',
  'balance-sheet',
  'profit-by-invoice',
  'profit-by-product',
  'inventory-value',
  'vat-summary',
]);

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function diffDays(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  return Math.max(0, Math.floor((b - a) / (1000 * 60 * 60 * 24)));
}

export const reportsService = {
  generate(key: ReportKey, filters: ReportFilterParams, role: UserRole): ReportResponse {
    if (ACCOUNTING_ONLY_REPORTS.has(key) && !['admin', 'accountant'].includes(role)) {
      throw new AppError('شما مجوز مشاهده این گزارش مالی را ندارید.', 403);
    }

    const db = getDb();
    const fromDate = filters.fromDate ? filters.fromDate.slice(0, 10) : '';
    const toDate = filters.toDate ? filters.toDate.slice(0, 10) : '';
    const today = todayIsoDate();

    switch (key) {
      case 'journal': {
        const where: string[] = ["je.status = 'posted'"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('je.entry_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('je.entry_date <= ?');
          params.push(toDate);
        }
        if (filters.accountId) {
          where.push('jl.account_id = ?');
          params.push(filters.accountId);
        }
        if (filters.search) {
          const like = `%${filters.search}%`;
          where.push('(je.entry_no LIKE ? OR je.description LIKE ? OR jl.description LIKE ? OR a.name LIKE ?)');
          params.push(like, like, like, like);
        }
        const rows = db
          .prepare(
            `SELECT je.entry_no, je.entry_date, a.code as account_code, a.name as account_name,
              p.full_name as party_name, jl.description, jl.debit_rial, jl.credit_rial
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.entry_id
             JOIN accounts a ON a.id = jl.account_id
             LEFT JOIN parties p ON p.id = jl.party_id
             WHERE ${where.join(' AND ')}
             ORDER BY je.entry_date ASC, je.id ASC, jl.id ASC
             LIMIT 2000`
          )
          .all(...params) as unknown as Array<{
          entry_no: string;
          entry_date: string;
          account_code: string;
          account_name: string;
          party_name: string | null;
          description: string;
          debit_rial: number;
          credit_rial: number;
        }>;
        const totalDebit = rows.reduce((s, r) => s + r.debit_rial, 0);
        const totalCredit = rows.reduce((s, r) => s + r.credit_rial, 0);
        return {
          key,
          title: 'دفتر روزنامه',
          subtitle: 'تمامی آرتیکل‌های بدهکار و بستانکار ثبت‌شده به ترتیب تاریخ',
          columns: [
            { key: 'entryNo', label: 'شماره سند', format: 'text' },
            { key: 'entryDate', label: 'تاریخ', format: 'date' },
            { key: 'accountCode', label: 'کد حساب', format: 'text' },
            { key: 'accountName', label: 'نام حساب', format: 'text' },
            { key: 'partyName', label: 'طرف حساب', format: 'text' },
            { key: 'description', label: 'شرح آرتیکل', format: 'text' },
            { key: 'debitRial', label: 'بدهکار', format: 'money', align: 'end' },
            { key: 'creditRial', label: 'بستانکار', format: 'money', align: 'end' },
          ],
          rows: rows.map((r) => ({
            entryNo: r.entry_no,
            entryDate: r.entry_date,
            accountCode: r.account_code,
            accountName: r.account_name,
            partyName: r.party_name || '—',
            description: r.description,
            debitRial: r.debit_rial,
            creditRial: r.credit_rial,
          })),
          totals: { debitRial: totalDebit, creditRial: totalCredit },
          summary: [
            { label: 'جمع بدهکار', value: totalDebit, format: 'money' },
            { label: 'جمع بستانکار', value: totalCredit, format: 'money' },
            {
              label: 'وضعیت تراز',
              value: totalDebit === totalCredit ? 'تراز است' : 'ناتراز',
              tone: totalDebit === totalCredit ? 'success' : 'danger',
            },
          ],
        };
      }

      case 'ledger': {
        const where: string[] = ["je.status = 'posted'"];
        const params: Array<string | number> = [];
        if (filters.accountId) {
          where.push('jl.account_id = ?');
          params.push(filters.accountId);
        }
        if (fromDate) {
          where.push('je.entry_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('je.entry_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT je.entry_no, je.entry_date, a.code as account_code, a.name as account_name,
              a.type as account_type, p.full_name as party_name, jl.description, jl.debit_rial, jl.credit_rial
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.entry_id
             JOIN accounts a ON a.id = jl.account_id
             LEFT JOIN parties p ON p.id = jl.party_id
             WHERE ${where.join(' AND ')}
             ORDER BY a.code ASC, je.entry_date ASC, je.id ASC, jl.id ASC
             LIMIT 2500`
          )
          .all(...params) as unknown as Array<{
          entry_no: string;
          entry_date: string;
          account_code: string;
          account_name: string;
          account_type: string;
          party_name: string | null;
          description: string;
          debit_rial: number;
          credit_rial: number;
        }>;
        const runningByAcc = new Map<string, number>();
        const outRows = rows.map((r) => {
          const prev = runningByAcc.get(r.account_code) ?? 0;
          const next = prev + r.debit_rial - r.credit_rial;
          runningByAcc.set(r.account_code, next);
          return {
            accountCode: r.account_code,
            accountName: r.account_name,
            entryNo: r.entry_no,
            entryDate: r.entry_date,
            partyName: r.party_name || '—',
            description: r.description,
            debitRial: r.debit_rial,
            creditRial: r.credit_rial,
            balanceRial: next,
          };
        });
        const totalDebit = rows.reduce((s, r) => s + r.debit_rial, 0);
        const totalCredit = rows.reduce((s, r) => s + r.credit_rial, 0);
        return {
          key,
          title: 'دفتر کل / معین (گردش حساب‌ها)',
          subtitle: 'گردش بدهکار، بستانکار و مانده لحظه‌ای هر حساب',
          columns: [
            { key: 'accountCode', label: 'کد حساب', format: 'text' },
            { key: 'accountName', label: 'نام حساب', format: 'text' },
            { key: 'entryNo', label: 'شماره سند', format: 'text' },
            { key: 'entryDate', label: 'تاریخ', format: 'date' },
            { key: 'description', label: 'شرح', format: 'text' },
            { key: 'debitRial', label: 'بدهکار', format: 'money', align: 'end' },
            { key: 'creditRial', label: 'بستانکار', format: 'money', align: 'end' },
            { key: 'balanceRial', label: 'مانده (بدهکار - بستانکار)', format: 'money', align: 'end' },
          ],
          rows: outRows,
          totals: { debitRial: totalDebit, creditRial: totalCredit },
        };
      }

      case 'trial-balance': {
        const joinDate: string[] = ["je.status = 'posted'"];
        const params: Array<string | number> = [];
        if (fromDate) {
          joinDate.push('je.entry_date >= ?');
          params.push(fromDate);
          joinDate.push("(COALESCE(je.reference_type, '') != 'fiscal_opening' OR je.entry_date <= ?)");
          params.push(fromDate);
        } else {
          joinDate.push("COALESCE(je.reference_type, '') != 'fiscal_opening'");
        }
        if (toDate) {
          joinDate.push('je.entry_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT a.code, a.name, a.type, a.level,
              COALESCE(SUM(CASE WHEN ${joinDate.join(' AND ')} THEN jl.debit_rial ELSE 0 END), 0) as debit_turn,
              COALESCE(SUM(CASE WHEN ${joinDate.join(' AND ')} THEN jl.credit_rial ELSE 0 END), 0) as credit_turn
             FROM accounts a
             LEFT JOIN journal_lines jl ON jl.account_id = a.id
             LEFT JOIN journal_entries je ON je.id = jl.entry_id
             GROUP BY a.id
             HAVING debit_turn > 0 OR credit_turn > 0
             ORDER BY a.code ASC`
          )
          .all(...params, ...params) as unknown as Array<{
          code: string;
          name: string;
          type: string;
          level: string;
          debit_turn: number;
          credit_turn: number;
        }>;
        const outRows = rows.map((r) => {
          const diff = r.debit_turn - r.credit_turn;
          return {
            code: r.code,
            name: r.name,
            debitTurn: r.debit_turn,
            creditTurn: r.credit_turn,
            debitBal: diff > 0 ? diff : 0,
            creditBal: diff < 0 ? Math.abs(diff) : 0,
          };
        });
        const totals = outRows.reduce(
          (acc, r) => ({
            debitTurn: acc.debitTurn + r.debitTurn,
            creditTurn: acc.creditTurn + r.creditTurn,
            debitBal: acc.debitBal + r.debitBal,
            creditBal: acc.creditBal + r.creditBal,
          }),
          { debitTurn: 0, creditTurn: 0, debitBal: 0, creditBal: 0 }
        );
        return {
          key,
          title: 'تراز آزمایشی ۴ ستونی',
          subtitle: 'گردش و مانده حساب‌های دارای فعالیت',
          columns: [
            { key: 'code', label: 'کد حساب', format: 'text' },
            { key: 'name', label: 'نام حساب', format: 'text' },
            { key: 'debitTurn', label: 'گردش بدهکار', format: 'money', align: 'end' },
            { key: 'creditTurn', label: 'گردش بستانکار', format: 'money', align: 'end' },
            { key: 'debitBal', label: 'مانده بدهکار', format: 'money', align: 'end' },
            { key: 'creditBal', label: 'مانده بستانکار', format: 'money', align: 'end' },
          ],
          rows: outRows,
          totals,
          summary: [
            { label: 'جمع گردش بدهکار', value: totals.debitTurn, format: 'money' },
            { label: 'جمع گردش بستانکار', value: totals.creditTurn, format: 'money' },
            {
              label: 'تراز مانده',
              value: totals.debitBal === totals.creditBal ? 'متوازن' : 'نامتوازن',
              tone: totals.debitBal === totals.creditBal ? 'success' : 'danger',
            },
          ],
        };
      }

      case 'profit-loss': {
        const where: string[] = ["je.status = 'posted'", 'je.is_closing = 0', "a.type IN ('revenue', 'expense')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('je.entry_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('je.entry_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT a.code, a.name, a.type,
              COALESCE(SUM(jl.debit_rial), 0) as debit_total,
              COALESCE(SUM(jl.credit_rial), 0) as credit_total
             FROM accounts a
             JOIN journal_lines jl ON jl.account_id = a.id
             JOIN journal_entries je ON je.id = jl.entry_id
             WHERE ${where.join(' AND ')}
             GROUP BY a.id
             ORDER BY a.type DESC, a.code ASC`
          )
          .all(...params) as unknown as Array<{
          code: string;
          name: string;
          type: 'revenue' | 'expense';
          debit_total: number;
          credit_total: number;
        }>;
        let totalRevenue = 0;
        let totalExpense = 0;
        const outRows = rows.map((r) => {
          const amount = r.type === 'revenue' ? r.credit_total - r.debit_total : r.debit_total - r.credit_total;
          if (r.type === 'revenue') totalRevenue += amount;
          else totalExpense += amount;
          return {
            group: r.type === 'revenue' ? 'درآمدها' : 'بهای تمام‌شده و هزینه‌ها',
            code: r.code,
            name: r.name,
            amountRial: amount,
          };
        });
        const netProfit = totalRevenue - totalExpense;
        return {
          key,
          title: 'صورت سود و زیان',
          subtitle: 'خلاصه درآمدها، بهای تمام‌شده، هزینه‌ها و سود (زیان) خالص دوره',
          columns: [
            { key: 'group', label: 'طبقه', format: 'text' },
            { key: 'code', label: 'کد حساب', format: 'text' },
            { key: 'name', label: 'شرح حساب', format: 'text' },
            { key: 'amountRial', label: 'مبلغ خالص', format: 'money', align: 'end' },
          ],
          rows: outRows,
          summary: [
            { label: 'جمع درآمدهای خالص', value: totalRevenue, format: 'money', tone: 'accent' },
            { label: 'جمع بهای تمام‌شده و هزینه‌ها', value: totalExpense, format: 'money', tone: 'warning' },
            {
              label: netProfit >= 0 ? 'سود خالص دوره' : 'زیان خالص دوره',
              value: netProfit,
              format: 'money',
              tone: netProfit >= 0 ? 'success' : 'danger',
            },
          ],
          totals: { amountRial: netProfit },
        };
      }

      case 'balance-sheet': {
        const where: string[] = [
          "je.status = 'posted'",
          "COALESCE(je.reference_type, '') != 'fiscal_opening'",
        ];
        const params: Array<string | number> = [];
        if (toDate) {
          where.push('je.entry_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT a.code, a.name, a.type,
              COALESCE(SUM(jl.debit_rial), 0) as debit_total,
              COALESCE(SUM(jl.credit_rial), 0) as credit_total
             FROM accounts a
             JOIN journal_lines jl ON jl.account_id = a.id
             JOIN journal_entries je ON je.id = jl.entry_id
             WHERE ${where.join(' AND ')}
             GROUP BY a.id
             ORDER BY a.code ASC`
          )
          .all(...params) as unknown as Array<{
          code: string;
          name: string;
          type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
          debit_total: number;
          credit_total: number;
        }>;
        let totalAssets = 0;
        let totalLiabilities = 0;
        let totalEquity = 0;
        let currentYearPnl = 0;
        const outRows: Array<Record<string, string | number>> = [];
        const labelMap: Record<string, string> = {
          asset: 'دارایی‌ها',
          liability: 'بدهی‌ها',
          equity: 'حقوق صاحبان سرمایه',
        };
        for (const r of rows) {
          if (r.type === 'asset') {
            const val = r.debit_total - r.credit_total;
            if (val !== 0) {
              totalAssets += val;
              outRows.push({ group: labelMap.asset, code: r.code, name: r.name, balanceRial: val });
            }
          } else if (r.type === 'liability') {
            const val = r.credit_total - r.debit_total;
            if (val !== 0) {
              totalLiabilities += val;
              outRows.push({ group: labelMap.liability, code: r.code, name: r.name, balanceRial: val });
            }
          } else if (r.type === 'equity') {
            const val = r.credit_total - r.debit_total;
            if (val !== 0) {
              totalEquity += val;
              outRows.push({ group: labelMap.equity, code: r.code, name: r.name, balanceRial: val });
            }
          } else if (r.type === 'revenue' || r.type === 'expense') {
            currentYearPnl += r.credit_total - r.debit_total;
          }
        }
        if (currentYearPnl !== 0) {
          totalEquity += currentYearPnl;
          outRows.push({
            group: labelMap.equity,
            code: '3103',
            name: 'سود (زیان) جاری بسته‌نشده',
            balanceRial: currentYearPnl,
          });
        }
        return {
          key,
          title: 'ترازنامه',
          subtitle: 'وضعیت دارایی‌ها، بدهی‌ها و سرمایه فروشگاه',
          columns: [
            { key: 'group', label: 'طبقه', format: 'text' },
            { key: 'code', label: 'کد حساب', format: 'text' },
            { key: 'name', label: 'نام حساب', format: 'text' },
            { key: 'balanceRial', label: 'مانده', format: 'money', align: 'end' },
          ],
          rows: outRows,
          summary: [
            { label: 'جمع دارایی‌ها', value: totalAssets, format: 'money', tone: 'accent' },
            { label: 'جمع بدهی‌ها', value: totalLiabilities, format: 'money', tone: 'warning' },
            { label: 'جمع سرمایه و سود', value: totalEquity, format: 'money', tone: 'success' },
          ],
        };
      }

      case 'party-statement': {
        if (!filters.partyId) {
          const allParties = db
            .prepare(
              `SELECT p.id, p.code, p.full_name, p.type, p.mobile, p.opening_balance_rial,
                (${PARTY_TX_DELTA_SQL}) as tx_delta
               FROM parties p ORDER BY p.full_name ASC`
            )
            .all() as unknown as Array<{
            id: number;
            code: string;
            full_name: string;
            type: string;
            mobile: string;
            opening_balance_rial: number;
            tx_delta: number;
          }>;
          const rows = allParties.map((p) => {
            const bal = (p.opening_balance_rial || 0) + (p.tx_delta || 0);
            return {
              code: p.code,
              fullName: p.full_name,
              mobile: p.mobile || '—',
              openingRial: p.opening_balance_rial || 0,
              txDeltaRial: p.tx_delta || 0,
              balanceRial: bal,
              status: bal > 0 ? 'بدهکار' : bal < 0 ? 'بستانکار' : 'تسویه',
            };
          });
          return {
            key,
            title: 'مانده حساب طرف‌های حساب',
            subtitle: 'برای مشاهده صورت‌حساب تفصیلی، یک طرف حساب را از فیلتر انتخاب کنید',
            columns: [
              { key: 'code', label: 'کد', format: 'text' },
              { key: 'fullName', label: 'نام طرف حساب', format: 'text' },
              { key: 'mobile', label: 'موبایل', format: 'text' },
              { key: 'openingRial', label: 'مانده اول دوره', format: 'money', align: 'end' },
              { key: 'txDeltaRial', label: 'گردش دوره', format: 'money', align: 'end' },
              { key: 'balanceRial', label: 'مانده نهایی', format: 'money', align: 'end' },
              { key: 'status', label: 'وضعیت', format: 'text' },
            ],
            rows,
          };
        }

        const party = db
          .prepare('SELECT id, code, full_name, mobile, opening_balance_rial FROM parties WHERE id = ?')
          .get(filters.partyId) as unknown as
          | { id: number; code: string; full_name: string; mobile: string; opening_balance_rial: number }
          | undefined;
        if (!party) throw new AppError('طرف حساب یافت نشد.', 404);

        const ledger = getPartyLedger(db, party.id, party.opening_balance_rial || 0, {
          fromDate,
          toDate,
        });
        const openingBalanceRial = ledger.openingBalanceRial;
        const txEvents = ledger.events;

        let running = openingBalanceRial;
        let periodDebit = 0;
        let periodCredit = 0;

        const outRows: Array<Record<string, string | number>> = [
          {
            date: 'اول دوره',
            doc: 'OPEN',
            description: fromDate
              ? `مانده اول دوره (تا قبل از ${formatJalali(fromDate)})`
              : 'مانده اول دوره',
            debitRial: openingBalanceRial > 0 ? openingBalanceRial : 0,
            creditRial: openingBalanceRial < 0 ? Math.abs(openingBalanceRial) : 0,
            balanceRial: running,
          },
        ];

        for (const e of txEvents) {
          periodDebit += e.debit;
          periodCredit += e.credit;
          running += e.debit - e.credit;
          outRows.push({
            date: e.dt,
            doc: e.doc,
            description: e.desc,
            debitRial: e.debit,
            creditRial: e.credit,
            balanceRial: running,
          });
        }

        const dateRangeLabel =
          fromDate && toDate
            ? `از ${formatJalali(fromDate)} تا ${formatJalali(toDate)}`
            : fromDate
              ? `از ${formatJalali(fromDate)}`
              : toDate
                ? `تا ${formatJalali(toDate)}`
                : 'تمام دوره‌ها';

        const openingDebit = openingBalanceRial > 0 ? openingBalanceRial : 0;
        const openingCredit = openingBalanceRial < 0 ? Math.abs(openingBalanceRial) : 0;

        return {
          key,
          title: `صورت‌حساب تفصیلی: ${party.full_name}`,
          subtitle: `بازه زمانی: ${dateRangeLabel}${party.code ? ` | کد: ${party.code}` : ''}${party.mobile ? ` | موبایل: ${party.mobile}` : ''}`,
          columns: [
            { key: 'date', label: 'تاریخ', format: 'date' },
            { key: 'doc', label: 'شماره سند', format: 'text' },
            { key: 'description', label: 'شرح', format: 'text' },
            { key: 'debitRial', label: 'بدهکار', format: 'money', align: 'end' },
            { key: 'creditRial', label: 'بستانکار', format: 'money', align: 'end' },
            { key: 'balanceRial', label: 'مانده', format: 'money', align: 'end' },
          ],
          rows: outRows,
          totals: {
            debitRial: openingDebit + periodDebit,
            creditRial: openingCredit + periodCredit,
            balanceRial: running,
          },
          summary: [
            {
              label: 'مانده اول دوره',
              value: openingBalanceRial,
              format: 'money',
              tone: openingBalanceRial > 0 ? 'warning' : openingBalanceRial < 0 ? 'success' : 'neutral',
            },
            { label: 'جمع بدهکار دوره', value: periodDebit, format: 'money', tone: 'accent' },
            { label: 'جمع بستانکار دوره', value: periodCredit, format: 'money', tone: 'neutral' },
            {
              label: 'مانده نهایی',
              value: running,
              format: 'money',
              tone: running > 0 ? 'warning' : running < 0 ? 'success' : 'neutral',
            },
          ],
          meta: {
            partyId: party.id,
            partyName: party.full_name,
            partyCode: party.code || '',
            partyMobile: party.mobile || '',
            fromDate: fromDate || null,
            toDate: toDate || null,
            openingBalanceRial,
            periodDebitRial: periodDebit,
            periodCreditRial: periodCredit,
            closingBalanceRial: running,
            transactionCount: txEvents.length,
          },
        };
      }

      case 'aging-receivables': {
        const parties = db
          .prepare(
            `SELECT p.id, p.code, p.full_name, p.mobile, p.opening_balance_rial,
              (SELECT MAX(invoice_date) FROM invoices i WHERE i.party_id = p.id AND i.type='sale' AND i.status='finalized') as last_sale_date,
              (${PARTY_TX_DELTA_SQL}) as tx_delta
             FROM parties p`
          )
          .all() as unknown as Array<{
          id: number;
          code: string;
          full_name: string;
          mobile: string;
          opening_balance_rial: number;
          last_sale_date: string | null;
          tx_delta: number;
        }>;
        const rows = parties
          .map((p) => ({ ...p, bal: (p.opening_balance_rial || 0) + (p.tx_delta || 0) }))
          .filter((p) => p.bal > 0)
          .map((p) => {
            const age = p.last_sale_date ? diffDays(p.last_sale_date, today) : 999;
            return {
              code: p.code,
              fullName: p.full_name,
              mobile: p.mobile || '—',
              totalDue: p.bal,
              b0_30: age <= 30 ? p.bal : 0,
              b31_60: age > 30 && age <= 60 ? p.bal : 0,
              b61_90: age > 60 && age <= 90 ? p.bal : 0,
              b90_plus: age > 90 ? p.bal : 0,
            };
          })
          .sort((a, b) => b.totalDue - a.totalDue);

        const totals = rows.reduce(
          (acc, r) => ({
            totalDue: acc.totalDue + r.totalDue,
            b0_30: acc.b0_30 + r.b0_30,
            b31_60: acc.b31_60 + r.b31_60,
            b61_90: acc.b61_90 + r.b61_90,
            b90_plus: acc.b90_plus + r.b90_plus,
          }),
          { totalDue: 0, b0_30: 0, b31_60: 0, b61_90: 0, b90_plus: 0 }
        );
        return {
          key,
          title: 'گزارش سنی مطالبات',
          subtitle: 'طبقه‌بندی مانده بدهکاران بر اساس عمر آخرین خرید',
          columns: [
            { key: 'code', label: 'کد', format: 'text' },
            { key: 'fullName', label: 'مشتری', format: 'text' },
            { key: 'mobile', label: 'موبایل', format: 'text' },
            { key: 'totalDue', label: 'کل بدهی', format: 'money', align: 'end' },
            { key: 'b0_30', label: '۰ تا ۳۰ روز', format: 'money', align: 'end' },
            { key: 'b31_60', label: '۳۱ تا ۶۰ روز', format: 'money', align: 'end' },
            { key: 'b61_90', label: '۶۱ تا ۹۰ روز', format: 'money', align: 'end' },
            { key: 'b90_plus', label: 'بیش از ۹۰ روز', format: 'money', align: 'end' },
          ],
          rows,
          totals,
        };
      }

      case 'sales-by-day': {
        const where: string[] = ["i.status = 'finalized'", "i.is_reversal = 0", "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT i.invoice_date as dt,
              COUNT(CASE WHEN i.type = 'sale' THEN 1 END) as sale_count,
              COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.total_rial ELSE 0 END), 0) as gross_sales,
              COALESCE(SUM(CASE WHEN i.type = 'sale_return' THEN i.total_rial ELSE 0 END), 0) as returns_rial,
              COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.discount_rial ELSE -i.discount_rial END), 0) as discounts_rial,
              COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.tax_rial ELSE -i.tax_rial END), 0) as tax_rial
             FROM invoices i
             WHERE ${where.join(' AND ')}
             GROUP BY i.invoice_date
             ORDER BY i.invoice_date DESC`
          )
          .all(...params) as unknown as Array<{
          dt: string;
          sale_count: number;
          gross_sales: number;
          returns_rial: number;
          discounts_rial: number;
          tax_rial: number;
        }>;
        const outRows = rows.map((r) => ({
          date: r.dt,
          saleCount: r.sale_count,
          grossSales: r.gross_sales,
          returnsRial: r.returns_rial,
          netSales: r.gross_sales - r.returns_rial,
          discountsRial: r.discounts_rial,
          taxRial: r.tax_rial,
        }));
        const totalNet = outRows.reduce((s, r) => s + r.netSales, 0);
        return {
          key,
          title: 'گزارش فروش به تفکیک روز',
          columns: [
            { key: 'date', label: 'تاریخ', format: 'date' },
            { key: 'saleCount', label: 'تعداد فاکتور', format: 'number', align: 'center' },
            { key: 'grossSales', label: 'فروش ناخالص', format: 'money', align: 'end' },
            { key: 'returnsRial', label: 'برگشت از فروش', format: 'money', align: 'end' },
            { key: 'netSales', label: 'فروش خالص', format: 'money', align: 'end' },
            { key: 'discountsRial', label: 'تخفیفات', format: 'money', align: 'end' },
            { key: 'taxRial', label: 'مالیات ارزش افزوده', format: 'money', align: 'end' },
          ],
          rows: outRows,
          summary: [{ label: 'جمع فروش خالص', value: totalNet, format: 'money', tone: 'accent' }],
          totals: {
            saleCount: outRows.reduce((s, r) => s + r.saleCount, 0),
            grossSales: outRows.reduce((s, r) => s + r.grossSales, 0),
            returnsRial: outRows.reduce((s, r) => s + r.returnsRial, 0),
            netSales: totalNet,
            discountsRial: outRows.reduce((s, r) => s + r.discountsRial, 0),
            taxRial: outRows.reduce((s, r) => s + r.taxRial, 0),
          },
        };
      }

      case 'sales-by-product': {
        const where: string[] = ["i.status = 'finalized'", 'i.is_reversal = 0', "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT p.sku, p.name, p.brand,
              SUM(CASE WHEN i.type='sale' THEN ii.quantity ELSE -ii.quantity END) as net_qty,
              SUM(CASE WHEN i.type='sale' THEN ii.line_total_rial ELSE -ii.line_total_rial END) as net_sales
             FROM invoice_items ii
             JOIN invoices i ON i.id = ii.invoice_id
             JOIN products p ON p.id = ii.product_id
             WHERE ${where.join(' AND ')}
             GROUP BY p.id
             ORDER BY net_sales DESC`
          )
          .all(...params) as unknown as Array<{
          sku: string;
          name: string;
          brand: string;
          net_qty: number;
          net_sales: number;
        }>;
        return {
          key,
          title: 'گزارش فروش به تفکیک کالا',
          columns: [
            { key: 'sku', label: 'کد کالا', format: 'text' },
            { key: 'name', label: 'نام کالا', format: 'text' },
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'netQty', label: 'تعداد خالص', format: 'number', align: 'center' },
            { key: 'netSales', label: 'فروش خالص', format: 'money', align: 'end' },
          ],
          rows: rows.map((r) => ({
            sku: r.sku,
            name: r.name,
            brand: r.brand || '—',
            netQty: r.net_qty,
            netSales: r.net_sales,
          })),
          totals: {
            netQty: rows.reduce((s, r) => s + r.net_qty, 0),
            netSales: rows.reduce((s, r) => s + r.net_sales, 0),
          },
        };
      }

      case 'sales-by-brand': {
        const where: string[] = ["i.status = 'finalized'", 'i.is_reversal = 0', "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT COALESCE(NULLIF(TRIM(p.brand), ''), 'بدون برند') as brand,
              COUNT(DISTINCT p.id) as sku_count,
              SUM(CASE WHEN i.type='sale' THEN ii.quantity ELSE -ii.quantity END) as net_qty,
              SUM(CASE WHEN i.type='sale' THEN ii.line_total_rial ELSE -ii.line_total_rial END) as net_sales
             FROM invoice_items ii
             JOIN invoices i ON i.id = ii.invoice_id
             JOIN products p ON p.id = ii.product_id
             WHERE ${where.join(' AND ')}
             GROUP BY COALESCE(NULLIF(TRIM(p.brand), ''), 'بدون برند')
             ORDER BY net_sales DESC`
          )
          .all(...params) as unknown as Array<{
          brand: string;
          sku_count: number;
          net_qty: number;
          net_sales: number;
        }>;
        return {
          key,
          title: 'گزارش فروش به تفکیک برند',
          columns: [
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'skuCount', label: 'تنوع کالا', format: 'number', align: 'center' },
            { key: 'netQty', label: 'تعداد خالص', format: 'number', align: 'center' },
            { key: 'netSales', label: 'فروش خالص', format: 'money', align: 'end' },
          ],
          rows: rows.map((r) => ({
            brand: r.brand,
            skuCount: r.sku_count,
            netQty: r.net_qty,
            netSales: r.net_sales,
          })),
          totals: {
            netQty: rows.reduce((s, r) => s + r.net_qty, 0),
            netSales: rows.reduce((s, r) => s + r.net_sales, 0),
          },
        };
      }

      case 'sales-by-user': {
        const where: string[] = ["i.status = 'finalized'", 'i.is_reversal = 0', "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT COALESCE(u.full_name, 'نامشخص') as user_name,
              COUNT(CASE WHEN i.type = 'sale' THEN 1 END) as invoice_count,
              COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.total_rial ELSE -i.total_rial END), 0) as total_sales,
              COALESCE(SUM(CASE WHEN i.type = 'sale' THEN i.discount_rial ELSE -i.discount_rial END), 0) as total_discount
             FROM invoices i
             LEFT JOIN users u ON u.id = i.created_by
             WHERE ${where.join(' AND ')}
             GROUP BY i.created_by
             ORDER BY total_sales DESC`
          )
          .all(...params) as unknown as Array<{
          user_name: string;
          invoice_count: number;
          total_sales: number;
          total_discount: number;
        }>;
        return {
          key,
          title: 'گزارش فروش به تفکیک کاربر / فروشنده',
          columns: [
            { key: 'userName', label: 'نام کاربر', format: 'text' },
            { key: 'invoiceCount', label: 'تعداد فاکتور', format: 'number', align: 'center' },
            { key: 'totalSales', label: 'جمع فروش', format: 'money', align: 'end' },
            { key: 'totalDiscount', label: 'جمع تخفیفات', format: 'money', align: 'end' },
          ],
          rows: rows.map((r) => ({
            userName: r.user_name,
            invoiceCount: r.invoice_count,
            totalSales: r.total_sales,
            totalDiscount: r.total_discount,
          })),
          totals: {
            invoiceCount: rows.reduce((s, r) => s + r.invoice_count, 0),
            totalSales: rows.reduce((s, r) => s + r.total_sales, 0),
            totalDiscount: rows.reduce((s, r) => s + r.total_discount, 0),
          },
        };
      }

      case 'profit-by-invoice': {
        const where: string[] = ["i.status = 'finalized'", 'i.is_reversal = 0', "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT i.invoice_number, i.invoice_date, i.type, COALESCE(p.full_name, 'مشتری متفرقه') as party_name,
              CASE WHEN i.type = 'sale' THEN 1 ELSE -1 END * (i.subtotal_rial - i.discount_rial + i.delivery_fee_rial + i.installation_fee_rial) as revenue_ex_vat,
              CASE WHEN i.type = 'sale' THEN 1 ELSE -1 END * COALESCE((SELECT SUM(ROUND(ii.quantity * ii.unit_cost_rial)) FROM invoice_items ii WHERE ii.invoice_id = i.id), 0) as cogs_rial,
              CASE WHEN i.type = 'sale' THEN 1 ELSE -1 END * COALESCE(i.installer_commission_rial, 0) as installer_commission_rial
             FROM invoices i
             LEFT JOIN parties p ON p.id = i.party_id
             WHERE ${where.join(' AND ')}
             ORDER BY i.invoice_date DESC, i.id DESC`
          )
          .all(...params) as unknown as Array<{
          invoice_number: string;
          invoice_date: string;
          type: string;
          party_name: string;
          revenue_ex_vat: number;
          cogs_rial: number;
          installer_commission_rial: number;
        }>;
        const outRows = rows.map((r) => {
          const cost = Math.round(r.cogs_rial + (r.installer_commission_rial || 0));
          const profit = r.revenue_ex_vat - cost;
          const margin = r.revenue_ex_vat !== 0 ? Math.round((profit / r.revenue_ex_vat) * 1000) / 10 : 0;
          return {
            invoiceNumber: r.invoice_number,
            invoiceDate: r.invoice_date,
            partyName: r.party_name,
            revenue: r.revenue_ex_vat,
            cogs: cost,
            profit,
            margin,
          };
        });
        const totalRev = outRows.reduce((s, r) => s + r.revenue, 0);
        const totalProfit = outRows.reduce((s, r) => s + r.profit, 0);
        return {
          key,
          title: 'سود ناخالص به تفکیک فاکتور',
          subtitle: 'محاسبه بدون مالیات بر ارزش افزوده و با کسر بهای تمام‌شده میانگین موزون',
          columns: [
            { key: 'invoiceNumber', label: 'شماره فاکتور', format: 'text' },
            { key: 'invoiceDate', label: 'تاریخ', format: 'date' },
            { key: 'partyName', label: 'مشتری', format: 'text' },
            { key: 'revenue', label: 'درآمد خالص', format: 'money', align: 'end' },
            { key: 'cogs', label: 'بهای تمام‌شده', format: 'money', align: 'end' },
            { key: 'profit', label: 'سود', format: 'money', align: 'end' },
            { key: 'margin', label: 'حاشیه سود (%)', format: 'percent', align: 'center' },
          ],
          rows: outRows,
          summary: [
            { label: 'جمع درآمد خالص', value: totalRev, format: 'money' },
            { label: 'جمع سود', value: totalProfit, format: 'money', tone: totalProfit >= 0 ? 'success' : 'danger' },
            {
              label: 'میانگین حاشیه سود',
              value: totalRev > 0 ? Math.round((totalProfit / totalRev) * 1000) / 10 : 0,
              format: 'percent',
            },
          ],
          totals: {
            revenue: totalRev,
            cogs: outRows.reduce((s, r) => s + r.cogs, 0),
            profit: totalProfit,
          },
        };
      }

      case 'profit-by-product': {
        const where: string[] = ["i.status = 'finalized'", 'i.is_reversal = 0', "i.type IN ('sale','sale_return')"];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT p.sku, p.name, p.brand,
              SUM(CASE WHEN i.type='sale' THEN ii.quantity ELSE -ii.quantity END) as net_qty,
              SUM(CASE WHEN i.type='sale' THEN (ii.line_total_rial - ii.tax_rial) ELSE -(ii.line_total_rial - ii.tax_rial) END) as net_rev,
              SUM(CASE WHEN i.type='sale' THEN (ii.quantity * ii.unit_cost_rial) ELSE -(ii.quantity * ii.unit_cost_rial) END) as net_cost
             FROM invoice_items ii
             JOIN invoices i ON i.id = ii.invoice_id
             JOIN products p ON p.id = ii.product_id
             WHERE ${where.join(' AND ')}
             GROUP BY p.id
             ORDER BY (net_rev - net_cost) DESC`
          )
          .all(...params) as unknown as Array<{
          sku: string;
          name: string;
          brand: string;
          net_qty: number;
          net_rev: number;
          net_cost: number;
        }>;
        const outRows = rows.map((r) => {
          const rev = Math.round(r.net_rev);
          const cost = Math.round(r.net_cost);
          const profit = rev - cost;
          return {
            sku: r.sku,
            name: r.name,
            brand: r.brand || '—',
            netQty: r.net_qty,
            revenue: rev,
            cost,
            profit,
            margin: rev > 0 ? Math.round((profit / rev) * 1000) / 10 : 0,
          };
        });
        return {
          key,
          title: 'سود به تفکیک کالا',
          columns: [
            { key: 'sku', label: 'کد کالا', format: 'text' },
            { key: 'name', label: 'نام کالا', format: 'text' },
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'netQty', label: 'تعداد خالص', format: 'number', align: 'center' },
            { key: 'revenue', label: 'فروش بدون مالیات', format: 'money', align: 'end' },
            { key: 'cost', label: 'بهای تمام‌شده', format: 'money', align: 'end' },
            { key: 'profit', label: 'سود خالص', format: 'money', align: 'end' },
            { key: 'margin', label: 'حاشیه سود (%)', format: 'percent', align: 'center' },
          ],
          rows: outRows,
          totals: {
            revenue: outRows.reduce((s, r) => s + r.revenue, 0),
            cost: outRows.reduce((s, r) => s + r.cost, 0),
            profit: outRows.reduce((s, r) => s + r.profit, 0),
          },
        };
      }

      case 'inventory-value': {
        const whFilter = filters.warehouseId ? 'AND sm.warehouse_id = ?' : '';
        const params: Array<string | number> = [];
        if (filters.warehouseId) params.push(filters.warehouseId);
        const rows = db
          .prepare(
            `SELECT p.sku, p.name, p.brand, p.unit, p.avg_cost_rial, p.retail_price_rial,
              COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id ${whFilter}), 0) as qty
             FROM products p
             WHERE p.is_active = 1
             ORDER BY (qty * p.avg_cost_rial) DESC`
          )
          .all(...params) as unknown as Array<{
          sku: string;
          name: string;
          brand: string;
          unit: string;
          avg_cost_rial: number;
          retail_price_rial: number;
          qty: number;
        }>;
        const outRows = rows
          .filter((r) => r.qty !== 0)
          .map((r) => ({
            sku: r.sku,
            name: r.name,
            brand: r.brand || '—',
            qty: r.qty,
            avgCost: r.avg_cost_rial,
            totalCostValue: Math.round(r.qty * r.avg_cost_rial),
            totalRetailValue: Math.round(r.qty * r.retail_price_rial),
          }));
        const totalCost = outRows.reduce((s, r) => s + r.totalCostValue, 0);
        const totalRetail = outRows.reduce((s, r) => s + r.totalRetailValue, 0);
        return {
          key,
          title: 'گزارش ارزش ریالی موجودی انبار',
          subtitle: 'ارزیابی بر اساس قیمت میانگین موزون و مقایسه با ارزش فروش مصرف‌کننده',
          columns: [
            { key: 'sku', label: 'کد کالا', format: 'text' },
            { key: 'name', label: 'نام کالا', format: 'text' },
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'qty', label: 'موجودی', format: 'number', align: 'center' },
            { key: 'avgCost', label: 'میانگین موزون', format: 'money', align: 'end' },
            { key: 'totalCostValue', label: 'ارزش تمام‌شده', format: 'money', align: 'end' },
            { key: 'totalRetailValue', label: 'ارزش فروش', format: 'money', align: 'end' },
          ],
          rows: outRows,
          summary: [
            { label: 'ارزش کل تمام‌شده موجودی', value: totalCost, format: 'money', tone: 'accent' },
            { label: 'ارزش بالقوه فروش', value: totalRetail, format: 'money', tone: 'success' },
          ],
          totals: {
            qty: outRows.reduce((s, r) => s + r.qty, 0),
            totalCostValue: totalCost,
            totalRetailValue: totalRetail,
          },
        };
      }

      case 'stock-card': {
        const where: string[] = ['1=1'];
        const params: Array<string | number> = [];
        if (filters.productId) {
          where.push('sm.product_id = ?');
          params.push(filters.productId);
        }
        if (filters.warehouseId) {
          where.push('sm.warehouse_id = ?');
          params.push(filters.warehouseId);
        }
        if (fromDate) {
          where.push('sm.movement_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('sm.movement_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT sm.movement_date, p.sku, p.name as product_name, w.name as warehouse_name,
              sm.movement_type, sm.quantity, sm.unit_cost_rial, sm.note
             FROM stock_movements sm
             JOIN products p ON p.id = sm.product_id
             JOIN warehouses w ON w.id = sm.warehouse_id
             WHERE ${where.join(' AND ')}
             ORDER BY sm.movement_date ASC, sm.id ASC
             LIMIT 2000`
          )
          .all(...params) as unknown as Array<{
          movement_date: string;
          sku: string;
          product_name: string;
          warehouse_name: string;
          movement_type: MovementType;
          quantity: number;
          unit_cost_rial: number | null;
          note: string;
        }>;
        const canCost = ['admin', 'accountant'].includes(role);
        let running = 0;
        const outRows: Array<Record<string, string | number | undefined>> = [];
        if (filters.productId && fromDate) {
          const priorWhere = ['sm.product_id = ?', 'sm.movement_date < ?'];
          const priorParams: Array<string | number> = [filters.productId, fromDate];
          if (filters.warehouseId) {
            priorWhere.push('sm.warehouse_id = ?');
            priorParams.push(filters.warehouseId);
          }
          const priorRow = db
            .prepare(`SELECT COALESCE(SUM(sm.quantity), 0) as qty FROM stock_movements sm WHERE ${priorWhere.join(' AND ')}`)
            .get(...priorParams) as unknown as { qty: number };
          running = priorRow?.qty || 0;
          if (running !== 0) {
            outRows.push({
              date: 'اول دوره',
              sku: '—',
              productName: '—',
              warehouseName: '—',
              type: 'مانده قبل از بازه',
              qtyIn: running > 0 ? running : 0,
              qtyOut: running < 0 ? Math.abs(running) : 0,
              balance: running,
              ...(canCost ? { unitCost: 0 } : {}),
              note: `مانده تا قبل از ${formatJalali(fromDate)}`,
            });
          }
        }
        for (const r of rows) {
          running += r.quantity;
          outRows.push({
            date: r.movement_date,
            sku: r.sku,
            productName: r.product_name,
            warehouseName: r.warehouse_name,
            type: MOVEMENT_TYPE_LABELS[r.movement_type] || r.movement_type,
            qtyIn: r.quantity > 0 ? r.quantity : 0,
            qtyOut: r.quantity < 0 ? Math.abs(r.quantity) : 0,
            balance: filters.productId ? running : undefined,
            ...(canCost ? { unitCost: r.unit_cost_rial ?? 0 } : {}),
            note: r.note || '—',
          });
        }
        const columns: ReportResponse['columns'] = [
          { key: 'date', label: 'تاریخ', format: 'date' },
          { key: 'sku', label: 'کد کالا', format: 'text' },
          { key: 'productName', label: 'نام کالا', format: 'text' },
          { key: 'warehouseName', label: 'انبار', format: 'text' },
          { key: 'type', label: 'نوع گردش', format: 'text' },
          { key: 'qtyIn', label: 'وارده', format: 'number', align: 'center' },
          { key: 'qtyOut', label: 'صادره', format: 'number', align: 'center' },
        ];
        if (filters.productId) {
          columns.push({ key: 'balance', label: 'مانده', format: 'number', align: 'center' });
        }
        if (canCost) {
          columns.push({ key: 'unitCost', label: 'بهای واحد', format: 'money', align: 'end' });
        }
        columns.push({ key: 'note', label: 'شرح', format: 'text' });
        return {
          key,
          title: 'کاردکس کالا (گردش انبار)',
          columns,
          rows: outRows,
        };
      }

      case 'slow-moving': {
        const days = Math.max(7, Math.min(365, filters.days || 60));
        const cutoff = addDays(today, -days);
        const rows = db
          .prepare(
            `SELECT p.sku, p.name, p.brand, p.avg_cost_rial,
              COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) as qty,
              (SELECT MAX(i.invoice_date) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
                WHERE ii.product_id = p.id AND i.type = 'sale' AND i.status = 'finalized' AND i.is_reversal = 0) as last_sale_date
             FROM products p
             WHERE p.is_active = 1
             HAVING qty > 0 AND (last_sale_date IS NULL OR last_sale_date < ?)
             ORDER BY COALESCE(last_sale_date, '0000-01-01') ASC`
          )
          .all(cutoff) as unknown as Array<{
          sku: string;
          name: string;
          brand: string;
          avg_cost_rial: number;
          qty: number;
          last_sale_date: string | null;
        }>;
        const canCost = ['admin', 'accountant'].includes(role);
        return {
          key,
          title: `کالاهای کم‌فروش / راکد (بیش از ${days} روز بدون فروش)`,
          columns: [
            { key: 'sku', label: 'کد کالا', format: 'text' },
            { key: 'name', label: 'نام کالا', format: 'text' },
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'qty', label: 'موجودی فعلی', format: 'number', align: 'center' },
            { key: 'lastSaleDate', label: 'آخرین فروش', format: 'date' },
            ...(canCost ? [{ key: 'tiedValue', label: 'سرمایه راکد', format: 'money' as const, align: 'end' as const }] : []),
          ],
          rows: rows.map((r) => ({
            sku: r.sku,
            name: r.name,
            brand: r.brand || '—',
            qty: r.qty,
            lastSaleDate: r.last_sale_date || '—',
            ...(canCost ? { tiedValue: Math.round(r.qty * r.avg_cost_rial) } : {}),
          })),
        };
      }

      case 'reorder-list': {
        const rows = db
          .prepare(
            `SELECT p.sku, p.name, p.brand, p.unit, p.min_stock, p.max_stock,
              COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = p.id), 0) as qty
             FROM products p
             WHERE p.is_active = 1 AND p.min_stock > 0
             HAVING qty <= p.min_stock
             ORDER BY (qty - p.min_stock) ASC`
          )
          .all() as unknown as Array<{
          sku: string;
          name: string;
          brand: string;
          unit: string;
          min_stock: number;
          max_stock: number;
          qty: number;
        }>;
        return {
          key,
          title: 'لیست سفارش خرید (نقطه سفارش)',
          subtitle: 'کالاهایی که موجودی آن‌ها به حداقل تعریف‌شده رسیده یا کمتر است',
          columns: [
            { key: 'sku', label: 'کد کالا', format: 'text' },
            { key: 'name', label: 'نام کالا', format: 'text' },
            { key: 'brand', label: 'برند', format: 'text' },
            { key: 'qty', label: 'موجودی فعلی', format: 'number', align: 'center' },
            { key: 'minStock', label: 'حداقل موجودی', format: 'number', align: 'center' },
            { key: 'suggestedOrder', label: 'پیشنهاد سفارش', format: 'number', align: 'center' },
          ],
          rows: rows.map((r) => ({
            sku: r.sku,
            name: r.name,
            brand: r.brand || '—',
            qty: r.qty,
            minStock: r.min_stock,
            suggestedOrder: Math.max(0, (r.max_stock > 0 ? r.max_stock : r.min_stock * 2) - r.qty),
          })),
        };
      }

      case 'checks-report': {
        const where: string[] = ['1=1'];
        const params: Array<string | number> = [];
        if (filters.direction === 'receivable' || filters.direction === 'payable') {
          where.push('c.direction = ?');
          params.push(filters.direction);
        }
        if (filters.status) {
          where.push('c.status = ?');
          params.push(filters.status);
        }
        if (fromDate) {
          where.push('c.due_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('c.due_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT c.direction, c.check_number, c.sayad_id, c.bank_name, p.full_name as party_name,
              c.issue_date, c.due_date, c.amount_rial, c.status
             FROM checks c
             LEFT JOIN parties p ON p.id = c.party_id
             WHERE ${where.join(' AND ')}
             ORDER BY c.due_date ASC, c.id DESC`
          )
          .all(...params) as unknown as Array<{
          direction: 'receivable' | 'payable';
          check_number: string;
          sayad_id: string;
          bank_name: string;
          party_name: string | null;
          issue_date: string;
          due_date: string;
          amount_rial: number;
          status: CheckStatus;
        }>;
        const totalAmt = rows.reduce((s, r) => s + r.amount_rial, 0);
        return {
          key,
          title: 'گزارش چک‌های دریافتی و پرداختی',
          columns: [
            { key: 'direction', label: 'نوع', format: 'text' },
            { key: 'checkNumber', label: 'شماره چک', format: 'text' },
            { key: 'sayadId', label: 'شناسه صیاد', format: 'text' },
            { key: 'bankName', label: 'بانک', format: 'text' },
            { key: 'partyName', label: 'طرف حساب', format: 'text' },
            { key: 'dueDate', label: 'سررسید', format: 'date' },
            { key: 'status', label: 'وضعیت', format: 'text' },
            { key: 'amountRial', label: 'مبلغ', format: 'money', align: 'end' },
          ],
          rows: rows.map((r) => ({
            direction: r.direction === 'receivable' ? 'دریافتی' : 'پرداختی',
            checkNumber: r.check_number,
            sayadId: r.sayad_id || '—',
            bankName: r.bank_name,
            partyName: r.party_name || '—',
            dueDate: r.due_date,
            status: CHECK_STATUS_LABELS[r.status] || r.status,
            amountRial: r.amount_rial,
          })),
          totals: { amountRial: totalAmt },
          summary: [
            { label: 'تعداد چک‌ها', value: rows.length, format: 'number' },
            { label: 'جمع مبلغ چک‌ها', value: totalAmt, format: 'money', tone: 'accent' },
          ],
        };
      }

      case 'installments-report': {
        const where: string[] = ['1=1'];
        const params: Array<string | number> = [];
        if (filters.status) {
          where.push('inst.status = ?');
          params.push(filters.status);
        }
        if (fromDate) {
          where.push('inst.due_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('inst.due_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT ip.plan_number, p.full_name as party_name, p.mobile,
              inst.sequence_no, inst.due_date, inst.amount_rial, inst.paid_rial, inst.status
             FROM installments inst
             JOIN installment_plans ip ON ip.id = inst.plan_id
             JOIN parties p ON p.id = ip.party_id
             WHERE ${where.join(' AND ')}
             ORDER BY inst.due_date ASC, inst.id ASC`
          )
          .all(...params) as unknown as Array<{
          plan_number: string;
          party_name: string;
          mobile: string;
          sequence_no: number;
          due_date: string;
          amount_rial: number;
          paid_rial: number;
          status: InstallmentStatus;
        }>;
        const totalAmt = rows.reduce((s, r) => s + r.amount_rial, 0);
        const totalPaid = rows.reduce((s, r) => s + r.paid_rial, 0);
        return {
          key,
          title: 'گزارش اقساط و معوقات',
          columns: [
            { key: 'planNumber', label: 'شماره قرارداد', format: 'text' },
            { key: 'partyName', label: 'مشتری', format: 'text' },
            { key: 'mobile', label: 'موبایل', format: 'text' },
            { key: 'seq', label: 'شماره قسط', format: 'number', align: 'center' },
            { key: 'dueDate', label: 'سررسید', format: 'date' },
            { key: 'amountRial', label: 'مبلغ قسط', format: 'money', align: 'end' },
            { key: 'paidRial', label: 'پرداخت‌شده', format: 'money', align: 'end' },
            { key: 'remainingRial', label: 'باقی‌مانده', format: 'money', align: 'end' },
            { key: 'status', label: 'وضعیت', format: 'text' },
          ],
          rows: rows.map((r) => ({
            planNumber: r.plan_number,
            partyName: r.party_name,
            mobile: r.mobile || '—',
            seq: r.sequence_no,
            dueDate: r.due_date,
            amountRial: r.amount_rial,
            paidRial: r.paid_rial,
            remainingRial: Math.max(0, r.amount_rial - r.paid_rial),
            status:
              r.status !== 'paid' && r.due_date < today
                ? 'سررسید گذشته'
                : INSTALLMENT_STATUS_LABELS[r.status] || r.status,
          })),
          totals: {
            amountRial: totalAmt,
            paidRial: totalPaid,
            remainingRial: Math.max(0, totalAmt - totalPaid),
          },
        };
      }

      case 'vat-summary': {
        const where: string[] = [
          "i.status = 'finalized'",
          'i.is_reversal = 0',
          "i.type IN ('sale','sale_return','purchase','purchase_return')",
        ];
        const params: Array<string | number> = [];
        if (fromDate) {
          where.push('i.invoice_date >= ?');
          params.push(fromDate);
        }
        if (toDate) {
          where.push('i.invoice_date <= ?');
          params.push(toDate);
        }
        const rows = db
          .prepare(
            `SELECT i.type, COUNT(*) as cnt,
              SUM(i.subtotal_rial - i.discount_rial) as taxable_base,
              SUM(i.tax_rial) as vat_rial,
              SUM(i.total_rial) as total_rial
             FROM invoices i
             WHERE ${where.join(' AND ')}
             GROUP BY i.type`
          )
          .all(...params) as unknown as Array<{
          type: string;
          cnt: number;
          taxable_base: number;
          vat_rial: number;
          total_rial: number;
        }>;
        const typeMap: Record<string, string> = {
          sale: 'فروش',
          sale_return: 'برگشت از فروش',
          purchase: 'خرید',
          purchase_return: 'برگشت از خرید',
        };
        let outputVat = 0;
        let inputVat = 0;
        const outRows = rows.map((r) => {
          if (r.type === 'sale') outputVat += r.vat_rial;
          if (r.type === 'sale_return') outputVat -= r.vat_rial;
          if (r.type === 'purchase') inputVat += r.vat_rial;
          if (r.type === 'purchase_return') inputVat -= r.vat_rial;
          return {
            typeLabel: typeMap[r.type] || r.type,
            count: r.cnt,
            taxableBase: r.taxable_base,
            vatRial: r.vat_rial,
            totalRial: r.total_rial,
          };
        });
        const netPayable = outputVat - inputVat;
        return {
          key,
          title: 'خلاصه مالیات بر ارزش افزوده (VAT)',
          subtitle: 'مقایسه مالیات ارزش افزوده فروش و خرید جهت اظهارنامه فصلی',
          columns: [
            { key: 'typeLabel', label: 'نوع عملیات', format: 'text' },
            { key: 'count', label: 'تعداد فاکتور', format: 'number', align: 'center' },
            { key: 'taxableBase', label: 'مبلغ مشمول مالیات', format: 'money', align: 'end' },
            { key: 'vatRial', label: 'مالیات ارزش افزوده', format: 'money', align: 'end' },
            { key: 'totalRial', label: 'جمع کل فاکتورها', format: 'money', align: 'end' },
          ],
          rows: outRows,
          summary: [
            { label: 'خالص مالیات فروش (بدهی)', value: outputVat, format: 'money', tone: 'warning' },
            { label: 'خالص مالیات خرید (اعتبار)', value: inputVat, format: 'money', tone: 'accent' },
            {
              label: netPayable >= 0 ? 'مبلغ قابل پرداخت به سازمان' : 'مازاد اعتبار مالیاتی',
              value: Math.abs(netPayable),
              format: 'money',
              tone: netPayable >= 0 ? 'danger' : 'success',
            },
          ],
        };
      }
    }
  },

  async exportToExcel(key: ReportKey, filters: ReportFilterParams, role: UserRole): Promise<{ filename: string; buffer: Buffer }> {
    const report = this.generate(key, filters, role);
    const settings = settingsRepo.getAll();
    const isToman = settings.displayCurrency === 'toman';

    const wb = new ExcelJS.Workbook();
    wb.creator = settings.shopName;
    const sheetName = report.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 30) || 'گزارش';
    const ws = wb.addWorksheet(sheetName, {
      views: [{ rightToLeft: true }],
      pageSetup: {
        paperSize: 9,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    const unitLabel = isToman ? 'تومان' : 'ریال';
    ws.addRow([safeExcelText(`${settings.shopName} — ${report.title}`)]);
    ws.getRow(1).font = { bold: true, size: 13 };
    if (report.subtitle) {
      ws.addRow([safeExcelText(report.subtitle)]);
    }
    ws.addRow([`تاریخ گزارش: ${formatJalali(todayIsoDate())} | واحد: ${unitLabel}`]);

    if (report.summary && report.summary.length > 0) {
      const summaryLine = report.summary.map((s) => {
        if (s.format === 'money' && typeof s.value === 'number') {
          const v = isToman ? s.value / 10 : s.value;
          const hasFrac = Math.abs(v % 1) > 0.001;
          return `${s.label}: ${v.toLocaleString('en-US', { minimumFractionDigits: hasFrac ? 1 : 0, maximumFractionDigits: hasFrac ? 1 : 0 })} ${unitLabel}`;
        }
        return `${s.label}: ${s.value}`;
      });
      const sumRow = ws.addRow([safeExcelText(summaryLine.join('   |   '))]);
      sumRow.font = { bold: true, size: 11 };
    }
    ws.addRow([]);

    const headerRow = ws.addRow(
      report.columns.map((c) => (c.format === 'money' ? `${c.label} (${unitLabel})` : c.label))
    );
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.pageSetup.printTitlesRow = `${headerRow.number}:${headerRow.number}`;

    for (const row of report.rows) {
      ws.addRow(
        report.columns.map((c) => {
          const val = row[c.key];
          if (val === undefined || val === null) return '';
          if (c.format === 'money' && typeof val === 'number') {
            return isToman ? val / 10 : val;
          }
          if (c.format === 'date' && typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
            return formatJalali(val);
          }
          if (typeof val === 'string') return safeExcelText(val);
          return val;
        })
      );
    }

    if (report.totals) {
      const totalRow = ws.addRow(
        report.columns.map((c, idx) => {
          if (idx === 0) return 'جمع کل';
          const val = report.totals?.[c.key];
          if (val === undefined) return '';
          if (c.format === 'money' && typeof val === 'number') {
            return isToman ? val / 10 : val;
          }
          if (typeof val === 'string') return safeExcelText(val);
          return val;
        })
      );
      totalRow.font = { bold: true };
      totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F3F5' } };
    }

    ws.columns.forEach((col, i) => {
      const format = report.columns[i]?.format;
      col.width = format === 'money' ? 18 : format === 'text' ? 26 : 15;
    });

    const out = await wb.xlsx.writeBuffer();
    return {
      filename: `report-${key}-${todayIsoDate()}.xlsx`,
      buffer: Buffer.from(out),
    };
  },
};
