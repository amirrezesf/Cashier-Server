import ExcelJS from 'exceljs';
import { withTransaction } from '../db/index.ts';
import { checksRepo, type CheckListFilters } from '../repositories/checks.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { treasuryRepo } from '../repositories/treasury.repo.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { assertValidCheckTransition } from './treasuryMath.ts';
import { logAudit } from './audit.service.ts';
import { accountingService } from './accounting.service.ts';
import { AppError } from '../utils/errors.ts';
import { safeExcelText } from '../utils/excel.ts';
import { formatJalali, todayIsoDate } from '../../shared/jalali.ts';
import type { ListQuery } from '../utils/query.ts';
import {
  CHECK_STATUS_LABELS,
  type AuthUser,
  type CheckDirection,
  type CheckRecord,
  type CheckStatus,
  type PaginatedResult,
} from '../../shared/types.ts';

export const checksService = {
  list(
    query: ListQuery,
    filters: CheckListFilters
  ): PaginatedResult<CheckRecord> {
    return checksRepo.list(query, filters);
  },

  listAll(
    filters: CheckListFilters,
    search?: string,
    sortBy = 'dueDate',
    sortDir: 'ASC' | 'DESC' = 'ASC'
  ): { items: CheckRecord[]; total: number; totalAmountRial: number } {
    const items = checksRepo.listAll(filters, search, sortBy, sortDir);
    const totalAmountRial = items.reduce((sum, c) => sum + (c.amountRial || 0), 0);
    return { items, total: items.length, totalAmountRial };
  },

  async exportToExcel(
    filters: CheckListFilters,
    search?: string,
    sortBy = 'dueDate',
    sortDir: 'ASC' | 'DESC' = 'ASC'
  ): Promise<{ filename: string; buffer: Buffer }> {
    const { items, totalAmountRial } = this.listAll(filters, search, sortBy, sortDir);
    const settings = settingsRepo.getAll();
    const isToman = settings.displayCurrency === 'toman';
    const unitLabel = isToman ? 'تومان' : 'ریال';
    const div = isToman ? 10 : 1;

    const dirLabel =
      filters.direction === 'receivable'
        ? 'چک‌های دریافتی'
        : filters.direction === 'payable'
          ? 'چک‌های پرداختی'
          : 'همه چک‌ها (دریافتی و پرداختی)';
    const filterParts: string[] = [dirLabel];
    if (filters.status) {
      filterParts.push(`وضعیت: ${CHECK_STATUS_LABELS[filters.status] || filters.status}`);
    }
    if (filters.fromDueDate || filters.toDueDate) {
      const fromTxt = filters.fromDueDate ? formatJalali(filters.fromDueDate) : 'ابتدا';
      const toTxt = filters.toDueDate ? formatJalali(filters.toDueDate) : 'انتها';
      filterParts.push(`سررسید: از ${fromTxt} تا ${toTxt}`);
    }
    if (search && search.trim()) {
      filterParts.push(`جستجو: ${search.trim()}`);
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = settings.shopName;
    const sheetTitle =
      filters.direction === 'receivable'
        ? 'چک‌های دریافتی'
        : filters.direction === 'payable'
          ? 'چک‌های پرداختی'
          : 'فهرست چک‌ها';
    const ws = wb.addWorksheet(sheetTitle, {
      views: [{ rightToLeft: true }],
      pageSetup: {
        paperSize: 9,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    ws.addRow([safeExcelText(`${settings.shopName} — ${sheetTitle}`)]);
    ws.getRow(1).font = { bold: true, size: 13 };
    ws.addRow([safeExcelText(`فیلترها: ${filterParts.join(' | ')}`)]);
    ws.addRow([`تاریخ گزارش: ${formatJalali(todayIsoDate())} | تعداد: ${items.length} | واحد: ${unitLabel}`]);
    ws.addRow([]);

    const headerRow = ws.addRow([
      'ردیف',
      'نوع',
      'شماره چک',
      'شناسه صیاد',
      'بانک',
      'شعبه',
      'صاحب حساب',
      'طرف حساب',
      'واگذار به',
      'تاریخ صدور',
      'تاریخ سررسید',
      'وضعیت',
      `مبلغ (${unitLabel})`,
      'توضیحات',
    ]);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.pageSetup.printTitlesRow = `${headerRow.number}:${headerRow.number}`;

    items.forEach((c, idx) => {
      ws.addRow([
        idx + 1,
        c.direction === 'receivable' ? 'دریافتی' : 'پرداختی',
        safeExcelText(c.checkNumber),
        safeExcelText(c.sayadId || '—'),
        safeExcelText(c.bankName),
        safeExcelText(c.branch || ''),
        safeExcelText(c.ownerName || ''),
        safeExcelText(c.partyName || c.ownerName || '—'),
        safeExcelText(c.endorsedToPartyName || ''),
        formatJalali(c.issueDate),
        formatJalali(c.dueDate),
        CHECK_STATUS_LABELS[c.status] || c.status,
        Math.round(c.amountRial / div),
        safeExcelText(c.note || ''),
      ]);
    });

    const totalRow = ws.addRow([
      '',
      'جمع کل',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `${items.length} فقره`,
      Math.round(totalAmountRial / div),
      '',
    ]);
    totalRow.font = { bold: true };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F3F5' } };

    const widths = [7, 11, 16, 20, 16, 14, 18, 22, 18, 13, 13, 15, 18, 24];
    ws.columns.forEach((col, i) => {
      col.width = widths[i] ?? 14;
    });

    const out = await wb.xlsx.writeBuffer();
    const dirSlug = filters.direction || 'all';
    return {
      filename: `checks-${dirSlug}-${todayIsoDate()}.xlsx`,
      buffer: Buffer.from(out),
    };
  },

  getById(id: number): CheckRecord {
    const chk = checksRepo.findById(id);
    if (!chk) throw new AppError('چک یافت نشد.', 404);
    return chk;
  },

  create(
    input: {
      direction: CheckDirection;
      sayadId: string;
      checkNumber: string;
      bankName: string;
      branch: string;
      ownerName: string;
      partyId?: number | null;
      invoiceId?: number | null;
      amountRial: number;
      issueDate: string;
      dueDate: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): CheckRecord {
    return withTransaction((db) => {
      if (input.partyId) {
        const party = partiesRepo.findById(input.partyId, db);
        if (!party) throw new AppError('طرف حساب انتخاب‌شده یافت نشد.', 404);
      }
      const initStatus: CheckStatus = input.direction === 'receivable' ? 'received' : 'issued';
      const now = new Date().toISOString();
      const res = db
        .prepare(
          `INSERT INTO checks (
            direction, sayad_id, check_number, bank_name, branch, owner_name,
            party_id, invoice_id, amount_rial, issue_date, due_date, status, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.direction,
          input.sayadId,
          input.checkNumber,
          input.bankName,
          input.branch,
          input.ownerName,
          input.partyId ?? null,
          input.invoiceId ?? null,
          Math.round(input.amountRial),
          input.issueDate,
          input.dueDate,
          initStatus,
          input.note,
          actor.id,
          now,
          now
        );
      const id = Number(res.lastInsertRowid);
      db.prepare(
        `INSERT INTO check_events (
          check_id, from_status, to_status, event_date, note, created_by, created_at
        ) VALUES (?, NULL, ?, ?, ?, ?, ?)`
      ).run(id, initStatus, input.issueDate, input.note || 'ثبت اولیه چک', actor.id, now);

      const created = checksRepo.findById(id, db)!;
      accountingService.postCheckCreateVoucher(id, actor.id, db);
      logAudit(
        { actor, action: 'create', entityType: 'check', entityId: String(id), after: created, ipAddress },
        db
      );
      return created;
    });
  },

  transition(
    id: number,
    input: {
      toStatus: CheckStatus;
      cashBankId?: number | null;
      endorsedToPartyId?: number | null;
      eventDate?: string;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): CheckRecord {
    return withTransaction((db) => {
      const chk = checksRepo.findById(id, db);
      if (!chk) throw new AppError('چک یافت نشد.', 404);

      assertValidCheckTransition(chk.direction, chk.status, input.toStatus);
      const eventDate = input.eventDate || todayIsoDate();
      const now = new Date().toISOString();

      let nextCashBankId = chk.cashBankId;
      let nextDepositedId = chk.depositedCashBankId;
      let nextEndorsedId = chk.endorsedToPartyId;

      if (input.toStatus === 'deposited') {
        if (!input.cashBankId) {
          throw new AppError('برای واگذاری چک به بانک، انتخاب حساب بانکی الزامی است.', 400);
        }
        const cb = treasuryRepo.findAccountById(input.cashBankId, db);
        if (!cb) throw new AppError('حساب بانکی انتخاب‌شده یافت نشد.', 404);
        nextDepositedId = input.cashBankId;
      }

      if (input.toStatus === 'cashed') {
        const targetCb = input.cashBankId || chk.depositedCashBankId;
        if (!targetCb) {
          throw new AppError('برای وصول چک، انتخاب حساب یا صندوق واریزی الزامی است.', 400);
        }
        const cb = treasuryRepo.findAccountById(targetCb, db);
        if (!cb) throw new AppError('حساب واریزی انتخاب‌شده یافت نشد.', 404);
        nextCashBankId = targetCb;

        // Post real inflow into treasury!
        treasuryRepo.insertTransaction(
          {
            partyId: chk.partyId,
            invoiceId: chk.invoiceId,
            cashBankId: targetCb,
            checkId: chk.id,
            direction: 'in',
            method: 'transfer',
            amountRial: chk.amountRial,
            paymentDate: eventDate,
            referenceNo: chk.checkNumber,
            note: input.note || `وصول چک شماره ${chk.checkNumber} (${chk.bankName})`,
            createdBy: actor.id,
          },
          db
        );
      }

      if (input.toStatus === 'endorsed') {
        if (!input.endorsedToPartyId) {
          throw new AppError('برای خرج کردن چک، انتخاب تأمین‌کننده الزامی است.', 400);
        }
        const supplier = partiesRepo.findById(input.endorsedToPartyId, db);
        if (!supplier) throw new AppError('تأمین‌کننده انتخاب‌شده یافت نشد.', 404);
        nextEndorsedId = input.endorsedToPartyId;
      }

      if (input.toStatus === 'cleared') {
        const targetCb = input.cashBankId || chk.cashBankId;
        if (!targetCb) {
          throw new AppError('برای پاس شدن چک صادره، انتخاب حساب بانکی الزامی است.', 400);
        }
        const cb = treasuryRepo.findAccountById(targetCb, db);
        if (!cb) throw new AppError('حساب بانکی انتخاب‌شده یافت نشد.', 404);
        nextCashBankId = targetCb;

        // Post real outflow from treasury!
        treasuryRepo.insertTransaction(
          {
            partyId: chk.partyId,
            invoiceId: chk.invoiceId,
            cashBankId: targetCb,
            checkId: chk.id,
            direction: 'out',
            method: 'transfer',
            amountRial: chk.amountRial,
            paymentDate: eventDate,
            referenceNo: chk.checkNumber,
            note: input.note || `پاس شدن چک صادره شماره ${chk.checkNumber} (${chk.bankName})`,
            createdBy: actor.id,
          },
          db
        );
      }

      db.prepare(
        `UPDATE checks SET
          status = ?,
          cash_bank_id = ?,
          deposited_cash_bank_id = ?,
          endorsed_to_party_id = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(input.toStatus, nextCashBankId, nextDepositedId, nextEndorsedId, now, chk.id);

      const eventRes = db.prepare(
        `INSERT INTO check_events (
          check_id, from_status, to_status, cash_bank_id, endorsed_to_party_id,
          event_date, note, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        chk.id,
        chk.status,
        input.toStatus,
        input.cashBankId ?? nextCashBankId ?? null,
        input.endorsedToPartyId ?? null,
        eventDate,
        input.note,
        actor.id,
        now
      );
      accountingService.postCheckEventVoucher(Number(eventRes.lastInsertRowid), actor.id, db);

      const updated = checksRepo.findById(chk.id, db)!;
      logAudit(
        {
          actor,
          action: `status:${input.toStatus}`,
          entityType: 'check',
          entityId: String(chk.id),
          before: { status: chk.status },
          after: { status: updated.status, cashBankId: input.cashBankId, endorsedToPartyId: input.endorsedToPartyId },
          ipAddress,
        },
        db
      );
      return updated;
    });
  },
};
