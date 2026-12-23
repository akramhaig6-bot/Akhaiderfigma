import React, { useCallback, useEffect, useState } from 'react';
import { Activity, BellRing, DatabaseBackup, KeyRound, Send, ShieldCheck, Trash2, Webhook } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  expires_at: string | null;
  revoked: number;
  created_at: string;
}

interface WebhookRow {
  id: string;
  name: string;
  url: string;
  events: string[];
  last_status: number | null;
  failure_count: number;
  last_error: string | null;
}

interface DeliveryRow {
  id: number;
  endpoint_id: string;
  event_type: string;
  http_status: number | null;
  ok: number;
  error_message: string | null;
  delivered_at: string;
}

interface HealthQuotas {
  status: string;
  uptimeSeconds: number;
  nodeVersion: string;
  memoryRssMb: number;
  memoryHeapMb: number;
  entitlements: { mode: string; maxWebhooks: number; maxAccounts: number | null };
  usage: { accounts: number; proxies: number; webhooks: number; workflows: number; apiKeys: number };
  geminiConfigured: boolean;
  encryptionKeyConfigured: boolean;
}

interface NotificationSettings {
  telegramEnabled: boolean;
  telegramBotTokenMasked: string;
  telegramChatId: string;
  minSeverity: 'info' | 'warning' | 'critical';
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number;
  lastAutoBackupAt: string | null;
  retentionDays: number;
  lastRetentionPruneAt: string | null;
  autoGraduateWarming: boolean;
  autoPollForwarders: boolean;
}

const API_SCOPES = [
  'read:state',
  'read:logs',
  'read:leads',
  'write:leads',
  'read:inbox',
  'write:inbox',
  'write:campaigns',
  'manage:proxies',
];

const AGENT_PROFILE_LABELS: Record<'readonly' | 'safe' | 'standard', string> = {
  readonly: 'للقراءة فقط',
  safe: 'آمن (موصى به)',
  standard: 'قياسي',
};

export const PlatformIntegrationsPanel: React.FC = () => {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [quotas, setQuotas] = useState<HealthQuotas | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['read:state', 'read:logs']);
  const [keyExpiry, setKeyExpiry] = useState('');
  const [newRawKey, setNewRawKey] = useState('');
  const [apiBusy, setApiBusy] = useState(false);

  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whEvent, setWhEvent] = useState('*');
  const [whBusy, setWhBusy] = useState(false);
  const [newWebhookSecret, setNewWebhookSecret] = useState('');

  const [agentProfile, setAgentProfile] = useState<'readonly' | 'safe' | 'standard'>('safe');
  const [agentSaving, setAgentSaving] = useState(false);
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState<string | null>(null);
  const [confirmDeleteWebhookId, setConfirmDeleteWebhookId] = useState<string | null>(null);
  const [confirmPrune, setConfirmPrune] = useState(false);
  const [confirmClearBotToken, setConfirmClearBotToken] = useState(false);

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [notif, setNotif] = useState<NotificationSettings | null>(null);
  const [botTokenDraft, setBotTokenDraft] = useState('');
  const [backupHoursDraft, setBackupHoursDraft] = useState('24');
  const [retentionDaysDraft, setRetentionDaysDraft] = useState('90');
  const [notifBusy, setNotifBusy] = useState(false);

  const syncNotifState = useCallback((settings: NotificationSettings | null) => {
    setNotif(settings);
    if (settings) {
      setBackupHoursDraft(String(settings.autoBackupIntervalHours));
      setRetentionDaysDraft(String(settings.retentionDays));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [kRes, wRes, qRes, nRes, aRes] = await Promise.all([
        apiFetch('/api/ops/platform/api-keys'),
        apiFetch('/api/ops/platform/webhooks'),
        apiFetch('/api/ops/platform/health-quotas'),
        apiFetch('/api/ops/platform/notifications'),
        apiFetch('/api/ops/platform/agent-safety'),
      ]);
      const errors: string[] = [];
      if (kRes.ok) {
        const kd = await kRes.json().catch(() => ({}));
        setKeys(kd.apiKeys ?? []);
      } else {
        errors.push('مفاتيح API');
      }
      if (wRes.ok) {
        const wd = await wRes.json().catch(() => ({}));
        setWebhooks(wd.endpoints ?? []);
        setDeliveries(wd.deliveries ?? []);
      } else {
        errors.push('خطافات الويب');
      }
      if (qRes.ok) {
        setQuotas(await qRes.json().catch(() => null));
      } else {
        errors.push('مؤشرات الخادم');
      }
      if (nRes.ok) {
        const nd = await nRes.json().catch(() => ({}));
        syncNotifState(nd.settings ?? null);
      } else {
        errors.push('إعدادات التنبيهات');
      }
      if (aRes.ok) {
        const ad = await aRes.json().catch(() => ({}));
        if (ad.profile === 'readonly' || ad.profile === 'safe' || ad.profile === 'standard') {
          setAgentProfile(ad.profile);
        }
      } else {
        errors.push('سياسة أمان الوكلاء');
      }
      if (errors.length > 0) {
        setLoadError(`تعذر تحميل بعض الأقسام: ${errors.join('، ')}.`);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لتحميل بيانات التكاملات.');
    } finally {
      setLoading(false);
    }
  }, [syncNotifState]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  };

  const parseAndValidateAutomationDrafts = (): { hours: number; days: number } | null => {
    const hours = Number(backupHoursDraft);
    const days = Number(retentionDaysDraft);
    if (!Number.isFinite(hours) || !Number.isInteger(hours) || hours < 1 || hours > 168) {
      setError('فترة النسخ الاحتياطي يجب أن تكون رقماً صحيحاً بين 1 و 168 ساعة.');
      return null;
    }
    if (!Number.isFinite(days) || !Number.isInteger(days) || days < 7 || days > 3650) {
      setError('مدة الاحتفاظ بالسجلات يجب أن تكون رقماً صحيحاً بين 7 و 3650 يوماً.');
      return null;
    }
    return { hours, days };
  };

  return (
    <div className="space-y-5 mt-6">
      <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>وضع المنصة الحالي:</strong> تشغيل خاص غير محدود — البنية مهيأة بمحوّل أهليات معياري لإضافة خطط تجارية مستقبلاً دون إعادة هدم.
        </span>
        {quotas && (
          <span className="font-mono-tabular text-[11px] bg-white px-2.5 py-1 rounded-lg border border-sky-200">
            Node {quotas.nodeVersion} · RSS {quotas.memoryRssMb}MB · {quotas.uptimeSeconds}s
          </span>
        )}
      </div>

      {loading && (
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
          جاري تحميل بيانات التكاملات ومفاتيح الواجهة البرمجية...
        </div>
      )}
      {loadError && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="px-2.5 py-1 rounded border border-amber-300 bg-white text-amber-900 font-semibold shrink-0"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* System Health & Quotas */}
      {quotas && (
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">حالة الخادم</div>
            <div className="font-bold text-emerald-700 mt-0.5 flex items-center gap-1">
              <Activity className="w-3.5 h-3.5" />
              سليم
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">الحسابات</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">{quotas.usage.accounts} / غير محدود</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">البروكسيات</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">{quotas.usage.proxies} / غير محدود</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">خطافات الويب</div>
            <div className="font-mono-tabular font-bold text-slate-900 mt-0.5">{quotas.usage.webhooks} / {quotas.entitlements.maxWebhooks}</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">مفتاح Gemini AI</div>
            <div className={`font-bold mt-0.5 ${quotas.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {quotas.geminiConfigured ? 'مهيأ' : 'اختياري'}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <div className="text-slate-500">مفتاح التشفير</div>
            <div className={`font-bold mt-0.5 ${quotas.encryptionKeyConfigured ? 'text-emerald-700' : 'text-rose-700'}`}>
              {quotas.encryptionKeyConfigured ? 'مهيأ (OMNI_ENCRYPTION_KEY)' : 'غير مضبوط — اضبط OMNI_ENCRYPTION_KEY'}
            </div>
          </div>
        </section>
      )}

      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}
      {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Scoped API Keys */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">مفاتيح الواجهة البرمجية (API Keys — تخزين مجزّأ فقط)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              setNotice('');
              if (!keyName.trim()) {
                setError('أدخل اسماً واضحاً لمفتاح API.');
                return;
              }
              setApiBusy(true);
              try {
                const r = await apiFetch('/api/ops/platform/api-keys', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    name: keyName.trim(),
                    scopes: selectedScopes.length > 0 ? selectedScopes : ['read:state'],
                    expiresAt: keyExpiry || null,
                  }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) return setError(d.error || 'تعذر إنشاء المفتاح.');
                setKeys(d.apiKeys ?? []);
                setNewRawKey(d.created?.rawKey || '');
                setKeyName('');
                setKeyExpiry('');
                setNotice('تم إنشاء مفتاح API بنجاح. احفظ المفتاح الظاهر أدناه لأنه لن يُعرض مجدداً.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'تعذر إنشاء المفتاح.');
              } finally {
                setApiBusy(false);
              }
            }}
            className="space-y-2 text-xs"
          >
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="اسم المفتاح (مثال: تكامل n8n)" value={keyName} onChange={(e) => setKeyName(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
              <input type="date" aria-label="تاريخ انتهاء المفتاح" value={keyExpiry} onChange={(e) => setKeyExpiry(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {API_SCOPES.map((sc) => (
                <label key={sc} className={`px-2 py-1 rounded border cursor-pointer font-mono-tabular text-[11px] ${selectedScopes.includes(sc) ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-700 border-slate-200'}`}>
                  <input type="checkbox" className="sr-only" checked={selectedScopes.includes(sc)} onChange={() => toggleScope(sc)} />
                  {sc}
                </label>
              ))}
            </div>
            <button type="submit" disabled={apiBusy} className="w-full h-9 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50">
              {apiBusy ? 'جاري الإنشاء...' : 'إنشاء مفتاح بنطاق محدد'}
            </button>
          </form>
          {newRawKey && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs break-all font-mono-tabular text-amber-900">
              انسخه الآن (لن يُعرض مرة أخرى): <strong className="select-all">{newRawKey}</strong>
            </div>
          )}
          <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
            {keys.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد مفاتيح API منشأة بعد.</p>
            ) : (
              keys.map((k) => (
                <div key={k.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{k.name} {k.revoked ? '(ملغي)' : ''}</div>
                    <div className="text-slate-500 font-mono-tabular text-[11px]">
                      {k.key_prefix}... · {k.scopes.join(', ')} {k.expires_at ? `· ينتهي ${k.expires_at}` : ''}
                    </div>
                  </div>
                  {!k.revoked &&
                    (confirmRevokeKeyId === k.id ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={apiBusy}
                          onClick={async () => {
                            setApiBusy(true);
                            setError('');
                            setNotice('');
                            try {
                              const r = await apiFetch(`/api/ops/platform/api-keys/${k.id}/revoke`, { method: 'POST' });
                              const d = await r.json().catch(() => ({}));
                              if (!r.ok) return setError(d.error || 'تعذر إلغاء المفتاح.');
                              setKeys(d.apiKeys ?? []);
                              setConfirmRevokeKeyId(null);
                              setNotice(`تم إلغاء مفتاح API «${k.name}».`);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'تعذر إلغاء المفتاح.');
                            } finally {
                              setApiBusy(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          تأكيد الإلغاء
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeKeyId(null)}
                          className="px-1.5 py-0.5 text-[11px] text-slate-500"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={apiBusy}
                        onClick={() => setConfirmRevokeKeyId(k.id)}
                        className="text-rose-600 text-xs font-semibold hover:underline disabled:opacity-50"
                      >
                        إلغاء
                      </button>
                    ))}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Signed Webhooks (max 10) */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">خطافات الويب الموقّعة HMAC ({webhooks.length}/10)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              setNotice('');
              setNewWebhookSecret('');
              if (!whName.trim() || !whUrl.trim()) {
                setError('أدخل اسم نقطة Webhook ورابطها أولاً.');
                return;
              }
              setWhBusy(true);
              try {
                const r = await apiFetch('/api/ops/platform/webhooks', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ name: whName.trim(), url: whUrl.trim(), events: [whEvent] }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) return setError(d.error || 'تعذر إنشاء نقطة Webhook.');
                setWebhooks(d.endpoints ?? []);
                setWhName('');
                setWhUrl('');
                const fullSecret = d.created?.signingSecret || d.created?.signingSecretPreview || '';
                setNewWebhookSecret(fullSecret);
                setNotice('تم إنشاء نقطة Webhook بنجاح. احفظ سر التوقيع الظاهر أدناه للتحقق من ترويسات HMAC.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'تعذر إنشاء نقطة Webhook.');
              } finally {
                setWhBusy(false);
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs"
          >
            <input placeholder="الاسم" value={whName} onChange={(e) => setWhName(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
            <select value={whEvent} onChange={(e) => setWhEvent(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="*">جميع الأحداث (*)</option>
              <option value="account.*">أحداث الحسابات</option>
              <option value="campaign.*">أحداث الحملات</option>
              <option value="inbox.*">أحداث الوارد</option>
              <option value="data.*">أحداث جودة البيانات</option>
              <option value="alert.*">التنبيهات</option>
            </select>
            <input placeholder="https://example.com/hook" dir="ltr" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} className="col-span-2 h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
            <button type="submit" disabled={whBusy} className="col-span-2 h-9 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50">
              {whBusy ? 'جاري الإضافة...' : 'إضافة نقطة Webhook'}
            </button>
          </form>
          {newWebhookSecret && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs break-all font-mono-tabular text-amber-900">
              سر توقيع HMAC — انسخه الآن (يظهر كاملاً مرة واحدة فقط): <strong className="select-all" dir="ltr">{newWebhookSecret}</strong>
            </div>
          )}
          <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
            {webhooks.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد نقاط Webhook مضافة بعد.</p>
            ) : (
              webhooks.map((w) => (
                <div key={w.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{w.name} <span className="text-slate-400 font-normal">({w.events.join(', ')})</span></div>
                    <div className="text-slate-500 font-mono-tabular truncate">{w.url}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={whBusy}
                      aria-label={`اختبار ${w.name}`}
                      onClick={async () => {
                        setWhBusy(true);
                        setError('');
                        setNotice('');
                        try {
                          const r = await apiFetch(`/api/ops/platform/webhooks/${w.id}/test`, { method: 'POST' });
                          const d = await r.json().catch(() => ({}));
                          if (!r.ok) return setError(d.error || `تعذر اختبار Webhook (HTTP ${r.status}).`);
                          setDeliveries(d.deliveries ?? []);
                          if (d.ok) {
                            setNotice(`نجح اختبار «${w.name}» (HTTP ${d.httpStatus}).`);
                          } else {
                            setError(`فشل اختبار «${w.name}»: ${d.error || `HTTP ${d.httpStatus ?? 'غير معروف'}`}`);
                          }
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'تعذر اختبار Webhook.');
                        } finally {
                          setWhBusy(false);
                        }
                      }}
                      className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-lg disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                    {confirmDeleteWebhookId === w.id ? (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={whBusy}
                          onClick={async () => {
                            setWhBusy(true);
                            setError('');
                            setNotice('');
                            try {
                              const r = await apiFetch(`/api/ops/platform/webhooks/${w.id}`, { method: 'DELETE' });
                              const d = await r.json().catch(() => ({}));
                              if (!r.ok) return setError(d.error || 'تعذر حذف Webhook.');
                              setWebhooks(d.endpoints ?? []);
                              setConfirmDeleteWebhookId(null);
                              setNotice(`تم حذف نقطة Webhook «${w.name}».`);
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'تعذر حذف Webhook.');
                            } finally {
                              setWhBusy(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          حذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteWebhookId(null)}
                          className="px-1 py-0.5 text-[11px] text-slate-500"
                        >
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={whBusy}
                        aria-label={`حذف ${w.name}`}
                        onClick={() => setConfirmDeleteWebhookId(w.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Webhook Delivery Log + Agent Security Policy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">سجل تسليمات Webhook ({deliveries.length})</h3>
          {deliveries.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد تسليمات مسجلة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs max-h-40 overflow-y-auto">
              {deliveries.slice(0, 10).map((d) => (
                <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {d.event_type} · {d.ok ? `HTTP ${d.http_status}` : d.error_message || 'فشل'}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-tabular">{d.delivered_at}</div>
                  </div>
                  <span className={d.ok ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                    {d.ok ? 'ناجح' : 'فاشل'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">سياسة صلاحيات الوكلاء الخارجيين (Agent Safety)</h3>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                ['readonly', AGENT_PROFILE_LABELS.readonly],
                ['safe', AGENT_PROFILE_LABELS.safe],
                ['standard', AGENT_PROFILE_LABELS.standard],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                disabled={agentSaving}
                onClick={async () => {
                  setAgentSaving(true);
                  setError('');
                  setNotice('');
                  try {
                    const r = await apiFetch('/api/ops/platform/agent-safety', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ profile: id }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) return setError(d.error || 'تعذر تحديث سياسة أمان الوكلاء.');
                    setAgentProfile(d.profile ?? id);
                    setNotice(`تم حفظ سياسة أمان الوكلاء (${label}) وتطبيقها فوراً على الخادم.`);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'تعذر حفظ السياسة.');
                  } finally {
                    setAgentSaving(false);
                  }
                }}
                className={`px-3 py-1.5 rounded-lg border font-semibold disabled:opacity-50 ${agentProfile === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
            <div>• الوضع المحفوظ على الخادم: <strong>{AGENT_PROFILE_LABELS[agentProfile]}</strong></div>
            <div className="text-rose-700 font-semibold">• محظور دائماً عن جميع الوكلاء: تسجيل الدخول، استيراد/تصدير الجلسات النصية، وكلمات مرور التحقق بخطوتين (2FA)، والمسح الشامل.</div>
          </div>
        </section>
      </div>

      {/* External Telegram Alert Channel & Automation / Retention Settings */}
      {notif && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">قناة تنبيهات تيليغرام الخارجية (Bot API)</h3>
              </div>
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notif.telegramEnabled}
                  onChange={(e) => setNotif((p) => (p ? { ...p, telegramEnabled: e.target.checked } : p))}
                  className="accent-sky-600"
                />
                مفعّلة
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 text-slate-700 sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span>توكن البوت {notif.telegramBotTokenMasked ? `(محفوظ: ${notif.telegramBotTokenMasked})` : '(غير مضبوط)'}</span>
                  {notif.telegramBotTokenMasked &&
                    (confirmClearBotToken ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={notifBusy}
                          onClick={async () => {
                            const parsed = parseAndValidateAutomationDrafts();
                            if (!parsed) return;
                            setNotifBusy(true);
                            setError('');
                            setNotice('');
                            try {
                              const r = await apiFetch('/api/ops/platform/notifications', {
                                method: 'PUT',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  telegramEnabled: false,
                                  clearTelegramBotToken: true,
                                  telegramChatId: notif.telegramChatId.trim(),
                                  minSeverity: notif.minSeverity,
                                  autoBackupEnabled: notif.autoBackupEnabled,
                                  autoBackupIntervalHours: parsed.hours,
                                  retentionDays: parsed.days,
                                  autoGraduateWarming: notif.autoGraduateWarming,
                                  autoPollForwarders: notif.autoPollForwarders,
                                }),
                              });
                              const d = await r.json().catch(() => ({}));
                              if (!r.ok) return setError(d.error || 'تعذر مسح توكن البوت.');
                              syncNotifState(d.settings);
                              setBotTokenDraft('');
                              setConfirmClearBotToken(false);
                              setNotice('تم مسح توكن البوت المخزن وتعطيل قناة التنبيهات الخارجية.');
                            } catch (err) {
                              setError(err instanceof Error ? err.message : 'تعذر مسح توكن البوت.');
                            } finally {
                              setNotifBusy(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          تأكيد المسح
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearBotToken(false)}
                          className="px-1.5 py-0.5 text-[11px] text-slate-500"
                        >
                          تراجع
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearBotToken(true)}
                        className="text-[11px] text-rose-700 font-semibold hover:underline"
                      >
                        مسح التوكن المخزن
                      </button>
                    ))}
                </div>
                <input
                  type="password"
                  placeholder={notif.telegramBotTokenMasked ? 'اتركه فارغاً للإبقاء على التوكن الحالي' : '123456789:AA...'}
                  value={botTokenDraft}
                  onChange={(e) => setBotTokenDraft(e.target.value)}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <label className="space-y-1 text-slate-700">
                <span>معرّف المحادثة (chat_id)</span>
                <input
                  type="text"
                  placeholder="مثال: -1001234567890"
                  value={notif.telegramChatId}
                  onChange={(e) => setNotif((p) => (p ? { ...p, telegramChatId: e.target.value } : p))}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
              <label className="space-y-1 text-slate-700">
                <span>الحد الأدنى للخطورة</span>
                <select
                  value={notif.minSeverity}
                  onChange={(e) =>
                    setNotif((p) =>
                      p ? { ...p, minSeverity: e.target.value as NotificationSettings['minSeverity'] } : p
                    )
                  }
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="info">الكل (معلومات فأعلى)</option>
                  <option value="warning">تحذيرات وحرج</option>
                  <option value="critical">حرج فقط</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={notifBusy}
                onClick={async () => {
                  const parsed = parseAndValidateAutomationDrafts();
                  if (!parsed) return;
                  setNotifBusy(true);
                  setError('');
                  setNotice('');
                  try {
                    const r = await apiFetch('/api/ops/platform/notifications', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        telegramEnabled: notif.telegramEnabled,
                        telegramBotToken: botTokenDraft.trim() || undefined,
                        telegramChatId: notif.telegramChatId.trim(),
                        minSeverity: notif.minSeverity,
                        autoBackupEnabled: notif.autoBackupEnabled,
                        autoBackupIntervalHours: parsed.hours,
                        retentionDays: parsed.days,
                        autoGraduateWarming: notif.autoGraduateWarming,
                        autoPollForwarders: notif.autoPollForwarders,
                      }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) return setError(d.error || 'تعذر حفظ إعدادات التنبيهات.');
                    syncNotifState(d.settings);
                    setBotTokenDraft('');
                    setNotice('تم حفظ إعدادات قناة التنبيهات والأتمتة بنجاح.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات التنبيهات.');
                  } finally {
                    setNotifBusy(false);
                  }
                }}
                className="h-9 px-4 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                حفظ الإعدادات
              </button>
              <button
                type="button"
                disabled={notifBusy}
                onClick={async () => {
                  setNotifBusy(true);
                  setError('');
                  setNotice('');
                  try {
                    const r = await apiFetch('/api/ops/platform/notifications/test', { method: 'POST' });
                    const d = await r.json().catch(() => ({}));
                    if (!r.ok) return setError(d.error || 'فشل إرسال رسالة الاختبار.');
                    setNotice('تم إرسال رسالة الاختبار إلى محادثة تيليغرام بنجاح.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'فشل إرسال رسالة الاختبار.');
                  } finally {
                    setNotifBusy(false);
                  }
                }}
                className="h-9 px-4 rounded-lg border border-sky-300 bg-sky-50 text-sky-800 font-semibold hover:bg-sky-100 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                إرسال رسالة اختبار
              </button>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">الأتمتة الدورية وسياسة الاحتفاظ بالسجلات</h3>
            </div>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notif.autoGraduateWarming}
                  onChange={(e) => setNotif((p) => (p ? { ...p, autoGraduateWarming: e.target.checked } : p))}
                  className="accent-sky-600"
                />
                ترقية الحسابات تلقائياً من «تسخين» إلى «نشط» فور إتمام خطة التسخين
              </label>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notif.autoBackupEnabled}
                  onChange={(e) => setNotif((p) => (p ? { ...p, autoBackupEnabled: e.target.checked } : p))}
                  className="accent-sky-600"
                />
                جدولة النسخ الاحتياطي التلقائي الفعلي (SQLite backup)
              </label>
              <label className="flex items-start gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notif.autoPollForwarders}
                  onChange={(e) => setNotif((p) => (p ? { ...p, autoPollForwarders: e.target.checked } : p))}
                  className="accent-sky-600 mt-0.5"
                />
                <span>
                  سحب وتحويل المنشورات تلقائياً (Forwarders Polling)
                  <span className="block text-[11px] text-slate-500">
                    يتطلب وجود جلسة MTProto متصلة فعلياً؛ يُتجاوز تلقائياً عند غياب الجلسات النشطة.
                  </span>
                </span>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-slate-700">
                <span>فترة النسخ الاحتياطي (1–168 ساعة)</span>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={backupHoursDraft}
                  onChange={(e) => setBackupHoursDraft(e.target.value)}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
              <label className="space-y-1 text-slate-700">
                <span>مدة الاحتفاظ بالسجلات (7–3650 يوم)</span>
                <input
                  type="number"
                  min={7}
                  max={3650}
                  value={retentionDaysDraft}
                  onChange={(e) => setRetentionDaysDraft(e.target.value)}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
              <div>آخر نسخ تلقائي: <span className="font-mono-tabular">{notif.lastAutoBackupAt || 'لم يُنفَّذ بعد'}</span></div>
              <div>آخر تقليم سجلات: <span className="font-mono-tabular">{notif.lastRetentionPruneAt || 'لم يُنفَّذ بعد'}</span></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={notifBusy}
                onClick={async () => {
                  const parsed = parseAndValidateAutomationDrafts();
                  if (!parsed) return;
                  setNotifBusy(true);
                  setError('');
                  setNotice('');
                  try {
                    const r = await apiFetch('/api/ops/platform/notifications', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        telegramEnabled: notif.telegramEnabled,
                        telegramChatId: notif.telegramChatId.trim(),
                        minSeverity: notif.minSeverity,
                        autoBackupEnabled: notif.autoBackupEnabled,
                        autoBackupIntervalHours: parsed.hours,
                        retentionDays: parsed.days,
                        autoGraduateWarming: notif.autoGraduateWarming,
                        autoPollForwarders: notif.autoPollForwarders,
                      }),
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok) {
                      syncNotifState(d.settings);
                      setNotice('تم حفظ سياسة الأتمتة والاحتفاظ.');
                    } else {
                      setError(d.error || 'تعذر الحفظ.');
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'تعذر حفظ سياسة الأتمتة والاحتفاظ.');
                  } finally {
                    setNotifBusy(false);
                  }
                }}
                className="h-9 px-4 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                حفظ السياسة
              </button>
              {confirmPrune ? (
                <div className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-900">
                  <span>سيُحذف كل سجل أقدم من <strong>{notif.retentionDays}</strong> يوماً نهائياً. تأكيد؟</span>
                  <button
                    type="button"
                    disabled={notifBusy}
                    onClick={async () => {
                      setNotifBusy(true);
                      setError('');
                      setNotice('');
                      try {
                        const r = await apiFetch('/api/ops/platform/retention/prune-now', { method: 'POST' });
                        const d = await r.json().catch(() => ({}));
                        if (r.ok) {
                          syncNotifState(d.settings);
                          const pruned = d.result ?? {};
                          const total = Object.values(pruned).reduce((acc: number, v) => acc + (typeof v === 'number' ? v : 0), 0);
                          setConfirmPrune(false);
                          setNotice(`اكتمل تقليم السجلات المنتهية (حُذف ${total} سجل أقدم من ${notif.retentionDays} يوماً).`);
                        } else {
                          setError(d.error || 'تعذر تنفيذ التقليم.');
                        }
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'تعذر تنفيذ التقليم.');
                      } finally {
                        setNotifBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded bg-rose-600 text-white font-semibold disabled:opacity-50"
                  >
                    تأكيد التقليم
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPrune(false)}
                    className="h-8 px-2.5 rounded border border-slate-300 bg-white text-slate-700"
                  >
                    تراجع
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={notifBusy}
                  onClick={() => setConfirmPrune(true)}
                  className="h-9 px-4 rounded-lg border border-slate-300 text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-50"
                >
                  تقليم السجلات الآن
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
