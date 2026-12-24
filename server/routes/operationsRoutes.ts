import { Router, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import {
  appendLogEntry,
  clearLeadsByIds,
  getProxyById,
  getSetting,
  getThreadById,
  growthRepo,
  listAccounts,
  listBlacklist,
  listLeads,
  listLogs,
  listProxies,
  listTasks,
  listThreads,
  opsRepo,
  platformRepo,
  scraperRepo,
  upsertAccount,
  upsertLeads,
  upsertTask,
  insertBlacklistRule,
} from '../db';
import { doesProxyMatchAccountCountry } from '../../src/engine/accountVaultLogic';
import { evaluateProviderHealth, isProxyEligibleForTelegram } from '../../src/engine/proxyPoolLogic';
import {
  classifyPhoneSyntax,
  matchesDynamicSegmentRules,
  matchesErasureTarget,
  type DynamicSegmentRules,
} from '../../src/engine/scraperLogic';
import {
  applyForwarderTransform,
  auditFirstMessagePolicy,
  buildAnalyticsReportPreset,
  buildCsvDocument,
  computeCostAndRoi,
  computeCrmFunnel,
  computeLeadQualityBreakdown,
  computeLinkConversionRate,
  computeProxyCoverage,
  computeScoreBandEligibility,
  computeSourceQualityRanking,
  detectOptOutKeyword,
  ERROR_DICTIONARY,
  evaluateCircuitBreaker,
  evaluateJoinRequestAutoRule,
  getDestinationCapacityLimit,
  matchAutoResponderRule,
  resolveWorkspaceEntitlements,
  runDataCleaningPipeline,
  validateSafeRegex,
  type ReportPresetId,
} from '../../src/engine/operationsLogic';
import { postJsonPinned, validateAndResolvePublicHost, validatePublicHost } from '../netTools';
import { emitOperationalEvent, sendTelegramAlertMessage } from '../automationEvents';
import {
  batchCreateTelegramChats,
  decideTelegramBotJoinRequest,
  executeLiveForwarderAndInterceptorPass,
} from '../telegramService';
import { hasSensitivePermission, maskSensitivePhone } from '../../src/engine/platformRbacLogic';
import { enforceAccountScope, enforceSensitivePermission, type PlatformRequest } from './platformRoutes';

function requireOwnerOrAdmin(req: Request, res: Response, actionName: string): boolean {
  const pReq = req as PlatformRequest;
  const ctx =
    pReq.operatorContext ??
    platformRepo.resolveOperatorContext({
      bearerToken: pReq.bearerToken,
      requestedWorkspaceId: req.header('X-Workspace-Id') || 'ws-default',
    });
  if (ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner' || ctx.activeRoleSlug === 'admin') {
    return true;
  }
  platformRepo.appendRbacAuditEvent({
    workspaceId: ctx.activeWorkspaceId,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email,
    actorRole: ctx.activeRoleSlug,
    action: actionName,
    targetType: 'platform',
    targetId: 'admin_operation',
    decision: 'deny',
  });
  res.status(403).json({ error: 'هذا الإجراء متاح فقط لمالك مساحة العمل أو المدير (Owner / Admin).' });
  return false;
}

export function createOperationsRouter() {
  const router = Router();

  // Overview snapshot across all extended operational domains
  router.get('/overview', (_req, res) => {
    const overview = opsRepo.getOperationsOverview({
      accounts: listAccounts(false),
      proxies: listProxies(),
      leads: listLeads(),
      blacklist: listBlacklist(),
    });
    return res.json(overview);
  });

  // ---------------- Proxy Hub: Pools, Providers, Metadata, Smart Distribution ----------------
  router.get('/proxies/pools', (_req, res) => res.json({ pools: opsRepo.listProxyPools() }));
  router.post('/proxies/pools', (req, res) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم مجمع البروكسيات مطلوب.' });
    const pool = opsRepo.upsertProxyPool(req.body);
    appendLogEntry('System', 'ops', `تم حفظ مجمع بروكسيات: ${name.trim()}`, 'info');
    return res.json({ pool, pools: opsRepo.listProxyPools() });
  });
  router.delete('/proxies/pools/:id', (req, res) => {
    opsRepo.deleteProxyPool(req.params.id);
    return res.json({ ok: true, pools: opsRepo.listProxyPools() });
  });

  router.get('/proxies/providers', (_req, res) => {
    const proxies = listProxies();
    const providers = (opsRepo.listProxyProviders() as Array<Record<string, unknown>>).map((prov) => {
      const linked = proxies.filter((p) => p.providerId === String(prov.id));
      const health = evaluateProviderHealth({
        expires_at: typeof prov.expires_at === 'string' ? prov.expires_at : null,
        traffic_used_gb: Number(prov.traffic_used_gb ?? 0),
        traffic_limit_gb: Number(prov.traffic_limit_gb ?? 0),
      });
      return {
        ...prov,
        linkedProxiesCount: linked.length,
        onlineProxiesCount: linked.filter((p) => p.status === 'online').length,
        health,
      };
    });
    return res.json({ providers });
  });
  router.post('/proxies/providers', (req, res) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم مزود البروكسي مطلوب.' });
    const provider = opsRepo.upsertProxyProvider(req.body);
    appendLogEntry('System', 'ops', `تم حفظ مزود بروكسي: ${name.trim()}`, 'info');
    return res.json({ provider, providers: opsRepo.listProxyProviders() });
  });
  router.delete('/proxies/providers/:id', (req, res) => {
    opsRepo.deleteProxyProvider(req.params.id);
    return res.json({ ok: true, providers: opsRepo.listProxyProviders() });
  });

  router.patch('/proxies/:id/metadata', (req, res) => {
    const existing = getProxyById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'البروكسي غير موجود في مساحة العمل الحالية.' });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    opsRepo.setProxyMetadata(req.params.id, {
      poolId: body.poolId === undefined ? undefined : (body.poolId ? String(body.poolId) : null),
      providerId: body.providerId === undefined ? undefined : (body.providerId ? String(body.providerId) : null),
      proxyType: body.proxyType !== undefined ? String(body.proxyType) : undefined,
      reputationScore: body.reputationScore !== undefined ? Math.max(0, Math.min(100, Number(body.reputationScore))) : undefined,
      quarantineReason: body.quarantineReason === undefined ? undefined : (body.quarantineReason ? String(body.quarantineReason).slice(0, 200) : null),
      expiresAt: body.expiresAt === undefined ? undefined : (body.expiresAt ? String(body.expiresAt) : null),
      monthlyCostUsd: body.monthlyCostUsd !== undefined ? Math.max(0, Number(body.monthlyCostUsd) || 0) : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20) : undefined,
      disabled: body.disabled !== undefined ? Boolean(body.disabled) : undefined,
    });
    return res.json({ ok: true, metadata: opsRepo.listProxyMetadata(), proxies: listProxies() });
  });

  router.get('/proxies/pool-check/last', (_req, res) => {
    const saved = getSetting<Record<string, unknown> | null>('lastProxyPoolCheck', null);
    return res.json({ summary: saved });
  });

  router.post('/proxies/smart-distribute', (req, res) => {
    const {
      maxAccountsPerProxy = 3,
      requireOnline = true,
      dryRun = false,
      poolId = null,
      includeDeadOrOrphaned = true,
      geoMatch = true,
    } = (req.body ?? {}) as {
      maxAccountsPerProxy?: number;
      requireOnline?: boolean;
      dryRun?: boolean;
      poolId?: string | null;
      includeDeadOrOrphaned?: boolean;
      geoMatch?: boolean;
    };
    const cap = Math.max(1, Math.min(50, Math.floor(Number(maxAccountsPerProxy) || 3)));
    const accounts = listAccounts(true);
    const proxies = listProxies();
    const validProxyIds = new Set(proxies.map((p) => p.id));

    const eligibleProxies = proxies.filter((p) => {
      if (poolId && p.poolId !== poolId) return false;
      const elig = isProxyEligibleForTelegram(p, { requireOnline });
      return elig.eligible;
    });

    if (eligibleProxies.length === 0) {
      return res.status(400).json({
        error: poolId
          ? 'لا توجد بروكسيات مؤهلة (SOCKS5 / MTProto غير محجورة وغير منتهية) في هذا المجمع.'
          : 'لا توجد بروكسيات مؤهلة (SOCKS5 / MTProto غير محجورة وغير منتهية) للتوزيع الذكي.',
      });
    }

    const proxyMap = new Map(proxies.map((p) => [p.id, p]));
    const loadMap = new Map<string, number>();
    for (const p of eligibleProxies) loadMap.set(p.id, 0);
    for (const acc of accounts) {
      if (acc.proxyId && loadMap.has(acc.proxyId)) {
        loadMap.set(acc.proxyId, (loadMap.get(acc.proxyId) ?? 0) + 1);
      }
    }

    const orphanedAccountsCount = accounts.filter((a) => a.proxyId && !validProxyIds.has(a.proxyId)).length;
    const targets = accounts.filter((a) => {
      if (!a.proxyId) return true;
      if (!includeDeadOrOrphaned) return false;
      if (!validProxyIds.has(a.proxyId)) return true;
      const bound = proxyMap.get(a.proxyId);
      if (!bound) return true;
      if (bound.status === 'dead' || bound.disabled || Boolean(bound.quarantineReason)) return true;
      return false;
    });

    const assignments: Array<{
      accountId: string;
      displayName: string;
      phone: string;
      previousProxyId: string | null;
      proxyId: string;
      proxyHost: string;
      country: string;
      geoMatched: boolean;
    }> = [];
    const skippedAccounts: Array<{ accountId: string; displayName: string; reason: string }> = [];
    let geoMismatchCount = 0;

    for (const acc of targets) {
      const available = eligibleProxies.filter((p) => (loadMap.get(p.id) ?? 0) < cap);
      if (available.length === 0) {
        skippedAccounts.push({
          accountId: acc.id,
          displayName: acc.displayName,
          reason: `بلغت جميع البروكسيات المؤهلة الحد الأقصى (${cap} حساب/بروكسي).`,
        });
        continue;
      }
      const sorted = [...available].sort((a, b) => {
        if (geoMatch) {
          const aMatch = doesProxyMatchAccountCountry(acc.phone, a.country) ? 0 : 1;
          const bMatch = doesProxyMatchAccountCountry(acc.phone, b.country) ? 0 : 1;
          if (aMatch !== bMatch) return aMatch - bMatch;
        }
        return (loadMap.get(a.id) ?? 0) - (loadMap.get(b.id) ?? 0) || a.latencyMs - b.latencyMs;
      });
      const candidate = sorted[0];
      const matchedGeo = doesProxyMatchAccountCountry(acc.phone, candidate.country);
      if (!matchedGeo) geoMismatchCount += 1;
      assignments.push({
        accountId: acc.id,
        displayName: acc.displayName,
        phone: acc.phone,
        previousProxyId: acc.proxyId ?? null,
        proxyId: candidate.id,
        proxyHost: `${candidate.host}:${candidate.port}`,
        country: candidate.country,
        geoMatched: matchedGeo,
      });
      loadMap.set(candidate.id, (loadMap.get(candidate.id) ?? 0) + 1);
      if (!dryRun) {
        upsertAccount({
          ...acc,
          proxyId: candidate.id,
          state: acc.state === 'Proxy Dead' ? 'Active' : acc.state,
          lastCheckedAt: new Date().toISOString(),
        });
      }
    }

    const alreadyHealthyCovered = accounts.filter((a) => {
      if (!a.proxyId) return false;
      const bound = proxyMap.get(a.proxyId);
      return Boolean(bound && !bound.disabled && !bound.quarantineReason && bound.status !== 'dead');
    }).length;
    const coverage = computeProxyCoverage({
      totalAccounts: accounts.length,
      coveredAccounts: Math.min(accounts.length, alreadyHealthyCovered + assignments.length),
    });
    if (!dryRun && assignments.length > 0) {
      appendLogEntry(
        'System',
        'ops',
        `التوزيع الذكي ربط ${assignments.length} حساباً بالبروكسيات المؤهلة (التغطية: ${coverage.coveragePct}%${geoMismatchCount ? `، عدم تطابق جغرافي: ${geoMismatchCount}` : ''})`,
        'info'
      );
    }
    return res.json({
      assignments,
      skippedAccounts,
      geoMismatchCount,
      orphanedAccountsCount,
      eligibleProxiesCount: eligibleProxies.length,
      maxAccountsPerProxy: cap,
      coverage,
      dryRun,
    });
  });

  router.get('/proxies/history', (req, res) => {
    const proxyId = typeof req.query.proxyId === 'string' && req.query.proxyId ? req.query.proxyId : undefined;
    const statusFilter = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const rows = opsRepo.listProxyCheckHistory(proxyId, 120) as Array<Record<string, unknown>>;
    const filtered = statusFilter ? rows.filter((r) => String(r.status) === statusFilter) : rows;
    return res.json({ history: filtered });
  });

  // ---------------- Health Policy, Score Bands & Circuit Breaker ----------------
  const computeHourlyFloodWaits = (acc: { floodWaitEvents24h?: number; floodWaitLastAt?: string | null }) => {
    if (!acc.floodWaitLastAt) return 0;
    const lastMs = Date.parse(acc.floodWaitLastAt);
    if (!Number.isFinite(lastMs)) return 0;
    return Date.now() - lastMs <= 3_600_000 ? (acc.floodWaitEvents24h ?? 0) : 0;
  };

  const enrichHealthHistory = (rows: unknown[]) => {
    const accountMap = new Map(listAccounts(false).map((a) => [a.id, a]));
    return (rows as Array<Record<string, unknown>>).map((r) => {
      const acc = accountMap.get(String(r.account_id ?? ''));
      return {
        ...r,
        displayName: acc?.displayName || String(r.account_id ?? ''),
        phone: acc?.phone || '',
      };
    });
  };

  router.get('/health/policy', (_req, res) => {
    const policy = opsRepo.getHealthPolicy();
    const accounts = listAccounts(false).map((a) => {
      const score = a.healthScore ?? a.trustScore ?? 0;
      const meta = growthRepo.getAccountMeta(a.id);
      return {
        id: a.id,
        displayName: a.displayName,
        phone: a.phone,
        state: a.state,
        score,
        consecutiveErrors: meta.consecutive_errors ?? 0,
        floodWaitsInHour: computeHourlyFloodWaits(a),
        band: computeScoreBandEligibility(score, policy),
        circuitState: evaluateCircuitBreaker({
          state: a.state,
          healthScore: score,
          consecutiveErrors: meta.consecutive_errors ?? 0,
          floodWaitsInHour: computeHourlyFloodWaits(a),
          policy,
        }),
      };
    });
    return res.json({ policy, accounts, history: enrichHealthHistory(opsRepo.listHealthHistory(undefined, 80)) });
  });

  router.put('/health/policy', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'بيانات السياسة غير صالحة.' });
    }
    const next = opsRepo.saveHealthPolicy(body);
    appendLogEntry('System', 'ops', 'تم تحديث سياسة أوزان الخصومات وعتبات قاطع الدائرة.', 'info');
    return res.json({ policy: next });
  });

  router.post('/health/snapshot', (_req, res) => {
    const policy = opsRepo.getHealthPolicy();
    const accounts = listAccounts(false);
    let recorded = 0;
    for (const a of accounts) {
      const score = a.healthScore ?? a.trustScore ?? 0;
      const risk = Math.max(0, Math.min(100, 100 - score));
      const meta = growthRepo.getAccountMeta(a.id);
      const circuitState = evaluateCircuitBreaker({
        state: a.state,
        healthScore: score,
        consecutiveErrors: meta.consecutive_errors ?? 0,
        floodWaitsInHour: computeHourlyFloodWaits(a),
        policy,
      });
      opsRepo.recordHealthHistory({
        accountId: a.id,
        healthScore: score,
        riskScore: risk,
        circuitState,
        delta: 0,
        reason: 'لقطة فحص دوري يدوية',
      });
      recorded++;
    }
    return res.json({ recorded, history: enrichHealthHistory(opsRepo.listHealthHistory(undefined, 80)) });
  });

  // ---------------- Data Quality 7-Step Pipeline, Undo, Segments & Suppression ----------------
  router.post('/data/pipeline/run', (req, res) => {
    const {
      dryRun = true,
      dbId,
      defaultCountryCode = '+966',
      removeBotsAndDeleted = true,
      removeAdmins = false,
      requireReachable = false,
    } = (req.body ?? {}) as {
      dryRun?: boolean;
      dbId?: string | null;
      defaultCountryCode?: string;
      removeBotsAndDeleted?: boolean;
      removeAdmins?: boolean;
      requireReachable?: boolean;
    };

    if (!dryRun && !enforceSensitivePermission(req, res, 'delete_accounts', 'ops_data_pipeline_apply', dbId || 'all')) {
      return;
    }

    const allLeads = listLeads();
    const scopedLeads = dbId ? allLeads.filter((l) => l.dbId === dbId) : allLeads;
    const blacklist = listBlacklist();
    const supp = opsRepo.listSuppressionEntries() as Array<{ match_type: 'username' | 'phone' | 'userId' | 'keyword'; match_value: string }>;

    const combinedSuppression = [
      ...blacklist.map((b) => ({ matchType: b.type as 'username' | 'userId' | 'keyword', matchValue: b.value })),
      ...supp.map((s) => ({ matchType: s.match_type, matchValue: s.match_value })),
    ];

    const result = runDataCleaningPipeline({
      leads: scopedLeads,
      suppressionList: combinedSuppression,
      defaultCountryCode,
      removeBotsAndDeleted,
      removeAdmins,
      requireReachable,
    });

    const runId = opsRepo.saveCleaningRun({
      mode: dryRun ? 'dry_run' : 'applied',
      qualityBefore: result.qualityBefore,
      qualityAfter: result.qualityAfter,
      inputCount: result.inputCount,
      outputCount: result.outputCount,
      removedBotsDeleted: result.removedBotsDeleted,
      normalizedPhones: result.normalizedPhones,
      normalizedUsernames: result.normalizedUsernames,
      deduplicatedCount: result.deduplicatedCount,
      suppressedCount: result.suppressedCount,
      invalidCount: result.invalidCount,
      hotCount: result.hotCount,
      warmCount: result.warmCount,
      coldCount: result.coldCount,
      snapshotLeads: dryRun ? undefined : scopedLeads,
    });

    if (!dryRun) {
      const keepIds = new Set(result.cleanedLeads.map((l) => l.id));
      const removedIds = scopedLeads.filter((l) => !keepIds.has(l.id)).map((l) => l.id);
      if (removedIds.length > 0) clearLeadsByIds(removedIds);
      upsertLeads(result.cleanedLeads);
      appendLogEntry(
        'System',
        'ops',
        `تم تطبيق خط التنظيف (7 خطوات${dbId ? ` على القاعدة ${dbId}` : ''}): ${result.inputCount} → ${result.outputCount} (الجودة ${result.qualityBefore}% → ${result.qualityAfter}%)`,
        'info'
      );
    }

    return res.json({ runId, dryRun, report: { ...result, cleanedLeads: undefined }, runs: opsRepo.listCleaningRuns() });
  });

  router.post('/data/pipeline/:runId/undo', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'delete_accounts', 'ops_data_pipeline_undo', req.params.runId)) return;
    const snapshot = opsRepo.getCleaningSnapshot(req.params.runId);
    if (!snapshot) {
      return res.status(404).json({ error: 'لا توجد لقطة قابلة للاستعادة لهذه العملية (أو تم التراجع عنها مسبقاً).' });
    }
    const meta = opsRepo.getCleaningRunMeta(req.params.runId);
    const runTs = meta?.createdAt ? Date.parse(meta.createdAt.replace(' ', 'T') + (meta.createdAt.includes('Z') ? '' : 'Z')) : NaN;
    // Non-destructive undo: restore snapshot leads without wiping records scraped/imported AFTER this cleaning run!
    const snapshotIds = new Set(snapshot.map((l) => l.id));
    const currentLeads = listLeads();
    const preservedNewCount = currentLeads.filter((l) => {
      if (snapshotIds.has(l.id)) return false;
      if (!Number.isFinite(runTs) || !l.scrapedAt) return true;
      return Date.parse(l.scrapedAt) > runTs;
    }).length;
    upsertLeads(snapshot);
    opsRepo.markCleaningRunUndone(req.params.runId);
    appendLogEntry(
      'System',
      'ops',
      `تم التراجع غير التدميري عن عملية التنظيف ${req.params.runId} واستعادة ${snapshot.length} سجلاً (مع حفظ ${preservedNewCount} سجل جديد أُضيف لاحقاً).`,
      'warning'
    );
    return res.json({ ok: true, restoredCount: snapshot.length, preservedNewCount, runs: opsRepo.listCleaningRuns() });
  });

  router.get('/data/segments', (_req, res) => res.json({ segments: opsRepo.listSegments() }));
  router.post('/data/segments', (req, res) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم الشريحة مطلوب.' });
    const leads = listLeads();
    const rules = (req.body.rules ?? {}) as DynamicSegmentRules;
    const matched = leads.filter((l) => matchesDynamicSegmentRules(l, rules));
    const id = opsRepo.upsertSegment({
      ...req.body,
      rules,
      cachedCount: matched.length,
      leadIds: req.body.segmentType === 'static' ? matched.map((l) => l.id) : [],
    });
    return res.json({ id, matchedCount: matched.length, segments: opsRepo.listSegments() });
  });
  router.delete('/data/segments/:id', (req, res) => {
    opsRepo.deleteSegment(req.params.id);
    return res.json({ ok: true, segments: opsRepo.listSegments() });
  });

  router.get('/data/suppression', (_req, res) => res.json({ entries: opsRepo.listSuppressionEntries() }));
  router.post('/data/suppression', (req, res) => {
    const { matchType, matchValue, reason, consentSource, legalBasis, notes } = req.body as {
      matchType?: 'username' | 'phone' | 'userId' | 'keyword';
      matchValue?: string;
      reason?: string;
      consentSource?: string;
      legalBasis?: string;
      notes?: string;
    };
    if (!matchValue?.trim() || !matchType) {
      return res.status(400).json({ error: 'النوع والقيمة مطلوبان لإضافة سجل استبعاد.' });
    }
    // addSuppressionEntry already keeps unified blacklist table synchronized
    const id = opsRepo.addSuppressionEntry({ matchType, matchValue, reason, consentSource, legalBasis, notes });
    return res.json({ id, entries: opsRepo.listSuppressionEntries() });
  });
  router.delete('/data/suppression/:id', (req, res) => {
    opsRepo.deleteSuppressionEntry(req.params.id);
    return res.json({ ok: true, entries: opsRepo.listSuppressionEntries() });
  });

  router.get('/data/source-quality', (_req, res) => {
    const leads = listLeads();
    return res.json({
      breakdown: computeLeadQualityBreakdown(leads),
      sources: computeSourceQualityRanking(leads),
    });
  });

  router.get('/data/erasure-log', (_req, res) => {
    return res.json({ log: opsRepo.listErasureLog() });
  });

  router.post('/data/erase', (req, res) => {
    if (!enforceSensitivePermission(req, res, 'delete_accounts', 'ops_data_erase', 'all')) return;
    const { targetType, targetValue, reason = 'right_to_erasure' } = (req.body ?? {}) as {
      targetType?: 'username' | 'phone' | 'userId';
      targetValue?: string;
      reason?: string;
    };
    if (!targetType || !targetValue?.trim()) {
      return res.status(400).json({ error: 'النوع والقيمة مطلوبان لتنفيذ الحق في المحو.' });
    }
    if (targetType === 'phone' && targetValue.replace(/\D/g, '').length < 7) {
      return res.status(400).json({ error: 'يجب إدخال رقم هاتف دولي كامل (7 أرقام على الأقل) لمنع الحذف الخاطئ.' });
    }
    const allLeads = listLeads();
    const matchedIds = allLeads
      .filter((l) => matchesErasureTarget(l, targetType, targetValue))
      .map((l) => l.id);

    if (matchedIds.length > 0) clearLeadsByIds(matchedIds);
    const scraperScrub = scraperRepo.erasePiiFromScraperTables(targetType, targetValue.trim());
    const opsScrub = opsRepo.erasePiiFromOperationsTables(targetType, targetValue.trim(), matchedIds);

    opsRepo.addSuppressionEntry({
      matchType: targetType,
      matchValue: targetValue.trim(),
      reason: 'right_to_erasure',
      legalBasis: 'data_subject_request',
      notes: reason,
    });
    const id = opsRepo.recordErasureRequest({
      targetType,
      targetValue: targetValue.trim(),
      removedLeadsCount: matchedIds.length,
      reason,
    });
    appendLogEntry(
      'System',
      'ops',
      `تنفيذ طلب الحق في المحو (${targetType}: ${targetValue.trim()}) — أُزيل ${matchedIds.length} سجل، ${scraperScrub.scrubbedExports} سطر تصدير، ${scraperScrub.scrubbedPhoneRuns} سجل فحص هاتف، ${opsScrub.scrubbedSnapshots} لقطة تراجع.`,
      'warning'
    );
    return res.json({
      id,
      removedLeadsCount: matchedIds.length,
      ...scraperScrub,
      ...opsScrub,
      log: opsRepo.listErasureLog(),
      suppressionEntries: opsRepo.listSuppressionEntries(),
    });
  });

  // ---------------- Growth: Destinations, Invite Links (with QR), Join Requests ----------------
  router.get('/growth/destinations', (_req, res) => res.json({ destinations: opsRepo.listDestinations() }));
  router.post('/growth/destinations', (req, res) => {
    const { title, chatType = 'supergroup' } = req.body as { title?: string; chatType?: 'basic_group' | 'supergroup' | 'channel' };
    if (!title?.trim()) return res.status(400).json({ error: 'اسم الوجهة (المجموعة/القناة) مطلوب.' });
    const id = opsRepo.upsertDestination({ ...req.body, chatType });
    const limit = getDestinationCapacityLimit(chatType);
    return res.json({ id, limit, destinations: opsRepo.listDestinations() });
  });
  router.delete('/growth/destinations/:id', (req, res) => {
    opsRepo.deleteDestination(req.params.id);
    return res.json({ ok: true, destinations: opsRepo.listDestinations() });
  });

  router.get('/growth/invite-links', (_req, res) => {
    const links = opsRepo.listInviteLinks().map((l: unknown) => {
      const row = l as Record<string, unknown>;
      return {
        ...row,
        conversionRate: computeLinkConversionRate(
          Number(row.joins_count ?? 0),
          Number(row.requests_count ?? 0),
          Number(row.approved_count ?? 0)
        ),
      };
    });
    return res.json({ links });
  });
  router.post('/growth/invite-links', (req, res) => {
    const { label, url } = req.body as { label?: string; url?: string };
    if (!label?.trim() || !url?.trim()) return res.status(400).json({ error: 'الاسم ورابط الدعوة مطلوبان.' });
    const id = opsRepo.upsertInviteLink(req.body);
    return res.json({ id, links: opsRepo.listInviteLinks() });
  });
  router.get('/growth/invite-links/:id/qr', async (req, res) => {
    try {
      const links = opsRepo.listInviteLinks() as Array<{ id: string; url: string; label: string }>;
      const hit = links.find((l) => l.id === req.params.id);
      if (!hit) return res.status(404).json({ error: 'رابط الدعوة غير موجود.' });
      const dataUrl = await QRCode.toDataURL(hit.url, { width: 240, margin: 1 });
      return res.json({ id: hit.id, label: hit.label, url: hit.url, qrDataUrl: dataUrl });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر توليد رمز QR للرابط.' });
    }
  });
  router.post('/growth/invite-links/:id/stats', (req, res) => {
    const ok = opsRepo.updateInviteLinkStats(req.params.id, req.body ?? {});
    if (!ok) return res.status(404).json({ error: 'رابط الدعوة غير موجود.' });
    const links = opsRepo.listInviteLinks().map((l: unknown) => {
      const row = l as Record<string, unknown>;
      return {
        ...row,
        conversionRate: computeLinkConversionRate(
          Number(row.joins_count ?? 0),
          Number(row.requests_count ?? 0),
          Number(row.approved_count ?? 0)
        ),
      };
    });
    return res.json({ ok: true, links });
  });
  router.delete('/growth/invite-links/:id', (req, res) => {
    opsRepo.deleteInviteLink(req.params.id);
    return res.json({ ok: true, links: opsRepo.listInviteLinks() });
  });

  router.get('/growth/join-requests', (_req, res) => res.json({ requests: opsRepo.listJoinRequests() }));
  router.post('/growth/join-requests', (req, res) => {
    const { applicantName } = req.body as { applicantName?: string };
    if (!applicantName?.trim()) return res.status(400).json({ error: 'اسم المتقدم مطلوب.' });
    const id = opsRepo.addJoinRequest(req.body);
    return res.json({ id, requests: opsRepo.listJoinRequests() });
  });
  router.post('/growth/join-requests/auto-process', (req, res) => {
    const { requireAvatar = false, requireUsername = false, blockedWords = [] } = (req.body ?? {}) as {
      requireAvatar?: boolean;
      requireUsername?: boolean;
      blockedWords?: string[];
    };
    const pending = (opsRepo.listJoinRequests() as Array<Record<string, unknown>>).filter((r) => r.status === 'pending');
    let approved = 0;
    let rejected = 0;
    for (const r of pending) {
      const verdict = evaluateJoinRequestAutoRule({
        applicantName: String(r.applicant_name ?? ''),
        applicantUsername: String(r.applicant_username ?? ''),
        hasAvatar: Boolean(r.has_avatar),
        requireAvatar,
        requireUsername,
        blockedWords,
      });
      if (verdict.decision === 'approve') {
        opsRepo.decideJoinRequest(String(r.id), 'approved', verdict.reason);
        approved++;
      } else if (verdict.decision === 'reject') {
        opsRepo.decideJoinRequest(String(r.id), 'rejected', verdict.reason);
        rejected++;
      }
    }
    return res.json({ processed: pending.length, approved, rejected, requests: opsRepo.listJoinRequests() });
  });
  router.post('/growth/join-requests/:id/decide', (req, res) => {
    const { status, reason } = req.body as { status?: 'approved' | 'rejected'; reason?: string };
    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({ error: 'القرار غير صالح.' });
    }
    opsRepo.decideJoinRequest(req.params.id, status, reason ?? '');
    return res.json({ ok: true, requests: opsRepo.listJoinRequests() });
  });
  router.post('/growth/join-requests/bulk-decide', (req, res) => {
    const { ids = [], status, reason = 'قرار جماعي' } = req.body as {
      ids?: string[];
      status?: 'approved' | 'rejected';
      reason?: string;
    };
    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({ error: 'القرار غير صالح.' });
    }
    let updated = 0;
    for (const id of ids) {
      opsRepo.decideJoinRequest(id, status, reason);
      updated++;
    }
    return res.json({ updated, requests: opsRepo.listJoinRequests() });
  });
  router.post('/growth/join-requests/live-decide', async (req, res) => {
    try {
      const { botId, chatId, userId, approve = true } = (req.body ?? {}) as {
        botId?: string;
        chatId?: string;
        userId?: string;
        approve?: boolean;
      };
      if (!botId || !chatId || !userId) {
        return res.status(400).json({ error: 'معرف البوت ومعرف المجموعة ومعرف المستخدم مطلوبة.' });
      }
      const out = await decideTelegramBotJoinRequest({ botId, chatId, userId, approve: Boolean(approve) });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تنفيذ قرار طلب الانضمام.' });
    }
  });

  // ---------------- Messaging: Templates, First-Message Audit, Opt-Out & Auto-Responder ----------------
  router.get('/messaging/templates', (_req, res) => res.json({ templates: opsRepo.listMessageTemplates() }));
  router.post('/messaging/templates', (req, res) => {
    const { name, body, category = 'cold_first' } = req.body as { name?: string; body?: string; category?: string };
    if (!name?.trim() || !body?.trim()) return res.status(400).json({ error: 'اسم القالب والنص مطلوبان.' });
    const id = opsRepo.upsertMessageTemplate({ ...req.body, category });
    return res.json({ id, templates: opsRepo.listMessageTemplates() });
  });
  router.delete('/messaging/templates/:id', (req, res) => {
    opsRepo.deleteMessageTemplate(req.params.id);
    return res.json({ ok: true, templates: opsRepo.listMessageTemplates() });
  });
  router.post('/messaging/templates/:id/use', (req, res) => {
    opsRepo.incrementMessageTemplateUsage(req.params.id);
    return res.json({ ok: true, templates: opsRepo.listMessageTemplates() });
  });
  router.post('/messaging/audit-first-message', (req, res) => {
    const { text = '' } = req.body as { text?: string };
    return res.json({ audit: auditFirstMessagePolicy(text), optOutHit: detectOptOutKeyword(text) });
  });

  router.get('/messaging/auto-responder-rules', (_req, res) => res.json({ rules: opsRepo.listAutoResponderRules() }));
  router.post('/messaging/auto-responder-rules', (req, res) => {
    const {
      name,
      matchMode = 'contains',
      pattern = '',
      action = 'auto_reply',
      maxRepliesPerThread,
      cooldownMinutes,
    } = req.body as {
      name?: string;
      matchMode?: 'contains' | 'exact' | 'regex' | 'any';
      pattern?: string;
      action?: 'auto_reply' | 'draft' | 'handoff_human' | 'opt_out';
      maxRepliesPerThread?: number;
      cooldownMinutes?: number;
    };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم القاعدة مطلوب.' });
    if (matchMode === 'regex') {
      const check = validateSafeRegex(String(pattern ?? ''));
      if (!check.valid) {
        return res.status(400).json({ error: check.reason || 'تعبير Regex غير آمن أو غير صالح.' });
      }
    }
    const id = opsRepo.upsertAutoResponderRule({
      ...req.body,
      matchMode,
      action,
      pattern,
      maxRepliesPerThread:
        maxRepliesPerThread !== undefined
          ? Math.max(1, Math.min(20, Number(maxRepliesPerThread) || 2))
          : undefined,
      cooldownMinutes:
        cooldownMinutes !== undefined
          ? Math.max(0, Math.min(1440, Number(cooldownMinutes) || 0))
          : undefined,
    });
    return res.json({ id, rules: opsRepo.listAutoResponderRules() });
  });
  router.patch('/messaging/auto-responder-rules/:id/toggle', (req, res) => {
    const { enabled } = (req.body ?? {}) as { enabled?: boolean };
    opsRepo.toggleAutoResponderRule(req.params.id, Boolean(enabled));
    return res.json({ ok: true, rules: opsRepo.listAutoResponderRules() });
  });
  router.delete('/messaging/auto-responder-rules/:id', (req, res) => {
    opsRepo.deleteAutoResponderRule(req.params.id);
    return res.json({ ok: true, rules: opsRepo.listAutoResponderRules() });
  });
  router.post('/messaging/simulate-responder', (req, res) => {
    const { message = '' } = (req.body ?? {}) as { message?: string };
    const optOutHit = detectOptOutKeyword(message);
    if (optOutHit) {
      return res.json({ matched: true, source: 'opt_out_guard', action: 'opt_out', optOutKeyword: optOutHit, rule: null });
    }
    const rules = opsRepo.listAutoResponderRules() as Array<Record<string, unknown>>;
    const idx = matchAutoResponderRule(
      message,
      rules.map((r) => ({
        matchMode: String(r.match_mode ?? 'contains') as 'contains' | 'exact' | 'regex' | 'any',
        pattern: String(r.pattern ?? ''),
        enabled: Boolean(r.enabled),
        priority: Number(r.priority ?? 10),
      }))
    );
    if (idx < 0) return res.json({ matched: false, source: 'none', action: null, rule: null });
    return res.json({ matched: true, source: 'rule', action: rules[idx].action, rule: rules[idx] });
  });

  // ---------------- Publishing: Forwarder Links & Interceptor Rules ----------------
  router.get('/publishing/forwarders', (_req, res) => res.json({ forwarders: opsRepo.listForwarderLinks() }));
  router.post('/publishing/forwarders', (req, res) => {
    const { sourcePeer, targetPeer } = req.body as { sourcePeer?: string; targetPeer?: string };
    if (!sourcePeer?.trim() || !targetPeer?.trim()) return res.status(400).json({ error: 'المصدر والوجهة مطلوبان.' });
    const id = opsRepo.upsertForwarderLink(req.body);
    return res.json({ id, forwarders: opsRepo.listForwarderLinks() });
  });
  router.patch('/publishing/forwarders/:id/toggle', (req, res) => {
    const { enabled = true } = (req.body ?? {}) as { enabled?: boolean };
    opsRepo.toggleForwarderLink(Number(req.params.id), Boolean(enabled));
    return res.json({ ok: true, forwarders: opsRepo.listForwarderLinks() });
  });
  router.delete('/publishing/forwarders/:id', (req, res) => {
    opsRepo.deleteForwarderLink(Number(req.params.id));
    return res.json({ ok: true, forwarders: opsRepo.listForwarderLinks() });
  });
  router.post('/publishing/forwarders/test', (req, res) => {
    const { sampleText = '', rules = {} } = req.body as { sampleText?: string; rules?: Record<string, unknown> };
    return res.json(applyForwarderTransform(sampleText, rules as Parameters<typeof applyForwarderTransform>[1]));
  });

  router.get('/publishing/interceptors', (_req, res) => res.json({ interceptors: opsRepo.listInterceptorRules() }));
  router.post('/publishing/interceptors', (req, res) => {
    const { sourcePeer } = req.body as { sourcePeer?: string };
    if (!sourcePeer?.trim()) return res.status(400).json({ error: 'معرف المصدر مطلوب.' });
    const id = opsRepo.upsertInterceptorRule(req.body);
    return res.json({ id, interceptors: opsRepo.listInterceptorRules() });
  });
  router.patch('/publishing/interceptors/:id/toggle', (req, res) => {
    const { enabled = true } = (req.body ?? {}) as { enabled?: boolean };
    opsRepo.toggleInterceptorRule(Number(req.params.id), Boolean(enabled));
    return res.json({ ok: true, interceptors: opsRepo.listInterceptorRules() });
  });
  router.delete('/publishing/interceptors/:id', (req, res) => {
    opsRepo.deleteInterceptorRule(Number(req.params.id));
    return res.json({ ok: true, interceptors: opsRepo.listInterceptorRules() });
  });

  // ---------------- Engagement: Channel Reputation ----------------
  router.get('/engagement/reputation', (_req, res) => res.json({ channels: opsRepo.listChannelReputation() }));
  router.post('/engagement/reputation', (req, res) => {
    const { channelHandle } = req.body as { channelHandle?: string };
    if (!channelHandle?.trim()) return res.status(400).json({ error: 'معرف القناة مطلوب.' });
    const out = opsRepo.upsertChannelReputation(req.body);
    if (out.autoBlacklisted) {
      insertBlacklistRule({
        id: `bl-chan-${Date.now()}`,
        type: 'username',
        value: channelHandle.trim().replace(/^@+/, ''),
        reason: 'تجاوز عتبة حذف التعليقات تلقائياً',
      });
    }
    return res.json({ ...out, channels: opsRepo.listChannelReputation() });
  });
  router.post('/engagement/reputation/:id/bump', (req, res) => {
    const out = opsRepo.bumpChannelReputation(req.params.id, req.body ?? {});
    if (!out) return res.status(404).json({ error: 'القناة غير موجودة.' });
    if (out.autoBlacklisted) {
      insertBlacklistRule({
        id: `bl-chan-${Date.now()}`,
        type: 'username',
        value: out.channelHandle.replace(/^@+/, ''),
        reason: 'تجاوز عتبة حذف التعليقات تلقائياً',
      });
    }
    return res.json({ ...out, channels: opsRepo.listChannelReputation() });
  });
  router.delete('/engagement/reputation/:id', (req, res) => {
    opsRepo.deleteChannelReputation(req.params.id);
    return res.json({ ok: true, channels: opsRepo.listChannelReputation() });
  });

  router.post('/publishing/forwarders/run-once', async (req, res) => {
    try {
      const { accountId, messagesPerSource = 3, kind = 'both' } = (req.body ?? {}) as {
        accountId?: string;
        messagesPerSource?: number;
        kind?: 'forwarders' | 'interceptors' | 'both';
      };
      if (!accountId) return res.status(400).json({ error: 'اختر حساباً متصلاً بجلسة MTProto.' });
      if (!enforceAccountScope(req, res, [accountId])) return;
      const out = await executeLiveForwarderAndInterceptorPass({ accountId, messagesPerSource, kind });
      return res.json(out);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل جولة الإعادة والاعتراض.' });
    }
  });

  // ---------------- Creation Tools: Batch Group & Channel Creator (MTProto) ----------------
  router.post('/creation/batch-create', async (req, res) => {
    try {
      const { accountId, chatType = 'supergroup', titles = [], about = '', delaySec = 4 } = (req.body ?? {}) as {
        accountId?: string;
        chatType?: 'supergroup' | 'channel';
        titles?: string[];
        about?: string;
        delaySec?: number;
      };
      if (!accountId) return res.status(400).json({ error: 'اختر حساباً متصلاً بجلسة MTProto.' });
      if (!enforceAccountScope(req, res, [accountId])) return;
      const out = await batchCreateTelegramChats({ accountId, chatType, titles, about, delaySec });
      return res.json({ ...out, destinations: opsRepo.listDestinations() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء المجموعات/القنوات.' });
    }
  });

  // ---------------- Orchestrator: REAL Workflow Chain Executor ----------------
  router.get('/workflows', (_req, res) => res.json({ workflows: opsRepo.listWorkflowChains() }));
  router.post('/workflows', (req, res) => {
    const { name, steps = [] } = req.body as { name?: string; steps?: Array<Record<string, unknown>> };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم سلسلة العمل مطلوب.' });
    const id = opsRepo.upsertWorkflowChain({ ...req.body, steps });
    return res.json({ id, workflows: opsRepo.listWorkflowChains() });
  });
  router.post('/workflows/:id/run', async (req, res) => {
    try {
    const wf = (opsRepo.listWorkflowChains() as Array<{ id: string; name: string; steps: Array<{ kind: string; label: string }> }>).find((w) => w.id === req.params.id);
    if (!wf) return res.status(404).json({ error: 'سلسلة العمل غير موجودة.' });
    const trace: Array<{ kind: string; label: string; ok: boolean; deferred?: boolean; status?: 'ok' | 'deferred' | 'failed'; detail: string }> = [];
    let halted = false;

    for (const step of wf.steps) {
      if (halted) break;
      if (step.kind === 'clean') {
        const leads = listLeads();
        const supp = (opsRepo.listSuppressionEntries() as Array<{ match_type: 'username' | 'phone' | 'userId' | 'keyword'; match_value: string }>).map((s) => ({
          matchType: s.match_type,
          matchValue: s.match_value,
        }));
        const resClean = runDataCleaningPipeline({ leads, suppressionList: supp });
        opsRepo.saveCleaningRun({
          mode: 'applied',
          qualityBefore: resClean.qualityBefore,
          qualityAfter: resClean.qualityAfter,
          inputCount: resClean.inputCount,
          outputCount: resClean.outputCount,
          removedBotsDeleted: resClean.removedBotsDeleted,
          normalizedPhones: resClean.normalizedPhones,
          normalizedUsernames: resClean.normalizedUsernames,
          deduplicatedCount: resClean.deduplicatedCount,
          suppressedCount: resClean.suppressedCount,
          invalidCount: resClean.invalidCount,
          hotCount: resClean.hotCount,
          warmCount: resClean.warmCount,
          coldCount: resClean.coldCount,
          snapshotLeads: leads,
        });
        const keepIds = new Set(resClean.cleanedLeads.map((l) => l.id));
        const removedIds = leads.filter((l) => !keepIds.has(l.id)).map((l) => l.id);
        if (removedIds.length > 0) clearLeadsByIds(removedIds);
        if (resClean.cleanedLeads.length > 0) upsertLeads(resClean.cleanedLeads);
        trace.push({
          kind: step.kind,
          label: step.label,
          ok: true,
          status: 'ok',
          detail: `تنظيف ${resClean.inputCount} → ${resClean.outputCount} (الجودة ${resClean.qualityBefore}% → ${resClean.qualityAfter}%)`,
        });
      } else if (step.kind === 'segment') {
        const leads = listLeads();
        const hot = leads.filter((l) => (l.aiScore ?? 0) >= 70).length;
        const warm = leads.filter((l) => (l.aiScore ?? 0) >= 40 && (l.aiScore ?? 0) < 70).length;
        trace.push({ kind: step.kind, label: step.label, ok: true, status: 'ok', detail: `فرز الشرائح: ${hot} ساخن · ${warm} دافئ من ${leads.length}.` });
      } else if (step.kind === 'condition_health') {
        const policy = opsRepo.getHealthPolicy();
        const accounts = listAccounts(false);
        const healthy = accounts.filter((a) => evaluateCircuitBreaker({
          state: a.state,
          healthScore: a.healthScore ?? a.trustScore ?? 0,
          consecutiveErrors: 0,
          floodWaitsInHour: a.floodWaitEvents24h ?? 0,
          policy,
        }) !== 'open').length;
        const ok = accounts.length === 0 ? false : healthy > 0;
        trace.push({
          kind: step.kind,
          label: step.label,
          ok,
          status: ok ? 'ok' : 'failed',
          detail: ok ? `اجتياز الشرط: ${healthy}/${accounts.length} حساب سليم.` : `توقفت السلسلة: لا توجد حسابات سليمة جاهزة (${healthy}/${accounts.length}).`,
        });
        if (!ok) halted = true;
      } else if (step.kind === 'notify') {
        const ev = await emitOperationalEvent({
          eventType: 'workflow.completed',
          severity: 'info',
          category: 'workflows',
          title: `تنفيذ سلسلة العمل: ${wf.name}`,
          message: `نُفّذت ${trace.length} خطوات سابقة في المنسّق الآلي.`,
          entityType: 'workflow',
          entityId: wf.id,
        });
        trace.push({
          kind: step.kind,
          label: step.label,
          ok: true,
          status: 'ok',
          detail: `أُصدر تنبيه تشغيلي (${ev.webhooksDispatched} Webhook${ev.telegramSent ? ' + تيليغرام' : ''}).`,
        });
      } else if (step.kind === 'scrape') {
        const activeAcc = listAccounts(false).find((a) => a.hasConnectedSession && !a.isDisabled && !a.isArchived && a.state === 'Active');
        const stepObj = step as unknown as { targets?: unknown; seconds?: unknown };
        const configuredTargets = Array.isArray(stepObj.targets)
          ? stepObj.targets.map((t) => String(t).trim()).filter(Boolean)
          : scraperRepo.listTargets().slice(0, 5).map((t) => (t.username ? `@${t.username.replace(/^@/, '')}` : t.title)).filter(Boolean);
        if (!activeAcc || configuredTargets.length === 0) {
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: false,
            deferred: true,
            status: 'deferred',
            detail: !activeAcc
              ? 'مؤجلة — لا توجد جلسة MTProto نشطة ومتصلة لإنشاء مهمة السحب.'
              : 'مؤجلة — لا توجد أهداف محفوظة في محرك السحب (أضف أهدافاً في وحدة 5.2 أولاً).',
          });
        } else {
          const job = scraperRepo.createJob({
            name: `سلسلة: ${wf.name}`,
            mode: 'public_list',
            targets: configuredTargets,
            accountIds: [activeAcc.id],
            timeWindow: '30d',
            targetLimit: 200,
            filters: {},
            dryRun: false,
          });
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: true,
            status: 'ok',
            detail: `أُنشئت مهمة سحب حقيقية (${job.id}) لـ ${configuredTargets.length} هدف بحساب ${activeAcc.phone}.`,
          });
        }
      } else if (step.kind === 'check_phones') {
        const phoneLeads = listLeads().filter((l) => Boolean(l.phone && l.phone.trim()));
        if (phoneLeads.length === 0) {
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: false,
            deferred: true,
            status: 'deferred',
            detail: 'مؤجلة — لا توجد أرقام هواتف مسجلة في قاعدة الجمهور لفحصها.',
          });
        } else {
          let validCount = 0;
          let invalidCount = 0;
          for (const lead of phoneLeads) {
            if (classifyPhoneSyntax(lead.phone || '') === 'valid') validCount++;
            else invalidCount++;
          }
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: true,
            status: 'ok',
            detail: `فحص صيغة ${phoneLeads.length} رقم: ${validCount} صالح · ${invalidCount} غير صالح (الفحص الحي على تيليغرام يتطلب جلسة متصلة من 6.4).`,
          });
        }
      } else if (step.kind === 'add_members' || step.kind === 'dm_campaign') {
        const leads = listLeads();
        const activeAcc = listAccounts(false).find((a) => a.hasConnectedSession && !a.isDisabled && !a.isArchived && a.state === 'Active');
        if (leads.length === 0) {
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: false,
            deferred: true,
            status: 'deferred',
            detail: 'مؤجلة — قاعدة الجمهور فارغة، اسحب أو استورد بيانات أولاً.',
          });
        } else {
          const isAdder = step.kind === 'add_members';
          const taskId = `wf-task-${step.kind}-${Date.now()}`;
          upsertTask({
            id: taskId,
            title: `${wf.name} — ${isAdder ? 'إضافة أعضاء' : 'حملة مراسلة'}`,
            module: isAdder ? 'adder' : 'messaging',
            status: 'paused',
            progress: 0,
            total: leads.length,
            activeAccountPhone: activeAcc?.phone ?? 'غير محدد',
            lastEvent: activeAcc
              ? 'جُدولت كمهمة متوقفة مؤقتاً للمراجعة والاعتماد قبل الإطلاق الحي.'
              : 'بانتظار ربط جلسة MTProto نشطة قبل التشغيل.',
            configJson: JSON.stringify({ workflowId: wf.id, createdByWorkflow: true, pausedForReview: true }),
          });
          trace.push({
            kind: step.kind,
            label: step.label,
            ok: true,
            status: 'ok',
            detail: `أُنشئت مهمة «${isAdder ? 'إضافة' : 'مراسلة'}» متوقفة للمراجعة (${taskId}) لـ ${leads.length} سجل في المراقب الحي.`,
          });
        }
      } else if (step.kind === 'wait') {
        const requestedSec = Math.max(0, Math.min(2, Number((step as { seconds?: unknown }).seconds ?? 1) || 1));
        if (requestedSec > 0) {
          await new Promise((resolve) => setTimeout(resolve, requestedSec * 1000));
        }
        trace.push({
          kind: step.kind,
          label: step.label,
          ok: true,
          status: 'ok',
          detail: `نُفّذت نقطة انتظار متزامنة (${requestedSec} ثانية) قبل متابعة السلسلة.`,
        });
      } else {
        trace.push({
          kind: step.kind,
          label: step.label,
          ok: false,
          deferred: true,
          status: 'deferred',
          detail: 'مؤجلة — نوع خطوة غير مدعوم للتنفيذ المباشر بعد.',
        });
      }
    }

    const executedCount = trace.filter((t) => t.status === 'ok').length;
    const deferredCount = trace.filter((t) => t.status === 'deferred').length;
    const summary = `${halted ? 'توقفت عند شرط الحماية' : deferredCount > 0 ? 'اكتمل جزئياً (خطوات مؤجلة)' : 'اكتمل التنفيذ'} (${executedCount} منفذة · ${deferredCount} مؤجلة من ${wf.steps.length}): ${trace.map((t) => `${t.label}: ${t.status === 'ok' ? '✓' : t.status === 'deferred' ? '⏸' : '✕'}`).join(' | ')}`;
    opsRepo.recordWorkflowRun(wf.id, summary);
    appendLogEntry('System', 'ops', `تشغيل سلسلة العمل «${wf.name}»: ${summary}`, halted || deferredCount > 0 ? 'warning' : 'info');
    return res.json({ ok: !halted, halted, deferredCount, executedCount, summary, trace, workflows: opsRepo.listWorkflowChains() });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل سلسلة العمل.' });
    }
  });
  router.delete('/workflows/:id', (req, res) => {
    opsRepo.deleteWorkflowChain(req.params.id);
    return res.json({ ok: true, workflows: opsRepo.listWorkflowChains() });
  });

  // ---------------- Unified Inbox: CRM Thread Meta & Operators ----------------
  router.get('/inbox/operators', (req, res) => {
    const pReq = req as PlatformRequest;
    const wsId = pReq.operatorContext?.activeWorkspaceId || 'ws-default';
    const members = platformRepo.listWorkspaceMembers(wsId);
    return res.json({
      operators: members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName || m.email,
        email: m.email,
        roleSlug: m.roleSlug,
      })),
    });
  });
  router.get('/inbox/crm-meta', (_req, res) => res.json({ meta: opsRepo.listCrmThreadMeta() }));
  router.patch('/inbox/crm-meta/:threadId', (req, res) => {
    const thread = getThreadById(req.params.threadId);
    if (!thread) {
      return res.status(404).json({ error: 'المحادثة غير موجودة في مساحة العمل الحالية.' });
    }
    if (thread.accountId && !thread.accountId.startsWith('bot-')) {
      if (!enforceAccountScope(req, res, thread.accountId)) return;
    }
    opsRepo.upsertCrmThreadMeta(req.params.threadId, req.body ?? {});
    return res.json({ ok: true, meta: opsRepo.listCrmThreadMeta() });
  });

  // ---------------- Analytics: Alerts Center & Sanitized Support Bundle ----------------
  router.get('/alerts', (_req, res) => res.json({ alerts: opsRepo.listOperationalAlerts() }));
  router.post('/alerts', (req, res) => {
    const { severity = 'warning', category = 'system', title, message } = req.body as {
      severity?: 'info' | 'warning' | 'critical';
      category?: string;
      title?: string;
      message?: string;
    };
    if (!title?.trim() || !message?.trim()) return res.status(400).json({ error: 'عنوان التنبيه والرسالة مطلوبان.' });
    const id = opsRepo.createOperationalAlert({ severity, category, title, message });
    return res.json({ id, alerts: opsRepo.listOperationalAlerts() });
  });
  router.patch('/alerts/:id', (req, res) => {
    const { status, snoozeUntil } = req.body as { status?: 'open' | 'acknowledged' | 'snoozed' | 'resolved'; snoozeUntil?: string | null };
    if (!status) return res.status(400).json({ error: 'الحالة مطلوبة.' });
    opsRepo.updateOperationalAlertStatus(req.params.id, status, snoozeUntil);
    return res.json({ ok: true, alerts: opsRepo.listOperationalAlerts() });
  });

  router.get('/diagnostics/support-bundle', (req, res) => {
    const ctx = (req as PlatformRequest).operatorContext;
    const canSeePhones = !ctx || hasSensitivePermission(ctx, 'view_phones');
    const accounts = listAccounts(false);
    const proxies = listProxies();
    const tasks = listTasks(false);
    const threads = listThreads();
    const logs = listLogs().slice(0, 100);
    return res.json({
      generatedAt: new Date().toISOString(),
      redactionNote: 'تم استبعاد جميع الجلسات النصية وكلمات المرور ومفاتيح API وبيانات اعتماد البروكسي بالكامل.',
      summary: {
        accountsTotal: accounts.length,
        accountsByState: accounts.reduce<Record<string, number>>((acc, a) => {
          acc[a.state] = (acc[a.state] ?? 0) + 1;
          return acc;
        }, {}),
        proxiesTotal: proxies.length,
        proxiesOnline: proxies.filter((p) => p.status === 'online').length,
        tasksTotal: tasks.length,
        threadsTotal: threads.length,
        alertsOpen: (opsRepo.listOperationalAlerts() as Array<{ status: string }>).filter((a) => a.status === 'open').length,
      },
      recentLogs: logs.map((l) => ({
        timestamp: l.timestamp,
        severity: l.severity,
        scenario: l.scenario,
        accountPhone: maskSensitivePhone(l.accountPhone, canSeePhones),
        actionTaken: l.actionTaken,
      })),
    });
  });

  // ---------------- Platform: Scoped API Keys, Signed Webhooks & Agent Safety ----------------
  router.get('/platform/agent-safety', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.agent_safety.read')) return;
    return res.json({ profile: opsRepo.getAgentSafetyProfile() });
  });
  router.put('/platform/agent-safety', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.agent_safety.update')) return;
    const { profile } = req.body as { profile?: string };
    if (profile !== 'readonly' && profile !== 'safe' && profile !== 'standard') {
      return res.status(400).json({ error: 'قيمة ملف الأمان غير صالحة (readonly | safe | standard).' });
    }
    const saved = opsRepo.saveAgentSafetyProfile(profile);
    appendLogEntry('System', 'ops', `تحديث ملف أمان الوكلاء إلى: ${saved}`, 'info');
    return res.json({ profile: saved });
  });

  const ALLOWED_API_KEY_SCOPES = new Set([
    'read:state',
    'read:logs',
    'read:leads',
    'write:leads',
    'read:inbox',
    'write:inbox',
    'write:campaigns',
    'manage:proxies',
  ]);
  const WEBHOOK_EVENT_PATTERN = /^(\*|[a-z]+\.(\*|[a-z0-9_-]+))$/i;

  router.get('/platform/api-keys', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.api_keys.read')) return;
    return res.json({ apiKeys: opsRepo.listPlatformApiKeys() });
  });
  router.post('/platform/api-keys', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.api_keys.create')) return;
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'platform_api_key', 'new')) return;
    const { name, scopes = ['read:state'], expiresAt = null } = req.body as { name?: string; scopes?: string[]; expiresAt?: string | null };
    if (!name?.trim()) return res.status(400).json({ error: 'اسم مفتاح API مطلوب.' });
    const cleanScopes = Array.isArray(scopes)
      ? Array.from(new Set(scopes.map((s) => String(s).trim()).filter(Boolean)))
      : [];
    if (cleanScopes.length === 0) {
      return res.status(400).json({ error: 'اختر نطاق صلاحيات واحداً على الأقل لمفتاح API.' });
    }
    const invalidScopes = cleanScopes.filter((s) => !ALLOWED_API_KEY_SCOPES.has(s));
    if (invalidScopes.length > 0) {
      return res.status(400).json({ error: `نطاقات API غير مسموح بها: ${invalidScopes.join(', ')}` });
    }
    const created = opsRepo.createPlatformApiKey({ name, scopes: cleanScopes, expiresAt });
    appendLogEntry('System', 'ops', `تم إنشاء مفتاح API بنطاق محدود: ${name.trim()} (${created.prefix}...)`, 'info');
    return res.json({ created, apiKeys: opsRepo.listPlatformApiKeys() });
  });
  router.post('/platform/api-keys/:id/revoke', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.api_keys.revoke')) return;
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'platform_api_key', req.params.id)) return;
    opsRepo.revokePlatformApiKey(req.params.id);
    return res.json({ ok: true, apiKeys: opsRepo.listPlatformApiKeys() });
  });

  router.get('/platform/webhooks', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.webhooks.read')) return;
    return res.json({
      endpoints: opsRepo.listWebhookEndpoints(),
      deliveries: opsRepo.listWebhookDeliveries(30),
    });
  });
  router.post('/platform/webhooks', async (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.webhooks.create')) return;
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'webhook', 'new')) return;
    try {
      const { name, url, events = ['*'] } = req.body as { name?: string; url?: string; events?: string[] };
      if (!name?.trim() || !url?.trim()) return res.status(400).json({ error: 'اسم ورابط Webhook مطلوبان.' });
      const cleanEvents = Array.isArray(events)
        ? Array.from(new Set(events.map((e) => String(e).trim()).filter(Boolean)))
        : [];
      if (cleanEvents.length === 0 || cleanEvents.some((e) => !WEBHOOK_EVENT_PATTERN.test(e))) {
        return res.status(400).json({ error: 'قائمة أحداث Webhook غير صالحة.' });
      }
      let parsed: URL;
      try {
        parsed = new URL(url.trim());
      } catch {
        return res.status(400).json({ error: 'صيغة رابط Webhook غير صالحة.' });
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return res.status(400).json({ error: 'يُسمح فقط ببروتوكول http أو https.' });
      }
      const hostCheck = await validateAndResolvePublicHost(parsed.hostname);
      if (!hostCheck.safe) {
        return res.status(400).json({ error: hostCheck.reason || 'عنوان Webhook يشير إلى مضيف محلي أو محظور.' });
      }
      const created = opsRepo.createWebhookEndpoint({ name, url: parsed.toString(), events: cleanEvents });
      return res.json({ created, endpoints: opsRepo.listWebhookEndpoints() });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء نقطة Webhook.' });
    }
  });
  router.post('/platform/webhooks/:id/test', async (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.webhooks.test')) return;
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'webhook', req.params.id)) return;
    const signed = opsRepo.signWebhookPayload(req.params.id, {
      event: 'webhook.test',
      timestamp: new Date().toISOString(),
      source: 'Ak-TeleHup',
    });
    if (!signed) return res.status(404).json({ error: 'نقطة Webhook غير موجودة.' });
    try {
      const parsed = new URL(signed.url);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('يُسمح فقط ببروتوكول http أو https.');
      }
      const hostCheck = await validateAndResolvePublicHost(parsed.hostname);
      if (!hostCheck.safe || !hostCheck.address || !hostCheck.family) {
        throw new Error(hostCheck.reason || 'عنوان Webhook محظور أمنياً (SSRF protection).');
      }
      const response = await postJsonPinned({
        url: signed.url,
        body: signed.body,
        timeoutMs: 10_000,
        resolvedAddress: hostCheck.address,
        resolvedFamily: hostCheck.family,
        headers: {
          'Content-Type': 'application/json',
          'X-AkTeleHup-Signature': `sha256=${signed.signature}`,
          'X-AkTeleHup-Timestamp': signed.timestamp,
          'X-AkTeleHup-Event': 'webhook.test',
        },
      });
      const ok = response.status >= 200 && response.status < 300;
      opsRepo.recordWebhookDelivery({
        endpointId: req.params.id,
        eventType: 'webhook.test',
        payloadJson: signed.body,
        signature: signed.signature,
        httpStatus: response.status,
        ok,
        errorMessage: ok ? null : `HTTP ${response.status}`,
      });
      return res.json({ ok, httpStatus: response.status, deliveries: opsRepo.listWebhookDeliveries(30) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل التسليم';
      opsRepo.recordWebhookDelivery({
        endpointId: req.params.id,
        eventType: 'webhook.test',
        payloadJson: signed.body,
        signature: signed.signature,
        httpStatus: null,
        ok: false,
        errorMessage: msg,
      });
      return res.json({ ok: false, error: msg, deliveries: opsRepo.listWebhookDeliveries(30) });
    }
  });
  router.delete('/platform/webhooks/:id', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.webhooks.delete')) return;
    if (!enforceSensitivePermission(req, res, 'manage_api_keys', 'webhook', req.params.id)) return;
    opsRepo.deleteWebhookEndpoint(req.params.id);
    return res.json({ ok: true, endpoints: opsRepo.listWebhookEndpoints() });
  });

  // ---------------- Full Cross-Domain Analytics, Cost/ROI, Reports & Quotas ----------------
  router.get('/analytics/full', (_req, res) => {
    const accounts = listAccounts(false);
    const proxies = listProxies();
    const leads = listLeads();
    const threads = listThreads();
    const tasks = listTasks(false);
    const crmMeta = opsRepo.listCrmThreadMeta() as Array<{ deal_stage?: string; deal_value?: number }>;
    const alerts = opsRepo.listOperationalAlerts() as Array<{ status?: string; severity?: string }>;
    const destinations = opsRepo.listDestinations() as Array<{ member_count?: number; capacity_limit?: number }>;
    const costSettings = opsRepo.getCostSettings() as Record<string, number>;
    const crmFunnel = computeCrmFunnel(crmMeta);
    const membersAdded = accounts.reduce((sum, a) => sum + (a.dailyAddsUsed ?? 0), 0);
    const repliesCount = threads.filter((t) => t.status === 'replied' || t.status === 'converted').length;
    const costRoi = computeCostAndRoi({
      accountsCostUsd: costSettings.accounts_cost_usd ?? 0,
      proxiesCostUsd: costSettings.proxies_cost_usd ?? 0,
      aiBudgetUsd: costSettings.ai_budget_usd ?? 0,
      otherCostUsd: costSettings.other_cost_usd ?? 0,
      monthlyBudgetCapUsd: costSettings.monthly_budget_cap_usd ?? 0,
      leadsCount: leads.length,
      repliesCount,
      membersAdded,
      wonRevenueUsd: crmFunnel.wonValue,
    });
    const avgHealthScore = accounts.length
      ? Math.round(accounts.reduce((s, a) => s + (a.healthScore ?? a.trustScore ?? 0), 0) / accounts.length)
      : 0;
    const onlineProxies = proxies.filter((p) => p.status === 'online').length;
    const coveredAccounts = accounts.filter((a) => Boolean(a.proxyId)).length;
    return res.json({
      avgHealthScore,
      proxyCoverage: computeProxyCoverage({ totalAccounts: accounts.length, coveredAccounts }),
      proxiesOnline: onlineProxies,
      proxiesTotal: proxies.length,
      leadsBreakdown: computeLeadQualityBreakdown(leads),
      sourceRanking: computeSourceQualityRanking(leads),
      crmFunnel,
      costSettings,
      costRoi,
      destinationsSummary: {
        count: destinations.length,
        totalMembers: destinations.reduce((s, d) => s + Number(d.member_count ?? 0), 0),
        totalCapacity: destinations.reduce((s, d) => s + Number(d.capacity_limit ?? 0), 0),
      },
      alertsSummary: {
        open: alerts.filter((a) => a.status === 'open').length,
        critical: alerts.filter((a) => a.severity === 'critical' && a.status !== 'resolved').length,
        resolved: alerts.filter((a) => a.status === 'resolved').length,
      },
      channelReputationCount: opsRepo.listChannelReputation().length,
      tasksTotal: tasks.length,
      errorDictionary: ERROR_DICTIONARY,
      savedReports: opsRepo.listSavedReports(),
    });
  });

  router.get('/analytics/cost-settings', (_req, res) => {
    return res.json({ costSettings: opsRepo.getCostSettings() });
  });
  router.put('/analytics/cost-settings', (req, res) => {
    const saved = opsRepo.saveCostSettings(req.body ?? {});
    return res.json({ costSettings: saved });
  });

  router.get('/analytics/reports', (_req, res) => {
    return res.json({ reports: opsRepo.listSavedReports() });
  });
  router.post('/analytics/reports/:preset', (req, res) => {
    const valid: ReportPresetId[] = ['daily-ops', 'weekly-health', 'campaign-summary', 'data-quality', 'compliance-pack'];
    const preset = req.params.preset as ReportPresetId;
    if (!valid.includes(preset)) {
      return res.status(400).json({ error: 'نوع التقرير غير صالح.' });
    }
    const accounts = listAccounts(false);
    const proxies = listProxies();
    const leads = listLeads();
    const alerts = opsRepo.listOperationalAlerts() as Array<{ status?: string }>;
    const crmMeta = opsRepo.listCrmThreadMeta() as Array<{ deal_stage?: string; deal_value?: number }>;
    const activeWsId = (req as PlatformRequest).operatorContext?.activeWorkspaceId || 'ws-default';
    const report = buildAnalyticsReportPreset(preset, {
      workspaceId: activeWsId,
      accountsCount: accounts.length,
      activeAccounts: accounts.filter((a) => a.state === 'Active').length,
      avgHealthScore: accounts.length
        ? Math.round(accounts.reduce((s, a) => s + (a.healthScore ?? a.trustScore ?? 0), 0) / accounts.length)
        : 0,
      proxiesCount: proxies.length,
      onlineProxies: proxies.filter((p) => p.status === 'online').length,
      leadsBreakdown: computeLeadQualityBreakdown(leads),
      crmFunnel: computeCrmFunnel(crmMeta),
      suppressionCount: opsRepo.listSuppressionEntries().length,
      erasureCount: opsRepo.listErasureLog().length,
      alertsOpen: alerts.filter((a) => a.status === 'open').length,
      tasksCount: listTasks(false).length,
    });
    const id = opsRepo.saveGeneratedReport({ preset, titleAr: report.titleAr, payload: report as Record<string, unknown> });
    return res.json({ id, report, reports: opsRepo.listSavedReports() });
  });

  router.get('/platform/health-quotas', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.platform.health_quotas')) return;
    const ent = resolveWorkspaceEntitlements('private_unlimited');
    const accounts = listAccounts(false);
    const proxies = listProxies();
    const webhooks = opsRepo.listWebhookEndpoints();
    const workflows = opsRepo.listWorkflowChains();
    const mem = process.memoryUsage();
    return res.json({
      status: 'healthy',
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      memoryHeapMb: Math.round(mem.heapUsed / (1024 * 1024)),
      entitlements: ent,
      usage: {
        accounts: accounts.length,
        proxies: proxies.length,
        webhooks: webhooks.length,
        workflows: workflows.length,
        apiKeys: opsRepo.listPlatformApiKeys().filter((k: unknown) => !(k as { revoked?: number }).revoked).length,
      },
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      encryptionKeyConfigured: Boolean(process.env.OMNI_ENCRYPTION_KEY),
    });
  });

  // ---------------- Analytics CSV Export & External Notifications / Retention ----------------
  router.get('/analytics/export-csv', (req, res) => {
    const kind = String(req.query.kind || 'leads');
    if (!enforceSensitivePermission(req, res, 'bulk_export', 'analytics_csv', kind)) return;
    let filename = `ak-telehup-${kind}.csv`;
    let csv = '';
    if (kind === 'sources') {
      const rows = computeSourceQualityRanking(listLeads()).map((s) => [s.sourceGroup, s.total, s.usernamePct, s.photoPct, s.bioPct, s.activePct, s.qualityScore]);
      csv = buildCsvDocument(['المصدر', 'العدد', 'يوزرنيم %', 'صورة %', 'نبذة %', 'نشط %', 'جودة المصدر'], rows);
    } else if (kind === 'crm') {
      const funnel = computeCrmFunnel(opsRepo.listCrmThreadMeta() as Array<{ deal_stage?: string; deal_value?: number }>);
      csv = buildCsvDocument(
        ['المرحلة', 'عدد الصفقات', 'إجمالي القيمة ($)'],
        funnel.stages.map((s) => [s.labelAr, s.count, s.totalValue])
      );
    } else if (kind === 'errors') {
      csv = buildCsvDocument(
        ['الرمز', 'الفئة', 'يحتسب كخطأ حساب', 'المعنى', 'الإجراء التلقائي', 'توصية المشغل'],
        ERROR_DICTIONARY.map((e) => [e.code, e.category, e.countsAsAccountError ? 'نعم' : 'لا', e.meaningAr, e.autoActionAr, e.operatorActionAr])
      );
    } else {
      const ctx = (req as PlatformRequest).operatorContext;
      const canSeePhones = !ctx || hasSensitivePermission(ctx, 'view_phones');
      filename = 'ak-telehup-leads.csv';
      csv = buildCsvDocument(
        ['userId', 'username', 'displayName', 'phone', 'sourceGroup', 'aiScore', 'lastSeen'],
        listLeads().map((l) => [
          l.userId,
          l.username,
          l.displayName,
          maskSensitivePhone(l.phone ?? '', canSeePhones),
          l.sourceGroup,
          l.aiScore ?? 0,
          l.lastSeen,
        ])
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  });

  router.get('/platform/notifications', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.notifications.read')) return;
    return res.json({ settings: opsRepo.getNotificationSettings() });
  });
  router.put('/platform/notifications', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.notifications.update')) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (
      body.minSeverity !== undefined &&
      body.minSeverity !== 'info' &&
      body.minSeverity !== 'warning' &&
      body.minSeverity !== 'critical'
    ) {
      return res.status(400).json({ error: 'قيمة الحد الأدنى للخطورة غير صالحة (info | warning | critical).' });
    }
    const updated = opsRepo.saveNotificationSettings(body);
    return res.json({ settings: updated });
  });
  router.post('/platform/notifications/test', async (req, res) => {
    try {
      if (!requireOwnerOrAdmin(req, res, 'ops.notifications.test')) return;
      const s = opsRepo.getNotificationSettings();
      const token = opsRepo.getUnsealedNotificationBotToken();
      if (!token || !s.telegramChatId) {
        return res.status(400).json({ error: 'أدخل توكن بوت تيليغرام ومعرف المحادثة (chat_id) واحفظ الإعدادات أولاً.' });
      }
      const out = await sendTelegramAlertMessage({
        botToken: token,
        chatId: s.telegramChatId,
        text: `✅ رسالة اختبار من Ak-TeleHup\nقناة التنبيهات الخارجية متصلة وتعمل بنجاح (${new Date().toISOString()}).`,
      });
      if (!out.ok) return res.status(400).json({ error: out.error });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إرسال رسالة الاختبار.' });
    }
  });
  router.post('/platform/retention/prune-now', (req, res) => {
    if (!requireOwnerOrAdmin(req, res, 'ops.retention.prune')) return;
    const s = opsRepo.getNotificationSettings();
    const result = opsRepo.pruneExpiredOperationalRows(s.retentionDays);
    return res.json({ ok: true, result, settings: opsRepo.getNotificationSettings() });
  });

  return router;
}
