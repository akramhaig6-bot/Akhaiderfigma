import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { ACCOUNT_STATE_META } from '../../data/navigation';
import { HealthPolicyPanel } from './ops/HealthPolicyPanel';
import { WorkflowAndAlertsPanel } from './ops/WorkflowAndAlertsPanel';
import { sanitizeCsvCell } from '../../engine/omniLogic';
import type {
  AccountState,
  BotTokenSummary,
  DailyStatEntry,
  LiveTask,
  ProxyNode,
  RealTelemetry,
  SystemEventLog,
  TelegramAccount,
} from '../../types/omni';

interface CommandCenterViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  botTokens: BotTokenSummary[];
  proxies: ProxyNode[];
  tasks: LiveTask[];
  logs: SystemEventLog[];
  dailyStats: DailyStatEntry[];
  dmFallbackCount: number;
  telemetry: RealTelemetry | null;
  onRefreshTelemetry: () => void;
  onToggleTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onClearLogs: () => void;
  onRecoverAccount: (accountId: string) => void;
  onGoToVault: () => void;
  onNavigateTarget?: (module: 'proxies_hub' | 'warmer' | 'health_protection' | 'accounts_hub', sub: string) => void;
  embedded?: boolean;
}

const TASK_STATUS_AR: Record<LiveTask['status'], string> = {
  running: 'قيد التنفيذ',
  paused: 'متوقفة مؤقتاً',
  suspended: 'موقوفة طارئاً',
  scheduled_sleep: 'سبات مجدول',
  completed: 'مكتملة',
};

const ALL_STATES: AccountState[] = [
  'Active',
  'Warming',
  'FloodWait',
  'Quarantined',
  'PeerFlood',
  'Frozen',
  'Proxy Dead',
  'Session Revoked',
  'Banned',
];

const BENCHMARK_ROWS = [
  {
    tool: 'Telegram Expert / Prime',
    coverage: 'إدارة حسابات + Cloner + استخراج + تدوير بروكسي',
    omniAdvantage: 'متكامل مع محرك Spintax + Gemini AI + فحص SOCKS5 Auth حقيقي + واجهة ويب عربية متجاوبة',
  },
  {
    tool: 'Telegradd & Automation Toolkit',
    coverage: 'حجر 3 أيام تلقائي + صيغ جلسات + black_list + فاحص سبام',
    omniAdvantage: 'تحويل ثنائي تلقائي لصيغ Pyrogram/Telethon/JSON + التماس تلقائي لـ @SpamBot + قاعدة SQLite موحدة',
  },
  {
    tool: 'TG-Giant / OneDash / TeleRaptor',
    coverage: 'بحث أبجدي A-Z + سحب تعليقات القنوات + إرسال موجه',
    omniAdvantage: 'بحث أبجدي عربي/إنجليزي/أرقام (A-Z + أ-ي + 0-9) + إعادة توجيه منشورات + متابعة متعددة الخطوات',
  },
  {
    tool: 'Neurocommenting & TeleSender AI',
    coverage: 'تعليقات AI على القنوات + AI Lead Scoring + صندوق وارد',
    omniAdvantage: 'تعليق عصبي مباشر عبر GetDiscussionMessage + تقييم جماعي بـ Gemini + ردود آلية وتوثيق CRM',
  },
];

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  botTokens,
  proxies,
  tasks,
  logs,
  dailyStats,
  dmFallbackCount,
  telemetry,
  onRefreshTelemetry,
  onToggleTask,
  onDeleteTask,
  onClearLogs,
  onRecoverAccount,
  onGoToVault,
  onNavigateTarget,
  embedded = false,
}) => {
  const [logFilter, setLogFilter] = useState<string>('ALL');
  const [showBenchmark, setShowBenchmark] = useState(false);
  const [healthSearch, setHealthSearch] = useState('');
  const [healthStateFilter, setHealthStateFilter] = useState<'ALL' | AccountState>('ALL');
  const [healthPage, setHealthPage] = useState(1);
  const [confirmRecoverId, setConfirmRecoverId] = useState<string | null>(null);

  const activeCount = accounts.filter((a) => a.state === 'Active').length;
  const quarantinedCount = accounts.filter((a) => a.state === 'Quarantined' || a.state === 'PeerFlood').length;
  const totalAddsToday = accounts.reduce((acc, a) => acc + a.dailyAddsUsed, 0);
  const totalCapToday = accounts.reduce((acc, a) => acc + a.dailyAddsCap, 0);
  const avgTrust =
    accounts.length > 0
      ? Math.round(accounts.reduce((acc, a) => acc + a.trustScore, 0) / accounts.length)
      : 0;
  const onlineProxies = proxies.filter((p) => p.status === 'online').length;

  const filteredLogs = useMemo(() => {
    if (logFilter === 'ALL') return logs;
    if (logFilter === 'CRITICAL') return logs.filter((l) => l.severity === 'critical' || l.severity === 'warning');
    return logs.filter((l) => l.scenario === logFilter);
  }, [logs, logFilter]);

  const maxDailyTotal = Math.max(
    1,
    ...dailyStats.map((d) => Math.max(d.adds, d.dms, d.scrapes, d.errors))
  );

  const handleDownloadLogsCsv = () => {
    if (filteredLogs.length === 0) return;
    const header = 'timestamp,scenario,severity,accountPhone,actionTaken';
    const rows = filteredLogs.map((l) =>
      [l.timestamp, l.scenario, l.severity, l.accountPhone, l.actionTaken].map(sanitizeCsvCell).join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omni-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">مركز القيادة والعمليات الفعلية</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              إحصاءات مباشرة من قاعدة البيانات، اتصال خوادم تيليغرام، وسجل الأحداث الحقيقية
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            {[
              { id: 'overview', label: '12.1 نظرة عامة' },
              { id: 'live-monitor', label: '12.2 المهام والسجل' },
              { id: 'health-map', label: '12.3 خريطة الصحة (9 حالات)' },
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
      )}

      {/* 1.1 Real Overview */}
      {subModule === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">الحسابات النشطة</div>
              <div className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                {activeCount} <span className="text-base font-normal text-slate-500">من {accounts.length}</span>
              </div>
              <div className="text-xs text-slate-600 mt-1">متوسط الثقة {avgTrust}% · البوتات {botTokens.length}</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">إضافات اليوم المسجلة</div>
              <div className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
                {totalAddsToday} <span className="text-base font-normal text-slate-500">من {totalCapToday}</span>
              </div>
              <div className="text-xs text-slate-500 mt-1">البروكسيات المتصلة: {onlineProxies} من {proxies.length}</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">طابور التحويل الخاص (DM Fallback)</div>
              <div className="text-2xl font-bold text-sky-700 font-mono-tabular mt-1">{dmFallbackCount}</div>
              <div className="text-xs text-slate-500 mt-1">مقيدو الخصوصية الفعليون</div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">في الحجر الصحي / التقييد</div>
              <div className="text-2xl font-bold text-amber-700 font-mono-tabular mt-1">{quarantinedCount}</div>
              <div className="text-xs text-slate-500 mt-1">حسابات معزولة مؤقتاً</div>
            </div>
          </div>

          {accounts.length === 0 && botTokens.length === 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">قاعدة البيانات جاهزة — لا توجد حسابات مرتبطة بعد</h2>
                <p className="text-xs text-slate-600 mt-1">
                  أضف مفاتيح API من my.telegram.org وقم بتسجيل الدخول الفعلي برقم الهاتف أو ربط بوت من @BotFather للبدء.
                </p>
              </div>
              <button
                type="button"
                onClick={onGoToVault}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>الذهاب إلى خزينة الحسابات</span>
              </button>
            </section>
          )}

          {/* 14-Day Real Daily Activity Summary */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">السجل التراكمي للنشاط اليومي (آخر 14 يوماً)</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  بيانات فعلية مسجلة يومياً من عمليات الإضافة والرسائل الخاصة والسحب والأخطاء في SQLite
                </p>
              </div>
            </div>
            {dailyStats.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">
                لا توجد عمليات مسجلة خلال الأيام الماضية بعد — ستظهر الأعمدة اليومية تلقائياً فور تنفيذ أول عملية سحب أو إرسال.
              </div>
            ) : (
              <div className="space-y-2.5">
                {dailyStats.map((d) => (
                  <div key={d.date} className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 text-xs">
                    <div className="sm:col-span-2 font-mono-tabular font-semibold text-slate-700">{d.date}</div>
                    <div className="sm:col-span-7 flex items-center gap-2">
                      <div className="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden flex">
                        <div
                          className="h-full bg-sky-600"
                          title={`إضافة: ${d.adds}`}
                          style={{ width: `${Math.round((d.adds / maxDailyTotal) * 100)}%` }}
                        />
                        <div
                          className="h-full bg-emerald-600"
                          title={`DM: ${d.dms}`}
                          style={{ width: `${Math.round((d.dms / maxDailyTotal) * 100)}%` }}
                        />
                        <div
                          className="h-full bg-indigo-600"
                          title={`سحب: ${d.scrapes}`}
                          style={{ width: `${Math.round((d.scrapes / maxDailyTotal) * 100)}%` }}
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-3 flex items-center justify-end gap-3 font-mono-tabular text-[11px] text-slate-600">
                      <span>إضافة {d.adds}</span>
                      <span>DM {d.dms}</span>
                      <span>سحب {d.scrapes}</span>
                      {d.errors > 0 && <span className="text-rose-700 font-semibold">أخطاء {d.errors}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Real Live TCP Telemetry to Telegram DC1-DC5 */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">فحص الاتصال الفعلي بمراكز بيانات تيليغرام (DC1–DC5)</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  قياس استجابة TCP مباشر من الخادم إلى عناوين مراكز بيانات تيليغرام الرسمية
                </p>
              </div>
              <button
                type="button"
                onClick={onRefreshTelemetry}
                className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>إعادة فحص الشبكة</span>
              </button>
            </div>

            {telemetry ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {telemetry.dcs.map((dc) => (
                  <div key={dc.dc} className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-slate-900 font-mono-tabular">{dc.dc}</span>
                      <span className={dc.ok ? 'text-emerald-700' : 'text-rose-700'}>
                        {dc.ok ? `${dc.latencyMs}ms` : 'غير متصل'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500">{dc.host}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-500">جاري قياس زمن الاستجابة الفعلي...</div>
            )}
          </section>

          {/* Expandable Global Tools Benchmark Matrix */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">مقارنة المنظومة مع الأدوات العالمية (Benchmark)</h2>
                <p className="text-xs text-slate-500">ملخص القدرات المدمجة مقارنة بأشهر 7 منصات تسويق وسحب تيليغرام</p>
              </div>
              <button
                type="button"
                onClick={() => setShowBenchmark((v) => !v)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 shrink-0"
              >
                {showBenchmark ? 'إخفاء المصفوفة' : 'عرض مصفوفة المقارنة'}
              </button>
            </div>

            {showBenchmark && (
              <div className="divide-y divide-slate-200 border-t border-slate-200 pt-2">
                {BENCHMARK_ROWS.map((row) => (
                  <div key={row.tool} className="py-3 grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                    <div className="font-semibold text-slate-900">{row.tool}</div>
                    <div className="text-slate-600">{row.coverage}</div>
                    <div className="text-sky-800 font-medium">{row.omniAdvantage}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 1.2 Real Tasks & Event Logs */}
      {subModule === 'live-monitor' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            <div className="px-4 sm:px-5 py-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900">طابور المهام الفعلي</h2>
              <span className="text-xs text-slate-500 font-mono-tabular">
                {tasks.filter((t) => t.status === 'running').length} نشطة
              </span>
            </div>
            {tasks.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                لا توجد مهام مجدولة أو جارية حالياً في قاعدة البيانات.
              </div>
            ) : (
              tasks.map((task) => {
                const pct = Math.min(100, Math.round((task.progress / Math.max(1, task.total)) * 100));
                return (
                  <div key={task.id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{task.title}</span>
                        <span className="text-xs text-slate-500">· {TASK_STATUS_AR[task.status]}</span>
                      </div>
                      <div className="text-xs text-slate-600">{task.lastEvent}</div>
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden max-w-md">
                          <div className="h-full bg-sky-600" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs font-mono-tabular text-slate-700 shrink-0">
                          {task.progress}/{task.total} ({pct}%)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {task.status !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => onToggleTask(task.id)}
                          className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5"
                        >
                          {task.status === 'running' ? (
                            <>
                              <Pause className="w-4 h-4" />
                              <span>إيقاف مؤقت</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-4 h-4" />
                              <span>تشغيل</span>
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteTask(task.id)}
                        aria-label={`حذف مهمة ${task.title}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">سجل العمليات والأحداث الفعلي (SQLite Log)</h2>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="تصفية السجل"
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                >
                  <option value="ALL">جميع الأحداث ({logs.length})</option>
                  <option value="CRITICAL">تحذيرات وأخطاء</option>
                  <option value="System">System</option>
                  <option value="FloodWaitError">FloodWaitError</option>
                  <option value="PeerFloodError">PeerFloodError</option>
                  <option value="ProxyDrop">ProxyDrop</option>
                  <option value="UserPrivacyRestrictedError">PrivacyFallback</option>
                </select>
                {filteredLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadLogsCsv}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                )}
                {logs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearLogs}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-xs font-medium text-slate-600 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>مسح السجل</span>
                  </button>
                )}
              </div>
            </div>
            {filteredLogs.length === 0 ? (
              <div className="text-xs text-slate-500 py-4">
                لا توجد أحداث مطابقة للتصفية الحالية.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {filteredLogs.map((log) => (
                  <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono-tabular text-slate-400 shrink-0">{log.timestamp}</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          log.severity === 'critical'
                            ? 'text-rose-700'
                            : log.severity === 'warning'
                            ? 'text-amber-700'
                            : log.severity === 'success'
                            ? 'text-emerald-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {log.scenario}
                      </span>
                      <span className="text-slate-600 truncate">{log.actionTaken}</span>
                    </div>
                    <span className="font-mono-tabular text-slate-500 shrink-0">{log.accountPhone}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 1.3 Health Map */}
      {subModule === 'health-map' && (() => {
        const PAGE_SIZE = 25;
        const q = healthSearch.trim().toLowerCase();
        const filteredHealth = accounts.filter((a) => {
          if (healthStateFilter !== 'ALL' && a.state !== healthStateFilter) return false;
          if (!q) return true;
          return (
            a.displayName.toLowerCase().includes(q) ||
            a.phone.toLowerCase().includes(q) ||
            (a.spamBotSummary || '').toLowerCase().includes(q)
          );
        });
        const totalPages = Math.max(1, Math.ceil(filteredHealth.length / PAGE_SIZE));
        const safePage = Math.min(healthPage, totalPages);
        const pageItems = filteredHealth.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

        return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 gap-3">
              {ALL_STATES.map((stateName) => {
                const meta = ACCOUNT_STATE_META[stateName];
                const count = accounts.filter((a) => a.state === stateName).length;
                const active = healthStateFilter === stateName;
                return (
                  <button
                    key={stateName}
                    type="button"
                    onClick={() => {
                      setHealthStateFilter(active ? 'ALL' : stateName);
                      setHealthPage(1);
                    }}
                    className={`text-right bg-white border rounded-xl p-3.5 transition-colors ${
                      active ? 'border-sky-600 ring-1 ring-sky-600' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className={`text-xs font-semibold ${meta.textColor}`}>{meta.labelAr}</div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">{stateName}</div>
                    <div className="text-xl font-bold text-slate-900 font-mono-tabular mt-1.5">{count}</div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="بحث في خريطة الصحة"
                placeholder="ابحث بالاسم أو الرقم أو الملاحظة..."
                value={healthSearch}
                onChange={(e) => {
                  setHealthSearch(e.target.value);
                  setHealthPage(1);
                }}
                className="flex-1 min-w-[200px] min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <select
                aria-label="تصفية حسب الحالة"
                value={healthStateFilter}
                onChange={(e) => {
                  setHealthStateFilter(e.target.value as 'ALL' | AccountState);
                  setHealthPage(1);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="ALL">جميع الحالات ({accounts.length})</option>
                {ALL_STATES.map((st) => (
                  <option key={st} value={st}>
                    {ACCOUNT_STATE_META[st].labelAr} ({accounts.filter((a) => a.state === st).length})
                  </option>
                ))}
              </select>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {pageItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">لا توجد حسابات مطابقة للتصفية الحالية.</div>
              ) : (
                pageItems.map((acc) => {
                  const meta = ACCOUNT_STATE_META[acc.state];
                  return (
                    <div key={acc.id} className="p-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-semibold text-slate-900">{acc.displayName}</span>
                            <span className="font-mono-tabular text-xs text-slate-500">{acc.phone}</span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className={`text-xs font-semibold ${meta.textColor}`}>{meta.labelAr}</span>
                          </div>
                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                            <span>نقاط الثقة: <strong className="font-mono-tabular">{acc.trustScore}%</strong></span>
                            <span aria-hidden="true">·</span>
                            <span>{acc.spamBotSummary}</span>
                            {acc.state === 'FloodWait' && acc.floodWaitSeconds > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-tabular text-amber-700 font-semibold">
                                  متبقي {acc.floodWaitSeconds} ثانية
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {acc.state === 'Proxy Dead' ? (
                          <button
                            type="button"
                            onClick={() => onNavigateTarget?.('proxies_hub', 'proxies')}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 shrink-0"
                          >
                            استبدال البروكسي
                          </button>
                        ) : acc.state === 'Session Revoked' ? (
                          <button
                            type="button"
                            onClick={onGoToVault}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-900 shrink-0"
                          >
                            إعادة توثيق الجلسة
                          </button>
                        ) : acc.state === 'Warming' ? (
                          <button
                            type="button"
                            onClick={() => onNavigateTarget?.('warmer', 'auto-browse')}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-xs font-semibold text-sky-900 shrink-0"
                          >
                            متابعة في مختبر التسخين
                          </button>
                        ) : acc.state === 'Frozen' ? (
                          <button
                            type="button"
                            onClick={() => onNavigateTarget?.('health_protection', 'spambot')}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 shrink-0"
                          >
                            فحص @SpamBot والالتماس
                          </button>
                        ) : acc.state === 'Quarantined' || acc.state === 'PeerFlood' || acc.state === 'FloodWait' ? (
                          <button
                            type="button"
                            onClick={() => setConfirmRecoverId(confirmRecoverId === acc.id ? null : acc.id)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 shrink-0"
                          >
                            فك الحجر للتسخين
                          </button>
                        ) : (
                          <span className="text-xs text-emerald-700 flex items-center gap-1 shrink-0">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{acc.state === 'Banned' ? 'خارج الخدمة' : 'سليم'}</span>
                          </span>
                        )}
                      </div>

                      {confirmRecoverId === acc.id && (
                        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                          <span>تأكيد نقل الحساب إلى مرحلة التسخين وفك الحجر اليدوي؟</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmRecoverId(null)}
                              className="px-2.5 py-1 rounded border border-amber-300 bg-white text-slate-700"
                            >
                              إلغاء
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmRecoverId(null);
                                onRecoverAccount(acc.id);
                              }}
                              className="px-2.5 py-1 rounded bg-sky-700 text-white font-semibold"
                            >
                              تأكيد
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  صفحة <strong className="font-mono-tabular">{safePage}</strong> من <strong className="font-mono-tabular">{totalPages}</strong> ({filteredHealth.length} حساب)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setHealthPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                  >
                    السابق
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setHealthPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                  >
                    التالي
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}
      {subModule === 'overview' && <WorkflowAndAlertsPanel />}
      {subModule === 'health-map' && <HealthPolicyPanel />}
    </div>
  );
};
