import React, { useEffect, useState } from 'react';
import { BrushCleaning, Download, Pause, Play, Square, X } from 'lucide-react';
import { sanitizeCsvCell } from '../../../engine/omniLogic';
import { buildEventsUrl, apiFetch } from '../../../lib/apiClient';
import type { AccountPool, TelegramAccount } from '../../../types/omni';

interface JanitorReportRow {
  accountId: string;
  phone: string;
  status: 'ok' | 'preview' | 'skipped_locked' | 'flood_wait' | 'error' | 'cancelled';
  groupsLeft: number;
  groupsProtected: number;
  groupsCandidateCount?: number;
  messagesDeleted: number;
  dmsCleared: number;
  contactsDeleted: number;
  sessionsReset: boolean;
  cacheCleared: boolean;
  error?: string;
}

interface AccountJanitorModalProps {
  open: boolean;
  accounts: TelegramAccount[];
  pools: AccountPool[];
  selectedIds: string[];
  onClose: () => void;
  onRefreshState: () => Promise<void>;
}

export const AccountJanitorModal: React.FC<AccountJanitorModalProps> = ({
  open,
  accounts,
  pools,
  selectedIds,
  onClose,
  onRefreshState,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [scope, setScope] = useState<'selected' | 'pool' | 'all_active'>(selectedIds.length > 0 ? 'selected' : 'all_active');
  const [poolId, setPoolId] = useState(pools[0]?.id ?? '');

  // 6 Janitor Toggles
  const [leaveRandomGroups, setLeaveRandomGroups] = useState(true);
  const [keepLatestGroups, setKeepLatestGroups] = useState(5);
  const [deleteMyOldMessages, setDeleteMyOldMessages] = useState(false);
  const [clearDmChats, setClearDmChats] = useState(false);
  const [deleteAutoContacts, setDeleteAutoContacts] = useState(false);
  const [resetCorruptedSessions, setResetCorruptedSessions] = useState(false);
  const [clearLocalCache, setClearLocalCache] = useState(true);

  const [minDelaySec, setMinDelaySec] = useState(2);
  const [maxDelaySec, setMaxDelaySec] = useState(6);

  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [isDryRunMode, setIsDryRunMode] = useState(false);
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [total, setTotal] = useState(0);
  const [reports, setReports] = useState<JanitorReportRow[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setScope(selectedIds.length > 0 ? 'selected' : 'all_active');
    setErrorMsg('');
  }, [open, selectedIds.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, running, onClose]);

  useEffect(() => {
    if (!open) return;
    const es = new EventSource(buildEventsUrl());
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === 'janitor_progress') {
          setRunning(Boolean(msg.running));
          setPaused(Boolean(msg.paused));
          setProcessed(Number(msg.processed || 0));
          setTotal(Number(msg.total || 0));
        }
      } catch {
        // ignore
      }
    };
    es.onerror = () => {
      setErrorMsg((prev) => prev || 'انقطع بث التقدم المباشر مؤقتاً — يمكنك متابعة النتائج بعد اكتمال العملية.');
    };
    return () => es.close();
  }, [open]);

  useEffect(() => {
    if (!open || !running) return;
    const id = window.setInterval(async () => {
      try {
        const res = await apiFetch('/api/accounts-hub/janitor/status');
        if (!res.ok) return;
        const data = await res.json();
        setRunning(Boolean(data.running));
        setPaused(Boolean(data.paused));
        setProcessed(Number(data.processed ?? 0));
        setTotal(Number(data.total ?? 0));
        if (Array.isArray(data.reports)) setReports(data.reports);
        if (!data.running) {
          await onRefreshState();
        }
      } catch {
        // ignore transient poll error
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [open, running, onRefreshState]);

  if (!open) return null;

  const targetCount =
    scope === 'selected'
      ? selectedIds.length
      : scope === 'pool'
      ? accounts.filter((a) => a.poolId === poolId && a.role !== 'reserve').length
      : accounts.filter((a) => a.role !== 'reserve').length;

  const hasDestructiveSelected = resetCorruptedSessions || deleteAutoContacts || deleteMyOldMessages;

  const handleStart = async (dryRun = false) => {
    if (!dryRun && hasDestructiveSelected && !confirmDestructive) {
      setErrorMsg('يرجى تفعيل مربع تأكيد الإجراءات غير القابلة للتراجع قبل التشغيل الفعلي.');
      return;
    }
    const safeMin = targetCount > 1 ? Math.max(1, minDelaySec) : Math.max(0, minDelaySec);
    const safeMax = Math.max(safeMin, maxDelaySec);
    setMinDelaySec(safeMin);
    setMaxDelaySec(safeMax);
    setStep(4);
    setIsDryRunMode(dryRun);
    setRunning(true);
    setErrorMsg('');
    setReports([]);
    setProcessed(0);
    setTotal(targetCount);
    try {
      const res = await apiFetch('/api/accounts-hub/janitor/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: scope === 'selected' ? selectedIds : undefined,
          poolId: scope === 'pool' ? poolId : undefined,
          leaveRandomGroups,
          keepLatestGroups,
          deleteMyOldMessages,
          clearDmChats,
          deleteAutoContacts,
          resetCorruptedSessions,
          clearLocalCache,
          minDelaySec: safeMin,
          maxDelaySec: safeMax,
          excludeDestinations: true,
          dryRun,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل منظف الحسابات.');
      setReports(data.reports ?? []);
      setProcessed(data.processed ?? 0);
      setTotal(data.total ?? 0);
      setRunning(Boolean(data.running));
      if (!data.running) {
        await onRefreshState();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التنظيف.');
      setRunning(false);
    }
  };

  const handlePauseToggle = async () => {
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/janitor/pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: !paused }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تغيير حالة الإيقاف المؤقت.');
      setPaused(!paused);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تغيير حالة التنظيف.');
    }
  };

  const handleCancel = async () => {
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/janitor/cancel', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إلغاء عملية التنظيف.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل إلغاء التنظيف.');
    }
  };

  const handleExportCsv = () => {
    const lines = [
      'phone,status,groupsLeft,groupsProtected,messagesDeleted,dmsCleared,contactsDeleted,sessionsReset,cacheCleared,error',
      ...reports.map((r) =>
        [
          sanitizeCsvCell(r.phone),
          sanitizeCsvCell(r.status),
          r.groupsLeft,
          r.groupsProtected,
          r.messagesDeleted,
          r.dmsCleared,
          r.contactsDeleted,
          r.sessionsReset ? 'yes' : 'no',
          r.cacheCleared ? 'yes' : 'no',
          sanitizeCsvCell(r.error || ''),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `janitor-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden text-xs">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <BrushCleaning className="w-4 h-4 text-sky-700" />
            <span>منظّف الحسابات (Account Janitor) — خطوة {step} من 4</span>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-1.5 rounded-lg hover:bg-slate-200/70">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">{errorMsg}</div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <div className="font-bold text-slate-900">1. تحديد النطاق (الحسابات الاحتياطية Reserve معزولة تلقائياً)</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'selected' as const, label: `المحددة (${selectedIds.length})` },
                  { id: 'pool' as const, label: 'مجمع محدد' },
                  { id: 'all_active' as const, label: 'كل الحسابات النشطة' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setScope(opt.id)}
                    className={`min-h-[42px] px-3 rounded-xl border font-semibold ${
                      scope === opt.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {scope === 'pool' && (
                <select
                  value={poolId}
                  onChange={(e) => setPoolId(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white"
                >
                  {pools.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <div className="text-slate-600">
                سيتم فحص وتنظيف <strong className="font-mono-tabular text-slate-900">{targetCount}</strong> حساب مع احترام قفل انشغال الحساب (`account_busy_lock`).
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-2.5">
              <div className="font-bold text-slate-900">
                2. اختيار عمليات التنظيف (يتم استثناء مجموعات الأهداف destinations افتراضياً)
              </div>
              <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200">
                <span className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={leaveRandomGroups} onChange={(e) => setLeaveRandomGroups(e.target.checked)} />
                  مغادرة المجموعات العشوائية (مع الاحتفاظ بآخر X)
                </span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={keepLatestGroups}
                  onChange={(e) => setKeepLatestGroups(Number(e.target.value) || 0)}
                  className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular"
                />
              </label>
              {[
                { val: deleteMyOldMessages, set: setDeleteMyOldMessages, label: 'حذف رسائلي القديمة من المجموعات' },
                { val: clearDmChats, set: setClearDmChats, label: 'تنظيف محادثات الرسائل الخاصة (DM)' },
                { val: deleteAutoContacts, set: setDeleteAutoContacts, label: 'حذف جهات الاتصال المضافة تلقائياً (غير المتبادلة)' },
                { val: resetCorruptedSessions, set: setResetCorruptedSessions, label: 'إعادة ضبط الجلسات الأخرى المعطوبة (مع حفظ الجلسة الحالية)' },
                { val: clearLocalCache, set: setClearLocalCache, label: 'مسح الكاش المحلي وتحديث طابع الفحص' },
              ].map((t) => (
                <label key={t.label} className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer font-semibold">
                  <input type="checkbox" checked={t.val} onChange={(e) => t.set(e.target.checked)} />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="font-bold text-slate-900">3. نطاق التأخير الزمني بين الحسابات (ثوانٍ)</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">الحد الأدنى (ث)</label>
                  <input
                    type="number"
                    min={targetCount > 1 ? 1 : 0}
                    max={30}
                    value={minDelaySec}
                    onChange={(e) => setMinDelaySec(Math.max(targetCount > 1 ? 1 : 0, Number(e.target.value) || 0))}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">الحد الأقصى (ث)</label>
                  <input
                    type="number"
                    min={Math.max(minDelaySec, targetCount > 1 ? 1 : 0)}
                    max={60}
                    value={maxDelaySec}
                    onChange={(e) => setMaxDelaySec(Math.max(minDelaySec, Number(e.target.value) || 0))}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                <div>سيتم تخطي أي حساب مشغول تلقائياً وحماية جميع مجموعات الأهداف (destinations) والجلسة الحالية لهذه الأداة.</div>
                {hasDestructiveSelected && (
                  <label className="flex items-start gap-2 pt-1 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDestructive}
                      onChange={(e) => setConfirmDestructive(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>أؤكد تنفيذ إجراءات الحذف وإعادة ضبط الجلسات غير القابلة للتراجع على الحسابات المحددة.</span>
                  </label>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900">
                  4. {isDryRunMode ? 'نتيجة المعاينة (بدون تنفيذ فعلي)' : 'التقدم المباشر'} ({processed} / {total})
                </div>
                <div className="flex items-center gap-1.5">
                  {running && (
                    <>
                      <button type="button" onClick={handlePauseToggle} className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 flex items-center gap-1 font-semibold">
                        {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                        <span>{paused ? 'استئناف' : 'إيقاف مؤقت'}</span>
                      </button>
                      <button type="button" onClick={handleCancel} className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 text-white flex items-center gap-1 font-semibold">
                        <Square className="w-3.5 h-3.5" />
                        <span>إلغاء</span>
                      </button>
                    </>
                  )}
                  {reports.length > 0 && (
                    <button type="button" onClick={handleExportCsv} className="min-h-[32px] px-2.5 rounded-lg bg-slate-900 text-white flex items-center gap-1 font-semibold">
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير CSV</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all"
                  style={{ width: `${total > 0 ? Math.round((processed / total) * 100) : 0}%` }}
                />
              </div>
              {reports.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-56 overflow-y-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-1.5 px-2.5">الحساب</th>
                        <th className="py-1.5 px-2.5">الحالة</th>
                        <th className="py-1.5 px-2.5">مجموعات (مغادرة/محمية)</th>
                        <th className="py-1.5 px-2.5">DM/رسائل/جهات</th>
                        <th className="py-1.5 px-2.5">ملاحظات / خطأ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {reports.map((r) => (
                        <tr key={r.accountId}>
                          <td className="py-1.5 px-2.5 font-mono-tabular" dir="ltr">{r.phone}</td>
                          <td className="py-1.5 px-2.5 font-semibold">
                            <span
                              className={
                                r.status === 'ok'
                                  ? 'text-emerald-700'
                                  : r.status === 'error'
                                  ? 'text-rose-700'
                                  : r.status === 'skipped_locked'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                              }
                            >
                              {r.status === 'ok'
                                ? 'ناجح'
                                : r.status === 'preview'
                                ? 'معاينة'
                                : r.status === 'flood_wait'
                                ? 'FloodWait'
                                : r.status === 'skipped_locked'
                                ? 'مشغول (تم تخطيه)'
                                : r.status === 'cancelled'
                                ? 'ملغى'
                                : 'فشل'}
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 font-mono-tabular">
                            {r.status === 'preview' ? `${r.groupsCandidateCount ?? 0} مرشح` : r.groupsLeft} / {r.groupsProtected}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono-tabular">{r.dmsCleared} / {r.messagesDeleted} / {r.contactsDeleted}</td>
                          <td className="py-1.5 px-2.5 text-rose-700">{r.error || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
            <button
              type="button"
              disabled={step === 1 || running}
              onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
              className="min-h-[38px] px-4 rounded-lg border border-slate-300 disabled:opacity-40 font-semibold"
            >
              السابق
            </button>
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
                className="min-h-[38px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
              >
                التالي
              </button>
            ) : step === 3 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={targetCount === 0}
                  onClick={() => void handleStart(true)}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 font-semibold"
                >
                  معاينة (بدون حذف)
                </button>
                <button
                  type="button"
                  disabled={targetCount === 0 || (hasDestructiveSelected && !confirmDestructive)}
                  onClick={() => void handleStart(false)}
                  className="min-h-[38px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold"
                >
                  بدء التنظيف الآن ({targetCount})
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] px-5 rounded-lg bg-slate-900 text-white font-semibold"
              >
                إغلاق
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
