import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface ClonerJob {
  id: string;
  name: string;
  accountId: string;
  sourceChat: string;
  destChat: string;
  mode: 'archive' | 'live';
  includeMedia: boolean;
  respectNoForwards: boolean;
  linkReplaceFrom: string;
  linkReplaceTo: string;
  stopWords: string[];
  footerText: string;
  batchLimit: number;
  liveEnabled: boolean;
  copiedCount: number;
  skippedCount: number;
  status: string;
}

export const ClonerMirrorPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [jobs, setJobs] = useState<ClonerJob[]>([]);
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState('');
  const [sourceChat, setSourceChat] = useState('');
  const [destChat, setDestChat] = useState('');
  const [mode, setMode] = useState<'archive' | 'live'>('archive');
  const [includeMedia, setIncludeMedia] = useState(true);
  const [respectNoForwards, setRespectNoForwards] = useState(true);
  const [linkReplaceFrom, setLinkReplaceFrom] = useState('');
  const [linkReplaceTo, setLinkReplaceTo] = useState('');
  const [stopWords, setStopWords] = useState('');
  const [regexReplaceFrom, setRegexReplaceFrom] = useState('');
  const [regexReplaceTo, setRegexReplaceTo] = useState('');
  const [footerText, setFooterText] = useState('');
  const [batchLimit, setBatchLimit] = useState(25);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadJobs = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/cloner-jobs');
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/cloner-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          accountId: accountId || connected[0]?.id,
          sourceChat,
          destChat,
          mode,
          includeMedia,
          respectNoForwards,
          linkReplaceFrom,
          linkReplaceTo,
          stopWords,
          regexReplaceFrom,
          regexReplaceTo,
          footerText,
          batchLimit,
          liveEnabled: mode === 'live',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ مهمة الاستنساخ.');
      setName('');
      setNotice('تم حفظ مهمة الاستنساخ/المزامنة.');
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحفظ.');
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/suite-ext/cloner-jobs/${id}/run`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل الاستنساخ.');
      setNotice(`اكتملت الجولة: نُسخ ${data.copied} منشور · تخطي ${data.skipped}.`);
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التشغيل.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/suite-ext/cloner-jobs/${id}`, { method: 'DELETE' });
      await loadJobs();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 mt-6">
      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Copy className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">المستنسخ الكامل والمزامنة الحية (Full Cloner &amp; Mirroring)</h2>
        </div>
        <p className="text-xs text-slate-600">
          يدعم نسخ الوسائط، الأرشيف، المزامنة من آخر معرف رسالة دون تكرار، استبدال الروابط والمعرّفات وRegex، تصفية الكلمات المحظورة، وإضافة توقيع ثابت للوجهة.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم المهمة" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm" />
          <select value={accountId || connected[0]?.id || ''} onChange={(e) => setAccountId(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white">
            {connected.length === 0 && <option value="">لا يوجد حساب متصل</option>}
            {connected.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
          </select>
          <input type="text" dir="ltr" required value={sourceChat} onChange={(e) => setSourceChat(e.target.value)} placeholder="المصدر: @source_channel" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left" />
          <input type="text" dir="ltr" required value={destChat} onChange={(e) => setDestChat(e.target.value)} placeholder="الوجهة: @dest_channel" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={mode} onChange={(e) => setMode(e.target.value as 'archive' | 'live')} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white">
            <option value="archive">وضع الأرشيف (دفعة منشورات)</option>
            <option value="live">وضع المزامنة الحية (الجديد فقط)</option>
          </select>
          <input type="number" min={1} max={200} value={batchLimit} onChange={(e) => setBatchLimit(Number(e.target.value))} placeholder="عدد المنشورات/دفعة" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular" />
          <input type="text" value={stopWords} onChange={(e) => setStopWords(e.target.value)} placeholder="كلمات محظورة (مفصولة بفاصلة)" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input type="text" dir="ltr" value={linkReplaceFrom} onChange={(e) => setLinkReplaceFrom(e.target.value)} placeholder="استبدال رابط/معرف من" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-left" />
          <input type="text" dir="ltr" value={linkReplaceTo} onChange={(e) => setLinkReplaceTo(e.target.value)} placeholder="إلى" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-left" />
          <input type="text" dir="ltr" value={regexReplaceFrom} onChange={(e) => setRegexReplaceFrom(e.target.value)} placeholder="Regex بحث (اختياري)" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-left" />
          <input type="text" dir="ltr" value={regexReplaceTo} onChange={(e) => setRegexReplaceTo(e.target.value)} placeholder="Regex بديل" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-left" />
        </div>

        <input type="text" value={footerText} onChange={(e) => setFooterText(e.target.value)} placeholder="تذييل/توقيع يُضاف أسفل كل منشور (اختياري)" className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm" />

        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={includeMedia} onChange={(e) => setIncludeMedia(e.target.checked)} className="w-4 h-4 accent-sky-600" />
            نسخ الوسائط (صور / فيديو / مستندات)
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={respectNoForwards} onChange={(e) => setRespectNoForwards(e.target.checked)} className="w-4 h-4 accent-sky-600" />
            تخطي المنشورات المحمية بـ noforwards تلقائياً
          </label>
        </div>

        <button type="submit" disabled={busy || connected.length === 0} className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2">
          <Plus className="w-4 h-4" /> حفظ مهمة الاستنساخ
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </form>

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">مهام الاستنساخ المحفوظة ({jobs.length})</h3>
          <button type="button" onClick={() => void loadJobs()} className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </button>
        </div>
        {jobs.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد مهام بعد.</p>
        ) : (
          <div className="space-y-2">
            {jobs.map((j) => (
              <div key={j.id} className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{j.name} <span className="text-slate-500">({j.mode})</span></p>
                  <p className="text-slate-600 font-mono-tabular">
                    {j.sourceChat} → {j.destChat} · نُسخ: {j.copiedCount} · تخطي: {j.skippedCount} · {j.status}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void handleRun(j.id)} className="min-h-[34px] px-3 rounded-lg bg-slate-900 text-white font-semibold flex items-center gap-1">
                    <Play className="w-3.5 h-3.5" /> تشغيل جولة
                  </button>
                  <button type="button" disabled={busy} onClick={() => void handleDelete(j.id)} aria-label="حذف" className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
