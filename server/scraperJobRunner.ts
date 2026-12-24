import { Api } from 'telegram';
import * as XLSX from 'xlsx';
import {
  appendLogEntry,
  getAccountById,
  getCurrentWorkspaceId,
  growthRepo,
  incrementAccountJoinCount,
  incrementDailyStat,
  listBlacklist,
  listLeads,
  opsRepo,
  runWithWorkspaceScope,
  scraperRepo,
  upsertLeads,
} from './db';
import { releaseAccountLock, tryAcquireAccountLock } from './accountBusyLock';
import { mapTelegramErrorToAccountState, withAccountClient } from './telegramService';
import {
  buildBomCsv,
  buildCanonicalLeadKey,
  classifyPhoneSyntax,
  isLeadSuppressed,
  jitterDelayMs,
  mergeLeadRecords,
  parseTelegramFloodWaitSeconds,
  passesScrapeOptionsPure,
  sanitizeExportFilename,
  sortScrapedLeads,
  timeWindowToCutoffEpoch,
  validateExternalApiUrl,
  type ScrapeTimeWindow,
  type SuppressionRuleLike,
} from '../src/engine/scraperLogic';
import { evaluateAccountWarmingEligibility } from '../src/engine/warmingAndScraperLogic';
import { parseTelegramInviteHash } from '../src/engine/omniLogic';
import type { AudienceLead, PhoneCheckRunSummary, ScrapeExtractOptions, ScrapeJobRecord } from '../src/types/omni';

interface JobController {
  paused: boolean;
  cancelled: boolean;
  liveFilters: ScrapeExtractOptions;
}

interface JobCheckpoint {
  completedTargets: string[];
  errors: string[];
  collectedCount: number;
}

const activeControllers = new Map<string, JobController>();

function ctrlKey(wsId: string, jobId: string): string {
  return `${wsId}::${jobId}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseCheckpoint(raw?: string): JobCheckpoint {
  if (!raw) return { completedTargets: [], errors: [], collectedCount: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<JobCheckpoint>;
    return {
      completedTargets: Array.isArray(parsed.completedTargets) ? parsed.completedTargets.map(String) : [],
      errors: Array.isArray(parsed.errors) ? parsed.errors.map(String) : [],
      collectedCount: Number(parsed.collectedCount) || 0,
    };
  } catch {
    return { completedTargets: [], errors: [], collectedCount: 0 };
  }
}

export function getUnifiedSuppressionRules(): SuppressionRuleLike[] {
  const bl = listBlacklist().map((b) => ({
    matchType: b.type as SuppressionRuleLike['matchType'],
    matchValue: b.value,
  }));
  const supp = (opsRepo.listSuppressionEntries() as Array<{ match_type: SuppressionRuleLike['matchType']; match_value: string }>).map(
    (s) => ({
      matchType: s.match_type,
      matchValue: s.match_value,
    })
  );
  return [...bl, ...supp];
}

function isAccountEligibleForAutomation(accountId: string, requireConnected = true): { ok: boolean; reasonAr?: string } {
  const acc = getAccountById(accountId, false);
  if (!acc) return { ok: false, reasonAr: 'الحساب غير موجود.' };
  const check = evaluateAccountWarmingEligibility(
    {
      state: acc.state,
      role: acc.role,
      isDisabled: acc.isDisabled,
      isArchived: acc.isArchived,
      hasConnectedSession: Boolean(acc.hasConnectedSession),
    },
    { requireConnected }
  );
  if (!check.eligible) return { ok: false, reasonAr: check.reasonAr || 'الحساب غير مؤهل للتشغيل.' };
  return { ok: true };
}

function isFatalTelegramError(err: unknown): boolean {
  const msg = String((err as { errorMessage?: string; message?: string })?.errorMessage || (err as { message?: string })?.message || '').toUpperCase();
  return (
    msg.includes('PEER_FLOOD') ||
    msg.includes('AUTH_KEY_UNREGISTERED') ||
    msg.includes('AUTH_KEY_INVALID') ||
    msg.includes('SESSION_REVOKED') ||
    msg.includes('USER_DEACTIVATED') ||
    msg.includes('PHONE_NUMBER_BANNED')
  );
}

function buildExportArtifact(
  leads: AudienceLead[],
  format: 'csv' | 'xlsx' | 'json',
  name: string,
  baseFilename: string,
  delimiter: ',' | ';' = ',',
  withBom = true,
  includeLinks = true
): { filename: string; format: 'csv' | 'xlsx' | 'json'; contentText: string; contentEncoding: 'utf8' | 'base64' } {
  const safeFilename = sanitizeExportFilename(baseFilename, format);
  if (format === 'json') {
    return {
      filename: safeFilename,
      format: 'json',
      contentText: JSON.stringify(leads, null, 2),
      contentEncoding: 'utf8',
    };
  }
  if (format === 'xlsx') {
    const safeCell = (v: unknown): unknown => {
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
      return v;
    };
    const rows = leads.map((l) => {
      const handle = (l.username || '').replace(/^@+/, '');
      return {
        userId: safeCell(l.userId),
        username: safeCell(l.username),
        displayName: safeCell(l.displayName),
        firstName: safeCell(l.firstName || ''),
        lastName: safeCell(l.lastName || ''),
        phone: safeCell(l.phone || ''),
        bio: safeCell(l.bio),
        role: safeCell(l.role || (l.isAdmin ? 'admin' : 'member')),
        lastSeen: safeCell(l.lastSeen),
        sourceGroup: safeCell(l.sourceGroup),
        messageCount: l.messageCount ?? 0,
        aiScore: l.aiScore ?? '',
        aiLanguage: safeCell(l.aiLanguage ?? ''),
        tags: safeCell((l.tags ?? []).join(', ')),
        notes: safeCell(l.notes ?? ''),
        ...(includeLinks ? { profileLink: handle ? `https://t.me/${handle}` : '' } : {}),
      };
    });
    const kpiRows = [
      { metric: 'اسم التصدير', value: name },
      { metric: 'إجمالي السجلات', value: leads.length },
      { metric: 'بمعرّف يوزرنيم', value: leads.filter((l) => l.username.trim()).length },
      { metric: 'برقم هاتف', value: leads.filter((l) => l.phone && l.phone.trim()).length },
      { metric: 'أرقام موثقة (registered)', value: leads.filter((l) => l.phoneStatus === 'registered').length },
      { metric: 'بصورة شخصية', value: leads.filter((l) => l.hasPhoto).length },
      { metric: 'Premium', value: leads.filter((l) => l.isPremium).length },
      { metric: 'نشط خلال 7 أيام', value: leads.filter((l) => ['online', '24h', '3d', 'week'].includes(l.lastSeen)).length },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Leads');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(kpiRows), 'KPI Summary');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return {
      filename: safeFilename,
      format: 'xlsx',
      contentText: buf.toString('base64'),
      contentEncoding: 'base64',
    };
  }
  const csv = buildBomCsv(leads, { delimiter, includeLinks, includePhone: true, withBom });
  return {
    filename: safeFilename,
    format: 'csv',
    contentText: csv,
    contentEncoding: 'utf8',
  };
}

function mapUserRich(
  u: Api.User,
  sourceGroup: string,
  meta: {
    recentMessage?: string;
    role?: AudienceLead['role'];
    isAdmin?: boolean;
    messageCount?: number;
    lastMessageDate?: string;
    jobId?: string;
    dbId?: string | null;
    tags?: string[];
  } = {}
): AudienceLead {
  let lastSeen: AudienceLead['lastSeen'] = 'hidden';
  if (u.status instanceof Api.UserStatusOnline) lastSeen = 'online';
  else if (u.status instanceof Api.UserStatusRecently) lastSeen = 'recently';
  else if (u.status instanceof Api.UserStatusLastWeek) lastSeen = 'week';
  else if (u.status instanceof Api.UserStatusLastMonth) lastSeen = 'month';
  else if (u.status instanceof Api.UserStatusOffline) {
    const diffHours = (Date.now() / 1000 - u.status.wasOnline) / 3600;
    if (diffHours <= 24) lastSeen = '24h';
    else if (diffHours <= 72) lastSeen = '3d';
    else if (diffHours <= 168) lastSeen = 'week';
    else if (diffHours <= 720) lastSeen = 'month';
    else lastSeen = 'long_ago';
  }

  return {
    id: meta.dbId ? `lead-${meta.dbId}-${u.id.toString()}` : `lead-${u.id.toString()}`,
    userId: u.id.toString(),
    username: u.username ? `@${u.username}` : '',
    displayName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || u.id.toString(),
    firstName: u.firstName || undefined,
    lastName: u.lastName || undefined,
    bio: '',
    phone: u.phone ? `+${u.phone}` : undefined,
    isBot: Boolean(u.bot),
    isAdmin: Boolean(meta.isAdmin || meta.role === 'owner' || meta.role === 'admin'),
    isDeleted: Boolean(u.deleted),
    hasPhoto: Boolean(u.photo),
    isPremium: Boolean(u.premium),
    lastSeen,
    sourceGroup,
    recentMessage: meta.recentMessage,
    role: meta.role ?? 'member',
    messageCount: meta.messageCount ?? 0,
    lastMessageDate: meta.lastMessageDate,
    scrapedAt: new Date().toISOString(),
    jobId: meta.jobId,
    dbId: meta.dbId ?? undefined,
    tags: meta.tags && meta.tags.length > 0 ? meta.tags : undefined,
    inDmFallbackQueue: false,
  };
}

function passesScrapeOptions(lead: AudienceLead, opts: ScrapeExtractOptions): boolean {
  return passesScrapeOptionsPure(lead, opts);
}

async function waitWhilePaused(ctrl: JobController): Promise<boolean> {
  while (ctrl.paused && !ctrl.cancelled) {
    await sleep(500);
  }
  return ctrl.cancelled;
}

function buildPreviewSummary(raw: AudienceLead[]): NonNullable<ScrapeJobRecord['previewSummary']> {
  const byLastSeen: Record<string, number> = {};
  let withUsername = 0;
  let withPhone = 0;
  let withPhoto = 0;
  let bots = 0;
  let premium = 0;
  for (const l of raw) {
    if (l.username.trim()) withUsername++;
    if (l.phone && l.phone.trim()) withPhone++;
    if (l.hasPhoto) withPhoto++;
    if (l.isBot) bots++;
    if (l.isPremium) premium++;
    byLastSeen[l.lastSeen] = (byLastSeen[l.lastSeen] ?? 0) + 1;
  }
  return { totalScanned: raw.length, withUsername, withPhone, withPhoto, bots, premium, byLastSeen };
}

async function extractFromSingleTarget(params: {
  accountId: string;
  target: string;
  job: ScrapeJobRecord;
  ctrl: JobController;
  delayMs: number;
  maxLimit: number;
  dbId: string | null;
}): Promise<{ leads: AudienceLead[]; pageCapHit: boolean; enrichedCount: number }> {
  const { accountId, target, job, ctrl, delayMs, maxLimit, dbId } = params;
  const baseCutoff = timeWindowToCutoffEpoch(job.timeWindow as ScrapeTimeWindow);
  const customFromEpoch = job.filters.dateFrom ? Math.floor(Date.parse(`${job.filters.dateFrom}T00:00:00Z`) / 1000) : NaN;
  const customToEpoch = job.filters.dateTo ? Math.floor(Date.parse(`${job.filters.dateTo}T23:59:59Z`) / 1000) : NaN;
  const cutoffEpoch =
    Number.isFinite(customFromEpoch) && customFromEpoch > 0
      ? (baseCutoff ? Math.max(baseCutoff, customFromEpoch) : customFromEpoch)
      : baseCutoff;
  const maxEpoch = Number.isFinite(customToEpoch) && customToEpoch > 0 ? customToEpoch : null;
  let pageCapHit = false;
  let enrichedCount = 0;

  const result = await withAccountClient(accountId, async (client) => {
    const collected = new Map<string, AudienceLead>();
    const meta = (extra: Partial<Parameters<typeof mapUserRich>[2]> = {}) => ({
      jobId: job.id,
      dbId,
      tags: job.tags,
      ...extra,
    });

    if (job.mode === 'my_dialogs') {
      const dialogs = await client.getDialogs({ limit: Math.min(200, maxLimit) });
      for (const d of dialogs) {
        if (await waitWhilePaused(ctrl)) break;
        if (collected.size >= maxLimit) break;
        if (d.entity instanceof Api.User && !collected.has(d.entity.id.toString())) {
          collected.set(d.entity.id.toString(), mapUserRich(d.entity, 'my_dialogs', meta({ role: 'member' })));
        }
      }
      try {
        const contacts = await client.invoke(new Api.contacts.GetContacts({ hash: BigInt(0) as unknown as Api.long }));
        if (contacts instanceof Api.contacts.Contacts) {
          for (const u of contacts.users) {
            if (collected.size >= maxLimit) break;
            if (u instanceof Api.User && !collected.has(u.id.toString())) {
              collected.set(u.id.toString(), mapUserRich(u, 'my_contacts', meta({ role: 'member' })));
            }
          }
        }
      } catch {
        // non-fatal
      }
      return Array.from(collected.values());
    }

    let joinedByRunner = false;
    let entity: Api.TypeEntityLike;
    const inviteHash = parseTelegramInviteHash(target.trim());
    const accSnapshot = getAccountById(accountId, false);
    const canJoinMore =
      !accSnapshot || (accSnapshot.dailyJoinsUsed ?? 0) < (accSnapshot.dailyJoinsCap ?? 15);

    if (job.autoJoin && inviteHash) {
      if (canJoinMore) {
        try {
          await client.invoke(new Api.messages.ImportChatInvite({ hash: inviteHash }));
          incrementAccountJoinCount(accountId, 1);
          joinedByRunner = true;
        } catch (joinErr) {
          const jMsg = String((joinErr as { errorMessage?: string; message?: string })?.errorMessage || (joinErr as { message?: string })?.message || '').toUpperCase();
          if (!jMsg.includes('USER_ALREADY_PARTICIPANT')) {
            if (parseTelegramFloodWaitSeconds(joinErr) || isFatalTelegramError(joinErr)) throw joinErr;
          }
        }
      }
      const checked = await client.invoke(new Api.messages.CheckChatInvite({ hash: inviteHash }));
      if (checked instanceof Api.ChatInviteAlready) entity = checked.chat;
      else if (checked instanceof Api.ChatInvitePeek) entity = checked.chat;
      else throw new Error('تعذر الدخول إلى رابط الدعوة الخاص (تحقق من سقف الانضمام اليومي أو موافقة المشرف).');
    } else {
      entity = await client.getEntity(target.trim());
      if (job.autoJoin && canJoinMore) {
        if (entity instanceof Api.Channel && entity.left) {
          try {
            await client.invoke(new Api.channels.JoinChannel({ channel: entity }));
            incrementAccountJoinCount(accountId, 1);
            joinedByRunner = true;
          } catch (joinErr) {
            if (parseTelegramFloodWaitSeconds(joinErr) || isFatalTelegramError(joinErr)) throw joinErr;
          }
        } else if (entity instanceof Api.Chat && entity.left) {
          // Basic legacy group cannot be joined by chatId without invite link; log honestly
          appendLogEntry('System', target, 'المجموعة الأساسية القديمة تتطلب رابط دعوة خاص للانضمام التلقائي.', 'warning');
        }
      }
    }

    const scanDepth = Math.max(10, Math.min(1000, Number(ctrl.liveFilters.scanDepthPosts) || Math.min(30, Math.ceil(maxLimit / 15))));

    try {
      if (job.mode === 'channel_comments') {
        let discussionPeer: Api.TypeEntityLike = entity;
        try {
          if (entity instanceof Api.Channel && entity.broadcast) {
            const full = await client.invoke(new Api.channels.GetFullChannel({ channel: entity }));
            const linkedId = (full.fullChat as { linkedChatId?: { toString(): string } }).linkedChatId;
            if (linkedId) discussionPeer = await client.getEntity(Number(`-100${linkedId.toString()}`));
          }
        } catch {
          // fallback directly to entity
        }
        const msgs = await client.getMessages(discussionPeer, { limit: Math.min(1000, Math.max(scanDepth, maxLimit * 2)) });
        const engTypes = ctrl.liveFilters.engagementTypes;
        let rpcTick = 0;
        for (const m of msgs) {
          if (await waitWhilePaused(ctrl)) break;
          if (cutoffEpoch && m.date && m.date < cutoffEpoch) {
            if (m.pinned) continue;
            break;
          }
          if (maxEpoch && m.date && m.date > maxEpoch) continue;
          if (collected.size >= maxLimit) break;
          if (engTypes && engTypes.length > 0 && !engTypes.includes('comment') && !engTypes.includes('reply')) {
            continue;
          }
          const sender = await m.getSender().catch(() => null);
          rpcTick++;
          if (rpcTick % 10 === 0) await sleep(jitterDelayMs(Math.max(150, delayMs / 2)));
          if (sender instanceof Api.User) {
            const id = sender.id.toString();
            const prev = collected.get(id);
            if (prev) {
              prev.messageCount = (prev.messageCount ?? 1) + 1;
            } else {
              collected.set(id, mapUserRich(sender, target, meta({
                recentMessage: m.message,
                role: 'commenter',
                messageCount: 1,
                lastMessageDate: m.date ? new Date(m.date * 1000).toISOString() : undefined,
              })));
            }
          }
        }
      } else if (job.mode === 'channel_reactions') {
        const emojiFilter = (ctrl.liveFilters.reactionEmoji || '').trim();
        const posts = await client.getMessages(entity, { limit: scanDepth });
        for (const p of posts) {
          if (await waitWhilePaused(ctrl)) break;
          if (cutoffEpoch && p.date && p.date < cutoffEpoch) {
            if (p.pinned) continue;
            break;
          }
          if (maxEpoch && p.date && p.date > maxEpoch) continue;
          if (collected.size >= maxLimit) break;
          if (!p.reactions?.results?.length) continue;
          try {
            const rx = await client.invoke(new Api.messages.GetMessageReactionsList({
              peer: entity,
              id: p.id,
              reaction: emojiFilter ? new Api.ReactionEmoji({ emoticon: emojiFilter }) : undefined,
              limit: Math.min(100, maxLimit - collected.size),
            }));
            for (const u of rx.users) {
              if (u instanceof Api.User && !collected.has(u.id.toString())) {
                collected.set(u.id.toString(), mapUserRich(u, target, meta({ role: 'reactor' })));
              }
            }
            await sleep(jitterDelayMs(Math.max(250, delayMs)));
          } catch (rxErr) {
            if (parseTelegramFloodWaitSeconds(rxErr) || isFatalTelegramError(rxErr)) throw rxErr;
          }
        }
      } else if (job.mode === 'repliers_forwarders') {
        const engTypes = ctrl.liveFilters.engagementTypes;
        const wantReplies = !engTypes || engTypes.length === 0 || engTypes.includes('reply') || engTypes.includes('comment');
        const wantForwards = !engTypes || engTypes.length === 0 || engTypes.includes('forward');
        const msgs = await client.getMessages(entity, { limit: Math.min(1000, Math.max(scanDepth, maxLimit * 2)) });
        let rpcTick = 0;
        for (const m of msgs) {
          if (await waitWhilePaused(ctrl)) break;
          if (cutoffEpoch && m.date && m.date < cutoffEpoch) {
            if (m.pinned) continue;
            break;
          }
          if (maxEpoch && m.date && m.date > maxEpoch) continue;
          if (collected.size >= maxLimit) break;

          if (wantReplies && m.replyTo) {
            const sender = await m.getSender().catch(() => null);
            rpcTick++;
            if (rpcTick % 10 === 0) await sleep(jitterDelayMs(Math.max(150, delayMs / 2)));
            if (sender instanceof Api.User) {
              const id = sender.id.toString();
              const prev = collected.get(id);
              if (prev) prev.messageCount = (prev.messageCount ?? 1) + 1;
              else collected.set(id, mapUserRich(sender, target, meta({
                recentMessage: m.message,
                role: 'commenter',
                messageCount: 1,
                lastMessageDate: m.date ? new Date(m.date * 1000).toISOString() : undefined,
              })));
            }
          }
          if (wantForwards && m.fwdFrom?.fromId instanceof Api.PeerUser) {
            const fwdUserId = m.fwdFrom.fromId.userId.toString();
            if (!collected.has(fwdUserId)) {
              try {
                const fwdEntity = await client.getEntity(m.fwdFrom.fromId);
                await sleep(jitterDelayMs(Math.max(150, delayMs / 2)));
                if (fwdEntity instanceof Api.User) {
                  collected.set(fwdUserId, mapUserRich(fwdEntity, target, meta({
                    recentMessage: m.message,
                    role: 'writer',
                    messageCount: 1,
                  })));
                }
              } catch (fwdErr) {
                if (parseTelegramFloodWaitSeconds(fwdErr) || isFatalTelegramError(fwdErr)) throw fwdErr;
              }
            }
          }
        }
      } else if (job.mode === 'keyword_history') {
        const q = (job.filters.keywordQuery || '').trim();
        let offsetId = 0;
        let pages = 0;
        while (collected.size < maxLimit && pages < 10) {
          if (await waitWhilePaused(ctrl)) break;
          const searchMsgs = await client.invoke(new Api.messages.Search({
            peer: entity,
            q: q || '',
            filter: new Api.InputMessagesFilterEmpty(),
            minDate: cutoffEpoch ?? 0,
            maxDate: maxEpoch ?? 0,
            offsetId,
            addOffset: 0,
            limit: Math.min(100, Math.max(20, maxLimit - collected.size)),
            maxId: 0,
            minId: 0,
            hash: BigInt(0) as unknown as Api.long,
          }));
          const usersMap = new Map<string, Api.User>();
          if ('users' in searchMsgs && Array.isArray(searchMsgs.users)) {
            for (const u of searchMsgs.users) {
              if (u instanceof Api.User) usersMap.set(u.id.toString(), u);
            }
          }
          const batchMsgs = ('messages' in searchMsgs && Array.isArray(searchMsgs.messages)) ? searchMsgs.messages : [];
          if (batchMsgs.length === 0) break;
          let lastMsgId = 0;
          for (const m of batchMsgs) {
            if (!(m instanceof Api.Message)) continue;
            lastMsgId = m.id;
            if (collected.size >= maxLimit) break;
            if (!(m.fromId instanceof Api.PeerUser)) continue;
            const uid = m.fromId.userId.toString();
            const u = usersMap.get(uid);
            if (!u) continue;
            const prev = collected.get(uid);
            if (prev) prev.messageCount = (prev.messageCount ?? 1) + 1;
            else collected.set(uid, mapUserRich(u, target, meta({
              recentMessage: m.message,
              role: 'writer',
              messageCount: 1,
              lastMessageDate: m.date ? new Date(m.date * 1000).toISOString() : undefined,
            })));
          }
          pages++;
          if (batchMsgs.length < 20 || !lastMsgId || lastMsgId === offsetId) break;
          offsetId = lastMsgId;
          await sleep(jitterDelayMs(Math.max(250, delayMs)));
        }
        if (pages >= 10) pageCapHit = true;
      } else if (job.mode === 'forum_topics') {
        try {
          const topicsRes = await client.invoke(new Api.channels.GetForumTopics({
            channel: entity,
            offsetDate: 0,
            offsetId: 0,
            offsetTopic: 0,
            limit: 20,
          }));
          const topicIds = topicsRes.topics
            .map((t: Api.TypeForumTopic) => ('id' in t ? Number(t.id) : 0))
            .filter((id: number) => id > 0);
          for (const tid of topicIds) {
            if (await waitWhilePaused(ctrl)) break;
            if (collected.size >= maxLimit) break;
            const msgs = await client.getMessages(entity, { limit: Math.min(50, maxLimit), replyTo: tid });
            for (const m of msgs) {
              if (cutoffEpoch && m.date && m.date < cutoffEpoch) continue;
              if (maxEpoch && m.date && m.date > maxEpoch) continue;
              if (collected.size >= maxLimit) break;
              const sender = await m.getSender().catch(() => null);
              if (sender instanceof Api.User) {
                const id = sender.id.toString();
                const prev = collected.get(id);
                if (prev) prev.messageCount = (prev.messageCount ?? 1) + 1;
                else collected.set(id, mapUserRich(sender, target, meta({
                  recentMessage: m.message,
                  role: 'writer',
                  messageCount: 1,
                  lastMessageDate: m.date ? new Date(m.date * 1000).toISOString() : undefined,
                })));
              }
            }
            await sleep(jitterDelayMs(Math.max(250, delayMs)));
          }
        } catch (forumErr) {
          if (parseTelegramFloodWaitSeconds(forumErr) || isFatalTelegramError(forumErr)) throw forumErr;
          const msgs = await client.getMessages(entity, { limit: Math.min(300, maxLimit) });
          for (const m of msgs) {
            if (cutoffEpoch && m.date && m.date < cutoffEpoch) {
              if (m.pinned) continue;
              break;
            }
            if (maxEpoch && m.date && m.date > maxEpoch) continue;
            if (collected.size >= maxLimit) break;
            const sender = await m.getSender().catch(() => null);
            if (sender instanceof Api.User && !collected.has(sender.id.toString())) {
              collected.set(sender.id.toString(), mapUserRich(sender, target, meta({ recentMessage: m.message, role: 'writer', messageCount: 1 })));
            }
          }
        }
      } else if (job.mode === 'message_history' || job.mode === 'active_writers') {
        const scanLimit = Math.min(1000, maxLimit * 3);
        const msgs = await client.getMessages(entity, { limit: scanLimit });
        if (msgs.length >= 1000) pageCapHit = true;
        let rpcTick = 0;
        for (const m of msgs) {
          if (await waitWhilePaused(ctrl)) break;
          if (cutoffEpoch && m.date && m.date < cutoffEpoch) {
            if (m.pinned) continue;
            break;
          }
          if (maxEpoch && m.date && m.date > maxEpoch) continue;
          const sender = await m.getSender().catch(() => null);
          rpcTick++;
          if (rpcTick % 15 === 0) await sleep(jitterDelayMs(Math.max(120, delayMs / 2)));
          if (sender instanceof Api.User) {
            const id = sender.id.toString();
            const prev = collected.get(id);
            if (prev) {
              prev.messageCount = (prev.messageCount ?? 1) + 1;
            } else if (collected.size < maxLimit) {
              collected.set(id, mapUserRich(sender, target, meta({
                recentMessage: m.message,
                role: 'writer',
                messageCount: 1,
                lastMessageDate: m.date ? new Date(m.date * 1000).toISOString() : undefined,
              })));
            }
          }
        }
      } else if (job.mode === 'alpha_numeric') {
        const prefixes = [
          'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
          'ا', 'أ', 'ب', 'ت', 'ج', 'ح', 'خ', 'د', 'ر', 'س', 'ش', 'ص', 'ع', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'و', 'ي',
          '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
        ];
        for (const q of prefixes) {
          if (await waitWhilePaused(ctrl)) break;
          if (collected.size >= maxLimit) break;
          const chunk = await client.getParticipants(entity, {
            limit: Math.min(200, maxLimit - collected.size),
            filter: new Api.ChannelParticipantsSearch({ q }),
          });
          for (const u of chunk) {
            if (u instanceof Api.User && !collected.has(u.id.toString())) {
              collected.set(u.id.toString(), mapUserRich(u, target, meta({ role: 'member' })));
            }
          }
          await sleep(jitterDelayMs(Math.max(280, delayMs)));
        }
      } else if (job.mode === 'admins_only') {
        const res = await client.invoke(new Api.channels.GetParticipants({
          channel: entity,
          filter: new Api.ChannelParticipantsAdmins(),
          offset: 0,
          limit: Math.min(200, maxLimit),
          hash: BigInt(0) as unknown as Api.long,
        }));
        if (res instanceof Api.channels.ChannelParticipants) {
          const roleByUserId = new Map<string, 'owner' | 'admin'>();
          for (const p of res.participants) {
            if (p instanceof Api.ChannelParticipantCreator) roleByUserId.set(p.userId.toString(), 'owner');
            else if (p instanceof Api.ChannelParticipantAdmin) roleByUserId.set(p.userId.toString(), 'admin');
          }
          for (const u of res.users) {
            if (u instanceof Api.User && !collected.has(u.id.toString())) {
              const role = roleByUserId.get(u.id.toString()) ?? 'admin';
              collected.set(u.id.toString(), mapUserRich(u, target, meta({ role, isAdmin: true })));
            }
          }
        }
      } else {
        let offset = 0;
        while (collected.size < maxLimit) {
          if (await waitWhilePaused(ctrl)) break;
          const batchSize = Math.min(200, maxLimit - collected.size);
          const participants = await client.getParticipants(entity, {
            limit: batchSize,
            offset,
            filter: new Api.ChannelParticipantsSearch({ q: '' }),
          });
          if (!participants || participants.length === 0) break;
          for (const u of participants) {
            if (u instanceof Api.User && !collected.has(u.id.toString())) {
              collected.set(u.id.toString(), mapUserRich(u, target, meta({ role: 'member' })));
            }
          }
          offset += participants.length;
          if (participants.length < batchSize) break;
          if (offset >= 10000) {
            pageCapHit = true;
            break;
          }
          await sleep(jitterDelayMs(Math.max(280, delayMs)));
        }
      }

      // Real Bio Enrichment inside active scrape job (GetFullUser with safe cap + jitter + FloodWait handling)
      if ((ctrl.liveFilters.enrichBios || job.mode === 'bio_keyword') && !job.dryRun && collected.size > 0 && !ctrl.cancelled) {
        const candidates = Array.from(collected.values())
          .filter((l) => !l.isBot && !l.isDeleted && (l.username || /^\d+$/.test(l.userId)))
          .slice(0, 100);
        for (const lead of candidates) {
          if (await waitWhilePaused(ctrl)) break;
          try {
            const peer = lead.username || lead.userId;
            const full = await client.invoke(new Api.users.GetFullUser({ id: peer }));
            const about = full.fullUser.about?.trim() || '';
            if (about) {
              lead.bio = about;
              enrichedCount++;
            }
            await sleep(jitterDelayMs(Math.max(300, delayMs)));
          } catch (bioErr) {
            if (parseTelegramFloodWaitSeconds(bioErr) || isFatalTelegramError(bioErr)) {
              const waitSec = parseTelegramFloodWaitSeconds(bioErr);
              if (waitSec) {
                const acc = getAccountById(accountId, false);
                if (acc) mapTelegramErrorToAccountState(acc, bioErr);
              }
              break;
            }
          }
        }
        if (job.mode === 'bio_keyword' && (job.filters.keywordQuery || '').trim()) {
          const terms = String(job.filters.keywordQuery || '')
            .split(/[,،\n]+/)
            .map((t) => t.trim())
            .filter(Boolean);
          for (const [k, lead] of Array.from(collected.entries())) {
            const bioText = (lead.bio || '').toLowerCase();
            const matched = terms.some((t) => {
              if (job.filters.useRegex) {
                try {
                  return t.length <= 160 && new RegExp(t, 'i').test(lead.bio || '');
                } catch {
                  return false;
                }
              }
              return bioText.includes(t.toLowerCase());
            });
            if (!matched) collected.delete(k);
          }
        }
      }
    } finally {
      if (job.autoLeave && joinedByRunner && !ctrl.cancelled) {
        if (entity instanceof Api.Channel) {
          try {
            await client.invoke(new Api.channels.LeaveChannel({ channel: entity }));
          } catch {
            // non-fatal
          }
        } else if (entity instanceof Api.Chat) {
          try {
            await client.invoke(new Api.messages.DeleteChatUser({ chatId: entity.id, userId: 'me' }));
          } catch {
            // non-fatal
          }
        }
      }
    }

    return Array.from(collected.values());
  });

  return { leads: result, pageCapHit, enrichedCount };
}

export function startScrapeJobAsync(jobId: string, explicitWorkspaceId?: string): void {
  const wsId = explicitWorkspaceId || getCurrentWorkspaceId();
  const key = ctrlKey(wsId, jobId);
  if (activeControllers.has(key)) return;

  const initialJob = scraperRepo.getJobById(jobId, wsId);
  const ctrl: JobController = {
    paused: false,
    cancelled: false,
    liveFilters: { ...(initialJob?.filters || {}) },
  };
  activeControllers.set(key, ctrl);

  setTimeout(() => {
    runWithWorkspaceScope(wsId, async () => {
      const job = scraperRepo.getJobById(jobId, wsId);
      if (!job) {
        activeControllers.delete(key);
        return;
      }

      const settings = scraperRepo.getScraperSettings(wsId);
      const runningCount = scraperRepo.listJobs(50, wsId).filter((j) => j.status === 'running' && j.id !== jobId).length;
      if (runningCount >= settings.maxConcurrentJobs) {
        scraperRepo.updateJobProgress(jobId, {
          status: 'pending',
          errorMessage: `بانتظار توفر خانة توازي (الحد الأقصى ${settings.maxConcurrentJobs} مهام متزامنة).`,
        }, wsId);
        activeControllers.delete(key);
        return;
      }

      const eligibleAccounts = job.accountIds.filter((id) => isAccountEligibleForAutomation(id, true).ok);
      if (eligibleAccounts.length === 0) {
        const firstReason = job.accountIds.length > 0
          ? (isAccountEligibleForAutomation(job.accountIds[0], true).reasonAr || 'الحساب غير مؤهل.')
          : 'لا يوجد حساب متصل محدد لهذه المهمة.';
        scraperRepo.updateJobProgress(jobId, {
          status: 'failed',
          errorMessage: `لا توجد حسابات مؤهلة للتشغيل الآمن: ${firstReason}`,
          finishedAt: new Date().toISOString(),
        }, wsId);
        activeControllers.delete(key);
        return;
      }

      const targets = job.mode === 'my_dialogs' ? ['my_dialogs'] : job.targets.map((t) => t.trim()).filter(Boolean);
      if (targets.length === 0) {
        scraperRepo.updateJobProgress(jobId, {
          status: 'failed',
          errorMessage: 'لا توجد أهداف (روابط أو معرفات مجموعات) محددة للمهمة.',
          finishedAt: new Date().toISOString(),
        }, wsId);
        activeControllers.delete(key);
        return;
      }

      let dbId = job.targetDbId;
      if (!job.dryRun && !dbId && job.targetDbName.trim()) {
        const created = scraperRepo.createDatabase({
          name: job.targetDbName.trim(),
          tags: job.tags,
          provenance: { jobId: job.id, mode: job.mode, targets, timeWindow: job.timeWindow, filters: job.filters },
        }, wsId);
        dbId = created.id;
        scraperRepo.updateJobProgress(jobId, { targetDbId: dbId }, wsId);
      }

      const checkpoint = parseCheckpoint(job.checkpointJson);
      const completedSet = new Set<string>(checkpoint.completedTargets);

      scraperRepo.updateJobProgress(jobId, {
        status: 'running',
        startedAt: job.startedAt || new Date().toISOString(),
        errorMessage: '',
      }, wsId);

      const existingIds = new Set(listLeads().map((l) => l.userId));
      const allRaw: AudienceLead[] = [];
      const targetUserSets: Array<Set<string>> = [];
      const suppressionRules = getUnifiedSuppressionRules();
      let errorCount = 0;
      let duplicatedCount = 0;
      let excludedCount = 0;
      let totalEnriched = job.enrichedCount ?? 0;
      let pageCapHit = false;
      const errors: string[] = [...checkpoint.errors];
      const unavailableAccounts = new Set<string>();

      for (let i = 0; i < targets.length; i++) {
        if (await waitWhilePaused(ctrl)) {
          scraperRepo.updateJobProgress(jobId, {
            status: 'cancelled',
            finishedAt: new Date().toISOString(),
            currentTarget: '',
            checkpointJson: JSON.stringify({ completedTargets: Array.from(completedSet), errors, collectedCount: allRaw.length }),
          }, wsId);
          activeControllers.delete(key);
          return;
        }
        const target = targets[i];
        if (job.mode !== 'common_members' && completedSet.has(target)) {
          continue;
        }

        const candidatePool = eligibleAccounts.filter((id) => !unavailableAccounts.has(id));
        if (candidatePool.length === 0) {
          errors.push('توقفت المهمة: جميع الحسابات المحددة أصبحت مقيّدة أو غير متاحة (FloodWait/PeerFlood/Session).');
          errorCount += targets.length - i;
          break;
        }
        const preferredAccId = candidatePool[i % candidatePool.length];
        scraperRepo.updateJobProgress(jobId, { currentTarget: target }, wsId);

        let success = false;
        let lastErr = '';
        const lockOwner = `scraper:${jobId}`;
        let activeAccId = '';

        if (tryAcquireAccountLock(preferredAccId, { owner: lockOwner, module: 'scraper' })) {
          activeAccId = preferredAccId;
        } else {
          const fallbackAcc = candidatePool.find(
            (candidate) => candidate !== preferredAccId && tryAcquireAccountLock(candidate, { owner: lockOwner, module: 'scraper' })
          );
          if (fallbackAcc) activeAccId = fallbackAcc;
        }

        if (!activeAccId) {
          growthRepo.appendAudit({
            actorAccountId: preferredAccId,
            destinationHandle: target,
            action: 'busy_lock_skip',
            outcome: 'skipped',
            detailsAr: `تخطٍ مؤقت للهدف ${target}: جميع الحسابات منشغلة بعملية أخرى (account_busy_lock).`,
          });
          errorCount++;
          errors.push(`${target}: الحسابات منشغلة بعملية أخرى`);
          scraperRepo.updateJobProgress(jobId, { collectedCount: allRaw.length, errorCount, pageCapHit }, wsId);
          continue;
        }

        const jobFetchDelayMs =
          job.filters.fetchDelayMs !== undefined && Number.isFinite(Number(job.filters.fetchDelayMs))
            ? Math.max(100, Math.min(10000, Math.round(Number(job.filters.fetchDelayMs))))
            : settings.fetchDelayMs;
        const jobMaxRetries =
          job.filters.maxRetries !== undefined && Number.isFinite(Number(job.filters.maxRetries))
            ? Math.max(0, Math.min(5, Math.round(Number(job.filters.maxRetries))))
            : settings.maxRetries;

        try {
          for (let attempt = 0; attempt <= jobMaxRetries; attempt++) {
            try {
              const res = await extractFromSingleTarget({
                accountId: activeAccId,
                target,
                job,
                ctrl,
                delayMs: jobFetchDelayMs,
                maxLimit: job.targetLimit,
                dbId,
              });
              if (res.pageCapHit) pageCapHit = true;
              totalEnriched += res.enrichedCount;
              if (job.mode === 'common_members') {
                targetUserSets.push(new Set(res.leads.map((l) => l.userId)));
              }
              allRaw.push(...res.leads);
              completedSet.add(target);
              success = true;
              break;
            } catch (err) {
              const floodWaitSec = parseTelegramFloodWaitSeconds(err);
              const accRow = getAccountById(activeAccId, false);
              if (floodWaitSec !== null) {
                lastErr = `FloodWait (${floodWaitSec}ث) — تم إيقاف استخدام الحساب مؤقتاً لحمايته`;
                if (accRow) mapTelegramErrorToAccountState(accRow, err);
                unavailableAccounts.add(activeAccId);
                break; // Do NOT blindly hammer during FloodWait!
              }
              if (isFatalTelegramError(err)) {
                lastErr = err instanceof Error ? err.message : 'خطأ حرج في الحساب/الجلسة';
                if (accRow) mapTelegramErrorToAccountState(accRow, err);
                unavailableAccounts.add(activeAccId);
                break; // Stop immediately on PeerFlood / Session Revoked / Banned
              }
              lastErr = err instanceof Error ? err.message : 'فشل سحب الهدف';
              if (attempt < jobMaxRetries) {
                await sleep(jitterDelayMs(1500 * (attempt + 1)));
              }
            }
          }
        } finally {
          releaseAccountLock(activeAccId, lockOwner);
        }

        if (!success) {
          errorCount++;
          errors.push(`${target}: ${lastErr}`);
        }
        scraperRepo.updateJobProgress(jobId, {
          collectedCount: allRaw.length,
          errorCount,
          enrichedCount: totalEnriched,
          pageCapHit,
          checkpointJson: JSON.stringify({
            completedTargets: Array.from(completedSet),
            errors: errors.slice(-20),
            collectedCount: allRaw.length,
          }),
        }, wsId);

        const stopLimit =
          job.filters.maxErrorsStopLimit !== undefined && Number.isFinite(Number(job.filters.maxErrorsStopLimit))
            ? Math.max(1, Math.min(100, Math.round(Number(job.filters.maxErrorsStopLimit))))
            : 0;
        if (stopLimit > 0 && errorCount >= stopLimit) {
          errors.push(`توقفت المهمة تلقائياً بعد بلوغ حد الأخطاء (${stopLimit}).`);
          break;
        }
      }

      // Check cancellation BEFORE saving or overwriting status
      if (ctrl.cancelled) {
        scraperRepo.updateJobProgress(jobId, {
          status: 'cancelled',
          currentTarget: '',
          enrichedCount: totalEnriched,
          finishedAt: new Date().toISOString(),
          errorMessage: errors.slice(0, 3).join(' | '),
          checkpointJson: JSON.stringify({ completedTargets: Array.from(completedSet), errors: errors.slice(-20), collectedCount: allRaw.length }),
        }, wsId);
        activeControllers.delete(key);
        return;
      }

      // Strict common_members intersection (never silently return a single source!)
      let candidateList = allRaw;
      if (job.mode === 'common_members') {
        if (targetUserSets.length < 2 || errorCount > 0) {
          scraperRepo.updateJobProgress(jobId, {
            status: 'failed',
            collectedCount: 0,
            errorCount: Math.max(1, errorCount),
            currentTarget: '',
            errorMessage: 'فشل وضع الأعضاء المشتركين: يلزم نجاح سحب هدفين على الأقل لحساب التقاطع الدقيق دون بيانات مضللة.',
            finishedAt: new Date().toISOString(),
          }, wsId);
          activeControllers.delete(key);
          return;
        }
        const commonIds = new Set<string>(
          Array.from(targetUserSets[0]).filter((id) => targetUserSets.every((s) => s.has(id)))
        );
        const dedupCommon = new Map<string, AudienceLead>();
        for (const l of allRaw) {
          if (commonIds.has(l.userId) && !dedupCommon.has(l.userId)) dedupCommon.set(l.userId, l);
        }
        candidateList = Array.from(dedupCommon.values());
      } else {
        const uniq = new Map<string, AudienceLead>();
        for (const l of allRaw) {
          const cKey = buildCanonicalLeadKey(l);
          const prev = uniq.get(cKey);
          if (prev || existingIds.has(l.userId)) duplicatedCount++;
          if (prev) uniq.set(cKey, mergeLeadRecords(prev, l));
          else uniq.set(cKey, l);
        }
        candidateList = Array.from(uniq.values());
      }

      const previewSummary = buildPreviewSummary(candidateList);
      const effectiveBatchFilter = (l: AudienceLead): boolean => {
        if (isLeadSuppressed(l, suppressionRules)) return false;
        const perUrl = ctrl.liveFilters.perUrlFilters?.[l.sourceGroup];
        const merged = perUrl ? { ...ctrl.liveFilters, ...perUrl } : ctrl.liveFilters;
        return passesScrapeOptions(l, merged);
      };
      const filteredLeads = job.dryRun ? candidateList : candidateList.filter(effectiveBatchFilter);
      const finalLeads = sortScrapedLeads(filteredLeads, job.sortOrder || 'default');
      excludedCount = job.dryRun ? 0 : Math.max(0, candidateList.length - finalLeads.length);

      let savedExportId: string | null = null;
      if (!job.dryRun && finalLeads.length > 0) {
        upsertLeads(finalLeads, wsId);
        incrementDailyStat('scrapes', finalLeads.length);

        const safeName = job.name.replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 40) || job.id;
        const exportFmt = job.exportFormat || settings.defaultExportFormat || 'csv';
        const delim = settings.defaultCsvDelimiter || ',';
        const bom = settings.defaultIncludeBom !== false;
        const links = settings.defaultIncludeLinks !== false;

        if (job.outputMode === 'separate_files') {
          const bySource = new Map<string, AudienceLead[]>();
          for (const l of finalLeads) {
            const k = l.sourceGroup || 'unknown';
            if (!bySource.has(k)) bySource.set(k, []);
            bySource.get(k)!.push(l);
          }
          for (const [src, list] of bySource.entries()) {
            const art = buildExportArtifact(list, exportFmt, `${job.name} — ${src}`, `${safeName}-${src}`, delim, bom, links);
            const exp = scraperRepo.createExportRecord({
              name: `${job.name} — ${src}`,
              filename: art.filename,
              format: art.format,
              sourceJobId: job.id,
              sourceDbId: dbId,
              leadCount: list.length,
              contentText: art.contentText,
              contentEncoding: art.contentEncoding,
            }, wsId);
            if (!savedExportId) savedExportId = exp.id;
          }
        } else if (job.outputMode === 'merge_per_type') {
          const byRole = new Map<string, AudienceLead[]>();
          for (const l of finalLeads) {
            const k = l.role || 'member';
            if (!byRole.has(k)) byRole.set(k, []);
            byRole.get(k)!.push(l);
          }
          for (const [role, list] of byRole.entries()) {
            const art = buildExportArtifact(list, exportFmt, `${job.name} — ${role}`, `${safeName}-${role}`, delim, bom, links);
            const exp = scraperRepo.createExportRecord({
              name: `${job.name} — ${role}`,
              filename: art.filename,
              format: art.format,
              sourceJobId: job.id,
              sourceDbId: dbId,
              leadCount: list.length,
              contentText: art.contentText,
              contentEncoding: art.contentEncoding,
            }, wsId);
            if (!savedExportId) savedExportId = exp.id;
          }
        } else {
          const art = buildExportArtifact(finalLeads, exportFmt, job.name, safeName, delim, bom, links);
          const exp = scraperRepo.createExportRecord({
            name: job.name,
            filename: art.filename,
            format: art.format,
            sourceJobId: job.id,
            sourceDbId: dbId,
            leadCount: finalLeads.length,
            contentText: art.contentText,
            contentEncoding: art.contentEncoding,
          }, wsId);
          savedExportId = exp.id;
        }
      }

      const finalStatus: ScrapeJobRecord['status'] =
        errorCount >= targets.length
          ? 'failed'
          : errorCount > 0
          ? 'partial'
          : 'completed';

      scraperRepo.updateJobProgress(jobId, {
        status: finalStatus,
        collectedCount: finalLeads.length,
        excludedCount,
        duplicatedCount,
        errorCount,
        enrichedCount: totalEnriched,
        currentTarget: '',
        pageCapHit,
        previewSummary,
        exportId: savedExportId,
        errorMessage: errors.slice(0, 3).join(' | '),
        finishedAt: new Date().toISOString(),
        checkpointJson: JSON.stringify({
          completedTargets: Array.from(completedSet),
          errors: errors.slice(-20),
          collectedCount: finalLeads.length,
        }),
      }, wsId);

      appendLogEntry(
        'System',
        job.accountIds[0] || 'scraper',
        job.dryRun
          ? `تشغيل تجريبي (${job.name}): تم فحص ${candidateList.length} سجل دون حفظ`
          : `مهمة جمع (${job.name}): ${finalStatus} — تم حفظ ${finalLeads.length} سجل${totalEnriched > 0 ? ` وإثراء ${totalEnriched} بايو` : ''}`,
        finalStatus === 'failed' ? 'critical' : finalStatus === 'partial' ? 'warning' : 'success'
      );

      activeControllers.delete(key);
    });
  }, 50);
}

export function pauseScrapeJob(jobId: string, explicitWorkspaceId?: string): boolean {
  const wsId = explicitWorkspaceId || getCurrentWorkspaceId();
  const ctrl = activeControllers.get(ctrlKey(wsId, jobId));
  if (ctrl) ctrl.paused = true;
  scraperRepo.updateJobProgress(jobId, { status: 'paused' }, wsId);
  return true;
}

export function resumeScrapeJob(jobId: string, explicitWorkspaceId?: string): boolean {
  const wsId = explicitWorkspaceId || getCurrentWorkspaceId();
  const ctrl = activeControllers.get(ctrlKey(wsId, jobId));
  if (ctrl) {
    ctrl.paused = false;
    scraperRepo.updateJobProgress(jobId, { status: 'running' }, wsId);
    return true;
  }
  const job = scraperRepo.getJobById(jobId, wsId);
  if (job && (job.status === 'paused' || job.status === 'pending' || job.status === 'failed' || job.status === 'partial')) {
    startScrapeJobAsync(jobId, wsId);
    return true;
  }
  return false;
}

export function cancelScrapeJob(jobId: string, explicitWorkspaceId?: string): boolean {
  const wsId = explicitWorkspaceId || getCurrentWorkspaceId();
  const ctrl = activeControllers.get(ctrlKey(wsId, jobId));
  if (ctrl) ctrl.cancelled = true;
  scraperRepo.updateJobProgress(jobId, { status: 'cancelled', finishedAt: new Date().toISOString() }, wsId);
  return true;
}

export function updateLiveJobFilters(
  jobId: string,
  filtersPatch: Partial<ScrapeExtractOptions>,
  explicitWorkspaceId?: string
): ScrapeJobRecord | null {
  const wsId = explicitWorkspaceId || getCurrentWorkspaceId();
  const updated = scraperRepo.updateJobFilters(jobId, filtersPatch, wsId);
  const ctrl = activeControllers.get(ctrlKey(wsId, jobId));
  if (ctrl && updated) {
    ctrl.liveFilters = { ...updated.filters };
  }
  return updated;
}

export function recoverStaleJobsOnBoot(): number {
  return scraperRepo.recoverStaleRunningJobs();
}

export async function syncPublishableTargetsForAccount(accountId: string) {
  const elig = isAccountEligibleForAutomation(accountId, true);
  if (!elig.ok) throw new Error(elig.reasonAr || 'الحساب غير مؤهل لمزامنة الأهداف.');
  const lockOwner = `sync-targets:${Date.now()}`;
  if (!tryAcquireAccountLock(accountId, { owner: lockOwner, module: 'scraper' })) {
    throw new Error('الحساب منشغل حالياً بعملية أخرى — حاول بعد لحظات.');
  }
  try {
    return await withAccountClient(accountId, async (client, account) => {
      const dialogs = await client.getDialogs({ limit: 80 });
      const items: Array<{
        chatId: string;
        title: string;
        username: string;
        chatType: 'channel' | 'supergroup' | 'group';
        canPost: boolean;
        membersCount: number;
      }> = [];
      for (const d of dialogs) {
        if (d.entity instanceof Api.Channel) {
          const canPost = Boolean(
            d.entity.creator ||
              d.entity.adminRights?.postMessages ||
              (!d.entity.broadcast && !d.entity.defaultBannedRights?.sendMessages)
          );
          if (!canPost) continue;
          items.push({
            chatId: `-100${d.entity.id.toString()}`,
            title: d.entity.title || 'قناة/مجموعة',
            username: d.entity.username ? `@${d.entity.username}` : '',
            chatType: d.entity.broadcast ? 'channel' : 'supergroup',
            canPost,
            membersCount: typeof d.entity.participantsCount === 'number' ? d.entity.participantsCount : 0,
          });
        } else if (d.entity instanceof Api.Chat && !d.entity.deactivated && !d.entity.left) {
          items.push({
            chatId: `-${d.entity.id.toString()}`,
            title: d.entity.title || 'مجموعة',
            username: '',
            chatType: 'group',
            canPost: true,
            membersCount: typeof d.entity.participantsCount === 'number' ? d.entity.participantsCount : 0,
          });
        }
      }
      scraperRepo.upsertTargets(accountId, items);
      appendLogEntry('System', account.phone, `تم تحديث ${items.length} هدف قابل للنشر`, 'info');
      return items;
    });
  } finally {
    releaseAccountLock(accountId, lockOwner);
  }
}

async function runCustomApiPhoneCheck(
  apiUrl: string,
  apiKey: string,
  phones: string[]
): Promise<PhoneCheckRunSummary['results']> {
  const urlCheck = validateExternalApiUrl(apiUrl);
  if (!urlCheck.ok || !urlCheck.normalizedUrl) {
    throw new Error(urlCheck.error || 'رابط مزوّد التحقق الخارجي غير صالح.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(urlCheck.normalizedUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ phones }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`فشل الاتصال بمزوّد فحص الأرقام الخارجي (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as {
      results?: Array<{ phone: string; registered?: boolean; status?: string; userId?: string; username?: string; displayName?: string }>;
    };
    const byPhone = new Map(
      (Array.isArray(data.results) ? data.results : []).map((r) => [String(r.phone || '').replace(/\s+/g, ''), r])
    );
    return phones.map((phone) => {
      const hit = byPhone.get(phone.replace(/\s+/g, ''));
      if (!hit) {
        return { phone, status: 'unavailable' as const, registered: false, userId: '—', username: '', displayName: '' };
      }
      const registered = Boolean(hit.registered || hit.status === 'registered');
      return {
        phone,
        status: registered ? ('registered' as const) : hit.status === 'invalid' ? ('invalid' as const) : ('unregistered' as const),
        registered,
        userId: hit.userId ? String(hit.userId) : '—',
        username: hit.username ? String(hit.username) : '',
        displayName: hit.displayName ? String(hit.displayName) : '',
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function runChunkedPhoneCheckWithHistory(
  accountId: string,
  rawPhones: string[],
  sourceLabel = 'manual'
): Promise<PhoneCheckRunSummary> {
  const uniqueRaw = Array.from(new Set(rawPhones.map((p) => p.trim()).filter(Boolean))).slice(0, 500);
  const results: PhoneCheckRunSummary['results'] = [];
  const validPhones: string[] = [];

  for (const phone of uniqueRaw) {
    if (classifyPhoneSyntax(phone) === 'invalid') {
      results.push({ phone, status: 'invalid', registered: false, userId: '—', username: '', displayName: '' });
    } else {
      validPhones.push(phone);
    }
  }

  let errorCount = 0;
  const runtimeCfg = scraperRepo.getPhoneVerifyRuntimeConfig();

  if (validPhones.length > 0 && runtimeCfg.provider === 'custom_api' && runtimeCfg.apiUrl.trim()) {
    try {
      const extResults = await runCustomApiPhoneCheck(runtimeCfg.apiUrl, runtimeCfg.apiKey, validPhones);
      results.push(...extResults);
      appendLogEntry('System', 'custom_api', `فحص ${uniqueRaw.length} رقم هاتف عبر مزوّد خارجي`, 'success');
    } catch (err) {
      errorCount += validPhones.length;
      for (const p of validPhones) {
        results.push({ phone: p, status: 'error', registered: false, userId: '—', username: '', displayName: '' });
      }
      appendLogEntry('System', 'custom_api', err instanceof Error ? err.message : 'فشل مزوّد التحقق الخارجي', 'critical');
    }
  } else if (validPhones.length > 0) {
    const elig = isAccountEligibleForAutomation(accountId, true);
    if (!elig.ok) {
      throw new Error(elig.reasonAr || 'الحساب غير مؤهل لفحص أرقام الهواتف.');
    }
    const lockOwner = `phone-check:${Date.now()}`;
    if (!tryAcquireAccountLock(accountId, { owner: lockOwner, module: 'scraper' })) {
      throw new Error('الحساب منشغل حالياً بعملية أخرى — انتظر ثم أعد المحاولة.');
    }
    try {
      await withAccountClient(accountId, async (client, account) => {
        const found = new Map<string, { userId: string; username: string; displayName: string }>();
        const cleanup: Api.User[] = [];
        try {
          for (let offset = 0; offset < validPhones.length; offset += 25) {
            const slice = validPhones.slice(offset, offset + 25);
            const contacts = slice.map(
              (phone, idx) =>
                new Api.InputPhoneContact({
                  clientId: (offset + idx + 1) as unknown as Api.long,
                  phone: phone.startsWith('+') ? phone : `+${phone}`,
                  firstName: `Chk${offset + idx + 1}`,
                  lastName: '',
                })
            );
            try {
              const imported = await client.invoke(new Api.contacts.ImportContacts({ contacts }));
              for (const u of imported.users) {
                if (u instanceof Api.User) {
                  cleanup.push(u);
                  if (u.phone) {
                    found.set(`+${u.phone}`, {
                      userId: u.id.toString(),
                      username: u.username ? `@${u.username}` : '',
                      displayName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || `+${u.phone}`,
                    });
                  }
                }
              }
            } catch (sliceErr) {
              const waitSec = parseTelegramFloodWaitSeconds(sliceErr);
              const accRow = getAccountById(accountId, false);
              if (waitSec !== null || isFatalTelegramError(sliceErr)) {
                if (accRow) mapTelegramErrorToAccountState(accRow, sliceErr);
                // Mark this slice and ALL remaining slices as unavailable & stop immediately!
                for (let rem = offset; rem < validPhones.length; rem++) {
                  errorCount++;
                  results.push({ phone: validPhones[rem], status: 'unavailable', registered: false, userId: '—', username: '', displayName: '' });
                }
                break;
              }
              errorCount += slice.length;
              for (const p of slice) {
                results.push({ phone: p, status: 'unavailable', registered: false, userId: '—', username: '', displayName: '' });
              }
              continue;
            }
            for (const p of slice) {
              const norm = (p.startsWith('+') ? p : `+${p}`).replace(/\s+/g, '');
              const hit = found.get(norm);
              results.push(
                hit
                  ? { phone: p, status: 'registered', registered: true, ...hit }
                  : { phone: p, status: 'unregistered', registered: false, userId: '—', username: '', displayName: '' }
              );
            }
            if (offset + 25 < validPhones.length) await sleep(jitterDelayMs(1000, 0.35));
          }
        } finally {
          // ALWAYS delete ALL imported contacts in chunks of 100 (never leave 400 strangers!)
          if (cleanup.length > 0) {
            for (let cOff = 0; cOff < cleanup.length; cOff += 100) {
              const chunk = cleanup.slice(cOff, cOff + 100);
              try {
                await client.invoke(new Api.contacts.DeleteContacts({ id: chunk }));
              } catch {
                appendLogEntry('System', account.phone, `تعذر حذف دفعة جهات اتصال مؤقتة (${chunk.length}) بعد الفحص`, 'warning');
              }
              if (cOff + 100 < cleanup.length) await sleep(350);
            }
          }
        }
        appendLogEntry('System', account.phone, `فحص موسّع لـ ${uniqueRaw.length} رقم هاتف (مسجّل: ${found.size} · تنظيف ${cleanup.length} جهة اتصال)`, 'success');
      });
    } catch {
      for (const p of validPhones) {
        if (!results.some((r) => r.phone === p)) {
          errorCount++;
          results.push({ phone: p, status: 'error', registered: false, userId: '—', username: '', displayName: '' });
        }
      }
    } finally {
      releaseAccountLock(accountId, lockOwner);
    }
  }

  const registeredCount = results.filter((r) => r.status === 'registered').length;
  const unregisteredCount = results.filter((r) => r.status === 'unregistered').length;
  const invalidCount = results.filter((r) => r.status === 'invalid').length;
  const unavailableCount = results.filter((r) => r.status === 'unavailable').length;

  return scraperRepo.recordPhoneCheckRun({
    accountId,
    sourceLabel,
    totalCount: results.length,
    registeredCount,
    unregisteredCount,
    invalidCount,
    unavailableCount,
    errorCount,
    results,
  });
}
