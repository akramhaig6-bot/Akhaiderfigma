# 11 — مصفوفة التغطية والتتبع (Coverage & Traceability)

> **تنبيه الصدق والشفافية الهندسية:** وفق بند 14 و17 من التوجيه الرئيسي، لا تُعتبر العناصر غير المفحوصة حياً أو عبر خدمات خارجية مكتملة التحقق. يُسجَّل هنا بدقة ما تم التحقق منه فعلياً وما بقي قيد الاستكمال.

---

## 1. نسب التغطية المُتحقق منها فعلياً

| بُعد التدقيق | الإجمالي | المفحوص فعلياً | النسبة | الملاحظات |
|---|---:|---:|---:|---|
| **جرد الملفات والهيكل** | كل ملفات المشروع | 100% | **100%** | 130,400 سطر، 25 ملف خادم، 51 مكون واجهة، 8 وحدات منطق + 11 ملف اختبار |
| **قراءة الوثائق المرجعية** | 2 مصدر (MD + PDF 6 صفحات) | رؤوس `00-FUNCTIONAL-SCOPE.md` بالكامل + كل صفحات PDF الست | **100% هيكلياً / ~60% نصياً تفصيلياً** | لم تُقرأ الأسطر الداخلية كافةً من الـ 2,391 سطراً سطراً بسطر بعد |
| **جرد نقاط API** | 373 مساراً | 100% جرداً / تدقيق معمق لأهم المسارات الأمنية | **100% جرداً** | `server.ts`(107), `accounts`(63), `growth`(52), `ops`(89), `platform`(23), `scraper`(39) |
| **جرد جداول SQLite** | 78 جدولاً فريداً | 100% جرداً | **100%** | عبر 5 ملفات ترحيل |
| **اختبارات المنطق النقي** | 11 ملف اختبار | 11 / 11 (91 اختباراً) | **100% ناجح** | `platformRbacLogic.ts` و `proxyPoolLogic.ts` بحاجة لاختبارات مستقلة |
| **فحص الواجهة الحية بالمتصفح** | 15 وحدة رئيسية | 4 وحدات (1، 7، 12، 15) + الجوال | **26.7%** | المتبقي للفحص الحي: الوحدات `2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14` |
| **التكاملات الخارجية الحقيقية (MTProto / SMS / Captcha / Bot API)** | — | TCP DC1–DC5 فقط | **جزئي (`NOT_VERIFIABLE`)** | يلزم حسابات اختبار ومفاتيح مزودين خارجية |

---

## 2. مصفوفة التتبع (الوحدة → الكود → API → الجداول → الحالة)

| الوحدة | الوثيقة (`00-FUNCTIONAL-SCOPE.md`) | مكونات الواجهة الرئيسية | مسار API | الجداول الرئيسية | حالة التحقق |
|---|---|---|---|---|---|
| **1. مركز الحسابات** | `# وحدة الحسابات` (19) | `AccountVaultView` + `accounts/*` + `FingerprintsDbPanel` + `SmsRegistrationPanel` | `/api/accounts-hub/*` (63) + `/api/accounts/*` + `/api/sms/*` + `/api/fingerprints/*` | `accounts`, `account_folders`, `account_pools`, `account_contacts`, `account_security_alerts`, `account_profile_*`, `fingerprints_db`, `sms_registration_tasks`, `api_keys`, `bot_tokens` | **فحص حي ✅ + كود + ثغرات `SEC-04/05`** |
| **2. البروكسيات والشبكة** | `# مركز البروكسيات` (171) | `InfrastructureView('proxies')`, `ProxyPoolCheckerPanel`, `ProxyHubExtensionsPanel` | `/api/proxies/*` + `/api/ops/proxies/*` | `proxies`, `proxy_pools`, `proxy_providers`, `proxy_check_history`, `proxy_metadata` | جرد كود ✅ / فحص حي معلّق |
| **3. التسخين والجاهزية** | `# محرك التسخين` (281) | `WarmerAndScraperView('warmer')`, `GradualWarmingPanel` | `/api/warmer/*` | `warming_plan_progress` | جرد كود ✅ / فحص حي معلّق |
| **4. الصحة والحماية** | `# الصحة والحماية` (410) | `AccountVaultView('spambot')`, `CommandCenterView('health-map')`, `InfrastructureView('blacklist')`, `HealthPolicyPanel` | `/api/accounts/:id/spambot*`, `/api/blacklist*`, `/api/ops/health/*` | `blacklist`, `health_policies`, `account_health_history` | جرد كود ✅ / فحص حي معلّق |
| **5. محرك السحب** | `# جمع البيانات وجودتها` (704) | `WarmerAndScraperView('scraper')`, `scraper/*`, `BatchJoinerPanel` | `/api/scraper-hub/*` (39) + `/api/scraper/*` | `scrape_databases`, `scrape_jobs`, `scrape_filter_presets`, `scraper_settings`, `recipient_*`, `phone_check_runs`, `scrape_exports` | جرد كود ✅ + `SEC-05` (`wipe-all`) / فحص حي معلّق |
| **6. مختبر الجمهور** | `# جودة البيانات` (863) | `AudienceLabView`, `DataQualityPipelinePanel` | `/api/leads/*`, `/api/ai/lead-score`, `/api/ops/data/*` | `leads`, `data_cleaning_runs`, `data_segments`, `suppression_entries`, `right_to_erasure_log` | جرد كود ✅ + `CONFLICTING` (ترقيم `5.x`) / فحص حي معلّق |
| **7. النمو والدعوة** | `# النمو والدعوة` (1023) + **PDF 6 صفحات** | `AdderEngineView`, `growth/*`, `GrowthHubExtensionsPanel` | `/api/growth-hub/*` (52) + `/api/ops/growth/*` | `growth_*` (7)، `destinations`, `invite_links`, `join_requests`, `campaign_checkpoints` | **فحص حي ✅** + تكرار `group-cloner` |
| **8. المراسلة والاستقطاب** | `# المراسلة` (1183) | `OutreachInboxView`, `OutreachCrmExtensionsPanel` | `/api/campaigns/start`, `/api/ops/messaging/*`, `/api/ai/spintax` | `message_templates`, `auto_responder_rules`, `tasks` | جرد كود ✅ + `CONFLICTING` (ترقيم `7.x`) / فحص حي معلّق |
| **9. النشر المجدول** | `# النشر` (1375) | `GrowthBoostView`, `InfrastructureView('scheduler')` | `/api/growth/scheduled-posts*`, `/api/ops/publishing/*` | `scheduled_posts`, `forwarder_links`, `interceptor_rules`, `saved_interactive_posts` | جرد كود ✅ + `CONFLICTING` (ترقيم `8.x`) / فحص حي معلّق |
| **10. التفاعل والاستطلاعات** | `# التفاعل` (1537) | `GrowthBoostView('poll-voter')` | `/api/growth/vote-poll`, `/api/growth/react-post`, `/api/growth/neurocomment`, `/api/ops/engagement/*` | `channel_reputation`, `saved_interactive_posts` | جرد كود ✅ + نقص تغطية عن الوثيقة |
| **11. أدوات الإنشاء** | `# أدوات الإنشاء` (1683) | `AdderEngineView('group-cloner')`, `AccountVaultView('converter')`, `BatchCreatorPanel` | `/api/adder/clone-group`, `/api/accounts-hub/convert-batch`, `/api/ops/creation/batch-create` | `accounts`, `task_reports` | جرد كود ✅ / فحص حي معلّق |
| **12. منسّق الحملات** | `# منسّق الحملات` (542) | `CommandCenterView`, `WorkflowAndAlertsPanel` | `/api/state`, `/api/telemetry`, `/api/tasks/*`, `/api/ops/workflows*`, `/api/ops/alerts*` | `tasks`, `logs`, `daily_stats`, `workflow_chains`, `operational_alerts` | **فحص حي ✅** + `CONFLICTING` (ترقيم `1.x`) |
| **13. صندوق الوارد** | `# صندوق الوارد الموحّد` (1853) | `OutreachInboxView('unified-inbox')`, `InboxCrmPipelinePanel` | `/api/inbox/*`, `/api/ai/inbox-reply`, `/api/ops/inbox/*` | `threads`, `messages`, `crm_thread_meta` | جرد كود ✅ + `CONFLICTING` (ترقيم `7.3`) / فحص حي معلّق |
| **14. التحليلات والتقارير** | `# التحليلات والسجلات` (2036) | `AnalyticsView`, `AnalyticsOperationsPanel` | `/api/ops/analytics/*` | `daily_stats`, `workspace_daily_stats`, `cost_ledger_settings`, `saved_reports` | جرد كود ✅ + `CONFLICTING` (ترقيم `9.x`) / فحص حي معلّق |
| **15. المنصة والنظام** | `# المنصة` (2217) | `PlatformView`, `platform/*`, `InfrastructureView`, `SystemSettingsPanel`, `PlatformIntegrationsPanel` | `/api/platform/*` (23) + `/api/ops/platform/*` + `/api/system/*` + `/api/backup/*` | `workspaces`, `platform_*` (7), `approval_requests`, `rbac_audit_events`, `webhook_*`, `external_notification_settings` | **فحص حي Desktop+Mobile ✅** + `SEC-01/02/03/04/05` + `OPS-01` + تكرار لوحة |

---

## 3. سجل الاستئناف (Checkpoint for Continuation)

- **آخر عنصر تم فحصه حياً بالمتصفح:** الوحدة `15. إدارة المنصة والنظام` (Desktop `1440×900` + Mobile `390×844`).
- **العناصر المتبقية للفحص الحي التفاعلي الكامل:** الوحدات `2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14` + فحص نوافذ Modal/Drawer (بطاقة الحساب 8 تبويبات، معالج السحب 6 خطوات، نافذة الاستيراد).
- **معلَّق للتحقق الميداني:** كل استدعاءات MTProto / SMS / Captcha / Telegram Bot API (`NOT_VERIFIABLE` حالياً).
