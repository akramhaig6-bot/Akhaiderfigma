import React, { useMemo, useState } from 'react';
import { Copy, Info, Send, ShieldCheck } from 'lucide-react';
import { selectNextWorkerAccount } from '../../engine/omniLogic';
import type { AudienceLead, BotTokenSummary, LiveTask, RotationAlgorithm, TelegramAccount } from '../../types/omni';
import { GrowthDashboardPanel } from './growth/GrowthDashboardPanel';
import { GrowthDirectInvitePanel } from './growth/GrowthDirectInvitePanel';
import { GrowthDestinationsPanel, GrowthMethodsAndLinksPanel } from './growth/GrowthDestinationsAndLinksPanel';
import { GrowthJoinRequestsPanel } from './growth/GrowthJoinRequestsPanel';
import {
  GrowthAccountsEligibilityPanel,
  GrowthOnboardingAndCompliancePanel,
  GrowthResultsPanel,
  GrowthSettingsPanel,
} from './growth/GrowthResultsAndCompliancePanel';
import { LiveCampaignMonitor } from './growth/LiveCampaignMonitor';
import { RotationControlPanel } from './growth/RotationControlPanel';
import { apiFetch } from '../../lib/apiClient';

interface AdderEngineViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  botTokens: BotTokenSummary[];
  leads: AudienceLead[];
  tasks: LiveTask[];
  stagedLeadIds?: string[] | null;
  onClearStagedLeads?: () => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRefreshState: () => Promise<void>;
  onGoToVault: () => void;
}

export const AdderEngineView: React.FC<AdderEngineViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  botTokens,
  leads,
  tasks,
  stagedLeadIds,
  onClearStagedLeads,
  onToggleTask,
  onDeleteTask,
  onRefreshState,
  onGoToVault,
}) => {
  const [algorithm, setAlgorithm] = useState<RotationAlgorithm>('weighted-health');
  const [workerIdx, setWorkerIdx] = useState(0);
  const [busyLeadId, setBusyLeadId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');

  // Channel inspection & cloner (6.3)
  const [inspectBotId, setInspectBotId] = useState('');
  const [sourceGroup, setSourceGroup] = useState('');
  const [inspectBusy, setInspectBusy] = useState(false);
  const [inspectErr, setInspectErr] = useState('');
  const [sourceSummary, setSourceSummary] = useState<{
    id: number;
    title?: string;
    username?: string;
    memberCount: number;
    description?: string;
  } | null>(null);

  const [cloneAccId, setCloneAccId] = useState('');
  const [cloneSourceGroup, setCloneSourceGroup] = useState('');
  const [cloneNewTitle, setCloneNewTitle] = useState('');
  const [cloneHistoryLimit, setCloneHistoryLimit] = useState(10);
  const [cloneIncludeMedia, setCloneIncludeMedia] = useState(false);
  const [cloneBusy, setCloneBusy] = useState(false);
  const [cloneStatus, setCloneStatus] = useState('');
  const [cloneError, setCloneError] = useState('');

  const connectedWorkers = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);
  const nextSelection = selectNextWorkerAccount(connectedWorkers, algorithm, workerIdx, 65);
  const readyLeads = useMemo(() => leads.filter((l) => !l.isBot && !l.inDmFallbackQueue), [leads]);
  const activeBotId = inspectBotId || botTokens[0]?.id || '';
  const activeCloneAccId = cloneAccId || connectedWorkers[0]?.id || '';

  const moveToDmFallback = async (leadId: string, toFallback: boolean) => {
    setBusyLeadId(leadId);
    setActionErr('');
    setActionMsg('');
    try {
      const res = await apiFetch(`/api/leads/${leadId}/dm-fallback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inDmFallbackQueue: toFallback }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث طابور التحويل.');
      await onRefreshState();
      setWorkerIdx(nextSelection.nextIndex);
      setActionMsg(toFallback ? 'تم نقل العضو إلى طابور الرسائل الخاصة (DM Fallback).' : 'تمت إعادة العضو إلى القائمة الرئيسية.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'فشل التحديث.');
    } finally {
      setBusyLeadId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">النمو والدعوة والإضافة المتكاملة</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            لوحة النمو، الوجهات، الروابط وQR، طلبات الانضمام، الدعوة المباشرة والموجات، معالجة الأخطاء، الاحتفاظ والامتثال
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'dashboard', label: '7.0 لوحة النمو' },
            { id: 'campaign-builder', label: '7.1 الدعوة المباشرة' },
            { id: 'rotation', label: '7.2 التدوير والأهلية' },
            { id: 'destinations', label: '7.3 الوجهات والسعة' },
            { id: 'methods', label: '7.4 الطرق والروابط وQR' },
            { id: 'join-requests', label: '7.5 طلبات الانضمام' },
            { id: 'results', label: '7.6 النتائج والاحتفاظ' },
            { id: 'onboarding', label: '7.7 الاستقبال والامتثال' },
            { id: 'settings', label: '7.8 الإعدادات والسياسات' },
            { id: 'group-cloner', label: '11.1 استنساخ المجموعات' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubModule(tab.id)}
              className={`min-h-[36px] px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 7.0 Growth Dashboard */}
      {subModule === 'dashboard' && <GrowthDashboardPanel onNavigateSub={onChangeSubModule} />}

      {/* 7.1 Full Direct Invite Builder, Pre-filters, Dry-Run, Pacing & Waves */}
      {subModule === 'campaign-builder' && (
        <GrowthDirectInvitePanel
          accounts={accounts}
          leads={leads}
          tasks={tasks}
          stagedLeadIds={stagedLeadIds}
          onClearStagedLeads={onClearStagedLeads}
          onToggleTask={onToggleTask}
          onDeleteTask={onDeleteTask}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 7.3 Destinations & Capacity Management */}
      {subModule === 'destinations' && <GrowthDestinationsPanel accounts={accounts} />}

      {/* 7.4 Growth Methods Catalog & Invite Links + QR */}
      {subModule === 'methods' && <GrowthMethodsAndLinksPanel accounts={accounts} />}

      {/* 7.5 Join Requests Manager */}
      {subModule === 'join-requests' && <GrowthJoinRequestsPanel botTokens={botTokens} />}

      {/* 7.6 Results, Retention & Audit Log */}
      {subModule === 'results' && <GrowthResultsPanel />}

      {/* 7.7 Onboarding & Compliance */}
      {subModule === 'onboarding' && <GrowthOnboardingAndCompliancePanel />}

      {/* 7.8 Settings & Error Policies */}
      {subModule === 'settings' && <GrowthSettingsPanel />}

      {/* 6.2 Real Rotation Evaluation */}
      {subModule === 'rotation' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">خوارزميات التدوير الثلاث (Rotation Algorithms)</h2>

          {connectedWorkers.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>لا توجد حسابات متصلة بجلسات MTProto حقيقية لتشغيل التدوير عليها.</span>
              <button
                type="button"
                onClick={onGoToVault}
                className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold"
              >
                فتح خزينة الحسابات
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                { id: 'round-robin', title: '1. Round-Robin (1:1)', desc: 'تبديل الحساب تلقائياً بعد كل عملية' },
                { id: 'dynamic-batch', title: '2. Dynamic Batch (2–5)', desc: 'تنفيذ دفعة متغيرة من 2 إلى 5 لكل حساب' },
                { id: 'weighted-health', title: '3. Weighted-Health', desc: 'أولوية للحساب الأعلى في Trust Score والسعة' },
              ] as const
            ).map((alg) => (
              <button
                key={alg.id}
                type="button"
                onClick={() => setAlgorithm(alg.id)}
                className={`p-3.5 text-right rounded-lg border transition-colors ${
                  algorithm === alg.id ? 'border-sky-600 bg-sky-50/70' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">{alg.title}</div>
                <div className="text-[11px] text-slate-600 mt-1">{alg.desc}</div>
              </button>
            ))}
          </div>

          <div className="p-4 rounded-lg bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs space-y-1">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>
                  العامل المؤهل التالي:{' '}
                  {nextSelection.account ? `${nextSelection.account.displayName} (${nextSelection.account.phone})` : 'لا يوجد حساب مؤهل'}
                </span>
              </div>
              <div className="text-slate-600 font-mono-tabular">
                حجم الدفعة المحسوب: {nextSelection.batchSize} · يتطلب: Trust Score &ge; 65% وبروكسي مربوط
              </div>
            </div>

            {nextSelection.account && readyLeads[0] && (
              <button
                type="button"
                onClick={() => moveToDmFallback(readyLeads[0].id, true)}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>تحويل {readyLeads[0].displayName} لطابور DM</span>
              </button>
            )}
          </div>
          <LiveCampaignMonitor
            tasks={tasks}
            mode="adder"
            onToggleTask={onToggleTask}
            onDeleteTask={onDeleteTask}
            titleAr="المراقب الحي الموحد للإضافة والتدوير (SSE + growth_audit_log)"
          />
          <RotationControlPanel />
          <GrowthAccountsEligibilityPanel />
        </div>
      )}

      {/* 6.3 Real Source Group Inspection & Group Cloner */}
      {subModule === 'group-cloner' && (
        <div className="space-y-4 max-w-3xl">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">فحص وتحليل بيانات المجموعة المصدر (Bot API)</h2>
            <p className="text-xs text-slate-600 flex items-center gap-1.5">
              <Info className="w-4 h-4 text-sky-600 shrink-0" />
              <span>جلب العنوان، الوصف، وعدد الأعضاء الفعلي للمجموعة المصدر عبر Telegram Bot API.</span>
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                aria-label="اختر البوت"
                value={activeBotId}
                onChange={(e) => setInspectBotId(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {botTokens.length === 0 && <option value="">لا يوجد بوت مربوط</option>}
                {botTokens.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.botName} ({b.botUsername})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="معرف المجموعة المصدر"
                placeholder="@source_group"
                value={sourceGroup}
                onChange={(e) => setSourceGroup(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <button
                type="button"
                disabled={inspectBusy || !activeBotId || !sourceGroup.trim()}
                onClick={async () => {
                  setInspectBusy(true);
                  setInspectErr('');
                  setSourceSummary(null);
                  try {
                    const res = await apiFetch(`/api/bots/${activeBotId}/chat-info`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ chatId: sourceGroup.trim() }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر قراءة المجموعة.');
                    setSourceSummary(data.info);
                  } catch (err) {
                    setInspectErr(err instanceof Error ? err.message : 'فشل الاستعلام.');
                  } finally {
                    setInspectBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {inspectBusy ? 'جاري الجلب...' : 'قراءة بيانات المجموعة'}
              </button>
            </div>
            {inspectErr && <div className="text-xs text-rose-700 font-medium">{inspectErr}</div>}
            {sourceSummary && (
              <div className="p-4 rounded-lg bg-slate-50 space-y-1 text-xs">
                <div className="font-bold text-sm text-slate-900">{sourceSummary.title}</div>
                <div className="font-mono-tabular text-slate-700">
                  الأعضاء: {sourceSummary.memberCount.toLocaleString('en-US')} · ID: {sourceSummary.id}
                </div>
                {sourceSummary.description && <div className="text-slate-600">{sourceSummary.description}</div>}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">استنساخ المجموعة وتاريخ المحادثات والوسائط (MTProto)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="clone-acc" className="block text-xs font-medium text-slate-700 mb-1">
                  الحساب المنفّذ (MTProto)
                </label>
                <select
                  id="clone-acc"
                  value={activeCloneAccId}
                  onChange={(e) => setCloneAccId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {connectedWorkers.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
                  {connectedWorkers.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName} ({a.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="clone-src" className="block text-xs font-medium text-slate-700 mb-1">
                  المجموعة المصدر (@username)
                </label>
                <input
                  id="clone-src"
                  type="text"
                  placeholder="@source_group"
                  value={cloneSourceGroup}
                  onChange={(e) => setCloneSourceGroup(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label htmlFor="clone-title" className="block text-xs font-medium text-slate-700 mb-1">
                  اسم المجموعة الجديدة
                </label>
                <input
                  id="clone-title"
                  type="text"
                  placeholder="مجموعتي الجديدة"
                  value={cloneNewTitle}
                  onChange={(e) => setCloneNewTitle(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="clone-hist" className="block text-xs font-medium text-slate-700 mb-1">
                  عدد الرسائل المنسوخة (1–30)
                </label>
                <input
                  id="clone-hist"
                  type="number"
                  min={1}
                  max={30}
                  value={cloneHistoryLimit}
                  onChange={(e) => setCloneHistoryLimit(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cloneIncludeMedia}
                onChange={(e) => setCloneIncludeMedia(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>نسخ الوسائط والملفات المرفقة مع الرسائل (يستغرق وقتاً إضافياً)</span>
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={cloneBusy || !activeCloneAccId || !cloneSourceGroup.trim() || !cloneNewTitle.trim()}
                onClick={async () => {
                  setCloneBusy(true);
                  setCloneError('');
                  setCloneStatus('');
                  try {
                    const res = await apiFetch('/api/adder/clone-group', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountId: activeCloneAccId,
                        sourceGroup: cloneSourceGroup.trim(),
                        newTitle: cloneNewTitle.trim(),
                        historyLimit: cloneHistoryLimit,
                        includeMedia: cloneIncludeMedia,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'فشل استنساخ المجموعة.');
                    await onRefreshState();
                    setCloneStatus(`تم إنشاء "${data.result?.title}" ونسخ ${data.result?.copiedMessages} رسالة.`);
                  } catch (err) {
                    setCloneError(err instanceof Error ? err.message : 'فشلت العملية.');
                  } finally {
                    setCloneBusy(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <Copy className="w-4 h-4" />
                <span>{cloneBusy ? 'جاري الاستنساخ...' : 'إنشاء ونسخ المجموعة الآن'}</span>
              </button>
              {cloneStatus && <span className="text-xs text-emerald-700 font-medium">{cloneStatus}</span>}
              {cloneError && <span className="text-xs text-rose-700 font-medium">{cloneError}</span>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
