import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, TrendingUp, Users } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';

interface DashboardData {
  destinations: Array<{
    id: string;
    title: string;
    handle: string;
    chat_type: string;
    member_count: number;
    capacity_limit: number;
    daily_growth: number;
    growth_7d: number;
    remaining: number;
    directAddRemaining: number;
    needsRotation: boolean;
  }>;
  activeTasks: Array<{ id: string; title: string; status: string; progress: number; total: number; lastEvent: string }>;
  counters: {
    invited: number;
    added: number;
    failed: number;
    skipped: number;
    joinedByLink: number;
    pendingRequests: number;
  };
  retention: {
    overallD1Pct: number | null;
    overallD7Pct: number | null;
    overallPendingD1?: number;
    overallPendingD7?: number;
    overallChurnPct: number;
    sources: Array<{ sourceList: string; added: number; retentionD1Pct: number | null; retentionD7Pct: number | null; churnRatePct: number; shouldPauseSource: boolean }>;
  };
  accountCapacity: { total: number; available: number; coolingDown: number; quarantined: number };
  alerts: Array<{ id: string; severity: 'warning' | 'danger' | 'info'; titleAr: string; detailAr: string }>;
}

export const GrowthDashboardPanel: React.FC<{ onNavigateSub: (sub: string) => void }> = ({ onNavigateSub }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = async () => {
    setLoading(true);
    setErr('');
    try {
      const r = await apiFetch('/api/growth-hub/dashboard');
      if (!r.ok) throw new Error('تعذر تحميل بيانات لوحة النمو.');
      setData(await r.json());
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'خطأ في التحميل.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) {
    return <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">جاري تحميل لوحة النمو...</div>;
  }
  if (err && !data) {
    return <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-700">{err}</div>;
  }
  if (!data) return null;

  return (
    <div className="space-y-5">
      {/* Alerts Strip */}
      {data.alerts.length > 0 && (
        <div className="space-y-2">
          {data.alerts.map((a) => (
            <div
              key={a.id}
              className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs ${
                a.severity === 'danger'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : a.severity === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              {a.severity === 'danger' ? <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
              <div>
                <div className="font-bold">{a.titleAr}</div>
                <div className="opacity-90 mt-0.5">{a.detailAr}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigateSub('campaign-builder')}
            className="min-h-[38px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
          >
            إطلاق حملة دعوة جديدة
          </button>
          <button
            type="button"
            onClick={() => onNavigateSub('methods')}
            className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold"
          >
            إدارة الروابط وQR
          </button>
          <button
            type="button"
            onClick={() => onNavigateSub('join-requests')}
            className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold"
          >
            طلبات الانضمام ({data.counters.pendingRequests})
          </button>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-700 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث</span>
        </button>
      </div>

      {/* Quick setup hint when destinations or eligible accounts are empty */}
      {(data.destinations.length === 0 || data.accountCapacity.total === 0) && (
        <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>خطوة البدء السريع:</strong>{' '}
            {data.accountCapacity.total === 0
              ? 'لا توجد حسابات متصلة بعد — أضف حساباً من الخزنة ثم خصّص وجهتك الأولى.'
              : 'أضف قناتك أو مجموعتك كوجهة نمو لتفعيل حدود السعة والتدوير التلقائي وقياس الاحتفاظ.'}
          </div>
          {data.destinations.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigateSub('destinations')}
              className="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold shrink-0"
            >
              إضافة وجهة الآن
            </button>
          )}
        </div>
      )}

      {/* Funnel Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'تمت دعوتهم', value: data.counters.invited, color: 'text-sky-700' },
          { label: 'تمت إضافتهم', value: data.counters.added, color: 'text-emerald-700' },
          { label: 'فشل', value: data.counters.failed, color: 'text-rose-700' },
          { label: 'تم تخطيه', value: data.counters.skipped, color: 'text-slate-700' },
          { label: 'انضم عبر الرابط', value: data.counters.joinedByLink, color: 'text-indigo-700' },
          { label: 'طلبات معلقة', value: data.counters.pendingRequests, color: 'text-amber-700' },
        ].map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-500">{c.label}</div>
            <div className={`text-2xl font-bold font-mono-tabular mt-1 ${c.color}`}>{c.value.toLocaleString('en-US')}</div>
          </div>
        ))}
      </div>

      {/* Retention + Account Capacity Tiles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <span>بلاطات الاحتفاظ وجودة المصادر (D1 / D7)</span>
          </div>
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-100">
              <div className="text-[11px] text-emerald-800">احتفاظ يوم 1</div>
              <div className="text-xl font-bold font-mono-tabular text-emerald-900 mt-0.5">
                {data.retention.overallD1Pct === null ? '—' : `${data.retention.overallD1Pct}%`}
              </div>
              {data.retention.overallD1Pct === null && (
                <div className="text-[10px] text-emerald-700 mt-0.5">
                  قيد التحقق{data.retention.overallPendingD1 ? ` (${data.retention.overallPendingD1})` : ''}
                </div>
              )}
            </div>
            <div className="p-3 rounded-lg bg-sky-50/70 border border-sky-100">
              <div className="text-[11px] text-sky-800">احتفاظ 7 أيام</div>
              <div className="text-xl font-bold font-mono-tabular text-sky-900 mt-0.5">
                {data.retention.overallD7Pct === null ? '—' : `${data.retention.overallD7Pct}%`}
              </div>
              {data.retention.overallD7Pct === null && (
                <div className="text-[10px] text-sky-700 mt-0.5">
                  قيد التحقق{data.retention.overallPendingD7 ? ` (${data.retention.overallPendingD7})` : ''}
                </div>
              )}
            </div>
            <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-100">
              <div className="text-[11px] text-rose-800">معدل المغادرة</div>
              <div className="text-xl font-bold font-mono-tabular text-rose-900 mt-0.5">{data.retention.overallChurnPct}%</div>
            </div>
          </div>
          {data.retention.sources.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد بيانات احتفاظ مسجلة بعد — تبدأ تلقائياً مع أول حملة دعوة.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs max-h-40 overflow-y-auto">
              {data.retention.sources.slice(0, 6).map((s) => (
                <div key={s.sourceList} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 truncate">{s.sourceList}</span>
                  <span className="font-mono-tabular text-slate-600 shrink-0">
                    D1: {s.retentionD1Pct === null ? 'قيد التحقق' : `${s.retentionD1Pct}%`} · D7: {s.retentionD7Pct === null ? 'قيد التحقق' : `${s.retentionD7Pct}%`} · تسرب: {s.churnRatePct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Users className="w-4 h-4 text-sky-600" />
            <span>سعة الحسابات المؤهّلة</span>
          </div>
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-100">
              <div className="text-[11px] text-emerald-800 flex items-center justify-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> متاحة
              </div>
              <div className="text-xl font-bold font-mono-tabular text-emerald-900 mt-0.5">{data.accountCapacity.available}</div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-100">
              <div className="text-[11px] text-amber-800 flex items-center justify-center gap-1">
                <Clock className="w-3.5 h-3.5" /> قيد التهدئة
              </div>
              <div className="text-xl font-bold font-mono-tabular text-amber-900 mt-0.5">{data.accountCapacity.coolingDown}</div>
            </div>
            <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-100">
              <div className="text-[11px] text-rose-800 flex items-center justify-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5" /> قيد الحجر
              </div>
              <div className="text-xl font-bold font-mono-tabular text-rose-900 mt-0.5">{data.accountCapacity.quarantined}</div>
            </div>
          </div>
          <div className="text-xs text-slate-500">
            إجمالي الحسابات في مساحة العمل: <strong className="font-mono-tabular text-slate-800">{data.accountCapacity.total}</strong>
          </div>
        </section>
      </div>

      {/* Destinations Overview */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Activity className="w-4 h-4 text-sky-600" />
            <span>نظرة عامة على الوجهات ({data.destinations.length})</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSub('destinations')}
            className="text-xs font-semibold text-sky-700 hover:underline"
          >
            إدارة الوجهات
          </button>
        </div>
        {data.destinations.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد وجهات مسجلة بعد — أضف قناتك أو مجموعتك من قسم «إدارة الوجهات والسعة».</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 font-semibold">الوجهة</th>
                  <th className="py-2 px-3 font-semibold">النوع</th>
                  <th className="py-2 px-3 font-semibold">الأعضاء</th>
                  <th className="py-2 px-3 font-semibold">نمو يومي / 7 أيام</th>
                  <th className="py-2 px-3 font-semibold">السعة المتبقية</th>
                  <th className="py-2 px-3 font-semibold">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.destinations.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 px-3 font-semibold text-slate-900">
                      {d.title} {d.handle ? <span className="font-mono-tabular font-normal text-slate-500">({d.handle})</span> : null}
                    </td>
                    <td className="py-2 px-3 text-slate-600">{d.chat_type === 'channel' ? 'قناة' : d.chat_type === 'basic_group' ? 'مجموعة عادية' : 'مجموعة فائقة'}</td>
                    <td className="py-2 px-3 font-mono-tabular">{Number(d.member_count ?? 0).toLocaleString('en-US')}</td>
                    <td className="py-2 px-3 font-mono-tabular text-emerald-700">+{d.daily_growth ?? 0} / +{d.growth_7d ?? 0}</td>
                    <td className="py-2 px-3 font-mono-tabular">{d.remaining.toLocaleString('en-US')}</td>
                    <td className="py-2 px-3">
                      <span className={d.needsRotation ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                        {d.needsRotation ? 'تحتاج تدوير' : 'جاهزة'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Active Invite Tasks */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900">مهام الدعوة النشطة ({data.activeTasks.length})</h3>
        {data.activeTasks.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد مهام دعوة جارية حالياً.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.activeTasks.map((t) => {
              const pct = Math.min(100, Math.round((t.progress / Math.max(1, t.total)) * 100));
              return (
                <div key={t.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{t.title}</div>
                    <div className="text-slate-500 mt-0.5">{t.lastEvent}</div>
                  </div>
                  <div className="w-full sm:w-44 space-y-1">
                    <div className="flex justify-between font-mono-tabular text-[11px] text-slate-600">
                      <span>{t.status}</span>
                      <span>{t.progress}/{t.total} ({pct}%)</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-sky-600 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
