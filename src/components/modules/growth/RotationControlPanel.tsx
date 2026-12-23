import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  Clock,
  GripVertical,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Timer,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  DEFAULT_ROTATION_EXCLUSION_RULES,
  DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
  ROTATION_PROFILES,
  computeNextResetCountdown,
  type RotationExclusionRules,
  type RotationNotificationSettings,
  type RotationProfileId,
  type TimingProfileId,
} from '../../../engine/growthLogic';
import { apiFetch } from '../../../lib/apiClient';

interface RotationConfigState {
  rotationProfile: RotationProfileId;
  timingProfile: TimingProfileId;
  dutyCycleEnabled: boolean;
  dutyCycleRestRatio: number;
  dutyCycleMinFleetSize?: number;
  forcedSwitchRestMinutes?: number;
  deadStallThresholdMinutes?: number;
  customMinDelaySec?: number;
  customMaxDelaySec?: number;
  customForceSwitchOps?: number;
  microPauseChancePct?: number;
  microPauseBonusSec?: number;
  minHealthScoreOverride?: number;
  minAgeDaysOverride?: number;
  timezone: string;
  exclusionRules: RotationExclusionRules;
  notificationSettings: RotationNotificationSettings;
}

interface QueueAccountItem {
  id: string;
  displayName: string;
  phone: string;
  role: string;
  state: string;
  hasConnectedSession: boolean;
  healthScore: number;
  ageDays: number;
  dailyAddsUsed: number;
  effectiveDailyCap: number;
  remainingQuota: number;
  governingReasonAr: string;
  queueOrder: number;
  pausedInGrowth: boolean;
  excludedReason: string;
  lastSwitchAt: string | null;
  dutyRestUntil: string | null;
  attemptsToday: number;
  excluded: boolean;
  exclusionReasonsAr: string[];
}

interface DutyCycleInfo {
  active: boolean;
  bypassed: boolean;
  restingCount: number;
  workingCount: number;
  warningAr?: string;
}

interface RotationAnalytics {
  totalEvents: number;
  forcedSwitches: number;
  busyLockSkips: number;
  destinationRotations: number;
  deferredTimeouts: number;
  byAccount: Array<{ accountPhone: string; ops: number; switches: number; busySkips: number }>;
  byDay: Array<{ day: string; switches: number; ops: number }>;
}

interface StalledTaskItem {
  taskId: string;
  title: string;
  idleMinutes: number;
  reasonAr: string;
}

const DEFAULT_CFG: RotationConfigState = {
  rotationProfile: 'balanced',
  timingProfile: 'normal',
  dutyCycleEnabled: true,
  dutyCycleRestRatio: 0.3,
  dutyCycleMinFleetSize: 4,
  forcedSwitchRestMinutes: 10,
  deadStallThresholdMinutes: 15,
  customMinDelaySec: 45,
  customMaxDelaySec: 95,
  customForceSwitchOps: 5,
  microPauseChancePct: 12,
  microPauseBonusSec: 25,
  timezone: 'UTC',
  exclusionRules: DEFAULT_ROTATION_EXCLUSION_RULES,
  notificationSettings: DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
};

const TIMING_OPTIONS: Array<{ id: TimingProfileId; label: string; desc: string }> = [
  { id: 'stealth', label: 'خفي (Stealth)', desc: '110–220ث مع توقفات بشرية طويلة' },
  { id: 'normal', label: 'عادي (Normal)', desc: '45–95ث متوازن ومستقر' },
  { id: 'fast', label: 'سريع (Fast)', desc: '15–35ث للحسابات الناضجة' },
  { id: 'burst', label: 'دفعات (Burst)', desc: 'دفعات قصيرة 8–20ث تليها استراحة' },
  { id: 'random_human', label: 'بشري عشوائي', desc: 'توزيع جرسي 30–140ث غير خطي' },
  { id: 'custom', label: 'مخصص (Custom)', desc: 'استخدم القيم المدخلة يدوياً أدناه' },
];

const EXCLUSION_RULE_LABELS: Array<{ key: keyof RotationExclusionRules; label: string }> = [
  { key: 'floodWait', label: 'استبعاد FloodWait مؤقتاً' },
  { key: 'peerFlood', label: 'استبعاد PeerFlood (24–72س)' },
  { key: 'lowHealth', label: 'استبعاد الصحة المنخفضة (< 65%)' },
  { key: 'noProxy', label: 'استبعاد الحسابات بدون بروكسي' },
  { key: 'dailyCapReached', label: 'استبعاد من استنفد السقف الموحد' },
  { key: 'ageTooYoung', label: 'استبعاد الحسابات الجديدة دون البوابة' },
  { key: 'mutualContactsOnly', label: 'استبعاد المقيّد بالجهات المتبادلة' },
];

const NOTIFICATION_TOGGLES: Array<{
  key: keyof Omit<RotationNotificationSettings, 'minIntervalSec'>;
  label: string;
}> = [
  { key: 'onAccountSwitch', label: 'عند كل تبديل حساب عادي' },
  { key: 'onForcedSwitch', label: 'عند التبديل الإجباري (Forced Switch)' },
  { key: 'onDutyCycleRest', label: 'عند دخول حساب استراحة Duty Cycle' },
  { key: 'onDeadStall', label: 'عند رصد توقف صامت (Dead Stall)' },
  { key: 'onExclusionTriggered', label: 'عند استبعاد حساب تلقائياً' },
  { key: 'onDailyReset', label: 'عند تصفير العدادات اليومية' },
];

export const RotationControlPanel: React.FC = () => {
  const [config, setConfig] = useState<RotationConfigState>(DEFAULT_CFG);
  const [queue, setQueue] = useState<QueueAccountItem[]>([]);
  const [excluded, setExcluded] = useState<QueueAccountItem[]>([]);
  const [dutyCycle, setDutyCycle] = useState<DutyCycleInfo | null>(null);
  const [analytics, setAnalytics] = useState<RotationAnalytics | null>(null);
  const [stalled, setStalled] = useState<StalledTaskItem[]>([]);
  const [sortBy, setSortBy] = useState<'order' | 'health' | 'quota' | 'age'>('order');
  const [dragId, setDragId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [countdown, setCountdown] = useState(() => computeNextResetCountdown(new Date(), 'UTC'));
  const [pauseMinutesByAcc, setPauseMinutesByAcc] = useState<Record<string, number>>({});
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [excludeTargetId, setExcludeTargetId] = useState<string | null>(null);
  const [excludeReason, setExcludeReason] = useState('');

  const loadAll = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [qRes, aRes, sRes] = await Promise.all([
        apiFetch('/api/growth-hub/rotation/queue'),
        apiFetch('/api/growth-hub/rotation/analytics'),
        apiFetch('/api/growth-hub/rotation/stall-check'),
      ]);
      const errors: string[] = [];
      if (qRes.ok) {
        const qData = await qRes.json();
        setQueue(qData.queue ?? []);
        setExcluded(qData.excludedAccounts ?? []);
        setDutyCycle(qData.dutyCycle ?? null);
        if (qData.config) setConfig(qData.config);
      } else {
        errors.push(`طابور التدوير (${qRes.status})`);
      }
      if (aRes.ok) {
        const aData = await aRes.json();
        setAnalytics(aData.analytics ?? null);
      } else {
        errors.push(`تحليلات التدوير (${aRes.status})`);
      }
      if (sRes.ok) {
        const sData = await sRes.json();
        setStalled(sData.stalled ?? []);
      } else {
        errors.push(`فحص التوقف الصامت (${sRes.status})`);
      }
      if (errors.length > 0) setError(`تعذر تحميل: ${errors.join(' · ')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات التدوير.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // E8: Live timezone-aligned countdown timer
  useEffect(() => {
    const update = () => setCountdown(computeNextResetCountdown(new Date(), config.timezone || 'UTC'));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [config.timezone]);

  const saveConfig = async (patch: Partial<RotationConfigState>, messageAr = 'تم حفظ إعدادات التدوير.') => {
    setSaving(true);
    setError('');
    setFeedback('');
    const optimistic: RotationConfigState = {
      ...config,
      ...patch,
      exclusionRules: { ...config.exclusionRules, ...(patch.exclusionRules ?? {}) },
      notificationSettings: {
        ...config.notificationSettings,
        ...(patch.notificationSettings ?? {}),
        minIntervalSec: Math.max(
          60,
          Math.floor(Number(patch.notificationSettings?.minIntervalSec ?? config.notificationSettings.minIntervalSec))
        ),
      },
    };
    setConfig(optimistic);
    try {
      const res = await apiFetch('/api/growth-hub/rotation/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(optimistic),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات.');
      if (data.config) setConfig(data.config);
      setFeedback(messageAr);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحفظ.');
    } finally {
      setSaving(false);
    }
  };

  const sortedQueue = useMemo(() => {
    const copy = [...queue];
    if (sortBy === 'health') copy.sort((a, b) => b.healthScore - a.healthScore);
    else if (sortBy === 'quota') copy.sort((a, b) => b.remainingQuota - a.remainingQuota);
    else if (sortBy === 'age') copy.sort((a, b) => b.ageDays - a.ageDays);
    else copy.sort((a, b) => a.queueOrder - b.queueOrder);
    return copy;
  }, [queue, sortBy]);

  const persistOrder = async (nextItems: QueueAccountItem[]) => {
    setQueue(nextItems.map((item, i) => ({ ...item, queueOrder: i + 1 })));
    setSortBy('order');
    try {
      const res = await apiFetch('/api/growth-hub/rotation/queue/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: nextItems.map((x) => x.id) }),
      });
      if (!res.ok) throw new Error('تعذر حفظ الترتيب.');
      setFeedback('تم تحديث ترتيب الطابور وحفظه.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إعادة الترتيب.');
    }
  };

  const moveItem = async (id: string, delta: -1 | 1) => {
    const idx = sortedQueue.findIndex((x) => x.id === id);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= sortedQueue.length) return;
    const next = [...sortedQueue];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    await persistOrder(next);
  };

  const handleDrop = async (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const fromIdx = sortedQueue.findIndex((x) => x.id === dragId);
    const toIdx = sortedQueue.findIndex((x) => x.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...sortedQueue];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDragId(null);
    await persistOrder(next);
  };

  const runQueueAction = async (
    accountId: string,
    action: 'promote' | 'skip' | 'pause' | 'resume' | 'exclude' | 'reintegrate',
    pauseMinutes?: number,
    reason?: string
  ) => {
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch(`/api/growth-hub/rotation/queue/${accountId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, pauseMinutes, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ الإجراء.');
      setFeedback(`تم تنفيذ إجراء (${action}) على الحساب${pauseMinutes ? ` لمدة ${pauseMinutes} دقيقة` : ''}.`);
      setExcludeTargetId(null);
      setExcludeReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الإجراء.');
    }
  };

  const resetCounters = async (accountId?: string) => {
    setError('');
    setFeedback('');
    try {
      const url = accountId
        ? `/api/growth-hub/accounts-meta/${accountId}/reset-counters`
        : '/api/growth-hub/rotation/reset-all-counters';
      const res = await apiFetch(url, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تصفير العدادات.');
      setFeedback(accountId ? 'تم تصفير عدادات الحساب بنجاح.' : `تم تصفير عدادات جميع الحسابات (${data.resetCount ?? 0}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التصفير.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">لوحة التحكم المتقدمة في التدوير (E1–E11)</h3>
          <p className="text-xs text-slate-500">
            دورة الراحة الشرطية، بروفايلات التدوير والتوقيت، ترتيب الطابور بالسحب والإفلات، الاستبعاد، والتصفير اليدوي.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={busy}
          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>تحديث البيانات</span>
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{feedback}</div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
      )}

      {/* E1: Conditional 30% Duty Cycle + E8: Countdown & Reset */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-700" />
              <span className="text-xs font-bold text-slate-900">دورة الراحة الشرطية (Duty Cycle 30%) — E1</span>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.dutyCycleEnabled}
                onChange={(e) => void saveConfig({ dutyCycleEnabled: e.target.checked })}
                className="w-4 h-4 accent-sky-600"
              />
              <span>مفعّل</span>
            </label>
          </div>
          {dutyCycle?.bypassed ? (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>{dutyCycle.warningAr || 'تم تجاوز دورة الراحة تلقائياً لأن عدد الحسابات النشطة أقل من 4.'}</span>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">في العمل حالياً</div>
                <div className="text-base font-bold text-emerald-700 font-mono-tabular">{dutyCycle?.workingCount ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">في استراحة دورية</div>
                <div className="text-base font-bold text-sky-700 font-mono-tabular">{dutyCycle?.restingCount ?? 0}</div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <span>نسبة الراحة:</span>
            <input
              type="range"
              min={10}
              max={50}
              step={1}
              value={Math.round(config.dutyCycleRestRatio * 100)}
              onChange={(e) => setConfig((prev) => ({ ...prev, dutyCycleRestRatio: Number(e.target.value) / 100 }))}
              onMouseUp={() => void saveConfig({ dutyCycleRestRatio: config.dutyCycleRestRatio })}
              onTouchEnd={() => void saveConfig({ dutyCycleRestRatio: config.dutyCycleRestRatio })}
              onKeyUp={() => void saveConfig({ dutyCycleRestRatio: config.dutyCycleRestRatio })}
              className="flex-1 min-w-[90px] accent-sky-600"
            />
            <input
              aria-label="نسبة الراحة بالمئة"
              type="number"
              min={10}
              max={50}
              value={Math.round(config.dutyCycleRestRatio * 100)}
              onChange={(e) => {
                const v = Math.max(10, Math.min(50, Number(e.target.value) || 30));
                setConfig((prev) => ({ ...prev, dutyCycleRestRatio: v / 100 }));
              }}
              onBlur={() => void saveConfig({ dutyCycleRestRatio: config.dutyCycleRestRatio })}
              className="w-16 h-7 px-1.5 rounded border border-slate-300 bg-white font-mono-tabular text-center"
            />
            <span className="font-mono-tabular font-semibold">%</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-700 pt-1">
            <label className="space-y-1">
              <span>الحد الأدنى للأسطول (2–50)</span>
              <input
                type="number"
                min={2}
                max={50}
                value={config.dutyCycleMinFleetSize ?? 4}
                onChange={(e) => setConfig((p) => ({ ...p, dutyCycleMinFleetSize: Math.max(2, Math.min(50, Number(e.target.value) || 4)) }))}
                onBlur={() => void saveConfig({ dutyCycleMinFleetSize: config.dutyCycleMinFleetSize ?? 4 })}
                className="w-full h-8 px-2 rounded border border-slate-300 bg-white font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>راحة التبديل الإجباري (دقيقة)</span>
              <input
                type="number"
                min={1}
                max={240}
                value={config.forcedSwitchRestMinutes ?? 10}
                onChange={(e) => setConfig((p) => ({ ...p, forcedSwitchRestMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 10)) }))}
                onBlur={() => void saveConfig({ forcedSwitchRestMinutes: config.forcedSwitchRestMinutes ?? 10 })}
                className="w-full h-8 px-2 rounded border border-slate-300 bg-white font-mono-tabular"
              />
            </label>
          </div>
        </div>

        {/* E8: Reset Countdown & Manual Reset */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-700" />
              <span className="text-xs font-bold text-slate-900">العد التنازلي للتصفير اليومي — E8</span>
            </div>
            <select
              aria-label="المنطقة الزمنية للتصفير"
              value={config.timezone}
              onChange={(e) => void saveConfig({ timezone: e.target.value })}
              className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
            >
              <option value="UTC">UTC</option>
              <option value="Asia/Riyadh">Asia/Riyadh (+3)</option>
              <option value="Asia/Baghdad">Asia/Baghdad (+3)</option>
              <option value="Asia/Kuwait">Asia/Kuwait (+3)</option>
              <option value="Asia/Qatar">Asia/Qatar (+3)</option>
              <option value="Asia/Amman">Asia/Amman (+3)</option>
              <option value="Africa/Cairo">Africa/Cairo (+2)</option>
              <option value="Asia/Dubai">Asia/Dubai (+4)</option>
              <option value="Europe/Istanbul">Europe/Istanbul (+3)</option>
              <option value="Europe/London">Europe/London (+0/+1)</option>
              <option value="America/New_York">America/New_York (-5/-4)</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-white border border-slate-200">
            <div>
              <div className="text-[11px] text-slate-500">الوقت المتبقي حتى 00:00 ({countdown.timezone})</div>
              <div className="text-xl font-bold text-slate-900 font-mono-tabular tracking-wider">{countdown.label}</div>
            </div>
            {confirmResetAll ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmResetAll(false);
                    void resetCounters();
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                >
                  تأكيد التصفير
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(false)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs text-slate-700"
                >
                  إلغاء
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetAll(true)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>تصفير الكل</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* E2: 4 Rotation Profiles */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-900">بروفايلات التدوير الجاهزة — E2</h4>
          <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
            ملاحظة: السقف اليومي الموحد (computeEffectiveDailyCap) وشريحة العمر يبقيان الحاكمين دائماً
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {(['conservative', 'balanced', 'intensive', 'custom'] as RotationProfileId[]).map((pid) => {
            const p = ROTATION_PROFILES[pid];
            const active = config.rotationProfile === pid;
            return (
              <button
                key={pid}
                type="button"
                disabled={saving}
                onClick={() =>
                  void saveConfig(
                    { rotationProfile: pid, dutyCycleRestRatio: p.dutyCycleRestRatio },
                    `تم تطبيق بروفايل التدوير: ${p.labelAr}`
                  )
                }
                className={`p-3 rounded-lg border text-right transition-colors ${
                  active ? 'border-sky-600 bg-sky-50' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">{p.labelAr}</div>
                <div className="text-[11px] text-slate-600 mt-0.5">{p.descAr}</div>
                <div className="text-[10px] text-slate-500 mt-1.5 font-mono-tabular">
                  {p.minDelaySec}–{p.maxDelaySec}ث · تبديل كل {p.forceSwitchAfterOps} · سقف مقترح {p.suggestedDailyCap}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* E3: Timing Profiles */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
        <div className="flex items-center gap-2">
          <Timer className="w-4 h-4 text-sky-700" />
          <h4 className="text-xs font-bold text-slate-900">أنماط التوقيت البشري (Timing Profiles) — E3</h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          {TIMING_OPTIONS.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={saving}
              onClick={() => void saveConfig({ timingProfile: t.id }, `تم اختيار نمط التوقيت: ${t.label}`)}
              className={`p-2.5 rounded-lg border text-right transition-colors ${
                config.timingProfile === t.id ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-semibold text-slate-900">{t.label}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">{t.desc}</div>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 text-[11px] text-slate-700">
          <label className="space-y-1">
            <span>أقل تأخير مخصص (ث)</span>
            <input
              type="number"
              min={5}
              max={600}
              value={config.customMinDelaySec ?? 45}
              onChange={(e) => setConfig((p) => ({ ...p, customMinDelaySec: Math.max(5, Math.min(600, Number(e.target.value) || 45)) }))}
              onBlur={() => void saveConfig({ customMinDelaySec: config.customMinDelaySec ?? 45 })}
              className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
            />
          </label>
          <label className="space-y-1">
            <span>أعلى تأخير مخصص (ث)</span>
            <input
              type="number"
              min={6}
              max={1200}
              value={config.customMaxDelaySec ?? 95}
              onChange={(e) => setConfig((p) => ({ ...p, customMaxDelaySec: Math.max(6, Math.min(1200, Number(e.target.value) || 95)) }))}
              onBlur={() => void saveConfig({ customMaxDelaySec: config.customMaxDelaySec ?? 95 })}
              className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
            />
          </label>
          <label className="space-y-1">
            <span>تبديل بعد N عملية (افتراضي)</span>
            <input
              type="number"
              min={0}
              max={100}
              value={config.customForceSwitchOps ?? 5}
              onChange={(e) => setConfig((p) => ({ ...p, customForceSwitchOps: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))}
              onBlur={() => void saveConfig({ customForceSwitchOps: config.customForceSwitchOps ?? 5 })}
              className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
            />
          </label>
          <label className="space-y-1">
            <span>احتمال وقفة بشرية (%)</span>
            <input
              type="number"
              min={0}
              max={100}
              value={config.microPauseChancePct ?? 12}
              onChange={(e) => setConfig((p) => ({ ...p, microPauseChancePct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))}
              onBlur={() => void saveConfig({ microPauseChancePct: config.microPauseChancePct ?? 12 })}
              className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
            />
          </label>
          <label className="space-y-1">
            <span>زيادة الوقفة البشرية (ث)</span>
            <input
              type="number"
              min={0}
              max={300}
              value={config.microPauseBonusSec ?? 25}
              onChange={(e) => setConfig((p) => ({ ...p, microPauseBonusSec: Math.max(0, Math.min(300, Number(e.target.value) || 0)) }))}
              onBlur={() => void saveConfig({ microPauseBonusSec: config.microPauseBonusSec ?? 25 })}
              className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
            />
          </label>
        </div>
      </div>

      {/* E4: Interactive Queue Table (Drag & Drop + Actions) */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-900">طابور التدوير التفاعلي (سحب وإفلات / ترتيب) — E4</h4>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500">فرز حسب:</span>
            {(
              [
                { id: 'order', label: 'الترتيب اليدوي' },
                { id: 'health', label: 'الصحة' },
                { id: 'quota', label: 'المتبقي' },
                { id: 'age', label: 'العمر' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSortBy(s.id)}
                className={`px-2 py-1 rounded border ${
                  sortBy === s.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {sortedQueue.length === 0 ? (
          <div className="p-4 rounded-lg bg-slate-50 text-xs text-slate-500 text-center">
            لا توجد حسابات نشطة في طابور التدوير حالياً.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">#</th>
                  <th className="py-2 px-2">الحساب</th>
                  <th className="py-2 px-2">الصحة</th>
                  <th className="py-2 px-2">المستخدم / السقف الموحد</th>
                  <th className="py-2 px-2">الحالة</th>
                  <th className="py-2 px-2">إجراءات سريعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedQueue.map((acc, idx) => {
                  const canReorder = sortBy === 'order';
                  const restMs = acc.dutyRestUntil ? new Date(acc.dutyRestUntil).getTime() - Date.now() : 0;
                  const restMin = restMs > 0 ? Math.ceil(restMs / 60000) : 0;
                  return (
                  <tr
                    key={acc.id}
                    draggable={canReorder}
                    onDragStart={() => { if (canReorder) setDragId(acc.id); }}
                    onDragOver={(e) => { if (canReorder) e.preventDefault(); }}
                    onDrop={() => { if (canReorder) void handleDrop(acc.id); }}
                    className={`hover:bg-slate-50 ${canReorder ? 'cursor-move' : ''} ${dragId === acc.id ? 'opacity-50 bg-sky-50' : ''}`}
                  >
                    <td className="py-2 px-2 font-mono-tabular whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        {canReorder && <GripVertical className="w-3.5 h-3.5 text-slate-400" />}
                        {idx + 1}
                      </span>
                    </td>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900">{acc.displayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">{acc.phone}</div>
                      {restMin > 0 && (
                        <div className="text-[10px] text-amber-700 font-semibold mt-0.5 flex items-center gap-1">
                          <span>استراحة متبقية: {restMin}د</span>
                          <button
                            type="button"
                            onClick={() => void runQueueAction(acc.id, 'resume')}
                            className="underline text-emerald-700"
                          >
                            استئناف الآن
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono-tabular">{acc.healthScore}%</td>
                    <td className="py-2 px-2">
                      <div className="font-mono-tabular">
                        {acc.dailyAddsUsed} / {acc.effectiveDailyCap}
                      </div>
                      <div className="text-[10px] text-slate-500">{acc.governingReasonAr}</div>
                    </td>
                    <td className="py-2 px-2">{acc.state}</td>
                    <td className="py-2 px-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          disabled={!canReorder || idx === 0}
                          title={canReorder ? 'تحريك لأعلى' : 'اختر «الترتيب اليدوي» للتحريك'}
                          onClick={() => void moveItem(acc.id, -1)}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={!canReorder || idx === sortedQueue.length - 1}
                          title={canReorder ? 'تحريك لأسفل' : 'اختر «الترتيب اليدوي» للتحريك'}
                          onClick={() => void moveItem(acc.id, 1)}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void runQueueAction(acc.id, 'promote')}
                          className="px-2 py-1 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-medium"
                        >
                          تقديم
                        </button>
                        <button
                          type="button"
                          onClick={() => void runQueueAction(acc.id, 'skip')}
                          className="px-2 py-1 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] flex items-center gap-0.5"
                        >
                          <SkipForward className="w-3 h-3" />
                          تخطٍ
                        </button>
                        {!acc.pausedInGrowth && (
                          <input
                            aria-label="مدة الإيقاف بالدقائق"
                            type="number"
                            min={1}
                            max={1440}
                            value={pauseMinutesByAcc[acc.id] ?? 10}
                            onChange={(e) =>
                              setPauseMinutesByAcc((p) => ({
                                ...p,
                                [acc.id]: Math.max(1, Math.min(1440, Number(e.target.value) || 10)),
                              }))
                            }
                            className="w-12 h-6 px-1 rounded border border-amber-200 bg-white text-[10px] font-mono-tabular text-center"
                            title="دقائق الإيقاف المؤقت"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void runQueueAction(
                              acc.id,
                              acc.pausedInGrowth ? 'resume' : 'pause',
                              acc.pausedInGrowth ? undefined : (pauseMinutesByAcc[acc.id] ?? 10)
                            )
                          }
                          className="px-2 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] flex items-center gap-0.5"
                        >
                          {acc.pausedInGrowth ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          {acc.pausedInGrowth ? 'استئناف' : 'إيقاف (د)'}
                        </button>
                        {excludeTargetId === acc.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              placeholder="سبب الاستبعاد"
                              value={excludeReason}
                              onChange={(e) => setExcludeReason(e.target.value)}
                              className="w-28 h-6 px-1.5 rounded border border-rose-300 bg-white text-[10px]"
                            />
                            <button
                              type="button"
                              onClick={() => void runQueueAction(acc.id, 'exclude', undefined, excludeReason.trim() || 'استبعاد يدوي')}
                              className="px-2 py-1 rounded bg-rose-600 text-white text-[10px] font-semibold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => { setExcludeTargetId(null); setExcludeReason(''); }}
                              className="text-[10px] text-slate-500"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setExcludeTargetId(acc.id); setExcludeReason(''); }}
                            className="px-2 py-1 rounded bg-rose-50 text-rose-800 border border-rose-200 text-[10px] flex items-center gap-0.5"
                          >
                            <UserX className="w-3 h-3" />
                            استبعاد
                          </button>
                        )}
                        <button
                          type="button"
                          title="تصفير عداد الحساب"
                          onClick={() => void resetCounters(acc.id)}
                          className="p-1 rounded border border-slate-200 hover:bg-slate-100"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* E7: 7 Exclusion Rules & Excluded Accounts Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            <h4 className="text-xs font-bold text-slate-900">قواعد الاستبعاد التلقائي (7 قواعد) — E7</h4>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {EXCLUSION_RULE_LABELS.map((rule) => (
              <label key={rule.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.exclusionRules[rule.key])}
                  onChange={(e) =>
                    void saveConfig({
                      exclusionRules: { ...config.exclusionRules, [rule.key]: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-rose-600"
                />
                <span>{rule.label}</span>
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 text-[11px] text-slate-700">
            <label className="space-y-1">
              <span>حد الصحة الأدنى للاستبعاد (0–100%)</span>
              <input
                type="number"
                min={0}
                max={100}
                value={config.minHealthScoreOverride ?? 65}
                onChange={(e) => setConfig((p) => ({ ...p, minHealthScoreOverride: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))}
                onBlur={() => void saveConfig({ minHealthScoreOverride: config.minHealthScoreOverride ?? 65 })}
                className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
              />
            </label>
            <label className="space-y-1">
              <span>بوابة عمر الحساب الأدنى (0–365 يوم)</span>
              <input
                type="number"
                min={0}
                max={365}
                value={config.minAgeDaysOverride ?? 7}
                onChange={(e) => setConfig((p) => ({ ...p, minAgeDaysOverride: Math.max(0, Math.min(365, Number(e.target.value) || 0)) }))}
                onBlur={() => void saveConfig({ minAgeDaysOverride: config.minAgeDaysOverride ?? 7 })}
                className="w-full h-8 px-2 rounded border border-slate-300 font-mono-tabular"
              />
            </label>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
          <h4 className="text-xs font-bold text-slate-900">
            الحسابات المستبعدة ({excluded.length})
          </h4>
          {excluded.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-50 text-xs text-slate-500">لا توجد حسابات مستبعدة حالياً.</div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {excluded.map((acc) => (
                <div
                  key={acc.id}
                  className="p-2.5 rounded-lg border border-rose-100 bg-rose-50/40 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {acc.displayName} <span className="font-mono-tabular text-slate-500">({acc.phone})</span>
                    </div>
                    <div className="text-[11px] text-rose-800">{acc.exclusionReasonsAr.join(' · ')}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runQueueAction(acc.id, 'reintegrate')}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0"
                  >
                    <UserCheck className="w-3 h-3" />
                    إعادة دمج
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* E6: Dead-Stall Check + E10: Rotation Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
          <h4 className="text-xs font-bold text-slate-900">تحليلات التدوير (growth_audit_log) — E10</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500 text-[10px]">تبديلات إجبارية</div>
              <div className="text-base font-bold font-mono-tabular text-slate-900">{analytics?.forcedSwitches ?? 0}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500 text-[10px]">تخطّي Busy Lock</div>
              <div className="text-base font-bold font-mono-tabular text-amber-700">{analytics?.busyLockSkips ?? 0}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500 text-[10px]">تأجيل Timeout 30s</div>
              <div className="text-base font-bold font-mono-tabular text-rose-700">{analytics?.deferredTimeouts ?? 0}</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50">
              <div className="text-slate-500 text-[10px]">تدوير وجهات</div>
              <div className="text-base font-bold font-mono-tabular text-sky-700">{analytics?.destinationRotations ?? 0}</div>
            </div>
          </div>
          {analytics && analytics.byAccount.length > 0 && (
            <div className="text-[11px] space-y-1 max-h-36 overflow-y-auto">
              {analytics.byAccount.slice(0, 6).map((row) => (
                <div key={row.accountPhone} className="flex items-center justify-between px-2 py-1 rounded bg-slate-50">
                  <span className="font-mono-tabular text-slate-800">{row.accountPhone}</span>
                  <span className="text-slate-600 font-mono-tabular">
                    عمليات: {row.ops} · تبديلات: {row.switches} · انشغال: {row.busySkips}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
              <span>مراقب التوقف الصامت (Dead-Stall Monitor) — E6</span>
              <label className="flex items-center gap-1.5 font-normal">
                <span>عتبة التنبيه (دقيقة):</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={config.deadStallThresholdMinutes ?? 15}
                  onChange={(e) =>
                    setConfig((p) => ({ ...p, deadStallThresholdMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 15)) }))
                  }
                  onBlur={() => void saveConfig({ deadStallThresholdMinutes: config.deadStallThresholdMinutes ?? 15 })}
                  className="w-16 h-7 px-1.5 rounded border border-slate-300 font-mono-tabular text-center"
                />
              </label>
            </div>
            {stalled.length === 0 ? (
              <div className="text-[11px] text-emerald-700">لا توجد مهام متوقفة بشكل صامت (يُستثنى السبات واستراحة الموجات).</div>
            ) : (
              stalled.map((s) => (
                <div key={s.taskId} className="p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                  {s.title}: {s.reasonAr}
                </div>
              ))
            )}
          </div>
        </div>

        {/* E11: 6 Notification Toggles + Mandatory Rate-Limit (>= 60s) */}
        <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-sky-700" />
            <h4 className="text-xs font-bold text-slate-900">إشعارات التدوير وحد الحماية (Rate Limit) — E11</h4>
          </div>
          <div className="space-y-2">
            {NOTIFICATION_TOGGLES.map((item) => (
              <label key={item.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.notificationSettings[item.key])}
                  onChange={(e) =>
                    void saveConfig({
                      notificationSettings: { ...config.notificationSettings, [item.key]: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-sky-600"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-700">الحد الأدنى بين إشعارين (إلزامي ≥ 60 ثانية):</span>
            <input
              type="number"
              min={60}
              max={3600}
              value={config.notificationSettings.minIntervalSec}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  notificationSettings: {
                    ...prev.notificationSettings,
                    minIntervalSec: Math.max(60, Number(e.target.value || 60)),
                  },
                }))
              }
              onBlur={() =>
                void saveConfig({
                  notificationSettings: {
                    ...config.notificationSettings,
                    minIntervalSec: Math.max(60, Number(config.notificationSettings.minIntervalSec || 60)),
                  },
                })
              }
              className="w-24 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-center"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
