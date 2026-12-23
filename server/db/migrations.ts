import type { DatabaseSync } from 'node:sqlite';
import { SYSTEM_ROLE_DEFINITIONS } from '../../src/engine/platformRbacLogic';

export interface MigrationReport {
  tablesEnsured: string[];
  columnsAdded: string[];
  defaultFoldersSeeded: boolean;
}

const DEFAULT_ACCOUNT_FOLDERS = [
  { name: 'Active', color: '#16a34a', is_system: 1 },
  { name: 'Archive', color: '#64748b', is_system: 1 },
  { name: 'Temp Ban', color: '#d97706', is_system: 1 },
  { name: 'Permanent Ban', color: '#dc2626', is_system: 1 },
  { name: 'Deleted', color: '#475569', is_system: 1 },
] as const;

const ACCOUNTS_UPGRADE_COLUMNS: Array<{ name: string; definition: string }> = [
  { name: 'folder_id', definition: 'INTEGER DEFAULT 1' },
  { name: 'phone_country_code', definition: 'TEXT' },
  { name: 'unfreeze_date', definition: 'DATETIME' },
  { name: 'silent_check_status', definition: 'TEXT' },
  { name: 'app_version', definition: 'TEXT' },
  { name: 'profile_gender', definition: 'TEXT' },
  { name: 'total_invites_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'total_dms_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'total_joins_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'pool_id', definition: 'TEXT' },
  { name: 'tags_json', definition: "TEXT DEFAULT '[]'" },
  { name: 'role', definition: "TEXT DEFAULT 'worker'" },
  { name: 'is_premium', definition: 'INTEGER DEFAULT 0' },
  { name: 'health_score', definition: 'INTEGER DEFAULT 25' },
  { name: 'risk_score', definition: 'INTEGER DEFAULT 75' },
  { name: 'current_module', definition: 'TEXT' },
  { name: 'joined_panel_at', definition: 'DATETIME' },
  { name: 'last_profile_edit_at', definition: 'DATETIME' },
  { name: 'birthdate', definition: 'TEXT' },
  { name: 'personal_channel', definition: 'TEXT' },
  { name: 'hourly_budget_stage', definition: 'INTEGER DEFAULT 1' },
  { name: 'residential_proxy_mode', definition: 'INTEGER DEFAULT 0' },
  { name: 'two_fa_password_sealed', definition: 'TEXT' },
  { name: 'recovery_email_hint', definition: 'TEXT' },
  { name: 'has_recovery_email', definition: 'INTEGER DEFAULT 0' },
  { name: 'unknown_sessions_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'last_audit_at', definition: 'DATETIME' },
  { name: 'privacy_settings_json', definition: 'TEXT' },
  { name: 'is_archived', definition: 'INTEGER DEFAULT 0' },
  { name: 'is_disabled', definition: 'INTEGER DEFAULT 0' },
  { name: 'daily_dms_cap', definition: 'INTEGER DEFAULT 25' },
  { name: 'daily_joins_used', definition: 'INTEGER DEFAULT 0' },
  { name: 'daily_joins_cap', definition: 'INTEGER DEFAULT 15' },
  { name: 'flood_wait_events_24h', definition: 'INTEGER DEFAULT 0' },
  { name: 'flood_wait_last_at', definition: 'DATETIME' },
  { name: 'total_comments_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'stops_count', definition: 'INTEGER DEFAULT 0' },
  { name: 'avatar_hash', definition: 'TEXT' },
];

const WORKSPACE_SCOPED_TABLES = [
  'proxies',
  'api_keys',
  'bot_tokens',
  'accounts',
  'leads',
  'threads',
  'messages',
  'tasks',
  'logs',
  'blacklist',
  'scheduled_posts',
  'account_folders',
  'fingerprints_db',
  'sms_registration_tasks',
  'saved_interactive_posts',
  'account_contacts',
  'interceptor_rules',
  'forwarder_links',
  'warming_plan_progress',
  'task_reports',
] as const;

export function seedRolesForWorkspace(db: DatabaseSync, workspaceId: string): void {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO platform_roles (
      id, workspace_id, slug, name_ar, is_system, module_permissions_json, sensitive_permissions_json
    ) VALUES (?, ?, ?, ?, 1, ?, ?)`
  );
  for (const def of SYSTEM_ROLE_DEFINITIONS) {
    stmt.run(
      `role-${workspaceId}-${def.slug}`,
      workspaceId,
      def.slug,
      def.nameAr,
      JSON.stringify(def.modulePermissions),
      JSON.stringify(def.sensitivePermissions)
    );
  }
}

export function runOmniSuiteMigrations(db: DatabaseSync): MigrationReport {
  db.exec(`
    -- DB-14: account_folders
    CREATE TABLE IF NOT EXISTS account_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#0284c7',
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(workspace_id, name)
    );

    -- DB-15: fingerprints_db
    CREATE TABLE IF NOT EXISTS fingerprints_db (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      api_id INTEGER,
      api_hash TEXT,
      device_model TEXT NOT NULL,
      system_version TEXT NOT NULL,
      app_version TEXT NOT NULL,
      system_lang_code TEXT NOT NULL,
      lang_pack TEXT NOT NULL,
      lang_code TEXT NOT NULL,
      timezone TEXT NOT NULL,
      params_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-16: sms_registration_tasks
    CREATE TABLE IF NOT EXISTS sms_registration_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      country TEXT NOT NULL,
      operator TEXT,
      phone_number TEXT,
      activation_id TEXT,
      status TEXT NOT NULL,
      password_2fa TEXT,
      fingerprint_id INTEGER,
      account_id INTEGER,
      cost REAL DEFAULT 0,
      error_message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-17: saved_interactive_posts
    CREATE TABLE IF NOT EXISTS saved_interactive_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      account_id INTEGER,
      message_text TEXT NOT NULL,
      media_path TEXT,
      media_type TEXT,
      inline_buttons_json TEXT,
      postbot_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-18: account_contacts
    CREATE TABLE IF NOT EXISTS account_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id INTEGER NOT NULL,
      phone TEXT NOT NULL,
      first_name TEXT,
      last_name TEXT,
      is_mutual INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(workspace_id, account_id, phone)
    );

    -- DB-19: interceptor_rules
    CREATE TABLE IF NOT EXISTS interceptor_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      source_chat_id TEXT NOT NULL,
      destination_chat_id TEXT NOT NULL,
      keywords_include TEXT,
      keywords_exclude TEXT,
      replacement_rules_json TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-20: forwarder_links
    CREATE TABLE IF NOT EXISTS forwarder_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supergroup_id TEXT NOT NULL,
      target_chat_id TEXT NOT NULL,
      topic_id INTEGER,
      auto_reply_sync INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    -- DB-21: warming_plan_progress
    CREATE TABLE IF NOT EXISTS warming_plan_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id TEXT NOT NULL DEFAULT 'ws-default',
      account_id INTEGER NOT NULL,
      plan_type TEXT NOT NULL,
      current_day INTEGER NOT NULL DEFAULT 1,
      total_days INTEGER NOT NULL,
      daily_matrix_json TEXT,
      last_executed_at DATETIME,
      is_completed INTEGER NOT NULL DEFAULT 0,
      UNIQUE(workspace_id, account_id)
    );

    -- DB-22: task_reports
    CREATE TABLE IF NOT EXISTS task_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      task_type TEXT NOT NULL,
      total_items INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      privacy_restricted_count INTEGER NOT NULL DEFAULT 0,
      flood_wait_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      error_log_json TEXT,
      execution_time_sec INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- Workspace-scoped settings & stats companion tables
    CREATE TABLE IF NOT EXISTS workspace_settings (
      workspace_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY(workspace_id, key)
    );

    CREATE TABLE IF NOT EXISTS workspace_daily_stats (
      workspace_id TEXT NOT NULL,
      date TEXT NOT NULL,
      adds INTEGER NOT NULL DEFAULT 0,
      dms INTEGER NOT NULL DEFAULT 0,
      scrapes INTEGER NOT NULL DEFAULT 0,
      errors INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(workspace_id, date)
    );

    -- DB-23: workspaces
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'active',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-24: platform_users
    CREATE TABLE IF NOT EXISTS platform_users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT,
      role_title TEXT,
      is_platform_owner INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      totp_secret_sealed TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      last_login_at DATETIME,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until_iso DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-25: platform_roles
    CREATE TABLE IF NOT EXISTS platform_roles (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      slug TEXT NOT NULL,
      name_ar TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      module_permissions_json TEXT NOT NULL,
      sensitive_permissions_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(workspace_id, slug)
    );

    -- DB-26: workspace_memberships
    CREATE TABLE IF NOT EXISTS workspace_memberships (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      scoped_account_ids_json TEXT NOT NULL DEFAULT '[]',
      scoped_folder_ids_json TEXT NOT NULL DEFAULT '[]',
      expires_at DATETIME,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(workspace_id, user_id)
    );

    -- DB-27: platform_invitations
    CREATE TABLE IF NOT EXISTS platform_invitations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      email TEXT NOT NULL,
      role_id TEXT NOT NULL,
      scoped_account_ids_json TEXT NOT NULL DEFAULT '[]',
      scoped_folder_ids_json TEXT NOT NULL DEFAULT '[]',
      token_hash TEXT UNIQUE NOT NULL,
      expires_at DATETIME NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      invited_by_user_id TEXT NOT NULL,
      invited_by_name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-28: platform_sessions
    CREATE TABLE IF NOT EXISTS platform_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      active_workspace_id TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      expires_at DATETIME NOT NULL,
      revoked_at DATETIME,
      last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-29: approval_requests
    CREATE TABLE IF NOT EXISTS approval_requests (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_resource_id TEXT NOT NULL,
      target_summary TEXT NOT NULL,
      requested_by_user_id TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by_user_id TEXT,
      reviewed_by_name TEXT,
      reason TEXT NOT NULL DEFAULT '',
      review_note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-30: rbac_audit_events (append-only hash chain)
    CREATE TABLE IF NOT EXISTS rbac_audit_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      prev_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- DB-31: account_pools
    CREATE TABLE IF NOT EXISTS account_pools (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      campaign_tag TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#0284c7',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_account_pools_workspace_id ON account_pools(workspace_id);

    -- DB-32: account_saved_views
    CREATE TABLE IF NOT EXISTS account_saved_views (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL DEFAULT '{}',
      visible_columns_json TEXT NOT NULL DEFAULT '[]',
      sort_by TEXT NOT NULL DEFAULT 'joinedPanelAt',
      sort_dir TEXT NOT NULL DEFAULT 'desc',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_account_saved_views_workspace_id ON account_saved_views(workspace_id);

    -- DB-33: account_security_alerts
    CREATE TABLE IF NOT EXISTS account_security_alerts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_phone TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      session_hash TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      resolved_at DATETIME
    );
    CREATE INDEX IF NOT EXISTS idx_account_security_alerts_workspace_id ON account_security_alerts(workspace_id);

    -- DB-34: account_check_reports
    CREATE TABLE IF NOT EXISTS account_check_reports (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      total_checked INTEGER NOT NULL DEFAULT 0,
      results_json TEXT NOT NULL DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_account_check_reports_workspace_id ON account_check_reports(workspace_id);

    -- DB-35: account_profile_templates
    CREATE TABLE IF NOT EXISTS account_profile_templates (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'full_persona',
      first_names_json TEXT NOT NULL DEFAULT '[]',
      last_names_json TEXT NOT NULL DEFAULT '[]',
      bio_templates_json TEXT NOT NULL DEFAULT '[]',
      gender TEXT NOT NULL DEFAULT 'any',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_account_profile_templates_workspace_id ON account_profile_templates(workspace_id);

    -- DB-36: account_profile_history
    CREATE TABLE IF NOT EXISTS account_profile_history (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      birthdate TEXT,
      personal_channel TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_account_profile_history_acc ON account_profile_history(workspace_id, account_id);
  `);

  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const columnsAdded: string[] = [];

  for (const col of ACCOUNTS_UPGRADE_COLUMNS) {
    if (!existingCols.has(col.name)) {
      db.exec(`ALTER TABLE accounts ADD COLUMN ${col.name} ${col.definition}`);
      columnsAdded.push(col.name);
    }
  }

  for (const tbl of WORKSPACE_SCOPED_TABLES) {
    const tblCols = new Set(
      (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!tblCols.has('workspace_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'ws-default'`);
      columnsAdded.push(`${tbl}.workspace_id`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${tbl}_workspace_id ON ${tbl}(workspace_id)`);
  }

  const warmingCols = new Set(
    (db.prepare('PRAGMA table_info(warming_plan_progress)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!warmingCols.has('cooldown_hours')) {
    db.exec(`ALTER TABLE warming_plan_progress ADD COLUMN cooldown_hours INTEGER NOT NULL DEFAULT 23`);
    columnsAdded.push('warming_plan_progress.cooldown_hours');
  }
  if (!warmingCols.has('is_paused')) {
    db.exec(`ALTER TABLE warming_plan_progress ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0`);
    columnsAdded.push('warming_plan_progress.is_paused');
  }
  if (!warmingCols.has('intensity')) {
    db.exec(`ALTER TABLE warming_plan_progress ADD COLUMN intensity TEXT NOT NULL DEFAULT 'light'`);
    columnsAdded.push('warming_plan_progress.intensity');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_thread_id ON messages(threadId);
    CREATE INDEX IF NOT EXISTS idx_threads_account_id ON threads(accountId);
    CREATE INDEX IF NOT EXISTS idx_accounts_state ON accounts(state);
    CREATE INDEX IF NOT EXISTS idx_accounts_proxy_id ON accounts(proxyId);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_scheduled_posts_status_time ON scheduled_posts(status, scheduleAtIso);
    CREATE INDEX IF NOT EXISTS idx_platform_sessions_user_id ON platform_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_platform_invitations_ws_status ON platform_invitations(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_approval_requests_ws_status ON approval_requests(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_rbac_audit_events_ws_created ON rbac_audit_events(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_account_contacts_ws_acc ON account_contacts(workspace_id, account_id);
    CREATE INDEX IF NOT EXISTS idx_task_reports_ws_created ON task_reports(workspace_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_folders_ws_name ON account_folders(workspace_id, name);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_account_contacts_ws_acc_phone ON account_contacts(workspace_id, account_id, phone);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_warming_plan_ws_acc ON warming_plan_progress(workspace_id, account_id);

    CREATE TRIGGER IF NOT EXISTS trg_rbac_audit_events_no_update
    BEFORE UPDATE ON rbac_audit_events
    BEGIN
      SELECT RAISE(ABORT, 'rbac_audit_events is append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_rbac_audit_events_no_delete
    BEFORE DELETE ON rbac_audit_events
    BEGIN
      SELECT RAISE(ABORT, 'rbac_audit_events is append-only');
    END;
  `);

  const insertFolder = db.prepare(
    `INSERT OR IGNORE INTO account_folders (name, color, is_system) VALUES (?, ?, ?)`
  );
  for (const folder of DEFAULT_ACCOUNT_FOLDERS) {
    insertFolder.run(folder.name, folder.color, folder.is_system);
  }

  // Seed default workspace, owner user, 5 system roles, and owner membership
  db.prepare(
    `INSERT OR IGNORE INTO workspaces (id, name, slug, description, timezone, currency, status, is_default)
     VALUES ('ws-default', 'المساحة الرئيسية', 'default', 'مساحة العمل الافتراضية للمنصة', ?, 'USD', 'active', 1)`
  ).run(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

  db.prepare(
    `INSERT OR IGNORE INTO platform_users (id, email, display_name, role_title, is_platform_owner, is_active)
     VALUES ('usr-owner-local', 'owner@ak-telehup.local', 'المالك المحلي', 'Platform Owner', 1, 1)`
  ).run();

  seedRolesForWorkspace(db, 'ws-default');

  db.prepare(
    `INSERT OR IGNORE INTO workspace_memberships (id, workspace_id, user_id, role_id, is_active)
     VALUES ('mem-owner-default', 'ws-default', 'usr-owner-local', 'role-ws-default-owner', 1)`
  ).run();

  // Migrate legacy settings & daily_stats into ws-default companion tables idempotently
  db.exec(`
    INSERT OR IGNORE INTO workspace_settings (workspace_id, key, value)
    SELECT 'ws-default', key, value FROM settings;

    INSERT OR IGNORE INTO workspace_daily_stats (workspace_id, date, adds, dms, scrapes, errors)
    SELECT 'ws-default', date, adds, dms, scrapes, errors FROM daily_stats;
  `);

  return {
    tablesEnsured: [
      'account_folders',
      'fingerprints_db',
      'sms_registration_tasks',
      'saved_interactive_posts',
      'account_contacts',
      'interceptor_rules',
      'forwarder_links',
      'warming_plan_progress',
      'task_reports',
      'workspace_settings',
      'workspace_daily_stats',
      'workspaces',
      'platform_users',
      'platform_roles',
      'workspace_memberships',
      'platform_invitations',
      'platform_sessions',
      'approval_requests',
      'rbac_audit_events',
    ],
    columnsAdded,
    defaultFoldersSeeded: true,
  };
}

