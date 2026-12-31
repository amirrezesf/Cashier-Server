import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { withTransaction } from '../db/index.ts';
import { productsRepo } from '../repositories/products.repo.ts';
import { categoriesRepo } from '../repositories/categories.repo.ts';
import { warehousesRepo } from '../repositories/warehouses.repo.ts';
import { inventoryRepo } from '../repositories/inventory.repo.ts';
import { logAudit } from './audit.service.ts';
import { normalizeText, parseNumberInput } from '../../shared/normalize.ts';
import { todayIsoDate } from '../../shared/jalali.ts';
import { AppError } from '../utils/errors.ts';
import type { AuthUser } from '../../shared/types.ts';

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
  totalRows: number;
}

export interface ColumnMapping {
  sku: string;
  name: string;
  category?: string;
  brand?: string;
  model?: string;
  color?: string;
  unit?: string;
  barcode?: string;
  retailPrice?: string;
  colleaguePrice?: string;
  installerPrice?: string;
  costPrice?: string;
  openingStock?: string;
  minStock?: string;
  warrantyMonths?: string;
}

export interface ImportPreviewRow {
  rowNumber: number;
  sku: string;
  name: string;
  barcode: string;
  retailPriceRial: number;
  costRial: number;
  openingStock: number;
  errors: string[];
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('text' in val && val.text !== undefined) return String(val.text);
    if ('result' in val && val.result !== undefined) return String(val.result);
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text).join('');
    }
    return '';
  }
  return String(val);
}

export async function parseUploadBuffer(buffer: Buffer, originalName: string): Promise<ParsedSpreadsheet> {
  const wb = new ExcelJS.Workbook();
  const ext = originalName.toLowerCase();

  if (ext.endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    await wb.csv.read(Readable.from([text]));
  } else if (ext.endsWith('.xlsx')) {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } else {
    throw new AppError('فقط فایل‌های Excel (.xlsx) یا CSV (.csv) پشتیبانی می‌شوند.', 400);
  }

  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 1) {
    throw new AppError('فایل بارگذاری‌شده خالی است.', 400);
  }

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber - 1] = normalizeText(cellToString(cell.value));
  });
  const cleanHeaders = headers.filter(Boolean);
  if (cleanHeaders.length === 0) {
    throw new AppError('ردیف عنوان ستون‌ها در فایل یافت نشد.', 400);
  }

  const rows: Record<string, string>[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const v = normalizeText(cellToString(row.getCell(idx + 1).value));
      obj[h] = v;
      if (v) hasValue = true;
    });
    if (hasValue) rows.push(obj);
  }

  return { headers: cleanHeaders, rows, totalRows: rows.length };
}

export function previewImport(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  priceUnit: 'toman' | 'rial'
): { validCount: number; errorCount: number; preview: ImportPreviewRow[] } {
  const seenSkus = new Set<string>();
  const preview: ImportPreviewRow[] = [];
  let validCount = 0;
  let errorCount = 0;

  rows.forEach((row, index) => {
    const errors: string[] = [];
    const sku = normalizeText(row[mapping.sku] || '');
    const name = normalizeText(row[mapping.name] || '');
    const barcode = mapping.barcode ? normalizeText(row[mapping.barcode] || '') : '';

    if (!sku) errors.push('کد کالا (SKU) خالی است.');
    if (!name) errors.push('نام کالا خالی است.');
    if (sku && seenSkus.has(sku.toLowerCase())) errors.push('کد کالا در فایل تکراری است.');
    if (sku) seenSkus.add(sku.toLowerCase());

    const mult = priceUnit === 'toman' ? 10 : 1;
    const rawRetail = mapping.retailPrice ? row[mapping.retailPrice] : '0';
    const retailNum = rawRetail ? parseNumberInput(rawRetail) : 0;
    if (Number.isNaN(retailNum) || retailNum < 0) errors.push('قیمت فروش نامعتبر است.');

    const rawCost = mapping.costPrice ? row[mapping.costPrice] : '0';
    const costNum = rawCost ? parseNumberInput(rawCost) : 0;
    if (Number.isNaN(costNum) || costNum < 0) errors.push('قیمت خرید نامعتبر است.');

    const rawStock = mapping.openingStock ? row[mapping.openingStock] : '0';
    const stockNum = rawStock ? parseNumberInput(rawStock) : 0;
    if (Number.isNaN(stockNum) || stockNum < 0) errors.push('موجودی اولیه نامعتبر است.');

    if (errors.length === 0) validCount++;
    else errorCount++;

    preview.push({
      rowNumber: index + 2,
      sku,
      name,
      barcode,
      retailPriceRial: Number.isFinite(retailNum) ? Math.round(retailNum * mult) : 0,
      costRial: Number.isFinite(costNum) ? Math.round(costNum * mult) : 0,
      openingStock: Number.isFinite(stockNum) ? stockNum : 0,
      errors,
    });
  });

  return { validCount, errorCount, preview };
}

export function commitImport(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  warehouseId: number | null,
  priceUnit: 'toman' | 'rial',
  actor: AuthUser,
  ipAddress: string,
  includeCost: boolean
): { created: number; updated: number; stockEntries: number; errors: Array<{ row: number; message: string }> } {
  const mult = priceUnit === 'toman' ? 10 : 1;

  return withTransaction((db) => {
    if (warehouseId !== null && !warehousesRepo.findById(warehouseId, false, db)) {
      throw new AppError('انبار انتخاب‌شده برای موجودی اول دوره یافت نشد.', 404);
    }

    const categories = categoriesRepo.list(db);
    const catByName = new Map(categories.map((c) => [normalizeText(c.name).toLowerCase(), c.id]));

    let created = 0;
    let updated = 0;
    let stockEntries = 0;
    const errors: Array<{ row: number; message: string }> = [];
    const today = todayIsoDate();

    rows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const sku = normalizeText(row[mapping.sku] || '');
      const name = normalizeText(row[mapping.name] || '');
      if (!sku || !name) {
        errors.push({ row: rowNum, message: 'کد کالا یا نام کالا خالی است.' });
        return;
      }

      try {
        let categoryId: number | null = null;
        if (mapping.category) {
          const catName = normalizeText(row[mapping.category] || '');
          if (catName) {
            const key = catName.toLowerCase();
            if (catByName.has(key)) {
              categoryId = catByName.get(key)!;
            } else {
              const newCat = categoriesRepo.create({ name: catName, parentId: null, sortOrder: 0 }, db);
              catByName.set(key, newCat.id);
              categoryId = newCat.id;
            }
          }
        }

        const retailRial = mapping.retailPrice
          ? Math.max(0, Math.round((parseNumberInput(row[mapping.retailPrice]) || 0) * mult))
          : 0;
        const colleagueRial = mapping.colleaguePrice
          ? Math.max(0, Math.round((parseNumberInput(row[mapping.colleaguePrice]) || 0) * mult))
          : retailRial;
        const installerRial = mapping.installerPrice
          ? Math.max(0, Math.round((parseNumberInput(row[mapping.installerPrice]) || 0) * mult))
          : retailRial;
        const costRial =
          includeCost && mapping.costPrice
            ? Math.max(0, Math.round((parseNumberInput(row[mapping.costPrice]) || 0) * mult))
            : 0;
        const minStock = mapping.minStock ? Math.max(0, parseNumberInput(row[mapping.minStock]) || 0) : 0;
        const warrantyMonths = mapping.warrantyMonths
          ? Math.max(0, Math.round(parseNumberInput(row[mapping.warrantyMonths]) || 0))
          : 0;
        const barcode = mapping.barcode ? normalizeText(row[mapping.barcode] || '') : '';
        const brand = mapping.brand ? normalizeText(row[mapping.brand] || '') : '';
        const model = mapping.model ? normalizeText(row[mapping.model] || '') : '';
        const color = mapping.color ? normalizeText(row[mapping.color] || '') : '';
        const unit = (mapping.unit ? normalizeText(row[mapping.unit] || '') : '') || 'عدد';

        const existing = productsRepo.findBySku(sku, true, db);
        let productId: number;

        if (existing) {
          productsRepo.update(
            existing.id,
            {
              sku,
              name,
              categoryId: categoryId ?? existing.categoryId,
              brand: brand || existing.brand,
              model: model || existing.model,
              color: color || existing.color,
              unit: unit || existing.unit,
              secondaryUnit: existing.secondaryUnit,
              secondaryUnitRatio: existing.secondaryUnitRatio,
              retailPriceRial: retailRial || existing.retailPriceRial,
              colleaguePriceRial: colleagueRial || existing.colleaguePriceRial,
              installerPriceRial: installerRial || existing.installerPriceRial,
              minStock: minStock || existing.minStock,
              maxStock: existing.maxStock,
              warrantyMonths: warrantyMonths || existing.warrantyMonths,
              tracksSerial: existing.tracksSerial,
              isActive: existing.isActive,
              description: existing.description,
              barcodes: existing.barcodes?.map((b) => ({
                barcode: b.barcode,
                isPrimary: b.isPrimary,
                label: b.label,
              })) || (barcode ? [{ barcode, isPrimary: true, label: 'بارکد اصلی' }] : []),
              specs: existing.specs || [],
            },
            db
          );
          productId = existing.id;
          updated++;
        } else {
          const p = productsRepo.create(
            {
              sku,
              name,
              categoryId,
              brand,
              model,
              color,
              unit,
              secondaryUnit: '',
              secondaryUnitRatio: 0,
              retailPriceRial: retailRial,
              colleaguePriceRial: colleagueRial,
              installerPriceRial: installerRial,
              minStock,
              maxStock: 0,
              warrantyMonths,
              tracksSerial: false,
              isActive: true,
              description: '',
              barcodes: barcode ? [{ barcode, isPrimary: true, label: 'بارکد اصلی' }] : [],
              specs: [],
            },
            db
          );
          productId = p.id;
          created++;
        }

        if (costRial > 0 && includeCost) {
          productsRepo.updateCosts(productId, costRial, costRial, db);
        }

        if (warehouseId !== null && mapping.openingStock) {
          const openQty = parseNumberInput(row[mapping.openingStock]);
          if (Number.isFinite(openQty) && openQty > 0) {
            inventoryRepo.insertMovement(
              {
                productId,
                warehouseId,
                movementType: 'opening',
                quantity: openQty,
                unitCostRial: costRial > 0 ? costRial : null,
                referenceType: 'excel_import',
                note: 'ورود اطلاعات از فایل اکسل',
                movementDate: today,
                createdBy: actor.id,
              },
              db
            );
            stockEntries++;
          }
        }
      } catch (err) {
        errors.push({
          row: rowNum,
          message: err instanceof Error ? err.message : 'خطا در ثبت ردیف',
        });
      }
    });

    logAudit(
      {
        actor,
        action: 'import',
        entityType: 'product',
        entityId: 'excel',
        after: { created, updated, stockEntries, errorCount: errors.length },
        ipAddress,
      },
      db
    );

    return { created, updated, stockEntries, errors };
  });
}

export async function exportProductsToExcel(
  displayCurrency: 'toman' | 'rial',
  includeCost: boolean
): Promise<Buffer> {
  const products = productsRepo.findAllForExport(includeCost);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('کالاها', { views: [{ rightToLeft: true }] });
  const div = displayCurrency === 'toman' ? 10 : 1;
  const unitLabel = displayCurrency === 'toman' ? 'تومان' : 'ریال';

  const columns: Partial<ExcelJS.Column>[] = [
    { header: 'کد کالا (SKU)', key: 'sku', width: 16 },
    { header: 'نام کالا', key: 'name', width: 36 },
    { header: 'دسته‌بندی', key: 'categoryName', width: 20 },
    { header: 'برند', key: 'brand', width: 16 },
    { header: 'مدل', key: 'model', width: 14 },
    { header: 'رنگ', key: 'color', width: 14 },
    { header: 'بارکد اصلی', key: 'primaryBarcode', width: 18 },
    { header: 'واحد', key: 'unit', width: 10 },
    { header: 'موجودی کل', key: 'totalStock', width: 12 },
    { header: `قیمت مصرف‌کننده (${unitLabel})`, key: 'retail', width: 22 },
    { header: `قیمت همکار (${unitLabel})`, key: 'colleague', width: 20 },
    { header: `قیمت نصاب (${unitLabel})`, key: 'installer', width: 20 },
  ];
  if (includeCost) {
    columns.push(
      { header: `آخرین قیمت خرید (${unitLabel})`, key: 'lastCost', width: 22 },
      { header: `میانگین موزون (${unitLabel})`, key: 'avgCost', width: 22 }
    );
  }
  columns.push(
    { header: 'حداقل موجودی', key: 'minStock', width: 14 },
    { header: 'گارانتی (ماه)', key: 'warrantyMonths', width: 14 },
    { header: 'وضعیت', key: 'status', width: 12 }
  );

  ws.columns = columns;
  ws.getRow(1).font = { bold: true };

  for (const p of products) {
    const rowData: Record<string, string | number> = {
      sku: p.sku,
      name: p.name,
      categoryName: p.categoryName || '',
      brand: p.brand,
      model: p.model,
      color: p.color,
      primaryBarcode: p.primaryBarcode || '',
      unit: p.unit,
      totalStock: p.totalStock,
      retail: Math.round(p.retailPriceRial / div),
      colleague: Math.round(p.colleaguePriceRial / div),
      installer: Math.round(p.installerPriceRial / div),
      minStock: p.minStock,
      warrantyMonths: p.warrantyMonths,
      status: p.isActive ? 'فعال' : 'غیرفعال',
    };
    if (includeCost) {
      rowData.lastCost = Math.round((p.lastCostRial ?? 0) / div);
      rowData.avgCost = Math.round((p.avgCostRial ?? 0) / div);
    }
    ws.addRow(rowData);
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
