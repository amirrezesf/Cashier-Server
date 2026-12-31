import type { DatabaseSync } from 'node:sqlite';

/**
 * Shared single-source-of-truth party balance and ledger calculation.
 *
 * Sign convention (matches accounting AR/AP):
 *   positive (+) = party owes the shop (بدهکار)
 *   negative (-) = shop owes the party (بستانکار)
 *
 * Every component is carefully scoped to prevent double-counting:
 * - Invoices contribute only `on_account_rial` + `installment` settlement amounts.
 *   Direct cash/card/transfer/check invoice settlements are NOT charged to party balance.
 *   Reversal invoices mirror the original's `on_account_rial` and `installment` settlements
 *   (read via `reference_invoice_id` because reversals do not copy `invoice_settlements`).
 * - Payments contribute when `check_id IS NULL`, `method NOT IN ('check', 'expense', 'account_transfer')`,
 *   and either standalone (`invoice_id IS NULL`) OR tied to an installment / installment plan.
 *   Direct invoice cash/card/transfer payments and check-cashing payments are excluded.
 * - Check events (from `check_events`) handle:
 *   - Standalone receivable check receipt (`invoice_id IS NULL`): credit (-amount)
 *   - Receivable check bounce/return (once per leave from active status): debit (+amount)
 *   - Receivable check endorsed to supplier (`endorsed_to_party_id`): debit (+amount) on supplier
 *   - Standalone payable check issue (`invoice_id IS NULL`): debit (+amount)
 *   - Payable check bounce/cancel (once per leave from active status; excluding auto-cancel on invoice reversal): credit (-amount)
 */

const INVOICE_INSTALLMENT_SUM_EXPR = (alias: string) => `
  COALESCE((
    SELECT SUM(s.amount_rial)
    FROM invoice_settlements s
    WHERE s.invoice_id = CASE
      WHEN ${alias}.is_reversal = 1 AND ${alias}.reference_invoice_id IS NOT NULL
        THEN ${alias}.reference_invoice_id
      ELSE ${alias}.id
    END
    AND s.method = 'installment'
  ), 0)
`;

const INVOICE_SIGNED_DELTA_EXPR = (alias: string) => {
  const amt = `(${alias}.on_account_rial + ${INVOICE_INSTALLMENT_SUM_EXPR(alias)})`;
  return `
    CASE
      WHEN ${alias}.type IN ('sale', 'purchase_return') THEN
        CASE WHEN ${alias}.is_reversal = 1 THEN -${amt} ELSE ${amt} END
      WHEN ${alias}.type IN ('purchase', 'sale_return') THEN
        CASE WHEN ${alias}.is_reversal = 1 THEN ${amt} ELSE -${amt} END
      ELSE 0
    END
  `;
};

const PAYMENT_ELIGIBLE_WHERE = (alias: string) => `
  ${alias}.check_id IS NULL
  AND ${alias}.method NOT IN ('check', 'expense', 'account_transfer')
  AND (
    ${alias}.invoice_id IS NULL
    OR ${alias}.installment_id IS NOT NULL
    OR ${alias}.installment_plan_id IS NOT NULL
  )
`;

const CHECK_PARTY_DELTA_EXPR = `
  CASE
    WHEN c.direction = 'receivable'
      AND ce.from_status IS NULL
      AND ce.to_status = 'received'
      AND c.invoice_id IS NULL
      THEN -c.amount_rial
    WHEN c.direction = 'receivable'
      AND ce.from_status = 'bounced'
      AND ce.to_status IN ('deposited', 'cashed')
      THEN -c.amount_rial
    WHEN c.direction = 'receivable'
      AND ce.to_status IN ('bounced', 'returned')
      AND (ce.from_status IS NULL OR ce.from_status NOT IN ('bounced', 'returned'))
      THEN c.amount_rial
    WHEN c.direction = 'payable'
      AND ce.from_status IS NULL
      AND ce.to_status = 'issued'
      AND c.invoice_id IS NULL
      THEN c.amount_rial
    WHEN c.direction = 'payable'
      AND ce.from_status = 'bounced'
      AND ce.to_status = 'cleared'
      THEN c.amount_rial
    WHEN c.direction = 'payable'
      AND ce.to_status IN ('bounced', 'cancelled')
      AND (ce.from_status IS NULL OR ce.from_status NOT IN ('bounced', 'cancelled'))
      AND NOT (
        ce.to_status = 'cancelled'
        AND c.invoice_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM invoices ri WHERE ri.id = c.invoice_id AND ri.status = 'reversed')
      )
      THEN -c.amount_rial
    ELSE 0
  END
`;

/**
 * SQL expression computing the net transaction delta (excluding `opening_balance_rial`)
 * for a `parties` row aliased as `p`.
 */
export const PARTY_TX_DELTA_SQL = `
  COALESCE((
    SELECT SUM(${INVOICE_SIGNED_DELTA_EXPR('i')})
    FROM invoices i
    WHERE i.party_id = p.id
      AND i.status IN ('finalized', 'reversed')
  ), 0)
  + COALESCE((
    SELECT SUM(
      CASE
        WHEN pm.direction = 'in' THEN -pm.amount_rial
        WHEN pm.direction = 'out' THEN pm.amount_rial
        ELSE 0
      END
    )
    FROM payments pm
    WHERE pm.party_id = p.id
      AND ${PAYMENT_ELIGIBLE_WHERE('pm')}
  ), 0)
  + COALESCE((
    SELECT SUM(${CHECK_PARTY_DELTA_EXPR})
    FROM check_events ce
    JOIN checks c ON c.id = ce.check_id
    WHERE c.party_id = p.id
  ), 0)
  + COALESCE((
    SELECT SUM(c2.amount_rial)
    FROM check_events ce2
    JOIN checks c2 ON c2.id = ce2.check_id
    WHERE c2.direction = 'receivable'
      AND ce2.to_status = 'endorsed'
      AND COALESCE(ce2.endorsed_to_party_id, c2.endorsed_to_party_id) = p.id
  ), 0)
`;

/**
 * SQL expression computing the full current balance (`opening_balance_rial + tx_delta`)
 * for a `parties` row aliased as `p`.
 */
export const PARTY_BALANCE_SQL = `
  p.opening_balance_rial + (${PARTY_TX_DELTA_SQL})
`;

export interface PartyLedgerEvent {
  dt: string;
  sortOrder: number;
  id: number;
  doc: string;
  desc: string;
  debit: number;
  credit: number;
}

export interface PartyLedgerResult {
  openingBalanceRial: number;
  events: PartyLedgerEvent[];
  periodDebitRial: number;
  periodCreditRial: number;
  closingBalanceRial: number;
}

function checkEventLabel(
  direction: string,
  toStatus: string,
  checkNumber: string,
  note: string,
  isEndorsedTarget: boolean
): string {
  if (note && note.trim()) return note.trim();
  if (isEndorsedTarget) return `خرج چک ${checkNumber}`;
  if (direction === 'receivable') {
    if (toStatus === 'received') return `دریافت چک ${checkNumber}`;
    if (toStatus === 'deposited') return `واگذاری مجدد چک ${checkNumber}`;
    if (toStatus === 'cashed') return `وصول پس از برگشت چک ${checkNumber}`;
    if (toStatus === 'bounced') return `برگشت چک ${checkNumber}`;
    if (toStatus === 'returned') return `عودت چک ${checkNumber}`;
  } else {
    if (toStatus === 'issued') return `صدور چک ${checkNumber}`;
    if (toStatus === 'cleared') return `پاس شدن پس از برگشت چک ${checkNumber}`;
    if (toStatus === 'bounced') return `برگشت چک صادره ${checkNumber}`;
    if (toStatus === 'cancelled') return `ابطال چک صادره ${checkNumber}`;
  }
  return `رویداد چک ${checkNumber}`;
}

/**
 * Computes the exact opening balance, chronological ledger events within [fromDate, toDate],
 * period totals, and closing balance for a party using the exact same rules as `PARTY_BALANCE_SQL`.
 */
export function getPartyLedger(
  db: DatabaseSync,
  partyId: number,
  openingBaseRial: number,
  options: { fromDate?: string; toDate?: string } = {}
): PartyLedgerResult {
  const fromDate = options.fromDate ? options.fromDate.slice(0, 10) : '';
  const toDate = options.toDate ? options.toDate.slice(0, 10) : '';

  let openingBalanceRial = openingBaseRial || 0;

  if (fromDate) {
    const priorInv = db
      .prepare(
        `SELECT COALESCE(SUM(${INVOICE_SIGNED_DELTA_EXPR('i')}), 0) as delta
         FROM invoices i
         WHERE i.party_id = ?
           AND i.status IN ('finalized', 'reversed')
           AND i.invoice_date < ?`
      )
      .get(partyId, fromDate) as unknown as { delta: number };

    const priorPay = db
      .prepare(
        `SELECT COALESCE(SUM(
           CASE
             WHEN pm.direction = 'in' THEN -pm.amount_rial
             WHEN pm.direction = 'out' THEN pm.amount_rial
             ELSE 0
           END
         ), 0) as delta
         FROM payments pm
         WHERE pm.party_id = ?
           AND ${PAYMENT_ELIGIBLE_WHERE('pm')}
           AND pm.payment_date < ?`
      )
      .get(partyId, fromDate) as unknown as { delta: number };

    const priorCheckOwner = db
      .prepare(
        `SELECT COALESCE(SUM(${CHECK_PARTY_DELTA_EXPR}), 0) as delta
         FROM check_events ce
         JOIN checks c ON c.id = ce.check_id
         WHERE c.party_id = ?
           AND ce.event_date < ?`
      )
      .get(partyId, fromDate) as unknown as { delta: number };

    const priorCheckEndorsed = db
      .prepare(
        `SELECT COALESCE(SUM(c2.amount_rial), 0) as delta
         FROM check_events ce2
         JOIN checks c2 ON c2.id = ce2.check_id
         WHERE c2.direction = 'receivable'
           AND ce2.to_status = 'endorsed'
           AND COALESCE(ce2.endorsed_to_party_id, c2.endorsed_to_party_id) = ?
           AND ce2.event_date < ?`
      )
      .get(partyId, fromDate) as unknown as { delta: number };

    openingBalanceRial +=
      (priorInv?.delta || 0) +
      (priorPay?.delta || 0) +
      (priorCheckOwner?.delta || 0) +
      (priorCheckEndorsed?.delta || 0);
  }

  const rangeParams = [
    ...(fromDate ? [fromDate] : []),
    ...(toDate ? [toDate] : []),
  ];

  const invRows = db
    .prepare(
      `SELECT i.id,
              i.invoice_date as dt,
              i.invoice_number as doc,
              i.type,
              i.is_reversal,
              i.on_account_rial,
              ${INVOICE_INSTALLMENT_SUM_EXPR('i')} as installment_rial,
              ${INVOICE_SIGNED_DELTA_EXPR('i')} as signed_delta,
              i.note
       FROM invoices i
       WHERE i.party_id = ?
         AND i.status IN ('finalized', 'reversed')
         AND (${INVOICE_SIGNED_DELTA_EXPR('i')}) != 0
         ${fromDate ? 'AND i.invoice_date >= ?' : ''}
         ${toDate ? 'AND i.invoice_date <= ?' : ''}
       ORDER BY i.invoice_date ASC, i.id ASC`
    )
    .all(partyId, ...rangeParams) as unknown as Array<{
    id: number;
    dt: string;
    doc: string;
    type: string;
    is_reversal: number;
    on_account_rial: number;
    installment_rial: number;
    signed_delta: number;
    note: string;
  }>;

  const pmRows = db
    .prepare(
      `SELECT pm.id,
              pm.payment_date as dt,
              pm.reference_no as doc,
              pm.direction,
              pm.method,
              pm.installment_id,
              pm.amount_rial,
              pm.note
       FROM payments pm
       WHERE pm.party_id = ?
         AND ${PAYMENT_ELIGIBLE_WHERE('pm')}
         ${fromDate ? 'AND pm.payment_date >= ?' : ''}
         ${toDate ? 'AND pm.payment_date <= ?' : ''}
       ORDER BY pm.payment_date ASC, pm.id ASC`
    )
    .all(partyId, ...rangeParams) as unknown as Array<{
    id: number;
    dt: string;
    doc: string;
    direction: string;
    method: string;
    installment_id: number | null;
    amount_rial: number;
    note: string;
  }>;

  const checkOwnerRows = db
    .prepare(
      `SELECT ce.id,
              ce.event_date as dt,
              c.check_number as doc,
              c.direction,
              ce.to_status,
              (${CHECK_PARTY_DELTA_EXPR}) as signed_delta,
              ce.note
       FROM check_events ce
       JOIN checks c ON c.id = ce.check_id
       WHERE c.party_id = ?
         AND (${CHECK_PARTY_DELTA_EXPR}) != 0
         ${fromDate ? 'AND ce.event_date >= ?' : ''}
         ${toDate ? 'AND ce.event_date <= ?' : ''}
       ORDER BY ce.event_date ASC, ce.id ASC`
    )
    .all(partyId, ...rangeParams) as unknown as Array<{
    id: number;
    dt: string;
    doc: string;
    direction: string;
    to_status: string;
    signed_delta: number;
    note: string;
  }>;

  const checkEndorsedRows = db
    .prepare(
      `SELECT ce2.id,
              ce2.event_date as dt,
              c2.check_number as doc,
              c2.direction,
              ce2.to_status,
              c2.amount_rial as signed_delta,
              ce2.note
       FROM check_events ce2
       JOIN checks c2 ON c2.id = ce2.check_id
       WHERE c2.direction = 'receivable'
         AND ce2.to_status = 'endorsed'
         AND COALESCE(ce2.endorsed_to_party_id, c2.endorsed_to_party_id) = ?
         AND c2.amount_rial > 0
         ${fromDate ? 'AND ce2.event_date >= ?' : ''}
         ${toDate ? 'AND ce2.event_date <= ?' : ''}
       ORDER BY ce2.event_date ASC, ce2.id ASC`
    )
    .all(partyId, ...rangeParams) as unknown as Array<{
    id: number;
    dt: string;
    doc: string;
    direction: string;
    to_status: string;
    signed_delta: number;
    note: string;
  }>;

  const events: PartyLedgerEvent[] = [];

  for (const i of invRows) {
    const absAmt = Math.abs(i.signed_delta);
    const defaultDesc =
      i.on_account_rial === 0 && i.installment_rial > 0
        ? `تسهیلات اقساطی فاکتور ${i.doc}`
        : `مانده نسیه فاکتور ${i.doc}`;
    events.push({
      dt: i.dt,
      sortOrder: 0,
      id: i.id,
      doc: i.doc,
      desc: i.note || defaultDesc,
      debit: i.signed_delta > 0 ? absAmt : 0,
      credit: i.signed_delta < 0 ? absAmt : 0,
    });
  }

  for (const p of pmRows) {
    const isCredit = p.direction === 'in';
    const defaultDesc = p.installment_id
      ? 'پرداخت قسط'
      : isCredit
        ? 'دریافت وجه'
        : 'پرداخت وجه';
    events.push({
      dt: p.dt,
      sortOrder: 1,
      id: p.id,
      doc: p.doc || 'PAY',
      desc: p.note || defaultDesc,
      debit: isCredit ? 0 : p.amount_rial,
      credit: isCredit ? p.amount_rial : 0,
    });
  }

  for (const c of checkOwnerRows) {
    const absAmt = Math.abs(c.signed_delta);
    events.push({
      dt: c.dt,
      sortOrder: 2,
      id: c.id,
      doc: c.doc || 'CHK',
      desc: checkEventLabel(c.direction, c.to_status, c.doc || '', c.note || '', false),
      debit: c.signed_delta > 0 ? absAmt : 0,
      credit: c.signed_delta < 0 ? absAmt : 0,
    });
  }

  for (const c of checkEndorsedRows) {
    const absAmt = Math.abs(c.signed_delta);
    events.push({
      dt: c.dt,
      sortOrder: 3,
      id: c.id,
      doc: c.doc || 'CHK',
      desc: checkEventLabel(c.direction, c.to_status, c.doc || '', c.note || '', true),
      debit: c.signed_delta > 0 ? absAmt : 0,
      credit: c.signed_delta < 0 ? absAmt : 0,
    });
  }

  events.sort(
    (a, b) => a.dt.localeCompare(b.dt) || a.sortOrder - b.sortOrder || a.id - b.id
  );

  let running = openingBalanceRial;
  let periodDebitRial = 0;
  let periodCreditRial = 0;
  for (const e of events) {
    periodDebitRial += e.debit;
    periodCreditRial += e.credit;
    running += e.debit - e.credit;
  }

  return {
    openingBalanceRial,
    events,
    periodDebitRial,
    periodCreditRial,
    closingBalanceRial: running,
  };
}
