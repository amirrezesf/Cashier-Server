import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, Input, Modal, Spinner } from 'glisse';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Edit, Folder, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card } from '../components/ui/Card.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { parseNumberInput, toPersianDigits } from '../../../shared/normalize.ts';
import type { Category } from '../../../shared/types.ts';

interface TreeNode extends Category {
  depth: number;
}

function flattenTree(categories: Category[]): TreeNode[] {
  const byParent = new Map<number | null, Category[]>();
  for (const c of categories) {
    const key = c.parentId ?? null;
    const list = byParent.get(key) || [];
    list.push(c);
    byParent.set(key, list);
  }
  const out: TreeNode[] = [];
  const visit = (parentId: number | null, depth: number) => {
    const kids = (byParent.get(parentId) || []).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'fa'));
    for (const k of kids) {
      out.push({ ...k, depth });
      visit(k.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

export function CategoriesPage() {
  const { user, isAdmin } = useAuth();
  const canEdit = Boolean(user && ['admin', 'warehouse', 'accountant'].includes(user.role));

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: Category[] }>('/api/categories');
      setCategories(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دریافت دسته‌بندی‌ها ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = (defaultParent?: number) => {
    setEditing(null);
    setName('');
    setParentId(defaultParent ? String(defaultParent) : '');
    setSortOrder('0');
    setModalOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setParentId(cat.parentId ? String(cat.parentId) : '');
    setSortOrder(String(cat.sortOrder));
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast.warning('نام دسته‌بندی را وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        parentId: parentId ? Number(parentId) : null,
        sortOrder: Math.round(parseNumberInput(sortOrder) || 0),
      };
      if (editing) {
        await apiRequest(`/api/categories/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast.success('دسته‌بندی ویرایش شد.');
      } else {
        await apiRequest('/api/categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('دسته‌بندی جدید ایجاد شد.');
      }
      setModalOpen(false);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره دسته‌بندی ناموفق بود.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/categories/${deleteTarget.id}`, { method: 'DELETE' });
      toast.success('دسته‌بندی حذف شد.');
      setDeleteTarget(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف دسته‌بندی ناموفق بود.');
    }
  };

  const tree = flattenTree(categories);

  return (
    <AppLayout
      title="دسته‌بندی کالاها"
      subtitle="ساختار درختی گروه‌های کالایی فروشگاه"
      toolbarActions={
        canEdit ? (
          <Button variant="filled" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => openCreate()}>
            دسته‌بندی جدید
          </Button>
        ) : undefined
      }
    >
      <Card padding="none">
        {loading ? (
          <div className="flex items-center justify-center py-12 gap-2 text-sm text-[var(--lg-muted)]">
            <Spinner />
            <span>در حال بارگذاری...</span>
          </div>
        ) : tree.length === 0 ? (
          <div className="py-12 text-center text-sm text-[var(--lg-muted)]">
            هنوز هیچ دسته‌بندی ثبت نشده است.
          </div>
        ) : (
          <div className="divide-y divide-[var(--lg-separator)]">
            {tree.map((node) => (
              <div
                key={node.id}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--app-table-hover)] transition-colors"
                style={{ paddingRight: `${16 + node.depth * 26}px` }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Folder className="h-4 w-4 shrink-0 text-[var(--lg-muted)]" />
                  <span className={`truncate text-sm ${node.depth === 0 ? 'font-bold' : 'font-medium'}`}>
                    {node.name}
                  </span>
                  <span className="text-xs text-[var(--lg-muted)] tabular-nums shrink-0">
                    ({toPersianDigits(node.productCount ?? 0)} کالا)
                  </span>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="glass"
                      size="sm"
                      onClick={() => openCreate(node.id)}
                      aria-label="افزودن زیرمجموعه"
                      icon={<Plus className="h-3.5 w-3.5" />}
                    />
                    <Button
                      variant="glass"
                      size="sm"
                      onClick={() => openEdit(node)}
                      aria-label="ویرایش"
                      icon={<Edit className="h-3.5 w-3.5" />}
                    />
                    {isAdmin && (
                      <Button
                        variant="glass"
                        destructive
                        size="sm"
                        onClick={() => setDeleteTarget(node)}
                        aria-label="حذف"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                      />
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? 'ویرایش دسته‌بندی' : 'دسته‌بندی جدید'}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setModalOpen(false)}>
              انصراف
            </Button>
            <Button variant="filled" loading={saving} onClick={handleSave}>
              ذخیره
            </Button>
          </div>
        }
      >
        <div className="w-full max-w-md space-y-3.5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">نام دسته‌بندی *</div>
            <Input value={name} onValueChange={setName} placeholder="مثلاً هود مخفی" />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">دسته‌بندی والد</div>
            <GlassSelect
              value={parentId}
              onValueChange={setParentId}
              items={[
                { value: '', label: 'بدون والد (دسته اصلی)' },
                ...categories
                  .filter((c) => c.id !== editing?.id)
                  .map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-[var(--lg-muted)]">ترتیب نمایش</div>
            <Input value={sortOrder} onValueChange={setSortOrder} dir="ltr" className="text-right tabular-nums" />
          </div>
        </div>
      </Modal>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o) setDeleteTarget(null);
        }}
        title="حذف دسته‌بندی"
        description={`آیا از حذف دسته‌بندی «${deleteTarget?.name || ''}» مطمئن هستید؟`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setDeleteTarget(null)}>
              انصراف
            </Button>
            <Button variant="filled" destructive onClick={handleDelete}>
              حذف
            </Button>
          </div>
        }
      />
    </AppLayout>
  );
}
