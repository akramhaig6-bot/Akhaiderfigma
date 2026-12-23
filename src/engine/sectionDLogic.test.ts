import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoSelectAndDistributeAccounts,
  buildAdderAnalytics,
  computeAdaptiveDelayState,
  deduplicateInviteTargets,
  scoreAccountForInvite,
  shouldForceAccountSwitch,
} from './growthLogic.ts';

test('D3: shouldForceAccountSwitch respects threshold and minimum 2 accounts', () => {
  assert.equal(shouldForceAccountSwitch({ opsSinceLastSwitch: 5, threshold: 5, eligibleAccountCount: 2 }), true);
  assert.equal(shouldForceAccountSwitch({ opsSinceLastSwitch: 4, threshold: 5, eligibleAccountCount: 2 }), false);
  assert.equal(shouldForceAccountSwitch({ opsSinceLastSwitch: 10, threshold: 5, eligibleAccountCount: 1 }), false);
  assert.equal(shouldForceAccountSwitch({ opsSinceLastSwitch: 10, threshold: 0, eligibleAccountCount: 3 }), false);
});

test('D4: computeAdaptiveDelayState increases +30% on FloodWait capped at 3.0x and decays after 50 clean ops', () => {
  const f1 = computeAdaptiveDelayState({ currentMultiplier: 1.0, cleanOpsSinceFlood: 12, event: 'flood' });
  assert.equal(f1.multiplier, 1.3);
  assert.equal(f1.cleanOpsSinceFlood, 0);

  let cur = 1.0;
  for (let i = 0; i < 10; i++) {
    cur = computeAdaptiveDelayState({ currentMultiplier: cur, cleanOpsSinceFlood: 0, event: 'flood' }).multiplier;
  }
  assert.equal(cur, 3.0);

  let state = { multiplier: 1.3, cleanOpsSinceFlood: 48 };
  const c1 = computeAdaptiveDelayState({ currentMultiplier: state.multiplier, cleanOpsSinceFlood: state.cleanOpsSinceFlood, event: 'clean' });
  assert.equal(c1.multiplier, 1.3);
  assert.equal(c1.cleanOpsSinceFlood, 49);

  const c2 = computeAdaptiveDelayState({ currentMultiplier: c1.multiplier, cleanOpsSinceFlood: c1.cleanOpsSinceFlood, event: 'clean' });
  assert.equal(c2.multiplier, 1.0);
  assert.equal(c2.cleanOpsSinceFlood, 0);
  assert.equal(c2.changed, true);
});

test('D6: scoreAccountForInvite computes exact 5-weight breakdown (30/25/20/15/10)', () => {
  const now = 1_000_000_000;
  const s = scoreAccountForInvite(
    {
      id: 'a1',
      healthScore: 100,
      dailyAddsUsed: 0,
      effectiveDailyCap: 20,
      ageDays: 365,
      lastUsedAtMs: now - 6 * 3600 * 1000,
      isMemberOfTargetGroup: true,
    },
    now
  );
  assert.equal(s.breakdown.health, 30);
  assert.equal(s.breakdown.quota, 25);
  assert.equal(s.breakdown.age, 20);
  assert.equal(s.breakdown.recency, 15);
  assert.equal(s.breakdown.membership, 10);
  assert.equal(s.score, 100);
});

test('D5: autoSelectAndDistributeAccounts distributes targets respecting remaining quota', () => {
  const alloc = autoSelectAndDistributeAccounts(
    [
      { id: 'a1', healthScore: 95, dailyAddsUsed: 0, effectiveDailyCap: 10, ageDays: 200, isMemberOfTargetGroup: true },
      { id: 'a2', healthScore: 80, dailyAddsUsed: 5, effectiveDailyCap: 10, ageDays: 90, isMemberOfTargetGroup: false },
      { id: 'a3', healthScore: 50, dailyAddsUsed: 10, effectiveDailyCap: 10, ageDays: 30 }, // exhausted
    ],
    12,
    { nowMs: 1_000_000_000 }
  );
  assert.equal(alloc.length, 2);
  const sum = alloc.reduce((acc, x) => acc + x.allocatedTargets, 0);
  assert.equal(sum, 12);
  for (const row of alloc) {
    assert.ok(row.allocatedTargets <= row.remainingQuota);
  }
});

test('D8: deduplicateInviteTargets removes duplicate usernames, ids, and phones with exact counter', () => {
  const res = deduplicateInviteTargets([
    { username: '@Alice', source: 's1' },
    { username: 'alice', source: 's2' },
    { userId: '12345', source: 's1' },
    { phone: '+966 500 000 001', source: 's1' },
    { phone: '966500000001', source: 's2' },
  ]);
  assert.equal(res.rawCount, 5);
  assert.equal(res.uniqueCount, 3);
  assert.equal(res.duplicatesRemoved, 2);
});

test('D12: buildAdderAnalytics aggregates counts, rates, error codes, and destinations', () => {
  const summary = buildAdderAnalytics([
    { status: 'added', account_phone: '+1', destination_handle: '@g1', created_at: '2026-12-10T10:00:00Z' },
    { status: 'failed', account_phone: '+1', destination_handle: '@g1', error_code: 'FloodWaitError', created_at: '2026-12-10T11:00:00Z' },
    { status: 'skipped', account_phone: '+2', destination_handle: '@g2', error_code: 'UserPrivacyRestrictedError', created_at: '2026-12-11T09:00:00Z' },
  ]);
  assert.equal(summary.total, 3);
  assert.equal(summary.added, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.successRatePct, 33);
  assert.equal(summary.byAccount.length, 2);
  assert.equal(summary.byDestination.length, 2);
  assert.equal(summary.byErrorCode.length, 2);
});
