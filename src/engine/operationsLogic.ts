import type { AudienceLead, ProxyNode, TelegramAccount } from '../types/omni';

// ============================================================================
// 1. Commercial-Ready Entitlement Seam (Private Unlimited Mode Today)
// ============================================================================
export type EntitlementMode = 'private_unlimited' | 'external_managed';

export interface WorkspaceEntitlements {
  mode: EntitlementMode;
  maxAccounts: number | null; // null = unlimited
  maxProxies: number | null;
  maxWebhooks: number;
  maxWorkflowChains: number | null;
  allowAiFeatures: boolean;
  allowApiKeys: boolean;
  allowMultiWorkspace: boolean;
}

export function resolveWorkspaceEntitlements(mode: EntitlementMode = 'private_unlimited'): WorkspaceEntitlements {
  if (mode === 'external_managed') {
    // Drop-in seam for future external subscription/license provider without tearing down architecture
    return {
      mode: 'external_managed',
      maxAccounts: 50,
      maxProxies: 100,
      maxWebhooks: 10,
      maxWorkflowChains: 20,
      allowAiFeatures: true,
      allowApiKeys: true,
      allowMultiWorkspace: true,
    };
  }
  return {
    mode: 'private_unlimited',
    maxAccounts: null,
    maxProxies: null,
    maxWebhooks: 10, // Spec cap: 10 outbound webhook endpoints
    maxWorkflowChains: null,
    allowAiFeatures: true,
    allowApiKeys: true,
    allowMultiWorkspace: true,
  };
}

// ============================================================================
// 2. Health Policy, Score Bands & Circuit Breaker (Domain 4)
// ============================================================================
export type CircuitBreakerState = 'closed' | 'half_open' | 'open';

export interface HealthPolicyConfig {
  floodWaitDeduction: number;
  floodWaitCap: number;
  spamReportDeduction: number;
  spamReportCap: number;
  failedCheckDeduction: number;
  authKeyErrorDeduction: number;
  cleanCheckRecovery: number;
  minProportionalBudgetPct: number;
  autoRewarmThreshold: number;
  autoStopConsecutiveErrors: number;
  autoStopFloodsPerHour: number;
  auditIntervalHours: number;
  bandFullMin?: number;
  bandNoBulkMin?: number;
  bandNoJoinMin?: number;
}

export const DEFAULT_HEALTH_POLICY: HealthPolicyConfig = {
  floodWaitDeduction: 15,
  floodWaitCap: 45,
  spamReportDeduction: 30,
  spamReportCap: 60,
  failedCheckDeduction: 20,
  authKeyErrorDeduction: 30,
  cleanCheckRecovery: 5,
  minProportionalBudgetPct: 30,
  autoRewarmThreshold: 60,
  autoStopConsecutiveErrors: 10,
  autoStopFloodsPerHour: 3,
  auditIntervalHours: 6,
  bandFullMin: 80,
  bandNoBulkMin: 50,
  bandNoJoinMin: 25,
};

export interface ScoreBandEligibility {
  band: 'full' | 'no_bulk_cold' | 'no_bulk_or_join' | 'no_outbound' | 'suspended';
  labelAr: string;
  allowFullAutomation: boolean;
  allowBulkColdSend: boolean;
  allowGroupJoin: boolean;
  allowOutbound: boolean;
  proportionalBudgetPct: number;
  requiresRewarm: boolean;
}

export function computeScoreBandEligibility(
  score: number,
  policy: Partial<HealthPolicyConfig> = {}
): ScoreBandEligibility {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  const minPct = Math.max(10, Math.min(100, policy.minProportionalBudgetPct ?? DEFAULT_HEALTH_POLICY.minProportionalBudgetPct));
  const rewarmAt = policy.autoRewarmThreshold ?? DEFAULT_HEALTH_POLICY.autoRewarmThreshold;
  const fullMin = Math.max(2, Math.min(100, Math.round(policy.bandFullMin ?? DEFAULT_HEALTH_POLICY.bandFullMin ?? 80)));
  const noBulkMin = Math.max(1, Math.min(fullMin - 1, Math.round(policy.bandNoBulkMin ?? DEFAULT_HEALTH_POLICY.bandNoBulkMin ?? 50)));
  const noJoinMin = Math.max(1, Math.min(noBulkMin, Math.round(policy.bandNoJoinMin ?? DEFAULT_HEALTH_POLICY.bandNoJoinMin ?? 25)));

  const proportionalBudgetPct =
    s <= 0 ? 0 : Math.max(minPct, Math.min(100, Math.round((s / 100) * 100)));

  if (s >= fullMin) {
    return {
      band: 'full',
      labelAr: `كامل الصلاحية (${fullMin}–100)`,
      allowFullAutomation: true,
      allowBulkColdSend: true,
      allowGroupJoin: true,
      allowOutbound: true,
      proportionalBudgetPct: 100,
      requiresRewarm: false,
    };
  }
  if (s >= noBulkMin) {
    return {
      band: 'no_bulk_cold',
      labelAr: `منع الإرسال الجماعي الجديد (${noBulkMin}–${fullMin - 1})`,
      allowFullAutomation: false,
      allowBulkColdSend: false,
      allowGroupJoin: true,
      allowOutbound: true,
      proportionalBudgetPct,
      requiresRewarm: s <= rewarmAt,
    };
  }
  if (s >= noJoinMin) {
    return {
      band: 'no_bulk_or_join',
      labelAr: `منع الإرسال والانضمام (${noJoinMin}–${Math.max(noJoinMin, noBulkMin - 1)})`,
      allowFullAutomation: false,
      allowBulkColdSend: false,
      allowGroupJoin: false,
      allowOutbound: true,
      proportionalBudgetPct,
      requiresRewarm: true,
    };
  }
  if (s >= 1) {
    return {
      band: 'no_outbound',
      labelAr: `إيقاف الإرسال الصادر (1–${Math.max(1, noJoinMin - 1)})`,
      allowFullAutomation: false,
      allowBulkColdSend: false,
      allowGroupJoin: false,
      allowOutbound: false,
      proportionalBudgetPct: minPct,
      requiresRewarm: true,
    };
  }
  return {
    band: 'suspended',
    labelAr: 'تعليق كامل (0)',
    allowFullAutomation: false,
    allowBulkColdSend: false,
    allowGroupJoin: false,
    allowOutbound: false,
    proportionalBudgetPct: 0,
    requiresRewarm: true,
  };
}

export function evaluateCircuitBreaker(params: {
  state: TelegramAccount['state'];
  healthScore: number;
  consecutiveErrors: number;
  floodWaitsInHour: number;
  policy?: Partial<HealthPolicyConfig>;
}): CircuitBreakerState {
  const p = { ...DEFAULT_HEALTH_POLICY, ...params.policy };
  if (
    params.state === 'Banned' ||
    params.state === 'Frozen' ||
    params.state === 'Session Revoked' ||
    params.state === 'PeerFlood' ||
    params.healthScore <= 0
  ) {
    return 'open';
  }
  if (
    params.consecutiveErrors >= p.autoStopConsecutiveErrors ||
    params.floodWaitsInHour >= p.autoStopFloodsPerHour
  ) {
    return 'open';
  }
  if (
    params.state === 'FloodWait' ||
    params.state === 'Quarantined' ||
    params.state === 'Proxy Dead' ||
    params.healthScore < 50
  ) {
    return 'half_open';
  }
  return 'closed';
}

export function computeHealthDeductions(params: {
  baseScore: number;
  floodWaits7d: number;
  spamReports: number;
  failedChecks: number;
  authKeyErrors: number;
  cleanChecksSincePenalty: number;
  isBanned?: boolean;
  policy?: Partial<HealthPolicyConfig>;
}): { score: number; totalDeduction: number; recovery: number } {
  if (params.isBanned) {
    return { score: 0, totalDeduction: params.baseScore, recovery: 0 };
  }
  const p = { ...DEFAULT_HEALTH_POLICY, ...params.policy };
  const floodPen = Math.min(p.floodWaitCap, Math.max(0, params.floodWaits7d) * p.floodWaitDeduction);
  const spamPen = Math.min(p.spamReportCap, Math.max(0, params.spamReports) * p.spamReportDeduction);
  const checkPen = Math.max(0, params.failedChecks) * p.failedCheckDeduction;
  const authPen = Math.max(0, params.authKeyErrors) * p.authKeyErrorDeduction;
  const totalDeduction = floodPen + spamPen + checkPen + authPen;
  const recovery = Math.max(0, params.cleanChecksSincePenalty) * p.cleanCheckRecovery;
  const score = Math.max(0, Math.min(100, Math.round(params.baseScore - totalDeduction + recovery)));
  return { score, totalDeduction, recovery };
}

// ============================================================================
// 3. Proxy Hub Classification & Smart Coverage (Domain 2)
// ============================================================================
export type ExtendedProxyStatus =
  | 'unchecked'
  | 'active'
  | 'slow'
  | 'failed'
  | 'quarantined'
  | 'crowded'
  | 'expired'
  | 'flagged'
  | 'disabled';

export function classifyExtendedProxyStatus(params: {
  rawStatus: ProxyNode['status'];
  latencyMs: number | null;
  slowThresholdMs?: number;
  boundAccounts: number;
  maxAccountsPerProxy?: number;
  quarantined?: boolean;
  disabled?: boolean;
  expiresAt?: string | null;
  reputationScore?: number;
  nowMs?: number;
}): ExtendedProxyStatus {
  if (params.disabled) return 'disabled';
  if (params.expiresAt) {
    const exp = Date.parse(params.expiresAt);
    if (!Number.isNaN(exp) && exp <= (params.nowMs ?? Date.now())) {
      return 'expired';
    }
  }
  if (params.quarantined) return 'quarantined';
  if (params.rawStatus === 'dead') return 'failed';
  if ((params.reputationScore ?? 80) < 35) return 'flagged';
  const maxAcc = Math.max(1, params.maxAccountsPerProxy ?? 3);
  if (params.boundAccounts > maxAcc) return 'crowded';
  const slowMs = params.slowThresholdMs ?? 900;
  if (params.latencyMs === null || params.latencyMs === undefined) return 'unchecked';
  if (params.latencyMs >= slowMs) return 'slow';
  return 'active';
}

export function computeProxyCoverage(params: {
  totalAccounts: number;
  coveredAccounts: number;
}): { coveragePct: number; uncoveredAccounts: number } {
  const total = Math.max(0, params.totalAccounts);
  const covered = Math.max(0, Math.min(total, params.coveredAccounts));
  if (total === 0) return { coveragePct: 100, uncoveredAccounts: 0 };
  return {
    coveragePct: Math.round((covered / total) * 100),
    uncoveredAccounts: total - covered,
  };
}

// ============================================================================
// 4. 7-Step Data Cleaning Pipeline & Quality Score (Domains 6 & 7)
// ============================================================================
export function normalizeE164Phone(raw: string | undefined | null, defaultCountryCode = '+966'): string {
  if (!raw) return '';
  let digits = String(raw).trim().replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = '+' + digits.slice(2);
  }
  if (digits.startsWith('+')) {
    const clean = '+' + digits.slice(1).replace(/\D/g, '');
    return clean.length >= 8 && clean.length <= 16 ? clean : '';
  }
  const cc = defaultCountryCode.startsWith('+') ? defaultCountryCode : `+${defaultCountryCode}`;
  const stripped = digits.replace(/^0+/, '');
  const full = `${cc}${stripped}`;
  return full.length >= 8 && full.length <= 16 ? full : '';
}

export function normalizeCleanUsername(raw: string | undefined | null): string {
  if (!raw) return '';
  let u = String(raw).trim();
  u = u.replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '');
  u = u.replace(/^@+/, '').split(/[/?#]/)[0].trim().toLowerCase();
  if (!/^[a-z0-9_]{5,32}$/.test(u)) return '';
  return u;
}

export interface CleaningSuppressionInput {
  matchType: 'username' | 'phone' | 'userId' | 'keyword';
  matchValue: string;
}

export interface CleaningPipelineResult {
  cleanedLeads: AudienceLead[];
  qualityBefore: number;
  qualityAfter: number;
  inputCount: number;
  outputCount: number;
  removedBotsDeleted: number;
  normalizedPhones: number;
  normalizedUsernames: number;
  deduplicatedCount: number;
  suppressedCount: number;
  invalidCount: number;
  hotCount: number;
  warmCount: number;
  coldCount: number;
}

export function computeDataQualityScore(leads: AudienceLead[]): number {
  if (leads.length === 0) return 0;
  let validCount = 0;
  let reachableCount = 0;
  let activeCount = 0;
  const seenKeys = new Set<string>();
  let dupes = 0;

  for (const l of leads) {
    const u = normalizeCleanUsername(l.username);
    const p = normalizeE164Phone(l.phone);
    if (u || p || l.userId) validCount++;
    if (u || p) reachableCount++;
    if (!l.isBot && !l.isDeleted && (l.lastSeen === 'online' || l.lastSeen === '24h' || l.lastSeen === '3d' || l.lastSeen === 'week')) {
      activeCount++;
    }
    const key = l.userId ? `id:${l.userId}` : u ? `u:${u}` : p ? `p:${p}` : `n:${l.id}`;
    if (seenKeys.has(key)) dupes++;
    else seenKeys.add(key);
  }

  const n = leads.length;
  const completeness = (validCount / n) * 35;
  const reachability = (reachableCount / n) * 30;
  const activity = (activeCount / n) * 20;
  const uniqueness = (1 - dupes / n) * 15;
  return Math.max(0, Math.min(100, Math.round(completeness + reachability + activity + uniqueness)));
}

export function runDataCleaningPipeline(params: {
  leads: AudienceLead[];
  suppressionList?: CleaningSuppressionInput[];
  defaultCountryCode?: string;
  removeBotsAndDeleted?: boolean;
  removeAdmins?: boolean;
  requireReachable?: boolean;
}): CleaningPipelineResult {
  const {
    leads,
    suppressionList = [],
    defaultCountryCode = '+966',
    removeBotsAndDeleted = true,
    removeAdmins = false,
    requireReachable = false,
  } = params;

  const qualityBefore = computeDataQualityScore(leads);
  let removedBotsDeleted = 0;
  let normalizedPhones = 0;
  let normalizedUsernames = 0;
  let deduplicatedCount = 0;
  let suppressedCount = 0;
  let invalidCount = 0;

  const supUsernames = new Set(
    suppressionList.filter((s) => s.matchType === 'username').map((s) => normalizeCleanUsername(s.matchValue) || s.matchValue.replace(/^@+/, '').toLowerCase())
  );
  const supPhones = new Set(
    suppressionList.filter((s) => s.matchType === 'phone').map((s) => normalizeE164Phone(s.matchValue, defaultCountryCode) || s.matchValue.replace(/\D/g, ''))
  );
  const supIds = new Set(
    suppressionList.filter((s) => s.matchType === 'userId').map((s) => String(s.matchValue).trim())
  );
  const supKeywords = suppressionList
    .filter((s) => s.matchType === 'keyword')
    .map((s) => s.matchValue.trim().toLowerCase())
    .filter(Boolean);

  const seenByKey = new Map<string, AudienceLead>();
  const cleanedLeads: AudienceLead[] = [];

  for (const raw of leads) {
    // Step 1: Drop bots, deleted, and optionally admins
    if (removeBotsAndDeleted && (raw.isBot || raw.isDeleted)) {
      removedBotsDeleted++;
      continue;
    }
    if (removeAdmins && raw.isAdmin) {
      removedBotsDeleted++;
      continue;
    }

    // Step 2: Normalize E.164 phones & usernames
    const cleanPhone = raw.phone ? normalizeE164Phone(raw.phone, defaultCountryCode) : '';
    if (raw.phone && cleanPhone && cleanPhone !== raw.phone) normalizedPhones++;
    const cleanUser = raw.username ? normalizeCleanUsername(raw.username) : '';
    if (raw.username && cleanUser && `@${cleanUser}` !== raw.username && cleanUser !== raw.username) {
      normalizedUsernames++;
    }

    // Step 4: Syntax / reachability validation
    if (requireReachable && !cleanUser && !cleanPhone) {
      invalidCount++;
      continue;
    }
    if (!cleanUser && !cleanPhone && !raw.userId) {
      invalidCount++;
      continue;
    }

    // Step 5: Suppression / Global opt-out matching
    const nameBio = `${raw.displayName ?? ''} ${raw.bio ?? ''} ${raw.username ?? ''}`.toLowerCase();
    const isSuppressed =
      (raw.userId && supIds.has(String(raw.userId).trim())) ||
      (cleanUser && supUsernames.has(cleanUser)) ||
      (cleanPhone && supPhones.has(cleanPhone)) ||
      supKeywords.some((kw) => nameBio.includes(kw));

    if (isSuppressed) {
      suppressedCount++;
      continue;
    }

    const normalized: AudienceLead = {
      ...raw,
      username: cleanUser ? `@${cleanUser}` : raw.username ? '' : '',
      phone: cleanPhone || raw.phone || '',
      displayName: (raw.displayName || '').replace(/\s+/g, ' ').trim(),
    };

    // Step 3: Deduplicate with richest-record merge
    const dedupKey = normalized.userId
      ? `id:${normalized.userId}`
      : cleanUser
      ? `u:${cleanUser}`
      : cleanPhone
      ? `p:${cleanPhone}`
      : `row:${normalized.id}`;

    const existing = seenByKey.get(dedupKey);
    if (existing) {
      deduplicatedCount++;
      const merged: AudienceLead = {
        ...existing,
        bio: existing.bio || normalized.bio,
        phone: existing.phone || normalized.phone,
        username: existing.username || normalized.username,
        hasPhoto: existing.hasPhoto || normalized.hasPhoto,
        aiScore: Math.max(existing.aiScore ?? 0, normalized.aiScore ?? 0),
      };
      seenByKey.set(dedupKey, merged);
      continue;
    }

    // Step 6: Deterministic baseline score if missing
    if (normalized.aiScore === null || normalized.aiScore === undefined) {
      let score = 20;
      if (normalized.username) score += 20;
      if (normalized.phone) score += 20;
      if (normalized.hasPhoto) score += 10;
      if (normalized.bio) score += 15;
      if (normalized.lastSeen === 'online' || normalized.lastSeen === '24h' || normalized.lastSeen === '3d') score += 15;
      normalized.aiScore = Math.min(100, score);
    }

    seenByKey.set(dedupKey, normalized);
  }

  let hotCount = 0;
  let warmCount = 0;
  let coldCount = 0;

  for (const lead of seenByKey.values()) {
    const s = lead.aiScore ?? 0;
    if (s >= 75) hotCount++;
    else if (s >= 45) warmCount++;
    else coldCount++;
    cleanedLeads.push(lead);
  }

  const qualityAfter = computeDataQualityScore(cleanedLeads);

  return {
    cleanedLeads,
    qualityBefore,
    qualityAfter,
    inputCount: leads.length,
    outputCount: cleanedLeads.length,
    removedBotsDeleted,
    normalizedPhones,
    normalizedUsernames,
    deduplicatedCount,
    suppressedCount,
    invalidCount,
    hotCount,
    warmCount,
    coldCount,
  };
}

// ============================================================================
// 5. Growth & Invites Rules (Domain 8)
// ============================================================================
export type DestinationChatType = 'basic_group' | 'supergroup' | 'channel';

export function getDestinationCapacityLimit(chatType: DestinationChatType): {
  totalMembersCap: number;
  directAddCap: number;
  noteAr: string;
} {
  if (chatType === 'basic_group') {
    return { totalMembersCap: 200, directAddCap: 200, noteAr: 'مجموعة عادية — الحد الأقصى 200 عضو.' };
  }
  if (chatType === 'channel') {
    return { totalMembersCap: 1_000_000, directAddCap: 200, noteAr: 'قناة — الإضافة المباشرة للمالك متاحة لأول 200 مشترك فقط.' };
  }
  return { totalMembersCap: 200_000, directAddCap: 200_000, noteAr: 'مجموعة فائقة — السعة القصوى 200,000 عضو.' };
}

export function computeLinkConversionRate(joins: number, requests: number, approved: number): number {
  const denom = Math.max(0, requests) > 0 ? requests : Math.max(0, joins);
  if (denom === 0) return 0;
  const num = requests > 0 ? approved : joins;
  return Math.min(100, Math.round((num / denom) * 100));
}

export function evaluateJoinRequestAutoRule(params: {
  applicantName: string;
  applicantUsername?: string | null;
  hasAvatar: boolean;
  requireAvatar: boolean;
  requireUsername: boolean;
  blockedWords: string[];
}): { decision: 'approve' | 'reject' | 'review'; reason: string } {
  const lower = params.applicantName.toLowerCase();
  const hit = params.blockedWords.find((w) => w.trim() && lower.includes(w.trim().toLowerCase()));
  if (hit) {
    return { decision: 'reject', reason: `اسم المتقدم يحتوي على كلمة محظورة: ${hit}` };
  }
  if (params.requireAvatar && !params.hasAvatar) {
    return { decision: 'reject', reason: 'رفض تلقائي: لا توجد صورة ملف شخصي.' };
  }
  if (params.requireUsername && !params.applicantUsername?.trim()) {
    return { decision: 'reject', reason: 'رفض تلقائي: لا يوجد اسم مستخدم.' };
  }
  return { decision: 'approve', reason: 'اجتاز قواعد القبول التلقائي.' };
}

// ============================================================================
// 6. First-Message Policy Checker, Opt-Out Detector & Auto-Responder (Domain 9 & 13)
// ============================================================================
export interface FirstMessageAuditResult {
  passed: boolean;
  score: number; // 0..100
  warnings: string[];
  hasLink: boolean;
  hasQuestion: boolean;
  lineCount: number;
  charCount: number;
}

const SPAM_TRIGGER_WORDS = [
  'مضمون 100',
  'اربح الآن',
  'ربح سريع',
  'فرصة لا تعوض',
  'free money',
  'guaranteed profit',
  'click here',
  'crypto signal',
];

export function auditFirstMessagePolicy(text: string): FirstMessageAuditResult {
  const clean = text.trim();
  const lines = clean ? clean.split('\n').filter((l) => l.trim().length > 0) : [];
  const hasLink = /(https?:\/\/|t\.me\/|www\.)/i.test(clean);
  const hasQuestion = /[؟?]/.test(clean);
  const warnings: string[] = [];
  let score = 100;

  if (!clean) {
    return { passed: false, score: 0, warnings: ['النص فارغ.'], hasLink: false, hasQuestion: false, lineCount: 0, charCount: 0 };
  }
  if (hasLink) {
    score -= 35;
    warnings.push('يُحذّر من وضع روابط في الرسالة الأولى — ضع الرابط في الخطوة الثانية بعد تلقي الرد.');
  }
  if (lines.length > 3 || clean.length > 260) {
    score -= 25;
    warnings.push('الرسالة طويلة؛ يُوصى بالاكتفاء بسطر إلى سطرين في التواصل الأول.');
  }
  if (!hasQuestion) {
    score -= 15;
    warnings.push('لا يوجد سؤال ختامي قصير يشجّع على الرد.');
  }
  const spamHit = SPAM_TRIGGER_WORDS.find((w) => clean.toLowerCase().includes(w));
  if (spamHit) {
    score -= 25;
    warnings.push(`عبارة قد تُصنّف كمزعجة (Spam): «${spamHit}».`);
  }

  const finalScore = Math.max(0, Math.min(100, score));
  return {
    passed: finalScore >= 70 && !hasLink,
    score: finalScore,
    warnings,
    hasLink,
    hasQuestion,
    lineCount: lines.length,
    charCount: clean.length,
  };
}

const OPT_OUT_PATTERNS = [
  'توقف',
  'إلغاء الاشتراك',
  'الغاء الاشتراك',
  'لا تراسلني',
  'احذف رقمي',
  'stop',
  'unsubscribe',
  'opt out',
  'do not message',
];

export function detectOptOutKeyword(text: string): string | null {
  const lower = (text || '').trim().toLowerCase();
  if (!lower) return null;
  for (const kw of OPT_OUT_PATTERNS) {
    if (lower.includes(kw)) return kw;
  }
  return null;
}

export function validateSafeRegex(pattern: string): { valid: boolean; reason?: string } {
  const clean = (pattern || '').trim();
  if (!clean) return { valid: false, reason: 'النمط فارغ.' };
  if (clean.length > 120) {
    return { valid: false, reason: 'طول التعبير النمطي يتجاوز الحد الآمن (120 حرفاً).' };
  }
  // Reject backreferences which can trigger exponential backtracking
  if (/\\[1-9]/.test(clean)) {
    return { valid: false, reason: 'يُمنع استخدام المراجع الخلفية (Backreferences) داخل Regex حمايةً للخادم.' };
  }
  // Reject nested quantifiers such as (a+)+, (a*)+, (a+)*, (a{2,})+
  if (/\([^)]*[+*][^)]*\)\s*[+*{]/.test(clean)) {
    return { valid: false, reason: 'نمط Regex غير آمن (تكرار متداخل قد يسبب بطءاً أو تعليقاً للخادم — ReDoS).' };
  }
  // Reject excessive alternation groups
  const pipes = (clean.match(/\|/g) || []).length;
  if (pipes > 12) {
    return { valid: false, reason: 'عدد الخيارات البديلة (|) داخل Regex يتجاوز الحد الآمن (12).' };
  }
  try {
    new RegExp(clean, 'i');
    return { valid: true };
  } catch {
    return { valid: false, reason: 'صيغة التعبير النمطي (Regex) غير صحيحة.' };
  }
}

export function matchAutoResponderRule(
  text: string,
  rules: Array<{ matchMode: 'contains' | 'exact' | 'regex' | 'any'; pattern: string; enabled: boolean; priority: number }>
): number {
  const input = (text || '').trim().slice(0, 1000);
  const sorted = rules
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => r.enabled)
    .sort((a, b) => b.r.priority - a.r.priority);

  for (const { r, idx } of sorted) {
    if (r.matchMode === 'any') return idx;
    if (!r.pattern.trim()) continue;
    if (r.matchMode === 'exact' && input.toLowerCase() === r.pattern.trim().toLowerCase()) return idx;
    if (r.matchMode === 'contains' && input.toLowerCase().includes(r.pattern.trim().toLowerCase())) return idx;
    if (r.matchMode === 'regex') {
      const safeCheck = validateSafeRegex(r.pattern);
      if (!safeCheck.valid) continue;
      try {
        if (new RegExp(r.pattern, 'i').test(input)) return idx;
      } catch {
        // Ignore invalid regex safely
      }
    }
  }
  return -1;
}

export type OrchestratedReplyAction =
  | 'opt_out'
  | 'blocked'
  | 'suppressed_by_crm'
  | 'loop_guarded'
  | 'handoff_human'
  | 'draft'
  | 'auto_reply'
  | 'gemini_reply'
  | 'none';

export function evaluateAutoReplyOrchestration(params: {
  incomingText: string;
  isBlacklisted?: boolean;
  crmMeta?: { dealStage?: string; inboxState?: string; snoozeUntil?: string | null };
  inWorkHours?: boolean;
  autoReplyCount?: number;
  maxRepliesPerThread?: number;
  lastAutoReplyAt?: string | null;
  cooldownMinutes?: number;
  nowMs?: number;
  rules: Array<{
    id?: string;
    name?: string;
    matchMode: 'contains' | 'exact' | 'regex' | 'any';
    pattern: string;
    action: 'auto_reply' | 'draft' | 'handoff_human' | 'opt_out';
    responseText?: string;
    businessHoursOnly?: boolean;
    enabled: boolean;
    priority: number;
  }>;
  geminiEnabled: boolean;
}): {
  action: OrchestratedReplyAction;
  allowGemini: boolean;
  optOutKeyword: string | null;
  matchedRuleIndex: number;
  responseText: string;
  reason: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const inWorkHours = params.inWorkHours !== false;

  // 1. Opt-out guard ALWAYS wins first
  const optOutHit = detectOptOutKeyword(params.incomingText);
  if (optOutHit) {
    return {
      action: 'opt_out',
      allowGemini: false,
      optOutKeyword: optOutHit,
      matchedRuleIndex: -1,
      responseText: '',
      reason: `تم رصد عبارة إلغاء اشتراك («${optOutHit}») — إيقاف فوري لكل الردود.`,
    };
  }

  // 2. Blacklist / Suppression list
  if (params.isBlacklisted) {
    return {
      action: 'blocked',
      allowGemini: false,
      optOutKeyword: null,
      matchedRuleIndex: -1,
      responseText: '',
      reason: 'المرسل محجوب في القائمة السوداء أو قائمة الاستبعاد.',
    };
  }

  // 3. CRM stage & Inbox state guard
  if (params.crmMeta) {
    const stage = String(params.crmMeta.dealStage || '').toLowerCase();
    const state = String(params.crmMeta.inboxState || '').toLowerCase();
    if (stage === 'unsubscribed' || stage === 'lost' || stage === 'won') {
      return {
        action: 'suppressed_by_crm',
        allowGemini: false,
        optOutKeyword: null,
        matchedRuleIndex: -1,
        responseText: '',
        reason: `المحادثة في مرحلة مغلقة (${stage}) — تم منع الرد التلقائي.`,
      };
    }
    if (state === 'done' || state === 'archived') {
      return {
        action: 'suppressed_by_crm',
        allowGemini: false,
        optOutKeyword: null,
        matchedRuleIndex: -1,
        responseText: '',
        reason: `المحادثة ${state === 'archived' ? 'مؤرشفة' : 'منجزة'} — تم منع الرد التلقائي.`,
      };
    }
    if (state === 'snoozed' && params.crmMeta.snoozeUntil) {
      const snTs = Date.parse(params.crmMeta.snoozeUntil);
      if (Number.isFinite(snTs) && snTs > nowMs) {
        return {
          action: 'suppressed_by_crm',
          allowGemini: false,
          optOutKeyword: null,
          matchedRuleIndex: -1,
          responseText: '',
          reason: 'المحادثة مؤجلة حالياً — تم تأجيل الرد الآلي.',
        };
      }
    }
  }

  // 4. Loop prevention (max auto-replies per thread + cooldown)
  const maxReplies = Math.max(1, Math.min(20, Number(params.maxRepliesPerThread ?? 3)));
  if ((params.autoReplyCount ?? 0) >= maxReplies) {
    return {
      action: 'loop_guarded',
      allowGemini: false,
      optOutKeyword: null,
      matchedRuleIndex: -1,
      responseText: '',
      reason: `تم بلوغ الحد الأقصى للردود الآلية المتتالية (${maxReplies}).`,
    };
  }
  const cooldownMin = Math.max(0, Number(params.cooldownMinutes ?? 2));
  if (cooldownMin > 0 && params.lastAutoReplyAt) {
    const lastTs = Date.parse(params.lastAutoReplyAt);
    if (Number.isFinite(lastTs) && nowMs - lastTs < cooldownMin * 60_000) {
      return {
        action: 'loop_guarded',
        allowGemini: false,
        optOutKeyword: null,
        matchedRuleIndex: -1,
        responseText: '',
        reason: `فترة التهدئة للرد الآلي نشطة (${cooldownMin} دقيقة).`,
      };
    }
  }

  // 5. Explicit auto-responder rules (filtering out business_hours_only outside schedule)
  const eligibleRules = params.rules.map((r) => ({
    ...r,
    enabled: Boolean(r.enabled && (!r.businessHoursOnly || inWorkHours)),
  }));
  const matchedIdx = matchAutoResponderRule(params.incomingText, eligibleRules);
  if (matchedIdx >= 0) {
    const hit = params.rules[matchedIdx];
    return {
      action: hit.action,
      allowGemini: false,
      optOutKeyword: null,
      matchedRuleIndex: matchedIdx,
      responseText: (hit.responseText || '').trim(),
      reason: `طابقت القاعدة «${hit.name || matchedIdx + 1}» (${hit.action}).`,
    };
  }

  // 6. Gemini fallback ONLY when enabled, inside work hours, and no rule matched
  if (params.geminiEnabled && inWorkHours) {
    return {
      action: 'gemini_reply',
      allowGemini: true,
      optOutKeyword: null,
      matchedRuleIndex: -1,
      responseText: '',
      reason: 'لم تطابق أي قاعدة صريحة — مؤهل للرد الذكي عبر Gemini.',
    };
  }

  return {
    action: 'none',
    allowGemini: false,
    optOutKeyword: null,
    matchedRuleIndex: -1,
    responseText: '',
    reason: inWorkHours ? 'لا توجد قاعدة مطابقة والرد الذكي معطّل.' : 'خارج ساعات العمل المحددة.',
  };
}

export function computeSlaStatus(params: {
  updatedAtIso?: string | null;
  slaMinutes?: number;
  inboxState?: string;
  dealStage?: string;
  hasUnread?: boolean;
  nowMs?: number;
}): { status: 'ok' | 'warning' | 'breached' | 'closed'; elapsedMinutes: number; remainingMinutes: number; slaMinutes: number } {
  const slaMinutes = Math.max(5, Number(params.slaMinutes ?? 60));
  const stage = String(params.dealStage || '').toLowerCase();
  const state = String(params.inboxState || '').toLowerCase();
  if (stage === 'won' || stage === 'lost' || stage === 'unsubscribed' || state === 'done' || state === 'archived') {
    return { status: 'closed', elapsedMinutes: 0, remainingMinutes: slaMinutes, slaMinutes };
  }
  if (!params.hasUnread) {
    return { status: 'ok', elapsedMinutes: 0, remainingMinutes: slaMinutes, slaMinutes };
  }
  const nowMs = params.nowMs ?? Date.now();
  const normalizedIso = params.updatedAtIso
    ? (params.updatedAtIso.includes('T') ? params.updatedAtIso : params.updatedAtIso.replace(' ', 'T') + 'Z')
    : '';
  const startMs = normalizedIso ? Date.parse(normalizedIso) : NaN;
  if (!Number.isFinite(startMs)) {
    return { status: 'ok', elapsedMinutes: 0, remainingMinutes: slaMinutes, slaMinutes };
  }
  const elapsedMinutes = Math.max(0, Math.round((nowMs - startMs) / 60_000));
  const remainingMinutes = slaMinutes - elapsedMinutes;
  const status = remainingMinutes < 0 ? 'breached' : remainingMinutes <= Math.max(10, Math.round(slaMinutes * 0.25)) ? 'warning' : 'ok';
  return { status, elapsedMinutes, remainingMinutes, slaMinutes };
}

export function estimateSpintaxVariations(template: string): number {
  const clean = (template || '').trim();
  if (!clean) return 0;
  let total = 1;
  const matches = clean.match(/\{([^{}]+)\}/g) || [];
  for (const m of matches) {
    const inner = m.slice(1, -1);
    if (!inner.includes('|')) continue;
    const count = inner.split('|').filter((p) => p.trim().length > 0).length;
    if (count > 1) total = Math.min(1_000_000, total * count);
  }
  return total;
}

export function sanitizeAiPromptInput(text: string, maxLen = 600): string {
  const cleaned = String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned;
}

export function isWithinDailyDmCap(account: { dailyDmsUsed?: number; dailyDmsCap?: number }): {
  allowed: boolean;
  used: number;
  cap: number;
  remaining: number;
} {
  const used = Math.max(0, Number(account.dailyDmsUsed ?? 0));
  const cap = Math.max(0, Number(account.dailyDmsCap ?? 0));
  if (cap === 0) return { allowed: false, used, cap, remaining: 0 };
  return { allowed: used < cap, used, cap, remaining: Math.max(0, cap - used) };
}


// ============================================================================
// 7. Forwarder / Reposter Text Transformation (Domain 10)
// ============================================================================
export function applyForwarderTransform(
  rawText: string,
  rules: {
    whitelistKeywords?: string[];
    blacklistKeywords?: string[];
    findReplace?: Array<{ find: string; replace: string; isRegex?: boolean }>;
    header?: string;
    footer?: string;
    attributionSource?: string;
    stripLinks?: boolean;
  }
): { allowed: boolean; text: string; reason?: string } {
  const lower = rawText.toLowerCase();
  if (rules.blacklistKeywords?.some((k) => k.trim() && lower.includes(k.trim().toLowerCase()))) {
    return { allowed: false, text: '', reason: 'محجوب بواسطة كلمة مفتاحية في القائمة السوداء.' };
  }
  const white = (rules.whitelistKeywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (white.length > 0 && !white.some((k) => lower.includes(k))) {
    return { allowed: false, text: '', reason: 'لم يطابق أي كلمة في القائمة البيضاء.' };
  }

  let out = rawText;
  if (rules.stripLinks) {
    out = out.replace(/https?:\/\/\S+|t\.me\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();
  }
  for (const pair of rules.findReplace ?? []) {
    if (!pair.find) continue;
    if (pair.isRegex) {
      try {
        out = out.replace(new RegExp(pair.find, 'gi'), pair.replace ?? '');
      } catch {
        // Ignore bad regex
      }
    } else {
      out = out.split(pair.find).join(pair.replace ?? '');
    }
  }

  const parts: string[] = [];
  if (rules.header?.trim()) parts.push(rules.header.trim());
  if (out.trim()) parts.push(out.trim());
  if (rules.attributionSource?.trim()) parts.push(`المصدر: ${rules.attributionSource.trim()}`);
  if (rules.footer?.trim()) parts.push(rules.footer.trim());

  return { allowed: true, text: parts.join('\n\n') };
}

// ============================================================================
// 8. Quality Breakdown, Source Ranking, CRM Funnel, Cost/ROI & Diagnostics (Domains 6, 7, 13, 14)
// ============================================================================
export interface LeadQualityBreakdown {
  total: number;
  completenessPct: number;
  reachabilityPct: number;
  uniquenessPct: number;
  freshnessPct: number;
  activeRatePct: number;
  botsOrDeletedPct: number;
  compositeScore: number;
  hotCount: number;
  warmCount: number;
  coldCount: number;
}

export function computeLeadQualityBreakdown(leads: AudienceLead[]): LeadQualityBreakdown {
  const n = leads.length;
  if (n === 0) {
    return {
      total: 0,
      completenessPct: 0,
      reachabilityPct: 0,
      uniquenessPct: 100,
      freshnessPct: 0,
      activeRatePct: 0,
      botsOrDeletedPct: 0,
      compositeScore: 0,
      hotCount: 0,
      warmCount: 0,
      coldCount: 0,
    };
  }
  let complete = 0;
  let reachable = 0;
  let fresh = 0;
  let active = 0;
  let bad = 0;
  let dupes = 0;
  let hotCount = 0;
  let warmCount = 0;
  let coldCount = 0;
  const seen = new Set<string>();

  for (const l of leads) {
    const u = normalizeCleanUsername(l.username);
    const p = normalizeE164Phone(l.phone);
    if ((l.displayName?.trim() || u) && (l.bio?.trim() || l.hasPhoto || p)) complete++;
    if (u || p) reachable++;
    if (l.isBot || l.isDeleted) bad++;
    if (l.lastSeen === 'online' || l.lastSeen === '24h' || l.lastSeen === '3d') fresh++;
    if (!l.isBot && !l.isDeleted && (l.lastSeen === 'online' || l.lastSeen === '24h' || l.lastSeen === '3d' || l.lastSeen === 'week')) {
      active++;
    }
    const key = l.userId ? `id:${l.userId}` : u ? `u:${u}` : p ? `p:${p}` : `r:${l.id}`;
    if (seen.has(key)) dupes++;
    else seen.add(key);

    const score = l.aiScore ?? 0;
    if (score >= 75) hotCount++;
    else if (score >= 45) warmCount++;
    else coldCount++;
  }

  return {
    total: n,
    completenessPct: Math.round((complete / n) * 100),
    reachabilityPct: Math.round((reachable / n) * 100),
    uniquenessPct: Math.round((1 - dupes / n) * 100),
    freshnessPct: Math.round((fresh / n) * 100),
    activeRatePct: Math.round((active / n) * 100),
    botsOrDeletedPct: Math.round((bad / n) * 100),
    compositeScore: computeDataQualityScore(leads),
    hotCount,
    warmCount,
    coldCount,
  };
}

export interface SourceQualityRow {
  sourceGroup: string;
  total: number;
  usernamePct: number;
  photoPct: number;
  bioPct: number;
  activePct: number;
  qualityScore: number;
}

export function computeSourceQualityRanking(leads: AudienceLead[]): SourceQualityRow[] {
  const buckets = new Map<string, AudienceLead[]>();
  for (const l of leads) {
    const key = (l.sourceGroup || 'غير مصنّف').trim() || 'غير مصنّف';
    const arr = buckets.get(key) ?? [];
    arr.push(l);
    buckets.set(key, arr);
  }
  return [...buckets.entries()]
    .map(([sourceGroup, arr]) => {
      const n = arr.length;
      const withUser = arr.filter((x) => Boolean(normalizeCleanUsername(x.username))).length;
      const withPhoto = arr.filter((x) => x.hasPhoto).length;
      const withBio = arr.filter((x) => Boolean(x.bio?.trim())).length;
      const active = arr.filter((x) => !x.isBot && !x.isDeleted && (x.lastSeen === 'online' || x.lastSeen === '24h' || x.lastSeen === '3d' || x.lastSeen === 'week')).length;
      return {
        sourceGroup,
        total: n,
        usernamePct: Math.round((withUser / n) * 100),
        photoPct: Math.round((withPhoto / n) * 100),
        bioPct: Math.round((withBio / n) * 100),
        activePct: Math.round((active / n) * 100),
        qualityScore: computeDataQualityScore(arr),
      };
    })
    .sort((a, b) => b.qualityScore - a.qualityScore);
}

export const CRM_PIPELINE_STAGES = [
  { id: 'new', labelAr: 'جديد' },
  { id: 'contacted', labelAr: 'تم التواصل' },
  { id: 'replied', labelAr: 'تم الرد' },
  { id: 'qualified', labelAr: 'مؤهل' },
  { id: 'meeting_booked', labelAr: 'اجتماع محجوز' },
  { id: 'won', labelAr: 'صفقة ناجحة' },
  { id: 'lost', labelAr: 'خسارة' },
  { id: 'opted_out', labelAr: 'إلغاء اشتراك' },
] as const;

export type CrmStageId = (typeof CRM_PIPELINE_STAGES)[number]['id'];

export function computeCrmFunnel(
  rows: Array<{ deal_stage?: string; deal_value?: number }>
): { stages: Array<{ id: CrmStageId; labelAr: string; count: number; totalValue: number }>; totalDeals: number; totalPipelineValue: number; wonValue: number } {
  const counts = new Map<string, { count: number; value: number }>();
  let totalPipelineValue = 0;
  let wonValue = 0;
  for (const r of rows) {
    const st = r.deal_stage || 'new';
    const val = Math.max(0, Number(r.deal_value ?? 0));
    const cur = counts.get(st) ?? { count: 0, value: 0 };
    cur.count += 1;
    cur.value += val;
    counts.set(st, cur);
    totalPipelineValue += val;
    if (st === 'won') wonValue += val;
  }
  return {
    stages: CRM_PIPELINE_STAGES.map((s) => ({
      id: s.id,
      labelAr: s.labelAr,
      count: counts.get(s.id)?.count ?? 0,
      totalValue: Math.round((counts.get(s.id)?.value ?? 0) * 100) / 100,
    })),
    totalDeals: rows.length,
    totalPipelineValue: Math.round(totalPipelineValue * 100) / 100,
    wonValue: Math.round(wonValue * 100) / 100,
  };
}

export function computeCostAndRoi(params: {
  accountsCostUsd: number;
  proxiesCostUsd: number;
  aiBudgetUsd: number;
  otherCostUsd: number;
  monthlyBudgetCapUsd: number;
  leadsCount: number;
  repliesCount: number;
  membersAdded: number;
  wonRevenueUsd: number;
}) {
  const totalCostUsd =
    Math.max(0, params.accountsCostUsd) +
    Math.max(0, params.proxiesCostUsd) +
    Math.max(0, params.aiBudgetUsd) +
    Math.max(0, params.otherCostUsd);
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const costPerLead = params.leadsCount > 0 ? round2(totalCostUsd / params.leadsCount) : 0;
  const costPerReply = params.repliesCount > 0 ? round2(totalCostUsd / params.repliesCount) : 0;
  const costPerMember = params.membersAdded > 0 ? round2(totalCostUsd / params.membersAdded) : 0;
  const roiPct = totalCostUsd > 0 ? Math.round(((params.wonRevenueUsd - totalCostUsd) / totalCostUsd) * 100) : 0;
  const budgetUtilizationPct =
    params.monthlyBudgetCapUsd > 0 ? Math.round((totalCostUsd / params.monthlyBudgetCapUsd) * 100) : 0;

  return {
    totalCostUsd: round2(totalCostUsd),
    costPerLead,
    costPerReply,
    costPerMember,
    roiPct,
    budgetUtilizationPct,
    overBudget: params.monthlyBudgetCapUsd > 0 && totalCostUsd > params.monthlyBudgetCapUsd,
  };
}

export interface ErrorDictionaryEntry {
  code: string;
  category: 'rate_limit' | 'privacy' | 'auth' | 'proxy' | 'destination' | 'policy';
  meaningAr: string;
  autoActionAr: string;
  operatorActionAr: string;
  countsAsAccountError: boolean;
}

export const ERROR_DICTIONARY: ErrorDictionaryEntry[] = [
  {
    code: 'FloodWaitError',
    category: 'rate_limit',
    meaningAr: 'طلب تيليغرام الانتظار لعدد محدد من الثواني بسبب كثرة الطلبات.',
    autoActionAr: 'انتظار المدة الدقيقة دون إدخال الحساب في الحجر؛ إذا تجاوزت 6 ساعات يخرج مؤقتاً ثم يعود.',
    operatorActionAr: 'خفض الوتيرة أو زيادة الفواصل العشوائية وتوسيع عدد الحسابات المشاركة.',
    countsAsAccountError: false,
  },
  {
    code: 'PeerFloodError',
    category: 'rate_limit',
    meaningAr: 'تقييد مؤقت من مراسلة أو دعوة غير جهات الاتصال (غالباً 24–72 ساعة).',
    autoActionAr: 'إيقاف فوري غير قابل للتعطيل عن المراسلة/الدعوة وتحويل مؤشر المخاطرة للأحمر.',
    operatorActionAr: 'فحص @SpamBot ومراجعة نص الرسالة الأولى وإعادة تسخين الحساب بعد انتهاء المهلة.',
    countsAsAccountError: true,
  },
  {
    code: 'UserPrivacyRestrictedError',
    category: 'privacy',
    meaningAr: 'المستهدف أغلق الإضافة للمجموعات أو الرسائل الخاصة من إعدادات الخصوصية.',
    autoActionAr: 'تصنيف الهدف كـ Skipped وتحويله اختيارياً لطابور DM Fallback دون عقاب الحساب.',
    operatorActionAr: 'استخدام رابط الدعوة أو طلب الانضمام بدلاً من الإضافة المباشرة.',
    countsAsAccountError: false,
  },
  {
    code: 'UserNotMutualContactError',
    category: 'privacy',
    meaningAr: 'الحساب أو المستهدف يشترط اتصالاً متبادلاً قبل الإضافة أو المراسلة.',
    autoActionAr: 'تخطي الهدف دون إعادة محاولة متكررة.',
    operatorActionAr: 'نقل هذا الحساب لدور دافئ/احتياطي أو استخدام رابط الدعوة.',
    countsAsAccountError: false,
  },
  {
    code: 'UserChannelsTooMuchError',
    category: 'destination',
    meaningAr: 'تجاوز المستخدم حد القنوات (500 للعادي أو 1000 للمميز).',
    autoActionAr: 'تخطي دائم للهدف.',
    operatorActionAr: 'لا إجراء مطلوب على الحساب.',
    countsAsAccountError: false,
  },
  {
    code: 'ChatAdminRequiredError',
    category: 'destination',
    meaningAr: 'الحساب لا يملك صلاحية المشرف المطلوبة في الوجهة.',
    autoActionAr: 'تعليق مهمة الوجهة وإصدار تنبيه تشغيلي.',
    operatorActionAr: 'منح الحساب صلاحية الإضافة/النشر في إعدادات الوجهة أو تعيين حساب مشرف.',
    countsAsAccountError: true,
  },
  {
    code: 'AuthKeyUnregisteredError',
    category: 'auth',
    meaningAr: 'فقدان مفتاح التوثيق أو إلغاء الجلسة من تيليغرام.',
    autoActionAr: 'وسم الحساب بـ Session Revoked وخصم 30 نقطة وإيقافه فوراً.',
    operatorActionAr: 'إعادة التوثيق برقم الهاتف أو QR واستبدال الجلسة.',
    countsAsAccountError: true,
  },
  {
    code: 'PhoneNumberBannedError',
    category: 'auth',
    meaningAr: 'حظر رقم الهاتف نهائياً من خوادم تيليغرام.',
    autoActionAr: 'وسم الحساب بـ Banned وتصفير درجة الصحة وإزالته من المهام.',
    operatorActionAr: 'تدقيق البروكسي ومصدر الجلسة قبل استبدال الحساب من الاحتياطي.',
    countsAsAccountError: true,
  },
  {
    code: 'ProxyDrop',
    category: 'proxy',
    meaningAr: 'فشل الاتصال عبر البروكسي أو تعذر الوصول لمراكز بيانات تيليغرام (DC1–DC5).',
    autoActionAr: 'تعليق الحساب لحين استبدال البروكسي تلقائياً أو يدوياً.',
    operatorActionAr: 'فحص البروكسي في مركز البروكسيات والتأكد من صلاحيته وانتهاء المهلة.',
    countsAsAccountError: false,
  },
  {
    code: 'PhantomAddWarning',
    category: 'policy',
    meaningAr: 'نجاح ظاهري لاستدعاء API دون زيادة حقيقية في عدد أعضاء الوجهة.',
    autoActionAr: 'إصدار تنبيه فوري لإيقاف الإغراق ومراجعة الوجهة.',
    operatorActionAr: 'إيقاف الحملة مؤقتاً وفحص صلاحيات الوجهة وسمعة الحسابات المستخدمة.',
    countsAsAccountError: true,
  },
];

export type ReportPresetId =
  | 'daily-ops'
  | 'weekly-health'
  | 'campaign-summary'
  | 'data-quality'
  | 'compliance-pack';

export function buildAnalyticsReportPreset(
  preset: ReportPresetId,
  ctx: {
    workspaceId: string;
    accountsCount: number;
    activeAccounts: number;
    avgHealthScore: number;
    proxiesCount: number;
    onlineProxies: number;
    leadsBreakdown: LeadQualityBreakdown;
    crmFunnel: ReturnType<typeof computeCrmFunnel>;
    suppressionCount: number;
    erasureCount: number;
    alertsOpen: number;
    tasksCount: number;
  }
) {
  const generatedAt = new Date().toISOString();
  const base = { preset, workspaceId: ctx.workspaceId, generatedAt };
  if (preset === 'daily-ops') {
    return {
      ...base,
      titleAr: 'تقرير العمليات اليومية',
      metrics: {
        accountsTotal: ctx.accountsCount,
        accountsActive: ctx.activeAccounts,
        proxiesOnline: `${ctx.onlineProxies}/${ctx.proxiesCount}`,
        tasksTotal: ctx.tasksCount,
        alertsOpen: ctx.alertsOpen,
        leadsTotal: ctx.leadsBreakdown.total,
      },
    };
  }
  if (preset === 'weekly-health') {
    return {
      ...base,
      titleAr: 'تقرير الصحة الأسبوعي',
      metrics: {
        avgHealthScore: ctx.avgHealthScore,
        activeAccountsPct: ctx.accountsCount ? Math.round((ctx.activeAccounts / ctx.accountsCount) * 100) : 0,
        onlineProxiesPct: ctx.proxiesCount ? Math.round((ctx.onlineProxies / ctx.proxiesCount) * 100) : 0,
        openAlerts: ctx.alertsOpen,
      },
    };
  }
  if (preset === 'campaign-summary') {
    return {
      ...base,
      titleAr: 'ملخص الحملات وقمع CRM',
      metrics: {
        tasksTotal: ctx.tasksCount,
        crmTotalDeals: ctx.crmFunnel.totalDeals,
        crmPipelineValue: ctx.crmFunnel.totalPipelineValue,
        crmWonValue: ctx.crmFunnel.wonValue,
        stages: ctx.crmFunnel.stages,
      },
    };
  }
  if (preset === 'data-quality') {
    return {
      ...base,
      titleAr: 'تقرير جودة البيانات',
      metrics: ctx.leadsBreakdown,
    };
  }
  return {
    ...base,
    titleAr: 'حزمة الامتثال وأصل البيانات',
    metrics: {
      suppressionCount: ctx.suppressionCount,
      erasureRequestsProcessed: ctx.erasureCount,
      leadsReachablePct: ctx.leadsBreakdown.reachabilityPct,
      botsOrDeletedPct: ctx.leadsBreakdown.botsOrDeletedPct,
      redactionPolicy: 'خالية تماماً من كلمات المرور والجلسات النصية ومفاتيح API.',
    },
  };
}

// ============================================================================
// 9. Automation Runtime Guards: API Scopes, Capacity, CSV, Retention & Events
// ============================================================================
export function hasRequiredApiScope(grantedScopes: string[], requiredScope: string): boolean {
  if (!Array.isArray(grantedScopes) || grantedScopes.length === 0) return false;
  if (grantedScopes.includes('*') || grantedScopes.includes('admin:*')) return true;
  if (grantedScopes.includes(requiredScope)) return true;
  const [domain] = requiredScope.split(':');
  if (domain && grantedScopes.includes(`${domain}:*`)) return true;
  return false;
}

export function evaluateDestinationCapacity(params: {
  memberCount: number;
  capacityLimit: number;
  rotateAfterMembers?: number;
}): { canAdd: boolean; remaining: number; shouldRotate: boolean; reasonAr: string } {
  const count = Math.max(0, Number(params.memberCount ?? 0));
  const limit = Math.max(1, Number(params.capacityLimit ?? 200));
  const rotateAt = Math.max(0, Number(params.rotateAfterMembers ?? 0));
  const remaining = Math.max(0, limit - count);
  if (count >= limit) {
    return {
      canAdd: false,
      remaining: 0,
      shouldRotate: true,
      reasonAr: `بلغت الوجهة سقف السعة (${limit.toLocaleString('en-US')}) — يجب التدوير أو الاعتماد على رابط الدعوة.`,
    };
  }
  if (rotateAt > 0 && count >= rotateAt) {
    return {
      canAdd: true,
      remaining,
      shouldRotate: true,
      reasonAr: `بلغت الوجهة عتبة التدوير المخصصة (${rotateAt.toLocaleString('en-US')}).`,
    };
  }
  return {
    canAdd: true,
    remaining,
    shouldRotate: false,
    reasonAr: `السعة المتاحة: ${remaining.toLocaleString('en-US')} عضو.`,
  };
}

export function csvEscapeCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection while preserving plain numbers
  const trimmed = str.trimStart();
  const safe = /^[=+\-@\t\r]/.test(trimmed) && !/^-?\d+(\.\d+)?$/.test(trimmed) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => csvEscapeCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => csvEscapeCell(cell)).join(','));
  return '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
}

export function computeRetentionCutoffIso(retentionDays: number, nowMs = Date.now()): string {
  const clampedDays = Math.max(7, Math.min(3650, Math.round(Number(retentionDays) || 90)));
  return new Date(nowMs - clampedDays * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
}

const SEVERITY_RANK: Record<'info' | 'warning' | 'critical', number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

export function matchTelegramNotificationEvent(
  severity: 'info' | 'warning' | 'critical',
  minSeverity: 'info' | 'warning' | 'critical'
): boolean {
  return (SEVERITY_RANK[severity] ?? 1) >= (SEVERITY_RANK[minSeverity] ?? 2);
}

export function matchWebhookEventSubscription(subscribedEvents: string[], eventType: string): boolean {
  if (!Array.isArray(subscribedEvents) || subscribedEvents.length === 0) return false;
  if (subscribedEvents.includes('*')) return true;
  if (subscribedEvents.includes(eventType)) return true;
  const [prefix] = eventType.split('.');
  if (prefix && subscribedEvents.includes(`${prefix}.*`)) return true;
  return false;
}

export function extractInterceptorMatches(text: string, keywordsCsv: string, excludeCsv: string): boolean {
  const normalized = (text || '').trim().toLowerCase();
  if (!normalized) return false;
  const excludes = (excludeCsv || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (excludes.some((word) => normalized.includes(word))) return false;
  const includes = (keywordsCsv || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (includes.length === 0) return true;
  return includes.some((word) => normalized.includes(word));
}


