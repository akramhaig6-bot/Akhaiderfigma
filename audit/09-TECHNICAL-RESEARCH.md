# 09 — البحث التقني المعمّق وأفضل الممارسات (Technical Research)

> جرى البحث فعلياً عبر الويب في 2026-12-20 مع توثيق المصادر والروابط المرجعية ومطابقتها مع الكود الفعلي للمشروع.

---

## 1. منع SSRF و DNS Rebinding في خطافات الويب (Webhooks)

- **المشكلة في المشروع:** `server/routes/operationsRoutes.ts:893` و `server/automationEvents.ts:109` لا يفحصان نتيجة `validatePublicHost(...)`؛ مسار `/test` لا يستدعيها أصلاً؛ `netTools.ts` لا يحظر `100.64.0.0/10` ولا ينظّف أقواس `[::1]` ولا يربط الاتصال بالـ IP المحلول.
- **المصدر والرابط:** OWASP Server-Side Request Forgery Prevention Cheat Sheet — [https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQGyufMszA2oRX18u0ENF7ikhr8MebaqhGKEKw8PSdM3XHIbQlv4PRjPtjIT3-nTld4dJPo9JWgifdXuOV3MWAyaZk3OHeVc_b7Sna-gp0uOX91clnAgRXYYKxPgy9olozXRyTq_UjvAgGN52WNE5PYv7llwZwYraIFkJzyegYIIxhHmvyr_KQ==)
- **الممارسة الموصى بها:** (1) حظر جميع نطاقات RFC1918 + Loopback + Link-Local/Cloud Metadata (`169.254.169.254`) + CGNAT (`100.64.0.0/10`) + IPv6 الخاصة؛ (2) **DNS Pinning** عبر custom lookup/connect hook بحيث يُستخدم نفس الـ IP الذي تم التحقق منه لمنع TOCTOU DNS Rebinding مع الحفاظ على `Host` و TLS SNI؛ (3) تعطيل إعادة التوجيه التلقائي (موجود حالياً عبر `redirect: 'manual'` ✅) أو إعادة التحقق لكل قفزة.
- **الأولوية:** **حرجة (P0)**.
- **المخاطر:** منخفضة (تحقق فقط من صلاحية المضيف؛ قد يتأثر مستخدم يختبر Webhook محلي في التطوير إن لم يُتح علم صريح غير افتراضي).
- **طريقة الاختبار:** اختبارات وحدة لـ `isPrivateOrLoopbackIp` + اختبار تكامل يعيد `400` لـ `127.0.0.1`, `169.254.169.254`, `[::1]`, `100.64.0.1`.

---

## 2. أمان REST API: Default-Deny API Key Scoping, BFLA, & SSE Authentication

- **المشكلة في المشروع:**
  1. `server.ts:219-227`: الافتراضي لنطاق مفاتيح API هو `'read:state'` مما يفتح مسارات خطرة غير مدرجة بالبادئات الـ 5.
  2. `server.ts:248`: `/api/events` (SSE) متاح دون مصادقة حتى عند تفعيل بوابة الدخول.
  3. نقص `enforceSensitivePermission` / `requireAdminOrOwner` على مسارات حساسة (`wipe-all`, `webhooks`, `api-keys`, `2FA`, `notifications`, `retention`).
- **المصدر والرابط:**
  - OWASP REST Security Cheat Sheet — [https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHYOMI0Phv8r30KGsTSXAAk7PpNHbUXSvJq3MSg3f8cG0czVdFxJSsJEOCluEptjNfsKVpIAlclieUbmW16SZ6YsddqDSE3SRwKlTXHdgY0304KfHzl8lfGBANNqLIWBr7e_G8IZfQFD8bDG9qvms9gSphEsPd14H2jqCW9DIx2CVPm9w==)
  - OWASP API Security Top 10 (BFLA) — [https://owasp.org/API-Security/](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFiAZxXBXMPlupkbTIOTaZXB2WeqqO3nzbxIsYNQ3l-7NwCpY6oKgMh2NLiFRhMcf6tqAY7DJKdbt8kH8aLVaTu09Ck35o03o0VY-nVy499x7LPMXmh)
- **الممارسة الموصى بها:**
  1. **Default-Deny** لنطاقات مفاتيح API: ربط كل مسار وطريقة HTTP بنطاق صريح ورفض أي مسار غير معرّف بـ `403`.
  2. **تذكرة SSE قصيرة العمر (Short-lived One-time Ticket):** نقطة `POST /api/events/ticket` مصادَقة تُرجع تذكرة عشوائية صالحة 15–30 ثانية لاستعمالها مرة واحدة في `EventSource('/api/events?ticket=...')` وتجنّب وضع التوكن الدائم في Query String.
  3. فرض تحقق RBAC على كل مسار تغييري أو حساس على الخادم (لا يُكتفى بإخفاء الزر في الواجهة).
- **الأولوية:** **حرجة (P0)**.
- **طريقة الاختبار:** اختبار مصفوفة صلاحيات آلي يتحقق أن مفتاح `read:state` يتلقى `403` على كل مسار كتابة/حذف، وأن `/api/events` يرفض الاتصال دون تذكرة صالحة عند `authRequired = true`.

---

## 3. التشفير عند السكون (AES-256-GCM & Key Derivation)

- **المشكلة في المشروع:** `server/db.ts:151-158` يكتب نصاً واضحاً بصمت عند غياب `OMNI_ENCRYPTION_KEY` بينما الواجهة تعرض `افتراضي محلي`.
- **المصدر والرابط:** OWASP Cryptographic Storage Cheat Sheet — [https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEaCMThjEJ8ItGFdq4fORxj5W2QXa0U6y_yNNnzC54Jy9qfpVu2HKLSEbeLaN1MbezBi1i6ilZtsPWgVQD9TbBN8IoGHrmaOXp3rxzJYxasVmOgd7iIvZ0jV50fCPt2ycov1X2xcBZ_A-VbitBCeR6EAlNVbIC_oi-PvaYaownbjKUDQHQUKTf4v5E) و [OWASP Password Storage Cheat Sheet](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQG0pRDcQKMC7e7cWKqT5F62wNwXtaJfWNwpH7fb2r3lijskdZRmYbYXeKEHub35fR6y0Z-q2SXYPvh1c53DnY4k3cdnv_AMCPVXps2GaYaCOWWykveIpbfxh2QwPrD55v8AfM3xV6VVj0uvDSwHwQYTeSzcZuKRpBewiSgffG0MgOBKC0OSgw==)
- **الممارسة الموصى بها:** AES-256-GCM (IV فريد 96-bit لكل عملية تشفير + AuthTag — مطبّق فعلياً ✅)، استخدام `scrypt` ($N = 2^{17}$ أو ما يناسب الذاكرة، `r=8`, `p=1`, salt ≥ 16 bytes) أو `Argon2id` لاشتقاق المفاتيح من عبارات المرور، وعدم الوقوع في النص الواضح بصمت في الإنتاج (إظهار تحذير حرج + أداة ترحيل/تشفير السجلات القديمة فور تفعيل المفتاح).
- **الأولوية:** **عالية (P0/P1)**.
- **طريقة الاختبار:** اختبار حالة غياب المفتاح (عرض حالة `غير مشفّر` بدلاً من `افتراضي محلي`) واختبار ترحيل سجل قديم غير مشفّر إلى صيغة `enc:v1:...`.

---

## 4. تشغيل `node:sqlite` (`DatabaseSync`) ووضع WAL في الإنتاج

- **المشكلة في المشروع:** `server/db.ts:207` يضبط `PRAGMA journal_mode = WAL;` فقط دون `busy_timeout`, `synchronous`, `foreign_keys`, أو مراقبة حجم WAL، والنسخ التلقائي في `campaignRunner.ts:1265` لا يكتب نسخة احتياطية فعلية.
- **المصدر والرابط:** SQLite WAL Documentation — [https://www.sqlite.org/wal.html](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQEmQk60YiEahaZHob32N35vcn2TKk95UXKe_YhMrwCJupe-LpdcUmhZfl6p-1KRG0YAg13m4O-0wQ6eiFAuhkskSgn-_5U2Z7v5ARvX5c5mYc8X8qyI) و مرجع `node:sqlite` الإنتاجي — [https://micrologics.org](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQFzOzefRm_SAXtWnrwtN19BkTrtoaIvk5KnKbjn8-RACR2XmJeNqpIPXiznPD0PhrSNT-yGQayL_MNpOWMGBkSFp9XjNqaA4aPwlVI0ANo0M2PpG6ZT1yzgOMZCrEORqqWRe0Tf3P7U1xEBdfldruo3wAATIEsWwXLBQJs238FEt23BFdR4niGrAnQvAJf9ERbc0Fi_bk_ViNJzwq15MVkEZT-jKuejSjQ8zjpVIIhK_YEw)
- **الممارسة الموصى بها:** ضبط `PRAGMA busy_timeout = 5000;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA foreign_keys = ON;`, `PRAGMA cache_size = -64000;`, تنفيذ `PRAGMA wal_checkpoint(TRUNCATE)` بعد الدفعات الكبيرة، واستخدام SQLite Online Backup API (`backup()` المتوفرة فعلياً في `node:sqlite` كما تحققنا!) بدلاً من نسخ الملفات الخام أو الاكتفاء بتسجيل سطر في Log.
- **الأولوية:** **عالية (P1)**.
- **طريقة الاختبار:** اختبار فتح قاعدة البيانات وفحص نتائج PRAGMAs، واختبار أن النسخ التلقائي ينتج ملف `.db` سليماً يمكن فتحه وقراءة جداوله.

---

## 5. معالجة أخطاء MTProto (`FLOOD_WAIT_X`, `FLOOD_PREMIUM_WAIT_X`, `SLOWMODE_WAIT_X`)

- **المصدر والرابط:** Telegram Official MTProto Errors — [https://core.telegram.org/api/errors](https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQHtRK_HAQ7Cj9NR3OWCusUTSxSVQDgSzWckr62eWD5XPYGw50lOUYmozjSRgAS0AkOOg-5yZ1ALx7oDn6Hg7snH9Nv5x9rYRnjwT0QKcnI62cHkWWGDTI_oI-E=)
- **الوضع الحالي في المشروع:** يمتلك معالجة متقدمة فعلياً (`parseTelegramInviteError` + تأخير تكيّفي +30% + سقف 3.0x + عزل 24–72 ساعة لـ PeerFlood).
- **فرصة التحسين:** التمييز الدقيق بين `FLOOD_WAIT_X` (حسابي/إجرائي)، و`FLOOD_PREMIUM_WAIT_X` (قابل للتخفيف بترقية Premium)، و`SLOWMODE_WAIT_X` (خاص بالوجهة/المجموعة فقط ولا يجب أن يخفض درجة صحة الحساب!).
- **الأولوية:** **متوسطة (P2)**.
