import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEligibleForProduction,
  selectNextWorkerAccount,
  shouldSendMultiStepFollowUp,
} from './omniLogic';
import {
  computeSlaStatus,
  estimateSpintaxVariations,
  evaluateAutoReplyOrchestration,
  isWithinDailyDmCap,
  sanitizeAiPromptInput,
  validateSafeRegex,
} from './operationsLogic';
import type { FollowUpRule, TelegramAccount } from '../types/omni';

function makeAccount(overrides: Partial<TelegramAccount> = {}): TelegramAccount {
  return {
    id: 'acc-1',
    phone: '+966500000001',
    displayName: 'Test Acc',
    username: '@testacc',
    sessionFormat: 'StringSession',
    state: 'Active',
    trustScore: 85,
    healthScore: 85,
    riskScore: 15,
    sessionAgeDays: 30,
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    warmingHours: 48,
    proxyId: 'px-1',
    residentialProxyMode: false,
    dailyAddsUsed: 0,
    dailyAddsCap: 20,
    dailyDmsUsed: 0,
    dailyDmsCap: 15,
    hasConnectedSession: true,
    lastCheckedAt: new Date().toISOString(),
    deviceProfile: {
      model: 'iPhone 15',
      os: 'iOS 17',
      appVersion: '10.14',
      langCode: 'ar',
    },
    ...overrides,
  } as TelegramAccount;
}

test('isEligibleForProduction respects DM vs adder quotas and residential proxy mode', () => {
  const fullAddsOpenDms = makeAccount({
    dailyAddsUsed: 20,
    dailyAddsCap: 20,
    dailyDmsUsed: 5,
    dailyDmsCap: 15,
  });
  assert.equal(isEligibleForProduction(fullAddsOpenDms, 65, 'adder'), false);
  assert.equal(isEligibleForProduction(fullAddsOpenDms, 65, 'dm'), true);

  const openAddsFullDms = makeAccount({
    dailyAddsUsed: 0,
    dailyAddsCap: 20,
    dailyDmsUsed: 15,
    dailyDmsCap: 15,
  });
  assert.equal(isEligibleForProduction(openAddsFullDms, 65, 'adder'), true);
  assert.equal(isEligibleForProduction(openAddsFullDms, 65, 'dm'), false);

  const residentialNoProxy = makeAccount({
    proxyId: null,
    residentialProxyMode: true,
  });
  assert.equal(isEligibleForProduction(residentialNoProxy, 65, 'dm'), true);

  const noRoute = makeAccount({
    proxyId: null,
    residentialProxyMode: false,
  });
  assert.equal(isEligibleForProduction(noRoute, 65, 'dm'), false);
});

test('selectNextWorkerAccount in dm mode chooses account with DM headroom', () => {
  const a1 = makeAccount({ id: 'a1', dailyAddsUsed: 0, dailyAddsCap: 20, dailyDmsUsed: 15, dailyDmsCap: 15 });
  const a2 = makeAccount({ id: 'a2', dailyAddsUsed: 20, dailyAddsCap: 20, dailyDmsUsed: 2, dailyDmsCap: 15 });
  const res = selectNextWorkerAccount([a1, a2], 'weighted-health', 0, 65, 'dm');
  assert.equal(res.account?.id, 'a2');
});

test('shouldSendMultiStepFollowUp honors pause, reply, opt-out, blacklist, and CRM closed guards', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  const twoDaysAgo = new Date(now - 48 * 3600_000).toISOString();
  const baseRule: FollowUpRule = {
    enabled: true,
    delayHours: 24,
    message: 'مرحباً، متابعة سريعة',
    steps: [
      { delayHours: 24, message: 'خطوة 1' },
      { delayHours: 48, message: 'خطوة 2' },
    ],
    stopOnReply: true,
    stopOnOptOut: true,
    stopOnCrmClosed: true,
  };
  const baseThread = {
    status: 'new' as const,
    messages: [{ id: 'm1', sender: 'account' as const, text: 'أهلاً', timestamp: twoDaysAgo }],
    lastOutboundAt: twoDaysAgo,
    followUpSent: false,
    followUpStep: 0,
    accountId: 'acc-1',
    peerId: '12345',
  };

  const ok = shouldSendMultiStepFollowUp(baseThread, baseRule, now);
  assert.equal(ok.due, true);
  assert.equal(ok.nextStepIndex, 1);
  assert.equal(ok.message, 'خطوة 1');

  assert.equal(shouldSendMultiStepFollowUp({ ...baseThread, followUpPaused: true }, baseRule, now).blockedReason, 'thread_paused');
  assert.equal(shouldSendMultiStepFollowUp({ ...baseThread, status: 'converted' }, baseRule, now).blockedReason, 'converted');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { isBlacklisted: true }).blockedReason, 'blacklisted');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { optOutDetected: true }).blockedReason, 'opt_out');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { crmMeta: { dealStage: 'won' } }).blockedReason, 'crm_won');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { crmMeta: { dealStage: 'lost' } }).blockedReason, 'crm_lost');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { crmMeta: { dealStage: 'unsubscribed' } }).blockedReason, 'crm_unsubscribed');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { crmMeta: { inboxState: 'done' } }).blockedReason, 'inbox_done');
  assert.equal(shouldSendMultiStepFollowUp(baseThread, baseRule, now, { crmMeta: { inboxState: 'archived' } }).blockedReason, 'inbox_archived');
  assert.equal(
    shouldSendMultiStepFollowUp(baseThread, baseRule, now, {
      crmMeta: { inboxState: 'snoozed', snoozeUntil: new Date(now + 3600_000).toISOString() },
    }).blockedReason,
    'snoozed'
  );
  assert.equal(
    shouldSendMultiStepFollowUp(
      { ...baseThread, messages: [...baseThread.messages, { id: 'm2', sender: 'lead', text: 'شكراً', timestamp: twoDaysAgo }] },
      baseRule,
      now
    ).blockedReason,
    'lead_replied'
  );
});

test('validateSafeRegex rejects ReDoS, backreferences, excessive alternation, and oversize patterns', () => {
  assert.equal(validateSafeRegex('السعر|التكلفة|بكم').valid, true);
  assert.equal(validateSafeRegex('(a+)+$').valid, false);
  assert.equal(validateSafeRegex('(\\w+)\\s+\\1').valid, false);
  assert.equal(validateSafeRegex('a'.repeat(125)).valid, false);
  assert.equal(validateSafeRegex(Array.from({ length: 15 }, (_, i) => `k${i}`).join('|')).valid, false);
  assert.equal(validateSafeRegex('[unclosed').valid, false);
});

test('evaluateAutoReplyOrchestration enforces opt-out, blacklist, CRM closed, loop guard, rules, and Gemini fallback', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00Z');
  const rules = [
    {
      id: 'r1',
      name: 'السعر',
      matchMode: 'contains' as const,
      pattern: 'السعر',
      action: 'auto_reply' as const,
      responseText: 'الباقة تبدأ من 99$',
      businessHoursOnly: true,
      enabled: true,
      priority: 1,
    },
  ];

  assert.equal(
    evaluateAutoReplyOrchestration({ incomingText: 'توقف لا تراسلني', rules, geminiEnabled: true, nowMs }).action,
    'opt_out'
  );
  assert.equal(
    evaluateAutoReplyOrchestration({ incomingText: 'كم السعر؟', isBlacklisted: true, rules, geminiEnabled: true, nowMs }).action,
    'blocked'
  );
  assert.equal(
    evaluateAutoReplyOrchestration({
      incomingText: 'كم السعر؟',
      crmMeta: { dealStage: 'won' },
      rules,
      geminiEnabled: true,
      nowMs,
    }).action,
    'suppressed_by_crm'
  );
  assert.equal(
    evaluateAutoReplyOrchestration({
      incomingText: 'كم السعر؟',
      autoReplyCount: 3,
      maxRepliesPerThread: 3,
      rules,
      geminiEnabled: true,
      nowMs,
    }).action,
    'loop_guarded'
  );
  assert.equal(
    evaluateAutoReplyOrchestration({
      incomingText: 'كم السعر؟',
      autoReplyCount: 0,
      lastAutoReplyAt: new Date(nowMs - 60_000).toISOString(),
      cooldownMinutes: 10,
      rules,
      geminiEnabled: true,
      nowMs,
    }).action,
    'loop_guarded'
  );

  // Explicit rule wins over Gemini during work hours
  const ruleHit = evaluateAutoReplyOrchestration({
    incomingText: 'كم السعر؟',
    inWorkHours: true,
    rules,
    geminiEnabled: true,
    nowMs,
  });
  assert.equal(ruleHit.action, 'auto_reply');
  assert.equal(ruleHit.allowGemini, false);
  assert.equal(ruleHit.responseText, 'الباقة تبدأ من 99$');

  // Outside work hours suppresses businessHoursOnly rule and Gemini
  const offHours = evaluateAutoReplyOrchestration({
    incomingText: 'كم السعر؟',
    inWorkHours: false,
    rules,
    geminiEnabled: true,
    nowMs,
  });
  assert.equal(offHours.action, 'none');
  assert.equal(offHours.allowGemini, false);

  // Clean unmatched message inside work hours allows Gemini fallback
  const geminiHit = evaluateAutoReplyOrchestration({
    incomingText: 'أريد الاستفسار عن التكامل مع نظامنا',
    inWorkHours: true,
    rules,
    geminiEnabled: true,
    nowMs,
  });
  assert.equal(geminiHit.action, 'gemini_reply');
  assert.equal(geminiHit.allowGemini, true);
});

test('computeSlaStatus, estimateSpintaxVariations, sanitizeAiPromptInput, and isWithinDailyDmCap', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00Z');
  assert.equal(
    computeSlaStatus({ updatedAtIso: new Date(nowMs - 90 * 60_000).toISOString(), slaMinutes: 60, hasUnread: true, nowMs }).status,
    'breached'
  );
  assert.equal(
    computeSlaStatus({ updatedAtIso: new Date(nowMs - 50 * 60_000).toISOString(), slaMinutes: 60, hasUnread: true, nowMs }).status,
    'warning'
  );
  assert.equal(
    computeSlaStatus({ updatedAtIso: new Date(nowMs - 10 * 60_000).toISOString(), slaMinutes: 60, hasUnread: true, nowMs }).status,
    'ok'
  );
  assert.equal(
    computeSlaStatus({ updatedAtIso: new Date(nowMs - 120 * 60_000).toISOString(), slaMinutes: 60, hasUnread: true, inboxState: 'done', nowMs }).status,
    'closed'
  );

  assert.equal(estimateSpintaxVariations('{مرحباً|أهلاً|سلام} {الاسم} {كيف حالك؟|أخبارك؟}'), 6);
  assert.equal(sanitizeAiPromptInput('hello\u0000\u0007world', 8), 'hello  w');
  assert.deepEqual(isWithinDailyDmCap({ dailyDmsUsed: 4, dailyDmsCap: 15 }), {
    allowed: true,
    used: 4,
    cap: 15,
    remaining: 11,
  });
  assert.equal(isWithinDailyDmCap({ dailyDmsUsed: 15, dailyDmsCap: 15 }).allowed, false);
  assert.equal(isWithinDailyDmCap({ dailyDmsUsed: 0, dailyDmsCap: 0 }).allowed, false);
});
