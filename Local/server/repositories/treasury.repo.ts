import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  CashBankAccount,
  CashBankType,
  DailyCashClosing,
  ExpenseCategory,
  PaginatedResult,
  PaymentDirection,
  PaymentMethod,
  TreasuryTransaction,
} from '../../shared/types.ts';

interface CashBankRow {
  id: number;
  name: string;
  type: CashBankType;
  bank_name: string;
  account_number: string;
  card_number: string;
  iban: string;
  opening_balance_rial: number;
  current_balance_rial: number;
  is_active: number;
  note: string;
  created_at: string;
}

const CASH_BANK_BALANCE_SQL = `
  cb.opening_balance_rial
  + COALESCE((
    SELECT SUM(pm.amount_rial) FROM payments pm
    WHERE pm.cash_bank_id = cb.id
      AND pm.direction = 'in'
      AND pm.method != 'check'
      AND NOT (pm.method = 'installment' AND pm.invoice_id IS NOT NULL AND pm.installment_plan_id IS NULL)
  ), 0)
  - COALESCE((
    SELECT SUM(pm.amount_rial) FROM payments pm
    WHERE pm.cash_bank_id = cb.id
      AND pm.direction = 'out'
      AND pm.method != 'check'
      AND NOT (pm.method = 'installment' AND pm.invoice_id IS NOT NULL AND pm.installment_plan_id IS NULL)
  ), 0)
  - COALESCE((
    SELECT SUM(pm.amount_rial) FROM payments pm
    WHERE pm.cash_bank_id = cb.id
      AND pm.direction = 'transfer'
  ), 0)
  + COALESCE((
    SELECT SUM(pm.amount_rial) FROM payments pm
    WHERE pm.target_cash_bank_id = cb.id
      AND pm.direction = 'transfer'
  ), 0)
`;

function mapCashBank(r: CashBankRow): CashBankAccount {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    bankName: r.bank_name || '',
    accountNumber: r.account_number || '',
    cardNumber: r.card_number || '',
    iban: r.iban || '',
    openingBalanceRial: r.opening_balance_rial || 0,
    currentBalanceRial: r.current_balance_rial ?? r.opening_balance_rial ?? 0,
    isActive: Boolean(r.is_active),
    note: r.note || '',
    createdAt: r.created_at,
  };
}

export const treasuryRepo = {
  listAccounts(activeOnly = false, db: DatabaseSync = getDb()): CashBankAccount[] {
    const where = activeOnly ? 'WHERE cb.is_active = 1' : '';
    const rows = db
      .prepare(`SELECT cb.*, (${CASH_BANK_BALANCE_SQL}) AS current_balance_rial FROM cash_banks cb ${where} ORDER BY cb.id ASC`)
      .all() as unknown as CashBankRow[];
    return rows.map(mapCashBank);
  },

  findAccountById(id: number, db: DatabaseSync = getDb()): CashBankAccount | null {
    const row = db
      .prepare(`SELECT cb.*, (${CASH_BANK_BALANCE_SQL}) AS current_balance_rial FROM cash_banks cb WHERE cb.id = ?`)
      .get(id) as unknown as CashBankRow | undefined;
    return row ? mapCashBank(row) : null;
  },

  createAccount(
    data: {
      name: string;
      type: CashBankType;
      bankName: string;
      accountNumber: string;
      cardNumber: string;
      iban: string;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): CashBankAccount {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO cash_banks (
          name, type, bank_name, account_number, card_number, iban,
          opening_balance_rial, is_active, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.name,
        data.type,
        data.bankName,
        data.accountNumber,
        data.cardNumber,
        data.iban,
        data.openingBalanceRial,
        data.isActive ? 1 : 0,
        data.note,
        now
      );
    return this.findAccountById(Number(res.lastInsertRowid), db)!;
  },

  updateAccount(
    id: number,
    data: {
      name: string;
      type: CashBankType;
      bankName: string;
      accountNumber: string;
      cardNumber: string;
      iban: string;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): CashBankAccount {
    db.prepare(
      `UPDATE cash_banks SET
        name = ?, type = ?, bank_name = ?, account_number = ?, card_number = ?,
        iban = ?, opening_balance_rial = ?, is_active = ?, note = ?
       WHERE id = ?`
    ).run(
      data.name,
      data.type,
      data.bankName,
      data.accountNumber,
      data.cardNumber,
      data.iban,
      data.openingBalanceRial,
      data.isActive ? 1 : 0,
      data.note,
      id
    );
    return this.findAccountById(id, db)!;
  },

  listExpenseCategories(activeOnly = false, db: DatabaseSync = getDb()): ExpenseCategory[] {
    const where = activeOnly ? 'WHERE is_active = 1' : '';
    const rows = db
      .prepare(`SELECT * FROM expense_categories ${where} ORDER BY name ASC`)
      .all() as unknown as Array<{
      id: number;
      name: string;
      note: string;
      is_active: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      note: r.note,
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
    }));
  },

  findExpenseCategoryById(id: number, db: DatabaseSync = getDb()): ExpenseCategory | null {
    const r = db
      .prepare('SELECT * FROM expense_categories WHERE id = ?')
      .get(id) as unknown as
      | { id: number; name: string; note: string; is_active: number; created_at: string }
      | undefined;
    if (!r) return null;
    return { id: r.id, name: r.name, note: r.note, isActive: Boolean(r.is_active), createdAt: r.created_at };
  },

  createExpenseCategory(
    data: { name: string; note: string; isActive: boolean },
    db: DatabaseSync = getDb()
  ): ExpenseCategory {
    const now = new Date().toISOString();
    const res = db
      .prepare('INSERT INTO expense_categories (name, note, is_active, created_at) VALUES (?, ?, ?, ?)')
      .run(data.name, data.note, data.isActive ? 1 : 0, now);
    return this.findExpenseCategoryById(Number(res.lastInsertRowid), db)!;
  },

  updateExpenseCategory(
    id: number,
    data: { name: string; note: string; isActive: boolean },
    db: DatabaseSync = getDb()
  ): ExpenseCategory {
    db.prepare('UPDATE expense_categories SET name = ?, note = ?, is_active = ? WHERE id = ?').run(
      data.name,
      data.note,
      data.isActive ? 1 : 0,
      id
    );
    return this.findExpenseCategoryById(id, db)!;
  },

  insertTransaction(
    data: {
      partyId?: number | null;
      invoiceId?: number | null;
      cashBankId: number | null;
      targetCashBankId?: number | null;
      expenseCategoryId?: number | null;
      checkId?: number | null;
      installmentPlanId?: number | null;
      installmentId?: number | null;
      direction: PaymentDirection;
      method: PaymentMethod;
      amountRial: number;
      paymentDate: string;
      referenceNo?: string;
      note?: string;
      createdBy?: number | null;
    },
    db: DatabaseSync = getDb()
  ): number {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO payments (
          party_id, invoice_id, cash_bank_id, target_cash_bank_id, expense_category_id,
          check_id, installment_plan_id, installment_id,
          direction, method, amount_rial, payment_date, reference_no, note, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.partyId ?? null,
        data.invoiceId ?? null,
        data.cashBankId ?? null,
        data.targetCashBankId ?? null,
        data.expenseCategoryId ?? null,
        data.checkId ?? null,
        data.installmentPlanId ?? null,
        data.installmentId ?? null,
        data.direction,
        data.method,
        Math.round(data.amountRial),
        data.paymentDate,
        data.referenceNo || '',
        data.note || '',
        data.createdBy ?? null,
        now
      );
    return Number(res.lastInsertRowid);
  },

  listTransactions(
    query: ListQuery,
    filters: {
      cashBankId?: number;
      direction?: PaymentDirection;
      method?: PaymentMethod;
      fromDate?: string;
      toDate?: string;
      excludeCheckMemo?: boolean;
    },
    db: DatabaseSync = getDb()
  ): PaginatedResult<TreasuryTransaction> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filters.cashBankId) {
      where.push('(pm.cash_bank_id = ? OR pm.target_cash_bank_id = ?)');
      params.push(filters.cashBankId, filters.cashBankId);
    }
    if (filters.direction) {
      where.push('pm.direction = ?');
      params.push(filters.direction);
    }
    if (filters.method) {
      where.push('pm.method = ?');
      params.push(filters.method);
    }
    if (filters.excludeCheckMemo) {
      where.push("pm.method != 'check'");
    }
    if (filters.fromDate) {
      where.push('pm.payment_date >= ?');
      params.push(filters.fromDate);
    }
    if (filters.toDate) {
      where.push('pm.payment_date <= ?');
      params.push(filters.toDate);
    }
    if (query.search) {
      const like = `%${query.search}%`;
      where.push('(pm.note LIKE ? OR pm.reference_no LIKE ? OR p.full_name LIKE ? OR ec.name LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as c FROM payments pm
         LEFT JOIN parties p ON p.id = pm.party_id
         LEFT JOIN expense_categories ec ON ec.id = pm.expense_category_id
         ${whereSql}`
      )
      .get(...params) as unknown as { c: number };

    const rows = db
      .prepare(
        `SELECT pm.*,
          p.full_name as party_name,
          i.invoice_number as invoice_number,
          cb.name as cash_bank_name,
          tcb.name as target_cash_bank_name,
          ec.name as expense_category_name,
          u.full_name as created_by_name
         FROM payments pm
         LEFT JOIN parties p ON p.id = pm.party_id
         LEFT JOIN invoices i ON i.id = pm.invoice_id
         LEFT JOIN cash_banks cb ON cb.id = pm.cash_bank_id
         LEFT JOIN cash_banks tcb ON tcb.id = pm.target_cash_bank_id
         LEFT JOIN expense_categories ec ON ec.id = pm.expense_category_id
         LEFT JOIN users u ON u.id = pm.created_by
         ${whereSql}
         ORDER BY pm.payment_date DESC, pm.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as Array<{
      id: number;
      party_id: number | null;
      party_name: string | null;
      invoice_id: number | null;
      invoice_number: string | null;
      cash_bank_id: number | null;
      cash_bank_name: string | null;
      target_cash_bank_id: number | null;
      target_cash_bank_name: string | null;
      expense_category_id: number | null;
      expense_category_name: string | null;
      check_id: number | null;
      installment_plan_id: number | null;
      installment_id: number | null;
      direction: PaymentDirection;
      method: PaymentMethod;
      amount_rial: number;
      payment_date: string;
      reference_no: string;
      note: string;
      created_by: number | null;
      created_by_name: string | null;
      created_at: string;
    }>;

    const items: TreasuryTransaction[] = rows.map((r) => ({
      id: r.id,
      partyId: r.party_id,
      partyName: r.party_name,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      cashBankId: r.cash_bank_id,
      cashBankName: r.cash_bank_name,
      targetCashBankId: r.target_cash_bank_id,
      targetCashBankName: r.target_cash_bank_name,
      expenseCategoryId: r.expense_category_id,
      expenseCategoryName: r.expense_category_name,
      checkId: r.check_id,
      installmentPlanId: r.installment_plan_id,
      installmentId: r.installment_id,
      direction: r.direction,
      method: r.method,
      amountRial: r.amount_rial,
      paymentDate: r.payment_date,
      referenceNo: r.reference_no,
      note: r.note,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
    }));

    return {
      items,
      total: countRow.c,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(countRow.c / query.pageSize)),
    };
  },

  computeDailyTotals(
    cashBankId: number,
    date: string,
    db: DatabaseSync = getDb()
  ): { openingRial: number; totalInRial: number; totalOutRial: number } {
    const acc = db
      .prepare('SELECT opening_balance_rial FROM cash_banks WHERE id = ?')
      .get(cashBankId) as unknown as { opening_balance_rial: number } | undefined;
    const baseOpening = acc?.opening_balance_rial ?? 0;

    const beforeRow = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'in' AND method != 'check' AND NOT (method = 'installment' AND invoice_id IS NOT NULL AND installment_plan_id IS NULL) THEN amount_rial ELSE 0 END), 0)
          - COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'out' AND method != 'check' AND NOT (method = 'installment' AND invoice_id IS NOT NULL AND installment_plan_id IS NULL) THEN amount_rial ELSE 0 END), 0)
          - COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'transfer' THEN amount_rial ELSE 0 END), 0)
          + COALESCE(SUM(CASE WHEN target_cash_bank_id = ? AND direction = 'transfer' THEN amount_rial ELSE 0 END), 0)
          AS delta
         FROM payments
         WHERE payment_date < ?`
      )
      .get(cashBankId, cashBankId, cashBankId, cashBankId, date) as unknown as { delta: number };

    const dayRow = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'in' AND method != 'check' AND NOT (method = 'installment' AND invoice_id IS NOT NULL AND installment_plan_id IS NULL) THEN amount_rial ELSE 0 END), 0)
          + COALESCE(SUM(CASE WHEN target_cash_bank_id = ? AND direction = 'transfer' THEN amount_rial ELSE 0 END), 0)
          AS total_in,
          COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'out' AND method != 'check' AND NOT (method = 'installment' AND invoice_id IS NOT NULL AND installment_plan_id IS NULL) THEN amount_rial ELSE 0 END), 0)
          + COALESCE(SUM(CASE WHEN cash_bank_id = ? AND direction = 'transfer' THEN amount_rial ELSE 0 END), 0)
          AS total_out
         FROM payments
         WHERE payment_date = ?`
      )
      .get(cashBankId, cashBankId, cashBankId, cashBankId, date) as unknown as {
      total_in: number;
      total_out: number;
    };

    return {
      openingRial: baseOpening + (beforeRow?.delta ?? 0),
      totalInRial: dayRow?.total_in ?? 0,
      totalOutRial: dayRow?.total_out ?? 0,
    };
  },

  findClosingByAccountAndDate(
    cashBankId: number,
    closingDate: string,
    db: DatabaseSync = getDb()
  ): DailyCashClosing | null {
    const r = db
      .prepare(
        `SELECT dc.*, cb.name as cash_bank_name, u.full_name as closed_by_name
         FROM daily_cash_closings dc
         JOIN cash_banks cb ON cb.id = dc.cash_bank_id
         LEFT JOIN users u ON u.id = dc.closed_by
         WHERE dc.cash_bank_id = ? AND dc.closing_date = ?`
      )
      .get(cashBankId, closingDate) as unknown as
      | {
          id: number;
          cash_bank_id: number;
          cash_bank_name: string;
          closing_date: string;
          opening_rial: number;
          total_in_rial: number;
          total_out_rial: number;
          expected_rial: number;
          counted_rial: number;
          difference_rial: number;
          note: string;
          closed_by: number | null;
          closed_by_name: string | null;
          created_at: string;
        }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      cashBankId: r.cash_bank_id,
      cashBankName: r.cash_bank_name,
      closingDate: r.closing_date,
      openingRial: r.opening_rial,
      totalInRial: r.total_in_rial,
      totalOutRial: r.total_out_rial,
      expectedRial: r.expected_rial,
      countedRial: r.counted_rial,
      differenceRial: r.difference_rial,
      note: r.note,
      closedBy: r.closed_by,
      closedByName: r.closed_by_name,
      createdAt: r.created_at,
    };
  },

  listClosings(limit = 50, db: DatabaseSync = getDb()): DailyCashClosing[] {
    const rows = db
      .prepare(
        `SELECT dc.*, cb.name as cash_bank_name, u.full_name as closed_by_name
         FROM daily_cash_closings dc
         JOIN cash_banks cb ON cb.id = dc.cash_bank_id
         LEFT JOIN users u ON u.id = dc.closed_by
         ORDER BY dc.closing_date DESC, dc.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<{
      id: number;
      cash_bank_id: number;
      cash_bank_name: string;
      closing_date: string;
      opening_rial: number;
      total_in_rial: number;
      total_out_rial: number;
      expected_rial: number;
      counted_rial: number;
      difference_rial: number;
      note: string;
      closed_by: number | null;
      closed_by_name: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      cashBankId: r.cash_bank_id,
      cashBankName: r.cash_bank_name,
      closingDate: r.closing_date,
      openingRial: r.opening_rial,
      totalInRial: r.total_in_rial,
      totalOutRial: r.total_out_rial,
      expectedRial: r.expected_rial,
      countedRial: r.counted_rial,
      differenceRial: r.difference_rial,
      note: r.note,
      closedBy: r.closed_by,
      closedByName: r.closed_by_name,
      createdAt: r.created_at,
    }));
  },
};
