import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.tsx';
import { storePath, stripStoreSlug } from '../../lib/storePaths.ts';
import { toPersianDigits } from '../../../../shared/normalize.ts';
import type { FeatureKey } from '../../../../shared/features.ts';
import type { UserRole } from '../../../../shared/types.ts';

interface TabItem {
  to: string;
  label: string;
  roles?: UserRole[];
  feature?: FeatureKey;
  anyFeature?: FeatureKey[];
  badge?: number;
}

export interface SectionGroup {
  key: 'catalog' | 'inventory' | 'invoices' | 'money' | 'reports';
  tabs: TabItem[];
}

export function getSectionTabsForPath(pathname: string, reminderBadge = 0): TabItem[] | null {
  const groups: SectionGroup[] = [
    {
      key: 'catalog',
      tabs: [
        { to: '/products', label: 'تعریف کالا' },
        { to: '/categories', label: 'دسته‌بندی‌ها' },
        { to: '/import-export', label: 'اکسل ورود و خروج', roles: ['admin', 'warehouse', 'accountant'] },
      ],
    },
    {
      key: 'inventory',
      tabs: [
        { to: '/warehouses', label: 'انبار و موجودی' },
        { to: '/movements', label: 'گردش انبار' },
        { to: '/serials', label: 'سریال‌ها', feature: 'serials' },
        { to: '/stock-counts', label: 'انبارگردانی', feature: 'stockCounts' },
      ],
    },
    {
      key: 'invoices',
      tabs: [
        { to: '/invoices', label: 'فاکتورها', roles: ['admin', 'cashier', 'accountant'] },
        { to: '/deliveries', label: 'ارسال و نصب', feature: 'delivery' },
      ],
    },
    {
      key: 'money',
      tabs: [
        { to: '/treasury', label: 'صندوق و بانک', roles: ['admin', 'accountant', 'cashier'] },
        { to: '/checks', label: 'چک‌ها', roles: ['admin', 'accountant', 'cashier'], feature: 'checks' },
        { to: '/installments', label: 'اقساط', roles: ['admin', 'accountant', 'cashier'], feature: 'installments' },
        {
          to: '/reminders',
          label: 'یادآورها',
          roles: ['admin', 'accountant', 'cashier'],
          anyFeature: ['checks', 'installments', 'smsReminders'],
          badge: reminderBadge,
        },
      ],
    },
    {
      key: 'reports',
      tabs: [
        { to: '/reports', label: 'گزارش‌ها و نمودارها', roles: ['admin', 'accountant', 'cashier'] },
        { to: '/accounting', label: 'حسابداری دوبل', roles: ['admin', 'accountant'], feature: 'accounting' },
        { to: '/audit', label: 'گزارش تغییرات', roles: ['admin', 'accountant'] },
      ],
    },
  ];

  const matched = groups.find((g) => g.tabs.some((t) => pathname === t.to || pathname.startsWith(`${t.to}/`)));
  return matched ? matched.tabs : null;
}

export function SectionTabs({ role, reminderBadge = 0 }: { role: UserRole; reminderBadge?: number }) {
  const { pathname } = useLocation();
  const { hasFeature, store } = useAuth();
  const storeSlug = store?.slug ?? null;
  const subPath = stripStoreSlug(pathname, storeSlug);
  const rawTabs = getSectionTabsForPath(subPath, reminderBadge);
  if (!rawTabs) return null;

  const visibleTabs = rawTabs.filter((t) => {
    if (t.roles && !t.roles.includes(role)) return false;
    if (t.feature && !hasFeature(t.feature)) return false;
    if (t.anyFeature && !t.anyFeature.some((k) => hasFeature(k))) return false;
    return true;
  });
  if (visibleTabs.length <= 1) return null;

  return (
    <nav
      aria-label="زیربخش‌ها"
      className="mb-6 flex items-center gap-2 overflow-x-auto pb-1"
    >
      {visibleTabs.map((tab) => {
        const active = subPath === tab.to || subPath.startsWith(`${tab.to}/`);
        return (
          <Link
            key={tab.to}
            to={storePath(storeSlug, tab.to)}
            aria-current={active ? 'page' : undefined}
            className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-[13.5px] transition-colors ${
              active
                ? 'bg-[var(--app-text)] font-semibold text-[var(--app-surface)]'
                : 'bg-[var(--app-surface)] font-medium text-[var(--app-text-muted)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge && tab.badge > 0 ? (
              <span
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[12px] font-semibold leading-none ${
                  active
                    ? 'bg-[var(--app-danger)] text-white'
                    : 'bg-[var(--app-danger-bg)] text-[var(--app-danger)]'
                }`}
              >
                {toPersianDigits(tab.badge)}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
