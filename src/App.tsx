import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { MobileBottomNav } from './components/MobileBottomNav';
import { SidebarNav } from './components/SidebarNav';
import { TopCommandBar } from './components/TopCommandBar';
import { CommandCenterView } from './components/modules/CommandCenterView';
import { OperatorAuthModal } from './components/modules/OperatorAuthModal';

function isDynamicImportError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(
    msg
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      if (isDynamicImportError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return await factory();
      }
      throw err;
    }
  });
}

const AccountVaultView = lazyWithRetry(() => import('./components/modules/AccountVaultView').then((m) => ({ default: m.AccountVaultView })));
const AdderEngineView = lazyWithRetry(() => import('./components/modules/AdderEngineView').then((m) => ({ default: m.AdderEngineView })));
const AnalyticsView = lazyWithRetry(() => import('./components/modules/AnalyticsView').then((m) => ({ default: m.AnalyticsView })));
const AudienceLabView = lazyWithRetry(() => import('./components/modules/AudienceLabView').then((m) => ({ default: m.AudienceLabView })));
const GrowthBoostView = lazyWithRetry(() => import('./components/modules/GrowthBoostView').then((m) => ({ default: m.GrowthBoostView })));
const InfrastructureView = lazyWithRetry(() => import('./components/modules/InfrastructureView').then((m) => ({ default: m.InfrastructureView })));
const OutreachInboxView = lazyWithRetry(() => import('./components/modules/OutreachInboxView').then((m) => ({ default: m.OutreachInboxView })));
const PlatformView = lazyWithRetry(() => import('./components/modules/PlatformView').then((m) => ({ default: m.PlatformView })));
const WarmerAndScraperView = lazyWithRetry(() => import('./components/modules/WarmerAndScraperView').then((m) => ({ default: m.WarmerAndScraperView })));
const BatchCreatorPanel = lazyWithRetry(() => import('./components/modules/ops/BatchCreatorPanel').then((m) => ({ default: m.BatchCreatorPanel })));
const PlatformIntegrationsPanel = lazyWithRetry(() => import('./components/modules/ops/PlatformIntegrationsPanel').then((m) => ({ default: m.PlatformIntegrationsPanel })));
const AdminInvitePanel = lazyWithRetry(() => import('./components/modules/suite/AdminInvitePanel').then((m) => ({ default: m.AdminInvitePanel })));
const MediaTemplatesPanel = lazyWithRetry(() => import('./components/modules/suite/MediaTemplatesPanel').then((m) => ({ default: m.MediaTemplatesPanel })));
const StoriesClonerPanel = lazyWithRetry(() => import('./components/modules/suite/StoriesClonerPanel').then((m) => ({ default: m.StoriesClonerPanel })));
const ClonerMirrorPanel = lazyWithRetry(() => import('./components/modules/suite/ClonerMirrorPanel').then((m) => ({ default: m.ClonerMirrorPanel })));
import { MODULES, resolveModuleSelection } from './data/navigation';
import {
  apiFetch,
  buildEventsUrl,
  getActiveWorkspaceId,
  installApiFetchInterceptor,
  setActiveWorkspaceId,
  setOnAuthRequiredListener,
} from './lib/apiClient';
import type {
  AccountFolder,
  AccountPool,
  AccountProfileTemplate,
  AccountSavedView,
  AccountSecurityAlert,
  AccountsModuleSettings,
  AkModuleId,
  ApiKeyEntry,
  AudienceLead,
  AutoResponderRule,
  AutoWarmerConfig,
  BlacklistRule,
  BotTokenSummary,
  DailyStatEntry,
  DeviceFingerprintRecord,
  ExecutionMode,
  FollowUpRule,
  InboxThread,
  LiveTask,
  ModuleId,
  OperatorContextSummary,
  ProxyNode,
  RealTelemetry,
  RoleEligibilityMatrix,
  ScheduledPostEntry,
  SystemEventLog,
  TelegramAccount,
  WarmingPlanProgress,
  WorkSchedule,
  WorkspaceSummary,
} from './types/omni';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'حدث خطأ غير متوقع في عرض الوحدة.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-center space-y-3">
          <h2 className="text-base font-bold text-rose-900">تعذر عرض هذه الوحدة مؤقتاً</h2>
          <p className="text-xs text-rose-800">{this.state.message}</p>
          <button
            type="button"
            onClick={() => {
              if (isDynamicImportError(this.state.message)) {
                window.location.reload();
                return;
              }
              this.setState({ hasError: false, message: '' });
            }}
            className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold"
          >
            إعادة المحاولة
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

installApiFetchInterceptor();

interface ServerAppState {
  currentWorkspaceId?: string;
  encryptionKeyConfigured?: boolean;
  geminiConfigured?: boolean;
  workspaces?: WorkspaceSummary[];
  operatorContext?: OperatorContextSummary;
  executionMode: ExecutionMode;
  killSwitchTriggered: boolean;
  schedule: WorkSchedule;
  followUpRule: FollowUpRule;
  autoResponderRule: AutoResponderRule;
  autoWarmerConfig: AutoWarmerConfig;
  accounts: TelegramAccount[];
  accountFolders?: AccountFolder[];
  accountPools?: AccountPool[];
  accountRoleMatrix?: RoleEligibilityMatrix;
  accountSavedViews?: AccountSavedView[];
  accountSecurityAlerts?: AccountSecurityAlert[];
  accountProfileTemplates?: AccountProfileTemplate[];
  accountsModuleSettings?: AccountsModuleSettings;
  fingerprints?: DeviceFingerprintRecord[];
  warmingPlans?: WarmingPlanProgress[];
  apiKeys: ApiKeyEntry[];
  botTokens: BotTokenSummary[];
  proxies: ProxyNode[];
  leads: AudienceLead[];
  threads: InboxThread[];
  tasks: LiveTask[];
  logs: SystemEventLog[];
  blacklist: BlacklistRule[];
  dailyStats: DailyStatEntry[];
  scheduledPosts: ScheduledPostEntry[];
}

const EMPTY_SCHEDULE: WorkSchedule = {
  enabled: true,
  startHour: '09:00',
  endHour: '22:00',
  timezone: 'UTC',
  activeDays: ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'],
};

const EMPTY_FOLLOWUP: FollowUpRule = {
  enabled: false,
  delayHours: 24,
  message: '',
  steps: [],
};

const EMPTY_RESPONDER: AutoResponderRule = {
  enabled: false,
  promptContext: 'أجب بلباقة واحترافية ووضح تفاصيل الخدمة وساعات العمل.',
};

const EMPTY_WARMER: AutoWarmerConfig = {
  enabled: false,
  intervalMinutes: 30,
  channels: ['@telegram', '@durov'],
  reactEmoji: '👍',
  enableP2pAiChat: true,
  lastRunIso: null,
};

export default function App() {
  const [activeModule, setActiveModule] = useState<AkModuleId>('campaign_orchestrator');
  const [activeSubModule, setActiveSubModule] = useState<string>('overview');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [sseGeneration, setSseGeneration] = useState(0);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [telemetry, setTelemetry] = useState<RealTelemetry | null>(null);
  const [stagedLeadIds, setStagedLeadIds] = useState<string[] | null>(null);
  const [publishingSchedulerTab, setPublishingSchedulerTab] = useState<'posts' | 'hours'>('posts');

  const [state, setState] = useState<ServerAppState>({
    currentWorkspaceId: getActiveWorkspaceId(),
    workspaces: [],
    executionMode: 'balanced',
    killSwitchTriggered: false,
    schedule: EMPTY_SCHEDULE,
    followUpRule: EMPTY_FOLLOWUP,
    autoResponderRule: EMPTY_RESPONDER,
    autoWarmerConfig: EMPTY_WARMER,
    accounts: [],
    accountFolders: [],
    fingerprints: [],
    warmingPlans: [],
    apiKeys: [],
    botTokens: [],
    proxies: [],
    leads: [],
    threads: [],
    tasks: [],
    logs: [],
    blacklist: [],
    dailyStats: [],
    scheduledPosts: [],
  });

  const refreshState = useCallback(async () => {
    const res = await apiFetch('/api/state');
    if (res.status === 401) {
      const meRes = await apiFetch('/api/platform/auth/me');
      if (meRes.ok) {
        const meData = await meRes.json();
        setState((prev) => ({
          ...prev,
          workspaces: meData.workspaces ?? prev.workspaces,
          operatorContext: meData.operatorContext ?? prev.operatorContext,
        }));
      }
      setAuthModalOpen(true);
      return;
    }
    if (!res.ok) throw new Error('تعذر تحميل البيانات من الخادم.');
    const data = (await res.json()) as ServerAppState;
    if (data.currentWorkspaceId) {
      setActiveWorkspaceId(data.currentWorkspaceId);
    }
    setLoadError('');
    setState(data);
  }, []);

  const refreshTelemetry = useCallback(async () => {
    try {
      const res = await apiFetch('/api/telemetry');
      if (res.ok) {
        const data = (await res.json()) as RealTelemetry;
        setTelemetry(data);
      }
    } catch {
      // ignore transient network glitches during polling
    }
  }, []);

  useEffect(() => {
    setOnAuthRequiredListener(() => setAuthModalOpen(true));
    return () => setOnAuthRequiredListener(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await refreshState();
      } catch (err) {
        if (active) setLoadError(err instanceof Error ? err.message : 'فشل الاتصال بقاعدة البيانات.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    void refreshTelemetry();

    const poll = setInterval(() => {
      void refreshTelemetry();
    }, 15000);

    let es: EventSource | null = null;
    let sseTimer: ReturnType<typeof setTimeout> | null = null;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource(buildEventsUrl());
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type?: string };
          if (msg.type === 'state_updated') {
            if (sseTimer) clearTimeout(sseTimer);
            sseTimer = setTimeout(() => {
              void refreshState().catch(() => {});
            }, 300);
          }
        } catch {
          // ignore malformed event payload
        }
      };
    }

    return () => {
      active = false;
      clearInterval(poll);
      if (sseTimer) clearTimeout(sseTimer);
      es?.close();
    };
  }, [refreshState, refreshTelemetry, sseGeneration]);

  const currentMod = MODULES.find((m) => m.id === activeModule) ?? MODULES[0];
  const currentSub = currentMod.subModules.find((s) => s.id === activeSubModule) ?? currentMod.subModules[0];
  const runningTasksCount = state.tasks.filter((t) => t.status === 'running' || t.status === 'scheduled_sleep').length;
  const dmFallbackCount = state.leads.filter((l) => l.inDmFallbackQueue).length;

  useEffect(() => {
    if (runningTasksCount === 0) return;
    const fastPoll = setInterval(() => {
      void refreshState().catch(() => {});
    }, 4000);
    return () => clearInterval(fastPoll);
  }, [runningTasksCount, refreshState]);

  const handleSelectNavigation = (modId: ModuleId, subId: string) => {
    const resolved = resolveModuleSelection(modId, subId);
    setActiveModule(resolved.moduleId);
    setActiveSubModule(resolved.subModuleId);
  };

  const handleSubModuleChangeWithinView = (legacyOrigin: ModuleId, nextSubId: string) => {
    if (activeModule === 'creation_tools' && (nextSubId === 'group-cloner' || nextSubId === 'converter')) {
      setActiveSubModule(nextSubId);
      return;
    }
    if (activeModule === 'adder' && (nextSubId === 'campaign-builder' || nextSubId === 'rotation' || nextSubId === 'group-cloner' || nextSubId === 'auto-join-leave')) {
      setActiveSubModule(nextSubId);
      return;
    }
    handleSelectNavigation(legacyOrigin, nextSubId);
  };

  const formatActionError = (err: unknown, fallback: string): string => {
    if (err instanceof TypeError || (err instanceof Error && /failed to fetch|networkerror|load failed/i.test(err.message))) {
      return 'تعذر الاتصال بالخادم حالياً. يرجى المحاولة مرة أخرى خلال لحظات.';
    }
    return err instanceof Error && err.message ? err.message : fallback;
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    setActionError('');
    setActiveWorkspaceId(workspaceId);
    setSseGeneration((g) => g + 1);
    try {
      await refreshState();
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر تبديل مساحة العمل.'));
    }
  };

  const handleChangeMode = async (mode: ExecutionMode) => {
    setActionError('');
    try {
      const res = await apiFetch('/api/settings/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
        retryOnNetworkError: true,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر تغيير وضع التشغيل.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر تغيير وضع التشغيل.'));
    }
  };

  const handleTriggerKillSwitch = async () => {
    setActionError('');
    try {
      const res = await apiFetch('/api/tasks/kill-switch', { method: 'POST', retryOnNetworkError: true });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر تفعيل الإيقاف الطارئ.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر تفعيل الإيقاف الطارئ.'));
    }
  };

  const handleResumeAll = async () => {
    setActionError('');
    try {
      const res = await apiFetch('/api/tasks/resume', { method: 'POST', retryOnNetworkError: true });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر استئناف العمليات.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر استئناف العمليات.'));
    }
  };

  const handleToggleTask = async (taskId: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/tasks/${taskId}/toggle`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر تحديث حالة المهمة.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر تحديث حالة المهمة.'));
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر حذف المهمة.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر حذف المهمة.'));
    }
  };

  const handleClearLogs = async () => {
    setActionError('');
    try {
      const res = await apiFetch('/api/logs', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر مسح السجلات.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر مسح السجلات.'));
    }
  };

  const handleReleaseQuarantine = async (accountId: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/accounts/${accountId}/release-quarantine`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر فك الحجر عن الحساب.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر فك الحجر عن الحساب.'));
    }
  };

  const handleAddApiKey = async (
    apiId: string,
    apiHash: string,
    appTitle: string,
    boundProxyId: string | null
  ) => {
    const res = await apiFetch('/api/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiId, apiHash, appTitle, boundProxyId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'تعذر حفظ مفتاح API.');
    if (data.state) setState(data.state);
  };

  const handleDeleteApiKey = async (id: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/api-keys/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر حذف مفتاح API.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر حذف مفتاح API.'));
    }
  };

  const handleAddBotToken = async (token: string) => {
    const res = await apiFetch('/api/bots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل التحقق من توكن البوت.');
    if (data.state) setState(data.state);
  };

  const handleDeleteBotToken = async (id: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/bots/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر حذف البوت.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر حذف البوت.'));
    }
  };

  const handleDeleteAccount = async (id: string) => {
    setActionError('');
    try {
      const res = await apiFetch(`/api/accounts/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'تعذر حذف الحساب.');
        return;
      }
      if (data.state) setState(data.state);
    } catch (err) {
      setActionError(formatActionError(err, 'تعذر حذف الحساب.'));
    }
  };

  const handleCheckSpamBot = async (accountId: string) => {
    const res = await apiFetch(`/api/accounts/${accountId}/spambot`, { method: 'POST' });
    const data = await res.json();
    if (data.state) setState(data.state);
    if (!res.ok) throw new Error(data.error || 'تعذر فحص @SpamBot.');
  };

  const renderCommandCenter = (subId: string, embedded = false) => (
    <CommandCenterView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('command', sub)}
      embedded={embedded}
      accounts={state.accounts}
      botTokens={state.botTokens}
      proxies={state.proxies}
      tasks={state.tasks}
      logs={state.logs}
      dailyStats={state.dailyStats}
      dmFallbackCount={dmFallbackCount}
      telemetry={telemetry}
      onRefreshTelemetry={refreshTelemetry}
      onToggleTask={handleToggleTask}
      onDeleteTask={handleDeleteTask}
      onClearLogs={handleClearLogs}
      onRecoverAccount={handleReleaseQuarantine}
      onGoToVault={() => handleSelectNavigation('accounts_hub', 'sessions')}
      onNavigateTarget={(mod, sub) => handleSelectNavigation(mod, sub)}
    />
  );

  const renderAccountVault = (subId: string) => (
    <AccountVaultView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('accounts_hub', sub)}
      accounts={state.accounts}
      accountFolders={state.accountFolders ?? []}
      accountPools={state.accountPools ?? []}
      accountRoleMatrix={state.accountRoleMatrix}
      accountSavedViews={state.accountSavedViews ?? []}
      accountSecurityAlerts={state.accountSecurityAlerts ?? []}
      accountProfileTemplates={state.accountProfileTemplates ?? []}
      accountsModuleSettings={state.accountsModuleSettings}
      warmingPlans={state.warmingPlans ?? []}
      logs={state.logs}
      fingerprints={state.fingerprints ?? []}
      apiKeys={state.apiKeys}
      botTokens={state.botTokens}
      proxies={state.proxies}
      onRefreshState={refreshState}
      onAddApiKey={handleAddApiKey}
      onDeleteApiKey={handleDeleteApiKey}
      onAddBotToken={handleAddBotToken}
      onDeleteBotToken={handleDeleteBotToken}
      onDeleteAccount={handleDeleteAccount}
      onCheckSpamBot={handleCheckSpamBot}
      onReleaseQuarantine={handleReleaseQuarantine}
      operatorContext={state.operatorContext}
    />
  );

  const renderInfrastructure = (subId: string, embedded = false) => (
    <InfrastructureView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('infrastructure', sub)}
      proxies={state.proxies}
      accounts={state.accounts}
      apiKeys={state.apiKeys}
      encryptionKeyConfigured={state.encryptionKeyConfigured !== false}
      blacklist={state.blacklist}
      schedule={state.schedule}
      onRefreshState={refreshState}
      embedded={embedded}
    />
  );

  const renderAdderEngine = (subId: string) => (
    <AdderEngineView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('adder', sub)}
      accounts={state.accounts}
      botTokens={state.botTokens}
      leads={state.leads}
      tasks={state.tasks}
      stagedLeadIds={stagedLeadIds}
      onClearStagedLeads={() => setStagedLeadIds(null)}
      onToggleTask={handleToggleTask}
      onDeleteTask={handleDeleteTask}
      onRefreshState={refreshState}
      onGoToVault={() => handleSelectNavigation('accounts_hub', 'sessions')}
    />
  );

  const renderOutreach = (subId: string) => (
    <OutreachInboxView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('outreach', sub)}
      accounts={state.accounts}
      botTokens={state.botTokens}
      leads={state.leads}
      threads={state.threads}
      followUpRule={state.followUpRule}
      autoResponderRule={state.autoResponderRule}
      stagedLeadIds={stagedLeadIds}
      onClearStagedLeads={() => setStagedLeadIds(null)}
      onRefreshState={refreshState}
    />
  );

  const renderGrowth = (subId: string, focusSection: 'all' | 'scheduler' | 'boost' = 'all') => (
    <GrowthBoostView
      subModule={subId}
      onChangeSubModule={(sub) => handleSubModuleChangeWithinView('growth', sub)}
      accounts={state.accounts}
      botTokens={state.botTokens}
      tasks={state.tasks}
      scheduledPosts={state.scheduledPosts}
      onRefreshState={refreshState}
      onGoToVault={() => handleSelectNavigation('accounts_hub', 'converter')}
      focusSection={focusSection}
    />
  );

  const isAuthLocked = Boolean(state.operatorContext?.authRequired && !state.operatorContext?.authenticated);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex overflow-x-hidden">
      <SidebarNav
        activeModule={activeModule}
        activeSubModule={currentSub.id}
        onSelect={handleSelectNavigation}
        mobileDrawerOpen={mobileDrawerOpen}
        onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        executionMode={state.executionMode}
        onChangeMode={handleChangeMode}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopCommandBar
          moduleTitle={currentMod.title}
          subModuleTitle={currentSub.label}
          activeWorkers={telemetry?.activeWorkers ?? runningTasksCount}
          maxWorkers={telemetry?.maxWorkers ?? 16}
          memoryMb={telemetry ? telemetry.memoryMb : null}
          pingMs={telemetry ? telemetry.avgPingMs : null}
          executionMode={state.executionMode}
          onChangeMode={handleChangeMode}
          hasRunningTasks={
            runningTasksCount > 0 ||
            Boolean(state.autoWarmerConfig?.enabled) ||
            (state.warmingPlans ?? []).some((p) => !p.isCompleted && !p.isPaused)
          }
          killSwitchTriggered={state.killSwitchTriggered}
          onTriggerKillSwitch={handleTriggerKillSwitch}
          onResumeAll={handleResumeAll}
          onOpenMobileMenu={() => setMobileDrawerOpen(true)}
          workspaces={state.workspaces ?? []}
          currentWorkspaceId={state.currentWorkspaceId || getActiveWorkspaceId()}
          onSwitchWorkspace={handleSwitchWorkspace}
          operatorContext={state.operatorContext}
          onOpenAuthModal={() => setAuthModalOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-20 lg:pb-10 max-w-7xl w-full mx-auto">
          {actionError && (
            <div
              role="alert"
              className="mb-4 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-sm text-rose-800 flex items-center justify-between gap-3"
            >
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError('')}
                className="text-xs font-semibold text-rose-700 hover:text-rose-900 shrink-0"
              >
                إغلاق
              </button>
            </div>
          )}
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
              جاري تحميل قاعدة البيانات...
            </div>
          ) : isAuthLocked ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-900">بوابة الدخول الإلزامية مفعّلة على هذه المنصة</p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold"
              >
                فتح نافذة تسجيل الدخول
              </button>
            </div>
          ) : loadError ? (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-sm text-rose-800">{loadError}</div>
          ) : (
            <AppErrorBoundary>
              <Suspense
                fallback={
                  <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
                    جاري تحميل الوحدة...
                  </div>
                }
              >
              {activeModule === 'accounts_hub' && renderAccountVault(currentSub.id)}

              {activeModule === 'proxies_hub' && renderInfrastructure('proxies')}

              {(activeModule === 'warmer' || activeModule === 'scraper') && (
                <WarmerAndScraperView
                  mode={activeModule}
                  subModule={currentSub.id}
                  onChangeSubModule={setActiveSubModule}
                  accounts={state.accounts}
                  botTokens={state.botTokens}
                  leads={state.leads}
                  autoWarmerConfig={state.autoWarmerConfig}
                  warmingPlans={state.warmingPlans ?? []}
                  onRefreshState={refreshState}
                  onGoToVault={() => handleSelectNavigation('accounts_hub', 'sessions')}
                  onHandoffToModule={(target, payload) => {
                    if (payload?.leadIds && payload.leadIds.length > 0) {
                      setStagedLeadIds(payload.leadIds);
                    } else if (payload?.dbId) {
                      const ids = state.leads.filter((l) => l.dbId === payload.dbId).map((l) => l.id);
                      setStagedLeadIds(ids.length > 0 ? ids : null);
                    } else {
                      setStagedLeadIds(null);
                    }
                    if (target === 'adder') {
                      handleSelectNavigation('adder', 'campaign-builder');
                    } else {
                      handleSelectNavigation('messaging', 'dm-campaigns');
                    }
                  }}
                  geminiConfigured={state.geminiConfigured !== false}
                />
              )}

              {activeModule === 'health_protection' && (
                <div className="space-y-5">
                  <div className="flex flex-col gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900">4. الصحة والحماية</h1>
                      <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                        فحص قيود @SpamBot والاستئناف، خريطة صحة الحسابات، والقائمة السوداء الموحدة
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-100 rounded-xl w-fit">
                      {(MODULES.find((m) => m.id === 'health_protection')?.subModules ?? []).map((tab) => {
                        const active = currentSub.id === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveSubModule(tab.id)}
                            className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                              active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {tab.code} {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {currentSub.id === 'spambot'
                    ? renderAccountVault('spambot')
                    : currentSub.id === 'blacklist'
                    ? renderInfrastructure('blacklist', true)
                    : renderCommandCenter('health-map', true)}
                </div>
              )}

              {activeModule === 'audience' && (
                <AudienceLabView
                  subModule={currentSub.id}
                  onChangeSubModule={setActiveSubModule}
                  leads={state.leads}
                  accounts={state.accounts}
                  blacklist={state.blacklist}
                  onRefreshState={refreshState}
                  onLaunchCampaign={(ids, target) => {
                    setStagedLeadIds(ids);
                    if (target === 'outreach') {
                      handleSelectNavigation('messaging', 'dm-campaigns');
                    } else {
                      handleSelectNavigation('adder', 'campaign-builder');
                    }
                  }}
                />
              )}

              {activeModule === 'adder' &&
                (currentSub.id === 'auto-join-leave'
                  ? renderGrowth('auto-join-leave')
                  : currentSub.id === 'admin-invite'
                    ? <AdminInvitePanel accounts={state.accounts} />
                    : renderAdderEngine(currentSub.id))}

              {activeModule === 'messaging' &&
                (currentSub.id === 'media-notes'
                  ? <MediaTemplatesPanel accounts={state.accounts} />
                  : renderOutreach(currentSub.id))}

              {activeModule === 'publishing' &&
                (currentSub.id === 'scheduler' ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2 text-xs">
                      <span className="px-2 font-semibold text-slate-600">عرض 9.1:</span>
                      <button
                        type="button"
                        onClick={() => setPublishingSchedulerTab('posts')}
                        className={`min-h-[36px] px-3.5 rounded-lg font-semibold transition-colors ${
                          publishingSchedulerTab === 'posts'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        طابور المنشورات المجدولة
                      </button>
                      <button
                        type="button"
                        onClick={() => setPublishingSchedulerTab('hours')}
                        className={`min-h-[36px] px-3.5 rounded-lg font-semibold transition-colors ${
                          publishingSchedulerTab === 'hours'
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        ساعات العمل والنوافذ الزمنية
                      </button>
                    </div>
                    {publishingSchedulerTab === 'posts'
                      ? renderGrowth('views-reactions', 'scheduler')
                      : renderInfrastructure('scheduler', true)}
                  </div>
                ) : currentSub.id === 'stories-cloner' ? (
                  <StoriesClonerPanel accounts={state.accounts} />
                ) : (
                  renderGrowth('views-reactions', 'boost')
                ))}

              {activeModule === 'engagement' && renderGrowth('poll-voter')}

              {activeModule === 'creation_tools' &&
                (currentSub.id === 'converter' ? (
                  renderAccountVault('converter')
                ) : currentSub.id === 'batch-creator' ? (
                  <BatchCreatorPanel
                    accounts={state.accounts}
                    onGoToVault={() => handleSelectNavigation('accounts_hub', 'sessions')}
                    onRefreshState={refreshState}
                  />
                ) : (
                  <div className="space-y-6">
                    {renderAdderEngine('group-cloner')}
                    <ClonerMirrorPanel accounts={state.accounts} />
                  </div>
                ))}

              {activeModule === 'campaign_orchestrator' && renderCommandCenter(currentSub.id)}

              {activeModule === 'inbox' && renderOutreach('unified-inbox')}

              {activeModule === 'analytics' && (
                <AnalyticsView
                  subModule={currentSub.id}
                  onChangeSubModule={setActiveSubModule}
                  accounts={state.accounts}
                  leads={state.leads}
                  threads={state.threads}
                  tasks={state.tasks}
                  dailyStats={state.dailyStats}
                />
              )}

              {activeModule === 'platform' &&
                (currentSub.id === 'backup' || currentSub.id === 'system-settings' ? (
                  <>
                    {renderInfrastructure(currentSub.id)}
                    {currentSub.id === 'system-settings' && <PlatformIntegrationsPanel />}
                  </>
                ) : (
                  <PlatformView
                    subModule={currentSub.id}
                    onChangeSubModule={setActiveSubModule}
                    currentWorkspaceId={state.currentWorkspaceId || getActiveWorkspaceId()}
                    onSwitchWorkspace={handleSwitchWorkspace}
                    operatorContext={state.operatorContext}
                    accounts={state.accounts}
                    accountFolders={state.accountFolders ?? []}
                    onRefreshState={refreshState}
                  />
                ))}
              </Suspense>
            </AppErrorBoundary>
          )}
        </main>
      </div>

      <MobileBottomNav
        activeModule={activeModule}
        onSelectModule={handleSelectNavigation}
        onOpenMore={() => setMobileDrawerOpen(true)}
      />

      <OperatorAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        operatorContext={state.operatorContext}
        onAuthChanged={async () => {
          setSseGeneration((g) => g + 1);
          await refreshState();
        }}
      />
    </div>
  );
}
