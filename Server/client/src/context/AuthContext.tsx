import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '../lib/api.ts';
import {
  ALL_FEATURES_ENABLED,
  isFeatureEnabled,
  type FeatureFlags,
  type FeatureKey,
} from '../../../shared/features.ts';
import {
  canSeeCostPrice,
  type AuthUser,
  type CentralOwner,
  type PublicStoreInfo,
  type ShopSettings,
} from '../../../shared/types.ts';

interface CentralSettings {
  serverTitle: string;
  backupKeepCount: number;
}

interface AuthContextValue {
  user: AuthUser | null;
  store: PublicStoreInfo | null;
  owner: CentralOwner | null;
  centralSettings: CentralSettings;
  settings: ShopSettings;
  features: FeatureFlags;
  hasFeature: (key: FeatureKey) => boolean;
  loading: boolean;
  needsSetup: boolean;
  canSeeCost: boolean;
  isAdmin: boolean;
  refreshAuth: () => Promise<void>;
  setSession: (user: AuthUser, settings?: ShopSettings, store?: PublicStoreInfo | null) => void;
  setOwnerSession: (owner: CentralOwner, nextCentralSettings?: CentralSettings) => void;
  setCentralSettings: (next: CentralSettings) => void;
  setSettings: (settings: ShopSettings) => void;
  setFeatures: (features: FeatureFlags) => void;
  logout: () => Promise<void>;
  ownerLogout: () => Promise<void>;
}

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: 'فروشگاه تجهیزات آشپزخانه و لوازم خانگی',
  displayCurrency: 'toman',
  allowNegativeStock: false,
  defaultLabelSize: '50x30',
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

const DEFAULT_CENTRAL_SETTINGS: CentralSettings = {
  serverTitle: 'پنل مدیریت مرکزی فروشگاه‌ها',
  backupKeepCount: 20,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [store, setStore] = useState<PublicStoreInfo | null>(null);
  const [owner, setOwner] = useState<CentralOwner | null>(null);
  const [centralSettings, setCentralSettings] = useState<CentralSettings>(DEFAULT_CENTRAL_SETTINGS);
  const [settings, setSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  const refreshAuth = useCallback(async () => {
    try {
      const [ownerRes, storeRes] = await Promise.all([
        apiRequest<{ owner: CentralOwner | null; settings: CentralSettings }>('/api/admin/auth/status').catch(
          () => ({ owner: null, settings: DEFAULT_CENTRAL_SETTINGS })
        ),
        apiRequest<{
          needsSetup: boolean;
          user: AuthUser | null;
          store?: PublicStoreInfo | null;
          settings: ShopSettings;
        }>('/api/auth/status').catch(() => ({
          needsSetup: false,
          user: null,
          store: null,
          settings: DEFAULT_SETTINGS,
        })),
      ]);

      setOwner(ownerRes.owner);
      if (ownerRes.settings) {
        setCentralSettings(ownerRes.settings);
      }
      setUser(storeRes.user);
      setStore(storeRes.store ?? null);
      if (storeRes.settings) {
        setSettings({
          ...DEFAULT_SETTINGS,
          ...storeRes.settings,
          features: storeRes.settings.features ?? ALL_FEATURES_ENABLED,
        });
      }
    } catch {
      setUser(null);
      setOwner(null);
      setStore(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  const setSession = useCallback(
    (nextUser: AuthUser, nextSettings?: ShopSettings, nextStore?: PublicStoreInfo | null) => {
      setUser(nextUser);
      if (nextStore !== undefined) setStore(nextStore);
      if (nextSettings) {
        setSettings({
          ...DEFAULT_SETTINGS,
          ...nextSettings,
          features: nextSettings.features ?? ALL_FEATURES_ENABLED,
        });
      }
    },
    []
  );

  const setOwnerSession = useCallback((nextOwner: CentralOwner, nextCentralSettings?: CentralSettings) => {
    setOwner(nextOwner);
    if (nextCentralSettings) setCentralSettings(nextCentralSettings);
  }, []);

  const setFeatures = useCallback((nextFeatures: FeatureFlags) => {
    setSettings((prev) => ({ ...prev, features: nextFeatures }));
  }, []);

  const features = settings.features ?? ALL_FEATURES_ENABLED;
  const hasFeature = useCallback((key: FeatureKey) => isFeatureEnabled(features, key), [features]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setStore(null);
    }
  }, []);

  const ownerLogout = useCallback(async () => {
    try {
      await apiRequest('/api/admin/auth/logout', { method: 'POST' });
    } finally {
      setOwner(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        store,
        owner,
        centralSettings,
        settings,
        features,
        hasFeature,
        loading,
        needsSetup: false,
        canSeeCost: user ? canSeeCostPrice(user.role) : false,
        isAdmin: user?.role === 'admin',
        refreshAuth,
        setSession,
        setOwnerSession,
        setCentralSettings,
        setSettings,
        setFeatures,
        logout,
        ownerLogout,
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
