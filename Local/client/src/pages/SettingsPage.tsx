import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Dialog, Input, Modal, SegmentedControl, Switch } from 'glisse';
import {
  AlertTriangle,
  Check,
  CloudUpload,
  DatabaseBackup,
  Download,
  Edit,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { MissingSerialsModal } from '../components/serials/MissingSerialsModal.tsx';
import { StoreRegistrationCard } from '../components/settings/StoreRegistrationCard.tsx';
import { SyncManagementPanel } from './SyncPage.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ALWAYS_ON_FEATURES,
  FEATURE_GROUP_LABELS,
  getFeaturesByGroup,
  type FeatureBlocker,
  type FeatureFlags,
  type FeatureGroup,
  type FeatureKey,
  type MissingSerialProduct,
} from '../../../shared/features.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import { formatNumber, parseNumberInput, toPersianDigits } from '../../../shared/normalize.ts';
import {
  USER_ROLE_LABELS,
  type AuthUser,
  type BackupFileInfo,
  type BackupUploadSummary,
  type ShopSettings,
  type UserRole,
} from '../../../shared/types.ts';

type SettingsTab = 'shop' | 'license' | 'features' | 'users' | 'backup' | 'sync';

const VALID_TABS = new Set<SettingsTab>(['shop', 'license', 'features', 'users', 'backup', 'sync']);

function parseTab(raw: string | null): SettingsTab {
  if (raw && VALID_TABS.has(raw as SettingsTab)) return raw as SettingsTab;
  return 'shop';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${formatNumber(Math.round(bytes / 1024))} کیلوبایت`;
  return `${formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10)} مگابایت`;
}

function formatSampleMoney(currency: 'toman' | 'rial'): string {
  return currency === 'toman' ? `${formatNumber(1_250_000)} تومان` : `${formatNumber(12_500_000)} ریال`;
}

function getBackupKindLabel(kind: BackupFileInfo['kind']): string {
  if (kind === 'daily') return 'پشتیبان روزانه';
  if (kind === 'pre-restore') return 'قبل از بازیابی';
  if (kind === 'restore-point') return 'نقطه بازیابی دسته';
  return 'دستی';
}

function getBackupUploadBadge(
  status: BackupFileInfo['uploadStatus']
): { tone: 'success' | 'accent' | 'warning' | 'danger'; label: string } | null {
  if (status === 'UPLOADED') return { tone: 'success', label: 'ارسال شده' };
  if (status === 'UPLOADING') return { tone: 'accent', label: 'در حال ارسال' };
  if (status === 'PENDING') return { tone: 'warning', label: 'در صف ارسال' };
  if (status === 'FAILED') return { tone: 'danger', label: 'خطا در ارسال' };
  return null;
}

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'دسترسی کامل به تنظیمات، کاربران، پشتیبان‌گیری، قیمت خرید، سود و تمام گزارش‌ها.',
  accountant: 'دسترسی به فاکتورها، خزانه‌داری، حسابداری، گزارش‌های مالی و مشاهده قیمت خرید و سود.',
  cashier: 'فروش و صدور فاکتور، مشتریان و دریافت/پرداخت؛ قیمت خرید و سود در سرور پنهان است.',
  warehouse: 'مدیریت کالاها، انبار، گردش موجودی، شمارش و ارسال؛ قیمت خرید و سود در سرور پنهان است.',
};

const NAV_SECTIONS: Array<{
  value: SettingsTab;
  label: string;
  description: string;
  icon: typeof Store;
}> = [
  {
    value: 'shop',
    label: 'فروشگاه و چاپ',
    description: 'نام، لوگو، واحد پول و فاکتور',
    icon: Store,
  },
  {
    value: 'license',
    label: 'لایسنس و هویت',
    description: 'Store ID، وضعیت لایسنس و دستگاه',
    icon: KeyRound,
  },
  {
    value: 'features',
    label: 'امکانات',
    description: 'فعال‌سازی بخش‌های اختیاری',
    icon: SlidersHorizontal,
  },
  {
    value: 'users',
    label: 'کاربران و نقش‌ها',
    description: 'مدیریت حساب‌ها و دسترسی',
    icon: Users,
  },
  {
    value: 'backup',
    label: 'پشتیبان و بازیابی',
    description: 'نسخه‌های ایمن دیتابیس',
    icon: DatabaseBackup,
  },
  {
    value: 'sync',
    label: 'همگام‌سازی',
    description: 'صف تغییرات و نقاط بازیابی',
    icon: RefreshCw,
  },
];

function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor?: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label
        htmlFor={htmlFor}
        className="text-[13px] font-medium text-[var(--app-text)]"
      >
        {children}
      </label>
      {hint && (
        <span className="text-[12px] text-[var(--app-text-muted)]">{hint}</span>
      )}
    </div>
  );
}

function SectionBlock({
  title,
  description,
  first = false,
  children,
}: {
  title: string;
  description?: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={first ? '' : 'mt-7 border-t border-[var(--app-divider)] pt-7'}>
      <div className="mb-4">
        <h3 className="text-[15px] font-semibold text-[var(--app-text)]">{title}</h3>
        {description && (
          <p className="mt-1 text-[13px] leading-5 text-[var(--app-text-muted)]">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className="divide-y divide-[var(--app-divider)]" aria-busy="true" aria-label="در حال بارگذاری">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="flex items-center justify-between gap-4 py-3.5 animate-pulse">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="h-9 w-9 shrink-0 rounded-full bg-[var(--app-surface-subtle)]" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3.5 w-36 rounded-md bg-[var(--app-surface-subtle)]" />
              <div className="h-3 w-52 max-w-full rounded-md bg-[var(--app-surface-subtle)]" />
            </div>
          </div>
          <div className="h-8 w-20 shrink-0 rounded-full bg-[var(--app-surface-subtle)]" />
        </div>
      ))}
    </div>
  );
}

function ErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-danger-bg)] text-[var(--app-danger)]">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <div className="space-y-1">
        <p className="text-[14px] font-medium text-[var(--app-text)]">{message}</p>
        <p className="text-[13px] text-[var(--app-text-muted)]">لطفاً اتصال به سرور محلی را بررسی کرده و دوباره تلاش کنید.</p>
      </div>
      <Button variant="glass" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={onRetry}>
        تلاش مجدد
      </Button>
    </div>
  );
}

export function SettingsPage() {
  const { settings, setSettings, features, setFeatures, user: currentUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get('tab'));
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const selectTab = useCallback(
    (next: SettingsTab) => {
      const params = new URLSearchParams(searchParams);
      if (next === 'shop') {
        params.delete('tab');
      } else {
        params.set('tab', next);
      }
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  // Optional features state
  const [draftFeatures, setDraftFeatures] = useState<FeatureFlags>(features);
  const [featureBlockers, setFeatureBlockers] = useState<FeatureBlocker[]>([]);
  const [featuresLoading, setFeaturesLoading] = useState(false);
  const [featuresError, setFeaturesError] = useState<string | null>(null);
  const [savingFeatures, setSavingFeatures] = useState(false);
  const [missingSerials, setMissingSerials] = useState<MissingSerialProduct[]>([]);
  const [missingSerialsOpen, setMissingSerialsOpen] = useState(false);

  // Shop form
  const [shopName, setShopName] = useState(settings.shopName);
  const [displayCurrency, setDisplayCurrency] = useState<'toman' | 'rial'>(settings.displayCurrency);
  const [allowNegativeStock, setAllowNegativeStock] = useState(settings.allowNegativeStock);
  const [defaultLabelSize, setDefaultLabelSize] = useState<ShopSettings['defaultLabelSize']>(
    settings.defaultLabelSize
  );
  const [defaultInvoicePaperSize, setDefaultInvoicePaperSize] = useState<ShopSettings['defaultInvoicePaperSize']>(
    settings.defaultInvoicePaperSize || 'a4'
  );
  const [phone, setPhone] = useState(settings.phone);
  const [address, setAddress] = useState(settings.address);
  const [vatRate, setVatRate] = useState(String(settings.vatRate ?? 10));
  const [economicCode, setEconomicCode] = useState(settings.economicCode || '');
  const [nationalId, setNationalId] = useState(settings.nationalId || '');
  const [postalCode, setPostalCode] = useState(settings.postalCode || '');
  const [invoiceHeader, setInvoiceHeader] = useState(settings.invoiceHeader || '');
  const [invoiceFooter, setInvoiceFooter] = useState(settings.invoiceFooter || '');
  const [warrantyTerms, setWarrantyTerms] = useState(settings.warrantyTerms || '');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Users
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [uName, setUName] = useState('');
  const [uFullName, setUFullName] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<UserRole>('cashier');
  const [uActive, setUActive] = useState(true);
  const [savingUser, setSavingUser] = useState(false);

  // Backups
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [uploadSummary, setUploadSummary] = useState<BackupUploadSummary | null>(null);
  const [cloudConfigured, setCloudConfigured] = useState(true);
  const [hasDeviceToken, setHasDeviceToken] = useState(true);
  const [retryingPending, setRetryingPending] = useState(false);
  const [uploadingFilename, setUploadingFilename] = useState<string | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [isDraggingBackup, setIsDraggingBackup] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreTargetFilename, setRestoreTargetFilename] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const resetShopDraft = useCallback(() => {
    setShopName(settings.shopName);
    setDisplayCurrency(settings.displayCurrency);
    setAllowNegativeStock(settings.allowNegativeStock);
    setDefaultLabelSize(settings.defaultLabelSize);
    setDefaultInvoicePaperSize(settings.defaultInvoicePaperSize || 'a4');
    setPhone(settings.phone);
    setAddress(settings.address);
    setVatRate(String(settings.vatRate ?? 10));
    setEconomicCode(settings.economicCode || '');
    setNationalId(settings.nationalId || '');
    setPostalCode(settings.postalCode || '');
    setInvoiceHeader(settings.invoiceHeader || '');
    setInvoiceFooter(settings.invoiceFooter || '');
    setWarrantyTerms(settings.warrantyTerms || '');
  }, [settings]);

  useEffect(() => {
    resetShopDraft();
  }, [resetShopDraft]);

  useEffect(() => {
    setDraftFeatures(features);
  }, [features]);

  const loadFeatures = useCallback(async () => {
    setFeaturesLoading(true);
    setFeaturesError(null);
    try {
      const res = await apiRequest<{
        features: FeatureFlags;
        blockers: FeatureBlocker[];
      }>('/api/features');
      setDraftFeatures(res.features);
      setFeatureBlockers(res.blockers || []);
    } catch (err) {
      setFeaturesError(err instanceof Error ? err.message : 'دریافت فهرست امکانات انجام نشد.');
    } finally {
      setFeaturesLoading(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const res = await apiRequest<{ items: AuthUser[] }>('/api/users');
      setUsers(res.items);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'دریافت فهرست کاربران انجام نشد.');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupsError(null);
    try {
      const res = await apiRequest<{
        items: BackupFileInfo[];
        uploadSummary?: BackupUploadSummary;
        cloudConfigured?: boolean;
        hasDeviceToken?: boolean;
      }>('/api/backups');
      setBackups(res.items);
      if (res.uploadSummary) setUploadSummary(res.uploadSummary);
      if (typeof res.cloudConfigured === 'boolean') setCloudConfigured(res.cloudConfigured);
      if (typeof res.hasDeviceToken === 'boolean') setHasDeviceToken(res.hasDeviceToken);
    } catch (err) {
      setBackupsError(err instanceof Error ? err.message : 'دریافت فهرست پشتیبان‌ها انجام نشد.');
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'features') void loadFeatures();
    if (tab === 'users') void loadUsers();
    if (tab === 'backup') void loadBackups();
  }, [tab, loadFeatures, loadUsers, loadBackups]);

  const shopNameTrimmed = shopName.trim();
  const parsedVat = parseNumberInput(vatRate);
  const shopNameError = !shopNameTrimmed ? 'وارد کردن نام فروشگاه الزامی است.' : null;
  const vatRateError =
    vatRate.trim() === '' || !Number.isFinite(parsedVat) || parsedVat < 0 || parsedVat > 100
      ? 'نرخ مالیات باید عددی بین ۰ تا ۱۰۰ باشد.'
      : null;

  const isShopDirty = useMemo(() => {
    return (
      shopName !== settings.shopName ||
      displayCurrency !== settings.displayCurrency ||
      allowNegativeStock !== settings.allowNegativeStock ||
      defaultLabelSize !== settings.defaultLabelSize ||
      defaultInvoicePaperSize !== (settings.defaultInvoicePaperSize || 'a4') ||
      phone !== settings.phone ||
      address !== settings.address ||
      vatRate !== String(settings.vatRate ?? 10) ||
      economicCode !== (settings.economicCode || '') ||
      nationalId !== (settings.nationalId || '') ||
      postalCode !== (settings.postalCode || '') ||
      invoiceHeader !== (settings.invoiceHeader || '') ||
      invoiceFooter !== (settings.invoiceFooter || '') ||
      warrantyTerms !== (settings.warrantyTerms || '')
    );
  }, [
    shopName,
    displayCurrency,
    allowNegativeStock,
    defaultLabelSize,
    defaultInvoicePaperSize,
    phone,
    address,
    vatRate,
    economicCode,
    nationalId,
    postalCode,
    invoiceHeader,
    invoiceFooter,
    warrantyTerms,
    settings,
  ]);

  const changedFeatureCount = useMemo(() => {
    let count = 0;
    (['sales', 'stock', 'services'] as FeatureGroup[]).forEach((group) => {
      getFeaturesByGroup(group).forEach((item) => {
        if (item.unavailableReason) return;
        if (draftFeatures[item.key] !== features[item.key]) count += 1;
      });
    });
    return count;
  }, [draftFeatures, features]);

  const isFeaturesDirty = changedFeatureCount > 0;

  const blockerByKey = useMemo(
    () => new Map(featureBlockers.map((b) => [b.key, b])),
    [featureBlockers]
  );

  const handleSaveFeatures = async () => {
    setSavingFeatures(true);
    try {
      const res = await apiRequest<{
        features: FeatureFlags;
        serialsNewlyEnabled: boolean;
        missingSerials: MissingSerialProduct[];
        blockers: FeatureBlocker[];
      }>('/api/features', {
        method: 'PUT',
        body: JSON.stringify(draftFeatures),
      });
      setFeatures(res.features);
      setDraftFeatures(res.features);
      setFeatureBlockers(res.blockers || []);
      toast.success('تنظیمات امکانات فروشگاه ذخیره شد.');
      if (res.serialsNewlyEnabled && res.missingSerials.length > 0) {
        setMissingSerials(res.missingSerials);
        setMissingSerialsOpen(true);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره امکانات انجام نشد.');
      void loadFeatures();
    } finally {
      setSavingFeatures(false);
    }
  };

  const handleSaveSettings = async () => {
    if (shopNameError) {
      toast.error(shopNameError);
      return;
    }
    if (vatRateError) {
      toast.error(vatRateError);
      return;
    }
    setSavingSettings(true);
    try {
      const updated = await apiRequest<ShopSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          shopName: shopNameTrimmed,
          displayCurrency,
          allowNegativeStock,
          defaultLabelSize,
          defaultInvoicePaperSize,
          phone,
          address,
          vatRate: parsedVat,
          economicCode,
          nationalId,
          postalCode,
          invoiceHeader,
          invoiceFooter,
          warrantyTerms,
        }),
      });
      setSettings(updated);
      toast.success('تنظیمات فروشگاه ذخیره شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleUploadLogo = async (file: File) => {
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const updated = await apiRequest<ShopSettings>('/api/settings/logo', {
        method: 'POST',
        body: fd,
      });
      setSettings(updated);
      toast.success('لوگوی فروشگاه بارگذاری شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بارگذاری لوگو ناموفق بود.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setUploadingLogo(true);
    try {
      const updated = await apiRequest<ShopSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ shopLogoUrl: '' }),
      });
      setSettings(updated);
      toast.success('لوگوی فروشگاه حذف شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف لوگو ناموفق بود.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const openUserModal = (u: AuthUser | null) => {
    setEditingUser(u);
    if (u) {
      setUName(u.username);
      setUFullName(u.fullName);
      setUPassword('');
      setURole(u.role);
      setUActive(u.isActive);
    } else {
      setUName('');
      setUFullName('');
      setUPassword('');
      setURole('cashier');
      setUActive(true);
    }
    setUserModalOpen(true);
  };

  const isEditingSelf = Boolean(editingUser && currentUser && editingUser.id === currentUser.id);
  const passwordTooShort =
    (!editingUser && uPassword.length > 0 && uPassword.length < 4) ||
    (Boolean(editingUser) && uPassword.length > 0 && uPassword.length < 4);
  const canSubmitUser =
    Boolean(uFullName.trim()) &&
    (Boolean(editingUser) ? uPassword.length === 0 || uPassword.length >= 4 : Boolean(uName.trim()) && uPassword.length >= 4);

  const handleSaveUser = async () => {
    if (!canSubmitUser) {
      toast.error('لطفاً فیلدهای الزامی را تکمیل کنید (رمز عبور حداقل ۴ کاراکتر).');
      return;
    }
    setSavingUser(true);
    try {
      if (editingUser) {
        await apiRequest(`/api/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName: uFullName.trim(),
            password: uPassword || undefined,
            role: uRole,
            isActive: uActive,
          }),
        });
        toast.success('اطلاعات کاربر ویرایش شد.');
      } else {
        await apiRequest('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            username: uName.trim(),
            fullName: uFullName.trim(),
            password: uPassword,
            role: uRole,
            isActive: uActive,
          }),
        });
        toast.success('کاربر جدید ایجاد شد.');
      }
      setUserModalOpen(false);
      void loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره کاربر ناموفق بود.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await apiRequest('/api/backups', { method: 'POST' });
      toast.success('نسخه پشتیبان جدید ایجاد شد و در صف ارسال به سرور قرار گرفت.');
      void loadBackups();
      window.setTimeout(() => void loadBackups(), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد پشتیبان ناموفق بود.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleUploadPending = async () => {
    setRetryingPending(true);
    try {
      const res = await apiRequest<{ ok: boolean; queued: number }>('/api/backups/upload-pending', {
        method: 'POST',
      });
      toast.success(
        res.queued > 0
          ? `${toPersianDigits(res.queued)} نسخه پشتیبان در صف ارسال قرار گرفت.`
          : 'مورد معلقی برای ارسال وجود ندارد.'
      );
      void loadBackups();
      window.setTimeout(() => void loadBackups(), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ارسال نسخه‌های معلق ناموفق بود.');
    } finally {
      setRetryingPending(false);
    }
  };

  const handleUploadSingleBackup = async (filename: string) => {
    setUploadingFilename(filename);
    try {
      await apiRequest(`/api/backups/${encodeURIComponent(filename)}/upload`, {
        method: 'POST',
      });
      toast.success('نسخه پشتیبان در صف ارسال به سرور مرکزی قرار گرفت.');
      void loadBackups();
      window.setTimeout(() => void loadBackups(), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ارسال پشتیبان به سرور ناموفق بود.');
    } finally {
      setUploadingFilename(null);
    }
  };

  const handlePickBackupFile = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.db') && !lower.endsWith('.sqlite')) {
      toast.error('فقط فایل‌های پشتیبان با پسوند ‎.db یا ‎.sqlite پشتیبانی می‌شوند.');
      return;
    }
    setRestoreFile(file);
  };

  const handleBackupDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingBackup(false);
    handlePickBackupFile(e.dataTransfer.files?.[0]);
  };

  const confirmRestore = async () => {
    setRestoring(true);
    try {
      if (restoreFile) {
        const fd = new FormData();
        fd.append('file', restoreFile);
        await apiRequest('/api/backups/restore', { method: 'POST', body: fd });
      } else if (restoreTargetFilename) {
        await apiRequest(`/api/backups/restore/${encodeURIComponent(restoreTargetFilename)}`, {
          method: 'POST',
        });
      }
      toast.success('بازیابی اطلاعات با موفقیت انجام شد. در حال بازخوانی صفحه...');
      setRestoreFile(null);
      setRestoreTargetFilename(null);
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی دیتابیس ناموفق بود.');
    } finally {
      setRestoring(false);
    }
  };

  const tabDirtyMap: Partial<Record<SettingsTab, boolean>> = {
    shop: isShopDirty,
    features: isFeaturesDirty,
  };

  return (
    <AppLayout
      title="تنظیمات"
      subtitle="پیکربندی فروشگاه، امکانات اختیاری، دسترسی کاربران و نسخه‌های پشتیبان"
    >
      <div className={`${tab === 'sync' ? 'max-w-7xl' : 'max-w-5xl'} space-y-5 lg:grid lg:grid-cols-[248px_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0`}>
        {/* Mobile & tablet navigation */}
        <div className="lg:hidden overflow-x-auto pb-1">
          <SegmentedControl
            value={tab}
            onValueChange={(v) => selectTab(parseTab(v))}
            items={[
              { value: 'shop', label: isShopDirty ? 'فروشگاه •' : 'فروشگاه' },
              { value: 'license', label: 'لایسنس' },
              { value: 'features', label: isFeaturesDirty ? 'امکانات •' : 'امکانات' },
              { value: 'users', label: 'کاربران' },
              { value: 'backup', label: 'پشتیبان' },
              { value: 'sync', label: 'همگام‌سازی' },
            ]}
          />
        </div>

        {/* Desktop sticky category rail */}
        <aside className="hidden lg:block lg:sticky lg:top-2">
          <nav
            aria-label="بخش‌های تنظیمات"
            className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] p-2 shadow-[var(--app-card-shadow)]"
          >
            <div className="space-y-1">
              {NAV_SECTIONS.map((section) => {
                const Icon = section.icon;
                const active = tab === section.value;
                const dirty = Boolean(tabDirtyMap[section.value]);
                return (
                  <button
                    key={section.value}
                    type="button"
                    onClick={() => selectTab(section.value)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-right transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)] shadow-sm'
                        : 'text-[var(--app-text)] hover:bg-[var(--app-surface-subtle)]'
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        active ? 'text-[var(--app-primary-pill-text)]' : 'text-[var(--app-text-muted)]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13.5px] font-semibold">{section.label}</span>
                        {dirty && (
                          <span
                            className={`shrink-0 text-[11px] font-medium ${
                              active ? 'text-[var(--app-primary-pill-text)]/85' : 'text-[var(--app-warning)]'
                            }`}
                          >
                            ویرایش‌شده
                          </span>
                        )}
                      </div>
                      <p
                        className={`mt-0.5 truncate text-[12px] ${
                          active ? 'text-[var(--app-primary-pill-text)]/75' : 'text-[var(--app-text-muted)]'
                        }`}
                      >
                        {section.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </nav>
        </aside>

        {/* Active settings panel */}
        <div className="min-w-0">
          {tab === 'shop' && (
            <div className="space-y-4">
              <Card>
                <CardHeader
                  title="فروشگاه و تنظیمات چاپ"
                  subtitle="اطلاعات هویتی، واحد نمایش پول، مالیات و متون روی فاکتورهای چاپی"
                />

                {/* Section 1: Identity & Logo */}
                <SectionBlock
                  first
                  title="هویت و لوگوی فروشگاه"
                  description="این اطلاعات در بالای اپلیکیشن و سربرگ فاکتورهای A4، A5 و حرارتی نمایش داده می‌شود."
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor="settings-shop-name">نام فروشگاه *</FieldLabel>
                      <Input
                        id="settings-shop-name"
                        size="lg"
                        value={shopName}
                        onValueChange={setShopName}
                        placeholder="مثلاً: فروشگاه لوازم خانگی ..."
                        aria-invalid={Boolean(shopNameError)}
                      />
                      {shopNameError && (
                        <p className="mt-1.5 text-[12px] text-[var(--app-danger)]">{shopNameError}</p>
                      )}
                    </div>

                    <div>
                      <FieldLabel htmlFor="settings-phone">شماره تماس</FieldLabel>
                      <Input
                        id="settings-phone"
                        size="lg"
                        value={phone}
                        onValueChange={setPhone}
                        dir="ltr"
                        placeholder="021-12345678"
                        className="text-right kpi-value"
                      />
                    </div>

                    <div>
                      <FieldLabel htmlFor="settings-invoice-paper-size">
                        اندازه پیش‌فرض چاپ فاکتور
                      </FieldLabel>
                      <GlassSelect
                        size="lg"
                        aria-label="اندازه پیش‌فرض چاپ فاکتور"
                        value={defaultInvoicePaperSize}
                        onValueChange={(v) =>
                          setDefaultInvoicePaperSize(v as ShopSettings['defaultInvoicePaperSize'])
                        }
                        items={[
                          { value: 'a4', label: 'A4 رسمی (۲۱۰ × ۲۹۷ میلی‌متر)' },
                          { value: 'a5', label: 'A5 نیم‌برگ (۱۴۸ × ۲۱۰ میلی‌متر)' },
                          { value: 'thermal80', label: 'فیش حرارتی ۸۰ میلی‌متر' },
                        ]}
                      />
                      <p className="mt-1.5 text-[12px] text-[var(--app-text-muted)]">
                        به‌عنوان پیش‌فرض در پنجره چاپ مرورگر و صندوق تنظیم می‌شود.
                      </p>
                    </div>

                    <div>
                      <FieldLabel htmlFor="settings-label-size">اندازه پیش‌فرض برچسب بارکد</FieldLabel>
                      <GlassSelect
                        size="lg"
                        aria-label="اندازه پیش‌فرض برچسب بارکد"
                        value={defaultLabelSize}
                        onValueChange={(v) => setDefaultLabelSize(v as ShopSettings['defaultLabelSize'])}
                        items={[
                          { value: '40x25', label: '۴۰ × ۲۵ میلی‌متر' },
                          { value: '50x30', label: '۵۰ × ۳۰ میلی‌متر' },
                          { value: '58x40', label: '۵۸ × ۴۰ میلی‌متر' },
                        ]}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <Textarea
                        id="settings-address"
                        label="آدرس فروشگاه"
                        rows={2}
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="شهر، خیابان، پلاک، واحد"
                      />
                    </div>
                  </div>

                  {/* Logo uploader row */}
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--app-divider)] pt-5">
                    <div className="flex items-center gap-3.5 min-w-0">
                      {settings.shopLogoUrl ? (
                        <img
                          src={settings.shopLogoUrl}
                          alt={settings.shopName}
                          className="h-14 w-14 shrink-0 rounded-xl border border-[var(--app-divider)] bg-white object-contain p-1.5"
                        />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[var(--app-surface-subtle)] text-[var(--app-text-muted)]">
                          <ImageIcon className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-[var(--app-text)]">
                          لوگوی فروشگاه
                        </div>
                        <p className="mt-0.5 text-[12px] text-[var(--app-text-muted)]">
                          فرمت PNG، JPG یا WebP — روی فاکتور و برگه گارانتی چاپ می‌شود.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <label className="cursor-pointer">
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          disabled={uploadingLogo}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadLogo(f);
                            e.target.value = '';
                          }}
                        />
                        <span className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--lg-separator)] bg-[var(--lg-glass)] px-3.5 text-[13px] font-medium text-[var(--lg-foreground)] transition-colors hover:bg-[var(--lg-glass-active)]">
                          <Upload className="h-3.5 w-3.5" />
                          {uploadingLogo ? 'در حال بارگذاری...' : settings.shopLogoUrl ? 'تغییر لوگو' : 'انتخاب لوگو'}
                        </span>
                      </label>
                      {settings.shopLogoUrl && (
                        <Button
                          variant="glass"
                          destructive
                          size="sm"
                          disabled={uploadingLogo}
                          aria-label="حذف لوگو"
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => void handleRemoveLogo()}
                        >
                          حذف
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Subtle flat live header preview */}
                  <div className="mt-5 rounded-xl bg-[var(--app-surface-subtle)] p-4">
                    <div className="mb-2.5 flex items-center justify-between gap-2 text-[12px] text-[var(--app-text-muted)]">
                      <span>پیش‌نمایش سربرگ فاکتور</span>
                      <span className="kpi-value">نمونه مبلغ: {formatSampleMoney(displayCurrency)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {settings.shopLogoUrl ? (
                          <img
                            src={settings.shopLogoUrl}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-1"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--app-surface)] text-[var(--app-text-muted)]">
                            <Store className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold text-[var(--app-text)]">
                            {shopNameTrimmed || 'نام فروشگاه'}
                          </div>
                          {(invoiceHeader.trim() || address.trim()) && (
                            <div className="truncate text-[12px] text-[var(--app-text-muted)]">
                              {invoiceHeader.trim() || address.trim()}
                            </div>
                          )}
                        </div>
                      </div>
                      {phone.trim() && (
                        <span className="text-[12.5px] text-[var(--app-text-muted)] kpi-value" dir="ltr">
                          {phone.trim()}
                        </span>
                      )}
                    </div>
                  </div>
                </SectionBlock>

                {/* Section 2: Currency & Sales Rules */}
                <SectionBlock
                  title="واحد پول و قواعد فروش"
                  description="مبالغ همیشه در دیتابیس به ریال صحیح ذخیره می‌شوند؛ واحد نمایش فقط نحوه خواندن ارقام را عوض می‌کند."
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <FieldLabel>واحد نمایش پول</FieldLabel>
                      <SegmentedControl
                        value={displayCurrency}
                        onValueChange={(v) => setDisplayCurrency(v as 'toman' | 'rial')}
                        items={[
                          { value: 'toman', label: 'تومان (پیش‌فرض)' },
                          { value: 'rial', label: 'ریال' },
                        ]}
                      />
                      <p className="mt-1.5 text-[12px] text-[var(--app-text-muted)] kpi-value">
                        نمایش فعلی: {formatSampleMoney(displayCurrency)}
                      </p>
                    </div>

                    <div>
                      <FieldLabel htmlFor="settings-vat" hint="در فاکتورهای جدید">
                        نرخ مالیات بر ارزش افزوده
                      </FieldLabel>
                      <Input
                        id="settings-vat"
                        size="lg"
                        value={vatRate}
                        onValueChange={setVatRate}
                        dir="ltr"
                        trailing={<span className="text-[13px] text-[var(--app-text-muted)]">٪</span>}
                        className="text-right kpi-value"
                        aria-invalid={Boolean(vatRateError)}
                      />
                      {vatRateError && (
                        <p className="mt-1.5 text-[12px] text-[var(--app-danger)]">{vatRateError}</p>
                      )}
                    </div>
                  </div>

                  {/* Negative stock switch row without nested card box */}
                  <div className="mt-5 border-t border-[var(--app-divider)] pt-4">
                    <label className="flex cursor-pointer items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium text-[var(--app-text)]">
                          اجازه ثبت موجودی منفی
                        </div>
                        <p className="mt-0.5 text-[13px] leading-5 text-[var(--app-text-muted)]">
                          در حالت پیش‌فرض، فروش یا خروج بیشتر از موجودی انبار متوقف می‌شود.
                        </p>
                        {allowNegativeStock && (
                          <p className="mt-2 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--app-warning)]">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>این گزینه فعال است؛ ممکن است موجودی انبار و بهای تمام‌شده دچار مغایرت شود.</span>
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 pt-0.5">
                        <Switch
                          checked={allowNegativeStock}
                          onCheckedChange={setAllowNegativeStock}
                          aria-label="اجازه ثبت موجودی منفی"
                        />
                      </div>
                    </label>
                  </div>
                </SectionBlock>

                {/* Section 3: Tax & Legal Identifiers */}
                <SectionBlock
                  title="مشخصات قانونی و مالیاتی"
                  description="اختیاری — در صورت تکمیل، در فاکتورهای رسمی A4 و A5 چاپ می‌شود."
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <FieldLabel htmlFor="settings-econ">کد اقتصادی</FieldLabel>
                      <Input
                        id="settings-econ"
                        size="lg"
                        value={economicCode}
                        onValueChange={setEconomicCode}
                        dir="ltr"
                        className="text-right kpi-value"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="settings-nid">شناسه / کد ملی</FieldLabel>
                      <Input
                        id="settings-nid"
                        size="lg"
                        value={nationalId}
                        onValueChange={setNationalId}
                        dir="ltr"
                        className="text-right kpi-value"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="settings-postal">کد پستی</FieldLabel>
                      <Input
                        id="settings-postal"
                        size="lg"
                        value={postalCode}
                        onValueChange={setPostalCode}
                        dir="ltr"
                        className="text-right kpi-value"
                      />
                    </div>
                  </div>
                </SectionBlock>

                {/* Section 4: Printable Texts */}
                <SectionBlock
                  title="متون چاپی فاکتور و گارانتی"
                  description="توضیحات ثابت بالای فاکتور، پاورقی و شرایط گارانتی برای برگه‌های تحویل."
                >
                  <div className="space-y-4">
                    <Textarea
                      id="settings-inv-header"
                      label="سربرگ فاکتور"
                      rows={2}
                      value={invoiceHeader}
                      onChange={(e) => setInvoiceHeader(e.target.value)}
                      placeholder="مثلاً: نمایندگی رسمی فروش و خدمات پس از فروش"
                    />
                    <Textarea
                      id="settings-inv-footer"
                      label="پاورقی فاکتور (شرایط مرجوعی، شماره حساب یا پیام پایین فاکتور)"
                      rows={2}
                      value={invoiceFooter}
                      onChange={(e) => setInvoiceFooter(e.target.value)}
                      placeholder="مثلاً: از خرید شما سپاسگزاریم. کالا تنها با بسته‌بندی سالم قابل تعویض است."
                    />
                    <Textarea
                      id="settings-warranty"
                      label="شرایط گارانتی (برای برگه گارانتی و سریال‌ها)"
                      rows={3}
                      value={warrantyTerms}
                      onChange={(e) => setWarrantyTerms(e.target.value)}
                      placeholder="مثلاً: گارانتی شامل ایرادات کارخانه بوده و ضربه یا نوسان برق را پوشش نمی‌دهد."
                    />
                  </div>
                </SectionBlock>
              </Card>

              {/* Save / Discard bar */}
              <div
                className={`z-30 flex items-center justify-between gap-2.5 rounded-[16px] border px-3.5 py-2.5 sm:px-4 sm:py-3 transition-shadow ${
                  isShopDirty
                    ? 'sticky bottom-[84px] lg:bottom-2 border-[var(--app-divider)] bg-[var(--app-surface)] shadow-[0_10px_28px_rgba(15,23,42,0.16)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.45)]'
                    : 'lg:sticky lg:bottom-2 border-[var(--app-border)] bg-[var(--app-surface)]'
                }`}
              >
                <div className="min-w-0 flex items-center gap-2 text-[12.5px] sm:text-[13px]">
                  {isShopDirty ? (
                    <>
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--app-warning)]" aria-hidden="true" />
                      <span className="truncate font-medium text-[var(--app-warning)] sm:hidden">
                        ذخیره نشده
                      </span>
                      <span className="hidden truncate font-medium text-[var(--app-warning)] sm:inline">
                        تغییرات ذخیره نشده دارید.
                      </span>
                    </>
                  ) : (
                    <span className="truncate text-[var(--app-text-muted)]">
                      همه تنظیمات فروشگاه ذخیره شده است.
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isShopDirty && (
                    <Button variant="glass" size="sm" onClick={resetShopDraft} disabled={savingSettings}>
                      بازگردانی
                    </Button>
                  )}
                  <Button
                    variant="filled"
                    size="sm"
                    loading={savingSettings}
                    disabled={!isShopDirty || Boolean(shopNameError) || Boolean(vatRateError)}
                    onClick={handleSaveSettings}
                  >
                    ذخیره تنظیمات
                  </Button>
                </div>
              </div>
            </div>
          )}

          {tab === 'features' && (
            <div className="space-y-5">
              <Card>
                <CardHeader
                  title="امکانات اختیاری فروشگاه"
                  subtitle="بخش‌های غیرفعال از منو، فرم‌ها و گزارش‌ها پنهان می‌شوند؛ اما هیچ داده‌ای حذف نمی‌شود."
                />

                {featuresLoading ? (
                  <SkeletonRows count={5} />
                ) : featuresError ? (
                  <ErrorNotice message={featuresError} onRetry={() => void loadFeatures()} />
                ) : (
                  <div className="space-y-7">
                    {(['sales', 'stock', 'services'] as FeatureGroup[]).map((group) => (
                      <section key={group}>
                        <h3 className="mb-1 border-b border-[var(--app-divider)] pb-2 text-[13px] font-semibold text-[var(--app-text-muted)]">
                          {FEATURE_GROUP_LABELS[group]}
                        </h3>
                        <div className="divide-y divide-[var(--app-divider)]">
                          {getFeaturesByGroup(group).map((item) => {
                            const unavailable = Boolean(item.unavailableReason);
                            const checked = unavailable ? false : draftFeatures[item.key];
                            const blocker = blockerByKey.get(item.key);
                            const cannotDisable = Boolean(checked && blocker && features[item.key]);
                            const changed = !unavailable && draftFeatures[item.key] !== features[item.key];

                            return (
                              <div key={item.key} className="py-4">
                                <label
                                  className={`flex items-start justify-between gap-4 ${
                                    unavailable ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'
                                  }`}
                                >
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                      <span className="text-[14px] font-semibold text-[var(--app-text)]">
                                        {item.label}
                                      </span>
                                      {changed && (
                                        <span className="text-[12px] font-medium text-[var(--app-warning)]">
                                          تغییر داده شده
                                        </span>
                                      )}
                                      {unavailable && (
                                        <span className="inline-flex items-center gap-1 text-[12px] text-[var(--app-text-muted)]">
                                          <Lock className="h-3 w-3" />
                                          غیرفعال تا تکمیل
                                        </span>
                                      )}
                                      {cannotDisable && blocker && (
                                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--app-warning)] kpi-value">
                                          <AlertTriangle className="h-3.5 w-3.5" />
                                          {formatNumber(blocker.count)} مورد باز
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[13px] leading-5 text-[var(--app-text-muted)]">
                                      {item.description}
                                    </p>
                                    {unavailable && item.unavailableReason && (
                                      <p className="pt-0.5 text-[12.5px] text-[var(--app-text-muted)]">
                                        علت: {item.unavailableReason}
                                      </p>
                                    )}
                                    {cannotDisable && blocker && (
                                      <p className="pt-0.5 text-[12.5px] text-[var(--app-warning)]">
                                        {blocker.reason}
                                      </p>
                                    )}
                                  </div>
                                  <div className="shrink-0 pt-0.5">
                                    <Switch
                                      checked={checked}
                                      disabled={unavailable || cannotDisable}
                                      onCheckedChange={(val) => {
                                        if (unavailable) return;
                                        setDraftFeatures((prev) => ({
                                          ...prev,
                                          [item.key as FeatureKey]: val,
                                        }));
                                      }}
                                      aria-label={item.label}
                                    />
                                  </div>
                                </label>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </Card>

              {/* Save / Discard bar for features */}
              {!featuresLoading && !featuresError && (
                <div
                  className={`z-30 flex items-center justify-between gap-2.5 rounded-[16px] border px-3.5 py-2.5 sm:px-4 sm:py-3 transition-shadow ${
                    isFeaturesDirty
                      ? 'sticky bottom-[84px] lg:bottom-2 border-[var(--app-divider)] bg-[var(--app-surface)] shadow-[0_10px_28px_rgba(15,23,42,0.16)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.45)]'
                      : 'lg:sticky lg:bottom-2 border-[var(--app-border)] bg-[var(--app-surface)]'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2 text-[12.5px] sm:text-[13px]">
                    {isFeaturesDirty ? (
                      <>
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--app-warning)]" aria-hidden="true" />
                        <span className="truncate font-medium text-[var(--app-warning)] kpi-value sm:hidden">
                          {toPersianDigits(changedFeatureCount)} تغییر
                        </span>
                        <span className="hidden truncate font-medium text-[var(--app-warning)] kpi-value sm:inline">
                          {toPersianDigits(changedFeatureCount)} تغییر ذخیره نشده دارید.
                        </span>
                      </>
                    ) : (
                      <span className="truncate text-[var(--app-text-muted)]">
                        وضعیت امکانات با تنظیمات فعلی هماهنگ است.
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isFeaturesDirty && (
                      <Button
                        variant="glass"
                        size="sm"
                        disabled={savingFeatures}
                        onClick={() => setDraftFeatures(features)}
                      >
                        بازگردانی
                      </Button>
                    )}
                    <Button
                      variant="filled"
                      size="sm"
                      loading={savingFeatures}
                      disabled={!isFeaturesDirty}
                      onClick={handleSaveFeatures}
                    >
                      ذخیره امکانات
                    </Button>
                  </div>
                </div>
              )}

              {/* Always-on features as clean hairline list */}
              <Card>
                <CardHeader
                  title="امکانات پایه (همیشه فعال)"
                  subtitle="هسته اصلی فروشگاه هستند و برای حفظ یکپارچگی داده‌ها غیرفعال نمی‌شوند."
                />
                <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                  {ALWAYS_ON_FEATURES.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-start gap-2.5 border-b border-[var(--app-divider)] py-3 last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
                    >
                      <Check className="mt-1 h-4 w-4 shrink-0 text-[var(--app-success)]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--app-text)]">
                          <span>{item.label}</span>
                          <Lock className="h-3 w-3 text-[var(--app-text-muted)]" />
                        </div>
                        <p className="mt-0.5 text-[12.5px] leading-5 text-[var(--app-text-muted)]">
                          {item.description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'users' && (
            <div className="space-y-5">
              <Card>
                <CardHeader
                  title={
                    users.length > 0
                      ? `کاربران سیستم (${toPersianDigits(users.length)})`
                      : 'کاربران سیستم'
                  }
                  subtitle="قیمت خرید و سود برای نقش‌های صندوق‌دار و انباردار در سرور مخفی می‌شود."
                  action={
                    <Button
                      variant="filled"
                      size="sm"
                      icon={<Plus className="h-4 w-4" />}
                      onClick={() => openUserModal(null)}
                    >
                      کاربر جدید
                    </Button>
                  }
                />

                {usersLoading ? (
                  <SkeletonRows count={3} />
                ) : usersError ? (
                  <ErrorNotice message={usersError} onRetry={() => void loadUsers()} />
                ) : users.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-surface-subtle)] text-[var(--app-text-muted)]">
                      <Users className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[14px] font-medium text-[var(--app-text)]">هنوز کاربری ثبت نشده است.</p>
                      <p className="text-[13px] text-[var(--app-text-muted)]">برای مدیریت فروش یا انبار، حساب جدید بسازید.</p>
                    </div>
                    <Button
                      variant="filled"
                      size="sm"
                      icon={<Plus className="h-4 w-4" />}
                      onClick={() => openUserModal(null)}
                    >
                      ایجاد اولین کاربر
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--app-divider)]">
                    {users.map((u) => {
                      const isSelf = currentUser?.id === u.id;
                      const initial = (u.fullName || u.username || 'ک').trim().charAt(0);
                      return (
                        <div
                          key={u.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--app-surface-subtle)] text-[13px] font-semibold text-[var(--app-text)]">
                              {initial}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="truncate text-[14px] font-semibold text-[var(--app-text)]">
                                  {u.fullName}
                                </span>
                                {isSelf && (
                                  <span className="text-[12px] font-medium text-[var(--app-text-muted)]">
                                    (شما)
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-[var(--app-text-muted)]">
                                <span dir="ltr">{u.username}</span>
                                <span>·</span>
                                <span>{USER_ROLE_LABELS[u.role]}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge tone={u.isActive ? 'success' : 'neutral'}>
                              {u.isActive ? 'فعال' : 'غیرفعال'}
                            </Badge>
                            <Button
                              variant="glass"
                              size="sm"
                              aria-label={`ویرایش ${u.fullName}`}
                              icon={<Edit className="h-3.5 w-3.5" />}
                              onClick={() => openUserModal(u)}
                            >
                              ویرایش
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Calm role permissions reference */}
              <Card>
                <CardHeader
                  title="راهنمای سطح دسترسی نقش‌ها"
                  subtitle="خلاصه مجوزهای هر نقش در سامانه"
                />
                <div className="divide-y divide-[var(--app-divider)]">
                  {(Object.entries(USER_ROLE_LABELS) as Array<[UserRole, string]>).map(([roleKey, roleLabel]) => (
                    <div key={roleKey} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-4">
                      <span className="w-36 shrink-0 text-[13.5px] font-semibold text-[var(--app-text)]">
                        {roleLabel}
                      </span>
                      <p className="text-[13px] leading-5 text-[var(--app-text-muted)]">
                        {ROLE_DESCRIPTIONS[roleKey]}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'backup' && (
            <div className="space-y-5">
              <Card>
                <CardHeader
                  title="پشتیبان‌گیری و بازیابی دیتابیس"
                  subtitle="پشتیبان روزانه به صورت خودکار ساخته می‌شود، ۱۴ نسخه آخر نگهداری شده و به سرور مرکزی ارسال می‌گردد."
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="glass"
                        size="sm"
                        icon={<Download className="h-4 w-4" />}
                        onClick={() => window.location.assign('/api/backups/download/current')}
                      >
                        دانلود دیتابیس فعلی
                      </Button>
                      <Button
                        variant="filled"
                        size="sm"
                        loading={creatingBackup}
                        icon={<DatabaseBackup className="h-4 w-4" />}
                        onClick={handleCreateBackup}
                      >
                        ایجاد پشتیبان دستی
                      </Button>
                    </div>
                  }
                />

                {/* Cloud backup queue summary */}
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--app-divider)] bg-[var(--app-surface-subtle)] px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--app-text)]">
                      <CloudUpload className="h-4 w-4 text-[var(--app-accent)]" />
                      وضعیت ارسال به سرور مرکزی:
                    </span>
                    {!cloudConfigured ? (
                      <Badge tone="warning">نشانی سرور مرکزی تنظیم نشده</Badge>
                    ) : !hasDeviceToken ? (
                      <Badge tone="warning">دستگاه هنوز فعال/ثبت نشده</Badge>
                    ) : uploadSummary ? (
                      <>
                        <Badge tone="success">
                          آپلود شده: {toPersianDigits(uploadSummary.uploaded)}
                        </Badge>
                        <Badge tone={uploadSummary.pending > 0 ? 'warning' : 'neutral'}>
                          در صف: {toPersianDigits(uploadSummary.pending)}
                        </Badge>
                        {uploadSummary.failed > 0 && (
                          <Badge tone="danger">
                            ناموفق: {toPersianDigits(uploadSummary.failed)}
                          </Badge>
                        )}
                      </>
                    ) : (
                      <span className="text-[var(--app-text-muted)]">در حال بررسی...</span>
                    )}
                  </div>
                  {cloudConfigured &&
                    hasDeviceToken &&
                    uploadSummary &&
                    uploadSummary.pending + uploadSummary.failed > 0 && (
                      <Button
                        variant="glass"
                        size="sm"
                        loading={retryingPending}
                        icon={<CloudUpload className="h-3.5 w-3.5" />}
                        onClick={handleUploadPending}
                      >
                        ارسال موارد معلق
                      </Button>
                    )}
                </div>

                {/* Interactive dropzone */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => backupInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      backupInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingBackup(true);
                  }}
                  onDragLeave={() => setIsDraggingBackup(false)}
                  onDrop={handleBackupDrop}
                  className={`mb-6 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-6 text-center transition-colors ${
                    isDraggingBackup
                      ? 'border-[var(--app-accent)] bg-[var(--app-accent)]/[0.06]'
                      : 'border-[var(--app-divider)] bg-[var(--app-surface-subtle)] hover:border-[var(--app-text-muted)]'
                  }`}
                >
                  <Upload className="h-5 w-5 text-[var(--app-text-muted)]" />
                  <div className="text-[13.5px] font-medium text-[var(--app-text)]">
                    فایل پشتیبان را اینجا رها کنید یا برای انتخاب کلیک کنید
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-[12px] text-[var(--app-text-muted)]">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--app-success)]" />
                    <span>فرمت ‎.db یا ‎.sqlite — پیش از بازیابی، نسخه ایمنی خودکار ذخیره می‌شود.</span>
                  </div>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept=".db,.sqlite"
                    className="hidden"
                    onChange={(e) => {
                      handlePickBackupFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>

                <div className="mb-2 flex items-center justify-between gap-2">
                  <h4 className="text-[13px] font-semibold text-[var(--app-text-muted)]">
                    نسخه‌های ذخیره‌شده
                    {backups.length > 0 ? ` (${toPersianDigits(backups.length)})` : ''}
                  </h4>
                  {backups.length > 0 && (
                    <Button
                      variant="glass"
                      size="sm"
                      disabled={backupsLoading}
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      onClick={() => void loadBackups()}
                    >
                      بروزرسانی
                    </Button>
                  )}
                </div>

                {backupsLoading ? (
                  <SkeletonRows count={3} />
                ) : backupsError ? (
                  <ErrorNotice message={backupsError} onRetry={() => void loadBackups()} />
                ) : backups.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-surface-subtle)] text-[var(--app-text-muted)]">
                      <DatabaseBackup className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[14px] font-medium text-[var(--app-text)]">هنوز نسخه پشتیبانی ثبت نشده است.</p>
                      <p className="text-[13px] text-[var(--app-text-muted)]">با ایجاد اولین نسخه دستی، می‌توانید هر زمان اطلاعات را بازیابی کنید.</p>
                    </div>
                    <Button
                      variant="filled"
                      size="sm"
                      loading={creatingBackup}
                      icon={<DatabaseBackup className="h-4 w-4" />}
                      onClick={handleCreateBackup}
                    >
                      ایجاد پشتیبان دستی
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--app-divider)]">
                    {backups.map((b) => {
                      const uploadBadge = getBackupUploadBadge(b.uploadStatus);
                      const canManualUpload =
                        b.uploadStatus !== 'UPLOADED' && b.uploadStatus !== 'UPLOADING';
                      return (
                        <div
                          key={b.filename}
                          className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="truncate text-[13.5px] font-medium text-[var(--app-text)]" dir="ltr">
                                {b.filename}
                              </div>
                              {uploadBadge && (
                                <span title={b.uploadError || undefined}>
                                  <Badge tone={uploadBadge.tone}>{uploadBadge.label}</Badge>
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-[var(--app-text-muted)] kpi-value">
                              <span>{formatJalali(b.createdAt, true)}</span>
                              <span>·</span>
                              <span>{formatBytes(b.sizeBytes)}</span>
                              <span>·</span>
                              <span>{getBackupKindLabel(b.kind)}</span>
                              {b.uploadAttempts && b.uploadAttempts > 0 && b.uploadStatus !== 'UPLOADED' ? (
                                <>
                                  <span>·</span>
                                  <span>تلاش: {toPersianDigits(b.uploadAttempts)}</span>
                                </>
                              ) : null}
                            </div>
                            {b.uploadError && b.uploadStatus !== 'UPLOADED' && (
                              <div className="mt-1 text-[12px] text-[var(--app-danger)]">
                                {b.uploadError}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {canManualUpload && cloudConfigured && hasDeviceToken && (
                              <Button
                                variant="glass"
                                size="sm"
                                loading={uploadingFilename === b.filename}
                                icon={<CloudUpload className="h-3.5 w-3.5" />}
                                onClick={() => void handleUploadSingleBackup(b.filename)}
                              >
                                {b.uploadStatus === 'FAILED' ? 'تلاش مجدد' : 'ارسال'}
                              </Button>
                            )}
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<Download className="h-3.5 w-3.5" />}
                              onClick={() =>
                                window.location.assign(`/api/backups/download/${encodeURIComponent(b.filename)}`)
                              }
                            >
                              دانلود
                            </Button>
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<RotateCcw className="h-3.5 w-3.5" />}
                              onClick={() => setRestoreTargetFilename(b.filename)}
                            >
                              بازیابی
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          )}

          {tab === 'license' && <StoreRegistrationCard />}

          {tab === 'sync' && <SyncManagementPanel />}
        </div>
      </div>

      {/* User Modal */}
      <Modal
        open={userModalOpen}
        onOpenChange={setUserModalOpen}
        title={editingUser ? `ویرایش کاربر: ${editingUser.username}` : 'تعریف کاربر جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setUserModalOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={savingUser} disabled={!canSubmitUser} onClick={handleSaveUser}>
              ذخیره
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-4">
          {!editingUser && (
            <div>
              <FieldLabel htmlFor="user-modal-username">نام کاربری *</FieldLabel>
              <Input
                id="user-modal-username"
                size="lg"
                value={uName}
                onValueChange={setUName}
                dir="ltr"
                placeholder="ali_rezaei"
                className="text-right"
              />
            </div>
          )}
          <div>
            <FieldLabel htmlFor="user-modal-fullname">نام و نام خانوادگی *</FieldLabel>
            <Input
              id="user-modal-fullname"
              size="lg"
              value={uFullName}
              onValueChange={setUFullName}
              placeholder="علی رضایی"
            />
          </div>
          <div>
            <FieldLabel
              htmlFor="user-modal-password"
              hint={editingUser ? 'اختیاری' : 'حداقل ۴ کاراکتر'}
            >
              {editingUser ? 'رمز عبور جدید' : 'رمز عبور *'}
            </FieldLabel>
            <Input
              id="user-modal-password"
              size="lg"
              type="password"
              value={uPassword}
              onValueChange={setUPassword}
              dir="ltr"
              className="text-right"
              aria-invalid={passwordTooShort}
            />
            {passwordTooShort && (
              <p className="mt-1.5 text-[12px] text-[var(--app-danger)]">
                رمز عبور باید حداقل ۴ کاراکتر باشد.
              </p>
            )}
          </div>
          <div>
            <FieldLabel>نقش کاربر</FieldLabel>
            <GlassSelect
              size="lg"
              aria-label="نقش کاربر"
              value={uRole}
              onValueChange={(v) => setURole(v as UserRole)}
              items={(Object.entries(USER_ROLE_LABELS) as Array<[UserRole, string]>).map(
                ([k, l]) => ({ value: k, label: l })
              )}
              disabled={isEditingSelf}
            />
            <p className="mt-1.5 text-[12px] leading-5 text-[var(--app-text-muted)]">
              {ROLE_DESCRIPTIONS[uRole]}
            </p>
          </div>
          <div className="border-t border-[var(--app-divider)] pt-3.5">
            <label className={`flex items-center justify-between gap-3 ${isEditingSelf ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'}`}>
              <span className="text-[13.5px] font-medium text-[var(--app-text)]">
                حساب کاربری فعال باشد
              </span>
              <Switch
                checked={uActive}
                onCheckedChange={setUActive}
                disabled={isEditingSelf}
                aria-label="حساب کاربری فعال باشد"
              />
            </label>
            {isEditingSelf && (
              <p className="mt-2 text-[12px] text-[var(--app-text-muted)]">
                امکان تغییر نقش یا غیرفعال کردن حساب کاربری خودتان وجود ندارد.
              </p>
            )}
          </div>
        </div>
      </Modal>

      {/* Restore confirmation Dialog */}
      <Dialog
        open={Boolean(restoreFile || restoreTargetFilename)}
        onOpenChange={(o) => {
          if (!o) {
            setRestoreFile(null);
            setRestoreTargetFilename(null);
          }
        }}
        title="تأیید بازیابی دیتابیس"
        description={`آیا از جایگزینی دیتابیس فعلی با «${restoreFile?.name || restoreTargetFilename || ''}» مطمئن هستید؟ قبل از جایگزینی، یک نسخه پشتیبان ایمنی از وضعیت فعلی ذخیره می‌شود.`}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="glass"
              onClick={() => {
                setRestoreFile(null);
                setRestoreTargetFilename(null);
              }}
            >
              انصراف
            </Button>
            <Button variant="filled" destructive loading={restoring} onClick={confirmRestore}>
              بله، بازیابی شود
            </Button>
          </div>
        }
      />
      <MissingSerialsModal
        open={missingSerialsOpen}
        onClose={() => setMissingSerialsOpen(false)}
        items={missingSerials}
      />
    </AppLayout>
  );
}
