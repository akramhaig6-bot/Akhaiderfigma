import type { DatabaseSync } from 'node:sqlite';

export function runSuiteExtensionsMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS suite_group_scenarios (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      target_chat TEXT NOT NULL,
      account_ids_json TEXT NOT NULL DEFAULT '[]',
      script_text TEXT NOT NULL,
      default_delay_sec INTEGER NOT NULL DEFAULT 15,
      jitter_pct INTEGER NOT NULL DEFAULT 25,
      reaction_emoji TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'idle',
      last_run_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_scenario_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      scenario_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      steps_total INTEGER NOT NULL DEFAULT 0,
      steps_sent INTEGER NOT NULL DEFAULT 0,
      steps_failed INTEGER NOT NULL DEFAULT 0,
      log_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS suite_keyword_monitors (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      target_chats_json TEXT NOT NULL DEFAULT '[]',
      include_keywords_json TEXT NOT NULL DEFAULT '[]',
      exclude_keywords_json TEXT NOT NULL DEFAULT '[]',
      use_regex INTEGER NOT NULL DEFAULT 0,
      save_to_db_id TEXT,
      webhook_url TEXT,
      create_alert INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_message_ids_json TEXT NOT NULL DEFAULT '{}',
      hits_count INTEGER NOT NULL DEFAULT 0,
      last_poll_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_keyword_hits (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      monitor_id TEXT NOT NULL,
      chat_handle TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      sender_id TEXT,
      sender_username TEXT,
      sender_name TEXT,
      matched_keyword TEXT NOT NULL,
      message_text TEXT NOT NULL,
      lead_saved INTEGER NOT NULL DEFAULT 0,
      webhook_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(workspace_id, monitor_id, chat_handle, message_id)
    );

    CREATE TABLE IF NOT EXISTS suite_discovered_chats (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      discovery_type TEXT NOT NULL DEFAULT 'keyword',
      query_label TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      title TEXT NOT NULL,
      username TEXT,
      participants_count INTEGER NOT NULL DEFAULT 0,
      is_broadcast INTEGER NOT NULL DEFAULT 0,
      has_comments INTEGER NOT NULL DEFAULT 0,
      lat REAL,
      lng REAL,
      saved_to_targets INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_media_templates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('voice', 'video_note', 'audio', 'video')),
      mime_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      caption_template TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_cloner_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      source_chat TEXT NOT NULL,
      dest_chat TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'archive',
      include_media INTEGER NOT NULL DEFAULT 1,
      respect_noforwards INTEGER NOT NULL DEFAULT 1,
      link_replace_from TEXT NOT NULL DEFAULT '',
      link_replace_to TEXT NOT NULL DEFAULT '',
      stop_words_json TEXT NOT NULL DEFAULT '[]',
      regex_replace_from TEXT NOT NULL DEFAULT '',
      regex_replace_to TEXT NOT NULL DEFAULT '',
      footer_text TEXT NOT NULL DEFAULT '',
      batch_limit INTEGER NOT NULL DEFAULT 25,
      live_enabled INTEGER NOT NULL DEFAULT 0,
      interval_sec INTEGER NOT NULL DEFAULT 120,
      last_source_msg_id INTEGER NOT NULL DEFAULT 0,
      copied_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'idle',
      last_run_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_cloner_map (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      job_id TEXT NOT NULL,
      source_msg_id INTEGER NOT NULL,
      dest_msg_id INTEGER,
      status TEXT NOT NULL DEFAULT 'copied',
      created_at TEXT NOT NULL,
      UNIQUE(job_id, source_msg_id)
    );

    CREATE TABLE IF NOT EXISTS suite_story_archive (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id TEXT NOT NULL,
      source_peer TEXT NOT NULL,
      story_id INTEGER NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      media_type TEXT NOT NULL DEFAULT 'none',
      has_media INTEGER NOT NULL DEFAULT 0,
      dest_peer TEXT,
      reposted INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'archived',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suite_admin_helpers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      dest_chat TEXT NOT NULL,
      account_id TEXT NOT NULL,
      is_creator INTEGER NOT NULL DEFAULT 0,
      can_invite_users INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unknown',
      last_error TEXT,
      UNIQUE(workspace_id, dest_chat, account_id)
    );

    CREATE INDEX IF NOT EXISTS idx_suite_hits_monitor ON suite_keyword_hits(workspace_id, monitor_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_suite_discovered_ws ON suite_discovered_chats(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_suite_cloner_map_job ON suite_cloner_map(job_id, source_msg_id);
    CREATE INDEX IF NOT EXISTS idx_suite_stories_ws ON suite_story_archive(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_suite_admin_helpers_dest ON suite_admin_helpers(workspace_id, dest_chat);
  `);
}
