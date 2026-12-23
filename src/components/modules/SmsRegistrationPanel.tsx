import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, RefreshCw, Smartphone, Wallet, XCircle } from 'lucide-react';
import { SMS_COUNTRIES, type SmsProviderId } from '../../engine/accountVaultLogic';
import { apiFetch } from '../../lib/apiClient';
import type {
  ApiKeyEntry,
  DeviceFingerprintRecord,
  ProxyNode,
  SmsProviderConfigSummary,
  SmsRegistrationTask,
} from '../../types/omni';

interface SmsRegistrationPanelProps {
  apiKeys: ApiKeyEntry[];
  fingerprints: DeviceFingerprintRecord[];
  proxies: ProxyNode[];
  onRefreshState: () => Promise<void>;
}

const PROVIDERS: Array<{ id: SmsProviderId; label: string }> = [
  { id: 'sms-activate', label: 'SMS-Activate' },
  { id: '5sim', label: '5SIM.net' },
  { id: 'vak-sms', label: 'VAK-SMS' },
];

const STATUS_LABELS: Record<SmsRegistrationTask['status'], { text: string; cls: string }> = {
  pending_sms: { text: 'بانتظار وصول رمز SMS', cls: 'text-amber-700' },
  code_received: { text: 'تم استلام الرمز', cls: 'text-sky-700' },
  completed: { text: 'مكتمل ومضاف للخزينة', cls: 'text-emerald-700' },
  cancelled: { text: 'ملغى', cls: 'text-slate-500' },
  error: { text: 'فشل', cls: 'text-rose-700' },
};

export const SmsRegistrationPanel: React.FC<SmsRegistrationPanelProps> = ({
  apiKeys,
  fingerprints,
  proxies,
  onRefreshState,
}) => {
  const [provider, setProvider] = useState<SmsProviderId>('sms-activate');
  const [config, setConfig] = useState<SmsProviderConfigSummary | null>(null);
  const [tasks, setTasks] = useState<SmsRegistrationTask[]>([]);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [balanceText, setBalanceText] = useState('');

  const [country, setCountry] = useState('sa');
  const [operator, setOperator] = useState('any');
  const [apiKeyId, setApiKeyId] = useState(apiKeys[0]?.id ?? '');
  const [fingerprintId, setFingerprintId] = useState('');
  const [proxyId, setProxyId] = useState('');
  const [residentialProxyMode, setResidentialProxyMode] = useState(false);
  const [password2fa, setPassword2fa] = useState('');
  const [twoFaWarning, setTwoFaWarning] = useState('');
  const [confirmClearKey, setConfirmClearKey] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);

  const [busyKey, setBusyKey] = useState(false);
  const [busyStart, setBusyStart] = useState(false);
  const [pollingId, setPollingId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const usableProxies = proxies.filter(
    (p) => (p.protocol === 'SOCKS5' || p.protocol === 'MTProto') && p.status !== 'dead'
  );

  const loadSmsData = useCallback(async (selectedProvider: SmsProviderId) => {
    try {
      const res = await apiFetch(`/api/sms/tasks?provider=${encodeURIComponent(selectedProvider)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'تعذر تحميل مهام التحقق عبر SMS.');
        return;
      }
      setConfig(data.config);
      setTasks(data.tasks ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بخادم مهام SMS.');
    }
  }, []);

  useEffect(() => {
    void loadSmsData(provider);
  }, [provider, loadSmsData]);

  const handleSaveProviderKey = async (clear = false) => {
    setBusyKey(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/sms/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: apiKeyInput, clear }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ إعدادات المزود.');
      setConfig(data.config);
      setApiKeyInput('');
      setConfirmClearKey(false);
      setNotice(clear ? 'تم مسح مفتاح مزود SMS المشفر.' : 'تم حفظ مفتاح مزود SMS بتشفير AES-256-GCM.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ المفتاح.');
    } finally {
      setBusyKey(false);
    }
  };

  const handleCheckBalance = async () => {
    setBusyKey(true);
    setError('');
    setBalanceText('');
    try {
      const res = await apiFetch('/api/sms/balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: apiKeyInput || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص الرصيد.');
      setBalanceText(`${data.balance} ${data.currency ?? ''}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالمزود.');
    } finally {
      setBusyKey(false);
    }
  };

  const handleStartRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proxyId && !residentialProxyMode) {
      setError('اختر بروكسي SOCKS5/MTProto سليماً أو فعّل وضع IP المنزلي صراحةً لتفادي كشف الخادم.');
      return;
    }
    setBusyStart(true);
    setError('');
    setNotice('');
    setTwoFaWarning('');
    try {
      const res = await apiFetch('/api/sms/register/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          country,
          operator: operator.trim() || 'any',
          apiKeyId: apiKeyId || apiKeys[0]?.id || '',
          fingerprintId: fingerprintId ? Number(fingerprintId) : null,
          proxyId: proxyId || null,
          residentialProxyMode,
          password2fa: password2fa.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.tasks) setTasks(data.tasks);
      if (!res.ok) throw new Error(data.error || 'تعذر بدء التسجيل التلقائي.');
      await onRefreshState();
      setNotice('تم شراء الرقم الافتراضي وإرسال رمز التحقق من تيليغرام. استخدم زر «التحقق من وصول الكود» لإتمام الربط.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل شراء الرقم أو إرسال الكود.');
    } finally {
      setBusyStart(false);
    }
  };

  const handlePollCode = async (taskId: number) => {
    setPollingId(taskId);
    setError('');
    setNotice('');
    setTwoFaWarning('');
    try {
      const res = await apiFetch(`/api/sms/register/${taskId}/poll`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.tasks) setTasks(data.tasks);
      if (!res.ok) throw new Error(data.error || 'لم يصل الرمز بعد.');
      if (data.twoFaWarning) setTwoFaWarning(String(data.twoFaWarning));
      if (data.waiting) {
        setNotice('الرسالة لم تصل من المزود بعد — حاول التحقق مرة أخرى بعد بضع ثوانٍ.');
      } else if (data.task?.status === 'completed') {
        await onRefreshState();
        setNotice(`تم استلام الرمز (${data.code ?? ''}) وإضافة الحساب الجديد إلى الخزينة بنجاح.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحقق من وصول الرمز.');
    } finally {
      setPollingId(null);
    }
  };

  const handleCancelActivation = async (taskId: number) => {
    setPollingId(taskId);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/sms/register/${taskId}/cancel`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.tasks) setTasks(data.tasks);
      if (!res.ok) throw new Error(data.error || 'تعذر إلغاء الطلب.');
      setConfirmCancelId(null);
      setNotice('تم إلغاء التفعيل واسترداد الرصيد لدى المزود.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إلغاء التفعيل.');
    } finally {
      setPollingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <KeyRound className="w-5 h-5 text-sky-600" />
            <span>إعداد مزود الأرقام الافتراضية (SMS Providers)</span>
          </div>
          {config?.hasApiKey && (
            <span className="text-xs font-mono-tabular text-emerald-700" dir="ltr">
              Saved: {config.apiKeyMasked}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label htmlFor="sms-provider" className="block text-xs font-medium text-slate-700 mb-1">
              المزود
            </label>
            <select
              id="sms-provider"
              value={provider}
              onChange={(e) => {
                setBalanceText('');
                setProvider(e.target.value as SmsProviderId);
              }}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="sms-apikey" className="block text-xs font-medium text-slate-700 mb-1">
              مفتاح API للمزود (يُحفظ مشفراً)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="sms-apikey"
                type="password"
                dir="ltr"
                placeholder={config?.hasApiKey ? config.apiKeyMasked : 'Paste provider API key...'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="flex-1 min-w-[180px] min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
              />
              <button
                type="button"
                disabled={busyKey}
                onClick={() => handleSaveProviderKey(false)}
                className="min-h-[42px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                حفظ المفتاح
              </button>
              <button
                type="button"
                disabled={busyKey}
                onClick={handleCheckBalance}
                className="min-h-[42px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
              >
                <Wallet className="w-3.5 h-3.5 text-sky-600" />
                <span>فحص الرصيد</span>
              </button>
              {config?.hasApiKey &&
                (confirmClearKey ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey}
                      onClick={() => handleSaveProviderKey(true)}
                      className="min-h-[42px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      تأكيد المسح
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearKey(false)}
                      className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey}
                    onClick={() => setConfirmClearKey(true)}
                    className="min-h-[42px] px-3 rounded-lg border border-slate-200 hover:bg-rose-50 text-xs text-rose-700"
                  >
                    مسح
                  </button>
                ))}
            </div>
          </div>
        </div>

        {balanceText && (
          <div className="text-xs text-emerald-700 font-medium">
            الرصيد المتاح لدى {provider}: <span className="font-mono-tabular font-semibold" dir="ltr">{balanceText}</span>
          </div>
        )}
      </div>

      <form onSubmit={handleStartRegistration} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Smartphone className="w-5 h-5 text-sky-600" />
          <span>شراء رقم افتراضي وبدء تسجيل حساب تيليغرام</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label htmlFor="sms-country" className="block text-xs font-medium text-slate-700 mb-1">
              الدولة المطلوبة
            </label>
            <select
              id="sms-country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {SMS_COUNTRIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.labelAr}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sms-operator" className="block text-xs font-medium text-slate-700 mb-1">
              المشغل (Operator)
            </label>
            <input
              id="sms-operator"
              type="text"
              dir="ltr"
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              placeholder="any"
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
            />
          </div>

          <div>
            <label htmlFor="sms-api-app" className="block text-xs font-medium text-slate-700 mb-1">
              مفتاح Telegram API
            </label>
            <select
              id="sms-api-app"
              value={apiKeyId || apiKeys[0]?.id || ''}
              onChange={(e) => setApiKeyId(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {apiKeys.length === 0 && <option value="">لا يوجد مفتاح API</option>}
              {apiKeys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.appTitle} ({k.apiId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sms-fp" className="block text-xs font-medium text-slate-700 mb-1">
              بصمة الجهاز (DB-15)
            </label>
            <select
              id="sms-fp"
              value={fingerprintId}
              onChange={(e) => setFingerprintId(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="">توليد بصمة تلقائية عشوائية</option>
              {fingerprints.map((fp) => (
                <option key={fp.id} value={String(fp.id)}>
                  {fp.name} ({fp.platform} · {fp.deviceModel})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sms-proxy" className="block text-xs font-medium text-slate-700 mb-1">
              البروكسي (SOCKS5 / MTProto سليم)
            </label>
            <select
              id="sms-proxy"
              value={proxyId}
              onChange={(e) => setProxyId(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="">اختر بروكسي...</option>
              {usableProxies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.protocol} · {p.host}:{p.port}
                </option>
              ))}
            </select>
            <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-amber-800 cursor-pointer">
              <input
                type="checkbox"
                checked={residentialProxyMode}
                onChange={(e) => setResidentialProxyMode(e.target.checked)}
              />
              <span>السماح باتصال IP المنزلي المباشر (بدلاً من البروكسي)</span>
            </label>
          </div>

          <div>
            <label htmlFor="sms-2fa" className="block text-xs font-medium text-slate-700 mb-1">
              كلمة مرور 2FA التلقائية بعد التسجيل (اختياري)
            </label>
            <input
              id="sms-2fa"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              value={password2fa}
              onChange={(e) => setPassword2fa(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs space-y-1">
            {notice && <div className="text-emerald-700 font-medium">{notice}</div>}
            {twoFaWarning && (
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                تحذير 2FA: {twoFaWarning}
              </div>
            )}
            {error && <div className="text-rose-700 font-medium">{error}</div>}
          </div>
          <button
            type="submit"
            disabled={busyStart}
            className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {busyStart ? 'جاري شراء الرقم والاتصال...' : 'شراء رقم وبدء التسجيل'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <div className="p-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">سجل عمليات التسجيل التلقائي عبر SMS</h3>
          <button
            type="button"
            onClick={() => loadSmsData(provider)}
            className="min-h-[34px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs text-slate-700 flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
        </div>

        {tasks.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">لا توجد عمليات تسجيل SMS منفذة بعد.</div>
        ) : (
          tasks.map((task) => {
            const st = STATUS_LABELS[task.status] ?? STATUS_LABELS.error;
            return (
              <div key={task.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono-tabular font-semibold text-slate-900" dir="ltr">
                      {task.phoneNumber}
                    </span>
                    <span className="text-xs text-slate-500">
                      · {task.provider} ({task.country.toUpperCase()})
                    </span>
                    <span className={`text-xs font-semibold ${st.cls}`}>· {st.text}</span>
                  </div>
                  <div className="text-slate-600 font-mono-tabular" dir="ltr">
                    ID: {task.activationId} · Cost: {task.cost}
                    {task.errorMessage ? ` · ${task.errorMessage}` : ''}
                  </div>
                </div>

                {task.status === 'pending_sms' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={pollingId === task.id}
                      onClick={() => handlePollCode(task.id)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{pollingId === task.id ? 'جاري الفحص...' : 'التحقق من وصول الكود'}</span>
                    </button>
                    {confirmCancelId === task.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={pollingId === task.id}
                          onClick={() => handleCancelActivation(task.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                        >
                          تأكيد الإلغاء والاسترداد
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelId(null)}
                          className="min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={pollingId === task.id}
                        onClick={() => setConfirmCancelId(task.id)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 flex items-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>إلغاء واسترداد</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
