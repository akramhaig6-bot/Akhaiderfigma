import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProxyCanonicalKey,
  classifyProxyRotation,
  evaluateProviderHealth,
  formatProxyExportLine,
  isProxyEligibleForTelegram,
  isProxyExpired,
  maskUsername,
  parseProxyPoolEntries,
  summarizeProxyPool,
  validateMtProtoSecret,
} from './proxyPoolLogic.ts';
import { doesProxyMatchAccountCountry, pickBestGeoMatchedProxy } from './accountVaultLogic.ts';
import { handleProxyDropException, parseBulkProxies } from './omniLogic.ts';
import type { ProxyNode, TelegramAccount } from '../types/omni.ts';

test('validateMtProtoSecret accepts valid standard, dd, ee, and rejects short/invalid secrets', () => {
  assert.equal(validateMtProtoSecret('0123456789abcdef0123456789abcdef').valid, true);
  assert.equal(validateMtProtoSecret('0123456789abcdef0123456789abcdef').kind, 'standard');

  assert.equal(validateMtProtoSecret('dd0123456789abcdef0123456789abcdef').valid, true);
  assert.equal(validateMtProtoSecret('dd0123456789abcdef0123456789abcdef').kind, 'dd');

  assert.equal(validateMtProtoSecret('ee0123456789abcdef0123456789abcdef676f6f676c652e636f6d').valid, true);
  assert.equal(validateMtProtoSecret('ee0123456789abcdef0123456789abcdef676f6f676c652e636f6d').kind, 'ee_faketls');

  assert.equal(validateMtProtoSecret('').valid, false);
  assert.equal(validateMtProtoSecret('short123').valid, false);
  assert.equal(validateMtProtoSecret('not-valid-secret!@#$%').valid, false);
});

test('parseProxyPoolEntries preserves colons in passwords, supports MTProto URLs, deduplicates by password, and counts invalid/truncated lines', () => {
  const raw = [
    '198.51.100.10:1080:alice:pa:ss:123',
    '198.51.100.10:1080:alice:pa:ss:123', // exact duplicate
    '198.51.100.10:1080:alice:differentPass', // different password => NOT duplicate
    'socks5://bob:sec:ret@203.0.113.5:1080',
    'https://t.me/proxy?server=192.0.2.9&port=443&secret=dd0123456789abcdef0123456789abcdef',
    'tg://proxy?server=192.0.2.10&port=443&secret=0123456789abcdef0123456789abcdef',
    'this-is-invalid',
    '999.999.999.999:99999',
  ].join('\n');

  const parsed = parseProxyPoolEntries(raw, 'SOCKS5', 200);
  assert.equal(parsed.uniqueInputs.length, 5);
  assert.equal(parsed.duplicateInputs.length, 1);
  assert.equal(parsed.invalidLinesCount, 2);
  assert.equal(parsed.truncatedCount, 0);

  const first = parsed.uniqueInputs[0];
  assert.equal(first.password, 'pa:ss:123');
  assert.equal(parsed.uniqueInputs[2].password, 'sec:ret');
  assert.equal(parsed.uniqueInputs[3].protocol, 'MTProto');
  assert.equal(parsed.uniqueInputs[4].protocol, 'MTProto');

  const exportMtproto = formatProxyExportLine(parsed.uniqueInputs[3]);
  assert.match(exportMtproto, /^https:\/\/t\.me\/proxy\?server=192\.0\.2\.9&port=443&secret=/);
});

test('parseProxyPoolEntries reports truncatedCount when exceeding maxItems', () => {
  const lines = Array.from({ length: 12 }, (_, i) => `198.51.100.${i + 1}:1080`).join('\n');
  const parsed = parseProxyPoolEntries(lines, 'SOCKS5', 5);
  assert.equal(parsed.uniqueInputs.length, 5);
  assert.equal(parsed.truncatedCount, 7);
});

test('parseBulkProxies preserves colons in passwords and builds canonical keys', () => {
  const list = parseBulkProxies('198.51.100.1:1080:user:my:colon:pass', 'SOCKS5');
  assert.equal(list.length, 1);
  assert.equal(list[0].password, 'my:colon:pass');
  assert.notEqual(
    buildProxyCanonicalKey({ protocol: 'SOCKS5', host: '1.1.1.1', port: 1080, username: 'u', password: 'p1' }),
    buildProxyCanonicalKey({ protocol: 'SOCKS5', host: '1.1.1.1', port: 1080, username: 'u', password: 'p2' })
  );
  assert.equal(maskUsername('ab'), '**');
  assert.equal(maskUsername('longusername'), 'lo******');
});

test('classifyProxyRotation rejects empty exitIps unless handshakeOnly is explicitly set', () => {
  const falsePositiveAttempt = classifyProxyRotation([
    { ok: true, latencyMs: 120 },
    { ok: true, latencyMs: 130 },
  ]);
  assert.equal(falsePositiveAttempt.ok, false);
  assert.equal(falsePositiveAttempt.proxyType, 'unknown');

  const mtprotoHandshake = classifyProxyRotation([
    { ok: true, latencyMs: 80, handshakeOnly: true, telegramOk: true },
  ]);
  assert.equal(mtprotoHandshake.ok, true);
  assert.equal(mtprotoHandshake.telegramOk, true);

  const rotational = classifyProxyRotation([
    { ok: true, exitIp: '1.1.1.1', latencyMs: 100 },
    { ok: true, exitIp: '2.2.2.2', latencyMs: 120 },
  ]);
  assert.equal(rotational.ok, true);
  assert.equal(rotational.proxyType, 'rotational');
  assert.equal(rotational.rotationRatePct, 100);

  const summary = summarizeProxyPool(
    [
      {
        id: '1',
        canonicalKey: 'socks5|1.1.1.1|1080||',
        rawLine: '1.1.1.1:1080',
        protocol: 'SOCKS5',
        host: '1.1.1.1',
        port: 1080,
        status: 'unique',
        proxyType: 'rotational',
        exitIps: ['1.1.1.1', '2.2.2.2'],
        probesSent: 2,
        probesSucceeded: 2,
        rotationRatePct: 100,
        avgLatencyMs: 110,
        probeMode: 'exit_ip_verified',
      },
    ],
    [],
    { invalidLinesCount: 3, truncatedCount: 4, probesPerProxy: 2, intervalMs: 500 }
  );
  assert.equal(summary.invalidLinesCount, 3);
  assert.equal(summary.truncatedCount, 4);
  assert.equal(summary.intervalMs, 500);
});

test('isProxyEligibleForTelegram and isProxyExpired enforce HTTP, disabled, quarantine, and expiry gates', () => {
  const base: ProxyNode = {
    id: 'p1',
    protocol: 'SOCKS5',
    host: '198.51.100.2',
    port: 1080,
    country: 'SA',
    latencyMs: 90,
    status: 'online',
    assignedAccountCount: 0,
  };
  assert.equal(isProxyEligibleForTelegram(base).eligible, true);
  assert.equal(isProxyEligibleForTelegram({ ...base, protocol: 'HTTP' }).eligible, false);
  assert.equal(isProxyEligibleForTelegram({ ...base, disabled: true }).eligible, false);
  assert.equal(isProxyEligibleForTelegram({ ...base, quarantineReason: 'auth fail' }).eligible, false);
  assert.equal(isProxyEligibleForTelegram({ ...base, status: 'dead' }).eligible, false);
  assert.equal(isProxyEligibleForTelegram({ ...base, expiresAt: '2020-01-01T00:00:00.000Z' }).eligible, false);
  assert.equal(isProxyExpired('2020-01-01T00:00:00.000Z'), true);
  assert.equal(isProxyExpired('2099-01-01T00:00:00.000Z'), false);
});

test('evaluateProviderHealth warns on expiring plans and high traffic usage', () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  assert.equal(evaluateProviderHealth({ expires_at: '2026-07-01', traffic_used_gb: 10, traffic_limit_gb: 100 }, now).alertLevel, 'ok');
  assert.equal(evaluateProviderHealth({ expires_at: '2026-06-05', traffic_used_gb: 10, traffic_limit_gb: 100 }, now).alertLevel, 'warning');
  assert.equal(evaluateProviderHealth({ expires_at: '2026-05-30', traffic_used_gb: 10, traffic_limit_gb: 100 }, now).alertLevel, 'critical');
  assert.equal(evaluateProviderHealth({ expires_at: '2026-07-01', traffic_used_gb: 97, traffic_limit_gb: 100 }, now).alertLevel, 'critical');
});

test('doesProxyMatchAccountCountry avoids Russia-vs-US false positive', () => {
  assert.equal(doesProxyMatchAccountCountry('+14155550100', 'Russia'), false);
  assert.equal(doesProxyMatchAccountCountry('+14155550100', 'US'), true);
  assert.equal(doesProxyMatchAccountCountry('+14155550100', 'United States'), true);
  assert.equal(doesProxyMatchAccountCountry('+966501234567', 'SA'), true);
});

test('pickBestGeoMatchedProxy and handleProxyDropException skip HTTP, disabled, quarantined, expired, and over-capacity proxies', () => {
  const proxies: ProxyNode[] = [
    { id: 'bad-http', protocol: 'HTTP', host: '1.1.1.1', port: 8080, country: 'SA', latencyMs: 20, status: 'online', assignedAccountCount: 0 },
    { id: 'bad-disabled', protocol: 'SOCKS5', host: '1.1.1.2', port: 1080, country: 'SA', latencyMs: 25, status: 'online', assignedAccountCount: 0, disabled: true },
    { id: 'bad-quar', protocol: 'SOCKS5', host: '1.1.1.3', port: 1080, country: 'SA', latencyMs: 30, status: 'online', assignedAccountCount: 0, quarantineReason: 'dead' },
    { id: 'bad-exp', protocol: 'SOCKS5', host: '1.1.1.4', port: 1080, country: 'SA', latencyMs: 35, status: 'online', assignedAccountCount: 0, expiresAt: '2020-01-01' },
    { id: 'bad-full', protocol: 'SOCKS5', host: '1.1.1.5', port: 1080, country: 'SA', latencyMs: 40, status: 'online', assignedAccountCount: 10 },
    { id: 'good', protocol: 'SOCKS5', host: '1.1.1.6', port: 1080, country: 'DE', latencyMs: 120, status: 'standby', assignedAccountCount: 1 },
  ];

  const picked = pickBestGeoMatchedProxy('+966501234567', proxies, { 'bad-full': 10, good: 1 }, null, {
    maxAccountsPerProxy: 10,
    allowHttp: false,
  });
  assert.equal(picked?.id, 'good');

  const accounts: TelegramAccount[] = [
    {
      id: 'acc-1',
      phone: '+966501234567',
      displayName: 'Test',
      username: '@t',
      state: 'Active',
      sessionFormat: 'StringSession',
      sessionAgeDays: 10,
      has2FA: true,
      hasAvatar: true,
      hasBio: true,
      warmingHours: 5,
      trustScore: 80,
      dailyAddsUsed: 0,
      dailyAddsCap: 20,
      dailyDmsUsed: 0,
      floodWaitSeconds: 0,
      quarantineUntilIso: null,
      spamBotSummary: 'Clear',
      lastCheckedAt: '2026-06-01T00:00:00.000Z',
      proxyId: 'bad-quar',
      apiKeyId: 'k1',
      fingerprint: { deviceModel: 'X', systemVersion: '1', appVersion: '1', langCode: 'ar', timezone: 'UTC' },
    },
  ];
  const dropResult = handleProxyDropException(accounts, proxies, 'acc-1', { maxAccountsPerProxy: 10 });
  assert.equal(dropResult.failoverProxy?.id, 'good');
});
