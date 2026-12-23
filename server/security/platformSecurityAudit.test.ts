import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { isExemptApiPath, resolveApiModuleRequirement } from './moduleRoutePolicy';
import {
  computeAuditChainHash,
  generateTotpCode,
  verifyTotpCodeWithStep,
} from './platformAuth';
import { runOmniSuiteMigrations } from '../db/migrations';
import { runOperationsMigrations } from '../db/operationsMigrations';
import { createPlatformRepository } from '../db/platformRepo';
import { createOperationsRepository } from '../db/operationsRepo';
import { isPrivateOrLoopbackIp } from '../netTools';
import { canApproveRequest, SYSTEM_ROLE_DEFINITIONS } from '../../src/engine/platformRbacLogic';

test('moduleRoutePolicy normalizes uppercase paths and separates suppression and bot sub-routes', () => {
  assert.equal(isExemptApiPath('/PLATFORM/AUTH/LOGIN'), true);
  assert.equal(isExemptApiPath('/PLATFORM/AUTH/TOTP/SETUP'), true);
  assert.deepEqual(resolveApiModuleRequirement('GET', '/ACCOUNTS-HUB/SETTINGS'), {
    moduleId: 'accounts_hub',
    level: 'read',
  });
  assert.deepEqual(resolveApiModuleRequirement('DELETE', '/GROWTH-HUB/SUPPRESSION/s1'), {
    moduleId: 'health_protection',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/BOTS/b1/SYNC-INBOX'), {
    moduleId: 'inbox',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/BOTS/b1/POST-RICH'), {
    moduleId: 'publishing',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/BOTS/b1/POLL'), {
    moduleId: 'engagement',
    level: 'write',
  });
});

test('verifyTotpCodeWithStep returns exact matched counter step across skew window', () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  const baseMs = 1_700_000_000_000;
  const prevCode = generateTotpCode(secret, baseMs - 30_000);
  const expectedPrevStep = Math.floor((baseMs - 30_000) / 30_000);
  assert.equal(verifyTotpCodeWithStep(secret, prevCode, baseMs, 1), expectedPrevStep);
  assert.equal(verifyTotpCodeWithStep(secret, '000000', baseMs, 1), null);
});

test('canApproveRequest blocks admins from approving permissions they do not possess', () => {
  const adminDef = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === 'admin')!;
  const adminCtx = {
    user: {
      id: 'usr-admin',
      email: 'admin@test.local',
      displayName: 'Admin',
      isPlatformOwner: false,
      isActive: true,
      totpEnabled: false,
      failedLoginAttempts: 0,
      createdAt: new Date().toISOString(),
    },
    activeRoleSlug: 'admin',
    effectiveSensitivePermissions: adminDef.sensitivePermissions,
  };
  assert.equal(
    canApproveRequest(adminCtx, {
      requestedByUserId: 'usr-op',
      status: 'pending',
      actionType: 'view_2fa_secrets',
    }).allowed,
    false
  );
  assert.equal(
    canApproveRequest(adminCtx, {
      requestedByUserId: 'usr-op',
      status: 'pending',
      actionType: 'transfer_ownership',
    }).allowed,
    false
  );
  assert.equal(
    canApproveRequest(adminCtx, {
      requestedByUserId: 'usr-op',
      status: 'pending',
      actionType: 'bulk_export',
    }).allowed,
    true
  );
});

test('platformRepo blocks admin-to-owner escalation, system role tampering, and silent strictWorkspace fallback', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE daily_stats (date TEXT PRIMARY KEY, adds INTEGER DEFAULT 0, dms INTEGER DEFAULT 0, scrapes INTEGER DEFAULT 0, errors INTEGER DEFAULT 0);
    CREATE TABLE proxies (id TEXT PRIMARY KEY, protocol TEXT, host TEXT, port INTEGER, username TEXT, password TEXT, secret TEXT, country TEXT, latencyMs INTEGER, status TEXT, assignedAccountCount INTEGER);
    CREATE TABLE api_keys (id TEXT PRIMARY KEY, apiId TEXT, apiHash TEXT, appTitle TEXT, boundProxyId TEXT, createdAt TEXT);
    CREATE TABLE bot_tokens (id TEXT PRIMARY KEY, botUsername TEXT, botName TEXT, token TEXT, createdAt TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, phone TEXT, displayName TEXT, username TEXT, state TEXT, sessionFormat TEXT, sessionString TEXT, proxyId TEXT, apiKeyId TEXT, fingerprintJson TEXT, has2FA INTEGER, hasAvatar INTEGER, hasBio INTEGER, bio TEXT, sessionAgeDays INTEGER, warmingHours INTEGER, trustScore INTEGER, dailyAddsUsed INTEGER, dailyAddsCap INTEGER, dailyDmsUsed INTEGER, floodWaitSeconds INTEGER, quarantineUntilIso TEXT, spamBotSummary TEXT, lastCheckedAt TEXT);
    CREATE TABLE leads (id TEXT PRIMARY KEY, userId TEXT, username TEXT, displayName TEXT);
    CREATE TABLE threads (id TEXT PRIMARY KEY, leadName TEXT, accountId TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, threadId TEXT, sender TEXT, text TEXT, timestamp TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, type TEXT, status TEXT);
    CREATE TABLE logs (id TEXT PRIMARY KEY, timestamp TEXT, severity TEXT, scenario TEXT, accountPhone TEXT, actionTaken TEXT);
    CREATE TABLE blacklist (id TEXT PRIMARY KEY, type TEXT, value TEXT, reason TEXT);
    CREATE TABLE scheduled_posts (id TEXT PRIMARY KEY, status TEXT, scheduleAtIso TEXT);
  `);
  runOmniSuiteMigrations(db);

  const memSettings = new Map<string, unknown>();
  const repo = createPlatformRepository({
    db,
    sealSecret: (p) => (p ? `sealed:${p}` : null),
    unsealSecret: (s) => (s ? s.replace(/^sealed:/, '') : ''),
    getGlobalSetting: <T,>(k: string, fb: T) => (memSettings.has(k) ? (memSettings.get(k) as T) : fb),
    setGlobalSetting: (k, v) => {
      memSettings.set(k, v);
    },
    notifyStateChanged: () => {},
  });

  const adminDef = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === 'admin')!;
  const adminRoleId = 'role-ws-default-admin';
  const ownerRoleId = 'role-ws-default-owner';

  // Admin cannot assign owner role to new member
  assert.throws(
    () =>
      repo.createUserWithMembership('ws-default', {
        email: 'evil@test.local',
        displayName: 'Evil',
        password: 'Password123',
        roleId: ownerRoleId,
        actorIsOwner: false,
      }),
    /Owner/
  );

  // Admin cannot create invitation with owner role
  assert.throws(
    () =>
      repo.createInvitation('ws-default', {
        email: 'invite@test.local',
        roleId: ownerRoleId,
        invitedByUserId: 'usr-admin',
        invitedByName: 'Admin',
        actorIsOwner: false,
      }),
    /Owner/
  );

  // Admin cannot edit system admin role or grant view_2fa_secrets
  assert.throws(
    () =>
      repo.upsertCustomRole(
        'ws-default',
        {
          id: adminRoleId,
          nameAr: 'مدير عام',
          modulePermissions: adminDef.modulePermissions,
          sensitivePermissions: ['view_phones'],
        },
        {
          isPlatformOwner: false,
          activeRoleSlug: 'admin',
          effectiveSensitivePermissions: adminDef.sensitivePermissions,
        }
      ),
    /النظامية/
  );

  assert.throws(
    () =>
      repo.upsertCustomRole(
        'ws-default',
        {
          nameAr: 'دور مخصص',
          modulePermissions: {},
          sensitivePermissions: ['view_2fa_secrets'],
        },
        {
          isPlatformOwner: false,
          activeRoleSlug: 'admin',
          effectiveSensitivePermissions: adminDef.sensitivePermissions,
        }
      ),
    /view_2fa_secrets/
  );

  // Strict workspace check prevents silent fallback to primary workspace
  const ws2 = repo.createWorkspace({ name: 'Tenant Two', ownerUserId: 'usr-owner-local' });
  const adminMember = repo.createUserWithMembership('ws-default', {
    email: 'admin1@test.local',
    displayName: 'Admin 1',
    password: 'Password123',
    roleId: adminRoleId,
    actorIsOwner: true,
  });
  repo.setPlatformAuthRequired(true);
  const auth = repo.authenticateCredentials({
    email: 'admin1@test.local',
    password: 'Password123',
    preferredWorkspaceId: 'ws-default',
  });
  assert.equal(adminMember.roleSlug, 'admin');

  const strictCtx = repo.resolveOperatorContext({
    bearerToken: auth.token,
    requestedWorkspaceId: ws2.id,
    strictWorkspace: true,
  });
  assert.equal(strictCtx.activeRoleSlug, 'none');
  assert.equal(strictCtx.activeWorkspaceId, ws2.id);

  // Without explicit requestedWorkspaceId, session honors active_workspace_id
  const sessionCtx = repo.resolveOperatorContext({
    bearerToken: auth.token,
    strictWorkspace: true,
  });
  assert.equal(sessionCtx.activeWorkspaceId, 'ws-default');
  assert.equal(sessionCtx.activeRoleSlug, 'admin');

  // Fresh schema supports identical folder names and account contacts in separate workspaces
  db.prepare(`INSERT INTO account_folders (workspace_id, name, color, is_system) VALUES ('ws-default', 'Custom', '#fff', 0)`).run();
  db.prepare(`INSERT INTO account_folders (workspace_id, name, color, is_system) VALUES (?, 'Custom', '#000', 0)`).run(ws2.id);
  db.prepare(`INSERT INTO account_contacts (workspace_id, account_id, phone, first_name) VALUES ('ws-default', 'a1', '+100', 'A')`).run();
  db.prepare(`INSERT INTO account_contacts (workspace_id, account_id, phone, first_name) VALUES (?, 'a1', '+100', 'B')`).run(ws2.id);

  db.close();
});

function createInMemoryPlatformDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE daily_stats (date TEXT PRIMARY KEY, adds INTEGER DEFAULT 0, dms INTEGER DEFAULT 0, scrapes INTEGER DEFAULT 0, errors INTEGER DEFAULT 0);
    CREATE TABLE proxies (id TEXT PRIMARY KEY, workspace_id TEXT DEFAULT 'ws-default', protocol TEXT, host TEXT, port INTEGER, username TEXT, password TEXT, secret TEXT, country TEXT, latencyMs INTEGER, status TEXT, assignedAccountCount INTEGER);
    CREATE TABLE api_keys (id TEXT PRIMARY KEY, apiId TEXT, apiHash TEXT, appTitle TEXT, boundProxyId TEXT, createdAt TEXT);
    CREATE TABLE bot_tokens (id TEXT PRIMARY KEY, botUsername TEXT, botName TEXT, token TEXT, createdAt TEXT);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, workspace_id TEXT DEFAULT 'ws-default', phone TEXT, displayName TEXT, username TEXT, state TEXT, sessionFormat TEXT, sessionString TEXT, proxyId TEXT, apiKeyId TEXT, fingerprintJson TEXT, has2FA INTEGER, hasAvatar INTEGER, hasBio INTEGER, bio TEXT, sessionAgeDays INTEGER, warmingHours INTEGER, trustScore INTEGER, dailyAddsUsed INTEGER, dailyAddsCap INTEGER, dailyDmsUsed INTEGER, floodWaitSeconds INTEGER, quarantineUntilIso TEXT, spamBotSummary TEXT, lastCheckedAt TEXT);
    CREATE TABLE leads (id TEXT PRIMARY KEY, workspace_id TEXT DEFAULT 'ws-default', userId TEXT, username TEXT, displayName TEXT);
    CREATE TABLE threads (id TEXT PRIMARY KEY, workspace_id TEXT DEFAULT 'ws-default', leadName TEXT, accountId TEXT);
    CREATE TABLE messages (id TEXT PRIMARY KEY, threadId TEXT, sender TEXT, text TEXT, timestamp TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, workspace_id TEXT DEFAULT 'ws-default', type TEXT, status TEXT);
    CREATE TABLE logs (id TEXT PRIMARY KEY, timestamp TEXT, severity TEXT, scenario TEXT, accountPhone TEXT, actionTaken TEXT);
    CREATE TABLE blacklist (id TEXT PRIMARY KEY, type TEXT, value TEXT, reason TEXT);
    CREATE TABLE scheduled_posts (id TEXT PRIMARY KEY, status TEXT, scheduleAtIso TEXT);
  `);
  runOmniSuiteMigrations(db);
  return db;
}

test('audit chain triggers block UPDATE/DELETE, verifyRbacAuditChain validates v2 and HMAC hashes', () => {
  const db = createInMemoryPlatformDb();
  const prevKey = process.env.OMNI_ENCRYPTION_KEY;
  try {
    delete process.env.OMNI_ENCRYPTION_KEY;
    const memSettings = new Map<string, unknown>();
    const repo = createPlatformRepository({
      db,
      sealSecret: (p) => (p ? `sealed:${p}` : null),
      unsealSecret: (s) => (s ? s.replace(/^sealed:/, '') : ''),
      getGlobalSetting: <T,>(k: string, fb: T) => (memSettings.has(k) ? (memSettings.get(k) as T) : fb),
      setGlobalSetting: (k, v) => {
        memSettings.set(k, v);
      },
      notifyStateChanged: () => {},
    });

    const ev1 = repo.appendRbacAuditEvent({
      workspaceId: 'ws-default',
      actorUserId: 'usr-owner-local',
      actorEmail: 'owner@ak-telehup.local',
      actorRole: 'owner',
      action: 'test.one',
      targetType: 'system',
      targetId: 't1',
      decision: 'allow',
    });
    assert.ok(ev1.entryHash.startsWith('v2:'));

    process.env.OMNI_ENCRYPTION_KEY = 'unit-test-hmac-secret';
    const ev2 = repo.appendRbacAuditEvent({
      workspaceId: 'ws-default',
      actorUserId: 'usr-owner-local',
      actorEmail: 'owner@ak-telehup.local',
      actorRole: 'owner',
      action: 'test.two',
      targetType: 'system',
      targetId: 't2',
      decision: 'allow',
      details: { pipe: 'a|b' },
    });
    assert.ok(ev2.entryHash.startsWith('v2h:'));

    const verification = repo.verifyRbacAuditChain();
    assert.equal(verification.valid, true);
    assert.equal(verification.totalChecked, 2);

    // SQLite append-only triggers must block mutation and deletion
    assert.throws(() => {
      db.prepare(`UPDATE rbac_audit_events SET action = 'tampered' WHERE id = ?`).run(ev1.id);
    }, /append-only/);
    assert.throws(() => {
      db.prepare(`DELETE FROM rbac_audit_events WHERE id = ?`).run(ev1.id);
    }, /append-only/);

    // Collision-free JSON framing distinguishes shifted delimiter payloads
    const hA = computeAuditChainHash('GENESIS', {
      id: 'ev-a',
      workspaceId: 'ws',
      actorUserId: 'u',
      actorEmail: 'a|b',
      actorRole: 'c',
      action: 'act',
      targetType: 't',
      targetId: '1',
      decision: 'allow',
      detailsJson: '{}',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const hB = computeAuditChainHash('GENESIS', {
      id: 'ev-a',
      workspaceId: 'ws',
      actorUserId: 'u',
      actorEmail: 'a',
      actorRole: 'b|c',
      action: 'act',
      targetType: 't',
      targetId: '1',
      decision: 'allow',
      detailsJson: '{}',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    assert.notEqual(hA, hB);
  } finally {
    if (prevKey === undefined) delete process.env.OMNI_ENCRYPTION_KEY;
    else process.env.OMNI_ENCRYPTION_KEY = prevKey;
    db.close();
  }
});

test('approval transition guards, totp URI aliases, and workspace empty-delete checks', () => {
  const db = createInMemoryPlatformDb();
  try {
    const memSettings = new Map<string, unknown>();
    const repo = createPlatformRepository({
      db,
      sealSecret: (p) => (p ? `sealed:${p}` : null),
      unsealSecret: (s) => (s ? s.replace(/^sealed:/, '') : ''),
      getGlobalSetting: <T,>(k: string, fb: T) => (memSettings.has(k) ? (memSettings.get(k) as T) : fb),
      setGlobalSetting: (k, v) => {
        memSettings.set(k, v);
      },
      notifyStateChanged: () => {},
    });

    // TOTP setup returns both aliases
    const totp = repo.setupUserTotp('usr-owner-local');
    assert.ok(totp.otpAuthUri.startsWith('otpauth://totp/'));
    assert.equal(totp.otpAuthUri, totp.otpauthUri);

    // Approval transitions: pending -> executed forbidden, pending -> approved -> executed allowed, double approve rejected
    const req1 = repo.createApprovalRequest('ws-default', {
      requestedByUserId: 'usr-op',
      requestedByName: 'Operator',
      actionType: 'bulk_export',
      targetResourceId: 'res-1',
      targetSummary: 'Export 50 leads',
      reason: 'Monthly backup export',
    });
    assert.throws(
      () =>
        repo.resolveApprovalRequest('ws-default', req1.id, {
          status: 'executed',
          reviewedByUserId: 'usr-owner-local',
          reviewedByName: 'Owner',
        }),
      /منفّذ|اعتماده|انتظار|حالة/
    );
    const approved = repo.resolveApprovalRequest('ws-default', req1.id, {
      status: 'approved',
      reviewedByUserId: 'usr-owner-local',
      reviewedByName: 'Owner',
    });
    assert.equal(approved.status, 'approved');
    assert.throws(
      () =>
        repo.resolveApprovalRequest('ws-default', req1.id, {
          status: 'approved',
          reviewedByUserId: 'usr-owner-local',
          reviewedByName: 'Owner',
        }),
      /انتظار|مسبقاً|حالة/
    );
    const executed = repo.resolveApprovalRequest('ws-default', req1.id, {
      status: 'executed',
      reviewedByUserId: 'usr-owner-local',
      reviewedByName: 'Owner',
    });
    assert.equal(executed.status, 'executed');

    // deleteWorkspaceIfEmpty blocks deletion when leads exist, and cleans platform_sessions when empty
    const ws2 = repo.createWorkspace({ name: 'Delete Check', ownerUserId: 'usr-owner-local' });
    db.prepare(`INSERT INTO leads (id, workspace_id, userId, username, displayName) VALUES ('l1', ?, '1', 'u1', 'Lead 1')`).run(ws2.id);
    const listWithLead = repo.listWorkspaces(true).find((w) => w.id === ws2.id);
    assert.equal(listWithLead?.blockingDataCount, 1);
    assert.equal(listWithLead?.dataCounts?.leads, 1);
    assert.throws(() => repo.deleteWorkspaceIfEmpty(ws2.id), /بيانات|فارغة|leads|عملاء/);

    db.prepare(`DELETE FROM leads WHERE id = 'l1'`).run();
    db.prepare(
      `INSERT INTO platform_sessions (id, token_hash, user_id, active_workspace_id, expires_at, created_at, last_seen_at)
       VALUES ('sess-ws2', 'hash-ws2', 'usr-owner-local', ?, '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
    ).run(ws2.id);
    repo.deleteWorkspaceIfEmpty(ws2.id);
    const remainingSessions = db
      .prepare(`SELECT COUNT(*) AS c FROM platform_sessions WHERE active_workspace_id = ?`)
      .get(ws2.id) as { c: number };
    assert.equal(remainingSessions.c, 0);
  } finally {
    db.close();
  }
});

test('isPrivateOrLoopbackIp blocks expanded IPv6, NAT64, discard, and IPv4-compatible forms', () => {
  assert.equal(isPrivateOrLoopbackIp('0:0:0:0:0:0:0:1'), true);
  assert.equal(isPrivateOrLoopbackIp('0:0:0:0:0:0:0:0'), true);
  assert.equal(isPrivateOrLoopbackIp('64:ff9b::1'), true);
  assert.equal(isPrivateOrLoopbackIp('100::1'), true);
  assert.equal(isPrivateOrLoopbackIp('::127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('8.8.8.8'), false);
});

test('operationsRepo saveNotificationSettings guards NaN numeric fields and invalid minSeverity', () => {
  const db = createInMemoryPlatformDb();
  runOperationsMigrations(db);
  try {
    const opsRepo = createOperationsRepository({
      db,
      getCurrentWorkspaceId: (explicit) => explicit || 'ws-default',
      sealSecret: (p) => `sealed:${p}`,
      unsealSecret: (s) => (s ? s.replace(/^sealed:/, '') : ''),
      notifyStateChanged: () => {},
    });
    const saved = opsRepo.saveNotificationSettings({
      autoBackupIntervalHours: Number.NaN,
      retentionDays: Number.NaN,
      minSeverity: 'invalid' as 'info',
    });
    assert.ok(Number.isFinite(saved.autoBackupIntervalHours));
    assert.ok(saved.autoBackupIntervalHours >= 1 && saved.autoBackupIntervalHours <= 168);
    assert.ok(Number.isFinite(saved.retentionDays));
    assert.ok(saved.retentionDays >= 7 && saved.retentionDays <= 3650);
    assert.ok(['info', 'warning', 'critical'].includes(saved.minSeverity));
  } finally {
    db.close();
  }
});

