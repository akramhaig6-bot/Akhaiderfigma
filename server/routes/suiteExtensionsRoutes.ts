import express from 'express';
import {
  getAccountById,
  getApiKeyById,
  insertFingerprint,
  listApiKeys,
  listFingerprints,
  listLeads,
  suiteExtRepo,
} from '../db';
import { accountsRepo } from '../db';
import {
  exportSessionPlusJsonZip,
  exportTDataZipBuffer,
  importSqliteSessionBuffer,
  importTDataZipBuffer,
} from '../sessionBinaries';
import { importRealSessionString } from '../telegramService';
import {
  deleteMediaTemplateWithFile,
  pollKeywordMonitorLive,
  promoteHelperAdminLive,
  runAdminAwareInviteBatch,
  runBulkKeywordDiscovery,
  runClonerJobOnce,
  runGeoNearbyDiscovery,
  runGroupScenarioLive,
  runStoriesCopyLive,
  saveDiscoveredToScraperTargets,
  saveMediaTemplateFromBase64,
  sendMediaTemplateLive,
  scanAdminHelpersForDestination,
} from '../suiteExtensionsService';
import {
  filterLeadsByBioKeyword,
  generateGeoMatchedFingerprint,
  listSupportedGeoCountryCodes,
} from '../../src/engine/suiteExtensionsLogic';
import { enforceAccountScope } from './platformRoutes';

export function createSuiteExtensionsRouter() {
  const router = express.Router();

  // ------------------------------------------------------------
  // 1. REAL BINARY .SESSION (SQLite) & TDATA ZIP EXPORT / IMPORT
  // ------------------------------------------------------------
  router.post('/sessions/export-binary', async (req, res) => {
    try {
      const { accountIds, format, passcode } = (req.body || {}) as {
        accountIds?: string[];
        format?: 'telethon_sqlite' | 'pyrogram_sqlite' | 'tdata';
        passcode?: string;
      };
      if (!Array.isArray(accountIds) || accountIds.length === 0) {
        return res.status(400).json({ error: 'اختر حساباً واحداً على الأقل للتصدير الثنائي.' });
      }
      const sliced = accountIds.slice(0, 50).map(String);
      if (!enforceAccountScope(req, res, sliced)) return;

      const exportFormat = format || 'telethon_sqlite';
      const payloadAccounts: Array<{
        phone: string;
        displayName: string;
        username?: string;
        sessionString: string;
        apiId?: number;
        apiHash?: string;
        twoFaPassword?: string;
        fingerprint?: unknown;
      }> = [];

      for (const id of sliced) {
        const acc = getAccountById(id, true);
        if (!acc?.sessionString) continue;
        const apiKey = acc.apiKeyId ? getApiKeyById(acc.apiKeyId) : null;
        const apiIdNum = apiKey?.apiId ? Number(apiKey.apiId) : undefined;
        payloadAccounts.push({
          phone: acc.phone,
          displayName: acc.displayName,
          username: acc.username,
          sessionString: acc.sessionString,
          apiId: Number.isFinite(apiIdNum) ? apiIdNum : undefined,
          apiHash: apiKey?.apiHash,
          twoFaPassword: accountsRepo.getStoredAccount2faPassword(acc.id) || undefined,
          fingerprint: acc.fingerprint,
        });
      }

      if (payloadAccounts.length === 0) {
        return res.status(400).json({ error: 'لا توجد جلسات متصلة صالحة بين الحسابات المحددة.' });
      }

      let zipBuf: Buffer;
      let fileName = `ak-telehup-${exportFormat}.zip`;
      if (exportFormat === 'tdata' && payloadAccounts.length === 1) {
        zipBuf = await exportTDataZipBuffer(
          {
            sessionString: payloadAccounts[0].sessionString,
            phone: payloadAccounts[0].phone,
            label: payloadAccounts[0].displayName,
          },
          { passcode }
        );
        const safe = payloadAccounts[0].phone.replace(/[^a-zA-Z0-9_+.-]/g, '_') || 'account';
        fileName = `${safe}_tdata.zip`;
      } else {
        zipBuf = await exportSessionPlusJsonZip({
          accounts: payloadAccounts,
          format: exportFormat,
          passcode,
        });
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return res.send(zipBuf);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تصدير الملفات الثنائية.' });
    }
  });

  router.post('/sessions/import-binary', async (req, res) => {
    try {
      const { fileBase64, kind, passcode, phone, displayName, proxyId, apiKeyId } = (req.body || {}) as {
        fileBase64?: string;
        kind?: 'sqlite' | 'tdata_zip';
        passcode?: string;
        phone?: string;
        displayName?: string;
        proxyId?: string | null;
        apiKeyId?: string | null;
      };
      if (!fileBase64?.trim()) {
        return res.status(400).json({ error: 'ارفع ملف .session أو أرشيف tdata.zip أولاً.' });
      }
      const clean = fileBase64.includes(',') ? fileBase64.split(',').pop() || '' : fileBase64;
      const buf = Buffer.from(clean, 'base64');

      const parsed =
        kind === 'tdata_zip'
          ? { ...(await importTDataZipBuffer(buf, { passcode })), detectedFormat: 'TData' as const }
          : importSqliteSessionBuffer(buf);

      const resolvedApiKeyId = apiKeyId?.trim() || listApiKeys(true)[0]?.id || '';
      if (!resolvedApiKeyId) {
        return res.status(400).json({
          error: 'أضف مفتاح API (api_id / api_hash) واحد على الأقل من خزينة المفاتيح قبل استيراد الجلسة الثنائية.',
        });
      }
      const generatedFp = generateGeoMatchedFingerprint({
        phoneOrCountryCode: phone?.trim() || '+966',
        platform: 'Desktop',
        seed: Date.now(),
      });
      const result = await importRealSessionString({
        sessionString: parsed.sessionString,
        apiKeyId: resolvedApiKeyId,
        proxyId: proxyId || null,
        format: 'StringSession',
        fingerprint: generatedFp.fingerprint,
      });
      return res.json({
        ok: true,
        detectedFormat: parsed.detectedFormat,
        dcId: parsed.dcId,
        account: result,
        displayName: displayName?.trim() || undefined,
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'فشل استيراد الجلسة الثنائية.' });
    }
  });

  // ------------------------------------------------------------
  // 2. GEO-MATCHED FINGERPRINT GENERATOR
  // ------------------------------------------------------------
  router.get('/fingerprints/geo-locales', (_req, res) => {
    res.json({ locales: listSupportedGeoCountryCodes() });
  });

  router.post('/fingerprints/generate-geo', (req, res) => {
    try {
      const { countryCode, platform, count } = (req.body || {}) as {
        countryCode?: string;
        platform?: 'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web';
        count?: number;
      };
      const total = Math.max(1, Math.min(20, Math.floor(Number(count ?? 1))));
      const existing = listFingerprints(false);
      const signatures = new Set(
        existing.map((f) => `${f.deviceModel}|${f.systemVersion}|${f.appVersion}|${f.systemLangCode}`.toLowerCase())
      );
      const created = [];
      for (let i = 0; i < total; i++) {
        const gen = generateGeoMatchedFingerprint({
          phoneOrCountryCode: countryCode || '+966',
          platform: platform || undefined,
          existingSignatures: signatures,
          seed: Date.now() + i * 19,
        });
        const rec = insertFingerprint({
          name: gen.name,
          platform: gen.platform,
          apiId: null,
          apiHash: null,
          deviceModel: gen.fingerprint.deviceModel,
          systemVersion: gen.fingerprint.systemVersion,
          appVersion: gen.fingerprint.appVersion,
          systemLangCode: gen.fingerprint.systemLangCode || 'en-US',
          langPack: gen.langPack,
          langCode: gen.fingerprint.langCode,
          timezone: gen.timezone,
          paramsJson: JSON.stringify({ generatedGeo: gen.countryLabelAr, countryCode: countryCode || '+966' }),
        });
        created.push(rec);
      }
      return res.json({ createdCount: created.length, fingerprints: created });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر توليد البصمات.' });
    }
  });

  // ------------------------------------------------------------
  // 3. GROUP SCENARIOS ([#sec], [&], [%], [@])
  // ------------------------------------------------------------
  router.get('/scenarios', (_req, res) => {
    res.json({
      scenarios: suiteExtRepo.listScenarios(),
      runs: suiteExtRepo.listScenarioRuns(25),
    });
  });

  router.post('/scenarios', (req, res) => {
    try {
      const { id, name, targetChat, accountIds, scriptText, defaultDelaySec, jitterPct, reactionEmoji } = req.body || {};
      if (!name?.trim() || !targetChat?.trim() || !scriptText?.trim()) {
        return res.status(400).json({ error: 'الاسم، المجموعة الهدف، ونص السيناريو مطلوبة.' });
      }
      const ids = Array.isArray(accountIds) ? accountIds.map(String) : [];
      if (ids.length > 0 && !enforceAccountScope(req, res, ids)) return;
      const saved = suiteExtRepo.upsertScenario({
        id,
        name,
        targetChat,
        accountIds: ids,
        scriptText,
        defaultDelaySec: Number(defaultDelaySec ?? 15),
        jitterPct: Number(jitterPct ?? 25),
        reactionEmoji: String(reactionEmoji || ''),
      });
      return res.json({ scenario: saved });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ السيناريو.' });
    }
  });

  router.delete('/scenarios/:id', (req, res) => {
    suiteExtRepo.deleteScenario(req.params.id);
    res.json({ ok: true });
  });

  router.post('/scenarios/:id/run', async (req, res) => {
    try {
      const { dryRun, maxSteps } = (req.body || {}) as { dryRun?: boolean; maxSteps?: number };
      const scenario = suiteExtRepo.getScenarioById(req.params.id);
      if (!scenario) return res.status(404).json({ error: 'السيناريو غير موجود.' });
      if (!dryRun && scenario.accountIds.length > 0 && !enforceAccountScope(req, res, scenario.accountIds)) return;
      const result = await runGroupScenarioLive(req.params.id, { dryRun: Boolean(dryRun), maxSteps });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل السيناريو.' });
    }
  });

  // ------------------------------------------------------------
  // 4. LIVE KEYWORD MONITORS
  // ------------------------------------------------------------
  router.get('/keyword-monitors', (_req, res) => {
    res.json({
      monitors: suiteExtRepo.listMonitors(),
      hits: suiteExtRepo.listKeywordHits(undefined, 120),
    });
  });

  router.post('/keyword-monitors', (req, res) => {
    try {
      const b = req.body || {};
      if (!b.name?.trim() || !b.accountId?.trim()) {
        return res.status(400).json({ error: 'اسم المراقب والحساب مطلوبان.' });
      }
      if (!enforceAccountScope(req, res, [String(b.accountId)])) return;
      const saved = suiteExtRepo.upsertMonitor({
        id: b.id,
        name: b.name,
        accountId: String(b.accountId),
        targetChats: Array.isArray(b.targetChats) ? b.targetChats.map(String).filter(Boolean) : [],
        includeKeywords: Array.isArray(b.includeKeywords) ? b.includeKeywords.map(String).filter(Boolean) : [],
        excludeKeywords: Array.isArray(b.excludeKeywords) ? b.excludeKeywords.map(String).filter(Boolean) : [],
        useRegex: Boolean(b.useRegex),
        saveToDbId: b.saveToDbId || null,
        webhookUrl: b.webhookUrl || null,
        createAlert: b.createAlert !== false,
        enabled: b.enabled !== false,
      });
      return res.json({ monitor: saved });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ قاعدة المراقبة.' });
    }
  });

  router.delete('/keyword-monitors/:id', (req, res) => {
    suiteExtRepo.deleteMonitor(req.params.id);
    res.json({ ok: true });
  });

  router.post('/keyword-monitors/:id/poll', async (req, res) => {
    try {
      const mon = suiteExtRepo.getMonitorById(req.params.id);
      if (!mon) return res.status(404).json({ error: 'قاعدة المراقبة غير موجودة.' });
      if (!enforceAccountScope(req, res, [mon.accountId])) return;
      const out = await pollKeywordMonitorLive(req.params.id);
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر فحص المراقب.' });
    }
  });

  // ------------------------------------------------------------
  // 5. BULK KEYWORD DISCOVERY, GEO NEARBY & BIO KEYWORD SEARCH
  // ------------------------------------------------------------
  router.get('/discovery/items', (req, res) => {
    const t = req.query.type === 'geo' ? 'geo' : req.query.type === 'keyword' ? 'keyword' : undefined;
    res.json({ items: suiteExtRepo.listDiscoveredChats(t, 200) });
  });

  router.post('/discovery/keyword-bulk', async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.accountId) return res.status(400).json({ error: 'اختر حساباً متصلاً للبحث.' });
      if (!enforceAccountScope(req, res, [String(b.accountId)])) return;
      const out = await runBulkKeywordDiscovery({
        accountId: String(b.accountId),
        keywords: Array.isArray(b.keywords) ? b.keywords.map(String) : String(b.keywords || '').split(/[\n,،]+/),
        chatType: b.chatType || 'all',
        minMembers: Number(b.minMembers ?? 0),
        maxMembers: Number(b.maxMembers ?? 0),
        limitPerKeyword: Number(b.limitPerKeyword ?? 20),
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ البحث الجماعي.' });
    }
  });

  router.post('/discovery/geo-nearby', async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.accountId) return res.status(400).json({ error: 'اختر حساباً متصلاً.' });
      if (!enforceAccountScope(req, res, [String(b.accountId)])) return;
      const out = await runGeoNearbyDiscovery({
        accountId: String(b.accountId),
        lat: Number(b.lat),
        lng: Number(b.lng),
        accuracyRadius: Number(b.accuracyRadius ?? 1000),
        queryLabel: b.queryLabel ? String(b.queryLabel) : undefined,
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ البحث الجغرافي.' });
    }
  });

  router.post('/discovery/save-targets', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    res.json(saveDiscoveredToScraperTargets(ids));
  });

  router.delete('/discovery/:id', (req, res) => {
    suiteExtRepo.deleteDiscoveredChat(req.params.id);
    res.json({ ok: true });
  });

  router.post('/leads/bio-search', (req, res) => {
    try {
      const { query, useRegex, dbId } = (req.body || {}) as {
        query?: string;
        useRegex?: boolean;
        dbId?: string;
      };
      const all = listLeads();
      const scoped = dbId ? all.filter((l) => l.dbId === dbId) : all;
      const matches = filterLeadsByBioKeyword(scoped, String(query || ''), Boolean(useRegex));
      return res.json({
        totalScanned: scoped.length,
        matchedCount: matches.length,
        results: matches.slice(0, 200).map((m) => ({
          id: m.lead.id,
          userId: m.lead.userId,
          username: m.lead.username,
          displayName: m.lead.displayName,
          bio: m.lead.bio,
          sourceGroup: m.lead.sourceGroup,
          matchedTerm: m.matchedTerm,
        })),
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر البحث داخل الـ Bio.' });
    }
  });

  // ------------------------------------------------------------
  // 6. VOICE NOTES & ROUND VIDEO NOTES
  // ------------------------------------------------------------
  router.get('/media-templates', (_req, res) => {
    res.json({ templates: suiteExtRepo.listMediaTemplates() });
  });

  router.post('/media-templates', (req, res) => {
    try {
      const b = req.body || {};
      if (!b.name?.trim() || !b.base64Data) {
        return res.status(400).json({ error: 'اسم القالب والملف مطلوبان.' });
      }
      const created = saveMediaTemplateFromBase64({
        name: String(b.name),
        mediaType: b.mediaType || 'voice',
        mimeType: String(b.mimeType || 'audio/ogg'),
        fileName: String(b.fileName || 'note.ogg'),
        base64Data: String(b.base64Data),
        durationSec: Number(b.durationSec ?? 0),
        captionTemplate: String(b.captionTemplate || ''),
      });
      return res.json({ template: created });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر رفع قالب الوسائط.' });
    }
  });

  router.delete('/media-templates/:id', (req, res) => {
    deleteMediaTemplateWithFile(req.params.id);
    res.json({ ok: true });
  });

  router.post('/media-templates/:id/send', async (req, res) => {
    try {
      const { accountId, targetPeer, caption } = req.body || {};
      if (!accountId || !targetPeer) return res.status(400).json({ error: 'الحساب والوجهة مطلوبان.' });
      if (!enforceAccountScope(req, res, [String(accountId)])) return;
      const out = await sendMediaTemplateLive({
        accountId: String(accountId),
        templateId: req.params.id,
        targetPeer: String(targetPeer),
        caption: caption ? String(caption) : undefined,
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال الوسائط.' });
    }
  });

  // ------------------------------------------------------------
  // 7. FULL CHANNEL CLONER & LIVE MIRRORING
  // ------------------------------------------------------------
  router.get('/cloner-jobs', (_req, res) => {
    res.json({ jobs: suiteExtRepo.listClonerJobs() });
  });

  router.post('/cloner-jobs', (req, res) => {
    try {
      const b = req.body || {};
      if (!b.name?.trim() || !b.accountId || !b.sourceChat?.trim() || !b.destChat?.trim()) {
        return res.status(400).json({ error: 'الاسم، الحساب، القناة المصدر، والوجهة مطلوبة.' });
      }
      if (!enforceAccountScope(req, res, [String(b.accountId)])) return;
      const saved = suiteExtRepo.upsertClonerJob({
        id: b.id,
        name: b.name,
        accountId: String(b.accountId),
        sourceChat: b.sourceChat,
        destChat: b.destChat,
        mode: b.mode === 'live' ? 'live' : 'archive',
        includeMedia: b.includeMedia !== false,
        respectNoForwards: b.respectNoForwards !== false,
        linkReplaceFrom: b.linkReplaceFrom || '',
        linkReplaceTo: b.linkReplaceTo || '',
        stopWords: Array.isArray(b.stopWords) ? b.stopWords.map(String) : String(b.stopWords || '').split(/[,،\n]+/).filter(Boolean),
        regexReplaceFrom: b.regexReplaceFrom || '',
        regexReplaceTo: b.regexReplaceTo || '',
        footerText: b.footerText || '',
        batchLimit: Number(b.batchLimit ?? 25),
        liveEnabled: Boolean(b.liveEnabled),
        intervalSec: Number(b.intervalSec ?? 120),
      });
      return res.json({ job: saved });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ مهمة الاستنساخ.' });
    }
  });

  router.delete('/cloner-jobs/:id', (req, res) => {
    suiteExtRepo.deleteClonerJob(req.params.id);
    res.json({ ok: true });
  });

  router.post('/cloner-jobs/:id/run', async (req, res) => {
    try {
      const job = suiteExtRepo.getClonerJobById(req.params.id);
      if (!job) return res.status(404).json({ error: 'مهمة الاستنساخ غير موجودة.' });
      if (!enforceAccountScope(req, res, [job.accountId])) return;
      const out = await runClonerJobOnce(req.params.id);
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل مهمة الاستنساخ.' });
    }
  });

  // ------------------------------------------------------------
  // 8. FULL STORIES CLONER & ARCHIVE
  // ------------------------------------------------------------
  router.get('/stories-archive', (_req, res) => {
    res.json({ stories: suiteExtRepo.listStoryArchive(120) });
  });

  router.post('/stories-archive/copy', async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.accountId || !b.sourcePeer?.trim()) {
        return res.status(400).json({ error: 'الحساب ومعرف المصدر مطلوبان.' });
      }
      if (!enforceAccountScope(req, res, [String(b.accountId)])) return;
      const out = await runStoriesCopyLive({
        accountId: String(b.accountId),
        sourcePeer: String(b.sourcePeer),
        destPeer: b.destPeer ? String(b.destPeer) : undefined,
        repostAsStory: Boolean(b.repostAsStory),
        limit: Number(b.limit ?? 5),
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر نسخ القصص.' });
    }
  });

  // ------------------------------------------------------------
  // 9. AUTOMATED INVITE VIA ADMIN HELPER
  // ------------------------------------------------------------
  router.get('/admin-helpers', (req, res) => {
    const destChat = req.query.destChat ? String(req.query.destChat) : undefined;
    res.json({ helpers: suiteExtRepo.listAdminHelpers(destChat) });
  });

  router.post('/admin-helpers/scan', async (req, res) => {
    try {
      const { destChat, accountIds } = req.body || {};
      if (!destChat?.trim() || !Array.isArray(accountIds) || accountIds.length === 0) {
        return res.status(400).json({ error: 'حدد المجموعة الهدف وقائمة الحسابات.' });
      }
      const ids = accountIds.map(String);
      if (!enforceAccountScope(req, res, ids)) return;
      const out = await scanAdminHelpersForDestination({ destChat: String(destChat), accountIds: ids });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر فحص صلاحيات المشرفين.' });
    }
  });

  router.post('/admin-helpers/promote', async (req, res) => {
    try {
      const { primaryAccountId, destChat, helperUsernameOrPhone, helperAccountId } = req.body || {};
      if (!primaryAccountId || !destChat || !helperUsernameOrPhone) {
        return res.status(400).json({ error: 'الحساب المالك/المشرف والوجهة ومعرف الحساب المساعد مطلوبة.' });
      }
      if (!enforceAccountScope(req, res, [String(primaryAccountId)])) return;
      const out = await promoteHelperAdminLive({
        primaryAccountId: String(primaryAccountId),
        destChat: String(destChat),
        helperUsernameOrPhone: String(helperUsernameOrPhone),
        helperAccountId: helperAccountId ? String(helperAccountId) : undefined,
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر ترقية الحساب المساعد.' });
    }
  });

  router.post('/admin-helpers/invite', async (req, res) => {
    try {
      const b = req.body || {};
      const helperIds = Array.isArray(b.helperAccountIds) ? b.helperAccountIds.map(String) : [];
      const fallbackIds = Array.isArray(b.fallbackAccountIds) ? b.fallbackAccountIds.map(String) : [];
      const scopeIds = Array.from(new Set([...helperIds, ...fallbackIds]));
      if (scopeIds.length > 0 && !enforceAccountScope(req, res, scopeIds)) return;
      const out = await runAdminAwareInviteBatch({
        destChat: String(b.destChat || ''),
        usernames: Array.isArray(b.usernames) ? b.usernames.map(String) : String(b.usernames || '').split(/[\n,،]+/),
        helperAccountIds: helperIds,
        fallbackAccountIds: fallbackIds,
        delaySec: Number(b.delaySec ?? 6),
      });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ الإضافة عبر المشرفين.' });
    }
  });

  return router;
}
