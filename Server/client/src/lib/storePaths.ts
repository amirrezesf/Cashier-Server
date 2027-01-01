import { useAuth } from '../context/AuthContext.tsx';

export const STORE_SUB_PATHS = [
  '/warehouses',
  '/movements',
  '/serials',
  '/stock-counts',
  '/products',
  '/categories',
  '/import-export',
  '/treasury',
  '/checks',
  '/installments',
  '/reminders',
  '/reports',
  '/accounting',
  '/audit',
] as const;

/**
 * Builds a store-scoped URL path such as `/example-store/warehouses`.
 * Preserves query strings and hashes on `subPath`.
 */
export function storePath(slug: string | null | undefined, subPath: string): string {
  const cleanSub = subPath.startsWith('/') ? subPath : `/${subPath}`;
  if (!slug) return cleanSub;
  return `/${encodeURIComponent(slug.toLowerCase())}${cleanSub}`;
}

/**
 * Strips the leading `/:slug` prefix from `pathname` so nav/tab active matching
 * can compare against canonical sub-paths like `/warehouses`.
 */
export function stripStoreSlug(pathname: string, slug: string | null | undefined): string {
  if (!slug) return pathname;
  const prefix = `/${slug.toLowerCase()}`;
  const lower = pathname.toLowerCase();
  if (lower === prefix) return '/';
  if (lower.startsWith(`${prefix}/`)) {
    return pathname.slice(prefix.length);
  }
  return pathname;
}

export function useStoreSlug(): string | null {
  const { store } = useAuth();
  return store?.slug ?? null;
}
