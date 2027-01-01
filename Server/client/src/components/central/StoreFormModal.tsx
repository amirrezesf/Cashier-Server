import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Switch } from 'glisse';
import { Copy, Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../../lib/api.ts';
import { JalaliDatePicker } from '../ui/JalaliDatePicker.tsx';
import { todayIsoDate } from '../../../../shared/jalali.ts';
import type { StoreSummary } from '../../../../shared/types.ts';

interface StoreFormModalProps {
  open: boolean;
  editingStore: StoreSummary | null;
  onClose: () => void;
  onSaved: (store: StoreSummary, createdApiKey?: string) => void;
}

function addDaysIso(days: number): string {
  const d = new Date(`${todayIsoDate()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function StoreFormModal({ open, editingStore, onClose, onSaved }: StoreFormModalProps) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [maxUsers, setMaxUsers] = useState('5');
  const [licenseExpiresAt, setLicenseExpiresAt] = useState(() => addDaysIso(365));
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [seedSampleData, setSeedSampleData] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [createdInfo, setCreatedInfo] = useState<{ store: StoreSummary; apiKey: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCreatedInfo(null);
    setCopiedKey(false);
    if (editingStore) {
      setName(editingStore.name);
      setSlug(editingStore.slug);
      setOwnerName(editingStore.ownerName);
      setPhone(editingStore.phone);
      setAddress(editingStore.address);
      setNotes(editingStore.notes);
      setMaxUsers(String(editingStore.maxUsers));
      setLicenseExpiresAt(editingStore.licenseExpiresAt);
      setIsActive(editingStore.isActive);
    } else {
      setName('');
      setSlug('');
      setOwnerName('');
      setPhone('');
      setAddress('');
      setNotes('');
      setMaxUsers('5');
      setLicenseExpiresAt(addDaysIso(365));
      setAdminUsername('admin');
      setAdminFullName('');
      setAdminPassword('');
      setSeedSampleData(false);
      setIsActive(true);
    }
  }, [open, editingStore]);

  if (!open) return null;

  const loginUrlPreview = `${window.location.origin}/login/${slug.trim().toLowerCase() || 'store-id'}`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingStore) {
        const res = await apiRequest<{ store: StoreSummary }>(`/api/admin/stores/${editingStore.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            ownerName: ownerName.trim(),
            phone: phone.trim(),
            address: address.trim(),
            notes: notes.trim(),
            maxUsers: Number(maxUsers) || 5,
            isActive,
          }),
        });
        toast.success('اطلاعات فروشگاه به‌روزرسانی شد.');
        onSaved(res.store);
        onClose();
      } else {
        if (adminUsername.trim().length < 3 || adminUsername.trim().length > 80) {
          toast.error('نام کاربری مدیر فروشگاه باید بین ۳ تا ۸۰ کاراکتر باشد.');
          setSubmitting(false);
          return;
        }
        if (adminPassword.length < 8) {
          toast.error('رمز عبور مدیر فروشگاه باید حداقل ۸ کاراکتر باشد.');
          setSubmitting(false);
          return;
        }
        const res = await apiRequest<{ store: StoreSummary; apiKey: string }>('/api/admin/stores', {
          method: 'POST',
          body: JSON.stringify({
            slug: slug.trim().toLowerCase(),
            name: name.trim(),
            ownerName: ownerName.trim(),
            phone: phone.trim(),
            address: address.trim(),
            notes: notes.trim(),
            licenseExpiresAt,
            maxUsers: Number(maxUsers) || 5,
            adminUsername: adminUsername.trim(),
            adminFullName: adminFullName.trim() || ownerName.trim() || `مدیر ${name.trim()}`,
            adminPassword,
            seedSampleData,
          }),
        });
        toast.success('فروشگاه جدید با موفقیت ایجاد شد.');
        setCreatedInfo(res);
        onSaved(res.store, res.apiKey);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت فروشگاه ناموفق بود.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (text: string, isApiKey = false) => {
    try {
      await navigator.clipboard.writeText(text);
      if (isApiKey) {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2000);
      }
      toast.success('در حافظه کپی شد.');
    } catch {
      toast.error('کپی انجام نشد.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div
        className="max-h-[90vh] w-full max-w-[600px] overflow-y-auto rounded-[20px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-[var(--app-panel-shadow)]"
        dir="rtl"
      >
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-[var(--app-divider)] pb-4">
          <h2 className="text-[18px] font-bold text-[var(--app-text)]">
            {createdInfo
              ? 'فروشگاه جدید ایجاد شد'
              : editingStore
                ? `ویرایش فروشگاه: ${editingStore.name}`
                : 'افزودن فروشگاه جدید'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--app-pill-bg)] text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {createdInfo ? (
          <div className="space-y-4">
            <div className="rounded-[14px] bg-[var(--app-success-bg)] p-4 text-[13px] text-[var(--app-success)]">
              دیتابیس اختصاصی فروشگاه با موفقیت ساخته شد و لینک ورود و لایسنس فعال است.
            </div>

            <div className="space-y-2 rounded-[14px] border border-[var(--app-divider)] bg-[var(--app-canvas)] p-4">
              <div className="text-xs font-medium text-[var(--app-text-muted)]">لینک اختصاصی ورود فروشگاه:</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-lg bg-[var(--app-surface)] px-3 py-2 text-[12.5px] text-[var(--app-text)]" dir="ltr">
                  {window.location.origin}/login/{createdInfo.store.slug}
                </code>
                <Button
                  size="sm"
                  variant="glass"
                  onClick={() => void handleCopy(`${window.location.origin}/login/${createdInfo.store.slug}`)}
                  icon={<Copy className="h-3.5 w-3.5" />}
                >
                  کپی
                </Button>
              </div>
            </div>

            <div className="space-y-2 rounded-[14px] border border-[var(--app-divider)] bg-[var(--app-canvas)] p-4">
              <div className="text-xs font-medium text-[var(--app-text-muted)]">کلید لایسنس:</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-lg bg-[var(--app-surface)] px-3 py-2 text-[12.5px] text-[var(--app-text)]" dir="ltr">
                  {createdInfo.store.licenseKey}
                </code>
                <Button
                  size="sm"
                  variant="glass"
                  onClick={() => void handleCopy(createdInfo.store.licenseKey)}
                  icon={<Copy className="h-3.5 w-3.5" />}
                >
                  کپی
                </Button>
              </div>
            </div>

            <div className="space-y-2 rounded-[14px] border border-[var(--app-warning)]/30 bg-[var(--app-warning-bg)] p-4">
              <div className="text-xs font-semibold text-[var(--app-warning)]">
                کلید همگام‌سازی پشتیبان (فقط یک‌بار نمایش داده می‌شود):
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-lg bg-[var(--app-surface)] px-3 py-2 text-[12px] text-[var(--app-text)]" dir="ltr">
                  {createdInfo.apiKey}
                </code>
                <Button
                  size="sm"
                  variant="filled"
                  onClick={() => void handleCopy(createdInfo.apiKey, true)}
                  icon={copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                >
                  {copiedKey ? 'کپی شد' : 'کپی'}
                </Button>
              </div>
              <p className="text-[11.5px] text-[var(--app-text-muted)]">
                این کلید را برای ارسال خودکار پشتیبان از کامپیوتر فروشگاه به سرور مرکزی ذخیره کنید.
              </p>
            </div>

            <div className="flex justify-end pt-2">
              <Button variant="filled" onClick={onClose}>
                تأیید و بستن
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--app-text)]">نام فروشگاه *</label>
                <Input value={name} onValueChange={setName} placeholder="مثلاً: فروشگاه لوازم خانگی نگین" required />
              </div>

              {!editingStore && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-medium text-[var(--app-text)]">
                    شناسه یکتای لینک ورود (Slug انگلیسی) *
                  </label>
                  <Input
                    value={slug}
                    onValueChange={(v) => setSlug(v.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    dir="ltr"
                    className="text-left"
                    placeholder="negin-tehran"
                    required
                  />
                  <p className="text-[11.5px] text-[var(--app-text-muted)]" dir="ltr">
                    {loginUrlPreview}
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--app-text)]">نام مالک / مدیر</label>
                <Input value={ownerName} onValueChange={setOwnerName} placeholder="نام و نام خانوادگی" />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--app-text)]">شماره تماس</label>
                <Input value={phone} onValueChange={setPhone} dir="ltr" className="text-right" placeholder="0912..." />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--app-text)]">آدرس</label>
                <Input value={address} onValueChange={setAddress} placeholder="آدرس فروشگاه" />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--app-text)]">سقف کاربران مجاز</label>
                <Input type="number" value={maxUsers} onValueChange={setMaxUsers} min={1} max={100} />
              </div>

              {!editingStore ? (
                <div className="space-y-1.5">
                  <JalaliDatePicker
                    label="تاریخ انقضای لایسنس اولیه"
                    value={licenseExpiresAt}
                    onChange={setLicenseExpiresAt}
                  />
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-[12px] bg-[var(--app-canvas)] px-4 py-2.5 self-end">
                  <span className="text-xs font-medium text-[var(--app-text)]">فروشگاه فعال است</span>
                  <Switch checked={isActive} onCheckedChange={setIsActive} />
                </div>
              )}
            </div>

            {!editingStore && (
              <div className="space-y-3 rounded-[14px] border border-[var(--app-divider)] bg-[var(--app-canvas)] p-4">
                <div className="text-xs font-semibold text-[var(--app-text)]">حساب کاربری مدیر فروشگاه</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-[11.5px] text-[var(--app-text-muted)]">نام کاربری *</label>
                    <Input
                      value={adminUsername}
                      onValueChange={setAdminUsername}
                      dir="ltr"
                      className="text-left"
                      minLength={3}
                      maxLength={80}
                      placeholder="حداقل ۳ کاراکتر"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] text-[var(--app-text-muted)]">رمز عبور *</label>
                    <Input
                      type="password"
                      value={adminPassword}
                      onValueChange={setAdminPassword}
                      dir="ltr"
                      className="text-left"
                      minLength={8}
                      maxLength={128}
                      placeholder="حداقل ۸ کاراکتر"
                      required
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-[11.5px] text-[var(--app-text-muted)]">نام نمایشی مدیر</label>
                    <Input value={adminFullName} onValueChange={setAdminFullName} placeholder="مدیر فروشگاه" />
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[12px] text-[var(--app-text-muted)]">
                    افزودن کالاها و داده‌های نمونه برای شروع و تست
                  </span>
                  <Switch checked={seedSampleData} onCheckedChange={setSeedSampleData} />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--app-text)]">یادداشت داخلی مالک</label>
              <Input value={notes} onValueChange={setNotes} placeholder="توضیحات قرارداد، پشتیبانی یا نوع اشتراک..." />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--app-divider)] pt-4">
              <Button type="button" variant="glass" onClick={onClose}>
                انصراف
              </Button>
              <Button type="submit" variant="filled" loading={submitting}>
                {editingStore ? 'ذخیره تغییرات' : 'ایجاد فروشگاه'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
