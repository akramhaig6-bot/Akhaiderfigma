import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyForwarderTransform,
  auditFirstMessagePolicy,
  buildAnalyticsReportPreset,
  classifyExtendedProxyStatus,
  computeCostAndRoi,
  computeCrmFunnel,
  computeDataQualityScore,
  computeHealthDeductions,
  computeLeadQualityBreakdown,
  computeLinkConversionRate,
  computeProxyCoverage,
  computeScoreBandEligibility,
  computeSourceQualityRanking,
  detectOptOutKeyword,
  ERROR_DICTIONARY,
  evaluateCircuitBreaker,
  evaluateJoinRequestAutoRule,
  getDestinationCapacityLimit,
  matchAutoResponderRule,
  normalizeCleanUsername,
  normalizeE164Phone,
  buildCsvDocument,
  computeRetentionCutoffIso,
  csvEscapeCell,
  evaluateDestinationCapacity,
  extractInterceptorMatches,
  hasRequiredApiScope,
  matchTelegramNotificationEvent,
  matchWebhookEventSubscription,
  resolveWorkspaceEntitlements,
  runDataCleaningPipeline,
} from './operationsLogic';
import type { AudienceLead } from '../types/omni';

test('entitlement seam returns private unlimited defaults with 10 webhook cap', () => {
  const ent = resolveWorkspaceEntitlements('private_unlimited');
  assert.equal(ent.maxAccounts, null);
  assert.equal(ent.maxWebhooks, 10);
  assert.equal(ent.allowAiFeatures, true);
  assert.equal(resolveWorkspaceEntitlements('external_managed').maxAccounts, 50);
});

test('score band eligibility and circuit breaker enforce protection thresholds', () => {
  assert.equal(computeScoreBandEligibility(92).allowFullAutomation, true);
  assert.equal(computeScoreBandEligibility(65).allowBulkColdSend, false);
  assert.equal(computeScoreBandEligibility(40).allowGroupJoin, false);
  assert.equal(computeScoreBandEligibility(12).allowOutbound, false);
  assert.equal(computeScoreBandEligibility(0).proportionalBudgetPct, 0);

  assert.equal(
    evaluateCircuitBreaker({ state: 'Active', healthScore: 85, consecutiveErrors: 2, floodWaitsInHour: 0 }),
    'closed'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'Active', healthScore: 85, consecutiveErrors: 10, floodWaitsInHour: 0 }),
    'open'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'PeerFlood', healthScore: 40, consecutiveErrors: 0, floodWaitsInHour: 0 }),
    'open'
  );
  assert.equal(
    evaluateCircuitBreaker({ state: 'FloodWait', healthScore: 70, consecutiveErrors: 0, floodWaitsInHour: 1 }),
    'half_open'
  );

  const d = computeHealthDeductions({
    baseScore: 100,
    floodWaits7d: 5, // capped at 45
    spamReports: 1, // 30
    failedChecks: 0,
    authKeyErrors: 0,
    cleanChecksSincePenalty: 2, // +10
  });
  assert.equal(d.score, 35);
  assert.equal(
    computeHealthDeductions({ baseScore: 95, floodWaits7d: 0, spamReports: 0, failedChecks: 0, authKeyErrors: 0, cleanChecksSincePenalty: 0, isBanned: true }).score,
    0
  );
});

test('proxy classification and coverage handle expiry, crowding, slow, and disabled', () => {
  assert.equal(
    classifyExtendedProxyStatus({ rawStatus: 'online', latencyMs: 120, boundAccounts: 2, disabled: true }),
    'disabled'
  );
  assert.equal(
    classifyExtendedProxyStatus({
      rawStatus: 'online',
      latencyMs: 120,
      boundAccounts: 1,
      expiresAt: '2020-01-01T00:00:00Z',
      nowMs: Date.parse('2026-01-01T00:00:00Z'),
    }),
    'expired'
  );
  assert.equal(
    classifyExtendedProxyStatus({ rawStatus: 'online', latencyMs: 120, boundAccounts: 4, maxAccountsPerProxy: 3 }),
    'crowded'
  );
  assert.equal(
    classifyExtendedProxyStatus({ rawStatus: 'online', latencyMs: 1200, boundAccounts: 1, slowThresholdMs: 900 }),
    'slow'
  );
  assert.deepEqual(computeProxyCoverage({ totalAccounts: 10, coveredAccounts: 7 }), {
    coveragePct: 70,
    uncoveredAccounts: 3,
  });
});

test('7-step data cleaning pipeline normalizes, deduplicates, suppresses, and scores leads', () => {
  assert.equal(normalizeE164Phone('055 123-4567', '+966'), '+966551234567');
  assert.equal(normalizeCleanUsername('https://t.me/Ahmed_Dev'), 'ahmed_dev');

  const sample: AudienceLead[] = [
    {
      id: '1', userId: '101', username: '@Ahmed_Dev', displayName: '  Ahmed   Ali  ', phone: '0551234567',
      hasPhoto: true, bio: 'Founder', isBot: false, isDeleted: false, isAdmin: false, isPremium: true,
      lastSeen: 'online', sourceGroup: '@tech', aiScore: undefined, aiLanguage: 'ar', aiReason: '',
      inDmFallbackQueue: false,
    },
    {
      id: '2', userId: '101', username: 'ahmed_dev', displayName: 'Ahmed', phone: '+966551234567',
      hasPhoto: false, bio: '', isBot: false, isDeleted: false, isAdmin: false, isPremium: false,
      lastSeen: 'week', sourceGroup: '@tech', aiScore: undefined, aiLanguage: 'ar', aiReason: '',
      inDmFallbackQueue: false,
    },
    {
      id: '3', userId: '102', username: '@spam_bot', displayName: 'Bot', phone: '',
      hasPhoto: false, bio: '', isBot: true, isDeleted: false, isAdmin: false, isPremium: false,
      lastSeen: 'recently', sourceGroup: '@tech', aiScore: undefined, aiLanguage: 'en', aiReason: '',
      inDmFallbackQueue: false,
    },
    {
      id: '4', userId: '103', username: '@blocked_user', displayName: 'Blocked', phone: '',
      hasPhoto: false, bio: '', isBot: false, isDeleted: false, isAdmin: false, isPremium: false,
      lastSeen: 'recently', sourceGroup: '@tech', aiScore: undefined, aiLanguage: 'ar', aiReason: '',
      inDmFallbackQueue: false,
    },
  ];

  const res = runDataCleaningPipeline({
    leads: sample,
    suppressionList: [{ matchType: 'username', matchValue: '@blocked_user' }],
    defaultCountryCode: '+966',
  });

  assert.equal(res.inputCount, 4);
  assert.equal(res.removedBotsDeleted, 1);
  assert.equal(res.deduplicatedCount, 1);
  assert.equal(res.suppressedCount, 1);
  assert.equal(res.outputCount, 1);
  assert.equal(res.cleanedLeads[0].phone, '+966551234567');
  assert.equal(res.cleanedLeads[0].username, '@ahmed_dev');
  assert.ok(computeDataQualityScore(res.cleanedLeads) > computeDataQualityScore(sample));
});

test('growth rules, first-message policy, opt-out, auto-responder, and forwarder transforms work accurately', () => {
  assert.equal(getDestinationCapacityLimit('basic_group').totalMembersCap, 200);
  assert.equal(getDestinationCapacityLimit('channel').directAddCap, 200);
  assert.equal(getDestinationCapacityLimit('supergroup').totalMembersCap, 200_000);
  assert.equal(computeLinkConversionRate(25, 100, 60), 60);
  assert.equal(
    evaluateJoinRequestAutoRule({
      applicantName: 'Promo Bot',
      applicantUsername: '@promo',
      hasAvatar: false,
      requireAvatar: true,
      requireUsername: true,
      blockedWords: ['promo'],
    }).decision,
    'reject'
  );

  const badMsg = auditFirstMessagePolicy('اربح الآن عبر https://t.me/fake');
  assert.equal(badMsg.passed, false);
  assert.equal(badMsg.hasLink, true);
  assert.ok(badMsg.warnings.length >= 2);

  const goodMsg = auditFirstMessagePolicy('أهلاً بك، رأيت تعليقك في قناة التقنية.\nهل ما زلت مهتماً بأتمتة الأعمال؟');
  assert.equal(goodMsg.passed, true);
  assert.equal(detectOptOutKeyword('من فضلك توقف عن المراسلة'), 'توقف');
  assert.equal(detectOptOutKeyword('شكراً لك، ممتاز'), null);

  const idx = matchAutoResponderRule('السعر كم؟', [
    { matchMode: 'contains', pattern: 'السعر', enabled: true, priority: 20 },
    { matchMode: 'any', pattern: '', enabled: true, priority: 1 },
  ]);
  assert.equal(idx, 0);

  const fwd = applyForwarderTransform('عرض اليوم https://spam.test خصم خاص', {
    stripLinks: true,
    findReplace: [{ find: 'خصم', replace: 'تخفيض' }],
    header: '📢 تنبيه',
    attributionSource: '@my_source',
  });
  assert.equal(fwd.allowed, true);
  assert.ok(fwd.text.includes('تخفيض'));
  assert.ok(!fwd.text.includes('https://spam.test'));
  assert.ok(fwd.text.includes('المصدر: @my_source'));
});

test('quality breakdown, source ranking, CRM funnel, cost/ROI, error dictionary, and report presets compute accurately', () => {
  const leads: AudienceLead[] = [
    {
      id: 'l1', userId: '201', username: '@user_one', displayName: 'User One', bio: 'CEO', phone: '+966500000001',
      hasPhoto: true, isBot: false, isDeleted: false, isAdmin: false, isPremium: true,
      lastSeen: 'online', sourceGroup: '@alpha', aiScore: 88, aiLanguage: 'ar', aiReason: '', inDmFallbackQueue: false,
    },
    {
      id: 'l2', userId: '202', username: '', displayName: 'User Two', bio: '', phone: '',
      hasPhoto: false, isBot: true, isDeleted: false, isAdmin: false, isPremium: false,
      lastSeen: 'week', sourceGroup: '@beta', aiScore: 20, aiLanguage: 'en', aiReason: '', inDmFallbackQueue: false,
    },
  ];
  const bd = computeLeadQualityBreakdown(leads);
  assert.equal(bd.total, 2);
  assert.equal(bd.reachabilityPct, 50);
  assert.equal(bd.botsOrDeletedPct, 50);
  assert.equal(bd.hotCount, 1);
  assert.equal(bd.coldCount, 1);

  const ranked = computeSourceQualityRanking(leads);
  assert.equal(ranked[0].sourceGroup, '@alpha');
  assert.ok(ranked[0].qualityScore > ranked[1].qualityScore);

  const funnel = computeCrmFunnel([
    { deal_stage: 'new', deal_value: 100 },
    { deal_stage: 'won', deal_value: 500 },
    { deal_stage: 'won', deal_value: 250 },
  ]);
  assert.equal(funnel.totalDeals, 3);
  assert.equal(funnel.totalPipelineValue, 850);
  assert.equal(funnel.wonValue, 750);

  const roi = computeCostAndRoi({
    accountsCostUsd: 50,
    proxiesCostUsd: 50,
    aiBudgetUsd: 25,
    otherCostUsd: 0,
    monthlyBudgetCapUsd: 100,
    leadsCount: 250,
    repliesCount: 25,
    membersAdded: 100,
    wonRevenueUsd: 500,
  });
  assert.equal(roi.totalCostUsd, 125);
  assert.equal(roi.costPerLead, 0.5);
  assert.equal(roi.costPerReply, 5);
  assert.equal(roi.costPerMember, 1.25);
  assert.equal(roi.roiPct, 300);
  assert.equal(roi.overBudget, true);

  assert.ok(ERROR_DICTIONARY.some((e) => e.code === 'FloodWaitError' && !e.countsAsAccountError));
  const report = buildAnalyticsReportPreset('compliance-pack', {
    workspaceId: 'ws-default',
    accountsCount: 2,
    activeAccounts: 2,
    avgHealthScore: 90,
    proxiesCount: 2,
    onlineProxies: 2,
    leadsBreakdown: bd,
    crmFunnel: funnel,
    suppressionCount: 4,
    erasureCount: 1,
    alertsOpen: 0,
    tasksCount: 3,
  });
  assert.equal(report.preset, 'compliance-pack');
  assert.equal((report.metrics as Record<string, unknown>).suppressionCount, 4);
});

test('API scopes, destination capacity guard, CSV escaping, retention cutoff, and event matchers behave deterministically', () => {
  assert.equal(hasRequiredApiScope(['read:state', 'write:leads'], 'write:leads'), true);
  assert.equal(hasRequiredApiScope(['read:*'], 'read:inbox'), true);
  assert.equal(hasRequiredApiScope(['read:state'], 'write:campaigns'), false);
  assert.equal(hasRequiredApiScope(['*'], 'manage:proxies'), true);

  const capOk = evaluateDestinationCapacity({ memberCount: 150, capacityLimit: 200, rotateAfterMembers: 180 });
  assert.equal(capOk.canAdd, true);
  assert.equal(capOk.shouldRotate, false);
  assert.equal(capOk.remaining, 50);

  const capRot = evaluateDestinationCapacity({ memberCount: 185, capacityLimit: 200, rotateAfterMembers: 180 });
  assert.equal(capRot.canAdd, true);
  assert.equal(capRot.shouldRotate, true);

  const capFull = evaluateDestinationCapacity({ memberCount: 200, capacityLimit: 200 });
  assert.equal(capFull.canAdd, false);
  assert.equal(capFull.shouldRotate, true);

  assert.equal(csvEscapeCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvEscapeCell(-42.5), '-42.5');
  assert.ok(buildCsvDocument(['الاسم', 'القيمة'], [['أحمد', 100]]).startsWith('\uFEFF'));

  const cutoff = computeRetentionCutoffIso(30, Date.parse('2026-12-18T12:00:00Z'));
  assert.equal(cutoff, '2026-11-18 12:00:00');

  assert.equal(matchTelegramNotificationEvent('critical', 'warning'), true);
  assert.equal(matchTelegramNotificationEvent('info', 'warning'), false);
  assert.equal(matchWebhookEventSubscription(['account.*'], 'account.circuit_open'), true);
  assert.equal(matchWebhookEventSubscription(['campaign.completed'], 'account.circuit_open'), false);

  assert.equal(extractInterceptorMatches('عرض خاص اليوم للعملاء', 'عرض, خصم', 'إعلان'), true);
  assert.equal(extractInterceptorMatches('إعلان عرض خاص', 'عرض', 'إعلان'), false);
  assert.equal(extractInterceptorMatches('منشور عادي', 'عرض', ''), false);
});


