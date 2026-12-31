import { AppError } from '../utils/errors.ts';
import type {
  AccountType,
  CashBankType,
  CheckDirection,
  CheckStatus,
  InvoiceType,
  SettlementMethod,
} from '../../shared/types.ts';

export const SYSTEM_ACCOUNT_CODES = {
  CASH: '1101',
  BANK: '1102',
  POS: '1103',
  AR: '1104',
  CHECKS_RECEIVABLE: '1105',
  INVENTORY: '1106',
  INPUT_VAT: '1107',
  AP: '2101',
  CHECKS_PAYABLE: '2102',
  OUTPUT_VAT: '2103',
  INSTALLER_COMMISSION_PAYABLE: '2104',
  OWNER_CAPITAL: '3101',
  RETAINED_EARNINGS: '3102',
  PNL_SUMMARY: '3103',
  SALES_REVENUE: '4101',
  SALES_DISCOUNT_RETURN: '4102',
  SERVICE_REVENUE: '4103',
  INVENTORY_OVERAGE_GAIN: '4104',
  COGS: '5101',
  OPERATING_EXPENSE: '5102',
  INVENTORY_WASTE: '5103',
  INSTALLER_COMMISSION_EXPENSE: '5104',
} as const;

export interface DraftVoucherLine {
  accountCode: string;
  partyId?: number | null;
  debitRial: number;
  creditRial: number;
  description: string;
}

export interface BalancedVoucherSummary {
  totalDebitRial: number;
  totalCreditRial: number;
  lineCount: number;
}

/**
 * Strictly validates that a double-entry voucher is balanced, non-empty,
 * contains no negative/ambiguous lines, and sums strictly > 0.
 */
export function assertBalancedVoucher(
  lines: Array<{ debitRial: number; creditRial: number; description?: string }>
): BalancedVoucherSummary {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new AppError('سند حسابداری باید حداقل ۲ ردیف بدهکار و بستانکار داشته باشد.', 400, 'VOUCHER_TOO_SHORT');
  }

  let totalDebitRial = 0;
  let totalCreditRial = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const debit = Math.round(line.debitRial || 0);
    const credit = Math.round(line.creditRial || 0);
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) {
      throw new AppError(`مبلغ ردیف ${i + 1} نمی‌تواند منفی یا نامعتبر باشد.`, 400, 'VOUCHER_INVALID_AMOUNT');
    }
    if (debit > 0 && credit > 0) {
      throw new AppError(
        `در ردیف ${i + 1} نمی‌توان هم‌زمان بدهکار و بستانکار ثبت کرد.`,
        400,
        'VOUCHER_BOTH_SIDES'
      );
    }
    if (debit === 0 && credit === 0) {
      throw new AppError(`ردیف ${i + 1} باید مبلغ بدهکار یا بستانکار بزرگ‌تر از صفر داشته باشد.`, 400, 'VOUCHER_ZERO_LINE');
    }
    totalDebitRial += debit;
    totalCreditRial += credit;
  }

  if (totalDebitRial <= 0 || totalCreditRial <= 0) {
    throw new AppError('جمع کل سند حسابداری باید بزرگ‌تر از صفر باشد.', 400, 'VOUCHER_EMPTY');
  }

  if (totalDebitRial !== totalCreditRial) {
    throw new AppError(
      `سند حسابداری تراز نیست. جمع بدهکار (${totalDebitRial.toLocaleString('en-US')}) با جمع بستانکار (${totalCreditRial.toLocaleString('en-US')}) برابر نیست.`,
      400,
      'VOUCHER_UNBALANCED'
    );
  }

  return { totalDebitRial, totalCreditRial, lineCount: lines.length };
}

export function cashBankTypeToAccountCode(type?: CashBankType | null): string {
  switch (type) {
    case 'cash':
      return SYSTEM_ACCOUNT_CODES.CASH;
    case 'pos':
      return SYSTEM_ACCOUNT_CODES.POS;
    case 'bank':
    default:
      return SYSTEM_ACCOUNT_CODES.BANK;
  }
}

export function settlementMethodToAccountCode(
  method: SettlementMethod,
  isReceivableSide: boolean
): string {
  switch (method) {
    case 'cash':
      return SYSTEM_ACCOUNT_CODES.CASH;
    case 'card':
      return SYSTEM_ACCOUNT_CODES.POS;
    case 'transfer':
      return SYSTEM_ACCOUNT_CODES.BANK;
    case 'check':
      return isReceivableSide
        ? SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE
        : SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE;
    case 'installment':
    case 'on_account':
    default:
      return isReceivableSide ? SYSTEM_ACCOUNT_CODES.AR : SYSTEM_ACCOUNT_CODES.AP;
  }
}

export interface InvoiceVoucherInput {
  invoiceNumber: string;
  type: InvoiceType;
  partyId?: number | null;
  installerId?: number | null;
  installerCommissionRial?: number;
  subtotalRial: number;
  discountRial: number;
  taxRial: number;
  deliveryFeeRial: number;
  installationFeeRial: number;
  freightCostRial: number;
  otherCostRial: number;
  totalRial: number;
  totalCostRial: number;
  settlements: Array<{ method: SettlementMethod; amountRial: number }>;
  isReversal?: boolean;
}

export function buildReversalLines(lines: DraftVoucherLine[]): DraftVoucherLine[] {
  return lines.map((l) => ({
    accountCode: l.accountCode,
    partyId: l.partyId ?? null,
    debitRial: Math.round(l.creditRial),
    creditRial: Math.round(l.debitRial),
    description: `معکوس: ${l.description}`,
  }));
}

/**
 * Builds balanced double-entry journal lines for any finalized invoice.
 * Returns null for non-financial memo types (proforma, consignment) or zero-total invoices with zero cost.
 */
export function buildInvoiceVoucherLines(input: InvoiceVoucherInput): {
  description: string;
  lines: DraftVoucherLine[];
} | null {
  if (input.type === 'proforma' || input.type === 'consignment') {
    return null;
  }

  const lines: DraftVoucherLine[] = [];
  const label = input.invoiceNumber;
  const subtotal = Math.max(0, Math.round(input.subtotalRial));
  const discount = Math.max(0, Math.round(input.discountRial));
  const tax = Math.max(0, Math.round(input.taxRial));
  const delivery = Math.max(0, Math.round(input.deliveryFeeRial));
  const install = Math.max(0, Math.round(input.installationFeeRial));
  const freight = Math.max(0, Math.round(input.freightCostRial));
  const otherCost = Math.max(0, Math.round(input.otherCostRial));
  const total = Math.max(0, Math.round(input.totalRial));
  const totalCost = Math.max(0, Math.round(input.totalCostRial));
  const commission = Math.max(0, Math.round(input.installerCommissionRial || 0));

  const effectiveSettlements =
    input.settlements.length > 0
      ? input.settlements.filter((s) => Math.round(s.amountRial) > 0)
      : total > 0
        ? [{ method: 'on_account' as SettlementMethod, amountRial: total }]
        : [];

  if (input.type === 'sale') {
    // Debits: Settlements
    for (const s of effectiveSettlements) {
      const code = settlementMethodToAccountCode(s.method, true);
      lines.push({
        accountCode: code,
        partyId:
          code === SYSTEM_ACCOUNT_CODES.AR || code === SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE
            ? (input.partyId ?? null)
            : null,
        debitRial: Math.round(s.amountRial),
        creditRial: 0,
        description: `دریافت / بدهکار فاکتور فروش ${label}`,
      });
    }
    // Debit: Sales discounts (contra-revenue)
    if (discount > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.SALES_DISCOUNT_RETURN,
        partyId: input.partyId ?? null,
        debitRial: discount,
        creditRial: 0,
        description: `تخفیف فاکتور فروش ${label}`,
      });
    }
    // Credits: Revenue, service fees, VAT
    if (subtotal > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.SALES_REVENUE,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: subtotal,
        description: `فروش کالا - فاکتور ${label}`,
      });
    }
    const services = delivery + install;
    if (services > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.SERVICE_REVENUE,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: services,
        description: `هزینه ارسال و نصب فاکتور ${label}`,
      });
    }
    if (tax > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_VAT,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: tax,
        description: `مالیات ارزش افزوده فروش ${label}`,
      });
    }
    // Perpetual COGS
    if (totalCost > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.COGS,
        debitRial: totalCost,
        creditRial: 0,
        description: `بهای تمام‌شده کالای فروش‌رفته ${label}`,
      });
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
        debitRial: 0,
        creditRial: totalCost,
        description: `خروج موجودی کالا - فاکتور ${label}`,
      });
    }
    // Installer commission accrual
    if (commission > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INSTALLER_COMMISSION_EXPENSE,
        partyId: input.installerId ?? null,
        debitRial: commission,
        creditRial: 0,
        description: `هزینه کمیسیون نصاب - فاکتور ${label}`,
      });
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INSTALLER_COMMISSION_PAYABLE,
        partyId: input.installerId ?? null,
        debitRial: 0,
        creditRial: commission,
        description: `بدهی کمیسیون نصاب - فاکتور ${label}`,
      });
    }
  } else if (input.type === 'purchase') {
    const landedGoods = Math.max(0, subtotal - discount) + freight + otherCost;
    if (landedGoods > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
        partyId: input.partyId ?? null,
        debitRial: landedGoods,
        creditRial: 0,
        description: `ورود موجودی کالا (با هزینه حمل و جانبی) - خرید ${label}`,
      });
    }
    if (tax > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INPUT_VAT,
        partyId: input.partyId ?? null,
        debitRial: tax,
        creditRial: 0,
        description: `مالیات ارزش افزوده خرید ${label}`,
      });
    }
    for (const s of effectiveSettlements) {
      const code = settlementMethodToAccountCode(s.method, false);
      lines.push({
        accountCode: code,
        partyId:
          code === SYSTEM_ACCOUNT_CODES.AP || code === SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE
            ? (input.partyId ?? null)
            : null,
        debitRial: 0,
        creditRial: Math.round(s.amountRial),
        description: `پرداخت / بستانکار فاکتور خرید ${label}`,
      });
    }
  } else if (input.type === 'sale_return') {
    const netReturn = Math.max(0, subtotal - discount);
    if (netReturn > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.SALES_DISCOUNT_RETURN,
        partyId: input.partyId ?? null,
        debitRial: netReturn,
        creditRial: 0,
        description: `برگشت از فروش - فاکتور ${label}`,
      });
    }
    const services = delivery + install;
    if (services > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.SERVICE_REVENUE,
        partyId: input.partyId ?? null,
        debitRial: services,
        creditRial: 0,
        description: `برگشت خدمات ارسال و نصب - ${label}`,
      });
    }
    if (tax > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_VAT,
        partyId: input.partyId ?? null,
        debitRial: tax,
        creditRial: 0,
        description: `برگشت مالیات ارزش افزوده فروش - ${label}`,
      });
    }
    for (const s of effectiveSettlements) {
      const code = settlementMethodToAccountCode(s.method, s.method !== 'check');
      lines.push({
        accountCode: code,
        partyId:
          code === SYSTEM_ACCOUNT_CODES.AR || code === SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE
            ? (input.partyId ?? null)
            : null,
        debitRial: 0,
        creditRial: Math.round(s.amountRial),
        description: `تسویه برگشت از فروش ${label}`,
      });
    }
    if (totalCost > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
        debitRial: totalCost,
        creditRial: 0,
        description: `بازگشت کالا به انبار - برگشت فروش ${label}`,
      });
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.COGS,
        debitRial: 0,
        creditRial: totalCost,
        description: `اصلاح بهای تمام‌شده - برگشت فروش ${label}`,
      });
    }
  } else if (input.type === 'purchase_return') {
    for (const s of effectiveSettlements) {
      const code = settlementMethodToAccountCode(s.method, s.method === 'check');
      lines.push({
        accountCode: code,
        partyId:
          code === SYSTEM_ACCOUNT_CODES.AP || code === SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE
            ? (input.partyId ?? null)
            : null,
        debitRial: Math.round(s.amountRial),
        creditRial: 0,
        description: `تسویه برگشت از خرید ${label}`,
      });
    }
    const netReturn = Math.max(0, subtotal - discount) + freight + otherCost;
    if (netReturn > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: netReturn,
        description: `کاهش موجودی - برگشت از خرید ${label}`,
      });
    }
    if (tax > 0) {
      lines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INPUT_VAT,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: tax,
        description: `برگشت اعتبار مالیاتی خرید ${label}`,
      });
    }
  }

  if (lines.length === 0) return null;

  const finalLines = input.isReversal ? buildReversalLines(lines) : lines;
  assertBalancedVoucher(finalLines);

  const typeTitle: Record<InvoiceType, string> = {
    sale: 'فاکتور فروش',
    purchase: 'فاکتور خرید',
    sale_return: 'فاکتور برگشت از فروش',
    purchase_return: 'فاکتور برگشت از خرید',
    proforma: 'پیش‌فاکتور',
    consignment: 'حواله امانی',
  };

  return {
    description: `${input.isReversal ? 'سند معکوس ' : 'ثبت '}${typeTitle[input.type]} شماره ${label}`,
    lines: finalLines,
  };
}

export function buildTreasuryPaymentVoucherLines(input: {
  direction: 'in' | 'out';
  method: 'cash' | 'card' | 'transfer' | 'expense' | 'installment';
  cashBankType: CashBankType;
  partyId?: number | null;
  amountRial: number;
  note?: string;
  referenceNo?: string;
}): { description: string; lines: DraftVoucherLine[] } | null {
  const amt = Math.round(input.amountRial);
  if (amt <= 0) return null;

  const cbCode = cashBankTypeToAccountCode(input.cashBankType);
  const desc = input.note || (input.referenceNo ? `مرجع ${input.referenceNo}` : 'تراکنش خزانه‌داری');

  let lines: DraftVoucherLine[];
  if (input.direction === 'in') {
    lines = [
      { accountCode: cbCode, debitRial: amt, creditRial: 0, description: `دریافت: ${desc}` },
      {
        accountCode: SYSTEM_ACCOUNT_CODES.AR,
        partyId: input.partyId ?? null,
        debitRial: 0,
        creditRial: amt,
        description: `بستانکاری طرف حساب: ${desc}`,
      },
    ];
  } else if (input.method === 'expense') {
    lines = [
      {
        accountCode: SYSTEM_ACCOUNT_CODES.OPERATING_EXPENSE,
        debitRial: amt,
        creditRial: 0,
        description: `هزینه فروشگاه: ${desc}`,
      },
      { accountCode: cbCode, debitRial: 0, creditRial: amt, description: `پرداخت هزینه: ${desc}` },
    ];
  } else {
    lines = [
      {
        accountCode: SYSTEM_ACCOUNT_CODES.AP,
        partyId: input.partyId ?? null,
        debitRial: amt,
        creditRial: 0,
        description: `پرداخت به طرف حساب: ${desc}`,
      },
      { accountCode: cbCode, debitRial: 0, creditRial: amt, description: `خروج وجه: ${desc}` },
    ];
  }

  assertBalancedVoucher(lines);
  return { description: desc, lines };
}

export function buildAccountTransferVoucherLines(input: {
  fromCashBankType: CashBankType;
  toCashBankType: CashBankType;
  amountRial: number;
  note?: string;
}): { description: string; lines: DraftVoucherLine[] } | null {
  const amt = Math.round(input.amountRial);
  if (amt <= 0) return null;
  const desc = input.note || 'انتقال بین حساب‌های خزانه‌داری';
  const lines: DraftVoucherLine[] = [
    {
      accountCode: cashBankTypeToAccountCode(input.toCashBankType),
      debitRial: amt,
      creditRial: 0,
      description: `واریز انتقالی: ${desc}`,
    },
    {
      accountCode: cashBankTypeToAccountCode(input.fromCashBankType),
      debitRial: 0,
      creditRial: amt,
      description: `برداشت انتقالی: ${desc}`,
    },
  ];
  assertBalancedVoucher(lines);
  return { description: desc, lines };
}

export function buildCheckCreateVoucherLines(input: {
  direction: CheckDirection;
  checkNumber: string;
  partyId?: number | null;
  amountRial: number;
}): { description: string; lines: DraftVoucherLine[] } | null {
  const amt = Math.round(input.amountRial);
  if (amt <= 0) return null;
  const label = `چک شماره ${input.checkNumber}`;
  const lines: DraftVoucherLine[] =
    input.direction === 'receivable'
      ? [
          {
            accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE,
            partyId: input.partyId ?? null,
            debitRial: amt,
            creditRial: 0,
            description: `ثبت دریافت ${label}`,
          },
          {
            accountCode: SYSTEM_ACCOUNT_CODES.AR,
            partyId: input.partyId ?? null,
            debitRial: 0,
            creditRial: amt,
            description: `تسویه حساب مشتری با ${label}`,
          },
        ]
      : [
          {
            accountCode: SYSTEM_ACCOUNT_CODES.AP,
            partyId: input.partyId ?? null,
            debitRial: amt,
            creditRial: 0,
            description: `پرداخت بدهی با صدور ${label}`,
          },
          {
            accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE,
            partyId: input.partyId ?? null,
            debitRial: 0,
            creditRial: amt,
            description: `ثبت صدور ${label}`,
          },
        ];

  assertBalancedVoucher(lines);
  return {
    description: `${input.direction === 'receivable' ? 'دریافت' : 'صدور'} ${label}`,
    lines,
  };
}

export function buildCheckTransitionVoucherLines(input: {
  direction: CheckDirection;
  fromStatus?: CheckStatus | null;
  toStatus: CheckStatus;
  checkNumber: string;
  partyId?: number | null;
  endorsedToPartyId?: number | null;
  cashBankType?: CashBankType | null;
  amountRial: number;
}): { description: string; lines: DraftVoucherLine[] } | null {
  const amt = Math.round(input.amountRial);
  if (amt <= 0) return null;
  const label = `چک شماره ${input.checkNumber}`;
  const from = input.fromStatus ?? null;
  let lines: DraftVoucherLine[] = [];
  let description = '';

  if (input.direction === 'receivable') {
    if (input.toStatus === 'deposited') {
      if (from === 'bounced') {
        // Re-presenting a bounced check restores it into Checks Receivable and credits AR.
        description = `واگذاری مجدد به بانک ${label}`;
        lines = [
          {
            accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE,
            partyId: input.partyId ?? null,
            debitRial: amt,
            creditRial: 0,
            description: `بازگشت به اسناد دریافتنی - ${label}`,
          },
          {
            accountCode: SYSTEM_ACCOUNT_CODES.AR,
            partyId: input.partyId ?? null,
            debitRial: 0,
            creditRial: amt,
            description: `بستانکاری مشتری بابت واگذاری مجدد ${label}`,
          },
        ];
      }
    } else if (input.toStatus === 'cashed') {
      if (from === 'bounced') {
        // Check already left Checks Receivable into AR when it bounced; settle AR directly.
        description = `وصول پس از برگشت ${label}`;
        lines = [
          {
            accountCode: cashBankTypeToAccountCode(input.cashBankType || 'bank'),
            debitRial: amt,
            creditRial: 0,
            description: `واریز وجه وصول ${label}`,
          },
          {
            accountCode: SYSTEM_ACCOUNT_CODES.AR,
            partyId: input.partyId ?? null,
            debitRial: 0,
            creditRial: amt,
            description: `تسویه حساب مشتری بابت وصول ${label}`,
          },
        ];
      } else {
        description = `وصول ${label}`;
        lines = [
          {
            accountCode: cashBankTypeToAccountCode(input.cashBankType || 'bank'),
            debitRial: amt,
            creditRial: 0,
            description: `واریز وجه وصول ${label}`,
          },
          {
            accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE,
            partyId: input.partyId ?? null,
            debitRial: 0,
            creditRial: amt,
            description: `خروج از اسناد دریافتنی - ${label}`,
          },
        ];
      }
    } else if (input.toStatus === 'bounced' || input.toStatus === 'returned') {
      if (from === 'bounced' || from === 'returned') {
        // AR was already debited and Checks Receivable already credited on leaving active status.
        return null;
      }
      const actionText = input.toStatus === 'bounced' ? 'برگشت خوردن' : 'عودت';
      description = `${actionText} ${label}`;
      lines = [
        {
          accountCode: SYSTEM_ACCOUNT_CODES.AR,
          partyId: input.partyId ?? null,
          debitRial: amt,
          creditRial: 0,
          description: `بدهکار کردن مشتری بابت ${actionText} ${label}`,
        },
        {
          accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE,
          partyId: input.partyId ?? null,
          debitRial: 0,
          creditRial: amt,
          description: `خروج از اسناد دریافتنی - ${label}`,
        },
      ];
    } else if (input.toStatus === 'endorsed') {
      description = `خرج کردن (واگذاری) ${label}`;
      lines = [
        {
          accountCode: SYSTEM_ACCOUNT_CODES.AP,
          partyId: input.endorsedToPartyId ?? null,
          debitRial: amt,
          creditRial: 0,
          description: `بدهکار کردن تأمین‌کننده بابت خرج ${label}`,
        },
        {
          accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_RECEIVABLE,
          partyId: input.partyId ?? null,
          debitRial: 0,
          creditRial: amt,
          description: `واگذاری از اسناد دریافتنی - ${label}`,
        },
      ];
    }
  } else {
    // payable check
    if (input.toStatus === 'cleared') {
      if (from === 'bounced') {
        // Check already left Checks Payable into AP when it bounced; settle AP directly.
        description = `پاس شدن پس از برگشت ${label}`;
        lines = [
          {
            accountCode: SYSTEM_ACCOUNT_CODES.AP,
            partyId: input.partyId ?? null,
            debitRial: amt,
            creditRial: 0,
            description: `تسویه بدهی تأمین‌کننده بابت پاس شدن ${label}`,
          },
          {
            accountCode: cashBankTypeToAccountCode(input.cashBankType || 'bank'),
            debitRial: 0,
            creditRial: amt,
            description: `برداشت بانکی بابت پاس شدن ${label}`,
          },
        ];
      } else {
        description = `پاس شدن ${label}`;
        lines = [
          {
            accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE,
            partyId: input.partyId ?? null,
            debitRial: amt,
            creditRial: 0,
            description: `تسویه اسناد پرداختنی - ${label}`,
          },
          {
            accountCode: cashBankTypeToAccountCode(input.cashBankType || 'bank'),
            debitRial: 0,
            creditRial: amt,
            description: `برداشت بانکی بابت پاس شدن ${label}`,
          },
        ];
      }
    } else if (input.toStatus === 'bounced' || input.toStatus === 'cancelled') {
      if (from === 'bounced' || from === 'cancelled') {
        // Checks Payable was already debited and AP already credited on leaving active status.
        return null;
      }
      const actionText = input.toStatus === 'bounced' ? 'برگشت خوردن' : 'ابطال';
      description = `${actionText} چک صادره ${label}`;
      lines = [
        {
          accountCode: SYSTEM_ACCOUNT_CODES.CHECKS_PAYABLE,
          partyId: input.partyId ?? null,
          debitRial: amt,
          creditRial: 0,
          description: `حذف از اسناد پرداختنی - ${label}`,
        },
        {
          accountCode: SYSTEM_ACCOUNT_CODES.AP,
          partyId: input.partyId ?? null,
          debitRial: 0,
          creditRial: amt,
          description: `بازگشت بدهی تأمین‌کننده بابت ${actionText} ${label}`,
        },
      ];
    }
  }

  if (lines.length === 0) return null;
  assertBalancedVoucher(lines);
  return { description, lines };
}

export function buildStockAdjustmentVoucherLines(input: {
  movementType: 'opening' | 'adjustment' | 'waste';
  quantity: number;
  unitCostRial: number;
  productName: string;
}): { description: string; lines: DraftVoucherLine[] } | null {
  const value = Math.round(Math.abs(input.quantity) * Math.max(0, input.unitCostRial));
  if (value <= 0) return null;

  let lines: DraftVoucherLine[];
  let description: string;

  if (input.movementType === 'opening') {
    description = `موجودی اول دوره کالای ${input.productName}`;
    lines = [
      { accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY, debitRial: value, creditRial: 0, description },
      { accountCode: SYSTEM_ACCOUNT_CODES.OWNER_CAPITAL, debitRial: 0, creditRial: value, description },
    ];
  } else if (input.movementType === 'waste' || input.quantity < 0) {
    description = `کسری / ضایعات انبار - ${input.productName}`;
    lines = [
      { accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY_WASTE, debitRial: value, creditRial: 0, description },
      { accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY, debitRial: 0, creditRial: value, description },
    ];
  } else {
    description = `اضافی انبار - ${input.productName}`;
    lines = [
      { accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY, debitRial: value, creditRial: 0, description },
      {
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY_OVERAGE_GAIN,
        debitRial: 0,
        creditRial: value,
        description,
      },
    ];
  }

  assertBalancedVoucher(lines);
  return { description, lines };
}

export interface AccountBalanceForClosing {
  accountId: number;
  code: string;
  name: string;
  type: AccountType;
  debitTotalRial: number;
  creditTotalRial: number;
}

/**
 * Generates closing voucher lines that zero out all revenue & expense accounts into Retained Earnings (3102).
 * Returns null if all P&L accounts already have zero balance.
 */
export function buildFiscalClosingLines(
  accounts: AccountBalanceForClosing[],
  yearName: string
): {
  netProfitRial: number;
  lines: Array<{ accountId: number; accountCode?: string; debitRial: number; creditRial: number; description: string }>;
} | null {
  const lines: Array<{
    accountId: number;
    accountCode?: string;
    debitRial: number;
    creditRial: number;
    description: string;
  }> = [];

  let netProfitRial = 0; // positive = profit (credit RE), negative = loss (debit RE)

  for (const acc of accounts) {
    if (acc.type !== 'revenue' && acc.type !== 'expense') continue;
    const netCredit = Math.round(acc.creditTotalRial - acc.debitTotalRial);
    if (netCredit === 0) continue;

    if (netCredit > 0) {
      // Zero out credit balance by debiting it
      lines.push({
        accountId: acc.accountId,
        accountCode: acc.code,
        debitRial: netCredit,
        creditRial: 0,
        description: `بستن حساب موقت (${acc.name}) - ${yearName}`,
      });
      netProfitRial += netCredit;
    } else {
      const absDebit = Math.abs(netCredit);
      lines.push({
        accountId: acc.accountId,
        accountCode: acc.code,
        debitRial: 0,
        creditRial: absDebit,
        description: `بستن حساب موقت (${acc.name}) - ${yearName}`,
      });
      netProfitRial -= absDebit;
    }
  }

  if (lines.length === 0) return null;

  // Placeholder accountId = -1 will be replaced with Retained Earnings (3102) by service
  if (netProfitRial > 0) {
    lines.push({
      accountId: -1,
      accountCode: SYSTEM_ACCOUNT_CODES.RETAINED_EARNINGS,
      debitRial: 0,
      creditRial: netProfitRial,
      description: `انتقال سود خالص ${yearName} به سود و زیان انباشته`,
    });
  } else if (netProfitRial < 0) {
    lines.push({
      accountId: -1,
      accountCode: SYSTEM_ACCOUNT_CODES.RETAINED_EARNINGS,
      debitRial: Math.abs(netProfitRial),
      creditRial: 0,
      description: `انتقال زیان خالص ${yearName} به سود و زیان انباشته`,
    });
  }

  assertBalancedVoucher(lines);
  return { netProfitRial, lines };
}

/**
 * Generates opening voucher lines carrying forward all permanent (asset/liability/equity) account balances.
 */
export function buildOpeningEntryLines(
  accounts: AccountBalanceForClosing[],
  nextYearName: string
): Array<{ accountId: number; debitRial: number; creditRial: number; description: string }> | null {
  const lines: Array<{ accountId: number; debitRial: number; creditRial: number; description: string }> = [];

  for (const acc of accounts) {
    if (acc.type !== 'asset' && acc.type !== 'liability' && acc.type !== 'equity') continue;
    const netDebit = Math.round(acc.debitTotalRial - acc.creditTotalRial);
    if (netDebit === 0) continue;

    if (netDebit > 0) {
      lines.push({
        accountId: acc.accountId,
        debitRial: netDebit,
        creditRial: 0,
        description: `مانده افتتاحیه ${acc.name} - ${nextYearName}`,
      });
    } else {
      lines.push({
        accountId: acc.accountId,
        debitRial: 0,
        creditRial: Math.abs(netDebit),
        description: `مانده افتتاحیه ${acc.name} - ${nextYearName}`,
      });
    }
  }

  if (lines.length < 2) return null;
  assertBalancedVoucher(lines);
  return lines;
}
