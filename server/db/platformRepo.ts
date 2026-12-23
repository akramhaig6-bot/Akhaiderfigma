import type { DatabaseSync } from 'node:sqlite';
import type {
  ApprovalRequest,
  OperatorContextSummary,
  PlatformInvitation,
  PlatformRole,
  PlatformSessionSummary,
  PlatformUser,
  RbacAuditEvent,
  SensitivePermission,
  WorkspaceMemberSummary,
  WorkspaceSummary,
} from '../../src/types/omni';
import {
  ALL_SENSITIVE_PERMISSIONS,
  computeEffectivePermissions,
  normalizeWorkspaceSlug,
  SYSTEM_ROLE_DEFINITIONS,
} from '../../src/engine/platformRbacLogic';
import {
  buildTotpOtpAuthUri,
  computeAuditChainHash,
  computeLegacyAuditChainHash,
  generateOpaqueToken,
  generateTotpSecret,
  hashOpaqueToken,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  verifyTotpCodeWithStep,
} from '../security/platformAuth';
import { seedRolesForWorkspace } from './migrations';

export interface PlatformRepoDeps {
  db: DatabaseSync;
  sealSecret: (plain: string | undefined | null) => string | null;
  unsealSecret: (stored: string | undefined | null) => string;
  getGlobalSetting: <T>(key: string, fallback: T) => T;
  setGlobalSetting: (key: string, value: unknown) => void;
  notifyStateChanged: () => void;
}

export function createPlatformRepository(deps: PlatformRepoDeps) {
  const { db, sealSecret, unsealSecret, getGlobalSetting, setGlobalSetting, notifyStateChanged } = deps;

  const usedTotpSteps = new Map<string, number>();

  function runTx<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }

  function safeParseStringArray(raw: unknown): string[] {
    try {
      const parsed = JSON.parse(String(raw || '[]'));
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }

  function safeParseNumberArray(raw: unknown): number[] {
    try {
      const parsed = JSON.parse(String(raw || '[]'));
      return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
    } catch {
      return [];
    }
  }

  function verifyTotpWithReplayGuard(userId: string, plainSecret: string, code: string): boolean {
    if (!plainSecret || !code) return false;
    const matchedStep = verifyTotpCodeWithStep(plainSecret, code);
    if (matchedStep === null) return false;
    const lastStep = usedTotpSteps.get(userId);
    if (lastStep !== undefined && matchedStep <= lastStep) {
      return false;
    }
    usedTotpSteps.set(userId, matchedStep);
    if (usedTotpSteps.size > 5000) {
      const nowStep = Math.floor(Date.now() / 30_000);
      for (const [k, s] of usedTotpSteps.entries()) {
        if (nowStep - s > 5) usedTotpSteps.delete(k);
      }
    }
    return true;
  }

  function listAccessibleWorkspaceIds(userId: string): Set<string> {
    const rows = db
      .prepare('SELECT workspace_id FROM workspace_memberships WHERE user_id = ? AND is_active = 1')
      .all(userId) as Array<{ workspace_id: string }>;
    return new Set(rows.map((r) => String(r.workspace_id)));
  }

  function verifyUserReauth(userId: string, creds: { password?: string; totpCode?: string }): boolean {
    const row = db
      .prepare('SELECT password_hash, totp_enabled, totp_secret_sealed FROM platform_users WHERE id = ? AND is_active = 1')
      .get(userId) as { password_hash?: string | null; totp_enabled?: number; totp_secret_sealed?: string | null } | undefined;
    if (!row) return false;
    if (creds.password && row.password_hash && verifyPasswordScrypt(creds.password, String(row.password_hash))) {
      return true;
    }
    if (creds.totpCode && Boolean(row.totp_enabled) && row.totp_secret_sealed) {
      const plain = unsealSecret(String(row.totp_secret_sealed));
      if (verifyTotpWithReplayGuard(userId, plain, creds.totpCode)) {
        return true;
      }
    }
    return false;
  }

  function isPlatformAuthRequired(): boolean {
    return getGlobalSetting<boolean>('requirePlatformAuth', false);
  }

  function setPlatformAuthRequired(enabled: boolean): boolean {
    setGlobalSetting('requirePlatformAuth', Boolean(enabled));
    return Boolean(enabled);
  }

  function ensureOwnerHasPassword(password: string): void {
    const hash = hashPasswordScrypt(password);
    db.prepare('UPDATE platform_users SET password_hash = ? WHERE id = ?').run(hash, 'usr-owner-local');
    notifyStateChanged();
  }

  function ownerHasPasswordSet(): boolean {
    const row = db
      .prepare('SELECT password_hash FROM platform_users WHERE id = ?')
      .get('usr-owner-local') as { password_hash?: string | null } | undefined;
    return Boolean(row?.password_hash);
  }

  function mapUser(r: Record<string, unknown>): PlatformUser {
    return {
      id: String(r.id),
      email: String(r.email),
      displayName: String(r.display_name),
      roleTitle: r.role_title ? String(r.role_title) : undefined,
      isPlatformOwner: Boolean(r.is_platform_owner),
      isActive: Boolean(r.is_active),
      totpEnabled: Boolean(r.totp_enabled),
      lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
      failedLoginAttempts: Number(r.failed_login_attempts ?? 0),
      lockedUntilIso: r.locked_until_iso ? String(r.locked_until_iso) : null,
      createdAt: String(r.created_at ?? ''),
    };
  }

  function mapRole(r: Record<string, unknown>): PlatformRole {
    let modPerms: Record<string, ('read' | 'write')[]> = {};
    let sensPerms: SensitivePermission[] = [];
    try {
      modPerms = JSON.parse(String(r.module_permissions_json || '{}'));
    } catch {
      modPerms = {};
    }
    try {
      sensPerms = JSON.parse(String(r.sensitive_permissions_json || '[]'));
    } catch {
      sensPerms = [];
    }
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      slug: String(r.slug),
      nameAr: String(r.name_ar),
      isSystem: Boolean(r.is_system),
      modulePermissions: modPerms,
      sensitivePermissions: sensPerms,
      createdAt: String(r.created_at ?? ''),
    };
  }

  function listWorkspaces(includeArchived = true): WorkspaceSummary[] {
    const sql = includeArchived
      ? `SELECT w.*,
           (SELECT COUNT(*) FROM accounts a WHERE a.workspace_id = w.id) AS accountCount,
           (SELECT COUNT(*) FROM leads l WHERE l.workspace_id = w.id) AS leadCount,
           (SELECT COUNT(*) FROM proxies p WHERE p.workspace_id = w.id) AS proxyCount,
           (SELECT COUNT(*) FROM tasks t WHERE t.workspace_id = w.id) AS taskCount,
           (SELECT COUNT(*) FROM threads th WHERE th.workspace_id = w.id) AS threadCount,
           (SELECT COUNT(*) FROM workspace_memberships m WHERE m.workspace_id = w.id AND m.is_active = 1) AS memberCount
         FROM workspaces w ORDER BY w.is_default DESC, w.created_at ASC`
      : `SELECT w.*,
           (SELECT COUNT(*) FROM accounts a WHERE a.workspace_id = w.id) AS accountCount,
           (SELECT COUNT(*) FROM leads l WHERE l.workspace_id = w.id) AS leadCount,
           (SELECT COUNT(*) FROM proxies p WHERE p.workspace_id = w.id) AS proxyCount,
           (SELECT COUNT(*) FROM tasks t WHERE t.workspace_id = w.id) AS taskCount,
           (SELECT COUNT(*) FROM threads th WHERE th.workspace_id = w.id) AS threadCount,
           (SELECT COUNT(*) FROM workspace_memberships m WHERE m.workspace_id = w.id AND m.is_active = 1) AS memberCount
         FROM workspaces w WHERE w.status = 'active' ORDER BY w.is_default DESC, w.created_at ASC`;
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const dataCounts = {
        accounts: Number(r.accountCount ?? 0),
        leads: Number(r.leadCount ?? 0),
        proxies: Number(r.proxyCount ?? 0),
        tasks: Number(r.taskCount ?? 0),
        threads: Number(r.threadCount ?? 0),
      };
      return {
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        description: String(r.description ?? ''),
        timezone: String(r.timezone ?? 'UTC'),
        currency: String(r.currency ?? 'USD'),
        status: r.status === 'archived' ? 'archived' : 'active',
        isDefault: Boolean(r.is_default),
        accountCount: dataCounts.accounts,
        memberCount: Number(r.memberCount ?? 0),
        blockingDataCount:
          dataCounts.accounts + dataCounts.leads + dataCounts.proxies + dataCounts.tasks + dataCounts.threads,
        dataCounts,
        createdAt: String(r.created_at ?? ''),
      };
    });
  }

  function getWorkspaceById(id: string): WorkspaceSummary | null {
    const r = db
      .prepare(
        `SELECT w.*,
           (SELECT COUNT(*) FROM accounts a WHERE a.workspace_id = w.id) AS accountCount,
           (SELECT COUNT(*) FROM leads l WHERE l.workspace_id = w.id) AS leadCount,
           (SELECT COUNT(*) FROM proxies p WHERE p.workspace_id = w.id) AS proxyCount,
           (SELECT COUNT(*) FROM tasks t WHERE t.workspace_id = w.id) AS taskCount,
           (SELECT COUNT(*) FROM threads th WHERE th.workspace_id = w.id) AS threadCount,
           (SELECT COUNT(*) FROM workspace_memberships m WHERE m.workspace_id = w.id AND m.is_active = 1) AS memberCount
         FROM workspaces w WHERE w.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    const dataCounts = {
      accounts: Number(r.accountCount ?? 0),
      leads: Number(r.leadCount ?? 0),
      proxies: Number(r.proxyCount ?? 0),
      tasks: Number(r.taskCount ?? 0),
      threads: Number(r.threadCount ?? 0),
    };
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      description: String(r.description ?? ''),
      timezone: String(r.timezone ?? 'UTC'),
      currency: String(r.currency ?? 'USD'),
      status: r.status === 'archived' ? 'archived' : 'active',
      isDefault: Boolean(r.is_default),
      accountCount: dataCounts.accounts,
      memberCount: Number(r.memberCount ?? 0),
      blockingDataCount:
        dataCounts.accounts + dataCounts.leads + dataCounts.proxies + dataCounts.tasks + dataCounts.threads,
      dataCounts,
      createdAt: String(r.created_at ?? ''),
    };
  }

  function createWorkspace(input: {
    name: string;
    description?: string;
    timezone?: string;
    currency?: string;
    ownerUserId?: string;
  }): WorkspaceSummary {
    const cleanName = input.name.trim().slice(0, 64);
    if (!cleanName) throw new Error('اسم مساحة العمل مطلوب.');
    const baseSlug = normalizeWorkspaceSlug(cleanName, 'ws');
    let slug = baseSlug;
    let suffix = 1;
    while (db.prepare('SELECT id FROM workspaces WHERE slug = ?').get(slug)) {
      slug = `${baseSlug}-${suffix++}`;
    }
    const id = `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    runTx(() => {
      db.prepare(
        `INSERT INTO workspaces (id, name, slug, description, timezone, currency, status, is_default)
         VALUES (?, ?, ?, ?, ?, ?, 'active', 0)`
      ).run(
        id,
        cleanName,
        slug,
        (input.description || '').trim().slice(0, 200),
        input.timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        input.currency?.trim() || 'USD'
      );

      seedRolesForWorkspace(db, id);

      // Always bind platform owner + creator to the new workspace as owner
      const ownerIds = new Set(['usr-owner-local']);
      if (input.ownerUserId) ownerIds.add(input.ownerUserId);
      for (const uid of ownerIds) {
        db.prepare(
          `INSERT OR IGNORE INTO workspace_memberships (id, workspace_id, user_id, role_id, is_active)
           VALUES (?, ?, ?, ?, 1)`
        ).run(`mem-${id}-${uid}`, id, uid, `role-${id}-owner`);
      }
    });

    notifyStateChanged();
    return getWorkspaceById(id)!;
  }

  function updateWorkspace(
    id: string,
    patch: { name?: string; description?: string; timezone?: string; currency?: string; status?: 'active' | 'archived' }
  ): WorkspaceSummary {
    const existing = getWorkspaceById(id);
    if (!existing) throw new Error('مساحة العمل غير موجودة.');
    if (existing.isDefault && patch.status === 'archived') {
      throw new Error('لا يمكن أرشفة مساحة العمل الرئيسية الافتراضية.');
    }
    db.prepare(
      `UPDATE workspaces SET name = ?, description = ?, timezone = ?, currency = ?, status = ? WHERE id = ?`
    ).run(
      patch.name?.trim() ? patch.name.trim().slice(0, 64) : existing.name,
      patch.description !== undefined ? patch.description.trim().slice(0, 200) : existing.description,
      patch.timezone?.trim() || existing.timezone,
      patch.currency?.trim() || existing.currency,
      patch.status ?? existing.status,
      id
    );
    notifyStateChanged();
    return getWorkspaceById(id)!;
  }

  function deleteWorkspaceIfEmpty(id: string): void {
    const existing = getWorkspaceById(id);
    if (!existing) throw new Error('مساحة العمل غير موجودة.');
    if (existing.isDefault) throw new Error('لا يمكن حذف مساحة العمل الرئيسية.');
    const coreChecks = ['accounts', 'leads', 'proxies', 'tasks', 'threads'];
    for (const tbl of coreChecks) {
      const countRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM ${tbl} WHERE workspace_id = ?`)
        .get(id) as { cnt: number };
      if (Number(countRow.cnt) > 0) {
        throw new Error(`لا يمكن حذف مساحة عمل تحتوي على بيانات في (${tbl})؛ انقل البيانات أو أرشف المساحة.`);
      }
    }
    runTx(() => {
      db.prepare('DELETE FROM workspace_memberships WHERE workspace_id = ?').run(id);
      db.prepare('DELETE FROM platform_roles WHERE workspace_id = ?').run(id);
      db.prepare('DELETE FROM platform_invitations WHERE workspace_id = ?').run(id);
      db.prepare('DELETE FROM platform_sessions WHERE active_workspace_id = ?').run(id);
      db.prepare('DELETE FROM workspace_settings WHERE workspace_id = ?').run(id);
      db.prepare('DELETE FROM workspace_daily_stats WHERE workspace_id = ?').run(id);
      db.prepare('DELETE FROM approval_requests WHERE workspace_id = ?').run(id);
      const optionalTables = [
        'platform_api_keys',
        'webhook_deliveries',
        'webhook_endpoints',
        'operational_alerts',
        'external_notification_settings',
      ];
      for (const tbl of optionalTables) {
        const exists = db
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
          .get(tbl);
        if (exists) {
          db.prepare(`DELETE FROM ${tbl} WHERE workspace_id = ?`).run(id);
        }
      }
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    });
    notifyStateChanged();
  }

  function listRoles(workspaceId: string): PlatformRole[] {
    seedRolesForWorkspace(db, workspaceId);
    const rows = db
      .prepare('SELECT * FROM platform_roles WHERE workspace_id = ? ORDER BY is_system DESC, created_at ASC')
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map(mapRole);
  }

  function upsertCustomRole(
    workspaceId: string,
    input: {
      id?: string;
      nameAr: string;
      slug?: string;
      modulePermissions: Record<string, ('read' | 'write')[]>;
      sensitivePermissions: SensitivePermission[];
    },
    actor?: {
      isPlatformOwner: boolean;
      activeRoleSlug: string;
      effectiveSensitivePermissions: SensitivePermission[];
    }
  ): PlatformRole {
    const cleanName = input.nameAr.trim().slice(0, 48);
    if (!cleanName) throw new Error('اسم الدور مطلوب.');
    const validSens = new Set(ALL_SENSITIVE_PERMISSIONS);
    const cleanSens = (input.sensitivePermissions || []).filter((p): p is SensitivePermission => validSens.has(p));
    const actorIsOwner = !actor || actor.isPlatformOwner || actor.activeRoleSlug === 'owner';

    if (actor && !actorIsOwner) {
      const allowedSens = new Set(actor.effectiveSensitivePermissions || []);
      const forbidden = cleanSens.filter((p) => !allowedSens.has(p));
      if (forbidden.length > 0) {
        throw new Error(`لا يمكنك منح صلاحيات حساسة لا تملكها: ${forbidden.join(', ')}.`);
      }
    }

    if (input.id) {
      const existing = db
        .prepare('SELECT * FROM platform_roles WHERE id = ? AND workspace_id = ?')
        .get(input.id, workspaceId) as Record<string, unknown> | undefined;
      if (!existing) throw new Error('الدور غير موجود.');
      if (String(existing.slug) === 'owner') {
        throw new Error('لا يمكن تقليص صلاحيات دور المالك (Owner).');
      }
      if (!actorIsOwner && Boolean(existing.is_system)) {
        throw new Error('تعديل الأدوار النظامية مقتصر على المالك فقط.');
      }
      db.prepare(
        `UPDATE platform_roles SET name_ar = ?, module_permissions_json = ?, sensitive_permissions_json = ? WHERE id = ? AND workspace_id = ?`
      ).run(
        Boolean(existing.is_system) ? String(existing.name_ar) : cleanName,
        JSON.stringify(input.modulePermissions || {}),
        JSON.stringify(cleanSens),
        input.id,
        workspaceId
      );
      notifyStateChanged();
      const updated = db
        .prepare('SELECT * FROM platform_roles WHERE id = ? AND workspace_id = ?')
        .get(input.id, workspaceId) as Record<string, unknown>;
      return mapRole(updated);
    }

    const baseSlug = normalizeWorkspaceSlug(input.slug || cleanName, 'custom-role');
    let slug = baseSlug;
    let i = 1;
    while (db.prepare('SELECT id FROM platform_roles WHERE workspace_id = ? AND slug = ?').get(workspaceId, slug)) {
      slug = `${baseSlug}-${i++}`;
    }
    const id = `role-${workspaceId}-${Date.now().toString(36)}`;
    db.prepare(
      `INSERT INTO platform_roles (id, workspace_id, slug, name_ar, is_system, module_permissions_json, sensitive_permissions_json)
       VALUES (?, ?, ?, ?, 0, ?, ?)`
    ).run(id, workspaceId, slug, cleanName, JSON.stringify(input.modulePermissions || {}), JSON.stringify(cleanSens));
    notifyStateChanged();
    const created = db.prepare('SELECT * FROM platform_roles WHERE id = ?').get(id) as Record<string, unknown>;
    return mapRole(created);
  }

  function deleteCustomRole(workspaceId: string, roleId: string): void {
    const row = db
      .prepare('SELECT * FROM platform_roles WHERE id = ? AND workspace_id = ?')
      .get(roleId, workspaceId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('الدور غير موجود.');
    if (Boolean(row.is_system)) throw new Error('لا يمكن حذف الأدوار النظامية الأساسية.');
    const inUse = db
      .prepare('SELECT COUNT(*) AS cnt FROM workspace_memberships WHERE workspace_id = ? AND role_id = ? AND is_active = 1')
      .get(workspaceId, roleId) as { cnt: number };
    if (Number(inUse.cnt) > 0) {
      throw new Error('لا يمكن حذف دور مرتبط بأعضاء نشطين حالياً.');
    }
    db.prepare('DELETE FROM platform_roles WHERE id = ? AND workspace_id = ?').run(roleId, workspaceId);
    notifyStateChanged();
  }

  function listWorkspaceMembers(workspaceId: string): WorkspaceMemberSummary[] {
    const rows = db
      .prepare(
        `SELECT m.*, u.email, u.display_name, u.is_platform_owner, u.totp_enabled, r.slug AS role_slug, r.name_ar AS role_name_ar
         FROM workspace_memberships m
         JOIN platform_users u ON u.id = m.user_id
         JOIN platform_roles r ON r.id = m.role_id
         WHERE m.workspace_id = ?
         ORDER BY u.is_platform_owner DESC, m.created_at ASC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      let scopedAcc: string[] = [];
      let scopedFld: number[] = [];
      try {
        scopedAcc = JSON.parse(String(r.scoped_account_ids_json || '[]'));
      } catch {
        scopedAcc = [];
      }
      try {
        scopedFld = JSON.parse(String(r.scoped_folder_ids_json || '[]'));
      } catch {
        scopedFld = [];
      }
      return {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        userId: String(r.user_id),
        email: String(r.email),
        displayName: String(r.display_name),
        isPlatformOwner: Boolean(r.is_platform_owner),
        totpEnabled: Boolean(r.totp_enabled),
        roleId: String(r.role_id),
        roleSlug: String(r.role_slug),
        roleNameAr: String(r.role_name_ar),
        scopedAccountIds: scopedAcc,
        scopedFolderIds: scopedFld,
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        isActive: Boolean(r.is_active),
        createdAt: String(r.created_at ?? ''),
      };
    });
  }

  function listPlatformUsers(workspaceId?: string): PlatformUser[] {
    const rows = (
      workspaceId
        ? db
            .prepare(
              `SELECT DISTINCT u.* FROM platform_users u
               JOIN workspace_memberships m ON m.user_id = u.id
               WHERE m.workspace_id = ?
               ORDER BY u.is_platform_owner DESC, u.created_at ASC`
            )
            .all(workspaceId)
        : db.prepare('SELECT * FROM platform_users ORDER BY is_platform_owner DESC, created_at ASC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map(mapUser);
  }

  function createUserWithMembership(
    workspaceId: string,
    input: {
      email: string;
      displayName: string;
      password: string;
      roleId: string;
      scopedAccountIds?: string[];
      scopedFolderIds?: number[];
      expiresAt?: string | null;
      actorIsOwner?: boolean;
    }
  ): WorkspaceMemberSummary {
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('البريد الإلكتروني غير صالح.');
    const cleanName = input.displayName.trim().slice(0, 64);
    if (!cleanName) throw new Error('اسم المشغّل مطلوب.');

    const role = db
      .prepare('SELECT * FROM platform_roles WHERE id = ? AND workspace_id = ?')
      .get(input.roleId, workspaceId) as Record<string, unknown> | undefined;
    if (!role) throw new Error('الدور المحدد غير موجود في هذه المساحة.');
    if (input.actorIsOwner === false && String(role.slug) === 'owner') {
      throw new Error('تعيين دور المالك (Owner) مقتصر على المالك فقط.');
    }

    let userRow = db
      .prepare('SELECT * FROM platform_users WHERE email = ?')
      .get(cleanEmail) as Record<string, unknown> | undefined;

    let userId = userRow ? String(userRow.id) : `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (!userRow) {
      const hash = hashPasswordScrypt(input.password);
      db.prepare(
        `INSERT INTO platform_users (id, email, display_name, password_hash, is_platform_owner, is_active)
         VALUES (?, ?, ?, ?, 0, 1)`
      ).run(userId, cleanEmail, cleanName, hash);
    }

    const memId = `mem-${workspaceId}-${userId}`;
    db.prepare(
      `INSERT INTO workspace_memberships (
        id, workspace_id, user_id, role_id, scoped_account_ids_json, scoped_folder_ids_json, expires_at, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(workspace_id, user_id) DO UPDATE SET
        role_id = excluded.role_id,
        scoped_account_ids_json = excluded.scoped_account_ids_json,
        scoped_folder_ids_json = excluded.scoped_folder_ids_json,
        expires_at = excluded.expires_at,
        is_active = 1`
    ).run(
      memId,
      workspaceId,
      userId,
      input.roleId,
      JSON.stringify((input.scopedAccountIds || []).map(String)),
      JSON.stringify((input.scopedFolderIds || []).map(Number).filter(Number.isFinite)),
      input.expiresAt || null
    );

    notifyStateChanged();
    return listWorkspaceMembers(workspaceId).find((m) => m.userId === userId)!;
  }

  function updateMembership(
    workspaceId: string,
    memberId: string,
    patch: {
      roleId?: string;
      scopedAccountIds?: string[];
      scopedFolderIds?: number[];
      expiresAt?: string | null;
      isActive?: boolean;
      actorIsOwner?: boolean;
    }
  ): WorkspaceMemberSummary {
    const existing = db
      .prepare('SELECT m.*, u.is_platform_owner FROM workspace_memberships m JOIN platform_users u ON u.id = m.user_id WHERE m.id = ? AND m.workspace_id = ?')
      .get(memberId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('العضوية غير موجودة.');
    if (Boolean(existing.is_platform_owner) && patch.isActive === false) {
      throw new Error('لا يمكن تعطيل عضوية المالك الأساسي.');
    }
    if (Boolean(existing.is_platform_owner) && patch.roleId && patch.roleId !== String(existing.role_id)) {
      throw new Error('لا يمكن تغيير دور المالك الأساسي.');
    }

    const nextRoleId = patch.roleId || String(existing.role_id);
    const roleRow = db
      .prepare('SELECT id, slug FROM platform_roles WHERE id = ? AND workspace_id = ?')
      .get(nextRoleId, workspaceId) as { id: string; slug: string } | undefined;
    if (!roleRow) throw new Error('الدور غير موجود.');
    if (patch.actorIsOwner === false && roleRow.slug === 'owner' && nextRoleId !== String(existing.role_id)) {
      throw new Error('الترقية إلى دور المالك (Owner) مقتصرة على المالك فقط.');
    }

    db.prepare(
      `UPDATE workspace_memberships SET
        role_id = ?,
        scoped_account_ids_json = ?,
        scoped_folder_ids_json = ?,
        expires_at = ?,
        is_active = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(
      nextRoleId,
      patch.scopedAccountIds !== undefined
        ? JSON.stringify(patch.scopedAccountIds.map(String))
        : String(existing.scoped_account_ids_json || '[]'),
      patch.scopedFolderIds !== undefined
        ? JSON.stringify(patch.scopedFolderIds.map(Number).filter(Number.isFinite))
        : String(existing.scoped_folder_ids_json || '[]'),
      patch.expiresAt !== undefined
        ? patch.expiresAt
        : existing.expires_at
        ? String(existing.expires_at)
        : null,
      patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : Number(existing.is_active),
      memberId,
      workspaceId
    );
    notifyStateChanged();
    return listWorkspaceMembers(workspaceId).find((m) => m.id === memberId)!;
  }

  function listInvitations(workspaceId: string): PlatformInvitation[] {
    const rows = db
      .prepare(
        `SELECT i.*, r.name_ar AS role_name_ar
         FROM platform_invitations i
         LEFT JOIN platform_roles r ON r.id = i.role_id
         WHERE i.workspace_id = ?
         ORDER BY i.created_at DESC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    const now = Date.now();
    return rows.map((r) => {
      let scopedAcc: string[] = [];
      let scopedFld: number[] = [];
      try {
        scopedAcc = JSON.parse(String(r.scoped_account_ids_json || '[]'));
      } catch {
        scopedAcc = [];
      }
      try {
        scopedFld = JSON.parse(String(r.scoped_folder_ids_json || '[]'));
      } catch {
        scopedFld = [];
      }
      const rawStatus = String(r.status) as PlatformInvitation['status'];
      const expired = rawStatus === 'pending' && Date.parse(String(r.expires_at)) <= now;
      return {
        id: String(r.id),
        workspaceId: String(r.workspace_id),
        email: String(r.email),
        roleId: String(r.role_id),
        roleNameAr: r.role_name_ar ? String(r.role_name_ar) : undefined,
        scopedAccountIds: scopedAcc,
        scopedFolderIds: scopedFld,
        expiresAt: String(r.expires_at),
        status: expired ? 'expired' : rawStatus,
        invitedByName: String(r.invited_by_name),
        createdAt: String(r.created_at ?? ''),
      };
    });
  }

  function createInvitation(
    workspaceId: string,
    input: {
      email: string;
      roleId: string;
      scopedAccountIds?: string[];
      scopedFolderIds?: number[];
      expiresInHours?: number;
      invitedByUserId: string;
      invitedByName: string;
      actorIsOwner?: boolean;
    }
  ): { invitation: PlatformInvitation; inviteToken: string } {
    const cleanEmail = input.email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('البريد الإلكتروني للدعوة غير صالح.');
    const roleRow = db
      .prepare('SELECT id, slug FROM platform_roles WHERE id = ? AND workspace_id = ?')
      .get(input.roleId, workspaceId) as { id: string; slug: string } | undefined;
    if (!roleRow) throw new Error('الدور غير موجود.');
    if (input.actorIsOwner === false && roleRow.slug === 'owner') {
      throw new Error('إرسال دعوة بدور المالك (Owner) مقتصر على المالك فقط.');
    }

    const rawToken = generateOpaqueToken(24);
    const tokenHash = hashOpaqueToken(rawToken);
    const id = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const hours = Math.max(1, Math.min(720, Number(input.expiresInHours) || 72));
    const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();

    db.prepare(
      `INSERT INTO platform_invitations (
        id, workspace_id, email, role_id, scoped_account_ids_json, scoped_folder_ids_json,
        token_hash, expires_at, status, invited_by_user_id, invited_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      id,
      workspaceId,
      cleanEmail,
      input.roleId,
      JSON.stringify((input.scopedAccountIds || []).map(String)),
      JSON.stringify((input.scopedFolderIds || []).map(Number).filter(Number.isFinite)),
      tokenHash,
      expiresAt,
      input.invitedByUserId,
      input.invitedByName
    );
    notifyStateChanged();
    const invitation = listInvitations(workspaceId).find((inv) => inv.id === id)!;
    return { invitation, inviteToken: rawToken };
  }

  function revokeInvitation(workspaceId: string, invitationId: string): void {
    db.prepare(`UPDATE platform_invitations SET status = 'revoked' WHERE id = ? AND workspace_id = ? AND status = 'pending'`).run(
      invitationId,
      workspaceId
    );
    notifyStateChanged();
  }

  function acceptInvitation(input: { inviteToken: string; displayName: string; password: string }): {
    user: PlatformUser;
    workspaceId: string;
  } {
    const tokenHash = hashOpaqueToken(input.inviteToken.trim());
    const inv = db
      .prepare('SELECT * FROM platform_invitations WHERE token_hash = ?')
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!inv) throw new Error('رمز الدعوة غير صالح.');
    if (String(inv.status) !== 'pending') throw new Error('هذه الدعوة لم تعد فعالة.');
    if (Date.parse(String(inv.expires_at)) <= Date.now()) {
      db.prepare(`UPDATE platform_invitations SET status = 'expired' WHERE id = ?`).run(String(inv.id));
      throw new Error('انتهت صلاحية الدعوة.');
    }

    const email = String(inv.email);
    const cleanName = input.displayName.trim() || email.split('@')[0];
    let userRow = db
      .prepare('SELECT * FROM platform_users WHERE email = ?')
      .get(email) as Record<string, unknown> | undefined;

    let userId = userRow ? String(userRow.id) : `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (!userRow) {
      const hash = hashPasswordScrypt(input.password);
      db.prepare(
        `INSERT INTO platform_users (id, email, display_name, password_hash, is_platform_owner, is_active)
         VALUES (?, ?, ?, ?, 0, 1)`
      ).run(userId, email, cleanName, hash);
    }

    const workspaceId = String(inv.workspace_id);
    db.prepare(
      `INSERT INTO workspace_memberships (
        id, workspace_id, user_id, role_id, scoped_account_ids_json, scoped_folder_ids_json, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(workspace_id, user_id) DO UPDATE SET
        role_id = excluded.role_id,
        scoped_account_ids_json = excluded.scoped_account_ids_json,
        scoped_folder_ids_json = excluded.scoped_folder_ids_json,
        is_active = 1`
    ).run(
      `mem-${workspaceId}-${userId}`,
      workspaceId,
      userId,
      String(inv.role_id),
      String(inv.scoped_account_ids_json || '[]'),
      String(inv.scoped_folder_ids_json || '[]')
    );

    db.prepare(`UPDATE platform_invitations SET status = 'accepted' WHERE id = ?`).run(String(inv.id));
    const user = mapUser(db.prepare('SELECT * FROM platform_users WHERE id = ?').get(userId) as Record<string, unknown>);
    notifyStateChanged();
    return { user, workspaceId };
  }

  function authenticateCredentials(input: {
    email: string;
    password: string;
    totpCode?: string;
    ipAddress?: string;
    userAgent?: string;
    preferredWorkspaceId?: string;
  }): { token: string; user: PlatformUser; activeWorkspaceId: string; sessionId: string } {
    const cleanEmail = input.email.trim().toLowerCase();
    const row = db.prepare('SELECT * FROM platform_users WHERE email = ?').get(cleanEmail) as
      | Record<string, unknown>
      | undefined;

    if (!row || !Boolean(row.is_active)) {
      throw new Error('بيانات الدخول غير صحيحة أو الحساب معطل.');
    }

    const nowMs = Date.now();
    if (row.locked_until_iso && Date.parse(String(row.locked_until_iso)) > nowMs) {
      throw new Error('تم قفل الحساب مؤقتاً بسبب محاولات دخول متكررة خاطئة. حاول بعد 15 دقيقة.');
    }

    const storedHash = row.password_hash ? String(row.password_hash) : '';
    if (!storedHash || !verifyPasswordScrypt(input.password, storedHash)) {
      const nextFails = Number(row.failed_login_attempts ?? 0) + 1;
      const lockedUntil = nextFails >= 5 ? new Date(nowMs + 15 * 60_000).toISOString() : null;
      db.prepare('UPDATE platform_users SET failed_login_attempts = ?, locked_until_iso = ? WHERE id = ?').run(
        nextFails,
        lockedUntil,
        String(row.id)
      );
      throw new Error('بيانات الدخول غير صحيحة.');
    }

    if (Boolean(row.totp_enabled)) {
      const sealedSecret = row.totp_secret_sealed ? String(row.totp_secret_sealed) : '';
      const plainSecret = unsealSecret(sealedSecret);
      if (!verifyTotpWithReplayGuard(String(row.id), plainSecret, input.totpCode || '')) {
        throw new Error('رمز المصادقة الثنائية (TOTP) غير صحيح أو مفقود أو مستخدم مسبقاً.');
      }
    }

    const userId = String(row.id);
    db.prepare(
      'UPDATE platform_users SET failed_login_attempts = 0, locked_until_iso = NULL, last_login_at = ? WHERE id = ?'
    ).run(new Date(nowMs).toISOString(), userId);

    let activeWorkspaceId = input.preferredWorkspaceId || 'ws-default';
    if (!Boolean(row.is_platform_owner)) {
      const preferredMem = input.preferredWorkspaceId
        ? (db
            .prepare('SELECT workspace_id FROM workspace_memberships WHERE user_id = ? AND workspace_id = ? AND is_active = 1 LIMIT 1')
            .get(userId, input.preferredWorkspaceId) as { workspace_id?: string } | undefined)
        : undefined;
      if (preferredMem?.workspace_id) {
        activeWorkspaceId = preferredMem.workspace_id;
      } else {
        const mem = db
          .prepare('SELECT workspace_id FROM workspace_memberships WHERE user_id = ? AND is_active = 1 ORDER BY created_at ASC LIMIT 1')
          .get(userId) as { workspace_id?: string } | undefined;
        if (mem?.workspace_id) {
          activeWorkspaceId = mem.workspace_id;
        }
      }
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashOpaqueToken(rawToken);
    const sessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const expiresAt = new Date(nowMs + 7 * 24 * 3600_000).toISOString();

    db.prepare(
      `INSERT INTO platform_sessions (id, user_id, active_workspace_id, token_hash, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      userId,
      activeWorkspaceId,
      tokenHash,
      (input.ipAddress || '').slice(0, 64),
      (input.userAgent || '').slice(0, 180),
      expiresAt
    );

    const updatedUser = mapUser(db.prepare('SELECT * FROM platform_users WHERE id = ?').get(userId) as Record<string, unknown>);
    notifyStateChanged();
    return { token: rawToken, user: updatedUser, activeWorkspaceId, sessionId };
  }

  function setupUserTotp(userId: string): { secret: string; otpAuthUri: string; otpauthUri: string } {
    const row = db.prepare('SELECT * FROM platform_users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error('المستخدم غير موجود.');
    const secret = generateTotpSecret();
    db.prepare('UPDATE platform_users SET totp_secret_sealed = ?, totp_enabled = 0 WHERE id = ?').run(
      sealSecret(secret),
      userId
    );
    const uri = buildTotpOtpAuthUri(secret, String(row.email));
    return { secret, otpAuthUri: uri, otpauthUri: uri };
  }

  function verifyAndEnableUserTotp(userId: string, code: string): void {
    const row = db.prepare('SELECT totp_secret_sealed FROM platform_users WHERE id = ?').get(userId) as
      | { totp_secret_sealed?: string }
      | undefined;
    const plain = unsealSecret(row?.totp_secret_sealed);
    if (!plain || !verifyTotpWithReplayGuard(userId, plain, code)) {
      throw new Error('رمز التحقق غير صحيح أو مستخدم مسبقاً. تأكد من ساعة الجهاز وأعد المحاولة.');
    }
    db.prepare('UPDATE platform_users SET totp_enabled = 1 WHERE id = ?').run(userId);
    notifyStateChanged();
  }

  function disableUserTotp(userId: string): void {
    db.prepare('UPDATE platform_users SET totp_enabled = 0, totp_secret_sealed = NULL WHERE id = ?').run(userId);
    notifyStateChanged();
  }

  function listSessions(currentToken?: string, workspaceId?: string): PlatformSessionSummary[] {
    const currentHash = currentToken ? hashOpaqueToken(currentToken) : '';
    const rows = (
      workspaceId
        ? db
            .prepare(
              `SELECT s.*, u.email AS user_email, u.display_name AS user_display_name
               FROM platform_sessions s
               JOIN platform_users u ON u.id = s.user_id
               WHERE s.active_workspace_id = ?
               ORDER BY s.created_at DESC LIMIT 60`
            )
            .all(workspaceId)
        : db
            .prepare(
              `SELECT s.*, u.email AS user_email, u.display_name AS user_display_name
               FROM platform_sessions s
               JOIN platform_users u ON u.id = s.user_id
               ORDER BY s.created_at DESC LIMIT 60`
            )
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userEmail: String(r.user_email || ''),
      userDisplayName: String(r.user_display_name || ''),
      activeWorkspaceId: String(r.active_workspace_id),
      ipAddress: String(r.ip_address || ''),
      userAgent: String(r.user_agent || ''),
      expiresAt: String(r.expires_at),
      revokedAt: r.revoked_at ? String(r.revoked_at) : null,
      lastSeenAt: String(r.last_seen_at ?? ''),
      isCurrent: Boolean(currentHash && String(r.token_hash) === currentHash),
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function revokeSession(sessionId: string, workspaceId?: string): boolean {
    const res = workspaceId
      ? db
          .prepare('UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND active_workspace_id = ? AND revoked_at IS NULL')
          .run(new Date().toISOString(), sessionId, workspaceId)
      : db
          .prepare('UPDATE platform_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
          .run(new Date().toISOString(), sessionId);
    notifyStateChanged();
    return Number(res.changes ?? 0) > 0;
  }

  function revokeSessionByToken(rawToken: string): void {
    if (!rawToken) return;
    db.prepare('UPDATE platform_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(
      new Date().toISOString(),
      hashOpaqueToken(rawToken)
    );
    notifyStateChanged();
  }

  function resolveOperatorContext(options: {
    bearerToken?: string;
    requestedWorkspaceId?: string;
    strictWorkspace?: boolean;
  }): OperatorContextSummary {
    const authRequired = isPlatformAuthRequired();
    const workspaces = listWorkspaces(true);
    const validWsIds = new Set(workspaces.map((w) => w.id));

    const explicitWsId = options.requestedWorkspaceId && options.requestedWorkspaceId.trim()
      ? options.requestedWorkspaceId.trim()
      : undefined;
    let workspaceId = explicitWsId && validWsIds.has(explicitWsId) ? explicitWsId : 'ws-default';
    if (!validWsIds.has(workspaceId)) workspaceId = 'ws-default';

    // 1. Check bearer session token if provided
    if (options.bearerToken) {
      const tokenHash = hashOpaqueToken(options.bearerToken);
      const sess = db
        .prepare('SELECT * FROM platform_sessions WHERE token_hash = ?')
        .get(tokenHash) as Record<string, unknown> | undefined;

      if (sess && !sess.revoked_at && Date.parse(String(sess.expires_at)) > Date.now()) {
        const userRow = db
          .prepare('SELECT * FROM platform_users WHERE id = ? AND is_active = 1')
          .get(String(sess.user_id)) as Record<string, unknown> | undefined;

        if (userRow) {
          const sessionWsId = sess.active_workspace_id ? String(sess.active_workspace_id) : undefined;
          if (!explicitWsId && sessionWsId && validWsIds.has(sessionWsId)) {
            workspaceId = sessionWsId;
          }
          db.prepare('UPDATE platform_sessions SET last_seen_at = ? WHERE id = ?').run(
            new Date().toISOString(),
            String(sess.id)
          );
          const user = mapUser(userRow);
          seedRolesForWorkspace(db, workspaceId);

          if (user.isPlatformOwner) {
            return {
              authRequired,
              authenticated: true,
              authMode: 'session_token',
              user,
              activeWorkspaceId: workspaceId,
              activeRoleSlug: 'owner',
              activeRoleNameAr: 'المالك (Owner)',
              effectiveModulePermissions: SYSTEM_ROLE_DEFINITIONS[0].modulePermissions,
              effectiveSensitivePermissions: [...ALL_SENSITIVE_PERMISSIONS],
              scopedAccountIds: [],
              scopedFolderIds: [],
              membershipExpiresAt: null,
            };
          }

          if (options.strictWorkspace && explicitWsId && !validWsIds.has(explicitWsId)) {
            return {
              authRequired,
              authenticated: true,
              authMode: 'session_token',
              user,
              activeWorkspaceId: explicitWsId,
              activeRoleSlug: 'none',
              activeRoleNameAr: 'مساحة عمل غير موجودة أو غير متاحة',
              effectiveModulePermissions: {},
              effectiveSensitivePermissions: [],
              scopedAccountIds: [],
              scopedFolderIds: [],
              membershipExpiresAt: null,
            };
          }

          const mem = db
            .prepare(
              `SELECT m.*, r.slug, r.name_ar, r.is_system, r.module_permissions_json, r.sensitive_permissions_json
               FROM workspace_memberships m
               JOIN platform_roles r ON r.id = m.role_id
               WHERE m.workspace_id = ? AND m.user_id = ? AND m.is_active = 1`
            )
            .get(workspaceId, user.id) as Record<string, unknown> | undefined;

          if (!mem) {
            if (options.strictWorkspace && explicitWsId) {
              return {
                authRequired,
                authenticated: true,
                authMode: 'session_token',
                user,
                activeWorkspaceId: explicitWsId,
                activeRoleSlug: 'none',
                activeRoleNameAr: 'بدون عضوية في هذه المساحة',
                effectiveModulePermissions: {},
                effectiveSensitivePermissions: [],
                scopedAccountIds: [],
                scopedFolderIds: [],
                membershipExpiresAt: null,
              };
            }
            // Fallback to user's primary workspace for bootstrap/auth/me only
            const fallbackMem = db
              .prepare(
                `SELECT m.*, r.slug, r.name_ar, r.is_system, r.module_permissions_json, r.sensitive_permissions_json
                 FROM workspace_memberships m
                 JOIN platform_roles r ON r.id = m.role_id
                 WHERE m.user_id = ? AND m.is_active = 1 LIMIT 1`
              )
              .get(user.id) as Record<string, unknown> | undefined;
            if (!fallbackMem) {
              return {
                authRequired,
                authenticated: true,
                authMode: 'session_token',
                user,
                activeWorkspaceId: workspaceId,
                activeRoleSlug: 'none',
                activeRoleNameAr: 'بدون عضوية في هذه المساحة',
                effectiveModulePermissions: {},
                effectiveSensitivePermissions: [],
                scopedAccountIds: [],
                scopedFolderIds: [],
                membershipExpiresAt: null,
              };
            }
            workspaceId = String(fallbackMem.workspace_id);
            const mappedRole = mapRole({
              id: fallbackMem.role_id,
              workspace_id: workspaceId,
              slug: fallbackMem.slug,
              name_ar: fallbackMem.name_ar,
              is_system: fallbackMem.is_system,
              module_permissions_json: fallbackMem.module_permissions_json,
              sensitive_permissions_json: fallbackMem.sensitive_permissions_json,
            });
            const eff = computeEffectivePermissions(mappedRole, fallbackMem.expires_at ? String(fallbackMem.expires_at) : null);
            return {
              authRequired,
              authenticated: true,
              authMode: 'session_token',
              user,
              activeWorkspaceId: workspaceId,
              activeRoleSlug: mappedRole.slug,
              activeRoleNameAr: mappedRole.nameAr,
              effectiveModulePermissions: eff.modulePermissions,
              effectiveSensitivePermissions: eff.sensitivePermissions,
              scopedAccountIds: safeParseStringArray(fallbackMem.scoped_account_ids_json),
              scopedFolderIds: safeParseNumberArray(fallbackMem.scoped_folder_ids_json),
              membershipExpiresAt: fallbackMem.expires_at ? String(fallbackMem.expires_at) : null,
            };
          }

          const mappedRole = mapRole({
            id: mem.role_id,
            workspace_id: workspaceId,
            slug: mem.slug,
            name_ar: mem.name_ar,
            is_system: mem.is_system,
            module_permissions_json: mem.module_permissions_json,
            sensitive_permissions_json: mem.sensitive_permissions_json,
          });
          const eff = computeEffectivePermissions(mappedRole, mem.expires_at ? String(mem.expires_at) : null);
          return {
            authRequired,
            authenticated: true,
            authMode: 'session_token',
            user,
            activeWorkspaceId: workspaceId,
            activeRoleSlug: mappedRole.slug,
            activeRoleNameAr: mappedRole.nameAr,
            effectiveModulePermissions: eff.modulePermissions,
            effectiveSensitivePermissions: eff.sensitivePermissions,
            scopedAccountIds: safeParseStringArray(mem.scoped_account_ids_json),
            scopedFolderIds: safeParseNumberArray(mem.scoped_folder_ids_json),
            membershipExpiresAt: mem.expires_at ? String(mem.expires_at) : null,
          };
        }
      }
    }

    // 2. No valid session token:
    const ownerRow = db.prepare('SELECT * FROM platform_users WHERE id = ?').get('usr-owner-local') as
      | Record<string, unknown>
      | undefined;
    const ownerUser: PlatformUser = ownerRow
      ? mapUser(ownerRow)
      : {
          id: 'usr-owner-local',
          email: 'owner@ak-telehup.local',
          displayName: 'المالك المحلي',
          isPlatformOwner: true,
          isActive: true,
          totpEnabled: false,
          failedLoginAttempts: 0,
          createdAt: new Date().toISOString(),
        };

    if (authRequired) {
      return {
        authRequired: true,
        authenticated: false,
        authMode: 'session_token',
        user: { ...ownerUser, isPlatformOwner: false, id: 'anonymous', displayName: 'زائر غير مصادق', email: '' },
        activeWorkspaceId: workspaceId,
        activeRoleSlug: 'anonymous',
        activeRoleNameAr: 'مطلوب تسجيل الدخول',
        effectiveModulePermissions: {},
        effectiveSensitivePermissions: [],
        scopedAccountIds: [],
        scopedFolderIds: [],
        membershipExpiresAt: null,
      };
    }

    // Default local mode: auto-logged-in Owner without login wall
    return {
      authRequired: false,
      authenticated: true,
      authMode: 'local_owner',
      user: ownerUser,
      activeWorkspaceId: workspaceId,
      activeRoleSlug: 'owner',
      activeRoleNameAr: 'المالك (Owner)',
      effectiveModulePermissions: SYSTEM_ROLE_DEFINITIONS[0].modulePermissions,
      effectiveSensitivePermissions: [...ALL_SENSITIVE_PERMISSIONS],
      scopedAccountIds: [],
      scopedFolderIds: [],
      membershipExpiresAt: null,
    };
  }

  function listApprovalRequests(workspaceId: string): ApprovalRequest[] {
    const rows = db
      .prepare('SELECT * FROM approval_requests WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      actionType: String(r.action_type) as SensitivePermission,
      targetResourceId: String(r.target_resource_id),
      targetSummary: String(r.target_summary),
      requestedByUserId: String(r.requested_by_user_id),
      requestedByName: String(r.requested_by_name),
      status: String(r.status) as ApprovalRequest['status'],
      reviewedByUserId: r.reviewed_by_user_id ? String(r.reviewed_by_user_id) : null,
      reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
      reason: String(r.reason ?? ''),
      reviewNote: r.review_note ? String(r.review_note) : null,
      createdAt: String(r.created_at ?? ''),
      updatedAt: String(r.updated_at ?? ''),
    }));
  }

  function createApprovalRequest(
    workspaceId: string,
    input: {
      actionType: SensitivePermission;
      targetResourceId: string;
      targetSummary: string;
      requestedByUserId: string;
      requestedByName: string;
      reason: string;
    }
  ): ApprovalRequest {
    const id = `apr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO approval_requests (
        id, workspace_id, action_type, target_resource_id, target_summary,
        requested_by_user_id, requested_by_name, status, reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).run(
      id,
      workspaceId,
      input.actionType,
      input.targetResourceId,
      input.targetSummary.slice(0, 180),
      input.requestedByUserId,
      input.requestedByName,
      input.reason.trim().slice(0, 300),
      nowIso,
      nowIso
    );
    notifyStateChanged();
    return listApprovalRequests(workspaceId).find((a) => a.id === id)!;
  }

  function resolveApprovalRequest(
    workspaceId: string,
    requestId: string,
    input: {
      status: 'approved' | 'rejected' | 'executed';
      reviewedByUserId: string;
      reviewedByName: string;
      reviewNote?: string;
    }
  ): ApprovalRequest {
    const nowIso = new Date().toISOString();
    const requiredCurrentStatus = input.status === 'executed' ? 'approved' : 'pending';
    const res = db
      .prepare(
        `UPDATE approval_requests
         SET status = ?, reviewed_by_user_id = ?, reviewed_by_name = ?, review_note = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ? AND status = ?`
      )
      .run(
        input.status,
        input.reviewedByUserId,
        input.reviewedByName,
        input.reviewNote?.trim().slice(0, 300) || null,
        nowIso,
        requestId,
        workspaceId,
        requiredCurrentStatus
      );
    if (Number(res.changes ?? 0) === 0) {
      throw new Error(
        input.status === 'executed'
          ? 'لا يمكن وسم الطلب كمنفّذ إلا بعد اعتماده.'
          : 'الطلب لم يعد في حالة انتظار المراجعة أو تم البت فيه مسبقاً.'
      );
    }
    notifyStateChanged();
    return listApprovalRequests(workspaceId).find((a) => a.id === requestId)!;
  }

  function appendRbacAuditEvent(input: {
    workspaceId: string;
    actorUserId: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    decision: 'allow' | 'deny' | 'info';
    details?: Record<string, unknown>;
  }): RbacAuditEvent {
    const id = `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    const detailsJson = JSON.stringify(input.details || {});
    const { prevHash, entryHash } = runTx(() => {
      const lastRow = db
        .prepare('SELECT entry_hash FROM rbac_audit_events ORDER BY rowid DESC LIMIT 1')
        .get() as { entry_hash?: string } | undefined;
      const pHash = lastRow?.entry_hash || 'GENESIS';
      const hmacSecret = process.env.OMNI_ENCRYPTION_KEY?.trim() || undefined;
      const digest = computeAuditChainHash(
        pHash,
        {
          id,
          workspaceId: input.workspaceId,
          actorUserId: input.actorUserId,
          actorEmail: input.actorEmail,
          actorRole: input.actorRole,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          decision: input.decision,
          detailsJson,
          createdAt,
        },
        hmacSecret
      );
      const eHash = `${hmacSecret ? 'v2h:' : 'v2:'}${digest}`;

      db.prepare(
        `INSERT INTO rbac_audit_events (
          id, workspace_id, actor_user_id, actor_email, actor_role, action,
          target_type, target_id, decision, details_json, prev_hash, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.workspaceId,
        input.actorUserId,
        input.actorEmail,
        input.actorRole,
        input.action,
        input.targetType,
        input.targetId,
        input.decision,
        detailsJson,
        pHash,
        eHash,
        createdAt
      );
      return { prevHash: pHash, entryHash: eHash };
    });

    return {
      id,
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      decision: input.decision,
      detailsJson,
      prevHash,
      entryHash,
      createdAt,
    };
  }

  function listRbacAuditEvents(workspaceId?: string, limit = 100): RbacAuditEvent[] {
    const rows = (
      workspaceId
        ? db
            .prepare('SELECT * FROM rbac_audit_events WHERE workspace_id = ? ORDER BY rowid DESC LIMIT ?')
            .all(workspaceId, limit)
        : db.prepare('SELECT * FROM rbac_audit_events ORDER BY rowid DESC LIMIT ?').all(limit)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      actorUserId: String(r.actor_user_id),
      actorEmail: String(r.actor_email),
      actorRole: String(r.actor_role),
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      decision: String(r.decision) as RbacAuditEvent['decision'],
      detailsJson: String(r.details_json || '{}'),
      prevHash: String(r.prev_hash),
      entryHash: String(r.entry_hash),
      createdAt: String(r.created_at ?? ''),
    }));
  }

  function verifyRbacAuditChain(): {
    valid: boolean;
    totalChecked: number;
    brokenAtId: string | null;
    brokenIndex: number | null;
    reason: string | null;
    hmacKeyConfigured: boolean;
  } {
    const rows = db
      .prepare('SELECT * FROM rbac_audit_events ORDER BY rowid ASC')
      .all() as Array<Record<string, unknown>>;
    const hmacSecret = process.env.OMNI_ENCRYPTION_KEY?.trim() || undefined;
    let expectedPrev = 'GENESIS';
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const id = String(r.id);
      const storedPrev = String(r.prev_hash);
      const storedHash = String(r.entry_hash);
      if (storedPrev !== expectedPrev) {
        return {
          valid: false,
          totalChecked: i + 1,
          brokenAtId: id,
          brokenIndex: i,
          reason: 'انقطاع في ربط البصمة السابقة (prev_hash mismatch).',
          hmacKeyConfigured: Boolean(hmacSecret),
        };
      }
      const basePayload = {
        id,
        workspaceId: String(r.workspace_id),
        actorUserId: String(r.actor_user_id),
        action: String(r.action),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        decision: String(r.decision),
        detailsJson: String(r.details_json || '{}'),
        createdAt: String(r.created_at ?? ''),
      };
      let expectedHash = '';
      if (storedHash.startsWith('v2h:')) {
        if (!hmacSecret) {
          return {
            valid: false,
            totalChecked: i + 1,
            brokenAtId: id,
            brokenIndex: i,
            reason: 'مفتاح OMNI_ENCRYPTION_KEY مطلوب للتحقق من بصمة HMAC.',
            hmacKeyConfigured: false,
          };
        }
        expectedHash = `v2h:${computeAuditChainHash(
          storedPrev,
          {
            ...basePayload,
            actorEmail: String(r.actor_email),
            actorRole: String(r.actor_role),
          },
          hmacSecret
        )}`;
      } else if (storedHash.startsWith('v2:')) {
        expectedHash = `v2:${computeAuditChainHash(storedPrev, {
          ...basePayload,
          actorEmail: String(r.actor_email),
          actorRole: String(r.actor_role),
        })}`;
      } else {
        expectedHash = computeLegacyAuditChainHash(storedPrev, basePayload);
      }
      if (storedHash !== expectedHash) {
        return {
          valid: false,
          totalChecked: i + 1,
          brokenAtId: id,
          brokenIndex: i,
          reason: 'عدم تطابق البصمة المحسوبة مع البصمة المخزنة (تم تعديل محتوى السجل).',
          hmacKeyConfigured: Boolean(hmacSecret),
        };
      }
      expectedPrev = storedHash;
    }
    return {
      valid: true,
      totalChecked: rows.length,
      brokenAtId: null,
      brokenIndex: null,
      reason: null,
      hmacKeyConfigured: Boolean(hmacSecret),
    };
  }

  return {
    isPlatformAuthRequired,
    setPlatformAuthRequired,
    ensureOwnerHasPassword,
    ownerHasPasswordSet,
    listWorkspaces,
    getWorkspaceById,
    createWorkspace,
    updateWorkspace,
    deleteWorkspaceIfEmpty,
    listRoles,
    upsertCustomRole,
    deleteCustomRole,
    listWorkspaceMembers,
    listPlatformUsers,
    createUserWithMembership,
    updateMembership,
    listInvitations,
    createInvitation,
    revokeInvitation,
    acceptInvitation,
    authenticateCredentials,
    setupUserTotp,
    verifyAndEnableUserTotp,
    disableUserTotp,
    listSessions,
    revokeSession,
    revokeSessionByToken,
    resolveOperatorContext,
    listAccessibleWorkspaceIds,
    verifyUserReauth,
    listApprovalRequests,
    createApprovalRequest,
    resolveApprovalRequest,
    appendRbacAuditEvent,
    listRbacAuditEvents,
    verifyRbacAuditChain,
  };
}
