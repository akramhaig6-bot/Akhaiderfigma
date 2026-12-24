export type ExecutionMode = 'conservative' | 'balanced' | 'aggressive';

export type AccountState =
  | 'Active'
  | 'Warming'
  | 'FloodWait'
  | 'Quarantined'
  | 'PeerFlood'
  | 'Frozen'
  | 'Proxy Dead'
  | 'Session Revoked'
  | 'Banned';

export type SessionFormat = 'Telethon' | 'Pyrogram' | 'JSON' | 'TData' | 'StringSession';

export type RotationAlgorithm = 'round-robin' | 'dynamic-batch' | 'weighted-health';

export type ExtractionMode =
  | 'public_list'
  | 'message_history'
  | 'channel_comments'
  | 'channel_reactions'
  | 'active_writers'
  | 'alpha_numeric'
  | 'admins_only'
  | 'common_members'
  | 'keyword_history'
  | 'my_dialogs'
  | 'forum_topics'
  | 'bulk_urls'
  | 'repliers_forwarders'
  | 'bio_keyword';

export type LastSeenWindow = 'online' | '24h' | '3d' | 'week' | 'month' | 'recently' | 'long_ago' | 'hidden' | 'all';

export type AkModuleId =
  | 'accounts_hub'
  | 'proxies_hub'
  | 'warmer'
  | 'health_protection'
  | 'scraper'
  | 'audience'
  | 'adder'
  | 'messaging'
  | 'publishing'
  | 'engagement'
  | 'creation_tools'
  | 'campaign_orchestrator'
  | 'inbox'
  | 'analytics'
  | 'platform';

export type LegacyModuleId =
  | 'command'
  | 'vault'
  | 'outreach'
  | 'growth'
  | 'infrastructure';

export type ModuleId = AkModuleId | LegacyModuleId;

export interface DeviceFingerprint {
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  langCode: string;
  systemLangCode?: string;
  langPack?: string;
  timezone?: string;
}

export type AccountRole =
  | 'primary'
  | 'worker'
  | 'reserve'
  | 'commenter'
  | 'sender'
  | 'host'
  | 'scraper_only'
  | 'adder_only';

export type AccountEligibilityBand = 'active' | 'warming' | 'cooling' | 'restricted' | 'disabled';

export interface AccountPrivacySettings {
  phoneNumber: 'everybody' | 'contacts' | 'nobody';
  lastSeen: 'everybody' | 'contacts' | 'nobody';
  profilePhoto: 'everybody' | 'contacts' | 'nobody';
  chatInvite: 'everybody' | 'contacts' | 'nobody';
  forwards: 'everybody' | 'contacts' | 'nobody';
  phoneCall: 'everybody' | 'contacts' | 'nobody';
}

export interface TelegramAccount {
  id: string;
  phone: string;
  displayName: string;
  username: string;
  state: AccountState;
  sessionFormat: SessionFormat;
  proxyId: string | null;
  apiKeyId: string | null;
  fingerprint: DeviceFingerprint;
  has2FA: boolean;
  hasAvatar: boolean;
  avatarHash?: string | null;
  hasBio: boolean;
  bio?: string;
  sessionAgeDays: number;
  warmingHours: number;
  trustScore: number;
  healthScore?: number;
  riskScore?: number;
  dailyAddsUsed: number;
  dailyAddsCap: number;
  dailyDmsUsed: number;
  dailyDmsCap?: number;
  dailyJoinsUsed?: number;
  dailyJoinsCap?: number;
  floodWaitSeconds: number;
  floodWaitEvents24h?: number;
  floodWaitLastAt?: string | null;
  quarantineUntilIso: string | null;
  spamBotSummary: string;
  lastCheckedAt: string;
  hasConnectedSession?: boolean;
  folderId?: number;
  poolId?: string | null;
  tags?: string[];
  role?: AccountRole;
  isPremium?: boolean;
  currentModule?: string | null;
  joinedPanelAt?: string;
  lastProfileEditAt?: string | null;
  birthdate?: string | null;
  personalChannel?: string | null;
  hourlyBudgetStage?: 1 | 2 | 3 | 4;
  residentialProxyMode?: boolean;
  hasRecoveryEmail?: boolean;
  recoveryEmailHint?: string | null;
  hasStored2faPassword?: boolean;
  unknownSessionsCount?: number;
  lastAuditAt?: string | null;
  privacySettings?: AccountPrivacySettings;
  isArchived?: boolean;
  isDisabled?: boolean;
  phoneCountryCode?: string;
  unfreezeDate?: string | null;
  silentCheckStatus?: string;
  appVersion?: string;
  profileGender?: string;
  totalInvitesCount?: number;
  totalDmsCount?: number;
  totalJoinsCount?: number;
  totalCommentsCount?: number;
  stopsCount?: number;
  dcId?: number | null;
  twoFaUpdatedAt?: string | null;
  overrides?: AccountOverrides | null;
  groupsCount?: number;
  contactsCount?: number;
  recentOpsCount?: number;
}

export interface AccountOverrides {
  scrapeLimit?: number | null;
  minDelaySec?: number | null;
  maxDelaySec?: number | null;
  rotationPriority?: number | null;
  dailyAddsCapOverride?: number | null;
  eligibleModules?: {
    scraper?: boolean;
    adder?: boolean;
    dm?: boolean;
    warming?: boolean;
  };
  customWindow?: AccountCustomWindow | null;
}

export interface AccountPool {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  campaignTag: string;
  color: string;
  accountCount?: number;
  createdAt: string;
}

export type RoleEligibilityMatrix = Record<AccountRole, string[]>;

export interface AccountSavedView {
  id: string;
  workspaceId: string;
  name: string;
  filtersJson: string;
  visibleColumnsJson: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  createdAt: string;
}

export interface AccountSecurityAlert {
  id: string;
  workspaceId: string;
  accountId: string;
  accountPhone: string;
  alertType: 'unknown_session' | 'session_dropped' | 'temp_spam_lock' | 'flood_paused' | 'proxy_dead';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  details: string;
  sessionHash?: string | null;
  status: 'open' | 'confirmed' | 'terminated' | 'dismissed';
  createdAt: string;
  resolvedAt?: string | null;
}

export interface AccountProfileTemplate {
  id: string;
  workspaceId: string;
  name: string;
  kind: 'name_list' | 'bio_template' | 'full_persona';
  firstNames: string[];
  lastNames: string[];
  bioTemplates: string[];
  gender: 'any' | 'male' | 'female';
  createdAt: string;
}

export interface AccountsModuleSettings {
  defaultApiKeyId: string | null;
  defaultFingerprintId: number | null;
  defaultDailyDmsCap: number;
  defaultDailyJoinsCap: number;
  defaultDailyInvitesCap: number;
  floodWaitExitThresholdHours: number;
  floodWaitPauseCount24h: number;
  autoCheckIntervalMinutes: number;
  autoAuditUnknownSessionsHours: number;
  riskWarnThreshold: number;
  riskRewarmThreshold: number;
  riskDisableThreshold: number;
  autoDisableOnBan: boolean;
  autoQuarantineOnPeerFlood: boolean;
  autoReplaceDeadProxy: boolean;
  residentialProxyByDefault: boolean;
  notifyTelegram: boolean;
  notifyEmail: boolean;
  notifyWebhook: boolean;
  retentionDays: number;
}

export interface AccountTelegramSessionItem {
  hash: string;
  deviceModel: string;
  platform: string;
  systemVersion: string;
  appName: string;
  appVersion: string;
  country: string;
  region: string;
  ip: string;
  dateCreated: string;
  dateActive: string;
  isCurrent: boolean;
  isOfficialApp: boolean;
  isUnknownSuspicious?: boolean;
}

export interface AccountChannelItem {
  id: string;
  title: string;
  username?: string;
  isChannel: boolean;
  isGroup: boolean;
  unreadCount: number;
  participantsCount?: number;
  isCreator?: boolean;
  isAdmin?: boolean;
}

export interface AccountDialogItem {
  id: string;
  title: string;
  username?: string;
  kind: 'user' | 'group' | 'channel' | 'bot';
  unreadCount: number;
  lastMessage: string;
  lastDate: string;
}

export interface AccountCheckReportEntry {
  accountId: string;
  phone: string;
  displayName: string;
  resultStatus: 'نشط' | 'عامل' | 'في الحجر' | 'مقيد' | 'غير صالح' | 'مجمد' | 'يحتاج إعادة توثيق' | 'محظور';
  authorized: boolean;
  isPremium?: boolean;
  has2FA?: boolean;
  chatsCount?: number;
  channelsCount?: number;
  spamSummary: string;
  checkedAt: string;
  error?: string;
}

export interface ApiKeyEntry {
  id: string;
  apiId: string;
  apiHash: string;
  appTitle: string;
  boundProxyId: string | null;
  createdAt: string;
}

export interface BotTokenSummary {
  id: string;
  botUsername: string;
  botName: string;
  createdAt: string;
  maskedToken: string;
}

export interface ProxyNode {
  id: string;
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  country: string;
  latencyMs: number;
  status: 'online' | 'dead' | 'standby';
  assignedAccountCount: number;
  secret?: string;
  hasAuth?: boolean;
  usernameMasked?: string;
  poolId?: string | null;
  providerId?: string | null;
  proxyType?: string;
  rotationType?: 'rotational' | 'sticky' | 'unknown';
  reputationScore?: number;
  quarantineReason?: string | null;
  quarantinedAt?: string | null;
  expiresAt?: string | null;
  monthlyCostUsd?: number;
  tags?: string[];
  disabled?: boolean;
  exitIp?: string | null;
  telegramOk?: boolean | null;
  lastCheckedAt?: string | null;
}

export interface AudienceLead {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  firstName?: string;
  lastName?: string;
  bio: string;
  phone?: string;
  isBot: boolean;
  isAdmin: boolean;
  isDeleted: boolean;
  hasPhoto: boolean;
  isPremium: boolean;
  lastSeen: Exclude<LastSeenWindow, 'all'>;
  sourceGroup: string;
  recentMessage?: string;
  role?: 'owner' | 'admin' | 'member' | 'commenter' | 'reactor' | 'writer';
  messageCount?: number;
  lastMessageDate?: string;
  scrapedAt?: string;
  jobId?: string;
  dbId?: string;
  tags?: string[];
  notes?: string;
  phoneStatus?: 'registered' | 'unregistered' | 'invalid' | 'unavailable' | 'error';
  aiScore?: number;
  aiCategory?: string;
  aiLanguage?: string;
  aiReason?: string;
  inDmFallbackQueue: boolean;
}

export interface AudienceFilterCriteria {
  searchQuery: string;
  excludeBots: boolean;
  excludeAdmins: boolean;
  excludeDeleted: boolean;
  requireUsername: boolean;
  requirePhoto: boolean;
  requirePhone?: boolean;
  requireBio?: boolean;
  premiumOnly: boolean;
  lastSeenWindow: LastSeenWindow;
  blockedKeywords: string[];
  useRegex?: boolean;
  excludeGlobalBlacklist: boolean;
  minAiScore?: number;
  minMessagesCount?: number;
  aiLanguage?: string;
  excludeDbId?: string;
}

export interface InboxMessage {
  id: string;
  sender: 'lead' | 'account';
  text: string;
  timestamp: string;
}

export interface InboxThread {
  id: string;
  peerId?: string;
  leadName: string;
  leadUsername: string;
  accountId?: string;
  accountPhone: string;
  accountName: string;
  unreadCount: number;
  status: 'new' | 'replied' | 'converted';
  lastOutboundAt?: string;
  followUpSent?: boolean;
  followUpStep?: number;
  notes?: string;
  messages: InboxMessage[];
  followUpPaused?: boolean;
  hasMedia?: boolean;
  lastMediaType?: string;
  autoReplyCount?: number;
  lastAutoReplyAt?: string;
}

export interface LiveTask {
  id: string;
  title: string;
  module: ModuleId;
  status: 'running' | 'paused' | 'suspended' | 'scheduled_sleep' | 'completed';
  progress: number;
  total: number;
  activeAccountPhone: string;
  algorithm?: RotationAlgorithm;
  lastEvent: string;
  configJson?: string;
}

export interface SystemEventLog {
  id: string;
  timestamp: string;
  scenario: 'FloodWaitError' | 'PeerFloodError' | 'UserPrivacyRestrictedError' | 'ProxyDrop' | 'DailyCap' | 'System';
  accountPhone: string;
  actionTaken: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
}

export type BlacklistScope = 'global' | 'adder' | 'adder_only' | 'dm';

export interface BlacklistRule {
  id: string;
  type: 'keyword' | 'userId' | 'username' | 'phone';
  value: string;
  reason: string;
  scope?: BlacklistScope;
  addedBy?: 'manual' | 'auto';
  createdAt?: string;
}

export interface AccountCustomWindow {
  startHour: string;
  endHour: string;
  activeDays?: string[];
  timezone?: string;
}

export interface WorkSchedule {
  enabled: boolean;
  startHour: string;
  endHour: string;
  timezone: string;
  activeDays: string[];
  nightLockEnabled?: boolean;
  nightLockStartHour?: string;
  nightLockEndHour?: string;
}

export interface FollowUpStep {
  delayHours: number;
  message: string;
}

export interface FollowUpRule {
  enabled: boolean;
  delayHours: number;
  message: string;
  steps?: FollowUpStep[];
  stopOnReply?: boolean;
  stopOnOptOut?: boolean;
  stopOnCrmClosed?: boolean;
  perAccountDailyCap?: number;
}

export interface AutoResponderRule {
  enabled: boolean;
  promptContext: string;
  maxRepliesPerThread?: number;
  cooldownMinutes?: number;
}

export interface AutoWarmerConfig {
  enabled: boolean;
  intervalMinutes: number;
  channels: string[];
  reactEmoji: string;
  enableP2pAiChat: boolean;
  lastRunIso?: string | null;
}

export interface DailyStatEntry {
  date: string;
  adds: number;
  dms: number;
  scrapes: number;
  errors: number;
}

export interface ScheduledPostEntry {
  id: string;
  botId: string;
  chatId: string;
  text: string;
  mediaUrl?: string;
  buttonText?: string;
  buttonUrl?: string;
  scheduleAtIso: string;
  status: 'pending' | 'sent' | 'failed';
  lastError?: string;
}

export interface RealTelemetry {
  memoryMb: number;
  avgPingMs: number;
  dcs: Array<{ dc: string; host: string; latencyMs: number; ok: boolean }>;
  activeWorkers: number;
  maxWorkers: number;
  uptimeSeconds: number;
}

export type CaptchaProvider = '2captcha' | 'anti-captcha' | 'capmonster';
export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'custom';

export interface ExtendedSystemSettings {
  connectionTimeoutMs: number;
  proxyRetryCount: number;
  maxParallelWorkers: number;
  globalDelayMinMs: number;
  globalDelayMaxMs: number;
  clientVersion: string;
  autoUpdateCheck: boolean;
  lastUpdateCheckIso?: string | null;
  autoProxyRotation: boolean;
  floodWaitErrorCap: number;
  logsSavePath: string;
  captchaProvider: CaptchaProvider;
  hasCaptchaApiKey: boolean;
  captchaApiKeyMasked: string;
  aiProvider: AiProvider;
  aiModel: string;
  aiBaseUrl?: string;
  hasAiApiKey: boolean;
  aiApiKeyMasked: string;
}

export interface ExtendedSystemSettingsUpdatePayload {
  connectionTimeoutMs?: number;
  proxyRetryCount?: number;
  maxParallelWorkers?: number;
  globalDelayMinMs?: number;
  globalDelayMaxMs?: number;
  clientVersion?: string;
  autoUpdateCheck?: boolean;
  autoProxyRotation?: boolean;
  floodWaitErrorCap?: number;
  logsSavePath?: string;
  captchaProvider?: CaptchaProvider;
  captchaApiKey?: string;
  clearCaptchaApiKey?: boolean;
  aiProvider?: AiProvider;
  aiModel?: string;
  aiBaseUrl?: string;
  aiApiKey?: string;
  clearAiApiKey?: boolean;
}

export interface ProxyPoolProbeEntry {
  id: string;
  rawLine: string;
  canonicalKey: string;
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
  country?: string;
  status: 'unique' | 'duplicate' | 'error';
  proxyType: 'rotational' | 'sticky' | 'unknown';
  exitIps: string[];
  probesSent: number;
  probesSucceeded: number;
  rotationRatePct: number;
  avgLatencyMs: number;
  telegramOk?: boolean;
  probeMode: 'exit_ip_verified' | 'handshake_only' | 'error';
  error?: string;
}

export interface ProxyPoolCheckSummary {
  id?: string;
  totalInputCount: number;
  uniqueCount: number;
  duplicateCount: number;
  errorCount: number;
  rotationalCount: number;
  stickyCount: number;
  uniquenessRatio: number;
  invalidLinesCount?: number;
  truncatedCount?: number;
  probesPerProxy?: number;
  intervalMs?: number;
  checkedAt?: string;
  results: ProxyPoolProbeEntry[];
  uniqueExportLines: string[];
}

export interface AccountFolder {
  id: number;
  name: string;
  color: string;
  isSystem: boolean;
  accountCount: number;
  createdAt?: string;
}

export interface DeviceFingerprintRecord {
  id: number;
  name: string;
  platform: 'Android' | 'iOS' | 'Desktop' | 'macOS' | 'Web';
  apiId: number | null;
  hasApiHash: boolean;
  apiHashMasked: string;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  systemLangCode: string;
  langPack: string;
  langCode: string;
  timezone: string;
  paramsJson: string;
  createdAt: string;
}

export interface SmsRegistrationTask {
  id: number;
  provider: 'sms-activate' | '5sim' | 'vak-sms';
  country: string;
  operator: string;
  phoneNumber: string;
  activationId: string;
  status: 'pending_sms' | 'code_received' | 'completed' | 'cancelled' | 'error';
  password2fa?: string;
  fingerprintId: number | null;
  accountId: string | null;
  cost: number;
  errorMessage?: string;
  createdAt: string;
}

export interface SmsProviderConfigSummary {
  provider: 'sms-activate' | '5sim' | 'vak-sms';
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface AccountContactEntry {
  id: number;
  accountId: string;
  phone: string;
  firstName: string;
  lastName: string;
  isMutual: boolean;
  createdAt: string;
}

export type WarmingPlanType = '14d' | '21d' | '30d';

export interface WarmingDaySpec {
  day: number;
  phase: 'passive_read' | 'light_social' | 'mesh_join' | 'production_ready';
  channelReads: number;
  reactions: number;
  meshChats: number;
  joinTargets: number;
  maxActions: number;
}

export interface WarmingPlanProgress {
  id: number;
  accountId: string;
  planType: WarmingPlanType;
  currentDay: number;
  totalDays: number;
  dailyMatrix: WarmingDaySpec[];
  lastExecutedAt: string | null;
  isCompleted: boolean;
  isPaused?: boolean;
  intensity?: 'light' | 'medium' | 'high';
  cooldownHours?: number;
}

export interface BatchJoinTargetResult {
  target: string;
  accountId: string;
  accountPhone: string;
  ok: boolean;
  error?: string;
}

export type ScrapeEngagementType = 'comment' | 'reaction' | 'reply' | 'forward';
export type ScrapeOutputMode = 'separate_files' | 'merged' | 'merge_per_type';
export type ScrapeSortOrder = 'default' | 'active_first' | 'most_messages' | 'alpha';

export interface ScrapeExtractOptions {
  excludeBots?: boolean;
  excludeAdmins?: boolean;
  onlyWithUsername?: boolean;
  requirePhoto?: boolean;
  requirePhone?: boolean;
  requireBio?: boolean;
  enrichBios?: boolean;
  minMessageLength?: number;
  minMessagesCount?: number;
  keywordQuery?: string;
  blockedKeywords?: string[];
  useRegex?: boolean;
  reactionEmoji?: string;
  engagementTypes?: ScrapeEngagementType[];
  scanDepthPosts?: number;
  autoJoin?: boolean;
  autoLeave?: boolean;
  outputMode?: ScrapeOutputMode;
  sortOrder?: ScrapeSortOrder;
  perUrlFilters?: Record<string, Partial<ScrapeExtractOptions>>;
  dateFrom?: string;
  dateTo?: string;
  fetchDelayMs?: number;
  maxRetries?: number;
  maxErrorsStopLimit?: number;
}

export interface StandaloneCleanerFilters {
  excludeBots: boolean;
  excludeDeleted: boolean;
  excludeAdmins: boolean;
  requireUsername: boolean;
  requirePhoto: boolean;
  requirePhone: boolean;
  requireBio: boolean;
  activeLastSeenOnly: boolean;
  deduplicate: boolean;
  blockedKeywords: string;
  useRegex?: boolean;
  minMessagesCount?: number;
}

export interface InviteLinkCheckResult {
  target: string;
  isPrivateInvite: boolean;
  status: 'valid' | 'already_joined' | 'expired' | 'invalid' | 'request_needed' | 'error';
  title?: string;
  participantsCount?: number;
  isBroadcast?: boolean;
  error?: string;
}

export interface ScrapeExportRecord {
  id: string;
  name: string;
  filename: string;
  format: 'csv' | 'xlsx' | 'json';
  sourceJobId: string | null;
  sourceDbId: string | null;
  leadCount: number;
  sizeBytes: number;
  createdAt: string;
}

export type ScrapeJobStatus = 'pending' | 'running' | 'paused' | 'completed' | 'partial' | 'failed' | 'cancelled';

export interface ScrapeDatabaseSummary {
  id: string;
  name: string;
  description: string;
  tags: string[];
  legalBasis: 'legitimate_interest' | 'explicit_consent';
  provenanceJson: string;
  leadCount: number;
  verifiedPhonesCount: number;
  unverifiedPhonesCount?: number;
  replyRatePct: number;
  reportRatePct: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScrapeJobRecord {
  id: string;
  name: string;
  mode: ExtractionMode;
  targets: string[];
  accountIds: string[];
  timeWindow: '72h' | '7d' | '30d' | 'all';
  targetLimit: number;
  filters: ScrapeExtractOptions;
  targetDbId: string | null;
  targetDbName: string;
  tags: string[];
  exportFormat: 'csv' | 'xlsx' | 'json';
  dryRun: boolean;
  status: ScrapeJobStatus;
  collectedCount: number;
  excludedCount: number;
  duplicatedCount: number;
  errorCount: number;
  enrichedCount?: number;
  checkpointJson?: string;
  currentTarget: string;
  pageCapHit: boolean;
  outputMode?: ScrapeOutputMode;
  sortOrder?: ScrapeSortOrder;
  autoJoin?: boolean;
  autoLeave?: boolean;
  exportId?: string | null;
  previewSummary?: {
    totalScanned: number;
    withUsername: number;
    withPhone: number;
    withPhoto: number;
    bots: number;
    premium: number;
    byLastSeen: Record<string, number>;
  };
  errorMessage: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface ScrapeFilterPreset {
  id: string;
  name: string;
  filters: ScrapeExtractOptions;
  configJson?: string;
  createdAt: string;
}

export interface ScraperModuleSettings {
  defaultExcludeBots: boolean;
  defaultExcludeDeleted: boolean;
  defaultOnlyUsername: boolean;
  defaultEnrichBios: boolean;
  defaultAccountIds: string[];
  maxConcurrentJobs: number;
  fetchDelayMs: number;
  maxRetries: number;
  defaultExportFormat: 'csv' | 'xlsx' | 'json';
  defaultCsvDelimiter: ',' | ';';
  defaultIncludeBom: boolean;
  defaultIncludeLinks: boolean;
  defaultCountryCode: string;
  phoneVerifyProvider: 'mtproto' | 'custom_api';
  phoneVerifyApiUrl?: string;
  hasPhoneVerifyApiKey: boolean;
  phoneVerifyApiKeyMasked: string;
}

export interface RecipientTargetGroup {
  id: string;
  name: string;
  description: string;
  color: string;
  targetCount: number;
  createdAt: string;
}

export interface RecipientTarget {
  id: string;
  accountId: string;
  chatId: string;
  title: string;
  username: string;
  chatType: 'channel' | 'supergroup' | 'group';
  canPost: boolean;
  membersCount: number;
  groupId: string | null;
  syncedAt: string;
}

export interface PhoneCheckRunSummary {
  id: string;
  accountId: string;
  sourceLabel: string;
  totalCount: number;
  registeredCount: number;
  unregisteredCount: number;
  invalidCount: number;
  unavailableCount: number;
  errorCount: number;
  results: Array<{
    phone: string;
    status: 'registered' | 'unregistered' | 'invalid' | 'unavailable' | 'error';
    registered: boolean;
    userId: string;
    username: string;
    displayName: string;
  }>;
  createdAt: string;
}

export type SensitivePermission =
  | 'view_phones'
  | 'export_sessions'
  | 'view_2fa_secrets'
  | 'delete_accounts'
  | 'transfer_ownership'
  | 'bulk_export'
  | 'export_proxy_credentials'
  | 'manage_api_keys';

export type PlatformSystemRoleSlug = 'owner' | 'admin' | 'supervisor' | 'operator' | 'viewer';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  timezone: string;
  currency: string;
  status: 'active' | 'archived';
  isDefault: boolean;
  accountCount?: number;
  memberCount?: number;
  blockingDataCount?: number;
  dataCounts?: { accounts: number; leads: number; proxies: number; tasks: number; threads: number };
  createdAt: string;
}

export interface PlatformRole {
  id: string;
  workspaceId: string;
  slug: string;
  nameAr: string;
  isSystem: boolean;
  modulePermissions: Record<string, ('read' | 'write')[]>;
  sensitivePermissions: SensitivePermission[];
  createdAt: string;
}

export interface PlatformUser {
  id: string;
  email: string;
  displayName: string;
  roleTitle?: string;
  isPlatformOwner: boolean;
  isActive: boolean;
  totpEnabled: boolean;
  lastLoginAt?: string | null;
  failedLoginAttempts: number;
  lockedUntilIso?: string | null;
  createdAt: string;
}

export interface WorkspaceMemberSummary {
  id: string;
  workspaceId: string;
  userId: string;
  email: string;
  displayName: string;
  isPlatformOwner: boolean;
  totpEnabled: boolean;
  roleId: string;
  roleSlug: string;
  roleNameAr: string;
  scopedAccountIds: string[];
  scopedFolderIds: number[];
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PlatformInvitation {
  id: string;
  workspaceId: string;
  email: string;
  roleId: string;
  roleNameAr?: string;
  scopedAccountIds: string[];
  scopedFolderIds: number[];
  expiresAt: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedByName: string;
  createdAt: string;
}

export interface PlatformSessionSummary {
  id: string;
  userId: string;
  userEmail?: string;
  userDisplayName?: string;
  activeWorkspaceId: string;
  ipAddress: string;
  userAgent: string;
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string;
  isCurrent?: boolean;
  createdAt: string;
}

export interface ApprovalRequest {
  id: string;
  workspaceId: string;
  actionType: SensitivePermission;
  targetResourceId: string;
  targetSummary: string;
  requestedByUserId: string;
  requestedByName: string;
  status: 'pending' | 'approved' | 'rejected' | 'executed';
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reason: string;
  reviewNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RbacAuditEvent {
  id: string;
  workspaceId: string;
  actorUserId: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  decision: 'allow' | 'deny' | 'info';
  detailsJson: string;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface OperatorContextSummary {
  authRequired: boolean;
  authenticated: boolean;
  authMode: 'local_owner' | 'session_token' | 'api_key';
  user: PlatformUser;
  activeWorkspaceId: string;
  activeRoleSlug: string;
  activeRoleNameAr: string;
  effectiveModulePermissions: Record<string, ('read' | 'write')[]>;
  effectiveSensitivePermissions: SensitivePermission[];
  scopedAccountIds: string[];
  scopedFolderIds: number[];
  membershipExpiresAt: string | null;
}

export interface AccountProfileHistoryItem {
  id: string;
  accountId: string;
  firstName: string;
  lastName: string;
  username: string;
  bio: string;
  birthdate?: string | null;
  personalChannel?: string | null;
  createdAt: string;
}

export interface AccountPhotoEntry {
  id: string;
  accessHash: string;
  fileReferenceBase64: string;
  dcId: number;
  date: number;
  isCurrent: boolean;
}

export interface SpamBotClassification {
  category: 'free' | 'temporary' | 'geo' | 'peer_flood' | 'permanent';
  labelAr: string;
  canAppeal: boolean;
  recommendedActionAr: string;
  unfreezeDate?: string | null;
}

export interface AccountsAnalyticsSummary {
  total: number;
  activeCount: number;
  activeRatePct: number;
  lossCount: number;
  lossRatePct: number;
  avgHealthScore: number;
  avgRiskScore: number;
  warmingCount: number;
  quarantinedCount: number;
  byState: Array<{ state: string; count: number; pct: number }>;
  byRole: Array<{ role: string; count: number; pct: number }>;
  byProxyStatus: { online: number; dead: number; unassigned: number; residential: number };
  weeklyRetentionPct: number;
  weeklyEventsCount: number;
}

export interface AccountDraftItem {
  accountId: string;
  phone: string;
  firstName: string;
  lastName: string;
  username: string;
  bio: string;
  birthdate: string;
  personalChannel: string;
  avatarBase64?: string;
  warning?: string;
  error?: string;
}

export type AccountSectionSensitiveKey =
  | 'view_2fa_secrets'
  | 'export_sessions'
  | 'bulk_export'
  | 'delete_accounts';

export interface AccountPermissionMatrixRow {
  roleId: string;
  roleSlug: string;
  roleNameAr: string;
  isSystem: boolean;
  permissions: Record<AccountSectionSensitiveKey, boolean>;
}


