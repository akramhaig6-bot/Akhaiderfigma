import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit3, Layers, Plus, RefreshCw, Server, Sparkles, Trash2, X } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';

interface ProxyPoolRow {
  id: string;
  name: string;
  country: string;
  proxy_type: string;
  max_accounts_per_proxy: number;
  rotation_mode: string;
  rotation_interval_minutes?: number;
  campaign_label: string;
  notes?: string;
}

interface ProviderHealth {
  alertLevel: 'ok' | 'warning' | 'critical';
  daysRemaining: number | null;
  trafficPct: number | null;
  alertReason?: string;
}

interface ProxyProviderRow {
  id: string;
  name: string;
  plan_name: string;
  proxy_type: string;
  sharing_mode: string;
  max_users_per_port: number;
  monthly_cost_usd: number;
  expires_at: string | null;
  balance_note: string;
  traffic_used_gb: number;
  traffic_limit_gb: number;
  status?: string;
  linkedProxiesCount?: number;
  onlineProxiesCount?: number;
  health?: ProviderHealth;
}

interface ProxyCheckHistoryRow {
  id: number;
  proxy_id: string;
  status: string;
  latency_ms: number | null;
  telegram_ok: number;
  exit_ip: string | null;
  country: string | null;
  reason_code: string | null;
  checked_at: string;
}

interface SmartDistributePreview {
  assignments: Array<{
    accountId: string;
    displayName: string;
    phone?: string;
    proxyId: string;
    proxyHost: string;
    country?: string;
    geoMatched?: boolean;
  }>;
  skippedAccounts?: Array<{ accountId: string; displayName: string; reason: string }>;
  geoMismatchCount?: number;
  orphanedAccountsCount?: number;
  eligibleProxiesCount?: number;
  maxAccountsPerProxy?: number;
  coverage: { coveragePct: number; uncoveredAccounts: number };
  dryRun: boolean;
}

const REASON_LABELS: Record<string, string> = {
  socks5_telegram_ok: 'وصول تيليغرام سليم',
  telegram_dc_unreachable: 'تعذر الوصول إلى DC',
  socks5_auth_fail: 'فشل مصادقة SOCKS5',
  http_connect_ok: 'HTTP CONNECT سليم',
  http_connect_fail: 'فشل HTTP CONNECT',
  mtproto_tcp_ok: 'MTProto متاح',
  mtproto_tcp_fail: 'فشل MTProto',
  live_connection_drop: 'انقطاع أثناء التشغيل',
  ssrf_blocked: 'عنوان مرفوض أمنياً',
};

export const ProxyHubExtensionsPanel: React.FC<{ onRefreshState: () => Promise<void> }> = ({ onRefreshState }) => {
  const [pools, setPools] = useState<ProxyPoolRow[]>([]);
  const [providers, setProviders] = useState<ProxyProviderRow[]>([]);
  const [history, setHistory] = useState<ProxyCheckHistoryRow[]>([]);

  // Pool form (supports edit via editingPoolId)
  const [editingPoolId, setEditingPoolId] = useState<string | null>(null);
  const [poolName, setPoolName] = useState('');
  const [poolCountry, setPoolCountry] = useState('');
  const [poolType, setPoolType] = useState('residential');
  const [poolMaxAcc, setPoolMaxAcc] = useState(3);
  const [poolRotation, setPoolRotation] = useState('sticky');
  const [poolNotes, setPoolNotes] = useState('');

  // Provider form (supports edit via editingProviderId)
  const [editingProvId, setEditingProvId] = useState<string | null>(null);
  const [provName, setProvName] = useState('');
  const [provPlan, setProvPlan] = useState('');
  const [provType, setProvType] = useState('residential');
  const [provSharing, setProvSharing] = useState('dedicated');
  const [provMaxUsers, setProvMaxUsers] = useState(1);
  const [provCost, setProvCost] = useState('');
  const [provExpiry, setProvExpiry] = useState('');
  const [provBalance, setProvBalance] = useState('');
  const [provTrafficUsed, setProvTrafficUsed] = useState('');
  const [provTrafficLimit, setProvTrafficLimit] = useState('');

  // Smart Distribution controls
  const [maxPerProxy, setMaxPerProxy] = useState(3);
  const [distPoolId, setDistPoolId] = useState('');
  const [distIncludeDead, setDistIncludeDead] = useState(true);
  const [distGeoMatch, setDistGeoMatch] = useState(true);
  const [distResult, setDistResult] = useState<SmartDistributePreview | null>(null);
  const [showAllPreview, setShowAllPreview] = useState(false);
  const [confirmDistOpen, setConfirmDistOpen] = useState(false);

  // History filters
  const [histStatusFilter, setHistStatusFilter] = useState('');
  const [histProxyFilter, setHistProxyFilter] = useState('');

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (histStatusFilter) qs.set('status', histStatusFilter);
      if (histProxyFilter.trim()) qs.set('proxyId', histProxyFilter.trim());
      const [pRes, prRes, hRes] = await Promise.all([
        apiFetch('/api/ops/proxies/pools'),
        apiFetch('/api/ops/proxies/providers'),
        apiFetch(`/api/ops/proxies/history${qs.toString() ? `?${qs.toString()}` : ''}`),
      ]);
      const errs: string[] = [];
      if (pRes.ok) {
        const d = await pRes.json();
        setPools(d.pools ?? []);
      } else {
        errs.push('تعذر تحميل مجمعات البروكسيات');
      }
      if (prRes.ok) {
        const d = await prRes.json();
        setProviders(d.providers ?? []);
      } else {
        errs.push('تعذر تحميل مزودي البروكسيات');
      }
      if (hRes.ok) {
        const d = await hRes.json();
        setHistory(d.history ?? []);
      } else {
        errs.push('تعذر تحميل سجل الفحص');
      }
      if (errs.length > 0) setError(errs.join('، '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات مجمعات البروكسيات.');
    }
  }, [histStatusFilter, histProxyFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetPoolForm = () => {
    setEditingPoolId(null);
    setPoolName('');
    setPoolCountry('');
    setPoolType('residential');
    setPoolMaxAcc(3);
    setPoolRotation('sticky');
    setPoolNotes('');
  };

  const startEditPool = (p: ProxyPoolRow) => {
    setEditingPoolId(p.id);
    setPoolName(p.name);
    setPoolCountry(p.country || '');
    setPoolType(p.proxy_type || 'residential');
    setPoolMaxAcc(p.max_accounts_per_proxy || 3);
    setPoolRotation(p.rotation_mode || 'sticky');
    setPoolNotes(p.notes || '');
  };

  const handleSavePool = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!poolName.trim()) {
      setError('أدخل اسم مجمع البروكسيات أولاً.');
      return;
    }
    try {
      const res = await apiFetch('/api/ops/proxies/pools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingPoolId || undefined,
          name: poolName.trim(),
          country: poolCountry.trim(),
          proxyType: poolType,
          maxAccountsPerProxy: poolMaxAcc,
          rotationMode: poolRotation,
          notes: poolNotes.trim(),
        }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'تعذر حفظ المجمع.');
      setPools(d.pools ?? []);
      setNotice(editingPoolId ? 'تم تحديث مجمع البروكسيات بنجاح.' : 'تم إنشاء مجمع البروكسيات بنجاح.');
      resetPoolForm();
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المجمع.');
    }
  };

  const handleDeletePool = async (p: ProxyPoolRow) => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/ops/proxies/pools/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'تعذر حذف المجمع.');
      setPools(d.pools ?? []);
      if (editingPoolId === p.id) resetPoolForm();
      setNotice(`تم حذف المجمع «${p.name}» وفك ربط البروكسيات المرتبطة به.`);
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف المجمع.');
    }
  };

  const resetProviderForm = () => {
    setEditingProvId(null);
    setProvName('');
    setProvPlan('');
    setProvType('residential');
    setProvSharing('dedicated');
    setProvMaxUsers(1);
    setProvCost('');
    setProvExpiry('');
    setProvBalance('');
    setProvTrafficUsed('');
    setProvTrafficLimit('');
  };

  const startEditProvider = (pr: ProxyProviderRow) => {
    setEditingProvId(pr.id);
    setProvName(pr.name);
    setProvPlan(pr.plan_name || '');
    setProvType(pr.proxy_type || 'residential');
    setProvSharing(pr.sharing_mode || 'dedicated');
    setProvMaxUsers(pr.max_users_per_port || 1);
    setProvCost(pr.monthly_cost_usd ? String(pr.monthly_cost_usd) : '');
    setProvExpiry(pr.expires_at ? pr.expires_at.slice(0, 10) : '');
    setProvBalance(pr.balance_note || '');
    setProvTrafficUsed(pr.traffic_used_gb ? String(pr.traffic_used_gb) : '');
    setProvTrafficLimit(pr.traffic_limit_gb ? String(pr.traffic_limit_gb) : '');
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!provName.trim()) {
      setError('أدخل اسم مزود البروكسي.');
      return;
    }
    try {
      const res = await apiFetch('/api/ops/proxies/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingProvId || undefined,
          name: provName.trim(),
          planName: provPlan.trim(),
          proxyType: provType,
          sharingMode: provSharing,
          maxUsersPerPort: Number(provMaxUsers) || 1,
          monthlyCostUsd: Number(provCost) || 0,
          expiresAt: provExpiry || null,
          balanceNote: provBalance.trim(),
          trafficUsedGb: Number(provTrafficUsed) || 0,
          trafficLimitGb: Number(provTrafficLimit) || 0,
        }),
      });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'تعذر حفظ المزود.');
      setNotice(editingProvId ? 'تم تحديث بيانات المزود بنجاح.' : 'تم حفظ سجل مزود البروكسي.');
      resetProviderForm();
      await load();
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المزود.');
    }
  };

  const handleDeleteProvider = async (pr: ProxyProviderRow) => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/ops/proxies/providers/${encodeURIComponent(pr.id)}`, { method: 'DELETE' });
      const d = await res.json();
      if (!res.ok) return setError(d.error || 'تعذر حذف المزود.');
      if (editingProvId === pr.id) resetProviderForm();
      setNotice(`تم حذف المزود «${pr.name}».`);
      await load();
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف المزود.');
    }
  };

  const handleSmartDistribute = async (dryRun: boolean) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/ops/proxies/smart-distribute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maxAccountsPerProxy: maxPerProxy,
          requireOnline: true,
          poolId: distPoolId || null,
          includeDeadOrOrphaned: distIncludeDead,
          geoMatch: distGeoMatch,
          dryRun,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || 'تعذر تنفيذ التوزيع الذكي.');
        return;
      }
      setDistResult(d);
      setShowAllPreview(false);
      if (dryRun) {
        setConfirmDistOpen(false);
      } else {
        setConfirmDistOpen(false);
        await onRefreshState();
        setNotice(`تم ربط ${d.assignments.length} حساباً بالبروكسيات المؤهلة (نسبة التغطية: ${d.coverage.coveragePct}%).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تنفيذ التوزيع الذكي.');
    } finally {
      setBusy(false);
    }
  };

  const previewRows = distResult
    ? showAllPreview
      ? distResult.assignments
      : distResult.assignments.slice(0, 12)
    : [];

  return (
    <div className="space-y-5 mt-6">
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Smart Distribution */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">التوزيع الذكي وتغطية الحسابات</h3>
              <p className="text-[11px] text-slate-500">يستثني تلقائياً بروكسيات HTTP والمعطّلة والمحجورة والمنتهية ويوازن الحمل مع التطابق الجغرافي.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="المجمع المستهدف للتوزيع"
              value={distPoolId}
              onChange={(e) => setDistPoolId(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">كل المجمعات</option>
              {pools.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <label className="text-slate-600 flex items-center gap-1.5">
              سقف الحسابات/بروكسي
              <input
                type="number"
                min={1}
                max={50}
                value={maxPerProxy}
                onChange={(e) => setMaxPerProxy(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="w-16 h-9 px-2 border border-slate-300 rounded-lg"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-700">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={distIncludeDead} onChange={(e) => setDistIncludeDead(e.target.checked)} />
              <span>إعادة ربط الحسابات المرتبطة ببروكسي ساقط/محذوف</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={distGeoMatch} onChange={(e) => setDistGeoMatch(e.target.checked)} />
              <span>تفضيل التطابق الجغرافي مع دولة الرقم</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSmartDistribute(true)}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
            >
              معاينة (Dry-Run)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDistOpen(true)}
              className="min-h-[36px] px-3 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700"
            >
              تطبيق التوزيع الذكي
            </button>
          </div>
        </div>

        {distResult && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-2.5">
            <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-3">
              <span>
                {distResult.dryRun ? 'معاينة التوزيع:' : 'نتيجة التوزيع:'} {distResult.assignments.length} عملية ربط · التغطية المتوقعة: {distResult.coverage.coveragePct}% · بدون بروكسي: {distResult.coverage.uncoveredAccounts}
              </span>
              {Boolean(distResult.geoMismatchCount) && (
                <span className="text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                  عدم تطابق جغرافي: {distResult.geoMismatchCount}
                </span>
              )}
              {Boolean(distResult.orphanedAccountsCount) && (
                <span className="text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                  حسابات ببروكسي محذوف: {distResult.orphanedAccountsCount}
                </span>
              )}
            </div>

            {previewRows.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-1.5 px-2.5">الحساب</th>
                      <th className="py-1.5 px-2.5">البروكسي المقترح</th>
                      <th className="py-1.5 px-2.5">الدولة</th>
                      <th className="py-1.5 px-2.5">التطابق الجغرافي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.map((a) => (
                      <tr key={a.accountId}>
                        <td className="py-1.5 px-2.5 font-medium text-slate-900">{a.displayName}</td>
                        <td className="py-1.5 px-2.5 font-mono-tabular text-slate-700">{a.proxyHost}</td>
                        <td className="py-1.5 px-2.5 text-slate-600">{a.country || '—'}</td>
                        <td className="py-1.5 px-2.5">
                          {a.geoMatched ? (
                            <span className="text-emerald-700 font-medium">متطابق</span>
                          ) : (
                            <span className="text-amber-700">غير متطابق</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {distResult.assignments.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAllPreview((v) => !v)}
                className="text-sky-700 hover:underline font-medium"
              >
                {showAllPreview ? 'عرض أول 12 فقط' : `عرض الكل (${distResult.assignments.length})`}
              </button>
            )}

            {distResult.skippedAccounts && distResult.skippedAccounts.length > 0 && (
              <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                <div className="font-semibold">حسابات لم يتم تعيين بروكسي لها ({distResult.skippedAccounts.length}):</div>
                {distResult.skippedAccounts.slice(0, 6).map((s) => (
                  <div key={s.accountId}>• {s.displayName}: {s.reason}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Proxy Pools */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">مجمعات البروكسيات وقواعد التدوير</h3>
            </div>
            <button type="button" onClick={() => void load()} aria-label="تحديث مجمعات البروكسيات" className="text-slate-500 hover:text-slate-900">
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
          <form onSubmit={handleSavePool} className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <input
              type="text"
              placeholder="اسم المجمع"
              value={poolName}
              onChange={(e) => setPoolName(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="text"
              placeholder="الدولة (مثال: SA)"
              value={poolCountry}
              onChange={(e) => setPoolCountry(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <select value={poolType} onChange={(e) => setPoolType(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg text-xs bg-white">
              <option value="residential">سكني</option>
              <option value="mobile">محمول</option>
              <option value="isp">ISP</option>
              <option value="datacenter">مركز بيانات</option>
            </select>
            <select value={poolRotation} onChange={(e) => setPoolRotation(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg text-xs bg-white">
              <option value="sticky">ثابت</option>
              <option value="round_robin">دوري</option>
              <option value="random">عشوائي</option>
              <option value="rotating_res">سكني متغير</option>
            </select>
            <input
              type="number"
              min={1}
              max={50}
              value={poolMaxAcc}
              onChange={(e) => setPoolMaxAcc(Number(e.target.value) || 1)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
              aria-label="الحد الأقصى للحسابات"
            />
            <input
              type="text"
              placeholder="ملاحظة (اختياري)"
              value={poolNotes}
              onChange={(e) => setPoolNotes(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <div className="col-span-2 sm:col-span-3 flex items-center gap-2">
              <button type="submit" className="flex-1 h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" />
                {editingPoolId ? 'حفظ تعديل المجمع' : 'إضافة مجمع'}
              </button>
              {editingPoolId && (
                <button type="button" onClick={resetPoolForm} className="h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-600">
                  إلغاء
                </button>
              )}
            </div>
          </form>
          <div className="divide-y divide-slate-100 text-xs">
            {pools.length === 0 ? (
              <p className="text-slate-500 py-3">لا توجد مجمعات بروكسيات مضافة بعد.</p>
            ) : (
              pools.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <div className="text-slate-500">
                      {p.proxy_type} · {p.rotation_mode} · حد {p.max_accounts_per_proxy} حسابات {p.country ? `· ${p.country}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => startEditPool(p)} aria-label={`تعديل ${p.name}`} className="p-1.5 text-slate-400 hover:text-sky-700">
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => handleDeletePool(p)} aria-label={`حذف ${p.name}`} className="p-1.5 text-slate-400 hover:text-rose-600">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Proxy Providers */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">سجل مزودي البروكسيات وتنبيهات الانتهاء</h3>
          </div>
          <form onSubmit={handleSaveProvider} className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="اسم المزود"
              value={provName}
              onChange={(e) => setProvName(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="text"
              placeholder="الباقة / الخطة"
              value={provPlan}
              onChange={(e) => setProvPlan(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <select value={provType} onChange={(e) => setProvType(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg text-xs bg-white">
              <option value="residential">سكني</option>
              <option value="mobile">محمول</option>
              <option value="isp">ISP</option>
              <option value="datacenter">مركز بيانات</option>
            </select>
            <select value={provSharing} onChange={(e) => setProvSharing(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg text-xs bg-white">
              <option value="dedicated">مخصص (Dedicated)</option>
              <option value="shared">مشترك (Shared)</option>
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="التكلفة الشهرية ($)"
              value={provCost}
              onChange={(e) => setProvCost(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="date"
              value={provExpiry}
              onChange={(e) => setProvExpiry(e.target.value)}
              aria-label="تاريخ الانتهاء"
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="number"
              min={0}
              step="0.1"
              placeholder="الاستهلاك (GB)"
              value={provTrafficUsed}
              onChange={(e) => setProvTrafficUsed(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="number"
              min={0}
              step="0.1"
              placeholder="الحد الأقصى (GB)"
              value={provTrafficLimit}
              onChange={(e) => setProvTrafficLimit(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="number"
              min={1}
              placeholder="حد المستخدمين/منفذ"
              value={provMaxUsers}
              onChange={(e) => setProvMaxUsers(Number(e.target.value) || 1)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <input
              type="text"
              placeholder="ملاحظة الرصيد / التجديد"
              value={provBalance}
              onChange={(e) => setProvBalance(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
            />
            <div className="col-span-2 flex items-center gap-2">
              <button type="submit" className="flex-1 h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" />
                {editingProvId ? 'حفظ تعديل المزود' : 'حفظ مزود البروكسي'}
              </button>
              {editingProvId && (
                <button type="button" onClick={resetProviderForm} className="h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-600">
                  إلغاء
                </button>
              )}
            </div>
          </form>
          <div className="divide-y divide-slate-100 text-xs">
            {providers.length === 0 ? (
              <p className="text-slate-500 py-3">لا يوجد مزودو بروكسي مسجلون بعد.</p>
            ) : (
              providers.map((pr) => {
                const trafficPct =
                  pr.health?.trafficPct ??
                  (pr.traffic_limit_gb > 0 ? Math.min(100, Math.round((pr.traffic_used_gb / pr.traffic_limit_gb) * 100)) : null);
                const level = pr.health?.alertLevel ?? 'ok';
                return (
                  <div key={pr.id} className="py-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{pr.name}{pr.plan_name ? ` — ${pr.plan_name}` : ''}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                              level === 'critical'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : level === 'warning'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {level === 'critical' ? 'حرج' : level === 'warning' ? 'تحذير' : 'سليم'}
                          </span>
                        </div>
                        <div className="text-slate-500 font-mono-tabular mt-0.5">
                          ${pr.monthly_cost_usd}/شهر · {pr.sharing_mode === 'shared' ? 'مشترك' : 'مخصص'}
                          {pr.expires_at ? ` · ينتهي: ${pr.expires_at.slice(0, 10)}` : ''}
                          {pr.health?.daysRemaining !== null && pr.health?.daysRemaining !== undefined ? ` (${pr.health.daysRemaining} يوم)` : ''}
                          {pr.linkedProxiesCount ? ` · ${pr.onlineProxiesCount ?? 0}/${pr.linkedProxiesCount} بروكسي` : ''}
                        </div>
                        {pr.health?.alertReason && (
                          <div className={`text-[11px] mt-0.5 ${level === 'critical' ? 'text-rose-700' : 'text-amber-700'}`}>
                            {pr.health.alertReason}
                          </div>
                        )}
                        {pr.balance_note && <div className="text-slate-600 mt-0.5">{pr.balance_note}</div>}
                      </div>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => startEditProvider(pr)} aria-label={`تعديل ${pr.name}`} className="p-1.5 text-slate-400 hover:text-sky-700">
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => handleDeleteProvider(pr)} aria-label={`حذف ${pr.name}`} className="p-1.5 text-slate-400 hover:text-rose-600">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    {trafficPct !== null && (
                      <div className="space-y-0.5">
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span>استهلاك البيانات</span>
                          <span dir="ltr" className="font-mono-tabular">{pr.traffic_used_gb} / {pr.traffic_limit_gb} GB ({trafficPct}%)</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${trafficPct >= 95 ? 'bg-rose-600' : trafficPct >= 80 ? 'bg-amber-500' : 'bg-sky-600'}`}
                            style={{ width: `${Math.min(100, trafficPct)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Proxy Check History */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">سجل تاريخ فحص البروكسيات ({history.length})</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              placeholder="تصفية بمعرف البروكسي..."
              value={histProxyFilter}
              onChange={(e) => setHistProxyFilter(e.target.value)}
              className="h-8 px-2.5 border border-slate-300 rounded-lg font-mono-tabular"
            />
            <select
              aria-label="تصفية حالة السجل"
              value={histStatusFilter}
              onChange={(e) => setHistStatusFilter(e.target.value)}
              className="h-8 px-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">كل الحالات</option>
              <option value="online">متصل</option>
              <option value="dead">ساقط</option>
            </select>
            <button type="button" onClick={() => void load()} className="text-sky-700 hover:underline font-semibold">
              تحديث
            </button>
          </div>
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">لا توجد سجلات فحص تاريخية مطابقة — ستظهر تلقائياً بعد فحص البروكسيات.</p>
        ) : (
          <div className="overflow-x-auto border border-slate-100 rounded-lg">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">معرف البروكسي</th>
                  <th className="py-2 px-3">الحالة</th>
                  <th className="py-2 px-3">الاستجابة</th>
                  <th className="py-2 px-3">وصول تيليغرام</th>
                  <th className="py-2 px-3">IP الخروج / الدولة</th>
                  <th className="py-2 px-3">السبب</th>
                  <th className="py-2 px-3">التاريخ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono-tabular">
                {history.slice(0, 60).map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 px-3 text-slate-900">{h.proxy_id}</td>
                    <td className="py-2 px-3">
                      <span className={h.status === 'online' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                        {h.status === 'online' ? 'متصل' : 'ساقط'}
                      </span>
                    </td>
                    <td className="py-2 px-3">{h.latency_ms ?? '—'}ms</td>
                    <td className="py-2 px-3">{h.telegram_ok ? 'نعم' : 'لا'}</td>
                    <td className="py-2 px-3">{h.exit_ip ?? '—'} {h.country ? `(${h.country})` : ''}</td>
                    <td className="py-2 px-3 font-sans text-slate-600">
                      {h.reason_code ? REASON_LABELS[h.reason_code] || h.reason_code : '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                      {new Date(h.checked_at).toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Confirm Smart Distribution Modal */}
      {confirmDistOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40" role="dialog" aria-modal="true">
          <div className="bg-white rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between">
              <h3 className="text-sm font-bold text-slate-900">تأكيد تطبيق التوزيع الذكي</h3>
              <button type="button" onClick={() => setConfirmDistOpen(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600">
              سيتم ربط الحسابات غير المغطاة {distIncludeDead ? '(والمرتبطة ببروكسي ساقط/محذوف)' : ''} بأفضل البروكسيات المؤهلة بحد أقصى{' '}
              <strong className="font-mono-tabular">{maxPerProxy}</strong> حسابات لكل بروكسي.
              {distGeoMatch ? ' مع تفضيل التطابق الجغرافي لدولة كل حساب.' : ''}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setConfirmDistOpen(false)} className="min-h-[38px] px-4 rounded-lg border border-slate-300 text-slate-700 font-medium">
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSmartDistribute(false)}
                className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'جاري التوزيع...' : 'نعم، طبّق الآن'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
