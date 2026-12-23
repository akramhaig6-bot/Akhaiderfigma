import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AudienceLead, BlacklistRule, ProxyNode, TelegramAccount } from '../../src/types/omni';
import {
  DEFAULT_HEALTH_POLICY,
  type DestinationChatType,
  type HealthPolicyConfig,
  computeRetentionCutoffIso,
  getDestinationCapacityLimit,
  resolveWorkspaceEntitlements,
} from '../../src/engine/operationsLogic';

export interface OperationsRepoDeps {
  db: DatabaseSync;
  getCurrentWorkspaceId: (explicitWorkspaceId?: string) => string;
  sealSecret: (plain: string) => string;
  unsealSecret: (sealed: string) => string;
  notifyStateChanged: () => void;
}

export function createOperationsRepository(deps: OperationsRepoDeps) {
  const { db, getCurrentWorkspaceId, sealSecret, unsealSecret, notifyStateChanged } = deps;
  const ws = (explicit?: string) => getCurrentWorkspaceId(explicit);
  const uid = (prefix: string) => `${prefix}-${crypto.randomBytes(6).toString('hex')}`;

  function parseJson<T>(raw: unknown, fallback: T): T {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  // ---------------- Proxy Hub ----------------
  function listProxyPools(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM proxy_pools WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId));
  }

  function upsertProxyPool(input: {
    id?: string;
    name: string;
    country?: string;
    proxyType?: string;
    maxAccountsPerProxy?: number;
    rotationMode?: string;
    rotationIntervalMinutes?: number;
    campaignLabel?: string;
    notes?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('ppool');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO proxy_pools (id, workspace_id, name, country, proxy_type, max_accounts_per_proxy, rotation_mode, rotation_interval_minutes, campaign_label, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, country=excluded.country, proxy_type=excluded.proxy_type,
         max_accounts_per_proxy=excluded.max_accounts_per_proxy, rotation_mode=excluded.rotation_mode,
         rotation_interval_minutes=excluded.rotation_interval_minutes, campaign_label=excluded.campaign_label, notes=excluded.notes
       WHERE proxy_pools.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.name.trim(), input.country ?? '', input.proxyType ?? 'residential',
      Math.max(1, Number(input.maxAccountsPerProxy ?? 3)), input.rotationMode ?? 'sticky',
      Math.max(0, Number(input.rotationIntervalMinutes ?? 0)), input.campaignLabel ?? '', input.notes ?? ''
    );
    notifyStateChanged();
    return db.prepare('SELECT * FROM proxy_pools WHERE id = ? AND workspace_id = ?').get(id, wid);
  }

  function deleteProxyPool(id: string, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare('UPDATE proxy_metadata SET pool_id = NULL WHERE pool_id = ? AND workspace_id = ?').run(id, wid);
    db.prepare('DELETE FROM proxy_pools WHERE id = ? AND workspace_id = ?').run(id, wid);
    notifyStateChanged();
  }

  function listProxyProviders(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM proxy_providers WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId));
  }

  function upsertProxyProvider(input: {
    id?: string;
    name: string;
    planName?: string;
    proxyType?: string;
    sharingMode?: string;
    maxUsersPerPort?: number;
    monthlyCostUsd?: number;
    expiresAt?: string;
    balanceNote?: string;
    trafficUsedGb?: number;
    trafficLimitGb?: number;
    status?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('pprov');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO proxy_providers (id, workspace_id, name, plan_name, proxy_type, sharing_mode, max_users_per_port, monthly_cost_usd, expires_at, balance_note, traffic_used_gb, traffic_limit_gb, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, plan_name=excluded.plan_name, proxy_type=excluded.proxy_type,
         sharing_mode=excluded.sharing_mode, max_users_per_port=excluded.max_users_per_port,
         monthly_cost_usd=excluded.monthly_cost_usd, expires_at=excluded.expires_at,
         balance_note=excluded.balance_note, traffic_used_gb=excluded.traffic_used_gb,
         traffic_limit_gb=excluded.traffic_limit_gb, status=excluded.status
       WHERE proxy_providers.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.name.trim(), input.planName ?? '', input.proxyType ?? 'residential',
      input.sharingMode ?? 'dedicated', Math.max(1, Number(input.maxUsersPerPort ?? 1)),
      Math.max(0, Number(input.monthlyCostUsd ?? 0)), input.expiresAt ?? null, input.balanceNote ?? '',
      Math.max(0, Number(input.trafficUsedGb ?? 0)), Math.max(0, Number(input.trafficLimitGb ?? 0)),
      input.status ?? 'active'
    );
    notifyStateChanged();
    return db.prepare('SELECT * FROM proxy_providers WHERE id = ? AND workspace_id = ?').get(id, wid);
  }

  function deleteProxyProvider(id: string, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare('UPDATE proxy_metadata SET provider_id = NULL WHERE provider_id = ? AND workspace_id = ?').run(id, wid);
    db.prepare('DELETE FROM proxy_providers WHERE id = ? AND workspace_id = ?').run(id, wid);
    notifyStateChanged();
  }

  function listProxyMetadata(workspaceId?: string) {
    return db.prepare('SELECT * FROM proxy_metadata WHERE workspace_id = ?').all(ws(workspaceId));
  }

  function getProxyMetadataById(proxyId: string, workspaceId?: string) {
    return db.prepare('SELECT * FROM proxy_metadata WHERE proxy_id = ? AND workspace_id = ?').get(proxyId, ws(workspaceId)) as Record<string, unknown> | undefined;
  }

  function deleteProxyMetadata(proxyId: string, workspaceId?: string) {
    db.prepare('DELETE FROM proxy_metadata WHERE proxy_id = ? AND workspace_id = ?').run(proxyId, ws(workspaceId));
    notifyStateChanged();
  }

  function setProxyMetadata(proxyId: string, patch: {
    poolId?: string | null;
    providerId?: string | null;
    proxyType?: string;
    reputationScore?: number;
    quarantineReason?: string | null;
    expiresAt?: string | null;
    monthlyCostUsd?: number;
    tags?: string[];
    disabled?: boolean;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const existing = db.prepare('SELECT * FROM proxy_metadata WHERE proxy_id = ? AND workspace_id = ?').get(proxyId, wid) as Record<string, unknown> | undefined;
    const quarantineReason = patch.quarantineReason !== undefined ? patch.quarantineReason : (existing?.quarantine_reason as string | null) ?? null;
    const quarantinedAt = quarantineReason ? new Date().toISOString() : null;
    db.prepare(
      `INSERT INTO proxy_metadata (proxy_id, workspace_id, pool_id, provider_id, proxy_type, reputation_score, quarantine_reason, quarantined_at, expires_at, monthly_cost_usd, tags_json, disabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(proxy_id) DO UPDATE SET
         pool_id=excluded.pool_id, provider_id=excluded.provider_id, proxy_type=excluded.proxy_type,
         reputation_score=excluded.reputation_score, quarantine_reason=excluded.quarantine_reason,
         quarantined_at=excluded.quarantined_at, expires_at=excluded.expires_at,
         monthly_cost_usd=excluded.monthly_cost_usd, tags_json=excluded.tags_json, disabled=excluded.disabled
       WHERE proxy_metadata.workspace_id = excluded.workspace_id`
    ).run(
      proxyId,
      wid,
      patch.poolId !== undefined ? patch.poolId : (existing?.pool_id as string | null) ?? null,
      patch.providerId !== undefined ? patch.providerId : (existing?.provider_id as string | null) ?? null,
      patch.proxyType ?? (existing?.proxy_type as string) ?? 'datacenter',
      Math.max(0, Math.min(100, Number(patch.reputationScore ?? existing?.reputation_score ?? 80))),
      quarantineReason,
      quarantinedAt,
      patch.expiresAt !== undefined ? patch.expiresAt : (existing?.expires_at as string | null) ?? null,
      Math.max(0, Number(patch.monthlyCostUsd ?? existing?.monthly_cost_usd ?? 0)),
      JSON.stringify(patch.tags ?? parseJson<string[]>(existing?.tags_json, [])),
      patch.disabled !== undefined ? (patch.disabled ? 1 : 0) : Number(existing?.disabled ?? 0)
    );
    notifyStateChanged();
  }

  function recordProxyCheck(entry: {
    proxyId: string;
    status: string;
    latencyMs?: number | null;
    telegramOk?: boolean;
    exitIp?: string | null;
    country?: string | null;
    reasonCode?: string | null;
  }, workspaceId?: string) {
    db.prepare(
      `INSERT INTO proxy_check_history (workspace_id, proxy_id, status, latency_ms, telegram_ok, exit_ip, country, reason_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ws(workspaceId), entry.proxyId, entry.status, entry.latencyMs ?? null,
      entry.telegramOk ? 1 : 0, entry.exitIp ?? null, entry.country ?? null, entry.reasonCode ?? null
    );
  }

  function listProxyCheckHistory(proxyId?: string, limit = 50, workspaceId?: string) {
    const wid = ws(workspaceId);
    if (proxyId) {
      return db
        .prepare('SELECT * FROM proxy_check_history WHERE workspace_id = ? AND proxy_id = ? ORDER BY id DESC LIMIT ?')
        .all(wid, proxyId, limit);
    }
    return db
      .prepare('SELECT * FROM proxy_check_history WHERE workspace_id = ? ORDER BY id DESC LIMIT ?')
      .all(wid, limit);
  }

  // ---------------- Health Policy & History ----------------
  function getHealthPolicy(workspaceId?: string): HealthPolicyConfig {
    const wid = ws(workspaceId);
    const row = db.prepare('SELECT * FROM health_policies WHERE workspace_id = ?').get(wid) as Record<string, unknown> | undefined;
    if (!row) return { ...DEFAULT_HEALTH_POLICY };
    return {
      floodWaitDeduction: Number(row.flood_wait_deduction ?? DEFAULT_HEALTH_POLICY.floodWaitDeduction),
      floodWaitCap: Number(row.flood_wait_cap ?? DEFAULT_HEALTH_POLICY.floodWaitCap),
      spamReportDeduction: Number(row.spam_report_deduction ?? DEFAULT_HEALTH_POLICY.spamReportDeduction),
      spamReportCap: Number(row.spam_report_cap ?? DEFAULT_HEALTH_POLICY.spamReportCap),
      failedCheckDeduction: Number(row.failed_check_deduction ?? DEFAULT_HEALTH_POLICY.failedCheckDeduction),
      authKeyErrorDeduction: Number(row.auth_key_error_deduction ?? DEFAULT_HEALTH_POLICY.authKeyErrorDeduction),
      cleanCheckRecovery: Number(row.clean_check_recovery ?? DEFAULT_HEALTH_POLICY.cleanCheckRecovery),
      minProportionalBudgetPct: Number(row.min_proportional_budget_pct ?? DEFAULT_HEALTH_POLICY.minProportionalBudgetPct),
      autoRewarmThreshold: Number(row.auto_rewarm_threshold ?? DEFAULT_HEALTH_POLICY.autoRewarmThreshold),
      autoStopConsecutiveErrors: Number(row.auto_stop_consecutive_errors ?? DEFAULT_HEALTH_POLICY.autoStopConsecutiveErrors),
      autoStopFloodsPerHour: Number(row.auto_stop_floods_per_hour ?? DEFAULT_HEALTH_POLICY.autoStopFloodsPerHour),
      auditIntervalHours: Number(row.audit_interval_hours ?? DEFAULT_HEALTH_POLICY.auditIntervalHours),
      bandFullMin: Number(row.band_full_min ?? DEFAULT_HEALTH_POLICY.bandFullMin ?? 80),
      bandNoBulkMin: Number(row.band_no_bulk_min ?? DEFAULT_HEALTH_POLICY.bandNoBulkMin ?? 50),
      bandNoJoinMin: Number(row.band_no_join_min ?? DEFAULT_HEALTH_POLICY.bandNoJoinMin ?? 25),
    };
  }

  function saveHealthPolicy(patch: Partial<HealthPolicyConfig>, workspaceId?: string): HealthPolicyConfig {
    const wid = ws(workspaceId);
    const cur = getHealthPolicy(wid);
    const bandFullMin = Math.max(10, Math.min(100, Number(patch.bandFullMin ?? cur.bandFullMin ?? 80)));
    const bandNoBulkMin = Math.max(5, Math.min(bandFullMin - 1, Number(patch.bandNoBulkMin ?? cur.bandNoBulkMin ?? 50)));
    const bandNoJoinMin = Math.max(1, Math.min(bandNoBulkMin - 1, Number(patch.bandNoJoinMin ?? cur.bandNoJoinMin ?? 25)));
    const next: HealthPolicyConfig = {
      floodWaitDeduction: Math.max(0, Math.min(100, Number(patch.floodWaitDeduction ?? cur.floodWaitDeduction))),
      floodWaitCap: Math.max(0, Math.min(100, Number(patch.floodWaitCap ?? cur.floodWaitCap))),
      spamReportDeduction: Math.max(0, Math.min(100, Number(patch.spamReportDeduction ?? cur.spamReportDeduction))),
      spamReportCap: Math.max(0, Math.min(100, Number(patch.spamReportCap ?? cur.spamReportCap))),
      failedCheckDeduction: Math.max(0, Math.min(100, Number(patch.failedCheckDeduction ?? cur.failedCheckDeduction))),
      authKeyErrorDeduction: Math.max(0, Math.min(100, Number(patch.authKeyErrorDeduction ?? cur.authKeyErrorDeduction))),
      cleanCheckRecovery: Math.max(0, Math.min(50, Number(patch.cleanCheckRecovery ?? cur.cleanCheckRecovery))),
      minProportionalBudgetPct: Math.max(10, Math.min(100, Number(patch.minProportionalBudgetPct ?? cur.minProportionalBudgetPct))),
      autoRewarmThreshold: Math.max(0, Math.min(95, Number(patch.autoRewarmThreshold ?? cur.autoRewarmThreshold))),
      autoStopConsecutiveErrors: Math.max(0, Math.min(100, Number(patch.autoStopConsecutiveErrors ?? cur.autoStopConsecutiveErrors))),
      autoStopFloodsPerHour: Math.max(0, Math.min(50, Number(patch.autoStopFloodsPerHour ?? cur.autoStopFloodsPerHour))),
      auditIntervalHours: Math.max(1, Math.min(72, Number(patch.auditIntervalHours ?? cur.auditIntervalHours))),
      bandFullMin,
      bandNoBulkMin,
      bandNoJoinMin,
    };
    db.prepare(
      `INSERT INTO health_policies (
        workspace_id, flood_wait_deduction, flood_wait_cap, spam_report_deduction, spam_report_cap,
        failed_check_deduction, auth_key_error_deduction, clean_check_recovery, min_proportional_budget_pct,
        auto_rewarm_threshold, auto_stop_consecutive_errors, auto_stop_floods_per_hour, audit_interval_hours,
        band_full_min, band_no_bulk_min, band_no_join_min, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(workspace_id) DO UPDATE SET
        flood_wait_deduction=excluded.flood_wait_deduction, flood_wait_cap=excluded.flood_wait_cap,
        spam_report_deduction=excluded.spam_report_deduction, spam_report_cap=excluded.spam_report_cap,
        failed_check_deduction=excluded.failed_check_deduction, auth_key_error_deduction=excluded.auth_key_error_deduction,
        clean_check_recovery=excluded.clean_check_recovery, min_proportional_budget_pct=excluded.min_proportional_budget_pct,
        auto_rewarm_threshold=excluded.auto_rewarm_threshold, auto_stop_consecutive_errors=excluded.auto_stop_consecutive_errors,
        auto_stop_floods_per_hour=excluded.auto_stop_floods_per_hour, audit_interval_hours=excluded.audit_interval_hours,
        band_full_min=excluded.band_full_min, band_no_bulk_min=excluded.band_no_bulk_min, band_no_join_min=excluded.band_no_join_min,
        updated_at=datetime('now')`
    ).run(
      wid, next.floodWaitDeduction, next.floodWaitCap, next.spamReportDeduction, next.spamReportCap,
      next.failedCheckDeduction, next.authKeyErrorDeduction, next.cleanCheckRecovery, next.minProportionalBudgetPct,
      next.autoRewarmThreshold, next.autoStopConsecutiveErrors, next.autoStopFloodsPerHour, next.auditIntervalHours,
      next.bandFullMin ?? 80, next.bandNoBulkMin ?? 50, next.bandNoJoinMin ?? 25
    );
    notifyStateChanged();
    return next;
  }

  function recordHealthHistory(entry: {
    accountId: string;
    healthScore: number;
    riskScore: number;
    circuitState: string;
    delta: number;
    reason: string;
  }, workspaceId?: string) {
    db.prepare(
      `INSERT INTO account_health_history (workspace_id, account_id, health_score, risk_score, circuit_state, delta, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(ws(workspaceId), entry.accountId, entry.healthScore, entry.riskScore, entry.circuitState, entry.delta, entry.reason);
  }

  function listHealthHistory(accountId?: string, limit = 80, workspaceId?: string) {
    const wid = ws(workspaceId);
    if (accountId) {
      return db.prepare('SELECT * FROM account_health_history WHERE workspace_id = ? AND account_id = ? ORDER BY id DESC LIMIT ?').all(wid, accountId, limit);
    }
    return db.prepare('SELECT * FROM account_health_history WHERE workspace_id = ? ORDER BY id DESC LIMIT ?').all(wid, limit);
  }

  // ---------------- Data Quality Pipeline, Segments & Suppression ----------------
  function listCleaningRuns(workspaceId?: string) {
    return db
      .prepare('SELECT id, workspace_id, mode, quality_before, quality_after, input_count, output_count, removed_bots_deleted, normalized_phones, normalized_usernames, deduplicated_count, suppressed_count, invalid_count, hot_count, warm_count, cold_count, undone, created_at, (snapshot_json IS NOT NULL) as can_undo FROM data_cleaning_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(ws(workspaceId));
  }

  function saveCleaningRun(run: {
    mode: 'dry_run' | 'applied';
    qualityBefore: number;
    qualityAfter: number;
    inputCount: number;
    outputCount: number;
    removedBotsDeleted: number;
    normalizedPhones: number;
    normalizedUsernames: number;
    deduplicatedCount: number;
    suppressedCount: number;
    invalidCount: number;
    hotCount: number;
    warmCount: number;
    coldCount: number;
    snapshotLeads?: AudienceLead[];
  }, workspaceId?: string) {
    const id = uid('clean');
    db.prepare(
      `INSERT INTO data_cleaning_runs (
        id, workspace_id, mode, quality_before, quality_after, input_count, output_count,
        removed_bots_deleted, normalized_phones, normalized_usernames, deduplicated_count,
        suppressed_count, invalid_count, hot_count, warm_count, cold_count, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, ws(workspaceId), run.mode, run.qualityBefore, run.qualityAfter, run.inputCount, run.outputCount,
      run.removedBotsDeleted, run.normalizedPhones, run.normalizedUsernames, run.deduplicatedCount,
      run.suppressedCount, run.invalidCount, run.hotCount, run.warmCount, run.coldCount,
      run.snapshotLeads ? JSON.stringify(run.snapshotLeads) : null
    );
    notifyStateChanged();
    return id;
  }

  function getCleaningSnapshot(runId: string, workspaceId?: string): AudienceLead[] | null {
    const row = db
      .prepare('SELECT snapshot_json, undone FROM data_cleaning_runs WHERE id = ? AND workspace_id = ?')
      .get(runId, ws(workspaceId)) as { snapshot_json?: string; undone?: number } | undefined;
    if (!row?.snapshot_json || row.undone) return null;
    return parseJson<AudienceLead[] | null>(row.snapshot_json, null);
  }

  function markCleaningRunUndone(runId: string, workspaceId?: string) {
    db.prepare('UPDATE data_cleaning_runs SET undone = 1 WHERE id = ? AND workspace_id = ?').run(runId, ws(workspaceId));
    notifyStateChanged();
  }

  function getCleaningRunMeta(runId: string, workspaceId?: string): { createdAt: string; undone: boolean } | null {
    const row = db
      .prepare('SELECT created_at, undone FROM data_cleaning_runs WHERE id = ? AND workspace_id = ?')
      .get(runId, ws(workspaceId)) as { created_at?: string; undone?: number } | undefined;
    if (!row) return null;
    return { createdAt: String(row.created_at ?? ''), undone: Boolean(row.undone) };
  }

  function erasePiiFromOperationsTables(
    targetType: 'username' | 'phone' | 'userId',
    targetValue: string,
    removedLeadIds: string[],
    workspaceId?: string
  ): { scrubbedSnapshots: number; scrubbedSegments: number } {
    const wid = ws(workspaceId);
    const removedSet = new Set(removedLeadIds);
    const cleanVal = targetValue.trim().replace(/^@+/, '').toLowerCase();
    const digitsOnly = targetValue.replace(/\D/g, '');
    let scrubbedSnapshots = 0;
    let scrubbedSegments = 0;

    const runs = db
      .prepare('SELECT id, snapshot_json FROM data_cleaning_runs WHERE workspace_id = ? AND snapshot_json IS NOT NULL')
      .all(wid) as Array<{ id: string; snapshot_json: string }>;
    const updRun = db.prepare('UPDATE data_cleaning_runs SET snapshot_json = ? WHERE id = ? AND workspace_id = ?');
    for (const r of runs) {
      const snap = parseJson<AudienceLead[]>(r.snapshot_json, []);
      if (!Array.isArray(snap)) continue;
      const kept = snap.filter((l) => {
        if (targetType === 'userId') return String(l.userId || '').trim() !== targetValue.trim();
        if (targetType === 'username') return (l.username || '').replace(/^@+/, '').toLowerCase() !== cleanVal;
        const lDigits = (l.phone || '').replace(/\D/g, '');
        return !(digitsOnly.length >= 7 && lDigits === digitsOnly);
      });
      if (kept.length !== snap.length) {
        scrubbedSnapshots += snap.length - kept.length;
        updRun.run(JSON.stringify(kept), r.id, wid);
      }
    }

    if (removedSet.size > 0) {
      const segs = db
        .prepare("SELECT id, lead_ids_json FROM data_segments WHERE workspace_id = ? AND segment_type = 'static'")
        .all(wid) as Array<{ id: string; lead_ids_json: string }>;
      const updSeg = db.prepare('UPDATE data_segments SET lead_ids_json = ?, cached_count = ? WHERE id = ? AND workspace_id = ?');
      for (const s of segs) {
        const ids = parseJson<string[]>(s.lead_ids_json, []);
        const kept = ids.filter((id) => !removedSet.has(id));
        if (kept.length !== ids.length) {
          scrubbedSegments += ids.length - kept.length;
          updSeg.run(JSON.stringify(kept), kept.length, s.id, wid);
        }
      }
    }
    return { scrubbedSnapshots, scrubbedSegments };
  }

  function listSegments(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM data_segments WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return {
          ...row,
          rules: parseJson(row.rules_json, {}),
          leadIds: parseJson<string[]>(row.lead_ids_json, []),
        };
      });
  }

  function upsertSegment(input: {
    id?: string;
    name: string;
    description?: string;
    segmentType?: 'dynamic' | 'static';
    rules?: Record<string, unknown>;
    leadIds?: string[];
    cachedCount?: number;
    legalBasis?: string;
    sourceLabel?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('seg');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO data_segments (id, workspace_id, name, description, segment_type, rules_json, lead_ids_json, cached_count, legal_basis, source_label, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, description=excluded.description, segment_type=excluded.segment_type,
         rules_json=excluded.rules_json, lead_ids_json=excluded.lead_ids_json, cached_count=excluded.cached_count,
         legal_basis=excluded.legal_basis, source_label=excluded.source_label, updated_at=datetime('now')
       WHERE data_segments.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.name.trim(), input.description ?? '', input.segmentType ?? 'dynamic',
      JSON.stringify(input.rules ?? {}), JSON.stringify(input.leadIds ?? []),
      Number(input.cachedCount ?? input.leadIds?.length ?? 0),
      input.legalBasis ?? 'legitimate_interest', input.sourceLabel ?? ''
    );
    notifyStateChanged();
    return id;
  }

  function deleteSegment(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM data_segments WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function listSuppressionEntries(workspaceId?: string, scope?: 'global' | 'adder' | 'adder_only' | 'dm') {
    const wid = ws(workspaceId);
    if (scope) {
      return db
        .prepare('SELECT * FROM suppression_entries WHERE workspace_id = ? AND scope = ? ORDER BY created_at DESC')
        .all(wid, scope);
    }
    return db
      .prepare('SELECT * FROM suppression_entries WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(wid);
  }

  function addSuppressionEntry(entry: {
    matchType: 'username' | 'phone' | 'userId' | 'keyword';
    matchValue: string;
    reason?: string;
    consentSource?: string;
    legalBasis?: string;
    notes?: string;
    scope?: 'global' | 'adder' | 'adder_only' | 'dm';
    addedBy?: 'manual' | 'auto';
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const val = entry.matchValue.trim();
    const scope = entry.scope ?? 'global';
    const addedBy = entry.addedBy ?? 'manual';
    const existing = db
      .prepare(
        `SELECT id FROM suppression_entries
         WHERE workspace_id = ? AND LOWER(match_value) = LOWER(?) AND scope = ?
         LIMIT 1`
      )
      .get(wid, val, scope) as { id?: string } | undefined;
    if (existing?.id) return String(existing.id);

    const id = uid('sup');
    db.prepare(
      `INSERT INTO suppression_entries (id, workspace_id, match_type, match_value, reason, consent_source, legal_basis, notes, scope, added_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, wid, entry.matchType, val,
      entry.reason ?? 'opt_out', entry.consentSource ?? '', entry.legalBasis ?? '', entry.notes ?? '', scope, addedBy
    );
    // Keep unified blacklist table synchronized (Decision #2)
    try {
      db.prepare(
        `INSERT OR REPLACE INTO blacklist (id, type, value, reason, workspace_id, scope, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(`supp-${id}`, entry.matchType, val, entry.reason ?? 'opt_out', wid, scope, addedBy, new Date().toISOString());
    } catch {
      // Safe fallback if blacklist lacks optional columns in isolated tests
    }
    notifyStateChanged();
    return id;
  }

  function deleteSuppressionEntry(id: string, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare('DELETE FROM suppression_entries WHERE id = ? AND workspace_id = ?').run(id, wid);
    try {
      db.prepare('DELETE FROM blacklist WHERE id = ? AND workspace_id = ?').run(`supp-${id}`, wid);
    } catch {
      // ignore
    }
    notifyStateChanged();
  }

  // ---------------- Growth: Destinations, Invite Links, Join Requests ----------------
  function listDestinations(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM destinations WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, tags: parseJson<string[]>(row.tags_json, []) };
      });
  }

  function upsertDestination(input: {
    id?: string;
    title: string;
    handle?: string;
    chatType: DestinationChatType;
    memberCount?: number;
    dailyGrowth?: number;
    growth7d?: number;
    canAddMembers?: boolean;
    canPost?: boolean;
    status?: string;
    rotateAfterMembers?: number;
    ownerAccountId?: string | null;
    tags?: string[];
    complianceAck?: boolean;
    notes?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('dest');
    const wid = ws(workspaceId);
    const cap = getDestinationCapacityLimit(input.chatType);
    db.prepare(
      `INSERT INTO destinations (
        id, workspace_id, title, handle, chat_type, member_count, capacity_limit, daily_growth, growth_7d,
        can_add_members, can_post, status, rotate_after_members, owner_account_id, tags_json, compliance_ack, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title, handle=excluded.handle, chat_type=excluded.chat_type,
        member_count=excluded.member_count, capacity_limit=excluded.capacity_limit,
        daily_growth=excluded.daily_growth, growth_7d=excluded.growth_7d,
        can_add_members=excluded.can_add_members, can_post=excluded.can_post, status=excluded.status,
        rotate_after_members=excluded.rotate_after_members, owner_account_id=excluded.owner_account_id,
        tags_json=excluded.tags_json, compliance_ack=excluded.compliance_ack, notes=excluded.notes, updated_at=datetime('now')
      WHERE destinations.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.title.trim(), (input.handle ?? '').trim(), input.chatType,
      Math.max(0, Number(input.memberCount ?? 0)), cap.totalMembersCap,
      Number(input.dailyGrowth ?? 0), Number(input.growth7d ?? 0),
      input.canAddMembers === false ? 0 : 1, input.canPost === false ? 0 : 1,
      input.status ?? 'active', Math.max(0, Number(input.rotateAfterMembers ?? 0)),
      input.ownerAccountId ?? null, JSON.stringify(input.tags ?? []),
      input.complianceAck ? 1 : 0, input.notes ?? ''
    );
    notifyStateChanged();
    return id;
  }

  function deleteDestination(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM destinations WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function listInviteLinks(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM invite_links WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId));
  }

  function upsertInviteLink(input: {
    id?: string;
    destinationId?: string | null;
    label: string;
    url: string;
    sourceTag?: string;
    memberLimit?: number;
    expiresAt?: string | null;
    requiresApproval?: boolean;
    joinsCount?: number;
    requestsCount?: number;
    approvedCount?: number;
    rejectedCount?: number;
    status?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('inv');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO invite_links (
        id, workspace_id, destination_id, label, url, source_tag, member_limit, expires_at,
        requires_approval, joins_count, requests_count, approved_count, rejected_count, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        destination_id=excluded.destination_id, label=excluded.label, url=excluded.url,
        source_tag=excluded.source_tag, member_limit=excluded.member_limit, expires_at=excluded.expires_at,
        requires_approval=excluded.requires_approval, joins_count=excluded.joins_count,
        requests_count=excluded.requests_count, approved_count=excluded.approved_count,
        rejected_count=excluded.rejected_count, status=excluded.status
      WHERE invite_links.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.destinationId ?? null, input.label.trim(), input.url.trim(),
      input.sourceTag ?? '', Math.max(0, Math.min(99999, Number(input.memberLimit ?? 0))),
      input.expiresAt ?? null, input.requiresApproval ? 1 : 0,
      Math.max(0, Number(input.joinsCount ?? 0)), Math.max(0, Number(input.requestsCount ?? 0)),
      Math.max(0, Number(input.approvedCount ?? 0)), Math.max(0, Number(input.rejectedCount ?? 0)),
      input.status ?? 'active'
    );
    notifyStateChanged();
    return id;
  }

  function deleteInviteLink(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM invite_links WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function listJoinRequests(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM join_requests WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId));
  }

  function addJoinRequest(input: {
    destinationId?: string | null;
    inviteLinkId?: string | null;
    applicantName: string;
    applicantUsername?: string;
    hasAvatar?: boolean;
    applicantBio?: string;
  }, workspaceId?: string) {
    const id = uid('jreq');
    db.prepare(
      `INSERT INTO join_requests (id, workspace_id, destination_id, invite_link_id, applicant_name, applicant_username, has_avatar, applicant_bio)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, ws(workspaceId), input.destinationId ?? null, input.inviteLinkId ?? null,
      input.applicantName.trim(), input.applicantUsername ?? '', input.hasAvatar ? 1 : 0, input.applicantBio ?? ''
    );
    notifyStateChanged();
    return id;
  }

  function decideJoinRequest(id: string, status: 'approved' | 'rejected', reason = '', workspaceId?: string) {
    db.prepare(
      `UPDATE join_requests SET status = ?, decision_reason = ?, decided_at = datetime('now') WHERE id = ? AND workspace_id = ?`
    ).run(status, reason, id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- Messaging Templates & Auto-Responder Rules ----------------
  function listMessageTemplates(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM message_templates WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, variables: parseJson<string[]>(row.variables_json, []) };
      });
  }

  function upsertMessageTemplate(input: {
    id?: string;
    name: string;
    category: string;
    body: string;
    variables?: string[];
    notes?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('tpl');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO message_templates (id, workspace_id, name, category, body, variables_json, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, category=excluded.category, body=excluded.body,
         variables_json=excluded.variables_json, notes=excluded.notes, updated_at=datetime('now')
       WHERE message_templates.workspace_id = excluded.workspace_id`
    ).run(id, wid, input.name.trim(), input.category, input.body, JSON.stringify(input.variables ?? []), input.notes ?? '');
    notifyStateChanged();
    return id;
  }

  function deleteMessageTemplate(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM message_templates WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function listAutoResponderRules(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM auto_responder_rules WHERE workspace_id = ? ORDER BY priority DESC, created_at DESC')
      .all(ws(workspaceId));
  }

  function upsertAutoResponderRule(input: {
    id?: string;
    name: string;
    matchMode: 'contains' | 'exact' | 'regex' | 'any';
    pattern: string;
    action: 'auto_reply' | 'draft' | 'handoff_human' | 'opt_out';
    responseText?: string;
    businessHoursOnly?: boolean;
    priority?: number;
    enabled?: boolean;
  }, workspaceId?: string) {
    const id = input.id || uid('arule');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO auto_responder_rules (id, workspace_id, name, match_mode, pattern, action, response_text, business_hours_only, priority, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, match_mode=excluded.match_mode, pattern=excluded.pattern,
         action=excluded.action, response_text=excluded.response_text, business_hours_only=excluded.business_hours_only,
         priority=excluded.priority, enabled=excluded.enabled
       WHERE auto_responder_rules.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.name.trim(), input.matchMode, input.pattern, input.action,
      input.responseText ?? '', input.businessHoursOnly ? 1 : 0,
      Number(input.priority ?? 10), input.enabled === false ? 0 : 1
    );
    notifyStateChanged();
    return id;
  }

  function deleteAutoResponderRule(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM auto_responder_rules WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function toggleAutoResponderRule(id: string, enabled: boolean, workspaceId?: string) {
    const r = db
      .prepare('UPDATE auto_responder_rules SET enabled = ? WHERE id = ? AND workspace_id = ?')
      .run(enabled ? 1 : 0, id, ws(workspaceId));
    notifyStateChanged();
    return Number(r.changes ?? 0) > 0;
  }

  function incrementMessageTemplateUsage(id: string, workspaceId?: string) {
    db.prepare(`UPDATE message_templates SET usage_count = usage_count + 1, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?`).run(
      id,
      ws(workspaceId)
    );
  }

  function getChannelReputationByHandle(handle: string, workspaceId?: string) {
    const clean = (handle || '').trim().toLowerCase().replace(/^@+/, '');
    if (!clean) return undefined;
    return db
      .prepare(
        `SELECT * FROM channel_reputation
         WHERE workspace_id = ? AND LOWER(REPLACE(channel_handle, '@', '')) = ?
         LIMIT 1`
      )
      .get(ws(workspaceId), clean) as Record<string, unknown> | undefined;
  }

  function getCrmThreadMetaById(threadId: string, workspaceId?: string) {
    const row = db
      .prepare('SELECT * FROM crm_thread_meta WHERE thread_id = ? AND workspace_id = ?')
      .get(threadId, ws(workspaceId)) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      ...row,
      tags: parseJson<string[]>(row.tags_json, []),
      customFields: parseJson<Record<string, string>>(row.custom_fields_json, {}),
    };
  }

  // ---------------- Publishing: Forwarder Links & Interceptor Rules ----------------
  function listForwarderLinks(workspaceId?: string) {
    return db.prepare('SELECT * FROM forwarder_links WHERE workspace_id = ? ORDER BY id DESC').all(ws(workspaceId));
  }

  function upsertForwarderLink(input: {
    id?: number;
    sourcePeer: string;
    targetPeer: string;
    mode?: string;
    replaceText?: string;
    accountId?: string | null;
    enabled?: boolean;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    if (input.id) {
      db.prepare(
        `UPDATE forwarder_links SET source_peer=?, target_peer=?, mode=?, replace_text=?, account_id=?, enabled=? WHERE id=? AND workspace_id=?`
      ).run(
        input.sourcePeer.trim(), input.targetPeer.trim(), input.mode ?? 'copy',
        input.replaceText ?? '', input.accountId ?? null, input.enabled === false ? 0 : 1, input.id, wid
      );
      notifyStateChanged();
      return input.id;
    }
    const r = db
      .prepare(
        `INSERT INTO forwarder_links (workspace_id, source_peer, target_peer, mode, replace_text, account_id, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        wid, input.sourcePeer.trim(), input.targetPeer.trim(), input.mode ?? 'copy',
        input.replaceText ?? '', input.accountId ?? null, input.enabled === false ? 0 : 1
      );
    notifyStateChanged();
    return Number(r.lastInsertRowid);
  }

  function deleteForwarderLink(id: number, workspaceId?: string) {
    db.prepare('DELETE FROM forwarder_links WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function listInterceptorRules(workspaceId?: string) {
    return db.prepare('SELECT * FROM interceptor_rules WHERE workspace_id = ? ORDER BY id DESC').all(ws(workspaceId));
  }

  function upsertInterceptorRule(input: {
    id?: number;
    sourcePeer: string;
    keywordsCsv?: string;
    excludeCsv?: string;
    action?: string;
    targetPeer?: string;
    enabled?: boolean;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    if (input.id) {
      db.prepare(
        `UPDATE interceptor_rules SET source_peer=?, keywords_csv=?, exclude_csv=?, action=?, target_peer=?, enabled=? WHERE id=? AND workspace_id=?`
      ).run(
        input.sourcePeer.trim(), input.keywordsCsv ?? '', input.excludeCsv ?? '',
        input.action ?? 'forward', input.targetPeer ?? '', input.enabled === false ? 0 : 1, input.id, wid
      );
      notifyStateChanged();
      return input.id;
    }
    const r = db
      .prepare(
        `INSERT INTO interceptor_rules (workspace_id, source_peer, keywords_csv, exclude_csv, action, target_peer, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        wid, input.sourcePeer.trim(), input.keywordsCsv ?? '', input.excludeCsv ?? '',
        input.action ?? 'forward', input.targetPeer ?? '', input.enabled === false ? 0 : 1
      );
    notifyStateChanged();
    return Number(r.lastInsertRowid);
  }

  function deleteInterceptorRule(id: number, workspaceId?: string) {
    db.prepare('DELETE FROM interceptor_rules WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- Engagement: Channel Reputation ----------------
  function listChannelReputation(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM channel_reputation WHERE workspace_id = ? ORDER BY deleted_count DESC, posted_count DESC')
      .all(ws(workspaceId));
  }

  function upsertChannelReputation(input: {
    id?: string;
    channelHandle: string;
    channelTitle?: string;
    postedCount?: number;
    deletedCount?: number;
    failedCount?: number;
    repliesCount?: number;
    autoBlacklistThreshold?: number;
    rulesNote?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('crep');
    const wid = ws(workspaceId);
    const deleted = Math.max(0, Number(input.deletedCount ?? 0));
    const threshold = Math.max(1, Number(input.autoBlacklistThreshold ?? 3));
    const status = deleted >= threshold ? 'blacklisted' : 'active';
    db.prepare(
      `INSERT INTO channel_reputation (id, workspace_id, channel_handle, channel_title, posted_count, deleted_count, failed_count, replies_count, auto_blacklist_threshold, rules_note, status, last_event_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         channel_handle=excluded.channel_handle, channel_title=excluded.channel_title,
         posted_count=excluded.posted_count, deleted_count=excluded.deleted_count,
         failed_count=excluded.failed_count, replies_count=excluded.replies_count,
         auto_blacklist_threshold=excluded.auto_blacklist_threshold, rules_note=excluded.rules_note,
         status=excluded.status, last_event_at=datetime('now')
       WHERE channel_reputation.workspace_id = excluded.workspace_id`
    ).run(
      id, wid, input.channelHandle.trim(), input.channelTitle ?? '',
      Math.max(0, Number(input.postedCount ?? 0)), deleted,
      Math.max(0, Number(input.failedCount ?? 0)), Math.max(0, Number(input.repliesCount ?? 0)),
      threshold, input.rulesNote ?? '', status
    );
    notifyStateChanged();
    return { id, autoBlacklisted: status === 'blacklisted' };
  }

  function deleteChannelReputation(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM channel_reputation WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- Workflow Chains ----------------
  function listWorkflowChains(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM workflow_chains WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, steps: parseJson<Array<Record<string, unknown>>>(row.steps_json, []) };
      });
  }

  function upsertWorkflowChain(input: {
    id?: string;
    name: string;
    description?: string;
    triggerType?: string;
    steps: Array<Record<string, unknown>>;
    status?: string;
  }, workspaceId?: string) {
    const id = input.id || uid('wf');
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO workflow_chains (id, workspace_id, name, description, trigger_type, steps_json, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, description=excluded.description, trigger_type=excluded.trigger_type,
         steps_json=excluded.steps_json, status=excluded.status, updated_at=datetime('now')
       WHERE workflow_chains.workspace_id = excluded.workspace_id`
    ).run(id, wid, input.name.trim(), input.description ?? '', input.triggerType ?? 'manual', JSON.stringify(input.steps ?? []), input.status ?? 'active');
    notifyStateChanged();
    return id;
  }

  function recordWorkflowRun(id: string, summary: string, workspaceId?: string) {
    db.prepare(
      `UPDATE workflow_chains SET run_count = run_count + 1, last_run_at = datetime('now'), last_summary = ?, status = 'completed' WHERE id = ? AND workspace_id = ?`
    ).run(summary, id, ws(workspaceId));
    notifyStateChanged();
  }

  function deleteWorkflowChain(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM workflow_chains WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- CRM Thread Meta ----------------
  function listCrmThreadMeta(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM crm_thread_meta WHERE workspace_id = ?')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return {
          ...row,
          tags: parseJson<string[]>(row.tags_json, []),
          customFields: parseJson<Record<string, string>>(row.custom_fields_json, {}),
        };
      });
  }

  function upsertCrmThreadMeta(threadId: string, patch: {
    dealStage?: string;
    dealValue?: number;
    assigneeId?: string | null;
    assigneeName?: string | null;
    inboxState?: string;
    snoozeUntil?: string | null;
    sourceCampaign?: string;
    tags?: string[];
    customFields?: Record<string, string>;
    slaMinutes?: number;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const cur = db.prepare('SELECT * FROM crm_thread_meta WHERE thread_id = ? AND workspace_id = ?').get(threadId, wid) as Record<string, unknown> | undefined;
    db.prepare(
      `INSERT INTO crm_thread_meta (thread_id, workspace_id, deal_stage, deal_value, assignee_id, assignee_name, inbox_state, snooze_until, source_campaign, tags_json, custom_fields_json, sla_minutes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(thread_id) DO UPDATE SET
         deal_stage=excluded.deal_stage, deal_value=excluded.deal_value, assignee_id=excluded.assignee_id,
         assignee_name=excluded.assignee_name, inbox_state=excluded.inbox_state, snooze_until=excluded.snooze_until,
         source_campaign=excluded.source_campaign, tags_json=excluded.tags_json,
         custom_fields_json=excluded.custom_fields_json, sla_minutes=excluded.sla_minutes, updated_at=datetime('now')
       WHERE crm_thread_meta.workspace_id = excluded.workspace_id`
    ).run(
      threadId, wid,
      patch.dealStage ?? (cur?.deal_stage as string) ?? 'new',
      Number(patch.dealValue ?? cur?.deal_value ?? 0),
      patch.assigneeId !== undefined ? patch.assigneeId : (cur?.assignee_id as string | null) ?? null,
      patch.assigneeName !== undefined ? patch.assigneeName : (cur?.assignee_name as string | null) ?? null,
      patch.inboxState ?? (cur?.inbox_state as string) ?? 'open',
      patch.snoozeUntil !== undefined ? patch.snoozeUntil : (cur?.snooze_until as string | null) ?? null,
      patch.sourceCampaign ?? (cur?.source_campaign as string) ?? '',
      JSON.stringify(patch.tags ?? parseJson<string[]>(cur?.tags_json, [])),
      JSON.stringify(patch.customFields ?? parseJson<Record<string, string>>(cur?.custom_fields_json, {})),
      Math.max(5, Number(patch.slaMinutes ?? cur?.sla_minutes ?? 60))
    );
    notifyStateChanged();
  }

  // ---------------- Operational Alerts ----------------
  function listOperationalAlerts(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM operational_alerts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(ws(workspaceId));
  }

  function createOperationalAlert(input: {
    severity: 'info' | 'warning' | 'critical';
    category: string;
    title: string;
    message: string;
    entityType?: string;
    entityId?: string;
  }, workspaceId?: string) {
    const id = uid('alert');
    db.prepare(
      `INSERT INTO operational_alerts (id, workspace_id, severity, category, title, message, entity_type, entity_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, ws(workspaceId), input.severity, input.category, input.title, input.message, input.entityType ?? null, input.entityId ?? null);
    notifyStateChanged();
    return id;
  }

  function updateOperationalAlertStatus(id: string, status: 'open' | 'acknowledged' | 'snoozed' | 'resolved', snoozeUntil?: string | null, workspaceId?: string) {
    db.prepare(
      `UPDATE operational_alerts SET status = ?, snooze_until = ?, resolved_at = CASE WHEN ? = 'resolved' THEN datetime('now') ELSE resolved_at END WHERE id = ? AND workspace_id = ?`
    ).run(status, snoozeUntil ?? null, status, id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- Scoped Platform API Keys (hash-only storage) ----------------
  function listPlatformApiKeys(workspaceId?: string) {
    return db
      .prepare('SELECT id, workspace_id, name, key_prefix, scopes_json, expires_at, last_used_at, revoked, created_at FROM platform_api_keys WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, scopes: parseJson<string[]>(row.scopes_json, []) };
      });
  }

  function createPlatformApiKey(input: { name: string; scopes: string[]; expiresAt?: string | null }, workspaceId?: string) {
    const id = uid('pkey');
    const rawKey = `ak_${crypto.randomBytes(24).toString('hex')}`;
    const prefix = rawKey.slice(0, 11);
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    db.prepare(
      `INSERT INTO platform_api_keys (id, workspace_id, name, key_prefix, key_hash, scopes_json, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, ws(workspaceId), input.name.trim(), prefix, keyHash, JSON.stringify(input.scopes ?? ['read:state']), input.expiresAt ?? null);
    notifyStateChanged();
    return { id, prefix, rawKey };
  }

  function revokePlatformApiKey(id: string, workspaceId?: string) {
    db.prepare('UPDATE platform_api_keys SET revoked = 1 WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  // ---------------- Signed Webhooks (max 10 per workspace) ----------------
  function listWebhookEndpoints(workspaceId?: string) {
    return db
      .prepare('SELECT id, workspace_id, name, url, events_json, enabled, failure_count, last_status, last_delivery_at, last_error, created_at FROM webhook_endpoints WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, events: parseJson<string[]>(row.events_json, ['*']) };
      });
  }

  function createWebhookEndpoint(input: { name: string; url: string; events: string[]; enabled?: boolean }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const ent = resolveWorkspaceEntitlements('private_unlimited');
    const countRow = db.prepare('SELECT COUNT(*) as c FROM webhook_endpoints WHERE workspace_id = ?').get(wid) as { c: number };
    if (countRow.c >= ent.maxWebhooks) {
      throw new Error(`تم بلوغ الحد الأقصى لنقاط Webhook (${ent.maxWebhooks} نقاط لكل مساحة عمل).`);
    }
    const id = uid('wh');
    const secret = crypto.randomBytes(24).toString('hex');
    db.prepare(
      `INSERT INTO webhook_endpoints (id, workspace_id, name, url, secret, events_json, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, wid, input.name.trim(), input.url.trim(), sealSecret(secret), JSON.stringify(input.events ?? ['*']), input.enabled === false ? 0 : 1);
    notifyStateChanged();
    return { id, signingSecretPreview: `${secret.slice(0, 8)}...`, signingSecret: secret };
  }

  function deleteWebhookEndpoint(id: string, workspaceId?: string) {
    db.prepare('DELETE FROM webhook_endpoints WHERE id = ? AND workspace_id = ?').run(id, ws(workspaceId));
    notifyStateChanged();
  }

  function signWebhookPayload(
    endpointId: string,
    payload: Record<string, unknown>,
    workspaceId?: string
  ): { url: string; signature: string; body: string; timestamp: string } | null {
    const row = db
      .prepare('SELECT url, secret FROM webhook_endpoints WHERE id = ? AND workspace_id = ?')
      .get(endpointId, ws(workspaceId)) as { url: string; secret: string } | undefined;
    if (!row) return null;
    const secret = unsealSecret(row.secret);
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return { url: row.url, signature, body, timestamp };
  }

  function recordWebhookDelivery(entry: {
    endpointId: string;
    eventType: string;
    payloadJson: string;
    signature: string;
    httpStatus: number | null;
    ok: boolean;
    errorMessage?: string | null;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO webhook_deliveries (workspace_id, endpoint_id, event_type, payload_json, signature, http_status, ok, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(wid, entry.endpointId, entry.eventType, entry.payloadJson, entry.signature, entry.httpStatus, entry.ok ? 1 : 0, entry.errorMessage ?? null);
    db.prepare(
      `UPDATE webhook_endpoints SET last_status=?, last_delivery_at=datetime('now'), last_error=?, failure_count=CASE WHEN ?=1 THEN 0 ELSE failure_count + 1 END WHERE id=? AND workspace_id=?`
    ).run(entry.httpStatus, entry.ok ? null : (entry.errorMessage ?? 'Delivery failed'), entry.ok ? 1 : 0, entry.endpointId, wid);
    notifyStateChanged();
  }

  function listWebhookDeliveries(limit = 40, workspaceId?: string) {
    return db
      .prepare('SELECT * FROM webhook_deliveries WHERE workspace_id = ? ORDER BY id DESC LIMIT ?')
      .all(ws(workspaceId), limit);
  }

  // ---------------- Cost & ROI, Erasure Log, Saved Reports & Extra Helpers ----------------
  function getCostSettings(workspaceId?: string) {
    const wid = ws(workspaceId);
    const row = db.prepare('SELECT * FROM cost_ledger_settings WHERE workspace_id = ?').get(wid) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        workspace_id: wid,
        accounts_cost_usd: 0,
        proxies_cost_usd: 0,
        ai_budget_usd: 0,
        other_cost_usd: 0,
        monthly_budget_cap_usd: 0,
      };
    }
    return row;
  }

  function saveCostSettings(input: {
    accountsCostUsd?: number;
    proxiesCostUsd?: number;
    aiBudgetUsd?: number;
    otherCostUsd?: number;
    monthlyBudgetCapUsd?: number;
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const cur = getCostSettings(wid) as Record<string, number>;
    db.prepare(
      `INSERT INTO cost_ledger_settings (workspace_id, accounts_cost_usd, proxies_cost_usd, ai_budget_usd, other_cost_usd, monthly_budget_cap_usd, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(workspace_id) DO UPDATE SET
         accounts_cost_usd=excluded.accounts_cost_usd,
         proxies_cost_usd=excluded.proxies_cost_usd,
         ai_budget_usd=excluded.ai_budget_usd,
         other_cost_usd=excluded.other_cost_usd,
         monthly_budget_cap_usd=excluded.monthly_budget_cap_usd,
         updated_at=datetime('now')`
    ).run(
      wid,
      Math.max(0, Number(input.accountsCostUsd ?? cur.accounts_cost_usd ?? 0)),
      Math.max(0, Number(input.proxiesCostUsd ?? cur.proxies_cost_usd ?? 0)),
      Math.max(0, Number(input.aiBudgetUsd ?? cur.ai_budget_usd ?? 0)),
      Math.max(0, Number(input.otherCostUsd ?? cur.other_cost_usd ?? 0)),
      Math.max(0, Number(input.monthlyBudgetCapUsd ?? cur.monthly_budget_cap_usd ?? 0))
    );
    notifyStateChanged();
    return getCostSettings(wid);
  }

  function recordErasureRequest(entry: { targetType: string; targetValue: string; removedLeadsCount: number; reason?: string }, workspaceId?: string) {
    const id = uid('erase');
    db.prepare(
      `INSERT INTO right_to_erasure_log (id, workspace_id, target_type, target_value, removed_leads_count, reason)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, ws(workspaceId), entry.targetType, entry.targetValue, entry.removedLeadsCount, entry.reason ?? 'right_to_erasure');
    notifyStateChanged();
    return id;
  }

  function listErasureLog(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM right_to_erasure_log WHERE workspace_id = ? ORDER BY processed_at DESC LIMIT 100')
      .all(ws(workspaceId));
  }

  function saveGeneratedReport(entry: { preset: string; titleAr: string; payload: Record<string, unknown> }, workspaceId?: string) {
    const id = uid('rpt');
    db.prepare(
      `INSERT INTO saved_reports (id, workspace_id, preset, title_ar, payload_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, ws(workspaceId), entry.preset, entry.titleAr, JSON.stringify(entry.payload));
    notifyStateChanged();
    return id;
  }

  function listSavedReports(workspaceId?: string) {
    return db
      .prepare('SELECT * FROM saved_reports WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return { ...row, payload: parseJson<Record<string, unknown>>(row.payload_json, {}) };
      });
  }

  function updateInviteLinkStats(
    id: string,
    stats: { joinsCount?: number; requestsCount?: number; approvedCount?: number; rejectedCount?: number; status?: string },
    workspaceId?: string
  ) {
    const wid = ws(workspaceId);
    const cur = db.prepare('SELECT * FROM invite_links WHERE id = ? AND workspace_id = ?').get(id, wid) as Record<string, unknown> | undefined;
    if (!cur) return false;
    db.prepare(
      `UPDATE invite_links SET joins_count=?, requests_count=?, approved_count=?, rejected_count=?, status=?
       WHERE id=? AND workspace_id=?`
    ).run(
      Math.max(0, Number(stats.joinsCount ?? cur.joins_count ?? 0)),
      Math.max(0, Number(stats.requestsCount ?? cur.requests_count ?? 0)),
      Math.max(0, Number(stats.approvedCount ?? cur.approved_count ?? 0)),
      Math.max(0, Number(stats.rejectedCount ?? cur.rejected_count ?? 0)),
      stats.status ?? String(cur.status ?? 'active'),
      id,
      wid
    );
    notifyStateChanged();
    return true;
  }

  function toggleForwarderLink(id: number, enabled: boolean, workspaceId?: string) {
    db.prepare('UPDATE forwarder_links SET enabled = ? WHERE id = ? AND workspace_id = ?').run(enabled ? 1 : 0, id, ws(workspaceId));
    notifyStateChanged();
  }

  function toggleInterceptorRule(id: number, enabled: boolean, workspaceId?: string) {
    db.prepare('UPDATE interceptor_rules SET enabled = ? WHERE id = ? AND workspace_id = ?').run(enabled ? 1 : 0, id, ws(workspaceId));
    notifyStateChanged();
  }

  function bumpChannelReputation(id: string, delta: { posted?: number; deleted?: number; failed?: number; replies?: number }, workspaceId?: string) {
    const wid = ws(workspaceId);
    const cur = db.prepare('SELECT * FROM channel_reputation WHERE id = ? AND workspace_id = ?').get(id, wid) as Record<string, unknown> | undefined;
    if (!cur) return null;
    const posted = Math.max(0, Number(cur.posted_count ?? 0) + Number(delta.posted ?? 0));
    const deleted = Math.max(0, Number(cur.deleted_count ?? 0) + Number(delta.deleted ?? 0));
    const failed = Math.max(0, Number(cur.failed_count ?? 0) + Number(delta.failed ?? 0));
    const replies = Math.max(0, Number(cur.replies_count ?? 0) + Number(delta.replies ?? 0));
    const threshold = Number(cur.auto_blacklist_threshold ?? 3);
    const autoBlacklisted = deleted >= threshold;
    const status = autoBlacklisted ? 'blacklisted' : 'active';
    db.prepare(
      `UPDATE channel_reputation SET posted_count=?, deleted_count=?, failed_count=?, replies_count=?, status=?, last_event_at=datetime('now')
       WHERE id=? AND workspace_id=?`
    ).run(posted, deleted, failed, replies, status, id, wid);
    notifyStateChanged();
    return { autoBlacklisted, channelHandle: String(cur.channel_handle ?? ''), deleted, threshold };
  }

  // ---------------- Phase 2 Runtime Helpers: API Keys, Webhooks, Notifications, Retention ----------------
  function verifyPlatformApiKey(rawKey: string): { id: string; workspaceId: string; name: string; scopes: string[] } | null {
    const clean = (rawKey || '').trim();
    if (!clean.startsWith('ak_')) return null;
    const keyHash = crypto.createHash('sha256').update(clean).digest('hex');
    const row = db
      .prepare('SELECT id, workspace_id, name, scopes_json, expires_at, revoked FROM platform_api_keys WHERE key_hash = ? LIMIT 1')
      .get(keyHash) as { id: string; workspace_id: string; name: string; scopes_json: string; expires_at: string | null; revoked: number } | undefined;
    if (!row || row.revoked) return null;
    if (row.expires_at) {
      const exp = Date.parse(row.expires_at);
      if (Number.isFinite(exp) && exp < Date.now()) return null;
    }
    db.prepare(`UPDATE platform_api_keys SET last_used_at = datetime('now') WHERE id = ?`).run(row.id);
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      scopes: parseJson<string[]>(row.scopes_json, ['read:state']),
    };
  }

  function listEnabledWebhookEndpointsForEvent(_eventType: string, workspaceId?: string) {
    return db
      .prepare('SELECT id, url, events_json FROM webhook_endpoints WHERE workspace_id = ? AND enabled = 1')
      .all(ws(workspaceId))
      .map((r: unknown) => {
        const row = r as Record<string, unknown>;
        return {
          id: String(row.id),
          url: String(row.url),
          events: parseJson<string[]>(row.events_json, ['*']),
        };
      });
  }

  function getNotificationSettings(workspaceId?: string) {
    const wid = ws(workspaceId);
    const row = db
      .prepare('SELECT * FROM external_notification_settings WHERE workspace_id = ?')
      .get(wid) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        workspaceId: wid,
        telegramEnabled: false,
        telegramBotTokenMasked: '',
        telegramChatId: '',
        minSeverity: 'warning' as 'info' | 'warning' | 'critical',
        autoBackupEnabled: true,
        autoBackupIntervalHours: 24,
        lastAutoBackupAt: null as string | null,
        retentionDays: 90,
        lastRetentionPruneAt: null as string | null,
        autoGraduateWarming: true,
        autoPollForwarders: false,
      };
    }
    const sealed = String(row.telegram_bot_token_sealed ?? '');
    const unsealed = sealed ? unsealSecret(sealed) : '';
    const masked = unsealed ? `${unsealed.slice(0, 6)}••••${unsealed.slice(-4)}` : '';
    const sev = String(row.min_severity ?? 'warning');
    return {
      workspaceId: wid,
      telegramEnabled: Boolean(row.telegram_enabled),
      telegramBotTokenMasked: masked,
      telegramChatId: String(row.telegram_chat_id ?? ''),
      minSeverity: (sev === 'info' || sev === 'critical' ? sev : 'warning') as 'info' | 'warning' | 'critical',
      autoBackupEnabled: Boolean(row.auto_backup_enabled),
      autoBackupIntervalHours: Math.max(1, Number(row.auto_backup_interval_hours ?? 24)),
      lastAutoBackupAt: row.last_auto_backup_at ? String(row.last_auto_backup_at) : null,
      retentionDays: Math.max(7, Math.min(3650, Number(row.retention_days ?? 90))),
      lastRetentionPruneAt: row.last_retention_prune_at ? String(row.last_retention_prune_at) : null,
      autoGraduateWarming: row.auto_graduate_warming === undefined ? true : Boolean(row.auto_graduate_warming),
      autoPollForwarders: Boolean(row.auto_poll_forwarders),
    };
  }

  function getUnsealedNotificationBotToken(workspaceId?: string): string {
    const row = db
      .prepare('SELECT telegram_bot_token_sealed FROM external_notification_settings WHERE workspace_id = ?')
      .get(ws(workspaceId)) as { telegram_bot_token_sealed?: string } | undefined;
    if (!row?.telegram_bot_token_sealed) return '';
    try {
      return unsealSecret(row.telegram_bot_token_sealed);
    } catch {
      return '';
    }
  }

  function saveNotificationSettings(
    patch: {
      telegramEnabled?: boolean;
      telegramBotToken?: string;
      clearTelegramBotToken?: boolean;
      telegramChatId?: string;
      minSeverity?: 'info' | 'warning' | 'critical';
      autoBackupEnabled?: boolean;
      autoBackupIntervalHours?: number;
      retentionDays?: number;
      autoGraduateWarming?: boolean;
      autoPollForwarders?: boolean;
    },
    workspaceId?: string
  ) {
    const wid = ws(workspaceId);
    const cur = getNotificationSettings(wid);
    const existingRow = db
      .prepare('SELECT telegram_bot_token_sealed FROM external_notification_settings WHERE workspace_id = ?')
      .get(wid) as { telegram_bot_token_sealed?: string | null } | undefined;
    let nextTokenSealed: string | null = existingRow?.telegram_bot_token_sealed ?? null;
    if (patch.clearTelegramBotToken) {
      nextTokenSealed = null;
    } else if (patch.telegramBotToken && patch.telegramBotToken.trim()) {
      nextTokenSealed = sealSecret(patch.telegramBotToken.trim());
    }
    const rawInterval = Number(patch.autoBackupIntervalHours ?? cur.autoBackupIntervalHours);
    const safeInterval = Number.isFinite(rawInterval)
      ? Math.max(1, Math.min(168, Math.round(rawInterval)))
      : cur.autoBackupIntervalHours;
    const rawRetention = Number(patch.retentionDays ?? cur.retentionDays);
    const safeRetention = Number.isFinite(rawRetention)
      ? Math.max(7, Math.min(3650, Math.round(rawRetention)))
      : cur.retentionDays;
    const safeSeverity: 'info' | 'warning' | 'critical' =
      patch.minSeverity === 'info' || patch.minSeverity === 'warning' || patch.minSeverity === 'critical'
        ? patch.minSeverity
        : cur.minSeverity;

    db.prepare(
      `INSERT INTO external_notification_settings (
        workspace_id, telegram_enabled, telegram_bot_token_sealed, telegram_chat_id, min_severity,
        auto_backup_enabled, auto_backup_interval_hours, retention_days, auto_graduate_warming, auto_poll_forwarders, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(workspace_id) DO UPDATE SET
        telegram_enabled=excluded.telegram_enabled,
        telegram_bot_token_sealed=excluded.telegram_bot_token_sealed,
        telegram_chat_id=excluded.telegram_chat_id,
        min_severity=excluded.min_severity,
        auto_backup_enabled=excluded.auto_backup_enabled,
        auto_backup_interval_hours=excluded.auto_backup_interval_hours,
        retention_days=excluded.retention_days,
        auto_graduate_warming=excluded.auto_graduate_warming,
        auto_poll_forwarders=excluded.auto_poll_forwarders,
        updated_at=datetime('now')`
    ).run(
      wid,
      (patch.telegramEnabled ?? cur.telegramEnabled) ? 1 : 0,
      nextTokenSealed,
      (patch.telegramChatId ?? cur.telegramChatId).trim(),
      safeSeverity,
      (patch.autoBackupEnabled ?? cur.autoBackupEnabled) ? 1 : 0,
      safeInterval,
      safeRetention,
      (patch.autoGraduateWarming ?? cur.autoGraduateWarming) ? 1 : 0,
      (patch.autoPollForwarders ?? cur.autoPollForwarders) ? 1 : 0
    );
    notifyStateChanged();
    return getNotificationSettings(wid);
  }

  function markAutoBackupTimestamp(iso: string, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare(`INSERT OR IGNORE INTO external_notification_settings (workspace_id) VALUES (?)`).run(wid);
    db.prepare(`UPDATE external_notification_settings SET last_auto_backup_at = ?, updated_at = datetime('now') WHERE workspace_id = ?`).run(iso, wid);
  }

  function getAgentSafetyProfile(workspaceId?: string): 'readonly' | 'safe' | 'standard' {
    const wid = ws(workspaceId);
    const wsRow = db
      .prepare('SELECT value FROM workspace_settings WHERE workspace_id = ? AND key = ?')
      .get(wid, 'agent_safety_profile') as { value?: string } | undefined;
    if (wsRow?.value) {
      const cleaned = wsRow.value.replace(/^"|"$/g, '');
      if (cleaned === 'readonly' || cleaned === 'standard' || cleaned === 'safe') return cleaned;
    }
    const row = db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(`agent_safety_profile:${wid}`) as { value?: string } | undefined;
    const raw = row?.value;
    if (raw === 'readonly' || raw === 'standard' || raw === 'safe') return raw;
    return 'safe';
  }

  function saveAgentSafetyProfile(profile: string, workspaceId?: string): 'readonly' | 'safe' | 'standard' {
    const wid = ws(workspaceId);
    const clean: 'readonly' | 'safe' | 'standard' =
      profile === 'readonly' || profile === 'standard' || profile === 'safe' ? profile : 'safe';
    db.prepare(
      `INSERT INTO workspace_settings (workspace_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value`
    ).run(wid, 'agent_safety_profile', JSON.stringify(clean));
    notifyStateChanged();
    return clean;
  }

  function pruneExpiredOperationalRows(retentionDays: number, workspaceId?: string) {
    const wid = ws(workspaceId);
    const cutoff = computeRetentionCutoffIso(retentionDays);
    const delAlerts = db
      .prepare(`DELETE FROM operational_alerts WHERE workspace_id = ? AND status = 'resolved' AND created_at < ?`)
      .run(wid, cutoff);
    const delDeliveries = db
      .prepare(`DELETE FROM webhook_deliveries WHERE workspace_id = ? AND delivered_at < ?`)
      .run(wid, cutoff);
    const delProxyHist = db
      .prepare(`DELETE FROM proxy_check_history WHERE workspace_id = ? AND checked_at < ?`)
      .run(wid, cutoff);
    const delHealthHist = db
      .prepare(`DELETE FROM account_health_history WHERE workspace_id = ? AND recorded_at < ?`)
      .run(wid, cutoff);
    db.prepare(`INSERT OR IGNORE INTO external_notification_settings (workspace_id) VALUES (?)`).run(wid);
    db.prepare(`UPDATE external_notification_settings SET last_retention_prune_at = datetime('now') WHERE workspace_id = ?`).run(wid);
    return {
      cutoff,
      deletedAlerts: Number(delAlerts.changes ?? 0),
      deletedWebhookDeliveries: Number(delDeliveries.changes ?? 0),
      deletedProxyChecks: Number(delProxyHist.changes ?? 0),
      deletedHealthSnapshots: Number(delHealthHist.changes ?? 0),
    };
  }

  function incrementAutoResponderRuleHit(id: string, workspaceId?: string) {
    db.prepare(`UPDATE auto_responder_rules SET hits_count = hits_count + 1 WHERE id = ? AND workspace_id = ?`).run(id, ws(workspaceId));
  }

  function bumpDestinationMemberCount(handleOrTitle: string, delta: number, workspaceId?: string) {
    const wid = ws(workspaceId);
    const clean = handleOrTitle.trim().toLowerCase().replace(/^@+/, '');
    const row = db
      .prepare(
        `SELECT id, member_count, capacity_limit FROM destinations
         WHERE workspace_id = ? AND (LOWER(REPLACE(handle, '@', '')) = ? OR LOWER(title) = ?) LIMIT 1`
      )
      .get(wid, clean, handleOrTitle.trim().toLowerCase()) as { id: string; member_count: number; capacity_limit: number } | undefined;
    if (!row) return null;
    const next = Math.max(0, Number(row.member_count) + delta);
    db.prepare(`UPDATE destinations SET member_count = ?, daily_growth = daily_growth + ?, updated_at = datetime('now') WHERE id = ? AND workspace_id = ?`).run(
      next,
      delta,
      row.id,
      wid
    );
    return { id: row.id, memberCount: next, capacityLimit: row.capacity_limit };
  }

  function setProxyQuarantineState(proxyId: string, reason: string | null, workspaceId?: string) {
    const wid = ws(workspaceId);
    db.prepare(
      `INSERT INTO proxy_metadata (proxy_id, workspace_id, quarantine_reason, quarantined_at, disabled)
       VALUES (?, ?, ?, CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE NULL END, CASE WHEN ? IS NOT NULL THEN 1 ELSE 0 END)
       ON CONFLICT(proxy_id) DO UPDATE SET
         quarantine_reason=excluded.quarantine_reason,
         quarantined_at=excluded.quarantined_at,
         disabled=excluded.disabled
       WHERE proxy_metadata.workspace_id = excluded.workspace_id`
    ).run(proxyId, wid, reason, reason, reason);
  }

  // ---------------- Aggregate Operations Snapshot ----------------
  function getOperationsOverview(context: {
    accounts: TelegramAccount[];
    proxies: ProxyNode[];
    leads: AudienceLead[];
    blacklist: BlacklistRule[];
  }, workspaceId?: string) {
    const wid = ws(workspaceId);
    return {
      entitlements: resolveWorkspaceEntitlements('private_unlimited'),
      proxyPools: listProxyPools(wid),
      proxyProviders: listProxyProviders(wid),
      proxyMetadata: listProxyMetadata(wid),
      proxyCheckHistory: listProxyCheckHistory(undefined, 40, wid),
      healthPolicy: getHealthPolicy(wid),
      healthHistory: listHealthHistory(undefined, 60, wid),
      cleaningRuns: listCleaningRuns(wid),
      segments: listSegments(wid),
      suppressionEntries: listSuppressionEntries(wid),
      erasureLog: listErasureLog(wid),
      destinations: listDestinations(wid),
      inviteLinks: listInviteLinks(wid),
      joinRequests: listJoinRequests(wid),
      messageTemplates: listMessageTemplates(wid),
      autoResponderRules: listAutoResponderRules(wid),
      forwarderLinks: listForwarderLinks(wid),
      interceptorRules: listInterceptorRules(wid),
      channelReputation: listChannelReputation(wid),
      workflowChains: listWorkflowChains(wid),
      crmThreadMeta: listCrmThreadMeta(wid),
      operationalAlerts: listOperationalAlerts(wid),
      platformApiKeys: listPlatformApiKeys(wid),
      webhookEndpoints: listWebhookEndpoints(wid),
      webhookDeliveries: listWebhookDeliveries(30, wid),
      costSettings: getCostSettings(wid),
      savedReports: listSavedReports(wid),
      summary: {
        accountsCount: context.accounts.length,
        proxiesCount: context.proxies.length,
        leadsCount: context.leads.length,
        blacklistCount: context.blacklist.length,
      },
    };
  }

  return {
    listProxyPools,
    upsertProxyPool,
    deleteProxyPool,
    listProxyProviders,
    upsertProxyProvider,
    deleteProxyProvider,
    listProxyMetadata,
    getProxyMetadataById,
    deleteProxyMetadata,
    setProxyMetadata,
    recordProxyCheck,
    listProxyCheckHistory,
    getHealthPolicy,
    saveHealthPolicy,
    recordHealthHistory,
    listHealthHistory,
    listCleaningRuns,
    saveCleaningRun,
    getCleaningSnapshot,
    getCleaningRunMeta,
    markCleaningRunUndone,
    erasePiiFromOperationsTables,
    listSegments,
    upsertSegment,
    deleteSegment,
    listSuppressionEntries,
    addSuppressionEntry,
    deleteSuppressionEntry,
    listDestinations,
    upsertDestination,
    deleteDestination,
    listInviteLinks,
    upsertInviteLink,
    updateInviteLinkStats,
    deleteInviteLink,
    listJoinRequests,
    addJoinRequest,
    decideJoinRequest,
    listMessageTemplates,
    upsertMessageTemplate,
    deleteMessageTemplate,
    listAutoResponderRules,
    upsertAutoResponderRule,
    deleteAutoResponderRule,
    listForwarderLinks,
    upsertForwarderLink,
    toggleForwarderLink,
    deleteForwarderLink,
    listInterceptorRules,
    upsertInterceptorRule,
    toggleInterceptorRule,
    deleteInterceptorRule,
    listChannelReputation,
    upsertChannelReputation,
    bumpChannelReputation,
    deleteChannelReputation,
    listWorkflowChains,
    upsertWorkflowChain,
    recordWorkflowRun,
    deleteWorkflowChain,
    listCrmThreadMeta,
    upsertCrmThreadMeta,
    listOperationalAlerts,
    createOperationalAlert,
    updateOperationalAlertStatus,
    listPlatformApiKeys,
    createPlatformApiKey,
    revokePlatformApiKey,
    listWebhookEndpoints,
    createWebhookEndpoint,
    deleteWebhookEndpoint,
    signWebhookPayload,
    recordWebhookDelivery,
    listWebhookDeliveries,
    getCostSettings,
    saveCostSettings,
    recordErasureRequest,
    listErasureLog,
    saveGeneratedReport,
    listSavedReports,
    verifyPlatformApiKey,
    listEnabledWebhookEndpointsForEvent,
    getNotificationSettings,
    getUnsealedNotificationBotToken,
    saveNotificationSettings,
    markAutoBackupTimestamp,
    getAgentSafetyProfile,
    saveAgentSafetyProfile,
    pruneExpiredOperationalRows,
    incrementAutoResponderRuleHit,
    toggleAutoResponderRule,
    incrementMessageTemplateUsage,
    getChannelReputationByHandle,
    getCrmThreadMetaById,
    bumpDestinationMemberCount,
    setProxyQuarantineState,
    getOperationsOverview,
  };
}
