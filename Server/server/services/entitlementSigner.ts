import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';

export type V1LicenseStatus = 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED';

export interface SignedEntitlementPayload {
  store_id: string;
  license_id: string;
  status: V1LicenseStatus;
  expires_at: string | null;
  features?: string[];
  issued_at: string;
  max_devices?: number;
}

export interface SignedEntitlementEnvelope {
  payload: SignedEntitlementPayload;
  signature: string;
  algorithm: 'ed25519';
}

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

/**
 * Produces canonical sorted-key JSON matching Local/server/services/entitlement.service.ts.
 */
export function serializeCanonicalPayload(payload: unknown): string {
  return JSON.stringify(canonicalize(payload));
}

let cachedPrivateKey: crypto.KeyObject | null = null;
let cachedPublicKeyPem: string | null = null;

function loadOrCreateKeyPair(): { privateKey: crypto.KeyObject; publicKeyPem: string } {
  if (cachedPrivateKey && cachedPublicKeyPem) {
    return { privateKey: cachedPrivateKey, publicKeyPem: cachedPublicKeyPem };
  }

  const envPriv = (process.env.LICENSE_PRIVATE_KEY ?? config.licensePrivateKeyPem)
    .replace(/\\n/g, '\n')
    .trim();

  if (envPriv) {
    const privateKey = crypto.createPrivateKey(envPriv);
    const publicKey = crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
    cachedPrivateKey = privateKey;
    cachedPublicKeyPem = publicKeyPem;
    return { privateKey, publicKeyPem };
  }

  // Persist an auto-generated Ed25519 keypair under data/.keys for consistent verification across restarts.
  const keysDir = config.keysDir;
  fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  const privPath = path.resolve(keysDir, 'license-ed25519.pem');
  const pubPath = path.resolve(keysDir, 'license-ed25519.pub');
  if (!privPath.startsWith(keysDir + path.sep) || !pubPath.startsWith(keysDir + path.sep)) {
    throw new Error('Invalid signing key path');
  }

  if (fs.existsSync(privPath)) {
    const pem = fs.readFileSync(privPath, 'utf8');
    const privateKey = crypto.createPrivateKey(pem);
    const publicKey = crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
    cachedPrivateKey = privateKey;
    cachedPublicKeyPem = publicKeyPem;
    return { privateKey, publicKeyPem };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  fs.writeFileSync(privPath, privatePem, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKeyPem + '\n', { mode: 0o644 });

  cachedPrivateKey = privateKey;
  cachedPublicKeyPem = publicKeyPem;
  return { privateKey, publicKeyPem };
}

export function getLicensePublicKeyPem(): string {
  return loadOrCreateKeyPair().publicKeyPem;
}

export function signEntitlementPayload(payload: SignedEntitlementPayload): SignedEntitlementEnvelope {
  const { privateKey } = loadOrCreateKeyPair();
  const canonical = serializeCanonicalPayload(payload);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey);
  return {
    payload,
    signature: sig.toString('base64'),
    algorithm: 'ed25519',
  };
}

/**
 * Useful in tests to reset cached keys when environment variables change.
 */
export function resetEntitlementKeyCache(): void {
  cachedPrivateKey = null;
  cachedPublicKeyPem = null;
}
