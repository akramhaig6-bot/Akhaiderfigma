import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Filter,
  MessageSquarePlus,
  Send,
  Tag,
  UserCheck,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  auditFirstMessagePolicy,
  computeSlaStatus,
  CRM_PIPELINE_STAGES,
  type CrmStageId,
} from '../../../engine/operationsLogic';
import type { InboxThread, TelegramAccount } from '../../../types/omni';

interface CrmMetaRow {
  thread_id: string;
  deal_stage: CrmStageId;
  deal_value: number;
  assignee_name: string | null;
  inbox_state: 'open' | 'snoozed' | 'done' | 'archived';
  snooze_until: string | null;
  source_campaign: string | null;
  tags: string[];
  sla_minutes: number;
}

interface OperatorOption {
  userId: string;
  displayName: string;
  email: string;
  roleSlug: string;
}

interface InboxCrmPipelinePanelProps {
  threads: InboxThread[];
  accounts?: TelegramAccount[];
  onRefreshState: () => Promise<void>;
  onSelectThread?: (threadId: string) => void;
}

const INBOX_STATE_LABELS: Record<string, string> = {
  open: 'مفتوح',
  snoozed: 'مؤجل',
  done: 'منجز',
  archived: 'مؤرشف',
};

export const InboxCrmPipelinePanel: React.FC<InboxCrmPipelinePanelProps> = ({
  threads,
  accounts = [],
  onRefreshState,
  onSelectThread,
}) => {
  const [metaRows, setMetaRows] = useState<CrmMetaRow[]>([]);
  const [operators, setOperators] = useState<OperatorOption[]>([]);
  const [smartView, setSmartView] = useState<'all' | 'needs_reply' | 'waiting_reply' | 'unread' | 'snoozed' | 'done'>('all');
  const [editingThreadId, setEditingThreadId] = useState('');
  const [dealValueDraft, setDealValueDraft] = useState(0);
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [snoozeDraft, setSnoozeDraft] = useState('');
  const [slaMinutesDraft, setSlaMinutesDraft] = useState(60);
  const [notice, setNotice] = useState('');
  const [apiError, setApiError] = useState('');
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatAccountId, setNewChatAccountId] = useState('');
  const [newChatPeer, setNewChatPeer] = useState('');
  const [newChatText, setNewChatText] = useState('');
  const [newChatBusy, setNewChatBusy] = useState(false);
  const [newChatError, setNewChatError] = useState('');

  const connectedAccounts = useMemo(() => accounts.filter((a) => Boolean(a.hasConnectedSession)), [accounts]);

  const load = useCallback(async () => {
    setApiError('');
    try {
      const [metaRes, opsRes] = await Promise.all([
        apiFetch('/api/ops/inbox/crm-meta'),
        apiFetch('/api/ops/inbox/operators'),
      ]);
      if (!metaRes.ok) {
        const d = await metaRes.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تحميل بيانات CRM.');
      }
      setMetaRows((await metaRes.json()).meta ?? []);
      if (opsRes.ok) {
        setOperators((await opsRes.json()).operators ?? []);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'تعذر الاتصال بخادم CRM.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const metaByThread = useMemo(() => {
    const map = new Map<string, CrmMetaRow>();
    for (const r of metaRows) map.set(r.thread_id, r);
    return map;
  }, [metaRows]);

  const enrichedThreads = useMemo(() => {
    const nowMs = Date.now();
    return threads.map((t) => {
      const meta = metaByThread.get(t.id);
      const lastMsg = t.messages[t.messages.length - 1];
      const lastSender = lastMsg?.sender;
      const inboxState = meta?.inbox_state ?? 'open';
      const snoozeUntil = meta?.snooze_until ?? '';
      const isActivelySnoozed =
        inboxState === 'snoozed' && (!snoozeUntil || Date.parse(snoozeUntil) > nowMs);
      const slaMinutes = Number(meta?.sla_minutes ?? 60) || 60;
      const dealStage = (meta?.deal_stage ??
        (t.status === 'converted' ? 'won' : t.status === 'replied' ? 'replied' : 'new')) as CrmStageId;
      const sla = computeSlaStatus({
        updatedAtIso: lastMsg?.timestamp ?? null,
        slaMinutes,
        inboxState,
        dealStage,
        hasUnread: t.unreadCount > 0 || lastSender === 'lead',
        nowMs,
      });
      return {
        thread: t,
        stage: (meta?.deal_stage ??
          (t.status === 'converted' ? 'won' : t.status === 'replied' ? 'replied' : 'new')) as CrmStageId,
        dealValue: Number(meta?.deal_value ?? 0),
        assigneeName: meta?.assignee_name ?? '',
        inboxState,
        snoozeUntil,
        isActivelySnoozed,
        slaMinutes,
        sla,
        tags: Array.isArray(meta?.tags) ? meta.tags : [],
        needsReply: lastSender === 'lead',
        waitingReply: lastSender === 'account',
      };
    });
  }, [threads, metaByThread]);

  const smartCounts = useMemo(
    () => ({
      all: enrichedThreads.length,
      needs_reply: enrichedThreads.filter((e) => e.needsReply && e.inboxState === 'open').length,
      waiting_reply: enrichedThreads.filter((e) => e.waitingReply && e.inboxState === 'open').length,
      unread: enrichedThreads.filter(
        (e) =>
          e.thread.unreadCount > 0 &&
          e.inboxState !== 'done' &&
          e.inboxState !== 'archived' &&
          !e.isActivelySnoozed
      ).length,
      snoozed: enrichedThreads.filter((e) => e.inboxState === 'snoozed').length,
      done: enrichedThreads.filter((e) => e.inboxState === 'done').length,
    }),
    [enrichedThreads]
  );

  const visibleThreads = useMemo(() => {
    return enrichedThreads.filter((e) => {
      if (smartView === 'needs_reply') return e.needsReply && e.inboxState === 'open';
      if (smartView === 'waiting_reply') return e.waitingReply && e.inboxState === 'open';
      if (smartView === 'unread') {
        return (
          e.thread.unreadCount > 0 &&
          e.inboxState !== 'done' &&
          e.inboxState !== 'archived' &&
          !e.isActivelySnoozed
        );
      }
      if (smartView === 'snoozed') return e.inboxState === 'snoozed';
      if (smartView === 'done') return e.inboxState === 'done';
      return true;
    });
  }, [enrichedThreads, smartView]);

  const updateMeta = async (threadId: string, patch: Record<string, unknown>, toastMsg?: string) => {
    setApiError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/ops/inbox/crm-meta/${threadId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(d.error || 'تعذر تحديث بيانات CRM.');
      }
      setMetaRows(d.meta ?? []);
      if (toastMsg) setNotice(toastMsg);
      await onRefreshState();
      return true;
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'فشل الاتصال أثناء حفظ CRM.');
      return false;
    }
  };

  const openEditor = (item: (typeof enrichedThreads)[number]) => {
    setEditingThreadId(item.thread.id);
    setDealValueDraft(item.dealValue);
    setAssigneeDraft(item.assigneeName);
    setTagsDraft(item.tags.join(', '));
    setSnoozeDraft(item.snoozeUntil);
    setSlaMinutesDraft(item.slaMinutes);
  };

  const renderSlaBadge = (sla: ReturnType<typeof computeSlaStatus>) => {
    if (sla.status === 'closed' || sla.status === 'ok') return null;
    if (sla.status === 'breached') {
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
          <AlertTriangle className="w-2.5 h-2.5" />
          تجاوز SLA
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
        <Clock className="w-2.5 h-2.5" />
        متبقي {sla.remainingMinutes}د
      </span>
    );
  };

  const newChatPolicy = newChatText.trim() ? auditFirstMessagePolicy(newChatText) : null;
  const totalPipelineValue = enrichedThreads.reduce((s, e) => s + e.dealValue, 0);
  const wonValue = enrichedThreads.filter((e) => e.stage === 'won').reduce((s, e) => s + e.dealValue, 0);

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Briefcase className="w-4 h-4 text-sky-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">خط المبيعات (CRM Kanban) والعروض الذكية لصندوق الوارد</h3>
            <p className="text-[11px] text-slate-500">
              تنظيم المحادثات عبر 8 مراحل بيعية، تتبع قيمة الصفقات والتعيين والتأجيل واتفاقية SLA
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
            إجمالي الخط: <span className="font-mono-tabular font-semibold">${totalPipelineValue.toLocaleString('en-US')}</span>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold">
            الصفقات الناجحة: <span className="font-mono-tabular">${wonValue.toLocaleString('en-US')}</span>
          </span>
          <button
            type="button"
            onClick={() => setNewChatOpen((v) => !v)}
            className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold flex items-center gap-1.5"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            بدء محادثة جديدة
          </button>
          <div className="flex p-0.5 rounded-lg bg-slate-100">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`px-2.5 py-1 rounded-md font-semibold ${viewMode === 'kanban' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              كانبان
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1 rounded-md font-semibold ${viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              جدول
            </button>
          </div>
        </div>
      </div>

      {newChatOpen && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setNewChatError('');
            const effectiveAcc = newChatAccountId || connectedAccounts[0]?.id || '';
            if (!effectiveAcc) {
              setNewChatError('اربط حساب MTProto متصلاً أولاً من مركز الحسابات لإرسال محادثة جديدة.');
              return;
            }
            if (!newChatPeer.trim() || !newChatText.trim()) {
              setNewChatError('أدخل معرف المستلم (@username أو userId) ونص الرسالة.');
              return;
            }
            setNewChatBusy(true);
            try {
              const r = await apiFetch('/api/inbox/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accountId: effectiveAcc, peerId: newChatPeer.trim(), text: newChatText.trim() }),
              });
              const d = await r.json();
              if (!r.ok) {
                setNewChatError(d.error || 'تعذر بدء المحادثة.');
                return;
              }
              setNewChatPeer('');
              setNewChatText('');
              setNewChatOpen(false);
              setNotice('تم إرسال الرسالة وإضافة المحادثة إلى صندوق الوارد.');
              await onRefreshState();
            } finally {
              setNewChatBusy(false);
            }
          }}
          className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-2.5 text-xs"
        >
          <div className="font-bold text-slate-900">إرسال رسالة مباشرة وبدء محادثة جديدة</div>
          {newChatError && <div className="text-rose-700 font-medium">{newChatError}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={newChatAccountId || connectedAccounts[0]?.id || ''}
              onChange={(e) => setNewChatAccountId(e.target.value)}
              className="h-9 px-2 rounded-lg border border-slate-300 bg-white"
            >
              {connectedAccounts.length === 0 ? (
                <option value="">لا يوجد حساب MTProto متصل</option>
              ) : (
                connectedAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName} ({acc.phone})
                  </option>
                ))
              )}
            </select>
            <input
              placeholder="@username أو رقم المستخدم"
              value={newChatPeer}
              onChange={(e) => setNewChatPeer(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
            />
            <input
              placeholder="نص الرسالة الأولى"
              value={newChatText}
              onChange={(e) => setNewChatText(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
            />
          </div>
          {newChatPolicy && !newChatPolicy.passed && (
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 space-y-0.5">
              <div className="font-semibold">
                تحذير سياسة الرسالة الأولى ({newChatPolicy.score}/100):
              </div>
              {newChatPolicy.warnings.map((w) => (
                <div key={w}>• {w}</div>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={newChatBusy}
              className="h-9 px-4 rounded-lg bg-slate-900 text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {newChatBusy ? 'جاري الإرسال...' : 'إرسال وفتح المحادثة'}
            </button>
            <button
              type="button"
              onClick={() => setNewChatOpen(false)}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {apiError && (
        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {apiError}
        </div>
      )}
      {notice && (
        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Smart Inbox Views */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Filter className="w-3.5 h-3.5 text-slate-400 ms-1" />
        {(
          [
            ['all', 'الكل'],
            ['needs_reply', 'يحتاج إلى رد'],
            ['waiting_reply', 'ينتظر الرد'],
            ['unread', 'غير مقروء'],
            ['snoozed', 'مؤجل'],
            ['done', 'منجز'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSmartView(id)}
            className={`min-h-[32px] px-3 rounded-lg border font-medium transition-colors ${
              smartView === id
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label} ({smartCounts[id]})
          </button>
        ))}
      </div>

      {/* Pipeline View */}
      {viewMode === 'kanban' ? (
        <div className="overflow-x-auto pb-2">
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2.5 min-w-[920px]">
            {CRM_PIPELINE_STAGES.map((stage) => {
              const items = visibleThreads.filter((e) => e.stage === stage.id);
              const stageSum = items.reduce((s, x) => s + x.dealValue, 0);
              return (
                <div key={stage.id} className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2 min-h-[150px]">
                  <div className="flex items-center justify-between gap-1 border-b border-slate-200 pb-1.5">
                    <span className="text-[11px] font-bold text-slate-800">{stage.labelAr}</span>
                    <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                      {items.length}
                    </span>
                  </div>
                  {stageSum > 0 && (
                    <div className="text-[10px] font-mono-tabular text-emerald-700 font-semibold">
                      ${stageSum.toLocaleString('en-US')}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {items.length === 0 ? (
                      <div className="text-[10px] text-slate-400 text-center py-4">فارغة</div>
                    ) : (
                      items.map((item) => (
                        <div key={item.thread.id} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => onSelectThread?.(item.thread.id)}
                            className="w-full text-right font-semibold text-slate-900 hover:text-sky-700 truncate flex items-center justify-between gap-1"
                          >
                            <span className="truncate">{item.thread.leadName}</span>
                            {onSelectThread && <ExternalLink className="w-2.5 h-2.5 text-slate-400 shrink-0" />}
                          </button>
                          <div className="flex flex-wrap items-center gap-1">
                            {renderSlaBadge(item.sla)}
                          </div>
                          {item.dealValue > 0 && (
                            <div className="text-[10px] font-mono-tabular text-emerald-700 flex items-center gap-0.5">
                              <DollarSign className="w-3 h-3" />
                              {item.dealValue}
                            </div>
                          )}
                          {item.assigneeName && (
                            <div className="text-[10px] text-slate-500 flex items-center gap-0.5 truncate">
                              <UserCheck className="w-3 h-3" />
                              {item.assigneeName}
                            </div>
                          )}
                          <select
                            aria-label={`نقل مرحلة ${item.thread.leadName}`}
                            value={item.stage}
                            onChange={(e) =>
                              void updateMeta(
                                item.thread.id,
                                { dealStage: e.target.value },
                                `نُقلت «${item.thread.leadName}» إلى مرحلة جديدة.`
                              )
                            }
                            className="w-full h-7 px-1 border border-slate-200 rounded text-[10px] bg-slate-50"
                          >
                            {CRM_PIPELINE_STAGES.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.labelAr}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center justify-between gap-1 pt-0.5">
                            <button
                              type="button"
                              onClick={() => openEditor(item)}
                              className="text-[10px] text-sky-700 hover:underline font-semibold"
                            >
                              تعديل CRM
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void updateMeta(
                                  item.thread.id,
                                  { inboxState: item.inboxState === 'done' ? 'open' : 'done' },
                                  item.inboxState === 'done' ? 'أُعيد فتح المحادثة.' : 'تم التمييز كمنجز.'
                                )
                              }
                              aria-label="إنجاز أو إعادة فتح"
                              className={
                                item.inboxState === 'done'
                                  ? 'text-emerald-600'
                                  : 'text-slate-400 hover:text-emerald-600'
                              }
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3">العميل</th>
                <th className="py-2 px-3">المرحلة</th>
                <th className="py-2 px-3">قيمة الصفقة</th>
                <th className="py-2 px-3">المعيَّن إليه</th>
                <th className="py-2 px-3">حالة الوارد / SLA</th>
                <th className="py-2 px-3">الوسوم</th>
                <th className="py-2 px-3">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleThreads.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-5 text-center text-slate-500">
                    لا توجد محادثات ضمن هذا العرض.
                  </td>
                </tr>
              ) : (
                visibleThreads.map((item) => (
                  <tr key={item.thread.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-semibold text-slate-900">
                      <button
                        type="button"
                        onClick={() => onSelectThread?.(item.thread.id)}
                        className="hover:text-sky-700 hover:underline text-right"
                      >
                        {item.thread.leadName}
                      </button>
                    </td>
                    <td className="py-2 px-3">
                      <select
                        value={item.stage}
                        onChange={(e) => void updateMeta(item.thread.id, { dealStage: e.target.value })}
                        className="h-8 px-2 border border-slate-200 rounded bg-white text-xs"
                      >
                        {CRM_PIPELINE_STAGES.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.labelAr}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 px-3 font-mono-tabular">${item.dealValue}</td>
                    <td className="py-2 px-3">{item.assigneeName || 'غير معيّن'}</td>
                    <td className="py-2 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{INBOX_STATE_LABELS[item.inboxState] ?? item.inboxState}</span>
                        {renderSlaBadge(item.sla)}
                      </div>
                    </td>
                    <td className="py-2 px-3">{item.tags.join(', ') || '—'}</td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        {onSelectThread && (
                          <button
                            type="button"
                            onClick={() => onSelectThread(item.thread.id)}
                            className="text-sky-700 hover:underline font-semibold"
                          >
                            فتح
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="text-slate-700 hover:underline font-semibold"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void updateMeta(
                              item.thread.id,
                              { inboxState: item.inboxState === 'done' ? 'open' : 'done' },
                              item.inboxState === 'done' ? 'أُعيد فتح المحادثة.' : 'تم التمييز كمنجز.'
                            )
                          }
                          className={
                            item.inboxState === 'done'
                              ? 'text-amber-700 hover:underline font-semibold'
                              : 'text-emerald-700 hover:underline font-semibold'
                          }
                        >
                          {item.inboxState === 'done' ? 'إعادة فتح' : 'منجز'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline CRM Meta Editor */}
      {editingThreadId && (
        <div className="p-4 rounded-xl bg-sky-50/70 border border-sky-200 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-900 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-sky-600" />
              تحديث بيانات الصفقة والمحادثة ({threads.find((t) => t.id === editingThreadId)?.leadName})
            </span>
            <button
              type="button"
              onClick={() => setEditingThreadId('')}
              className="text-slate-500 hover:text-slate-900"
            >
              إغلاق
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            <div>
              <label className="block text-[10px] text-slate-600 mb-0.5">قيمة الصفقة ($)</label>
              <input
                type="number"
                min={0}
                placeholder="0"
                value={dealValueDraft || ''}
                onChange={(e) => setDealValueDraft(Number(e.target.value) || 0)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-600 mb-0.5">المشغّل المعيّن</label>
              {operators.length > 0 ? (
                <select
                  value={assigneeDraft}
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">غير معيّن</option>
                  {operators.map((op) => (
                    <option key={op.userId} value={op.displayName}>
                      {op.displayName} ({op.roleSlug})
                    </option>
                  ))}
                  {assigneeDraft && !operators.some((op) => op.displayName === assigneeDraft) && (
                    <option value={assigneeDraft}>{assigneeDraft}</option>
                  )}
                </select>
              ) : (
                <input
                  type="text"
                  placeholder="اسم المشغل"
                  value={assigneeDraft}
                  onChange={(e) => setAssigneeDraft(e.target.value)}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
                />
              )}
            </div>
            <div>
              <label className="block text-[10px] text-slate-600 mb-0.5">وسوم (مفصولة بفاصلة)</label>
              <input
                type="text"
                placeholder="مهم، عاجل"
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-600 mb-0.5">اتفاقية الرد SLA (دقيقة)</label>
              <input
                type="number"
                min={5}
                max={10080}
                value={slaMinutesDraft}
                onChange={(e) => setSlaMinutesDraft(Math.max(5, Number(e.target.value) || 60))}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-600 mb-0.5">تأجيل حتى (اختياري)</label>
              <input
                type="datetime-local"
                aria-label="تأجيل حتى"
                value={snoozeDraft}
                onChange={(e) => setSnoozeDraft(e.target.value)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                const existing = metaByThread.get(editingThreadId);
                const prevState = existing?.inbox_state ?? 'open';
                const nextState = snoozeDraft
                  ? 'snoozed'
                  : prevState === 'snoozed'
                  ? 'open'
                  : prevState;
                const ok = await updateMeta(
                  editingThreadId,
                  {
                    dealValue: dealValueDraft,
                    assigneeName: assigneeDraft.trim() || null,
                    tags: tagsDraft.split(',').map((t) => t.trim()).filter(Boolean),
                    snoozeUntil: snoozeDraft || null,
                    slaMinutes: slaMinutesDraft,
                    inboxState: nextState,
                  },
                  'تم تحديث تفاصيل CRM بنجاح.'
                );
                if (ok) setEditingThreadId('');
              }}
              className="h-9 px-4 rounded-lg bg-slate-900 text-white font-semibold"
            >
              حفظ التغييرات
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await updateMeta(
                  editingThreadId,
                  {
                    inboxState: 'snoozed',
                    snoozeUntil: new Date(Date.now() + 86400_000).toISOString().slice(0, 16),
                  },
                  'تم تأجيل المحادثة 24 ساعة.'
                );
                if (ok) setEditingThreadId('');
              }}
              className="h-9 px-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-semibold flex items-center gap-1"
            >
              <Clock className="w-3.5 h-3.5" />
              تأجيل 24 ساعة
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
