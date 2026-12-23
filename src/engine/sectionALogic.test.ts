import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_ACCOUNT_ROLES,
  DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  deriveGrowthRoleFromAccountRole,
  isRoleEligibleForModule,
} from './accountVaultLogic';
import {
  effectiveWindow,
  isLeadBlacklisted,
  isWithinWorkSchedule,
} from './omniLogic';
import {
  computeAgeTierCap,
  computeEffectiveDailyCap,
} from './growthLogic';
import type { BlacklistRule } from '../types/omni';

// --- A1: Unified Roles + Role Tags ---
test('A1: AccountRole includes primary, scraper_only, adder_only and isolates reserve', () => {
  assert.ok(ALL_ACCOUNT_ROLES.includes('primary'));
  assert.ok(ALL_ACCOUNT_ROLES.includes('scraper_only'));
  assert.ok(ALL_ACCOUNT_ROLES.includes('adder_only'));
  assert.equal(isRoleEligibleForModule('reserve', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('reserve', 'scraper', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('reserve', 'warmer', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('scraper_only', 'scraper', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('scraper_only', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('adder_only', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('adder_only', 'messaging', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('adder_only', 'scraper', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('primary', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('primary', 'publishing', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(deriveGrowthRoleFromAccountRole('primary'), 'backup');
  assert.equal(deriveGrowthRoleFromAccountRole('reserve'), 'backup');
  assert.equal(deriveGrowthRoleFromAccountRole('adder_only'), 'inviter');
  assert.equal(deriveGrowthRoleFromAccountRole('scraper_only'), 'assistant');
});

// --- A2 & A3: Unified Scoped Blacklist + DM Fallback Protection ---
test('A2 & A3: privacy_restricted user with adder_only scope is blocked from adder but NOT blocked from dm', () => {
  const lead = {
    userId: '777888',
    username: '@private_user',
    displayName: 'Private Member',
    bio: '',
  };
  const rules: BlacklistRule[] = [
    {
      id: 'bl-1',
      type: 'username',
      value: '@private_user',
      reason: 'privacy_restricted',
      scope: 'adder_only',
      addedBy: 'auto',
    },
    {
      id: 'bl-2',
      type: 'username',
      value: '@global_blocked',
      reason: 'opt_out',
      scope: 'global',
      addedBy: 'manual',
    },
    {
      id: 'bl-3',
      type: 'username',
      value: '@dm_only_blocked',
      reason: 'no_dm',
      scope: 'dm',
      addedBy: 'manual',
    },
  ];

  // Mandatory A3 acceptance test: blocked from adder/adder_only, ALLOWED for dm!
  assert.equal(isLeadBlacklisted(lead, rules, 'adder'), true);
  assert.equal(isLeadBlacklisted(lead, rules, 'adder_only'), true);
  assert.equal(isLeadBlacklisted(lead, rules, 'dm'), false);

  // Global blocks ALL scopes
  const globalLead = { userId: '1', username: '@global_blocked', displayName: 'G', bio: '' };
  assert.equal(isLeadBlacklisted(globalLead, rules, 'adder'), true);
  assert.equal(isLeadBlacklisted(globalLead, rules, 'dm'), true);
  assert.equal(isLeadBlacklisted(globalLead, rules, 'global'), true);

  // DM-only blocks DM but allows adder
  const dmLead = { userId: '2', username: '@dm_only_blocked', displayName: 'D', bio: '' };
  assert.equal(isLeadBlacklisted(dmLead, rules, 'dm'), true);
  assert.equal(isLeadBlacklisted(dmLead, rules, 'adder'), false);
});

// --- A4: Unified Daily Cap + Age Tiers ---
test('A4: computeAgeTierCap & computeEffectiveDailyCap return minimum cap and governing reason', () => {
  assert.equal(computeAgeTierCap(10).cap, 10);
  assert.equal(computeAgeTierCap(29).tier, 'new');
  assert.equal(computeAgeTierCap(30).cap, 20);
  assert.equal(computeAgeTierCap(180).tier, 'growing');
  assert.equal(computeAgeTierCap(181).cap, 35);
  assert.equal(computeAgeTierCap(400).tier, 'mature');

  // Age tier governs (new account < 30d with manual=40 and high rampUp)
  const ageGoverned = computeEffectiveDailyCap({
    manualCap: 40,
    ageDays: 15,
    dayIndex: 10,
    schedule: [5, 10, 15, 25, 35],
    hardMax: 40,
  });
  assert.equal(ageGoverned.effectiveCap, 10);
  assert.equal(ageGoverned.governingReason, 'age_tier');

  // Ramp-up governs (mature account on day 1)
  const rampGoverned = computeEffectiveDailyCap({
    manualCap: 40,
    ageDays: 365,
    dayIndex: 1,
    schedule: [5, 10, 15, 25, 35],
    hardMax: 40,
  });
  assert.equal(rampGoverned.effectiveCap, 5);
  assert.equal(rampGoverned.governingReason, 'ramp_up');

  // Manual cap governs
  const manualGoverned = computeEffectiveDailyCap({
    manualCap: 8,
    ageDays: 365,
    dayIndex: 10,
    schedule: [5, 10, 15, 25, 35],
    hardMax: 40,
  });
  assert.equal(manualGoverned.effectiveCap, 8);
  assert.equal(manualGoverned.governingReason, 'manual_cap');
});

// --- A5: Unified Effective Window + Night Lock ---
test('A5: effectiveWindow respects nightLockEnabled (00:00–06:00) over custom and global windows', () => {
  const schedule = {
    enabled: true,
    startHour: '09:00',
    endHour: '22:00',
    timezone: 'UTC',
    activeDays: ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
    nightLockEnabled: true,
  };

  // 02:30 UTC → blocked by night lock even if account has 24/7 custom window
  const nightTime = new Date('2026-12-19T02:30:00Z');
  const nightRes = effectiveWindow(
    { customWindow: { startHour: '00:00', endHour: '23:59', timezone: 'UTC' } },
    schedule,
    nightTime
  );
  assert.equal(nightRes.allowed, false);
  assert.equal(nightRes.reason, 'night_lock');

  // 14:00 UTC → allowed by global schedule
  const dayTime = new Date('2026-12-19T14:00:00Z');
  assert.equal(effectiveWindow(null, schedule, dayTime).allowed, true);
  assert.equal(isWithinWorkSchedule(schedule, dayTime), true);

  // 23:00 UTC → outside global, allowed via custom account window
  const lateTime = new Date('2026-12-19T23:00:00Z');
  assert.equal(effectiveWindow(null, schedule, lateTime).allowed, false);
  assert.equal(
    effectiveWindow({ customWindow: { startHour: '22:00', endHour: '23:59', timezone: 'UTC' } }, schedule, lateTime).allowed,
    true
  );
});
