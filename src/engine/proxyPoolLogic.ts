import type {
  AiProvider,
  CaptchaProvider,
  ExtendedSystemSettings,
  ExtendedSystemSettingsUpdatePayload,
  ProxyPoolCheckSummary,
  ProxyPoolProbeEntry,
} from '../types/omni';

export interface ParsedPoolProxy {
  id: string;
  rawLine: string;
  canonicalKey: string;
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
  country?: string;
}

export interface SingleProxyProbeResult {
  ok: boolean;
  exitIp?: string;
  latencyMs: number;
  telegramOk?: boolean;
  handshakeOnly?: boolean;
  error?: string;
}

export function validateMtProtoSecret(secret?: string | null): { valid: boolean; kind?: 'standard' | 'dd' | 'ee_faketls'; reason?: string } {
  const s = (secret ?? '').trim();
  if (!s) return { valid: false, reason: 'مفتاح MTProto Secret مطلوب.' };
  // Standard 16-byte hex (32 hex chars)
  if (/^[0-9a-fA-F]{32}$/.test(s)) {
    return { valid: true, kind: 'standard' };
  }
  // Random padding 17-byte hex (dd + 32 hex chars)
  if (/^dd[0-9a-fA-F]{32}$/i.test(s)) {
    return { valid: true, kind: 'dd' };
  }
  // Fake-TLS hex (ee + 32 hex chars + hex-encoded domain)
  if (/^ee[0-9a-fA-F]{34,}$/i.test(s) && s.length % 2 === 0) {
    return { valid: true, kind: 'ee_faketls' };
  }
  // Base64url-encoded Fake-TLS / MTProto secret (min 22 chars)
  if (/^[A-Za-z0-9_-]{22,}={0,2}$/.test(s)) {
    return { valid: true, kind: 'ee_faketls' };
  }
  return {
    valid: false,
    reason: 'صيغة مفتاح MTProto Secret غير صالحة (المتوقع 32 محرفاً ست عشرياً أو dd... أو ee... أو Base64URL).',
  };
}

export function buildProxyCanonicalKey(p: {
  protocol: string;
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
}): string {
  return `${p.protocol.toLowerCase()}://${p.host.trim().toLowerCase()}:${p.port}:${p.username ?? ''}:${p.password ?? ''}:${p.secret ?? ''}`;
}

export function maskUsername(username?: string | null): string | undefined {
  const u = (username ?? '').trim();
  if (!u) return undefined;
  if (u.length <= 2) return '*'.repeat(u.length);
  return `${u.slice(0, 2)}${'*'.repeat(Math.min(6, u.length - 2))}`;
}

export function formatProxyExportLine(
  p: Pick<ParsedPoolProxy, 'protocol' | 'host' | 'port' | 'username' | 'password' | 'secret'>
): string {
  if (p.protocol === 'MTProto' && p.secret) {
    return `https://t.me/proxy?server=${encodeURIComponent(p.host)}&port=${p.port}&secret=${encodeURIComponent(p.secret)}`;
  }
  if (p.username && p.password) {
    return `${p.host}:${p.port}:${p.username}:${p.password}`;
  }
  if (p.username) {
    return `${p.host}:${p.port}:${p.username}`;
  }
  return `${p.host}:${p.port}`;
}

export function parseProxyPoolEntries(
  rawText: string,
  defaultProtocol: 'SOCKS5' | 'HTTP' | 'MTProto' = 'SOCKS5',
  maxItems = 200
): {
  uniqueInputs: ParsedPoolProxy[];
  duplicateInputs: ParsedPoolProxy[];
  invalidLinesCount: number;
  truncatedCount: number;
  totalNonEmptyLines: number;
} {
  const allLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#'));

  const totalNonEmptyLines = allLines.length;
  const truncatedCount = Math.max(0, totalNonEmptyLines - maxItems);
  const lines = allLines.slice(0, maxItems);

  const seenKeys = new Set<string>();
  const uniqueInputs: ParsedPoolProxy[] = [];
  const duplicateInputs: ParsedPoolProxy[] = [];
  let invalidLinesCount = 0;

  lines.forEach((line, idx) => {
    let protocol: 'SOCKS5' | 'HTTP' | 'MTProto' = defaultProtocol;
    let host = '';
    let port = 0;
    let username: string | undefined;
    let password: string | undefined;
    let secret: string | undefined;
    let country: string | undefined;

    if (line.includes('server=') && line.includes('port=')) {
      try {
        const normalizedUrl = line.replace(/^tg:\/\//i, 'https://t.me/');
        const u = new URL(normalizedUrl);
        protocol = 'MTProto';
        host = (u.searchParams.get('server') || '').trim();
        port = Number(u.searchParams.get('port'));
        secret = (u.searchParams.get('secret') || '').trim() || undefined;
        country = 'MTProto';
      } catch {
        invalidLinesCount += 1;
        return;
      }
    } else if (/^(socks5|socks|http|https):\/\//i.test(line)) {
      try {
        const u = new URL(line.replace(/^socks:\/\//i, 'socks5://'));
        protocol = u.protocol.toLowerCase().startsWith('http') ? 'HTTP' : 'SOCKS5';
        host = u.hostname;
        port = Number(u.port || (protocol === 'HTTP' ? 8080 : 1080));
        username = u.username ? decodeURIComponent(u.username) : undefined;
        password = u.password ? decodeURIComponent(u.password) : undefined;
      } catch {
        invalidLinesCount += 1;
        return;
      }
    } else if (line.includes('@')) {
      const atIdx = line.lastIndexOf('@');
      const credsPart = line.slice(0, atIdx);
      const addrPart = line.slice(atIdx + 1);
      const addrPieces = addrPart.split(':').map((s) => s.trim());
      const firstColon = credsPart.indexOf(':');
      host = addrPieces[0] || '';
      port = Number(addrPieces[1]);
      if (firstColon !== -1) {
        username = credsPart.slice(0, firstColon) || undefined;
        password = credsPart.slice(firstColon + 1) || undefined;
      } else {
        username = credsPart || undefined;
      }
    } else {
      const parts = line.split(':').map((p) => p.trim());
      if (parts.length >= 2) {
        host = parts[0];
        port = Number(parts[1]);
        if (defaultProtocol === 'MTProto') {
          secret = parts.slice(2).join(':') || undefined;
        } else {
          username = parts[2] || undefined;
          password = parts.length > 3 ? parts.slice(3).join(':') : undefined;
        }
      }
    }

    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      invalidLinesCount += 1;
      return;
    }

    const canonicalKey = buildProxyCanonicalKey({ protocol, host, port, username, password, secret });
    const entry: ParsedPoolProxy = {
      id: `pool-${idx}-${host}-${port}`,
      rawLine: formatProxyExportLine({ protocol, host, port, username, password, secret }),
      canonicalKey,
      protocol,
      host,
      port,
      username,
      password,
      secret,
      country,
    };

    if (seenKeys.has(canonicalKey)) {
      duplicateInputs.push(entry);
    } else {
      seenKeys.add(canonicalKey);
      uniqueInputs.push(entry);
    }
  });

  return { uniqueInputs, duplicateInputs, invalidLinesCount, truncatedCount, totalNonEmptyLines };
}

export function classifyProxyRotation(probes: SingleProxyProbeResult[]): {
  ok: boolean;
  proxyType: 'rotational' | 'sticky' | 'unknown';
  exitIps: string[];
  probesSent: number;
  probesSucceeded: number;
  rotationRatePct: number;
  avgLatencyMs: number;
  telegramOk: boolean;
  probeMode: 'exit_ip_verified' | 'handshake_only' | 'error';
  lastError?: string;
} {
  const probesSent = probes.length;
  const succeeded = probes.filter((p) => p.ok);
  const probesSucceeded = succeeded.length;
  const telegramOk = probes.some((p) => Boolean(p.telegramOk));

  if (probesSucceeded === 0) {
    return {
      ok: false,
      proxyType: 'unknown',
      exitIps: [],
      probesSent,
      probesSucceeded: 0,
      rotationRatePct: 0,
      avgLatencyMs: 0,
      telegramOk: false,
      probeMode: 'error',
      lastError: probes.find((p) => p.error)?.error || 'تعذر الاتصال بالبروكسي أو توجيه الطلب',
    };
  }

  const avgLatencyMs = Math.round(
    succeeded.reduce((sum, p) => sum + Math.max(1, p.latencyMs), 0) / probesSucceeded
  );

  const exitIps = Array.from(
    new Set(
      succeeded
        .map((p) => p.exitIp?.trim())
        .filter((ip): ip is string => Boolean(ip))
    )
  );

  if (exitIps.length === 0) {
    // Only treat as handshake_only if explicitly flagged (e.g. MTProto secret check); otherwise error if routing produced no IP
    const allowHandshakeOnly = succeeded.some((p) => p.handshakeOnly);
    if (!allowHandshakeOnly) {
      return {
        ok: false,
        proxyType: 'unknown',
        exitIps: [],
        probesSent,
        probesSucceeded: 0,
        rotationRatePct: 0,
        avgLatencyMs,
        telegramOk,
        probeMode: 'error',
        lastError: probes.find((p) => p.error)?.error || 'فشل جلب عنوان IP الخارجي عبر البروكسي',
      };
    }
    return {
      ok: true,
      proxyType: 'unknown',
      exitIps: [],
      probesSent,
      probesSucceeded,
      rotationRatePct: 0,
      avgLatencyMs,
      telegramOk,
      probeMode: 'handshake_only',
    };
  }

  if (exitIps.length > 1) {
    const denom = Math.max(1, probesSucceeded - 1);
    const rotationRatePct = Math.min(100, Math.round(((exitIps.length - 1) / denom) * 100));
    return {
      ok: true,
      proxyType: 'rotational',
      exitIps,
      probesSent,
      probesSucceeded,
      rotationRatePct,
      avgLatencyMs,
      telegramOk,
      probeMode: 'exit_ip_verified',
    };
  }

  return {
    ok: true,
    proxyType: 'sticky',
    exitIps,
    probesSent,
    probesSucceeded,
    rotationRatePct: 0,
    avgLatencyMs,
    telegramOk,
    probeMode: 'exit_ip_verified',
  };
}

export function summarizeProxyPool(
  probedEntries: ProxyPoolProbeEntry[],
  duplicateInputs: ParsedPoolProxy[],
  extra?: { invalidLinesCount?: number; truncatedCount?: number; probesPerProxy?: number; intervalMs?: number }
): ProxyPoolCheckSummary {
  const seenExitIps = new Set<string>();
  const finalResults: ProxyPoolProbeEntry[] = [];

  for (const item of probedEntries) {
    if (item.status === 'error' || item.probeMode === 'error') {
      finalResults.push({ ...item, status: 'error' });
      continue;
    }

    if (item.proxyType === 'sticky' && item.exitIps.length === 1) {
      const exitIp = item.exitIps[0];
      if (seenExitIps.has(exitIp)) {
        finalResults.push({
          ...item,
          status: 'duplicate',
          error: `IP خارجي مكرر (${exitIp})`,
        });
        continue;
      }
      seenExitIps.add(exitIp);
    }

    finalResults.push({ ...item, status: 'unique' });
  }

  for (const dup of duplicateInputs) {
    finalResults.push({
      id: `${dup.id}-dup`,
      rawLine: dup.rawLine,
      canonicalKey: dup.canonicalKey,
      protocol: dup.protocol,
      host: dup.host,
      port: dup.port,
      username: dup.username,
      password: dup.password,
      secret: dup.secret,
      country: dup.country,
      status: 'duplicate',
      proxyType: 'unknown',
      exitIps: [],
      probesSent: 0,
      probesSucceeded: 0,
      rotationRatePct: 0,
      avgLatencyMs: 0,
      probeMode: 'error',
      error: 'إدخال مكرر في القائمة النصية',
    });
  }

  const uniqueEntries = finalResults.filter((r) => r.status === 'unique');
  const duplicateCount = finalResults.filter((r) => r.status === 'duplicate').length;
  const errorCount = finalResults.filter((r) => r.status === 'error').length;
  const rotationalCount = uniqueEntries.filter((r) => r.proxyType === 'rotational').length;
  const stickyCount = uniqueEntries.filter((r) => r.proxyType === 'sticky').length;
  const totalInputCount = finalResults.length;
  const uniquenessRatio = totalInputCount > 0 ? Math.round((uniqueEntries.length / totalInputCount) * 100) : 0;

  return {
    totalInputCount,
    uniqueCount: uniqueEntries.length,
    duplicateCount,
    errorCount,
    rotationalCount,
    stickyCount,
    uniquenessRatio,
    invalidLinesCount: extra?.invalidLinesCount ?? 0,
    truncatedCount: extra?.truncatedCount ?? 0,
    probesPerProxy: extra?.probesPerProxy,
    intervalMs: extra?.intervalMs,
    checkedAt: new Date().toISOString(),
    results: finalResults,
    uniqueExportLines: uniqueEntries.map((r) => r.rawLine),
  };
}

export function isProxyExpired(expiresAt?: string | null, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return false;
  return parsed <= nowMs;
}

export function isProxyEligibleForTelegram(
  proxy: {
    protocol: string;
    status: string;
    disabled?: boolean;
    quarantineReason?: string | null;
    expiresAt?: string | null;
  },
  options?: { requireOnline?: boolean; nowMs?: number }
): { eligible: boolean; reason?: string } {
  const requireOnline = options?.requireOnline ?? true;
  if (proxy.protocol === 'HTTP') {
    return { eligible: false, reason: 'بروتوكول HTTP غير مدعوم في اتصالات MTProto (استخدم SOCKS5 أو MTProto).' };
  }
  if (proxy.disabled) {
    return { eligible: false, reason: 'البروكسي معطّل يدوياً.' };
  }
  if (proxy.quarantineReason) {
    return { eligible: false, reason: `البروكسي في الحجر: ${proxy.quarantineReason}` };
  }
  if (isProxyExpired(proxy.expiresAt, options?.nowMs)) {
    return { eligible: false, reason: 'انتهت صلاحية البروكسي.' };
  }
  if (requireOnline && proxy.status !== 'online' && proxy.status !== 'standby') {
    return { eligible: false, reason: 'البروكسي ساقط (dead) حالياً.' };
  }
  return { eligible: true };
}

export function evaluateProviderHealth(
  provider: {
    expires_at?: string | null;
    traffic_used_gb?: number | null;
    traffic_limit_gb?: number | null;
  },
  nowMs = Date.now()
): {
  daysRemaining: number | null;
  trafficPct: number | null;
  alertLevel: 'ok' | 'warning' | 'critical';
  alertReason?: string;
} {
  let daysRemaining: number | null = null;
  let trafficPct: number | null = null;
  let alertLevel: 'ok' | 'warning' | 'critical' = 'ok';
  const reasons: string[] = [];

  if (provider.expires_at) {
    const expMs = Date.parse(provider.expires_at);
    if (Number.isFinite(expMs)) {
      daysRemaining = Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000));
      if (daysRemaining <= 0) {
        alertLevel = 'critical';
        reasons.push('انتهى اشتراك المزود');
      } else if (daysRemaining <= 3) {
        alertLevel = 'critical';
        reasons.push(`ينتهي خلال ${daysRemaining} يوم`);
      } else if (daysRemaining <= 7) {
        if (alertLevel === 'ok') alertLevel = 'warning';
        reasons.push(`ينتهي خلال ${daysRemaining} أيام`);
      }
    }
  }

  const limit = Number(provider.traffic_limit_gb ?? 0);
  const used = Math.max(0, Number(provider.traffic_used_gb ?? 0));
  if (limit > 0) {
    trafficPct = Math.min(999, Math.round((used / limit) * 100));
    if (trafficPct >= 95) {
      alertLevel = 'critical';
      reasons.push(`استهلاك البيانات ${trafficPct}%`);
    } else if (trafficPct >= 80) {
      if (alertLevel === 'ok') alertLevel = 'warning';
      reasons.push(`استهلاك البيانات ${trafficPct}%`);
    }
  }

  return {
    daysRemaining,
    trafficPct,
    alertLevel,
    alertReason: reasons.length > 0 ? reasons.join(' · ') : undefined,
  };
}

const VALID_CAPTCHA_PROVIDERS = new Set<CaptchaProvider>(['2captcha', 'anti-captcha', 'capmonster']);
const VALID_AI_PROVIDERS = new Set<AiProvider>(['gemini', 'openai', 'anthropic', 'custom']);

export function sanitizeLogsPath(rawPath: string | undefined, fallback = 'data/logs'): string {
  const cleaned = (rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\.{2,}/g, '')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || !/^[a-zA-Z0-9_.\-/]+$/.test(cleaned)) {
    return fallback;
  }
  return cleaned.slice(0, 120);
}

export function sanitizeExtendedSettingsInput(
  payload: ExtendedSystemSettingsUpdatePayload,
  current: ExtendedSystemSettings
) {
  const clamp = (val: unknown, min: number, max: number, fb: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fb;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  const connectionTimeoutMs = clamp(payload.connectionTimeoutMs, 1000, 60000, current.connectionTimeoutMs);
  const proxyRetryCount = clamp(payload.proxyRetryCount, 0, 10, current.proxyRetryCount);
  const maxParallelWorkers = clamp(payload.maxParallelWorkers, 1, 64, current.maxParallelWorkers);
  const minDelay = clamp(payload.globalDelayMinMs, 100, 120000, current.globalDelayMinMs);
  const maxDelayRaw = clamp(payload.globalDelayMaxMs, 100, 120000, current.globalDelayMaxMs);
  const globalDelayMinMs = Math.min(minDelay, maxDelayRaw);
  const globalDelayMaxMs = Math.max(minDelay, maxDelayRaw);
  const floodWaitErrorCap = clamp(payload.floodWaitErrorCap, 1, 100, current.floodWaitErrorCap);

  const clientVersion =
    typeof payload.clientVersion === 'string' && payload.clientVersion.trim()
      ? payload.clientVersion.trim().slice(0, 40)
      : current.clientVersion;

  const captchaProvider: CaptchaProvider =
    payload.captchaProvider && VALID_CAPTCHA_PROVIDERS.has(payload.captchaProvider)
      ? payload.captchaProvider
      : current.captchaProvider;

  const aiProvider: AiProvider =
    payload.aiProvider && VALID_AI_PROVIDERS.has(payload.aiProvider)
      ? payload.aiProvider
      : current.aiProvider;

  const aiModel =
    typeof payload.aiModel === 'string' && payload.aiModel.trim()
      ? payload.aiModel.trim().slice(0, 80)
      : current.aiModel;

  const aiBaseUrl =
    typeof payload.aiBaseUrl === 'string' ? payload.aiBaseUrl.trim().slice(0, 200) : current.aiBaseUrl || '';

  return {
    connectionTimeoutMs,
    proxyRetryCount,
    maxParallelWorkers,
    globalDelayMinMs,
    globalDelayMaxMs,
    clientVersion,
    autoUpdateCheck:
      payload.autoUpdateCheck !== undefined ? Boolean(payload.autoUpdateCheck) : current.autoUpdateCheck,
    autoProxyRotation:
      payload.autoProxyRotation !== undefined ? Boolean(payload.autoProxyRotation) : current.autoProxyRotation,
    floodWaitErrorCap,
    logsSavePath: sanitizeLogsPath(payload.logsSavePath, current.logsSavePath),
    captchaProvider,
    aiProvider,
    aiModel,
    aiBaseUrl,
  };
}
