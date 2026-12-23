import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Forward,
  Inbox,
  MessageSquarePlus,
  Paperclip,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  Send,
  ShieldBan,
  Sparkles,
} from 'lucide-react';
import { resolveSpintax } from '../../engine/omniLogic';
import {
  auditFirstMessagePolicy,
  estimateSpintaxVariations,
} from '../../engine/operationsLogic';
import { OutreachCrmExtensionsPanel } from './ops/OutreachCrmExtensionsPanel';
import { InboxCrmPipelinePanel } from './ops/InboxCrmPipelinePanel';
import type {
  AudienceLead,
  AutoResponderRule,
  BotTokenSummary,
  FollowUpRule,
  FollowUpStep,
  InboxThread,
  TelegramAccount,
} from '../../types/omni';
import { apiFetch } from '../../lib/apiClient';

interface OutreachInboxViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  botTokens: BotTokenSummary[];
  leads: AudienceLead[];
  threads: InboxThread[];
  followUpRule: FollowUpRule;
  autoResponderRule: AutoResponderRule;
  stagedLeadIds?: string[] | null;
  onClearStagedLeads?: () => void;
  onRefreshState: () => Promise<void>;
}

interface QuickTemplate {
  id: string;
  name: string;
  category: string;
  body: string;
}

interface DryRunPreview {
  eligibleCount: number;
  willSendCount: number;
  truncatedCount: number;
  skippedBlacklisted: number;
  skippedInvalid: number;
  eligibleWorkersCount: number;
  estimatedMinutes: number;
  killSwitchActive?: boolean;
}

const DEFAULT_STEPS: FollowUpStep[] = [
  { delayHours: 24, message: '' },
  { delayHours: 48, message: '' },
  { delayHours: 72, message: '' },
  { delayHours: 120, message: '' },
  { delayHours: 168, message: '' },
];

export const OutreachInboxView: React.FC<OutreachInboxViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  botTokens,
  leads,
  threads,
  followUpRule,
  autoResponderRule,
  stagedLeadIds,
  onClearStagedLeads,
  onRefreshState,
}) => {
  const connectedAccounts = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);
  const dmQueue = useMemo(() => leads.filter((l) => l.inDmFallbackQueue), [leads]);
  const inboxTopRef = useRef<HTMLDivElement | null>(null);

  // 8.1 Real DM Campaigns + Spintax + Forward + Neurocommenting
  const [spintaxTemplate, setSpintaxTemplate] = useState(
    '{مرحباً|أهلاً بك|تحية طيبة} {الاسم}، نود مشاركتك تفاصيل المبادرة.'
  );
  const [spintaxTopic, setSpintaxTopic] = useState('');
  const [senderAccId, setSenderAccId] = useState('');
  const [senderMode, setSenderMode] = useState<'single' | 'rotation'>('single');
  const [recipientSource, setRecipientSource] = useState<'staged' | 'dmFallback' | 'allLeads'>(
    stagedLeadIds && stagedLeadIds.length > 0 ? 'staged' : 'dmFallback'
  );
  const [bypassTrustGate, setBypassTrustGate] = useState(false);
  const [aiSpintaxLoading, setAiSpintaxLoading] = useState(false);
  const [aiSpintaxError, setAiSpintaxError] = useState('');
  const [useForward, setUseForward] = useState(false);
  const [forwardChannel, setForwardChannel] = useState('');
  const [forwardMsgId, setForwardMsgId] = useState('');
  const [forwardWithText, setForwardWithText] = useState(false);
  const [dmBusy, setDmBusy] = useState(false);
  const [dmStatus, setDmStatus] = useState('');
  const [dmError, setDmError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<DryRunPreview | null>(null);

  // AI Neurocommenting (8.1)
  const [neuroAccId, setNeuroAccId] = useState('');
  const [neuroChannel, setNeuroChannel] = useState('');
  const [neuroMsgId, setNeuroMsgId] = useState('');
  const [neuroUseAi, setNeuroUseAi] = useState(true);
  const [neuroTemplate, setNeuroTemplate] = useState('');
  const [neuroBusy, setNeuroBusy] = useState(false);
  const [neuroMsg, setNeuroMsg] = useState('');
  const [neuroErr, setNeuroErr] = useState('');

  // 8.2 Persisted Multi-Step Follow-up sequence (up to 5 steps) + Gemini Auto-Responder
  const [seqEnabled, setSeqEnabled] = useState(followUpRule.enabled);
  const [steps, setSteps] = useState<FollowUpStep[]>(DEFAULT_STEPS);
  const [stopOnReply, setStopOnReply] = useState(followUpRule.stopOnReply !== false);
  const [stopOnOptOut, setStopOnOptOut] = useState(followUpRule.stopOnOptOut !== false);
  const [stopOnCrmClosed, setStopOnCrmClosed] = useState(followUpRule.stopOnCrmClosed !== false);
  const [perAccountDailyCap, setPerAccountDailyCap] = useState(followUpRule.perAccountDailyCap ?? 15);
  const [seqSaving, setSeqSaving] = useState(false);
  const [seqSaved, setSeqSaved] = useState('');
  const [seqError, setSeqError] = useState('');

  const [arEnabled, setArEnabled] = useState(autoResponderRule.enabled);
  const [arContext, setArContext] = useState(autoResponderRule.promptContext);
  const [arMaxReplies, setArMaxReplies] = useState(autoResponderRule.maxRepliesPerThread ?? 2);
  const [arCooldownMin, setArCooldownMin] = useState(autoResponderRule.cooldownMinutes ?? 10);
  const [arSaving, setArSaving] = useState(false);
  const [arMsg, setArMsg] = useState('');
  const [arErr, setArErr] = useState('');

  useEffect(() => {
    if (stagedLeadIds && stagedLeadIds.length > 0) {
      setRecipientSource('staged');
    }
  }, [stagedLeadIds]);

  useEffect(() => {
    setSeqEnabled(followUpRule.enabled);
    setStopOnReply(followUpRule.stopOnReply !== false);
    setStopOnOptOut(followUpRule.stopOnOptOut !== false);
    setStopOnCrmClosed(followUpRule.stopOnCrmClosed !== false);
    setPerAccountDailyCap(followUpRule.perAccountDailyCap ?? 15);
    const incoming =
      followUpRule.steps && followUpRule.steps.length > 0
        ? followUpRule.steps
        : followUpRule.message
        ? [{ delayHours: followUpRule.delayHours || 24, message: followUpRule.message }]
        : [];
    setSteps([
      incoming[0] ?? { delayHours: 24, message: '' },
      incoming[1] ?? { delayHours: 48, message: '' },
      incoming[2] ?? { delayHours: 72, message: '' },
      incoming[3] ?? { delayHours: 120, message: '' },
      incoming[4] ?? { delayHours: 168, message: '' },
    ]);
  }, [followUpRule]);

  useEffect(() => {
    setArEnabled(autoResponderRule.enabled);
    setArContext(autoResponderRule.promptContext);
    setArMaxReplies(autoResponderRule.maxRepliesPerThread ?? 2);
    setArCooldownMin(autoResponderRule.cooldownMinutes ?? 10);
  }, [autoResponderRule]);

  // 13.1 Real Unified Inbox + Per-Thread Drafts + Dirty-Guarded Notes + Snippets + Blacklist Scope
  const [activeThreadId, setActiveThreadId] = useState(threads[0]?.id ?? '');
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<'all' | 'new' | 'replied' | 'converted'>('all');
  const [notesDraft, setNotesDraft] = useState('');
  const [notesDirty, setNotesDirty] = useState(false);
  const [notesSaving, setNotesSaving] = useState(false);
  const [crmNotice, setCrmNotice] = useState('');
  const [crmErr, setCrmErr] = useState('');
  const [blacklistScope, setBlacklistScope] = useState<'dm' | 'global'>('dm');
  const [syncTargetId, setSyncTargetId] = useState('');
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [syncErr, setSyncErr] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingReply, setSendingReply] = useState(false);
  const [sendReplyErr, setSendReplyErr] = useState('');
  const [aiReplyLoading, setAiReplyLoading] = useState(false);
  const [aiReplyError, setAiReplyError] = useState('');
  const [quickTemplates, setQuickTemplates] = useState<QuickTemplate[]>([]);

  useEffect(() => {
    if (subModule !== 'unified-inbox') return;
    let active = true;
    void apiFetch('/api/ops/messaging/templates')
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((d) => {
        if (active) setQuickTemplates(d.templates ?? []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [subModule]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return threads.filter((t) => {
      if (threadFilter !== 'all' && t.status !== threadFilter) return false;
      if (!q) return true;
      return (
        t.leadName.toLowerCase().includes(q) ||
        t.leadUsername.toLowerCase().includes(q) ||
        t.accountPhone.toLowerCase().includes(q) ||
        (t.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [threads, threadSearch, threadFilter]);

  const activeThread = filteredThreads.find((t) => t.id === activeThreadId) ?? filteredThreads[0] ?? threads[0];
  const currentReplyText = activeThread ? replyDrafts[activeThread.id] ?? '' : '';
  const setCurrentReplyText = (val: string) => {
    if (!activeThread) return;
    setReplyDrafts((prev) => ({ ...prev, [activeThread.id]: val }));
  };

  // Reset notes draft ONLY when switching threads (never overwrite unsaved edits on polling!)
  useEffect(() => {
    setNotesDraft(activeThread?.notes ?? '');
    setNotesDirty(false);
    setCrmNotice('');
    setCrmErr('');
  }, [activeThread?.id]);

  // Update notesDraft from server only when not dirty
  useEffect(() => {
    if (!notesDirty) {
      setNotesDraft(activeThread?.notes ?? '');
    }
  }, [activeThread?.notes, notesDirty]);

  const effectiveSenderId = senderAccId || connectedAccounts[0]?.id || '';
  const effectiveNeuroAccId = neuroAccId || connectedAccounts[0]?.id || '';
  const allSyncSources = useMemo(
    () => [
      ...connectedAccounts.map((a) => ({
        id: a.id,
        kind: 'mtproto' as const,
        label: `${a.displayName} (${a.phone})`,
      })),
      ...botTokens.map((b) => ({
        id: b.id,
        kind: 'bot' as const,
        label: `بوت ${b.botName} (${b.botUsername})`,
      })),
    ],
    [connectedAccounts, botTokens]
  );
  const effectiveSyncId = syncTargetId || allSyncSources[0]?.id || '';

  const dmComposerAudit = useMemo(
    () => (spintaxTemplate.trim() ? auditFirstMessagePolicy(spintaxTemplate) : null),
    [spintaxTemplate]
  );
  const dmSpintaxCount = useMemo(
    () => (spintaxTemplate.trim() ? estimateSpintaxVariations(spintaxTemplate) : 0),
    [spintaxTemplate]
  );

  const resolvedTargetIds = useMemo(() => {
    if (recipientSource === 'staged') return stagedLeadIds ?? [];
    if (recipientSource === 'dmFallback') return dmQueue.map((l) => l.id);
    return leads.map((l) => l.id);
  }, [recipientSource, stagedLeadIds, dmQueue, leads]);

  const forwardInvalid = useForward && (!forwardChannel.trim() || !(Number(forwardMsgId) > 0));
  const composerEmpty = !useForward && !spintaxTemplate.trim();

  const buildCampaignPayload = (dryRun: boolean) => ({
    kind: 'dm_outreach' as const,
    spintaxTemplate,
    forwardFromChannel: useForward ? forwardChannel.trim() : undefined,
    forwardMsgId: useForward && forwardMsgId ? Number(forwardMsgId) : undefined,
    forwardWithText: useForward ? forwardWithText : undefined,
    leadIds: resolvedTargetIds,
    selectedAccountIds: senderMode === 'single' && effectiveSenderId ? [effectiveSenderId] : undefined,
    algorithm: 'weighted-health' as const,
    bypassTrustGate,
    dryRun,
  });

  const handleOpenPreview = async () => {
    if (resolvedTargetIds.length === 0) {
      setDmError('لا يوجد مستلمون ضمن المصدر المحدد.');
      return;
    }
    if (forwardInvalid) {
      setDmError('يرجى إدخال معرف القناة المصدر ورقم المنشور الصحيح.');
      return;
    }
    setDmBusy(true);
    setDmError('');
    setDmStatus('');
    try {
      const res = await apiFetch('/api/campaigns/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildCampaignPayload(true)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تجهيز معاينة الحملة.');
      setPreviewData(data);
      setPreviewOpen(true);
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'فشل تجهيز المعاينة.');
    } finally {
      setDmBusy(false);
    }
  };

  const handleConfirmLaunch = async () => {
    setDmBusy(true);
    setDmError('');
    setDmStatus('');
    try {
      const res = await apiFetch('/api/campaigns/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildCampaignPayload(false)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إطلاق حملة DM.');
      setPreviewOpen(false);
      setPreviewData(null);
      if (recipientSource === 'staged') onClearStagedLeads?.();
      await onRefreshState();
      setDmStatus(
        `تم إطلاق حملة DM لـ ${data.willSendCount ?? resolvedTargetIds.length} عضو` +
          (data.truncatedCount > 0 ? ` (تم اقتطاع ${data.truncatedCount} لحد 200 للحملة)` : '') +
          (data.skippedBlacklisted > 0 ? ` · استبعاد ${data.skippedBlacklisted}` : '')
      );
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'فشل إطلاق الحملة.');
    } finally {
      setDmBusy(false);
    }
  };

  const handleGenerateSpintax = async () => {
    if (!spintaxTopic.trim()) {
      setAiSpintaxError('أدخل موضوع الرسالة أولاً.');
      return;
    }
    setAiSpintaxLoading(true);
    setAiSpintaxError('');
    try {
      const res = await apiFetch('/api/ai/spintax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: spintaxTopic.trim(), tone: 'مهنية ودودة' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر توليد قالب Spintax');
      if (data.spintaxTemplate) setSpintaxTemplate(data.spintaxTemplate);
    } catch (err) {
      setAiSpintaxError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التوليد.');
    } finally {
      setAiSpintaxLoading(false);
    }
  };

  const handleSendRealDm = async (lead: AudienceLead) => {
    if (!effectiveSenderId) {
      setDmError('اختر حساباً متصلاً بجلسة MTProto للإرسال الفعلي.');
      return;
    }
    const peer = lead.username || lead.userId;
    if (!peer) {
      setDmError('لا يمتلك العضو معرفاً قابلاً للمراسلة.');
      return;
    }
    setDmBusy(true);
    setDmError('');
    setDmStatus('');
    try {
      const text = resolveSpintax(spintaxTemplate, { الاسم: lead.displayName }, Date.now() % 7);
      const res = await apiFetch('/api/inbox/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: effectiveSenderId,
          peerId: peer,
          text,
          forwardFromChannel: useForward ? forwardChannel.trim() : undefined,
          forwardMsgId: useForward && forwardMsgId ? Number(forwardMsgId) : undefined,
          forwardWithText: useForward ? forwardWithText : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل الإرسال عبر تيليغرام.');
      await onRefreshState();
      setDmStatus(`تم إرسال الرسالة الفعلية إلى ${lead.displayName} (${peer}).`);
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'تعذر الإرسال.');
    } finally {
      setDmBusy(false);
    }
  };

  const handleSyncInbox = async () => {
    const source = allSyncSources.find((s) => s.id === effectiveSyncId);
    if (!source) {
      setSyncErr('أضف حساب تيليغرام متصل أو توكن بوت أولاً.');
      return;
    }
    setSyncLoading(true);
    setSyncErr('');
    setSyncMsg('');
    try {
      const endpoint = source.kind === 'bot' ? `/api/bots/${source.id}/sync-inbox` : '/api/inbox/sync';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: source.kind === 'bot' ? undefined : JSON.stringify({ accountId: source.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر مزامنة المحادثات.');
      await onRefreshState();
      setSyncMsg(
        `تمت مزامنة الرسائل من ${source.label}` +
          (data.autoRepliedByRuleCount ? ` (+${data.autoRepliedByRuleCount} رد بقواعد)` : '') +
          (data.autoRepliedCount ? ` (+${data.autoRepliedCount} رد بـ Gemini)` : '') +
          (data.optOutCount ? ` (${data.optOutCount} إلغاء اشتراك)` : '')
      );
    } catch (err) {
      setSyncErr(err instanceof Error ? err.message : 'فشلت المزامنة.');
    } finally {
      setSyncLoading(false);
    }
  };

  const handleSuggestReply = async () => {
    if (!activeThread) return;
    setAiReplyLoading(true);
    setAiReplyError('');
    try {
      const res = await apiFetch('/api/ai/inbox-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactName: activeThread.leadName,
          history: activeThread.messages.map((m) => ({ sender: m.sender, text: m.text })),
          objective: 'إجابة مهذبة ومباشرة',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر اقتراح الرد.');
      if (data.suggestedReply) setCurrentReplyText(data.suggestedReply);
    } catch (err) {
      setAiReplyError(err instanceof Error ? err.message : 'خطأ في الاتصال بالذكاء الاصطناعي.');
    } finally {
      setAiReplyLoading(false);
    }
  };

  const handleSendThreadReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !currentReplyText.trim()) return;
    if (!activeThread.accountId || !activeThread.peerId) {
      setSendReplyErr('معرف الحساب أو الطرف المستقبل مفقود في هذه المحادثة.');
      return;
    }
    setSendingReply(true);
    setSendReplyErr('');
    try {
      const res = await apiFetch('/api/inbox/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThread.id,
          accountId: activeThread.accountId,
          peerId: activeThread.peerId,
          text: currentReplyText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إرسال الرد الفعلي.');
      setCurrentReplyText('');
      await onRefreshState();
    } catch (err) {
      setSendReplyErr(err instanceof Error ? err.message : 'فشل الإرسال.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleSelectTemplate = (body: string) => {
    if (subModule === 'unified-inbox' && activeThread) {
      const resolved = resolveSpintax(body, { الاسم: activeThread.leadName }, 1);
      setCurrentReplyText(resolved);
      inboxTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (subModule === 'sequences') {
      setSteps((prev) => prev.map((st, idx) => (idx === 0 ? { ...st, message: body } : st)));
    } else {
      setSpintaxTemplate(body);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">الاستقطاب وصندوق الوارد الموحد</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            حملات Spintax وإعادة التوجيه، التعليق العصبي، تسلسل المتابعة (حتى 5 خطوات)، ومزامنة CRM والرد الآلي
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
          {[
            { id: 'dm-campaigns', label: '8.1 حملات DM والتعليق' },
            { id: 'sequences', label: '8.2 المتابعة والرد الآلي' },
            { id: 'unified-inbox', label: '13.1 صندوق الوارد الموحد' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubModule(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 8.1 DM Campaigns + Forward + Neurocommenting */}
      {subModule === 'dm-campaigns' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">منشئ رسائل Spintax أو إعادة التوجيه</h2>
                {stagedLeadIds && stagedLeadIds.length > 0 && (
                  <div className="flex items-center gap-2 text-xs bg-sky-50 text-sky-900 border border-sky-200 rounded-lg px-3 py-1.5">
                    <span>مستهدفون من المصفاة: {stagedLeadIds.length} عضو</span>
                    {onClearStagedLeads && (
                      <button
                        type="button"
                        onClick={onClearStagedLeads}
                        className="underline font-semibold hover:text-sky-700"
                      >
                        إلغاء التحديد
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1">
                  <label htmlFor="spintax-topic" className="sr-only">
                    موضوع الرسالة
                  </label>
                  <input
                    id="spintax-topic"
                    type="text"
                    placeholder="اكتب هدف الرسالة لتوليد Spintax عبر Gemini..."
                    value={spintaxTopic}
                    onChange={(e) => setSpintaxTopic(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={aiSpintaxLoading}
                  onClick={handleGenerateSpintax}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{aiSpintaxLoading ? 'جاري التوليد...' : 'توليد Spintax بـ AI'}</span>
                </button>
              </div>
              {aiSpintaxError && <div className="text-xs text-rose-700">{aiSpintaxError}</div>}

              {/* Sender Mode & Account */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dm-sender-mode" className="block text-xs font-medium text-slate-700 mb-1">
                    نمط الإرسال
                  </label>
                  <select
                    id="dm-sender-mode"
                    value={senderMode}
                    onChange={(e) => setSenderMode(e.target.value as 'single' | 'rotation')}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="single">حساب محدد فقط</option>
                    <option value="rotation">تدوير ذكي بين الحسابات المؤهلة</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="dm-sender-acc" className="block text-xs font-medium text-slate-700 mb-1">
                    {senderMode === 'single' ? 'حساب الإرسال (MTProto)' : 'الحساب الافتراضي للإرسال الفردي'}
                  </label>
                  <select
                    id="dm-sender-acc"
                    value={effectiveSenderId}
                    onChange={(e) => setSenderAccId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {connectedAccounts.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
                    {connectedAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName} ({a.phone}) — DM: {a.dailyDmsUsed ?? 0}/{a.dailyDmsCap ?? 15}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Explicit Recipient Source Selection */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="font-semibold text-slate-800">مصدر المستلمين للحملة الجماعية:</div>
                <div className="flex flex-wrap gap-3">
                  {stagedLeadIds && stagedLeadIds.length > 0 && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="recipient-source"
                        checked={recipientSource === 'staged'}
                        onChange={() => setRecipientSource('staged')}
                        className="accent-sky-600"
                      />
                      <span>المحددون من المصفاة ({stagedLeadIds.length})</span>
                    </label>
                  )}
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="recipient-source"
                      checked={recipientSource === 'dmFallback'}
                      onChange={() => setRecipientSource('dmFallback')}
                      className="accent-sky-600"
                    />
                    <span>طابور التحويل الخاص ({dmQueue.length})</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="recipient-source"
                      checked={recipientSource === 'allLeads'}
                      onChange={() => setRecipientSource('allLeads')}
                      className="accent-sky-600"
                    />
                    <span>جميع الجمهور المسحوب ({leads.length})</span>
                  </label>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="spintax-editor" className="block text-xs font-medium text-slate-700">
                    نص القالب بصيغة Spintax
                  </label>
                  {spintaxTemplate.trim() && (
                    <span className="text-[11px] text-slate-500 font-mono-tabular">
                      ~{dmSpintaxCount} تركيبة فريدة
                    </span>
                  )}
                </div>
                <textarea
                  id="spintax-editor"
                  rows={3}
                  value={spintaxTemplate}
                  onChange={(e) => setSpintaxTemplate(e.target.value)}
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
                {dmComposerAudit && (
                  <div
                    className={`mt-2 p-2.5 rounded-lg border text-xs space-y-1 ${
                      dmComposerAudit.passed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      {dmComposerAudit.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      مدقق سياسة الرسالة الأولى: {dmComposerAudit.score}/100 ({dmComposerAudit.charCount} حرف ·{' '}
                      {dmComposerAudit.lineCount} أسطر)
                    </div>
                    {dmComposerAudit.warnings.map((w) => (
                      <div key={w}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-3 space-y-3">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useForward}
                    onChange={(e) => setUseForward(e.target.checked)}
                    className="w-4 h-4 accent-sky-600"
                  />
                  <Forward className="w-4 h-4 text-sky-600" />
                  <span>إعادة توجيه منشور قناة (Forward from Channel)</span>
                </label>

                {useForward && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        aria-label="معرف القناة المصدر"
                        placeholder="@source_channel"
                        value={forwardChannel}
                        onChange={(e) => setForwardChannel(e.target.value)}
                        className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                      />
                      <input
                        type="number"
                        aria-label="رقم المنشور"
                        min={1}
                        placeholder="رقم المنشور (Message ID)"
                        value={forwardMsgId}
                        onChange={(e) => setForwardMsgId(e.target.value)}
                        className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={forwardWithText}
                        onChange={(e) => setForwardWithText(e.target.checked)}
                        className="w-4 h-4 accent-sky-600"
                      />
                      <span>إرسال نص Spintax المصاحب كرسالة تالية بعد إعادة التوجيه</span>
                    </label>
                    {forwardInvalid && (
                      <div className="text-xs text-rose-700">
                        أدخل معرف القناة المصدر ورقماً موجباً للمنشور لتفعيل الإطلاق.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!useForward && dmQueue[0] && (
                <div className="p-3.5 rounded-lg bg-slate-50 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700">
                    معاينة للعضو التالي ({dmQueue[0].displayName}):
                  </div>
                  <div className="text-sm text-slate-900">
                    {resolveSpintax(spintaxTemplate, { الاسم: dmQueue[0].displayName }, 1)}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bypassTrustGate}
                  onChange={(e) => setBypassTrustGate(e.target.checked)}
                  className="w-4 h-4 accent-amber-600"
                />
                <span>
                  تجاوز عتبة الثقة الأدنى (65%) للحسابات — <strong>تحذير:</strong> مخصص للمدير/المشرف ويرفع خطر التقييد
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={
                    dmBusy ||
                    connectedAccounts.length === 0 ||
                    resolvedTargetIds.length === 0 ||
                    forwardInvalid ||
                    composerEmpty
                  }
                  onClick={handleOpenPreview}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
                >
                  <Rocket className="w-4 h-4" />
                  <span>معاينة وإطلاق حملة DM جماعية ({resolvedTargetIds.length})</span>
                </button>
              </div>

              {previewOpen && previewData && (
                <div className="p-4 rounded-xl bg-slate-900 text-white space-y-3 text-xs">
                  <div className="font-bold text-sm">تأكيد إطلاق حملة DM الجماعية (Dry-Run)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                    <div className="p-2 rounded bg-slate-800">
                      <div className="text-slate-400">سيرسل فعلياً</div>
                      <div className="text-base font-bold text-sky-400">{previewData.willSendCount}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-800">
                      <div className="text-slate-400">مستبعد/محظور</div>
                      <div className="text-base font-bold text-amber-400">{previewData.skippedBlacklisted}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-800">
                      <div className="text-slate-400">الحسابات المؤهلة</div>
                      <div className="text-base font-bold text-emerald-400">{previewData.eligibleWorkersCount}</div>
                    </div>
                    <div className="p-2 rounded bg-slate-800">
                      <div className="text-slate-400">المدة المقدرة</div>
                      <div className="text-base font-bold">{previewData.estimatedMinutes} دقيقة</div>
                    </div>
                  </div>
                  {previewData.truncatedCount > 0 && (
                    <div className="p-2 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200">
                      تنبيه: سيتم اقتطاع <strong>{previewData.truncatedCount}</strong> مستلم لأن الحد الأقصى للحملة الواحدة هو 200 هدف.
                    </div>
                  )}
                  {previewData.killSwitchActive && (
                    <div className="p-2 rounded bg-rose-500/20 border border-rose-400/50 text-rose-200">
                      نظام الإيقاف الطارئ (Kill-Switch) مفعّل حالياً — عطّله من لوحة التحكم قبل الإطلاق.
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={dmBusy || previewData.willSendCount === 0 || Boolean(previewData.killSwitchActive)}
                      onClick={handleConfirmLaunch}
                      className="min-h-[38px] px-4 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold"
                    >
                      {dmBusy ? 'جاري الإطلاق...' : 'تأكيد وبدء الإرسال'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewOpen(false)}
                      className="min-h-[38px] px-4 rounded-lg bg-slate-700 hover:bg-slate-600 text-white"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}

              {dmStatus && <div className="text-xs text-emerald-700 font-medium">{dmStatus}</div>}
              {dmError && <div className="text-xs text-rose-700 font-medium">{dmError}</div>}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">طابور التحويل الخاص ({dmQueue.length})</h3>
              {dmQueue.length === 0 ? (
                <div className="text-xs text-slate-500">لا يوجد أعضاء محوّلون في طابور DM Fallback حالياً.</div>
              ) : (
                <div className="divide-y divide-slate-200 max-h-96 overflow-y-auto">
                  {dmQueue.map((lead) => (
                    <div key={lead.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{lead.displayName}</div>
                        <div className="font-mono-tabular text-slate-500">{lead.username || lead.userId}</div>
                      </div>
                      <button
                        type="button"
                        disabled={dmBusy || !effectiveSenderId}
                        onClick={() => handleSendRealDm(lead)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>إرسال</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* AI Neurocommenting Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <MessageSquarePlus className="w-5 h-5 text-sky-600" />
              <span>التعليق العصبي الذكي على منشورات القنوات (AI Neurocommenting)</span>
            </div>
            <p className="text-xs text-slate-600">
              قراءة آخر منشور أو رقم منشور محدد في القناة وتوليد تعليق طبيعي ملائم للسياق عبر Gemini AI ثم نشره في مجموعة النقاش المرتبطة.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                aria-label="حساب التعليق العصبي"
                value={effectiveNeuroAccId}
                onChange={(e) => setNeuroAccId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {connectedAccounts.length === 0 && <option value="">لا توجد جلسة MTProto متصلة</option>}
                {connectedAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="معرف القناة للتعليق"
                placeholder="@target_channel"
                value={neuroChannel}
                onChange={(e) => setNeuroChannel(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <input
                type="number"
                aria-label="رقم المنشور (اختياري)"
                min={1}
                placeholder="رقم المنشور (فارغ = أحدث منشور)"
                value={neuroMsgId}
                onChange={(e) => setNeuroMsgId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={neuroUseAi}
                  onChange={(e) => setNeuroUseAi(e.target.checked)}
                  className="w-4 h-4 accent-sky-600"
                />
                <span>توليد التعليق تلقائياً بسياق المنشور عبر Gemini AI</span>
              </label>
            </div>

            <input
              type="text"
              aria-label="قالب أو توجيه التعليق"
              placeholder={neuroUseAi ? 'توجيه إضافي للذكاء الاصطناعي (اختياري)...' : 'نص التعليق بصيغة Spintax...'}
              value={neuroTemplate}
              onChange={(e) => setNeuroTemplate(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={neuroBusy || !effectiveNeuroAccId || !neuroChannel.trim()}
                onClick={async () => {
                  setNeuroBusy(true);
                  setNeuroMsg('');
                  setNeuroErr('');
                  try {
                    const res = await apiFetch('/api/growth/neurocomment', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountId: effectiveNeuroAccId,
                        channel: neuroChannel.trim(),
                        msgId: neuroMsgId ? Number(neuroMsgId) : undefined,
                        useAi: neuroUseAi,
                        commentTemplate: neuroTemplate.trim() || undefined,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر نشر التعليق.');
                    await onRefreshState();
                    setNeuroMsg(`نُشر التعليق على المنشور #${data.postId}: "${data.comment}"`);
                  } catch (err) {
                    setNeuroErr(err instanceof Error ? err.message : 'فشل النشر.');
                  } finally {
                    setNeuroBusy(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                <span>{neuroBusy ? 'جاري التحليل والتعليق...' : 'نشر تعليق عصبي على القناة'}</span>
              </button>
              {neuroMsg && <span className="text-xs text-emerald-700 font-medium">{neuroMsg}</span>}
              {neuroErr && <span className="text-xs text-rose-700 font-medium">{neuroErr}</span>}
            </div>
          </div>
        </div>
      )}

      {/* 8.2 Persisted Multi-Step Follow-up Sequences (up to 5 steps) + Gemini Auto-Responder */}
      {subModule === 'sequences' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Clock className="w-5 h-5 text-sky-600" />
              <span>تسلسل المتابعة التلقائية (حتى 5 خطوات — محفوظ في قاعدة البيانات)</span>
            </div>

            <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={seqEnabled}
                onChange={(e) => setSeqEnabled(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>تفعيل متابعة المستلمين الذين لم يردوا وفق الخطوات المجدولة</span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-lg bg-sky-50/60 border border-sky-200 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stopOnReply}
                  onChange={(e) => setStopOnReply(e.target.checked)}
                  className="accent-sky-600"
                />
                <span>إيقاف التسلسل فور ردّ العميل</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stopOnOptOut}
                  onChange={(e) => setStopOnOptOut(e.target.checked)}
                  className="accent-sky-600"
                />
                <span>إيقاف تلقائي عند كلمات إلغاء الاشتراك</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stopOnCrmClosed}
                  onChange={(e) => setStopOnCrmClosed(e.target.checked)}
                  className="accent-sky-600"
                />
                <span>إيقاف عند إغلاق الصفقة (فوز/خسارة/منجز)</span>
              </label>
              <label className="flex items-center gap-2">
                <span>سقف يومي/حساب للمتابعة:</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={perAccountDailyCap}
                  onChange={(e) => setPerAccountDailyCap(Math.max(1, Number(e.target.value) || 15))}
                  className="w-16 h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
                />
              </label>
            </div>

            <div className="space-y-3">
              {steps.map((st, idx) => {
                const stepAudit = st.message.trim() ? auditFirstMessagePolicy(st.message) : null;
                const stepPreview = st.message.trim()
                  ? resolveSpintax(st.message, { الاسم: 'سارة' }, idx + 1)
                  : '';
                return (
                  <div
                    key={idx}
                    className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <label
                          htmlFor={`step-delay-${idx}`}
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          الخطوة {idx + 1} (ساعات الانتظار)
                        </label>
                        <input
                          id={`step-delay-${idx}`}
                          type="number"
                          min={1}
                          max={360}
                          value={st.delayHours}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 24;
                            setSteps((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, delayHours: val } : item))
                            );
                          }}
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular bg-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor={`step-msg-${idx}`}
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          نص رسالة المتابعة {idx + 1}
                        </label>
                        <input
                          id={`step-msg-${idx}`}
                          type="text"
                          placeholder={idx === 0 ? 'تذكير أول لطيف...' : `رسالة المتابعة ${idx + 1} (اختياري)`}
                          value={st.message}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSteps((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, message: val } : item))
                            );
                          }}
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                        />
                      </div>
                    </div>
                    {stepPreview && stepPreview !== st.message.trim() && (
                      <div className="text-[11px] text-slate-600">
                        <strong>معاينة Spintax:</strong> {stepPreview}
                      </div>
                    )}
                    {stepAudit && !stepAudit.passed && (
                      <div className="text-[11px] text-amber-800">
                        تحذير سلامة ({stepAudit.score}/100): {stepAudit.warnings.join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={seqSaving}
                onClick={async () => {
                  setSeqSaving(true);
                  setSeqError('');
                  setSeqSaved('');
                  try {
                    const activeSteps = steps.filter((s) => s.message.trim().length > 0);
                    const res = await apiFetch('/api/settings/followup', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        enabled: seqEnabled,
                        delayHours: activeSteps[0]?.delayHours || 24,
                        message: activeSteps[0]?.message || '',
                        steps: activeSteps,
                        stopOnReply,
                        stopOnOptOut,
                        stopOnCrmClosed,
                        perAccountDailyCap,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر الحفظ.');
                    await onRefreshState();
                    setSeqSaved(`تم حفظ ${activeSteps.length} خطوة متابعة مع حراس الحماية.`);
                  } catch (err) {
                    setSeqError(err instanceof Error ? err.message : 'فشل الحفظ.');
                  } finally {
                    setSeqSaving(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {seqSaving ? 'جاري الحفظ...' : 'حفظ التسلسل'}
              </button>
              {seqSaved && <span className="text-xs text-emerald-700 font-medium">{seqSaved}</span>}
              {seqError && <span className="text-xs text-rose-700 font-medium">{seqError}</span>}
            </div>
          </div>

          {/* Gemini AI Auto-Responder */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Bot className="w-5 h-5 text-sky-600" />
              <span>الرد الآلي الذكي عند مزامنة المحادثات (Gemini Auto-Responder)</span>
            </div>
            <label className="flex items-center gap-2 min-h-[40px] text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={arEnabled}
                onChange={(e) => setArEnabled(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>إرسال رد تلقائي ذكي للرسائل الواردة المؤهلة (بعد التحقق من قواعد الاستبعاد وإلغاء الاشتراك)</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-700">أقصى عدد ردود آلية لكل محادثة</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={arMaxReplies}
                  onChange={(e) => setArMaxReplies(Math.max(1, Number(e.target.value) || 2))}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-700">فترة التهدئة بين الردود الآلية (دقيقة)</span>
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={arCooldownMin}
                  onChange={(e) => setArCooldownMin(Math.max(0, Number(e.target.value) || 0))}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </label>
            </div>
            <div>
              <label htmlFor="ar-prompt" className="block text-xs font-medium text-slate-700 mb-1">
                توجيهات وسياق الرد للذكاء الاصطناعي
              </label>
              <textarea
                id="ar-prompt"
                rows={3}
                value={arContext}
                onChange={(e) => setArContext(e.target.value)}
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={arSaving}
                onClick={async () => {
                  setArSaving(true);
                  setArMsg('');
                  setArErr('');
                  try {
                    const res = await apiFetch('/api/settings/auto-responder', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        enabled: arEnabled,
                        promptContext: arContext,
                        maxRepliesPerThread: arMaxReplies,
                        cooldownMinutes: arCooldownMin,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر حفظ إعدادات الرد الآلي.');
                    await onRefreshState();
                    setArMsg('تم حفظ إعدادات الرد الآلي الذكي وضوابط التكرار.');
                  } catch (err) {
                    setArErr(err instanceof Error ? err.message : 'فشل الحفظ.');
                  } finally {
                    setArSaving(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {arSaving ? 'جاري الحفظ...' : 'حفظ الرد الآلي'}
              </button>
              {arMsg && <span className="text-xs text-emerald-700 font-medium">{arMsg}</span>}
              {arErr && <span className="text-xs text-rose-700 font-medium">{arErr}</span>}
            </div>
          </div>
        </div>
      )}

      {/* 13.1 Real Unified Inbox + Search + Notes + Read Receipt + Blacklist Scope */}
      {subModule === 'unified-inbox' && (
        <div ref={inboxTopRef} className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <select
                aria-label="مصدر المزامنة"
                value={effectiveSyncId}
                onChange={(e) => setSyncTargetId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white flex-1 max-w-sm"
              >
                {allSyncSources.length === 0 && <option value="">لا توجد حسابات أو بوتات مربوطة</option>}
                {allSyncSources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={syncLoading || !effectiveSyncId}
                onClick={handleSyncInbox}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{syncLoading ? 'جاري المزامنة...' : 'مزامنة المحادثات الحقيقية'}</span>
              </button>
            </div>
            {syncMsg && <span className="text-xs text-emerald-700 font-medium">{syncMsg}</span>}
            {syncErr && <span className="text-xs text-rose-700 font-medium">{syncErr}</span>}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-3 min-h-[460px]">
            {/* Thread List + Search/Filter */}
            <div className="border-b lg:border-b-0 lg:border-e border-slate-200 divide-y divide-slate-200">
              <div className="p-3 bg-slate-50 space-y-2">
                <div className="text-xs font-semibold text-slate-700 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <Inbox className="w-4 h-4 text-sky-600" />
                    <span>المحادثات المتزامنة ({filteredThreads.length})</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label="بحث في المحادثات"
                    placeholder="بحث..."
                    value={threadSearch}
                    onChange={(e) => setThreadSearch(e.target.value)}
                    className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                  />
                  <select
                    aria-label="تصفية حسب الحالة"
                    value={threadFilter}
                    onChange={(e) => setThreadFilter(e.target.value as 'all' | 'new' | 'replied' | 'converted')}
                    className="min-h-[36px] px-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="all">الكل</option>
                    <option value="new">جديد</option>
                    <option value="replied">تم الرد</option>
                    <option value="converted">محوّل</option>
                  </select>
                </div>
              </div>
              {filteredThreads.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 text-center">
                  لا توجد محادثات مطابقة — اربط حساباً أو بوتاً ثم اضغط «مزامنة المحادثات الحقيقية».
                </div>
              ) : (
                <div className="divide-y divide-slate-200 max-h-[420px] overflow-y-auto">
                  {filteredThreads.map((t) => {
                    const isSelected = activeThread?.id === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={async () => {
                          setActiveThreadId(t.id);
                          if (t.unreadCount > 0) {
                            try {
                              const r = await apiFetch(`/api/inbox/threads/${t.id}/read`, { method: 'POST' });
                              if (r.ok) await onRefreshState();
                            } catch {
                              // keep thread readable even if mark-read fails transiently
                            }
                          }
                        }}
                        className={`w-full p-3.5 text-right transition-colors flex flex-col gap-1 ${
                          isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{t.leadName}</span>
                            {t.hasMedia && (
                              <span
                                title={t.lastMediaType || 'مرفق وسائط'}
                                className="text-slate-400 shrink-0"
                              >
                                <Paperclip className="w-3 h-3" />
                              </span>
                            )}
                            {t.followUpPaused && (
                              <span className="text-[10px] px-1 rounded bg-amber-100 text-amber-800 shrink-0">
                                متابعة متوقفة
                              </span>
                            )}
                          </span>
                          {t.unreadCount > 0 && (
                            <span className="text-[11px] font-bold text-sky-700 font-mono-tabular shrink-0">
                              {t.unreadCount} جديد
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          عبر: {t.accountName} ({t.accountPhone})
                        </div>
                        <div className="text-xs text-slate-600 truncate">
                          {t.messages[t.messages.length - 1]?.text ?? 'بدون رسائل نصية'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Conversation + CRM Notes + FollowUp Pause + Blacklist Scope */}
            <div className="lg:col-span-2 flex flex-col justify-between">
              {activeThread ? (
                <>
                  <div className="p-4 border-b border-slate-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900">
                          {activeThread.leadName}{' '}
                          <span className="font-mono-tabular text-xs font-normal text-slate-500">
                            {activeThread.leadUsername}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">
                          الحساب: {activeThread.accountName} ·{' '}
                          <span className="font-mono-tabular">{activeThread.accountPhone}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="حالة المحادثة"
                          value={activeThread.status}
                          onChange={async (e) => {
                            setCrmErr('');
                            setCrmNotice('');
                            const nextStatus = e.target.value as InboxThread['status'];
                            const res = await apiFetch(`/api/inbox/threads/${activeThread.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: nextStatus }),
                            });
                            if (!res.ok) {
                              const d = await res.json().catch(() => ({}));
                              setCrmErr(d.error || 'تعذر تحديث حالة المحادثة.');
                              return;
                            }
                            await onRefreshState();
                            setCrmNotice('تم تحديث حالة المحادثة.');
                          }}
                          className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                        >
                          <option value="new">جديد</option>
                          <option value="replied">تم الرد</option>
                          <option value="converted">عميل محوّل</option>
                        </select>

                        <button
                          type="button"
                          onClick={async () => {
                            setCrmErr('');
                            setCrmNotice('');
                            const nextPaused = !Boolean(activeThread.followUpPaused);
                            const res = await apiFetch(`/api/inbox/threads/${activeThread.id}/followup-paused`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ paused: nextPaused }),
                            });
                            if (!res.ok) {
                              const d = await res.json().catch(() => ({}));
                              setCrmErr(d.error || 'تعذر تغيير حالة المتابعة.');
                              return;
                            }
                            await onRefreshState();
                            setCrmNotice(
                              nextPaused
                                ? 'تم إيقاف المتابعة التلقائية لهذه المحادثة.'
                                : 'تم استئناف المتابعة التلقائية لهذه المحادثة.'
                            );
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 ${
                            activeThread.followUpPaused
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {activeThread.followUpPaused ? (
                            <>
                              <PlayCircle className="w-3.5 h-3.5" />
                              <span>استئناف المتابعة</span>
                            </>
                          ) : (
                            <>
                              <PauseCircle className="w-3.5 h-3.5" />
                              <span>إيقاف المتابعة</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={aiReplyLoading || activeThread.messages.length === 0}
                          onClick={handleSuggestReply}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-sky-600" />
                          <span>{aiReplyLoading ? 'جاري الاقتراح...' : 'اقتراح رد بـ Gemini'}</span>
                        </button>

                        <div className="flex items-center rounded-lg border border-rose-200 overflow-hidden">
                          <select
                            aria-label="نطاق الحظر"
                            value={blacklistScope}
                            onChange={(e) => setBlacklistScope(e.target.value as 'dm' | 'global')}
                            className="h-[36px] px-1.5 text-[11px] bg-rose-50/60 text-rose-800 border-e border-rose-200"
                          >
                            <option value="dm">حظر DM</option>
                            <option value="global">حظر شامل</option>
                          </select>
                          <button
                            type="button"
                            onClick={async () => {
                              setCrmErr('');
                              setCrmNotice('');
                              const targetVal = activeThread.leadUsername || activeThread.peerId || activeThread.leadName;
                              const ruleType = activeThread.leadUsername
                                ? 'username'
                                : activeThread.peerId
                                ? 'userId'
                                : 'keyword';
                              const res = await apiFetch('/api/blacklist', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  type: ruleType,
                                  value: targetVal,
                                  scope: blacklistScope,
                                  reason: 'حظر مباشر من صندوق الوارد',
                                }),
                              });
                              if (!res.ok) {
                                const d = await res.json().catch(() => ({}));
                                setCrmErr(d.error || 'تعذر إضافة المستلم إلى القائمة السوداء.');
                                return;
                              }
                              await onRefreshState();
                              setCrmNotice(
                                `أُضيف ${targetVal} إلى القائمة السوداء (${blacklistScope === 'dm' ? 'DM فقط' : 'شامل'}).`
                              );
                            }}
                            className="h-[36px] px-2.5 text-rose-700 hover:bg-rose-50 text-xs font-medium flex items-center gap-1"
                          >
                            <ShieldBan className="w-3.5 h-3.5" />
                            <span>حظر</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* CRM Notes */}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        aria-label="ملاحظات CRM للعميل"
                        placeholder="ملاحظات CRM الخاصة بهذه المحادثة..."
                        value={notesDraft}
                        onChange={(e) => {
                          setNotesDraft(e.target.value);
                          setNotesDirty(true);
                        }}
                        className="flex-1 min-w-[180px] min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs"
                      />
                      <button
                        type="button"
                        disabled={notesSaving}
                        onClick={async () => {
                          setNotesSaving(true);
                          setCrmErr('');
                          setCrmNotice('');
                          try {
                            const res = await apiFetch(`/api/inbox/threads/${activeThread.id}/notes`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ notes: notesDraft }),
                            });
                            if (!res.ok) {
                              const d = await res.json().catch(() => ({}));
                              setCrmErr(d.error || 'تعذر حفظ الملاحظة.');
                              return;
                            }
                            setNotesDirty(false);
                            await onRefreshState();
                            setCrmNotice('تم حفظ الملاحظة.');
                          } finally {
                            setNotesSaving(false);
                          }
                        }}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800"
                      >
                        {notesSaving ? 'حفظ...' : 'حفظ الملاحظة'}
                      </button>
                      {notesDirty && <span className="text-[11px] text-amber-700">تعديلات غير محفوظة</span>}
                      {crmNotice && <span className="text-[11px] text-emerald-700 font-medium">{crmNotice}</span>}
                      {crmErr && <span className="text-[11px] text-rose-700 font-medium">{crmErr}</span>}
                    </div>
                  </div>

                  <div className="p-4 space-y-3 flex-1 overflow-y-auto max-h-80 bg-slate-50/50">
                    {activeThread.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`max-w-[85%] rounded-xl p-3 text-xs leading-relaxed ${
                          m.sender === 'account'
                            ? 'ms-auto bg-sky-600 text-white'
                            : 'me-auto bg-white border border-slate-200 text-slate-800'
                        }`}
                      >
                        <div>{m.text}</div>
                        <div
                          className={`text-[10px] font-mono-tabular mt-1 ${
                            m.sender === 'account' ? 'text-sky-100' : 'text-slate-400'
                          }`}
                        >
                          {m.timestamp}
                        </div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleSendThreadReply} className="p-3 border-t border-slate-200 space-y-2 bg-white">
                    {aiReplyError && <div className="text-xs text-rose-700">{aiReplyError}</div>}
                    {sendReplyErr && <div className="text-xs text-rose-700">{sendReplyErr}</div>}
                    {quickTemplates.length > 0 && (
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="إدراج رد سريع"
                          defaultValue=""
                          onChange={(e) => {
                            const found = quickTemplates.find((tpl) => tpl.id === e.target.value);
                            if (found) {
                              setCurrentReplyText(
                                resolveSpintax(found.body, { الاسم: activeThread.leadName }, 1)
                              );
                            }
                            e.target.value = '';
                          }}
                          className="h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-700 max-w-xs"
                        >
                          <option value="">إدراج قالب / رد سريع...</option>
                          {quickTemplates.map((tpl) => (
                            <option key={tpl.id} value={tpl.id}>
                              {tpl.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <label htmlFor="inbox-reply-input" className="sr-only">
                        اكتب ردك هنا
                      </label>
                      <input
                        id="inbox-reply-input"
                        type="text"
                        value={currentReplyText}
                        onChange={(e) => setCurrentReplyText(e.target.value)}
                        placeholder="اكتب ردك لإرساله فعلياً عبر تيليغرام..."
                        className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={sendingReply || !currentReplyText.trim()}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        <Send className="w-4 h-4" />
                        <span>{sendingReply ? 'جاري الإرسال...' : 'إرسال'}</span>
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <div className="p-8 text-center text-sm text-slate-500">
                  اختر محادثة أو قم بالمزامنة لعرض الرسائل.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subModule === 'unified-inbox' && (
        <InboxCrmPipelinePanel
          threads={threads}
          accounts={accounts}
          onRefreshState={onRefreshState}
          onSelectThread={(threadId) => {
            setActiveThreadId(threadId);
            inboxTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      )}

      <OutreachCrmExtensionsPanel
        activeSection={subModule === 'unified-inbox' ? 'inbox' : 'messaging'}
        onUseTemplate={handleSelectTemplate}
      />
    </div>
  );
};
