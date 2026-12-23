import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AccountPool,
  AccountProfileHistoryItem,
  AccountProfileTemplate,
  AccountRole,
  AccountSavedView,
  AccountSecurityAlert,
  AccountsModuleSettings,
  RoleEligibilityMatrix,
} from '../../src/types/omni';
import {
  ALL_ACCOUNT_ROLES,
  DEFAULT_ACCOUNTS_MODULE_SETTINGS,
  DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  deriveGrowthRoleFromAccountRole,
} from '../../src/engine/accountVaultLogic';

export interface AccountsRepoDeps {
  db: DatabaseSync;
  getCurrentWorkspaceId: (explicitWorkspaceId?: string) => string;
  getSetting: <T>(key: string, fallback: T, workspaceId?: string) => T;
  setSetting: (key: string, value: unknown, workspaceId?: string) => void;
  sealSecret: (plain: string | undefined | null) => string | null;
  unsealSecret: (stored: string | undefined | null) => string;
  notifyStateChanged: () => void;
}

export function createAccountsRepository(deps: AccountsRepoDeps) {
  const { db, getCurrentWorkspaceId, getSetting, setSetting, sealSecret, unsealSecret, notifyStateChanged } = deps;

  function listPools(workspaceId?: string): AccountPool[] {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM accounts a WHERE a.pool_id = p.id AND a.workspace_id = ?) AS acc_count
         FROM account_pools p WHERE p.workspace_id = ? ORDER BY p.created_at DESC`
      )
      .all(wsId, wsId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      description: String(r.description ?? ''),
      campaignTag: String(r.campaign_tag ?? ''),
      color: String(r.color ?? '#0284c7'),
      accountCount: Number(r.acc_count ?? 0),
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function createPool(input: {
    name: string;
    description?: string;
    campaignTag?: string;
    color?: string;
  }): AccountPool {
    const wsId = getCurrentWorkspaceId();
    const id = `pool-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO account_pools (id, workspace_id, name, description, campaign_tag, color, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      wsId,
      input.name.trim().slice(0, 80),
      (input.description || '').trim().slice(0, 240),
      (input.campaignTag || '').trim().slice(0, 60),
      (input.color || '#0284c7').trim().slice(0, 24),
      now
    );
    notifyStateChanged();
    return listPools(wsId).find((p) => p.id === id)!;
  }

  function deletePool(poolId: string): void {
    const wsId = getCurrentWorkspaceId();
    db.prepare('UPDATE accounts SET pool_id = NULL WHERE pool_id = ? AND workspace_id = ?').run(poolId, wsId);
    db.prepare('DELETE FROM account_pools WHERE id = ? AND workspace_id = ?').run(poolId, wsId);
    notifyStateChanged();
  }

  function assignPoolToAccounts(accountIds: string[], poolId: string | null): number {
    const wsId = getCurrentWorkspaceId();
    const stmt = db.prepare('UPDATE accounts SET pool_id = ? WHERE id = ? AND workspace_id = ?');
    let count = 0;
    for (const id of accountIds) {
      const res = stmt.run(poolId || null, String(id), wsId);
      count += Number(res.changes ?? 0);
    }
    notifyStateChanged();
    return count;
  }

  function updateAccountTags(accountIds: string[], mode: 'set' | 'add' | 'remove', tags: string[]): number {
    const wsId = getCurrentWorkspaceId();
    const cleanTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean).slice(0, 20)));
    const getStmt = db.prepare('SELECT tags_json FROM accounts WHERE id = ? AND workspace_id = ?');
    const updStmt = db.prepare('UPDATE accounts SET tags_json = ? WHERE id = ? AND workspace_id = ?');
    let count = 0;
    for (const id of accountIds) {
      const row = getStmt.get(String(id), wsId) as { tags_json?: string } | undefined;
      if (!row) continue;
      let existing: string[] = [];
      try {
        existing = row.tags_json ? (JSON.parse(row.tags_json) as string[]) : [];
      } catch {
        existing = [];
      }
      let next: string[];
      if (mode === 'set') {
        next = cleanTags;
      } else if (mode === 'add') {
        next = Array.from(new Set([...existing, ...cleanTags]));
      } else {
        const drop = new Set(cleanTags);
        next = existing.filter((t) => !drop.has(t));
      }
      updStmt.run(JSON.stringify(next), String(id), wsId);
      count += 1;
    }
    notifyStateChanged();
    return count;
  }

  function updateAccountRole(accountIds: string[], role: AccountRole): number {
    const wsId = getCurrentWorkspaceId();
    const safeRole: AccountRole = ALL_ACCOUNT_ROLES.includes(role) ? role : 'worker';
    const derivedGrowthRole = deriveGrowthRoleFromAccountRole(safeRole);
    const stmt = db.prepare('UPDATE accounts SET role = ? WHERE id = ? AND workspace_id = ?');
    const syncMetaStmt = db.prepare(
      `INSERT INTO growth_account_meta (account_id, workspace_id, role, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(account_id) DO UPDATE SET role = excluded.role, updated_at = datetime('now')
       WHERE growth_account_meta.workspace_id = excluded.workspace_id`
    );
    let count = 0;
    for (const id of accountIds) {
      const accountId = String(id);
      const res = stmt.run(safeRole, accountId, wsId);
      if (Number(res.changes ?? 0) > 0) {
        count += Number(res.changes ?? 0);
        try {
          syncMetaStmt.run(accountId, wsId, derivedGrowthRole);
        } catch {
          // growth_account_meta may not exist in isolated minimal DBs
        }
      }
    }
    notifyStateChanged();
    return count;
  }

  function getRoleMatrix(workspaceId?: string): RoleEligibilityMatrix {
    const stored = getSetting<Partial<RoleEligibilityMatrix>>(
      'accountRoleEligibilityMatrix',
      DEFAULT_ROLE_ELIGIBILITY_MATRIX,
      workspaceId
    );
    return {
      primary: Array.isArray(stored.primary) ? stored.primary : DEFAULT_ROLE_ELIGIBILITY_MATRIX.primary,
      worker: Array.isArray(stored.worker) ? stored.worker : DEFAULT_ROLE_ELIGIBILITY_MATRIX.worker,
      reserve: [], // reserve is strictly disallowed from modules
      scraper_only: Array.isArray(stored.scraper_only) ? stored.scraper_only : DEFAULT_ROLE_ELIGIBILITY_MATRIX.scraper_only,
      adder_only: Array.isArray(stored.adder_only) ? stored.adder_only : DEFAULT_ROLE_ELIGIBILITY_MATRIX.adder_only,
      commenter: Array.isArray(stored.commenter) ? stored.commenter : DEFAULT_ROLE_ELIGIBILITY_MATRIX.commenter,
      sender: Array.isArray(stored.sender) ? stored.sender : DEFAULT_ROLE_ELIGIBILITY_MATRIX.sender,
      host: Array.isArray(stored.host) ? stored.host : DEFAULT_ROLE_ELIGIBILITY_MATRIX.host,
    };
  }

  function saveRoleMatrix(matrix: RoleEligibilityMatrix): RoleEligibilityMatrix {
    const normalized: RoleEligibilityMatrix = {
      primary: Array.from(new Set(matrix.primary ?? DEFAULT_ROLE_ELIGIBILITY_MATRIX.primary)),
      worker: Array.from(new Set(matrix.worker ?? [])),
      reserve: [],
      scraper_only: Array.from(new Set(matrix.scraper_only ?? DEFAULT_ROLE_ELIGIBILITY_MATRIX.scraper_only)),
      adder_only: Array.from(new Set(matrix.adder_only ?? DEFAULT_ROLE_ELIGIBILITY_MATRIX.adder_only)),
      commenter: Array.from(new Set(matrix.commenter ?? [])),
      sender: Array.from(new Set(matrix.sender ?? [])),
      host: Array.from(new Set(matrix.host ?? [])),
    };
    setSetting('accountRoleEligibilityMatrix', normalized);
    return normalized;
  }

  function listSavedViews(workspaceId?: string): AccountSavedView[] {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare('SELECT * FROM account_saved_views WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(wsId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      filtersJson: String(r.filters_json ?? '{}'),
      visibleColumnsJson: String(r.visible_columns_json ?? '[]'),
      sortBy: String(r.sort_by ?? 'joinedPanelAt'),
      sortDir: r.sort_dir === 'asc' ? 'asc' : 'desc',
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function saveView(input: {
    name: string;
    filtersJson: string;
    visibleColumnsJson: string;
    sortBy: string;
    sortDir: 'asc' | 'desc';
  }): AccountSavedView {
    const wsId = getCurrentWorkspaceId();
    const id = `view-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO account_saved_views (id, workspace_id, name, filters_json, visible_columns_json, sort_by, sort_dir, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      wsId,
      input.name.trim().slice(0, 80),
      input.filtersJson,
      input.visibleColumnsJson,
      input.sortBy,
      input.sortDir === 'asc' ? 'asc' : 'desc',
      now
    );
    notifyStateChanged();
    return listSavedViews(wsId).find((v) => v.id === id)!;
  }

  function deleteSavedView(viewId: string): void {
    const wsId = getCurrentWorkspaceId();
    db.prepare('DELETE FROM account_saved_views WHERE id = ? AND workspace_id = ?').run(viewId, wsId);
    notifyStateChanged();
  }

  function listSecurityAlerts(workspaceId?: string): AccountSecurityAlert[] {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare('SELECT * FROM account_security_alerts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(wsId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      accountId: String(r.account_id),
      accountPhone: String(r.account_phone),
      alertType: r.alert_type as AccountSecurityAlert['alertType'],
      severity: r.severity as AccountSecurityAlert['severity'],
      title: String(r.title),
      details: String(r.details ?? ''),
      sessionHash: r.session_hash ? String(r.session_hash) : null,
      status: r.status as AccountSecurityAlert['status'],
      createdAt: String(r.created_at ?? ''),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    }));
  }

  function createSecurityAlert(input: {
    accountId: string;
    accountPhone: string;
    alertType: AccountSecurityAlert['alertType'];
    severity: AccountSecurityAlert['severity'];
    title: string;
    details: string;
    sessionHash?: string | null;
  }): AccountSecurityAlert {
    const wsId = getCurrentWorkspaceId();
    const id = `sec-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO account_security_alerts (
        id, workspace_id, account_id, account_phone, alert_type, severity, title, details, session_hash, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
    ).run(
      id,
      wsId,
      input.accountId,
      input.accountPhone,
      input.alertType,
      input.severity,
      input.title,
      input.details,
      input.sessionHash ?? null,
      now
    );
    notifyStateChanged();
    return listSecurityAlerts(wsId).find((a) => a.id === id)!;
  }

  function getSecurityAlertById(alertId: string, workspaceId?: string): AccountSecurityAlert | null {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const r = db
      .prepare('SELECT * FROM account_security_alerts WHERE id = ? AND workspace_id = ?')
      .get(alertId, wsId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      accountId: String(r.account_id),
      accountPhone: String(r.account_phone),
      alertType: r.alert_type as AccountSecurityAlert['alertType'],
      severity: r.severity as AccountSecurityAlert['severity'],
      title: String(r.title),
      details: String(r.details ?? ''),
      sessionHash: r.session_hash ? String(r.session_hash) : null,
      status: r.status as AccountSecurityAlert['status'],
      createdAt: String(r.created_at ?? ''),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    };
  }

  function resolveSecurityAlert(alertId: string, status: 'confirmed' | 'terminated' | 'dismissed'): void {
    const wsId = getCurrentWorkspaceId();
    db.prepare(
      'UPDATE account_security_alerts SET status = ?, resolved_at = ? WHERE id = ? AND workspace_id = ?'
    ).run(status, new Date().toISOString(), alertId, wsId);
    notifyStateChanged();
  }

  function setStoredAccount2faPassword(accountId: string, plainPassword: string | null): void {
    const wsId = getCurrentWorkspaceId();
    const sealed = plainPassword ? sealSecret(plainPassword) : null;
    db.prepare('UPDATE accounts SET two_fa_password_sealed = ? WHERE id = ? AND workspace_id = ?').run(
      sealed,
      accountId,
      wsId
    );
    notifyStateChanged();
  }

  function getStoredAccount2faPassword(accountId: string): string {
    const wsId = getCurrentWorkspaceId();
    const row = db
      .prepare('SELECT two_fa_password_sealed FROM accounts WHERE id = ? AND workspace_id = ?')
      .get(accountId, wsId) as { two_fa_password_sealed?: string } | undefined;
    return unsealSecret(row?.two_fa_password_sealed);
  }

  function listProfileTemplates(workspaceId?: string): AccountProfileTemplate[] {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare('SELECT * FROM account_profile_templates WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(wsId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const parseArr = (val: unknown): string[] => {
        try {
          return val ? (JSON.parse(String(val)) as string[]) : [];
        } catch {
          return [];
        }
      };
      return {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        kind: (r.kind as AccountProfileTemplate['kind']) || 'full_persona',
        firstNames: parseArr(r.first_names_json),
        lastNames: parseArr(r.last_names_json),
        bioTemplates: parseArr(r.bio_templates_json),
        gender: (r.gender as AccountProfileTemplate['gender']) || 'any',
        createdAt: String(r.created_at ?? ''),
      };
    });
  }

  function createProfileTemplate(input: {
    name: string;
    kind: AccountProfileTemplate['kind'];
    firstNames: string[];
    lastNames: string[];
    bioTemplates: string[];
    gender: AccountProfileTemplate['gender'];
  }): AccountProfileTemplate {
    const wsId = getCurrentWorkspaceId();
    const id = `ptpl-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO account_profile_templates (
        id, workspace_id, name, kind, first_names_json, last_names_json, bio_templates_json, gender, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      wsId,
      input.name.trim().slice(0, 80),
      input.kind,
      JSON.stringify(input.firstNames.filter(Boolean)),
      JSON.stringify(input.lastNames.filter(Boolean)),
      JSON.stringify(input.bioTemplates.filter(Boolean)),
      input.gender || 'any',
      now
    );
    notifyStateChanged();
    return listProfileTemplates(wsId).find((t) => t.id === id)!;
  }

  function updateProfileTemplate(
    templateId: string,
    patch: Partial<{
      name: string;
      kind: AccountProfileTemplate['kind'];
      firstNames: string[];
      lastNames: string[];
      bioTemplates: string[];
      gender: AccountProfileTemplate['gender'];
    }>
  ): AccountProfileTemplate | null {
    const wsId = getCurrentWorkspaceId();
    const existing = listProfileTemplates(wsId).find((t) => t.id === templateId);
    if (!existing) return null;
    db.prepare(
      `UPDATE account_profile_templates
       SET name = ?, kind = ?, first_names_json = ?, last_names_json = ?, bio_templates_json = ?, gender = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(
      (patch.name ?? existing.name).trim().slice(0, 80),
      patch.kind ?? existing.kind,
      JSON.stringify((patch.firstNames ?? existing.firstNames).filter(Boolean)),
      JSON.stringify((patch.lastNames ?? existing.lastNames).filter(Boolean)),
      JSON.stringify((patch.bioTemplates ?? existing.bioTemplates).filter(Boolean)),
      patch.gender ?? existing.gender,
      templateId,
      wsId
    );
    notifyStateChanged();
    return listProfileTemplates(wsId).find((t) => t.id === templateId) ?? null;
  }

  function deleteProfileTemplate(templateId: string): void {
    const wsId = getCurrentWorkspaceId();
    db.prepare('DELETE FROM account_profile_templates WHERE id = ? AND workspace_id = ?').run(templateId, wsId);
    notifyStateChanged();
  }

  function getAccountsModuleSettings(workspaceId?: string): AccountsModuleSettings {
    const stored = getSetting<Partial<AccountsModuleSettings>>(
      'accountsModuleSettings',
      DEFAULT_ACCOUNTS_MODULE_SETTINGS,
      workspaceId
    );
    return { ...DEFAULT_ACCOUNTS_MODULE_SETTINGS, ...stored };
  }

  function saveAccountsModuleSettings(patch: Partial<AccountsModuleSettings>): AccountsModuleSettings {
    const current = getAccountsModuleSettings();
    const warn = Math.max(10, Math.min(90, Number(patch.riskWarnThreshold ?? current.riskWarnThreshold)));
    const rewarm = Math.max(warn + 1, Math.min(95, Number(patch.riskRewarmThreshold ?? current.riskRewarmThreshold)));
    const disable = Math.max(rewarm + 1, Math.min(100, Number(patch.riskDisableThreshold ?? current.riskDisableThreshold)));
    const merged: AccountsModuleSettings = {
      ...current,
      ...patch,
      defaultDailyDmsCap: Math.max(1, Math.min(200, Number(patch.defaultDailyDmsCap ?? current.defaultDailyDmsCap))),
      defaultDailyJoinsCap: Math.max(1, Math.min(100, Number(patch.defaultDailyJoinsCap ?? current.defaultDailyJoinsCap))),
      defaultDailyInvitesCap: Math.max(1, Math.min(100, Number(patch.defaultDailyInvitesCap ?? current.defaultDailyInvitesCap))),
      floodWaitExitThresholdHours: Math.max(1, Math.min(48, Number(patch.floodWaitExitThresholdHours ?? current.floodWaitExitThresholdHours))),
      floodWaitPauseCount24h: Math.max(1, Math.min(10, Number(patch.floodWaitPauseCount24h ?? current.floodWaitPauseCount24h))),
      autoCheckIntervalMinutes: Math.max(5, Math.min(10080, Number(patch.autoCheckIntervalMinutes ?? current.autoCheckIntervalMinutes))),
      autoAuditUnknownSessionsHours: Math.max(1, Math.min(72, Number(patch.autoAuditUnknownSessionsHours ?? current.autoAuditUnknownSessionsHours))),
      riskWarnThreshold: warn,
      riskRewarmThreshold: Math.min(95, rewarm),
      riskDisableThreshold: Math.min(100, disable),
      retentionDays: Math.max(7, Math.min(3650, Number(patch.retentionDays ?? current.retentionDays))),
    };
    setSetting('accountsModuleSettings', merged);
    return merged;
  }

  function insertCheckReport(scope: string, results: unknown[]): string {
    const wsId = getCurrentWorkspaceId();
    const id = `chk-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO account_check_reports (id, workspace_id, scope, total_checked, results_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, wsId, scope, results.length, JSON.stringify(results), new Date().toISOString());
    return id;
  }

  function listCheckReports(workspaceId?: string) {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare('SELECT * FROM account_check_reports WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(wsId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      scope: String(r.scope),
      totalChecked: Number(r.total_checked ?? 0),
      results: (() => {
        try {
          return JSON.parse(String(r.results_json ?? '[]'));
        } catch {
          return [];
        }
      })(),
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function deleteCheckReport(reportId: string): boolean {
    const wsId = getCurrentWorkspaceId();
    const info = db
      .prepare('DELETE FROM account_check_reports WHERE id = ? AND workspace_id = ?')
      .run(reportId, wsId);
    return info.changes > 0;
  }

  function recordProfileHistory(
    accountId: string,
    snapshot: {
      firstName: string;
      lastName: string;
      username: string;
      bio: string;
      birthdate?: string | null;
      personalChannel?: string | null;
    }
  ): AccountProfileHistoryItem {
    const wsId = getCurrentWorkspaceId();
    const id = `phist-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO account_profile_history (
        id, workspace_id, account_id, first_name, last_name, username, bio, birthdate, personal_channel, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      wsId,
      accountId,
      snapshot.firstName || '',
      snapshot.lastName || '',
      snapshot.username || '',
      snapshot.bio || '',
      snapshot.birthdate ?? null,
      snapshot.personalChannel ?? null,
      now
    );
    // Keep last 20 history items per account
    db.prepare(
      `DELETE FROM account_profile_history
       WHERE workspace_id = ? AND account_id = ?
         AND id NOT IN (
           SELECT id FROM account_profile_history
           WHERE workspace_id = ? AND account_id = ?
           ORDER BY created_at DESC LIMIT 20
         )`
    ).run(wsId, accountId, wsId, accountId);

    return {
      id,
      accountId,
      firstName: snapshot.firstName || '',
      lastName: snapshot.lastName || '',
      username: snapshot.username || '',
      bio: snapshot.bio || '',
      birthdate: snapshot.birthdate ?? null,
      personalChannel: snapshot.personalChannel ?? null,
      createdAt: now,
    };
  }

  function listProfileHistory(accountId: string, workspaceId?: string): AccountProfileHistoryItem[] {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const rows = db
      .prepare(
        'SELECT * FROM account_profile_history WHERE workspace_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT 20'
      )
      .all(wsId, accountId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      firstName: String(r.first_name ?? ''),
      lastName: String(r.last_name ?? ''),
      username: String(r.username ?? ''),
      bio: String(r.bio ?? ''),
      birthdate: r.birthdate ? String(r.birthdate) : null,
      personalChannel: r.personal_channel ? String(r.personal_channel) : null,
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function getProfileHistoryEntry(entryId: string, workspaceId?: string): AccountProfileHistoryItem | null {
    const wsId = getCurrentWorkspaceId(workspaceId);
    const r = db
      .prepare('SELECT * FROM account_profile_history WHERE workspace_id = ? AND id = ?')
      .get(wsId, entryId) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      firstName: String(r.first_name ?? ''),
      lastName: String(r.last_name ?? ''),
      username: String(r.username ?? ''),
      bio: String(r.bio ?? ''),
      birthdate: r.birthdate ? String(r.birthdate) : null,
      personalChannel: r.personal_channel ? String(r.personal_channel) : null,
      createdAt: String(r.created_at ?? ''),
    };
  }

  function updateAccountAvatarHash(accountId: string, hash: string | null): void {
    const wsId = getCurrentWorkspaceId();
    db.prepare('UPDATE accounts SET avatar_hash = ? WHERE id = ? AND workspace_id = ?').run(hash, accountId, wsId);
    notifyStateChanged();
  }

  function findAccountsWithAvatarHash(hash: string, excludeAccountId?: string): Array<{ id: string; phone: string; displayName: string }> {
    if (!hash) return [];
    const wsId = getCurrentWorkspaceId();
    const rows = excludeAccountId
      ? (db
          .prepare('SELECT id, phone, displayName FROM accounts WHERE workspace_id = ? AND avatar_hash = ? AND id != ?')
          .all(wsId, hash, excludeAccountId) as Array<Record<string, unknown>>)
      : (db
          .prepare('SELECT id, phone, displayName FROM accounts WHERE workspace_id = ? AND avatar_hash = ?')
          .all(wsId, hash) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      phone: String(r.phone),
      displayName: String(r.displayName),
    }));
  }

  function getScheduledCheckMeta(workspaceId?: string): {
    lastScheduledCheckAt: string | null;
    lastScheduledAuditAt: string | null;
  } {
    return getSetting<{ lastScheduledCheckAt: string | null; lastScheduledAuditAt: string | null }>(
      'accountsScheduledMeta',
      { lastScheduledCheckAt: null, lastScheduledAuditAt: null },
      workspaceId
    );
  }

  function setScheduledCheckMeta(
    patch: Partial<{ lastScheduledCheckAt: string | null; lastScheduledAuditAt: string | null }>,
    workspaceId?: string
  ) {
    const current = getScheduledCheckMeta(workspaceId);
    const next = { ...current, ...patch };
    setSetting('accountsScheduledMeta', next, workspaceId);
    return next;
  }

  return {
    listPools,
    createPool,
    deletePool,
    assignPoolToAccounts,
    updateAccountTags,
    updateAccountRole,
    getRoleMatrix,
    saveRoleMatrix,
    listSavedViews,
    saveView,
    deleteSavedView,
    listSecurityAlerts,
    getSecurityAlertById,
    createSecurityAlert,
    resolveSecurityAlert,
    setStoredAccount2faPassword,
    getStoredAccount2faPassword,
    listProfileTemplates,
    createProfileTemplate,
    updateProfileTemplate,
    deleteProfileTemplate,
    getAccountsModuleSettings,
    saveAccountsModuleSettings,
    insertCheckReport,
    listCheckReports,
    deleteCheckReport,
    recordProfileHistory,
    listProfileHistory,
    getProfileHistoryEntry,
    updateAccountAvatarHash,
    findAccountsWithAvatarHash,
    getScheduledCheckMeta,
    setScheduledCheckMeta,
  };
}
