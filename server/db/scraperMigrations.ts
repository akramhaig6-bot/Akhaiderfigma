import type { DatabaseSync } from 'node:sqlite';

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function runScraperMigrations(db: DatabaseSync): void {
  // Extend leads table idempotently with rich collection metadata
  ensureColumn(db, 'leads', 'firstName', 'TEXT');
  ensureColumn(db, 'leads', 'lastName', 'TEXT');
  ensureColumn(db, 'leads', 'role', "TEXT NOT NULL DEFAULT 'member'");
  ensureColumn(db, 'leads', 'messageCount', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'leads', 'lastMessageDate', 'TEXT');
  ensureColumn(db, 'leads', 'scrapedAt', 'TEXT');
  ensureColumn(db, 'leads', 'jobId', 'TEXT');
  ensureColumn(db, 'leads', 'dbId', 'TEXT');
  ensureColumn(db, 'leads', 'tagsJson', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'leads', 'notes', 'TEXT');
  ensureColumn(db, 'leads', 'phoneStatus', 'TEXT');

  const statements = [
    `CREATE TABLE IF NOT EXISTS scrape_databases (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      legal_basis TEXT NOT NULL DEFAULT 'legitimate_interest',
      provenance_json TEXT NOT NULL DEFAULT '{}',
      reply_rate_pct REAL NOT NULL DEFAULT 0,
      report_rate_pct REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS scrape_jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      mode TEXT NOT NULL,
      targets_json TEXT NOT NULL DEFAULT '[]',
      account_ids_json TEXT NOT NULL DEFAULT '[]',
      time_window TEXT NOT NULL DEFAULT 'all',
      target_limit INTEGER NOT NULL DEFAULT 100,
      filters_json TEXT NOT NULL DEFAULT '{}',
      target_db_id TEXT,
      target_db_name TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      export_format TEXT NOT NULL DEFAULT 'csv',
      dry_run INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      collected_count INTEGER NOT NULL DEFAULT 0,
      excluded_count INTEGER NOT NULL DEFAULT 0,
      duplicated_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      current_target TEXT NOT NULL DEFAULT '',
      page_cap_hit INTEGER NOT NULL DEFAULT 0,
      preview_summary_json TEXT,
      error_message TEXT NOT NULL DEFAULT '',
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS scrape_filter_presets (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS scraper_settings (
      workspace_id TEXT PRIMARY KEY,
      default_exclude_bots INTEGER NOT NULL DEFAULT 1,
      default_exclude_deleted INTEGER NOT NULL DEFAULT 1,
      default_only_username INTEGER NOT NULL DEFAULT 0,
      default_enrich_bios INTEGER NOT NULL DEFAULT 0,
      default_account_ids_json TEXT NOT NULL DEFAULT '[]',
      max_concurrent_jobs INTEGER NOT NULL DEFAULT 2,
      fetch_delay_ms INTEGER NOT NULL DEFAULT 400,
      max_retries INTEGER NOT NULL DEFAULT 2,
      default_export_format TEXT NOT NULL DEFAULT 'csv',
      default_csv_delimiter TEXT NOT NULL DEFAULT ',',
      default_include_bom INTEGER NOT NULL DEFAULT 1,
      default_include_links INTEGER NOT NULL DEFAULT 1,
      default_country_code TEXT NOT NULL DEFAULT '+966',
      phone_verify_provider TEXT NOT NULL DEFAULT 'mtproto',
      phone_verify_api_key_enc TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS recipient_target_groups (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#0284c7',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS recipient_targets (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      title TEXT NOT NULL,
      username TEXT NOT NULL DEFAULT '',
      chat_type TEXT NOT NULL DEFAULT 'supergroup',
      can_post INTEGER NOT NULL DEFAULT 1,
      members_count INTEGER NOT NULL DEFAULT 0,
      group_id TEXT,
      synced_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS phone_check_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id TEXT NOT NULL,
      source_label TEXT NOT NULL DEFAULT 'manual',
      total_count INTEGER NOT NULL DEFAULT 0,
      registered_count INTEGER NOT NULL DEFAULT 0,
      unregistered_count INTEGER NOT NULL DEFAULT 0,
      invalid_count INTEGER NOT NULL DEFAULT 0,
      unavailable_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      results_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS scrape_exports (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      filename TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'csv',
      source_job_id TEXT,
      source_db_id TEXT,
      lead_count INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      content_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_scrape_jobs_ws ON scrape_jobs(workspace_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_scrape_dbs_ws ON scrape_databases(workspace_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_scrape_exports_ws ON scrape_exports(workspace_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_recipient_targets_ws ON recipient_targets(workspace_id, account_id)`,
    `CREATE INDEX IF NOT EXISTS idx_phone_check_runs_ws ON phone_check_runs(workspace_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_leads_db_id ON leads(workspace_id, dbId)`,
  ];

  for (const sql of statements) {
    db.exec(sql);
  }

  // Section C additive non-destructive columns (must run after CREATE TABLE IF NOT EXISTS)
  ensureColumn(db, 'scrape_filter_presets', 'config_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, 'scrape_jobs', 'output_mode', "TEXT NOT NULL DEFAULT 'merged'");
  ensureColumn(db, 'scrape_jobs', 'sort_order', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn(db, 'scrape_jobs', 'auto_join', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'scrape_jobs', 'auto_leave', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'scrape_jobs', 'export_id', 'TEXT');
  // Audit hardening columns
  ensureColumn(db, 'scrape_jobs', 'checkpoint_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, 'scrape_jobs', 'enriched_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'scraper_settings', 'phone_verify_api_url', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'scrape_exports', 'content_encoding', "TEXT NOT NULL DEFAULT 'utf8'");

  // Persistent channel post archive (5.4)
  db.exec(`CREATE TABLE IF NOT EXISTS archived_posts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'ws-default',
    channel_handle TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    date_iso TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    has_media INTEGER NOT NULL DEFAULT 0,
    media_type TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    translated_text TEXT,
    archived_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_archived_posts_ws ON archived_posts(workspace_id, channel_handle, message_id DESC)');
}
