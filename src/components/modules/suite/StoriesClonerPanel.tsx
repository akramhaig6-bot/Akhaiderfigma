import React, { useCallback, useEffect, useState } from 'react';
import { Copy, RefreshCw, Sparkles } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface StoryRow {
  id: string;
  sourcePeer: string;
  storyId: number;
  caption: string;
  mediaType: string;
  hasMedia: boolean;
  destPeer: string | null;
  reposted: boolean;
  status: string;
  note: string;
  createdAt: string;
}

export const StoriesClonerPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [accountId, setAccountId] = useState('');
  const [sourcePeer, setSourcePeer] = useState('');
  const [destPeer, setDestPeer] = useState('');
  const [repostAsStory, setRepostAsStory] = useState(true);
  const [limit, setLimit] = useState(5);
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadArchive = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/stories-archive');
      if (res.ok) {
        const data = await res.json();
        setStories(data.stories || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  const handleCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/stories-archive/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: accountId || connected[0]?.id,
          sourcePeer,
          destPeer: destPeer.trim() || undefined,
          repostAsStory,
          limit,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر نسخ القصص.');
      setNotice(`تمت معالجة ${data.total} قصة وحفظها في الأرشيف.`);
      await loadArchive();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشلت العملية.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <form onSubmit={handleCopy} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">نسخ وأرشيف القصص الكامل (Stories Media Cloner)</h2>
        </div>
        <p className="text-xs text-slate-600">
          يجلب القصص النشطة عبر <code className="bg-slate-100 px-1 rounded">stories.GetPeerStories</code>، ينزّل الوسائط الفعلية (صور/فيديو) ويعيد نشرها كقصة على الحساب (عند توفر صلاحية النشر) أو يحفظها بالأرشيف مع إمكانية نقل الوصف لوجهة بديلة.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select value={accountId || connected[0]?.id || ''} onChange={(e) => setAccountId(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white">
            {connected.length === 0 && <option value="">لا يوجد حساب متصل</option>}
            {connected.map((a) => <option key={a.id} value={a.id}>{a.displayName} ({a.phone})</option>)}
          </select>
          <input
            type="number"
            min={1}
            max={10}
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            placeholder="عدد القصص"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
          <input
            type="text"
            dir="ltr"
            required
            value={sourcePeer}
            onChange={(e) => setSourcePeer(e.target.value)}
            placeholder="المصدر: @channel_or_user"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left"
          />
          <input
            type="text"
            dir="ltr"
            value={destPeer}
            onChange={(e) => setDestPeer(e.target.value)}
            placeholder="وجهة بديلة للأوصاف (اختياري): @dest_channel"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input type="checkbox" checked={repostAsStory} onChange={(e) => setRepostAsStory(e.target.checked)} className="w-4 h-4 accent-sky-600" />
          إعادة رفع وسائط القصة كقصة فعلية على الحساب المحدد (يتطلب صلاحية القصص/Premium)
        </label>

        <button type="submit" disabled={busy || connected.length === 0} className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2">
          <Copy className="w-4 h-4" /> جلب ونسخ القصص الآن
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </form>

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">أرشيف القصص ({stories.length})</h3>
          <button type="button" onClick={() => void loadArchive()} className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </button>
        </div>
        {stories.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد قصص مؤرشفة بعد.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {stories.map((s) => (
              <div key={s.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-slate-900">{s.sourcePeer} · #{s.storyId} ({s.mediaType})</span>
                  <span className={s.reposted ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>{s.status}</span>
                </div>
                {s.caption && <p className="text-slate-700">{s.caption}</p>}
                <p className="text-[11px] text-slate-500">{s.note}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
