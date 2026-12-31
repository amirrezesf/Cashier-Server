import type { DatabaseSync } from 'node:sqlite';
import { productSchema } from '../../shared/schemas.ts';
import { categoriesRepo } from '../repositories/categories.repo.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { isSqliteUniqueError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import type { AuthUser, Product } from '../../shared/types.ts';
import type { SyncChangeHistoryRecord, SyncRequestRecord } from '../../shared/sync.ts';

export class SyncConflictError extends Error {
  public readonly code: string;
  public readonly details?: unknown;
  constructor(message: string, code = 'CONFLICT', details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export class SyncPermanentError extends Error {
  public readonly code: string;
  constructor(message: string, code = 'PERMANENT_ERROR') {
    super(message);
    this.code = code;
  }
}

export class SyncTransientError extends Error {
  public readonly code: string;
  constructor(message: string, code = 'TRANSIENT_ERROR') {
    super(message);
    this.code = code;
  }
}

export interface SyncHandlerResult {
  entityType: string;
  entityId: string;
  recordVersion?: number | null;
  before?: unknown;
  after: unknown;
  result: unknown;
  undoable: boolean;
}

export interface SyncOperationHandler {
  operationType: string;
  entityType: string;
  /**
   * Executes the operation inside an active SQLite transaction.
   * Must NOT open a nested transaction.
   */
  execute(
    payload: Record<string, unknown>,
    request: SyncRequestRecord,
    actor: AuthUser | null,
    db: DatabaseSync
  ): SyncHandlerResult;
  /**
   * Optionally reverses a single previously synced change inside an active transaction.
   */
  undo?(
    entry: SyncChangeHistoryRecord,
    actor: AuthUser,
    db: DatabaseSync
  ): { message: string };
}

const handlerRegistry = new Map<string, SyncOperationHandler>();

export function registerSyncHandler(handler: SyncOperationHandler): void {
  handlerRegistry.set(handler.operationType, handler);
}

export function getSyncHandler(operationType: string): SyncOperationHandler | undefined {
  return handlerRegistry.get(operationType);
}

export function listSupportedSyncOperations(): string[] {
  return Array.from(handlerRegistry.keys()).sort();
}

function normalizeCreateProductPayload(raw: Record<string, unknown>): Record<string, unknown> {
  // Support convenient single `barcode` alias while keeping full `barcodes` array support
  const copy = { ...raw };
  if (typeof copy.barcode === 'string' && copy.barcode.trim()) {
    const existing = Array.isArray(copy.barcodes) ? copy.barcodes : [];
    const normalizedBarcode = copy.barcode.trim();
    const hasAlready = existing.some(
      (b) => b && typeof b === 'object' && String((b as { barcode?: unknown }).barcode || '').trim() === normalizedBarcode
    );
    if (!hasAlready) {
      copy.barcodes = [{ barcode: normalizedBarcode, isPrimary: existing.length === 0, label: '' }, ...existing];
    }
  }
  return copy;
}

const createProductHandler: SyncOperationHandler = {
  operationType: 'CREATE_PRODUCT',
  entityType: 'product',

  execute(payload, request, actor, db) {
    const normalized = normalizeCreateProductPayload(payload);
    const parsedResult = productSchema.safeParse(normalized);
    if (!parsedResult.success) {
      const issues = parsedResult.error.issues.map((i) => i.message).join(' | ');
      throw new SyncPermanentError(
        `اطلاعات کالا نامعتبر یا ناقص است: ${issues}`,
        'VALIDATION_ERROR'
      );
    }
    const input = parsedResult.data;

    // Normalize optional fields to match productsRepo.create signature
    const categoryId = input.categoryId ?? null;
    if (categoryId !== null && !categoriesRepo.findById(categoryId, db)) {
      throw new SyncPermanentError(
        `دسته‌بندی با شناسه ${categoryId} یافت نشد.`,
        'CATEGORY_NOT_FOUND'
      );
    }

    // Detect duplicate barcodes inside the same payload
    const seenBarcodes = new Set<string>();
    for (const b of input.barcodes) {
      const key = b.barcode.trim().toLowerCase();
      if (seenBarcodes.has(key)) {
        throw new SyncPermanentError(
          `بارکد «${b.barcode}» در همین درخواست بیش از یک‌بار تکرار شده است.`,
          'DUPLICATE_BARCODE_IN_PAYLOAD'
        );
      }
      seenBarcodes.add(key);
    }

    // Check conflicts against existing products (SKU & barcodes) before insert
    const existingBySku = productsRepo.findBySku(input.sku, true, db);
    if (existingBySku) {
      throw new SyncConflictError(
        `کالایی با کد داخلی (SKU) «${input.sku}» از قبل وجود دارد («${existingBySku.name}»).`,
        'DUPLICATE_SKU',
        {
          field: 'sku',
          value: input.sku,
          existingProductId: existingBySku.id,
          existingProductName: existingBySku.name,
          existingProductSku: existingBySku.sku,
        }
      );
    }

    for (const b of input.barcodes) {
      const existingByBarcode = productsRepo.findByBarcode(b.barcode.trim(), true, db);
      if (existingByBarcode) {
        throw new SyncConflictError(
          `بارکد «${b.barcode}» قبلاً برای کالای «${existingByBarcode.name}» ثبت شده است.`,
          'DUPLICATE_BARCODE',
          {
            field: 'barcode',
            value: b.barcode,
            existingProductId: existingByBarcode.id,
            existingProductName: existingByBarcode.name,
            existingProductSku: existingByBarcode.sku,
          }
        );
      }
    }

    let created: Product;
    try {
      created = productsRepo.create(
        {
          ...input,
          categoryId,
        },
        db
      );
    } catch (err) {
      if (isSqliteUniqueError(err)) {
        const msg = err instanceof Error ? err.message : '';
        const isBarcode = msg.includes('product_barcodes');
        throw new SyncConflictError(
          isBarcode
            ? 'یکی از بارکدهای ارسال‌شده قبلاً برای کالای دیگری ثبت شده است.'
            : 'کد داخلی (SKU) ارسال‌شده قبلاً در سامانه وجود دارد.',
          isBarcode ? 'DUPLICATE_BARCODE' : 'DUPLICATE_SKU',
          { rawError: msg }
        );
      }
      throw err;
    }

    logAudit(
      {
        actor,
        action: 'create',
        entityType: 'product',
        entityId: created.id,
        after: { ...created, syncRequestId: request.id, syncBatchId: request.batchId },
        ipAddress: `sync:${request.source}`,
      },
      db
    );

    return {
      entityType: 'product',
      entityId: String(created.id),
      recordVersion: request.recordVersion ?? 1,
      before: null,
      after: created,
      result: {
        productId: created.id,
        sku: created.sku,
        name: created.name,
        primaryBarcode: created.primaryBarcode ?? null,
      },
      undoable: true,
    };
  },

  undo(entry, actor, db) {
    const productId = Number(entry.entityId);
    if (!Number.isInteger(productId) || productId <= 0) {
      throw new SyncPermanentError('شناسه کالا برای بازگردانی معتبر نیست.', 'INVALID_ENTITY_ID');
    }
    const existing = productsRepo.findById(productId, true, db);
    if (!existing) {
      return { message: 'کالای موردنظر قبلاً حذف شده است.' };
    }

    // Refuse destructive undo if product already has stock movements, invoices, serials, or stock counts
    const refs: Array<[string, string]> = [
      ['stock_movements', 'گردش انبار'],
      ['invoice_items', 'فاکتور'],
      ['product_serials', 'شماره سریال'],
      ['stock_count_items', 'انبارگردانی'],
    ];
    for (const [table, label] of refs) {
      const countRow = db
        .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE product_id = ?`)
        .get(productId) as { c: number } | undefined;
      if (countRow && Number(countRow.c) > 0) {
        throw new SyncConflictError(
          `امکان حذف خودکار کالا به دلیل وجود سابقه در «${label}» نیست. می‌توانید کالا را غیرفعال کنید یا از بازیابی کامل دیتابیس استفاده نمایید.`,
          'UNDO_BLOCKED_BY_REFERENCES',
          { table, count: Number(countRow.c), productId }
        );
      }
    }

    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    logAudit(
      {
        actor,
        action: 'delete',
        entityType: 'product',
        entityId: productId,
        before: existing,
        after: { undoneSyncChangeId: entry.id, requestUuid: entry.requestUuid },
        ipAddress: 'sync:undo',
      },
      db
    );
    return { message: `کالای «${existing.name}» با موفقیت بازگردانی (حذف) شد.` };
  },
};

registerSyncHandler(createProductHandler);
