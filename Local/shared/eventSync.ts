import { z } from 'zod';

export type EventSyncType =
  | 'CATEGORY_UPSERT'
  | 'WAREHOUSE_UPSERT'
  | 'PRODUCT_UPSERT'
  | 'STOCK_MOVEMENT_RECORDED';

export type EventSyncOrigin = 'local' | 'server';

export const EVENT_SYNC_TYPES: EventSyncType[] = [
  'CATEGORY_UPSERT',
  'WAREHOUSE_UPSERT',
  'PRODUCT_UPSERT',
  'STOCK_MOVEMENT_RECORDED',
];

export const categoryUpsertPayloadSchema = z.object({
  name: z.string().trim().min(1).max(160),
  parentName: z.string().trim().max(160).nullable().optional(),
  sortOrder: z.number().int().default(0),
});

export const warehouseUpsertPayloadSchema = z.object({
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(160),
  type: z.enum(['shop', 'storage', 'showroom']).default('storage'),
  address: z.string().max(400).default(''),
  isActive: z.boolean().default(true),
});

export const productUpsertPayloadSchema = z.object({
  sku: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(240),
  categoryName: z.string().trim().max(160).nullable().optional(),
  brand: z.string().max(120).default(''),
  model: z.string().max(120).default(''),
  color: z.string().max(80).default(''),
  unit: z.string().max(40).default('عدد'),
  secondaryUnit: z.string().max(40).default(''),
  secondaryUnitRatio: z.number().finite().min(0).default(0),
  retailPriceRial: z.number().finite().min(0).default(0),
  colleaguePriceRial: z.number().finite().min(0).default(0),
  installerPriceRial: z.number().finite().min(0).default(0),
  lastCostRial: z.number().finite().min(0).optional(),
  avgCostRial: z.number().finite().min(0).optional(),
  minStock: z.number().finite().min(0).default(0),
  maxStock: z.number().finite().min(0).default(0),
  warrantyMonths: z.number().int().min(0).default(0),
  tracksSerial: z.boolean().default(false),
  isActive: z.boolean().default(true),
  description: z.string().max(2000).default(''),
  primaryBarcode: z.string().trim().max(120).nullable().optional(),
});

export const stockMovementRecordedPayloadSchema = z.object({
  productSku: z.string().trim().min(1).max(100),
  productName: z.string().max(240).optional(),
  warehouseCode: z.string().trim().min(1).max(60),
  warehouseName: z.string().max(160).optional(),
  movementType: z.enum([
    'opening',
    'receipt',
    'issue',
    'transfer_out',
    'transfer_in',
    'adjustment',
    'waste',
    'consignment_out',
    'consignment_in',
  ]),
  quantity: z.number().finite().refine((n) => n !== 0, 'quantity cannot be zero'),
  unitCostRial: z.number().finite().min(0).nullable().optional(),
  referenceType: z.string().max(80).nullable().optional(),
  batchId: z.string().max(120).nullable().optional(),
  note: z.string().max(1000).default(''),
  movementDate: z.string().trim().min(8).max(32),
});

export const syncEventEnvelopeSchema = z.object({
  eventId: z.string().uuid(),
  origin: z.enum(['local', 'server']),
  eventType: z.enum([
    'CATEGORY_UPSERT',
    'WAREHOUSE_UPSERT',
    'PRODUCT_UPSERT',
    'STOCK_MOVEMENT_RECORDED',
  ]),
  entityKey: z.string().trim().min(1).max(200),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.string().trim().min(10).max(64),
});

export type SyncEventEnvelope = z.infer<typeof syncEventEnvelopeSchema>;
export type CategoryUpsertPayload = z.infer<typeof categoryUpsertPayloadSchema>;
export type WarehouseUpsertPayload = z.infer<typeof warehouseUpsertPayloadSchema>;
export type ProductUpsertPayload = z.infer<typeof productUpsertPayloadSchema>;
export type StockMovementRecordedPayload = z.infer<typeof stockMovementRecordedPayloadSchema>;

export const syncPushEventsRequestSchema = z.object({
  events: z.array(syncEventEnvelopeSchema).max(200),
});

export interface SyncPushEventResultItem {
  eventId: string;
  status: 'applied' | 'duplicate' | 'error';
  error?: string;
  warning?: string;
}

export interface SyncPushEventsResponse {
  ok: boolean;
  results: SyncPushEventResultItem[];
  serverSeq: number;
}

export interface SyncPullEventItem extends SyncEventEnvelope {
  seq: number;
}

export interface SyncPullEventsResponse {
  ok: boolean;
  events: SyncPullEventItem[];
  nextSeq: number;
  hasMore: boolean;
}

export interface EventSyncStatus {
  configured: boolean;
  hasDeviceToken: boolean;
  isSyncing: boolean;
  pending: number;
  failed: number;
  synced: number;
  applied: number;
  pullCursor: number;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastSyncOkAt: string | null;
  lastError: string | null;
}
