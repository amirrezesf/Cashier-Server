# System Architecture & Complete Flow Guide (`Guide.md`)

This guide explains **every major flow** in this workspace—how the local store app (`Local/`) and the central multi-store server (`Server/`) boot, authenticate, license, back up, and sync data in real time without external brokers like Redis or Celery.

---

## 1. High-Level Architecture

The repository runs **two independent Node.js + Express + React (Vite) + SQLite applications** coordinated by the root launcher (`server.ts`):

| App | Folder | Default Port | Role | Database |
| :--- | :--- | :--- | :--- | :--- |
| **Local Store App** | `Local/` | `3000` (`PORT`) | Runs on the shop PC. Offline-first POS, invoicing, treasury, checks, installments, accounting, warehouses, products, local backups, and background sync workers. | Single SQLite file (`Local/data/shop.db`, WAL mode) |
| **Central Server** | `Server/` | `3001` (`CENTRAL_PORT`) | Runs online for store owners & remote warehouses. Hosts the owner admin panel, v1 licensing/registration API, backup storage, per-store online panels (`/login/<slug>`), and the central event sync log. | `central.db` registry + one isolated SQLite `.db` file per store |

When started from the root `server.ts`:
- `Server/` is launched on `CENTRAL_PORT` (`3001`).
- `Local/` is launched on `PORT` (`3000`) and automatically defaults to:
  - `SERVER_URL=http://127.0.0.1:3001` (unless `SERVER_URL` or `LICENSE_API_BASE_URL` is already set)
  - `LICENSE_PUBLIC_KEY_PATH=<root>/Server/data/.keys/license-ed25519.pub` (unless `LICENSE_PUBLIC_KEY_PATH` or `LICENSE_PUBLIC_KEY` is already set)

### Why there is no Redis or Celery
Both background jobs (backup uploads and two-way live event sync) use a **SQLite outbox table + lightweight in-process Node.js timers (`setTimeout` / `setInterval`)**:
- Every queued job is persisted atomically in SQLite before any network call is attempted.
- Crashes or restarts recover cleanly on boot.
- Shop PCs never need to install or maintain Redis, RabbitMQ, or Python workers.

---

## 2. Environment Variables & Key Configuration

### `Local/.env.example`
| Variable | Purpose |
| :--- | :--- |
| `SERVER_URL` | Base URL of the central server (e.g. `https://api.example.com` or `http://127.0.0.1:3001` in local dev). Fallback alias: `LICENSE_API_BASE_URL`. |
| `LICENSE_PUBLIC_KEY_PATH` | File path to the central server's Ed25519 public key `.pem`/`.pub` file. Preferred over pasting inline PEM strings. |
| `LICENSE_PUBLIC_KEY` | Optional inline PEM fallback if `LICENSE_PUBLIC_KEY_PATH` is not set (supports `\n` escapes). |
| `DEVICE_CREDENTIAL_KEY` | Key used to encrypt locally stored registration credentials on disk (`Local/data/.credentials`). |
| `LICENSE_OFFLINE_GRACE_DAYS` | Number of days `Local/` may continue operating offline using a valid signed entitlement (default: `7`). |
| `REQUIRE_LICENSE_ACTIVATION` | When `true`, requires license activation during initial setup. |
| `BACKUP_UPLOAD_INTERVAL_MS` | Optional polling interval for background backup uploads (default: `30000` ms, min `5000` ms). |
| `EVENT_SYNC_INTERVAL_MS` | Optional polling interval for two-way live event sync (default: `10000` ms, min `3000` ms). |
| `SYNC_WORKER_DISABLED` | When `true`, disables automatic background polling workers (used by deterministic tests). |

### `Server/.env.example`
| Variable | Purpose |
| :--- | :--- |
| `PORT` | Central server port (default `3001`). |
| `OWNER_USERNAME` / `OWNER_PASSWORD` | Bootstrap credentials for the central owner admin account. |
| `SESSION_SECRET` | Secret for central owner session signing. |
| `LICENSE_PRIVATE_KEY` | Ed25519 private key used by `Server/` to sign license entitlements. If omitted, `Server/` generates/uses `Server/data/.keys/license-ed25519.{key,pub}`. |
| `DEFAULT_MAX_DEVICES` | Default device limit per store license. |

### Transport Security Rule
`Local/server/services/registrationClient.ts` enforces **HTTPS** for all calls to `SERVER_URL`. Plain `http://` is permitted **only** for loopback addresses (`127.0.0.1`, `localhost`, `::1`) when `NODE_ENV !== 'production'`. Metadata IPs (`169.254.169.254`, `metadata.google.internal`) are always blocked.

---

## 3. Licensing, Device Registration & Online Panel Link Flow

This flow binds a local shop installation to a store in `Server/` and issues a revocable `device_token` used by both backup uploads and live two-way event sync.

### Step-by-Step Onboarding
1. **Activate License (`Local POST /api/registration/activate` → `Server POST /v1/licenses/activate`)**
   - `Local/` sends `license_key`, `machine_id`, `app_version`, `platform`, `node_version`, and `device_name`.
   - `Server/` validates the license key and returns:
     - `store_id` (immutable UUID v4)
     - `store_slug` & `panel_path` (`/login/<slug>`)
     - single-use `enrollment_token`
     - Ed25519-signed entitlement payload + signature
   - `Local/` verifies the Ed25519 signature against `LICENSE_PUBLIC_KEY_PATH` (or `LICENSE_PUBLIC_KEY`).
   - `Local/` saves `store_slug` (migration `008_store_slug.ts`) so **Settings → License** displays a clickable/copyable **online panel link**: `<SERVER_URL>/login/<store_slug>`.

2. **Enroll Device (`Local POST /api/registration/enroll` → `Server POST /v1/devices/enroll`)**
   - Uses `store_id`, `machine_id`, `device_name`, and `enrollment_token`.
   - `Server/` checks `max_devices` and registers the device idempotently (retrying with the same `enrollment_token` returns the same `device_id`).

3. **Setup Remote Admin Account (`Local POST /api/registration/remote-account` → `Server POST /v1/accounts/remote-admin`)**
   - Mode is either `create` (new store admin username/password) or `associate` (verify existing store admin credentials).
   - Wrong passwords or duplicate usernames fail cleanly **without** consuming `enrollment_token`.
   - On success, `Server/` consumes `enrollment_token` and issues a revocable `device_token` (stored **hashed** on `Server/`, encrypted locally on `Local/`).
   - Registration status becomes `REGISTERED`.

### Ongoing Lifecycle Operations
- **Status check:** `GET /v1/devices/status` (Bearer `device_token`) returns authorization and license status.
- **Online validation:** `Local POST /api/registration/validate` → `Server POST /v1/licenses/validate`. If a store is suspended on `Server/`, `offlinePolicyAllowed` immediately becomes `false`.
- **Token rotation:** `Local POST /api/registration/rotate-token` → `Server POST /v1/devices/token/rotate`.
- **Device replacement / reinstall:** `Local POST /api/registration/reactivate` → `Server POST /v1/devices/reactivate`. Enforces `store_id` immutability (rejects another store's license key with `409 STORE_ID_MISMATCH`) and deactivates the old `device_id` cleanly when `replace_device_id` is passed.
- **Clean deactivation:** `Local POST /api/registration/deactivate` → `Server POST /v1/devices/deactivate`. Revokes the token on `Server/` while keeping `store_id` locally.

---

## 4. Backup Flow (Disaster Recovery Only)

> **Critical design rule:** Backups are **decoupled** from live sync. Automated backup uploads always send `restore: false` so uploading a backup snapshot **never overwrites** live online warehouse changes on `Server/`.

### How Local Backups Are Created
- **Daily automatic backup:** `backupService.ensureDailyBackupSchedule()` runs on boot and every 6 hours, creating `shop-daily-YYYY-MM-DD.db` via SQLite's online `backup()` API and pruning to the last **14** daily files.
- **Manual backup:** Admin clicks **ایجاد پشتیبان دستی** (`POST /api/backups`), creating `shop-manual-<timestamp>.db`.
- **Download current DB:** `GET /api/backups/download/current` creates a snapshot with `{ queueUpload: false }` so simply downloading the database doesn't enqueue duplicate central uploads.
- **Safety backups:** `pre-restore` and `restore-point` backups are kept locally and are not auto-uploaded.

### Durable Upload Queue (`backup_uploads` table — migration `009_backup_uploads`)
1. When a `manual` or `daily` backup is created (or today's daily backup already exists without a queue entry on startup), `backupUploadService.enqueueBackup(filename, kind)` inserts/checks a `PENDING` row in `backup_uploads` and calls `kickWorker()` asynchronously via `setImmediate`.
2. **Local backup creation never blocks or fails** because of network issues.
3. The background worker (`backupUploadService.startWorker()`):
   - Resets any rows stuck in `UPLOADING` (from an abrupt crash) back to `PENDING` on boot.
   - Polls every `BACKUP_UPLOAD_INTERVAL_MS` (default `30s`) and processes up to 5 due files per tick.
   - Skips quietly (leaving rows `PENDING`) if `SERVER_URL` is unconfigured or `device_token` is missing.
   - Posts `multipart/form-data` (`file`, `restore: 'false'`, `note`) to `POST /v1/sync/backup` with `Authorization: Bearer <device_token>` (60s timeout).
4. **Failure & Retry Policy:**
   - **Network unreachable / timeout / HTTP 5xx / HTTP 429:** keeps status `PENDING`, records `last_error`, increments `attempt_count`, and schedules `next_attempt_at` with exponential backoff: **`10s → 30s → 2m → 5m → 15m → 30m → 60m`** (up to `max_attempts = 8`, then `FAILED`). Also breaks out of the current tick so offline shops don't stall.
   - **Permanent 4xx errors (e.g. 400/401/403/404):** marks `FAILED` immediately until credentials/issue are fixed or manually retried.
5. **Central Server Receiver (`Server POST /v1/sync/backup` & `/api/sync/backup`):**
   - Accepts either `Authorization: Bearer <device_token>` or `x-store-slug` + `x-store-api-key`.
   - Defaults `restore` to `'false'` when omitted (`restore: 'true'` only restores if explicitly requested).
   - Stores the `.db` file in `store_backups` and returns `201 { ok: true, backup: { id, ... }, restored }`.
6. **UI (`تنظیمات ← پشتیبان‌گیری`):**
   - Shows a summary bar with counts (`آپلود شده`, `در صف`, `ناموفق`) and warnings if `SERVER_URL` or device registration is missing.
   - Shows per-row status badge (`ارسال شده`, `در حال ارسال`, `در صف ارسال`, `خطا در ارسال` with error text).
   - Provides **ارسال موارد معلق** (`POST /api/backups/upload-pending`) and per-row **ارسال / تلاش مجدد** (`POST /api/backups/:filename/upload`).

---

## 5. Automatic Two-Way Live Event Sync Flow (`Local/` ↔ `Server/`)

This flow keeps **multi-location warehouses, stock levels, categories, and products/prices** converged in real time across the shop PC (`Local/`) and the online store panel (`Server/`)—even when the shop loses internet.

### Key Design Principles
1. **Business keys instead of auto-increment IDs:** `Local/` and `Server/` can assign different integer `id` values. Sync matches records globally by:
   - `categories` → `LOWER(name)`
   - `warehouses` → `LOWER(code)`
   - `products` → `LOWER(sku)`
   - `stock_movements` → append-only event identified by unique UUID `eventId`
2. **Append-only stock ledger (conflict-free by math):**
   - `stock_movements` is enforced immutable by SQLite triggers (`trg_stock_movements_no_update`, `trg_stock_movements_no_delete`).
   - Instead of syncing *"stock is now X"*, both sides sync signed **deltas** (`+10`, `-2`, `-4`, `+4`) with unique UUIDs.
   - During sync replay, negative-stock checks are **intentionally bypassed** so simultaneous offline sales and online warehouse reductions are both preserved (no lost sales or dropped receipts). If stock dips below `0` after replay, a warning is recorded in `result_note`.
3. **Last-write-wins for master data:**
   - `PRODUCT_UPSERT` compares `event.occurredAt` against the stored `updated_at` and skips stale updates so an older offline edit cannot overwrite a newer online price change.
   - Cost fields (`last_cost_rial`, `avg_cost_rial`) are only overwritten when explicitly provided (`>= 0`).
   - `primaryBarcode` is inserted only if it does not already belong to another product.
4. **Loop / echo prevention:**
   - Local changes emit into `event_sync_outbox` inside the caller's SQLite transaction.
   - Online changes on `Server/` emit directly into `central.db`'s `store_sync_events` (using `getActiveStoreSlug()` from `AsyncLocalStorage`).
   - Remote replay calls `applySyncEventToDb(db, event)` directly (bypassing service/repo emitters), so replayed events **never echo back**.
   - On `GET /v1/sync/events/pull`, `Server/` filters `WHERE store_id = ? AND seq > ? AND (device_id IS NULL OR device_id != ?)` so a device never re-pulls its own pushed events—while **multiple POS devices** in the same store automatically receive each other's updates.
5. **Idempotency everywhere:**
   - `Server/` enforces `UNIQUE (store_id, event_id)` on `store_sync_events`; duplicate retries return `status: 'duplicate'`.
   - `Local/` records every applied remote `event_id` in `event_sync_applied`; duplicates are skipped and the pull cursor advances cleanly.

### Synced Event Types
| Event Type | Triggered By (both `Local/` & `Server/`) | Conflict Strategy |
| :--- | :--- | :--- |
| `CATEGORY_UPSERT` | `categoriesService.create` / `update` | Upsert by `LOWER(name)` |
| `WAREHOUSE_UPSERT` | `warehousesService.create` / `update` | Upsert by `LOWER(code)` |
| `PRODUCT_UPSERT` | `productsService.create` / `update` / `setActive`, `bulkPriceService.apply` / `undoLast` | Upsert by `LOWER(sku)`, skip if `occurredAt < updated_at` |
| `STOCK_MOVEMENT_RECORDED` | **Single choke point:** `inventoryRepo.insertMovement()` — automatically captures manual receipts, issues, transfers (`transfer_out` + `transfer_in`), adjustments, waste, consignment, POS sales, POS returns, purchase receipts, stock count variances, and Excel imports | Append-only delta, deduplicated by UUID `eventId` |

### Concrete Concurrent Multi-Warehouse Example
Starting state: `SKU-SYNC-001` has **`10`** in `SHOP-01` and **`5`** in `WH-REMOTE` (total **`15`**).
1. **Shop PC (offline):** Cashier sells **`2`** from `SHOP-01` → emits `eventId=uuid-1 (-2 SHOP-01)` into `event_sync_outbox`. Shop sees `SHOP-01 = 8`.
2. **Online panel (same time):** Remote warehouse staff:
   - Receives **`+10`** into `WH-REMOTE` → emits `uuid-2 (+10 WH-REMOTE)`
   - Transfers **`4`** from `WH-REMOTE` → `SHOP-01` → emits `uuid-3a (-4 WH-REMOTE)` and `uuid-3b (+4 SHOP-01)`
   - Changes retail price to `12,500,000` → emits `uuid-4 (PRODUCT_UPSERT)`
3. **Shop PC reconnects:** `eventSyncService.syncNow()` runs automatically:
   - **Push:** Sends `uuid-1` to `POST /v1/sync/events/push`.
   - **Pull:** Fetches `uuid-2`, `uuid-3a`, `uuid-3b`, `uuid-4` from `GET /v1/sync/events/pull?sinceSeq=<cursor>`.
4. **Result on BOTH `Local/` and `Server/`:**
   - `SHOP-01`: `10 - 2 + 4 =` **`12`**
   - `WH-REMOTE`: `5 + 10 - 4 =` **`11`**
   - **Total:** **`23`**
   - Retail price on `Local/` is now `12,500,000`.
   - Running `syncNow()` again pushes `0` and applies `0` (stock remains `23`).

### Timing, Retries & Cursor Safety
- **Immediate push kick:** Every local write calls `scheduleKick()` (debounced `600ms` so SQLite commits first and bursts collapse into one batch).
- **Periodic background sync:** Starts `2.5s` after boot and runs every `EVENT_SYNC_INTERVAL_MS` (default **`10s`**).
- **Push batching:** Up to 50 events per request, up to 5 rounds per cycle (server max 200/request).
- **Push retry backoff:** `5s → 15s → 60s → 180s → 600s → 1800s` (up to `12` attempts before `FAILED`).
- **Pull cursor safety:** If a pulled event fails to apply (e.g., missing product/warehouse because it hasn't arrived yet), the pull cursor **stops advancing** at that event so it retries cleanly on the next cycle instead of skipping it.
- **Manual UI controls (`تنظیمات ← همگام‌سازی` / Sync Page):**
  - The **`همگام‌سازی زنده دوطرفه (انبار و کالا)`** card displays `در صف ارسال`, `ارسال‌شده به سرور`, `دریافت‌شده از سرور`, `خطا در ارسال`, last successful sync time, and any last error.
  - Refreshes automatically every `10s`.
  - **همگام‌سازی الان** (`POST /api/sync/events/sync-now`) runs an immediate push + pull.
  - **تلاش مجدد خطاها** (`POST /api/sync/events/retry-failed`) resets failed outbox rows to `PENDING` and syncs immediately.

### What Is Synced vs. What Is NOT Yet in Event Sync
- **Two-way live event synced:** Categories, warehouses, products (metadata, active state, prices, bulk price apply/undo, primary barcode), and all stock movements (including sales/returns/purchases/transfers/adjustments/counts/waste/consignment/Excel imports).
- **Protected by full backups (not event-synced yet):** Invoices (headers/line items/numbering), parties/customers, treasury/cash-banks, checks, installments, accounting vouchers, serial number records, product images, users, and settings.
- **Note on physical stock counts:** Stock count variances applied via `stockCountsService` emit the **delta** through `inventoryRepo.insertMovement()`, so concurrent sales are never overwritten by an absolute count.

---

## 6. Legacy Inbound Sync Queue in `Local/` (`sync.service.ts`)

Separate from the live two-way event sync above, `Local/` also contains an admin-only inbound sync queue (`sync_requests`, `sync_batches`, `sync_processed_ids`, `sync_restore_points`, `sync_logs`) exposed under `/api/sync/*`:
- Currently supports the `CREATE_PRODUCT` operation handler (`Local/server/services/syncHandlers.ts`).
- Provides batch tracking, UUID deduplication, stale-processing recovery, restore points with SQLite integrity checks, change-history undo, and detailed logs.
- It does **not** make outbound HTTP calls to `Server/`; all live `Local/` ↔ `Server/` communication runs through `eventSync.service.ts` and `backupUpload.service.ts`.

---

## 7. Security, Isolation & UI Conventions

- **Store DB isolation:** On `Server/`, every store portal request executes inside `runWithStoreDb()` (`AsyncLocalStorage`), isolating SQLite connections and sync events strictly by `store_id` / `slug`.
- **No secrets in browser:** `device_token`, `enrollment_token`, and API keys are never returned to frontend clients.
- **CSRF protection:** Mutating `/api/*` requests require CSRF checks; machine-to-machine `/v1/*` and `/api/sync/backup` routes use Bearer `device_token` (or API key) authentication outside browser CSRF cookies.
- **Price formatting:** All price/amount inputs across `Local/` use `PriceInput` with live thousands delimiters (`formatPriceInput`).
- **Central server restricted modules:** On `Server/`, the store portal allows catalog, inventory/warehouses, treasury/checks/installments/reminders, and reports/accounting/audit. Party writes (`POST/PUT/DELETE /api/parties`), `/api/auth/setup`, and unscoped `/api/auth/login` are disabled on `Server/`.

---

## 8. API Endpoints Reference

### Central Server (`Server/` — port `3001`)
| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/licenses/activate` | License key | Validate license, return `store_id`, `store_slug`, `panel_path`, `enrollment_token`, signed entitlement |
| `POST` | `/v1/devices/enroll` | `enrollment_token` | Enroll device (idempotent, enforces `max_devices`) |
| `POST` | `/v1/accounts/remote-admin` | `enrollment_token` | Create/associate remote store admin and issue `device_token` |
| `GET` | `/v1/devices/status` | Bearer `device_token` | Check device authorization & license status |
| `POST` | `/v1/licenses/validate` | Bearer `device_token` | Online license & machine-binding validation |
| `POST` | `/v1/devices/token/rotate` | Bearer `device_token` | Rotate revocable `device_token` |
| `POST` | `/v1/devices/reactivate` | License key | Reactivate or replace a device (`expected_store_id` check) |
| `POST` | `/v1/devices/deactivate` | Bearer `device_token` | Revoke device token |
| `POST` | `/v1/sync/backup` | Bearer `device_token` or API key | Upload `.db` backup (`restore` defaults to `'false'`) |
| `POST` | `/api/sync/backup` | Bearer `device_token` or API key | Alias for backup upload |
| `POST` | `/v1/sync/events/push` | Bearer `device_token` | Push batch of up to 200 local sync events |
| `GET` | `/v1/sync/events/pull` | Bearer `device_token` | Pull events since `sinceSeq` (excludes caller's own `device_id`) |

### Local Store App (`Local/` — port `3000`)
| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/registration/status` | Setup or Admin | Registration & panel link status |
| `POST` | `/api/registration/activate` | Setup or Admin | Activate license via `Server/` |
| `POST` | `/api/registration/enroll` | Setup or Admin | Enroll device via `Server/` |
| `POST` | `/api/registration/remote-account` | Setup or Admin | Create/associate remote admin & finish setup |
| `POST` | `/api/registration/reactivate` | Setup or Admin | Reactivate/replace device |
| `GET` | `/api/registration/info` | Admin | Public registration info (no secrets) |
| `POST` | `/api/registration/validate` | Admin | Validate license online |
| `POST` | `/api/registration/rotate-token` | Admin | Rotate `device_token` |
| `POST` | `/api/registration/deactivate` | Admin | Deactivate device |
| `GET` | `/api/backups` | Admin | List backups + `uploadSummary`, `cloudConfigured`, `hasDeviceToken` |
| `POST` | `/api/backups` | Admin | Create manual backup (auto-queued for upload) |
| `GET` | `/api/backups/download/current` | Admin | Download snapshot without queuing upload |
| `GET` | `/api/backups/download/:filename` | Admin | Download specific backup file |
| `POST` | `/api/backups/restore` | Admin | Restore from uploaded `.db` (takes `pre-restore` safety backup) |
| `POST` | `/api/backups/restore/:filename` | Admin | Restore from local backup file |
| `POST` | `/api/backups/upload-pending` | Admin | Retry all pending/failed backup uploads |
| `POST` | `/api/backups/:filename/upload` | Admin | Force-queue a specific backup file for upload |
| `GET` | `/api/sync/events/status` | Admin | Live two-way event sync counts & cursor status |
| `POST` | `/api/sync/events/sync-now` | Admin | Trigger immediate push + pull cycle |
| `POST` | `/api/sync/events/retry-failed` | Admin | Reset failed outbox events and sync now |
| `GET/POST` | `/api/sync/*` | Admin | Legacy inbound sync queue (`requests`, `batches`, `history`, `restore-points`, `logs`, `status`, `process`) |

---

## 9. Key Database Tables

### `Local/` (`shop.db`)
- **Migration `008_store_slug`:** Stores `store_slug` in registration state for rendering `<SERVER_URL>/login/<slug>`.
- **Migration `009_backup_uploads`:** `backup_uploads` (`id`, `filename UNIQUE`, `kind`, `status`, `attempt_count`, `max_attempts`, `next_attempt_at`, `uploaded_at`, `remote_backup_id`, `last_error`, `created_at`, `updated_at`) + index `idx_backup_uploads_due`.
- **Migration `010_event_sync`:**
  - `event_sync_outbox` (`event_id PRIMARY KEY`, `event_type`, `entity_key`, `payload_json`, `occurred_at`, `status`, `attempt_count`, `next_attempt_at`, `last_error`, `synced_at`, `created_at`) + index `idx_event_sync_outbox_due`
  - `event_sync_applied` (`event_id PRIMARY KEY`, `origin`, `event_type`, `entity_key`, `result_note`, `applied_at`)
  - `event_sync_state` (`key PRIMARY KEY`, `value`, `updated_at`) — stores `pull_cursor`, `last_push_at`, `last_pull_at`, `last_sync_ok_at`, `last_error`

### `Server/` (`central.db`)
- `stores`, `store_devices`, `store_enrollment_tokens`, `store_backups`, `store_license_events`, `owners`, `owner_sessions`, `central_settings`, `central_audit_logs`
- `store_sync_events` (`seq PRIMARY KEY AUTOINCREMENT`, `store_id`, `event_id`, `origin`, `device_id`, `event_type`, `entity_key`, `payload_json`, `occurred_at`, `created_at`, `UNIQUE(store_id, event_id)`) + index `idx_store_sync_events_store_seq`

---

## 10. Troubleshooting & Verification Commands

### Common Issues
- **`INVALID_ENTITLEMENT_SIGNATURE`:** `Local/`'s `LICENSE_PUBLIC_KEY_PATH` (or `LICENSE_PUBLIC_KEY`) does not match the Ed25519 private key `Server/` used to sign entitlements. Confirm both point to the same key pair.
- **Backups stay `PENDING` / Live Sync shows warning:** Check that `SERVER_URL` is set and the device has completed activation/enrollment (`hasDeviceToken: true`). Once online/configured, both workers drain automatically.
- **Negative stock warning in `event_sync_applied.result_note`:** Both a local offline sale and a remote online warehouse reduction occurred on the same product/warehouse before reconnecting. Both movements were preserved; reconcile via a physical stock count adjustment if needed.
- **Initial existing data on a brand-new link:** Two-way event sync automatically captures every change made *after* migration `010_event_sync`. If a store already had existing catalog/stock before connecting, upload one initial snapshot with explicit `restore: 'true'` via the admin panel/API **before** online warehouse staff start entering changes.

### Running Tests & Type Checks (from repo root)
```bash
# Run full licensing, backup-queue, and two-way sync E2E tests
./node_modules/.bin/vitest run Server/tests/v1Integration.test.ts Local/tests/licensingAndRegistration.test.ts

# Type-check both Local and Server
npm run lint

# Build both apps
npm run build
```
