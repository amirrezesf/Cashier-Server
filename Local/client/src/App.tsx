import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Spinner } from 'glisse';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { ScannerProvider, useScanner } from './context/ScannerContext.tsx';
import { SetupPage } from './pages/SetupPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { CategoriesPage } from './pages/CategoriesPage.tsx';
import { WarehousesPage } from './pages/WarehousesPage.tsx';
import { MovementsPage } from './pages/MovementsPage.tsx';
import { SerialsPage } from './pages/SerialsPage.tsx';
import { StockCountsPage } from './pages/StockCountsPage.tsx';
import { ImportExportPage } from './pages/ImportExportPage.tsx';
import { AuditLogPage } from './pages/AuditLogPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { PartiesPage } from './pages/PartiesPage.tsx';
import { InvoicesPage } from './pages/InvoicesPage.tsx';
import { PosPage } from './pages/PosPage.tsx';
import { DeliveriesPage } from './pages/DeliveriesPage.tsx';
import { TreasuryPage } from './pages/TreasuryPage.tsx';
import { ChecksPage } from './pages/ChecksPage.tsx';
import { InstallmentsPage } from './pages/InstallmentsPage.tsx';
import { RemindersPage } from './pages/RemindersPage.tsx';
import { AccountingPage } from './pages/AccountingPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';

import type { UserRole } from '../../shared/types.ts';

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === 'cashier') return '/pos';
  if (role === 'warehouse') return '/products';
  return '/';
}

function AuthenticatedRoutes() {
  const { user, loading, needsSetup, hasFeature } = useAuth();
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

  if (needsSetup) {
    return (
      <Routes>
        <Route path="*" element={<SetupPage />} />
      </Routes>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const homeRoute = getDefaultRouteForRole(user.role);
  const remindersEnabled = hasFeature('checks') || hasFeature('installments') || hasFeature('smsReminders');

  return (
    <Routes>
      <Route path="/login" element={<Navigate to={homeRoute} replace />} />
      <Route path="/" element={<DashboardPage />} />
      <Route path="/products" element={<ProductsPage />} />
      <Route path="/categories" element={<CategoriesPage />} />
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
      <Route
        path="/pos"
        element={
          ['admin', 'cashier', 'accountant'].includes(user.role) ? (
            <PosPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="/invoices"
        element={
          ['admin', 'cashier', 'accountant'].includes(user.role) ? (
            <InvoicesPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="/parties"
        element={
          ['admin', 'cashier', 'accountant'].includes(user.role) ? (
            <PartiesPage />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route
        path="/deliveries"
        element={hasFeature('delivery') ? <DeliveriesPage /> : <Navigate to={homeRoute} replace />}
      />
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
        path="/import-export"
        element={
          ['admin', 'warehouse', 'accountant'].includes(user.role) ? (
            <ImportExportPage />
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
      <Route
        path="/settings"
        element={user.role === 'admin' ? <SettingsPage /> : <Navigate to={homeRoute} replace />}
      />
      <Route
        path="/sync"
        element={
          user.role === 'admin' ? (
            <Navigate to="/settings?tab=sync" replace />
          ) : (
            <Navigate to={homeRoute} replace />
          )
        }
      />
      <Route path="*" element={<Navigate to={homeRoute} replace />} />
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
