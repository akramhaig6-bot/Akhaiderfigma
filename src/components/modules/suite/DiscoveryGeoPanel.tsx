import React, { useCallback, useEffect, useState } from 'react';
import { BookmarkPlus, Compass, MapPin, Search, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface DiscoveredChat {
  id: string;
  discoveryType: 'keyword' | 'geo';
  queryLabel: string;
  chatId: string;
  title: string;
  username: string | null;
  participantsCount: number;
  isBroadcast: boolean;
  savedToTargets: boolean;
}

interface BioResult {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  sourceGroup: string;
  matchedTerm: string;
}

export const DiscoveryGeoPanel: React.FC<{
  accounts: TelegramAccount[];
  databases: Array<{ id: string; name: string }>;
}> = ({ accounts, databases }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [accountId, setAccountId] = useState('');
  const [subTab, setSubTab] = useState<'bulk' | 'geo' | 'bio'>('bulk');

  // Bulk keyword discovery
  const [keywordsText, setKeywordsText] = useState('');
  const [chatType, setChatType] = useState<'all' | 'groups' | 'channels'>('all');
  const [minMembers, setMinMembers] = useState(0);
  const [items, setItems] = useState<DiscoveredChat[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Geo nearby
  const [lat, setLat] = useState('24.7136');
  const [lng, setLng] = useState('46.6753');
  const [radius, setRadius] = useState(2000);
  const [geoLabel, setGeoLabel] = useState('الرياض');

  // Bio search
  const [bioQuery, setBioQuery] = useState('');
  const [bioRegex, setBioRegex] = useState(false);
  const [bioDbId, setBioDbId] = useState('');
  const [bioResults, setBioResults] = useState<BioResult[]>([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadDiscovered = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/discovery/items');
      if (res.ok) {
        const data = await res.json();
        setItems(data.items || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadDiscovered();
  }, [loadDiscovered]);

  const activeAcc = accountId || connected[0]?.id || '';

  const handleBulkSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/discovery/keyword-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: activeAcc,
          keywords: keywordsText.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean),
          chatType,
          minMembers,
          limitPerKeyword: 25,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل البحث الجماعي.');
      setNotice(`تم اكتشاف وحفظ ${data.totalFound} مجموعة/قناة.`);
      await loadDiscovered();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل البحث.');
    } finally {
      setBusy(false);
    }
  };

  const handleGeoSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/discovery/geo-nearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: activeAcc,
          lat: Number(lat),
          lng: Number(lng),
          accuracyRadius: Number(radius),
          queryLabel: geoLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل البحث الجغرافي.');
      if (data.restricted) {
        setError(data.notice || 'ميزة Nearby مقيدة من تيليجرام لهذا الحساب.');
      } else {
        setNotice(`تم العثور على ${data.totalFound} نتيجة قريبة جغرافياً.`);
        await loadDiscovered();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل البحث الجغرافي.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTargets = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/suite-ext/discovery/save-targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر الحفظ للأهداف.');
      setNotice(`تمت إضافة ${data.savedCount} وجهة إلى قائمة أهداف السحب.`);
      setSelectedIds([]);
      await loadDiscovered();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحفظ.');
    } finally {
      setBusy(false);
    }
  };

  const handleBioSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/leads/bio-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: bioQuery, useRegex: bioRegex, dbId: bioDbId || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل البحث داخل الـ Bio.');
      setBioResults(data.results || []);
      setNotice(`تم فحص ${data.totalScanned} سجل — المطابقات: ${data.matchedCount}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل البحث.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'bulk', label: 'بحث مجموعات جماعي بالكلمات', icon: Compass },
            { id: 'geo', label: 'الاكتشاف الجغرافي (Geo / Nearby)', icon: MapPin },
            { id: 'bio', label: 'بحث الكلمات داخل الـ Bio', icon: Search },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as 'bulk' | 'geo' | 'bio')}
              className={`min-h-[36px] px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <t.icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          ))}
        </div>

        {subTab !== 'bio' && (
          <select
            value={activeAcc}
            onChange={(e) => setAccountId(e.target.value)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
          >
            {connected.length === 0 && <option value="">لا يوجد حساب متصل</option>}
            {connected.map((a) => (
              <option key={a.id} value={a.id}>{a.displayName} ({a.phone})</option>
            ))}
          </select>
        )}
      </div>

      {notice && <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</p>}
      {error && <p className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}

      {subTab === 'bulk' && (
        <form onSubmit={handleBulkSearch} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">اكتشاف مجموعات وقنوات دفعة واحدة عبر contacts.Search</h3>
          <textarea
            rows={2}
            required
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            placeholder="تسويق رقمي, تجارة إلكترونية, crypto, design (مفصولة بفاصلة أو سطر)"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={chatType} onChange={(e) => setChatType(e.target.value as 'all' | 'groups' | 'channels')} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white">
              <option value="all">المجموعات والقنوات</option>
              <option value="groups">مجموعات فقط</option>
              <option value="channels">قنوات فقط</option>
            </select>
            <input
              type="number"
              min={0}
              value={minMembers}
              onChange={(e) => setMinMembers(Number(e.target.value))}
              placeholder="الحد الأدنى للأعضاء"
              className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
            <button
              type="submit"
              disabled={busy || !activeAcc}
              className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {busy ? 'جاري الاكتشاف...' : 'بدء البحث الجماعي'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'geo' && (
        <form onSubmit={handleGeoSearch} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">البحث الجغرافي بالإحداثيات (contacts.GetLocated)</h3>
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            تنبيه تقني: قيّد تيليجرام ميزة Nearby / GetLocated تدريجياً لبعض الحسابات والمناطق؛ سيظهر لك إشعار واضح إذا رفض الخادم الطلب.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input type="text" dir="ltr" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left" />
            <input type="text" dir="ltr" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left" />
            <input type="number" min={500} max={10000} value={radius} onChange={(e) => setRadius(Number(e.target.value))} placeholder="نطاق البحث (متر)" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular" />
            <input type="text" value={geoLabel} onChange={(e) => setGeoLabel(e.target.value)} placeholder="تسمية الموقع" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm" />
          </div>
          <button
            type="submit"
            disabled={busy || !activeAcc}
            className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {busy ? 'جاري الفحص...' : 'تشغيل المسح الجغرافي'}
          </button>
        </form>
      )}

      {subTab === 'bio' && (
        <div className="space-y-4">
          <form onSubmit={handleBioSearch} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">بحث وفلترة فورية داخل السيرة الذاتية (Bio) للعملاء المسحوبين</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={bioQuery}
                onChange={(e) => setBioQuery(e.target.value)}
                placeholder="مثال: مؤسس, مصمم, trader, CEO"
                className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
              />
              <select value={bioDbId} onChange={(e) => setBioDbId(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white">
                <option value="">كل قواعد الجمهور</option>
                {databases.map((db) => <option key={db.id} value={db.id}>{db.name}</option>)}
              </select>
              <button type="submit" disabled={busy} className="min-h-[40px] px-4 rounded-lg bg-sky-600 text-white text-xs font-semibold">
                بحث في الـ Bio
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={bioRegex} onChange={(e) => setBioRegex(e.target.checked)} className="w-4 h-4 accent-sky-600" />
              تفعيل Regex
            </label>
          </form>

          {bioResults.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 max-h-96 overflow-y-auto">
              {bioResults.map((r) => (
                <div key={r.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-semibold text-slate-900">{r.displayName} <span dir="ltr" className="text-sky-700 font-mono-tabular">{r.username}</span></span>
                    <span className="bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded">مطابقة: {r.matchedTerm}</span>
                  </div>
                  <p className="text-slate-700">{r.bio}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab !== 'bio' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">النتائج المكتشفة ({items.length})</h3>
            <button
              type="button"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void handleSaveTargets()}
              className="min-h-[36px] px-3 rounded-lg bg-slate-900 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <BookmarkPlus className="w-3.5 h-3.5" /> حفظ المحدد ({selectedIds.length}) في أهداف السحب
            </button>
          </div>
          {items.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد نتائج مكتشفة بعد.</p>
          ) : (
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {items.map((it) => {
                const checked = selectedIds.includes(it.id);
                return (
                  <div key={it.id} className="border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setSelectedIds((p) => (p.includes(it.id) ? p.filter((x) => x !== it.id) : [...p, it.id]))}
                        className="w-4 h-4 accent-sky-600"
                      />
                      <span className="truncate font-semibold text-slate-900">{it.title}</span>
                      <span dir="ltr" className="text-sky-700 font-mono-tabular">{it.username || it.chatId}</span>
                    </label>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-slate-500 font-mono-tabular">{it.participantsCount.toLocaleString()}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">{it.discoveryType === 'geo' ? 'Geo' : it.queryLabel}</span>
                      {it.savedToTargets && <span className="text-emerald-700 font-semibold">محفوظ</span>}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/suite-ext/discovery/${it.id}`, { method: 'DELETE' });
                          await loadDiscovered();
                        }}
                        aria-label="حذف"
                        className="text-rose-600 hover:text-rose-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
