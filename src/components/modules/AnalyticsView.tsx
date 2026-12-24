import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { ACCOUNT_STATE_META } from '../../data/navigation';
import { sanitizeCsvCell } from '../../engine/omniLogic';
import { apiFetch } from '../../lib/apiClient';
import { AnalyticsOperationsPanel } from './ops/AnalyticsOperationsPanel';
import type {
  AccountsAnalyticsSummary,
  AudienceLead,
  DailyStatEntry,
  InboxThread,
  LiveTask,
  TelegramAccount,
} from '../../types/omni';

interface AnalyticsViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  leads: AudienceLead[];
  threads: InboxThread[];
  tasks: LiveTask[];
  dailyStats: DailyStatEntry[];
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  leads,
  threads,
  tasks,
  dailyStats,
}) => {
  const [exportCols, setExportCols] = useState({
    userId: true,
    username: true,
    displayName: true,
    phone: false,
    bio: false,
    isPremium: false,
    lastSeen: false,
    aiScore: true,
    aiCategory: true,
  });
  const [exportFormat, setExportFormat] = useState<'csv' | 'json'>('csv');
  const [minAiScoreFilter, setMinAiScoreFilter] = useState(0);
  const [onlyWithUsername, setOnlyWithUsername] = useState(false);
  const [exportNotice, setExportNotice] = useState('');
  const [accountSummary, setAccountSummary] = useState<AccountsAnalyticsSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');

  useEffect(() => {
    if (subModule !== 'account-perf') return;
    let active = true;
    setSummaryError('');
    void (async () => {
      try {
        const res = await apiFetch('/api/accounts-hub/analytics-summary');
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setSummaryError(data.error || 'تعذر تحميل ملخص الاحتفاظ وخسائر الحسابات.');
          return;
        }
        setAccountSummary(data.summary ?? null);
      } catch {
        if (active) setSummaryError('تعذر الاتصال بالخادم لجلب ملخص أداء الحسابات.');
      }
    })();
    return () => {
      active = false;
    };
  }, [subModule, accounts.length]);

  const dmRestrictedLeads = leads.filter((l) => l.inDmFallbackQueue);
  const remainingLeads = leads.filter((l) => !l.inDmFallbackQueue && !l.isBot);
  const totalAdds = accounts.reduce((sum, a) => sum + a.dailyAddsUsed, 0);
  const totalDms = accounts.reduce((sum, a) => sum + a.dailyDmsUsed, 0);
  const maxVal = Math.max(1, leads.length, totalAdds, dmRestrictedLeads.length, totalDms, threads.length);

  const taskSummary = useMemo(
    () => ({
      running: tasks.filter((t) => t.status === 'running').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      paused: tasks.filter((t) => t.status === 'paused').length,
      suspended: tasks.filter((t) => t.status === 'suspended').length,
      sleeping: tasks.filter((t) => t.status === 'scheduled_sleep').length,
    }),
    [tasks]
  );

  const exportTargetLeads = useMemo(
    () =>
      leads.filter((l) => {
        if (onlyWithUsername && !l.username) return false;
        if (minAiScoreFilter > 0 && (l.aiScore ?? 0) < minAiScoreFilter) return false;
        return true;
      }),
    [leads, onlyWithUsername, minAiScoreFilter]
  );

  const chartBars = [
    { label: 'إجمالي السجلات في SQLite', value: leads.length, color: 'bg-slate-800' },
    { label: 'إضافات اليوم الفعلية', value: totalAdds, color: 'bg-sky-600' },
    { label: 'في طابور DM Fallback', value: dmRestrictedLeads.length, color: 'bg-amber-600' },
    { label: 'رسائل خاصة مرسلة', value: totalDms, color: 'bg-emerald-600' },
    { label: 'محادثات صندوق الوارد', value: threads.length, color: 'bg-indigo-600' },
  ];

  const handleExportSubset = (subsetName: 'remaining' | 'privacy') => {
    const target = subsetName === 'remaining' ? remainingLeads : dmRestrictedLeads;
    if (target.length === 0) return;
    const csvHeader = 'userId,username,displayName,sourceGroup';
    const csvRows = target.map((l) =>
      [l.userId, l.username, l.displayName, l.sourceGroup].map((v) => sanitizeCsvCell(v)).join(',')
    );
    downloadFile(
      subsetName === 'remaining' ? 'remaining-leads.csv' : 'privacy-restricted-leads.csv',
      [csvHeader, ...csvRows].join('\n'),
      'text/csv;charset=utf-8'
    );
    setExportNotice(
      `تم تصدير ${target.length} سجل لقائمة ${subsetName === 'remaining' ? 'المتبقين' : 'مقيدي الخصوصية'}.`
    );
  };

  const handleCustomExport = () => {
    if (exportTargetLeads.length === 0) return;
    const rows = exportTargetLeads.map((l) => {
      const obj: Record<string, string | number | boolean> = {};
      if (exportCols.userId) obj.userId = l.userId;
      if (exportCols.username) obj.username = l.username;
      if (exportCols.displayName) obj.displayName = l.displayName;
      if (exportCols.phone) obj.phone = l.phone ?? '';
      if (exportCols.bio) obj.bio = l.bio;
      if (exportCols.isPremium) obj.isPremium = l.isPremium ? 'yes' : 'no';
      if (exportCols.lastSeen) obj.lastSeen = l.lastSeen;
      if (exportCols.aiScore) obj.aiScore = l.aiScore ?? 0;
      if (exportCols.aiCategory) obj.aiCategory = l.aiCategory ?? '';
      return obj;
    });

    if (exportFormat === 'json') {
      downloadFile('omni-custom-export.json', JSON.stringify(rows, null, 2), 'application/json');
    } else {
      const headers = Object.keys(rows[0] ?? {});
      const lines = rows.map((r) => headers.map((h) => sanitizeCsvCell(r[h] ?? '')).join(','));
      downloadFile('omni-custom-export.csv', [headers.join(','), ...lines].join('\n'), 'text/csv;charset=utf-8');
    }
    setExportNotice(`تم تنزيل التقرير المخصص بصيغة ${exportFormat.toUpperCase()} (${rows.length} سجل).`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">التحليلات والتقارير الفعلية</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            أرقام مستخلصة مباشرة من قاعدة بيانات SQLite وسجل الـ 14 يوماً وحالات المهام
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
          {[
            { id: 'campaign-reports', label: '14.1 مؤشرات SQLite' },
            { id: 'account-perf', label: '14.2 أداء الحسابات' },
            { id: 'export-center', label: '14.3 مركز التصدير' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubModule(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {subModule === 'campaign-reports' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">ملخص البيانات المسجلة</h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={remainingLeads.length === 0}
                  onClick={() => handleExportSubset('remaining')}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير المتبقين ({remainingLeads.length})</span>
                </button>
                <button
                  type="button"
                  disabled={dmRestrictedLeads.length === 0}
                  onClick={() => handleExportSubset('privacy')}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير مقيدي الخصوصية ({dmRestrictedLeads.length})</span>
                </button>
              </div>
            </div>

            {exportNotice && <div className="text-xs text-emerald-700 font-medium">{exportNotice}</div>}

            <div className="space-y-3">
              {chartBars.map((bar) => {
                const widthPct = bar.value === 0 ? 0 : Math.min(100, Math.max(4, Math.round((bar.value / maxVal) * 100)));
                return (
                  <div key={bar.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{bar.label}</span>
                      <span className="font-mono-tabular font-bold text-slate-900">{bar.value}</span>
                    </div>
                    <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
                      <div className={`h-full ${bar.color}`} style={{ width: `${widthPct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Real Task Status Breakdown */}
            <div className="border-t border-slate-200 pt-4">
              <div className="text-xs font-semibold text-slate-700 mb-2">توزيع حالات المهام المسجلة ({tasks.length})</div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="p-3 rounded-lg bg-slate-50">
                  <div className="text-slate-500">قيد التشغيل</div>
                  <div className="text-lg font-bold font-mono-tabular text-emerald-700">{taskSummary.running}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50">
                  <div className="text-slate-500">مكتملة</div>
                  <div className="text-lg font-bold font-mono-tabular text-sky-700">{taskSummary.completed}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50">
                  <div className="text-slate-500">متوقفة مؤقتاً</div>
                  <div className="text-lg font-bold font-mono-tabular text-amber-700">{taskSummary.paused}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50">
                  <div className="text-slate-500">معلقة (Kill-Switch)</div>
                  <div className="text-lg font-bold font-mono-tabular text-rose-700">{taskSummary.suspended}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50">
                  <div className="text-slate-500">سبات مجدول</div>
                  <div className="text-lg font-bold font-mono-tabular text-slate-700">{taskSummary.sleeping}</div>
                </div>
              </div>
            </div>
          </div>

          {/* 14-day Daily Stats Summary Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 sm:px-5 border-b border-slate-200 text-base font-semibold text-slate-900">
              سجل النشاط اليومي (آخر 14 يوماً)
            </div>
            {dailyStats.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                سيظهر هنا الجدول الزمني التراكمي للإضافات والرسائل والسحب فور بدء التشغيل اليومي.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">التاريخ</th>
                      <th className="py-2.5 px-4 font-semibold">الإضافات</th>
                      <th className="py-2.5 px-4 font-semibold">الرسائل (DM)</th>
                      <th className="py-2.5 px-4 font-semibold">السحب (Scrapes)</th>
                      <th className="py-2.5 px-4 font-semibold">الأخطاء والقيود</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono-tabular">
                    {dailyStats.map((d) => (
                      <tr key={d.date} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{d.date}</td>
                        <td className="py-2.5 px-4 text-sky-700">{d.adds}</td>
                        <td className="py-2.5 px-4 text-emerald-700">{d.dms}</td>
                        <td className="py-2.5 px-4 text-indigo-700">{d.scrapes}</td>
                        <td className="py-2.5 px-4 text-rose-700">{d.errors}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subModule === 'account-perf' && (
        <div className="space-y-4">
          {summaryError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{summaryError}</div>
          )}
          {accountSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-500">معدل الاحتفاظ الأسبوعي</div>
                <div className="text-xl font-bold font-mono-tabular text-emerald-700 mt-0.5">
                  {accountSummary.weeklyRetentionPct}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-500">نشط وجاهز</div>
                <div className="text-xl font-bold font-mono-tabular text-sky-700 mt-0.5">
                  {accountSummary.activeCount} ({accountSummary.activeRatePct}%)
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-500">قيد التسخين / الحجر</div>
                <div className="text-xl font-bold font-mono-tabular text-amber-700 mt-0.5">
                  {accountSummary.warmingCount} / {accountSummary.quarantinedCount}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-500">الخسائر (مجمّد/محظور/ملغى)</div>
                <div className="text-xl font-bold font-mono-tabular text-rose-700 mt-0.5">
                  {accountSummary.lossCount} ({accountSummary.lossRatePct}%)
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-slate-500">متوسط الصحة / المخاطر</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-0.5">
                  {accountSummary.avgHealthScore} / {accountSummary.avgRiskScore}
                </div>
              </div>
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="p-4 sm:px-5 text-base font-semibold text-slate-900">أداء الحسابات المسجلة</div>
            {accounts.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد حسابات مسجلة في قاعدة البيانات.</div>
            ) : (
              accounts.map((acc) => {
                const meta = ACCOUNT_STATE_META[acc.state];
                return (
                  <div key={acc.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{acc.displayName}</div>
                      <div className="text-xs font-mono-tabular text-slate-500">
                        {acc.phone} · <span className={meta.textColor}>{meta.labelAr}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular text-slate-700">
                      <span>إضافات: {acc.dailyAddsUsed}/{acc.dailyAddsCap}</span>
                      <span>رسائل DM: {acc.dailyDmsUsed}</span>
                      <span className="font-bold text-slate-900">الثقة: {acc.trustScore}%</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {subModule === 'export-center' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4 max-w-3xl">
          <h2 className="text-base font-semibold text-slate-900">
            مركز التصدير المخصص ({exportTargetLeads.length} من أصل {leads.length} سجل)
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label htmlFor="export-min-ai" className="block text-xs font-medium text-slate-700 mb-1">
                الحد الأدنى لتقييم AI للتصدير (0–100)
              </label>
              <input
                id="export-min-ai"
                type="number"
                min={0}
                max={100}
                value={minAiScoreFilter}
                onChange={(e) => setMinAiScoreFilter(Number(e.target.value) || 0)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular bg-white"
              />
            </div>
            <label className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white flex items-center gap-2 text-xs text-slate-800 cursor-pointer self-end">
              <input
                type="checkbox"
                checked={onlyWithUsername}
                onChange={(e) => setOnlyWithUsername(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>تصدير الحسابات التي تمتلك معرف @username فقط</span>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {(
              [
                { key: 'userId', label: 'معرف المستخدم (User ID)' },
                { key: 'username', label: 'اسم المستخدم (@)' },
                { key: 'displayName', label: 'الاسم الظاهر' },
                { key: 'phone', label: 'رقم الهاتف' },
                { key: 'bio', label: 'النبذة (Bio)' },
                { key: 'isPremium', label: 'حالة Premium' },
                { key: 'lastSeen', label: 'آخر ظهور' },
                { key: 'aiScore', label: 'تقييم AI' },
                { key: 'aiCategory', label: 'تصنيف الاهتمام AI' },
              ] as const
            ).map((col) => (
              <label
                key={col.key}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={exportCols[col.key]}
                  onChange={(e) => setExportCols((c) => ({ ...c, [col.key]: e.target.checked }))}
                  className="w-4 h-4 accent-sky-600"
                />
                <span>{col.label}</span>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="صيغة ملف التصدير"
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as 'csv' | 'json')}
              className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="csv">CSV (متوافق مع Excel)</option>
              <option value="json">JSON (مهيكل للأنظمة)</option>
            </select>

            <button
              type="button"
              disabled={exportTargetLeads.length === 0}
              onClick={handleCustomExport}
              className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>توليد وتنزيل التقرير الآن</span>
            </button>
          </div>
          {exportNotice && <div className="text-xs text-emerald-700 font-medium">{exportNotice}</div>}
        </div>
      )}
      <AnalyticsOperationsPanel />
    </div>
  );
};
