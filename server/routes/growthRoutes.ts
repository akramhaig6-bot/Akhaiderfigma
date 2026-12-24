import { Router } from 'express';
import * as XLSX from 'xlsx';
import {
  accountsRepo,
  getSetting,
  growthRepo,
  listAccounts,
  listBlacklist,
  listBotTokens,
  listLeads,
  listTasks,
  opsRepo,
  setSetting,
  upsertBlacklistEntryIdempotent,
  upsertTask,
} from '../db';
import {
  releaseAccountLock,
  tryAcquireAccountLock,
} from '../accountBusyLock';
import {
  cleanJoinServiceMessagesLive,
  createTelegramInviteLinkLive,
  decideTelegramBotJoinRequest,
  editOrRevokeTelegramInviteLinkLive,
  fetchBotChatSummary,
  inspectDestinationLive,
  inviteSingleLeadToGroup,
  sendRealDirectMessage,
} from '../telegramService';
import {
  deriveGrowthRoleFromAccountRole,
  isRoleEligibleForModule,
} from '../../src/engine/accountVaultLogic';
import {
  DEFAULT_ROTATION_EXCLUSION_RULES,
  DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
  GROWTH_METHODS_CATALOG,
  PACING_PRESETS,
  ROTATION_PROFILES,
  autoSelectAndDistributeAccounts,
  buildAdderAnalytics,
  buildGrowthAlerts,
  buildRotationAnalytics,
  computeEffectiveDailyCap,
  computeNextResetCountdown,
  computeRetentionMetrics,
  deduplicateInviteTargets,
  detectDeadStalledTasks,
  detectSilentGhostAdd,
  estimateInviteCampaignEta,
  evaluateAccountEligibilityForInvite,
  evaluateDutyCycle,
  evaluateJoinRequestFilters,
  evaluateMinorGuardAndConsent,
  evaluateRotationExclusions,
  isRetryableInviteError,
  parseTelegramInviteError,
  scoreAccountForInvite,
  type GrowthAccountRole,
  type GrowthPacingPreset,
  type GrowthSettings,
  type GrowthTargetOutcomeStatus,
  type InviteMethodMode,
  type TargetOutcomeRow,
} from '../../src/engine/growthLogic';
import { isLeadBlacklisted } from '../../src/engine/omniLogic';
import { buildCsvDocument, computeLinkConversionRate, getDestinationCapacityLimit } from '../../src/engine/operationsLogic';
import {
  DEFAULT_ROTATION_RUNTIME_CONFIG,
  type CampaignTaskConfig,
  type RotationRuntimeConfig,
} from '../campaignRunner';
import { hasSensitivePermission, maskSensitivePhone } from '../../src/engine/platformRbacLogic';
import { enforceAccountScope, enforceSensitivePermission, type PlatformRequest } from './platformRoutes';

export function createGrowthRouter(): Router {
  const router = Router();

  // ---------------- Dashboard Overview (PDF p.1) ----------------
  router.get('/dashboard', (_req, res) => {
    const settings = growthRepo.getSettings();
    const accounts = listAccounts(false);
    const metaList = growthRepo.listAccountMeta();
    const metaMap = new Map(metaList.map((m) => [m.account_id, m]));
    const destinations = opsRepo.listDestinations() as Array<Record<string, unknown>>;
    const links = opsRepo.listInviteLinks() as Array<Record<string, unknown>>;
    const joinRequests = opsRepo.listJoinRequests() as Array<Record<string, unknown>>;
    const outcomes = growthRepo.listOutcomes(500);
    const tasks = listTasks(true).filter((t) => t.module === 'adder');
    const now = Date.now();

    const destOverview = destinations.map((d) => {
      const chatType = String(d.chat_type ?? 'supergroup') as 'basic_group' | 'supergroup' | 'channel';
      const memberCount = Number(d.member_count ?? 0);
      const capLimit = Number(d.capacity_limit ?? getDestinationCapacityLimit(chatType).totalMembersCap);
      const rotateAt = Number(d.rotate_after_members ?? 0);
      return {
        ...d,
        remaining: Math.max(0, capLimit - memberCount),
        directAddRemaining: chatType === 'channel' ? Math.max(0, 200 - memberCount) : Math.max(0, capLimit - memberCount),
        needsRotation: (rotateAt > 0 && memberCount >= rotateAt) || memberCount >= capLimit,
      };
    });

    const outcomeRows: TargetOutcomeRow[] = outcomes.map((o) => ({
      sourceList: String(o.source_list ?? 'عام'),
      status: String(o.status ?? 'skipped') as GrowthTargetOutcomeStatus,
      createdAtIso: String(o.created_at ?? ''),
      leftAtIso: o.left_at ? String(o.left_at) : null,
      retainedDay1: o.retained_day1 === null || o.retained_day1 === undefined ? null : Boolean(o.retained_day1),
      retainedDay7: o.retained_day7 === null || o.retained_day7 === undefined ? null : Boolean(o.retained_day7),
    }));
    const rotTz = getRotationConfig().timezone || 'UTC';
    const retention = computeRetentionMetrics(outcomeRows, { timezone: rotTz });

    const counters = {
      invited: outcomes.filter((o) => o.status === 'invited').length,
      added: outcomes.filter((o) => o.status === 'added').length,
      failed: outcomes.filter((o) => o.status === 'failed').length,
      skipped: outcomes.filter((o) => o.status === 'skipped' || o.status === 'rejected').length,
      joinedByLink: links.reduce((sum, l) => sum + Number(l.joins_count ?? 0), 0),
      pendingRequests: joinRequests.filter((r) => r.status === 'pending').length,
    };

    const peerFloodAccounts = accounts.filter((a) => {
      const m = metaMap.get(a.id);
      return a.state === 'PeerFlood' || (m?.peer_flood_until && new Date(m.peer_flood_until).getTime() > now);
    }).length;
    const floodWaitAccounts = accounts.filter((a) => {
      const m = metaMap.get(a.id);
      return a.state === 'FloodWait' || (m?.flood_wait_until && new Date(m.flood_wait_until).getTime() > now);
    }).length;
    const quarantinedAccounts = accounts.filter((a) => {
      const m = metaMap.get(a.id);
      return a.state === 'Quarantined' || Boolean(m?.is_retired) || Boolean(m?.paused_in_growth);
    }).length;
    const availableAccounts = accounts.filter((a) => {
      const m = metaMap.get(a.id);
      return a.hasConnectedSession && (a.state === 'Active' || a.state === 'Warming') && !m?.paused_in_growth && !m?.is_retired;
    }).length;

    const expiredOrFullLinks = links.filter((l) => {
      if (l.status === 'revoked') return false;
      const exp = l.expires_at ? new Date(String(l.expires_at)).getTime() : 0;
      const limit = Number(l.member_limit ?? 0);
      return (exp > 0 && exp < now) || (limit > 0 && Number(l.joins_count ?? 0) >= limit);
    }).length;

    const ghostSuspected = outcomes.filter((o) => o.status === 'ghost_detected' || o.error_code === 'GhostAddDetected').length;

    const alerts = buildGrowthAlerts({
      peerFloodAccounts,
      floodWaitAccounts,
      fullDestinations: destOverview
        .filter((d) => d.needsRotation)
        .map((d) => {
          const row = d as Record<string, unknown>;
          return String(row.handle || row.title || '');
        }),
      ghostAddSuspectedCount: ghostSuspected,
      highChurnSources: retention.sources.filter((s) => s.shouldPauseSource).map((s) => s.sourceList),
      expiredOrFullLinks,
    });

    return res.json({
      destinations: destOverview,
      activeTasks: tasks,
      counters,
      retention,
      accountCapacity: {
        total: accounts.length,
        available: availableAccounts,
        coolingDown: floodWaitAccounts + peerFloodAccounts,
        quarantined: quarantinedAccounts,
      },
      alerts,
      settings,
    });
  });

  // ---------------- Settings & Error Policies (PDF p.6) ----------------
  router.get('/settings', (_req, res) => {
    return res.json({
      settings: growthRepo.getSettings(),
      presets: PACING_PRESETS,
      methodsCatalog: GROWTH_METHODS_CATALOG,
    });
  });

  router.put('/settings', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'growth_settings', 'update')) return;
    const body = (req.body ?? {}) as Partial<GrowthSettings> & { applyPreset?: GrowthPacingPreset };
    let patch: Partial<GrowthSettings> = body;
    if (body.applyPreset && body.applyPreset !== 'manual' && PACING_PRESETS[body.applyPreset]) {
      const presetPatch = PACING_PRESETS[body.applyPreset];
      patch = {
        ...body,
        pacing: {
          ...growthRepo.getSettings().pacing,
          ...(body.pacing ?? {}),
          ...presetPatch,
          preset: body.applyPreset,
        },
      };
    }
    const saved = growthRepo.saveSettings(patch);
    const ctx = (req as PlatformRequest).operatorContext;
    growthRepo.appendAudit({
      action: 'settings_updated',
      outcome: 'ok',
      detailsAr: `تحديث إعدادات النمو وسياسات الأخطاء${ctx ? ` بواسطة ${ctx.user.email}` : ''}.`,
    });
    return res.json({ ok: true, settings: saved });
  });

  // ---------------- Direct Invite Dry-Run & Launch (PDF p.3-5) ----------------
  router.post('/campaigns/dry-run', (req, res) => {
    const {
      targetGroup = '',
      sourceMode = 'all_leads',
      leadIds = [],
      multiSources,
      selectedAccountIds = [],
      allowedRoles = [],
      targetRegionCode = '',
      filters = {},
      limit = 25,
      batchSize,
      waveModeEnabled,
      waveSize,
      waveRestMinutes,
    } = (req.body ?? {}) as {
      targetGroup?: string;
      sourceMode?: string;
      leadIds?: string[];
      multiSources?: Array<{ kind: 'all_leads' | 'staged' | 'dm_fallback' | 'manual_text'; leadIds?: string[] }>;
      selectedAccountIds?: string[];
      allowedRoles?: GrowthAccountRole[];
      targetRegionCode?: string;
      filters?: Partial<GrowthSettings['defaultFilters']>;
      limit?: number;
      batchSize?: number;
      waveModeEnabled?: boolean;
      waveSize?: number;
      waveRestMinutes?: number;
    };

    const settings = growthRepo.getSettings();
    const effFilters = { ...settings.defaultFilters, ...filters };
    const allLeads = listLeads();
    const unifiedBlacklist = listBlacklist();
    const suppressedValues = (opsRepo.listSuppressionEntries() as Array<{ match_value?: string; scope?: string }>)
      .filter((e) => {
        const s = String(e.scope ?? 'global');
        return s === 'global' || s === 'adder' || s === 'adder_only';
      })
      .map((e) => String(e.match_value ?? ''));
    const prevFailed = growthRepo.getPreviouslyFailedOrRejectedHandles(undefined, targetGroup);

    let rawPool =
      sourceMode === 'staged' && leadIds.length > 0
        ? allLeads.filter((l) => leadIds.includes(l.id))
        : sourceMode === 'dm_fallback'
        ? allLeads.filter((l) => l.inDmFallbackQueue)
        : allLeads;

    if (Array.isArray(multiSources) && multiSources.length > 0) {
      rawPool = [];
      for (const src of multiSources) {
        if (src.kind === 'all_leads') rawPool.push(...allLeads);
        else if (src.kind === 'dm_fallback') rawPool.push(...allLeads.filter((l) => l.inDmFallbackQueue));
        else if (src.kind === 'staged' && Array.isArray(src.leadIds)) {
          const idSet = new Set(src.leadIds);
          rawPool.push(...allLeads.filter((l) => idSet.has(l.id)));
        }
      }
    }

    const dedupResult = deduplicateInviteTargets(
      rawPool.map((l) => ({ ...l, key: l.username || l.userId || l.id }))
    );
    const poolLeads = dedupResult.unique;

    let excludedBots = 0;
    let excludedNoUsername = 0;
    let excludedNoAvatar = 0;
    let excludedSuppressedOrMinor = 0;
    let excludedPrevFailed = 0;

    const qualifiedLeads = poolLeads.filter((l) => {
      if (effFilters.excludeBots && l.isBot) {
        excludedBots++;
        return false;
      }
      if (effFilters.requireUsername && !l.username?.trim()) {
        excludedNoUsername++;
        return false;
      }
      if (effFilters.requireAvatar && !l.hasPhoto) {
        excludedNoAvatar++;
        return false;
      }
      if (isLeadBlacklisted(l, unifiedBlacklist, 'adder')) {
        excludedSuppressedOrMinor++;
        return false;
      }
      const guard = evaluateMinorGuardAndConsent({
        displayName: l.displayName,
        bio: l.bio,
        username: l.username,
        userId: l.userId,
        minorKeywords: settings.minorKeywords,
        suppressedValues,
        excludeMinorKeywords: effFilters.excludeMinorKeywords,
      });
      if (!guard.allowed) {
        excludedSuppressedOrMinor++;
        return false;
      }
      const handleKey = (l.username || l.userId || '').trim().toLowerCase().replace(/^@+/, '');
      if (effFilters.skipPreviouslyFailed && handleKey && prevFailed.has(handleKey)) {
        excludedPrevFailed++;
        return false;
      }
      return true;
    });

    const accounts = listAccounts(false);
    const candidateAccounts =
      selectedAccountIds.length > 0 ? accounts.filter((a) => selectedAccountIds.includes(a.id)) : accounts;

    const roleMatrix = accountsRepo.getRoleMatrix();
    const evaluatedAccounts = candidateAccounts.map((a) => {
      const m = growthRepo.getAccountMeta(a.id);
      const capInfo = computeEffectiveDailyCap({
        manualCap: a.dailyAddsCap,
        ageDays: m.age_days,
        dayIndex: m.invite_day_index,
        schedule: settings.pacing.dailyCapRampSchedule,
        hardMax: settings.pacing.dailyCapHardMax,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        scaleByHealth: settings.pacing.scaleQuotaByHealth,
        isPremium: Boolean(m.is_premium),
      });
      const roleAllowedForAdder = isRoleEligibleForModule(a.role, 'adder', roleMatrix);
      const effectiveGrowthRole = deriveGrowthRoleFromAccountRole(a.role);
      const check = evaluateAccountEligibilityForInvite(
        {
          id: a.id,
          state: a.state,
          hasConnectedSession: Boolean(a.hasConnectedSession),
          proxyId: a.proxyId,
          healthScore: a.healthScore ?? a.trustScore ?? 0,
          dailyAddsUsed: a.dailyAddsUsed,
          dailyAddsLimit: capInfo.effectiveCap,
          ageDays: m.age_days,
          regionCode: m.region_code,
          role: effectiveGrowthRole,
          isRetired: Boolean(m.is_retired),
          mutualContactsOnlyFlag: Boolean(m.mutual_contacts_only),
          lockedDestinationId: m.locked_destination_id,
          attemptsUsedToday: m.attempts_today,
        },
        {
          minHealthScore: settings.minHealthScore,
          minAgeDays: settings.minAccountAgeDays,
          targetRegionCode: targetRegionCode || undefined,
          allowedRoles: allowedRoles.length > 0 ? allowedRoles : undefined,
          attemptsCapPerAccount: settings.pacing.attemptsCapPerAccount,
          requireProxy: true,
        }
      );
      const reasons = [...check.reasonsAr];
      if (!roleAllowedForAdder) {
        reasons.unshift(`الدور (${a.role || 'worker'}) غير مؤهل لوحدة الإضافة.`);
      }
      return {
        id: a.id,
        displayName: a.displayName,
        phone: a.phone,
        role: a.role || 'worker',
        ageDays: m.age_days,
        manualCap: capInfo.manualCap,
        ageTier: capInfo.ageTier,
        ageTierCap: capInfo.ageTierCap,
        ageTierLabelAr: capInfo.ageTierLabelAr,
        rampCap: capInfo.rampUpCap,
        effectiveDailyCap: capInfo.effectiveCap,
        governingReason: capInfo.governingReason,
        governingReasonAr: capInfo.governingReasonAr,
        ...check,
        eligible: check.eligible && roleAllowedForAdder,
        reasons,
      };
    });

    const eligibleCount = evaluatedAccounts.filter((a) => a.eligible).length;
    const cappedTargets = Math.min(Math.max(1, Number(limit || 25)), qualifiedLeads.length);
    const eta = estimateInviteCampaignEta({
      targetCount: cappedTargets,
      eligibleAccountCount: Math.max(1, eligibleCount),
      sequentialPerTick: true,
      pacing: {
        batchSize: batchSize ?? settings.pacing.batchSize,
        pauseBetweenBatchesMinSec: settings.pacing.pauseBetweenBatchesMinSec,
        pauseBetweenBatchesMaxSec: settings.pacing.pauseBetweenBatchesMaxSec,
        waveModeEnabled: waveModeEnabled ?? settings.pacing.waveModeEnabled,
        waveSize: waveSize ?? settings.pacing.waveSize,
        waveRestMinutes: waveRestMinutes ?? settings.pacing.waveRestMinutes,
      },
    });

    const checklist = [
      { label: 'تم تحديد الوجهة المستهدفة', ok: Boolean(targetGroup.trim()) },
      { label: 'تتوفر حسابات متصلة ومؤهلة', ok: eligibleCount > 0 },
      { label: 'تتوفر أهداف مطابقة للفلاتر والامتثال', ok: qualifiedLeads.length > 0 },
      { label: 'أولوية الموافقة المسبقة والروابط مفعّلة', ok: settings.consentFirstPriority },
    ];

    return res.json({
      dryRun: true,
      totalPool: poolLeads.length,
      deduplication: {
        rawCount: dedupResult.rawCount,
        uniqueCount: dedupResult.uniqueCount,
        duplicatesRemoved: dedupResult.duplicatesRemoved,
      },
      qualifiedCount: qualifiedLeads.length,
      plannedTargetCount: cappedTargets,
      exclusions: {
        excludedBots,
        excludedNoUsername,
        excludedNoAvatar,
        excludedSuppressedOrMinor,
        excludedPrevFailed,
      },
      eligibleAccountCount: eligibleCount,
      evaluatedAccounts,
      eta,
      checklist,
      canLaunch: checklist.every((c) => c.ok),
    });
  });

  router.post('/campaigns/launch', async (req, res) => {
    try {
    const {
      targetGroup = '',
      algorithm = 'weighted-health',
      sourceMode = 'all_leads',
      leadIds = [],
      multiSources,
      selectedAccountIds = [],
      allowedRoles = [],
      targetRegionCode = '',
      filters = {},
      limit = 25,
      autoJoinTarget = true,
      phoneMode = false,
      dmFallbackOnPrivacy = true,
      inviteMethod = 'direct_add',
      dmInviteLinkText = '',
      forceSwitchAfterOps = 0,
      waveModeEnabled,
      waveSize,
      waveRestMinutes,
      batchSize,
      scheduledStartIso,
      scheduledEndIso,
      minTrustThreshold,
      operationTimeoutSec,
      adaptiveStepPct,
      adaptiveMaxMultiplier,
      adaptiveDecayCleanOps,
      scoreWeights,
      sourceLabel = '',
      bypassTrustGate = false,
    } = (req.body ?? {}) as Record<string, unknown>;

    const cleanTarget = String(targetGroup).trim();
    const resolvedMethod: InviteMethodMode =
      inviteMethod === 'dm_with_link' || inviteMethod === 'contact_import_add' ? inviteMethod : 'direct_add';
    if (!cleanTarget) return res.status(400).json({ error: 'المجموعة أو القناة الهدف مطلوبة.' });

    const requestedAccIds = Array.isArray(selectedAccountIds) ? selectedAccountIds.map(String).filter(Boolean) : [];
    if (requestedAccIds.length > 0 && !enforceAccountScope(req, res, requestedAccIds)) return;

    if (Boolean(bypassTrustGate)) {
      if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'growth_campaign_bypass_trust', cleanTarget)) return;
      const ctx = (req as PlatformRequest).operatorContext;
      growthRepo.appendAudit({
        destinationHandle: cleanTarget,
        action: 'bypass_trust_gate',
        outcome: 'allowed',
        detailsAr: `تم تجاوز بوابة الصحة/الثقة لهذه الحملة${ctx ? ` بواسطة ${ctx.user.email}` : ''}.`,
      });
    }

    const settings = growthRepo.getSettings();
    const effFilters = { ...settings.defaultFilters, ...((filters as object) ?? {}) };
    const allLeads = listLeads();
    const unifiedBlacklist = listBlacklist();
    const targetScope = resolvedMethod === 'dm_with_link' ? 'dm' : 'adder';
    const suppressedValues = (opsRepo.listSuppressionEntries() as Array<{ match_value?: string; scope?: string }>)
      .filter((e) => {
        const s = String(e.scope ?? 'global');
        return s === 'global' || (targetScope === 'dm' ? s === 'dm' : s === 'adder' || s === 'adder_only');
      })
      .map((e) => String(e.match_value ?? ''));
    const prevFailed = growthRepo.getPreviouslyFailedOrRejectedHandles(undefined, cleanTarget);

    const rawLeadIds = Array.isArray(leadIds) ? leadIds.map(String) : [];
    let rawPool =
      sourceMode === 'staged' && rawLeadIds.length > 0
        ? allLeads.filter((l) => rawLeadIds.includes(l.id))
        : sourceMode === 'dm_fallback'
        ? allLeads.filter((l) => l.inDmFallbackQueue)
        : allLeads;

    if (Array.isArray(multiSources) && multiSources.length > 0) {
      rawPool = [];
      for (const s of multiSources as Array<{ kind?: string; leadIds?: string[] }>) {
        if (s.kind === 'all_leads') rawPool.push(...allLeads);
        else if (s.kind === 'dm_fallback') rawPool.push(...allLeads.filter((l) => l.inDmFallbackQueue));
        else if (s.kind === 'staged' && Array.isArray(s.leadIds)) {
          const idSet = new Set(s.leadIds.map(String));
          rawPool.push(...allLeads.filter((l) => idSet.has(l.id)));
        }
      }
    }

    const dedup = deduplicateInviteTargets(rawPool.map((l) => ({ ...l, key: l.username || l.userId || l.id })));
    const pool = dedup.unique;

    const chosen = pool
      .filter((l) => {
        if (effFilters.excludeBots && l.isBot) return false;
        if (effFilters.requireUsername && !l.username?.trim()) return false;
        if (effFilters.requireAvatar && !l.hasPhoto) return false;
        if (isLeadBlacklisted(l, unifiedBlacklist, targetScope)) return false;
        const guard = evaluateMinorGuardAndConsent({
          displayName: l.displayName,
          bio: l.bio,
          username: l.username,
          userId: l.userId,
          minorKeywords: settings.minorKeywords,
          suppressedValues,
          excludeMinorKeywords: effFilters.excludeMinorKeywords,
        });
        if (!guard.allowed) return false;
        const key = (l.username || l.userId || '').trim().toLowerCase().replace(/^@+/, '');
        if (effFilters.skipPreviouslyFailed && key && prevFailed.has(key)) return false;
        return true;
      })
      .slice(0, Math.max(1, Math.min(500, Number(limit || 25))));

    if (chosen.length === 0) {
      return res.status(400).json({ error: 'لا توجد أهداف مطابقة للفلاتر وقائمة الامتثال.' });
    }

    // Enforce server-side eligible-account check before launching
    const launchAccounts = requestedAccIds.length > 0
      ? listAccounts(false).filter((a) => requestedAccIds.includes(a.id))
      : listAccounts(false);
    const eligibleAtLaunch = launchAccounts.filter((a) => {
      if (!a.hasConnectedSession) return false;
      if (a.state !== 'Active' && a.state !== 'Warming') return false;
      const m = growthRepo.getAccountMeta(a.id);
      if (m.is_retired || m.paused_in_growth) return false;
      if (resolvedMethod !== 'dm_with_link' && !a.proxyId && !a.residentialProxyMode) return false;
      return true;
    });
    if (eligibleAtLaunch.length === 0) {
      return res.status(400).json({
        error: 'لا توجد حسابات متصلة ومؤهلة (تحقق من الجلسات والبروكسي وحالة الحسابات).',
      });
    }

    // D9 (Conflict #12): Route dm_with_link as kind: 'dm_outreach' (DM Fallback completely protected!)
    let generatedLink = cleanTarget.startsWith('http') ? cleanTarget : `https://t.me/${cleanTarget.replace(/^@+/, '')}`;
    let fallbackLinkUsed = false;
    if (resolvedMethod === 'dm_with_link' && !cleanTarget.startsWith('http')) {
      const linkCreatorId =
        requestedAccIds[0] ||
        eligibleAtLaunch[0]?.id;
      if (linkCreatorId) {
        try {
          const liveLink = await createTelegramInviteLinkLive({
            accountId: linkCreatorId,
            targetGroup: cleanTarget,
            title: `دعوة ذكية — ${sourceLabel || 'Adder'}`,
            requestNeeded: false,
            usageLimit: chosen.length + 10,
          });
          if (liveLink.link) generatedLink = liveLink.link;
        } catch (linkErr) {
          fallbackLinkUsed = true;
          growthRepo.appendAudit({
            actorAccountId: linkCreatorId,
            destinationHandle: cleanTarget,
            action: 'dm_invite_link_fallback',
            outcome: 'warning',
            detailsAr: `تعذر إنشاء رابط دعوة خاص، تم استخدام الرابط العام البديل: ${linkErr instanceof Error ? linkErr.message : 'خطأ غير معروف'}`,
          });
        }
      }
    }

    const scheduledStartAt = scheduledStartIso ? new Date(String(scheduledStartIso)).getTime() : 0;
    const scheduledEndAt = scheduledEndIso ? new Date(String(scheduledEndIso)).getTime() : 0;
    const resolvedTrustGate = bypassTrustGate
      ? 0
      : minTrustThreshold !== undefined && Number.isFinite(Number(minTrustThreshold))
      ? Math.max(0, Math.min(100, Math.round(Number(minTrustThreshold))))
      : settings.minHealthScore;
    const isDmMode = resolvedMethod === 'dm_with_link';
    const cfg: CampaignTaskConfig = {
      kind: isDmMode ? 'dm_outreach' : 'group_add',
      targetGroup: cleanTarget,
      spintaxTemplate: isDmMode
        ? String(dmInviteLinkText || '').trim() || `{مرحباً|أهلاً بك} {الاسم}، يسعدنا انضمامك إلينا عبر رابط الدعوة: ${generatedLink}`
        : undefined,
      autoJoinTarget: Boolean(autoJoinTarget),
      leadIds: chosen.map((l) => l.id),
      cursorIndex: 0,
      workerIndex: 0,
      nextRunAt: Date.now() + 1500,
      minTrustThreshold: resolvedTrustGate,
      addedCount: 0,
      privacyFallbackCount: 0,
      skippedCount: 0,
      failedCount: 0,
      selectedAccountIds: Array.isArray(selectedAccountIds) ? selectedAccountIds.map(String) : [],
      allowedRoles: Array.isArray(allowedRoles) ? (allowedRoles as GrowthAccountRole[]) : [],
      batchSize: batchSize ? Number(batchSize) : settings.pacing.batchSize,
      waveModeEnabled: waveModeEnabled === undefined ? settings.pacing.waveModeEnabled : Boolean(waveModeEnabled),
      waveSize: waveSize ? Number(waveSize) : settings.pacing.waveSize,
      waveRestMinutes: waveRestMinutes ? Number(waveRestMinutes) : settings.pacing.waveRestMinutes,
      phoneMode: resolvedMethod === 'contact_import_add' ? true : Boolean(phoneMode),
      dmFallbackOnPrivacy: Boolean(dmFallbackOnPrivacy),
      skipPreviouslyFailed: Boolean(effFilters.skipPreviouslyFailed),
      scheduledStartAt: scheduledStartAt > Date.now() ? scheduledStartAt : undefined,
      scheduledEndAt: scheduledEndAt > Date.now() ? scheduledEndAt : undefined,
      operationTimeoutSec:
        operationTimeoutSec !== undefined && Number.isFinite(Number(operationTimeoutSec))
          ? Math.max(5, Math.min(180, Math.round(Number(operationTimeoutSec))))
          : undefined,
      adaptiveStepPct:
        adaptiveStepPct !== undefined && Number.isFinite(Number(adaptiveStepPct))
          ? Math.max(5, Math.min(100, Math.round(Number(adaptiveStepPct))))
          : undefined,
      adaptiveMaxMultiplier:
        adaptiveMaxMultiplier !== undefined && Number.isFinite(Number(adaptiveMaxMultiplier))
          ? Math.max(1.0, Math.min(10.0, Number(adaptiveMaxMultiplier)))
          : undefined,
      adaptiveDecayCleanOps:
        adaptiveDecayCleanOps !== undefined && Number.isFinite(Number(adaptiveDecayCleanOps))
          ? Math.max(10, Math.min(500, Math.round(Number(adaptiveDecayCleanOps))))
          : undefined,
      scoreWeights:
        scoreWeights && typeof scoreWeights === 'object'
          ? (scoreWeights as CampaignTaskConfig['scoreWeights'])
          : undefined,
      targetRegionCode: String(targetRegionCode || '').trim() || undefined,
      sourceLabel: String(sourceLabel || sourceMode || 'دعوة مباشرة'),
      inviteMethod: resolvedMethod,
      forceSwitchAfterOps: Math.max(0, Math.floor(Number(forceSwitchAfterOps || 0))),
      opsSinceLastSwitch: 0,
      adaptiveDelayMultiplier: 1.0,
      cleanOpsSinceFlood: 0,
      speedMultiplier: 1.0,
    };

    const taskId = isDmMode ? `task-dm-link-${Date.now()}` : `task-grp-${Date.now()}`;
    upsertTask({
      id: taskId,
      title: isDmMode ? `دعوة عبر رابط DM → ${cleanTarget} (${chosen.length})` : `دعوة مباشرة → ${cleanTarget} (${chosen.length})`,
      module: isDmMode ? 'messaging' : 'adder',
      status: 'running',
      progress: 0,
      total: chosen.length,
      activeAccountPhone: 'AUTO',
      algorithm: (['round-robin', 'dynamic-batch', 'weighted-health'].includes(String(algorithm))
        ? String(algorithm)
        : 'weighted-health') as import('../../src/types/omni').RotationAlgorithm,
      lastEvent: cfg.scheduledStartAt ? 'مجدولة للانطلاق التلقائي' : 'تم إطلاق الحملة وتنتظر الدورة الأولى',
      configJson: JSON.stringify(cfg),
    });

    growthRepo.appendAudit({
      destinationHandle: cleanTarget,
      action: 'campaign_launched',
      outcome: 'running',
      detailsAr: `إطلاق حملة (${resolvedMethod}) لـ ${chosen.length} هدف (إزالة تكرار: ${dedup.duplicatesRemoved}).`,
    });

    return res.json({
      ok: true,
      taskId,
      plannedCount: chosen.length,
      duplicatesRemoved: dedup.duplicatesRemoved,
      inviteMethod: resolvedMethod,
      kind: cfg.kind,
      generatedLink: isDmMode ? generatedLink : undefined,
      fallbackLinkUsed: isDmMode ? fallbackLinkUsed : undefined,
    });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إطلاق الحملة.' });
    }
  });

  // ---------------- D1: Checkpoint Status ----------------
  router.get('/campaigns/:taskId/checkpoint', (req, res) => {
    const cp = growthRepo.getCheckpoint(req.params.taskId);
    if (!cp) return res.status(404).json({ error: 'لا توجد نقطة استئناف محفوظة لهذه المهمة.' });
    return res.json({ checkpoint: cp });
  });

  // ---------------- D10: Live Campaign Controls ----------------
  router.post('/campaigns/:taskId/control', (req, res) => {
    const { action, speedMultiplier } = (req.body ?? {}) as {
      action?: 'pause' | 'resume' | 'cancel' | 'skip_target' | 'force_switch' | 'set_speed';
      speedMultiplier?: number;
    };
    const task = listTasks(true).find((t) => t.id === req.params.taskId);
    if (!task) return res.status(404).json({ error: 'المهمة غير موجودة.' });
    let cfg: CampaignTaskConfig | null = null;
    try {
      cfg = task.configJson ? (JSON.parse(task.configJson) as CampaignTaskConfig) : null;
    } catch {
      cfg = null;
    }

    if (action === 'pause') {
      upsertTask({ ...task, status: 'paused', lastEvent: 'إيقاف مؤقت يدوي من شريط التحكم الحي' });
      return res.json({ ok: true, status: 'paused' });
    }
    if (action === 'resume') {
      upsertTask({ ...task, status: 'running', lastEvent: 'استئناف من نقطة التوقف المحفوظة (Checkpoint)' });
      return res.json({ ok: true, status: 'running' });
    }
    if (action === 'cancel') {
      upsertTask({ ...task, status: 'suspended', lastEvent: 'تم إلغاء الحملة يدوياً وإيقاف تنفيذها نهائياً' });
      growthRepo.appendAudit({
        destinationHandle: cfg?.targetGroup || '',
        action: 'campaign_cancelled',
        outcome: 'cancelled',
        detailsAr: `إلغاء الحملة "${task.title}" يدوياً من شريط التحكم الحي.`,
      });
      return res.json({ ok: true, status: 'suspended' });
    }
    if (action === 'skip_target' && cfg) {
      const skippedLeadId = cfg.leadIds?.[cfg.cursorIndex ?? 0];
      cfg.cursorIndex = Math.min(cfg.leadIds.length, (cfg.cursorIndex ?? 0) + 1);
      cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
      if (skippedLeadId) {
        growthRepo.addOutcome({
          taskId: task.id,
          destinationHandle: cfg.targetGroup || '',
          leadId: skippedLeadId,
          status: 'skipped',
          reasonAr: 'تم التخطي يدوياً من شريط التحكم الحي',
        });
        const cp = growthRepo.getCheckpoint(task.id);
        growthRepo.upsertCheckpoint(task.id, {
          cursorIndex: cfg.cursorIndex,
          processedLeadIds: Array.from(new Set([...(cp?.processed_lead_ids ?? []), skippedLeadId])),
          addedCount: cfg.addedCount ?? 0,
          skippedCount: cfg.skippedCount ?? 0,
          failedCount: cfg.failedCount ?? 0,
          privacyFallbackCount: cfg.privacyFallbackCount ?? 0,
          lastLeadId: skippedLeadId,
          adaptiveDelayMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
          cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
          opsSinceLastSwitch: cfg.opsSinceLastSwitch ?? 0,
          lastWorkerId: cfg.lastWorkerId ?? null,
        });
      }
      upsertTask({
        ...task,
        progress: Math.min(task.total, cfg.cursorIndex),
        lastEvent: 'تم تخطي الهدف الحالي يدوياً من شريط التحكم الحي',
        configJson: JSON.stringify(cfg),
      });
      return res.json({ ok: true, cursorIndex: cfg.cursorIndex });
    }
    if (action === 'force_switch' && cfg) {
      const eligibleAlternates = listAccounts(false).filter((a) => {
        if (!a.hasConnectedSession || (a.state !== 'Active' && a.state !== 'Warming')) return false;
        if (cfg?.lastWorkerId && a.id === cfg.lastWorkerId) return false;
        if (cfg?.selectedAccountIds && cfg.selectedAccountIds.length > 0 && !cfg.selectedAccountIds.includes(a.id)) return false;
        const m = growthRepo.getAccountMeta(a.id);
        return !m.is_retired && !m.paused_in_growth;
      });
      if (cfg.lastWorkerId && eligibleAlternates.length > 0) {
        cfg.excludedAccountIdsOnce = Array.from(new Set([...(cfg.excludedAccountIdsOnce ?? []), cfg.lastWorkerId]));
      }
      cfg.opsSinceLastSwitch = 0;
      cfg.nextRunAt = Date.now() + 500;
      const warning = eligibleAlternates.length === 0 ? 'لا يوجد حساب بديل مؤهل حالياً — ستبقى الحملة على نفس الحساب المتاح.' : undefined;
      upsertTask({
        ...task,
        lastEvent: warning ?? 'تم طلب التبديل الفوري إلى حساب عامل آخر',
        configJson: JSON.stringify(cfg),
      });
      growthRepo.appendAudit({
        actorAccountId: cfg.lastWorkerId ?? undefined,
        destinationHandle: cfg.targetGroup || '',
        action: 'forced_switch',
        outcome: warning ? 'no_alternate' : 'rotated',
        detailsAr: warning ?? 'تبديل حساب يدوي من شريط التحكم الحي.',
      });
      return res.json({ ok: true, warning });
    }
    if (action === 'set_speed' && cfg) {
      const sp = Math.max(0.5, Math.min(3.0, Number(speedMultiplier ?? 1.0)));
      cfg.speedMultiplier = sp;
      upsertTask({
        ...task,
        lastEvent: `تحديث معامل السرعة اليدوي إلى ${sp.toFixed(1)}× (كلما زاد الرقم قل التأخير)`,
        configJson: JSON.stringify(cfg),
      });
      return res.json({ ok: true, speedMultiplier: sp });
    }
    return res.status(400).json({ error: 'إجراء تحكم غير صالح.' });
  });

  // ---------------- D5 & D6: 5-Weight Account Scoring & Smart Distribution ----------------
  router.post('/accounts/score', (req, res) => {
    const { targetCount = 25, maxAccounts = 0, targetGroup = '', scoreWeights } = (req.body ?? {}) as {
      targetCount?: number;
      maxAccounts?: number;
      targetGroup?: string;
      scoreWeights?: Partial<import('../../src/engine/growthLogic').ScoreWeightsConfig>;
    };
    const settings = growthRepo.getSettings();
    const accounts = listAccounts(false);
    const auditRows = growthRepo.listAuditLog(400);
    const lastUsedMap = new Map<string, number>();
    const joinedSet = new Set<string>();
    const cleanGroup = targetGroup.trim().toLowerCase().replace(/^@+/, '');

    for (const row of auditRows) {
      const aid = row.actor_account_id ? String(row.actor_account_id) : '';
      if (!aid) continue;
      if (!lastUsedMap.has(aid) && row.created_at) {
        const ts = Date.parse(String(row.created_at));
        if (Number.isFinite(ts)) lastUsedMap.set(aid, ts);
      }
      if (cleanGroup && String(row.destination_handle ?? '').toLowerCase().replace(/^@+/, '') === cleanGroup && row.outcome === 'added') {
        joinedSet.add(aid);
      }
    }

    const scoreInputs = accounts.map((a) => {
      const meta = growthRepo.getAccountMeta(a.id);
      const cap = computeEffectiveDailyCap({
        manualCap: a.dailyAddsCap,
        ageDays: meta.age_days,
        dayIndex: meta.invite_day_index,
        schedule: settings.pacing.dailyCapRampSchedule,
        hardMax: settings.pacing.dailyCapHardMax,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        scaleByHealth: settings.pacing.scaleQuotaByHealth,
        isPremium: Boolean(meta.is_premium),
      });
      const eligible =
        Boolean(a.hasConnectedSession) &&
        (a.state === 'Active' || a.state === 'Warming') &&
        !meta.is_retired &&
        !meta.paused_in_growth &&
        a.dailyAddsUsed < cap.effectiveCap;
      return {
        id: a.id,
        phone: a.phone,
        displayName: a.displayName,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        dailyAddsUsed: a.dailyAddsUsed,
        effectiveDailyCap: cap.effectiveCap,
        ageDays: meta.age_days,
        lastUsedAtMs: lastUsedMap.get(a.id) ?? null,
        isMemberOfTargetGroup: joinedSet.has(a.id),
        eligible,
      };
    });

    const ranked = scoreInputs.map((x) => scoreAccountForInvite(x, Date.now(), scoreWeights)).sort((a, b) => b.score - a.score);
    const distributed = autoSelectAndDistributeAccounts(scoreInputs, targetCount, {
      maxAccounts: maxAccounts > 0 ? maxAccounts : undefined,
      scoreWeights,
    });
    return res.json({ ranked, distributed });
  });

  // ---------------- D7: Direct Smart Invite (Ephemeral + account_busy_lock) ----------------
  router.post('/direct-invite-ephemeral', async (req, res) => {
    const {
      accountId = '',
      targetGroup = '',
      rawTargets = '',
      inviteMethod = 'direct_add',
    } = (req.body ?? {}) as {
      accountId?: string;
      targetGroup?: string;
      rawTargets?: string;
      inviteMethod?: InviteMethodMode;
    };
    const cleanGroup = targetGroup.trim();
    const lines = String(rawTargets)
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!accountId || !cleanGroup || lines.length === 0) {
      return res.status(400).json({ error: 'الحساب والوجهة وقائمة الأهداف مطلوبة.' });
    }
    if (!enforceAccountScope(req, res, [accountId])) return;
    const account = listAccounts(false).find((a) => a.id === accountId);
    if (!account || !account.hasConnectedSession) {
      return res.status(400).json({ error: 'الحساب المحدد غير متصل بجلسة MTProto.' });
    }

    const settings = growthRepo.getSettings();
    const meta = growthRepo.getAccountMeta(accountId);
    const capInfo = computeEffectiveDailyCap({
      manualCap: account.dailyAddsCap,
      ageDays: meta.age_days,
      dayIndex: meta.invite_day_index,
      schedule: settings.pacing.dailyCapRampSchedule,
      hardMax: settings.pacing.dailyCapHardMax,
      healthScore: account.healthScore ?? account.trustScore ?? 0,
      scaleByHealth: settings.pacing.scaleQuotaByHealth,
      isPremium: Boolean(meta.is_premium),
    });
    const eligCheck = evaluateAccountEligibilityForInvite(
      {
        id: account.id,
        state: account.state,
        hasConnectedSession: Boolean(account.hasConnectedSession),
        proxyId: account.proxyId || (account.residentialProxyMode ? 'residential' : null),
        healthScore: account.healthScore ?? account.trustScore ?? 0,
        dailyAddsUsed: account.dailyAddsUsed,
        dailyAddsLimit: capInfo.effectiveCap,
        ageDays: meta.age_days,
        role: deriveGrowthRoleFromAccountRole(account.role),
        isRetired: Boolean(meta.is_retired),
        mutualContactsOnlyFlag: Boolean(meta.mutual_contacts_only),
        attemptsUsedToday: meta.attempts_today,
      },
      {
        minHealthScore: settings.minHealthScore,
        minAgeDays: settings.minAccountAgeDays,
        attemptsCapPerAccount: settings.pacing.attemptsCapPerAccount,
        requireProxy: inviteMethod !== 'dm_with_link',
      }
    );
    if (!eligCheck.eligible) {
      return res.status(400).json({ error: `الحساب غير مؤهل للإرسال الفوري: ${eligCheck.reasonsAr.join(' • ')}` });
    }
    if (meta.paused_in_growth || (meta.flood_wait_until && Date.parse(meta.flood_wait_until) > Date.now()) || (meta.peer_flood_until && Date.parse(meta.peer_flood_until) > Date.now())) {
      return res.status(400).json({ error: 'الحساب موقوف مؤقتاً أو في فترة تهدئة (FloodWait/PeerFlood).' });
    }

    const lockOwner = `direct-ephemeral:${Date.now()}`;
    if (!tryAcquireAccountLock(accountId, { owner: lockOwner, module: 'adder' })) {
      return res.status(409).json({ error: 'الحساب مشغول حالياً بعملية ثقيلة أخرى (account_busy_lock).' });
    }

    const unifiedBlacklist = listBlacklist();
    const suppressedValues = (opsRepo.listSuppressionEntries() as Array<{ match_value?: string; scope?: string }>)
      .filter((e) => {
        const s = String(e.scope ?? 'global');
        return s === 'global' || (inviteMethod === 'dm_with_link' ? s === 'dm' : s === 'adder' || s === 'adder_only');
      })
      .map((e) => String(e.match_value ?? ''));
    const dedup = deduplicateInviteTargets(
      lines.map((raw) => ({
        key: raw.replace(/^@+/, '').toLowerCase(),
        username: raw.startsWith('@') ? raw : /^\+?\d{6,}$/.test(raw) ? '' : `@${raw}`,
        userId: /^\d{5,15}$/.test(raw) ? raw : '',
        phone: raw.startsWith('+') ? raw : '',
        displayName: raw,
      }))
    );

    const remainingQuota = Math.max(0, capInfo.effectiveCap - account.dailyAddsUsed);
    const maxBatch = Math.min(25, Math.max(1, remainingQuota || 25));
    const batchTargets = dedup.unique.slice(0, maxBatch);
    const truncatedCount = Math.max(0, dedup.unique.length - batchTargets.length);

    let inviteLinkForDm = cleanGroup.startsWith('http') ? cleanGroup : '';
    if (inviteMethod === 'dm_with_link' && !inviteLinkForDm) {
      if (cleanGroup.startsWith('@')) {
        inviteLinkForDm = `https://t.me/${cleanGroup.replace(/^@+/, '')}`;
      } else {
        try {
          const liveLink = await createTelegramInviteLinkLive({
            accountId,
            targetGroup: cleanGroup,
            title: 'دعوة فورية',
            requestNeeded: false,
            usageLimit: batchTargets.length + 5,
          });
          inviteLinkForDm = liveLink.link || '';
        } catch {
          releaseAccountLock(accountId, lockOwner);
          return res.status(400).json({ error: 'تعذر توليد رابط دعوة خاص للوجهة — يرجى إدخال رابط https://t.me/... مباشرة.' });
        }
      }
    }

    const results: Array<{ target: string; status: string; message: string; errorCode?: string }> = [];
    let abortedReason = '';
    try {
      for (let i = 0; i < batchTargets.length; i += 1) {
        const t = batchTargets[i];
        const fakeLead = {
          id: `eph-${t.key}`,
          userId: t.userId || t.key,
          username: t.username || '',
          displayName: t.displayName || t.key,
          bio: '',
          phone: t.phone || undefined,
          isBot: false,
          isAdmin: false,
          isDeleted: false,
          hasPhoto: false,
          isPremium: false,
          lastSeen: 'recently' as const,
          sourceGroup: 'ephemeral_direct',
          inDmFallbackQueue: false,
        };
        const scope = inviteMethod === 'dm_with_link' ? 'dm' : 'adder';
        if (isLeadBlacklisted(fakeLead, unifiedBlacklist, scope)) {
          results.push({ target: fakeLead.displayName, status: 'skipped', message: `محجوب في القائمة السوداء (${scope})` });
          continue;
        }
        const guard = evaluateMinorGuardAndConsent({
          displayName: fakeLead.displayName,
          username: fakeLead.username,
          userId: fakeLead.userId,
          minorKeywords: settings.minorKeywords,
          suppressedValues,
          excludeMinorKeywords: settings.defaultFilters.excludeMinorKeywords,
        });
        if (!guard.allowed) {
          results.push({ target: fakeLead.displayName, status: 'skipped', message: guard.reasonAr || 'مستبعد بواسطة قواعد الامتثال والحماية', errorCode: guard.reasonCode });
          continue;
        }
        try {
          if (inviteMethod === 'dm_with_link') {
            await sendRealDirectMessage({
              accountId,
              peer: t.username || t.userId || t.key,
              text: `مرحباً، يسعدنا انضمامك إلينا عبر رابط الدعوة: ${inviteLinkForDm}`,
              leadDisplayName: fakeLead.displayName,
            });
            growthRepo.recordAccountAttempt(accountId, { resetErrors: true });
            growthRepo.addOutcome({
              destinationHandle: cleanGroup,
              accountId,
              accountPhone: account.phone,
              targetName: fakeLead.displayName,
              targetHandle: fakeLead.username || fakeLead.userId,
              sourceList: 'ephemeral_direct',
              consentSource: 'dm_invite_link',
              status: 'invited',
              reasonAr: 'أُرسل رابط الدعوة عبر الخاص (DM)',
            });
            results.push({ target: fakeLead.displayName, status: 'dm_sent', message: 'أُرسل رابط الدعوة عبر الخاص (DM)' });
          } else {
            const out = await inviteSingleLeadToGroup({
              accountId,
              targetGroup: cleanGroup,
              lead: fakeLead,
              dmFallbackOnPrivacy: true,
              phoneMode: inviteMethod === 'contact_import_add',
            });
            growthRepo.recordAccountAttempt(accountId, { resetErrors: out.status === 'added' });
            growthRepo.addOutcome({
              destinationHandle: cleanGroup,
              accountId,
              accountPhone: account.phone,
              targetName: fakeLead.displayName,
              targetHandle: fakeLead.username || fakeLead.userId,
              sourceList: 'ephemeral_direct',
              status: out.status === 'added' ? 'added' : out.status === 'soft_fail' ? 'deferred' : 'skipped',
              errorCode: out.errorCode as import('../../src/engine/growthLogic').GrowthErrorCode | undefined,
              reasonAr: out.message,
            });
            results.push({ target: fakeLead.displayName, status: out.status, message: out.message, errorCode: out.errorCode });
          }
        } catch (err) {
          const parsed = parseTelegramInviteError(err);
          growthRepo.recordAccountAttempt(accountId, {
            restricted: parsed.code === 'FloodWaitError' || parsed.code === 'PeerFloodError',
            error: true,
            floodWaitSec: parsed.code === 'FloodWaitError' ? parsed.waitSeconds : undefined,
            peerFloodHours: parsed.code === 'PeerFloodError' ? settings.pacing.peerFloodCooldownHours : undefined,
          });
          growthRepo.addOutcome({
            destinationHandle: cleanGroup,
            accountId,
            accountPhone: account.phone,
            targetName: fakeLead.displayName,
            targetHandle: fakeLead.username || fakeLead.userId,
            sourceList: 'ephemeral_direct',
            status: parsed.permanentSkip ? 'skipped' : 'failed',
            errorCode: parsed.code,
            reasonAr: parsed.messageAr,
          });
          results.push({ target: fakeLead.displayName, status: 'error', message: parsed.messageAr, errorCode: parsed.code });
          if (parsed.code === 'FloodWaitError' || parsed.code === 'PeerFloodError') {
            abortedReason = parsed.messageAr;
            break;
          }
        }

        if (i < batchTargets.length - 1) {
          const jitterMs = 2500 + Math.floor(Math.random() * 2500);
          await new Promise((r) => setTimeout(r, jitterMs));
        }
      }
      growthRepo.appendAudit({
        actorAccountId: accountId,
        actorPhone: account.phone,
        destinationHandle: cleanGroup,
        action: 'direct_ephemeral_invite',
        outcome: abortedReason ? 'aborted' : 'completed',
        detailsAr: `دعوة مباشرة فورية لـ ${results.length} هدف (تكرار محذوف: ${dedup.duplicatesRemoved}، مقتطع بالسقف: ${truncatedCount})${abortedReason ? ` — أُوقفت: ${abortedReason}` : ''}.`,
      });
      return res.json({ ok: true, results, duplicatesRemoved: dedup.duplicatesRemoved, truncatedCount, abortedReason });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ الدعوة المباشرة.' });
    } finally {
      releaseAccountLock(accountId, lockOwner);
    }
  });

  // ---------------- D2: Failed Targets Retry Manager ----------------
  router.get('/failed-targets', (_req, res) => {
    const failed = growthRepo.listFailedOutcomes(400);
    return res.json({ failed });
  });

  router.post('/failed-targets/blacklist', (req, res) => {
    const { handles = [], reason = 'failed_invite' } = (req.body ?? {}) as { handles?: string[]; reason?: string };
    const clean = Array.from(new Set(handles.map((h) => String(h).trim()).filter(Boolean)));
    if (clean.length === 0) return res.status(400).json({ error: 'لم تُحدّد أي أهداف.' });
    for (const h of clean) {
      const t = h.startsWith('+') ? 'phone' : /^\d{5,15}$/.test(h) ? 'userId' : 'username';
      upsertBlacklistEntryIdempotent({
        type: t,
        value: h,
        reason,
        scope: 'adder_only',
        addedBy: 'manual',
      });
      opsRepo.addSuppressionEntry({
        matchType: t,
        matchValue: h,
        reason,
        consentSource: 'failed_targets_manager',
        scope: 'adder_only',
        addedBy: 'manual',
        notes: 'نقل يدوي من مدير الأهداف الفاشلة (يحافظ على DM Fallback).',
      });
    }
    return res.json({ ok: true, blacklistedCount: clean.length });
  });

  router.post('/failed-targets/retry', (req, res) => {
    const {
      outcomeIds = [],
      targetGroup = '',
      useDifferentAccounts = true,
      includePermanent = false,
      overrideAccountIds = [],
    } = (req.body ?? {}) as {
      outcomeIds?: string[];
      targetGroup?: string;
      useDifferentAccounts?: boolean;
      includePermanent?: boolean;
      overrideAccountIds?: string[];
    };
    const cleanOverrideAccs = Array.isArray(overrideAccountIds) ? overrideAccountIds.map(String).filter(Boolean) : [];
    if (cleanOverrideAccs.length > 0 && !enforceAccountScope(req, res, cleanOverrideAccs)) return;

    const allFailed = growthRepo.listFailedOutcomes(800);
    const idSet = new Set(outcomeIds.map(String));
    const matched = allFailed.filter((o) => idSet.has(String(o.id)) && o.lead_id);
    const selected = includePermanent
      ? matched
      : matched.filter((o) => isRetryableInviteError(o.error_code ? String(o.error_code) : ''));
    const skippedPermanentCount = Math.max(0, matched.length - selected.length);
    if (selected.length === 0) {
      return res.status(400).json({
        error: skippedPermanentCount > 0
          ? `تم استبعاد ${skippedPermanentCount} سجل ذي خطأ دائم (خصوصية/حظر/رقم غير موجود). استخدم مسار DM Fallback بدلاً من إعادة الإضافة.`
          : 'لا توجد سجلات فاشلة قابلة لإعادة المحاولة (مرتبطة بـ lead_id).',
      });
    }

    // Inherit safety/pacing configuration from the original task when available
    let inheritedCfg: Partial<CampaignTaskConfig> = {};
    const origTaskId = selected.find((o) => o.task_id)?.task_id;
    if (origTaskId) {
      const origTask = listTasks(true).find((t) => t.id === String(origTaskId));
      if (origTask?.configJson) {
        try {
          const parsed = JSON.parse(origTask.configJson) as CampaignTaskConfig;
          inheritedCfg = {
            batchSize: parsed.batchSize,
            waveModeEnabled: parsed.waveModeEnabled,
            waveSize: parsed.waveSize,
            waveRestMinutes: parsed.waveRestMinutes,
            dmFallbackOnPrivacy: parsed.dmFallbackOnPrivacy,
            phoneMode: parsed.phoneMode,
            timingProfile: parsed.timingProfile,
            minTrustThreshold: parsed.minTrustThreshold,
          };
        } catch {
          inheritedCfg = {};
        }
      }
    }

    const perLeadExcludedAccountIds: Record<string, string[]> = {};
    const leadIds: string[] = [];
    for (const o of selected) {
      const lid = String(o.lead_id);
      if (!leadIds.includes(lid)) leadIds.push(lid);
      if (useDifferentAccounts && o.account_id) {
        perLeadExcludedAccountIds[lid] = Array.from(
          new Set([...(perLeadExcludedAccountIds[lid] ?? []), String(o.account_id)])
        );
      }
    }
    const dest = targetGroup.trim() || String(selected[0].destination_handle || '');
    const taskId = `task-retry-${Date.now()}`;
    const cfg: CampaignTaskConfig = {
      kind: 'group_add',
      targetGroup: dest,
      leadIds,
      cursorIndex: 0,
      workerIndex: 0,
      nextRunAt: Date.now() + 1500,
      minTrustThreshold: inheritedCfg.minTrustThreshold ?? growthRepo.getSettings().minHealthScore,
      batchSize: inheritedCfg.batchSize,
      waveModeEnabled: inheritedCfg.waveModeEnabled,
      waveSize: inheritedCfg.waveSize,
      waveRestMinutes: inheritedCfg.waveRestMinutes,
      dmFallbackOnPrivacy: inheritedCfg.dmFallbackOnPrivacy ?? true,
      phoneMode: inheritedCfg.phoneMode,
      timingProfile: inheritedCfg.timingProfile,
      selectedAccountIds: cleanOverrideAccs.length > 0 ? cleanOverrideAccs : undefined,
      addedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      perLeadExcludedAccountIds,
      sourceLabel: 'إعادة محاولة الفاشلين',
    };
    upsertTask({
      id: taskId,
      title: `إعادة محاولة → ${dest} (${leadIds.length})`,
      module: 'adder',
      status: 'running',
      progress: 0,
      total: leadIds.length,
      activeAccountPhone: 'AUTO',
      algorithm: 'weighted-health',
      lastEvent: useDifferentAccounts
        ? 'تم إنشاء مهمة إعادة محاولة بحسابات بديلة'
        : 'تم إنشاء مهمة إعادة محاولة',
      configJson: JSON.stringify(cfg),
    });
    return res.json({ ok: true, taskId, queuedCount: leadIds.length, skippedPermanentCount });
  });

  router.get('/failed-targets/export', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'bulk_export', 'growth_failed_targets', 'export')) return;
    const ctx = (req as PlatformRequest).operatorContext;
    const canSeePhones = !ctx || hasSensitivePermission(ctx, 'view_phones');
    const failed = growthRepo.listFailedOutcomes(1000);
    const headers = ['الهدف', 'المعرف', 'الوجهة', 'الحساب', 'الحالة', 'رمز الخطأ', 'السبب', 'التاريخ'];
    const rows = failed.map((o) => [
      o.target_name ?? '',
      o.target_handle ?? '',
      o.destination_handle ?? '',
      maskSensitivePhone(String(o.account_phone ?? ''), canSeePhones),
      o.status ?? '',
      o.error_code ?? '',
      o.reason_ar ?? '',
      o.created_at ?? '',
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="failed-targets.csv"');
    return res.send(buildCsvDocument(headers, rows));
  });

  // ---------------- D12: Adder Analytics & Drilldown ----------------
  router.get('/analytics', (req, res) => {
    const rawDays = String(req.query.days ?? '30');
    const daysFilter: number | 'all' = rawDays === 'all' ? 'all' : Math.max(1, Math.min(365, Number(rawDays) || 30));
    const dbSummary = growthRepo.getAggregatedAnalytics(undefined, daysFilter);
    const outcomes = growthRepo.listOutcomes(2000).filter((o) => {
      if (daysFilter === 'all') return true;
      const ts = Date.parse(String(o.created_at ?? ''));
      return !Number.isFinite(ts) || ts >= Date.now() - daysFilter * 86400 * 1000;
    });
    const summary = buildAdderAnalytics(outcomes);
    const drillAccount = typeof req.query.account === 'string' ? req.query.account : '';
    const drillDest = typeof req.query.destination === 'string' ? req.query.destination : '';
    const drillError = typeof req.query.errorCode === 'string' ? req.query.errorCode : '';
    const drillRows =
      drillAccount || drillDest || drillError
        ? outcomes.filter((o) => {
            if (drillAccount && String(o.account_phone || o.account_id || 'غير محدد') !== drillAccount) return false;
            if (drillDest && String(o.destination_handle || 'غير محدد') !== drillDest) return false;
            if (drillError && String(o.error_code || '') !== drillError) return false;
            return true;
          })
        : [];
    return res.json({ summary, dbSummary, daysFilter, drillRows: drillRows.slice(0, 150) });
  });

  // ---------------- Destinations Extended (PDF p.1) ----------------
  router.get('/destinations', (_req, res) => {
    return res.json({ destinations: opsRepo.listDestinations() });
  });

  router.put('/destinations/:id', (req, res) => {
    const ok = growthRepo.updateDestinationExtras(req.params.id, req.body ?? {});
    if (!ok) return res.status(404).json({ error: 'الوجهة غير موجودة.' });
    return res.json({ ok: true, destinations: opsRepo.listDestinations() });
  });

  router.post('/destinations/:id/inspect-live', async (req, res) => {
    try {
      const { accountId } = (req.body ?? {}) as { accountId?: string };
      const dest = (opsRepo.listDestinations() as Array<Record<string, unknown>>).find((d) => String(d.id) === req.params.id);
      if (!dest) return res.status(404).json({ error: 'الوجهة غير موجودة.' });
      const chosenAcc = accountId || listAccounts(false).find((a) => a.hasConnectedSession)?.id;
      if (!chosenAcc) return res.status(400).json({ error: 'لا يوجد حساب متصل بجلسة MTProto.' });
      if (!enforceAccountScope(req, res, [chosenAcc])) return;
      const target = String(dest.handle || dest.title || '');
      const live = await inspectDestinationLive({ accountId: chosenAcc, targetGroup: target });
      growthRepo.updateDestinationExtras(req.params.id, {
        memberCount: live.memberCount,
        canAddMembers: live.canAddMembers,
        canPost: live.canPost,
        postsCount: live.postsCount,
        lastPermCheckAt: new Date().toISOString(),
      });
      return res.json({ ok: true, live, destinations: opsRepo.listDestinations() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر فحص الوجهة.' });
    }
  });

  router.post('/destinations/:id/clean-service', async (req, res) => {
    try {
      const { accountId, scanLimit = 80 } = (req.body ?? {}) as { accountId?: string; scanLimit?: number };
      const dest = (opsRepo.listDestinations() as Array<Record<string, unknown>>).find((d) => String(d.id) === req.params.id);
      if (!dest) return res.status(404).json({ error: 'الوجهة غير موجودة.' });
      const chosenAcc = accountId || listAccounts(false).find((a) => a.hasConnectedSession)?.id;
      if (!chosenAcc) return res.status(400).json({ error: 'لا يوجد حساب متصل بجلسة MTProto.' });
      if (!enforceAccountScope(req, res, [chosenAcc])) return;
      const target = String(dest.handle || dest.title || '');
      const out = await cleanJoinServiceMessagesLive({ accountId: chosenAcc, targetGroup: target, scanLimit });
      growthRepo.appendAudit({
        actorAccountId: chosenAcc,
        destinationHandle: target,
        action: 'clean_service_messages',
        outcome: 'completed',
        detailsAr: `حُذف ${out.deleted} رسالة خدمة من أصل ${out.scanned}.`,
      });
      return res.json({ ok: true, ...out });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنظيف رسائل الخدمة.' });
    }
  });

  // ---------------- Invite Links Extended & Live MTProto (PDF p.2) ----------------
  router.get('/invite-links', (_req, res) => {
    const links = (opsRepo.listInviteLinks() as Array<Record<string, unknown>>).map((l) => ({
      ...l,
      conversionRate: computeLinkConversionRate(
        Number(l.joins_count ?? 0),
        Number(l.requests_count ?? 0),
        Number(l.approved_count ?? 0)
      ),
    }));
    return res.json({ links });
  });

  router.put('/invite-links/:id', (req, res) => {
    const ok = growthRepo.updateInviteLinkExtras(req.params.id, req.body ?? {});
    if (!ok) return res.status(404).json({ error: 'الرابط غير موجود.' });
    return res.json({ ok: true, links: opsRepo.listInviteLinks() });
  });

  router.post('/invite-links/bulk', (req, res) => {
    const {
      baseUrl = '',
      destinationId,
      prefix = 'حملة',
      tagsCsv = '',
      memberLimit = 0,
      expiresAt,
      requiresApproval = false,
      campaignTag = '',
    } = (req.body ?? {}) as {
      baseUrl?: string;
      destinationId?: string;
      prefix?: string;
      tagsCsv?: string;
      memberLimit?: number;
      expiresAt?: string;
      requiresApproval?: boolean;
      campaignTag?: string;
    };
    const tags = tagsCsv.split(',').map((t) => t.trim()).filter(Boolean);
    if (!baseUrl.trim() || tags.length === 0) {
      return res.status(400).json({ error: 'الرابط الأساسي ووسوم المصادر (مفصولة بفاصلة) مطلوبة.' });
    }
    const ids: string[] = [];
    for (const tag of tags.slice(0, 20)) {
      const id = opsRepo.upsertInviteLink({
        destinationId,
        label: `${prefix} — ${tag}`,
        url: baseUrl.trim(),
        sourceTag: tag,
        memberLimit: Math.max(0, Math.min(99999, Number(memberLimit || 0))),
        expiresAt: expiresAt || undefined,
        requiresApproval: Boolean(requiresApproval),
      });
      growthRepo.updateInviteLinkExtras(id, { campaignTag });
      ids.push(id);
    }
    return res.json({ ok: true, createdCount: ids.length, links: opsRepo.listInviteLinks() });
  });

  router.post('/invite-links/create-live', async (req, res) => {
    try {
      const {
        accountId,
        targetGroup,
        destinationId,
        label = 'رابط دعوة حي',
        sourceTag = '',
        campaignTag = '',
        requestNeeded = false,
        usageLimit = 0,
        expiresDays = 30,
      } = (req.body ?? {}) as Record<string, unknown>;
      const chosenAcc = String(accountId || listAccounts(false).find((a) => a.hasConnectedSession)?.id || '');
      const cleanGroup = String(targetGroup || '').trim();
      if (!chosenAcc || !cleanGroup) {
        return res.status(400).json({ error: 'الحساب المتصل والوجهة مطلوبان لإنشاء رابط حي.' });
      }
      if (!enforceAccountScope(req, res, [chosenAcc])) return;
      const expireUnix = Number(expiresDays) > 0 ? Math.floor(Date.now() / 1000) + Number(expiresDays) * 86400 : undefined;
      const live = await createTelegramInviteLinkLive({
        accountId: chosenAcc,
        targetGroup: cleanGroup,
        title: String(label),
        requestNeeded: Boolean(requestNeeded),
        usageLimit: Number(usageLimit || 0),
        expireDateUnix: expireUnix,
      });
      const id = opsRepo.upsertInviteLink({
        destinationId: destinationId ? String(destinationId) : undefined,
        label: String(label),
        url: live.link,
        sourceTag: String(sourceTag || ''),
        memberLimit: live.usageLimit,
        expiresAt: live.expireDate ? new Date(live.expireDate * 1000).toISOString() : undefined,
        requiresApproval: live.requestNeeded,
      });
      growthRepo.updateInviteLinkExtras(id, {
        campaignTag: String(campaignTag || ''),
        telegramManaged: true,
        destinationHandle: cleanGroup,
      });
      return res.json({ ok: true, id, live, links: opsRepo.listInviteLinks() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء الرابط على تيليغرام.' });
    }
  });

  router.post('/invite-links/:id/revoke-live', async (req, res) => {
    try {
      const { accountId, targetGroup, reactivate = false } = (req.body ?? {}) as {
        accountId?: string;
        targetGroup?: string;
        reactivate?: boolean;
      };
      const hit = (opsRepo.listInviteLinks() as Array<Record<string, unknown>>).find((l) => String(l.id) === req.params.id);
      if (!hit) return res.status(404).json({ error: 'الرابط غير موجود.' });
      const linkedDest = hit.destination_id
        ? (opsRepo.listDestinations() as Array<Record<string, unknown>>).find((d) => String(d.id) === String(hit.destination_id))
        : undefined;
      const resolvedGroup =
        String(targetGroup || '').trim() ||
        String(hit.destination_handle || '').trim() ||
        String(linkedDest?.handle || linkedDest?.title || '').trim();
      const chosenAcc = accountId || listAccounts(false).find((a) => a.hasConnectedSession)?.id;

      if (Boolean(hit.telegram_managed)) {
        if (!chosenAcc || !resolvedGroup) {
          return res.status(400).json({
            error: 'هذا الرابط مُدار على تيليغرام — يرجى توفير حساب متصل ومعرف الوجهة لتعديله فعلياً.',
          });
        }
        if (!enforceAccountScope(req, res, [chosenAcc])) return;
        await editOrRevokeTelegramInviteLinkLive({
          accountId: chosenAcc,
          targetGroup: resolvedGroup,
          linkUrl: String(hit.url),
          revoked: !reactivate,
        });
      }
      growthRepo.updateInviteLinkExtras(req.params.id, { status: reactivate ? 'active' : 'revoked' });
      return res.json({ ok: true, links: opsRepo.listInviteLinks() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تعديل حالة الرابط على تيليغرام.' });
    }
  });

  // ---------------- Join Requests Advanced (PDF p.3) ----------------
  router.get('/join-requests/rules', (_req, res) => {
    return res.json({ rules: growthRepo.listDestinationRules() });
  });

  router.put('/join-requests/rules/:destId', (req, res) => {
    growthRepo.upsertDestinationRule(req.params.destId, req.body ?? {});
    return res.json({ ok: true, rules: growthRepo.listDestinationRules() });
  });

  router.post('/join-requests/auto-process-advanced', async (req, res) => {
    try {
    const body = (req.body ?? {}) as {
      mode?: 'manual' | 'approve_all' | 'rules';
      requireAvatar?: boolean;
      requireUsername?: boolean;
      requireSubscription?: boolean;
      blockObviousBots?: boolean;
      blockScamNames?: boolean;
      blockedWords?: string[];
      allowedScripts?: Array<'arabic' | 'latin' | 'cyrillic' | 'cjk' | 'any'>;
      humanDelayMinSec?: number;
      humanDelayMaxSec?: number;
      destinationId?: string;
      executeLive?: boolean;
      botId?: string;
      chatId?: string;
    };
    const allPending = (opsRepo.listJoinRequests() as Array<Record<string, unknown>>).filter((r) => {
      if (r.status !== 'pending') return false;
      if (body.destinationId && String(r.destination_id ?? '') !== body.destinationId) return false;
      return true;
    });
    const destRule = body.destinationId ? growthRepo.getDestinationRule(body.destinationId) : null;
    const effRequireSub = body.requireSubscription ?? Boolean(destRule?.require_subscription);
    const liveBotId = body.executeLive ? (body.botId || listBotTokens()[0]?.id || '') : '';
    const liveChatId = body.executeLive ? String(body.chatId || '').trim() : '';
    let approved = 0;
    let rejected = 0;
    let review = 0;
    let liveErrors = 0;
    const decisions: Array<{ id: string; decision: string; reason: string; suggestedDelaySec: number; liveExecuted?: boolean }> = [];

    for (const r of allPending) {
      const subUnknown = r.is_subscribed === null || r.is_subscribed === undefined;
      if (effRequireSub && subUnknown) {
        review += 1;
        decisions.push({
          id: String(r.id),
          decision: 'review',
          reason: 'حالة الاشتراك غير متوفرة للتحقق — أُحيل للمراجعة اليدوية بدلاً من القبول التلقائي.',
          suggestedDelaySec: 0,
        });
        continue;
      }

      const verdict = evaluateJoinRequestFilters(
        {
          applicantName: String(r.applicant_name ?? ''),
          applicantUsername: String(r.applicant_username ?? ''),
          applicantBio: String(r.applicant_bio ?? ''),
          hasAvatar: Boolean(r.has_avatar),
          isSubscribed: subUnknown ? false : Boolean(r.is_subscribed),
        },
        {
          mode: body.mode ?? (destRule?.review_mode as 'manual' | 'approve_all' | 'rules' | undefined) ?? 'rules',
          requireAvatar: body.requireAvatar ?? Boolean(destRule?.require_avatar),
          requireUsername: body.requireUsername ?? Boolean(destRule?.require_username),
          requireSubscription: effRequireSub,
          blockObviousBots: body.blockObviousBots !== false,
          blockScamNames: body.blockScamNames !== false,
          blockedWords: Array.isArray(body.blockedWords) && body.blockedWords.length > 0
            ? body.blockedWords
            : String(destRule?.blocked_words_csv ?? '').split(',').map((s) => s.trim()).filter(Boolean),
          allowedScripts: Array.isArray(body.allowedScripts) && body.allowedScripts.length > 0
            ? body.allowedScripts
            : ['arabic', 'latin'],
          humanDelayMinSec: body.humanDelayMinSec ?? Number(destRule?.human_delay_min_sec ?? 0),
          humanDelayMaxSec: body.humanDelayMaxSec ?? Number(destRule?.human_delay_max_sec ?? 0),
        }
      );

      let liveExecuted = false;
      const applicantUid = String(r.applicant_user_id ?? '').trim();
      if (body.executeLive && liveBotId && liveChatId && applicantUid && (verdict.decision === 'approve' || verdict.decision === 'reject')) {
        try {
          await decideTelegramBotJoinRequest({
            botId: liveBotId,
            chatId: liveChatId,
            userId: applicantUid,
            approve: verdict.decision === 'approve',
          });
          liveExecuted = true;
        } catch {
          liveErrors += 1;
          review += 1;
          decisions.push({
            id: String(r.id),
            decision: 'review',
            reason: 'تعذر تنفيذ القرار عبر Telegram Bot API — أُبقي معلقاً للمراجعة.',
            suggestedDelaySec: verdict.suggestedDelaySec,
            liveExecuted: false,
          });
          continue;
        }
      }

      decisions.push({ id: String(r.id), ...verdict, liveExecuted });
      if (verdict.decision === 'approve') {
        const suffix = liveExecuted ? ' (نُفّذ عبر Bot API)' : ' (فرز محلي — لم يُرسل إلى تيليغرام)';
        opsRepo.decideJoinRequest(String(r.id), 'approved', `${verdict.reason}${suffix}`);
        approved++;
      } else if (verdict.decision === 'reject') {
        const suffix = liveExecuted ? ' (نُفّذ عبر Bot API)' : ' (فرز محلي — لم يُرسل إلى تيليغرام)';
        opsRepo.decideJoinRequest(String(r.id), 'rejected', `${verdict.reason}${suffix}`);
        rejected++;
      } else {
        review++;
      }
    }

    return res.json({
      processed: allPending.length,
      approved,
      rejected,
      review,
      liveErrors,
      localOnly: !(body.executeLive && liveBotId && liveChatId),
      decisions,
      requests: opsRepo.listJoinRequests(),
    });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ المعالجة المتقدمة لطلبات الانضمام.' });
    }
  });

  router.get('/join-requests/export', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'bulk_export', 'growth_join_requests', 'export')) return;
    const format = String(req.query.format ?? 'csv');
    const requests = opsRepo.listJoinRequests() as Array<Record<string, unknown>>;
    const headers = ['ID', 'الاسم', 'اسم المستخدم', 'صورة شخصية', 'الحالة', 'السبب', 'التاريخ'];
    const rows = requests.map((r) => [
      r.id,
      r.applicant_name,
      r.applicant_username ?? '',
      r.has_avatar ? 'نعم' : 'لا',
      r.status,
      r.decision_reason ?? '',
      r.created_at ?? '',
    ]);
    if (format === 'xlsx') {
      const safeRows = rows.map((row) => row.map((v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v)));
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headers, ...safeRows]);
      XLSX.utils.book_append_sheet(wb, ws, 'JoinRequests');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="join-requests.xlsx"');
      return res.send(buf);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="join-requests.csv"');
    return res.send(buildCsvDocument(headers, rows));
  });

  router.post('/join-requests/test-bot', async (req, res) => {
    try {
      const { botId, chatId } = (req.body ?? {}) as { botId?: string; chatId?: string };
      const chosenBot = botId || listBotTokens()[0]?.id;
      if (!chosenBot || !chatId?.trim()) {
        return res.status(400).json({ error: 'البوت ومعرّف القناة مطلوبان لاختبار الصلاحيات.' });
      }
      const info = await fetchBotChatSummary(chosenBot, chatId.trim());
      return res.json({ ok: true, info });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'فشل التحقق من صلاحيات البوت.' });
    }
  });

  // ---------------- Account Growth Metadata (PDF p.5) ----------------
  router.get('/accounts-meta', (_req, res) => {
    const accounts = listAccounts(false);
    const settings = growthRepo.getSettings();
    const enriched = accounts.map((a) => {
      const meta = growthRepo.getAccountMeta(a.id);
      const capInfo = computeEffectiveDailyCap({
        manualCap: a.dailyAddsCap,
        ageDays: meta.age_days,
        dayIndex: meta.invite_day_index,
        schedule: settings.pacing.dailyCapRampSchedule,
        hardMax: settings.pacing.dailyCapHardMax,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        scaleByHealth: settings.pacing.scaleQuotaByHealth,
        isPremium: Boolean(meta.is_premium),
      });
      return {
        id: a.id,
        displayName: a.displayName,
        phone: a.phone,
        role: a.role || 'worker',
        state: a.state,
        hasConnectedSession: a.hasConnectedSession,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        dailyAddsUsed: a.dailyAddsUsed,
        dailyAddsLimit: capInfo.effectiveCap,
        manualCap: capInfo.manualCap,
        ageTier: capInfo.ageTier,
        ageTierCap: capInfo.ageTierCap,
        ageTierLabelAr: capInfo.ageTierLabelAr,
        rampCap: capInfo.rampUpCap,
        governingReason: capInfo.governingReason,
        governingReasonAr: capInfo.governingReasonAr,
        meta,
      };
    });
    return res.json({ accounts: enriched });
  });

  router.put('/accounts-meta/:accountId', (req, res) => {
    if (!enforceAccountScope(req, res, [req.params.accountId])) return;
    const meta = growthRepo.upsertAccountMeta(req.params.accountId, req.body ?? {});
    return res.json({ ok: true, meta });
  });

  // ---------------- Outcomes, Retention & Ghost Check (PDF p.5) ----------------
  router.get('/outcomes', (_req, res) => {
    const outcomes = growthRepo.listOutcomes(500);
    const rows: TargetOutcomeRow[] = outcomes.map((o) => ({
      sourceList: String(o.source_list ?? 'عام'),
      status: String(o.status ?? 'skipped') as GrowthTargetOutcomeStatus,
      createdAtIso: String(o.created_at ?? ''),
      leftAtIso: o.left_at ? String(o.left_at) : null,
      retainedDay1: o.retained_day1 === null || o.retained_day1 === undefined ? null : Boolean(o.retained_day1),
      retainedDay7: o.retained_day7 === null || o.retained_day7 === undefined ? null : Boolean(o.retained_day7),
    }));
    const retention = computeRetentionMetrics(rows, { timezone: getRotationConfig().timezone || 'UTC' });
    const addedSamples = outcomes.filter((o) => o.status === 'added' && o.member_count_before !== null && o.member_count_after !== null);
    const minBefore = addedSamples.length > 0 ? Math.min(...addedSamples.map((o) => Number(o.member_count_before))) : 0;
    const maxAfter = addedSamples.length > 0 ? Math.max(...addedSamples.map((o) => Number(o.member_count_after))) : 0;
    const ghostCheck = detectSilentGhostAdd({
      reportedAddedCount: addedSamples.length,
      memberCountBefore: minBefore,
      memberCountAfter: maxAfter,
    });
    return res.json({ outcomes, retention, ghostCheck });
  });

  router.patch('/outcomes/:id/retention', (req, res) => {
    const ok = growthRepo.updateOutcomeRetention(req.params.id, req.body ?? {});
    if (!ok) return res.status(404).json({ error: 'السجل غير موجود.' });
    return res.json({ ok: true });
  });

  router.post('/outcomes/feedback-suppression', (_req, res) => {
    const outcomes = growthRepo.listOutcomes(500);
    const bad = outcomes.filter((o) => (o.status === 'rejected' || Boolean(o.left_at) || Boolean(o.reported_flag)) && o.target_handle);
    let added = 0;
    for (const o of bad) {
      opsRepo.addSuppressionEntry({
        matchType: 'username',
        matchValue: String(o.target_handle),
        reason: o.reported_flag ? 'report_signal' : o.left_at ? 'churned_after_invite' : 'rejected_invite',
        consentSource: 'growth_feedback_loop',
        notes: 'تغذية راجعة تلقائية من نتائج النمو والاحتفاظ',
      });
      added++;
    }
    return res.json({ ok: true, sentToSuppression: added });
  });

  router.get('/outcomes/export', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'bulk_export', 'growth_outcomes', 'export')) return;
    const ctx = (req as PlatformRequest).operatorContext;
    const canSeePhones = !ctx || hasSensitivePermission(ctx, 'view_phones');
    const format = String(req.query.format ?? 'csv');
    const outcomes = growthRepo.listOutcomes(1000);
    const headers = ['الهدف', 'المعرف', 'الوجهة', 'الحساب المنفّذ', 'المصدر', 'الحالة', 'رمز الخطأ', 'السبب', 'التاريخ'];
    const rows = outcomes.map((o) => [
      o.target_name ?? '',
      o.target_handle ?? '',
      o.destination_handle ?? '',
      maskSensitivePhone(String(o.account_phone ?? ''), canSeePhones),
      o.source_list ?? '',
      o.status ?? '',
      o.error_code ?? '',
      o.reason_ar ?? '',
      o.created_at ?? '',
    ]);
    if (format === 'xlsx') {
      const safeRows = rows.map((row) => row.map((v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v)));
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headers, ...safeRows]);
      XLSX.utils.book_append_sheet(wb, ws, 'GrowthOutcomes');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="growth-outcomes.xlsx"');
      return res.send(buf);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="growth-outcomes.csv"');
    return res.send(buildCsvDocument(headers, rows));
  });

  // ---------------- Audit Log (PDF p.6) ----------------
  router.get('/audit-log', (_req, res) => {
    return res.json({ audit: growthRepo.listAuditLog(300) });
  });

  // ---------------- Growth Methods Campaigns (PDF p.2) ----------------
  router.get('/methods', (_req, res) => {
    return res.json({ catalog: GROWTH_METHODS_CATALOG, campaigns: growthRepo.listMethodCampaigns() });
  });

  router.post('/methods', (req, res) => {
    const { title, methodType } = (req.body ?? {}) as { title?: string; methodType?: string };
    if (!title?.trim() || !methodType?.trim()) {
      return res.status(400).json({ error: 'العنوان ونوع طريقة النمو مطلوبان.' });
    }
    const id = growthRepo.addMethodCampaign({ ...(req.body ?? {}), title, methodType });
    return res.json({ ok: true, id, campaigns: growthRepo.listMethodCampaigns() });
  });

  router.put('/methods/:id', (req, res) => {
    const ok = growthRepo.updateMethodCampaign(req.params.id, req.body ?? {});
    if (!ok) return res.status(404).json({ error: 'حملة طريقة النمو غير موجودة.' });
    return res.json({ ok: true, campaigns: growthRepo.listMethodCampaigns() });
  });

  router.delete('/methods/:id', (req, res) => {
    growthRepo.deleteMethodCampaign(req.params.id);
    return res.json({ ok: true, campaigns: growthRepo.listMethodCampaigns() });
  });

  // ---------------- Unified Do-Not-Add / Scoped Blacklist (Decision #2 / A2 / Feature 3.9) ----------------
  function buildSuppressionPayload(scopeFilter?: string, q?: string, reasonFilter?: string) {
    const validScopes = new Set(['global', 'adder', 'adder_only', 'dm']);
    const raw = opsRepo.listSuppressionEntries() as Array<Record<string, unknown>>;
    const reasonCounts: Record<string, number> = {};
    for (const row of raw) {
      const r = String(row.reason || 'other');
      reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
    }
    const query = (q || '').trim().toLowerCase();
    const entries = raw.filter((row) => {
      const s = String(row.scope || 'global');
      if (scopeFilter && scopeFilter !== 'all' && validScopes.has(scopeFilter) && s !== scopeFilter) return false;
      if (reasonFilter && reasonFilter !== 'all' && String(row.reason || '') !== reasonFilter) return false;
      if (query) {
        const hay = `${row.match_value ?? ''} ${row.reason ?? ''} ${row.notes ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    return { entries, total: raw.length, reasonCounts };
  }

  router.get('/suppression', (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const reason = typeof req.query.reason === 'string' ? req.query.reason : 'all';
    return res.json(buildSuppressionPayload(scope, q, reason));
  });

  router.post('/suppression', (req, res) => {
    const {
      matchValue,
      matchType = 'username',
      reason = 'do_not_add',
      consentSource = 'manual',
      notes = '',
      scope = 'adder_only',
      addedBy = 'manual',
    } = (req.body ?? {}) as {
      matchValue?: string;
      matchType?: 'username' | 'phone' | 'userId' | 'keyword';
      reason?: string;
      consentSource?: string;
      notes?: string;
      scope?: 'global' | 'adder' | 'adder_only' | 'dm';
      addedBy?: 'manual' | 'auto';
    };
    if (!matchValue?.trim()) return res.status(400).json({ error: 'القيمة (اسم مستخدم/معرّف/هاتف) مطلوبة.' });
    const id = opsRepo.addSuppressionEntry({
      matchType,
      matchValue: matchValue.trim(),
      reason,
      consentSource,
      notes,
      scope,
      addedBy,
    });
    return res.json({ ok: true, id, ...buildSuppressionPayload() });
  });

  router.post('/suppression/import', (req, res) => {
    const { text = '', scope = 'adder_only', reason = 'manual_import' } = (req.body ?? {}) as {
      text?: string;
      scope?: 'global' | 'adder' | 'adder_only' | 'dm';
      reason?: string;
    };
    const lines = String(text)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return res.status(400).json({ error: 'النص فارغ.' });
    let imported = 0;
    for (const line of lines.slice(0, 5000)) {
      const parts = line.split(/[,\t;]/).map((p) => p.trim());
      const rawVal = parts[0];
      if (!rawVal || rawVal.toLowerCase() === 'value' || rawVal.toLowerCase() === 'match_value') continue;
      const entryReason = parts[1] || reason;
      const matchType: 'username' | 'phone' | 'userId' = /^\+?\d{9,}$/.test(rawVal)
        ? rawVal.startsWith('+')
          ? 'phone'
          : 'userId'
        : 'username';
      opsRepo.addSuppressionEntry({
        matchType,
        matchValue: rawVal,
        reason: entryReason,
        consentSource: 'bulk_import',
        scope,
        addedBy: 'manual',
      });
      imported++;
    }
    return res.json({ ok: true, imported, ...buildSuppressionPayload() });
  });

  router.get('/suppression/export', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'bulk_export', 'growth_suppression', 'export')) return;
    const format = String(req.query.format ?? 'csv');
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const { entries } = buildSuppressionPayload(scope);
    if (format === 'txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="blacklist-export.txt"');
      return res.send(entries.map((e) => String(e.match_value ?? '')).join('\n'));
    }
    const headers = ['القيمة', 'النوع', 'النطاق', 'السبب', 'المصدر', 'تاريخ الإضافة'];
    const rows = entries.map((e) => [
      e.match_value ?? '',
      e.match_type ?? '',
      e.scope ?? 'global',
      e.reason ?? '',
      e.added_by ?? 'manual',
      e.created_at ?? '',
    ]);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="blacklist-export.csv"');
    return res.send(buildCsvDocument(headers, rows));
  });

  router.put('/suppression/:id', (req, res) => {
    const { scope, reason, notes } = (req.body ?? {}) as {
      scope?: 'global' | 'adder' | 'adder_only' | 'dm';
      reason?: string;
      notes?: string;
    };
    const entries = opsRepo.listSuppressionEntries() as Array<Record<string, unknown>>;
    const existing = entries.find((e) => String(e.id) === req.params.id);
    if (!existing) return res.status(404).json({ error: 'السجل غير موجود في قائمة المنع.' });
    opsRepo.deleteSuppressionEntry(req.params.id);
    opsRepo.addSuppressionEntry({
      matchType: (existing.match_type as 'username' | 'phone' | 'userId' | 'keyword') || 'username',
      matchValue: String(existing.match_value ?? ''),
      reason: reason ?? String(existing.reason ?? 'do_not_add'),
      consentSource: String(existing.consent_source ?? 'manual_edit'),
      notes: notes ?? String(existing.notes ?? ''),
      scope: scope ?? (String(existing.scope ?? 'adder_only') as 'global' | 'adder' | 'adder_only' | 'dm'),
      addedBy: (existing.added_by as 'manual' | 'auto') || 'manual',
    });
    growthRepo.appendAudit({
      action: 'suppression_updated',
      outcome: 'ok',
      targetHandle: String(existing.match_value ?? ''),
      detailsAr: `تعديل نطاق المنع إلى (${scope ?? existing.scope}).`,
    });
    return res.json({ ok: true, ...buildSuppressionPayload() });
  });

  router.delete('/suppression/:id', (req, res) => {
    const entries = opsRepo.listSuppressionEntries() as Array<Record<string, unknown>>;
    const existing = entries.find((e) => String(e.id) === req.params.id);
    if (existing && String(existing.scope ?? 'global') === 'global') {
      if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'growth_suppression_global', req.params.id)) return;
    }
    opsRepo.deleteSuppressionEntry(req.params.id);
    growthRepo.appendAudit({
      action: 'suppression_deleted',
      outcome: 'ok',
      targetHandle: existing ? String(existing.match_value ?? '') : req.params.id,
      detailsAr: `حذف عنصر من قائمة المنع (النطاق السابق: ${existing?.scope ?? 'unknown'}).`,
    });
    return res.json({ ok: true, ...buildSuppressionPayload() });
  });

  // ---------------- Section E: Rotation Control Endpoints (E1–E11) ----------------
  function getRotationConfig(): RotationRuntimeConfig {
    const raw = getSetting<Partial<RotationRuntimeConfig>>('rotationConfig', DEFAULT_ROTATION_RUNTIME_CONFIG);
    return {
      ...DEFAULT_ROTATION_RUNTIME_CONFIG,
      ...raw,
      exclusionRules: {
        ...DEFAULT_ROTATION_EXCLUSION_RULES,
        ...(raw.exclusionRules ?? {}),
      },
      notificationSettings: {
        ...DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
        ...(raw.notificationSettings ?? {}),
        minIntervalSec: Math.max(60, Math.floor(Number(raw.notificationSettings?.minIntervalSec ?? 120))),
      },
    };
  }

  router.get('/rotation/config', (_req, res) => {
    return res.json({
      config: getRotationConfig(),
      profiles: ROTATION_PROFILES,
    });
  });

  router.put('/rotation/config', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'growth_rotation_config', 'update')) return;
    const cur = getRotationConfig();
    const body = (req.body ?? {}) as Partial<RotationRuntimeConfig>;
    const customMin = Math.max(5, Math.min(600, Math.round(Number(body.customMinDelaySec ?? cur.customMinDelaySec ?? 45))));
    const customMax = Math.max(customMin + 1, Math.min(1200, Math.round(Number(body.customMaxDelaySec ?? cur.customMaxDelaySec ?? 95))));
    const next: RotationRuntimeConfig = {
      ...cur,
      ...body,
      dutyCycleRestRatio: Math.max(0.1, Math.min(0.5, Number(body.dutyCycleRestRatio ?? cur.dutyCycleRestRatio))),
      dutyCycleMinFleetSize: Math.max(2, Math.min(50, Math.round(Number(body.dutyCycleMinFleetSize ?? cur.dutyCycleMinFleetSize ?? 4)))),
      forcedSwitchRestMinutes: Math.max(1, Math.min(240, Math.round(Number(body.forcedSwitchRestMinutes ?? cur.forcedSwitchRestMinutes ?? 10)))),
      deadStallThresholdMinutes: Math.max(1, Math.min(240, Math.round(Number(body.deadStallThresholdMinutes ?? cur.deadStallThresholdMinutes ?? 15)))),
      customMinDelaySec: customMin,
      customMaxDelaySec: customMax,
      customForceSwitchOps: Math.max(0, Math.min(100, Math.round(Number(body.customForceSwitchOps ?? cur.customForceSwitchOps ?? 5)))),
      microPauseChancePct: Math.max(0, Math.min(100, Math.round(Number(body.microPauseChancePct ?? cur.microPauseChancePct ?? 12)))),
      microPauseBonusSec: Math.max(0, Math.min(300, Math.round(Number(body.microPauseBonusSec ?? cur.microPauseBonusSec ?? 25)))),
      minHealthScoreOverride:
        body.minHealthScoreOverride !== undefined && Number.isFinite(Number(body.minHealthScoreOverride))
          ? Math.max(0, Math.min(100, Math.round(Number(body.minHealthScoreOverride))))
          : cur.minHealthScoreOverride,
      minAgeDaysOverride:
        body.minAgeDaysOverride !== undefined && Number.isFinite(Number(body.minAgeDaysOverride))
          ? Math.max(0, Math.min(365, Math.round(Number(body.minAgeDaysOverride))))
          : cur.minAgeDaysOverride,
      exclusionRules: {
        ...cur.exclusionRules,
        ...(body.exclusionRules ?? {}),
      },
      notificationSettings: {
        ...cur.notificationSettings,
        ...(body.notificationSettings ?? {}),
        minIntervalSec: Math.max(60, Math.floor(Number(body.notificationSettings?.minIntervalSec ?? cur.notificationSettings.minIntervalSec))),
      },
    };
    setSetting('rotationConfig', next);
    return res.json({ ok: true, config: next });
  });

  router.get('/rotation/queue', (_req, res) => {
    const cfg = getRotationConfig();
    const settings = growthRepo.getSettings();
    const accounts = listAccounts(false);
    const now = new Date();
    const items = accounts.map((a, idx) => {
      const meta = growthRepo.getAccountMeta(a.id);
      const capInfo = computeEffectiveDailyCap({
        manualCap: a.dailyAddsCap,
        ageDays: meta.age_days,
        dayIndex: meta.invite_day_index,
        schedule: settings.pacing.dailyCapRampSchedule,
        hardMax: settings.pacing.dailyCapHardMax,
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        scaleByHealth: settings.pacing.scaleQuotaByHealth,
        isPremium: Boolean(meta.is_premium),
      });
      const excl = evaluateRotationExclusions(
        {
          state: a.state,
          healthScore: a.healthScore ?? a.trustScore ?? 0,
          proxyId: a.proxyId ?? null,
          dailyAddsUsed: a.dailyAddsUsed,
          effectiveDailyCap: capInfo.effectiveCap,
          ageDays: meta.age_days,
          mutualContactsOnly: Boolean(meta.mutual_contacts_only),
          pausedInGrowth: Boolean(meta.paused_in_growth),
          isRetired: Boolean(meta.is_retired),
          excludedReason: meta.excluded_reason || '',
          dutyRestUntil: meta.duty_rest_until ?? null,
        },
        cfg.exclusionRules,
        {
          minHealthScore: cfg.minHealthScoreOverride ?? settings.minHealthScore,
          minAgeDays: cfg.minAgeDaysOverride ?? settings.minAccountAgeDays,
          nowMs: now.getTime(),
        }
      );
      return {
        id: a.id,
        displayName: a.displayName,
        phone: a.phone,
        role: a.role || 'worker',
        state: a.state,
        hasConnectedSession: Boolean(a.hasConnectedSession),
        healthScore: a.healthScore ?? a.trustScore ?? 0,
        ageDays: meta.age_days,
        dailyAddsUsed: a.dailyAddsUsed,
        effectiveDailyCap: capInfo.effectiveCap,
        remainingQuota: Math.max(0, capInfo.effectiveCap - a.dailyAddsUsed),
        governingReasonAr: capInfo.governingReasonAr,
        queueOrder: meta.queue_order && meta.queue_order > 0 ? meta.queue_order : idx + 1,
        pausedInGrowth: Boolean(meta.paused_in_growth),
        excludedReason: meta.excluded_reason || '',
        lastSwitchAt: meta.last_switch_at ?? null,
        dutyRestUntil: meta.duty_rest_until ?? null,
        attemptsToday: meta.attempts_today,
        excluded: excl.excluded,
        exclusionReasonsAr: excl.reasonsAr,
      };
    });

    items.sort((a, b) => a.queueOrder - b.queueOrder);
    const activeQueue = items.filter((i) => !i.excluded);
    const excludedAccounts = items.filter((i) => i.excluded);
    const dutyCycle = evaluateDutyCycle({
      activeAccountCount: activeQueue.filter((i) => i.hasConnectedSession).length,
      restRatio: cfg.dutyCycleRestRatio,
      minFleetSize: Math.max(2, Math.min(50, Math.round(Number(cfg.dutyCycleMinFleetSize ?? 4)))),
    });
    const resetCountdown = computeNextResetCountdown(now, cfg.timezone || 'UTC');

    return res.json({
      queue: activeQueue,
      excludedAccounts,
      allAccounts: items,
      dutyCycle,
      resetCountdown,
      config: cfg,
    });
  });

  router.post('/rotation/queue/reorder', (req, res) => {
    const { orderedIds = [] } = (req.body ?? {}) as { orderedIds?: string[] };
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return res.status(400).json({ error: 'قائمة الترتيب مطلوبة.' });
    }
    growthRepo.reorderAccountQueue(orderedIds.map(String));
    growthRepo.appendAudit({
      action: 'queue_reordered',
      outcome: 'ok',
      detailsAr: `إعادة ترتيب طابور التدوير يدوياً (${orderedIds.length} حساب).`,
    });
    return res.json({ ok: true });
  });

  router.post('/rotation/queue/:accountId/action', (req, res) => {
    const accountId = req.params.accountId;
    if (!enforceAccountScope(req, res, [accountId])) return;
    const { action, reason = '', pauseMinutes } = (req.body ?? {}) as {
      action?: 'promote' | 'skip' | 'pause' | 'resume' | 'exclude' | 'reintegrate';
      reason?: string;
      pauseMinutes?: number;
    };
    const metaList = growthRepo.listAccountMeta();
    const accounts = listAccounts(false);
    const ordered = accounts
      .map((a, idx) => ({
        id: a.id,
        order: metaList.find((m) => m.account_id === a.id)?.queue_order || idx + 1,
      }))
      .sort((a, b) => a.order - b.order)
      .map((x) => x.id);

    if (action === 'promote') {
      const next = [accountId, ...ordered.filter((id) => id !== accountId)];
      growthRepo.reorderAccountQueue(next);
      return res.json({ ok: true, action });
    }
    if (action === 'skip') {
      const next = [...ordered.filter((id) => id !== accountId), accountId];
      growthRepo.reorderAccountQueue(next);
      return res.json({ ok: true, action });
    }
    if (action === 'pause') {
      const pm = pauseMinutes !== undefined && Number.isFinite(Number(pauseMinutes)) && Number(pauseMinutes) > 0
        ? Math.max(1, Math.min(1440, Math.round(Number(pauseMinutes))))
        : 0;
      if (pm > 0) {
        growthRepo.upsertAccountMeta(accountId, {
          duty_rest_until: new Date(Date.now() + pm * 60 * 1000).toISOString(),
        });
      } else {
        growthRepo.upsertAccountMeta(accountId, { paused_in_growth: 1 });
      }
      return res.json({ ok: true, action, pauseMinutes: pm || undefined });
    }
    if (action === 'resume') {
      growthRepo.upsertAccountMeta(accountId, { paused_in_growth: 0, duty_rest_until: null });
      return res.json({ ok: true, action });
    }
    if (action === 'exclude') {
      growthRepo.upsertAccountMeta(accountId, {
        paused_in_growth: 1,
        excluded_reason: String(reason || 'استبعاد يدوي من طابور التدوير'),
      });
      return res.json({ ok: true, action });
    }
    if (action === 'reintegrate') {
      growthRepo.upsertAccountMeta(accountId, {
        paused_in_growth: 0,
        excluded_reason: '',
        duty_rest_until: null,
      });
      return res.json({ ok: true, action });
    }
    return res.status(400).json({ error: 'إجراء طابور غير صالح.' });
  });

  router.post('/accounts-meta/:accountId/reset-counters', (req, res) => {
    if (!enforceAccountScope(req, res, [req.params.accountId])) return;
    const count = growthRepo.resetAccountMetaCounters(req.params.accountId);
    growthRepo.appendAudit({
      actorAccountId: req.params.accountId,
      action: 'daily_reset',
      outcome: 'ok',
      detailsAr: 'تصفير عداد الإضافات والمحاولات والأخطاء يدوياً للحساب.',
    });
    return res.json({ ok: true, resetCount: count });
  });

  router.post('/rotation/reset-all-counters', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'growth_rotation_reset_all', 'all')) return;
    const count = growthRepo.resetAccountMetaCounters();
    growthRepo.appendAudit({
      action: 'daily_reset',
      outcome: 'ok',
      detailsAr: `تصفير عدادات جميع الحسابات يدوياً (${count} حساب).`,
    });
    return res.json({ ok: true, resetCount: count });
  });

  router.get('/rotation/analytics', (_req, res) => {
    return res.json({ analytics: buildRotationAnalytics(growthRepo.listAuditLog(500)) });
  });

  router.get('/rotation/stall-check', (_req, res) => {
    const cfg = getRotationConfig();
    const stallMs = Math.max(1, Math.min(240, Math.round(Number(cfg.deadStallThresholdMinutes ?? 15)))) * 60 * 1000;
    const stalled = detectDeadStalledTasks(listTasks(true), Date.now(), stallMs);
    return res.json({ stalled, thresholdMinutes: Math.round(stallMs / 60000), checkedAt: new Date().toISOString() });
  });

  return router;
}
