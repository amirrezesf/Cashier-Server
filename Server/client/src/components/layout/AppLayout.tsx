import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, TabBar } from 'glisse';
import {
  BarChart3,
  Bell,
  LogOut,
  Moon,
  Package,
  ScanLine,
  Store,
  Sun,
  WalletCards,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useTheme } from '../../context/ThemeContext.tsx';
import { useScanner } from '../../context/ScannerContext.tsx';
import { useKeyboardShortcuts } from '../../lib/shortcuts.ts';
import { apiRequest } from '../../lib/api.ts';
import { SectionTabs } from '../ui/SectionTabs.tsx';
import { storePath, stripStoreSlug } from '../../lib/storePaths.ts';
import { toPersianDigits } from '../../../../shared/normalize.ts';
import { USER_ROLE_LABELS, type DueReminderSummary, type UserRole } from '../../../../shared/types.ts';
import { toast } from 'sonner';

interface NavEntry {
  to: string;
  label: string;
  fullLabel?: string;
  matchPrefixes: string[];
  roles?: UserRole[];
  badge?: number;
}

export function AppLayout({
  title,
  subtitle,
  toolbarActions,
  hideHeaderTitle = false,
  children,
}: {
  title: string;
  subtitle?: string;
  toolbarActions?: ReactNode;
  hideHeaderTitle?: boolean;
  children: ReactNode;
}) {
  const { user, store, settings, logout, hasFeature } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { openCameraScanner } = useScanner();
  const location = useLocation();
  const navigate = useNavigate();
  const [reminderBadge, setReminderBadge] = useState(0);

  const checksOn = hasFeature('checks');
  const installmentsOn = hasFeature('installments');
  const stockCountsOn = hasFeature('stockCounts');
  const moneyLabel = checksOn ? 'پول و چک' : installmentsOn ? 'پول و اقساط' : 'صندوق و بانک';

  const storeSlug = store?.slug ?? null;
  const activeSubPath = stripStoreSlug(location.pathname, storeSlug);

  useEffect(() => {
    if (!user || !['admin', 'accountant', 'cashier'].includes(user.role) || (!checksOn && !installmentsOn)) {
      setReminderBadge(0);
      return;
    }
    let cancelled = false;
    apiRequest<DueReminderSummary>('/api/reminders/summary?days=7')
      .then((res) => {
        if (cancelled) return;
        setReminderBadge(res.totalBadgeCount || 0);
        const toastKey = `reminders_toasted_store_${storeSlug || 'default'}_user_${user.id}`;
        if (res.totalBadgeCount > 0 && !sessionStorage.getItem(toastKey)) {
          sessionStorage.setItem(toastKey, '1');
          const parts: string[] = [];
          if (res.overdueCount > 0) parts.push(`${toPersianDigits(res.overdueCount)} مورد سررسید گذشته`);
          if (res.dueSoonCount > 0) parts.push(`${toPersianDigits(res.dueSoonCount)} مورد نزدیک به سررسید`);
          toast.warning(`یادآور سررسید: ${parts.join(' و ')}.`, {
            action: {
              label: 'مشاهده',
              onClick: () => navigate(storePath(storeSlug, '/reminders')),
            },
            duration: 7000,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, storeSlug, navigate, checksOn, installmentsOn]);

  // Central Server Store Portal: STRICTLY only the 4 requested top-level sections:
  // انبار و موجودی | کالاها | پول و چک | گزارش‌ها
  const navItems: NavEntry[] = useMemo(
    () => [
      {
        to: storePath(storeSlug, '/warehouses'),
        label: 'انبار و موجودی',
        fullLabel: 'انبار و موجودی',
        matchPrefixes: ['/warehouses', '/movements', '/serials', '/stock-counts'],
      },
      {
        to: storePath(storeSlug, '/products'),
        label: 'کالاها',
        fullLabel: 'کالاها و دسته‌بندی',
        matchPrefixes: ['/products', '/categories', '/import-export'],
      },
      {
        to: storePath(storeSlug, '/treasury'),
        label: moneyLabel,
        matchPrefixes: ['/treasury', '/checks', '/installments', '/reminders'],
        roles: ['admin', 'accountant', 'cashier'],
        badge: checksOn || installmentsOn ? reminderBadge : 0,
      },
      {
        to: storePath(storeSlug, '/reports'),
        label: 'گزارش‌ها',
        matchPrefixes: ['/reports', '/accounting', '/audit'],
        roles: ['admin', 'accountant', 'cashier'],
      },
    ],
    [storeSlug, reminderBadge, moneyLabel, checksOn, installmentsOn]
  );

  const visibleNav = useMemo(
    () => navItems.filter((item) => !item.roles || (user && item.roles.includes(user.role))),
    [navItems, user]
  );

  const isNavActive = (item: NavEntry) =>
    item.matchPrefixes.some((p) => activeSubPath === p || activeSubPath.startsWith(`${p}/`));

  const mobileTabs = useMemo(() => {
    const warehousesHref = storePath(storeSlug, '/warehouses');
    const productsHref = storePath(storeSlug, '/products');
    const treasuryHref = storePath(storeSlug, '/treasury');
    const reportsHref = storePath(storeSlug, '/reports');
    const all = [
      {
        value: warehousesHref,
        label: 'انبار',
        icon: <Warehouse className="h-4 w-4" />,
        href: warehousesHref,
        matchPrefixes: ['/warehouses', '/movements', '/serials', '/stock-counts'],
      },
      {
        value: productsHref,
        label: 'کالاها',
        icon: <Package className="h-4 w-4" />,
        href: productsHref,
        matchPrefixes: ['/products', '/categories', '/import-export'],
      },
      ...(user && ['admin', 'accountant', 'cashier'].includes(user.role)
        ? [
            {
              value: treasuryHref,
              label: moneyLabel,
              icon: <WalletCards className="h-4 w-4" />,
              href: treasuryHref,
              matchPrefixes: ['/treasury', '/checks', '/installments', '/reminders'],
            },
            {
              value: reportsHref,
              label: 'گزارش‌ها',
              icon: <BarChart3 className="h-4 w-4" />,
              href: reportsHref,
              matchPrefixes: ['/reports', '/accounting', '/audit'],
            },
          ]
        : []),
    ];
    return all;
  }, [storeSlug, user, moneyLabel]);

  useKeyboardShortcuts([
    { key: 'KeyB', alt: true, handler: () => openCameraScanner() },
    { key: 'Digit1', alt: true, handler: () => navigate(storePath(storeSlug, '/warehouses')) },
    { key: 'Digit2', alt: true, handler: () => navigate(storePath(storeSlug, '/products')) },
    { key: 'Digit3', alt: true, handler: () => navigate(storePath(storeSlug, '/movements')) },
    ...(stockCountsOn ? [{ key: 'Digit4', alt: true, handler: () => navigate(storePath(storeSlug, '/stock-counts')) }] : []),
  ]);

  const handleLogout = async () => {
    const slug = store?.slug;
    await logout();
    navigate(slug ? `/login/${slug}` : '/login', { replace: true });
  };

  const userInitial = (user?.fullName || 'ک').trim().slice(0, 1);
  const remindersEnabled = checksOn || installmentsOn || hasFeature('smsReminders');

  return (
    <div className="h-[100dvh] w-full overflow-hidden bg-[var(--app-frame)] p-0 sm:p-3 lg:p-4">
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col overflow-hidden bg-[var(--app-canvas)] sm:rounded-[28px] sm:shadow-[var(--app-panel-shadow)]">
        {/* Top bar */}
        <div className="shrink-0 px-3 pt-3 pb-2 sm:px-5 sm:pt-4 lg:px-7">
          <header className="flex h-[58px] items-center justify-between gap-2 rounded-full bg-[var(--app-surface)] px-3 shadow-[var(--app-card-shadow)] sm:px-4">
            {/* Right (RTL start): Brand */}
            <Link
              to={storePath(storeSlug, '/warehouses')}
              className="flex min-w-0 shrink-0 items-center gap-2.5 rounded-full py-1 pl-2 pr-1 transition-opacity hover:opacity-85"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1f1f1f] text-white dark:bg-[#f4f5f7] dark:text-[#14181f]">
                <Store className="h-4.5 w-4.5" strokeWidth={2} />
              </span>
              <span className="max-w-[170px] truncate text-[15px] font-bold text-[var(--app-text)] xl:max-w-[230px]">
                {store?.name || settings.shopName}
              </span>
            </Link>

            {/* Center: ONLY the 4 allowed section pill tabs */}
            <nav
              aria-label="بخش‌های اصلی"
              className="hidden lg:flex min-w-0 items-center justify-center gap-1.5"
            >
              {visibleNav.map((item) => {
                const active = isNavActive(item);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    title={item.fullLabel || item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13.5px] transition-colors ${
                      active
                        ? 'bg-[var(--app-primary-pill)] font-medium text-[var(--app-primary-pill-text)] shadow-sm'
                        : 'bg-[var(--app-canvas)] font-medium text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.badge && item.badge > 0 ? (
                      <span
                        className={`inline-flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold leading-none ${
                          active
                            ? 'bg-[#ef4444] text-white'
                            : 'bg-[var(--app-danger-bg)] text-[var(--app-danger)]'
                        }`}
                      >
                        {toPersianDigits(item.badge)}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </nav>

            {/* Left (RTL end): Utility icons & user menu */}
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={openCameraScanner}
                aria-label="اسکن بارکد با دوربین"
                title="اسکن بارکد"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)] cursor-pointer"
              >
                <ScanLine className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'light' ? 'حالت تاریک' : 'حالت روشن'}
                title={theme === 'light' ? 'حالت تاریک' : 'حالت روشن'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)] cursor-pointer"
              >
                {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>
              {remindersEnabled && user && ['admin', 'accountant', 'cashier'].includes(user.role) && (
                <Link
                  to={storePath(storeSlug, '/reminders')}
                  aria-label="یادآور سررسیدها"
                  title="یادآور سررسیدها"
                  className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]"
                >
                  <Bell className="h-4 w-4" />
                  {reminderBadge > 0 && (
                    <span className="absolute -top-0.5 -left-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#ef4444] px-1 text-[10px] font-bold leading-none text-white">
                      {toPersianDigits(reminderBadge)}
                    </span>
                  )}
                </Link>
              )}
              {user && (
                <Menu
                  aria-label="منوی کاربر"
                  align="end"
                  icon={
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1f1f1f] text-[13px] font-semibold text-white dark:bg-[#f4f5f7] dark:text-[#14181f]">
                      {userInitial}
                    </span>
                  }
                  items={[
                    {
                      label: `${user.fullName} · ${USER_ROLE_LABELS[user.role]}`,
                      disabled: true,
                    },
                    {
                      label: 'خروج از حساب',
                      icon: <LogOut className="h-4 w-4" />,
                      destructive: true,
                      onSelect: () => void handleLogout(),
                    },
                  ]}
                />
              )}
            </div>
          </header>
        </div>

        {/* Scrollable content area */}
        <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 pt-1 pb-24 sm:px-6 lg:px-7 lg:pb-8">
          {!hideHeaderTitle && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-[24px] sm:text-[28px] font-medium leading-tight tracking-[-0.01em] text-[var(--app-text)]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="mt-1 text-[13px] text-[var(--app-text-muted)]">{subtitle}</p>
                )}
              </div>
              {toolbarActions && (
                <div className="flex w-full sm:w-auto max-w-full flex-wrap items-center justify-end gap-2 shrink-0">
                  {toolbarActions}
                </div>
              )}
            </div>
          )}

          {user && <SectionTabs role={user.role} reminderBadge={reminderBadge} />}
          {children}
        </main>
      </div>

      {/* Narrow-screen Glisse TabBar */}
      <div className="fixed inset-x-3 bottom-3 z-40 flex justify-center lg:hidden">
        <TabBar
          items={mobileTabs.map(({ matchPrefixes: _mp, ...tab }) => tab)}
          value={
            mobileTabs.find((t) =>
              t.matchPrefixes.some((p) => activeSubPath === p || activeSubPath.startsWith(`${p}/`))
            )?.value || mobileTabs[0].value
          }
          onValueChange={(val) => navigate(val)}
          link={Link}
        />
      </div>
    </div>
  );
}
