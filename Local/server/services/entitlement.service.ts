import crypto from 'node:crypto';
import { config } from '../config.ts';
import type { LicenseStatus, SignedEntitlementEnvelope } from '../../shared/licensing.ts';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function serializeCanonicalPayload(payload: unknown): string {
  return JSON.stringify(canonicalize(payload));
}

function getConfiguredPublicKey(): string {
  const raw = process.env.LICENSE_PUBLIC_KEY ?? config.licensing.publicKeyPem;
  return raw.replace(/\\n/g, '\n').trim();
}

export function verifySignedEntitlement(
  envelope: SignedEntitlementEnvelope,
  expectedStoreId?: string | null
): { ok: boolean; reason?: string } {
  if (!envelope || !envelope.payload || typeof envelope.signature !== 'string' || !envelope.signature) {
    return { ok: false, reason: 'ساختار امضای لایسنس (Entitlement) نامعتبر است.' };
  }

  if (expectedStoreId && envelope.payload.store_id !== expectedStoreId) {
    return { ok: false, reason: 'شناسه فروشگاه داخل مجوز لایسنس با شناسه فروشگاه ثبت‌شده مطابقت ندارد.' };
  }

  const publicKeyPem = getConfiguredPublicKey();
  if (!publicKeyPem) {
    return {
      ok: false,
      reason: 'کلید عمومی بررسی امضای لایسنس (LICENSE_PUBLIC_KEY) تنظیم نشده است.',
    };
  }

  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    const data = Buffer.from(serializeCanonicalPayload(envelope.payload), 'utf8');
    const sig = Buffer.from(envelope.signature, 'base64');

    const keyType = keyObject.asymmetricKeyType;
    const isEd = keyType === 'ed25519' || keyType === 'ed448';
    const verified = isEd
      ? crypto.verify(null, data, keyObject, sig)
      : crypto.verify('sha256', data, keyObject, sig);

    if (!verified) {
      return { ok: false, reason: 'امضای دیجیتال مجوز لایسنس نامعتبر است.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'بررسی رمزنگاری مجوز لایسنس ناموفق بود.' };
  }
}

export function evaluateOfflinePolicy(params: {
  licenseStatus: LicenseStatus;
  licenseExpiresAt: string | null;
  lastVerifiedAt: string | null;
  graceDays?: number;
  nowMs?: number;
}): {
  offlinePolicyAllowed: boolean;
  offlineGraceExpiresAt: string | null;
} {
  const nowMs = params.nowMs ?? Date.now();
  const graceDays = Math.max(1, params.graceDays ?? config.licensing.offlineGraceDays);

  // Revoked or suspended licenses never receive offline grace allowance
  if (params.licenseStatus === 'REVOKED' || params.licenseStatus === 'SUSPENDED') {
    return { offlinePolicyAllowed: false, offlineGraceExpiresAt: null };
  }

  if (params.licenseStatus !== 'ACTIVE') {
    return { offlinePolicyAllowed: false, offlineGraceExpiresAt: null };
  }

  if (params.licenseExpiresAt) {
    const expMs = Date.parse(params.licenseExpiresAt);
    if (Number.isFinite(expMs) && nowMs > expMs) {
      return { offlinePolicyAllowed: false, offlineGraceExpiresAt: null };
    }
  }

  if (!params.lastVerifiedAt) {
    return { offlinePolicyAllowed: false, offlineGraceExpiresAt: null };
  }

  const verifiedMs = Date.parse(params.lastVerifiedAt);
  if (!Number.isFinite(verifiedMs)) {
    return { offlinePolicyAllowed: false, offlineGraceExpiresAt: null };
  }

  const graceEndMs = verifiedMs + graceDays * 24 * 60 * 60 * 1000;
  return {
    offlinePolicyAllowed: nowMs <= graceEndMs,
    offlineGraceExpiresAt: new Date(graceEndMs).toISOString(),
  };
}
