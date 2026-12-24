import React, { useCallback, useEffect, useState } from 'react';
import { Filter, Play, RotateCcw, ShieldBan, Trash2, UserX } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { LeadQualityBreakdown, SourceQualityRow } from '../../../engine/operationsLogic';
import type { LastSeenWindow, ScrapeDatabaseSummary } from '../../../types/omni';

interface CleaningRunRow {
  id: string;
  mode: string;
  quality_before: number;
  quality_after: number;
  input_count: number;
  output_count: number;
  removed_bots_deleted: number;
  normalized_phones: number;
  normalized_usernames: number;
  deduplicated_count: number;
  suppressed_count: number;
  invalid_count: number;
  hot_count: number;
  warm_count: number;
  cold_count: number;
  undone: number;
  can_undo: number;
  created_at: string;
}

interface SegmentRow {
  id: string;
  name: string;
  segment_type: string;
  cached_count: number;
  legal_basis: string;
  source_label: string;
}

interface SuppressionRow {
  id: string;
  match_type: string;
  match_value: string;
  reason: string;
  legal_basis: string;
  consent_source: string;
}

interface ErasureRow {
  id: string;
  target_type: string;
  target_value: string;
  removed_leads_count: number;
  reason: string;
  processed_at: string;
}

export const DataQualityPipelinePanel: React.FC<{ onRefreshState: () => Promise<void> }> = ({ onRefreshState }) => {
  const [runs, setRuns] = useState<CleaningRunRow[]>([]);
  const [segments, setSegments] = useState<SegmentRow[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionRow[]>([]);
  const [breakdown, setBreakdown] = useState<LeadQualityBreakdown | null>(null);
  const [sources, setSources] = useState<SourceQualityRow[]>([]);
  const [erasureLog, setErasureLog] = useState<ErasureRow[]>([]);
  const [defaultCc, setDefaultCc] = useState('+966');
  const [removeBots, setRemoveBots] = useState(true);
  const [removeAdmins, setRemoveAdmins] = useState(false);
  const [requireReachable, setRequireReachable] = useState(false);
  const [pipelineDbId, setPipelineDbId] = useState('');
  const [dbs, setDbs] = useState<ScrapeDatabaseSummary[]>([]);

  const [segName, setSegName] = useState('');
  const [segType, setSegType] = useState<'dynamic' | 'static'>('dynamic');
  const [segMinScore, setSegMinScore] = useState(0);
  const [segLanguages, setSegLanguages] = useState<string[]>([]);
  const [segSources, setSegSources] = useState('');
  const [segDbIds, setSegDbIds] = useState<string[]>([]);
  const [segRequirePhone, setSegRequirePhone] = useState(false);
  const [segRequireUsername, setSegRequireUsername] = useState(false);
  const [segLastSeen, setSegLastSeen] = useState<LastSeenWindow[]>([]);
  const [segTags, setSegTags] = useState('');
  const [segLegal, setSegLegal] = useState('legitimate_interest');

  const [supType, setSupType] = useState<'username' | 'phone' | 'userId' | 'keyword'>('username');
  const [supVal, setSupVal] = useState('');
  const [supReason, setSupReason] = useState('opt_out');

  const [eraseType, setEraseType] = useState<'username' | 'phone' | 'userId'>('username');
  const [eraseVal, setEraseVal] = useState('');

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [ovRes, sqRes, dbRes] = await Promise.all([
      apiFetch('/api/ops/overview'),
      apiFetch('/api/ops/data/source-quality'),
      apiFetch('/api/scraper-hub/databases'),
    ]);
    if (ovRes.ok) {
      const d = await ovRes.json();
      setRuns(d.cleaningRuns ?? []);
      setSegments(d.segments ?? []);
      setSuppressions(d.suppressionEntries ?? []);
      setErasureLog(d.erasureLog ?? []);
    }
    if (sqRes.ok) {
      const d = await sqRes.json();
      setBreakdown(d.breakdown ?? null);
      setSources(d.sources ?? []);
    }
    if (dbRes.ok) {
      const d = await dbRes.json();
      setDbs(d.databases ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunPipeline = async (dryRun: boolean) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/ops/data/pipeline/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dryRun,
          dbId: pipelineDbId || null,
          defaultCountryCode: defaultCc,
          removeBotsAndDeleted: removeBots,
          removeAdmins,
          requireReachable,
        }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'فشل تشغيل خط التنظيف.');
      setRuns(d.runs ?? []);
      const r = d.report;
      setNotice(
        `${dryRun ? 'معاينة جافة' : 'تم التطبيق'}${pipelineDbId ? ' (قاعدة محددة)' : ''}: ${r.inputCount} → ${r.outputCount} سجل · الجودة: ${r.qualityBefore}% → ${r.qualityAfter}% · تكرار: ${r.deduplicatedCount} · استبعاد: ${r.suppressedCount}`
      );
      if (!dryRun) await onRefreshState();
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async (runId: string) => {
    setError('');
    try {
      const res = await apiFetch(`/api/ops/data/pipeline/${runId}/undo`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return setError(d.error || 'تعذر التراجع عن العملية.');
      setRuns(d.runs ?? []);
      const preserved = Number(d.preservedNewCount ?? 0);
      setNotice(
        `تم التراجع غير التدميري واستعادة ${d.restoredCount} سجلاً${preserved > 0 ? ` مع الاحتفاظ بـ ${preserved} سجل جديد أُضيف لاحقاً` : ''}.`
      );
      await onRefreshState();
    } catch {
      setError('تعذر الاتصال بالخادم أثناء التراجع عن عملية التنظيف.');
    }
  };

  const handleAddSegment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!segName.trim()) return;
    setError('');
    const res = await apiFetch('/api/ops/data/segments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: segName.trim(),
        segmentType: segType,
        rules: {
          minScore: segMinScore,
          languages: segLanguages,
          sources: segSources.split(/[,،]+/).map((s) => s.trim()).filter(Boolean),
          dbIds: segDbIds,
          requirePhone: segRequirePhone,
          requireUsername: segRequireUsername,
          lastSeenWindows: segLastSeen,
          tags: segTags.split(/[,،]+/).map((s) => s.trim()).filter(Boolean),
        },
        legalBasis: segLegal,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error || 'تعذر حفظ الشريحة.');
      return;
    }
    setSegments(d.segments ?? []);
    setSegName('');
    setSegSources('');
    setSegTags('');
    setNotice(`تم حفظ الشريحة «${segName.trim()}» (${d.matchedCount ?? 0} سجل مطابق).`);
  };

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supVal.trim()) return;
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/ops/data/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchType: supType,
          matchValue: supVal.trim(),
          reason: supReason,
          legalBasis: 'opt_out_request',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'تعذر إضافة العنصر إلى قائمة الاستبعاد الشاملة.');
        return;
      }
      setSuppressions(d.entries ?? []);
      setSupVal('');
      setNotice('تمت إضافة القيد إلى قائمة الاستبعاد الشاملة.');
      await onRefreshState();
    } catch {
      setError('تعذر الاتصال بالخادم أثناء تحديث قائمة الاستبعاد.');
    }
  };

  return (
    <div className="space-y-5 mt-6">
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>}

      {/* 6-Metric Quality Breakdown */}
      {breakdown && (
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          {[
            ['درجة الجودة الكلية', `${breakdown.compositeScore}/100`, 'text-emerald-700'],
            ['الاكتمال', `${breakdown.completenessPct}%`, 'text-slate-900'],
            ['قابلية الوصول', `${breakdown.reachabilityPct}%`, 'text-sky-700'],
            ['عدم التكرار', `${breakdown.uniquenessPct}%`, 'text-indigo-700'],
            ['الحداثة (3 أيام)', `${breakdown.freshnessPct}%`, 'text-amber-700'],
            ['النشطون', `${breakdown.activeRatePct}%`, 'text-emerald-700'],
          ].map(([label, val, color]) => (
            <div key={label} className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-slate-500">{label}</div>
              <div className={`text-lg font-bold font-mono-tabular mt-0.5 ${color}`}>{val}</div>
            </div>
          ))}
        </section>
      )}

      {/* 7-Step Pipeline */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">خط التنظيف المرحلي (7 خطوات) مع معاينة جافة والتراجع (Undo)</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleRunPipeline(true)}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              معاينة الأثر (Dry-Run)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleRunPipeline(false)}
              className="min-h-[36px] px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold flex items-center gap-1 hover:bg-sky-700"
            >
              <Play className="w-3.5 h-3.5" />
              تشغيل وتطبيق التنظيف
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <label className="flex items-center gap-1.5">
            نطاق التنظيف
            <select
              value={pipelineDbId}
              onChange={(e) => setPipelineDbId(e.target.value)}
              className="h-8 px-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">كافة السجلات</option>
              {dbs.map((db) => (
                <option key={db.id} value={db.id}>{db.name} ({db.leadCount})</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            الدولة الافتراضية E.164
            <input value={defaultCc} onChange={(e) => setDefaultCc(e.target.value)} className="w-20 h-8 px-2 border border-slate-300 rounded-lg font-mono-tabular" />
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={removeBots} onChange={(e) => setRemoveBots(e.target.checked)} />
            إزالة البوتات والحسابات المحذوفة
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={removeAdmins} onChange={(e) => setRemoveAdmins(e.target.checked)} />
            إزالة المشرفين
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={requireReachable} onChange={(e) => setRequireReachable(e.target.checked)} />
            اشتراط وسيلة تواصل (معرف أو هاتف)
          </label>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          {runs.length === 0 ? (
            <p className="text-slate-500 py-2">لا توجد عمليات تنظيف منفذة بعد.</p>
          ) : (
            runs.slice(0, 6).map((r) => (
              <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {r.mode === 'dry_run' ? 'معاينة' : 'تطبيق فعلي'} · {r.input_count} → {r.output_count} سجل · الجودة: {r.quality_before}% → {r.quality_after}%
                    {r.undone ? ' (تم التراجع)' : ''}
                  </div>
                  <div className="text-slate-500">
                    بوتات/محذوف: {r.removed_bots_deleted} · مكرر: {r.deduplicated_count} · استبعاد: {r.suppressed_count} · ساخن/دافئ/بارد: {r.hot_count}/{r.warm_count}/{r.cold_count}
                  </div>
                </div>
                {r.mode === 'applied' && !r.undone && Boolean(r.can_undo) && (
                  <button
                    type="button"
                    onClick={() => handleUndo(r.id)}
                    className="min-h-[32px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    تراجع
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Segments */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">الشرائح الديناميكية والأساس القانوني</h3>
          <form onSubmit={handleAddSegment} className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input placeholder="اسم الشريحة" value={segName} onChange={(e) => setSegName(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg sm:col-span-2" />
              <select value={segType} onChange={(e) => setSegType(e.target.value as 'dynamic' | 'static')} className="h-9 px-2 border border-slate-300 rounded-lg bg-white">
                <option value="dynamic">ديناميكية</option>
                <option value="static">ثابتة (Snapshot)</option>
              </select>
              <select value={segLegal} onChange={(e) => setSegLegal(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg bg-white">
                <option value="legitimate_interest">مصلحة مشروعة</option>
                <option value="explicit_consent">موافقة صريحة</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="number" min={0} max={100} value={segMinScore} onChange={(e) => setSegMinScore(Number(e.target.value) || 0)} placeholder="أقل تقييم AI" className="h-9 px-2 border border-slate-300 rounded-lg" aria-label="الحد الأدنى للتقييم" />
              <input placeholder="مصادر (مفصولة بفاصلة)" value={segSources} onChange={(e) => setSegSources(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
              <input placeholder="وسوم مطلوبة (فاصلة)" value={segTags} onChange={(e) => setSegTags(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={segRequirePhone} onChange={(e) => setSegRequirePhone(e.target.checked)} />
                <span>يشترط هاتف</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={segRequireUsername} onChange={(e) => setSegRequireUsername(e.target.checked)} />
                <span>يشترط يوزرنيم</span>
              </label>
              <span className="text-slate-400">|</span>
              {['Arabic', 'English', 'Mixed'].map((lang) => (
                <label key={lang} className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={segLanguages.includes(lang)}
                    onChange={() => setSegLanguages((prev) => prev.includes(lang) ? prev.filter((x) => x !== lang) : [...prev, lang])}
                  />
                  <span>{lang}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span>آخر ظهور:</span>
              {(['online', '24h', '3d', 'week', 'recently'] as LastSeenWindow[]).map((win) => (
                <label key={win} className="flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={segLastSeen.includes(win)}
                    onChange={() => setSegLastSeen((prev) => prev.includes(win) ? prev.filter((x) => x !== win) : [...prev, win])}
                  />
                  <span>{win}</span>
                </label>
              ))}
            </div>
            {dbs.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                <span>قواعد محددة:</span>
                {dbs.slice(0, 6).map((db) => (
                  <label key={db.id} className="flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={segDbIds.includes(db.id)}
                      onChange={() => setSegDbIds((prev) => prev.includes(db.id) ? prev.filter((x) => x !== db.id) : [...prev, db.id])}
                    />
                    <span>{db.name}</span>
                  </label>
                ))}
              </div>
            )}
            <button type="submit" className="w-full h-9 rounded-lg bg-slate-900 text-white font-semibold">حفظ الشريحة</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs">
            {segments.map((s) => (
              <div key={s.id} className="py-2 flex items-center justify-between">
                <span>
                  <strong className="text-slate-900">{s.name}</strong> · {s.cached_count} سجل · {s.legal_basis}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      const r = await apiFetch(`/api/ops/data/segments/${s.id}`, { method: 'DELETE' });
                      const d = await r.json().catch(() => ({}));
                      if (!r.ok) {
                        setError(d.error || `تعذر حذف الشريحة «${s.name}».`);
                        return;
                      }
                      setSegments(d.segments ?? []);
                    } catch {
                      setError('تعذر الاتصال بالخادم أثناء حذف الشريحة.');
                    }
                  }}
                  className="text-slate-400 hover:text-rose-600"
                  aria-label={`حذف ${s.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Global Suppression / Opt-Out */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldBan className="w-4 h-4 text-rose-600" />
            <h3 className="text-sm font-bold text-slate-900">قائمة الاستبعاد وإلغاء الاشتراك الشاملة (Opt-Out)</h3>
          </div>
          <form onSubmit={handleAddSuppression} className="grid grid-cols-3 gap-2 text-xs">
            <select value={supType} onChange={(e) => setSupType(e.target.value as typeof supType)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="username">معرف @</option>
              <option value="phone">هاتف</option>
              <option value="userId">معرف رقمي</option>
              <option value="keyword">كلمة</option>
            </select>
            <input placeholder="القيمة" value={supVal} onChange={(e) => setSupVal(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="السبب" value={supReason} onChange={(e) => setSupReason(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="col-span-3 h-9 rounded-lg bg-rose-700 text-white font-semibold">إضافة إلى الاستبعاد الشامل</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
            {suppressions.map((s) => (
              <div key={s.id} className="py-2 flex items-center justify-between">
                <span>
                  <span className="font-mono-tabular font-semibold text-slate-900">{s.match_value}</span> ({s.match_type}) · {s.reason}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      const r = await apiFetch(`/api/ops/data/suppression/${s.id}`, { method: 'DELETE' });
                      const d = await r.json().catch(() => ({}));
                      if (!r.ok) {
                        setError(d.error || `تعذر حذف القيد «${s.match_value}».`);
                        return;
                      }
                      setSuppressions(d.entries ?? []);
                    } catch {
                      setError('تعذر الاتصال بالخادم أثناء حذف قيد الاستبعاد.');
                    }
                  }}
                  className="text-slate-400 hover:text-rose-600"
                  aria-label={`حذف ${s.match_value}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Source Quality + Right to Erasure */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">جودة المصادر ({sources.length})</h3>
          {sources.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد مصادر مصنفة بعد.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-2">المصدر</th>
                    <th className="py-2 px-2">السجلات</th>
                    <th className="py-2 px-2">يوزرنيم%</th>
                    <th className="py-2 px-2">نشط%</th>
                    <th className="py-2 px-2">الجودة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {sources.map((s) => (
                    <tr key={s.sourceGroup}>
                      <td className="py-2 px-2 font-sans font-semibold text-slate-900">{s.sourceGroup}</td>
                      <td className="py-2 px-2">{s.total}</td>
                      <td className="py-2 px-2">{s.usernamePct}%</td>
                      <td className="py-2 px-2">{s.activePct}%</td>
                      <td className="py-2 px-2 font-bold text-emerald-700">{s.qualityScore}/100</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <UserX className="w-4 h-4 text-rose-600" />
            <h3 className="text-sm font-bold text-slate-900">تنفيذ الحق في المحو (الامتثال والخصوصية)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!eraseVal.trim()) return;
              setError('');
              try {
                const r = await apiFetch('/api/ops/data/erase', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ targetType: eraseType, targetValue: eraseVal.trim(), reason: 'طلب محو بيانات' }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) return setError(d.error || 'تعذر تنفيذ طلب المحو.');
                setErasureLog(d.log ?? []);
                setSuppressions(d.suppressionEntries ?? []);
                setEraseVal('');
                setNotice(`تم تنفيذ الحق في المحو وحُذف ${d.removedLeadsCount} سجل وأُضيف إلى قائمة الاستبعاد الدائمة.`);
                await onRefreshState();
              } catch {
                setError('تعذر الاتصال بالخادم أثناء تنفيذ طلب المحو.');
              }
            }}
            className="grid grid-cols-3 gap-2 text-xs"
          >
            <select value={eraseType} onChange={(e) => setEraseType(e.target.value as typeof eraseType)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="username">معرف @</option>
              <option value="phone">رقم الهاتف</option>
              <option value="userId">User ID</option>
            </select>
            <input placeholder="القيمة المراد محوها" value={eraseVal} onChange={(e) => setEraseVal(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="h-9 rounded-lg bg-rose-700 text-white font-semibold">تنفيذ المحو</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-36 overflow-y-auto">
            {erasureLog.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد طلبات محو منفذة بعد.</p>
            ) : (
              erasureLog.slice(0, 8).map((el) => (
                <div key={el.id} className="py-1.5 flex items-center justify-between">
                  <span className="font-mono-tabular text-slate-800">{el.target_type}: {el.target_value} (حُذف {el.removed_leads_count})</span>
                  <span className="text-[10px] text-slate-400 font-mono-tabular">{el.processed_at}</span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
