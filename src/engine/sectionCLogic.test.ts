import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REACTION_EMOJI_PRESETS,
  SCRAPE_MODE_CATALOG,
  filterLeadsStandalone,
  mergeAndCleanLeadLists,
  passesScrapeOptionsPure,
  sortScrapedLeads,
} from './scraperLogic';
import type { AudienceLead, StandaloneCleanerFilters } from '../types/omni';

function mkLead(overrides: Partial<AudienceLead>): AudienceLead {
  return {
    id: overrides.id ?? 'l-1',
    userId: overrides.userId ?? '1001',
    username: overrides.username ?? '@user1',
    displayName: overrides.displayName ?? 'أحمد',
    bio: overrides.bio ?? 'مهتم بالتسويق',
    phone: overrides.phone ?? '+966501112222',
    isBot: false,
    isAdmin: false,
    isDeleted: false,
    hasPhoto: true,
    isPremium: false,
    lastSeen: 'online',
    sourceGroup: '@src',
    messageCount: 5,
    inDmFallbackQueue: false,
    ...overrides,
  };
}

const ALL_OFF: StandaloneCleanerFilters = {
  excludeBots: false,
  excludeDeleted: false,
  excludeAdmins: false,
  requireUsername: false,
  requirePhoto: false,
  requirePhone: false,
  requireBio: false,
  activeLastSeenOnly: false,
  deduplicate: false,
  blockedKeywords: '',
};

test('C1 & C3: reaction emoji presets and repliers_forwarders mode exist', () => {
  assert.ok(REACTION_EMOJI_PRESETS.length >= 5);
  assert.ok(SCRAPE_MODE_CATALOG.some((m) => m.id === 'repliers_forwarders'));
});

test('C6: standalone CSV cleaner applies all 10 filters accurately with breakdown', () => {
  const leads = [
    mkLead({ id: '1', userId: '1', username: '@ok', displayName: 'سالم', bio: 'تاجر', lastSeen: 'online', messageCount: 10 }),
    mkLead({ id: '2', userId: '2', username: '@bot', isBot: true }),
    mkLead({ id: '3', userId: '3', username: '@del', isDeleted: true }),
    mkLead({ id: '4', userId: '4', username: '@adm', isAdmin: true }),
    mkLead({ id: '5', userId: '5', username: '' }),
    mkLead({ id: '6', userId: '6', username: '@noph', hasPhoto: false }),
    mkLead({ id: '7', userId: '7', username: '@nophone', phone: '' }),
    mkLead({ id: '8', userId: '8', username: '@nobio', bio: '' }),
    mkLead({ id: '9', userId: '9', username: '@old', lastSeen: 'long_ago' }),
    mkLead({ id: '10', userId: '10', username: '@spam', bio: 'ترويج spam مجاني' }),
    mkLead({ id: '11', userId: '1', username: '@ok_dup' }),
  ];

  const res = filterLeadsStandalone(leads, {
    excludeBots: true,
    excludeDeleted: true,
    excludeAdmins: true,
    requireUsername: true,
    requirePhoto: true,
    requirePhone: true,
    requireBio: true,
    activeLastSeenOnly: true,
    deduplicate: true,
    blockedKeywords: 'spam',
    minMessagesCount: 2,
  });

  assert.equal(res.cleaned.length, 1);
  assert.equal(res.cleaned[0].userId, '1');
  assert.equal(res.breakdown.bots, 1);
  assert.equal(res.breakdown.deleted, 1);
  assert.equal(res.breakdown.admins, 1);
  assert.equal(res.breakdown.noUsername, 1);
  assert.equal(res.breakdown.noPhoto, 1);
  assert.equal(res.breakdown.noPhone, 1);
  assert.equal(res.breakdown.noBio, 1);
  assert.equal(res.breakdown.inactive, 1);
  assert.equal(res.breakdown.blockedKeyword, 1);
  assert.equal(res.breakdown.duplicates, 1);
});

test('C7: mergeAndCleanLeadLists deduplicates across multiple CSV lists', () => {
  const listA = [mkLead({ id: 'a1', userId: '10', username: '@ali' }), mkLead({ id: 'a2', userId: '20', username: '@omar' })];
  const listB = [mkLead({ id: 'b1', userId: '10', username: '@ali' }), mkLead({ id: 'b2', userId: '30', username: '@mona' })];
  const merged = mergeAndCleanLeadLists([listA, listB], ALL_OFF);
  assert.equal(merged.fileCount, 2);
  assert.equal(merged.totalInput, 4);
  assert.equal(merged.cleaned.length, 3);
  assert.equal(merged.breakdown.duplicates, 1);
});

test('C8: sortScrapedLeads supports active_first, most_messages, and alpha', () => {
  const sample = [
    mkLead({ id: '1', displayName: 'زينب', lastSeen: 'long_ago', messageCount: 2 }),
    mkLead({ id: '2', displayName: 'أحمد', lastSeen: 'online', messageCount: 15 }),
    mkLead({ id: '3', displayName: 'باسم', lastSeen: '3d', messageCount: 8 }),
  ];
  assert.equal(sortScrapedLeads(sample, 'active_first')[0].id, '2');
  assert.equal(sortScrapedLeads(sample, 'most_messages')[0].id, '2');
  assert.equal(sortScrapedLeads(sample, 'alpha')[0].displayName, 'أحمد');
});

test('C9: passesScrapeOptionsPure enforces incremental filter updates', () => {
  const lead = mkLead({ hasPhoto: false, username: '', isBot: false });
  assert.equal(passesScrapeOptionsPure(lead, { excludeBots: true }), true);
  assert.equal(passesScrapeOptionsPure(lead, { excludeBots: true, onlyWithUsername: true }), false);
  assert.equal(passesScrapeOptionsPure(lead, { excludeBots: true, requirePhoto: true }), false);
});
