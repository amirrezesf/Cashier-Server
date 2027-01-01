import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Input, Modal, SearchField, Spinner, Switch } from 'glisse';
import {
  ArrowLeftRight,
  Edit,
  Eye,
  Layers,
  Package,
  Plus,
  QrCode,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { DataTable, type ColumnDef } from '../components/ui/DataTable.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { BarcodeLabelPrintModal } from '../components/ui/BarcodeLabelPrint.tsx';
import { ProductDetailSheet } from './ProductDetailSheet.tsx';
import { ProductFormModal } from './ProductFormModal.tsx';
import { apiRequest, ApiError, buildQueryString } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { storePath } from '../lib/storePaths.ts';
import { useScanner } from '../context/ScannerContext.tsx';
import { formatMoney, formatNumber } from '../../../shared/normalize.ts';
import {
  WAREHOUSE_TYPE_LABELS,
  type Category,
  type PaginatedResult,
  type Product,
  type Warehouse,
  type WarehouseType,
} from '../../../shared/types.ts';

export function WarehousesPage() {
  const { settings, store, canSeeCost, isAdmin, user, hasFeature, setFeatures } = useAuth();
  const { openCameraScanner, registerCustomHandler } = useScanner();
  const multiWarehouseOn = hasFeature('warehouses');
  const labelsOn = hasFeature('barcodeLabels');
  const canManageProducts = Boolean(
    user && ['admin', 'warehouse', 'accountant'].includes(user.role)
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const [enablingMulti, setEnablingMulti] = useState(false);

  // Warehouses state
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loadingWarehouses, setLoadingWarehouses] = useState(true);

  // Stock table state (with per-warehouse breakdown)
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(
    searchParams.get('warehouseId') || ''
  );
  const [categoryId, setCategoryId] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'serial'>(
    searchParams.get('lowStockOnly') === 'true' ? 'low' : 'all'
  );
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('totalStock');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingStock, setLoadingStock] = useState(true);
  const [errorStock, setErrorStock] = useState<string | null>(null);

  // Warehouse create/edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [type, setType] = useState<WarehouseType>('storage');
  const [address, setAddress] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Product detail / quick edit / barcode print state
  const [detailId, setDetailId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [printProduct, setPrintProduct] = useState<Product | null>(null);

  const loadWarehouses = useCallback(async () => {
    setLoadingWarehouses(true);
    try {
      const res = await apiRequest<{ items: Warehouse[] }>('/api/warehouses');
      setWarehouses(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت لیست انبارها ناموفق بود.');
    } finally {
      setLoadingWarehouses(false);
    }
  }, []);

  const loadCategories = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: Category[] }>('/api/categories');
      setCategories(res.items);
    } catch {
      // ignore
    }
  }, []);

  const loadStock = useCallback(async () => {
    setLoadingStock(true);
    setErrorStock(null);
    try {
      const qs = buildQueryString({
        page,
        pageSize: 20,
        search,
        categoryId,
        warehouseId: selectedWarehouseId || undefined,
        includeWarehouseBreakdown: true,
        sortBy,
        sortDir,
        lowStockOnly: stockFilter === 'low' ? true : undefined,
        tracksSerial: stockFilter === 'serial' ? true : undefined,
        status: 'active',
      });
      const res = await apiRequest<PaginatedResult<Product>>(`/api/products${qs}`);
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setErrorStock(err instanceof Error ? err.message : 'خطا در دریافت موجودی انبار.');
    } finally {
      setLoadingStock(false);
    }
  }, [page, search, categoryId, selectedWarehouseId, stockFilter, sortBy, sortDir]);

  useEffect(() => {
    void loadWarehouses();
    void loadCategories();
  }, [loadWarehouses, loadCategories]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadStock();
    }, 150);
    return () => clearTimeout(t);
  }, [loadStock]);

  // While on the warehouse page, scanning a QR/barcode finds the product here directly
  useEffect(() => {
    registerCustomHandler((code) => {
      void (async () => {
        try {
          const product = await apiRequest<Product>(
            `/api/products/lookup/barcode/${encodeURIComponent(code)}`
          );
          setSearch(product.sku);
          setPage(1);
          setDetailId(product.id);
          toast.success(`کالا یافت شد: ${product.name}`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            setSearch(code);
            setPage(1);
            toast.warning('کالایی با این بارکد یا QR یافت نشد.');
          } else {
            toast.error(err instanceof Error ? err.message : 'خطا در جستجوی بارکد.');
          }
        }
      })();
    });
    return () => registerCustomHandler(null);
  }, [registerCustomHandler]);

  const selectWarehouse = (whId: string) => {
    setSelectedWarehouseId(whId);
    setPage(1);
    const next = new URLSearchParams(searchParams);
    if (whId) next.set('warehouseId', whId);
    else next.delete('warehouseId');
    setSearchParams(next, { replace: true });
  };

  const selectedWarehouse = useMemo(
    () => warehouses.find((w) => String(w.id) === selectedWarehouseId) || null,
    [warehouses, selectedWarehouseId]
  );

  const summaryTotals = useMemo(() => {
    let units = 0;
    let valueRial = 0;
    for (const w of warehouses) {
      units += w.totalUnits ?? 0;
      valueRial += w.stockValueRial ?? 0;
    }
    return {
      warehouseCount: warehouses.length,
      totalUnits: Math.round(units * 1000) / 1000,
      totalValueRial: Math.round(valueRial),
    };
  }, [warehouses]);

  const openEditWarehouse = (wh: Warehouse | null) => {
    setEditing(wh);
    if (wh) {
      setName(wh.name);
      setCode(wh.code);
      setType(wh.type);
      setAddress(wh.address);
      setIsActive(wh.isActive);
    } else {
      setName('');
      setCode('');
      setType('storage');
      setAddress('');
      setIsActive(true);
    }
    setModalOpen(true);
  };

  const handleNewWarehouseClick = async () => {
    if (!multiWarehouseOn) {
      setEnablingMulti(true);
      try {
        const res = await apiRequest<{ features: typeof settings.features }>('/api/features', {
          method: 'PUT',
          body: JSON.stringify({ warehouses: true }),
        });
        setFeatures(res.features);
        toast.success('قابلیت چند انبار فعال شد.');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'فعال‌سازی قابلیت چند انبار ناموفق بود.');
        return;
      } finally {
        setEnablingMulti(false);
      }
    }
    openEditWarehouse(null);
  };

  const handleSaveWarehouse = async () => {
    if (!name.trim() || !code.trim()) {
      toast.warning('نام و کد انبار الزامی هستند.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim(),
        type,
        address: address.trim(),
        isActive,
      };
      if (editing) {
        await apiRequest(`/api/warehouses/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast.success('اطلاعات انبار ویرایش شد.');
      } else {
        await apiRequest('/api/warehouses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('انبار جدید ایجاد شد.');
      }
      setModalOpen(false);
      void loadWarehouses();
      void loadStock();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره انبار ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const openEditProduct = async (product: Product) => {
    try {
      const detail = await apiRequest<{ product: Product }>(`/api/products/${product.id}`);
      setEditingProduct(detail.product);
      setDetailId(null);
      setFormOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت اطلاعات کالا ناموفق بود.');
    }
  };

  const handleSort = (key: string) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(key);
      setSortDir('DESC');
    }
    setPage(1);
  };

  const columns: ColumnDef<Product>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'نام کالا',
        sortable: true,
        render: (p) => (
          <div className="flex items-center gap-3 min-w-[200px]">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] text-[var(--app-text-muted)]">
              <Package className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold text-[var(--app-text)]">{p.name}</div>
              <div className="truncate text-[12px] text-[var(--app-text-muted)]">
                <span dir="ltr">{p.sku}</span>
                {p.brand ? ` · ${p.brand}` : ''}
              </div>
            </div>
          </div>
        ),
      },
      {
        key: 'breakdown',
        header: selectedWarehouse ? `موجودی در ${selectedWarehouse.name}` : 'تفکیک انبارها',
        render: (p) => {
          if (selectedWarehouse) {
            const qty = p.warehouseStock ?? 0;
            const isLow = p.minStock > 0 && qty <= p.minStock;
            return (
              <Badge tone={qty <= 0 ? 'danger' : isLow ? 'warning' : 'success'}>
                {formatNumber(qty)} {p.unit}
              </Badge>
            );
          }

          const slices = p.stockByWarehouse || [];
          if (slices.length === 0) {
            return (
              <span className="text-[12.5px] text-[var(--app-text-muted)]">بدون موجودی در انبارها</span>
            );
          }
          return (
            <div className="flex flex-wrap items-center gap-1.5 min-w-[180px]">
              {slices.map((s) => (
                <button
                  key={s.warehouseId}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    selectWarehouse(String(s.warehouseId));
                  }}
                  title={`فیلتر بر اساس ${s.warehouseName}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--app-canvas)] px-2.5 py-1 text-[12px] font-medium text-[var(--app-text)] transition-colors hover:bg-[var(--app-pill-hover)] cursor-pointer"
                >
                  <span className="text-[var(--app-text-muted)]">{s.warehouseName}:</span>
                  <span className="tabular-nums font-semibold">
                    {formatNumber(s.quantity)}
                  </span>
                </button>
              ))}
            </div>
          );
        },
      },
      {
        key: 'totalStock',
        header: selectedWarehouse ? 'موجودی کل همه انبارها' : 'موجودی کل',
        sortable: true,
        align: 'center',
        render: (p) => {
          const isLow = p.minStock > 0 && p.totalStock <= p.minStock;
          return (
            <Badge tone={p.totalStock <= 0 ? 'danger' : isLow ? 'warning' : 'success'}>
              {formatNumber(p.totalStock)} {p.unit}
            </Badge>
          );
        },
      },
      {
        key: 'actions',
        header: 'عملیات',
        align: 'center',
        width: '110px',
        render: (p) => (
          <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => setDetailId(p.id)}
              title="جزئیات کالا و موجودی"
              aria-label="جزئیات کالا و موجودی"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-bg)] hover:text-[var(--app-text)] cursor-pointer"
            >
              <Eye className="h-4 w-4" />
            </button>
            <Link
              to={storePath(store?.slug, '/movements')}
              title="ثبت ورود / خروج یا انتقال"
              aria-label="ثبت ورود / خروج یا انتقال"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-bg)] hover:text-[var(--app-text)]"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Link>
          </div>
        ),
      },
    ],
    [selectedWarehouse, store?.slug]
  );

  return (
    <AppLayout
      title="انبار و موجودی"
      subtitle="مدیریت انبارها و مشاهده موجودی کالاها به تفکیک هر انبار"
      toolbarActions={
        <>
          <Link
            to={storePath(store?.slug, '/movements')}
            className="inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--app-surface)] px-3.5 text-[13px] font-medium text-[var(--app-text)] shadow-[var(--app-card-shadow)] transition-colors hover:bg-[var(--app-pill-hover)]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--app-text-muted)]" />
            <span>ثبت گردش / انتقال</span>
          </Link>
          {isAdmin && (
            <Button
              variant="filled"
              size="sm"
              loading={enablingMulti}
              icon={<Plus className="h-4 w-4" />}
              onClick={() => void handleNewWarehouseClick()}
            >
              انبار جدید
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        {/* Warehouse selector cards strip */}
        {loadingWarehouses ? (
          <div className="flex items-center justify-center py-8 gap-2 text-sm text-[var(--app-text-muted)]">
            <Spinner />
            <span>در حال بارگذاری انبارها...</span>
          </div>
        ) : (
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* All Warehouses Summary Card */}
            <button
              type="button"
              onClick={() => selectWarehouse('')}
              className={`flex flex-col justify-between gap-4 rounded-[16px] bg-[var(--app-surface)] p-5 text-right shadow-[var(--app-card-shadow)] transition-all cursor-pointer ${
                !selectedWarehouseId
                  ? 'ring-2 ring-[var(--app-primary-pill)]'
                  : 'hover:bg-[var(--app-table-hover)]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text)]">
                    <Layers className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[14.5px] font-semibold text-[var(--app-text)]">
                      همه انبارها
                    </div>
                    <div className="text-[12px] text-[var(--app-text-muted)]">
                      {formatNumber(summaryTotals.warehouseCount)} انبار تعریف‌شده
                    </div>
                  </div>
                </div>
                {!selectedWarehouseId && <Badge tone="neutral">انتخاب‌شده</Badge>}
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-[var(--app-divider)] pt-3">
                <div>
                  <div className="text-[12px] text-[var(--app-text-muted)]">جمع موجودی</div>
                  <div className="kpi-value text-[20px] font-bold text-[var(--app-text)]">
                    {formatNumber(summaryTotals.totalUnits)}
                  </div>
                </div>
                {canSeeCost && (
                  <div className="min-w-0">
                    <div className="text-[12px] text-[var(--app-text-muted)]">ارزش کل</div>
                    <div className="kpi-value truncate text-[13.5px] font-bold text-[var(--app-text)] mt-1">
                      {formatMoney(summaryTotals.totalValueRial, settings.displayCurrency)}
                    </div>
                  </div>
                )}
              </div>
            </button>

            {/* Individual Warehouse Cards */}
            {warehouses.map((w) => {
              const isSelected = selectedWarehouseId === String(w.id);
              return (
                <div
                  key={w.id}
                  onClick={() => selectWarehouse(String(w.id))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      selectWarehouse(String(w.id));
                    }
                  }}
                  className={`flex flex-col justify-between gap-4 rounded-[16px] bg-[var(--app-surface)] p-5 shadow-[var(--app-card-shadow)] transition-all cursor-pointer ${
                    isSelected
                      ? 'ring-2 ring-[var(--app-primary-pill)]'
                      : 'hover:bg-[var(--app-table-hover)]'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text)]">
                          <WarehouseIcon className="h-4.5 w-4.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[14.5px] font-semibold text-[var(--app-text)]">
                            {w.name}
                          </div>
                          <div className="text-[12px] text-[var(--app-text-muted)]">
                            <span dir="ltr">{w.code}</span> · {WAREHOUSE_TYPE_LABELS[w.type]}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditWarehouse(w);
                            }}
                            aria-label={`ویرایش ${w.name}`}
                            title="ویرایش انبار"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-text-muted)] transition-colors hover:bg-[var(--app-pill-bg)] hover:text-[var(--app-text)] cursor-pointer"
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {w.address && (
                      <p className="mt-2 truncate text-[12px] text-[var(--app-text-muted)]">
                        {w.address}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 border-t border-[var(--app-divider)] pt-3">
                    <div>
                      <div className="text-[12px] text-[var(--app-text-muted)]">تنوع / تعداد</div>
                      <div className="kpi-value text-[17px] font-bold text-[var(--app-text)]">
                        {formatNumber(w.totalUnits ?? 0)}{' '}
                        <span className="text-[12px] font-normal text-[var(--app-text-muted)]">
                          ({formatNumber(w.totalSkus ?? 0)} قلم)
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end justify-between">
                      <Badge tone={w.isActive ? 'success' : 'neutral'}>
                        {w.isActive ? 'فعال' : 'غیرفعال'}
                      </Badge>
                      {canSeeCost && (
                        <div className="kpi-value truncate text-[12px] font-semibold text-[var(--app-text-muted)] mt-1">
                          {formatMoney(w.stockValueRial ?? 0, settings.displayCurrency)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Add new warehouse card (admin) */}
            {isAdmin && (
              <button
                type="button"
                disabled={enablingMulti}
                onClick={() => void handleNewWarehouseClick()}
                className="flex min-h-[148px] flex-col items-center justify-center gap-2 rounded-[16px] border border-dashed border-[var(--app-divider)] bg-[var(--app-surface)]/70 p-5 text-center text-[var(--app-text-muted)] transition-colors hover:border-[var(--app-primary-pill)] hover:bg-[var(--app-surface)] hover:text-[var(--app-text)] cursor-pointer disabled:opacity-60"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--app-canvas)] text-[var(--app-text)]">
                  <Plus className="h-5 w-5" />
                </span>
                <span className="text-[14px] font-semibold">تعریف انبار جدید</span>
                {!multiWarehouseOn && (
                  <span className="text-[12px] text-[var(--app-text-muted)]">
                    با کلیک، چند انبار فعال می‌شود
                  </span>
                )}
              </button>
            )}
          </section>
        )}

        {/* Filter bar for stock breakdown table */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[17px] font-semibold text-[var(--app-text)]">
              {selectedWarehouse
                ? `موجودی کالاها در ${selectedWarehouse.name}`
                : 'موجودی کالاها به تفکیک انبار'}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {selectedWarehouse && (
                <button
                  type="button"
                  onClick={() => selectWarehouse('')}
                  className="rounded-full bg-[var(--app-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--app-text-muted)] shadow-[var(--app-card-shadow)] hover:bg-[var(--app-pill-hover)] hover:text-[var(--app-text)] cursor-pointer"
                >
                  نمایش همه انبارها
                </button>
              )}
              {canManageProducts && (
                <Button
                  variant="filled"
                  size="sm"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => {
                    setEditingProduct(null);
                    setFormOpen(true);
                  }}
                >
                  افزودن کالا
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-1 min-w-[240px] max-w-md items-center gap-2">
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
                value={selectedWarehouseId}
                onValueChange={(v) => selectWarehouse(v)}
                items={[
                  { value: '', label: 'همه انبارها' },
                  ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
                ]}
              />
            </div>

            <div className="w-44">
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

            <div className="w-40">
              <GlassSelect
                value={stockFilter}
                onValueChange={(v) => {
                  setStockFilter(v as typeof stockFilter);
                  setPage(1);
                }}
                items={[
                  { value: 'all', label: 'همه موجودی‌ها' },
                  { value: 'low', label: 'رو به اتمام' },
                  { value: 'serial', label: 'سریال‌دار' },
                ]}
              />
            </div>
          </div>

          <DataTable
            columns={columns}
            rows={items}
            rowKey={(r) => r.id}
            loading={loadingStock}
            error={errorStock}
            onRetry={loadStock}
            page={page}
            pageSize={20}
            total={total}
            totalPages={totalPages}
            onPageChange={setPage}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={handleSort}
            onRowClick={(r) => setDetailId(r.id)}
            emptyTitle={
              selectedWarehouse
                ? `کالای دارای موجودی در ${selectedWarehouse.name} یافت نشد`
                : 'هیچ کالایی یافت نشد'
            }
            emptyDescription={
              selectedWarehouse
                ? 'می‌توانید از بخش گردش انبار، کالا به این انبار وارد یا از انبار دیگر منتقل کنید.'
                : 'می‌توانید ابتدا از صفحه تعریف کالا، کالا ثبت کرده و سپس موجودی آن را وارد کنید.'
            }
          />
        </section>
      </div>

      {/* Create / Edit Warehouse Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? 'ویرایش انبار' : 'تعریف انبار جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setModalOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={saving} onClick={handleSaveWarehouse}>
              ذخیره
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3.5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">نام انبار *</div>
            <Input value={name} onValueChange={setName} placeholder="مثلاً انبار شعبه دو" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">کد انبار *</div>
              <Input
                value={code}
                onValueChange={setCode}
                dir="ltr"
                className="text-right"
                placeholder="STR-02"
              />
            </div>
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">نوع</div>
              <GlassSelect
                value={type}
                onValueChange={(v) => setType(v as WarehouseType)}
                items={[
                  { value: 'shop', label: 'فروشگاه' },
                  { value: 'storage', label: 'انبار اصلی' },
                  { value: 'showroom', label: 'نمایشگاه' },
                ]}
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">آدرس / توضیح مکان</div>
            <Input value={address} onValueChange={setAddress} />
          </div>
          <label className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] px-3 py-2 text-xs">
            <span>انبار فعال است</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        </div>
      </Modal>

      {/* Product Detail Sheet (also displays warehouse breakdown) */}
      <ProductDetailSheet
        productId={detailId}
        onClose={() => setDetailId(null)}
        onEdit={(p) => void openEditProduct(p)}
        onPrintLabels={(p) => setPrintProduct(p)}
        onChanged={() => {
          void loadWarehouses();
          void loadStock();
        }}
      />

      {canManageProducts && (
        <ProductFormModal
          open={formOpen}
          onOpenChange={setFormOpen}
          product={editingProduct}
          categories={categories}
          onSaved={() => {
            void loadWarehouses();
            void loadStock();
          }}
        />
      )}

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
    </AppLayout>
  );
}
