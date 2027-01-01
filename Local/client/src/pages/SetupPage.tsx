import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Input, SegmentedControl, Switch } from 'glisse';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  CloudCog,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Moon,
  RotateCcw,
  ScanBarcode,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { apiGet, apiRequest } from '../lib/api.ts';
import { useGlobalBarcodeScanner } from '../lib/barcodeScanner.ts';
import { downloadCredentialsImage } from '../lib/credentialsImage.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import {
  DEFAULT_FEATURES,
  FEATURE_GROUP_LABELS,
  getFeaturesByGroup,
  OPTIONAL_FEATURES,
  type FeatureFlags,
  type FeatureGroup,
  type FeatureKey,
} from '../../../shared/features.ts';
import {
  LICENSE_STATUS_LABELS,
  REGISTRATION_STATUS_LABELS,
  type LicenseStatus,
  type RegistrationPublicInfo,
} from '../../../shared/licensing.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import { formatNumber } from '../../../shared/normalize.ts';
import type { AuthUser, ShopSettings } from '../../../shared/types.ts';

const TOTAL_STEPS = 9;

const STEP_META = [
  { num: 1, title: 'فعال‌سازی لایسنس (License Activation)', icon: KeyRound },
  { num: 2, title: 'نام و لوگوی فروشگاه', icon: Store },
  { num: 3, title: 'حساب مدیر محلی سامانه', icon: ShieldCheck },
  { num: 4, title: 'حساب مدیر دسترسی از راه دور', icon: CloudCog },
  { num: 5, title: 'روش فروش شما', icon: ShoppingBag },
  { num: 6, title: 'روش مدیریت انبار', icon: Boxes },
  { num: 7, title: 'خدمات و ابزارهای جانبی', icon: Wrench },
  { num: 8, title: 'بررسی بارکدخوان (اختیاری)', icon: ScanBarcode },
  { num: 9, title: 'تکمیل ثبت‌نام و شروع کار', icon: CheckCircle2 },
] as const;

const LICENSE_TONE: Record<LicenseStatus, BadgeTone> = {
  PENDING: 'neutral',
  ACTIVE: 'success',
  EXPIRED: 'warning',
  SUSPENDED: 'warning',
  REVOKED: 'danger',
};

export function SetupPage() {
  const { setSession } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState(1);

  // Step 1: License Activation & Registration Recovery
  const [regInfo, setRegInfo] = useState<RegistrationPublicInfo | null>(null);
  const [regLoading, setRegLoading] = useState(true);
  const [licenseKey, setLicenseKey] = useState('');
  const [deviceName, setDeviceName] = useState('رایانه صندوق اصلی');
  const [activating, setActivating] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [reactivateMode, setReactivateMode] = useState(false);
  const [replaceDeviceId, setReplaceDeviceId] = useState('');
  const [skipUnconfigured, setSkipUnconfigured] = useState(false);
  const [copiedStoreId, setCopiedStoreId] = useState(false);

  // Step 2: Store name & logo
  const [shopName, setShopName] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // Step 3: Local Admin account (for this computer)
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Step 4: Remote Administrator Account (distinct from local admin)
  const [remoteMode, setRemoteMode] = useState<'create' | 'associate'>('create');
  const [remoteUsername, setRemoteUsername] = useState('');
  const [remotePassword, setRemotePassword] = useState('');
  const [remoteConfirmPassword, setRemoteConfirmPassword] = useState('');
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);

  // Steps 5-7: Optional modules
  const [features, setFeatures] = useState<FeatureFlags>({ ...DEFAULT_FEATURES });

  // Step 8: Optional barcode scanner check
  const [scannerTestInput, setScannerTestInput] = useState('');
  const [detectedBarcode, setDetectedBarcode] = useState<string | null>(null);
  const [scanCount, setScanCount] = useState(0);

  // Step 9: Sample data & submit
  const [seedSampleData, setSeedSampleData] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Post-setup completion summary & transient credential image export
  const completedRemotePasswordRef = useRef('');
  const [completedSession, setCompletedSession] = useState<{
    user: AuthUser;
    settings: ShopSettings;
  } | null>(null);
  const [showPasswords, setShowPasswords] = useState(false);
  const [downloadingImage, setDownloadingImage] = useState(false);

  useEffect(() => {
    return () => {
      completedRemotePasswordRef.current = '';
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRegLoading(true);
    apiGet('/api/registration/status')
      .then((info) => {
        if (cancelled) return;
        setRegInfo(info);
        if (info.deviceName) setDeviceName(info.deviceName);
        if (info.storeName) setShopName((prev) => prev || info.storeName);
        if (info.remoteAdminUsername) setRemoteUsername((prev) => prev || info.remoteAdminUsername || '');
      })
      .catch(() => {
        // Leave null if backend not yet ready
      })
      .finally(() => {
        if (!cancelled) setRegLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useGlobalBarcodeScanner({
    enabled: step === 8,
    onScan: (code) => {
      setDetectedBarcode(code);
      setScanCount((n) => n + 1);
      setScannerTestInput('');
      toast.success('بارکدخوان با موفقیت شناسایی شد.');
    },
  });

  const isLicenseActivated =
    regInfo?.registrationStatus === 'LICENSE_ACTIVATED' ||
    regInfo?.registrationStatus === 'DEVICE_ENROLLED' ||
    regInfo?.registrationStatus === 'REGISTERED';

  const isFullyRegistered = regInfo?.registrationStatus === 'REGISTERED';

  const apiConfigured = Boolean(regInfo?.apiConfigured);
  const requireLicense = Boolean(regInfo?.requireLicenseInSetup);

  const toggleFeature = (key: FeatureKey, next: boolean) => {
    setFeatures((prev) => ({ ...prev, [key]: next }));
  };

  const handleCopyStoreId = async () => {
    if (!regInfo?.storeId) return;
    try {
      await navigator.clipboard.writeText(regInfo.storeId);
      setCopiedStoreId(true);
      toast.success('Store ID کپی شد.');
      setTimeout(() => setCopiedStoreId(false), 1800);
    } catch {
      toast.error('امکان کپی در کلیپ‌بورد وجود ندارد.');
    }
  };

  const handleActivateLicense = async () => {
    const trimmedKey = licenseKey.trim();
    if (trimmedKey.length < 6) {
      setActivationError('لطفاً کلید لایسنس معتبر را وارد کنید.');
      return;
    }
    setActivating(true);
    setActivationError(null);
    try {
      const endpoint = reactivateMode ? '/api/registration/reactivate' : '/api/registration/activate';
      const body = reactivateMode
        ? {
            licenseKey: trimmedKey,
            deviceName: deviceName.trim() || 'رایانه صندوق اصلی',
            replaceDeviceId: replaceDeviceId.trim() || null,
          }
        : {
            licenseKey: trimmedKey,
            deviceName: deviceName.trim() || 'رایانه صندوق اصلی',
          };

      const updated = await apiRequest<RegistrationPublicInfo>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setRegInfo(updated);
      setSkipUnconfigured(false);
      if (updated.storeName && !shopName.trim()) {
        setShopName(updated.storeName);
      }
      toast.success(
        reactivateMode
          ? 'فعال‌سازی مجدد / جایگزینی دستگاه با موفقیت انجام شد.'
          : 'لایسنس با موفقیت تأیید و شناسه رسمی فروشگاه ثبت شد.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اعتبارسنجی لایسنس ناموفق بود.';
      setActivationError(msg);
      toast.error(msg);
    } finally {
      setActivating(false);
    }
  };

  const handleSetupRemoteAdmin = async (): Promise<boolean> => {
    if (isFullyRegistered) return true;
    if (!isLicenseActivated) {
      setRemoteError('ابتدا باید لایسنس فروشگاه را در مرحله اول فعال کنید.');
      return false;
    }
    if (remoteUsername.trim().length < 3) {
      setRemoteError('نام کاربری حساب دسترسی از راه دور باید حداقل ۳ کاراکتر باشد.');
      return false;
    }
    if (remotePassword.length < 8) {
      setRemoteError('رمز عبور حساب دسترسی از راه دور باید حداقل ۸ کاراکتر باشد.');
      return false;
    }
    if (remotePassword !== remoteConfirmPassword) {
      setRemoteError('رمز عبور و تکرار آن یکسان نیستند.');
      return false;
    }

    setRemoteBusy(true);
    setRemoteError(null);
    try {
      const updated = await apiRequest<RegistrationPublicInfo>('/api/registration/remote-account', {
        method: 'POST',
        body: JSON.stringify({
          username: remoteUsername.trim(),
          password: remotePassword,
          confirmPassword: remoteConfirmPassword,
          mode: remoteMode,
          deviceName: deviceName.trim() || 'رایانه صندوق اصلی',
        }),
      });
      setRegInfo(updated);
      // Keep remote password only in a short-lived ref for end-of-setup PNG export; clear state immediately
      completedRemotePasswordRef.current = remotePassword;
      setRemotePassword('');
      setRemoteConfirmPassword('');
      toast.success('ثبت دستگاه و اتصال حساب مدیر از راه دور با موفقیت تکمیل شد.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ثبت دستگاه یا حساب از راه دور ناموفق بود.';
      setRemoteError(msg);
      toast.error(msg);
      return false;
    } finally {
      setRemoteBusy(false);
    }
  };

  const handleLogoChange = (file: File | null) => {
    if (logoPreview) {
      URL.revokeObjectURL(logoPreview);
    }
    if (!file) {
      setLogoFile(null);
      setLogoPreview(null);
      return;
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      toast.error('فقط تصاویر JPG، PNG یا WebP مجاز هستند.');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error('حجم تصویر لوگو نباید بیشتر از ۳ مگابایت باشد.');
      return;
    }
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  };

  const validateCurrentStep = (): boolean => {
    if (step === 1) {
      if (isLicenseActivated) return true;
      if (skipUnconfigured && !apiConfigured && !requireLicense) return true;
      toast.warning('برای ادامه، ابتدا باید لایسنس معتبر را فعال کنید.');
      return false;
    }
    if (step === 2) {
      if (!shopName.trim() || shopName.trim().length < 2) {
        toast.warning('نام فروشگاه را وارد کنید (حداقل ۲ حرف).');
        return false;
      }
      return true;
    }
    if (step === 3) {
      if (fullName.trim().length < 2) {
        toast.warning('نام و نام خانوادگی مدیر محلی را وارد کنید.');
        return false;
      }
      if (username.trim().length < 3) {
        toast.warning('نام کاربری محلی باید حداقل ۳ کاراکتر باشد.');
        return false;
      }
      if (password.length < 4) {
        toast.warning('رمز عبور محلی باید حداقل ۴ کاراکتر باشد.');
        return false;
      }
      if (password !== confirmPassword) {
        toast.error('رمز عبور محلی و تکرار آن یکسان نیستند.');
        return false;
      }
      return true;
    }
    if (step === 4) {
      if (isFullyRegistered) return true;
      if (skipUnconfigured && !apiConfigured && !requireLicense) return true;
      toast.warning('برای ادامه، ابتدا ثبت دستگاه و حساب دسترسی از راه دور را تکمیل کنید.');
      return false;
    }
    return true;
  };

  const handleNext = () => {
    if (!validateCurrentStep()) return;
    setStep((s) => Math.min(TOTAL_STEPS, s + 1));
  };

  const handleBack = () => {
    setStep((s) => Math.max(1, s - 1));
  };

  const handleFinish = async () => {
    if (requireLicense && !isFullyRegistered) {
      toast.error('تکمیل راه‌اندازی نیازمند فعال‌سازی و ثبت‌نام کامل با سرویس مرکزی است.');
      setStep(1);
      return;
    }
    if (!shopName.trim() || fullName.trim().length < 2 || username.trim().length < 3 || password.length < 4) {
      toast.error('لطفاً اطلاعات فروشگاه و حساب مدیر محلی را کامل کنید.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser; settings: ShopSettings }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          shopName: shopName.trim(),
          fullName: fullName.trim(),
          username: username.trim(),
          password,
          seedSampleData,
          features,
        }),
      });

      let finalSettings = res.settings;
      if (logoFile) {
        try {
          const fd = new FormData();
          fd.append('file', logoFile);
          finalSettings = await apiRequest<ShopSettings>('/api/settings/logo', {
            method: 'POST',
            body: fd,
          });
        } catch {
          toast.warning('حساب ساخته شد، اما بارگذاری لوگو انجام نشد. بعداً از تنظیمات می‌توانید اضافه کنید.');
        }
      }

      toast.success('راه‌اندازی فروشگاه با موفقیت انجام شد.');
      setCompletedSession({ user: res.user, settings: finalSettings });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'راه‌اندازی اولیه انجام نشد.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCredentialsImage = async () => {
    if (!completedSession) return;
    setDownloadingImage(true);
    try {
      await downloadCredentialsImage({
        shopName: regInfo?.storeName || completedSession.settings.shopName || shopName.trim(),
        storeId: regInfo?.storeId || null,
        logoDataUrl: logoPreview || completedSession.settings.shopLogoUrl || null,
        localFullName: fullName.trim() || completedSession.user.fullName,
        localUsername: username.trim() || completedSession.user.username,
        localPassword: password,
        remoteUsername: regInfo?.remoteAdminUsername || null,
        remotePassword: completedRemotePasswordRef.current || null,
        remoteLoginUrl: regInfo?.panelUrl || null,
        createdAtLabel: formatJalali(new Date(), true),
      });
      toast.success('تصویر اطلاعات ورود ذخیره شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره تصویر اطلاعات ورود ناموفق بود.');
    } finally {
      setDownloadingImage(false);
    }
  };

  const handleEnterApp = () => {
    if (!completedSession) return;
    const sessionToStart = completedSession;
    setPassword('');
    setConfirmPassword('');
    completedRemotePasswordRef.current = '';
    setSession(sessionToStart.user, sessionToStart.settings);
  };

  const progressPercent = Math.round((step / TOTAL_STEPS) * 100);
  const currentMeta = STEP_META[step - 1];
  const StepIcon = currentMeta.icon;

  const enabledList = OPTIONAL_FEATURES.filter((f) => features[f.key]);
  const disabledList = OPTIONAL_FEATURES.filter((f) => !features[f.key]);

  const renderFeatureGroup = (group: FeatureGroup) => {
    const items = getFeaturesByGroup(group);
    return (
      <div className="space-y-3">
        {items.map((item) => {
          const unavailable = Boolean(item.unavailableReason);
          const checked = unavailable ? false : features[item.key];
          return (
            <label
              key={item.key}
              className={`flex items-start justify-between gap-4 rounded-2xl border p-4 transition-colors ${
                unavailable
                  ? 'cursor-not-allowed border-[var(--app-border)] bg-[var(--app-surface-subtle)]/50 opacity-75'
                  : checked
                    ? 'cursor-pointer border-[var(--app-accent)]/40 bg-[var(--app-accent)]/[0.04]'
                    : 'cursor-pointer border-[var(--app-border)] bg-[var(--app-surface-subtle)]/50 hover:border-[var(--lg-separator)]'
              }`}
            >
              <div className="min-w-0 space-y-1">
                <div className="text-[14px] font-semibold text-[var(--app-text)]">
                  {item.label}
                </div>
                <p className="text-[13px] leading-5 text-[var(--app-text-muted)]">
                  {unavailable && item.unavailableReason ? item.unavailableReason : item.description}
                </p>
              </div>
              <div className="pt-0.5 shrink-0">
                <Switch
                  checked={checked}
                  disabled={unavailable}
                  onCheckedChange={(val) => {
                    if (unavailable) return;
                    toggleFeature(item.key, val);
                  }}
                  aria-label={item.label}
                />
              </div>
            </label>
          );
        })}
      </div>
    );
  };

  if (completedSession) {
    const resolvedShopName =
      regInfo?.storeName || completedSession.settings.shopName || shopName.trim();
    const hasRemoteAccount = Boolean(regInfo?.remoteAdminUsername);
    const remotePwdAvailable = Boolean(completedRemotePasswordRef.current);

    return (
      <div
        className="relative flex min-h-screen w-full flex-col items-center justify-center bg-[var(--app-canvas)] p-4 sm:p-8"
        dir="rtl"
      >
        <div
          className="pointer-events-none fixed inset-0 opacity-[0.45] dark:opacity-[0.18]"
          style={{
            backgroundImage: 'radial-gradient(var(--app-border) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />

        <div className="fixed left-4 top-4 z-20 sm:left-6 sm:top-6">
          <Button
            variant="glass"
            size="sm"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'حالت تاریک' : 'حالت روشن'}
            icon={theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          />
        </div>

        <div className="relative z-10 w-full max-w-[620px]">
          <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)] sm:p-8 space-y-6">
            <div className="flex items-start gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 space-y-1">
                <h1 className="text-[21px] font-bold text-[var(--app-text)]">
                  راه‌اندازی فروشگاه با موفقیت انجام شد
                </h1>
                <p className="text-[13px] leading-6 text-[var(--app-text-muted)]">
                  اطلاعات ورود <strong className="text-[var(--app-text)]">{resolvedShopName}</strong> آماده است. پیشنهاد می‌کنیم پیش از ورود، تصویر اطلاعات ورود را ذخیره کنید.
                </p>
              </div>
            </div>

            {regInfo?.storeId && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.06] px-4 py-3 text-[13px]">
                <span className="font-medium text-emerald-800 dark:text-emerald-300">
                  شناسه رسمی فروشگاه (Store ID)
                </span>
                <div className="flex items-center gap-1.5">
                  <code dir="ltr" className="rounded bg-[var(--app-surface)] px-2.5 py-1 font-mono text-[12.5px] text-[var(--app-text)]">
                    {regInfo.storeId}
                  </code>
                  <Button
                    variant="glass"
                    size="sm"
                    icon={copiedStoreId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    aria-label="کپی Store ID"
                    onClick={() => void handleCopyStoreId()}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowPasswords((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--app-text-muted)] hover:text-[var(--app-text)] cursor-pointer"
              >
                {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showPasswords ? 'مخفی کردن رمزها' : 'نمایش رمزها'}</span>
              </button>
            </div>

            <div className="space-y-4">
              {/* Local Admin Card */}
              <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 p-4 space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--app-divider)] pb-2">
                  <span className="font-semibold text-[var(--app-text)]">
                    حساب مدیر محلی (این رایانه)
                  </span>
                  <Badge tone="neutral">محلی</Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--app-text-muted)]">نام و نام خانوادگی:</span>
                  <span className="font-medium text-[var(--app-text)]">
                    {fullName.trim() || completedSession.user.fullName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--app-text-muted)]">نام کاربری:</span>
                  <code dir="ltr" className="font-mono text-[13px] font-semibold text-[var(--app-text)]">
                    {username.trim() || completedSession.user.username}
                  </code>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--app-text-muted)]">رمز عبور:</span>
                  <code dir="ltr" className="font-mono text-[13px] font-semibold text-[var(--app-text)]">
                    {showPasswords ? password : '••••••••'}
                  </code>
                </div>
              </div>

              {/* Central Remote Admin Card */}
              {hasRemoteAccount && (
                <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 p-4 space-y-2.5 text-[13px]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--app-divider)] pb-2">
                    <span className="font-semibold text-[var(--app-text)]">
                      حساب مدیر سرور مرکزی (دسترسی از راه دور)
                    </span>
                    <Badge tone="accent">سرور مرکزی</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">نام کاربری:</span>
                    <code dir="ltr" className="font-mono text-[13px] font-semibold text-[var(--app-text)]">
                      {regInfo?.remoteAdminUsername}
                    </code>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">رمز عبور:</span>
                    {remotePwdAvailable ? (
                      <code dir="ltr" className="font-mono text-[13px] font-semibold text-[var(--app-text)]">
                        {showPasswords ? completedRemotePasswordRef.current : '••••••••'}
                      </code>
                    ) : (
                      <span className="text-[12.5px] text-[var(--app-text-muted)]">
                        تنظیم‌شده قبلاً (محفوظ در سرور)
                      </span>
                    )}
                  </div>
                  {regInfo?.panelUrl && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--app-text-muted)]">آدرس پنل مرکزی:</span>
                      <code dir="ltr" className="font-mono text-[12px] text-[var(--app-text)] break-all">
                        {regInfo.panelUrl}
                      </code>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[var(--app-warning)]/35 bg-[var(--app-warning-bg)] p-3 text-[12.5px] leading-5 text-[var(--app-warning)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                رمز عبور حساب سرور مرکزی پس از خروج از این صفحه دیگر قابل بازیابی نخواهد بود. تصویر ذخیره‌شده را در جای امن نگهداری کنید.
              </span>
            </div>

            <div className="flex flex-col-reverse gap-3 border-t border-[var(--app-border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <Button
                variant="glass"
                size="lg"
                loading={downloadingImage}
                onClick={() => void handleSaveCredentialsImage()}
                icon={<Download className="h-4 w-4" />}
              >
                ذخیره تصویر اطلاعات ورود
              </Button>
              <Button
                variant="filled"
                size="lg"
                onClick={handleEnterApp}
                icon={<ArrowLeft className="h-4 w-4" />}
              >
                ورود به برنامه
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex min-h-screen w-full flex-col items-center justify-center bg-[var(--app-canvas)] p-4 sm:p-8"
      dir="rtl"
    >
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.45] dark:opacity-[0.18]"
        style={{
          backgroundImage: 'radial-gradient(var(--app-border) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      <div className="fixed left-4 top-4 z-20 sm:left-6 sm:top-6">
        <Button
          variant="glass"
          size="sm"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'حالت تاریک' : 'حالت روشن'}
          icon={theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        />
      </div>

      <div className="relative z-10 w-full max-w-[620px]">
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)] sm:p-8">
          {/* Progress header */}
          <div className="mb-6 space-y-3">
            <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--app-text-muted)]">
              <span>راه‌اندازی اولیه و ثبت فروشگاه</span>
              <span>
                مرحله {formatNumber(step)} از {formatNumber(TOTAL_STEPS)}
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-[var(--app-surface-subtle)]"
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-[var(--app-accent)] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Step title */}
          <div className="mb-6 flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--app-accent)] text-white">
              <StepIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[21px] font-bold text-[var(--app-text)]">
                {currentMeta.title}
              </h1>
              <p className="mt-1 text-[13px] text-[var(--app-text-muted)]">
                {step === 1 && 'کلید لایسنس ارائه‌شده توسط مدیر نرم‌افزار را وارد کنید تا شناسه دائمی فروشگاه دریافت شود.'}
                {step === 2 && 'نام فروشگاه را بنویسید و در صورت تمایل لوگوی خود را اضافه کنید.'}
                {step === 3 && 'اطلاعات ورود مدیر محلی برای کار روی همین رایانه را تعیین کنید.'}
                {step === 4 && 'اطلاعات حساب مدیر دسترسی از راه دور را وارد کنید. این حساب با رمز عبور محلی شما متفاوت است.'}
                {step === 5 && 'روش‌هایی که در فروشگاه استفاده می‌کنید را روشن نگه دارید.'}
                {step === 6 && 'امکانات مورد نیاز برای کنترل موجودی و انبار را انتخاب کنید.'}
                {step === 7 && 'خدمات جانبی فروشگاه را انتخاب کنید؛ همه موارد بعداً قابل تغییرند.'}
                {step === 8 && 'اگر بارکدخوان USB یا بلوتوث دارید همین‌جا تست کنید؛ در غیر این صورت می‌توانید این مرحله را رد کنید.'}
                {step === 9 && 'اطلاعات ثبت‌نام و تنظیمات انتخاب‌شده را مرور کنید و راه‌اندازی را نهایی نمایید.'}
              </p>
            </div>
          </div>

          {/* Step body */}
          <div className="min-h-[270px]">
            {step === 1 && (
              <div className="space-y-4">
                {!regLoading && !apiConfigured && !isLicenseActivated && (
                  <div className="rounded-2xl border border-[var(--app-warning)]/40 bg-[var(--app-warning-bg)] p-4 text-[13px] leading-6 text-[var(--app-warning)]">
                    <div className="flex items-center gap-2 font-semibold mb-1">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>آدرس سرویس مرکزی فعال‌سازی تنظیم نشده است</span>
                    </div>
                    <p>
                      متغیر محیطی <code dir="ltr">LICENSE_API_BASE_URL</code> هنوز روی سرور محلی مقداردهی نشده است. نرم‌افزار بدون تأیید سرویس مرکزی پاسخ جعلی تولید نمی‌کند.
                    </p>
                    {!requireLicense && (
                      <div className="mt-3">
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() => {
                            setSkipUnconfigured(true);
                            setStep(2);
                          }}
                        >
                          ادامه موقت بدون اتصال به سرویس مرکزی
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {isLicenseActivated && regInfo ? (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/[0.06] p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-5 w-5" />
                        <span>لایسنس با موفقیت فعال شده است</span>
                      </div>
                      <Badge tone={LICENSE_TONE[regInfo.licenseStatus]}>
                        {LICENSE_STATUS_LABELS[regInfo.licenseStatus]}
                      </Badge>
                    </div>
                    <div className="space-y-2 text-[13px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[var(--app-text-muted)]">شناسه رسمی فروشگاه (Store ID):</span>
                        <div className="flex items-center gap-1.5">
                          <code dir="ltr" className="rounded bg-[var(--app-surface)] px-2 py-0.5 font-mono text-[12px]">
                            {regInfo.storeId}
                          </code>
                          <Button
                            variant="glass"
                            size="sm"
                            icon={copiedStoreId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            aria-label="کپی Store ID"
                            onClick={() => void handleCopyStoreId()}
                          />
                        </div>
                      </div>
                      {regInfo.licenseExpiresAt && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--app-text-muted)]">انقضای لایسنس:</span>
                          <strong className="tabular-nums">{formatJalali(regInfo.licenseExpiresAt, true)}</strong>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--app-text-muted)]">وضعیت ثبت‌نام:</span>
                        <span>{REGISTRATION_STATUS_LABELS[regInfo.registrationStatus]}</span>
                      </div>
                    </div>
                    {!isFullyRegistered && (
                      <p className="text-[12px] text-[var(--app-text-muted)]">
                        پیشرفت فعال‌سازی ذخیره شده است؛ در مرحله ۴ می‌توانید ثبت دستگاه و حساب دسترسی از راه دور را بدون مصرف دوباره لایسنس تکمیل کنید.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] text-[var(--app-text-muted)]">
                        {reactivateMode ? 'حالت بازیابی / جایگزینی دستگاه' : 'فعال‌سازی نصب جدید'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setReactivateMode((v) => !v);
                          setActivationError(null);
                        }}
                        className="text-[12.5px] font-medium text-[var(--app-accent)] hover:underline cursor-pointer"
                      >
                        {reactivateMode ? 'بازگشت به فعال‌سازی عادی' : 'نصب مجدد یا تعویض رایانه؟'}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="setup-license-key" className="block text-[14px] font-medium text-[var(--app-text)]">
                        کلید لایسنس (License Key) *
                      </label>
                      <Input
                        id="setup-license-key"
                        size="lg"
                        value={licenseKey}
                        onValueChange={setLicenseKey}
                        dir="ltr"
                        className="text-right font-mono"
                        placeholder="LIC-XXXX-XXXX-XXXX"
                        autoFocus
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="setup-device-name" className="block text-[14px] font-medium text-[var(--app-text)]">
                        نام این رایانه / دستگاه
                      </label>
                      <Input
                        id="setup-device-name"
                        size="lg"
                        value={deviceName}
                        onValueChange={setDeviceName}
                        placeholder="مثلاً رایانه صندوق اصلی"
                      />
                    </div>

                    {reactivateMode && (
                      <div className="space-y-1.5">
                        <label htmlFor="setup-replace-device" className="block text-[13px] font-medium text-[var(--app-text)]">
                          شناسه دستگاه قبلی برای جایگزینی (اختیاری)
                        </label>
                        <Input
                          id="setup-replace-device"
                          size="lg"
                          value={replaceDeviceId}
                          onValueChange={setReplaceDeviceId}
                          dir="ltr"
                          className="text-right font-mono"
                          placeholder="device-id قبلی"
                        />
                      </div>
                    )}

                    {activationError && (
                      <div className="flex items-start gap-2 rounded-xl border border-[var(--app-danger)]/40 bg-[var(--app-danger-bg)] p-3 text-[13px] text-[var(--app-danger)]">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{activationError}</span>
                      </div>
                    )}

                    <Button
                      variant="filled"
                      size="lg"
                      loading={activating}
                      icon={<KeyRound className="h-4 w-4" />}
                      onClick={() => void handleActivateLicense()}
                      className="w-full"
                    >
                      {reactivateMode ? 'فعال‌سازی مجدد و اتصال دستگاه' : 'فعال‌سازی لایسنس'}
                    </Button>

                    <p className="text-[12px] leading-5 text-[var(--app-text-muted)]">
                      نیازی به وارد کردن دستی Store ID یا Machine ID نیست. شناسه فروشگاه فقط توسط سرویس مرکزی صادر و به‌صورت دائمی ذخیره می‌شود.
                    </p>
                  </div>
                )}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <label className="block text-[14px] font-medium text-[var(--app-text)]">
                    نام فروشگاه *
                  </label>
                  <Input
                    size="lg"
                    value={shopName}
                    onValueChange={setShopName}
                    icon={<Store className="h-4 w-4" />}
                    placeholder="مثلاً فروشگاه تجهیزات آشپزخانه پارس"
                    autoFocus
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-[14px] font-medium text-[var(--app-text)]">
                    لوگوی فروشگاه (اختیاری)
                  </label>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-[var(--lg-separator)] bg-[var(--app-surface-subtle)]">
                      {logoPreview ? (
                        <img
                          src={logoPreview}
                          alt="پیش‌نمایش لوگو"
                          className="h-full w-full object-contain p-1"
                        />
                      ) : (
                        <ImagePlus className="h-6 w-6 text-[var(--app-text-muted)]" />
                      )}
                    </div>
                    <div className="space-y-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleLogoChange(e.target.files?.[0] || null)}
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {logoFile ? 'تغییر تصویر' : 'انتخاب تصویر لوگو'}
                        </Button>
                        {logoFile && (
                          <Button
                            variant="glass"
                            size="sm"
                            destructive
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            aria-label="حذف لوگو"
                            onClick={() => handleLogoChange(null)}
                          />
                        )}
                      </div>
                      <p className="text-[12px] text-[var(--app-text-muted)]">
                        فرمت‌های JPG، PNG یا WebP حداکثر ۳ مگابایت.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="block text-[14px] font-medium text-[var(--app-text)]">
                      نام و نام خانوادگی *
                    </label>
                    <Input
                      size="lg"
                      value={fullName}
                      onValueChange={setFullName}
                      placeholder="مثلاً رضا محمدی"
                      autoFocus
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[14px] font-medium text-[var(--app-text)]">
                      نام کاربری محلی *
                    </label>
                    <Input
                      size="lg"
                      value={username}
                      onValueChange={setUsername}
                      dir="ltr"
                      className="text-right"
                      placeholder="admin"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="block text-[14px] font-medium text-[var(--app-text)]">
                      رمز عبور محلی *
                    </label>
                    <Input
                      size="lg"
                      type="password"
                      value={password}
                      onValueChange={setPassword}
                      dir="ltr"
                      className="text-right"
                      placeholder="حداقل ۴ کاراکتر"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[14px] font-medium text-[var(--app-text)]">
                      تکرار رمز عبور محلی *
                    </label>
                    <Input
                      size="lg"
                      type="password"
                      value={confirmPassword}
                      onValueChange={setConfirmPassword}
                      dir="ltr"
                      className="text-right"
                      placeholder="تکرار رمز عبور"
                    />
                  </div>
                </div>
                <p className="text-[13px] text-[var(--app-text-muted)]">
                  این حساب فقط برای ورود محلی روی همین فروشگاه است و رمز عبور آن هرگز به سرویس مرکزی ارسال نمی‌شود.
                </p>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                {isFullyRegistered && regInfo ? (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/[0.06] p-5 space-y-2 text-[13px]">
                    <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>دستگاه ثبت و حساب مدیر از راه دور متصل شده است</span>
                    </div>
                    <div className="text-[var(--app-text-muted)]">
                      نام کاربری از راه دور:{' '}
                      <strong className="text-[var(--app-text)]" dir="ltr">
                        {regInfo.remoteAdminUsername || '—'}
                      </strong>
                    </div>
                    <div className="text-[var(--app-text-muted)]">
                      شناسه دستگاه:{' '}
                      <code className="font-mono text-[12px] text-[var(--app-text)]" dir="ltr">
                        {regInfo.deviceId || '—'}
                      </code>
                    </div>
                  </div>
                ) : !isLicenseActivated && skipUnconfigured && !apiConfigured && !requireLicense ? (
                  <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 text-[13px] leading-6 text-[var(--app-text-muted)]">
                    به دلیل تنظیم نبودن <code dir="ltr">LICENSE_API_BASE_URL</code>، این مرحله موقتاً رد شده است. پس از راه‌اندازی سرویس مرکزی می‌توانید از بخش <strong>تنظیمات ← لایسنس و هویت</strong> دستگاه را ثبت کنید.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 p-3 text-[12.5px] leading-5 text-[var(--app-text-muted)]">
                      این حساب برای مدیریت و دسترسی از راه دور در سرویس مرکزی است و کاملاً مستقل از رمز عبور مدیر محلی در مرحله قبل است. رمز عبور محلی شما ارسال نمی‌شود و رمز جدید نیز به‌صورت متنی روی این سیستم ذخیره نخواهد شد.
                    </div>

                    <SegmentedControl
                      value={remoteMode}
                      onValueChange={(v) => setRemoteMode(v as 'create' | 'associate')}
                      items={[
                        { value: 'create', label: 'ایجاد حساب جدید' },
                        { value: 'associate', label: 'اتصال به حساب موجود' },
                      ]}
                    />

                    <div className="space-y-1.5">
                      <label htmlFor="remote-username" className="block text-[14px] font-medium">
                        نام کاربری مدیر از راه دور *
                      </label>
                      <Input
                        id="remote-username"
                        size="lg"
                        value={remoteUsername}
                        onValueChange={setRemoteUsername}
                        dir="ltr"
                        className="text-right"
                        placeholder="owner@example.com"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor="remote-password" className="block text-[14px] font-medium">
                          رمز عبور از راه دور *
                        </label>
                        <Input
                          id="remote-password"
                          size="lg"
                          type="password"
                          value={remotePassword}
                          onValueChange={setRemotePassword}
                          dir="ltr"
                          className="text-right"
                          placeholder="حداقل ۸ کاراکتر"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="remote-confirm" className="block text-[14px] font-medium">
                          تکرار رمز عبور *
                        </label>
                        <Input
                          id="remote-confirm"
                          size="lg"
                          type="password"
                          value={remoteConfirmPassword}
                          onValueChange={setRemoteConfirmPassword}
                          dir="ltr"
                          className="text-right"
                          placeholder="تکرار رمز عبور"
                        />
                      </div>
                    </div>

                    {remoteError && (
                      <div className="flex items-start gap-2 rounded-xl border border-[var(--app-danger)]/40 bg-[var(--app-danger-bg)] p-3 text-[13px] text-[var(--app-danger)]">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{remoteError}</span>
                      </div>
                    )}

                    <Button
                      variant="filled"
                      size="lg"
                      loading={remoteBusy}
                      icon={<CloudCog className="h-4 w-4" />}
                      onClick={() => void handleSetupRemoteAdmin()}
                      className="w-full"
                    >
                      ثبت دستگاه و اتصال حساب از راه دور
                    </Button>
                  </div>
                )}
              </div>
            )}

            {step === 5 && renderFeatureGroup('sales')}
            {step === 6 && renderFeatureGroup('stock')}
            {step === 7 && renderFeatureGroup('services')}

            {step === 8 && (
              <div className="space-y-4">
                <div
                  className={`rounded-2xl border p-5 transition-colors ${
                    detectedBarcode
                      ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                      : 'border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                        detectedBarcode
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[var(--app-surface)] text-[var(--app-text-muted)] shadow-sm'
                      }`}
                    >
                      {detectedBarcode ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <ScanBarcode className="h-5 w-5 animate-pulse" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-[14px] font-semibold text-[var(--app-text)]">
                        {detectedBarcode ? 'بارکدخوان متصل و آماده استفاده است' : 'در انتظار اسکن آزمایشی'}
                      </div>
                      <p className="text-[13px] leading-5 text-[var(--app-text-muted)]">
                        {detectedBarcode
                          ? `کد دریافت‌شده (${formatNumber(scanCount)} اسکن موفق):`
                          : 'بارکدخوان را به کامپیوتر متصل کنید و روی هر بارکد یا کد QR (مثلاً جعبه کالا) اسکن بگیرید.'}
                      </p>
                      {detectedBarcode && (
                        <div className="pt-1 flex flex-wrap items-center gap-2">
                          <code
                            dir="ltr"
                            className="inline-block rounded-lg border border-emerald-500/30 bg-[var(--app-surface)] px-3 py-1.5 text-[13.5px] font-semibold text-[var(--app-text)] tabular-nums"
                          >
                            {detectedBarcode}
                          </code>
                          <Button
                            variant="glass"
                            size="sm"
                            icon={<RotateCcw className="h-3.5 w-3.5" />}
                            onClick={() => {
                              setDetectedBarcode(null);
                              setScannerTestInput('');
                            }}
                          >
                            تست مجدد
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setup-barcode-test" className="block text-[13px] font-medium text-[var(--app-text)]">
                    کادر تست اسکن (اختیاری)
                  </label>
                  <Input
                    id="setup-barcode-test"
                    size="lg"
                    value={scannerTestInput}
                    onValueChange={setScannerTestInput}
                    data-allow-global-scan="true"
                    dir="ltr"
                    className="text-right tabular-nums"
                    placeholder="اینجا کلیک کنید و یک بارکد اسکن کنید..."
                  />
                </div>

                <ul className="space-y-1.5 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/40 p-4 text-[12.5px] leading-5 text-[var(--app-text-muted)] list-disc pr-8">
                  <li>بارکدخوان‌های USB و بلوتوث (حالت کیبورد / HID) بدون نیاز به درایور کار می‌کنند.</li>
                  <li>حتی اگر کیبورد روی زبان فارسی باشد، سیستم کد بارکد را به‌درستی انگلیسی می‌خواند.</li>
                  <li>اگر فعلاً بارکدخوان ندارید، با دکمه «رد کردن و ادامه» وارد مرحله بعد شوید.</li>
                </ul>
              </div>
            )}

            {step === 9 && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 p-4 space-y-2.5 text-[13.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">فروشگاه:</span>
                    <span className="font-semibold text-[var(--app-text)]">{regInfo?.storeName || shopName}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">شناسه فروشگاه (Store ID):</span>
                    <code className="font-mono text-[12px]" dir="ltr">
                      {regInfo?.storeId || 'ثبت نشده'}
                    </code>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">نام دستگاه:</span>
                    <span className="font-semibold text-[var(--app-text)]">{regInfo?.deviceName || deviceName}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">وضعیت لایسنس:</span>
                    <Badge tone={LICENSE_TONE[regInfo?.licenseStatus || 'PENDING']}>
                      {LICENSE_STATUS_LABELS[regInfo?.licenseStatus || 'PENDING']}
                    </Badge>
                  </div>
                  {regInfo?.licenseExpiresAt && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--app-text-muted)]">تاریخ انقضای لایسنس:</span>
                      <span className="tabular-nums font-medium">
                        {formatJalali(regInfo.licenseExpiresAt, true)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">مدیر محلی:</span>
                    <span className="font-semibold text-[var(--app-text)]">
                      {fullName} ({username})
                    </span>
                  </div>
                  {regInfo?.remoteAdminUsername && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--app-text-muted)]">مدیر از راه دور:</span>
                      <span className="font-semibold text-[var(--app-text)]" dir="ltr">
                        {regInfo.remoteAdminUsername}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">تست بارکدخوان:</span>
                    {detectedBarcode ? (
                      <span className="font-semibold text-[var(--app-success)]">تأیید شده</span>
                    ) : (
                      <span className="text-[var(--app-text-muted)]">بررسی نشده (اختیاری)</span>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-[var(--app-text)]">
                    امکانات فعال ({formatNumber(enabledList.length)} مورد)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {enabledList.map((f) => (
                      <span
                        key={f.key}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--app-accent)]/12 px-3 py-1 text-[13px] font-medium text-[var(--app-accent)]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {f.label}
                      </span>
                    ))}
                    {enabledList.length === 0 && (
                      <span className="text-[13px] text-[var(--app-text-muted)]">
                        فقط امکانات پایه (کالا، انبار، فاکتور، مشتریان و صندوق) فعال خواهد بود.
                      </span>
                    )}
                  </div>
                </div>

                {disabledList.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[13px] text-[var(--app-text-muted)]">
                      غیرفعال ({formatNumber(disabledList.length)} مورد — قابل فعال‌سازی از تنظیمات):
                    </div>
                    <div className="text-[13px] text-[var(--app-text-muted)]">
                      {disabledList.map((f) => f.label).join('، ')}
                    </div>
                  </div>
                )}

                <div className="text-[12px] text-[var(--app-text-muted)]">
                  گروه‌های تنظیم‌شده: {FEATURE_GROUP_LABELS.sales} · {FEATURE_GROUP_LABELS.stock} ·{' '}
                  {FEATURE_GROUP_LABELS.services}
                </div>

                <label className="flex items-start gap-2.5 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 cursor-pointer transition-colors hover:border-[var(--app-accent)]/40">
                  <Checkbox
                    checked={seedSampleData}
                    onCheckedChange={setSeedSampleData}
                    className="mt-0.5"
                  />
                  <span className="flex items-start gap-2 text-[13px] leading-5 text-[var(--app-text)]">
                    <Sparkles className="h-4 w-4 shrink-0 text-[var(--app-accent)] mt-0.5" />
                    <span>
                      بارگذاری کالاهای نمونه برای آشنایی سریع‌تر با سیستم
                    </span>
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Navigation buttons */}
          <div className="mt-8 flex items-center justify-between gap-3 border-t border-[var(--app-border)] pt-5">
            {step > 1 ? (
              <Button
                variant="glass"
                size="lg"
                onClick={handleBack}
                disabled={submitting || activating || remoteBusy}
                icon={<ArrowRight className="h-4 w-4" />}
              >
                بازگشت
              </Button>
            ) : (
              <div />
            )}

            {step < TOTAL_STEPS ? (
              <Button
                variant="filled"
                size="lg"
                onClick={handleNext}
                disabled={activating || remoteBusy}
                icon={<ArrowLeft className="h-4 w-4" />}
              >
                {step === 8 && !detectedBarcode ? 'رد کردن و ادامه' : 'مرحله بعد'}
              </Button>
            ) : (
              <Button
                variant="filled"
                size="lg"
                loading={submitting}
                onClick={handleFinish}
                icon={<CheckCircle2 className="h-4 w-4" />}
              >
                تکمیل و شروع کار
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
