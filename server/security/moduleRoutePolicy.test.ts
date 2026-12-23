import test from 'node:test';
import assert from 'node:assert/strict';
import { isExemptApiPath, resolveApiModuleRequirement } from './moduleRoutePolicy';
import { hasModuleAccess, SYSTEM_ROLE_DEFINITIONS } from '../../src/engine/platformRbacLogic';
import type { OperatorContextSummary } from '../../src/types/omni';

function makeCtx(roleSlug: 'owner' | 'admin' | 'supervisor' | 'operator' | 'viewer'): OperatorContextSummary {
  const def = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === roleSlug)!;
  return {
    authenticated: true,
    authRequired: true,
    authMode: 'session_token',
    user: {
      id: `usr-${roleSlug}`,
      email: `${roleSlug}@test.local`,
      displayName: roleSlug,
      isPlatformOwner: roleSlug === 'owner',
      isActive: true,
      totpEnabled: false,
      failedLoginAttempts: 0,
      createdAt: new Date().toISOString(),
    },
    activeWorkspaceId: 'ws-default',
    activeRoleSlug: roleSlug,
    activeRoleNameAr: def.nameAr,
    effectiveModulePermissions: def.modulePermissions,
    effectiveSensitivePermissions: def.sensitivePermissions,
    scopedAccountIds: [],
    scopedFolderIds: [],
    membershipExpiresAt: null,
  };
}

test('resolveApiModuleRequirement exempts bootstrap/auth/approval submission routes', () => {
  assert.equal(resolveApiModuleRequirement('GET', '/health'), null);
  assert.equal(resolveApiModuleRequirement('GET', '/state'), null);
  assert.equal(resolveApiModuleRequirement('GET', '/events'), null);
  assert.equal(resolveApiModuleRequirement('GET', '/telemetry'), null);
  assert.equal(resolveApiModuleRequirement('POST', '/platform/auth/login'), null);
  assert.equal(resolveApiModuleRequirement('POST', '/platform/invitations/accept'), null);
  assert.equal(resolveApiModuleRequirement('POST', '/platform/approvals'), null);
  assert.equal(resolveApiModuleRequirement('POST', '/platform/auth/totp/setup'), null);
});

test('resolveApiModuleRequirement maps core and modular routes accurately', () => {
  assert.deepEqual(resolveApiModuleRequirement('GET', '/accounts-hub/settings'), { moduleId: 'accounts_hub', level: 'read' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/accounts/123/spambot'), { moduleId: 'health_protection', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('DELETE', '/blacklist/b1'), { moduleId: 'health_protection', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/proxies/check-all'), { moduleId: 'proxies_hub', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/warmer/mesh-chat'), { moduleId: 'warmer', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/scraper-hub/jobs'), { moduleId: 'scraper', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/leads/l1/dm-fallback'), { moduleId: 'messaging', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/leads/deduplicate'), { moduleId: 'audience', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth-hub/campaigns/launch'), { moduleId: 'adder', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth/vote-poll'), { moduleId: 'engagement', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth/join-leave'), { moduleId: 'adder', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth/neurocomment'), { moduleId: 'messaging', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth/react-post'), { moduleId: 'publishing', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/adder/clone-group'), { moduleId: 'creation_tools', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/ops/platform/api-keys'), { moduleId: 'platform', level: 'write' });
  assert.deepEqual(resolveApiModuleRequirement('GET', '/ops/analytics/full'), { moduleId: 'analytics', level: 'read' });
});

test('module RBAC blocks viewer writes and operator platform/accounts_hub writes', () => {
  const viewer = makeCtx('viewer');
  const operator = makeCtx('operator');
  const owner = makeCtx('owner');

  const writeProxy = resolveApiModuleRequirement('POST', '/proxies')!;
  assert.equal(hasModuleAccess(viewer, writeProxy.moduleId, writeProxy.level), false);
  assert.equal(hasModuleAccess(operator, writeProxy.moduleId, writeProxy.level), false);
  assert.equal(hasModuleAccess(owner, writeProxy.moduleId, writeProxy.level), true);

  const readProxy = resolveApiModuleRequirement('GET', '/ops/proxies/pools')!;
  assert.equal(hasModuleAccess(viewer, readProxy.moduleId, readProxy.level), true);
  assert.equal(hasModuleAccess(operator, readProxy.moduleId, readProxy.level), true);

  const writeCampaign = resolveApiModuleRequirement('POST', '/campaigns/start')!;
  assert.equal(hasModuleAccess(operator, writeCampaign.moduleId, writeCampaign.level), true);
  assert.equal(hasModuleAccess(viewer, writeCampaign.moduleId, writeCampaign.level), false);

  const readPlatform = resolveApiModuleRequirement('GET', '/platform/overview')!;
  assert.equal(hasModuleAccess(operator, readPlatform.moduleId, readPlatform.level), false);
  assert.equal(hasModuleAccess(viewer, readPlatform.moduleId, readPlatform.level), true);
});

test('isExemptApiPath allows only explicit exempt routes so unknown routes fail closed', () => {
  assert.equal(isExemptApiPath('/health'), true);
  assert.equal(isExemptApiPath('/state'), true);
  assert.equal(isExemptApiPath('/platform/auth/login'), true);
  assert.equal(isExemptApiPath('/platform/auth/totp/setup'), true);
  assert.equal(isExemptApiPath('/platform/auth/totp/verify'), true);
  assert.equal(isExemptApiPath('/platform/auth/totp/disable'), true);

  assert.equal(isExemptApiPath('/unknown-admin-route'), false);
  assert.equal(resolveApiModuleRequirement('POST', '/unknown-admin-route'), null);
  assert.equal(isExemptApiPath('/proxies'), false);
  assert.equal(isExemptApiPath('/accounts-hub/settings'), false);
});
