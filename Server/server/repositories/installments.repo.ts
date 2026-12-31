import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  InstallmentItem,
  InstallmentPlan,
  InstallmentPlanStatus,
  InstallmentStatus,
  PaginatedResult,
  SurchargeType,
} from '../../shared/types.ts';

interface PlanRow {
  id: number;
  plan_number: string | null;
  invoice_id: number | null;
  invoice_number: string | null;
  party_id: number;
  party_name: string;
  party_mobile: string | null;
  party_address: string | null;
  party_national_id: string | null;
  principal_rial: number;
  down_payment_rial: number;
  installment_count: number;
  interval_days: number;
  surcharge_type: SurchargeType;
  surcharge_value: number;
  surcharge_rial: number;
  financed_total_rial: number;
  paid_total_rial: number;
  overdue_count: number;
  start_date: string;
  status: InstallmentPlanStatus;
  note: string;
  created_at: string;
}

interface InstRow {
  id: number;
  plan_id: number;
  plan_number: string | null;
  party_id?: number;
  party_name?: string | null;
  party_mobile?: string | null;
  sequence_no: number;
  due_date: string;
  principal_part_rial: number;
  surcharge_part_rial: number;
  amount_rial: number;
  paid_rial: number;
  paid_at: string | null;
  status: InstallmentStatus;
  note: string;
}

function effectiveStatus(r: { status: InstallmentStatus; amount_rial: number; paid_rial: number; due_date: string }, today: string): InstallmentStatus {
  if (r.paid_rial >= r.amount_rial || r.status === 'paid') return 'paid';
  if (r.due_date < today) return 'overdue';
  if (r.paid_rial > 0) return 'partial';
  return 'pending';
}

function mapInstallment(r: InstRow, today: string): InstallmentItem {
  return {
    id: r.id,
    planId: r.plan_id,
    planNumber: r.plan_number,
    partyId: r.party_id,
    partyName: r.party_name,
    partyMobile: r.party_mobile,
    sequenceNo: r.sequence_no,
    dueDate: r.due_date,
    principalPartRial: r.principal_part_rial || r.amount_rial,
    surchargePartRial: r.surcharge_part_rial || 0,
    amountRial: r.amount_rial,
    paidRial: r.paid_rial,
    paidAt: r.paid_at,
    status: effectiveStatus(r, today),
    note: r.note || '',
  };
}

function mapPlan(r: PlanRow): InstallmentPlan {
  const financed = r.financed_total_rial > 0 ? r.financed_total_rial : Math.max(0, r.principal_rial - r.down_payment_rial + (r.surcharge_rial || 0));
  const paid = r.paid_total_rial || 0;
  return {
    id: r.id,
    planNumber: r.plan_number || `INS-${r.id}`,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    partyId: r.party_id,
    partyName: r.party_name,
    partyMobile: r.party_mobile || '',
    partyAddress: r.party_address || '',
    partyNationalId: r.party_national_id || '',
    principalRial: r.principal_rial,
    downPaymentRial: r.down_payment_rial,
    installmentCount: r.installment_count,
    intervalDays: r.interval_days || 30,
    surchargeType: r.surcharge_type || 'none',
    surchargeValue: r.surcharge_value || 0,
    surchargeRial: r.surcharge_rial || 0,
    financedTotalRial: financed,
    paidTotalRial: paid,
    remainingTotalRial: Math.max(0, financed - paid),
    overdueCount: r.overdue_count || 0,
    startDate: r.start_date,
    status: r.status,
    note: r.note || '',
    createdAt: r.created_at,
  };
}

export const installmentsRepo = {
  listPlans(
    query: ListQuery,
    filters: { status?: InstallmentPlanStatus; partyId?: number; onlyOverdue?: boolean },
    today: string,
    db: DatabaseSync = getDb()
  ): PaginatedResult<InstallmentPlan> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filters.status) {
      where.push('ip.status = ?');
      params.push(filters.status);
    }
    if (filters.partyId) {
      where.push('ip.party_id = ?');
      params.push(filters.partyId);
    }
    if (filters.onlyOverdue) {
      where.push(
        `EXISTS (SELECT 1 FROM installments inst WHERE inst.plan_id = ip.id AND inst.paid_rial < inst.amount_rial AND inst.due_date < ?)`
      );
      params.push(today);
    }
    if (query.search) {
      const like = `%${query.search}%`;
      where.push('(ip.plan_number LIKE ? OR p.full_name LIKE ? OR p.mobile LIKE ? OR i.invoice_number LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as c FROM installment_plans ip
         JOIN parties p ON p.id = ip.party_id
         LEFT JOIN invoices i ON i.id = ip.invoice_id
         ${whereSql}`
      )
      .get(...params) as unknown as { c: number };

    const rows = db
      .prepare(
        `SELECT ip.*,
          p.full_name as party_name,
          COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile,
          p.address as party_address,
          p.national_id as party_national_id,
          i.invoice_number as invoice_number,
          COALESCE((SELECT SUM(paid_rial) FROM installments inst WHERE inst.plan_id = ip.id), 0) as paid_total_rial,
          COALESCE((SELECT COUNT(*) FROM installments inst WHERE inst.plan_id = ip.id AND inst.paid_rial < inst.amount_rial AND inst.due_date < ?), 0) as overdue_count
         FROM installment_plans ip
         JOIN parties p ON p.id = ip.party_id
         LEFT JOIN invoices i ON i.id = ip.invoice_id
         ${whereSql}
         ORDER BY ip.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(today, ...params, query.pageSize, query.offset) as unknown as PlanRow[];

    return {
      items: rows.map(mapPlan),
      total: countRow.c,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(countRow.c / query.pageSize)),
    };
  },

  findPlanById(id: number, today: string, db: DatabaseSync = getDb()): InstallmentPlan | null {
    const r = db
      .prepare(
        `SELECT ip.*,
          p.full_name as party_name,
          COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile,
          p.address as party_address,
          p.national_id as party_national_id,
          i.invoice_number as invoice_number,
          COALESCE((SELECT SUM(paid_rial) FROM installments inst WHERE inst.plan_id = ip.id), 0) as paid_total_rial,
          COALESCE((SELECT COUNT(*) FROM installments inst WHERE inst.plan_id = ip.id AND inst.paid_rial < inst.amount_rial AND inst.due_date < ?), 0) as overdue_count
         FROM installment_plans ip
         JOIN parties p ON p.id = ip.party_id
         LEFT JOIN invoices i ON i.id = ip.invoice_id
         WHERE ip.id = ?`
      )
      .get(today, id) as unknown as PlanRow | undefined;
    if (!r) return null;
    const plan = mapPlan(r);
    plan.installments = this.listInstallmentsByPlan(id, today, db);
    return plan;
  },

  listInstallmentsByPlan(planId: number, today: string, db: DatabaseSync = getDb()): InstallmentItem[] {
    const rows = db
      .prepare(
        `SELECT inst.*, ip.plan_number as plan_number
         FROM installments inst
         JOIN installment_plans ip ON ip.id = inst.plan_id
         WHERE inst.plan_id = ?
         ORDER BY inst.sequence_no ASC, inst.id ASC`
      )
      .all(planId) as unknown as InstRow[];
    return rows.map((r) => mapInstallment(r, today));
  },

  findInstallmentById(id: number, today: string, db: DatabaseSync = getDb()): InstallmentItem | null {
    const r = db
      .prepare(
        `SELECT inst.*, ip.plan_number as plan_number, ip.party_id as party_id,
          p.full_name as party_name, COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile
         FROM installments inst
         JOIN installment_plans ip ON ip.id = inst.plan_id
         JOIN parties p ON p.id = ip.party_id
         WHERE inst.id = ?`
      )
      .get(id) as unknown as InstRow | undefined;
    return r ? mapInstallment(r, today) : null;
  },

  listOpenByDueWindow(maxDate: string, today: string, db: DatabaseSync = getDb()): InstallmentItem[] {
    const rows = db
      .prepare(
        `SELECT inst.*, ip.plan_number as plan_number, ip.party_id as party_id,
          p.full_name as party_name, COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile
         FROM installments inst
         JOIN installment_plans ip ON ip.id = inst.plan_id
         JOIN parties p ON p.id = ip.party_id
         WHERE ip.status = 'active'
           AND inst.paid_rial < inst.amount_rial
           AND inst.due_date <= ?
         ORDER BY inst.due_date ASC, inst.id ASC
         LIMIT 200`
      )
      .all(maxDate) as unknown as InstRow[];
    return rows.map((r) => mapInstallment(r, today));
  },

  listLateInstallments(today: string, db: DatabaseSync = getDb()): InstallmentItem[] {
    const rows = db
      .prepare(
        `SELECT inst.*, ip.plan_number as plan_number, ip.party_id as party_id,
          p.full_name as party_name, COALESCE(NULLIF(p.mobile, ''), p.phone) as party_mobile
         FROM installments inst
         JOIN installment_plans ip ON ip.id = inst.plan_id
         JOIN parties p ON p.id = ip.party_id
         WHERE ip.status = 'active'
           AND inst.paid_rial < inst.amount_rial
           AND inst.due_date < ?
         ORDER BY inst.due_date ASC, inst.id ASC
         LIMIT 200`
      )
      .all(today) as unknown as InstRow[];
    return rows.map((r) => mapInstallment(r, today));
  },
};
