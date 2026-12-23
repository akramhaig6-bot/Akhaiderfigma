import type { TelegramAccount } from '../types/omni';

export type SmsProviderId = 'sms-activate' | '5sim' | 'vak-sms';
export type FingerprintPlatform = 'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web';

const DIAL_CODE_TABLE: Array<{ code: string; labelAr: string }> = [
  { code: '+966', labelAr: 'السعودية (+966)' },
  { code: '+971', labelAr: 'الإمارات (+971)' },
  { code: '+965', labelAr: 'الكويت (+965)' },
  { code: '+974', labelAr: 'قطر (+974)' },
  { code: '+973', labelAr: 'البحرين (+973)' },
  { code: '+968', labelAr: 'عُمان (+968)' },
  { code: '+962', labelAr: 'الأردن (+962)' },
  { code: '+961', labelAr: 'لبنان (+961)' },
  { code: '+964', labelAr: 'العراق (+964)' },
  { code: '+963', labelAr: 'سوريا (+963)' },
  { code: '+967', labelAr: 'اليمن (+967)' },
  { code: '+970', labelAr: 'فلسطين (+970)' },
  { code: '+212', labelAr: 'المغرب (+212)' },
  { code: '+213', labelAr: 'الجزائر (+213)' },
  { code: '+216', labelAr: 'تونس (+216)' },
  { code: '+218', labelAr: 'ليبيا (+218)' },
  { code: '+249', labelAr: 'السودان (+249)' },
  { code: '+380', labelAr: 'أوكرانيا (+380)' },
  { code: '+998', labelAr: 'أوزبكستان (+998)' },
  { code: '+994', labelAr: 'أذربيجان (+994)' },
  { code: '+995', labelAr: 'جورجيا (+995)' },
  { code: '+880', labelAr: 'بنغلاديش (+880)' },
  { code: '+977', labelAr: 'نيبال (+977)' },
  { code: '+20', labelAr: 'مصر (+20)' },
  { code: '+90', labelAr: 'تركيا (+90)' },
  { code: '+62', labelAr: 'إندونيسيا (+62)' },
  { code: '+60', labelAr: 'ماليزيا (+60)' },
  { code: '+92', labelAr: 'باكستان (+92)' },
  { code: '+91', labelAr: 'الهند (+91)' },
  { code: '+44', labelAr: 'بريطانيا (+44)' },
  { code: '+49', labelAr: 'ألمانيا (+49)' },
  { code: '+33', labelAr: 'فرنسا (+33)' },
  { code: '+39', labelAr: 'إيطاليا (+39)' },
  { code: '+34', labelAr: 'إسبانيا (+34)' },
  { code: '+7', labelAr: 'روسيا/كازاخستان (+7)' },
  { code: '+1', labelAr: 'أمريكا/كندا (+1)' },
];

export function extractPhoneCountryCode(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  const normalized = cleaned.startsWith('+') ? cleaned : cleaned ? `+${cleaned}` : '';
  if (!normalized || normalized.length < 2) return '';

  for (const item of DIAL_CODE_TABLE) {
    if (normalized.startsWith(item.code)) {
      return item.code;
    }
  }
  const fallback = normalized.match(/^\+\d{1,3}/);
  return fallback ? fallback[0] : '';
}

export function getCountryCodeLabel(code: string): string {
  if (!code) return 'غير محدد';
  const hit = DIAL_CODE_TABLE.find((d) => d.code === code);
  return hit ? hit.labelAr : code;
}

export function filterVaultAccounts(
  accounts: TelegramAccount[],
  opts: {
    folderId: number | 'all';
    countryCode: string;
    query: string;
  }
): TelegramAccount[] {
  const q = opts.query.trim().toLowerCase();
  return accounts.filter((acc) => {
    const accFolder = acc.folderId ?? 1;
    if (opts.folderId !== 'all' && accFolder !== opts.folderId) {
      return false;
    }
    const accCountry = acc.phoneCountryCode || extractPhoneCountryCode(acc.phone);
    if (opts.countryCode && opts.countryCode !== 'all' && accCountry !== opts.countryCode) {
      return false;
    }
    if (q) {
      const hay = `${acc.displayName} ${acc.phone} ${acc.username} ${acc.state} ${acc.spamBotSummary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getFingerprintPlatformDefaults(platform: FingerprintPlatform) {
  switch (platform) {
    case 'iOS':
      return {
        deviceModel: 'iPhone 15 Pro Max',
        systemVersion: 'iOS 17.5.1',
        appVersion: '10.14.5',
        systemLangCode: 'ar',
        langPack: 'ios',
        langCode: 'ar',
        timezone: 'Asia/Riyadh',
      };
    case 'Desktop':
      return {
        deviceModel: 'Desktop Windows 11 x64',
        systemVersion: 'Windows 11',
        appVersion: '5.2.3 x64',
        systemLangCode: 'en',
        langPack: 'tdesktop',
        langCode: 'en',
        timezone: 'UTC',
      };
    case 'macOS':
      return {
        deviceModel: 'MacBook Pro M3',
        systemVersion: 'macOS 14.5',
        appVersion: '10.14.2',
        systemLangCode: 'en',
        langPack: 'macos',
        langCode: 'en',
        timezone: 'Europe/London',
      };
    case 'Web':
      return {
        deviceModel: 'Chrome 126 (Windows 10)',
        systemVersion: 'Windows 10',
        appVersion: '2.2 K',
        systemLangCode: 'ar',
        langPack: 'webk',
        langCode: 'ar',
        timezone: 'Asia/Dubai',
      };
    case 'Android':
    default:
      return {
        deviceModel: 'Samsung Galaxy S24 Ultra',
        systemVersion: 'Android 14 (SDK 34)',
        appVersion: '10.14.5',
        systemLangCode: 'ar',
        langPack: 'android',
        langCode: 'ar',
        timezone: 'Asia/Riyadh',
      };
  }
}

export function sanitizeFingerprintPayload(input: {
  name?: string;
  platform?: FingerprintPlatform;
  apiId?: string | number | null;
  apiHash?: string | null;
  deviceModel?: string;
  systemVersion?: string;
  appVersion?: string;
  systemLangCode?: string;
  langPack?: string;
  langCode?: string;
  timezone?: string;
  paramsJson?: string;
}) {
  const validPlatforms: FingerprintPlatform[] = ['Android', 'iOS', 'Desktop', 'macOS', 'Web'];
  const platform: FingerprintPlatform = validPlatforms.includes(input.platform as FingerprintPlatform)
    ? (input.platform as FingerprintPlatform)
    : 'Android';
  const defaults = getFingerprintPlatformDefaults(platform);

  const name = String(input.name ?? '').trim();
  if (!name) {
    throw new Error('يرجى إدخال اسم وصفي للبصمة.');
  }

  let parsedApiId: number | null = null;
  if (input.apiId !== undefined && input.apiId !== null && String(input.apiId).trim() !== '') {
    const n = Number(input.apiId);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error('قيمة API ID يجب أن تكون رقماً صحيحاً موجباً.');
    }
    parsedApiId = n;
  }

  const cleanParamsJson = (() => {
    const raw = String(input.paramsJson ?? '').trim();
    if (!raw) return '{}';
    try {
      const parsed = JSON.parse(raw);
      return JSON.stringify(parsed);
    } catch {
      throw new Error('حقل المعاملات الإضافية (JSON) يحتوي على صيغة غير صالحة.');
    }
  })();

  return {
    name: name.slice(0, 80),
    platform,
    apiId: parsedApiId,
    apiHash: input.apiHash ? String(input.apiHash).trim().slice(0, 128) : null,
    deviceModel: (String(input.deviceModel ?? '').trim() || defaults.deviceModel).slice(0, 80),
    systemVersion: (String(input.systemVersion ?? '').trim() || defaults.systemVersion).slice(0, 60),
    appVersion: (String(input.appVersion ?? '').trim() || defaults.appVersion).slice(0, 40),
    systemLangCode: (String(input.systemLangCode ?? '').trim() || defaults.systemLangCode).slice(0, 16),
    langPack: (String(input.langPack ?? '').trim() || defaults.langPack).slice(0, 24),
    langCode: (String(input.langCode ?? '').trim() || defaults.langCode).slice(0, 16),
    timezone: (String(input.timezone ?? '').trim() || defaults.timezone).slice(0, 64),
    paramsJson: cleanParamsJson,
  };
}

/** Pure idempotent filter returning flagship fingerprint presets not already present by name */
export function selectMissingFlagshipPresets<T extends { name: string }>(
  existingNames: string[],
  presets: T[]
): T[] {
  const existingSet = new Set(existingNames.map((n) => String(n).trim().toLowerCase()));
  return presets.filter((p) => !existingSet.has(p.name.trim().toLowerCase()));
}

export interface ParsedContactImportEntry {
  phone: string;
  firstName: string;
  lastName: string;
}

export function parseContactsImportText(rawText: string): ParsedContactImportEntry[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const results: ParsedContactImportEntry[] = [];

  for (const line of lines) {
    const parts = line.split(/[,\t;|]+/).map((p) => p.trim());
    const rawPhone = (parts[0] ?? '').replace(/[^\d+]/g, '');
    if (!rawPhone || rawPhone.replace(/\+/g, '').length < 7) continue;
    const phone = rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`;
    if (seen.has(phone)) continue;
    seen.add(phone);
    results.push({
      phone,
      firstName: (parts[1] || 'Contact').slice(0, 64),
      lastName: (parts[2] || '').slice(0, 64),
    });
    if (results.length >= 100) break;
  }
  return results;
}

export const SMS_COUNTRIES: Array<{ id: string; smsActivateCode: string; fiveSimName: string; labelAr: string }> = [
  { id: 'sa', smsActivateCode: '53', fiveSimName: 'saudiarabia', labelAr: 'السعودية (+966)' },
  { id: 'ae', smsActivateCode: '95', fiveSimName: 'uae', labelAr: 'الإمارات (+971)' },
  { id: 'eg', smsActivateCode: '21', fiveSimName: 'egypt', labelAr: 'مصر (+20)' },
  { id: 'id', smsActivateCode: '6', fiveSimName: 'indonesia', labelAr: 'إندونيسيا (+62)' },
  { id: 'gb', smsActivateCode: '16', fiveSimName: 'england', labelAr: 'بريطانيا (+44)' },
  { id: 'us', smsActivateCode: '187', fiveSimName: 'usa', labelAr: 'الولايات المتحدة (+1)' },
  { id: 'ru', smsActivateCode: '0', fiveSimName: 'russia', labelAr: 'روسيا (+7)' },
  { id: 'tr', smsActivateCode: '62', fiveSimName: 'turkey', labelAr: 'تركيا (+90)' },
];

// ==========================================
// Ak-TeleHup Accounts Hub Pure Domain Logic
// ==========================================

import type {
  AccountRole,
  AccountsAnalyticsSummary,
  AccountsModuleSettings,
  ProxyNode,
  RoleEligibilityMatrix,
  SpamBotClassification,
  SystemEventLog,
} from '../types/omni';

export const ALL_ACCOUNT_ROLES: AccountRole[] = [
  'primary',
  'worker',
  'reserve',
  'scraper_only',
  'adder_only',
  'commenter',
  'sender',
  'host',
];

export const ACCOUNT_ROLES_META: Record<
  AccountRole,
  {
    labelAr: string;
    descriptionAr: string;
    badgeTag: string;
    badgeEmoji: string;
    badgeClass: string;
  }
> = {
  primary: {
    labelAr: 'أساسي (محمي)',
    descriptionAr: 'حساب رئيسي محمي من المهام عالية الخطورة (السحب/الإضافة/المراسلة الجماعية).',
    badgeTag: 'Primary',
    badgeEmoji: '🔴',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  worker: {
    labelAr: 'عامل متعدد',
    descriptionAr: 'مؤهل لكافة مهام السحب والإضافة والنشر والتفاعل.',
    badgeTag: 'Multi',
    badgeEmoji: '⚪',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  reserve: {
    labelAr: 'احتياطي',
    descriptionAr: 'لا يُستخدم في أي وحدة تشغيلية — محفوظ للطوارئ والتبديل.',
    badgeTag: 'Backup',
    badgeEmoji: '🟡',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  scraper_only: {
    labelAr: 'سحب فقط',
    descriptionAr: 'مخصص لجمع البيانات والسحب فقط دون إضافة أو مراسلة.',
    badgeTag: 'Scrape',
    badgeEmoji: '🟢',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  adder_only: {
    labelAr: 'إضافة/DM فقط',
    descriptionAr: 'مخصص لحملات الإضافة والدعوة والرسائل الخاصة (DM).',
    badgeTag: 'Add',
    badgeEmoji: '🔵',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  commenter: {
    labelAr: 'معلّق',
    descriptionAr: 'مخصص للتعليقات، التفاعل، والتصويت في القنوات.',
    badgeTag: 'Engage',
    badgeEmoji: '🟣',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  sender: {
    labelAr: 'مرسل',
    descriptionAr: 'مخصص لحملات المراسلة الخاصة (DM) والمتابعة.',
    badgeTag: 'DM',
    badgeEmoji: '🔷',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  host: {
    labelAr: 'مضيف',
    descriptionAr: 'مخصص لإنشاء القنوات/المجموعات وإدارة المشرفين.',
    badgeTag: 'Host',
    badgeEmoji: '🟠',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
  },
};

export function deriveGrowthRoleFromAccountRole(
  role: AccountRole | undefined
): 'inviter' | 'assistant' | 'backup' {
  switch (role) {
    case 'reserve':
    case 'primary':
      return 'backup';
    case 'adder_only':
    case 'worker':
    case undefined:
      return 'inviter';
    case 'commenter':
    case 'sender':
    case 'host':
    case 'scraper_only':
    default:
      return 'assistant';
  }
}

export const ELIGIBILITY_MODULE_LABELS: Array<{ id: string; labelAr: string }> = [
  { id: 'warmer', labelAr: 'محرك التسخين' },
  { id: 'scraper', labelAr: 'جمع البيانات' },
  { id: 'adder', labelAr: 'النمو والدعوة' },
  { id: 'messaging', labelAr: 'المراسلة (DM)' },
  { id: 'publishing', labelAr: 'النشر والمشاهدات' },
  { id: 'engagement', labelAr: 'التفاعل والتعليقات' },
  { id: 'creation_tools', labelAr: 'أدوات الإنشاء' },
];

export const DEFAULT_ROLE_ELIGIBILITY_MATRIX: RoleEligibilityMatrix = {
  primary: ['warmer', 'publishing', 'engagement', 'creation_tools'],
  worker: ['warmer', 'scraper', 'adder', 'messaging', 'publishing', 'engagement', 'creation_tools'],
  reserve: [], // احتياطي: لا يُستخدم في أي وحدة
  scraper_only: ['warmer', 'scraper'],
  adder_only: ['warmer', 'adder', 'messaging'],
  commenter: ['warmer', 'publishing', 'engagement'],
  sender: ['warmer', 'messaging'],
  host: ['warmer', 'scraper', 'publishing', 'creation_tools'],
};

export const DEFAULT_ACCOUNTS_MODULE_SETTINGS: AccountsModuleSettings = {
  defaultApiKeyId: null,
  defaultFingerprintId: null,
  defaultDailyDmsCap: 25,
  defaultDailyJoinsCap: 15,
  defaultDailyInvitesCap: 35,
  floodWaitExitThresholdHours: 6,
  floodWaitPauseCount24h: 3,
  autoCheckIntervalMinutes: 360,
  autoAuditUnknownSessionsHours: 6,
  riskWarnThreshold: 30,
  riskRewarmThreshold: 45,
  riskDisableThreshold: 75,
  autoDisableOnBan: true,
  autoQuarantineOnPeerFlood: true,
  autoReplaceDeadProxy: true,
  residentialProxyByDefault: false,
  notifyTelegram: true,
  notifyEmail: false,
  notifyWebhook: true,
  retentionDays: 90,
};

export function isRoleEligibleForModule(
  role: AccountRole | undefined,
  moduleId: string,
  matrix: RoleEligibilityMatrix = DEFAULT_ROLE_ELIGIBILITY_MATRIX
): boolean {
  const effectiveRole: AccountRole = role || 'worker';
  if (effectiveRole === 'reserve') return false;
  const allowed = matrix[effectiveRole] ?? [];
  return allowed.includes(moduleId);
}

export interface HealthAndRiskBreakdown {
  healthScore: number;
  riskScore: number;
  hourlyBudgetStage: 1 | 2 | 3 | 4;
  hourlyStageLabelAr: string;
  hourlyActionLimit: number;
  factors: Array<{ labelAr: string; delta: number; kind: 'positive' | 'negative' }>;
}

export interface HealthAndRiskExtraMetrics {
  groupsCount?: number;
  contactsCount?: number;
  recentOpsCount?: number;
  includeDeepFactors?: boolean;
}

export function computeAccountHealthAndRisk(account: {
  sessionAgeDays: number;
  has2FA: boolean;
  hasAvatar: boolean;
  hasBio: boolean;
  warmingHours: number;
  state: TelegramAccount['state'];
  proxyId?: string | null;
  residentialProxyMode?: boolean;
  unknownSessionsCount?: number;
  floodWaitEvents24h?: number;
  extraCheckMetrics?: HealthAndRiskExtraMetrics;
}): HealthAndRiskBreakdown {
  const factors: HealthAndRiskBreakdown['factors'] = [];
  let health = 15;
  factors.push({ labelAr: 'الرصيد الأساسي للجلسة', delta: 15, kind: 'positive' });

  const ageBonus = Math.min(25, Math.round(Math.max(0, account.sessionAgeDays) * 0.5));
  if (ageBonus > 0) {
    health += ageBonus;
    factors.push({ labelAr: `عمر الحساب (${account.sessionAgeDays} يوم)`, delta: ageBonus, kind: 'positive' });
  }

  if (account.has2FA) {
    health += 20;
    factors.push({ labelAr: 'تفعيل التحقق بخطوتين (2FA)', delta: 20, kind: 'positive' });
  } else {
    factors.push({ labelAr: 'غياب التحقق بخطوتين (2FA)', delta: -10, kind: 'negative' });
    health -= 5;
  }

  if (account.hasAvatar) {
    health += 10;
    factors.push({ labelAr: 'وجود صورة شخصية', delta: 10, kind: 'positive' });
  }
  if (account.hasBio) {
    health += 10;
    factors.push({ labelAr: 'وجود نبذة تعريفية', delta: 10, kind: 'positive' });
  }

  const warmBonus = Math.min(20, Math.round(Math.max(0, account.warmingHours) * 1.25));
  if (warmBonus > 0) {
    health += warmBonus;
    factors.push({ labelAr: `ساعات التسخين (${account.warmingHours}س)`, delta: warmBonus, kind: 'positive' });
  }

  // B5: Optional deep factors — ONLY computed during manual/scheduled health check, not every rotation tick
  const extra = account.extraCheckMetrics;
  if (extra?.includeDeepFactors) {
    if ((extra.groupsCount ?? 0) > 0) {
      const grpBonus = Math.min(6, Math.round((extra.groupsCount ?? 0) * 0.5));
      if (grpBonus > 0) {
        health += grpBonus;
        factors.push({ labelAr: `نشاط المجموعات (${extra.groupsCount} مجموعة)`, delta: grpBonus, kind: 'positive' });
      }
    }
    if ((extra.contactsCount ?? 0) > 0) {
      const ctBonus = Math.min(5, Math.round((extra.contactsCount ?? 0) * 0.2));
      if (ctBonus > 0) {
        health += ctBonus;
        factors.push({ labelAr: `جهات الاتصال المتبادلة (${extra.contactsCount})`, delta: ctBonus, kind: 'positive' });
      }
    }
    if ((extra.recentOpsCount ?? 0) > 0) {
      const opBonus = Math.min(4, Math.round((extra.recentOpsCount ?? 0) * 0.1));
      if (opBonus > 0) {
        health += opBonus;
        factors.push({ labelAr: `استمرارية النشاط الحديث (${extra.recentOpsCount} عملية)`, delta: opBonus, kind: 'positive' });
      }
    }
  }

  if (!account.proxyId && !account.residentialProxyMode) {
    health -= 10;
    factors.push({ labelAr: 'عدم ربط بروكسي مخصص', delta: -10, kind: 'negative' });
  }

  if ((account.unknownSessionsCount ?? 0) > 0) {
    health -= 20;
    factors.push({
      labelAr: `رصد جلسات مجهولة (${account.unknownSessionsCount})`,
      delta: -20,
      kind: 'negative',
    });
  }

  if ((account.floodWaitEvents24h ?? 0) > 0) {
    const penalty = Math.min(25, (account.floodWaitEvents24h ?? 0) * 8);
    health -= penalty;
    factors.push({
      labelAr: `تكرار FloodWait خلال 24 ساعة (${account.floodWaitEvents24h})`,
      delta: -penalty,
      kind: 'negative',
    });
  }

  if (account.state === 'PeerFlood' || account.state === 'Quarantined') {
    health -= 30;
    factors.push({ labelAr: 'تقييد سبام / حجر صحي', delta: -30, kind: 'negative' });
  } else if (account.state === 'Frozen' || account.state === 'Banned' || account.state === 'Session Revoked') {
    health = Math.min(health, 10);
    factors.push({ labelAr: `حالة حرجة (${account.state})`, delta: -50, kind: 'negative' });
  } else if (account.state === 'FloodWait' || account.state === 'Proxy Dead') {
    health -= 12;
    factors.push({ labelAr: `توقف مؤقت (${account.state})`, delta: -12, kind: 'negative' });
  }

  const healthScore = Math.max(0, Math.min(100, Math.round(health)));
  const riskScore = 100 - healthScore;

  let hourlyBudgetStage: 1 | 2 | 3 | 4 = 1;
  let hourlyStageLabelAr = 'المرحلة 1 (محافظة جداً — أقصى 3/ساعة)';
  let hourlyActionLimit = 3;
  if (healthScore >= 80 && account.sessionAgeDays >= 14) {
    hourlyBudgetStage = 4;
    hourlyStageLabelAr = 'المرحلة 4 (إنتاج كامل — حتى 18/ساعة)';
    hourlyActionLimit = 18;
  } else if (healthScore >= 65 && account.sessionAgeDays >= 7) {
    hourlyBudgetStage = 3;
    hourlyStageLabelAr = 'المرحلة 3 (إنتاج متوازن — حتى 10/ساعة)';
    hourlyActionLimit = 10;
  } else if (healthScore >= 40) {
    hourlyBudgetStage = 2;
    hourlyStageLabelAr = 'المرحلة 2 (تدرج آمن — حتى 6/ساعة)';
    hourlyActionLimit = 6;
  }

  return {
    healthScore,
    riskScore,
    hourlyBudgetStage,
    hourlyStageLabelAr,
    hourlyActionLimit,
    factors,
  };
}

export type HealthTierKey = 'excellent' | 'ready' | 'needs_warmup' | 'high_risk';

export function getHealthTier(score: number): {
  key: HealthTierKey;
  labelAr: string;
  range: string;
  badgeClass: string;
  barClass: string;
} {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  if (s >= 90) {
    return {
      key: 'excellent',
      labelAr: 'ممتاز',
      range: '90–100',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      barClass: 'bg-emerald-600',
    };
  }
  if (s >= 70) {
    return {
      key: 'ready',
      labelAr: 'جاهز',
      range: '70–89',
      badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
      barClass: 'bg-sky-600',
    };
  }
  if (s >= 50) {
    return {
      key: 'needs_warmup',
      labelAr: 'يحتاج تسخين',
      range: '50–69',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      barClass: 'bg-amber-500',
    };
  }
  return {
    key: 'high_risk',
    labelAr: 'خطر مرتفع',
    range: '<50',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    barClass: 'bg-rose-600',
  };
}

// Conflict #4 guard: never allow an un-warmed account to jump into production solely from a 2FA health score bump
export function isProductionEligibleAfterHealthCheck(
  account: { state: TelegramAccount['state']; warmingHours: number; healthScore?: number; trustScore?: number },
  minHealth = 65,
  minWarmingHours = 4
): { eligible: boolean; warmingGuarded: boolean; reasonAr: string } {
  const score = account.healthScore ?? account.trustScore ?? 0;
  if (account.state === 'Warming') {
    return {
      eligible: false,
      warmingGuarded: true,
      reasonAr: 'الحساب ما زال في مرحلة التسخين — لن يُرقّى للإنتاج بمجرد رفع درجة الصحة (2FA).',
    };
  }
  if (account.state !== 'Active') {
    return { eligible: false, warmingGuarded: false, reasonAr: `الحالة الحالية غير نشطة (${account.state}).` };
  }
  if (account.warmingHours < minWarmingHours) {
    return {
      eligible: false,
      warmingGuarded: true,
      reasonAr: `ساعات التسخين غير كافية (${account.warmingHours}س < ${minWarmingHours}س) رغم وصول الصحة إلى ${score}%.`,
    };
  }
  if (score < minHealth) {
    return { eligible: false, warmingGuarded: false, reasonAr: `درجة الصحة (${score}%) دون العتبة (${minHealth}%).` };
  }
  return { eligible: true, warmingGuarded: false, reasonAr: 'مؤهل للإنتاج بعد استيفاء التسخين والصحة.' };
}

// B4: Telegram DC1–DC5 locations & 3-state Geo-Match evaluator
export interface TelegramDcLocation {
  dcId: number;
  city: string;
  countryCode: string;
  countryAr: string;
  continent: 'NA' | 'EU' | 'AS' | 'SA' | 'AF' | 'OC';
  continentAr: string;
}

export const TELEGRAM_DC_LOCATIONS: Record<number, TelegramDcLocation> = {
  1: { dcId: 1, city: 'Miami', countryCode: 'US', countryAr: 'الولايات المتحدة', continent: 'NA', continentAr: 'أمريكا الشمالية' },
  2: { dcId: 2, city: 'Amsterdam', countryCode: 'NL', countryAr: 'هولندا', continent: 'EU', continentAr: 'أوروبا' },
  3: { dcId: 3, city: 'Miami', countryCode: 'US', countryAr: 'الولايات المتحدة', continent: 'NA', continentAr: 'أمريكا الشمالية' },
  4: { dcId: 4, city: 'Amsterdam', countryCode: 'NL', countryAr: 'هولندا', continent: 'EU', continentAr: 'أوروبا' },
  5: { dcId: 5, city: 'Singapore', countryCode: 'SG', countryAr: 'سنغافورة', continent: 'AS', continentAr: 'آسيا' },
};

const COUNTRY_CONTINENT_MAP: Record<string, 'NA' | 'EU' | 'AS' | 'SA' | 'AF' | 'OC'> = {
  US: 'NA', CA: 'NA', MX: 'NA',
  NL: 'EU', DE: 'EU', GB: 'EU', UK: 'EU', FR: 'EU', IT: 'EU', ES: 'EU', PL: 'EU', SE: 'EU', FI: 'EU', NO: 'EU',
  CH: 'EU', AT: 'EU', BE: 'EU', CZ: 'EU', RO: 'EU', UA: 'EU', RU: 'EU', IE: 'EU', PT: 'EU', GR: 'EU', HU: 'EU',
  SG: 'AS', JP: 'AS', KR: 'AS', IN: 'AS', HK: 'AS', TW: 'AS', TH: 'AS', VN: 'AS', ID: 'AS', MY: 'AS', PH: 'AS',
  AE: 'AS', SA: 'AS', QA: 'AS', KW: 'AS', BH: 'AS', OM: 'AS', JO: 'AS', LB: 'AS', IQ: 'AS', SY: 'AS', TR: 'AS',
  EG: 'AF', MA: 'AF', DZ: 'AF', TN: 'AF', LY: 'AF', NG: 'AF', ZA: 'AF', KE: 'AF', SD: 'AF',
  BR: 'SA', AR: 'SA', CL: 'SA', CO: 'SA',
  AU: 'OC', NZ: 'OC',
};

function normalizeCountryCode(raw?: string | null): string {
  if (!raw) return '';
  const up = raw.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(up)) return up === 'UK' ? 'GB' : up;
  const aliases: Array<[RegExp, string]> = [
    [/UNITED STATES|USA|AMERICA|أمريكا|الولايات المتحدة/, 'US'],
    [/CANADA|كندا/, 'CA'],
    [/NETHERLANDS|HOLLAND|AMSTERDAM|هولندا/, 'NL'],
    [/GERMANY|FRANKFURT|BERLIN|ألمانيا/, 'DE'],
    [/UNITED KINGDOM|BRITAIN|LONDON|ENGLAND|بريطانيا/, 'GB'],
    [/FRANCE|PARIS|فرنسا/, 'FR'],
    [/SINGAPORE|سنغافورة/, 'SG'],
    [/SAUDI|السعودية/, 'SA'],
    [/EMIRATES|DUBAI|UAE|الإمارات/, 'AE'],
    [/EGYPT|مصر/, 'EG'],
    [/TURKEY|تركيا/, 'TR'],
    [/RUSSIA|روسيا/, 'RU'],
    [/UKRAINE|أوكرانيا/, 'UA'],
    [/POLAND|بولندا/, 'PL'],
    [/SPAIN|إسبانيا/, 'ES'],
    [/ITALY|إيطاليا/, 'IT'],
    [/INDIA|الهند/, 'IN'],
    [/JAPAN|اليابان/, 'JP'],
  ];
  for (const [re, code] of aliases) {
    if (re.test(up)) return code;
  }
  return '';
}

export type DcGeoMatchStatus = 'match' | 'same_continent' | 'mismatch' | 'unknown';

export interface DcGeoMatchResult {
  status: DcGeoMatchStatus;
  dcId: number | null;
  dcLocation: TelegramDcLocation | null;
  proxyCountryCode: string | null;
  labelAr: string;
  recommendationAr: string;
  badgeClass: string;
  icon: '✅' | '⚠️' | '🔴' | 'ℹ️';
}

export function evaluateDcProxyGeoMatch(
  dcId: number | null | undefined,
  proxyCountryOrLabel?: string | null,
  residentialProxyMode?: boolean
): DcGeoMatchResult {
  const dcLoc = dcId && TELEGRAM_DC_LOCATIONS[dcId] ? TELEGRAM_DC_LOCATIONS[dcId] : null;
  if (!dcLoc) {
    return {
      status: 'unknown',
      dcId: dcId ?? null,
      dcLocation: null,
      proxyCountryCode: null,
      labelAr: 'بيانات DC غير محددة بعد',
      recommendationAr: 'افتح البطاقة مع جلسة متصلة لاكتشاف مركز البيانات تلقائياً.',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      icon: 'ℹ️',
    };
  }
  if (residentialProxyMode) {
    return {
      status: 'match',
      dcId: dcLoc.dcId,
      dcLocation: dcLoc,
      proxyCountryCode: 'RES',
      labelAr: 'اتصال منزلي مباشر',
      recommendationAr: `الحساب متصل مباشرة بـ DC${dcLoc.dcId} (${dcLoc.city}).`,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: '✅',
    };
  }
  const proxyCode = normalizeCountryCode(proxyCountryOrLabel);
  if (!proxyCode) {
    return {
      status: 'unknown',
      dcId: dcLoc.dcId,
      dcLocation: dcLoc,
      proxyCountryCode: null,
      labelAr: 'دولة البروكسي غير معروفة',
      recommendationAr: `يُفضّل ربط بروكسي في ${dcLoc.countryAr} أو ${dcLoc.continentAr} لـ DC${dcLoc.dcId}.`,
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
      icon: 'ℹ️',
    };
  }
  if (proxyCode === dcLoc.countryCode) {
    return {
      status: 'match',
      dcId: dcLoc.dcId,
      dcLocation: dcLoc,
      proxyCountryCode: proxyCode,
      labelAr: 'تطابق تام',
      recommendationAr: `موقع البروكسي (${proxyCode}) يطابق دولة مركز البيانات DC${dcLoc.dcId} (${dcLoc.city}).`,
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: '✅',
    };
  }
  const proxyContinent = COUNTRY_CONTINENT_MAP[proxyCode];
  if (proxyContinent && proxyContinent === dcLoc.continent) {
    return {
      status: 'same_continent',
      dcId: dcLoc.dcId,
      dcLocation: dcLoc,
      proxyCountryCode: proxyCode,
      labelAr: 'نفس القارة',
      recommendationAr: `البروكسي (${proxyCode}) في نفس قارة DC${dcLoc.dcId} (${dcLoc.continentAr}) — مقبول مع زمن استجابة منخفض.`,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: '⚠️',
    };
  }
  return {
    status: 'mismatch',
    dcId: dcLoc.dcId,
    dcLocation: dcLoc,
    proxyCountryCode: proxyCode,
    labelAr: 'تعارض جغرافي',
    recommendationAr: `البروكسي (${proxyCode}) بعيد عن DC${dcLoc.dcId} (${dcLoc.city}, ${dcLoc.continentAr}) — يُوصى بتغيير البروكسي لتقليل المخاطرة.`,
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    icon: '🔴',
  };
}

export function evaluateFloodWaitOutcome(params: {
  waitSeconds: number;
  previousEvents24h: number;
  lastFloodAtIso?: string | null;
  nowMs?: number;
  exitThresholdHours?: number;
  pauseCount24h?: number;
}): {
  nextState: 'FloodWait' | 'Frozen';
  events24h: number;
  shouldExitOperation: boolean;
  shouldPauseAccount: boolean;
  quarantineAllowed: false;
  reasonAr: string;
} {
  const now = params.nowMs ?? Date.now();
  const exitHours = params.exitThresholdHours ?? 6;
  const pauseCap = params.pauseCount24h ?? 3;
  const within24h =
    params.lastFloodAtIso && Number.isFinite(Date.parse(params.lastFloodAtIso))
      ? now - Date.parse(params.lastFloodAtIso) <= 24 * 60 * 60 * 1000
      : false;
  const events24h = (within24h ? params.previousEvents24h : 0) + 1;
  const exceedsHours = params.waitSeconds > exitHours * 3600;
  const shouldPauseAccount = events24h >= pauseCap;

  if (shouldPauseAccount) {
    return {
      nextState: 'Frozen',
      events24h,
      shouldExitOperation: true,
      shouldPauseAccount: true,
      quarantineAllowed: false,
      reasonAr: `إيقاف الحساب مؤقتاً بعد ${events24h} حالات FloodWait خلال 24 ساعة (دون إرسال للحجر).`,
    };
  }
  if (exceedsHours) {
    return {
      nextState: 'FloodWait',
      events24h,
      shouldExitOperation: true,
      shouldPauseAccount: false,
      quarantineAllowed: false,
      reasonAr: `إخراج الحساب مؤقتاً من التشغيل لتجاوز FloodWait أكثر من ${exitHours} ساعات (${Math.round(params.waitSeconds / 3600)}س).`,
    };
  }
  return {
    nextState: 'FloodWait',
    events24h,
    shouldExitOperation: false,
    shouldPauseAccount: false,
    quarantineAllowed: false,
    reasonAr: `تهدئة مؤقتة FloodWait لمدة ${params.waitSeconds} ثانية (دون إرسال للحجر).`,
  };
}

export type OverviewCounterFilter =
  | 'all'
  | 'active'
  | 'running'
  | 'warming'
  | 'quarantined'
  | 'spam_restricted'
  | 'frozen'
  | 'invalid'
  | 'needs_reauth';

export interface AccountAdvancedFilterOptions {
  counterFilter: OverviewCounterFilter;
  folderId: number | 'all';
  poolId: string | 'all';
  tag: string | 'all';
  role: AccountRole | 'all';
  proxyId: string | 'all' | 'none';
  countryCode: string;
  premiumOnly: boolean;
  minAgeDays: number | null;
  maxAgeDays: number | null;
  query: string;
  sortBy:
    | 'joinedPanelAt'
    | 'healthScore'
    | 'riskScore'
    | 'sessionAgeDays'
    | 'displayName'
    | 'lastProfileEditAt';
  sortDir: 'asc' | 'desc';
}

export const DEFAULT_ACCOUNT_FILTERS: AccountAdvancedFilterOptions = {
  counterFilter: 'all',
  folderId: 'all',
  poolId: 'all',
  tag: 'all',
  role: 'all',
  proxyId: 'all',
  countryCode: 'all',
  premiumOnly: false,
  minAgeDays: null,
  maxAgeDays: null,
  query: '',
  sortBy: 'joinedPanelAt',
  sortDir: 'desc',
};

export function matchesCounterFilter(acc: TelegramAccount, filter: OverviewCounterFilter): boolean {
  if (acc.isArchived) return false;
  switch (filter) {
    case 'all':
      return true;
    case 'active':
      return acc.state === 'Active' && !acc.isDisabled;
    case 'running':
      return Boolean(acc.currentModule);
    case 'warming':
      return acc.state === 'Warming';
    case 'quarantined':
      return acc.state === 'Quarantined';
    case 'spam_restricted':
      return acc.state === 'PeerFlood' || acc.state === 'FloodWait';
    case 'frozen':
      return acc.state === 'Frozen' || Boolean(acc.isDisabled);
    case 'invalid':
      return acc.state === 'Banned' || acc.state === 'Proxy Dead' || acc.silentCheckStatus === 'banned';
    case 'needs_reauth':
      return acc.state === 'Session Revoked' || (acc.unknownSessionsCount ?? 0) > 0;
    default:
      return true;
  }
}

export function computeOverviewCounters(accounts: TelegramAccount[]) {
  const nonArchived = accounts.filter((a) => !a.isArchived);
  const total = nonArchived.length;
  const premiumCount = nonArchived.filter((a) => a.isPremium).length;
  const avgAgeDays =
    total > 0 ? Math.round(nonArchived.reduce((s, a) => s + (a.sessionAgeDays || 0), 0) / total) : 0;
  const avgRiskScore =
    total > 0
      ? Math.round(
          nonArchived.reduce((s, a) => s + (a.riskScore ?? 100 - (a.healthScore ?? a.trustScore ?? 50)), 0) / total
        )
      : 0;

  return {
    total,
    premiumCount,
    avgAgeDays,
    avgRiskScore,
    active: nonArchived.filter((a) => matchesCounterFilter(a, 'active')).length,
    running: nonArchived.filter((a) => matchesCounterFilter(a, 'running')).length,
    warming: nonArchived.filter((a) => matchesCounterFilter(a, 'warming')).length,
    quarantined: nonArchived.filter((a) => matchesCounterFilter(a, 'quarantined')).length,
    spam_restricted: nonArchived.filter((a) => matchesCounterFilter(a, 'spam_restricted')).length,
    frozen: nonArchived.filter((a) => matchesCounterFilter(a, 'frozen')).length,
    invalid: nonArchived.filter((a) => matchesCounterFilter(a, 'invalid')).length,
    needs_reauth: nonArchived.filter((a) => matchesCounterFilter(a, 'needs_reauth')).length,
  };
}

export function filterAndSortAccounts(
  accounts: TelegramAccount[],
  opts: Partial<AccountAdvancedFilterOptions>
): TelegramAccount[] {
  const f: AccountAdvancedFilterOptions = { ...DEFAULT_ACCOUNT_FILTERS, ...opts };
  const q = f.query.trim().toLowerCase();

  const filtered = accounts.filter((acc) => {
    const viewingArchiveFolder = f.folderId === 2 && f.counterFilter === 'all';
    if (!viewingArchiveFolder && !matchesCounterFilter(acc, f.counterFilter)) return false;
    if (f.folderId !== 'all' && (acc.folderId ?? 1) !== f.folderId) return false;
    if (f.poolId !== 'all' && (acc.poolId || '') !== f.poolId) return false;
    if (f.tag !== 'all' && !(acc.tags ?? []).includes(f.tag)) return false;
    if (f.role !== 'all' && (acc.role || 'worker') !== f.role) return false;
    if (f.proxyId === 'none' && acc.proxyId !== null) return false;
    if (f.proxyId !== 'all' && f.proxyId !== 'none' && acc.proxyId !== f.proxyId) return false;

    const accCountry = acc.phoneCountryCode || extractPhoneCountryCode(acc.phone);
    if (f.countryCode && f.countryCode !== 'all' && accCountry !== f.countryCode) return false;
    if (f.premiumOnly && !acc.isPremium) return false;
    if (f.minAgeDays !== null && acc.sessionAgeDays < f.minAgeDays) return false;
    if (f.maxAgeDays !== null && acc.sessionAgeDays > f.maxAgeDays) return false;

    if (q) {
      const hay = [
        acc.displayName,
        acc.phone,
        acc.username,
        acc.state,
        acc.role || 'worker',
        ...(acc.tags ?? []),
        acc.spamBotSummary,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = f.sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    switch (f.sortBy) {
      case 'healthScore': {
        const ha = a.healthScore ?? a.trustScore;
        const hb = b.healthScore ?? b.trustScore;
        return (ha - hb) * dir;
      }
      case 'riskScore': {
        const ra = a.riskScore ?? 100 - (a.healthScore ?? a.trustScore);
        const rb = b.riskScore ?? 100 - (b.healthScore ?? b.trustScore);
        return (ra - rb) * dir;
      }
      case 'sessionAgeDays':
        return (a.sessionAgeDays - b.sessionAgeDays) * dir;
      case 'displayName':
        return a.displayName.localeCompare(b.displayName, 'ar') * dir;
      case 'lastProfileEditAt':
        return ((a.lastProfileEditAt || '').localeCompare(b.lastProfileEditAt || '')) * dir;
      case 'joinedPanelAt':
      default:
        return ((a.joinedPanelAt || a.lastCheckedAt || '').localeCompare(b.joinedPanelAt || b.lastCheckedAt || '')) * dir;
    }
  });
}

export function validateTelegramBio(bio: string): { valid: boolean; reason?: string } {
  const len = [...bio.trim()].length;
  if (len > 70) {
    return { valid: false, reason: `النبذة التعريفية تتجاوز حد تيليغرام (70 حرفاً) — الطول الحالي ${len} حرفاً.` };
  }
  return { valid: true };
}

export function validateTelegramUsername(username: string): { valid: boolean; clean: string; reason?: string } {
  const clean = username.trim().replace(/^@/, '');
  if (!clean) return { valid: true, clean: '' };
  if (!/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(clean)) {
    return {
      valid: false,
      clean,
      reason: 'اسم المستخدم يجب أن يبدأ بحرف إنجليزي ويتكون من 5 إلى 32 حرفاً أو رقماً أو شرطة سفلية.',
    };
  }
  return { valid: true, clean };
}

export interface BatchAccountImportRow {
  lineNumber: number;
  phone?: string;
  sessionString: string;
  format: TelegramAccount['sessionFormat'];
  twoFaPassword?: string;
  displayName?: string;
  username?: string;
  bio?: string;
  rawMeta?: Record<string, unknown>;
}

export function parseBatchAccountImportPayload(rawText: string): {
  entries: BatchAccountImportRow[];
  errors: Array<{ lineNumber: number; reason: string }>;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { entries: [], errors: [{ lineNumber: 1, reason: 'المحتوى فارغ.' }] };
  }

  const entries: BatchAccountImportRow[] = [];
  const errors: Array<{ lineNumber: number; reason: string }> = [];

  // JSON array or single JSON object
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      items.forEach((item, idx) => {
        if (!item || typeof item !== 'object') {
          errors.push({ lineNumber: idx + 1, reason: 'عنصر JSON غير صالح.' });
          return;
        }
        const obj = item as Record<string, unknown>;
        const sessionString = String(
          obj.sessionString ?? obj.session ?? obj.string_session ?? obj.auth_key ?? ''
        ).trim();
        const phone = obj.phone ? String(obj.phone).trim() : undefined;
        if (!sessionString && !obj.auth_key_hex) {
          errors.push({ lineNumber: idx + 1, reason: 'لا يوجد نص جلسة (sessionString/session) في العنصر.' });
          return;
        }
        const effectiveSession = sessionString || JSON.stringify(obj);
        const fmtRaw = String(obj.format ?? obj.sessionFormat ?? 'StringSession');
        const format: TelegramAccount['sessionFormat'] =
          fmtRaw === 'Telethon' || fmtRaw === 'Pyrogram' || fmtRaw === 'JSON' || fmtRaw === 'TData'
            ? fmtRaw
            : 'StringSession';
        entries.push({
          lineNumber: idx + 1,
          phone,
          sessionString: effectiveSession,
          format,
          twoFaPassword: obj.twoFaPassword ? String(obj.twoFaPassword) : obj.password2fa ? String(obj.password2fa) : undefined,
          displayName: obj.displayName ? String(obj.displayName) : obj.name ? String(obj.name) : undefined,
          username: obj.username ? String(obj.username) : undefined,
          bio: obj.bio ? String(obj.bio) : undefined,
          rawMeta: obj,
        });
      });
      return { entries, errors };
    } catch {
      // fall through to line-by-line parser
    }
  }

  // CSV / TSV / Pipe-delimited / line-by-line StringSession
  const lines = trimmed.split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;
    if (idx === 0 && line.toLowerCase().includes('session') && line.toLowerCase().includes('phone')) {
      return; // skip CSV header
    }
    const parts = line.split(/[,\t|;]+/).map((p) => p.trim());
    if (parts.length === 1) {
      if (parts[0].length < 20) {
        errors.push({ lineNumber: idx + 1, reason: 'السطر أقصر من نص جلسة صالح.' });
        return;
      }
      entries.push({
        lineNumber: idx + 1,
        sessionString: parts[0],
        format: 'StringSession',
      });
    } else {
      // Support: phone,sessionString,2faPassword,displayName OR sessionString,phone,2faPassword
      const firstIsPhone = /^\+?\d{7,16}$/.test(parts[0]);
      const phone = firstIsPhone ? parts[0] : /^\+?\d{7,16}$/.test(parts[1]) ? parts[1] : undefined;
      const sessionString = firstIsPhone ? parts[1] : parts[0];
      if (!sessionString || sessionString.length < 20) {
        errors.push({ lineNumber: idx + 1, reason: 'نص الجلسة مفقود أو غير مكتمل.' });
        return;
      }
      entries.push({
        lineNumber: idx + 1,
        phone,
        sessionString,
        format: 'StringSession',
        twoFaPassword: parts[2] || undefined,
        displayName: parts[3] || undefined,
      });
    }
  });

  return { entries, errors };
}

export interface ErrorDictionaryEntry {
  code: string;
  titleAr: string;
  severity: 'info' | 'warning' | 'critical';
  meaningAr: string;
  autoActionAr: string;
  operatorRecommendationAr: string;
}

export const ACCOUNTS_ERROR_DICTIONARY: ErrorDictionaryEntry[] = [
  {
    code: 'FLOOD_WAIT',
    titleAr: 'انتظار إجباري مؤقت (FloodWait)',
    severity: 'warning',
    meaningAr: 'تجاوز الحساب معدل الطلبات السريع المسموح به من خوادم تيليغرام.',
    autoActionAr:
      'يُفرض مؤقت انتظار؛ إذا تجاوز 6 ساعات يخرج الحساب مؤقتاً من التشغيل، وعند تكراره 3 مرات خلال 24 ساعة يُوقف الحساب دون إرساله للحجر.',
    operatorRecommendationAr: 'أبطئ فواصل التأخير وفعّل التدوير الموزون أو زِد عدد الحسابات العاملة.',
  },
  {
    code: 'PEER_FLOOD',
    titleAr: 'تقييد الرسائل المزعجة (PeerFlood)',
    severity: 'critical',
    meaningAr: 'صنّف تيليغرام نشاط الحساب (DM أو دعوات) كإزعاج وقيّد التواصل مع الغرباء.',
    autoActionAr: 'نقل تلقائي إلى الحجر الصحي 72 ساعة وخصم من مستوى الثقة.',
    operatorRecommendationAr: 'افحص الحساب عبر @SpamBot، أرسل التماساً رسمياً، وأعده للتسخين المتدرج بعد انتهاء القيد.',
  },
  {
    code: 'USER_PRIVACY_RESTRICTED',
    titleAr: 'قيود خصوصية المستخدم',
    severity: 'info',
    meaningAr: 'المستخدم الهدف يمنع إضافته للمجموعات عبر إعدادات الخصوصية.',
    autoActionAr: 'تخطي الإضافة وتحويل الهدف إلى طابور البدائل (DM Fallback) إن أمكن.',
    operatorRecommendationAr: 'استخدم حملات المراسلة الخاصة بدلاً من الإضافة المباشرة لهذه الشريحة.',
  },
  {
    code: 'AUTH_KEY_UNREGISTERED',
    titleAr: 'مفتاح الجلسة ملغى (Auth Key Unregistered)',
    severity: 'critical',
    meaningAr: 'تم إنهاء الجلسة من جهاز آخر أو سحبتها تيليغرام لانتهاء الصلاحية.',
    autoActionAr: 'تغيير حالة الحساب إلى Session Revoked وإصدار تنبيه أمني.',
    operatorRecommendationAr: 'أعد التوثيق برقم الهاتف أو QR واستبعد الجلسة التالفة من الحملات.',
  },
  {
    code: 'SESSION_REVOKED',
    titleAr: 'جلسة مسحوبة (Session Revoked)',
    severity: 'critical',
    meaningAr: 'أنهى مالك الحساب هذه الجلسة يدوياً من تطبيق تيليغرام.',
    autoActionAr: 'إيقاف فوري للجلسة ونقلها إلى حالة يحتاج إعادة توثيق.',
    operatorRecommendationAr: 'استخدم معالج إعادة التوثيق (Re-Auth) لإنشاء جلسة جديدة.',
  },
  {
    code: 'PHONE_NUMBER_BANNED',
    titleAr: 'رقم الهاتف محظور (Banned)',
    severity: 'critical',
    meaningAr: 'تم حظر الحساب نهائياً من قبل أنظمة مكافحة السباَم في تيليغرام.',
    autoActionAr: 'تعطيل تلقائي فوري ونقل إلى مجلد الحظر الدائم وتصفير الثقة.',
    operatorRecommendationAr: 'استبدل البروكسي وبصمة الجهاز قبل ربط أي رقم جديد.',
  },
  {
    code: 'FROZEN',
    titleAr: 'حساب مجمد مؤقتاً (Frozen)',
    severity: 'critical',
    meaningAr: 'الحساب مقيّد كلياً من تيليغرام أو موقوف لتكرار مخالفات FloodWait.',
    autoActionAr: 'تعليق التشغيل وحفظ تاريخ الفك المتوقع إن وُجد.',
    operatorRecommendationAr: 'تحقق من تجميد الحساب عبر الفاحص وانتظر تاريخ الفك المحدد.',
  },
  {
    code: 'PROXY_DEAD',
    titleAr: 'فشل اتصال البروكسي',
    severity: 'warning',
    meaningAr: 'تعذر الوصول إلى عقدة البروكسي المربوطة أو انتهت مهلة المصافحة.',
    autoActionAr: 'تبديل تلقائي لأقرب بروكسي سليم إن كان الاستبدال التلقائي مفعلاً، وإلا تعليق مؤقت.',
    operatorRecommendationAr: 'افحص البروكسيات في مركز البروكسيات أو فعّل وضع البروكسي المنزلي.',
  },
  {
    code: 'SESSION_PASSWORD_NEEDED',
    titleAr: 'مطلوب كلمة مرور التحقق بخطوتين (2FA)',
    severity: 'info',
    meaningAr: 'الحساب محمي بكلمة مرور سحابية مطلوبة لإتمام تسجيل الدخول.',
    autoActionAr: 'تحويل نموذج الدخول إلى خطوة إدخال كلمة مرور 2FA.',
    operatorRecommendationAr: 'أدخل كلمة المرور واحفظها مشفرة في خزينة كلمات المرور.',
  },
  {
    code: 'USERNAME_OCCUPIED',
    titleAr: 'اسم المستخدم محجوز',
    severity: 'info',
    meaningAr: 'المعرف العام (@username) مستخدم بالفعل من حساب أو قناة أخرى.',
    autoActionAr: 'إلغاء تحديث المعرف مع الإبقاء على باقي تعديلات الملف الشخصي.',
    operatorRecommendationAr: 'اختر معرفاً فريداً أو أضف لاحقة رقمية.',
  },
];

// ==========================================
// Profile Safety, Username Generator, SpamBot Classification, Geo Proxy Match & Analytics
// ==========================================

const RESERVED_IMPERSONATION_TOKENS = [
  'telegram',
  'spambot',
  'support',
  'official',
  'verify',
  'verified',
  'admin',
  'moderator',
  'helpdesk',
  'security',
  'تيليغرام',
  'تيلجرام',
  'الدعم الرسمي',
  'الدعم الفني',
  'إدارة المنصة',
  'حساب رسمي',
  'التحقق الرسمي',
];

export function validateProfileSafety(input: {
  firstName?: string;
  lastName?: string;
  username?: string;
  bio?: string;
}): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (input.bio !== undefined) {
    const bioRes = validateTelegramBio(input.bio);
    if (!bioRes.valid && bioRes.reason) {
      errors.push(bioRes.reason);
    }
  }
  if (input.username !== undefined && input.username.trim()) {
    const userRes = validateTelegramUsername(input.username);
    if (!userRes.valid && userRes.reason) {
      errors.push(userRes.reason);
    }
  }

  const combined = `${input.firstName || ''} ${input.lastName || ''} ${input.username || ''} ${input.bio || ''}`.toLowerCase();
  for (const token of RESERVED_IMPERSONATION_TOKENS) {
    const isAscii = /^[a-z0-9\s]+$/i.test(token);
    const hit = isAscii
      ? new RegExp(`(^|[\\s_\\-.@/])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s_\\-.@/])`, 'i').test(combined)
      : combined.includes(token);
    if (hit) {
      errors.push(`يُمنع انتحال الصفات الرسمية أو استخدام الكلمة المحجوزة "${token}" في بيانات الهوية.`);
      break;
    }
  }

  if (input.firstName && input.firstName.trim().length > 64) {
    errors.push('الاسم الأول يتجاوز 64 حرفاً.');
  }
  if (input.lastName && input.lastName.trim().length > 64) {
    errors.push('الاسم الأخير يتجاوز 64 حرفاً.');
  }
  if (/https?:\/\/t\.me\/\+/i.test(input.bio || '')) {
    warnings.push('إضافة روابط دعوة مباشرة في النبذة قد يزيد حساسية فلاتر السباَم.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function applyAutomationDisclosure(bio: string, enabled: boolean, tag = '[حساب آلي]'): string {
  const cleanBio = bio.trim();
  if (!enabled) return cleanBio.slice(0, 70);
  if (cleanBio.includes(tag) || cleanBio.toLowerCase().includes('[automated]')) {
    return cleanBio.slice(0, 70);
  }
  const sep = cleanBio ? ' ' : '';
  const maxContentLen = Math.max(0, 70 - tag.length - sep.length);
  const clipped = [...cleanBio].slice(0, maxContentLen).join('').trim();
  return clipped ? `${clipped}${sep}${tag}` : tag;
}

const ARABIC_TO_LATIN_MAP: Record<string, string> = {
  أ: 'a', إ: 'i', آ: 'a', ا: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh',
  د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z',
  ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 'a',
  و: 'w', ؤ: 'w', ي: 'y', ى: 'a', ئ: 'y', ء: '',
};

function transliterateSlug(raw: string): string {
  let out = '';
  for (const ch of raw.toLowerCase()) {
    if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (ch === ' ' || ch === '_' || ch === '-') {
      out += '_';
    } else if (ARABIC_TO_LATIN_MAP[ch] !== undefined) {
      out += ARABIC_TO_LATIN_MAP[ch];
    }
  }
  return out.replace(/_+/g, '_').replace(/^_+|_+$/g, '');
}

export function generateUniqueUsername(
  firstName: string,
  lastName: string,
  existingUsernames: string[],
  seed = 101
): string {
  const used = new Set(existingUsernames.map((u) => u.trim().replace(/^@/, '').toLowerCase()).filter(Boolean));
  let base = transliterateSlug(`${firstName}_${lastName}`);
  if (!base || !/^[a-z]/.test(base)) {
    base = `ops_${base || 'user'}`;
  }
  base = base.slice(0, 22).replace(/_+$/g, '');
  if (base.length < 4) base = `${base}_acct`;

  let counter = Math.max(10, seed % 10000);
  for (let i = 0; i < 500; i++) {
    const candidate = `${base}_${counter + i}`.slice(0, 32);
    if (/^[a-z][a-z0-9_]{4,31}$/.test(candidate) && !used.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${base.slice(0, 20)}_${Date.now().toString(36).slice(-6)}`;
}

export function classifySpamBotRestriction(
  summary: string,
  state?: TelegramAccount['state'],
  unfreezeDate?: string | null
): SpamBotClassification {
  const s = (summary || '').toLowerCase();
  if (
    state === 'Banned' ||
    s.includes('banned') ||
    s.includes('permanently') ||
    s.includes('حظر دائم') ||
    s.includes('deactivated')
  ) {
    return {
      category: 'permanent',
      labelAr: 'حظر أو تقييد دائم',
      canAppeal: false,
      recommendedActionAr: 'نقل لمجلد الحظر الدائم واستبدال الجلسة أو البروكسي قبل إعادة أي نشاط.',
      unfreezeDate: unfreezeDate ?? null,
    };
  }
  if (
    s.includes('geo') ||
    s.includes('country') ||
    s.includes('region') ||
    s.includes('some countries') ||
    s.includes('جغرافي')
  ) {
    return {
      category: 'geo',
      labelAr: 'تقييد جغرافي أو رقمي',
      canAppeal: true,
      recommendedActionAr: 'ربط بروكسي مطابق لدولة الرقم وإرسال التماس عبر @SpamBot.',
      unfreezeDate: unfreezeDate ?? null,
    };
  }
  if (state === 'PeerFlood' || state === 'Quarantined' || s.includes('peer_flood') || s.includes('spam')) {
    return {
      category: 'peer_flood',
      labelAr: 'تقييد سبام (PeerFlood)',
      canAppeal: true,
      recommendedActionAr: 'إبقاء الحساب في الحجر 72 ساعة مع إرسال التماس @SpamBot وخفض وتيرة التواصل.',
      unfreezeDate: unfreezeDate ?? null,
    };
  }
  if (
    state === 'FloodWait' ||
    state === 'Frozen' ||
    Boolean(unfreezeDate) ||
    s.includes('limited until') ||
    s.includes('flood') ||
    s.includes('مؤقت') ||
    s.includes('utc')
  ) {
    return {
      category: 'temporary',
      labelAr: 'تقييد مؤقت بتاريخ فك محدد',
      canAppeal: true,
      recommendedActionAr: 'الانتظار حتى انتهاء المؤقت أو تقديم التماس توضيحي لـ @SpamBot.',
      unfreezeDate: unfreezeDate ?? null,
    };
  }
  return {
    category: 'free',
    labelAr: 'حساب نظيف بدون قيود',
    canAppeal: false,
    recommendedActionAr: 'الحساب سليم وجاهز للعمل ضمن الميزانية اليومية الآمنة.',
    unfreezeDate: null,
  };
}

const DIAL_TO_ISO_COUNTRY: Record<string, string[]> = {
  '+966': ['sa', 'saudi', 'saudi arabia', 'ksa'],
  '+971': ['ae', 'uae', 'emirates', 'united arab emirates'],
  '+965': ['kw', 'kuwait'],
  '+974': ['qa', 'qatar'],
  '+973': ['bh', 'bahrain'],
  '+968': ['om', 'oman'],
  '+962': ['jo', 'jordan'],
  '+20': ['eg', 'egypt'],
  '+90': ['tr', 'turkey'],
  '+44': ['gb', 'uk', 'britain', 'united kingdom'],
  '+1': ['us', 'usa', 'united states', 'ca', 'canada'],
  '+49': ['de', 'germany'],
  '+33': ['fr', 'france'],
  '+62': ['id', 'indonesia'],
  '+380': ['ua', 'ukraine'],
  '+7': ['ru', 'kz', 'russia'],
};

export function doesProxyMatchAccountCountry(phone: string, proxyCountry?: string | null): boolean {
  if (!proxyCountry) return false;
  const dial = extractPhoneCountryCode(phone);
  if (!dial) return false;
  const targets = DIAL_TO_ISO_COUNTRY[dial] ?? [];
  const norm = proxyCountry.trim().toLowerCase();
  // Match exact code or whole token/alias rather than raw substring (avoids Russia matching 'us')
  const tokens = norm.split(/[\s,/\-()_]+/).filter(Boolean);
  return targets.some((t) => {
    const clean = t.toLowerCase();
    if (clean.length <= 2) {
      return norm === clean || tokens.includes(clean);
    }
    return norm === clean || tokens.includes(clean) || norm.includes(clean);
  });
}

export function pickBestGeoMatchedProxy(
  accountPhone: string,
  proxies: ProxyNode[],
  accountCountsByProxy: Record<string, number> = {},
  excludeProxyId?: string | null,
  options?: { maxAccountsPerProxy?: number; allowHttp?: boolean; nowMs?: number }
): ProxyNode | null {
  const nowMs = options?.nowMs ?? Date.now();
  const maxCap = options?.maxAccountsPerProxy;
  const onlineCandidates = proxies.filter((p) => {
    if (excludeProxyId && p.id === excludeProxyId) return false;
    if (p.status !== 'online' && p.status !== 'standby') return false;
    if (!options?.allowHttp && p.protocol === 'HTTP') return false;
    if (p.disabled || p.quarantineReason) return false;
    if (p.expiresAt) {
      const exp = Date.parse(p.expiresAt);
      if (Number.isFinite(exp) && exp <= nowMs) return false;
    }
    if (typeof maxCap === 'number' && maxCap > 0) {
      const load = accountCountsByProxy[p.id] ?? p.assignedAccountCount ?? 0;
      if (load >= maxCap) return false;
    }
    return true;
  });
  if (onlineCandidates.length === 0) return null;

  const sorted = [...onlineCandidates].sort((a, b) => {
    const aGeo = doesProxyMatchAccountCountry(accountPhone, a.country) ? 0 : 1;
    const bGeo = doesProxyMatchAccountCountry(accountPhone, b.country) ? 0 : 1;
    if (aGeo !== bGeo) return aGeo - bGeo;

    const aLoad = accountCountsByProxy[a.id] ?? a.assignedAccountCount ?? 0;
    const bLoad = accountCountsByProxy[b.id] ?? b.assignedAccountCount ?? 0;
    if (aLoad !== bLoad) return aLoad - bLoad;

    return (a.latencyMs || 999) - (b.latencyMs || 999);
  });

  return sorted[0] ?? null;
}

export function classifyArchiveFileEntries(
  files: Array<{ path: string; sizeBytes: number }>
): {
  sessionFiles: string[];
  jsonFiles: string[];
  textOrCsvFiles: string[];
  tdataRoots: string[];
  totalSizeBytes: number;
} {
  const sessionFiles: string[] = [];
  const jsonFiles: string[] = [];
  const textOrCsvFiles: string[] = [];
  const tdataSet = new Set<string>();
  let totalSizeBytes = 0;

  for (const f of files) {
    totalSizeBytes += Math.max(0, f.sizeBytes || 0);
    const norm = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = norm.toLowerCase();
    if (!norm || lower.endsWith('/')) continue;

    if (lower.endsWith('.session')) {
      sessionFiles.push(norm);
    } else if (lower.endsWith('.json')) {
      jsonFiles.push(norm);
    } else if (lower.endsWith('.txt') || lower.endsWith('.csv')) {
      textOrCsvFiles.push(norm);
    }

    if (
      lower.includes('key_datas') ||
      lower.includes('key_data') ||
      /\/d877f783d5d3ef8c/i.test(lower) ||
      /(^|\/)tdata\//i.test(lower)
    ) {
      const idx = lower.indexOf('tdata/');
      const root =
        idx >= 0
          ? norm.slice(0, idx + 'tdata'.length)
          : norm.includes('/')
          ? norm.slice(0, norm.lastIndexOf('/'))
          : 'tdata-root';
      tdataSet.add(root || 'tdata-root');
    }
  }

  return {
    sessionFiles,
    jsonFiles,
    textOrCsvFiles,
    tdataRoots: Array.from(tdataSet),
    totalSizeBytes,
  };
}

export function computeAccountsAnalyticsSummary(
  accounts: TelegramAccount[],
  proxies: ProxyNode[],
  logs: SystemEventLog[] = []
): AccountsAnalyticsSummary {
  const total = accounts.length;
  const activeCount = accounts.filter((a) => a.state === 'Active' && !a.isDisabled && !a.isArchived).length;
  const lossCount = accounts.filter(
    (a) => a.state === 'Banned' || a.state === 'Frozen' || a.state === 'Session Revoked'
  ).length;
  const warmingCount = accounts.filter((a) => a.state === 'Warming').length;
  const quarantinedCount = accounts.filter(
    (a) => a.state === 'Quarantined' || a.state === 'PeerFlood'
  ).length;

  const avgHealthScore =
    total > 0
      ? Math.round(accounts.reduce((s, a) => s + (a.healthScore ?? a.trustScore ?? 0), 0) / total)
      : 0;
  const avgRiskScore =
    total > 0
      ? Math.round(accounts.reduce((s, a) => s + (a.riskScore ?? 100 - (a.healthScore ?? a.trustScore ?? 50)), 0) / total)
      : 0;

  const stateMap = new Map<string, number>();
  const roleMap = new Map<string, number>();
  const proxyMap = new Map(proxies.map((p) => [p.id, p]));
  const byProxyStatus = { online: 0, dead: 0, unassigned: 0, residential: 0 };

  for (const acc of accounts) {
    stateMap.set(acc.state, (stateMap.get(acc.state) ?? 0) + 1);
    const r = acc.role || 'worker';
    roleMap.set(r, (roleMap.get(r) ?? 0) + 1);

    if (acc.residentialProxyMode) {
      byProxyStatus.residential += 1;
    } else if (!acc.proxyId) {
      byProxyStatus.unassigned += 1;
    } else {
      const px = proxyMap.get(acc.proxyId);
      if (px?.status === 'online') byProxyStatus.online += 1;
      else byProxyStatus.dead += 1;
    }
  }

  const byState = Array.from(stateMap.entries()).map(([state, count]) => ({
    state,
    count,
    pct: total > 0 ? Math.round((count / total) * 100) : 0,
  }));

  const byRole = Array.from(roleMap.entries()).map(([role, count]) => ({
    role,
    count,
    pct: total > 0 ? Math.round((count / total) * 100) : 0,
  }));

  const activeRatePct = total > 0 ? Math.round((activeCount / total) * 100) : 0;
  const lossRatePct = total > 0 ? Math.round((lossCount / total) * 100) : 0;
  const weeklyRetentionPct = total > 0 ? Math.max(0, 100 - lossRatePct) : 100;

  return {
    total,
    activeCount,
    activeRatePct,
    lossCount,
    lossRatePct,
    avgHealthScore,
    avgRiskScore,
    warmingCount,
    quarantinedCount,
    byState,
    byRole,
    byProxyStatus,
    weeklyRetentionPct,
    weeklyEventsCount: logs.length,
  };
}


