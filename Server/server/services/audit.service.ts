import { auditRepo } from '../repositories/audit.repo.ts';
import type { AuthUser } from '../../shared/types.ts';
import type { DatabaseSync } from 'node:sqlite';

export function logAudit(
  params: {
    actor: AuthUser | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    before?: unknown;
    after?: unknown;
    ipAddress?: string;
  },
  db?: DatabaseSync
): void {
  auditRepo.insert(
    {
      userId: params.actor?.id ?? null,
      username: params.actor?.username ?? null,
      fullName: params.actor?.fullName ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      before: sanitizeForAudit(params.before),
      after: sanitizeForAudit(params.after),
      ipAddress: params.ipAddress,
    },
    db
  );
}

function sanitizeForAudit(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeForAudit);
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === 'password' || k === 'passwordHash' || k === 'password_hash' || k === 'token') continue;
    copy[k] = sanitizeForAudit(v);
  }
  return copy;
}
