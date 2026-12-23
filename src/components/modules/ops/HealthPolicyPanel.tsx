import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Save, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { sanitizeCsvCell } from '../../../engine/omniLogic';
import { DEFAULT_HEALTH_POLICY, type HealthPolicyConfig } from '../../../engine/operationsLogic';

interface AccountHealthRow {
  id: string;
  displayName: string;
  phone: string;
  state: string;
  score: number;
  consecutiveErrors?: number;
  floodWaitsInHour?: number;
  circuitState: 'closed' | 'half_open' | 'open';
  band: {
    labelAr: string;
    allowFullAutomation: boolean;
    allowBulkColdSend: boolean;
    allowGroupJoin: boolean;
    allowOutbound: boolean;
    proportionalBudgetPct: number;
    requiresRewarm: boolean;
  };
}

interface HealthHistoryRow {
  id: number;
  account_id: string;
  displayName?: string;
  phone?: string;
  health_score: number;
  risk_score: number;
  circuit_state: string;
  delta: number;
  reason: string;
  recorded_at: string;
}

export const HealthPolicyPanel: React.FC = () => {
  const [policy, setPolicy] = useState<HealthPolicyConfig>(DEFAULT_HEALTH_POLICY);
  const [accounts, setAccounts] = useState<AccountHealthRow[]>([]);
  const [history, setHistory] = useState<HealthHistoryRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/ops/health/policy');
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(d.error || 'تعذر تحميل سياسة الصحة وقاطع الدائرة.');
        return;
      }
      setErrorMsg('');
      if (d.policy) setPolicy(d.policy);
      setAccounts(d.accounts ?? []);
      setHistory(d.history ?? []);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لجلب سياسة الصحة.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    setSaving(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ops/health/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(policy),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'تعذر حفظ سياسة الصحة.');
      }
      setNotice('تم حفظ سياسة الصحة وأوزان الخصومات وقاطع الدائرة.');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ السياسة.');
    } finally {
      setSaving(false);
    }
  };

  const handleSnapshot = async () => {
    setSnapshotting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ops/health/snapshot', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'تعذر تسجيل اللقطة الصحية.');
      setHistory(d.history ?? []);
      setNotice(`تم تسجيل لقطة صحية لـ ${d.recorded ?? 0} حساب.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تسجيل اللقطة.');
    } finally {
      setSnapshotting(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        (h.displayName || '').toLowerCase().includes(q) ||
        (h.phone || '').toLowerCase().includes(q) ||
        h.account_id.toLowerCase().includes(q) ||
        (h.reason || '').toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  const handleExportHistoryCsv = () => {
    if (filteredHistory.length === 0) return;
    const header = 'account_id,display_name,phone,health_score,risk_score,circuit_state,delta,reason,recorded_at';
    const rows = filteredHistory.map((h) =>
      [
        h.account_id,
        h.displayName || '',
        h.phone || '',
        h.health_score,
        h.risk_score,
        h.circuit_state,
        h.delta,
        h.reason,
        h.recorded_at,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `health-history-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 mt-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">أوزان خصومات درجة الصحة وقاطع الدائرة (Circuit Breaker)</h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-[36px] px-3 rounded-lg bg-slate-900 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'جاري الحفظ...' : 'حفظ السياسة'}
          </button>
        </div>
        {notice && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}
        {errorMsg && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{errorMsg}</div>}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
          {(
            [
              ['floodWaitDeduction', 'خصم FloodWait', 0, 100, 'نقطة'],
              ['floodWaitCap', 'سقف خصم FloodWait', 0, 100, 'نقطة'],
              ['spamReportDeduction', 'خصم بلاغ إزعاج', 0, 100, 'نقطة'],
              ['spamReportCap', 'سقف خصم البلاغات', 0, 100, 'نقطة'],
              ['failedCheckDeduction', 'خصم فشل الفحص', 0, 100, 'نقطة'],
              ['authKeyErrorDeduction', 'خصم خطأ AuthKey', 0, 100, 'نقطة'],
              ['cleanCheckRecovery', 'استعادة الفحص السليم', 0, 50, 'نقطة'],
              ['minProportionalBudgetPct', 'الحد الأدنى للميزانية المتناسبة', 10, 100, '%'],
              ['autoRewarmThreshold', 'عتبة العودة للتسخين', 0, 95, 'درجة'],
              ['autoStopConsecutiveErrors', 'حد الأخطاء المتتالية', 0, 100, 'خطأ'],
              ['autoStopFloodsPerHour', 'حد FloodWait في الساعة', 0, 50, 'مرة/س'],
              ['auditIntervalHours', 'فاصل التدقيق الدوري', 1, 72, 'ساعة'],
              ['bandFullMin', 'حد نطاق الأتمتة الكاملة', 10, 100, 'درجة'],
              ['bandNoBulkMin', 'حد نطاق منع الجماعي البارد', 5, 99, 'درجة'],
              ['bandNoJoinMin', 'حد نطاق منع الانضمام', 1, 98, 'درجة'],
            ] as const
          ).map(([key, label, min, max, unit]) => (
            <label key={key} className="space-y-1 text-slate-600">
              <span className="flex items-center justify-between gap-1">
                <span>{label}</span>
                <span className="text-[10px] text-slate-400 font-mono-tabular">({min}–{max} {unit})</span>
              </span>
              <input
                type="number"
                min={min}
                max={max}
                value={policy[key] ?? (DEFAULT_HEALTH_POLICY[key] ?? 0)}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  setPolicy((p) => ({
                    ...p,
                    [key]: Number.isFinite(raw) ? Math.max(min, Math.min(max, raw)) : min,
                  }));
                }}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg text-slate-900 font-mono-tabular"
              />
            </label>
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">مصفوفة أهلية النطاقات وحالة قاطع الدائرة</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 px-2">الحساب</th>
                <th className="py-2 px-2">الدرجة</th>
                <th className="py-2 px-2">قاطع الدائرة</th>
                <th className="py-2 px-2">الأخطاء / Flood(س)</th>
                <th className="py-2 px-2">النطاق والأهلية</th>
                <th className="py-2 px-2">الميزانية المتناسبة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-500">لا توجد حسابات مسجلة لعرض نطاقات الأهلية.</td>
                </tr>
              ) : (
                accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900">{a.displayName}</div>
                      <div dir="ltr" className="text-[11px] font-mono-tabular text-slate-500">{a.phone}</div>
                    </td>
                    <td className="py-2 px-2 font-mono-tabular">{a.score}/100</td>
                    <td className="py-2 px-2">
                      <span className={a.circuitState === 'closed' ? 'text-emerald-700 font-semibold' : a.circuitState === 'open' ? 'text-rose-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {a.circuitState === 'closed' ? 'مغلق (يعمل)' : a.circuitState === 'open' ? 'مفتوح (موقوف)' : 'نصف مفتوح (حذر)'}
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono-tabular text-slate-700">
                      {a.consecutiveErrors ?? 0} / {a.floodWaitsInHour ?? 0}
                    </td>
                    <td className="py-2 px-2 text-slate-700">{a.band.labelAr}</td>
                    <td className="py-2 px-2 font-mono-tabular">{a.band.proportionalBudgetPct}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">جدول مرجعي لنطاقات الدرجة والأهلية</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {[
              [`${policy.bandFullMin ?? 80}–100`, 'كامل الأتمتة مسموحة', 'ميزانية 100%', 'text-emerald-700'],
              [`${policy.bandNoBulkMin ?? 50}–${Math.max(0, (policy.bandFullMin ?? 80) - 1)}`, 'منع الإرسال الجماعي البارد الجديد', `ميزانية متناسبة (≥ ${policy.minProportionalBudgetPct}%)`, 'text-sky-700'],
              [`${policy.bandNoJoinMin ?? 25}–${Math.max(0, (policy.bandNoBulkMin ?? 50) - 1)}`, 'منع الإرسال الجماعي والانضمام للمجموعات', `إعادة تسخين إلزامية (< ${policy.autoRewarmThreshold})`, 'text-amber-700'],
              [`1–${Math.max(1, (policy.bandNoJoinMin ?? 25) - 1)}`, 'إيقاف الإرسال الصادر بالكامل', 'فحص واسترداد فقط', 'text-orange-700'],
              ['0', 'تعليق كامل', 'حظر مؤقت أو نهائي', 'text-rose-700'],
            ].map(([range, rule, budget, color]) => (
              <div key={range} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className={`font-mono-tabular font-bold ${color}`}>{range}</span>
                  <span className="text-slate-700 ms-2">{rule}</span>
                </div>
                <span className="text-slate-500 whitespace-nowrap">{budget}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">سجل تطور درجة الصحة ({filteredHistory.length})</h3>
            <div className="flex items-center gap-2">
              {filteredHistory.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportHistoryCsv}
                  className="text-xs font-semibold text-slate-700 hover:underline flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              )}
              <button
                type="button"
                disabled={snapshotting}
                onClick={handleSnapshot}
                className="text-xs font-semibold text-sky-700 hover:underline disabled:opacity-50"
              >
                {snapshotting ? 'جاري التسجيل...' : 'تسجيل لقطة الآن'}
              </button>
            </div>
          </div>

          {history.length > 0 && (
            <input
              type="search"
              aria-label="بحث في سجل الصحة"
              placeholder="بحث باسم الحساب أو السبب..."
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
            />
          )}

          {filteredHistory.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">لا توجد لقطات مطابقة بعد — اضغط «تسجيل لقطة الآن» بعد ربط الحسابات.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
              {filteredHistory.slice(0, 40).map((h) => (
                <div key={h.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {h.displayName || h.account_id}
                      {h.phone ? <span dir="ltr" className="font-mono-tabular font-normal text-slate-500 ms-1.5">{h.phone}</span> : null}
                      <span className="font-mono-tabular text-slate-700 ms-1.5">
                        · صحة {h.health_score}% · مخاطرة {h.risk_score}%
                      </span>
                    </div>
                    <div className="text-slate-500">
                      {h.reason} · {h.circuit_state}
                      {h.delta !== 0 && (
                        <span className={`font-mono-tabular ms-1.5 ${h.delta > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          ({h.delta > 0 ? `+${h.delta}` : h.delta})
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">{h.recorded_at}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
