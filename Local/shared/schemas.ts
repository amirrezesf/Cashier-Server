import { z } from 'zod';
import { normalizeText, parseNumberInput } from './normalize.ts';

const cleanText = (v: unknown) => (typeof v === 'string' ? normalizeText(v) : v);

const numericField = (msg = 'مقدار عددی نامعتبر است') =>
  z.preprocess((v) => {
    if (v === '' || v === null || v === undefined) return 0;
    return parseNumberInput(v as string | number);
  }, z.number({ message: msg }).finite(msg));

const positiveIntMoney = (msg = 'مبلغ نامعتبر است') =>
  z.preprocess((v) => {
    if (v === '' || v === null || v === undefined) return 0;
    const n = parseNumberInput(v as string | number);
    return Number.isFinite(n) ? Math.round(n) : NaN;
  }, z.number({ message: msg }).int(msg).min(0, 'مبلغ نمی‌تواند منفی باشد'));

export const featureFlagsSchema = z.object({
  checks: z.boolean().optional(),
  installments: z.boolean().optional(),
  proforma: z.boolean().optional(),
  consignment: z.boolean().optional(),
  serials: z.boolean().optional(),
  warehouses: z.boolean().optional(),
  stockCounts: z.boolean().optional(),
  barcodeLabels: z.boolean().optional(),
  delivery: z.boolean().optional(),
  smsReminders: z.boolean().optional(),
  accounting: z.boolean().optional(),
});

export const setupAdminSchema = z.object({
  username: z.preprocess(
    cleanText,
    z.string().min(3, 'نام کاربری باید حداقل ۳ کاراکتر باشد').max(50, 'نام کاربری بیش از حد طولانی است')
  ),
  fullName: z.preprocess(
    cleanText,
    z.string().min(2, 'نام و نام خانوادگی را وارد کنید').max(100)
  ),
  password: z.string().min(4, 'رمز عبور باید حداقل ۴ کاراکتر باشد').max(128),
  shopName: z.preprocess(cleanText, z.string().min(2, 'نام فروشگاه را وارد کنید').max(120)).optional(),
  seedSampleData: z.boolean().optional(),
  features: featureFlagsSchema.optional(),
});

export const loginSchema = z.object({
  username: z.preprocess(cleanText, z.string().min(1, 'نام کاربری را وارد کنید')),
  password: z.string().min(1, 'رمز عبور را وارد کنید'),
});

export const userRoleSchema = z.enum(['admin', 'cashier', 'warehouse', 'accountant']);

export const createUserSchema = z.object({
  username: z.preprocess(cleanText, z.string().min(3, 'نام کاربری حداقل ۳ کاراکتر باشد').max(50)),
  fullName: z.preprocess(cleanText, z.string().min(2, 'نام کامل را وارد کنید').max(100)),
  password: z.string().min(4, 'رمز عبور حداقل ۴ کاراکتر باشد').max(128),
  role: userRoleSchema,
  isActive: z.boolean().default(true),
});

export const updateUserSchema = z.object({
  fullName: z.preprocess(cleanText, z.string().min(2).max(100)).optional(),
  password: z.string().min(4, 'رمز عبور حداقل ۴ کاراکتر باشد').max(128).optional().or(z.literal('')),
  role: userRoleSchema.optional(),
  isActive: z.boolean().optional(),
});

export const updateSettingsSchema = z.object({
  shopName: z.preprocess(cleanText, z.string().min(2, 'نام فروشگاه الزامی است').max(120)).optional(),
  displayCurrency: z.enum(['toman', 'rial']).optional(),
  allowNegativeStock: z.boolean().optional(),
  defaultLabelSize: z.enum(['40x25', '50x30', '58x40']).optional(),
  defaultInvoicePaperSize: z.enum(['a4', 'a5', 'thermal80']).optional(),
  phone: z.preprocess(cleanText, z.string().max(40)).optional(),
  address: z.preprocess(cleanText, z.string().max(300)).optional(),
  vatRate: numericField('نرخ مالیات نامعتبر است').refine((n) => n >= 0 && n <= 100, 'نرخ مالیات باید بین ۰ تا ۱۰۰ درصد باشد').optional(),
  shopLogoUrl: z.string().max(300).optional(),
  invoiceHeader: z.preprocess(cleanText, z.string().max(400)).optional(),
  invoiceFooter: z.preprocess(cleanText, z.string().max(500)).optional(),
  economicCode: z.preprocess(cleanText, z.string().max(40)).optional(),
  nationalId: z.preprocess(cleanText, z.string().max(40)).optional(),
  postalCode: z.preprocess(cleanText, z.string().max(30)).optional(),
  warrantyTerms: z.preprocess(cleanText, z.string().max(1000)).optional(),
});

export const categorySchema = z.object({
  name: z.preprocess(cleanText, z.string().min(2, 'نام دسته‌بندی را وارد کنید').max(100)),
  parentId: z.number().int().positive().nullable().optional(),
  sortOrder: numericField().transform((n) => Math.round(n)).default(0),
});

export const warehouseSchema = z.object({
  name: z.preprocess(cleanText, z.string().min(2, 'نام انبار را وارد کنید').max(100)),
  code: z.preprocess(cleanText, z.string().min(1, 'کد انبار را وارد کنید').max(30)),
  type: z.enum(['shop', 'storage', 'showroom']),
  address: z.preprocess(cleanText, z.string().max(250)).default(''),
  isActive: z.boolean().default(true),
});

export const productSpecSchema = z.object({
  key: z.preprocess(cleanText, z.string().min(1, 'نام ویژگی را وارد کنید').max(80)),
  value: z.preprocess(cleanText, z.string().min(1, 'مقدار ویژگی را وارد کنید').max(200)),
});

export const productBarcodeInputSchema = z.object({
  barcode: z.preprocess(cleanText, z.string().min(2, 'بارکد نامعتبر است').max(80)),
  isPrimary: z.boolean().default(false),
  label: z.preprocess(cleanText, z.string().max(80)).default(''),
});

export const productSchema = z.object({
  sku: z.preprocess(cleanText, z.string().min(1, 'کد داخلی کالا (SKU) را وارد کنید').max(60)),
  name: z.preprocess(cleanText, z.string().min(2, 'نام کالا را وارد کنید').max(200)),
  categoryId: z.number().int().positive().nullable().optional(),
  brand: z.preprocess(cleanText, z.string().max(100)).default(''),
  model: z.preprocess(cleanText, z.string().max(100)).default(''),
  color: z.preprocess(cleanText, z.string().max(60)).default(''),
  unit: z.preprocess(cleanText, z.string().min(1, 'واحد اصلی را وارد کنید').max(40)).default('عدد'),
  secondaryUnit: z.preprocess(cleanText, z.string().max(40)).default(''),
  secondaryUnitRatio: numericField('ضریب واحد فرعی نامعتبر است').refine((n) => n >= 0, 'ضریب باید مثبت باشد').default(0),
  retailPriceRial: positiveIntMoney('قیمت مصرف‌کننده نامعتبر است').default(0),
  colleaguePriceRial: positiveIntMoney('قیمت همکار نامعتبر است').default(0),
  installerPriceRial: positiveIntMoney('قیمت نصاب نامعتبر است').default(0),
  minStock: numericField().refine((n) => n >= 0, 'حداقل موجودی نمی‌تواند منفی باشد').default(0),
  maxStock: numericField().refine((n) => n >= 0, 'حداکثر موجودی نمی‌تواند منفی باشد').default(0),
  warrantyMonths: numericField().transform((n) => Math.max(0, Math.round(n))).default(0),
  tracksSerial: z.boolean().default(false),
  isActive: z.boolean().default(true),
  description: z.preprocess(cleanText, z.string().max(1000)).default(''),
  barcodes: z.array(productBarcodeInputSchema).default([]),
  specs: z.array(productSpecSchema).default([]),
});

export const attachBarcodeSchema = z.object({
  barcode: z.preprocess(cleanText, z.string().min(2, 'بارکد نامعتبر است').max(80)),
  label: z.preprocess(cleanText, z.string().max(80)).default(''),
  isPrimary: z.boolean().default(false),
});

export const bulkPriceSchema = z
  .object({
    mode: z.enum(['percent', 'amount']),
    direction: z.enum(['increase', 'decrease']),
    value: numericField('مقدار تغییر نامعتبر است').refine((n) => n > 0, 'مقدار تغییر باید بزرگ‌تر از صفر باشد'),
    rounding: z.enum(['none', 'toman_1000', 'toman_10000']).default('none'),
    targets: z
      .array(z.enum(['retail', 'colleague', 'installer']))
      .min(1, 'حداقل یک سطح قیمت را انتخاب کنید')
      .transform((arr) => Array.from(new Set(arr))),
    categoryId: z.number().int().positive().nullable().optional(),
    brand: z.preprocess(cleanText, z.string().max(100)).optional().default(''),
    productIds: z.array(z.number().int().positive()).max(5000).optional().default([]),
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'percent' && data.value > 1000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'درصد تغییر نمی‌تواند بیش از ۱۰۰۰٪ باشد',
      });
    }
    if (data.mode === 'percent' && data.direction === 'decrease' && data.value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'درصد کاهش نمی‌تواند بیش از ۱۰۰٪ باشد',
      });
    }
    if (data.mode === 'amount' && !Number.isInteger(Math.round(data.value))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'مبلغ تغییر نامعتبر است',
      });
    }
  });

export const bulkPriceUndoSchema = z.object({
  batchId: z.number().int().positive().optional(),
});

export const createMovementSchema = z.object({
  movementType: z.enum([
    'opening',
    'receipt',
    'issue',
    'transfer',
    'adjustment',
    'waste',
    'consignment_out',
    'consignment_in',
  ]),
  productId: z.number().int().positive('کالا را انتخاب کنید'),
  warehouseId: z.number().int().positive('انبار را انتخاب کنید'),
  targetWarehouseId: z.number().int().positive().nullable().optional(),
  quantity: numericField('تعداد نامعتبر است').refine((n) => n !== 0, 'تعداد نمی‌تواند صفر باشد'),
  unitCostRial: positiveIntMoney('قیمت خرید واحد نامعتبر است').nullable().optional(),
  movementDate: z.string().min(8, 'تاریخ معتبر نیست'),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
  serialNumbers: z.array(z.preprocess(cleanText, z.string().min(1))).optional(),
});

export const createSerialSchema = z.object({
  productId: z.number().int().positive('کالا را انتخاب کنید'),
  warehouseId: z.number().int().positive('انبار را انتخاب کنید').nullable().optional(),
  serialNumber: z.preprocess(cleanText, z.string().min(2, 'شماره سریال نامعتبر است').max(100)),
  status: z.enum(['in_stock', 'sold', 'returned', 'at_service']).default('in_stock'),
  warrantyMonths: numericField().transform((n) => Math.max(0, Math.round(n))).optional(),
  note: z.preprocess(cleanText, z.string().max(400)).default(''),
});

export const updateSerialSchema = z.object({
  warehouseId: z.number().int().positive().nullable().optional(),
  status: z.enum(['in_stock', 'sold', 'returned', 'at_service']).optional(),
  note: z.preprocess(cleanText, z.string().max(400)).optional(),
});

export const bulkSerialsSchema = z.object({
  productId: z.number().int().positive('کالا را انتخاب کنید'),
  warehouseId: z.number().int().positive('انبار را انتخاب کنید').nullable().optional(),
  serialNumbers: z
    .array(z.preprocess(cleanText, z.string().min(2, 'شماره سریال نامعتبر است').max(100)))
    .min(1, 'حداقل یک شماره سریال وارد کنید'),
  enableTracking: z.boolean().optional(),
});

export const createStockCountSchema = z.object({
  warehouseId: z.number().int().positive('انبار را انتخاب کنید'),
  countDate: z.string().min(8, 'تاریخ معتبر نیست'),
  note: z.preprocess(cleanText, z.string().max(400)).default(''),
  includeAllProducts: z.boolean().default(true),
});

export const stockCountEntrySchema = z.object({
  productId: z.number().int().positive().optional(),
  barcode: z.preprocess(cleanText, z.string().min(1)).optional(),
  mode: z.enum(['increment', 'set']).default('increment'),
  quantity: numericField('مقدار نامعتبر است').refine((n) => n >= 0, 'مقدار نمی‌تواند منفی باشد').default(1),
});

// ============================================================
// PHASE 2 SCHEMAS
// ============================================================

const signedIntMoney = (msg = 'مبلغ نامعتبر است') =>
  z.preprocess((v) => {
    if (v === '' || v === null || v === undefined) return 0;
    const n = parseNumberInput(v as string | number);
    return Number.isFinite(n) ? Math.round(n) : NaN;
  }, z.number({ message: msg }).int(msg));

export const partySchema = z.object({
  code: z.preprocess(cleanText, z.string().max(40)).optional(),
  type: z.enum(['customer', 'supplier', 'installer', 'both']),
  fullName: z.preprocess(cleanText, z.string().min(2, 'نام طرف حساب را وارد کنید').max(150)),
  companyName: z.preprocess(cleanText, z.string().max(150)).default(''),
  phone: z.preprocess(cleanText, z.string().max(40)).default(''),
  mobile: z.preprocess(cleanText, z.string().max(40)).default(''),
  nationalId: z.preprocess(cleanText, z.string().max(40)).default(''),
  economicCode: z.preprocess(cleanText, z.string().max(40)).default(''),
  address: z.preprocess(cleanText, z.string().max(400)).default(''),
  priceLevel: z.enum(['retail', 'colleague', 'installer']).default('retail'),
  creditLimitRial: positiveIntMoney('سقف اعتبار نامعتبر است').default(0),
  openingBalanceRial: signedIntMoney('مانده اول دوره نامعتبر است').default(0),
  isActive: z.boolean().default(true),
  note: z.preprocess(cleanText, z.string().max(600)).default(''),
});

export const invoiceItemInputSchema = z.object({
  productId: z.number().int().positive('کالا را انتخاب کنید'),
  quantity: numericField('تعداد نامعتبر است').refine((n) => n > 0, 'تعداد باید بزرگ‌تر از صفر باشد'),
  unitPriceRial: positiveIntMoney('فی واحد نامعتبر است'),
  discountType: z.enum(['amount', 'percent']).default('amount'),
  discountValue: numericField('تخفیف ردیف نامعتبر است').refine((n) => n >= 0, 'تخفیف نمی‌تواند منفی باشد').default(0),
  serialNumbers: z.array(z.preprocess(cleanText, z.string().min(1))).default([]),
  warrantyMonths: numericField().transform((n) => Math.max(0, Math.round(n))).optional(),
});

export const invoiceSettlementInputSchema = z.object({
  method: z.enum(['cash', 'card', 'transfer', 'check', 'installment', 'on_account']),
  amountRial: positiveIntMoney('مبلغ تسویه نامعتبر است').refine((n) => n > 0, 'مبلغ تسویه باید بزرگ‌تر از صفر باشد'),
  cashBankId: z.number().int().positive().nullable().optional(),
  referenceNo: z.preprocess(cleanText, z.string().max(100)).default(''),
  checkNumber: z.preprocess(cleanText, z.string().max(60)).default(''),
  sayadId: z.preprocess(cleanText, z.string().max(40)).default(''),
  bankName: z.preprocess(cleanText, z.string().max(100)).default(''),
  dueDate: z.string().nullable().optional(),
  installmentCount: numericField().transform((n) => Math.max(0, Math.round(n))).default(0),
  note: z.preprocess(cleanText, z.string().max(300)).default(''),
});

export const invoiceDeliveryInputSchema = z.object({
  technicianId: z.number().int().positive().nullable().optional(),
  technicianName: z.preprocess(cleanText, z.string().max(120)).default(''),
  address: z.preprocess(cleanText, z.string().max(400)).default(''),
  phone: z.preprocess(cleanText, z.string().max(40)).default(''),
  scheduledDate: z.string().nullable().optional(),
  needsInstallation: z.boolean().default(false),
  note: z.preprocess(cleanText, z.string().max(400)).default(''),
});

export const invoiceDraftSchema = z.object({
  type: z.enum(['sale', 'purchase', 'proforma', 'sale_return', 'purchase_return', 'consignment']),
  partyId: z.number().int().positive().nullable().optional(),
  warehouseId: z.number().int().positive('انبار را انتخاب کنید'),
  installerId: z.number().int().positive().nullable().optional(),
  installerCommissionRial: positiveIntMoney('پورسانت نصاب نامعتبر است').default(0),
  priceLevel: z.enum(['retail', 'colleague', 'installer']).default('retail'),
  invoiceDate: z.string().min(8, 'تاریخ فاکتور معتبر نیست'),
  dueDate: z.string().nullable().optional(),
  totalDiscountType: z.enum(['amount', 'percent']).default('amount'),
  totalDiscountValue: numericField('تخفیف کل نامعتبر است').refine((n) => n >= 0, 'تخفیف نمی‌تواند منفی باشد').default(0),
  taxRate: numericField('نرخ مالیات نامعتبر است').refine((n) => n >= 0 && n <= 100, 'نرخ مالیات باید بین ۰ تا ۱۰۰ باشد').default(0),
  deliveryFeeRial: positiveIntMoney('هزینه ارسال نامعتبر است').default(0),
  installationFeeRial: positiveIntMoney('هزینه نصب نامعتبر است').default(0),
  freightCostRial: positiveIntMoney('کرایه حمل نامعتبر است').default(0),
  otherCostRial: positiveIntMoney('سایر هزینه‌ها نامعتبر است').default(0),
  referenceInvoiceId: z.number().int().positive().nullable().optional(),
  note: z.preprocess(cleanText, z.string().max(1000)).default(''),
  items: z.array(invoiceItemInputSchema).min(1, 'حداقل یک کالا به فاکتور اضافه کنید'),
  settlements: z.array(invoiceSettlementInputSchema).default([]),
  delivery: invoiceDeliveryInputSchema.nullable().optional(),
  finalizeNow: z.boolean().optional(),
});

export const finalizeInvoiceSchema = z.object({
  settlements: z.array(invoiceSettlementInputSchema).optional(),
  delivery: invoiceDeliveryInputSchema.nullable().optional(),
  overrideCreditLimit: z.boolean().optional(),
});

export const reverseInvoiceSchema = z.object({
  reason: z.preprocess(cleanText, z.string().max(400)).default(''),
  reverseDate: z.string().min(8).optional(),
});

export const updateDeliverySchema = z.object({
  technicianId: z.number().int().positive().nullable().optional(),
  technicianName: z.preprocess(cleanText, z.string().max(120)).optional(),
  address: z.preprocess(cleanText, z.string().max(400)).optional(),
  phone: z.preprocess(cleanText, z.string().max(40)).optional(),
  scheduledDate: z.string().nullable().optional(),
  completedDate: z.string().nullable().optional(),
  status: z.enum(['pending', 'scheduled', 'in_transit', 'delivered', 'installed', 'cancelled']).optional(),
  needsInstallation: z.boolean().optional(),
  note: z.preprocess(cleanText, z.string().max(400)).optional(),
});

export const heldCartSchema = z.object({
  label: z.preprocess(cleanText, z.string().min(1, 'عنوان سبد معلق الزامی است').max(100)),
  payloadJson: z.string().min(2),
});

// ============================================================
// PHASE 3 SCHEMAS
// ============================================================

export const cashBankSchema = z.object({
  name: z.preprocess(cleanText, z.string().min(2, 'نام حساب یا صندوق را وارد کنید').max(120)),
  type: z.enum(['cash', 'bank', 'pos']),
  bankName: z.preprocess(cleanText, z.string().max(100)).default(''),
  accountNumber: z.preprocess(cleanText, z.string().max(60)).default(''),
  cardNumber: z.preprocess(cleanText, z.string().max(40)).default(''),
  iban: z.preprocess(cleanText, z.string().max(40)).default(''),
  openingBalanceRial: signedIntMoney('موجودی اول دوره نامعتبر است').default(0),
  isActive: z.boolean().default(true),
  note: z.preprocess(cleanText, z.string().max(400)).default(''),
});

export const expenseCategorySchema = z.object({
  name: z.preprocess(cleanText, z.string().min(2, 'نام سرفصل هزینه را وارد کنید').max(100)),
  note: z.preprocess(cleanText, z.string().max(300)).default(''),
  isActive: z.boolean().default(true),
});

export const treasuryPaymentSchema = z.object({
  direction: z.enum(['in', 'out']),
  method: z.enum(['cash', 'card', 'transfer', 'expense']).default('cash'),
  cashBankId: z.number().int().positive('صندوق یا حساب را انتخاب کنید'),
  partyId: z.number().int().positive().nullable().optional(),
  expenseCategoryId: z.number().int().positive().nullable().optional(),
  amountRial: positiveIntMoney('مبلغ نامعتبر است').refine((n) => n > 0, 'مبلغ باید بزرگ‌تر از صفر باشد'),
  paymentDate: z.string().min(8, 'تاریخ معتبر نیست'),
  referenceNo: z.preprocess(cleanText, z.string().max(100)).default(''),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const accountTransferSchema = z.object({
  fromCashBankId: z.number().int().positive('حساب مبدأ را انتخاب کنید'),
  toCashBankId: z.number().int().positive('حساب مقصد را انتخاب کنید'),
  amountRial: positiveIntMoney('مبلغ نامعتبر است').refine((n) => n > 0, 'مبلغ باید بزرگ‌تر از صفر باشد'),
  paymentDate: z.string().min(8, 'تاریخ معتبر نیست'),
  referenceNo: z.preprocess(cleanText, z.string().max(100)).default(''),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const dailyCashClosingSchema = z.object({
  cashBankId: z.number().int().positive('صندوق یا حساب را انتخاب کنید'),
  closingDate: z.string().min(8, 'تاریخ معتبر نیست'),
  countedRial: positiveIntMoney('مبلغ شمارش‌شده نامعتبر است'),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const createCheckSchema = z.object({
  direction: z.enum(['receivable', 'payable']),
  sayadId: z.preprocess(cleanText, z.string().max(40)).default(''),
  checkNumber: z.preprocess(cleanText, z.string().min(1, 'شماره چک الزامی است').max(60)),
  bankName: z.preprocess(cleanText, z.string().min(1, 'نام بانک الزامی است').max(100)),
  branch: z.preprocess(cleanText, z.string().max(100)).default(''),
  ownerName: z.preprocess(cleanText, z.string().max(150)).default(''),
  partyId: z.number().int().positive().nullable().optional(),
  invoiceId: z.number().int().positive().nullable().optional(),
  amountRial: positiveIntMoney('مبلغ چک نامعتبر است').refine((n) => n > 0, 'مبلغ چک باید بزرگ‌تر از صفر باشد'),
  issueDate: z.string().min(8, 'تاریخ صدور معتبر نیست'),
  dueDate: z.string().min(8, 'تاریخ سررسید معتبر نیست'),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const checkTransitionSchema = z.object({
  toStatus: z.enum([
    'received',
    'deposited',
    'cashed',
    'bounced',
    'endorsed',
    'returned',
    'issued',
    'cleared',
    'cancelled',
  ]),
  cashBankId: z.number().int().positive().nullable().optional(),
  endorsedToPartyId: z.number().int().positive().nullable().optional(),
  eventDate: z.string().min(8, 'تاریخ معتبر نیست').optional(),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const createInstallmentPlanSchema = z.object({
  partyId: z.number().int().positive('مشتری را انتخاب کنید'),
  invoiceId: z.number().int().positive().nullable().optional(),
  principalRial: positiveIntMoney('مبلغ کل نامعتبر است').refine((n) => n > 0, 'مبلغ کل باید بزرگ‌تر از صفر باشد'),
  downPaymentRial: positiveIntMoney('پیش‌پرداخت نامعتبر است').default(0),
  downPaymentCashBankId: z.number().int().positive().nullable().optional(),
  installmentCount: numericField('تعداد اقساط نامعتبر است')
    .transform((n) => Math.round(n))
    .refine((n) => n >= 1 && n <= 120, 'تعداد اقساط باید بین ۱ تا ۱۲۰ باشد'),
  intervalDays: numericField('فاصله اقساط نامعتبر است')
    .transform((n) => Math.round(n))
    .refine((n) => n >= 1 && n <= 365, 'فاصله اقساط باید بین ۱ تا ۳۶۵ روز باشد')
    .default(30),
  surchargeType: z.enum(['none', 'percent', 'monthly_percent', 'amount']).default('none'),
  surchargeValue: numericField('مقدار کارمزد نامعتبر است').refine((n) => n >= 0, 'کارمزد نمی‌تواند منفی باشد').default(0),
  startDate: z.string().min(8, 'تاریخ اولین قسط معتبر نیست'),
  note: z.preprocess(cleanText, z.string().max(500)).default(''),
});

export const payInstallmentSchema = z.object({
  installmentId: z.number().int().positive().nullable().optional(),
  cashBankId: z.number().int().positive('حساب دریافت وجه را انتخاب کنید'),
  method: z.enum(['cash', 'card', 'transfer']).default('cash'),
  amountRial: positiveIntMoney('مبلغ پرداختی نامعتبر است').refine((n) => n > 0, 'مبلغ باید بزرگ‌تر از صفر باشد'),
  paymentDate: z.string().min(8, 'تاریخ معتبر نیست'),
  referenceNo: z.preprocess(cleanText, z.string().max(100)).default(''),
  note: z.preprocess(cleanText, z.string().max(400)).default(''),
});

export const updateSmsTemplateSchema = z.object({
  title: z.preprocess(cleanText, z.string().min(2).max(120)).optional(),
  body: z.preprocess(cleanText, z.string().min(5, 'متن قالب پیامک خیلی کوتاه است').max(1000)).optional(),
  isActive: z.boolean().optional(),
});

export const sendSmsReminderSchema = z.object({
  templateKey: z.string().min(1),
  entityType: z.enum(['check', 'installment', 'party', 'manual']),
  entityId: z.number().int().positive().nullable().optional(),
  recipientPhone: z.preprocess(cleanText, z.string().min(6, 'شماره موبایل نامعتبر است').max(25)),
  customMessage: z.preprocess(cleanText, z.string().max(1000)).optional(),
});

// ============================================================
// PHASE 4: DOUBLE-ENTRY ACCOUNTING & FISCAL YEARS
// ============================================================

export const accountSchema = z.object({
  code: z.preprocess(cleanText, z.string().min(1, 'کد حساب الزامی است').max(30)),
  name: z.preprocess(cleanText, z.string().min(2, 'نام حساب الزامی است').max(150)),
  type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  level: z.enum(['group', 'general', 'subsidiary', 'detail']),
  parentId: z.number().int().positive().nullable().optional(),
  description: z.preprocess(cleanText, z.string().max(400)).default(''),
  isActive: z.boolean().default(true),
});

export const manualVoucherLineSchema = z.object({
  accountId: z.number().int().positive('حساب را انتخاب کنید'),
  partyId: z.number().int().positive().nullable().optional(),
  debitRial: positiveIntMoney('مبلغ بدهکار نامعتبر است').default(0),
  creditRial: positiveIntMoney('مبلغ بستانکار نامعتبر است').default(0),
  description: z.preprocess(cleanText, z.string().max(300)).default(''),
});

export const createManualVoucherSchema = z.object({
  entryDate: z.string().min(8, 'تاریخ سند معتبر نیست'),
  description: z.preprocess(cleanText, z.string().min(2, 'شرح سند الزامی است').max(500)),
  lines: z.array(manualVoucherLineSchema).min(2, 'سند حسابداری باید حداقل ۲ ردیف داشته باشد'),
});

export const createFiscalYearSchema = z.object({
  name: z.preprocess(cleanText, z.string().min(2, 'نام سال مالی الزامی است').max(80)),
  startDate: z.string().min(8, 'تاریخ شروع معتبر نیست'),
  endDate: z.string().min(8, 'تاریخ پایان معتبر نیست'),
});

export const closeFiscalYearSchema = z.object({
  nextYearName: z.preprocess(cleanText, z.string().min(2, 'نام سال مالی جدید الزامی است').max(80)),
  closingDate: z.string().min(8).optional(),
  nextStartDate: z.string().min(8).optional(),
  nextEndDate: z.string().min(8).optional(),
});
