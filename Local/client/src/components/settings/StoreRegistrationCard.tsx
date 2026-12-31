import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Modal } from 'glisse';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { Card, CardHeader } from '../ui/Card.tsx';
import { apiGet, apiRequest } from '../../lib/api.ts';
import { formatJalali } from '../../../../shared/jalali.ts';
import { toPersianDigits } from '../../../../shared/normalize.ts';
import {
  LICENSE_STATUS_LABELS,
  REGISTRATION_STATUS_LABELS,
  type LicenseStatus,
  type RegistrationPublicInfo,
  type RegistrationStatus,
} from '../../../../shared/licensing.ts';

const LICENSE_TONE: Record<LicenseStatus, BadgeTone> = {
  PENDING: 'neutral',
  ACTIVE: 'success',
  EXPIRED: 'warning',
  SUSPENDED: 'warning',
  REVOKED: 'danger',
};

const REG_TONE: Record<RegistrationStatus, BadgeTone> = {
  UNREGISTERED: 'neutral',
  LICENSE_ACTIVATED: 'accent',
  DEVICE_ENROLLED: 'accent',
  REGISTERED: 'success',
  REACTIVATION_REQUIRED: 'danger',
  DEACTIVATED: 'warning',
};

function ReadOnlyIdRow({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: string | null | undefined;
  hint?: string;
  href?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const safeHref = href && /^https?:\/\//i.test(href) ? href : null;

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} کپی شد.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('امکان کپی در کلیپ‌بورد وجود ندارد.');
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/60 px-4 py-3">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">{label}</div>
        {safeHref && value ? (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-0.5 block break-all font-mono text-[13px] font-semibold text-[var(--app-accent)] hover:underline"
            dir="ltr"
          >
            {value}
          </a>
        ) : (
          <div className="mt-0.5 break-all font-mono text-[13px] font-semibold text-[var(--app-text)]" dir="ltr">
            {value || 'ثبت نشده'}
          </div>
        )}
        {hint && <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)]">{hint}</div>}
      </div>
      {value && (
        <div className="flex items-center gap-2">
          {safeHref && (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 text-[12.5px] font-medium text-[var(--app-text)] transition hover:bg-[var(--app-surface-subtle)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              باز کردن پنل
            </a>
          )}
          <Button
            variant="glass"
            size="sm"
            icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            onClick={() => void handleCopy()}
          >
            {copied ? 'کپی شد' : 'کپی'}
          </Button>
        </div>
      )}
    </div>
  );
}

export function StoreRegistrationCard() {
  const [info, setInfo] = useState<RegistrationPublicInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [validating, setValidating] = useState(false);
  const [rotating, setRotating] = useState(false);

  const [reactivateOpen, setReactivateOpen] = useState(false);
  const [reactivateKey, setReactivateKey] = useState('');
  const [reactivateDeviceName, setReactivateDeviceName] = useState('');
  const [reactivateReplaceId, setReactivateReplaceId] = useState('');
  const [reactivating, setReactivating] = useState(false);

  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [deactivating, setDeactivating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet('/api/registration/info');
      setInfo(res);
      setReactivateDeviceName((prev) => prev || res.deviceName || '');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات لایسنس ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleValidate = async () => {
    setValidating(true);
    try {
      const res = await apiRequest<{
        info: RegistrationPublicInfo;
        online: boolean;
        message: string;
      }>('/api/registration/validate', { method: 'POST' });
      setInfo(res.info);
      if (res.online && res.info.licenseStatus === 'ACTIVE') toast.success(res.message);
      else if (!res.online) toast.warning(res.message);
      else toast.error(res.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بررسی وضعیت لایسنس ناموفق بود.');
    } finally {
      setValidating(false);
    }
  };

  const handleRotateToken = async () => {
    setRotating(true);
    try {
      const updated = await apiRequest<RegistrationPublicInfo>('/api/registration/rotate-token', {
        method: 'POST',
      });
      setInfo(updated);
      toast.success('توکن احراز هویت دستگاه با موفقیت چرخش (Rotate) داده شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'چرخش توکن ناموفق بود.');
    } finally {
      setRotating(false);
    }
  };

  const handleReactivate = async () => {
    if (reactivateKey.trim().length < 6 || reactivateDeviceName.trim().length < 2) {
      toast.warning('کلید لایسنس و نام دستگاه را وارد کنید.');
      return;
    }
    setReactivating(true);
    try {
      const updated = await apiRequest<RegistrationPublicInfo>('/api/registration/reactivate', {
        method: 'POST',
        body: JSON.stringify({
          licenseKey: reactivateKey.trim(),
          deviceName: reactivateDeviceName.trim(),
          replaceDeviceId: reactivateReplaceId.trim() || null,
        }),
      });
      setInfo(updated);
      setReactivateOpen(false);
      setReactivateKey('');
      toast.success('فعال‌سازی مجدد / جایگزینی دستگاه با موفقیت انجام شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'فعال‌سازی مجدد ناموفق بود.');
    } finally {
      setReactivating(false);
    }
  };

  const handleDeactivate = async () => {
    setDeactivating(true);
    try {
      const updated = await apiRequest<RegistrationPublicInfo>('/api/registration/deactivate', {
        method: 'POST',
        body: JSON.stringify({ reason: deactivateReason.trim() || 'درخواست مدیر فروشگاه' }),
      });
      setInfo(updated);
      setDeactivateOpen(false);
      setDeactivateReason('');
      toast.info('این دستگاه غیرفعال شد. داده‌ها و شناسه فروشگاه محفوظ ماندند.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'غیرفعال‌سازی دستگاه ناموفق بود.');
    } finally {
      setDeactivating(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="اطلاعات فروشگاه، لایسنس و هویت نصب"
          subtitle="شناسه‌های زیر فقط‌خواندنی هستند و تغییر دستی آن‌ها مجاز نیست. توکن احراز هویت دستگاه هرگز در رابط کاربری نمایش داده نمی‌شود."
          action={
            <Button
              variant="glass"
              size="sm"
              loading={loading}
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => void load()}
            >
              بروزرسانی
            </Button>
          }
        />

        {info && (
          <div className="space-y-5">
            {!info.apiConfigured && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--app-warning)]/40 bg-[var(--app-warning-bg)] p-3.5 text-[13px] text-[var(--app-warning)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  آدرس سرویس مرکزی فعال‌سازی لایسنس (<code dir="ltr">SERVER_URL</code>) هنوز در تنظیمات سرور تعریف نشده است. تا زمان اتصال به سرویس مرکزی، عملیات آنلاین لایسنس در دسترس نخواهد بود.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-[var(--app-text-muted)]">وضعیت لایسنس:</span>
                <Badge tone={LICENSE_TONE[info.licenseStatus]}>
                  {LICENSE_STATUS_LABELS[info.licenseStatus]}
                </Badge>
              </div>
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-[var(--app-text-muted)]">وضعیت ثبت‌نام:</span>
                <Badge tone={REG_TONE[info.registrationStatus]}>
                  {REGISTRATION_STATUS_LABELS[info.registrationStatus]}
                </Badge>
              </div>
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-[var(--app-text-muted)]">اعتبار حالت آفلاین:</span>
                <Badge tone={info.offlinePolicyAllowed ? 'success' : 'neutral'}>
                  {info.offlinePolicyAllowed
                    ? `مجاز (${toPersianDigits(info.offlineGraceDays)} روز)`
                    : 'غیرفعال / منقضی'}
                </Badge>
              </div>
            </div>

            <div className="space-y-2.5">
              <ReadOnlyIdRow
                label="لینک پنل آنلاین فروشگاه"
                value={info.panelUrl}
                href={info.panelUrl}
                hint={
                  info.panelUrl
                    ? 'برای ورود از راه دور به پنل فروشگاه در سرور مرکزی از این لینک استفاده کنید.'
                    : info.storeId && info.apiConfigured
                      ? 'برای دریافت لینک پنل، روی دکمه «بررسی وضعیت لایسنس» کلیک کنید.'
                      : 'پس از اتصال به سرور مرکزی و فعال‌سازی لایسنس نمایش داده می‌شود.'
                }
              />
              <ReadOnlyIdRow
                label="شناسه دائمی فروشگاه (Store ID)"
                value={info.storeId}
                hint="توسط سرویس مرکزی صادر می‌شود و پس از فعال‌سازی ثابت می‌ماند (اعتبارنامه ورود نیست)."
              />
              <ReadOnlyIdRow
                label="شناسه لایسنس (License ID)"
                value={info.licenseId}
                hint={info.licenseKeyMasked ? `کلید فعال‌شده: ${info.licenseKeyMasked}` : undefined}
              />
              <ReadOnlyIdRow
                label="شناسه نصب محلی (Machine ID)"
                value={info.machineId}
                hint="UUIDv4 تصادفی تولیدشده در اولین اجرا (مستقل از MAC/IP/سخت‌افزار)."
              />
              <ReadOnlyIdRow
                label="شناسه دستگاه ثبت‌شده (Device ID)"
                value={info.deviceId}
                hint={info.deviceName ? `نام دستگاه: ${info.deviceName}` : undefined}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)]/40 p-4 text-[13px] sm:grid-cols-2">
              <div>
                <span className="text-[var(--app-text-muted)]">انقضای لایسنس: </span>
                <strong className="tabular-nums text-[var(--app-text)]">
                  {info.licenseExpiresAt ? formatJalali(info.licenseExpiresAt, true) : 'نامحدود / ثبت نشده'}
                </strong>
              </div>
              <div>
                <span className="text-[var(--app-text-muted)]">آخرین بررسی آنلاین: </span>
                <strong className="tabular-nums text-[var(--app-text)]">
                  {info.lastLicenseValidationAt
                    ? formatJalali(info.lastLicenseValidationAt, true)
                    : 'هنوز انجام نشده'}
                </strong>
              </div>
              <div>
                <span className="text-[var(--app-text-muted)]">حساب دسترسی از راه دور: </span>
                <strong className="text-[var(--app-text)]" dir="ltr">
                  {info.remoteAdminUsername || 'ثبت نشده'}
                </strong>
              </div>
              <div>
                <span className="text-[var(--app-text-muted)]">ذخیره‌سازی توکن دستگاه: </span>
                <strong className="text-[var(--app-text)]">
                  {info.hasDeviceToken ? 'ذخیره‌شده در بخش امن سرور (مخفی)' : 'موجود نیست'}
                </strong>
              </div>
              <div>
                <span className="text-[var(--app-text-muted)]">نسخه نرم‌افزار: </span>
                <strong className="font-mono text-[var(--app-text)]" dir="ltr">
                  {info.appVersion}
                </strong>
              </div>
              {info.offlineGraceExpiresAt && (
                <div>
                  <span className="text-[var(--app-text-muted)]">مهلت استفاده آفلاین: </span>
                  <strong className="tabular-nums text-[var(--app-text)]">
                    {formatJalali(info.offlineGraceExpiresAt, true)}
                  </strong>
                </div>
              )}
            </div>

            {info.lastValidationError && (
              <div className="flex items-start gap-2 rounded-xl border border-[var(--app-warning)]/30 bg-[var(--app-warning-bg)] p-3 text-[12.5px] text-[var(--app-warning)]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{info.lastValidationError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--app-divider)] pt-4">
              <Button
                variant="filled"
                size="sm"
                loading={validating}
                disabled={!info.hasDeviceToken}
                icon={<ShieldCheck className="h-4 w-4" />}
                onClick={() => void handleValidate()}
              >
                بررسی آنلاین لایسنس
              </Button>
              <Button
                variant="glass"
                size="sm"
                loading={rotating}
                disabled={!info.hasDeviceToken}
                icon={<RotateCcw className="h-4 w-4" />}
                onClick={() => void handleRotateToken()}
              >
                چرخش توکن دستگاه
              </Button>
              <Button
                variant="glass"
                size="sm"
                icon={<KeyRound className="h-4 w-4" />}
                onClick={() => setReactivateOpen(true)}
              >
                فعال‌سازی مجدد / جایگزینی دستگاه
              </Button>
              {info.hasDeviceToken && (
                <Button
                  variant="glass"
                  size="sm"
                  destructive
                  icon={<Unplug className="h-4 w-4" />}
                  onClick={() => setDeactivateOpen(true)}
                >
                  غیرفعال‌سازی دستگاه
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Reactivation / Device Replacement Modal */}
      <Modal
        open={reactivateOpen}
        onOpenChange={setReactivateOpen}
        title="فعال‌سازی مجدد یا جایگزینی دستگاه"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setReactivateOpen(false)}>
              انصراف
            </Button>
            <Button
              variant="filled"
              loading={reactivating}
              onClick={() => void handleReactivate()}
            >
              تأیید و فعال‌سازی مجدد
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3.5 text-[13px]">
          <p className="text-[var(--app-text-muted)] leading-6">
            این فرآیند برای نصب مجدد یا تعویض رایانه است. شناسه دائمی فروشگاه (<code dir="ltr">Store ID</code>) تغییر نمی‌کند و یک Store ID جدید ساخته نخواهد شد.
          </p>
          <div className="space-y-1">
            <label className="block font-medium">کلید لایسنس *</label>
            <Input
              value={reactivateKey}
              onValueChange={setReactivateKey}
              placeholder="LIC-XXXX-XXXX-XXXX"
              dir="ltr"
            />
          </div>
          <div className="space-y-1">
            <label className="block font-medium">نام دستگاه جدید *</label>
            <Input
              value={reactivateDeviceName}
              onValueChange={setReactivateDeviceName}
              placeholder="رایانه صندوق اصلی"
            />
          </div>
          <div className="space-y-1">
            <label className="block font-medium">شناسه دستگاه قبلی جهت جایگزینی (اختیاری)</label>
            <Input
              value={reactivateReplaceId}
              onValueChange={setReactivateReplaceId}
              placeholder="در صورت جایگزینی یک دستگاه مشخص"
              dir="ltr"
            />
          </div>
        </div>
      </Modal>

      {/* Deactivate Modal */}
      <Modal
        open={deactivateOpen}
        onOpenChange={setDeactivateOpen}
        title="تأیید غیرفعال‌سازی این دستگاه"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="glass" onClick={() => setDeactivateOpen(false)}>
              انصراف
            </Button>
            <Button
              variant="filled"
              destructive
              loading={deactivating}
              onClick={() => void handleDeactivate()}
            >
              غیرفعال شود
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3 text-[13px]">
          <p className="text-[var(--app-text-muted)] leading-6">
            با این کار توکن احراز هویت این دستگاه پاک می‌شود، اما دیتابیس محلی، فایل‌های پشتیبان، <code dir="ltr">Store ID</code> و <code dir="ltr">Machine ID</code> بدون تغییر باقی می‌مانند تا در آینده بتوانید دستگاه را دوباره فعال کنید.
          </p>
          <div className="space-y-1">
            <label className="block font-medium">دلیل غیرفعال‌سازی (اختیاری)</label>
            <Input
              value={deactivateReason}
              onValueChange={setDeactivateReason}
              placeholder="مثلاً: تعویض رایانه فروشگاه"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
