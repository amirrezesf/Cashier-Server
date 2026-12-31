import { z } from 'zod';

export type SyncRequestStatus = 'PENDING' | 'PROCESSING' | 'SYNCED' | 'CONFLICT' | 'FAILED';

export type SyncBatchStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_ERRORS'
  | 'FAILED';

export type SyncOperationType =
  | 'CREATE_PRODUCT'
  | 'UPDATE_PRODUCT'
  | 'DELETE_PRODUCT'
  | string;

export type SyncLogLevel = 'info' | 'warn' | 'error';

export type SyncHealthStatus = 'healthy' | 'processing' | 'attention' | 'error';

export const SYNC_STATUS_LABELS: Record<SyncRequestStatus, string> = {
  PENDING: 'در انتظار پردازش',
  PROCESSING: 'در حال پردازش',
  SYNCED: 'اعمال شده',
  CONFLICT: 'دارای تعارض',
  FAILED: 'ناموفق',
};

export const SYNC_BATCH_STATUS_LABELS: Record<SyncBatchStatus, string> = {
  PENDING: 'در انتظار',
  PROCESSING: 'در حال اجرا',
  COMPLETED: 'تکمیل شده',
  COMPLETED_WITH_ERRORS: 'تکمیل با خطا/تعارض',
  FAILED: 'ناموفق',
};

export const SYNC_OPERATION_LABELS: Record<string, string> = {
  CREATE_PRODUCT: 'ایجاد کالا',
  UPDATE_PRODUCT: 'ویرایش کالا',
  DELETE_PRODUCT: 'حذف کالا',
};

export const SYNC_HEALTH_LABELS: Record<SyncHealthStatus, string> = {
  healthy: 'همگام و سالم',
  processing: 'در حال پردازش تغییرات',
  attention: 'نیازمند بررسی',
  error: 'خطا در همگام‌سازی',
};

export interface SyncRequestRecord {
  id: string;
  batchId: string | null;
  operationType: string;
  entityType: string;
  entityId: string | null;
  recordVersion: number | null;
  payloadJson: string;
  resultJson: string | null;
  status: SyncRequestStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  isRetryable: boolean;
  conflictDetailsJson: string | null;
  source: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  startedAt: string | null;
  processedAt: string | null;
  updatedAt: string;
}

export interface SyncBatchRecord {
  id: string;
  source: string;
  status: SyncBatchStatus;
  totalCount: number;
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  pendingCount: number;
  restorePointId: string | null;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface SyncChangeHistoryRecord {
  id: number;
  requestUuid: string | null;
  batchId: string | null;
  operationType: string;
  entityType: string;
  entityId: string | null;
  recordVersion: number | null;
  beforeJson: string | null;
  afterJson: string | null;
  undoable: boolean;
  undoneAt: string | null;
  undoneBy: number | null;
  undoneByName: string | null;
  createdAt: string;
}

export interface SyncRestorePointRecord {
  id: string;
  batchId: string | null;
  filename: string;
  sizeBytes: number;
  integrityStatus: 'ok' | 'failed' | 'unknown';
  integrityMessage: string;
  note: string;
  kind: 'restore-point' | 'manual' | 'daily' | 'pre-restore';
  fileExists: boolean;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface SyncLogRecord {
  id: number;
  level: SyncLogLevel;
  event: string;
  batchId: string | null;
  requestUuid: string | null;
  message: string;
  detailsJson: string | null;
  createdAt: string;
}

export interface SyncStatusSummary {
  health: SyncHealthStatus;
  pendingCount: number;
  processingCount: number;
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  lastSuccessfulSyncAt: string | null;
  lastOperation: {
    id: string;
    operationType: string;
    status: SyncRequestStatus;
    errorMessage: string | null;
    processedAt: string | null;
    updatedAt: string;
  } | null;
  restorePointCount: number;
  supportedOperations: string[];
  autoWorkerEnabled: boolean;
  storeId?: string | null;
  machineId?: string;
  deviceId?: string | null;
}

export interface SyncBatchDetailResponse {
  batch: SyncBatchRecord;
  restorePoint: SyncRestorePointRecord | null;
  requests: SyncRequestRecord[];
}

export interface SyncEnqueueItemResult {
  id: string;
  status: SyncRequestStatus;
  duplicate: boolean;
  message?: string;
}

export interface SyncEnqueueResult {
  batchId: string;
  accepted: number;
  duplicates: number;
  items: SyncEnqueueItemResult[];
  processed?: SyncProcessSummary;
}

export interface SyncProcessSummary {
  recoveredCount: number;
  processedCount: number;
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  retriedCount: number;
  batchId: string | null;
  restorePointId: string | null;
}

export const syncRequestInputSchema = z.object({
  id: z.string().uuid('شناسه درخواست باید یک UUID معتبر باشد').optional(),
  operationType: z.string().trim().min(2, 'نوع عملیات الزامی است').max(80),
  payload: z.record(z.string(), z.unknown()),
  recordVersion: z.number().int().positive().nullable().optional(),
  source: z.string().trim().min(1).max(60).optional(),
  maxAttempts: z.number().int().min(1).max(10).optional(),
});

export const syncBatchInputSchema = z.object({
  source: z.string().trim().min(1).max(60).optional().default('api'),
  note: z.string().trim().max(300).optional().default(''),
  autoProcess: z.boolean().optional().default(true),
  requests: z
    .array(syncRequestInputSchema)
    .min(1, 'حداقل یک درخواست باید ارسال شود')
    .max(500, 'حداکثر ۵۰۰ درخواست در هر دسته مجاز است'),
});

export const syncCreateRestorePointSchema = z.object({
  note: z.string().trim().max(300).optional().default('نقطه بازیابی دستی'),
});
