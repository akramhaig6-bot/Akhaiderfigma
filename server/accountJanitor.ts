import { Api } from 'telegram';
import {
  appendLogEntry,
  emitSseEvent,
  getAccountById,
  getCurrentWorkspaceId,
  getKillSwitch,
  listAccounts,
  listProtectedDestinationTokens,
  runWithWorkspaceScope,
  upsertAccount,
} from './db';
import { getAccountLockInfo, tryAcquireAccountLock, releaseAccountLock } from './accountBusyLock';
import { withAccountClient } from './telegramService';

export interface JanitorOptions {
  workspaceId?: string;
  accountIds?: string[];
  poolId?: string | null;
  leaveRandomGroups: boolean;
  keepLatestGroups: number;
  deleteMyOldMessages: boolean;
  clearDmChats: boolean;
  deleteAutoContacts: boolean;
  resetCorruptedSessions: boolean;
  clearLocalCache: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  excludeDestinations: boolean;
  dryRun?: boolean;
}

export interface JanitorAccountReport {
  accountId: string;
  phone: string;
  status: 'ok' | 'preview' | 'skipped_locked' | 'flood_wait' | 'error' | 'cancelled';
  groupsLeft: number;
  groupsProtected: number;
  groupsCandidateCount?: number;
  dmsCleared: number;
  messagesDeleted: number;
  contactsDeleted: number;
  sessionsReset: boolean;
  cacheCleared: boolean;
  error?: string;
}

export interface JanitorRuntimeState {
  workspaceId: string;
  running: boolean;
  paused: boolean;
  cancelled: boolean;
  dryRun: boolean;
  processed: number;
  total: number;
  startedAt: string | null;
  finishedAt: string | null;
  reports: JanitorAccountReport[];
}

const runtimesByWorkspace = new Map<string, JanitorRuntimeState>();

function getOrCreateRuntime(workspaceId?: string): JanitorRuntimeState {
  const wsId = getCurrentWorkspaceId(workspaceId);
  let rt = runtimesByWorkspace.get(wsId);
  if (!rt) {
    rt = {
      workspaceId: wsId,
      running: false,
      paused: false,
      cancelled: false,
      dryRun: false,
      processed: 0,
      total: 0,
      startedAt: null,
      finishedAt: null,
      reports: [],
    };
    runtimesByWorkspace.set(wsId, rt);
  }
  return rt;
}

function getProtectedDestinationTokens(): Set<string> {
  return listProtectedDestinationTokens();
}

function extractFloodWaitSeconds(err: unknown): number | null {
  const obj = err as { seconds?: unknown; errorMessage?: unknown; message?: unknown } | undefined;
  if (typeof obj?.seconds === 'number' && obj.seconds > 0) return obj.seconds;
  const text = String(obj?.errorMessage || obj?.message || '');
  const m = text.match(/FLOOD_WAIT_(\d+)/i) || text.match(/wait of (\d+) seconds/i);
  if (m?.[1]) return Number(m[1]);
  return null;
}

async function waitWhilePaused(rt: JanitorRuntimeState): Promise<void> {
  while (rt.paused && !rt.cancelled) {
    await new Promise((r) => setTimeout(r, 350));
  }
}

export function getJanitorStatus(workspaceId?: string): JanitorRuntimeState {
  const rt = getOrCreateRuntime(workspaceId);
  return { ...rt, reports: [...rt.reports] };
}

export function pauseJanitor(paused: boolean, workspaceId?: string): JanitorRuntimeState {
  const rt = getOrCreateRuntime(workspaceId);
  rt.paused = paused;
  emitSseEvent('janitor_progress', {
    workspaceId: rt.workspaceId,
    running: rt.running,
    paused: rt.paused,
    dryRun: rt.dryRun,
    processed: rt.processed,
    total: rt.total,
    reports: [...rt.reports],
  });
  return getJanitorStatus(rt.workspaceId);
}

export function cancelJanitor(workspaceId?: string): JanitorRuntimeState {
  if (!workspaceId) {
    // Global kill-switch: cancel across all active workspaces
    for (const rt of runtimesByWorkspace.values()) {
      rt.cancelled = true;
      rt.paused = false;
      emitSseEvent('janitor_progress', {
        workspaceId: rt.workspaceId,
        running: rt.running,
        paused: false,
        cancelled: true,
        processed: rt.processed,
        total: rt.total,
      });
    }
    return getJanitorStatus();
  }
  const rt = getOrCreateRuntime(workspaceId);
  rt.cancelled = true;
  rt.paused = false;
  emitSseEvent('janitor_progress', {
    workspaceId: rt.workspaceId,
    running: rt.running,
    paused: false,
    cancelled: true,
    processed: rt.processed,
    total: rt.total,
  });
  return getJanitorStatus(rt.workspaceId);
}

function getDialogDateSeconds(dialog: { date?: unknown; message?: { date?: unknown } }): number {
  const raw = dialog?.date ?? dialog?.message?.date ?? 0;
  return Number.isFinite(Number(raw)) ? Number(raw) : 0;
}

export async function startAccountJanitor(opts: JanitorOptions): Promise<JanitorRuntimeState> {
  const wsId = getCurrentWorkspaceId(opts.workspaceId);
  const rt = getOrCreateRuntime(wsId);

  if (rt.running) {
    throw new Error('تنظيف الحسابات قيد التشغيل بالفعل في مساحة العمل الحالية — انتظر انتهاءه أو أوقفه أولاً.');
  }

  const all = runWithWorkspaceScope(wsId, () => listAccounts(false));
  let targets = all;
  if (Array.isArray(opts.accountIds) && opts.accountIds.length > 0) {
    const idSet = new Set(opts.accountIds);
    targets = all.filter((a) => idSet.has(a.id));
  } else if (opts.poolId) {
    targets = all.filter((a) => a.poolId === opts.poolId);
  }
  targets = targets.filter((a) => a.role !== 'reserve'); // Reserve accounts strictly isolated

  const isDryRun = Boolean(opts.dryRun);
  rt.running = true;
  rt.paused = false;
  rt.cancelled = false;
  rt.dryRun = isDryRun;
  rt.processed = 0;
  rt.total = targets.length;
  rt.startedAt = new Date().toISOString();
  rt.finishedAt = null;
  rt.reports = [];

  const keepLatest = Math.max(0, Math.min(50, Number(opts.keepLatestGroups) || 0));
  const safeMinSec = Math.max(targets.length > 1 ? 1 : 0, Math.min(30, Number(opts.minDelaySec) || 0));
  const safeMaxSec = Math.max(safeMinSec, Math.min(60, Number(opts.maxDelaySec) || 0));
  const minDelayMs = safeMinSec * 1000;
  const maxDelayMs = safeMaxSec * 1000;

  emitSseEvent('janitor_progress', {
    workspaceId: wsId,
    running: true,
    paused: false,
    dryRun: isDryRun,
    processed: 0,
    total: targets.length,
    done: targets.length === 0,
    reports: [],
  });

  const runLoop = async () => {
    const protectedDestinations =
      opts.excludeDestinations !== false
        ? runWithWorkspaceScope(wsId, () => getProtectedDestinationTokens())
        : new Set<string>();

    try {
      for (let i = 0; i < targets.length; i += 1) {
        await waitWhilePaused(rt);
        const killSwitchActive = runWithWorkspaceScope(wsId, () => getKillSwitch());
        const acc = runWithWorkspaceScope(wsId, () => getAccountById(targets[i].id, false) ?? targets[i]);

        if (rt.cancelled || killSwitchActive) {
          rt.cancelled = true;
          rt.reports.push({
            accountId: acc.id,
            phone: acc.phone,
            status: 'cancelled',
            groupsLeft: 0,
            groupsProtected: 0,
            messagesDeleted: 0,
            dmsCleared: 0,
            contactsDeleted: 0,
            sessionsReset: false,
            cacheCleared: false,
            error: killSwitchActive ? 'توقف بسبب الإيقاف الطارئ العام' : 'تم الإلغاء بواسطة المشغّل',
          });
          rt.processed += 1;
          continue;
        }

        const acquired = tryAcquireAccountLock(acc.id, { owner: 'janitor', module: 'janitor' });
        if (!acquired) {
          const lockInfo = getAccountLockInfo(acc.id);
          rt.reports.push({
            accountId: acc.id,
            phone: acc.phone,
            status: 'skipped_locked',
            groupsLeft: 0,
            groupsProtected: 0,
            messagesDeleted: 0,
            dmsCleared: 0,
            contactsDeleted: 0,
            sessionsReset: false,
            cacheCleared: false,
            error: `الحساب مشغول بعملية أخرى (${lockInfo?.module ?? 'other'})`,
          });
          rt.processed += 1;
          emitSseEvent('janitor_progress', {
            workspaceId: wsId,
            running: true,
            paused: rt.paused,
            dryRun: isDryRun,
            processed: rt.processed,
            total: targets.length,
            phone: acc.phone,
            status: 'skipped_locked',
          });
          continue;
        }

        const rep: JanitorAccountReport = {
          accountId: acc.id,
          phone: acc.phone,
          status: isDryRun ? 'preview' : 'ok',
          groupsLeft: 0,
          groupsProtected: 0,
          groupsCandidateCount: 0,
          messagesDeleted: 0,
          dmsCleared: 0,
          contactsDeleted: 0,
          sessionsReset: false,
          cacheCleared: false,
        };

        try {
          if (opts.clearLocalCache && !isDryRun) {
            rep.cacheCleared = true;
            runWithWorkspaceScope(wsId, () => {
              const fresh = getAccountById(acc.id, false) ?? acc;
              upsertAccount({ ...fresh, lastCheckedAt: new Date().toISOString() });
            });
          } else if (opts.clearLocalCache && isDryRun) {
            rep.cacheCleared = true;
          }

          if (acc.hasConnectedSession) {
            await runWithWorkspaceScope(wsId, async () => {
              await withAccountClient(acc.id, async (client) => {
                if (opts.leaveRandomGroups || opts.clearDmChats || opts.deleteMyOldMessages) {
                  const dialogs = await client.getDialogs({ limit: 60 });
                  // Sort newest-first so keepLatest truly keeps the most recent groups/channels
                  const groupDialogs = dialogs
                    .filter((d) => d.isGroup || d.isChannel)
                    .sort((a, b) => getDialogDateSeconds(b as never) - getDialogDateSeconds(a as never));

                  if (opts.leaveRandomGroups) {
                    const candidates = groupDialogs.slice(keepLatest);
                    let candidateCount = 0;
                    for (const d of candidates) {
                      const ent = d.entity as { username?: string; className?: string; id?: unknown } | undefined;
                      const u = String(ent?.username || '').toLowerCase();
                      const idStr = String(d.id || '').toLowerCase();
                      if ((u && protectedDestinations.has(u)) || (idStr && protectedDestinations.has(idStr))) {
                        rep.groupsProtected += 1;
                        continue;
                      }
                      candidateCount += 1;
                      if (isDryRun) continue;
                      try {
                        if (d.entity instanceof Api.Channel) {
                          await client.invoke(new Api.channels.LeaveChannel({ channel: d.entity }));
                          rep.groupsLeft += 1;
                        } else if (d.entity instanceof Api.Chat) {
                          await client.invoke(
                            new Api.messages.DeleteChatUser({
                              chatId: d.entity.id,
                              userId: new Api.InputUserSelf(),
                              revokeHistory: false,
                            })
                          );
                          rep.groupsLeft += 1;
                        }
                        await new Promise((r) => setTimeout(r, 350 + Math.floor(Math.random() * 350)));
                      } catch (leaveErr) {
                        const fw = extractFloodWaitSeconds(leaveErr);
                        if (fw && fw > 0) throw leaveErr;
                      }
                    }
                    rep.groupsCandidateCount = candidateCount;
                  }

                  if (opts.clearDmChats) {
                    const dmDialogs = dialogs
                      .filter((d) => d.isUser && !(d.entity as { bot?: boolean } | undefined)?.bot)
                      .slice(0, 10);
                    if (isDryRun) {
                      rep.dmsCleared = dmDialogs.length;
                    } else {
                      for (const d of dmDialogs) {
                        try {
                          if (d.inputEntity) {
                            await client.invoke(
                              new Api.messages.DeleteHistory({
                                peer: d.inputEntity,
                                maxId: 0,
                                justClear: true,
                                revoke: false,
                              })
                            );
                            rep.dmsCleared += 1;
                            await new Promise((r) => setTimeout(r, 250 + Math.floor(Math.random() * 250)));
                          }
                        } catch (dmErr) {
                          const fw = extractFloodWaitSeconds(dmErr);
                          if (fw && fw > 0) throw dmErr;
                        }
                      }
                    }
                  }

                  if (opts.deleteMyOldMessages) {
                    for (const d of groupDialogs.slice(0, 5)) {
                      try {
                        if (!d.inputEntity) continue;
                        const msgs = await client.getMessages(d.inputEntity, { limit: 10, fromUser: 'me' });
                        const ids = msgs.map((m) => m.id).filter((id) => Number.isFinite(id));
                        if (ids.length > 0) {
                          if (isDryRun) {
                            rep.messagesDeleted += ids.length;
                          } else {
                            await client.deleteMessages(d.inputEntity, ids, { revoke: true });
                            rep.messagesDeleted += ids.length;
                            await new Promise((r) => setTimeout(r, 300 + Math.floor(Math.random() * 300)));
                          }
                        }
                      } catch (msgErr) {
                        const fw = extractFloodWaitSeconds(msgErr);
                        if (fw && fw > 0) throw msgErr;
                      }
                    }
                  }
                }

                if (opts.deleteAutoContacts) {
                  const res = await client.invoke(new Api.contacts.GetContacts({ hash: 0 as unknown as Api.long }));
                  if (res instanceof Api.contacts.Contacts && res.users.length > 0) {
                    const removable = res.users
                      .filter((u): u is Api.User => u instanceof Api.User && !u.mutualContact)
                      .slice(0, 30);
                    if (isDryRun) {
                      rep.contactsDeleted = removable.length;
                    } else if (removable.length > 0) {
                      const toDelete = removable.map(
                        (u) => new Api.InputUser({ userId: u.id, accessHash: u.accessHash ?? (0n as unknown as Api.long) })
                      );
                      await client.invoke(new Api.contacts.DeleteContacts({ id: toDelete }));
                      rep.contactsDeleted = toDelete.length;
                    }
                  }
                }

                if (opts.resetCorruptedSessions) {
                  if (isDryRun) {
                    rep.sessionsReset = true;
                  } else {
                    await client.invoke(new Api.auth.ResetAuthorizations());
                    rep.sessionsReset = true;
                    // Re-fetch fresh account state to avoid overwriting concurrent updates
                    const fresh = getAccountById(acc.id, false);
                    if (fresh) {
                      upsertAccount({ ...fresh, unknownSessionsCount: 0 });
                    }
                  }
                }
              });
            });
          }

          runWithWorkspaceScope(wsId, () => {
            appendLogEntry(
              'System',
              acc.phone,
              isDryRun
                ? `معاينة Janitor (بدون تنفيذ): مرشحو مغادرة ${rep.groupsCandidateCount ?? 0} (محمية: ${rep.groupsProtected}) · DM: ${rep.dmsCleared} · رسائل: ${rep.messagesDeleted} · جهات اتصال: ${rep.contactsDeleted}`
                : `تنظيف Janitor: مغادرة ${rep.groupsLeft} مجموعة (محمية: ${rep.groupsProtected}) · DM: ${rep.dmsCleared} · رسائل: ${rep.messagesDeleted} · جهات اتصال: ${rep.contactsDeleted}`,
              'info'
            );
          });
        } catch (err) {
          const fw = extractFloodWaitSeconds(err);
          if (fw && fw > 0) {
            rep.status = 'flood_wait';
            rep.error = `تم إيقاف تنظيف هذا الحساب مؤقتاً بسبب FloodWait (${fw} ثانية).`;
            runWithWorkspaceScope(wsId, () => {
              appendLogEntry('System', acc.phone, `تجاوز الحساب أثناء التنظيف بسبب FloodWait (${fw}ث).`, 'warning');
            });
          } else {
            rep.status = 'error';
            rep.error = err instanceof Error ? err.message : 'تعذر تنفيذ التنظيف';
          }
        } finally {
          releaseAccountLock(acc.id, 'janitor');
        }

        rt.reports.push(rep);
        rt.processed += 1;
        emitSseEvent('janitor_progress', {
          workspaceId: wsId,
          running: true,
          paused: rt.paused,
          dryRun: isDryRun,
          processed: rt.processed,
          total: targets.length,
          phone: acc.phone,
          status: rep.status,
          reports: [...rt.reports],
        });

        if (!isDryRun && maxDelayMs > 0 && i < targets.length - 1 && !rt.cancelled) {
          const waitMs = minDelayMs + Math.floor(Math.random() * Math.max(1, maxDelayMs - minDelayMs));
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
    } finally {
      rt.running = false;
      rt.paused = false;
      rt.finishedAt = new Date().toISOString();
      emitSseEvent('janitor_progress', {
        workspaceId: wsId,
        running: false,
        paused: false,
        dryRun: isDryRun,
        processed: rt.processed,
        total: targets.length,
        done: true,
        reports: [...rt.reports],
      });
    }
  };

  if (isDryRun) {
    // Dry-run is fast and returns preview directly
    await runLoop();
    return getJanitorStatus(wsId);
  }

  // Real cleanup executes asynchronously in the background so HTTP POST never times out
  setImmediate(() => {
    void runLoop();
  });

  return getJanitorStatus(wsId);
}
