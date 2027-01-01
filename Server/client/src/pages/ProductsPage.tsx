import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, Menu, SearchField } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Barcode, Download, Edit, Eye, Package, Percent, Plus, Power, Printer, QrCode, Warehouse } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { BarcodeLabelPrintModal } from '../components/ui/BarcodeLabelPrint.tsx';
import { ProductFormModal } from './ProductFormModal.tsx';
import { ProductDetailSheet } from './ProductDetailSheet.tsx';
import { BulkPriceModal } from './BulkPriceModal.tsx';
import { apiRequest, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { storePath } from '../lib/storePaths.ts';
import { useScanner } from '../context/ScannerContext.tsx';
import { useKeyboardShortcuts } from '../lib/shortcuts.ts';
import { formatMoney, toPersianDigits } from '../../../shared/normalize.ts';
import type { Category, PaginatedResult, Product } from '../../../shared/types.ts';

export function ProductsPage() {
  const { settings, store, canSeeCost, user, hasFeature } = useAuth();
  const { openCameraScanner } = useScanner();
  const labelsOn = hasFeature('barcodeLabels');
  const [searchParams, setSearchParams] = useSearchParams();
  const canManage = Boolean(user && ['admin', 'warehouse', 'accountant'].includes(user.role));
  const isAdmin = user?.role === 'admin';

  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'no_barcode' | 'serial' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prefillBarcode, setPrefillBarcode] = useState<string | undefined>(undefined);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [printProduct, setPrintProduct] = useState<Product | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: Category[] }>('/api/categories');
      setCategories(res.items);
    } catch {
      // ignore
    }
  }, []);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({
        page,
        pageSize: 20,
        search,
        categoryId,
        sortBy,
        sortDir,
        withoutBarcode: filterMode === 'no_barcode' ? true : undefined,
        tracksSerial: filterMode === 'serial' ? true : undefined,
        status: filterMode === 'inactive' ? 'inactive' : filterMode === 'active' ? 'active' : 'all',
      });
      const res = await apiRequest<PaginatedResult<Product>>(`/api/products${qs}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست کالاها.');
    } finally {
      setLoading(false);
    }
  }, [page, search, categoryId, filterMode, sortBy, sortDir]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadProducts();
    }, 150);
    return () => clearTimeout(t);
  }, [loadProducts]);

  // Handle deep-link query params from global scanner or dashboard
  useEffect(() => {
    const openId = searchParams.get('open');
    const isNew = searchParams.get('new');
    const barcodeParam = searchParams.get('barcode');
    const focusParam = searchParams.get('focus');
    if (openId) {
      setDetailId(Number(openId));
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, { replace: true });
    } else if (isNew === '1' && canManage) {
      setEditingProduct(null);
      setPrefillBarcode(barcodeParam || undefined);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      next.delete('barcode');
      setSearchParams(next, { replace: true });
    } else if (focusParam === 'search') {
      const el = document.querySelector<HTMLInputElement>('#product-search-wrap input');
      el?.focus();
      const next = new URLSearchParams(searchParams);
      next.delete('focus');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canManage]);

  useKeyboardShortcuts([
    {
      key: 'KeyN',
      alt: true,
      handler: () => {
        if (!canManage) return;
        setEditingProduct(null);
        setPrefillBarcode(undefined);
        setFormOpen(true);
      },
    },
  ]);

  const openEditModal = async (product: Product) => {
    try {
      const detail = await apiRequest<{ product: Product }>(`/api/products/${product.id}`);
      setEditingProduct(detail.product);
      setPrefillBarcode(undefined);
      setDetailId(null);
      setFormOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات کالا ناموفق بود.');
    }
  };

  const toggleActive = async (product: Product) => {
    try {
      await apiRequest(`/api/products/${product.id}/active`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !product.isActive }),
      });
      toast.success(product.isActive ? 'کالا غیرفعال شد.' : 'کالا فعال شد.');
      void loadProducts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر وضعیت کالا ناموفق بود.');
    }
  };

  const generateBarcodeQuick = async (product: Product) => {
    try {
      await apiRequest(`/api/products/${product.id}/generate-barcode`, { method: 'POST' });
      toast.success('بارکد CODE128 تولید شد.');
      void loadProducts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تولید بارکد انجام نشد.');
    }
  };

  const handleSort = (key: string) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(key);
      setSortDir('ASC');
    }
    setPage(1);
  };

  const visibleIds = items.map((p) => p.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) {
        return Array.from(new Set([...prev, ...visibleIds]));
      }
      const visibleSet = new Set(visibleIds);
      return prev.filter((id) => !visibleSet.has(id));
    });
  };

  const toggleSelectOne = (id: number, checked: boolean) => {
    setSelectedIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id)));
  };

  // Focused strictly on product definition: name, category/SKU, sale price, status, actions.
  // Warehouse stock & per-warehouse breakdown live on the dedicated "انبار و موجودی" page (/warehouses).
  const columns: ColumnDef<Product>[] = [
    ...(isAdmin
      ? [
          {
            key: 'select',
            header: (
              <div onClick={(e) => e.stopPropagation()} className="flex justify-center">
                <Checkbox
                  aria-label="انتخاب همه کالاهای صفحه"
                  checked={allVisibleSelected}
                  onCheckedChange={toggleSelectAllVisible}
                />
              </div>
            ),
            align: 'center' as const,
            width: '48px',
            render: (p: Product) => (
              <div onClick={(e) => e.stopPropagation()} className="flex justify-center">
                <Checkbox
                  aria-label={`انتخاب ${p.name}`}
                  checked={selectedIds.includes(p.id)}
                  onCheckedChange={(checked) => toggleSelectOne(p.id, checked)}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'name',
      header: 'نام کالا',
      sortable: true,
      render: (p) => (
        <div className="flex items-center gap-3 min-w-[220px]">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] text-[var(--app-text-muted)]">
            <Package className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-semibold text-[var(--lg-foreground)]">{p.name}</div>
            <div className="truncate text-[12px] text-[var(--lg-muted)]">
              <span dir="ltr">{p.sku}</span>
              {p.brand ? ` · ${p.brand}` : ''}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'categoryName',
      header: 'دسته‌بندی / بارکد',
      render: (p) => (
        <div className="min-w-[130px] text-[13px]">
          <div className="font-medium text-[var(--app-text)]">
            {p.categoryName || 'بدون دسته‌بندی'}
          </div>
          <div className="text-[12px] text-[var(--app-text-muted)]" dir="ltr">
            {p.primaryBarcode || 'بدون بارکد'}
          </div>
        </div>
      ),
    },
    {
      key: 'retailPriceRial',
      header: 'قیمت فروش',
      sortable: true,
      align: 'left',
      render: (p) => (
        <span className="tabular-nums font-medium">
          {formatMoney(p.retailPriceRial, settings.displayCurrency)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'وضعیت',
      align: 'center',
      render: (p) => (
        <Badge tone={p.isActive ? 'success' : 'neutral'}>
          {p.isActive ? 'فعال' : 'غیرفعال'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'عملیات',
      align: 'center',
      width: '64px',
      render: (p) => (
        <div onClick={(e) => e.stopPropagation()} className="flex justify-center">
          <Menu
            aria-label="عملیات کالا"
            align="end"
            items={[
              {
                label: 'مشاهده جزئیات',
                icon: <Eye className="h-4 w-4" />,
                onSelect: () => setDetailId(p.id),
              },
              ...(canManage
                ? [
                    {
                      label: 'ویرایش کالا',
                      icon: <Edit className="h-4 w-4" />,
                      onSelect: () => void openEditModal(p),
                    },
                    {
                      label: 'تولید بارکد CODE128',
                      icon: <Barcode className="h-4 w-4" />,
                      onSelect: () => void generateBarcodeQuick(p),
                    },
                  ]
                : []),
              ...(labelsOn
                ? [
                    {
                      label: 'چاپ برچسب بارکد',
                      icon: <Printer className="h-4 w-4" />,
                      onSelect: () => setPrintProduct(p),
                    },
                  ]
                : []),
              ...(canManage
                ? [
                    'separator' as const,
                    {
                      label: p.isActive ? 'غیرفعال کردن' : 'فعال کردن',
                      icon: <Power className="h-4 w-4" />,
                      destructive: p.isActive,
                      onSelect: () => void toggleActive(p),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      ),
    },
  ];

  void canSeeCost;

  return (
    <AppLayout
      title="تعریف کالا"
      subtitle="ثبت و مدیریت مشخصات کالا، دسته‌بندی، بارکد و قیمت فروش"
      toolbarActions={
        <>
          <Link
            to={storePath(store?.slug, '/warehouses')}
            className="inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-surface)] px-3.5 text-[13px] font-medium text-[var(--app-text)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)]"
          >
            <Warehouse className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
            <span>انبار و موجودی</span>
          </Link>
          {isAdmin && (
            <Button
              variant="glass"
              size="sm"
              icon={<Percent className="h-3.5 w-3.5" />}
              onClick={() => setBulkPriceOpen(true)}
              className="whitespace-nowrap shrink-0"
            >
              تغییر گروهی قیمت
              {selectedIds.length > 0 ? ` (${toPersianDigits(selectedIds.length)})` : ''}
            </Button>
          )}
          <Menu
            aria-label="سایر عملیات"
            align="end"
            items={[
              {
                label: 'خروجی اکسل کالاها',
                icon: <Download className="h-4 w-4" />,
                onSelect: () => {
                  window.location.assign('/api/excel/export/products');
                },
              },
            ]}
          />
          {canManage && (
            <Button
              variant="filled"
              size="sm"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => {
                setEditingProduct(null);
                setPrefillBarcode(undefined);
                setFormOpen(true);
              }}
              className="whitespace-nowrap shrink-0"
            >
              کالای جدید
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div id="product-search-wrap" className="flex flex-1 min-w-[240px] max-w-md items-center gap-2">
            <div className="flex-1 min-w-0">
              <SearchField
                value={search}
                onValueChange={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                placeholder="جستجوی نام، برند، کد کالا یا بارکد..."
              />
            </div>
            <Button
              variant="glass"
              size="sm"
              icon={<QrCode className="h-4 w-4" />}
              onClick={openCameraScanner}
              aria-label="اسکن QR و بارکد کالا"
              title="اسکن QR و بارکد کالا"
              className="shrink-0 whitespace-nowrap"
            >
              اسکن QR
            </Button>
          </div>
          <div className="w-48">
            <GlassSelect
              value={categoryId}
              onValueChange={(v) => {
                setCategoryId(v);
                setPage(1);
              }}
              items={[
                { value: '', label: 'همه دسته‌بندی‌ها' },
                ...categories.map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
          </div>
          <div className="w-44">
            <GlassSelect
              value={filterMode}
              onValueChange={(v) => {
                setFilterMode(v as typeof filterMode);
                setPage(1);
              }}
              items={[
                { value: 'all', label: 'همه وضعیت‌ها' },
                { value: 'active', label: 'فقط فعال' },
                { value: 'no_barcode', label: 'بدون بارکد' },
                { value: 'serial', label: 'دارای شماره سریال' },
                { value: 'inactive', label: 'غیرفعال' },
              ]}
            />
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={loadProducts}
          page={page}
          pageSize={20}
          total={total}
          totalPages={totalPages}
          onPageChange={setPage}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSort}
          onRowClick={(r) => setDetailId(r.id)}
          emptyTitle="هیچ کالایی یافت نشد"
          emptyDescription="می‌توانید کالای جدید تعریف کنید یا لیست کالاها را از فایل اکسل وارد نمایید."
          emptyAction={
            canManage ? (
              <Button
                variant="filled"
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => {
                  setEditingProduct(null);
                  setFormOpen(true);
                }}
              >
                تعریف اولین کالا
              </Button>
            ) : undefined
          }
        />
      </div>

      <ProductFormModal
        open={formOpen}
        onOpenChange={setFormOpen}
        product={editingProduct}
        prefillBarcode={prefillBarcode}
        categories={categories}
        onSaved={() => void loadProducts()}
      />

      <ProductDetailSheet
        productId={detailId}
        onClose={() => setDetailId(null)}
        onEdit={(p) => void openEditModal(p)}
        onPrintLabels={(p) => setPrintProduct(p)}
        onChanged={() => void loadProducts()}
      />

      {labelsOn && (
        <BarcodeLabelPrintModal
          open={Boolean(printProduct)}
          onOpenChange={(o) => {
            if (!o) setPrintProduct(null);
          }}
          product={printProduct}
          displayCurrency={settings.displayCurrency}
          defaultLabelSize={settings.defaultLabelSize}
          shopName={settings.shopName}
        />
      )}

      {isAdmin && (
        <BulkPriceModal
          open={bulkPriceOpen}
          onOpenChange={setBulkPriceOpen}
          categories={categories}
          selectedProductIds={selectedIds}
          onApplied={(clearSelection) => {
            if (clearSelection) setSelectedIds([]);
            void loadProducts();
          }}
        />
      )}
    </AppLayout>
  );
}
