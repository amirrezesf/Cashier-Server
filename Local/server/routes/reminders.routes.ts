import { Router } from 'express';
import { remindersService } from '../services/reminders.service.ts';
import { smsService } from '../services/sms.service.ts';
import { sendSmsReminderSchema, updateSmsTemplateSchema } from '../../shared/schemas.ts';
import { parsePositiveInt } from '../utils/query.ts';
import { extractIp, requireAuth, requireRole } from '../middleware/auth.ts';
import { requireFeature } from '../middleware/features.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { AppError } from '../utils/errors.ts';

export const remindersRouter = Router();

remindersRouter.get(
  '/summary',
  requireAuth,
  asyncHandler((req, res) => {
    // Only roles with financial visibility see full reminder lists; warehouse gets zero count
    if (!['admin', 'accountant', 'cashier'].includes(req.user!.role)) {
      res.json({
        today: new Date().toISOString().slice(0, 10),
        daysWindow: 7,
        overdueChecks: [],
        dueSoonChecks: [],
        overdueInstallments: [],
        dueSoonInstallments: [],
        overdueCount: 0,
        dueSoonCount: 0,
        totalBadgeCount: 0,
      });
      return;
    }
    const rawDays = Number(req.query.days);
    const days = Number.isFinite(rawDays) ? rawDays : 7;
    res.json(remindersService.getSummary(days));
  })
);

remindersRouter.use('/sms', requireFeature('smsReminders'));

remindersRouter.get(
  '/sms/info',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((_req, res) => {
    res.json(smsService.getProviderInfo());
  })
);

remindersRouter.get(
  '/sms/templates',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((_req, res) => {
    res.json({ items: smsService.listTemplates() });
  })
);

remindersRouter.put(
  '/sms/templates/:id',
  requireRole('admin', 'accountant'),
  asyncHandler((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError('شناسه قالب پیامک نامعتبر است.', 400);
    const parsed = updateSmsTemplateSchema.parse(req.body);
    res.json(smsService.updateTemplate(id, parsed, req.user!, extractIp(req)));
  })
);

remindersRouter.get(
  '/sms/logs',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler((_req, res) => {
    res.json({ items: smsService.listLogs(100) });
  })
);

remindersRouter.post(
  '/sms/send',
  requireRole('admin', 'accountant', 'cashier'),
  asyncHandler(async (req, res) => {
    const parsed = sendSmsReminderSchema.parse(req.body);
    const log = await smsService.sendReminder(parsed, req.user!, extractIp(req));
    res.status(201).json(log);
  })
);
