import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import { withTransaction } from '../db/index.ts';
import { eventSyncRepo } from '../repositories/eventSync.repo.ts';
import { getCredentialStore } from './credentialStore.ts';
import { applySyncEventToDb } from './eventSyncApply.ts';
import { CentralApiError, isLicenseApiConfigured, registrationClient } from './registrationClient.ts';
import type {
  EventSyncStatus,
  EventSyncType,
  SyncEventEnvelope,
} from '../../shared/eventSync.ts';
import type { MovementType } from '../../shared/types.ts';

let isSyncing = false;
let kickTimer: NodeJS.Timeout | null = null;

export const eventSyncService = {
  /**
   * Queues a local change into the SQLite outbox inside the caller's transaction
   * and schedules a debounced background push so changes sync near-live when online.
   */
  enqueueLocalEvent(
    db: DatabaseSync,
    params: {
      eventType: EventSyncType;
      entityKey: string;
      payload: Record<string, unknown>;
      occurredAt?: string;
    }
  ): void {
    try {
      eventSyncRepo.insertOutboxEvent(
        {
          eventId: crypto.randomUUID(),
          eventType: params.eventType,
          entityKey: params.entityKey,
          payload: params.payload,
          occurredAt: params.occurredAt || new Date().toISOString(),
        },
        db
      );
      this.scheduleKick();
    } catch (err) {
      // Never fail core local store operations if sync queueing encounters an error
      console.error('[EventSync Enqueue Error]', err);
    }
  },

  enqueueCategorySnapshot(db: DatabaseSync, categoryId: number): void {
    try {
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
      this.enqueueLocalEvent(db, {
        eventType: 'CATEGORY_UPSERT',
        entityKey: row.name,
        payload: {
          name: row.name,
          parentName: row.parent_name ?? null,
          sortOrder: row.sort_order ?? 0,
        },
      });
    } catch (err) {
      console.error('[EventSync Category Error]', err);
    }
  },

  enqueueWarehouseSnapshot(db: DatabaseSync, warehouseId: number): void {
    try {
      const row = db
        .prepare('SELECT code, name, type, address, is_active FROM warehouses WHERE id = ?')
        .get(warehouseId) as
        | { code: string; name: string; type: string; address: string; is_active: number }
        | undefined;
      if (!row) return;
      this.enqueueLocalEvent(db, {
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
    } catch (err) {
      console.error('[EventSync Warehouse Error]', err);
    }
  },

  enqueueProductSnapshot(db: DatabaseSync, productId: number): void {
    try {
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
      this.enqueueLocalEvent(db, {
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
    } catch (err) {
      console.error('[EventSync Product Error]', err);
    }
  },

  enqueueStockMovement(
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
    try {
      const prod = db
        .prepare('SELECT sku, name FROM products WHERE id = ?')
        .get(data.productId) as { sku: string; name: string } | undefined;
      const wh = db
        .prepare('SELECT code, name FROM warehouses WHERE id = ?')
        .get(data.warehouseId) as { code: string; name: string } | undefined;
      if (!prod || !wh) return;

      this.enqueueLocalEvent(db, {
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
    } catch (err) {
      console.error('[EventSync Movement Error]', err);
    }
  },

  /**
   * Queues an initial one-time snapshot of all existing categories, warehouses,
   * products, and stock movements so the central server receives local setup data
   * automatically without duplicating subsequent live events.
   */
  enqueueInitialSnapshot(db: DatabaseSync): number {
    if (eventSyncRepo.getState('initial_snapshot_enqueued', db) === '1') {
      return 0;
    }
    let count = 0;

    // Parents before children so parentName resolves cleanly on the server
    const categories = db
      .prepare('SELECT id FROM categories ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, id ASC')
      .all() as Array<{ id: number }>;
    for (const c of categories) {
      this.enqueueCategorySnapshot(db, c.id);
      count += 1;
    }

    const warehouses = db
      .prepare('SELECT id FROM warehouses ORDER BY id ASC')
      .all() as Array<{ id: number }>;
    for (const w of warehouses) {
      this.enqueueWarehouseSnapshot(db, w.id);
      count += 1;
    }

    const products = db
      .prepare('SELECT id FROM products ORDER BY id ASC')
      .all() as Array<{ id: number }>;
    for (const p of products) {
      this.enqueueProductSnapshot(db, p.id);
      count += 1;
    }

    const movements = db
      .prepare(
        `SELECT product_id, warehouse_id, movement_type, quantity, unit_cost_rial,
                reference_type, batch_id, note, movement_date, created_at
         FROM stock_movements
         ORDER BY id ASC`
      )
      .all() as Array<{
      product_id: number;
      warehouse_id: number;
      movement_type: MovementType;
      quantity: number;
      unit_cost_rial: number | null;
      reference_type: string | null;
      batch_id: string | null;
      note: string;
      movement_date: string;
      created_at: string;
    }>;
    for (const m of movements) {
      this.enqueueStockMovement(db, {
        productId: m.product_id,
        warehouseId: m.warehouse_id,
        movementType: m.movement_type,
        quantity: m.quantity,
        unitCostRial: m.unit_cost_rial,
        referenceType: m.reference_type,
        batchId: m.batch_id,
        note: m.note,
        movementDate: m.movement_date,
        createdAt: m.created_at,
      });
      count += 1;
    }

    eventSyncRepo.setState('initial_snapshot_enqueued', '1', db);
    return count;
  },

  scheduleKick(): void {
    if (!config.syncWorkerEnabled) return;
    if (kickTimer) return;
    kickTimer = setTimeout(() => {
      kickTimer = null;
      void this.syncNow();
    }, 600);
    kickTimer.unref();
  },

  getStatus(): EventSyncStatus {
    const counts = eventSyncRepo.getCounts();
    return {
      configured: isLicenseApiConfigured(),
      hasDeviceToken: Boolean(getCredentialStore().getDeviceToken()),
      isSyncing,
      pending: counts.pending,
      failed: counts.failed,
      synced: counts.synced,
      applied: counts.applied,
      pullCursor: Number(eventSyncRepo.getState('pull_cursor') || '0') || 0,
      lastPushAt: eventSyncRepo.getState('last_push_at'),
      lastPullAt: eventSyncRepo.getState('last_pull_at'),
      lastSyncOkAt: eventSyncRepo.getState('last_sync_ok_at'),
      lastError: eventSyncRepo.getState('last_error'),
    };
  },

  retryFailed(): number {
    const count = eventSyncRepo.retryAllFailedOrPending();
    this.scheduleKick();
    return count;
  },

  /**
   * Executes one full bidirectional sync cycle:
   * 1. PUSH due local outbox events to Server (/v1/sync/events/push)
   * 2. PULL new remote warehouse/catalog events from Server (/v1/sync/events/pull)
   */
  async syncNow(): Promise<{
    ok: boolean;
    pushed: number;
    pulled: number;
    applied: number;
    duplicates: number;
    failed: number;
    skippedReason?: string;
    error?: string;
  }> {
    if (isSyncing) {
      return {
        ok: true,
        pushed: 0,
        pulled: 0,
        applied: 0,
        duplicates: 0,
        failed: 0,
        skippedReason: 'busy',
      };
    }
    if (!isLicenseApiConfigured()) {
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        applied: 0,
        duplicates: 0,
        failed: 0,
        skippedReason: 'server_url_not_configured',
      };
    }
    const deviceToken = getCredentialStore().getDeviceToken();
    if (!deviceToken) {
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        applied: 0,
        duplicates: 0,
        failed: 0,
        skippedReason: 'device_token_missing',
      };
    }

    isSyncing = true;
    let pushed = 0;
    let pulled = 0;
    let applied = 0;
    let duplicates = 0;
    let failed = 0;
    let lastError: string | null = null;
    const now = new Date().toISOString();

    try {
      // 1. PUSH pending local outbox events in batches
      for (let round = 0; round < 5; round++) {
        const due = eventSyncRepo.listDueOutbox(50);
        if (due.length === 0) break;

        const envelopes: SyncEventEnvelope[] = due.map((row) => ({
          eventId: row.event_id,
          origin: 'local',
          eventType: row.event_type,
          entityKey: row.entity_key,
          payload: JSON.parse(row.payload_json) as Record<string, unknown>,
          occurredAt: row.occurred_at,
        }));

        try {
          const pushRes = await registrationClient.pushSyncEvents(deviceToken, envelopes);
          const dueMap = new Map(due.map((r) => [r.event_id, r]));
          for (const item of pushRes.results) {
            const orig = dueMap.get(item.eventId);
            if (!orig) continue;
            if (item.status === 'applied' || item.status === 'duplicate') {
              eventSyncRepo.markSynced(item.eventId);
              if (item.status === 'applied') pushed += 1;
              else duplicates += 1;
            } else {
              eventSyncRepo.markRetryOrFailed(
                item.eventId,
                orig.attempt_count,
                item.error || 'خطا در اعمال رویداد در سرور مرکزی.'
              );
              failed += 1;
            }
          }
          eventSyncRepo.setState('last_push_at', new Date().toISOString());
          if (due.length < 50) break;
        } catch (err) {
          const msg =
            err instanceof CentralApiError
              ? err.message
              : err instanceof Error
                ? err.message
                : 'ارتباط با سرور مرکزی برقرار نشد.';
          lastError = msg;
          for (const row of due) {
            eventSyncRepo.markRetryOrFailed(row.event_id, row.attempt_count, msg);
          }
          break;
        }
      }

      // 2. PULL remote events from Server (only if push didn't hit a hard network error)
      if (!lastError) {
        let cursor = Number(eventSyncRepo.getState('pull_cursor') || '0') || 0;
        for (let round = 0; round < 5; round++) {
          try {
            const pullRes = await registrationClient.pullSyncEvents(deviceToken, cursor, 100);
            pulled += pullRes.events.length;
            let stopCursor = false;

            for (const ev of pullRes.events) {
              if (eventSyncRepo.hasAppliedEvent(ev.eventId)) {
                duplicates += 1;
                cursor = Math.max(cursor, ev.seq);
                eventSyncRepo.setState('pull_cursor', String(cursor));
                continue;
              }
              try {
                withTransaction((db) => {
                  const res = applySyncEventToDb(db, ev);
                  eventSyncRepo.recordAppliedEvent(
                    {
                      eventId: ev.eventId,
                      origin: ev.origin,
                      eventType: ev.eventType,
                      entityKey: ev.entityKey,
                      resultNote: res.warning ?? null,
                    },
                    db
                  );
                });
                applied += 1;
                cursor = Math.max(cursor, ev.seq);
                eventSyncRepo.setState('pull_cursor', String(cursor));
              } catch (applyErr) {
                // Stop advancing cursor so this failed event retries on the next cycle
                lastError =
                  applyErr instanceof Error
                    ? applyErr.message
                    : 'خطا در اعمال رویداد دریافتی از سرور مرکزی.';
                failed += 1;
                stopCursor = true;
                break;
              }
            }

            eventSyncRepo.setState('last_pull_at', new Date().toISOString());
            if (stopCursor || !pullRes.hasMore) break;
          } catch (err) {
            lastError =
              err instanceof CentralApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : 'دریافت تغییرات از سرور مرکزی ناموفق بود.';
            break;
          }
        }
      }

      if (lastError) {
        eventSyncRepo.setState('last_error', lastError);
        return {
          ok: false,
          pushed,
          pulled,
          applied,
          duplicates,
          failed,
          error: lastError,
        };
      }

      eventSyncRepo.setState('last_error', '');
      eventSyncRepo.setState('last_sync_ok_at', now);
      return { ok: true, pushed, pulled, applied, duplicates, failed };
    } finally {
      isSyncing = false;
    }
  },

  startWorker(): NodeJS.Timeout | null {
    if (!config.syncWorkerEnabled) return null;
    const intervalMs = Math.max(3_000, Number(process.env.EVENT_SYNC_INTERVAL_MS) || 10_000);
    const startupTimer = setTimeout(() => {
      void this.syncNow();
    }, 2_500);
    startupTimer.unref();

    const timer = setInterval(() => {
      void this.syncNow();
    }, intervalMs);
    timer.unref();
    return timer;
  },
};
