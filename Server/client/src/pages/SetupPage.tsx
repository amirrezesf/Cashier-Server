import { useRef, useState } from 'react';
import { Button, Checkbox, Input, Switch } from 'glisse';
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  ImagePlus,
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
import { apiRequest } from '../lib/api.ts';
import { useGlobalBarcodeScanner } from '../lib/barcodeScanner.ts';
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
import { formatNumber } from '../../../shared/normalize.ts';
import type { AuthUser, ShopSettings } from '../../../shared/types.ts';

const TOTAL_STEPS = 7;

const STEP_META = [
  { num: 1, title: 'نام و لوگوی فروشگاه', icon: Store },
  { num: 2, title: 'حساب مدیر سیستم', icon: ShieldCheck },
  { num: 3, title: 'روش فروش شما', icon: ShoppingBag },
  { num: 4, title: 'روش مدیریت انبار', icon: Boxes },
  { num: 5, title: 'خدمات و ابزارهای جانبی', icon: Wrench },
  { num: 6, title: 'بررسی بارکدخوان (اختیاری)', icon: ScanBarcode },
  { num: 7, title: 'خلاصه و شروع کار', icon: CheckCircle2 },
] as const;

export function SetupPage() {
  const { setSession } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState(1);

  // Step 1: Store name & logo
  const [shopName, setShopName] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  // Step 2: Admin account
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Steps 3-5: Optional modules (preselected with sensible defaults)
  const [features, setFeatures] = useState<FeatureFlags>({ ...DEFAULT_FEATURES });

  // Step 6: Optional barcode scanner check
  const [scannerTestInput, setScannerTestInput] = useState('');
  const [detectedBarcode, setDetectedBarcode] = useState<string | null>(null);
  const [scanCount, setScanCount] = useState(0);

  // Step 7: Sample data & submit
  const [seedSampleData, setSeedSampleData] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useGlobalBarcodeScanner({
    enabled: step === 6,
    onScan: (code) => {
      setDetectedBarcode(code);
      setScanCount((n) => n + 1);
      setScannerTestInput('');
      toast.success('بارکدخوان با موفقیت شناسایی شد.');
    },
  });

  const toggleFeature = (key: FeatureKey, next: boolean) => {
    setFeatures((prev) => ({ ...prev, [key]: next }));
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
      if (!shopName.trim() || shopName.trim().length < 2) {
        toast.warning('نام فروشگاه را وارد کنید (حداقل ۲ حرف).');
        return false;
      }
      return true;
    }
    if (step === 2) {
      if (fullName.trim().length < 2) {
        toast.warning('نام و نام خانوادگی مدیر را وارد کنید.');
        return false;
      }
      if (username.trim().length < 3) {
        toast.warning('نام کاربری باید حداقل ۳ کاراکتر باشد.');
        return false;
      }
      if (password.length < 4) {
        toast.warning('رمز عبور باید حداقل ۴ کاراکتر باشد.');
        return false;
      }
      if (password !== confirmPassword) {
        toast.error('رمز عبور و تکرار آن یکسان نیستند.');
        return false;
      }
      return true;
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
    if (!shopName.trim() || fullName.trim().length < 2 || username.trim().length < 3 || password.length < 4) {
      toast.error('لطفاً اطلاعات فروشگاه و حساب مدیر را کامل کنید.');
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
      setSession(res.user, finalSettings);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'راه‌اندازی اولیه انجام نشد.');
    } finally {
      setSubmitting(false);
    }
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

  return (
    <div
      className="relative flex min-h-screen w-full flex-col items-center justify-center bg-[var(--app-canvas)] p-4 sm:p-8"
      dir="rtl"
    >
      {/* Subtle architectural dot backdrop */}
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

      <div className="relative z-10 w-full max-w-[600px]">
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-[var(--app-card-shadow)] sm:p-8">
          {/* Progress header */}
          <div className="mb-6 space-y-3">
            <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--app-text-muted)]">
              <span>راه‌اندازی اولیه فروشگاه</span>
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
              <h1 className="text-[22px] font-bold text-[var(--app-text)]">
                {currentMeta.title}
              </h1>
              <p className="mt-1 text-[13px] text-[var(--app-text-muted)]">
                {step === 1 && 'نام فروشگاه را بنویسید و در صورت تمایل لوگوی خود را اضافه کنید.'}
                {step === 2 && 'اطلاعات ورود مدیر اصلی سامانه را تعیین کنید.'}
                {step === 3 && 'روش‌هایی که در فروشگاه استفاده می‌کنید را روشن نگه دارید.'}
                {step === 4 && 'امکانات مورد نیاز برای کنترل موجودی و انبار را انتخاب کنید.'}
                {step === 5 && 'خدمات جانبی فروشگاه را انتخاب کنید؛ همه موارد بعداً قابل تغییرند.'}
                {step === 6 && 'اگر بارکدخوان USB یا بلوتوث دارید همین‌جا تست کنید؛ در غیر این صورت می‌توانید این مرحله را رد کنید.'}
                {step === 7 && 'انتخاب‌های خود را مرور کنید و راه‌اندازی را نهایی نمایید.'}
              </p>
            </div>
          </div>

          {/* Step body */}
          <div className="min-h-[260px]">
            {step === 1 && (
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

            {step === 2 && (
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
                      نام کاربری *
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
                      رمز عبور *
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
                      تکرار رمز عبور *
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
                  مدیر سیستم به همه بخش‌ها و تنظیمات امکانات فروشگاه دسترسی دارد و می‌تواند برای بقیه همکاران حساب بسازد.
                </p>
              </div>
            )}

            {step === 3 && renderFeatureGroup('sales')}
            {step === 4 && renderFeatureGroup('stock')}
            {step === 5 && renderFeatureGroup('services')}

            {step === 6 && (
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
                  <li>اگر کد نمایش داده شد ولی تأیید نشد، ارسال خودکار کلید Enter در انتهای اسکن را روی دستگاه فعال کنید.</li>
                  <li>اگر فعلاً بارکدخوان ندارید، با دکمه «رد کردن و ادامه» وارد مرحله بعد شوید.</li>
                </ul>
              </div>
            )}

            {step === 7 && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 p-4 space-y-2 text-[14px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">فروشگاه:</span>
                    <span className="font-semibold text-[var(--app-text)]">{shopName}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">مدیر سیستم:</span>
                    <span className="font-semibold text-[var(--app-text)]">
                      {fullName} ({username})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--app-text-muted)]">تست بارکدخوان:</span>
                    {detectedBarcode ? (
                      <span className="font-semibold text-[var(--app-success)]">
                        تأیید شده
                      </span>
                    ) : (
                      <span className="text-[var(--app-text-muted)]">
                        بررسی نشده (اختیاری)
                      </span>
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
                      غیرفعال ({formatNumber(disabledList.length)} مورد — هر زمان از تنظیمات ← امکانات قابل فعال‌سازی است):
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
                      بارگذاری کالاهای نمونه (هود، سینک، اجاق گاز، فر، شیرآلات و توالت فرنگی) با موجودی و شماره سریال برای آشنایی سریع‌تر با سیستم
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
                disabled={submitting}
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
                icon={<ArrowLeft className="h-4 w-4" />}
              >
                {step === 6 && !detectedBarcode ? 'رد کردن و ادامه' : 'مرحله بعد'}
              </Button>
            ) : (
              <Button
                variant="filled"
                size="lg"
                loading={submitting}
                onClick={handleFinish}
                icon={<CheckCircle2 className="h-4 w-4" />}
              >
                شروع کار با فروشگاه
              </Button>
            )}
          </div>
        </div>

        <p className="mt-5 text-center text-[12px] text-[var(--app-text-muted)]">
          اجرای کاملاً محلی · اطلاعات در فایل دیتابیس همین کامپیوتر ذخیره می‌شود
        </p>
      </div>
    </div>
  );
}
