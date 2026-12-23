import React, { useEffect, useState } from 'react';
import { BarChart3, Download, RotateCcw, ShieldBan, Zap } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../../lib/apiClient';
import { isRetryableInviteError, type AdderAnalyticsSummary, type InviteMethodMode } from '../../../engine/growthLogic';
import type { TelegramAccount } from '../../../types/omni';

// ============================================================================
// D7 (3.1): Direct Smart Invite (Ephemeral — no permanent leads storage)
// ============================================================================
export const DirectSmartInviteEphemeralPanel: React.FC<{
  accounts: TelegramAccount[];
  onRefreshState: () => Promise<void>;
}> = ({ accounts, onRefreshState }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [accountId, setAccountId] = useState(connected[0]?.id || '');
  const [targetGroup, setTargetGroup] = useState('');
  const [rawTargets, setRawTargets] = useState('');
  const [inviteMethod, setInviteMethod] = useState<InviteMethodMode>('direct_add');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [results, setResults] = useState<Array<{ target: string; status: string; message: string }>>([]);

  const runDirect = async () => {
    setBusy(true);
    setMsg('');
    setResults([]);
    try {
      const r = await apiFetch('/api/growth-hub/direct-invite-ephemeral', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: accountId || connected[0]?.id,
          targetGroup: targetGroup.trim(),
          rawTargets,
          inviteMethod,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذر تنفيذ الدعوة السريعة.');
      setResults(data.results ?? []);
      const extraNotes: string[] = [];
      if (data.truncatedCount > 0) extraNotes.push(`تم اقتصاص ${data.truncatedCount} هدف لتجاوز الحد الأقصى الآمن (25 هدفاً للدفعة)`);
      if (data.abortedReason) extraNotes.push(`توقفت الدفعة وقائياً: ${data.abortedReason}`);
      setMsg(
        `اكتملت الدعوة المؤقتة (${(data.results ?? []).length} هدف، تكرار محذوف: ${data.duplicatesRemoved ?? 0})${extraNotes.length ? ` · ${extraNotes.join(' · ')}` : ''}.`
      );
      await onRefreshState();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'فشلت العملية.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-amber-600" />
          <h3 className="text-sm font-bold text-slate-900">الدعوة الذكية المباشرة المؤقتة (بدون حفظ دائم في القاعدة)</h3>
        </div>
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600">
          محمية بـ account_busy_lock
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <select
          aria-label="حساب الدعوة المباشرة"
          value={accountId || connected[0]?.id || ''}
          onChange={(e) => setAccountId(e.target.value)}
          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
        >
          {connected.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
          {connected.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName} ({a.phone})
            </option>
          ))}
        </select>
        <input
          dir="ltr"
          value={targetGroup}
          onChange={(e) => setTargetGroup(e.target.value)}
          placeholder="@target_group"
          className="h-9 px-2.5 rounded-lg border border-slate-300 font-mono-tabular text-left"
        />
        <select
          aria-label="طريقة الدعوة المؤقتة"
          value={inviteMethod}
          onChange={(e) => setInviteMethod(e.target.value as InviteMethodMode)}
          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
        >
          <option value="direct_add">إضافة مباشرة للمجموعة</option>
          <option value="dm_with_link">رسالة خاصة + رابط (DM)</option>
          <option value="contact_import_add">استيراد جهة اتصال ثم إضافة</option>
        </select>
      </div>
      <textarea
        rows={3}
        dir="ltr"
        value={rawTargets}
        onChange={(e) => setRawTargets(e.target.value)}
        placeholder={'@user1\n@user2\n+966500000000'}
        className="w-full p-2.5 rounded-lg border border-slate-300 font-mono-tabular text-left"
      />
      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
        حد أمان الدفعة الفورية: بحد أقصى <strong>25 هدفاً</strong> لكل تشغيل مع تأخير عشوائي 2.5–5 ثوانٍ وإيقاف وقائي فوري عند FloodWait أو PeerFlood.
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || connected.length === 0 || !targetGroup.trim() || !rawTargets.trim()}
          onClick={() => void runDirect()}
          className="h-9 px-4 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold"
        >
          {busy ? 'جاري التنفيذ...' : 'تنفيذ دعوة فورية مؤقتة'}
        </button>
        {msg && <span className="text-slate-800 font-semibold">{msg}</span>}
      </div>
      {results.length > 0 && (
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-40 overflow-y-auto">
          {results.map((res, i) => (
            <div key={`${res.target}-${i}`} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-mono-tabular font-semibold">{res.target}</span>
              <span
                className={`font-semibold ${
                  res.status === 'added' || res.status === 'sent'
                    ? 'text-emerald-700'
                    : res.status === 'skipped'
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}
              >
                {res.message}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

// ============================================================================
// D2 (3.7): Failed Targets Retry Manager
// ============================================================================
export const FailedTargetsManagerPanel: React.FC<{ onRefreshState?: () => Promise<void> }> = ({ onRefreshState }) => {
  const [failed, setFailed] = useState<Array<Record<string, unknown>>>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [useDifferentAccounts, setUseDifferentAccounts] = useState(true);
  const [searchQ, setSearchQ] = useState('');
  const [errorFilter, setErrorFilter] = useState<'all' | 'retryable' | 'permanent'>('all');
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      const r = await apiFetch('/api/growth-hub/failed-targets');
      if (r.ok) setFailed((await r.json()).failed ?? []);
      else setMsg('تعذر تحميل قائمة الأهداف الفاشلة.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'تعذر الاتصال بالخادم.');
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const filteredFailed = failed.filter((o) => {
    const code = String(o.error_code || o.status || '');
    const retryable = isRetryableInviteError(code);
    if (errorFilter === 'retryable' && !retryable) return false;
    if (errorFilter === 'permanent' && retryable) return false;
    if (searchQ.trim()) {
      const needle = searchQ.trim().toLowerCase();
      const hay = `${o.target_handle || ''} ${o.target_name || ''} ${o.destination_handle || ''} ${code} ${o.reason_ar || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const toggle = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const retrySelected = async () => {
    const r = await apiFetch('/api/growth-hub/failed-targets/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcomeIds: selectedIds, useDifferentAccounts }),
    });
    const d = await r.json().catch(() => ({}));
    setMsg(
      r.ok
        ? `تمت جدولة إعادة محاولة ${d.queuedCount} هدف بحسابات بديلة${d.skippedPermanentCount ? ` (تم استبعاد ${d.skippedPermanentCount} خطأ دائم تلقائياً)` : ''}.`
        : d.error || 'تعذر إعادة المحاولة.'
    );
    if (r.ok) {
      setSelectedIds([]);
      await load();
      if (onRefreshState) await onRefreshState();
    }
  };

  const blacklistSelected = async () => {
    const handles = failed
      .filter((o) => selectedIds.includes(String(o.id)) && o.target_handle)
      .map((o) => String(o.target_handle));
    const r = await apiFetch('/api/growth-hub/failed-targets/blacklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handles, reason: 'failed_invite' }),
    });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? `تم نقل ${d.blacklistedCount} هدف إلى القائمة السوداء (adder_only — يحفظ DM).` : d.error || 'تعذر النقل.');
    if (r.ok) {
      setSelectedIds([]);
      await load();
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">مدير الأهداف الفاشلة وإعادة المحاولة ({failed.length})</h3>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={useDifferentAccounts}
              onChange={(e) => setUseDifferentAccounts(e.target.checked)}
              className="accent-sky-600"
            />
            <span>إعادة بحسابات مختلفة</span>
          </label>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => void retrySelected()}
            className="h-8 px-3 rounded-lg bg-sky-600 text-white disabled:opacity-50 font-semibold inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" /> إعادة المحدد ({selectedIds.length})
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => void blacklistSelected()}
            className="h-8 px-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 disabled:opacity-50 font-semibold inline-flex items-center gap-1"
          >
            <ShieldBan className="w-3.5 h-3.5" /> حظر adder_only
          </button>
          <button
            type="button"
            onClick={() => {
              void downloadAuthenticatedFile('/api/growth-hub/failed-targets/export', 'failed-targets.csv').catch((e) =>
                setMsg(e instanceof Error ? e.message : 'تعذر تنزيل ملف CSV.')
              );
            }}
            className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 inline-flex items-center gap-1 font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="بحث في الهدف أو الوجهة أو رمز الخطأ..."
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          className="flex-1 min-w-[180px] h-8 px-2.5 border border-slate-200 rounded-lg"
        />
        <select
          aria-label="تصنيف الخطأ"
          value={errorFilter}
          onChange={(e) => setErrorFilter(e.target.value as 'all' | 'retryable' | 'permanent')}
          className="h-8 px-2 border border-slate-200 rounded-lg bg-white"
        >
          <option value="all">كل الأخطاء ({failed.length})</option>
          <option value="retryable">مؤقت قابل لإعادة المحاولة</option>
          <option value="permanent">دائم (خصوصية / محظور / غير موجود)</option>
        </select>
      </div>
      {msg && <div className="text-sky-800 font-semibold">{msg}</div>}
      <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-56 overflow-y-auto">
        <table className="w-full text-right text-[11px]">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="py-2 px-2 w-8">
                <input
                  type="checkbox"
                  aria-label="تحديد جميع الفاشلين"
                  checked={filteredFailed.length > 0 && selectedIds.length === filteredFailed.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? filteredFailed.map((o) => String(o.id)) : [])}
                />
              </th>
              <th className="py-2 px-2">الهدف</th>
              <th className="py-2 px-2">الوجهة</th>
              <th className="py-2 px-2">الحساب السابق</th>
              <th className="py-2 px-2">رمز الخطأ / التصنيف</th>
              <th className="py-2 px-2">السبب</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredFailed.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-5 text-center text-slate-500">لا توجد أهداف فاشلة مطابقة حالياً.</td>
              </tr>
            ) : (
              filteredFailed.map((o) => {
                const id = String(o.id);
                const code = String(o.error_code || o.status || '');
                const retryable = isRetryableInviteError(code);
                return (
                  <tr key={id}>
                    <td className="py-1.5 px-2">
                      <input type="checkbox" checked={selectedIds.includes(id)} onChange={() => toggle(id)} />
                    </td>
                    <td className="py-1.5 px-2 font-mono-tabular font-semibold">{String(o.target_handle || o.target_name || '-')}</td>
                    <td className="py-1.5 px-2 font-mono-tabular">{String(o.destination_handle || '-')}</td>
                    <td className="py-1.5 px-2 font-mono-tabular">{String(o.account_phone || '-')}</td>
                    <td className="py-1.5 px-2">
                      <span className="text-rose-700 font-semibold">{code}</span>{' '}
                      <span className={`text-[10px] ${retryable ? 'text-amber-700' : 'text-slate-500'}`}>
                        ({retryable ? 'مؤقت' : 'دائم'})
                      </span>
                    </td>
                    <td className="py-1.5 px-2 text-slate-600">{String(o.reason_ar || '')}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

// ============================================================================
// D12 (3.14): Adder Analytics with Interactive Drilldown & File Export
// ============================================================================
interface DbAnalyticsSummary {
  totalOutcomes: number;
  addedCount: number;
  failedCount: number;
  skippedCount: number;
  privacyFallbackCount: number;
  pendingD1Count: number;
  pendingD7Count: number;
  byDay: Array<{ day: string; added: number; failed: number; total: number }>;
}

export const AdderAnalyticsPanel: React.FC = () => {
  const [summary, setSummary] = useState<AdderAnalyticsSummary | null>(null);
  const [dbSummary, setDbSummary] = useState<DbAnalyticsSummary | null>(null);
  const [days, setDays] = useState<'7' | '30' | '90' | 'all'>('30');
  const [drillRows, setDrillRows] = useState<Array<Record<string, unknown>>>([]);
  const [drillTitle, setDrillTitle] = useState('');

  const loadAnalytics = async (params?: { account?: string; destination?: string; errorCode?: string; range?: '7' | '30' | '90' | 'all' }) => {
    const activeRange = params?.range ?? days;
    const qs = new URLSearchParams();
    qs.set('days', activeRange);
    if (params?.account) qs.set('account', params.account);
    if (params?.destination) qs.set('destination', params.destination);
    if (params?.errorCode) qs.set('errorCode', params.errorCode);
    const r = await apiFetch(`/api/growth-hub/analytics?${qs.toString()}`);
    if (r.ok) {
      const data = await r.json();
      setSummary(data.summary ?? null);
      setDbSummary(data.dbSummary ?? null);
      setDrillRows(data.drillRows ?? []);
      setDrillTitle(
        params?.account
          ? `تفصيل الحساب: ${params.account}`
          : params?.destination
          ? `تفصيل الوجهة: ${params.destination}`
          : params?.errorCode
          ? `تفصيل الخطأ: ${params.errorCode}`
          : ''
      );
    }
  };

  useEffect(() => {
    void loadAnalytics({ range: days });
  }, [days]);

  const downloadJsonReport = () => {
    if (!summary) return;
    const payload = JSON.stringify({ rangeDays: days, generatedAt: new Date().toISOString(), summary, dbSummary }, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `growth-analytics-${days}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!summary) return null;

  const maxDailyTotal = Math.max(1, ...(dbSummary?.byDay ?? []).map((d) => d.total));

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-sky-600" />
          <h3 className="text-sm font-bold text-slate-900">تحليلات الإضافة والتفصيل (Drilldown)</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="المدى الزمني"
            value={days}
            onChange={(e) => setDays(e.target.value as typeof days)}
            className="h-8 px-2 rounded-lg border border-slate-300 bg-white"
          >
            <option value="7">آخر 7 أيام</option>
            <option value="30">آخر 30 يوماً</option>
            <option value="90">آخر 90 يوماً</option>
            <option value="all">كل الفترات</option>
          </select>
          <button
            type="button"
            onClick={() => downloadJsonReport()}
            className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5 font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تنزيل التقرير (JSON)</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile('/api/growth-hub/outcomes/export?format=csv', 'growth-outcomes.csv')}
            className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5 font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200"><div className="text-slate-500">الإجمالي</div><div className="text-lg font-bold font-mono-tabular">{dbSummary ? dbSummary.totalOutcomes : summary.total}</div></div>
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200"><div className="text-emerald-700">ناجح</div><div className="text-lg font-bold font-mono-tabular text-emerald-800">{dbSummary ? dbSummary.addedCount : summary.added}</div></div>
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200"><div className="text-amber-700">متخطى / مؤجّل</div><div className="text-lg font-bold font-mono-tabular text-amber-800">{dbSummary ? dbSummary.skippedCount + dbSummary.privacyFallbackCount : summary.skipped + summary.deferred}</div></div>
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200"><div className="text-rose-700">فاشل</div><div className="text-lg font-bold font-mono-tabular text-rose-800">{dbSummary ? dbSummary.failedCount : summary.failed}</div></div>
        <div className="p-3 rounded-lg bg-sky-50 border border-sky-200"><div className="text-sky-700">معدل النجاح</div><div className="text-lg font-bold font-mono-tabular text-sky-900">{summary.successRatePct}%</div></div>
      </div>

      {dbSummary && (
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-slate-800">النشاط اليومي (تجميع مباشر من القاعدة)</span>
            <span className="text-slate-600 font-mono-tabular">
              قيد فحص D1: <strong>{dbSummary.pendingD1Count}</strong> · قيد فحص D7: <strong>{dbSummary.pendingD7Count}</strong>
            </span>
          </div>
          {dbSummary.byDay.length === 0 ? (
            <div className="text-[11px] text-slate-500">لا توجد عمليات ضمن الفترة الزمنية المحددة.</div>
          ) : (
            <div className="flex items-end gap-1.5 h-24 pt-2 overflow-x-auto">
              {dbSummary.byDay.slice(-21).map((d) => {
                const totalH = Math.max(6, Math.round((d.total / maxDailyTotal) * 72));
                const addedH = Math.round((d.added / Math.max(1, d.total)) * totalH);
                return (
                  <div key={d.day} className="flex flex-col items-center gap-1 min-w-[26px]" title={`${d.day}: ناجح ${d.added} · فاشل ${d.failed} · إجمالي ${d.total}`}>
                    <div className="w-4 rounded-t bg-rose-300 overflow-hidden flex flex-col justify-end" style={{ height: `${totalH}px` }}>
                      <div className="w-full bg-emerald-500" style={{ height: `${addedH}px` }} />
                    </div>
                    <span className="text-[9px] font-mono-tabular text-slate-500">{d.day.slice(5)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="border border-slate-200 rounded-lg p-3 space-y-1.5">
          <div className="font-bold text-slate-800">حسب الحساب (اضغط للتفصيل)</div>
          {summary.byAccount.length === 0 ? (
            <div className="text-slate-400">لا توجد بيانات بعد.</div>
          ) : (
            summary.byAccount.slice(0, 6).map((a) => (
              <button
                key={a.accountPhone}
                type="button"
                onClick={() => void loadAnalytics({ account: a.accountPhone })}
                className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-sky-50 text-right font-mono-tabular"
              >
                <span className="truncate">{a.accountPhone}</span>
                <span className="text-emerald-700 font-semibold">{a.successRatePct}% ({a.added}/{a.total})</span>
              </button>
            ))
          )}
        </div>
        <div className="border border-slate-200 rounded-lg p-3 space-y-1.5">
          <div className="font-bold text-slate-800">حسب الوجهة (اضغط للتفصيل)</div>
          {summary.byDestination.length === 0 ? (
            <div className="text-slate-400">لا توجد بيانات بعد.</div>
          ) : (
            summary.byDestination.slice(0, 6).map((d) => (
              <button
                key={d.destinationHandle}
                type="button"
                onClick={() => void loadAnalytics({ destination: d.destinationHandle })}
                className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-sky-50 text-right font-mono-tabular"
              >
                <span className="truncate">{d.destinationHandle}</span>
                <span className="text-sky-700 font-semibold">{d.added}/{d.total}</span>
              </button>
            ))
          )}
        </div>
        <div className="border border-slate-200 rounded-lg p-3 space-y-1.5">
          <div className="font-bold text-slate-800">أكثر رموز الأخطاء (اضغط للتفصيل)</div>
          {summary.byErrorCode.length === 0 ? (
            <div className="text-slate-400">لا توجد أخطاء مسجلة.</div>
          ) : (
            summary.byErrorCode.slice(0, 6).map((e) => (
              <button
                key={e.errorCode}
                type="button"
                onClick={() => void loadAnalytics({ errorCode: e.errorCode })}
                className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-rose-50 text-right font-mono-tabular"
              >
                <span className="truncate">{e.errorCode}</span>
                <span className="text-rose-700 font-semibold">{e.count}</span>
              </button>
            ))
          )}
        </div>
      </div>

      {drillTitle && drillRows.length > 0 && (
        <div className="border border-sky-200 bg-sky-50/40 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sky-950">{drillTitle} ({drillRows.length})</span>
            <button type="button" onClick={() => { setDrillTitle(''); setDrillRows([]); }} className="text-[11px] text-sky-700 underline">
              إغلاق التفصيل
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-sky-100 text-[11px]">
            {drillRows.map((r) => (
              <div key={String(r.id)} className="py-1 flex items-center justify-between gap-2">
                <span className="font-mono-tabular">{String(r.target_handle || r.target_name || '-')}</span>
                <span className="text-slate-700">{String(r.status)} {r.error_code ? `(${String(r.error_code)})` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
