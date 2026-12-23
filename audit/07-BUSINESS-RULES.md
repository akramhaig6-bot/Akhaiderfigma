# 07 — قواعد العمل المستخرجة (Business Rules)

> استُخرجت جميع القواعد مباشرةً من الكود (`src/engine/`, `server/`) والوثائق (`00-FUNCTIONAL-SCOPE.md`, `Growth-Invite-Interface_42852cd9.pdf`).

---

## 1. قواعد الحسابات والحالات التسع (`src/data/navigation.ts`, `src/engine/accountVaultLogic.ts`)

1. **الحالات التسع القياسية:** `Active` (نشط)، `Warming` (تسخين)، `FloodWait` (انتظار FloodWait)، `Quarantined` (حجر احترازي)، `PeerFlood` (تقييد مراسلة)، `Frozen` (مجمّد)، `Proxy Dead` (بروكسي متوقف)، `Session Revoked` (جلسة منتهية)، `Banned` (محظور).
2. **الأدوار وعزل الاحتياطي:** `AccountRole` يشمل `primary`, `scraper_only`, `adder_only`, `worker`, `backup`/`reserve` وغيرها؛ تُعزل حسابات الاحتياط ولا تُستخدم في العمليات الروتينية إلا بتدخل صريح.
3. **السقف اليومي الفعلي (`computeEffectiveDailyCap`):** يأخذ **الحد الأدنى** بين سقف عمر الحساب (`computeAgeTierCap`)، وسقف درجة الصحة/المخاطر، وملف التدوير، مع توثيق السبب الحاكم (`governingReason`). *(لا يمكن لملف التدوير تجاوز سقف الصحة!)*
4. **حارس التسخين (Warming Guard):** يمنع تشغيل الحسابات غير المُسخَّنة في الإضافة/المراسلة الكثيفة حتى لو ارتفعت درجة صحتها بسبب تفعيل 2FA.
5. **نطاق الحظر الموحد (`scope`):** المستخدم ذو حالة `privacy_restricted` يُحجب عن `adder` فقط ولا يُحجب عن `dm` (لإتاحة مسار التحويل الخاص DM Fallback).
6. **القفل الليلي (`nightLockEnabled`):** نافذة `00:00–06:00` (أو القيم المخصصة `nightLockStartHour` / `nightLockEndHour`) لها الأولوية على النوافذ المخصصة والعامة في `effectiveWindow`.
7. **مطابقة جغرافيا DC والبروكسي (`evaluateDcProxyGeoMatch`):** تُصنّف إلى `match`, `same_continent`, `mismatch`, `unknown`.
8. **مصدر الحقيقة الواحد للثقة:** `calculateTrustScore` يُفوّض مباشرة إلى `computeAccountHealthAndRisk`. عوامل الفحص العميق لا تُحتسب إلا عند `includeDeepFactors = true`.

---

## 2. قواعد السحب وجودة البيانات (`src/engine/scraperLogic.ts`, `src/engine/operationsLogic.ts`)

1. **التحذف القاطع للبيانات (`POST /api/scraper-hub/wipe-all`):** يشترط مطابقة نص التأكيد `DELETE_ALL` حرفياً. *(ملاحظة أمنية: يلزم إضافة فحص صلاحية إدارية `SEC-05`!)*
2. **الفلاتر الـ 10 لمنظّف CSV:** إزالة البوتات، المحذوفين، بدون صورة، بدون يوزرنيم، بدون هاتف، إلخ، مع تقرير تفصيلي لعدد السجلات المستبعدة لكل سبب.
3. **الدمج وإزالة التكرار:** عبر `userId` أو `username` (الموحّد بدون `@` وبأحرف صغيرة) أو `phone`.
4. **الاحتفاظ وتقليم السجلات (`computeRetentionCutoffIso`):** المدة محصورة بين **7 و 3,650 يوماً** (الافتراضي 90 يوماً).
5. **تعقيم تصدير CSV (`sanitizeCsvCell` / `csvEscapeCell`):** إضافة `'` قبل أي قيمة تبدأ بـ `=`, `+`, `-`, `@`, `\t`, `\r` (مع استثناء الأرقام السالبة الصحيحة) لمنع حقن صيغ Excel.
6. **نطاقات التقييم:** حسابات `active_first`, `most_messages`, `alpha`، مع تحديثات فلاتر حية غير مدمرة (`PATCH /jobs/:id/filters`).

---

## 3. قواعد النمو والدعوة والتدوير (`src/engine/growthLogic.ts`, `server/campaignRunner.ts`, PDF)

1. **سعة الوجهات:** المجموعة العادية حتى **200 عضو**، المجموعة الفائقة حتى **200,000 عضو**، والإضافة المباشرة للمالك في القناة لأول **200 عضو فقط**.
2. **تدوير الحسابات (`scoreAccountForInvite`):** أوزان دقيقة `30 / 25 / 20 / 15 / 10` (قابلة للتخصيص عبر `tunableLimits`).
3. **دورة العمل/الراحة (`evaluateDutyCycle`):** تُتجاوز تلقائياً عند وجود أقل من 4 حسابات نشطة وتُفعَّل عند ≥ 4 حسابات.
4. **التأخير التكيّفي (`computeAdaptiveDelayState`):** يزداد بنسبة **+30%** عند حدوث `FloodWait` (بسقف أقصى **3.0x**) ويتناقص تلقائياً بعد كل **50 عملية نظيفة** (قابل للتعديل).
5. **التبديل القسري للحساب (`shouldForceAccountSwitch`):** يفرض التبديل عند تجاوز العتبة بشرط توفر حسابين مؤهلين على الأقل.
6. **اكتشاف المهام المتعثرة (`detectDeadStalledTasks`):** يستثني المهام في حالة `scheduled_sleep` أو التي لديها `nextRunAt` مستقبلي (راحة موجات).
7. **قواعد الاستبعاد الـ 7 (`evaluateRotationExclusions`):** تحظر الحسابات المقيّدة أو غير المؤهلة أو المستبعدة يدوياً مع تسجيل السبب.
8. **حارس القاصرين وأولوية الموافقة المسبقة (`evaluateMinorGuardAndConsent`):** الروابط وطلبات الانضمام أولاً، الإضافة المباشرة أخيراً؛ مع قائمة عدم إضافة صارمة.
9. **تحديد معدل إشعارات التدوير (`shouldAllowRotationNotification`):** إلزامية فاصل لا يقل عن **60 ثانية** بين التنبيهات.
10. **حد معدل تحويل الهاتف:** طلب واحد كل 3 ثوانٍ وفق توثيق PDF.

---

## 4. قواعد البروكسيات والشبكة (`server/netTools.ts`, `src/engine/proxyPoolLogic.ts`)

1. **بروكسي MTProto:** يتطلب مفتاح `secret` بطول لا يقل عن 16 محرفاً (`server.ts:799`).
2. **منع المضيفات الخاصة والداخلية:** `localhost`, `*.local`, `*.internal`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0`, `::1`, `::`, `fe80:`, `fc*`, `fd*`, و`::ffff:*`. *(يجب إضافة `100.64.0.0/10` وتجريد أقواس IPv6 وتطبيق DNS Pinning — راجع `SEC-06`!)*

---

## 5. قواعد الصلاحيات والمنصة (`src/engine/platformRbacLogic.ts`, `server/routes/platformRoutes.ts`)

1. **الوضع الافتراضي للمنصة:** `private_unlimited` (حسابات/بروكسيات غير محدودة؛ حد افتراضي معروض: 10 خطافات Webhook).
2. **الأدوار والصلاحيات الحساسة:** تشمل `view_2fa_secrets`, `export_sessions`, `bulk_export`, `delete_accounts`, `manage_api_keys`, `transfer_ownership` — وكل فحص يسجَّل في `rbac_audit_events` بنتيجة `allow`/`deny`.
3. **سياسة صلاحيات الوكلاء الخارجيين (Agent Safety):** 3 أوضاع (`read-only`, `safe`, `standard`)؛ وممنوع دائماً على الوكلاء تسجيل الدخول أو استيراد/تصدير الجلسات أو رؤية 2FA.
4. **تحديد معدل تسجيل الدخول:** حد أقصى **25 محاولة لكل IP كل 10 دقائق** في الذاكرة (`platformRoutes.ts:20`).
5. **بروتوكولات Webhook:** مسموح `http:` أو `https:` فقط، و`redirect: 'manual'`، وتوقيع `HMAC-SHA256` في الترويسة `X-AkTeleHup-Signature`.
6. **توافق السجل المتسلسل:** كل حدث تدقيق RBAC يرتبط بتجزئة الحدث السابق (`prevHash || 'GENESIS'`) عبر `SHA-256`.
