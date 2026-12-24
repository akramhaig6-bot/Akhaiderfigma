import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Check, Clock, Download, Eye, GitBranch, Play, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';

interface WorkflowStep {
  kind: string;
  label: string;
}

interface WorkflowRow {
  id: string;
  name: string;
  trigger_type: string;
  status: string;
  run_count: number;
  last_summary: string | null;
  steps: WorkflowStep[];
}

interface WorkflowTraceItem {
  kind: string;
  label: string;
  ok: boolean;
  deferred?: boolean;
  status?: 'ok' | 'deferred' | 'failed';
  detail: string;
}

interface AlertRow {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category: string;
  title: string;
  message: string;
  status: 'open' | 'acknowledged' | 'snoozed' | 'resolved' | string;
  created_at: string;
}

const STEP_CATALOG: WorkflowStep[] = [
  { kind: 'scrape', label: 'سحب الجمهور' },
  { kind: 'check_phones', label: 'فحص الأرقام' },
  { kind: 'clean', label: 'خط التنظيف (7 خطوات)' },
  { kind: 'segment', label: 'التصنيف والشرائح' },
  { kind: 'add_members', label: 'إضافة أعضاء' },
  { kind: 'dm_campaign', label: 'حملة مراسلة' },
  { kind: 'wait', label: 'انتظار زمني' },
  { kind: 'condition_health', label: 'شرط صحة الحساب' },
  { kind: 'notify', label: 'إشعار المشغل' },
];

const SEVERITY_STYLES: Record<string, string> = {
  critical: 'bg-rose-50 text-rose-700 border-rose-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
};

const STATUS_LABELS: Record<string, string> = {
  open: 'مفتوح',
  acknowledged: 'تم الإقرار',
  snoozed: 'مؤجّل',
  resolved: 'محلول',
};

export const WorkflowAndAlertsPanel: React.FC = () => {
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [wfName, setWfName] = useState('');
  const [wfTrigger, setWfTrigger] = useState('manual');
  const [selectedSteps, setSelectedSteps] = useState<WorkflowStep[]>([
    STEP_CATALOG[0],
    STEP_CATALOG[2],
    STEP_CATALOG[5],
    STEP_CATALOG[8],
  ]);

  // Alert creation & filters
  const [alertTitle, setAlertTitle] = useState('');
  const [alertMessage, setAlertMessage] = useState('');
  const [alertSeverity, setAlertSeverity] = useState<'info' | 'warning' | 'critical'>('warning');
  const [alertCategory, setAlertCategory] = useState('operations');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'acknowledged' | 'snoozed' | 'resolved'>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');

  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDeleteWfId, setConfirmDeleteWfId] = useState<string | null>(null);
  const [lastTrace, setLastTrace] = useState<{ workflowName: string; halted: boolean; items: WorkflowTraceItem[] } | null>(null);

  const load = useCallback(async () => {
    const [wRes, aRes] = await Promise.all([
      apiFetch('/api/ops/workflows'),
      apiFetch('/api/ops/alerts'),
    ]);
    if (wRes.ok) setWorkflows((await wRes.json()).workflows ?? []);
    if (aRes.ok) setAlerts((await aRes.json()).alerts ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredAlerts = useMemo(
    () =>
      alerts.filter((a) => {
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
        return true;
      }),
    [alerts, statusFilter, severityFilter]
  );

  const toggleCatalogStep = (step: WorkflowStep) => {
    setSelectedSteps((prev) => {
      const exists = prev.some((s) => s.kind === step.kind);
      return exists ? prev.filter((s) => s.kind !== step.kind) : [...prev, step];
    });
  };

  const updateAlertStatus = async (id: string, status: 'acknowledged' | 'snoozed' | 'resolved') => {
    setErrorMsg('');
    try {
      const snoozeUntil = status === 'snoozed' ? new Date(Date.now() + 2 * 3600 * 1000).toISOString() : null;
      const r = await apiFetch(`/api/ops/alerts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, snoozeUntil }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErrorMsg(d.error || 'تعذر تحديث حالة التنبيه.');
        return;
      }
      setAlerts(d.alerts ?? []);
      setNotice(`تم تحديث حالة التنبيه إلى: ${STATUS_LABELS[status]}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال لتحديث حالة التنبيه.');
    }
  };

  const handleDownloadSupportBundle = async () => {
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ops/diagnostics/support-bundle');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تنزيل حزمة الدعم.');
      }
      const bundle = await res.json();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ak-telehup-support-bundle-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('تم تنزيل حزمة الدعم الفني للتشخيص خالية من الأسرار وكلمات المرور.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تنزيل حزمة الدعم.');
    }
  };

  return (
    <div className="space-y-5 mt-6">
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="font-semibold">
            إخفاء
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="font-semibold">
            إخفاء
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Custom Workflow Step Builder */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">منشئ سلاسل العمل المؤتمتة (Workflow Chains)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!wfName.trim() || selectedSteps.length === 0) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/workflows', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ name: wfName, triggerType: wfTrigger, steps: selectedSteps }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) return setErrorMsg(d.error || 'تعذر حفظ سلسلة العمل.');
                setWorkflows(d.workflows ?? []);
                setWfName('');
                setNotice('تم حفظ سلسلة العمل المخصّصة بنجاح.');
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ سلسلة العمل.');
              }
            }}
            className="space-y-2.5 text-xs"
          >
            <div className="flex flex-wrap gap-2">
              <input placeholder="اسم السلسلة (مثال: استقطاب يومي)" value={wfName} onChange={(e) => setWfName(e.target.value)} className="flex-1 min-w-[160px] h-9 px-2.5 border border-slate-300 rounded-lg" />
              <select value={wfTrigger} onChange={(e) => setWfTrigger(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg">
                <option value="manual">تشغيل يدوي</option>
                <option value="schedule">جدول زمني</option>
                <option value="reply_event">عند تلقي رد</option>
                <option value="account_event">حدث حساب</option>
              </select>
            </div>
            {wfTrigger !== 'manual' && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                ملاحظة: المشغّلات التلقائية ({wfTrigger}) تُحفظ كإعداد جاهز للربط، حالياً يتم التنفيذ يدوياً عبر زر التشغيل.
              </p>
            )}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-700">اختر خطوات السلسلة ({selectedSteps.length} محددة):</div>
              <div className="flex flex-wrap gap-1.5">
                {STEP_CATALOG.map((step) => {
                  const active = selectedSteps.some((s) => s.kind === step.kind);
                  return (
                    <button
                      key={step.kind}
                      type="button"
                      onClick={() => toggleCatalogStep(step)}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {step.label}
                    </button>
                  );
                })}
              </div>
              {selectedSteps.length > 0 && (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                  المسار: {selectedSteps.map((s) => s.label).join(' ← ')}
                </div>
              )}
            </div>
            <button type="submit" disabled={!wfName.trim() || selectedSteps.length === 0} className="w-full h-9 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50">
              إنشاء سلسلة العمل
            </button>
          </form>

          <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
            {workflows.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد سلاسل عمل بعد.</p>
            ) : (
              workflows.map((w) => (
                <div key={w.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{w.name} ({w.run_count} تشغيل · {w.trigger_type})</div>
                    <div className="text-slate-500 truncate">{w.steps.map((s) => s.label).join(' ← ')}</div>
                    {w.last_summary && <div className="text-emerald-700 mt-0.5">{w.last_summary}</div>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`تشغيل ${w.name}`}
                      onClick={async () => {
                        setErrorMsg('');
                        setNotice('');
                        try {
                          const r = await apiFetch(`/api/ops/workflows/${w.id}/run`, { method: 'POST' });
                          const d = await r.json().catch(() => ({}));
                          if (!r.ok) return setErrorMsg(d.error || 'تعذر تشغيل سلسلة العمل.');
                          setWorkflows(d.workflows ?? []);
                          setNotice(d.summary);
                          if (Array.isArray(d.trace)) {
                            setLastTrace({ workflowName: w.name, halted: Boolean(d.halted), items: d.trace });
                          }
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'تعذر تشغيل سلسلة العمل.');
                        }
                      }}
                      className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-lg"
                    >
                      <Play className="w-4 h-4" />
                    </button>
                    {confirmDeleteWfId === w.id ? (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setErrorMsg('');
                            try {
                              const r = await apiFetch(`/api/ops/workflows/${w.id}`, { method: 'DELETE' });
                              const d = await r.json().catch(() => ({}));
                              if (!r.ok) return setErrorMsg(d.error || 'تعذر حذف السلسلة.');
                              setWorkflows(d.workflows ?? []);
                              setConfirmDeleteWfId(null);
                              setNotice(`تم حذف سلسلة العمل «${w.name}».`);
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف السلسلة.');
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold"
                        >
                          حذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteWfId(null)}
                          className="px-1 py-0.5 text-[11px] text-slate-500"
                        >
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`حذف ${w.name}`}
                        onClick={() => setConfirmDeleteWfId(w.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
          {lastTrace && (
            <div className={`p-3 rounded-lg border text-xs space-y-1.5 ${lastTrace.halted ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
              <div className="flex items-center justify-between font-bold text-slate-900">
                <span>سجل خطوات آخر تشغيل: {lastTrace.workflowName}</span>
                <button type="button" onClick={() => setLastTrace(null)} className="text-[11px] font-normal text-slate-500 hover:text-slate-900">
                  إخفاء
                </button>
              </div>
              <ul className="space-y-1">
                {lastTrace.items.map((t, idx) => {
                  const isDeferred = t.status === 'deferred' || t.deferred;
                  return (
                    <li key={`${t.kind}-${idx}`} className="flex items-start gap-2">
                      <span
                        className={`font-bold ${
                          isDeferred ? 'text-amber-700' : t.ok ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {isDeferred ? '⏸' : t.ok ? '✓' : '✕'}
                      </span>
                      <span>
                        <strong className="text-slate-800">{t.label}:</strong>{' '}
                        <span className={isDeferred ? 'text-amber-800 font-medium' : 'text-slate-600'}>{t.detail}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* Operational Alerts Center & Support Bundle */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">مركز التنبيهات التشغيلية وحزمة الدعم</h3>
            </div>
            <button
              type="button"
              onClick={handleDownloadSupportBundle}
              className="min-h-[34px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              حزمة الدعم (بدون أسرار)
            </button>
          </div>

          {/* Create Alert Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!alertTitle.trim() || !alertMessage.trim()) return;
              setErrorMsg('');
              setNotice('');
              try {
                const r = await apiFetch('/api/ops/alerts', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    title: alertTitle,
                    message: alertMessage,
                    severity: alertSeverity,
                    category: alertCategory,
                  }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(d.error || 'تعذر تسجيل التنبيه التشغيلي.');
                  return;
                }
                setAlerts(d.alerts ?? []);
                setAlertTitle('');
                setAlertMessage('');
                setNotice('تم تسجيل التنبيه التشغيلي بنجاح.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء تسجيل التنبيه.');
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-200"
          >
            <input placeholder="عنوان التنبيه" value={alertTitle} onChange={(e) => setAlertTitle(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white" />
            <div className="flex gap-1.5">
              <select value={alertSeverity} onChange={(e) => setAlertSeverity(e.target.value as typeof alertSeverity)} className="flex-1 h-8 px-1.5 border border-slate-300 rounded-lg bg-white">
                <option value="info">معلومات</option>
                <option value="warning">تحذير</option>
                <option value="critical">حرج</option>
              </select>
              <select value={alertCategory} onChange={(e) => setAlertCategory(e.target.value)} className="flex-1 h-8 px-1.5 border border-slate-300 rounded-lg bg-white">
                <option value="operations">عمليات</option>
                <option value="health">صحة</option>
                <option value="proxy">بروكسي</option>
                <option value="security">أمان</option>
              </select>
            </div>
            <input placeholder="تفاصيل التنبيه والإجراء المطلوب" value={alertMessage} onChange={(e) => setAlertMessage(e.target.value)} className="col-span-2 h-8 px-2 border border-slate-300 rounded-lg bg-white" />
            <button type="submit" className="col-span-2 h-8 rounded-lg bg-slate-900 text-white font-semibold flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" />
              إضافة تنبيه تشغيلي
            </button>
          </form>

          {/* Filters */}
          <div className="flex flex-wrap gap-2 text-[11px]">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white">
              <option value="all">كل الحالات ({alerts.length})</option>
              <option value="open">مفتوح</option>
              <option value="acknowledged">تم الإقرار</option>
              <option value="snoozed">مؤجّل</option>
              <option value="resolved">محلول</option>
            </select>
            <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white">
              <option value="all">كل المستويات</option>
              <option value="critical">حرج فقط</option>
              <option value="warning">تحذير</option>
              <option value="info">معلومات</option>
            </select>
          </div>

          <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
            {filteredAlerts.length === 0 ? (
              <p className="text-slate-500 py-3">لا توجد تنبيهات مطابقة للتصفية الحالية.</p>
            ) : (
              filteredAlerts.map((a) => (
                <div key={a.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${SEVERITY_STYLES[a.severity] ?? SEVERITY_STYLES.info}`}>
                        {a.severity}
                      </span>
                      <span className="font-semibold text-slate-900">{a.title}</span>
                      <span className="text-[10px] text-slate-500">({STATUS_LABELS[a.status] ?? a.status})</span>
                    </div>
                    <div className="text-slate-600">{a.message}</div>
                  </div>
                  {a.status !== 'resolved' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateAlertStatus(a.id, 'acknowledged')}
                        className="p-1 text-sky-600 hover:bg-sky-50 rounded"
                        title="إقرار"
                        aria-label="إقرار التنبيه"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateAlertStatus(a.id, 'snoozed')}
                        className="p-1 text-amber-600 hover:bg-amber-50 rounded"
                        title="تأجيل ساعتين"
                        aria-label="تأجيل التنبيه"
                      >
                        <Clock className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateAlertStatus(a.id, 'resolved')}
                        className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                        title="حل"
                        aria-label="حل التنبيه"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
