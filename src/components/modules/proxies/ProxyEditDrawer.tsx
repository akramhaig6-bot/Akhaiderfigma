import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Save, ShieldAlert, X } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { ProxyNode } from '../../../types/omni';

export interface ProxyPoolOption {
  id: string;
  name: string;
}

export interface ProxyProviderOption {
  id: string;
  name: string;
}

interface ProxyEditDrawerProps {
  proxy: ProxyNode | null;
  pools: ProxyPoolOption[];
  providers: ProxyProviderOption[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

export const ProxyEditDrawer: React.FC<ProxyEditDrawerProps> = ({
  proxy,
  pools,
  providers,
  onClose,
  onSaved,
}) => {
  const [protocol, setProtocol] = useState<'SOCKS5' | 'HTTP' | 'MTProto'>('SOCKS5');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('1080');
  const [country, setCountry] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [clearCredentials, setClearCredentials] = useState(false);

  const [poolId, setPoolId] = useState('');
  const [providerId, setProviderId] = useState('');
  const [proxyType, setProxyType] = useState<'residential' | 'mobile' | 'isp' | 'datacenter'>('datacenter');
  const [reputationScore, setReputationScore] = useState(80);
  const [expiresAt, setExpiresAt] = useState('');
  const [monthlyCostUsd, setMonthlyCostUsd] = useState('0');
  const [tagsText, setTagsText] = useState('');
  const [quarantineReason, setQuarantineReason] = useState('');
  const [disabled, setDisabled] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!proxy) return;
    setProtocol(proxy.protocol);
    setHost(proxy.host);
    setPort(String(proxy.port));
    setCountry(proxy.country || '');
    setUsername('');
    setPassword('');
    setSecret('');
    setClearCredentials(false);
    setPoolId(proxy.poolId || '');
    setProviderId(proxy.providerId || '');
    setProxyType(
      proxy.proxyType === 'residential' || proxy.proxyType === 'mobile' || proxy.proxyType === 'isp'
        ? proxy.proxyType
        : 'datacenter'
    );
    setReputationScore(proxy.reputationScore ?? 80);
    setExpiresAt(proxy.expiresAt ? proxy.expiresAt.slice(0, 10) : '');
    setMonthlyCostUsd(String(proxy.monthlyCostUsd ?? 0));
    setTagsText((proxy.tags ?? []).join(', '));
    setQuarantineReason(proxy.quarantineReason || '');
    setDisabled(Boolean(proxy.disabled));
    setError('');
  }, [proxy]);

  if (!proxy) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const numPort = Number(port);
    if (!host.trim() || !Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
      setError('يرجى إدخال عنوان Host صالح ومنفذ Port بين 1 و 65535.');
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        protocol,
        host: host.trim(),
        port: numPort,
        country: country.trim() || 'خارجي',
        clearCredentials,
        poolId: poolId || null,
        providerId: providerId || null,
        proxyType,
        reputationScore: Math.max(0, Math.min(100, Number(reputationScore) || 0)),
        expiresAt: expiresAt ? expiresAt : null,
        monthlyCostUsd: Math.max(0, Number(monthlyCostUsd) || 0),
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        quarantineReason: quarantineReason.trim() || null,
        disabled,
      };
      if (!clearCredentials) {
        if (username.trim()) payload.username = username.trim();
        if (password.trim()) payload.password = password.trim();
        if (secret.trim()) payload.secret = secret.trim();
      }

      const res = await apiFetch(`/api/proxies/${encodeURIComponent(proxy.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ تعديلات البروكسي.');
      await onSaved(`تم تحديث البروكسي ${host.trim()}:${numPort} بنجاح.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="تعديل بيانات البروكسي">
      <div className="w-full max-w-lg bg-white h-full shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div>
            <h3 className="text-base font-bold text-slate-900">تعديل البروكسي والبيانات التشغيلية</h3>
            <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">{proxy.protocol}://{proxy.host}:{proxy.port}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة التعديل"
            className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Connection section */}
          <div className="space-y-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
            <div className="font-semibold text-slate-900">إعدادات الاتصال</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="text-slate-600">البروتوكول</span>
                <select
                  value={protocol}
                  onChange={(e) => setProtocol(e.target.value as 'SOCKS5' | 'HTTP' | 'MTProto')}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="SOCKS5">SOCKS5</option>
                  <option value="HTTP">HTTP</option>
                  <option value="MTProto">MTProto</option>
                </select>
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-slate-600">العنوان Host / IP</span>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-slate-600">المنفذ Port</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">الدولة</span>
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="مثال: SA أو Germany"
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </label>
            </div>
            {protocol === 'HTTP' && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>تحذير: بروتوكول HTTP غير مدعوم مباشرة لاتصالات MTProto في تيليغرام. يُفضّل استخدام SOCKS5 أو MTProto للحسابات النشطة.</span>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 font-medium">تحديث بيانات الاعتماد (اتركها فارغة للإبقاء على الحالية)</span>
                <label className="flex items-center gap-1.5 text-rose-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearCredentials}
                    onChange={(e) => setClearCredentials(e.target.checked)}
                  />
                  <span>مسح بيانات الاعتماد</span>
                </label>
              </div>
              {!clearCredentials && (
                protocol === 'MTProto' ? (
                  <input
                    type="text"
                    placeholder={proxy.secret ? 'مفتاح Secret جديد (اتركه فارغاً للإبقاء على الحالي)' : '32+ hex أو dd... أو ee...'}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      placeholder={proxy.usernameMasked ? `مستخدم جديد (الحالي: ${proxy.usernameMasked})` : 'اسم المستخدم'}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                    />
                    <input
                      type="password"
                      placeholder={proxy.hasAuth ? 'كلمة مرور جديدة (مخزنة حالياً)' : 'كلمة المرور'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                    />
                  </div>
                )
              )}
            </div>
          </div>

          {/* Organization / metadata */}
          <div className="space-y-3 p-3.5 rounded-xl border border-slate-200">
            <div className="font-semibold text-slate-900">التصنيف والمجمع والمزود</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-slate-600">مجمع البروكسيات (Pool)</span>
                <select
                  value={poolId}
                  onChange={(e) => setPoolId(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="">بدون مجمع</option>
                  {pools.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">المزود (Provider)</span>
                <select
                  value={providerId}
                  onChange={(e) => setProviderId(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="">بدون مزود</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">نوع البروكسي</span>
                <select
                  value={proxyType}
                  onChange={(e) => setProxyType(e.target.value as 'residential' | 'mobile' | 'isp' | 'datacenter')}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="residential">سكني (Residential)</option>
                  <option value="mobile">جوال (Mobile 4G/5G)</option>
                  <option value="isp">مزود ثابت (ISP)</option>
                  <option value="datacenter">مركز بيانات (Datacenter)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">تاريخ الانتهاء</span>
                <input
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">التكلفة الشهرية ($)</span>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={monthlyCostUsd}
                  onChange={(e) => setMonthlyCostUsd(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">درجة السمعة ({reputationScore}/100)</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={reputationScore}
                  onChange={(e) => setReputationScore(Number(e.target.value))}
                  className="w-full mt-2"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">الوسوم (مفصولة بفاصلة)</span>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="saudi, high-trust, backup"
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </label>
          </div>

          {/* Quarantine & Disable */}
          <div className="space-y-3 p-3.5 rounded-xl border border-amber-200 bg-amber-50/40">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              <span>الحجر والتعطيل</span>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">سبب الحجر (اتركه فارغاً لرفع الحجر وإعادته للتشغيل)</span>
              <input
                type="text"
                value={quarantineReason}
                onChange={(e) => setQuarantineReason(e.target.value)}
                placeholder="لا يوجد حجر"
                className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </label>
            {quarantineReason.trim() && (
              <button
                type="button"
                onClick={() => setQuarantineReason('')}
                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>رفع الحجر عن هذا البروكسي</span>
              </button>
            )}
            <label className="flex items-center gap-2 text-slate-800 font-medium cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={disabled}
                onChange={(e) => setDisabled(e.target.checked)}
              />
              <span>تعطيل البروكسي مؤقتاً (يُستبعد من التوزيع والاتصالات الجديدة)</span>
            </label>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-medium"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>{busy ? 'جاري الحفظ...' : 'حفظ التغييرات'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
