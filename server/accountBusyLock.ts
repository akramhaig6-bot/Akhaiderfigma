import { AsyncLocalStorage } from 'node:async_hooks';

// ============================================================================
// Re-entrant Account Busy Lock (Decision #7 / A6)
// Prevents two heavy or MTProto operations (scrape / invite / clean / janitor
// / checker / profile / 2fa) from running concurrently on the same account.
// Uses AsyncLocalStorage so nested calls inside the same async flow re-enter safely.
// ============================================================================

export interface AccountBusyLockInfo {
  accountId: string;
  owner: string;
  module: 'adder' | 'dm' | 'scraper' | 'janitor' | 'warming' | 'accounts' | 'checker' | 'other';
  startedAt: number;
}

const activeLocks = new Map<string, AccountBusyLockInfo>();
const reentrantLockStore = new AsyncLocalStorage<Set<string>>();

/** Default stale timeout (15 minutes) so a crashed task can never lock forever. */
const DEFAULT_STALE_MS = 15 * 60 * 1000;

function cleanupIfStale(accountId: string): void {
  const existing = activeLocks.get(accountId);
  if (!existing) return;
  if (Date.now() - existing.startedAt > DEFAULT_STALE_MS) {
    activeLocks.delete(accountId);
  }
}

export function isAccountLocked(accountId: string): boolean {
  cleanupIfStale(accountId);
  return activeLocks.has(accountId);
}

export function getAccountLockInfo(accountId: string): AccountBusyLockInfo | null {
  cleanupIfStale(accountId);
  return activeLocks.get(accountId) ?? null;
}

export function listActiveAccountLocks(): AccountBusyLockInfo[] {
  const now = Date.now();
  for (const [id, info] of activeLocks.entries()) {
    if (now - info.startedAt > DEFAULT_STALE_MS) {
      activeLocks.delete(id);
    }
  }
  return Array.from(activeLocks.values());
}

export function tryAcquireAccountLock(
  accountId: string,
  meta: { owner: string; module: AccountBusyLockInfo['module'] }
): boolean {
  if (!accountId) return false;
  cleanupIfStale(accountId);
  const existing = activeLocks.get(accountId);
  if (existing && existing.owner !== meta.owner) {
    return false;
  }
  activeLocks.set(accountId, {
    accountId,
    owner: meta.owner,
    module: meta.module,
    startedAt: Date.now(),
  });
  return true;
}

export function releaseAccountLock(accountId: string, owner?: string): void {
  const existing = activeLocks.get(accountId);
  if (!existing) return;
  if (owner && existing.owner !== owner) return;
  activeLocks.delete(accountId);
}

export async function withAccountBusyLock<T>(
  accountId: string,
  meta: { owner: string; module: AccountBusyLockInfo['module'] },
  fn: () => Promise<T>
): Promise<{ acquired: true; result: T } | { acquired: false; lock: AccountBusyLockInfo | null }> {
  const heldInCurrentFlow = reentrantLockStore.getStore();
  if (heldInCurrentFlow?.has(accountId)) {
    const result = await fn();
    return { acquired: true, result };
  }
  if (!tryAcquireAccountLock(accountId, meta)) {
    const existing = getAccountLockInfo(accountId);
    // Wait briefly? No, return busy state so callers can fail fast or skip
    return { acquired: false, lock: existing };
  }
  const nextHeld = new Set(heldInCurrentFlow ?? []);
  nextHeld.add(accountId);
  try {
    const result = await reentrantLockStore.run(nextHeld, fn);
    return { acquired: true, result };
  } finally {
    releaseAccountLock(accountId, meta.owner);
  }
}

export function isAccountLockedByCurrentFlow(accountId: string): boolean {
  return Boolean(reentrantLockStore.getStore()?.has(accountId));
}

// Per-proxy concurrency tracker to prevent IP congestion/spikes
const proxyActiveCounts = new Map<string, number>();

export function getProxyActiveConcurrency(proxyId: string): number {
  return proxyActiveCounts.get(proxyId) ?? 0;
}

export async function withProxyConcurrencySlot<T>(
  proxyId: string | null | undefined,
  maxConcurrent: number,
  fn: () => Promise<T>
): Promise<T> {
  if (!proxyId) return fn();
  const limit = Math.max(1, maxConcurrent);
  const started = Date.now();
  // Brief bounded wait (max 8s) if proxy is saturated
  while ((proxyActiveCounts.get(proxyId) ?? 0) >= limit) {
    if (Date.now() - started > 8000) {
      throw new Error(`البروكسي (${proxyId}) مشغول حالياً بحد التزامن الأقصى (${limit}) — حاول لاحقاً.`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  proxyActiveCounts.set(proxyId, (proxyActiveCounts.get(proxyId) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const next = (proxyActiveCounts.get(proxyId) ?? 1) - 1;
    if (next <= 0) proxyActiveCounts.delete(proxyId);
    else proxyActiveCounts.set(proxyId, next);
  }
}
