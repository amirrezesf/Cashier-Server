import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Input, Spinner } from 'glisse';
import { AlertTriangle, Lock, Moon, ShieldOff, Store, Sun, User } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { storePath } from '../lib/storePaths.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import type { AuthUser, PublicStoreInfo, ShopSettings } from '../../../shared/types.ts';

export function StoreLoginPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { setSession } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [storeInfo, setStoreInfo] = useState<PublicStoreInfo | null>(null);
  const [loadingStore, setLoadingStore] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingStore(true);
    setNotFound(false);
    apiRequest<PublicStoreInfo>(`/api/stores/public/${encodeURIComponent(slug.toLowerCase())}`)
      .then((info) => {
        if (!cancelled) setStoreInfo(info);
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setStoreInfo(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStore(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!storeInfo || !storeInfo.canLogin) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        user: AuthUser;
        settings: ShopSettings;
        store: PublicStoreInfo;
      }>(`/api/auth/store/${encodeURIComponent(storeInfo.slug)}/login`, {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      toast.success(`خوش آمدید، ${res.user.fullName}`);
      setSession(res.user, res.settings, res.store);
      navigate(storePath(res.store.slug, '/warehouses'), { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ورود ناموفق بود.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen w-full flex-col items-center justify-center bg-[var(--app-canvas)] p-4 sm:p-8"
      dir="rtl"
    >
      <div className="fixed left-4 top-4 z-20 sm:left-6 sm:top-6">
        <Button
          variant="glass"
          size="sm"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'حالت تاریک' : 'حالت روشن'}
          icon={theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        />
      </div>

      <div className="relative z-10 w-full max-w-[430px]">
        <div className="rounded-[20px] border border-[var(--app-border)] bg-[var(--app-surface)] p-7 shadow-[var(--app-card-shadow)] sm:p-9">
          {loadingStore ? (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-sm text-[var(--app-text-muted)]">
              <Spinner size="md" />
              <span>در حال بررسی لینک فروشگاه...</span>
            </div>
          ) : notFound || !storeInfo ? (
            <div className="flex flex-col items-center text-center py-6">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--app-danger-bg)] text-[var(--app-danger)]">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <h1 className="text-[20px] font-bold text-[var(--app-text)]">فروشگاه یافت نشد</h1>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--app-text-muted)]">
                شناسه <span className="font-semibold text-[var(--app-text)]" dir="ltr">/login/{slug}</span> در سرور مرکزی ثبت نشده است.
                لطفاً لینک اختصاصی را با مدیر سیستم بررسی کنید.
              </p>
              <Link
                to="/login"
                className="mt-6 inline-flex items-center rounded-full bg-[var(--app-pill-bg)] px-5 py-2.5 text-[13px] font-medium text-[var(--app-text)] hover:bg-[var(--app-pill-hover)]"
              >
                ورود مالک سرور
              </Link>
            </div>
          ) : (
            <>
              <div className="mb-7 flex flex-col items-center text-center">
                <div className="mb-4 flex h-13 w-13 items-center justify-center rounded-full bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]">
                  <Store className="h-6 w-6" />
                </div>
                <h1 className="text-[21px] font-bold tracking-tight text-[var(--app-text)]">
                  {storeInfo.name}
                </h1>
                <p className="mt-1 text-[12.5px] text-[var(--app-text-muted)]" dir="ltr">
                  /login/{storeInfo.slug}
                </p>
              </div>

              {!storeInfo.canLogin ? (
                <div className="rounded-[14px] border border-[var(--app-danger)]/20 bg-[var(--app-danger-bg)] p-4 text-center">
                  <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-surface)] text-[var(--app-danger)]">
                    <ShieldOff className="h-5 w-5" />
                  </div>
                  <p className="text-[13.5px] font-semibold text-[var(--app-danger)]">
                    امکان ورود به این فروشگاه وجود ندارد
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--app-text)]">
                    {storeInfo.blockedReason}
                  </p>
                  <p className="mt-2 text-[12px] text-[var(--app-text-muted)] tabular-nums">
                    تاریخ انقضای لایسنس: {formatJalali(storeInfo.licenseExpiresAt)}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--app-text)]">
                      نام کاربری
                    </label>
                    <Input
                      size="lg"
                      value={username}
                      onValueChange={setUsername}
                      dir="ltr"
                      className="text-right"
                      icon={<User className="h-4 w-4" />}
                      placeholder="نام کاربری فروشگاه"
                      required
                      autoFocus
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--app-text)]">
                      رمز عبور
                    </label>
                    <Input
                      size="lg"
                      type="password"
                      value={password}
                      onValueChange={setPassword}
                      dir="ltr"
                      className="text-right"
                      icon={<Lock className="h-4 w-4" />}
                      placeholder="رمز عبور"
                      required
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="filled"
                    size="lg"
                    loading={submitting}
                    className="mt-2 w-full"
                  >
                    ورود به پنل فروشگاه
                  </Button>
                </form>
              )}

              <div className="mt-6 border-t border-[var(--app-divider)] pt-4 text-center text-[12px] text-[var(--app-text-muted)]">
                دسترسی آنلاین به انبار و موجودی، کالاها، پول و چک و گزارش‌ها
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
