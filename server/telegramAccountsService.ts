import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { Api, TelegramClient } from 'telegram';
import { CustomFile } from 'telegram/client/uploads';
import { computeCheck, computeDigest } from 'telegram/Password';
import {
  accountsRepo,
  appendLogEntry,
  createAccountFolder,
  deleteAccount,
  emitSseEvent,
  getAccountById,
  getApiKeyById,
  getFingerprintById,
  getProxyById,
  getWarmingPlanByAccount,
  insertApiKey,
  insertFingerprint,
  listAccountFolders,
  listAccounts,
  listApiKeys,
  listFingerprints,
  listLogs,
  listProxies,
  listWarmingPlans,
  opsRepo,
  upsertAccount,
  upsertProxy,
  upsertWarmingPlan,
  type StoredAccountRow,
} from './db';
import { createClient, destroyClientSafely, validateProxyHostBeforeConnect, withAccountClient } from './telegramService';
import { probeProxyUnified, validatePublicHost } from './netTools';
import { isProxyEligibleForTelegram } from '../src/engine/proxyPoolLogic';
import {
  classifyArchiveFileEntries,
  computeAccountHealthAndRisk,
  extractPhoneCountryCode,
  parseBatchAccountImportPayload,
  pickBestGeoMatchedProxy,
  validateProfileSafety,
  validateTelegramBio,
  validateTelegramUsername,
} from '../src/engine/accountVaultLogic';
import {
  convertSessionInputToGramJs,
  generateRandomDeviceFingerprint,
  normalizeTelegramHandle,
  parseSpamBotReply,
  sanitizeCsvCell,
} from '../src/engine/omniLogic';
import type {
  AccountChannelItem,
  AccountCheckReportEntry,
  AccountDialogItem,
  AccountPhotoEntry,
  AccountPrivacySettings,
  AccountRole,
  AccountTelegramSessionItem,
  DeviceFingerprint,
  SessionFormat,
  WarmingPlanType,
} from '../src/types/omni';

interface PendingQrSession {
  client: TelegramClient;
  apiId: number;
  apiHash: string;
  apiKeyId: string;
  proxyId: string | null;
  fingerprint: DeviceFingerprint;
  poolId?: string | null;
  role?: AccountRole;
  tags?: string[];
  createdAt: number;
  needs2fa?: boolean;
}

const MAX_PENDING_QR_LOGINS = 100;
const pendingQrLogins = new Map<string, PendingQrSession>();

const pendingQrCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 8 * 60 * 1000;
  for (const [id, sess] of pendingQrLogins.entries()) {
    if (sess.createdAt < cutoff) {
      void destroyClientSafely(sess.client);
      pendingQrLogins.delete(id);
    }
  }
}, 60 * 1000);
pendingQrCleanupTimer.unref?.();

export async function disconnectPendingQrLogins(): Promise<void> {
  clearInterval(pendingQrCleanupTimer);
  const disconnects: Promise<unknown>[] = [];
  for (const [id, sess] of pendingQrLogins.entries()) {
    disconnects.push(destroyClientSafely(sess.client));
    pendingQrLogins.delete(id);
  }
  await Promise.allSettled(disconnects);
}

export async function verifyPreLoginProxyGate(proxyId: string | null, residentialProxyMode = false): Promise<void> {
  if (residentialProxyMode) return;
  if (!proxyId) {
    throw new Error('بوابة فحص البروكسي قبل الدخول: يرجى تحديد بروكسي سليم أو تفعيل وضع البروكسي المنزلي.');
  }
  const p = getProxyById(proxyId);
  if (!p) {
    throw new Error('البروكسي المحدد غير موجود في قاعدة البيانات.');
  }
  const elig = isProxyEligibleForTelegram(p, { requireOnline: false });
  if (!elig.eligible) {
    throw new Error(`البروكسي المحدد (${p.host}:${p.port}) غير مؤهل لتيليغرام: ${elig.reason || 'غير متاح'}`);
  }
  const hostCheck = await validatePublicHost(p.host);
  if (!hostCheck.safe) {
    throw new Error(`عنوان البروكسي مرفوض أمنياً: ${hostCheck.reason || p.host}`);
  }
  const probe = await probeProxyUnified({
    protocol: p.protocol,
    host: p.host,
    port: p.port,
    username: p.username,
    password: p.password,
    secret: p.secret,
    timeoutMs: 3500,
    checkTelegram: true,
  });
  opsRepo.recordProxyCheck({
    proxyId: p.id,
    status: probe.ok ? 'online' : 'dead',
    latencyMs: probe.latencyMs,
    telegramOk: probe.telegramOk,
    exitIp: probe.exitIp,
    country: p.country,
    reasonCode: probe.reasonCode || (probe.ok ? 'pre_login_ok' : 'pre_login_fail'),
  });
  if (!probe.ok) {
    upsertProxy({ ...p, status: 'dead', latencyMs: 0 });
    opsRepo.setProxyMetadata(p.id, {
      quarantineReason: probe.error || 'فشل فحص البروكسي قبل تسجيل الدخول',
    });
    throw new Error(`فشل فحص البروكسي (${p.host}:${p.port}) قبل تسجيل الدخول: ${probe.error || 'غير متاح'} — استبدله ببروكسي سليم أو فعّل وضع البروكسي المنزلي.`);
  }
  upsertProxy({ ...p, status: 'online', latencyMs: probe.latencyMs });
  if (p.quarantineReason) {
    opsRepo.setProxyMetadata(p.id, { quarantineReason: null });
  }
}

function resolveApiAndFingerprint(params: {
  apiKeyId?: string | null;
  fingerprintId?: number | null;
  proxyId?: string | null;
}) {
  const settings = accountsRepo.getAccountsModuleSettings();
  const effectiveFpId = params.fingerprintId ?? settings.defaultFingerprintId;
  const savedFp = effectiveFpId ? getFingerprintById(effectiveFpId, true) : null;
  const fp: DeviceFingerprint = savedFp
    ? {
        deviceModel: savedFp.deviceModel,
        systemVersion: savedFp.systemVersion,
        appVersion: savedFp.appVersion,
        langCode: savedFp.langCode,
        systemLangCode: savedFp.systemLangCode,
        langPack: savedFp.langPack,
        timezone: savedFp.timezone,
      }
    : generateRandomDeviceFingerprint(Date.now());

  const effectiveApiKeyId = params.apiKeyId || settings.defaultApiKeyId || '';
  const apiKey = effectiveApiKeyId ? getApiKeyById(effectiveApiKeyId) : null;
  const numericApiId = savedFp?.apiId ?? (apiKey ? Number(apiKey.apiId) : 0);
  const resolvedApiHash = savedFp?.apiHashPlain ?? apiKey?.apiHash ?? '';

  if (!numericApiId || !Number.isFinite(numericApiId) || !resolvedApiHash) {
    throw new Error('لا يوجد مفتاح API صالح (API ID / API Hash) — أضف مفتاحاً أولاً في تبويب 1.5.');
  }

  return {
    apiKeyId: apiKey?.id ?? effectiveApiKeyId,
    numericApiId,
    resolvedApiHash,
    fp,
    effectiveProxyId: params.proxyId ?? apiKey?.boundProxyId ?? null,
  };
}

// ==========================================
// 1. Real QR Code Login Flow
// ==========================================
export async function startQrCodeLogin(params: {
  apiKeyId?: string;
  proxyId?: string | null;
  autoAssignProxy?: boolean;
  fingerprintId?: number | null;
  residentialProxyMode?: boolean;
  poolId?: string | null;
  role?: AccountRole;
  tags?: string[];
}) {
  const resolved = resolveApiAndFingerprint(params);
  let chosenProxyId = resolved.effectiveProxyId;
  if (!chosenProxyId && params.autoAssignProxy && !params.residentialProxyMode) {
    const allProxies = listProxies();
    const counts: Record<string, number> = {};
    for (const a of listAccounts(false)) {
      if (a.proxyId) counts[a.proxyId] = (counts[a.proxyId] ?? 0) + 1;
    }
    const picked = pickBestGeoMatchedProxy('', allProxies, counts);
    chosenProxyId = picked?.id ?? null;
  }
  await verifyPreLoginProxyGate(chosenProxyId, Boolean(params.residentialProxyMode));

  const client = createClient('', resolved.numericApiId, resolved.resolvedApiHash, resolved.fp, chosenProxyId);
  let tokenResult;
  try {
    await client.connect();
    tokenResult = await client.invoke(
      new Api.auth.ExportLoginToken({
        apiId: resolved.numericApiId,
        apiHash: resolved.resolvedApiHash,
        exceptIds: [],
      })
    );
  } catch (err) {
    await destroyClientSafely(client);
    throw err;
  }

  if (!(tokenResult instanceof Api.auth.LoginToken)) {
    await destroyClientSafely(client);
    throw new Error('لم يُرجع تيليغرام رمز QR صالح — حاول مجدداً أو استخدم تسجيل الهاتف.');
  }

  const tokenBase64Url = Buffer.from(tokenResult.token).toString('base64url');
  const loginUrl = `tg://login?token=${tokenBase64Url}`;
  const qrSvg = await QRCode.toString(loginUrl, {
    type: 'svg',
    margin: 1,
    width: 220,
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  if (pendingQrLogins.size >= MAX_PENDING_QR_LOGINS) {
    const oldestKey = pendingQrLogins.keys().next().value;
    if (oldestKey) {
      const oldest = pendingQrLogins.get(oldestKey);
      void destroyClientSafely(oldest?.client);
      pendingQrLogins.delete(oldestKey);
    }
  }
  const qrSessionId = `qr-${crypto.randomUUID().slice(0, 10)}`;
  pendingQrLogins.set(qrSessionId, {
    client,
    apiId: resolved.numericApiId,
    apiHash: resolved.resolvedApiHash,
    apiKeyId: resolved.apiKeyId,
    proxyId: chosenProxyId,
    fingerprint: resolved.fp,
    poolId: params.poolId ?? null,
    role: params.role ?? 'worker',
    tags: params.tags ?? [],
    createdAt: Date.now(),
  });

  return {
    qrSessionId,
    loginUrl,
    qrSvg,
    expiresAtIso: new Date(tokenResult.expires * 1000).toISOString(),
  };
}

export async function pollQrCodeLogin(params: { qrSessionId: string; password?: string }) {
  const sess = pendingQrLogins.get(params.qrSessionId);
  if (!sess) {
    throw new Error('انتهت مهلة جلسة رمز QR — أنشئ رمزاً جديداً.');
  }

  try {
    if (params.password && sess.needs2fa) {
      const passwordInfo = await sess.client.invoke(new Api.account.GetPassword());
      const srp = await computeCheck(passwordInfo, params.password);
      await sess.client.invoke(new Api.auth.CheckPassword({ password: srp }));
    } else {
      const res = await sess.client.invoke(
        new Api.auth.ExportLoginToken({
          apiId: sess.apiId,
          apiHash: sess.apiHash,
          exceptIds: [],
        })
      );
      if (res instanceof Api.auth.LoginToken) {
        const tokenBase64Url = Buffer.from(res.token).toString('base64url');
        const loginUrl = `tg://login?token=${tokenBase64Url}`;
        const qrSvg = await QRCode.toString(loginUrl, { type: 'svg', margin: 1, width: 220 });
        return { status: 'waiting' as const, loginUrl, qrSvg };
      }
      if (res instanceof Api.auth.LoginTokenMigrateTo) {
        await sess.client.invoke(new Api.auth.ImportLoginToken({ token: res.token }));
      }
    }
  } catch (err) {
    const code = (err as { errorMessage?: string; message?: string })?.errorMessage || '';
    if (code.includes('SESSION_PASSWORD_NEEDED')) {
      sess.needs2fa = true;
      return { status: 'needs_2fa' as const };
    }
    throw new Error((err as Error)?.message || 'تعذر إتمام تسجيل الدخول عبر QR.');
  }

  const me = (await sess.client.getMe()) as Api.User;
  const savedSession = String(sess.client.session.save() ?? '');
  const resolvedPhone = me.phone ? `+${me.phone}` : `qr-${me.id.toString()}`;
  const modSettings = accountsRepo.getAccountsModuleSettings();
  const health = computeAccountHealthAndRisk({
    sessionAgeDays: 1,
    has2FA: Boolean(params.password),
    hasAvatar: Boolean(me.photo),
    hasBio: false,
    warmingHours: 0,
    state: 'Active',
    proxyId: sess.proxyId,
    residentialProxyMode: !sess.proxyId,
  });

  const acc: StoredAccountRow = {
    id: `acc-${me.id.toString()}`,
    phone: resolvedPhone,
    displayName: [me.firstName, me.lastName].filter(Boolean).join(' ') || me.username || 'حساب QR',
    username: me.username ? `@${me.username}` : '',
    state: 'Active',
    sessionFormat: 'StringSession',
    sessionString: savedSession,
    proxyId: sess.proxyId,
    apiKeyId: sess.apiKeyId,
    fingerprint: sess.fingerprint,
    has2FA: Boolean(params.password),
    hasAvatar: Boolean(me.photo),
    hasBio: false,
    sessionAgeDays: 1,
    warmingHours: 0,
    trustScore: health.healthScore,
    healthScore: health.healthScore,
    riskScore: health.riskScore,
    dailyAddsUsed: 0,
    dailyAddsCap: modSettings.defaultDailyInvitesCap,
    dailyDmsUsed: 0,
    dailyDmsCap: modSettings.defaultDailyDmsCap,
    dailyJoinsUsed: 0,
    dailyJoinsCap: modSettings.defaultDailyJoinsCap,
    floodWaitSeconds: 0,
    quarantineUntilIso: null,
    spamBotSummary: 'تم الدخول عبر رمز الاستجابة السريعة (QR)',
    lastCheckedAt: new Date().toISOString(),
    joinedPanelAt: new Date().toISOString(),
    folderId: 1,
    poolId: sess.poolId ?? null,
    tags: sess.tags ?? [],
    role: sess.role ?? 'worker',
    isPremium: Boolean(me.premium),
    residentialProxyMode: !sess.proxyId,
    phoneCountryCode: extractPhoneCountryCode(resolvedPhone),
    appVersion: sess.fingerprint.appVersion,
    silentCheckStatus: 'ok',
  };
  upsertAccount(acc);
  if (params.password) {
    accountsRepo.setStoredAccount2faPassword(acc.id, params.password);
  }
  await destroyClientSafely(sess.client);
  pendingQrLogins.delete(params.qrSessionId);
  appendLogEntry('System', acc.phone, 'تسجيل دخول عبر QR Code وحفظ الجلسة المشفرة', 'success');
  const { sessionString: _omitted, ...pub } = acc;
  return { status: 'authorized' as const, account: pub };
}

// ==========================================
// 2. Batch Multi-Account Import with Report
// ==========================================
export async function runBatchAccountImport(params: {
  rawPayload: string;
  apiKeyId?: string;
  fingerprintId?: number | null;
  proxyId?: string | null;
  autoAssignProxies?: boolean;
  residentialProxyMode?: boolean;
  poolId?: string | null;
  folderId?: number;
  tags?: string[];
  role?: AccountRole;
  autoWarm?: boolean;
  validateViaTelegram?: boolean;
}) {
  const parsed = parseBatchAccountImportPayload(params.rawPayload);
  const existing = listAccounts(false);
  const existingPhones = new Set(existing.map((a) => a.phone.replace(/\s+/g, '')));
  const existingUsernames = new Set(
    existing.map((a) => a.username.toLowerCase().replace(/^@/, '')).filter(Boolean)
  );
  const onlineProxies = listProxies().filter((p) => p.status === 'online');
  const resolved = resolveApiAndFingerprint({
    apiKeyId: params.apiKeyId,
    fingerprintId: params.fingerprintId,
    proxyId: params.proxyId,
  });
  const modSettings = accountsRepo.getAccountsModuleSettings();

  if (params.validateViaTelegram && !params.residentialProxyMode) {
    if (!params.autoAssignProxies || onlineProxies.length === 0) {
      await verifyPreLoginProxyGate(resolved.effectiveProxyId, Boolean(params.residentialProxyMode));
    }
  }

  let succeeded = 0;
  let failed = parsed.errors.length;
  let duplicates = 0;
  const rows: Array<{
    lineNumber: number;
    phone: string;
    status: 'succeeded' | 'duplicate' | 'failed';
    message: string;
    accountId?: string;
  }> = parsed.errors.map((e) => ({
    lineNumber: e.lineNumber,
    phone: '',
    status: 'failed',
    message: e.reason,
  }));

  for (let i = 0; i < parsed.entries.length; i++) {
    const entry = parsed.entries[i];
    const cleanPhone = entry.phone ? entry.phone.replace(/\s+/g, '') : '';
    const cleanUser = entry.username ? entry.username.toLowerCase().replace(/^@/, '') : '';

    if ((cleanPhone && existingPhones.has(cleanPhone)) || (cleanUser && existingUsernames.has(cleanUser))) {
      duplicates += 1;
      rows.push({
        lineNumber: entry.lineNumber,
        phone: cleanPhone || entry.username || `#${entry.lineNumber}`,
        status: 'duplicate',
        message: 'حساب مكرر — موجود بالفعل في مساحة العمل.',
      });
      continue;
    }

    try {
      const converted = convertSessionInputToGramJs(entry.sessionString, entry.format);
      const assignedProxyId = params.autoAssignProxies && onlineProxies.length > 0
        ? onlineProxies[i % onlineProxies.length].id
        : resolved.effectiveProxyId;

      let displayName = entry.displayName || cleanPhone || `حساب #${entry.lineNumber}`;
      let username = entry.username ? (entry.username.startsWith('@') ? entry.username : `@${entry.username}`) : '';
      let phone = cleanPhone || `imported-${crypto.randomUUID().slice(0, 6)}`;
      let accId = `acc-${crypto.createHash('sha1').update(converted.sessionString).digest('hex').slice(0, 12)}`;
      let isPremium = false;
      let hasAvatar = false;
      let bio = entry.bio;
      let sessionStr = converted.sessionString;

      if (params.validateViaTelegram) {
        await validateProxyHostBeforeConnect(assignedProxyId);
        const client = createClient(
          converted.sessionString,
          resolved.numericApiId,
          resolved.resolvedApiHash,
          resolved.fp,
          assignedProxyId
        );
        try {
          await client.connect();
          const me = (await client.getMe()) as Api.User;
          accId = `acc-${me.id.toString()}`;
          phone = me.phone ? `+${me.phone}` : phone;
          if (existing.some((a) => a.id === accId)) {
            duplicates += 1;
            rows.push({
              lineNumber: entry.lineNumber,
              phone,
              status: 'duplicate',
              message: 'حساب مكرر وفق معرف تيليغرام.',
            });
            continue;
          }
          displayName = [me.firstName, me.lastName].filter(Boolean).join(' ') || displayName;
          username = me.username ? `@${me.username}` : username;
          isPremium = Boolean(me.premium);
          hasAvatar = Boolean(me.photo);
          sessionStr = String(client.session.save() ?? converted.sessionString);
        } finally {
          await destroyClientSafely(client);
        }
      }

      const initialState = params.autoWarm ? ('Warming' as const) : params.validateViaTelegram ? ('Active' as const) : ('Warming' as const);
      const health = computeAccountHealthAndRisk({
        sessionAgeDays: 0,
        has2FA: Boolean(entry.twoFaPassword),
        hasAvatar,
        hasBio: Boolean(bio),
        warmingHours: 0,
        state: initialState,
        proxyId: assignedProxyId,
        residentialProxyMode: Boolean(params.residentialProxyMode),
      });

      const acc: StoredAccountRow = {
        id: accId,
        phone,
        displayName,
        username,
        state: initialState,
        sessionFormat: converted.detectedFormat,
        sessionString: sessionStr,
        proxyId: assignedProxyId,
        apiKeyId: resolved.apiKeyId,
        fingerprint: resolved.fp,
        has2FA: Boolean(entry.twoFaPassword),
        hasAvatar,
        hasBio: Boolean(bio),
        bio,
        sessionAgeDays: 0,
        warmingHours: 0,
        trustScore: health.healthScore,
        healthScore: health.healthScore,
        riskScore: health.riskScore,
        dailyAddsUsed: 0,
        dailyAddsCap: modSettings.defaultDailyInvitesCap,
        dailyDmsUsed: 0,
        dailyDmsCap: modSettings.defaultDailyDmsCap,
        dailyJoinsUsed: 0,
        dailyJoinsCap: modSettings.defaultDailyJoinsCap,
        floodWaitSeconds: 0,
        quarantineUntilIso: null,
        spamBotSummary: params.validateViaTelegram
          ? 'تم الاستيراد والتحقق عبر MTProto'
          : `مستورد جماعياً (${converted.detectedFormat})`,
        lastCheckedAt: new Date().toISOString(),
        joinedPanelAt: new Date().toISOString(),
        folderId: params.folderId ?? 1,
        poolId: params.poolId ?? null,
        tags: params.tags ?? [],
        role: params.role ?? 'worker',
        isPremium,
        residentialProxyMode: Boolean(params.residentialProxyMode),
        phoneCountryCode: extractPhoneCountryCode(phone),
        appVersion: resolved.fp.appVersion,
        silentCheckStatus: params.validateViaTelegram ? 'ok' : 'pending_check',
      };
      upsertAccount(acc);
      if (entry.twoFaPassword) {
        accountsRepo.setStoredAccount2faPassword(acc.id, entry.twoFaPassword);
      }
      existingPhones.add(phone.replace(/\s+/g, ''));
      succeeded += 1;
      rows.push({
        lineNumber: entry.lineNumber,
        phone,
        status: 'succeeded',
        message: 'تم الاستيراد والحفظ المشفر بنجاح.',
        accountId: acc.id,
      });
    } catch (err) {
      failed += 1;
      rows.push({
        lineNumber: entry.lineNumber,
        phone: cleanPhone || `#${entry.lineNumber}`,
        status: 'failed',
        message: err instanceof Error ? err.message : 'فشل تحويل الجلسة.',
      });
    }
  }

  appendLogEntry(
    'System',
    'BatchImport',
    `تقرير الاستيراد الجماعي: نجح ${succeeded}، مكرر ${duplicates}، فشل ${failed}`,
    succeeded > 0 ? 'success' : 'warning'
  );

  return { succeeded, failed, duplicates, totalProcessed: rows.length, rows };
}

// ==========================================
// 3. Detailed Account Card (8 Tabs Live Fetch)
// ==========================================
function mapPrivacyRuleType(rules?: Api.TypePrivacyRule[]): 'everybody' | 'contacts' | 'nobody' {
  if (!rules || rules.length === 0) return 'nobody';
  if (rules.some((r) => r instanceof Api.PrivacyValueAllowAll)) return 'everybody';
  if (rules.some((r) => r instanceof Api.PrivacyValueAllowContacts)) return 'contacts';
  return 'nobody';
}

function buildPrivacyInputRule(val: 'everybody' | 'contacts' | 'nobody'): Api.TypeInputPrivacyRule[] {
  if (val === 'everybody') return [new Api.InputPrivacyValueAllowAll()];
  if (val === 'contacts') return [new Api.InputPrivacyValueAllowContacts()];
  return [new Api.InputPrivacyValueDisallowAll()];
}

export async function fetchAccountCardDetails(accountId: string) {
  const account = getAccountById(accountId, false);
  if (!account) throw new Error('الحساب غير موجود.');

  const allLogs = listLogs().filter(
    (l) => l.accountPhone === account.phone || l.accountPhone === account.id
  );
  const alerts = accountsRepo.listSecurityAlerts().filter((a) => a.accountId === account.id);
  const healthBreakdown = computeAccountHealthAndRisk({
    sessionAgeDays: account.sessionAgeDays,
    has2FA: account.has2FA,
    hasAvatar: account.hasAvatar,
    hasBio: account.hasBio,
    warmingHours: account.warmingHours,
    state: account.state,
    proxyId: account.proxyId,
    residentialProxyMode: account.residentialProxyMode,
    unknownSessionsCount: account.unknownSessionsCount,
    floodWaitEvents24h: account.floodWaitEvents24h,
  });

  let channels: AccountChannelItem[] = [];
  let dialogs: AccountDialogItem[] = [];
  let sessions: AccountTelegramSessionItem[] = [];
  let privacy: AccountPrivacySettings = account.privacySettings ?? {
    phoneNumber: 'contacts',
    lastSeen: 'everybody',
    profilePhoto: 'everybody',
    chatInvite: 'contacts',
    forwards: 'everybody',
    phoneCall: 'contacts',
  };
  let liveTelegramError = '';

  if (account.hasConnectedSession) {
    try {
      await withAccountClient(accountId, async (client) => {
        const detectedDc = Number((client.session as { dcId?: number } | undefined)?.dcId || 0);
        if (detectedDc >= 1 && detectedDc <= 5 && account.dcId !== detectedDc) {
          upsertAccount({ ...account, dcId: detectedDc });
          account.dcId = detectedDc;
        }
        const rawDialogs = await client.getDialogs({ limit: 40 });
        for (const d of rawDialogs) {
          const unreadCount = d.unreadCount || 0;
          const entity = d.entity;
          const title = d.title || 'محادثة';
          const lastMessage = d.message?.message ? String(d.message.message).slice(0, 140) : '';
          const lastDate = d.date ? new Date(d.date * 1000).toISOString() : '';

          if (d.isChannel || d.isGroup) {
            const ch = entity as Api.Channel | Api.Chat | undefined;
            channels.push({
              id: String(d.id ?? title),
              title,
              username: ch && 'username' in ch && ch.username ? `@${ch.username}` : undefined,
              isChannel: Boolean(d.isChannel),
              isGroup: Boolean(d.isGroup),
              unreadCount,
              participantsCount: ch && 'participantsCount' in ch ? Number(ch.participantsCount ?? 0) : undefined,
              isCreator: Boolean(ch && 'creator' in ch && ch.creator),
              isAdmin: Boolean(ch && 'adminRights' in ch && ch.adminRights),
            });
          }
          dialogs.push({
            id: String(d.id ?? title),
            title,
            username: entity && 'username' in entity && entity.username ? `@${entity.username}` : undefined,
            kind: d.isChannel ? 'channel' : d.isGroup ? 'group' : entity && 'bot' in entity && entity.bot ? 'bot' : 'user',
            unreadCount,
            lastMessage,
            lastDate,
          });
        }

        const authRes = await client.invoke(new Api.account.GetAuthorizations());
        sessions = (authRes.authorizations ?? []).map((a) => ({
          hash: a.hash.toString(),
          deviceModel: a.deviceModel || 'Unknown',
          platform: a.platform || 'Unknown',
          systemVersion: a.systemVersion || '',
          appName: a.appName || 'Telegram',
          appVersion: a.appVersion || '',
          country: a.country || '',
          region: a.region || '',
          ip: a.ip || '',
          dateCreated: new Date(a.dateCreated * 1000).toISOString(),
          dateActive: new Date(a.dateActive * 1000).toISOString(),
          isCurrent: Boolean(a.current),
          isOfficialApp: Boolean(a.officialApp),
          isUnknownSuspicious: !a.current && !a.officialApp,
        }));

        try {
          const [pPhone, pSeen, pPhoto, pInvite, pFwd, pCall] = await Promise.all([
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyPhoneNumber() })),
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyStatusTimestamp() })),
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyProfilePhoto() })),
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyChatInvite() })),
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyForwards() })),
            client.invoke(new Api.account.GetPrivacy({ key: new Api.InputPrivacyKeyPhoneCall() })),
          ]);
          privacy = {
            phoneNumber: mapPrivacyRuleType(pPhone.rules),
            lastSeen: mapPrivacyRuleType(pSeen.rules),
            profilePhoto: mapPrivacyRuleType(pPhoto.rules),
            chatInvite: mapPrivacyRuleType(pInvite.rules),
            forwards: mapPrivacyRuleType(pFwd.rules),
            phoneCall: mapPrivacyRuleType(pCall.rules),
          };
          upsertAccount({ ...account, privacySettings: privacy });
        } catch {
          // keep stored privacy
        }
      });
    } catch (err) {
      liveTelegramError = err instanceof Error ? err.message : 'تعذر مزامنة البيانات المباشرة من تيليغرام.';
    }
  }

  const groupsCount = channels.filter((c) => c.isGroup).length;
  const recentOpsCount =
    (account.totalInvitesCount ?? 0) +
    (account.totalDmsCount ?? 0) +
    (account.totalJoinsCount ?? 0) +
    (account.totalCommentsCount ?? 0);
  const deepHealthBreakdown = computeAccountHealthAndRisk({
    sessionAgeDays: account.sessionAgeDays,
    has2FA: account.has2FA,
    hasAvatar: account.hasAvatar,
    hasBio: account.hasBio,
    warmingHours: account.warmingHours,
    state: account.state,
    proxyId: account.proxyId,
    residentialProxyMode: account.residentialProxyMode,
    unknownSessionsCount: account.unknownSessionsCount,
    floodWaitEvents24h: account.floodWaitEvents24h,
    extraCheckMetrics: {
      includeDeepFactors: true,
      groupsCount,
      contactsCount: account.contactsCount ?? 0,
      recentOpsCount,
    },
  });

  return {
    account: { ...account, groupsCount, recentOpsCount },
    healthBreakdown,
    deepHealthBreakdown,
    channels,
    dialogs,
    sessions,
    privacy,
    logs: allLogs.slice(0, 60),
    alerts,
    actionStats: {
      totalInvites: account.totalInvitesCount ?? 0,
      totalDms: account.totalDmsCount ?? 0,
      totalJoins: account.totalJoinsCount ?? 0,
      totalComments: account.totalCommentsCount ?? 0,
      stopsCount: account.stopsCount ?? 0,
      topModule:
        (account.totalDmsCount ?? 0) >= (account.totalInvitesCount ?? 0)
          ? 'المراسلة (DM)'
          : 'النمو والدعوة',
    },
    liveTelegramError,
  };
}

// ==========================================
// 4. Security Operations: 2FA Vault, Sessions Audit, Re-Auth, Privacy
// ==========================================
export async function updateAccount2faAction(params: {
  accountId: string;
  mode: 'set' | 'change' | 'remove' | 'recovery_email';
  currentPassword?: string;
  newPassword?: string;
  hint?: string;
  recoveryEmail?: string;
}) {
  return withAccountClient(params.accountId, async (client, account) => {
    const pwdInfo = await client.invoke(new Api.account.GetPassword());
    const storedPwd = accountsRepo.getStoredAccount2faPassword(account.id);
    const activeCurrent = params.currentPassword || storedPwd;

    const currentCheck =
      pwdInfo.hasPassword && activeCurrent
        ? await computeCheck(pwdInfo, activeCurrent)
        : new Api.InputCheckPasswordEmpty();

    if (params.mode === 'remove') {
      await client.invoke(
        new Api.account.UpdatePasswordSettings({
          password: currentCheck,
          newSettings: new Api.account.PasswordInputSettings({
            newPasswordHash: Buffer.alloc(0),
            hint: '',
          }),
        })
      );
      accountsRepo.setStoredAccount2faPassword(account.id, null);
      upsertAccount({
        ...account,
        has2FA: false,
        twoFaUpdatedAt: new Date().toISOString(),
        lastCheckedAt: new Date().toISOString(),
      });
      appendLogEntry('System', account.phone, 'إزالة التحقق بخطوتين (2FA)', 'warning');
      return { ok: true, has2FA: false };
    }

    if (params.mode === 'recovery_email') {
      if (!params.recoveryEmail?.includes('@')) {
        throw new Error('أدخل بريداً إلكترونياً صحيحاً للاسترداد.');
      }
      await client.invoke(
        new Api.account.UpdatePasswordSettings({
          password: currentCheck,
          newSettings: new Api.account.PasswordInputSettings({
            email: params.recoveryEmail.trim(),
          }),
        })
      );
      upsertAccount({
        ...account,
        hasRecoveryEmail: true,
        twoFaUpdatedAt: new Date().toISOString(),
        recoveryEmailHint: params.recoveryEmail.trim().replace(/(^.).*(@.*$)/, '$1***$2'),
      });
      appendLogEntry('System', account.phone, 'تحديث البريد الإلكتروني لاسترداد 2FA', 'success');
      return { ok: true, hasRecoveryEmail: true };
    }

    if (!params.newPassword || params.newPassword.length < 4) {
      throw new Error('كلمة المرور الجديدة يجب ألا تقل عن 4 أحرف.');
    }
    const algo = pwdInfo.newAlgo;
    if (!(algo instanceof Api.PasswordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow)) {
      throw new Error('خوارزمية التشفير غير مدعومة.');
    }
    const newHash = await computeDigest(algo, params.newPassword);
    await client.invoke(
      new Api.account.UpdatePasswordSettings({
        password: currentCheck,
        newSettings: new Api.account.PasswordInputSettings({
          newAlgo: algo,
          newPasswordHash: newHash,
          hint: params.hint || '',
          email: params.recoveryEmail || undefined,
        }),
      })
    );
    accountsRepo.setStoredAccount2faPassword(account.id, params.newPassword);
    const next = computeAccountHealthAndRisk({ ...account, has2FA: true });
    // Conflict #4: keep Warming state guarded — never promote to Active solely from a 2FA health bump
    const warmingGuarded = account.state === 'Warming' || account.warmingHours < 4;
    const nowIso = new Date().toISOString();
    upsertAccount({
      ...account,
      has2FA: true,
      twoFaUpdatedAt: nowIso,
      hasRecoveryEmail: Boolean(params.recoveryEmail) || account.hasRecoveryEmail,
      recoveryEmailHint: params.recoveryEmail
        ? params.recoveryEmail.trim().replace(/(^.).*(@.*$)/, '$1***$2')
        : account.recoveryEmailHint,
      healthScore: next.healthScore,
      riskScore: next.riskScore,
      trustScore: next.healthScore,
    });
    appendLogEntry(
      'System',
      account.phone,
      warmingGuarded
        ? 'تعيين/تحديث كلمة مرور 2FA (الحساب محمي ضمن التسخين ولن يُرقّى تلقائياً للإنتاج)'
        : 'تعيين/تحديث كلمة مرور 2FA وحفظها مشفرة في الخزينة',
      'success'
    );
    return { ok: true, has2FA: true, warmingGuarded };
  });
}

export async function terminateOtherSessionsOrHash(accountId: string, sessionHash?: string) {
  return withAccountClient(accountId, async (client, account) => {
    if (sessionHash) {
      // Safety guard: never terminate the active/current session of this tool
      const authRes = await client.invoke(new Api.account.GetAuthorizations());
      const target = (authRes.authorizations ?? []).find((a) => a.hash.toString() === sessionHash);
      if (target?.current) {
        throw new Error('ممنوع إنهاء الجلسة الحالية المستخدمة من هذه الأداة.');
      }
      await client.invoke(new Api.account.ResetAuthorization({ hash: BigInt(sessionHash) as unknown as Api.long }));
      appendLogEntry('System', account.phone, `إنهاء الجلسة المشبوهة (${sessionHash})`, 'warning');
    } else {
      await client.invoke(new Api.auth.ResetAuthorizations());
      upsertAccount({ ...account, unknownSessionsCount: 0 });
      appendLogEntry('System', account.phone, 'إنهاء جميع الجلسات الأخرى بنجاح (مع استثناء الجلسة الحالية)', 'success');
    }
    return { ok: true };
  });
}

export async function scheduleReAuthSession(accountId: string, terminateOldAfterMinutes = 12) {
  const account = getAccountById(accountId, false);
  if (!account) throw new Error('الحساب غير موجود.');
  const delayMin = Math.max(10, Math.min(15, terminateOldAfterMinutes));

  const result = await withAccountClient(accountId, async (client) => {
    const authRes = await client.invoke(new Api.account.GetAuthorizations());
    const otherHashes = (authRes.authorizations ?? [])
      .filter((a) => !a.current)
      .map((a) => a.hash.toString());
    const refreshedSession = String(client.session.save() ?? '');
    if (refreshedSession) {
      upsertAccount({
        ...account,
        sessionString: refreshedSession,
        state: 'Active',
        unknownSessionsCount: 0,
        lastCheckedAt: new Date().toISOString(),
      });
    }
    return { otherHashesCount: otherHashes.length };
  });

  if (result.otherHashesCount > 0) {
    setTimeout(() => {
      withAccountClient(accountId, async (c) => {
        await c.invoke(new Api.auth.ResetAuthorizations());
        appendLogEntry(
          'System',
          account.phone,
          `اكتمال إعادة التوثيق: إنهاء الجلسات القديمة تلقائياً بعد ${delayMin} دقيقة`,
          'success'
        );
      }).catch(() => {});
    }, delayMin * 60 * 1000);
  }

  appendLogEntry(
    'System',
    account.phone,
    `تحديث جلسة التوثيق وجدولة إنهاء الجلسة القديمة خلال ${delayMin} دقيقة`,
    'info'
  );
  return { scheduledMinutes: delayMin, otherSessionsPending: result.otherHashesCount };
}

export async function auditUnknownSessionsAcrossAccounts(accountIds?: string[], delayMs = 450) {
  const targets = (
    accountIds && accountIds.length > 0
      ? accountIds.map((id) => getAccountById(id, false)).filter(Boolean)
      : listAccounts(false).filter((a) => a.hasConnectedSession)
  ) as StoredAccountRow[];

  const total = targets.length;
  let scanned = 0;
  let flaggedAccounts = 0;
  let alertsCreated = 0;
  const suspiciousAccounts: Array<{ accountId: string; phone: string; count: number }> = [];
  const safeDelay = Math.max(0, Math.min(5000, Number(delayMs) || 0));

  emitSseEvent('session_audit_progress', { scanned: 0, total, flaggedAccounts: 0, done: total === 0 });

  // B2: Removed hard .slice(0, 25) cap — iterates ALL accounts in paced sequential batches
  for (let i = 0; i < targets.length; i += 1) {
    const acc = targets[i];
    try {
      await withAccountClient(acc.id, async (client) => {
        const authRes = await client.invoke(new Api.account.GetAuthorizations());
        const suspicious = (authRes.authorizations ?? []).filter((a) => !a.current);
        scanned += 1;
        upsertAccount({
          ...acc,
          unknownSessionsCount: suspicious.length,
          lastAuditAt: new Date().toISOString(),
        });
        if (suspicious.length > 0) {
          flaggedAccounts += 1;
          suspiciousAccounts.push({ accountId: acc.id, phone: acc.phone, count: suspicious.length });
          for (const s of suspicious.slice(0, 5)) {
            accountsRepo.createSecurityAlert({
              accountId: acc.id,
              accountPhone: acc.phone,
              alertType: 'unknown_session',
              severity: 'warning',
              title: `جلسة إضافية غير مؤكدة (${s.deviceModel || s.platform})`,
              details: `الموقع: ${s.country || '-'} · IP: ${s.ip || '-'} · التطبيق: ${s.appName || '-'}`,
              sessionHash: s.hash.toString(),
            });
            alertsCreated += 1;
          }
          emitSseEvent('session_audit_alert', {
            accountId: acc.id,
            phone: acc.phone,
            suspiciousCount: suspicious.length,
          });
        }
      });
    } catch {
      scanned += 1;
      // skip unreachable account
    }

    emitSseEvent('session_audit_progress', {
      scanned,
      total,
      flaggedAccounts,
      phone: acc.phone,
      done: i === targets.length - 1,
    });

    if (safeDelay > 0 && i < targets.length - 1) {
      await new Promise((r) => setTimeout(r, safeDelay));
    }
  }

  return { scanned, total, flaggedAccounts, alertsCreated, suspiciousAccounts };
}

export async function updateAccountPrivacyRules(
  accountId: string,
  privacy: Partial<AccountPrivacySettings>
) {
  return withAccountClient(accountId, async (client, account) => {
    const merged: AccountPrivacySettings = {
      phoneNumber: privacy.phoneNumber ?? account.privacySettings?.phoneNumber ?? 'contacts',
      lastSeen: privacy.lastSeen ?? account.privacySettings?.lastSeen ?? 'everybody',
      profilePhoto: privacy.profilePhoto ?? account.privacySettings?.profilePhoto ?? 'everybody',
      chatInvite: privacy.chatInvite ?? account.privacySettings?.chatInvite ?? 'contacts',
      forwards: privacy.forwards ?? account.privacySettings?.forwards ?? 'everybody',
      phoneCall: privacy.phoneCall ?? account.privacySettings?.phoneCall ?? 'contacts',
    };

    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyPhoneNumber(),
        rules: buildPrivacyInputRule(merged.phoneNumber),
      })
    );
    await new Promise((r) => setTimeout(r, 250));
    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyStatusTimestamp(),
        rules: buildPrivacyInputRule(merged.lastSeen),
      })
    );
    await new Promise((r) => setTimeout(r, 250));
    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyProfilePhoto(),
        rules: buildPrivacyInputRule(merged.profilePhoto),
      })
    );
    await new Promise((r) => setTimeout(r, 250));
    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyChatInvite(),
        rules: buildPrivacyInputRule(merged.chatInvite),
      })
    );
    await new Promise((r) => setTimeout(r, 250));
    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyForwards(),
        rules: buildPrivacyInputRule(merged.forwards),
      })
    );
    await new Promise((r) => setTimeout(r, 250));
    await client.invoke(
      new Api.account.SetPrivacy({
        key: new Api.InputPrivacyKeyPhoneCall(),
        rules: buildPrivacyInputRule(merged.phoneCall),
      })
    );

    upsertAccount({ ...account, privacySettings: merged });
    appendLogEntry('System', account.phone, 'تحديث جميع قواعد الخصوصية الست على تيليغرام', 'success');
    return merged;
  });
}

// ==========================================
// 5. Profile Studio (Full Fields + Avatar + Batch + AI)
// ==========================================
export async function updateAccountFullProfile(params: {
  accountId: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  bio?: string;
  birthdate?: string | null;
  personalChannel?: string | null;
  avatarBase64?: string | null;
  removeAllAvatars?: boolean;
}) {
  const safety = validateProfileSafety({
    firstName: params.firstName,
    lastName: params.lastName,
    username: params.username,
    bio: params.bio,
  });
  if (!safety.valid) {
    throw new Error(safety.errors[0] || 'بيانات الملف الشخصي مخالفة لضوابط السلامة.');
  }

  return withAccountClient(params.accountId, async (client, account) => {
    // Record profile snapshot before applying edits for 1-click rollback
    const [curFirst, ...curLastParts] = (account.displayName || '').trim().split(/\s+/);
    accountsRepo.recordProfileHistory(account.id, {
      firstName: curFirst || '',
      lastName: curLastParts.join(' '),
      username: account.username || '',
      bio: account.bio || '',
      birthdate: account.birthdate ?? null,
      personalChannel: account.personalChannel ?? null,
    });

    // Track fields actually applied to Telegram so partial failures stay synced with DB
    let appliedDisplay = account.displayName;
    let appliedUsername = account.username;
    let appliedBio = account.bio;
    let appliedBirthdate: string | null | undefined = account.birthdate;
    let appliedPersonalChannel: string | null | undefined = account.personalChannel;
    let appliedHasAvatar = account.hasAvatar;
    let appliedAvatarHash = account.avatarHash ?? null;

    const persistPartial = () => {
      const hasBioNow = Boolean(appliedBio && appliedBio.trim());
      const healthNow = computeAccountHealthAndRisk({ ...account, hasAvatar: appliedHasAvatar, hasBio: hasBioNow });
      upsertAccount({
        ...account,
        displayName: appliedDisplay,
        username: appliedUsername,
        bio: appliedBio,
        hasBio: hasBioNow,
        hasAvatar: appliedHasAvatar,
        avatarHash: appliedAvatarHash,
        birthdate: appliedBirthdate,
        personalChannel: appliedPersonalChannel,
        lastProfileEditAt: new Date().toISOString(),
        healthScore: healthNow.healthScore,
        riskScore: healthNow.riskScore,
        trustScore: healthNow.healthScore,
      });
    };

    try {
      if (params.firstName !== undefined || params.lastName !== undefined || params.bio !== undefined) {
        await client.invoke(
          new Api.account.UpdateProfile({
            firstName: params.firstName?.trim(),
            lastName: params.lastName?.trim(),
            about: params.bio?.trim(),
          })
        );
        appliedDisplay = [params.firstName, params.lastName].filter(Boolean).join(' ').trim() || appliedDisplay;
        if (params.bio !== undefined) appliedBio = params.bio.trim();
        await new Promise((r) => setTimeout(r, 300));
      }

      if (params.username !== undefined) {
        const cleanU = params.username.trim().replace(/^@/, '');
        await client.invoke(new Api.account.UpdateUsername({ username: cleanU }));
        appliedUsername = cleanU ? `@${cleanU}` : '';
        await new Promise((r) => setTimeout(r, 300));
      }

      if (params.birthdate !== undefined) {
        if (params.birthdate === null || params.birthdate.trim() === '') {
          await client.invoke(new Api.account.UpdateBirthday({ birthday: undefined }));
          appliedBirthdate = null;
        } else {
          const [y, m, d] = params.birthdate.split('-').map((n) => Number(n));
          if (Number.isInteger(d) && Number.isInteger(m)) {
            await client.invoke(
              new Api.account.UpdateBirthday({
                birthday: new Api.Birthday({
                  day: d,
                  month: m,
                  year: Number.isInteger(y) && y > 1900 ? y : undefined,
                }),
              })
            );
            appliedBirthdate = params.birthdate.trim();
          }
        }
        await new Promise((r) => setTimeout(r, 300));
      }

      if (params.personalChannel !== undefined) {
        if (!params.personalChannel?.trim()) {
          await client.invoke(new Api.account.UpdatePersonalChannel({ channel: new Api.InputChannelEmpty() }));
          appliedPersonalChannel = null;
        } else {
          const ent = await client.getInputEntity(normalizeTelegramHandle(params.personalChannel));
          if (!(ent instanceof Api.InputChannel)) {
            throw new Error('المعرف المحدد ليس قناة صالحة لربطها كقناة شخصية.');
          }
          await client.invoke(new Api.account.UpdatePersonalChannel({ channel: ent }));
          appliedPersonalChannel = params.personalChannel.trim();
        }
        await new Promise((r) => setTimeout(r, 300));
      }

      if (params.removeAllAvatars) {
        const photosRes = await client.invoke(
          new Api.photos.GetUserPhotos({
            userId: new Api.InputUserSelf(),
            offset: 0,
            limit: 100,
          })
        );
        const photoItems = ('photos' in photosRes ? photosRes.photos : []).filter(
          (p): p is Api.Photo => p instanceof Api.Photo
        );
        if (photoItems.length > 0) {
          await client.invoke(
            new Api.photos.DeletePhotos({
              id: photoItems.map(
                (p) =>
                  new Api.InputPhoto({
                    id: p.id,
                    accessHash: p.accessHash,
                    fileReference: p.fileReference,
                  })
              ),
            })
          );
        }
        appliedHasAvatar = false;
        appliedAvatarHash = null;
      }

      if (params.avatarBase64) {
        const mimeMatch = params.avatarBase64.match(/^data:image\/(png|jpeg|jpg|webp);base64,/i);
        const ext = mimeMatch?.[1]?.toLowerCase() === 'png' ? 'png' : mimeMatch?.[1]?.toLowerCase() === 'webp' ? 'webp' : 'jpg';
        const rawB64 = params.avatarBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        const buf = Buffer.from(rawB64, 'base64');
        if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
          const uploaded = await client.uploadFile({
            file: new CustomFile(`avatar.${ext}`, buf.length, '', buf),
            workers: 1,
          });
          await client.invoke(new Api.photos.UploadProfilePhoto({ file: uploaded }));
          appliedHasAvatar = true;
          appliedAvatarHash = crypto.createHash('sha256').update(buf).digest('hex');
        }
      }
    } catch (err) {
      persistPartial();
      throw err;
    }

    persistPartial();
    appendLogEntry('System', account.phone, 'تحديث الملف الشخصي الكامل على تيليغرام', 'success');
    return getAccountById(account.id, false)!;
  });
}

// ==========================================
// 6. Unified Checker & Links Checker
// ==========================================
export async function runUnifiedAccountsChecker(params: {
  scope: 'selected' | 'pool' | 'all_active';
  accountIds?: string[];
  poolId?: string;
  includePremium?: boolean;
  includeChatsCount?: boolean;
  includeChannelsCount?: boolean;
  include2fa?: boolean;
}) {
  const all = listAccounts(false);
  let targets: StoredAccountRow[] = [];
  if (params.scope === 'selected' && Array.isArray(params.accountIds)) {
    const idSet = new Set(params.accountIds);
    targets = all.filter((a) => idSet.has(a.id));
  } else if (params.scope === 'pool' && params.poolId) {
    targets = all.filter((a) => a.poolId === params.poolId);
  } else {
    targets = all.filter((a) => !a.isArchived && a.state !== 'Banned');
  }

  const CHECK_CAP = 40;
  const slicedTargets = targets.slice(0, CHECK_CAP);
  const truncatedCount = Math.max(0, targets.length - slicedTargets.length);
  const results: AccountCheckReportEntry[] = [];
  for (let idx = 0; idx < slicedTargets.length; idx += 1) {
    const acc = slicedTargets[idx];
    const nowIso = new Date().toISOString();
    if (!acc.hasConnectedSession) {
      results.push({
        accountId: acc.id,
        phone: acc.phone,
        displayName: acc.displayName,
        resultStatus: acc.state === 'Banned' ? 'محظور' : 'يحتاج إعادة توثيق',
        authorized: false,
        spamSummary: 'لا توجد جلسة MTProto متصلة',
        checkedAt: nowIso,
      });
      continue;
    }

    try {
      await withAccountClient(acc.id, async (client, rawAcc) => {
        const me = (await client.getMe()) as Api.User;
        const isPremium = Boolean(me.premium);
        let has2FA = acc.has2FA;
        let chatsCount: number | undefined;
        let channelsCount: number | undefined;

        if (params.include2fa) {
          const pInfo = await client.invoke(new Api.account.GetPassword());
          has2FA = Boolean(pInfo.hasPassword);
        }

        if (params.includeChatsCount || params.includeChannelsCount) {
          const d = await client.getDialogs({ limit: 80 });
          chatsCount = d.length;
          channelsCount = d.filter((item) => item.isChannel).length;
        }

        // Check @SpamBot with safer wait for slower proxies
        let spamStatus: 'free' | 'temporary' | 'permanent' | 'unknown' = 'unknown';
        let spamSummary = 'لم يرد @SpamBot خلال المهلة';
        try {
          await client.sendMessage('SpamBot', { message: '/start' });
          await new Promise((r) => setTimeout(r, 2000));
          const msgs = await client.getMessages('SpamBot', { limit: 1 });
          const txt = msgs[0]?.message || '';
          if (txt) {
            const p = parseSpamBotReply(txt);
            spamStatus = p.status;
            spamSummary = txt.slice(0, 160);
          }
        } catch {
          // keep unknown
        }

        const keepProtected =
          acc.state === 'Warming' || acc.state === 'FloodWait' || acc.state === 'Frozen';
        let nextState = acc.state;
        let resultStatus: AccountCheckReportEntry['resultStatus'] = acc.state === 'Warming' ? 'نشط' : 'عامل';
        if (me.restricted || spamStatus === 'temporary') {
          nextState = 'Quarantined';
          resultStatus = 'مقيد';
        } else if (spamStatus === 'permanent') {
          nextState = 'Banned';
          resultStatus = 'محظور';
        } else if (spamStatus === 'unknown') {
          nextState = acc.state;
          resultStatus = 'عامل';
        } else {
          nextState = keepProtected ? acc.state : 'Active';
        }

        upsertAccount({
          ...rawAcc,
          displayName: [me.firstName, me.lastName].filter(Boolean).join(' ') || acc.displayName,
          username: me.username ? `@${me.username}` : acc.username,
          isPremium,
          has2FA,
          state: nextState,
          spamBotSummary: spamSummary,
          silentCheckStatus:
            spamStatus === 'free' ? 'ok' : spamStatus === 'unknown' ? rawAcc.silentCheckStatus ?? 'ok' : 'restricted',
          lastCheckedAt: nowIso,
        });

        results.push({
          accountId: acc.id,
          phone: acc.phone,
          displayName: acc.displayName,
          resultStatus,
          authorized: true,
          isPremium: params.includePremium ? isPremium : undefined,
          has2FA: params.include2fa ? has2FA : undefined,
          chatsCount,
          channelsCount,
          spamSummary,
          checkedAt: nowIso,
        });
      });
    } catch (err) {
      const msg = ((err as { errorMessage?: string; message?: string })?.errorMessage ||
        (err instanceof Error ? err.message : 'UNKNOWN')).toUpperCase();
      let resultStatus: AccountCheckReportEntry['resultStatus'] = 'غير صالح';
      if (msg.includes('BANNED') || msg.includes('DEACTIVATED')) resultStatus = 'محظور';
      else if (msg.includes('AUTH_KEY') || msg.includes('REVOKED')) resultStatus = 'يحتاج إعادة توثيق';
      else if (msg.includes('FROZEN')) resultStatus = 'مجمد';
      else if (msg.includes('FLOOD')) resultStatus = 'مقيد';

      results.push({
        accountId: acc.id,
        phone: acc.phone,
        displayName: acc.displayName,
        resultStatus,
        authorized: false,
        spamSummary: err instanceof Error ? err.message : msg,
        checkedAt: nowIso,
        error: err instanceof Error ? err.message : msg,
      });
    }
    if (idx < slicedTargets.length - 1) {
      await new Promise((r) => setTimeout(r, 800 + Math.floor(Math.random() * 600)));
    }
  }

  const reportId = accountsRepo.insertCheckReport(params.scope, results);
  return { reportId, totalChecked: results.length, truncatedCount, results };
}

export async function checkTelegramLinksBatch(accountId: string, links: string[]) {
  return withAccountClient(accountId, async (client) => {
    const cleanLinks = links.map((l) => l.trim()).filter(Boolean);
    const sliced = cleanLinks.slice(0, 25);
    const out: Array<{ link: string; valid: boolean; title?: string; kind?: string; error?: string }> = [];
    for (let i = 0; i < sliced.length; i += 1) {
      const raw = sliced[i];
      const clean = normalizeTelegramHandle(raw);
      if (!clean) continue;
      try {
        const entity = await client.getEntity(clean);
        out.push({
          link: raw,
          valid: true,
          title: 'title' in entity ? String(entity.title) : 'firstName' in entity ? String(entity.firstName) : clean,
          kind: entity instanceof Api.Channel ? (entity.broadcast ? 'قناة' : 'مجموعة فائقة') : 'كيان تيليغرام',
        });
      } catch (err) {
        out.push({
          link: raw,
          valid: false,
          error: err instanceof Error ? err.message : 'رابط غير صالح أو خاص',
        });
      }
      if (i < sliced.length - 1) {
        await new Promise((r) => setTimeout(r, 500 + Math.floor(Math.random() * 400)));
      }
    }
    return { results: out, truncatedCount: Math.max(0, cleanLinks.length - sliced.length) };
  });
}

// ==========================================
// 7. Auto-Distribute Proxies + Bulk Operations + Bulk Telegram Actions
// ==========================================
export function autoDistributeHealthyProxies(accountIds?: string[]) {
  const allProxies = listProxies();
  const proxies = allProxies.filter(
    (p) => p.status === 'online' && (p.protocol === 'SOCKS5' || p.protocol === 'MTProto')
  );
  if (proxies.length === 0) {
    throw new Error('لا توجد بروكسيات SOCKS5 أو MTProto متصلة (Online) لتوزيعها على الحسابات.');
  }
  const allAccounts = listAccounts(false);
  const targets =
    accountIds && accountIds.length > 0
      ? allAccounts.filter((a) => accountIds.includes(a.id) && !a.residentialProxyMode)
      : allAccounts.filter((a) => !a.proxyId && !a.residentialProxyMode);

  const loadCounts: Record<string, number> = {};
  for (const p of proxies) {
    loadCounts[p.id] = allAccounts.filter((a) => a.proxyId === p.id).length;
  }

  let updated = 0;
  for (const acc of targets) {
    const chosen = pickBestGeoMatchedProxy(acc.phone, proxies, loadCounts);
    if (!chosen) continue;
    upsertAccount({
      ...acc,
      proxyId: chosen.id,
      state: acc.state === 'Proxy Dead' ? 'Active' : acc.state,
    });
    loadCounts[chosen.id] = (loadCounts[chosen.id] ?? 0) + 1;
    updated += 1;
  }

  appendLogEntry('System', 'ProxyDistributor', `تم توزيع البروكسيات السليمة على ${updated} حساب بمطابقة جغرافية`, 'success');
  return { updated, proxyCount: proxies.length };
}

export async function runBulkTelegramActions(params: {
  accountIds: string[];
  action:
    | 'join_channels'
    | 'leave_channels'
    | 'create_group'
    | 'create_channel'
    | 'build_folder'
    | 'search_chats'
    | 'manage_admin'
    | 'edit_message'
    | 'copy_stories'
    | 'clone_channel'
    | 'read_chats';
  targets?: string[];
  title?: string;
  about?: string;
  folderName?: string;
  query?: string;
  targetChat?: string;
  targetUser?: string;
  adminPromote?: boolean;
  messageId?: number;
  newText?: string;
}) {
  const results: Array<{ accountId: string; ok: boolean; detail: string }> = [];
  const slicedAccs = params.accountIds.slice(0, 20);
  for (let ai = 0; ai < slicedAccs.length; ai += 1) {
    const accId = slicedAccs[ai];
    try {
      const detail = await withAccountClient(accId, async (client, account) => {
        if (params.action === 'join_channels' && params.targets) {
          let joined = 0;
          const slicedT = params.targets.slice(0, 10);
          for (let ti = 0; ti < slicedT.length; ti += 1) {
            await client.invoke(new Api.channels.JoinChannel({ channel: normalizeTelegramHandle(slicedT[ti]) }));
            joined += 1;
            if (ti < slicedT.length - 1) await new Promise((r) => setTimeout(r, 700 + Math.floor(Math.random() * 500)));
          }
          return `انضمام إلى ${joined} قناة/مجموعة`;
        }
        if (params.action === 'leave_channels' && params.targets) {
          let left = 0;
          const slicedT = params.targets.slice(0, 10);
          for (let ti = 0; ti < slicedT.length; ti += 1) {
            await client.invoke(new Api.channels.LeaveChannel({ channel: normalizeTelegramHandle(slicedT[ti]) }));
            left += 1;
            if (ti < slicedT.length - 1) await new Promise((r) => setTimeout(r, 500 + Math.floor(Math.random() * 400)));
          }
          return `مغادرة ${left} قناة/مجموعة`;
        }
        if (params.action === 'create_channel' || params.action === 'create_group') {
          const created = await client.invoke(
            new Api.channels.CreateChannel({
              title: params.title || `قناة ${account.displayName}`,
              about: params.about || '',
              broadcast: params.action === 'create_channel',
              megagroup: params.action === 'create_group',
            })
          );
          return `تم إنشاء: ${(created as Api.Updates)?.chats?.[0]?.id?.toString() || params.title || 'تم'}`;
        }
        if (params.action === 'build_folder') {
          const dialogs = await client.getDialogs({ limit: 30 });
          const targetPeers: Api.TypeInputPeer[] = [];
          if (params.targets && params.targets.length > 0) {
            for (const t of params.targets.slice(0, 15)) {
              const p = await client.getInputEntity(normalizeTelegramHandle(t));
              targetPeers.push(p);
            }
          } else {
            for (const d of dialogs.slice(0, 12)) {
              if (d.inputEntity) targetPeers.push(d.inputEntity);
            }
          }
          const existingFiltersRes = await client.invoke(new Api.messages.GetDialogFilters());
          const usedIds = new Set<number>();
          const filterList = 'filters' in existingFiltersRes ? existingFiltersRes.filters : [];
          for (const fl of filterList) {
            if ('id' in fl && typeof fl.id === 'number') usedIds.add(fl.id);
          }
          let filterId = 2;
          while (usedIds.has(filterId) && filterId < 250) filterId += 1;
          await client.invoke(
            new Api.messages.UpdateDialogFilter({
              id: filterId,
              filter: new Api.DialogFilter({
                id: filterId,
                title: new Api.TextWithEntities({ text: params.folderName || 'مجلد العمل', entities: [] }),
                pinnedPeers: [],
                includePeers: targetPeers,
                excludePeers: [],
              }),
            })
          );
          return `تم بناء مجلد تيليغرام #${filterId} (${targetPeers.length} محادثات)`;
        }
        if (params.action === 'search_chats') {
          const res = await client.invoke(new Api.contacts.Search({ q: params.query || 'news', limit: 10 }));
          return `العثور على ${res.chats.length} قناة/مجموعة و${res.users.length} مستخدم`;
        }
        if (params.action === 'manage_admin' && params.targetChat && params.targetUser) {
          await client.invoke(
            new Api.channels.EditAdmin({
              channel: normalizeTelegramHandle(params.targetChat),
              userId: normalizeTelegramHandle(params.targetUser),
              adminRights: new Api.ChatAdminRights({
                postMessages: Boolean(params.adminPromote),
                editMessages: Boolean(params.adminPromote),
                deleteMessages: Boolean(params.adminPromote),
                inviteUsers: Boolean(params.adminPromote),
                banUsers: Boolean(params.adminPromote),
                pinMessages: Boolean(params.adminPromote),
              }),
              rank: params.adminPromote ? 'مشرف' : '',
            })
          );
          return params.adminPromote ? 'تمت ترقية المشرف' : 'تمت إزالة صلاحيات المشرف';
        }
        if (params.action === 'edit_message' && params.targetChat && params.messageId && params.newText) {
          await client.invoke(
            new Api.messages.EditMessage({
              peer: normalizeTelegramHandle(params.targetChat),
              id: Number(params.messageId),
              message: params.newText,
            })
          );
          return `تم تعديل الرسالة #${params.messageId}`;
        }
        if (params.action === 'read_chats') {
          const dialogs = await client.getDialogs({ limit: 20 });
          const unreadTotal = dialogs.reduce((s, d) => s + (d.unreadCount || 0), 0);
          const titles = dialogs
            .slice(0, 5)
            .map((d) => `${d.title || 'محادثة'}(${d.unreadCount || 0})`)
            .join('، ');
          return `قراءة ${dialogs.length} محادثة (${unreadTotal} غير مقروءة): ${titles || 'لا توجد محادثات'}`;
        }
        if (params.action === 'clone_channel' && params.targetChat) {
          const sourceHandle = normalizeTelegramHandle(params.targetChat);
          const sourceEntity = await client.getEntity(sourceHandle);
          const sourceTitle =
            params.title?.trim() ||
            ('title' in sourceEntity && sourceEntity.title ? `${sourceEntity.title}` : `نسخة ${sourceHandle}`);
          let sourceAbout = params.about?.trim() || '';
          let aboutSkipped = false;
          try {
            if (sourceEntity instanceof Api.Channel) {
              const full = await client.invoke(new Api.channels.GetFullChannel({ channel: sourceHandle }));
              if (!sourceAbout && 'fullChat' in full && full.fullChat && 'about' in full.fullChat) {
                sourceAbout = String(full.fullChat.about || '');
              }
            }
          } catch {
            aboutSkipped = !sourceAbout;
          }
          const created = (await client.invoke(
            new Api.channels.CreateChannel({
              title: sourceTitle.slice(0, 128),
              about: sourceAbout.slice(0, 255),
              broadcast: true,
            })
          )) as Api.Updates;
          const destChat = created.chats?.[0];
          const recentMsgs = await client.getMessages(sourceHandle, { limit: 8 });
          let copiedPosts = 0;
          if (destChat) {
            for (const msg of [...recentMsgs].reverse()) {
              if (!msg.message?.trim()) continue;
              await client.sendMessage(destChat.id, { message: msg.message });
              copiedPosts += 1;
              await new Promise((r) => setTimeout(r, 600));
            }
          }
          return `استنساخ القناة "${sourceTitle}" ونشر ${copiedPosts} منشورات نصية${aboutSkipped ? ' (تعذر نسخ الوصف)' : ''}`;
        }
        if (params.action === 'copy_stories' && params.targetChat) {
          if (!params.query?.trim()) {
            throw new Error('أدخل معرف الوجهة المطلوبة لنقل نصوص القصص إليها.');
          }
          const sourcePeer = await client.getInputEntity(normalizeTelegramHandle(params.targetChat));
          const storiesRes = await client.invoke(new Api.stories.GetPeerStories({ peer: sourcePeer }));
          const stories = storiesRes.stories?.stories ?? [];
          if (stories.length === 0) {
            return 'لا توجد قصص نشطة حالياً في الحساب/القناة المصدر';
          }
          let reposted = 0;
          for (const st of stories.slice(0, 3)) {
            if (st instanceof Api.StoryItem && st.caption) {
              await client.sendMessage(normalizeTelegramHandle(params.query), { message: st.caption });
              reposted += 1;
              await new Promise((r) => setTimeout(r, 600));
            }
          }
          return `تم جلب ${stories.length} قصص ونقل ${reposted} وصف نصي للوجهة (الوسائط لا تُنسخ تلقائياً)`;
        }
        return 'تم التنفيذ';
      });
      results.push({ accountId: accId, ok: true, detail });
    } catch (err) {
      results.push({
        accountId: accId,
        ok: false,
        detail: err instanceof Error ? err.message : 'فشل التنفيذ',
      });
    }
    if (ai < slicedAccs.length - 1) {
      await new Promise((r) => setTimeout(r, 1000 + Math.floor(Math.random() * 600)));
    }
  }
  return results;
}

export async function runBulkOperations(params: {
  accountIds: string[];
  operation:
    | 'assign_proxy'
    | 'assign_pool'
    | 'set_role'
    | 'add_tags'
    | 'remove_tags'
    | 'start_warm'
    | 'pause_warm'
    | 'stop_warm'
    | 'quarantine'
    | 'release_quarantine'
    | 'lift_spam'
    | 'disable'
    | 'enable'
    | 'archive'
    | 'unarchive'
    | 'delete';
  proxyId?: string | null;
  poolId?: string | null;
  role?: AccountRole;
  tags?: string[];
}) {
  const results: Array<{ accountId: string; phone: string; ok: boolean; message: string }> = [];
  for (const id of params.accountIds.slice(0, 100)) {
    const acc = getAccountById(id, false);
    if (!acc) {
      results.push({ accountId: id, phone: id, ok: false, message: 'غير موجود' });
      continue;
    }
    try {
      switch (params.operation) {
        case 'assign_proxy':
          upsertAccount({
            ...acc,
            proxyId: params.proxyId || null,
            state: acc.state === 'Proxy Dead' && params.proxyId ? 'Active' : acc.state,
          });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تم ربط البروكسي' });
          break;
        case 'assign_pool':
          accountsRepo.assignPoolToAccounts([id], params.poolId || null);
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تم تحديث المجمع' });
          break;
        case 'set_role':
          accountsRepo.updateAccountRole([id], params.role || 'worker');
          results.push({ accountId: id, phone: acc.phone, ok: true, message: `تم تعيين الدور: ${params.role}` });
          break;
        case 'add_tags':
          accountsRepo.updateAccountTags([id], 'add', params.tags ?? []);
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تمت إضافة الوسوم' });
          break;
        case 'remove_tags':
          accountsRepo.updateAccountTags([id], 'remove', params.tags ?? []);
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تمت إزالة الوسوم' });
          break;
        case 'start_warm':
          upsertAccount({ ...acc, state: 'Warming', currentModule: 'warmer' });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'بدأ التسخين' });
          break;
        case 'pause_warm':
          upsertAccount({ ...acc, currentModule: null });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'إيقاف مؤقت للتسخين' });
          break;
        case 'stop_warm':
          upsertAccount({ ...acc, state: 'Active', currentModule: null });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'إنهاء التسخين وتجهيز للعمل' });
          break;
        case 'quarantine':
          upsertAccount({
            ...acc,
            state: 'Quarantined',
            quarantineUntilIso: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
            folderId: 3,
          });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'نُقل للحجر 72 ساعة' });
          break;
        case 'release_quarantine':
        case 'lift_spam':
          upsertAccount({
            ...acc,
            state: 'Warming',
            quarantineUntilIso: null,
            floodWaitSeconds: 0,
            folderId: 1,
          });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'فك الحجر وإرجاع للتسخين' });
          break;
        case 'disable':
          upsertAccount({ ...acc, isDisabled: true, state: 'Frozen', currentModule: null });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تم تعطيل الحساب' });
          break;
        case 'enable':
          upsertAccount({ ...acc, isDisabled: false, state: 'Active' });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تم تفعيل الحساب' });
          break;
        case 'archive':
          upsertAccount({ ...acc, isArchived: true, folderId: 2, currentModule: null });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تمت الأرشفة' });
          break;
        case 'unarchive':
          upsertAccount({ ...acc, isArchived: false, folderId: 1 });
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'فك الأرشفة' });
          break;
        case 'delete':
          deleteAccount(id);
          results.push({ accountId: id, phone: acc.phone, ok: true, message: 'تم حذف الحساب' });
          break;
      }
    } catch (err) {
      results.push({
        accountId: id,
        phone: acc.phone,
        ok: false,
        message: err instanceof Error ? err.message : 'فشل الإجراء',
      });
    }
  }
  return results;
}

// ==========================================
// 8. Archive/TData Import, Dead-Proxy Auto-Replace, Photos & Rollback, ZIP & Encrypted Backup
// ==========================================
function tryExtractSqliteSessionBuffer(buf: Buffer): { sessionString: string; phoneHint?: string } | null {
  if (buf.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
    return null;
  }
  const tmpFile = path.join(os.tmpdir(), `ak_sess_${crypto.randomUUID()}.sqlite`);
  try {
    fs.writeFileSync(tmpFile, buf);
    const sdb = new DatabaseSync(tmpFile, { readOnly: true });
    try {
      const row = sdb
        .prepare('SELECT dc_id, server_address, port, auth_key FROM sessions LIMIT 1')
        .get() as { dc_id: number; server_address: string; port: number; auth_key: Uint8Array } | undefined;
      if (!row || !row.auth_key) return null;
      const converted = convertSessionInputToGramJs(
        JSON.stringify({
          dcId: Number(row.dc_id || 2),
          serverAddress: String(row.server_address || '149.154.167.50'),
          port: Number(row.port || 443),
          authKeyHex: Buffer.from(row.auth_key).toString('hex'),
        }),
        'JSON'
      );
      return { sessionString: converted.sessionString };
    } finally {
      sdb.close();
    }
  } catch {
    return null;
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function importAccountsArchive(params: {
  archiveBase64?: string;
  files?: Array<{ path: string; contentText?: string; contentBase64?: string; sizeBytes: number }>;
  apiKeyId?: string;
  fingerprintId?: number | null;
  proxyId?: string | null;
  autoAssignProxies?: boolean;
  residentialProxyMode?: boolean;
  poolId?: string | null;
  folderId?: number;
  tags?: string[];
  role?: AccountRole;
  autoWarm?: boolean;
  validateViaTelegram?: boolean;
}) {
  const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
  const collectedEntries: Array<Record<string, unknown>> = [];
  const rawTextLines: string[] = [];
  const classifiedInput: Array<{ path: string; sizeBytes: number }> = [];
  const jsonMetaByStem = new Map<string, Record<string, unknown>>();
  const sessionByStem = new Map<string, { sessionString: string; format: SessionFormat }>();

  const processFile = (filePath: string, buf: Buffer) => {
    classifiedInput.push({ path: filePath, sizeBytes: buf.length });
    const norm = filePath.replace(/\\/g, '/');
    const lower = norm.toLowerCase();
    const stem = path.posix.basename(norm, path.posix.extname(norm));

    if (lower.endsWith('.json')) {
      try {
        const parsed = JSON.parse(buf.toString('utf8')) as unknown;
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          if (obj.sessionString || obj.session || obj.string_session || obj.auth_key_hex) {
            collectedEntries.push(obj);
          } else {
            jsonMetaByStem.set(stem, obj);
          }
        }
      } catch {
        // ignore invalid json
      }
      return;
    }

    if (lower.endsWith('.session')) {
      const sqliteAttempt = tryExtractSqliteSessionBuffer(buf);
      if (sqliteAttempt) {
        sessionByStem.set(stem, { sessionString: sqliteAttempt.sessionString, format: 'Telethon' });
        return;
      }
      const txt = buf.toString('utf8').trim();
      if (txt.length >= 20) {
        sessionByStem.set(stem, { sessionString: txt, format: 'StringSession' });
      }
      return;
    }

    if (lower.endsWith('.txt') || lower.endsWith('.csv')) {
      const txt = buf.toString('utf8').trim();
      if (txt) rawTextLines.push(txt);
    }
  };

  if (params.archiveBase64) {
    const cleanB64 = params.archiveBase64.replace(/^data:[^;]+;base64,/, '');
    const zipBuf = Buffer.from(cleanB64, 'base64');
    if (zipBuf.length > MAX_ARCHIVE_BYTES) {
      throw new Error('حجم الأرشيف يتجاوز الحد الأقصى المسموح به (50 ميجابايت).');
    }
    const zip = await JSZip.loadAsync(zipBuf);
    const entries = Object.values(zip.files) as JSZip.JSZipObject[];
    for (const zEntry of entries) {
      if (zEntry.dir) continue;
      const contentBuf = await zEntry.async('nodebuffer');
      processFile(zEntry.name, contentBuf);
    }
  }

  if (Array.isArray(params.files)) {
    let total = 0;
    for (const f of params.files.slice(0, 300)) {
      total += f.sizeBytes || 0;
      if (total > MAX_ARCHIVE_BYTES) {
        throw new Error('إجمالي حجم ملفات المجلد يتجاوز 50 ميجابايت.');
      }
      const buf = f.contentBase64
        ? Buffer.from(f.contentBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
        : Buffer.from(f.contentText || '', 'utf8');
      processFile(f.path, buf);
    }
  }

  // Merge paired .session + .json metadata
  for (const [stem, sess] of sessionByStem.entries()) {
    const meta = jsonMetaByStem.get(stem) || {};
    collectedEntries.push({
      ...meta,
      phone: meta.phone ?? (/^\+?\d{7,16}$/.test(stem) ? (stem.startsWith('+') ? stem : `+${stem}`) : undefined),
      sessionString: sess.sessionString,
      format: meta.format ?? sess.format,
    });
  }

  const archiveSummary = classifyArchiveFileEntries(classifiedInput);
  const combinedPayload =
    collectedEntries.length > 0
      ? [
          ...collectedEntries,
          ...parseBatchAccountImportPayload(rawTextLines.join('\n')).entries.map((e) => ({
            phone: e.phone,
            sessionString: e.sessionString,
            format: e.format,
            twoFaPassword: e.twoFaPassword,
            displayName: e.displayName,
            username: e.username,
            bio: e.bio,
          })),
        ]
      : null;

  const finalPayloadText = combinedPayload ? JSON.stringify(combinedPayload) : rawTextLines.join('\n');
  if (!finalPayloadText.trim()) {
    if (archiveSummary.tdataRoots.length > 0) {
      throw new Error(
        `تم رصد ${archiveSummary.tdataRoots.length} مجلد TData (${archiveSummary.tdataRoots.join('، ')}). يرجى إرفاق ملف StringSession أو JSON المرافق لتفعيل الجلسة داخل MTProto.`
      );
    }
    throw new Error('لم يُعثر على ملفات جلسات صالحة (.session / .json / .txt / .csv) داخل الأرشيف أو المجلد.');
  }

  const report = await runBatchAccountImport({
    rawPayload: finalPayloadText,
    apiKeyId: params.apiKeyId,
    fingerprintId: params.fingerprintId,
    proxyId: params.proxyId,
    autoAssignProxies: params.autoAssignProxies,
    residentialProxyMode: params.residentialProxyMode,
    poolId: params.poolId,
    folderId: params.folderId,
    tags: params.tags,
    role: params.role,
    autoWarm: params.autoWarm,
    validateViaTelegram: params.validateViaTelegram,
  });

  return { report, archiveSummary };
}

export function replaceDeadProxyForAccount(accountId: string) {
  const acc = getAccountById(accountId, false);
  if (!acc) throw new Error('الحساب غير موجود.');
  const allProxies = listProxies();
  const counts: Record<string, number> = {};
  for (const a of listAccounts(false)) {
    if (a.proxyId) counts[a.proxyId] = (counts[a.proxyId] ?? 0) + 1;
  }
  const best = pickBestGeoMatchedProxy(acc.phone, allProxies, counts, acc.proxyId, {
    maxAccountsPerProxy: 10,
    allowHttp: false,
  });
  if (!best) {
    throw new Error('لا يوجد بروكسي سليم ومؤهل (SOCKS5 / MTProto غير محجور وغير منتهي) متاح للاستبدال التلقائي.');
  }
  upsertAccount({
    ...acc,
    proxyId: best.id,
    residentialProxyMode: false,
    state: acc.state === 'Proxy Dead' ? 'Active' : acc.state,
    lastCheckedAt: new Date().toISOString(),
  });
  appendLogEntry(
    'System',
    acc.phone,
    `استبدال البروكسي المعطوب تلقائياً إلى ${best.host}:${best.port} (${best.country || 'Auto'})`,
    'success'
  );
  return { account: getAccountById(accountId, false)!, proxy: best };
}

export async function listAccountProfilePhotos(accountId: string): Promise<{
  photos: AccountPhotoEntry[];
  duplicateMatches: Array<{ id: string; phone: string; displayName: string }>;
}> {
  const acc = getAccountById(accountId, false);
  if (!acc) throw new Error('الحساب غير موجود.');
  const duplicateMatches = acc.avatarHash
    ? accountsRepo.findAccountsWithAvatarHash(acc.avatarHash, acc.id)
    : [];

  if (!acc.hasConnectedSession) {
    return { photos: [], duplicateMatches };
  }

  const photos = await withAccountClient(accountId, async (client) => {
    const res = await client.invoke(
      new Api.photos.GetUserPhotos({
        userId: new Api.InputUserSelf(),
        offset: 0,
        limit: 12,
      })
    );
    const items = ('photos' in res ? res.photos : []).filter((p): p is Api.Photo => p instanceof Api.Photo);
    return items.map((p, idx) => ({
      id: p.id.toString(),
      accessHash: p.accessHash.toString(),
      fileReferenceBase64: Buffer.from(p.fileReference).toString('base64'),
      dcId: p.dcId,
      date: p.date,
      isCurrent: idx === 0,
    }));
  });

  return { photos, duplicateMatches };
}

export async function uploadAccountProfilePhotos(accountId: string, imagesBase64: string[]) {
  if (!Array.isArray(imagesBase64) || imagesBase64.length === 0) {
    throw new Error('أرفق صورة واحدة على الأقل.');
  }
  return withAccountClient(accountId, async (client, account) => {
    let newestHash: string | null = account.avatarHash ?? null;
    let uploadedCount = 0;
    for (const img of imagesBase64.slice(0, 5)) {
      const mimeMatch = img.match(/^data:image\/(png|jpeg|jpg|webp);base64,/i);
      const ext = mimeMatch?.[1]?.toLowerCase() === 'png' ? 'png' : mimeMatch?.[1]?.toLowerCase() === 'webp' ? 'webp' : 'jpg';
      const rawB64 = img.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const buf = Buffer.from(rawB64, 'base64');
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) continue;
      const uploaded = await client.uploadFile({
        file: new CustomFile(`avatar_${uploadedCount + 1}.${ext}`, buf.length, '', buf),
        workers: 1,
      });
      await client.invoke(new Api.photos.UploadProfilePhoto({ file: uploaded }));
      newestHash = crypto.createHash('sha256').update(buf).digest('hex');
      uploadedCount += 1;
      await new Promise((r) => setTimeout(r, 400));
    }
    if (uploadedCount === 0) throw new Error('لم تُعثر على صور صالحة أقل من 5 ميجابايت.');

    const duplicateMatches = newestHash ? accountsRepo.findAccountsWithAvatarHash(newestHash, account.id) : [];
    const health = computeAccountHealthAndRisk({ ...account, hasAvatar: true });
    upsertAccount({
      ...account,
      hasAvatar: true,
      avatarHash: newestHash,
      lastProfileEditAt: new Date().toISOString(),
      healthScore: health.healthScore,
      riskScore: health.riskScore,
      trustScore: health.healthScore,
    });
    appendLogEntry('System', account.phone, `رفع ${uploadedCount} صورة شخصية جديدة عبر استوديو الهوية`, 'success');
    return { uploadedCount, avatarHash: newestHash, duplicateMatches };
  });
}

export async function deleteAccountProfilePhoto(accountId: string, photoId: string) {
  return withAccountClient(accountId, async (client, account) => {
    const res = await client.invoke(
      new Api.photos.GetUserPhotos({
        userId: new Api.InputUserSelf(),
        offset: 0,
        limit: 100,
      })
    );
    const items = ('photos' in res ? res.photos : []).filter((p): p is Api.Photo => p instanceof Api.Photo);
    const target = items.find((p) => p.id.toString() === photoId);
    if (!target) {
      throw new Error('الصورة المطلوبة غير موجودة في تيليغرام.');
    }
    await client.invoke(
      new Api.photos.DeletePhotos({
        id: [
          new Api.InputPhoto({
            id: target.id,
            accessHash: target.accessHash,
            fileReference: target.fileReference,
          }),
        ],
      })
    );
    const remaining = items.length - 1;
    upsertAccount({
      ...account,
      hasAvatar: remaining > 0,
      avatarHash: remaining > 0 ? account.avatarHash : null,
    });
    appendLogEntry('System', account.phone, `حذف صورة شخصية (#${photoId}) من الحساب`, 'info');
    return { remainingCount: remaining };
  });
}

export async function rollbackAccountProfile(accountId: string, historyId: string) {
  const entry = accountsRepo.getProfileHistoryEntry(historyId);
  if (!entry || entry.accountId !== accountId) {
    throw new Error('سجل التعديل التاريخي غير موجود.');
  }
  return updateAccountFullProfile({
    accountId,
    firstName: entry.firstName,
    lastName: entry.lastName,
    username: entry.username,
    bio: entry.bio,
    birthdate: entry.birthdate ?? undefined,
    personalChannel: entry.personalChannel ?? undefined,
  });
}

export function manageAccountWarmingLink(params: {
  accountId: string;
  action: 'assign_plan' | 'pause' | 'resume' | 'stop';
  planType?: WarmingPlanType;
}) {
  const acc = getAccountById(params.accountId, false);
  if (!acc) throw new Error('الحساب غير موجود.');
  const existingPlan = getWarmingPlanByAccount(acc.id);

  if (params.action === 'assign_plan') {
    if (acc.role === 'reserve') {
      throw new Error('لا يمكن تفعيل خطة تسخين لحساب احتياطي (Reserve) — غيّر دوره أولاً.');
    }
    if (['Banned', 'Frozen', 'Session Revoked', 'PeerFlood', 'FloodWait', 'Quarantined', 'Proxy Dead'].includes(acc.state)) {
      throw new Error(`لا يمكن تسخين الحساب في حالته الحالية (${acc.state}) — عالج القيد أو البروكسي أولاً.`);
    }
    const pType: WarmingPlanType = params.planType ?? '14d';
    const plan = upsertWarmingPlan(acc.id, pType, { isCompleted: false, isPaused: false });
    upsertAccount({ ...acc, state: 'Warming', currentModule: 'warmer' });
    appendLogEntry('System', acc.phone, `تعيين خطة تسخين مخصصة (${pType}) وتشغيل التسخين`, 'info');
    return { account: getAccountById(acc.id, false)!, plan };
  }
  if (params.action === 'pause') {
    if (existingPlan) {
      upsertWarmingPlan(acc.id, existingPlan.planType, { isPaused: true });
    }
    upsertAccount({ ...acc, currentModule: null });
    appendLogEntry('System', acc.phone, 'إيقاف مؤقت فعلي لخطة التسخين الحالية', 'info');
    return { account: getAccountById(acc.id, false)!, plan: getWarmingPlanByAccount(acc.id) ?? undefined };
  }
  if (params.action === 'resume') {
    if (['Banned', 'Frozen', 'Session Revoked', 'PeerFlood', 'FloodWait', 'Quarantined', 'Proxy Dead'].includes(acc.state)) {
      throw new Error(`تعذر استئناف التسخين لأن الحساب في حالة مقيدة (${acc.state}).`);
    }
    if (existingPlan) {
      upsertWarmingPlan(acc.id, existingPlan.planType, { isPaused: false });
    }
    upsertAccount({ ...acc, state: 'Warming', currentModule: 'warmer' });
    appendLogEntry('System', acc.phone, 'استئناف خطة تسخين الحساب', 'info');
    return { account: getAccountById(acc.id, false)!, plan: getWarmingPlanByAccount(acc.id) ?? undefined };
  }
  // action === 'stop': never blindly convert restricted/dead accounts to Active
  if (['Banned', 'Frozen', 'Session Revoked', 'PeerFlood', 'FloodWait', 'Quarantined', 'Proxy Dead'].includes(acc.state)) {
    if (existingPlan) upsertWarmingPlan(acc.id, existingPlan.planType, { isPaused: true });
    upsertAccount({ ...acc, currentModule: null });
    appendLogEntry('System', acc.phone, `تم إيقاف التسخين مع الإبقاء على حالة الحساب (${acc.state}) لحمايته.`, 'warning');
    return { account: getAccountById(acc.id, false)!, plan: getWarmingPlanByAccount(acc.id) ?? undefined };
  }
  if (existingPlan) {
    upsertWarmingPlan(acc.id, existingPlan.planType, { isPaused: true });
  }
  upsertAccount({ ...acc, state: 'Active', currentModule: null });
  appendLogEntry('System', acc.phone, 'إنهاء مرحلة التسخين وتحويل الحساب إلى نشط', 'success');
  return { account: getAccountById(acc.id, false)!, plan: getWarmingPlanByAccount(acc.id) ?? undefined };
}

export async function exportSessionsZipArchive(
  accountIds?: string[],
  options?: { poolId?: string; password?: string; allowUnencrypted?: boolean }
) {
  const all = listAccounts(true);
  let targets = all.filter((a) => Boolean(a.sessionString));
  if (Array.isArray(accountIds) && accountIds.length > 0) {
    const idSet = new Set(accountIds);
    targets = targets.filter((a) => idSet.has(a.id));
  } else if (options?.poolId) {
    targets = targets.filter((a) => a.poolId === options.poolId);
  }

  if (targets.length === 0) {
    throw new Error('لا توجد جلسات متصلة لتصديرها في حزمة ZIP.');
  }

  const cleanPwd = options?.password?.trim() || '';
  if (!cleanPwd && !options?.allowUnencrypted) {
    throw new Error('لتأمين الجلسات وكلمات 2FA، يرجى تعيين كلمة مرور لا تقل عن 8 أحرف أو تأكيد التصدير غير المشفر صراحةً.');
  }

  const ZIP_CAP = 100;
  const sliced = targets.slice(0, ZIP_CAP);
  const truncatedCount = Math.max(0, targets.length - sliced.length);

  const zip = new JSZip();
  const manifestRows = ['id,phone,username,displayName,format,dcId,has2FA,healthScore'];

  for (const acc of sliced) {
    const safeName = acc.phone.replace(/[^\d+a-zA-Z_-]/g, '') || acc.id;
    const pwd = accountsRepo.getStoredAccount2faPassword(acc.id);
    const meta = {
      id: acc.id,
      phone: acc.phone,
      displayName: acc.displayName,
      username: acc.username,
      format: acc.sessionFormat,
      dcId: acc.dcId ?? null,
      sessionString: acc.sessionString,
      twoFaPassword: pwd || undefined,
      fingerprint: acc.fingerprint,
      role: acc.role || 'worker',
      poolId: acc.poolId || null,
    };
    zip.file(`${safeName}/${safeName}.session`, acc.sessionString || '');
    zip.file(`${safeName}/${safeName}.json`, JSON.stringify(meta, null, 2));
    manifestRows.push(
      [
        acc.id,
        acc.phone,
        acc.username,
        acc.displayName,
        acc.sessionFormat,
        acc.dcId ?? '',
        acc.has2FA ? 'yes' : 'no',
        acc.healthScore ?? acc.trustScore,
      ]
        .map((c) => sanitizeCsvCell(c))
        .join(',')
    );
  }
  zip.file('manifest.csv', manifestRows.join('\n'));

  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (cleanPwd.length > 0) {
    if (cleanPwd.length < 8) {
      throw new Error('كلمة مرور حماية حزمة الجلسات يجب ألا تقل عن 8 أحرف.');
    }
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(cleanPwd, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(zipBuf), cipher.final()]);
    const tag = cipher.getAuthTag();
    const envelope = {
      format: 'ak-encrypted-zip-v1',
      cipher: 'aes-256-gcm',
      kdf: 'scrypt',
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      tagHex: tag.toString('hex'),
      ciphertextBase64: enc.toString('base64'),
      exportedCount: sliced.length,
    };
    appendLogEntry('System', 'SessionsExport', `تصدير حزمة جلسات مشفرة بكلمة مرور لـ ${sliced.length} جلسة`, 'info');
    return {
      filename: `ak-telehup-sessions-${dateStamp}.enczip.json`,
      mime: 'application/json',
      encrypted: true,
      base64Content: Buffer.from(JSON.stringify(envelope, null, 2), 'utf8').toString('base64'),
      exportedCount: sliced.length,
      truncatedCount,
    };
  }

  appendLogEntry('System', 'SessionsExport', `تصدير حزمة ZIP غير مشفرة لـ ${sliced.length} جلسة`, 'warning');
  return {
    filename: `ak-telehup-sessions-${dateStamp}.zip`,
    mime: 'application/zip',
    encrypted: false,
    base64Content: zipBuf.toString('base64'),
    exportedCount: sliced.length,
    truncatedCount,
  };
}

export async function decryptEncryptedSessionsArchive(params: {
  envelope: {
    format?: string;
    saltHex?: string;
    ivHex?: string;
    tagHex?: string;
    ciphertextBase64?: string;
  };
  password: string;
}) {
  const cleanPwd = params.password?.trim() || '';
  if (!cleanPwd) throw new Error('أدخل كلمة المرور لفك تشفير أرشيف الجلسات.');
  const env = params.envelope;
  if (
    env?.format !== 'ak-encrypted-zip-v1' ||
    !env.saltHex ||
    !env.ivHex ||
    !env.tagHex ||
    !env.ciphertextBase64
  ) {
    throw new Error('تنسيق ملف الأرشيف المشفر (.enczip.json) غير صالح.');
  }
  let zipBuf: Buffer;
  try {
    const salt = Buffer.from(env.saltHex, 'hex');
    const iv = Buffer.from(env.ivHex, 'hex');
    const tag = Buffer.from(env.tagHex, 'hex');
    const key = crypto.scryptSync(cleanPwd, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    zipBuf = Buffer.concat([
      decipher.update(Buffer.from(env.ciphertextBase64, 'base64')),
      decipher.final(),
    ]);
  } catch {
    throw new Error('فشل فك التشفير — كلمة المرور غير صحيحة أو الملف تالف.');
  }
  return {
    zipBase64: zipBuf.toString('base64'),
    sizeBytes: zipBuf.length,
  };
}

export function exportStringSessionsText(accountIds?: string[], poolId?: string) {
  const all = listAccounts(true);
  let targets = all.filter((a) => Boolean(a.sessionString));
  if (Array.isArray(accountIds) && accountIds.length > 0) {
    const idSet = new Set(accountIds);
    targets = targets.filter((a) => idSet.has(a.id));
  } else if (poolId) {
    targets = targets.filter((a) => a.poolId === poolId);
  }
  if (targets.length === 0) {
    throw new Error('لا توجد جلسات متصلة لتصدير ملف String Sessions.');
  }
  const content = targets.map((a) => `${a.phone}|${a.sessionString}`).join('\n');
  return {
    filename: `ak-string-sessions-${new Date().toISOString().slice(0, 10)}.txt`,
    mime: 'text/plain;charset=utf-8',
    content,
    exportedCount: targets.length,
  };
}

export function exportEncryptedAccountsBackup(passphrase: string) {
  if (!passphrase || passphrase.trim().length < 8) {
    throw new Error('أدخل عبارة مرور لا تقل عن 8 أحرف لتشفير النسخة الاحتياطية.');
  }
  const accounts = listAccounts(true).map((acc) => ({
    ...acc,
    stored2faPassword: accountsRepo.getStoredAccount2faPassword(acc.id) || undefined,
  }));
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    accounts,
    folders: listAccountFolders(),
    pools: accountsRepo.listPools(),
    profileTemplates: accountsRepo.listProfileTemplates(),
    roleMatrix: accountsRepo.getRoleMatrix(),
    accountsModuleSettings: accountsRepo.getAccountsModuleSettings(),
    warmingPlans: listWarmingPlans(),
    apiKeys: listApiKeys(false),
    proxies: listProxies(),
    fingerprints: listFingerprints(false),
  };

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase.trim(), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  appendLogEntry('System', 'EncryptedBackup', `إنشاء نسخة احتياطية مشفرة AES-256-GCM لـ ${accounts.length} حساب`, 'success');
  return {
    format: 'ak-telehup-accounts-backup-v1',
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    saltHex: salt.toString('hex'),
    ivHex: iv.toString('hex'),
    tagHex: tag.toString('hex'),
    ciphertextBase64: enc.toString('base64'),
    createdAt: payload.exportedAt,
    accountsCount: accounts.length,
  };
}

export function restoreEncryptedAccountsBackup(
  envelope: {
    format?: string;
    saltHex?: string;
    ivHex?: string;
    tagHex?: string;
    ciphertextBase64?: string;
  },
  passphrase: string,
  options?: { dryRun?: boolean; conflictStrategy?: 'overwrite' | 'skip' }
) {
  if (!passphrase || passphrase.trim().length < 8) {
    throw new Error('أدخل عبارة مرور لا تقل عن 8 أحرف لفك تشفير النسخة الاحتياطية.');
  }
  if (
    envelope?.format !== 'ak-telehup-accounts-backup-v1' ||
    !envelope.saltHex ||
    !envelope.ivHex ||
    !envelope.tagHex ||
    !envelope.ciphertextBase64
  ) {
    throw new Error('تنسيق ملف النسخة الاحتياطية المشفرة غير صالح.');
  }

  let decryptedJson = '';
  try {
    const salt = Buffer.from(envelope.saltHex, 'hex');
    const iv = Buffer.from(envelope.ivHex, 'hex');
    const tag = Buffer.from(envelope.tagHex, 'hex');
    const key = crypto.scryptSync(passphrase.trim(), salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertextBase64, 'base64')),
      decipher.final(),
    ]);
    decryptedJson = dec.toString('utf8');
  } catch {
    throw new Error('فشل فك التشفير — عبارة المرور غير صحيحة أو الملف تالف.');
  }

  const parsed = JSON.parse(decryptedJson) as {
    accounts?: Array<StoredAccountRow & { stored2faPassword?: string }>;
    folders?: Array<{ id?: number; name: string; color: string; isSystem?: boolean }>;
    pools?: Array<{ id?: string; name: string; description: string; campaignTag: string; color: string }>;
    profileTemplates?: Array<{
      id?: string;
      name: string;
      kind: 'name_list' | 'bio_template' | 'full_persona';
      firstNames: string[];
      lastNames: string[];
      bioTemplates: string[];
      gender: 'male' | 'female' | 'any';
    }>;
    roleMatrix?: Record<AccountRole, string[]>;
    accountsModuleSettings?: Parameters<typeof accountsRepo.saveAccountsModuleSettings>[0];
    warmingPlans?: Array<{ accountId: string; planType: WarmingPlanType; currentDay: number; isCompleted: boolean }>;
    apiKeys?: Array<{ id: string; apiId: string; apiHash: string; appTitle: string; boundProxyId: string | null; createdAt: string }>;
    proxies?: Array<import('../src/types/omni').ProxyNode>;
    fingerprints?: Array<import('../src/types/omni').DeviceFingerprintRecord>;
  };

  const existingAccounts = new Set(listAccounts(false).map((a) => a.id));
  const conflictStrategy = options?.conflictStrategy ?? 'overwrite';
  const incomingAccounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
  const willCreate = incomingAccounts.filter((a) => !existingAccounts.has(a.id)).length;
  const willOverwrite = incomingAccounts.filter((a) => existingAccounts.has(a.id)).length;

  if (options?.dryRun) {
    return {
      dryRun: true,
      restoredAccounts: 0,
      preview: {
        accountsTotal: incomingAccounts.length,
        willCreate,
        willOverwrite,
        foldersCount: parsed.folders?.length ?? 0,
        poolsCount: parsed.pools?.length ?? 0,
        templatesCount: parsed.profileTemplates?.length ?? 0,
        apiKeysCount: parsed.apiKeys?.length ?? 0,
        proxiesCount: parsed.proxies?.length ?? 0,
        fingerprintsCount: parsed.fingerprints?.length ?? 0,
      },
    };
  }

  // Restore proxies, API keys, and fingerprints first so account FK references remain valid
  if (Array.isArray(parsed.proxies)) {
    const existingProxyIds = new Set(listProxies().map((p) => p.id));
    for (const p of parsed.proxies) {
      if (p?.id && !existingProxyIds.has(p.id)) {
        try {
          upsertProxy(p);
        } catch {
          // skip duplicate
        }
      }
    }
  }
  if (Array.isArray(parsed.apiKeys)) {
    const existingApiIds = new Set(listApiKeys(false).map((k) => k.id));
    for (const k of parsed.apiKeys) {
      if (k?.id && !existingApiIds.has(k.id)) {
        try {
          insertApiKey(k);
        } catch {
          // skip duplicate
        }
      }
    }
  }
  if (Array.isArray(parsed.fingerprints)) {
    const existingFpNames = new Set(listFingerprints(true).map((f) => f.name.toLowerCase()));
    for (const fp of parsed.fingerprints) {
      if (fp?.name && !existingFpNames.has(fp.name.toLowerCase())) {
        try {
          const restoredHash =
            fp.hasApiHash && fp.apiHashMasked && !fp.apiHashMasked.includes('•') && !fp.apiHashMasked.includes('*')
              ? fp.apiHashMasked
              : null;
          insertFingerprint({
            name: fp.name,
            platform: fp.platform,
            apiId: fp.apiId ?? null,
            apiHash: restoredHash,
            deviceModel: fp.deviceModel,
            systemVersion: fp.systemVersion,
            appVersion: fp.appVersion,
            systemLangCode: fp.systemLangCode,
            langPack: fp.langPack,
            langCode: fp.langCode,
            timezone: fp.timezone,
            paramsJson: fp.paramsJson,
          });
        } catch {
          // skip invalid
        }
      }
    }
  }

  // Remap folder IDs so accounts keep their folder links after restore
  const folderIdMap = new Map<number, number>();
  if (Array.isArray(parsed.folders)) {
    const currentFolders = listAccountFolders();
    const byName = new Map(currentFolders.map((f) => [f.name.toLowerCase(), f.id]));
    for (const f of parsed.folders) {
      if (!f.name) continue;
      if (f.isSystem && typeof f.id === 'number') {
        folderIdMap.set(f.id, f.id);
        continue;
      }
      const existingId = byName.get(f.name.toLowerCase());
      if (existingId !== undefined) {
        if (typeof f.id === 'number') folderIdMap.set(f.id, existingId);
      } else {
        try {
          const created = createAccountFolder(f.name, f.color);
          byName.set(f.name.toLowerCase(), created.id);
          if (typeof f.id === 'number') folderIdMap.set(f.id, created.id);
        } catch {
          // ignore duplicate folder
        }
      }
    }
  }

  // Remap pool IDs so accounts keep their pool links after restore
  const poolIdMap = new Map<string, string>();
  if (Array.isArray(parsed.pools)) {
    const currentPools = accountsRepo.listPools();
    const byName = new Map(currentPools.map((p) => [p.name.toLowerCase(), p.id]));
    for (const p of parsed.pools) {
      if (!p.name) continue;
      const existingId = byName.get(p.name.toLowerCase());
      if (existingId) {
        if (p.id) poolIdMap.set(p.id, existingId);
      } else {
        const created = accountsRepo.createPool(p);
        byName.set(p.name.toLowerCase(), created.id);
        if (p.id) poolIdMap.set(p.id, created.id);
      }
    }
  }

  // Restore profile templates
  if (Array.isArray(parsed.profileTemplates)) {
    const existingTplNames = new Set(accountsRepo.listProfileTemplates().map((t) => t.name.toLowerCase()));
    for (const t of parsed.profileTemplates) {
      if (t.name && !existingTplNames.has(t.name.toLowerCase())) {
        accountsRepo.createProfileTemplate({
          name: t.name,
          kind: t.kind || 'full_persona',
          firstNames: Array.isArray(t.firstNames) ? t.firstNames : [],
          lastNames: Array.isArray(t.lastNames) ? t.lastNames : [],
          bioTemplates: Array.isArray(t.bioTemplates) ? t.bioTemplates : [],
          gender: t.gender || 'any',
        });
      }
    }
  }

  if (parsed.roleMatrix) {
    accountsRepo.saveRoleMatrix(parsed.roleMatrix);
  }
  if (parsed.accountsModuleSettings) {
    accountsRepo.saveAccountsModuleSettings(parsed.accountsModuleSettings);
  }

  let restoredAccounts = 0;
  let skippedAccounts = 0;
  for (const item of incomingAccounts) {
    if (conflictStrategy === 'skip' && existingAccounts.has(item.id)) {
      skippedAccounts += 1;
      continue;
    }
    const { stored2faPassword, ...accRow } = item;
    const remappedFolderId =
      accRow.folderId && folderIdMap.has(accRow.folderId) ? folderIdMap.get(accRow.folderId)! : accRow.folderId ?? 1;
    const remappedPoolId =
      accRow.poolId && poolIdMap.has(accRow.poolId) ? poolIdMap.get(accRow.poolId)! : accRow.poolId ?? null;
    upsertAccount({
      ...accRow,
      folderId: remappedFolderId,
      poolId: remappedPoolId,
    });
    if (stored2faPassword) {
      accountsRepo.setStoredAccount2faPassword(accRow.id, stored2faPassword);
    }
    restoredAccounts += 1;
  }

  if (Array.isArray(parsed.warmingPlans)) {
    for (const wp of parsed.warmingPlans) {
      upsertWarmingPlan(wp.accountId, wp.planType, {
        currentDay: wp.currentDay,
        isCompleted: wp.isCompleted,
      });
    }
  }

  appendLogEntry(
    'System',
    'EncryptedBackup',
    `استعادة ${restoredAccounts} حساب (تخطي ${skippedAccounts}) مع إعادة ربط المجلدات والتجمعات`,
    'success'
  );
  return { restoredAccounts, skippedAccounts };
}


