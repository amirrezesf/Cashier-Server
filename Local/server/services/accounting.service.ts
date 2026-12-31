import type { DatabaseSync } from 'node:sqlite';
import { getDb, withTransaction } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import {
  assertBalancedVoucher,
  buildAccountTransferVoucherLines,
  buildCheckCreateVoucherLines,
  buildCheckTransitionVoucherLines,
  buildFiscalClosingLines,
  buildInvoiceVoucherLines,
  buildOpeningEntryLines,
  buildReversalLines,
  buildStockAdjustmentVoucherLines,
  buildTreasuryPaymentVoucherLines,
  SYSTEM_ACCOUNT_CODES,
  type DraftVoucherLine,
} from './accountingMath.ts';
import { isoToJalali, jalaliMonthLength, jalaliToIsoDate, todayIsoDate } from '../../shared/jalali.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  AccountLevel,
  AccountNode,
  AccountType,
  AuthUser,
  BackfillResult,
  CashBankType,
  CheckDirection,
  CheckStatus,
  FiscalYear,
  InvoiceType,
  JournalEntry,
  JournalLine,
  PaginatedResult,
  SettlementMethod,
} from '../../shared/types.ts';

interface AccountRow {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  level: AccountLevel;
  parent_id: number | null;
  parent_code?: string | null;
  parent_name?: string | null;
  description: string;
  is_system: number;
  is_active: number;
  debit_total?: number;
  credit_total?: number;
}

interface EntryRow {
  id: number;
  entry_no: string;
  entry_date: string;
  description: string;
  reference_type: string | null;
  reference_id: number | null;
  fiscal_year_id: number | null;
  status: 'draft' | 'posted' | 'reversed';
  is_manual: number;
  is_opening: number;
  is_closing: number;
  total_debit: number;
  total_credit: number;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
}

interface FiscalYearRow {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  status: 'open' | 'closed';
  closing_entry_id: number | null;
  next_opening_entry_id: number | null;
  closed_by: number | null;
  closed_by_name: string | null;
  closed_at: string | null;
  created_at: string;
  entry_count?: number;
}

function getAccountIdByCode(code: string, db: DatabaseSync): number {
  const row = db.prepare('SELECT id FROM accounts WHERE code = ?').get(code) as unknown as
    | { id: number }
    | undefined;
  if (!row) {
    throw new AppError(`حساب سیستمی با کد «${code}» در کدینگ حسابداری یافت نشد.`, 500);
  }
  return row.id;
}

function findFiscalYearForDate(date: string, db: DatabaseSync): FiscalYearRow | null {
  const iso = date.slice(0, 10);
  const row = db
    .prepare(
      `SELECT * FROM fiscal_years
       WHERE start_date <= ? AND end_date >= ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(iso, iso) as unknown as FiscalYearRow | undefined;
  return row || null;
}

function generateEntryNo(db: DatabaseSync): string {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) as max_id FROM journal_entries').get() as unknown as {
    max_id: number;
  };
  return `JV-${String((row?.max_id || 0) + 1).padStart(5, '0')}`;
}

function hasExistingVoucher(refType: string, refId: number, db: DatabaseSync): boolean {
  const row = db
    .prepare('SELECT id FROM journal_entries WHERE reference_type = ? AND reference_id = ? LIMIT 1')
    .get(refType, refId) as unknown as { id: number } | undefined;
  return Boolean(row);
}

function insertVoucherRaw(
  params: {
    entryDate: string;
    description: string;
    referenceType?: string | null;
    referenceId?: number | null;
    isManual?: boolean;
    isOpening?: boolean;
    isClosing?: boolean;
    allowClosedYear?: boolean;
    createdBy?: number | null;
    lines: Array<{
      accountId: number;
      partyId?: number | null;
      debitRial: number;
      creditRial: number;
      description: string;
    }>;
  },
  db: DatabaseSync
): number {
  assertBalancedVoucher(params.lines);

  const entryDate = params.entryDate.slice(0, 10);
  const fy = findFiscalYearForDate(entryDate, db);
  if (fy && fy.status === 'closed' && !params.allowClosedYear) {
    throw new AppError(`سال مالی «${fy.name}» بسته شده است و امکان ثبت سند جدید در این تاریخ وجود ندارد.`, 400);
  }

  const entryNo = generateEntryNo(db);
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO journal_entries (
        entry_no, entry_date, description, reference_type, reference_id,
        fiscal_year_id, status, is_manual, is_opening, is_closing, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entryNo,
      entryDate,
      params.description,
      params.referenceType ?? null,
      params.referenceId ?? null,
      fy?.id ?? null,
      params.isManual ? 1 : 0,
      params.isOpening ? 1 : 0,
      params.isClosing ? 1 : 0,
      params.createdBy ?? null,
      now,
      now
    );
  const entryId = Number(res.lastInsertRowid);

  const insertLine = db.prepare(
    `INSERT INTO journal_lines (entry_id, account_id, party_id, debit_rial, credit_rial, description)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const line of params.lines) {
    insertLine.run(
      entryId,
      line.accountId,
      line.partyId ?? null,
      Math.round(line.debitRial),
      Math.round(line.creditRial),
      line.description || ''
    );
  }

  return entryId;
}

function resolveDraftLines(lines: DraftVoucherLine[], db: DatabaseSync) {
  return lines.map((l) => ({
    accountId: getAccountIdByCode(l.accountCode, db),
    partyId: l.partyId ?? null,
    debitRial: Math.round(l.debitRial),
    creditRial: Math.round(l.creditRial),
    description: l.description,
  }));
}

export const accountingService = {
  // ---------------- CHART OF ACCOUNTS ----------------
  listAccounts(includeBalances = true, db: DatabaseSync = getDb()): AccountNode[] {
    const rows = db
      .prepare(
        `SELECT a.*, p.code as parent_code, p.name as parent_name
         ${
           includeBalances
             ? `, COALESCE((SELECT SUM(jl.debit_rial) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id = a.id AND je.status = 'posted' AND COALESCE(je.reference_type, '') != 'fiscal_opening'), 0) as debit_total,
                COALESCE((SELECT SUM(jl.credit_rial) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE jl.account_id = a.id AND je.status = 'posted' AND COALESCE(je.reference_type, '') != 'fiscal_opening'), 0) as credit_total`
             : ''
         }
         FROM accounts a
         LEFT JOIN accounts p ON p.id = a.parent_id
         ORDER BY a.code ASC`
      )
      .all() as unknown as AccountRow[];

    return rows.map((r) => {
      const debit = r.debit_total ?? 0;
      const credit = r.credit_total ?? 0;
      const balance =
        r.type === 'asset' || r.type === 'expense' ? debit - credit : credit - debit;
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        type: r.type,
        level: r.level || 'subsidiary',
        parentId: r.parent_id,
        parentCode: r.parent_code ?? null,
        parentName: r.parent_name ?? null,
        description: r.description || '',
        isSystem: Boolean(r.is_system),
        isActive: Boolean(r.is_active),
        ...(includeBalances
          ? { debitTotalRial: debit, creditTotalRial: credit, balanceRial: balance }
          : {}),
      };
    });
  },

  createAccount(
    input: {
      code: string;
      name: string;
      type: AccountType;
      level: AccountLevel;
      parentId?: number | null;
      description: string;
      isActive: boolean;
    },
    actor: AuthUser,
    ipAddress: string
  ): AccountNode {
    return withTransaction((db) => {
      const dup = db.prepare('SELECT id FROM accounts WHERE code = ?').get(input.code) as unknown as
        | { id: number }
        | undefined;
      if (dup) throw new AppError('کد حساب تکراری است.', 400);

      if (input.parentId) {
        const parent = db.prepare('SELECT id FROM accounts WHERE id = ?').get(input.parentId);
        if (!parent) throw new AppError('حساب والد یافت نشد.', 404);
      }

      const res = db
        .prepare(
          `INSERT INTO accounts (code, name, type, level, parent_id, description, is_system, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          input.code,
          input.name,
          input.type,
          input.level,
          input.parentId ?? null,
          input.description || '',
          input.isActive ? 1 : 0
        );
      const id = Number(res.lastInsertRowid);
      const created = this.listAccounts(true, db).find((a) => a.id === id)!;
      logAudit(
        { actor, action: 'create', entityType: 'account', entityId: String(id), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  updateAccount(
    id: number,
    input: {
      code: string;
      name: string;
      type: AccountType;
      level: AccountLevel;
      parentId?: number | null;
      description: string;
      isActive: boolean;
    },
    actor: AuthUser,
    ipAddress: string
  ): AccountNode {
    return withTransaction((db) => {
      const existing = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as unknown as
        | AccountRow
        | undefined;
      if (!existing) throw new AppError('حساب یافت نشد.', 404);

      if (existing.is_system && (existing.code !== input.code || existing.type !== input.type)) {
        throw new AppError('کد و ماهیت حساب‌های سیستمی قابل تغییر نیست.', 400);
      }

      const dup = db
        .prepare('SELECT id FROM accounts WHERE code = ? AND id != ?')
        .get(input.code, id) as unknown as { id: number } | undefined;
      if (dup) throw new AppError('کد حساب تکراری است.', 400);

      db.prepare(
        `UPDATE accounts SET code = ?, name = ?, type = ?, level = ?, parent_id = ?, description = ?, is_active = ?
         WHERE id = ?`
      ).run(
        input.code,
        input.name,
        input.type,
        input.level,
        input.parentId ?? null,
        input.description || '',
        input.isActive ? 1 : 0,
        id
      );
      const updated = this.listAccounts(true, db).find((a) => a.id === id)!;
      logAudit(
        { actor, action: 'update', entityType: 'account', entityId: String(id), before: existing, after: updated, ipAddress },
        db
      );
      return updated;
    });
  },

  // ---------------- JOURNAL ENTRIES ----------------
  listVouchers(
    query: ListQuery,
    filters: { fromDate?: string; toDate?: string; referenceType?: string; fiscalYearId?: number; onlyManual?: boolean }
  ): PaginatedResult<JournalEntry> {
    const db = getDb();
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filters.fromDate) {
      where.push('je.entry_date >= ?');
      params.push(filters.fromDate);
    }
    if (filters.toDate) {
      where.push('je.entry_date <= ?');
      params.push(filters.toDate);
    }
    if (filters.referenceType) {
      where.push('je.reference_type = ?');
      params.push(filters.referenceType);
    }
    if (filters.fiscalYearId) {
      where.push('je.fiscal_year_id = ?');
      params.push(filters.fiscalYearId);
    }
    if (filters.onlyManual) {
      where.push('je.is_manual = 1');
    }
    if (query.search) {
      const like = `%${query.search}%`;
      where.push('(je.entry_no LIKE ? OR je.description LIKE ?)');
      params.push(like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = db
      .prepare(`SELECT COUNT(*) as c FROM journal_entries je ${whereSql}`)
      .get(...params) as unknown as { c: number };

    const rows = db
      .prepare(
        `SELECT je.*,
          COALESCE((SELECT SUM(jl.debit_rial) FROM journal_lines jl WHERE jl.entry_id = je.id), 0) as total_debit,
          COALESCE((SELECT SUM(jl.credit_rial) FROM journal_lines jl WHERE jl.entry_id = je.id), 0) as total_credit,
          u.full_name as created_by_name
         FROM journal_entries je
         LEFT JOIN users u ON u.id = je.created_by
         ${whereSql}
         ORDER BY je.entry_date DESC, je.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, query.offset) as unknown as EntryRow[];

    const items: JournalEntry[] = rows.map((r) => ({
      id: r.id,
      entryNo: r.entry_no,
      entryDate: r.entry_date,
      description: r.description,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      fiscalYearId: r.fiscal_year_id,
      status: r.status,
      isManual: Boolean(r.is_manual),
      isOpening: Boolean(r.is_opening),
      isClosing: Boolean(r.is_closing),
      totalDebitRial: r.total_debit || 0,
      totalCreditRial: r.total_credit || 0,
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

  getVoucherById(id: number, db: DatabaseSync = getDb()): JournalEntry {
    const r = db
      .prepare(
        `SELECT je.*,
          COALESCE((SELECT SUM(jl.debit_rial) FROM journal_lines jl WHERE jl.entry_id = je.id), 0) as total_debit,
          COALESCE((SELECT SUM(jl.credit_rial) FROM journal_lines jl WHERE jl.entry_id = je.id), 0) as total_credit,
          u.full_name as created_by_name
         FROM journal_entries je
         LEFT JOIN users u ON u.id = je.created_by
         WHERE je.id = ?`
      )
      .get(id) as unknown as EntryRow | undefined;
    if (!r) throw new AppError('سند حسابداری یافت نشد.', 404);

    const lineRows = db
      .prepare(
        `SELECT jl.*, a.code as account_code, a.name as account_name, a.type as account_type, p.full_name as party_name
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         LEFT JOIN parties p ON p.id = jl.party_id
         WHERE jl.entry_id = ?
         ORDER BY jl.id ASC`
      )
      .all(id) as unknown as Array<{
      id: number;
      entry_id: number;
      account_id: number;
      account_code: string;
      account_name: string;
      account_type: AccountType;
      party_id: number | null;
      party_name: string | null;
      debit_rial: number;
      credit_rial: number;
      description: string;
    }>;

    const lines: JournalLine[] = lineRows.map((l) => ({
      id: l.id,
      entryId: l.entry_id,
      accountId: l.account_id,
      accountCode: l.account_code,
      accountName: l.account_name,
      accountType: l.account_type,
      partyId: l.party_id,
      partyName: l.party_name,
      debitRial: l.debit_rial,
      creditRial: l.credit_rial,
      description: l.description,
    }));

    return {
      id: r.id,
      entryNo: r.entry_no,
      entryDate: r.entry_date,
      description: r.description,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      fiscalYearId: r.fiscal_year_id,
      status: r.status,
      isManual: Boolean(r.is_manual),
      isOpening: Boolean(r.is_opening),
      isClosing: Boolean(r.is_closing),
      totalDebitRial: r.total_debit || 0,
      totalCreditRial: r.total_credit || 0,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
      lines,
    };
  },

  createManualVoucher(
    input: {
      entryDate: string;
      description: string;
      lines: Array<{
        accountId: number;
        partyId?: number | null;
        debitRial: number;
        creditRial: number;
        description: string;
      }>;
    },
    actor: AuthUser,
    ipAddress: string
  ): JournalEntry {
    return withTransaction((db) => {
      assertBalancedVoucher(input.lines);
      for (const l of input.lines) {
        const acc = db.prepare('SELECT id, level FROM accounts WHERE id = ?').get(l.accountId) as unknown as
          | { id: number; level: AccountLevel }
          | undefined;
        if (!acc) throw new AppError('یکی از حساب‌های انتخاب‌شده یافت نشد.', 404);
      }

      const id = insertVoucherRaw(
        {
          entryDate: input.entryDate,
          description: input.description,
          referenceType: 'manual',
          isManual: true,
          createdBy: actor.id,
          lines: input.lines,
        },
        db
      );
      const created = this.getVoucherById(id, db);
      logAudit(
        { actor, action: 'create', entityType: 'journal_entry', entityId: String(id), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  // ---------------- AUTO-POSTING HOOKS (CALLED INSIDE TRANSACTIONS) ----------------
  postInvoiceVoucher(invoiceId: number, actorId: number | null, db: DatabaseSync): number | null {
    if (hasExistingVoucher('invoice', invoiceId, db)) return null;

    const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as unknown as
      | {
          id: number;
          invoice_number: string;
          type: InvoiceType;
          party_id: number | null;
          installer_id: number | null;
          installer_commission_rial: number;
          invoice_date: string;
          subtotal_rial: number;
          discount_rial: number;
          tax_rial: number;
          delivery_fee_rial: number;
          installation_fee_rial: number;
          freight_cost_rial: number;
          other_cost_rial: number;
          total_rial: number;
          is_reversal: number;
          reference_invoice_id: number | null;
        }
      | undefined;
    if (!inv || inv.type === 'proforma' || inv.type === 'consignment') return null;

    // If this is a reversal invoice and the original has a voucher, mirror it directly!
    if (inv.is_reversal && inv.reference_invoice_id) {
      const origEntry = db
        .prepare("SELECT id FROM journal_entries WHERE reference_type = 'invoice' AND reference_id = ? LIMIT 1")
        .get(inv.reference_invoice_id) as unknown as { id: number } | undefined;
      if (origEntry) {
        const origLines = db
          .prepare(
            `SELECT jl.debit_rial, jl.credit_rial, jl.description, jl.party_id, jl.account_id
             FROM journal_lines jl WHERE jl.entry_id = ? ORDER BY jl.id ASC`
          )
          .all(origEntry.id) as unknown as Array<{
          debit_rial: number;
          credit_rial: number;
          description: string;
          party_id: number | null;
          account_id: number;
        }>;
        if (origLines.length >= 2) {
          return insertVoucherRaw(
            {
              entryDate: inv.invoice_date,
              description: `سند معکوس فاکتور ${inv.invoice_number}`,
              referenceType: 'invoice',
              referenceId: inv.id,
              createdBy: actorId,
              lines: origLines.map((l) => ({
                accountId: l.account_id,
                partyId: l.party_id,
                debitRial: l.credit_rial,
                creditRial: l.debit_rial,
                description: `معکوس: ${l.description}`,
              })),
            },
            db
          );
        }
      }
    }

    const settlements = db
      .prepare('SELECT method, amount_rial FROM invoice_settlements WHERE invoice_id = ?')
      .all(inv.id) as unknown as Array<{ method: SettlementMethod; amount_rial: number }>;

    const costRow = db
      .prepare('SELECT COALESCE(SUM(ROUND(quantity * unit_cost_rial)), 0) as total_cost FROM invoice_items WHERE invoice_id = ?')
      .get(inv.id) as unknown as { total_cost: number };

    const built = buildInvoiceVoucherLines({
      invoiceNumber: inv.invoice_number,
      type: inv.type,
      partyId: inv.party_id,
      installerId: inv.installer_id,
      installerCommissionRial: inv.installer_commission_rial || 0,
      subtotalRial: inv.subtotal_rial || 0,
      discountRial: inv.discount_rial || 0,
      taxRial: inv.tax_rial || 0,
      deliveryFeeRial: inv.delivery_fee_rial || 0,
      installationFeeRial: inv.installation_fee_rial || 0,
      freightCostRial: inv.freight_cost_rial || 0,
      otherCostRial: inv.other_cost_rial || 0,
      totalRial: inv.total_rial || 0,
      totalCostRial: Math.round(costRow?.total_cost || 0),
      settlements: settlements.map((s) => ({ method: s.method, amountRial: s.amount_rial })),
      isReversal: Boolean(inv.is_reversal),
    });

    if (!built) return null;
    return insertVoucherRaw(
      {
        entryDate: inv.invoice_date,
        description: built.description,
        referenceType: 'invoice',
        referenceId: inv.id,
        createdBy: actorId,
        lines: resolveDraftLines(built.lines, db),
      },
      db
    );
  },

  postPaymentVoucher(paymentId: number, actorId: number | null, db: DatabaseSync): number | null {
    if (hasExistingVoucher('payment', paymentId, db)) return null;

    const pm = db
      .prepare(
        `SELECT pm.*, cb.type as cb_type, tcb.type as tcb_type
         FROM payments pm
         LEFT JOIN cash_banks cb ON cb.id = pm.cash_bank_id
         LEFT JOIN cash_banks tcb ON tcb.id = pm.target_cash_bank_id
         WHERE pm.id = ?`
      )
      .get(paymentId) as unknown as
      | {
          id: number;
          party_id: number | null;
          invoice_id: number | null;
          installment_plan_id: number | null;
          installment_id: number | null;
          check_id: number | null;
          direction: 'in' | 'out' | 'transfer';
          method: 'cash' | 'card' | 'transfer' | 'check' | 'installment' | 'expense' | 'account_transfer';
          amount_rial: number;
          payment_date: string;
          reference_no: string;
          note: string;
          cb_type: CashBankType | null;
          tcb_type: CashBankType | null;
        }
      | undefined;

    if (!pm) return null;
    // Skip payments already accounted for by invoice finalize or check status transition.
    // Installment payments & down payments linked to an invoice DO need their own GL entry (DR Cash/Bank, CR AR).
    const isInstallmentReceipt = pm.installment_plan_id != null || pm.installment_id != null;
    if (pm.invoice_id && !isInstallmentReceipt && pm.direction !== 'transfer' && pm.method !== 'expense') {
      return null;
    }
    if (pm.check_id) return null;
    if (pm.method === 'check') return null;

    if (pm.direction === 'transfer' || pm.method === 'account_transfer') {
      const built = buildAccountTransferVoucherLines({
        fromCashBankType: pm.cb_type || 'cash',
        toCashBankType: pm.tcb_type || 'bank',
        amountRial: pm.amount_rial,
        note: pm.note,
      });
      if (!built) return null;
      return insertVoucherRaw(
        {
          entryDate: pm.payment_date,
          description: built.description,
          referenceType: 'payment',
          referenceId: pm.id,
          createdBy: actorId,
          lines: resolveDraftLines(built.lines, db),
        },
        db
      );
    }

    const built = buildTreasuryPaymentVoucherLines({
      direction: pm.direction === 'in' ? 'in' : 'out',
      method: pm.method === 'expense' ? 'expense' : pm.method === 'installment' ? 'installment' : pm.method,
      cashBankType: pm.cb_type || 'cash',
      partyId: pm.party_id,
      amountRial: pm.amount_rial,
      note: pm.note,
      referenceNo: pm.reference_no,
    });
    if (!built) return null;
    return insertVoucherRaw(
      {
        entryDate: pm.payment_date,
        description: built.description,
        referenceType: 'payment',
        referenceId: pm.id,
        createdBy: actorId,
        lines: resolveDraftLines(built.lines, db),
      },
      db
    );
  },

  postCheckCreateVoucher(checkId: number, actorId: number | null, db: DatabaseSync): number | null {
    if (hasExistingVoucher('check_create', checkId, db)) return null;
    const chk = db.prepare('SELECT * FROM checks WHERE id = ?').get(checkId) as unknown as
      | {
          id: number;
          direction: CheckDirection;
          check_number: string;
          party_id: number | null;
          invoice_id: number | null;
          amount_rial: number;
          issue_date: string;
        }
      | undefined;
    if (!chk || chk.invoice_id) return null; // invoice already posted check line!

    const built = buildCheckCreateVoucherLines({
      direction: chk.direction,
      checkNumber: chk.check_number,
      partyId: chk.party_id,
      amountRial: chk.amount_rial,
    });
    if (!built) return null;
    return insertVoucherRaw(
      {
        entryDate: chk.issue_date,
        description: built.description,
        referenceType: 'check_create',
        referenceId: chk.id,
        createdBy: actorId,
        lines: resolveDraftLines(built.lines, db),
      },
      db
    );
  },

  postCheckEventVoucher(checkEventId: number, actorId: number | null, db: DatabaseSync): number | null {
    if (hasExistingVoucher('check_event', checkEventId, db)) return null;
    const ev = db
      .prepare(
        `SELECT ce.*, c.direction, c.check_number, c.party_id, c.amount_rial, cb.type as cb_type
         FROM check_events ce
         JOIN checks c ON c.id = ce.check_id
         LEFT JOIN cash_banks cb ON cb.id = ce.cash_bank_id
         WHERE ce.id = ?`
      )
      .get(checkEventId) as unknown as
      | {
          id: number;
          from_status: CheckStatus | null;
          to_status: CheckStatus;
          endorsed_to_party_id: number | null;
          event_date: string;
          direction: CheckDirection;
          check_number: string;
          party_id: number | null;
          amount_rial: number;
          cb_type: CashBankType | null;
        }
      | undefined;
    if (!ev || !ev.from_status) return null;

    const built = buildCheckTransitionVoucherLines({
      direction: ev.direction,
      fromStatus: ev.from_status,
      toStatus: ev.to_status,
      checkNumber: ev.check_number,
      partyId: ev.party_id,
      endorsedToPartyId: ev.endorsed_to_party_id,
      cashBankType: ev.cb_type || 'bank',
      amountRial: ev.amount_rial,
    });
    if (!built) return null;
    return insertVoucherRaw(
      {
        entryDate: ev.event_date,
        description: built.description,
        referenceType: 'check_event',
        referenceId: ev.id,
        createdBy: actorId,
        lines: resolveDraftLines(built.lines, db),
      },
      db
    );
  },

  postStockMovementVoucher(movementId: number, actorId: number | null, db: DatabaseSync): number | null {
    if (hasExistingVoucher('stock_movement', movementId, db)) return null;
    const mv = db
      .prepare(
        `SELECT sm.*, p.name as product_name, p.avg_cost_rial
         FROM stock_movements sm
         JOIN products p ON p.id = sm.product_id
         WHERE sm.id = ?`
      )
      .get(movementId) as unknown as
      | {
          id: number;
          movement_type: string;
          quantity: number;
          unit_cost_rial: number | null;
          reference_type: string | null;
          movement_date: string;
          product_name: string;
          avg_cost_rial: number;
        }
      | undefined;
    if (!mv) return null;
    if (mv.reference_type === 'invoice' || mv.reference_type === 'invoice_reversal') return null;
    if (mv.movement_type !== 'opening' && mv.movement_type !== 'adjustment' && mv.movement_type !== 'waste') {
      return null;
    }
    const cost = mv.unit_cost_rial && mv.unit_cost_rial > 0 ? mv.unit_cost_rial : mv.avg_cost_rial || 0;
    const built = buildStockAdjustmentVoucherLines({
      movementType: mv.movement_type,
      quantity: mv.quantity,
      unitCostRial: cost,
      productName: mv.product_name,
    });
    if (!built) return null;
    return insertVoucherRaw(
      {
        entryDate: mv.movement_date,
        description: built.description,
        referenceType: 'stock_movement',
        referenceId: mv.id,
        createdBy: actorId,
        lines: resolveDraftLines(built.lines, db),
      },
      db
    );
  },

  // ---------------- IDEMPOTENT BACKFILL ----------------
  backfillExistingDocuments(actor: AuthUser, ipAddress: string): BackfillResult {
    return withTransaction((db) => {
      const result: BackfillResult = {
        invoicesPosted: 0,
        reversalsPosted: 0,
        paymentsPosted: 0,
        checksCreatedPosted: 0,
        checkEventsPosted: 0,
        stockMovementsPosted: 0,
        totalPosted: 0,
        errors: [],
      };

      // 1. Original finalized/reversed invoices first (so reversals can mirror them)
      const invoices = db
        .prepare(
          `SELECT id, is_reversal FROM invoices
           WHERE status IN ('finalized', 'reversed')
             AND type NOT IN ('proforma', 'consignment')
           ORDER BY is_reversal ASC, invoice_date ASC, id ASC`
        )
        .all() as unknown as Array<{ id: number; is_reversal: number }>;
      for (const inv of invoices) {
        try {
          const posted = this.postInvoiceVoucher(inv.id, actor.id, db);
          if (posted) {
            if (inv.is_reversal) result.reversalsPosted += 1;
            else result.invoicesPosted += 1;
          }
        } catch (err) {
          result.errors.push(`فاکتور #${inv.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 2. Standalone payments & transfers
      const payments = db
        .prepare('SELECT id FROM payments ORDER BY payment_date ASC, id ASC')
        .all() as unknown as Array<{ id: number }>;
      for (const pm of payments) {
        try {
          if (this.postPaymentVoucher(pm.id, actor.id, db)) {
            result.paymentsPosted += 1;
          }
        } catch (err) {
          result.errors.push(`تراکنش #${pm.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 3. Standalone checks created
      const checks = db
        .prepare('SELECT id FROM checks ORDER BY issue_date ASC, id ASC')
        .all() as unknown as Array<{ id: number }>;
      for (const c of checks) {
        try {
          if (this.postCheckCreateVoucher(c.id, actor.id, db)) {
            result.checksCreatedPosted += 1;
          }
        } catch (err) {
          result.errors.push(`چک #${c.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 4. Check status events
      const events = db
        .prepare('SELECT id FROM check_events WHERE from_status IS NOT NULL ORDER BY event_date ASC, id ASC')
        .all() as unknown as Array<{ id: number }>;
      for (const ev of events) {
        try {
          if (this.postCheckEventVoucher(ev.id, actor.id, db)) {
            result.checkEventsPosted += 1;
          }
        } catch (err) {
          result.errors.push(`رویداد چک #${ev.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 5. Opening / Adjustment / Waste stock movements
      const movements = db
        .prepare(
          `SELECT id FROM stock_movements
           WHERE movement_type IN ('opening', 'adjustment', 'waste')
           ORDER BY movement_date ASC, id ASC`
        )
        .all() as unknown as Array<{ id: number }>;
      for (const mv of movements) {
        try {
          if (this.postStockMovementVoucher(mv.id, actor.id, db)) {
            result.stockMovementsPosted += 1;
          }
        } catch (err) {
          result.errors.push(`گردش انبار #${mv.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      result.totalPosted =
        result.invoicesPosted +
        result.reversalsPosted +
        result.paymentsPosted +
        result.checksCreatedPosted +
        result.checkEventsPosted +
        result.stockMovementsPosted;

      logAudit(
        { actor, action: 'backfill', entityType: 'journal_entry', entityId: 'bulk', after: result, ipAddress },
        db
      );
      return result;
    });
  },

  // ---------------- FISCAL YEARS & CLOSING ----------------
  listFiscalYears(db: DatabaseSync = getDb()): FiscalYear[] {
    const rows = db
      .prepare(
        `SELECT fy.*, u.full_name as closed_by_name,
          (SELECT COUNT(*) FROM journal_entries je WHERE je.fiscal_year_id = fy.id OR (je.entry_date >= fy.start_date AND je.entry_date <= fy.end_date)) as entry_count
         FROM fiscal_years fy
         LEFT JOIN users u ON u.id = fy.closed_by
         ORDER BY fy.start_date DESC, fy.id DESC`
      )
      .all() as unknown as FiscalYearRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      startDate: r.start_date,
      endDate: r.end_date,
      status: r.status,
      closingEntryId: r.closing_entry_id,
      nextOpeningEntryId: r.next_opening_entry_id,
      closedBy: r.closed_by,
      closedByName: r.closed_by_name,
      closedAt: r.closed_at,
      createdAt: r.created_at,
      entryCount: r.entry_count ?? 0,
    }));
  },

  createFiscalYear(
    input: { name: string; startDate: string; endDate: string },
    actor: AuthUser,
    ipAddress: string
  ): FiscalYear {
    if (input.startDate >= input.endDate) {
      throw new AppError('تاریخ پایان سال مالی باید بعد از تاریخ شروع باشد.', 400);
    }
    return withTransaction((db) => {
      const now = new Date().toISOString();
      const res = db
        .prepare(
          `INSERT INTO fiscal_years (name, start_date, end_date, status, created_at)
           VALUES (?, ?, ?, 'open', ?)`
        )
        .run(input.name, input.startDate.slice(0, 10), input.endDate.slice(0, 10), now);
      const id = Number(res.lastInsertRowid);
      const created = this.listFiscalYears(db).find((fy) => fy.id === id)!;
      logAudit(
        { actor, action: 'create', entityType: 'fiscal_year', entityId: String(id), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  closeFiscalYear(
    fiscalYearId: number,
    input: {
      nextYearName: string;
      closingDate?: string;
      nextStartDate?: string;
      nextEndDate?: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): { closedYear: FiscalYear; nextYear: FiscalYear; netProfitRial: number; closingEntryId: number | null; openingEntryId: number | null } {
    return withTransaction((db) => {
      const fy = db.prepare('SELECT * FROM fiscal_years WHERE id = ?').get(fiscalYearId) as unknown as
        | FiscalYearRow
        | undefined;
      if (!fy) throw new AppError('سال مالی یافت نشد.', 404);
      if (fy.status === 'closed') throw new AppError('این سال مالی قبلاً بسته شده است.', 400);

      const closingDate = (input.closingDate || fy.end_date).slice(0, 10);

      // Default next year dates (day after end_date to end of next Jalali year)
      const endPlusOne = new Date(`${fy.end_date}T00:00:00Z`);
      endPlusOne.setUTCDate(endPlusOne.getUTCDate() + 1);
      const autoNextStart = endPlusOne.toISOString().slice(0, 10);
      const nextJ = isoToJalali(autoNextStart);
      const autoNextEnd = jalaliToIsoDate(nextJ.jy, 12, jalaliMonthLength(nextJ.jy, 12));

      const nextStartDate = (input.nextStartDate || autoNextStart).slice(0, 10);
      const nextEndDate = (input.nextEndDate || autoNextEnd).slice(0, 10);

      // 1. Compute temporary (revenue/expense) balances for this fiscal year
      const pnlRows = db
        .prepare(
          `SELECT a.id as account_id, a.code, a.name, a.type,
            COALESCE(SUM(jl.debit_rial), 0) as debit_total,
            COALESCE(SUM(jl.credit_rial), 0) as credit_total
           FROM accounts a
           JOIN journal_lines jl ON jl.account_id = a.id
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE je.status = 'posted'
             AND je.is_closing = 0
             AND je.entry_date >= ? AND je.entry_date <= ?
             AND a.type IN ('revenue', 'expense')
           GROUP BY a.id`
        )
        .all(fy.start_date, fy.end_date) as unknown as Array<{
        account_id: number;
        code: string;
        name: string;
        type: AccountType;
        debit_total: number;
        credit_total: number;
      }>;

      const closingBuilt = buildFiscalClosingLines(
        pnlRows.map((r) => ({
          accountId: r.account_id,
          code: r.code,
          name: r.name,
          type: r.type,
          debitTotalRial: r.debit_total,
          creditTotalRial: r.credit_total,
        })),
        fy.name
      );

      let closingEntryId: number | null = null;
      let netProfitRial = 0;

      if (closingBuilt) {
        netProfitRial = closingBuilt.netProfitRial;
        const retainedId = getAccountIdByCode(SYSTEM_ACCOUNT_CODES.RETAINED_EARNINGS, db);
        const resolvedClosingLines = closingBuilt.lines.map((l) => ({
          accountId: l.accountId === -1 ? retainedId : l.accountId,
          debitRial: l.debitRial,
          creditRial: l.creditRial,
          description: l.description,
        }));
        closingEntryId = insertVoucherRaw(
          {
            entryDate: closingDate,
            description: `سند اختتامیه ${fy.name}`,
            referenceType: 'fiscal_closing',
            referenceId: fy.id,
            isClosing: true,
            allowClosedYear: true,
            createdBy: actor.id,
            lines: resolvedClosingLines,
          },
          db
        );
      }

      // 2. Create next fiscal year
      const now = new Date().toISOString();
      const existingNext = db
        .prepare('SELECT id FROM fiscal_years WHERE name = ?')
        .get(input.nextYearName) as unknown as { id: number } | undefined;
      if (existingNext) {
        throw new AppError(`سال مالی با نام «${input.nextYearName}» قبلاً وجود دارد.`, 400);
      }
      const nextFyRes = db
        .prepare(
          `INSERT INTO fiscal_years (name, start_date, end_date, status, created_at)
           VALUES (?, ?, ?, 'open', ?)`
        )
        .run(input.nextYearName, nextStartDate, nextEndDate, now);
      const nextYearId = Number(nextFyRes.lastInsertRowid);

      // 3. Compute permanent (balance sheet) balances up to end_date (including closing entry!)
      const bsRows = db
        .prepare(
          `SELECT a.id as account_id, a.code, a.name, a.type,
            COALESCE(SUM(jl.debit_rial), 0) as debit_total,
            COALESCE(SUM(jl.credit_rial), 0) as credit_total
           FROM accounts a
           JOIN journal_lines jl ON jl.account_id = a.id
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE je.status = 'posted'
             AND COALESCE(je.reference_type, '') != 'fiscal_opening'
             AND je.entry_date <= ?
             AND a.type IN ('asset', 'liability', 'equity')
           GROUP BY a.id`
        )
        .all(fy.end_date) as unknown as Array<{
        account_id: number;
        code: string;
        name: string;
        type: AccountType;
        debit_total: number;
        credit_total: number;
      }>;

      const openingLines = buildOpeningEntryLines(
        bsRows.map((r) => ({
          accountId: r.account_id,
          code: r.code,
          name: r.name,
          type: r.type,
          debitTotalRial: r.debit_total,
          creditTotalRial: r.credit_total,
        })),
        input.nextYearName
      );

      let openingEntryId: number | null = null;
      if (openingLines) {
        openingEntryId = insertVoucherRaw(
          {
            entryDate: nextStartDate,
            description: `سند افتتاحیه ${input.nextYearName}`,
            referenceType: 'fiscal_opening',
            referenceId: nextYearId,
            isOpening: true,
            allowClosedYear: true,
            createdBy: actor.id,
            lines: openingLines,
          },
          db
        );
      }

      // 4. Mark old fiscal year closed
      db.prepare(
        `UPDATE fiscal_years SET
          status = 'closed',
          closing_entry_id = ?,
          next_opening_entry_id = ?,
          closed_by = ?,
          closed_at = ?
         WHERE id = ?`
      ).run(closingEntryId, openingEntryId, actor.id, now, fy.id);

      const allYears = this.listFiscalYears(db);
      const closedYear = allYears.find((y) => y.id === fy.id)!;
      const nextYear = allYears.find((y) => y.id === nextYearId)!;

      logAudit(
        {
          actor,
          action: 'close_fiscal_year',
          entityType: 'fiscal_year',
          entityId: String(fy.id),
          after: { closedYear: fy.name, nextYear: input.nextYearName, netProfitRial, closingEntryId, openingEntryId },
          ipAddress,
        },
        db
      );

      return { closedYear, nextYear, netProfitRial, closingEntryId, openingEntryId };
    });
  },
};

export { buildReversalLines };
