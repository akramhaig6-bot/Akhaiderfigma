import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  Search,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import {
  ACCOUNTS_ERROR_DICTIONARY,
  ACCOUNT_ROLES_META,
  DEFAULT_ACCOUNTS_MODULE_SETTINGS,
  computeAccountsAnalyticsSummary,
} from '../../../engine/accountVaultLogic';
import { sanitizeCsvCell } from '../../../engine/omniLogic';
import { apiFetch } from '../../../lib/apiClient';
import type {
  AccountPermissionMatrixRow,
  AccountSectionSensitiveKey,
  AccountsModuleSettings,
  ApiKeyEntry,
  DeviceFingerprintRecord,
  ProxyNode,
  SystemEventLog,
  TelegramAccount,
} from '../../../types/omni';

interface AccountLogsSettingsPanelProps {
  accounts: TelegramAccount[];
  proxies?: ProxyNode[];
  logs: SystemEventLog[];
  apiKeys: ApiKeyEntry[];
  fingerprints: DeviceFingerprintRecord[];
  accountsModuleSettings?: AccountsModuleSettings;
  onRefreshState: () => Promise<void>;
}

export const AccountLogsSettingsPanel: React.FC<AccountLogsSettingsPanelProps> = ({
  accounts,
  proxies = [],
  logs,
  apiKeys,
  fingerprints,
  accountsModuleSettings,
  onRefreshState,
}) => {
  const [subTab, setSubTab] = useState<'logs' | 'dictionary' | 'reports' | 'settings'>('logs');

  // Logs Filters
  const [severityFilter, setSeverityFilter] = useState('all');
  const [logQuery, setLogQuery] = useState('');

  // Error Dictionary Search
  const [dictQuery, setDictQuery] = useState('');
  const [dictSeverity, setDictSeverity] = useState('all');

  // Settings State
  const [settings, setSettings] = useState<AccountsModuleSettings>(
    accountsModuleSettings ?? DEFAULT_ACCOUNTS_MODULE_SETTINGS
  );

  // RBAC Accounts Permissions Matrix
  const [permRows, setPermRows] = useState<AccountPermissionMatrixRow[]>([]);
  const [permLoading, setPermLoading] = useState(false);
  const [permForbidden, setPermForbidden] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (accountsModuleSettings) {
      setSettings(accountsModuleSettings);
    }
  }, [accountsModuleSettings]);

  useEffect(() => {
    if (subTab !== 'settings') return;
    let cancelled = false;
    setPermLoading(true);
    setPermForbidden(false);
    apiFetch('/api/accounts-hub/permissions')
      .then((res) =>
        res
          .json()
          .catch(() => ({}))
          .then((d) => ({ ok: res.ok, status: res.status, d }))
      )
      .then(({ ok, status, d }) => {
        if (cancelled) return;
        if (status === 403) {
          setPermForbidden(true);
          setPermRows([]);
          return;
        }
        if (ok && Array.isArray(d.rows)) {
          setPermRows(d.rows);
        }
      })
      .catch(() => {
        /* non-blocking */
      })
      .finally(() => {
        if (!cancelled) setPermLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return logs.filter((l) => {
      if (severityFilter !== 'all' && l.severity !== severityFilter) return false;
      if (q) {
        const hay = `${l.accountPhone} ${l.scenario} ${l.actionTaken}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, severityFilter, logQuery]);

  const filteredDictionary = useMemo(() => {
    const q = dictQuery.trim().toLowerCase();
    return ACCOUNTS_ERROR_DICTIONARY.filter((d) => {
      if (dictSeverity !== 'all' && d.severity !== dictSeverity) return false;
      if (q) {
        const hay = `${d.code} ${d.titleAr} ${d.meaningAr} ${d.autoActionAr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dictQuery, dictSeverity]);

  const summaryReport = useMemo(() => {
    const total = accounts.length;
    const active = accounts.filter((a) => a.state === 'Active').length;
    const warming = accounts.filter((a) => a.state === 'Warming').length;
    const quarantined = accounts.filter((a) => a.state === 'Quarantined' || a.state === 'PeerFlood').length;
    const flood = accounts.filter((a) => a.state === 'FloodWait').length;
    const critical = accounts.filter(
      (a) => a.state === 'Banned' || a.state === 'Frozen' || a.state === 'Session Revoked'
    ).length;
    const totalInvites = accounts.reduce((s, a) => s + (a.totalInvitesCount ?? 0), 0);
    const totalDms = accounts.reduce((s, a) => s + (a.totalDmsCount ?? 0), 0);
    return { total, active, warming, quarantined, flood, critical, totalInvites, totalDms };
  }, [accounts]);

  const analyticsSummary = useMemo(
    () => computeAccountsAnalyticsSummary(accounts, proxies, logs),
    [accounts, proxies, logs]
  );

  const handleExportLogsCsv = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/logs/export');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تصدير السجل.');
      const blob = new Blob([data.content], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('تم تنزيل سجل عمليات الحسابات CSV.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تصدير السجل.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadSummaryReport = (format: 'csv' | 'json') => {
    if (format === 'json') {
      const blob = new Blob([JSON.stringify({ generatedAt: new Date().toISOString(), summary: summaryReport, accounts }, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `accounts-performance-report-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const lines = [
      'phone,displayName,state,role,healthScore,riskScore,dailyAddsUsed,dailyAddsCap,dailyDmsUsed,totalInvites,totalDms',
      ...accounts.map((a) =>
        [
          sanitizeCsvCell(a.phone),
          sanitizeCsvCell(a.displayName),
          sanitizeCsvCell(a.state),
          sanitizeCsvCell(a.role || 'worker'),
          a.healthScore ?? a.trustScore,
          a.riskScore ?? 100 - (a.healthScore ?? a.trustScore),
          a.dailyAddsUsed,
          a.dailyAddsCap,
          a.dailyDmsUsed,
          a.totalInvitesCount ?? 0,
          a.totalDmsCount ?? 0,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `accounts-performance-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      settings.riskWarnThreshold >= settings.riskRewarmThreshold ||
      settings.riskRewarmThreshold >= settings.riskDisableThreshold
    ) {
      setErrorMsg('يجب أن تكون عتبات المخاطرة تصاعدية: تحذير < إعادة تسخين < تعطيل تلقائي.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات.');
      await onRefreshState();
      setNotice('تم حفظ إعدادات قسم الحسابات وقواعد FloodWait والمخاطرة بنجاح.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ الإعدادات.');
    } finally {
      setBusy(false);
    }
  };

  const togglePermissionCell = (roleId: string, key: AccountSectionSensitiveKey) => {
    setPermRows((prev) =>
      prev.map((row) =>
        row.roleId === roleId && row.roleSlug !== 'owner'
          ? {
              ...row,
              permissions: {
                ...row.permissions,
                [key]: !row.permissions[key],
              },
            }
          : row
      )
    );
  };

  const handleSavePermissionsMatrix = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: permRows.map((r) => ({ roleId: r.roleId, permissions: r.permissions })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ مصفوفة الصلاحيات.');
      await onRefreshState();
      setNotice('تم تحديث مصفوفة الصلاحيات الحساسة لقسم الحسابات وتسجيلها في سجل المراجعة.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ الصلاحيات.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit">
        {[
          { id: 'logs' as const, label: 'سجل نشاط الحسابات', icon: Activity },
          { id: 'dictionary' as const, label: 'قاموس رموز الأخطاء', icon: BookOpen },
          { id: 'reports' as const, label: 'منشئ التقارير', icon: FileText },
          { id: 'settings' as const, label: 'إعدادات قسم الحسابات', icon: Settings },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 1. Activity Logs */}
      {subTab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">سجل الأحداث الشامل للحسابات</h2>
            <button
              type="button"
              disabled={busy}
              onClick={handleExportLogsCsv}
              className="min-h-[36px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير السجل CSV</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="بحث في سجل الحسابات"
                placeholder="بحث برقم الحساب أو الإجراء أو الخطأ..."
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                className="w-full min-h-[38px] pr-9 pl-3 rounded-lg border border-slate-200"
              />
            </div>
            <select
              aria-label="تصفية حسب الخطورة"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">كل المستويات</option>
              <option value="info">معلومات (Info)</option>
              <option value="success">نجاح (Success)</option>
              <option value="warning">تحذير (Warning)</option>
              <option value="critical">حرج (Critical)</option>
            </select>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
            {filteredLogs.length === 0 ? (
              <div className="p-6 text-center text-slate-500">لا توجد أحداث مطابقة للفلتر.</div>
            ) : (
              filteredLogs.map((l) => (
                <div key={l.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900">{l.actionTaken}</div>
                    <div className="text-slate-500 font-mono-tabular" dir="ltr">
                      {l.scenario} · {l.accountPhone}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`font-semibold ${
                        l.severity === 'critical'
                          ? 'text-rose-700'
                          : l.severity === 'warning'
                          ? 'text-amber-700'
                          : l.severity === 'success'
                          ? 'text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {l.severity === 'critical'
                        ? 'حرج'
                        : l.severity === 'warning'
                        ? 'تحذير'
                        : l.severity === 'success'
                        ? 'نجاح'
                        : 'معلومة'}
                    </span>
                    <span className="font-mono-tabular text-slate-400" dir="ltr">
                      {l.timestamp.slice(0, 19).replace('T', ' ')}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 2. Error Dictionary */}
      {subTab === 'dictionary' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
          <div>
            <h2 className="text-base font-bold text-slate-900">قاموس رموز أخطاء تيليغرام والتصرف التلقائي</h2>
            <p className="text-slate-600 mt-0.5">
              مرجع تشغيلي واضح لكل رمز خطأ وكيفية تعامل النظام معه وتوصية المشغل المثلى
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="بحث في قاموس الأخطاء"
                placeholder="ابحث عن FLOOD_WAIT أو PEER_FLOOD أو المعنى..."
                value={dictQuery}
                onChange={(e) => setDictQuery(e.target.value)}
                className="w-full min-h-[38px] pr-9 pl-3 rounded-lg border border-slate-200"
              />
            </div>
            <select
              aria-label="تصفية خطورة الخطأ"
              value={dictSeverity}
              onChange={(e) => setDictSeverity(e.target.value)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white"
            >
              <option value="all">جميع المستويات</option>
              <option value="info">معلوماتي</option>
              <option value="warning">تحذيري</option>
              <option value="critical">حرج</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredDictionary.map((entry) => (
              <div key={entry.code} className="p-4 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-slate-900">{entry.titleAr}</span>
                  <code className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono-tabular" dir="ltr">
                    {entry.code}
                  </code>
                </div>
                <p className="text-slate-700">
                  <strong>المعنى:</strong> {entry.meaningAr}
                </p>
                <p className="text-sky-900 bg-sky-50/70 p-2 rounded-lg">
                  <strong>إجراء النظام التلقائي:</strong> {entry.autoActionAr}
                </p>
                <p className="text-slate-600">
                  <strong>توصية المشغل:</strong> {entry.operatorRecommendationAr}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Summary Reports Generator */}
      {subTab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">منشئ تقارير الأداء والالتزام</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleDownloadSummaryReport('csv')}
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تنزيل تقرير CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadSummaryReport('json')}
                className="min-h-[38px] px-4 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تنزيل تقرير JSON</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'إجمالي الحسابات', val: summaryReport.total },
              { label: 'نشط وجاهز', val: summaryReport.active },
              { label: 'قيد التسخين', val: summaryReport.warming },
              { label: 'حجر / PeerFlood', val: summaryReport.quarantined },
              { label: 'تهدئة FloodWait', val: summaryReport.flood },
              { label: 'مجمد / محظور / مسحوب', val: summaryReport.critical },
              { label: 'إجمالي الدعوات المنفذة', val: summaryReport.totalInvites },
              { label: 'إجمالي رسائل DM', val: summaryReport.totalDms },
            ].map((item) => (
              <div key={item.label} className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">{item.label}</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-1">{item.val}</div>
              </div>
            ))}
          </div>

          {/* Analytics Retention, Health & Proxy Distribution */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <div className="text-emerald-800">نسبة البقاء الأسبوعي (Retention)</div>
              <div className="text-lg font-bold font-mono-tabular text-emerald-900 mt-1">
                {analyticsSummary.weeklyRetentionPct}%
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
              <div className="text-rose-800">معدل الفقدان (Loss Rate)</div>
              <div className="text-lg font-bold font-mono-tabular text-rose-900 mt-1">
                {analyticsSummary.lossRatePct}%
              </div>
            </div>
            <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200">
              <div className="text-sky-800">متوسط مؤشر الصحة (Health)</div>
              <div className="text-lg font-bold font-mono-tabular text-sky-900 mt-1">
                {analyticsSummary.avgHealthScore}/100
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
              <div className="text-amber-800">متوسط مؤشر المخاطرة (Risk)</div>
              <div className="text-lg font-bold font-mono-tabular text-amber-900 mt-1">
                {analyticsSummary.avgRiskScore}/100
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            {/* State Distribution */}
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
              <div className="font-bold text-slate-900">توزيع الحسابات حسب الحالة</div>
              {analyticsSummary.byState.length === 0 ? (
                <div className="text-slate-500">لا توجد حسابات.</div>
              ) : (
                analyticsSummary.byState.map((s) => (
                  <div key={s.state} className="space-y-1">
                    <div className="flex justify-between font-mono-tabular">
                      <span className="font-sans text-slate-700">{s.state}</span>
                      <span className="text-slate-900 font-semibold">
                        {s.count} ({s.pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sky-600" style={{ width: `${s.pct}%` }} />
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Role Distribution */}
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
              <div className="font-bold text-slate-900">توزيع الحسابات حسب الدور</div>
              {analyticsSummary.byRole.length === 0 ? (
                <div className="text-slate-500">لا توجد حسابات.</div>
              ) : (
                analyticsSummary.byRole.map((r) => (
                  <div key={r.role} className="space-y-1">
                    <div className="flex justify-between font-mono-tabular">
                      <span className="font-sans text-slate-700">
                        {ACCOUNT_ROLES_META[r.role as keyof typeof ACCOUNT_ROLES_META]?.labelAr ?? r.role}
                      </span>
                      <span className="text-slate-900 font-semibold">
                        {r.count} ({r.pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-slate-700" style={{ width: `${r.pct}%` }} />
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Proxy Health Distribution */}
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
              <div className="font-bold text-slate-900">تغطية وحالة البروكسي</div>
              <div className="space-y-1.5">
                {[
                  { label: 'متصل وسليم (Online)', count: analyticsSummary.byProxyStatus.online, cls: 'text-emerald-700' },
                  { label: 'وضع منزلي (Residential)', count: analyticsSummary.byProxyStatus.residential, cls: 'text-sky-700' },
                  { label: 'بروكسي معطوب (Dead)', count: analyticsSummary.byProxyStatus.dead, cls: 'text-rose-700' },
                  { label: 'بدون بروكسي مخصص', count: analyticsSummary.byProxyStatus.unassigned, cls: 'text-amber-700' },
                ].map((px) => (
                  <div key={px.label} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-b-0">
                    <span className="text-slate-700">{px.label}</span>
                    <span className={`font-bold font-mono-tabular ${px.cls}`}>{px.count}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Accounts Section Settings & RBAC Matrix */}
      {subTab === 'settings' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5 text-xs"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">إعدادات قسم الحسابات وقواعد الحماية</h2>
              <p className="text-slate-600 mt-0.5">
                تحكم بقواعد FloodWait وعتبات المخاطرة والحدود الافتراضية والتدقيق الدوري وقنوات التنبيه
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label htmlFor="set-api" className="block font-semibold text-slate-700 mb-1">
                  مفتاح API الافتراضي للربط
                </label>
                <select
                  id="set-api"
                  value={settings.defaultApiKeyId ?? ''}
                  onChange={(e) => setSettings({ ...settings, defaultApiKeyId: e.target.value || null })}
                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">الأول المتاح تلقائياً</option>
                  {apiKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.appTitle} ({k.apiId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="set-fp" className="block font-semibold text-slate-700 mb-1">
                  بصمة الجهاز الافتراضية
                </label>
                <select
                  id="set-fp"
                  value={settings.defaultFingerprintId ? String(settings.defaultFingerprintId) : ''}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultFingerprintId: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">توليد بصمة عشوائية آمنة</option>
                  {fingerprints.map((f) => (
                    <option key={f.id} value={String(f.id)}>
                      {f.name} ({f.platform})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="set-ret" className="block font-semibold text-slate-700 mb-1">
                  مدة الاحتفاظ بالسجلات (أيام)
                </label>
                <input
                  id="set-ret"
                  type="number"
                  min={7}
                  max={3650}
                  value={settings.retentionDays}
                  onChange={(e) => setSettings({ ...settings, retentionDays: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-inv" className="block font-semibold text-slate-700 mb-1">
                  سقف الإضافات الافتراضي / يوم
                </label>
                <input
                  id="set-inv"
                  type="number"
                  min={5}
                  max={100}
                  value={settings.defaultDailyInvitesCap}
                  onChange={(e) => setSettings({ ...settings, defaultDailyInvitesCap: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-dms" className="block font-semibold text-slate-700 mb-1">
                  سقف رسائل DM الافتراضي / يوم
                </label>
                <input
                  id="set-dms"
                  type="number"
                  min={5}
                  max={200}
                  value={settings.defaultDailyDmsCap}
                  onChange={(e) => setSettings({ ...settings, defaultDailyDmsCap: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-joins" className="block font-semibold text-slate-700 mb-1">
                  سقف الانضمامات الافتراضي / يوم
                </label>
                <input
                  id="set-joins"
                  type="number"
                  min={1}
                  max={100}
                  value={settings.defaultDailyJoinsCap}
                  onChange={(e) => setSettings({ ...settings, defaultDailyJoinsCap: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-fw-h" className="block font-semibold text-slate-700 mb-1">
                  إخراج مؤقت إذا تجاوز FloodWait (ساعات)
                </label>
                <input
                  id="set-fw-h"
                  type="number"
                  min={1}
                  max={48}
                  value={settings.floodWaitExitThresholdHours}
                  onChange={(e) => setSettings({ ...settings, floodWaitExitThresholdHours: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-fw-c" className="block font-semibold text-slate-700 mb-1">
                  إيقاف الحساب عند تكرار FloodWait خلال 24س
                </label>
                <input
                  id="set-fw-c"
                  type="number"
                  min={2}
                  max={20}
                  value={settings.floodWaitPauseCount24h}
                  onChange={(e) => setSettings({ ...settings, floodWaitPauseCount24h: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-audit-h" className="block font-semibold text-slate-700 mb-1">
                  فحص الجلسات المجهولة كل (ساعة)
                </label>
                <input
                  id="set-audit-h"
                  type="number"
                  min={1}
                  max={72}
                  value={settings.autoAuditUnknownSessionsHours}
                  onChange={(e) => setSettings({ ...settings, autoAuditUnknownSessionsHours: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-rw" className="block font-semibold text-slate-700 mb-1">
                  عتبة تحذير المخاطرة (0-100)
                </label>
                <input
                  id="set-rw"
                  type="number"
                  min={10}
                  max={95}
                  value={settings.riskWarnThreshold}
                  onChange={(e) => setSettings({ ...settings, riskWarnThreshold: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-rr" className="block font-semibold text-slate-700 mb-1">
                  عتبة إعادة التسخين (0-100)
                </label>
                <input
                  id="set-rr"
                  type="number"
                  min={15}
                  max={95}
                  value={settings.riskRewarmThreshold}
                  onChange={(e) => setSettings({ ...settings, riskRewarmThreshold: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-rd" className="block font-semibold text-slate-700 mb-1">
                  عتبة التعطيل التلقائي (0-100)
                </label>
                <input
                  id="set-rd"
                  type="number"
                  min={30}
                  max={100}
                  value={settings.riskDisableThreshold}
                  onChange={(e) => setSettings({ ...settings, riskDisableThreshold: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>

              <div>
                <label htmlFor="set-chk-m" className="block font-semibold text-slate-700 mb-1">
                  فترة الفحص التلقائي (دقيقة)
                </label>
                <input
                  id="set-chk-m"
                  type="number"
                  min={5}
                  max={1440}
                  value={settings.autoCheckIntervalMinutes}
                  onChange={(e) => setSettings({ ...settings, autoCheckIntervalMinutes: Number(e.target.value) })}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoDisableOnBan}
                  onChange={(e) => setSettings({ ...settings, autoDisableOnBan: e.target.checked })}
                />
                <span>تعطيل الحساب تلقائياً عند الحظر الدائم</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoQuarantineOnPeerFlood}
                  onChange={(e) => setSettings({ ...settings, autoQuarantineOnPeerFlood: e.target.checked })}
                />
                <span>حجر تلقائي 72 ساعة لـ PeerFlood (لا يشمل FloodWait)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoReplaceDeadProxy}
                  onChange={(e) => setSettings({ ...settings, autoReplaceDeadProxy: e.target.checked })}
                />
                <span>استبدال البروكسي المعطوب تلقائياً</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.residentialProxyByDefault}
                  onChange={(e) => setSettings({ ...settings, residentialProxyByDefault: e.target.checked })}
                />
                <span>تفعيل وضع البروكسي المنزلي افتراضياً</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.notifyTelegram}
                  onChange={(e) => setSettings({ ...settings, notifyTelegram: e.target.checked })}
                />
                <span>تنبيهات عبر Telegram</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.notifyWebhook}
                  onChange={(e) => setSettings({ ...settings, notifyWebhook: e.target.checked })}
                />
                <span>تنبيهات عبر Webhooks والمنصة</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.notifyEmail}
                  onChange={(e) => setSettings({ ...settings, notifyEmail: e.target.checked })}
                />
                <span>تنبيهات عبر البريد الإلكتروني</span>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'جاري الحفظ...' : 'حفظ إعدادات قسم الحسابات'}
              </button>
            </div>
          </form>

          {/* Accounts Section RBAC Permissions Matrix */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-sky-700" />
                  <span>مصفوفة الصلاحيات الحساسة لقسم الحسابات (RBAC)</span>
                </h3>
                <p className="text-slate-600 mt-0.5">
                  تخصيص من يحق له كشف كلمات 2FA وتصدير الجلسات والتصدير الجماعي وحذف الحسابات لكل دور
                </p>
              </div>
              <button
                type="button"
                disabled={busy || permLoading || permRows.length === 0}
                onClick={handleSavePermissionsMatrix}
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
              >
                حفظ مصفوفة الصلاحيات
              </button>
            </div>

            {permLoading ? (
              <div className="p-4 text-slate-500">جاري تحميل مصفوفة الأدوار والصلاحيات...</div>
            ) : permForbidden ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                غير مصرح لك بعرض أو تعديل مصفوفة الصلاحيات الحساسة (متاح لمالك المنصة فقط).
              </div>
            ) : permRows.length === 0 ? (
              <div className="p-4 text-slate-500">لا توجد أدوار مسجلة في مساحة العمل الحالية.</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-right">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="p-3 font-semibold">الدور</th>
                      <th className="p-3 font-semibold text-center">رؤية 2FA</th>
                      <th className="p-3 font-semibold text-center">تصدير الجلسات</th>
                      <th className="p-3 font-semibold text-center">التصدير الجماعي</th>
                      <th className="p-3 font-semibold text-center">حذف الحسابات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {permRows.map((row) => {
                      const isOwner = row.roleSlug === 'owner';
                      return (
                        <tr key={row.roleId} className="hover:bg-slate-50/70">
                          <td className="p-3 font-semibold text-slate-900">
                            {row.roleNameAr}{' '}
                            <span className="font-mono-tabular text-slate-500 font-normal" dir="ltr">
                              ({row.roleSlug})
                            </span>
                          </td>
                          {(
                            [
                              { key: 'view_2fa_secrets' as const, label: 'رؤية 2FA' },
                              { key: 'export_sessions' as const, label: 'تصدير الجلسات' },
                              { key: 'bulk_export' as const, label: 'التصدير الجماعي' },
                              { key: 'delete_accounts' as const, label: 'حذف الحسابات' },
                            ] as const
                          ).map((col) => (
                            <td key={col.key} className="p-3 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${col.label} - ${row.roleNameAr}`}
                                checked={isOwner ? true : Boolean(row.permissions[col.key])}
                                disabled={isOwner}
                                onChange={() => togglePermissionCell(row.roleId, col.key)}
                                className="w-4 h-4 cursor-pointer disabled:opacity-60"
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
