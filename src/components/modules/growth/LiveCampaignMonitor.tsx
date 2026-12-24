import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  FastForward,
  Gauge,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiFetch, buildEventsUrl } from '../../../lib/apiClient';
import type { LiveTask } from '../../../types/omni';

export interface GrowthAuditLogItem {
  id: string;
  actor_account_id?: string | null;
  actor_phone?: string | null;
  target_name?: string | null;
  target_handle?: string | null;
  destination_handle?: string | null;
  action: string;
  outcome: string;
  error_code?: string | null;
  details_ar?: string | null;
  created_at: string;
}

export interface LiveCampaignMonitorProps {
  tasks: LiveTask[];
  mode?: 'adder' | 'rotation' | 'all';
  taskIdFilter?: string;
  onToggleTask?: (taskId: string) => void;
  onDeleteTask?: (taskId: string) => void;
  onRefreshState?: () => Promise<void>;
  titleAr?: string;
  compact?: boolean;
}

interface ParsedTaskCfg {
  kind?: string;
  inviteMethod?: string;
  adaptiveDelayMultiplier?: number;
  adaptiveDecayCleanOps?: number;
  cleanOpsSinceFlood?: number;
  opsSinceLastSwitch?: number;
  forceSwitchAfterOps?: number;
  speedMultiplier?: number;
  nextRunAt?: number;
  addedCount?: number;
  skippedCount?: number;
  failedCount?: number;
  privacyFallbackCount?: number;
}

function parseTaskCfg(json?: string): ParsedTaskCfg {
  if (!json) return {};
  try {
    return JSON.parse(json) as ParsedTaskCfg;
  } catch {
    return {};
  }
}

/**
 * Unified Live Monitor Component (Decision #8 / A7 / D10 / D11 / E9).
 * Consumes existing SSE `/api/events` stream + existing `growth_audit_log` via `/api/growth-hub/audit-log`.
 * Zero parallel WebSockets, zero new audit tables. Reused across Adder (3.12, 3.13) and Rotation (4.11).
 */
export const LiveCampaignMonitor: React.FC<LiveCampaignMonitorProps> = ({
  tasks,
  mode = 'all',
  taskIdFilter,
  onToggleTask,
  onDeleteTask,
  onRefreshState,
  titleAr = 'المراقب الحي الموحد للحملات والتدوير',
  compact = false,
}) => {
  const [audit, setAudit] = useState<GrowthAuditLogItem[]>([]);
  const [auditError, setAuditError] = useState('');
  const [sseConnected, setSseConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [controlMsg, setControlMsg] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState<
    'all' | 'invite_member' | 'invite_error' | 'busy_lock_skip' | 'destination_rotated' | 'forced_switch'
  >('all');
  const [checkpointTaskId, setCheckpointTaskId] = useState<string | null>(null);
  const [checkpointLoading, setCheckpointLoading] = useState(false);
  const [checkpointData, setCheckpointData] = useState<{
    task_id: string;
    cursor_index: number;
    processed_lead_ids: string[];
    added_count: number;
    skipped_count: number;
    failed_count: number;
    privacy_fallback_count: number;
    last_lead_id: string | null;
    adaptive_delay_multiplier: number;
    clean_ops_since_flood: number;
    ops_since_last_switch: number;
    last_worker_id: string | null;
    updated_at: string;
  } | null>(null);
  const [checkpointError, setCheckpointError] = useState('');

  const inspectCheckpoint = async (taskId: string) => {
    if (checkpointTaskId === taskId) {
      setCheckpointTaskId(null);
      setCheckpointData(null);
      setCheckpointError('');
      return;
    }
    setCheckpointTaskId(taskId);
    setCheckpointData(null);
    setCheckpointError('');
    setCheckpointLoading(true);
    try {
      const res = await apiFetch(`/api/growth-hub/campaigns/${encodeURIComponent(taskId)}/checkpoint`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCheckpointError(data.error || 'لا توجد نقطة استئناف محفوظة لهذه المهمة.');
        return;
      }
      setCheckpointData(data.checkpoint ?? null);
    } catch {
      setCheckpointError('تعذر الاتصال بالخادم أثناء جلب نقطة الاستئناف.');
    } finally {
      setCheckpointLoading(false);
    }
  };

  const fetchAudit = async () => {
    try {
      const res = await apiFetch('/api/growth-hub/audit-log');
      if (res.ok) {
        const data = await res.json();
        setAudit(Array.isArray(data.audit) ? data.audit : []);
        setAuditError('');
        setLastUpdated(new Date().toLocaleTimeString('ar-SA'));
      } else {
        const data = await res.json().catch(() => ({}));
        setAuditError(data.error || 'تعذر تحديث سجل التدقيق الحي.');
      }
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'تعذر الاتصال بسجل التدقيق الحي.');
    }
  };

  useEffect(() => {
    void fetchAudit();
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(buildEventsUrl());
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = () => {
      void fetchAudit();
    };
    return () => {
      es.close();
    };
  }, []);

  const scopedTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskIdFilter && t.id !== taskIdFilter) return false;
      if (mode === 'adder') {
        const cfg = parseTaskCfg(t.configJson);
        return t.module === 'adder' || t.module === 'growth' || (t.module === 'messaging' && cfg.inviteMethod === 'dm_with_link');
      }
      return true;
    });
  }, [tasks, mode, taskIdFilter]);

  const privacySkippedTotal = useMemo(() => {
    const fromTasks = scopedTasks.reduce((sum, t) => sum + Number(parseTaskCfg(t.configJson).privacyFallbackCount ?? 0), 0);
    if (fromTasks > 0) return fromTasks;
    return audit.filter(
      (a) => a.error_code === 'UserPrivacyRestrictedError' || a.outcome === 'dm_fallback'
    ).length;
  }, [scopedTasks, audit]);

  const busySkipCount = useMemo(
    () => audit.filter((a) => a.action === 'busy_lock_skip').length,
    [audit]
  );

  const forcedSwitchCount = useMemo(
    () => audit.filter((a) => a.action === 'forced_switch').length,
    [audit]
  );

  const visibleAudit = useMemo(() => {
    const filtered = audit.filter((row) => {
      if (actionFilter === 'all') return true;
      return row.action === actionFilter;
    });
    return filtered.slice(0, compact ? 10 : 30);
  }, [audit, actionFilter, compact]);

  const sendControl = async (
    taskId: string,
    action: 'pause' | 'resume' | 'cancel' | 'skip_target' | 'force_switch' | 'set_speed',
    speedMultiplier?: number
  ) => {
    setBusyTaskId(taskId);
    setControlMsg('');
    try {
      const res = await apiFetch(`/api/growth-hub/campaigns/${encodeURIComponent(taskId)}/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, speedMultiplier }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ أمر التحكم.');
      setControlMsg(
        data.warning
          ? String(data.warning)
          : action === 'skip_target'
          ? 'تم تخطي الهدف الحالي بنجاح.'
          : action === 'force_switch'
          ? 'تم طلب تبديل الحساب فوراً.'
          : action === 'cancel'
          ? 'تم إلغاء الحملة وإيقافها نهائياً.'
          : action === 'set_speed'
          ? `تم ضبط السرعة على ${speedMultiplier?.toFixed(1)}× (كلما زاد الرقم قل التأخير).`
          : 'تم تحديث حالة المهمة.'
      );
      if (onRefreshState) await onRefreshState();
      await fetchAudit();
    } catch (e) {
      setControlMsg(e instanceof Error ? e.message : 'فشل الأمر.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const outcomeClass = (outcome: string) => {
    if (outcome === 'added' || outcome === 'rotated' || outcome === 'ok') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (outcome === 'skipped' || outcome === 'deferred' || outcome === 'dm_fallback') return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs" aria-label={titleAr}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-sky-600" />
          <h3 className="text-sm font-bold text-slate-900">{titleAr}</h3>
          <span
            className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
              sseConnected ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {sseConnected ? 'بث حي SSE متصل' : 'وضع تحديث يدوي'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {lastUpdated && <span className="text-[11px] text-slate-500 font-mono-tabular">آخر تحديث: {lastUpdated}</span>}
          <button
            type="button"
            onClick={() => void fetchAudit()}
            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-1 font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Live Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">المهام المعروضة</div>
          <div className="text-lg font-bold font-mono-tabular text-slate-900">{scopedTasks.length}</div>
        </div>
        <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200">
          <div className="text-[11px] text-amber-800 flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>تخطي خصوصية (DM Fallback)</span>
          </div>
          <div className="text-lg font-bold font-mono-tabular text-amber-900">{privacySkippedTotal}</div>
        </div>
        <div className="p-3 rounded-lg bg-sky-50/70 border border-sky-200">
          <div className="text-[11px] text-sky-800">قفل الانشغال / تبديل إجباري</div>
          <div className="text-lg font-bold font-mono-tabular text-sky-900">
            {busySkipCount} / {forcedSwitchCount}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">أحداث التدقيق</div>
          <div className="text-lg font-bold font-mono-tabular text-slate-900">{audit.length}</div>
        </div>
      </div>

      {auditError && (
        <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
          {auditError}
        </div>
      )}

      {controlMsg && (
        <div className="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-semibold">
          {controlMsg}
        </div>
      )}

      {/* Active Tasks + D10 Live Controls Bar + D11 Live Telemetry */}
      {scopedTasks.length > 0 && (
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
          {scopedTasks.map((t) => {
            const pct = Math.min(100, Math.round((t.progress / Math.max(1, t.total)) * 100));
            const cfg = parseTaskCfg(t.configJson);
            const adaptMult = Number(cfg.adaptiveDelayMultiplier ?? 1.0);
            const userSpeed = Number(cfg.speedMultiplier ?? 1.0);
            const isBusy = busyTaskId === t.id;
            return (
              <div key={t.id} className="p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{t.title}</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-semibold">
                        {t.status}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-slate-600">
                        {pct}% ({t.progress}/{t.total})
                      </span>
                      {adaptMult > 1 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-mono-tabular font-semibold">
                          تأخير تكيّفي {adaptMult.toFixed(2)}× (نظيفة {cfg.cleanOpsSinceFlood ?? 0}/{cfg.adaptiveDecayCleanOps ?? 50})
                        </span>
                      )}
                      {Number(cfg.forceSwitchAfterOps ?? 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-mono-tabular">
                          تبديل: {cfg.opsSinceLastSwitch ?? 0}/{cfg.forceSwitchAfterOps}
                        </span>
                      )}
                      {t.status === 'running' && typeof cfg.nextRunAt === 'number' && cfg.nextRunAt > Date.now() && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[10px] font-mono-tabular">
                          الدورة القادمة: {Math.max(1, Math.ceil((cfg.nextRunAt - Date.now()) / 1000))}ث
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sky-600 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-[11px] text-slate-600 truncate">{t.lastEvent}</div>
                  </div>
                </div>

                {/* D10 Live Controls Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {t.status !== 'completed' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => (onToggleTask ? onToggleTask(t.id) : void sendControl(t.id, t.status === 'running' ? 'pause' : 'resume'))}
                        className="h-7 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-1 font-semibold"
                      >
                        {t.status === 'running' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                        <span>{t.status === 'running' ? 'إيقاف' : 'استئناف'}</span>
                      </button>
                    )}
                    {t.status !== 'completed' && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void sendControl(t.id, 'skip_target')}
                          className="h-7 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <FastForward className="w-3 h-3" />
                          <span>تخطي الهدف</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void sendControl(t.id, 'force_switch')}
                          className="h-7 px-2.5 rounded-lg border border-indigo-200 text-indigo-800 hover:bg-indigo-50 inline-flex items-center gap-1"
                        >
                          <Repeat className="w-3 h-3" />
                          <span>تبديل الحساب الآن</span>
                        </button>
                        <label className="inline-flex items-center gap-1 px-2 h-7 rounded-lg border border-slate-200 bg-slate-50 text-[10px]" title="زيادة الرقم تقلل التأخير بين الدورات ضمن الحد الآمن">
                          <Gauge className="w-3 h-3 text-slate-500" />
                          <span>السرعة:</span>
                          <select
                            aria-label={`معامل السرعة لـ ${t.title}`}
                            value={String(userSpeed)}
                            disabled={isBusy}
                            onChange={(e) => void sendControl(t.id, 'set_speed', Number(e.target.value))}
                            className="bg-transparent font-mono-tabular font-semibold outline-none"
                          >
                            <option value="0.5">0.5× (أبطأ / تأخير مضاعف)</option>
                            <option value="1">1.0× (عادي)</option>
                            <option value="1.5">1.5× (أسرع قليلاً)</option>
                            <option value="2">2.0× (أسرع)</option>
                            <option value="3">3.0× (أقصى سرعة آمنة)</option>
                          </select>
                        </label>
                        {t.status !== 'suspended' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void sendControl(t.id, 'cancel')}
                            className="h-7 px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1 font-semibold"
                          >
                            <span>إلغاء الحملة</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono-tabular text-slate-500">
                    <span>✓ {cfg.addedCount ?? 0}</span>
                    <span>↷ {cfg.skippedCount ?? 0}</span>
                    <span>✕ {cfg.failedCount ?? 0}</span>
                    <button
                      type="button"
                      onClick={() => void inspectCheckpoint(t.id)}
                      className={`h-7 px-2 rounded-lg border inline-flex items-center gap-1 text-[10px] font-semibold ${
                        checkpointTaskId === t.id
                          ? 'bg-sky-50 border-sky-300 text-sky-800'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Save className="w-3 h-3" />
                      <span>نقطة الاستئناف</span>
                    </button>
                    {onDeleteTask && (
                      <button
                        type="button"
                        aria-label={`حذف ${t.title}`}
                        onClick={() => onDeleteTask(t.id)}
                        className="h-7 w-7 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                {checkpointTaskId === t.id && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] space-y-1.5">
                    {checkpointLoading ? (
                      <div className="text-slate-500">جاري جلب نقطة الاستئناف المحفوظة...</div>
                    ) : checkpointError ? (
                      <div className="text-amber-800 font-medium">{checkpointError}</div>
                    ) : checkpointData ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800">
                          <span>نقطة الاستئناف المحفوظة (SQLite)</span>
                          <span className="font-mono-tabular text-[10px] text-slate-500" dir="ltr">
                            {checkpointData.updated_at}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                          <div className="bg-white border border-slate-200 rounded px-2 py-1">
                            <span className="text-slate-500">مؤشر الصف:</span>{' '}
                            <strong className="font-mono-tabular">{checkpointData.cursor_index}</strong>
                          </div>
                          <div className="bg-white border border-slate-200 rounded px-2 py-1">
                            <span className="text-slate-500">المعالَجة:</span>{' '}
                            <strong className="font-mono-tabular">{checkpointData.processed_lead_ids.length}</strong>
                          </div>
                          <div className="bg-white border border-slate-200 rounded px-2 py-1">
                            <span className="text-slate-500">مضاف/متخطى/فشل:</span>{' '}
                            <strong className="font-mono-tabular">
                              {checkpointData.added_count}/{checkpointData.skipped_count}/{checkpointData.failed_count}
                            </strong>
                          </div>
                          <div className="bg-white border border-slate-200 rounded px-2 py-1">
                            <span className="text-slate-500">تأخير تكيّفي:</span>{' '}
                            <strong className="font-mono-tabular">{Number(checkpointData.adaptive_delay_multiplier).toFixed(2)}×</strong>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-3 text-[10px] text-slate-600 font-mono-tabular">
                          <span>تخطي خصوصية: {checkpointData.privacy_fallback_count}</span>
                          <span>نظيفة منذ Flood: {checkpointData.clean_ops_since_flood}</span>
                          <span>عمليات منذ التبديل: {checkpointData.ops_since_last_switch}</span>
                          {checkpointData.last_worker_id && <span>آخر عامل: {checkpointData.last_worker_id}</span>}
                          {checkpointData.last_lead_id && <span>آخر سجل: {checkpointData.last_lead_id}</span>}
                        </div>
                      </>
                    ) : (
                      <div className="text-slate-500">لا توجد نقطة استئناف محفوظة لهذه المهمة بعد.</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Audit Stream */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-slate-800">سجل الأحداث الحي (growth_audit_log)</span>
          <select
            aria-label="تصفية نوع الحدث"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value as typeof actionFilter)}
            className="h-8 px-2 border border-slate-200 rounded-lg bg-white text-[11px]"
          >
            <option value="all">كل الأحداث</option>
            <option value="invite_member">دعوات وإضافات</option>
            <option value="invite_error">أخطاء الإضافة</option>
            <option value="busy_lock_skip">تخطي قفل الانشغال</option>
            <option value="forced_switch">تبديل إجباري للحساب</option>
            <option value="destination_rotated">تدوير الوجهة</option>
          </select>
        </div>
        <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
          <table className="w-full text-right text-[11px]">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="py-2 px-2.5">الوقت</th>
                <th className="py-2 px-2.5">الحساب</th>
                <th className="py-2 px-2.5">الحدث</th>
                <th className="py-2 px-2.5">النتيجة</th>
                <th className="py-2 px-2.5">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleAudit.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    لا توجد أحداث تدقيق مسجلة بعد — ستظهر هنا لحظياً عبر SSE عند تشغيل أي حملة.
                  </td>
                </tr>
              ) : (
                visibleAudit.map((row) => (
                  <tr key={row.id}>
                    <td className="py-1.5 px-2.5 font-mono-tabular text-slate-500 whitespace-nowrap" dir="ltr">
                      {(row.created_at || '').slice(11, 19) || row.created_at}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono-tabular whitespace-nowrap">{row.actor_phone || row.actor_account_id || '—'}</td>
                    <td className="py-1.5 px-2.5 font-semibold whitespace-nowrap">{row.action}</td>
                    <td className="py-1.5 px-2.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${outcomeClass(row.outcome)}`}>
                        {row.outcome}
                      </span>
                    </td>
                    <td className="py-1.5 px-2.5 text-slate-700">{row.details_ar || row.error_code || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
