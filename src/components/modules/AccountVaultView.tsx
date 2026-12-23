import React, { useEffect, useState } from 'react';
import {
  BrushCleaning,
  Copy,
  Download,
  KeyRound,
  MessageCircleWarning,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ACCOUNT_STATE_META, MODULES } from '../../data/navigation';
import {
  DEFAULT_ACCOUNT_FILTERS,
  DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  type AccountAdvancedFilterOptions,
} from '../../engine/accountVaultLogic';
import { hasModuleAccess } from '../../engine/platformRbacLogic';
import { apiFetch } from '../../lib/apiClient';
import type {
  AccountContactEntry,
  AccountFolder,
  AccountPool,
  AccountProfileTemplate,
  AccountSavedView,
  AccountSecurityAlert,
  AccountsModuleSettings,
  ApiKeyEntry,
  BotTokenSummary,
  DeviceFingerprintRecord,
  OperatorContextSummary,
  ProxyNode,
  RoleEligibilityMatrix,
  SystemEventLog,
  TelegramAccount,
  WarmingPlanProgress,
} from '../../types/omni';
import { FingerprintsDbPanel } from './FingerprintsDbPanel';
import { SmsRegistrationPanel } from './SmsRegistrationPanel';
import { AccountCardDrawer } from './accounts/AccountCardDrawer';
import { AccountConverterBotsPanel } from './accounts/AccountConverterBotsPanel';
import { AccountImportModal, type ImportModalMode } from './accounts/AccountImportModal';
import { AccountJanitorModal } from './accounts/AccountJanitorModal';
import { AccountLogsSettingsPanel } from './accounts/AccountLogsSettingsPanel';
import { AccountProfileStudioPanel } from './accounts/AccountProfileStudioPanel';
import { AccountSecurityCheckerPanel } from './accounts/AccountSecurityCheckerPanel';
import { AccountsOverviewHeader } from './accounts/AccountsOverviewHeader';
import { AccountsTableExplorer } from './accounts/AccountsTableExplorer';

interface AccountVaultViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  accountFolders: AccountFolder[];
  accountPools?: AccountPool[];
  accountRoleMatrix?: RoleEligibilityMatrix;
  accountSavedViews?: AccountSavedView[];
  accountSecurityAlerts?: AccountSecurityAlert[];
  accountProfileTemplates?: AccountProfileTemplate[];
  accountsModuleSettings?: AccountsModuleSettings;
  warmingPlans?: WarmingPlanProgress[];
  logs?: SystemEventLog[];
  fingerprints: DeviceFingerprintRecord[];
  apiKeys: ApiKeyEntry[];
  botTokens: BotTokenSummary[];
  proxies: ProxyNode[];
  onRefreshState: () => Promise<void>;
  onAddApiKey: (apiId: string, apiHash: string, appTitle: string, boundProxyId: string | null) => Promise<void>;
  onDeleteApiKey: (id: string) => Promise<void>;
  onAddBotToken: (token: string) => Promise<void>;
  onDeleteBotToken: (id: string) => Promise<void>;
  onDeleteAccount: (id: string) => Promise<void>;
  onCheckSpamBot: (accountId: string) => Promise<void>;
  onReleaseQuarantine: (accountId: string) => Promise<void>;
  operatorContext?: OperatorContextSummary;
}

function formatRemainingQuarantine(iso: string | null): string | null {
  if (!iso) return null;
  const diffMs = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'جاهز لفك الحجر';
  const totalMin = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `ينتهي بعد ${hours}س ${mins}د`;
}

export const AccountVaultView: React.FC<AccountVaultViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  accountFolders,
  accountPools = [],
  accountRoleMatrix = DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  accountSavedViews = [],
  accountSecurityAlerts = [],
  accountProfileTemplates = [],
  accountsModuleSettings,
  warmingPlans = [],
  logs = [],
  fingerprints,
  apiKeys,
  botTokens,
  proxies,
  onRefreshState,
  onAddApiKey,
  onDeleteApiKey,
  onAddBotToken,
  onDeleteBotToken,
  onCheckSpamBot,
  onReleaseQuarantine,
  operatorContext,
}) => {
  const canWriteHealth = !operatorContext || hasModuleAccess(operatorContext, 'health_protection', 'write');
  // Overview Filters & Selection (shared across Accounts Hub sub-views)
  const [filters, setFilters] = useState<AccountAdvancedFilterOptions>(DEFAULT_ACCOUNT_FILTERS);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Import Wizard & Card Drawer
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialMode, setImportInitialMode] = useState<ImportModalMode>('phone');
  const [cardAccountId, setCardAccountId] = useState<string | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [janitorOpen, setJanitorOpen] = useState(false);

  // Account Contacts Modal (DB-18)
  const [contactsAcc, setContactsAcc] = useState<TelegramAccount | null>(null);
  const [contactsList, setContactsList] = useState<AccountContactEntry[]>([]);
  const [contactsImportText, setContactsImportText] = useState('');
  const [contactsBusy, setContactsBusy] = useState(false);
  const [contactsNotice, setContactsNotice] = useState('');
  const [contactsError, setContactsError] = useState('');

  // Export Session Bundle Modal
  const [exportBundle, setExportBundle] = useState<{
    phone: string;
    displayName: string;
    format: string;
    stringSession: string;
    jsonBundle: Record<string, unknown>;
  } | null>(null);
  const [exportCopied, setExportCopied] = useState(false);
  const [exportMasked, setExportMasked] = useState(true);
  const [exportCopyError, setExportCopyError] = useState('');
  const [confirmDeleteApiKeyId, setConfirmDeleteApiKeyId] = useState<string | null>(null);
  const [confirmDeleteContactId, setConfirmDeleteContactId] = useState<number | null>(null);

  // Real API Key Form
  const [apiIdInput, setApiIdInput] = useState('');
  const [apiHashInput, setApiHashInput] = useState('');
  const [apiTitleInput, setApiTitleInput] = useState('');
  const [apiProxyInput, setApiProxyInput] = useState('');
  const [apiKeyError, setApiKeyError] = useState('');

  // SpamBot status & Bulk Check & Appeal (for 4.1 Health & Protection route)
  const [spamBotBusyId, setSpamBotBusyId] = useState<string | null>(null);
  const [bulkCheckBusy, setBulkCheckBusy] = useState(false);
  const [bulkNextOffset, setBulkNextOffset] = useState<number>(0);
  const [bulkRemaining, setBulkRemaining] = useState<number>(0);
  const [bulkResults, setBulkResults] = useState<
    Array<{ accountId: string; phone: string; state?: string; status: 'ok' | 'error'; error?: string }>
  >([]);
  const [confirmReleaseId, setConfirmReleaseId] = useState<string | null>(null);
  const [spamBotNotice, setSpamBotNotice] = useState('');
  const [spamBotError, setSpamBotError] = useState('');
  const [appealAccId, setAppealAccId] = useState<string | null>(null);
  const [appealText, setAppealText] = useState(
    'Hello Telegram Team, I believe my account was restricted by mistake during normal personal conversations. Please review and restore my account.'
  );
  const [appealBusy, setAppealBusy] = useState(false);

  useEffect(() => {
    if (!exportBundle && !contactsAcc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (exportBundle) {
          setExportBundle(null);
          setExportCopied(false);
          setExportCopyError('');
          setExportMasked(true);
        } else if (contactsAcc && !contactsBusy) {
          setContactsAcc(null);
          setConfirmDeleteContactId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportBundle, contactsAcc, contactsBusy]);

  useEffect(() => {
    if (!exportBundle || exportMasked) return;
    const timer = window.setTimeout(() => setExportMasked(true), 30000);
    return () => window.clearTimeout(timer);
  }, [exportBundle, exportMasked]);

  const hubSubModules = MODULES.find((m) => m.id === 'accounts_hub')?.subModules ?? [];
  const cardAccount = cardAccountId ? accounts.find((a) => a.id === cardAccountId) ?? null : null;

  const handleOpenImport = (mode: ImportModalMode) => {
    setImportInitialMode(mode);
    setImportModalOpen(true);
  };

  const handleAuditUnknownSessions = async () => {
    setAuditBusy(true);
    setSpamBotError('');
    try {
      const res = await apiFetch('/api/accounts-hub/audit-unknown-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تدقيق الجلسات المجهولة.');
      await onRefreshState();
      setSpamBotNotice(`اكتمل تدقيق الجلسات المجهولة (${data.alertsCreated ?? 0} تنبيه جديد).`);
    } catch (err) {
      setSpamBotError(err instanceof Error ? err.message : 'تعذر تدقيق الجلسات المجهولة.');
    } finally {
      setAuditBusy(false);
    }
  };

  const handleOpenExportSession = async (accountId: string) => {
    setSpamBotError('');
    try {
      const res = await apiFetch(`/api/accounts/${accountId}/export-session`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تصدير الجلسة.');
      setExportCopied(false);
      setExportCopyError('');
      setExportMasked(true);
      setExportBundle(data);
    } catch (err) {
      setSpamBotError(err instanceof Error ? err.message : 'تعذر تصدير الجلسة.');
    }
  };

  const handleOpenContacts = async (acc: TelegramAccount) => {
    setContactsAcc(acc);
    setContactsList([]);
    setContactsNotice('');
    setContactsError('');
    setContactsImportText('');
    setContactsBusy(true);
    try {
      const res = await apiFetch(`/api/accounts/${acc.id}/contacts`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل جهات الاتصال.');
      setContactsList(data.contacts ?? []);
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'تعذر تحميل جهات الاتصال.');
    } finally {
      setContactsBusy(false);
    }
  };

  const handleSyncContacts = async () => {
    if (!contactsAcc) return;
    setContactsBusy(true);
    setContactsError('');
    setContactsNotice('');
    try {
      const res = await apiFetch(`/api/accounts/${contactsAcc.id}/contacts/sync`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر مزامنة جهات الاتصال.');
      setContactsList(data.contacts ?? []);
      setContactsNotice(`تمت مزامنة ${data.savedCount ?? 0} جهة اتصال من تيليغرام.`);
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'فشل مزامنة جهات الاتصال.');
    } finally {
      setContactsBusy(false);
    }
  };

  const handleImportContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactsAcc) return;
    setContactsBusy(true);
    setContactsError('');
    setContactsNotice('');
    try {
      const res = await apiFetch(`/api/accounts/${contactsAcc.id}/contacts/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: contactsImportText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر استيراد جهات الاتصال.');
      setContactsList(data.contacts ?? []);
      setContactsImportText('');
      setContactsNotice(`تم إرسال ${data.totalSubmitted ?? 0} رقم وإضافة ${data.importedCount ?? 0} جهة اتصال.`);
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'فشل استيراد جهات الاتصال.');
    } finally {
      setContactsBusy(false);
    }
  };

  const handleDeleteContact = async (contactId: number) => {
    if (!contactsAcc) return;
    setContactsError('');
    try {
      const res = await apiFetch(`/api/accounts/${contactsAcc.id}/contacts/${contactId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف جهة الاتصال.');
      setConfirmDeleteContactId(null);
      setContactsList(data.contacts ?? []);
      setContactsNotice('تم حذف جهة الاتصال بنجاح.');
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'تعذر حذف جهة الاتصال.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Header & 8 Sub-module Tabs */}
      {subModule !== 'spambot' && (
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">1. مركز الحسابات المتكامل</h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              إدارة شاملة للجلسات، الهوية والخصوصية، الفاحص الموحد والأمان 2FA، المجمعات والأدوار، المحوّل والبوتات، وبصمات الأجهزة
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-100 rounded-xl">
            {hubSubModules.map((tab) => {
              const active = subModule === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeSubModule(tab.id)}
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
      )}

      {/* 1.1 Overview & Accounts Table */}
      {subModule === 'sessions' && (
        <div className="space-y-5">
          {apiKeys.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>لتسجيل الدخول إلى تيليغرام، أضف أولاً API ID و API Hash من my.telegram.org في تبويب 1.5 مفاتيح API.</span>
              <button
                type="button"
                onClick={() => onChangeSubModule('api-gen')}
                className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold"
              >
                إضافة مفتاح API الآن
              </button>
            </div>
          )}

          {spamBotNotice && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
              <span>{spamBotNotice}</span>
              <button
                type="button"
                onClick={() => setSpamBotNotice('')}
                aria-label="إخفاء التنبيه"
                className="text-emerald-700 hover:text-emerald-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {spamBotError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2">
              <span>{spamBotError}</span>
              <button
                type="button"
                onClick={() => setSpamBotError('')}
                aria-label="إخفاء الخطأ"
                className="text-rose-700 hover:text-rose-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <AccountsOverviewHeader
            accounts={accounts}
            alerts={accountSecurityAlerts}
            activeCounterFilter={filters.counterFilter}
            onSelectCounterFilter={(counterFilter) => setFilters({ ...filters, counterFilter })}
            onOpenImportModal={handleOpenImport}
            onAuditUnknownSessions={handleAuditUnknownSessions}
            onRefreshState={onRefreshState}
            auditBusy={auditBusy}
          />

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setJanitorOpen(true)}
              className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
            >
              <BrushCleaning className="w-4 h-4 text-sky-700" />
              <span>منظّف الحسابات (Janitor)</span>
            </button>
          </div>

          <AccountJanitorModal
            open={janitorOpen}
            accounts={accounts}
            pools={accountPools}
            selectedIds={selectedIds}
            onClose={() => setJanitorOpen(false)}
            onRefreshState={onRefreshState}
          />

          <AccountsTableExplorer
            accounts={accounts}
            folders={accountFolders}
            pools={accountPools}
            proxies={proxies}
            savedViews={accountSavedViews}
            warmingPlans={warmingPlans}
            filters={filters}
            onChangeFilters={setFilters}
            selectedIds={selectedIds}
            onChangeSelectedIds={setSelectedIds}
            onOpenCard={(acc) => setCardAccountId(acc.id)}
            onOpenContacts={handleOpenContacts}
            onOpenExportSession={handleOpenExportSession}
            onNavigateSubModule={onChangeSubModule}
            onRefreshState={onRefreshState}
          />
        </div>
      )}

      {/* 1.2 Profile Studio & Privacy */}
      {subModule === 'profile-studio' && (
        <AccountProfileStudioPanel
          accounts={accounts}
          selectedIds={selectedIds}
          profileTemplates={accountProfileTemplates}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 1.3 Security, Checker & Pools */}
      {subModule === 'security-checker' && (
        <AccountSecurityCheckerPanel
          accounts={accounts}
          pools={accountPools}
          proxies={proxies}
          roleMatrix={accountRoleMatrix}
          selectedIds={selectedIds}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 1.4 Converter, Bots & Bulk Telegram Actions */}
      {subModule === 'converter' && (
        <AccountConverterBotsPanel
          accounts={accounts}
          selectedIds={selectedIds}
          folders={accountFolders}
          pools={accountPools}
          botTokens={botTokens}
          onAddBotToken={onAddBotToken}
          onDeleteBotToken={onDeleteBotToken}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 1.5 Real API Keys */}
      {subModule === 'api-gen' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setApiKeyError('');
              try {
                await onAddApiKey(apiIdInput, apiHashInput, apiTitleInput, apiProxyInput || null);
                setApiIdInput('');
                setApiHashInput('');
                setApiTitleInput('');
              } catch (err) {
                setApiKeyError(err instanceof Error ? err.message : 'تعذر حفظ مفاتيح API.');
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
          >
            <h2 className="text-base font-semibold text-slate-900">إضافة مفاتيح my.telegram.org الفعلية</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label htmlFor="real-api-id" className="block text-xs font-medium text-slate-700 mb-1">
                  API ID (رقمي)
                </label>
                <input
                  id="real-api-id"
                  type="text"
                  placeholder="24891032"
                  value={apiIdInput}
                  onChange={(e) => setApiIdInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label htmlFor="real-api-hash" className="block text-xs font-medium text-slate-700 mb-1">
                  API Hash
                </label>
                <input
                  id="real-api-hash"
                  type="password"
                  placeholder="32-char hex hash"
                  value={apiHashInput}
                  onChange={(e) => setApiHashInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label htmlFor="real-api-title" className="block text-xs font-medium text-slate-700 mb-1">
                  اسم التطبيق
                </label>
                <input
                  id="real-api-title"
                  type="text"
                  placeholder="MyTelegramApp"
                  value={apiTitleInput}
                  onChange={(e) => setApiTitleInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="real-api-proxy" className="block text-xs font-medium text-slate-700 mb-1">
                  ربط ببروكسي (تلقائي للحسابات)
                </label>
                <select
                  id="real-api-proxy"
                  value={apiProxyInput}
                  onChange={(e) => setApiProxyInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">بدون ربط مخصص</option>
                  {proxies.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.protocol} · {p.host}:{p.port}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>حفظ مفتاح API</span>
                </button>
              </div>
            </div>
            {apiKeyError && <div className="text-xs text-rose-700 font-medium">{apiKeyError}</div>}
          </form>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
            {apiKeys.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">لا توجد مفاتيح API مضافة بعد.</div>
            ) : (
              apiKeys.map((k) => {
                const boundPx = k.boundProxyId ? proxies.find((p) => p.id === k.boundProxyId) : null;
                return (
                  <div key={k.id} className="p-4 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{k.appTitle}</div>
                      <div className="font-mono-tabular text-slate-600 mt-0.5">
                        API ID: {k.apiId} · Hash: {k.apiHash}
                        {boundPx ? ` · بروكسي: ${boundPx.host}:${boundPx.port}` : ''}
                      </div>
                    </div>
                    {confirmDeleteApiKeyId === k.id ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            setApiKeyError('');
                            try {
                              await onDeleteApiKey(k.id);
                              setConfirmDeleteApiKeyId(null);
                            } catch (err) {
                              setApiKeyError(err instanceof Error ? err.message : 'تعذر حذف مفتاح API.');
                            }
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteApiKeyId(null)}
                          className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-xs"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteApiKeyId(k.id)}
                        aria-label={`حذف مفتاح ${k.apiId}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 1.6 Device Fingerprints Database */}
      {subModule === 'fingerprints' && (
        <FingerprintsDbPanel fingerprints={fingerprints} onRefreshState={onRefreshState} />
      )}

      {/* 1.7 SMS Auto-Registration */}
      {subModule === 'sms-reg' && (
        <SmsRegistrationPanel
          apiKeys={apiKeys}
          fingerprints={fingerprints}
          proxies={proxies}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 1.8 Logs, Error Dictionary, Reports & Section Settings */}
      {subModule === 'account-logs' && (
        <AccountLogsSettingsPanel
          accounts={accounts}
          proxies={proxies}
          logs={logs}
          apiKeys={apiKeys}
          fingerprints={fingerprints}
          accountsModuleSettings={accountsModuleSettings}
          onRefreshState={onRefreshState}
        />
      )}

      {/* 4.1 Real SpamBot Check + Bulk Check + Appeal (Health & Protection) */}
      {subModule === 'spambot' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">فحص @SpamBot الفعلي والالتماس الآلي (Spam Appeal)</h2>
              <p className="text-xs text-slate-600">
                يقرأ الخادم تواريخ فك التقييد الفعلية (UTC) ويحسب مؤقت الحجر التلقائي أو يرسل التماساً رسمياً عبر @SpamBot
              </p>
              {spamBotNotice && <div className="text-xs text-emerald-700 font-medium pt-1">{spamBotNotice}</div>}
              {spamBotError && <div className="text-xs text-rose-700 font-medium pt-1">{spamBotError}</div>}
            </div>
            {accounts.some((a) => a.hasConnectedSession) && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={bulkCheckBusy || !canWriteHealth}
                  onClick={async () => {
                    setBulkCheckBusy(true);
                    setSpamBotError('');
                    setSpamBotNotice('');
                    setBulkResults([]);
                    try {
                      const res = await apiFetch('/api/accounts/bulk-health-check', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ offset: 0, batchSize: 15 }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.error || 'تعذر الفحص الجماعي.');
                      setBulkResults(Array.isArray(data.results) ? data.results : []);
                      setBulkNextOffset(Number(data.nextOffset ?? 0));
                      setBulkRemaining(Number(data.truncatedCount ?? 0));
                      await onRefreshState();
                      setSpamBotNotice(
                        `تم فحص ${data.checkedCount} جلسة (فشل: ${data.failedCount ?? 0}).${
                          data.truncatedCount > 0 ? ` متبقٍ ${data.truncatedCount} جلسة إضافية.` : ''
                        }`
                      );
                    } catch (err) {
                      setSpamBotError(err instanceof Error ? err.message : 'فشل الفحص الجماعي.');
                    } finally {
                      setBulkCheckBusy(false);
                    }
                  }}
                  className="min-h-[40px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{bulkCheckBusy ? 'جاري الفحص الجماعي...' : 'فحص جماعي للجلسات'}</span>
                </button>
                {bulkRemaining > 0 && (
                  <button
                    type="button"
                    disabled={bulkCheckBusy || !canWriteHealth}
                    onClick={async () => {
                      setBulkCheckBusy(true);
                      setSpamBotError('');
                      try {
                        const res = await apiFetch('/api/accounts/bulk-health-check', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ offset: bulkNextOffset, batchSize: 15 }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok) throw new Error(data.error || 'تعذر فحص الدفعة التالية.');
                        setBulkResults((prev) => [...prev, ...(Array.isArray(data.results) ? data.results : [])]);
                        setBulkNextOffset(Number(data.nextOffset ?? 0));
                        setBulkRemaining(Number(data.truncatedCount ?? 0));
                        await onRefreshState();
                        setSpamBotNotice(
                          `دفعة إضافية: فُحص ${data.checkedCount} (فشل: ${data.failedCount ?? 0}) · المتبقي ${data.truncatedCount ?? 0}.`
                        );
                      } catch (err) {
                        setSpamBotError(err instanceof Error ? err.message : 'فشل فحص الدفعة التالية.');
                      } finally {
                        setBulkCheckBusy(false);
                      }
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                  >
                    فحص الدفعة التالية ({bulkRemaining})
                  </button>
                )}
              </div>
            )}
          </div>

          {bulkResults.length > 0 && (
            <div className="px-4 sm:px-5 py-3 bg-slate-50/70 text-xs space-y-1.5">
              <div className="font-semibold text-slate-800">ملخص نتائج الفحص الجماعي ({bulkResults.length})</div>
              <div className="flex flex-wrap gap-2">
                {bulkResults.map((r) => (
                  <span
                    key={`${r.accountId}-${r.phone}`}
                    className={`px-2 py-1 rounded border font-mono-tabular ${
                      r.status === 'ok'
                        ? 'bg-white border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {r.phone}: {r.status === 'ok' ? r.state || 'ok' : r.error || 'خطأ'}
                  </span>
                ))}
              </div>
            </div>
          )}

          {accounts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">لا توجد حسابات متصلة لفحصها.</div>
          ) : (
            accounts.map((acc) => {
              const meta = ACCOUNT_STATE_META[acc.state];
              const isRestricted = acc.state === 'Quarantined' || acc.state === 'PeerFlood' || acc.state === 'FloodWait';
              const quarantineEta = formatRemainingQuarantine(acc.quarantineUntilIso);
              return (
                <div key={acc.id} className="p-4 sm:px-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">{acc.displayName}</span>
                        <span className="font-mono-tabular text-xs text-slate-500">{acc.phone}</span>
                        <span className={`text-xs font-semibold ${meta.textColor}`}>· {meta.labelAr}</span>
                        {quarantineEta && (
                          <span className="font-mono-tabular text-xs text-amber-700 font-semibold">· {quarantineEta}</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600">{acc.spamBotSummary}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={spamBotBusyId === acc.id || !canWriteHealth}
                        onClick={async () => {
                          setSpamBotBusyId(acc.id);
                          setSpamBotError('');
                          try {
                            await onCheckSpamBot(acc.id);
                          } catch (err) {
                            setSpamBotError(err instanceof Error ? err.message : 'تعذر فحص @SpamBot.');
                          } finally {
                            setSpamBotBusyId(null);
                          }
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{spamBotBusyId === acc.id ? 'جاري الفحص...' : 'فحص @SpamBot'}</span>
                      </button>

                      {acc.hasConnectedSession &&
                        ['Quarantined', 'PeerFlood', 'FloodWait', 'Frozen'].includes(acc.state) && (
                          <button
                            type="button"
                            disabled={!canWriteHealth}
                            onClick={() => setAppealAccId(appealAccId === acc.id ? null : acc.id)}
                            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
                          >
                            <MessageCircleWarning className="w-3.5 h-3.5 text-amber-600" />
                            <span>إرسال التماس</span>
                          </button>
                        )}

                      {isRestricted && (
                        <button
                          type="button"
                          disabled={!canWriteHealth}
                          onClick={() => setConfirmReleaseId(confirmReleaseId === acc.id ? null : acc.id)}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>فك الحجر</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {confirmReleaseId === acc.id && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                      <span>
                        {quarantineEta && quarantineEta !== 'جاهز لفك الحجر'
                          ? `تنبيه: مدة العزل لم تنتهِ بعد (${quarantineEta}). فك الحجر المبكر قد يعيد الحساب للتقييد.`
                          : 'هل تريد فك الحجر ونقل الحساب إلى مرحلة التسخين التدريجي؟'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmReleaseId(null)}
                          className="px-2.5 py-1 rounded border border-amber-300 bg-white text-slate-700"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmReleaseId(null);
                            await onReleaseQuarantine(acc.id);
                          }}
                          className="px-2.5 py-1 rounded bg-sky-700 text-white font-semibold"
                        >
                          تأكيد فك الحجر
                        </button>
                      </div>
                    </div>
                  )}

                  {appealAccId === acc.id && (
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                      <label htmlFor={`appeal-${acc.id}`} className="block text-xs font-semibold text-slate-800">
                        نص التماس فك التقييد المرسل لـ @SpamBot
                      </label>
                      <textarea
                        id={`appeal-${acc.id}`}
                        rows={2}
                        value={appealText}
                        onChange={(e) => setAppealText(e.target.value)}
                        className="w-full p-2.5 rounded-lg border border-slate-300 text-xs"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAppealAccId(null)}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          disabled={appealBusy}
                          onClick={async () => {
                            setAppealBusy(true);
                            setSpamBotError('');
                            setSpamBotNotice('');
                            try {
                              const res = await apiFetch(`/api/accounts/${acc.id}/spambot-appeal`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ appealText }),
                              });
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok) throw new Error(data.error || 'فشل إرسال الالتماس.');
                              await onRefreshState();
                              setAppealAccId(null);
                              setSpamBotNotice(`تم إرسال الالتماس إلى @SpamBot: ${data.reply ?? ''}`);
                            } catch (err) {
                              setSpamBotError(err instanceof Error ? err.message : 'تعذر الإرسال.');
                            } finally {
                              setAppealBusy(false);
                            }
                          }}
                          className="min-h-[36px] px-4 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-semibold"
                        >
                          {appealBusy ? 'جاري الإرسال...' : 'تأكيد إرسال الالتماس'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Multi-Mode Account Import Wizard */}
      <AccountImportModal
        open={importModalOpen}
        initialMode={importInitialMode}
        onClose={() => setImportModalOpen(false)}
        apiKeys={apiKeys}
        proxies={proxies}
        fingerprints={fingerprints}
        folders={accountFolders}
        pools={accountPools}
        onRefreshState={onRefreshState}
      />

      {/* 8-Tab Detailed Account Card Drawer */}
      <AccountCardDrawer
        account={cardAccount}
        pools={accountPools}
        proxies={proxies}
        warmingPlans={warmingPlans}
        accountsModuleSettings={accountsModuleSettings}
        onClose={() => setCardAccountId(null)}
        onRefreshState={onRefreshState}
        onCheckSpamBot={onCheckSpamBot}
        onReleaseQuarantine={onReleaseQuarantine}
      />

      {/* Export Session Modal */}
      {exportBundle && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                تصدير جلسة {exportBundle.displayName} ({exportBundle.phone})
              </h2>
              <button
                type="button"
                onClick={() => setExportBundle(null)}
                aria-label="إغلاق"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-amber-800">
              تحذير أمني: يتيح هذا النص الدخول المباشر إلى حساب تيليغرام. احتفظ به في مكان آمن.
            </p>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="export-session-box" className="block text-xs font-medium text-slate-700">
                  StringSession (GramJS)
                </label>
                <button
                  type="button"
                  onClick={() => setExportMasked((v) => !v)}
                  className="text-[11px] font-semibold text-sky-700 hover:underline"
                >
                  {exportMasked ? 'إظهار النص (30 ثانية)' : 'إخفاء النص'}
                </button>
              </div>
              <textarea
                id="export-session-box"
                readOnly
                rows={4}
                value={exportMasked ? '•'.repeat(Math.min(64, exportBundle.stringSession.length || 32)) : exportBundle.stringSession}
                className="w-full p-3 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono-tabular"
              />
              {exportCopyError && <div className="text-[11px] text-rose-700 mt-1">{exportCopyError}</div>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  setExportCopyError('');
                  try {
                    await navigator.clipboard.writeText(exportBundle.stringSession);
                    setExportCopied(true);
                  } catch {
                    setExportCopyError('تعذر النسخ التلقائي إلى الحافظة. أظهر النص وانسخه يدوياً.');
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{exportCopied ? 'تم النسخ' : 'نسخ StringSession'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(exportBundle.jsonBundle, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `session-${exportBundle.phone.replace(/\+/g, '')}.json`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تنزيل حزمة JSON</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Contacts Modal (DB-18) */}
      {contactsAcc && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  جهات اتصال الحساب: {contactsAcc.displayName}
                </h2>
                <div className="text-xs text-slate-500 font-mono-tabular" dir="ltr">
                  {contactsAcc.phone}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setContactsAcc(null)}
                aria-label="إغلاق"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-600">
                المحفوظة محلياً: <strong className="font-mono-tabular">{contactsList.length}</strong>
              </span>
              <button
                type="button"
                disabled={contactsBusy}
                onClick={handleSyncContacts}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{contactsBusy ? 'جاري المزامنة...' : 'مزامنة من تيليغرام'}</span>
              </button>
            </div>

            <form onSubmit={handleImportContacts} className="space-y-2 border-t border-slate-100 pt-3">
              <label htmlFor="contacts-import-box" className="block text-xs font-medium text-slate-700">
                استيراد أرقام إلى دفتر الحساب (سطر لكل رقم: الهاتف,الاسم الأول,الاسم الأخير)
              </label>
              <textarea
                id="contacts-import-box"
                rows={3}
                dir="ltr"
                value={contactsImportText}
                onChange={(e) => setContactsImportText(e.target.value)}
                placeholder={'+966501234567,Ahmed,Otaibi\n+971509876543,Sara'}
                className="w-full p-2.5 rounded-lg border border-slate-300 text-xs font-mono-tabular text-left"
              />
              <button
                type="submit"
                disabled={contactsBusy}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                استيراد وحفظ في تيليغرام
              </button>
            </form>

            {contactsNotice && <div className="text-xs text-emerald-700 font-medium">{contactsNotice}</div>}
            {contactsError && <div className="text-xs text-rose-700 font-medium">{contactsError}</div>}

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 max-h-60 overflow-y-auto">
              {contactsList.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  لا توجد جهات اتصال محفوظة لهذا الحساب بعد.
                </div>
              ) : (
                contactsList.map((c) => (
                  <div key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {[c.firstName, c.lastName].filter(Boolean).join(' ') || 'بدون اسم'}
                        {c.isMutual && <span className="text-emerald-700 font-normal"> · متبادل</span>}
                      </div>
                      <div className="font-mono-tabular text-slate-500" dir="ltr">
                        {c.phone}
                      </div>
                    </div>
                    {confirmDeleteContactId === c.id ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDeleteContact(c.id)}
                          className="min-h-[30px] px-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold"
                        >
                          تأكيد
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteContactId(null)}
                          className="min-h-[30px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteContactId(c.id)}
                        aria-label={`حذف ${c.phone}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
