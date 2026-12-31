import { getDb, withTransaction } from '../db/index.ts';
import { config } from '../config.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { checksRepo } from '../repositories/checks.repo.ts';
import { installmentsRepo } from '../repositories/installments.repo.ts';
import { partiesRepo } from '../repositories/parties.repo.ts';
import { renderSmsTemplate } from './treasuryMath.ts';
import { logAudit } from './audit.service.ts';
import { AppError } from '../utils/errors.ts';
import { formatMoney } from '../../shared/normalize.ts';
import { formatJalali, todayIsoDate } from '../../shared/jalali.ts';
import type { AuthUser, SmsLog, SmsTemplate } from '../../shared/types.ts';

export interface SmsSendResult {
  status: 'logged' | 'sent' | 'failed';
  provider: string;
  errorMessage?: string;
}

export interface SmsProvider {
  readonly name: string;
  send(recipientPhone: string, message: string): Promise<SmsSendResult>;
}

/**
 * Default offline-safe provider that logs SMS messages instead of sending them over the network.
 */
class LogOnlySmsProvider implements SmsProvider {
  readonly name = 'log';

  async send(recipientPhone: string, message: string): Promise<SmsSendResult> {
    console.log(`[SMS:log] to=${recipientPhone} body="${message}"`);
    return { status: 'logged', provider: this.name };
  }
}

function getSmsProvider(): SmsProvider {
  const configured = (config.sms.provider || 'log').toLowerCase();
  // Additional HTTP providers can be registered here using config.sms.apiKey / senderNumber / baseUrl
  if (configured === 'log' || !config.sms.apiKey) {
    return new LogOnlySmsProvider();
  }
  return new LogOnlySmsProvider();
}

export const smsService = {
  getProviderInfo(): { provider: string; isConfigured: boolean } {
    const provider = config.sms.provider || 'log';
    return {
      provider,
      isConfigured: provider !== 'log' && Boolean(config.sms.apiKey),
    };
  },

  listTemplates(): SmsTemplate[] {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM sms_templates ORDER BY id ASC')
      .all() as unknown as Array<{
      id: number;
      key: string;
      title: string;
      body: string;
      is_active: number;
      updated_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      title: r.title,
      body: r.body,
      isActive: Boolean(r.is_active),
      updatedAt: r.updated_at,
    }));
  },

  updateTemplate(
    id: number,
    input: { title?: string; body?: string; isActive?: boolean },
    actor: AuthUser,
    ipAddress: string
  ): SmsTemplate {
    return withTransaction((db) => {
      const existing = db
        .prepare('SELECT * FROM sms_templates WHERE id = ?')
        .get(id) as unknown as
        | { id: number; key: string; title: string; body: string; is_active: number; updated_at: string }
        | undefined;
      if (!existing) throw new AppError('قالب پیامک یافت نشد.', 404);
      const now = new Date().toISOString();
      const nextTitle = input.title ?? existing.title;
      const nextBody = input.body ?? existing.body;
      const nextActive = input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.is_active;

      db.prepare('UPDATE sms_templates SET title = ?, body = ?, is_active = ?, updated_at = ? WHERE id = ?').run(
        nextTitle,
        nextBody,
        nextActive,
        now,
        id
      );

      const updated: SmsTemplate = {
        id,
        key: existing.key,
        title: nextTitle,
        body: nextBody,
        isActive: Boolean(nextActive),
        updatedAt: now,
      };
      logAudit(
        { actor, action: 'update', entityType: 'sms_template', entityId: String(id), after: updated, ipAddress },
        db
      );
      return updated;
    });
  },

  listLogs(limit = 100): SmsLog[] {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT sl.*, p.full_name as party_name, u.full_name as sent_by_name
         FROM sms_logs sl
         LEFT JOIN parties p ON p.id = sl.party_id
         LEFT JOIN users u ON u.id = sl.sent_by
         ORDER BY sl.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<{
      id: number;
      template_key: string;
      recipient_phone: string;
      party_id: number | null;
      party_name: string | null;
      entity_type: string;
      entity_id: number | null;
      message_body: string;
      provider: string;
      status: 'logged' | 'sent' | 'failed';
      error_message: string;
      sent_by: number | null;
      sent_by_name: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      templateKey: r.template_key,
      recipientPhone: r.recipient_phone,
      partyId: r.party_id,
      partyName: r.party_name,
      entityType: r.entity_type,
      entityId: r.entity_id,
      messageBody: r.message_body,
      provider: r.provider,
      status: r.status,
      errorMessage: r.error_message || '',
      sentBy: r.sent_by,
      sentByName: r.sent_by_name,
      createdAt: r.created_at,
    }));
  },

  async sendReminder(
    input: {
      templateKey: string;
      entityType: 'check' | 'installment' | 'party' | 'manual';
      entityId?: number | null;
      recipientPhone: string;
      customMessage?: string;
    },
    actor: AuthUser,
    ipAddress: string
  ): Promise<SmsLog> {
    const db = getDb();
    const settings = settingsRepo.getAll(db);
    const tpl = db
      .prepare('SELECT * FROM sms_templates WHERE key = ?')
      .get(input.templateKey) as unknown as
      | { id: number; key: string; title: string; body: string; is_active: number }
      | undefined;

    let messageBody = input.customMessage?.trim() || '';
    let partyId: number | null = null;

    if (!messageBody) {
      if (!tpl) throw new AppError('قالب پیامک یافت نشد.', 404);
      const vars: Record<string, string> = {
        shopName: settings.shopName,
        name: 'مشتری',
        amount: '',
        dueDate: '',
        checkNumber: '',
        planNumber: '',
      };

      if (input.entityType === 'check' && input.entityId) {
        const chk = checksRepo.findById(input.entityId, db);
        if (chk) {
          partyId = chk.partyId;
          vars.name = chk.partyName || chk.ownerName || 'مشتری';
          vars.amount = formatMoney(chk.amountRial, settings.displayCurrency);
          vars.dueDate = formatJalali(chk.dueDate, false);
          vars.checkNumber = chk.checkNumber;
        }
      } else if (input.entityType === 'installment' && input.entityId) {
        const inst = installmentsRepo.findInstallmentById(input.entityId, todayIsoDate(), db);
        if (inst) {
          partyId = inst.partyId ?? null;
          vars.name = inst.partyName || 'مشتری';
          vars.amount = formatMoney(Math.max(0, inst.amountRial - inst.paidRial), settings.displayCurrency);
          vars.dueDate = formatJalali(inst.dueDate, false);
          vars.planNumber = inst.planNumber || `#${inst.planId}`;
        }
      } else if (input.entityType === 'party' && input.entityId) {
        const party = partiesRepo.findById(input.entityId, db);
        if (party) {
          partyId = party.id;
          vars.name = party.fullName;
          vars.amount = formatMoney(Math.abs(party.currentBalanceRial), settings.displayCurrency);
        }
      }
      messageBody = renderSmsTemplate(tpl.body, vars);
    }

    const provider = getSmsProvider();
    let result: SmsSendResult;
    try {
      result = await provider.send(input.recipientPhone, messageBody);
    } catch (err) {
      result = {
        status: 'failed',
        provider: provider.name,
        errorMessage: err instanceof Error ? err.message : 'خطا در ارسال پیامک',
      };
    }

    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO sms_logs (
          template_key, recipient_phone, party_id, entity_type, entity_id,
          message_body, provider, status, error_message, sent_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.templateKey,
        input.recipientPhone,
        partyId,
        input.entityType,
        input.entityId ?? null,
        messageBody,
        result.provider,
        result.status,
        result.errorMessage || '',
        actor.id,
        now
      );
    const logId = Number(res.lastInsertRowid);
    logAudit(
      {
        actor,
        action: 'send_sms',
        entityType: 'sms_log',
        entityId: String(logId),
        after: { recipientPhone: input.recipientPhone, status: result.status, provider: result.provider },
        ipAddress,
      },
      db
    );
    return this.listLogs(1)[0];
  },
};
