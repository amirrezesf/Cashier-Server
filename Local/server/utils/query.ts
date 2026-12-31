import { parseNumberInput, normalizeText } from '../../shared/normalize.ts';

export interface ListQuery {
  page: number;
  pageSize: number;
  offset: number;
  search: string;
  sortBy: string;
  sortDir: 'ASC' | 'DESC';
}

export function parseListQuery(
  query: Record<string, unknown>,
  allowedSortColumns: string[],
  defaultSort: string,
  defaultDir: 'ASC' | 'DESC' = 'DESC',
  maxPageSize = 100
): ListQuery {
  const rawPage = parseNumberInput(query.page as string | undefined);
  const rawSize = parseNumberInput(query.pageSize as string | undefined);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize >= 1
      ? Math.min(Math.floor(rawSize), maxPageSize)
      : 20;
  const offset = (page - 1) * pageSize;

  const rawSearch = typeof query.search === 'string' ? normalizeText(query.search) : '';
  const requestedSort = typeof query.sortBy === 'string' ? query.sortBy : defaultSort;
  const sortBy = allowedSortColumns.includes(requestedSort) ? requestedSort : defaultSort;
  const rawDir = String(query.sortDir || defaultDir).toUpperCase();
  const sortDir: 'ASC' | 'DESC' = rawDir === 'ASC' ? 'ASC' : 'DESC';

  return { page, pageSize, offset, search: rawSearch, sortBy, sortDir };
}

export function parsePositiveInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : parseNumberInput(String(raw));
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function paginateResult<T>(items: T[], total: number, page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { items, total, page, pageSize, totalPages };
}
