import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveWindow } from './omniLogic';
import { computeScoreBandEligibility, DEFAULT_HEALTH_POLICY } from './operationsLogic';
import { buildGradualWarmingMatrix, isWarmingPlanDueForDay } from './warmingAndScraperLogic';
import {
  computeAdaptiveDelayState,
  evaluateDutyCycle,
  sampleTimingDelayMs,
  scoreAccountForInvite,
} from './growthLogic';
import type { WorkSchedule } from '../types/omni';

test('effectiveWindow honors custom nightLockStartHour and nightLockEndHour', () => {
  const base: WorkSchedule = {
    enabled: false,
    startHour: '00:00',
    endHour: '23:59',
    timezone: 'UTC',
    activeDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    nightLockEnabled: true,
    nightLockStartHour: '02:00',
    nightLockEndHour: '04:00',
  };
  // 01:00 UTC should be ALLOWED under custom 02:00-04:00 night lock (was blocked under default 00:00-06:00)
  const at0100 = new Date('2026-01-05T01:00:00Z');
  assert.equal(effectiveWindow(null, base, at0100).allowed, true);
  // 03:00 UTC should be BLOCKED under custom 02:00-04:00 night lock
  const at0300 = new Date('2026-01-05T03:00:00Z');
  assert.equal(effectiveWindow(null, base, at0300).allowed, false);
});

test('computeScoreBandEligibility honors custom bandFullMin/bandNoBulkMin/bandNoJoinMin', () => {
  const customPolicy = {
    ...DEFAULT_HEALTH_POLICY,
    bandFullMin: 90,
    bandNoBulkMin: 60,
    bandNoJoinMin: 30,
  };
  // Score 85 is full under default (80), but restricted under custom (90)
  assert.equal(computeScoreBandEligibility(85, DEFAULT_HEALTH_POLICY).allowFullAutomation, true);
  assert.equal(computeScoreBandEligibility(85, customPolicy).allowFullAutomation, false);
  // Score 55 is no-bulk under default (50), but no-join under custom (60)
  assert.equal(computeScoreBandEligibility(55, DEFAULT_HEALTH_POLICY).allowGroupJoin, true);
  assert.equal(computeScoreBandEligibility(55, customPolicy).allowGroupJoin, false);
  // Score 28 is no-join under default (25), but outbound-stopped under custom (30)
  assert.equal(computeScoreBandEligibility(28, DEFAULT_HEALTH_POLICY).allowOutbound, true);
  assert.equal(computeScoreBandEligibility(28, customPolicy).allowOutbound, false);
});

test('buildGradualWarmingMatrix & isWarmingPlanDueForDay honor custom days and cooldownHours', () => {
  const matrix = buildGradualWarmingMatrix('14d', 10);
  assert.equal(matrix.length, 10);
  assert.equal(matrix[0].day, 1);
  assert.equal(matrix[9].day, 10);

  const now = Date.parse('2026-06-10T12:00:00Z');
  const twelveHoursAgo = new Date(now - 12 * 3600 * 1000).toISOString();
  // Default 23h cooldown -> NOT due after 12h
  assert.equal(isWarmingPlanDueForDay(twelveHoursAgo, now), false);
  // Custom 8h cooldown -> DUE after 12h
  assert.equal(isWarmingPlanDueForDay(twelveHoursAgo, now, 8), true);
  // Custom 18h cooldown -> NOT due after 12h
  assert.equal(isWarmingPlanDueForDay(twelveHoursAgo, now, 18), false);
});

test('scoreAccountForInvite honors custom weights and saturation windows', () => {
  const now = Date.parse('2026-06-10T12:00:00Z');
  const acc = {
    id: 'acc-1',
    healthScore: 100,
    dailyAddsUsed: 0,
    effectiveDailyCap: 20,
    ageDays: 100,
    lastUsedAtMs: now - 2 * 3600 * 1000,
    isMemberOfTargetGroup: true,
  };
  const custom = scoreAccountForInvite(acc, now, {
    health: 50,
    quota: 10,
    age: 10,
    recency: 10,
    membership: 20,
    ageSaturationDays: 100,
    recencySaturationHours: 2,
  });
  assert.equal(custom.breakdown.health, 50);
  assert.equal(custom.breakdown.quota, 10);
  assert.equal(custom.breakdown.age, 10);
  assert.equal(custom.breakdown.recency, 10);
  assert.equal(custom.breakdown.membership, 20);
  assert.equal(custom.score, 100);
});

test('computeAdaptiveDelayState honors custom stepMultiplierPct, maxMultiplier, decayEveryCleanOps', () => {
  const flooded = computeAdaptiveDelayState({
    currentMultiplier: 1.0,
    cleanOpsSinceFlood: 5,
    event: 'flood',
    stepMultiplierPct: 50,
    maxMultiplier: 4.0,
    decayEveryCleanOps: 15,
  });
  assert.equal(flooded.multiplier, 1.5);
  assert.equal(flooded.cleanOpsSinceFlood, 0);

  const decayed = computeAdaptiveDelayState({
    currentMultiplier: 1.5,
    cleanOpsSinceFlood: 14,
    event: 'clean',
    stepMultiplierPct: 50,
    maxMultiplier: 4.0,
    decayEveryCleanOps: 15,
  });
  assert.equal(decayed.multiplier, 1.0);
  assert.equal(decayed.cleanOpsSinceFlood, 0);
});

test('sampleTimingDelayMs supports custom profile, microPauseChancePct, and microPauseBonusSec', () => {
  const ms = sampleTimingDelayMs({
    profile: 'custom',
    minSec: 20,
    maxSec: 20,
    rng: () => 0.0,
    microPauseChancePct: 100,
    microPauseBonusSec: 40,
  });
  // bell = 0 -> delaySec = 20; r2=0 < 1.0 -> + 40 * 0.5 = 40s -> 40000ms (with minHi = 21 -> ~40000ms)
  assert.equal(ms, 40000);
});

test('evaluateDutyCycle prints dynamic rest ratio in bypass warning', () => {
  const res = evaluateDutyCycle({ activeAccountCount: 2, restRatio: 0.4, minFleetSize: 5 });
  assert.equal(res.bypassed, true);
  assert.ok(res.warningAr?.includes('40%'));
  assert.ok(res.warningAr?.includes('5'));
});
