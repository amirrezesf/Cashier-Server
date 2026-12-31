import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, TabBar } from 'glisse';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  ClipboardCheck,
  Home,
  LogOut,
  Moon,
  Package,
  ReceiptText,
  RefreshCw,
  ScanLine,
  Settings,
  ShoppingCart,
  Store,
  Sun,
  Truck,
  WalletCards,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useTheme } from '../../context/ThemeContext.tsx';
import { useScanner } from '../../context/ScannerContext.tsx';
import { useKeyboardShortcuts } from '../../lib/shortcuts.ts';
import { apiRequest } from '../../lib/api.ts';
import { SectionTabs } from '../ui/SectionTabs.tsx';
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
  const { user, settings, logout, hasFeature } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { openCameraScanner } = useScanner();
  const location = useLocation();
  const navigate = useNavigate();
  const [reminderBadge, setReminderBadge] = useState(0);

  const checksOn = hasFeature('checks');
  const installmentsOn = hasFeature('installments');
  const deliveryOn = hasFeature('delivery');
  const stockCountsOn = hasFeature('stockCounts');
  const moneyLabel = checksOn ? 'پول و چک' : installmentsOn ? 'پول و اقساط' : 'صندوق و بانک';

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
        const toastKey = `reminders_toasted_user_${user.id}`;
        if (res.totalBadgeCount > 0 && !sessionStorage.getItem(toastKey)) {
          sessionStorage.setItem(toastKey, '1');
          const parts: string[] = [];
          if (res.overdueCount > 0) parts.push(`${toPersianDigits(res.overdueCount)} مورد سررسید گذشته`);
          if (res.dueSoonCount > 0) parts.push(`${toPersianDigits(res.dueSoonCount)} مورد نزدیک به سررسید`);
          toast.warning(`یادآور سررسید: ${parts.join(' و ')}.`, {
            action: {
              label: 'مشاهده',
              onClick: () => navigate('/reminders'),
            },
            duration: 7000,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, navigate, checksOn, installmentsOn]);

  const isWarehouseOnly = user?.role === 'warehouse';

  // Top-level sections as centered pill tabs, scoped by role and enabled features.
  const navItems: NavEntry[] = useMemo(
    () => [
      {
        to: '/',
        label: 'خانه',
        matchPrefixes: ['/'],
        roles: ['admin', 'accountant'],
      },
      {
        to: '/pos',
        label: 'فروش',
        fullLabel: 'فروش (صندوق)',
        matchPrefixes: ['/pos'],
        roles: ['admin', 'cashier', 'accountant'],
      },
      ...(isWarehouseOnly && !deliveryOn
        ? []
        : [
            {
              to: isWarehouseOnly ? '/deliveries' : '/invoices',
              label: isWarehouseOnly ? 'ارسال و نصب' : 'فاکتورها',
              matchPrefixes: deliveryOn ? ['/invoices', '/deliveries'] : ['/invoices'],
            },
          ]),
      {
        to: '/products',
        label: 'کالاها',
        fullLabel: 'تعریف کالا و دسته‌بندی',
        matchPrefixes: ['/products', '/categories', '/import-export'],
      },
      {
        to: '/warehouses',
        label: 'انبار و موجودی',
        fullLabel: 'انبار و موجودی',
        matchPrefixes: ['/warehouses', '/movements', '/serials', '/stock-counts'],
      },
      {
        to: '/parties',
        label: 'مشتریان',
        fullLabel: 'مشتریان و تأمین‌کنندگان',
        matchPrefixes: ['/parties'],
        roles: ['admin', 'cashier', 'accountant'],
      },
      {
        to: '/treasury',
        label: moneyLabel,
        matchPrefixes: ['/treasury', '/checks', '/installments', '/reminders'],
        roles: ['admin', 'accountant', 'cashier'],
        badge: checksOn || installmentsOn ? reminderBadge : 0,
      },
      {
        to: '/reports',
        label: 'گزارش‌ها',
        matchPrefixes: ['/reports', '/accounting', '/audit'],
        roles: ['admin', 'accountant', 'cashier'],
      },
    ],
    [reminderBadge, isWarehouseOnly, deliveryOn, moneyLabel, checksOn, installmentsOn]
  );

  const visibleNav = navItems.filter(
    (item) => !item.roles || (user && item.roles.includes(user.role))
  );

  const isNavActive = (entry: NavEntry) => {
    if (entry.to === '/') return location.pathname === '/';
    return entry.matchPrefixes.some(
      (prefix) => prefix !== '/' && (location.pathname === prefix || location.pathname.startsWith(`${prefix}/`))
    );
  };

  const mobileTabs = useMemo(() => {
    if (user?.role === 'warehouse') {
      return [
        { value: '/products', label: 'کالاها', icon: <Package className="h-4 w-4" />, href: '/products', matchPrefixes: ['/products', '/categories', '/import-export'] },
        { value: '/warehouses', label: 'انبار', icon: <Warehouse className="h-4 w-4" />, href: '/warehouses', matchPrefixes: ['/warehouses'] },
        { value: '/movements', label: 'گردش', icon: <ArrowLeftRight className="h-4 w-4" />, href: '/movements', matchPrefixes: ['/movements', '/serials'] },
        ...(stockCountsOn
          ? [{ value: '/stock-counts', label: 'شمارش', icon: <ClipboardCheck className="h-4 w-4" />, href: '/stock-counts', matchPrefixes: ['/stock-counts'] }]
          : []),
        ...(deliveryOn
          ? [{ value: '/deliveries', label: 'ارسال', icon: <Truck className="h-4 w-4" />, href: '/deliveries', matchPrefixes: ['/deliveries'] }]
          : []),
      ];
    }
    if (user?.role === 'cashier') {
      return [
        { value: '/pos', label: 'فروش', icon: <ShoppingCart className="h-4 w-4" />, href: '/pos', matchPrefixes: ['/pos'] },
        { value: '/invoices', label: 'فاکتورها', icon: <ReceiptText className="h-4 w-4" />, href: '/invoices', matchPrefixes: ['/invoices', '/deliveries'] },
        { value: '/products', label: 'کالاها', icon: <Package className="h-4 w-4" />, href: '/products', matchPrefixes: ['/products', '/categories', '/import-export'] },
        { value: '/warehouses', label: 'انبار', icon: <Warehouse className="h-4 w-4" />, href: '/warehouses', matchPrefixes: ['/warehouses', '/movements', '/serials', '/stock-counts'] },
        { value: '/treasury', label: moneyLabel, icon: <WalletCards className="h-4 w-4" />, href: '/treasury', matchPrefixes: ['/treasury', '/checks', '/installments', '/reminders'] },
        { value: '/reports', label: 'گزارش‌ها', icon: <BarChart3 className="h-4 w-4" />, href: '/reports', matchPrefixes: ['/reports', '/accounting', '/audit'] },
      ];
    }
    return [
      { value: '/', label: 'خانه', icon: <Home className="h-4 w-4" />, href: '/', matchPrefixes: ['/'] },
      { value: '/pos', label: 'فروش', icon: <ShoppingCart className="h-4 w-4" />, href: '/pos', matchPrefixes: ['/pos'] },
      { value: '/products', label: 'کالاها', icon: <Package className="h-4 w-4" />, href: '/products', matchPrefixes: ['/products', '/categories', '/import-export'] },
      { value: '/warehouses', label: 'انبار', icon: <Warehouse className="h-4 w-4" />, href: '/warehouses', matchPrefixes: ['/warehouses', '/movements', '/serials', '/stock-counts'] },
      { value: '/treasury', label: moneyLabel, icon: <WalletCards className="h-4 w-4" />, href: '/treasury', matchPrefixes: ['/treasury', '/checks', '/installments', '/reminders'] },
      { value: '/reports', label: 'گزارش‌ها', icon: <BarChart3 className="h-4 w-4" />, href: '/reports', matchPrefixes: ['/reports', '/accounting', '/audit'] },
    ];
  }, [user?.role, stockCountsOn, deliveryOn, moneyLabel]);

  // Global keyboard shortcuts (using KeyboardEvent.code so Persian layout works!)
  useKeyboardShortcuts([
    { key: 'KeyB', alt: true, handler: () => openCameraScanner() },
    { key: 'Digit1', alt: true, handler: () => navigate(isWarehouseOnly ? '/products' : '/') },
    { key: 'Digit2', alt: true, handler: () => navigate('/products') },
    { key: 'Digit3', alt: true, handler: () => navigate('/movements') },
    ...(stockCountsOn
      ? [{ key: 'Digit4', alt: true, handler: () => navigate('/stock-counts') }]
      : []),
    { key: 'Digit5', alt: true, handler: () => navigate('/pos') },
    { key: 'Digit6', alt: true, handler: () => navigate('/invoices') },
  ]);

  const handleLogout = async () => {
    if (user) {
      sessionStorage.removeItem(`reminders_toasted_user_${user.id}`);
    }
    await logout();
    toast.success('با موفقیت از حساب کاربری خارج شدید.');
    navigate('/login');
  };

  const settingsActive =
    location.pathname === '/settings' ||
    location.pathname.startsWith('/settings/') ||
    location.pathname === '/sync';
  const userInitial = (user?.fullName || 'ک').trim().charAt(0);
  const remindersEnabled = checksOn || installmentsOn || hasFeature('smsReminders');

  return (
    <div
      className="h-[100dvh] w-full overflow-hidden bg-[var(--app-frame)] p-0 sm:p-4 lg:p-7"
      dir="rtl"
    >
      {/* Framed workspace panel (#F4F5F7, 24px radius, soft shadow) */}
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col overflow-hidden rounded-none sm:rounded-[24px] bg-[var(--app-canvas)] shadow-[var(--app-panel-shadow)]">
        {/* White top navigation bar (fixed inside the panel) */}
        <div className="shrink-0 px-4 pt-4 pb-4 sm:px-6 sm:pt-5 sm:pb-5 lg:px-7 lg:pt-6">
          <header className="flex items-center justify-between gap-3 rounded-full bg-[var(--app-surface)] px-3 py-2 sm:px-4 sm:py-2.5 shadow-[var(--app-card-shadow)]">
            {/* Right (RTL start): Store name & icon */}
            <Link
              to={isWarehouseOnly ? '/products' : '/'}
              className="flex min-w-0 shrink-0 items-center gap-2.5 rounded-full py-1 pl-2 pr-1 transition-opacity hover:opacity-85"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1f1f1f] text-white dark:bg-[#f4f5f7] dark:text-[#14181f]">
                <Store className="h-4.5 w-4.5" strokeWidth={2} />
              </span>
              <span className="max-w-[170px] truncate text-[15px] font-bold text-[var(--app-text)] xl:max-w-[220px]">
                {settings.shopName}
              </span>
            </Link>

            {/* Center: section pill tabs (desktop) */}
            <nav
              aria-label="بخش‌های اصلی"
              className="hidden lg:flex min-w-0 items-center justify-center gap-1 xl:gap-1.5"
            >
              {visibleNav.map((item) => {
                const active = isNavActive(item);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    title={item.fullLabel || item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 xl:px-3 py-2 text-[12px] xl:text-[13px] transition-colors ${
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

            {/* Left (RTL end): Utility icons, settings & user menu */}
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
                  to="/reminders"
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

              {user?.role === 'admin' && (
                <Link
                  to="/settings"
                  aria-label="تنظیمات"
                  title="تنظیمات"
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                    settingsActive
                      ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
                      : 'bg-[var(--app-canvas)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]'
                  }`}
                >
                  <Settings className="h-4 w-4" />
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
                    ...(user.role === 'admin'
                      ? [
                          {
                            label: 'تنظیمات سامانه',
                            icon: <Settings className="h-4 w-4" />,
                            onSelect: () => navigate('/settings'),
                          },
                          {
                            label: 'همگام‌سازی',
                            icon: <RefreshCw className="h-4 w-4" />,
                            onSelect: () => navigate('/settings?tab=sync'),
                          },
                        ]
                      : []),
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

        {/* Scrollable content area only */}
        <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 pt-1 pb-24 sm:px-6 lg:px-7 lg:pb-8">
          {/* Optional default page title row for inner pages */}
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
              t.value === '/'
                ? location.pathname === '/'
                : t.matchPrefixes.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`))
            )?.value || mobileTabs[0].value
          }
          onValueChange={(val) => navigate(val)}
          link={Link}
        />
      </div>
    </div>
  );
}
