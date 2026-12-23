# 05 — تحليل الفجوات الوظيفية والمقارنة الثلاثية (Functional Gap Analysis)

> **التصنيفات المعتمدة:** `IMPLEMENTED_AND_VERIFIED` · `IMPLEMENTED_BUT_INCOMPLETE` · `IMPLEMENTED_BUT_BROKEN` · `DOCUMENTED_NOT_IMPLEMENTED` · `IMPLEMENTED_NOT_DOCUMENTED` · `UI_ONLY_NO_REAL_LOGIC` · `DUPLICATED` · `CONFLICTING` · `MISSING` · `NOT_VERIFIABLE`

---

## 1. ملخص التصنيفات عبر النظام

| التصنيف | أبرز العناصر | ملاحظة |
|---|---|---|
| `IMPLEMENTED_AND_VERIFIED` | مركز القيادة (12.1)، فحص DC1–DC5، تهيئة SQLite، واجهات الوحدة 1 و7 و15، الـ 91 اختبار منطق، CSV Formula Sanitization، عزل المساحات في 5 مستودعات | تم التحقق عبر الاختبارات الآلية والبناء والفحص الحي |
| `IMPLEMENTED_BUT_INCOMPLETE` | **النسخ الاحتياطي التلقائي الدوري** (`campaignRunner.ts:1265`)، **الفحص الدوري للوثائق في الوحدة 2 و3 و10**، **تحديد معدل الطلبات (Rate Limiting)**، **Error Boundaries** | النسخ التلقائي يسجل رسالة وطابعاً زمنياً فقط دون توليد ملف نسخة احتياطية فعلي! |
| `IMPLEMENTED_BUT_BROKEN` | **حماية SSRF في Webhooks** (`operationsRoutes.ts:893`, `automationEvents.ts:109`)، **فحص `requiredScope` لمفاتيح API** (`server.ts:219`)، **مصادقة SSE `/api/events`** (`server.ts:248`)، **التسمية المضللة لحالة مفتاح التشفير** (`افتراضي محلي`) | أخطاء حقيقية مؤكدة بالدليل البرمجي |
| `IMPLEMENTED_NOT_DOCUMENTED` | Benchmark Matrix، Account Janitor، Flagship Fingerprints، SMS 3-provider integration، Captcha balance checker، Audit hash chain، Agent Safety Modes، `.akbackup.json`، `direct-invite-ephemeral` | ميزات عالية القيمة يجب الحفاظ عليها وتوثيقها رسمياً |
| `DUPLICATED` | `PlatformIntegrationsPanel` (معروضة في `15.1–15.4` و `15.6`)، تبويب `استنساخ المجموعة` (في `7` و `11.1`)، ملف `00-FUNCTIONAL-SCOPE.md` (نسختان متطابقتان) | تحتاج إلى تنظيم عرض فقط دون حذف أي وظيفة |
| `CONFLICTING` | ترقيم التبويبات الداخلية في 6 وحدات (`6→5.x`, `8→7.x`, `9→8.x`, `10→8.2`, `12→1.x`, `13→7.3`, `14→9.x`) | ناتج عن إعادة ترقيم القائمة الجانبية إلى 15 وحدة دون تحديث العناوين الداخلية |
| `DOCUMENTED_NOT_IMPLEMENTED` | أنظمة الفوترة/الخطط التجارية والاشتراكات (مُؤجلة عمداً لصالح وضع `private_unlimited` وفق الواجهة)، وبعض التفاصيل العميقة في قسم التفاعل (10) مثل محادثات AI المتعددة داخل المجموعات ومشاهدة الستوري التلقائية | يتطلب تأكيد الأولوية من صاحب المشروع |
| `MISSING` | `README.md` تشغيلي، اختبارات مستقلة لـ `platformRbacLogic.ts` و `proxyPoolLogic.ts`، اختبارات تكامل API، إلزام `OMNI_ENCRYPTION_KEY` أو تحذير حرج في الإنتاج، DNS Pinning | فجوات هندسية وتشغيلية واضحة |
| `NOT_VERIFIABLE` | العمليات الحقيقية عبر **GramJS MTProto** (تسجيل الدخول، السحب، الإضافة، 2FA، SpamBot، الاستطلاعات)، **تكاملات SMS/Captcha الحقيقية**، و **Telegram Bot API** | غير قابلة للتحقق الكامل في هذه البيئة لعدم توفر حسابات تيليغرام أو مفاتيح مزودين خارجية |

---

## 2. مصفوفة المقارنة التفصيلية لأهم العناصر

| المعرف | العنصر | موقعه في الوثيقة | موقعه في الكود | موقعه في الواجهة | الحالة | الدليل / النقص / التوصية |
|---|---|---|---|---|---|---|
| `GAP-01` | حماية SSRF للـ Webhooks | قسم المنصة (المعمارية الأمنية) | `operationsRoutes.ts:893`, `automationEvents.ts:109`, `netTools.ts:37` | `15.6` → Webhooks | `IMPLEMENTED_BUT_BROKEN` | الدالة تُرجع `{ safe }` لكن لا يُفحص الناتج! يجب رمي خطأ عند `!safe` وفحصه أيضاً في `/test` وإضافة DNS Pinning. |
| `GAP-02` | نطاقات مفاتيح API | قسم المنصة (الواجهات البرمجية) | `server.ts:219-227` | `15.6` → API Keys | `IMPLEMENTED_BUT_BROKEN` | الافتراضي `'read:state'` يسمح بالوصول إلى مسارات غير مشمولة بالبادئات الـ 5. المطلوب: Default-Deny! |
| `GAP-03` | مصادقة بث SSE | قسم المنصة (المعمارية الأمنية) | `server.ts:248`, `server.ts:388` | اتصال خلفي في `App.tsx` | `IMPLEMENTED_BUT_BROKEN` | `/api/events` عام دائماً حتى عند تفعيل بوابة الدخول. المطلوب: تذكرة مؤقتة قصيرة العمر (One-time SSE Ticket). |
| `GAP-04` | التشفير عند السكون (At-Rest) | قسم المنصة (الأمان) | `server/db.ts:146-160`, `operationsRoutes.ts:1073` | `15` → شارة مفتاح التشفير | `IMPLEMENTED_BUT_BROKEN` | يعيد نصاً واضحاً عند غياب المفتاح بينما الواجهة تكتب `افتراضي محلي`! يجب تغيير الشارة إلى `غير مشفّر — خطر!` مع خيار الترحيل التلقائي عند ضبط المفتاح. |
| `GAP-05` | فحص الصلاحيات BFLA | قسم المنصة (الأدوار والصلاحيات) | `scraperRoutes.ts:334`, `operationsRoutes.ts:862+`, `accountsRoutes.ts:197+` | وحدات `1`, `5`, `15` | `IMPLEMENTED_BUT_INCOMPLETE` | إضافة `enforceSensitivePermission` / `requireAdminOrOwner` لكافة مسارات المسح والمفاتيح وWebhooks وإعدادات النظام و2FA. |
| `GAP-06` | النسخ الاحتياطي التلقائي المجدول | قسم المنصة (النسخ والاستعادة) | `server/campaignRunner.ts:1265-1275` | `15.6` → الأتمتة الدورية | `IMPLEMENTED_BUT_INCOMPLETE` | يحدّث الطابع الزمني ويسجل سطراً في السجل فقط دون كتابة ملف لقطة SQLite فعلياً (أو عبر Backup API). |
| `GAP-07` | ترقيم التبويبات الداخلية | الفهرس العام (1–15) | `CommandCenterView`, `AudienceLabView`, `OutreachInboxView`, `GrowthBoostView`, `AnalyticsView` | الوحدات `6,8,9,10,12,13,14` | `CONFLICTING` | توحيد كافة العناوين الداخلية لتطابق `MODULES` في `src/data/navigation.ts`. |
| `GAP-08` | تكرار `PlatformIntegrationsPanel` | قسم المنصة | `PlatformView.tsx:174`, `App.tsx:790` | `15.1–15.4` و `15.6` | `DUPLICATED` | حصر عرضها في `15.6` (مع رابط سريع من `15.1–15.4`) لتحسين التركيز والأداء دون حذف أي ميزة. |
| `GAP-09` | تكرار تبويب `استنساخ المجموعة` | النمو والدعوة / أدوات الإنشاء | `AdderEngineView.tsx:123`, `App.tsx:766` | الوحدة `7` و `11.1` | `DUPLICATED` | الإبقاء على وصول سريع في `7` كرابط يحيل إلى `11.1` أو توحيد التسمية والترقيم دون حذف الوظيفة. |
| `GAP-10` | ميزات تفاعل متقدمة (ستوري، دردشة AI جماعية) | قسم التفاعل (1537) | `GrowthBoostView.tsx` | الوحدة `10` | `DOCUMENTED_NOT_IMPLEMENTED` | الواجهة الحالية تركّز على التصويت في الاستطلاعات والمشاهدات/التفاعلات؛ ميزات محادثة AI الجماعية ومشاهدة الستوري غير مكتملة. |
| `GAP-11` | الخطط والتراخيص والفوترة التجارية | قسم المنصة (2251) | `operationsRoutes.ts:1051` (`private_unlimited`) | `15` → شريط وضع المنصة | `DOCUMENTED_NOT_IMPLEMENTED` | قرار معماري متعمد ومصرَّح به في الواجهة (`private_unlimited`) مع محوّل أهليات جاهز للتوسع. |
| `GAP-12` | `Account Janitor` و `Benchmark` و `Flagship Fingerprints` | غير مذكورة تفصيلياً | `accountJanitor.ts`, `CommandCenterView.tsx`, `flagshipFingerprints.ts` | `1.1`, `12.1`, `1.6` | `IMPLEMENTED_NOT_DOCUMENTED` | الحفاظ عليها بالكامل وإدراجها في المواصفات وسجل الحفاظ. |
| `GAP-13` | `PRAGMA` الأداء والاستقرار في SQLite | قسم المنصة (النشر والبنية) | `server/db.ts:207` | خلفية | `MISSING` | إضافة `busy_timeout`, `synchronous=NORMAL`, `foreign_keys=ON` وطابور كتابة ومراقبة حجم WAL. |
| `GAP-14` | اختبارات `platformRbacLogic` و `proxyPoolLogic` | الجودة والاختبار | `src/engine/` | — | `MISSING` | إضافة ملفات `*.test.ts` تغطي جميع قواعد RBAC ومجمعات البروكسيات. |
| `GAP-15` | العمليات الحقيقية على خوادم تيليغرام وSMS/Captcha | كافة الوحدات التشغيلية | `telegramService.ts`, `telegramAccountsService.ts`, `smsService.ts`, `netTools.ts` | `1–13` | `NOT_VERIFIABLE` | يلزم حسابات اختبار معزولة ومفاتيح API للتحقق الميداني. |
