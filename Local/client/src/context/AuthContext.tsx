import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api.ts';
import {
  ALL_FEATURES_ENABLED,
  isFeatureEnabled,
  type FeatureFlags,
  type FeatureKey,
} from '../../../shared/features.ts';
import { canSeeCostPrice, type AuthUser, type ShopSettings } from '../../../shared/types.ts';

interface AuthContextValue {
  user: AuthUser | null;
  settings: ShopSettings;
  features: FeatureFlags;
  hasFeature: (key: FeatureKey) => boolean;
  loading: boolean;
  needsSetup: boolean;
  canSeeCost: boolean;
  isAdmin: boolean;
  refreshAuth: () => Promise<void>;
  setSession: (user: AuthUser, settings?: ShopSettings) => void;
  setSettings: (settings: ShopSettings) => void;
  setFeatures: (features: FeatureFlags) => void;
  logout: () => Promise<void>;
}

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: 'فروشگاه تجهیزات آشپزخانه و لوازم خانگی',
  displayCurrency: 'toman',
  allowNegativeStock: false,
  defaultLabelSize: '50x30',
  defaultInvoicePaperSize: 'a4',
  phone: '',
  address: '',
  vatRate: 10,
  shopLogoUrl: '',
  invoiceHeader: '',
  invoiceFooter: '',
  economicCode: '',
  nationalId: '',
  postalCode: '',
  warrantyTerms: '',
  features: ALL_FEATURES_ENABLED,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiRequest<{
        needsSetup: boolean;
        user: AuthUser | null;
        settings: ShopSettings;
      }>('/api/auth/status');
      setNeedsSetup(data.needsSetup);
      setUser(data.user);
      if (data.settings) {
        setSettings({
          ...DEFAULT_SETTINGS,
          ...data.settings,
          features: data.settings.features ?? ALL_FEATURES_ENABLED,
        });
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  const setSession = useCallback((nextUser: AuthUser, nextSettings?: ShopSettings) => {
    setUser(nextUser);
    setNeedsSetup(false);
    if (nextSettings) {
      setSettings({
        ...DEFAULT_SETTINGS,
        ...nextSettings,
        features: nextSettings.features ?? ALL_FEATURES_ENABLED,
      });
    }
  }, []);

  const setFeatures = useCallback((nextFeatures: FeatureFlags) => {
    setSettings((prev) => ({ ...prev, features: nextFeatures }));
  }, []);

  const features = settings.features ?? ALL_FEATURES_ENABLED;

  const hasFeature = useCallback(
    (key: FeatureKey) => isFeatureEnabled(features, key),
    [features]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        settings,
        features,
        hasFeature,
        loading,
        needsSetup,
        canSeeCost: user ? canSeeCostPrice(user.role) : false,
        isAdmin: user?.role === 'admin',
        refreshAuth,
        setSession,
        setSettings,
        setFeatures,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
