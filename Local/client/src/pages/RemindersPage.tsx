import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Modal, SegmentedControl } from 'glisse';
import { AlertTriangle, BellRing, MessageSquare, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { AppLayout } from '../components/layout/AppLayout.tsx';
import { Card, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { GlassSelect } from '../components/ui/GlassSelect.tsx';
import { Textarea } from '../components/ui/Textarea.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney, formatNumber } from '../../../shared/normalize.ts';
import { formatJalali } from '../../../shared/jalali.ts';
import {
  CHECK_STATUS_LABELS,
  type DueReminderSummary,
  type SmsLog,
  type SmsTemplate,
} from '../../../shared/types.ts';

export function RemindersPage() {
  const { settings, user, hasFeature } = useAuth();
  const smsOn = hasFeature('smsReminders');
  const checksOn = hasFeature('checks');
  const installmentsOn = hasFeature('installments');
  const currency = settings.displayCurrency;
  const canEditTemplates = user && ['admin', 'accountant'].includes(user.role);

  const [tab, setTab] = useState<'overview' | 'templates' | 'logs'>('overview');
  const [daysWindow, setDaysWindow] = useState('7');
  const [summary, setSummary] = useState<DueReminderSummary | null>(null);
  const [templates, setTemplates] = useState<SmsTemplate[]>([]);
  const [smsLogs, setSmsLogs] = useState<SmsLog[]>([]);
  const [providerInfo, setProviderInfo] = useState<{ provider: string; isConfigured: boolean }>({
    provider: 'log',
    isConfigured: false,
  });

  // Template editing state
  const [draftBodies, setDraftBodies] = useState<Record<number, string>>({});
  const [savingTplId, setSavingTplId] = useState<number | null>(null);

  // Send SMS modal
  const [smsModal, setSmsModal] = useState<{
    templateKey: string;
    entityType: 'check' | 'installment' | 'manual';
    entityId: number | null;
    recipientPhone: string;
    label: string;
    customMessage: string;
  } | null>(null);
  const [sendingSms, setSendingSms] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiRequest<DueReminderSummary>(`/api/reminders/summary?days=${daysWindow}`);
      setSummary(res);
    } catch {
      toast.error('دریافت سررسیدها ناموفق بود.');
    }
  }, [daysWindow]);

  const loadTemplatesAndInfo = useCallback(async () => {
    try {
      const [tplRes, infoRes] = await Promise.all([
        apiRequest<{ items: SmsTemplate[] }>('/api/reminders/sms/templates'),
        apiRequest<{ provider: string; isConfigured: boolean }>('/api/reminders/sms/info'),
      ]);
      setTemplates(tplRes.items);
      setProviderInfo(infoRes);
      const map: Record<number, string> = {};
      for (const t of tplRes.items) map[t.id] = t.body;
      setDraftBodies(map);
    } catch {
      // ignore
    }
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: SmsLog[] }>('/api/reminders/sms/logs');
      setSmsLogs(res.items);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (!smsOn && tab !== 'overview') {
      setTab('overview');
      return;
    }
    if (smsOn && tab === 'templates') void loadTemplatesAndInfo();
    if (smsOn && tab === 'logs') void loadLogs();
  }, [smsOn, tab, loadTemplatesAndInfo, loadLogs]);

  const handleSaveTemplate = async (tpl: SmsTemplate) => {
    setSavingTplId(tpl.id);
    try {
      const updated = await apiRequest<SmsTemplate>(`/api/reminders/sms/templates/${tpl.id}`, {
        method: 'PUT',
        body: JSON.stringify({ body: draftBodies[tpl.id] ?? tpl.body }),
      });
      setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      toast.success(`قالب «${tpl.title}» ذخیره شد.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره قالب ناموفق بود.');
    } finally {
      setSavingTplId(null);
    }
  };

  const handleSendSms = async () => {
    if (!smsModal) return;
    if (!smsModal.recipientPhone.trim()) {
      toast.error('شماره موبایل گیرنده الزامی است.');
      return;
    }
    setSendingSms(true);
    try {
      await apiRequest('/api/reminders/sms/send', {
        method: 'POST',
        body: JSON.stringify({
          templateKey: smsModal.templateKey,
          entityType: smsModal.entityType,
          entityId: smsModal.entityId,
          recipientPhone: smsModal.recipientPhone.trim(),
          customMessage: smsModal.customMessage.trim() || undefined,
        }),
      });
      toast.success('پیامک یادآور ثبت شد.');
      setSmsModal(null);
      if (tab === 'logs') void loadLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ثبت پیامک ناموفق بود.');
    } finally {
      setSendingSms(false);
    }
  };

  return (
    <AppLayout
      title={smsOn ? 'داشبورد سررسیدها و یادآور پیامکی' : 'داشبورد سررسیدها'}
      subtitle={
        smsOn
          ? 'پیگیری چک‌ها و اقساط سررسید شده و نزدیک به سررسید، قالب‌های پیامک فارسی و گزارش ارسال'
          : 'پیگیری موارد سررسید شده و نزدیک به سررسید'
      }
      toolbarActions={
        <div className="w-40">
          <GlassSelect
            value={daysWindow}
            onValueChange={setDaysWindow}
            items={[
              { value: '3', label: '۳ روز آینده' },
              { value: '7', label: '۷ روز آینده' },
              { value: '14', label: '۱۴ روز آینده' },
              { value: '30', label: '۳۰ روز آینده' },
            ]}
          />
        </div>
      }
    >
      <div className="space-y-6">
        {smsOn && (
          <SegmentedControl
            value={tab}
            onValueChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: 'overview', label: 'داشبورد سررسیدها' },
              { value: 'templates', label: 'قالب‌های پیامک' },
              { value: 'logs', label: 'گزارش پیامک‌ها' },
            ]}
          />
        )}

        {tab === 'overview' && summary && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Card>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-500/12 text-[var(--app-danger)]">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-xs text-[var(--lg-muted)]">موارد سررسید گذشته / معوق</div>
                    <div className="text-xl font-bold tabular-nums text-[var(--app-danger)]">
                      {formatNumber(summary.overdueCount)}
                    </div>
                  </div>
                </div>
              </Card>
              <Card>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/12 text-[var(--app-warning)]">
                    <BellRing className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-xs text-[var(--lg-muted)]">سررسید در {formatNumber(summary.daysWindow)} روز آینده</div>
                    <div className="text-xl font-bold tabular-nums text-[var(--app-warning)]">
                      {formatNumber(summary.dueSoonCount)}
                    </div>
                  </div>
                </div>
              </Card>
              <Card>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--app-surface-subtle)] text-[var(--lg-muted)]">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-xs text-[var(--lg-muted)]">جمع کل موارد نیازمند پیگیری</div>
                    <div className="text-xl font-bold tabular-nums">
                      {formatNumber(summary.totalBadgeCount)}
                    </div>
                  </div>
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {checksOn && (
                <Card>
                  <CardHeader title="چک‌های سررسید گذشته و برگشتی" />
                  {summary.overdueChecks.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--lg-muted)]">موردی وجود ندارد.</div>
                  ) : (
                    <div className="divide-y divide-[var(--lg-separator)]">
                      {summary.overdueChecks.map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div>
                            <div className="font-semibold">
                              چک {c.checkNumber} ({c.direction === 'receivable' ? 'دریافتی' : 'صادره'}) — {c.partyName || c.ownerName || '—'}
                            </div>
                            <div className="text-[12px] text-[var(--lg-muted)] tabular-nums">
                              {formatJalali(c.dueDate, false)} · {formatMoney(c.amountRial, currency)} · {CHECK_STATUS_LABELS[c.status]}
                            </div>
                          </div>
                          {smsOn && c.direction === 'receivable' && (
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<Send className="h-3.5 w-3.5" />}
                              onClick={() =>
                                setSmsModal({
                                  templateKey: 'check_overdue',
                                  entityType: 'check',
                                  entityId: c.id,
                                  recipientPhone: c.partyMobile || '',
                                  label: `چک شماره ${c.checkNumber}`,
                                  customMessage: '',
                                })
                              }
                            >
                              یادآور
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {installmentsOn && (
                <Card>
                  <CardHeader title="اقساط معوق مشتریان" />
                  {summary.overdueInstallments.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--lg-muted)]">موردی وجود ندارد.</div>
                  ) : (
                    <div className="divide-y divide-[var(--lg-separator)]">
                      {summary.overdueInstallments.map((i) => (
                        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div>
                            <div className="font-semibold">
                              {i.partyName} — قرارداد <span className="" dir="ltr">{i.planNumber}</span> (قسط {formatNumber(i.sequenceNo)})
                            </div>
                            <div className="text-[12px] text-[var(--app-danger)] tabular-nums">
                              سررسید {formatJalali(i.dueDate, false)} · مانده: {formatMoney(Math.max(0, i.amountRial - i.paidRial), currency)}
                            </div>
                          </div>
                          {smsOn && (
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<Send className="h-3.5 w-3.5" />}
                              onClick={() =>
                                setSmsModal({
                                  templateKey: 'installment_overdue',
                                  entityType: 'installment',
                                  entityId: i.id,
                                  recipientPhone: i.partyMobile || '',
                                  label: `قسط ${i.sequenceNo} قرارداد ${i.planNumber}`,
                                  customMessage: '',
                                })
                              }
                            >
                              یادآور
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {checksOn && (
                <Card>
                  <CardHeader title={`چک‌های نزدیک به سررسید (${formatNumber(summary.daysWindow)} روز)`} />
                  {summary.dueSoonChecks.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--lg-muted)]">موردی وجود ندارد.</div>
                  ) : (
                    <div className="divide-y divide-[var(--lg-separator)]">
                      {summary.dueSoonChecks.map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div>
                            <div className="font-semibold">
                              چک {c.checkNumber} ({c.direction === 'receivable' ? 'دریافتی' : 'صادره'}) — {c.partyName || c.ownerName || '—'}
                            </div>
                            <div className="text-[12px] text-[var(--lg-muted)] tabular-nums">
                              {formatJalali(c.dueDate, false)} · {formatMoney(c.amountRial, currency)}
                            </div>
                          </div>
                          {smsOn && c.direction === 'receivable' && (
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<Send className="h-3.5 w-3.5" />}
                              onClick={() =>
                                setSmsModal({
                                  templateKey: 'check_due_soon',
                                  entityType: 'check',
                                  entityId: c.id,
                                  recipientPhone: c.partyMobile || '',
                                  label: `چک شماره ${c.checkNumber}`,
                                  customMessage: '',
                                })
                              }
                            >
                              یادآور
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {installmentsOn && (
                <Card>
                  <CardHeader title={`اقساط نزدیک به سررسید (${formatNumber(summary.daysWindow)} روز)`} />
                  {summary.dueSoonInstallments.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[var(--lg-muted)]">موردی وجود ندارد.</div>
                  ) : (
                    <div className="divide-y divide-[var(--lg-separator)]">
                      {summary.dueSoonInstallments.map((i) => (
                        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div>
                            <div className="font-semibold">
                              {i.partyName} — قرارداد <span className="" dir="ltr">{i.planNumber}</span> (قسط {formatNumber(i.sequenceNo)})
                            </div>
                            <div className="text-[12px] text-[var(--lg-muted)] tabular-nums">
                              سررسید {formatJalali(i.dueDate, false)} · مانده: {formatMoney(Math.max(0, i.amountRial - i.paidRial), currency)}
                            </div>
                          </div>
                          {smsOn && (
                            <Button
                              variant="glass"
                              size="sm"
                              icon={<Send className="h-3.5 w-3.5" />}
                              onClick={() =>
                                setSmsModal({
                                  templateKey: 'installment_due_soon',
                                  entityType: 'installment',
                                  entityId: i.id,
                                  recipientPhone: i.partyMobile || '',
                                  label: `قسط ${i.sequenceNo} قرارداد ${i.planNumber}`,
                                  customMessage: '',
                                })
                              }
                            >
                              یادآور
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}
            </div>
          </div>
        )}

        {tab === 'templates' && (
          <Card>
            <CardHeader
              title="قالب‌های پیامک یادآور (فارسی)"
              subtitle={`سرویس‌دهنده فعال: ${providerInfo.provider === 'log' ? 'ثبت فقط در گزارش (آفلاین)' : providerInfo.provider} — متغیرهای قابل استفاده: {name}، {amount}، {dueDate}، {checkNumber}، {planNumber}، {shopName}`}
            />
            <div className="space-y-4">
              {templates.map((tpl) => (
                <div key={tpl.id} className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface-subtle)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm">{tpl.title}</div>
                    <Badge tone="neutral">{tpl.key}</Badge>
                  </div>
                  <Textarea
                    rows={3}
                    value={draftBodies[tpl.id] ?? tpl.body}
                    onChange={(e) => setDraftBodies((prev) => ({ ...prev, [tpl.id]: e.target.value }))}
                    disabled={!canEditTemplates}
                  />
                  {canEditTemplates && (
                    <div className="flex justify-end">
                      <Button
                        variant="filled"
                        size="sm"
                        loading={savingTplId === tpl.id}
                        icon={<Save className="h-3.5 w-3.5" />}
                        onClick={() => void handleSaveTemplate(tpl)}
                      >
                        ذخیره قالب
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}

        {tab === 'logs' && (
          <Card>
            <CardHeader
              title="گزارش پیامک‌های ثبت‌شده"
              subtitle="در حالت log-only پیامک‌ها بدون ارسال اینترنتی در این جدول و کنسول سرور ذخیره می‌شوند"
            />
            {smsLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--lg-muted)]">هنوز پیامکی ثبت نشده است.</div>
            ) : (
              <div className="divide-y divide-[var(--lg-separator)]">
                {smsLogs.map((l) => (
                  <div key={l.id} className="py-3 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold" dir="ltr">{l.recipientPhone}</span>
                        {l.partyName && <span className="text-[var(--lg-muted)]">({l.partyName})</span>}
                        <Badge tone={l.status === 'sent' ? 'success' : l.status === 'failed' ? 'danger' : 'accent'}>
                          {l.status === 'logged' ? 'ثبت‌شده (log)' : l.status === 'sent' ? 'ارسال‌شده' : 'ناموفق'}
                        </Badge>
                      </div>
                      <span className="text-[12px] text-[var(--lg-muted)] tabular-nums">
                        {formatJalali(l.createdAt, true)}
                      </span>
                    </div>
                    <div className="text-[var(--lg-foreground)]">{l.messageBody}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>

      {/* Send SMS Modal */}
      <Modal
        open={Boolean(smsModal)}
        onOpenChange={(o) => {
          if (!o) setSmsModal(null);
        }}
        title={smsModal ? `ارسال یادآور پیامکی — ${smsModal.label}` : ''}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="glass" onClick={() => setSmsModal(null)}>انصراف</Button>
            <Button variant="filled" loading={sendingSms} icon={<Send className="h-4 w-4" />} onClick={() => void handleSendSms()}>
              ثبت و ارسال
            </Button>
          </div>
        }
      >
        {smsModal && (
          <div className="w-full max-w-md space-y-3">
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--lg-muted)]">شماره موبایل گیرنده *</div>
              <Input
                value={smsModal.recipientPhone}
                onValueChange={(v) => setSmsModal({ ...smsModal, recipientPhone: v })}
                dir="ltr"
                className="text-right tabular-nums"
              />
            </div>
            <Textarea
              label="متن دلخواه (در صورت خالی بودن، از قالب آماده استفاده می‌شود)"
              rows={3}
              value={smsModal.customMessage}
              onChange={(e) => setSmsModal({ ...smsModal, customMessage: e.target.value })}
            />
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}
