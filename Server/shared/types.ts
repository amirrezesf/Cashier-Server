export type UserRole = 'admin' | 'cashier' | 'warehouse' | 'accountant';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدیر سیستم',
  cashier: 'صندوق‌دار / فروشنده',
  warehouse: 'انباردار',
  accountant: 'حسابدار',
};

export function canSeeCostPrice(role: UserRole): boolean {
  return role === 'admin' || role === 'accountant';
}

export type WarehouseType = 'shop' | 'storage' | 'showroom';

export const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, string> = {
  shop: 'فروشگاه',
  storage: 'انبار اصلی',
  showroom: 'نمایشگاه',
};

export type MovementType =
  | 'opening'
  | 'receipt'
  | 'issue'
  | 'transfer_out'
  | 'transfer_in'
  | 'adjustment'
  | 'waste'
  | 'consignment_out'
  | 'consignment_in';

export const MOVEMENT_TYPE_LABELS: Record<MovementType, string> = {
  opening: 'موجودی اول دوره',
  receipt: 'رسید خرید / ورود',
  issue: 'حواله خروج / فروش',
  transfer_out: 'انتقال (خروج)',
  transfer_in: 'انتقال (ورود)',
  adjustment: 'تعدیل انبارگردانی',
  waste: 'ضایعات / آسیب‌دیدگی',
  consignment_out: 'امانی (خروج)',
  consignment_in: 'امانی (بازگشت)',
};

export type SerialStatus = 'in_stock' | 'sold' | 'returned' | 'at_service';

export const SERIAL_STATUS_LABELS: Record<SerialStatus, string> = {
  in_stock: 'موجود در انبار',
  sold: 'فروخته‌شده',
  returned: 'مرجوعی',
  at_service: 'در تعمیرگاه / خدمات',
};

export type StockCountStatus = 'draft' | 'approved' | 'cancelled';

export const STOCK_COUNT_STATUS_LABELS: Record<StockCountStatus, string> = {
  draft: 'در حال شمارش',
  approved: 'تأیید و ثبت‌شده',
  cancelled: 'لغوشده',
};

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface ShopSettings {
  shopName: string;
  displayCurrency: 'toman' | 'rial';
  allowNegativeStock: boolean;
  defaultLabelSize: '40x25' | '50x30' | '58x40';
  phone: string;
  address: string;
  vatRate: number;
  shopLogoUrl: string;
  invoiceHeader: string;
  invoiceFooter: string;
  economicCode: string;
  nationalId: string;
  postalCode: string;
  warrantyTerms: string;
  features: import('./features.ts').FeatureFlags;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Category {
  id: number;
  name: string;
  parentId: number | null;
  sortOrder: number;
  createdAt: string;
  productCount?: number;
}

export interface Warehouse {
  id: number;
  name: string;
  code: string;
  type: WarehouseType;
  address: string;
  isActive: boolean;
  createdAt: string;
  totalSkus?: number;
  totalUnits?: number;
  stockValueRial?: number;
}

export interface ProductBarcode {
  id: number;
  productId: number;
  barcode: string;
  isPrimary: boolean;
  label: string;
}

export interface ProductSpec {
  id?: number;
  key: string;
  value: string;
}

export interface ProductImage {
  id: number;
  productId: number;
  url: string;
  isPrimary: boolean;
  sortOrder: number;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  categoryId: number | null;
  categoryName?: string | null;
  brand: string;
  model: string;
  color: string;
  unit: string;
  secondaryUnit: string;
  secondaryUnitRatio: number;
  retailPriceRial: number;
  colleaguePriceRial: number;
  installerPriceRial: number;
  lastCostRial?: number;
  avgCostRial?: number;
  minStock: number;
  maxStock: number;
  warrantyMonths: number;
  tracksSerial: boolean;
  isActive: boolean;
  description: string;
  totalStock: number;
  warehouseStock?: number;
  stockByWarehouse?: WarehouseStockSummary[];
  primaryBarcode?: string | null;
  primaryImageUrl?: string | null;
  barcodes?: ProductBarcode[];
  specs?: ProductSpec[];
  images?: ProductImage[];
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseStockSummary {
  warehouseId: number;
  warehouseName: string;
  warehouseCode: string;
  warehouseType: WarehouseType;
  quantity: number;
}

export interface StockMovement {
  id: number;
  productId: number;
  productName: string;
  productSku: string;
  warehouseId: number;
  warehouseName: string;
  movementType: MovementType;
  quantity: number;
  unitCostRial?: number | null;
  referenceType: string | null;
  referenceId: number | null;
  batchId: string | null;
  note: string;
  movementDate: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface ProductSerial {
  id: number;
  productId: number;
  productName: string;
  productSku: string;
  warehouseId: number | null;
  warehouseName: string | null;
  serialNumber: string;
  status: SerialStatus;
  warrantyMonths: number;
  warrantyExpiresAt: string | null;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockCountSession {
  id: number;
  code: string;
  warehouseId: number;
  warehouseName: string;
  status: StockCountStatus;
  countDate: string;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
  approvedBy: number | null;
  approvedByName: string | null;
  approvedAt: string | null;
  itemCount?: number;
  discrepancyCount?: number;
  createdAt: string;
}

export interface StockCountItem {
  id: number;
  sessionId: number;
  productId: number;
  productName: string;
  productSku: string;
  unit: string;
  expectedQty: number;
  countedQty: number;
  differenceQty: number;
  lastScannedAt: string | null;
}

export interface AuditLogEntry {
  id: number;
  userId: number | null;
  username: string | null;
  fullName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  kind: 'manual' | 'daily' | 'pre-restore';
}

export interface DashboardSeriesPoint {
  date: string;
  salesRial: number;
  profitRial?: number;
  costRial?: number;
  invoiceCount: number;
}

export interface DashboardSummary {
  totalProducts: number;
  activeProducts: number;
  totalWarehouses: number;
  lowStockCount: number;
  totalSerialsInStock: number;
  totalUnitsInStock: number;
  inventoryValueRial?: number;
  openStockCounts: number;
  todaySalesRial: number;
  todayInvoiceCount: number;
  monthSalesRial: number;
  monthProfitRial?: number;
  totalCashBalanceRial: number;
  totalBankBalanceRial: number;
  totalCashAndBankRial: number;
  dueOverdueCount: number;
  dueSoonCount: number;
  dueTotalBadgeCount: number;
  salesSeries: DashboardSeriesPoint[];
  lowStockProducts: Array<{
    id: number;
    sku: string;
    name: string;
    brand: string;
    totalStock: number;
    minStock: number;
    unit: string;
  }>;
  recentMovements: StockMovement[];
}

// ============================================================
// PHASE 2: PARTIES, INVOICES, SETTLEMENTS, DELIVERIES, POS
// ============================================================

export type PartyType = 'customer' | 'supplier' | 'installer' | 'both';

export const PARTY_TYPE_LABELS: Record<PartyType, string> = {
  customer: 'مشتری',
  supplier: 'تأمین‌کننده',
  installer: 'نصاب / واسطه',
  both: 'مشتری و تأمین‌کننده',
};

export type PriceLevel = 'retail' | 'colleague' | 'installer';

export const PRICE_LEVEL_LABELS: Record<PriceLevel, string> = {
  retail: 'مصرف‌کننده',
  colleague: 'همکار',
  installer: 'نصاب',
};

export type InvoiceType =
  | 'sale'
  | 'purchase'
  | 'proforma'
  | 'sale_return'
  | 'purchase_return'
  | 'consignment';

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  sale: 'فاکتور فروش',
  purchase: 'فاکتور خرید',
  proforma: 'پیش‌فاکتور',
  sale_return: 'برگشت از فروش',
  purchase_return: 'برگشت از خرید',
  consignment: 'حواله امانی',
};

export type InvoiceStatus = 'draft' | 'finalized' | 'reversed' | 'cancelled';

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'پیش‌نویس',
  finalized: 'نهایی‌شده',
  reversed: 'برگشت‌خورده (معکوس)',
  cancelled: 'لغوشده',
};

export type DiscountType = 'amount' | 'percent';

export type SettlementMethod = 'cash' | 'card' | 'transfer' | 'check' | 'installment' | 'on_account';

export const SETTLEMENT_METHOD_LABELS: Record<SettlementMethod, string> = {
  cash: 'نقدی',
  card: 'کارتخوان',
  transfer: 'کارت‌به‌کارت / انتقال',
  check: 'چک',
  installment: 'اقساطی',
  on_account: 'نسیه / دفتری',
};

export type DeliveryStatus =
  | 'pending'
  | 'scheduled'
  | 'in_transit'
  | 'delivered'
  | 'installed'
  | 'cancelled';

export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: 'در انتظار هماهنگی',
  scheduled: 'زمان‌بندی‌شده',
  in_transit: 'در حال ارسال',
  delivered: 'تحویل‌شده',
  installed: 'نصب‌شده',
  cancelled: 'لغوشده',
};

export interface CashBank {
  id: number;
  name: string;
  type: 'cash' | 'bank' | 'pos';
  accountNumber: string;
  cardNumber: string;
  iban: string;
  isActive: boolean;
}

export interface Party {
  id: number;
  code: string;
  type: PartyType;
  fullName: string;
  companyName: string;
  phone: string;
  mobile: string;
  nationalId: string;
  economicCode: string;
  address: string;
  priceLevel: PriceLevel;
  creditLimitRial: number;
  openingBalanceRial: number;
  currentBalanceRial: number;
  isActive: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PartyHistory {
  party: Party;
  invoices: Invoice[];
  payments: Array<{
    id: number;
    invoiceId: number | null;
    direction: 'in' | 'out';
    method: string;
    amountRial: number;
    paymentDate: string;
    referenceNo: string;
    note: string;
  }>;
  deliveries: Delivery[];
}

export interface InvoiceItem {
  id: number;
  invoiceId: number;
  productId: number;
  productName: string;
  productSku: string;
  unit: string;
  tracksSerial: boolean;
  quantity: number;
  unitPriceRial: number;
  unitCostRial?: number;
  discountType: DiscountType;
  discountValue: number;
  discountRial: number;
  allocatedExtraCostRial?: number;
  landedUnitCostRial?: number;
  taxRial: number;
  lineTotalRial: number;
  serialNumbers: string[];
  warrantyMonths: number;
  sortOrder: number;
}

export interface InvoiceSettlement {
  id?: number;
  invoiceId?: number;
  method: SettlementMethod;
  amountRial: number;
  cashBankId: number | null;
  cashBankName?: string | null;
  referenceNo: string;
  checkNumber: string;
  sayadId: string;
  bankName: string;
  dueDate: string | null;
  installmentCount: number;
  note: string;
}

export interface Delivery {
  id: number;
  invoiceId: number;
  invoiceNumber: string;
  partyId: number | null;
  partyName: string | null;
  technicianId: number | null;
  technicianName: string;
  address: string;
  phone: string;
  scheduledDate: string | null;
  completedDate: string | null;
  status: DeliveryStatus;
  needsInstallation: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  type: InvoiceType;
  status: InvoiceStatus;
  partyId: number | null;
  partyName: string | null;
  partyCompany?: string | null;
  partyPhone?: string | null;
  partyMobile?: string | null;
  partyAddress?: string | null;
  partyNationalId?: string | null;
  partyEconomicCode?: string | null;
  warehouseId: number;
  warehouseName: string;
  installerId: number | null;
  installerName: string | null;
  installerCommissionRial: number;
  priceLevel: PriceLevel;
  invoiceDate: string;
  dueDate: string | null;
  subtotalRial: number;
  lineDiscountRial: number;
  totalDiscountType: DiscountType;
  totalDiscountValue: number;
  totalDiscountRial: number;
  discountRial: number;
  taxRate: number;
  taxRial: number;
  deliveryFeeRial: number;
  installationFeeRial: number;
  freightCostRial?: number;
  otherCostRial?: number;
  totalRial: number;
  paidRial: number;
  onAccountRial: number;
  referenceInvoiceId: number | null;
  referenceInvoiceNumber?: string | null;
  reversedByInvoiceId: number | null;
  isReversal: boolean;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
  finalizedBy: number | null;
  finalizedByName: string | null;
  finalizedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items?: InvoiceItem[];
  settlements?: InvoiceSettlement[];
  delivery?: Delivery | null;
}

export interface HeldCart {
  id: number;
  label: string;
  payloadJson: string;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// PHASE 3: TREASURY, CHECKS, INSTALLMENTS, REMINDERS & SMS
// ============================================================

export type CashBankType = 'cash' | 'bank' | 'pos';

export const CASH_BANK_TYPE_LABELS: Record<CashBankType, string> = {
  cash: 'صندوق نقدی',
  bank: 'حساب بانکی',
  pos: 'دستگاه کارتخوان',
};

export interface CashBankAccount extends CashBank {
  bankName: string;
  openingBalanceRial: number;
  currentBalanceRial: number;
  note: string;
  createdAt: string;
}

export type PaymentDirection = 'in' | 'out' | 'transfer';

export type PaymentMethod =
  | 'cash'
  | 'card'
  | 'transfer'
  | 'check'
  | 'installment'
  | 'expense'
  | 'account_transfer';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدی',
  card: 'کارتخوان',
  transfer: 'کارت‌به‌کارت / حواله',
  check: 'چک',
  installment: 'قسط',
  expense: 'هزینه فروشگاه',
  account_transfer: 'انتقال بین حساب‌ها',
};

export interface ExpenseCategory {
  id: number;
  name: string;
  note: string;
  isActive: boolean;
  createdAt: string;
}

export interface TreasuryTransaction {
  id: number;
  partyId: number | null;
  partyName: string | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  cashBankId: number | null;
  cashBankName: string | null;
  targetCashBankId: number | null;
  targetCashBankName: string | null;
  expenseCategoryId: number | null;
  expenseCategoryName: string | null;
  checkId: number | null;
  installmentPlanId: number | null;
  installmentId: number | null;
  direction: PaymentDirection;
  method: PaymentMethod;
  amountRial: number;
  paymentDate: string;
  referenceNo: string;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface DailyCashClosing {
  id: number;
  cashBankId: number;
  cashBankName: string;
  closingDate: string;
  openingRial: number;
  totalInRial: number;
  totalOutRial: number;
  expectedRial: number;
  countedRial: number;
  differenceRial: number;
  note: string;
  closedBy: number | null;
  closedByName: string | null;
  createdAt: string;
}

export interface DailyClosingPreview {
  cashBankId: number;
  closingDate: string;
  openingRial: number;
  totalInRial: number;
  totalOutRial: number;
  expectedRial: number;
  alreadyClosed: DailyCashClosing | null;
}

export type CheckDirection = 'receivable' | 'payable';

export type CheckStatus =
  | 'received'
  | 'deposited'
  | 'cashed'
  | 'bounced'
  | 'endorsed'
  | 'returned'
  | 'issued'
  | 'cleared'
  | 'cancelled';

export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = {
  received: 'دریافت‌شده',
  deposited: 'واگذار به بانک',
  cashed: 'وصول‌شده',
  bounced: 'برگشت‌خورده',
  endorsed: 'خرج‌شده به تأمین‌کننده',
  returned: 'عودت‌داده‌شده',
  issued: 'صادرشده',
  cleared: 'پاس‌شده',
  cancelled: 'ابطال‌شده',
};

export interface CheckEvent {
  id: number;
  checkId: number;
  fromStatus: CheckStatus | null;
  toStatus: CheckStatus;
  cashBankId: number | null;
  cashBankName: string | null;
  endorsedToPartyId: number | null;
  endorsedToPartyName: string | null;
  eventDate: string;
  note: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface CheckRecord {
  id: number;
  direction: CheckDirection;
  sayadId: string;
  checkNumber: string;
  bankName: string;
  branch: string;
  ownerName: string;
  partyId: number | null;
  partyName: string | null;
  partyMobile?: string | null;
  endorsedToPartyId: number | null;
  endorsedToPartyName: string | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  cashBankId: number | null;
  cashBankName: string | null;
  depositedCashBankId: number | null;
  depositedCashBankName: string | null;
  amountRial: number;
  issueDate: string;
  dueDate: string;
  status: CheckStatus;
  note: string;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
  events?: CheckEvent[];
}

export type SurchargeType = 'none' | 'percent' | 'monthly_percent' | 'amount';

export const SURCHARGE_TYPE_LABELS: Record<SurchargeType, string> = {
  none: 'بدون کارمزد',
  percent: 'درصد ثابت کل',
  monthly_percent: 'درصد ماهانه',
  amount: 'مبلغ ثابت',
};

export type InstallmentPlanStatus = 'active' | 'settled' | 'defaulted' | 'cancelled';

export const INSTALLMENT_PLAN_STATUS_LABELS: Record<InstallmentPlanStatus, string> = {
  active: 'فعال',
  settled: 'تسویه‌شده',
  defaulted: 'معوق',
  cancelled: 'لغوشده',
};

export type InstallmentStatus = 'pending' | 'partial' | 'paid' | 'overdue';

export const INSTALLMENT_STATUS_LABELS: Record<InstallmentStatus, string> = {
  pending: 'در انتظار پرداخت',
  partial: 'پرداخت جزئی',
  paid: 'پرداخت‌شده',
  overdue: 'سررسید گذشته',
};

export interface InstallmentItem {
  id: number;
  planId: number;
  planNumber?: string | null;
  partyId?: number;
  partyName?: string | null;
  partyMobile?: string | null;
  sequenceNo: number;
  dueDate: string;
  principalPartRial: number;
  surchargePartRial: number;
  amountRial: number;
  paidRial: number;
  paidAt: string | null;
  status: InstallmentStatus;
  note: string;
}

export interface InstallmentPlan {
  id: number;
  planNumber: string;
  invoiceId: number | null;
  invoiceNumber: string | null;
  partyId: number;
  partyName: string;
  partyMobile: string;
  partyAddress?: string;
  partyNationalId?: string;
  principalRial: number;
  downPaymentRial: number;
  installmentCount: number;
  intervalDays: number;
  surchargeType: SurchargeType;
  surchargeValue: number;
  surchargeRial: number;
  financedTotalRial: number;
  paidTotalRial: number;
  remainingTotalRial: number;
  overdueCount: number;
  startDate: string;
  status: InstallmentPlanStatus;
  note: string;
  createdAt: string;
  installments?: InstallmentItem[];
}

export interface DueReminderSummary {
  today: string;
  daysWindow: number;
  overdueChecks: CheckRecord[];
  dueSoonChecks: CheckRecord[];
  overdueInstallments: InstallmentItem[];
  dueSoonInstallments: InstallmentItem[];
  overdueCount: number;
  dueSoonCount: number;
  totalBadgeCount: number;
}

export interface SmsTemplate {
  id: number;
  key: string;
  title: string;
  body: string;
  isActive: boolean;
  updatedAt: string;
}

export interface SmsLog {
  id: number;
  templateKey: string;
  recipientPhone: string;
  partyId: number | null;
  partyName: string | null;
  entityType: string;
  entityId: number | null;
  messageBody: string;
  provider: string;
  status: 'logged' | 'sent' | 'failed';
  errorMessage: string;
  sentBy: number | null;
  sentByName: string | null;
  createdAt: string;
}

// ============================================================
// PHASE 4: DOUBLE-ENTRY ACCOUNTING, FISCAL YEARS & REPORTS
// ============================================================

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type AccountLevel = 'group' | 'general' | 'subsidiary' | 'detail';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: 'دارایی',
  liability: 'بدهی',
  equity: 'سرمایه',
  revenue: 'درآمد',
  expense: 'هزینه',
};

export const ACCOUNT_LEVEL_LABELS: Record<AccountLevel, string> = {
  group: 'گروه',
  general: 'کل',
  subsidiary: 'معین',
  detail: 'تفصیلی',
};

export interface AccountNode {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  level: AccountLevel;
  parentId: number | null;
  parentCode?: string | null;
  parentName?: string | null;
  description: string;
  isSystem: boolean;
  isActive: boolean;
  debitTotalRial?: number;
  creditTotalRial?: number;
  balanceRial?: number;
}

export interface JournalLine {
  id?: number;
  entryId?: number;
  accountId: number;
  accountCode?: string;
  accountName?: string;
  accountType?: AccountType;
  partyId?: number | null;
  partyName?: string | null;
  debitRial: number;
  creditRial: number;
  description: string;
}

export interface JournalEntry {
  id: number;
  entryNo: string;
  entryDate: string;
  description: string;
  referenceType: string | null;
  referenceId: number | null;
  fiscalYearId: number | null;
  status: 'draft' | 'posted' | 'reversed';
  isManual: boolean;
  isOpening: boolean;
  isClosing: boolean;
  totalDebitRial: number;
  totalCreditRial: number;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
  lines?: JournalLine[];
}

export interface FiscalYear {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  status: 'open' | 'closed';
  closingEntryId: number | null;
  nextOpeningEntryId: number | null;
  closedBy: number | null;
  closedByName: string | null;
  closedAt: string | null;
  createdAt: string;
  entryCount?: number;
}

export interface BackfillResult {
  invoicesPosted: number;
  reversalsPosted: number;
  paymentsPosted: number;
  checksCreatedPosted: number;
  checkEventsPosted: number;
  stockMovementsPosted: number;
  totalPosted: number;
  errors: string[];
}

export type ReportKey =
  | 'journal'
  | 'ledger'
  | 'trial-balance'
  | 'profit-loss'
  | 'balance-sheet'
  | 'party-statement'
  | 'aging-receivables'
  | 'sales-by-day'
  | 'sales-by-product'
  | 'sales-by-brand'
  | 'sales-by-user'
  | 'profit-by-invoice'
  | 'profit-by-product'
  | 'inventory-value'
  | 'stock-card'
  | 'slow-moving'
  | 'reorder-list'
  | 'checks-report'
  | 'installments-report'
  | 'vat-summary';

export interface ReportColumn {
  key: string;
  label: string;
  format?: 'text' | 'money' | 'number' | 'date' | 'percent';
  align?: 'start' | 'end' | 'center';
}

export interface ReportSummaryCard {
  label: string;
  value: string | number;
  format?: 'text' | 'money' | 'number' | 'percent';
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent';
}

export interface ReportResponse {
  key: ReportKey;
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | null | undefined>>;
  totals?: Record<string, string | number>;
  summary?: ReportSummaryCard[];
  meta?: Record<string, string | number | boolean | null>;
}

// ============================================================
// CENTRAL SERVER: OWNER, STORES, LICENSES & BACKUPS
// ============================================================

export type StoreLicenseStatus = 'active' | 'suspended' | 'expired';

export const STORE_LICENSE_STATUS_LABELS: Record<StoreLicenseStatus, string> = {
  active: 'فعال',
  suspended: 'معلق',
  expired: 'منقضی‌شده',
};

export type StoreBackupSource = 'manual' | 'upload' | 'sync' | 'auto' | 'pre-restore';

export const STORE_BACKUP_SOURCE_LABELS: Record<StoreBackupSource, string> = {
  manual: 'دستی',
  upload: 'آپلود از کامپیوتر فروشگاه',
  sync: 'همگام‌سازی خودکار',
  auto: 'پشتیبان روزانه',
  'pre-restore': 'پشتیبان قبل از بازیابی',
};

export interface CentralOwner {
  id: number;
  username: string;
  fullName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoreHealthMetrics {
  productCount: number;
  warehouseCount: number;
  userCount: number;
  pendingChecksCount: number;
  dbSizeBytes: number;
}

export interface StoreDeviceInfo {
  deviceId: string;
  storeId: number;
  machineId: string;
  deviceName: string;
  appVersion: string;
  platform: string;
  nodeVersion: string;
  remoteAdminUsername: string | null;
  isActive: boolean;
  deactivatedReason: string | null;
  revokedAt: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface StoreSummary {
  id: number;
  slug: string;
  storeUuid: string | null;
  licenseId: string | null;
  name: string;
  ownerName: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
  licenseKey: string;
  licenseStatus: StoreLicenseStatus;
  effectiveLicenseStatus: StoreLicenseStatus;
  licenseExpiresAt: string;
  daysUntilExpiry: number;
  maxUsers: number;
  maxDevices: number;
  activeDeviceCount: number;
  apiKeyPrefix: string;
  backupCount: number;
  backupTotalBytes: number;
  lastBackupAt: string | null;
  lastSyncAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  metrics: StoreHealthMetrics;
}

export interface StoreBackupItem {
  id: number;
  storeId: number;
  storeSlug: string;
  storeName: string;
  filename: string;
  sizeBytes: number;
  source: StoreBackupSource;
  note: string;
  createdAt: string;
}

export interface StoreLicenseEvent {
  id: number;
  storeId: number;
  action: string;
  previousExpiresAt: string | null;
  newExpiresAt: string | null;
  previousStatus: StoreLicenseStatus | null;
  newStatus: StoreLicenseStatus | null;
  note: string;
  actorUsername: string;
  createdAt: string;
}

export interface CentralOverviewStats {
  totalStores: number;
  activeStores: number;
  expiringSoonStores: number;
  expiredOrSuspendedStores: number;
  totalBackups: number;
  totalStorageBytes: number;
  backupKeepCount: number;
}

export interface PublicStoreInfo {
  slug: string;
  name: string;
  isActive: boolean;
  effectiveLicenseStatus: StoreLicenseStatus;
  licenseExpiresAt: string;
  canLogin: boolean;
  blockedReason: string | null;
}

export interface CentralAuditLog {
  id: number;
  actorUsername: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  ipAddress: string;
  createdAt: string;
}
