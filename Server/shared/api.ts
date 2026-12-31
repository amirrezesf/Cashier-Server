import type {
  AccountNode,
  AuthUser,
  BackupFileInfo,
  CashBank,
  CashBankAccount,
  Category,
  CheckRecord,
  DailyCashClosing,
  DashboardSummary,
  Delivery,
  DueReminderSummary,
  ExpenseCategory,
  FiscalYear,
  HeldCart,
  InstallmentItem,
  InstallmentPlan,
  Invoice,
  JournalEntry,
  PaginatedResult,
  Party,
  Product,
  ProductSerial,
  ShopSettings,
  SmsLog,
  SmsTemplate,
  StockCountSession,
  StockMovement,
  TreasuryTransaction,
  Warehouse,
} from './types.ts';
import type { FeatureBlocker, FeatureFlags, MissingSerialProduct } from './features.ts';
import type { BulkPriceLastResponse } from './bulkPrice.ts';

/**
 * Shared compile-time contract for GET API endpoint response shapes.
 * Used by both server routes (`satisfies`) and client `apiRequest` / `apiGet`
 * so mismatches like expecting `Warehouse[]` instead of `{ items: Warehouse[] }`
 * fail TypeScript compilation immediately.
 */
export interface ApiGetResponseMap {
  '/api/warehouses': { items: Warehouse[] };
  '/api/categories': { items: Category[] };
  '/api/products': PaginatedResult<Product>;
  '/api/products/brands': { items: string[] };
  '/api/products/bulk-price/last': BulkPriceLastResponse;
  '/api/parties': PaginatedResult<Party>;
  '/api/parties/cash-banks': CashBank[];
  '/api/invoices': PaginatedResult<Invoice>;
  '/api/deliveries': PaginatedResult<Delivery>;
  '/api/movements': PaginatedResult<StockMovement>;
  '/api/serials': PaginatedResult<ProductSerial>;
  '/api/serials/missing': { items: MissingSerialProduct[] };
  '/api/stock-counts': PaginatedResult<StockCountSession>;
  '/api/held-carts': HeldCart[];
  '/api/treasury/accounts': { items: CashBankAccount[] };
  '/api/treasury/expense-categories': { items: ExpenseCategory[] };
  '/api/treasury/transactions': PaginatedResult<TreasuryTransaction>;
  '/api/treasury/closings': { items: DailyCashClosing[] };
  '/api/checks': PaginatedResult<CheckRecord>;
  '/api/checks/print-data': { items: CheckRecord[]; total: number; totalAmountRial: number };
  '/api/installments': PaginatedResult<InstallmentPlan>;
  '/api/installments/late': { items: InstallmentItem[] };
  '/api/reminders/summary': DueReminderSummary;
  '/api/reminders/sms/templates': { items: SmsTemplate[] };
  '/api/reminders/sms/logs': { items: SmsLog[] };
  '/api/accounting/accounts': AccountNode[];
  '/api/accounting/vouchers': PaginatedResult<JournalEntry>;
  '/api/accounting/fiscal-years': FiscalYear[];
  '/api/dashboard/summary': DashboardSummary;
  '/api/users': { items: AuthUser[] };
  '/api/backups': { items: BackupFileInfo[] };
  '/api/features': {
    features: FeatureFlags;
    blockers: FeatureBlocker[];
    missingSerialsCount: number;
  };
  '/api/settings': ShopSettings;
}

export type ApiGetPath = keyof ApiGetResponseMap;

export type StripQuery<U extends string> = U extends `${infer Base}?${string}` ? Base : U;

export type ExpectedGetResponse<U extends string, Fallback> =
  StripQuery<U> extends ApiGetPath ? ApiGetResponseMap[StripQuery<U>] : Fallback;
