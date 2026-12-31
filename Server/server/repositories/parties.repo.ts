import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import { PARTY_BALANCE_SQL } from '../services/partyBalance.ts';
import type { ListQuery } from '../utils/query.ts';
import type { PaginatedResult, Party, PartyType, PriceLevel } from '../../shared/types.ts';

interface PartyRow {
  id: number;
  code: string;
  type: PartyType;
  full_name: string;
  company_name: string;
  phone: string;
  mobile: string;
  national_id: string;
  economic_code: string;
  address: string;
  price_level: PriceLevel;
  credit_limit_rial: number;
  opening_balance_rial: number;
  current_balance_rial: number;
  is_active: number;
  note: string;
  created_at: string;
  updated_at: string;
}

const SORT_COLUMNS: Record<string, string> = {
  code: 'p.code',
  fullName: 'p.full_name',
  type: 'p.type',
  creditLimitRial: 'p.credit_limit_rial',
  createdAt: 'p.created_at',
};

const BALANCE_SUBQUERY = PARTY_BALANCE_SQL;

function mapParty(r: PartyRow): Party {
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    fullName: r.full_name,
    companyName: r.company_name,
    phone: r.phone,
    mobile: r.mobile,
    nationalId: r.national_id,
    economicCode: r.economic_code,
    address: r.address,
    priceLevel: r.price_level,
    creditLimitRial: r.credit_limit_rial,
    openingBalanceRial: r.opening_balance_rial,
    currentBalanceRial: r.current_balance_rial ?? r.opening_balance_rial,
    isActive: Boolean(r.is_active),
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const partiesRepo = {
  list(
    query: ListQuery,
    filters: { type?: PartyType; activeOnly?: boolean },
    db: DatabaseSync = getDb()
  ): PaginatedResult<Party> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      where.push(
        '(p.full_name LIKE ? OR p.company_name LIKE ? OR p.code LIKE ? OR p.mobile LIKE ? OR p.phone LIKE ? OR p.national_id LIKE ?)'
      );
      const s = `%${query.search}%`;
      params.push(s, s, s, s, s, s);
    }

    if (filters.type) {
      if (filters.type === 'customer') {
        where.push("p.type IN ('customer', 'both')");
      } else if (filters.type === 'supplier') {
        where.push("p.type IN ('supplier', 'both')");
      } else if (filters.type === 'installer') {
        where.push("p.type IN ('installer', 'both')");
      } else {
        where.push('p.type = ?');
        params.push(filters.type);
      }
    }

    if (filters.activeOnly) {
      where.push('p.is_active = 1');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortCol = SORT_COLUMNS[query.sortBy] || 'p.id';
    const sortDir = query.sortDir === 'ASC' ? 'ASC' : 'DESC';

    const countRow = db
      .prepare(`SELECT COUNT(*) as c FROM parties p ${whereSql}`)
      .get(...params) as unknown as { c: number };
    const total = countRow.c;

    const offset = (query.page - 1) * query.pageSize;
    const rows = db
      .prepare(
        `SELECT p.*, (${BALANCE_SUBQUERY}) as current_balance_rial
         FROM parties p
         ${whereSql}
         ORDER BY ${sortCol} ${sortDir}
         LIMIT ? OFFSET ?`
      )
      .all(...params, query.pageSize, offset) as unknown as PartyRow[];

    return {
      items: rows.map(mapParty),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  },

  findById(id: number, db: DatabaseSync = getDb()): Party | null {
    const row = db
      .prepare(
        `SELECT p.*, (${BALANCE_SUBQUERY}) as current_balance_rial
         FROM parties p
         WHERE p.id = ?`
      )
      .get(id) as unknown as PartyRow | undefined;
    return row ? mapParty(row) : null;
  },

  generateCode(db: DatabaseSync = getDb()): string {
    const row = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM parties').get() as unknown as {
      nextId: number;
    };
    return `P-${String(row.nextId).padStart(4, '0')}`;
  },

  create(
    input: {
      code: string;
      type: PartyType;
      fullName: string;
      companyName: string;
      phone: string;
      mobile: string;
      nationalId: string;
      economicCode: string;
      address: string;
      priceLevel: PriceLevel;
      creditLimitRial: number;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): Party {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO parties (
          code, type, full_name, company_name, phone, mobile, national_id, economic_code,
          address, price_level, credit_limit_rial, opening_balance_rial, is_active, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.code,
        input.type,
        input.fullName,
        input.companyName,
        input.phone,
        input.mobile,
        input.nationalId,
        input.economicCode,
        input.address,
        input.priceLevel,
        input.creditLimitRial,
        input.openingBalanceRial,
        input.isActive ? 1 : 0,
        input.note,
        now,
        now
      );
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  update(
    id: number,
    input: {
      code: string;
      type: PartyType;
      fullName: string;
      companyName: string;
      phone: string;
      mobile: string;
      nationalId: string;
      economicCode: string;
      address: string;
      priceLevel: PriceLevel;
      creditLimitRial: number;
      openingBalanceRial: number;
      isActive: boolean;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): Party {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE parties SET
        code = ?, type = ?, full_name = ?, company_name = ?, phone = ?, mobile = ?,
        national_id = ?, economic_code = ?, address = ?, price_level = ?,
        credit_limit_rial = ?, opening_balance_rial = ?, is_active = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.code,
      input.type,
      input.fullName,
      input.companyName,
      input.phone,
      input.mobile,
      input.nationalId,
      input.economicCode,
      input.address,
      input.priceLevel,
      input.creditLimitRial,
      input.openingBalanceRial,
      input.isActive ? 1 : 0,
      input.note,
      now,
      id
    );
    return this.findById(id, db)!;
  },

  listPaymentsByParty(partyId: number, db: DatabaseSync = getDb()) {
    return db
      .prepare(
        `SELECT id, invoice_id as invoiceId, direction, method, amount_rial as amountRial,
                payment_date as paymentDate, reference_no as referenceNo, note
         FROM payments
         WHERE party_id = ?
         ORDER BY payment_date DESC, id DESC
         LIMIT 100`
      )
      .all(partyId) as unknown as Array<{
      id: number;
      invoiceId: number | null;
      direction: 'in' | 'out';
      method: string;
      amountRial: number;
      paymentDate: string;
      referenceNo: string;
      note: string;
    }>;
  },

  listCashBanks(db: DatabaseSync = getDb()) {
    const rows = db
      .prepare(
        `SELECT id, name, type, account_number as accountNumber, card_number as cardNumber, iban, is_active as isActive
         FROM cash_banks
         WHERE is_active = 1
         ORDER BY id ASC`
      )
      .all() as unknown as Array<{
      id: number;
      name: string;
      type: 'cash' | 'bank' | 'pos';
      accountNumber: string;
      cardNumber: string;
      iban: string;
      isActive: number;
    }>;
    return rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) }));
  },
};
