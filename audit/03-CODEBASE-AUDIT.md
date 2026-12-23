# 03 — تدقيق الكود الفعلي والخادم وقاعدة البيانات والأمان (Codebase Audit)

> **نطاق الفحص:** `server.ts`, `server/**/*.ts`, `src/**/*.ts`, `src/**/*.tsx`, قاعدة البيانات SQLite، والاختبارات.

---

## 1. نقاط القوة الهندسية المثبتة في الكود

1. **فصل ممتاز للمنطق النقي:** وجود `src/engine/` مع 8 وحدات منطقية قابلة للاختبار، واجتياز **91/91 اختبار وحدة** فعلياً عبر `npx --yes tsx --test src/engine/*.test.ts`.
2. **عزل حقيقي لمساحات العمل (Multi-Workspace Isolation):** باستخدام `AsyncLocalStorage` (`runWithWorkspaceScope` في `server/db.ts`) وتمرير `workspace_id` في جميع المستودعات (`db.ts`: 73 موضعاً، `operationsRepo.ts`: 114، `scraperRepo.ts`: 40، `growthRepo.ts`: 28، `accountsRepo.ts`: 26).
3. **أمان مصادقة قوي:** كلمات مرور `scrypt` مع ملح عشوائي ومقارنة ثابتة الزمن (`crypto.timingSafeEqual`)، رموز جلسات 32 بايت مجزأة بـ `SHA-256`، مصادقة ثنائية `TOTP` وفق RFC 4648، وسجل تدقيق متسلسل بالتجزئة (`computeAuditChainHash`).
4. **تشفير اختياري سليم للبيانات والنسخ الاحتياطية:** `AES-256-GCM` مع IV 12 بايت و AuthTag.
5. **تعقيم تصدير CSV ضد حقن الصيغ (CSV Formula Injection):** عبر `sanitizeCsvCell` في `src/engine/omniLogic.ts` و `csvEscapeCell` داخل `buildCsvDocument` في `src/engine/operationsLogic.ts:1154-1169`.
6. **تزامن منضبط للحسابات:** `server/accountBusyLock.ts` يمنع تشغيل عمليتين ثقيلتين متوازيتين على نفس الحساب.
7. **انعدام استخدام `innerHTML`/`dangerouslySetInnerHTML`/`eval`/`new Function`/`child_process`** في الكود المفحوص.
8. **بناء وتدقيق أنواع نظيفان:** `vite build` و `tsc --noEmit` ينجحان بصفر أخطاء.

---

## 2. الأخطاء الأمنية والبرمجية المؤكدة (مرتبة حسب الخطورة)

### 🔴 خطورة حرجة (CRITICAL)

| المعرف | المشكلة | الدليل في الكود | الأثر |
|---|---|---|---|
| `SEC-01` | **ثغرة SSRF مؤكدة في خطافات الويب (Webhooks)** | `server/routes/operationsRoutes.ts:893` و `server/automationEvents.ts:109` يستدعيان `await validatePublicHost(parsed.hostname)` **دون فحص القيمة المرجعة `{ safe, reason }`!** كما أن مسار الاختبار `POST /api/ops/platform/webhooks/:id/test` (`operationsRoutes.ts:900`) لا يستدعي `validatePublicHost` أصلاً! | يمكن تسجيل واستدعاء عناوين داخلية مثل `http://127.0.0.1:3000` أو `http://169.254.169.254/...` عبر إنشاء Webhook واختباره أو إثارة حدث تشغيلي. |
| `SEC-02` | **تجاوز نطاق مفاتيح API (`requiredScope` Bypass)** | `server.ts:219-227`: أي مسار لا يبدأ بـ `/leads`, `/campaigns`, `/inbox`, `/proxies`, `/logs` أو لا يحتوي `/diagnostics` يُعامَل تلقائياً كنطاق `'read:state'`! | مفتاح API يحمل صلاحية قراءة فقط (`read:state`) يمكنه تنفيذ عمليات خطرة مثل `DELETE /api/accounts/:id` أو `POST /api/growth-hub/campaigns/launch` أو `POST /api/platform/api-keys` (تبعاً لفحص RBAC الداخلي). |
| `SEC-03` | **بث SSE `/api/events` غير محمي بالمصادقة** | `server.ts:248`: `isPublicAuthRoute` يتضمن `req.path === '/events'` حتى عندما تكون بوابة الدخول `authRequired` مفعّلة. | أي عميل غير مصادق يمكنه الاستماع الفوري لأحداث النظام وتقدم المهام والحملات ومعرفات العمليات. |
| `SEC-04` | **تخزين الأسرار بنص واضح عند غياب `OMNI_ENCRYPTION_KEY` مع رسالة واجهة مضللة** | `server/db.ts:151-158`: `sealSecret()` يعيد النص الأصلي كما هو عند غياب المفتاح. وفي الواجهة (`PlatformIntegrationsPanel` / `operationsRoutes.ts:1073`) يُعرَض `افتراضي محلي` بدلاً من تحذير صريح بأن التخزين غير مشفّر! | خطر كشف جلسات تيليغرام (`session_string`) وكلمات مرور 2FA وتوكنات البوتات وكلمات مرور البروكسيات داخل ملف `data/omni_suite.db` عند تسرب القرص. |

### 🟠 خطورة عالية (HIGH)

| المعرف | المشكلة | الدليل في الكود | الأثر |
|---|---|---|---|
| `SEC-05` | **غياب فحوص `enforceSensitivePermission` / `requireAdminOrOwner` عن مسارات حساسة متعددة** | • `server/routes/scraperRoutes.ts:334` (`POST /wipe-all` يكتفي بـ `confirmText === 'DELETE_ALL'`).<br>• `server/routes/operationsRoutes.ts:862-952` (إنشاء/إلغاء مفاتيح API وإدارة Webhooks)، `1111` (إعدادات إشعارات البوت)، `1129` (تقليم السجلات).<br>• `server/routes/accountsRoutes.ts`: تعديل/إزالة `2FA`، إنهاء الجلسات الأخرى، `reauth`، تعديل الخصوصية الجماعي. | أي مشغّل مسجّل دخولاً بصلاحيات محدود (مثل Viewer/Operator) يمكنه تنفيذ إجراءات إدارية أو تخريبية (Broken Function Level Authorization — BFLA). |
| `SEC-06` | **ثغرات `isPrivateOrLoopbackIp` ونقص DNS Pinning** | `server/netTools.ts:11-36`: لا يحظر نطاق `100.64.0.0/10` (CGNAT) ولا `192.0.0.0/24` ولا `198.18.0.0/15`، ولا ينظّف أقواس IPv6 (`[::1]` الراجعة من `URL.hostname`)، ولا يستخدم DNS Pinning لمنع هجوم DNS Rebinding بين التحقق والاتصال الفعلي. | إمكانية الالتفاف حول فلتر SSRF حتى بعد إصلاح `SEC-01`. |
| `PERF-01` | **استهلاك ذاكرة مرتفع عند الخمول (Idle RSS)** | لقطة القياس الحية في المتصفح: **408MB–571MB RSS** مع `0` حسابات متصلة! | قد يضغط على حدود الحاويات الصغيرة عند تشغيل عشرات جلسات MTProto المتزامنة. |
| `DB-01` | **إعدادات `node:sqlite` ناقصة للإنتاج (`busy_timeout` و `foreign_keys` و `synchronous`)** | `server/db.ts:207`: ينفذ `PRAGMA journal_mode = WAL;` فقط دون `PRAGMA busy_timeout = 5000;` أو `PRAGMA synchronous = NORMAL;` أو `PRAGMA foreign_keys = ON;`. | احتمالية حدوث `SQLITE_BUSY` أو تراكم WAL عند الكتابة المتزامنة من المجدولات وطلبات API. |

### 🟡 خطورة متوسطة (MEDIUM)

| المعرف | المشكلة | الدليل في الكود | الأثر |
|---|---|---|---|
| `ARCH-01` | **ملفات متضخمة جداً (Monolithic God Files)** | `telegramService.ts` (2,904)، `server.ts` (2,896)، `db.ts` (2,456)، `telegramAccountsService.ts` (2,359)، `AccountsTableExplorer.tsx` (1,985)، `growthLogic.ts` (1,823). | صعوبة الصيانة وارتفاع احتمال الأخطاء الجانبية عند التعديل. |
| `ARCH-02` | **استخدام `Date.now() + Math.random()` لتوليد معرفات حساسة** | `server/db/platformRepo.ts:173,398,549,604,697,1016,1078` (جلسات، دعوات، مستخدمون، موافقات، تدقيق). | رغم أن التوكنات السرية تستخدم `crypto.randomBytes(32)`، يُفضَّل توحيد المعرفات بـ `crypto.randomUUID()`. |
| `OPS-01` | **النسخ الاحتياطي التلقائي المجدول داخل `campaignRunner.ts` يسجل رسالة فقط دون حفظ لقطة فعلية!** | `server/campaignRunner.ts:1265-1275`: يستدعي `opsRepo.markAutoBackupTimestamp(...)` و `appendLogEntry(...)` فقط دون تصدير أو كتابة نسخة فعلية على القرص! | **ميزة ظاهرية جزئياً (Partial/Misleading Implementation)** توهم المشغّل بأن نسخة احتياطية قد أُنشئت فعلياً. |
| `BUG-01` | **مقارنة أسطر `CREATE TABLE` في `scraperMigrations.ts`** | يحتوي الملف على 9 تطابقات لـ `CREATE TABLE` لـ 8 جداول فريدة (السطر 152 تعليق يشير إلى `CREATE TABLE IF NOT EXISTS`). | لا يمثل خطأً تشغيلياً، لكن يجب الانتباه إليه في أدوات فحص المخططات الآلية. |
| `DEP-01` | **وجود `bun.lock` إلى جانب اعتماد `npm`** | ملف `bun.lock` موجود في جذر المشروع رغم أن بيئة التشغيل Node.js / npm. | تضارب محتمل في أدوات التثبيت التلقائية (لم يُحذف التزاماً بقيود التدقيق). |
| `TEST-01` | **ملفات منطق حيوية بلا اختبارات وحدة مستقلة مخصصة** | `platformRbacLogic.ts` و `proxyPoolLogic.ts` ليس لهما ملفات `*.test.ts` خاصة بهما. | ضعف التغطية الانحدارية للصلاحيات والبروكسيات مقارنةً بالوحدات الأخرى. |
| `ENV-01` | **عدم تفعيل حدود معدل طلبات (Rate Limiting) عامة** | يوجد تحديد معدل IP لمسار تسجيل الدخول فقط (`loginIpAttempts` في الذاكرة داخل `platformRoutes.ts`) دون تحديد لمسارات API المكلفة (AI، تصدير، فحص بروكسي، SMS). | عرضة للاستنزاف أو الإرهاق على مستوى التطبيق. |

---

## 3. الملاحظات على الواجهة والكود الأمامي

- **تكرار عرض لوحة التكاملات:** `src/components/modules/PlatformView.tsx:174` يعرض `<PlatformIntegrationsPanel />` أسفل جميع تبويبات `15.1–15.4`، بينما `src/App.tsx:790` يعرضه أيضاً في `15.6`.
- **تضارب ترقيم التبويبات الداخلية:** مفصل بالكامل في `04-UI-INTERACTION-INVENTORY.md`.
- **تكرار تبويب `group-cloner`:** متاح كـ `11.1 استنساخ المجموعات` وكتَبويب غير مرقم داخل الوحدة `7` (`AdderEngineView.tsx:123`).
- **الحالة في المتصفح:** تخزين محلي محدود وممتاز (`WORKSPACE_STORAGE_KEY` فقط في `src/lib/apiClient.ts`) مع اعتماد كامل على SQLite كمصدر حقيقة.
- **غياب Error Boundaries في React:** لم يُعثر على مكون `componentDidCatch` / Error Boundary لعزل أي استثناء عرض داخل إحدى الوحدات الـ 15 عن بقية التطبيق.
