import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration007: MigrationV2 = {
  version: 7,
  name: 'licensing_and_registration',
  sql: `
-- ============================================================
-- LOCAL STORE REGISTRATION, LICENSE ENTITLEMENT & DEVICE IDENTITY
-- Note: Sensitive tokens (device_token, enrollment_token) and
-- remote administrator passwords are NEVER stored in this table.
-- ============================================================

CREATE TABLE IF NOT EXISTS app_registration (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  store_id TEXT,
  store_name TEXT NOT NULL DEFAULT '',
  license_id TEXT,
  license_key_masked TEXT NOT NULL DEFAULT '',
  machine_id TEXT NOT NULL,
  device_id TEXT,
  device_name TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  license_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (license_status IN ('PENDING', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED')),
  license_expires_at TEXT,
  entitlement_json TEXT,
  entitlement_signature TEXT,
  entitlement_verified_at TEXT,
  registration_status TEXT NOT NULL DEFAULT 'UNREGISTERED'
    CHECK (registration_status IN (
      'UNREGISTERED',
      'LICENSE_ACTIVATED',
      'DEVICE_ENROLLED',
      'REGISTERED',
      'REACTIVATION_REQUIRED',
      'DEACTIVATED'
    )),
  remote_admin_username TEXT,
  activated_at TEXT,
  registered_at TEXT,
  last_license_validation_at TEXT,
  last_validation_error TEXT,
  has_device_token INTEGER NOT NULL DEFAULT 0,
  has_enrollment_token INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Enforce immutability of store_id once assigned by the central service.
-- A non-null store_id can never be silently replaced with a different store_id.
CREATE TRIGGER IF NOT EXISTS trg_app_registration_store_id_immutable
BEFORE UPDATE OF store_id ON app_registration
WHEN OLD.store_id IS NOT NULL AND OLD.store_id != '' AND NEW.store_id IS NOT NULL AND NEW.store_id != '' AND NEW.store_id != OLD.store_id
BEGIN
  SELECT RAISE(ABORT, 'store_id is immutable once assigned and cannot be changed');
END;
`,
};
