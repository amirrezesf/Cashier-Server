import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration003: MigrationV2 = {
  version: 3,
  name: 'phase3_treasury_checks_installments_sms',
  disableForeignKeys: true,
  sql: `
-- ============================================================
-- PHASE 3: EXTEND CASH/BANK/POS ACCOUNTS
-- ============================================================
ALTER TABLE cash_banks ADD COLUMN opening_balance_rial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cash_banks ADD COLUMN bank_name TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_banks ADD COLUMN note TEXT NOT NULL DEFAULT '';

-- ============================================================
-- PHASE 3: EXPENSE CATEGORIES
-- ============================================================
CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  note TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- ============================================================
-- PHASE 3: DAILY CASH CLOSINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS daily_cash_closings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cash_bank_id INTEGER NOT NULL REFERENCES cash_banks(id) ON DELETE RESTRICT,
  closing_date TEXT NOT NULL,
  opening_rial INTEGER NOT NULL DEFAULT 0,
  total_in_rial INTEGER NOT NULL DEFAULT 0,
  total_out_rial INTEGER NOT NULL DEFAULT 0,
  expected_rial INTEGER NOT NULL DEFAULT 0,
  counted_rial INTEGER NOT NULL DEFAULT 0,
  difference_rial INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE(cash_bank_id, closing_date)
);
CREATE INDEX IF NOT EXISTS idx_closings_date ON daily_cash_closings(closing_date DESC, id DESC);

-- ============================================================
-- PHASE 3: REBUILD CHECKS WITH FULL RECEIVED & ISSUED STATUS FLOWS
-- ============================================================
CREATE TABLE checks_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL CHECK (direction IN ('receivable', 'payable')),
  sayad_id TEXT NOT NULL DEFAULT '',
  check_number TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  party_id INTEGER REFERENCES parties(id) ON DELETE RESTRICT,
  endorsed_to_party_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE SET NULL,
  deposited_cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE SET NULL,
  amount_rial INTEGER NOT NULL CHECK (amount_rial > 0),
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK (
    status IN (
      'received',
      'deposited',
      'cashed',
      'bounced',
      'endorsed',
      'returned',
      'issued',
      'cleared',
      'cancelled'
    )
  ),
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO checks_new (
  id, direction, sayad_id, check_number, bank_name, branch, owner_name,
  party_id, endorsed_to_party_id, invoice_id, cash_bank_id, deposited_cash_bank_id,
  amount_rial, issue_date, due_date, status, note, created_by, created_at, updated_at
)
SELECT
  id, direction, sayad_id, check_number, bank_name, branch, '',
  party_id, NULL, invoice_id, cash_bank_id, NULL,
  amount_rial, issue_date, due_date,
  CASE
    WHEN status = 'pending' AND direction = 'receivable' THEN 'received'
    WHEN status = 'pending' AND direction = 'payable' THEN 'issued'
    WHEN status = 'cleared' AND direction = 'receivable' THEN 'cashed'
    ELSE status
  END,
  note, created_by, created_at, updated_at
FROM checks;

DROP TABLE checks;
ALTER TABLE checks_new RENAME TO checks;

CREATE INDEX IF NOT EXISTS idx_checks_direction_status ON checks(direction, status);
CREATE INDEX IF NOT EXISTS idx_checks_due_date ON checks(due_date ASC, id DESC);
CREATE INDEX IF NOT EXISTS idx_checks_party ON checks(party_id);
CREATE INDEX IF NOT EXISTS idx_checks_sayad ON checks(sayad_id);

CREATE TABLE IF NOT EXISTS check_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id INTEGER NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE SET NULL,
  endorsed_to_party_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  event_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_check_events_check ON check_events(check_id, id DESC);

-- ============================================================
-- PHASE 3: EXTEND INSTALLMENT PLANS & INSTALLMENTS
-- ============================================================
ALTER TABLE installment_plans ADD COLUMN plan_number TEXT;
ALTER TABLE installment_plans ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 30;
ALTER TABLE installment_plans ADD COLUMN surcharge_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE installment_plans ADD COLUMN surcharge_value REAL NOT NULL DEFAULT 0;
ALTER TABLE installment_plans ADD COLUMN surcharge_rial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE installment_plans ADD COLUMN financed_total_rial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE installment_plans ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE installments ADD COLUMN principal_part_rial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE installments ADD COLUMN surcharge_part_rial INTEGER NOT NULL DEFAULT 0;
ALTER TABLE installments ADD COLUMN note TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_installment_plans_party ON installment_plans(party_id);
CREATE INDEX IF NOT EXISTS idx_installment_plans_status ON installment_plans(status);
CREATE INDEX IF NOT EXISTS idx_installments_due ON installments(due_date ASC, status);

-- ============================================================
-- PHASE 3: REBUILD PAYMENTS TO SUPPORT TRANSFERS, EXPENSES & LINKS
-- ============================================================
CREATE TABLE payments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party_id INTEGER REFERENCES parties(id) ON DELETE RESTRICT,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE RESTRICT,
  target_cash_bank_id INTEGER REFERENCES cash_banks(id) ON DELETE RESTRICT,
  expense_category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
  check_id INTEGER REFERENCES checks(id) ON DELETE SET NULL,
  installment_plan_id INTEGER REFERENCES installment_plans(id) ON DELETE SET NULL,
  installment_id INTEGER REFERENCES installments(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'transfer')),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer', 'check', 'installment', 'expense', 'account_transfer')),
  amount_rial INTEGER NOT NULL CHECK (amount_rial > 0),
  payment_date TEXT NOT NULL,
  reference_no TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

INSERT INTO payments_new (
  id, party_id, invoice_id, cash_bank_id, direction, method, amount_rial,
  payment_date, reference_no, note, created_by, created_at
)
SELECT
  id, party_id, invoice_id, cash_bank_id, direction, method, amount_rial,
  payment_date, reference_no, note, created_by, created_at
FROM payments;

DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;

CREATE INDEX IF NOT EXISTS idx_payments_cash_bank ON payments(cash_bank_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_target_cb ON payments(target_cash_bank_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_party ON payments(party_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_payments_expense_cat ON payments(expense_category_id);
CREATE INDEX IF NOT EXISTS idx_payments_check ON payments(check_id);
CREATE INDEX IF NOT EXISTS idx_payments_installment ON payments(installment_id);

-- ============================================================
-- PHASE 3: SMS TEMPLATES & LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS sms_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sms_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  template_key TEXT NOT NULL DEFAULT '',
  recipient_phone TEXT NOT NULL,
  party_id INTEGER REFERENCES parties(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id INTEGER,
  message_body TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'log',
  status TEXT NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'sent', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  sent_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sms_logs_created ON sms_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sms_logs_entity ON sms_logs(entity_type, entity_id);
`,
};
