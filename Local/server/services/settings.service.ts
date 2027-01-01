import { settingsRepo } from '../repositories/settings.repo.ts';
import { logAudit } from './audit.service.ts';
import type { AuthUser, ShopSettings } from '../../shared/types.ts';

export const settingsService = {
  get(): ShopSettings {
    return settingsRepo.getAll();
  },

  update(patch: Partial<ShopSettings>, actor: AuthUser, ipAddress: string): ShopSettings {
    const before = settingsRepo.getAll();
    const mapped: Partial<Record<keyof ShopSettings, string>> = {};
    if (patch.shopName !== undefined) mapped.shopName = patch.shopName;
    if (patch.displayCurrency !== undefined) mapped.displayCurrency = patch.displayCurrency;
    if (patch.allowNegativeStock !== undefined)
      mapped.allowNegativeStock = String(patch.allowNegativeStock);
    if (patch.defaultLabelSize !== undefined) mapped.defaultLabelSize = patch.defaultLabelSize;
    if (patch.defaultInvoicePaperSize !== undefined)
      mapped.defaultInvoicePaperSize = patch.defaultInvoicePaperSize;
    if (patch.phone !== undefined) mapped.phone = patch.phone;
    if (patch.address !== undefined) mapped.address = patch.address;
    if (patch.vatRate !== undefined) mapped.vatRate = String(patch.vatRate);
    if (patch.shopLogoUrl !== undefined) mapped.shopLogoUrl = patch.shopLogoUrl;
    if (patch.invoiceHeader !== undefined) mapped.invoiceHeader = patch.invoiceHeader;
    if (patch.invoiceFooter !== undefined) mapped.invoiceFooter = patch.invoiceFooter;
    if (patch.economicCode !== undefined) mapped.economicCode = patch.economicCode;
    if (patch.nationalId !== undefined) mapped.nationalId = patch.nationalId;
    if (patch.postalCode !== undefined) mapped.postalCode = patch.postalCode;
    if (patch.warrantyTerms !== undefined) mapped.warrantyTerms = patch.warrantyTerms;

    settingsRepo.setMany(mapped);
    const after = settingsRepo.getAll();
    logAudit({
      actor,
      action: 'update',
      entityType: 'settings',
      entityId: 'global',
      before,
      after,
      ipAddress,
    });
    return after;
  },
};
