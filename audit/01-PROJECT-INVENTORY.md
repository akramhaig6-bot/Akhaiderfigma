# 01 — الجرد الشامل للمشروع (Project Inventory)

> **المشروع:** Telegram Omni-Suite (`Ak-TeleHup`)  
> **المصدر:** `https://github.com/akramhaig6-bot/ibntele.git`  
> **تاريخ الجرد:** 2026-12-20  
> **الحالة:** مرحلة الاكتشاف والتدقيق فقط (لم يُعدَّل أي ملف كود أو قاعدة بيانات)

---

## 1. ملخص كمي سريع

| البند | العدد / القيمة | ملاحظات |
|---|---|---|
| إجمالي أسطر المشروع (دون `node_modules` / `.git` / `dist`) | **~130,400 سطر** | يشمل التوثيق، الكود، البيانات، والاختبارات |
| إجمالي الحجم التقريبي | **~7.45 MB** | باستثناء `node_modules` و `.git` |
| الوحدات الرئيسية في القائمة الجانبية | **15 وحدة** | `src/data/navigation.ts` |
| الوحدات الفرعية (Sub-modules) | **51 وحدة فرعية** | موزعة على الوحدات الـ 15 |
| نقاط النهاية الخلفية (API Endpoints) | **373 مسار API** | عبر `server.ts` و 5 موجّهات رئيسية |
| جداول قاعدة البيانات SQLite | **78 جدولاً فريداً** | عبر `node:sqlite` (`DatabaseSync`) بوضع WAL |
| ملفات المنطق النقي (`src/engine/`) | **8 وحدات منطقية** | + **10 ملفات اختبارات** (91 اختباراً ناجحاً 100%) |
| ملفات الواجهة (`src/components/`) | **51 مكون React** | مقسمة إلى Views رئيسية وPanels فرعية |
| ملفات الخادم (`server/` + `server.ts`) | **25 ملفاً** | خادم Express، خدمات MTProto، مستودعات DB، أدوات شبكة |
| بيئة التشغيل | **Node.js v22.24.0 + Vite 8 + React 19 + TS 7** | Express 4 + Tailwind CSS v4 + `@google/genai` |

---

## 2. ملفات الجذر والإعدادات والوثائق

| المسار | الأسطر | الدور الوظيفي |
|---|---:|---|
| `00-FUNCTIONAL-SCOPE.md` | 2,391 | وثيقة النطاق الوظيفي الكامل للنظام (Ak-TeleHup) — 15 قسماً رئيسياً |
| `public/assets/aistudio/00-FUNCTIONAL-SCOPE_dbdbb622.md` | 2,391 | نسخة مطابقة تماماً (`diff = 0`) من `00-FUNCTIONAL-SCOPE.md` |
| `public/assets/aistudio/Growth-Invite-Interface_42852cd9.pdf` | 6 صفحات | مرجع بصري وتفصيلي لواجهة النمو والدعوة (14 قسماً فرعياً) |
| `package.json` | 42 | تعريف الحزم والسكربتات (`dev: tsx server.ts`, `start: node server.ts`, `build`, `lint`) |
| `bun.lock` | 810 | ملف قفل متبقٍّ (لم يُحذف أثناء التدقيق التزاماً بقيود المرحلة) |
| `.env.example` | 13 | متغيرات البيئة: `GEMINI_API_KEY`, `APP_URL`, `OMNI_ENCRYPTION_KEY` |
| `metadata.json` | 6 | تعريف التطبيق (`Telegram Omni-Suite`) وقدرة `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` |
| `index.html` | 29 | نقطة دخول HTML بلغة عربية `dir="rtl"` وخطوط IBM Plex Arabic / Mono / Plus Jakarta Sans |
| `tsconfig.json` | 28 | إعدادات TypeScript (`ES2022`, `bundler`, `noEmit`) |
| `vite.config.ts` | 50 | إعداد Vite + Tailwind v4 + إضافة `copy-unbundled-src-assets` |
| `server.ts` | 2,896 | نقطة دخول الخادم الكامل، الوسائط الأمنية، 107 مسار API، والمجدول الدوري |
| `data/omni_suite.db` (+ `-shm`, `-wal`) | — | قاعدة بيانات SQLite التشغيلية المحلية |

---

## 3. الاعتماديات (Dependencies)

### التشغيلية (Runtime)
- `@google/genai ^2.4.0` — تكامل Gemini AI (خادمي فقط).
- `telegram ^2.26.22` — مكتبة GramJS لبروتوكول MTProto الحقيقي.
- `express ^4.21.2` — خادم HTTP/API.
- `dotenv ^17.2.3` — تحميل متغيرات البيئة.
- `react ^19.0.1`, `react-dom ^19.0.1` — واجهة المستخدم.
- `lucide-react ^0.546.0` — الأيقونات.
- `motion ^15.0.3` — الحركات والانتقالات.
- `jszip ^3.10.2` — إنشاء واستيراد أرشيفات جلسات ZIP.
- `qrcode ^1.5.4` (+ `@types/qrcode ^1.5.6`) — توليد رموز QR للدعوات وتسجيل الدخول.
- `xlsx ^0.18.5` — استيراد وتصدير Excel.
- `vite ^8.3.0`, `@tailwindcss/vite ^4.3.3`, `@vitejs/plugin-react ^6.1.1`.

### التطويرية (DevDependencies)
- `typescript ^7.0.2`, `tsx ^4.21.0`, `esbuild ^0.25.0`, `tailwindcss ^4.3.3`, `autoprefixer ^10.4.21`, `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`.

---

## 4. طبقة الخادم (`server/`)

| الملف | الأسطر | المسؤولية |
|---|---:|---|
| `server/db.ts` | 2,456 | تهيئة SQLite (WAL)، التشفير `sealSecret`/`unsealSecret`، سياق `AsyncLocalStorage` لعزل المساحات، `EventEmitter` لـ SSE، مستودع الجداول الـ 13 الأساسية |
| `server/db/migrations.ts` | 535 | ترحيل 25 جدولاً + أعمدة ترقية `accounts` + عزل `workspace_id` |
| `server/db/operationsMigrations.ts` | 431 | ترحيل 25 جدولاً تشغيلياً (بروكسيات، صحة، جودة، CRM، webhooks، تقارير) |
| `server/db/scraperMigrations.ts` | 159 | ترحيل 9 جداول لمحرك السحب والاكتشاف |
| `server/db/growthMigrations.ts` | 168 | ترحيل 8 جداول لنطاق النمو والدعوة والاحتفاظ |
| `server/db/accountsRepo.ts` | 610 | مستودع الحسابات والمجمعات والقوالب والأمان |
| `server/db/growthRepo.ts` | 703 | مستودع النمو والدعوة والروابط والطلبات والتدقيق |
| `server/db/operationsRepo.ts` | 1,529 | مستودع العمليات والبروكسيات والسياسات وCRM والتنبيهات وWebhooks |
| `server/db/platformRepo.ts` | 1,195 | مستودع مساحات العمل والمستخدمين والأدوار والموافقات وسجل التدقيق المتسلسل |
| `server/db/scraperRepo.ts` | 792 | مستودع قواعد بيانات السحب والمهام والصادرات وفحص الأرقام |
| `server/routes/accountsRoutes.ts` | 1,258 | **63 مسار API** تحت `/api/accounts-hub` |
| `server/routes/growthRoutes.ts` | 1,828 | **52 مسار API** تحت `/api/growth-hub` |
| `server/routes/operationsRoutes.ts` | 1,136 | **89 مسار API** تحت `/api/ops` |
| `server/routes/platformRoutes.ts` | 673 | **23 مسار API** تحت `/api/platform` |
| `server/routes/scraperRoutes.ts` | 485 | **39 مسار API** تحت `/api/scraper-hub` |
| `server/security/platformAuth.ts` | 136 | `scrypt` لكلمات المرور، رموز opaque SHA-256، TOTP RFC 4648، تجزئة سلسلة التدقيق `computeAuditChainHash` |
| `server/telegramService.ts` | 2,904 | تكامل GramJS / MTProto للرسائل والدعوة والسحب والتسخين والانضمام والبوتات |
| `server/telegramAccountsService.ts` | 2,359 | تسجيل QR، استيراد Telethon/Pyrogram/TData/ZIP، تحويل الجلسات، 2FA، الخصوصية، الفاحص الموحد |
| `server/campaignRunner.ts` | 1,286 | مشغّل الحملات الدوري (كل 2 ثانية)، التدوير، duty cycle، التسخين، النسخ الاحتياطي التلقائي |
| `server/scraperJobRunner.ts` | 1,022 | تنفيذ مهام السحب غير المتزامنة، الفلاتر الحية، مزامنة الأهداف، فحص الأرقام الدُفعي |
| `server/accountJanitor.ts` | 332 | منظّف الحسابات (مهام متزامنة مع pause/cancel وتقارير) |
| `server/accountBusyLock.ts` | 87 | قفل تزامن داخل الذاكرة لمنع تعارض العمليات الثقيلة على نفس الحساب |
| `server/automationEvents.ts` | 182 | مركز الأحداث التشغيلية (حفظ تنبيه + webhooks موقّعة + Telegram Bot API) |
| `server/netTools.ts` | 541 | فحص TCP لمراكز DC1–DC5، فحص SOCKS5/HTTP، `validatePublicHost`، فحص أرصدة Captcha |
| `server/smsService.ts` | 285 | تكامل SMS خارجي حقيقي مع `sms-activate` و `5sim` و `vak-sms` |

---

## 5. طبقة المنطق النقي والاختبارات (`src/engine/`)

| الملف | الأسطر | الاختبارات المرتبطة |
|---|---:|---|
| `src/engine/omniLogic.ts` | 995 | `omniLogic.test.ts` (1,112 سطر) |
| `src/engine/accountVaultLogic.ts` | 1,639 | `sectionALogic.test.ts`, `sectionBLogic.test.ts` |
| `src/engine/growthLogic.ts` | 1,823 | `growthLogic.test.ts`, `sectionDLogic.test.ts`, `sectionELogic.test.ts`, `tunableLimits.test.ts` |
| `src/engine/operationsLogic.ts` | 1,214 | `operationsLogic.test.ts` |
| `src/engine/scraperLogic.ts` | 633 | `scraperLogic.test.ts`, `sectionCLogic.test.ts` |
| `src/engine/platformRbacLogic.ts` | 311 | (مغطى جزئياً عبر اختبارات أخرى؛ لا يوجد ملف اختبار مستقل باسمه) |
| `src/engine/proxyPoolLogic.ts` | 353 | (لا يوجد ملف اختبار مستقل باسمه) |
| `src/engine/warmingAndScraperLogic.ts` | 182 | (مغطى جزئياً في `tunableLimits.test.ts` و `omniLogic.test.ts`) |
| `src/data/flagshipFingerprints.ts` | 163 | `flagshipFingerprints.test.ts` (60 سطر) |

**نتيجة الاختبارات الفعلية:** `npx --yes tsx --test src/engine/*.test.ts` → **91 اختباراً / 91 نجاح / 0 فشل** (خلال 2.54 ثانية).

---

## 6. طبقة الواجهة (`src/`)

- **الهيكل العام:** `src/main.tsx` (5)، `src/index.css` (24)، `src/App.tsx` (823)، `src/lib/apiClient.ts` (130)، `src/types/omni.ts` (1,105)، `src/data/navigation.ts` (315).
- **عناصر الهيكل:** `SidebarNav.tsx` (191)، `TopCommandBar.tsx` (178)، `MobileBottomNav.tsx` (58).
- **الوحدات الرئيسية (`src/components/modules/`):** 16 ملفاً رئيسياً تشمل `AccountVaultView`, `AdderEngineView`, `AnalyticsView`, `AudienceLabView`, `BatchJoinerPanel`, `CommandCenterView`, `FingerprintsDbPanel`, `GradualWarmingPanel`, `GrowthBoostView`, `InfrastructureView`, `OperatorAuthModal`, `OutreachInboxView`, `PlatformView`, `ProxyPoolCheckerPanel`, `SmsRegistrationPanel`, `SystemSettingsPanel`, `WarmerAndScraperView`.
- **المجلدات الفرعية:**
  - `accounts/` (9 ملفات): `AccountCardDrawer`, `AccountConverterBotsPanel`, `AccountImportModal`, `AccountJanitorModal`, `AccountLogsSettingsPanel`, `AccountProfileStudioPanel`, `AccountSecurityCheckerPanel`, `AccountsOverviewHeader`, `AccountsTableExplorer`.
  - `growth/` (7 ملفات): `AdderToolsPanels`, `GrowthDashboardPanel`, `GrowthDestinationsAndLinksPanel`, `GrowthDirectInvitePanel`, `GrowthJoinRequestsPanel`, `GrowthResultsAndCompliancePanel`, `LiveCampaignMonitor`, `RotationControlPanel`. (8 ملفات!)
  - `ops/` (10 ملفات): `AnalyticsOperationsPanel`, `BatchCreatorPanel`, `DataQualityPipelinePanel`, `GrowthHubExtensionsPanel`, `HealthPolicyPanel`, `InboxCrmPipelinePanel`, `OutreachCrmExtensionsPanel`, `PlatformIntegrationsPanel`, `ProxyHubExtensionsPanel`, `WorkflowAndAlertsPanel`.
  - `platform/` (4 ملفات): `ApprovalsAndAuditPanel`, `PlatformRbacPanel`, `PlatformUsersPanel`, `WorkspacesPanel`.
  - `scraper/` (7 ملفات): `ScraperCleanerAndExportsPanel`, `ScraperDashboardPanel`, `ScraperDatabasesPanel`, `ScraperImportExportPanel`, `ScraperJobBuilderWizard`, `ScraperJobsQueuePanel`, `ScraperTargetsAndSettingsPanels`.

---

## 7. الخريطة الكاملة للجداول (78 جدولاً فريداً في SQLite)

- **الأساسية (`server/db.ts` — 13 جدولاً):** `settings`, `proxies`, `api_keys`, `bot_tokens`, `accounts`, `leads`, `threads`, `messages`, `tasks`, `logs`, `blacklist`, `daily_stats`, `scheduled_posts`.
- **ترحيلات المنصة والحسابات (`server/db/migrations.ts` — 25 جدولاً):** `account_folders`, `fingerprints_db`, `sms_registration_tasks`, `saved_interactive_posts`, `account_contacts`, `interceptor_rules`, `forwarder_links`, `warming_plan_progress`, `task_reports`, `workspace_settings`, `workspace_daily_stats`, `workspaces`, `platform_users`, `platform_roles`, `workspace_memberships`, `platform_invitations`, `platform_sessions`, `approval_requests`, `rbac_audit_events`, `account_pools`, `account_saved_views`, `account_security_alerts`, `account_check_reports`, `account_profile_templates`, `account_profile_history`.
- **ترحيلات العمليات (`server/db/operationsMigrations.ts` — 25 جدولاً):** `proxy_pools`, `proxy_providers`, `proxy_check_history`, `proxy_metadata`, `account_health_history`, `health_policies`, `data_cleaning_runs`, `data_segments`, `suppression_entries`, `destinations`, `invite_links`, `join_requests`, `message_templates`, `auto_responder_rules`, `channel_reputation`, `workflow_chains`, `crm_thread_meta`, `operational_alerts`, `platform_api_keys`, `webhook_endpoints`, `webhook_deliveries`, `cost_ledger_settings`, `right_to_erasure_log`, `saved_reports`, `external_notification_settings`.
- **ترحيلات السحب (`server/db/scraperMigrations.ts` — 9 جداول):** `scrape_databases`, `scrape_jobs`, `scrape_filter_presets`, `scraper_settings`, `recipient_target_groups`, `recipient_targets`, `phone_check_runs`, `scrape_exports` (تحقق دقيق: 8 جداول! `scraperMigrations.ts` يحوي 9 سطور `CREATE TABLE` لكن أحدها قد يكون مكرراً أو في تعليق — يجب توثيق الفرق في التدقيق البرمجي).
- **ترحيلات النمو (`server/db/growthMigrations.ts` — 7 جداول فعلية):** `growth_settings`, `growth_account_meta`, `growth_target_outcomes`, `growth_audit_log`, `growth_destination_rules`, `growth_method_campaigns`, `campaign_checkpoints`.
