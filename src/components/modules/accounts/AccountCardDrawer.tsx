import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Flame,
  Gauge,
  History,
  KeyRound,
  Lock,
  MessageCircleWarning,
  MessageSquare,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { ACCOUNT_STATE_META } from '../../../data/navigation';
import {
  ACCOUNT_ROLES_META,
  classifySpamBotRestriction,
  evaluateDcProxyGeoMatch,
  getHealthTier,
  isProductionEligibleAfterHealthCheck,
} from '../../../engine/accountVaultLogic';
import type {
  AccountChannelItem,
  AccountDialogItem,
  AccountPool,
  AccountPrivacySettings,
  AccountProfileHistoryItem,
  AccountSecurityAlert,
  AccountTelegramSessionItem,
  AccountsModuleSettings,
  ProxyNode,
  SystemEventLog,
  TelegramAccount,
  WarmingPlanProgress,
  WarmingPlanType,
} from '../../../types/omni';

type CardTabId =
  | 'summary'
  | 'channels'
  | 'activity'
  | 'actions'
  | 'chats'
  | 'sessions'
  | 'privacy'
  | 'limits';

interface CardDetailsResponse {
  account: TelegramAccount;
  healthBreakdown: {
    healthScore: number;
    riskScore: number;
    hourlyBudgetStage: 1 | 2 | 3 | 4;
    hourlyStageLabelAr: string;
    hourlyActionLimit: number;
    factors: Array<{ labelAr: string; delta: number; kind: 'positive' | 'negative' }>;
  };
  deepHealthBreakdown?: {
    healthScore: number;
    riskScore: number;
    hourlyBudgetStage: 1 | 2 | 3 | 4;
    hourlyStageLabelAr: string;
    hourlyActionLimit: number;
    factors: Array<{ labelAr: string; delta: number; kind: 'positive' | 'negative' }>;
  };
  channels: AccountChannelItem[];
  dialogs: AccountDialogItem[];
  sessions: AccountTelegramSessionItem[];
  privacy: AccountPrivacySettings;
  logs: SystemEventLog[];
  alerts: AccountSecurityAlert[];
  actionStats: {
    totalInvites: number;
    totalDms: number;
    totalJoins: number;
    totalComments: number;
    stopsCount: number;
    topModule: string;
  };
  liveTelegramError?: string;
}

interface AccountCardDrawerProps {
  account: TelegramAccount | null;
  pools: AccountPool[];
  proxies: ProxyNode[];
  warmingPlans?: WarmingPlanProgress[];
  accountsModuleSettings?: AccountsModuleSettings;
  onClose: () => void;
  onRefreshState: () => Promise<void>;
  onCheckSpamBot: (id: string) => Promise<void>;
  onReleaseQuarantine: (id: string) => Promise<void>;
}

const PRIVACY_LABELS: Array<{ key: keyof AccountPrivacySettings; label: string }> = [
  { key: 'phoneNumber', label: 'رقم الهاتف' },
  { key: 'lastSeen', label: 'آخر ظهور وحالة الاتصال' },
  { key: 'profilePhoto', label: 'الصورة الشخصية' },
  { key: 'chatInvite', label: 'دعوة إلى المجموعات والقنوات' },
  { key: 'forwards', label: 'إعادة التوجيه وربط الحساب' },
  { key: 'phoneCall', label: 'المكالمات الصوتية' },
];

export const AccountCardDrawer: React.FC<AccountCardDrawerProps> = ({
  account,
  pools,
  proxies,
  warmingPlans = [],
  accountsModuleSettings,
  onClose,
  onRefreshState,
  onCheckSpamBot,
  onReleaseQuarantine,
}) => {
  const [tab, setTab] = useState<CardTabId>('summary');
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<CardDetailsResponse | null>(null);
  const [profileHistory, setProfileHistory] = useState<AccountProfileHistoryItem[]>([]);
  const [selectedPlanType, setSelectedPlanType] = useState<WarmingPlanType>('14d');
  const [appealOpen, setAppealOpen] = useState(false);
  const [appealText, setAppealText] = useState(
    'Hello Telegram Team, my account appears restricted by mistake during ordinary personal chats. Please review and restore.'
  );
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [revealed2fa, setRevealed2fa] = useState('');
  const [confirmTerminateHash, setConfirmTerminateHash] = useState<string | null>(null);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);
  const [privacyDraft, setPrivacyDraft] = useState<AccountPrivacySettings | null>(null);
  const [showHealthDiff, setShowHealthDiff] = useState(false);
  const [ovrScrape, setOvrScrape] = useState('');
  const [ovrMinDelay, setOvrMinDelay] = useState('');
  const [ovrMaxDelay, setOvrMaxDelay] = useState('');
  const [ovrPriority, setOvrPriority] = useState('');
  const [ovrDailyAdds, setOvrDailyAdds] = useState('');
  const [ovrWinStart, setOvrWinStart] = useState('');
  const [ovrWinEnd, setOvrWinEnd] = useState('');
  const [ovrWinTz, setOvrWinTz] = useState('Asia/Riyadh');
  const [ovrMods, setOvrMods] = useState({ scraper: true, adder: true, dm: true, warming: true });

  const loadDetails = async (accountId: string) => {
    setLoading(true);
    setErr('');
    try {
      const [cardRes, histRes] = await Promise.all([
        apiFetch(`/api/accounts-hub/accounts/${accountId}/card-details`),
        apiFetch(`/api/accounts-hub/accounts/${accountId}/profile-history`),
      ]);
      const data = (await cardRes.json().catch(() => ({}))) as CardDetailsResponse & { error?: string };
      if (!cardRes.ok) throw new Error(data.error || 'تعذر جلب تفاصيل البطاقة.');
      setDetails(data);
      setPrivacyDraft(data.privacy);
      if (histRes.ok) {
        const hData = await histRes.json().catch(() => ({}));
        setProfileHistory(hData.history ?? []);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحميل البيانات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (account) {
      setTab('summary');
      setRevealed2fa('');
      setConfirmTerminateHash(null);
      setConfirmRollbackId(null);
      setNotice('');
      setAppealOpen(false);
      const ovr = account.overrides;
      setOvrScrape(ovr?.scrapeLimit != null ? String(ovr.scrapeLimit) : '');
      setOvrMinDelay(ovr?.minDelaySec != null ? String(ovr.minDelaySec) : '');
      setOvrMaxDelay(ovr?.maxDelaySec != null ? String(ovr.maxDelaySec) : '');
      setOvrPriority(ovr?.rotationPriority != null ? String(ovr.rotationPriority) : '');
      setOvrDailyAdds(ovr?.dailyAddsCapOverride != null ? String(ovr.dailyAddsCapOverride) : '');
      setOvrWinStart(ovr?.customWindow?.startHour ?? '');
      setOvrWinEnd(ovr?.customWindow?.endHour ?? '');
      setOvrWinTz(ovr?.customWindow?.timezone ?? 'Asia/Riyadh');
      setOvrMods({
        scraper: ovr?.eligibleModules?.scraper ?? true,
        adder: ovr?.eligibleModules?.adder ?? true,
        dm: ovr?.eligibleModules?.dm ?? true,
        warming: ovr?.eligibleModules?.warming ?? true,
      });
      void loadDetails(account.id);
    } else {
      setDetails(null);
      setProfileHistory([]);
    }
  }, [account?.id]);

  useEffect(() => {
    if (!account) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [account, busyAction, onClose]);

  useEffect(() => {
    if (!revealed2fa) return;
    const timer = window.setTimeout(() => setRevealed2fa(''), 30000);
    return () => window.clearTimeout(timer);
  }, [revealed2fa]);

  if (!account) return null;

  const acc = details?.account ?? account;
  const meta = ACCOUNT_STATE_META[acc.state];
  const poolName = pools.find((p) => p.id === acc.poolId)?.name || 'بدون مجمع';
  const proxyLabel = proxies.find((p) => p.id === acc.proxyId);
  const health = acc.healthScore ?? acc.trustScore;
  const risk = acc.riskScore ?? 100 - health;
  const linkedWarmingPlan = warmingPlans.find((wp) => wp.accountId === acc.id) ?? null;
  const spamClass = classifySpamBotRestriction(acc.spamBotSummary, acc.state, acc.unfreezeDate);
  const riskRewarmThreshold = accountsModuleSettings?.riskRewarmThreshold ?? 45;
  const needsRewarm = risk >= riskRewarmThreshold && acc.state !== 'Banned' && acc.state !== 'Frozen';

  const handleReveal2fa = async () => {
    setErr('');
    setBusyAction(true);
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/2fa-secret`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إظهار كلمة مرور 2FA.');
      setRevealed2fa(data.password);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'مرفوض أمنياً.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSavePrivacy = async () => {
    if (!privacyDraft) return;
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/privacy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(privacyDraft),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل تحديث إعدادات الخصوصية.');
      setNotice('تم تحديث قواعد الخصوصية على تيليغرام.');
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحديث الخصوصية.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleTerminateSession = async (sessionHash?: string) => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/sessions/terminate-others`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionHash }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إنهاء الجلسة.');
      setConfirmTerminateHash(null);
      setNotice(sessionHash ? 'تم إنهاء الجلسة المحددة.' : 'تم إنهاء جميع الجلسات الأخرى بنجاح.');
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل إنهاء الجلسة.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReAuth = async () => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/reauth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delayMinutes: 12 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل بدء إعادة التوثيق.');
      setNotice(`تم تحديث جلسة التوثيق، وسيتم إنهاء الجلسة القديمة خلال ${data.scheduledMinutes} دقيقة.`);
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر إعادة التوثيق.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleResidential = async () => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/residential-mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !acc.residentialProxyMode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تغيير وضع البروكسي السكني.');
      await onRefreshState();
      await loadDetails(acc.id);
      setNotice(!acc.residentialProxyMode ? 'تم تفعيل وضع البروكسي السكني.' : 'تم تعطيل وضع البروكسي السكني.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحديث وضع البروكسي السكني.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWarmingAction = async (action: 'assign_plan' | 'pause' | 'resume' | 'stop', planType?: WarmingPlanType) => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/warming-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, planType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث خطة التسخين.');
      setNotice(
        action === 'assign_plan'
          ? `تم تفعيل خطة التسخين (${planType || '14d'}) للحساب.`
          : action === 'pause'
          ? 'تم إيقاف التسخين مؤقتاً.'
          : action === 'resume'
          ? 'تم استئناف التسخين.'
          : 'تم إنهاء مرحلة التسخين وتجهيز الحساب.'
      );
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل تحديث التسخين.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReplaceDeadProxy = async () => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/replace-dead-proxy`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر استبدال البروكسي.');
      setNotice(`تم استبدال البروكسي تلقائياً إلى ${data.proxy?.host}:${data.proxy?.port}.`);
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل استبدال البروكسي.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSpamAppeal = async () => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts/${acc.id}/spambot-appeal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appealText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل إرسال الالتماس.');
      setAppealOpen(false);
      setNotice(`تم إرسال التماس @SpamBot: ${data.reply ?? 'تم الإرسال'}`);
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر إرسال الالتماس.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleProfileRollback = async (historyId: string) => {
    setBusyAction(true);
    setErr('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/profile-rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historyId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر التراجع عن تعديل الملف.');
      setConfirmRollbackId(null);
      setNotice('تم التراجع بنجاح واستعادة بيانات الملف الشخصي السابقة.');
      await onRefreshState();
      await loadDetails(acc.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل التراجع.');
    } finally {
      setBusyAction(false);
    }
  };

  const TABS: Array<{ id: CardTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'summary', label: 'الملخص', icon: UserCheck },
    { id: 'channels', label: 'القنوات', icon: Radio },
    { id: 'activity', label: 'النشاط', icon: Activity },
    { id: 'actions', label: 'الإجراءات', icon: BarChart3 },
    { id: 'chats', label: 'المحادثات', icon: MessageSquare },
    { id: 'sessions', label: 'الجلسات', icon: KeyRound },
    { id: 'privacy', label: 'الخصوصية', icon: Lock },
    { id: 'limits', label: 'الحدود والصحة', icon: Gauge },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-card-title"
        className="w-full max-w-3xl bg-white h-full overflow-y-auto border-r border-slate-200 shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative w-12 h-12 rounded-xl bg-slate-900 text-white font-bold flex items-center justify-center text-base shrink-0">
                {(acc.displayName || 'A').slice(0, 2).toUpperCase()}
                {acc.hasAvatar && (
                  <span
                    title="تم تعيين صورة شخصية في تيليغرام"
                    className="absolute -bottom-1 -left-1 w-4 h-4 rounded bg-emerald-600 text-white text-[9px] font-bold flex items-center justify-center border border-white"
                  >
                    ✓
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="account-card-title" className="text-base font-bold text-slate-900 truncate">
                    {acc.displayName}
                  </h2>
                  <span className={`text-xs font-semibold ${meta.textColor}`}>· {meta.labelAr}</span>
                  {acc.isPremium && <span className="text-xs font-semibold text-sky-700">· Premium</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                  <span className="font-mono-tabular" dir="ltr">
                    {acc.phone}
                  </span>
                  {acc.username && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular" dir="ltr">
                        {acc.username}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    ثقة <strong className="font-mono-tabular text-slate-800">{health}%</strong> / مخاطرة{' '}
                    <strong className="font-mono-tabular text-slate-800">{risk}%</strong>
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق بطاقة الحساب"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Quick Header Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={async () => {
                setBusyAction(true);
                try {
                  await onCheckSpamBot(acc.id);
                  await loadDetails(acc.id);
                } catch (e) {
                  setErr(e instanceof Error ? e.message : 'فشل الفحص');
                } finally {
                  setBusyAction(false);
                }
              }}
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5 text-sky-700" />
              <span>فحص @SpamBot</span>
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={async () => {
                setBusyAction(true);
                setErr('');
                setNotice('');
                try {
                  const res = await apiFetch('/api/accounts-hub/bulk-operations', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ accountIds: [acc.id], operation: 'start_warm' }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) throw new Error(data.error || 'تعذر بدء التسخين.');
                  await onRefreshState();
                  await loadDetails(acc.id);
                  setNotice('تم بدء التسخين للحساب.');
                } catch (e) {
                  setErr(e instanceof Error ? e.message : 'تعذر بدء التسخين.');
                } finally {
                  setBusyAction(false);
                }
              }}
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
            >
              <Flame className="w-3.5 h-3.5 text-indigo-700" />
              <span>تشغيل التسخين</span>
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={handleReAuth}
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
              <span>إعادة توثيق (12 دقيقة)</span>
            </button>
            {(acc.state === 'Quarantined' || acc.state === 'PeerFlood') && (
              <button
                type="button"
                onClick={async () => {
                  await onReleaseQuarantine(acc.id);
                  await loadDetails(acc.id);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>فك الحجر</span>
              </button>
            )}
          </div>

          {/* 8 Tabs Navigation */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4 flex-1">
          {loading && (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
              جاري جلب البيانات المباشرة من الجلسة وقاعدة البيانات...
            </div>
          )}
          {err && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{err}</span>
            </div>
          )}
          {details?.liveTelegramError && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              ملاحظة الاتصال المباشر: {details.liveTelegramError}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {notice}
            </div>
          )}

          {/* Tab 1: Summary */}
          {tab === 'summary' && (
            <div className="space-y-4">
              {needsRewarm && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold text-amber-900">
                      مؤشر المخاطرة مرتفع ({risk}% ≥ {riskRewarmThreshold}%) — يُوصى بإعادة التسخين
                    </div>
                    <div className="text-amber-800">
                      أطلق خطة تسخين متدرجة لتقليل المخاطرة ورفع درجة الثقة قبل العودة للمهام الإنتاجية.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleWarmingAction('assign_plan', selectedPlanType)}
                    className="min-h-[34px] px-3 rounded-lg bg-amber-900 hover:bg-amber-950 text-white font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>بدء إعادة التسخين</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="text-slate-500">الملف الشخصي والنبذة</div>
                  <div className="font-semibold text-slate-900">{acc.bio || 'لا توجد نبذة مسجلة'}</div>
                  <div className="text-slate-600">
                    تاريخ الميلاد: {acc.birthdate || 'غير محدد'} · القناة الشخصية: {acc.personalChannel || 'لا يوجد'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    الصورة الشخصية: {acc.hasAvatar ? 'موجودة' : 'غير معيّنة'}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="text-slate-500">الأمان والتحقق بخطوتين (2FA)</div>
                  <div className="font-semibold text-slate-900">
                    {acc.has2FA ? 'مفعّل' : 'غير مفعّل'} · البريد الاحتياطي:{' '}
                    {acc.hasRecoveryEmail ? acc.recoveryEmailHint || 'مربوط' : 'غير مربوط'}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleReveal2fa}
                      className="min-h-[32px] px-2.5 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-800"
                    >
                      إظهار كلمة مرور 2FA من الخزينة
                    </button>
                    {revealed2fa && (
                      <div className="inline-flex items-center gap-1.5">
                        <code className="px-2 py-1 rounded bg-slate-900 text-white font-mono-tabular text-xs" dir="ltr">
                          {revealed2fa}
                        </code>
                        <button
                          type="button"
                          onClick={() => setRevealed2fa('')}
                          className="min-h-[28px] px-2 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700"
                        >
                          إخفاء
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="text-slate-500">البروكسي وبصمة الجهاز</div>
                  <div className="font-semibold text-slate-900" dir="ltr">
                    {acc.residentialProxyMode
                      ? 'وضع البروكسي المنزلي (مباشر)'
                      : proxyLabel
                      ? `${proxyLabel.protocol} · ${proxyLabel.host}:${proxyLabel.port} (${proxyLabel.status})`
                      : 'غير مربوط ببروكسي'}
                  </div>
                  <div className="text-slate-600" dir="ltr">
                    {acc.fingerprint.deviceModel} · {acc.fingerprint.systemVersion}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleToggleResidential}
                      className="text-[11px] text-sky-700 hover:underline font-semibold"
                    >
                      {acc.residentialProxyMode ? 'إلغاء وضع البروكسي المنزلي' : 'تفعيل وضع البروكسي المنزلي'}
                    </button>
                    {(proxyLabel?.status === 'dead' || acc.state === 'Proxy Dead' || (!proxyLabel && !acc.residentialProxyMode)) && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleReplaceDeadProxy}
                        className="min-h-[28px] px-2.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold"
                      >
                        استبدال البروكسي تلقائياً
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="text-slate-500">المجمع والدور والوسوم</div>
                  <div className="font-semibold text-slate-900">
                    المجمع: {poolName} · الدور: {ACCOUNT_ROLES_META[acc.role || 'worker']?.labelAr}
                  </div>
                  <div className="text-slate-600">
                    الوسوم: {(acc.tags ?? []).length > 0 ? acc.tags!.join(' · ') : 'لا توجد وسوم'}
                  </div>
                </div>
              </div>

              {/* B4: DC & Geo-Match 3-State Card */}
              {(() => {
                const geoMatch = evaluateDcProxyGeoMatch(
                  acc.dcId,
                  proxyLabel?.country || null,
                  acc.residentialProxyMode
                );
                return (
                  <div className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${geoMatch.badgeClass}`}>
                    <div className="space-y-0.5">
                      <div className="font-bold flex items-center gap-1.5">
                        <span>{geoMatch.icon}</span>
                        <span>
                          مطابقة مركز البيانات DC{geoMatch.dcId ?? '؟'} والبروكسي: {geoMatch.labelAr}
                        </span>
                      </div>
                      <div className="opacity-90">{geoMatch.recommendationAr}</div>
                    </div>
                    {geoMatch.status === 'mismatch' && !acc.residentialProxyMode && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleReplaceDeadProxy}
                        className="min-h-[30px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold shrink-0"
                      >
                        تغيير البروكسي
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Linked Warming Plan Control Card */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Flame className="w-4 h-4 text-indigo-700" />
                      <span>ربط وإدارة خطة التسخين (Warming Link)</span>
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {linkedWarmingPlan
                        ? `الخطة النشطة: ${linkedWarmingPlan.planType} · اليوم ${linkedWarmingPlan.currentDay} من ${linkedWarmingPlan.totalDays} (${linkedWarmingPlan.isCompleted ? 'مكتملة' : 'قيد التنفيذ'})`
                        : 'لا توجد خطة تسخين مخصصة مرتبطة حالياً بهذا الحساب.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="نوع خطة التسخين"
                      value={selectedPlanType}
                      onChange={(e) => setSelectedPlanType(e.target.value as WarmingPlanType)}
                      className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    >
                      <option value="14d">خطة 14 يوم</option>
                      <option value="21d">خطة 21 يوم</option>
                      <option value="30d">خطة 30 يوم</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleWarmingAction('assign_plan', selectedPlanType)}
                      className="min-h-[34px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                    >
                      بدء / تعيين خطة
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleWarmingAction('pause')}
                      title="إيقاف مؤقت للتسخين"
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                    >
                      <Pause className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleWarmingAction('resume')}
                      title="استئناف التسخين"
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-emerald-700"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleWarmingAction('stop')}
                      title="إنهاء التسخين وتجهيز الحساب"
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                    >
                      <Square className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {linkedWarmingPlan && (
                  <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{
                        width: `${Math.min(100, Math.round((linkedWarmingPlan.currentDay / Math.max(1, linkedWarmingPlan.totalDays)) * 100))}%`,
                      }}
                    />
                  </div>
                )}
              </div>

              {/* @SpamBot Classification & Appeal */}
              <div className="p-4 rounded-xl border border-slate-200 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">تصنيف @SpamBot: {spamClass.labelAr}</div>
                    <div className="text-slate-600 mt-0.5">{spamClass.recommendedActionAr}</div>
                  </div>
                  {spamClass.canAppeal && acc.hasConnectedSession && (
                    <button
                      type="button"
                      onClick={() => setAppealOpen((v) => !v)}
                      className="min-h-[34px] px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold flex items-center gap-1.5"
                    >
                      <MessageCircleWarning className="w-3.5 h-3.5" />
                      <span>إرسال التماس @SpamBot</span>
                    </button>
                  )}
                </div>
                {appealOpen && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <textarea
                      rows={2}
                      value={appealText}
                      onChange={(e) => setAppealText(e.target.value)}
                      className="w-full p-2.5 rounded-lg border border-slate-300 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAppealOpen(false)}
                        className="min-h-[32px] px-3 rounded-lg border border-slate-200 text-slate-600"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleSpamAppeal}
                        className="min-h-[32px] px-4 rounded-lg bg-amber-800 hover:bg-amber-900 text-white font-semibold"
                      >
                        تأكيد الإرسال
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Profile Edit History & 1-Click Rollback */}
              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-600" />
                  <span>سجل تعديلات الملف الشخصي والتراجع السريع</span>
                </div>
                {profileHistory.length === 0 ? (
                  <div className="p-4 text-center text-slate-500">
                    لا توجد نسخ سابقة مسجلة. يتم حفظ نسخة تلقائياً قبل كل تعديل للملف الشخصي.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-44 overflow-y-auto">
                    {profileHistory.map((h) => (
                      <div key={h.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {[h.firstName, h.lastName].filter(Boolean).join(' ') || 'بدون اسم'}{' '}
                            {h.username && <span className="font-mono-tabular text-sky-700" dir="ltr">@{h.username}</span>}
                          </div>
                          <div className="text-slate-500 truncate">
                            {h.bio || 'بدون نبذة'} ·{' '}
                            <span className="font-mono-tabular" dir="ltr">
                              {h.createdAt.slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>
                        </div>
                        {confirmRollbackId === h.id ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleProfileRollback(h.id)}
                              className="min-h-[30px] px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => setConfirmRollbackId(null)}
                              className="min-h-[30px] px-2 rounded-md border border-slate-200 text-slate-600"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setConfirmRollbackId(h.id)}
                            className="min-h-[30px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-1 shrink-0"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>استرجاع</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Channels (highlighting unread) */}
          {tab === 'channels' && (
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {(!details || details.channels.length === 0) ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {acc.hasConnectedSession
                    ? 'لم يتم العثور على قنوات أو مجموعات مشتركة.'
                    : 'يتطلب عرض القنوات جلسة MTProto متصلة.'}
                </div>
              ) : (
                details.channels.map((ch) => (
                  <div
                    key={ch.id}
                    className={`p-3 flex items-center justify-between gap-2 text-xs ${
                      ch.unreadCount > 0 ? 'bg-sky-50/70' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{ch.title}</div>
                      <div className="text-slate-500 font-mono-tabular" dir="ltr">
                        {ch.username || ch.id} · {ch.isChannel ? 'قناة' : 'مجموعة'}
                        {ch.participantsCount ? ` · ${ch.participantsCount} عضو` : ''}
                      </div>
                    </div>
                    {ch.unreadCount > 0 && (
                      <span className="font-mono-tabular font-bold text-sky-700 shrink-0">
                        {ch.unreadCount} غير مقروءة
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 3: Activity Logs */}
          {tab === 'activity' && (
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {(!details || details.logs.length === 0) ? (
                <div className="p-6 text-center text-xs text-slate-500">لا توجد أحداث مسجلة لهذا الحساب بعد.</div>
              ) : (
                details.logs.map((log) => (
                  <div key={log.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{log.actionTaken}</div>
                      <div className="text-slate-500">{log.scenario}</div>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0" dir="ltr">
                      {log.timestamp.slice(0, 19).replace('T', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 4: Actions Stats */}
          {tab === 'actions' && details && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">إجمالي الدعوات</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-1">
                  {details.actionStats.totalInvites}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">إجمالي الرسائل (DM)</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-1">
                  {details.actionStats.totalDms}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">إجمالي الانضمامات</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-1">
                  {details.actionStats.totalJoins}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">التعليقات والتفاعل</div>
                <div className="text-xl font-bold font-mono-tabular text-slate-900 mt-1">
                  {details.actionStats.totalComments}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">عدد التوقفات والقيود</div>
                <div className="text-xl font-bold font-mono-tabular text-rose-700 mt-1">
                  {details.actionStats.stopsCount}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200">
                <div className="text-slate-500">أكثر وحدة استخداماً</div>
                <div className="text-sm font-bold text-sky-700 mt-2">{details.actionStats.topModule}</div>
              </div>
            </div>
          )}

          {/* Tab 5: Chats (Read-only Preview) */}
          {tab === 'chats' && (
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {(!details || details.dialogs.length === 0) ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {acc.hasConnectedSession ? 'لا توجد محادثات حديثة.' : 'يتطلب قراءة المحادثات جلسة متصلة.'}
                </div>
              ) : (
                details.dialogs.map((d) => (
                  <div key={d.id} className="p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{d.title}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        {d.unreadCount > 0 ? `${d.unreadCount} غير مقروءة` : d.kind}
                      </span>
                    </div>
                    <p className="text-slate-600 truncate">{d.lastMessage || '—'}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab 6: Active Telegram Sessions */}
          {tab === 'sessions' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-600">
                  الجلسات المتصلة على هذا الحساب في تيليغرام
                </span>
                {confirmTerminateHash === '__ALL__' ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleTerminateSession()}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold"
                    >
                      تأكيد إنهاء الكل
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmTerminateHash(null)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-slate-600 text-xs"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyAction || !acc.hasConnectedSession}
                    onClick={() => setConfirmTerminateHash('__ALL__')}
                    className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>إنهاء كافة الجلسات الأخرى</span>
                  </button>
                )}
              </div>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                {(!details || details.sessions.length === 0) ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    لا توجد جلسات نشطة مسجلة أو الحساب غير متصل.
                  </div>
                ) : (
                  details.sessions.map((s) => (
                    <div key={s.hash} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                          <span>
                            {s.deviceModel} · {s.appName} {s.appVersion}
                          </span>
                          {s.isCurrent ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                              هذه الأداة
                            </span>
                          ) : s.isUnknownSuspicious ? (
                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                              مشبوه
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                              معروف
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 font-mono-tabular" dir="ltr">
                          {s.platform} · IP {s.ip} · {s.country} · آخر نشاط {s.dateActive.slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                      {!s.isCurrent &&
                        (confirmTerminateHash === s.hash ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleTerminateSession(s.hash)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => setConfirmTerminateHash(null)}
                              className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-xs"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setConfirmTerminateHash(s.hash)}
                            className="min-h-[34px] px-3 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold shrink-0"
                          >
                            إنهاء
                          </button>
                        ))}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 7: Privacy */}
          {tab === 'privacy' && privacyDraft && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PRIVACY_LABELS.map((item) => (
                  <div key={item.key} className="p-3 rounded-xl border border-slate-200 space-y-1.5">
                    <label htmlFor={`card-priv-${item.key}`} className="block text-xs font-semibold text-slate-800">
                      {item.label}
                    </label>
                    <select
                      id={`card-priv-${item.key}`}
                      value={privacyDraft[item.key]}
                      onChange={(e) =>
                        setPrivacyDraft({
                          ...privacyDraft,
                          [item.key]: e.target.value as AccountPrivacySettings['phoneNumber'],
                        })
                      }
                      className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      <option value="everybody">الجميع (Everybody)</option>
                      <option value="contacts">جهات الاتصال فقط (Contacts)</option>
                      <option value="nobody">لا أحد (Nobody)</option>
                    </select>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busyAction || !acc.hasConnectedSession}
                  onClick={handleSavePrivacy}
                  className="min-h-[40px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {busyAction ? 'جاري الحفظ...' : 'حفظ إعدادات الخصوصية إلى تيليغرام'}
                </button>
              </div>
            </div>
          )}

          {/* Tab 8: Limits & Health Factors */}
          {tab === 'limits' && details && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200">
                  <div className="text-slate-500">حصة الإضافات اليومية</div>
                  <div className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                    {acc.dailyAddsUsed} / {acc.dailyAddsCap}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200">
                  <div className="text-slate-500">حصة الرسائل (DM) اليومية</div>
                  <div className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                    {acc.dailyDmsUsed} / {acc.dailyDmsCap ?? 25}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200">
                  <div className="text-slate-500">حصة الانضمام اليومية</div>
                  <div className="text-lg font-bold font-mono-tabular text-slate-900 mt-1">
                    {acc.dailyJoinsUsed ?? 0} / {acc.dailyJoinsCap ?? 15}
                  </div>
                </div>
              </div>

              {(() => {
                const activeBreakdown =
                  showHealthDiff && details.deepHealthBreakdown
                    ? details.deepHealthBreakdown
                    : details.healthBreakdown;
                const tier = getHealthTier(activeBreakdown.healthScore);
                const deepDelta = details.deepHealthBreakdown
                  ? details.deepHealthBreakdown.healthScore - details.healthBreakdown.healthScore
                  : 0;
                const prodCheck = isProductionEligibleAfterHealthCheck({
                  state: acc.state,
                  warmingHours: acc.warmingHours,
                  healthScore: activeBreakdown.healthScore,
                });
                const totalAbs = activeBreakdown.factors.reduce((sum, f) => sum + Math.abs(f.delta), 0) || 1;
                return (
                  <>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                            <span>{activeBreakdown.hourlyStageLabelAr}</span>
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${tier.badgeClass}`}>
                              {tier.labelAr} ({tier.range})
                            </span>
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            مؤقت FloodWait الحالي:{' '}
                            <span className="font-mono-tabular">{acc.floodWaitSeconds}ث</span> · حوادث 24 ساعة:{' '}
                            <span className="font-mono-tabular">{acc.floodWaitEvents24h ?? 0}</span>
                          </div>
                        </div>
                        <div className="text-left">
                          <div className="text-sm font-bold font-mono-tabular text-slate-900">
                            ثقة {activeBreakdown.healthScore}% · مخاطرة {activeBreakdown.riskScore}%
                          </div>
                          {details.deepHealthBreakdown && (
                            <button
                              type="button"
                              onClick={() => setShowHealthDiff((v) => !v)}
                              className="text-[11px] text-sky-700 hover:underline font-semibold"
                            >
                              {showHealthDiff
                                ? 'عرض الحساب الأساسي فقط'
                                : `معاينة الفرق (الفحص العميق: ${deepDelta >= 0 ? `+${deepDelta}` : deepDelta})`}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* B5: Visual contribution bar */}
                      <div className="w-full h-3 rounded-full bg-slate-200 overflow-hidden flex" title="توزيع مساهمة العوامل">
                        {activeBreakdown.factors.map((f, idx) => (
                          <div
                            key={idx}
                            title={`${f.labelAr}: ${f.delta >= 0 ? `+${f.delta}` : f.delta}`}
                            style={{ width: `${Math.max(2, Math.round((Math.abs(f.delta) / totalAbs) * 100))}%` }}
                            className={f.delta >= 0 ? 'bg-emerald-500 border-l border-white/50' : 'bg-rose-500 border-l border-white/50'}
                          />
                        ))}
                      </div>

                      {/* Conflict #4: warming guard notice */}
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] ${
                          prodCheck.warmingGuarded
                            ? 'bg-amber-50 border-amber-200 text-amber-900 font-semibold'
                            : prodCheck.eligible
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        {prodCheck.reasonAr}
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
                      <div className="px-3.5 py-2 bg-slate-50 font-semibold text-slate-700">
                        {showHealthDiff
                          ? 'العوامل المؤثرة (بما فيها المجموعات وجهات الاتصال والنشاط الحديث)'
                          : 'العوامل المؤثرة على درجة الثقة والمخاطرة'}
                      </div>
                      {activeBreakdown.factors.map((f, idx) => (
                        <div key={idx} className="px-3.5 py-2 flex items-center justify-between">
                          <span className="text-slate-800">{f.labelAr}</span>
                          <span
                            className={`font-mono-tabular font-bold ${
                              f.delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {f.delta >= 0 ? `+${f.delta}` : f.delta}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}

              {/* B7: Per-Account Overrides (synced to overrides_json & custom_window_json) */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="font-bold text-slate-900">التخصيصات الفردية لهذا الحساب (Per-Account Overrides)</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-slate-600 mb-1">حد السحب الخاص</label>
                    <input
                      type="number"
                      placeholder="عام"
                      value={ovrScrape}
                      onChange={(e) => setOvrScrape(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">أقل تأخير (ث)</label>
                    <input
                      type="number"
                      placeholder="عام"
                      value={ovrMinDelay}
                      onChange={(e) => setOvrMinDelay(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">أعلى تأخير (ث)</label>
                    <input
                      type="number"
                      placeholder="عام"
                      value={ovrMaxDelay}
                      onChange={(e) => setOvrMaxDelay(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">أولوية التدوير</label>
                    <input
                      type="number"
                      placeholder="0"
                      value={ovrPriority}
                      onChange={(e) => setOvrPriority(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">سقف إضافة يومي خاص</label>
                    <input
                      type="number"
                      placeholder={String(acc.dailyAddsCap)}
                      value={ovrDailyAdds}
                      onChange={(e) => setOvrDailyAdds(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">المنطقة الزمنية للنافذة</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={ovrWinTz}
                      onChange={(e) => setOvrWinTz(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">بداية النافذة الخاصة</label>
                    <input
                      type="time"
                      value={ovrWinStart}
                      onChange={(e) => setOvrWinStart(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">نهاية النافذة الخاصة</label>
                    <input
                      type="time"
                      value={ovrWinEnd}
                      onChange={(e) => setOvrWinEnd(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {([
                    { k: 'scraper' as const, label: 'السحب' },
                    { k: 'adder' as const, label: 'الإضافة' },
                    { k: 'dm' as const, label: 'DM' },
                    { k: 'warming' as const, label: 'التسخين' },
                  ]).map((m) => (
                    <label key={m.k} className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={ovrMods[m.k]}
                        onChange={(e) => setOvrMods({ ...ovrMods, [m.k]: e.target.checked })}
                      />
                      <span>{m.label}</span>
                    </label>
                  ))}
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      setErr('');
                      setNotice('');
                      try {
                        const overrides = {
                          scrapeLimit: ovrScrape ? Number(ovrScrape) : null,
                          minDelaySec: ovrMinDelay ? Number(ovrMinDelay) : null,
                          maxDelaySec: ovrMaxDelay ? Number(ovrMaxDelay) : null,
                          rotationPriority: ovrPriority ? Number(ovrPriority) : null,
                          dailyAddsCapOverride: ovrDailyAdds ? Number(ovrDailyAdds) : null,
                          eligibleModules: ovrMods,
                          customWindow:
                            ovrWinStart && ovrWinEnd
                              ? { startHour: ovrWinStart, endHour: ovrWinEnd, timezone: ovrWinTz || 'Asia/Riyadh' }
                              : null,
                        };
                        const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/overrides`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ overrides }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok) throw new Error(data.error || 'تعذر حفظ التخصيصات.');
                        setNotice('تم حفظ التخصيصات الفردية ومزامنة نافذة العمل الخاصة.');
                        await onRefreshState();
                        await loadDetails(acc.id);
                      } catch (e) {
                        setErr(e instanceof Error ? e.message : 'فشل حفظ التخصيصات.');
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="min-h-[36px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                  >
                    حفظ التخصيصات الفردية
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
