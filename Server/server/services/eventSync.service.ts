import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getCentralDb } from '../db/central.ts';
import { getActiveStoreSlug, runWithStoreDb, withTransaction } from '../db/index.ts';
import { applySyncEventToDb } from './eventSyncApply.ts';
import type {
  EventSyncType,
  SyncEventEnvelope,
  SyncPullEventItem,
  SyncPullEventsResponse,
  SyncPushEventResultItem,
  SyncPushEventsResponse,
} from '../../shared/eventSync.ts';
import type { MovementType } from '../../shared/types.ts';

function resolveStoreIdBySlug(slug: string): number | null {
  try {
    const central = getCentralDb();
    const row = central
      .prepare('SELECT id FROM stores WHERE LOWER(slug) = LOWER(?) LIMIT 1')
      .get(slug) as { id: number } | undefined;
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export const serverEventSyncService = {
  /**
   * Records an event created inside a store's online panel (Server/) into central.db
   * so the store's Local PC will automatically pull and apply it.
   * Silently skips when no store DB context is active (e.g., standalone unit tests).
   */
  recordFromActiveStore(params: {
    eventType: EventSyncType;
    entityKey: string;
    payload: Record<string, unknown>;
    occurredAt?: string;
  }): void {
    const slug = getActiveStoreSlug();
    if (!slug) return;
    const storeId = resolveStoreIdBySlug(slug);
    if (!storeId) return;

    const now = new Date().toISOString();
    const eventId = crypto.randomUUID();
    const central = getCentralDb();
    central
      .prepare(
        `INSERT INTO store_sync_events (
          store_id, event_id, origin, device_id, event_type, entity_key, payload_json, occurred_at, created_at
        ) VALUES (?, ?, 'server', NULL, ?, ?, ?, ?, ?)`
      )
      .run(
        storeId,
        eventId,
        params.eventType,
        params.entityKey,
        JSON.stringify(params.payload),
        params.occurredAt || now,
        now
      );
  },

  emitCategoryFromActiveStore(db: DatabaseSync, categoryId: number): void {
    if (!getActiveStoreSlug()) return;
    const row = db
      .prepare(
        `SELECT c.name, c.sort_order, p.name as parent_name
         FROM categories c
         LEFT JOIN categories p ON p.id = c.parent_id
         WHERE c.id = ?`
      )
      .get(categoryId) as
      | { name: string; sort_order: number; parent_name: string | null }
      | undefined;
    if (!row) return;
    this.recordFromActiveStore({
      eventType: 'CATEGORY_UPSERT',
      entityKey: row.name,
      payload: {
        name: row.name,
        parentName: row.parent_name ?? null,
        sortOrder: row.sort_order ?? 0,
      },
    });
  },

  emitWarehouseFromActiveStore(db: DatabaseSync, warehouseId: number): void {
    if (!getActiveStoreSlug()) return;
    const row = db
      .prepare('SELECT code, name, type, address, is_active FROM warehouses WHERE id = ?')
      .get(warehouseId) as
      | { code: string; name: string; type: string; address: string; is_active: number }
      | undefined;
    if (!row) return;
    this.recordFromActiveStore({
      eventType: 'WAREHOUSE_UPSERT',
      entityKey: row.code,
      payload: {
        code: row.code,
        name: row.name,
        type: row.type,
        address: row.address,
        isActive: Boolean(row.is_active),
      },
    });
  },

  emitProductFromActiveStore(db: DatabaseSync, productId: number): void {
    if (!getActiveStoreSlug()) return;
    const row = db
      .prepare(
        `SELECT p.*, c.name as category_name,
          (SELECT barcode FROM product_barcodes WHERE product_id = p.id ORDER BY is_primary DESC, id ASC LIMIT 1) as primary_barcode
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ?`
      )
      .get(productId) as
      | {
          sku: string;
          name: string;
          category_name: string | null;
          brand: string;
          model: string;
          color: string;
          unit: string;
          secondary_unit: string;
          secondary_unit_ratio: number;
          retail_price_rial: number;
          colleague_price_rial: number;
          installer_price_rial: number;
          last_cost_rial: number;
          avg_cost_rial: number;
          min_stock: number;
          max_stock: number;
          warranty_months: number;
          tracks_serial: number;
          is_active: number;
          description: string;
          updated_at: string;
          primary_barcode: string | null;
        }
      | undefined;
    if (!row) return;
    this.recordFromActiveStore({
      eventType: 'PRODUCT_UPSERT',
      entityKey: row.sku,
      occurredAt: row.updated_at || new Date().toISOString(),
      payload: {
        sku: row.sku,
        name: row.name,
        categoryName: row.category_name ?? null,
        brand: row.brand,
        model: row.model,
        color: row.color,
        unit: row.unit,
        secondaryUnit: row.secondary_unit,
        secondaryUnitRatio: row.secondary_unit_ratio,
        retailPriceRial: row.retail_price_rial,
        colleaguePriceRial: row.colleague_price_rial,
        installerPriceRial: row.installer_price_rial,
        lastCostRial: row.last_cost_rial,
        avgCostRial: row.avg_cost_rial,
        minStock: row.min_stock,
        maxStock: row.max_stock,
        warrantyMonths: row.warranty_months,
        tracksSerial: Boolean(row.tracks_serial),
        isActive: Boolean(row.is_active),
        description: row.description,
        primaryBarcode: row.primary_barcode ?? null,
      },
    });
  },

  emitStockMovementFromActiveStore(
    db: DatabaseSync,
    data: {
      productId: number;
      warehouseId: number;
      movementType: MovementType;
      quantity: number;
      unitCostRial?: number | null;
      referenceType?: string | null;
      batchId?: string | null;
      note?: string;
      movementDate: string;
      createdAt?: string;
    }
  ): void {
    if (!getActiveStoreSlug()) return;
    const prod = db
      .prepare('SELECT sku, name FROM products WHERE id = ?')
      .get(data.productId) as { sku: string; name: string } | undefined;
    const wh = db
      .prepare('SELECT code, name FROM warehouses WHERE id = ?')
      .get(data.warehouseId) as { code: string; name: string } | undefined;
    if (!prod || !wh) return;

    this.recordFromActiveStore({
      eventType: 'STOCK_MOVEMENT_RECORDED',
      entityKey: `${prod.sku}@${wh.code}`,
      occurredAt: data.createdAt || new Date().toISOString(),
      payload: {
        productSku: prod.sku,
        productName: prod.name,
        warehouseCode: wh.code,
        warehouseName: wh.name,
        movementType: data.movementType,
        quantity: data.quantity,
        unitCostRial: data.unitCostRial ?? null,
        referenceType: data.referenceType ?? null,
        batchId: data.batchId ?? null,
        note: data.note ?? '',
        movementDate: data.movementDate,
      },
    });
  },

  /**
   * Accepts a batch of events pushed from a store's Local PC (authenticated by Bearer device_token).
   * Applies each event idempotently to the store's isolated SQLite DB and logs it in central.db.
   */
  pushEventsFromDevice(params: {
    storeId: number;
    storeSlug: string;
    storeDbPath: string;
    deviceId: string;
    events: SyncEventEnvelope[];
  }): SyncPushEventsResponse {
    const central = getCentralDb();
    const results: SyncPushEventResultItem[] = [];
    const now = new Date().toISOString();

    runWithStoreDb(params.storeSlug, params.storeDbPath, () => {
      for (const event of params.events) {
        const dup = central
          .prepare('SELECT seq FROM store_sync_events WHERE store_id = ? AND event_id = ? LIMIT 1')
          .get(params.storeId, event.eventId) as { seq: number } | undefined;
        if (dup) {
          results.push({ eventId: event.eventId, status: 'duplicate' });
          continue;
        }

        try {
          const applied = withTransaction((db) => applySyncEventToDb(db, event));
          central
            .prepare(
              `INSERT INTO store_sync_events (
                store_id, event_id, origin, device_id, event_type, entity_key, payload_json, occurred_at, created_at
              ) VALUES (?, ?, 'local', ?, ?, ?, ?, ?, ?)`
            )
            .run(
              params.storeId,
              event.eventId,
              params.deviceId,
              event.eventType,
              event.entityKey,
              JSON.stringify(event.payload),
              event.occurredAt,
              now
            );
          results.push({
            eventId: event.eventId,
            status: 'applied',
            ...(applied.warning ? { warning: applied.warning } : {}),
          });
        } catch (err) {
          results.push({
            eventId: event.eventId,
            status: 'error',
            error: err instanceof Error ? err.message : 'اعمال رویداد همگام‌سازی ناموفق بود.',
          });
        }
      }
    });

    central
      .prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, params.storeId);

    const maxRow = central
      .prepare('SELECT COALESCE(MAX(seq), 0) as maxSeq FROM store_sync_events WHERE store_id = ?')
      .get(params.storeId) as { maxSeq: number };

    return { ok: true, results, serverSeq: maxRow?.maxSeq ?? 0 };
  },

  /**
   * Returns events created on Server/ (or another device in the same store) since `sinceSeq`.
   */
  pullEventsForDevice(params: {
    storeId: number;
    deviceId: string;
    sinceSeq: number;
    limit?: number;
  }): SyncPullEventsResponse {
    const central = getCentralDb();
    const limit = Math.min(200, Math.max(1, params.limit ?? 100));
    const safeSince = Math.max(0, Math.floor(params.sinceSeq));

    // Fetch limit+1 to detect hasMore accurately.
    // Exclude events pushed by this exact calling device so it never echoes its own writes back.
    const rows = central
      .prepare(
        `SELECT seq, event_id, origin, event_type, entity_key, payload_json, occurred_at
         FROM store_sync_events
         WHERE store_id = ?
           AND seq > ?
           AND (device_id IS NULL OR device_id != ?)
         ORDER BY seq ASC
         LIMIT ?`
      )
      .all(params.storeId, safeSince, params.deviceId, limit + 1) as Array<{
      seq: number;
      event_id: string;
      origin: 'local' | 'server';
      event_type: EventSyncType;
      entity_key: string;
      payload_json: string;
      occurred_at: string;
    }>;

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    const events: SyncPullEventItem[] = slice.map((r) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(r.payload_json) as Record<string, unknown>;
      } catch {
        payload = {};
      }
      return {
        seq: r.seq,
        eventId: r.event_id,
        origin: r.origin,
        eventType: r.event_type,
        entityKey: r.entity_key,
        payload,
        occurredAt: r.occurred_at,
      };
    });

    const nextSeq = events.length > 0 ? events[events.length - 1].seq : safeSince;

    const now = new Date().toISOString();
    central
      .prepare('UPDATE stores SET last_sync_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, params.storeId);

    return { ok: true, events, nextSeq, hasMore };
  },
};
