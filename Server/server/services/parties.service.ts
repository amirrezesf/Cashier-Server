import { partiesRepo } from '../repositories/parties.repo.ts';
import { invoicesRepo } from '../repositories/invoices.repo.ts';
import { deliveriesRepo } from '../repositories/deliveries.repo.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import type { ListQuery } from '../utils/query.ts';
import type {
  AuthUser,
  CashBank,
  PaginatedResult,
  Party,
  PartyHistory,
  PartyType,
  PriceLevel,
} from '../../shared/types.ts';

export const partiesService = {
  list(query: ListQuery, filters: { type?: PartyType; activeOnly?: boolean }): PaginatedResult<Party> {
    return partiesRepo.list(query, filters);
  },

  getById(id: number): Party {
    const party = partiesRepo.findById(id);
    if (!party) throw new AppError('طرف حساب یافت نشد.', 404);
    return party;
  },

  getHistory(id: number, includeCost: boolean): PartyHistory {
    const party = this.getById(id);
    const invoices = invoicesRepo.listByParty(id, includeCost);
    const payments = partiesRepo.listPaymentsByParty(id);
    const deliveries = deliveriesRepo.listByParty(id);
    return { party, invoices, payments, deliveries };
  },

  listCashBanks(): CashBank[] {
    return partiesRepo.listCashBanks();
  },

  create(
    input: {
      code?: string;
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
      isActive: boolean;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): Party {
    const code = input.code?.trim() || partiesRepo.generateCode();
    const canManageCredit = ['admin', 'accountant'].includes(actor.role);
    const safeInput = canManageCredit
      ? input
      : { ...input, creditLimitRial: 0, openingBalanceRial: 0 };
    try {
      const created = partiesRepo.create({ ...safeInput, code });
      logAudit({
        actor,
        action: 'create',
        entityType: 'party',
        entityId: String(created.id),
        after: created,
        ipAddress,
      });
      return created;
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        throw new AppError('کد طرف حساب تکراری است.', 409);
      }
      throw err;
    }
  },

  update(
    id: number,
    input: {
      code?: string;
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
      isActive: boolean;
      note: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): Party {
    const before = this.getById(id);
    const code = input.code?.trim() || before.code;
    const canManageCredit = ['admin', 'accountant'].includes(actor.role);
    if (
      !canManageCredit &&
      (input.creditLimitRial !== before.creditLimitRial ||
        input.openingBalanceRial !== before.openingBalanceRial)
    ) {
      throw new AppError('فقط مدیر یا حسابدار مجاز به تغییر سقف اعتبار و مانده اول دوره است.', 403);
    }
    try {
      const updated = partiesRepo.update(id, { ...input, code });
      logAudit({
        actor,
        action: 'update',
        entityType: 'party',
        entityId: String(id),
        before,
        after: updated,
        ipAddress,
      });
      return updated;
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        throw new AppError('کد طرف حساب تکراری است.', 409);
      }
      throw err;
    }
  },
};
