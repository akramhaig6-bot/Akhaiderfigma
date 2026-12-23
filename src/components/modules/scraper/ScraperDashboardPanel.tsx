import React, { useCallback, useEffect, useState } from 'react';
import { Database, Layers, Play, RefreshCw, ShieldCheck, Upload, Zap } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { ScrapeJobRecord } from '../../../types/omni';

interface DashboardData {
  kpis: {
    totalDatabases: number;
    totalLeads: number;
    activeSegments: number;
    lastScrapeAt: string | null;
    phoneVerifiedPct: number;
    active7dPct: number;
  };
  quota: {
    runningJobs: number;
    maxConcurrentJobs: number;
    fetchDelayMs: number;
    maxRetries: number;
  };
  sourceDistribution: Array<{ source: string; count: number; pct: number }>;
  recentJobs: ScrapeJobRecord[];
}

const STATUS_AR: Record<string, string> = {
  pending: 'بالانتظار',
  running: 'جارٍ',
  paused: 'متوقف مؤقتاً',
  completed: 'مكتمل',
  partial: 'جزئي',
  failed: 'فشل',
  cancelled: 'ملغى',
};

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-slate-100 text-slate-700',
  running: 'bg-sky-50 text-sky-700',
  paused: 'bg-amber-50 text-amber-800',
  completed: 'bg-emerald-50 text-emerald-700',
  partial: 'bg-amber-50 text-amber-800',
  failed: 'bg-rose-50 text-rose-700',
  cancelled: 'bg-slate-100 text-slate-500',
};

interface ScraperDashboardPanelProps {
  onNavigateTab: (tabId: string) => void;
}

export const ScraperDashboardPanel: React.FC<ScraperDashboardPanelProps> = ({ onNavigateTab }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setError('');
    try {
      const res = await apiFetch('/api/scraper-hub/dashboard');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'تعذر تحميل مؤشرات السحب.');
      setData(json as DashboardData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">جاري تحميل لوحة البيانات...</div>;
  }

  return (
    <div className="space-y-5">
      {error && <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800">{error}</div>}

      {/* Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('members-chat')}
            className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>جمع جديد (معالج 6 خطوات)</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('import-export')}
            className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>استيراد XLSX/CSV</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('databases')}
            className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
          >
            <Database className="w-3.5 h-3.5" />
            <span>قواعد البيانات</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('jobs')}
            className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>طابور المهام</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>تحديث</span>
        </button>
      </div>

      {/* KPI Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-sky-600" />
            <span>إجمالي قواعد البيانات</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono-tabular">
            {data?.kpis.totalDatabases ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-emerald-600" />
            <span>إجمالي السجلات</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono-tabular">
            {data?.kpis.totalLeads ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
            <div>نشط 7 أيام: <span className="font-mono-tabular">{data?.kpis.active7dPct ?? 0}%</span></div>
            <div>أرقام موثقة فعلياً (registered): <span className="font-mono-tabular">{data?.kpis.phoneVerifiedPct ?? 0}%</span></div>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
            <span>الشرائح النشطة</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono-tabular">
            {data?.kpis.activeSegments ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">آخر عملية جمع</div>
          <div className="text-sm font-semibold text-slate-900 mt-2 truncate">
            {data?.kpis.lastScrapeAt ? new Date(data.kpis.lastScrapeAt).toLocaleString('ar-EG') : 'لا توجد عمليات بعد'}
          </div>
        </div>
      </div>

      {/* Quota + Source Distribution Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">توزيع المصادر (أعلى 8 مصادر)</h3>
          {!data || data.sourceDistribution.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">لا توجد سجلات بعد لعرض توزيع المصادر.</p>
          ) : (
            <div className="space-y-2.5">
              {data.sourceDistribution.map((item) => (
                <div key={item.source} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 truncate max-w-[65%]">{item.source}</span>
                    <span className="font-mono-tabular text-slate-500">
                      {item.count} ({item.pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-sky-600 rounded-full" style={{ width: `${Math.max(4, item.pct)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">استهلاك الحصص وحدود التوازي</h3>
          <div className="space-y-3 text-xs">
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-slate-600">مهام متزامنة قيد التشغيل</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {data?.quota.runningJobs ?? 0} / {data?.quota.maxConcurrentJobs ?? 2}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(((data?.quota.runningJobs ?? 0) / Math.max(1, data?.quota.maxConcurrentJobs ?? 2)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
            <div className="flex justify-between py-2 border-t border-slate-100">
              <span className="text-slate-600">التأخير الافتراضي بين الطلبات</span>
              <span className="font-mono-tabular font-semibold text-slate-900">{data?.quota.fetchDelayMs ?? 400} ms</span>
            </div>
            <div className="flex justify-between py-2 border-t border-slate-100">
              <span className="text-slate-600">إعادة المحاولات التلقائية</span>
              <span className="font-mono-tabular font-semibold text-slate-900">{data?.quota.maxRetries ?? 2}</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('settings')}
              className="w-full min-h-[38px] rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              تعديل إعدادات وحدود السحب
            </button>
          </div>
        </div>
      </div>

      {/* Recent Jobs */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">المهام الأخيرة</h3>
          <button
            type="button"
            onClick={() => onNavigateTab('jobs')}
            className="text-xs font-semibold text-sky-700 hover:text-sky-900"
          >
            عرض الكل
          </button>
        </div>
        {!data || data.recentJobs.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">لم تُنشأ مهام جمع بعد. ابدأ عبر «جمع جديد».</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2">المهمة</th>
                  <th className="py-2 px-2">الوضع</th>
                  <th className="py-2 px-2">الحالة</th>
                  <th className="py-2 px-2">المجموع</th>
                  <th className="py-2 px-2">مستبعد/مكرر</th>
                  <th className="py-2 px-2">أخطاء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentJobs.map((j) => (
                  <tr key={j.id}>
                    <td className="py-2 px-2 font-medium text-slate-900">{j.name}{j.dryRun ? ' (تجريبي)' : ''}</td>
                    <td className="py-2 px-2 text-slate-600">{j.mode}</td>
                    <td className="py-2 px-2">
                      <span className={`px-2 py-0.5 rounded-md font-medium ${STATUS_STYLE[j.status] || 'bg-slate-100'}`}>
                        {STATUS_AR[j.status] || j.status}
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono-tabular">{j.collectedCount}</td>
                    <td className="py-2 px-2 font-mono-tabular text-slate-500">{j.excludedCount}/{j.duplicatedCount}</td>
                    <td className="py-2 px-2 font-mono-tabular text-rose-600">{j.errorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
