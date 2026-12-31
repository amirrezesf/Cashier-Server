import os from 'node:os';
import { config } from '../config.ts';
import { registrationRepo, type RegistrationRow } from '../repositories/registration.repo.ts';
import { getCredentialStore } from './credentialStore.ts';
import { evaluateOfflinePolicy, verifySignedEntitlement } from './entitlement.service.ts';
import { CentralApiError, isLicenseApiConfigured, registrationClient } from './registrationClient.ts';
import { logAudit } from './audit.service.ts';
import { AppError } from '../utils/errors.ts';
import {
  isUuidV4,
  maskLicenseKey,
  type LicenseStatus,
  type RegistrationPublicInfo,
  type SignedEntitlementEnvelope,
} from '../../shared/licensing.ts';
import type { AuthUser } from '../../shared/types.ts';

function mapPublicInfo(row: RegistrationRow): RegistrationPublicInfo {
  const store = getCredentialStore();
  const hasDeviceToken = Boolean(row.has_device_token && store.getDeviceToken());
  const hasEnrollmentToken = Boolean(row.has_enrollment_token && store.getEnrollmentToken());

  const offline = evaluateOfflinePolicy({
    licenseStatus: row.license_status,
    licenseExpiresAt: row.license_expires_at,
    lastVerifiedAt: row.entitlement_verified_at || row.last_license_validation_at,
    graceDays: config.licensing.offlineGraceDays,
  });

  const rawSlug = (row.store_slug || '').trim();
  const storeSlug = rawSlug || null;
  const apiBase = (process.env.SERVER_URL || process.env.LICENSE_API_BASE_URL || config.licensing.apiBaseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  const panelUrl =
    storeSlug && /^https?:\/\//i.test(apiBase)
      ? `${apiBase}/login/${encodeURIComponent(storeSlug)}`
      : null;

  return {
    storeId: row.store_id,
    storeName: row.store_name,
    storeSlug,
    panelUrl,
    licenseId: row.license_id,
    licenseKeyMasked: row.license_key_masked,
    machineId: row.machine_id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    appVersion: row.app_version || config.appVersion,
    licenseStatus: row.license_status,
    licenseExpiresAt: row.license_expires_at,
    registrationStatus: row.registration_status,
    remoteAdminUsername: row.remote_admin_username,
    activatedAt: row.activated_at,
    registeredAt: row.registered_at,
    lastLicenseValidationAt: row.last_license_validation_at,
    lastValidationError: row.last_validation_error,
    entitlementVerifiedAt: row.entitlement_verified_at,
    hasDeviceToken,
    hasEnrollmentToken,
    apiConfigured: isLicenseApiConfigured(),
    offlineGraceDays: config.licensing.offlineGraceDays,
    offlinePolicyAllowed: offline.offlinePolicyAllowed,
    offlineGraceExpiresAt: offline.offlineGraceExpiresAt,
    requireLicenseInSetup: config.licensing.requireLicenseInSetup,
    credentialBackend: store.backendName,
  };
}

function validateAndExtractEntitlement(
  entitlement: SignedEntitlementEnvelope | undefined,
  expectedStoreId: string
): {
  entitlementJson: string | null;
  entitlementSignature: string | null;
  entitlementVerifiedAt: string | null;
  statusFromEntitlement?: LicenseStatus;
  expiresFromEntitlement?: string | null;
} {
  if (!entitlement) {
    return {
      entitlementJson: null,
      entitlementSignature: null,
      entitlementVerifiedAt: null,
    };
  }
  const check = verifySignedEntitlement(entitlement, expectedStoreId);
  if (!check.ok) {
    throw new AppError(check.reason || 'امضای دیجیتال لایسنس معتبر نیست.', 400, 'INVALID_ENTITLEMENT_SIGNATURE');
  }
  return {
    entitlementJson: JSON.stringify(entitlement.payload),
    entitlementSignature: entitlement.signature,
    entitlementVerifiedAt: new Date().toISOString(),
    statusFromEntitlement: entitlement.payload.status,
    expiresFromEntitlement: entitlement.payload.expires_at ?? null,
  };
}

function mapCentralError(err: unknown): never {
  if (err instanceof AppError) throw err;
  if (err instanceof CentralApiError) {
    throw new AppError(err.message, err.status, err.code);
  }
  throw new AppError(
    err instanceof Error ? err.message : 'خطای نامشخص در ارتباط با سرویس لایسنس.',
    500
  );
}

export const registrationService = {
  getPublicInfo(): RegistrationPublicInfo {
    const row = registrationRepo.ensureRow();
    return mapPublicInfo(row);
  },

  /**
   * Returns non-secret installation identifiers for sync metadata.
   */
  getSyncIdentity(): {
    storeId: string | null;
    machineId: string;
    deviceId: string | null;
    registrationStatus: string;
  } {
    const row = registrationRepo.ensureRow();
    return {
      storeId: row.store_id,
      machineId: row.machine_id,
      deviceId: row.device_id,
      registrationStatus: row.registration_status,
    };
  },

  /**
   * Backend-only helper for authenticated central API calls (sync transport adapters).
   * Never call or expose its return value to browser clients.
   */
  getAuthenticatedCentralHeaders(): Record<string, string> | null {
    const token = getCredentialStore().getDeviceToken();
    if (!token) return null;
    return { Authorization: `Bearer ${token}` };
  },

  /**
   * Step A + B: Validate the license key with the central service and persist
   * the official Store ID, License ID, entitlement, and short-lived enrollment_token.
   * Does NOT mark the installation as fully registered yet.
   */
  async activateLicense(
    input: { licenseKey: string; deviceName?: string },
    actor: AuthUser | null,
    ipAddress: string
  ): Promise<RegistrationPublicInfo> {
    const current = registrationRepo.ensureRow();
    if (current.registration_status === 'REGISTERED' && current.store_id) {
      throw new AppError(
        'این نصب قبلاً به‌طور کامل ثبت شده است. برای جابجایی یا بازیابی از فرآیند فعال‌سازی مجدد استفاده کنید.',
        409,
        'ALREADY_REGISTERED'
      );
    }

    const defaultDeviceName = input.deviceName?.trim() || os.hostname() || 'Shop-PC';
    let response;
    try {
      response = await registrationClient.activateLicense({
        license_key: input.licenseKey.trim(),
        machine_id: current.machine_id,
        app_version: config.appVersion,
        platform: process.platform,
        node_version: process.version,
        device_name: defaultDeviceName,
      });
    } catch (err) {
      mapCentralError(err);
    }

    if (!response.store_id || !isUuidV4(response.store_id)) {
      throw new AppError(
        'پاسخ سرویس مرکزی فاقد شناسه معتبر فروشگاه (UUIDv4 Store ID) است.',
        502,
        'INVALID_STORE_ID'
      );
    }

    // Prevent silently switching to a different Store ID if already associated
    if (current.store_id && current.store_id !== response.store_id) {
      throw new AppError(
        'این نصب قبلاً به فروشگاه دیگری متصل شده و امکان تغییر خودکار Store ID وجود ندارد.',
        409,
        'STORE_ID_MISMATCH'
      );
    }

    if (!response.license_id || !response.enrollment_token) {
      throw new AppError(
        'پاسخ سرویس مرکزی ناقص است (شناسه لایسنس یا enrollment_token ارسال نشده است).',
        502,
        'INCOMPLETE_ACTIVATION_RESPONSE'
      );
    }

    if (response.license_status === 'REVOKED' || response.license_status === 'SUSPENDED' || response.license_status === 'EXPIRED') {
      throw new AppError(
        'لایسنس واردشده فعال نیست (منقضی، معلق یا لغو شده است).',
        403,
        `LICENSE_${response.license_status}`
      );
    }

    const ent = validateAndExtractEntitlement(response.entitlement, response.store_id);

    // Keep enrollment_token ONLY in backend credential store during setup
    getCredentialStore().setEnrollmentToken(response.enrollment_token);

    const now = new Date().toISOString();
    const updated = registrationRepo.updateFields({
      storeId: response.store_id,
      storeName: response.store_name || current.store_name,
      storeSlug: response.store_slug?.trim() || current.store_slug || '',
      licenseId: response.license_id,
      licenseKeyMasked: maskLicenseKey(input.licenseKey),
      deviceName: defaultDeviceName,
      appVersion: config.appVersion,
      licenseStatus: ent.statusFromEntitlement || response.license_status,
      licenseExpiresAt:
        ent.expiresFromEntitlement !== undefined
          ? ent.expiresFromEntitlement
          : (response.license_expires_at ?? null),
      entitlementJson: ent.entitlementJson ?? current.entitlement_json,
      entitlementSignature: ent.entitlementSignature ?? current.entitlement_signature,
      entitlementVerifiedAt: ent.entitlementVerifiedAt ?? now,
      registrationStatus: 'LICENSE_ACTIVATED',
      activatedAt: current.activated_at || now,
      lastLicenseValidationAt: now,
      lastValidationError: null,
      hasEnrollmentToken: true,
    });

    logAudit(
      {
        actor,
        action: 'update',
        entityType: 'registration',
        entityId: updated.store_id,
        after: {
          event: 'license_activated',
          storeId: updated.store_id,
          licenseId: updated.license_id,
          machineId: updated.machine_id,
          licenseStatus: updated.license_status,
        },
        ipAddress,
      }
    );

    return mapPublicInfo(updated);
  },

  /**
   * Step C: Register the local installation with the central service using the
   * short-lived enrollment_token from Step A.
   */
  async enrollDevice(
    input: { deviceName: string },
    actor: AuthUser | null,
    ipAddress: string
  ): Promise<RegistrationPublicInfo> {
    const current = registrationRepo.ensureRow();
    if (!current.store_id) {
      throw new AppError('ابتدا باید لایسنس فروشگاه را فعال کنید.', 400, 'LICENSE_NOT_ACTIVATED');
    }
    if (current.registration_status === 'REGISTERED') {
      throw new AppError('این دستگاه قبلاً ثبت شده است.', 409, 'ALREADY_REGISTERED');
    }
    if (current.registration_status === 'DEVICE_ENROLLED' && current.device_id) {
      return mapPublicInfo(current);
    }

    const enrollmentToken = getCredentialStore().getEnrollmentToken();
    if (!enrollmentToken) {
      throw new AppError(
        'توکن موقت ثبت دستگاه (enrollment_token) در دسترس نیست. لطفاً مجدداً لایسنس را فعال کنید.',
        400,
        'ENROLLMENT_TOKEN_MISSING'
      );
    }

    let response;
    try {
      response = await registrationClient.enrollDevice({
        store_id: current.store_id,
        machine_id: current.machine_id,
        device_name: input.deviceName.trim(),
        app_version: config.appVersion,
        enrollment_token: enrollmentToken,
      });
    } catch (err) {
      mapCentralError(err);
    }

    if (response.store_id !== current.store_id) {
      throw new AppError(
        'عدم تطابق شناسه فروشگاه در پاسخ ثبت دستگاه.',
        502,
        'STORE_ID_MISMATCH'
      );
    }
    if (response.machine_id !== current.machine_id) {
      throw new AppError(
        'عدم تطابق شناسه نصب (Machine ID) در پاسخ ثبت دستگاه.',
        502,
        'MACHINE_ID_MISMATCH'
      );
    }
    if (!response.device_id) {
      throw new AppError('سرویس مرکزی شناسه دستگاه (device_id) برنگرداند.', 502, 'INVALID_DEVICE_ID');
    }

    const ent = validateAndExtractEntitlement(response.entitlement, current.store_id);

    // If the central service already returned a device_token at enrollment time, store it securely
    let hasDeviceToken = Boolean(current.has_device_token);
    if (response.device_token) {
      getCredentialStore().setDeviceToken(response.device_token);
      hasDeviceToken = true;
    }

    const updated = registrationRepo.updateFields({
      deviceId: response.device_id,
      deviceName: input.deviceName.trim(),
      appVersion: config.appVersion,
      registrationStatus: 'DEVICE_ENROLLED',
      hasDeviceToken,
      entitlementJson: ent.entitlementJson ?? current.entitlement_json,
      entitlementSignature: ent.entitlementSignature ?? current.entitlement_signature,
      entitlementVerifiedAt: ent.entitlementVerifiedAt ?? current.entitlement_verified_at,
      licenseStatus: ent.statusFromEntitlement ?? current.license_status,
      licenseExpiresAt:
        ent.expiresFromEntitlement !== undefined
          ? ent.expiresFromEntitlement
          : current.license_expires_at,
      lastValidationError: null,
    });

    logAudit({
      actor,
      action: 'update',
      entityType: 'registration',
      entityId: updated.store_id,
      after: {
        event: 'device_enrolled',
        storeId: updated.store_id,
        machineId: updated.machine_id,
        deviceId: updated.device_id,
        deviceName: updated.device_name,
      },
      ipAddress,
    });

    return mapPublicInfo(updated);
  },

  /**
   * Step D + E: Create or associate the remote administrator account over HTTPS,
   * store the issued revocable device_token securely, delete enrollment_token,
   * and mark registration as REGISTERED.
   * NEVER stores or logs the remote administrator password.
   */
  async setupRemoteAdminAndComplete(
    input: {
      username: string;
      password: string;
      mode?: 'create' | 'associate';
      deviceName?: string;
    },
    actor: AuthUser | null,
    ipAddress: string
  ): Promise<RegistrationPublicInfo> {
    let current = registrationRepo.ensureRow();
    if (!current.store_id) {
      throw new AppError('ابتدا باید لایسنس فروشگاه را فعال کنید.', 400, 'LICENSE_NOT_ACTIVATED');
    }
    if (current.registration_status === 'REGISTERED') {
      throw new AppError('ثبت‌نام این نصب قبلاً کامل شده است.', 409, 'ALREADY_REGISTERED');
    }

    // Automatically run device enrollment first if the user resumed straight at this step
    if (current.registration_status === 'LICENSE_ACTIVATED' || !current.device_id) {
      const deviceName = input.deviceName?.trim() || current.device_name || os.hostname() || 'Shop-PC';
      await this.enrollDevice({ deviceName }, actor, ipAddress);
      current = registrationRepo.ensureRow();
    }

    const enrollmentToken = getCredentialStore().getEnrollmentToken();
    let response;
    try {
      response = await registrationClient.setupRemoteAdmin({
        store_id: current.store_id!,
        machine_id: current.machine_id,
        device_id: current.device_id!,
        enrollment_token: enrollmentToken || undefined,
        username: input.username.trim(),
        password: input.password, // Sent strictly over HTTPS, never stored or logged
        mode: input.mode || 'create',
      });
    } catch (err) {
      mapCentralError(err);
    }

    if (response.store_id !== current.store_id) {
      throw new AppError('عدم تطابق شناسه فروشگاه در پاسخ نهایی ثبت‌نام.', 502, 'STORE_ID_MISMATCH');
    }
    if (!response.device_token) {
      throw new AppError(
        'سرویس مرکزی توکن احراز هویت دستگاه (device_token) صادر نکرد.',
        502,
        'DEVICE_TOKEN_MISSING'
      );
    }

    const ent = validateAndExtractEntitlement(response.entitlement, current.store_id!);

    // Store revocable device_token securely and immediately discard single-use enrollment_token
    const store = getCredentialStore();
    store.setDeviceToken(response.device_token);
    store.clearEnrollmentToken();

    const now = new Date().toISOString();
    const updated = registrationRepo.updateFields({
      storeSlug: response.store_slug?.trim() || current.store_slug || '',
      deviceId: response.device_id || current.device_id,
      remoteAdminUsername: response.remote_admin_username || input.username.trim(),
      licenseStatus: ent.statusFromEntitlement || response.license_status || current.license_status,
      licenseExpiresAt:
        ent.expiresFromEntitlement !== undefined
          ? ent.expiresFromEntitlement
          : (response.license_expires_at ?? current.license_expires_at),
      entitlementJson: ent.entitlementJson ?? current.entitlement_json,
      entitlementSignature: ent.entitlementSignature ?? current.entitlement_signature,
      entitlementVerifiedAt: ent.entitlementVerifiedAt ?? now,
      registrationStatus: 'REGISTERED',
      registeredAt: now,
      lastLicenseValidationAt: now,
      lastValidationError: null,
      hasDeviceToken: true,
      hasEnrollmentToken: false,
    });

    // Audit NEVER logs password or device_token
    logAudit({
      actor,
      action: 'create',
      entityType: 'registration',
      entityId: updated.store_id,
      after: {
        event: 'registration_completed',
        storeId: updated.store_id,
        machineId: updated.machine_id,
        deviceId: updated.device_id,
        remoteAdminUsername: updated.remote_admin_username,
        licenseStatus: updated.license_status,
      },
      ipAddress,
    });

    return mapPublicInfo(updated);
  },

  /**
   * Validates the license and device authorization online.
   * When offline/unreachable, preserves local data & identity and evaluates grace period.
   */
  async validateLicenseOnline(actor: AuthUser | null, ipAddress: string): Promise<{
    info: RegistrationPublicInfo;
    online: boolean;
    message: string;
  }> {
    const current = registrationRepo.ensureRow();
    const deviceToken = getCredentialStore().getDeviceToken();
    if (!current.store_id || !deviceToken) {
      throw new AppError(
        'این نصب هنوز دارای توکن احراز هویت دستگاه نیست.',
        400,
        'DEVICE_NOT_AUTHENTICATED'
      );
    }

    try {
      const response = await registrationClient.validateLicense(deviceToken, {
        store_id: current.store_id,
        machine_id: current.machine_id,
        app_version: config.appVersion,
      });

      if (response.store_id !== current.store_id) {
        throw new AppError(
          'عدم تطابق شناسه فروشگاه در پاسخ اعتبارسنجی لایسنس.',
          403,
          'STORE_ID_MISMATCH'
        );
      }

      const ent = validateAndExtractEntitlement(response.entitlement, current.store_id);
      const now = new Date().toISOString();
      const serverStatus: LicenseStatus = ent.statusFromEntitlement || response.license_status;
      const isLicenseBlocked = serverStatus === 'SUSPENDED' || serverStatus === 'EXPIRED' || serverStatus === 'REVOKED';
      const nextStatus: LicenseStatus =
        isLicenseBlocked
          ? serverStatus
          : response.device_authorized === false
            ? 'REVOKED'
            : serverStatus;

      const updated = registrationRepo.updateFields({
        storeSlug: response.store_slug?.trim() || current.store_slug || '',
        licenseStatus: nextStatus,
        licenseExpiresAt:
          ent.expiresFromEntitlement !== undefined
            ? ent.expiresFromEntitlement
            : (response.license_expires_at ?? current.license_expires_at),
        entitlementJson: ent.entitlementJson ?? current.entitlement_json,
        entitlementSignature: ent.entitlementSignature ?? current.entitlement_signature,
        entitlementVerifiedAt: ent.entitlementVerifiedAt ?? current.entitlement_verified_at,
        registrationStatus:
          response.device_authorized === false && !isLicenseBlocked
            ? 'REACTIVATION_REQUIRED'
            : serverStatus === 'REVOKED'
              ? 'REACTIVATION_REQUIRED'
              : current.registration_status,
        lastLicenseValidationAt: now,
        lastValidationError:
          serverStatus === 'SUSPENDED'
            ? 'لایسنس این فروشگاه توسط سرویس مرکزی تعلیق شده است.'
            : serverStatus === 'EXPIRED'
              ? 'اعتبار لایسنس این فروشگاه به پایان رسیده است.'
              : response.device_authorized === false || serverStatus === 'REVOKED'
                ? 'این دستگاه توسط سرویس مرکزی غیرفعال یا لغو شده است.'
                : null,
      });

      logAudit({
        actor,
        action: 'update',
        entityType: 'registration',
        entityId: updated.store_id,
        after: {
          event: 'license_validated',
          licenseStatus: updated.license_status,
          deviceAuthorized: response.device_authorized,
        },
        ipAddress,
      });

      return {
        info: mapPublicInfo(updated),
        online: true,
        message:
          response.device_authorized === false
            ? 'دستگاه توسط سرویس مرکزی غیرفعال یا لغو شده است.'
            : 'وضعیت لایسنس با موفقیت اعتبارسنجی شد.',
      };
    } catch (err) {
      if (err instanceof CentralApiError) {
        if (err.isNetworkError) {
          const updated = registrationRepo.updateFields({
            lastValidationError: 'عدم دسترسی موقت به سرویس مرکزی (حالت آفلاین).',
          });
          const info = mapPublicInfo(updated);
          return {
            info,
            online: false,
            message: info.offlinePolicyAllowed
              ? 'ارتباط با سرویس مرکزی برقرار نیست؛ برنامه بر اساس آخرین مجوز معتبر در بازه آفلاین کار می‌کند.'
              : 'ارتباط با سرویس مرکزی برقرار نیست و بازه استفاده آفلاین منقضی شده است.',
          };
        }

        if (err.status === 401 || err.status === 403) {
          const updated = registrationRepo.updateFields({
            licenseStatus: 'REVOKED',
            registrationStatus: 'REACTIVATION_REQUIRED',
            lastValidationError: err.message,
          });
          return {
            info: mapPublicInfo(updated),
            online: true,
            message: err.message,
          };
        }
      }
      mapCentralError(err);
    }
  },

  /**
   * Controlled reactivation / device replacement flow.
   * NEVER creates or switches to a different Store ID when already registered.
   */
  async reactivateOrReplaceDevice(
    input: { licenseKey: string; deviceName: string; replaceDeviceId?: string | null },
    actor: AuthUser | null,
    ipAddress: string
  ): Promise<RegistrationPublicInfo> {
    const current = registrationRepo.ensureRow();
    let response;
    try {
      response = await registrationClient.reactivateDevice({
        license_key: input.licenseKey.trim(),
        expected_store_id: current.store_id,
        machine_id: current.machine_id,
        device_name: input.deviceName.trim(),
        app_version: config.appVersion,
        replace_device_id: input.replaceDeviceId || null,
      });
    } catch (err) {
      mapCentralError(err);
    }

    if (!response.store_id || !isUuidV4(response.store_id)) {
      throw new AppError('پاسخ بازیابی فاقد Store ID معتبر است.', 502, 'INVALID_STORE_ID');
    }

    if (current.store_id && response.store_id !== current.store_id) {
      throw new AppError(
        'کلید لایسنس واردشده متعلق به فروشگاه دیگری است. تغییر Store ID مجاز نیست.',
        409,
        'STORE_ID_MISMATCH'
      );
    }

    if (!response.device_token) {
      throw new AppError('توکن جدید دستگاه از سرویس مرکزی دریافت نشد.', 502, 'DEVICE_TOKEN_MISSING');
    }

    const ent = validateAndExtractEntitlement(response.entitlement, response.store_id);
    const store = getCredentialStore();
    store.setDeviceToken(response.device_token);
    store.clearEnrollmentToken();

    const now = new Date().toISOString();
    const updated = registrationRepo.updateFields({
      storeId: response.store_id,
      storeName: response.store_name || current.store_name,
      storeSlug: response.store_slug?.trim() || current.store_slug || '',
      licenseId: response.license_id,
      licenseKeyMasked: maskLicenseKey(input.licenseKey),
      deviceId: response.device_id,
      deviceName: input.deviceName.trim(),
      appVersion: config.appVersion,
      licenseStatus: ent.statusFromEntitlement || response.license_status,
      licenseExpiresAt:
        ent.expiresFromEntitlement !== undefined
          ? ent.expiresFromEntitlement
          : (response.license_expires_at ?? null),
      entitlementJson: ent.entitlementJson ?? current.entitlement_json,
      entitlementSignature: ent.entitlementSignature ?? current.entitlement_signature,
      entitlementVerifiedAt: ent.entitlementVerifiedAt ?? now,
      registrationStatus: 'REGISTERED',
      activatedAt: current.activated_at || now,
      registeredAt: now,
      lastLicenseValidationAt: now,
      lastValidationError: null,
      hasDeviceToken: true,
      hasEnrollmentToken: false,
    });

    logAudit({
      actor,
      action: 'update',
      entityType: 'registration',
      entityId: updated.store_id,
      after: {
        event: 'device_reactivated',
        storeId: updated.store_id,
        machineId: updated.machine_id,
        deviceId: updated.device_id,
        replacedDeviceId: input.replaceDeviceId || null,
      },
      ipAddress,
    });

    return mapPublicInfo(updated);
  },

  async rotateDeviceToken(actor: AuthUser, ipAddress: string): Promise<RegistrationPublicInfo> {
    const current = registrationRepo.ensureRow();
    const currentToken = getCredentialStore().getDeviceToken();
    if (!current.store_id || !current.device_id || !currentToken) {
      throw new AppError('دستگاه فعال برای چرخش توکن یافت نشد.', 400, 'DEVICE_NOT_AUTHENTICATED');
    }

    let response;
    try {
      response = await registrationClient.rotateDeviceToken(currentToken, {
        store_id: current.store_id,
        machine_id: current.machine_id,
        device_id: current.device_id,
      });
    } catch (err) {
      mapCentralError(err);
    }

    if (response.store_id !== current.store_id || !response.device_token) {
      throw new AppError('پاسخ چرخش توکن نامعتبر است.', 502, 'INVALID_ROTATE_RESPONSE');
    }

    getCredentialStore().setDeviceToken(response.device_token);
    const updated = registrationRepo.updateFields({
      hasDeviceToken: true,
      lastLicenseValidationAt: new Date().toISOString(),
    });

    logAudit({
      actor,
      action: 'update',
      entityType: 'registration',
      entityId: updated.store_id,
      after: { event: 'device_token_rotated', deviceId: updated.device_id },
      ipAddress,
    });

    return mapPublicInfo(updated);
  },

  async deactivateDevice(
    reason: string,
    actor: AuthUser,
    ipAddress: string
  ): Promise<RegistrationPublicInfo> {
    const current = registrationRepo.ensureRow();
    const token = getCredentialStore().getDeviceToken();
    if (current.store_id && current.device_id && token) {
      try {
        await registrationClient.deactivateDevice(token, {
          store_id: current.store_id,
          machine_id: current.machine_id,
          device_id: current.device_id,
          reason,
        });
      } catch (err) {
        if (err instanceof CentralApiError && !err.isNetworkError) {
          mapCentralError(err);
        }
      }
    }

    // Clear auth token while preserving Store ID and Machine ID so reactivation can reclaim identity
    getCredentialStore().clearAll();
    const updated = registrationRepo.updateFields({
      registrationStatus: 'DEACTIVATED',
      hasDeviceToken: false,
      hasEnrollmentToken: false,
      lastValidationError: `دستگاه غیرفعال شد: ${reason}`,
    });

    logAudit({
      actor,
      action: 'update',
      entityType: 'registration',
      entityId: updated.store_id,
      after: { event: 'device_deactivated', reason, storeId: updated.store_id },
      ipAddress,
    });

    return mapPublicInfo(updated);
  },
};
