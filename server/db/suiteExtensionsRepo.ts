import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface SuiteExtRepoDeps {
  db: DatabaseSync;
  getWorkspaceId: () => string;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  try {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function createSuiteExtensionsRepository({ db, getWorkspaceId }: SuiteExtRepoDeps) {
  const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 12)}`;

  // 1. Group Scenarios
  const listScenarios = () => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_group_scenarios WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      targetChat: String(r.target_chat),
      accountIds: safeJsonParse<string[]>(r.account_ids_json, []),
      scriptText: String(r.script_text),
      defaultDelaySec: Number(r.default_delay_sec ?? 15),
      jitterPct: Number(r.jitter_pct ?? 25),
      reactionEmoji: String(r.reaction_emoji ?? ''),
      status: String(r.status ?? 'idle'),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      createdAt: String(r.created_at),
    }));
  };

  const getScenarioById = (id: string) => listScenarios().find((s) => s.id === id) || null;

  const upsertScenario = (input: {
    id?: string;
    name: string;
    targetChat: string;
    accountIds: string[];
    scriptText: string;
    defaultDelaySec?: number;
    jitterPct?: number;
    reactionEmoji?: string;
  }) => {
    const ws = getWorkspaceId();
    const id = input.id?.trim() || newId('scn');
    const now = new Date().toISOString();
    const delay = Math.max(3, Math.min(300, Math.floor(input.defaultDelaySec ?? 15)));
    const jitter = Math.max(0, Math.min(80, Math.floor(input.jitterPct ?? 25)));
    db.prepare(`
      INSERT INTO suite_group_scenarios
        (id, workspace_id, name, target_chat, account_ids_json, script_text, default_delay_sec, jitter_pct, reaction_emoji, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        target_chat = excluded.target_chat,
        account_ids_json = excluded.account_ids_json,
        script_text = excluded.script_text,
        default_delay_sec = excluded.default_delay_sec,
        jitter_pct = excluded.jitter_pct,
        reaction_emoji = excluded.reaction_emoji
      WHERE suite_group_scenarios.workspace_id = excluded.workspace_id
    `).run(
      id,
      ws,
      input.name.trim(),
      input.targetChat.trim(),
      JSON.stringify(input.accountIds),
      input.scriptText,
      delay,
      jitter,
      (input.reactionEmoji || '').trim(),
      now
    );
    return getScenarioById(id)!;
  };

  const deleteScenario = (id: string) => {
    const ws = getWorkspaceId();
    db.prepare('DELETE FROM suite_scenario_runs WHERE scenario_id = ? AND workspace_id = ?').run(id, ws);
    db.prepare('DELETE FROM suite_group_scenarios WHERE id = ? AND workspace_id = ?').run(id, ws);
  };

  const updateScenarioStatus = (id: string, status: string, lastRunAt?: string | null) => {
    const ws = getWorkspaceId();
    if (lastRunAt !== undefined) {
      db.prepare('UPDATE suite_group_scenarios SET status = ?, last_run_at = ? WHERE id = ? AND workspace_id = ?').run(status, lastRunAt, id, ws);
    } else {
      db.prepare('UPDATE suite_group_scenarios SET status = ? WHERE id = ? AND workspace_id = ?').run(status, id, ws);
    }
  };

  const recordScenarioRun = (input: {
    id?: string;
    scenarioId: string;
    status: string;
    stepsTotal: number;
    stepsSent: number;
    stepsFailed: number;
    logs: Array<{ step: number; accountId: string; text: string; ok: boolean; detail: string; at: string }>;
    finishedAt?: string | null;
  }) => {
    const ws = getWorkspaceId();
    const id = input.id || newId('srun');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO suite_scenario_runs
        (id, workspace_id, scenario_id, status, steps_total, steps_sent, steps_failed, log_json, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        steps_total = excluded.steps_total,
        steps_sent = excluded.steps_sent,
        steps_failed = excluded.steps_failed,
        log_json = excluded.log_json,
        finished_at = excluded.finished_at
      WHERE suite_scenario_runs.workspace_id = excluded.workspace_id
    `).run(
      id,
      ws,
      input.scenarioId,
      input.status,
      input.stepsTotal,
      input.stepsSent,
      input.stepsFailed,
      JSON.stringify(input.logs.slice(-120)),
      now,
      input.finishedAt ?? null
    );
    return id;
  };

  const listScenarioRuns = (limit = 20) => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_scenario_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT ?')
      .all(ws, Math.max(1, Math.min(100, limit))) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      scenarioId: String(r.scenario_id),
      status: String(r.status),
      stepsTotal: Number(r.steps_total ?? 0),
      stepsSent: Number(r.steps_sent ?? 0),
      stepsFailed: Number(r.steps_failed ?? 0),
      logs: safeJsonParse<Array<Record<string, unknown>>>(r.log_json, []),
      startedAt: String(r.started_at),
      finishedAt: r.finished_at ? String(r.finished_at) : null,
    }));
  };

  // 2. Live Keyword Monitors
  const listMonitors = () => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_keyword_monitors WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      accountId: String(r.account_id),
      targetChats: safeJsonParse<string[]>(r.target_chats_json, []),
      includeKeywords: safeJsonParse<string[]>(r.include_keywords_json, []),
      excludeKeywords: safeJsonParse<string[]>(r.exclude_keywords_json, []),
      useRegex: Boolean(r.use_regex),
      saveToDbId: r.save_to_db_id ? String(r.save_to_db_id) : null,
      webhookUrl: r.webhook_url ? String(r.webhook_url) : null,
      createAlert: Boolean(r.create_alert),
      enabled: Boolean(r.enabled),
      lastMessageIds: safeJsonParse<Record<string, number>>(r.last_message_ids_json, {}),
      hitsCount: Number(r.hits_count ?? 0),
      lastPollAt: r.last_poll_at ? String(r.last_poll_at) : null,
      createdAt: String(r.created_at),
    }));
  };

  const getMonitorById = (id: string) => listMonitors().find((m) => m.id === id) || null;

  const upsertMonitor = (input: {
    id?: string;
    name: string;
    accountId: string;
    targetChats: string[];
    includeKeywords: string[];
    excludeKeywords?: string[];
    useRegex?: boolean;
    saveToDbId?: string | null;
    webhookUrl?: string | null;
    createAlert?: boolean;
    enabled?: boolean;
  }) => {
    const ws = getWorkspaceId();
    const id = input.id?.trim() || newId('kwm');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO suite_keyword_monitors
        (id, workspace_id, name, account_id, target_chats_json, include_keywords_json, exclude_keywords_json,
         use_regex, save_to_db_id, webhook_url, create_alert, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        account_id = excluded.account_id,
        target_chats_json = excluded.target_chats_json,
        include_keywords_json = excluded.include_keywords_json,
        exclude_keywords_json = excluded.exclude_keywords_json,
        use_regex = excluded.use_regex,
        save_to_db_id = excluded.save_to_db_id,
        webhook_url = excluded.webhook_url,
        create_alert = excluded.create_alert,
        enabled = excluded.enabled
      WHERE suite_keyword_monitors.workspace_id = excluded.workspace_id
    `).run(
      id,
      ws,
      input.name.trim(),
      input.accountId,
      JSON.stringify(input.targetChats),
      JSON.stringify(input.includeKeywords),
      JSON.stringify(input.excludeKeywords ?? []),
      input.useRegex ? 1 : 0,
      input.saveToDbId || null,
      input.webhookUrl?.trim() || null,
      input.createAlert !== false ? 1 : 0,
      input.enabled !== false ? 1 : 0,
      now
    );
    return getMonitorById(id)!;
  };

  const deleteMonitor = (id: string) => {
    const ws = getWorkspaceId();
    db.prepare('DELETE FROM suite_keyword_hits WHERE monitor_id = ? AND workspace_id = ?').run(id, ws);
    db.prepare('DELETE FROM suite_keyword_monitors WHERE id = ? AND workspace_id = ?').run(id, ws);
  };

  const updateMonitorState = (id: string, lastMessageIds: Record<string, number>, addedHits: number) => {
    const ws = getWorkspaceId();
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE suite_keyword_monitors
      SET last_message_ids_json = ?, hits_count = hits_count + ?, last_poll_at = ?
      WHERE id = ? AND workspace_id = ?
    `).run(JSON.stringify(lastMessageIds), addedHits, now, id, ws);
  };

  const insertKeywordHit = (hit: {
    monitorId: string;
    chatHandle: string;
    messageId: number;
    senderId?: string | null;
    senderUsername?: string | null;
    senderName?: string | null;
    matchedKeyword: string;
    messageText: string;
    leadSaved?: boolean;
    webhookSent?: boolean;
  }): boolean => {
    const ws = getWorkspaceId();
    const info = db
      .prepare(`
        INSERT OR IGNORE INTO suite_keyword_hits
          (id, workspace_id, monitor_id, chat_handle, message_id, sender_id, sender_username, sender_name,
           matched_keyword, message_text, lead_saved, webhook_sent, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        newId('hit'),
        ws,
        hit.monitorId,
        hit.chatHandle,
        hit.messageId,
        hit.senderId || null,
        hit.senderUsername || null,
        hit.senderName || null,
        hit.matchedKeyword,
        hit.messageText.slice(0, 1200),
        hit.leadSaved ? 1 : 0,
        hit.webhookSent ? 1 : 0,
        new Date().toISOString()
      );
    return Number(info.changes ?? 0) > 0;
  };

  const listKeywordHits = (monitorId?: string, limit = 100) => {
    const ws = getWorkspaceId();
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = monitorId
      ? (db
          .prepare('SELECT * FROM suite_keyword_hits WHERE workspace_id = ? AND monitor_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(ws, monitorId, safeLimit) as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM suite_keyword_hits WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(ws, safeLimit) as Record<string, unknown>[]);
    return rows.map((r) => ({
      id: String(r.id),
      monitorId: String(r.monitor_id),
      chatHandle: String(r.chat_handle),
      messageId: Number(r.message_id),
      senderId: r.sender_id ? String(r.sender_id) : null,
      senderUsername: r.sender_username ? String(r.sender_username) : null,
      senderName: r.sender_name ? String(r.sender_name) : null,
      matchedKeyword: String(r.matched_keyword),
      messageText: String(r.message_text),
      leadSaved: Boolean(r.lead_saved),
      webhookSent: Boolean(r.webhook_sent),
      createdAt: String(r.created_at),
    }));
  };

  // 3. Discovered Chats (Keyword Bulk & Geo Nearby)
  const insertDiscoveredChats = (
    items: Array<{
      discoveryType: 'keyword' | 'geo';
      queryLabel: string;
      chatId: string;
      title: string;
      username?: string | null;
      participantsCount?: number;
      isBroadcast?: boolean;
      hasComments?: boolean;
      lat?: number | null;
      lng?: number | null;
    }>
  ) => {
    const ws = getWorkspaceId();
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO suite_discovered_chats
        (id, workspace_id, discovery_type, query_label, chat_id, title, username, participants_count,
         is_broadcast, has_comments, lat, lng, saved_to_targets, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);
    for (const item of items) {
      stmt.run(
        newId('dsc'),
        ws,
        item.discoveryType,
        item.queryLabel.slice(0, 120),
        String(item.chatId),
        item.title.slice(0, 200),
        item.username || null,
        Number(item.participantsCount ?? 0),
        item.isBroadcast ? 1 : 0,
        item.hasComments ? 1 : 0,
        item.lat ?? null,
        item.lng ?? null,
        now
      );
    }
  };

  const listDiscoveredChats = (discoveryType?: 'keyword' | 'geo', limit = 150) => {
    const ws = getWorkspaceId();
    const safeLimit = Math.max(1, Math.min(400, limit));
    const rows = discoveryType
      ? (db
          .prepare('SELECT * FROM suite_discovered_chats WHERE workspace_id = ? AND discovery_type = ? ORDER BY created_at DESC LIMIT ?')
          .all(ws, discoveryType, safeLimit) as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM suite_discovered_chats WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(ws, safeLimit) as Record<string, unknown>[]);
    return rows.map((r) => ({
      id: String(r.id),
      discoveryType: String(r.discovery_type) as 'keyword' | 'geo',
      queryLabel: String(r.query_label),
      chatId: String(r.chat_id),
      title: String(r.title),
      username: r.username ? String(r.username) : null,
      participantsCount: Number(r.participants_count ?? 0),
      isBroadcast: Boolean(r.is_broadcast),
      hasComments: Boolean(r.has_comments),
      lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : null,
      lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : null,
      savedToTargets: Boolean(r.saved_to_targets),
      createdAt: String(r.created_at),
    }));
  };

  const markDiscoveredSaved = (ids: string[]) => {
    if (ids.length === 0) return;
    const ws = getWorkspaceId();
    const stmt = db.prepare('UPDATE suite_discovered_chats SET saved_to_targets = 1 WHERE id = ? AND workspace_id = ?');
    for (const id of ids) stmt.run(id, ws);
  };

  const deleteDiscoveredChat = (id: string) => {
    const ws = getWorkspaceId();
    db.prepare('DELETE FROM suite_discovered_chats WHERE id = ? AND workspace_id = ?').run(id, ws);
  };

  // 4. Media Templates (Voice / Video Note)
  const listMediaTemplates = () => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_media_templates WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      mediaType: String(r.media_type) as 'voice' | 'video_note' | 'audio' | 'video',
      mimeType: String(r.mime_type),
      fileName: String(r.file_name),
      storageKey: String(r.storage_key),
      durationSec: Number(r.duration_sec ?? 0),
      sizeBytes: Number(r.size_bytes ?? 0),
      captionTemplate: String(r.caption_template ?? ''),
      createdAt: String(r.created_at),
    }));
  };

  const getMediaTemplateById = (id: string) => listMediaTemplates().find((m) => m.id === id) || null;

  const insertMediaTemplate = (input: {
    name: string;
    mediaType: 'voice' | 'video_note' | 'audio' | 'video';
    mimeType: string;
    fileName: string;
    storageKey: string;
    durationSec?: number;
    sizeBytes: number;
    captionTemplate?: string;
  }) => {
    const ws = getWorkspaceId();
    const id = newId('med');
    db.prepare(`
      INSERT INTO suite_media_templates
        (id, workspace_id, name, media_type, mime_type, file_name, storage_key, duration_sec, size_bytes, caption_template, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      ws,
      input.name.trim(),
      input.mediaType,
      input.mimeType,
      input.fileName.slice(0, 160),
      input.storageKey,
      Math.max(0, Math.floor(input.durationSec ?? 0)),
      Math.max(0, Math.floor(input.sizeBytes)),
      (input.captionTemplate || '').slice(0, 1000),
      new Date().toISOString()
    );
    return getMediaTemplateById(id)!;
  };

  const deleteMediaTemplate = (id: string) => {
    const ws = getWorkspaceId();
    db.prepare('DELETE FROM suite_media_templates WHERE id = ? AND workspace_id = ?').run(id, ws);
  };

  // 5. Full Channel Cloner & Live Mirroring
  const listClonerJobs = () => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_cloner_jobs WHERE workspace_id = ? ORDER BY created_at DESC')
      .all(ws) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      accountId: String(r.account_id),
      sourceChat: String(r.source_chat),
      destChat: String(r.dest_chat),
      mode: String(r.mode) as 'archive' | 'live',
      includeMedia: Boolean(r.include_media),
      respectNoForwards: Boolean(r.respect_noforwards),
      linkReplaceFrom: String(r.link_replace_from ?? ''),
      linkReplaceTo: String(r.link_replace_to ?? ''),
      stopWords: safeJsonParse<string[]>(r.stop_words_json, []),
      regexReplaceFrom: String(r.regex_replace_from ?? ''),
      regexReplaceTo: String(r.regex_replace_to ?? ''),
      footerText: String(r.footer_text ?? ''),
      batchLimit: Number(r.batch_limit ?? 25),
      liveEnabled: Boolean(r.live_enabled),
      intervalSec: Number(r.interval_sec ?? 120),
      lastSourceMsgId: Number(r.last_source_msg_id ?? 0),
      copiedCount: Number(r.copied_count ?? 0),
      skippedCount: Number(r.skipped_count ?? 0),
      status: String(r.status ?? 'idle'),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      createdAt: String(r.created_at),
    }));
  };

  const getClonerJobById = (id: string) => listClonerJobs().find((j) => j.id === id) || null;

  const upsertClonerJob = (input: {
    id?: string;
    name: string;
    accountId: string;
    sourceChat: string;
    destChat: string;
    mode?: 'archive' | 'live';
    includeMedia?: boolean;
    respectNoForwards?: boolean;
    linkReplaceFrom?: string;
    linkReplaceTo?: string;
    stopWords?: string[];
    regexReplaceFrom?: string;
    regexReplaceTo?: string;
    footerText?: string;
    batchLimit?: number;
    liveEnabled?: boolean;
    intervalSec?: number;
  }) => {
    const ws = getWorkspaceId();
    const id = input.id?.trim() || newId('cln');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO suite_cloner_jobs
        (id, workspace_id, name, account_id, source_chat, dest_chat, mode, include_media, respect_noforwards,
         link_replace_from, link_replace_to, stop_words_json, regex_replace_from, regex_replace_to, footer_text,
         batch_limit, live_enabled, interval_sec, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        account_id = excluded.account_id,
        source_chat = excluded.source_chat,
        dest_chat = excluded.dest_chat,
        mode = excluded.mode,
        include_media = excluded.include_media,
        respect_noforwards = excluded.respect_noforwards,
        link_replace_from = excluded.link_replace_from,
        link_replace_to = excluded.link_replace_to,
        stop_words_json = excluded.stop_words_json,
        regex_replace_from = excluded.regex_replace_from,
        regex_replace_to = excluded.regex_replace_to,
        footer_text = excluded.footer_text,
        batch_limit = excluded.batch_limit,
        live_enabled = excluded.live_enabled,
        interval_sec = excluded.interval_sec
      WHERE suite_cloner_jobs.workspace_id = excluded.workspace_id
    `).run(
      id,
      ws,
      input.name.trim(),
      input.accountId,
      input.sourceChat.trim(),
      input.destChat.trim(),
      input.mode === 'live' ? 'live' : 'archive',
      input.includeMedia !== false ? 1 : 0,
      input.respectNoForwards !== false ? 1 : 0,
      (input.linkReplaceFrom || '').trim(),
      (input.linkReplaceTo || '').trim(),
      JSON.stringify(input.stopWords ?? []),
      input.regexReplaceFrom || '',
      input.regexReplaceTo || '',
      input.footerText || '',
      Math.max(1, Math.min(200, Math.floor(input.batchLimit ?? 25))),
      input.liveEnabled ? 1 : 0,
      Math.max(30, Math.min(3600, Math.floor(input.intervalSec ?? 120))),
      now
    );
    return getClonerJobById(id)!;
  };

  const deleteClonerJob = (id: string) => {
    const ws = getWorkspaceId();
    db.prepare('DELETE FROM suite_cloner_map WHERE job_id = ? AND workspace_id = ?').run(id, ws);
    db.prepare('DELETE FROM suite_cloner_jobs WHERE id = ? AND workspace_id = ?').run(id, ws);
  };

  const hasClonedMsg = (jobId: string, sourceMsgId: number): boolean => {
    const row = db
      .prepare('SELECT 1 FROM suite_cloner_map WHERE job_id = ? AND source_msg_id = ? LIMIT 1')
      .get(jobId, sourceMsgId);
    return Boolean(row);
  };

  const recordClonedMsg = (jobId: string, sourceMsgId: number, destMsgId: number | null, status: string) => {
    const ws = getWorkspaceId();
    db.prepare(`
      INSERT OR IGNORE INTO suite_cloner_map (id, workspace_id, job_id, source_msg_id, dest_msg_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(newId('cmp'), ws, jobId, sourceMsgId, destMsgId, status, new Date().toISOString());
  };

  const updateClonerProgress = (
    id: string,
    patch: { lastSourceMsgId?: number; copiedAdd?: number; skippedAdd?: number; status: string }
  ) => {
    const ws = getWorkspaceId();
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE suite_cloner_jobs
      SET last_source_msg_id = MAX(last_source_msg_id, ?),
          copied_count = copied_count + ?,
          skipped_count = skipped_count + ?,
          status = ?,
          last_run_at = ?
      WHERE id = ? AND workspace_id = ?
    `).run(
      patch.lastSourceMsgId ?? 0,
      patch.copiedAdd ?? 0,
      patch.skippedAdd ?? 0,
      patch.status,
      now,
      id,
      ws
    );
  };

  // 6. Stories Archive
  const insertStoryRecord = (rec: {
    accountId: string;
    sourcePeer: string;
    storyId: number;
    caption: string;
    mediaType: string;
    hasMedia: boolean;
    destPeer?: string | null;
    reposted: boolean;
    status: string;
    note?: string;
  }) => {
    const ws = getWorkspaceId();
    const id = newId('str');
    db.prepare(`
      INSERT INTO suite_story_archive
        (id, workspace_id, account_id, source_peer, story_id, caption, media_type, has_media, dest_peer, reposted, status, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      ws,
      rec.accountId,
      rec.sourcePeer,
      rec.storyId,
      rec.caption.slice(0, 1200),
      rec.mediaType,
      rec.hasMedia ? 1 : 0,
      rec.destPeer || null,
      rec.reposted ? 1 : 0,
      rec.status,
      (rec.note || '').slice(0, 500),
      new Date().toISOString()
    );
    return id;
  };

  const listStoryArchive = (limit = 100) => {
    const ws = getWorkspaceId();
    const rows = db
      .prepare('SELECT * FROM suite_story_archive WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(ws, Math.max(1, Math.min(300, limit))) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      accountId: String(r.account_id),
      sourcePeer: String(r.source_peer),
      storyId: Number(r.story_id),
      caption: String(r.caption ?? ''),
      mediaType: String(r.media_type ?? 'none'),
      hasMedia: Boolean(r.has_media),
      destPeer: r.dest_peer ? String(r.dest_peer) : null,
      reposted: Boolean(r.reposted),
      status: String(r.status),
      note: String(r.note ?? ''),
      createdAt: String(r.created_at),
    }));
  };

  // 7. Admin Helpers (Automated Invite via Admin)
  const upsertAdminHelper = (row: {
    destChat: string;
    accountId: string;
    isCreator: boolean;
    canInviteUsers: boolean;
    status: string;
    lastError?: string | null;
  }) => {
    const ws = getWorkspaceId();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO suite_admin_helpers
        (id, workspace_id, dest_chat, account_id, is_creator, can_invite_users, last_checked_at, status, last_error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, dest_chat, account_id) DO UPDATE SET
        is_creator = excluded.is_creator,
        can_invite_users = excluded.can_invite_users,
        last_checked_at = excluded.last_checked_at,
        status = excluded.status,
        last_error = excluded.last_error
    `).run(
      newId('adm'),
      ws,
      row.destChat.trim(),
      row.accountId,
      row.isCreator ? 1 : 0,
      row.canInviteUsers ? 1 : 0,
      now,
      row.status,
      row.lastError || null
    );
  };

  const listAdminHelpers = (destChat?: string) => {
    const ws = getWorkspaceId();
    const rows = destChat?.trim()
      ? (db
          .prepare('SELECT * FROM suite_admin_helpers WHERE workspace_id = ? AND dest_chat = ? ORDER BY can_invite_users DESC, last_checked_at DESC')
          .all(ws, destChat.trim()) as Record<string, unknown>[])
      : (db
          .prepare('SELECT * FROM suite_admin_helpers WHERE workspace_id = ? ORDER BY last_checked_at DESC LIMIT 200')
          .all(ws) as Record<string, unknown>[]);
    return rows.map((r) => ({
      id: String(r.id),
      destChat: String(r.dest_chat),
      accountId: String(r.account_id),
      isCreator: Boolean(r.is_creator),
      canInviteUsers: Boolean(r.can_invite_users),
      lastCheckedAt: String(r.last_checked_at),
      status: String(r.status),
      lastError: r.last_error ? String(r.last_error) : null,
    }));
  };

  return {
    listScenarios,
    getScenarioById,
    upsertScenario,
    deleteScenario,
    updateScenarioStatus,
    recordScenarioRun,
    listScenarioRuns,
    listMonitors,
    getMonitorById,
    upsertMonitor,
    deleteMonitor,
    updateMonitorState,
    insertKeywordHit,
    listKeywordHits,
    insertDiscoveredChats,
    listDiscoveredChats,
    markDiscoveredSaved,
    deleteDiscoveredChat,
    listMediaTemplates,
    getMediaTemplateById,
    insertMediaTemplate,
    deleteMediaTemplate,
    listClonerJobs,
    getClonerJobById,
    upsertClonerJob,
    deleteClonerJob,
    hasClonedMsg,
    recordClonedMsg,
    updateClonerProgress,
    insertStoryRecord,
    listStoryArchive,
    upsertAdminHelper,
    listAdminHelpers,
  };
}
