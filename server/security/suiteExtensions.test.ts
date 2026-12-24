import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  compileSafeRegex,
  filterLeadsByBioKeyword,
  generateGeoMatchedFingerprint,
  listSupportedGeoCountryCodes,
  matchKeywordMonitor,
  parseGroupScenarioScript,
  transformClonedText,
} from '../../src/engine/suiteExtensionsLogic';
import {
  exportPyrogramSqliteSession,
  exportTDataZipBuffer,
  exportTelethonSqliteSession,
  importSqliteSessionBuffer,
  importTDataZipBuffer,
} from '../sessionBinaries';
import { resolveApiModuleRequirement } from './moduleRoutePolicy';
import type { AudienceLead } from '../../src/types/omni';

function makeDummyGramJsSession(dcId = 2, ipv4 = '149.154.167.51', port = 443): {
  session: string;
  authKey: Buffer;
} {
  const authKey = crypto.randomBytes(256);
  const ipBuf = Buffer.from(ipv4.split('.').map((n) => Number(n)));
  const portBuf = Buffer.allocUnsafe(2);
  portBuf.writeUInt16BE(port, 0);
  const dcBuf = Buffer.from([dcId]);
  const raw = Buffer.concat([dcBuf, ipBuf, portBuf, authKey]);
  return { session: `1${raw.toString('base64')}`, authKey };
}

test('parseGroupScenarioScript parses delays, speaker switching, and reply tags', () => {
  const script = [
    '[#5] أهلاً بالجميع في المجموعة',
    '[&] رسالة ثانية من نفس الحساب [@] [#3]',
    '[%] العودة للحساب السابق [#2]',
    '[@2] رد على خطوة أقدم',
  ].join('\n');

  const steps = parseGroupScenarioScript(script, ['acc-1', 'acc-2', 'acc-3'], 10, 0, 1);
  assert.equal(steps.length, 4);
  assert.equal(steps[0].accountId, 'acc-1');
  assert.equal(steps[0].delayAfterSec, 5);
  assert.equal(steps[0].replyToStep, null);
  assert.equal(steps[1].accountId, 'acc-1'); // [&] kept same speaker
  assert.equal(steps[1].replyToStep, 1);
  assert.equal(steps[1].delayAfterSec, 3);
  assert.equal(steps[2].delayAfterSec, 2);
  assert.equal(steps[3].replyToStep, 2);
});

test('compileSafeRegex blocks ReDoS nested quantifiers and allows normal patterns', () => {
  assert.equal(compileSafeRegex('(a+)+'), null);
  assert.equal(compileSafeRegex('([0-9]+)*'), null);
  assert.equal(compileSafeRegex('a'.repeat(170)), null);
  const ok = compileSafeRegex('شراء|سعر');
  assert.ok(ok instanceof RegExp);
  assert.equal(ok.test('أبحث عن سعر مميز'), true);
});

test('matchKeywordMonitor respects include and exclude rules in plain and regex modes', () => {
  assert.deepEqual(
    matchKeywordMonitor('مطلوب مصمم مواقع محترف', ['مصمم', 'مبرمج'], ['مجاني'], false),
    { matched: true, matchedKeyword: 'مصمم' }
  );
  assert.deepEqual(
    matchKeywordMonitor('مطلوب مصمم مواقع مجاني', ['مصمم'], ['مجاني'], false),
    { matched: false, matchedKeyword: '' }
  );
  assert.deepEqual(
    matchKeywordMonitor('للتواصل +966501234567', ['\\+966\\d{9}'], [], true),
    { matched: true, matchedKeyword: '\\+966\\d{9}' }
  );
});

test('transformClonedText applies stop-words, link replacement, regex replacement, and footer', () => {
  const blocked = transformClonedText('إعلان سبام مرفوض', { stopWords: ['سبام'] });
  assert.equal(blocked.allowed, false);

  const ok = transformClonedText('تابع @old_channel الآن السعر 100', {
    linkReplaceFrom: '@old_channel',
    linkReplaceTo: '@new_channel',
    regexReplaceFrom: '\\d+',
    regexReplaceTo: '200',
    footerText: '— قناتنا الرسمية',
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.text, 'تابع @new_channel الآن السعر 200\n\n— قناتنا الرسمية');
});

test('filterLeadsByBioKeyword matches plain and regex bio queries', () => {
  const leads: AudienceLead[] = [
    {
      id: 'l1',
      userId: '1',
      username: 'ceo_sa',
      displayName: 'CEO',
      bio: 'Founder & CEO at RiyadhTech',
      isBot: false,
      isAdmin: false,
      isDeleted: false,
      hasPhoto: true,
      isPremium: false,
      lastSeen: 'online',
      sourceGroup: '@g1',
      inDmFallbackQueue: false,
    },
    {
      id: 'l2',
      userId: '2',
      username: 'dev_eg',
      displayName: 'Dev',
      bio: 'مهندس برمجيات متاح للعمل الحر',
      isBot: false,
      isAdmin: false,
      isDeleted: false,
      hasPhoto: false,
      isPremium: false,
      lastSeen: 'recently',
      sourceGroup: '@g1',
      inDmFallbackQueue: false,
    },
  ];
  const plainHits = filterLeadsByBioKeyword(leads, 'برمجيات', false);
  assert.equal(plainHits.length, 1);
  assert.equal(plainHits[0].lead.id, 'l2');

  const regexHits = filterLeadsByBioKeyword(leads, 'founder|ceo', true);
  assert.equal(regexHits.length, 1);
  assert.equal(regexHits[0].lead.id, 'l1');
});

test('generateGeoMatchedFingerprint aligns locale/timezone with phone prefix and supports uniqueness', () => {
  const locales = listSupportedGeoCountryCodes();
  assert.ok(locales.some((l) => l.code === '+966'));

  const fp1 = generateGeoMatchedFingerprint({
    phoneOrCountryCode: '+966501234567',
    platform: 'Android',
    seed: 11,
  });
  assert.equal(fp1.timezone, 'Asia/Riyadh');
  assert.equal(fp1.fingerprint.langCode, 'ar');

  const sig = new Set([
    `${fp1.fingerprint.deviceModel}|${fp1.fingerprint.systemVersion}|${fp1.fingerprint.appVersion}|${fp1.fingerprint.systemLangCode}`.toLowerCase(),
  ]);
  const fp2 = generateGeoMatchedFingerprint({
    phoneOrCountryCode: '+966501234567',
    platform: 'Android',
    existingSignatures: sig,
    seed: 11,
  });
  assert.notEqual(
    `${fp1.fingerprint.deviceModel}|${fp1.fingerprint.systemVersion}|${fp1.fingerprint.appVersion}`,
    `${fp2.fingerprint.deviceModel}|${fp2.fingerprint.systemVersion}|${fp2.fingerprint.appVersion}`
  );
});

test('Real SQLite .session round-trip works for Telethon and Pyrogram v2 schemas', () => {
  const { session } = makeDummyGramJsSession(2, '149.154.167.51', 443);

  const telethonBuf = exportTelethonSqliteSession(session);
  assert.ok(telethonBuf.length > 4096);
  const telethonImported = importSqliteSessionBuffer(telethonBuf);
  assert.equal(telethonImported.detectedFormat, 'Telethon');
  assert.equal(telethonImported.dcId, 2);
  assert.equal(telethonImported.sessionString, session);

  const pyroBuf = exportPyrogramSqliteSession(session, { apiId: 2040, userId: 777000 });
  assert.ok(pyroBuf.length > 4096);
  const pyroImported = importSqliteSessionBuffer(pyroBuf);
  assert.equal(pyroImported.detectedFormat, 'Pyrogram');
  assert.equal(pyroImported.dcId, 2);
  assert.equal(pyroImported.userId, '777000');
  assert.equal(pyroImported.sessionString, session);
});

test('Real binary TData ZIP round-trip succeeds without passcode, with passcode, and rejects wrong passcode', async () => {
  const { session } = makeDummyGramJsSession(4, '149.154.167.91', 443);

  const zipNoPass = await exportTDataZipBuffer({
    sessionString: session,
    userId: '123456789',
    phone: '+966500000001',
  });
  const importedNoPass = await importTDataZipBuffer(zipNoPass);
  assert.equal(importedNoPass.dcId, 4);
  assert.equal(importedNoPass.userId, '123456789');
  assert.equal(importedNoPass.sessionString, session);

  const zipWithPass = await exportTDataZipBuffer(
    { sessionString: session, userId: '987654321' },
    { passcode: 'AkStrongPass!2026' }
  );
  const importedWithPass = await importTDataZipBuffer(zipWithPass, {
    passcode: 'AkStrongPass!2026',
  });
  assert.equal(importedWithPass.dcId, 4);
  assert.equal(importedWithPass.userId, '987654321');
  assert.equal(importedWithPass.sessionString, session);

  await assert.rejects(() =>
    importTDataZipBuffer(zipWithPass, { passcode: 'wrong-passcode' })
  );
});

test('RBAC moduleRoutePolicy maps /suite-ext/* endpoints to their respective modules', () => {
  assert.equal(resolveApiModuleRequirement('GET', '/suite-ext/scenarios')?.moduleId, 'warmer');
  assert.equal(resolveApiModuleRequirement('POST', '/suite-ext/keyword-monitors')?.moduleId, 'scraper');
  assert.equal(resolveApiModuleRequirement('POST', '/suite-ext/sessions/import-binary')?.moduleId, 'accounts_hub');
  assert.equal(resolveApiModuleRequirement('GET', '/suite-ext/media-templates')?.moduleId, 'messaging');
  assert.equal(resolveApiModuleRequirement('GET', '/suite-ext/stories-archive')?.moduleId, 'publishing');
  assert.equal(resolveApiModuleRequirement('GET', '/suite-ext/cloner-jobs')?.moduleId, 'creation_tools');
  assert.equal(resolveApiModuleRequirement('GET', '/suite-ext/admin-helpers')?.moduleId, 'adder');
});
