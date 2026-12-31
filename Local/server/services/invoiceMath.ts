import { AppError } from '../utils/errors.ts';
import type { DiscountType, InvoiceType, SettlementMethod } from '../../shared/types.ts';

export interface InvoiceLineCalcInput {
  productId: number;
  quantity: number;
  unitPriceRial: number;
  discountType?: DiscountType;
  discountValue?: number;
}

export interface CalculatedLineResult {
  grossRial: number;
  discountType: DiscountType;
  discountValue: number;
  discountRial: number;
  netBeforeTotalDiscountRial: number;
  allocatedTotalDiscountRial: number;
  netAfterDiscountRial: number;
  taxRial: number;
  allocatedExtraCostRial: number;
  landedUnitCostRial: number;
  lineTotalRial: number;
}

export interface InvoiceTotalsResult {
  subtotalRial: number;
  lineDiscountRial: number;
  totalDiscountType: DiscountType;
  totalDiscountValue: number;
  totalDiscountRial: number;
  discountRial: number;
  taxableBaseRial: number;
  taxRate: number;
  taxRial: number;
  deliveryFeeRial: number;
  installationFeeRial: number;
  freightCostRial: number;
  otherCostRial: number;
  totalRial: number;
  lines: CalculatedLineResult[];
}

export function calculateDiscountAmount(
  baseRial: number,
  discountType: DiscountType = 'amount',
  discountValue = 0
): number {
  const safeBase = Math.max(0, Math.round(baseRial));
  const safeVal = Number.isFinite(discountValue) ? Math.max(0, discountValue) : 0;
  if (safeBase === 0 || safeVal === 0) return 0;

  if (discountType === 'percent') {
    const pct = Math.min(100, safeVal);
    return Math.min(safeBase, Math.round((safeBase * pct) / 100));
  }
  return Math.min(safeBase, Math.round(safeVal));
}

/**
 * Allocate an integer total proportionally across weights using largest-remainder method
 * so the sum of allocations ALWAYS equals `totalToAllocate` exactly.
 */
export function allocateProportionally(totalToAllocate: number, weights: number[]): number[] {
  const target = Math.max(0, Math.round(totalToAllocate));
  const n = weights.length;
  if (n === 0) return [];
  if (target === 0) return new Array<number>(n).fill(0);

  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const weightSum = safeWeights.reduce((acc, w) => acc + w, 0);

  // If all weights are zero, distribute evenly
  const effectiveWeights = weightSum > 0 ? safeWeights : new Array<number>(n).fill(1);
  const denom = weightSum > 0 ? weightSum : n;

  const exact = effectiveWeights.map((w) => (target * w) / denom);
  const floors = exact.map((e) => Math.floor(e));
  let remainder = target - floors.reduce((a, b) => a + b, 0);

  const order = exact
    .map((e, i) => ({ i, frac: e - Math.floor(e) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);

  for (let k = 0; k < remainder; k++) {
    floors[order[k % n].i] += 1;
  }

  return floors;
}

export function calculateInvoiceTotals(params: {
  type: InvoiceType;
  items: InvoiceLineCalcInput[];
  totalDiscountType?: DiscountType;
  totalDiscountValue?: number;
  taxRate?: number;
  deliveryFeeRial?: number;
  installationFeeRial?: number;
  freightCostRial?: number;
  otherCostRial?: number;
}): InvoiceTotalsResult {
  const {
    type,
    items,
    totalDiscountType = 'amount',
    totalDiscountValue = 0,
    taxRate = 0,
    deliveryFeeRial = 0,
    installationFeeRial = 0,
    freightCostRial = 0,
    otherCostRial = 0,
  } = params;

  const safeTaxRate = Math.max(0, Math.min(100, Number.isFinite(taxRate) ? taxRate : 0));
  const safeDelivery = Math.max(0, Math.round(deliveryFeeRial));
  const safeInstall = Math.max(0, Math.round(installationFeeRial));
  const safeFreight = Math.max(0, Math.round(freightCostRial));
  const safeOther = Math.max(0, Math.round(otherCostRial));

  const isPurchaseSide = type === 'purchase' || type === 'purchase_return';

  const baseLines = items.map((item) => {
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new AppError('تعداد هر ردیف باید بزرگ‌تر از صفر باشد.', 400);
    }
    const unitPrice = Math.max(0, Math.round(item.unitPriceRial));
    const grossRial = Math.round(item.quantity * unitPrice);
    const dType: DiscountType = item.discountType === 'percent' ? 'percent' : 'amount';
    const dVal = Number.isFinite(item.discountValue) ? Math.max(0, item.discountValue!) : 0;
    const discountRial = calculateDiscountAmount(grossRial, dType, dVal);
    return {
      qty: item.quantity,
      unitPrice,
      grossRial,
      discountType: dType,
      discountValue: dVal,
      discountRial,
      netBeforeTotalDiscountRial: grossRial - discountRial,
    };
  });

  const subtotalRial = baseLines.reduce((acc, l) => acc + l.grossRial, 0);
  const lineDiscountRial = baseLines.reduce((acc, l) => acc + l.discountRial, 0);
  const afterLineDiscount = Math.max(0, subtotalRial - lineDiscountRial);

  const totalDiscountRial = calculateDiscountAmount(
    afterLineDiscount,
    totalDiscountType,
    totalDiscountValue
  );
  const discountRial = lineDiscountRial + totalDiscountRial;
  const taxableBaseRial = Math.max(0, subtotalRial - discountRial);
  const taxRial = Math.round((taxableBaseRial * safeTaxRate) / 100);

  const netWeights = baseLines.map((l) => l.netBeforeTotalDiscountRial);
  const totalDiscAlloc = allocateProportionally(totalDiscountRial, netWeights);
  const afterAllDiscWeights = baseLines.map((l, i) =>
    Math.max(0, l.netBeforeTotalDiscountRial - totalDiscAlloc[i])
  );
  const taxAlloc = allocateProportionally(taxRial, afterAllDiscWeights);

  const extraCostsTotal = isPurchaseSide ? safeFreight + safeOther : 0;
  const extraAlloc = isPurchaseSide
    ? allocateProportionally(extraCostsTotal, afterAllDiscWeights)
    : new Array<number>(baseLines.length).fill(0);

  const lines: CalculatedLineResult[] = baseLines.map((l, i) => {
    const netAfterDiscountRial = afterAllDiscWeights[i];
    const lineTax = taxAlloc[i];
    const allocatedExtra = extraAlloc[i];
    const landedUnitCostRial = isPurchaseSide
      ? Math.max(0, Math.round((netAfterDiscountRial + allocatedExtra) / l.qty))
      : 0;
    const lineTotalRial = netAfterDiscountRial + lineTax + (isPurchaseSide ? allocatedExtra : 0);

    return {
      grossRial: l.grossRial,
      discountType: l.discountType,
      discountValue: l.discountValue,
      discountRial: l.discountRial,
      netBeforeTotalDiscountRial: l.netBeforeTotalDiscountRial,
      allocatedTotalDiscountRial: totalDiscAlloc[i],
      netAfterDiscountRial,
      taxRial: lineTax,
      allocatedExtraCostRial: allocatedExtra,
      landedUnitCostRial,
      lineTotalRial,
    };
  });

  const totalRial = isPurchaseSide
    ? taxableBaseRial + taxRial + safeFreight + safeOther
    : taxableBaseRial + taxRial + safeDelivery + safeInstall;

  return {
    subtotalRial,
    lineDiscountRial,
    totalDiscountType,
    totalDiscountValue: Number.isFinite(totalDiscountValue) ? Math.max(0, totalDiscountValue) : 0,
    totalDiscountRial,
    discountRial,
    taxableBaseRial,
    taxRate: safeTaxRate,
    taxRial,
    deliveryFeeRial: isPurchaseSide ? 0 : safeDelivery,
    installationFeeRial: isPurchaseSide ? 0 : safeInstall,
    freightCostRial: isPurchaseSide ? safeFreight : 0,
    otherCostRial: isPurchaseSide ? safeOther : 0,
    totalRial,
    lines,
  };
}

export function validateBalancedSettlements(
  totalRial: number,
  settlements: Array<{ method: SettlementMethod; amountRial: number }>
): { paidRial: number; onAccountRial: number; sumRial: number } {
  let paidRial = 0;
  let onAccountRial = 0;

  for (const s of settlements) {
    const amt = Math.round(s.amountRial);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new AppError('مبلغ هر ردیف تسویه باید بزرگ‌تر از صفر باشد.', 400);
    }
    if (s.method === 'on_account') {
      onAccountRial += amt;
    } else {
      paidRial += amt;
    }
  }

  const sumRial = paidRial + onAccountRial;
  if (Math.round(totalRial) !== sumRial) {
    throw new AppError(
      `مجموع تسویه (${sumRial.toLocaleString('en-US')}) با جمع کل فاکتور (${Math.round(totalRial).toLocaleString('en-US')}) برابر نیست.`,
      400,
      'SETTLEMENT_MISMATCH'
    );
  }

  return { paidRial, onAccountRial, sumRial };
}

export type InvoiceMovementKind = 'receipt' | 'issue' | 'consignment_out' | 'consignment_in' | null;

export function getInvoiceMovementType(
  type: InvoiceType,
  isReversal = false
): InvoiceMovementKind {
  switch (type) {
    case 'proforma':
      return null;
    case 'sale':
      return isReversal ? 'receipt' : 'issue';
    case 'sale_return':
      return isReversal ? 'issue' : 'receipt';
    case 'purchase':
      return isReversal ? 'issue' : 'receipt';
    case 'purchase_return':
      return isReversal ? 'receipt' : 'issue';
    case 'consignment':
      return isReversal ? 'consignment_in' : 'consignment_out';
  }
}

/**
 * Signed effect on party ledger balance (positive = party owes shop / بدهکار).
 */
export function getPartyBalanceDeltaForInvoice(
  type: InvoiceType,
  onAccountRial: number,
  isReversal = false
): number {
  const amt = Math.max(0, Math.round(onAccountRial));
  if (amt === 0) return 0;
  let delta = 0;
  switch (type) {
    case 'sale':
    case 'purchase_return':
      delta = amt;
      break;
    case 'purchase':
    case 'sale_return':
      delta = -amt;
      break;
    case 'proforma':
    case 'consignment':
      delta = 0;
      break;
  }
  return isReversal ? -delta : delta;
}
