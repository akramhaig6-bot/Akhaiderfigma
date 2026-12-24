import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { maskUsername } from '../src/engine/proxyPoolLogic';
import { isProxyEligibleForTelegram } from '../src/engine/proxyPoolLogic';
import type {
  AccountContactEntry,
  AccountFolder,
  AccountPrivacySettings,
  AccountRole,
  AiProvider,
  ApiKeyEntry,
  AudienceLead,
  AutoResponderRule,
  AutoWarmerConfig,
  BlacklistRule,
  CaptchaProvider,
  DailyStatEntry,
  DeviceFingerprintRecord,
  ExecutionMode,
  FollowUpRule,
  InboxThread,
  LiveTask,
  OperatorContextSummary,
  ProxyNode,
  ScheduledPostEntry,
  SmsProviderConfigSummary,
  SmsRegistrationTask,
  SystemEventLog,
  TelegramAccount,
  WarmingDaySpec,
  WarmingPlanProgress,
  WarmingPlanType,
  WorkSchedule,
} from '../src/types/omni';
import {
  computeAccountHealthAndRisk,
  extractPhoneCountryCode,
  type SmsProviderId,
} from '../src/engine/accountVaultLogic';
import {
  canAccessAccountScope,
  hasSensitivePermission,
  maskSensitivePhone,
} from '../src/engine/platformRbacLogic';
import { buildGradualWarmingMatrix, getWarmingPlanTotalDays } from '../src/engine/warmingAndScraperLogic';
import { runOmniSuiteMigrations } from './db/migrations';
import { runOperationsMigrations } from './db/operationsMigrations';
import { runScraperMigrations } from './db/scraperMigrations';
import { runGrowthMigrations } from './db/growthMigrations';
import { runSuiteExtensionsMigrations } from './db/suiteExtensionsMigrations';
import { createPlatformRepository } from './db/platformRepo';
import { createAccountsRepository } from './db/accountsRepo';
import { createOperationsRepository } from './db/operationsRepo';
import { createScraperRepository } from './db/scraperRepo';
import { createGrowthRepository } from './db/growthRepo';
import { createSuiteExtensionsRepository } from './db/suiteExtensionsRepo';

interface RequestScopeContext {
  workspaceId: string;
  operatorContext?: OperatorContextSummary;
}

const workspaceScopeStorage = new AsyncLocalStorage<RequestScopeContext>();

export function runWithWorkspaceScope<T>(
  workspaceId: string,
  fn: () => T,
  operatorContext?: OperatorContextSummary
): T {
  return workspaceScopeStorage.run({ workspaceId: workspaceId || 'ws-default', operatorContext }, fn);
}

export function getCurrentWorkspaceId(explicitWorkspaceId?: string): string {
  return explicitWorkspaceId || workspaceScopeStorage.getStore()?.workspaceId || 'ws-default';
}

export function getCurrentOperatorContext(): OperatorContextSummary | undefined {
  return workspaceScopeStorage.getStore()?.operatorContext;
}

const stateBus = new EventEmitter();
stateBus.setMaxListeners(0);

export function subscribeStateUpdates(listener: (workspaceId?: string) => void): () => void {
  stateBus.on('changed', listener);
  return () => stateBus.off('changed', listener);
}

export function notifyStateChanged(workspaceId?: string): void {
  stateBus.emit('changed', workspaceId ?? workspaceScopeStorage.getStore()?.workspaceId);
}

export interface SseProgressEvent {
  type: string;
  ts: number;
  workspaceId?: string;
  [key: string]: unknown;
}

export function subscribeSseEvents(listener: (event: SseProgressEvent) => void): () => void {
  stateBus.on('sse_event', listener);
  return () => stateBus.off('sse_event', listener);
}

export function emitSseEvent(type: string, payload: Record<string, unknown> = {}): void {
  const wsId = (typeof payload.workspaceId === 'string' && payload.workspaceId) || getCurrentWorkspaceId();
  stateBus.emit('sse_event', { type, ts: Date.now(), workspaceId: wsId, ...payload });
}

export function runTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

export function closeDatabase(): void {
  try {
    db.close();
  } catch {
    // ignore close failure on shutdown
  }
}

export function listProtectedDestinationTokens(workspaceId?: string): Set<string> {
  const wsId = getCurrentWorkspaceId(workspaceId);
  const tokens = new Set<string>();
  try {
    const rows = db
      .prepare('SELECT target_ref FROM growth_destinations WHERE workspace_id = ?')
      .all(wsId) as Array<{ target_ref?: string }>;
    for (const r of rows) {
      const ref = String(r.target_ref || '').trim().toLowerCase().replace(/^https?:\/\/t\.me\//, '').replace(/^@/, '');
      if (ref) tokens.add(ref);
    }
  } catch {
    // table may not exist yet
  }
  try {
    const rows = db
      .prepare('SELECT value FROM workspace_settings WHERE workspace_id = ? AND key LIKE ?')
      .all(wsId, '%dest%') as Array<{ value?: string }>;
    for (const r of rows) {
      const raw = String(r.value || '').toLowerCase();
      for (const m of raw.matchAll(/@?([a-z0-9_]{4,32})/g)) {
        if (m[1]) tokens.add(m[1]);
      }
    }
  } catch {
    // ignore
  }
  return tokens;
}

export function updateAccountCustomWindowJson(accountId: string, customWindowJson: string | null, workspaceId?: string): void {
  const wsId = getCurrentWorkspaceId(workspaceId);
  try {
    db.prepare('UPDATE growth_account_meta SET custom_window_json = ? WHERE account_id = ? AND workspace_id = ?').run(customWindowJson, accountId, wsId);
  } catch {
    // row may not exist yet; growthRepo creates defaults on demand
  }
}

export function isEncryptionKeyConfigured(): boolean {
  return Boolean(process.env.OMNI_ENCRYPTION_KEY?.trim());
}

function getAtRestKey(): Buffer | null {
  const raw = process.env.OMNI_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

function sealSecret(plain: string | undefined | null): string | null {
  if (!plain) return null;
  const key = getAtRestKey();
  if (!key) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function unsealSecret(stored: string | undefined | null): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  const key = getAtRestKey();
  if (!key) return '';
  const parts = stored.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const data = Buffer.from(parts[4], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export interface StoredAccountRow extends TelegramAccount {
  sessionString?: string;
}

export interface StoredApiKeyRow extends ApiKeyEntry {}

export interface BotTokenEntry {
  id: string;
  botUsername: string;
  botName: string;
  createdAt: string;
  maskedToken: string;
}

export interface StoredBotTokenRow extends BotTokenEntry {
  token: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'omni_suite.db');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const db = new DatabaseSync(DB_PATH);

if (!process.env.OMNI_ENCRYPTION_KEY?.trim()) {
  console.warn('[SECURITY] OMNI_ENCRYPTION_KEY is not set — sensitive tokens and sessions are stored unencrypted in SQLite.');
}

export async function createAutoSqliteBackup(): Promise<{ ok: boolean; filePath?: string; error?: string }> {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const destPath = path.join(BACKUPS_DIR, `auto-backup-${stamp}.sqlite`);
    const sqliteMod = (await import('node:sqlite')) as { backup?: (src: DatabaseSync, dest: string) => Promise<number> };
    if (typeof sqliteMod.backup === 'function') {
      await sqliteMod.backup(db, destPath);
    } else {
      db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
    }
    // Keep only the 5 most recent automatic backups
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.startsWith('auto-backup-') && f.endsWith('.sqlite'))
      .sort()
      .reverse();
    for (const old of files.slice(5)) {
      try {
        fs.unlinkSync(path.join(BACKUPS_DIR, old));
      } catch {
        // ignore old file cleanup failure
      }
    }
    return { ok: true, filePath: path.relative(process.cwd(), destPath) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'فشل إنشاء النسخة الاحتياطية.' };
  }
}

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS proxies (
    id TEXT PRIMARY KEY,
    protocol TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    username TEXT,
    password TEXT,
    secret TEXT,
    country TEXT NOT NULL,
    latencyMs INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'standby',
    assignedAccountCount INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    apiId TEXT NOT NULL,
    apiHash TEXT NOT NULL,
    appTitle TEXT NOT NULL,
    boundProxyId TEXT,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bot_tokens (
    id TEXT PRIMARY KEY,
    botUsername TEXT NOT NULL,
    botName TEXT NOT NULL,
    token TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    displayName TEXT NOT NULL,
    username TEXT NOT NULL,
    state TEXT NOT NULL,
    sessionFormat TEXT NOT NULL,
    sessionString TEXT,
    proxyId TEXT,
    apiKeyId TEXT,
    fingerprintJson TEXT NOT NULL,
    has2FA INTEGER NOT NULL DEFAULT 0,
    hasAvatar INTEGER NOT NULL DEFAULT 0,
    hasBio INTEGER NOT NULL DEFAULT 0,
    bio TEXT,
    sessionAgeDays INTEGER NOT NULL DEFAULT 1,
    warmingHours INTEGER NOT NULL DEFAULT 0,
    trustScore INTEGER NOT NULL DEFAULT 25,
    dailyAddsUsed INTEGER NOT NULL DEFAULT 0,
    dailyAddsCap INTEGER NOT NULL DEFAULT 35,
    dailyDmsUsed INTEGER NOT NULL DEFAULT 0,
    floodWaitSeconds INTEGER NOT NULL DEFAULT 0,
    quarantineUntilIso TEXT,
    spamBotSummary TEXT NOT NULL,
    lastCheckedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    username TEXT NOT NULL,
    displayName TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    phone TEXT,
    isBot INTEGER NOT NULL DEFAULT 0,
    isAdmin INTEGER NOT NULL DEFAULT 0,
    isDeleted INTEGER NOT NULL DEFAULT 0,
    hasPhoto INTEGER NOT NULL DEFAULT 0,
    isPremium INTEGER NOT NULL DEFAULT 0,
    lastSeen TEXT NOT NULL DEFAULT 'recently',
    sourceGroup TEXT NOT NULL DEFAULT '',
    recentMessage TEXT,
    aiScore INTEGER,
    aiCategory TEXT,
    aiLanguage TEXT,
    aiReason TEXT,
    inDmFallbackQueue INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    peerId TEXT,
    leadName TEXT NOT NULL,
    leadUsername TEXT NOT NULL,
    accountId TEXT,
    accountPhone TEXT NOT NULL,
    accountName TEXT NOT NULL,
    unreadCount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'new',
    lastOutboundAt TEXT,
    followUpSent INTEGER NOT NULL DEFAULT 0,
    followUpStep INTEGER NOT NULL DEFAULT 0,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    threadId TEXT NOT NULL,
    sender TEXT NOT NULL,
    text TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    FOREIGN KEY(threadId) REFERENCES threads(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    module TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    activeAccountPhone TEXT NOT NULL,
    algorithm TEXT,
    lastEvent TEXT NOT NULL,
    configJson TEXT
  );

  CREATE TABLE IF NOT EXISTS logs (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL,
    scenario TEXT NOT NULL,
    accountPhone TEXT NOT NULL,
    actionTaken TEXT NOT NULL,
    severity TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS blacklist (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    value TEXT NOT NULL,
    reason TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_stats (
    date TEXT PRIMARY KEY,
    adds INTEGER NOT NULL DEFAULT 0,
    dms INTEGER NOT NULL DEFAULT 0,
    scrapes INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS scheduled_posts (
    id TEXT PRIMARY KEY,
    botId TEXT NOT NULL,
    chatId TEXT NOT NULL,
    text TEXT NOT NULL,
    mediaUrl TEXT,
    buttonText TEXT,
    buttonUrl TEXT,
    scheduleAtIso TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    lastError TEXT
  );
`);

const MIGRATIONS = [
  'ALTER TABLE tasks ADD COLUMN configJson TEXT',
  'ALTER TABLE accounts ADD COLUMN bio TEXT',
  'ALTER TABLE threads ADD COLUMN lastOutboundAt TEXT',
  'ALTER TABLE threads ADD COLUMN followUpSent INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE threads ADD COLUMN followUpStep INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE threads ADD COLUMN notes TEXT',
  'ALTER TABLE proxies ADD COLUMN secret TEXT',
];
for (const sql of MIGRATIONS) {
  try {
    db.exec(sql);
  } catch {
    // Column already exists
  }
}

runOmniSuiteMigrations(db);
runOperationsMigrations(db);
runScraperMigrations(db);
runGrowthMigrations(db);
runSuiteExtensionsMigrations(db);

// Non-destructive additive migrations for Section A unified foundation (A2, A5)
const SECTION_A_MIGRATIONS = [
  `ALTER TABLE blacklist ADD COLUMN scope TEXT NOT NULL DEFAULT 'global'`,
  `ALTER TABLE blacklist ADD COLUMN added_by TEXT NOT NULL DEFAULT 'manual'`,
  `ALTER TABLE blacklist ADD COLUMN created_at TEXT`,
  `ALTER TABLE growth_account_meta ADD COLUMN custom_window_json TEXT`,
];
for (const sql of SECTION_A_MIGRATIONS) {
  try {
    db.exec(sql);
  } catch {
    // Column already exists
  }
}

// Non-destructive additive migrations for Section B (B1 2FA timestamp, B4 DC ID, B7 per-account overrides)
const SECTION_B_MIGRATIONS = [
  'ALTER TABLE accounts ADD COLUMN dc_id INTEGER',
  'ALTER TABLE accounts ADD COLUMN two_fa_updated_at TEXT',
  'ALTER TABLE accounts ADD COLUMN overrides_json TEXT',
];
for (const sql of SECTION_B_MIGRATIONS) {
  try {
    db.exec(sql);
  } catch {
    // Column already exists
  }
}

// Non-destructive additive migrations for Messaging & Inbox CRM safety
const MESSAGING_CRM_MIGRATIONS = [
  'ALTER TABLE threads ADD COLUMN followUpPaused INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE threads ADD COLUMN hasMedia INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE threads ADD COLUMN lastMediaType TEXT',
  'ALTER TABLE threads ADD COLUMN autoReplyCount INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE threads ADD COLUMN lastAutoReplyAt TEXT',
];
for (const sql of MESSAGING_CRM_MIGRATIONS) {
  try {
    db.exec(sql);
  } catch {
    // Column already exists
  }
}

// One-time idempotent sync of legacy suppression_entries into unified blacklist (Decision #2)
try {
  const existingSupp = db
    .prepare('SELECT id, workspace_id, match_type, match_value, reason, scope, added_by, created_at FROM suppression_entries')
    .all() as Array<Record<string, unknown>>;
  const insBl = db.prepare(
    `INSERT OR IGNORE INTO blacklist (id, type, value, reason, workspace_id, scope, added_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const s of existingSupp) {
    const id = `supp-${String(s.id)}`;
    insBl.run(
      id,
      String(s.match_type ?? 'username'),
      String(s.match_value ?? ''),
      String(s.reason ?? 'opt_out'),
      String(s.workspace_id ?? 'ws-default'),
      String(s.scope ?? 'global'),
      String(s.added_by ?? 'manual'),
      s.created_at ? String(s.created_at) : new Date().toISOString()
    );
  }
} catch {
  // Safe ignore if table shape differs in fresh DB
}

const DEFAULT_SCHEDULE: WorkSchedule = {
  enabled: true,
  startHour: '09:00',
  endHour: '22:00',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  activeDays: ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'],
  nightLockEnabled: false,
};

const DEFAULT_AUTO_WARMER: AutoWarmerConfig = {
  enabled: false,
  intervalMinutes: 30,
  channels: ['@telegram', '@durov'],
  reactEmoji: '👍',
  enableP2pAiChat: true,
  lastRunIso: null,
};

export function getGlobalSetting<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined;
  if (!row?.value) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setGlobalSetting(key: string, value: unknown): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value)
  );
  notifyStateChanged();
}

export const platformRepo = createPlatformRepository({
  db,
  sealSecret,
  unsealSecret,
  getGlobalSetting,
  setGlobalSetting,
  notifyStateChanged,
});

export const accountsRepo = createAccountsRepository({
  db,
  getCurrentWorkspaceId,
  getSetting,
  setSetting,
  sealSecret,
  unsealSecret,
  notifyStateChanged,
});

export const opsRepo = createOperationsRepository({
  db,
  getCurrentWorkspaceId,
  sealSecret: (plain: string) => sealSecret(plain) ?? '',
  unsealSecret,
  notifyStateChanged,
});

export const scraperRepo = createScraperRepository({
  db,
  getCurrentWorkspaceId,
  sealSecret: (plain: string) => sealSecret(plain) ?? '',
  unsealSecret,
  notifyStateChanged,
  listLeads: () => listLeads(),
  upsertLeads: (items, workspaceId) => upsertLeads(items, workspaceId),
});

export const growthRepo = createGrowthRepository({
  db,
  getCurrentWorkspaceId,
  notifyStateChanged,
});

export const suiteExtRepo = createSuiteExtensionsRepository({
  db,
  getWorkspaceId: getCurrentWorkspaceId,
});

export function getSetting<T>(key: string, fallback: T, workspaceId?: string): T {
  const wsId = getCurrentWorkspaceId(workspaceId);
  const wsRow = db
    .prepare('SELECT value FROM workspace_settings WHERE workspace_id = ? AND key = ?')
    .get(wsId, key) as { value?: string } | undefined;
  if (wsRow?.value) {
    try {
      return JSON.parse(wsRow.value) as T;
    } catch {
      return fallback;
    }
  }
  if (wsId === 'ws-default') {
    return getGlobalSetting(key, fallback);
  }
  return fallback;
}

export function setSetting(key: string, value: unknown, workspaceId?: string): void {
  const wsId = getCurrentWorkspaceId(workspaceId);
  const json = JSON.stringify(value);
  db.prepare(
    `INSERT INTO workspace_settings (workspace_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value`
  ).run(wsId, key, json);
  if (wsId === 'ws-default') {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      key,
      json
    );
  }
  notifyStateChanged();
}

export function getExecutionMode(): ExecutionMode {
  return getSetting<ExecutionMode>('executionMode', 'balanced');
}

export function getKillSwitch(): boolean {
  return getSetting<boolean>('killSwitchTriggered', false);
}

export function getSchedule(): WorkSchedule {
  return getSetting<WorkSchedule>('schedule', DEFAULT_SCHEDULE);
}

export function getFollowUpRule(): FollowUpRule {
  return getSetting<FollowUpRule>('followUpRule', {
    enabled: false,
    delayHours: 24,
    message: '',
    steps: [],
  });
}

export function getAutoResponderRule(): AutoResponderRule {
  return getSetting<AutoResponderRule>('autoResponderRule', {
    enabled: false,
    promptContext: 'أجب بلباقة واحترافية ووضح تفاصيل الخدمة وساعات العمل.',
  });
}

export function getAutoWarmerConfig(): AutoWarmerConfig {
  return getSetting<AutoWarmerConfig>('autoWarmerConfig', DEFAULT_AUTO_WARMER);
}

export const DEFAULT_EXTENDED_SYSTEM_SETTINGS = {
  connectionTimeoutMs: 5000,
  proxyRetryCount: 2,
  maxParallelWorkers: 8,
  globalDelayMinMs: 1200,
  globalDelayMaxMs: 3500,
  clientVersion: '10.14.5',
  autoUpdateCheck: true,
  lastUpdateCheckIso: null as string | null,
  autoProxyRotation: true,
  floodWaitErrorCap: 5,
  logsSavePath: 'data/logs',
  captchaProvider: '2captcha' as CaptchaProvider,
  captchaApiKeySealed: '',
  aiProvider: 'gemini' as AiProvider,
  aiModel: 'gemini-4-hydrogen',
  aiBaseUrl: '',
  aiApiKeySealed: '',
};

function maskKeyValue(plain: string): string {
  if (!plain) return '';
  if (plain.length <= 8) return '••••••••';
  return `${plain.slice(0, 4)}••••${plain.slice(-4)}`;
}

export function getExtendedSystemSettings() {
  const stored = getSetting<typeof DEFAULT_EXTENDED_SYSTEM_SETTINGS>(
    'extendedSystemSettings',
    DEFAULT_EXTENDED_SYSTEM_SETTINGS
  );
  const merged = { ...DEFAULT_EXTENDED_SYSTEM_SETTINGS, ...stored };
  const plainCaptcha = unsealSecret(merged.captchaApiKeySealed);
  const plainAi = unsealSecret(merged.aiApiKeySealed);

  return {
    connectionTimeoutMs: merged.connectionTimeoutMs,
    proxyRetryCount: merged.proxyRetryCount,
    maxParallelWorkers: merged.maxParallelWorkers,
    globalDelayMinMs: merged.globalDelayMinMs,
    globalDelayMaxMs: merged.globalDelayMaxMs,
    clientVersion: merged.clientVersion,
    autoUpdateCheck: merged.autoUpdateCheck,
    lastUpdateCheckIso: merged.lastUpdateCheckIso ?? null,
    autoProxyRotation: merged.autoProxyRotation,
    floodWaitErrorCap: merged.floodWaitErrorCap,
    logsSavePath: merged.logsSavePath,
    captchaProvider: merged.captchaProvider,
    hasCaptchaApiKey: Boolean(plainCaptcha),
    captchaApiKeyMasked: maskKeyValue(plainCaptcha),
    aiProvider: merged.aiProvider,
    aiModel: merged.aiModel,
    aiBaseUrl: merged.aiBaseUrl || '',
    hasAiApiKey: Boolean(plainAi),
    aiApiKeyMasked: maskKeyValue(plainAi),
  };
}

export function getUnsealedCaptchaApiKey(): string {
  const stored = getSetting<typeof DEFAULT_EXTENDED_SYSTEM_SETTINGS>(
    'extendedSystemSettings',
    DEFAULT_EXTENDED_SYSTEM_SETTINGS
  );
  return unsealSecret(stored.captchaApiKeySealed);
}

export function saveExtendedSystemSettings(
  next: Omit<typeof DEFAULT_EXTENDED_SYSTEM_SETTINGS, 'captchaApiKeySealed' | 'aiApiKeySealed'> & {
    newCaptchaApiKey?: string;
    clearCaptchaApiKey?: boolean;
    newAiApiKey?: string;
    clearAiApiKey?: boolean;
  }
) {
  const prev = {
    ...DEFAULT_EXTENDED_SYSTEM_SETTINGS,
    ...getSetting<typeof DEFAULT_EXTENDED_SYSTEM_SETTINGS>(
      'extendedSystemSettings',
      DEFAULT_EXTENDED_SYSTEM_SETTINGS
    ),
  };

  let captchaApiKeySealed = prev.captchaApiKeySealed;
  if (next.clearCaptchaApiKey) {
    captchaApiKeySealed = '';
  } else if (next.newCaptchaApiKey && next.newCaptchaApiKey.trim() && !next.newCaptchaApiKey.includes('••••')) {
    captchaApiKeySealed = sealSecret(next.newCaptchaApiKey.trim()) ?? '';
  }

  let aiApiKeySealed = prev.aiApiKeySealed;
  if (next.clearAiApiKey) {
    aiApiKeySealed = '';
  } else if (next.newAiApiKey && next.newAiApiKey.trim() && !next.newAiApiKey.includes('••••')) {
    aiApiKeySealed = sealSecret(next.newAiApiKey.trim()) ?? '';
  }

  const record = {
    connectionTimeoutMs: next.connectionTimeoutMs,
    proxyRetryCount: next.proxyRetryCount,
    maxParallelWorkers: next.maxParallelWorkers,
    globalDelayMinMs: next.globalDelayMinMs,
    globalDelayMaxMs: next.globalDelayMaxMs,
    clientVersion: next.clientVersion,
    autoUpdateCheck: next.autoUpdateCheck,
    lastUpdateCheckIso: next.lastUpdateCheckIso ?? prev.lastUpdateCheckIso ?? null,
    autoProxyRotation: next.autoProxyRotation,
    floodWaitErrorCap: next.floodWaitErrorCap,
    logsSavePath: next.logsSavePath,
    captchaProvider: next.captchaProvider,
    captchaApiKeySealed,
    aiProvider: next.aiProvider,
    aiModel: next.aiModel,
    aiBaseUrl: next.aiBaseUrl ?? '',
    aiApiKeySealed,
  };

  setSetting('extendedSystemSettings', record);
  return getExtendedSystemSettings();
}

export function incrementDailyStat(field: 'adds' | 'dms' | 'scrapes' | 'errors', amount = 1, dateStr?: string): void {
  const wsId = getCurrentWorkspaceId();
  const date = dateStr || new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT OR IGNORE INTO workspace_daily_stats (workspace_id, date, adds, dms, scrapes, errors) VALUES (?, ?, 0, 0, 0, 0)`
  ).run(wsId, date);
  if (field === 'adds') {
    db.prepare('UPDATE workspace_daily_stats SET adds = adds + ? WHERE workspace_id = ? AND date = ?').run(amount, wsId, date);
  } else if (field === 'dms') {
    db.prepare('UPDATE workspace_daily_stats SET dms = dms + ? WHERE workspace_id = ? AND date = ?').run(amount, wsId, date);
  } else if (field === 'scrapes') {
    db.prepare('UPDATE workspace_daily_stats SET scrapes = scrapes + ? WHERE workspace_id = ? AND date = ?').run(amount, wsId, date);
  } else {
    db.prepare('UPDATE workspace_daily_stats SET errors = errors + ? WHERE workspace_id = ? AND date = ?').run(amount, wsId, date);
  }
  if (wsId === 'ws-default') {
    db.prepare(`INSERT OR IGNORE INTO daily_stats (date, adds, dms, scrapes, errors) VALUES (?, 0, 0, 0, 0)`).run(date);
    if (field === 'adds') db.prepare('UPDATE daily_stats SET adds = adds + ? WHERE date = ?').run(amount, date);
    else if (field === 'dms') db.prepare('UPDATE daily_stats SET dms = dms + ? WHERE date = ?').run(amount, date);
    else if (field === 'scrapes') db.prepare('UPDATE daily_stats SET scrapes = scrapes + ? WHERE date = ?').run(amount, date);
    else db.prepare('UPDATE daily_stats SET errors = errors + ? WHERE date = ?').run(amount, date);
  }
  notifyStateChanged();
}

export function listDailyStats(days = 14): DailyStatEntry[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT date, adds, dms, scrapes, errors FROM workspace_daily_stats WHERE workspace_id = ? ORDER BY date DESC LIMIT ?')
    .all(wsId, days) as Array<Record<string, unknown>>;
  return rows
    .map((r) => ({
      date: String(r.date),
      adds: Number(r.adds),
      dms: Number(r.dms),
      scrapes: Number(r.scrapes),
      errors: Number(r.errors),
    }))
    .reverse();
}

export function listScheduledPosts(): ScheduledPostEntry[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM scheduled_posts WHERE workspace_id = ? ORDER BY scheduleAtIso ASC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    botId: String(r.botId),
    chatId: String(r.chatId),
    text: String(r.text),
    mediaUrl: r.mediaUrl ? String(r.mediaUrl) : undefined,
    buttonText: r.buttonText ? String(r.buttonText) : undefined,
    buttonUrl: r.buttonUrl ? String(r.buttonUrl) : undefined,
    scheduleAtIso: String(r.scheduleAtIso),
    status: r.status as ScheduledPostEntry['status'],
    lastError: r.lastError ? String(r.lastError) : undefined,
  }));
}

export function insertScheduledPost(post: ScheduledPostEntry): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    `INSERT INTO scheduled_posts (id, botId, chatId, text, mediaUrl, buttonText, buttonUrl, scheduleAtIso, status, lastError, workspace_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    post.id,
    post.botId,
    post.chatId,
    post.text,
    post.mediaUrl ?? null,
    post.buttonText ?? null,
    post.buttonUrl ?? null,
    post.scheduleAtIso,
    post.status,
    post.lastError ?? null,
    wsId
  );
  notifyStateChanged();
}

export function updateScheduledPostStatus(id: string, status: ScheduledPostEntry['status'], lastError?: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('UPDATE scheduled_posts SET status = ?, lastError = ? WHERE id = ? AND workspace_id = ?').run(
    status,
    lastError ?? null,
    id,
    wsId
  );
  notifyStateChanged();
}

export function deleteScheduledPost(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM scheduled_posts WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

function parseTagsJson(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((t) => String(t)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function listProxies(): ProxyNode[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM accounts a WHERE a.proxyId = p.id AND a.workspace_id = ?) AS liveAssignedCount,
        m.pool_id AS metaPoolId,
        m.provider_id AS metaProviderId,
        m.proxy_type AS metaProxyType,
        m.reputation_score AS metaReputationScore,
        m.quarantine_reason AS metaQuarantineReason,
        m.quarantined_at AS metaQuarantinedAt,
        m.expires_at AS metaExpiresAt,
        m.monthly_cost_usd AS metaMonthlyCostUsd,
        m.tags_json AS metaTagsJson,
        m.disabled AS metaDisabled,
        (SELECT ch.exit_ip FROM proxy_check_history ch WHERE ch.proxy_id = p.id AND ch.workspace_id = ? ORDER BY ch.id DESC LIMIT 1) AS lastExitIp,
        (SELECT ch.telegram_ok FROM proxy_check_history ch WHERE ch.proxy_id = p.id AND ch.workspace_id = ? ORDER BY ch.id DESC LIMIT 1) AS lastTelegramOk,
        (SELECT ch.checked_at FROM proxy_check_history ch WHERE ch.proxy_id = p.id AND ch.workspace_id = ? ORDER BY ch.id DESC LIMIT 1) AS lastCheckedAt
       FROM proxies p
       LEFT JOIN proxy_metadata m ON m.proxy_id = p.id AND m.workspace_id = p.workspace_id
       WHERE p.workspace_id = ?
       ORDER BY p.rowid DESC`
    )
    .all(wsId, wsId, wsId, wsId, wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const hasAuth = Boolean(r.username || r.password);
    return {
      id: String(r.id),
      protocol: r.protocol as ProxyNode['protocol'],
      host: String(r.host),
      port: Number(r.port),
      country: String(r.country),
      latencyMs: Number(r.latencyMs),
      status: r.status as ProxyNode['status'],
      assignedAccountCount: Number(r.liveAssignedCount ?? r.assignedAccountCount ?? 0),
      secret: r.secret ? '••••••••' : undefined,
      hasAuth,
      usernameMasked: maskUsername(r.username ? String(r.username) : null),
      poolId: r.metaPoolId ? String(r.metaPoolId) : null,
      providerId: r.metaProviderId ? String(r.metaProviderId) : null,
      proxyType: r.metaProxyType ? (String(r.metaProxyType) as ProxyNode['proxyType']) : undefined,
      reputationScore: r.metaReputationScore !== null && r.metaReputationScore !== undefined ? Number(r.metaReputationScore) : undefined,
      quarantineReason: r.metaQuarantineReason ? String(r.metaQuarantineReason) : null,
      quarantinedAt: r.metaQuarantinedAt ? String(r.metaQuarantinedAt) : null,
      expiresAt: r.metaExpiresAt ? String(r.metaExpiresAt) : null,
      monthlyCostUsd: r.metaMonthlyCostUsd !== null && r.metaMonthlyCostUsd !== undefined ? Number(r.metaMonthlyCostUsd) : undefined,
      tags: parseTagsJson(r.metaTagsJson),
      disabled: Boolean(r.metaDisabled),
      exitIp: r.lastExitIp ? String(r.lastExitIp) : null,
      telegramOk: r.lastTelegramOk !== null && r.lastTelegramOk !== undefined ? Boolean(r.lastTelegramOk) : undefined,
      lastCheckedAt: r.lastCheckedAt ? String(r.lastCheckedAt) : null,
    };
  });
}

export function getProxyById(
  id: string
): (ProxyNode & { username?: string; password?: string; secret?: string }) | null {
  const wsId = getCurrentWorkspaceId();
  const r = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM accounts a WHERE a.proxyId = p.id AND a.workspace_id = ?) AS liveAssignedCount,
        m.pool_id AS metaPoolId,
        m.provider_id AS metaProviderId,
        m.proxy_type AS metaProxyType,
        m.reputation_score AS metaReputationScore,
        m.quarantine_reason AS metaQuarantineReason,
        m.quarantined_at AS metaQuarantinedAt,
        m.expires_at AS metaExpiresAt,
        m.monthly_cost_usd AS metaMonthlyCostUsd,
        m.tags_json AS metaTagsJson,
        m.disabled AS metaDisabled
       FROM proxies p
       LEFT JOIN proxy_metadata m ON m.proxy_id = p.id AND m.workspace_id = p.workspace_id
       WHERE p.id = ? AND p.workspace_id = ?`
    )
    .get(wsId, id, wsId) as Record<string, unknown> | undefined;
  if (!r) return null;
  const pwd = unsealSecret(r.password ? String(r.password) : null);
  const sec = unsealSecret(r.secret ? String(r.secret) : null);
  const uname = r.username ? String(r.username) : undefined;
  return {
    id: String(r.id),
    protocol: r.protocol as ProxyNode['protocol'],
    host: String(r.host),
    port: Number(r.port),
    username: uname,
    password: pwd || undefined,
    secret: sec || undefined,
    country: String(r.country),
    latencyMs: Number(r.latencyMs),
    status: r.status as ProxyNode['status'],
    assignedAccountCount: Number(r.liveAssignedCount ?? r.assignedAccountCount ?? 0),
    hasAuth: Boolean(uname || pwd),
    usernameMasked: maskUsername(uname),
    poolId: r.metaPoolId ? String(r.metaPoolId) : null,
    providerId: r.metaProviderId ? String(r.metaProviderId) : null,
    proxyType: r.metaProxyType ? (String(r.metaProxyType) as ProxyNode['proxyType']) : undefined,
    reputationScore: r.metaReputationScore !== null && r.metaReputationScore !== undefined ? Number(r.metaReputationScore) : undefined,
    quarantineReason: r.metaQuarantineReason ? String(r.metaQuarantineReason) : null,
    quarantinedAt: r.metaQuarantinedAt ? String(r.metaQuarantinedAt) : null,
    expiresAt: r.metaExpiresAt ? String(r.metaExpiresAt) : null,
    monthlyCostUsd: r.metaMonthlyCostUsd !== null && r.metaMonthlyCostUsd !== undefined ? Number(r.metaMonthlyCostUsd) : undefined,
    tags: parseTagsJson(r.metaTagsJson),
    disabled: Boolean(r.metaDisabled),
  };
}

export function upsertProxy(
  p: Omit<ProxyNode, 'username' | 'password' | 'secret'> & { username?: string | null; password?: string | null; secret?: string | null },
  options?: { clearCredentials?: boolean }
): void {
  const wsId = getCurrentWorkspaceId();
  const clearCreds = Boolean(options?.clearCredentials);
  const secretToStore = p.secret && p.secret !== '••••••••' ? p.secret : null;
  if (clearCreds) {
    db.prepare(
      `INSERT INTO proxies (id, protocol, host, port, username, password, secret, country, latencyMs, status, assignedAccountCount, workspace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         protocol = excluded.protocol,
         host = excluded.host,
         port = excluded.port,
         username = excluded.username,
         password = excluded.password,
         secret = excluded.secret,
         country = excluded.country,
         latencyMs = excluded.latencyMs,
         status = excluded.status,
         assignedAccountCount = excluded.assignedAccountCount
       WHERE proxies.workspace_id = excluded.workspace_id`
    ).run(
      p.id,
      p.protocol,
      p.host,
      p.port,
      p.username ?? null,
      sealSecret(p.password ?? null),
      sealSecret(secretToStore),
      p.country,
      p.latencyMs,
      p.status,
      p.assignedAccountCount,
      wsId
    );
  } else {
    db.prepare(
      `INSERT INTO proxies (id, protocol, host, port, username, password, secret, country, latencyMs, status, assignedAccountCount, workspace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         protocol = excluded.protocol,
         host = excluded.host,
         port = excluded.port,
         username = COALESCE(excluded.username, proxies.username),
         password = COALESCE(excluded.password, proxies.password),
         secret = COALESCE(excluded.secret, proxies.secret),
         country = excluded.country,
         latencyMs = excluded.latencyMs,
         status = excluded.status,
         assignedAccountCount = excluded.assignedAccountCount
       WHERE proxies.workspace_id = excluded.workspace_id`
    ).run(
      p.id,
      p.protocol,
      p.host,
      p.port,
      p.username ?? null,
      sealSecret(p.password ?? null),
      sealSecret(secretToStore),
      p.country,
      p.latencyMs,
      p.status,
      p.assignedAccountCount,
      wsId
    );
  }
  notifyStateChanged();
}

export function countProxyDependencies(id: string): { affectedAccounts: number; affectedApiKeys: number } {
  const wsId = getCurrentWorkspaceId();
  const accRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM accounts WHERE proxyId = ? AND workspace_id = ?')
    .get(id, wsId) as { cnt?: number } | undefined;
  const keyRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM api_keys WHERE boundProxyId = ? AND workspace_id = ?')
    .get(id, wsId) as { cnt?: number } | undefined;
  return {
    affectedAccounts: Number(accRow?.cnt ?? 0),
    affectedApiKeys: Number(keyRow?.cnt ?? 0),
  };
}

export function deleteProxy(
  id: string,
  options?: { mode?: 'mark_dead' | 'failover' | 'direct' }
): { affectedAccounts: number; affectedApiKeys: number; failedOverAccounts: number; markedDeadAccounts: number } {
  const wsId = getCurrentWorkspaceId();
  const mode = options?.mode ?? 'mark_dead';
  const affectedAccountsRows = db
    .prepare('SELECT id, phone, state FROM accounts WHERE proxyId = ? AND workspace_id = ?')
    .all(id, wsId) as Array<{ id: string; phone: string; state: string }>;
  const apiKeyRes = db
    .prepare('UPDATE api_keys SET boundProxyId = NULL WHERE boundProxyId = ? AND workspace_id = ?')
    .run(id, wsId);

  let failedOverAccounts = 0;
  let markedDeadAccounts = 0;

  if (mode === 'failover' && affectedAccountsRows.length > 0) {
    const candidates = listProxies().filter(
      (p) => p.id !== id && isProxyEligibleForTelegram(p, { requireOnline: true }).eligible
    );
    const loadMap = new Map<string, number>();
    for (const c of candidates) loadMap.set(c.id, c.assignedAccountCount);
    for (const acc of affectedAccountsRows) {
      const replacement = [...candidates].sort(
        (a, b) => (loadMap.get(a.id) ?? 0) - (loadMap.get(b.id) ?? 0) || a.latencyMs - b.latencyMs
      )[0];
      if (replacement) {
        db.prepare('UPDATE accounts SET proxyId = ?, lastCheckedAt = ? WHERE id = ? AND workspace_id = ?').run(
          replacement.id,
          new Date().toISOString(),
          acc.id,
          wsId
        );
        loadMap.set(replacement.id, (loadMap.get(replacement.id) ?? 0) + 1);
        failedOverAccounts += 1;
      } else {
        db.prepare("UPDATE accounts SET proxyId = NULL, state = 'Proxy Dead', lastCheckedAt = ? WHERE id = ? AND workspace_id = ?").run(
          new Date().toISOString(),
          acc.id,
          wsId
        );
        markedDeadAccounts += 1;
      }
    }
  } else if (mode === 'direct') {
    db.prepare('UPDATE accounts SET proxyId = NULL WHERE proxyId = ? AND workspace_id = ?').run(id, wsId);
  } else {
    // Default safe behavior: never silently run bound accounts on the server's direct IP
    if (affectedAccountsRows.length > 0) {
      db.prepare("UPDATE accounts SET proxyId = NULL, state = 'Proxy Dead', lastCheckedAt = ? WHERE proxyId = ? AND workspace_id = ?").run(
        new Date().toISOString(),
        id,
        wsId
      );
      markedDeadAccounts = affectedAccountsRows.length;
    }
  }

  db.prepare('DELETE FROM proxy_metadata WHERE proxy_id = ? AND workspace_id = ?').run(id, wsId);
  db.prepare('DELETE FROM proxy_check_history WHERE proxy_id = ? AND workspace_id = ?').run(id, wsId);
  db.prepare('DELETE FROM proxies WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();

  return {
    affectedAccounts: affectedAccountsRows.length,
    affectedApiKeys: Number(apiKeyRes.changes ?? 0),
    failedOverAccounts,
    markedDeadAccounts,
  };
}

export function listApiKeys(maskHash = true): ApiKeyEntry[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM api_keys WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const rawHash = unsealSecret(String(r.apiHash));
    const masked = rawHash.length > 8 ? `${rawHash.slice(0, 4)}••••••••${rawHash.slice(-4)}` : '••••••••';
    return {
      id: String(r.id),
      apiId: String(r.apiId),
      apiHash: maskHash ? masked : rawHash,
      appTitle: String(r.appTitle),
      boundProxyId: r.boundProxyId ? String(r.boundProxyId) : null,
      createdAt: String(r.createdAt),
    };
  });
}

export function getApiKeyById(id: string): ApiKeyEntry | null {
  const wsId = getCurrentWorkspaceId();
  const r = db.prepare('SELECT * FROM api_keys WHERE id = ? AND workspace_id = ?').get(id, wsId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    apiId: String(r.apiId),
    apiHash: unsealSecret(String(r.apiHash)),
    appTitle: String(r.appTitle),
    boundProxyId: r.boundProxyId ? String(r.boundProxyId) : null,
    createdAt: String(r.createdAt),
  };
}

export function insertApiKey(k: ApiKeyEntry): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    'INSERT INTO api_keys (id, apiId, apiHash, appTitle, boundProxyId, createdAt, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(k.id, k.apiId, sealSecret(k.apiHash) ?? k.apiHash, k.appTitle, k.boundProxyId, k.createdAt, wsId);
  notifyStateChanged();
}

export function deleteApiKey(id: string): void {
  const wsId = getCurrentWorkspaceId();
  const inUse = db
    .prepare('SELECT COUNT(*) AS cnt FROM accounts WHERE apiKeyId = ? AND workspace_id = ?')
    .get(id, wsId) as { cnt?: number } | undefined;
  if ((inUse?.cnt ?? 0) > 0) {
    throw new Error(`لا يمكن حذف مفتاح API لأنه مرتبط بـ ${inUse?.cnt} حساب داخل مساحة العمل. انقل الحسابات لمفتاح آخر أولاً.`);
  }
  db.prepare('DELETE FROM api_keys WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

export function listBotTokens(): BotTokenEntry[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM bot_tokens WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const tok = unsealSecret(String(r.token));
    const maskedToken = tok.length > 12 ? `${tok.slice(0, 6)}••••${tok.slice(-4)}` : '••••';
    return {
      id: String(r.id),
      botUsername: String(r.botUsername),
      botName: String(r.botName),
      createdAt: String(r.createdAt),
      maskedToken,
    };
  });
}

export function getBotTokenById(id: string): StoredBotTokenRow | null {
  const wsId = getCurrentWorkspaceId();
  const r = db.prepare('SELECT * FROM bot_tokens WHERE id = ? AND workspace_id = ?').get(id, wsId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  const tok = unsealSecret(String(r.token));
  return {
    id: String(r.id),
    botUsername: String(r.botUsername),
    botName: String(r.botName),
    token: tok,
    maskedToken: `${tok.slice(0, 6)}••••${tok.slice(-4)}`,
    createdAt: String(r.createdAt),
  };
}

export function insertBotToken(b: StoredBotTokenRow): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    `INSERT INTO bot_tokens (id, botUsername, botName, token, createdAt, workspace_id) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET botUsername = excluded.botUsername, botName = excluded.botName, token = excluded.token
     WHERE bot_tokens.workspace_id = excluded.workspace_id`
  ).run(b.id, b.botUsername, b.botName, sealSecret(b.token) ?? b.token, b.createdAt, wsId);
  notifyStateChanged();
}

export function deleteBotToken(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM bot_tokens WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

function mapAccountRow(r: Record<string, unknown>, includeSession: boolean): StoredAccountRow {
  let fp = {
    deviceModel: 'Unknown',
    systemVersion: 'Unknown',
    appVersion: '1.0.0',
    langCode: 'ar',
  };
  try {
    fp = JSON.parse(String(r.fingerprintJson));
  } catch {
    // keep fallback
  }
  let tags: string[] = [];
  if (r.tags_json) {
    try {
      const parsed = JSON.parse(String(r.tags_json));
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t));
    } catch {
      tags = [];
    }
  }
  let privacySettings: AccountPrivacySettings | undefined;
  if (r.privacy_settings_json) {
    try {
      privacySettings = JSON.parse(String(r.privacy_settings_json)) as AccountPrivacySettings;
    } catch {
      privacySettings = undefined;
    }
  }

  const plainSession = r.sessionString ? unsealSecret(String(r.sessionString)) : '';
  const state = r.state as TelegramAccount['state'];
  const sessionAgeDays = Number(r.sessionAgeDays ?? 1);
  const warmingHours = Number(r.warmingHours ?? 0);
  const has2FA = Boolean(r.has2FA);
  const hasAvatar = Boolean(r.hasAvatar);
  const hasBio = Boolean(r.hasBio);
  const proxyId = r.proxyId ? String(r.proxyId) : null;
  const residentialProxyMode = Boolean(r.residential_proxy_mode);
  const unknownSessionsCount = Number(r.unknown_sessions_count ?? 0);
  const floodWaitEvents24h = Number(r.flood_wait_events_24h ?? 0);

  const computed = computeAccountHealthAndRisk({
    sessionAgeDays,
    has2FA,
    hasAvatar,
    hasBio,
    warmingHours,
    state,
    proxyId,
    residentialProxyMode,
    unknownSessionsCount,
    floodWaitEvents24h,
  });

  const trustScore = Number(r.trustScore ?? computed.healthScore);
  const healthScore =
    r.health_score !== null && r.health_score !== undefined ? Number(r.health_score) : trustScore;
  const riskScore =
    r.risk_score !== null && r.risk_score !== undefined ? Number(r.risk_score) : Math.max(0, 100 - healthScore);

  const validRoles: AccountRole[] = [
    'primary',
    'worker',
    'reserve',
    'scraper_only',
    'adder_only',
    'commenter',
    'sender',
    'host',
  ];
  const rawRole = String(r.role ?? 'worker') as AccountRole;
  const role: AccountRole = validRoles.includes(rawRole) ? rawRole : 'worker';

  const base: StoredAccountRow = {
    id: String(r.id),
    phone: String(r.phone),
    displayName: String(r.displayName),
    username: String(r.username),
    state,
    sessionFormat: r.sessionFormat as TelegramAccount['sessionFormat'],
    proxyId,
    apiKeyId: r.apiKeyId ? String(r.apiKeyId) : null,
    fingerprint: fp,
    has2FA,
    hasAvatar,
    hasBio,
    bio: r.bio ? String(r.bio) : undefined,
    sessionAgeDays,
    warmingHours,
    trustScore,
    healthScore,
    riskScore,
    dailyAddsUsed: Number(r.dailyAddsUsed ?? 0),
    dailyAddsCap: Number(r.dailyAddsCap ?? 35),
    dailyDmsUsed: Number(r.dailyDmsUsed ?? 0),
    dailyDmsCap: Number(r.daily_dms_cap ?? 25),
    dailyJoinsUsed: Number(r.daily_joins_used ?? 0),
    dailyJoinsCap: Number(r.daily_joins_cap ?? 15),
    floodWaitSeconds: Number(r.floodWaitSeconds ?? 0),
    floodWaitEvents24h,
    floodWaitLastAt: r.flood_wait_last_at ? String(r.flood_wait_last_at) : null,
    quarantineUntilIso: r.quarantineUntilIso ? String(r.quarantineUntilIso) : null,
    spamBotSummary: String(r.spamBotSummary ?? ''),
    lastCheckedAt: String(r.lastCheckedAt),
    hasConnectedSession: Boolean(plainSession && plainSession.length > 10),
    folderId: r.folder_id !== null && r.folder_id !== undefined ? Number(r.folder_id) : 1,
    poolId: r.pool_id ? String(r.pool_id) : null,
    tags,
    role,
    isPremium: Boolean(r.is_premium),
    currentModule: r.current_module ? String(r.current_module) : null,
    joinedPanelAt: r.joined_panel_at ? String(r.joined_panel_at) : String(r.lastCheckedAt),
    lastProfileEditAt: r.last_profile_edit_at ? String(r.last_profile_edit_at) : null,
    birthdate: r.birthdate ? String(r.birthdate) : null,
    personalChannel: r.personal_channel ? String(r.personal_channel) : null,
    hourlyBudgetStage: (([1, 2, 3, 4].includes(Number(r.hourly_budget_stage))
      ? Number(r.hourly_budget_stage)
      : computed.hourlyBudgetStage) as 1 | 2 | 3 | 4),
    residentialProxyMode,
    hasRecoveryEmail: Boolean(r.has_recovery_email),
    recoveryEmailHint: r.recovery_email_hint ? String(r.recovery_email_hint) : null,
    hasStored2faPassword: Boolean(r.two_fa_password_sealed),
    unknownSessionsCount,
    lastAuditAt: r.last_audit_at ? String(r.last_audit_at) : null,
    privacySettings,
    isArchived: Boolean(r.is_archived),
    isDisabled: Boolean(r.is_disabled),
    phoneCountryCode: r.phone_country_code ? String(r.phone_country_code) : undefined,
    unfreezeDate: r.unfreeze_date ? String(r.unfreeze_date) : null,
    silentCheckStatus: r.silent_check_status ? String(r.silent_check_status) : undefined,
    appVersion: r.app_version ? String(r.app_version) : undefined,
    profileGender: r.profile_gender ? String(r.profile_gender) : undefined,
    totalInvitesCount: Number(r.total_invites_count ?? 0),
    totalDmsCount: Number(r.total_dms_count ?? 0),
    totalJoinsCount: Number(r.total_joins_count ?? 0),
    totalCommentsCount: Number(r.total_comments_count ?? 0),
    stopsCount: Number(r.stops_count ?? 0),
    dcId: r.dc_id !== null && r.dc_id !== undefined ? Number(r.dc_id) : null,
    twoFaUpdatedAt: r.two_fa_updated_at ? String(r.two_fa_updated_at) : null,
    overrides: (() => {
      if (!r.overrides_json) return null;
      try {
        return JSON.parse(String(r.overrides_json)) as TelegramAccount['overrides'];
      } catch {
        return null;
      }
    })(),
  };
  if (includeSession && plainSession) {
    base.sessionString = plainSession;
  }
  return base;
}

export function listAccounts(includeSession = false): StoredAccountRow[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM accounts WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => mapAccountRow(r, includeSession));
}

export function getAccountById(id: string, includeSession = false): StoredAccountRow | null {
  const wsId = getCurrentWorkspaceId();
  const r = db.prepare('SELECT * FROM accounts WHERE id = ? AND workspace_id = ?').get(id, wsId) as
    | Record<string, unknown>
    | undefined;
  return r ? mapAccountRow(r, includeSession) : null;
}

export function upsertAccount(acc: StoredAccountRow): void {
  const wsId = getCurrentWorkspaceId();
  const folderId = acc.folderId ?? 1;
  const phoneCountryCode = acc.phoneCountryCode ?? (extractPhoneCountryCode(acc.phone) || null);
  const appVersion = acc.appVersion ?? acc.fingerprint?.appVersion ?? null;
  const computed = computeAccountHealthAndRisk({
    sessionAgeDays: acc.sessionAgeDays,
    has2FA: acc.has2FA,
    hasAvatar: acc.hasAvatar,
    hasBio: acc.hasBio,
    warmingHours: acc.warmingHours,
    state: acc.state,
    proxyId: acc.proxyId,
    residentialProxyMode: acc.residentialProxyMode,
    unknownSessionsCount: acc.unknownSessionsCount,
    floodWaitEvents24h: acc.floodWaitEvents24h,
  });
  const healthScore = acc.healthScore ?? acc.trustScore ?? computed.healthScore;
  const riskScore = acc.riskScore ?? Math.max(0, 100 - healthScore);
  const joinedPanelAt = acc.joinedPanelAt || acc.lastCheckedAt || new Date().toISOString();

  db.prepare(
    `INSERT INTO accounts (
      id, phone, displayName, username, state, sessionFormat, sessionString,
      proxyId, apiKeyId, fingerprintJson, has2FA, hasAvatar, hasBio, bio,
      sessionAgeDays, warmingHours, trustScore, dailyAddsUsed, dailyAddsCap,
      dailyDmsUsed, floodWaitSeconds, quarantineUntilIso, spamBotSummary, lastCheckedAt,
      folder_id, phone_country_code, unfreeze_date, silent_check_status, app_version,
      profile_gender, total_invites_count, total_dms_count, total_joins_count,
      pool_id, tags_json, role, is_premium, health_score, risk_score, current_module,
      joined_panel_at, last_profile_edit_at, birthdate, personal_channel,
      hourly_budget_stage, residential_proxy_mode, recovery_email_hint, has_recovery_email,
      unknown_sessions_count, last_audit_at, privacy_settings_json, is_archived, is_disabled,
      daily_dms_cap, daily_joins_used, daily_joins_cap, flood_wait_events_24h,
      flood_wait_last_at, total_comments_count, stops_count, avatar_hash, workspace_id,
      dc_id, two_fa_updated_at, overrides_json
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?
    )
    ON CONFLICT(id) DO UPDATE SET
      phone = excluded.phone,
      displayName = excluded.displayName,
      username = excluded.username,
      state = excluded.state,
      sessionFormat = excluded.sessionFormat,
      sessionString = COALESCE(excluded.sessionString, accounts.sessionString),
      proxyId = excluded.proxyId,
      apiKeyId = excluded.apiKeyId,
      fingerprintJson = excluded.fingerprintJson,
      has2FA = excluded.has2FA,
      hasAvatar = excluded.hasAvatar,
      hasBio = excluded.hasBio,
      bio = CASE WHEN excluded.bio IS NOT NULL THEN excluded.bio ELSE accounts.bio END,
      sessionAgeDays = excluded.sessionAgeDays,
      warmingHours = excluded.warmingHours,
      trustScore = excluded.trustScore,
      dailyAddsUsed = excluded.dailyAddsUsed,
      dailyAddsCap = excluded.dailyAddsCap,
      dailyDmsUsed = excluded.dailyDmsUsed,
      floodWaitSeconds = excluded.floodWaitSeconds,
      quarantineUntilIso = excluded.quarantineUntilIso,
      spamBotSummary = excluded.spamBotSummary,
      lastCheckedAt = excluded.lastCheckedAt,
      folder_id = COALESCE(excluded.folder_id, accounts.folder_id),
      phone_country_code = COALESCE(excluded.phone_country_code, accounts.phone_country_code),
      unfreeze_date = excluded.unfreeze_date,
      silent_check_status = COALESCE(excluded.silent_check_status, accounts.silent_check_status),
      app_version = COALESCE(excluded.app_version, accounts.app_version),
      profile_gender = COALESCE(excluded.profile_gender, accounts.profile_gender),
      total_invites_count = MAX(COALESCE(accounts.total_invites_count, 0), excluded.total_invites_count),
      total_dms_count = MAX(COALESCE(accounts.total_dms_count, 0), excluded.total_dms_count),
      total_joins_count = MAX(COALESCE(accounts.total_joins_count, 0), excluded.total_joins_count),
      pool_id = excluded.pool_id,
      tags_json = excluded.tags_json,
      role = excluded.role,
      is_premium = excluded.is_premium,
      health_score = excluded.health_score,
      risk_score = excluded.risk_score,
      current_module = excluded.current_module,
      joined_panel_at = COALESCE(accounts.joined_panel_at, excluded.joined_panel_at),
      last_profile_edit_at = COALESCE(excluded.last_profile_edit_at, accounts.last_profile_edit_at),
      birthdate = excluded.birthdate,
      personal_channel = excluded.personal_channel,
      hourly_budget_stage = excluded.hourly_budget_stage,
      residential_proxy_mode = excluded.residential_proxy_mode,
      recovery_email_hint = COALESCE(excluded.recovery_email_hint, accounts.recovery_email_hint),
      has_recovery_email = MAX(COALESCE(accounts.has_recovery_email, 0), excluded.has_recovery_email),
      unknown_sessions_count = excluded.unknown_sessions_count,
      last_audit_at = COALESCE(excluded.last_audit_at, accounts.last_audit_at),
      privacy_settings_json = COALESCE(excluded.privacy_settings_json, accounts.privacy_settings_json),
      is_archived = excluded.is_archived,
      is_disabled = excluded.is_disabled,
      daily_dms_cap = excluded.daily_dms_cap,
      daily_joins_used = excluded.daily_joins_used,
      daily_joins_cap = excluded.daily_joins_cap,
      flood_wait_events_24h = excluded.flood_wait_events_24h,
      flood_wait_last_at = COALESCE(excluded.flood_wait_last_at, accounts.flood_wait_last_at),
      total_comments_count = MAX(COALESCE(accounts.total_comments_count, 0), excluded.total_comments_count),
      stops_count = MAX(COALESCE(accounts.stops_count, 0), excluded.stops_count),
      avatar_hash = excluded.avatar_hash,
      dc_id = COALESCE(excluded.dc_id, accounts.dc_id),
      two_fa_updated_at = COALESCE(excluded.two_fa_updated_at, accounts.two_fa_updated_at),
      overrides_json = excluded.overrides_json
    WHERE accounts.workspace_id = excluded.workspace_id`
  ).run(
    acc.id,
    acc.phone,
    acc.displayName,
    acc.username,
    acc.state,
    acc.sessionFormat,
    sealSecret(acc.sessionString ?? null),
    acc.proxyId,
    acc.apiKeyId,
    JSON.stringify(acc.fingerprint),
    acc.has2FA ? 1 : 0,
    acc.hasAvatar ? 1 : 0,
    acc.hasBio ? 1 : 0,
    acc.bio ?? null,
    acc.sessionAgeDays,
    acc.warmingHours,
    healthScore,
    acc.dailyAddsUsed,
    acc.dailyAddsCap,
    acc.dailyDmsUsed,
    acc.floodWaitSeconds,
    acc.quarantineUntilIso,
    acc.spamBotSummary,
    acc.lastCheckedAt,
    folderId,
    phoneCountryCode,
    acc.unfreezeDate ?? null,
    acc.silentCheckStatus ?? null,
    appVersion,
    acc.profileGender ?? null,
    acc.totalInvitesCount ?? 0,
    acc.totalDmsCount ?? 0,
    acc.totalJoinsCount ?? 0,
    acc.poolId ?? null,
    JSON.stringify(acc.tags ?? []),
    acc.role ?? 'worker',
    acc.isPremium ? 1 : 0,
    healthScore,
    riskScore,
    acc.currentModule ?? null,
    joinedPanelAt,
    acc.lastProfileEditAt ?? null,
    acc.birthdate ?? null,
    acc.personalChannel ?? null,
    acc.hourlyBudgetStage ?? computed.hourlyBudgetStage,
    acc.residentialProxyMode ? 1 : 0,
    acc.recoveryEmailHint ?? null,
    acc.hasRecoveryEmail ? 1 : 0,
    acc.unknownSessionsCount ?? 0,
    acc.lastAuditAt ?? null,
    acc.privacySettings ? JSON.stringify(acc.privacySettings) : null,
    acc.isArchived ? 1 : 0,
    acc.isDisabled ? 1 : 0,
    acc.dailyDmsCap ?? 25,
    acc.dailyJoinsUsed ?? 0,
    acc.dailyJoinsCap ?? 15,
    acc.floodWaitEvents24h ?? 0,
    acc.floodWaitLastAt ?? null,
    acc.totalCommentsCount ?? 0,
    acc.stopsCount ?? 0,
    acc.avatarHash ?? null,
    wsId,
    acc.dcId ?? null,
    acc.twoFaUpdatedAt ?? null,
    acc.overrides !== undefined ? (acc.overrides ? JSON.stringify(acc.overrides) : null) : null
  );
  notifyStateChanged();
}

export function deleteAccount(id: string): void {
  const wsId = getCurrentWorkspaceId();
  runTransaction(() => {
    db.prepare('DELETE FROM account_security_alerts WHERE account_id = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM warming_plan_progress WHERE account_id = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM account_contacts WHERE account_id = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM growth_account_meta WHERE account_id = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM account_profile_history WHERE account_id = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM threads WHERE accountId = ? AND workspace_id = ?').run(id, wsId);
    db.prepare('DELETE FROM accounts WHERE id = ? AND workspace_id = ?').run(id, wsId);
  });
  notifyStateChanged();
}

export function listLeads(): AudienceLead[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM leads WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let tags: string[] | undefined;
    if (typeof r.tagsJson === 'string' && r.tagsJson.trim()) {
      try {
        const parsed = JSON.parse(r.tagsJson);
        if (Array.isArray(parsed) && parsed.length > 0) tags = parsed.map(String);
      } catch {
        tags = undefined;
      }
    }
    return {
      id: String(r.id),
      userId: String(r.userId),
      username: String(r.username),
      displayName: String(r.displayName),
      firstName: r.firstName ? String(r.firstName) : undefined,
      lastName: r.lastName ? String(r.lastName) : undefined,
      bio: String(r.bio),
      phone: r.phone ? String(r.phone) : undefined,
      isBot: Boolean(r.isBot),
      isAdmin: Boolean(r.isAdmin),
      isDeleted: Boolean(r.isDeleted),
      hasPhoto: Boolean(r.hasPhoto),
      isPremium: Boolean(r.isPremium),
      lastSeen: r.lastSeen as AudienceLead['lastSeen'],
      sourceGroup: String(r.sourceGroup),
      recentMessage: r.recentMessage ? String(r.recentMessage) : undefined,
      role: r.role ? (String(r.role) as AudienceLead['role']) : undefined,
      messageCount: r.messageCount !== null && r.messageCount !== undefined ? Number(r.messageCount) : undefined,
      lastMessageDate: r.lastMessageDate ? String(r.lastMessageDate) : undefined,
      scrapedAt: r.scrapedAt ? String(r.scrapedAt) : undefined,
      jobId: r.jobId ? String(r.jobId) : undefined,
      dbId: r.dbId ? String(r.dbId) : undefined,
      tags,
      notes: r.notes ? String(r.notes) : undefined,
      phoneStatus: r.phoneStatus ? (String(r.phoneStatus) as AudienceLead['phoneStatus']) : undefined,
      aiScore: r.aiScore !== null && r.aiScore !== undefined ? Number(r.aiScore) : undefined,
      aiCategory: r.aiCategory ? String(r.aiCategory) : undefined,
      aiLanguage: r.aiLanguage ? String(r.aiLanguage) : undefined,
      aiReason: r.aiReason ? String(r.aiReason) : undefined,
      inDmFallbackQueue: Boolean(r.inDmFallbackQueue),
    };
  });
}

export function upsertLeads(leads: AudienceLead[], workspaceId?: string): void {
  const wsId = getCurrentWorkspaceId(workspaceId);
  const stmt = db.prepare(
    `INSERT INTO leads (
      id, userId, username, displayName, firstName, lastName, bio, phone, isBot, isAdmin, isDeleted,
      hasPhoto, isPremium, lastSeen, sourceGroup, recentMessage, role, messageCount, lastMessageDate,
      scrapedAt, jobId, dbId, tagsJson, notes, phoneStatus,
      aiScore, aiCategory, aiLanguage, aiReason, inDmFallbackQueue, workspace_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      username = excluded.username,
      displayName = excluded.displayName,
      firstName = COALESCE(excluded.firstName, leads.firstName),
      lastName = COALESCE(excluded.lastName, leads.lastName),
      bio = CASE WHEN length(excluded.bio) > 0 THEN excluded.bio ELSE leads.bio END,
      phone = COALESCE(excluded.phone, leads.phone),
      hasPhoto = excluded.hasPhoto,
      isPremium = excluded.isPremium,
      lastSeen = excluded.lastSeen,
      sourceGroup = excluded.sourceGroup,
      recentMessage = COALESCE(excluded.recentMessage, leads.recentMessage),
      role = COALESCE(excluded.role, leads.role),
      messageCount = MAX(COALESCE(leads.messageCount, 0), COALESCE(excluded.messageCount, 0)),
      lastMessageDate = COALESCE(excluded.lastMessageDate, leads.lastMessageDate),
      scrapedAt = COALESCE(excluded.scrapedAt, leads.scrapedAt),
      jobId = COALESCE(excluded.jobId, leads.jobId),
      dbId = COALESCE(excluded.dbId, leads.dbId),
      tagsJson = CASE WHEN excluded.tagsJson != '[]' THEN excluded.tagsJson ELSE leads.tagsJson END,
      notes = COALESCE(excluded.notes, leads.notes),
      phoneStatus = COALESCE(excluded.phoneStatus, leads.phoneStatus),
      aiScore = COALESCE(excluded.aiScore, leads.aiScore),
      aiCategory = COALESCE(excluded.aiCategory, leads.aiCategory),
      aiLanguage = COALESCE(excluded.aiLanguage, leads.aiLanguage),
      aiReason = COALESCE(excluded.aiReason, leads.aiReason),
      inDmFallbackQueue = excluded.inDmFallbackQueue
    WHERE leads.workspace_id = excluded.workspace_id`
  );
  const ownerCheck = db.prepare('SELECT workspace_id FROM leads WHERE id = ?');
  for (const l of leads) {
    let safeId = l.id;
    const owner = ownerCheck.get(safeId) as { workspace_id?: string } | undefined;
    if (owner?.workspace_id && owner.workspace_id !== wsId) {
      safeId = `${wsId.slice(-8)}--${l.id}`;
    }
    stmt.run(
      safeId,
      l.userId,
      l.username,
      l.displayName,
      l.firstName ?? null,
      l.lastName ?? null,
      l.bio,
      l.phone ?? null,
      l.isBot ? 1 : 0,
      l.isAdmin ? 1 : 0,
      l.isDeleted ? 1 : 0,
      l.hasPhoto ? 1 : 0,
      l.isPremium ? 1 : 0,
      l.lastSeen,
      l.sourceGroup,
      l.recentMessage ?? null,
      l.role ?? (l.isAdmin ? 'admin' : 'member'),
      l.messageCount ?? 0,
      l.lastMessageDate ?? null,
      l.scrapedAt ?? new Date().toISOString(),
      l.jobId ?? null,
      l.dbId ?? null,
      JSON.stringify(l.tags ?? []),
      l.notes ?? null,
      l.phoneStatus ?? null,
      l.aiScore ?? null,
      l.aiCategory ?? null,
      l.aiLanguage ?? null,
      l.aiReason ?? null,
      l.inDmFallbackQueue ? 1 : 0,
      wsId
    );
  }
  notifyStateChanged();
}

export function deleteLeadById(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM leads WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

export function clearLeadsByIds(ids: string[], workspaceId?: string): void {
  const wsId = getCurrentWorkspaceId(workspaceId);
  const stmt = db.prepare('DELETE FROM leads WHERE id = ? AND workspace_id = ?');
  for (const id of ids) {
    stmt.run(id, wsId);
  }
  notifyStateChanged();
}

export function listThreads(): InboxThread[] {
  const wsId = getCurrentWorkspaceId();
  const tRows = db
    .prepare('SELECT * FROM threads WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  const mStmt = db.prepare('SELECT * FROM messages WHERE threadId = ? AND workspace_id = ? ORDER BY rowid ASC');
  return tRows.map((r) => {
    const msgs = mStmt.all(String(r.id), wsId) as Array<Record<string, unknown>>;
    return {
      id: String(r.id),
      peerId: r.peerId ? String(r.peerId) : undefined,
      leadName: String(r.leadName),
      leadUsername: String(r.leadUsername),
      accountId: r.accountId ? String(r.accountId) : undefined,
      accountPhone: String(r.accountPhone),
      accountName: String(r.accountName),
      unreadCount: Number(r.unreadCount),
      status: r.status as InboxThread['status'],
      lastOutboundAt: r.lastOutboundAt ? String(r.lastOutboundAt) : undefined,
      followUpSent: Boolean(r.followUpSent),
      followUpStep: r.followUpStep !== null && r.followUpStep !== undefined ? Number(r.followUpStep) : 0,
      notes: r.notes ? String(r.notes) : undefined,
      followUpPaused: Boolean(r.followUpPaused),
      hasMedia: Boolean(r.hasMedia),
      lastMediaType: r.lastMediaType ? String(r.lastMediaType) : undefined,
      autoReplyCount: Number(r.autoReplyCount ?? 0),
      lastAutoReplyAt: r.lastAutoReplyAt ? String(r.lastAutoReplyAt) : undefined,
      messages: msgs.map((m) => ({
        id: String(m.id),
        sender: m.sender as 'lead' | 'account',
        text: String(m.text),
        timestamp: String(m.timestamp),
      })),
    };
  });
}

export function getThreadById(id: string): InboxThread | null {
  return listThreads().find((t) => t.id === id) ?? null;
}

export function setThreadFollowUpPaused(id: string, paused: boolean): boolean {
  const wsId = getCurrentWorkspaceId();
  const r = db
    .prepare('UPDATE threads SET followUpPaused = ? WHERE id = ? AND workspace_id = ?')
    .run(paused ? 1 : 0, id, wsId);
  notifyStateChanged();
  return Number(r.changes ?? 0) > 0;
}

export function recordThreadAutoReply(id: string, isoTime = new Date().toISOString()): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    'UPDATE threads SET autoReplyCount = COALESCE(autoReplyCount, 0) + 1, lastAutoReplyAt = ? WHERE id = ? AND workspace_id = ?'
  ).run(isoTime, id, wsId);
  notifyStateChanged();
}

export function upsertThread(
  t: Omit<InboxThread, 'messages'> & {
    peerId?: string;
    accountId?: string;
    lastOutboundAt?: string;
    followUpSent?: boolean;
    followUpStep?: number;
    notes?: string;
    hasMedia?: boolean;
    lastMediaType?: string;
  }
): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    `INSERT INTO threads (id, peerId, leadName, leadUsername, accountId, accountPhone, accountName, unreadCount, status, lastOutboundAt, followUpSent, followUpStep, notes, hasMedia, lastMediaType, workspace_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       leadName = excluded.leadName,
       leadUsername = excluded.leadUsername,
       unreadCount = excluded.unreadCount,
       status = CASE
         WHEN threads.status = 'converted' THEN 'converted'
         WHEN excluded.unreadCount = 0 AND threads.status = 'replied' THEN 'replied'
         ELSE excluded.status
       END,
       lastOutboundAt = COALESCE(excluded.lastOutboundAt, threads.lastOutboundAt),
       followUpSent = CASE WHEN excluded.followUpSent = 1 THEN 1 ELSE threads.followUpSent END,
       followUpStep = MAX(threads.followUpStep, excluded.followUpStep),
       notes = COALESCE(excluded.notes, threads.notes),
       hasMedia = CASE WHEN excluded.hasMedia = 1 THEN 1 ELSE threads.hasMedia END,
       lastMediaType = COALESCE(excluded.lastMediaType, threads.lastMediaType)
     WHERE threads.workspace_id = excluded.workspace_id`
  ).run(
    t.id,
    t.peerId ?? null,
    t.leadName,
    t.leadUsername,
    t.accountId ?? null,
    t.accountPhone,
    t.accountName,
    t.unreadCount,
    t.status,
    t.lastOutboundAt ?? null,
    t.followUpSent ? 1 : 0,
    t.followUpStep ?? 0,
    t.notes ?? null,
    t.hasMedia ? 1 : 0,
    t.lastMediaType ?? null,
    wsId
  );
  notifyStateChanged();
}

export function updateThreadStatus(id: string, status: InboxThread['status'], unreadCount = 0): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('UPDATE threads SET status = ?, unreadCount = ? WHERE id = ? AND workspace_id = ?').run(
    status,
    unreadCount,
    id,
    wsId
  );
  notifyStateChanged();
}

export function markThreadReadInDb(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('UPDATE threads SET unreadCount = 0 WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

export function updateThreadNotes(id: string, notes: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('UPDATE threads SET notes = ? WHERE id = ? AND workspace_id = ?').run(notes, id, wsId);
  notifyStateChanged();
}

export function markThreadOutbound(
  id: string,
  isoTime: string,
  followUpSent?: boolean,
  followUpStep?: number
): void {
  const wsId = getCurrentWorkspaceId();
  if (followUpSent === undefined && followUpStep === undefined) {
    db.prepare('UPDATE threads SET lastOutboundAt = ? WHERE id = ? AND workspace_id = ?').run(isoTime, id, wsId);
  } else {
    db.prepare(
      `UPDATE threads SET lastOutboundAt = ?,
       followUpSent = COALESCE(?, followUpSent),
       followUpStep = COALESCE(?, followUpStep)
       WHERE id = ? AND workspace_id = ?`
    ).run(
      isoTime,
      followUpSent === undefined ? null : followUpSent ? 1 : 0,
      followUpStep === undefined ? null : followUpStep,
      id,
      wsId
    );
  }
  notifyStateChanged();
}

export function insertMessage(
  threadId: string,
  msg: { id: string; sender: 'lead' | 'account'; text: string; timestamp: string }
): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    `INSERT OR IGNORE INTO messages (id, threadId, sender, text, timestamp, workspace_id) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(msg.id, threadId, msg.sender, msg.text, msg.timestamp, wsId);
  notifyStateChanged();
}

export interface StoredTaskRow extends LiveTask {
  configJson?: string;
}

export function listTasks(includeConfig = false): StoredTaskRow[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM tasks WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    module: r.module as LiveTask['module'],
    status: r.status as LiveTask['status'],
    progress: Number(r.progress),
    total: Number(r.total),
    activeAccountPhone: String(r.activeAccountPhone),
    algorithm: r.algorithm ? (String(r.algorithm) as LiveTask['algorithm']) : undefined,
    lastEvent: String(r.lastEvent),
    ...(includeConfig && r.configJson ? { configJson: String(r.configJson) } : {}),
  }));
}

export function upsertTask(t: StoredTaskRow): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    `INSERT INTO tasks (id, title, module, status, progress, total, activeAccountPhone, algorithm, lastEvent, configJson, workspace_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       progress = excluded.progress,
       total = excluded.total,
       activeAccountPhone = excluded.activeAccountPhone,
       lastEvent = excluded.lastEvent,
       configJson = COALESCE(excluded.configJson, tasks.configJson)
     WHERE tasks.workspace_id = excluded.workspace_id`
  ).run(
    t.id,
    t.title,
    t.module,
    t.status,
    t.progress,
    t.total,
    t.activeAccountPhone,
    t.algorithm ?? null,
    t.lastEvent,
    t.configJson ?? null,
    wsId
  );
  notifyStateChanged();
}

export function deleteTask(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM tasks WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

export function listLogs(): SystemEventLog[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM logs WHERE workspace_id = ? ORDER BY rowid DESC LIMIT 100')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    scenario: r.scenario as SystemEventLog['scenario'],
    accountPhone: String(r.accountPhone),
    actionTaken: String(r.actionTaken),
    severity: r.severity as SystemEventLog['severity'],
  }));
}

export function clearAllLogs(): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM logs WHERE workspace_id = ?').run(wsId);
  notifyStateChanged();
}

export function appendLogEntry(
  scenario: SystemEventLog['scenario'],
  accountPhone: string,
  actionTaken: string,
  severity: SystemEventLog['severity']
): SystemEventLog {
  const wsId = getCurrentWorkspaceId();
  const entry: SystemEventLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toTimeString().slice(0, 8),
    scenario,
    accountPhone,
    actionTaken,
    severity,
  };
  db.prepare(
    'INSERT INTO logs (id, timestamp, scenario, accountPhone, actionTaken, severity, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(entry.id, entry.timestamp, entry.scenario, entry.accountPhone, entry.actionTaken, entry.severity, wsId);
  notifyStateChanged();
  return entry;
}

export function listBlacklist(scopeFilter?: BlacklistRule['scope']): BlacklistRule[] {
  const wsId = getCurrentWorkspaceId();
  const rows = scopeFilter
    ? (db
        .prepare('SELECT * FROM blacklist WHERE workspace_id = ? AND scope = ? ORDER BY rowid DESC')
        .all(wsId, scopeFilter) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM blacklist WHERE workspace_id = ? ORDER BY rowid DESC')
        .all(wsId) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: String(r.id),
    type: r.type as BlacklistRule['type'],
    value: String(r.value),
    reason: String(r.reason),
    scope: (String(r.scope || 'global') as BlacklistRule['scope']) ?? 'global',
    addedBy: (String(r.added_by || 'manual') as 'manual' | 'auto') ?? 'manual',
    createdAt: r.created_at ? String(r.created_at) : undefined,
  }));
}

export function insertBlacklistRule(rule: BlacklistRule): void {
  const wsId = getCurrentWorkspaceId();
  const scope = rule.scope ?? 'global';
  const addedBy = rule.addedBy ?? 'manual';
  const createdAt = rule.createdAt ?? new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO blacklist (id, type, value, reason, workspace_id, scope, added_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(rule.id, rule.type, rule.value, rule.reason, wsId, scope, addedBy, createdAt);
  notifyStateChanged();
}

export function upsertBlacklistEntryIdempotent(entry: {
  type: BlacklistRule['type'];
  value: string;
  reason: string;
  scope: NonNullable<BlacklistRule['scope']>;
  addedBy?: 'manual' | 'auto';
}): string {
  const wsId = getCurrentWorkspaceId();
  const normalizedVal = entry.value.trim();
  const existing = db
    .prepare(
      `SELECT id FROM blacklist
       WHERE workspace_id = ? AND LOWER(value) = LOWER(?) AND scope = ?
       LIMIT 1`
    )
    .get(wsId, normalizedVal, entry.scope) as { id?: string } | undefined;
  if (existing?.id) return String(existing.id);

  const id = `bl-${crypto.randomUUID().slice(0, 12)}`;
  insertBlacklistRule({
    id,
    type: entry.type,
    value: normalizedVal,
    reason: entry.reason,
    scope: entry.scope,
    addedBy: entry.addedBy ?? 'auto',
    createdAt: new Date().toISOString(),
  });
  return id;
}

export function deleteBlacklistRule(id: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM blacklist WHERE id = ? AND workspace_id = ?').run(id, wsId);
  if (id.startsWith('supp-')) {
    db.prepare('DELETE FROM suppression_entries WHERE id = ? AND workspace_id = ?').run(id.slice(5), wsId);
  }
  notifyStateChanged();
}

export function exportFullDatabaseSnapshot() {
  const wsId = getCurrentWorkspaceId();
  const rawBots = db
    .prepare('SELECT * FROM bot_tokens WHERE workspace_id = ? ORDER BY rowid DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  const botTokens: StoredBotTokenRow[] = rawBots.map((r) => {
    const tok = unsealSecret(String(r.token));
    return {
      id: String(r.id),
      botUsername: String(r.botUsername),
      botName: String(r.botName),
      token: tok,
      maskedToken: `${tok.slice(0, 6)}••••${tok.slice(-4)}`,
      createdAt: String(r.createdAt),
    };
  });
  const rawProxies = listProxies().map((p) => {
    const full = getProxyById(p.id);
    return full ?? p;
  });
  return {
    version: 6,
    workspaceId: wsId,
    exportedAt: new Date().toISOString(),
    executionMode: getExecutionMode(),
    schedule: getSchedule(),
    followUpRule: getFollowUpRule(),
    autoResponderRule: getAutoResponderRule(),
    autoWarmerConfig: getAutoWarmerConfig(),
    warmingPlans: listWarmingPlans(),
    healthPolicy: opsRepo.getHealthPolicy(wsId),
    healthHistory: opsRepo.listHealthHistory(undefined, 200, wsId),
    proxies: rawProxies,
    proxyPools: opsRepo.listProxyPools(wsId),
    proxyProviders: opsRepo.listProxyProviders(wsId),
    proxyMetadata: opsRepo.listProxyMetadata(wsId),
    proxyCheckHistory: opsRepo.listProxyCheckHistory(undefined, 200, wsId),
    apiKeys: listApiKeys(false),
    botTokens,
    accounts: listAccounts(true),
    leads: listLeads(),
    blacklist: listBlacklist(),
    threads: listThreads(),
    dailyStats: listDailyStats(30),
  };
}

export function restoreFullDatabaseSnapshot(snapshot: {
  executionMode?: ExecutionMode;
  schedule?: WorkSchedule;
  followUpRule?: FollowUpRule;
  autoResponderRule?: AutoResponderRule;
  autoWarmerConfig?: AutoWarmerConfig;
  warmingPlans?: WarmingPlanProgress[];
  healthPolicy?: Record<string, unknown>;
  healthHistory?: Array<Record<string, unknown>>;
  proxies?: Array<ProxyNode & { username?: string; password?: string; secret?: string }>;
  proxyPools?: Array<Record<string, unknown>>;
  proxyProviders?: Array<Record<string, unknown>>;
  proxyMetadata?: Array<Record<string, unknown>>;
  proxyCheckHistory?: Array<Record<string, unknown>>;
  apiKeys?: ApiKeyEntry[];
  botTokens?: StoredBotTokenRow[];
  accounts?: StoredAccountRow[];
  leads?: AudienceLead[];
  blacklist?: BlacklistRule[];
  threads?: InboxThread[];
  dailyStats?: DailyStatEntry[];
}): void {
  const wsId = getCurrentWorkspaceId();
  runTransaction(() => {
    if (snapshot.executionMode) setSetting('executionMode', snapshot.executionMode);
    if (snapshot.schedule) setSetting('schedule', snapshot.schedule);
    if (snapshot.followUpRule) setSetting('followUpRule', snapshot.followUpRule);
    if (snapshot.autoResponderRule) setSetting('autoResponderRule', snapshot.autoResponderRule);
    if (snapshot.autoWarmerConfig) setSetting('autoWarmerConfig', snapshot.autoWarmerConfig);
    if (snapshot.healthPolicy && typeof snapshot.healthPolicy === 'object') {
      opsRepo.saveHealthPolicy(snapshot.healthPolicy, wsId);
    }
    if (Array.isArray(snapshot.proxyPools)) {
      for (const pool of snapshot.proxyPools) {
        if (pool && typeof pool.name === 'string') {
          opsRepo.upsertProxyPool({
            id: typeof pool.id === 'string' ? pool.id : undefined,
            name: pool.name,
            country: typeof pool.country === 'string' ? pool.country : '',
            proxyType: typeof pool.proxy_type === 'string' ? pool.proxy_type : 'residential',
            maxAccountsPerProxy: Number(pool.max_accounts_per_proxy ?? 3),
            rotationMode: typeof pool.rotation_mode === 'string' ? pool.rotation_mode : 'sticky',
            rotationIntervalMinutes: Number(pool.rotation_interval_minutes ?? 0),
            campaignLabel: typeof pool.campaign_label === 'string' ? pool.campaign_label : '',
            notes: typeof pool.notes === 'string' ? pool.notes : '',
          }, wsId);
        }
      }
    }
    if (Array.isArray(snapshot.proxyProviders)) {
      for (const prov of snapshot.proxyProviders) {
        if (prov && typeof prov.name === 'string') {
          opsRepo.upsertProxyProvider({
            id: typeof prov.id === 'string' ? prov.id : undefined,
            name: prov.name,
            planName: typeof prov.plan_name === 'string' ? prov.plan_name : '',
            proxyType: typeof prov.proxy_type === 'string' ? prov.proxy_type : 'residential',
            sharingMode: typeof prov.sharing_mode === 'string' ? prov.sharing_mode : 'dedicated',
            maxUsersPerPort: Number(prov.max_users_per_port ?? 1),
            monthlyCostUsd: Number(prov.monthly_cost_usd ?? 0),
            expiresAt: typeof prov.expires_at === 'string' ? prov.expires_at : undefined,
            balanceNote: typeof prov.balance_note === 'string' ? prov.balance_note : '',
            trafficUsedGb: Number(prov.traffic_used_gb ?? 0),
            trafficLimitGb: Number(prov.traffic_limit_gb ?? 0),
            status: typeof prov.status === 'string' ? prov.status : 'active',
          }, wsId);
        }
      }
    }
    if (Array.isArray(snapshot.proxies)) {
      for (const p of snapshot.proxies) upsertProxy(p);
    }
    if (Array.isArray(snapshot.proxyMetadata)) {
      for (const m of snapshot.proxyMetadata) {
        if (m && typeof m.proxy_id === 'string') {
          opsRepo.setProxyMetadata(m.proxy_id, {
            poolId: typeof m.pool_id === 'string' ? m.pool_id : null,
            providerId: typeof m.provider_id === 'string' ? m.provider_id : null,
            proxyType: typeof m.proxy_type === 'string' ? m.proxy_type : 'datacenter',
            reputationScore: Number(m.reputation_score ?? 80),
            quarantineReason: typeof m.quarantine_reason === 'string' ? m.quarantine_reason : null,
            expiresAt: typeof m.expires_at === 'string' ? m.expires_at : null,
            monthlyCostUsd: Number(m.monthly_cost_usd ?? 0),
            tags: parseTagsJson(m.tags_json),
            disabled: Boolean(m.disabled),
          }, wsId);
        }
      }
    }
    if (Array.isArray(snapshot.proxyCheckHistory)) {
      for (const h of snapshot.proxyCheckHistory) {
        if (h && typeof h.proxy_id === 'string' && typeof h.status === 'string') {
          opsRepo.recordProxyCheck({
            proxyId: h.proxy_id,
            status: h.status,
            latencyMs: h.latency_ms !== null && h.latency_ms !== undefined ? Number(h.latency_ms) : null,
            telegramOk: Boolean(h.telegram_ok),
            exitIp: typeof h.exit_ip === 'string' ? h.exit_ip : null,
            country: typeof h.country === 'string' ? h.country : null,
            reasonCode: typeof h.reason_code === 'string' ? h.reason_code : null,
          }, wsId);
        }
      }
    }
    if (Array.isArray(snapshot.apiKeys)) {
      for (const k of snapshot.apiKeys) {
        if (!getApiKeyById(k.id)) insertApiKey(k);
      }
    }
    if (Array.isArray(snapshot.botTokens)) {
      for (const b of snapshot.botTokens) {
        if (b.token) insertBotToken(b);
      }
    }
    if (Array.isArray(snapshot.accounts)) {
      for (const a of snapshot.accounts) upsertAccount(a);
    }
    if (Array.isArray(snapshot.leads)) {
      upsertLeads(snapshot.leads);
    }
    if (Array.isArray(snapshot.blacklist)) {
      for (const b of snapshot.blacklist) {
        db.prepare('INSERT OR IGNORE INTO blacklist (id, type, value, reason, workspace_id) VALUES (?, ?, ?, ?, ?)').run(
          b.id,
          b.type,
          b.value,
          b.reason,
          wsId
        );
      }
    }
    if (Array.isArray(snapshot.threads)) {
      for (const t of snapshot.threads) {
        upsertThread(t);
        if (Array.isArray(t.messages)) {
          for (const m of t.messages) insertMessage(t.id, m);
        }
      }
    }
    if (Array.isArray(snapshot.dailyStats)) {
      for (const st of snapshot.dailyStats) {
        db.prepare(
          `INSERT INTO workspace_daily_stats (workspace_id, date, adds, dms, scrapes, errors) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, date) DO UPDATE SET adds = MAX(adds, excluded.adds), dms = MAX(dms, excluded.dms), scrapes = MAX(scrapes, excluded.scrapes)`
        ).run(wsId, st.date, st.adds, st.dms, st.scrapes, st.errors);
      }
    }
    if (Array.isArray(snapshot.warmingPlans)) {
      for (const wp of snapshot.warmingPlans) {
        if (!wp || !wp.accountId || !wp.planType) continue;
        upsertWarmingPlan(wp.accountId, wp.planType, {
          currentDay: wp.currentDay,
          lastExecutedAt: wp.lastExecutedAt,
          isCompleted: wp.isCompleted,
          isPaused: wp.isPaused,
          intensity: wp.intensity,
          customTotalDays: wp.totalDays,
          cooldownHours: wp.cooldownHours,
        });
      }
    }
    if (Array.isArray(snapshot.healthHistory)) {
      for (const hh of snapshot.healthHistory) {
        if (!hh || !hh.account_id) continue;
        opsRepo.recordHealthHistory(
          {
            accountId: String(hh.account_id),
            healthScore: Number(hh.health_score ?? 0),
            riskScore: Number(hh.risk_score ?? 0),
            circuitState: String(hh.circuit_state ?? 'closed'),
            delta: Number(hh.delta ?? 0),
            reason: String(hh.reason ?? 'استعادة من نسخة احتياطية'),
          },
          wsId
        );
      }
    }
  });
  notifyStateChanged();
}

// ==========================================
// DB-14: Account Folders
// ==========================================
export function listAccountFolders(): AccountFolder[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare(
      `SELECT f.*, (SELECT COUNT(*) FROM accounts a WHERE COALESCE(a.folder_id, 1) = f.id AND a.workspace_id = ? AND COALESCE(a.is_archived, 0) = 0) AS accountCount
       FROM account_folders f
       WHERE f.is_system = 1 OR f.workspace_id = ?
       ORDER BY f.is_system DESC, f.id ASC`
    )
    .all(wsId, wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    color: String(r.color || '#0284c7'),
    isSystem: Boolean(r.is_system),
    accountCount: Number(r.accountCount ?? 0),
    createdAt: r.created_at ? String(r.created_at) : undefined,
  }));
}

export function createAccountFolder(name: string, color = '#0284c7'): AccountFolder {
  const wsId = getCurrentWorkspaceId();
  const cleanName = name.trim().slice(0, 48);
  if (!cleanName) throw new Error('اسم المجلد مطلوب.');
  const cleanColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#0284c7';
  const info = db
    .prepare('INSERT INTO account_folders (name, color, is_system, workspace_id) VALUES (?, ?, 0, ?)')
    .run(cleanName, cleanColor, wsId);
  notifyStateChanged();
  return {
    id: Number(info.lastInsertRowid),
    name: cleanName,
    color: cleanColor,
    isSystem: false,
    accountCount: 0,
  };
}

export function deleteAccountFolder(id: number): void {
  const wsId = getCurrentWorkspaceId();
  const row = db
    .prepare('SELECT id, is_system FROM account_folders WHERE id = ? AND (is_system = 1 OR workspace_id = ?)')
    .get(id, wsId) as { id: number; is_system: number } | undefined;
  if (!row) throw new Error('المجلد غير موجود.');
  if (row.is_system === 1) {
    throw new Error('لا يمكن حذف المجلدات الأساسية للنظام.');
  }
  db.prepare('UPDATE accounts SET folder_id = 1 WHERE folder_id = ? AND workspace_id = ?').run(id, wsId);
  db.prepare('DELETE FROM account_folders WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

export function moveAccountsToFolder(accountIds: string[], folderId: number): number {
  const wsId = getCurrentWorkspaceId();
  const folder = db
    .prepare('SELECT id FROM account_folders WHERE id = ? AND (is_system = 1 OR workspace_id = ?)')
    .get(folderId, wsId) as { id: number } | undefined;
  if (!folder) throw new Error('المجلد الهدف غير موجود.');
  const stmt = db.prepare('UPDATE accounts SET folder_id = ? WHERE id = ? AND workspace_id = ?');
  let changed = 0;
  for (const id of accountIds) {
    const res = stmt.run(folderId, id, wsId);
    changed += Number(res.changes ?? 0);
  }
  if (changed > 0) notifyStateChanged();
  return changed;
}

// ==========================================
// DB-15: Device Fingerprints Database
// ==========================================
export function listFingerprints(maskHash = true): DeviceFingerprintRecord[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM fingerprints_db WHERE workspace_id = ? ORDER BY id DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const plainHash = r.api_hash ? unsealSecret(String(r.api_hash)) : '';
    return {
      id: Number(r.id),
      name: String(r.name),
      platform: r.platform as DeviceFingerprintRecord['platform'],
      apiId: r.api_id !== null && r.api_id !== undefined ? Number(r.api_id) : null,
      hasApiHash: Boolean(plainHash),
      apiHashMasked: maskHash ? maskKeyValue(plainHash) : plainHash,
      deviceModel: String(r.device_model),
      systemVersion: String(r.system_version),
      appVersion: String(r.app_version),
      systemLangCode: String(r.system_lang_code),
      langPack: String(r.lang_pack),
      langCode: String(r.lang_code),
      timezone: String(r.timezone),
      paramsJson: r.params_json ? String(r.params_json) : '{}',
      createdAt: String(r.created_at ?? ''),
    };
  });
}

export function getFingerprintById(
  id: number,
  includeSecret = false
): (DeviceFingerprintRecord & { apiHashPlain?: string }) | null {
  const wsId = getCurrentWorkspaceId();
  const r = db.prepare('SELECT * FROM fingerprints_db WHERE id = ? AND workspace_id = ?').get(id, wsId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  const plainHash = r.api_hash ? unsealSecret(String(r.api_hash)) : '';
  return {
    id: Number(r.id),
    name: String(r.name),
    platform: r.platform as DeviceFingerprintRecord['platform'],
    apiId: r.api_id !== null && r.api_id !== undefined ? Number(r.api_id) : null,
    hasApiHash: Boolean(plainHash),
    apiHashMasked: maskKeyValue(plainHash),
    ...(includeSecret && plainHash ? { apiHashPlain: plainHash } : {}),
    deviceModel: String(r.device_model),
    systemVersion: String(r.system_version),
    appVersion: String(r.app_version),
    systemLangCode: String(r.system_lang_code),
    langPack: String(r.lang_pack),
    langCode: String(r.lang_code),
    timezone: String(r.timezone),
    paramsJson: r.params_json ? String(r.params_json) : '{}',
    createdAt: String(r.created_at ?? ''),
  };
}

export function insertFingerprint(fp: {
  name: string;
  platform: DeviceFingerprintRecord['platform'];
  apiId: number | null;
  apiHash: string | null;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  systemLangCode: string;
  langPack: string;
  langCode: string;
  timezone: string;
  paramsJson: string;
}): DeviceFingerprintRecord {
  const wsId = getCurrentWorkspaceId();
  const sealedHash = fp.apiHash ? sealSecret(fp.apiHash) : null;
  const info = db
    .prepare(
      `INSERT INTO fingerprints_db (
        name, platform, api_id, api_hash, device_model, system_version,
        app_version, system_lang_code, lang_pack, lang_code, timezone, params_json, workspace_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      fp.name,
      fp.platform,
      fp.apiId,
      sealedHash,
      fp.deviceModel,
      fp.systemVersion,
      fp.appVersion,
      fp.systemLangCode,
      fp.langPack,
      fp.langCode,
      fp.timezone,
      fp.paramsJson,
      wsId
    );
  notifyStateChanged();
  return getFingerprintById(Number(info.lastInsertRowid), false)!;
}

export function deleteFingerprint(id: number): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM fingerprints_db WHERE id = ? AND workspace_id = ?').run(id, wsId);
  notifyStateChanged();
}

// ==========================================
// DB-16: SMS Registration Tasks & Provider Secrets
// ==========================================
export function getSmsProviderConfig(provider?: SmsProviderId): SmsProviderConfigSummary {
  const stored = getSetting<{ provider: SmsProviderId; keysSealed: Partial<Record<SmsProviderId, string>> }>(
    'smsProviderConfig',
    { provider: 'sms-activate', keysSealed: {} }
  );
  const activeProvider = provider || stored.provider || 'sms-activate';
  const plainKey = unsealSecret(stored.keysSealed?.[activeProvider]);
  return {
    provider: activeProvider,
    hasApiKey: Boolean(plainKey),
    apiKeyMasked: maskKeyValue(plainKey),
  };
}

export function getUnsealedSmsApiKey(provider: SmsProviderId): string {
  const stored = getSetting<{ provider: SmsProviderId; keysSealed: Partial<Record<SmsProviderId, string>> }>(
    'smsProviderConfig',
    { provider: 'sms-activate', keysSealed: {} }
  );
  return unsealSecret(stored.keysSealed?.[provider]);
}

export function saveSmsProviderApiKey(provider: SmsProviderId, apiKey: string | undefined, clear = false): SmsProviderConfigSummary {
  const stored = getSetting<{ provider: SmsProviderId; keysSealed: Partial<Record<SmsProviderId, string>> }>(
    'smsProviderConfig',
    { provider: 'sms-activate', keysSealed: {} }
  );
  const keysSealed = { ...(stored.keysSealed || {}) };
  if (clear) {
    delete keysSealed[provider];
  } else if (apiKey && apiKey.trim() && !apiKey.includes('••••')) {
    keysSealed[provider] = sealSecret(apiKey.trim()) ?? '';
  }
  setSetting('smsProviderConfig', { provider, keysSealed });
  return getSmsProviderConfig(provider);
}

export function listSmsRegistrationTasks(): SmsRegistrationTask[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM sms_registration_tasks WHERE workspace_id = ? ORDER BY id DESC LIMIT 50')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    provider: r.provider as SmsRegistrationTask['provider'],
    country: String(r.country),
    operator: r.operator ? String(r.operator) : 'any',
    phoneNumber: r.phone_number ? String(r.phone_number) : '',
    activationId: r.activation_id ? String(r.activation_id) : '',
    status: r.status as SmsRegistrationTask['status'],
    password2fa: r.password_2fa ? '••••••••' : undefined,
    fingerprintId: r.fingerprint_id !== null && r.fingerprint_id !== undefined ? Number(r.fingerprint_id) : null,
    accountId: r.account_id ? String(r.account_id) : null,
    cost: Number(r.cost ?? 0),
    errorMessage: r.error_message ? String(r.error_message) : undefined,
    createdAt: String(r.created_at ?? ''),
  }));
}

export function getSmsRegistrationTaskRaw(id: number): (SmsRegistrationTask & { rawPassword2fa?: string }) | null {
  const wsId = getCurrentWorkspaceId();
  const r = db.prepare('SELECT * FROM sms_registration_tasks WHERE id = ? AND workspace_id = ?').get(id, wsId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  const plain2fa = r.password_2fa ? unsealSecret(String(r.password_2fa)) : '';
  return {
    id: Number(r.id),
    provider: r.provider as SmsRegistrationTask['provider'],
    country: String(r.country),
    operator: r.operator ? String(r.operator) : 'any',
    phoneNumber: r.phone_number ? String(r.phone_number) : '',
    activationId: r.activation_id ? String(r.activation_id) : '',
    status: r.status as SmsRegistrationTask['status'],
    password2fa: plain2fa ? '••••••••' : undefined,
    rawPassword2fa: plain2fa || undefined,
    fingerprintId: r.fingerprint_id !== null && r.fingerprint_id !== undefined ? Number(r.fingerprint_id) : null,
    accountId: r.account_id ? String(r.account_id) : null,
    cost: Number(r.cost ?? 0),
    errorMessage: r.error_message ? String(r.error_message) : undefined,
    createdAt: String(r.created_at ?? ''),
  };
}

export function insertSmsRegistrationTask(task: {
  provider: SmsProviderId;
  country: string;
  operator: string;
  phoneNumber: string;
  activationId: string;
  status: SmsRegistrationTask['status'];
  password2fa?: string;
  fingerprintId: number | null;
  cost: number;
}): number {
  const wsId = getCurrentWorkspaceId();
  const sealed2fa = task.password2fa?.trim() ? sealSecret(task.password2fa.trim()) : null;
  const info = db
    .prepare(
      `INSERT INTO sms_registration_tasks (
        provider, country, operator, phone_number, activation_id, status,
        password_2fa, fingerprint_id, cost, workspace_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      task.provider,
      task.country,
      task.operator,
      task.phoneNumber,
      task.activationId,
      task.status,
      sealed2fa,
      task.fingerprintId,
      task.cost,
      wsId
    );
  notifyStateChanged();
  return Number(info.lastInsertRowid);
}

export function updateSmsRegistrationTask(
  id: number,
  patch: {
    status?: SmsRegistrationTask['status'];
    accountId?: string | null;
    errorMessage?: string | null;
  }
): void {
  const wsId = getCurrentWorkspaceId();
  const current = db
    .prepare('SELECT status, account_id, error_message FROM sms_registration_tasks WHERE id = ? AND workspace_id = ?')
    .get(id, wsId) as { status: string; account_id: string | null; error_message: string | null } | undefined;
  if (!current) return;
  db.prepare(
    'UPDATE sms_registration_tasks SET status = ?, account_id = ?, error_message = ? WHERE id = ? AND workspace_id = ?'
  ).run(
    patch.status ?? current.status,
    patch.accountId !== undefined ? patch.accountId : current.account_id,
    patch.errorMessage !== undefined ? patch.errorMessage : current.error_message,
    id,
    wsId
  );
  notifyStateChanged();
}

// ==========================================
// DB-18: Account Contacts
// ==========================================
export function listAccountContacts(accountId: string): AccountContactEntry[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM account_contacts WHERE account_id = ? AND workspace_id = ? ORDER BY id DESC')
    .all(accountId, wsId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    accountId: String(r.account_id),
    phone: String(r.phone),
    firstName: String(r.first_name ?? ''),
    lastName: String(r.last_name ?? ''),
    isMutual: Boolean(r.is_mutual),
    createdAt: String(r.created_at ?? ''),
  }));
}

export function upsertAccountContacts(
  accountId: string,
  contacts: Array<{ phone: string; firstName: string; lastName: string; isMutual?: boolean }>
): number {
  const wsId = getCurrentWorkspaceId();
  const stmt = db.prepare(
    `INSERT INTO account_contacts (account_id, phone, first_name, last_name, is_mutual, workspace_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, account_id, phone) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       is_mutual = MAX(account_contacts.is_mutual, excluded.is_mutual)`
  );
  let count = 0;
  for (const c of contacts) {
    stmt.run(accountId, c.phone, c.firstName, c.lastName, c.isMutual ? 1 : 0, wsId);
    count += 1;
  }
  notifyStateChanged();
  return count;
}

export function deleteAccountContact(id: number, accountId?: string): boolean {
  const wsId = getCurrentWorkspaceId();
  const info = accountId
    ? db.prepare('DELETE FROM account_contacts WHERE id = ? AND account_id = ? AND workspace_id = ?').run(id, accountId, wsId)
    : db.prepare('DELETE FROM account_contacts WHERE id = ? AND workspace_id = ?').run(id, wsId);
  if (info.changes > 0) notifyStateChanged();
  return info.changes > 0;
}

// ==========================================
// DB-21: Gradual Warming Plans (14 / 21 / 30 days)
// ==========================================
function mapWarmingPlanRow(r: Record<string, unknown>): WarmingPlanProgress {
  const planType = (['14d', '21d', '30d'].includes(String(r.plan_type))
    ? String(r.plan_type)
    : '14d') as WarmingPlanType;
  let dailyMatrix: WarmingDaySpec[] = [];
  if (r.daily_matrix_json) {
    try {
      dailyMatrix = JSON.parse(String(r.daily_matrix_json)) as WarmingDaySpec[];
    } catch {
      dailyMatrix = [];
    }
  }
  if (!Array.isArray(dailyMatrix) || dailyMatrix.length === 0) {
    dailyMatrix = buildGradualWarmingMatrix(planType);
  }
  return {
    id: Number(r.id),
    accountId: String(r.account_id),
    planType,
    currentDay: Number(r.current_day ?? 1),
    totalDays: Number(r.total_days ?? dailyMatrix.length),
    dailyMatrix,
    lastExecutedAt: r.last_executed_at ? String(r.last_executed_at) : null,
    isCompleted: Boolean(r.is_completed),
    isPaused: Boolean(r.is_paused),
    intensity:
      r.intensity === 'medium' || r.intensity === 'high' ? r.intensity : 'light',
    cooldownHours: Math.max(1, Math.min(168, Number(r.cooldown_hours ?? 23))),
  };
}

export function listWarmingPlans(): WarmingPlanProgress[] {
  const wsId = getCurrentWorkspaceId();
  const rows = db
    .prepare('SELECT * FROM warming_plan_progress WHERE workspace_id = ? ORDER BY id DESC')
    .all(wsId) as Array<Record<string, unknown>>;
  return rows.map(mapWarmingPlanRow);
}

export function getWarmingPlanByAccount(accountId: string): WarmingPlanProgress | null {
  const wsId = getCurrentWorkspaceId();
  const row = db
    .prepare('SELECT * FROM warming_plan_progress WHERE account_id = ? AND workspace_id = ?')
    .get(String(accountId), wsId) as Record<string, unknown> | undefined;
  return row ? mapWarmingPlanRow(row) : null;
}

export function upsertWarmingPlan(
  accountId: string,
  planType: WarmingPlanType,
  patch?: {
    currentDay?: number;
    lastExecutedAt?: string | null;
    isCompleted?: boolean;
    isPaused?: boolean;
    intensity?: 'light' | 'medium' | 'high';
    customTotalDays?: number;
    cooldownHours?: number;
  }
): WarmingPlanProgress {
  const wsId = getCurrentWorkspaceId();
  const existing = getWarmingPlanByAccount(accountId);
  const requestedDays = patch?.customTotalDays !== undefined && Number.isFinite(Number(patch.customTotalDays))
    ? Math.max(1, Math.min(90, Math.round(Number(patch.customTotalDays))))
    : undefined;
  const totalDays = requestedDays ?? (existing && existing.planType === planType ? existing.totalDays : getWarmingPlanTotalDays(planType));
  const matrix =
    existing && existing.planType === planType && existing.dailyMatrix.length === totalDays && requestedDays === undefined
      ? existing.dailyMatrix
      : buildGradualWarmingMatrix(planType, totalDays);

  const currentDay = Math.max(1, Math.min(totalDays, patch?.currentDay ?? (existing?.planType === planType ? existing.currentDay : 1)));
  const lastExecutedAt =
    patch?.lastExecutedAt !== undefined
      ? patch.lastExecutedAt
      : existing?.planType === planType
      ? existing.lastExecutedAt
      : null;
  const isCompleted =
    patch?.isCompleted !== undefined
      ? patch.isCompleted
      : existing?.planType === planType
      ? existing.isCompleted
      : false;
  const isPaused =
    patch?.isPaused !== undefined
      ? Boolean(patch.isPaused)
      : existing?.isPaused ?? false;
  const intensity: 'light' | 'medium' | 'high' =
    patch?.intensity === 'medium' || patch?.intensity === 'high' || patch?.intensity === 'light'
      ? patch.intensity
      : existing?.intensity ?? 'light';
  const cooldownHours =
    patch?.cooldownHours !== undefined && Number.isFinite(Number(patch.cooldownHours))
      ? Math.max(1, Math.min(168, Math.round(Number(patch.cooldownHours))))
      : (existing?.cooldownHours ?? 23);

  db.prepare(
    `INSERT INTO warming_plan_progress (
      account_id, plan_type, current_day, total_days, daily_matrix_json, last_executed_at, is_completed, is_paused, intensity, cooldown_hours, workspace_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id, account_id) DO UPDATE SET
      plan_type = excluded.plan_type,
      current_day = excluded.current_day,
      total_days = excluded.total_days,
      daily_matrix_json = excluded.daily_matrix_json,
      last_executed_at = excluded.last_executed_at,
      is_completed = excluded.is_completed,
      is_paused = excluded.is_paused,
      intensity = excluded.intensity,
      cooldown_hours = excluded.cooldown_hours`
  ).run(
    String(accountId),
    planType,
    currentDay,
    totalDays,
    JSON.stringify(matrix),
    lastExecutedAt,
    isCompleted ? 1 : 0,
    isPaused ? 1 : 0,
    intensity,
    cooldownHours,
    wsId
  );
  notifyStateChanged();
  return getWarmingPlanByAccount(accountId)!;
}

export function deleteWarmingPlan(accountId: string): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare('DELETE FROM warming_plan_progress WHERE account_id = ? AND workspace_id = ?').run(String(accountId), wsId);
  notifyStateChanged();
}

export function incrementAccountJoinCount(accountId: string, amount = 1): void {
  const wsId = getCurrentWorkspaceId();
  db.prepare(
    'UPDATE accounts SET total_joins_count = COALESCE(total_joins_count, 0) + ? WHERE id = ? AND workspace_id = ?'
  ).run(amount, String(accountId), wsId);
  notifyStateChanged();
}

export function getFullClientState(operatorContext?: OperatorContextSummary) {
  const storedCtx = operatorContext ?? getCurrentOperatorContext();
  const wsId = getCurrentWorkspaceId(storedCtx?.activeWorkspaceId);
  const effectiveCtx = storedCtx ?? platformRepo.resolveOperatorContext({ requestedWorkspaceId: wsId });
  const canSeePhones = hasSensitivePermission(effectiveCtx, 'view_phones');

  const rawAccounts = listAccounts(false);
  const scopedAccounts = rawAccounts
    .filter((acc) => canAccessAccountScope(effectiveCtx, acc.id, acc.folderId))
    .map((acc) => ({
      ...acc,
      phone: maskSensitivePhone(acc.phone, canSeePhones),
    }));
  const scopedAccountIds = new Set(scopedAccounts.map((a) => a.id));

  const rawLeads = listLeads().map((l) => ({
    ...l,
    phone: l.phone ? maskSensitivePhone(l.phone, canSeePhones) : undefined,
  }));

  const rawThreads = listThreads()
    .filter((t) => !t.accountId || scopedAccountIds.has(t.accountId))
    .map((t) => ({
      ...t,
      accountPhone: maskSensitivePhone(t.accountPhone, canSeePhones),
    }));

  const allWorkspaces = platformRepo.listWorkspaces(true);
  const visibleWorkspaces = effectiveCtx.user.isPlatformOwner
    ? allWorkspaces
    : allWorkspaces.filter((w) => platformRepo.listAccessibleWorkspaceIds(effectiveCtx.user.id).has(w.id));

  const scopedWarmingPlans = listWarmingPlans().filter((p) => scopedAccountIds.has(p.accountId));

  return {
    currentWorkspaceId: wsId,
    encryptionKeyConfigured: isEncryptionKeyConfigured(),
    geminiConfigured: Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim().length > 8 &&
        !process.env.GEMINI_API_KEY.includes('MY_GEMINI_API_KEY')
    ),
    workspaces: visibleWorkspaces,
    operatorContext: effectiveCtx,
    executionMode: getExecutionMode(),
    killSwitchTriggered: getKillSwitch(),
    schedule: getSchedule(),
    followUpRule: getFollowUpRule(),
    autoResponderRule: getAutoResponderRule(),
    autoWarmerConfig: getAutoWarmerConfig(),
    accounts: scopedAccounts,
    accountFolders: listAccountFolders(),
    accountPools: accountsRepo.listPools(wsId),
    accountRoleMatrix: accountsRepo.getRoleMatrix(wsId),
    accountSavedViews: accountsRepo.listSavedViews(wsId),
    accountSecurityAlerts: accountsRepo.listSecurityAlerts(wsId),
    accountProfileTemplates: accountsRepo.listProfileTemplates(wsId),
    accountsModuleSettings: accountsRepo.getAccountsModuleSettings(wsId),
    fingerprints: listFingerprints(true),
    warmingPlans: scopedWarmingPlans,
    apiKeys: listApiKeys(true),
    botTokens: listBotTokens(),
    proxies: listProxies(),
    leads: rawLeads,
    threads: rawThreads,
    tasks: listTasks(),
    logs: listLogs(),
    blacklist: listBlacklist(),
    dailyStats: listDailyStats(14),
    scheduledPosts: listScheduledPosts(),
  };
}
