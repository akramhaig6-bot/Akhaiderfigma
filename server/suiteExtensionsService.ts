import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Api } from 'telegram';
import { CustomFile } from 'telegram/client/uploads';
import {
  appendLogEntry,
  getAccountById,
  opsRepo,
  scraperRepo,
  suiteExtRepo,
  upsertLeads,
} from './db';
import { postJsonPinned, validateAndResolvePublicHost } from './netTools';
import { withAccountClient } from './telegramService';
import { withAccountBusyLock, type AccountBusyLockInfo } from './accountBusyLock';

async function runWithAccountLockOrThrow<T>(
  accountId: string,
  owner: string,
  module: AccountBusyLockInfo['module'] | 'publishing',
  fn: () => Promise<T>
): Promise<T> {
  const safeModule: AccountBusyLockInfo['module'] = module === 'publishing' ? 'other' : module;
  const outcome = await withAccountBusyLock(accountId, { owner, module: safeModule }, fn);
  if (!outcome.acquired) {
    throw new Error(`الحساب مشغول حالياً بعملية أخرى (${outcome.lock?.owner || 'task'}). حاول بعد قليل.`);
  }
  return outcome.result;
}
import { normalizeTelegramHandle } from '../src/engine/omniLogic';
import {
  matchKeywordMonitor,
  parseGroupScenarioScript,
  transformClonedText,
} from '../src/engine/suiteExtensionsLogic';

const MEDIA_DIR = path.resolve(process.cwd(), 'data', 'suite_media');
const ALLOWED_MEDIA_MIMES: Record<string, string> = {
  'audio/ogg': '.ogg',
  'audio/opus': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};
const MAX_MEDIA_BYTES = 18 * 1024 * 1024; // 18MB

function resolveConfinedMediaPath(storageKey: string): string {
  const safeKey = path.basename(storageKey);
  if (!/^[a-zA-Z0-9._-]+$/.test(safeKey)) {
    throw new Error('معرف ملف الوسائط غير صالح.');
  }
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const resolved = path.resolve(MEDIA_DIR, safeKey);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    throw new Error('مسار ملف الوسائط خارج المجلد الآمن.');
  }
  return resolved;
}

function getErrText(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { errorMessage?: string; message?: string };
    return String(e.errorMessage || e.message || err);
  }
  return String(err ?? 'Unknown error');
}

// ============================================================
// 1. MULTI-ACCOUNT GROUP SCENARIO RUNNER ([#sec], [&], [%], [@])
// ============================================================

export async function runGroupScenarioLive(
  scenarioId: string,
  options?: { dryRun?: boolean; maxSteps?: number }
) {
  const scenario = suiteExtRepo.getScenarioById(scenarioId);
  if (!scenario) throw new Error('السيناريو غير موجود.');
  if (scenario.accountIds.length === 0) {
    throw new Error('اختر حساباً واحداً على الأقل لتشغيل السيناريو.');
  }
  const steps = parseGroupScenarioScript(
    scenario.scriptText,
    scenario.accountIds,
    scenario.defaultDelaySec,
    scenario.jitterPct
  );
  if (steps.length === 0) {
    throw new Error('نص السيناريو لا يحتوي أي خطوات صالحة.');
  }

  const limitedSteps = steps.slice(0, Math.max(1, Math.min(40, options?.maxSteps ?? steps.length)));

  if (options?.dryRun) {
    return {
      dryRun: true,
      steps: limitedSteps,
      estimatedTotalSec: limitedSteps.reduce((acc, s) => acc + s.delayAfterSec, 0),
    };
  }

  const target = normalizeTelegramHandle(scenario.targetChat);
  if (!target) throw new Error('معرف المجموعة الهدف غير صالح.');

  const logs: Array<{ step: number; accountId: string; text: string; ok: boolean; detail: string; at: string }> = [];
  const sentMsgIdByStep = new Map<number, number>();
  let sentCount = 0;
  let failedCount = 0;

  suiteExtRepo.updateScenarioStatus(scenarioId, 'running', new Date().toISOString());
  const runId = suiteExtRepo.recordScenarioRun({
    scenarioId,
    status: 'running',
    stepsTotal: limitedSteps.length,
    stepsSent: 0,
    stepsFailed: 0,
    logs: [],
  });

  let abortedReason = '';

  for (let i = 0; i < limitedSteps.length; i++) {
    const step = limitedSteps[i];
    const acc = getAccountById(step.accountId, false);
    if (!acc) {
      failedCount += 1;
      logs.push({
        step: step.stepNumber,
        accountId: step.accountId,
        text: step.text,
        ok: false,
        detail: 'الحساب غير موجود.',
        at: new Date().toISOString(),
      });
      continue;
    }

    const replyToMsgId = step.replyToStep ? sentMsgIdByStep.get(step.replyToStep) : undefined;
    try {
      const sentId = await runWithAccountLockOrThrow(step.accountId, 'group_scenario', 'warming', async () =>
        withAccountClient(step.accountId, async (client) => {
          const msg = await client.sendMessage(target, {
            message: step.text,
            replyTo: replyToMsgId,
          });
          if (scenario.reactionEmoji && msg?.id) {
            try {
              const peer = await client.getInputEntity(target);
              await client.invoke(
                new Api.messages.SendReaction({
                  peer,
                  msgId: msg.id,
                  reaction: [new Api.ReactionEmoji({ emoticon: scenario.reactionEmoji })],
                })
              );
            } catch {
              // reaction is best-effort
            }
          }
          return Number(msg?.id || 0);
        })
      );
      if (sentId > 0) sentMsgIdByStep.set(step.stepNumber, sentId);
      sentCount += 1;
      logs.push({
        step: step.stepNumber,
        accountId: step.accountId,
        text: step.text,
        ok: true,
        detail: replyToMsgId ? `تم الإرسال كرد على #${replyToMsgId}` : `تم الإرسال (#${sentId})`,
        at: new Date().toISOString(),
      });
    } catch (err) {
      const errText = getErrText(err);
      failedCount += 1;
      logs.push({
        step: step.stepNumber,
        accountId: step.accountId,
        text: step.text,
        ok: false,
        detail: errText.slice(0, 180),
        at: new Date().toISOString(),
      });
      if (/FLOOD_WAIT|PEER_FLOOD|AUTH_KEY_UNREGISTERED|SESSION_REVOKED/i.test(errText)) {
        abortedReason = errText.slice(0, 160);
        break;
      }
    }

    suiteExtRepo.recordScenarioRun({
      id: runId,
      scenarioId,
      status: 'running',
      stepsTotal: limitedSteps.length,
      stepsSent: sentCount,
      stepsFailed: failedCount,
      logs,
    });

    if (i < limitedSteps.length - 1) {
      // Cap synchronous in-request wait to avoid HTTP timeout while respecting short delays
      const waitMs = Math.min(step.delayAfterSec * 1000, 12000);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  const finalStatus = abortedReason ? 'paused_limit' : failedCount === limitedSteps.length ? 'failed' : 'completed';
  suiteExtRepo.updateScenarioStatus(scenarioId, finalStatus, new Date().toISOString());
  suiteExtRepo.recordScenarioRun({
    id: runId,
    scenarioId,
    status: finalStatus,
    stepsTotal: limitedSteps.length,
    stepsSent: sentCount,
    stepsFailed: failedCount,
    logs,
    finishedAt: new Date().toISOString(),
  });
  appendLogEntry(
    'System',
    scenario.name,
    `تشغيل سيناريو المجموعة (${finalStatus}): نجح ${sentCount}/${limitedSteps.length}`,
    abortedReason ? 'warning' : 'success'
  );
  return { runId, status: finalStatus, stepsTotal: limitedSteps.length, stepsSent: sentCount, stepsFailed: failedCount, abortedReason, logs };
}

// ============================================================
// 2. LIVE KEYWORD MONITOR & TRIGGER ENGINE
// ============================================================

async function sendSafeWebhook(webhookUrl: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const check = await validateAndResolvePublicHost(parsed.hostname);
    if (!check.safe || !check.address || !check.family) return false;
    const res = await postJsonPinned({
      url: parsed.toString(),
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
      timeoutMs: 5000,
      resolvedAddress: check.address,
      resolvedFamily: check.family,
    });
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

export async function pollKeywordMonitorLive(monitorId: string) {
  const monitor = suiteExtRepo.getMonitorById(monitorId);
  if (!monitor) throw new Error('قاعدة مراقبة الكلمات غير موجودة.');
  if (monitor.targetChats.length === 0) throw new Error('لا توجد مجموعات/قنوات محددة للمراقبة.');
  if (monitor.includeKeywords.length === 0) throw new Error('أضف كلمة مفتاحية واحدة على الأقل.');

  const cursors: Record<string, number> = { ...monitor.lastMessageIds };
  let addedHits = 0;
  let leadsSaved = 0;
  let webhooksSent = 0;
  const errors: string[] = [];

  await runWithAccountLockOrThrow(monitor.accountId, 'keyword_monitor', 'scraper', async () =>
    withAccountClient(monitor.accountId, async (client) => {
      for (const rawChat of monitor.targetChats.slice(0, 15)) {
        const handle = normalizeTelegramHandle(rawChat);
        if (!handle) continue;
        try {
          const prevMinId = Number(cursors[handle] || 0);
          const msgs = await client.getMessages(handle, {
            limit: prevMinId > 0 ? 40 : 25,
            minId: prevMinId > 0 ? prevMinId : undefined,
          });
          let maxId = prevMinId;
          for (const msg of msgs) {
            const mId = Number(msg.id || 0);
            if (mId > maxId) maxId = mId;
            const text = String(msg.message || '').trim();
            if (!text) continue;
            const match = matchKeywordMonitor(text, monitor.includeKeywords, monitor.excludeKeywords, monitor.useRegex);
            if (!match.matched) continue;

            let senderId: string | null = null;
            let senderUsername: string | null = null;
            let senderName: string | null = null;
            try {
              const sender = await msg.getSender();
              if (sender && 'id' in sender) senderId = String(sender.id);
              if (sender && 'username' in sender && sender.username) senderUsername = `@${sender.username}`;
              if (sender && 'firstName' in sender) {
                senderName = [sender.firstName, 'lastName' in sender ? sender.lastName : ''].filter(Boolean).join(' ').trim() || null;
              }
            } catch {
              // ignore sender fetch issues
            }

            let leadSaved = false;
            if (monitor.saveToDbId && (senderId || senderUsername)) {
              try {
                upsertLeads([
                  {
                    id: `kw-${senderId || senderUsername}-${Date.now()}`,
                    userId: senderId || '',
                    username: senderUsername || '',
                    displayName: senderName || senderUsername || senderId || 'مستخدم',
                    firstName: senderName || '',
                    lastName: '',
                    bio: `مطابقة مراقب: ${match.matchedKeyword}`,
                    phone: '',
                    isBot: false,
                    isAdmin: false,
                    isDeleted: false,
                    isPremium: false,
                    hasPhoto: false,
                    lastSeen: 'online',
                    sourceGroup: handle,
                    dbId: monitor.saveToDbId,
                    tags: ['keyword_monitor', match.matchedKeyword],
                    aiScore: 70,
                    recentMessage: text.slice(0, 260),
                    notes: text.slice(0, 260),
                    messageCount: 1,
                    scrapedAt: new Date().toISOString(),
                    inDmFallbackQueue: false,
                  },
                ]);
                leadSaved = true;
                leadsSaved += 1;
              } catch {
                // lead save best-effort
              }
            }

            let webhookSent = false;
            if (monitor.webhookUrl) {
              webhookSent = await sendSafeWebhook(monitor.webhookUrl, {
                event: 'keyword_monitor_hit',
                monitorId: monitor.id,
                monitorName: monitor.name,
                chat: handle,
                messageId: mId,
                matchedKeyword: match.matchedKeyword,
                senderUsername,
                senderName,
                text: text.slice(0, 500),
                at: new Date().toISOString(),
              });
              if (webhookSent) webhooksSent += 1;
            }

            const inserted = suiteExtRepo.insertKeywordHit({
              monitorId: monitor.id,
              chatHandle: handle,
              messageId: mId,
              senderId,
              senderUsername,
              senderName,
              matchedKeyword: match.matchedKeyword,
              messageText: text,
              leadSaved,
              webhookSent,
            });
            if (inserted) {
              addedHits += 1;
              if (monitor.createAlert) {
                try {
                  opsRepo.createOperationalAlert({
                    severity: 'info',
                    category: 'keyword_monitor',
                    title: `مطابقة مراقب: ${monitor.name}`,
                    message: `مطابقة "${match.matchedKeyword}" في ${handle}: ${text.slice(0, 120)}`,
                    entityType: 'account',
                    entityId: monitor.accountId,
                  });
                } catch {
                  // alert table schema best-effort
                }
              }
            }
          }
          cursors[handle] = maxId;
        } catch (err) {
          errors.push(`${handle}: ${getErrText(err).slice(0, 100)}`);
        }
      }
    })
  );

  suiteExtRepo.updateMonitorState(monitorId, cursors, addedHits);
  return { addedHits, leadsSaved, webhooksSent, errors };
}

// ============================================================
// 3. BULK KEYWORD GROUP DISCOVERY & GEO NEARBY (GetLocated)
// ============================================================

export async function runBulkKeywordDiscovery(params: {
  accountId: string;
  keywords: string[];
  chatType?: 'all' | 'groups' | 'channels';
  minMembers?: number;
  maxMembers?: number;
  limitPerKeyword?: number;
}) {
  const cleanKeywords = params.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 15);
  if (cleanKeywords.length === 0) throw new Error('أدخل كلمة مفتاحية واحدة على الأقل للبحث.');
  const limit = Math.max(5, Math.min(50, params.limitPerKeyword ?? 20));
  const minM = Math.max(0, Number(params.minMembers ?? 0));
  const maxM = Number(params.maxMembers ?? 0);

  const seenIds = new Set<string>();
  const collected: Array<{
    discoveryType: 'keyword';
    queryLabel: string;
    chatId: string;
    title: string;
    username: string | null;
    participantsCount: number;
    isBroadcast: boolean;
    hasComments: boolean;
  }> = [];

  await runWithAccountLockOrThrow(params.accountId, 'bulk_discovery', 'scraper', async () =>
    withAccountClient(params.accountId, async (client) => {
      for (const kw of cleanKeywords) {
        const res = await client.invoke(new Api.contacts.Search({ q: kw, limit }));
        const chats = 'chats' in res && Array.isArray(res.chats) ? res.chats : [];
        for (const ch of chats) {
          if (!(ch instanceof Api.Channel) && !(ch instanceof Api.Chat)) continue;
          const chatId = String(ch.id);
          if (seenIds.has(chatId)) continue;
          const isBroadcast = ch instanceof Api.Channel ? Boolean(ch.broadcast) : false;
          if (params.chatType === 'groups' && isBroadcast) continue;
          if (params.chatType === 'channels' && !isBroadcast) continue;
          const participantsCount = Number('participantsCount' in ch ? ch.participantsCount || 0 : 0);
          if (minM > 0 && participantsCount < minM) continue;
          if (maxM > 0 && participantsCount > maxM) continue;

          seenIds.add(chatId);
          const username = 'username' in ch && ch.username ? `@${ch.username}` : null;
          collected.push({
            discoveryType: 'keyword',
            queryLabel: kw,
            chatId,
            title: String('title' in ch ? ch.title || username || chatId : chatId),
            username,
            participantsCount,
            isBroadcast,
            hasComments: ch instanceof Api.Channel ? Boolean(ch.hasLink) : false,
          });
        }
        await new Promise((r) => setTimeout(r, 450));
      }
    })
  );

  if (collected.length > 0) {
    suiteExtRepo.insertDiscoveredChats(collected);
  }
  return { totalFound: collected.length, items: collected };
}

export async function runGeoNearbyDiscovery(params: {
  accountId: string;
  lat: number;
  lng: number;
  accuracyRadius?: number;
  queryLabel?: string;
}) {
  if (!Number.isFinite(params.lat) || params.lat < -90 || params.lat > 90) {
    throw new Error('خط العرض (Latitude) يجب أن يكون بين -90 و 90.');
  }
  if (!Number.isFinite(params.lng) || params.lng < -180 || params.lng > 180) {
    throw new Error('خط الطول (Longitude) يجب أن يكون بين -180 و 180.');
  }
  const radius = Math.max(500, Math.min(10000, Math.floor(params.accuracyRadius ?? 1000)));
  const label = params.queryLabel?.trim() || `${params.lat.toFixed(4)}, ${params.lng.toFixed(4)}`;

  try {
    const items = await runWithAccountLockOrThrow(params.accountId, 'geo_discovery', 'scraper', async () =>
      withAccountClient(params.accountId, async (client) => {
        const res = await client.invoke(
          new Api.contacts.GetLocated({
            geoPoint: new Api.InputGeoPoint({
              lat: params.lat,
              long: params.lng,
              accuracyRadius: radius,
            }),
          })
        );
        const out: Array<{
          discoveryType: 'geo';
          queryLabel: string;
          chatId: string;
          title: string;
          username: string | null;
          participantsCount: number;
          isBroadcast: boolean;
          hasComments: boolean;
          lat: number;
          lng: number;
        }> = [];
        const chats = 'chats' in res && Array.isArray(res.chats) ? res.chats : [];
        for (const ch of chats) {
          if (!(ch instanceof Api.Channel) && !(ch instanceof Api.Chat)) continue;
          const chatObj = ch as Api.Channel | Api.Chat;
          const username = 'username' in chatObj && chatObj.username ? `@${chatObj.username}` : null;
          const idStr = String(chatObj.id);
          out.push({
            discoveryType: 'geo',
            queryLabel: label,
            chatId: idStr,
            title: String(chatObj.title || username || idStr),
            username,
            participantsCount: Number('participantsCount' in chatObj ? chatObj.participantsCount || 0 : 0),
            isBroadcast: chatObj instanceof Api.Channel ? Boolean(chatObj.broadcast) : false,
            hasComments: false,
            lat: params.lat,
            lng: params.lng,
          });
        }
        return out;
      })
    );
    if (items.length > 0) {
      suiteExtRepo.insertDiscoveredChats(items);
    }
    return { restricted: false, totalFound: items.length, items };
  } catch (err) {
    const msg = getErrText(err);
    return {
      restricted: true,
      totalFound: 0,
      items: [],
      notice:
        'أفاد خادم تيليجرام بتقييد أو إيقاف ميزة Nearby / GetLocated لهذا الحساب أو المنطقة. يمكنك استخدام البحث الجماعي بالكلمات المفتاحية أو بحث الـ Bio كبديل فعّال.',
      technicalDetail: msg.slice(0, 180),
    };
  }
}

export function saveDiscoveredToScraperTargets(ids: string[]) {
  const all = suiteExtRepo.listDiscoveredChats(undefined, 400);
  const picked = all.filter((c) => ids.includes(c.id));
  if (picked.length > 0) {
    scraperRepo.upsertTargets(
      'discovered',
      picked.map((item) => ({
        chatId: item.chatId,
        title: item.title,
        username: item.username ?? '',
        chatType: item.isBroadcast ? 'channel' : 'supergroup',
        canPost: !item.isBroadcast,
        membersCount: item.participantsCount,
      }))
    );
  }
  const saved = picked.map((item) => item.id);
  suiteExtRepo.markDiscoveredSaved(saved);
  return { savedCount: saved.length };
}

// ============================================================
// 4. VOICE NOTES & ROUND VIDEO NOTES LIBRARY
// ============================================================

export function saveMediaTemplateFromBase64(input: {
  name: string;
  mediaType: 'voice' | 'video_note' | 'audio' | 'video';
  mimeType: string;
  fileName: string;
  base64Data: string;
  durationSec?: number;
  captionTemplate?: string;
}) {
  const mime = (input.mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_MEDIA_MIMES[mime];
  if (!ext) {
    throw new Error('صيغة الملف غير مدعومة (المسموح: OGG, OPUS, MP3, M4A, WAV, MP4, WebM, MOV).');
  }
  const cleanB64 = input.base64Data.includes(',') ? input.base64Data.split(',').pop() || '' : input.base64Data;
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length === 0) throw new Error('محتوى الملف فارغ.');
  if (buf.length > MAX_MEDIA_BYTES) throw new Error('حجم الملف يتجاوز الحد الأقصى (18MB).');

  const storageKey = `${crypto.randomUUID()}${ext}`;
  const filePath = resolveConfinedMediaPath(storageKey);
  fs.writeFileSync(filePath, buf);

  return suiteExtRepo.insertMediaTemplate({
    name: input.name,
    mediaType: input.mediaType,
    mimeType: mime,
    fileName: path.basename(input.fileName || `media${ext}`),
    storageKey,
    durationSec: input.durationSec,
    sizeBytes: buf.length,
    captionTemplate: input.captionTemplate,
  });
}

export function deleteMediaTemplateWithFile(id: string) {
  const tpl = suiteExtRepo.getMediaTemplateById(id);
  if (!tpl) return false;
  try {
    const filePath = resolveConfinedMediaPath(tpl.storageKey);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore unlink issues
  }
  suiteExtRepo.deleteMediaTemplate(id);
  return true;
}

export async function sendMediaTemplateLive(params: {
  accountId: string;
  templateId: string;
  targetPeer: string;
  caption?: string;
}) {
  const tpl = suiteExtRepo.getMediaTemplateById(params.templateId);
  if (!tpl) throw new Error('قالب الوسائط غير موجود.');
  const target = normalizeTelegramHandle(params.targetPeer);
  if (!target) throw new Error('حدد وجهة إرسال صالحة.');
  const filePath = resolveConfinedMediaPath(tpl.storageKey);
  if (!fs.existsSync(filePath)) throw new Error('ملف الوسائط غير موجود على الخادم.');
  const buf = fs.readFileSync(filePath);

  return runWithAccountLockOrThrow(params.accountId, 'media_send', 'dm', async () =>
    withAccountClient(params.accountId, async (client) => {
      const cf = new CustomFile(tpl.fileName, buf.length, filePath, buf);
      const isVoice = tpl.mediaType === 'voice';
      const isRound = tpl.mediaType === 'video_note';
      const attributes = isVoice
        ? [new Api.DocumentAttributeAudio({ duration: tpl.durationSec || 5, voice: true })]
        : isRound
        ? [new Api.DocumentAttributeVideo({ duration: tpl.durationSec || 5, w: 384, h: 384, roundMessage: true, supportsStreaming: true })]
        : undefined;

      const msg = await client.sendFile(target, {
        file: cf,
        caption: isRound || isVoice ? undefined : (params.caption ?? tpl.captionTemplate) || undefined,
        voiceNote: isVoice,
        videoNote: isRound,
        attributes,
      });
      return { ok: true, messageId: Number(msg?.id || 0), target, mediaType: tpl.mediaType };
    })
  );
}

// ============================================================
// 5. FULL CHANNEL CLONER & LIVE MIRRORING (Media + Transforms)
// ============================================================

export async function runClonerJobOnce(jobId: string) {
  const job = suiteExtRepo.getClonerJobById(jobId);
  if (!job) throw new Error('مهمة الاستنساخ غير موجودة.');
  const source = normalizeTelegramHandle(job.sourceChat);
  const dest = normalizeTelegramHandle(job.destChat);
  if (!source || !dest) throw new Error('حدد معرف القناة المصدر والوجهة بشكل صحيح.');

  let copied = 0;
  let skipped = 0;
  let maxMsgId = job.lastSourceMsgId;
  const notes: string[] = [];

  suiteExtRepo.updateClonerProgress(jobId, { status: 'running' });

  try {
    await runWithAccountLockOrThrow(job.accountId, 'full_cloner', 'publishing', async () =>
      withAccountClient(job.accountId, async (client) => {
        const msgs = await client.getMessages(source, {
          limit: job.batchLimit,
          minId: job.mode === 'live' && job.lastSourceMsgId > 0 ? job.lastSourceMsgId : undefined,
        });

        const ordered = [...msgs].reverse();
        for (const msg of ordered) {
          const srcId = Number(msg.id || 0);
          if (!srcId) continue;
          if (srcId > maxMsgId) maxMsgId = srcId;
          if (suiteExtRepo.hasClonedMsg(jobId, srcId)) {
            skipped += 1;
            continue;
          }

          if (job.respectNoForwards && msg.noforwards) {
            suiteExtRepo.recordClonedMsg(jobId, srcId, null, 'skipped_protected');
            skipped += 1;
            notes.push(`تخطي #${srcId} (محمي بـ noforwards)`);
            continue;
          }

          const transformed = transformClonedText(String(msg.message || ''), {
            linkReplaceFrom: job.linkReplaceFrom,
            linkReplaceTo: job.linkReplaceTo,
            stopWords: job.stopWords,
            regexReplaceFrom: job.regexReplaceFrom,
            regexReplaceTo: job.regexReplaceTo,
            footerText: job.footerText,
          });
          if (!transformed.allowed) {
            suiteExtRepo.recordClonedMsg(jobId, srcId, null, 'skipped_stopword');
            skipped += 1;
            notes.push(`تخطي #${srcId}: ${transformed.reason}`);
            continue;
          }

          let sentId: number | null = null;
          if (job.includeMedia && msg.media && !(msg.media instanceof Api.MessageMediaWebPage)) {
            try {
              const buffer = await client.downloadMedia(msg, {});
              if (Buffer.isBuffer(buffer) && buffer.length > 0 && buffer.length <= MAX_MEDIA_BYTES) {
                const fileName = `clone_${srcId}`;
                const cf = new CustomFile(fileName, buffer.length, fileName, buffer);
                const sent = await client.sendFile(dest, {
                  file: cf,
                  caption: transformed.text || undefined,
                });
                sentId = Number(sent?.id || 0) || null;
              } else if (transformed.text) {
                const sent = await client.sendMessage(dest, { message: transformed.text });
                sentId = Number(sent?.id || 0) || null;
              }
            } catch (mediaErr) {
              if (transformed.text) {
                const sent = await client.sendMessage(dest, { message: transformed.text });
                sentId = Number(sent?.id || 0) || null;
                notes.push(`نُسخ نص #${srcId} فقط (تعذر الوسائط: ${getErrText(mediaErr).slice(0, 60)})`);
              } else {
                suiteExtRepo.recordClonedMsg(jobId, srcId, null, 'skipped_media_error');
                skipped += 1;
                continue;
              }
            }
          } else if (transformed.text) {
            const sent = await client.sendMessage(dest, { message: transformed.text });
            sentId = Number(sent?.id || 0) || null;
          } else {
            suiteExtRepo.recordClonedMsg(jobId, srcId, null, 'skipped_empty');
            skipped += 1;
            continue;
          }

          suiteExtRepo.recordClonedMsg(jobId, srcId, sentId, 'copied');
          copied += 1;
          await new Promise((r) => setTimeout(r, 700));
        }
      })
    );

    suiteExtRepo.updateClonerProgress(jobId, {
      lastSourceMsgId: maxMsgId,
      copiedAdd: copied,
      skippedAdd: skipped,
      status: job.liveEnabled ? 'watching' : 'completed',
    });
    return { copied, skipped, lastSourceMsgId: maxMsgId, notes: notes.slice(0, 15) };
  } catch (err) {
    suiteExtRepo.updateClonerProgress(jobId, { status: 'error' });
    throw err;
  }
}

// ============================================================
// 6. FULL STORIES CLONER & ARCHIVE
// ============================================================

export async function runStoriesCopyLive(params: {
  accountId: string;
  sourcePeer: string;
  destPeer?: string;
  repostAsStory?: boolean;
  limit?: number;
}) {
  const source = normalizeTelegramHandle(params.sourcePeer);
  const dest = params.destPeer?.trim() ? normalizeTelegramHandle(params.destPeer) : '';
  if (!source) throw new Error('أدخل معرف الحساب أو القناة المصدر.');
  const maxStories = Math.max(1, Math.min(10, params.limit ?? 5));

  const results: Array<{ storyId: number; mediaType: string; caption: string; reposted: boolean; status: string; note: string }> = [];

  await runWithAccountLockOrThrow(params.accountId, 'stories_cloner', 'publishing', async () =>
    withAccountClient(params.accountId, async (client) => {
      const peer = await client.getInputEntity(source);
      const storiesRes = await client.invoke(new Api.stories.GetPeerStories({ peer }));
      const rawStories = storiesRes.stories?.stories ?? [];

      for (const st of rawStories.slice(0, maxStories)) {
        if (!(st instanceof Api.StoryItem)) continue;
        const caption = String(st.caption || '');
        const hasMedia = Boolean(st.media);
        const mediaType =
          st.media instanceof Api.MessageMediaPhoto
            ? 'photo'
            : st.media instanceof Api.MessageMediaDocument
            ? 'video'
            : 'none';

        let reposted = false;
        let status = 'archived';
        let note = 'تم الحفظ في أرشيف القصص';

        if (params.repostAsStory && hasMedia && st.media) {
          try {
            const buf = await client.downloadMedia(st.media, {});
            if (Buffer.isBuffer(buf) && buf.length > 0 && buf.length <= MAX_MEDIA_BYTES) {
              const ext = mediaType === 'photo' ? 'jpg' : 'mp4';
              const uploaded = await client.uploadFile({
                file: new CustomFile(`story_${st.id}.${ext}`, buf.length, `story_${st.id}.${ext}`, buf),
                workers: 1,
              });
              const inputMedia =
                mediaType === 'photo'
                  ? new Api.InputMediaUploadedPhoto({ file: uploaded })
                  : new Api.InputMediaUploadedDocument({
                      file: uploaded,
                      mimeType: 'video/mp4',
                      attributes: [new Api.DocumentAttributeVideo({ duration: 10, w: 720, h: 1280, supportsStreaming: true })],
                    });
              await client.invoke(
                new Api.stories.SendStory({
                  peer: new Api.InputPeerSelf(),
                  media: inputMedia,
                  caption: caption || undefined,
                  privacyRules: [new Api.InputPrivacyValueAllowAll()],
                })
              );
              reposted = true;
              status = 'reposted_story';
              note = 'أُعيد نشرها كقصة فعلية على الحساب';
            }
          } catch (stErr) {
            const errMsg = getErrText(stErr);
            status = 'archived_fallback';
            note = `تعذر النشر كقصة (قد يتطلب Premium/صلاحية): ${errMsg.slice(0, 90)}`;
            if (dest && caption) {
              await client.sendMessage(dest, { message: caption });
              note += ' — نُقل الوصف النصي للوجهة كبديل.';
            }
          }
        } else if (dest && caption) {
          await client.sendMessage(dest, { message: caption });
          reposted = true;
          status = 'forwarded_caption';
          note = 'نُقل وصف القصة للوجهة';
        }

        suiteExtRepo.insertStoryRecord({
          accountId: params.accountId,
          sourcePeer: source,
          storyId: Number(st.id),
          caption,
          mediaType,
          hasMedia,
          destPeer: dest || null,
          reposted,
          status,
          note,
        });
        results.push({ storyId: Number(st.id), mediaType, caption, reposted, status, note });
      }
    })
  );

  return { total: results.length, results };
}

// ============================================================
// 7. AUTOMATED INVITE VIA ADMIN HELPER WORKFLOW
// ============================================================

export async function scanAdminHelpersForDestination(params: {
  destChat: string;
  accountIds: string[];
}) {
  const dest = normalizeTelegramHandle(params.destChat);
  if (!dest) throw new Error('أدخل معرف المجموعة الهدف.');
  const report: Array<{
    accountId: string;
    phone: string;
    isCreator: boolean;
    canInviteUsers: boolean;
    status: string;
    error?: string;
  }> = [];

  for (const accId of params.accountIds.slice(0, 30)) {
    const acc = getAccountById(accId, false);
    if (!acc) continue;
    try {
      const check = await runWithAccountLockOrThrow(accId, 'admin_scan', 'adder', async () =>
        withAccountClient(accId, async (client) => {
          const entity = await client.getEntity(dest);
          if (entity instanceof Api.Channel) {
            const isCreator = Boolean(entity.creator);
            const canInviteUsers = Boolean(isCreator || entity.adminRights?.inviteUsers);
            return { isCreator, canInviteUsers };
          }
          if (entity instanceof Api.Chat) {
            const isCreator = Boolean(entity.creator);
            const canInviteUsers = Boolean(isCreator || !entity.defaultBannedRights?.inviteUsers);
            return { isCreator, canInviteUsers };
          }
          return { isCreator: false, canInviteUsers: false };
        })
      );
      const status = check.isCreator ? 'creator' : check.canInviteUsers ? 'helper_ready' : 'no_invite_right';
      suiteExtRepo.upsertAdminHelper({
        destChat: dest,
        accountId: accId,
        isCreator: check.isCreator,
        canInviteUsers: check.canInviteUsers,
        status,
      });
      report.push({ accountId: accId, phone: acc.phone, ...check, status });
    } catch (err) {
      const errText = getErrText(err).slice(0, 140);
      suiteExtRepo.upsertAdminHelper({
        destChat: dest,
        accountId: accId,
        isCreator: false,
        canInviteUsers: false,
        status: 'error',
        lastError: errText,
      });
      report.push({ accountId: accId, phone: acc.phone, isCreator: false, canInviteUsers: false, status: 'error', error: errText });
    }
  }
  return { destChat: dest, helpers: report };
}

export async function promoteHelperAdminLive(params: {
  primaryAccountId: string;
  destChat: string;
  helperUsernameOrPhone: string;
  helperAccountId?: string;
}) {
  const dest = normalizeTelegramHandle(params.destChat);
  if (!dest) throw new Error('معرف المجموعة الهدف غير صالح.');
  return runWithAccountLockOrThrow(params.primaryAccountId, 'promote_helper', 'adder', async () =>
    withAccountClient(params.primaryAccountId, async (client) => {
      const channel = await client.getInputEntity(dest);
      const user = await client.getInputEntity(params.helperUsernameOrPhone.trim());
      await client.invoke(
        new Api.channels.EditAdmin({
          channel,
          userId: user,
          adminRights: new Api.ChatAdminRights({
            inviteUsers: true,
            addAdmins: false,
            banUsers: false,
            changeInfo: false,
            deleteMessages: false,
            editMessages: false,
            postMessages: false,
            pinMessages: false,
            anonymous: false,
          }),
          rank: 'Helper',
        })
      );
      if (params.helperAccountId) {
        suiteExtRepo.upsertAdminHelper({
          destChat: dest,
          accountId: params.helperAccountId,
          isCreator: false,
          canInviteUsers: true,
          status: 'helper_ready',
        });
      }
      return { ok: true, destChat: dest };
    })
  );
}

export async function runAdminAwareInviteBatch(params: {
  destChat: string;
  usernames: string[];
  helperAccountIds: string[];
  fallbackAccountIds?: string[];
  delaySec?: number;
}) {
  const dest = normalizeTelegramHandle(params.destChat);
  if (!dest) throw new Error('حدد المجموعة الهدف.');
  const targets = params.usernames.map((u) => u.trim()).filter(Boolean).slice(0, 60);
  if (targets.length === 0) throw new Error('أضف معرف مستخدم واحد على الأقل.');
  const helpers = [...params.helperAccountIds];
  const fallbacks = [...(params.fallbackAccountIds ?? [])];
  if (helpers.length === 0 && fallbacks.length === 0) {
    throw new Error('اختر حساباً مشرفاً أو حساباً احتياطياً واحداً على الأقل.');
  }

  const delayMs = Math.max(2000, Math.min(120000, (params.delaySec ?? 6) * 1000));
  const pool = [...helpers, ...fallbacks.filter((id) => !helpers.includes(id))];
  const blocked = new Set<string>();
  const outcomes: Array<{ target: string; accountId: string; mode: 'admin' | 'fallback'; ok: boolean; detail: string }> = [];
  let cursor = 0;

  for (let i = 0; i < targets.length; i++) {
    const rawTarget = targets[i];
    let chosenId = '';
    for (let attempt = 0; attempt < pool.length; attempt++) {
      const id = pool[(cursor + attempt) % pool.length];
      if (!blocked.has(id)) {
        chosenId = id;
        cursor = (cursor + attempt + 1) % pool.length;
        break;
      }
    }
    if (!chosenId) break;
    const isAdminMode = helpers.includes(chosenId);

    try {
      await runWithAccountLockOrThrow(chosenId, 'admin_invite', 'adder', async () =>
        withAccountClient(chosenId, async (client) => {
          const channel = await client.getInputEntity(dest);
          const user = await client.getInputEntity(rawTarget);
          await client.invoke(new Api.channels.InviteToChannel({ channel, users: [user] }));
        })
      );
      outcomes.push({ target: rawTarget, accountId: chosenId, mode: isAdminMode ? 'admin' : 'fallback', ok: true, detail: 'تمت الإضافة بنجاح' });
    } catch (err) {
      const code = getErrText(err);
      if (/CHAT_ADMIN_REQUIRED/i.test(code)) {
        blocked.add(chosenId);
        suiteExtRepo.upsertAdminHelper({ destChat: dest, accountId: chosenId, isCreator: false, canInviteUsers: false, status: 'no_invite_right', lastError: 'CHAT_ADMIN_REQUIRED' });
      } else if (/FLOOD_WAIT|PEER_FLOOD/i.test(code)) {
        blocked.add(chosenId);
      }
      outcomes.push({ target: rawTarget, accountId: chosenId, mode: isAdminMode ? 'admin' : 'fallback', ok: false, detail: code.slice(0, 140) });
    }

    if (i < targets.length - 1) {
      await new Promise((r) => setTimeout(r, Math.min(delayMs, 8000)));
    }
  }

  return {
    destChat: dest,
    attempted: outcomes.length,
    succeeded: outcomes.filter((o) => o.ok).length,
    failed: outcomes.filter((o) => !o.ok).length,
    blockedAccounts: Array.from(blocked),
    outcomes,
  };
}
