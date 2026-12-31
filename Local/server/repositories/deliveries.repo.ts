import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { ListQuery } from '../utils/query.ts';
import type { Delivery, DeliveryStatus, PaginatedResult } from '../../shared/types.ts';

interface DeliveryRow {
  id: number;
  invoice_id: number;
  invoice_number: string;
  party_id: number | null;
  party_name: string | null;
  technician_id: number | null;
  technician_name: string;
  address: string;
  phone: string;
  scheduled_date: string | null;
  completed_date: string | null;
  status: DeliveryStatus;
  needs_installation: number;
  note: string;
  created_at: string;
  updated_at: string;
}

const BASE_SELECT = `
  SELECT d.*,
    i.invoice_number,
    p.full_name as party_name
  FROM deliveries d
  JOIN invoices i ON i.id = d.invoice_id
  LEFT JOIN parties p ON p.id = d.party_id
`;

function mapDelivery(r: DeliveryRow): Delivery {
  return {
    id: r.id,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    partyId: r.party_id,
    partyName: r.party_name,
    technicianId: r.technician_id,
    technicianName: r.technician_name,
    address: r.address,
    phone: r.phone,
    scheduledDate: r.scheduled_date,
    completedDate: r.completed_date,
    status: r.status,
    needsInstallation: Boolean(r.needs_installation),
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const deliveriesRepo = {
  list(
    query: ListQuery,
    filters: { status?: DeliveryStatus; needsInstallation?: boolean },
    db: DatabaseSync = getDb()
  ): PaginatedResult<Delivery> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      where.push('(i.invoice_number LIKE ? OR p.full_name LIKE ? OR d.technician_name LIKE ? OR d.address LIKE ? OR d.phone LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s, s, s);
    }
    if (filters.status) {
      where.push('d.status = ?');
      params.push(filters.status);
    }
    if (filters.needsInstallation) {
      where.push('d.needs_installation = 1');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as c FROM deliveries d JOIN invoices i ON i.id = d.invoice_id LEFT JOIN parties p ON p.id = d.party_id ${whereSql}`
      )
      .get(...params) as unknown as { c: number };
    const total = countRow.c;
    const offset = (query.page - 1) * query.pageSize;

    const rows = db
      .prepare(`${BASE_SELECT} ${whereSql} ORDER BY d.id DESC LIMIT ? OFFSET ?`)
      .all(...params, query.pageSize, offset) as unknown as DeliveryRow[];

    return {
      items: rows.map(mapDelivery),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  },

  findById(id: number, db: DatabaseSync = getDb()): Delivery | null {
    const row = db.prepare(`${BASE_SELECT} WHERE d.id = ?`).get(id) as unknown as DeliveryRow | undefined;
    return row ? mapDelivery(row) : null;
  },

  findByInvoiceId(invoiceId: number, db: DatabaseSync = getDb()): Delivery | null {
    const row = db
      .prepare(`${BASE_SELECT} WHERE d.invoice_id = ? ORDER BY d.id DESC LIMIT 1`)
      .get(invoiceId) as unknown as DeliveryRow | undefined;
    return row ? mapDelivery(row) : null;
  },

  listByParty(partyId: number, db: DatabaseSync = getDb()): Delivery[] {
    const rows = db
      .prepare(`${BASE_SELECT} WHERE d.party_id = ? OR d.technician_id = ? ORDER BY d.id DESC LIMIT 50`)
      .all(partyId, partyId) as unknown as DeliveryRow[];
    return rows.map(mapDelivery);
  },

  upsertForInvoice(
    input: {
      invoiceId: number;
      partyId: number | null;
      technicianId: number | null;
      technicianName: string;
      address: string;
      phone: string;
      scheduledDate: string | null;
      needsInstallation: boolean;
      note: string;
    },
    db: DatabaseSync = getDb()
  ): Delivery {
    const existing = this.findByInvoiceId(input.invoiceId, db);
    const now = new Date().toISOString();
    if (existing) {
      db.prepare(
        `UPDATE deliveries SET
          party_id = ?, technician_id = ?, technician_name = ?, address = ?,
          phone = ?, scheduled_date = ?, needs_installation = ?, note = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.partyId,
        input.technicianId,
        input.technicianName,
        input.address,
        input.phone,
        input.scheduledDate,
        input.needsInstallation ? 1 : 0,
        input.note,
        now,
        existing.id
      );
      return this.findById(existing.id, db)!;
    }

    const res = db
      .prepare(
        `INSERT INTO deliveries (
          invoice_id, party_id, technician_id, technician_name, address, phone,
          scheduled_date, status, needs_installation, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.invoiceId,
        input.partyId,
        input.technicianId,
        input.technicianName,
        input.address,
        input.phone,
        input.scheduledDate,
        input.scheduledDate ? 'scheduled' : 'pending',
        input.needsInstallation ? 1 : 0,
        input.note,
        now,
        now
      );
    return this.findById(Number(res.lastInsertRowid), db)!;
  },

  update(
    id: number,
    patch: Partial<{
      technicianId: number | null;
      technicianName: string;
      address: string;
      phone: string;
      scheduledDate: string | null;
      completedDate: string | null;
      status: DeliveryStatus;
      needsInstallation: boolean;
      note: string;
    }>,
    db: DatabaseSync = getDb()
  ): Delivery {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];

    if (patch.technicianId !== undefined) {
      sets.push('technician_id = ?');
      params.push(patch.technicianId);
    }
    if (patch.technicianName !== undefined) {
      sets.push('technician_name = ?');
      params.push(patch.technicianName);
    }
    if (patch.address !== undefined) {
      sets.push('address = ?');
      params.push(patch.address);
    }
    if (patch.phone !== undefined) {
      sets.push('phone = ?');
      params.push(patch.phone);
    }
    if (patch.scheduledDate !== undefined) {
      sets.push('scheduled_date = ?');
      params.push(patch.scheduledDate);
    }
    if (patch.completedDate !== undefined) {
      sets.push('completed_date = ?');
      params.push(patch.completedDate);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.needsInstallation !== undefined) {
      sets.push('needs_installation = ?');
      params.push(patch.needsInstallation ? 1 : 0);
    }
    if (patch.note !== undefined) {
      sets.push('note = ?');
      params.push(patch.note);
    }

    sets.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(id);

    db.prepare(`UPDATE deliveries SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.findById(id, db)!;
  },
};
