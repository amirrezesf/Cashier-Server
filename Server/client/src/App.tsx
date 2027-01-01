import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Spinner } from 'glisse';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { ScannerProvider, useScanner } from './context/ScannerContext.tsx';
import { OwnerLoginPage } from './pages/OwnerLoginPage.tsx';
import { StoreLoginPage } from './pages/StoreLoginPage.tsx';
import { CentralAdminPage } from './pages/CentralAdminPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { CategoriesPage } from './pages/CategoriesPage.tsx';
import { WarehousesPage } from './pages/WarehousesPage.tsx';
import { MovementsPage } from './pages/MovementsPage.tsx';
import { SerialsPage } from './pages/SerialsPage.tsx';
import { StockCountsPage } from './pages/StockCountsPage.tsx';
import { ImportExportPage } from './pages/ImportExportPage.tsx';
import { AuditLogPage } from './pages/AuditLogPage.tsx';
import { TreasuryPage } from './pages/TreasuryPage.tsx';
import { ChecksPage } from './pages/ChecksPage.tsx';
import { InstallmentsPage } from './pages/InstallmentsPage.tsx';
import { RemindersPage } from './pages/RemindersPage.tsx';
import { AccountingPage } from './pages/AccountingPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { STORE_SUB_PATHS, storePath } from './lib/storePaths.ts';

import type { UserRole } from '../../shared/types.ts';

export function getDefaultRouteForRole(_role?: UserRole, slug?: string | null): string {
  return slug ? storePath(slug, '/warehouses') : '/login';
}

function LegacyStoreRedirect({ subPath }: { subPath: string }) {
  const { user, store } = useAuth();
  const location = useLocation();
  if (user && store?.slug) {
    return (
      <Navigate
        to={`${storePath(store.slug, subPath)}${location.search}${location.hash}`}
        replace
      />
    );
  }
  return <Navigate to="/login" replace />;
}

function StoreRouteGuard() {
  const { slug = '', '*': splat = '' } = useParams<{ slug: string; '*': string }>();
  const { user, store, hasFeature } = useAuth();
  const location = useLocation();

  const normalizedSlug = slug.trim().toLowerCase();
  const activeSlug = store?.slug?.toLowerCase() ?? null;
  const subPath = splat ? `/${splat}` : '/warehouses';

  if (!user || !activeSlug) {
    return <Navigate to={normalizedSlug ? `/login/${encodeURIComponent(normalizedSlug)}` : '/login'} replace />;
  }

  if (normalizedSlug !== activeSlug) {
    return (
      <Navigate
        to={`${storePath(activeSlug, subPath)}${location.search}${location.hash}`}
        replace
      />
    );
  }

  const homeRoute = storePath(activeSlug, '/warehouses');
  const remindersEnabled = hasFeature('checks') || hasFeature('installments') || hasFeature('smsReminders');

  return (
    <Routes>
      <Route index element={<Navigate to={homeRoute} replace />} />

      {/* Section 1: انبار و موجودی */}
      <Route path="warehouses" element={<WarehousesPage />} />
      <Route path="movements" element={<MovementsPage />} />
      <Route
        path="serials"
        element={hasFeature('serials') ? <SerialsPage /> : <Navigate to={homeRoute} replace />}
      />
      <Route
        path="stock-counts"
        element={hasFeature('stockCounts') ? <StockCountsPage /> : <Navigate to={homeRoute} replace />}
      />

      {/* Section 2: کالاها */}
      <Route path="products" element={<ProductsPage />} />
      <Route path="categories" element={<CategoriesPage />} />
      <Route
        path="import-export"
        element={
          ['admin', 'warehouse', 'accountant'].includes(user.role) ? (
            <ImportExportPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />

      {/* Section 3: پول و چک */}
      <Route
        path="treasury"
        element={
          ['admin', 'accountant', 'cashier'].includes(user.role) ? (
            <TreasuryPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="checks"
        element={
          hasFeature('checks') && ['admin', 'accountant', 'cashier'].includes(user.role) ? (
            <ChecksPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="installments"
        element={
          hasFeature('installments') && ['admin', 'accountant', 'cashier'].includes(user.role) ? (
            <InstallmentsPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="reminders"
        element={
          remindersEnabled && ['admin', 'accountant', 'cashier'].includes(user.role) ? (
            <RemindersPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />

      {/* Section 4: گزارش‌ها */}
      <Route
        path="reports"
        element={
          ['admin', 'accountant', 'cashier'].includes(user.role) ? (
            <ReportsPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="accounting"
        element={
          hasFeature('accounting') && ['admin', 'accountant'].includes(user.role) ? (
            <AccountingPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="audit"
        element={
          ['admin', 'accountant'].includes(user.role) ? (
            <AuditLogPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />

      <Route path="*" element={<Navigate to={homeRoute} replace />} />
    </Routes>
  );
}

function AuthenticatedRoutes() {
  const { user, store, owner, loading } = useAuth();
  const navigate = useNavigate();
  const { onNavigateToProduct, onCreateProductWithBarcode } = useScanner();
  const activeSlug = store?.slug ?? null;

  useEffect(() => {
    onNavigateToProduct((productId) => {
      if (!activeSlug) return;
      navigate(storePath(activeSlug, `/products?open=${productId}`));
    });
    onCreateProductWithBarcode((barcode) => {
      if (!activeSlug) return;
      navigate(storePath(activeSlug, `/products?new=1&barcode=${encodeURIComponent(barcode)}`));
    });
  }, [navigate, activeSlug, onNavigateToProduct, onCreateProductWithBarcode]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-[var(--lg-muted)]">
        <Spinner size="md" />
        <span>در حال آماده‌سازی سامانه...</span>
      </div>
    );
  }

  const homeRoute = activeSlug ? storePath(activeSlug, '/warehouses') : '/login';
  const rootTarget = owner ? '/admin' : user && activeSlug ? homeRoute : '/login';

  return (
    <Routes>
      {/* Central Owner Auth & Portal (no setup page) */}
      <Route path="/login" element={owner ? <Navigate to="/admin" replace /> : <OwnerLoginPage />} />
      <Route path="/admin" element={owner ? <CentralAdminPage /> : <Navigate to="/login" replace />} />
      <Route path="/admin/*" element={owner ? <CentralAdminPage /> : <Navigate to="/login" replace />} />

      {/* Unique Per-Store Login */}
      <Route path="/login/:slug" element={<StoreLoginPage />} />

      {/* Root redirect */}
      <Route path="/" element={<Navigate to={rootTarget} replace />} />

      {/* Redirect legacy un-prefixed store URLs to /:slug/... */}
      {STORE_SUB_PATHS.map((subPath) => (
        <Route key={subPath} path={subPath} element={<LegacyStoreRedirect subPath={subPath} />} />
      ))}

      {/* Store Portal scoped under /:slug/* — STRICTLY limited to the 4 requested sections:
          1) انبار و موجودی (/:slug/warehouses, /movements, /serials, /stock-counts)
          2) کالاها (/:slug/products, /categories, /import-export)
          3) پول و چک (/:slug/treasury, /checks, /installments, /reminders)
          4) گزارش‌ها (/:slug/reports, /accounting, /audit)
      */}
      <Route path="/:slug/*" element={<StoreRouteGuard />} />

      <Route path="*" element={<Navigate to={rootTarget} replace />} />
    </Routes>
  );
}

function ScannerWrapper() {
  const { user } = useAuth();
  return (
    <ScannerProvider enabled={Boolean(user)}>
      <AuthenticatedRoutes />
    </ScannerProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ScannerWrapper />
      </AuthProvider>
    </ThemeProvider>
  );
}
