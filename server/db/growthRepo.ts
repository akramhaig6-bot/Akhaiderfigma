import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_GROWTH_SETTINGS,
  type GrowthAccountRole,
  type GrowthErrorCode,
  type GrowthSettings,
  type GrowthTargetOutcomeStatus,
} from '../../src/engine/growthLogic';

export interface GrowthAccountMetaRow {
  account_id: string;
  workspace_id: string;
  role: GrowthAccountRole;
  is_retired: number;
  restriction_count: number;
  consecutive_errors: number;
  attempts_today: number;
  attempts_date: string;
  mutual_contacts_only: number;
  locked_destination_id: string | null;
  paused_in_growth: number;
  invite_day_index: number;
  age_days: number;
  region_code: string;
  is_premium: number;
  peer_flood_until: string | null;
  flood_wait_until: string | null;
  custom_window_json?: string | null;
  queue_order?: number;
  excluded_reason?: string;
  last_switch_at?: string | null;
  duty_rest_until?: string | null;
  updated_at: string;
}

export interface GrowthOutcomeInput {
  taskId?: string;
  destinationId?: string;
  destinationHandle: string;
  accountId?: string;
  accountPhone?: string;
  leadId?: string;
  targetName?: string;
  targetHandle?: string;
  sourceList?: string;
  consentSource?: string;
  status: GrowthTargetOutcomeStatus;
  errorCode?: GrowthErrorCode;
  reasonAr?: string;
  memberCountBefore?: number;
  memberCountAfter?: number;
  retainedDay1?: boolean;
  retainedDay7?: boolean;
}

export interface GrowthAuditInput {
  actorAccountId?: string;
  actorPhone?: string;
  targetId?: string;
  targetName?: string;
  targetHandle?: string;
  destinationHandle?: string;
  action: string;
  outcome: string;
  errorCode?: string;
  consentSource?: string;
  detailsAr?: string;
}

export interface GrowthRepoDeps {
  db: DatabaseSync;
  getCurrentWorkspaceId: (explicit?: string) => string;
  notifyStateChanged: () => void;
}

export function createGrowthRepository({ db, getCurrentWorkspaceId, notifyStateChanged }: GrowthRepoDeps) {
  const ws = (explicit?: string) => getCurrentWorkspaceId(explicit);
  const todayKey = () => new Date().toISOString().slice(0, 10);

  function getSettings(workspaceId?: string): GrowthSettings {
    const row = db
      .prepare('SELECT settings_json FROM growth_settings WHERE workspace_id = ?')
      .get(ws(workspaceId)) as { settings_json?: string } | undefined;
    if (!row?.settings_json) return structuredClone(DEFAULT_GROWTH_SETTINGS);
    try {
      const parsed = JSON.parse(row.settings_json) as Partial<GrowthSettings>;
      return {
        ...structuredClone(DEFAULT_GROWTH_SETTINGS),
        ...parsed,
        pacing: { ...DEFAULT_GROWTH_SETTINGS.pacing, ...(parsed.pacing ?? {}) },
        errorPolicies: { ...DEFAULT_GROWTH_SETTINGS.errorPolicies, ...(parsed.errorPolicies ?? {}) },
        defaultFilters: { ...DEFAULT_GROWTH_SETTINGS.defaultFilters, ...(parsed.defaultFilters ?? {}) },
        linkDefaults: { ...DEFAULT_GROWTH_SETTINGS.linkDefaults, ...(parsed.linkDefaults ?? {}) },
        notificationChannels: { ...DEFAULT_GROWTH_SETTINGS.notificationChannels, ...(parsed.notificationChannels ?? {}) },
        onboarding: { ...DEFAULT_GROWTH_SETTINGS.onboarding, ...(parsed.onboarding ?? {}) },
      };
    } catch {
      return structuredClone(DEFAULT_GROWTH_SETTINGS);
    }
  }

  function saveSettings(patch: Partial<GrowthSettings>, workspaceId?: string): GrowthSettings {
    const current = getSettings(workspaceId);
    const next: GrowthSettings = {
      ...current,
      ...patch,
      pacing: { ...current.pacing, ...(patch.pacing ?? {}) },
      errorPolicies: { ...current.errorPolicies, ...(patch.errorPolicies ?? {}) },
      defaultFilters: { ...current.defaultFilters, ...(patch.defaultFilters ?? {}) },
      linkDefaults: { ...current.linkDefaults, ...(patch.linkDefaults ?? {}) },
      notificationChannels: { ...current.notificationChannels, ...(patch.notificationChannels ?? {}) },
      onboarding: { ...current.onboarding, ...(patch.onboarding ?? {}) },
    };
    db.prepare(
      `INSERT INTO growth_settings (workspace_id, settings_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(workspace_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = datetime('now')`
    ).run(ws(workspaceId), JSON.stringify(next));
    notifyStateChanged();
    return next;
  }

  // ---------------- Account Growth Metadata ----------------
  function getAccountMeta(accountId: string, workspaceId?: string): GrowthAccountMetaRow {
    const wid = ws(workspaceId);
    const row = db
      .prepare('SELECT * FROM growth_account_meta WHERE account_id = ? AND workspace_id = ?')
      .get(accountId, wid) as GrowthAccountMetaRow | undefined;
    if (row) {
      if (row.attempts_date !== todayKey()) {
        row.attempts_today = 0;
        row.attempts_date = todayKey();
      }
      return row;
    }
    return {
      account_id: accountId,
      workspace_id: ws(workspaceId),
      role: 'inviter',
      is_retired: 0,
      restriction_count: 0,
      consecutive_errors: 0,
      attempts_today: 0,
      attempts_date: todayKey(),
      mutual_contacts_only: 0,
      locked_destination_id: null,
      paused_in_growth: 0,
      invite_day_index: 1,
      age_days: 14,
      region_code: '',
      is_premium: 0,
      peer_flood_until: null,
      flood_wait_until: null,
      custom_window_json: null,
      queue_order: 0,
      excluded_reason: '',
      last_switch_at: null,
      duty_rest_until: null,
      updated_at: new Date().toISOString(),
    };
  }

  function listAccountMeta(workspaceId?: string): GrowthAccountMetaRow[] {
    return db
      .prepare('SELECT * FROM growth_account_meta WHERE workspace_id = ?')
      .all(ws(workspaceId)) as unknown as GrowthAccountMetaRow[];
  }

  function upsertAccountMeta(accountId: string, patch: Partial<Omit<GrowthAccountMetaRow, 'account_id' | 'workspace_id' | 'updated_at'>>, workspaceId?: string): GrowthAccountMetaRow {
    const cur = getAccountMeta(accountId, workspaceId);
    const next = { ...cur, ...patch };
    db.prepare(
      `INSERT INTO growth_account_meta (
        account_id, workspace_id, role, is_retired, restriction_count, consecutive_errors,
        attempts_today, attempts_date, mutual_contacts_only, locked_destination_id,
        paused_in_growth, invite_day_index, age_days, region_code, is_premium,
        peer_flood_until, flood_wait_until, custom_window_json, queue_order,
        excluded_reason, last_switch_at, duty_rest_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET
        role=excluded.role, is_retired=excluded.is_retired, restriction_count=excluded.restriction_count,
        consecutive_errors=excluded.consecutive_errors, attempts_today=excluded.attempts_today,
        attempts_date=excluded.attempts_date, mutual_contacts_only=excluded.mutual_contacts_only,
        locked_destination_id=excluded.locked_destination_id, paused_in_growth=excluded.paused_in_growth,
        invite_day_index=excluded.invite_day_index, age_days=excluded.age_days, region_code=excluded.region_code,
        is_premium=excluded.is_premium, peer_flood_until=excluded.peer_flood_until,
        flood_wait_until=excluded.flood_wait_until, custom_window_json=excluded.custom_window_json,
        queue_order=excluded.queue_order, excluded_reason=excluded.excluded_reason,
        last_switch_at=excluded.last_switch_at, duty_rest_until=excluded.duty_rest_until, updated_at=datetime('now')
      WHERE growth_account_meta.workspace_id = excluded.workspace_id`
    ).run(
      accountId,
      ws(workspaceId),
      next.role,
      next.is_retired ? 1 : 0,
      Math.max(0, Number(next.restriction_count || 0)),
      Math.max(0, Number(next.consecutive_errors || 0)),
      Math.max(0, Number(next.attempts_today || 0)),
      next.attempts_date || todayKey(),
      next.mutual_contacts_only ? 1 : 0,
      next.locked_destination_id || null,
      next.paused_in_growth ? 1 : 0,
      Math.max(1, Number(next.invite_day_index || 1)),
      Math.max(0, Number(next.age_days || 0)),
      next.region_code || '',
      next.is_premium ? 1 : 0,
      next.peer_flood_until || null,
      next.flood_wait_until || null,
      next.custom_window_json || null,
      Math.max(0, Math.floor(Number(next.queue_order || 0))),
      String(next.excluded_reason || ''),
      next.last_switch_at || null,
      next.duty_rest_until || null
    );
    notifyStateChanged();
    return getAccountMeta(accountId, workspaceId);
  }

  function recordAccountAttempt(
    accountId: string,
    opts: {
      restricted?: boolean;
      error?: boolean;
      resetErrors?: boolean;
      floodWaitSec?: number;
      peerFloodHours?: number;
      autoRetireThreshold?: number;
      quarantineThreshold?: number;
    },
    workspaceId?: string
  ): GrowthAccountMetaRow {
    const cur = getAccountMeta(accountId, workspaceId);
    const sameDay = cur.attempts_date === todayKey();
    const attemptsToday = (sameDay ? cur.attempts_today : 0) + 1;
    const restrictionCount = cur.restriction_count + (opts.restricted ? 1 : 0);
    const consecutiveErrors = opts.resetErrors ? 0 : cur.consecutive_errors + (opts.error ? 1 : 0);
    const now = Date.now();
    const floodWaitUntil = opts.floodWaitSec && opts.floodWaitSec > 0 ? new Date(now + opts.floodWaitSec * 1000).toISOString() : cur.flood_wait_until;
    const peerFloodUntil = opts.peerFloodHours && opts.peerFloodHours > 0 ? new Date(now + opts.peerFloodHours * 3600 * 1000).toISOString() : cur.peer_flood_until;
    const isRetired = opts.autoRetireThreshold && restrictionCount >= opts.autoRetireThreshold ? 1 : cur.is_retired;
    const pausedInGrowth = (opts.quarantineThreshold && restrictionCount >= opts.quarantineThreshold) || (opts.peerFloodHours && opts.peerFloodHours > 0) ? 1 : cur.paused_in_growth;
    return upsertAccountMeta(
      accountId,
      {
        attempts_today: attemptsToday,
        attempts_date: todayKey(),
        restriction_count: restrictionCount,
        consecutive_errors: consecutiveErrors,
        flood_wait_until: floodWaitUntil,
        peer_flood_until: peerFloodUntil,
        is_retired: isRetired,
        paused_in_growth: pausedInGrowth,
      },
      workspaceId
    );
  }

  // ---------------- Target Outcomes & Retention ----------------
  function addOutcome(input: GrowthOutcomeInput, workspaceId?: string): string {
    const id = `gro-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO growth_target_outcomes (
        id, workspace_id, task_id, destination_id, destination_handle, account_id, account_phone,
        lead_id, target_name, target_handle, source_list, consent_source, status, error_code,
        reason_ar, member_count_before, member_count_after, retained_day1, retained_day7
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ws(workspaceId),
      input.taskId ?? null,
      input.destinationId ?? null,
      input.destinationHandle,
      input.accountId ?? null,
      input.accountPhone ?? '',
      input.leadId ?? null,
      input.targetName ?? '',
      input.targetHandle ?? '',
      input.sourceList ?? 'عام',
      input.consentSource ?? 'none',
      input.status,
      input.errorCode ?? null,
      input.reasonAr ?? '',
      input.memberCountBefore ?? null,
      input.memberCountAfter ?? null,
      // Default to NULL (pending D1/D7 check) instead of falsely claiming 100% retention
      input.retainedDay1 === undefined ? null : input.retainedDay1 ? 1 : 0,
      input.retainedDay7 === undefined ? null : input.retainedDay7 ? 1 : 0
    );
    return id;
  }

  function listOutcomes(limit = 500, workspaceId?: string): Array<Record<string, unknown>> {
    return db
      .prepare('SELECT * FROM growth_target_outcomes WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(ws(workspaceId), Math.max(10, Math.min(5000, limit))) as Array<Record<string, unknown>>;
  }

  function updateOutcomeRetention(id: string, patch: { retainedDay1?: boolean; retainedDay7?: boolean; leftAt?: string | null; reportedFlag?: boolean }, workspaceId?: string): boolean {
    const row = db
      .prepare('SELECT id FROM growth_target_outcomes WHERE id = ? AND workspace_id = ?')
      .get(id, ws(workspaceId));
    if (!row) return false;
    db.prepare(
      `UPDATE growth_target_outcomes
       SET retained_day1 = COALESCE(?, retained_day1),
           retained_day7 = COALESCE(?, retained_day7),
           left_at = CASE WHEN ? = 1 THEN ? ELSE left_at END,
           reported_flag = COALESCE(?, reported_flag)
       WHERE id = ? AND workspace_id = ?`
    ).run(
      patch.retainedDay1 === undefined ? null : patch.retainedDay1 ? 1 : 0,
      patch.retainedDay7 === undefined ? null : patch.retainedDay7 ? 1 : 0,
      patch.leftAt === undefined ? 0 : 1,
      patch.leftAt ?? null,
      patch.reportedFlag === undefined ? null : patch.reportedFlag ? 1 : 0,
      id,
      ws(workspaceId)
    );
    notifyStateChanged();
    return true;
  }

  function getPreviouslyFailedOrRejectedHandles(workspaceId?: string, destinationHandle?: string): Set<string> {
    const destNorm = String(destinationHandle || '').trim().toLowerCase().replace(/^@+/, '');
    const wid = ws(workspaceId);
    const rows = destNorm
      ? (db
          .prepare(
            `SELECT target_handle FROM growth_target_outcomes
             WHERE workspace_id = ?
             AND LOWER(REPLACE(destination_handle, '@', '')) = ?
             AND status IN ('rejected','failed','skipped','closed')
             AND error_code NOT IN ('SoftFailError','FloodWaitError','PeerFloodError','UnknownError')`
          )
          .all(wid, destNorm) as Array<{ target_handle: string }>)
      : (db
          .prepare(
            `SELECT target_handle FROM growth_target_outcomes
             WHERE workspace_id = ? AND status IN ('rejected','failed','skipped','closed')
             AND error_code NOT IN ('SoftFailError','FloodWaitError','PeerFloodError','UnknownError')`
          )
          .all(wid) as Array<{ target_handle: string }>);
    return new Set(rows.map((r) => String(r.target_handle || '').trim().toLowerCase().replace(/^@+/, '')).filter(Boolean));
  }

  function countDestinationAddsToday(destinationIdOrHandle: string, workspaceId?: string): number {
    const norm = String(destinationIdOrHandle || '').trim().toLowerCase().replace(/^@+/, '');
    if (!norm) return 0;
    const row = db
      .prepare(
        `SELECT COUNT(*) AS c FROM growth_target_outcomes
         WHERE workspace_id = ?
         AND status = 'added'
         AND date(created_at) = date('now')
         AND (LOWER(COALESCE(destination_id, '')) = ? OR LOWER(REPLACE(destination_handle, '@', '')) = ?)`
      )
      .get(ws(workspaceId), norm, norm) as { c?: number } | undefined;
    return Number(row?.c ?? 0);
  }

  function listDestinationAddsTodayMap(workspaceId?: string): Record<string, number> {
    const rows = db
      .prepare(
        `SELECT destination_id, destination_handle, COUNT(*) AS c
         FROM growth_target_outcomes
         WHERE workspace_id = ? AND status = 'added' AND date(created_at) = date('now')
         GROUP BY destination_id, destination_handle`
      )
      .all(ws(workspaceId)) as Array<{ destination_id: string | null; destination_handle: string; c: number }>;
    const map: Record<string, number> = {};
    for (const r of rows) {
      if (r.destination_id) map[r.destination_id] = (map[r.destination_id] ?? 0) + Number(r.c ?? 0);
      const h = String(r.destination_handle || '').trim();
      if (h) map[h] = (map[h] ?? 0) + Number(r.c ?? 0);
    }
    return map;
  }

  // ---------------- Audit Log ----------------
  function appendAudit(input: GrowthAuditInput, workspaceId?: string): string {
    const id = `gra-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO growth_audit_log (
        id, workspace_id, actor_account_id, actor_phone, target_id, target_name,
        target_handle, destination_handle, action, outcome, error_code, consent_source, details_ar
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ws(workspaceId),
      input.actorAccountId ?? null,
      input.actorPhone ?? '',
      input.targetId ?? null,
      input.targetName ?? '',
      input.targetHandle ?? '',
      input.destinationHandle ?? '',
      input.action,
      input.outcome,
      input.errorCode ?? null,
      input.consentSource ?? 'none',
      input.detailsAr ?? ''
    );
    return id;
  }

  function listAuditLog(limit = 300, workspaceId?: string): Array<Record<string, unknown>> {
    return db
      .prepare('SELECT * FROM growth_audit_log WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(ws(workspaceId), Math.max(10, Math.min(3000, limit))) as Array<Record<string, unknown>>;
  }

  // ---------------- Extended Destination Metadata ----------------
  function updateDestinationExtras(
    id: string,
    patch: {
      priority?: number;
      groupName?: string;
      rotateAfterMembers?: number;
      rotateTargetId?: string | null;
      tags?: string[];
      ageDays?: number;
      postsCount?: number;
      activityScore?: number;
      dailyAddLimit?: number;
      canAddMembers?: boolean;
      canPost?: boolean;
      memberCount?: number;
      serviceCleanupEnabled?: boolean;
      lastPermCheckAt?: string;
    },
    workspaceId?: string
  ): boolean {
    const cur = db
      .prepare('SELECT * FROM destinations WHERE id = ? AND workspace_id = ?')
      .get(id, ws(workspaceId)) as Record<string, unknown> | undefined;
    if (!cur) return false;
    db.prepare(
      `UPDATE destinations SET
        priority = ?, group_name = ?, rotate_after_members = ?, rotate_target_id = ?,
        tags_json = ?, age_days = ?, posts_count = ?, activity_score = ?,
        daily_add_limit = ?, can_add_members = ?, can_post = ?, member_count = ?,
        service_cleanup_enabled = ?, last_perm_check_at = ?, updated_at = datetime('now')
       WHERE id = ? AND workspace_id = ?`
    ).run(
      patch.priority ?? Number(cur.priority ?? 5),
      patch.groupName ?? String(cur.group_name ?? ''),
      patch.rotateAfterMembers ?? Number(cur.rotate_after_members ?? 0),
      patch.rotateTargetId === undefined ? (cur.rotate_target_id as string | null) : patch.rotateTargetId,
      patch.tags ? JSON.stringify(patch.tags) : String(cur.tags_json ?? '[]'),
      patch.ageDays ?? Number(cur.age_days ?? 0),
      patch.postsCount ?? Number(cur.posts_count ?? 0),
      patch.activityScore ?? Number(cur.activity_score ?? 0),
      patch.dailyAddLimit ?? Number(cur.daily_add_limit ?? 150),
      patch.canAddMembers === undefined ? Number(cur.can_add_members ?? 1) : patch.canAddMembers ? 1 : 0,
      patch.canPost === undefined ? Number(cur.can_post ?? 1) : patch.canPost ? 1 : 0,
      patch.memberCount ?? Number(cur.member_count ?? 0),
      patch.serviceCleanupEnabled === undefined ? Number(cur.service_cleanup_enabled ?? 0) : patch.serviceCleanupEnabled ? 1 : 0,
      patch.lastPermCheckAt ?? (cur.last_perm_check_at as string | null),
      id,
      ws(workspaceId)
    );
    notifyStateChanged();
    return true;
  }

  // ---------------- Extended Invite Links ----------------
  function updateInviteLinkExtras(
    id: string,
    patch: {
      label?: string;
      sourceTag?: string;
      memberLimit?: number;
      expiresAt?: string | null;
      requiresApproval?: boolean;
      isPrimary?: boolean;
      campaignTag?: string;
      channelTag?: string;
      rotateEveryHours?: number;
      forcedSubChannel?: string;
      status?: string;
      telegramManaged?: boolean;
      destinationHandle?: string;
      url?: string;
    },
    workspaceId?: string
  ): boolean {
    const cur = db
      .prepare('SELECT * FROM invite_links WHERE id = ? AND workspace_id = ?')
      .get(id, ws(workspaceId)) as Record<string, unknown> | undefined;
    if (!cur) return false;
    db.prepare(
      `UPDATE invite_links SET
        label = ?, source_tag = ?, member_limit = ?, expires_at = ?, requires_approval = ?,
        is_primary = ?, campaign_tag = ?, channel_tag = ?, rotate_every_hours = ?,
        forced_sub_channel = ?, status = ?, telegram_managed = ?, destination_handle = ?, url = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(
      patch.label ?? String(cur.label),
      patch.sourceTag ?? String(cur.source_tag ?? ''),
      patch.memberLimit ?? Number(cur.member_limit ?? 0),
      patch.expiresAt === undefined ? (cur.expires_at as string | null) : patch.expiresAt,
      patch.requiresApproval === undefined ? Number(cur.requires_approval ?? 0) : patch.requiresApproval ? 1 : 0,
      patch.isPrimary === undefined ? Number(cur.is_primary ?? 0) : patch.isPrimary ? 1 : 0,
      patch.campaignTag ?? String(cur.campaign_tag ?? ''),
      patch.channelTag ?? String(cur.channel_tag ?? ''),
      patch.rotateEveryHours ?? Number(cur.rotate_every_hours ?? 0),
      patch.forcedSubChannel ?? String(cur.forced_sub_channel ?? ''),
      patch.status ?? String(cur.status ?? 'active'),
      patch.telegramManaged === undefined ? Number(cur.telegram_managed ?? 0) : patch.telegramManaged ? 1 : 0,
      patch.destinationHandle ?? String(cur.destination_handle ?? ''),
      patch.url ?? String(cur.url),
      id,
      ws(workspaceId)
    );
    notifyStateChanged();
    return true;
  }

  // ---------------- Destination Join Request Rules ----------------
  function getDestinationRule(destinationId: string): Record<string, unknown> | null {
    const row = db
      .prepare('SELECT * FROM growth_destination_rules WHERE destination_id = ?')
      .get(destinationId) as Record<string, unknown> | undefined;
    return row ?? null;
  }

  function listDestinationRules(workspaceId?: string): Array<Record<string, unknown>> {
    return db
      .prepare('SELECT * FROM growth_destination_rules WHERE workspace_id = ?')
      .all(ws(workspaceId)) as Array<Record<string, unknown>>;
  }

  function upsertDestinationRule(destinationId: string, patch: Record<string, unknown>, workspaceId?: string): void {
    const cur = getDestinationRule(destinationId) ?? {};
    db.prepare(
      `INSERT INTO growth_destination_rules (
        destination_id, workspace_id, review_mode, require_avatar, require_username,
        require_subscription, sub_channel_handle, block_bots, block_scam, blocked_words_csv,
        allowed_scripts_csv, human_delay_min_sec, human_delay_max_sec, welcome_enabled,
        welcome_message, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(destination_id) DO UPDATE SET
        review_mode=excluded.review_mode, require_avatar=excluded.require_avatar,
        require_username=excluded.require_username, require_subscription=excluded.require_subscription,
        sub_channel_handle=excluded.sub_channel_handle, block_bots=excluded.block_bots,
        block_scam=excluded.block_scam, blocked_words_csv=excluded.blocked_words_csv,
        allowed_scripts_csv=excluded.allowed_scripts_csv, human_delay_min_sec=excluded.human_delay_min_sec,
        human_delay_max_sec=excluded.human_delay_max_sec, welcome_enabled=excluded.welcome_enabled,
        welcome_message=excluded.welcome_message, updated_at=datetime('now')
      WHERE growth_destination_rules.workspace_id = excluded.workspace_id`
    ).run(
      destinationId,
      ws(workspaceId),
      String(patch.reviewMode ?? cur.review_mode ?? 'rules'),
      patch.requireAvatar ?? cur.require_avatar ? 1 : 0,
      patch.requireUsername ?? cur.require_username ? 1 : 0,
      patch.requireSubscription ?? cur.require_subscription ? 1 : 0,
      String(patch.subChannelHandle ?? cur.sub_channel_handle ?? ''),
      patch.blockBots === undefined ? (cur.block_bots === undefined ? 1 : Number(cur.block_bots)) : patch.blockBots ? 1 : 0,
      patch.blockScam === undefined ? (cur.block_scam === undefined ? 1 : Number(cur.block_scam)) : patch.blockScam ? 1 : 0,
      String(patch.blockedWordsCsv ?? cur.blocked_words_csv ?? ''),
      String(patch.allowedScriptsCsv ?? cur.allowed_scripts_csv ?? 'arabic,latin'),
      Math.max(0, Number(patch.humanDelayMinSec ?? cur.human_delay_min_sec ?? 5)),
      Math.max(0, Number(patch.humanDelayMaxSec ?? cur.human_delay_max_sec ?? 15)),
      patch.welcomeEnabled ?? cur.welcome_enabled ? 1 : 0,
      String(patch.welcomeMessage ?? cur.welcome_message ?? '')
    );
    notifyStateChanged();
  }

  // ---------------- Method Campaigns (Referrals / Contests / Cross-Promo) ----------------
  function listMethodCampaigns(workspaceId?: string): Array<Record<string, unknown>> {
    return db
      .prepare('SELECT * FROM growth_method_campaigns WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId)) as Array<Record<string, unknown>>;
  }

  function addMethodCampaign(input: { methodType: string; title: string; destinationId?: string; sourceTag?: string; targetCount?: number; rotateEveryHours?: number; notes?: string }, workspaceId?: string): string {
    const id = `gmc-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO growth_method_campaigns (id, workspace_id, method_type, title, destination_id, source_tag, target_count, rotate_every_hours, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ws(workspaceId),
      input.methodType,
      input.title.trim(),
      input.destinationId ?? null,
      input.sourceTag ?? '',
      Math.max(0, Number(input.targetCount ?? 0)),
      Math.max(0, Number(input.rotateEveryHours ?? 0)),
      input.notes ?? ''
    );
    notifyStateChanged();
    return id;
  }

  function updateMethodCampaign(
    id: string,
    patch: {
      title?: string;
      status?: string;
      targetCount?: number;
      convertedCount?: number;
      rotateEveryHours?: number;
      sourceTag?: string;
      destinationId?: string | null;
      notes?: string;
    },
    workspaceId?: string
  ): boolean {
    const wid = ws(workspaceId);
    const cur = db
      .prepare('SELECT * FROM growth_method_campaigns WHERE id = ? AND workspace_id = ?')
      .get(id, wid) as Record<string, unknown> | undefined;
    if (!cur) return false;
    db.prepare(
      `UPDATE growth_method_campaigns SET
        title = ?, status = ?, target_count = ?, converted_count = ?,
        rotate_every_hours = ?, source_tag = ?, destination_id = ?, notes = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(
      patch.title !== undefined ? patch.title.trim() || String(cur.title) : String(cur.title),
      patch.status ?? String(cur.status ?? 'active'),
      patch.targetCount !== undefined ? Math.max(0, Number(patch.targetCount)) : Number(cur.target_count ?? 0),
      patch.convertedCount !== undefined ? Math.max(0, Number(patch.convertedCount)) : Number(cur.converted_count ?? 0),
      patch.rotateEveryHours !== undefined ? Math.max(0, Number(patch.rotateEveryHours)) : Number(cur.rotate_every_hours ?? 0),
      patch.sourceTag !== undefined ? patch.sourceTag : String(cur.source_tag ?? ''),
      patch.destinationId === undefined ? (cur.destination_id as string | null) : patch.destinationId,
      patch.notes !== undefined ? patch.notes : String(cur.notes ?? ''),
      id,
      wid
    );
    notifyStateChanged();
    return true;
  }

  function deleteMethodCampaign(id: string, workspaceId?: string): void {
    db.prepare('DELETE FROM growth_method_campaigns WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- D1: Campaign Checkpoints ----------------
  function getCheckpoint(taskId: string, workspaceId?: string): {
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
  } | null {
    const row = db
      .prepare('SELECT * FROM campaign_checkpoints WHERE task_id = ? AND workspace_id = ?')
      .get(taskId, ws(workspaceId)) as Record<string, unknown> | undefined;
    if (!row) return null;
    let processed: string[] = [];
    try {
      const parsed = JSON.parse(String(row.processed_lead_ids_json ?? '[]'));
      if (Array.isArray(parsed)) processed = parsed.map(String);
    } catch {
      processed = [];
    }
    return {
      task_id: String(row.task_id),
      cursor_index: Number(row.cursor_index ?? 0),
      processed_lead_ids: processed,
      added_count: Number(row.added_count ?? 0),
      skipped_count: Number(row.skipped_count ?? 0),
      failed_count: Number(row.failed_count ?? 0),
      privacy_fallback_count: Number(row.privacy_fallback_count ?? 0),
      last_lead_id: row.last_lead_id ? String(row.last_lead_id) : null,
      adaptive_delay_multiplier: Number(row.adaptive_delay_multiplier ?? 1.0),
      clean_ops_since_flood: Number(row.clean_ops_since_flood ?? 0),
      ops_since_last_switch: Number(row.ops_since_last_switch ?? 0),
      last_worker_id: row.last_worker_id ? String(row.last_worker_id) : null,
      updated_at: String(row.updated_at ?? ''),
    };
  }

  function upsertCheckpoint(
    taskId: string,
    patch: {
      cursorIndex: number;
      processedLeadIds: string[];
      addedCount: number;
      skippedCount: number;
      failedCount: number;
      privacyFallbackCount: number;
      lastLeadId?: string | null;
      adaptiveDelayMultiplier?: number;
      cleanOpsSinceFlood?: number;
      opsSinceLastSwitch?: number;
      lastWorkerId?: string | null;
    },
    workspaceId?: string
  ): void {
    const dedupIds = Array.from(new Set(patch.processedLeadIds.map(String))).slice(-5000);
    db.prepare(
      `INSERT INTO campaign_checkpoints (
        task_id, workspace_id, cursor_index, processed_lead_ids_json,
        added_count, skipped_count, failed_count, privacy_fallback_count,
        last_lead_id, adaptive_delay_multiplier, clean_ops_since_flood,
        ops_since_last_switch, last_worker_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(task_id) DO UPDATE SET
        cursor_index=excluded.cursor_index,
        processed_lead_ids_json=excluded.processed_lead_ids_json,
        added_count=excluded.added_count,
        skipped_count=excluded.skipped_count,
        failed_count=excluded.failed_count,
        privacy_fallback_count=excluded.privacy_fallback_count,
        last_lead_id=excluded.last_lead_id,
        adaptive_delay_multiplier=excluded.adaptive_delay_multiplier,
        clean_ops_since_flood=excluded.clean_ops_since_flood,
        ops_since_last_switch=excluded.ops_since_last_switch,
        last_worker_id=excluded.last_worker_id,
        updated_at=datetime('now')
      WHERE campaign_checkpoints.workspace_id = excluded.workspace_id`
    ).run(
      taskId,
      ws(workspaceId),
      Math.max(0, Math.floor(patch.cursorIndex)),
      JSON.stringify(dedupIds),
      Math.max(0, Math.floor(patch.addedCount)),
      Math.max(0, Math.floor(patch.skippedCount)),
      Math.max(0, Math.floor(patch.failedCount)),
      Math.max(0, Math.floor(patch.privacyFallbackCount)),
      patch.lastLeadId ?? null,
      Math.max(1.0, Math.min(3.0, Number(patch.adaptiveDelayMultiplier ?? 1.0))),
      Math.max(0, Math.floor(patch.cleanOpsSinceFlood ?? 0)),
      Math.max(0, Math.floor(patch.opsSinceLastSwitch ?? 0)),
      patch.lastWorkerId ?? null
    );
  }

  function deleteCheckpoint(taskId: string, workspaceId?: string): void {
    db.prepare('DELETE FROM campaign_checkpoints WHERE task_id = ? AND workspace_id = ?').run(taskId, ws(workspaceId));
  }

  // ---------------- D2: Failed Targets Query ----------------
  function listFailedOutcomes(limit = 300, workspaceId?: string): Array<Record<string, unknown>> {
    return db
      .prepare(
        `SELECT * FROM growth_target_outcomes
         WHERE workspace_id = ? AND status IN ('failed', 'rejected', 'deferred')
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(ws(workspaceId), Math.max(10, Math.min(2000, limit))) as Array<Record<string, unknown>>;
  }

  // ---------------- E4 & E8: Queue Order & Counter Reset ----------------
  function reorderAccountQueue(orderedIds: string[], workspaceId?: string): void {
    orderedIds.forEach((aid, idx) => {
      upsertAccountMeta(aid, { queue_order: idx + 1 }, workspaceId);
    });
  }

  function resetAccountMetaCounters(accountId?: string, workspaceId?: string): number {
    const wid = ws(workspaceId);
    if (accountId) {
      db.prepare(
        `UPDATE growth_account_meta SET attempts_today = 0, consecutive_errors = 0, attempts_date = ?, updated_at = datetime('now') WHERE account_id = ? AND workspace_id = ?`
      ).run(todayKey(), accountId, wid);
      db.prepare(`UPDATE accounts SET dailyAddsUsed = 0, dailyDmsUsed = 0 WHERE id = ? AND workspace_id = ?`).run(accountId, wid);
      notifyStateChanged();
      return 1;
    }
    const r = db
      .prepare(
        `UPDATE growth_account_meta SET attempts_today = 0, consecutive_errors = 0, attempts_date = ?, updated_at = datetime('now') WHERE workspace_id = ?`
      )
      .run(todayKey(), wid);
    db.prepare(`UPDATE accounts SET dailyAddsUsed = 0, dailyDmsUsed = 0 WHERE workspace_id = ?`).run(wid);
    notifyStateChanged();
    return Number(r.changes ?? 0);
  }

  /** Timezone-aligned once-per-day counter reset + invite_day_index/age_days increment */
  function advanceDailyCountersAndAge(localDateKey: string, workspaceId?: string): { ran: boolean; accountsUpdated: number } {
    const wid = ws(workspaceId);
    const existing = db
      .prepare('SELECT last_daily_reset_key FROM growth_settings WHERE workspace_id = ?')
      .get(wid) as { last_daily_reset_key?: string } | undefined;
    if (existing?.last_daily_reset_key === localDateKey) {
      return { ran: false, accountsUpdated: 0 };
    }
    const r = db
      .prepare(
        `UPDATE growth_account_meta
         SET attempts_today = 0,
             consecutive_errors = 0,
             attempts_date = ?,
             invite_day_index = invite_day_index + 1,
             age_days = age_days + 1,
             updated_at = datetime('now')
         WHERE workspace_id = ?`
      )
      .run(localDateKey, wid);
    db.prepare(`UPDATE accounts SET dailyAddsUsed = 0, dailyDmsUsed = 0 WHERE workspace_id = ?`).run(wid);
    db.prepare(
      `INSERT INTO growth_settings (workspace_id, settings_json, last_daily_reset_key, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(workspace_id) DO UPDATE SET last_daily_reset_key = excluded.last_daily_reset_key, updated_at = datetime('now')`
    ).run(wid, JSON.stringify(getSettings(wid)), localDateKey);
    appendAudit(
      {
        action: 'daily_auto_reset',
        outcome: 'success',
        detailsAr: `تصفير يومي تلقائي وتحديث عمر الحسابات ليوم ${localDateKey} (${Number(r.changes ?? 0)} حساب).`,
      },
      wid
    );
    notifyStateChanged();
    return { ran: true, accountsUpdated: Number(r.changes ?? 0) };
  }

  /** Prune old outcomes and audit rows according to retentionDays policy */
  function pruneOldGrowthRows(retentionDays: number, workspaceId?: string): { deletedOutcomes: number; deletedAudit: number } {
    const safeDays = Math.max(7, Math.min(730, Math.floor(retentionDays || 90)));
    const wid = ws(workspaceId);
    const outRes = db
      .prepare(`DELETE FROM growth_target_outcomes WHERE workspace_id = ? AND created_at < datetime('now', ?)`)
      .run(wid, `-${safeDays} days`);
    const audRes = db
      .prepare(`DELETE FROM growth_audit_log WHERE workspace_id = ? AND created_at < datetime('now', ?)`)
      .run(wid, `-${safeDays} days`);
    return {
      deletedOutcomes: Number(outRes.changes ?? 0),
      deletedAudit: Number(audRes.changes ?? 0),
    };
  }

  /** SQL-aggregated analytics with optional date window (never silently truncated at 500) */
  function getAggregatedAnalytics(workspaceId?: string, days?: number | 'all'): {
    totalOutcomes: number;
    addedCount: number;
    failedCount: number;
    skippedCount: number;
    privacyFallbackCount: number;
    pendingD1Count: number;
    pendingD7Count: number;
    byDay: Array<{ day: string; added: number; failed: number; total: number }>;
    byErrorCode: Array<{ errorCode: string; count: number }>;
  } {
    const wid = ws(workspaceId);
    const useWindow = typeof days === 'number' && Number.isFinite(days) && days > 0;
    const whereClause = useWindow
      ? `WHERE workspace_id = ? AND created_at >= datetime('now', ?)`
      : `WHERE workspace_id = ?`;
    const params = useWindow ? [wid, `-${Math.floor(days)} days`] : [wid];

    const summary = db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'added' THEN 1 ELSE 0 END) AS added,
           SUM(CASE WHEN status IN ('failed', 'rejected') THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped,
           SUM(CASE WHEN status = 'privacy_fallback' THEN 1 ELSE 0 END) AS privacy_fb,
           SUM(CASE WHEN status = 'added' AND retained_day1 IS NULL AND left_at IS NULL THEN 1 ELSE 0 END) AS pending_d1,
           SUM(CASE WHEN status = 'added' AND retained_day7 IS NULL AND left_at IS NULL THEN 1 ELSE 0 END) AS pending_d7
         FROM growth_target_outcomes ${whereClause}`
      )
      .get(...params) as Record<string, number> | undefined;

    const byDay = db
      .prepare(
        `SELECT
           substr(created_at, 1, 10) AS day,
           SUM(CASE WHEN status = 'added' THEN 1 ELSE 0 END) AS added,
           SUM(CASE WHEN status IN ('failed', 'rejected') THEN 1 ELSE 0 END) AS failed,
           COUNT(*) AS total
         FROM growth_target_outcomes ${whereClause}
         GROUP BY substr(created_at, 1, 10)
         ORDER BY day ASC`
      )
      .all(...params) as Array<{ day: string; added: number; failed: number; total: number }>;

    const byErrorCode = db
      .prepare(
        `SELECT COALESCE(error_code, 'UnknownError') AS errorCode, COUNT(*) AS count
         FROM growth_target_outcomes ${whereClause} AND status IN ('failed', 'rejected', 'skipped', 'privacy_fallback')
         GROUP BY COALESCE(error_code, 'UnknownError')
         ORDER BY count DESC
         LIMIT 20`
      )
      .all(...params) as Array<{ errorCode: string; count: number }>;

    return {
      totalOutcomes: Number(summary?.total ?? 0),
      addedCount: Number(summary?.added ?? 0),
      failedCount: Number(summary?.failed ?? 0),
      skippedCount: Number(summary?.skipped ?? 0),
      privacyFallbackCount: Number(summary?.privacy_fb ?? 0),
      pendingD1Count: Number(summary?.pending_d1 ?? 0),
      pendingD7Count: Number(summary?.pending_d7 ?? 0),
      byDay: byDay.map((r) => ({ day: String(r.day || ''), added: Number(r.added || 0), failed: Number(r.failed || 0), total: Number(r.total || 0) })),
      byErrorCode: byErrorCode.map((r) => ({ errorCode: String(r.errorCode || ''), count: Number(r.count || 0) })),
    };
  }

  return {
    getSettings,
    saveSettings,
    getAccountMeta,
    listAccountMeta,
    upsertAccountMeta,
    recordAccountAttempt,
    reorderAccountQueue,
    resetAccountMetaCounters,
    advanceDailyCountersAndAge,
    pruneOldGrowthRows,
    addOutcome,
    listOutcomes,
    listFailedOutcomes,
    updateOutcomeRetention,
    getPreviouslyFailedOrRejectedHandles,
    countDestinationAddsToday,
    listDestinationAddsTodayMap,
    getAggregatedAnalytics,
    appendAudit,
    listAuditLog,
    updateDestinationExtras,
    updateInviteLinkExtras,
    getDestinationRule,
    listDestinationRules,
    upsertDestinationRule,
    listMethodCampaigns,
    addMethodCampaign,
    updateMethodCampaign,
    deleteMethodCampaign,
    getCheckpoint,
    upsertCheckpoint,
    deleteCheckpoint,
  };
}
