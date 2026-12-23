# 10 — خطة الاختبارات ومعايير القبول (Testing & Acceptance)

---

## 1. نتائج التحقق الحالية (المنفّذة فعلياً)

| الفحص | الأمر / الأداة | النتيجة | التفاصيل |
|---|---|---|---|
| **تجميع وبناء التطبيق** | `compile_applet` (`vite build`) | ✅ **ناجح** | صفر أخطاء بناء |
| **تدقيق الأنواع (TypeScript)** | `lint_applet` (`tsc --noEmit`) | ✅ **ناجح** | صفر أخطاء TS |
| **اختبارات الوحدة (Unit Tests)** | `npx --yes tsx --test src/engine/*.test.ts` | ✅ **91 / 91 ناجح** | المدة: 2.54 ثانية |
| **اختبار Node.js SQLite** | `import('node:sqlite')` على `v22.24.0` | ✅ **ناجح** | `DatabaseSync`, `backup`, `StatementSync` متاحة |
| **فحص الواجهة الحية (Desktop 1440×900)** | `playwright-cli` (`r1-desktop`, `m1`, `m7`, `m15`) | ✅ **ناجح مع ملاحظات بصرية** | 0 أخطاء Console، جميع طلبات API `[200] OK`، TCP DC1–DC5 حي |
| **فحص الواجهة الحية (Mobile 390×844)** | `playwright-cli` (`audit-mobile.png`) | ✅ **ناجح** | لا يوجد تمرير أفقي، تنقل سفلي واضح |

### توزيع ملفات الاختبارات الحالية (10 ملفات — 91 اختباراً)
- `flagshipFingerprints.test.ts`
- `growthLogic.test.ts`
- `omniLogic.test.ts`
- `operationsLogic.test.ts`
- `scraperLogic.test.ts`
- `sectionALogic.test.ts`
- `sectionBLogic.test.ts`
- `sectionCLogic.test.ts`
- `sectionDLogic.test.ts`
- `sectionELogic.test.ts`
- `tunableLimits.test.ts` *(11 ملفاً!)*

---

## 2. الفجوات الاختبارية المكتشفة

1. **لا توجد اختبارات وحدة مخصصة لـ:**
   - `src/engine/platformRbacLogic.ts` (أدوار، صلاحيات حساسة، عزل، إخفاء أرقام الهواتف).
   - `src/engine/proxyPoolLogic.ts` (حسابات السمعة، التوزيع الذكي، الحجر).
   - `server/netTools.ts` (`isPrivateOrLoopbackIp`, `validatePublicHost` مع IPv4/IPv6/brackets/CGNAT).
   - `server/security/platformAuth.ts` (scrypt، TOTP، `computeAuditChainHash`).
2. **لا توجد اختبارات تكامل API (Backend Integration Tests):**
   - اختبار بوابة `authRequired` + `SSE Ticket`.
   - اختبار مصفوفة `requiredScope` لمفاتيح API (Default-Deny).
   - اختبار حظر SSRF عبر `POST /api/ops/platform/webhooks` و `.../test`.
   - اختبار `enforceSensitivePermission` ضد حساب `Viewer` (BFLA).
   - اختبار عزل بيانات مساحتَي عمل (`ws-a` لا يرى بيانات `ws-b`).
3. **لم يتم التحقق الحي من جميع الوحدات الـ 15 بالمتصفح بعد:** تم التقاط لقطات للوحدات `1`, `7`, `12`, `15` (4 من أصل 15). الوحدات المتبقية (`2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14`) تحتاج جولة فحص حية تالية.
4. **اختبارات ميدانية غير قابلة للتنفيذ في هذه البيئة (`NOT_VERIFIABLE`):**
   - تسجيل الدخول عبر MTProto، السحب الفعلي، الإضافة، 2FA، SpamBot، الاستطلاعات، SMS، Captcha، Telegram Bot API.

---

## 3. معايير القبول للمرحلة التطويرية القادمة (Release Gate)

لن يُعتبر أي إصلاح أمني أو معماري مكتملاً إلا بعد تحقق **الجميع**:
1. اجتياز اختبارات SSRF (رفض `127.0.0.1`, `10.x`, `172.16.x`, `192.168.x`, `169.254.169.254`, `100.64.x`, `[::1]`, `::ffff:127.0.0.1`).
2. رفض أي مفتاح API بصلاحية `read:state` (HTTP `403`) عند استدعاء أي مسار كتابة/حذف/حساس.
3. رفض `/api/events` (HTTP `401`) عند تفعيل `authRequired` بدون تذكرة صالحة.
4. عرض تحذير صريح في الواجهة عند غياب `OMNI_ENCRYPTION_KEY` (عدم عرض `افتراضي محلي`).
5. إنتاج ملف نسخة احتياطية فعلي قابل للفتح عند تشغيل النسخ التلقائي الدوري.
6. تطابق ترقيم التبويبات الداخلية مع ترقيم القائمة الجانبية في جميع الوحدات الـ 15.
7. عدم اقتطاع مسار التنقل (`Breadcrumb`) على شاشة `1440×900`.
8. اجتياز `tsc --noEmit` + `vite build` + جميع اختبارات `src/engine/*.test.ts` (مع الإبقاء على الـ 91 اختباراً الحالية ناجحة) + فحص المتصفح للوحدات المتأثرة.
