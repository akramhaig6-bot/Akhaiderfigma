# 06 — تدقيق المعمارية وتدفق البيانات والعلاقات بين الوحدات (System Architecture Audit)

---

## 1. المخطط المعماري العام وتدفق البيانات

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   React 19 SPA (Vite 8 + Tailwind v4)                │
│  SidebarNav (15 modules / 51 subs) │ TopCommandBar │ MobileBottomNav │
│  App.tsx ──► apiClient.ts (X-Workspace-Id + Bearer + SSE listener)   │
└──────────────────────────┬──────────────────────┬────────────────────┘
                           │ HTTP /api/*          │ SSE /api/events
                           ▼                      ▼
┌──────────────────────────────────────────────────────────────────────┐
│                Express 4 API Server (server.ts :3000)                │
│  • Security headers + JSON limits (5MB default / 55MB import/backup) │
│  • Workspace Context Middleware (AsyncLocalStorage)                  │
│  • Auth / API-Key Scope Gate (⚠️ SEC-02 / SEC-03 defects found)      │
│  • 6 Route Groups: root(107), accounts(63), growth(52), ops(89),     │
│    platform(23), scraper(39)  ── Total: 373 endpoints                │
└─────┬────────────┬─────────────┬──────────────┬───────────────┬──────┘
      │            │             │              │               │
      ▼            ▼             ▼              ▼               ▼
┌───────────┐ ┌──────────┐ ┌───────────┐ ┌────────────┐ ┌─────────────┐
│ SQLite    │ │ GramJS   │ │ Background│ │ External   │ │ Gemini AI   │
│ node:sql  │ │ MTProto  │ │ Runners   │ │ Services   │ │ @google/    │
│ (WAL)     │ │ (Live    │ │ • campaign│ │ • SMS (3)  │ │ genai       │
│ 78 tables │ │ Telegram)│ │ • scraper │ │ • Captcha  │ │ (server-    │
│ 5 repos   │ │ + Busy   │ │ • janitor │ │ • Bot API  │ │ side only)  │
│           │ │   Lock   │ │ • health  │ │ • Webhooks │ │             │
└───────────┘ └──────────┘ └───────────┘ └────────────┘ └─────────────┘
```

---

## 2. ملاك البيانات والاعتماديات المشتركة (Data Ownership & Coupling)

| الكيان الأساسي | المالك الأساسي (Repository) | الوحدات المستهلكة | نقطة الترابط / الخطر المشترك |
|---|---|---|---|
| **الحسابات (`accounts`)** | `server/db.ts` + `accountsRepo.ts` | جميع الوحدات (1–15) | قفل التزامن `accountBusyLock.ts` يمنع التعارض لكنه **داخل الذاكرة فقط** (لا ينجو من تعدد العمليات أو إعادة التشغيل) |
| **البروكسيات (`proxies` + `proxy_*`)** | `server/db.ts` + `operationsRepo.ts` | الحسابات (1)، البروكسيات (2)، التسخين (3)، السحب (5)، النمو (7) | انقطاع البروكسي يغير حالة الحساب إلى `Proxy Dead`؛ `validatePublicHost` مشترك |
| **الجمهور والعملاء (`leads` + `scrape_*`)** | `server/db.ts` + `scraperRepo.ts` | السحب (5)، المختبر (6)، النمو (7)، المراسلة (8)، التحليلات (14) | توحيد الحذف/إلغاء التكرار والقائمة السوداء يمنع تكرار الإرسال لكنه يؤثر على عدة وحدات في آن واحد |
| **القائمة السوداء والاستبعاد (`blacklist`, `suppression_entries`)** | `server/db.ts` + `operationsRepo.ts` + `growthRepo.ts` | النمو (7)، المراسلة (8)، الجودة (6)، الصحة (4) | **خطر ازدواجية المصدر:** وجود `blacklist` و `suppression_entries` معاً يستلزم بقاءهما متزامنين |
| **مساحات العمل والمستخدمين (`workspaces`, `platform_*`)** | `server/db/platformRepo.ts` | كل طلب عبر `AsyncLocalStorage` | خطأ في Middleware يمسّ جميع الوحدات الـ 15 دفعة واحدة |
| **الأحداث والتنبيهات (`logs`, `operational_alerts`, `webhook_deliveries`)** | `server/db.ts` + `operationsRepo.ts` + `automationEvents.ts` | القيادة (12)، المنصة (15)، كل المشغّلات الخلفية | نقطة فشل مشتركة: ثغرة SSRF في `automationEvents.ts` تؤثر على كل حدث يطلق Webhook |

---

## 3. تقييم جودة المعمارية

### نقاط التميز
- **معمارية طبقية واضحة:** الفصل بين `src/engine/` (منطق نقي مشترك بين الخادم والواجهة) و`server/db/*Repo.ts` (مستودعات SQLite) و`server/routes/*Routes.ts` (توجيه API).
- **بنية قابلة للتوسع لمساحات العمل:** `AsyncLocalStorage` يمنع تسرب السياق بين الطلبات المتزامنة على الخادم.
- **مقاومة فقدان التقدم في الحملات:** وجود `campaign_checkpoints` و `growth_target_outcomes`.

### نقاط الضعف المعمارية
1. **ملفات متضخمة (`God Files`):** 4 ملفات خادم تتجاوز 2,300 سطر لكل منها (`telegramService.ts`, `server.ts`, `db.ts`, `telegramAccountsService.ts`) وملفا واجهة/منطق يقتربان من 2,000 سطر (`AccountsTableExplorer.tsx`, `growthLogic.ts`).
2. **غياب فصل العمليات الثقيلة (Worker Isolation):** تشغيل Express + Vite + GramJS MTProto + `setInterval` كل ثانيتين + `node:sqlite` المتزامن جميعها في حلقة أحداث واحدة (`Single Event Loop`) مما يرفع الذاكرة عند الخمول إلى **408–571MB RSS** وقد يسبب تجمّد استجابة HTTP أثناء استعلامات SQLite أو عمليات ZIP/XLSX الكبيرة.
3. **قاعدة بيانات SQLite بدون قيود محكمة للإنتاج:** غياب `PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL` ومراقبة حجم `-wal`.
4. **ازدواجية قنوات التنبيه والاستبعاد:** تزامن `blacklist` (عام) و`suppression_entries` (تشغيلي/امتثال) يتطلب عقد بيانات موحداً لمنع التضارب.
5. **افتقار الواجهة إلى Error Boundaries وتحميل كسول (Code Splitting):** جميع الوحدات الـ 15 تُستورد بشكل متزامن داخل `src/App.tsx` (130K+ سطر)، ما يرفع زمن التحميل الأولي وحجم الحزمة.

---

## 4. خارطة التحسين المعماري الآمن (دون فقدان أي ميزة)

1. إصلاح البوابة الأمنية المركزية (SSRF + Default-Deny API scopes + SSE Ticket + إجبار `enforceSensitivePermission`).
2. تعزيز `node:sqlite` بـ PRAGMAs الإنتاجية + طابور كتابة متسلسل (mutex) + تنفيذ النسخ الاحتياطي التلقائي الحقيقي.
3. تقسيم الملفات المتضخمة تدريجياً إلى وحدات أصغر مع بقاء جميع التواقيع والتصديرات متوافقة 100%.
4. تفعيل `React.lazy` + `Suspense` + `ErrorBoundary` لكل وحدة من الوحدات الـ 15.
5. توحيد ترقيم التبويبات الداخلية ومصدر الحقيقة للقوائم والتكاملات.
