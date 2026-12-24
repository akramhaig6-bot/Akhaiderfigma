import React, { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, FlaskConical, Play, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  estimateScrapeJob,
  REACTION_EMOJI_PRESETS,
  SCRAPE_MODE_CATALOG,
  type ExtendedExtractionMode,
  type ScrapeTimeWindow,
} from '../../../engine/scraperLogic';
import { evaluateAccountWarmingEligibility } from '../../../engine/warmingAndScraperLogic';
import type {
  InviteLinkCheckResult,
  ScrapeDatabaseSummary,
  ScrapeEngagementType,
  ScrapeFilterPreset,
  ScrapeOutputMode,
  ScrapeSortOrder,
  TelegramAccount,
} from '../../../types/omni';

interface ScraperJobBuilderWizardProps {
  connectedAccounts: TelegramAccount[];
  initialTarget?: string;
  initialMode?: ExtendedExtractionMode;
  onJobCreated: () => void;
  onGoToVault: () => void;
}

const STEPS = [
  { id: 1, label: '1. المصدر' },
  { id: 2, label: '2. الفترة' },
  { id: 3, label: '3. الكمية' },
  { id: 4, label: '4. الفلاتر' },
  { id: 5, label: '5. الحسابات' },
  { id: 6, label: '6. الحفظ' },
];

export const ScraperJobBuilderWizard: React.FC<ScraperJobBuilderWizardProps> = ({
  connectedAccounts,
  initialTarget = '',
  initialMode,
  onJobCreated,
  onGoToVault,
}) => {
  const DRAFT_KEY = 'akhaider_scraper_wizard_draft_v1';
  const [step, setStep] = useState(1);
  const [jobName, setJobName] = useState('');
  const [mode, setMode] = useState<ExtendedExtractionMode>(initialMode || 'public_list');
  const [rawTargets, setRawTargets] = useState(initialTarget);
  const [keywordQuery, setKeywordQuery] = useState('');
  const [timeWindow, setTimeWindow] = useState<ScrapeTimeWindow>('all');
  const [targetLimit, setTargetLimit] = useState(150);

  // Filters (C1, C2, C5, C8)
  const [excludeBots, setExcludeBots] = useState(true);
  const [excludeAdmins, setExcludeAdmins] = useState(false);
  const [onlyWithUsername, setOnlyWithUsername] = useState(false);
  const [requirePhoto, setRequirePhoto] = useState(false);
  const [requirePhone, setRequirePhone] = useState(false);
  const [requireBio, setRequireBio] = useState(false);
  const [enrichBios, setEnrichBios] = useState(false);
  const [minMessagesCount, setMinMessagesCount] = useState(0);
  const [blockedKeywordsInput, setBlockedKeywordsInput] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [reactionEmoji, setReactionEmoji] = useState('');
  const [engagementTypes, setEngagementTypes] = useState<ScrapeEngagementType[]>([]);
  const [scanDepthPosts, setScanDepthPosts] = useState(50);
  const [autoJoin, setAutoJoin] = useState(false);
  const [autoLeave, setAutoLeave] = useState(false);
  const [outputMode, setOutputMode] = useState<ScrapeOutputMode>('merged');
  const [sortOrder, setSortOrder] = useState<ScrapeSortOrder>('default');
  const [perUrlMinMsgs, setPerUrlMinMsgs] = useState<Record<string, number>>({});
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [fetchDelayMs, setFetchDelayMs] = useState(400);
  const [maxRetries, setMaxRetries] = useState(2);
  const [maxErrorsStopLimit, setMaxErrorsStopLimit] = useState(10);
  const [inviteChecks, setInviteChecks] = useState<InviteLinkCheckResult[]>([]);
  const [checkingInvites, setCheckingInvites] = useState(false);

  // Accounts pool
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);

  // Destination DB & output
  const [databases, setDatabases] = useState<ScrapeDatabaseSummary[]>([]);
  const [targetDbId, setTargetDbId] = useState('');
  const [newDbName, setNewDbName] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | 'json'>('xlsx');
  const [dryRun, setDryRun] = useState(false);

  // Presets
  const [presets, setPresets] = useState<ScrapeFilterPreset[]>([]);
  const [presetName, setPresetName] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [draftRestored, setDraftRestored] = useState(false);

  const applyServerDefaults = (s: Record<string, unknown>) => {
    if (typeof s.defaultExcludeBots === 'boolean') setExcludeBots(s.defaultExcludeBots);
    if (typeof s.defaultExcludeDeleted === 'boolean' && s.defaultExcludeDeleted) setExcludeBots(true);
    if (typeof s.defaultOnlyUsername === 'boolean') setOnlyWithUsername(s.defaultOnlyUsername);
    if (typeof s.fetchDelayMs === 'number') setFetchDelayMs(s.fetchDelayMs);
    if (typeof s.maxRetries === 'number') setMaxRetries(s.maxRetries);
    if (s.defaultExportFormat === 'csv' || s.defaultExportFormat === 'xlsx' || s.defaultExportFormat === 'json') {
      setExportFormat(s.defaultExportFormat);
    }
  };

  useEffect(() => {
    if (initialTarget) setRawTargets(initialTarget);
  }, [initialTarget]);

  useEffect(() => {
    if (initialMode) setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (selectedAccountIds.length === 0 && connectedAccounts.length > 0) {
      const firstEligible = connectedAccounts.find((a) => evaluateAccountWarmingEligibility(a, { requireConnected: true }).eligible);
      if (firstEligible) {
        setSelectedAccountIds([firstEligible.id]);
      }
    }
  }, [connectedAccounts, selectedAccountIds.length]);

  useEffect(() => {
    let restored = false;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (!initialTarget && typeof d.rawTargets === 'string') setRawTargets(d.rawTargets);
        if (!initialMode && typeof d.mode === 'string') setMode(d.mode as ExtendedExtractionMode);
        if (typeof d.jobName === 'string') setJobName(d.jobName);
        if (typeof d.keywordQuery === 'string') setKeywordQuery(d.keywordQuery);
        if (typeof d.timeWindow === 'string') setTimeWindow(d.timeWindow as ScrapeTimeWindow);
        if (typeof d.targetLimit === 'number') setTargetLimit(d.targetLimit);
        if (typeof d.excludeBots === 'boolean') setExcludeBots(d.excludeBots);
        if (typeof d.excludeAdmins === 'boolean') setExcludeAdmins(d.excludeAdmins);
        if (typeof d.onlyWithUsername === 'boolean') setOnlyWithUsername(d.onlyWithUsername);
        if (typeof d.requirePhoto === 'boolean') setRequirePhoto(d.requirePhoto);
        if (typeof d.requirePhone === 'boolean') setRequirePhone(d.requirePhone);
        if (typeof d.requireBio === 'boolean') setRequireBio(d.requireBio);
        if (typeof d.enrichBios === 'boolean') setEnrichBios(d.enrichBios);
        if (typeof d.minMessagesCount === 'number') setMinMessagesCount(d.minMessagesCount);
        if (typeof d.blockedKeywordsInput === 'string') setBlockedKeywordsInput(d.blockedKeywordsInput);
        if (typeof d.useRegex === 'boolean') setUseRegex(d.useRegex);
        if (typeof d.scanDepthPosts === 'number') setScanDepthPosts(d.scanDepthPosts);
        if (typeof d.fetchDelayMs === 'number') setFetchDelayMs(d.fetchDelayMs);
        if (typeof d.maxRetries === 'number') setMaxRetries(d.maxRetries);
        if (typeof d.maxErrorsStopLimit === 'number') setMaxErrorsStopLimit(d.maxErrorsStopLimit);
        if (typeof d.tagsInput === 'string') setTagsInput(d.tagsInput);
        if (typeof d.exportFormat === 'string') setExportFormat(d.exportFormat as 'csv' | 'xlsx' | 'json');
        restored = true;
        setDraftRestored(true);
      }
    } catch {
      // ignore corrupted draft
    }

    void (async () => {
      try {
        const [dbRes, prRes, setRes] = await Promise.all([
          apiFetch('/api/scraper-hub/databases'),
          apiFetch('/api/scraper-hub/presets'),
          apiFetch('/api/scraper-hub/settings'),
        ]);
        if (dbRes.ok) {
          const dj = await dbRes.json();
          setDatabases(dj.databases || []);
        } else {
          setErr('تعذر تحميل قواعد البيانات المتاحة.');
        }
        if (prRes.ok) {
          const pj = await prRes.json();
          setPresets(pj.presets || []);
        } else {
          setErr((prev) => prev || 'تعذر تحميل القوالب المحفوظة.');
        }
        if (setRes.ok && !restored) {
          const sj = await setRes.json();
          if (sj.settings) applyServerDefaults(sj.settings);
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'تعذر تحميل إعدادات معالج الاستخراج.');
      }
    })();
  }, [initialMode, initialTarget]);

  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          jobName,
          mode,
          rawTargets,
          keywordQuery,
          timeWindow,
          targetLimit,
          excludeBots,
          excludeAdmins,
          onlyWithUsername,
          requirePhoto,
          requirePhone,
          requireBio,
          enrichBios,
          minMessagesCount,
          blockedKeywordsInput,
          useRegex,
          scanDepthPosts,
          fetchDelayMs,
          maxRetries,
          maxErrorsStopLimit,
          tagsInput,
          exportFormat,
        })
      );
    } catch {
      // ignore storage quota
    }
  }, [
    jobName, mode, rawTargets, keywordQuery, timeWindow, targetLimit,
    excludeBots, excludeAdmins, onlyWithUsername, requirePhoto, requirePhone,
    requireBio, enrichBios, minMessagesCount, blockedKeywordsInput, useRegex,
    scanDepthPosts, fetchDelayMs, maxRetries, maxErrorsStopLimit, tagsInput, exportFormat,
  ]);

  const currentModeMeta = SCRAPE_MODE_CATALOG.find((m) => m.id === mode) ?? SCRAPE_MODE_CATALOG[0];
  const parsedTargets = rawTargets
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const estimate = estimateScrapeJob({
    mode,
    targetCount: mode === 'my_dialogs' ? 1 : Math.max(1, parsedTargets.length),
    limitPerTarget: targetLimit,
    accountCount: Math.max(1, selectedAccountIds.length),
    delayMs: Math.max(100, Math.min(10000, fetchDelayMs || 400)),
    autoJoin,
    enrichBios,
    scanDepthPosts,
  });

  const buildFilterPayload = () => {
    const perUrlFilters: Record<string, { minMessagesCount: number }> = {};
    for (const [url, minVal] of Object.entries(perUrlMinMsgs)) {
      if (minVal > 0) perUrlFilters[url] = { minMessagesCount: minVal };
    }
    return {
      excludeBots,
      excludeAdmins,
      onlyWithUsername,
      requirePhoto,
      requirePhone,
      requireBio,
      enrichBios,
      minMessagesCount: minMessagesCount > 0 ? minMessagesCount : undefined,
      keywordQuery: keywordQuery.trim() || undefined,
      blockedKeywords: blockedKeywordsInput
        .split(/[,،]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      useRegex,
      reactionEmoji: reactionEmoji.trim() || undefined,
      engagementTypes: engagementTypes.length > 0 ? engagementTypes : undefined,
      scanDepthPosts: scanDepthPosts > 0 ? scanDepthPosts : undefined,
      autoJoin,
      autoLeave,
      outputMode,
      sortOrder,
      perUrlFilters: Object.keys(perUrlFilters).length > 0 ? perUrlFilters : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      fetchDelayMs: Math.max(100, Math.min(10000, fetchDelayMs || 400)),
      maxRetries: Math.max(0, Math.min(10, maxRetries)),
      maxErrorsStopLimit: Math.max(1, Math.min(100, maxErrorsStopLimit)),
    };
  };

  const buildPresetConfigJson = () =>
    JSON.stringify({
      mode,
      timeWindow,
      targetLimit,
      exportFormat,
      outputMode,
      sortOrder,
      autoJoin,
      autoLeave,
      scanDepthPosts,
      reactionEmoji,
      engagementTypes,
      dateFrom,
      dateTo,
      fetchDelayMs,
      maxRetries,
      maxErrorsStopLimit,
      keywordQuery,
      perUrlMinMsgs,
    });

  const handleSavePreset = async () => {
    if (!presetName.trim()) return;
    setErr('');
    try {
      const res = await apiFetch('/api/scraper-hub/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: presetName.trim(),
          filters: buildFilterPayload(),
          configJson: buildPresetConfigJson(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.preset) {
        setPresets((prev) => [data.preset, ...prev]);
        setPresetName('');
        setMsg('تم حفظ الإعداد الكامل (الفلاتر + نمط التشغيل) كقالب.');
      } else {
        setErr(data.error || 'تعذر حفظ الإعداد.');
      }
    } catch {
      setErr('تعذر الاتصال بالخادم أثناء حفظ القالب.');
    }
  };

  const applyPreset = (p: ScrapeFilterPreset) => {
    const f = p.filters || {};
    setExcludeBots(f.excludeBots !== false);
    setExcludeAdmins(Boolean(f.excludeAdmins));
    setOnlyWithUsername(Boolean(f.onlyWithUsername));
    setRequirePhoto(Boolean(f.requirePhoto));
    setRequirePhone(Boolean(f.requirePhone));
    setRequireBio(Boolean(f.requireBio));
    setEnrichBios(Boolean(f.enrichBios));
    setMinMessagesCount(f.minMessagesCount || 0);
    setBlockedKeywordsInput((f.blockedKeywords || []).join(', '));
    setUseRegex(Boolean(f.useRegex));
    setReactionEmoji(f.reactionEmoji || '');
    setEngagementTypes(f.engagementTypes || []);
    if (f.scanDepthPosts) setScanDepthPosts(f.scanDepthPosts);
    if (p.configJson && p.configJson !== '{}') {
      try {
        const cfg = JSON.parse(p.configJson) as Record<string, unknown>;
        if (typeof cfg.mode === 'string') setMode(cfg.mode as ExtendedExtractionMode);
        if (typeof cfg.timeWindow === 'string') setTimeWindow(cfg.timeWindow as ScrapeTimeWindow);
        if (typeof cfg.targetLimit === 'number') setTargetLimit(cfg.targetLimit);
        if (typeof cfg.exportFormat === 'string') setExportFormat(cfg.exportFormat as 'csv' | 'xlsx' | 'json');
        if (typeof cfg.outputMode === 'string') setOutputMode(cfg.outputMode as ScrapeOutputMode);
        if (typeof cfg.sortOrder === 'string') setSortOrder(cfg.sortOrder as ScrapeSortOrder);
        if (typeof cfg.autoJoin === 'boolean') setAutoJoin(cfg.autoJoin);
        if (typeof cfg.autoLeave === 'boolean') setAutoLeave(cfg.autoLeave);
        if (typeof cfg.dateFrom === 'string') setDateFrom(cfg.dateFrom);
        if (typeof cfg.dateTo === 'string') setDateTo(cfg.dateTo);
        if (typeof cfg.fetchDelayMs === 'number') setFetchDelayMs(cfg.fetchDelayMs);
        if (typeof cfg.maxRetries === 'number') setMaxRetries(cfg.maxRetries);
        if (typeof cfg.maxErrorsStopLimit === 'number') setMaxErrorsStopLimit(cfg.maxErrorsStopLimit);
        if (typeof cfg.keywordQuery === 'string') setKeywordQuery(cfg.keywordQuery);
        if (cfg.perUrlMinMsgs && typeof cfg.perUrlMinMsgs === 'object') {
          setPerUrlMinMsgs(cfg.perUrlMinMsgs as Record<string, number>);
        }
      } catch {
        // ignore invalid json
      }
    }
    setMsg(`تم استيراد القالب: ${p.name}`);
  };

  const handleRunPresetNow = async (p: ScrapeFilterPreset) => {
    let cfg: Record<string, unknown> = {};
    try {
      cfg = p.configJson ? (JSON.parse(p.configJson) as Record<string, unknown>) : {};
    } catch {
      cfg = {};
    }
    const effectiveMode = (typeof cfg.mode === 'string' ? cfg.mode : mode) as ExtendedExtractionMode;
    applyPreset(p);
    if (effectiveMode !== 'my_dialogs' && parsedTargets.length === 0) {
      setErr('أدخل رابطاً/هدفاً واحداً على الأقل في الخطوة 1 قبل التشغيل الفوري.');
      setStep(1);
      return;
    }
    if (selectedAccountIds.length === 0) {
      setErr('اختر حساباً متصلاً ومؤهلاً واحداً على الأقل في الخطوة 5 قبل التشغيل الفوري.');
      setStep(5);
      return;
    }
    setSubmitting(true);
    try {
      const mergedFilters = {
        ...(p.filters || buildFilterPayload()),
        ...(typeof cfg.dateFrom === 'string' && cfg.dateFrom ? { dateFrom: cfg.dateFrom } : {}),
        ...(typeof cfg.dateTo === 'string' && cfg.dateTo ? { dateTo: cfg.dateTo } : {}),
        ...(typeof cfg.fetchDelayMs === 'number' ? { fetchDelayMs: cfg.fetchDelayMs } : {}),
        ...(typeof cfg.maxRetries === 'number' ? { maxRetries: cfg.maxRetries } : {}),
        ...(typeof cfg.maxErrorsStopLimit === 'number' ? { maxErrorsStopLimit: cfg.maxErrorsStopLimit } : {}),
        ...(typeof cfg.keywordQuery === 'string' && cfg.keywordQuery ? { keywordQuery: cfg.keywordQuery } : {}),
      };
      const res = await apiFetch('/api/scraper-hub/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${p.name} — تشغيل فوري`,
          mode: effectiveMode,
          targets: effectiveMode === 'my_dialogs' ? ['my_dialogs'] : parsedTargets,
          accountIds: selectedAccountIds,
          timeWindow: (cfg.timeWindow as ScrapeTimeWindow) || timeWindow,
          targetLimit: typeof cfg.targetLimit === 'number' ? cfg.targetLimit : targetLimit,
          filters: mergedFilters,
          exportFormat: (cfg.exportFormat as 'csv' | 'xlsx' | 'json') || exportFormat,
          outputMode: (cfg.outputMode as ScrapeOutputMode) || outputMode,
          sortOrder: (cfg.sortOrder as ScrapeSortOrder) || sortOrder,
          autoJoin: typeof cfg.autoJoin === 'boolean' ? cfg.autoJoin : autoJoin,
          autoLeave: typeof cfg.autoLeave === 'boolean' ? cfg.autoLeave : autoLeave,
          dryRun: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل القالب.');
      setMsg(`تم إطلاق مهمة فورية من القالب «${p.name}».`);
      onJobCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر التشغيل الفوري.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePreset = async (id: string) => {
    setErr('');
    try {
      const res = await apiFetch(`/api/scraper-hub/presets/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف القالب.');
      setPresets((prev) => prev.filter((p) => p.id !== id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل حذف القالب.');
    }
  };

  const handlePrecheckInvites = async () => {
    const acc = selectedAccountIds[0] || connectedAccounts[0]?.id;
    if (!acc || parsedTargets.length === 0) {
      setErr('أدخل رابطاً واختر حساباً متصلاً لفحص الروابط.');
      return;
    }
    setCheckingInvites(true);
    setErr('');
    try {
      const res = await apiFetch('/api/scraper-hub/check-invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: acc, targets: parsedTargets }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر فحص الروابط.');
      setInviteChecks(Array.isArray(data.results) ? data.results : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل الفحص المسبق.');
    } finally {
      setCheckingInvites(false);
    }
  };

  const handleLaunch = async (runAsDryRun: boolean) => {
    setErr('');
    setMsg('');
    if (mode !== 'my_dialogs' && parsedTargets.length === 0) {
      setErr('أدخل رابطاً أو معرف مجموعة/قناة واحد على الأقل في الخطوة 1.');
      setStep(1);
      return;
    }
    if (selectedAccountIds.length === 0) {
      setErr('اختر حساباً متصلاً واحداً على الأقل في الخطوة 5.');
      setStep(5);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch('/api/scraper-hub/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: jobName.trim() || `${currentModeMeta.label} (${parsedTargets[0] || 'حواراتي'})`,
          mode,
          targets: mode === 'my_dialogs' ? ['my_dialogs'] : parsedTargets,
          accountIds: selectedAccountIds,
          timeWindow,
          targetLimit,
          filters: buildFilterPayload(),
          targetDbId: targetDbId || null,
          targetDbName: !targetDbId ? newDbName.trim() : '',
          tags: tagsInput.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
          exportFormat,
          outputMode,
          sortOrder,
          autoJoin,
          autoLeave,
          dryRun: runAsDryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إطلاق مهمة الجمع.');
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      setDraftRestored(false);
      setMsg(runAsDryRun ? 'تم إطلاق التشغيل التجريبي في الطابور الخلفي.' : 'تم إطلاق مهمة الجمع في الطابور الخلفي بنجاح.');
      onJobCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر إطلاق المهمة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
      {connectedAccounts.length === 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <span>السحب المباشر من تيليغرام يتطلب حساباً متصلاً بجلسة MTProto فعلية.</span>
          <button type="button" onClick={onGoToVault} className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold">
            ربط حساب في الخزينة
          </button>
        </div>
      )}

      {/* 6-step bar */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
        {STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setStep(s.id)}
            className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              step === s.id
                ? 'bg-slate-900 text-white'
                : step > s.id
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {step > s.id && <Check className="w-3 h-3 inline ms-1" />}
            {s.label}
          </button>
        ))}
      </div>

      {draftRestored && (
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
          <span>تم استرجاع مسودة المعالج المحفوظة تلقائياً.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const res = await apiFetch('/api/scraper-hub/settings');
                if (res.ok) {
                  const sj = await res.json();
                  if (sj.settings) applyServerDefaults(sj.settings);
                  setMsg('تم تطبيق الإعدادات الافتراضية من تبويب 5.9.');
                }
              }}
              className="text-sky-700 font-semibold hover:underline"
            >
              تطبيق الافتراضيات
            </button>
            <button
              type="button"
              onClick={() => {
                try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
                setDraftRestored(false);
              }}
              className="text-slate-500 hover:text-slate-800"
            >
              إخفاء
            </button>
          </div>
        </div>
      )}

      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}

      {/* Step 1: Source */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {SCRAPE_MODE_CATALOG.map((m) => {
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`text-right p-3 rounded-xl border transition-colors ${
                    active ? 'border-sky-600 bg-sky-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{m.label}</span>
                    {m.requiresJoin && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">يتطلب انضمام</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">{m.description}</p>
                </button>
              );
            })}
          </div>

          {mode === 'channel_reactions' && (
            <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200 space-y-2">
              <div className="text-xs font-bold text-sky-900">تخصيص رمز التفاعل (Emoji-Specific Reaction Scraper)</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReactionEmoji('')}
                  className={`px-2.5 py-1 rounded-lg text-xs border ${!reactionEmoji ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 text-slate-700'}`}
                >
                  كل التفاعلات
                </button>
                {REACTION_EMOJI_PRESETS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setReactionEmoji(em)}
                    className={`px-2.5 py-1 rounded-lg text-sm border ${reactionEmoji === em ? 'bg-sky-600 text-white border-sky-600' : 'bg-white border-slate-200 hover:bg-slate-50'}`}
                  >
                    {em}
                  </button>
                ))}
                <input
                  type="text"
                  value={reactionEmoji}
                  onChange={(e) => setReactionEmoji(e.target.value)}
                  placeholder="أو لصق رمز"
                  className="w-24 px-2 py-1 rounded-lg border border-slate-300 text-xs bg-white"
                />
              </div>
            </div>
          )}

          {(mode === 'repliers_forwarders' || engagementTypes.includes('forward')) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              ملاحظة MTProto: بعض المستخدمين يخفون هويتهم في الرسائل المحوّلة عبر إعدادات الخصوصية، كما لا تعرض تيليغرام قائمة المحوّلين الأفراد من القنوات العامة عبر API. يتم استخراج المردّدين والمحوّلين الظاهرين فقط.
            </div>
          )}

          {mode !== 'my_dialogs' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="wizard-targets" className="block text-xs font-semibold text-slate-700">
                  {currentModeMeta.requiresMultipleTargets
                    ? 'الروابط / المعرفات (سطر لكل هدف)'
                    : 'رابط أو معرف المجموعة / القناة (يمكن إدخال أكثر من هدف)'}
                </label>
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={autoJoin} onChange={(e) => setAutoJoin(e.target.checked)} />
                    <span>انضمام تلقائي (يحترم السقف اليومي)</span>
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={autoLeave} onChange={(e) => setAutoLeave(e.target.checked)} />
                    <span>مغادرة تلقائية بعد السحب</span>
                  </label>
                  <button
                    type="button"
                    disabled={checkingInvites || parsedTargets.length === 0 || connectedAccounts.length === 0}
                    onClick={() => void handlePrecheckInvites()}
                    className="px-2.5 py-1 rounded border border-sky-200 bg-sky-50 text-sky-900 font-semibold disabled:opacity-50"
                  >
                    {checkingInvites ? 'جاري الفحص...' : 'فحص مسبق للروابط'}
                  </button>
                </div>
              </div>
              <textarea
                id="wizard-targets"
                rows={3}
                value={rawTargets}
                onChange={(e) => setRawTargets(e.target.value)}
                placeholder={'@target_group\nhttps://t.me/another_channel\nhttps://t.me/+PrivateInviteHash'}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                dir="ltr"
              />
              {inviteChecks.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-[11px]">
                  {inviteChecks.map((c) => {
                    const labels: Record<string, { text: string; cls: string }> = {
                      valid: { text: 'صالح', cls: 'text-emerald-700' },
                      already_joined: { text: 'منضم مسبقاً', cls: 'text-sky-700' },
                      request_needed: { text: 'يتطلب موافقة', cls: 'text-amber-700' },
                      expired: { text: 'منتهي', cls: 'text-rose-700' },
                      invalid: { text: 'غير صالح', cls: 'text-rose-700' },
                      error: { text: 'خطأ', cls: 'text-slate-600' },
                    };
                    const l = labels[c.status] || { text: c.status, cls: 'text-slate-600' };
                    return (
                      <div key={c.target} className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <span dir="ltr" className="font-mono text-slate-800">{c.target} {c.title ? `— ${c.title}` : ''}</span>
                        <span className={`${l.cls} font-semibold`}>
                          {l.text}{c.error ? ` (${c.error})` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {currentModeMeta.requiresKeyword && (
            <div>
              <label htmlFor="wizard-keyword" className="block text-xs font-semibold text-slate-700 mb-1.5">
                الكلمة المفتاحية للبحث داخل سجل الرسائل
              </label>
              <input
                id="wizard-keyword"
                type="text"
                value={keywordQuery}
                onChange={(e) => setKeywordQuery(e.target.value)}
                placeholder="مثال: سعر، اشتراك، برمجة"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          )}
        </div>
      )}

      {/* Step 2: Time window */}
      {step === 2 && (
        <div className="space-y-3">
          <p className="text-xs text-slate-600">حدد الفترة الزمنية لفلترة النشاط والرسائل والتعليقات:</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { id: '72h' as const, label: 'آخر 72 ساعة' },
              { id: '7d' as const, label: 'آخر 7 أيام' },
              { id: '30d' as const, label: 'آخر 30 يوماً' },
              { id: 'all' as const, label: 'كامل الفترة' },
            ].map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setTimeWindow(w.id)}
                className={`min-h-[48px] px-3 rounded-xl border text-xs font-semibold ${
                  timeWindow === w.id ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="wizard-date-from" className="block text-xs font-semibold text-slate-700 mb-1">
                تاريخ البداية (اختياري)
              </label>
              <input
                id="wizard-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="wizard-date-to" className="block text-xs font-semibold text-slate-700 mb-1">
                تاريخ النهاية (اختياري)
              </label>
              <input
                id="wizard-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Quantity & estimate */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div>
                <label htmlFor="wizard-limit" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  الكمية المطلوبة لكل هدف (10 – 2000)
                </label>
                <input
                  id="wizard-limit"
                  type="number"
                  min={10}
                  max={2000}
                  value={targetLimit}
                  onChange={(e) => setTargetLimit(Math.max(10, Math.min(2000, Number(e.target.value) || 10)))}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-700 font-semibold">تأخير الطلب (ms)</span>
                  <input
                    id="wizard-delay-ms"
                    type="number"
                    min={100}
                    max={10000}
                    value={fetchDelayMs}
                    onChange={(e) => setFetchDelayMs(Math.max(100, Math.min(10000, Number(e.target.value) || 400)))}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-700 font-semibold">المحاولات (0–10)</span>
                  <input
                    id="wizard-retries"
                    type="number"
                    min={0}
                    max={10}
                    value={maxRetries}
                    onChange={(e) => setMaxRetries(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-700 font-semibold">إيقاف بعد أخطاء (1–100)</span>
                  <input
                    id="wizard-stop-errors"
                    type="number"
                    min={1}
                    max={100}
                    value={maxErrorsStopLimit}
                    onChange={(e) => setMaxErrorsStopLimit(Math.max(1, Math.min(100, Number(e.target.value) || 10)))}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular"
                  />
                </label>
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1.5">
              <div className="font-bold text-slate-900">معاينة المدة والطلبات التقديرية</div>
              <div className="flex justify-between">
                <span className="text-slate-600">المدة التقديرية</span>
                <span className="font-mono-tabular font-semibold">{estimate.estimatedDurationSec} ثانية</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">إجمالي الطلبات المتوقعة</span>
                <span className="font-mono-tabular font-semibold">{estimate.estimatedRequests}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">مصادر تتطلب انضمام</span>
                <span className="font-mono-tabular font-semibold">{estimate.requiresJoinCount}</span>
              </div>
            </div>
          </div>
          {estimate.warning && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">{estimate.warning}</div>
          )}
        </div>
      )}

      {/* Step 4: Filters + Presets */}
      {step === 4 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 text-xs">
            {[
              { label: 'استبعاد البوتات والمحذوفين', checked: excludeBots, set: setExcludeBots },
              { label: 'استبعاد المشرفين', checked: excludeAdmins, set: setExcludeAdmins },
              { label: 'يوزرنيم فقط', checked: onlyWithUsername, set: setOnlyWithUsername },
              { label: 'بصورة شخصية', checked: requirePhoto, set: setRequirePhoto },
              { label: 'برقم هاتف ظاهر', checked: requirePhone, set: setRequirePhone },
              { label: 'بـ Bio غير فارغ', checked: requireBio, set: setRequireBio },
              { label: 'إثراء البايو تلقائياً', checked: enrichBios, set: setEnrichBios },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" checked={item.checked} onChange={(e) => item.set(e.target.checked)} />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="wizard-blocked" className="block text-xs font-semibold text-slate-700 mb-1">
                كلمات مستبعدة (أو تعبير Regex)
              </label>
              <input
                id="wizard-blocked"
                type="text"
                value={blockedKeywordsInput}
                onChange={(e) => setBlockedKeywordsInput(e.target.value)}
                placeholder="bot, spam, إعلان"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 mt-1.5 cursor-pointer">
                <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
                <span>تفعيل نمط Regex المتقدم</span>
              </label>
            </div>
            <div>
              <label htmlFor="wizard-min-msgs" className="block text-xs font-semibold text-slate-700 mb-1">
                الحد الأدنى لعدد الرسائل
              </label>
              <input
                id="wizard-min-msgs"
                type="number"
                min={0}
                value={minMessagesCount}
                onChange={(e) => setMinMessagesCount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div>
              <div className="font-semibold text-slate-700 mb-1.5">أنواع التفاعل المستهدفة (C2)</div>
              <div className="flex flex-wrap gap-2">
                {([
                  { id: 'comment', label: 'تعليقات' },
                  { id: 'reaction', label: 'تفاعلات' },
                  { id: 'reply', label: 'ردود' },
                  { id: 'forward', label: 'تحويلات' },
                ] as const).map((et) => {
                  const active = engagementTypes.includes(et.id);
                  return (
                    <label key={et.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer ${active ? 'bg-sky-50 border-sky-500 text-sky-900' : 'bg-white border-slate-200'}`}>
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() =>
                          setEngagementTypes((prev) =>
                            prev.includes(et.id) ? prev.filter((x) => x !== et.id) : [...prev, et.id]
                          )
                        }
                      />
                      <span>{et.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <label htmlFor="wizard-scan-depth" className="block font-semibold text-slate-700 mb-1.5">
                عمق الفحص (عدد المنشورات / الرسائل 10–1000)
              </label>
              <input
                id="wizard-scan-depth"
                type="number"
                min={10}
                max={1000}
                value={scanDepthPosts}
                onChange={(e) => setScanDepthPosts(Math.max(10, Math.min(1000, Number(e.target.value) || 50)))}
                className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
          </div>

          {parsedTargets.length > 1 && (
            <details className="border border-slate-200 rounded-xl p-3 text-xs">
              <summary className="font-semibold text-slate-700 cursor-pointer">
                فلاتر مخصصة لكل رابط على حدة ({parsedTargets.length} روابط)
              </summary>
              <div className="mt-2 space-y-2">
                {parsedTargets.map((url) => (
                  <div key={url} className="flex items-center justify-between gap-2">
                    <span dir="ltr" className="font-mono text-slate-700 truncate">{url}</span>
                    <label className="flex items-center gap-1.5 shrink-0">
                      <span className="text-slate-500">حد أدنى رسائل:</span>
                      <input
                        type="number"
                        min={0}
                        value={perUrlMinMsgs[url] ?? 0}
                        onChange={(e) =>
                          setPerUrlMinMsgs((prev) => ({ ...prev, [url]: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-16 px-2 py-1 rounded border border-slate-300 font-mono-tabular"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </details>
          )}

          <div className="border-t border-slate-200 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="اسم لحفظ الإعداد الكامل كقالب (فلاتر + وضع + عمق)..."
                className="flex-1 min-w-[200px] min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleSavePreset()}
                className="min-h-[38px] px-3 rounded-lg bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>حفظ القالب</span>
              </button>
            </div>
            {presets.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {presets.map((p) => (
                  <div key={p.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-xs">
                    <button type="button" onClick={() => applyPreset(p)} className="font-medium text-slate-800 hover:text-sky-700">
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRunPresetNow(p)}
                      className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-semibold hover:bg-emerald-700"
                      title="تشغيل فوري لهذا القالب"
                    >
                      تشغيل
                    </button>
                    <button type="button" onClick={() => void handleDeletePreset(p.id)} aria-label={`حذف قالب ${p.name}`} className="text-slate-400 hover:text-rose-600">
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Step 5: Multi-account Pool */}
      {step === 5 && (
        <div className="space-y-3">
          <p className="text-xs text-slate-600">اختر حساباً واحداً أو أكثر للتوزيع الدوري التلقائي بين الأهداف:</p>
          {connectedAccounts.length === 0 ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
              لا توجد حسابات متصلة حالياً. اربط حساباً من مركز الحسابات.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {connectedAccounts.map((acc) => {
                const checked = selectedAccountIds.includes(acc.id);
                const elig = evaluateAccountWarmingEligibility(acc, { requireConnected: true });
                return (
                  <label
                    key={acc.id}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-xs ${
                      !elig.eligible
                        ? 'border-amber-200 bg-amber-50/50 cursor-pointer'
                        : checked
                        ? 'border-sky-600 bg-sky-50 cursor-pointer'
                        : 'border-slate-200 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedAccountIds((prev) =>
                          prev.includes(acc.id) ? prev.filter((id) => id !== acc.id) : [...prev, acc.id]
                        )
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{acc.displayName}</div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">{acc.phone}</div>
                      <div className={`text-[10px] font-semibold mt-0.5 ${elig.eligible ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {elig.eligible ? 'جاهز للسحب' : elig.reasonAr || 'غير مؤهل حالياً'}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Step 6: Target Database & Launch */}
      {step === 6 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="wizard-jobname" className="block text-xs font-semibold text-slate-700 mb-1">اسم المهمة</label>
              <input
                id="wizard-jobname"
                type="text"
                value={jobName}
                onChange={(e) => setJobName(e.target.value)}
                placeholder="مثال: سحب مهتمي التسويق"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label htmlFor="wizard-db" className="block text-xs font-semibold text-slate-700 mb-1">قاعدة البيانات الهدف</label>
              <select
                id="wizard-db"
                value={targetDbId}
                onChange={(e) => setTargetDbId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="">إنشاء قاعدة جديدة...</option>
                {databases.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.leadCount} سجل)</option>
                ))}
              </select>
            </div>
            {!targetDbId && (
              <div>
                <label htmlFor="wizard-newdb" className="block text-xs font-semibold text-slate-700 mb-1">اسم قاعدة البيانات الجديدة</label>
                <input
                  id="wizard-newdb"
                  type="text"
                  value={newDbName}
                  onChange={(e) => setNewDbName(e.target.value)}
                  placeholder="قاعدة عملاء الربع الأول"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            )}
            <div>
              <label htmlFor="wizard-tags" className="block text-xs font-semibold text-slate-700 mb-1">وسوم (مفصولة بفاصلة)</label>
              <input
                id="wizard-tags"
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="تسويق, خليجي, نشط"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label htmlFor="wizard-exportfmt" className="block text-xs font-semibold text-slate-700 mb-1">صيغة التصدير المفضلة</label>
              <select
                id="wizard-exportfmt"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'csv' | 'xlsx' | 'json')}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="xlsx">Excel (XLSX + KPI)</option>
                <option value="csv">CSV (UTF-8 BOM)</option>
                <option value="json">JSON</option>
              </select>
            </div>
            <div>
              <label htmlFor="wizard-outputmode" className="block text-xs font-semibold text-slate-700 mb-1">نمط الإخراج متعدد المصادر</label>
              <select
                id="wizard-outputmode"
                value={outputMode}
                onChange={(e) => setOutputMode(e.target.value as ScrapeOutputMode)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="merged">دمج الكل في ملف واحد</option>
                <option value="separate_files">ملف منفصل لكل رابط</option>
                <option value="merge_per_type">دمج حسب نوع/دور العضو</option>
              </select>
            </div>
            <div>
              <label htmlFor="wizard-sortorder" className="block text-xs font-semibold text-slate-700 mb-1">ترتيب النتائج</label>
              <select
                id="wizard-sortorder"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as ScrapeSortOrder)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="default">الترتيب الافتراضي</option>
                <option value="active_first">الأكثر نشاطاً أولاً</option>
                <option value="most_messages">الأكثر رسائل أولاً</option>
                <option value="alpha">أبجدياً</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs p-3 rounded-lg border border-slate-200 cursor-pointer self-end">
              <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
              <span>تشغيل تجريبي أولاً دون حفظ (لرؤية توزيع النتائج)</span>
            </label>
          </div>
        </div>
      )}

      {/* Navigation / Launch footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          disabled={step === 1}
          className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 disabled:opacity-40 flex items-center gap-1"
        >
          <ChevronRight className="w-4 h-4" />
          <span>السابق</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleLaunch(true)}
            className="min-h-[40px] px-3.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold flex items-center gap-1.5"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>تشغيل تجريبي</span>
          </button>

          {step < 6 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(6, s + 1))}
              className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1"
            >
              <span>التالي</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleLaunch(dryRun)}
              className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{dryRun ? 'بدء المعاينة التجريبية' : 'إطلاق مهمة الجمع'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
