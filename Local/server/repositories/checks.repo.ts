import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  CheckDirection,
  CheckEvent,
  CheckRecord,
  CheckStatus,
  PaginatedResult,
} from '../../shared/types.ts';

interface CheckRow {
  id: number;
  direction: CheckDirection;
  sayad_id: string;
  check_number: string;
  bank_name: string;
  branch: string;
  owner_name: string;
  party_id: number | null;
  party_name: string | null;
  party_mobile: string | null;
  endorsed_to_party_id: number | null;
  endorsed_to_party_name: string | null;
  invoice_id: number | null;
  invoice_number: string | null;
  cash_bank_id: number | null;
  cash_bank_name: string | null;
  deposited_cash_bank_id: number | null;
  deposited_cash_bank_name: string | null;
  amount_rial: number;
  issue_date: string;
  due_date: string;
  status: CheckStatus;
  note: string;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

const CHECK_SELECT = `
  SELECT c.*,
    p.full_name as party_name,
    COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile,
    ep.full_name as endorsed_to_party_name,
    i.invoice_number as invoice_number,
    cb.name as cash_bank_name,
    dcb.name as deposited_cash_bank_name
  FROM checks c
  LEFT JOIN parties p ON p.id = c.party_id
  LEFT JOIN parties ep ON ep.id = c.endorsed_to_party_id
  LEFT JOIN invoices i ON i.id = c.invoice_id
  LEFT JOIN cash_banks cb ON cb.id = c.cash_bank_id
  LEFT JOIN cash_banks dcb ON dcb.id = c.deposited_cash_bank_id
`;

function mapCheck(r: CheckRow): CheckRecord {
  return {
    id: r.id,
    direction: r.direction,
    sayadId: r.sayad_id || '',
    checkNumber: r.check_number,
    bankName: r.bank_name,
    branch: r.branch || '',
    ownerName: r.owner_name || '',
    partyId: r.party_id,
    partyName: r.party_name,
    partyMobile: r.party_mobile,
    endorsedToPartyId: r.endorsed_to_party_id,
    endorsedToPartyName: r.endorsed_to_party_name,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    cashBankId: r.cash_bank_id,
    cashBankName: r.cash_bank_name,
    depositedCashBankId: r.deposited_cash_bank_id,
    depositedCashBankName: r.deposited_cash_bank_name,
    amountRial: r.amount_rial,
    issueDate: r.issue_date,
    dueDate: r.due_date,
    status: r.status,
    note: r.note || '',
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface CheckListFilters {
  direction?: CheckDirection;
  status?: CheckStatus;
  partyId?: number;
  fromDueDate?: string;
  toDueDate?: string;
}

const CHECK_SORT_MAP: Record<string, string> = {
  dueDate: 'c.due_date',
  amountRial: 'c.amount_rial',
  status: 'c.status',
  createdAt: 'c.created_at',
};

function buildCheckFilterClause(filters: CheckListFilters, search?: string) {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (filters.direction) {
    where.push('c.direction = ?');
    params.push(filters.direction);
  }
  if (filters.status) {
    where.push('c.status = ?');
    params.push(filters.status);
  }
  if (filters.partyId) {
    where.push('(c.party_id = ? OR c.endorsed_to_party_id = ?)');
    params.push(filters.partyId, filters.partyId);
  }
  if (filters.fromDueDate) {
    where.push('c.due_date >= ?');
    params.push(filters.fromDueDate);
  }
  if (filters.toDueDate) {
    where.push('c.due_date <= ?');
    params.push(filters.toDueDate);
  }
  if (search && search.trim()) {
    const like = `%${search.trim()}%`;
    where.push(
      '(c.check_number LIKE ? OR c.sayad_id LIKE ? OR c.bank_name LIKE ? OR c.owner_name LIKE ? OR p.full_name LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  return {
    whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
    params,
  };
}

export const checksRepo = {
  list(
    query: ListQuery,
    filters: CheckListFilters,
    db: DatabaseSync = getDb()
  ): PaginatedResult<CheckRecord> {
    const { whereSql, params } = buildCheckFilterClause(filters, query.search);
    const countRow = db
      .prepare(`SELECT COUNT(*) as c FROM checks c LEFT JOIN parties p ON p.id = c.party_id ${whereSql}`)
      .get(...params) as unknown as { c: number };

    const sortCol = CHECK_SORT_MAP[query.sortBy] || 'c.due_date';
    const sortDir = query.sortDir === 'DESC' ? 'DESC' : 'ASC';

    const rows = db
      .prepare(`${CHECK_SELECT} ${whereSql} ORDER BY ${sortCol} ${sortDir}, c.id DESC LIMIT ? OFFSET ?`)
      .all(...params, query.pageSize, query.offset) as unknown as CheckRow[];

    return {
      items: rows.map(mapCheck),
      total: countRow.c,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(countRow.c / query.pageSize)),
    };
  },

  listAll(
    filters: CheckListFilters,
    search?: string,
    sortBy = 'dueDate',
    sortDir: 'ASC' | 'DESC' = 'ASC',
    db: DatabaseSync = getDb()
  ): CheckRecord[] {
    const { whereSql, params } = buildCheckFilterClause(filters, search);
    const sortCol = CHECK_SORT_MAP[sortBy] || 'c.due_date';
    const dir = sortDir === 'DESC' ? 'DESC' : 'ASC';

    const rows = db
      .prepare(`${CHECK_SELECT} ${whereSql} ORDER BY ${sortCol} ${dir}, c.id DESC`)
      .all(...params) as unknown as CheckRow[];

    return rows.map(mapCheck);
  },

  findById(id: number, db: DatabaseSync = getDb()): CheckRecord | null {
    const row = db.prepare(`${CHECK_SELECT} WHERE c.id = ?`).get(id) as unknown as CheckRow | undefined;
    if (!row) return null;
    const chk = mapCheck(row);
    chk.events = this.listEvents(id, db);
    return chk;
  },

  listEvents(checkId: number, db: DatabaseSync = getDb()): CheckEvent[] {
    const rows = db
      .prepare(
        `SELECT ce.*,
          cb.name as cash_bank_name,
          ep.full_name as endorsed_to_party_name,
          u.full_name as created_by_name
         FROM check_events ce
         LEFT JOIN cash_banks cb ON cb.id = ce.cash_bank_id
         LEFT JOIN parties ep ON ep.id = ce.endorsed_to_party_id
         LEFT JOIN users u ON u.id = ce.created_by
         WHERE ce.check_id = ?
         ORDER BY ce.id DESC`
      )
      .all(checkId) as unknown as Array<{
      id: number;
      check_id: number;
      from_status: CheckStatus | null;
      to_status: CheckStatus;
      cash_bank_id: number | null;
      cash_bank_name: string | null;
      endorsed_to_party_id: number | null;
      endorsed_to_party_name: string | null;
      event_date: string;
      note: string;
      created_by: number | null;
      created_by_name: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      checkId: r.check_id,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      cashBankId: r.cash_bank_id,
      cashBankName: r.cash_bank_name,
      endorsedToPartyId: r.endorsed_to_party_id,
      endorsedToPartyName: r.endorsed_to_party_name,
      eventDate: r.event_date,
      note: r.note,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
    }));
  },

  listOpenByDueWindow(
    maxDate: string,
    db: DatabaseSync = getDb()
  ): CheckRecord[] {
    const rows = db
      .prepare(
        `${CHECK_SELECT}
         WHERE c.status IN ('received', 'deposited', 'bounced', 'issued')
           AND c.due_date <= ?
         ORDER BY c.due_date ASC, c.id DESC
         LIMIT 200`
      )
      .all(maxDate) as unknown as CheckRow[];
    return rows.map(mapCheck);
  },
};
