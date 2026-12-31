import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input } from 'glisse';
import { Lock, Moon, Server, ShieldCheck, Sun, User } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import type { CentralOwner } from '../../../shared/types.ts';

export function OwnerLoginPage() {
  const { setOwnerSession, centralSettings } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        owner: CentralOwner;
        settings: { serverTitle: string; backupKeepCount: number };
      }>('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      toast.success(`خوش آمدید، ${res.owner.fullName}`);
      setOwnerSession(res.owner, res.settings);
      navigate('/admin', { replace: true });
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

      <div className="relative z-10 w-full max-w-[440px]">
        <div className="rounded-[20px] border border-[var(--app-border)] bg-[var(--app-surface)] p-7 shadow-[var(--app-card-shadow)] sm:p-9">
          <div className="mb-7 flex flex-col items-center text-center">
            <div className="mb-4 flex h-13 w-13 items-center justify-center rounded-full bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]">
              <Server className="h-6 w-6" />
            </div>
            <h1 className="text-[22px] font-bold tracking-tight text-[var(--app-text)]">
              {centralSettings.serverTitle || 'پنل مدیریت مرکزی فروشگاه‌ها'}
            </h1>
            <p className="mt-1.5 text-[13px] text-[var(--app-text-muted)]">
              ورود اختصاصی مالک سرور برای مدیریت فروشگاه‌ها، لایسنس‌ها و پشتیبان‌ها
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--app-text)]">
                نام کاربری مالک
              </label>
              <Input
                size="lg"
                value={username}
                onValueChange={setUsername}
                dir="ltr"
                className="text-right"
                icon={<User className="h-4 w-4" />}
                placeholder="owner"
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
              icon={<ShieldCheck className="h-4 w-4" />}
            >
              ورود به پنل مدیریت مرکزی
            </Button>
          </form>

          <div className="mt-6 border-t border-[var(--app-divider)] pt-4 text-center">
            <p className="text-[12px] leading-relaxed text-[var(--app-text-muted)]">
              کاربر فروشگاه هستید؟ از لینک اختصاصی فروشگاه خود به شکل{' '}
              <span className="rounded bg-[var(--app-canvas)] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--app-text)]" dir="ltr">
                /login/store-slug
              </span>{' '}
              وارد شوید.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
