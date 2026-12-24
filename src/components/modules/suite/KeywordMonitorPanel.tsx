import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Plus, Radar, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface KeywordMonitor {
  id: string;
  name: string;
  accountId: string;
  targetChats: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  useRegex: boolean;
  saveToDbId: string | null;
  webhookUrl: string | null;
  createAlert: boolean;
  enabled: boolean;
  hitsCount: number;
  lastPollAt: string | null;
}

interface KeywordHit {
  id: string;
  chatHandle: string;
  messageId: number;
  senderUsername: string | null;
  senderName: string | null;
  matchedKeyword: string;
  messageText: string;
  leadSaved: boolean;
  webhookSent: boolean;
  createdAt: string;
}

export const KeywordMonitorPanel: React.FC<{
  accounts: TelegramAccount[];
  databases: Array<{ id: string; name: string }>;
}> = ({ accounts, databases }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [monitors, setMonitors] = useState<KeywordMonitor[]>([]);
  const [hits, setHits] = useState<KeywordHit[]>([]);
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState('');
  const [targetChats, setTargetChats] = useState('');
  const [includeKeywords, setIncludeKeywords] = useState('');
  const [excludeKeywords, setExcludeKeywords] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [saveToDbId, setSaveToDbId] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [createAlert, setCreateAlert] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/keyword-monitors');
      if (res.ok) {
        const data = await res.json();
        setMonitors(data.monitors || []);
        setHits(data.hits || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const chosenAcc = accountId || connected[0]?.id || '';
      const res = await apiFetch('/api/suite-ext/keyword-monitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          accountId: chosenAcc,
          targetChats: targetChats.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean),
          includeKeywords: includeKeywords.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean),
          excludeKeywords: excludeKeywords.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean),
          useRegex,
          saveToDbId: saveToDbId || null,
          webhookUrl: webhookUrl.trim() || null,
          createAlert,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ قاعدة المراقبة.');
      setName('');
      setNotice('تم حفظ مراقب الكلمات المفتاحية.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحفظ.');
    } finally {
      setBusy(false);
    }
  };

  const handlePoll = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/suite-ext/keyword-monitors/${id}/poll`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص المراقب.');
      setNotice(
        `اكتمل الفحص: ${data.addedHits} مطابقة جديدة · ${data.leadsSaved} عميل محفوظ · ${data.webhooksSent} Webhook${
          data.errors?.length ? ` (تنبيه: ${data.errors.length})` : ''
        }.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الفحص.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/suite-ext/keyword-monitors/${id}`, { method: 'DELETE' });
      await loadData();
    } catch {
      setError('تعذر حذف قاعدة المراقبة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Radar className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">مراقب الكلمات المفتاحية اللحظي (Live Keyword Monitor)</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">اسم المراقب</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="رصد طلبات التصميم والبرمجة"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">الحساب المراقِب</label>
            <select
              value={accountId || connected[0]?.id || ''}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              {connected.length === 0 && <option value="">لا يوجد حساب متصل</option>}
              {connected.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName} ({a.phone})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">المجموعات/القنوات المستهدفة (مفصولة بفاصلة أو سطر)</label>
            <textarea
              rows={2}
              dir="ltr"
              required
              value={targetChats}
              onChange={(e) => setTargetChats(e.target.value)}
              placeholder="@group_one, @group_two"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-left"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">الكلمات المفتاحية المطلوبة (مفصولة بفاصلة)</label>
            <textarea
              rows={2}
              required
              value={includeKeywords}
              onChange={(e) => setIncludeKeywords(e.target.value)}
              placeholder="مطلوب مصمم, ابحث عن مطور, سعر"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">كلمات مستبعدة (اختياري)</label>
            <input
              type="text"
              value={excludeKeywords}
              onChange={(e) => setExcludeKeywords(e.target.value)}
              placeholder="سبام, اعلان"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">حفظ المرسِل تلقائياً في قاعدة جمهور</label>
            <select
              value={saveToDbId}
              onChange={(e) => setSaveToDbId(e.target.value)}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="">لا تحفظ تلقائياً</option>
              {databases.map((db) => (
                <option key={db.id} value={db.id}>{db.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Webhook لإشعار فوري (اختياري)</label>
            <input
              type="url"
              dir="ltr"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://example.com/hook"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} className="w-4 h-4 accent-sky-600" />
            <span>استخدام تعبيرات Regex</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={createAlert} onChange={(e) => setCreateAlert(e.target.checked)} className="w-4 h-4 accent-sky-600" />
            <span>إنشاء تنبيه داخلي عند المطابقة</span>
          </label>
        </div>

        <button
          type="submit"
          disabled={busy || connected.length === 0}
          className="min-h-[42px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
        >
          <Plus className="w-4 h-4" /> حفظ قاعدة المراقبة
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </form>

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">القواعد النشطة ({monitors.length})</h3>
          <button type="button" onClick={() => void loadData()} className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </button>
        </div>

        {monitors.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد قواعد مراقبة محفوظة.</p>
        ) : (
          <div className="space-y-2">
            {monitors.map((m) => (
              <div key={m.id} className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{m.name}</p>
                  <p className="text-xs text-slate-600">
                    {m.targetChats.length} مجموعات · كلمات: {m.includeKeywords.join('، ')} · المطابقات: <strong className="font-mono-tabular">{m.hitsCount}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handlePoll(m.id)}
                    className="min-h-[36px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Bell className="w-3.5 h-3.5" /> فحص الآن
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(m.id)}
                    aria-label="حذف"
                    className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">أحدث المطابقات المرصودة ({hits.length})</h3>
        {hits.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد مطابقات بعد.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {hits.map((h) => (
              <div key={h.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sky-700">{h.chatHandle} · «{h.matchedKeyword}»</span>
                  <span className="text-slate-500 font-mono-tabular">
                    {h.senderUsername || h.senderName || 'غير معروف'}{h.leadSaved ? ' · محفوظ بالجمهور' : ''}
                  </span>
                </div>
                <p className="text-slate-800">{h.messageText}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
