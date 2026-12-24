import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGramJsStringSession,
  calculateTrustScore,
  convertGramJsSessionToFormat,
  convertSessionInputToGramJs,
  filterAudienceLeads,
  handleFloodWaitException,
  handlePeerFloodException,
  handlePrivacyRestrictedException,
  handleProxyDropException,
  isEligibleForProduction,
  isLeadBlacklisted,
  isWithinWorkSchedule,
  normalizeTelegramHandle,
  parseBulkBlacklist,
  parseBulkProxies,
  parseCsvLeads,
  parseSpamBotReply,
  parseTelegramInviteHash,
  resolveSpintax,
  sanitizeCsvCell,
  selectNextWorkerAccount,
  shouldAutoReleaseQuarantine,
  shouldSendFollowUp,
  shouldSendMultiStepFollowUp,
} from './omniLogic';
import {
  applyAutomationDisclosure,
  classifyArchiveFileEntries,
  classifySpamBotRestriction,
  computeAccountsAnalyticsSummary,
  extractPhoneCountryCode,
  filterVaultAccounts,
  generateUniqueUsername,
  parseContactsImportText,
  pickBestGeoMatchedProxy,
  sanitizeFingerprintPayload,
  validateProfileSafety,
} from './accountVaultLogic';
import type { AudienceFilterCriteria, AudienceLead, BlacklistRule, ProxyNode, TelegramAccount } from '../types/omni';

const sampleAccounts: TelegramAccount[] = [
  {
    id: 'acc-1',
    phone: '+966501112233',
    displayName: 'حساب العمليات 1',
    username: '@ops_alpha',
    state: 'Active',
    sessionFormat: 'Telethon',
    proxyId: 'px-1',
    apiKeyId: 'api-1',
    fingerprint: {
      deviceModel: 'Samsung Galaxy S24 Ultra',
      systemVersion: 'Android 14',
      appVersion: '10.14.5',
      langCode: 'ar',
    },
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    sessionAgeDays: 45,
    warmingHours: 14,
    trustScore: 92,
    dailyAddsUsed: 12,
    dailyAddsCap: 35,
    dailyDmsUsed: 4,
    floodWaitSeconds: 0,
    quarantineUntilIso: null,
    spamBotSummary: 'الحساب سليم',
    lastCheckedAt: '2026-12-12T08:00:00Z',
  },
  {
    id: 'acc-2',
    phone: '+966504445566',
    displayName: 'حساب العمليات 2',
    username: '@ops_beta',
    state: 'Active',
    sessionFormat: 'TData',
    proxyId: 'px-2',
    apiKeyId: 'api-1',
    fingerprint: {
      deviceModel: 'iPhone 15 Pro Max',
      systemVersion: 'iOS 17.5',
      appVersion: '10.13.2',
      langCode: 'ar',
    },
    has2FA: false,
    hasAvatar: true,
    hasBio: false,
    sessionAgeDays: 12,
    warmingHours: 3,
    trustScore: 52,
    dailyAddsUsed: 5,
    dailyAddsCap: 35,
    dailyDmsUsed: 1,
    floodWaitSeconds: 0,
    quarantineUntilIso: null,
    spamBotSummary: 'قيد التسخين',
    lastCheckedAt: '2026-12-12T08:00:00Z',
  },
  {
    id: 'acc-3',
    phone: '+971507778899',
    displayName: 'حساب العمليات 3',
    username: '@ops_gamma',
    state: 'Active',
    sessionFormat: 'Pyrogram',
    proxyId: 'px-1',
    apiKeyId: 'api-2',
    fingerprint: {
      deviceModel: 'Google Pixel 8 Pro',
      systemVersion: 'Android 14',
      appVersion: '10.14.1',
      langCode: 'en',
    },
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    sessionAgeDays: 30,
    warmingHours: 10,
    trustScore: 84,
    dailyAddsUsed: 20,
    dailyAddsCap: 35,
    dailyDmsUsed: 8,
    floodWaitSeconds: 0,
    quarantineUntilIso: null,
    spamBotSummary: 'الحساب سليم',
    lastCheckedAt: '2026-12-12T08:00:00Z',
  },
];

test('calculateTrustScore enforces readiness and penalizes restricted states', () => {
  const high = calculateTrustScore({
    sessionAgeDays: 60,
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    warmingHours: 18,
    state: 'Active',
  });
  const low = calculateTrustScore({
    sessionAgeDays: 5,
    has2FA: false,
    hasAvatar: false,
    hasBio: false,
    warmingHours: 1,
    state: 'PeerFlood',
  });
  assert.equal(high, 100);
  assert.equal(low < 65, true);
  assert.equal(isEligibleForProduction(sampleAccounts[0], 65), true);
  assert.equal(isEligibleForProduction(sampleAccounts[1], 65), false);
});

test('filterAudienceLeads applies 12-criteria filtering, AI score/language, and global blacklist', () => {
  const leads: AudienceLead[] = [
    {
      id: 'l-1',
      userId: '1001',
      username: 'khaled_tech',
      displayName: 'خالد المطيري',
      bio: 'مطور برمجيات ومهتم بالتجارة الإلكترونية',
      isBot: false,
      isAdmin: false,
      isDeleted: false,
      hasPhoto: true,
      isPremium: true,
      lastSeen: 'online',
      sourceGroup: '@arab_tech',
      aiScore: 88,
      aiLanguage: 'Arabic',
      inDmFallbackQueue: false,
    },
    {
      id: 'l-2',
      userId: '1002',
      username: 'helper_bot',
      displayName: 'بوت خدمة',
      bio: 'Bot automated',
      isBot: true,
      isAdmin: false,
      isDeleted: false,
      hasPhoto: true,
      isPremium: false,
      lastSeen: 'online',
      sourceGroup: '@arab_tech',
      inDmFallbackQueue: false,
    },
    {
      id: 'l-3',
      userId: '1003',
      username: 'spammer_99',
      displayName: 'عروض فوركس',
      bio: 'توصيات فوركس مضمونة',
      isBot: false,
      isAdmin: false,
      isDeleted: false,
      hasPhoto: true,
      isPremium: true,
      lastSeen: '24h',
      sourceGroup: '@arab_tech',
      inDmFallbackQueue: false,
    },
  ];
  const blacklist: BlacklistRule[] = [
    { id: 'bl-1', type: 'keyword', value: 'فوركس', reason: 'كلمة محظورة' },
  ];
  const criteria: AudienceFilterCriteria = {
    searchQuery: '',
    excludeBots: true,
    excludeAdmins: true,
    excludeDeleted: true,
    requireUsername: true,
    requirePhoto: true,
    premiumOnly: true,
    lastSeenWindow: '24h',
    blockedKeywords: [],
    excludeGlobalBlacklist: true,
    minAiScore: 70,
    aiLanguage: 'Arabic',
  };

  const filtered = filterAudienceLeads(leads, criteria, blacklist);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'l-1');
});

test('rotation algorithms select eligible workers and handle FloodWait/PeerFlood/Privacy/ProxyDrop', () => {
  const rr = selectNextWorkerAccount(sampleAccounts, 'round-robin', 0, 65);
  assert.equal(rr.account?.id, 'acc-1');
  assert.equal(rr.batchSize, 1);

  const weighted = selectNextWorkerAccount(sampleAccounts, 'weighted-health', 0, 65);
  assert.equal(weighted.account?.id, 'acc-1');

  const floodRes = handleFloodWaitException(sampleAccounts, 'acc-1', 120);
  assert.equal(floodRes.updatedAccounts[0].state, 'FloodWait');
  assert.equal(floodRes.updatedAccounts[0].floodWaitSeconds, 120);
  assert.equal(floodRes.handoffAccount?.id, 'acc-3');

  const peerRes = handlePeerFloodException(sampleAccounts, 'acc-1', Date.UTC(2026, 11, 12, 10, 0, 0));
  assert.equal(peerRes[0].state, 'Quarantined');
  assert.ok(peerRes[0].quarantineUntilIso !== null);

  const leadSample: AudienceLead = {
    id: 'l-9',
    userId: '999',
    username: 'sara_m',
    displayName: 'سارة',
    bio: 'تسويق رقمي',
    isBot: false,
    isAdmin: false,
    isDeleted: false,
    hasPhoto: true,
    isPremium: false,
    lastSeen: 'online',
    sourceGroup: '@mkt',
    inDmFallbackQueue: false,
  };
  const privRes = handlePrivacyRestrictedException([leadSample], 'l-9');
  assert.equal(privRes.movedLead?.inDmFallbackQueue, true);

  const proxies: ProxyNode[] = [
    { id: 'px-1', protocol: 'SOCKS5', host: '45.12.88.10', port: 1080, country: 'DE', latencyMs: 38, status: 'online', assignedAccountCount: 2 },
    { id: 'px-3', protocol: 'SOCKS5', host: '185.20.44.9', port: 1080, country: 'NL', latencyMs: 42, status: 'standby', assignedAccountCount: 0 },
  ];
  const proxyRes = handleProxyDropException(sampleAccounts, proxies, 'acc-1');
  assert.equal(proxyRes.failoverProxy?.id, 'px-3');
  assert.equal(proxyRes.updatedAccounts[0].proxyId, 'px-3');
});

test('resolveSpintax expands choices and variables cleanly', () => {
  const msg = resolveSpintax('{مرحباً|أهلاً} {الاسم}، يسعدنا انضمامك', { الاسم: 'أحمد' }, 1);
  assert.equal(msg, 'أهلاً أحمد، يسعدنا انضمامك');
});

test('parseCsvLeads extracts valid AudienceLead records from CSV text', () => {
  const csv = [
    'userId,username,displayName,bio,phone,sourceGroup',
    '900123,@saudi_dev,طارق العتيبي,مطور نظم,+966501234567,@tech_ksa',
    '900124,noura_mkt,نورة القحطاني,"تسويق رقمي, مبيعات",,@mkt_gulf',
  ].join('\n');
  const parsed = parseCsvLeads(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].userId, '900123');
  assert.equal(parsed[0].username, '@saudi_dev');
  assert.equal(parsed[1].username, '@noura_mkt');
  assert.equal(parsed[1].bio, 'تسويق رقمي, مبيعات');
});

test('isWithinWorkSchedule, sanitizeCsvCell, normalizeTelegramHandle, and invite links handle edge cases', () => {
  const satAfternoon = new Date(2026, 11, 12, 14, 30, 0);
  assert.equal(
    isWithinWorkSchedule({ enabled: true, startHour: '09:00', endHour: '18:00', activeDays: ['السبت'] }, satAfternoon),
    true
  );
  assert.equal(
    isWithinWorkSchedule({ enabled: true, startHour: '09:00', endHour: '18:00', activeDays: ['الأحد'] }, satAfternoon),
    false
  );
  assert.equal(
    isWithinWorkSchedule({ enabled: false, startHour: '09:00', endHour: '10:00', activeDays: ['الأحد'] }, satAfternoon),
    true
  );

  assert.equal(sanitizeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(sanitizeCsvCell('@user_name'), `"'@user_name"`);
  assert.equal(sanitizeCsvCell('عادي'), `"عادي"`);

  assert.equal(normalizeTelegramHandle('https://t.me/omni_group'), '@omni_group');
  assert.equal(normalizeTelegramHandle('omni_group'), '@omni_group');
  assert.equal(normalizeTelegramHandle('-100123456789'), '-100123456789');
  assert.equal(normalizeTelegramHandle('https://t.me/+AbCdEfGh123'), 'https://t.me/+AbCdEfGh123');
  assert.equal(parseTelegramInviteHash('https://t.me/+AbCdEfGh123'), 'AbCdEfGh123');
});

test('isLeadBlacklisted, shouldAutoReleaseQuarantine, and multi-step follow-ups work accurately', () => {
  const lead: AudienceLead = {
    id: 'l-bl',
    userId: '777',
    username: '@blocked_user',
    displayName: 'اختبار',
    bio: 'مطور تطبيقات',
    isBot: false,
    isAdmin: false,
    isDeleted: false,
    hasPhoto: true,
    isPremium: false,
    lastSeen: 'online',
    sourceGroup: '@src',
    inDmFallbackQueue: false,
  };
  assert.equal(
    isLeadBlacklisted(lead, [{ id: '1', type: 'username', value: 'blocked_user', reason: 'spam' }]),
    true
  );
  assert.equal(
    isLeadBlacklisted(lead, [{ id: '2', type: 'keyword', value: 'مطور', reason: 'skip' }]),
    true
  );
  assert.equal(
    isLeadBlacklisted(lead, [{ id: '3', type: 'userId', value: '888', reason: 'other' }]),
    false
  );

  const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0);
  assert.equal(
    shouldAutoReleaseQuarantine(
      { state: 'Quarantined', quarantineUntilIso: new Date(nowMs - 1000).toISOString() },
      nowMs
    ),
    true
  );

  assert.equal(
    shouldSendFollowUp(
      {
        status: 'replied',
        accountId: 'acc-1',
        peerId: '777',
        lastOutboundAt: new Date(nowMs - 25 * 3600 * 1000).toISOString(),
        followUpSent: false,
        messages: [{ id: 'm1', sender: 'account', text: 'مرحباً', timestamp: '10:00' }],
      },
      24,
      nowMs
    ),
    true
  );

  const multiRes = shouldSendMultiStepFollowUp(
    {
      status: 'replied',
      accountId: 'acc-1',
      peerId: '777',
      lastOutboundAt: new Date(nowMs - 13 * 3600 * 1000).toISOString(),
      followUpSent: false,
      followUpStep: 1,
      messages: [{ id: 'm1', sender: 'account', text: 'الخطوة الأولى', timestamp: '10:00' }],
    },
    {
      enabled: true,
      delayHours: 6,
      message: 'تذكير أول',
      steps: [
        { delayHours: 6, message: 'تذكير أول' },
        { delayHours: 12, message: 'تذكير ثانٍ' },
      ],
    },
    nowMs
  );
  assert.equal(multiRes.due, true);
  assert.equal(multiRes.nextStepIndex, 2);
  assert.equal(multiRes.isFinalStep, true);
});

test('convertSessionInputToGramJs converts Pyrogram v2, Telethon, and JSON authKey bundles accurately', () => {
  const authKey = new Uint8Array(256).fill(0xab);
  const expectedGramJs = buildGramJsStringSession(2, '149.154.167.51', 443, authKey);

  // Build Pyrogram v2 payload (271 bytes) and base64url encode
  const pyroBytes = new Uint8Array(271);
  pyroBytes[0] = 2; // DC2
  pyroBytes.set(authKey, 6);
  const pyroB64 = Buffer.from(pyroBytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const convertedPyro = convertSessionInputToGramJs(pyroB64, 'Pyrogram');
  assert.equal(convertedPyro.sessionString, expectedGramJs);
  assert.equal(convertedPyro.dcId, 2);

  // Build JSON payload with hex auth_key
  const authHex = Buffer.from(authKey).toString('hex');
  const convertedJson = convertSessionInputToGramJs(JSON.stringify({ dc_id: 2, auth_key: authHex }), 'JSON');
  assert.equal(convertedJson.sessionString, expectedGramJs);

  // Telethon string session normalized directly
  const convertedTele = convertSessionInputToGramJs(expectedGramJs, 'Telethon');
  assert.equal(convertedTele.sessionString, expectedGramJs);
});

test('parseBulkProxies, parseBulkBlacklist, and parseSpamBotReply handle real-world inputs', () => {
  const proxyRaw = [
    '# comment',
    'socks5://user1:pass1@45.12.88.10:1080',
    '185.20.44.9:8080:u2:p2',
    'https://t.me/proxy?server=149.154.175.50&port=443&secret=dd001122',
  ].join('\n');
  const parsedProxies = parseBulkProxies(proxyRaw, 'HTTP');
  assert.equal(parsedProxies.length, 3);
  assert.equal(parsedProxies[0].protocol, 'SOCKS5');
  assert.equal(parsedProxies[0].username, 'user1');
  assert.equal(parsedProxies[1].protocol, 'HTTP');
  assert.equal(parsedProxies[2].protocol, 'MTProto');
  assert.equal(parsedProxies[2].secret, 'dd001122');

  const bl = parseBulkBlacklist('فوركس\n@spam_acc\n123456789\nفوركس');
  assert.equal(bl.length, 3);
  assert.equal(bl[1].type, 'username');
  assert.equal(bl[2].type, 'userId');

  const spamFree = parseSpamBotReply('Good news, no limits are currently applied to your account.');
  assert.equal(spamFree.status, 'free');

  const spamTemp = parseSpamBotReply('Your account is limited until 25 Dec 2026, 14:00 UTC.', Date.UTC(2026, 11, 10));
  assert.equal(spamTemp.status, 'temporary');
  assert.ok(spamTemp.releaseIso?.startsWith('2026-12-25'));
});

import {
  classifyProxyRotation,
  parseProxyPoolEntries,
  sanitizeExtendedSettingsInput,
  sanitizeLogsPath,
  summarizeProxyPool,
} from './proxyPoolLogic';

test('parseProxyPoolEntries parses ip:port:user:pass and detects duplicate inputs', () => {
  const raw = [
    '# header',
    '45.12.88.10:1080:userA:passA',
    'socks5://userA:passA@45.12.88.10:1080',
    '185.20.44.9:8080:userB:passB',
    'bad_line_here',
  ].join('\n');

  const parsed = parseProxyPoolEntries(raw, 'SOCKS5');
  assert.equal(parsed.uniqueInputs.length, 2);
  assert.equal(parsed.duplicateInputs.length, 1);
  assert.equal(parsed.invalidLinesCount, 1);
  assert.equal(parsed.uniqueInputs[0].username, 'userA');
  assert.equal(parsed.uniqueInputs[0].password, 'passA');
});

test('classifyProxyRotation distinguishes rotational vs sticky vs error proxies', () => {
  const rotational = classifyProxyRotation([
    { ok: true, exitIp: '1.1.1.1', latencyMs: 120 },
    { ok: true, exitIp: '2.2.2.2', latencyMs: 140 },
    { ok: true, exitIp: '3.3.3.3', latencyMs: 130 },
  ]);
  assert.equal(rotational.proxyType, 'rotational');
  assert.equal(rotational.rotationRatePct, 100);
  assert.equal(rotational.exitIps.length, 3);

  const sticky = classifyProxyRotation([
    { ok: true, exitIp: '9.9.9.9', latencyMs: 80 },
    { ok: true, exitIp: '9.9.9.9', latencyMs: 90 },
  ]);
  assert.equal(sticky.proxyType, 'sticky');
  assert.equal(sticky.rotationRatePct, 0);

  const failed = classifyProxyRotation([{ ok: false, latencyMs: 0, error: 'timeout' }]);
  assert.equal(failed.ok, false);
  assert.equal(failed.probeMode, 'error');
});

test('summarizeProxyPool counts unique, shared-exit-IP duplicates, and errors accurately', () => {
  const parsed = parseProxyPoolEntries(
    '10.0.0.1:1080:u1:p1\n10.0.0.2:1080:u2:p2\n10.0.0.3:1080:u3:p3\n10.0.0.1:1080:u1:p1',
    'SOCKS5'
  );
  const summary = summarizeProxyPool(
    [
      {
        ...parsed.uniqueInputs[0],
        status: 'unique',
        proxyType: 'sticky',
        exitIps: ['198.51.100.10'],
        probesSent: 3,
        probesSucceeded: 3,
        rotationRatePct: 0,
        avgLatencyMs: 55,
        probeMode: 'exit_ip_verified',
      },
      {
        ...parsed.uniqueInputs[1],
        status: 'unique',
        proxyType: 'sticky',
        exitIps: ['198.51.100.10'], // Same exit IP as first proxy!
        probesSent: 3,
        probesSucceeded: 3,
        rotationRatePct: 0,
        avgLatencyMs: 60,
        probeMode: 'exit_ip_verified',
      },
      {
        ...parsed.uniqueInputs[2],
        status: 'error',
        proxyType: 'unknown',
        exitIps: [],
        probesSent: 1,
        probesSucceeded: 0,
        rotationRatePct: 0,
        avgLatencyMs: 0,
        probeMode: 'error',
        error: 'unreachable',
      },
    ],
    parsed.duplicateInputs
  );

  assert.equal(summary.totalInputCount, 4);
  assert.equal(summary.uniqueCount, 1);
  assert.equal(summary.duplicateCount, 2);
  assert.equal(summary.errorCount, 1);
  assert.equal(summary.uniquenessRatio, 25);
  assert.deepEqual(summary.uniqueExportLines, ['10.0.0.1:1080:u1:p1']);
});

test('sanitizeExtendedSettingsInput clamps numbers, fixes delay order, and prevents path traversal', () => {
  assert.equal(sanitizeLogsPath('../../etc/passwd'), 'etc/passwd');
  assert.equal(sanitizeLogsPath('data/logs/custom'), 'data/logs/custom');

  const current = {
    connectionTimeoutMs: 5000,
    proxyRetryCount: 2,
    maxParallelWorkers: 8,
    globalDelayMinMs: 1200,
    globalDelayMaxMs: 3500,
    clientVersion: '10.14.5',
    autoUpdateCheck: true,
    autoProxyRotation: true,
    floodWaitErrorCap: 5,
    logsSavePath: 'data/logs',
    captchaProvider: '2captcha' as const,
    hasCaptchaApiKey: false,
    captchaApiKeyMasked: '',
    aiProvider: 'gemini' as const,
    aiModel: 'gemini-4-hydrogen',
    hasAiApiKey: false,
    aiApiKeyMasked: '',
  };

  const cleaned = sanitizeExtendedSettingsInput(
    {
      connectionTimeoutMs: 999999,
      globalDelayMinMs: 5000,
      globalDelayMaxMs: 2000,
      floodWaitErrorCap: 0,
      logsSavePath: '../../../bad',
      captchaProvider: 'capmonster',
      aiProvider: 'gemini',
    },
    current
  );

  assert.equal(cleaned.connectionTimeoutMs, 60000);
  assert.equal(cleaned.globalDelayMinMs, 2000);
  assert.equal(cleaned.globalDelayMaxMs, 5000);
  assert.equal(cleaned.floodWaitErrorCap, 1);
  assert.equal(cleaned.logsSavePath, 'bad');
  assert.equal(cleaned.captchaProvider, 'capmonster');
});

test('extractPhoneCountryCode and filterVaultAccounts match folders and countries accurately', () => {
  assert.equal(extractPhoneCountryCode('+966501234567'), '+966');
  assert.equal(extractPhoneCountryCode('201012345678'), '+20');
  assert.equal(extractPhoneCountryCode('+14155550101'), '+1');

  const seeded: TelegramAccount[] = [
    { ...sampleAccounts[0], phone: '+966501112233', folderId: 1, phoneCountryCode: '+966' },
    { ...sampleAccounts[1], phone: '+201001112233', folderId: 2, phoneCountryCode: '+20' },
    { ...sampleAccounts[2], phone: '+971501112233', folderId: 1, phoneCountryCode: '+971' },
  ];

  const byFolder = filterVaultAccounts(seeded, { folderId: 1, countryCode: 'all', query: '' });
  assert.equal(byFolder.length, 2);

  const byCountry = filterVaultAccounts(seeded, { folderId: 'all', countryCode: '+20', query: '' });
  assert.equal(byCountry.length, 1);
  assert.equal(byCountry[0].id, 'acc-2');

  const bySearch = filterVaultAccounts(seeded, { folderId: 1, countryCode: '+966', query: '966501' });
  assert.equal(bySearch.length, 1);
});

test('sanitizeFingerprintPayload validates JSON params and applies platform defaults', () => {
  const fp = sanitizeFingerprintPayload({
    name: 'Galaxy Main',
    platform: 'Android',
    apiId: '24891032',
    apiHash: 'abc123def456',
    paramsJson: '{"tz_offset":10800}',
  });
  assert.equal(fp.platform, 'Android');
  assert.equal(fp.apiId, 24891032);
  assert.equal(fp.deviceModel, 'Samsung Galaxy S24 Ultra');
  assert.equal(fp.paramsJson, '{"tz_offset":10800}');

  assert.throws(
    () => sanitizeFingerprintPayload({ name: 'Bad', platform: 'iOS', paramsJson: '{bad json' }),
    /JSON/
  );
});

test('parseContactsImportText deduplicates and formats phone numbers cleanly', () => {
  const parsed = parseContactsImportText(
    '+966 50 111 2222, Ahmed, Ali\n966501112222, Duplicate, User\n201001234567\tSara\tHassan\ninvalid'
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].phone, '+966501112222');
  assert.equal(parsed[0].firstName, 'Ahmed');
  assert.equal(parsed[0].lastName, 'Ali');
  assert.equal(parsed[1].phone, '+201001234567');
  assert.equal(parsed[1].firstName, 'Sara');
});

import {
  buildGradualWarmingMatrix,
  calculateWarmingCompletionPct,
  computeTrustBreakdown,
  filterScrapedLeads,
  getWarmingDaySpec,
  isWarmingPlanDueForDay,
  parseBatchChatTargets,
} from './warmingAndScraperLogic';

test('buildGradualWarmingMatrix builds progressive 14d/21d/30d schedules', () => {
  const m14 = buildGradualWarmingMatrix('14d');
  const m21 = buildGradualWarmingMatrix('21d');
  const m30 = buildGradualWarmingMatrix('30d');

  assert.equal(m14.length, 14);
  assert.equal(m21.length, 21);
  assert.equal(m30.length, 30);

  assert.equal(m14[0].phase, 'passive_read');
  assert.equal(m14[0].meshChats, 0);
  assert.equal(m14[13].phase, 'production_ready');
  assert.ok(m14[13].maxActions > m14[0].maxActions);

  const specDay5 = getWarmingDaySpec({
    planType: '14d',
    currentDay: 5,
    totalDays: 14,
    dailyMatrix: m14,
  });
  assert.equal(specDay5.day, 5);
  assert.equal(specDay5.phase, 'light_social');
});

test('isWarmingPlanDueForDay & calculateWarmingCompletionPct compute progress and cooldowns', () => {
  const now = Date.UTC(2026, 11, 17, 12, 0, 0);
  assert.equal(isWarmingPlanDueForDay(null, now), true);
  assert.equal(isWarmingPlanDueForDay(new Date(now - 5 * 3600 * 1000).toISOString(), now), false);
  assert.equal(isWarmingPlanDueForDay(new Date(now - 24 * 3600 * 1000).toISOString(), now), true);

  assert.equal(calculateWarmingCompletionPct({ currentDay: 1, totalDays: 14, isCompleted: false }), 0);
  assert.equal(calculateWarmingCompletionPct({ currentDay: 8, totalDays: 14, isCompleted: false }), 50);
  assert.equal(calculateWarmingCompletionPct({ currentDay: 14, totalDays: 14, isCompleted: true }), 100);
});

test('parseBatchChatTargets & filterScrapedLeads & computeTrustBreakdown normalize and filter accurately', () => {
  const targets = parseBatchChatTargets(
    '@channel_one\nhttps://t.me/channel_two, channel_one\nhttps://t.me/+AbC123xyz\n# ignore comment'
  );
  assert.deepEqual(targets, ['@channel_one', '@channel_two', 'https://t.me/+AbC123xyz']);

  const filtered = filterScrapedLeads(
    [
      {
        id: '1',
        userId: '1',
        username: '@active_user',
        displayName: 'Active',
        bio: '',
        isBot: false,
        isAdmin: false,
        isDeleted: false,
        hasPhoto: true,
        isPremium: false,
        lastSeen: 'online',
        sourceGroup: '@src',
        recentMessage: 'مهتم جداً بالتفاصيل',
        inDmFallbackQueue: false,
      },
      {
        id: '2',
        userId: '2',
        username: '@helper_bot',
        displayName: 'Bot',
        bio: '',
        isBot: true,
        isAdmin: false,
        isDeleted: false,
        hasPhoto: false,
        isPremium: false,
        lastSeen: 'recently',
        sourceGroup: '@src',
        recentMessage: 'hi',
        inDmFallbackQueue: false,
      },
      {
        id: '3',
        userId: '3',
        username: '',
        displayName: 'No Username',
        bio: '',
        isBot: false,
        isAdmin: false,
        isDeleted: false,
        hasPhoto: false,
        isPremium: false,
        lastSeen: 'recently',
        sourceGroup: '@src',
        inDmFallbackQueue: false,
      },
    ],
    { excludeBots: true, onlyWithUsername: true, minMessageLength: 5 }
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, '1');

  const tb = computeTrustBreakdown({
    sessionAgeDays: 50,
    has2FA: true,
    hasAvatar: true,
    hasBio: false,
    warmingHours: 8,
  });
  assert.equal(tb.basePts, 15);
  assert.equal(tb.agePts, 25);
  assert.equal(tb.twoFaPts, 20);
  assert.equal(tb.avatarPts, 10);
  assert.equal(tb.bioPts, 0);
  assert.equal(tb.warmPts, 10);
});

import {
  canAccessAccountScope,
  canApproveRequest,
  computeEffectivePermissions,
  hasModuleAccess,
  hasSensitivePermission,
  isMembershipActive,
  maskSensitivePhone,
  normalizeWorkspaceSlug,
  SYSTEM_ROLE_DEFINITIONS,
  validatePasswordStrength,
} from './platformRbacLogic';
import {
  computeAuditChainHash,
  generateTotpCode,
  generateTotpSecret,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  verifyTotpCode,
} from '../../server/security/platformAuth';

test('RBAC role permissions, temporary expiration, and account/folder scopes enforce strict access control', () => {
  const operatorDef = SYSTEM_ROLE_DEFINITIONS.find((r) => r.slug === 'operator')!;
  const futureIso = new Date(Date.now() + 3600_000).toISOString();
  const pastIso = new Date(Date.now() - 3600_000).toISOString();

  const activeEff = computeEffectivePermissions(operatorDef, futureIso);
  assert.equal(activeEff.active, true);
  assert.equal(activeEff.sensitivePermissions.length, 0);

  const expiredEff = computeEffectivePermissions(operatorDef, pastIso);
  assert.equal(expiredEff.active, false);
  assert.equal(Object.keys(expiredEff.modulePermissions).length, 0);

  const opCtx = {
    user: {
      id: 'usr-op',
      email: 'op@ak-telehup.local',
      displayName: 'مشغل',
      isPlatformOwner: false,
      isActive: true,
      totpEnabled: false,
      failedLoginAttempts: 0,
      createdAt: '2026-12-18T00:00:00Z',
    },
    activeRoleSlug: 'operator',
    effectiveModulePermissions: activeEff.modulePermissions,
    effectiveSensitivePermissions: activeEff.sensitivePermissions,
    scopedAccountIds: ['acc-1'],
    scopedFolderIds: [2],
    membershipExpiresAt: futureIso,
  };

  assert.equal(hasModuleAccess(opCtx, 'warmer', 'write'), true);
  assert.equal(hasModuleAccess(opCtx, 'accounts_hub', 'write'), false);
  assert.equal(hasSensitivePermission(opCtx, 'view_phones'), false);
  assert.equal(hasSensitivePermission(opCtx, 'export_sessions'), false);

  // Scoped account & folder checks
  assert.equal(canAccessAccountScope(opCtx, 'acc-1', 1), true);
  assert.equal(canAccessAccountScope(opCtx, 'acc-9', 2), true);
  assert.equal(canAccessAccountScope(opCtx, 'acc-9', 1), false);

  // Expired membership denies all access
  const expiredCtx = { ...opCtx, membershipExpiresAt: pastIso };
  assert.equal(isMembershipActive(pastIso), false);
  assert.equal(hasModuleAccess(expiredCtx, 'warmer', 'read'), false);
  assert.equal(canAccessAccountScope(expiredCtx, 'acc-1', 1), false);

  // Phone masking when view_phones is denied vs allowed
  assert.equal(maskSensitivePhone('+966501112233', false), '+966••••2233');
  assert.equal(maskSensitivePhone('+966501112233', true), '+966501112233');

  // Dual approval check prevents non-owner self-approval
  assert.equal(canApproveRequest(opCtx, { requestedByUserId: 'usr-other', status: 'pending' }).allowed, false);
  assert.equal(
    canApproveRequest(
      { ...opCtx, activeRoleSlug: 'admin' },
      { requestedByUserId: 'usr-op', status: 'pending' }
    ).allowed,
    false
  );
  assert.equal(
    canApproveRequest(
      { ...opCtx, activeRoleSlug: 'admin' },
      { requestedByUserId: 'usr-other', status: 'pending' }
    ).allowed,
    true
  );
});

test('scrypt password hashing, password strength, TOTP RFC 6238, and audit hash chain work deterministically', () => {
  assert.equal(validatePasswordStrength('weak').valid, false);
  assert.equal(validatePasswordStrength('onlyletters').valid, false);
  assert.equal(validatePasswordStrength('StrongPass123').valid, true);
  assert.equal(normalizeWorkspaceSlug('Workspace Alpha 01!'), 'workspace-alpha-01');

  const hashed = hashPasswordScrypt('AkTeleHup99!');
  assert.ok(hashed.startsWith('scrypt:v1:'));
  assert.equal(verifyPasswordScrypt('AkTeleHup99!', hashed), true);
  assert.equal(verifyPasswordScrypt('WrongPass99!', hashed), false);

  const secret = generateTotpSecret();
  const ts = Date.UTC(2026, 11, 18, 12, 0, 0);
  const code = generateTotpCode(secret, ts);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, ts), true);
  assert.equal(verifyTotpCode(secret, '000000', ts, 0), code === '000000');

  const payload = {
    id: 'aud-1',
    workspaceId: 'ws-default',
    actorUserId: 'usr-owner',
    action: 'role.update',
    targetType: 'role',
    targetId: 'role-op',
    decision: 'allow',
    detailsJson: '{"ok":true}',
    createdAt: '2026-12-18T12:00:00Z',
  };
  const h1 = computeAuditChainHash('GENESIS', payload);
  const h2 = computeAuditChainHash('GENESIS', payload);
  const hTampered = computeAuditChainHash('GENESIS', { ...payload, decision: 'deny' });
  assert.equal(h1, h2);
  assert.notEqual(h1, hTampered);
  assert.equal(h1.length, 64);
});

import {
  computeAccountHealthAndRisk,
  computeOverviewCounters,
  DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  evaluateFloodWaitOutcome,
  filterAndSortAccounts,
  isRoleEligibleForModule,
  parseBatchAccountImportPayload,
  validateTelegramBio,
  validateTelegramUsername,
} from './accountVaultLogic';

test('computeAccountHealthAndRisk computes bounded healthScore, inverse riskScore, and 4 hourly stages', () => {
  const healthy = computeAccountHealthAndRisk({
    sessionAgeDays: 60,
    has2FA: true,
    hasAvatar: true,
    hasBio: true,
    warmingHours: 16,
    state: 'Active',
    proxyId: 'px-1',
    unknownSessionsCount: 0,
    floodWaitEvents24h: 0,
  });
  assert.equal(healthy.healthScore, 100);
  assert.equal(healthy.riskScore, 0);
  assert.equal(healthy.hourlyBudgetStage, 4);

  const risky = computeAccountHealthAndRisk({
    sessionAgeDays: 2,
    has2FA: false,
    hasAvatar: false,
    hasBio: false,
    warmingHours: 0,
    state: 'PeerFlood',
    proxyId: null,
    unknownSessionsCount: 2,
    floodWaitEvents24h: 2,
  });
  assert.equal(risky.healthScore >= 0 && risky.healthScore <= 100, true);
  assert.equal(risky.healthScore + risky.riskScore, 100);
  assert.equal(risky.hourlyBudgetStage, 1);
});

test('evaluateFloodWaitOutcome exits operation >6h, pauses on 3rd 24h event, and NEVER quarantines', () => {
  const nowMs = Date.UTC(2026, 11, 18, 12, 0, 0);

  const mild = evaluateFloodWaitOutcome({
    waitSeconds: 300,
    previousEvents24h: 0,
    lastFloodAtIso: null,
    nowMs,
  });
  assert.equal(mild.nextState, 'FloodWait');
  assert.equal(mild.shouldExitOperation, false);
  assert.equal(mild.quarantineAllowed, false);

  const longWait = evaluateFloodWaitOutcome({
    waitSeconds: 7 * 3600,
    previousEvents24h: 0,
    lastFloodAtIso: null,
    nowMs,
  });
  assert.equal(longWait.nextState, 'FloodWait');
  assert.equal(longWait.shouldExitOperation, true);
  assert.equal(longWait.shouldPauseAccount, false);
  assert.equal(longWait.quarantineAllowed, false);

  const thirdIn24h = evaluateFloodWaitOutcome({
    waitSeconds: 120,
    previousEvents24h: 2,
    lastFloodAtIso: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
    nowMs,
  });
  assert.equal(thirdIn24h.nextState, 'Frozen');
  assert.equal(thirdIn24h.shouldPauseAccount, true);
  assert.equal(thirdIn24h.quarantineAllowed, false);
});

test('isRoleEligibleForModule enforces reserve isolation and matrix rules', () => {
  assert.equal(isRoleEligibleForModule('reserve', 'warmer', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('reserve', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('worker', 'adder', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('commenter', 'engagement', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('commenter', 'messaging', DEFAULT_ROLE_ELIGIBILITY_MATRIX), false);
  assert.equal(isRoleEligibleForModule('sender', 'messaging', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
  assert.equal(isRoleEligibleForModule('host', 'creation_tools', DEFAULT_ROLE_ELIGIBILITY_MATRIX), true);
});

test('computeOverviewCounters & filterAndSortAccounts filter by counter tiles, pool, tag, role, premium, and age', () => {
  const enriched: TelegramAccount[] = [
    {
      ...sampleAccounts[0],
      poolId: 'pool-gulf',
      tags: ['خليجي', 'vip'],
      role: 'sender',
      isPremium: true,
      healthScore: 92,
      riskScore: 8,
    },
    {
      ...sampleAccounts[1],
      state: 'Warming',
      poolId: 'pool-warm',
      tags: ['اختبار'],
      role: 'reserve',
      isPremium: false,
      healthScore: 52,
      riskScore: 48,
    },
    {
      ...sampleAccounts[2],
      state: 'Quarantined',
      quarantineUntilIso: new Date(Date.now() + 3600_000).toISOString(),
      poolId: 'pool-gulf',
      tags: ['خليجي'],
      role: 'worker',
      isPremium: false,
      unknownSessionsCount: 1,
      healthScore: 40,
      riskScore: 60,
    },
  ];

  const counters = computeOverviewCounters(enriched);
  assert.equal(counters.total, 3);
  assert.equal(counters.active, 1);
  assert.equal(counters.warming, 1);
  assert.equal(counters.quarantined, 1);
  assert.equal(counters.needs_reauth, 1);
  assert.equal(counters.premiumCount, 1);

  const byPoolAndPremium = filterAndSortAccounts(enriched, {
    poolId: 'pool-gulf',
    premiumOnly: true,
    tag: 'vip',
    role: 'sender',
  });
  assert.equal(byPoolAndPremium.length, 1);
  assert.equal(byPoolAndPremium[0].id, 'acc-1');
});

test('validateTelegramBio, validateTelegramUsername, and parseBatchAccountImportPayload handle CSV and JSON', () => {
  assert.equal(validateTelegramBio('نبذة قصيرة احترافية').valid, true);
  assert.equal(validateTelegramBio('x'.repeat(71)).valid, false);

  assert.equal(validateTelegramUsername('@valid_name_99').valid, true);
  assert.equal(validateTelegramUsername('12bad').valid, false);

  const csvPayload = [
    'phone,session,2fa,name',
    '+966501112233,1BVtsOHoBu1234567890abcdefg,Secret2FA,Saad',
    '+971509998877,short_bad',
  ].join('\n');
  const parsedCsv = parseBatchAccountImportPayload(csvPayload);
  assert.equal(parsedCsv.entries.length, 1);
  assert.equal(parsedCsv.errors.length, 1);
  assert.equal(parsedCsv.entries[0].phone, '+966501112233');
  assert.equal(parsedCsv.entries[0].twoFaPassword, 'Secret2FA');

  const jsonPayload = JSON.stringify([
    { phone: '+201001112233', session: '1BVtsOHoBu_json_valid_session_payload', format: 'Telethon', twoFaPassword: 'p1' },
  ]);
  const parsedJson = parseBatchAccountImportPayload(jsonPayload);
  assert.equal(parsedJson.entries.length, 1);
  assert.equal(parsedJson.entries[0].format, 'Telethon');
  assert.equal(parsedJson.entries[0].twoFaPassword, 'p1');
});

test('validateProfileSafety, applyAutomationDisclosure, and generateUniqueUsername enforce identity rules', () => {
  const bad = validateProfileSafety({ firstName: 'Telegram Official Support', username: 'tg_support_bot' });
  assert.equal(bad.valid, false);
  assert.equal(bad.errors.length > 0, true);

  const ok = validateProfileSafety({ firstName: 'فهد', lastName: 'العنزي', username: 'fahad_alanazi_22', bio: 'مهتم بالتقنية' });
  assert.equal(ok.valid, true);

  const disclosed = applyAutomationDisclosure('حساب تواصل رسمي للفريق', true);
  assert.equal(disclosed.includes('[حساب آلي]'), true);
  assert.equal([...disclosed].length <= 70, true);

  const uname = generateUniqueUsername('خالد', 'الدوسري', ['khalid_al_dawsari_101'], 101);
  assert.equal(/^[a-z][a-z0-9_]{4,31}$/.test(uname), true);
  assert.notEqual(uname, 'khalid_al_dawsari_101');
});

test('classifySpamBotRestriction, pickBestGeoMatchedProxy, classifyArchiveFileEntries, and computeAccountsAnalyticsSummary', () => {
  assert.equal(classifySpamBotRestriction('Good news, no limits!', 'Active').category, 'free');
  assert.equal(classifySpamBotRestriction('Account limited in some countries', 'Active').category, 'geo');
  assert.equal(classifySpamBotRestriction('Limited until 2026-12-20 UTC', 'FloodWait', '2026-12-20T00:00:00Z').category, 'temporary');
  assert.equal(classifySpamBotRestriction('Banned permanently', 'Banned').category, 'permanent');

  const testProxies: ProxyNode[] = [
    { id: 'px-us', protocol: 'SOCKS5', host: '1.1.1.1', port: 1080, country: 'US', status: 'online', latencyMs: 80, assignedAccountCount: 0 },
    { id: 'px-sa', protocol: 'SOCKS5', host: '2.2.2.2', port: 1080, country: 'SA', status: 'online', latencyMs: 120, assignedAccountCount: 1 },
    { id: 'px-dead', protocol: 'SOCKS5', host: '3.3.3.3', port: 1080, country: 'SA', status: 'dead', latencyMs: 999, assignedAccountCount: 0 },
  ];
  const matched = pickBestGeoMatchedProxy('+966501112233', testProxies, { 'px-us': 0, 'px-sa': 1 });
  assert.equal(matched?.id, 'px-sa');

  const archiveSummary = classifyArchiveFileEntries([
    { path: 'acc1/session1.session', sizeBytes: 120 },
    { path: 'acc1/meta.json', sizeBytes: 200 },
    { path: 'folderA/tdata/key_datas', sizeBytes: 50 },
    { path: 'folderA/tdata/D877F783D5D3EF8C/map0', sizeBytes: 80 },
  ]);
  assert.equal(archiveSummary.sessionFiles.length, 1);
  assert.equal(archiveSummary.jsonFiles.length, 1);
  assert.equal(archiveSummary.tdataRoots.length, 1);

  const summary = computeAccountsAnalyticsSummary(sampleAccounts, testProxies);
  assert.equal(summary.total, sampleAccounts.length);
  assert.equal(summary.weeklyRetentionPct >= 0 && summary.weeklyRetentionPct <= 100, true);
});

test('convertGramJsSessionToFormat converts accurately to Telethon and Pyrogram v2 with full round-trip fidelity', () => {
  const authKey = new Uint8Array(256);
  for (let i = 0; i < 256; i++) authKey[i] = (i * 37 + 13) & 0xff;
  const gramSession = buildGramJsStringSession(2, '149.154.167.51', 443, authKey);

  // Round-trip: GramJS -> Telethon -> GramJS
  const telethon = convertGramJsSessionToFormat(gramSession, 'Telethon');
  assert.equal(telethon.dcId, 2);
  assert.equal(telethon.byteLength, 263);
  assert.equal(telethon.payload.startsWith('1'), true);
  assert.equal(telethon.payload.length, 353);
  const backFromTelethon = convertSessionInputToGramJs(telethon.payload, 'Telethon');
  assert.equal(backFromTelethon.dcId, 2);
  assert.equal(backFromTelethon.sessionString, gramSession);

  // Round-trip: GramJS -> Pyrogram v2 -> GramJS
  const pyro = convertGramJsSessionToFormat(gramSession, 'Pyrogram', { apiId: 123456, userId: 9876543210n });
  assert.equal(pyro.dcId, 2);
  assert.equal(pyro.byteLength, 271);
  assert.equal(pyro.payload.includes('='), false);
  const backFromPyro = convertSessionInputToGramJs(pyro.payload, 'Pyrogram');
  assert.equal(backFromPyro.dcId, 2);
  assert.equal(backFromPyro.detectedFormat, 'Pyrogram');
  assert.equal(backFromPyro.sessionString, gramSession);

  // Invalid session must throw
  assert.throws(() => convertGramJsSessionToFormat('not-a-valid-session', 'Pyrogram'));
});
