import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration004: MigrationV2 = {
  version: 4,
  name: 'phase4_double_entry_accounting_and_fiscal_years',
  disableForeignKeys: true,
  sql: `
-- ============================================================
-- PHASE 4: FISCAL YEARS
-- ============================================================
CREATE TABLE IF NOT EXISTS fiscal_years (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closing_entry_id INTEGER,
  next_opening_entry_id INTEGER,
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fiscal_years_dates ON fiscal_years(start_date, end_date);

-- ============================================================
-- PHASE 4: EXTEND ACCOUNTS WITH 4-LEVEL HIERARCHY & DESCRIPTION
-- ============================================================
CREATE TABLE accounts_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  level TEXT NOT NULL DEFAULT 'subsidiary' CHECK (level IN ('group', 'general', 'subsidiary', 'detail')),
  parent_id INTEGER REFERENCES accounts_new(id) ON DELETE RESTRICT,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

INSERT INTO accounts_new (id, code, name, type, level, parent_id, description, is_system, is_active)
SELECT id, code, name, type, 'subsidiary', parent_id, '', is_system, is_active
FROM accounts;

DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;

CREATE INDEX IF NOT EXISTS idx_accounts_parent ON accounts(parent_id);
CREATE INDEX IF NOT EXISTS idx_accounts_type_level ON accounts(type, level);

-- ============================================================
-- PHASE 4: EXTEND JOURNAL ENTRIES & INDEXES
-- ============================================================
CREATE TABLE journal_entries_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  description TEXT NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  fiscal_year_id INTEGER REFERENCES fiscal_years(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft', 'posted', 'reversed')),
  is_manual INTEGER NOT NULL DEFAULT 0,
  is_opening INTEGER NOT NULL DEFAULT 0,
  is_closing INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

INSERT INTO journal_entries_new (
  id, entry_no, entry_date, description, reference_type, reference_id,
  fiscal_year_id, status, is_manual, is_opening, is_closing, created_by, created_at, updated_at
)
SELECT
  id, entry_no, entry_date, description, reference_type, reference_id,
  NULL, status, 0, 0, 0, created_by, created_at, created_at
FROM journal_entries;

DROP TABLE journal_entries;
ALTER TABLE journal_entries_new RENAME TO journal_entries;

CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(entry_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_journal_entries_ref ON journal_entries(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_fy ON journal_entries(fiscal_year_id);

CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_party ON journal_lines(party_id);
`,
};
