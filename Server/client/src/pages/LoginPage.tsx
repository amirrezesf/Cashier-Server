import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input } from 'glisse';
import { Lock, Moon, Store, Sun, User } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { getDefaultRouteForRole } from '../App.tsx';
import type { AuthUser, ShopSettings } from '../../../shared/types.ts';

export function LoginPage() {
  const { setSession, settings } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser; settings: ShopSettings }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      toast.success(`خوش آمدید، ${res.user.fullName}`);
      setSession(res.user, res.settings);
      navigate(getDefaultRouteForRole(res.user.role), { replace: true });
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

      <div className="relative z-10 w-full max-w-[420px]">
        <div className="rounded-[16px] border border-[var(--app-border)] bg-[var(--app-surface)] p-7 shadow-[var(--app-card-shadow)] sm:p-9">
          <div className="mb-7 flex flex-col items-center text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--app-accent)] text-white">
              <Store className="h-5 w-5" />
            </div>
            <h1 className="text-[22px] font-bold tracking-tight text-[var(--app-text)]">
              {settings.shopName}
            </h1>
            <p className="mt-1.5 text-[13px] text-[var(--app-text-muted)]">
              برای ادامه، نام کاربری و رمز عبور خود را وارد کنید.
            </p>
          </div>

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
                placeholder="نام کاربری"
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
              className="w-full mt-2"
            >
              ورود به سامانه
            </Button>
          </form>
        </div>

        <p className="mt-5 text-center text-[12px] text-[var(--app-text-muted)]">
          سامانه حسابداری و انبارداری آفلاین
        </p>
      </div>
    </div>
  );
}
