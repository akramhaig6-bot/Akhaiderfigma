import React, { useEffect, useState } from 'react';
import { Download, Save, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../../lib/apiClient';
import {
  DEFAULT_GROWTH_SETTINGS,
  type GrowthAccountRole,
  type GrowthErrorAction,
  type GrowthErrorCode,
  type GrowthPacingPreset,
  type GrowthSettings,
} from '../../../engine/growthLogic';
import { AdderAnalyticsPanel, FailedTargetsManagerPanel } from './AdderToolsPanels';

// ============================================================================
// 7.6 Results, Retention, Ghost Check & Structured Audit Log
// ============================================================================
export const GrowthResultsPanel: React.FC = () => {
  const [outcomes, setOutcomes] = useState<Array<Record<string, unknown>>>([]);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [retention, setRetention] = useState<{
    overallD1Pct: number | null;
    overallD7Pct: number | null;
    overallPendingD1?: number;
    overallPendingD7?: number;
    overallChurnPct: number;
    sources: Array<Record<string, unknown>>;
    bestHours: Array<{ hour: number; added: number }>;
  }>({ overallD1Pct: null, overallD7Pct: null, overallPendingD1: 0, overallPendingD7: 0, overallChurnPct: 0, sources: [], bestHours: [] });
  const [ghostCheck, setGhostCheck] = useState<{ isGhostSuspected: boolean; expectedDelta: number; actualDelta: number; lossRatioPct: number } | null>(null);
  const [notice, setNotice] = useState('');

  const load = async () => {
    try {
      const [or, ar] = await Promise.all([apiFetch('/api/growth-hub/outcomes'), apiFetch('/api/growth-hub/audit-log')]);
      if (or.ok) {
        const d = await or.json();
        setOutcomes(d.outcomes ?? []);
        setRetention(
          d.retention ?? { overallD1Pct: null, overallD7Pct: null, overallPendingD1: 0, overallPendingD7: 0, overallChurnPct: 0, sources: [], bestHours: [] }
        );
        setGhostCheck(d.ghostCheck ?? null);
      } else {
        setNotice('تعذر تحميل سجل النتائج.');
      }
      if (ar.ok) setAudit((await ar.json()).audit ?? []);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'تعذر الاتصال بالخادم.');
    }
  };
  useEffect(() => { void load(); }, []);

  const [updatingOutcomeId, setUpdatingOutcomeId] = useState<string | null>(null);

  const sendFeedback = async () => {
    try {
      const r = await apiFetch('/api/growth-hub/outcomes/feedback-suppression', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      setNotice(r.ok ? `تم إرسال ${d.sentToSuppression} سجل مرفوض/منسحب إلى قائمة عدم الإضافة (جودة البيانات).` : d.error || 'تعذر الإرسال.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء إرسال التغذية الراجعة.');
    }
  };

  const updateRetention = async (
    id: string,
    patch: { retainedDay1?: boolean; retainedDay7?: boolean; leftAt?: string | null; reportedFlag?: boolean }
  ) => {
    setUpdatingOutcomeId(id);
    setNotice('');
    try {
      const r = await apiFetch(`/api/growth-hub/outcomes/${encodeURIComponent(id)}/retention`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setNotice(d.error || 'تعذر تحديث حالة الاحتفاظ أو المتابعة.');
        return;
      }
      await load();
      setNotice('تم تحديث حالة الاحتفاظ وإعادة حساب مؤشرات D1/D7 والتسرب.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء تحديث حالة الاحتفاظ.');
    } finally {
      setUpdatingOutcomeId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid grid-cols-3 gap-3 text-center text-xs">
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5">
            <div className="text-slate-500">احتفاظ D1</div>
            <div className="text-xl font-bold font-mono-tabular text-emerald-700">
              {retention.overallD1Pct === null ? '—' : `${retention.overallD1Pct}%`}
            </div>
            {retention.overallD1Pct === null && (
              <div className="text-[10px] text-slate-500">قيد التحقق{retention.overallPendingD1 ? ` (${retention.overallPendingD1})` : ''}</div>
            )}
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5">
            <div className="text-slate-500">احتفاظ D7</div>
            <div className="text-xl font-bold font-mono-tabular text-sky-700">
              {retention.overallD7Pct === null ? '—' : `${retention.overallD7Pct}%`}
            </div>
            {retention.overallD7Pct === null && (
              <div className="text-[10px] text-slate-500">قيد التحقق{retention.overallPendingD7 ? ` (${retention.overallPendingD7})` : ''}</div>
            )}
          </div>
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5">
            <div className="text-slate-500">معدل التسرب</div>
            <div className="text-xl font-bold font-mono-tabular text-rose-700">{retention.overallChurnPct}%</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={() => void downloadAuthenticatedFile('/api/growth-hub/outcomes/export?format=csv', 'growth-outcomes.csv').catch((e) => setNotice(e instanceof Error ? e.message : 'تعذر التصدير.'))} className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center gap-1 font-semibold"><Download className="w-3.5 h-3.5" /> CSV</button>
          <button type="button" onClick={() => void downloadAuthenticatedFile('/api/growth-hub/outcomes/export?format=xlsx', 'growth-outcomes.xlsx').catch((e) => setNotice(e instanceof Error ? e.message : 'تعذر التصدير.'))} className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center gap-1 font-semibold"><Download className="w-3.5 h-3.5" /> Excel</button>
          <button type="button" onClick={() => void sendFeedback()} className="h-9 px-3 rounded-lg bg-slate-900 text-white font-semibold">
            تغذية راجعة للاستبعاد
          </button>
        </div>
      </div>

      {ghostCheck?.isGhostSuspected && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-semibold">
          تحذير إضافة خفية (Ghost Add): المتوقع +{ghostCheck.expectedDelta} عضو بينما الفعلي +{ghostCheck.actualDelta} (نسبة الفقد {ghostCheck.lossRatioPct}%).
        </div>
      )}
      {notice && <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900">{notice}</div>}

      {/* Outcomes Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 text-sm font-bold text-slate-900">نتائج كل هدف ورمز الخطأ ({outcomes.length})</div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="py-2 px-3">الهدف</th>
                <th className="py-2 px-3">الوجهة</th>
                <th className="py-2 px-3">الحساب المنفّذ</th>
                <th className="py-2 px-3">المصدر</th>
                <th className="py-2 px-3">الحالة</th>
                <th className="py-2 px-3">الاحتفاظ والمتابعة</th>
                <th className="py-2 px-3">رمز الخطأ / السبب</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {outcomes.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">لا توجد نتائج دعوة مسجلة بعد.</td></tr>
              ) : outcomes.map((o) => {
                const id = String(o.id);
                const d1 = Boolean(o.retained_day1);
                const d7 = Boolean(o.retained_day7);
                const left = Boolean(o.left_at);
                const reported = Boolean(o.reported_flag);
                const busyRow = updatingOutcomeId === id;
                return (
                <tr key={id}>
                  <td className="py-2 px-3 font-medium">{String(o.target_name || o.target_handle || '-')}</td>
                  <td className="py-2 px-3 font-mono-tabular">{String(o.destination_handle || '-')}</td>
                  <td className="py-2 px-3 font-mono-tabular">{String(o.account_phone || '-')}</td>
                  <td className="py-2 px-3">{String(o.source_list || 'عام')}</td>
                  <td className="py-2 px-3 font-semibold">{String(o.status)}</td>
                  <td className="py-2 px-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        disabled={busyRow}
                        onClick={() => void updateRetention(id, { retainedDay1: !d1 })}
                        aria-label={`احتفاظ D1 لـ ${String(o.target_name || o.target_handle || id)}`}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold disabled:opacity-50 ${
                          d1 ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        D1
                      </button>
                      <button
                        type="button"
                        disabled={busyRow}
                        onClick={() => void updateRetention(id, { retainedDay7: !d7 })}
                        aria-label={`احتفاظ D7 لـ ${String(o.target_name || o.target_handle || id)}`}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold disabled:opacity-50 ${
                          d7 ? 'bg-sky-50 border-sky-300 text-sky-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        D7
                      </button>
                      <button
                        type="button"
                        disabled={busyRow}
                        onClick={() => void updateRetention(id, { leftAt: left ? null : new Date().toISOString() })}
                        aria-label={`حالة الانسحاب لـ ${String(o.target_name || o.target_handle || id)}`}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold disabled:opacity-50 ${
                          left ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        {left ? 'منسحب' : 'انسحاب؟'}
                      </button>
                      <button
                        type="button"
                        disabled={busyRow}
                        onClick={() => void updateRetention(id, { reportedFlag: !reported })}
                        aria-label={`إشارة بلاغ لـ ${String(o.target_name || o.target_handle || id)}`}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold disabled:opacity-50 ${
                          reported ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        بلاغ
                      </button>
                    </div>
                  </td>
                  <td className="py-2 px-3 text-slate-600">{o.error_code ? `${o.error_code}: ` : ''}{String(o.reason_ar || '')}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Audit Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 text-sm font-bold text-slate-900">سجل التدقيق المهيكل — من أضاف من ومتى ومن أي حساب ({audit.length})</div>
        <div className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
          {audit.length === 0 ? (
            <p className="p-5 text-center text-slate-500">لا توجد قيود تدقيق مسجلة بعد.</p>
          ) : audit.map((a) => (
            <div key={String(a.id)} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span><strong>{String(a.action)}</strong> · {String(a.actor_phone || 'النظام')} ← {String(a.target_name || a.target_handle || '-')} في {String(a.destination_handle || '-')}</span>
              <span className="font-mono-tabular text-slate-500">{String(a.outcome)} · {String(a.created_at || '')}</span>
            </div>
          ))}
        </div>
      </section>

      {/* D2: Failed Targets Retry Manager */}
      <FailedTargetsManagerPanel />

      {/* D12: Adder Analytics with Drilldown & PDF Export */}
      <AdderAnalyticsPanel />
    </div>
  );
};

// ============================================================================
// 7.2 Eligible Accounts Matrix (Roles, Age Gate, Region, Retirement, Lock)
// ============================================================================
export const GrowthAccountsEligibilityPanel: React.FC = () => {
  const [rows, setRows] = useState<
    Array<{
      id: string;
      displayName: string;
      phone: string;
      state: string;
      healthScore: number;
      dailyAddsLimit?: number;
      rampCap: number;
      governingReasonAr?: string;
      dailyAddsUsed: number;
      meta: Record<string, unknown>;
    }>
  >([]);
  const [saveMsg, setSaveMsg] = useState('');

  const load = async () => {
    const r = await apiFetch('/api/growth-hub/accounts-meta');
    if (r.ok) setRows((await r.json()).accounts ?? []);
    else setSaveMsg('تعذر تحميل بيانات أهلية الحسابات.');
  };
  useEffect(() => { void load(); }, []);

  const updateMeta = async (id: string, patch: Record<string, unknown>) => {
    setSaveMsg('');
    const r = await apiFetch(`/api/growth-hub/accounts-meta/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (r.ok) {
      setSaveMsg('تم حفظ إعدادات أهلية الحساب.');
      await load();
    } else {
      const d = await r.json().catch(() => ({}));
      setSaveMsg(d.error || 'تعذر حفظ تعديل الحساب.');
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <UserCheck className="w-4 h-4 text-sky-600" />
          <span>مصفوفة أهلية الحسابات وأدوار الدعوة والسقف الفعّال</span>
        </div>
        {saveMsg && <span className="text-xs font-semibold text-sky-700">{saveMsg}</span>}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">لا توجد حسابات مسجلة في مساحة العمل.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2">الحساب</th>
                <th className="py-2 px-2">الصحة / السقف الفعّال</th>
                <th className="py-2 px-2">الدور</th>
                <th className="py-2 px-2">المنطقة</th>
                <th className="py-2 px-2">العمر (يوم)</th>
                <th className="py-2 px-2">يوم التسخين</th>
                <th className="py-2 px-2">جهات متبادلة</th>
                <th className="py-2 px-2">مميز</th>
                <th className="py-2 px-2">إيقاف في الدعوة</th>
                <th className="py-2 px-2">تقاعد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a) => {
                const effCap = a.dailyAddsLimit ?? a.rampCap;
                return (
                  <tr key={a.id}>
                    <td className="py-2 px-2 font-mono-tabular font-semibold">{a.phone} <span className="text-slate-500 font-normal">({a.state})</span></td>
                    <td className="py-2 px-2">
                      <div className="font-mono-tabular font-semibold">{a.healthScore}% · {a.dailyAddsUsed}/{effCap}</div>
                      <div className="text-[10px] text-slate-500">{a.governingReasonAr || `تصاعدي: ${a.rampCap}`}</div>
                    </td>
                    <td className="py-2 px-2">
                      <select value={String(a.meta.role ?? 'inviter')} onChange={(e) => void updateMeta(a.id, { role: e.target.value as GrowthAccountRole })} className="h-7 px-1.5 border border-slate-300 rounded bg-white">
                        <option value="inviter">داعي</option>
                        <option value="assistant">مساعد</option>
                        <option value="backup">احتياطي</option>
                      </select>
                    </td>
                    <td className="py-2 px-2">
                      <input key={`reg-${a.id}-${String(a.meta.region_code ?? '')}`} defaultValue={String(a.meta.region_code ?? '')} onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v !== String(a.meta.region_code ?? '')) void updateMeta(a.id, { region_code: v }); }} placeholder="SA" className="w-14 h-7 px-1.5 border border-slate-300 rounded font-mono-tabular" />
                    </td>
                    <td className="py-2 px-2">
                      <input key={`age-${a.id}-${Number(a.meta.age_days ?? 14)}`} type="number" min={0} defaultValue={Number(a.meta.age_days ?? 14)} onBlur={(e) => { const v = Number(e.target.value) || 0; if (v !== Number(a.meta.age_days ?? 14)) void updateMeta(a.id, { age_days: v }); }} className="w-14 h-7 px-1.5 border border-slate-300 rounded font-mono-tabular" />
                    </td>
                    <td className="py-2 px-2">
                      <input key={`day-${a.id}-${Number(a.meta.invite_day_index ?? 1)}`} type="number" min={1} max={30} defaultValue={Number(a.meta.invite_day_index ?? 1)} onBlur={(e) => { const v = Math.max(1, Number(e.target.value) || 1); if (v !== Number(a.meta.invite_day_index ?? 1)) void updateMeta(a.id, { invite_day_index: v }); }} className="w-12 h-7 px-1.5 border border-slate-300 rounded font-mono-tabular" />
                    </td>
                    <td className="py-2 px-2"><input type="checkbox" checked={Boolean(a.meta.mutual_contacts_only)} onChange={(e) => void updateMeta(a.id, { mutual_contacts_only: e.target.checked ? 1 : 0 })} className="accent-rose-600" /></td>
                    <td className="py-2 px-2"><input type="checkbox" checked={Boolean(a.meta.is_premium)} onChange={(e) => void updateMeta(a.id, { is_premium: e.target.checked ? 1 : 0 })} className="accent-sky-600" /></td>
                    <td className="py-2 px-2"><input type="checkbox" checked={Boolean(a.meta.paused_in_growth)} onChange={(e) => void updateMeta(a.id, { paused_in_growth: e.target.checked ? 1 : 0 })} className="accent-amber-600" /></td>
                    <td className="py-2 px-2"><input type="checkbox" checked={Boolean(a.meta.is_retired)} onChange={(e) => void updateMeta(a.id, { is_retired: e.target.checked ? 1 : 0 })} className="accent-rose-600" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

// ============================================================================
// 7.7 Onboarding, Member Reception & Compliance (Do-Not-Add + Minor Guard)
// ============================================================================
export const GrowthOnboardingAndCompliancePanel: React.FC = () => {
  const [settings, setSettings] = useState<GrowthSettings>(DEFAULT_GROWTH_SETTINGS);
  const [suppression, setSuppression] = useState<
    Array<{ id: string; match_value: string; match_type?: string; scope?: string; reason: string; added_by?: string; consent_source: string }>
  >([]);
  const [reasonCounts, setReasonCounts] = useState<Record<string, number>>({});
  const [newSup, setNewSup] = useState('');
  const [newScope, setNewScope] = useState<'global' | 'adder_only' | 'adder' | 'dm'>('adder_only');
  const [newReason, setNewReason] = useState('do_not_add');
  const [searchQ, setSearchQ] = useState('');
  const [scopeFilter, setScopeFilter] = useState('all');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const loadSuppression = async (sf = scopeFilter, q = searchQ, rf = reasonFilter) => {
    const params = new URLSearchParams();
    if (sf && sf !== 'all') params.set('scope', sf);
    if (q.trim()) params.set('q', q.trim());
    if (rf && rf !== 'all') params.set('reason', rf);
    const lr = await apiFetch(`/api/growth-hub/suppression?${params.toString()}`);
    if (lr.ok) {
      const data = await lr.json();
      setSuppression(data.entries ?? []);
      setReasonCounts(data.reasonCounts ?? {});
    }
  };

  useEffect(() => {
    void Promise.all([apiFetch('/api/growth-hub/settings'), apiFetch('/api/growth-hub/suppression')]).then(async ([sr, lr]) => {
      if (sr.ok) setSettings((await sr.json()).settings ?? DEFAULT_GROWTH_SETTINGS);
      if (lr.ok) {
        const data = await lr.json();
        setSuppression(data.entries ?? []);
        setReasonCounts(data.reasonCounts ?? {});
      }
    });
  }, []);

  const save = async () => {
    try {
      const r = await apiFetch('/api/growth-hub/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
      const d = await r.json().catch(() => ({}));
      setNotice(r.ok ? 'تم حفظ إعدادات استقبال الأعضاء والامتثال.' : (d.error || 'تعذر الحفظ.'));
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء حفظ الإعدادات.');
    }
  };

  const addSup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSup.trim()) return;
    try {
      const r = await apiFetch('/api/growth-hub/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchValue: newSup.trim(), scope: newScope, reason: newReason }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setNotice(data.error || 'تعذرت الإضافة إلى القائمة السوداء الموحدة.');
        return;
      }
      setSuppression(data.entries ?? []);
      setReasonCounts(data.reasonCounts ?? {});
      setNewSup('');
      setNotice('تمت الإضافة إلى القائمة السوداء الموحدة.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء الإضافة إلى القائمة السوداء.');
    }
  };

  const runBulkImport = async () => {
    if (!bulkText.trim()) return;
    try {
      const r = await apiFetch('/api/growth-hub/suppression/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: bulkText, scope: newScope, reason: newReason }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setNotice(data.error || 'تعذر استيراد السجلات إلى القائمة السوداء.');
        return;
      }
      setSuppression(data.entries ?? []);
      setReasonCounts(data.reasonCounts ?? {});
      setBulkText('');
      setBulkOpen(false);
      setNotice(`تم استيراد ${data.imported ?? 0} سجل إلى القائمة السوداء الموحدة.`);
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء الاستيراد الجماعي.');
    }
  };

  const scopeLabel = (s?: string) =>
    s === 'global' ? 'شامل (Global)' : s === 'dm' ? 'الرسائل فقط (DM)' : 'الإضافة فقط (adder_only)';
  const reasonEntries = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]);
  const totalReasons = reasonEntries.reduce((sum, [, c]) => sum + c, 0);
  const donutColors = ['#0284c7', '#e11d48', '#d97706', '#059669', '#7c3aed', '#64748b'];
  const donutSegments = reasonEntries.reduce<Array<{ reason: string; count: number; color: string; dash: number; offset: number }>>(
    (acc, [reason, count], idx) => {
      const prevOffset = acc.length > 0 ? acc[acc.length - 1].offset + acc[acc.length - 1].dash : 0;
      const dash = totalReasons > 0 ? (count / totalReasons) * 100 : 0;
      acc.push({ reason, count, color: donutColors[idx % donutColors.length], dash, offset: prevOffset });
      return acc;
    },
    []
  );

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>استقبال الأعضاء (الترحيب / القواعد / Captcha / مكافحة السبام)</span>
          </div>
          <button type="button" onClick={() => void save()} className="h-9 px-4 rounded-lg bg-sky-600 text-white font-semibold flex items-center gap-1.5"><Save className="w-3.5 h-3.5" /> حفظ الإعدادات</button>
        </div>
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
          <strong>ملاحظة تشغيلية:</strong> هذه القيم تُحفظ كقوالب سياسة جاهزة — بانتظار ربط Webhook لبوت الإدارة لتنفيذ الترحيب وتثبيت القواعد والكابتشا تلقائياً على تيليغرام.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {[
            { lbl: 'تفعيل رسالة الترحيب', val: settings.onboarding.welcomeEnabled, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, welcomeEnabled: v } }) },
            { lbl: 'تثبيت القواعد وجمع التأكيد', val: settings.onboarding.pinRulesEnabled, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, pinRulesEnabled: v } }) },
            { lbl: 'تحدي التحقق (Captcha)', val: settings.onboarding.captchaEnabled, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, captchaEnabled: v } }) },
            { lbl: 'بوابة مكافحة السبام', val: settings.onboarding.antiSpamGateEnabled, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, antiSpamGateEnabled: v } }) },
            { lbl: 'إزالة الروابط للأعضاء الجدد', val: settings.onboarding.autoModStripLinks, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, autoModStripLinks: v } }) },
            { lbl: 'وسم العضو حسب رابط المصدر', val: settings.onboarding.tagBySourceLink, set: (v: boolean) => setSettings({ ...settings, onboarding: { ...settings.onboarding, tagBySourceLink: v } }) },
          ].map((x) => (
            <label key={x.lbl} className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={x.val} onChange={(e) => x.set(e.target.checked)} className="accent-sky-600" /><span>{x.lbl}</span></label>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">نص رسالة الترحيب</label>
            <textarea rows={3} value={settings.onboarding.welcomeMessage} onChange={(e) => setSettings({ ...settings, onboarding: { ...settings.onboarding, welcomeMessage: e.target.value } })} className="w-full p-2.5 border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">نص القواعد المثبتة</label>
            <textarea rows={3} value={settings.onboarding.rulesText} onChange={(e) => setSettings({ ...settings, onboarding: { ...settings.onboarding, rulesText: e.target.value } })} className="w-full p-2.5 border border-slate-300 rounded-lg" />
          </div>
        </div>
        {notice && <div className="text-emerald-700 font-semibold">{notice}</div>}
      </section>

      {/* Unified Scoped Blacklist / Do-Not-Add (Decision #2 / A2 / Feature 3.9) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">القائمة السوداء الموحدة (Do-Not-Add) وحارس القاصرين</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setBulkOpen((v) => !v)} className="h-8 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold">
              استيراد TXT/CSV
            </button>
            <button type="button" onClick={() => void downloadAuthenticatedFile(`/api/growth-hub/suppression/export?format=csv&scope=${scopeFilter}`, `suppression-${scopeFilter}.csv`).catch((e) => setNotice(e instanceof Error ? e.message : 'تعذر التصدير.'))} className="h-8 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 inline-flex items-center font-semibold">
              تصدير CSV
            </button>
            <button type="button" onClick={() => void downloadAuthenticatedFile(`/api/growth-hub/suppression/export?format=txt&scope=${scopeFilter}`, `suppression-${scopeFilter}.txt`).catch((e) => setNotice(e instanceof Error ? e.message : 'تعذر التصدير.'))} className="h-8 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 inline-flex items-center font-semibold">
              تصدير TXT
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={settings.consentFirstPriority} onChange={(e) => setSettings({ ...settings, consentFirstPriority: e.target.checked })} className="accent-emerald-600" /><span>أولوية الموافقة المسبقة (الروابط أولاً)</span></label>
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={settings.termsNoticePerTarget} onChange={(e) => setSettings({ ...settings, termsNoticePerTarget: e.target.checked })} className="accent-emerald-600" /><span>إشعار الشروط ومخاطر البلاغ لكل هدف</span></label>
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={settings.defaultFilters.excludeMinorKeywords} onChange={(e) => setSettings({ ...settings, defaultFilters: { ...settings.defaultFilters, excludeMinorKeywords: e.target.checked } })} className="accent-emerald-600" /><span>تفعيل حارس القاصرين</span></label>
        </div>
        <div className="space-y-1">
          <label className="block font-semibold text-slate-700">كلمات حارس القاصرين (مفصولة بفاصلة — يُفعّل عند الحفظ أعلاه):</label>
          <input
            value={(settings.minorKeywords ?? []).join(', ')}
            onChange={(e) =>
              setSettings({
                ...settings,
                minorKeywords: e.target.value.split(',').map((w) => w.trim()).filter(Boolean),
              })
            }
            className="w-full h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            placeholder="قاصر, طفل, minor, underage"
          />
        </div>

        <form onSubmit={addSup} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input placeholder="@username أو رقم هاتف أو user_id للاستبعاد" value={newSup} onChange={(e) => setNewSup(e.target.value)} className="sm:col-span-5 h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <select aria-label="نطاق المنع" value={newScope} onChange={(e) => setNewScope(e.target.value as 'global' | 'adder_only' | 'adder' | 'dm')} className="sm:col-span-3 h-9 px-2 border border-slate-300 rounded-lg bg-white">
            <option value="adder_only">الإضافة فقط (يحفظ DM)</option>
            <option value="global">شامل (Global)</option>
            <option value="dm">الرسائل فقط (DM)</option>
          </select>
          <select aria-label="سبب المنع" value={newReason} onChange={(e) => setNewReason(e.target.value)} className="sm:col-span-2 h-9 px-2 border border-slate-300 rounded-lg bg-white">
            <option value="do_not_add">عدم إضافة</option>
            <option value="privacy_restricted">خصوصية</option>
            <option value="opt_out">انسحاب</option>
            <option value="rejected_invite">رفض دعوة</option>
            <option value="report_signal">بلاغ</option>
          </select>
          <button type="submit" className="sm:col-span-2 h-9 px-4 rounded-lg bg-slate-900 text-white font-semibold">إضافة</button>
        </form>

        {bulkOpen && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <label className="block font-semibold text-slate-700">ألصق قيماً (سطر لكل عنصر، اختيارياً: value,reason):</label>
            <textarea rows={4} value={bulkText} onChange={(e) => setBulkText(e.target.value)} placeholder={'@user_one,opt_out\n123456789,privacy_restricted'} className="w-full p-2 border border-slate-300 rounded-lg font-mono-tabular bg-white" />
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void runBulkImport()} className="h-8 px-4 rounded-lg bg-sky-600 text-white font-semibold">تنفيذ الاستيراد</button>
              <button type="button" onClick={() => setBulkOpen(false)} className="h-8 px-3 rounded-lg border border-slate-300">إلغاء</button>
            </div>
          </div>
        )}

        {/* Search & Filters + Donut Chart */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          <div className="lg:col-span-2 space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                placeholder="بحث في القائمة السوداء..."
                value={searchQ}
                onChange={(e) => {
                  const v = e.target.value;
                  setSearchQ(v);
                  void loadSuppression(scopeFilter, v, reasonFilter);
                }}
                className="flex-1 min-w-[160px] h-8 px-2.5 border border-slate-200 rounded-lg"
              />
              <select
                aria-label="تصفية بالنطاق"
                value={scopeFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setScopeFilter(v);
                  void loadSuppression(v, searchQ, reasonFilter);
                }}
                className="h-8 px-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل النطاقات</option>
                <option value="global">شامل (global)</option>
                <option value="adder_only">الإضافة فقط (adder_only)</option>
                <option value="dm">الرسائل فقط (dm)</option>
              </select>
              <select
                aria-label="تصفية بالسبب"
                value={reasonFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setReasonFilter(v);
                  void loadSuppression(scopeFilter, searchQ, v);
                }}
                className="h-8 px-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">كل الأسباب</option>
                {reasonEntries.map(([r]) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-60 overflow-y-auto">
              <table className="w-full text-right text-[11px]">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2 px-2.5">القيمة</th>
                    <th className="py-2 px-2.5">النطاق</th>
                    <th className="py-2 px-2.5">السبب</th>
                    <th className="py-2 px-2.5">المصدر</th>
                    <th className="py-2 px-2.5 w-10">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppression.length === 0 ? (
                    <tr><td colSpan={5} className="py-4 text-center text-slate-500">لا توجد قيود مطابقة في القائمة الموحدة حالياً.</td></tr>
                  ) : suppression.map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 px-2.5 font-mono-tabular font-semibold">{s.match_value}</td>
                      <td className="py-1.5 px-2.5">
                        <select
                          aria-label={`نطاق ${s.match_value}`}
                          value={s.scope === 'adder' ? 'adder_only' : (s.scope || 'adder_only')}
                          onChange={async (e) => {
                            try {
                              const r = await apiFetch(`/api/growth-hub/suppression/${s.id}`, {
                                method: 'PUT',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ scope: e.target.value }),
                              });
                              const data = await r.json().catch(() => ({}));
                              if (r.ok) {
                                setSuppression(data.entries ?? []);
                                setReasonCounts(data.reasonCounts ?? {});
                                setNotice(`تم تحديث نطاق المنع لـ ${s.match_value}.`);
                              } else {
                                setNotice(data.error || 'تعذر تحديث النطاق.');
                              }
                            } catch {
                              setNotice('تعذر الاتصال بالخادم أثناء تحديث النطاق.');
                            }
                          }}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold bg-white ${
                            s.scope === 'global'
                              ? 'text-rose-700 border-rose-200'
                              : s.scope === 'dm'
                              ? 'text-violet-700 border-violet-200'
                              : 'text-amber-800 border-amber-200'
                          }`}
                        >
                          <option value="adder_only">{scopeLabel('adder_only')}</option>
                          <option value="global">{scopeLabel('global')}</option>
                          <option value="dm">{scopeLabel('dm')}</option>
                        </select>
                      </td>
                      <td className="py-1.5 px-2.5 text-slate-600">{s.reason}</td>
                      <td className="py-1.5 px-2.5 text-slate-500">{s.added_by === 'auto' ? 'آلي' : 'يدوي'}</td>
                      <td className="py-1.5 px-2.5">
                        {s.scope === 'global' && confirmDeleteId !== s.id ? (
                          <button
                            type="button"
                            aria-label={`طلب حذف ${s.match_value}`}
                            onClick={() => setConfirmDeleteId(s.id)}
                            className="text-slate-400 hover:text-rose-600 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`حذف ${s.match_value}`}
                              onClick={async () => {
                                try {
                                  const r = await apiFetch(`/api/growth-hub/suppression/${s.id}`, { method: 'DELETE' });
                                  const data = await r.json().catch(() => ({}));
                                  if (r.ok) {
                                    setSuppression(data.entries ?? []);
                                    setReasonCounts(data.reasonCounts ?? {});
                                    setConfirmDeleteId(null);
                                    setNotice(`تم حذف ${s.match_value} من القائمة.`);
                                  } else {
                                    setNotice(data.error || 'تعذر الحذف (حذف القيد الشامل متاح للمالك والمدير فقط).');
                                    setConfirmDeleteId(null);
                                  }
                                } catch {
                                  setNotice('تعذر الاتصال بالخادم أثناء حذف القيد.');
                                  setConfirmDeleteId(null);
                                }
                              }}
                              className={s.scope === 'global' ? 'px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold' : 'text-slate-400 hover:text-rose-600 p-1'}
                            >
                              {s.scope === 'global' ? 'تأكيد' : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                            {s.scope === 'global' && (
                              <button type="button" onClick={() => setConfirmDeleteId(null)} className="text-[10px] text-slate-500">إلغاء</button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Reasons Donut Chart */}
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col items-center gap-2">
            <div className="font-bold text-slate-800 text-[11px] self-start">توزيع أسباب الاستبعاد ({totalReasons})</div>
            {totalReasons === 0 ? (
              <div className="py-6 text-[11px] text-slate-400">لا توجد بيانات للرسم البياني بعد.</div>
            ) : (
              <>
                <svg viewBox="0 0 36 36" className="w-28 h-28 -rotate-90" aria-label="رسم دائري لأسباب الاستبعاد">
                  <circle cx="18" cy="18" r="15.915" fill="none" stroke="#e2e8f0" strokeWidth="4" />
                  {donutSegments.map((seg) => (
                    <circle
                      key={seg.reason}
                      cx="18"
                      cy="18"
                      r="15.915"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="4"
                      strokeDasharray={`${seg.dash} ${100 - seg.dash}`}
                      strokeDashoffset={-seg.offset}
                    />
                  ))}
                </svg>
                <div className="w-full space-y-1 text-[10px]">
                  {donutSegments.map((seg) => (
                    <div key={seg.reason} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: seg.color }} />
                        <span className="truncate">{seg.reason}</span>
                      </span>
                      <span className="font-mono-tabular font-semibold">{seg.count}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};

// ============================================================================
// 7.8 Settings, Pacing Presets & Per-Error-Code Policies
// ============================================================================
export const GrowthSettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<GrowthSettings>(DEFAULT_GROWTH_SETTINGS);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void apiFetch('/api/growth-hub/settings').then(async (r) => {
      if (r.ok) setSettings((await r.json()).settings ?? DEFAULT_GROWTH_SETTINGS);
    });
  }, []);

  const save = async (applyPreset?: GrowthPacingPreset) => {
    setNotice('');
    try {
      const r = await apiFetch('/api/growth-hub/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(applyPreset ? { ...settings, applyPreset } : settings),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setSettings(d.settings);
        setNotice('تم حفظ إعدادات النمو وسياسات الأخطاء.');
      } else {
        setNotice(d.error || 'تعذر الحفظ — يتطلب صلاحية المالك أو المدير.');
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'فشل الاتصال بالخادم.');
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">إعدادات الوتيرة والسقوف والحجر والتقاعد</h2>
          <div className="flex gap-1.5">
            {([['quiet', 'هادئ'], ['normal', 'عادي'], ['fast', 'سريع']] as const).map(([p, lbl]) => (
              <button key={p} type="button" onClick={() => void save(p)} className={`h-8 px-3 rounded-lg border font-semibold ${settings.pacing.preset === p ? 'bg-sky-600 text-white border-sky-600' : 'bg-white border-slate-300 text-slate-700'}`}>
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div><label className="block text-slate-600 mb-1">حجم الدفعة (1–5)</label><input type="number" min={1} max={5} value={settings.pacing.batchSize} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, batchSize: Number(e.target.value) || 3 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">سقف يومي عملي</label><input type="number" min={1} max={50} value={settings.pacing.dailyCapHardMax} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, dailyCapHardMax: Number(e.target.value) || 35 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">سقف المحاولات اليومي</label><input type="number" min={10} max={300} value={settings.pacing.attemptsCapPerAccount} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, attemptsCapPerAccount: Number(e.target.value) || 120 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">السقف اليومي للوجهة</label><input type="number" min={10} max={500} value={settings.pacing.dailyDestinationCap} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, dailyDestinationCap: Number(e.target.value) || 150 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">فاصل الدفعات الأدنى (ث)</label><input type="number" min={15} max={1800} value={settings.pacing.pauseBetweenBatchesMinSec} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, pauseBetweenBatchesMinSec: Number(e.target.value) || 60 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">فاصل الدفعات الأقصى (ث)</label><input type="number" min={20} max={3600} value={settings.pacing.pauseBetweenBatchesMaxSec} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, pauseBetweenBatchesMaxSec: Number(e.target.value) || 120 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">عتبة إيقاف FloodWait (ث)</label><input type="number" min={30} max={86400} value={settings.pacing.floodWaitPauseThresholdSec} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, floodWaitPauseThresholdSec: Number(e.target.value) || 500 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">إيقاف عند أخطاء متتالية</label><input type="number" min={1} max={50} value={settings.pacing.consecutiveErrorsStopLimit} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, consecutiveErrorsStopLimit: Number(e.target.value) || 5 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">تهدئة PeerFlood (ساعة)</label><input type="number" min={24} max={168} value={settings.pacing.peerFloodCooldownHours} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, peerFloodCooldownHours: Number(e.target.value) || 48 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">حجر بعد (عدد قيود)</label><input type="number" min={1} max={10} value={settings.pacing.quarantineAfterRestrictions} onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, quarantineAfterRestrictions: Number(e.target.value) || 3 } })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">تقاعد تلقائي بعد قيود</label><input type="number" min={2} max={20} value={settings.autoRetireAfterRestrictions} onChange={(e) => setSettings({ ...settings, autoRetireAfterRestrictions: Number(e.target.value) || 5 })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">بوابة عمر الحساب (يوم)</label><input type="number" min={0} max={365} value={settings.minAccountAgeDays} onChange={(e) => setSettings({ ...settings, minAccountAgeDays: Number(e.target.value) || 7 })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">الحد الأدنى للصحة (%)</label><input type="number" min={0} max={100} value={settings.minHealthScore} onChange={(e) => setSettings({ ...settings, minHealthScore: Math.max(0, Math.min(100, Number(e.target.value) || 65)) })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <div><label className="block text-slate-600 mb-1">الاحتفاظ بالبيانات (يوم)</label><input type="number" min={7} max={3650} value={settings.retentionDays} onChange={(e) => setSettings({ ...settings, retentionDays: Number(e.target.value) || 90 })} className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" /></div>
          <label className="col-span-2 flex items-center gap-2 pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.pacing.scaleQuotaByHealth}
              onChange={(e) => setSettings({ ...settings, pacing: { ...settings.pacing, scaleQuotaByHealth: e.target.checked } })}
              className="accent-sky-600 w-4 h-4"
            />
            <span>تقليص السقف اليومي تلقائياً حسب درجة صحة الحساب</span>
          </label>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">سياسة الخطأ لكل رمز خطأ (تخطٍ / إعادة / تحويل لـ DM / إيقاف الحساب / حجر)</h3>
          <button type="button" onClick={() => void save()} className="h-9 px-4 rounded-lg bg-sky-600 text-white font-semibold flex items-center gap-1.5"><Save className="w-3.5 h-3.5" /> حفظ الكل</button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {(Object.keys(settings.errorPolicies) as GrowthErrorCode[]).map((code) => (
            <div key={code} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/50">
              <span className="font-mono-tabular text-[11px] font-semibold text-slate-800 truncate">{code}</span>
              <select
                value={settings.errorPolicies[code]}
                onChange={(e) => setSettings({ ...settings, errorPolicies: { ...settings.errorPolicies, [code]: e.target.value as GrowthErrorAction } })}
                className="h-7 px-1.5 border border-slate-300 rounded bg-white text-[11px]"
              >
                <option value="skip">تخطٍ</option>
                <option value="retry">إعادة</option>
                <option value="dm_fallback">تحويل DM</option>
                <option value="pause_account">إيقاف الحساب</option>
                <option value="quarantine">حجر</option>
                <option value="stop_task">إيقاف المهمة</option>
              </select>
            </div>
          ))}
        </div>
        {notice && <div className="text-emerald-700 font-semibold">{notice}</div>}
      </section>
    </div>
  );
};
