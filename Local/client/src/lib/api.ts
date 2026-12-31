import type { ApiGetPath, ApiGetResponseMap, StripQuery } from '../../../shared/api.ts';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;

  constructor(message: string, status: number, code?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

type ApiMutatingMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

type ValidGetUrl<U extends string, T> = StripQuery<U> extends ApiGetPath
  ? [unknown] extends [T]
    ? U
    : [T] extends [ApiGetResponseMap[StripQuery<U>]]
      ? [ApiGetResponseMap[StripQuery<U>]] extends [T]
        ? U
        : [
            never,
            'API response type mismatch',
            StripQuery<U>,
            'expected',
            ApiGetResponseMap[StripQuery<U>],
          ]
      : [
          never,
          'API response type mismatch',
          StripQuery<U>,
          'expected',
          ApiGetResponseMap[StripQuery<U>],
        ]
  : U;

type GetReturnType<U extends string, T> = StripQuery<U> extends ApiGetPath
  ? ApiGetResponseMap[StripQuery<U>]
  : T;

async function performRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');

  if (options?.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.headers.get('content-type')?.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      throw new ApiError(
        data?.error || 'خطا در ارتباط با سرور. دوباره تلاش کنید.',
        res.status,
        data?.code,
        data
      );
    }
    return data as T;
  }

  if (!res.ok) {
    throw new ApiError('خطا در ارتباط با سرور. دوباره تلاش کنید.', res.status);
  }
  return undefined as T;
}

export function apiRequest<T = unknown, U extends string = string>(
  url: U & ValidGetUrl<U, T>,
  options?: Omit<RequestInit, 'method'> & { method?: 'GET' }
): Promise<GetReturnType<U, T>>;
export function apiRequest<T = unknown>(
  url: string,
  options: Omit<RequestInit, 'method'> & { method: ApiMutatingMethod }
): Promise<T>;
export function apiRequest<T = unknown>(url: string, options?: RequestInit): Promise<T> {
  return performRequest<T>(url, options);
}

export function apiGet<K extends ApiGetPath>(
  url: K | `${K}?${string}`,
  options?: Omit<RequestInit, 'method'>
): Promise<ApiGetResponseMap[K]> {
  return performRequest<ApiGetResponseMap[K]>(url, options);
}

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined | null>
): '' | `?${string}` {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}
