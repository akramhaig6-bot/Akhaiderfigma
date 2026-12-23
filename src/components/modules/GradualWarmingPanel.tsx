import React, { useMemo, useState } from 'react';
import { Calendar, Edit3, Pause, Play, RotateCcw, SkipForward, Trash2, AlertTriangle } from 'lucide-react';
import {
  calculateWarmingCompletionPct,
  evaluateAccountWarmingEligibility,
  formatWarmingCooldownRemaining,
  getWarmingDaySpec,
  getWarmingPhaseLabelAr,
} from '../../engine/warmingAndScraperLogic';
import type { TelegramAccount, WarmingPlanProgress, WarmingPlanType } from '../../types/omni';
import { apiFetch } from '../../lib/apiClient';

interface GradualWarmingPanelProps {
  accounts: TelegramAccount[];
  warmingPlans: WarmingPlanProgress[];
  onRefreshState: () => Promise<void>;
}

interface EnhancedWarmingReportRow {
  accountId: string;
  phone: string;
  before: number;
  after: number;
  opsExecuted: number;
  status: 'ok' | 'skipped' | 'error';
  note: string;
}

export const GradualWarmingPanel: React.FC<GradualWarmingPanelProps> = ({
  accounts,
  warmingPlans,
  onRefreshState,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [planType, setPlanType] = useState<WarmingPlanType>('14d');
  const [customPlanDays, setCustomPlanDays] = useState<number>(14);
  const [cooldownHours, setCooldownHours] = useState<number>(23);
  const [planIntensity, setPlanIntensity] = useState<'light' | 'medium' | 'high'>('light');
  const [busy, setBusy] = useState(false);
  const [execAccountId, setExecAccountId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Inline Edit & Confirm Delete / Early Run
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [editTotalDays, setEditTotalDays] = useState<number>(14);
  const [editCooldownHours, setEditCooldownHours] = useState<number>(23);
  const [editIntensity, setEditIntensity] = useState<'light' | 'medium' | 'high'>('light');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmEarlyRunId, setConfirmEarlyRunId] = useState<string | null>(null);

  // Real Enhanced Warming MTProto options (only actually wired actions)
  const [intensity, setIntensity] = useState<'light' | 'medium' | 'high'>('light');
  const [warmToggles, setWarmToggles] = useState({
    readChannels: true,
    react: true,
    p2pChat: true,
    replyMessages: true,
  });
  const [closingReport, setClosingReport] = useState<EnhancedWarmingReportRow[]>([]);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const eligibleAccounts = useMemo(
    () => accounts.filter((a) => evaluateAccountWarmingEligibility(a, { requireConnected: false }).eligible),
    [accounts]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleAssignPlans = async () => {
    if (selectedIds.length === 0) {
      setErrorMsg('يرجى تحديد حساب مؤهل واحد على الأقل قبل تفعيل الخطة.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch('/api/warmer/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: selectedIds,
          planType,
          customTotalDays: customPlanDays,
          cooldownHours,
          intensity: planIntensity,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تفعيل خطة التسخين.');
      await onRefreshState();
      setSelectedIds([]);
      const skippedCount = Array.isArray(data.skippedIneligible) ? data.skippedIneligible.length : 0;
      setStatusMsg(
        `تم تعيين خطة التسخين (${customPlanDays} يوماً / فاصل ${cooldownHours} ساعة) لـ ${data.plans?.length ?? 0} حساب${
          skippedCount > 0 ? ` (تم تخطي ${skippedCount} حساب غير مؤهل)` : ''
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تفعيل الخطة.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunEnhancedWarming = async () => {
    if (selectedIds.length === 0) {
      setErrorMsg('يرجى تحديد حساب متصل واحد على الأقل لتشغيل التسخين المعزز الحقيقي.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    setClosingReport([]);
    try {
      const res = await apiFetch('/api/warmer/enhanced-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: selectedIds,
          intensity,
          toggles: warmToggles,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل التسخين المعزز.');
      const rows: EnhancedWarmingReportRow[] = Array.isArray(data.report) ? data.report : [];
      setClosingReport(rows);
      await onRefreshState();
      const okCount = rows.filter((r) => r.status === 'ok').length;
      const skipCount = rows.filter((r) => r.status === 'skipped').length;
      const errCount = rows.filter((r) => r.status === 'error').length;
      setStatusMsg(`انتهت جولة التسخين الفعلي عبر MTProto: نجح ${okCount} · تخطّي ${skipCount} · فشل ${errCount}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التسخين المعزز.');
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteToday = async (accountId: string, forceRun = false) => {
    setExecAccountId(accountId);
    setConfirmEarlyRunId(null);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/warmer/plans/${encodeURIComponent(accountId)}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRun }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ خطوة اليوم.');
      await onRefreshState();
      setStatusMsg(
        `تم تنفيذ اليوم ${data.executedDay} من الخطة بنجاح${
          data.executedLiveMtproto ? ` (قراءة ${data.readPosts} · تفاعل ${data.reactedCount})` : ''
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تنفيذ خطوة اليوم.');
    } finally {
      setExecAccountId(null);
    }
  };

  const handlePatchPlan = async (
    accountId: string,
    payload: Partial<{
      totalDays: number;
      cooldownHours: number;
      intensity: 'light' | 'medium' | 'high';
      isPaused: boolean;
      currentDay: number;
      isCompleted: boolean;
    }>,
    successText: string
  ) => {
    setExecAccountId(accountId);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/warmer/plans/${encodeURIComponent(accountId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تعديل الخطة.');
      setEditingPlanId(null);
      await onRefreshState();
      setStatusMsg(successText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تعديل الخطة.');
    } finally {
      setExecAccountId(null);
    }
  };

  const handleDeletePlan = async (accountId: string) => {
    setExecAccountId(accountId);
    setConfirmDeleteId(null);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/warmer/plans/${encodeURIComponent(accountId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إلغاء الخطة.');
      await onRefreshState();
      setStatusMsg('تم إلغاء خطة التسخين المتدرجة للحساب.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل الحذف.');
    } finally {
      setExecAccountId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Calendar className="w-5 h-5 text-sky-600 shrink-0" />
          <span>خطط التسخين المتدرجة (14 / 21 / 30 يوماً)</span>
        </div>
        <span className="text-xs text-slate-500">
          الخطط النشطة:{' '}
          <strong className="font-mono-tabular text-slate-700">{warmingPlans.filter((p) => !p.isCompleted && !p.isPaused).length}</strong>
          {' '}من <strong className="font-mono-tabular text-slate-700">{warmingPlans.length}</strong>
        </span>
      </div>

      <p className="text-xs text-slate-600 leading-relaxed">
        جدولة تصاعدية تلقائية تبدأ بالقراءة الصامتة للقنوات ثم التفاعل الخفيف والربط البيني ثم الانضمام الآمن، وتنفذ عبر جلسات MTProto المتصلة مع احترام الفاصل الزمني ومنع تسخين الحسابات المقيدة أو الاحتياطية.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div>
          <label htmlFor="gradual-plan-type" className="block text-xs font-medium text-slate-700 mb-1.5">
            قالب الخطة التصاعدية
          </label>
          <select
            id="gradual-plan-type"
            value={planType}
            onChange={(e) => {
              const next = e.target.value as WarmingPlanType;
              setPlanType(next);
              setCustomPlanDays(next === '30d' ? 30 : next === '21d' ? 21 : 14);
            }}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="14d">14 يوماً — قياسي</option>
            <option value="21d">21 يوماً — متوازن</option>
            <option value="30d">30 يوماً — عميق</option>
          </select>
        </div>

        <div>
          <label htmlFor="gradual-plan-days" className="block text-xs font-medium text-slate-700 mb-1.5">
            أيام الخطة (1–90)
          </label>
          <input
            id="gradual-plan-days"
            type="number"
            min={1}
            max={90}
            value={customPlanDays}
            onChange={(e) => setCustomPlanDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular bg-white"
          />
        </div>

        <div>
          <label htmlFor="gradual-plan-cooldown" className="block text-xs font-medium text-slate-700 mb-1.5">
            الفاصل (1–168 ساعة)
          </label>
          <input
            id="gradual-plan-cooldown"
            type="number"
            min={1}
            max={168}
            value={cooldownHours}
            onChange={(e) => setCooldownHours(Math.max(1, Math.min(168, Number(e.target.value) || 23)))}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular bg-white"
          />
        </div>

        <div>
          <label htmlFor="gradual-plan-intensity" className="block text-xs font-medium text-slate-700 mb-1.5">
            شدة الخطة
          </label>
          <select
            id="gradual-plan-intensity"
            value={planIntensity}
            onChange={(e) => setPlanIntensity(e.target.value as 'light' | 'medium' | 'high')}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="light">خفيفة وآمنة</option>
            <option value="medium">متوسطة</option>
            <option value="high">مكثفة</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={eligibleAccounts.length === 0}
            onClick={() =>
              setSelectedIds((prev) =>
                prev.length === eligibleAccounts.length ? [] : eligibleAccounts.map((a) => a.id)
              )
            }
            className="min-h-[42px] px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 whitespace-nowrap"
          >
            {selectedIds.length === eligibleAccounts.length && eligibleAccounts.length > 0
              ? 'إلغاء التحديد'
              : `تحديد المؤهل (${eligibleAccounts.length})`}
          </button>

          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={handleAssignPlans}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
          >
            {busy
              ? 'جاري التفعيل...'
              : selectedIds.length > 0
              ? `تفعيل (${selectedIds.length})`
              : 'حدد حساباً أولاً'}
          </button>
        </div>
      </div>

      {accounts.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
          {accounts.map((acc) => {
            const elig = evaluateAccountWarmingEligibility(acc, { requireConnected: false });
            const checked = selectedIds.includes(acc.id);
            return (
              <label
                key={acc.id}
                title={elig.reasonAr || ''}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-md text-xs transition-colors ${
                  !elig.eligible
                    ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                    : checked
                    ? 'bg-sky-50 text-slate-900 cursor-pointer'
                    : 'hover:bg-slate-50 text-slate-700 cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!elig.eligible}
                  checked={checked}
                  onChange={() => toggleSelect(acc.id)}
                  className="w-4 h-4 accent-sky-600 shrink-0 disabled:opacity-40"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-medium">{acc.displayName}</span>
                    <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500">
                      {acc.phone}
                    </span>
                  </div>
                  {!elig.eligible && (
                    <div className="text-[10px] text-amber-700 truncate">{elig.reasonAr}</div>
                  )}
                </div>
              </label>
            );
          })}
        </div>
      )}

      {statusMsg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">{statusMsg}</div>}
      {errorMsg && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">{errorMsg}</div>}

      {/* Real MTProto Enhanced Warming Pass */}
      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-slate-900">
            جولة التسخين الفوري الحقيقية عبر MTProto (قراءة قنوات + تفاعلات + محادثات بينية)
          </div>
          <span className="text-[11px] text-slate-500">
            تُنفَّذ فعلياً على الحسابات المحددة المتصلة فقط
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {([
            { k: 'readChannels' as const, label: 'قراءة قنوات حقيقية' },
            { k: 'react' as const, label: 'تفاعلات إيموجي متنوعة' },
            { k: 'p2pChat' as const, label: 'محادثات بينية P2P' },
            { k: 'replyMessages' as const, label: 'ردود متبادلة ثنائية' },
          ]).map((t) => (
            <label key={t.k} className="inline-flex items-center gap-1.5 p-2 rounded-lg bg-white border border-slate-200 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={warmToggles[t.k]}
                onChange={(e) => setWarmToggles({ ...warmToggles, [t.k]: e.target.checked })}
              />
              <span>{t.label}</span>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {([
              { id: 'light' as const, label: 'خفيف (آمن)' },
              { id: 'medium' as const, label: 'متوسط' },
              { id: 'high' as const, label: 'مكثف' },
            ]).map((lvl) => (
              <button
                key={lvl.id}
                type="button"
                onClick={() => setIntensity(lvl.id)}
                className={`px-3 py-1.5 rounded-lg border font-semibold ${
                  intensity === lvl.id ? 'bg-sky-600 text-white border-sky-600' : 'bg-white border-slate-300 text-slate-700'
                }`}
              >
                {lvl.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={() => void handleRunEnhancedWarming()}
            className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
          >
            {busy ? 'جاري التنفيذ عبر MTProto...' : `تشغيل التسخين الفعلي (${selectedIds.length})`}
          </button>
        </div>

        {closingReport.length > 0 && (
          <div className="border border-slate-200 bg-white rounded-lg p-3 space-y-2">
            <div className="font-bold text-slate-900">تقرير الجولة الفعلية وتغير مؤشر الجاهزية</div>
            <div className="divide-y divide-slate-100">
              {closingReport.map((r) => (
                <div key={r.accountId} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span dir="ltr" className="font-mono-tabular font-semibold">{r.phone}</span>
                    <span
                      className={`font-semibold ${
                        r.status === 'ok' ? 'text-emerald-700' : r.status === 'skipped' ? 'text-amber-700' : 'text-rose-700'
                      }`}
                    >
                      {r.status === 'ok' ? 'نجح' : r.status === 'skipped' ? 'تخطّي' : 'فشل'}
                    </span>
                    <span className="text-slate-600">{r.note}</span>
                  </div>
                  <span className="font-mono-tabular text-slate-700">
                    {r.before}% → <strong>{r.after}%</strong> ({r.opsExecuted} عملية)
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {warmingPlans.length === 0 ? (
        <div className="border-t border-slate-200 pt-4 text-xs text-slate-500">
          لا توجد خطط تسخين متدرجة نشطة حالياً. حدد حساباً مؤهلاً أعلاه واختر مدة الخطة لتشغيل التسخين التراكمي.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 border-t border-slate-200 pt-2">
          {warmingPlans.map((plan) => {
            const acc = accountMap.get(plan.accountId);
            const pct = calculateWarmingCompletionPct(plan);
            const spec = getWarmingDaySpec(plan);
            const isBusy = execAccountId === plan.accountId;
            const cooldown = formatWarmingCooldownRemaining(plan.lastExecutedAt, plan.cooldownHours ?? 23);
            const isEditing = editingPlanId === plan.accountId;
            const isConfirmingEarly = confirmEarlyRunId === plan.accountId;
            const isConfirmingDelete = confirmDeleteId === plan.accountId;

            return (
              <div key={plan.accountId} className="py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                      <span>{acc ? acc.displayName : plan.accountId}</span>
                      {acc && (
                        <span dir="ltr" className="font-mono-tabular text-xs font-normal text-slate-500">
                          {acc.phone}
                        </span>
                      )}
                      {plan.isPaused && (
                        <span className="text-[11px] font-semibold text-amber-700">· موقوفة مؤقتاً</span>
                      )}
                      {plan.isCompleted && (
                        <span className="text-[11px] font-semibold text-emerald-700">· مكتملة</span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 mt-0.5">
                      <span>
                        خطة <strong className="font-mono-tabular">{plan.totalDays}</strong> يوماً · اليوم{' '}
                        <strong className="font-mono-tabular">{plan.currentDay}</strong> من{' '}
                        <strong className="font-mono-tabular">{plan.totalDays}</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>شدة: {plan.intensity === 'high' ? 'مكثفة' : plan.intensity === 'medium' ? 'متوسطة' : 'خفيفة'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{plan.isCompleted ? 'مكتملة' : getWarmingPhaseLabelAr(spec.phase)}</span>
                      {!plan.isCompleted && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={`font-semibold ${cooldown.due ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {cooldown.labelAr}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!plan.isCompleted && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (!cooldown.due) {
                              setConfirmEarlyRunId(isConfirmingEarly ? null : plan.accountId);
                            } else {
                              void handleExecuteToday(plan.accountId, false);
                            }
                          }}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'جاري التنفيذ...' : cooldown.due ? 'تنفيذ خطوة اليوم' : 'تنفيذ مبكر'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          title={plan.isPaused ? 'استئناف الخطة' : 'إيقاف الخطة مؤقتاً'}
                          onClick={() =>
                            void handlePatchPlan(
                              plan.accountId,
                              { isPaused: !plan.isPaused },
                              plan.isPaused ? 'تم استئناف خطة التسخين.' : 'تم إيقاف خطة التسخين مؤقتاً.'
                            )
                          }
                          className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs flex items-center gap-1"
                        >
                          {plan.isPaused ? <Play className="w-3.5 h-3.5 text-emerald-700" /> : <Pause className="w-3.5 h-3.5 text-amber-700" />}
                          <span>{plan.isPaused ? 'استئناف' : 'إيقاف'}</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      title="تعديل الخطة"
                      aria-label={`تعديل خطة ${acc?.displayName ?? plan.accountId}`}
                      onClick={() => {
                        if (isEditing) {
                          setEditingPlanId(null);
                        } else {
                          setEditingPlanId(plan.accountId);
                          setEditTotalDays(plan.totalDays);
                          setEditCooldownHours(plan.cooldownHours ?? 23);
                          setEditIntensity(plan.intensity ?? 'light');
                        }
                      }}
                      className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>

                    {!plan.isCompleted && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title="تخطي لليوم التالي"
                        aria-label="تخطي لليوم التالي"
                        onClick={() =>
                          void handlePatchPlan(
                            plan.accountId,
                            {
                              currentDay: Math.min(plan.totalDays, plan.currentDay + 1),
                              isCompleted: plan.currentDay + 1 >= plan.totalDays,
                            },
                            'تم تقديم مؤشر الخطة لليوم التالي.'
                          )
                        }
                        className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      title="إعادة من اليوم الأول"
                      aria-label="إعادة الخطة من اليوم الأول"
                      onClick={() =>
                        void handlePatchPlan(
                          plan.accountId,
                          { currentDay: 1, isCompleted: false, isPaused: false },
                          'تمت إعادة الخطة إلى اليوم الأول.'
                        )
                      }
                      className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`حذف خطة ${acc?.displayName ?? plan.accountId}`}
                      onClick={() => setConfirmDeleteId(isConfirmingDelete ? null : plan.accountId)}
                      className="min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 hover:bg-rose-50 text-slate-600 hover:text-rose-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {isConfirmingEarly && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>لم ينقضِ الفاصل الزمني بعد ({cooldown.labelAr}). تشغيل خطوة اليوم مبكراً قد يرفع خطر FloodWait.</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmEarlyRunId(null)}
                        className="px-2.5 py-1 rounded border border-amber-300 bg-white text-slate-700"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExecuteToday(plan.accountId, true)}
                        className="px-2.5 py-1 rounded bg-amber-700 text-white font-semibold"
                      >
                        تأكيد التشغيل المبكر
                      </button>
                    </div>
                  </div>
                )}

                {isConfirmingDelete && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
                    <span>هل تريد حذف خطة التسخين لهذا الحساب نهائياً؟ لن تتأثر ساعات التسخين السابقة.</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1 rounded border border-rose-300 bg-white text-slate-700"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePlan(plan.accountId)}
                        className="px-2.5 py-1 rounded bg-rose-700 text-white font-semibold"
                      >
                        تأكيد الحذف
                      </button>
                    </div>
                  </div>
                )}

                {isEditing && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs items-end">
                    <label className="space-y-1">
                      <span className="text-slate-600">إجمالي الأيام</span>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={editTotalDays}
                        onChange={(e) => setEditTotalDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))}
                        className="w-full h-9 px-2 rounded border border-slate-300 bg-white font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">الفاصل (ساعة)</span>
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={editCooldownHours}
                        onChange={(e) => setEditCooldownHours(Math.max(1, Math.min(168, Number(e.target.value) || 23)))}
                        className="w-full h-9 px-2 rounded border border-slate-300 bg-white font-mono-tabular"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">الشدة</span>
                      <select
                        value={editIntensity}
                        onChange={(e) => setEditIntensity(e.target.value as 'light' | 'medium' | 'high')}
                        className="w-full h-9 px-2 rounded border border-slate-300 bg-white"
                      >
                        <option value="light">خفيفة</option>
                        <option value="medium">متوسطة</option>
                        <option value="high">مكثفة</option>
                      </select>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void handlePatchPlan(
                            plan.accountId,
                            { totalDays: editTotalDays, cooldownHours: editCooldownHours, intensity: editIntensity },
                            'تم حفظ تعديلات خطة التسخين.'
                          )
                        }
                        className="h-9 px-3 rounded bg-sky-600 text-white font-semibold"
                      >
                        حفظ
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPlanId(null)}
                        className="h-9 px-2.5 rounded border border-slate-300 bg-white text-slate-700"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}

                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${plan.isCompleted ? 'bg-emerald-600' : plan.isPaused ? 'bg-amber-400' : 'bg-sky-600'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-3">
                  <span>قراءة قنوات: <strong className="font-mono-tabular text-slate-800">{spec.channelReads}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>تفاعلات: <strong className="font-mono-tabular text-slate-800">{spec.reactions}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>محادثات P2P: <strong className="font-mono-tabular text-slate-800">{spec.meshChats}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>التقدم: <strong className="font-mono-tabular text-slate-800">{pct}%</strong></span>
                  {plan.lastExecutedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        آخر تنفيذ:{' '}
                        <span dir="ltr" className="font-mono-tabular text-slate-700">
                          {plan.lastExecutedAt.slice(0, 16).replace('T', ' ')}
                        </span>
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
