import {
  accountsRepo,
  appendLogEntry,
  createAutoSqliteBackup,
  getAutoWarmerConfig,
  getExecutionMode,
  getFollowUpRule,
  getKillSwitch,
  getSchedule,
  getSetting,
  growthRepo,
  listAccounts,
  listBlacklist,
  listLeads,
  listScheduledPosts,
  listTasks,
  listThreads,
  listWarmingPlans,
  markThreadOutbound,
  opsRepo,
  setSetting,
  updateScheduledPostStatus,
  upsertAccount,
  upsertBlacklistEntryIdempotent,
  upsertLeads,
  upsertTask,
} from './db';
import {
  isAccountLocked,
  releaseAccountLock,
  tryAcquireAccountLock,
} from './accountBusyLock';
import { emitOperationalEvent } from './automationEvents';
import {
  executeLiveForwarderAndInterceptorPass,
  executeWarmingPlanStep,
  inviteSingleLeadToGroup,
  joinOrLeaveTelegramChat,
  runRealMeshChat,
  runRealWarmChannelAction,
  sendBotReplyMessage,
  sendBotRichPost,
  sendRealDirectMessage,
} from './telegramService';
import {
  effectiveWindow,
  getModeDelayRange,
  isLeadBlacklisted,
  resolveSpintax,
  selectNextWorkerAccount,
  shouldSendMultiStepFollowUp,
} from '../src/engine/omniLogic';
import {
  deriveGrowthRoleFromAccountRole,
  isRoleEligibleForModule,
} from '../src/engine/accountVaultLogic';
import {
  detectOptOutKeyword,
  evaluateCircuitBreaker,
  evaluateDestinationCapacity,
  isWithinDailyDmCap,
} from '../src/engine/operationsLogic';
import {
  DEFAULT_ROTATION_EXCLUSION_RULES,
  DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
  computeAdaptiveDelayState,
  computeEffectiveDailyCap,
  computeSpeedAdjustedDelayMs,
  detectDeadStalledTasks,
  detectSilentGhostAdd,
  evaluateDutyCycle,
  evaluateMinorGuardAndConsent,
  parseTelegramInviteError,
  sampleTimingDelayMs,
  selectSafeRotationDestination,
  shouldAllowRotationNotification,
  shouldForceAccountSwitch,
  type GrowthAccountRole,
  type InviteMethodMode,
  type RotationExclusionRules,
  type RotationNotificationSettings,
  type RotationProfileId,
  type TimingProfileId,
} from '../src/engine/growthLogic';
import {
  UNIFIED_READINESS_THRESHOLD,
  evaluateAccountWarmingEligibility,
  isWarmingPlanDueForDay,
  pickDiverseMeshDialogue,
} from '../src/engine/warmingAndScraperLogic';

export interface RotationRuntimeConfig {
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

export const DEFAULT_ROTATION_RUNTIME_CONFIG: RotationRuntimeConfig = {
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

export interface CampaignTaskConfig {
  kind: 'group_add' | 'dm_outreach';
  targetGroup?: string;
  spintaxTemplate?: string;
  forwardFromChannel?: string;
  forwardMsgId?: number;
  forwardWithText?: boolean;
  autoJoinTarget?: boolean;
  targetJoinedByAccountIds?: string[];
  leadIds: string[];
  cursorIndex: number;
  workerIndex: number;
  nextRunAt: number;
  minTrustThreshold: number;
  addedCount?: number;
  privacyFallbackCount?: number;
  skippedCount?: number;
  failedCount?: number;
  selectedAccountIds?: string[];
  allowedRoles?: GrowthAccountRole[];
  batchSize?: number;
  waveModeEnabled?: boolean;
  waveSize?: number;
  waveRestMinutes?: number;
  waveProgressCount?: number;
  consecutiveErrors?: number;
  phoneMode?: boolean;
  dmFallbackOnPrivacy?: boolean;
  skipPreviouslyFailed?: boolean;
  scheduledStartAt?: number;
  targetRegionCode?: string;
  sourceLabel?: string;
  deferredLeadIds?: string[];
  // Section D extensions
  inviteMethod?: InviteMethodMode;
  forceSwitchAfterOps?: number;
  opsSinceLastSwitch?: number;
  lastWorkerId?: string | null;
  adaptiveDelayMultiplier?: number;
  cleanOpsSinceFlood?: number;
  speedMultiplier?: number;
  excludedAccountIdsOnce?: string[];
  perLeadExcludedAccountIds?: Record<string, string[]>;
  // Section E extensions
  timingProfile?: TimingProfileId;
  // Tunable inline overrides
  scheduledEndAt?: number;
  operationTimeoutSec?: number;
  adaptiveStepPct?: number;
  adaptiveMaxMultiplier?: number;
  adaptiveDecayCleanOps?: number;
  scoreWeights?: Partial<import('../src/engine/growthLogic').ScoreWeightsConfig>;
}

export interface BackgroundHooks {
  generateWarmerDialogue?: () => Promise<{ line1: string; line2: string }>;
}

let runnerTimer: ReturnType<typeof setInterval> | null = null;
let tickLocked = false;
let lastStallCheckMs = 0;
const lastRotationNotifMs: Record<string, number> = {};
const followUpRetryAfterMs = new Map<string, number>();
let hooks: BackgroundHooks = {};

function maybeNotifyRotation(
  eventKey: keyof Omit<RotationNotificationSettings, 'minIntervalSec'>,
  settings: RotationNotificationSettings,
  payload: { eventType: string; severity: 'info' | 'warning' | 'critical'; title: string; message: string; entityId?: string }
): void {
  const nowMs = Date.now();
  const prev = lastRotationNotifMs[eventKey] ?? 0;
  if (!shouldAllowRotationNotification({ eventKey, settings, lastSentAtMs: prev, nowMs })) return;
  lastRotationNotifMs[eventKey] = nowMs;
  void emitOperationalEvent({
    eventType: payload.eventType,
    severity: payload.severity,
    category: 'growth',
    title: payload.title,
    message: payload.message,
    entityType: 'rotation',
    entityId: payload.entityId,
  });
}

export function setBackgroundHooks(nextHooks: BackgroundHooks): void {
  hooks = nextHooks;
}

export async function processCampaignTick(): Promise<void> {
  if (tickLocked) return;
  tickLocked = true;
  try {
    const tasks = listTasks(true);
    const killSwitch = getKillSwitch();
    const globalSchedule = getSchedule();
    const now = Date.now();
    const globalWindow = effectiveWindow(null, globalSchedule, new Date(now));
    const inWorkHours = globalWindow.allowed;
    const rotationCfg = getSetting<RotationRuntimeConfig>('rotationConfig', DEFAULT_ROTATION_RUNTIME_CONFIG);

    // E6: Dead-stall detector runs once per minute (excludes scheduled_sleep & waveRest)
    if (!killSwitch && now - lastStallCheckMs >= 60_000) {
      lastStallCheckMs = now;
      const stallMs = Math.max(1, Math.min(240, Number(rotationCfg.deadStallThresholdMinutes ?? 15))) * 60 * 1000;
      const stalled = detectDeadStalledTasks(tasks, now, stallMs);
      for (const s of stalled) {
        growthRepo.appendAudit({
          action: 'dead_stall_detected',
          outcome: 'warning',
          targetId: s.taskId,
          targetName: s.title,
          detailsAr: s.reasonAr,
        });
        maybeNotifyRotation('onDeadStall', rotationCfg.notificationSettings, {
          eventType: 'rotation.dead_stall',
          severity: 'warning',
          title: `توقف صامت محتمل: ${s.title}`,
          message: s.reasonAr,
          entityId: s.taskId,
        });
      }
    }

    for (const task of tasks) {
      if (!task.configJson) continue;

      let cfg: CampaignTaskConfig;
      try {
        cfg = JSON.parse(task.configJson) as CampaignTaskConfig;
      } catch {
        continue;
      }

      if (killSwitch && task.status === 'running') {
        upsertTask({
          ...task,
          status: 'suspended',
          lastEvent: 'متوقفة بسبب الإيقاف الطارئ العام',
        });
        continue;
      }

      if (!inWorkHours && task.status === 'running') {
        upsertTask({
          ...task,
          status: 'scheduled_sleep',
          lastEvent: 'سبات تلقائي خارج ساعات العمل المجدولة',
        });
        continue;
      }

      if (inWorkHours && !killSwitch && task.status === 'scheduled_sleep') {
        upsertTask({
          ...task,
          status: 'running',
          lastEvent: 'استئناف تلقائي ضمن ساعات العمل',
        });
        continue;
      }

      if (task.status !== 'running') continue;
      if (cfg.scheduledStartAt && now < cfg.scheduledStartAt) continue;
      if (cfg.scheduledEndAt && now >= cfg.scheduledEndAt) {
        upsertTask({
          ...task,
          status: 'completed',
          progress: Math.min(task.total, cfg.cursorIndex),
          lastEvent: 'توقفت الحملة تلقائياً لبلوغ تاريخ/وقت النهاية المحدد.',
          configJson: JSON.stringify(cfg),
        });
        continue;
      }
      if (now < (cfg.nextRunAt || 0)) continue;

      const allLeads = listLeads();
      const leadMap = new Map(allLeads.map((l) => [l.id, l]));

      // D1: Hydrate checkpoint to skip already-processed leads safely on resume
      const checkpoint = growthRepo.getCheckpoint(task.id);
      const processedSet = new Set<string>(checkpoint?.processed_lead_ids ?? []);
      if (checkpoint) {
        if (checkpoint.cursor_index > cfg.cursorIndex) cfg.cursorIndex = checkpoint.cursor_index;
        if (checkpoint.adaptive_delay_multiplier > (cfg.adaptiveDelayMultiplier ?? 1)) {
          cfg.adaptiveDelayMultiplier = checkpoint.adaptive_delay_multiplier;
        }
        if ((cfg.opsSinceLastSwitch ?? 0) === 0 && checkpoint.ops_since_last_switch > 0) {
          cfg.opsSinceLastSwitch = checkpoint.ops_since_last_switch;
        }
        if (!cfg.lastWorkerId && checkpoint.last_worker_id) {
          cfg.lastWorkerId = checkpoint.last_worker_id;
        }
      }

      while (
        cfg.cursorIndex < cfg.leadIds.length &&
        (!leadMap.has(cfg.leadIds[cfg.cursorIndex]) || processedSet.has(cfg.leadIds[cfg.cursorIndex]))
      ) {
        cfg.cursorIndex += 1;
      }

      if (cfg.cursorIndex >= cfg.leadIds.length) {
        upsertTask({
          ...task,
          status: 'completed',
          progress: task.total,
          lastEvent: `اكتملت الحملة (${cfg.addedCount ?? task.progress} منجز، ${cfg.privacyFallbackCount ?? 0} محوّل لـ DM، ${cfg.skippedCount ?? 0} متخطّى، ${cfg.failedCount ?? 0} فاشل)`,
          configJson: JSON.stringify(cfg),
        });
        appendLogEntry('System', task.activeAccountPhone || 'CAMPAIGN', `اكتمال المهمة: ${task.title}`, 'success');
        void emitOperationalEvent({
          eventType: 'campaign.completed',
          severity: 'info',
          category: 'campaigns',
          title: `اكتمال الحملة: ${task.title}`,
          message: `أُنجز ${cfg.addedCount ?? task.progress} سجل وتحوّل ${cfg.privacyFallbackCount ?? 0} إلى DM.`,
          entityType: 'task',
          entityId: task.id,
        });
        continue;
      }

      const growthSettings = growthRepo.getSettings();
      let activeDestMatch: Record<string, unknown> | undefined;

      // Enforce Destination Capacity Guard (200 / 200,000 / Channel first 200) + Auto-Rotation
      if (cfg.kind === 'group_add' && cfg.targetGroup) {
        const cleanDest = cfg.targetGroup.trim().toLowerCase().replace(/^@+/, '');
        const allDests = opsRepo.listDestinations() as Array<Record<string, unknown>>;
        activeDestMatch = allDests.find(
          (d) =>
            String(d.handle ?? '').toLowerCase().replace(/^@+/, '') === cleanDest ||
            String(d.title ?? '').toLowerCase() === cfg.targetGroup?.trim().toLowerCase()
        );
        if (activeDestMatch) {
          const chatType = String(activeDestMatch.chat_type ?? 'supergroup');
          const effectiveLimit = chatType === 'channel' ? 200 : Number(activeDestMatch.capacity_limit ?? 200);
          const cap = evaluateDestinationCapacity({
            memberCount: Number(activeDestMatch.member_count ?? 0),
            capacityLimit: effectiveLimit,
            rotateAfterMembers: Number(activeDestMatch.rotate_after_members ?? 0),
          });
          const destAddsToday = growthRepo.countDestinationAddsToday(String(activeDestMatch.id || cfg.targetGroup));
          const destDailyCap = Number(activeDestMatch.daily_add_limit ?? 0) > 0
            ? Math.min(Number(activeDestMatch.daily_add_limit), Math.max(1, growthSettings.pacing.dailyDestinationCap || 150))
            : Math.max(1, growthSettings.pacing.dailyDestinationCap || 150);
          const destDailyLimitHit = destAddsToday >= destDailyCap;

          if (!cap.canAdd || destDailyLimitHit || (cap.shouldRotate && activeDestMatch.rotate_target_id)) {
            const dailyAddsMap = growthRepo.listDestinationAddsTodayMap();
            const rotCandidates = allDests.map((d) => ({
              id: String(d.id),
              handle: String(d.handle || ''),
              title: String(d.title || ''),
              can_add_members: d.can_add_members as number | boolean | undefined,
              member_count: Number(d.member_count ?? 0),
              capacity: Number(d.capacity_limit ?? 200000),
              auto_rotate_threshold_pct: Number(d.rotate_after_members ?? 0) > 0 && Number(d.capacity_limit ?? 0) > 0
                ? Math.min(100, Math.round((Number(d.rotate_after_members) / Number(d.capacity_limit)) * 100))
                : 95,
              rotate_target_id: d.rotate_target_id ? String(d.rotate_target_id) : null,
              daily_add_limit: Number(d.daily_add_limit ?? 0),
            }));
            const curCandidate = rotCandidates.find((c) => c.id === String(activeDestMatch!.id));
            const rotResult = selectSafeRotationDestination(curCandidate, rotCandidates, new Set(), dailyAddsMap);
            const nextDest = rotResult.next ? allDests.find((d) => String(d.id) === rotResult.next!.id) : undefined;
            if (nextDest && (nextDest.handle || nextDest.title)) {
              const oldTarget = cfg.targetGroup;
              cfg.targetGroup = String(nextDest.handle || nextDest.title);
              cfg.targetJoinedByAccountIds = [];
              growthRepo.appendAudit({
                destinationHandle: cfg.targetGroup,
                action: 'destination_rotated',
                outcome: 'rotated',
                detailsAr: `تم تدوير الوجهة تلقائياً من ${oldTarget} إلى ${cfg.targetGroup} (${destDailyLimitHit ? `بلوغ السقف اليومي للوجهة ${destAddsToday}/${destDailyCap}` : cap.reasonAr}).`,
              });
              activeDestMatch = nextDest;
            } else if (!cap.canAdd || destDailyLimitHit) {
              const pauseReason = rotResult.cycleDetected
                ? rotResult.reasonAr
                : destDailyLimitHit
                ? `بلغت الوجهة السقف اليومي للإضافات (${destAddsToday}/${destDailyCap}) ولا توجد وجهة بديلة متاحة.`
                : cap.reasonAr;
              upsertTask({
                ...task,
                status: 'paused',
                lastEvent: pauseReason,
                configJson: JSON.stringify(cfg),
              });
              void emitOperationalEvent({
                eventType: 'destination.capacity_reached',
                severity: 'warning',
                category: 'growth',
                title: `بلوغ حد الوجهة: ${cfg.targetGroup}`,
                message: pauseReason,
                entityType: 'task',
                entityId: task.id,
              });
              continue;
            }
          }
        }
      }

      // Enforce Scoped Unified Blacklist & Minor Guard (Decision #2 & #3)
      const targetLead = leadMap.get(cfg.leadIds[cfg.cursorIndex])!;
      const unifiedBlacklist = listBlacklist();
      const targetScope = cfg.kind === 'group_add' ? 'adder' : 'dm';
      if (isLeadBlacklisted(targetLead, unifiedBlacklist, targetScope)) {
        cfg.cursorIndex += 1;
        cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
        growthRepo.addOutcome({
          taskId: task.id,
          destinationId: activeDestMatch ? String(activeDestMatch.id) : undefined,
          destinationHandle: cfg.targetGroup || '',
          leadId: targetLead.id,
          targetName: targetLead.displayName,
          targetHandle: targetLead.username || targetLead.userId,
          sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'عام',
          status: 'skipped',
          errorCode: 'SuppressedDoNotAdd',
          reasonAr: `محجوب في القائمة السوداء الموحدة (نطاق ${targetScope})`,
        });
        growthRepo.appendAudit({
          targetId: targetLead.id,
          targetName: targetLead.displayName,
          targetHandle: targetLead.username || targetLead.userId,
          destinationHandle: cfg.targetGroup || '',
          action: cfg.kind === 'group_add' ? 'invite_skipped' : 'dm_skipped',
          outcome: 'skipped',
          detailsAr: `تخطٍ (${targetLead.displayName}): محجوب في القائمة السوداء (${targetScope})`,
        });
        upsertTask({
          ...task,
          progress: Math.min(task.total, cfg.cursorIndex),
          lastEvent: `تخطٍ (${targetLead.displayName}): محجوب في القائمة السوداء (${targetScope})`,
          configJson: JSON.stringify(cfg),
        });
        continue;
      }

      if (cfg.kind === 'group_add') {
        const suppressedValues = (opsRepo.listSuppressionEntries() as Array<{ match_value?: string; scope?: string }>)
          .filter((e) => {
            const s = String(e.scope ?? 'global');
            return s === 'global' || s === 'adder' || s === 'adder_only';
          })
          .map((e) => String(e.match_value ?? ''));
        const guard = evaluateMinorGuardAndConsent({
          displayName: targetLead.displayName,
          bio: targetLead.bio,
          username: targetLead.username,
          userId: targetLead.userId,
          minorKeywords: growthSettings.minorKeywords,
          suppressedValues,
          excludeMinorKeywords: growthSettings.defaultFilters.excludeMinorKeywords,
        });
        if (!guard.allowed) {
          cfg.cursorIndex += 1;
          cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
          growthRepo.addOutcome({
            taskId: task.id,
            destinationId: activeDestMatch ? String(activeDestMatch.id) : undefined,
            destinationHandle: cfg.targetGroup || '',
            leadId: targetLead.id,
            targetName: targetLead.displayName,
            targetHandle: targetLead.username || targetLead.userId,
            sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'عام',
            status: 'skipped',
            errorCode: guard.reasonCode,
            reasonAr: guard.reasonAr,
          });
          upsertTask({
            ...task,
            progress: Math.min(task.total, cfg.cursorIndex),
            lastEvent: `تخطٍ (${targetLead.displayName}): ${guard.reasonAr}`,
            configJson: JSON.stringify(cfg),
          });
          continue;
        }

        if (cfg.skipPreviouslyFailed ?? growthSettings.defaultFilters.skipPreviouslyFailed) {
          const prevFailed = growthRepo.getPreviouslyFailedOrRejectedHandles(undefined, cfg.targetGroup);
          const key = (targetLead.username || targetLead.userId || '').trim().toLowerCase().replace(/^@+/, '');
          if (key && prevFailed.has(key)) {
            cfg.cursorIndex += 1;
            cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
            processedSet.add(targetLead.id);
            growthRepo.upsertCheckpoint(task.id, {
              cursorIndex: cfg.cursorIndex,
              processedLeadIds: Array.from(processedSet),
              addedCount: cfg.addedCount ?? 0,
              skippedCount: cfg.skippedCount ?? 0,
              failedCount: cfg.failedCount ?? 0,
              privacyFallbackCount: cfg.privacyFallbackCount ?? 0,
              lastLeadId: targetLead.id,
              adaptiveDelayMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
              cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
              opsSinceLastSwitch: cfg.opsSinceLastSwitch ?? 0,
              lastWorkerId: cfg.lastWorkerId ?? null,
            });
            upsertTask({
              ...task,
              progress: Math.min(task.total, cfg.cursorIndex),
              lastEvent: `تخطٍ (${targetLead.displayName}): مرفوض أو فاشل سابقاً في هذه الوجهة`,
              configJson: JSON.stringify(cfg),
            });
            continue;
          }
        }
      }

      const healthPolicy = opsRepo.getHealthPolicy();
      const roleMatrix = accountsRepo.getRoleMatrix();
      const moduleForKind = cfg.kind === 'group_add' ? 'adder' : 'messaging';
      const nowDate = new Date(now);
      const connectedWorkers = listAccounts(false).filter((a) => {
        if (!a.hasConnectedSession) return false;
        if (cfg.selectedAccountIds && cfg.selectedAccountIds.length > 0 && !cfg.selectedAccountIds.includes(a.id)) {
          return false;
        }
        // A1: Unified Role Source of Truth (AccountRole + reserve isolation)
        if (!isRoleEligibleForModule(a.role, moduleForKind, roleMatrix)) return false;

        // A6: Lightweight in-memory account busy lock
        if (isAccountLocked(a.id)) {
          growthRepo.appendAudit({
            actorAccountId: a.id,
            actorPhone: a.phone,
            destinationHandle: cfg.targetGroup || '',
            action: 'busy_lock_skip',
            outcome: 'skipped',
            detailsAr: `تم تخطي الحساب مؤقتاً لوجود عملية ثقيلة جارية (account_busy_lock).`,
          });
          return false;
        }

        const meta = growthRepo.getAccountMeta(a.id);
        if (meta.is_retired || meta.paused_in_growth) return false;
        if (meta.peer_flood_until && new Date(meta.peer_flood_until).getTime() > now) return false;
        if (meta.flood_wait_until && new Date(meta.flood_wait_until).getTime() > now) return false;
        // Enforce active timed rest unconditionally (even when fleet < minFleetSize or dutyCycle disabled)
        if (meta.duty_rest_until && new Date(meta.duty_rest_until).getTime() > now) return false;
        // Enforce proxy requirement consistently on BOTH group_add and dm_outreach workers
        if (!a.proxyId && !a.residentialProxyMode) return false;

        // A1: Synced derived growth role check
        const effectiveGrowthRole = deriveGrowthRoleFromAccountRole(a.role);
        if (cfg.allowedRoles && cfg.allowedRoles.length > 0 && !cfg.allowedRoles.includes(effectiveGrowthRole)) return false;
        if (cfg.targetRegionCode && meta.region_code && meta.region_code !== cfg.targetRegionCode) return false;

        // A5: Unified Effective Window (global + night lock + optional per-account custom window)
        let customWindow: { startHour: string; endHour: string; activeDays?: string[]; timezone?: string } | null = null;
        if (meta.custom_window_json) {
          try {
            customWindow = JSON.parse(meta.custom_window_json);
          } catch {
            customWindow = null;
          }
        }
        const winCheck = effectiveWindow({ customWindow }, globalSchedule, nowDate);
        if (!winCheck.allowed) return false;

        if (cfg.kind === 'group_add') {
          if (meta.age_days < growthSettings.minAccountAgeDays) return false;
          if (meta.mutual_contacts_only) return false;
          if (meta.attempts_today >= growthSettings.pacing.attemptsCapPerAccount) return false;
          // A4: Unified Daily Cap = Math.min(manualCap, ageTierCap, rampUpCap)
          const capInfo = computeEffectiveDailyCap({
            manualCap: a.dailyAddsCap,
            ageDays: meta.age_days,
            dayIndex: meta.invite_day_index,
            schedule: growthSettings.pacing.dailyCapRampSchedule,
            hardMax: growthSettings.pacing.dailyCapHardMax,
            healthScore: a.healthScore ?? a.trustScore ?? 0,
            scaleByHealth: growthSettings.pacing.scaleQuotaByHealth,
            isPremium: Boolean(meta.is_premium),
          });
          if (a.dailyAddsUsed >= capInfo.effectiveCap) return false;
        } else {
          // Enforce DM daily cap & minimum account age for DM outreach
          if (!isWithinDailyDmCap(a).allowed) return false;
          const minDmAgeDays = Math.min(3, Math.max(0, growthSettings.minAccountAgeDays || 0));
          if (meta.age_days < minDmAgeDays) return false;
        }
        const floodWaitsInHour =
          a.floodWaitLastAt && now - Date.parse(a.floodWaitLastAt) <= 3_600_000 ? (a.floodWaitEvents24h ?? 0) : 0;
        const breaker = evaluateCircuitBreaker({
          state: a.state,
          healthScore: a.healthScore ?? a.trustScore ?? 0,
          consecutiveErrors: meta.consecutive_errors,
          floodWaitsInHour,
          policy: healthPolicy,
        });
        return breaker !== 'open';
      });
      // E1 (Decision #4): Conditional Duty Cycle — active ONLY when fleet >= dutyCycleMinFleetSize (default 4)
      const minFleetSize = Math.max(2, Math.min(50, Math.round(Number(rotationCfg.dutyCycleMinFleetSize ?? 4))));
      const restMinutes = Math.max(1, Math.min(240, Math.round(Number(rotationCfg.forcedSwitchRestMinutes ?? 10))));
      let dutyPool = connectedWorkers;
      if (rotationCfg.dutyCycleEnabled && connectedWorkers.length >= minFleetSize) {
        const duty = evaluateDutyCycle({
          activeAccountCount: connectedWorkers.length,
          restRatio: rotationCfg.dutyCycleRestRatio,
          minFleetSize,
        });
        if (duty.active) {
          const notResting = connectedWorkers.filter((a) => {
            const m = growthRepo.getAccountMeta(a.id);
            return !(m.duty_rest_until && new Date(m.duty_rest_until).getTime() > now);
          });
          if (notResting.length >= 1) {
            dutyPool = notResting;
          }
        }
      }

      // D2: Per-lead excluded account IDs (retry failed targets with different accounts)
      const leadExcludedAccounts = new Set<string>(cfg.perLeadExcludedAccountIds?.[targetLead.id] ?? []);
      let selectionPool = dutyPool.filter((a) => !leadExcludedAccounts.has(a.id));
      if (selectionPool.length === 0) selectionPool = dutyPool;

      // D3 (3.5) & D10: Forced switch after opsSinceLastSwitch threshold or manual force_switch
      const effectiveForceSwitchOps =
        (cfg.forceSwitchAfterOps ?? 0) > 0
          ? (cfg.forceSwitchAfterOps ?? 0)
          : Math.max(0, Math.floor(Number(rotationCfg.customForceSwitchOps ?? 0)));
      const forcedByThreshold = shouldForceAccountSwitch({
        opsSinceLastSwitch: cfg.opsSinceLastSwitch ?? 0,
        threshold: effectiveForceSwitchOps,
        eligibleAccountCount: selectionPool.length,
      });
      const onceExcluded = new Set<string>(cfg.excludedAccountIdsOnce ?? []);
      if ((forcedByThreshold && cfg.lastWorkerId) || onceExcluded.size > 0) {
        const altPool = selectionPool.filter(
          (a) => (!forcedByThreshold || a.id !== cfg.lastWorkerId) && !onceExcluded.has(a.id)
        );
        if (altPool.length > 0) {
          selectionPool = altPool;
          if (forcedByThreshold) {
            const switchMsg = `تبديل إجباري للحساب بعد ${cfg.opsSinceLastSwitch} عملية متتالية (العتبة: ${effectiveForceSwitchOps}).`;
            growthRepo.appendAudit({
              actorAccountId: cfg.lastWorkerId ?? undefined,
              destinationHandle: cfg.targetGroup || '',
              action: 'forced_switch',
              outcome: 'rotated',
              detailsAr: switchMsg,
            });
            maybeNotifyRotation('onForcedSwitch', rotationCfg.notificationSettings, {
              eventType: 'rotation.forced_switch',
              severity: 'info',
              title: 'تبديل حساب إجباري',
              message: switchMsg,
              entityId: task.id,
            });
            // E1: Place switched-out account on duty rest when fleet >= minFleetSize
            if (rotationCfg.dutyCycleEnabled && connectedWorkers.length >= minFleetSize && cfg.lastWorkerId) {
              growthRepo.upsertAccountMeta(cfg.lastWorkerId, {
                last_switch_at: new Date(now).toISOString(),
                duty_rest_until: new Date(now + restMinutes * 60 * 1000).toISOString(),
              });
              maybeNotifyRotation('onDutyCycleRest', rotationCfg.notificationSettings, {
                eventType: 'rotation.duty_rest',
                severity: 'info',
                title: 'دخول حساب في استراحة Duty Cycle',
                message: `أُدخل الحساب السابق في راحة مؤقتة (${restMinutes} دقيقة) ضمن دورة ${Math.round(rotationCfg.dutyCycleRestRatio * 100)}%.`,
                entityId: cfg.lastWorkerId,
              });
            }
          }
        }
        cfg.excludedAccountIdsOnce = [];
      }

      const { account: worker, nextIndex } = selectNextWorkerAccount(
        selectionPool,
        task.algorithm || 'weighted-health',
        cfg.workerIndex || 0,
        cfg.minTrustThreshold ?? growthSettings.minHealthScore ?? 65,
        cfg.kind === 'dm_outreach' ? 'dm' : 'adder'
      );

      if (!worker) {
        upsertTask({
          ...task,
          status: 'paused',
          lastEvent: 'توقف مؤقت: لا توجد حسابات متصلة مؤهلة (تحقق من السقف التصاعدي وقاطع الدائرة والـ PeerFlood والصحة والبروكسي)',
          configJson: JSON.stringify(cfg),
        });
        appendLogEntry('DailyCap', 'ALL', `إيقاف مؤقت للحملة "${task.title}" لعدم توفر عامل مؤهل`, 'warning');
        void emitOperationalEvent({
          eventType: 'campaign.workers_exhausted',
          severity: 'warning',
          category: 'campaigns',
          title: `توقف الحملة مؤقتاً: ${task.title}`,
          message: 'لا توجد حسابات متصلة مؤهلة (تحقق من قاطع الدائرة أو السقف التصاعدي أو البروكسيات).',
          entityType: 'task',
          entityId: task.id,
        });
        continue;
      }

      const delayRange = getModeDelayRange(getExecutionMode());
      const pMin = cfg.kind === 'group_add' ? growthSettings.pacing.pauseBetweenBatchesMinSec : delayRange.minSec;
      const pMax = cfg.kind === 'group_add' ? growthSettings.pacing.pauseBetweenBatchesMaxSec : delayRange.maxSec;
      // E3: Human-like timing profile sampler — only override profile bounds when profile is 'custom'
      const activeTimingProfile: TimingProfileId = cfg.timingProfile ?? rotationCfg.timingProfile ?? 'normal';
      const baseCooldownMs = sampleTimingDelayMs({
        profile: activeTimingProfile,
        minSec: activeTimingProfile === 'custom' ? (rotationCfg.customMinDelaySec ?? pMin) : undefined,
        maxSec: activeTimingProfile === 'custom' ? (rotationCfg.customMaxDelaySec ?? pMax) : undefined,
        microPauseChancePct: rotationCfg.microPauseChancePct,
        microPauseBonusSec: rotationCfg.microPauseBonusSec,
      });
      // D4: Adaptive delay multiplier + D10 user speed multiplier (higher speed = shorter delay, safely clamped)
      const cfgMaxMult = Math.max(1.0, Math.min(10.0, Number(cfg.adaptiveMaxMultiplier ?? 3.0)));
      const adaptiveMult = Math.max(1.0, Math.min(cfgMaxMult, Number(cfg.adaptiveDelayMultiplier ?? 1.0)));
      const userSpeedMult = Math.max(0.5, Math.min(3.0, Number(cfg.speedMultiplier ?? 1.0)));
      const cooldownMs = computeSpeedAdjustedDelayMs(baseCooldownMs * adaptiveMult, userSpeedMult, 8000);

      // A6: Acquire in-memory account busy lock for the duration of this operation
      const lockOwner = `campaign:${task.id}`;
      if (!tryAcquireAccountLock(worker.id, { owner: lockOwner, module: cfg.kind === 'group_add' ? 'adder' : 'dm' })) {
        growthRepo.appendAudit({
          actorAccountId: worker.id,
          actorPhone: worker.phone,
          destinationHandle: cfg.targetGroup || '',
          action: 'busy_lock_skip',
          outcome: 'skipped',
          detailsAr: `تخطٍ بسبب انشغال الحساب (${worker.phone}) بعملية أخرى.`,
        });
        cfg.workerIndex = nextIndex;
        upsertTask({ ...task, configJson: JSON.stringify(cfg) });
        continue;
      }

      try {
        if (cfg.kind === 'group_add') {
          if (!cfg.targetGroup) {
            upsertTask({
              ...task,
              status: 'paused',
              lastEvent: 'معرف المجموعة الهدف غير محدد',
            });
            continue;
          }

          if (cfg.autoJoinTarget) {
            const joinedSet = new Set(cfg.targetJoinedByAccountIds ?? []);
            if (!joinedSet.has(worker.id)) {
              let joinOk = false;
              try {
                await joinOrLeaveTelegramChat({
                  accountId: worker.id,
                  targetGroup: cfg.targetGroup,
                  action: 'join',
                });
                joinOk = true;
              } catch (joinErr) {
                const parsedJoin = parseTelegramInviteError(joinErr);
                if (parsedJoin.code === 'UserAlreadyParticipantError') {
                  joinOk = true;
                } else if (parsedJoin.code === 'FloodWaitError' || parsedJoin.code === 'PeerFloodError') {
                  throw joinErr;
                } else {
                  growthRepo.appendAudit({
                    actorAccountId: worker.id,
                    actorPhone: worker.phone,
                    destinationHandle: cfg.targetGroup,
                    action: 'auto_join_warning',
                    outcome: 'failed',
                    errorCode: parsedJoin.code,
                    detailsAr: `تعذر الانضمام التلقائي قبل الإضافة: ${parsedJoin.messageAr}`,
                  });
                }
              }
              if (joinOk) {
                joinedSet.add(worker.id);
                cfg.targetJoinedByAccountIds = Array.from(joinedSet);
              }
            }
          }

          const isBasicGroup = String(activeDestMatch?.chat_type ?? '') === 'basic_group';
          const countBefore = activeDestMatch ? Number(activeDestMatch.member_count ?? 0) : undefined;
          const shouldCheckRealCount = !isBasicGroup && ((cfg.addedCount ?? 0) + 1) % 5 === 0;
          // E5 (Conflict #13): 30s latency switch timeout — marks deferred and switches worker without skipping target
          const opTimeoutSec = Math.max(5, Math.min(180, Math.round(Number(cfg.operationTimeoutSec ?? 30))));
          let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
          let timedOut = false;
          let result: Awaited<ReturnType<typeof inviteSingleLeadToGroup>>;
          try {
            result = await Promise.race([
              inviteSingleLeadToGroup({
                accountId: worker.id,
                targetGroup: cfg.targetGroup,
                lead: targetLead,
                dmFallbackOnPrivacy: cfg.dmFallbackOnPrivacy !== false,
                isBasicGroup,
                phoneMode: Boolean(cfg.phoneMode),
                checkMemberCountAfter: shouldCheckRealCount,
              }),
              new Promise<never>((_, reject) => {
                timeoutHandle = setTimeout(() => {
                  timedOut = true;
                  reject(new Error(`LATENCY_TIMEOUT_${opTimeoutSec}S`));
                }, opTimeoutSec * 1000);
              }),
            ]);
          } catch (raceErr) {
            if (timedOut) {
              cfg.workerIndex = nextIndex;
              cfg.deferredLeadIds = Array.from(new Set([...(cfg.deferredLeadIds ?? []), targetLead.id]));
              cfg.nextRunAt = Date.now() + 2000;
              growthRepo.addOutcome({
                taskId: task.id,
                destinationId: activeDestMatch ? String(activeDestMatch.id) : undefined,
                destinationHandle: cfg.targetGroup,
                accountId: worker.id,
                accountPhone: worker.phone,
                leadId: targetLead.id,
                targetName: targetLead.displayName,
                targetHandle: targetLead.username || targetLead.userId,
                sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'عام',
                status: 'deferred',
                errorCode: 'SoftFailError',
                reasonAr: `تأخر استجابة الشبكة (أكثر من ${opTimeoutSec} ثانية) — أُجّل الهدف وتم تبديل الحساب دون تخطٍ دائم.`,
              });
              growthRepo.appendAudit({
                actorAccountId: worker.id,
                actorPhone: worker.phone,
                targetId: targetLead.id,
                targetName: targetLead.displayName,
                destinationHandle: cfg.targetGroup,
                action: 'latency_timeout',
                outcome: 'deferred',
                detailsAr: `تجاوز ${opTimeoutSec} ثانية — تم التأجيل وتبديل الحساب العامل.`,
              });
              upsertTask({
                ...task,
                activeAccountPhone: worker.phone,
                lastEvent: `تبديل تلقائي بسبب تأخر الاستجابة (>${opTimeoutSec}ث): أُجّل ${targetLead.displayName} دون تخطٍ دائم.`,
                configJson: JSON.stringify(cfg),
              });
              continue;
            }
            throw raceErr;
          } finally {
            if (timeoutHandle) clearTimeout(timeoutHandle);
          }
          growthRepo.recordAccountAttempt(worker.id, { resetErrors: result.status === 'added' });
          cfg.consecutiveErrors = 0;
          cfg.cursorIndex += 1;
          cfg.workerIndex = nextIndex;
          cfg.waveProgressCount = (cfg.waveProgressCount ?? 0) + 1;

          // D3: Track opsSinceLastSwitch
          if (cfg.lastWorkerId === worker.id) {
            cfg.opsSinceLastSwitch = (cfg.opsSinceLastSwitch ?? 0) + 1;
          } else {
            cfg.lastWorkerId = worker.id;
            cfg.opsSinceLastSwitch = 1;
          }

          // D4: Clean operation progresses adaptive delay decay toward 1.0x
          const cleanDelay = computeAdaptiveDelayState({
            currentMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
            cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
            event: 'clean',
            maxMultiplier: cfg.adaptiveMaxMultiplier ?? 3.0,
            decayEveryCleanOps: cfg.adaptiveDecayCleanOps ?? 50,
            stepMultiplierPct: cfg.adaptiveStepPct ?? 30,
          });
          cfg.adaptiveDelayMultiplier = cleanDelay.multiplier;
          cfg.cleanOpsSinceFlood = cleanDelay.cleanOpsSinceFlood;

          // Wave Mode Rest
          const waveSize = cfg.waveSize ?? growthSettings.pacing.waveSize;
          const waveEnabled = cfg.waveModeEnabled ?? growthSettings.pacing.waveModeEnabled;
          const waveRestMs =
            waveEnabled && waveSize > 0 && cfg.waveProgressCount >= waveSize
              ? Math.max(1, cfg.waveRestMinutes ?? growthSettings.pacing.waveRestMinutes) * 60 * 1000
              : 0;
          if (waveRestMs > 0) cfg.waveProgressCount = 0;
          cfg.nextRunAt = Date.now() + (waveRestMs > 0 ? waveRestMs : cooldownMs);

          let outcomeStatus: 'added' | 'invited' | 'skipped' | 'deferred' = 'added';
          if (result.status === 'added') {
            cfg.addedCount = (cfg.addedCount ?? 0) + 1;
            opsRepo.bumpDestinationMemberCount(cfg.targetGroup, 1);
            outcomeStatus = 'added';
          } else if (result.status === 'privacy_restricted') {
            // A3: Protect DM Fallback verbatim + add to unified blacklist as scope='adder_only'
            cfg.privacyFallbackCount = (cfg.privacyFallbackCount ?? 0) + 1;
            const privacyVal = (targetLead.username || targetLead.userId || '').trim();
            if (privacyVal) {
              const privacyType = targetLead.username ? 'username' : 'userId';
              upsertBlacklistEntryIdempotent({
                type: privacyType,
                value: privacyVal,
                reason: 'privacy_restricted',
                scope: 'adder_only',
                addedBy: 'auto',
              });
              opsRepo.addSuppressionEntry({
                matchType: privacyType,
                matchValue: privacyVal,
                reason: 'privacy_restricted',
                consentSource: 'auto_privacy_handler',
                scope: 'adder_only',
                addedBy: 'auto',
                notes: 'مقيّد بالخصوصية — ممنوع من الإضافة فقط ومتاح لمسار DM Fallback.',
              });
            }
            outcomeStatus = 'skipped';
          } else if (result.status === 'soft_fail') {
            cfg.deferredLeadIds = [...(cfg.deferredLeadIds ?? []), targetLead.id];
            outcomeStatus = 'deferred';
          } else {
            cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
            outcomeStatus = 'skipped';
          }

          const realMemberAfter = typeof result.memberCountAfter === 'number' && result.memberCountAfter > 0
            ? result.memberCountAfter
            : undefined;
          if (realMemberAfter !== undefined && activeDestMatch) {
            growthRepo.updateDestinationExtras(String(activeDestMatch.id), { memberCount: realMemberAfter });
            if (typeof countBefore === 'number' && countBefore > 0 && (cfg.addedCount ?? 0) >= 5) {
              const ghost = detectSilentGhostAdd({
                reportedAddedCount: cfg.addedCount ?? 5,
                memberCountBefore: countBefore,
                memberCountAfter: realMemberAfter,
              });
              if (ghost.isGhostSuspected) {
                growthRepo.upsertAccountMeta(worker.id, { paused_in_growth: 1 });
                growthRepo.appendAudit({
                  actorAccountId: worker.id,
                  actorPhone: worker.phone,
                  destinationHandle: cfg.targetGroup,
                  action: 'ghost_add_suspected',
                  outcome: 'paused',
                  detailsAr: `اشتباه إضافة وهمية (${ghost.lossRatioPct}% فقدان): تم إيقاف الحساب مؤقتاً.`,
                });
              }
            }
          }

          growthRepo.addOutcome({
            taskId: task.id,
            destinationId: activeDestMatch ? String(activeDestMatch.id) : undefined,
            destinationHandle: cfg.targetGroup,
            accountId: worker.id,
            accountPhone: worker.phone,
            leadId: targetLead.id,
            targetName: targetLead.displayName,
            targetHandle: targetLead.username || targetLead.userId,
            sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'عام',
            consentSource: targetLead.inDmFallbackQueue ? 'dm_fallback' : 'direct_invite',
            status: outcomeStatus,
            errorCode: result.errorCode as import('../src/engine/growthLogic').GrowthErrorCode | undefined,
            reasonAr: result.message,
            memberCountBefore: countBefore,
            memberCountAfter: realMemberAfter,
          });
          growthRepo.appendAudit({
            actorAccountId: worker.id,
            actorPhone: worker.phone,
            targetId: targetLead.id,
            targetName: targetLead.displayName,
            targetHandle: targetLead.username || targetLead.userId,
            destinationHandle: cfg.targetGroup,
            action: 'invite_member',
            outcome: outcomeStatus,
            errorCode: result.errorCode,
            detailsAr: result.message,
          });

          // D1: Persist checkpoint above configJson after each processed target
          processedSet.add(targetLead.id);
          growthRepo.upsertCheckpoint(task.id, {
            cursorIndex: cfg.cursorIndex,
            processedLeadIds: Array.from(processedSet),
            addedCount: cfg.addedCount ?? 0,
            skippedCount: cfg.skippedCount ?? 0,
            failedCount: cfg.failedCount ?? 0,
            privacyFallbackCount: cfg.privacyFallbackCount ?? 0,
            lastLeadId: targetLead.id,
            adaptiveDelayMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
            cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
            opsSinceLastSwitch: cfg.opsSinceLastSwitch ?? 0,
            lastWorkerId: cfg.lastWorkerId ?? worker.id,
          });

          const doneCount = Math.min(task.total, cfg.cursorIndex);
          const isFinished = cfg.cursorIndex >= cfg.leadIds.length;
          upsertTask({
            ...task,
            status: isFinished ? 'completed' : 'running',
            progress: doneCount,
            activeAccountPhone: worker.phone,
            lastEvent: `${targetLead.displayName}: ${result.message} (${worker.phone})${waveRestMs > 0 ? ' · استراحة موجة' : ''}`,
            configJson: JSON.stringify(cfg),
          });
        } else {
          const peer = targetLead.username || targetLead.userId;
          const text = resolveSpintax(
            cfg.spintaxTemplate || '{مرحباً|أهلاً بك} {الاسم}',
            { الاسم: targetLead.displayName },
            cfg.cursorIndex
          );
          await sendRealDirectMessage({
            accountId: worker.id,
            peer,
            text,
            leadDisplayName: targetLead.displayName,
            forwardFromChannel: cfg.forwardFromChannel,
            forwardMsgId: cfg.forwardMsgId,
            forwardWithText: Boolean(cfg.forwardWithText),
            skipBlacklistCheck: false,
            skipLock: true,
          });
          if (targetLead.inDmFallbackQueue) {
            upsertLeads([{ ...targetLead, inDmFallbackQueue: false }]);
          }
          growthRepo.recordAccountAttempt(worker.id, { resetErrors: true });
          cfg.consecutiveErrors = 0;
          cfg.cursorIndex += 1;
          cfg.workerIndex = nextIndex;
          cfg.waveProgressCount = (cfg.waveProgressCount ?? 0) + 1;
          if (cfg.lastWorkerId === worker.id) {
            cfg.opsSinceLastSwitch = (cfg.opsSinceLastSwitch ?? 0) + 1;
          } else {
            cfg.lastWorkerId = worker.id;
            cfg.opsSinceLastSwitch = 1;
          }
          const dmWaveSize = cfg.waveSize ?? growthSettings.pacing.waveSize;
          const dmWaveEnabled = cfg.waveModeEnabled ?? growthSettings.pacing.waveModeEnabled;
          const dmWaveRestMs =
            dmWaveEnabled && dmWaveSize > 0 && cfg.waveProgressCount >= dmWaveSize
              ? Math.max(1, cfg.waveRestMinutes ?? growthSettings.pacing.waveRestMinutes) * 60 * 1000
              : 0;
          if (dmWaveRestMs > 0) cfg.waveProgressCount = 0;
          cfg.nextRunAt = Date.now() + (dmWaveRestMs > 0 ? dmWaveRestMs : cooldownMs);
          cfg.addedCount = (cfg.addedCount ?? 0) + 1;

          growthRepo.addOutcome({
            taskId: task.id,
            destinationHandle: cfg.targetGroup || '',
            accountId: worker.id,
            accountPhone: worker.phone,
            leadId: targetLead.id,
            targetName: targetLead.displayName,
            targetHandle: targetLead.username || targetLead.userId,
            sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'dm_with_link',
            consentSource: 'dm_invite_link',
            status: 'invited',
            reasonAr: 'أُرسلت رسالة DM تحتوي على رابط الدعوة',
          });
          growthRepo.appendAudit({
            actorAccountId: worker.id,
            actorPhone: worker.phone,
            targetId: targetLead.id,
            targetName: targetLead.displayName,
            targetHandle: targetLead.username || targetLead.userId,
            destinationHandle: cfg.targetGroup || '',
            action: 'dm_invite_link',
            outcome: 'invited',
            detailsAr: `أُرسلت رسالة DM إلى ${targetLead.displayName}`,
          });
          processedSet.add(targetLead.id);
          growthRepo.upsertCheckpoint(task.id, {
            cursorIndex: cfg.cursorIndex,
            processedLeadIds: Array.from(processedSet),
            addedCount: cfg.addedCount ?? 0,
            skippedCount: cfg.skippedCount ?? 0,
            failedCount: cfg.failedCount ?? 0,
            privacyFallbackCount: cfg.privacyFallbackCount ?? 0,
            lastLeadId: targetLead.id,
            adaptiveDelayMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
            cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
            opsSinceLastSwitch: cfg.opsSinceLastSwitch ?? 0,
            lastWorkerId: cfg.lastWorkerId ?? worker.id,
          });

          const doneCount = Math.min(task.total, cfg.cursorIndex);
          const isFinished = cfg.cursorIndex >= cfg.leadIds.length;
          upsertTask({
            ...task,
            status: isFinished ? 'completed' : 'running',
            progress: doneCount,
            activeAccountPhone: worker.phone,
            lastEvent: `أُرسلت رسالة DM إلى ${targetLead.displayName} عبر ${worker.phone}${dmWaveRestMs > 0 ? ' · استراحة موجة' : ''}`,
            configJson: JSON.stringify(cfg),
          });
        }
      } catch (err) {
        const parsed = parseTelegramInviteError(err);
        const policyAction = growthSettings.errorPolicies[parsed.code] ?? 'retry';
        cfg.workerIndex = nextIndex;
        // Only count non-permanent errors toward consecutiveErrors stop limit
        if (!parsed.permanentSkip) {
          cfg.consecutiveErrors = (cfg.consecutiveErrors ?? 0) + 1;
        }

        if (parsed.code === 'FloodWaitError') {
          const floodDelay = computeAdaptiveDelayState({
            currentMultiplier: cfg.adaptiveDelayMultiplier ?? 1.0,
            cleanOpsSinceFlood: cfg.cleanOpsSinceFlood ?? 0,
            event: 'flood',
            maxMultiplier: cfg.adaptiveMaxMultiplier ?? 3.0,
            decayEveryCleanOps: cfg.adaptiveDecayCleanOps ?? 50,
            stepMultiplierPct: cfg.adaptiveStepPct ?? 30,
          });
          cfg.adaptiveDelayMultiplier = floodDelay.multiplier;
          cfg.cleanOpsSinceFlood = 0;
          const pauseThresholdSec = Math.max(0, Number(growthSettings.pacing.floodWaitPauseThresholdSec ?? 0));
          const exceedsThreshold = parsed.waitSeconds >= pauseThresholdSec;
          growthRepo.recordAccountAttempt(worker.id, {
            restricted: exceedsThreshold,
            error: true,
            floodWaitSec: parsed.waitSeconds,
            quarantineThreshold: growthSettings.pacing.quarantineAfterRestrictions,
            autoRetireThreshold: growthSettings.autoRetireAfterRestrictions,
          });
          if (exceedsThreshold) {
            upsertAccount({ ...worker, state: 'FloodWait', floodWaitEvents24h: (worker.floodWaitEvents24h ?? 0) + 1 });
          } else {
            growthRepo.upsertAccountMeta(worker.id, {
              duty_rest_until: new Date(Date.now() + Math.max(parsed.waitSeconds, 30) * 1000).toISOString(),
            });
          }
        } else if (parsed.code === 'PeerFloodError') {
          growthRepo.recordAccountAttempt(worker.id, {
            restricted: true,
            error: true,
            peerFloodHours: growthSettings.pacing.peerFloodCooldownHours,
            quarantineThreshold: growthSettings.pacing.quarantineAfterRestrictions,
            autoRetireThreshold: growthSettings.autoRetireAfterRestrictions,
          });
          upsertAccount({ ...worker, state: 'PeerFlood' });
        } else if (parsed.code === 'UserNotMutualContactError') {
          growthRepo.upsertAccountMeta(worker.id, { mutual_contacts_only: 1 });
          growthRepo.recordAccountAttempt(worker.id, { error: true });
        } else {
          growthRepo.recordAccountAttempt(worker.id, { error: true });
        }

        // Honor pause_account and quarantine policies for ANY error code
        if (policyAction === 'pause_account') {
          growthRepo.upsertAccountMeta(worker.id, { paused_in_growth: 1 });
        } else if (policyAction === 'quarantine') {
          growthRepo.upsertAccountMeta(worker.id, {
            paused_in_growth: 1,
            excluded_reason: `عزل تلقائي بسبب ${parsed.code}`,
          });
          upsertAccount({ ...worker, state: 'Quarantined' });
        }

        if (parsed.permanentSkip || policyAction === 'skip') {
          cfg.cursorIndex += 1;
          cfg.skippedCount = (cfg.skippedCount ?? 0) + 1;
        } else if (policyAction === 'dm_fallback' && cfg.kind === 'group_add') {
          upsertLeads([{ ...targetLead, inDmFallbackQueue: true }]);
          // A3: Register in unified blacklist with scope='adder_only' so DM Fallback stays completely unblocked
          const privacyVal = (targetLead.username || targetLead.userId || '').trim();
          if (privacyVal) {
            const privacyType = targetLead.username ? 'username' : 'userId';
            upsertBlacklistEntryIdempotent({
              type: privacyType,
              value: privacyVal,
              reason: 'privacy_restricted',
              scope: 'adder_only',
              addedBy: 'auto',
            });
            opsRepo.addSuppressionEntry({
              matchType: privacyType,
              matchValue: privacyVal,
              reason: 'privacy_restricted',
              consentSource: 'auto_privacy_handler',
              scope: 'adder_only',
              addedBy: 'auto',
              notes: 'مقيّد بالخصوصية — ممنوع من الإضافة فقط ومتاح لمسار DM Fallback.',
            });
          }
          cfg.cursorIndex += 1;
          cfg.privacyFallbackCount = (cfg.privacyFallbackCount ?? 0) + 1;
        } else {
          cfg.failedCount = (cfg.failedCount ?? 0) + 1;
          if (cfg.kind === 'dm_outreach' && policyAction === 'dm_fallback') {
            cfg.cursorIndex += 1;
          }
        }

        growthRepo.addOutcome({
          taskId: task.id,
          destinationId: activeDestMatch ? String(activeDestMatch.id) : undefined,
          destinationHandle: cfg.targetGroup || '',
          accountId: worker.id,
          accountPhone: worker.phone,
          leadId: targetLead.id,
          targetName: targetLead.displayName,
          targetHandle: targetLead.username || targetLead.userId,
          sourceList: cfg.sourceLabel || targetLead.sourceGroup || 'عام',
          status: parsed.permanentSkip || policyAction === 'skip' ? 'skipped' : 'failed',
          errorCode: parsed.code,
          reasonAr: parsed.messageAr,
        });
        growthRepo.appendAudit({
          actorAccountId: worker.id,
          actorPhone: worker.phone,
          targetId: targetLead.id,
          targetName: targetLead.displayName,
          targetHandle: targetLead.username || targetLead.userId,
          destinationHandle: cfg.targetGroup || '',
          action: cfg.kind === 'group_add' ? 'invite_error' : 'dm_error',
          outcome: policyAction,
          errorCode: parsed.code,
          detailsAr: parsed.messageAr,
        });

        const shouldStopTask =
          policyAction === 'stop_task' ||
          (cfg.consecutiveErrors ?? 0) >= Math.max(1, growthSettings.pacing.consecutiveErrorsStopLimit);

        cfg.nextRunAt = Date.now() + (parsed.waitSeconds > 0 && connectedWorkers.length <= 1 ? parsed.waitSeconds * 1000 : cooldownMs);
        upsertTask({
          ...task,
          status: shouldStopTask ? 'paused' : task.status,
          activeAccountPhone: worker.phone,
          progress: Math.min(task.total, cfg.cursorIndex),
          lastEvent: shouldStopTask
            ? `إيقاف تلقائي للحملة (${worker.phone}): ${parsed.messageAr}`
            : `تنبيه (${worker.phone}): ${parsed.messageAr}`,
          configJson: JSON.stringify(cfg),
        });
      } finally {
        releaseAccountLock(worker.id, lockOwner);
      }
    }

    // Multi-step Automatic Follow-Up Sequence Execution (Module 8.2)
    if (!killSwitch && inWorkHours) {
      const rule = getFollowUpRule();
      if (rule.enabled) {
        const threads = listThreads();
        const unifiedBl = listBlacklist();
        const allAccs = listAccounts(false);
        const healthPolicy = opsRepo.getHealthPolicy();
        for (const t of threads) {
          if (!t.accountId || !t.peerId) continue;
          const retryAfter = followUpRetryAfterMs.get(t.id) ?? 0;
          if (now < retryAfter) continue;

          const crmMetaRow = opsRepo.getCrmThreadMetaById(t.id) as {
            deal_stage?: string;
            inbox_state?: string;
            snooze_until?: string | null;
          } | undefined;
          const pseudoLead = {
            userId: t.peerId,
            username: t.leadUsername || '',
            displayName: t.leadName || '',
            bio: '',
          };
          const blacklisted = isLeadBlacklisted(pseudoLead, unifiedBl, 'dm');
          const optOutHit = t.messages.some((m) => m.sender === 'lead' && Boolean(detectOptOutKeyword(m.text)));

          const check = shouldSendMultiStepFollowUp(t, rule, now, {
            crmMeta: crmMetaRow
              ? {
                  dealStage: crmMetaRow.deal_stage,
                  inboxState: crmMetaRow.inbox_state,
                  snoozeUntil: crmMetaRow.snooze_until,
                }
              : undefined,
            isBlacklisted: blacklisted,
            optOutDetected: optOutHit,
          });
          if (!check.due) continue;

          const isBot = t.accountId.startsWith('bot-');
          if (!isBot) {
            const acc = allAccs.find((a) => a.id === t.accountId);
            if (!acc || !acc.hasConnectedSession || (!acc.proxyId && !acc.residentialProxyMode)) continue;
            if (!isWithinDailyDmCap(acc).allowed) continue;
            const meta = growthRepo.getAccountMeta(acc.id);
            if (meta.peer_flood_until && new Date(meta.peer_flood_until).getTime() > now) continue;
            if (meta.flood_wait_until && new Date(meta.flood_wait_until).getTime() > now) continue;
            const floodWaitsInHour =
              acc.floodWaitLastAt && now - Date.parse(acc.floodWaitLastAt) <= 3_600_000 ? (acc.floodWaitEvents24h ?? 0) : 0;
            const breaker = evaluateCircuitBreaker({
              state: acc.state,
              healthScore: acc.healthScore ?? acc.trustScore ?? 0,
              consecutiveErrors: meta.consecutive_errors,
              floodWaitsInHour,
              policy: healthPolicy,
            });
            if (breaker === 'open') continue;
            if (isAccountLocked(acc.id)) continue;
          }

          const followUpLockOwner = `followup:${t.id}`;
          if (!isBot && !tryAcquireAccountLock(t.accountId, { owner: followUpLockOwner, module: 'dm' })) {
            continue;
          }

          const text = resolveSpintax(check.message, { الاسم: t.leadName }, now % 13);
          try {
            if (isBot) {
              await sendBotReplyMessage(
                t.accountId,
                t.peerId,
                text,
                t.id,
                check.isFinalStep,
                check.nextStepIndex
              );
            } else {
              await sendRealDirectMessage({
                accountId: t.accountId,
                peer: t.peerId,
                text,
                threadId: t.id,
                markFollowUpSent: check.isFinalStep,
                followUpStep: check.nextStepIndex,
                skipLock: true,
              });
            }
            followUpRetryAfterMs.delete(t.id);
            appendLogEntry(
              'System',
              t.accountPhone,
              `إرسال المتابعة التلقائية (الخطوة ${check.nextStepIndex}) إلى ${t.leadName}`,
              'success'
            );
          } catch (err) {
            // Do NOT mark failed follow-up step as sent! Apply retry backoff and record account error.
            followUpRetryAfterMs.set(t.id, now + 30 * 60_000);
            if (!isBot) {
              growthRepo.recordAccountAttempt(t.accountId, { error: true });
            }
            appendLogEntry(
              'System',
              t.accountPhone,
              `تعذر إرسال المتابعة إلى ${t.leadName} (سيُعاد المحاولة بعد 30 دقيقة): ${err instanceof Error ? err.message : 'خطأ'}`,
              'warning'
            );
          } finally {
            if (!isBot) releaseAccountLock(t.accountId, followUpLockOwner);
          }
          break; // 1 follow-up per tick to keep rate-limits safe
        }
      }
    }

    // Scheduled Bot Rich Posts Execution (Module 8.1)
    if (!killSwitch) {
      const duePosts = listScheduledPosts()
        .filter((p) => {
          if (p.status !== 'pending') return false;
          const ts = Date.parse(p.scheduleAtIso);
          return Number.isFinite(ts) && ts <= now;
        })
        .slice(0, 2);

      for (const post of duePosts) {
        try {
          await sendBotRichPost({
            botId: post.botId,
            chatId: post.chatId,
            text: post.text,
            mediaUrl: post.mediaUrl,
            buttonText: post.buttonText,
            buttonUrl: post.buttonUrl,
          });
          updateScheduledPostStatus(post.id, 'sent');
        } catch (err) {
          updateScheduledPostStatus(post.id, 'failed', err instanceof Error ? err.message : 'فشل النشر المجدول');
        }
      }
    }

    // Background Auto-Warmer Scheduler (Module 3.1 / 3.2)
    if (!killSwitch && inWorkHours) {
      const warmerCfg = getAutoWarmerConfig();
      const lastRunMs = warmerCfg.lastRunIso ? Date.parse(warmerCfg.lastRunIso) : 0;
      const intervalMs = Math.max(5, warmerCfg.intervalMinutes) * 60 * 1000;
      const healthPolicy = opsRepo.getHealthPolicy();

      if (warmerCfg.enabled && (!lastRunMs || now - lastRunMs >= intervalMs)) {
        const warmCandidates = listAccounts(false)
          .filter((a) => {
            if (isAccountLocked(a.id)) return false;
            if (!a.proxyId && !a.residentialProxyMode) return false;
            if (!evaluateAccountWarmingEligibility(a, { requireConnected: true }).eligible) return false;
            const meta = growthRepo.getAccountMeta(a.id);
            const floodWaitsInHour =
              a.floodWaitLastAt && now - Date.parse(a.floodWaitLastAt) <= 3_600_000 ? (a.floodWaitEvents24h ?? 0) : 0;
            const breaker = evaluateCircuitBreaker({
              state: a.state,
              healthScore: a.healthScore ?? a.trustScore ?? 0,
              consecutiveErrors: meta.consecutive_errors,
              floodWaitsInHour,
              policy: healthPolicy,
            });
            return breaker !== 'open';
          })
          .sort((a, b) => a.warmingHours - b.warmingHours);

        if (warmCandidates.length > 0 && warmerCfg.channels.length > 0) {
          const acc = warmCandidates[0];
          let didAttempt = false;
          try {
            didAttempt = true;
            await runRealWarmChannelAction({
              accountId: acc.id,
              channels: warmerCfg.channels,
              reactEmoji: warmerCfg.reactEmoji || undefined,
            });
          } catch (err) {
            appendLogEntry(
              'System',
              acc.phone,
              `تعذر جولة التسخين المجدولة: ${err instanceof Error ? err.message : 'خطأ'}`,
              'warning'
            );
          }

          if (warmerCfg.enableP2pAiChat && warmCandidates.length >= 2) {
            const partner = warmCandidates[1];
            try {
              const pair = hooks.generateWarmerDialogue
                ? await hooks.generateWarmerDialogue()
                : pickDiverseMeshDialogue(now + Math.floor(Math.random() * 999));
              await runRealMeshChat({
                fromAccountId: acc.id,
                toAccountId: partner.id,
                message: pair.line1,
                twoWayReplyText: pair.line2,
              });
            } catch {
              // ignore non-fatal mesh chat glitch
            }
          }

          if (didAttempt) {
            setSetting('autoWarmerConfig', {
              ...warmerCfg,
              lastRunIso: new Date(now).toISOString(),
            });
          }
        }
      }

      // Gradual Warming Plans daily progression (DB-21) — iterate ALL due non-paused plans to prevent Head-of-Line Blocking
      const duePlans = listWarmingPlans().filter(
        (p) => !p.isCompleted && !p.isPaused && isWarmingPlanDueForDay(p.lastExecutedAt, now, p.cooldownHours ?? 23)
      );
      const accountListForPlans = listAccounts(false);
      for (const duePlan of duePlans) {
        const planAccount = accountListForPlans.find((a) => a.id === duePlan.accountId);
        if (!planAccount || isAccountLocked(planAccount.id)) continue;
        if (!evaluateAccountWarmingEligibility(planAccount, { requireConnected: true }).eligible) continue;
        try {
          await executeWarmingPlanStep(duePlan.accountId, false);
          break; // Execute 1 plan step per tick for safe pacing
        } catch (err) {
          appendLogEntry(
            'System',
            planAccount.phone,
            `تعذر تنفيذ خطوة خطة التسخين (${duePlan.planType}): ${err instanceof Error ? err.message : 'خطأ'}`,
            'warning'
          );
        }
      }

      // Auto-graduate completed warming plans to Active when enabled and health/proxy gates pass
      const runtimeNotif = opsRepo.getNotificationSettings();
      if (runtimeNotif.autoGraduateWarming) {
        const completedPlans = listWarmingPlans().filter((p) => p.isCompleted && !p.isPaused);
        for (const cp of completedPlans) {
          const acc = listAccounts(false).find((a) => a.id === cp.accountId);
          const score = acc?.healthScore ?? acc?.trustScore ?? 0;
          const hasSafeRoute = Boolean(acc?.proxyId || acc?.residentialProxyMode);
          if (acc && acc.state === 'Warming' && score >= UNIFIED_READINESS_THRESHOLD && hasSafeRoute) {
            upsertAccount({
              ...acc,
              state: 'Active',
              spamBotSummary: `تخرّج تلقائي من خطة التسخين (الجاهزية ${score}%) وتحوّل إلى حالة نشط.`,
            });
            appendLogEntry('System', acc.phone, `ترقية تلقائية للحساب من Warming إلى Active بعد اكتمال خطة التسخين (${score}%).`, 'success');
            void emitOperationalEvent({
              eventType: 'account.warming_completed',
              severity: 'info',
              category: 'health',
              title: `اكتمال تسخين الحساب ${acc.displayName}`,
              message: `تمت ترقية الحساب (${acc.phone}) تلقائياً إلى الحالة النشطة (Active).`,
              entityType: 'account',
              entityId: acc.id,
            });
          }
        }
      }

      // Periodic Health Policy Audit Snapshot (respects healthPolicy.auditIntervalHours)
      const auditIntervalMs = Math.max(1, Number(healthPolicy.auditIntervalHours ?? 12)) * 3_600_000;
      const lastHealthAuditMs = Number(getSetting<number>('last_health_audit_snapshot_ms', 0) || 0);
      if (!lastHealthAuditMs || now - lastHealthAuditMs >= auditIntervalMs) {
        setSetting('last_health_audit_snapshot_ms', now);
        const rewarmThreshold = Math.max(0, Math.min(90, Number(healthPolicy.autoRewarmThreshold ?? 55)));
        for (const acc of listAccounts(false)) {
          if (acc.isDisabled || acc.isArchived || acc.role === 'reserve') continue;
          const score = acc.healthScore ?? acc.trustScore ?? 0;
          const meta = growthRepo.getAccountMeta(acc.id);
          const floodWaitsInHour =
            acc.floodWaitLastAt && now - Date.parse(acc.floodWaitLastAt) <= 3_600_000 ? (acc.floodWaitEvents24h ?? 0) : 0;
          const circuitState = evaluateCircuitBreaker({
            state: acc.state,
            healthScore: score,
            consecutiveErrors: meta.consecutive_errors,
            floodWaitsInHour,
            policy: healthPolicy,
          });
          opsRepo.recordHealthHistory({
            accountId: acc.id,
            healthScore: score,
            riskScore: Math.max(0, 100 - score),
            circuitState,
            delta: 0,
            reason: 'تدقيق دوري تلقائي',
          });
          if (acc.state === 'Active' && score < rewarmThreshold && acc.hasConnectedSession && (acc.proxyId || acc.residentialProxyMode)) {
            upsertAccount({
              ...acc,
              state: 'Warming',
              spamBotSummary: `إعادة توجيه تلقائية للتسخين لهبوط الصحة (${score}% < ${rewarmThreshold}%).`,
            });
            appendLogEntry('System', acc.phone, `إعادة الحساب للتسخين تلقائياً لبلوغ الصحة ${score}% (أدنى من عتبة ${rewarmThreshold}%).`, 'warning');
          }
        }
      }

      // Timezone-aligned Growth daily reset & age_days/invite_day_index rollover
      try {
        const rotCfg = getSetting<Partial<RotationRuntimeConfig>>('rotationConfig', DEFAULT_ROTATION_RUNTIME_CONFIG);
        const tz = rotCfg?.timezone || 'UTC';
        const localDateKey = new Intl.DateTimeFormat('en-CA', {
          timeZone: tz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date(now));
        growthRepo.advanceDailyCountersAndAge(localDateKey);
      } catch {
        growthRepo.advanceDailyCountersAndAge(new Date(now).toISOString().slice(0, 10));
      }

      // Periodic Retention Auto-Pruning (every 12h) & Auto-Backup marker
      const lastPruneMs = runtimeNotif.lastRetentionPruneAt ? Date.parse(runtimeNotif.lastRetentionPruneAt) : 0;
      if (!lastPruneMs || now - lastPruneMs >= 12 * 3_600_000) {
        const pruned = opsRepo.pruneExpiredOperationalRows(runtimeNotif.retentionDays);
        const gSettings = growthRepo.getSettings();
        const gPruned = growthRepo.pruneOldGrowthRows(gSettings.retentionDays || 90);
        const totalDeleted =
          pruned.deletedAlerts +
          pruned.deletedWebhookDeliveries +
          pruned.deletedProxyChecks +
          pruned.deletedHealthSnapshots +
          gPruned.deletedOutcomes +
          gPruned.deletedAudit;
        if (totalDeleted > 0) {
          appendLogEntry('System', 'retention', `تنظيف السجلات المنتهية تلقائياً: أُزيل ${totalDeleted} سجل (منها ${gPruned.deletedOutcomes} نتيجة نمو و${gPruned.deletedAudit} سجل تدقيق).`, 'info');
        }
      }

      if (runtimeNotif.autoBackupEnabled) {
        const lastBkMs = runtimeNotif.lastAutoBackupAt ? Date.parse(runtimeNotif.lastAutoBackupAt) : 0;
        const bkIntervalMs = Math.max(1, runtimeNotif.autoBackupIntervalHours) * 3_600_000;
        if (!lastBkMs || now - lastBkMs >= bkIntervalMs) {
          const bkResult = await createAutoSqliteBackup();
          if (bkResult.ok) {
            opsRepo.markAutoBackupTimestamp(new Date(now).toISOString());
            appendLogEntry(
              'System',
              'backup',
              `تم إنشاء نسخة احتياطية تلقائية فعلية (${bkResult.filePath}).`,
              'info'
            );
          } else {
            appendLogEntry(
              'System',
              'backup',
              `فشل إنشاء النسخة الاحتياطية التلقائية: ${bkResult.error ?? 'خطأ غير معروف'}.`,
              'critical'
            );
          }
        }
      }

      if (runtimeNotif.autoPollForwarders) {
        const lastPollMs = Number(getSetting<number>('last_forwarder_poll_ms', 0) || 0);
        if (!lastPollMs || now - lastPollMs >= 5 * 60_000) {
          const hasEnabledRules =
            (opsRepo.listForwarderLinks() as Array<{ enabled?: unknown }>).some((f) => Boolean(f.enabled)) ||
            (opsRepo.listInterceptorRules() as Array<{ enabled?: unknown }>).some((r) => Boolean(r.enabled));
          if (hasEnabledRules) {
            const candidate = listAccounts(false).find(
              (a) => a.hasConnectedSession && !a.isDisabled && !a.isArchived && a.state === 'Active' && !isAccountLocked(a.id)
            );
            if (!candidate) {
              const lastSkipMs = Number(getSetting<number>('last_forwarder_skip_log_ms', 0) || 0);
              if (!lastSkipMs || now - lastSkipMs >= 3_600_000) {
                setSetting('last_forwarder_skip_log_ms', now);
                appendLogEntry(
                  'System',
                  'forwarders',
                  'تم تجاوز الجولة التلقائية لتحويل المنشورات: لا توجد جلسة MTProto نشطة ومتصلة حالياً.',
                  'info'
                );
              }
            } else if (tryAcquireAccountLock(candidate.id, { owner: 'auto_forwarder_poll', module: 'other' })) {
              setSetting('last_forwarder_poll_ms', now);
              try {
                await executeLiveForwarderAndInterceptorPass({
                  accountId: candidate.id,
                  messagesPerSource: 3,
                  kind: 'both',
                  deduplicate: true,
                });
              } catch (err) {
                appendLogEntry(
                  'System',
                  candidate.phone,
                  `تعذر تنفيذ الجولة التلقائية للمحولات: ${err instanceof Error ? err.message : 'خطأ غير معروف'}.`,
                  'warning'
                );
              } finally {
                releaseAccountLock(candidate.id, 'auto_forwarder_poll');
              }
            }
          }
        }
      }
    }
  } finally {
    tickLocked = false;
  }
}

export function startCampaignRunner(): void {
  if (runnerTimer) return;
  runnerTimer = setInterval(() => {
    void processCampaignTick();
  }, 2000);
  runnerTimer.unref?.();
}

export function stopCampaignRunner(): void {
  if (!runnerTimer) return;
  clearInterval(runnerTimer);
  runnerTimer = null;
}

export function triggerImmediateCampaignTick(): void {
  void processCampaignTick();
}
