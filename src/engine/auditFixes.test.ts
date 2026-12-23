import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOverviewCounters,
  filterAndSortAccounts,
  matchesCounterFilter,
  type OverviewCounterFilter,
} from './accountVaultLogic';
import { isPrivateOrLoopbackIp } from '../../server/netTools';
import type { TelegramAccount } from '../types/omni';

function makeAccount(overrides: Partial<TelegramAccount>): TelegramAccount {
  return {
    id: 'acc-1',
    phone: '+966500000001',
    displayName: 'Test Account',
    username: '@test',
    state: 'Active',
    trustScore: 90,
    healthScore: 90,
    riskScore: 10,
    proxyId: null,
    folderId: 1,
    poolId: null,
    tags: [],
    role: 'worker',
    sessionAgeDays: 30,
    dailyAddsUsed: 0,
    dailyAddsCap: 20,
    isPremium: false,
    has2FA: false,
    isDisabled: false,
    isArchived: false,
    hasConnectedSession: true,
    spamBotSummary: 'No limits',
    quarantineUntilIso: null,
    lastCheckedAt: new Date().toISOString(),
    ...overrides,
  } as TelegramAccount;
}

describe('matchesCounterFilter & computeOverviewCounters archive consistency', () => {
  const filters: OverviewCounterFilter[] = [
    'all',
    'active',
    'running',
    'warming',
    'quarantined',
    'spam_restricted',
    'frozen',
    'invalid',
    'needs_reauth',
  ];

  it('excludes archived accounts from every counter filter', () => {
    const archivedAccounts: TelegramAccount[] = [
      makeAccount({ id: 'a1', isArchived: true, state: 'Active' }),
      makeAccount({ id: 'a2', isArchived: true, state: 'Active', currentModule: 'scraper' }),
      makeAccount({ id: 'a3', isArchived: true, state: 'Warming' }),
      makeAccount({ id: 'a4', isArchived: true, state: 'Quarantined' }),
      makeAccount({ id: 'a5', isArchived: true, state: 'PeerFlood' }),
      makeAccount({ id: 'a6', isArchived: true, state: 'Frozen' }),
      makeAccount({ id: 'a7', isArchived: true, state: 'Banned' }),
      makeAccount({ id: 'a8', isArchived: true, state: 'Session Revoked', unknownSessionsCount: 2 }),
    ];

    for (const f of filters) {
      const matched = archivedAccounts.filter((acc) => matchesCounterFilter(acc, f));
      assert.equal(matched.length, 0, `expected 0 archived accounts matching filter "${f}"`);
    }

    const counters = computeOverviewCounters(archivedAccounts);
    assert.equal(counters.total, 0);
    assert.equal(counters.active, 0);
    assert.equal(counters.running, 0);
    assert.equal(counters.warming, 0);
    assert.equal(counters.quarantined, 0);
    assert.equal(counters.spam_restricted, 0);
    assert.equal(counters.frozen, 0);
    assert.equal(counters.invalid, 0);
    assert.equal(counters.needs_reauth, 0);
  });

  it('still allows browsing archived accounts when Archive folder (folderId=2) is selected with counterFilter=all', () => {
    const list = [
      makeAccount({ id: 'live', folderId: 1, isArchived: false, state: 'Active' }),
      makeAccount({ id: 'arch', folderId: 2, isArchived: true, state: 'Warming' }),
    ];
    const inArchive = filterAndSortAccounts(list, { folderId: 2, counterFilter: 'all' });
    assert.deepEqual(inArchive.map((a) => a.id), ['arch']);

    const inWarmingTile = filterAndSortAccounts(list, { folderId: 'all', counterFilter: 'warming' });
    assert.equal(inWarmingTile.length, 0);
  });
});

describe('isPrivateOrLoopbackIp SSRF hardening', () => {
  it('blocks loopback, RFC1918, CGNAT, link-local, benchmarking, multicast, and bracketed IPv6 private addresses', () => {
    const blocked = [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '100.127.255.254',
      '192.0.0.1',
      '198.18.0.1',
      '198.19.255.254',
      '224.0.0.1',
      '240.0.0.1',
      '0.0.0.0',
      '::1',
      '[::1]',
      '::',
      'fe80::1',
      '[fe80::1]',
      'fe90::1',
      'fea0::1',
      'feb0::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:100.64.0.5',
    ];
    for (const ip of blocked) {
      assert.equal(isPrivateOrLoopbackIp(ip), true, `expected ${ip} to be blocked`);
    }
  });

  it('allows public IPv4 and IPv6 addresses', () => {
    const allowed = ['8.8.8.8', '1.1.1.1', '149.154.167.51', '91.108.56.130', '2606:4700:4700::1111'];
    for (const ip of allowed) {
      assert.equal(isPrivateOrLoopbackIp(ip), false, `expected ${ip} to be allowed`);
    }
  });
});
