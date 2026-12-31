import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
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

import type { UserRole } from '../../shared/types.ts';

export function getDefaultRouteForRole(_role?: UserRole): string {
  return '/warehouses';
}

function AuthenticatedRoutes() {
  const { user, owner, loading, hasFeature } = useAuth();
  const navigate = useNavigate();
  const { onNavigateToProduct, onCreateProductWithBarcode } = useScanner();

  useEffect(() => {
    onNavigateToProduct((productId) => {
      navigate(`/products?open=${productId}`);
    });
    onCreateProductWithBarcode((barcode) => {
      navigate(`/products?new=1&barcode=${encodeURIComponent(barcode)}`);
    });
  }, [navigate, onNavigateToProduct, onCreateProductWithBarcode]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-[var(--lg-muted)]">
        <Spinner size="md" />
        <span>در حال آماده‌سازی سامانه...</span>
      </div>
    );
  }

  const homeRoute = '/warehouses';
  const remindersEnabled = hasFeature('checks') || hasFeature('installments') || hasFeature('smsReminders');
  const rootTarget = owner ? '/admin' : user ? homeRoute : '/login';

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

      {/* Store Portal — STRICTLY limited to the 4 requested sections:
          1) انبار و موجودی (/warehouses, /movements, /serials, /stock-counts)
          2) کالاها (/products, /categories, /import-export)
          3) پول و چک (/treasury, /checks, /installments, /reminders)
          4) گزارش‌ها (/reports, /accounting, /audit)
      */}
      {user ? (
        <>
          {/* Section 1: انبار و موجودی */}
          <Route path="/warehouses" element={<WarehousesPage />} />
          <Route path="/movements" element={<MovementsPage />} />
          <Route
            path="/serials"
            element={hasFeature('serials') ? <SerialsPage /> : <Navigate to={homeRoute} replace />}
          />
          <Route
            path="/stock-counts"
            element={hasFeature('stockCounts') ? <StockCountsPage /> : <Navigate to={homeRoute} replace />}
          />

          {/* Section 2: کالاها */}
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/categories" element={<CategoriesPage />} />
          <Route
            path="/import-export"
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
            path="/treasury"
            element={
              ['admin', 'accountant', 'cashier'].includes(user.role) ? (
                <TreasuryPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
          <Route
            path="/checks"
            element={
              hasFeature('checks') && ['admin', 'accountant', 'cashier'].includes(user.role) ? (
                <ChecksPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
          <Route
            path="/installments"
            element={
              hasFeature('installments') && ['admin', 'accountant', 'cashier'].includes(user.role) ? (
                <InstallmentsPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
          <Route
            path="/reminders"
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
            path="/reports"
            element={
              ['admin', 'accountant', 'cashier'].includes(user.role) ? (
                <ReportsPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
          <Route
            path="/accounting"
            element={
              hasFeature('accounting') && ['admin', 'accountant'].includes(user.role) ? (
                <AccountingPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
          <Route
            path="/audit"
            element={
              ['admin', 'accountant'].includes(user.role) ? (
                <AuditLogPage />
              ) : (
                <Navigate to={homeRoute} replace />
              )
            }
          />
        </>
      ) : null}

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
