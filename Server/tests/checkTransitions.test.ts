import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthUser, CheckStatus, InvoiceSettlement } from '../shared/types.ts';
import { PAYABLE_CHECK_TRANSITIONS, RECEIVABLE_CHECK_TRANSITIONS } from '../server/services/treasuryMath.ts';

const PROD_DB_PATH = path.resolve(process.cwd(), 'data', 'shop.db');

function snapshotProdDb(): { exists: boolean; size: number; mtimeMs: number } {
  if (!fs.existsSync(PROD_DB_PATH)) {
    return { exists: false, size: 0, mtimeMs: 0 };
  }
  const st = fs.statSync(PROD_DB_PATH);
  return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
}

function makeSettlement(
  partial: Pick<InvoiceSettlement, 'method' | 'amountRial'> & Partial<InvoiceSettlement>
): InvoiceSettlement {
  return {
    cashBankId: null,
    referenceNo: '',
    checkNumber: '',
    sayadId: '',
    bankName: '',
    dueDate: null,
    installmentCount: 0,
    note: '',
    ...partial,
  };
}

describe('Every check status transition posts once and keeps party ledger equal to accounting GL', () => {
  const prodDbBefore = snapshotProdDb();

  let tmpDir = '';
  let db: DatabaseSync;
  let closeDbFn: (() => void) | null = null;
  let actor: AuthUser;
  let whId = 0;
  let bankId = 0;
  let productId = 0;
  let seq = 0;

  let partiesService: typeof import('../server/services/parties.service.ts')['partiesService'];
  let productsService: typeof import('../server/services/products.service.ts')['productsService'];
  let inventoryService: typeof import('../server/services/inventory.service.ts')['inventoryService'];
  let invoicesService: typeof import('../server/services/invoices.service.ts')['invoicesService'];
  let checksService: typeof import('../server/services/checks.service.ts')['checksService'];
  let reportsService: typeof import('../server/services/reports.service.ts')['reportsService'];

  function glPartyBalance(partyId: number, code?: '1104' | '2101'): number {
    const codeSql = code ? `AND a.code = '${code}'` : `AND a.code IN ('1104', '2101')`;
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_rial - jl.credit_rial), 0) as bal
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE jl.party_id = ? ${codeSql}`
      )
      .get(partyId) as { bal: number };
    return row.bal;
  }

  function glAccountNetDebit(code: '1105' | '2102', partyId: number): number {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_rial - jl.credit_rial), 0) as bal
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = ? AND jl.party_id = ?`
      )
      .get(code, partyId) as { bal: number };
    return row.bal;
  }

  function glBankDelta(bankPartyIdIgnored = true): number {
    void bankPartyIdIgnored;
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_rial - jl.credit_rial), 0) as bal
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = '1102'`
      )
      .get() as { bal: number };
    return row.bal;
  }

  function voucherCountForCheck(checkId: number): number {
    const createCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM journal_entries WHERE reference_type = 'check_create' AND reference_id = ?`)
        .get(checkId) as { c: number }
    ).c;
    const eventCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c
           FROM journal_entries je
           JOIN check_events ce ON ce.id = je.reference_id
           WHERE je.reference_type = 'check_event' AND ce.check_id = ?`
        )
        .get(checkId) as { c: number }
    ).c;
    return createCount + eventCount;
  }

  function assertAllVouchersBalanced() {
    const unbalanced = db
      .prepare(
        `SELECT je.id, je.entry_no, SUM(jl.debit_rial) as d, SUM(jl.credit_rial) as c
         FROM journal_entries je
         JOIN journal_lines jl ON jl.entry_id = je.id
         GROUP BY je.id
         HAVING SUM(jl.debit_rial) != SUM(jl.credit_rial)`
      )
      .all();
    expect(unbalanced).toEqual([]);
  }

  function assertPartyLedgerMatchesGl(partyId: number, expectedRial: number, glCode: '1104' | '2101') {
    const party = partiesService.getById(partyId);
    const stmt = reportsService.generate('party-statement', { partyId }, 'admin');
    const glBal = glPartyBalance(partyId, glCode);
    const glCombined = glPartyBalance(partyId);

    expect(party.currentBalanceRial).toBe(expectedRial);
    expect(stmt.meta?.closingBalanceRial).toBe(expectedRial);
    expect(glBal).toBe(expectedRial);
    expect(glCombined).toBe(expectedRial);
    assertAllVouchersBalanced();
  }

  function newParty(type: 'customer' | 'supplier', label: string) {
    seq += 1;
    return partiesService.create(
      {
        type,
        fullName: `${label} ${seq}`,
        companyName: '',
        phone: '',
        mobile: `0912000${String(seq).padStart(4, '0')}`,
        nationalId: '',
        economicCode: '',
        address: '',
        priceLevel: 'retail',
        creditLimitRial: 0,
        openingBalanceRial: 0,
        isActive: true,
        note: '',
      },
      actor,
      '127.0.0.1'
    );
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-check-transitions-'));
    process.env.DB_PATH = path.join(tmpDir, 'test.db');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');

    const dbMod = await import('../server/db/index.ts');
    closeDbFn = dbMod.closeDb;
    db = dbMod.getDb();

    partiesService = (await import('../server/services/parties.service.ts')).partiesService;
    productsService = (await import('../server/services/products.service.ts')).productsService;
    inventoryService = (await import('../server/services/inventory.service.ts')).inventoryService;
    invoicesService = (await import('../server/services/invoices.service.ts')).invoicesService;
    checksService = (await import('../server/services/checks.service.ts')).checksService;
    reportsService = (await import('../server/services/reports.service.ts')).reportsService;

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, username, full_name, password_hash, role, is_active, created_at, updated_at)
       VALUES (1, 'admin', 'مدیر تست', 'x', 'admin', 1, ?, ?)`
    ).run(now, now);
    actor = {
      id: 1,
      username: 'admin',
      fullName: 'مدیر تست',
      role: 'admin',
      isActive: true,
      createdAt: now,
    };

    whId = (db.prepare('SELECT id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number }).id;
    bankId = (
      db.prepare("SELECT id FROM cash_banks WHERE type = 'bank' ORDER BY id ASC LIMIT 1").get() as { id: number }
    ).id;

    const prod = productsService.create(
      {
        sku: 'CHK-PROD-1',
        name: 'کالای تست چک',
        categoryId: null,
        brand: '',
        model: '',
        color: '',
        unit: 'عدد',
        secondaryUnit: '',
        secondaryUnitRatio: 1,
        retailPriceRial: 10_000_000,
        colleaguePriceRial: 10_000_000,
        installerPriceRial: 10_000_000,
        minStock: 0,
        maxStock: 0,
        warrantyMonths: 12,
        tracksSerial: false,
        isActive: true,
        description: '',
        barcodes: [],
        specs: [],
      },
      actor,
      '127.0.0.1',
      true
    );
    productId = prod.id;

    inventoryService.recordMovement(
      {
        movementType: 'opening',
        productId,
        warehouseId: whId,
        quantity: 200,
        unitCostRial: 5_000_000,
        movementDate: '2026-01-01',
        note: 'موجودی اولیه تست چک',
      },
      actor,
      '127.0.0.1',
      true
    );
  });

  afterAll(() => {
    if (closeDbFn) closeDbFn();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const prodDbAfter = snapshotProdDb();
    expect(prodDbAfter).toEqual(prodDbBefore);
  });

  it('covers every allowed transition in RECEIVABLE_CHECK_TRANSITIONS and PAYABLE_CHECK_TRANSITIONS', () => {
    const recEdges = new Set<string>();
    for (const [from, tos] of Object.entries(RECEIVABLE_CHECK_TRANSITIONS)) {
      for (const to of tos) recEdges.add(`${from}->${to}`);
    }
    const payEdges = new Set<string>();
    for (const [from, tos] of Object.entries(PAYABLE_CHECK_TRANSITIONS)) {
      for (const to of tos) payEdges.add(`${from}->${to}`);
    }

    const coveredRecEdges = new Set<string>();
    const coveredPayEdges = new Set<string>();
    const AMT = 10_000_000;

    // Helper for standalone receivable check paths
    const runReceivablePath = (steps: CheckStatus[]) => {
      const cust = newParty('customer', 'مشتری چک');
      const supplier = newParty('supplier', 'تأمین‌کننده خرج');
      const bankBefore = glBankDelta();

      // Create an initial sale on account so customer owes AMT
      invoicesService.createDraft(
        {
          type: 'sale',
          partyId: cust.id,
          warehouseId: whId,
          priceLevel: 'retail',
          invoiceDate: '2026-01-05',
          taxRate: 0,
          items: [{ productId, quantity: 1, unitPriceRial: AMT }],
          settlements: [makeSettlement({ method: 'on_account', amountRial: AMT })],
          finalizeNow: true,
        },
        actor,
        '127.0.0.1'
      );
      assertPartyLedgerMatchesGl(cust.id, AMT, '1104');

      // Receive standalone check
      const chk = checksService.create(
        {
          direction: 'receivable',
          sayadId: `100000000000${String(seq).padStart(4, '0')}`,
          checkNumber: `REC-${seq}`,
          bankName: 'ملی',
          branch: 'مرکزی',
          ownerName: cust.fullName,
          partyId: cust.id,
          invoiceId: null,
          amountRial: AMT,
          issueDate: '2026-01-06',
          dueDate: '2026-02-06',
          note: '',
        },
        actor,
        '127.0.0.1'
      );
      assertPartyLedgerMatchesGl(cust.id, 0, '1104');
      expect(glAccountNetDebit('1105', cust.id)).toBe(AMT);

      let prevStatus: CheckStatus = 'received';
      for (let i = 0; i < steps.length; i++) {
        const to = steps[i];
        coveredRecEdges.add(`${prevStatus}->${to}`);
        const vouchersBefore = voucherCountForCheck(chk.id);

        checksService.transition(
          chk.id,
          {
            toStatus: to,
            cashBankId: to === 'deposited' || to === 'cashed' ? bankId : null,
            endorsedToPartyId: to === 'endorsed' ? supplier.id : null,
            eventDate: `2026-01-${String(10 + i).padStart(2, '0')}`,
            note: `${prevStatus}->${to}`,
          },
          actor,
          '127.0.0.1'
        );

        const vouchersAfter = voucherCountForCheck(chk.id);
        // No extra voucher should be posted for received->deposited or bounced->returned
        if (
          (prevStatus === 'received' && to === 'deposited') ||
          (prevStatus === 'bounced' && to === 'returned')
        ) {
          expect(vouchersAfter).toBe(vouchersBefore);
        } else {
          expect(vouchersAfter).toBe(vouchersBefore + 1);
        }

        const isActive = to === 'received' || to === 'deposited';
        const isInactive = to === 'bounced' || to === 'returned';
        const isSettled = to === 'cashed' || to === 'endorsed';

        expect(glAccountNetDebit('1105', cust.id)).toBe(isActive ? AMT : 0);
        assertPartyLedgerMatchesGl(cust.id, isInactive ? AMT : 0, '1104');

        if (to === 'cashed') {
          expect(glBankDelta() - bankBefore).toBe(AMT);
        } else {
          expect(glBankDelta() - bankBefore).toBe(0);
        }

        if (to === 'endorsed') {
          assertPartyLedgerMatchesGl(supplier.id, AMT, '2101');
        } else {
          assertPartyLedgerMatchesGl(supplier.id, 0, '2101');
        }

        expect(isActive || isInactive || isSettled).toBe(true);
        prevStatus = to;
      }
    };

    // Walk every single receivable transition path (including multi-cycle bounce->deposit->bounce->return)
    runReceivablePath(['deposited', 'cashed']);
    runReceivablePath(['cashed']);
    runReceivablePath(['bounced', 'returned']);
    runReceivablePath(['bounced', 'cashed']);
    runReceivablePath(['bounced', 'deposited', 'cashed']);
    runReceivablePath(['bounced', 'deposited', 'bounced', 'returned']);
    runReceivablePath(['deposited', 'bounced', 'returned']);
    runReceivablePath(['deposited', 'returned']);
    runReceivablePath(['returned']);
    runReceivablePath(['endorsed']);

    expect(coveredRecEdges).toEqual(recEdges);

    // Helper for standalone payable check paths
    const runPayablePath = (steps: CheckStatus[]) => {
      const supp = newParty('supplier', 'تأمین‌کننده چک');
      const bankBefore = glBankDelta();

      // Purchase on account so we owe supplier AMT (balance = -AMT)
      invoicesService.createDraft(
        {
          type: 'purchase',
          partyId: supp.id,
          warehouseId: whId,
          priceLevel: 'retail',
          invoiceDate: '2026-01-05',
          taxRate: 0,
          items: [{ productId, quantity: 1, unitPriceRial: AMT }],
          settlements: [makeSettlement({ method: 'on_account', amountRial: AMT })],
          finalizeNow: true,
        },
        actor,
        '127.0.0.1'
      );
      assertPartyLedgerMatchesGl(supp.id, -AMT, '2101');

      // Issue standalone payable check
      const chk = checksService.create(
        {
          direction: 'payable',
          sayadId: `200000000000${String(seq).padStart(4, '0')}`,
          checkNumber: `PAY-${seq}`,
          bankName: 'ملت',
          branch: 'مرکزی',
          ownerName: 'فروشگاه',
          partyId: supp.id,
          invoiceId: null,
          amountRial: AMT,
          issueDate: '2026-01-06',
          dueDate: '2026-02-06',
          note: '',
        },
        actor,
        '127.0.0.1'
      );
      assertPartyLedgerMatchesGl(supp.id, 0, '2101');
      expect(glAccountNetDebit('2102', supp.id)).toBe(-AMT);

      let prevStatus: CheckStatus = 'issued';
      for (let i = 0; i < steps.length; i++) {
        const to = steps[i];
        coveredPayEdges.add(`${prevStatus}->${to}`);
        const vouchersBefore = voucherCountForCheck(chk.id);

        checksService.transition(
          chk.id,
          {
            toStatus: to,
            cashBankId: to === 'cleared' ? bankId : null,
            eventDate: `2026-01-${String(10 + i).padStart(2, '0')}`,
            note: `${prevStatus}->${to}`,
          },
          actor,
          '127.0.0.1'
        );

        const vouchersAfter = voucherCountForCheck(chk.id);
        if (prevStatus === 'bounced' && to === 'cancelled') {
          expect(vouchersAfter).toBe(vouchersBefore);
        } else {
          expect(vouchersAfter).toBe(vouchersBefore + 1);
        }

        const isActive = to === 'issued';
        const isInactive = to === 'bounced' || to === 'cancelled';

        expect(glAccountNetDebit('2102', supp.id)).toBe(isActive ? -AMT : 0);
        assertPartyLedgerMatchesGl(supp.id, isInactive ? -AMT : 0, '2101');

        if (to === 'cleared') {
          expect(glBankDelta() - bankBefore).toBe(-AMT);
        } else {
          expect(glBankDelta() - bankBefore).toBe(0);
        }

        prevStatus = to;
      }
    };

    runPayablePath(['cleared']);
    runPayablePath(['bounced', 'cleared']);
    runPayablePath(['bounced', 'cancelled']);
    runPayablePath(['cancelled']);

    expect(coveredPayEdges).toEqual(payEdges);
  });

  it('handles invoice-linked receivable and payable checks through bounce->return/cancel and endorsement without double-posting', () => {
    const AMT = 10_000_000;

    // 1. Sale paid by check -> bounce -> return (customer must owe AMT once, not 2*AMT)
    const cust = newParty('customer', 'مشتری فاکتور چکی');
    const saleInv = invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-01',
        taxRate: 0,
        items: [{ productId, quantity: 1, unitPriceRial: AMT }],
        settlements: [
          makeSettlement({
            method: 'check',
            amountRial: AMT,
            checkNumber: 'INV-REC-1',
            sayadId: '3000000000000001',
            bankName: 'ملی',
            dueDate: '2026-02-15',
          }),
        ],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    const invRecChk = db.prepare('SELECT id FROM checks WHERE invoice_id = ?').get(saleInv.id) as { id: number };
    assertPartyLedgerMatchesGl(cust.id, 0, '1104');
    expect(glAccountNetDebit('1105', cust.id)).toBe(AMT);
    expect(voucherCountForCheck(invRecChk.id)).toBe(0);

    checksService.transition(invRecChk.id, { toStatus: 'bounced', eventDate: '2026-02-16', note: '' }, actor, '127.0.0.1');
    assertPartyLedgerMatchesGl(cust.id, AMT, '1104');
    expect(glAccountNetDebit('1105', cust.id)).toBe(0);
    expect(voucherCountForCheck(invRecChk.id)).toBe(1);

    checksService.transition(invRecChk.id, { toStatus: 'returned', eventDate: '2026-02-17', note: '' }, actor, '127.0.0.1');
    assertPartyLedgerMatchesGl(cust.id, AMT, '1104');
    expect(glAccountNetDebit('1105', cust.id)).toBe(0);
    expect(voucherCountForCheck(invRecChk.id)).toBe(1);

    // 2. Sale paid by check -> endorse to supplier who sold us AMT on account
    const cust2 = newParty('customer', 'مشتری خرج فاکتور');
    const supp = newParty('supplier', 'تأمین‌کننده فاکتور');
    invoicesService.createDraft(
      {
        type: 'purchase',
        partyId: supp.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-01',
        taxRate: 0,
        items: [{ productId, quantity: 1, unitPriceRial: AMT }],
        settlements: [makeSettlement({ method: 'on_account', amountRial: AMT })],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    const saleInv2 = invoicesService.createDraft(
      {
        type: 'sale',
        partyId: cust2.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-02',
        taxRate: 0,
        items: [{ productId, quantity: 1, unitPriceRial: AMT }],
        settlements: [
          makeSettlement({
            method: 'check',
            amountRial: AMT,
            checkNumber: 'INV-REC-2',
            sayadId: '3000000000000002',
            bankName: 'صادرات',
            dueDate: '2026-02-20',
          }),
        ],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    const invRecChk2 = db.prepare('SELECT id FROM checks WHERE invoice_id = ?').get(saleInv2.id) as { id: number };
    checksService.transition(
      invRecChk2.id,
      { toStatus: 'endorsed', endorsedToPartyId: supp.id, eventDate: '2026-02-03', note: '' },
      actor,
      '127.0.0.1'
    );
    assertPartyLedgerMatchesGl(cust2.id, 0, '1104');
    assertPartyLedgerMatchesGl(supp.id, 0, '2101');
    expect(glAccountNetDebit('1105', cust2.id)).toBe(0);

    // 3. Purchase paid by check -> bounce -> cancel (we must owe supplier -AMT once, not -2*AMT)
    const supp2 = newParty('supplier', 'تأمین‌کننده فاکتور چکی');
    const purInv = invoicesService.createDraft(
      {
        type: 'purchase',
        partyId: supp2.id,
        warehouseId: whId,
        priceLevel: 'retail',
        invoiceDate: '2026-02-05',
        taxRate: 0,
        items: [{ productId, quantity: 1, unitPriceRial: AMT }],
        settlements: [
          makeSettlement({
            method: 'check',
            amountRial: AMT,
            checkNumber: 'INV-PAY-1',
            sayadId: '4000000000000001',
            bankName: 'ملت',
            dueDate: '2026-02-25',
          }),
        ],
        finalizeNow: true,
      },
      actor,
      '127.0.0.1'
    );
    const invPayChk = db.prepare('SELECT id FROM checks WHERE invoice_id = ?').get(purInv.id) as { id: number };
    assertPartyLedgerMatchesGl(supp2.id, 0, '2101');
    expect(glAccountNetDebit('2102', supp2.id)).toBe(-AMT);

    checksService.transition(invPayChk.id, { toStatus: 'bounced', eventDate: '2026-02-26', note: '' }, actor, '127.0.0.1');
    assertPartyLedgerMatchesGl(supp2.id, -AMT, '2101');
    expect(glAccountNetDebit('2102', supp2.id)).toBe(0);
    expect(voucherCountForCheck(invPayChk.id)).toBe(1);

    checksService.transition(invPayChk.id, { toStatus: 'cancelled', eventDate: '2026-02-27', note: '' }, actor, '127.0.0.1');
    assertPartyLedgerMatchesGl(supp2.id, -AMT, '2101');
    expect(glAccountNetDebit('2102', supp2.id)).toBe(0);
    expect(voucherCountForCheck(invPayChk.id)).toBe(1);
  });
});
