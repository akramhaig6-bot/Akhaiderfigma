import type { AudienceLead, DeviceFingerprint } from '../types/omni';
import { extractPhoneCountryCode } from './accountVaultLogic';

export interface ParsedScenarioStep {
  stepNumber: number;
  accountId: string;
  text: string;
  delayAfterSec: number;
  replyToStep: number | null; // 1-based step index to quote/reply to
  reactWithEmoji?: string;
}

/**
 * Parses a multi-account group scenario script using tags:
 *   [#sec]  - delay in seconds after sending this line (e.g. [#15])
 *   [&]     - keep the current account speaking for the next line
 *   [%]     - switch back to the previous account
 *   [@]     - reply to the immediately preceding message
 *   [@N]    - reply to the Nth message earlier (1 = previous, 2 = two steps ago)
 */
export function parseGroupScenarioScript(
  scriptText: string,
  accountIds: string[],
  defaultDelaySec = 15,
  jitterPct = 25,
  seed = 1
): ParsedScenarioStep[] {
  const cleanAccounts = accountIds.map((id) => id.trim()).filter(Boolean);
  if (cleanAccounts.length === 0) return [];

  const rawLines = scriptText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//'));

  const steps: ParsedScenarioStep[] = [];
  let currentIdx = 0;
  let prevIdx = 0;

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    let keepSame = false;
    let switchPrev = false;
    let replyToOffset: number | null = null;
    let customDelay: number | null = null;

    // Extract delay tag [#15]
    line = line.replace(/\[#(\d{1,3})\]/g, (_m, n) => {
      customDelay = Math.max(2, Math.min(300, Number(n)));
      return '';
    });

    // Extract reply tag [@] or [@2]
    line = line.replace(/\[@(\d{1,2})?\]/g, (_m, n) => {
      replyToOffset = n ? Math.max(1, Math.min(10, Number(n))) : 1;
      return '';
    });

    // Extract speaker control tags [&] and [%]
    if (line.includes('[&]')) {
      keepSame = true;
      line = line.replace(/\[&\]/g, '');
    }
    if (line.includes('[%]')) {
      switchPrev = true;
      line = line.replace(/\[%\]/g, '');
    }

    const cleanedText = line.replace(/\s{2,}/g, ' ').trim();
    if (!cleanedText) continue;

    if (steps.length > 0) {
      if (switchPrev) {
        const tmp = currentIdx;
        currentIdx = prevIdx;
        prevIdx = tmp;
      } else if (!keepSame) {
        prevIdx = currentIdx;
        currentIdx = (currentIdx + 1) % cleanAccounts.length;
      }
    }

    const baseDelay = customDelay ?? Math.max(3, Math.min(300, defaultDelaySec));
    const safeJitter = Math.max(0, Math.min(80, jitterPct));
    const pseudo = (((seed + i * 31) * 1103515245 + 12345) >>> 16) % 100;
    const factor = 1 + (((pseudo / 50) - 1) * safeJitter) / 100;
    const delayAfterSec = Math.max(2, Math.round(baseDelay * factor));

    const stepNumber = steps.length + 1;
    const replyToStep =
      replyToOffset !== null && stepNumber - replyToOffset >= 1 ? stepNumber - replyToOffset : null;

    steps.push({
      stepNumber,
      accountId: cleanAccounts[currentIdx],
      text: cleanedText,
      delayAfterSec,
      replyToStep,
    });
  }

  return steps;
}

/**
 * Safely compiles a regex pattern with length cap to avoid pathological patterns.
 */
export function compileSafeRegex(pattern: string, flags = 'i'): RegExp | null {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 160) return null;
  // Reject obvious nested quantifiers such as (a+)+
  if (/(\([^)]*[+*][^)]*\))[+*]/.test(trimmed)) return null;
  try {
    return new RegExp(trimmed, flags);
  } catch {
    return null;
  }
}

export function matchKeywordMonitor(
  text: string,
  includeKeywords: string[],
  excludeKeywords: string[] = [],
  useRegex = false
): { matched: boolean; matchedKeyword: string } {
  const hay = (text || '').trim();
  if (!hay) return { matched: false, matchedKeyword: '' };
  const hayLower = hay.toLowerCase();

  for (const ex of excludeKeywords) {
    const k = ex.trim();
    if (!k) continue;
    if (useRegex) {
      const rx = compileSafeRegex(k, 'i');
      if (rx && rx.test(hay)) return { matched: false, matchedKeyword: '' };
    } else if (hayLower.includes(k.toLowerCase())) {
      return { matched: false, matchedKeyword: '' };
    }
  }

  const includes = includeKeywords.map((k) => k.trim()).filter(Boolean);
  if (includes.length === 0) return { matched: false, matchedKeyword: '' };

  for (const inc of includes) {
    if (useRegex) {
      const rx = compileSafeRegex(inc, 'i');
      if (rx && rx.test(hay)) return { matched: true, matchedKeyword: inc };
    } else if (hayLower.includes(inc.toLowerCase())) {
      return { matched: true, matchedKeyword: inc };
    }
  }

  return { matched: false, matchedKeyword: '' };
}

export interface CloneTransformOptions {
  linkReplaceFrom?: string;
  linkReplaceTo?: string;
  stopWords?: string[];
  regexReplaceFrom?: string;
  regexReplaceTo?: string;
  footerText?: string;
}

export function transformClonedText(
  rawText: string,
  opts: CloneTransformOptions
): { allowed: boolean; text: string; reason?: string } {
  let out = rawText || '';
  const lower = out.toLowerCase();

  for (const sw of opts.stopWords ?? []) {
    const k = sw.trim();
    if (k && lower.includes(k.toLowerCase())) {
      return { allowed: false, text: '', reason: `كلمة محظورة: ${k}` };
    }
  }

  if (opts.linkReplaceFrom?.trim()) {
    const from = opts.linkReplaceFrom.trim();
    const to = opts.linkReplaceTo ?? '';
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), to);
  }

  if (opts.regexReplaceFrom?.trim()) {
    const rx = compileSafeRegex(opts.regexReplaceFrom.trim(), 'gi');
    if (rx) {
      out = out.replace(rx, opts.regexReplaceTo ?? '');
    }
  }

  const footer = (opts.footerText || '').trim();
  if (footer) {
    out = out.trim() ? `${out.trim()}\n\n${footer}` : footer;
  }

  return { allowed: true, text: out.trim() };
}

export interface BioMatchResult {
  lead: AudienceLead;
  matchedTerm: string;
}

export function filterLeadsByBioKeyword(
  leads: AudienceLead[],
  query: string,
  useRegex = false
): BioMatchResult[] {
  const terms = query
    .split(/[,،\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (terms.length === 0) return [];

  const results: BioMatchResult[] = [];
  for (const lead of leads) {
    const bio = (lead.bio || '').trim();
    if (!bio) continue;
    for (const term of terms) {
      if (useRegex) {
        const rx = compileSafeRegex(term, 'i');
        const m = rx ? bio.match(rx) : null;
        if (m) {
          results.push({ lead, matchedTerm: m[0] || term });
          break;
        }
      } else if (bio.toLowerCase().includes(term.toLowerCase())) {
        results.push({ lead, matchedTerm: term });
        break;
      }
    }
  }
  return results;
}

interface CountryLocaleProfile {
  langCode: string;
  systemLangCode: string;
  timezone: string;
  labelAr: string;
}

const COUNTRY_LOCALES: Record<string, CountryLocaleProfile> = {
  '+966': { langCode: 'ar', systemLangCode: 'ar-SA', timezone: 'Asia/Riyadh', labelAr: 'السعودية' },
  '+971': { langCode: 'ar', systemLangCode: 'ar-AE', timezone: 'Asia/Dubai', labelAr: 'الإمارات' },
  '+20': { langCode: 'ar', systemLangCode: 'ar-EG', timezone: 'Africa/Cairo', labelAr: 'مصر' },
  '+965': { langCode: 'ar', systemLangCode: 'ar-KW', timezone: 'Asia/Kuwait', labelAr: 'الكويت' },
  '+974': { langCode: 'ar', systemLangCode: 'ar-QA', timezone: 'Asia/Qatar', labelAr: 'قطر' },
  '+973': { langCode: 'ar', systemLangCode: 'ar-BH', timezone: 'Asia/Bahrain', labelAr: 'البحرين' },
  '+968': { langCode: 'ar', systemLangCode: 'ar-OM', timezone: 'Asia/Muscat', labelAr: 'عُمان' },
  '+962': { langCode: 'ar', systemLangCode: 'ar-JO', timezone: 'Asia/Amman', labelAr: 'الأردن' },
  '+964': { langCode: 'ar', systemLangCode: 'ar-IQ', timezone: 'Asia/Baghdad', labelAr: 'العراق' },
  '+963': { langCode: 'ar', systemLangCode: 'ar-SY', timezone: 'Asia/Damascus', labelAr: 'سوريا' },
  '+961': { langCode: 'ar', systemLangCode: 'ar-LB', timezone: 'Asia/Beirut', labelAr: 'لبنان' },
  '+967': { langCode: 'ar', systemLangCode: 'ar-YE', timezone: 'Asia/Aden', labelAr: 'اليمن' },
  '+212': { langCode: 'ar', systemLangCode: 'ar-MA', timezone: 'Africa/Casablanca', labelAr: 'المغرب' },
  '+213': { langCode: 'ar', systemLangCode: 'ar-DZ', timezone: 'Africa/Algiers', labelAr: 'الجزائر' },
  '+216': { langCode: 'ar', systemLangCode: 'ar-TN', timezone: 'Africa/Tunis', labelAr: 'تونس' },
  '+90': { langCode: 'tr', systemLangCode: 'tr-TR', timezone: 'Europe/Istanbul', labelAr: 'تركيا' },
  '+7': { langCode: 'ru', systemLangCode: 'ru-RU', timezone: 'Europe/Moscow', labelAr: 'روسيا' },
  '+44': { langCode: 'en', systemLangCode: 'en-GB', timezone: 'Europe/London', labelAr: 'بريطانيا' },
  '+49': { langCode: 'de', systemLangCode: 'de-DE', timezone: 'Europe/Berlin', labelAr: 'ألمانيا' },
  '+33': { langCode: 'fr', systemLangCode: 'fr-FR', timezone: 'Europe/Paris', labelAr: 'فرنسا' },
  '+34': { langCode: 'es', systemLangCode: 'es-ES', timezone: 'Europe/Madrid', labelAr: 'إسبانيا' },
  '+55': { langCode: 'pt', systemLangCode: 'pt-BR', timezone: 'America/Sao_Paulo', labelAr: 'البرازيل' },
  '+1': { langCode: 'en', systemLangCode: 'en-US', timezone: 'America/New_York', labelAr: 'أمريكا/كندا' },
  '+86': { langCode: 'zh-hans', systemLangCode: 'zh-CN', timezone: 'Asia/Shanghai', labelAr: 'الصين' },
  '+91': { langCode: 'en', systemLangCode: 'en-IN', timezone: 'Asia/Kolkata', labelAr: 'الهند' },
  '+62': { langCode: 'id', systemLangCode: 'id-ID', timezone: 'Asia/Jakarta', labelAr: 'إندونيسيا' },
  '+380': { langCode: 'uk', systemLangCode: 'uk-UA', timezone: 'Europe/Kyiv', labelAr: 'أوكرانيا' },
};

const DEVICE_POOLS: Record<
  'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web',
  { models: string[]; systems: string[]; apps: string[]; langPack: string }
> = {
  Android: {
    models: [
      'Samsung Galaxy S24 Ultra',
      'Samsung Galaxy S23+',
      'Samsung Galaxy A55 5G',
      'Google Pixel 9 Pro',
      'Google Pixel 8a',
      'Xiaomi 14 Ultra',
      'Redmi Note 13 Pro+',
      'OnePlus 12',
      'HONOR Magic6 Pro',
      'OPPO Find X7 Ultra',
      'Nothing Phone (2)',
      'Motorola Edge 50 Pro',
    ],
    systems: ['SDK 34 (Android 14)', 'SDK 35 (Android 15)', 'SDK 33 (Android 13)'],
    apps: ['11.4.2 (5410)', '11.3.3 (5322)', '11.2.1 (5189)', '11.1.3 (5094)'],
    langPack: 'android',
  },
  iOS: {
    models: [
      'iPhone 16 Pro Max',
      'iPhone 16 Pro',
      'iPhone 15 Pro Max',
      'iPhone 15',
      'iPhone 14 Pro',
      'iPhone 14',
      'iPhone 13 Pro Max',
      'iPhone 13',
      'iPad Air (M2)',
    ],
    systems: ['iOS 18.1', 'iOS 18.0', 'iOS 17.6.1', 'iOS 17.5.1'],
    apps: ['11.4.1', '11.3.2', '11.2.0', '11.1.1'],
    langPack: 'ios',
  },
  Desktop: {
    models: ['Dell XPS 15 9530', 'HP Spectre x360 14', 'Lenovo ThinkPad X1 Carbon Gen 12', 'ASUS ROG Zephyrus G16', 'Microsoft Surface Laptop 6', 'PC 64bit'],
    systems: ['Windows 11 Home 23H2', 'Windows 11 Pro 24H2', 'Windows 10 Pro 22H2', 'Ubuntu 24.04 LTS'],
    apps: ['5.6.3 x64', '5.5.5 x64', '5.4.1 x64', '5.3.2 x64'],
    langPack: 'tdesktop',
  },
  macOS: {
    models: ['MacBook Pro 16" (M3 Max)', 'MacBook Pro 14" (M3 Pro)', 'MacBook Air 15" (M3)', 'MacBook Air 13" (M2)', 'iMac 24" (M3)'],
    systems: ['macOS 15.1 Sequoia', 'macOS 14.7 Sonoma', 'macOS 14.5 Sonoma'],
    apps: ['11.4.259112', '11.3.257840', '11.2.255104'],
    langPack: 'macos',
  },
  Web: {
    models: ['Chrome 130 / Windows', 'Safari 18 / macOS', 'Edge 130 / Windows', 'Firefox 131 / Linux'],
    systems: ['Windows 11', 'macOS 15.0', 'Linux x86_64'],
    apps: ['WebK 2.1.0', 'WebA 10.9.5'],
    langPack: 'webk',
  },
};

export function listSupportedGeoCountryCodes(): Array<{ code: string; labelAr: string; timezone: string; langCode: string }> {
  return Object.entries(COUNTRY_LOCALES).map(([code, meta]) => ({
    code,
    labelAr: meta.labelAr,
    timezone: meta.timezone,
    langCode: meta.langCode,
  }));
}

export function generateGeoMatchedFingerprint(params: {
  phoneOrCountryCode?: string;
  platform?: 'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web';
  existingSignatures?: Set<string>;
  seed?: number;
}): { fingerprint: DeviceFingerprint; platform: 'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web'; langPack: string; timezone: string; name: string; countryLabelAr: string } {
  const raw = (params.phoneOrCountryCode || '').trim();
  const code = raw.startsWith('+') ? (COUNTRY_LOCALES[raw] ? raw : extractPhoneCountryCode(raw)) : '';
  const locale = COUNTRY_LOCALES[code] || {
    langCode: 'en',
    systemLangCode: 'en-US',
    timezone: 'UTC',
    labelAr: 'دولي',
  };

  const platforms: Array<'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web'> = ['Android', 'iOS', 'Desktop', 'macOS'];
  const s = params.seed ?? Math.floor(Math.random() * 100000);
  const chosenPlatform = params.platform || platforms[Math.abs(s) % platforms.length];
  const pool = DEVICE_POOLS[chosenPlatform];

  const used = params.existingSignatures ?? new Set<string>();
  for (let attempt = 0; attempt < 24; attempt++) {
    const idx = Math.abs(s + attempt * 7);
    const model = pool.models[idx % pool.models.length];
    const sys = pool.systems[(idx * 3 + attempt) % pool.systems.length];
    const app = pool.apps[(idx * 5 + attempt) % pool.apps.length];
    const sig = `${model}|${sys}|${app}|${locale.systemLangCode}`.toLowerCase();
    if (!used.has(sig) || attempt === 23) {
      used.add(sig);
      const fingerprint: DeviceFingerprint = {
        deviceModel: model,
        systemVersion: sys,
        appVersion: app,
        langCode: locale.langCode,
        systemLangCode: locale.systemLangCode,
      };
      return {
        fingerprint,
        platform: chosenPlatform,
        langPack: pool.langPack,
        timezone: locale.timezone,
        countryLabelAr: locale.labelAr,
        name: `${model} — ${locale.labelAr} (${locale.langCode.toUpperCase()})`,
      };
    }
  }

  return {
    fingerprint: {
      deviceModel: pool.models[0],
      systemVersion: pool.systems[0],
      appVersion: pool.apps[0],
      langCode: locale.langCode,
      systemLangCode: locale.systemLangCode,
    },
    platform: chosenPlatform,
    langPack: pool.langPack,
    timezone: locale.timezone,
    countryLabelAr: locale.labelAr,
    name: `${pool.models[0]} — ${locale.labelAr}`,
  };
}
