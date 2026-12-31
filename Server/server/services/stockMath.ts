import { AppError } from '../utils/errors.ts';

export interface MovementMathEntry {
  quantity: number;
  movementType:
    | 'opening'
    | 'receipt'
    | 'issue'
    | 'transfer_out'
    | 'transfer_in'
    | 'adjustment'
    | 'waste'
    | 'consignment_out'
    | 'consignment_in';
  unitCostRial?: number | null;
}

/**
 * Compute signed quantity delta for a given movement type.
 * - opening, receipt, transfer_in, consignment_in: always positive
 * - issue, transfer_out, waste, consignment_out: always negative
 * - adjustment: preserves caller sign (can be + or -)
 */
export function signedMovementQuantity(
  movementType: MovementMathEntry['movementType'],
  rawQuantity: number
): number {
  const abs = Math.abs(rawQuantity);
  if (abs === 0) {
    throw new AppError('تعداد گردش انبار نمی‌تواند صفر باشد.', 400);
  }
  switch (movementType) {
    case 'opening':
    case 'receipt':
    case 'transfer_in':
    case 'consignment_in':
      return abs;
    case 'issue':
    case 'transfer_out':
    case 'waste':
    case 'consignment_out':
      return -abs;
    case 'adjustment':
      return rawQuantity;
  }
}

/**
 * Derive current stock quantity purely from ledger movement deltas.
 */
export function calculateStockFromMovements(entries: Array<{ quantity: number }>): number {
  let sum = 0;
  for (const e of entries) {
    sum += e.quantity;
  }
  return Math.round(sum * 1000) / 1000;
}

/**
 * Validate whether an outgoing stock delta would result in negative stock.
 */
export function assertStockAllowed(
  currentStock: number,
  delta: number,
  allowNegativeStock: boolean
): number {
  const next = Math.round((currentStock + delta) * 1000) / 1000;
  if (!allowNegativeStock && next < -0.0001) {
    throw new AppError(
      `موجودی انبار کافی نیست. موجودی فعلی: ${currentStock}، مقدار درخواستی: ${Math.abs(delta)}.`,
      400,
      'INSUFFICIENT_STOCK'
    );
  }
  return next;
}

/**
 * Calculate updated weighted-average cost (in integer Rial) when receiving stock.
 * - If existing stock <= 0, the new average cost becomes the incoming unit cost.
 * - Only incoming positive costed movements ('opening', 'receipt') update weighted-average cost.
 */
export function calculateWeightedAverageCost(params: {
  currentQty: number;
  currentAvgCostRial: number;
  incomingQty: number;
  incomingUnitCostRial: number;
}): { nextAvgCostRial: number; nextLastCostRial: number } {
  const { currentQty, currentAvgCostRial, incomingQty, incomingUnitCostRial } = params;
  const safeCost = Math.max(0, Math.round(incomingUnitCostRial));

  if (incomingQty <= 0) {
    return { nextAvgCostRial: Math.max(0, Math.round(currentAvgCostRial)), nextLastCostRial: safeCost };
  }

  if (currentQty <= 0) {
    return { nextAvgCostRial: safeCost, nextLastCostRial: safeCost };
  }

  const totalValue = currentQty * Math.max(0, currentAvgCostRial) + incomingQty * safeCost;
  const totalQty = currentQty + incomingQty;
  const nextAvg = Math.round(totalValue / totalQty);
  return { nextAvgCostRial: nextAvg, nextLastCostRial: safeCost };
}

/**
 * Replay an ordered history of movements to compute final stock, weighted-average cost, and last cost.
 */
export function replayLedgerCostAndStock(movements: MovementMathEntry[]): {
  stock: number;
  avgCostRial: number;
  lastCostRial: number;
} {
  let stock = 0;
  let avgCostRial = 0;
  let lastCostRial = 0;

  for (const m of movements) {
    const isIncomingCosted =
      (m.movementType === 'opening' || m.movementType === 'receipt') &&
      m.quantity > 0 &&
      typeof m.unitCostRial === 'number' &&
      m.unitCostRial >= 0;

    if (isIncomingCosted) {
      const updated = calculateWeightedAverageCost({
        currentQty: stock,
        currentAvgCostRial: avgCostRial,
        incomingQty: m.quantity,
        incomingUnitCostRial: m.unitCostRial!,
      });
      avgCostRial = updated.nextAvgCostRial;
      lastCostRial = updated.nextLastCostRial;
    }

    stock = Math.round((stock + m.quantity) * 1000) / 1000;
  }

  return { stock, avgCostRial, lastCostRial };
}
