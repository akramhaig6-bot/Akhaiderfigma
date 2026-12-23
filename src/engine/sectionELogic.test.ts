import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROTATION_EXCLUSION_RULES,
  DEFAULT_ROTATION_NOTIFICATION_SETTINGS,
  ROTATION_PROFILES,
  buildRotationAnalytics,
  computeEffectiveDailyCap,
  computeNextResetCountdown,
  detectDeadStalledTasks,
  evaluateDutyCycle,
  evaluateRotationExclusions,
  sampleTimingDelayMs,
  shouldAllowRotationNotification,
} from './growthLogic.ts';

test('E1: evaluateDutyCycle bypasses under 4 active accounts and activates at >= 4', () => {
  const small = evaluateDutyCycle({ activeAccountCount: 3, restRatio: 0.3 });
  assert.equal(small.active, false);
  assert.equal(small.bypassed, true);
  assert.equal(small.restingCount, 0);
  assert.equal(small.workingCount, 3);
  assert.ok(small.warningAr && small.warningAr.includes('3'));

  const large = evaluateDutyCycle({ activeAccountCount: 10, restRatio: 0.3 });
  assert.equal(large.active, true);
  assert.equal(large.bypassed, false);
  assert.equal(large.restingCount, 3);
  assert.equal(large.workingCount, 7);
});

test('E2: rotation profiles remain clamped by computeEffectiveDailyCap (Conflict #5)', () => {
  const intensive = ROTATION_PROFILES.intensive;
  assert.equal(intensive.suggestedDailyCap, 40);
  const clamped = computeEffectiveDailyCap({
    manualCap: intensive.suggestedDailyCap,
    ageDays: 20, // < 30 days => ageTierCap = 10
    dayIndex: 6,
    schedule: [5, 10, 15, 25, 35, 40],
    hardMax: 40,
  });
  assert.equal(clamped.effectiveCap, 10);
  assert.equal(clamped.governingReason, 'age_tier');
});

test('E3: sampleTimingDelayMs is deterministic with custom rng and respects profile bounds', () => {
  const seq = [0.5, 0.5];
  let idx = 0;
  const rng = () => seq[idx++ % seq.length];

  const stealthMs = sampleTimingDelayMs({ profile: 'stealth', rng });
  const fastMs = sampleTimingDelayMs({ profile: 'fast', rng });
  assert.ok(stealthMs > fastMs);
  assert.equal(stealthMs, 165000); // midpoint of 110..220s, no micro pause (0.5 >= 0.25)
  assert.equal(fastMs, 25000); // midpoint of 15..35s

  // Micro-pause triggers when r2 < microPauseChance
  const burstSeq = [0.5, 0.1];
  let bIdx = 0;
  const burstMs = sampleTimingDelayMs({ profile: 'burst', rng: () => burstSeq[bIdx++ % burstSeq.length] });
  assert.ok(burstMs > 20000); // base + micro pause bonus
});

test('E6: detectDeadStalledTasks excludes scheduled_sleep and future nextRunAt waveRest tasks', () => {
  const now = 1_700_000_000_000;
  const thirtyMinAgo = now - 30 * 60_000;
  const tenMinAhead = now + 10 * 60_000;

  const stalled = detectDeadStalledTasks(
    [
      { id: 't1', title: 'Stalled Task', status: 'running', configJson: JSON.stringify({ nextRunAt: thirtyMinAgo }) },
      { id: 't2', title: 'Sleeping Task', status: 'scheduled_sleep', configJson: JSON.stringify({ nextRunAt: thirtyMinAgo }) },
      { id: 't3', title: 'Wave Rest Task', status: 'running', configJson: JSON.stringify({ nextRunAt: tenMinAhead }) },
      { id: 't4', title: 'Completed Task', status: 'completed', configJson: JSON.stringify({ nextRunAt: thirtyMinAgo }) },
    ],
    now
  );

  assert.equal(stalled.length, 1);
  assert.equal(stalled[0].taskId, 't1');
  assert.equal(stalled[0].idleMinutes, 30);
});

test('E7: evaluateRotationExclusions enforces all 7 rules plus manual exclusion', () => {
  const base = {
    state: 'Active',
    healthScore: 85,
    proxyId: 'px-1',
    dailyAddsUsed: 2,
    effectiveDailyCap: 10,
    ageDays: 60,
    mutualContactsOnly: false,
  };
  assert.equal(evaluateRotationExclusions(base, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, false);

  assert.equal(evaluateRotationExclusions({ ...base, state: 'FloodWait' }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, state: 'PeerFlood' }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, healthScore: 40 }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, proxyId: null }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, dailyAddsUsed: 10 }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, ageDays: 2 }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, mutualContactsOnly: true }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
  assert.equal(evaluateRotationExclusions({ ...base, excludedReason: 'اختبار' }, DEFAULT_ROTATION_EXCLUSION_RULES).excluded, true);
});

test('E8: computeNextResetCountdown returns HH:MM:SS aligned to timezone', () => {
  const dt = new Date('2026-06-01T22:30:15.000Z');
  const utc = computeNextResetCountdown(dt, 'UTC');
  assert.equal(utc.label, '01:29:45');
  assert.equal(utc.timezone, 'UTC');

  const riyadh = computeNextResetCountdown(dt, 'Asia/Riyadh'); // UTC+3 => 01:30:15 next day
  assert.equal(riyadh.hours, 22);
  assert.equal(riyadh.minutes, 29);
  assert.equal(riyadh.seconds, 45);
  assert.equal(riyadh.timezone, 'Asia/Riyadh');
});

test('E10: buildRotationAnalytics aggregates switches, busy skips, rotations, and timeouts', () => {
  const res = buildRotationAnalytics([
    { action: 'forced_switch', outcome: 'rotated', actor_phone: '+100', created_at: '2026-06-01T10:00:00Z' },
    { action: 'busy_lock_skip', outcome: 'skipped', actor_phone: '+100', created_at: '2026-06-01T10:05:00Z' },
    { action: 'destination_rotated', outcome: 'rotated', actor_phone: '+200', created_at: '2026-06-02T11:00:00Z' },
    { action: 'latency_timeout', outcome: 'deferred', actor_phone: '+200', created_at: '2026-06-02T11:10:00Z' },
  ]);
  assert.equal(res.totalEvents, 4);
  assert.equal(res.forcedSwitches, 1);
  assert.equal(res.busyLockSkips, 1);
  assert.equal(res.destinationRotations, 1);
  assert.equal(res.deferredTimeouts, 1);
  assert.equal(res.byAccount.length, 2);
  assert.equal(res.byDay.length, 2);
});

test('E11: shouldAllowRotationNotification enforces mandatory minIntervalSec >= 60', () => {
  const now = 1_700_000_000_000;
  const settings = { ...DEFAULT_ROTATION_NOTIFICATION_SETTINGS, onForcedSwitch: true, minIntervalSec: 10 }; // tries 10s, clamped to 60s
  assert.equal(
    shouldAllowRotationNotification({ eventKey: 'onForcedSwitch', settings, lastSentAtMs: now - 30_000, nowMs: now }),
    false
  );
  assert.equal(
    shouldAllowRotationNotification({ eventKey: 'onForcedSwitch', settings, lastSentAtMs: now - 65_000, nowMs: now }),
    true
  );
  assert.equal(
    shouldAllowRotationNotification({
      eventKey: 'onAccountSwitch',
      settings: { ...settings, onAccountSwitch: false },
      lastSentAtMs: 0,
      nowMs: now,
    }),
    false
  );
});
