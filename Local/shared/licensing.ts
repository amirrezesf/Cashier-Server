import { z } from 'zod';

export type LicenseStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED';

export type RegistrationStatus =
  | 'UNREGISTERED'
  | 'LICENSE_ACTIVATED'
  | 'DEVICE_ENROLLED'
  | 'REGISTERED'
  | 'REACTIVATION_REQUIRED'
  | 'DEACTIVATED';

export const LICENSE_STATUS_LABELS: Record<LicenseStatus, string> = {
  PENDING: 'در انتظار فعال‌سازی',
  ACTIVE: 'فعال',
  EXPIRED: 'منقضی شده',
  SUSPENDED: 'معلق شده',
  REVOKED: 'لغو شده',
};

export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = {
  UNREGISTERED: 'ثبت‌نشده',
  LICENSE_ACTIVATED: 'لایسنس فعال‌شده (در انتظار ثبت دستگاه)',
  DEVICE_ENROLLED: 'دستگاه ثبت‌شده (در انتظار حساب دسترسی از راه دور)',
  REGISTERED: 'ثبت و فعال‌سازی کامل',
  REACTIVATION_REQUIRED: 'نیازمند فعال‌سازی مجدد',
  DEACTIVATED: 'غیرفعال‌شده',
};

export interface SignedEntitlementPayload {
  store_id: string;
  license_id: string;
  status: LicenseStatus;
  expires_at: string | null;
  features?: string[];
  issued_at: string;
  max_devices?: number;
}

export interface SignedEntitlementEnvelope {
  payload: SignedEntitlementPayload;
  signature: string; // base64 signature over canonical JSON of payload
  algorithm?: string; // e.g. 'ed25519'
}

/**
 * Public, non-secret registration state returned to the UI.
 * Never contains device_token, enrollment_token, or any password.
 */
export interface RegistrationPublicInfo {
  storeId: string | null;
  storeName: string;
  storeSlug: string | null;
  panelUrl: string | null;
  licenseId: string | null;
  licenseKeyMasked: string;
  machineId: string;
  deviceId: string | null;
  deviceName: string;
  appVersion: string;
  licenseStatus: LicenseStatus;
  licenseExpiresAt: string | null;
  registrationStatus: RegistrationStatus;
  remoteAdminUsername: string | null;
  activatedAt: string | null;
  registeredAt: string | null;
  lastLicenseValidationAt: string | null;
  lastValidationError: string | null;
  entitlementVerifiedAt: string | null;
  hasDeviceToken: boolean;
  hasEnrollmentToken: boolean;
  apiConfigured: boolean;
  offlineGraceDays: number;
  offlinePolicyAllowed: boolean;
  offlineGraceExpiresAt: string | null;
  requireLicenseInSetup: boolean;
  credentialBackend: string;
}

// ---------------- External Central API Contracts ----------------

export interface CentralActivateLicenseRequest {
  license_key: string;
  machine_id: string;
  app_version: string;
  platform: string;
  node_version: string;
  device_name?: string;
}

export interface CentralActivateLicenseResponse {
  store_id: string;
  store_name?: string;
  store_slug?: string;
  panel_path?: string;
  license_id: string;
  license_status: LicenseStatus;
  license_expires_at: string | null;
  enrollment_token: string;
  entitlement?: SignedEntitlementEnvelope;
}

export interface CentralEnrollDeviceRequest {
  store_id: string;
  machine_id: string;
  device_name: string;
  app_version: string;
  enrollment_token: string;
}

export interface CentralEnrollDeviceResponse {
  store_id: string;
  machine_id: string;
  device_id: string;
  device_token?: string;
  registration_status?: RegistrationStatus;
  entitlement?: SignedEntitlementEnvelope;
}

export interface CentralRemoteAdminRequest {
  store_id: string;
  machine_id: string;
  device_id: string;
  enrollment_token?: string;
  username: string;
  password: string;
  mode?: 'create' | 'associate';
}

export interface CentralRemoteAdminResponse {
  store_id: string;
  store_slug?: string;
  panel_path?: string;
  machine_id: string;
  device_id?: string;
  device_token: string;
  remote_admin_username: string;
  license_status?: LicenseStatus;
  license_expires_at?: string | null;
  registration_status: RegistrationStatus;
  entitlement?: SignedEntitlementEnvelope;
}

export interface CentralValidateLicenseResponse {
  store_id: string;
  store_slug?: string;
  panel_path?: string;
  license_id: string;
  license_status: LicenseStatus;
  license_expires_at: string | null;
  device_authorized: boolean;
  entitlement?: SignedEntitlementEnvelope;
}

export interface CentralReactivateRequest {
  license_key: string;
  expected_store_id?: string | null;
  machine_id: string;
  device_name: string;
  app_version: string;
  replace_device_id?: string | null;
}

export interface CentralReactivateResponse {
  store_id: string;
  store_name?: string;
  store_slug?: string;
  panel_path?: string;
  license_id: string;
  device_id: string;
  device_token: string;
  license_status: LicenseStatus;
  license_expires_at: string | null;
  registration_status: RegistrationStatus;
  entitlement?: SignedEntitlementEnvelope;
}

export interface CentralRotateTokenResponse {
  store_id: string;
  device_id: string;
  device_token: string;
  expires_at?: string | null;
}

// ---------------- Local Request Schemas ----------------

export const activateLicenseInputSchema = z.object({
  licenseKey: z
    .string()
    .trim()
    .min(6, 'کلید لایسنس را به‌درستی وارد کنید.')
    .max(200, 'طول کلید لایسنس بیش از حد مجاز است.'),
  deviceName: z.string().trim().min(1).max(120).optional(),
});

export const enrollDeviceInputSchema = z.object({
  deviceName: z.string().trim().min(2, 'نام دستگاه را وارد کنید.').max(120),
});

export const remoteAdminInputSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, 'نام کاربری حساب دسترسی از راه دور باید حداقل ۳ کاراکتر باشد.')
      .max(80),
    password: z
      .string()
      .min(8, 'رمز عبور حساب دسترسی از راه دور باید حداقل ۸ کاراکتر باشد.')
      .max(128),
    confirmPassword: z.string().min(1, 'تکرار رمز عبور الزامی است.'),
    mode: z.enum(['create', 'associate']).optional().default('create'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'رمز عبور و تکرار آن یکسان نیستند.',
    path: ['confirmPassword'],
  });

export const reactivateInputSchema = z.object({
  licenseKey: z.string().trim().min(6, 'کلید لایسنس معتبر وارد کنید.').max(200),
  deviceName: z.string().trim().min(2, 'نام دستگاه را وارد کنید.').max(120),
  replaceDeviceId: z.string().trim().max(120).optional().nullable(),
});

export const deactivateInputSchema = z.object({
  reason: z.string().trim().max(250).optional().default('درخواست مدیر فروشگاه'),
});

export function isUuidV4(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function maskLicenseKey(key: string): string {
  const cleaned = key.trim();
  if (cleaned.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, cleaned.length - 4))}${cleaned.slice(-4)}`;
}
