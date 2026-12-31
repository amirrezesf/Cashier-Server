import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

function normalizePemKey(raw: string, label: 'PUBLIC KEY'): string {
  let cleaned = raw.trim();
  // Strip accidental surrounding quotes from .env or UI copy-paste
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  // Convert double-escaped or single-escaped newlines and CRLF to LF
  cleaned = cleaned.replace(/\\\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '').replace(/\r\n?/g, '\n').trim();

  // Handle single-line PEM where newlines became spaces:
  // "-----BEGIN PUBLIC KEY----- MCow... -----END PUBLIC KEY-----"
  const beginMarker = `-----BEGIN ${label}-----`;
  const endMarker = `-----END ${label}-----`;
  if (cleaned.includes(beginMarker) && cleaned.includes(endMarker)) {
    const start = cleaned.indexOf(beginMarker) + beginMarker.length;
    const end = cleaned.indexOf(endMarker);
    const body = cleaned.slice(start, end).replace(/\s+/g, '');
    const lines = body.match(/.{1,64}/g) || [];
    return `${beginMarker}\n${lines.join('\n')}\n${endMarker}`;
  }

  return cleaned;
}

function getConfiguredPublicKey(): { pem: string; error?: string } {
  const keyPathRaw = (process.env.LICENSE_PUBLIC_KEY_PATH ?? '').trim() || config.licensing.publicKeyPath;
  if (keyPathRaw) {
    const resolvedPath = path.resolve(process.cwd(), keyPathRaw);
    try {
      const fileContent = fs.readFileSync(resolvedPath, 'utf8');
      const normalized = normalizePemKey(fileContent, 'PUBLIC KEY');
      if (!normalized) {
        return { pem: '', error: `فایل کلید عمومی لایسنس خالی است (${resolvedPath}).` };
      }
      return { pem: normalized };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'file read error';
      return {
        pem: '',
        error: `خواندن فایل کلید عمومی (LICENSE_PUBLIC_KEY_PATH) ناموفق بود: ${resolvedPath} (${detail})`,
      };
    }
  }

  const raw = process.env.LICENSE_PUBLIC_KEY ?? config.licensing.publicKeyPem;
  return { pem: normalizePemKey(raw, 'PUBLIC KEY') };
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

  const { pem: publicKeyPem, error: keyLoadError } = getConfiguredPublicKey();
  if (keyLoadError) {
    return { ok: false, reason: keyLoadError };
  }
  if (!publicKeyPem) {
    return {
      ok: false,
      reason: 'کلید عمومی بررسی امضای لایسنس (LICENSE_PUBLIC_KEY_PATH یا LICENSE_PUBLIC_KEY) تنظیم نشده است.',
    };
  }

  let keyObject: crypto.KeyObject;
  try {
    keyObject = crypto.createPublicKey(publicKeyPem);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'invalid key format';
    return {
      ok: false,
      reason: `فرمت کلید عمومی (LICENSE_PUBLIC_KEY_PATH یا LICENSE_PUBLIC_KEY) نامعتبر است (${detail}). کلید عمومی سرور مرکزی را بدون کاراکتر اضافی و به فرمت PEM وارد کنید.`,
    };
  }

  try {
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
