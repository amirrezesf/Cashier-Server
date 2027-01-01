import { config } from '../config.ts';
import { AppError } from '../utils/errors.ts';
import type {
  CentralActivateLicenseRequest,
  CentralActivateLicenseResponse,
  CentralEnrollDeviceRequest,
  CentralEnrollDeviceResponse,
  CentralReactivateRequest,
  CentralReactivateResponse,
  CentralRemoteAdminRequest,
  CentralRemoteAdminResponse,
  CentralRotateTokenResponse,
  CentralValidateLicenseResponse,
} from '../../shared/licensing.ts';
import type {
  SyncEventEnvelope,
  SyncPullEventsResponse,
  SyncPushEventsResponse,
} from '../../shared/eventSync.ts';

function getBaseUrl(): string {
  const raw = (
    process.env.SERVER_URL ||
    process.env.LICENSE_API_BASE_URL ||
    config.licensing.apiBaseUrl
  )
    .trim()
    .replace(/\/+$/, '');
  return raw;
}

export function isLicenseApiConfigured(): boolean {
  return getBaseUrl().length > 0;
}

function isLocalhostHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

function isBlockedMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === '169.254.169.254' || lower === 'metadata.google.internal';
}

function resolveEndpointUrl(endpointPath: string): string {
  const base = getBaseUrl();
  if (!base) {
    throw new AppError(
      'آدرس سرور مرکزی (SERVER_URL) هنوز تنظیم نشده است.',
      503,
      'LICENSE_API_NOT_CONFIGURED'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(`${base}${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`);
  } catch {
    throw new AppError('آدرس سرویس مرکزی لایسنس نامعتبر است.', 500, 'INVALID_LICENSE_API_URL');
  }

  if (isBlockedMetadataHost(parsed.hostname)) {
    throw new AppError('آدرس سرویس مرکزی مجاز نیست.', 400, 'BLOCKED_LICENSE_API_URL');
  }

  const isHttps = parsed.protocol === 'https:';
  const allowDevLoopback =
    parsed.protocol === 'http:' &&
    process.env.NODE_ENV !== 'production' &&
    isLocalhostHost(parsed.hostname);

  if (!isHttps && !allowDevLoopback) {
    throw new AppError(
      'ارتباط با سرویس مرکزی لایسنس باید فقط از طریق HTTPS انجام شود.',
      400,
      'INSECURE_LICENSE_API_URL'
    );
  }

  return parsed.toString();
}

export class CentralApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly isNetworkError: boolean;
  constructor(message: string, status: number, code: string, isNetworkError = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.isNetworkError = isNetworkError;
  }
}

async function callCentralApi<T>(
  method: 'GET' | 'POST',
  endpointPath: string,
  options: {
    body?: unknown;
    bearerToken?: string | null;
  } = {}
): Promise<T> {
  const url = resolveEndpointUrl(endpointPath);
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.bearerToken) {
    headers.Authorization = `Bearer ${options.bearerToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.licensing.requestTimeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new CentralApiError(
      isAbort
        ? 'زمان انتظار برای پاسخ سرویس مرکزی لایسنس به پایان رسید.'
        : 'امکان برقراری ارتباط با سرویس مرکزی لایسنس وجود ندارد. لطفاً اتصال اینترنت را بررسی کنید.',
      503,
      isAbort ? 'CENTRAL_TIMEOUT' : 'CENTRAL_UNREACHABLE',
      true
    );
  } finally {
    clearTimeout(timer);
  }

  let data: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const msg =
      (typeof data?.message === 'string' && data.message) ||
      (typeof data?.error === 'string' && data.error) ||
      `درخواست توسط سرویس مرکزی رد شد (کد ${res.status}).`;
    const code = (typeof data?.code === 'string' && data.code) || `HTTP_${res.status}`;
    throw new CentralApiError(msg, res.status, code, false);
  }

  if (!data) {
    throw new CentralApiError('پاسخ نامعتبر از سرویس مرکزی لایسنس دریافت شد.', 502, 'INVALID_RESPONSE');
  }

  return data as unknown as T;
}

/**
 * Documented client-side contract for the external Central Registration & Licensing Service.
 * This local app NEVER implements the central server or fabricates successful responses.
 */
export const registrationClient = {
  isConfigured: isLicenseApiConfigured,

  activateLicense(body: CentralActivateLicenseRequest): Promise<CentralActivateLicenseResponse> {
    return callCentralApi<CentralActivateLicenseResponse>('POST', '/v1/licenses/activate', {
      body,
    });
  },

  enrollDevice(body: CentralEnrollDeviceRequest): Promise<CentralEnrollDeviceResponse> {
    return callCentralApi<CentralEnrollDeviceResponse>('POST', '/v1/devices/enroll', {
      body,
    });
  },

  setupRemoteAdmin(body: CentralRemoteAdminRequest): Promise<CentralRemoteAdminResponse> {
    return callCentralApi<CentralRemoteAdminResponse>('POST', '/v1/accounts/remote-admin', {
      body,
    });
  },

  getRegistrationStatus(deviceToken: string): Promise<CentralValidateLicenseResponse> {
    return callCentralApi<CentralValidateLicenseResponse>('GET', '/v1/devices/status', {
      bearerToken: deviceToken,
    });
  },

  validateLicense(
    deviceToken: string,
    body: { store_id: string; machine_id: string; app_version: string }
  ): Promise<CentralValidateLicenseResponse> {
    return callCentralApi<CentralValidateLicenseResponse>('POST', '/v1/licenses/validate', {
      bearerToken: deviceToken,
      body,
    });
  },

  rotateDeviceToken(
    deviceToken: string,
    body: { store_id: string; machine_id: string; device_id: string }
  ): Promise<CentralRotateTokenResponse> {
    return callCentralApi<CentralRotateTokenResponse>('POST', '/v1/devices/token/rotate', {
      bearerToken: deviceToken,
      body,
    });
  },

  reactivateDevice(body: CentralReactivateRequest): Promise<CentralReactivateResponse> {
    return callCentralApi<CentralReactivateResponse>('POST', '/v1/devices/reactivate', {
      body,
    });
  },

  deactivateDevice(
    deviceToken: string,
    body: { store_id: string; machine_id: string; device_id: string; reason: string }
  ): Promise<{ ok: boolean; status?: string }> {
    return callCentralApi<{ ok: boolean; status?: string }>('POST', '/v1/devices/deactivate', {
      bearerToken: deviceToken,
      body,
    });
  },

  async uploadBackupFile(
    deviceToken: string,
    params: {
      buffer: Buffer;
      filename: string;
      restore?: boolean;
      note?: string;
      timeoutMs?: number;
    }
  ): Promise<{
    ok: boolean;
    backup?: { id?: number; filename?: string; sizeBytes?: number; createdAt?: string };
    restored?: boolean;
  }> {
    const url = resolveEndpointUrl('/v1/sync/backup');
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.buffer)], { type: 'application/octet-stream' });
    form.append('file', blob, params.filename);
    form.append('restore', params.restore === false ? 'false' : 'true');
    if (params.note) {
      form.append('note', params.note);
    }

    const controller = new AbortController();
    const timeoutMs = Math.max(5_000, params.timeoutMs ?? 60_000);
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${deviceToken}`,
        },
        body: form,
        signal: controller.signal,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new CentralApiError(
        isAbort
          ? 'زمان انتظار برای ارسال فایل پشتیبان به سرور مرکزی به پایان رسید.'
          : 'امکان برقراری ارتباط با سرور مرکزی برای ارسال فایل پشتیبان وجود ندارد.',
        503,
        isAbort ? 'CENTRAL_TIMEOUT' : 'CENTRAL_UNREACHABLE',
        true
      );
    } finally {
      clearTimeout(timer);
    }

    let data: Record<string, unknown> | null = null;
    try {
      const text = await res.text();
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      const msg =
        (typeof data?.message === 'string' && data.message) ||
        (typeof data?.error === 'string' && data.error) ||
        `ارسال فایل پشتیبان توسط سرور مرکزی رد شد (کد ${res.status}).`;
      const code = (typeof data?.code === 'string' && data.code) || `HTTP_${res.status}`;
      throw new CentralApiError(msg, res.status, code, res.status >= 500 || res.status === 429);
    }

    return (data ?? { ok: true }) as {
      ok: boolean;
      backup?: { id?: number; filename?: string; sizeBytes?: number; createdAt?: string };
      restored?: boolean;
    };
  },

  async pushSyncEvents(
    deviceToken: string,
    events: SyncEventEnvelope[]
  ): Promise<SyncPushEventsResponse> {
    return callCentralApi<SyncPushEventsResponse>('POST', '/v1/sync/events/push', {
      body: { events },
      bearerToken: deviceToken,
    });
  },

  async pullSyncEvents(
    deviceToken: string,
    sinceSeq: number,
    limit = 100
  ): Promise<SyncPullEventsResponse> {
    const qs = new URLSearchParams({
      sinceSeq: String(Math.max(0, Math.floor(sinceSeq))),
      limit: String(Math.min(200, Math.max(1, Math.floor(limit)))),
    });
    return callCentralApi<SyncPullEventsResponse>(
      'GET',
      `/v1/sync/events/pull?${qs.toString()}`,
      { bearerToken: deviceToken }
    );
  },
};

