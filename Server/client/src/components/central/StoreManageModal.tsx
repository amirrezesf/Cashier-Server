import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Spinner, Switch } from 'glisse';
import {
  Copy,
  DatabaseBackup,
  Download,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../../lib/api.ts';
import { Badge } from '../ui/Badge.tsx';
import { JalaliDatePicker } from '../ui/JalaliDatePicker.tsx';
import { formatJalali } from '../../../../shared/jalali.ts';
import { toPersianDigits } from '../../../../shared/normalize.ts';
import {
  STORE_BACKUP_SOURCE_LABELS,
  STORE_LICENSE_STATUS_LABELS,
  USER_ROLE_LABELS,
  type AuthUser,
  type StoreBackupItem,
  type StoreLicenseEvent,
  type StoreSummary,
  type UserRole,
} from '../../../../shared/types.ts';

type ManageTab = 'license' | 'users' | 'backups' | 'sync';

function formatBytes(bytes: number): string {
  if (!bytes) return '۰ بایت';
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits((bytes / 1024).toFixed(1))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} مگابایت`;
}

export function StoreManageModal({
  storeId,
  initialTab = 'license',
  onClose,
  onChanged,
}: {
  storeId: number | null;
  initialTab?: ManageTab;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<ManageTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [store, setStore] = useState<StoreSummary | null>(null);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [licenseEvents, setLicenseEvents] = useState<StoreLicenseEvent[]>([]);
  const [backups, setBackups] = useState<StoreBackupItem[]>([]);
  const [busy, setBusy] = useState(false);

  // License state
  const [customExpiry, setCustomExpiry] = useState('');
  const [maxUsersInput, setMaxUsersInput] = useState('5');
  const [licenseNote, setLicenseNote] = useState('');

  // New user state
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('admin');
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  // Backup upload
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadNote, setUploadNote] = useState('');
  const [restoreOnUpload, setRestoreOnUpload] = useState(true);

  // Rotated API key
  const [newApiKey, setNewApiKey] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    try {
      const res = await apiRequest<{
        store: StoreSummary;
        users: AuthUser[];
        licenseEvents: StoreLicenseEvent[];
        backups: StoreBackupItem[];
      }>(`/api/admin/stores/${storeId}`);
      setStore(res.store);
      setUsers(res.users);
      setLicenseEvents(res.licenseEvents);
      setBackups(res.backups);
      setCustomExpiry(res.store.licenseExpiresAt);
      setMaxUsersInput(String(res.store.maxUsers));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات فروشگاه ناموفق بود.');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [storeId, onClose]);

  useEffect(() => {
    if (storeId) {
      setTab(initialTab);
      setNewApiKey(null);
      void loadDetail();
    }
  }, [storeId, initialTab, loadDetail]);

  if (!storeId) return null;

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('کپی شد.');
    } catch {
      toast.error('کپی انجام نشد.');
    }
  };

  const runLicenseAction = async (
    action: 'renew_days' | 'set_expiry' | 'suspend' | 'activate' | 'regenerate_key',
    extra?: { days?: number; licenseExpiresAt?: string }
  ) => {
    if (!store) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stores/${store.id}/license`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          days: extra?.days,
          licenseExpiresAt: extra?.licenseExpiresAt,
          maxUsers: Number(maxUsersInput) || store.maxUsers,
          note: licenseNote.trim(),
        }),
      });
      setLicenseNote('');
      toast.success('وضعیت لایسنس فروشگاه به‌روزرسانی شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'به‌روزرسانی لایسنس ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUser = async () => {
    if (!store) return;
    const trimmedUsername = newUsername.trim();
    if (newFullName.trim().length < 2) {
      toast.error('نام و نام خانوادگی باید حداقل ۲ حرف باشد.');
      return;
    }
    if (trimmedUsername.length < 3 || trimmedUsername.length > 80) {
      toast.error('نام کاربری باید بین ۳ تا ۸۰ کاراکتر باشد.');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      toast.error('رمز عبور باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stores/${store.id}/users`, {
        method: 'POST',
        body: JSON.stringify({
          username: trimmedUsername,
          fullName: newFullName.trim(),
          password: newPassword,
          role: newRole,
        }),
      });
      setNewUsername('');
      setNewFullName('');
      setNewPassword('');
      toast.success('کاربر جدید برای فروشگاه ایجاد شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد کاربر ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (userId: number) => {
    if (!store) return;
    if (resetPassword.length < 8 || resetPassword.length > 128) {
      toast.error('رمز عبور جدید باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stores/${store.id}/users/${userId}/password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPassword }),
      });
      setResetUserId(null);
      setResetPassword('');
      toast.success('رمز عبور کاربر بازنشانی شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازنشانی رمز عبور ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUser = async (userId: number, isActive: boolean) => {
    if (!store) return;
    try {
      await apiRequest(`/api/admin/stores/${store.id}/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر وضعیت کاربر ناموفق بود.');
    }
  };

  const handleCreateBackup = async () => {
    if (!store) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stores/${store.id}/backups`, {
        method: 'POST',
        body: JSON.stringify({ note: 'پشتیبان دستی توسط مالک سرور' }),
      });
      toast.success('نسخه پشتیبان جدید ایجاد شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد پشتیبان ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBackup = async (file: File) => {
    if (!store) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('note', uploadNote.trim() || 'آپلود فایل .db از کامپیوتر فروشگاه');
      form.append('restore', restoreOnUpload ? 'true' : 'false');
      await apiRequest(`/api/admin/stores/${store.id}/backups/upload`, {
        method: 'POST',
        body: form,
      });
      setUploadNote('');
      toast.success(
        restoreOnUpload
          ? 'فایل پشتیبان آپلود و روی دیتابیس فروشگاه بازیابی شد.'
          : 'فایل پشتیبان با موفقیت ذخیره شد.'
      );
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'آپلود پشتیبان ناموفق بود.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRestoreBackup = async (backupId: number) => {
    if (!store) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/stores/${store.id}/backups/${backupId}/restore`, {
        method: 'POST',
      });
      toast.success('دیتابیس فروشگاه از نسخه انتخاب‌شده بازیابی شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBackup = async (backupId: number) => {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/backups/${backupId}`, { method: 'DELETE' });
      toast.success('نسخه پشتیبان حذف شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف پشتیبان ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const handleRotateApiKey = async () => {
    if (!store) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ apiKey: string; prefix: string }>(
        `/api/admin/stores/${store.id}/api-key/rotate`,
        { method: 'POST' }
      );
      setNewApiKey(res.apiKey);
      toast.success('کلید همگام‌سازی جدید صادر شد.');
      await loadDetail();
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'صدور کلید ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const statusTone =
    store?.effectiveLicenseStatus === 'active'
      ? store.daysUntilExpiry <= 30
        ? 'warning'
        : 'success'
      : 'danger';

  const tabBtnClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
      active
        ? 'bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]'
        : 'bg-[var(--app-canvas)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)]'
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-5 backdrop-blur-[2px]">
      <div
        className="flex max-h-[92vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[22px] border border-[var(--app-border)] bg-[var(--app-surface)] shadow-[var(--app-panel-shadow)]"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--app-divider)] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[18px] font-bold text-[var(--app-text)]">
                {store ? store.name : 'در حال بارگذاری...'}
              </h2>
              {store && (
                <Badge tone={statusTone}>
                  {STORE_LICENSE_STATUS_LABELS[store.effectiveLicenseStatus]}
                </Badge>
              )}
            </div>
            {store && (
              <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-[var(--app-text-muted)]">
                <span dir="ltr">/login/{store.slug}</span>
                <span>·</span>
                <span>{toPersianDigits(store.metrics.productCount)} کالا</span>
                <span>·</span>
                <span>{toPersianDigits(store.metrics.userCount)} کاربر</span>
                <span>·</span>
                <span>حجم دیتابیس: {formatBytes(store.metrics.dbSizeBytes)}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--app-divider)] px-6 py-3">
          <button type="button" className={tabBtnClass(tab === 'license')} onClick={() => setTab('license')}>
            <KeyRound className="h-3.5 w-3.5" /> لایسنس و تمدید
          </button>
          <button type="button" className={tabBtnClass(tab === 'users')} onClick={() => setTab('users')}>
            <Users className="h-3.5 w-3.5" /> کاربران فروشگاه
          </button>
          <button type="button" className={tabBtnClass(tab === 'backups')} onClick={() => setTab('backups')}>
            <DatabaseBackup className="h-3.5 w-3.5" /> پشتیبان‌ها ({toPersianDigits(backups.length)})
          </button>
          <button type="button" className={tabBtnClass(tab === 'sync')} onClick={() => setTab('sync')}>
            <RefreshCw className="h-3.5 w-3.5" /> لینک ورود و همگام‌سازی
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading || !store ? (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-[var(--app-text-muted)]">
              <Spinner size="md" />
              <span>در حال دریافت اطلاعات...</span>
            </div>
          ) : tab === 'license' ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-[14px] bg-[var(--app-canvas)] p-4">
                  <div className="text-[11.5px] text-[var(--app-text-muted)]">کلید لایسنس</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="flex-1 truncate text-[13px] font-semibold text-[var(--app-text)]" dir="ltr">
                      {store.licenseKey}
                    </code>
                    <Button size="sm" variant="glass" onClick={() => void copyText(store.licenseKey)} icon={<Copy className="h-3.5 w-3.5" />} />
                  </div>
                </div>
                <div className="rounded-[14px] bg-[var(--app-canvas)] p-4">
                  <div className="text-[11.5px] text-[var(--app-text-muted)]">اعتبار باقی‌مانده</div>
                  <div className="mt-1.5 text-[15px] font-bold text-[var(--app-text)] tabular-nums">
                    {formatJalali(store.licenseExpiresAt)}{' '}
                    <span className="text-[12px] font-normal text-[var(--app-text-muted)]">
                      ({store.daysUntilExpiry >= 0 ? `${toPersianDigits(store.daysUntilExpiry)} روز مانده` : `${toPersianDigits(Math.abs(store.daysUntilExpiry))} روز گذشته`})
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-[14px] border border-[var(--app-divider)] p-4">
                <div className="text-[13px] font-semibold text-[var(--app-text)]">تمدید سریع</div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="filled" loading={busy} onClick={() => void runLicenseAction('renew_days', { days: 30 })}>
                    + ۳۰ روز
                  </Button>
                  <Button size="sm" variant="glass" loading={busy} onClick={() => void runLicenseAction('renew_days', { days: 90 })}>
                    + ۹۰ روز
                  </Button>
                  <Button size="sm" variant="glass" loading={busy} onClick={() => void runLicenseAction('renew_days', { days: 365 })}>
                    + ۱ سال
                  </Button>
                  {store.effectiveLicenseStatus === 'suspended' ? (
                    <Button
                      size="sm"
                      variant="glass"
                      loading={busy}
                      onClick={() => void runLicenseAction('activate')}
                      icon={<ShieldCheck className="h-3.5 w-3.5" />}
                    >
                      فعال‌سازی مجدد
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="glass"
                      loading={busy}
                      onClick={() => void runLicenseAction('suspend')}
                      icon={<ShieldAlert className="h-3.5 w-3.5" />}
                    >
                      تعلیق لایسنس
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="glass"
                    loading={busy}
                    onClick={() => void runLicenseAction('regenerate_key')}
                    icon={<KeyRound className="h-3.5 w-3.5" />}
                  >
                    صدور کلید جدید
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
                  <JalaliDatePicker label="تنظیم تاریخ انقضا" value={customExpiry} onChange={setCustomExpiry} />
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--app-text)]">سقف کاربران</label>
                    <Input type="number" value={maxUsersInput} onValueChange={setMaxUsersInput} min={1} max={100} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--app-text)]">یادداشت تغییر</label>
                    <Input value={licenseNote} onValueChange={setLicenseNote} placeholder="مثلاً: تمدید سالانه" />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="filled"
                    loading={busy}
                    onClick={() => void runLicenseAction('set_expiry', { licenseExpiresAt: customExpiry })}
                  >
                    ذخیره تاریخ و سقف کاربر
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[13px] font-semibold text-[var(--app-text)]">تاریخچه لایسنس</div>
                <div className="divide-y divide-[var(--app-divider)] rounded-[14px] border border-[var(--app-divider)]">
                  {licenseEvents.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--app-text-muted)]">رویدادی ثبت نشده است.</div>
                  ) : (
                    licenseEvents.map((ev) => (
                      <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12.5px]">
                        <div>
                          <span className="font-medium text-[var(--app-text)]">{ev.note || ev.action}</span>
                          <span className="mx-2 text-[var(--app-text-muted)]">·</span>
                          <span className="text-[var(--app-text-muted)]">توسط {ev.actorUsername}</span>
                        </div>
                        <div className="text-[11.5px] text-[var(--app-text-muted)] tabular-nums">
                          {ev.newExpiresAt ? `تا ${formatJalali(ev.newExpiresAt)} · ` : ''}
                          {formatJalali(ev.createdAt, true)}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : tab === 'users' ? (
            <div className="space-y-5">
              <div className="divide-y divide-[var(--app-divider)] rounded-[14px] border border-[var(--app-divider)]">
                {users.map((u) => (
                  <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--app-text)]">{u.fullName}</span>
                        <Badge tone={u.isActive ? 'success' : 'danger'}>{u.isActive ? 'فعال' : 'غیرفعال'}</Badge>
                      </div>
                      <div className="mt-0.5 text-[12px] text-[var(--app-text-muted)]">
                        <span dir="ltr">{u.username}</span> · {USER_ROLE_LABELS[u.role]}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {resetUserId === u.id ? (
                        <div className="flex items-center gap-1.5">
                          <Input
                            size="sm"
                            type="password"
                            value={resetPassword}
                            onValueChange={setResetPassword}
                            placeholder="حداقل ۸ کاراکتر"
                            minLength={8}
                            maxLength={128}
                            dir="ltr"
                            className="w-36 text-left"
                          />
                          <Button size="sm" variant="filled" loading={busy} onClick={() => void handleResetPassword(u.id)}>
                            ثبت
                          </Button>
                          <Button size="sm" variant="glass" onClick={() => { setResetUserId(null); setResetPassword(''); }}>
                            لغو
                          </Button>
                        </div>
                      ) : (
                        <>
                          <Button size="sm" variant="glass" onClick={() => setResetUserId(u.id)}>
                            تغییر رمز
                          </Button>
                          <Switch checked={u.isActive} onCheckedChange={(val) => void handleToggleUser(u.id, val)} />
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3 rounded-[14px] border border-[var(--app-divider)] bg-[var(--app-canvas)] p-4">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--app-text)]">
                  <UserPlus className="h-4 w-4" /> افزودن کاربر جدید به این فروشگاه
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input value={newFullName} onValueChange={setNewFullName} placeholder="نام و نام خانوادگی" />
                  <Input value={newUsername} onValueChange={setNewUsername} dir="ltr" className="text-left" placeholder="نام کاربری (حداقل ۳ کاراکتر)" minLength={3} maxLength={80} />
                  <Input type="password" value={newPassword} onValueChange={setNewPassword} dir="ltr" className="text-left" placeholder="رمز عبور (حداقل ۸ کاراکتر)" minLength={8} maxLength={128} />
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="h-10 rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-4 text-[13px] text-[var(--app-text)]"
                  >
                    <option value="admin">مدیر فروشگاه</option>
                    <option value="accountant">حسابدار</option>
                    <option value="warehouse">انباردار</option>
                    <option value="cashier">صندوق‌دار</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" variant="filled" loading={busy} onClick={() => void handleCreateUser()}>
                    ثبت کاربر
                  </Button>
                </div>
              </div>
            </div>
          ) : tab === 'backups' ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--app-canvas)] p-4">
                <div>
                  <div className="text-[13.5px] font-semibold text-[var(--app-text)]">نسخه‌برداری فوری از دیتابیس فروشگاه</div>
                  <div className="text-[12px] text-[var(--app-text-muted)]">
                    آخرین پشتیبان: {store.lastBackupAt ? formatJalali(store.lastBackupAt, true) : 'ثبت نشده'}
                  </div>
                </div>
                <Button size="sm" variant="filled" loading={busy} onClick={() => void handleCreateBackup()} icon={<DatabaseBackup className="h-4 w-4" />}>
                  پشتیبان‌گیری همین الان
                </Button>
              </div>

              <div className="space-y-3 rounded-[14px] border border-dashed border-[var(--app-text-muted)]/35 p-4">
                <div className="text-[13px] font-semibold text-[var(--app-text)]">
                  آپلود فایل پشتیبان (.db) از کامپیوتر فروشگاه
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input value={uploadNote} onValueChange={setUploadNote} placeholder="توضیح (اختیاری)" />
                  <div className="flex items-center justify-between rounded-full bg-[var(--app-canvas)] px-4 py-2">
                    <span className="text-[12px] text-[var(--app-text)]">بازیابی فوری روی سرور</span>
                    <Switch checked={restoreOnUpload} onCheckedChange={setRestoreOnUpload} />
                  </div>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".db,.sqlite,.sqlite3"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleUploadBackup(file);
                  }}
                />
                <Button size="sm" variant="glass" loading={busy} onClick={() => fileInputRef.current?.click()} icon={<Upload className="h-4 w-4" />}>
                  انتخاب و آپلود فایل پشتیبان
                </Button>
              </div>

              <div className="divide-y divide-[var(--app-divider)] rounded-[14px] border border-[var(--app-divider)]">
                {backups.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--app-text-muted)]">
                    هنوز پشتیبانی برای این فروشگاه ثبت نشده است.
                  </div>
                ) : (
                  backups.map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12.5px]">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[var(--app-text)]" dir="ltr">{b.filename}</span>
                          <Badge tone={b.source === 'sync' ? 'accent' : b.source === 'pre-restore' ? 'warning' : 'neutral'}>
                            {STORE_BACKUP_SOURCE_LABELS[b.source]}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[var(--app-text-muted)] tabular-nums">
                          {formatJalali(b.createdAt, true)} · {formatBytes(b.sizeBytes)}
                          {b.note ? ` · ${b.note}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={`/api/admin/backups/${b.id}/download`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
                          title="دانلود فایل"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                        <Button
                          size="sm"
                          variant="glass"
                          loading={busy}
                          onClick={() => void handleRestoreBackup(b.id)}
                          icon={<RotateCcw className="h-3.5 w-3.5" />}
                        >
                          بازیابی
                        </Button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBackup(b.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--app-danger-bg)] text-[var(--app-danger)] hover:opacity-85 cursor-pointer"
                          title="حذف پشتیبان"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2 rounded-[14px] bg-[var(--app-canvas)] p-4">
                <div className="text-[12.5px] font-medium text-[var(--app-text-muted)]">لینک اختصاصی ورود این فروشگاه</div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg bg-[var(--app-surface)] px-3 py-2 text-[13px] text-[var(--app-text)]" dir="ltr">
                    {window.location.origin}/login/{store.slug}
                  </code>
                  <Button size="sm" variant="filled" onClick={() => void copyText(`${window.location.origin}/login/${store.slug}`)} icon={<Copy className="h-3.5 w-3.5" />}>
                    کپی لینک
                  </Button>
                </div>
              </div>

              <div className="space-y-3 rounded-[14px] border border-[var(--app-divider)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--app-text)]">کلید همگام‌سازی خودکار پشتیبان</div>
                    <div className="text-[12px] text-[var(--app-text-muted)]">
                      پیشوند فعلی: <code dir="ltr">{store.apiKeyPrefix}••••••••</code>
                    </div>
                  </div>
                  <Button size="sm" variant="glass" loading={busy} onClick={() => void handleRotateApiKey()} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                    تولید کلید جدید
                  </Button>
                </div>

                {newApiKey && (
                  <div className="flex items-center gap-2 rounded-[12px] bg-[var(--app-warning-bg)] p-3">
                    <code className="flex-1 truncate text-[12px] text-[var(--app-text)]" dir="ltr">{newApiKey}</code>
                    <Button size="sm" variant="filled" onClick={() => void copyText(newApiKey)} icon={<Copy className="h-3.5 w-3.5" />}>
                      کپی
                    </Button>
                  </div>
                )}

                <div className="rounded-[12px] bg-[var(--app-canvas)] p-3 text-[12px] text-[var(--app-text-muted)]">
                  <div className="mb-1.5 font-medium text-[var(--app-text)]">آدرس ارسال خودکار فایل پشتیبان (.db) از برنامه محلی فروشگاه:</div>
                  <code className="block rounded bg-[var(--app-surface)] p-2.5 text-[11.5px] leading-relaxed text-[var(--app-text)]" dir="ltr">
                    POST {window.location.origin}/api/sync/backup{'\n'}
                    Header: x-store-slug: {store.slug}{'\n'}
                    Header: x-store-api-key: &lt;YOUR_API_KEY&gt;{'\n'}
                    FormData: file=@shop.db, restore=true
                  </code>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
