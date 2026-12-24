import { sanitizeCsvCell } from './omniLogic';
import type {
  AudienceLead,
  LastSeenWindow,
  ScrapeExtractOptions,
  ScrapeSortOrder,
  StandaloneCleanerFilters,
} from '../types/omni';

export type ScrapeTimeWindow = '72h' | '7d' | '30d' | 'all';

export const REACTION_EMOJI_PRESETS = ['👍', '❤️', '🔥', '👏', '🎉', '😍', '🙏', '💯', '🚀', '⭐'] as const;

export type ExtendedExtractionMode =
  | 'public_list'
  | 'message_history'
  | 'channel_comments'
  | 'channel_reactions'
  | 'active_writers'
  | 'admins_only'
  | 'alpha_numeric'
  | 'common_members'
  | 'keyword_history'
  | 'my_dialogs'
  | 'forum_topics'
  | 'bulk_urls'
  | 'repliers_forwarders'
  | 'bio_keyword';

export interface ScrapeModeMeta {
  id: ExtendedExtractionMode;
  label: string;
  description: string;
  requiresJoin: boolean;
  requiresMultipleTargets?: boolean;
  requiresKeyword?: boolean;
  supportsTimeWindow?: boolean;
}

export const SCRAPE_MODE_CATALOG: ScrapeModeMeta[] = [
  { id: 'public_list', label: 'أعضاء المجموعة', description: 'جلب القائمة المباشرة للأعضاء عبر getParticipants', requiresJoin: false },
  { id: 'message_history', label: 'سجل الرسائل (مخفيين)', description: 'استخراج الأعضاء المخفيين عبر نشاط الرسائل الظاهر', requiresJoin: true, supportsTimeWindow: true },
  { id: 'channel_comments', label: 'معلّقو القنوات', description: 'سحب المعلقين من مجموعة النقاش المرتبطة بالقناة', requiresJoin: false, supportsTimeWindow: true },
  { id: 'channel_reactions', label: 'المتفاعلون مع المنشورات', description: 'سحب المتفاعلين بالرموز عبر GetMessageReactionsList', requiresJoin: false, supportsTimeWindow: true },
  { id: 'active_writers', label: 'الكتّاب النشطون زمنياً', description: 'فرز أكثر الكتّاب نشاطاً خلال 72س / 7 / 30 يوماً', requiresJoin: true, supportsTimeWindow: true },
  { id: 'admins_only', label: 'المشرفون والمالك', description: 'استخراج المالك والمشرفين مع تمييز الدور الفعلي', requiresJoin: false },
  { id: 'alpha_numeric', label: 'بحث أبجدي/رقمي عميق', description: 'تجاوز حدود القائمة بالبحث بـ A-Z و أ-ي و 0-9', requiresJoin: true },
  { id: 'common_members', label: 'الأعضاء المشتركون', description: 'إيجاد الأعضاء المشتركين بين عدة دردشات (تقاطع)', requiresJoin: true, requiresMultipleTargets: true },
  { id: 'keyword_history', label: 'بحث بكلمة مفتاحية', description: 'البحث داخل سجل الدردشة واستخراج كاتبي المطابقات', requiresJoin: true, requiresKeyword: true, supportsTimeWindow: true },
  { id: 'my_dialogs', label: 'حواراتك وجهات اتصالك', description: 'جمع المستخدمين من حوارات وجهات اتصال الحساب', requiresJoin: false },
  { id: 'forum_topics', label: 'موضوعات المنتديات', description: 'استخراج المشاركين داخل مواضيع المجموعات المنتديات', requiresJoin: true, supportsTimeWindow: true },
  { id: 'bulk_urls', label: 'قائمة روابط دفعة واحدة', description: 'معالجة عدة روابط أو معرفات في مهمة مجدولة واحدة', requiresJoin: true, requiresMultipleTargets: true },
  { id: 'repliers_forwarders', label: 'المردّدون والمحوّلون', description: 'استخراج كاتبي الردود ومصدري التحويلات المتاحين (تقييد MTProto على القنوات الخاصة/الخصوصية)', requiresJoin: true, supportsTimeWindow: true },
  { id: 'bio_keyword', label: 'بحث بالكلمات داخل الـ Bio', description: 'جلب الأعضاء وإثراء السيرة الذاتية ثم فلترة المطابقات داخل نص الـ Bio', requiresJoin: false, requiresKeyword: true },
];

export type CsvDelimiter = ',' | ';' | '\t';

export interface ParsedTabularPreview {
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
  totalRows: number;
  suggestedMapping: ColumnMapping;
}

export interface ColumnMapping {
  userId?: number;
  username?: number;
  displayName?: number;
  firstName?: number;
  lastName?: number;
  phone?: number;
  bio?: number;
  sourceGroup?: number;
  tags?: number;
  notes?: number;
  role?: number;
}

export interface ImportRowError {
  lineNumber: number;
  reason: string;
  rawPreview: string;
}

export interface MappedImportResult {
  validLeads: AudienceLead[];
  errors: ImportRowError[];
  detectedGroups: string[];
}

export function detectCsvDelimiter(rawText: string): CsvDelimiter {
  const firstLines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (firstLines.length === 0) return ',';
  const scores: Record<CsvDelimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  for (const line of firstLines) {
    scores[','] += (line.match(/,/g) || []).length;
    scores[';'] += (line.match(/;/g) || []).length;
    scores['\t'] += (line.match(/\t/g) || []).length;
  }
  if (scores[';'] > scores[','] && scores[';'] >= scores['\t']) return ';';
  if (scores['\t'] > scores[','] && scores['\t'] > scores[';']) return '\t';
  return ',';
}

export function splitCsvLine(line: string, delimiter: CsvDelimiter): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  headers.forEach((raw, idx) => {
    const h = raw.trim().toLowerCase().replace(/[_\-\s]+/g, '');
    if (mapping.userId === undefined && /^(userid|id|tgid|telegramid|معرف)$/.test(h)) mapping.userId = idx;
    else if (mapping.username === undefined && /^(username|user|handle|يوزر|المعرف|link|url|profile)$/.test(h)) mapping.username = idx;
    else if (mapping.phone === undefined && /^(phone|mobile|tel|phonenumber|هاتف|رقم|جوال)$/.test(h)) mapping.phone = idx;
    else if (mapping.firstName === undefined && /^(firstname|first|الاسمالاول)$/.test(h)) mapping.firstName = idx;
    else if (mapping.lastName === undefined && /^(lastname|last|الاسمالاخير|اللقب)$/.test(h)) mapping.lastName = idx;
    else if (mapping.displayName === undefined && /^(displayname|name|fullname|الاسم|اسم)$/.test(h)) mapping.displayName = idx;
    else if (mapping.bio === undefined && /^(bio|about|description|نبذة|بايو|الوصف)$/.test(h)) mapping.bio = idx;
    else if (mapping.sourceGroup === undefined && /^(sourcegroup|source|group|channel|المصدر|القناة|المجموعة)$/.test(h)) mapping.sourceGroup = idx;
    else if (mapping.tags === undefined && /^(tags|tag|وسوم|الوسوم)$/.test(h)) mapping.tags = idx;
    else if (mapping.notes === undefined && /^(notes|note|ملاحظات)$/.test(h)) mapping.notes = idx;
    else if (mapping.role === undefined && /^(role|دور|الدور)$/.test(h)) mapping.role = idx;
  });
  return mapping;
}

export function buildTabularPreview(rawText: string, overrideDelimiter?: CsvDelimiter): ParsedTabularPreview {
  const clean = rawText.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const delimiter = overrideDelimiter ?? detectCsvDelimiter(clean);
  if (lines.length === 0) {
    return { delimiter, headers: [], rows: [], totalRows: 0, suggestedMapping: {} };
  }
  const firstRow = splitCsvLine(lines[0], delimiter);
  const looksLikeHeader = firstRow.some((cell) => {
    const low = cell.toLowerCase().trim();
    return /^(user|id|phone|name|bio|source|tag|note|role|first|last|معرف|هاتف|رقم|اسم|نبذة|المصدر|يوزر)/.test(low);
  });
  const headers = looksLikeHeader ? firstRow : firstRow.map((_, i) => `عمود ${i + 1}`);
  const dataLines = looksLikeHeader ? lines.slice(1) : lines;
  const rows = dataLines.slice(0, 4).map((l) => splitCsvLine(l, delimiter));
  return {
    delimiter,
    headers,
    rows,
    totalRows: dataLines.length,
    suggestedMapping: suggestColumnMapping(headers),
  };
}

function normalizeHandleOrUrl(raw: string): string {
  const val = raw.trim();
  if (!val) return '';
  const m = val.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]+)/i);
  if (m && m[1]) return `@${m[1]}`;
  return val.startsWith('@') ? val : /^[A-Za-z][A-Za-z0-9_]{3,}$/.test(val) ? `@${val}` : val;
}

export function applyColumnMappingToRows(
  rows: string[][],
  mapping: ColumnMapping,
  options: {
    hasHeader?: boolean;
    defaultSourceGroup?: string;
    dbId?: string;
    defaultTags?: string[];
  } = {}
): MappedImportResult {
  const validLeads: AudienceLead[] = [];
  const errors: ImportRowError[] = [];
  const groupSet = new Set<string>();
  const lineOffset = options.hasHeader ? 2 : 1;

  for (let i = 0; i < rows.length; i++) {
    const lineNumber = i + lineOffset;
    const cols = rows[i];
    const get = (idx?: number) => (typeof idx === 'number' && idx >= 0 && idx < cols.length ? cols[idx].trim() : '');

    const rawUserId = get(mapping.userId).replace(/\D/g, '');
    const rawUser = normalizeHandleOrUrl(get(mapping.username));
    const rawPhone = get(mapping.phone).replace(/[^\d+]/g, '');
    const firstName = get(mapping.firstName);
    const lastName = get(mapping.lastName);
    const displayName =
      get(mapping.displayName) ||
      [firstName, lastName].filter(Boolean).join(' ') ||
      rawUser ||
      rawPhone ||
      rawUserId;

    if (!rawUserId && !rawUser && (!rawPhone || rawPhone.replace(/\D/g, '').length < 7)) {
      errors.push({
        lineNumber,
        reason: 'لا يوجد معرف مستخدم أو رقم هاتف صالح',
        rawPreview: cols.join(' | ').slice(0, 80),
      });
      continue;
    }

    if (rawPhone && rawPhone.replace(/\D/g, '').length < 7) {
      errors.push({
        lineNumber,
        reason: 'رقم الهاتف قصير أو غير مكتمل',
        rawPreview: cols.join(' | ').slice(0, 80),
      });
      continue;
    }

    const sourceGroup = get(mapping.sourceGroup) || options.defaultSourceGroup || 'استيراد مخصص';
    groupSet.add(sourceGroup);
    const rowTags = get(mapping.tags)
      .split(/[,،]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const mergedTags = Array.from(new Set([...(options.defaultTags || []), ...rowTags]));

    const stableKey = rawUserId || rawUser.replace(/^@+/, '').toLowerCase() || rawPhone.replace(/\D/g, '');
    validLeads.push({
      id: `lead-imp-${stableKey}`,
      userId: rawUserId || `imp-${stableKey}`,
      username: rawUser,
      displayName: displayName || stableKey,
      firstName: firstName || undefined,
      lastName: lastName || undefined,
      bio: get(mapping.bio),
      phone: rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`) : undefined,
      isBot: false,
      isAdmin: get(mapping.role).toLowerCase() === 'admin' || get(mapping.role).toLowerCase() === 'owner',
      isDeleted: false,
      hasPhoto: false,
      isPremium: false,
      lastSeen: 'recently',
      sourceGroup,
      role: (get(mapping.role) as AudienceLead['role']) || 'member',
      scrapedAt: new Date().toISOString(),
      dbId: options.dbId,
      tags: mergedTags.length > 0 ? mergedTags : undefined,
      notes: get(mapping.notes) || undefined,
      inDmFallbackQueue: false,
    });
  }

  return {
    validLeads,
    errors,
    detectedGroups: Array.from(groupSet),
  };
}

export function buildBomCsv(
  leads: AudienceLead[],
  options: {
    delimiter?: CsvDelimiter;
    includeLinks?: boolean;
    includePhone?: boolean;
    withBom?: boolean;
  } = {}
): string {
  const delimiter = options.delimiter ?? ',';
  const includeLinks = options.includeLinks ?? true;
  const includePhone = options.includePhone ?? true;
  const withBom = options.withBom ?? true;

  const headers = [
    'userId',
    'username',
    'displayName',
    'firstName',
    'lastName',
    ...(includePhone ? ['phone'] : []),
    'bio',
    'role',
    'lastSeen',
    'sourceGroup',
    'messageCount',
    'aiScore',
    'aiLanguage',
    'tags',
    'notes',
    ...(includeLinks ? ['profileLink'] : []),
  ];

  const lines = leads.map((l) => {
    const cleanHandle = (l.username || '').replace(/^@+/, '');
    const profileLink = cleanHandle ? `https://t.me/${cleanHandle}` : '';
    const values = [
      l.userId,
      l.username,
      l.displayName,
      l.firstName ?? '',
      l.lastName ?? '',
      ...(includePhone ? [l.phone ?? ''] : []),
      l.bio,
      l.role ?? (l.isAdmin ? 'admin' : 'member'),
      l.lastSeen,
      l.sourceGroup,
      l.messageCount ?? '',
      l.aiScore ?? '',
      l.aiLanguage ?? '',
      (l.tags ?? []).join(' | '),
      l.notes ?? '',
      ...(includeLinks ? [profileLink] : []),
    ];
    return values
      .map((v) => {
        const sanitized = sanitizeCsvCell(v);
        if (delimiter !== ',' && sanitized.includes(delimiter) && !sanitized.startsWith('"')) {
          return `"${sanitized.replace(/"/g, '""')}"`;
        }
        return sanitized;
      })
      .join(delimiter);
  });

  const body = [headers.join(delimiter), ...lines].join('\n');
  return withBom ? `\uFEFF${body}` : body;
}

export function estimateScrapeJob(params: {
  mode: ExtendedExtractionMode;
  targetCount: number;
  limitPerTarget: number;
  accountCount: number;
  delayMs: number;
  autoJoin?: boolean;
  enrichBios?: boolean;
  scanDepthPosts?: number;
  isParallel?: boolean;
}): {
  estimatedDurationSec: number;
  estimatedRequests: number;
  requiresJoinCount: number;
  warning?: string;
} {
  const targets = Math.max(1, params.targetCount);
  const perTarget = Math.max(10, Math.min(2000, params.limitPerTarget));
  const accounts = Math.max(1, params.accountCount);
  const meta = SCRAPE_MODE_CATALOG.find((m) => m.id === params.mode);
  const scanDepth = Math.max(10, Math.min(1000, Number(params.scanDepthPosts) || Math.min(30, Math.ceil(perTarget / 15))));

  const reqPerTarget =
    params.mode === 'alpha_numeric'
      ? 58
      : params.mode === 'channel_reactions'
      ? scanDepth
      : params.mode === 'forum_topics'
      ? Math.max(5, Math.ceil(perTarget / 40) + 5)
      : params.mode === 'channel_comments' || params.mode === 'repliers_forwarders'
      ? Math.max(2, Math.ceil(scanDepth / 50))
      : params.mode === 'keyword_history'
      ? Math.max(1, Math.ceil(perTarget / 100))
      : Math.max(1, Math.ceil(perTarget / 100));

  const joinCostPerTarget = params.autoJoin ? 2 : 0;
  const bioCostPerTarget = params.enrichBios ? Math.min(100, perTarget) : 0;
  const totalRequests = (reqPerTarget + joinCostPerTarget + bioCostPerTarget) * targets;
  const delaySec = Math.max(0.25, params.delayMs / 1000);
  // Runner processes targets sequentially unless parallel execution is explicitly enabled
  const concurrencyDivisor = params.isParallel ? accounts : 1;
  const baseRequestTime = reqPerTarget * (delaySec + 0.65);
  const joinTime = joinCostPerTarget * 2.5;
  const bioTime = bioCostPerTarget * Math.max(0.35, delaySec);
  const durationSec = Math.round(((baseRequestTime + joinTime + bioTime) * targets) / concurrencyDivisor);

  let warning: string | undefined;
  if (perTarget > 500) {
    warning = 'الحد يتجاوز 500 سجل — يُنصح بتفعيل أكثر من حساب وتمديد التأخير لتقليل مخاطر FloodWait.';
  } else if (params.enrichBios && perTarget > 50) {
    warning = 'إثراء البايو يضيف طلب GetFullUser لكل عضو (بحد آمن لكل مهمة) وقد يطيل زمن التنفيذ.';
  } else if (meta?.requiresMultipleTargets && targets < 2) {
    warning = 'هذا الوضع يعمل بأفضل شكل عند إدخال رابطين/مجموعتين أو أكثر.';
  }

  return {
    estimatedDurationSec: Math.max(2, durationSec),
    estimatedRequests: totalRequests,
    requiresJoinCount: meta?.requiresJoin || params.autoJoin ? targets : 0,
    warning,
  };
}

export function timeWindowToCutoffEpoch(window: ScrapeTimeWindow, nowMs = Date.now()): number | null {
  const hour = 3600;
  const nowSec = Math.floor(nowMs / 1000);
  if (window === '72h') return nowSec - 72 * hour;
  if (window === '7d') return nowSec - 7 * 24 * hour;
  if (window === '30d') return nowSec - 30 * 24 * hour;
  return null;
}

export function classifyPhoneSyntax(rawPhone: string): 'valid' | 'invalid' {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return 'invalid';
  return 'valid';
}

/**
 * Rejects excessively long or nested-quantifier regex patterns vulnerable to catastrophic backtracking (ReDoS).
 */
export function isSafeRegexPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 200) return false;
  // Block backreferences (can cause exponential matching)
  if (/\\[1-9]/.test(trimmed)) return false;
  // Block nested quantifiers like (a+)+, (a*)+, (a+)*, (a|aa)+, ([^x]+)+
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(trimmed)) return false;
  if (/\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*[+*{]/.test(trimmed)) return false;
  // Block adjacent unbounded quantifiers like .*.* or a+a+
  if (/(?:\.\*){2,}|(?:\.\+){2,}/.test(trimmed)) return false;
  return true;
}

export function compileKeywordMatcher(rawInput: string, useRegex: boolean): ((text: string) => boolean) | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (useRegex) {
    if (!isSafeRegexPattern(trimmed)) return null;
    try {
      const re = new RegExp(trimmed, 'i');
      return (text: string) => {
        const sample = text.length > 4000 ? text.slice(0, 4000) : text;
        return re.test(sample);
      };
    } catch {
      return null;
    }
  }
  const words = trimmed
    .split(/[,،]/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  if (words.length === 0) return null;
  return (text: string) => {
    const low = text.toLowerCase();
    return words.some((w) => low.includes(w));
  };
}

export function normalizeLeadUsername(username?: string): string {
  return (username || '').trim().replace(/^@+/, '').toLowerCase();
}

export function normalizeLeadPhone(phone?: string): string {
  return (phone || '').replace(/\D/g, '');
}

export function buildCanonicalLeadKey(lead: Pick<AudienceLead, 'id' | 'userId' | 'username' | 'phone'>): string {
  const uid = (lead.userId || '').trim();
  const isPlaceholderUid =
    !uid ||
    uid.startsWith('imp-') ||
    uid === '—' ||
    uid === '-' ||
    uid === '0' ||
    /^(n\/a|none|null|undefined|unknown)$/i.test(uid);
  if (!isPlaceholderUid) return `id:${uid}`;
  const u = normalizeLeadUsername(lead.username);
  if (u) return `u:${u}`;
  const p = normalizeLeadPhone(lead.phone);
  if (p.length >= 7) return `p:${p}`;
  return `raw:${lead.id}`;
}

export function mergeLeadRecords(existing: AudienceLead, incoming: AudienceLead): AudienceLead {
  const tags = Array.from(new Set([...(existing.tags ?? []), ...(incoming.tags ?? [])].filter(Boolean)));
  const bio = (incoming.bio || '').trim().length >= (existing.bio || '').trim().length ? incoming.bio : existing.bio;
  const phone = (incoming.phone || '').trim() || existing.phone;
  const username = (incoming.username || '').trim() || existing.username;
  const firstName = (incoming.firstName || '').trim() || existing.firstName;
  const lastName = (incoming.lastName || '').trim() || existing.lastName;
  const notes = [existing.notes, incoming.notes].filter(Boolean).join(' | ') || undefined;
  const bestAiScore =
    typeof incoming.aiScore === 'number' && typeof existing.aiScore === 'number'
      ? Math.max(existing.aiScore, incoming.aiScore)
      : incoming.aiScore ?? existing.aiScore;
  const phoneStatus =
    incoming.phoneStatus === 'registered' || existing.phoneStatus === 'registered'
      ? 'registered'
      : incoming.phoneStatus ?? existing.phoneStatus;

  return {
    ...existing,
    ...incoming,
    username,
    firstName,
    lastName,
    bio,
    phone,
    phoneStatus,
    hasPhoto: Boolean(existing.hasPhoto || incoming.hasPhoto),
    isPremium: Boolean(existing.isPremium || incoming.isPremium),
    messageCount: Math.max(existing.messageCount ?? 0, incoming.messageCount ?? 0),
    tags: tags.length > 0 ? tags : undefined,
    notes,
    aiScore: bestAiScore,
    aiCategory: incoming.aiCategory || existing.aiCategory,
    aiLanguage: incoming.aiLanguage || existing.aiLanguage,
    aiReason: incoming.aiReason || existing.aiReason,
  };
}

export interface SuppressionRuleLike {
  matchType: 'username' | 'phone' | 'userId' | 'keyword';
  matchValue: string;
}

export function isLeadSuppressed(lead: AudienceLead, rules: SuppressionRuleLike[]): boolean {
  if (!rules || rules.length === 0) return false;
  const leadId = String(lead.userId || '').trim();
  const leadUser = normalizeLeadUsername(lead.username);
  const leadPhone = normalizeLeadPhone(lead.phone);
  const combinedText = `${lead.displayName} ${lead.username} ${lead.bio} ${lead.recentMessage || ''}`.toLowerCase();

  for (const r of rules) {
    const rawVal = (r.matchValue || '').trim();
    if (!rawVal) continue;
    if (r.matchType === 'userId' && leadId && leadId === rawVal) return true;
    if (r.matchType === 'username') {
      const cleanRuleUser = normalizeLeadUsername(rawVal);
      if (leadUser && cleanRuleUser && leadUser === cleanRuleUser) return true;
    } else if (r.matchType === 'phone') {
      const ruleDigits = normalizeLeadPhone(rawVal);
      if (ruleDigits.length >= 7 && leadPhone && leadPhone === ruleDigits) return true;
    } else if (r.matchType === 'keyword') {
      if (combinedText.includes(rawVal.toLowerCase())) return true;
    }
  }
  return false;
}

/**
 * Strict matcher for Right-to-Erasure requests (exact E.164 digits match >= 7, never short suffix).
 */
export function matchesErasureTarget(
  lead: Pick<AudienceLead, 'userId' | 'username' | 'phone'>,
  targetType: 'username' | 'phone' | 'userId',
  targetValue: string
): boolean {
  const cleanTarget = targetValue.trim();
  if (!cleanTarget) return false;
  if (targetType === 'userId') {
    return String(lead.userId || '').trim() === cleanTarget;
  }
  if (targetType === 'username') {
    const normT = normalizeLeadUsername(cleanTarget);
    const normL = normalizeLeadUsername(lead.username);
    return Boolean(normT && normL && normL === normT);
  }
  const tDigits = normalizeLeadPhone(cleanTarget);
  const lDigits = normalizeLeadPhone(lead.phone);
  if (tDigits.length < 7 || lDigits.length < 7) return false;
  return lDigits === tDigits;
}

/**
 * Validates user-supplied external API endpoint URLs to prevent SSRF attacks.
 */
export function validateExternalApiUrl(rawUrl: string): { ok: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { ok: false, error: 'رابط API الخارجي مطلوب.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'صيغة رابط API غير صالحة.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'يُسمح فقط ببروتوكول https:// أو http://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'لا يُسمح بتضمين بيانات الدخول داخل الرابط.' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(host)
  ) {
    return { ok: false, error: 'تم حظر الرابط لأنه يشير إلى عنوان داخلي أو خاص غير مسموح به.' };
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

export function sanitizeExportFilename(rawName: string, fallbackExt: 'csv' | 'xlsx' | 'json' = 'csv'): string {
  const base = (rawName || 'export')
    .replace(/[/\\:*?"<>|\r\n\t]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .trim()
    .slice(0, 80);
  const clean = base || `export-${Date.now()}`;
  const lower = clean.toLowerCase();
  if (lower.endsWith(`.${fallbackExt}`)) return clean;
  return `${clean.replace(/\.(csv|xlsx|json)$/i, '')}.${fallbackExt}`;
}

export function parseTelegramFloodWaitSeconds(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { seconds?: number; errorMessage?: string; message?: string };
  if (typeof e.seconds === 'number' && Number.isFinite(e.seconds) && e.seconds > 0) {
    return Math.round(e.seconds);
  }
  const text = String(e.errorMessage || e.message || '');
  const m = text.match(/FLOOD_(?:PREMIUM_)?WAIT_(\d+)/i) || text.match(/wait of (\d+)\s+seconds/i);
  if (m && m[1]) return Math.max(1, Number(m[1]));
  return null;
}

export function jitterDelayMs(baseMs: number, spreadPct = 0.3): number {
  const safeBase = Math.max(100, Number(baseMs) || 400);
  const spread = safeBase * Math.max(0, Math.min(0.6, spreadPct));
  return Math.round(safeBase - spread * 0.3 + Math.random() * spread * 1.3);
}

export interface DynamicSegmentRules {
  minScore?: number;
  languages?: string[];
  sources?: string[];
  dbIds?: string[];
  requirePhone?: boolean;
  requireUsername?: boolean;
  lastSeenWindows?: LastSeenWindow[];
  tags?: string[];
}

export function matchesDynamicSegmentRules(lead: AudienceLead, rules: DynamicSegmentRules): boolean {
  if (typeof rules.minScore === 'number' && rules.minScore > 0) {
    if ((lead.aiScore ?? 0) < rules.minScore) return false;
  }
  if (Array.isArray(rules.languages) && rules.languages.length > 0) {
    const lang = (lead.aiLanguage || '').toLowerCase();
    if (!lang || !rules.languages.some((x) => x.toLowerCase() === lang)) return false;
  }
  if (Array.isArray(rules.sources) && rules.sources.length > 0) {
    const src = (lead.sourceGroup || '').toLowerCase();
    if (!rules.sources.some((x) => src.includes(x.toLowerCase()))) return false;
  }
  if (Array.isArray(rules.dbIds) && rules.dbIds.length > 0) {
    if (!lead.dbId || !rules.dbIds.includes(lead.dbId)) return false;
  }
  if (rules.requirePhone && !(lead.phone && normalizeLeadPhone(lead.phone).length >= 7)) {
    return false;
  }
  if (rules.requireUsername && !normalizeLeadUsername(lead.username)) {
    return false;
  }
  if (Array.isArray(rules.lastSeenWindows) && rules.lastSeenWindows.length > 0) {
    if (!rules.lastSeenWindows.some((w) => isLeadWithinLastSeenWindow(lead.lastSeen, w))) return false;
  }
  if (Array.isArray(rules.tags) && rules.tags.length > 0) {
    const leadTags = new Set((lead.tags ?? []).map((t) => t.toLowerCase()));
    if (!rules.tags.some((t) => leadTags.has(t.toLowerCase()))) return false;
  }
  return true;
}

export function buildImportErrorsCsv(errors: ImportRowError[]): string {
  const headers = ['lineNumber', 'reason', 'rawPreview'];
  const rows = errors.map((e) =>
    [e.lineNumber, e.reason, e.rawPreview].map((v) => sanitizeCsvCell(v)).join(',')
  );
  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}

export function computeDatabaseSplits(
  leads: AudienceLead[],
  by: 'language' | 'country'
): Record<string, AudienceLead[]> {
  const buckets: Record<string, AudienceLead[]> = {};
  for (const lead of leads) {
    let key = 'غير محدد';
    if (by === 'language') {
      const sample = `${lead.displayName} ${lead.bio}`;
      if (lead.aiLanguage) key = lead.aiLanguage;
      else if (/[\u0600-\u06FF]/.test(sample)) key = 'Arabic';
      else if (/[A-Za-z]/.test(sample)) key = 'English';
      else key = 'Other';
    } else {
      const digits = (lead.phone || '').replace(/\D/g, '');
      if (digits.startsWith('966')) key = '+966 السعودية';
      else if (digits.startsWith('971')) key = '+971 الإمارات';
      else if (digits.startsWith('965')) key = '+965 الكويت';
      else if (digits.startsWith('974')) key = '+974 قطر';
      else if (digits.startsWith('962')) key = '+962 الأردن';
      else if (digits.startsWith('20')) key = '+20 مصر';
      else if (digits.startsWith('967')) key = '+967 اليمن';
      else if (digits.startsWith('964')) key = '+964 العراق';
      else if (digits.startsWith('1')) key = '+1 أمريكا/كندا';
      else if (digits.startsWith('44')) key = '+44 بريطانيا';
      else if (digits.length >= 7) key = `+${digits.slice(0, 2)} أخرى`;
      else key = 'بدون رقم';
    }
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(lead);
  }
  return buckets;
}

export function computeLeadSetDiff(
  sourceLeads: AudienceLead[],
  excludeLeads: AudienceLead[]
): AudienceLead[] {
  const exclIds = new Set(excludeLeads.map((l) => l.userId).filter(Boolean));
  const exclUsers = new Set(
    excludeLeads.map((l) => (l.username || '').replace(/^@+/, '').toLowerCase()).filter(Boolean)
  );
  const exclPhones = new Set(
    excludeLeads.map((l) => (l.phone || '').replace(/\D/g, '')).filter((p) => p.length >= 7)
  );
  return sourceLeads.filter((l) => {
    if (exclIds.has(l.userId)) return false;
    const u = (l.username || '').replace(/^@+/, '').toLowerCase();
    if (u && exclUsers.has(u)) return false;
    const p = (l.phone || '').replace(/\D/g, '');
    if (p.length >= 7 && exclPhones.has(p)) return false;
    return true;
  });
}

export function isLeadWithinLastSeenWindow(
  leadLastSeen: AudienceLead['lastSeen'],
  window: LastSeenWindow
): boolean {
  if (window === 'all') return true;
  const rank: Record<string, string[]> = {
    online: ['online'],
    '24h': ['online', '24h'],
    '3d': ['online', '24h', '3d'],
    week: ['online', '24h', '3d', 'week'],
    '30d': ['online', '24h', '3d', 'week', 'month', 'recently'],
    month: ['online', '24h', '3d', 'week', 'month', 'recently'],
    recently: ['online', '24h', '3d', 'week', 'recently'],
    long_ago: ['online', '24h', '3d', 'week', 'month', 'recently', 'long_ago'],
    hidden: ['hidden'],
  };
  return (rank[window] || rank.recently).includes(leadLastSeen);
}

/**
 * Shared scrape option predicate used by both incremental batch filtering (C9)
 * and final pass filtering in scraperJobRunner.
 */
export function passesScrapeOptionsPure(lead: AudienceLead, opts: ScrapeExtractOptions): boolean {
  if (opts.excludeBots !== false && (lead.isBot || lead.isDeleted)) return false;
  if (opts.excludeAdmins && lead.isAdmin) return false;
  if (opts.onlyWithUsername && !lead.username.trim()) return false;
  if (opts.requirePhoto && !lead.hasPhoto) return false;
  if (opts.requirePhone && !(lead.phone && lead.phone.trim())) return false;
  if (opts.requireBio && !(lead.bio && lead.bio.trim())) return false;
  if (opts.minMessageLength && opts.minMessageLength > 0) {
    if ((lead.recentMessage || '').trim().length < opts.minMessageLength) return false;
  }
  if (opts.minMessagesCount && opts.minMessagesCount > 0) {
    if ((lead.messageCount ?? 0) < opts.minMessagesCount) return false;
  }
  if (opts.blockedKeywords && opts.blockedKeywords.length > 0) {
    const matcher = compileKeywordMatcher(opts.blockedKeywords.join(','), Boolean(opts.useRegex));
    const txt = `${lead.displayName} ${lead.username} ${lead.bio} ${lead.recentMessage || ''}`;
    if (matcher && matcher(txt)) return false;
  }
  return true;
}

export interface StandaloneCleanerResult {
  cleaned: AudienceLead[];
  totalInput: number;
  removedTotal: number;
  breakdown: Record<string, number>;
}

/**
 * C6: Standalone CSV cleaner applying 10 filters purely in memory (never touches SQLite leads table).
 */
export function filterLeadsStandalone(
  leads: AudienceLead[],
  filters: StandaloneCleanerFilters
): StandaloneCleanerResult {
  const breakdown: Record<string, number> = {
    bots: 0,
    deleted: 0,
    admins: 0,
    noUsername: 0,
    noPhoto: 0,
    noPhone: 0,
    noBio: 0,
    inactive: 0,
    blockedKeyword: 0,
    lowMessages: 0,
    duplicates: 0,
  };
  const kwMatcher = compileKeywordMatcher(filters.blockedKeywords || '', Boolean(filters.useRegex));
  const seenKeys = new Set<string>();
  const cleaned: AudienceLead[] = [];

  for (const l of leads) {
    if (filters.excludeBots && l.isBot) { breakdown.bots++; continue; }
    if (filters.excludeDeleted && l.isDeleted) { breakdown.deleted++; continue; }
    if (filters.excludeAdmins && l.isAdmin) { breakdown.admins++; continue; }
    if (filters.requireUsername && !l.username.trim()) { breakdown.noUsername++; continue; }
    if (filters.requirePhoto && !l.hasPhoto) { breakdown.noPhoto++; continue; }
    if (filters.requirePhone && !(l.phone && l.phone.trim().replace(/\D/g, '').length >= 7)) { breakdown.noPhone++; continue; }
    if (filters.requireBio && !(l.bio && l.bio.trim())) { breakdown.noBio++; continue; }
    if (filters.activeLastSeenOnly && !['online', '24h', '3d', 'week', 'recently'].includes(l.lastSeen)) { breakdown.inactive++; continue; }
    if (filters.minMessagesCount && filters.minMessagesCount > 0 && (l.messageCount ?? 0) < filters.minMessagesCount) {
      breakdown.lowMessages++;
      continue;
    }
    if (kwMatcher) {
      const txt = `${l.displayName} ${l.username} ${l.bio} ${l.recentMessage || ''}`;
      if (kwMatcher(txt)) { breakdown.blockedKeyword++; continue; }
    }
    if (filters.deduplicate) {
      const key =
        (l.userId && !l.userId.startsWith('imp-') ? `id:${l.userId}` : '') ||
        (l.username ? `u:${l.username.replace(/^@+/, '').toLowerCase()}` : '') ||
        (l.phone ? `p:${l.phone.replace(/\D/g, '')}` : `raw:${l.id}`);
      if (seenKeys.has(key)) { breakdown.duplicates++; continue; }
      seenKeys.add(key);
    }
    cleaned.push(l);
  }

  return {
    cleaned,
    totalInput: leads.length,
    removedTotal: Math.max(0, leads.length - cleaned.length),
    breakdown,
  };
}

/**
 * C7: Merge multiple uploaded CSV/lead lists and auto-clean in one pass without mutating SQLite.
 */
export function mergeAndCleanLeadLists(
  lists: AudienceLead[][],
  filters: StandaloneCleanerFilters
): StandaloneCleanerResult & { fileCount: number } {
  const combined: AudienceLead[] = [];
  for (const list of lists) {
    for (const item of list) combined.push(item);
  }
  const result = filterLeadsStandalone(combined, { ...filters, deduplicate: true });
  return { ...result, fileCount: lists.length };
}

/**
 * C8: Deterministic sorting for multi-source scraper outputs.
 */
export function sortScrapedLeads(leads: AudienceLead[], sortOrder: ScrapeSortOrder = 'default'): AudienceLead[] {
  const copy = [...leads];
  if (sortOrder === 'alpha') {
    return copy.sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username, 'ar'));
  }
  if (sortOrder === 'most_messages') {
    return copy.sort((a, b) => (b.messageCount ?? 0) - (a.messageCount ?? 0));
  }
  if (sortOrder === 'active_first') {
    const order: Record<string, number> = {
      online: 0,
      '24h': 1,
      '3d': 2,
      week: 3,
      recently: 4,
      month: 5,
      long_ago: 6,
      hidden: 7,
    };
    return copy.sort((a, b) => (order[a.lastSeen] ?? 9) - (order[b.lastSeen] ?? 9));
  }
  return copy;
}

