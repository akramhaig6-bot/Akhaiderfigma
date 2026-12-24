import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Clock, Compass, Download, Flame, Info, MessageSquare, Search, Sparkles, Upload } from 'lucide-react';
import { calculateTrustScore, parseCsvLeads, sanitizeCsvCell } from '../../engine/omniLogic';
import {
  UNIFIED_READINESS_THRESHOLD,
  computeTrustBreakdown,
  evaluateAccountWarmingEligibility,
} from '../../engine/warmingAndScraperLogic';
import { BatchJoinerPanel } from './BatchJoinerPanel';
import { GradualWarmingPanel } from './GradualWarmingPanel';
import { ScraperDashboardPanel } from './scraper/ScraperDashboardPanel';
import { ScraperJobBuilderWizard } from './scraper/ScraperJobBuilderWizard';
import { ScraperJobsQueuePanel } from './scraper/ScraperJobsQueuePanel';
import { ScraperDatabasesPanel } from './scraper/ScraperDatabasesPanel';
import { ScraperImportExportPanel } from './scraper/ScraperImportExportPanel';
import { ScraperCleanerAndExportsPanel } from './scraper/ScraperCleanerAndExportsPanel';
import {
  ScraperRecipientTargetsPanel,
  ScraperSettingsPanel,
} from './scraper/ScraperTargetsAndSettingsPanels';
import { GroupScenariosPanel } from './suite/GroupScenariosPanel';
import { KeywordMonitorPanel } from './suite/KeywordMonitorPanel';
import { DiscoveryGeoPanel } from './suite/DiscoveryGeoPanel';
import { buildBomCsv, type ExtendedExtractionMode } from '../../engine/scraperLogic';
import type {
  AudienceLead,
  AutoWarmerConfig,
  BotTokenSummary,
  ExtractionMode,
  TelegramAccount,
  WarmingPlanProgress,
} from '../../types/omni';
import { apiFetch } from '../../lib/apiClient';

interface WarmerAndScraperViewProps {
  mode: 'warmer' | 'scraper';
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  botTokens: BotTokenSummary[];
  leads: AudienceLead[];
  autoWarmerConfig: AutoWarmerConfig;
  warmingPlans: WarmingPlanProgress[];
  onRefreshState: () => Promise<void>;
  onGoToVault: () => void;
  onHandoffToModule?: (target: 'adder' | 'messaging', payload?: { dbId?: string | null; leadIds?: string[] }) => void;
  geminiConfigured?: boolean;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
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

export const WarmerAndScraperView: React.FC<WarmerAndScraperViewProps> = ({
  mode,
  subModule,
  onChangeSubModule,
  accounts,
  botTokens,
  leads,
  autoWarmerConfig,
  warmingPlans,
  onRefreshState,
  onGoToVault,
  onHandoffToModule,
  geminiConfigured = true,
}) => {
  const connectedAccounts = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);

  // Warmer state (3.1)
  const [selectedWarmAccId, setSelectedWarmAccId] = useState('');
  const [warmChannels, setWarmChannels] = useState('@telegram');
  const [warmEmoji, setWarmEmoji] = useState('👍');
  const [warmBusy, setWarmBusy] = useState(false);
  const [warmStatus, setWarmStatus] = useState('');
  const [warmError, setWarmError] = useState('');

  // Auto-Warmer Scheduler state (3.1)
  const [awEnabled, setAwEnabled] = useState(autoWarmerConfig.enabled);
  const [awInterval, setAwInterval] = useState(autoWarmerConfig.intervalMinutes || 30);
  const [awChannels, setAwChannels] = useState(autoWarmerConfig.channels.join(', '));
  const [awEmoji, setAwEmoji] = useState(autoWarmerConfig.reactEmoji || '👍');
  const [awP2pChat, setAwP2pChat] = useState(autoWarmerConfig.enableP2pAiChat);
  const [awSaving, setAwSaving] = useState(false);
  const [awMsg, setAwMsg] = useState('');
  const [awErr, setAwErr] = useState('');

  useEffect(() => {
    setAwEnabled(autoWarmerConfig.enabled);
    setAwInterval(autoWarmerConfig.intervalMinutes || 30);
    setAwChannels(autoWarmerConfig.channels.join(', '));
    setAwEmoji(autoWarmerConfig.reactEmoji || '👍');
    setAwP2pChat(autoWarmerConfig.enableP2pAiChat);
  }, [autoWarmerConfig]);

  // Mesh chat state (3.2)
  const [meshFromId, setMeshFromId] = useState('');
  const [meshToId, setMeshToId] = useState('');
  const [meshMessage, setMeshMessage] = useState('السلام عليكم، كيف الأمور اليوم؟');
  const [meshTwoWayReply, setMeshTwoWayReply] = useState('وعليكم السلام، أهلاً بك! كل شيء على ما يرام.');
  const [meshBusy, setMeshBusy] = useState(false);
  const [meshStatus, setMeshStatus] = useState('');
  const [meshError, setMeshError] = useState('');
  const [meshRoundAccountIds, setMeshRoundAccountIds] = useState<string[]>([]);
  const [meshRoundsCount, setMeshRoundsCount] = useState(1);
  const [meshUseDiverse, setMeshUseDiverse] = useState(true);
  const [meshRoundBusy, setMeshRoundBusy] = useState(false);
  const [meshRoundStatus, setMeshRoundStatus] = useState('');
  const [meshRoundError, setMeshRoundError] = useState('');

  // Scraper 4.1 state
  const [scrapeAccId, setScrapeAccId] = useState('');
  const [targetGroup, setTargetGroup] = useState('');
  const [extractionMode, setExtractionMode] = useState<ExtractionMode>('public_list');
  const [historyLimit, setHistoryLimit] = useState(100);
  const [scrapeExcludeBots, setScrapeExcludeBots] = useState(true);
  const [scrapeOnlyUsername, setScrapeOnlyUsername] = useState(false);
  const [scrapeEnrichBios, setScrapeEnrichBios] = useState(false);
  const [legacyTargetDbId, setLegacyTargetDbId] = useState('');
  const [legacyNewDbName, setLegacyNewDbName] = useState('');
  const [legacyTagsText, setLegacyTagsText] = useState('');
  const [quickImportMode, setQuickImportMode] = useState<'merge' | 'replace'>('merge');
  const [quickImportConfirmOpen, setQuickImportConfirmOpen] = useState(false);
  const [pendingQuickImport, setPendingQuickImport] = useState<{ leads: AudienceLead[]; filename: string } | null>(null);
  const [scraperDbs, setScraperDbs] = useState<Array<{ id: string; name: string }>>([]);
  const [scrapeBusy, setScrapeBusy] = useState(false);
  const [scrapeStatus, setScrapeStatus] = useState('');
  const [scrapeError, setScrapeError] = useState('');
  const [stagedBatchTargets, setStagedBatchTargets] = useState('');

  // 5.2 MTProto Discovery + Bot Channel Inspector state
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discoverSeedChannel, setDiscoverSeedChannel] = useState('');
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverErr, setDiscoverErr] = useState('');
  const [discoveredItems, setDiscoveredItems] = useState<
    Array<{ id: string; title: string; username: string; participantsCount: number; isBroadcast: boolean }>
  >([]);
  const [selectedDiscoveredHandles, setSelectedDiscoveredHandles] = useState<string[]>([]);
  const [wizardInitialMode, setWizardInitialMode] = useState<ExtendedExtractionMode | undefined>(undefined);

  const [inspectBotId, setInspectBotId] = useState('');
  const [inspectChatId, setInspectChatId] = useState('');
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState('');
  const [inspectedChat, setInspectedChat] = useState<{
    id: number;
    title?: string;
    username?: string;
    description?: string;
    memberCount: number;
  } | null>(null);

  // 5.4 Archive & Export state
  const [archiveChannel, setArchiveChannel] = useState('');
  const [archiveLimit, setArchiveLimit] = useState(15);
  const [archiveTranslate, setArchiveTranslate] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveErr, setArchiveErr] = useState('');
  const [archivedPosts, setArchivedPosts] = useState<
    Array<{ id: number; channel?: string; dateIso: string; text: string; translatedText?: string; views: number; hasMedia: boolean; mediaType?: string }>
  >([]);
  const [savedArchiveChannels, setSavedArchiveChannels] = useState<Array<{ channel: string; count: number; lastArchivedAt: string }>>([]);
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState('');

  useEffect(() => {
    if (mode !== 'scraper') return;
    void (async () => {
      try {
        const res = await apiFetch('/api/scraper-hub/databases');
        if (res.ok) {
          const data = await res.json();
          setScraperDbs(Array.isArray(data.databases) ? data.databases.map((d: { id: string; name: string }) => ({ id: d.id, name: d.name })) : []);
        }
      } catch {
        // non-fatal
      }
    })();
  }, [mode, subModule]);

  const loadArchivedPosts = async (channel?: string) => {
    try {
      const q = channel ? `?channel=${encodeURIComponent(channel)}` : '';
      const res = await apiFetch(`/api/scraper-hub/archived-posts${q}`);
      if (res.ok) {
        const data = await res.json();
        setArchivedPosts(Array.isArray(data.posts) ? data.posts : []);
        setSavedArchiveChannels(Array.isArray(data.channels) ? data.channels : []);
      }
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    if (mode === 'scraper' && subModule === 'media-archive') {
      void loadArchivedPosts();
    }
  }, [mode, subModule]);

  const discoveredSources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of leads) {
      const src = l.sourceGroup || 'غير محدد';
      counts.set(src, (counts.get(src) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([handle, count]) => ({ handle, count }));
  }, [leads]);

  if (mode === 'warmer') {
    const activeWarmAcc = accounts.find((a) => a.id === selectedWarmAccId) ?? accounts[0];
    const activeWarmElig = activeWarmAcc
      ? evaluateAccountWarmingEligibility(activeWarmAcc, { requireConnected: true })
      : { eligible: false, reason: 'لا يوجد حساب محدد' };
    const computedTrust = activeWarmAcc
      ? calculateTrustScore({
          sessionAgeDays: activeWarmAcc.sessionAgeDays,
          has2FA: activeWarmAcc.has2FA,
          hasAvatar: activeWarmAcc.hasAvatar,
          hasBio: activeWarmAcc.hasBio,
          warmingHours: activeWarmAcc.warmingHours,
          state: activeWarmAcc.state,
          proxyId: activeWarmAcc.proxyId,
          residentialProxyMode: activeWarmAcc.residentialProxyMode,
          unknownSessionsCount: activeWarmAcc.unknownSessionsCount,
          floodWaitEvents24h: activeWarmAcc.floodWaitEvents24h,
        })
      : 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">مختبر الجاهزية والتسخين</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              حساب مؤشر الثقة الفعلي (Trust Score 0–100%) لكل جلسة متصلة وجدولة التسخين التلقائي في الخلفية
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            {[
              { id: 'auto-browse', label: '3.1 سجل التسخين' },
              { id: 'mesh-chat', label: '3.2 الربط البيني' },
              { id: 'identity', label: '3.3 مؤشر الثقة' },
              { id: 'scenarios', label: '3.4 سيناريوهات المحادثات' },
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

        {subModule === 'scenarios' ? (
          <GroupScenariosPanel accounts={accounts} />
        ) : accounts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm text-slate-600">
              لا توجد حسابات تيليغرام مسجلة في قاعدة البيانات لعرض أو تحديث جاهزيتها.
            </div>
            <button
              type="button"
              onClick={onGoToVault}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold shrink-0"
            >
              إضافة حساب من الخزينة
            </button>
          </div>
        ) : (
          <>
            {subModule === 'auto-browse' && activeWarmAcc && (
              <div className="space-y-4 max-w-3xl">
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
                  <h2 className="text-base font-semibold text-slate-900">التسخين التفاعلي الحقيقي عبر القنوات</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="warm-select-1" className="block text-xs font-medium text-slate-700 mb-1.5">
                        الحساب المستهدف للتسخين
                      </label>
                      <select
                        id="warm-select-1"
                        value={activeWarmAcc.id}
                        onChange={(e) => setSelectedWarmAccId(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        {accounts.map((a) => {
                          const el = evaluateAccountWarmingEligibility(a, { requireConnected: true });
                          return (
                            <option key={a.id} value={a.id}>
                              {a.displayName} ({a.phone}) — {a.warmingHours} ساعة{!el.eligible ? ' [غير مؤهل]' : ''}
                            </option>
                          );
                        })}
                      </select>
                      {!activeWarmElig.eligible && (
                        <p className="text-[11px] text-amber-700 mt-1">{'reason' in activeWarmElig ? activeWarmElig.reason : activeWarmElig.reasonAr}</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="warm-emoji" className="block text-xs font-medium text-slate-700 mb-1.5">
                        التفاعل التلقائي على أحدث منشور
                      </label>
                      <select
                        id="warm-emoji"
                        value={warmEmoji}
                        onChange={(e) => setWarmEmoji(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        <option value="👍">👍 إعجاب</option>
                        <option value="❤️">❤️ قلب</option>
                        <option value="🔥">🔥 تفاعل</option>
                        <option value="">قراءة فقط بدون تفاعل</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="warm-channels" className="block text-xs font-medium text-slate-700 mb-1.5">
                      قنوات القراءة الفعلية (مفصولة بفاصلة — حتى 5 قنوات)
                    </label>
                    <input
                      id="warm-channels"
                      type="text"
                      dir="ltr"
                      value={warmChannels}
                      onChange={(e) => setWarmChannels(e.target.value)}
                      placeholder="@telegram, @durov"
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={warmBusy || !activeWarmElig.eligible}
                      onClick={async () => {
                        const list = warmChannels.split(',').map((c) => c.trim()).filter(Boolean);
                        if (list.length === 0) {
                          setWarmError('أدخل معرف قناة واحدة على الأقل.');
                          return;
                        }
                        setWarmBusy(true);
                        setWarmError('');
                        setWarmStatus('');
                        try {
                          const res = await apiFetch(`/api/accounts/${activeWarmAcc.id}/warm-action`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ channels: list, reactEmoji: warmEmoji || undefined }),
                          });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ جولة التسخين.');
                          await onRefreshState();
                          setWarmStatus(`جولة حقيقية مكتملة: قراءة ${data.readPosts} منشور وتفاعل ${data.reactedCount}.`);
                        } catch (err) {
                          setWarmError(err instanceof Error ? err.message : 'فشل التنفيذ.');
                        } finally {
                          setWarmBusy(false);
                        }
                      }}
                      className="min-h-[44px] px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
                    >
                      <Flame className="w-4 h-4" />
                      <span>{warmBusy ? 'جاري التنفيذ عبر MTProto...' : 'تنفيذ جولة قراءة وتفاعل حقيقية'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={warmBusy || !activeWarmElig.eligible}
                      title="إضافة ساعة تسخين يدوية للسجل (مسموح للحسابات المتصلة السليمة فقط)"
                      onClick={async () => {
                        setWarmBusy(true);
                        setWarmError('');
                        setWarmStatus('');
                        try {
                          const res = await apiFetch(`/api/accounts/${activeWarmAcc.id}/warming`, { method: 'POST' });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'تعذر تحديث سجل التسخين.');
                          await onRefreshState();
                          setWarmStatus(`تم تسجيل +1 ساعة تسخين للحساب ${activeWarmAcc.displayName}.`);
                        } catch (err) {
                          setWarmError(err instanceof Error ? err.message : 'فشل التحديث.');
                        } finally {
                          setWarmBusy(false);
                        }
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800"
                    >
                      تسجيل +1 ساعة يدوياً
                    </button>
                  </div>
                  {warmStatus && <div className="text-xs text-emerald-700 font-medium">{warmStatus}</div>}
                  {warmError && <div className="text-xs text-rose-700 font-medium">{warmError}</div>}
                </div>

                {/* Background Auto-Warmer Scheduler */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                      <Clock className="w-5 h-5 text-sky-600" />
                      <span>مجدول التسخين التلقائي في الخلفية (Auto-Warmer)</span>
                    </div>
                    {autoWarmerConfig.lastRunIso && (
                      <span className="text-[11px] font-mono-tabular text-slate-500">
                        آخر تشغيل: {autoWarmerConfig.lastRunIso.slice(0, 16).replace('T', ' ')}
                      </span>
                    )}
                  </div>

                  <label className="flex items-center gap-2 min-h-[40px] text-sm text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={awEnabled}
                      onChange={(e) => setAwEnabled(e.target.checked)}
                      className="w-4 h-4 accent-sky-600"
                    />
                    <span>تفعيل تسخين الحسابات المتصلة دورياً في الخلفية</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="aw-interval" className="block text-xs font-medium text-slate-700 mb-1">
                        الفاصل الزمني (5–360 دقيقة)
                      </label>
                      <input
                        id="aw-interval"
                        type="number"
                        min={5}
                        max={360}
                        value={awInterval}
                        onChange={(e) => setAwInterval(Number(e.target.value))}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label htmlFor="aw-emoji" className="block text-xs font-medium text-slate-700 mb-1">
                        التفاعل التلقائي
                      </label>
                      <select
                        id="aw-emoji"
                        value={awEmoji}
                        onChange={(e) => setAwEmoji(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                      >
                        <option value="👍">👍 إعجاب</option>
                        <option value="❤️">❤️ قلب</option>
                        <option value="🔥">🔥 حماس</option>
                        <option value="">قراءة فقط</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="aw-channels" className="block text-xs font-medium text-slate-700 mb-1">
                        قنوات التسخين (مفصولة بفاصلة)
                      </label>
                      <input
                        id="aw-channels"
                        type="text"
                        dir="ltr"
                        value={awChannels}
                        onChange={(e) => setAwChannels(e.target.value)}
                        placeholder="@telegram, @durov"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 min-h-[40px] text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={awP2pChat}
                      onChange={(e) => setAwP2pChat(e.target.checked)}
                      className="w-4 h-4 accent-sky-600"
                    />
                    <span>إجراء محادثة بينية تلقائية ثنائية الاتجاه (P2P AI Chat) عند توفر حسابين متصلين</span>
                  </label>
                  {!geminiConfigured && awP2pChat && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                      ملاحظة: مفتاح الذكاء الاصطناعي غير مضبوط على الخادم — سيستخدم المجدول قائمة حوارات عربية متنوعة محفوظة لتفادي تكرار نفس النص.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={awSaving}
                      onClick={async () => {
                        setAwSaving(true);
                        setAwMsg('');
                        setAwErr('');
                        try {
                          const res = await apiFetch('/api/warmer/auto-config', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              enabled: awEnabled,
                              intervalMinutes: awInterval,
                              channels: awChannels
                                .split(',')
                                .map((c) => c.trim())
                                .filter(Boolean),
                              reactEmoji: awEmoji,
                              enableP2pAiChat: awP2pChat,
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok) throw new Error(data.error || 'تعذر حفظ إعدادات التسخين التلقائي.');
                          await onRefreshState();
                          setAwMsg('تم حفظ إعدادات مجدول التسخين التلقائي في SQLite.');
                        } catch (err) {
                          setAwErr(err instanceof Error ? err.message : 'فشل الحفظ.');
                        } finally {
                          setAwSaving(false);
                        }
                      }}
                      className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
                    >
                      {awSaving ? 'جاري الحفظ...' : 'حفظ مجدول التسخين في SQLite'}
                    </button>
                    {awMsg && <span className="text-xs text-emerald-700 font-medium">{awMsg}</span>}
                    {awErr && <span className="text-xs text-rose-700 font-medium">{awErr}</span>}
                  </div>
                </div>

                {/* Gradual 14/21/30-Day Warming Plans */}
                <GradualWarmingPanel
                  accounts={accounts}
                  warmingPlans={warmingPlans}
                  onRefreshState={onRefreshState}
                />
              </div>
            )}

            {subModule === 'mesh-chat' && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4 max-w-3xl">
                <h2 className="text-base font-semibold text-slate-900">المحادثات البينية الطبيعية (P2P Mesh Chat)</h2>
                <p className="text-xs text-slate-600">
                  إرسال رسالة مباشرة حقيقية عبر MTProto بين حسابين متصلين مع إمكانية الرد المتبادل لرفع نقاط الثقة بشكل طبيعي. الجلسات المتصلة:{' '}
                  <strong className="font-mono-tabular text-slate-900">{connectedAccounts.length}</strong>.
                </p>
                {connectedAccounts.length < 2 ? (
                  <div className="p-3 rounded-lg bg-slate-50 text-xs text-slate-700 flex items-center gap-2">
                    <Info className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>قم بتسجيل الدخول أو استيراد StringSession لحسابين على الأقل لإجراء مراسلة بينية حقيقية.</span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="mesh-from" className="block text-xs font-medium text-slate-700 mb-1">
                          الحساب المرسِل
                        </label>
                        <select
                          id="mesh-from"
                          value={meshFromId || connectedAccounts[0]?.id || ''}
                          onChange={(e) => setMeshFromId(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {connectedAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.displayName} ({a.phone})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="mesh-to" className="block text-xs font-medium text-slate-700 mb-1">
                          الحساب المستقبِل
                        </label>
                        <select
                          id="mesh-to"
                          value={meshToId || connectedAccounts[1]?.id || ''}
                          onChange={(e) => setMeshToId(e.target.value)}
                          className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                        >
                          {connectedAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.displayName} ({a.phone})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="mesh-msg" className="block text-xs font-medium text-slate-700 mb-1">
                        نص الرسالة الأولى
                      </label>
                      <input
                        id="mesh-msg"
                        type="text"
                        value={meshMessage}
                        onChange={(e) => setMeshMessage(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="mesh-reply" className="block text-xs font-medium text-slate-700 mb-1">
                        رد تلقائي متبادل من المستقبِل (Two-Way P2P Reply — اختياري)
                      </label>
                      <input
                        id="mesh-reply"
                        type="text"
                        value={meshTwoWayReply}
                        onChange={(e) => setMeshTwoWayReply(e.target.value)}
                        placeholder="اتركه فارغاً لإرسال رسالة في اتجاه واحد فقط"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={meshBusy || (meshFromId || connectedAccounts[0]?.id) === (meshToId || connectedAccounts[1]?.id)}
                        onClick={async () => {
                          const fromId = meshFromId || connectedAccounts[0]?.id;
                          const toId = meshToId || connectedAccounts[1]?.id;
                          if (!fromId || !toId || fromId === toId) {
                            setMeshError('اختر حسابين مختلفين للمراسلة البينية.');
                            return;
                          }
                          setMeshBusy(true);
                          setMeshError('');
                          setMeshStatus('');
                          try {
                            const res = await apiFetch('/api/warmer/mesh-chat', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                fromAccountId: fromId,
                                toAccountId: toId,
                                message: meshMessage,
                                twoWayReplyText: meshTwoWayReply.trim() || undefined,
                              }),
                            });
                            const data = await res.json();
                            if (!res.ok) throw new Error(data.error || 'فشل الإرسال البيني.');
                            await onRefreshState();
                            setMeshStatus(
                              `تمت المراسلة الفعلية من ${data.from} إلى ${data.to}${data.replied || data.twoWayReplied ? ' (مع رد متبادل ثنائي الاتجاه)' : ''}.`
                            );
                          } catch (err) {
                            setMeshError(err instanceof Error ? err.message : 'فشلت العملية.');
                          } finally {
                            setMeshBusy(false);
                          }
                        }}
                        className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>{meshBusy ? 'جاري الإرسال...' : 'إرسال محادثة بينية حقيقية'}</span>
                      </button>
                      {meshStatus && <span className="text-xs text-emerald-700 font-medium">{meshStatus}</span>}
                      {meshError && <span className="text-xs text-rose-700 font-medium">{meshError}</span>}
                    </div>

                    <div className="border-t border-slate-200 pt-4 mt-2 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            جولة ربط بيني جماعية متعددة الحسابات (Mesh Round)
                          </h3>
                          <p className="text-xs text-slate-600">
                            تدوير رسائل وردود متبادلة بين عدة جلسات متصلة بشكل دائري في جلسة واحدة.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setMeshRoundAccountIds((prev) =>
                              prev.length === connectedAccounts.length ? [] : connectedAccounts.map((a) => a.id)
                            )
                          }
                          className="text-xs font-medium text-sky-700 hover:text-sky-800"
                        >
                          {meshRoundAccountIds.length === connectedAccounts.length ? 'إلغاء الكل' : 'تحديد الكل'}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
                        {connectedAccounts.map((acc) => {
                          const checked = meshRoundAccountIds.includes(acc.id);
                          return (
                            <label
                              key={acc.id}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-xs cursor-pointer ${
                                checked ? 'bg-sky-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setMeshRoundAccountIds((prev) =>
                                      prev.includes(acc.id) ? prev.filter((x) => x !== acc.id) : [...prev, acc.id]
                                    )
                                  }
                                  className="w-4 h-4 accent-sky-600 shrink-0"
                                />
                                <span className="truncate font-medium">{acc.displayName}</span>
                              </span>
                              <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500">
                                {acc.phone}
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={meshUseDiverse}
                          onChange={(e) => setMeshUseDiverse(e.target.checked)}
                          className="w-4 h-4 accent-sky-600"
                        />
                        <span>تنويع الحوارات تلقائياً لكل زوج لتجنب بصمة الرسائل المتكررة</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                          <label htmlFor="mesh-rounds-count" className="text-xs font-medium text-slate-700">
                            عدد الجولات:
                          </label>
                          <select
                            id="mesh-rounds-count"
                            value={meshRoundsCount}
                            onChange={(e) => setMeshRoundsCount(Number(e.target.value))}
                            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white font-mono-tabular"
                          >
                            <option value={1}>1</option>
                            <option value={2}>2</option>
                            <option value={3}>3</option>
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={meshRoundBusy || meshRoundAccountIds.length < 2}
                          onClick={async () => {
                            setMeshRoundBusy(true);
                            setMeshRoundError('');
                            setMeshRoundStatus('');
                            try {
                              const res = await apiFetch('/api/warmer/mesh-batch', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  accountIds: meshRoundAccountIds,
                                  rounds: meshRoundsCount,
                                  openingMessage: meshUseDiverse ? undefined : meshMessage,
                                  replyMessage: meshUseDiverse ? undefined : meshTwoWayReply,
                                  useDiverseDialogues: meshUseDiverse,
                                }),
                              });
                              const data = await res.json();
                              if (!res.ok) throw new Error(data.error || 'تعذر تشغيل جولة الربط الجماعي.');
                              await onRefreshState();
                              setMeshRoundStatus(
                                `اكتملت الجولة الجماعية: ${data.executedPairs ?? 0} محادثة بينية${
                                  data.errors?.length ? ` (${data.errors.length} تعذر)` : ''
                                }.`
                              );
                            } catch (err) {
                              setMeshRoundError(err instanceof Error ? err.message : 'فشل التشغيل الجماعي.');
                            } finally {
                              setMeshRoundBusy(false);
                            }
                          }}
                          className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          {meshRoundBusy
                            ? 'جاري تدوير المحادثات...'
                            : `تشغيل جولة ربط (${meshRoundAccountIds.length} حسابات)`}
                        </button>
                      </div>
                      {meshRoundStatus && <div className="text-xs text-emerald-700 font-medium">{meshRoundStatus}</div>}
                      {meshRoundError && <div className="text-xs text-rose-700 font-medium">{meshRoundError}</div>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {subModule === 'identity' && activeWarmAcc && (() => {
              const tb = computeTrustBreakdown(activeWarmAcc);
              return (
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5 max-w-3xl">
                  <div>
                    <label htmlFor="warm-acc-select" className="block text-xs font-medium text-slate-700 mb-1.5">
                      اختر الحساب لفحص مؤشر الجاهزية الفعلي (Trust Score 0–100%)
                    </label>
                    <select
                      id="warm-acc-select"
                      value={activeWarmAcc.id}
                      onChange={(e) => setSelectedWarmAccId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.displayName} ({a.phone}) — {a.trustScore}%
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-900">نقاط الجاهزية المحسوبة</span>
                      <span
                        className={`text-xl font-bold font-mono-tabular ${
                          computedTrust >= UNIFIED_READINESS_THRESHOLD ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {computedTrust}%
                      </span>
                    </div>
                    <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${computedTrust >= UNIFIED_READINESS_THRESHOLD ? 'bg-emerald-600' : 'bg-amber-500'}`}
                        style={{ width: `${computedTrust}%` }}
                      />
                    </div>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                      <span>الحد الآمن: <strong className="font-mono-tabular">{UNIFIED_READINESS_THRESHOLD}%</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>عمر الجلسة: <strong className="font-mono-tabular">{activeWarmAcc.sessionAgeDays} يوم</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>2FA: <strong>{activeWarmAcc.has2FA ? 'مفعّل' : 'غير مفعّل'}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>ساعات التسخين: <strong className="font-mono-tabular">{activeWarmAcc.warmingHours} ساعة</strong></span>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">تفصيل معايير الجاهزية والهوية</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">عمر الجلسة</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          +{tb.agePts} / 25
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">حماية 2FA</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          +{tb.twoFaPts} / 20
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">صورة الملف (Avatar)</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          +{tb.avatarPts} / 10
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">النبذة التعريفية (Bio)</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          +{tb.bioPts} / 10
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">رصيد التسخين</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          +{tb.warmPts} / 20
                        </div>
                      </div>
                      <div className="p-3 rounded-lg border border-slate-200">
                        <div className="text-slate-500">الانضمامات / الدعوات</div>
                        <div className="font-mono-tabular font-semibold text-slate-900 mt-1">
                          {activeWarmAcc.totalJoinsCount ?? 0} / {activeWarmAcc.totalInvitesCount ?? 0}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </div>
    );
  }

  // Deep Scraper Module (Module 4 - Real Implementation)
  const effectiveScrapeAccId = scrapeAccId || connectedAccounts[0]?.id || '';
  const effectiveBotId = inspectBotId || botTokens[0]?.id || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">محرك السحب والاكتشاف المتكامل</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            لوحة بيانات، معالج 6 خطوات (12 مصدر MTProto)، طابور مهام خلفي، قواعد بيانات مسماة، واستيراد/تصدير XLSX وCSV (UTF-8 BOM)
          </p>
        </div>
        <div className="flex flex-nowrap overflow-x-auto items-center gap-1 p-1 bg-slate-100 rounded-lg w-full">
          {[
            { id: 'dashboard', label: '5.0 لوحة البيانات' },
            { id: 'members-chat', label: '5.1 منشئ الجمع (6 خطوات)' },
            { id: 'group-finder', label: '5.2 الاكتشاف والأهداف' },
            { id: 'import-export', label: '5.3 استيراد/تصدير XLSX' },
            { id: 'media-archive', label: '5.4 الأرشفة' },
            { id: 'batch-join', label: '5.5 الانضمام الجماعي' },
            { id: 'databases', label: '5.6 قواعد البيانات' },
            { id: 'jobs', label: '5.7 طابور المهام' },
            { id: 'cleaner-exports', label: '5.8 المنظّف والصادرات' },
            { id: 'settings', label: '5.9 الإعدادات' },
            { id: 'keyword-monitor', label: '5.10 مراقب الكلمات' },
            { id: 'discovery-geo', label: '5.11 الجغرافي والـ Bio' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubModule(tab.id)}
              className={`min-h-[34px] px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 5.0 Dashboard */}
      {subModule === 'dashboard' && (
        <ScraperDashboardPanel onNavigateTab={(tabId) => onChangeSubModule(tabId)} />
      )}

      {/* 5.1 6-Step Async Collection Job Builder + Quick Direct Extract */}
      {subModule === 'members-chat' && (
        <div className="space-y-5">
          <ScraperJobBuilderWizard
            connectedAccounts={connectedAccounts}
            initialTarget={targetGroup}
            initialMode={wizardInitialMode}
            onJobCreated={() => onChangeSubModule('jobs')}
            onGoToVault={onGoToVault}
          />
          <details className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
            <summary className="text-xs font-bold text-slate-700 cursor-pointer">
              تشغيل سحب سريع فوري (الوضع المباشر القديم)
            </summary>
            <div className="mt-4 space-y-5 max-w-3xl">
          {connectedAccounts.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>السحب المباشر من تيليغرام يتطلب حساباً متصلاً بجلسة MTProto فعلية.</span>
              <button
                type="button"
                onClick={onGoToVault}
                className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold"
              >
                ربط حساب في الخزينة
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="scrape-account" className="block text-xs font-medium text-slate-700 mb-1.5">
                الحساب المنفّذ للسحب
              </label>
              <select
                id="scrape-account"
                value={effectiveScrapeAccId}
                onChange={(e) => setScrapeAccId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {connectedAccounts.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
                {connectedAccounts.map((a) => {
                  const elig = evaluateAccountWarmingEligibility(a, { requireConnected: true });
                  return (
                    <option key={a.id} value={a.id}>
                      {a.displayName} ({a.phone}) — {elig.eligible ? 'جاهز' : `غير مؤهل: ${elig.reasonAr}`}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label htmlFor="scrape-target" className="block text-xs font-medium text-slate-700 mb-1.5">
                المجموعة أو القناة المستهدفة
              </label>
              <input
                id="scrape-target"
                type="text"
                dir="ltr"
                placeholder="@group_username"
                value={targetGroup}
                onChange={(e) => setTargetGroup(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
              />
            </div>

            <div>
              <label htmlFor="scrape-history" className="block text-xs font-medium text-slate-700 mb-1.5">
                الحد الأقصى للسحب (10–500)
              </label>
              <input
                id="scrape-history"
                type="number"
                dir="ltr"
                min={10}
                max={500}
                value={historyLimit}
                onChange={(e) => setHistoryLimit(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700">وضع الاستخراج عبر MTProto (5 محركات)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  { id: 'public_list', title: '1. القائمة العامة (getParticipants)', desc: 'سحب مباشر للأعضاء الظاهرين مع تقسيم الصفحات' },
                  { id: 'message_history', title: '2. سجل الرسائل (getMessages)', desc: 'استخراج المشاركين الفعليين عند إخفاء القائمة' },
                  { id: 'channel_comments', title: '3. تعليقات القناة', desc: 'استخراج المتفاعلين من منشورات مجموعة النقاش' },
                  { id: 'admins_only', title: '4. سحب المشرفين فقط', desc: 'تصفية ChannelParticipantsAdmins' },
                  {
                    id: 'alpha_numeric',
                    title: '5. البحث الأبجدي الشامل A–Z / أ–ي / 0–9',
                    desc: 'تجاوز حد 200 عبر استعلام ChannelParticipantsSearch بـ 26 بادئة',
                  },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setExtractionMode(m.id)}
                  className={`min-h-[56px] p-3 text-right rounded-lg border transition-colors ${
                    extractionMode === m.id ? 'border-sky-600 bg-sky-50/70' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">{m.title}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={scrapeExcludeBots}
                onChange={(e) => setScrapeExcludeBots(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>استبعاد البوتات والمحذوفين تلقائياً</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={scrapeOnlyUsername}
                onChange={(e) => setScrapeOnlyUsername(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>حفظ الأعضاء ذوي المعرّف (@username) فقط</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={scrapeEnrichBios}
                onChange={(e) => setScrapeEnrichBios(e.target.checked)}
                className="w-4 h-4 accent-sky-600"
              />
              <span>إثراء النبذ الشخصية (Bio) فور السحب</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">حفظ في قاعدة بيانات (اختياري)</label>
              <select
                value={legacyTargetDbId}
                onChange={(e) => setLegacyTargetDbId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="">بدون ربط بقاعدة محددة</option>
                {scraperDbs.map((db) => (
                  <option key={db.id} value={db.id}>{db.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">أو إنشاء قاعدة جديدة باسم</label>
              <input
                type="text"
                disabled={Boolean(legacyTargetDbId)}
                value={legacyNewDbName}
                onChange={(e) => setLegacyNewDbName(e.target.value)}
                placeholder="مثال: عملاء الرياض"
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">وسوم (مفصولة بفاصلة)</label>
              <input
                type="text"
                value={legacyTagsText}
                onChange={(e) => setLegacyTagsText(e.target.value)}
                placeholder="سحب-سريع, مهتمين"
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={scrapeBusy || !effectiveScrapeAccId || !targetGroup.trim()}
              onClick={async () => {
                setScrapeBusy(true);
                setScrapeError('');
                setScrapeStatus('');
                try {
                  const tags = legacyTagsText.split(',').map((t) => t.trim()).filter(Boolean);
                  const res = await apiFetch('/api/scraper/extract', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      accountId: effectiveScrapeAccId,
                      targetGroup: targetGroup.trim(),
                      mode: extractionMode,
                      limit: historyLimit,
                      dbId: legacyTargetDbId || undefined,
                      newDbName: !legacyTargetDbId && legacyNewDbName.trim() ? legacyNewDbName.trim() : undefined,
                      tags,
                      options: {
                        excludeBots: scrapeExcludeBots,
                        onlyWithUsername: scrapeOnlyUsername,
                        enrichBios: scrapeEnrichBios,
                      },
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error || 'فشل سحب الأعضاء من تيليغرام.');
                  await onRefreshState();
                  setLegacyNewDbName('');
                  const parts = [`تم استخراج وحفظ ${data.extractedCount ?? 0} عضو فعلي`];
                  if (data.suppressedCount > 0) parts.push(`استبعاد ${data.suppressedCount} بقائمة الحجب`);
                  if (scrapeEnrichBios) parts.push(`إثراء Bio: ${data.enrichedCount ?? 0} (تخطي/بدون: ${data.bioEnrichSkippedCount ?? 0})`);
                  setScrapeStatus(parts.join(' · ') + '.');
                } catch (err) {
                  setScrapeError(err instanceof Error ? err.message : 'تعذر إتمام السحب.');
                } finally {
                  setScrapeBusy(false);
                }
              }}
              className="min-h-[44px] px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              <span>{scrapeBusy ? 'جاري السحب من تيليغرام...' : 'بدء السحب الفعلي وحفظ في SQLite'}</span>
            </button>
            {scrapeStatus && <span className="text-xs text-emerald-700 font-medium">{scrapeStatus}</span>}
            {scrapeError && <span className="text-xs text-rose-700 font-medium">{scrapeError}</span>}
          </div>
            </div>
          </details>
        </div>
      )}

      {/* 5.3 Advanced Import & Export (XLSX/CSV/JSON with Column Mapping & BOM) */}
      {subModule === 'import-export' && (
        <div className="space-y-5">
          <ScraperImportExportPanel onRefreshState={onRefreshState} />
          <details className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 max-w-3xl">
            <summary className="text-xs font-semibold text-slate-700 cursor-pointer">
              استيراد سريع مباشر (CSV/JSON/TXT)
            </summary>
            <div className="mt-3 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">استيراد سريع مباشر</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            ملاحظة تقنية: أوقفت تيليغرام واجهة البحث الجغرافي العام (People Nearby) على مستوى المنصة في أواخر 2024. يمكنك استيراد قوائم الأعضاء المستخرجة محلياً بصيغة CSV أو JSON مباشرة إلى قاعدة البيانات هنا.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <select
              value={legacyTargetDbId}
              onChange={(e) => setLegacyTargetDbId(e.target.value)}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">بدون قاعدة محددة</option>
              {scraperDbs.map((db) => (
                <option key={db.id} value={db.id}>{db.name}</option>
              ))}
            </select>
            <input
              type="text"
              disabled={Boolean(legacyTargetDbId)}
              value={legacyNewDbName}
              onChange={(e) => setLegacyNewDbName(e.target.value)}
              placeholder="أو قاعدة جديدة باسم..."
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 disabled:bg-slate-100"
            />
            <select
              value={quickImportMode}
              onChange={(e) => setQuickImportMode(e.target.value === 'replace' ? 'replace' : 'merge')}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="merge">دمج مع السجلات الحالية</option>
              <option value="replace">استبدال السجلات الحالية</option>
            </select>
          </div>

          <label className="min-h-[56px] px-4 py-3 rounded-xl border border-dashed border-slate-300 hover:border-sky-500 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <Upload className="w-4 h-4 text-sky-600" />
            <span>اختر ملف CSV أو JSON للاستيراد إلى SQLite</span>
            <input
              type="file"
              accept=".csv,.json,.txt"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setScrapeError('');
                setScrapeStatus('');
                try {
                  const text = await file.text();
                  let parsed: AudienceLead[] = [];
                  if (file.name.endsWith('.json')) {
                    const raw = JSON.parse(text);
                    if (Array.isArray(raw)) {
                      parsed = raw.map((r, i) => ({
                        id: String(r.id || `json-${Date.now()}-${i}`),
                        userId: String(r.userId || r.id || `${Date.now()}-${i}`),
                        username: String(r.username || ''),
                        displayName: String(r.displayName || r.name || r.username || 'عضو'),
                        bio: String(r.bio || ''),
                        phone: r.phone ? String(r.phone) : undefined,
                        isBot: Boolean(r.isBot),
                        isAdmin: Boolean(r.isAdmin),
                        isDeleted: Boolean(r.isDeleted),
                        hasPhoto: Boolean(r.hasPhoto),
                        isPremium: Boolean(r.isPremium),
                        lastSeen: 'recently',
                        sourceGroup: String(r.sourceGroup || file.name),
                        inDmFallbackQueue: false,
                      }));
                    }
                  } else {
                    parsed = parseCsvLeads(text, file.name);
                  }
                  if (parsed.length === 0) throw new Error('الملف لا يحتوي على سجلات صالحة.');
                  if (quickImportMode === 'replace') {
                    setPendingQuickImport({ leads: parsed, filename: file.name });
                    setQuickImportConfirmOpen(true);
                    return;
                  }
                  const res = await apiFetch('/api/leads/import', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      leads: parsed,
                      targetDbId: legacyTargetDbId || undefined,
                      newDbName: !legacyTargetDbId && legacyNewDbName.trim() ? legacyNewDbName.trim() : undefined,
                      mode: 'merge',
                    }),
                  });
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error || 'فشل الاستيراد.');
                  await onRefreshState();
                  setLegacyNewDbName('');
                  setScrapeStatus(
                    `تم استيراد ${data.importedCount} عضو من ${file.name}${data.suppressedCount > 0 ? ` (استُبعد ${data.suppressedCount} بقائمة الحجب)` : ''}.`
                  );
                } catch (err) {
                  setScrapeError(err instanceof Error ? err.message : 'تعذر قراءة الملف.');
                }
              }}
            />
          </label>
          {quickImportConfirmOpen && pendingQuickImport && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs space-y-2">
              <div className="font-semibold text-rose-900">
                تأكيد الاستبدال: سيتم حذف السجلات الحالية {legacyTargetDbId ? 'في القاعدة المحددة' : 'بالكامل'} واستبدالها بـ {pendingQuickImport.leads.length} سجل من {pendingQuickImport.filename}.
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setQuickImportConfirmOpen(false);
                    try {
                      const res = await apiFetch('/api/leads/import', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          leads: pendingQuickImport.leads,
                          targetDbId: legacyTargetDbId || undefined,
                          newDbName: !legacyTargetDbId && legacyNewDbName.trim() ? legacyNewDbName.trim() : undefined,
                          mode: 'replace',
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'فشل الاستيراد.');
                      await onRefreshState();
                      setScrapeStatus(
                        `تم الاستبدال واستيراد ${data.importedCount} عضو${data.suppressedCount > 0 ? ` (استُبعد ${data.suppressedCount} بقائمة الحجب)` : ''}.`
                      );
                    } catch (err) {
                      setScrapeError(err instanceof Error ? err.message : 'تعذر الاستبدال.');
                    } finally {
                      setPendingQuickImport(null);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold"
                >
                  تأكيد الاستبدال
                </button>
                <button
                  type="button"
                  onClick={() => { setQuickImportConfirmOpen(false); setPendingQuickImport(null); }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}
          {scrapeStatus && <div className="text-xs text-emerald-700 font-medium">{scrapeStatus}</div>}
          {scrapeError && <div className="text-xs text-rose-700 font-medium">{scrapeError}</div>}
            </div>
          </details>
        </div>
      )}

      {/* 5.2 MTProto Discovery + Bot API Chat Inspector + Recipient Target Groups */}
      {subModule === 'group-finder' && (
        <div className="space-y-4">
          <ScraperRecipientTargetsPanel connectedAccounts={connectedAccounts} />
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Compass className="w-5 h-5 text-sky-600" />
              <span>اكتشاف القنوات والمجموعات المتشابهة عبر MTProto</span>
            </div>
            <p className="text-xs text-slate-600">
              ابحث في فهرس تيليغرام العام بالكلمات المفتاحية أو استخرج القنوات المشابهة لقناة مرجعية عبر واجهة{' '}
              <span className="font-mono-tabular">GetChannelRecommendations</span>.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                aria-label="حساب الاكتشاف"
                value={effectiveScrapeAccId}
                onChange={(e) => setScrapeAccId(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {connectedAccounts.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
                {connectedAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="كلمة مفتاحية للبحث"
                placeholder="كلمة بحث (مثال: تجارة، تقنية)"
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
              <input
                type="text"
                aria-label="قناة مرجعية للمتشابهات"
                placeholder="أو قناة مرجعية (@telegram)"
                value={discoverSeedChannel}
                onChange={(e) => setDiscoverSeedChannel(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <button
                type="button"
                disabled={discoverBusy || !effectiveScrapeAccId || (!discoverQuery.trim() && !discoverSeedChannel.trim())}
                onClick={async () => {
                  setDiscoverBusy(true);
                  setDiscoverErr('');
                  try {
                    const res = await apiFetch('/api/scraper/discover', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountId: effectiveScrapeAccId,
                        query: discoverQuery.trim() || undefined,
                        seedChannel: discoverSeedChannel.trim() || undefined,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر البحث واكتشاف القنوات.');
                    setDiscoveredItems(Array.isArray(data.items) ? data.items : []);
                  } catch (err) {
                    setDiscoverErr(err instanceof Error ? err.message : 'فشل الاكتشاف.');
                  } finally {
                    setDiscoverBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Search className="w-4 h-4" />
                <span>{discoverBusy ? 'جاري البحث...' : 'بحث واكتشاف القنوات'}</span>
              </button>
            </div>
            {discoverErr && <div className="text-xs text-rose-700 font-medium">{discoverErr}</div>}

            {discoveredItems.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    تم تحديد <strong>{selectedDiscoveredHandles.length}</strong> قناة/مجموعة
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const allHandles = discoveredItems
                          .map((c) => (c.username ? (c.username.startsWith('@') ? c.username : `@${c.username}`) : ''))
                          .filter(Boolean);
                        setSelectedDiscoveredHandles((prev) => (prev.length === allHandles.length ? [] : allHandles));
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                    >
                      تحديد / إلغاء الكل
                    </button>
                    <button
                      type="button"
                      disabled={selectedDiscoveredHandles.length === 0}
                      onClick={() => {
                        setTargetGroup(selectedDiscoveredHandles.join('\n'));
                        setWizardInitialMode(selectedDiscoveredHandles.length > 1 ? 'bulk_urls' : 'public_list');
                        onChangeSubModule('members-chat');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold"
                    >
                      إرسال المحددة إلى السحب المتعدد ({selectedDiscoveredHandles.length})
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg px-3">
                  {discoveredItems.map((ch) => {
                    const handle = ch.username ? (ch.username.startsWith('@') ? ch.username : `@${ch.username}`) : '';
                    const isChecked = handle ? selectedDiscoveredHandles.includes(handle) : false;
                    return (
                      <div key={ch.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2.5">
                          {handle && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() =>
                                setSelectedDiscoveredHandles((prev) =>
                                  prev.includes(handle) ? prev.filter((x) => x !== handle) : [...prev, handle]
                                )
                              }
                              className="w-4 h-4 accent-emerald-600"
                            />
                          )}
                          <div>
                            <div className="font-semibold text-sm text-slate-900">
                              {ch.title}{' '}
                              {handle && <span className="font-mono-tabular text-xs font-normal text-sky-700">{handle}</span>}
                            </div>
                            <div className="text-slate-600 font-mono-tabular">
                              {ch.isBroadcast ? 'قناة' : 'مجموعة'} · الأعضاء: {ch.participantsCount.toLocaleString('en-US')}
                            </div>
                          </div>
                        </div>
                        {handle && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setStagedBatchTargets((prev) => {
                                  const lines = prev.split('\n').map((s) => s.trim()).filter(Boolean);
                                  if (lines.includes(handle)) return prev;
                                  return [...lines, handle].join('\n');
                                });
                                onChangeSubModule('batch-join');
                              }}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-medium"
                            >
                              إرسال للانضمام الجماعي
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTargetGroup(handle);
                                setWizardInitialMode('public_list');
                                onChangeSubModule('members-chat');
                              }}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                            >
                              استخدام في السحب
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Bot className="w-5 h-5 text-sky-600" />
              <span>فحص القنوات والمجموعات عبر Bot API (getChat)</span>
            </div>
            {botTokens.length === 0 && (
              <div className="text-xs text-amber-800">
                أضف توكن بوت من @BotFather في تبويب «2.2 البوتات» داخل الخزينة لفحص القنوات والمجموعات العامة مجاناً.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                aria-label="البوت الفاحص"
                value={effectiveBotId}
                onChange={(e) => setInspectBotId(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {botTokens.length === 0 && <option value="">لا يوجد بوت مربوط</option>}
                {botTokens.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.botName} ({b.botUsername})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="معرف القناة أو المجموعة"
                placeholder="@channel_username"
                value={inspectChatId}
                onChange={(e) => setInspectChatId(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <button
                type="button"
                disabled={inspectLoading || !effectiveBotId || !inspectChatId.trim()}
                onClick={async () => {
                  setInspectLoading(true);
                  setInspectError('');
                  setInspectedChat(null);
                  try {
                    const res = await apiFetch(`/api/bots/${effectiveBotId}/chat-info`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ chatId: inspectChatId.trim() }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر جلب معلومات القناة.');
                    setInspectedChat(data.info);
                  } catch (err) {
                    setInspectError(err instanceof Error ? err.message : 'فشل الاستعلام.');
                  } finally {
                    setInspectLoading(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Search className="w-4 h-4" />
                <span>{inspectLoading ? 'جاري الفحص...' : 'جلب البيانات الحقيقية'}</span>
              </button>
            </div>
            {inspectError && <div className="text-xs text-rose-700 font-medium">{inspectError}</div>}
            {inspectedChat && (
              <div className="p-4 rounded-lg bg-slate-50 space-y-1 text-xs">
                <div className="font-bold text-sm text-slate-900">
                  {inspectedChat.title || 'بدون عنوان'}{' '}
                  {inspectedChat.username && <span className="font-mono-tabular text-sky-700">@{inspectedChat.username}</span>}
                </div>
                <div className="font-mono-tabular text-slate-700">
                  عدد الأعضاء الفعلي: <strong>{inspectedChat.memberCount.toLocaleString('en-US')}</strong> · Chat ID: {inspectedChat.id}
                </div>
                {inspectedChat.description && <div className="text-slate-600 pt-1">{inspectedChat.description}</div>}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">المصادر المحفوظة في قاعدة الجمهور ({discoveredSources.length})</h3>
            {discoveredSources.length === 0 ? (
              <div className="text-xs text-slate-500">لم تُسحب أو تُستورد أي مصادر جمهور بعد.</div>
            ) : (
              <div className="divide-y divide-slate-200">
                {discoveredSources.map((src) => (
                  <div key={src.handle} className="py-3 flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono-tabular font-semibold text-slate-900">{src.handle}</span>
                    <span className="font-mono-tabular text-slate-600">{src.count} سجل</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4.4 Real SQLite Leads Export & Channel Post Archiver */}
      {subModule === 'media-archive' && (
        <div className="space-y-4 max-w-4xl">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">أرشفة منشورات القناة والترجمة الفورية بـ Gemini</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                aria-label="حساب الأرشفة"
                value={effectiveScrapeAccId}
                onChange={(e) => setScrapeAccId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {connectedAccounts.length === 0 && <option value="">لا توجد جلسة MTProto متصلة</option>}
                {connectedAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="معرف القناة للأرشفة"
                placeholder="@channel_username"
                value={archiveChannel}
                onChange={(e) => setArchiveChannel(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <input
                type="number"
                aria-label="عدد المنشورات"
                min={5}
                max={100}
                value={archiveLimit}
                onChange={(e) => setArchiveLimit(Number(e.target.value))}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={archiveTranslate}
                  onChange={(e) => setArchiveTranslate(e.target.checked)}
                  className="w-4 h-4 accent-sky-600"
                />
                <span>ترجمة المنشورات تلقائياً إلى العربية عبر Gemini AI</span>
              </label>

              <button
                type="button"
                disabled={archiveBusy || !effectiveScrapeAccId || !archiveChannel.trim()}
                onClick={async () => {
                  setArchiveBusy(true);
                  setArchiveErr('');
                  try {
                    const res = await apiFetch('/api/scraper/messages', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountId: effectiveScrapeAccId,
                        targetGroup: archiveChannel.trim(),
                        limit: archiveLimit,
                        translateToArabic: archiveTranslate,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر أرشفة المنشورات.');
                    setArchivedPosts(Array.isArray(data.items) ? data.items : []);
                    setExportStatus(
                      `تم حفظ ${Array.isArray(data.items) ? data.items.length : 0} منشور في القاعدة${
                        archiveTranslate ? ` (تُرجم ${data.translatedCount ?? 0} منشور)` : ''
                      }.`
                    );
                    await loadArchivedPosts();
                  } catch (err) {
                    setArchiveErr(err instanceof Error ? err.message : 'فشل جلب المنشورات.');
                  } finally {
                    setArchiveBusy(false);
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {archiveBusy ? 'جاري الجلب...' : 'جلب وأرشفة المنشورات'}
              </button>
            </div>
            {archiveErr && <div className="text-xs text-rose-700 font-medium">{archiveErr}</div>}

            {savedArchiveChannels.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="text-xs font-semibold text-slate-700">القنوات المؤرشفة المحفوظة ({savedArchiveChannels.length})</div>
                <div className="flex flex-wrap gap-2">
                  {savedArchiveChannels.map((ch) => (
                    <div key={ch.channel} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-xs">
                      <button
                        type="button"
                        onClick={() => void loadArchivedPosts(ch.channel)}
                        className="font-mono text-slate-800 hover:text-sky-700"
                        dir="ltr"
                      >
                        {ch.channel} ({ch.count})
                      </button>
                      {confirmDeleteChannel === ch.channel ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setArchiveErr('');
                              try {
                                const r = await apiFetch(`/api/scraper-hub/archived-posts/${encodeURIComponent(ch.channel)}`, { method: 'DELETE' });
                                if (!r.ok) {
                                  const d = await r.json().catch(() => ({}));
                                  setArchiveErr(d.error || `تعذر حذف أرشيف القناة ${ch.channel}.`);
                                } else {
                                  setConfirmDeleteChannel(null);
                                  await loadArchivedPosts();
                                }
                              } catch {
                                setArchiveErr('تعذر الاتصال بالخادم أثناء حذف أرشيف القناة.');
                              }
                            }}
                            className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold hover:bg-rose-700"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteChannel(null)}
                            className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-[10px] font-medium hover:bg-slate-50"
                          >
                            إلغاء
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteChannel(ch.channel)}
                          className="text-rose-600 hover:text-rose-800 text-[11px] font-bold px-1"
                          title="حذف أرشيف القناة"
                          aria-label={`حذف أرشيف القناة ${ch.channel}`}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadArchivedPosts()}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    عرض الكل
                  </button>
                </div>
              </div>
            )}

            {archivedPosts.length > 0 && (
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    المنشورات المؤرشفة ({archivedPosts.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const headers = ['channel', 'id', 'dateIso', 'views', 'hasMedia', 'mediaType', 'text', 'translatedText'];
                        const rows = archivedPosts.map((p) =>
                          [p.channel ?? archiveChannel, p.id, p.dateIso, p.views, p.hasMedia, p.mediaType ?? '', p.text, p.translatedText ?? '']
                            .map((v) => sanitizeCsvCell(v))
                            .join(',')
                        );
                        triggerDownload(
                          'omni-channel-archive.csv',
                          `\uFEFF${[headers.join(','), ...rows].join('\n')}`,
                          'text/csv;charset=utf-8'
                        );
                      }}
                      className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>أرشيف CSV (BOM)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          'omni-channel-archive.json',
                          JSON.stringify(archivedPosts, null, 2),
                          'application/json'
                        )
                      }
                      className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>أرشيف JSON</span>
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
                  {archivedPosts.map((p) => (
                    <div key={`${p.channel ?? 'cur'}-${p.id}`} className="py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between text-slate-500 font-mono-tabular">
                        <span>{p.channel ? `${p.channel} · ` : ''}#{p.id} · {p.dateIso.slice(0, 16).replace('T', ' ')}</span>
                        <span>{p.views} مشاهدة {p.hasMedia ? `· ${p.mediaType || 'مرفق'}` : ''}</span>
                      </div>
                      <div className="text-slate-800">{p.translatedText || p.text || 'منشور وسائط بدون نص'}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">تصدير بيانات الجمهور المحفوظة ({leads.length} سجل)</h2>
            <p className="text-xs text-slate-600">
              تنزيل مباشر للسجلات المسحوبة والمستوردة من قاعدة بيانات SQLite بصيغة CSV الآمنة أو JSON.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={leads.length === 0}
                onClick={() => {
                  const csv = buildBomCsv(leads, { delimiter: ',', includeLinks: true, includePhone: true, withBom: true });
                  triggerDownload('omni-leads.csv', csv, 'text/csv;charset=utf-8');
                  setExportStatus(`تم تنزيل ${leads.length} سجل بصيغة CSV (مع UTF-8 BOM وروابط t.me).`);
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>تصدير CSV</span>
              </button>
              <button
                type="button"
                disabled={leads.length === 0}
                onClick={() => {
                  triggerDownload('omni-leads.json', JSON.stringify(leads, null, 2), 'application/json');
                  setExportStatus(`تم تنزيل ${leads.length} سجل بصيغة JSON.`);
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>تصدير JSON</span>
              </button>
            </div>
            {exportStatus && <div className="text-xs text-emerald-700 font-medium">{exportStatus}</div>}
          </div>
        </div>
      )}

      {subModule === 'batch-join' && (
        <BatchJoinerPanel
          accounts={accounts}
          initialTargetsText={stagedBatchTargets}
          onRefreshState={onRefreshState}
          onGoToVault={onGoToVault}
        />
      )}

      {subModule === 'databases' && (
        <ScraperDatabasesPanel leads={leads} onRefreshState={onRefreshState} />
      )}

      {subModule === 'jobs' && <ScraperJobsQueuePanel onHandoff={onHandoffToModule} />}

      {subModule === 'cleaner-exports' && (
        <ScraperCleanerAndExportsPanel onRefreshState={onRefreshState} />
      )}

      {subModule === 'settings' && <ScraperSettingsPanel />}

      {subModule === 'keyword-monitor' && (
        <KeywordMonitorPanel accounts={accounts} databases={scraperDbs} />
      )}

      {subModule === 'discovery-geo' && (
        <DiscoveryGeoPanel accounts={accounts} databases={scraperDbs} />
      )}
    </div>
  );
};
