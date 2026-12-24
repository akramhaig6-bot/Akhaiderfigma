import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, DollarSign, Download, FileSpreadsheet, Save, Search, ShieldCheck, TrendingUp } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { ErrorDictionaryEntry, LeadQualityBreakdown, ReportPresetId, SourceQualityRow } from '../../../engine/operationsLogic';

interface AnalyticsFullData {
  avgHealthScore: number;
  proxyCoverage: { coveragePct: number; uncoveredAccounts: number };
  proxiesOnline: number;
  proxiesTotal: number;
  leadsBreakdown: LeadQualityBreakdown;
  sourceRanking: SourceQualityRow[];
  crmFunnel: {
    stages: Array<{ id: string; labelAr: string; count: number; totalValue: number }>;
    totalDeals: number;
    totalPipelineValue: number;
    wonValue: number;
  };
  costSettings: {
    accounts_cost_usd: number;
    proxies_cost_usd: number;
    ai_budget_usd: number;
    other_cost_usd: number;
    monthly_budget_cap_usd: number;
  };
  costRoi: {
    totalCostUsd: number;
    costPerLead: number;
    costPerReply: number;
    costPerMember: number;
    roiPct: number;
    budgetUtilizationPct: number;
    overBudget: boolean;
  };
  destinationsSummary: { count: number; totalMembers: number; totalCapacity: number };
  alertsSummary: { open: number; critical: number; resolved: number };
  channelReputationCount: number;
  tasksTotal: number;
  errorDictionary: ErrorDictionaryEntry[];
  savedReports: Array<{ id: string; preset: string; title_ar: string; created_at: string; payload: Record<string, unknown> }>;
}

const REPORT_PRESETS: Array<{ id: ReportPresetId; label: string }> = [
  { id: 'daily-ops', label: 'العمليات اليومية' },
  { id: 'weekly-health', label: 'الصحة الأسبوعية' },
  { id: 'campaign-summary', label: 'ملخص الحملات وCRM' },
  { id: 'data-quality', label: 'جودة البيانات' },
  { id: 'compliance-pack', label: 'حزمة الامتثال' },
];

export const AnalyticsOperationsPanel: React.FC = () => {
  const [data, setData] = useState<AnalyticsFullData | null>(null);
  const [errorQuery, setErrorQuery] = useState('');
  const [costForm, setCostForm] = useState({
    accountsCostUsd: 0,
    proxiesCostUsd: 0,
    aiBudgetUsd: 0,
    otherCostUsd: 0,
    monthlyBudgetCapUsd: 0,
  });
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async () => {
    try {
      setErrorMsg('');
      const res = await apiFetch('/api/ops/analytics/full');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || 'تعذر تحميل بيانات التحليلات المتقاطعة.');
        return;
      }
      const json = (await res.json()) as AnalyticsFullData;
      setData(json);
      setCostForm({
        accountsCostUsd: json.costSettings?.accounts_cost_usd ?? 0,
        proxiesCostUsd: json.costSettings?.proxies_cost_usd ?? 0,
        aiBudgetUsd: json.costSettings?.ai_budget_usd ?? 0,
        otherCostUsd: json.costSettings?.other_cost_usd ?? 0,
        monthlyBudgetCapUsd: json.costSettings?.monthly_budget_cap_usd ?? 0,
      });
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم أثناء تحميل التحليلات.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const downloadJson = (filename: string, obj: unknown) => {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCsv = async (kind: 'leads' | 'sources' | 'crm' | 'errors', label: string) => {
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/ops/analytics/export-csv?kind=${kind}`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || `تعذر تصدير «${label}».`);
        return;
      }
      const buf = await res.arrayBuffer();
      const blob = new Blob([buf], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ak-telehup-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`تم تصدير «${label}» بصيغة CSV متوافقة مع Excel.`);
    } catch {
      setErrorMsg(`تعذر الاتصال بالخادم لتصدير «${label}».`);
    }
  };

  if (!data) {
    return errorMsg ? (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800 mt-6 flex items-center justify-between gap-3">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-1 rounded-lg bg-rose-700 text-white font-semibold hover:bg-rose-800"
        >
          إعادة المحاولة
        </button>
      </div>
    ) : (
      <div className="bg-white border border-slate-200 rounded-xl p-5 text-xs text-slate-500 mt-6">
        جاري تحميل التحليلات المتقاطعة وتقارير التكلفة وقاموس الأخطاء...
      </div>
    );
  }

  const filteredErrors = data.errorDictionary.filter((e) => {
    const q = errorQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      e.code.toLowerCase().includes(q) ||
      e.meaningAr.toLowerCase().includes(q) ||
      e.autoActionAr.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5 mt-6">
      {errorMsg && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{errorMsg}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

      {/* Cross-Domain Executive Tiles */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-slate-500">متوسط صحة الحسابات</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{data.avgHealthScore}%</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-slate-500">تغطية البروكسيات</div>
          <div className="text-2xl font-bold font-mono-tabular text-sky-700 mt-1">
            {data.proxiesTotal === 0 ? '—' : `${data.proxyCoverage.coveragePct}%`}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">متصل: {data.proxiesOnline}/{data.proxiesTotal}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-slate-500">درجة جودة البيانات</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-700 mt-1">{data.leadsBreakdown.compositeScore}/100</div>
          <div className="text-[11px] text-slate-500 mt-0.5">قابل للوصول: {data.leadsBreakdown.reachabilityPct}%</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-slate-500">قيمة خط المبيعات CRM</div>
          <div className="text-2xl font-bold font-mono-tabular text-indigo-700 mt-1">${data.crmFunnel.totalPipelineValue.toLocaleString('en-US')}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{data.crmFunnel.totalDeals} صفقة</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-slate-500">التنبيهات المفتوحة</div>
          <div className={`text-2xl font-bold font-mono-tabular mt-1 ${data.alertsSummary.critical > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
            {data.alertsSummary.open}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">حرجة: {data.alertsSummary.critical}</div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Cost & ROI Ledger */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">التكلفة والعائد على الاستثمار (Cost & ROI)</h3>
            </div>
            <button
              type="button"
              onClick={async () => {
                setErrorMsg('');
                setNotice('');
                try {
                  const res = await apiFetch('/api/ops/analytics/cost-settings', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(costForm),
                  });
                  if (!res.ok) {
                    const d = await res.json().catch(() => ({}));
                    setErrorMsg(d.error || 'تعذر حفظ بنود التكلفة.');
                    return;
                  }
                  setNotice('تم تحديث بنود التكلفة والميزانية الشهرية.');
                  await load();
                } catch {
                  setErrorMsg('تعذر الاتصال بالخادم أثناء حفظ بنود التكلفة.');
                }
              }}
              className="min-h-[34px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" />
              حفظ التكاليف
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(
              [
                ['accountsCostUsd', 'تكلفة الحسابات ($)'],
                ['proxiesCostUsd', 'تكلفة البروكسيات ($)'],
                ['aiBudgetUsd', 'تكلفة AI ($)'],
                ['otherCostUsd', 'بنود أخرى ($)'],
                ['monthlyBudgetCapUsd', 'سقف الميزانية ($)'],
              ] as const
            ).map(([k, lbl]) => (
              <label key={k} className="space-y-1 text-slate-600">
                <span>{lbl}</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={costForm[k] || ''}
                  onChange={(e) => setCostForm((p) => ({ ...p, [k]: Number(e.target.value) || 0 }))}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular text-slate-900"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2 border-t border-slate-100">
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500">إجمالي التكلفة</div>
              <div className="font-mono-tabular font-bold text-slate-900">${data.costRoi.totalCostUsd}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500">تكلفة العميل</div>
              <div className="font-mono-tabular font-bold text-slate-900">${data.costRoi.costPerLead}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500">تكلفة الرد</div>
              <div className="font-mono-tabular font-bold text-slate-900">${data.costRoi.costPerReply}</div>
            </div>
            <div className={`p-2.5 rounded-lg ${data.costRoi.overBudget ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
              <div>ROI</div>
              <div className="font-mono-tabular font-bold flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5" />
                {data.costRoi.roiPct}%
              </div>
            </div>
          </div>
          {data.costRoi.overBudget && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              تنبيه: تجاوزت التكلفة الفعلية سقف الميزانية الشهري ({data.costRoi.budgetUtilizationPct}%).
            </div>
          )}
        </section>

        {/* Pre-built Reports & History */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">التقارير الجاهزة وحزمة الدعم التشخيصية</h3>
            </div>
            <button
              type="button"
              onClick={async () => {
                setErrorMsg('');
                setNotice('');
                try {
                  const res = await apiFetch('/api/ops/diagnostics/support-bundle');
                  if (!res.ok) {
                    const d = await res.json().catch(() => ({}));
                    setErrorMsg(d.error || 'تعذر تنزيل حزمة الدعم الفني.');
                    return;
                  }
                  downloadJson(`ak-telehup-support-${new Date().toISOString().slice(0, 10)}.json`, await res.json());
                  setNotice('تم تنزيل حزمة الدعم الفني الخالية من الأسرار.');
                } catch {
                  setErrorMsg('تعذر الاتصال بالخادم أثناء تنزيل حزمة الدعم.');
                }
              }}
              className="text-xs font-semibold text-sky-700 hover:underline flex items-center gap-1"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              حزمة الدعم
            </button>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {REPORT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={async () => {
                  setErrorMsg('');
                  setNotice('');
                  try {
                    const res = await apiFetch(`/api/ops/analytics/reports/${p.id}`, { method: 'POST' });
                    if (!res.ok) {
                      const d = await res.json().catch(() => ({}));
                      setErrorMsg(d.error || `تعذر توليد تقرير «${p.label}».`);
                      return;
                    }
                    const d = await res.json();
                    downloadJson(`${p.id}-${new Date().toISOString().slice(0, 10)}.json`, d.report);
                    setNotice(`تم توليد وتنزيل «${p.label}».`);
                    await load();
                  } catch {
                    setErrorMsg(`تعذر الاتصال بالخادم أثناء توليد «${p.label}».`);
                  }
                }}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-medium text-slate-800 flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5 text-sky-600" />
                {p.label}
              </button>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
            <div className="text-[11px] font-semibold text-slate-600">تصدير CSV (UTF-8 BOM متوافق مع Excel):</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['leads', 'قائمة العملاء'],
                  ['sources', 'جودة المصادر'],
                  ['crm', 'قمع المبيعات CRM'],
                  ['errors', 'قاموس الأخطاء'],
                ] as const
              ).map(([kind, lbl]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => void downloadCsv(kind, lbl)}
                  className="h-8 px-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 font-semibold flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  CSV: {lbl}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-slate-100 text-xs max-h-40 overflow-y-auto pt-1">
            {data.savedReports.length === 0 ? (
              <p className="text-slate-500 py-2">لم تُحفظ تقارير بعد.</p>
            ) : (
              data.savedReports.slice(0, 8).map((r) => (
                <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{r.title_ar}</div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">{r.created_at}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadJson(`${r.preset}-${r.id}.json`, r.payload)}
                    className="text-sky-700 hover:underline font-semibold"
                  >
                    تنزيل
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Source Quality Ranking */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">ترتيب جودة مصادر الجمع (Source Quality Ranking)</h3>
        {data.sourceRanking.length === 0 ? (
          <p className="text-xs text-slate-500">ستظهر مقارنة المصادر فور استيراد أو سحب سجلات إلى مختبر البيانات.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">المصدر</th>
                  <th className="py-2 px-3">السجلات</th>
                  <th className="py-2 px-3">يوزرنيم %</th>
                  <th className="py-2 px-3">صورة %</th>
                  <th className="py-2 px-3">نبذة %</th>
                  <th className="py-2 px-3">نشط %</th>
                  <th className="py-2 px-3">درجة الجودة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono-tabular">
                {data.sourceRanking.map((s) => (
                  <tr key={s.sourceGroup}>
                    <td className="py-2 px-3 font-sans font-semibold text-slate-900">{s.sourceGroup}</td>
                    <td className="py-2 px-3">{s.total}</td>
                    <td className="py-2 px-3">{s.usernamePct}%</td>
                    <td className="py-2 px-3">{s.photoPct}%</td>
                    <td className="py-2 px-3">{s.bioPct}%</td>
                    <td className="py-2 px-3">{s.activePct}%</td>
                    <td className="py-2 px-3 font-bold text-emerald-700">{s.qualityScore}/100</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Searchable Error Dictionary */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">قاموس الأخطاء والتشخيص (Error Dictionary)</h3>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute top-2.5 end-2.5" />
            <input
              type="text"
              placeholder="ابحث عن رمز الخطأ..."
              value={errorQuery}
              onChange={(e) => setErrorQuery(e.target.value)}
              className="h-9 ps-3 pe-8 rounded-lg border border-slate-300 text-xs w-56"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3">رمز الخطأ</th>
                <th className="py-2 px-3">المعنى</th>
                <th className="py-2 px-3">الإجراء التلقائي</th>
                <th className="py-2 px-3">توصية المشغل</th>
                <th className="py-2 px-3">يُحتسب كخطأ حساب؟</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredErrors.map((e) => (
                <tr key={e.code} className="align-top">
                  <td className="py-2.5 px-3 font-mono-tabular font-bold text-slate-900 whitespace-nowrap">{e.code}</td>
                  <td className="py-2.5 px-3 text-slate-700">{e.meaningAr}</td>
                  <td className="py-2.5 px-3 text-slate-700">{e.autoActionAr}</td>
                  <td className="py-2.5 px-3 text-slate-600">{e.operatorActionAr}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className={e.countsAsAccountError ? 'text-rose-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                      {e.countsAsAccountError ? 'نعم' : 'لا (تخطي/انتظار)'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
