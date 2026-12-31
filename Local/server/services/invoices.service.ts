import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/index.ts';
import { invoicesRepo } from '../repositories/invoices.repo.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { inventoryRepo } from '../repositories/inventory.repo.ts';
import { serialsRepo } from '../repositories/serials.repo.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { deliveriesRepo } from '../repositories/deliveries.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { assertStockAllowed, calculateWeightedAverageCost } from './stockMath.ts';
import {
  calculateInvoiceTotals,
  getInvoiceMovementType,
  getPartyBalanceDeltaForInvoice,
  validateBalancedSettlements,
} from './invoiceMath.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import { accountingService } from './accounting.service.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  AuthUser,
  DiscountType,
  Invoice,
  InvoiceSettlement,
  InvoiceStatus,
  InvoiceType,
  PaginatedResult,
  PriceLevel,
} from '../../shared/types.ts';

interface DeliveryInput {
  technicianId?: number | null;
  technicianName?: string;
  address?: string;
  phone?: string;
  scheduledDate?: string | null;
  needsInstallation?: boolean;
  note?: string;
}

interface DraftInvoiceInput {
  type: InvoiceType;
  partyId?: number | null;
  warehouseId: number;
  installerId?: number | null;
  installerCommissionRial?: number;
  priceLevel: PriceLevel;
  invoiceDate: string;
  dueDate?: string | null;
  totalDiscountType?: DiscountType;
  totalDiscountValue?: number;
  taxRate?: number;
  deliveryFeeRial?: number;
  installationFeeRial?: number;
  freightCostRial?: number;
  otherCostRial?: number;
  referenceInvoiceId?: number | null;
  note?: string;
  items: Array<{
    productId: number;
    quantity: number;
    unitPriceRial: number;
    discountType?: DiscountType;
    discountValue?: number;
    serialNumbers?: string[];
    warrantyMonths?: number;
  }>;
  settlements?: InvoiceSettlement[];
  delivery?: DeliveryInput | null;
  finalizeNow?: boolean;
}

function addMonthsIso(isoDate: string, months: number): string | null {
  if (!months || months <= 0) return null;
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function normalizeSettlements(settlements: InvoiceSettlement[] | undefined): InvoiceSettlement[] {
  return (settlements || []).map((s) => ({
    method: s.method,
    amountRial: Math.round(s.amountRial),
    cashBankId: s.cashBankId ?? null,
    referenceNo: s.referenceNo || '',
    checkNumber: s.checkNumber || '',
    sayadId: s.sayadId || '',
    bankName: s.bankName || '',
    dueDate: s.dueDate || null,
    installmentCount: s.installmentCount || 0,
    note: s.note || '',
  }));
}

function executeFinalize(
  invoiceId: number,
  options: {
    settlements?: InvoiceSettlement[];
    delivery?: DeliveryInput | null;
    overrideCreditLimit?: boolean;
  },
  actor: AuthUser,
  ipAddress: string,
  db: DatabaseSync
): Invoice {
  const invoice = invoicesRepo.findById(invoiceId, true, db);
  if (!invoice) throw new AppError('فاکتور یافت نشد.', 404);
  if (invoice.status !== 'draft') {
    throw new AppError('فقط فاکتورهای پیش‌نویس قابل نهایی‌سازی هستند.', 400);
  }
  const items = invoice.items || [];
  if (items.length === 0) {
    throw new AppError('فاکتور هیچ ردیف کالایی ندارد.', 400);
  }

  // RBAC check for purchase types
  if (
    (invoice.type === 'purchase' || invoice.type === 'purchase_return') &&
    !['admin', 'accountant'].includes(actor.role)
  ) {
    throw new AppError('شما مجوز نهایی‌سازی فاکتور خرید را ندارید.', 403);
  }

  const settings = settingsRepo.getAll(db);
  const settlements = normalizeSettlements(
    options.settlements !== undefined ? options.settlements : invoice.settlements
  );

  let paidRial = 0;
  let onAccountRial = 0;

  if (invoice.type === 'proforma') {
    // Proforma doesn't require settlements or affect stock/balance
    if (settlements.length > 0) {
      invoicesRepo.replaceSettlements(invoice.id, settlements, db);
    }
  } else {
    // Require explicit balanced settlement when total > 0
    const balanced = validateBalancedSettlements(invoice.totalRial, settlements);
    paidRial = balanced.paidRial;
    onAccountRial = balanced.onAccountRial;
    invoicesRepo.replaceSettlements(invoice.id, settlements, db);

    // Check customer credit limit on credit sale
    if (invoice.type === 'sale' && onAccountRial > 0 && invoice.partyId) {
      const party = partiesRepo.findById(invoice.partyId, db);
      if (party && party.creditLimitRial > 0) {
        const projected = party.currentBalanceRial + onAccountRial;
        if (projected > party.creditLimitRial) {
          const canOverride =
            options.overrideCreditLimit && ['admin', 'accountant'].includes(actor.role);
          if (!canOverride) {
            throw new AppError(
              `مبلغ نسیه از سقف اعتبار طرف حساب (${party.creditLimitRial.toLocaleString('en-US')} ریال) بیشتر می‌شود.`,
              400,
              'CREDIT_LIMIT_EXCEEDED'
            );
          }
        }
      }
    }

    // Validate return quantities against original invoice if referenced
    if (
      (invoice.type === 'sale_return' || invoice.type === 'purchase_return') &&
      invoice.referenceInvoiceId
    ) {
      const original = invoicesRepo.findById(invoice.referenceInvoiceId, true, db);
      if (original && original.items) {
        const returnedMap = invoicesRepo.getReturnedQuantities(original.id, db);
        for (const item of items) {
          const origItem = original.items.find((o) => o.productId === item.productId);
          if (origItem) {
            const totalReturnedIncludingThis = returnedMap.get(item.productId) || 0;
            if (totalReturnedIncludingThis > origItem.quantity + 0.0001) {
              throw new AppError(
                `مقدار برگشتی برای کالای «${item.productName}» از مقدار فاکتور اصلی بیشتر است.`,
                400
              );
            }
          }
        }
      }
    }

    // Cache original sale items when processing a referenced sale_return so returned cost matches original COGS
    const origRefInvoice =
      (invoice.type === 'sale_return' || invoice.type === 'purchase_return') &&
      invoice.referenceInvoiceId
        ? invoicesRepo.findById(invoice.referenceInvoiceId, true, db)
        : undefined;

    // Stock movements + weighted-average cost + serial tracking
    const mvType = getInvoiceMovementType(invoice.type, false);
    if (mvType) {
      const isOutgoing = mvType === 'issue' || mvType === 'consignment_out';
      for (const item of items) {
        const product = productsRepo.findById(item.productId, true, db);
        if (!product) throw new AppError(`کالا با شناسه ${item.productId} یافت نشد.`, 404);

        const signedQty = isOutgoing ? -Math.abs(item.quantity) : Math.abs(item.quantity);
        const currentWhStock = inventoryRepo.getProductStockInWarehouse(
          product.id,
          invoice.warehouseId,
          db
        );
        assertStockAllowed(currentWhStock, signedQty, settings.allowNegativeStock);

        // Purchase invoices update weighted-average cost using landed unit cost (with freight & other costs spread!).
        // Referenced sale returns restore stock at the original sale item's snapshotted cost so COGS/Inventory stay exact.
        const origSaleItem =
          invoice.type === 'sale_return' && origRefInvoice?.items
            ? origRefInvoice.items.find((o) => o.productId === item.productId)
            : undefined;
        const landedCost =
          invoice.type === 'purchase' || invoice.type === 'purchase_return'
            ? item.landedUnitCostRial || item.unitPriceRial
            : invoice.type === 'sale_return' && origSaleItem?.unitCostRial
              ? origSaleItem.unitCostRial
              : product.avgCostRial || 0;

        if (invoice.type === 'purchase' && signedQty > 0) {
          const totalStock = inventoryRepo.getProductTotalStock(product.id, db);
          const { nextAvgCostRial, nextLastCostRial } = calculateWeightedAverageCost({
            currentQty: totalStock,
            currentAvgCostRial: product.avgCostRial ?? 0,
            incomingQty: signedQty,
            incomingUnitCostRial: landedCost,
          });
          productsRepo.updateCosts(product.id, nextLastCostRial, nextAvgCostRial, db);
        } else if (invoice.type === 'purchase_return' && signedQty < 0) {
          const totalStock = inventoryRepo.getProductTotalStock(product.id, db);
          const nextQty = totalStock + signedQty;
          if (nextQty > 0) {
            const currentVal = totalStock * (product.avgCostRial ?? 0);
            const returnVal = Math.abs(signedQty) * landedCost;
            const nextAvg = Math.max(0, Math.round((currentVal - returnVal) / nextQty));
            productsRepo.updateCosts(product.id, product.lastCostRial ?? landedCost, nextAvg, db);
          }
        }

        // Snapshot unit cost on invoice item
        db.prepare('UPDATE invoice_items SET unit_cost_rial = ? WHERE id = ?').run(
          landedCost,
          item.id
        );

        inventoryRepo.insertMovement(
          {
            productId: product.id,
            warehouseId: invoice.warehouseId,
            movementType: mvType,
            quantity: signedQty,
            unitCostRial: landedCost,
            referenceType: 'invoice',
            referenceId: invoice.id,
            batchId: invoice.invoiceNumber,
            note: `فاکتور ${invoice.invoiceNumber}${invoice.partyName ? ` - ${invoice.partyName}` : ''}`,
            movementDate: invoice.invoiceDate,
            createdBy: actor.id,
          },
          db
        );

        // Serial number handling (skip requirement only when the serials module is disabled)
        const serialsSetting = db.prepare(`SELECT value FROM settings WHERE key = 'features'`).get() as
          | { value: string }
          | undefined;
        let serialsModuleOn = true;
        if (serialsSetting?.value) {
          try {
            const parsedFeatures = JSON.parse(serialsSetting.value) as Record<string, unknown>;
            if (parsedFeatures.serials === false) serialsModuleOn = false;
          } catch {
            serialsModuleOn = true;
          }
        }
        const serials = serialsModuleOn
          ? (item.serialNumbers || []).map((s) => s.trim()).filter(Boolean)
          : [];
        if (serialsModuleOn && product.tracksSerial && !Number.isInteger(item.quantity)) {
          throw new AppError(
            `تعداد کالای سریال‌دار «${product.name}» باید عدد صحیح باشد.`,
            400,
            'SERIAL_INTEGER_QTY_REQUIRED'
          );
        }
        if (new Set(serials).size !== serials.length) {
          throw new AppError(
            `در ردیف کالای «${product.name}» شماره سریال تکراری وارد شده است.`,
            400,
            'SERIAL_DUPLICATE'
          );
        }
        if (serialsModuleOn && product.tracksSerial && invoice.type === 'sale') {
          if (serials.length !== item.quantity) {
            throw new AppError(
              `برای کالای سریال‌دار «${product.name}» باید دقیقاً ${item.quantity} شماره سریال وارد شود.`,
              400,
              'SERIAL_REQUIRED'
            );
          }
        }

        for (const sn of serials) {
          const existing = serialsRepo.findBySerialNumber(sn, db);
          if (invoice.type === 'sale') {
            if (!existing) {
              throw new AppError(`شماره سریال «${sn}» در سیستم یافت نشد.`, 400);
            }
            if (existing.productId !== product.id) {
              throw new AppError(`شماره سریال «${sn}» متعلق به این کالا نیست.`, 400);
            }
            if (existing.status !== 'in_stock') {
              throw new AppError(`شماره سریال «${sn}» در حال حاضر موجود نیست.`, 400);
            }
            if (existing.warehouseId !== invoice.warehouseId) {
              throw new AppError(`شماره سریال «${sn}» در انبار انتخاب‌شده موجود نیست.`, 400);
            }
            const warrantyMonths = item.warrantyMonths || product.warrantyMonths;
            serialsRepo.update(
              existing.id,
              {
                status: 'sold',
                warrantyExpiresAt: addMonthsIso(invoice.invoiceDate, warrantyMonths),
                note: `فروش در فاکتور ${invoice.invoiceNumber}`,
              },
              db
            );
          } else if (invoice.type === 'purchase') {
            if (existing) {
              if (existing.productId !== product.id) {
                throw new AppError(`شماره سریال «${sn}» متعلق به کالای دیگری است.`, 400);
              }
              serialsRepo.update(
                existing.id,
                { warehouseId: invoice.warehouseId, status: 'in_stock' },
                db
              );
            } else {
              serialsRepo.create(
                {
                  productId: product.id,
                  warehouseId: invoice.warehouseId,
                  serialNumber: sn,
                  status: 'in_stock',
                  warrantyMonths: item.warrantyMonths || product.warrantyMonths,
                  note: `خرید در فاکتور ${invoice.invoiceNumber}`,
                },
                db
              );
            }
          } else if (invoice.type === 'sale_return') {
            if (!existing) {
              throw new AppError(`شماره سریال «${sn}» در سیستم یافت نشد.`, 400);
            }
            if (existing.productId !== product.id) {
              throw new AppError(`شماره سریال «${sn}» متعلق به این کالا نیست.`, 400);
            }
            if (existing.status !== 'sold') {
              throw new AppError(`شماره سریال «${sn}» در وضعیت فروخته‌شده نیست و قابل برگشت نمی‌باشد.`, 400);
            }
            serialsRepo.update(
              existing.id,
              {
                warehouseId: invoice.warehouseId,
                status: 'returned',
                note: `برگشت از فروش در فاکتور ${invoice.invoiceNumber}`,
              },
              db
            );
          } else if (invoice.type === 'purchase_return' && existing) {
            if (existing.productId !== product.id) {
              throw new AppError(`شماره سریال «${sn}» متعلق به این کالا نیست.`, 400);
            }
            serialsRepo.update(
              existing.id,
              {
                status: 'returned',
                note: `برگشت از خرید در فاکتور ${invoice.invoiceNumber}`,
              },
              db
            );
          }
        }
      }
    }

    // Record payments & checks for non-on_account settlements (never for consignment memo invoices)
    const isIncomingMoney = invoice.type === 'sale' || invoice.type === 'purchase_return';
    const paymentDir = isIncomingMoney ? 'in' : 'out';
    const nowIso = new Date().toISOString();

    if (invoice.type === 'consignment') {
      // Consignment goods remain shop property and must never record money received/paid.
      if (settlements.some((s) => s.method !== 'on_account')) {
        throw new AppError('حواله امانی نباید به عنوان دریافت یا پرداخت وجه ثبت شود.', 400);
      }
    }

    for (let sIdx = 0; sIdx < (invoice.type === 'consignment' ? 0 : settlements.length); sIdx++) {
      const s = settlements[sIdx];
      if (s.method === 'on_account') continue;

      if (s.method === 'installment') {
        if (!invoice.partyId) {
          throw new AppError('برای تسویه اقساطی، انتخاب مشتری (طرف حساب) الزامی است.', 400);
        }
        if (!s.installmentCount || s.installmentCount < 1) {
          throw new AppError('برای تسویه اقساطی، تعداد اقساط باید حداقل ۱ باشد.', 400);
        }
      } else {
        // Only record real cash/card/transfer/check settlements in payments;
        // installment rows are receivables, NOT cash inflows into treasury.
        db.prepare(
          `INSERT INTO payments (
            party_id, invoice_id, cash_bank_id, direction, method, amount_rial,
            payment_date, reference_no, note, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          invoice.partyId,
          invoice.id,
          s.cashBankId,
          paymentDir,
          s.method,
          s.amountRial,
          invoice.invoiceDate,
          s.referenceNo || s.checkNumber || '',
          s.note || `تسویه فاکتور ${invoice.invoiceNumber}`,
          actor.id,
          nowIso
        );
      }

      if (s.method === 'check') {
        const direction = isIncomingMoney ? 'receivable' : 'payable';
        const initStatus = direction === 'receivable' ? 'received' : 'issued';
        const chkRes = db
          .prepare(
            `INSERT INTO checks (
              direction, sayad_id, check_number, bank_name, branch, owner_name, party_id, invoice_id,
              cash_bank_id, amount_rial, issue_date, due_date, status, note, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            direction,
            s.sayadId || '',
            s.checkNumber || s.referenceNo || `CHK-${invoice.id}-${sIdx + 1}`,
            s.bankName || 'نامشخص',
            invoice.partyName || '',
            invoice.partyId,
            invoice.id,
            s.cashBankId,
            s.amountRial,
            invoice.invoiceDate,
            s.dueDate || invoice.invoiceDate,
            initStatus,
            s.note || `فاکتور ${invoice.invoiceNumber}`,
            actor.id,
            nowIso,
            nowIso
          );
        db.prepare(
          `INSERT INTO check_events (
            check_id, from_status, to_status, cash_bank_id, event_date, note, created_by, created_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`
        ).run(
          Number(chkRes.lastInsertRowid),
          initStatus,
          s.cashBankId,
          invoice.invoiceDate,
          `ثبت از فاکتور ${invoice.invoiceNumber}`,
          actor.id,
          nowIso
        );
      }

      if (s.method === 'installment') {
        const count = Math.max(1, Math.min(120, s.installmentCount));
        const startDate = s.dueDate || invoice.invoiceDate;
        const planNo = `INS-${invoice.invoiceNumber}-${count}-${sIdx + 1}`;
        const planRes = db
          .prepare(
            `INSERT INTO installment_plans (
              plan_number, invoice_id, party_id, principal_rial, down_payment_rial,
              installment_count, interval_days, surcharge_type, surcharge_value, surcharge_rial,
              financed_total_rial, monthly_fee_rate, start_date, status, note, created_by, created_at
            ) VALUES (?, ?, ?, ?, 0, ?, 30, 'none', 0, 0, ?, 0, ?, 'active', ?, ?, ?)`
          )
          .run(
            planNo,
            invoice.id,
            invoice.partyId,
            s.amountRial,
            count,
            s.amountRial,
            startDate,
            s.note || `تسهیلات فاکتور ${invoice.invoiceNumber}`,
            actor.id,
            nowIso
          );
        const planId = Number(planRes.lastInsertRowid);
        const baseAmt = Math.floor(s.amountRial / count);
        const rem = s.amountRial - baseAmt * count;
        const insertInst = db.prepare(
          `INSERT INTO installments (
            plan_id, sequence_no, due_date, principal_part_rial, surcharge_part_rial, amount_rial, paid_rial, status, note
          ) VALUES (?, ?, ?, ?, 0, ?, 0, 'pending', '')`
        );
        for (let idx = 0; idx < count; idx++) {
          const d = new Date(`${startDate.slice(0, 10)}T00:00:00Z`);
          d.setUTCDate(d.getUTCDate() + 30 * idx);
          const amt = baseAmt + (idx === count - 1 ? rem : 0);
          insertInst.run(planId, idx + 1, d.toISOString().slice(0, 10), amt, amt);
        }
      }
    }
  }

  // Upsert delivery record if requested or delivery/installation fee present
  const deliveryInput = options.delivery;
  if (
    deliveryInput ||
    invoice.deliveryFeeRial > 0 ||
    invoice.installationFeeRial > 0
  ) {
    if (invoice.type === 'sale' || invoice.type === 'consignment') {
      const party = invoice.partyId ? partiesRepo.findById(invoice.partyId, db) : null;
      const techId = deliveryInput?.technicianId ?? invoice.installerId ?? null;
      const tech = techId ? partiesRepo.findById(techId, db) : null;
      deliveriesRepo.upsertForInvoice(
        {
          invoiceId: invoice.id,
          partyId: invoice.partyId,
          technicianId: techId,
          technicianName: deliveryInput?.technicianName || tech?.fullName || '',
          address: deliveryInput?.address || party?.address || '',
          phone: deliveryInput?.phone || party?.mobile || party?.phone || '',
          scheduledDate: deliveryInput?.scheduledDate || invoice.invoiceDate,
          needsInstallation:
            deliveryInput?.needsInstallation ?? invoice.installationFeeRial > 0,
          note: deliveryInput?.note || '',
        },
        db
      );
    }
  }

  const now = new Date().toISOString();
  const finalizeRes = db
    .prepare(
      `UPDATE invoices SET
        status = 'finalized',
        paid_rial = ?,
        on_account_rial = ?,
        finalized_by = ?,
        finalized_at = ?,
        updated_at = ?
       WHERE id = ? AND status = 'draft'`
    )
    .run(paidRial, onAccountRial, actor.id, now, now, invoice.id);
  if (Number(finalizeRes.changes) !== 1) {
    throw new AppError('این فاکتور قبلاً نهایی شده است.', 409, 'ALREADY_FINALIZED');
  }

  const finalized = invoicesRepo.findById(invoice.id, true, db)!;
  accountingService.postInvoiceVoucher(invoice.id, actor.id, db);
  logAudit(
    {
      actor,
      action: 'finalize',
      entityType: 'invoice',
      entityId: String(invoice.id),
      after: {
        invoiceNumber: finalized.invoiceNumber,
        type: finalized.type,
        totalRial: finalized.totalRial,
        paidRial: finalized.paidRial,
        onAccountRial: finalized.onAccountRial,
      },
      ipAddress,
    },
    db
  );
  return finalized;
}

export const invoicesService = {
  list(
    query: ListQuery,
    filters: {
      type?: InvoiceType;
      status?: InvoiceStatus;
      partyId?: number;
      fromDate?: string;
      toDate?: string;
    },
    actor: AuthUser
  ): PaginatedResult<Invoice> {
    const includeCost = ['admin', 'accountant'].includes(actor.role);
    const hidePurchases = ['cashier'].includes(actor.role);
    return invoicesRepo.list(query, { ...filters, hidePurchases }, includeCost);
  },

  getById(id: number, actor: AuthUser): Invoice {
    const includeCost = ['admin', 'accountant'].includes(actor.role);
    const inv = invoicesRepo.findById(id, includeCost);
    if (!inv) throw new AppError('فاکتور یافت نشد.', 404);
    if (actor.role === 'cashier' && (inv.type === 'purchase' || inv.type === 'purchase_return')) {
      throw new AppError('شما دسترسی مشاهده فاکتور خرید را ندارید.', 403);
    }
    inv.delivery = deliveriesRepo.findByInvoiceId(id);
    return inv;
  },

  createDraft(input: DraftInvoiceInput, actor: AuthUser, ipAddress: string): Invoice {
    if (
      (input.type === 'purchase' || input.type === 'purchase_return') &&
      !['admin', 'accountant'].includes(actor.role)
    ) {
      throw new AppError('شما مجوز ثبت فاکتور خرید را ندارید.', 403);
    }

    const includeCost = ['admin', 'accountant'].includes(actor.role);

    return withTransaction((db) => {
      const wh = warehousesRepo.findById(input.warehouseId, false, db);
      if (!wh) throw new AppError('انبار انتخاب‌شده یافت نشد.', 404);
      if (input.partyId) {
        const party = partiesRepo.findById(input.partyId, db);
        if (!party) throw new AppError('طرف حساب انتخاب‌شده یافت نشد.', 404);
      }

      const totals = calculateInvoiceTotals({
        type: input.type,
        items: input.items,
        totalDiscountType: input.totalDiscountType,
        totalDiscountValue: input.totalDiscountValue,
        taxRate: input.taxRate,
        deliveryFeeRial: input.deliveryFeeRial,
        installationFeeRial: input.installationFeeRial,
        freightCostRial: input.freightCostRial,
        otherCostRial: input.otherCostRial,
      });

      const invoiceNumber = invoicesRepo.generateNumber(input.type, false, db);
      const settlements = normalizeSettlements(input.settlements);
      const paidRial = settlements
        .filter((s) => s.method !== 'on_account')
        .reduce((acc, s) => acc + s.amountRial, 0);
      const onAccountRial = settlements
        .filter((s) => s.method === 'on_account')
        .reduce((acc, s) => acc + s.amountRial, 0);

      const now = new Date().toISOString();
      const res = db
        .prepare(
          `INSERT INTO invoices (
            invoice_number, type, status, party_id, warehouse_id, installer_id, installer_commission_rial,
            price_level, invoice_date, due_date, subtotal_rial, line_discount_rial,
            total_discount_type, total_discount_value, total_discount_rial, discount_rial,
            tax_rate, tax_rial, delivery_fee_rial, installation_fee_rial,
            freight_cost_rial, other_cost_rial, total_rial, paid_rial, on_account_rial,
            reference_invoice_id, is_reversal, note, created_by, created_at, updated_at
          ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          invoiceNumber,
          input.type,
          input.partyId ?? null,
          input.warehouseId,
          input.installerId ?? null,
          Math.round(input.installerCommissionRial || 0),
          input.priceLevel,
          input.invoiceDate,
          input.dueDate || null,
          totals.subtotalRial,
          totals.lineDiscountRial,
          totals.totalDiscountType,
          totals.totalDiscountValue,
          totals.totalDiscountRial,
          totals.discountRial,
          totals.taxRate,
          totals.taxRial,
          totals.deliveryFeeRial,
          totals.installationFeeRial,
          totals.freightCostRial,
          totals.otherCostRial,
          totals.totalRial,
          paidRial,
          onAccountRial,
          input.referenceInvoiceId ?? null,
          input.note || '',
          actor.id,
          now,
          now
        );
      const invoiceId = Number(res.lastInsertRowid);

      const itemPayload = input.items.map((raw, i) => {
        const prod = productsRepo.findById(raw.productId, true, db);
        if (!prod) throw new AppError(`کالا با شناسه ${raw.productId} یافت نشد.`, 404);
        const calc = totals.lines[i];
        return {
          productId: raw.productId,
          quantity: raw.quantity,
          unitPriceRial: Math.round(raw.unitPriceRial),
          unitCostRial: input.type === 'purchase' ? calc.landedUnitCostRial : prod.avgCostRial || 0,
          discountType: calc.discountType,
          discountValue: calc.discountValue,
          discountRial: calc.discountRial,
          allocatedExtraCostRial: calc.allocatedExtraCostRial,
          landedUnitCostRial: calc.landedUnitCostRial,
          taxRial: calc.taxRial,
          lineTotalRial: calc.lineTotalRial,
          serialNumbers: raw.serialNumbers || [],
          warrantyMonths: raw.warrantyMonths ?? prod.warrantyMonths,
        };
      });

      invoicesRepo.replaceItems(invoiceId, itemPayload, db);
      invoicesRepo.replaceSettlements(invoiceId, settlements, db);

      let result: Invoice;
      if (input.finalizeNow) {
        result = executeFinalize(
          invoiceId,
          { settlements, delivery: input.delivery ?? undefined },
          actor,
          ipAddress,
          db
        );
      } else {
        result = invoicesRepo.findById(invoiceId, includeCost, db)!;
        logAudit(
          {
            actor,
            action: 'create',
            entityType: 'invoice',
            entityId: String(invoiceId),
            after: { invoiceNumber, type: input.type, totalRial: totals.totalRial },
            ipAddress,
          },
          db
        );
      }

      if (!includeCost) {
        delete result.freightCostRial;
        delete result.otherCostRial;
        result.items = result.items?.map((it) => {
          const copy = { ...it };
          delete copy.unitCostRial;
          delete copy.allocatedExtraCostRial;
          delete copy.landedUnitCostRial;
          return copy;
        });
      }
      result.delivery = deliveriesRepo.findByInvoiceId(invoiceId, db);
      return result;
    });
  },

  updateDraft(id: number, input: DraftInvoiceInput, actor: AuthUser, ipAddress: string): Invoice {
    const includeCost = ['admin', 'accountant'].includes(actor.role);
    return withTransaction((db) => {
      const existing = invoicesRepo.findById(id, true, db);
      if (!existing) throw new AppError('فاکتور یافت نشد.', 404);
      if (existing.status !== 'draft') {
        throw new AppError(
          'فاکتور نهایی‌شده قابل ویرایش نیست؛ فقط می‌توانید آن را برگشت بزنید.',
          400,
          'INVOICE_LOCKED'
        );
      }
      if (
        (existing.type === 'purchase' ||
          existing.type === 'purchase_return' ||
          input.type === 'purchase' ||
          input.type === 'purchase_return') &&
        !['admin', 'accountant'].includes(actor.role)
      ) {
        throw new AppError('شما مجوز ویرایش فاکتور خرید را ندارید.', 403);
      }

      const totals = calculateInvoiceTotals({
        type: input.type,
        items: input.items,
        totalDiscountType: input.totalDiscountType,
        totalDiscountValue: input.totalDiscountValue,
        taxRate: input.taxRate,
        deliveryFeeRial: input.deliveryFeeRial,
        installationFeeRial: input.installationFeeRial,
        freightCostRial: input.freightCostRial,
        otherCostRial: input.otherCostRial,
      });

      const settlements = normalizeSettlements(input.settlements);
      const paidRial = settlements
        .filter((s) => s.method !== 'on_account')
        .reduce((acc, s) => acc + s.amountRial, 0);
      const onAccountRial = settlements
        .filter((s) => s.method === 'on_account')
        .reduce((acc, s) => acc + s.amountRial, 0);

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE invoices SET
          type = ?, party_id = ?, warehouse_id = ?, installer_id = ?, installer_commission_rial = ?,
          price_level = ?, invoice_date = ?, due_date = ?, subtotal_rial = ?, line_discount_rial = ?,
          total_discount_type = ?, total_discount_value = ?, total_discount_rial = ?, discount_rial = ?,
          tax_rate = ?, tax_rial = ?, delivery_fee_rial = ?, installation_fee_rial = ?,
          freight_cost_rial = ?, other_cost_rial = ?, total_rial = ?, paid_rial = ?, on_account_rial = ?,
          reference_invoice_id = ?, note = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.type,
        input.partyId ?? null,
        input.warehouseId,
        input.installerId ?? null,
        Math.round(input.installerCommissionRial || 0),
        input.priceLevel,
        input.invoiceDate,
        input.dueDate || null,
        totals.subtotalRial,
        totals.lineDiscountRial,
        totals.totalDiscountType,
        totals.totalDiscountValue,
        totals.totalDiscountRial,
        totals.discountRial,
        totals.taxRate,
        totals.taxRial,
        totals.deliveryFeeRial,
        totals.installationFeeRial,
        totals.freightCostRial,
        totals.otherCostRial,
        totals.totalRial,
        paidRial,
        onAccountRial,
        input.referenceInvoiceId ?? null,
        input.note || '',
        now,
        id
      );

      const itemPayload = input.items.map((raw, i) => {
        const prod = productsRepo.findById(raw.productId, true, db);
        if (!prod) throw new AppError(`کالا با شناسه ${raw.productId} یافت نشد.`, 404);
        const calc = totals.lines[i];
        return {
          productId: raw.productId,
          quantity: raw.quantity,
          unitPriceRial: Math.round(raw.unitPriceRial),
          unitCostRial: input.type === 'purchase' ? calc.landedUnitCostRial : prod.avgCostRial || 0,
          discountType: calc.discountType,
          discountValue: calc.discountValue,
          discountRial: calc.discountRial,
          allocatedExtraCostRial: calc.allocatedExtraCostRial,
          landedUnitCostRial: calc.landedUnitCostRial,
          taxRial: calc.taxRial,
          lineTotalRial: calc.lineTotalRial,
          serialNumbers: raw.serialNumbers || [],
          warrantyMonths: raw.warrantyMonths ?? prod.warrantyMonths,
        };
      });

      invoicesRepo.replaceItems(id, itemPayload, db);
      invoicesRepo.replaceSettlements(id, settlements, db);

      let updated: Invoice;
      if (input.finalizeNow) {
        updated = executeFinalize(
          id,
          { settlements, delivery: input.delivery ?? undefined },
          actor,
          ipAddress,
          db
        );
      } else {
        updated = invoicesRepo.findById(id, includeCost, db)!;
        logAudit(
          {
            actor,
            action: 'update',
            entityType: 'invoice',
            entityId: String(id),
            before: { totalRial: existing.totalRial },
            after: { totalRial: updated.totalRial },
            ipAddress,
          },
          db
        );
      }
      return updated;
    });
  },

  deleteDraft(id: number, actor: AuthUser, ipAddress: string): void {
    withTransaction((db) => {
      const existing = invoicesRepo.findById(id, true, db);
      if (!existing) throw new AppError('فاکتور یافت نشد.', 404);
      if (existing.status !== 'draft') {
        throw new AppError('فقط فاکتورهای پیش‌نویس قابل حذف هستند.', 400);
      }
      if (
        (existing.type === 'purchase' || existing.type === 'purchase_return') &&
        !['admin', 'accountant'].includes(actor.role)
      ) {
        throw new AppError('شما مجوز حذف فاکتور خرید را ندارید.', 403);
      }
      invoicesRepo.deleteDraft(id, db);
      logAudit(
        {
          actor,
          action: 'delete',
          entityType: 'invoice',
          entityId: String(id),
          before: { invoiceNumber: existing.invoiceNumber, type: existing.type },
          ipAddress,
        },
        db
      );
    });
  },

  finalize(
    id: number,
    options: {
      settlements?: InvoiceSettlement[];
      delivery?: DeliveryInput | null;
      overrideCreditLimit?: boolean;
    },
    actor: AuthUser,
    ipAddress: string
  ): Invoice {
    const includeCost = ['admin', 'accountant'].includes(actor.role);
    return withTransaction((db) => {
      const res = executeFinalize(id, options, actor, ipAddress, db);
      if (!includeCost) {
        delete res.freightCostRial;
        delete res.otherCostRial;
      }
      res.delivery = deliveriesRepo.findByInvoiceId(id, db);
      return res;
    });
  },

  convertProformaToSale(id: number, actor: AuthUser, ipAddress: string): Invoice {
    return withTransaction((db) => {
      const proforma = invoicesRepo.findById(id, true, db);
      if (!proforma) throw new AppError('پیش‌فاکتور یافت نشد.', 404);
      if (proforma.type !== 'proforma') {
        throw new AppError('فقط پیش‌فاکتور قابل تبدیل به فاکتور فروش است.', 400);
      }
      const items = proforma.items || [];
      if (items.length === 0) {
        throw new AppError('پیش‌فاکتور فاقد ردیف کالا است.', 400);
      }
      const existingConverted = db
        .prepare(
          `SELECT id, invoice_number FROM invoices
           WHERE reference_invoice_id = ? AND type = 'sale' AND is_reversal = 0 AND status != 'reversed'
           LIMIT 1`
        )
        .get(proforma.id) as unknown as { id: number; invoice_number: string } | undefined;
      if (existingConverted) {
        throw new AppError(
          `این پیش‌فاکتور قبلاً به فاکتور فروش ${existingConverted.invoice_number} تبدیل شده است.`,
          409,
          'PROFORMA_ALREADY_CONVERTED'
        );
      }

      const saleNumber = invoicesRepo.generateNumber('sale', false, db);
      const now = new Date().toISOString();
      const res = db
        .prepare(
          `INSERT INTO invoices (
            invoice_number, type, status, party_id, warehouse_id, installer_id, installer_commission_rial,
            price_level, invoice_date, due_date, subtotal_rial, line_discount_rial,
            total_discount_type, total_discount_value, total_discount_rial, discount_rial,
            tax_rate, tax_rial, delivery_fee_rial, installation_fee_rial,
            freight_cost_rial, other_cost_rial, total_rial, paid_rial, on_account_rial,
            reference_invoice_id, is_reversal, note, created_by, created_at, updated_at
          ) VALUES (?, 'sale', 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, 0, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          saleNumber,
          proforma.partyId,
          proforma.warehouseId,
          proforma.installerId,
          proforma.installerCommissionRial,
          proforma.priceLevel,
          todayIsoDate(),
          proforma.dueDate,
          proforma.subtotalRial,
          proforma.lineDiscountRial,
          proforma.totalDiscountType,
          proforma.totalDiscountValue,
          proforma.totalDiscountRial,
          proforma.discountRial,
          proforma.taxRate,
          proforma.taxRial,
          proforma.deliveryFeeRial,
          proforma.installationFeeRial,
          proforma.totalRial,
          proforma.id,
          `تبدیل‌شده از پیش‌فاکتور ${proforma.invoiceNumber}${proforma.note ? ` - ${proforma.note}` : ''}`,
          actor.id,
          now,
          now
        );
      const saleId = Number(res.lastInsertRowid);
      invoicesRepo.replaceItems(
        saleId,
        items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPriceRial: it.unitPriceRial,
          unitCostRial: it.unitCostRial || 0,
          discountType: it.discountType,
          discountValue: it.discountValue,
          discountRial: it.discountRial,
          allocatedExtraCostRial: 0,
          landedUnitCostRial: 0,
          taxRial: it.taxRial,
          lineTotalRial: it.lineTotalRial,
          serialNumbers: it.serialNumbers,
          warrantyMonths: it.warrantyMonths,
        })),
        db
      );

      logAudit(
        {
          actor,
          action: 'convert',
          entityType: 'invoice',
          entityId: String(saleId),
          after: { fromProforma: proforma.invoiceNumber, toSale: saleNumber },
          ipAddress,
        },
        db
      );

      return invoicesRepo.findById(saleId, ['admin', 'accountant'].includes(actor.role), db)!;
    });
  },

  reverse(
    id: number,
    options: { reason?: string; reverseDate?: string },
    actor: AuthUser,
    ipAddress: string
  ): Invoice {
    return withTransaction((db) => {
      const orig = invoicesRepo.findById(id, true, db);
      if (!orig) throw new AppError('فاکتور یافت نشد.', 404);
      if (orig.status !== 'finalized') {
        throw new AppError('فقط فاکتورهای نهایی‌شده قابل برگشت زدن (معکوس کردن) هستند.', 400);
      }
      if (orig.isReversal) {
        throw new AppError('فاکتور معکوس‌شده را نمی‌توان دوباره معکوس کرد.', 400);
      }
      if (orig.reversedByInvoiceId) {
        throw new AppError('این فاکتور قبلاً معکوس شده است.', 400);
      }

      // Guard: refuse to reverse an invoice whose checks are already cashed/cleared/endorsed
      const settledCheck = db
        .prepare(
          `SELECT check_number, status FROM checks
           WHERE invoice_id = ? AND status IN ('cashed', 'cleared', 'endorsed')
           LIMIT 1`
        )
        .get(orig.id) as unknown as { check_number: string; status: string } | undefined;
      if (settledCheck) {
        throw new AppError(
          `چک شماره ${settledCheck.check_number} مرتبط با این فاکتور تسویه/خرج شده است و ابتدا باید اصلاح شود.`,
          400,
          'CHECK_ALREADY_SETTLED'
        );
      }

      // Guard: refuse to reverse an invoice whose installment plan has recorded payments
      const paidInst = db
        .prepare(
          `SELECT ip.plan_number FROM installments i
           JOIN installment_plans ip ON ip.id = i.plan_id
           WHERE ip.invoice_id = ? AND i.paid_rial > 0
           LIMIT 1`
        )
        .get(orig.id) as unknown as { plan_number: string } | undefined;
      if (paidInst) {
        throw new AppError(
          `برای قرارداد اقساط ${paidInst.plan_number} پرداخت ثبت شده است و فاکتور قابل معکوس کردن نیست.`,
          400,
          'INSTALLMENT_ALREADY_PAID'
        );
      }

      // Guard: refuse to reverse a purchase whose serial numbers are no longer in stock
      if (orig.type === 'purchase') {
        for (const it of orig.items || []) {
          for (const sn of it.serialNumbers || []) {
            const serial = serialsRepo.findBySerialNumber(sn, db);
            if (serial && serial.status !== 'in_stock') {
              throw new AppError(
                `شماره سریال «${sn}» این خرید دیگر در انبار موجود نیست (${serial.status}) و فاکتور قابل معکوس کردن نیست.`,
                400,
                'SERIAL_NOT_IN_STOCK'
              );
            }
          }
        }
      }

      const reverseDate = options.reverseDate || todayIsoDate();
      const settings = settingsRepo.getAll(db);
      const revNumber = invoicesRepo.generateNumber(orig.type, true, db);
      const now = new Date().toISOString();

      const res = db
        .prepare(
          `INSERT INTO invoices (
            invoice_number, type, status, party_id, warehouse_id, installer_id, installer_commission_rial,
            price_level, invoice_date, due_date, subtotal_rial, line_discount_rial,
            total_discount_type, total_discount_value, total_discount_rial, discount_rial,
            tax_rate, tax_rial, delivery_fee_rial, installation_fee_rial,
            freight_cost_rial, other_cost_rial, total_rial, paid_rial, on_account_rial,
            reference_invoice_id, is_reversal, note, created_by, finalized_by, finalized_at, created_at, updated_at
          ) VALUES (?, ?, 'finalized', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          revNumber,
          orig.type,
          orig.partyId,
          orig.warehouseId,
          orig.installerId,
          orig.installerCommissionRial,
          orig.priceLevel,
          reverseDate,
          orig.subtotalRial,
          orig.lineDiscountRial,
          orig.totalDiscountType,
          orig.totalDiscountValue,
          orig.totalDiscountRial,
          orig.discountRial,
          orig.taxRate,
          orig.taxRial,
          orig.deliveryFeeRial,
          orig.installationFeeRial,
          orig.freightCostRial || 0,
          orig.otherCostRial || 0,
          orig.totalRial,
          orig.paidRial,
          orig.onAccountRial,
          orig.id,
          `سند معکوس فاکتور ${orig.invoiceNumber}${options.reason ? ` — دلیل: ${options.reason}` : ''}`,
          actor.id,
          actor.id,
          now,
          now,
          now
        );
      const revId = Number(res.lastInsertRowid);

      const items = orig.items || [];
      invoicesRepo.replaceItems(
        revId,
        items.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPriceRial: it.unitPriceRial,
          unitCostRial: it.unitCostRial || 0,
          discountType: it.discountType,
          discountValue: it.discountValue,
          discountRial: it.discountRial,
          allocatedExtraCostRial: it.allocatedExtraCostRial || 0,
          landedUnitCostRial: it.landedUnitCostRial || 0,
          taxRial: it.taxRial,
          lineTotalRial: it.lineTotalRial,
          serialNumbers: it.serialNumbers,
          warrantyMonths: it.warrantyMonths,
        })),
        db
      );

      // Reversing stock movements
      const revMvType = getInvoiceMovementType(orig.type, true);
      if (revMvType) {
        const isOutgoing = revMvType === 'issue' || revMvType === 'consignment_out';
        for (const it of items) {
          const signedQty = isOutgoing ? -Math.abs(it.quantity) : Math.abs(it.quantity);
          const currentWhStock = inventoryRepo.getProductStockInWarehouse(
            it.productId,
            orig.warehouseId,
            db
          );
          assertStockAllowed(currentWhStock, signedQty, settings.allowNegativeStock);

          inventoryRepo.insertMovement(
            {
              productId: it.productId,
              warehouseId: orig.warehouseId,
              movementType: revMvType,
              quantity: signedQty,
              unitCostRial: it.unitCostRial || 0,
              referenceType: 'invoice_reversal',
              referenceId: revId,
              batchId: revNumber,
              note: `برگشت (معکوس) فاکتور ${orig.invoiceNumber}`,
              movementDate: reverseDate,
              createdBy: actor.id,
            },
            db
          );

          // Reverse serial statuses back cleanly
          for (const sn of it.serialNumbers || []) {
            const serial = serialsRepo.findBySerialNumber(sn, db);
            if (!serial) continue;
            if (orig.type === 'sale' && serial.status === 'sold') {
              serialsRepo.update(
                serial.id,
                { warehouseId: orig.warehouseId, status: 'in_stock', warrantyExpiresAt: null },
                db
              );
            } else if (orig.type === 'purchase' && serial.status === 'in_stock') {
              serialsRepo.update(serial.id, { status: 'returned' }, db);
            } else if (orig.type === 'sale_return' && serial.status === 'returned') {
              serialsRepo.update(serial.id, { status: 'sold' }, db);
            }
          }
        }
      }

      // Mark original as reversed (defense-in-depth status guard)
      const revMarkRes = db
        .prepare(
          "UPDATE invoices SET status = 'reversed', reversed_by_invoice_id = ?, updated_at = ? WHERE id = ? AND status = 'finalized'"
        )
        .run(revId, now, orig.id);
      if (Number(revMarkRes.changes) !== 1) {
        throw new AppError('این فاکتور قبلاً معکوس شده است.', 409, 'ALREADY_REVERSED');
      }

      // Offset real non-check/non-installment payments linked to the original invoice so treasury balances stay accurate
      const origPayments = db
        .prepare(
          `SELECT party_id, cash_bank_id, direction, method, amount_rial, reference_no
           FROM payments
           WHERE invoice_id = ?
             AND check_id IS NULL
             AND installment_plan_id IS NULL
             AND installment_id IS NULL
             AND method NOT IN ('check', 'installment')`
        )
        .all(orig.id) as unknown as Array<{
        party_id: number | null;
        cash_bank_id: number | null;
        direction: 'in' | 'out';
        method: string;
        amount_rial: number;
        reference_no: string;
      }>;
      const insertOffsetPm = db.prepare(
        `INSERT INTO payments (
          party_id, invoice_id, cash_bank_id, direction, method, amount_rial,
          payment_date, reference_no, note, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const pm of origPayments) {
        insertOffsetPm.run(
          pm.party_id,
          revId,
          pm.cash_bank_id,
          pm.direction === 'in' ? 'out' : 'in',
          pm.method,
          pm.amount_rial,
          reverseDate,
          pm.reference_no || revNumber,
          `برگشت تسویه فاکتور ${orig.invoiceNumber}`,
          actor.id,
          now
        );
      }

      // Cancel pending checks & unpaid installment plans linked to the original invoice
      const openChecks = db
        .prepare(
          `SELECT id, status, cash_bank_id FROM checks
           WHERE invoice_id = ? AND status NOT IN ('cashed', 'cleared', 'endorsed', 'cancelled')`
        )
        .all(orig.id) as unknown as Array<{ id: number; status: string; cash_bank_id: number | null }>;
      for (const chk of openChecks) {
        db.prepare("UPDATE checks SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, chk.id);
        db.prepare(
          `INSERT INTO check_events (
            check_id, from_status, to_status, cash_bank_id, event_date, note, created_by, created_at
          ) VALUES (?, ?, 'cancelled', ?, ?, ?, ?, ?)`
        ).run(
          chk.id,
          chk.status,
          chk.cash_bank_id,
          reverseDate,
          `لغو خودکار در اثر معکوس کردن فاکتور ${orig.invoiceNumber}`,
          actor.id,
          now
        );
      }
      db.prepare(
        "UPDATE installment_plans SET status = 'cancelled' WHERE invoice_id = ? AND status = 'active'"
      ).run(orig.id);

      // Cancel any pending delivery
      const delivery = deliveriesRepo.findByInvoiceId(orig.id, db);
      if (delivery && delivery.status !== 'cancelled') {
        deliveriesRepo.update(delivery.id, { status: 'cancelled' }, db);
      }

      // Auto-post exact mirror reversal voucher
      accountingService.postInvoiceVoucher(revId, actor.id, db);

      const balanceEffect = getPartyBalanceDeltaForInvoice(orig.type, orig.onAccountRial, true);
      logAudit(
        {
          actor,
          action: 'reverse',
          entityType: 'invoice',
          entityId: String(orig.id),
          after: {
            originalInvoice: orig.invoiceNumber,
            reversalInvoice: revNumber,
            reason: options.reason || '',
            balanceEffectRial: balanceEffect,
          },
          ipAddress,
        },
        db
      );

      return invoicesRepo.findById(revId, ['admin', 'accountant'].includes(actor.role), db)!;
    });
  },
};
