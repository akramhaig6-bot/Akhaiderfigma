import type { DatabaseSync } from 'node:sqlite';

/**
 * Idempotent SQLite migrations covering all operational extensions from 00-FUNCTIONAL-SCOPE.md
 * across Domains 2..15 (excluding public billing, pricing, licensing & marketing).
 * Every table carries `workspace_id` for strict multi-tenant isolation & future commercial extensibility.
 */
export function runOperationsMigrations(db: DatabaseSync): string[] {
  const statements = [
    // Domain 2: Proxy Hub (Pools, Providers, Check History)
    `CREATE TABLE IF NOT EXISTS proxy_pools (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      country TEXT,
      proxy_type TEXT NOT NULL DEFAULT 'residential',
      max_accounts_per_proxy INTEGER NOT NULL DEFAULT 3,
      rotation_mode TEXT NOT NULL DEFAULT 'sticky',
      rotation_interval_minutes INTEGER NOT NULL DEFAULT 0,
      campaign_label TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS proxy_providers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      plan_name TEXT,
      proxy_type TEXT NOT NULL DEFAULT 'residential',
      sharing_mode TEXT NOT NULL DEFAULT 'dedicated',
      max_users_per_port INTEGER NOT NULL DEFAULT 1,
      monthly_cost_usd REAL NOT NULL DEFAULT 0,
      expires_at TEXT,
      balance_note TEXT,
      traffic_used_gb REAL NOT NULL DEFAULT 0,
      traffic_limit_gb REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS proxy_check_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      proxy_id TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms INTEGER,
      telegram_ok INTEGER NOT NULL DEFAULT 0,
      exit_ip TEXT,
      country TEXT,
      reason_code TEXT,
      checked_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS proxy_metadata (
      proxy_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      pool_id TEXT,
      provider_id TEXT,
      proxy_type TEXT NOT NULL DEFAULT 'datacenter',
      reputation_score INTEGER NOT NULL DEFAULT 80,
      quarantine_reason TEXT,
      quarantined_at TEXT,
      expires_at TEXT,
      monthly_cost_usd REAL NOT NULL DEFAULT 0,
      tags_json TEXT NOT NULL DEFAULT '[]',
      disabled INTEGER NOT NULL DEFAULT 0
    )`,

    // Domain 4: Health & Protection (History & Policy)
    `CREATE TABLE IF NOT EXISTS account_health_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id TEXT NOT NULL,
      health_score INTEGER NOT NULL,
      risk_score INTEGER NOT NULL,
      circuit_state TEXT NOT NULL DEFAULT 'closed',
      delta INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS health_policies (
      workspace_id TEXT PRIMARY KEY,
      flood_wait_deduction INTEGER NOT NULL DEFAULT 15,
      flood_wait_cap INTEGER NOT NULL DEFAULT 45,
      spam_report_deduction INTEGER NOT NULL DEFAULT 30,
      spam_report_cap INTEGER NOT NULL DEFAULT 60,
      failed_check_deduction INTEGER NOT NULL DEFAULT 20,
      auth_key_error_deduction INTEGER NOT NULL DEFAULT 30,
      clean_check_recovery INTEGER NOT NULL DEFAULT 5,
      min_proportional_budget_pct INTEGER NOT NULL DEFAULT 30,
      auto_rewarm_threshold INTEGER NOT NULL DEFAULT 60,
      auto_stop_consecutive_errors INTEGER NOT NULL DEFAULT 10,
      auto_stop_floods_per_hour INTEGER NOT NULL DEFAULT 3,
      audit_interval_hours INTEGER NOT NULL DEFAULT 6,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domains 6 & 7: Data Collection & Data Quality Pipeline
    `CREATE TABLE IF NOT EXISTS data_cleaning_runs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      mode TEXT NOT NULL DEFAULT 'applied',
      quality_before INTEGER NOT NULL DEFAULT 0,
      quality_after INTEGER NOT NULL DEFAULT 0,
      input_count INTEGER NOT NULL DEFAULT 0,
      output_count INTEGER NOT NULL DEFAULT 0,
      removed_bots_deleted INTEGER NOT NULL DEFAULT 0,
      normalized_phones INTEGER NOT NULL DEFAULT 0,
      normalized_usernames INTEGER NOT NULL DEFAULT 0,
      deduplicated_count INTEGER NOT NULL DEFAULT 0,
      suppressed_count INTEGER NOT NULL DEFAULT 0,
      invalid_count INTEGER NOT NULL DEFAULT 0,
      hot_count INTEGER NOT NULL DEFAULT 0,
      warm_count INTEGER NOT NULL DEFAULT 0,
      cold_count INTEGER NOT NULL DEFAULT 0,
      report_json TEXT NOT NULL DEFAULT '{}',
      snapshot_json TEXT,
      undone INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS data_segments (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      description TEXT,
      segment_type TEXT NOT NULL DEFAULT 'dynamic',
      rules_json TEXT NOT NULL DEFAULT '{}',
      lead_ids_json TEXT NOT NULL DEFAULT '[]',
      cached_count INTEGER NOT NULL DEFAULT 0,
      legal_basis TEXT NOT NULL DEFAULT 'legitimate_interest',
      source_label TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS suppression_entries (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      match_type TEXT NOT NULL,
      match_value TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'opt_out',
      consent_source TEXT,
      legal_basis TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 8: Growth & Invites (Destinations, Invite Links, Join Requests)
    `CREATE TABLE IF NOT EXISTS destinations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      title TEXT NOT NULL,
      handle TEXT,
      chat_type TEXT NOT NULL DEFAULT 'supergroup',
      member_count INTEGER NOT NULL DEFAULT 0,
      capacity_limit INTEGER NOT NULL DEFAULT 200000,
      daily_growth INTEGER NOT NULL DEFAULT 0,
      growth_7d INTEGER NOT NULL DEFAULT 0,
      can_add_members INTEGER NOT NULL DEFAULT 1,
      can_post INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      rotate_after_members INTEGER NOT NULL DEFAULT 0,
      owner_account_id TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      compliance_ack INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS invite_links (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      destination_id TEXT,
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      source_tag TEXT,
      member_limit INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      requires_approval INTEGER NOT NULL DEFAULT 0,
      joins_count INTEGER NOT NULL DEFAULT 0,
      requests_count INTEGER NOT NULL DEFAULT 0,
      approved_count INTEGER NOT NULL DEFAULT 0,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS join_requests (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      destination_id TEXT,
      invite_link_id TEXT,
      applicant_name TEXT NOT NULL,
      applicant_username TEXT,
      has_avatar INTEGER NOT NULL DEFAULT 0,
      applicant_bio TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      decision_reason TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 9: Messaging Templates & Auto-Responder Rules
    `CREATE TABLE IF NOT EXISTS message_templates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'cold_first',
      body TEXT NOT NULL,
      variables_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      usage_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS auto_responder_rules (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      match_mode TEXT NOT NULL DEFAULT 'contains',
      pattern TEXT NOT NULL,
      action TEXT NOT NULL DEFAULT 'auto_reply',
      response_text TEXT NOT NULL DEFAULT '',
      business_hours_only INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 10,
      enabled INTEGER NOT NULL DEFAULT 1,
      hits_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 11: Channel Reputation & Comment Safety
    `CREATE TABLE IF NOT EXISTS channel_reputation (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      channel_handle TEXT NOT NULL,
      channel_title TEXT,
      posted_count INTEGER NOT NULL DEFAULT 0,
      deleted_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      replies_count INTEGER NOT NULL DEFAULT 0,
      auto_blacklist_threshold INTEGER NOT NULL DEFAULT 3,
      rules_note TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      last_event_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 5: Campaign Workflow Chains
    `CREATE TABLE IF NOT EXISTS workflow_chains (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      description TEXT,
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      steps_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      last_run_at TEXT,
      run_count INTEGER NOT NULL DEFAULT 0,
      last_summary TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 13: Unified Inbox CRM Meta
    `CREATE TABLE IF NOT EXISTS crm_thread_meta (
      thread_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      deal_stage TEXT NOT NULL DEFAULT 'new',
      deal_value REAL NOT NULL DEFAULT 0,
      assignee_id TEXT,
      assignee_name TEXT,
      inbox_state TEXT NOT NULL DEFAULT 'open',
      snooze_until TEXT,
      source_campaign TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      custom_fields_json TEXT NOT NULL DEFAULT '{}',
      sla_minutes INTEGER NOT NULL DEFAULT 60,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 14: Operational Alerts
    `CREATE TABLE IF NOT EXISTS operational_alerts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      severity TEXT NOT NULL DEFAULT 'warning',
      category TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      snooze_until TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 15: Commercial-ready API Keys & Signed Webhooks (no billing/pricing!)
    `CREATE TABLE IF NOT EXISTS platform_api_keys (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      scopes_json TEXT NOT NULL DEFAULT '["read:state"]',
      expires_at TEXT,
      last_used_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS webhook_endpoints (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      events_json TEXT NOT NULL DEFAULT '["*"]',
      enabled INTEGER NOT NULL DEFAULT 1,
      failure_count INTEGER NOT NULL DEFAULT 0,
      last_status INTEGER,
      last_delivery_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      endpoint_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      signature TEXT NOT NULL,
      http_status INTEGER,
      ok INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      delivered_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Domain 14: Cost & ROI Settings, Saved Reports & Compliance Erasure Log
    `CREATE TABLE IF NOT EXISTS cost_ledger_settings (
      workspace_id TEXT PRIMARY KEY,
      accounts_cost_usd REAL NOT NULL DEFAULT 0,
      proxies_cost_usd REAL NOT NULL DEFAULT 0,
      ai_budget_usd REAL NOT NULL DEFAULT 0,
      other_cost_usd REAL NOT NULL DEFAULT 0,
      monthly_budget_cap_usd REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS right_to_erasure_log (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      target_type TEXT NOT NULL,
      target_value TEXT NOT NULL,
      removed_leads_count INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT 'right_to_erasure',
      processed_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS saved_reports (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      preset TEXT NOT NULL,
      title_ar TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    // Domain 15: External Telegram Alert Channel, Auto-Backup & Retention Schedule
    `CREATE TABLE IF NOT EXISTS external_notification_settings (
      workspace_id TEXT PRIMARY KEY,
      telegram_enabled INTEGER NOT NULL DEFAULT 0,
      telegram_bot_token_sealed TEXT,
      telegram_chat_id TEXT NOT NULL DEFAULT '',
      min_severity TEXT NOT NULL DEFAULT 'warning',
      auto_backup_enabled INTEGER NOT NULL DEFAULT 1,
      auto_backup_interval_hours INTEGER NOT NULL DEFAULT 24,
      last_auto_backup_at TEXT,
      retention_days INTEGER NOT NULL DEFAULT 90,
      last_retention_prune_at TEXT,
      auto_graduate_warming INTEGER NOT NULL DEFAULT 1,
      auto_poll_forwarders INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
  ];

  for (const sql of statements) {
    db.exec(sql);
  }

  const workspaceIndexed = [
    'proxy_pools',
    'proxy_providers',
    'proxy_check_history',
    'proxy_metadata',
    'account_health_history',
    'data_cleaning_runs',
    'data_segments',
    'suppression_entries',
    'destinations',
    'invite_links',
    'join_requests',
    'message_templates',
    'auto_responder_rules',
    'channel_reputation',
    'workflow_chains',
    'crm_thread_meta',
    'operational_alerts',
    'platform_api_keys',
    'webhook_endpoints',
    'webhook_deliveries',
    'right_to_erasure_log',
    'saved_reports',
  ];

  for (const tbl of workspaceIndexed) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${tbl}_ws ON ${tbl}(workspace_id)`);
  }

  // Additive non-destructive migrations for unified blacklist scopes (Decision #2 / A2)
  const additiveAlter = [
    `ALTER TABLE suppression_entries ADD COLUMN scope TEXT NOT NULL DEFAULT 'global'`,
    `ALTER TABLE suppression_entries ADD COLUMN added_by TEXT NOT NULL DEFAULT 'manual'`,
    `ALTER TABLE health_policies ADD COLUMN band_full_min INTEGER NOT NULL DEFAULT 80`,
    `ALTER TABLE health_policies ADD COLUMN band_no_bulk_min INTEGER NOT NULL DEFAULT 50`,
    `ALTER TABLE health_policies ADD COLUMN band_no_join_min INTEGER NOT NULL DEFAULT 25`,
  ];
  for (const sql of additiveAlter) {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  }

  // Ensure default health policy for default workspace
  db.prepare(`INSERT OR IGNORE INTO health_policies (workspace_id) VALUES ('ws-default')`).run();

  return workspaceIndexed;
}
