import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  DiscountType,
  Invoice,
  InvoiceItem,
  InvoiceSettlement,
  InvoiceStatus,
  InvoiceType,
  PaginatedResult,
  PriceLevel,
  SettlementMethod,
} from '../../shared/types.ts';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  type: InvoiceType;
  status: InvoiceStatus;
  party_id: number | null;
  party_name: string | null;
  party_company: string | null;
  party_phone: string | null;
  party_mobile: string | null;
  party_address: string | null;
  party_national_id: string | null;
  party_economic_code: string | null;
  warehouse_id: number;
  warehouse_name: string;
  installer_id: number | null;
  installer_name: string | null;
  installer_commission_rial: number;
  price_level: PriceLevel;
  invoice_date: string;
  due_date: string | null;
  subtotal_rial: number;
  line_discount_rial: number;
  total_discount_type: DiscountType;
  total_discount_value: number;
  total_discount_rial: number;
  discount_rial: number;
  tax_rate: number;
  tax_rial: number;
  delivery_fee_rial: number;
  installation_fee_rial: number;
  freight_cost_rial: number;
  other_cost_rial: number;
  total_rial: number;
  paid_rial: number;
  on_account_rial: number;
  reference_invoice_id: number | null;
  reference_invoice_number: string | null;
  reversed_by_invoice_id: number | null;
  is_reversal: number;
  note: string;
  created_by: number | null;
  created_by_name: string | null;
  finalized_by: number | null;
  finalized_by_name: string | null;
  finalized_at: string | null;
  created_at: string;
  updated_at: string;
}

interface InvoiceItemRow {
  id: number;
  invoice_id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  unit: string;
  tracks_serial: number;
  quantity: number;
  unit_price_rial: number;
  unit_cost_rial: number;
  discount_type: DiscountType;
  discount_value: number;
  discount_rial: number;
  allocated_extra_cost_rial: number;
  landed_unit_cost_rial: number;
  tax_rial: number;
  line_total_rial: number;
  serial_numbers_json: string | null;
  warranty_months: number;
  sort_order: number;
}

interface SettlementRow {
  id: number;
  invoice_id: number;
  method: SettlementMethod;
  amount_rial: number;
  cash_bank_id: number | null;
  cash_bank_name: string | null;
  reference_no: string;
  check_number: string;
  sayad_id: string;
  bank_name: string;
  due_date: string | null;
  installment_count: number;
  note: string;
}

const SORT_COLUMNS: Record<string, string> = {
  invoiceNumber: 'i.invoice_number',
  invoiceDate: 'i.invoice_date',
  totalRial: 'i.total_rial',
  status: 'i.status',
  type: 'i.type',
  createdAt: 'i.created_at',
};

function mapInvoice(r: InvoiceRow, includeCost: boolean): Invoice {
  const inv: Invoice = {
    id: r.id,
    invoiceNumber: r.invoice_number,
    type: r.type,
    status: r.status,
    partyId: r.party_id,
    partyName: r.party_name,
    partyCompany: r.party_company,
    partyPhone: r.party_phone,
    partyMobile: r.party_mobile,
    partyAddress: r.party_address,
    partyNationalId: r.party_national_id,
    partyEconomicCode: r.party_economic_code,
    warehouseId: r.warehouse_id,
    warehouseName: r.warehouse_name,
    installerId: r.installer_id,
    installerName: r.installer_name,
    installerCommissionRial: r.installer_commission_rial,
    priceLevel: r.price_level,
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    subtotalRial: r.subtotal_rial,
    lineDiscountRial: r.line_discount_rial,
    totalDiscountType: r.total_discount_type,
    totalDiscountValue: r.total_discount_value,
    totalDiscountRial: r.total_discount_rial,
    discountRial: r.discount_rial,
    taxRate: r.tax_rate,
    taxRial: r.tax_rial,
    deliveryFeeRial: r.delivery_fee_rial,
    installationFeeRial: r.installation_fee_rial,
    totalRial: r.total_rial,
    paidRial: r.paid_rial,
    onAccountRial: r.on_account_rial,
    referenceInvoiceId: r.reference_invoice_id,
    referenceInvoiceNumber: r.reference_invoice_number,
    reversedByInvoiceId: r.reversed_by_invoice_id,
    isReversal: Boolean(r.is_reversal),
    note: r.note,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    finalizedBy: r.finalized_by,
    finalizedByName: r.finalized_by_name,
    finalizedAt: r.finalized_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  if (includeCost) {
    inv.freightCostRial = r.freight_cost_rial;
    inv.otherCostRial = r.other_cost_rial;
  }
  return inv;
}

function mapItem(r: InvoiceItemRow, includeCost: boolean): InvoiceItem {
  let serialNumbers: string[] = [];
  if (r.serial_numbers_json) {
    try {
      const parsed = JSON.parse(r.serial_numbers_json);
      if (Array.isArray(parsed)) serialNumbers = parsed.map(String);
    } catch {
      serialNumbers = [];
    }
  }
  const item: InvoiceItem = {
    id: r.id,
    invoiceId: r.invoice_id,
    productId: r.product_id,
    productName: r.product_name,
    productSku: r.product_sku,
    unit: r.unit,
    tracksSerial: Boolean(r.tracks_serial),
    quantity: r.quantity,
    unitPriceRial: r.unit_price_rial,
    discountType: r.discount_type,
    discountValue: r.discount_value,
    discountRial: r.discount_rial,
    taxRial: r.tax_rial,
    lineTotalRial: r.line_total_rial,
    serialNumbers,
    warrantyMonths: r.warranty_months,
    sortOrder: r.sort_order,
  };
  if (includeCost) {
    item.unitCostRial = r.unit_cost_rial;
    item.allocatedExtraCostRial = r.allocated_extra_cost_rial;
    item.landedUnitCostRial = r.landed_unit_cost_rial;
  }
  return item;
}

function mapSettlement(r: SettlementRow): InvoiceSettlement {
  return {
    id: r.id,
    invoiceId: r.invoice_id,
    method: r.method,
    amountRial: r.amount_rial,
    cashBankId: r.cash_bank_id,
    cashBankName: r.cash_bank_name,
    referenceNo: r.reference_no,
    checkNumber: r.check_number,
    sayadId: r.sayad_id,
    bankName: r.bank_name,
    dueDate: r.due_date,
    installmentCount: r.installment_count,
    note: r.note,
  };
}

const BASE_SELECT = `
  SELECT i.*,
    p.full_name as party_name,
    p.company_name as party_company,
    p.phone as party_phone,
    p.mobile as party_mobile,
    p.address as party_address,
    p.national_id as party_national_id,
    p.economic_code as party_economic_code,
    w.name as warehouse_name,
    inst.full_name as installer_name,
    ref.invoice_number as reference_invoice_number,
    u1.full_name as created_by_name,
    u2.full_name as finalized_by_name
  FROM invoices i
  LEFT JOIN parties p ON p.id = i.party_id
  JOIN warehouses w ON w.id = i.warehouse_id
  LEFT JOIN parties inst ON inst.id = i.installer_id
  LEFT JOIN invoices ref ON ref.id = i.reference_invoice_id
  LEFT JOIN users u1 ON u1.id = i.created_by
  LEFT JOIN users u2 ON u2.id = i.finalized_by
`;

const TYPE_PREFIX: Record<InvoiceType, string> = {
  sale: 'SL',
  purchase: 'PR',
  proforma: 'PF',
  sale_return: 'SR',
  purchase_return: 'PT',
  consignment: 'CN',
};

export const invoicesRepo = {
  generateNumber(type: InvoiceType, isReversal = false, db: DatabaseSync = getDb()): string {
    const prefix = isReversal ? `REV-${TYPE_PREFIX[type]}` : TYPE_PREFIX[type];
    const row = db
      .prepare('SELECT COALESCE(MAX(id), 0) + 1 as nextId FROM invoices')
      .get() as unknown as { nextId: number };
    const yearShort = new Date().getFullYear().toString().slice(-2);
    return `${prefix}-${yearShort}-${String(row.nextId).padStart(4, '0')}`;
  },

  list(
    query: ListQuery,
    filters: {
      type?: InvoiceType;
      status?: InvoiceStatus;
      partyId?: number;
      fromDate?: string;
      toDate?: string;
      hidePurchases?: boolean;
    },
    includeCost: boolean,
    db: DatabaseSync = getDb()
  ): PaginatedResult<Invoice> {
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (query.search) {
      where.push('(i.invoice_number LIKE ? OR p.full_name LIKE ? OR i.note LIKE ?)');
      const s = `%${query.search}%`;
      params.push(s, s, s);
    }
    if (filters.type) {
      where.push('i.type = ?');
      params.push(filters.type);
    }
    if (filters.status) {
      where.push('i.status = ?');
      params.push(filters.status);
    }
    if (filters.partyId) {
      where.push('i.party_id = ?');
      params.push(filters.partyId);
    }
    if (filters.fromDate) {
      where.push('i.invoice_date >= ?');
      params.push(filters.fromDate);
    }
    if (filters.toDate) {
      where.push('i.invoice_date <= ?');
      params.push(filters.toDate);
    }
    if (filters.hidePurchases) {
      where.push("i.type NOT IN ('purchase', 'purchase_return')");
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortCol = SORT_COLUMNS[query.sortBy] || 'i.id';
    const sortDir = query.sortDir === 'ASC' ? 'ASC' : 'DESC';

    const countRow = db
      .prepare(
        `SELECT COUNT(*) as c FROM invoices i LEFT JOIN parties p ON p.id = i.party_id ${whereSql}`
      )
      .get(...params) as unknown as { c: number };
    const total = countRow.c;
    const offset = (query.page - 1) * query.pageSize;

    const rows = db
      .prepare(`${BASE_SELECT} ${whereSql} ORDER BY ${sortCol} ${sortDir} LIMIT ? OFFSET ?`)
      .all(...params, query.pageSize, offset) as unknown as InvoiceRow[];

    return {
      items: rows.map((r) => mapInvoice(r, includeCost)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  },

  findById(id: number, includeCost: boolean, db: DatabaseSync = getDb()): Invoice | null {
    const row = db.prepare(`${BASE_SELECT} WHERE i.id = ?`).get(id) as unknown as InvoiceRow | undefined;
    if (!row) return null;

    const inv = mapInvoice(row, includeCost);
    const items = db
      .prepare(
        `SELECT ii.*, pr.name as product_name, pr.sku as product_sku, pr.unit, pr.tracks_serial
         FROM invoice_items ii
         JOIN products pr ON pr.id = ii.product_id
         WHERE ii.invoice_id = ?
         ORDER BY ii.sort_order ASC, ii.id ASC`
      )
      .all(id) as unknown as InvoiceItemRow[];
    inv.items = items.map((it) => mapItem(it, includeCost));

    const settlements = db
      .prepare(
        `SELECT s.*, cb.name as cash_bank_name
         FROM invoice_settlements s
         LEFT JOIN cash_banks cb ON cb.id = s.cash_bank_id
         WHERE s.invoice_id = ?
         ORDER BY s.id ASC`
      )
      .all(id) as unknown as SettlementRow[];
    inv.settlements = settlements.map(mapSettlement);

    return inv;
  },

  listByParty(partyId: number, includeCost: boolean, db: DatabaseSync = getDb()): Invoice[] {
    const rows = db
      .prepare(`${BASE_SELECT} WHERE i.party_id = ? ORDER BY i.invoice_date DESC, i.id DESC LIMIT 100`)
      .all(partyId) as unknown as InvoiceRow[];
    return rows.map((r) => mapInvoice(r, includeCost));
  },

  getReturnedQuantities(originalInvoiceId: number, db: DatabaseSync = getDb()): Map<number, number> {
    const rows = db
      .prepare(
        `SELECT ii.product_id as productId, SUM(ii.quantity) as qty
         FROM invoices i
         JOIN invoice_items ii ON ii.invoice_id = i.id
         WHERE i.reference_invoice_id = ?
           AND i.type IN ('sale_return', 'purchase_return')
           AND i.status IN ('draft', 'finalized')
         GROUP BY ii.product_id`
      )
      .all(originalInvoiceId) as unknown as Array<{ productId: number; qty: number }>;
    return new Map(rows.map((r) => [r.productId, r.qty]));
  },

  deleteDraft(id: number, db: DatabaseSync = getDb()): void {
    db.prepare("DELETE FROM invoices WHERE id = ? AND status = 'draft'").run(id);
  },

  replaceItems(
    invoiceId: number,
    items: Array<{
      productId: number;
      quantity: number;
      unitPriceRial: number;
      unitCostRial: number;
      discountType: DiscountType;
      discountValue: number;
      discountRial: number;
      allocatedExtraCostRial: number;
      landedUnitCostRial: number;
      taxRial: number;
      lineTotalRial: number;
      serialNumbers: string[];
      warrantyMonths: number;
    }>,
    db: DatabaseSync = getDb()
  ): void {
    db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
    const stmt = db.prepare(
      `INSERT INTO invoice_items (
        invoice_id, product_id, quantity, unit_price_rial, unit_cost_rial,
        discount_type, discount_value, discount_rial, allocated_extra_cost_rial,
        landed_unit_cost_rial, tax_rial, line_total_rial, serial_numbers_json,
        warranty_months, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    items.forEach((it, idx) => {
      stmt.run(
        invoiceId,
        it.productId,
        it.quantity,
        it.unitPriceRial,
        it.unitCostRial,
        it.discountType,
        it.discountValue,
        it.discountRial,
        it.allocatedExtraCostRial,
        it.landedUnitCostRial,
        it.taxRial,
        it.lineTotalRial,
        it.serialNumbers.length > 0 ? JSON.stringify(it.serialNumbers) : null,
        it.warrantyMonths,
        idx
      );
    });
  },

  replaceSettlements(invoiceId: number, settlements: InvoiceSettlement[], db: DatabaseSync = getDb()): void {
    db.prepare('DELETE FROM invoice_settlements WHERE invoice_id = ?').run(invoiceId);
    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT INTO invoice_settlements (
        invoice_id, method, amount_rial, cash_bank_id, reference_no,
        check_number, sayad_id, bank_name, due_date, installment_count, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of settlements) {
      stmt.run(
        invoiceId,
        s.method,
        Math.round(s.amountRial),
        s.cashBankId ?? null,
        s.referenceNo || '',
        s.checkNumber || '',
        s.sayadId || '',
        s.bankName || '',
        s.dueDate || null,
        s.installmentCount || 0,
        s.note || '',
        now
      );
    }
  },
};
