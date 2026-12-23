import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTrustScore } from './omniLogic';
import {
  UNIFIED_READINESS_THRESHOLD,
  computeDiverseHumanDelayMs,
  evaluateAccountWarmingEligibility,
  formatWarmingCooldownRemaining,
  pickDiverseMeshDialogue,
  pickDiverseReactionEmoji,
} from './warmingAndScraperLogic';
import {
  computeHealthDeductions,
  evaluateCircuitBreaker,
} from './operationsLogic';
import { resolveApiModuleRequirement } from '../../server/security/moduleRoutePolicy';

test('WH-01: calculateTrustScore applies proxy, unknown session, and floodWait24h penalties when explicit risk inputs are provided', () => {
  const base = {
    sessionAgeDays: 30,
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    warmingHours: 12,
    state: 'Active' as const,
  };
  const healthyScore = calculateTrustScore({
    ...base,
    proxyId: 'px-1',
    residentialProxyMode: true,
    unknownSessionsCount: 0,
    floodWaitEvents24h: 0,
  });
  const riskyScore = calculateTrustScore({
    ...base,
    proxyId: null,
    residentialProxyMode: false,
    unknownSessionsCount: 2,
    floodWaitEvents24h: 3,
  });
  assert.ok(healthyScore >= UNIFIED_READINESS_THRESHOLD);
  assert.ok(riskyScore < healthyScore, `Expected risky (${riskyScore}) < healthy (${healthyScore})`);
});

test('WH-02: evaluateAccountWarmingEligibility blocks restricted, disabled, archived, reserve, and disconnected accounts', () => {
  assert.equal(evaluateAccountWarmingEligibility({ state: 'Active', hasConnectedSession: true }, { requireConnected: true }).eligible, true);
  assert.equal(evaluateAccountWarmingEligibility({ state: 'Warming', hasConnectedSession: true }, { requireConnected: true }).eligible, true);

  const blockedStates = [
    ['Banned', 'banned'],
    ['Frozen', 'frozen'],
    ['Session Revoked', 'session_revoked'],
    ['PeerFlood', 'peer_flood'],
    ['FloodWait', 'flood_wait'],
    ['Quarantined', 'quarantined'],
    ['Proxy Dead', 'proxy_dead'],
  ] as const;

  for (const [state, code] of blockedStates) {
    const res = evaluateAccountWarmingEligibility({ state, hasConnectedSession: true }, { requireConnected: true });
    assert.equal(res.eligible, false, `${state} must be blocked`);
    assert.equal(res.reasonCode, code);
  }

  assert.equal(evaluateAccountWarmingEligibility({ state: 'Active', isDisabled: true }).reasonCode, 'disabled');
  assert.equal(evaluateAccountWarmingEligibility({ state: 'Active', isArchived: true }).reasonCode, 'archived');
  assert.equal(evaluateAccountWarmingEligibility({ state: 'Active', role: 'reserve' }).reasonCode, 'reserve_role');
  assert.equal(
    evaluateAccountWarmingEligibility({ state: 'Active', hasConnectedSession: false }, { requireConnected: true }).reasonCode,
    'disconnected'
  );
  assert.equal(
    evaluateAccountWarmingEligibility({ state: 'Active', hasConnectedSession: false }, { requireConnected: false }).eligible,
    true
  );
});

test('WH-03: formatWarmingCooldownRemaining returns due state and human-readable Arabic countdown', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');
  assert.equal(formatWarmingCooldownRemaining(null, 23, now).due, true);
  assert.equal(formatWarmingCooldownRemaining('invalid-date', 23, now).due, true);

  const twentyFourHrsAgo = new Date(now - 24 * 3600_000).toISOString();
  const dueRes = formatWarmingCooldownRemaining(twentyFourHrsAgo, 23, now);
  assert.equal(dueRes.due, true);
  assert.equal(dueRes.remainingMs, 0);

  const twentyHrsAgo = new Date(now - 20 * 3600_000).toISOString();
  const waitRes = formatWarmingCooldownRemaining(twentyHrsAgo, 23, now);
  assert.equal(waitRes.due, false);
  assert.ok(waitRes.labelAr.includes('3 س'));

  const minAgo = new Date(now - (22.5 * 3600_000)).toISOString();
  const minsRes = formatWarmingCooldownRemaining(minAgo, 23, now);
  assert.equal(minsRes.due, false);
  assert.ok(minsRes.labelAr.includes('دقيقة'));
});

test('WH-04: diverse mesh dialogues, reaction rotation, and jitter delays stay varied and bounded', () => {
  const d0 = pickDiverseMeshDialogue(0);
  const d1 = pickDiverseMeshDialogue(1);
  const d16 = pickDiverseMeshDialogue(16);
  assert.notEqual(d0.line1, d1.line1);
  assert.equal(d0.line1, d16.line1);
  assert.ok(d0.line1.length > 0 && d0.line2.length > 0);

  assert.equal(pickDiverseReactionEmoji('', 1), undefined);
  const autoEmoji = pickDiverseReactionEmoji('auto', 2);
  assert.ok(autoEmoji && autoEmoji.length > 0);
  assert.equal(pickDiverseReactionEmoji('🔥', 0), '🔥');
  assert.ok(pickDiverseReactionEmoji('🔥', 1));

  assert.equal(computeDiverseHumanDelayMs(2, 10, 0), 2000);
  assert.equal(computeDiverseHumanDelayMs(2, 10, 1), 10000);
  assert.equal(computeDiverseHumanDelayMs(2, 10, 0.5), 6000);
  assert.equal(computeDiverseHumanDelayMs(0.1, 0.1, 0.5), 500);
});

test('WH-05: computeHealthDeductions & evaluateCircuitBreaker enforce caps, bans, and flood windows', () => {
  const banned = computeHealthDeductions({
    baseScore: 95,
    floodWaits7d: 0,
    spamReports: 0,
    failedChecks: 0,
    authKeyErrors: 0,
    cleanChecksSincePenalty: 10,
    isBanned: true,
  });
  assert.equal(banned.score, 0);

  const capped = computeHealthDeductions({
    baseScore: 100,
    floodWaits7d: 10,
    spamReports: 5,
    failedChecks: 0,
    authKeyErrors: 0,
    cleanChecksSincePenalty: 1,
  });
  // FloodWait cap = 45, SpamReport cap = 60, recovery = 5 => clamp(100 - 105 + 5, 0, 100) = 0
  assert.equal(capped.totalDeduction, 105);
  assert.equal(capped.score, 0);

  assert.equal(
    evaluateCircuitBreaker({ state: 'Active', healthScore: 85, consecutiveErrors: 0, floodWaitsInHour: 0 }),
    'closed'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'Active', healthScore: 85, consecutiveErrors: 10, floodWaitsInHour: 0 }),
    'open'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'Active', healthScore: 85, consecutiveErrors: 0, floodWaitsInHour: 3 }),
    'open'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'FloodWait', healthScore: 70, consecutiveErrors: 0, floodWaitsInHour: 1 }),
    'half_open'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'PeerFlood', healthScore: 60, consecutiveErrors: 0, floodWaitsInHour: 0 }),
    'open'
  );
});

test('WH-06: resolveApiModuleRequirement routes warmer and health_protection endpoints accurately (F-04)', () => {
  assert.deepEqual(resolveApiModuleRequirement('POST', '/accounts/acc-1/warm-action'), {
    moduleId: 'warmer',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/accounts/acc-1/warming'), {
    moduleId: 'warmer',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('PATCH', '/accounts-hub/accounts/acc-1/warming-plan'), {
    moduleId: 'warmer',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/accounts/bulk-health-check'), {
    moduleId: 'health_protection',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/accounts/acc-1/release-quarantine'), {
    moduleId: 'health_protection',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/growth-hub/failed-targets/blacklist'), {
    moduleId: 'health_protection',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('POST', '/blacklist/bulk'), {
    moduleId: 'health_protection',
    level: 'write',
  });
  assert.deepEqual(resolveApiModuleRequirement('PATCH', '/warmer/plans/acc-1'), {
    moduleId: 'warmer',
    level: 'write',
  });
});
