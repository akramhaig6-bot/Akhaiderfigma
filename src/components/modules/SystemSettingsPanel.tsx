import React, { useCallback, useEffect, useState } from 'react';
import { Bot, CheckCircle2, Cpu, RefreshCw, Save, Shield, Wallet } from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import type { AiProvider, CaptchaProvider, ExtendedSystemSettings } from '../../types/omni';

interface SystemSettingsPanelProps {
  onRefreshState: () => Promise<void>;
}

const CLIENT_VERSIONS = ['10.14.5', '10.13.2', '10.12.0', '5.2.3 x64', '5.1.7 x64'];

const DEFAULT_MODEL_BY_PROVIDER: Record<AiProvider, string> = {
  gemini: 'gemini-4-hydrogen',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-latest',
  custom: 'custom-model',
};

export const SystemSettingsPanel: React.FC<SystemSettingsPanelProps> = ({ onRefreshState }) => {
  const [settings, setSettings] = useState<ExtendedSystemSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [checkingBalance, setCheckingBalance] = useState(false);

  const [captchaKeyInput, setCaptchaKeyInput] = useState('');
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [savedCaptchaProvider, setSavedCaptchaProvider] = useState<CaptchaProvider | null>(null);
  const [confirmClearKey, setConfirmClearKey] = useState<'captcha' | 'ai' | null>(null);

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [balanceNotice, setBalanceNotice] = useState('');
  const [updateNotice, setUpdateNotice] = useState('');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/system/settings');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل إعدادات النظام.');
      const loaded = data.settings as ExtendedSystemSettings;
      setSettings(loaded);
      setSavedCaptchaProvider(loaded.captchaProvider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const delayRangeInvalid =
    settings !== null &&
    Number.isFinite(settings.globalDelayMinMs) &&
    Number.isFinite(settings.globalDelayMaxMs) &&
    settings.globalDelayMinMs > settings.globalDelayMaxMs;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError('');
    setNotice('');

    const numericFields: Array<[string, number]> = [
      ['مهلة الاتصال', settings.connectionTimeoutMs],
      ['محاولات إعادة الاتصال', settings.proxyRetryCount],
      ['الحد الأقصى للمسارات المتوازية', settings.maxParallelWorkers],
      ['أدنى تأخير عشوائي', settings.globalDelayMinMs],
      ['أقصى تأخير عشوائي', settings.globalDelayMaxMs],
      ['سقف أخطاء FloodWait', settings.floodWaitErrorCap],
    ];
    for (const [label, val] of numericFields) {
      if (!Number.isFinite(val)) {
        setError(`يرجى إدخال قيمة رقمية صالحة لحقل «${label}».`);
        return;
      }
    }
    if (settings.globalDelayMinMs > settings.globalDelayMaxMs) {
      setError('أدنى تأخير عشوائي يجب أن يكون أقل من أو يساوي أقصى تأخير عشوائي.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch('/api/system/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectionTimeoutMs: settings.connectionTimeoutMs,
          proxyRetryCount: settings.proxyRetryCount,
          maxParallelWorkers: settings.maxParallelWorkers,
          globalDelayMinMs: settings.globalDelayMinMs,
          globalDelayMaxMs: settings.globalDelayMaxMs,
          clientVersion: settings.clientVersion,
          autoUpdateCheck: settings.autoUpdateCheck,
          autoProxyRotation: settings.autoProxyRotation,
          floodWaitErrorCap: settings.floodWaitErrorCap,
          logsSavePath: settings.logsSavePath,
          captchaProvider: settings.captchaProvider,
          captchaApiKey: captchaKeyInput.trim() || undefined,
          aiProvider: settings.aiProvider,
          aiModel: settings.aiModel,
          aiBaseUrl: settings.aiBaseUrl,
          aiApiKey: aiKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات.');
      const updated = data.settings as ExtendedSystemSettings;
      setSettings(updated);
      setSavedCaptchaProvider(updated.captchaProvider);
      setCaptchaKeyInput('');
      setAiKeyInput('');
      setNotice('تم حفظ إعدادات النظام وتشفير المفاتيح في قاعدة البيانات بنجاح.');
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckClientUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateNotice('');
    setError('');
    try {
      const res = await apiFetch('/api/system/check-updates', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص التحديثات.');
      const checkedIso = (data.settings as ExtendedSystemSettings)?.lastUpdateCheckIso;
      const latestVer = String(data.latestClientVersion || '10.14.5');
      if (checkedIso) {
        setSettings((prev) => (prev ? { ...prev, lastUpdateCheckIso: checkedIso } : prev));
      }
      const selectedVer = settings?.clientVersion || latestVer;
      const isOutdated = selectedVer !== latestVer && selectedVer !== '5.2.3 x64';
      const localNote = data.updateCheckMode === 'local_reference' ? ' (مقارنة محلية مرجعية دون اتصال خارجي)' : '';
      setUpdateNotice(
        isOutdated
          ? `الإصدار المرجعي المحلي الأحدث هو ${latestVer}${localNote}.`
          : `إصدارك يطابق المرجع المحلي المعتمد (${latestVer})${localNote}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فحص التحديثات.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleClearStoredKey = async (target: 'captcha' | 'ai') => {
    if (!settings) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/system/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target === 'captcha' ? { clearCaptchaApiKey: true } : { clearAiApiKey: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر مسح المفتاح.');
      const updated = data.settings as ExtendedSystemSettings;
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              hasCaptchaApiKey: updated.hasCaptchaApiKey,
              captchaApiKeyMasked: updated.captchaApiKeyMasked,
              hasAiApiKey: updated.hasAiApiKey,
              aiApiKeyMasked: updated.aiApiKeyMasked,
            }
          : updated
      );
      setConfirmClearKey(null);
      setNotice(target === 'captcha' ? 'تم مسح مفتاح الكابتشا المخزن.' : 'تم مسح مفتاح المزود البديل المخزن.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر مسح المفتاح.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckCaptchaBalance = async () => {
    if (!settings) return;
    setBalanceNotice('');
    setError('');
    if (
      savedCaptchaProvider &&
      settings.captchaProvider !== savedCaptchaProvider &&
      !captchaKeyInput.trim()
    ) {
      setError(
        `لقد غيّرت مزود الكابتشا من «${savedCaptchaProvider}» إلى «${settings.captchaProvider}» دون حفظ أو إدخال مفتاح جديد. أدخل مفتاح المزود الجديد أولاً قبل فحص الرصيد.`
      );
      return;
    }
    setCheckingBalance(true);
    try {
      const res = await apiFetch('/api/system/captcha-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: settings.captchaProvider,
          apiKey: captchaKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'تعذر جلب رصيد الكابتشا.');
      }
      setBalanceNotice(`الرصيد المتاح في ${data.provider}: $${Number(data.balance).toFixed(3)} ${data.currency || 'USD'}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل فحص رصيد الكابتشا.');
    } finally {
      setCheckingBalance(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
        جاري تحميل إعدادات النظام...
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-xs text-rose-800">
        {error || 'تعذر تحميل إعدادات النظام.'}
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">إعدادات النظام الموسعة والتشغيل</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            ضبط مهلات الشبكة، التدوير التلقائي للبروكسي، سقف FloodWait، مفاتيح الكابتشا، ومزودات الذكاء الاصطناعي.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات النظام'}</span>
        </button>
      </div>

      {/* Section 01: Network, Concurrency & Delays */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Cpu className="w-4 h-4 text-sky-600" />
          <span>01. الشبكة والتوازي والتأخير العام</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label htmlFor="sys-timeout" className="block text-xs font-medium text-slate-700 mb-1">
              مهلة الاتصال (ms)
            </label>
            <input
              id="sys-timeout"
              type="number"
              min={1000}
              max={60000}
              step={250}
              value={settings.connectionTimeoutMs}
              onChange={(e) => setSettings({ ...settings, connectionTimeoutMs: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="sys-retries" className="block text-xs font-medium text-slate-700 mb-1">
              محاولات إعادة الاتصال
            </label>
            <input
              id="sys-retries"
              type="number"
              min={0}
              max={10}
              value={settings.proxyRetryCount}
              onChange={(e) => setSettings({ ...settings, proxyRetryCount: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="sys-workers" className="block text-xs font-medium text-slate-700 mb-1">
              الحد الأقصى للمسارات المتوازية
            </label>
            <input
              id="sys-workers"
              type="number"
              min={1}
              max={64}
              value={settings.maxParallelWorkers}
              onChange={(e) => setSettings({ ...settings, maxParallelWorkers: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="sys-delay-min" className="block text-xs font-medium text-slate-700 mb-1">
              أدنى تأخير عشوائي (ms)
            </label>
            <input
              id="sys-delay-min"
              type="number"
              min={100}
              max={120000}
              step={100}
              value={settings.globalDelayMinMs}
              onChange={(e) => setSettings({ ...settings, globalDelayMinMs: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="sys-delay-max" className="block text-xs font-medium text-slate-700 mb-1">
              أقصى تأخير عشوائي (ms)
            </label>
            <input
              id="sys-delay-max"
              type="number"
              min={100}
              max={120000}
              step={100}
              value={settings.globalDelayMaxMs}
              onChange={(e) => setSettings({ ...settings, globalDelayMaxMs: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>
        </div>

        {delayRangeInvalid && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            تنبيه: أدنى تأخير عشوائي ({settings.globalDelayMinMs} ms) أكبر من أقصى تأخير عشوائي ({settings.globalDelayMaxMs} ms). يجب تصحيح النطاق قبل الحفظ.
          </div>
        )}

        <label className="inline-flex items-center gap-2 min-h-[40px] text-xs font-medium text-slate-800 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.autoProxyRotation}
            onChange={(e) => setSettings({ ...settings, autoProxyRotation: e.target.checked })}
            className="w-4 h-4 accent-sky-600"
          />
          <span>التدوير التلقائي للبروكسي عند فشل أو سقوط الاتصال (Auto Proxy Rotation on Fail)</span>
        </label>
      </div>

      {/* Section 02: Client Version, FloodWait Cap & Logs */}
      <div className="space-y-4 pt-5 border-t border-slate-100">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Shield className="w-4 h-4 text-sky-600" />
          <span>02. عميل تيليغرام وسقف الأمان والسجلات</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="sys-client-ver" className="block text-xs font-medium text-slate-700 mb-1">
              إصدار عميل تيليغرام
            </label>
            <select
              id="sys-client-ver"
              value={settings.clientVersion}
              onChange={(e) => setSettings({ ...settings, clientVersion: e.target.value })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular bg-white"
            >
              {CLIENT_VERSIONS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={handleCheckClientUpdates}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              <span>فحص تحديثات العميل</span>
            </button>
          </div>

          <div>
            <label htmlFor="sys-flood-cap" className="block text-xs font-medium text-slate-700 mb-1">
              سقف أخطاء FloodWait قبل التجميد
            </label>
            <input
              id="sys-flood-cap"
              type="number"
              min={1}
              max={100}
              value={settings.floodWaitErrorCap}
              onChange={(e) => setSettings({ ...settings, floodWaitErrorCap: Number(e.target.value) })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="sys-logs-path" className="block text-xs font-medium text-slate-700 mb-1">
              مسار حفظ السجلات النصية
            </label>
            <input
              id="sys-logs-path"
              type="text"
              dir="ltr"
              value={settings.logsSavePath}
              onChange={(e) => setSettings({ ...settings, logsSavePath: e.target.value })}
              placeholder="data/logs"
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 min-h-[38px] text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.autoUpdateCheck}
              onChange={(e) => setSettings({ ...settings, autoUpdateCheck: e.target.checked })}
              className="w-4 h-4 accent-sky-600"
            />
            <span>تفعيل فحص التحديثات التلقائي لبروتوكول العميل</span>
          </label>
          {updateNotice && <span className="text-xs text-sky-700 font-medium">{updateNotice}</span>}
        </div>
      </div>

      {/* Section 03: Captcha & Multi-AI Providers */}
      <div className="space-y-4 pt-5 border-t border-slate-100">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Bot className="w-4 h-4 text-sky-600" />
          <span>03. مزودات حل الكابتشا والذكاء الاصطناعي</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label htmlFor="sys-captcha-provider" className="block text-xs font-medium text-slate-700 mb-1">
              مزود حل الكابتشا
            </label>
            <select
              id="sys-captcha-provider"
              value={settings.captchaProvider}
              onChange={(e) => setSettings({ ...settings, captchaProvider: e.target.value as CaptchaProvider })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="2captcha">2Captcha</option>
              <option value="anti-captcha">Anti-Captcha</option>
              <option value="capmonster">CapMonster Cloud</option>
            </select>
          </div>

          <div className="lg:col-span-6">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="sys-captcha-key" className="block text-xs font-medium text-slate-700">
                مفتاح API للكابتشا{' '}
                {settings.hasCaptchaApiKey && (
                  <span className="font-mono-tabular text-emerald-700 font-normal">
                    (محفوظ ومشفر: {settings.captchaApiKeyMasked})
                  </span>
                )}
              </label>
              {settings.hasCaptchaApiKey &&
                (confirmClearKey === 'captcha' ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleClearStoredKey('captcha')}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                    >
                      تأكيد المسح
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearKey(null)}
                      className="text-[11px] text-slate-500 hover:underline"
                    >
                      تراجع
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearKey('captcha')}
                    className="text-[11px] font-medium text-rose-700 hover:underline"
                  >
                    مسح المفتاح
                  </button>
                ))}
            </div>
            <input
              id="sys-captcha-key"
              type="password"
              dir="ltr"
              value={captchaKeyInput}
              onChange={(e) => setCaptchaKeyInput(e.target.value)}
              placeholder={settings.hasCaptchaApiKey ? 'أدخل مفتاحاً جديداً لاستبدال الحالي...' : 'أدخل مفتاح API هنا...'}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>

          <div className="lg:col-span-3">
            <button
              type="button"
              disabled={checkingBalance}
              onClick={handleCheckCaptchaBalance}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center justify-center gap-1.5"
            >
              <Wallet className="w-3.5 h-3.5 text-emerald-600" />
              <span>{checkingBalance ? 'جاري الفحص...' : 'فحص رصيد الكابتشا'}</span>
            </button>
          </div>
        </div>

        {balanceNotice && (
          <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{balanceNotice}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <div>
            <label htmlFor="sys-ai-provider" className="block text-xs font-medium text-slate-700 mb-1">
              مزود الذكاء الاصطناعي
            </label>
            <select
              id="sys-ai-provider"
              value={settings.aiProvider}
              onChange={(e) => {
                const nextProv = e.target.value as AiProvider;
                setSettings({
                  ...settings,
                  aiProvider: nextProv,
                  aiModel: DEFAULT_MODEL_BY_PROVIDER[nextProv],
                });
              }}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="gemini">Google Gemini (الافتراضي)</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="custom">مزود مخصص (OpenAI-Compatible)</option>
            </select>
          </div>

          <div>
            <label htmlFor="sys-ai-model" className="block text-xs font-medium text-slate-700 mb-1">
              النموذج النشط (Model)
            </label>
            <input
              id="sys-ai-model"
              type="text"
              dir="ltr"
              value={settings.aiModel}
              onChange={(e) => setSettings({ ...settings, aiModel: e.target.value })}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
            />
          </div>

          <div>
            <label htmlFor="sys-ai-baseurl" className="block text-xs font-medium text-slate-700 mb-1">
              رابط Endpoint (اختياري)
            </label>
            <input
              id="sys-ai-baseurl"
              type="text"
              dir="ltr"
              value={settings.aiBaseUrl || ''}
              onChange={(e) => setSettings({ ...settings, aiBaseUrl: e.target.value })}
              placeholder="https://api.openai.com/v1"
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="sys-ai-key" className="block text-xs font-medium text-slate-700">
                مفتاح المزود البديل{' '}
                {settings.hasAiApiKey && (
                  <span className="font-mono-tabular text-emerald-700 font-normal">({settings.aiApiKeyMasked})</span>
                )}
              </label>
              {settings.hasAiApiKey &&
                (confirmClearKey === 'ai' ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleClearStoredKey('ai')}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                    >
                      تأكيد
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearKey(null)}
                      className="text-[11px] text-slate-500 hover:underline"
                    >
                      تراجع
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearKey('ai')}
                    className="text-[11px] font-medium text-rose-700 hover:underline"
                  >
                    مسح
                  </button>
                ))}
            </div>
            <input
              id="sys-ai-key"
              type="password"
              dir="ltr"
              value={aiKeyInput}
              onChange={(e) => setAiKeyInput(e.target.value)}
              placeholder={settings.aiProvider === 'gemini' ? 'يستخدم GEMINI_API_KEY تلقائياً' : 'أدخل مفتاح المزود...'}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>
        </div>
      </div>

      {notice && <div className="text-xs text-emerald-700 font-medium">{notice}</div>}
      {error && <div className="text-xs text-rose-700 font-medium">{error}</div>}
    </form>
  );
};
