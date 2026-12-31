import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from 'glisse';
import { QrCode, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest, ApiError } from '../lib/api.ts';
import { useGlobalBarcodeScanner } from '../lib/barcodeScanner.ts';
import { isAndroidDevice } from '../lib/device.ts';
import type { Product } from '../../../shared/types.ts';
import { CameraScannerModal } from '../components/ui/CameraScannerModal.tsx';
import { UnknownBarcodeModal } from '../components/ui/UnknownBarcodeModal.tsx';

const ANDROID_PROMPT_DISMISSED_KEY = 'android-qr-prompt-dismissed';

type CustomScanHandler = (barcode: string) => void;

interface ScannerContextValue {
  openCameraScanner: () => void;
  registerCustomHandler: (handler: CustomScanHandler | null) => void;
  lastScannedProduct: Product | null;
  clearLastScannedProduct: () => void;
  triggerBarcode: (code: string) => Promise<void>;
  onNavigateToProduct: (cb: (productId: number) => void) => void;
  onCreateProductWithBarcode: (cb: (barcode: string) => void) => void;
}

const ScannerContext = createContext<ScannerContextValue | null>(null);

export function ScannerProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const isAndroid = useMemo(() => isAndroidDevice(), []);
  const { pathname } = useLocation();
  const isSettingsPage = pathname === '/settings' || pathname.startsWith('/settings/');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [androidPromptDismissed, setAndroidPromptDismissed] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(ANDROID_PROMPT_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [lastScannedProduct, setLastScannedProduct] = useState<Product | null>(null);

  const customHandlerRef = useRef<CustomScanHandler | null>(null);
  const navCallbackRef = useRef<((productId: number) => void) | null>(null);
  const createCallbackRef = useRef<((barcode: string) => void) | null>(null);

  const dismissAndroidPrompt = useCallback(() => {
    setAndroidPromptDismissed(true);
    try {
      sessionStorage.setItem(ANDROID_PROMPT_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const openCameraScanner = useCallback(() => {
    dismissAndroidPrompt();
    setCameraOpen(true);
  }, [dismissAndroidPrompt]);

  const triggerBarcode = useCallback(async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;

    if (customHandlerRef.current) {
      customHandlerRef.current(code);
      return;
    }

    try {
      const product = await apiRequest<Product>(
        `/api/products/lookup/barcode/${encodeURIComponent(code)}`
      );
      setLastScannedProduct(product);
      toast.success(`کالا یافت شد: ${product.name}`);
      if (navCallbackRef.current) {
        navCallbackRef.current(product.id);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setUnknownBarcode(code);
      } else {
        toast.error(err instanceof Error ? err.message : 'خطا در جستجوی بارکد.');
      }
    }
  }, []);

  useGlobalBarcodeScanner({
    enabled,
    onScan: (code) => {
      void triggerBarcode(code);
    },
  });

  const registerCustomHandler = useCallback((handler: CustomScanHandler | null) => {
    customHandlerRef.current = handler;
  }, []);

  const showAndroidPrompt = enabled && isAndroid && !isSettingsPage && !androidPromptDismissed && !cameraOpen;

  return (
    <ScannerContext.Provider
      value={{
        openCameraScanner,
        registerCustomHandler,
        lastScannedProduct,
        clearLastScannedProduct: () => setLastScannedProduct(null),
        triggerBarcode,
        onNavigateToProduct: (cb) => {
          navCallbackRef.current = cb;
        },
        onCreateProductWithBarcode: (cb) => {
          createCallbackRef.current = cb;
        },
      }}
    >
      {children}

      {showAndroidPrompt && (
        <div
          role="dialog"
          aria-label="اسکن QR با دوربین گوشی"
          className="fixed bottom-20 left-4 right-4 sm:right-auto sm:w-80 lg:bottom-6 lg:left-6 z-40 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 shadow-xl backdrop-blur-xl"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--app-primary-pill)] text-[var(--app-primary-pill-text)]">
              <QrCode className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-sm font-semibold text-[var(--app-text)]">
                اسکن QR با دوربین گوشی
              </div>
              <p className="text-xs leading-5 text-[var(--app-text-muted)]">
                برای جستجوی سریع کالا یا افزودن به فاکتور، دوربین عقب گوشی را باز کنید.
              </p>
            </div>
            <button
              type="button"
              onClick={dismissAndroidPrompt}
              aria-label="بستن"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--app-text-muted)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button variant="glass" size="sm" onClick={dismissAndroidPrompt}>
              فعلاً نه
            </Button>
            <Button
              variant="filled"
              size="sm"
              icon={<QrCode className="h-4 w-4" />}
              onClick={openCameraScanner}
            >
              باز کردن دوربین
            </Button>
          </div>
        </div>
      )}

      <CameraScannerModal
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onDetected={(code) => {
          setCameraOpen(false);
          void triggerBarcode(code);
        }}
      />
      <UnknownBarcodeModal
        barcode={unknownBarcode}
        onClose={() => setUnknownBarcode(null)}
        onCreateNew={(code) => {
          setUnknownBarcode(null);
          if (createCallbackRef.current) {
            createCallbackRef.current(code);
          }
        }}
        onAttached={(product) => {
          setUnknownBarcode(null);
          toast.success(`بارکد به «${product.name}» متصل شد.`);
          if (navCallbackRef.current) navCallbackRef.current(product.id);
        }}
      />
    </ScannerContext.Provider>
  );
}

export function useScanner(): ScannerContextValue {
  const ctx = useContext(ScannerContext);
  if (!ctx) throw new Error('useScanner must be used inside ScannerProvider');
  return ctx;
}
