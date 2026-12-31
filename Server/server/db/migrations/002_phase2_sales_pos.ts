export interface MigrationV2 {
  version: number;
  name: string;
  disableForeignKeys?: boolean;
  sql: string;
}

export const migration002: MigrationV2 = {
  version: 2,
  name: 'phase2_parties_invoices_pos_deliveries',
  disableForeignKeys: true,
  sql: `
-- ============================================================
-- PHASE 2: EXTEND PARTIES WITH OPENING BALANCE
-- ============================================================
ALTER TABLE parties ADD COLUMN opening_balance_rial INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_parties_type ON parties(type);
CREATE INDEX IF NOT EXISTS idx_parties_name ON parties(full_name);

-- ============================================================
-- PHASE 2: REBUILD INVOICES & INVOICE_ITEMS FOR FULL LIFECYCLE
-- ============================================================
DROP TABLE IF EXISTS invoice_items;
DROP TABLE IF EXISTS invoices;

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('sale', 'purchase', 'proforma', 'sale_return', 'purchase_return', 'consignment')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized', 'reversed', 'cancelled')),
  party_id INTEGER REFERENCES parties(id) ON DELETE RESTRICT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  installer_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  installer_commission_rial INTEGER NOT NULL DEFAULT 0,
  price_level TEXT NOT NULL DEFAULT 'retail' CHECK (price_level IN ('retail', 'colleague', 'installer')),
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  subtotal_rial INTEGER NOT NULL DEFAULT 0,
  line_discount_rial INTEGER NOT NULL DEFAULT 0,
  total_discount_type TEXT NOT NULL DEFAULT 'amount' CHECK (total_discount_type IN ('amount', 'percent')),
  total_discount_value REAL NOT NULL DEFAULT 0,
  total_discount_rial INTEGER NOT NULL DEFAULT 0,
  discount_rial INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_rial INTEGER NOT NULL DEFAULT 0,
  delivery_fee_rial INTEGER NOT NULL DEFAULT 0,
  installation_fee_rial INTEGER NOT NULL DEFAULT 0,
  freight_cost_rial INTEGER NOT NULL DEFAULT 0,
  other_cost_rial INTEGER NOT NULL DEFAULT 0,
  total_rial INTEGER NOT NULL DEFAULT 0,
  paid_rial INTEGER NOT NULL DEFAULT 0,
  on_account_rial INTEGER NOT NULL DEFAULT 0,
  reference_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  reversed_by_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  is_reversal INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  finalized_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  finalized_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_type_status ON invoices(type, status);
CREATE INDEX IF NOT EXISTS idx_invoices_party ON invoices(party_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(invoice_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_ref ON invoices(reference_invoice_id);

CREATE TABLE invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price_rial INTEGER NOT NULL DEFAULT 0,
  unit_cost_rial INTEGER NOT NULL DEFAULT 0,
  discount_type TEXT NOT NULL DEFAULT 'amount' CHECK (discount_type IN ('amount', 'percent')),
  discount_value REAL NOT NULL DEFAULT 0,
  discount_rial INTEGER NOT NULL DEFAULT 0,
  allocated_extra_cost_rial INTEGER NOT NULL DEFAULT 0,
  landed_unit_cost_rial INTEGER NOT NULL DEFAULT 0,
  tax_rial INTEGER NOT NULL DEFAULT 0,
  line_total_rial INTEGER NOT NULL DEFAULT 0,
  serial_numbers_json TEXT,
  warranty_months INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id);

-- ============================================================
-- PHASE 2: SPLIT SETTLEMENTS PER INVOICE
-- ============================================================
CREATE TABLE IF NOT EXISTS invoice_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer', 'check', 'installment', 'on_account')),
  amount_rial INTEGER NOT NULL CHECK (amount_rial > 0),
  cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE SET NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  check_number TEXT NOT NULL DEFAULT '',
  sayad_id TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  installment_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_settlements_invoice ON invoice_settlements(invoice_id);

-- ============================================================
-- PHASE 2: DELIVERIES & INSTALLATION TRACKING
-- ============================================================
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  party_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  technician_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  technician_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT,
  completed_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scheduled', 'in_transit', 'delivered', 'installed', 'cancelled')),
  needs_installation INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliveries_invoice ON deliveries(invoice_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_status ON deliveries(status);
CREATE INDEX IF NOT EXISTS idx_deliveries_date ON deliveries(scheduled_date DESC, id DESC);

-- ============================================================
-- PHASE 2: HELD POS CARTS
-- ============================================================
CREATE TABLE IF NOT EXISTS held_carts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_held_carts_user ON held_carts(created_by);
`,
};
