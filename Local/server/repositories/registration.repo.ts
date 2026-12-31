import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getDb } from '../db/index.ts';
import { config } from '../config.ts';
import type { LicenseStatus, RegistrationStatus } from '../../shared/licensing.ts';

export interface RegistrationRow {
  id: number;
  store_id: string | null;
  store_name: string;
  store_slug: string;
  license_id: string | null;
  license_key_masked: string;
  machine_id: string;
  device_id: string | null;
  device_name: string;
  app_version: string;
  license_status: LicenseStatus;
  license_expires_at: string | null;
  entitlement_json: string | null;
  entitlement_signature: string | null;
  entitlement_verified_at: string | null;
  registration_status: RegistrationStatus;
  remote_admin_username: string | null;
  activated_at: string | null;
  registered_at: string | null;
  last_license_validation_at: string | null;
  last_validation_error: string | null;
  has_device_token: number;
  has_enrollment_token: number;
  created_at: string;
  updated_at: string;
}

export const registrationRepo = {
  /**
   * Ensures the single-row registration record exists and assigns a permanent
   * random UUIDv4 machine_id on first initialization (never hardware fingerprints).
   */
  ensureRow(db: DatabaseSync = getDb()): RegistrationRow {
    const existing = db.prepare('SELECT * FROM app_registration WHERE id = 1').get() as
      | RegistrationRow
      | undefined;
    if (existing) return existing;

    const now = new Date().toISOString();
    const machineId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO app_registration (
         id, machine_id, app_version, license_status, registration_status, created_at, updated_at
       ) VALUES (1, ?, ?, 'PENDING', 'UNREGISTERED', ?, ?)`
    ).run(machineId, config.appVersion, now, now);

    return db.prepare('SELECT * FROM app_registration WHERE id = 1').get() as unknown as RegistrationRow;
  },

  updateFields(
    patch: Partial<{
      storeId: string | null;
      storeName: string;
      storeSlug: string;
      licenseId: string | null;
      licenseKeyMasked: string;
      deviceId: string | null;
      deviceName: string;
      appVersion: string;
      licenseStatus: LicenseStatus;
      licenseExpiresAt: string | null;
      entitlementJson: string | null;
      entitlementSignature: string | null;
      entitlementVerifiedAt: string | null;
      registrationStatus: RegistrationStatus;
      remoteAdminUsername: string | null;
      activatedAt: string | null;
      registeredAt: string | null;
      lastLicenseValidationAt: string | null;
      lastValidationError: string | null;
      hasDeviceToken: boolean;
      hasEnrollmentToken: boolean;
    }>,
    db: DatabaseSync = getDb()
  ): RegistrationRow {
    this.ensureRow(db);

    const mapping: Array<[keyof typeof patch, string]> = [
      ['storeId', 'store_id'],
      ['storeName', 'store_name'],
      ['storeSlug', 'store_slug'],
      ['licenseId', 'license_id'],
      ['licenseKeyMasked', 'license_key_masked'],
      ['deviceId', 'device_id'],
      ['deviceName', 'device_name'],
      ['appVersion', 'app_version'],
      ['licenseStatus', 'license_status'],
      ['licenseExpiresAt', 'license_expires_at'],
      ['entitlementJson', 'entitlement_json'],
      ['entitlementSignature', 'entitlement_signature'],
      ['entitlementVerifiedAt', 'entitlement_verified_at'],
      ['registrationStatus', 'registration_status'],
      ['remoteAdminUsername', 'remote_admin_username'],
      ['activatedAt', 'activated_at'],
      ['registeredAt', 'registered_at'],
      ['lastLicenseValidationAt', 'last_license_validation_at'],
      ['lastValidationError', 'last_validation_error'],
      ['hasDeviceToken', 'has_device_token'],
      ['hasEnrollmentToken', 'has_enrollment_token'],
    ];

    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, col] of mapping) {
      if (!(key in patch)) continue;
      sets.push(`${col} = ?`);
      const v = patch[key];
      if (typeof v === 'boolean') values.push(v ? 1 : 0);
      else values.push((v as string | null | undefined) ?? null);
    }

    sets.push('updated_at = ?');
    values.push(new Date().toISOString());

    db.prepare(`UPDATE app_registration SET ${sets.join(', ')} WHERE id = 1`).run(...values);
    return db.prepare('SELECT * FROM app_registration WHERE id = 1').get() as unknown as RegistrationRow;
  },
};
