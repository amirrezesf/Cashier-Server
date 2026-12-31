import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Input, Menu, Spinner } from 'glisse';
import {
  AlertTriangle,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { StoreFormModal } from '../components/central/StoreFormModal.tsx';
import { StoreManageModal } from '../components/central/StoreManageModal.tsx';
import { formatJalali } from '../../../shared/jalali.ts';
import { toPersianDigits } from '../../../shared/normalize.ts';
import {
  STORE_BACKUP_SOURCE_LABELS,
  STORE_LICENSE_STATUS_LABELS,
  type CentralOverviewStats,
  type StoreBackupItem,
  type StoreSummary,
} from '../../../shared/types.ts';

type AdminTab = 'stores' | 'licenses' | 'backups' | 'settings';

function formatBytes(bytes: number): string {
  if (!bytes) return '۰ بایت';
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits((bytes / 1024).toFixed(1))} KB`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} MB`;
}

export function CentralAdminPage() {
  const { owner, centralSettings, setCentralSettings, ownerLogout } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [activeTab, setActiveTab] = useState<AdminTab>('stores');
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<CentralOverviewStats | null>(null);
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [backups, setBackups] = useState<StoreBackupItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expiring' | 'blocked'>('all');
  const [backupStoreFilter, setBackupStoreFilter] = useState<string>('all');

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreSummary | null>(null);
  const [manageStoreId, setManageStoreId] = useState<number | null>(null);
  const [manageInitialTab, setManageInitialTab] = useState<'license' | 'users' | 'backups' | 'sync'>('license');
  const [confirmDeleteStore, setConfirmDeleteStore] = useState<StoreSummary | null>(null);

  // Settings form
  const [serverTitle, setServerTitle] = useState(centralSettings.serverTitle);
  const [backupKeepCount, setBackupKeepCount] = useState(String(centralSettings.backupKeepCount));
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Quick backup upload in backups tab
  const [uploadStoreId, setUploadStoreId] = useState<string>('');
  const [busyBackupId, setBusyBackupId] = useState<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const loadAll = useCallback(async () => {
    try {
      const [ov, bkp] = await Promise.all([
        apiRequest<{
          stats: CentralOverviewStats;
          stores: StoreSummary[];
          settings: { serverTitle: string; backupKeepCount: number };
        }>('/api/admin/overview'),
        apiRequest<{ items: StoreBackupItem[] }>('/api/admin/backups'),
      ]);
      setStats(ov.stats);
      setStores(ov.stores);
      setBackups(bkp.items);
      if (ov.settings) {
        setCentralSettings(ov.settings);
        setServerTitle(ov.settings.serverTitle);
        setBackupKeepCount(String(ov.settings.backupKeepCount));
      }
      if (!uploadStoreId && ov.stores.length > 0) {
        setUploadStoreId(String(ov.stores[0].id));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات سرور مرکزی.');
    } finally {
      setLoading(false);
    }
  }, [setCentralSettings, uploadStoreId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stores.filter((s) => {
      const matchesQ =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.phone.includes(q) ||
        s.licenseKey.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (statusFilter === 'active') return s.isActive && s.effectiveLicenseStatus === 'active';
      if (statusFilter === 'expiring') {
        return s.isActive && s.effectiveLicenseStatus === 'active' && s.daysUntilExpiry <= 30;
      }
      if (statusFilter === 'blocked') {
        return !s.isActive || s.effectiveLicenseStatus !== 'active';
      }
      return true;
    });
  }, [stores, search, statusFilter]);

  const filteredBackups = useMemo(() => {
    if (backupStoreFilter === 'all') return backups;
    return backups.filter((b) => String(b.storeId) === backupStoreFilter);
  }, [backups, backupStoreFilter]);

  const copyLoginUrl = async (slug: string) => {
    const url = `${window.location.origin}/login/${slug}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`لینک ورود فروشگاه کپی شد: /login/${slug}`);
    } catch {
      toast.error('کپی انجام نشد.');
    }
  };

  const quickLicenseAction = async (
    store: StoreSummary,
    action: 'renew_days' | 'suspend' | 'activate',
    days?: number
  ) => {
    try {
      await apiRequest(`/api/admin/stores/${store.id}/license`, {
        method: 'POST',
        body: JSON.stringify({ action, days }),
      });
      toast.success('وضعیت لایسنس به‌روزرسانی شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'عملیات ناموفق بود.');
    }
  };

  const handleInstantBackup = async (storeId: number) => {
    try {
      await apiRequest(`/api/admin/stores/${storeId}/backups`, {
        method: 'POST',
        body: JSON.stringify({ note: 'پشتیبان دستی از پنل مرکزی' }),
      });
      toast.success('نسخه پشتیبان ذخیره شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'پشتیبان‌گیری ناموفق بود.');
    }
  };

  const handleRestoreBackup = async (b: StoreBackupItem) => {
    setBusyBackupId(b.id);
    try {
      await apiRequest(`/api/admin/stores/${b.storeId}/backups/${b.id}/restore`, {
        method: 'POST',
      });
      toast.success(`دیتابیس «${b.storeName}» بازیابی شد.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی ناموفق بود.');
    } finally {
      setBusyBackupId(null);
    }
  };

  const handleDeleteBackup = async (b: StoreBackupItem) => {
    setBusyBackupId(b.id);
    try {
      await apiRequest(`/api/admin/backups/${b.id}`, { method: 'DELETE' });
      toast.success('پشتیبان حذف شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف ناموفق بود.');
    } finally {
      setBusyBackupId(null);
    }
  };

  const handleUploadBackupFile = async (file: File) => {
    if (!uploadStoreId) {
      toast.error('ابتدا فروشگاه مقصد را انتخاب کنید.');
      return;
    }
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('restore', 'true');
      form.append('note', 'آپلود از تب پشتیبان‌ها');
      await apiRequest(`/api/admin/stores/${uploadStoreId}/backups/upload`, {
        method: 'POST',
        body: form,
      });
      toast.success('فایل پشتیبان آپلود و روی سرور بازیابی شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'آپلود فایل ناموفق بود.');
    } finally {
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleDeleteStore = async () => {
    if (!confirmDeleteStore) return;
    try {
      await apiRequest(`/api/admin/stores/${confirmDeleteStore.id}`, { method: 'DELETE' });
      toast.success(`فروشگاه «${confirmDeleteStore.name}» حذف شد.`);
      setConfirmDeleteStore(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف فروشگاه ناموفق بود.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await apiRequest<{ serverTitle: string; backupKeepCount: number }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          serverTitle: serverTitle.trim(),
          backupKeepCount: Number(backupKeepCount) || 20,
        }),
      });
      setCentralSettings(updated);
      toast.success('تنظیمات سرور مرکزی ذخیره شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await apiRequest('/api/admin/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      toast.success('رمز عبور مالک سرور با موفقیت تغییر کرد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر رمز عبور ناموفق بود.');
    } finally {
      setSavingPassword(false);
    }
  };

  const openManage = (storeId: number, tab: 'license' | 'users' | 'backups' | 'sync') => {
    setManageStoreId(storeId);
    setManageInitialTab(tab);
  };

  const navItems: Array<{ key: AdminTab; label: string }> = [
    { key: 'stores', label: 'فروشگاه‌ها' },
    { key: 'licenses', label: 'لایسنس‌ها' },
    { key: 'backups', label: 'پشتیبان‌ها' },
    { key: 'settings', label: 'تنظیمات سرور' },
  ];

  const getStoreBadge = (s: StoreSummary) => {
    if (!s.isActive) return { tone: 'danger' as const, label: 'غیرفعال' };
    if (s.effectiveLicenseStatus === 'suspended') return { tone: 'danger' as const, label: 'معلق' };
    if (s.effectiveLicenseStatus === 'expired') return { tone: 'danger' as const, label: 'منقضی' };
    if (s.daysUntilExpiry <= 30) return { tone: 'warning' as const, label: `${toPersianDigits(s.daysUntilExpiry)} روز مانده` };
    return { tone: 'success' as const, label: 'فعال' };
  };

  return (
    <div
      className="h-[100dvh] w-full overflow-hidden bg-[var(--app-frame)] p-0 sm:p-3 lg:p-4"
      dir="rtl"
    >
      <div className="mx-auto flex h-full w-full max-w-[1440px] flex-col overflow-hidden bg-[var(--app-canvas)] sm:rounded-[28px] sm:shadow-[var(--app-panel-shadow)]">
        {/* Top bar */}
        <div className="shrink-0 px-3 pt-3 pb-2 sm:px-5 sm:pt-4 lg:px-7">
          <header className="flex h-[58px] items-center justify-between gap-2 rounded-full bg-[var(--app-surface)] px-3 shadow-[var(--app-card-shadow)] sm:px-4">
            <div className="flex min-w-0 shrink-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]">
                <Server className="h-4.5 w-4.5" />
              </span>
              <span className="max-w-[190px] truncate text-[15px] font-bold text-[var(--app-text)] xl:max-w-[260px]">
                {centralSettings.serverTitle}
              </span>
            </div>

            <nav className="hidden md:flex items-center gap-1.5">
              {navItems.map((item) => {
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setActiveTab(item.key)}
                    className={`rounded-full px-4 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)] shadow-sm'
                        : 'bg-[var(--app-canvas)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="تغییر پوسته"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] cursor-pointer"
              >
                {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>
              <Menu
                aria-label="منوی مالک"
                align="end"
                icon={
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--app-primary-pill)] text-[13px] font-semibold text-[var(--app-primary-pill-text)]">
                    {(owner?.fullName || 'م').slice(0, 1)}
                  </span>
                }
                items={[
                  { label: `${owner?.fullName || 'مالک سرور'} (${owner?.username || ''})`, disabled: true },
                  {
                    label: 'تنظیمات سرور',
                    icon: <Settings className="h-4 w-4" />,
                    onSelect: () => setActiveTab('settings'),
                  },
                  {
                    label: 'خروج از پنل مالک',
                    icon: <LogOut className="h-4 w-4" />,
                    destructive: true,
                    onSelect: () => void ownerLogout(),
                  },
                ]}
              />
            </div>
          </header>

          {/* Mobile tabs */}
          <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1 md:hidden">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                  activeTab === item.key
                    ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
                    : 'bg-[var(--app-surface)] text-[var(--app-text-muted)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Main scrollable area */}
        <main className="flex-1 overflow-y-auto px-4 pt-2 pb-8 sm:px-6 lg:px-7">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-sm text-[var(--app-text-muted)]">
              <Spinner size="md" />
              <span>در حال بارگذاری اطلاعات سرور مرکزی...</span>
            </div>
          ) : (
            <div className="space-y-6">
              {/* KPI cards */}
              {stats && activeTab !== 'settings' && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-[18px] bg-[var(--app-surface)] p-4 shadow-[var(--app-card-shadow)]">
                    <div className="flex items-center justify-between text-[12.5px] text-[var(--app-text-muted)]">
                      <span>کل فروشگاه‌ها</span>
                      <Store className="h-4 w-4" />
                    </div>
                    <div className="mt-2 text-[26px] font-bold text-[var(--app-text)] kpi-value">
                      {toPersianDigits(stats.totalStores)}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)]">
                      {toPersianDigits(stats.activeStores)} فروشگاه فعال
                    </div>
                  </div>
                  <div className="rounded-[18px] bg-[var(--app-surface)] p-4 shadow-[var(--app-card-shadow)]">
                    <div className="flex items-center justify-between text-[12.5px] text-[var(--app-text-muted)]">
                      <span>در حال انقضا (۳۰ روز)</span>
                      <AlertTriangle className="h-4 w-4 text-[var(--app-warning)]" />
                    </div>
                    <div className="mt-2 text-[26px] font-bold text-[var(--app-warning)] kpi-value">
                      {toPersianDigits(stats.expiringSoonStores)}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)]">نیازمند پیگیری تمدید</div>
                  </div>
                  <div className="rounded-[18px] bg-[var(--app-surface)] p-4 shadow-[var(--app-card-shadow)]">
                    <div className="flex items-center justify-between text-[12.5px] text-[var(--app-text-muted)]">
                      <span>غیرفعال / منقضی</span>
                      <ShieldAlert className="h-4 w-4 text-[var(--app-danger)]" />
                    </div>
                    <div className="mt-2 text-[26px] font-bold text-[var(--app-danger)] kpi-value">
                      {toPersianDigits(stats.expiredOrSuspendedStores)}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)]">ورود مسدود شده</div>
                  </div>
                  <div className="rounded-[18px] bg-[var(--app-surface)] p-4 shadow-[var(--app-card-shadow)]">
                    <div className="flex items-center justify-between text-[12.5px] text-[var(--app-text-muted)]">
                      <span>پشتیبان‌های ذخیره‌شده</span>
                      <DatabaseBackup className="h-4 w-4" />
                    </div>
                    <div className="mt-2 text-[26px] font-bold text-[var(--app-text)] kpi-value">
                      {toPersianDigits(stats.totalBackups)}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)] tabular-nums">
                      حجم کل: {formatBytes(stats.totalStorageBytes)}
                    </div>
                  </div>
                </div>
              )}

              {/* STORES TAB */}
              {activeTab === 'stores' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-[22px] font-bold text-[var(--app-text)]">مدیریت فروشگاه‌ها</h1>
                      <p className="text-[13px] text-[var(--app-text-muted)]">
                        هر فروشگاه لینک ورود اختصاصی (`/login/xxx`) و دیتابیس کاملاً ایزوله دارد.
                      </p>
                    </div>
                    <Button
                      variant="filled"
                      onClick={() => { setEditingStore(null); setFormOpen(true); }}
                      icon={<Plus className="h-4 w-4" />}
                    >
                      افزودن فروشگاه جدید
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-full sm:w-72">
                      <Input
                        value={search}
                        onValueChange={setSearch}
                        placeholder="جستجو نام، لینک، مالک یا لایسنس..."
                        icon={<Search className="h-4 w-4" />}
                      />
                    </div>
                    {(['all', 'active', 'expiring', 'blocked'] as const).map((key) => {
                      const labels = {
                        all: 'همه',
                        active: 'فعال',
                        expiring: 'نزدیک انقضا',
                        blocked: 'غیرفعال / منقضی',
                      };
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setStatusFilter(key)}
                          className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                            statusFilter === key
                              ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
                              : 'bg-[var(--app-surface)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)]'
                          }`}
                        >
                          {labels[key]}
                        </button>
                      );
                    })}
                  </div>

                  <div className="overflow-x-auto rounded-[20px] bg-[var(--app-surface)] shadow-[var(--app-card-shadow)]">
                    <table className="w-full min-w-[820px] border-collapse text-right text-[13px]">
                      <thead>
                        <tr className="border-b border-[var(--app-divider)] text-[12px] text-[var(--app-text-muted)]">
                          <th className="px-4 py-3 font-medium">فروشگاه</th>
                          <th className="px-4 py-3 font-medium">لینک ورود اختصاصی</th>
                          <th className="px-4 py-3 font-medium">وضعیت لایسنس</th>
                          <th className="px-4 py-3 font-medium">محتوای دیتابیس</th>
                          <th className="px-4 py-3 font-medium">آخرین پشتیبان</th>
                          <th className="px-4 py-3 font-medium text-left">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--app-divider)]">
                        {filteredStores.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-10 text-center text-[var(--app-text-muted)]">
                              فروشگاهی یافت نشد.
                            </td>
                          </tr>
                        ) : (
                          filteredStores.map((s) => {
                            const badge = getStoreBadge(s);
                            return (
                              <tr key={s.id} className="hover:bg-[var(--app-table-hover)] transition-colors">
                                <td className="px-4 py-3.5">
                                  <div className="font-semibold text-[var(--app-text)]">{s.name}</div>
                                  <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)]">
                                    {s.ownerName || '—'} {s.phone ? `· ${s.phone}` : ''}
                                  </div>
                                </td>
                                <td className="px-4 py-3.5">
                                  <div className="flex items-center gap-1.5">
                                    <code className="rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[12px] text-[var(--app-text)]" dir="ltr">
                                      /login/{s.slug}
                                    </code>
                                    <button
                                      type="button"
                                      onClick={() => void copyLoginUrl(s.slug)}
                                      className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text-muted)] hover:text-[var(--app-text)] cursor-pointer"
                                      title="کپی لینک ورود"
                                    >
                                      <Copy className="h-3.5 w-3.5" />
                                    </button>
                                    <a
                                      href={`/login/${s.slug}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
                                      title="باز کردن صفحه ورود فروشگاه"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                  </div>
                                </td>
                                <td className="px-4 py-3.5">
                                  <Badge tone={badge.tone}>{badge.label}</Badge>
                                  <div className="mt-1 text-[11.5px] text-[var(--app-text-muted)] tabular-nums">
                                    تا {formatJalali(s.licenseExpiresAt)}
                                  </div>
                                </td>
                                <td className="px-4 py-3.5 text-[12px] text-[var(--app-text-muted)] tabular-nums">
                                  <div>{toPersianDigits(s.metrics.productCount)} کالا · {toPersianDigits(s.metrics.warehouseCount)} انبار</div>
                                  <div>{toPersianDigits(s.metrics.userCount)} کاربر · {formatBytes(s.metrics.dbSizeBytes)}</div>
                                </td>
                                <td className="px-4 py-3.5 text-[12px] text-[var(--app-text-muted)] tabular-nums">
                                  <div>{s.lastBackupAt ? formatJalali(s.lastBackupAt, true) : 'ثبت نشده'}</div>
                                  <div>{toPersianDigits(s.backupCount)} نسخه</div>
                                </td>
                                <td className="px-4 py-3.5">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <Button size="sm" variant="filled" onClick={() => openManage(s.id, 'license')}>
                                      مدیریت
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="glass"
                                      onClick={() => openManage(s.id, 'users')}
                                      title="کاربران فروشگاه"
                                      icon={<Users className="h-3.5 w-3.5" />}
                                    />
                                    <Button
                                      size="sm"
                                      variant="glass"
                                      onClick={() => void handleInstantBackup(s.id)}
                                      title="پشتیبان فوری"
                                      icon={<DatabaseBackup className="h-3.5 w-3.5" />}
                                    />
                                    <Button
                                      size="sm"
                                      variant="glass"
                                      onClick={() => { setEditingStore(s); setFormOpen(true); }}
                                      title="ویرایش مشخصات"
                                      icon={<Settings className="h-3.5 w-3.5" />}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteStore(s)}
                                      className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--app-danger-bg)] text-[var(--app-danger)] hover:opacity-85 cursor-pointer"
                                      title="حذف فروشگاه"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* LICENSES TAB */}
              {activeTab === 'licenses' && (
                <div className="space-y-4">
                  <div>
                    <h1 className="text-[22px] font-bold text-[var(--app-text)]">مدیریت لایسنس فروشگاه‌ها</h1>
                    <p className="text-[13px] text-[var(--app-text-muted)]">
                      تمدید سریع، تعلیق موقت یا بررسی کلیدهای لایسنس تمام فروشگاه‌ها
                    </p>
                  </div>
                  <div className="overflow-x-auto rounded-[20px] bg-[var(--app-surface)] shadow-[var(--app-card-shadow)]">
                    <table className="w-full min-w-[780px] border-collapse text-right text-[13px]">
                      <thead>
                        <tr className="border-b border-[var(--app-divider)] text-[12px] text-[var(--app-text-muted)]">
                          <th className="px-4 py-3 font-medium">فروشگاه</th>
                          <th className="px-4 py-3 font-medium">کلید لایسنس</th>
                          <th className="px-4 py-3 font-medium">وضعیت</th>
                          <th className="px-4 py-3 font-medium">تاریخ انقضا</th>
                          <th className="px-4 py-3 font-medium">سقف کاربر</th>
                          <th className="px-4 py-3 font-medium text-left">اقدام سریع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--app-divider)]">
                        {stores.map((s) => (
                          <tr key={s.id} className="hover:bg-[var(--app-table-hover)]">
                            <td className="px-4 py-3.5">
                              <div className="font-semibold text-[var(--app-text)]">{s.name}</div>
                              <div className="text-[11.5px] text-[var(--app-text-muted)]" dir="ltr">/login/{s.slug}</div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-1.5">
                                <code className="text-[12px] font-medium text-[var(--app-text)]" dir="ltr">{s.licenseKey}</code>
                                <button
                                  type="button"
                                  onClick={() => void navigator.clipboard.writeText(s.licenseKey).then(() => toast.success('کلید کپی شد.'))}
                                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text-muted)] hover:text-[var(--app-text)] cursor-pointer"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <Badge
                                tone={
                                  s.effectiveLicenseStatus === 'active'
                                    ? s.daysUntilExpiry <= 30 ? 'warning' : 'success'
                                    : 'danger'
                                }
                              >
                                {STORE_LICENSE_STATUS_LABELS[s.effectiveLicenseStatus]}
                              </Badge>
                            </td>
                            <td className="px-4 py-3.5 tabular-nums">
                              <div className="font-medium text-[var(--app-text)]">{formatJalali(s.licenseExpiresAt)}</div>
                              <div className="text-[11.5px] text-[var(--app-text-muted)]">
                                {s.daysUntilExpiry >= 0 ? `${toPersianDigits(s.daysUntilExpiry)} روز مانده` : `${toPersianDigits(Math.abs(s.daysUntilExpiry))} روز گذشته`}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 tabular-nums text-[var(--app-text-muted)]">
                              {toPersianDigits(s.metrics.userCount)} / {toPersianDigits(s.maxUsers)}
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex items-center justify-end gap-1.5">
                                <Button size="sm" variant="filled" onClick={() => void quickLicenseAction(s, 'renew_days', 30)}>
                                  +۳۰ روز
                                </Button>
                                <Button size="sm" variant="glass" onClick={() => void quickLicenseAction(s, 'renew_days', 365)}>
                                  +۱ سال
                                </Button>
                                {s.effectiveLicenseStatus === 'suspended' ? (
                                  <Button size="sm" variant="glass" onClick={() => void quickLicenseAction(s, 'activate')} icon={<ShieldCheck className="h-3.5 w-3.5" />} />
                                ) : (
                                  <Button size="sm" variant="glass" onClick={() => void quickLicenseAction(s, 'suspend')} icon={<ShieldAlert className="h-3.5 w-3.5" />} />
                                )}
                                <Button size="sm" variant="glass" onClick={() => openManage(s.id, 'license')} icon={<KeyRound className="h-3.5 w-3.5" />} />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* BACKUPS TAB */}
              {activeTab === 'backups' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-[22px] font-bold text-[var(--app-text)]">مرکز پشتیبان‌گیری فروشگاه‌ها</h1>
                      <p className="text-[13px] text-[var(--app-text-muted)]">
                        مشاهده، دانلود، آپلود از کامپیوتر محلی فروشگاه و بازیابی دیتابیس‌ها
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={uploadStoreId}
                        onChange={(e) => setUploadStoreId(e.target.value)}
                        className="h-9.5 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-4 text-[13px] text-[var(--app-text)]"
                      >
                        {stores.map((s) => (
                          <option key={s.id} value={String(s.id)}>{s.name}</option>
                        ))}
                      </select>
                      <input
                        ref={uploadInputRef}
                        type="file"
                        accept=".db,.sqlite,.sqlite3"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadBackupFile(file);
                        }}
                      />
                      <Button variant="filled" onClick={() => uploadInputRef.current?.click()} icon={<Upload className="h-4 w-4" />}>
                        آپلود و بازیابی (.db)
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBackupStoreFilter('all')}
                      className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                        backupStoreFilter === 'all'
                          ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
                          : 'bg-[var(--app-surface)] text-[var(--app-text-muted)]'
                      }`}
                    >
                      همه فروشگاه‌ها ({toPersianDigits(backups.length)})
                    </button>
                    {stores.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setBackupStoreFilter(String(s.id))}
                        className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                          backupStoreFilter === String(s.id)
                            ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
                            : 'bg-[var(--app-surface)] text-[var(--app-text-muted)]'
                        }`}
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>

                  <div className="overflow-x-auto rounded-[20px] bg-[var(--app-surface)] shadow-[var(--app-card-shadow)]">
                    <table className="w-full min-w-[760px] border-collapse text-right text-[13px]">
                      <thead>
                        <tr className="border-b border-[var(--app-divider)] text-[12px] text-[var(--app-text-muted)]">
                          <th className="px-4 py-3 font-medium">فروشگاه</th>
                          <th className="px-4 py-3 font-medium">نام فایل</th>
                          <th className="px-4 py-3 font-medium">منبع</th>
                          <th className="px-4 py-3 font-medium">حجم</th>
                          <th className="px-4 py-3 font-medium">تاریخ ثبت</th>
                          <th className="px-4 py-3 font-medium text-left">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--app-divider)]">
                        {filteredBackups.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-10 text-center text-[var(--app-text-muted)]">
                              نسخه پشتیبانی ثبت نشده است.
                            </td>
                          </tr>
                        ) : (
                          filteredBackups.map((b) => (
                            <tr key={b.id} className="hover:bg-[var(--app-table-hover)]">
                              <td className="px-4 py-3.5">
                                <div className="font-semibold text-[var(--app-text)]">{b.storeName}</div>
                                <div className="text-[11.5px] text-[var(--app-text-muted)]" dir="ltr">/login/{b.storeSlug}</div>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="text-[12px] text-[var(--app-text)]" dir="ltr">{b.filename}</div>
                                {b.note && <div className="text-[11.5px] text-[var(--app-text-muted)]">{b.note}</div>}
                              </td>
                              <td className="px-4 py-3.5">
                                <Badge tone={b.source === 'sync' ? 'accent' : b.source === 'pre-restore' ? 'warning' : 'neutral'}>
                                  {STORE_BACKUP_SOURCE_LABELS[b.source]}
                                </Badge>
                              </td>
                              <td className="px-4 py-3.5 tabular-nums text-[var(--app-text-muted)]">
                                {formatBytes(b.sizeBytes)}
                              </td>
                              <td className="px-4 py-3.5 tabular-nums text-[var(--app-text-muted)]">
                                {formatJalali(b.createdAt, true)}
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex items-center justify-end gap-1.5">
                                  <a
                                    href={`/api/admin/backups/${b.id}/download`}
                                    className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
                                    title="دانلود"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </a>
                                  <Button
                                    size="sm"
                                    variant="glass"
                                    loading={busyBackupId === b.id}
                                    onClick={() => void handleRestoreBackup(b)}
                                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                                  >
                                    بازیابی
                                  </Button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteBackup(b)}
                                    className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--app-danger-bg)] text-[var(--app-danger)] hover:opacity-85 cursor-pointer"
                                    title="حذف"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* SETTINGS TAB */}
              {activeTab === 'settings' && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <form
                    onSubmit={handleSaveSettings}
                    className="space-y-4 rounded-[20px] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)]"
                  >
                    <h2 className="text-[17px] font-bold text-[var(--app-text)]">تنظیمات عمومی سرور مرکزی</h2>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-[var(--app-text)]">عنوان پنل مرکزی</label>
                      <Input value={serverTitle} onValueChange={setServerTitle} required />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-[var(--app-text)]">
                        تعداد نسخه‌های پشتیبان نگهداری‌شده به ازای هر فروشگاه
                      </label>
                      <Input type="number" value={backupKeepCount} onValueChange={setBackupKeepCount} min={1} max={200} required />
                    </div>
                    <Button type="submit" variant="filled" loading={savingSettings}>
                      ذخیره تنظیمات
                    </Button>
                  </form>

                  <form
                    onSubmit={handleChangePassword}
                    className="space-y-4 rounded-[20px] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)]"
                  >
                    <h2 className="text-[17px] font-bold text-[var(--app-text)]">تغییر رمز عبور مالک سرور</h2>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-[var(--app-text)]">رمز عبور فعلی</label>
                      <Input type="password" value={currentPassword} onValueChange={setCurrentPassword} dir="ltr" className="text-left" required />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-[var(--app-text)]">رمز عبور جدید</label>
                      <Input type="password" value={newPassword} onValueChange={setNewPassword} dir="ltr" className="text-left" placeholder="حداقل ۶ کاراکتر" required />
                    </div>
                    <Button type="submit" variant="filled" loading={savingPassword}>
                      تغییر رمز عبور
                    </Button>
                  </form>

                  <div className="space-y-2 rounded-[20px] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)] lg:col-span-2">
                    <h2 className="text-[16px] font-bold text-[var(--app-text)]">آدرس وب‌سرویس دریافت خودکار پشتیبان از فروشگاه‌ها</h2>
                    <p className="text-[12.5px] text-[var(--app-text-muted)]">
                      نرم‌افزار نصب‌شده روی کامپیوتر هر فروشگاه می‌تواند با ارسال کلید اختصاصی خود (در بخش «مدیریت ← همگام‌سازی») آخرین فایل دیتابیس را مستقیماً به این سرور بفرستد:
                    </p>
                    <code className="block rounded-[12px] bg-[var(--app-canvas)] p-3.5 text-[12px] leading-relaxed text-[var(--app-text)]" dir="ltr">
                      POST {window.location.origin}/api/sync/backup{'\n'}
                      x-store-slug: &lt;store-slug&gt;{'\n'}
                      x-store-api-key: &lt;store-api-key&gt;{'\n'}
                      Content-Type: multipart/form-data (fields: file, restore=true, note=...)
                    </code>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <StoreFormModal
        open={formOpen}
        editingStore={editingStore}
        onClose={() => setFormOpen(false)}
        onSaved={() => void loadAll()}
      />

      <StoreManageModal
        storeId={manageStoreId}
        initialTab={manageInitialTab}
        onClose={() => setManageStoreId(null)}
        onChanged={() => void loadAll()}
      />

      {confirmDeleteStore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-[420px] rounded-[20px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-[var(--app-panel-shadow)]" dir="rtl">
            <h3 className="text-[17px] font-bold text-[var(--app-danger)]">حذف دائمی فروشگاه</h3>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--app-text)]">
              آیا از حذف کامل فروشگاه «<strong>{confirmDeleteStore.name}</strong>» به همراه دیتابیس و تمام پشتیبان‌های آن مطمئن هستید؟ این عملیات قابل بازگشت نیست.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="glass" onClick={() => setConfirmDeleteStore(null)}>انصراف</Button>
              <Button variant="filled" onClick={() => void handleDeleteStore()}>حذف کامل</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
