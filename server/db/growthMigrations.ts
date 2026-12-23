import type { DatabaseSync } from 'node:sqlite';

export function runGrowthMigrations(db: DatabaseSync): void {
  const safeExec = (sql: string) => {
    try {
      db.exec(sql);
    } catch {
      // Column or table already exists
    }
  };

  db.exec(`
    CREATE TABLE IF NOT EXISTS growth_settings (
      workspace_id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS growth_account_meta (
      account_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      role TEXT NOT NULL DEFAULT 'inviter',
      is_retired INTEGER NOT NULL DEFAULT 0,
      restriction_count INTEGER NOT NULL DEFAULT 0,
      consecutive_errors INTEGER NOT NULL DEFAULT 0,
      attempts_today INTEGER NOT NULL DEFAULT 0,
      attempts_date TEXT NOT NULL DEFAULT '',
      mutual_contacts_only INTEGER NOT NULL DEFAULT 0,
      locked_destination_id TEXT,
      paused_in_growth INTEGER NOT NULL DEFAULT 0,
      invite_day_index INTEGER NOT NULL DEFAULT 1,
      age_days INTEGER NOT NULL DEFAULT 14,
      region_code TEXT NOT NULL DEFAULT '',
      is_premium INTEGER NOT NULL DEFAULT 0,
      peer_flood_until TEXT,
      flood_wait_until TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS growth_target_outcomes (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      task_id TEXT,
      destination_id TEXT,
      destination_handle TEXT NOT NULL,
      account_id TEXT,
      account_phone TEXT NOT NULL DEFAULT '',
      lead_id TEXT,
      target_name TEXT NOT NULL DEFAULT '',
      target_handle TEXT NOT NULL DEFAULT '',
      source_list TEXT NOT NULL DEFAULT 'عام',
      consent_source TEXT NOT NULL DEFAULT 'none',
      status TEXT NOT NULL,
      error_code TEXT,
      reason_ar TEXT NOT NULL DEFAULT '',
      member_count_before INTEGER,
      member_count_after INTEGER,
      retained_day1 INTEGER,
      retained_day7 INTEGER,
      left_at TEXT,
      reported_flag INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_growth_outcomes_ws ON growth_target_outcomes(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_growth_outcomes_src ON growth_target_outcomes(workspace_id, source_list);

    CREATE TABLE IF NOT EXISTS growth_audit_log (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      actor_account_id TEXT,
      actor_phone TEXT NOT NULL DEFAULT '',
      target_id TEXT,
      target_name TEXT NOT NULL DEFAULT '',
      target_handle TEXT NOT NULL DEFAULT '',
      destination_handle TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      error_code TEXT,
      consent_source TEXT NOT NULL DEFAULT 'none',
      details_ar TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_growth_audit_ws ON growth_audit_log(workspace_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS growth_destination_rules (
      destination_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      review_mode TEXT NOT NULL DEFAULT 'rules',
      require_avatar INTEGER NOT NULL DEFAULT 0,
      require_username INTEGER NOT NULL DEFAULT 0,
      require_subscription INTEGER NOT NULL DEFAULT 0,
      sub_channel_handle TEXT NOT NULL DEFAULT '',
      block_bots INTEGER NOT NULL DEFAULT 1,
      block_scam INTEGER NOT NULL DEFAULT 1,
      blocked_words_csv TEXT NOT NULL DEFAULT '',
      allowed_scripts_csv TEXT NOT NULL DEFAULT 'arabic,latin',
      human_delay_min_sec INTEGER NOT NULL DEFAULT 5,
      human_delay_max_sec INTEGER NOT NULL DEFAULT 15,
      welcome_enabled INTEGER NOT NULL DEFAULT 0,
      welcome_message TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS growth_method_campaigns (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      method_type TEXT NOT NULL,
      title TEXT NOT NULL,
      destination_id TEXT,
      source_tag TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      target_count INTEGER NOT NULL DEFAULT 0,
      converted_count INTEGER NOT NULL DEFAULT 0,
      rotate_every_hours INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS campaign_checkpoints (
      task_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      cursor_index INTEGER NOT NULL DEFAULT 0,
      processed_lead_ids_json TEXT NOT NULL DEFAULT '[]',
      added_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      privacy_fallback_count INTEGER NOT NULL DEFAULT 0,
      last_lead_id TEXT,
      adaptive_delay_multiplier REAL NOT NULL DEFAULT 1.0,
      clean_ops_since_flood INTEGER NOT NULL DEFAULT 0,
      ops_since_last_switch INTEGER NOT NULL DEFAULT 0,
      last_worker_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Non-destructive extensions to existing Growth tables (must run after CREATE TABLE IF NOT EXISTS)
  const alterCols = [
    `ALTER TABLE destinations ADD COLUMN priority INTEGER NOT NULL DEFAULT 5`,
    `ALTER TABLE destinations ADD COLUMN group_name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE destinations ADD COLUMN rotate_target_id TEXT`,
    `ALTER TABLE destinations ADD COLUMN age_days INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE destinations ADD COLUMN posts_count INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE destinations ADD COLUMN activity_score INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE destinations ADD COLUMN daily_add_limit INTEGER NOT NULL DEFAULT 150`,
    `ALTER TABLE destinations ADD COLUMN last_perm_check_at TEXT`,
    `ALTER TABLE destinations ADD COLUMN service_cleanup_enabled INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE invite_links ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE invite_links ADD COLUMN campaign_tag TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE invite_links ADD COLUMN channel_tag TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE invite_links ADD COLUMN rotate_every_hours INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE invite_links ADD COLUMN last_rotated_at TEXT`,
    `ALTER TABLE invite_links ADD COLUMN forced_sub_channel TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE invite_links ADD COLUMN telegram_managed INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE join_requests ADD COLUMN source_tag TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE join_requests ADD COLUMN is_subscribed INTEGER`,
    `ALTER TABLE join_requests ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE join_requests ADD COLUMN scheduled_approve_at TEXT`,
    `ALTER TABLE join_requests ADD COLUMN destination_title TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE growth_account_meta ADD COLUMN queue_order INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE growth_account_meta ADD COLUMN excluded_reason TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE growth_account_meta ADD COLUMN last_switch_at TEXT`,
    `ALTER TABLE growth_account_meta ADD COLUMN duty_rest_until TEXT`,
    `ALTER TABLE invite_links ADD COLUMN destination_handle TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE growth_settings ADD COLUMN last_daily_reset_key TEXT NOT NULL DEFAULT ''`,
  ];
  for (const sql of alterCols) safeExec(sql);
}
