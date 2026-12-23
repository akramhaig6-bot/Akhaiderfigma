import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAccountHealthAndRisk,
  evaluateDcProxyGeoMatch,
  getHealthTier,
  isProductionEligibleAfterHealthCheck,
} from './accountVaultLogic';
import { calculateTrustScore } from './omniLogic';

test('B4: evaluateDcProxyGeoMatch accurately classifies match, same_continent, mismatch, and unknown', () => {
  assert.equal(evaluateDcProxyGeoMatch(2, 'NL').status, 'match');
  assert.equal(evaluateDcProxyGeoMatch(2, 'Amsterdam Proxy').status, 'match');
  assert.equal(evaluateDcProxyGeoMatch(2, 'DE').status, 'same_continent');
  assert.equal(evaluateDcProxyGeoMatch(1, 'US').status, 'match');
  assert.equal(evaluateDcProxyGeoMatch(1, 'CA').status, 'same_continent');
  assert.equal(evaluateDcProxyGeoMatch(5, 'US').status, 'mismatch');
  assert.equal(evaluateDcProxyGeoMatch(2, 'SG').status, 'mismatch');
  assert.equal(evaluateDcProxyGeoMatch(null, 'US').status, 'unknown');
  assert.equal(evaluateDcProxyGeoMatch(2, null, true).status, 'match');
});

test('B5: calculateTrustScore delegates directly to computeAccountHealthAndRisk single source of truth', () => {
  const input = {
    sessionAgeDays: 20,
    has2FA: true,
    hasAvatar: true,
    hasBio: false,
    warmingHours: 6,
    state: 'Active' as const,
  };
  const unified = computeAccountHealthAndRisk({ ...input, residentialProxyMode: true }).healthScore;
  assert.equal(calculateTrustScore(input), unified);
});

test('B5: deep check metrics only apply when includeDeepFactors is true', () => {
  const base = {
    sessionAgeDays: 10,
    has2FA: false,
    hasAvatar: true,
    hasBio: true,
    warmingHours: 2,
    state: 'Active' as const,
    proxyId: 'px-1',
  };
  const regular = computeAccountHealthAndRisk({
    ...base,
    extraCheckMetrics: { includeDeepFactors: false, groupsCount: 20, contactsCount: 30, recentOpsCount: 50 },
  });
  const deep = computeAccountHealthAndRisk({
    ...base,
    extraCheckMetrics: { includeDeepFactors: true, groupsCount: 20, contactsCount: 30, recentOpsCount: 50 },
  });
  assert.ok(deep.healthScore > regular.healthScore);
  assert.equal(getHealthTier(92).key, 'excellent');
  assert.equal(getHealthTier(75).key, 'ready');
  assert.equal(getHealthTier(60).key, 'needs_warmup');
  assert.equal(getHealthTier(40).key, 'high_risk');
});

test('B1/B5 Conflict #4: warming guard blocks un-warmed accounts even after 2FA health bump', () => {
  const warmingAcc = isProductionEligibleAfterHealthCheck({
    state: 'Warming',
    warmingHours: 2,
    healthScore: 85,
  });
  assert.equal(warmingAcc.eligible, false);
  assert.equal(warmingAcc.warmingGuarded, true);

  const lowHoursActive = isProductionEligibleAfterHealthCheck({
    state: 'Active',
    warmingHours: 1,
    healthScore: 80,
  });
  assert.equal(lowHoursActive.eligible, false);
  assert.equal(lowHoursActive.warmingGuarded, true);

  const readyAcc = isProductionEligibleAfterHealthCheck({
    state: 'Active',
    warmingHours: 8,
    healthScore: 78,
  });
  assert.equal(readyAcc.eligible, true);
  assert.equal(readyAcc.warmingGuarded, false);
});
