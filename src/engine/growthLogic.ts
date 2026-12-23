// ============================================================================
// Pure Growth & Invite Domain Logic Engine (PDF: Growth-Invite-Interface.pdf)
// Zero side effects — decoupled for fast unit testing via node:test + tsx.
// ============================================================================

export type GrowthPacingPreset = 'quiet' | 'normal' | 'fast' | 'manual';
export type GrowthErrorAction = 'skip' | 'retry' | 'dm_fallback' | 'pause_account' | 'quarantine' | 'stop_task';
/** Derived role synchronized from AccountRole (src/engine/accountVaultLogic.ts — single source of truth). */
export type GrowthAccountRole = 'inviter' | 'assistant' | 'backup';
export type GrowthTargetOutcomeStatus =
  | 'added'
  | 'invited'
  | 'rejected'
  | 'skipped'
  | 'failed'
  | 'closed'
  | 'deferred'
  | 'ghost_detected';

export type GrowthErrorCode =
  | 'FloodWaitError'
  | 'PeerFloodError'
  | 'UserPrivacyRestrictedError'
  | 'UserNotMutualContactError'
  | 'UserChannelsTooMuchError'
  | 'UserBannedInChannelError'
  | 'UsersTooMuchError'
  | 'ChatAdminRequiredError'
  | 'PhoneNotOccupiedError'
  | 'UserAlreadyParticipantError'
  | 'SoftFailError'
  | 'GhostAddDetected'
  | 'MinorGuardBlocked'
  | 'SuppressedDoNotAdd'
  | 'InvalidTargetError'
  | 'UnknownError';

export type GrowthMethodId =
  | 'invite_link'
  | 'join_request_link'
  | 'public_username'
  | 'qr_distribution'
  | 'direct_contact_add'
  | 'username_add'
  | 'phone_contact_add'
  | 'admin_helper_invite'
  | 'bot_managed_links'
  | 'referral_contest'
  | 'cross_promo'
  | 'forced_sub_gate';

export interface GrowthMethodSpec {
  id: GrowthMethodId;
  titleAr: string;
  consentLevel: 'consent_first' | 'semi_direct' | 'direct';
  documentedCapAr: string;
  communityTipAr: string;
  riskLevel: 'low' | 'medium' | 'high';
  supportsChannelsOver200: boolean;
}

export const GROWTH_METHODS_CATALOG: GrowthMethodSpec[] = [
  {
    id: 'invite_link',
    titleAr: 'رابط دعوة لأي مجموعة أو قناة',
    consentLevel: 'consent_first',
    documentedCapAr: 'حد الأعضاء للرابط: 1–99,999 عضو',
    communityTipAr: 'الأكثر أماناً؛ أنشئ رابطاً لكل قناة إعلانية أو شريك لقياس التحويل.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'join_request_link',
    titleAr: 'رابط طلب انضمام (بموافقة)',
    consentLevel: 'consent_first',
    documentedCapAr: 'موافقة المشرف أو البوت قبل الدخول',
    communityTipAr: 'أفضل بوابة لمكافحة السبام والبوتات وتوثيق الموافقة المسبقة.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'public_username',
    titleAr: 'الاسم العام والاكتشاف عبر البحث',
    consentLevel: 'consent_first',
    documentedCapAr: 'متاح للمجموعات الفائقة والقنوات العامة',
    communityTipAr: 'حافظ على وصف واضح وكلمات مفتاحية دقيقة لتصنيف البحث.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'qr_distribution',
    titleAr: 'توزيع رمز الاستجابة السريعة (QR)',
    consentLevel: 'consent_first',
    documentedCapAr: 'يعمل مع أي رابط دعوة نشط',
    communityTipAr: 'مثالي للمطبوعات والفعاليات والمشاركة السريعة عبر الجوال.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'bot_managed_links',
    titleAr: 'الروابط والموافقات المدارة عبر البوت',
    consentLevel: 'consent_first',
    documentedCapAr: 'يتطلب صلاحية إدارة الروابط ودعوة المستخدمين',
    communityTipAr: 'يتيح الفرز الآلي وإرسال الترحيب الخاص وتفعيل Captcha.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'referral_contest',
    titleAr: 'المسابقات وبرامج الإحالة',
    consentLevel: 'consent_first',
    documentedCapAr: 'مرتبطة بروابط دعوة مخصّصة لكل محيل',
    communityTipAr: 'راقب معدل المغادرة بعد انتهاء المسابقة لتقييم جودة المصدر.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'cross_promo',
    titleAr: 'مواضع الترويج المتبادل',
    consentLevel: 'consent_first',
    documentedCapAr: 'دون سقف رسمي للوصول',
    communityTipAr: 'اربط كل تبادل برابط وسم مصدر مستقل لتقييم الاحتفاظ لـ 7 أيام.',
    riskLevel: 'low',
    supportsChannelsOver200: true,
  },
  {
    id: 'forced_sub_gate',
    titleAr: 'بوابة الاشتراك الإجباري قبل المحتوى',
    consentLevel: 'consent_first',
    documentedCapAr: 'فحص العضوية عبر البوت قبل إتاحة الخدمة',
    communityTipAr: 'فعّلها باعتدال حتى لا يرتفع معدل الإبلاغ أو المغادرة الفورية.',
    riskLevel: 'medium',
    supportsChannelsOver200: true,
  },
  {
    id: 'direct_contact_add',
    titleAr: 'إضافة جهة اتصال مباشرة (محفوظة)',
    consentLevel: 'semi_direct',
    documentedCapAr: 'أعلى موثوقية من الإضافة الباردة (لا رقم رسمي منشور)',
    communityTipAr: 'يعطي نتائج أفضل مع الحسابات المتبادلة وجهات الاتصال القديمة.',
    riskLevel: 'medium',
    supportsChannelsOver200: false,
  },
  {
    id: 'admin_helper_invite',
    titleAr: 'الدعوة بصلاحيات مشرف (حسابات مساعدة)',
    consentLevel: 'semi_direct',
    documentedCapAr: 'صلاحية «إضافة أعضاء» فقط لكل حساب مساعد',
    communityTipAr: 'تقلل خطر التقييد على الحساب المالك الأساسي وتحافظ على القناة.',
    riskLevel: 'medium',
    supportsChannelsOver200: false,
  },
  {
    id: 'username_add',
    titleAr: 'الإضافة بالاسم المستعار',
    consentLevel: 'direct',
    documentedCapAr: 'المجموعة العادية 200، القناة أول 200 عضو فقط',
    communityTipAr: 'السقف العملي المتداول 25–35 إضافة يومياً لكل حساب دافئ (لا رقم رسمي).',
    riskLevel: 'high',
    supportsChannelsOver200: false,
  },
  {
    id: 'phone_contact_add',
    titleAr: 'الإضافة برقم الهاتف بعد حفظه كجهة اتصال',
    consentLevel: 'direct',
    documentedCapAr: 'معدل تحويل الهاتف: طلب واحد كل 3 ثوانٍ',
    communityTipAr: 'احفظ الرقم أولاً عبر ImportContacts ثم أضف فقط الأرقام المسجلة.',
    riskLevel: 'high',
    supportsChannelsOver200: false,
  },
];

export const DEFAULT_ERROR_POLICIES: Record<GrowthErrorCode, GrowthErrorAction> = {
  FloodWaitError: 'pause_account',
  PeerFloodError: 'quarantine',
  UserPrivacyRestrictedError: 'dm_fallback',
  UserNotMutualContactError: 'skip',
  UserChannelsTooMuchError: 'skip',
  UserBannedInChannelError: 'skip',
  UsersTooMuchError: 'stop_task',
  ChatAdminRequiredError: 'stop_task',
  PhoneNotOccupiedError: 'skip',
  UserAlreadyParticipantError: 'skip',
  SoftFailError: 'retry',
  GhostAddDetected: 'pause_account',
  MinorGuardBlocked: 'skip',
  SuppressedDoNotAdd: 'skip',
  InvalidTargetError: 'skip',
  UnknownError: 'retry',
};

export interface GrowthPacingConfig {
  preset: GrowthPacingPreset;
  batchSize: number; // 1..5
  pauseBetweenBatchesMinSec: number; // 60..120 normal, 300..900 warmup
  pauseBetweenBatchesMaxSec: number;
  dailyCapRampSchedule: number[]; // e.g., [5, 5, 10, 15, 25, 35]
  dailyCapHardMax: number; // practical max 35
  attemptsCapPerAccount: number; // 70..200 (failed attempts consume quota)
  dailyDestinationCap: number; // max adds/day per destination
  floodWaitPauseThresholdSec: number; // e.g. 500
  quarantineAfterRestrictions: number; // e.g. 3
  peerFloodCooldownHours: number; // 24..72+
  consecutiveErrorsStopLimit: number; // auto-stop task rule
  waveModeEnabled: boolean;
  waveSize: number;
  waveRestMinutes: number;
  phoneResolveMinIntervalSec: number; // 3 sec per spec
  scaleQuotaByHealth: boolean;
  riskProfile: 'conservative' | 'balanced' | 'aggressive';
}

export const PACING_PRESETS: Record<Exclude<GrowthPacingPreset, 'manual'>, Partial<GrowthPacingConfig>> = {
  quiet: {
    batchSize: 2,
    pauseBetweenBatchesMinSec: 300,
    pauseBetweenBatchesMaxSec: 900,
    dailyCapHardMax: 15,
    attemptsCapPerAccount: 70,
    dailyDestinationCap: 60,
    waveModeEnabled: true,
    waveSize: 10,
    waveRestMinutes: 45,
    riskProfile: 'conservative',
  },
  normal: {
    batchSize: 3,
    pauseBetweenBatchesMinSec: 60,
    pauseBetweenBatchesMaxSec: 120,
    dailyCapHardMax: 25,
    attemptsCapPerAccount: 120,
    dailyDestinationCap: 150,
    waveModeEnabled: true,
    waveSize: 20,
    waveRestMinutes: 25,
    riskProfile: 'balanced',
  },
  fast: {
    batchSize: 5,
    pauseBetweenBatchesMinSec: 45,
    pauseBetweenBatchesMaxSec: 90,
    dailyCapHardMax: 35,
    attemptsCapPerAccount: 200,
    dailyDestinationCap: 300,
    waveModeEnabled: false,
    waveSize: 35,
    waveRestMinutes: 15,
    riskProfile: 'aggressive',
  },
};

export interface GrowthOnboardingConfig {
  welcomeEnabled: boolean;
  welcomeChannel: 'private_dm' | 'group' | 'both';
  welcomeMessage: string;
  pinRulesEnabled: boolean;
  rulesText: string;
  requireRulesAck: boolean;
  captchaEnabled: boolean;
  captchaType: 'button' | 'math' | 'emoji';
  captchaTimeoutSec: number;
  antiSpamGateEnabled: boolean;
  autoModStripLinks: boolean;
  autoModMuteNewMembersSec: number;
  tagBySourceLink: boolean;
}

export interface GrowthSettings {
  pacing: GrowthPacingConfig;
  errorPolicies: Record<GrowthErrorCode, GrowthErrorAction>;
  defaultFilters: {
    excludeBots: boolean;
    excludeDeleted: boolean;
    excludeBanned: boolean;
    excludeScam: boolean;
    requireUsername: boolean;
    requireAvatar: boolean;
    skipAlreadyJoined: boolean;
    skipPreviouslyFailed: boolean;
    excludeMinorKeywords: boolean;
  };
  linkDefaults: {
    expiresDays: number;
    memberLimit: number;
    requiresApproval: boolean;
  };
  autoRetireAfterRestrictions: number;
  minAccountAgeDays: number;
  minHealthScore: number;
  notificationChannels: {
    onPeerFlood: boolean;
    onFloodWait: boolean;
    onDestinationFull: boolean;
    onGhostAdd: boolean;
    onJoinRequestBurst: boolean;
  };
  consentFirstPriority: boolean;
  termsNoticePerTarget: boolean;
  minorKeywords: string[];
  onboarding: GrowthOnboardingConfig;
  retentionDays: number;
}

export const DEFAULT_GROWTH_SETTINGS: GrowthSettings = {
  pacing: {
    preset: 'normal',
    batchSize: 3,
    pauseBetweenBatchesMinSec: 60,
    pauseBetweenBatchesMaxSec: 120,
    dailyCapRampSchedule: [5, 5, 10, 15, 25, 35],
    dailyCapHardMax: 35,
    attemptsCapPerAccount: 120,
    dailyDestinationCap: 150,
    floodWaitPauseThresholdSec: 500,
    quarantineAfterRestrictions: 3,
    peerFloodCooldownHours: 48,
    consecutiveErrorsStopLimit: 5,
    waveModeEnabled: true,
    waveSize: 20,
    waveRestMinutes: 25,
    phoneResolveMinIntervalSec: 3,
    scaleQuotaByHealth: true,
    riskProfile: 'balanced',
  },
  errorPolicies: { ...DEFAULT_ERROR_POLICIES },
  defaultFilters: {
    excludeBots: true,
    excludeDeleted: true,
    excludeBanned: true,
    excludeScam: true,
    requireUsername: true,
    requireAvatar: false,
    skipAlreadyJoined: true,
    skipPreviouslyFailed: true,
    excludeMinorKeywords: true,
  },
  linkDefaults: {
    expiresDays: 30,
    memberLimit: 500,
    requiresApproval: true,
  },
  autoRetireAfterRestrictions: 5,
  minAccountAgeDays: 7,
  minHealthScore: 65,
  notificationChannels: {
    onPeerFlood: true,
    onFloodWait: true,
    onDestinationFull: true,
    onGhostAdd: true,
    onJoinRequestBurst: true,
  },
  consentFirstPriority: true,
  termsNoticePerTarget: true,
  minorKeywords: ['قاصر', 'طفل', 'مدرسة ابتدائي', 'صف سادس', 'توجيهي 15', 'minor', 'underage', 'kid', 'schoolgirl', 'teen14'],
  onboarding: {
    welcomeEnabled: true,
    welcomeChannel: 'private_dm',
    welcomeMessage: 'أهلاً بك {الاسم} في {الوجهة}! يسعدنا انضمامك، يُرجى الاطلاع على القواعد المثبتة.',
    pinRulesEnabled: true,
    rulesText: '1. احترام جميع الأعضاء.\n2. يُمنع السبام أو الروابط الإعلانية دون إذن.\n3. الالتزام بموضوع المجموعة.',
    requireRulesAck: true,
    captchaEnabled: true,
    captchaType: 'button',
    captchaTimeoutSec: 120,
    antiSpamGateEnabled: true,
    autoModStripLinks: true,
    autoModMuteNewMembersSec: 60,
    tagBySourceLink: true,
  },
  retentionDays: 90,
};

export function computeRampUpDailyCap(params: {
  dayIndex: number; // 1-based day since account started inviting
  schedule?: number[];
  hardMax?: number;
  healthScore?: number;
  scaleByHealth?: boolean;
  isPremium?: boolean;
}): number {
  const sched = params.schedule && params.schedule.length > 0 ? params.schedule : [5, 5, 10, 15, 25, 35];
  const day = Math.max(1, Math.floor(params.dayIndex || 1));
  const rawBase = sched[Math.min(day - 1, sched.length - 1)] ?? 5;
  const hardMax = Math.max(1, Math.floor(params.hardMax ?? 35));
  let cap = Math.min(rawBase, hardMax);

  if (params.isPremium) {
    // Premium accounts ramp slightly faster inside the safe hard cap, never exceeding hardMax
    cap = Math.min(Math.round(cap * 1.25), hardMax);
  }

  if (params.scaleByHealth && typeof params.healthScore === 'number') {
    const score = Math.max(0, Math.min(100, params.healthScore));
    if (score < 40) cap = Math.max(0, Math.floor(cap * 0.25));
    else if (score < 60) cap = Math.max(1, Math.floor(cap * 0.5));
    else if (score < 80) cap = Math.max(1, Math.floor(cap * 0.75));
  }

  return Math.max(0, cap);
}

export type GoverningCapReason = 'age_tier' | 'ramp_up' | 'manual_cap';

export interface AgeTierCapInfo {
  tier: 'new' | 'growing' | 'mature';
  labelAr: string;
  cap: number;
}

/**
 * Pure Age Tier Daily Cap (Feature 3.3):
 * < 30 days → 10 | 30–180 days (1–6 months) → 20 | > 180 days (>6 months) → 35
 */
export function computeAgeTierCap(ageDays: number): AgeTierCapInfo {
  const days = Math.max(0, Math.floor(Number.isFinite(ageDays) ? ageDays : 0));
  if (days < 30) {
    return { tier: 'new', labelAr: 'جديد (< 30 يوماً)', cap: 10 };
  }
  if (days <= 180) {
    return { tier: 'growing', labelAr: 'نامٍ (1–6 أشهر)', cap: 20 };
  }
  return { tier: 'mature', labelAr: 'ناضج (> 6 أشهر)', cap: 35 };
}

export interface EffectiveDailyCapResult {
  manualCap: number;
  ageTierCap: number;
  ageTier: AgeTierCapInfo['tier'];
  ageTierLabelAr: string;
  rampUpCap: number;
  effectiveCap: number;
  governingReason: GoverningCapReason;
  governingReasonAr: string;
}

/**
 * Unified Daily Cap (Decision #5): Math.min(manualCap, ageTierCap, rampUpCap)
 * Used identically by campaign execution and dry-run previews.
 */
export function computeEffectiveDailyCap(params: {
  manualCap: number;
  ageDays: number;
  dayIndex: number;
  schedule?: number[];
  hardMax?: number;
  healthScore?: number;
  scaleByHealth?: boolean;
  isPremium?: boolean;
}): EffectiveDailyCapResult {
  const manualCap = Math.max(0, Math.floor(Number.isFinite(params.manualCap) ? params.manualCap : 0));
  const ageInfo = computeAgeTierCap(params.ageDays);
  const rampUpCap = computeRampUpDailyCap({
    dayIndex: params.dayIndex,
    schedule: params.schedule,
    hardMax: params.hardMax,
    healthScore: params.healthScore,
    scaleByHealth: params.scaleByHealth,
    isPremium: params.isPremium,
  });

  const effectiveCap = Math.min(manualCap, ageInfo.cap, rampUpCap);
  let governingReason: GoverningCapReason = 'manual_cap';
  let governingReasonAr = `الحد اليدوي (${manualCap})`;

  if (effectiveCap === ageInfo.cap && ageInfo.cap <= rampUpCap && ageInfo.cap <= manualCap) {
    governingReason = 'age_tier';
    governingReasonAr = `شريحة العمر — ${ageInfo.labelAr} (${ageInfo.cap})`;
  } else if (effectiveCap === rampUpCap && rampUpCap <= manualCap) {
    governingReason = 'ramp_up';
    governingReasonAr = `التدرّج اليومي Ramp-Up (${rampUpCap})`;
  }

  return {
    manualCap,
    ageTierCap: ageInfo.cap,
    ageTier: ageInfo.tier,
    ageTierLabelAr: ageInfo.labelAr,
    rampUpCap,
    effectiveCap,
    governingReason,
    governingReasonAr,
  };
}

export interface ParsedTelegramInviteError {
  code: GrowthErrorCode;
  waitSeconds: number;
  messageAr: string;
  permanentSkip: boolean;
  accountRestriction: boolean;
}

export function parseTelegramInviteError(rawErr: unknown): ParsedTelegramInviteError {
  const errObj = rawErr as { errorMessage?: string; message?: string; seconds?: number } | null;
  const raw = `${errObj?.errorMessage ?? ''} ${errObj?.message ?? String(rawErr ?? '')}`.trim();
  const upper = raw.toUpperCase();

  // Exact FloodWait parsing (GramJS uses FLOOD_WAIT_N or .seconds)
  if (upper.includes('FLOOD_WAIT') || upper.includes('FLOODWAIT')) {
    const m = upper.match(/FLOOD_WAIT[_:\s]*(\d+)/);
    const parsedSec = m ? Number(m[1]) : Number(errObj?.seconds ?? 0);
    const waitSeconds = Math.max(5, Math.min(86400, Number.isFinite(parsedSec) && parsedSec > 0 ? parsedSec : 60));
    return {
      code: 'FloodWaitError',
      waitSeconds,
      messageAr: `تقييد FloodWait مؤقت — يجب الانتظار ${waitSeconds} ثانية بالضبط ثم الاستئناف.`,
      permanentSkip: false,
      accountRestriction: true,
    };
  }

  if (upper.includes('PEER_FLOOD') || upper.includes('PEERFLOOD')) {
    return {
      code: 'PeerFloodError',
      waitSeconds: 48 * 3600,
      messageAr: 'تقييد إرسال مفرط (PeerFlood) — يُوقَف الحساب فوراً لمدة 24–72 ساعة.',
      permanentSkip: false,
      accountRestriction: true,
    };
  }

  if (upper.includes('USER_PRIVACY_RESTRICTED')) {
    return {
      code: 'UserPrivacyRestrictedError',
      waitSeconds: 0,
      messageAr: 'خصوصية المستخدم تمنع الإضافة — تخطٍ واقتراح رابط الدعوة (DM Fallback).',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('USER_NOT_MUTUAL_CONTACT')) {
    return {
      code: 'UserNotMutualContactError',
      waitSeconds: 0,
      messageAr: 'ليس جهة اتصال متبادلة — تخطٍ بلا إعادة مع وسم احتمال تقييد الحساب.',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('USER_CHANNELS_TOO_MUCH')) {
    return {
      code: 'UserChannelsTooMuchError',
      waitSeconds: 0,
      messageAr: 'تجاوز المستخدم حد القنوات (500 عادي / 1000 مميز) — تخطٍ.',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('USER_BANNED_IN_CHANNEL') || upper.includes('USER_KICKED')) {
    return {
      code: 'UserBannedInChannelError',
      waitSeconds: 0,
      messageAr: 'المستخدم مطرود أو محظور في القناة/المجموعة — تخطٍ دائم.',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('USERS_TOO_MUCH') || upper.includes('USER_TOO_MUCH')) {
    return {
      code: 'UsersTooMuchError',
      waitSeconds: 0,
      messageAr: 'عدد المستخدمين كبير جداً (UsersTooMuch) — الدردشة ممتلئة أو تجاوزت حد الإضافة المباشرة.',
      permanentSkip: false,
      accountRestriction: false,
    };
  }

  if (upper.includes('CHAT_ADMIN_REQUIRED') || upper.includes('CHAT_WRITE_FORBIDDEN')) {
    return {
      code: 'ChatAdminRequiredError',
      waitSeconds: 0,
      messageAr: 'مطلوب صلاحية مشرف لإضافة الأعضاء (ChatAdminRequired).',
      permanentSkip: false,
      accountRestriction: false,
    };
  }

  if (upper.includes('PHONE_NOT_OCCUPIED')) {
    return {
      code: 'PhoneNotOccupiedError',
      waitSeconds: 0,
      messageAr: 'رقم الهاتف غير مسجل على تيليغرام (PhoneNotOccupied).',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('USER_ALREADY_PARTICIPANT')) {
    return {
      code: 'UserAlreadyParticipantError',
      waitSeconds: 0,
      messageAr: 'العضو منضم مسبقاً إلى الوجهة — تم التخطي.',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (
    upper.includes('USERNAME_INVALID') ||
    upper.includes('USER_ID_INVALID') ||
    upper.includes('PEER_ID_INVALID') ||
    upper.includes('USER_NOT_PARTICIPANT') ||
    upper.includes('لا يمتلك معرف')
  ) {
    return {
      code: 'InvalidTargetError',
      waitSeconds: 0,
      messageAr: 'معرّف الهدف غير صالح أو الحساب محذوف.',
      permanentSkip: true,
      accountRestriction: false,
    };
  }

  if (upper.includes('SOFT_FAIL') || upper.includes('MISSING_INVITEE')) {
    return {
      code: 'SoftFailError',
      waitSeconds: 0,
      messageAr: 'فشل ناعم: قُبل الطلب لكن لم يُضَف العضو — يُعاد في الدورة التالية.',
      permanentSkip: false,
      accountRestriction: false,
    };
  }

  return {
    code: 'UnknownError',
    waitSeconds: 0,
    messageAr: raw ? raw.slice(0, 140) : 'خطأ غير معروف أثناء الإضافة.',
    permanentSkip: false,
    accountRestriction: false,
  };
}

export function detectSilentGhostAdd(params: {
  reportedAddedCount: number;
  memberCountBefore: number;
  memberCountAfter: number;
  minSampleSize?: number;
}): { isGhostSuspected: boolean; expectedDelta: number; actualDelta: number; lossRatioPct: number } {
  const expectedDelta = Math.max(0, Math.round(params.reportedAddedCount));
  const actualDelta = Math.max(0, Math.round(params.memberCountAfter - params.memberCountBefore));
  const minSample = Math.max(3, Math.round(params.minSampleSize ?? 5));
  if (expectedDelta < minSample) {
    return { isGhostSuspected: false, expectedDelta, actualDelta, lossRatioPct: 0 };
  }
  const missing = Math.max(0, expectedDelta - actualDelta);
  const lossRatioPct = Math.round((missing / expectedDelta) * 100);
  return {
    isGhostSuspected: lossRatioPct >= 40,
    expectedDelta,
    actualDelta,
    lossRatioPct,
  };
}

export interface JoinRequestFilterInput {
  applicantName: string;
  applicantUsername?: string | null;
  applicantBio?: string | null;
  hasAvatar: boolean;
  isSubscribed?: boolean;
}

export interface JoinRequestFilterRules {
  mode: 'manual' | 'approve_all' | 'rules';
  requireAvatar: boolean;
  requireUsername: boolean;
  requireSubscription: boolean;
  blockObviousBots: boolean;
  blockScamNames: boolean;
  blockedWords: string[];
  allowedScripts: Array<'arabic' | 'latin' | 'cyrillic' | 'cjk' | 'any'>;
  humanDelayMinSec?: number;
  humanDelayMaxSec?: number;
}

const SCAM_NAME_PATTERNS = [
  /airdrop/i,
  /free\s*crypto/i,
  /support\s*team/i,
  /official\s*admin/i,
  /bonus\s*100/i,
  /ربح\s*مضمون/i,
  /دعم\s*رسمي/i,
  /استثمار\s*فوري/i,
  /هدية\s*مجانية/i,
];

function detectScripts(text: string): Set<'arabic' | 'latin' | 'cyrillic' | 'cjk'> {
  const found = new Set<'arabic' | 'latin' | 'cyrillic' | 'cjk'>();
  if (/[\u0600-\u06FF]/.test(text)) found.add('arabic');
  if (/[A-Za-z]/.test(text)) found.add('latin');
  if (/[\u0400-\u04FF]/.test(text)) found.add('cyrillic');
  if (/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(text)) found.add('cjk');
  return found;
}

export function evaluateJoinRequestFilters(
  input: JoinRequestFilterInput,
  rules: JoinRequestFilterRules
): { decision: 'approve' | 'reject' | 'review'; reason: string; suggestedDelaySec: number } {
  const minD = Math.max(0, Math.round(rules.humanDelayMinSec ?? 0));
  const maxD = Math.max(minD, Math.round(rules.humanDelayMaxSec ?? minD));
  const suggestedDelaySec = maxD > minD ? minD + Math.floor(Math.random() * (maxD - minD + 1)) : minD;

  if (rules.mode === 'manual') {
    return { decision: 'review', reason: 'وضع المراجعة اليدوية مفعّل لهذه الوجهة.', suggestedDelaySec: 0 };
  }
  if (rules.mode === 'approve_all') {
    return { decision: 'approve', reason: 'قاعدة الموافقة التلقائية على الكل.', suggestedDelaySec };
  }

  const name = (input.applicantName ?? '').trim();
  const username = (input.applicantUsername ?? '').trim();
  const lower = `${name} ${username} ${input.applicantBio ?? ''}`.toLowerCase();

  if (rules.blockObviousBots && /(^|[^a-z])bot$/i.test(username.replace(/^@+/, ''))) {
    return { decision: 'reject', reason: 'رُفض تلقائياً: يبدو كحساب آلي (Bot).', suggestedDelaySec: 0 };
  }

  if (rules.blockScamNames && SCAM_NAME_PATTERNS.some((re) => re.test(`${name} ${input.applicantBio ?? ''}`))) {
    return { decision: 'reject', reason: 'رُفض تلقائياً: نمط اسم احتيالي أو سبام.', suggestedDelaySec: 0 };
  }

  const blockedHit = rules.blockedWords.find((w) => w.trim() && lower.includes(w.trim().toLowerCase()));
  if (blockedHit) {
    return { decision: 'reject', reason: `رُفض تلقائياً: يحتوي على كلمة محظورة (${blockedHit}).`, suggestedDelaySec: 0 };
  }

  if (rules.allowedScripts.length > 0 && !rules.allowedScripts.includes('any')) {
    const scripts = detectScripts(name);
    const hasDisallowed = Array.from(scripts).some((s) => !rules.allowedScripts.includes(s));
    if (scripts.size > 0 && hasDisallowed) {
      return { decision: 'reject', reason: 'رُفض تلقائياً: أبجدية الاسم غير مسموح بها.', suggestedDelaySec: 0 };
    }
  }

  if (rules.requireSubscription && input.isSubscribed === false) {
    return { decision: 'reject', reason: 'رُفض تلقائياً: غير مشترك في القناة الإجبارية.', suggestedDelaySec: 0 };
  }

  if (rules.requireAvatar && !input.hasAvatar) {
    return { decision: 'reject', reason: 'رُفض تلقائياً: لا توجد صورة شخصية.', suggestedDelaySec: 0 };
  }

  if (rules.requireUsername && !username) {
    return { decision: 'reject', reason: 'رُفض تلقائياً: لا يوجد اسم مستخدم.', suggestedDelaySec: 0 };
  }

  return { decision: 'approve', reason: 'اجتاز قواعد الفرز والموافقة التلقائية.', suggestedDelaySec };
}

export function evaluateMinorGuardAndConsent(params: {
  displayName?: string;
  bio?: string;
  username?: string;
  userId?: string;
  minorKeywords: string[];
  suppressedValues: string[];
  excludeMinorKeywords: boolean;
}): { allowed: boolean; reasonCode?: GrowthErrorCode; reasonAr?: string } {
  const candidates = [params.username, params.userId]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase().replace(/^@+/, ''));

  const suppressedSet = new Set(
    params.suppressedValues.map((v) => String(v).trim().toLowerCase().replace(/^@+/, '')).filter(Boolean)
  );
  if (candidates.some((c) => suppressedSet.has(c))) {
    return {
      allowed: false,
      reasonCode: 'SuppressedDoNotAdd',
      reasonAr: 'موجود في قائمة عدم الإضافة (Do-Not-Add / Suppression).',
    };
  }

  if (params.excludeMinorKeywords && params.minorKeywords.length > 0) {
    const haystack = `${params.displayName ?? ''} ${params.bio ?? ''}`.toLowerCase();
    const hit = params.minorKeywords.find((kw) => kw.trim() && haystack.includes(kw.trim().toLowerCase()));
    if (hit) {
      return {
        allowed: false,
        reasonCode: 'MinorGuardBlocked',
        reasonAr: `حارس القاصرين: تم رصد الكلمة المفتاحية (${hit}).`,
      };
    }
  }

  return { allowed: true };
}

export interface CampaignEtaInput {
  targetCount: number;
  eligibleAccountCount: number;
  sequentialPerTick?: boolean;
  pacing: Pick<
    GrowthPacingConfig,
    'batchSize' | 'pauseBetweenBatchesMinSec' | 'pauseBetweenBatchesMaxSec' | 'waveModeEnabled' | 'waveSize' | 'waveRestMinutes'
  >;
}

export function estimateInviteCampaignEta(input: CampaignEtaInput): {
  totalBatches: number;
  wavesCount: number;
  estimatedMinutesMin: number;
  estimatedMinutesMax: number;
  estimatedHoursTextAr: string;
} {
  const targets = Math.max(0, Math.round(input.targetCount));
  const workers = Math.max(1, Math.round(input.eligibleAccountCount));
  const batchSize = Math.max(1, Math.min(5, Math.round(input.pacing.batchSize || 1)));
  if (targets === 0) {
    return {
      totalBatches: 0,
      wavesCount: 0,
      estimatedMinutesMin: 0,
      estimatedMinutesMax: 0,
      estimatedHoursTextAr: '0 دقيقة',
    };
  }

  const totalBatches = Math.ceil(targets / batchSize);
  const parallelCycles = input.sequentialPerTick ? targets : Math.ceil(totalBatches / workers);
  const minPause = Math.max(5, input.pacing.pauseBetweenBatchesMinSec || 60);
  const maxPause = Math.max(minPause, input.pacing.pauseBetweenBatchesMaxSec || minPause);

  const wavesCount =
    input.pacing.waveModeEnabled && input.pacing.waveSize > 0
      ? Math.ceil(targets / input.pacing.waveSize)
      : 1;
  const waveRestSec = wavesCount > 1 ? (wavesCount - 1) * Math.max(0, input.pacing.waveRestMinutes) * 60 : 0;

  const minSec = Math.max(0, parallelCycles - 1) * minPause + targets * 4 + waveRestSec;
  const maxSec = Math.max(0, parallelCycles - 1) * maxPause + targets * 7 + waveRestSec;

  const estimatedMinutesMin = Math.max(1, Math.ceil(minSec / 60));
  const estimatedMinutesMax = Math.max(estimatedMinutesMin, Math.ceil(maxSec / 60));

  const fmt = (m: number) => (m < 60 ? `${m} دقيقة` : `${(m / 60).toFixed(1)} ساعة`);
  return {
    totalBatches,
    wavesCount,
    estimatedMinutesMin,
    estimatedMinutesMax,
    estimatedHoursTextAr: estimatedMinutesMin === estimatedMinutesMax ? fmt(estimatedMinutesMin) : `${fmt(estimatedMinutesMin)} – ${fmt(estimatedMinutesMax)}`,
  };
}

export interface EligibleAccountInput {
  id: string;
  state: string;
  hasConnectedSession: boolean;
  proxyId?: string | null;
  healthScore: number;
  dailyAddsUsed: number;
  dailyAddsLimit: number;
  ageDays?: number;
  regionCode?: string | null;
  role?: GrowthAccountRole;
  isRetired?: boolean;
  mutualContactsOnlyFlag?: boolean;
  lockedDestinationId?: string | null;
  attemptsUsedToday?: number;
}

export function evaluateAccountEligibilityForInvite(
  account: EligibleAccountInput,
  criteria: {
    minHealthScore: number;
    minAgeDays: number;
    targetRegionCode?: string;
    allowedRoles?: GrowthAccountRole[];
    destinationId?: string;
    attemptsCapPerAccount: number;
    requireProxy?: boolean;
  }
): { eligible: boolean; reasonsAr: string[] } {
  const reasonsAr: string[] = [];
  if (!account.hasConnectedSession) reasonsAr.push('غير متصل بجلسة نشطة');
  if (account.isRetired) reasonsAr.push('محال للتقاعد تلقائياً');
  if (account.state !== 'Active' && account.state !== 'Warming') reasonsAr.push(`حالة غير مؤهلة (${account.state})`);
  if (account.healthScore < criteria.minHealthScore) reasonsAr.push(`الصحة أقل من العتبة (${account.healthScore}/${criteria.minHealthScore})`);
  if (criteria.requireProxy !== false && !account.proxyId) reasonsAr.push('لا يوجد بروكسي مربوط');
  if (typeof account.ageDays === 'number' && account.ageDays < criteria.minAgeDays) {
    reasonsAr.push(`عمر الحساب أقل من البوابة (${account.ageDays}/${criteria.minAgeDays} يوم)`);
  }
  if (criteria.targetRegionCode && account.regionCode && account.regionCode !== criteria.targetRegionCode) {
    reasonsAr.push(`عدم تطابق المنطقة (${account.regionCode} ≠ ${criteria.targetRegionCode})`);
  }
  if (criteria.allowedRoles && criteria.allowedRoles.length > 0 && account.role && !criteria.allowedRoles.includes(account.role)) {
    reasonsAr.push(`دور الحساب غير ضمن النطاق (${account.role})`);
  }
  if (account.mutualContactsOnlyFlag) reasonsAr.push('مقيد بجهات الاتصال المتبادلة فقط');
  if (account.lockedDestinationId && criteria.destinationId && account.lockedDestinationId !== criteria.destinationId) {
    reasonsAr.push('مربوط بوجهة أخرى حالياً');
  }
  if (account.dailyAddsUsed >= account.dailyAddsLimit) reasonsAr.push('استنفد السقف اليومي للإضافات');
  if ((account.attemptsUsedToday ?? 0) >= criteria.attemptsCapPerAccount) {
    reasonsAr.push('استنفد سقف المحاولات اليومي');
  }

  return { eligible: reasonsAr.length === 0, reasonsAr };
}

export interface TargetOutcomeRow {
  sourceList: string;
  status: GrowthTargetOutcomeStatus;
  createdAtIso: string;
  leftAtIso?: string | null;
  retainedDay1?: boolean | null;
  retainedDay7?: boolean | null;
}

export interface SourceRetentionSummary {
  sourceList: string;
  total: number;
  added: number;
  churned: number;
  verifiedD1: number;
  verifiedD7: number;
  pendingD1: number;
  pendingD7: number;
  retentionD1Pct: number | null;
  retentionD7Pct: number | null;
  churnRatePct: number;
  qualityScore: number;
  shouldPauseSource: boolean;
}

function getHourInTimezone(dt: Date, timezone = 'UTC'): number {
  if (!timezone || timezone === 'UTC') return dt.getUTCHours();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '0';
    return hh === '24' ? 0 : Number(hh) || 0;
  } catch {
    return dt.getUTCHours();
  }
}

export function computeRetentionMetrics(
  rows: TargetOutcomeRow[],
  options?: { timezone?: string }
): {
  sources: SourceRetentionSummary[];
  overallD1Pct: number | null;
  overallD7Pct: number | null;
  overallPendingD1: number;
  overallPendingD7: number;
  overallChurnPct: number;
  bestHours: Array<{ hour: number; added: number }>;
} {
  const bySource = new Map<string, TargetOutcomeRow[]>();
  const hourBuckets = new Map<number, number>();
  const tz = options?.timezone || 'UTC';

  for (const r of rows) {
    const key = r.sourceList?.trim() || 'غير مصنّف';
    const list = bySource.get(key) ?? [];
    list.push(r);
    bySource.set(key, list);

    if ((r.status === 'added' || r.status === 'invited') && !r.leftAtIso && r.retainedDay7 !== false) {
      const dt = new Date(r.createdAtIso);
      if (!Number.isNaN(dt.getTime())) {
        const h = getHourInTimezone(dt, tz);
        hourBuckets.set(h, (hourBuckets.get(h) ?? 0) + 1);
      }
    }
  }

  const sources: SourceRetentionSummary[] = [];
  let totalAdded = 0;
  let totalVerifiedD1 = 0;
  let totalVerifiedD7 = 0;
  let totalPendingD1 = 0;
  let totalPendingD7 = 0;
  let totalD1 = 0;
  let totalD7 = 0;
  let totalChurned = 0;

  for (const [sourceList, list] of bySource.entries()) {
    const addedRows = list.filter((x) => x.status === 'added');
    const added = addedRows.length;
    const churned = addedRows.filter((x) => Boolean(x.leftAtIso) || x.retainedDay7 === false).length;

    const d1Known = addedRows.filter((x) => typeof x.retainedDay1 === 'boolean' || Boolean(x.leftAtIso));
    const d7Known = addedRows.filter((x) => typeof x.retainedDay7 === 'boolean' || Boolean(x.leftAtIso));
    const d1Count = d1Known.filter((x) => x.retainedDay1 === true && !x.leftAtIso).length;
    const d7Count = d7Known.filter((x) => x.retainedDay7 === true && !x.leftAtIso).length;
    const pendingD1 = Math.max(0, added - d1Known.length);
    const pendingD7 = Math.max(0, added - d7Known.length);

    const retentionD1Pct = d1Known.length > 0 ? Math.round((d1Count / d1Known.length) * 100) : null;
    const retentionD7Pct = d7Known.length > 0 ? Math.round((d7Count / d7Known.length) * 100) : null;
    const churnRatePct = added > 0 ? Math.round((churned / added) * 100) : 0;
    const effectiveRetForScore = retentionD7Pct ?? retentionD1Pct ?? (added > 0 ? 100 - churnRatePct : 0);
    const qualityScore = Math.max(0, Math.min(100, Math.round(effectiveRetForScore * 0.7 + (100 - churnRatePct) * 0.3)));

    sources.push({
      sourceList,
      total: list.length,
      added,
      churned,
      verifiedD1: d1Known.length,
      verifiedD7: d7Known.length,
      pendingD1,
      pendingD7,
      retentionD1Pct,
      retentionD7Pct,
      churnRatePct,
      qualityScore,
      shouldPauseSource: added >= 5 && churnRatePct >= 50,
    });

    totalAdded += added;
    totalVerifiedD1 += d1Known.length;
    totalVerifiedD7 += d7Known.length;
    totalPendingD1 += pendingD1;
    totalPendingD7 += pendingD7;
    totalD1 += d1Count;
    totalD7 += d7Count;
    totalChurned += churned;
  }

  sources.sort((a, b) => b.qualityScore - a.qualityScore);
  const bestHours = Array.from(hourBuckets.entries())
    .map(([hour, added]) => ({ hour, added }))
    .sort((a, b) => b.added - a.added)
    .slice(0, 6);

  return {
    sources,
    overallD1Pct: totalVerifiedD1 > 0 ? Math.round((totalD1 / totalVerifiedD1) * 100) : null,
    overallD7Pct: totalVerifiedD7 > 0 ? Math.round((totalD7 / totalVerifiedD7) * 100) : null,
    overallPendingD1: totalPendingD1,
    overallPendingD7: totalPendingD7,
    overallChurnPct: totalAdded > 0 ? Math.round((totalChurned / totalAdded) * 100) : 0,
    bestHours,
  };
}

export interface GrowthAlertItem {
  id: string;
  severity: 'warning' | 'danger' | 'info';
  code: 'peer_flood' | 'flood_wait' | 'destination_full' | 'ghost_add' | 'high_churn' | 'link_expired';
  titleAr: string;
  detailAr: string;
}

export function buildGrowthAlerts(ctx: {
  peerFloodAccounts: number;
  floodWaitAccounts: number;
  fullDestinations: string[];
  ghostAddSuspectedCount: number;
  highChurnSources: string[];
  expiredOrFullLinks: number;
}): GrowthAlertItem[] {
  const alerts: GrowthAlertItem[] = [];
  if (ctx.peerFloodAccounts > 0) {
    alerts.push({
      id: 'alert-peerflood',
      severity: 'danger',
      code: 'peer_flood',
      titleAr: `تقييد إرسال مفرط (PeerFlood) على ${ctx.peerFloodAccounts} حساب`,
      detailAr: 'تم إدخال الحسابات المتأثرة في فترة تهدئة تلقائية لمدة 24–72 ساعة.',
    });
  }
  if (ctx.floodWaitAccounts > 0) {
    alerts.push({
      id: 'alert-floodwait',
      severity: 'warning',
      code: 'flood_wait',
      titleAr: `${ctx.floodWaitAccounts} حساب في انتظار FloodWait`,
      detailAr: 'سيتم الاستئناف تلقائياً بعد انتهاء المهلة بالثانية الدقيقة.',
    });
  }
  if (ctx.fullDestinations.length > 0) {
    alerts.push({
      id: 'alert-dest-full',
      severity: 'warning',
      code: 'destination_full',
      titleAr: `وجهة ممتلئة أو بلغت عتبة التدوير (${ctx.fullDestinations.length})`,
      detailAr: ctx.fullDestinations.slice(0, 3).join('، '),
    });
  }
  if (ctx.ghostAddSuspectedCount > 0) {
    alerts.push({
      id: 'alert-ghost',
      severity: 'danger',
      code: 'ghost_add',
      titleAr: `تحذير إضافة وهمية / خفية (${ctx.ghostAddSuspectedCount} حالة)`,
      detailAr: 'عدد الأعضاء الفعلي لم يرتفع بما يطابق الإضافات المبلغ عنها — يُنصح بإيقاف الحساب مؤقتاً.',
    });
  }
  if (ctx.highChurnSources.length > 0) {
    alerts.push({
      id: 'alert-churn',
      severity: 'warning',
      code: 'high_churn',
      titleAr: `مصادر ذات معدل انسحاب مرتفع (${ctx.highChurnSources.length})`,
      detailAr: `يُنصح بإيقاف: ${ctx.highChurnSources.slice(0, 3).join('، ')}`,
    });
  }
  if (ctx.expiredOrFullLinks > 0) {
    alerts.push({
      id: 'alert-links',
      severity: 'info',
      code: 'link_expired',
      titleAr: `${ctx.expiredOrFullLinks} رابط دعوة منتهٍ أو مكتمل`,
      detailAr: 'راجع مدير روابط الدعوة لتدوير الروابط أو تمديد الصلاحية.',
    });
  }
  return alerts;
}

// ============================================================================
// Section D — Adder Pure Logic Helpers (D3, D4, D5, D6, D8, D12)
// ============================================================================

export type InviteMethodMode = 'direct_add' | 'dm_with_link' | 'contact_import_add';

/** D3 (3.5): Forced account switch threshold check */
export function shouldForceAccountSwitch(params: {
  opsSinceLastSwitch: number;
  threshold?: number;
  eligibleAccountCount: number;
}): boolean {
  const threshold = Math.max(0, Math.floor(params.threshold ?? 0));
  if (threshold <= 0) return false;
  if (params.eligibleAccountCount < 2) return false;
  return params.opsSinceLastSwitch >= threshold;
}

export interface AdaptiveDelayState {
  multiplier: number;
  cleanOpsSinceFlood: number;
  changed: boolean;
  reasonAr: string;
}

/**
 * D4 (3.4): Adaptive delay multiplier.
 * - On FloodWait: +30% (x1.3), capped at 3.0x, resets clean ops counter.
 * - On clean op: increments counter; every 50 clean ops decays by /1.3 down to 1.0x.
 */
export function computeAdaptiveDelayState(params: {
  currentMultiplier: number;
  cleanOpsSinceFlood: number;
  event: 'flood' | 'clean';
  maxMultiplier?: number;
  decayEveryCleanOps?: number;
  stepMultiplierPct?: number;
}): AdaptiveDelayState {
  const maxMult = Math.max(1.0, params.maxMultiplier ?? 3.0);
  const decayEvery = Math.max(10, Math.floor(params.decayEveryCleanOps ?? 50));
  const stepPct = Math.max(5, Math.min(100, Math.round(params.stepMultiplierPct ?? 30)));
  const stepFactor = 1 + stepPct / 100;
  const cur = Number.isFinite(params.currentMultiplier) && params.currentMultiplier >= 1.0 ? params.currentMultiplier : 1.0;
  const clean = Math.max(0, Math.floor(params.cleanOpsSinceFlood || 0));

  if (params.event === 'flood') {
    const next = Math.min(maxMult, Math.round(cur * stepFactor * 100) / 100);
    return {
      multiplier: next,
      cleanOpsSinceFlood: 0,
      changed: next !== cur,
      reasonAr: next >= maxMult ? `وصل معامل التأخير للحد الأقصى (${maxMult.toFixed(2)}×)` : `تم رفع معامل التأخير +${stepPct}% إلى ${next.toFixed(2)}× بعد FloodWait`,
    };
  }

  const nextClean = clean + 1;
  if (nextClean >= decayEvery) {
    if (cur > 1.0) {
      const decayed = Math.max(1.0, Math.round((cur / stepFactor) * 100) / 100);
      return {
        multiplier: decayed,
        cleanOpsSinceFlood: 0,
        changed: decayed !== cur,
        reasonAr: `تراجع معامل التأخير تدريجياً إلى ${decayed.toFixed(2)}× بعد ${decayEvery} عملية نظيفة`,
      };
    }
    return {
      multiplier: 1.0,
      cleanOpsSinceFlood: 0,
      changed: false,
      reasonAr: 'المعامل عند الوضع الطبيعي (1.00×)',
    };
  }

  return {
    multiplier: cur,
    cleanOpsSinceFlood: nextClean,
    changed: false,
    reasonAr: `عملية نظيفة (${nextClean}/${decayEvery} نحو تخفيض التأخير)`,
  };
}

export interface ScoreWeightsConfig {
  health: number;
  quota: number;
  age: number;
  recency: number;
  membership: number;
  ageSaturationDays: number;
  recencySaturationHours: number;
}

export const DEFAULT_SCORE_WEIGHTS: ScoreWeightsConfig = {
  health: 30,
  quota: 25,
  age: 20,
  recency: 15,
  membership: 10,
  ageSaturationDays: 365,
  recencySaturationHours: 6,
};

export interface ScoreableInviteAccount {
  id: string;
  phone?: string;
  displayName?: string;
  healthScore: number; // 0..100
  dailyAddsUsed: number;
  effectiveDailyCap: number;
  ageDays: number;
  lastUsedAtMs?: number | null; // null/0 = rested longest
  isMemberOfTargetGroup?: boolean;
  eligible?: boolean;
}

export interface AccountScoreBreakdown {
  health: number; // 0..weight
  quota: number; // 0..weight
  age: number; // 0..weight
  recency: number; // 0..weight
  membership: number; // 0..weight
}

export interface ScoredInviteAccount<T extends ScoreableInviteAccount = ScoreableInviteAccount> {
  account: T;
  score: number; // 0..100
  breakdown: AccountScoreBreakdown;
}

/**
 * D6 (4.1): 5-Weight Account Scoring Engine (customizable weights, defaults 30/25/20/15/10):
 * Health 30% | Remaining Quota 25% | Age 20% | Recency (rest time) 15% | Group Membership 10%
 */
export function scoreAccountForInvite<T extends ScoreableInviteAccount>(
  account: T,
  nowMs = Date.now(),
  weights?: Partial<ScoreWeightsConfig>
): ScoredInviteAccount<T> {
  const wHealth = Math.max(0, Math.min(100, Number(weights?.health ?? DEFAULT_SCORE_WEIGHTS.health)));
  const wQuota = Math.max(0, Math.min(100, Number(weights?.quota ?? DEFAULT_SCORE_WEIGHTS.quota)));
  const wAge = Math.max(0, Math.min(100, Number(weights?.age ?? DEFAULT_SCORE_WEIGHTS.age)));
  const wRecency = Math.max(0, Math.min(100, Number(weights?.recency ?? DEFAULT_SCORE_WEIGHTS.recency)));
  const wMembership = Math.max(0, Math.min(100, Number(weights?.membership ?? DEFAULT_SCORE_WEIGHTS.membership)));
  const ageSatDays = Math.max(1, Math.min(3650, Number(weights?.ageSaturationDays ?? DEFAULT_SCORE_WEIGHTS.ageSaturationDays)));
  const recencySatHours = Math.max(0.5, Math.min(168, Number(weights?.recencySaturationHours ?? DEFAULT_SCORE_WEIGHTS.recencySaturationHours)));

  const healthNorm = Math.max(0, Math.min(100, Number(account.healthScore || 0))) / 100;
  const health = Math.round(healthNorm * wHealth * 10) / 10;

  const cap = Math.max(1, Number(account.effectiveDailyCap || 1));
  const rem = Math.max(0, cap - Math.max(0, Number(account.dailyAddsUsed || 0)));
  const quotaNorm = Math.min(1, rem / cap);
  const quota = Math.round(quotaNorm * wQuota * 10) / 10;

  const ageNorm = Math.max(0, Math.min(1, Number(account.ageDays || 0) / ageSatDays));
  const age = Math.round(ageNorm * wAge * 10) / 10;

  let recencyNorm = 1;
  if (account.lastUsedAtMs && account.lastUsedAtMs > 0) {
    const idleMs = Math.max(0, nowMs - account.lastUsedAtMs);
    recencyNorm = Math.min(1, idleMs / (recencySatHours * 3600 * 1000));
  }
  const recency = Math.round(recencyNorm * wRecency * 10) / 10;

  const membership = account.isMemberOfTargetGroup ? wMembership : 0;

  const score = Math.round((health + quota + age + recency + membership) * 10) / 10;
  return {
    account,
    score,
    breakdown: { health, quota, age, recency, membership },
  };
}

export interface DistributedAccountAllocation<T extends ScoreableInviteAccount = ScoreableInviteAccount> {
  accountId: string;
  account: T;
  score: number;
  breakdown: AccountScoreBreakdown;
  remainingQuota: number;
  allocatedTargets: number;
}

/**
 * D5 (3.11): Smart auto-selection & weighted distribution across eligible accounts.
 */
export function autoSelectAndDistributeAccounts<T extends ScoreableInviteAccount>(
  accounts: T[],
  targetCount: number,
  options?: { maxAccounts?: number; nowMs?: number; scoreWeights?: Partial<ScoreWeightsConfig> }
): DistributedAccountAllocation<T>[] {
  const nowMs = options?.nowMs ?? Date.now();
  const candidates = accounts
    .filter((a) => a.eligible !== false && a.effectiveDailyCap > a.dailyAddsUsed)
    .map((a) => scoreAccountForInvite(a, nowMs, options?.scoreWeights))
    .sort((a, b) => b.score - a.score);

  const limited = options?.maxAccounts && options.maxAccounts > 0 ? candidates.slice(0, options.maxAccounts) : candidates;
  if (limited.length === 0) return [];

  const totalTargets = Math.max(0, Math.floor(targetCount));
  const allocations: DistributedAccountAllocation<T>[] = limited.map((s) => ({
    accountId: s.account.id,
    account: s.account,
    score: s.score,
    breakdown: s.breakdown,
    remainingQuota: Math.max(0, Math.floor(s.account.effectiveDailyCap - s.account.dailyAddsUsed)),
    allocatedTargets: 0,
  }));

  if (totalTargets === 0) return allocations;

  // Score-weighted round allocation respecting each account's remainingQuota
  const totalScore = allocations.reduce((sum, a) => sum + Math.max(1, a.score), 0);
  let assigned = 0;

  for (const a of allocations) {
    const share = Math.floor((Math.max(1, a.score) / totalScore) * totalTargets);
    const take = Math.min(a.remainingQuota, share);
    a.allocatedTargets = take;
    assigned += take;
  }

  // Distribute leftover targets one-by-one to highest-scoring accounts with room left
  let safety = totalTargets * 2 + 50;
  while (assigned < totalTargets && safety-- > 0) {
    let progressed = false;
    for (const a of allocations) {
      if (assigned >= totalTargets) break;
      if (a.allocatedTargets < a.remainingQuota) {
        a.allocatedTargets += 1;
        assigned += 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  return allocations.filter((a) => a.allocatedTargets > 0);
}

export interface DeduplicableTarget {
  key?: string;
  username?: string;
  userId?: string;
  phone?: string;
  displayName?: string;
  source?: string;
}

/**
 * D8 (3.2): Multi-source target deduplication with exact duplicate counter.
 */
export function deduplicateInviteTargets<T extends DeduplicableTarget>(
  items: T[]
): { unique: T[]; rawCount: number; uniqueCount: number; duplicatesRemoved: number } {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const u = (item.username || '').trim().toLowerCase().replace(/^@+/, '');
    const id = (item.userId || '').trim();
    const ph = (item.phone || '').replace(/\D+/g, '');
    const explicit = (item.key || '').trim().toLowerCase().replace(/^@+/, '');
    const primaryKey = explicit || (u ? `u:${u}` : '') || (id ? `i:${id}` : '') || (ph ? `p:${ph}` : '');
    if (!primaryKey) continue;
    if (seen.has(primaryKey)) continue;
    seen.add(primaryKey);
    unique.push(item);
  }
  return {
    unique,
    rawCount: items.length,
    uniqueCount: unique.length,
    duplicatesRemoved: Math.max(0, items.length - unique.length),
  };
}

export interface AdderAnalyticsSummary {
  total: number;
  added: number;
  skipped: number;
  failed: number;
  deferred: number;
  successRatePct: number;
  byAccount: Array<{ accountPhone: string; total: number; added: number; failed: number; skipped: number; successRatePct: number }>;
  byDestination: Array<{ destinationHandle: string; total: number; added: number; failed: number; skipped: number; successRatePct: number }>;
  byErrorCode: Array<{ errorCode: string; count: number }>;
  byDay: Array<{ day: string; added: number; failed: number; skipped: number }>;
}

/** D12 (3.14): Pure aggregation of growth_target_outcomes for Adder analytics & drilldown */
export function buildAdderAnalytics(rows: Array<Record<string, unknown>>): AdderAnalyticsSummary {
  let added = 0;
  let skipped = 0;
  let failed = 0;
  let deferred = 0;

  const accMap = new Map<string, { accountPhone: string; total: number; added: number; failed: number; skipped: number }>();
  const destMap = new Map<string, { destinationHandle: string; total: number; added: number; failed: number; skipped: number }>();
  const errMap = new Map<string, number>();
  const dayMap = new Map<string, { day: string; added: number; failed: number; skipped: number }>();

  for (const r of rows) {
    const status = String(r.status ?? '');
    const isAdded = status === 'added' || status === 'invited';
    const isFailed = status === 'failed' || status === 'ghost_detected';
    const isDeferred = status === 'deferred';
    const isSkipped = !isAdded && !isFailed && !isDeferred;

    if (isAdded) added++;
    else if (isFailed) failed++;
    else if (isDeferred) deferred++;
    else skipped++;

    const accKey = String(r.account_phone || r.account_id || 'غير محدد');
    const accBucket = accMap.get(accKey) ?? { accountPhone: accKey, total: 0, added: 0, failed: 0, skipped: 0 };
    accBucket.total++;
    if (isAdded) accBucket.added++;
    else if (isFailed) accBucket.failed++;
    else accBucket.skipped++;
    accMap.set(accKey, accBucket);

    const destKey = String(r.destination_handle || 'غير محدد');
    const destBucket = destMap.get(destKey) ?? { destinationHandle: destKey, total: 0, added: 0, failed: 0, skipped: 0 };
    destBucket.total++;
    if (isAdded) destBucket.added++;
    else if (isFailed) destBucket.failed++;
    else destBucket.skipped++;
    destMap.set(destKey, destBucket);

    if (r.error_code) {
      const ec = String(r.error_code);
      errMap.set(ec, (errMap.get(ec) ?? 0) + 1);
    }

    const day = String(r.created_at ?? '').slice(0, 10) || 'غير معروف';
    const dayBucket = dayMap.get(day) ?? { day, added: 0, failed: 0, skipped: 0 };
    if (isAdded) dayBucket.added++;
    else if (isFailed) dayBucket.failed++;
    else dayBucket.skipped++;
    dayMap.set(day, dayBucket);
  }

  const total = rows.length;
  return {
    total,
    added,
    skipped,
    failed,
    deferred,
    successRatePct: total > 0 ? Math.round((added / total) * 100) : 0,
    byAccount: Array.from(accMap.values())
      .map((a) => ({ ...a, successRatePct: a.total > 0 ? Math.round((a.added / a.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total),
    byDestination: Array.from(destMap.values())
      .map((d) => ({ ...d, successRatePct: d.total > 0 ? Math.round((d.added / d.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total),
    byErrorCode: Array.from(errMap.entries())
      .map(([errorCode, count]) => ({ errorCode, count }))
      .sort((a, b) => b.count - a.count),
    byDay: Array.from(dayMap.values()).sort((a, b) => a.day.localeCompare(b.day)).slice(-14),
  };
}

// ============================================================================
// Section E — Rotation Pure Logic Helpers (E1–E11)
// ============================================================================

export type RotationProfileId = 'conservative' | 'balanced' | 'intensive' | 'custom';
export type TimingProfileId = 'stealth' | 'normal' | 'fast' | 'burst' | 'random_human' | 'custom';

export interface RotationProfileSpec {
  id: RotationProfileId;
  labelAr: string;
  descAr: string;
  suggestedDailyCap: number;
  minDelaySec: number;
  maxDelaySec: number;
  forceSwitchAfterOps: number;
  dutyCycleRestRatio: number; // 0.30 = 30%
}

/** E2 (4.5): 4 rotation profiles — ALWAYS clamped via computeEffectiveDailyCap (Conflict #5) */
export const ROTATION_PROFILES: Record<RotationProfileId, RotationProfileSpec> = {
  conservative: {
    id: 'conservative',
    labelAr: 'محافظ (آمن)',
    descAr: 'فواصل طويلة وتبديل متكرر لحماية الحسابات الجديدة',
    suggestedDailyCap: 10,
    minDelaySec: 90,
    maxDelaySec: 180,
    forceSwitchAfterOps: 3,
    dutyCycleRestRatio: 0.35,
  },
  balanced: {
    id: 'balanced',
    labelAr: 'متوازن',
    descAr: 'توزيع متوازن بين الأمان وسرعة الإنجاز',
    suggestedDailyCap: 20,
    minDelaySec: 45,
    maxDelaySec: 95,
    forceSwitchAfterOps: 5,
    dutyCycleRestRatio: 0.3,
  },
  intensive: {
    id: 'intensive',
    labelAr: 'مكثّف',
    descAr: 'للحسابات الناضجة فقط — يظل خاضعاً لـ computeEffectiveDailyCap',
    suggestedDailyCap: 40,
    minDelaySec: 25,
    maxDelaySec: 55,
    forceSwitchAfterOps: 8,
    dutyCycleRestRatio: 0.3,
  },
  custom: {
    id: 'custom',
    labelAr: 'مخصّص',
    descAr: 'ضبط يدوي كامل مع بقاء السقف الموحد وشريحة العمر حاكمين',
    suggestedDailyCap: 25,
    minDelaySec: 60,
    maxDelaySec: 120,
    forceSwitchAfterOps: 5,
    dutyCycleRestRatio: 0.3,
  },
};

export interface DutyCycleResult {
  active: boolean;
  bypassed: boolean;
  restingCount: number;
  workingCount: number;
  warningAr?: string;
}

/**
 * E1 (4.4) Decision #4: Conditional 30% Duty Cycle.
 * Activates ONLY when activeAccountCount >= 4; bypassed with warning under 4.
 */
export function evaluateDutyCycle(params: {
  activeAccountCount: number;
  restRatio?: number;
  minFleetSize?: number;
}): DutyCycleResult {
  const count = Math.max(0, Math.floor(params.activeAccountCount));
  const minSize = Math.max(2, Math.floor(params.minFleetSize ?? 4));
  const ratio = Math.max(0.1, Math.min(0.5, params.restRatio ?? 0.3));
  if (count < minSize) {
    return {
      active: false,
      bypassed: true,
      restingCount: 0,
      workingCount: count,
      warningAr: `تم تجاوز دورة الراحة (${Math.round(ratio * 100)}%) تلقائياً لأن عدد الحسابات النشطة (${count}) أقل من ${minSize}.`,
    };
  }
  const restingCount = Math.max(1, Math.round(count * ratio));
  return {
    active: true,
    bypassed: false,
    restingCount,
    workingCount: Math.max(1, count - restingCount),
  };
}

/**
 * E3 (4.14): Human-like timing delay sampler (deterministic when rng provided for unit testing).
 */
export function sampleTimingDelayMs(params: {
  profile: TimingProfileId;
  minSec?: number;
  maxSec?: number;
  rng?: () => number;
  microPauseChance?: number;
  microPauseChancePct?: number;
  microPauseBonusSec?: number;
}): number {
  const rand = params.rng ?? Math.random;
  const r1 = Math.max(0, Math.min(0.999999, rand()));
  const r2 = Math.max(0, Math.min(0.999999, rand()));

  let lo = params.minSec ?? 45;
  let hi = params.maxSec ?? 95;
  let microPauseChance = params.microPauseChance ?? (params.microPauseChancePct !== undefined ? Math.max(0, Math.min(100, params.microPauseChancePct)) / 100 : 0.12);
  let microPauseBonusSec = params.microPauseBonusSec ?? 25;

  if (params.profile === 'stealth') {
    lo = params.minSec ?? 110;
    hi = params.maxSec ?? 220;
    if (params.microPauseChance === undefined && params.microPauseChancePct === undefined) microPauseChance = 0.25;
    if (params.microPauseBonusSec === undefined) microPauseBonusSec = 60;
  } else if (params.profile === 'fast') {
    lo = params.minSec ?? 15;
    hi = params.maxSec ?? 35;
    if (params.microPauseChance === undefined && params.microPauseChancePct === undefined) microPauseChance = 0.05;
    if (params.microPauseBonusSec === undefined) microPauseBonusSec = 10;
  } else if (params.profile === 'burst') {
    lo = params.minSec ?? 8;
    hi = params.maxSec ?? 20;
    if (params.microPauseChance === undefined && params.microPauseChancePct === undefined) microPauseChance = 0.35;
    if (params.microPauseBonusSec === undefined) microPauseBonusSec = 75;
  } else if (params.profile === 'random_human') {
    lo = params.minSec ?? 30;
    hi = params.maxSec ?? 140;
    if (params.microPauseChance === undefined && params.microPauseChancePct === undefined) microPauseChance = 0.2;
    if (params.microPauseBonusSec === undefined) microPauseBonusSec = 45;
  }

  const safeLo = Math.max(1, Math.min(lo, hi));
  const safeHi = Math.max(safeLo + 1, Math.max(lo, hi));
  // Average of 2 uniforms creates soft triangular/bell human-like distribution
  const bell = (r1 + r2) / 2;
  let delaySec = safeLo + bell * (safeHi - safeLo);

  if (r2 < microPauseChance) {
    delaySec += microPauseBonusSec * (0.5 + r1 * 0.5);
  }
  return Math.round(delaySec * 1000);
}

export interface RotationExclusionRules {
  floodWait: boolean;
  peerFlood: boolean;
  lowHealth: boolean;
  noProxy: boolean;
  dailyCapReached: boolean;
  ageTooYoung: boolean;
  mutualContactsOnly: boolean;
}

export const DEFAULT_ROTATION_EXCLUSION_RULES: RotationExclusionRules = {
  floodWait: true,
  peerFlood: true,
  lowHealth: true,
  noProxy: true,
  dailyCapReached: true,
  ageTooYoung: true,
  mutualContactsOnly: true,
};

/** E7 (4.9): Evaluate the 7 rotation exclusion rules + timed duty rest */
export function evaluateRotationExclusions(
  account: {
    state: string;
    healthScore: number;
    proxyId: string | null;
    dailyAddsUsed: number;
    effectiveDailyCap: number;
    ageDays: number;
    mutualContactsOnly?: boolean;
    pausedInGrowth?: boolean;
    isRetired?: boolean;
    excludedReason?: string;
    dutyRestUntil?: string | null;
  },
  rules: RotationExclusionRules,
  thresholds?: { minHealthScore?: number; minAgeDays?: number; nowMs?: number }
): { excluded: boolean; reasonsAr: string[] } {
  const reasonsAr: string[] = [];
  const nowMs = thresholds?.nowMs ?? Date.now();
  if (account.excludedReason) reasonsAr.push(`استبعاد يدوي: ${account.excludedReason}`);
  if (account.isRetired) reasonsAr.push('محال للتقاعد');
  if (account.pausedInGrowth) reasonsAr.push('موقوف مؤقتاً في التدوير');
  if (account.dutyRestUntil) {
    const restTs = Date.parse(account.dutyRestUntil);
    if (Number.isFinite(restTs) && restTs > nowMs) {
      const remMin = Math.max(1, Math.ceil((restTs - nowMs) / 60000));
      reasonsAr.push(`في فترة راحة دورية (${remMin} د متبقية)`);
    }
  }
  if (rules.floodWait && account.state === 'FloodWait') reasonsAr.push('في حالة FloodWait');
  if (rules.peerFlood && account.state === 'PeerFlood') reasonsAr.push('مقيّد PeerFlood');
  if (rules.lowHealth && account.healthScore < (thresholds?.minHealthScore ?? 65)) {
    reasonsAr.push(`صحة منخفضة (${account.healthScore}%)`);
  }
  if (rules.noProxy && !account.proxyId) reasonsAr.push('بدون بروكسي مربوط');
  if (rules.dailyCapReached && account.dailyAddsUsed >= account.effectiveDailyCap) {
    reasonsAr.push('استنفد السقف اليومي الموحد');
  }
  if (rules.ageTooYoung && account.ageDays < (thresholds?.minAgeDays ?? 7)) {
    reasonsAr.push(`عمر الحساب أصغر من البوابة (${account.ageDays} يوم)`);
  }
  if (rules.mutualContactsOnly && account.mutualContactsOnly) {
    reasonsAr.push('مقيد بجهات الاتصال المتبادلة فقط');
  }
  return { excluded: reasonsAr.length > 0, reasonsAr };
}

/** E6 (4.7): Dead-stall detector excluding scheduled_sleep & waveRest tasks */
export function detectDeadStalledTasks(
  tasks: Array<{ id: string; title: string; status: string; updatedAt?: string; configJson?: string }>,
  nowMs = Date.now(),
  stallThresholdMs = 15 * 60 * 1000
): Array<{ taskId: string; title: string; idleMinutes: number; reasonAr: string }> {
  const stalled: Array<{ taskId: string; title: string; idleMinutes: number; reasonAr: string }> = [];
  for (const t of tasks) {
    if (t.status !== 'running') continue; // explicitly skips scheduled_sleep, paused, completed
    let nextRunAt = 0;
    let inWaveRest = false;
    if (t.configJson) {
      try {
        const cfg = JSON.parse(t.configJson) as { nextRunAt?: number; waveProgressCount?: number; waveRestMinutes?: number };
        nextRunAt = Number(cfg.nextRunAt ?? 0);
        if (nextRunAt > nowMs) inWaveRest = true;
      } catch {
        // ignore malformed config
      }
    }
    if (inWaveRest) continue;
    const refTs = nextRunAt > 0 ? nextRunAt : t.updatedAt ? Date.parse(t.updatedAt) : 0;
    if (!Number.isFinite(refTs) || refTs <= 0) continue;
    const idleMs = nowMs - refTs;
    if (idleMs >= stallThresholdMs) {
      const idleMinutes = Math.round(idleMs / 60000);
      stalled.push({
        taskId: t.id,
        title: t.title,
        idleMinutes,
        reasonAr: `توقف صامت محتمل منذ ${idleMinutes} دقيقة (خارج السبات واستراحة الموجات).`,
      });
    }
  }
  return stalled;
}

/** E8 (4.10): Timezone-aligned countdown to next daily reset (00:00 in timezone) */
export function computeNextResetCountdown(now = new Date(), timezone = 'UTC'): {
  hours: number;
  minutes: number;
  seconds: number;
  label: string;
  timezone: string;
} {
  let hh = now.getUTCHours();
  let mm = now.getUTCMinutes();
  let ss = now.getUTCSeconds();
  let resolvedTz = 'UTC';
  if (timezone && timezone !== 'UTC') {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const map: Record<string, string> = {};
      for (const p of parts) map[p.type] = p.value;
      hh = Number(map.hour === '24' ? '0' : (map.hour ?? '0'));
      mm = Number(map.minute ?? '0');
      ss = Number(map.second ?? '0');
      resolvedTz = timezone;
    } catch {
      resolvedTz = 'UTC';
    }
  }
  const elapsedSec = hh * 3600 + mm * 60 + ss;
  const remainingSec = Math.max(0, 86400 - elapsedSec);
  const hours = Math.floor(remainingSec / 3600);
  const minutes = Math.floor((remainingSec % 3600) / 60);
  const seconds = remainingSec % 60;
  return {
    hours,
    minutes,
    seconds,
    label: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`,
    timezone: resolvedTz,
  };
}

/** E10 (4.12): Rotation analytics aggregations from existing growth_audit_log */
export function buildRotationAnalytics(auditRows: Array<Record<string, unknown>>): {
  totalEvents: number;
  forcedSwitches: number;
  busyLockSkips: number;
  destinationRotations: number;
  deferredTimeouts: number;
  byAccount: Array<{ accountPhone: string; ops: number; switches: number; busySkips: number }>;
  byDay: Array<{ day: string; switches: number; ops: number }>;
} {
  let forcedSwitches = 0;
  let busyLockSkips = 0;
  let destinationRotations = 0;
  let deferredTimeouts = 0;

  const accMap = new Map<string, { accountPhone: string; ops: number; switches: number; busySkips: number }>();
  const dayMap = new Map<string, { day: string; switches: number; ops: number }>();

  for (const r of auditRows) {
    const action = String(r.action ?? '');
    const outcome = String(r.outcome ?? '');
    const isSwitch = action === 'forced_switch' || action === 'destination_rotated';
    if (action === 'forced_switch') forcedSwitches++;
    if (action === 'busy_lock_skip') busyLockSkips++;
    if (action === 'destination_rotated') destinationRotations++;
    if (outcome === 'deferred' || action === 'latency_timeout') deferredTimeouts++;

    const acc = String(r.actor_phone || r.actor_account_id || 'النظام');
    const aBucket = accMap.get(acc) ?? { accountPhone: acc, ops: 0, switches: 0, busySkips: 0 };
    aBucket.ops++;
    if (isSwitch) aBucket.switches++;
    if (action === 'busy_lock_skip') aBucket.busySkips++;
    accMap.set(acc, aBucket);

    const day = String(r.created_at ?? '').slice(0, 10) || 'غير معروف';
    const dBucket = dayMap.get(day) ?? { day, switches: 0, ops: 0 };
    dBucket.ops++;
    if (isSwitch) dBucket.switches++;
    dayMap.set(day, dBucket);
  }

  return {
    totalEvents: auditRows.length,
    forcedSwitches,
    busyLockSkips,
    destinationRotations,
    deferredTimeouts,
    byAccount: Array.from(accMap.values()).sort((a, b) => b.ops - a.ops),
    byDay: Array.from(dayMap.values()).sort((a, b) => a.day.localeCompare(b.day)).slice(-14),
  };
}

export interface RotationNotificationSettings {
  onAccountSwitch: boolean;
  onForcedSwitch: boolean;
  onDutyCycleRest: boolean;
  onDeadStall: boolean;
  onExclusionTriggered: boolean;
  onDailyReset: boolean;
  minIntervalSec: number; // mandatory bot rate limit (>= 60s)
}

export const DEFAULT_ROTATION_NOTIFICATION_SETTINGS: RotationNotificationSettings = {
  onAccountSwitch: false,
  onForcedSwitch: true,
  onDutyCycleRest: true,
  onDeadStall: true,
  onExclusionTriggered: true,
  onDailyReset: false,
  minIntervalSec: 120,
};

/** E11 (4.13): Mandatory bot notification rate-limiter */
export function shouldAllowRotationNotification(params: {
  eventKey: keyof Omit<RotationNotificationSettings, 'minIntervalSec'>;
  settings: RotationNotificationSettings;
  lastSentAtMs: number;
  nowMs?: number;
}): boolean {
  if (!params.settings[params.eventKey]) return false;
  const now = params.nowMs ?? Date.now();
  const minGapMs = Math.max(60, Math.floor(params.settings.minIntervalSec || 60)) * 1000;
  return now - Math.max(0, params.lastSentAtMs || 0) >= minGapMs;
}

/**
 * Convert a human speed multiplier (0.5x = slower/double delay, 2.0x = faster/half delay)
 * into a safely clamped delay in milliseconds.
 */
export function computeSpeedAdjustedDelayMs(
  baseDelayMs: number,
  speedMultiplier = 1,
  minDelayMs = 8000
): number {
  const safeBase = Math.max(0, Number.isFinite(baseDelayMs) ? baseDelayMs : 0);
  const mult = Number.isFinite(speedMultiplier) ? Math.max(0.25, Math.min(4, speedMultiplier)) : 1;
  return Math.max(minDelayMs, Math.round(safeBase / mult));
}

const PERMANENT_INVITE_ERROR_CODES = new Set<string>([
  'UserPrivacyRestrictedError',
  'UserNotMutualContactError',
  'UserChannelsTooMuchError',
  'UserBannedInChannelError',
  'PhoneNotOccupiedError',
  'UserAlreadyParticipantError',
  'InvalidTargetError',
  'MinorGuardBlocked',
  'SuppressedDoNotAdd',
]);

export function isRetryableInviteError(errorCode?: string | null): boolean {
  const code = String(errorCode || '').trim();
  if (!code) return true;
  return !PERMANENT_INVITE_ERROR_CODES.has(code);
}

export interface DestinationRotationCandidate {
  id: string;
  handle: string;
  title?: string;
  can_add_members?: number | boolean;
  member_count?: number;
  capacity?: number;
  auto_rotate_threshold_pct?: number;
  rotate_target_id?: string | null;
  daily_add_limit?: number;
}

export function selectSafeRotationDestination<T extends DestinationRotationCandidate>(
  currentDest: T | undefined | null,
  allDests: T[],
  visitedIds: Set<string> = new Set(),
  dailyAddsByDest?: Record<string, number>
): { next: T | null; cycleDetected: boolean; reasonAr: string } {
  if (!currentDest) {
    return { next: null, cycleDetected: false, reasonAr: 'لا توجد وجهة حالية للتدوير.' };
  }
  const visited = new Set(visitedIds);
  visited.add(currentDest.id);
  const byId = new Map(allDests.map((d) => [d.id, d]));

  let cursor: T | undefined = currentDest;
  let hops = 0;
  while (cursor?.rotate_target_id && hops < allDests.length + 1) {
    hops += 1;
    const targetId = cursor.rotate_target_id;
    if (visited.has(targetId)) {
      return {
        next: null,
        cycleDetected: true,
        reasonAr: 'تم اكتشاف حلقة تدوير دائرية بين الوجهات — يرجى مراجعة إعدادات الوجهة البديلة.',
      };
    }
    visited.add(targetId);
    const candidate = byId.get(targetId);
    if (!candidate) {
      return {
        next: null,
        cycleDetected: false,
        reasonAr: 'الوجهة البديلة المحددة غير موجودة.',
      };
    }
    const canAdd = candidate.can_add_members === undefined ? true : Boolean(candidate.can_add_members);
    const cap = Math.max(1, Number(candidate.capacity ?? 200000));
    const count = Math.max(0, Number(candidate.member_count ?? 0));
    const pct = Math.max(50, Math.min(100, Number(candidate.auto_rotate_threshold_pct ?? 95)));
    const hasSpace = count < Math.floor((cap * pct) / 100);
    const dailyLim = Number(candidate.daily_add_limit ?? 0);
    const usedToday = dailyAddsByDest ? Number(dailyAddsByDest[candidate.id] ?? dailyAddsByDest[candidate.handle] ?? 0) : 0;
    const underDailyLimit = dailyLim <= 0 || usedToday < dailyLim;

    if (canAdd && hasSpace && underDailyLimit) {
      return {
        next: candidate,
        cycleDetected: false,
        reasonAr: `تم التدوير إلى الوجهة المؤهلة (${candidate.title || candidate.handle}).`,
      };
    }
    cursor = candidate;
  }

  return {
    next: null,
    cycleDetected: false,
    reasonAr: 'لا توجد وجهة بديلة متاحة وذات سعة وصلاحية إضافة.',
  };
}



