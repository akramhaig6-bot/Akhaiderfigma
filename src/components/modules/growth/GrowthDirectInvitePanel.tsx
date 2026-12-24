import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, FlaskConical, Rocket, Sparkles, XCircle } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { AudienceLead, LiveTask, RotationAlgorithm, TelegramAccount } from '../../../types/omni';
import { DEFAULT_SCORE_WEIGHTS, type AccountScoreBreakdown, type GrowthAccountRole, type InviteMethodMode, type ScoreWeightsConfig } from '../../../engine/growthLogic';
import { LiveCampaignMonitor } from './LiveCampaignMonitor';
import { DirectSmartInviteEphemeralPanel } from './AdderToolsPanels';

interface ScoredDistRow {
  accountId: string;
  score: number;
  remainingQuota: number;
  allocatedTargets: number;
  breakdown: AccountScoreBreakdown;
  account: { id: string; phone?: string; displayName?: string };
}

interface DryRunResult {
  totalPool: number;
  deduplication?: { rawCount: number; uniqueCount: number; duplicatesRemoved: number };
  qualifiedCount: number;
  plannedTargetCount: number;
  exclusions: {
    excludedBots: number;
    excludedNoUsername: number;
    excludedNoAvatar: number;
    excludedSuppressedOrMinor: number;
    excludedPrevFailed: number;
  };
  eligibleAccountCount: number;
  evaluatedAccounts?: Array<{
    id: string;
    displayName: string;
    phone: string;
    role?: string;
    ageDays?: number;
    manualCap?: number;
    ageTierCap?: number;
    ageTierLabelAr?: string;
    rampCap?: number;
    effectiveDailyCap?: number;
    governingReason?: 'age_tier' | 'ramp_up' | 'manual_cap';
    governingReasonAr?: string;
    eligible: boolean;
    reasons?: string[];
  }>;
  eta: { totalBatches: number; wavesCount: number; estimatedHoursTextAr: string };
  checklist: Array<{ label: string; ok: boolean }>;
  canLaunch: boolean;
}

interface Props {
  accounts: TelegramAccount[];
  leads: AudienceLead[];
  tasks: LiveTask[];
  stagedLeadIds?: string[] | null;
  onClearStagedLeads?: () => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onRefreshState: () => Promise<void>;
}

export const GrowthDirectInvitePanel: React.FC<Props> = ({
  accounts,
  leads,
  tasks,
  stagedLeadIds,
  onClearStagedLeads,
  onToggleTask,
  onDeleteTask,
  onRefreshState,
}) => {
  const [targetGroup, setTargetGroup] = useState('');
  const [sourceMode, setSourceMode] = useState<'all_leads' | 'staged' | 'dm_fallback'>(
    stagedLeadIds && stagedLeadIds.length > 0 ? 'staged' : 'all_leads'
  );
  const [algorithm, setAlgorithm] = useState<RotationAlgorithm>('weighted-health');
  const [limit, setLimit] = useState(25);
  const [batchSize, setBatchSize] = useState(3);
  const [waveModeEnabled, setWaveModeEnabled] = useState(true);
  const [waveSize, setWaveSize] = useState(20);
  const [waveRestMinutes, setWaveRestMinutes] = useState(25);
  const [autoJoinTarget, setAutoJoinTarget] = useState(true);
  const [phoneMode, setPhoneMode] = useState(false);
  const [dmFallbackOnPrivacy, setDmFallbackOnPrivacy] = useState(true);
  const [bypassTrustGate, setBypassTrustGate] = useState(false);
  const [minTrustThreshold, setMinTrustThreshold] = useState(65);
  const [targetRegionCode, setTargetRegionCode] = useState('');
  const [scheduledStartIso, setScheduledStartIso] = useState('');
  const [scheduledEndIso, setScheduledEndIso] = useState('');
  const [operationTimeoutSec, setOperationTimeoutSec] = useState(30);
  const [adaptiveStepPct, setAdaptiveStepPct] = useState(30);
  const [adaptiveMaxMultiplier, setAdaptiveMaxMultiplier] = useState(3.0);
  const [adaptiveDecayCleanOps, setAdaptiveDecayCleanOps] = useState(50);
  const [scoreWeights, setScoreWeights] = useState<ScoreWeightsConfig>({ ...DEFAULT_SCORE_WEIGHTS });
  const [sourceLabel, setSourceLabel] = useState('');
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [allowedRoles, setAllowedRoles] = useState<GrowthAccountRole[]>([]);
  // Section D controls
  const [inviteMethod, setInviteMethod] = useState<InviteMethodMode>('direct_add');
  const [dmInviteLinkText, setDmInviteLinkText] = useState('');
  const [forceSwitchAfterOps, setForceSwitchAfterOps] = useState(0);
  const [useMultiSources, setUseMultiSources] = useState(false);
  const [multiAllLeads, setMultiAllLeads] = useState(true);
  const [multiFallback, setMultiFallback] = useState(false);
  const [multiStaged, setMultiStaged] = useState(Boolean(stagedLeadIds && stagedLeadIds.length > 0));
  const [scoreLoading, setScoreLoading] = useState(false);
  const [scoredAllocations, setScoredAllocations] = useState<ScoredDistRow[]>([]);

  // Pre-filters
  const [excludeBots, setExcludeBots] = useState(true);
  const [requireUsername, setRequireUsername] = useState(true);
  const [requireAvatar, setRequireAvatar] = useState(false);
  const [skipPreviouslyFailed, setSkipPreviouslyFailed] = useState(true);
  const [excludeMinorKeywords, setExcludeMinorKeywords] = useState(true);

  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const connectedWorkers = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);
  const fallbackLeads = useMemo(() => leads.filter((l) => l.inDmFallbackQueue), [leads]);
  const adderTasks = useMemo(() => tasks.filter((t) => t.module === 'adder' || t.module === 'messaging'), [tasks]);

  const buildPayload = () => {
    const multiSources: Array<{ kind: 'all_leads' | 'staged' | 'dm_fallback'; leadIds?: string[] }> = [];
    if (useMultiSources) {
      if (multiAllLeads) multiSources.push({ kind: 'all_leads' });
      if (multiFallback) multiSources.push({ kind: 'dm_fallback' });
      if (multiStaged && stagedLeadIds && stagedLeadIds.length > 0) multiSources.push({ kind: 'staged', leadIds: stagedLeadIds });
    }
    return {
      targetGroup: targetGroup.trim(),
      sourceMode,
      leadIds: stagedLeadIds && stagedLeadIds.length > 0 ? stagedLeadIds : [],
      multiSources: useMultiSources && multiSources.length > 0 ? multiSources : undefined,
      selectedAccountIds,
      allowedRoles,
      targetRegionCode: targetRegionCode.trim(),
      algorithm,
      limit,
      batchSize,
      waveModeEnabled,
      waveSize,
      waveRestMinutes,
      autoJoinTarget,
      phoneMode: inviteMethod === 'contact_import_add' ? true : phoneMode,
      inviteMethod,
      dmInviteLinkText: dmInviteLinkText.trim() || undefined,
      forceSwitchAfterOps,
      dmFallbackOnPrivacy,
      bypassTrustGate,
      minTrustThreshold,
      scheduledStartIso: scheduledStartIso || undefined,
      scheduledEndIso: scheduledEndIso || undefined,
      operationTimeoutSec,
      adaptiveStepPct,
      adaptiveMaxMultiplier,
      adaptiveDecayCleanOps,
      scoreWeights,
      sourceLabel: sourceLabel.trim(),
      filters: { excludeBots, requireUsername, requireAvatar, skipPreviouslyFailed, excludeMinorKeywords },
    };
  };

  const runSmartScore = async () => {
    setScoreLoading(true);
    setErr('');
    try {
      const r = await apiFetch('/api/growth-hub/accounts/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetCount: limit, targetGroup: targetGroup.trim(), scoreWeights }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذر حساب التقييم.');
      const dist = (data.distributed ?? []) as ScoredDistRow[];
      setScoredAllocations(dist);
      if (dist.length > 0) {
        setSelectedAccountIds(dist.map((d) => d.accountId));
        setMsg(`تم اختيار وتوزيع الأهداف ذكياً على ${dist.length} حساب حسب الأوزان الخمسة.`);
      } else {
        setMsg('لا توجد حسابات مؤهلة ذات حصة متبقية حالياً.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل التقييم الذكي.');
    } finally {
      setScoreLoading(false);
    }
  };

  const runDryRun = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await apiFetch('/api/growth-hub/campaigns/dry-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذر تنفيذ الفحص المسبق.');
      setDryRunResult(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل الفحص المسبق.');
    } finally {
      setBusy(false);
    }
  };

  const launchCampaign = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await apiFetch('/api/growth-hub/campaigns/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذر إطلاق الحملة.');
      if (onClearStagedLeads && sourceMode === 'staged') onClearStagedLeads();
      await onRefreshState();
      setTargetGroup('');
      setDryRunResult(null);
      setScoredAllocations([]);
      const fallbackNote = data.fallbackLinkUsed
        ? ' · تنبيه: تعذر إنشاء رابط دعوة حي جديد واستُخدم رابط بديل.'
        : '';
      setMsg(
        `تم إطلاق الحملة (${data.inviteMethod === 'dm_with_link' ? 'مسار DM + رابط' : 'مسار الإضافة'}) بنجاح — ${data.plannedCount} هدف (إزالة تكرار: ${data.duplicatesRemoved ?? 0})${fallbackNote}.`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل إطلاق الحملة.');
    } finally {
      setBusy(false);
    }
  };

  const moveFallback = async (leadId: string, toFallback: boolean) => {
    setErr('');
    try {
      const r = await apiFetch(`/api/leads/${leadId}/dm-fallback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inDmFallbackQueue: toFallback }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(d.error || 'تعذر نقل السجل بين قوائم المتابعة.');
        return;
      }
      await onRefreshState();
    } catch {
      setErr('تعذر الاتصال بالخادم أثناء تحديث طابور DM Fallback.');
    }
  };

  const toggleRole = (role: GrowthAccountRole) => {
    setAllowedRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const toggleAccount = (id: string) => {
    setSelectedAccountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-5">
      {/* Top KPI summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">الحسابات المتصلة</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{connectedWorkers.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الأعضاء في القاعدة</div>
          <div className="text-2xl font-bold font-mono-tabular text-sky-700 mt-1">{leads.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">طابور DM Fallback</div>
          <div className="text-2xl font-bold font-mono-tabular text-amber-700 mt-1">{fallbackLeads.length}</div>
        </div>
      </div>

      {/* Main Campaign Builder */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">منشئ حملة الدعوة المباشرة والوتيرة والموجات</h2>
          <div className="text-[11px] px-2.5 py-1 rounded bg-amber-50 border border-amber-200 text-amber-900">
            ملاحظة: لا يوجد حد رسمي منشور للإضافات اليومية — التزم بالتدرّج وسجّل نتائجك
          </div>
        </div>

        {/* Core Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label htmlFor="gi-target" className="block font-semibold text-slate-700 mb-1">الوجهة المستهدفة (@group / رابط)</label>
            <input id="gi-target" dir="ltr" value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)} placeholder="@target_group" className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular text-left" />
          </div>
          <div>
            <label htmlFor="gi-source" className="block font-semibold text-slate-700 mb-1">مصدر الأهداف</label>
            <select id="gi-source" value={sourceMode} onChange={(e) => setSourceMode(e.target.value as typeof sourceMode)} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white">
              <option value="all_leads">كامل قاعدة البيانات ({leads.length})</option>
              {stagedLeadIds && stagedLeadIds.length > 0 && <option value="staged">القائمة المحددة من المختبر ({stagedLeadIds.length})</option>}
              <option value="dm_fallback">طابور DM Fallback ({fallbackLeads.length})</option>
            </select>
          </div>
          <div>
            <label htmlFor="gi-algo" className="block font-semibold text-slate-700 mb-1">خوارزمية التدوير</label>
            <select id="gi-algo" value={algorithm} onChange={(e) => setAlgorithm(e.target.value as RotationAlgorithm)} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white">
              <option value="weighted-health">Weighted-Health (الأعلى صحة)</option>
              <option value="dynamic-batch">Dynamic Batch (2–5)</option>
              <option value="round-robin">Round-Robin (1:1)</option>
            </select>
          </div>
          <div>
            <label htmlFor="gi-limit" className="block font-semibold text-slate-700 mb-1">عدد الأهداف (1–500)</label>
            <input id="gi-limit" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(Number(e.target.value) || 25)} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular" />
          </div>
          <div>
            <label htmlFor="gi-batch" className="block font-semibold text-slate-700 mb-1">حجم الدفعة (1–5)</label>
            <input id="gi-batch" type="number" min={1} max={5} value={batchSize} onChange={(e) => setBatchSize(Math.max(1, Math.min(5, Number(e.target.value) || 3)))} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular" />
          </div>
          <div>
            <label htmlFor="gi-region" className="block font-semibold text-slate-700 mb-1">مطابقة المنطقة (اختياري)</label>
            <input id="gi-region" dir="ltr" value={targetRegionCode} onChange={(e) => setTargetRegionCode(e.target.value)} placeholder="SA / EG / AE" className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular text-left" />
          </div>
          <div>
            <label htmlFor="gi-label" className="block font-semibold text-slate-700 mb-1">وسم قائمة المصدر (للاحتفاظ)</label>
            <input id="gi-label" value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} placeholder="مثال: منافس_1" className="w-full h-10 px-3 rounded-lg border border-slate-300" />
          </div>
          <div>
            <label htmlFor="gi-sched" className="block font-semibold text-slate-700 mb-1">جدولة البدء (اختياري)</label>
            <input id="gi-sched" type="datetime-local" value={scheduledStartIso} onChange={(e) => setScheduledStartIso(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular" />
          </div>
          <div>
            <label htmlFor="gi-sched-end" className="block font-semibold text-slate-700 mb-1">تاريخ/وقت الانتهاء (اختياري)</label>
            <input id="gi-sched-end" type="datetime-local" value={scheduledEndIso} onChange={(e) => setScheduledEndIso(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular" />
          </div>
          <div>
            <label htmlFor="gi-method" className="block font-semibold text-slate-700 mb-1">طريقة الدعوة (3 أوضاع)</label>
            <select id="gi-method" value={inviteMethod} onChange={(e) => setInviteMethod(e.target.value as InviteMethodMode)} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white">
              <option value="direct_add">1. إضافة مباشرة للمجموعة</option>
              <option value="dm_with_link">2. رسالة خاصة + رابط مولّد (DM)</option>
              <option value="contact_import_add">3. استيراد جهة اتصال ثم إضافة</option>
            </select>
          </div>
          <div>
            <label htmlFor="gi-switch" className="block font-semibold text-slate-700 mb-1">تبديل إجباري بعد N عملية</label>
            <input id="gi-switch" type="number" min={0} max={50} value={forceSwitchAfterOps} onChange={(e) => setForceSwitchAfterOps(Math.max(0, Number(e.target.value) || 0))} placeholder="0 = معطّل" className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono-tabular" />
          </div>
          {inviteMethod === 'dm_with_link' && (
            <div className="sm:col-span-2">
              <label htmlFor="gi-dm-tpl" className="block font-semibold text-slate-700 mb-1">قالب رسالة الدعوة بالرابط (يُنفّذ كحملة dm_outreach)</label>
              <input id="gi-dm-tpl" value={dmInviteLinkText} onChange={(e) => setDmInviteLinkText(e.target.value)} placeholder="اتركه فارغاً لاستخدام قالب افتراضي يحتوي على رابط الدعوة المولّد" className="w-full h-10 px-3 rounded-lg border border-slate-300" />
            </div>
          )}
        </div>

        {/* D8: Multi-source merge + dedup */}
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5 font-bold text-slate-800 cursor-pointer">
            <input type="checkbox" checked={useMultiSources} onChange={(e) => setUseMultiSources(e.target.checked)} className="accent-sky-600" />
            <span>دمج عدة مصادر مع إزالة التكرار تلقائياً</span>
          </label>
          {useMultiSources && (
            <div className="flex flex-wrap items-center gap-3 text-slate-700">
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={multiAllLeads} onChange={(e) => setMultiAllLeads(e.target.checked)} className="accent-sky-600" /><span>كامل القاعدة ({leads.length})</span></label>
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={multiFallback} onChange={(e) => setMultiFallback(e.target.checked)} className="accent-sky-600" /><span>طابور DM Fallback ({fallbackLeads.length})</span></label>
              {stagedLeadIds && stagedLeadIds.length > 0 && (
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={multiStaged} onChange={(e) => setMultiStaged(e.target.checked)} className="accent-sky-600" /><span>المحدد من المختبر ({stagedLeadIds.length})</span></label>
              )}
            </div>
          )}
        </div>

        {/* Pre-filters */}
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
          <div className="font-bold text-slate-800">الفلاتر المسبقة والامتثال</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { label: 'استبعاد البوتات', val: excludeBots, set: setExcludeBots },
              { label: 'اشتراط اسم مستخدم', val: requireUsername, set: setRequireUsername },
              { label: 'اشتراط صورة شخصية', val: requireAvatar, set: setRequireAvatar },
              { label: 'تخطي الفاشلين سابقاً', val: skipPreviouslyFailed, set: setSkipPreviouslyFailed },
              { label: 'حارس القاصرين', val: excludeMinorKeywords, set: setExcludeMinorKeywords },
              { label: 'انضمام تلقائي للوجهة', val: autoJoinTarget, set: setAutoJoinTarget },
              { label: 'تحويل الخصوصية لـ DM', val: dmFallbackOnPrivacy, set: setDmFallbackOnPrivacy },
              ...(inviteMethod !== 'contact_import_add'
                ? [{ label: 'إضافة بالهاتف (ImportContacts)', val: phoneMode, set: setPhoneMode }]
                : []),
              { label: `تجاوز عتبة الثقة ${minTrustThreshold}%`, val: bypassTrustGate, set: setBypassTrustGate },
              { label: 'تفعيل وضع الموجات (Waves)', val: waveModeEnabled, set: setWaveModeEnabled },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input type="checkbox" checked={item.val} onChange={(e) => item.set(e.target.checked)} className="accent-sky-600 w-3.5 h-3.5" />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
          {bypassTrustGate && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-900 font-semibold">
              تحذير أمني: تجاوز عتبة الثقة ({minTrustThreshold}%) متاح للمالك والمدير فقط ويُسجَّل في سجل التدقيق؛ يرفع احتمال تقييد الحسابات منخفضة الصحة.
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-200/80">
            <label className="space-y-1">
              <span>عتبة الثقة الدنيا (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={minTrustThreshold}
                onChange={(e) => setMinTrustThreshold(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>مهلة العملية (5–180ث)</span>
              <input
                type="number"
                min={5}
                max={180}
                value={operationTimeoutSec}
                onChange={(e) => setOperationTimeoutSec(Math.max(5, Math.min(180, Number(e.target.value) || 30)))}
                className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>زيادة التأخير التكيّفي (%)</span>
              <input
                type="number"
                min={5}
                max={100}
                value={adaptiveStepPct}
                onChange={(e) => setAdaptiveStepPct(Math.max(5, Math.min(100, Number(e.target.value) || 30)))}
                className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>أقصى معامل تأخير (×)</span>
              <input
                type="number"
                min={1}
                max={10}
                step={0.1}
                value={adaptiveMaxMultiplier}
                onChange={(e) => setAdaptiveMaxMultiplier(Math.max(1, Math.min(10, Number(e.target.value) || 3)))}
                className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>التراجع بعد N نظيفة</span>
              <input
                type="number"
                min={10}
                max={500}
                value={adaptiveDecayCleanOps}
                onChange={(e) => setAdaptiveDecayCleanOps(Math.max(10, Math.min(500, Number(e.target.value) || 50)))}
                className="w-full h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular"
              />
            </label>
          </div>
          {waveModeEnabled && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="flex items-center gap-1.5">
                <span>حجم الموجة:</span>
                <input type="number" min={5} max={100} value={waveSize} onChange={(e) => setWaveSize(Number(e.target.value) || 20)} className="w-16 h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular" />
              </label>
              <label className="flex items-center gap-1.5">
                <span>استراحة بين الموجات (دقيقة):</span>
                <input type="number" min={1} max={180} value={waveRestMinutes} onChange={(e) => setWaveRestMinutes(Number(e.target.value) || 25)} className="w-16 h-8 px-2 border border-slate-300 rounded bg-white font-mono-tabular" />
              </label>
            </div>
          )}
        </div>

        {/* Account Pool & Roles + D5/D6 5-weight smart selector */}
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800">تعيين الأدوار والحسابات (اتركه فارغاً لاستخدام كل الحسابات المؤهّلة)</span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={scoreLoading}
                onClick={() => void runSmartScore()}
                className="h-7 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" />
                <span>{scoreLoading ? 'جاري الحساب...' : 'اختيار وتوزيع ذكي تلقائي (5 أوزان)'}</span>
              </button>
              {(['inviter', 'assistant', 'backup'] as GrowthAccountRole[]).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => toggleRole(role)}
                  className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                    allowedRoles.includes(role) ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {role === 'inviter' ? 'داعي' : role === 'assistant' ? 'مساعد' : 'احتياطي'}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1.5 border-t border-slate-200/80 text-[11px]">
            {(
              [
                ['health', 'وزن الصحة', 0, 100],
                ['quota', 'وزن الحصة', 0, 100],
                ['age', 'وزن العمر', 0, 100],
                ['recency', 'وزن الراحة', 0, 100],
                ['membership', 'وزن العضوية', 0, 100],
                ['ageSaturationDays', 'تشبّع العمر (يوم)', 1, 3650],
                ['recencySaturationHours', 'تشبّع الراحة (ساعة)', 0.5, 168],
              ] as const
            ).map(([k, label, min, max]) => (
              <label key={k} className="space-y-0.5 text-slate-700">
                <span className="truncate block">{label}</span>
                <input
                  type="number"
                  min={min}
                  max={max}
                  step={k === 'recencySaturationHours' ? 0.5 : 1}
                  value={scoreWeights[k]}
                  onChange={(e) =>
                    setScoreWeights((prev) => ({
                      ...prev,
                      [k]: Math.max(min, Math.min(max, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full h-7 px-1.5 rounded border border-slate-300 bg-white font-mono-tabular"
                />
              </label>
            ))}
          </div>
          <div className="text-[10px] text-slate-500">
            مجموع الأوزان الخمسة:{' '}
            <strong
              className={`font-mono-tabular ${
                scoreWeights.health + scoreWeights.quota + scoreWeights.age + scoreWeights.recency + scoreWeights.membership === 100
                  ? 'text-emerald-700'
                  : 'text-amber-700'
              }`}
            >
              {scoreWeights.health + scoreWeights.quota + scoreWeights.age + scoreWeights.recency + scoreWeights.membership}%
            </strong>
          </div>
          {connectedWorkers.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {connectedWorkers.map((acc) => (
                <label key={acc.id} className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 bg-white cursor-pointer">
                  <input type="checkbox" checked={selectedAccountIds.includes(acc.id)} onChange={() => toggleAccount(acc.id)} className="accent-sky-600" />
                  <span className="font-mono-tabular">{acc.phone}</span>
                  <span className="text-slate-500">({acc.healthScore ?? acc.trustScore ?? 0}%)</span>
                </label>
              ))}
            </div>
          )}
          {scoredAllocations.length > 0 && (
            <div className="overflow-x-auto bg-white border border-indigo-200 rounded-lg">
              <table className="w-full text-right text-[10px]">
                <thead className="bg-indigo-50 text-indigo-950">
                  <tr>
                    <th className="py-1.5 px-2">الحساب</th>
                    <th className="py-1.5 px-2">النقاط</th>
                    <th className="py-1.5 px-2">صحة {scoreWeights.health}%</th>
                    <th className="py-1.5 px-2">حصة {scoreWeights.quota}%</th>
                    <th className="py-1.5 px-2">عمر {scoreWeights.age}%</th>
                    <th className="py-1.5 px-2">راحة {scoreWeights.recency}%</th>
                    <th className="py-1.5 px-2">عضوية {scoreWeights.membership}%</th>
                    <th className="py-1.5 px-2">المخصص</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {scoredAllocations.map((s) => (
                    <tr key={s.accountId}>
                      <td className="py-1 px-2 font-semibold">{s.account.phone || s.accountId}</td>
                      <td className="py-1 px-2 font-bold text-indigo-800">{s.score}</td>
                      <td className="py-1 px-2">{s.breakdown.health}</td>
                      <td className="py-1 px-2">{s.breakdown.quota}</td>
                      <td className="py-1 px-2">{s.breakdown.age}</td>
                      <td className="py-1 px-2">{s.breakdown.recency}</td>
                      <td className="py-1 px-2">{s.breakdown.membership}</td>
                      <td className="py-1 px-2 font-bold text-emerald-700">{s.allocatedTargets}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runDryRun()}
            className="min-h-[42px] px-4 rounded-lg border border-sky-600 text-sky-700 hover:bg-sky-50 text-xs font-semibold flex items-center gap-1.5"
          >
            <FlaskConical className="w-4 h-4" />
            <span>فحص الإعداد والمدة المقدرة (Dry-Run)</span>
          </button>
          <button
            type="button"
            disabled={busy || !targetGroup.trim()}
            onClick={() => void launchCampaign()}
            className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
          >
            <Rocket className="w-4 h-4" />
            <span>إطلاق حملة الدعوة الفعلية</span>
          </button>
        </div>

        {msg && <div className="text-xs font-semibold text-emerald-700">{msg}</div>}
        {err && <div className="text-xs font-semibold text-rose-700">{err}</div>}

        {/* Dry-Run Preview */}
        {dryRunResult && (
          <div className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-indigo-950">نتيجة الفحص المسبق (دون إرسال فعلي)</div>
              <div className="font-mono-tabular text-indigo-900">
                المدة المقدرة: <strong>{dryRunResult.eta.estimatedHoursTextAr}</strong> · دفعات: {dryRunResult.eta.totalBatches} · موجات: {dryRunResult.eta.wavesCount}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
              <div className="p-2 rounded bg-white border border-indigo-100">الأهداف المؤهلة: <strong className="font-mono-tabular">{dryRunResult.qualifiedCount}</strong></div>
              <div className="p-2 rounded bg-white border border-indigo-100">تكرار محذوف: <strong className="font-mono-tabular">{dryRunResult.deduplication?.duplicatesRemoved ?? 0}</strong></div>
              <div className="p-2 rounded bg-white border border-indigo-100">حسابات مؤهلة: <strong className="font-mono-tabular">{dryRunResult.eligibleAccountCount}</strong></div>
              <div className="p-2 rounded bg-white border border-indigo-100">مستبعد بوتات: <strong className="font-mono-tabular">{dryRunResult.exclusions.excludedBots}</strong></div>
              <div className="p-2 rounded bg-white border border-indigo-100">بلا يوزر/صورة: <strong className="font-mono-tabular">{dryRunResult.exclusions.excludedNoUsername + dryRunResult.exclusions.excludedNoAvatar}</strong></div>
              <div className="p-2 rounded bg-white border border-indigo-100">قاصر/حظر/فاشل: <strong className="font-mono-tabular">{dryRunResult.exclusions.excludedSuppressedOrMinor + dryRunResult.exclusions.excludedPrevFailed}</strong></div>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-indigo-950">قائمة المتطلبات قبل التشغيل:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {dryRunResult.checklist.map((item) => (
                  <div key={item.label} className="flex items-center gap-1.5">
                    {item.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-rose-600" />}
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
            {dryRunResult.evaluatedAccounts && dryRunResult.evaluatedAccounts.length > 0 && (
              <div className="overflow-x-auto bg-white border border-indigo-100 rounded-lg">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-indigo-50/70 text-indigo-950">
                    <tr>
                      <th className="py-2 px-2.5">الحساب</th>
                      <th className="py-2 px-2.5">شريحة العمر</th>
                      <th className="py-2 px-2.5">العمر</th>
                      <th className="py-2 px-2.5">Ramp-Up</th>
                      <th className="py-2 px-2.5">اليدوي</th>
                      <th className="py-2 px-2.5">السقف النهائي</th>
                      <th className="py-2 px-2.5">الحد الحاكم</th>
                      <th className="py-2 px-2.5">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dryRunResult.evaluatedAccounts.map((acc) => (
                      <tr key={acc.id} className={acc.eligible ? '' : 'bg-rose-50/40'}>
                        <td className="py-1.5 px-2.5 font-mono-tabular font-semibold">{acc.phone}</td>
                        <td className="py-1.5 px-2.5">{acc.ageTierLabelAr || '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono-tabular">{acc.ageTierCap ?? '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono-tabular">{acc.rampCap ?? '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono-tabular">{acc.manualCap ?? '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono-tabular font-bold text-indigo-900">{acc.effectiveDailyCap ?? '—'}</td>
                        <td className="py-1.5 px-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                              acc.governingReason === 'age_tier'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : acc.governingReason === 'ramp_up'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {acc.governingReasonAr || '—'}
                          </span>
                        </td>
                        <td className="py-1.5 px-2.5">
                          {acc.eligible ? (
                            <span className="text-emerald-700 font-semibold">مؤهل</span>
                          ) : (
                            <span className="text-rose-700" title={(acc.reasons ?? []).join(' • ')}>
                              غير مؤهل
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* D7: Direct Smart Ephemeral Invite */}
      <DirectSmartInviteEphemeralPanel accounts={accounts} onRefreshState={onRefreshState} />

      {/* D10 & D11: Unified Live Execution Monitor with Controls Bar */}
      <LiveCampaignMonitor
        tasks={adderTasks}
        mode="all"
        onToggleTask={onToggleTask}
        onDeleteTask={onDeleteTask}
        onRefreshState={onRefreshState}
        titleAr="المراقبة الحية وشريط التحكم في حملات الدعوة (Checkpoint + Adaptive Delay)"
      />

      {/* Queue Preview */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <div className="p-4 text-sm font-bold text-slate-900">طابور التحويل الخاص (DM Fallback) وقاعدة الأعضاء ({leads.length})</div>
        {leads.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">لا توجد سجلات جمهور حالياً — اسحب أعضاء أو استورد قائمة أولاً.</div>
        ) : (
          leads.slice(0, 12).map((lead) => (
            <div key={lead.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">
                  {lead.displayName} <span className="font-mono-tabular font-normal text-slate-500">{lead.username || lead.userId}</span>
                </div>
                <div className="text-slate-500">{lead.sourceGroup}</div>
              </div>
              <button
                type="button"
                onClick={() => void moveFallback(lead.id, !lead.inDmFallbackQueue)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1.5 shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>{lead.inDmFallbackQueue ? 'إعادة للدعوة' : 'نقل لـ DM'}</span>
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
