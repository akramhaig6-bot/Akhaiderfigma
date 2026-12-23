import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalLeadKey,
  buildImportErrorsCsv,
  compileKeywordMatcher,
  estimateScrapeJob,
  isLeadSuppressed,
  isSafeRegexPattern,
  matchesDynamicSegmentRules,
  matchesErasureTarget,
  mergeLeadRecords,
  parseTelegramFloodWaitSeconds,
  sanitizeExportFilename,
  validateExternalApiUrl,
} from './scraperLogic';
import { filterAudienceLeads } from './omniLogic';
import type { AudienceLead } from '../types/omni';

function makeLead(overrides: Partial<AudienceLead> = {}): AudienceLead {
  return {
    id: 'l-1',
    userId: '1001',
    username: '@alice',
    displayName: 'Alice',
    bio: 'Developer in Riyadh',
    phone: '+966500001111',
    isBot: false,
    isAdmin: false,
    isDeleted: false,
    hasPhoto: true,
    isPremium: false,
    lastSeen: '24h',
    sourceGroup: '@tech_group',
    inDmFallbackQueue: false,
    ...overrides,
  };
}

test('isSafeRegexPattern and compileKeywordMatcher block ReDoS patterns', () => {
  assert.equal(isSafeRegexPattern('(a+)+$'), false);
  assert.equal(isSafeRegexPattern('(.*)+'), false);
  assert.equal(isSafeRegexPattern('foo\\1bar'), false);
  assert.equal(isSafeRegexPattern('a'.repeat(201)), false);
  assert.equal(isSafeRegexPattern('crypto|forex'), true);

  assert.equal(compileKeywordMatcher('(a+)+$', true), null);
  const safe = compileKeywordMatcher('crypto|forex', true);
  assert.ok(safe);
  assert.equal(safe('Best Crypto tips'), true);
  assert.equal(safe('Hello world'), false);

  const plain = compileKeywordMatcher('سبام, إعلان', false);
  assert.ok(plain);
  assert.equal(plain('هذا إعلان تجاري'), true);
  assert.equal(plain('محادثة طبيعية'), false);
});

test('filterAudienceLeads safely ignores malicious regex', () => {
  const leads = [makeLead({ bio: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa!' })];
  const out = filterAudienceLeads(
    leads,
    {
      searchQuery: '',
      excludeBots: true,
      excludeAdmins: false,
      excludeDeleted: true,
      requireUsername: false,
      requirePhoto: false,
      premiumOnly: false,
      lastSeenWindow: 'all',
      blockedKeywords: ['(a+)+$'],
      useRegex: true,
      excludeGlobalBlacklist: false,
    },
    []
  );
  assert.equal(out.length, 1);
});

test('buildCanonicalLeadKey and mergeLeadRecords preserve richest fields', () => {
  assert.equal(buildCanonicalLeadKey({ id: 'x', userId: '12345', username: '@a', phone: '+9665' }), 'id:12345');
  assert.equal(buildCanonicalLeadKey({ id: 'x', userId: '—', username: 'Alice_Dev', phone: '' }), 'u:alice_dev');
  assert.equal(buildCanonicalLeadKey({ id: 'x', userId: '', username: '', phone: '+966 50-000-1111' }), 'p:966500001111');

  const merged = mergeLeadRecords(
    makeLead({ id: 'a', bio: '', phone: undefined, tags: ['t1'], aiScore: 55 }),
    makeLead({ id: 'a', bio: 'Full founder bio', phone: '+966500009999', tags: ['t2'], aiScore: 88, aiLanguage: 'Arabic' })
  );
  assert.equal(merged.bio, 'Full founder bio');
  assert.equal(merged.phone, '+966500009999');
  assert.equal(merged.aiScore, 88);
  assert.equal(merged.aiLanguage, 'Arabic');
  assert.deepEqual(merged.tags?.sort(), ['t1', 't2']);
});

test('isLeadSuppressed matches userId, username, normalized phone, and keyword', () => {
  const lead = makeLead({ userId: '9988', username: '@TargetUser', phone: '+966 55 123 4567', bio: 'vip promo' });
  assert.equal(isLeadSuppressed(lead, [{ matchType: 'userId', matchValue: '9988' }]), true);
  assert.equal(isLeadSuppressed(lead, [{ matchType: 'username', matchValue: 'targetuser' }]), true);
  assert.equal(isLeadSuppressed(lead, [{ matchType: 'phone', matchValue: '966551234567' }]), true);
  assert.equal(isLeadSuppressed(lead, [{ matchType: 'keyword', matchValue: 'promo' }]), true);
  assert.equal(isLeadSuppressed(lead, [{ matchType: 'username', matchValue: 'someone_else' }]), false);
});

test('matchesErasureTarget requires >= 7 digits for phone erasure', () => {
  const lead = makeLead({ phone: '+966501234567', username: '@bob', userId: '777' });
  assert.equal(matchesErasureTarget(lead, 'phone', '123'), false);
  assert.equal(matchesErasureTarget(lead, 'phone', '+966 50 123 4567'), true);
  assert.equal(matchesErasureTarget(lead, 'username', '@BOB'), true);
  assert.equal(matchesErasureTarget(lead, 'userId', '777'), true);
});

test('validateExternalApiUrl blocks SSRF internal/metadata hosts and permits public HTTPS', () => {
  assert.equal(validateExternalApiUrl('http://localhost:3000/hook').ok, false);
  assert.equal(validateExternalApiUrl('http://127.0.0.1/check').ok, false);
  assert.equal(validateExternalApiUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateExternalApiUrl('http://192.168.1.5/api').ok, false);
  assert.equal(validateExternalApiUrl('ftp://example.com/file').ok, false);
  const ok = validateExternalApiUrl('https://api.example.com/v1/check-phones');
  assert.equal(ok.ok, true);
  assert.equal(ok.normalizedUrl, 'https://api.example.com/v1/check-phones');
});

test('sanitizeExportFilename strips traversal and preserves safe extension', () => {
  const traversed = sanitizeExportFilename('../../etc/passwd', 'csv');
  assert.equal(traversed.includes('..'), false);
  assert.equal(traversed.includes('/'), false);
  assert.equal(traversed.endsWith('.csv'), true);
  assert.equal(sanitizeExportFilename('my export: 2026?.xlsx', 'xlsx'), 'my export_ 2026_.xlsx');
  assert.equal(sanitizeExportFilename('', 'json').endsWith('.json'), true);
});

test('parseTelegramFloodWaitSeconds extracts seconds from GramJS errors', () => {
  assert.equal(parseTelegramFloodWaitSeconds({ seconds: 42 }), 42);
  assert.equal(parseTelegramFloodWaitSeconds(new Error('A wait of 180 seconds is required')), 180);
  assert.equal(parseTelegramFloodWaitSeconds(new Error('FLOOD_WAIT_95')), 95);
  assert.equal(parseTelegramFloodWaitSeconds(new Error('USER_PRIVACY_RESTRICTED')), null);
});

test('matchesDynamicSegmentRules evaluates combined rules accurately', () => {
  const lead = makeLead({
    aiScore: 85,
    aiLanguage: 'Arabic',
    sourceGroup: '@saudi_tech',
    dbId: 'db-1',
    phone: '+966501112222',
    username: '@founder',
    lastSeen: '24h',
    tags: ['vip', 'riyadh'],
  });
  assert.equal(
    matchesDynamicSegmentRules(lead, {
      minScore: 70,
      languages: ['Arabic'],
      sources: ['@saudi_tech'],
      dbIds: ['db-1'],
      requirePhone: true,
      requireUsername: true,
      lastSeenWindows: ['online', '24h'],
      tags: ['vip'],
    }),
    true
  );
  assert.equal(matchesDynamicSegmentRules(lead, { minScore: 95 }), false);
  assert.equal(matchesDynamicSegmentRules(lead, { languages: ['English'] }), false);
  assert.equal(matchesDynamicSegmentRules(lead, { tags: ['cold'] }), false);
});

test('estimateScrapeJob reflects autoJoin, enrichBios, and scanDepthPosts', () => {
  const base = estimateScrapeJob({ targetCount: 2, limitPerTarget: 100, accountCount: 1, mode: 'public_list', delayMs: 400 });
  const heavy = estimateScrapeJob({
    targetCount: 2,
    limitPerTarget: 100,
    accountCount: 1,
    mode: 'public_list',
    delayMs: 400,
    autoJoin: true,
    enrichBios: true,
    scanDepthPosts: 500,
  });
  assert.ok(heavy.estimatedDurationSec > base.estimatedDurationSec);
  assert.ok(heavy.estimatedRequests > base.estimatedRequests);
});

test('buildImportErrorsCsv emits UTF-8 BOM and neutralizes formulas', () => {
  const csv = buildImportErrorsCsv([{ lineNumber: 4, reason: 'missing handle', rawPreview: '=CMD|calc' }]);
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.equal(csv.includes("'=CMD|calc") || csv.includes(`"'=CMD|calc"`), true);
});
