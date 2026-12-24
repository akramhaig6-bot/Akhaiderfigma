import React, { useEffect, useState } from 'react';
import { Globe, Sparkles } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { FingerprintPlatform } from '../../../engine/accountVaultLogic';

interface GeoLocale {
  code: string;
  labelAr: string;
  timezone: string;
  langCode: string;
}

export const GeoFingerprintGeneratorCard: React.FC<{ onRefreshState: () => Promise<void> }> = ({ onRefreshState }) => {
  const [locales, setLocales] = useState<GeoLocale[]>([
    { code: '+966', labelAr: 'السعودية', timezone: 'Asia/Riyadh', langCode: 'ar' },
    { code: '+971', labelAr: 'الإمارات', timezone: 'Asia/Dubai', langCode: 'ar' },
    { code: '+20', labelAr: 'مصر', timezone: 'Africa/Cairo', langCode: 'ar' },
    { code: '+90', labelAr: 'تركيا', timezone: 'Europe/Istanbul', langCode: 'tr' },
    { code: '+7', labelAr: 'روسيا', timezone: 'Europe/Moscow', langCode: 'ru' },
    { code: '+1', labelAr: 'أمريكا/كندا', timezone: 'America/New_York', langCode: 'en' },
  ]);
  const [countryCode, setCountryCode] = useState('+966');
  const [platform, setPlatform] = useState<'' | FingerprintPlatform>('');
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch('/api/suite-ext/fingerprints/geo-locales');
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.locales) && data.locales.length > 0) setLocales(data.locales);
        }
      } catch {
        // fallback defaults already loaded
      }
    })();
  }, []);

  const handleGenerate = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/fingerprints/generate-geo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countryCode,
          platform: platform || undefined,
          count,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر توليد البصمات.');
      await onRefreshState();
      setNotice(`تم توليد وحفظ ${data.createdCount} بصمة فريدة مطابقة للدولة (${countryCode}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التوليد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
        <Globe className="w-4 h-4 text-sky-600" />
        <span>مولّد بصمات الأجهزة المطابق للدولة (Geo-Matched Parameter Generator)</span>
      </div>
      <p className="text-xs text-slate-600">
        يولّد بصمات فريدة غير متكررة (<code className="bg-slate-100 px-1 rounded">device_model</code>، <code className="bg-slate-100 px-1 rounded">system_version</code>، <code className="bg-slate-100 px-1 rounded">lang_code</code>، المنطقة الزمنية) متوافقة تلقائياً مع رمز دولة الهاتف والبروكسي.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <select value={countryCode} onChange={(e) => setCountryCode(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
          {locales.map((l) => (
            <option key={l.code} value={l.code}>{l.labelAr} ({l.code}) — {l.langCode.toUpperCase()}</option>
          ))}
        </select>
        <select value={platform} onChange={(e) => setPlatform(e.target.value as '' | FingerprintPlatform)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
          <option value="">توزيع متنوع (Android / iOS / Desktop / macOS)</option>
          <option value="Android">Android فقط</option>
          <option value="iOS">iOS فقط</option>
          <option value="Desktop">Desktop فقط</option>
          <option value="macOS">macOS فقط</option>
          <option value="Web">Web فقط</option>
        </select>
        <input
          type="number"
          min={1}
          max={20}
          value={count}
          onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value))))}
          className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGenerate()}
          className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" /> {busy ? 'جاري التوليد...' : 'توليد وحفظ البصمات'}
        </button>
      </div>
      {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
      {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
};
