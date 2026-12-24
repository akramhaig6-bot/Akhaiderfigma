import type {
  AccountState,
  AudienceFilterCriteria,
  AudienceLead,
  BlacklistRule,
  DeviceFingerprint,
  ExecutionMode,
  FollowUpRule,
  InboxThread,
  ProxyNode,
  RotationAlgorithm,
  SessionFormat,
  TelegramAccount,
} from '../types/omni';
import { computeAccountHealthAndRisk } from './accountVaultLogic';
import { FLAGSHIP_FINGERPRINT_PRESETS } from '../data/flagshipFingerprints';

export interface TrustScoreInput {
  sessionAgeDays: number;
  has2FA: boolean;
  hasAvatar: boolean;
  hasBio: boolean;
  warmingHours: number;
  state: AccountState;
  proxyId?: string | null;
  residentialProxyMode?: boolean;
  unknownSessionsCount?: number;
  floodWaitEvents24h?: number;
}

const TELEGRAM_DC_HOSTS: Record<number, { ip: string; port: number }> = {
  1: { ip: '149.154.175.53', port: 443 },
  2: { ip: '149.154.167.51', port: 443 },
  3: { ip: '149.154.175.100', port: 443 },
  4: { ip: '149.154.167.91', port: 443 },
  5: { ip: '91.108.56.130', port: 443 },
};

function decodeBase64Any(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeBase64Standard(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function buildGramJsStringSession(dcId: number, ip: string, port: number, authKey: Uint8Array): string {
  if (authKey.length !== 256) {
    throw new Error('طول مفتاح المصادقة (AuthKey) يجب أن يكون 256 بايت.');
  }
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error('عنوان IPv4 الخاص بمركز البيانات غير صالح.');
  }
  const payload = new Uint8Array(1 + 4 + 2 + 256);
  payload[0] = dcId;
  payload.set(octets, 1);
  payload[5] = (port >> 8) & 0xff;
  payload[6] = port & 0xff;
  payload.set(authKey, 7);
  return `1${encodeBase64Standard(payload)}`;
}

export function convertSessionInputToGramJs(
  rawInput: string,
  format: SessionFormat
): { sessionString: string; detectedFormat: SessionFormat; dcId?: number } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('نص الجلسة فارغ.');
  }

  if (format === 'TData') {
    throw new Error(
      'ملفات TData مجلد ثنائي على القرص؛ استخرج session_string أو JSON من أداة التصدير ثم استوردها بصيغة JSON أو Pyrogram/Telethon.'
    );
  }

  if (format === 'JSON' || trimmed.startsWith('{')) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new Error('صيغة ملف JSON غير صالحة.');
    }
    const candidateStr =
      (typeof parsed.sessionString === 'string' && parsed.sessionString) ||
      (typeof parsed.session_string === 'string' && parsed.session_string) ||
      (typeof parsed.string_session === 'string' && parsed.string_session);
    if (candidateStr) {
      return convertSessionInputToGramJs(candidateStr, candidateStr.startsWith('1') ? 'StringSession' : 'Pyrogram');
    }

    const dcId = Number(parsed.dcId ?? parsed.dc_id ?? 2);
    const authHex =
      (typeof parsed.authKeyHex === 'string' && parsed.authKeyHex) ||
      (typeof parsed.auth_key === 'string' && parsed.auth_key) ||
      '';
    if (authHex.length === 512) {
      const keyBytes = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        keyBytes[i] = parseInt(authHex.slice(i * 2, i * 2 + 2), 16);
      }
      const dcInfo = TELEGRAM_DC_HOSTS[dcId] ?? TELEGRAM_DC_HOSTS[2];
      return {
        sessionString: buildGramJsStringSession(
          dcId,
          typeof parsed.serverAddress === 'string' ? parsed.serverAddress : dcInfo.ip,
          Number(parsed.port ?? dcInfo.port),
          keyBytes
        ),
        detectedFormat: 'JSON',
        dcId,
      };
    }
    throw new Error('لم يتم العثور على session_string أو auth_key صالح داخل بيانات JSON.');
  }

  // Telethon & GramJS share '1' + base64(dcId + ip(4/16) + port(2) + authKey(256))
  if (trimmed.startsWith('1') && (format === 'StringSession' || format === 'Telethon')) {
    const rawBytes = decodeBase64Any(trimmed.slice(1));
    if (rawBytes.length === 263 || rawBytes.length === 275) {
      return {
        sessionString: `1${encodeBase64Standard(rawBytes)}`,
        detectedFormat: format,
        dcId: rawBytes[0],
      };
    }
  }

  // Pyrogram StringSession v2 (271 bytes: dc(1)+api_id(4)+test(1)+auth_key(256)+user_id(8)+is_bot(1))
  // or v1 (262 bytes: dc(1)+test(1)+auth_key(256)+user_id(4) / 267 bytes)
  const pyroBytes = decodeBase64Any(trimmed);
  if (pyroBytes.length === 271) {
    const dcId = pyroBytes[0];
    const authKey = pyroBytes.slice(6, 262);
    const dcInfo = TELEGRAM_DC_HOSTS[dcId] ?? TELEGRAM_DC_HOSTS[2];
    return {
      sessionString: buildGramJsStringSession(dcId, dcInfo.ip, dcInfo.port, authKey),
      detectedFormat: 'Pyrogram',
      dcId,
    };
  }
  if (pyroBytes.length === 262 || pyroBytes.length === 266 || pyroBytes.length === 267) {
    const dcId = pyroBytes[0];
    const offset = pyroBytes.length === 262 ? 2 : 6;
    const authKey = pyroBytes.slice(offset, offset + 256);
    if (authKey.length === 256) {
      const dcInfo = TELEGRAM_DC_HOSTS[dcId] ?? TELEGRAM_DC_HOSTS[2];
      return {
        sessionString: buildGramJsStringSession(dcId, dcInfo.ip, dcInfo.port, authKey),
        detectedFormat: 'Pyrogram',
        dcId,
      };
    }
  }

  // Fallback for GramJS/Telethon pasted when format dropdown left on Pyrogram
  if (trimmed.startsWith('1')) {
    const rawBytes = decodeBase64Any(trimmed.slice(1));
    if (rawBytes.length === 263 || rawBytes.length === 275) {
      return {
        sessionString: `1${encodeBase64Standard(rawBytes)}`,
        detectedFormat: 'Telethon',
        dcId: rawBytes[0],
      };
    }
  }

  throw new Error('تعذر فك تشفير صيغة الجلسة — تأكد من صحة StringSession أو اختر الصيغة المطابقة.');
}

function encodeBase64Url(bytes: Uint8Array, withPadding: boolean): string {
  const b64 = encodeBase64Standard(bytes).replace(/\+/g, '-').replace(/\//g, '_');
  return withPadding ? b64 : b64.replace(/=+$/, '');
}

/**
 * Converts a GramJS StringSession ('1' + base64(dc(1) + ip(4|16) + port(2) + authKey(256)))
 * into Telethon StringSession (version '1' + URL-safe base64 with padding) or
 * Pyrogram v2 StringSession (271-byte big-endian struct, URL-safe base64 without padding).
 */
export function convertGramJsSessionToFormat(
  gramJsSession: string,
  targetFormat: 'StringSession' | 'Telethon' | 'Pyrogram',
  options?: { apiId?: number; userId?: string | number | bigint; testMode?: boolean; isBot?: boolean }
): { payload: string; dcId: number; byteLength: number } {
  const normalized = convertSessionInputToGramJs(gramJsSession, 'StringSession').sessionString;
  if (!normalized.startsWith('1')) {
    throw new Error('جلسة GramJS غير صالحة للتحويل.');
  }
  const rawBytes = decodeBase64Any(normalized.slice(1));
  if (rawBytes.length !== 263 && rawBytes.length !== 275) {
    throw new Error('طول بايتات جلسة GramJS غير مطابق للمعيار (263 أو 275 بايت).');
  }
  const dcId = rawBytes[0];
  if (!Number.isInteger(dcId) || dcId < 1 || dcId > 5) {
    throw new Error(`معرف مركز البيانات (DC ${dcId}) غير صالح.`);
  }

  if (targetFormat === 'StringSession') {
    return { payload: normalized, dcId, byteLength: rawBytes.length };
  }

  if (targetFormat === 'Telethon') {
    // Telethon StringSession uses identical binary layout to GramJS ('1' + urlsafe base64)
    return {
      payload: `1${encodeBase64Url(rawBytes, true)}`,
      dcId,
      byteLength: rawBytes.length,
    };
  }

  // Pyrogram v2: struct.pack('>BI?256sQ?', dc_id, api_id, test_mode, auth_key, user_id, is_bot)
  const ipLen = rawBytes.length === 275 ? 16 : 4;
  const authKey = rawBytes.slice(1 + ipLen + 2, 1 + ipLen + 2 + 256);
  if (authKey.length !== 256) {
    throw new Error('مفتاح المصادقة (AuthKey) داخل الجلسة غير مكتمل (يلزم 256 بايت).');
  }
  const pyroBuf = new Uint8Array(271);
  const view = new DataView(pyroBuf.buffer);
  const apiIdNum = Number.isFinite(options?.apiId) && (options?.apiId as number) > 0 ? Math.floor(options!.apiId!) : 0;
  let userIdBig = 0n;
  if (options?.userId !== undefined && options.userId !== null && `${options.userId}`.trim() !== '') {
    try {
      userIdBig = BigInt(options.userId);
      if (userIdBig < 0n) userIdBig = 0n;
    } catch {
      userIdBig = 0n;
    }
  }

  pyroBuf[0] = dcId;
  view.setUint32(1, apiIdNum >>> 0, false);
  pyroBuf[5] = options?.testMode ? 1 : 0;
  pyroBuf.set(authKey, 6);
  view.setBigUint64(262, userIdBig, false);
  pyroBuf[270] = options?.isBot ? 1 : 0;

  return {
    payload: encodeBase64Url(pyroBuf, false),
    dcId,
    byteLength: pyroBuf.length,
  };
}

export function calculateTrustScore(input: TrustScoreInput): number {
  const hasExplicitProxy = input.proxyId !== undefined || input.residentialProxyMode !== undefined;
  return computeAccountHealthAndRisk({
    sessionAgeDays: input.sessionAgeDays,
    has2FA: input.has2FA,
    hasAvatar: input.hasAvatar,
    hasBio: input.hasBio,
    warmingHours: input.warmingHours,
    state: input.state,
    proxyId: input.proxyId,
    residentialProxyMode: hasExplicitProxy ? Boolean(input.residentialProxyMode) : true,
    unknownSessionsCount: input.unknownSessionsCount,
    floodWaitEvents24h: input.floodWaitEvents24h,
  }).healthScore;
}

export function isEligibleForProduction(
  account: TelegramAccount,
  minTrustThreshold = 65,
  mode: 'adder' | 'dm' = 'adder'
): boolean {
  const hasRoute = account.proxyId !== null || Boolean(account.residentialProxyMode);
  const dmCap = account.dailyDmsCap ?? 15;
  const hasQuota =
    mode === 'dm'
      ? (dmCap > 0 ? account.dailyDmsUsed < dmCap : true)
      : account.dailyAddsUsed < account.dailyAddsCap;
  return (
    account.state === 'Active' &&
    account.trustScore >= minTrustThreshold &&
    hasQuota &&
    hasRoute
  );
}

export function filterAudienceLeads(
  leads: AudienceLead[],
  criteria: AudienceFilterCriteria,
  blacklist: BlacklistRule[]
): AudienceLead[] {
  const query = criteria.searchQuery.trim().toLowerCase();
  const customBlocked = criteria.blockedKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  const globalKeywords = criteria.excludeGlobalBlacklist
    ? blacklist.filter((b) => b.type === 'keyword').map((b) => b.value.toLowerCase())
    : [];
  const globalIds = criteria.excludeGlobalBlacklist
    ? new Set(blacklist.filter((b) => b.type === 'userId').map((b) => b.value))
    : new Set<string>();
  const globalUsernames = criteria.excludeGlobalBlacklist
    ? new Set(blacklist.filter((b) => b.type === 'username').map((b) => b.value.toLowerCase()))
    : new Set<string>();

  const allBlockedKeywords = [...customBlocked, ...globalKeywords];

  const allowedLastSeen: Record<AudienceFilterCriteria['lastSeenWindow'], Set<AudienceLead['lastSeen']>> = {
    all: new Set(['online', '24h', '3d', 'week', 'month', 'recently', 'long_ago', 'hidden']),
    online: new Set(['online']),
    '24h': new Set(['online', '24h']),
    '3d': new Set(['online', '24h', '3d']),
    week: new Set(['online', '24h', '3d', 'week']),
    month: new Set(['online', '24h', '3d', 'week', 'month', 'recently']),
    recently: new Set(['online', '24h', '3d', 'week', 'recently']),
    long_ago: new Set(['online', '24h', '3d', 'week', 'month', 'recently', 'long_ago']),
    hidden: new Set(['hidden']),
  };

  let blockedRegex: RegExp | null = null;
  if (criteria.useRegex && criteria.blockedKeywords.length > 0) {
    const rawPattern = criteria.blockedKeywords.join('|').trim();
    const unsafe =
      rawPattern.length > 200 ||
      /\\[1-9]/.test(rawPattern) ||
      /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*[+*{]/.test(rawPattern) ||
      /\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*[+*{]/.test(rawPattern) ||
      /(?:\.\*){2,}|(?:\.\+){2,}/.test(rawPattern);
    if (rawPattern && !unsafe) {
      try {
        blockedRegex = new RegExp(rawPattern, 'i');
      } catch {
        blockedRegex = null;
      }
    }
  }

  return leads.filter((lead) => {
    if (criteria.excludeBots && lead.isBot) return false;
    if (criteria.excludeAdmins && lead.isAdmin) return false;
    if (criteria.excludeDeleted && lead.isDeleted) return false;
    if (criteria.requireUsername && !lead.username.trim()) return false;
    if (criteria.requirePhoto && !lead.hasPhoto) return false;
    if (criteria.requirePhone && !(lead.phone && lead.phone.trim())) return false;
    if (criteria.requireBio && !(lead.bio && lead.bio.trim())) return false;
    if (criteria.premiumOnly && !lead.isPremium) return false;
    if (!allowedLastSeen[criteria.lastSeenWindow].has(lead.lastSeen)) return false;

    if (typeof criteria.minAiScore === 'number' && criteria.minAiScore > 0) {
      if ((lead.aiScore ?? -1) < criteria.minAiScore) return false;
    }

    if (typeof criteria.minMessagesCount === 'number' && criteria.minMessagesCount > 0) {
      if ((lead.messageCount ?? 0) < criteria.minMessagesCount) return false;
    }

    if (criteria.aiLanguage && criteria.aiLanguage !== 'all') {
      if ((lead.aiLanguage ?? '').toLowerCase() !== criteria.aiLanguage.toLowerCase()) return false;
    }

    if (criteria.excludeGlobalBlacklist) {
      if (globalIds.has(lead.userId)) return false;
      const cleanU = lead.username.toLowerCase().replace(/^@/, '');
      if (
        lead.username &&
        (globalUsernames.has(lead.username.toLowerCase()) || globalUsernames.has(`@${cleanU}`) || globalUsernames.has(cleanU))
      ) {
        return false;
      }
    }

    const combinedText = `${lead.displayName} ${lead.bio} ${lead.username} ${lead.recentMessage ?? ''}`.toLowerCase();
    if (blockedRegex && blockedRegex.test(combinedText)) return false;
    if (!criteria.useRegex) {
      for (const kw of allBlockedKeywords) {
        if (combinedText.includes(kw)) return false;
      }
    } else {
      for (const kw of globalKeywords) {
        if (combinedText.includes(kw)) return false;
      }
    }

    if (query) {
      const searchable = `${lead.displayName} ${lead.username} ${lead.bio} ${lead.sourceGroup} ${(lead.tags ?? []).join(' ')} ${lead.notes ?? ''}`.toLowerCase();
      if (!searchable.includes(query)) return false;
    }

    return true;
  });
}

export function selectNextWorkerAccount(
  accounts: TelegramAccount[],
  algorithm: RotationAlgorithm,
  currentIndex: number,
  minTrustThreshold = 65,
  mode: 'adder' | 'dm' = 'adder'
): { account: TelegramAccount | null; nextIndex: number; batchSize: number } {
  const eligible = accounts.filter((acc) => isEligibleForProduction(acc, minTrustThreshold, mode));
  if (eligible.length === 0) {
    return { account: null, nextIndex: 0, batchSize: 0 };
  }

  const getHeadroom = (a: TelegramAccount) =>
    mode === 'dm'
      ? Math.max(0, (a.dailyDmsCap || 0) - (a.dailyDmsUsed || 0))
      : Math.max(0, a.dailyAddsCap - a.dailyAddsUsed);

  if (algorithm === 'weighted-health') {
    const sorted = [...eligible].sort((a, b) => {
      const aHeadroom = getHeadroom(a);
      const bHeadroom = getHeadroom(b);
      return b.trustScore * 2 + bHeadroom - (a.trustScore * 2 + aHeadroom);
    });
    return { account: sorted[0], nextIndex: (currentIndex + 1) % eligible.length, batchSize: 3 };
  }

  if (algorithm === 'dynamic-batch') {
    const idx = currentIndex % eligible.length;
    const chosen = eligible[idx];
    const remainingCap = Math.max(1, getHeadroom(chosen));
    const batchSize = Math.min(remainingCap, 2 + (idx % 4));
    return { account: chosen, nextIndex: (idx + 1) % eligible.length, batchSize };
  }

  const idx = currentIndex % eligible.length;
  return { account: eligible[idx], nextIndex: (idx + 1) % eligible.length, batchSize: 1 };
}

export function handleFloodWaitException(
  accounts: TelegramAccount[],
  accountId: string,
  waitSeconds: number
): { updatedAccounts: TelegramAccount[]; handoffAccount: TelegramAccount | null } {
  const updatedAccounts = accounts.map((acc) => {
    if (acc.id !== accountId) return acc;
    return {
      ...acc,
      state: 'FloodWait' as const,
      floodWaitSeconds: Math.max(10, waitSeconds),
    };
  });
  const { account: handoffAccount } = selectNextWorkerAccount(updatedAccounts, 'round-robin', 0, 65);
  return { updatedAccounts, handoffAccount };
}

export function handlePeerFloodException(
  accounts: TelegramAccount[],
  accountId: string,
  nowMs = Date.now()
): TelegramAccount[] {
  const quarantineMs = 72 * 60 * 60 * 1000;
  const quarantineUntilIso = new Date(nowMs + quarantineMs).toISOString();
  return accounts.map((acc) => {
    if (acc.id !== accountId) return acc;
    return {
      ...acc,
      state: 'Quarantined' as const,
      quarantineUntilIso,
      spamBotSummary: 'تم رصد PeerFloodError — حجر صحي تلقائي لمدة 72 ساعة وجدولة فحص @SpamBot',
      trustScore: Math.max(10, acc.trustScore - 25),
    };
  });
}

export function handlePrivacyRestrictedException(
  leads: AudienceLead[],
  leadId: string
): { updatedLeads: AudienceLead[]; movedLead: AudienceLead | null } {
  let movedLead: AudienceLead | null = null;
  const updatedLeads = leads.map((lead) => {
    if (lead.id !== leadId) return lead;
    movedLead = { ...lead, inDmFallbackQueue: true };
    return movedLead;
  });
  return { updatedLeads, movedLead };
}

export function handleProxyDropException(
  accounts: TelegramAccount[],
  proxies: ProxyNode[],
  accountId: string,
  options?: { maxAccountsPerProxy?: number }
): { updatedAccounts: TelegramAccount[]; updatedProxies: ProxyNode[]; failoverProxy: ProxyNode | null } {
  const target = accounts.find((a) => a.id === accountId);
  const deadProxyId = target?.proxyId ?? null;
  const maxCap = Math.max(1, options?.maxAccountsPerProxy ?? 10);
  const nowMs = Date.now();
  const candidates = proxies
    .filter((p) => {
      if (p.id === deadProxyId) return false;
      if (p.protocol === 'HTTP') return false;
      if (p.disabled || p.quarantineReason) return false;
      if (p.expiresAt) {
        const exp = Date.parse(p.expiresAt);
        if (Number.isFinite(exp) && exp <= nowMs) return false;
      }
      return p.status === 'standby' || p.status === 'online';
    })
    .filter((p) => p.assignedAccountCount < maxCap)
    .sort((a, b) => {
      // Prefer standby first, then least loaded, then lowest latency
      const aStandby = a.status === 'standby' ? 0 : 1;
      const bStandby = b.status === 'standby' ? 0 : 1;
      if (aStandby !== bStandby) return aStandby - bStandby;
      if (a.assignedAccountCount !== b.assignedAccountCount) {
        return a.assignedAccountCount - b.assignedAccountCount;
      }
      return (a.latencyMs || 9999) - (b.latencyMs || 9999);
    });

  const standbyProxy = candidates[0] ?? null;

  const updatedProxies = proxies.map((p) => {
    if (p.id === deadProxyId) {
      return { ...p, status: 'dead' as const, assignedAccountCount: Math.max(0, p.assignedAccountCount - 1) };
    }
    if (standbyProxy && p.id === standbyProxy.id) {
      return { ...p, status: 'online' as const, assignedAccountCount: p.assignedAccountCount + 1 };
    }
    return p;
  });

  const updatedAccounts = accounts.map((acc) => {
    if (acc.id !== accountId) return acc;
    if (standbyProxy) {
      return {
        ...acc,
        proxyId: standbyProxy.id,
        state: acc.state === 'Proxy Dead' ? ('Active' as const) : acc.state,
      };
    }
    return {
      ...acc,
      state: 'Proxy Dead' as const,
    };
  });

  return { updatedAccounts, updatedProxies, failoverProxy: standbyProxy };
}

export function resolveSpintax(template: string, variables: Record<string, string> = {}, seed = 0): string {
  let output = template;
  let counter = seed;

  const braceRegex = /\{([^{}]+)\}/g;
  for (let pass = 0; pass < 4; pass++) {
    let replaced = false;
    output = output.replace(braceRegex, (full, inner: string) => {
      if (!inner.includes('|')) {
        const key = inner.trim();
        if (key in variables) {
          replaced = true;
          return variables[key];
        }
        return full;
      }
      const choices = inner.split('|');
      const choice = choices[counter % choices.length] ?? choices[0];
      counter += 1;
      replaced = true;
      return choice;
    });
    if (!replaced) break;
  }

  return output;
}

export function getModeDelayRange(mode: ExecutionMode): { minSec: number; maxSec: number; label: string } {
  switch (mode) {
    case 'conservative':
      return { minSec: 45, maxSec: 90, label: 'الوضع الآمن (Conservative)' };
    case 'balanced':
      return { minSec: 20, maxSec: 45, label: 'الوضع المتوازن (Balanced)' };
    case 'aggressive':
      return { minSec: 8, maxSec: 18, label: 'الوضع السريع (Aggressive)' };
  }
}

export function generateRandomDeviceFingerprint(seed = 0): DeviceFingerprint {
  const idx = Math.abs(Math.floor(seed)) % FLAGSHIP_FINGERPRINT_PRESETS.length;
  const preset = FLAGSHIP_FINGERPRINT_PRESETS[idx];
  return {
    deviceModel: preset.deviceModel,
    systemVersion: preset.systemVersion,
    appVersion: preset.appVersion,
    langCode: preset.langCode,
  };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvLeads(csvText: string, defaultSource = 'CSV Import'): AudienceLead[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstLower = lines[0].toLowerCase();
  const hasHeader =
    firstLower.includes('userid') ||
    firstLower.includes('username') ||
    firstLower.includes('phone') ||
    firstLower.includes('name');

  const headers = hasHeader
    ? splitCsvLine(lines[0]).map((h) => h.toLowerCase())
    : ['username', 'displayname', 'phone', 'bio'];

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const leads: AudienceLead[] = [];

  for (let i = 0; i < dataLines.length; i++) {
    const cols = splitCsvLine(dataLines[i]);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] ?? '';
    });

    const rawUsername = row.username || row.user || (cols[0]?.startsWith('@') ? cols[0] : '');
    const username = rawUsername ? (rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`) : '';
    const displayName = row.displayname || row.name || username || row.phone || `عضو ${i + 1}`;
    const userId = row.userid || row.id || `csv-${Date.now()}-${i}`;
    if (!username && !row.phone && !row.userid && !row.displayname && !row.name) continue;

    leads.push({
      id: `lead-${userId}`,
      userId,
      username,
      displayName,
      bio: row.bio || '',
      phone: row.phone || undefined,
      isBot: row.isbot === 'true' || username.toLowerCase().endsWith('bot'),
      isAdmin: row.isadmin === 'true',
      isDeleted: false,
      hasPhoto: Boolean(row.hasphoto === 'true'),
      isPremium: Boolean(row.ispremium === 'true'),
      lastSeen: 'recently',
      sourceGroup: row.sourcegroup || defaultSource,
      inDmFallbackQueue: false,
    });
  }
  return leads;
}

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const WEEKDAY_EN_TO_AR: Record<string, string> = {
  Sun: 'الأحد',
  Mon: 'الإثنين',
  Tue: 'الثلاثاء',
  Wed: 'الأربعاء',
  Thu: 'الخميس',
  Fri: 'الجمعة',
  Sat: 'السبت',
};

function resolveClockInTimezone(now: Date, timezone?: string): { dayName: string; hhmm: string; hour: number; timezone: string } {
  const safeTz = timezone && timezone.trim() && !timezone.includes('/Invalid') ? timezone.trim() : 'UTC';
  if (safeTz !== 'UTC') {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const map: Record<string, string> = {};
      for (const p of parts) map[p.type] = p.value;
      const dayName = (map.weekday && WEEKDAY_EN_TO_AR[map.weekday]) || ARABIC_WEEKDAYS[now.getDay()];
      const hhRaw = map.hour === '24' ? '00' : (map.hour ?? '00');
      const mmRaw = map.minute ?? '00';
      return {
        dayName,
        hhmm: `${hhRaw.padStart(2, '0')}:${mmRaw.padStart(2, '0')}`,
        hour: Number(hhRaw),
        timezone: safeTz,
      };
    } catch {
      // fall through to UTC clock
    }
  }
  const dayName = ARABIC_WEEKDAYS[now.getUTCDay()];
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const mm = String(now.getUTCMinutes()).padStart(2, '0');
  return {
    dayName,
    hhmm: `${hh}:${mm}`,
    hour: now.getUTCHours(),
    timezone: 'UTC',
  };
}

function isClockInWindow(
  clock: { dayName: string; hhmm: string },
  win: { startHour: string; endHour: string; activeDays?: string[] }
): { ok: boolean; reason?: 'outside_days' | 'outside_hours' } {
  if (Array.isArray(win.activeDays) && win.activeDays.length > 0 && !win.activeDays.includes(clock.dayName)) {
    return { ok: false, reason: 'outside_days' };
  }
  if (win.startHour <= win.endHour) {
    return clock.hhmm >= win.startHour && clock.hhmm <= win.endHour
      ? { ok: true }
      : { ok: false, reason: 'outside_hours' };
  }
  return clock.hhmm >= win.startHour || clock.hhmm <= win.endHour
    ? { ok: true }
    : { ok: false, reason: 'outside_hours' };
}

export interface EffectiveWindowResult {
  allowed: boolean;
  reason: 'allowed' | 'disabled' | 'night_lock' | 'account_window' | 'global_schedule' | 'outside_days' | 'outside_hours';
  reasonAr: string;
  timezone: string;
  localDayName: string;
  localTimeHHMM: string;
}

/**
 * Unified Effective Time Window (Decision #6 / Feature 4.8).
 * Merges: global WorkSchedule + Night Lock (00:00–06:00 always respected) + optional per-account custom window.
 * If both global and custom account window exist, passing EITHER suffices (unless Night Lock is active).
 */
export function effectiveWindow(
  account: { customWindow?: { startHour: string; endHour: string; activeDays?: string[]; timezone?: string } | null } | null | undefined,
  globalSchedule: {
    enabled: boolean;
    startHour: string;
    endHour: string;
    activeDays: string[];
    timezone?: string;
    nightLockEnabled?: boolean;
    nightLockStartHour?: string;
    nightLockEndHour?: string;
  },
  now = new Date()
): EffectiveWindowResult {
  const tz = account?.customWindow?.timezone || globalSchedule.timezone || 'UTC';
  const clock = resolveClockInTimezone(now, tz);

  // Night Lock (default 00:00–06:00) is ALWAYS respected when enabled
  if (globalSchedule.nightLockEnabled) {
    const nlStart = globalSchedule.nightLockStartHour || '00:00';
    const nlEnd = globalSchedule.nightLockEndHour || '06:00';
    const nightCheck = isClockInWindow(clock, { startHour: nlStart, endHour: nlEnd });
    if (nightCheck.ok) {
      return {
        allowed: false,
        reason: 'night_lock',
        reasonAr: `قفل الليل مفعّل (${nlStart}–${nlEnd}) — التوقيت الحالي ${clock.hhmm} (${clock.timezone})`,
        timezone: clock.timezone,
        localDayName: clock.dayName,
        localTimeHHMM: clock.hhmm,
      };
    }
  }

  const hasCustom = Boolean(account?.customWindow?.startHour && account?.customWindow?.endHour);
  if (hasCustom && account?.customWindow) {
    const customCheck = isClockInWindow(clock, account.customWindow);
    if (customCheck.ok) {
      return {
        allowed: true,
        reason: 'account_window',
        reasonAr: `ضمن نافذة الحساب الخاصة (${account.customWindow.startHour}–${account.customWindow.endHour})`,
        timezone: clock.timezone,
        localDayName: clock.dayName,
        localTimeHHMM: clock.hhmm,
      };
    }
    if (!globalSchedule.enabled) {
      return {
        allowed: false,
        reason: customCheck.reason || 'outside_hours',
        reasonAr:
          customCheck.reason === 'outside_days'
            ? `خارج أيام نافذة الحساب الخاصة (${clock.dayName})`
            : `خارج ساعات نافذة الحساب الخاصة (${account.customWindow.startHour}–${account.customWindow.endHour})`,
        timezone: clock.timezone,
        localDayName: clock.dayName,
        localTimeHHMM: clock.hhmm,
      };
    }
  }

  if (!globalSchedule.enabled) {
    return {
      allowed: true,
      reason: 'disabled',
      reasonAr: 'الجدول الزمني العام معطّل (متاح 24/7)',
      timezone: clock.timezone,
      localDayName: clock.dayName,
      localTimeHHMM: clock.hhmm,
    };
  }

  const globalClock = resolveClockInTimezone(now, globalSchedule.timezone || 'UTC');
  const globalCheck = isClockInWindow(globalClock, globalSchedule);
  if (globalCheck.ok) {
    return {
      allowed: true,
      reason: 'global_schedule',
      reasonAr: `ضمن ساعات العمل العامة (${globalSchedule.startHour}–${globalSchedule.endHour})`,
      timezone: globalClock.timezone,
      localDayName: globalClock.dayName,
      localTimeHHMM: globalClock.hhmm,
    };
  }

  return {
    allowed: false,
    reason: globalCheck.reason || 'outside_hours',
    reasonAr:
      globalCheck.reason === 'outside_days'
        ? `خارج أيام العمل النشطة (${globalClock.dayName})`
        : `خارج ساعات العمل (${globalSchedule.startHour}–${globalSchedule.endHour})`,
    timezone: globalClock.timezone,
    localDayName: globalClock.dayName,
    localTimeHHMM: globalClock.hhmm,
  };
}

export function isWithinWorkSchedule(
  schedule: { enabled: boolean; startHour: string; endHour: string; activeDays: string[]; timezone?: string; nightLockEnabled?: boolean },
  now = new Date()
): boolean {
  return effectiveWindow(null, schedule, now).allowed;
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const escaped = raw.replace(/"/g, '""');
  const needsPrefix = /^[=+\-@\t\r]/.test(escaped);
  return `"${needsPrefix ? `'${escaped}` : escaped}"`;
}

export function normalizeTelegramHandle(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^-?\d+$/.test(trimmed)) return trimmed;
  // Preserve private invite links (t.me/+HASH or t.me/joinchat/HASH)
  const inviteMatch = trimmed.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(\+[a-zA-Z0-9_-]+|joinchat\/[a-zA-Z0-9_-]+)/i);
  if (inviteMatch?.[1]) return `https://t.me/${inviteMatch[1]}`;
  const tmeMatch = trimmed.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]+)/i);
  if (tmeMatch?.[1]) return `@${tmeMatch[1]}`;
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

export function parseTelegramInviteHash(input: string): string | null {
  const m = input.trim().match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([a-zA-Z0-9_-]+)/i);
  return m?.[1] ?? null;
}

export function isLeadBlacklisted(
  lead: Pick<AudienceLead, 'userId' | 'username' | 'displayName' | 'bio'> & { phone?: string },
  blacklist: BlacklistRule[],
  targetScope: 'global' | 'adder' | 'adder_only' | 'dm' = 'global'
): boolean {
  if (blacklist.length === 0) return false;
  const leadUsername = (lead.username || '').trim().toLowerCase().replace(/^@/, '');
  const leadPhone = (lead.phone || '').replace(/\D+/g, '');
  const combined = `${lead.displayName || ''} ${lead.bio || ''} ${lead.username || ''}`.toLowerCase();
  for (const rule of blacklist) {
    const ruleScope = rule.scope ?? 'global';
    // Scope matching (Decision #2 & #3):
    // - 'global' blocks EVERYTHING.
    // - 'adder' / 'adder_only' blocks ONLY 'adder' / 'adder_only' (NEVER blocks 'dm'!).
    // - 'dm' blocks ONLY 'dm'.
    if (ruleScope !== 'global') {
      const ruleIsAdder = ruleScope === 'adder' || ruleScope === 'adder_only';
      const targetIsAdder = targetScope === 'adder' || targetScope === 'adder_only';
      if (targetScope === 'global') {
        // When checking strictly global blacklist, skip scoped rules
        continue;
      }
      if (ruleIsAdder && !targetIsAdder) continue;
      if (ruleScope === 'dm' && targetScope !== 'dm') continue;
    }

    const val = rule.value.trim().toLowerCase();
    if (!val) continue;
    if (rule.type === 'userId' && lead.userId === rule.value.trim()) return true;
    if (rule.type === 'username' && leadUsername === val.replace(/^@/, '')) {
      return true;
    }
    if (rule.type === 'phone') {
      const ruleDigits = val.replace(/\D+/g, '');
      if (ruleDigits && leadPhone && leadPhone === ruleDigits) return true;
    }
    if (rule.type === 'keyword' && combined.includes(val)) return true;
  }
  return false;
}

export function shouldAutoReleaseQuarantine(
  account: Pick<TelegramAccount, 'state' | 'quarantineUntilIso'>,
  nowMs = Date.now()
): boolean {
  if (account.state !== 'Quarantined' || !account.quarantineUntilIso) return false;
  const ts = Date.parse(account.quarantineUntilIso);
  return Number.isFinite(ts) && ts <= nowMs;
}

export function shouldSendFollowUp(
  thread: Pick<InboxThread, 'status' | 'messages' | 'lastOutboundAt' | 'followUpSent' | 'accountId' | 'peerId'>,
  delayHours: number,
  nowMs = Date.now()
): boolean {
  if (thread.followUpSent || thread.status === 'converted') return false;
  if (!thread.accountId || !thread.peerId) return false;
  if (!thread.lastOutboundAt) return false;
  const lastMsg = thread.messages[thread.messages.length - 1];
  if (lastMsg && lastMsg.sender === 'lead') return false;
  const sentTs = Date.parse(thread.lastOutboundAt);
  if (!Number.isFinite(sentTs)) return false;
  return nowMs - sentTs >= Math.max(1, delayHours) * 3600 * 1000;
}

export function shouldSendMultiStepFollowUp(
  thread: Pick<InboxThread, 'status' | 'messages' | 'lastOutboundAt' | 'followUpSent' | 'followUpStep' | 'accountId' | 'peerId'> & {
    followUpPaused?: boolean;
  },
  rule: FollowUpRule,
  nowMs = Date.now(),
  context?: {
    crmMeta?: { dealStage?: string; inboxState?: string; snoozeUntil?: string | null };
    isBlacklisted?: boolean;
    optOutDetected?: boolean;
  }
): { due: boolean; nextStepIndex: number; message: string; isFinalStep: boolean; blockedReason?: string } {
  if (!rule.enabled) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'rule_disabled' };
  }
  if (thread.followUpPaused) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'thread_paused' };
  }
  if (thread.status === 'converted') {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'converted' };
  }
  if (context?.isBlacklisted) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'blacklisted' };
  }
  if ((rule.stopOnOptOut !== false) && context?.optOutDetected) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'opt_out' };
  }
  if (rule.stopOnCrmClosed !== false && context?.crmMeta) {
    const stage = String(context.crmMeta.dealStage || '').toLowerCase();
    const state = String(context.crmMeta.inboxState || '').toLowerCase();
    if (stage === 'won' || stage === 'lost' || stage === 'unsubscribed') {
      return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: `crm_${stage}` };
    }
    if (state === 'done' || state === 'archived') {
      return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: `inbox_${state}` };
    }
    if (state === 'snoozed' && context.crmMeta.snoozeUntil) {
      const snTs = Date.parse(context.crmMeta.snoozeUntil);
      if (Number.isFinite(snTs) && snTs > nowMs) {
        return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'snoozed' };
      }
    }
  }
  if (!thread.accountId || !thread.peerId || !thread.lastOutboundAt) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'missing_peer' };
  }
  const lastMsg = thread.messages[thread.messages.length - 1];
  if (rule.stopOnReply !== false && lastMsg && lastMsg.sender === 'lead') {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'lead_replied' };
  }
  const steps =
    Array.isArray(rule.steps) && rule.steps.length > 0
      ? rule.steps.filter((s) => s.message.trim().length > 0)
      : rule.message.trim()
      ? [{ delayHours: rule.delayHours || 24, message: rule.message.trim() }]
      : [];

  if (steps.length === 0) {
    return { due: false, nextStepIndex: 0, message: '', isFinalStep: false, blockedReason: 'no_steps' };
  }

  const currentStep = thread.followUpStep ?? (thread.followUpSent ? 1 : 0);
  if (currentStep >= steps.length) {
    return { due: false, nextStepIndex: currentStep, message: '', isFinalStep: true, blockedReason: 'completed' };
  }

  const stepCfg = steps[currentStep];
  const sentTs = Date.parse(thread.lastOutboundAt);
  if (!Number.isFinite(sentTs)) {
    return { due: false, nextStepIndex: currentStep, message: '', isFinalStep: false, blockedReason: 'invalid_time' };
  }

  const due = nowMs - sentTs >= Math.max(1, stepCfg.delayHours) * 3600 * 1000;
  return {
    due,
    nextStepIndex: currentStep + 1,
    message: stepCfg.message,
    isFinalStep: currentStep + 1 >= steps.length,
  };
}

export interface ParsedProxyLine {
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
  country: string;
}

export function parseBulkProxies(rawText: string, defaultProtocol: 'SOCKS5' | 'HTTP' | 'MTProto' = 'SOCKS5'): ParsedProxyLine[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#'));

  const results: ParsedProxyLine[] = [];
  for (const line of lines) {
    // MTProto link format: https://t.me/proxy?server=...&port=...&secret=... or tg://proxy?...
    if (line.includes('server=') && line.includes('port=')) {
      try {
        const normalizedUrl = line.replace(/^tg:\/\//i, 'https://t.me/');
        const u = new URL(normalizedUrl);
        const host = u.searchParams.get('server') || '';
        const port = Number(u.searchParams.get('port'));
        const secret = u.searchParams.get('secret') || undefined;
        if (host && port >= 1 && port <= 65535) {
          results.push({ protocol: 'MTProto', host, port, secret, country: 'MTProto' });
        }
      } catch {
        // ignore invalid line
      }
      continue;
    }

    // URL style: socks5://user:pass@host:port or http://host:port
    if (/^(socks5|socks|http|https):\/\//i.test(line)) {
      try {
        const u = new URL(line.replace(/^socks:\/\//i, 'socks5://'));
        const proto = u.protocol.toLowerCase().startsWith('http') ? 'HTTP' : 'SOCKS5';
        const port = Number(u.port || (proto === 'HTTP' ? 8080 : 1080));
        if (u.hostname && port >= 1 && port <= 65535) {
          results.push({
            protocol: proto,
            host: u.hostname,
            port,
            username: u.username ? decodeURIComponent(u.username) : undefined,
            password: u.password ? decodeURIComponent(u.password) : undefined,
            country: 'خارجي',
          });
        }
      } catch {
        // ignore invalid URI
      }
      continue;
    }

    // Colon-delimited: host:port or host:port:user:pass (preserve colons inside password)
    const parts = line.split(':').map((p) => p.trim());
    if (parts.length >= 2) {
      const host = parts[0];
      const port = Number(parts[1]);
      if (host && Number.isInteger(port) && port >= 1 && port <= 65535) {
        results.push({
          protocol: defaultProtocol,
          host,
          port,
          username: defaultProtocol !== 'MTProto' ? parts[2] || undefined : undefined,
          password: defaultProtocol !== 'MTProto' && parts.length > 3 ? parts.slice(3).join(':') || undefined : undefined,
          secret: defaultProtocol === 'MTProto' ? parts.slice(2).join(':') || undefined : undefined,
          country: 'خارجي',
        });
      }
    }
  }
  return results;
}

export function parseBulkBlacklist(
  rawText: string,
  defaultType: 'keyword' | 'userId' | 'username' = 'keyword'
): Array<{ type: 'keyword' | 'userId' | 'username'; value: string }> {
  const seen = new Set<string>();
  const items: Array<{ type: 'keyword' | 'userId' | 'username'; value: string }> = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const val = rawLine.trim();
    if (!val || val.startsWith('#')) continue;
    let type = defaultType;
    if (val.startsWith('@')) type = 'username';
    else if (/^\d{5,15}$/.test(val)) type = 'userId';
    const key = `${type}:${val.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ type, value: val });
  }
  return items;
}

export function parseSpamBotReply(
  replyText: string,
  nowMs = Date.now()
): { status: 'free' | 'temporary' | 'permanent' | 'unknown'; releaseIso: string | null } {
  const text = replyText.trim();
  const lower = text.toLowerCase();
  if (
    lower.includes('no limits are currently applied') ||
    lower.includes('good news') ||
    text.includes('حر تماماً') ||
    text.includes('أخبار سارة')
  ) {
    return { status: 'free', releaseIso: null };
  }

  // English format: "until 24 Dec 2026, 15:30 UTC" or "until Dec 24 2026"
  const untilMatch = text.match(/until\s+([A-Za-z0-9 ,:]+?)(?:\s*UTC|\.|!|$)/i);
  if (untilMatch?.[1]) {
    const parsed = Date.parse(`${untilMatch[1].trim()} UTC`);
    if (Number.isFinite(parsed) && parsed > nowMs - 86400000) {
      return { status: 'temporary', releaseIso: new Date(parsed).toISOString() };
    }
  }

  if (lower.includes('temporarily') || lower.includes('limited until') || text.includes('مقيد مؤقتاً')) {
    return { status: 'temporary', releaseIso: new Date(nowMs + 72 * 3600 * 1000).toISOString() };
  }

  if (lower.includes('permanently') || lower.includes('blocked for violations') || text.includes('حظر دائم')) {
    return { status: 'permanent', releaseIso: null };
  }

  return { status: 'unknown', releaseIso: null };
}
