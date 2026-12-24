import React, { useMemo, useState } from 'react';
import { CheckCircle2, FolderPlus, Loader2, XCircle } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface BatchCreateResultItem {
  title: string;
  ok: boolean;
  chatId?: string;
  handle?: string;
  error?: string;
}

interface BatchCreatorPanelProps {
  accounts: TelegramAccount[];
  onGoToVault?: () => void;
  onRefreshState?: () => Promise<void>;
}

export const BatchCreatorPanel: React.FC<BatchCreatorPanelProps> = ({ accounts, onGoToVault, onRefreshState }) => {
  const connectedAccounts = useMemo(
    () => accounts.filter((a) => Boolean(a.hasConnectedSession)),
    [accounts]
  );

  const [accountId, setAccountId] = useState<string>(connectedAccounts[0]?.id ?? '');
  const [chatType, setChatType] = useState<'supergroup' | 'channel'>('supergroup');
  const [titlesRaw, setTitlesRaw] = useState('');
  const [about, setAbout] = useState('');
  const [delaySec, setDelaySec] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [results, setResults] = useState<BatchCreateResultItem[]>([]);

  const effectiveAccountId = accountId && connectedAccounts.some((a) => a.id === accountId)
    ? accountId
    : connectedAccounts[0]?.id ?? '';

  const parsedTitles = useMemo(
    () =>
      titlesRaw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    [titlesRaw]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!effectiveAccountId) {
      setError('يلزم ربط حساب تيليغرام بجلسة MTProto حقيقية أولاً من مركز الحسابات.');
      return;
    }
    if (parsedTitles.length === 0) {
      setError('أدخل عنواناً واحداً على الأقل (كل عنوان في سطر مستقل).');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch('/api/ops/creation/batch-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: effectiveAccountId,
          chatType,
          titles: parsedTitles,
          about: about.trim(),
          delaySec: Math.max(1, Math.min(120, Number(delaySec) || 5)),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'تعذر تنفيذ الإنشاء الجماعي.');
        return;
      }
      const list = (data.results ?? []) as BatchCreateResultItem[];
      setResults(list);
      const okCount = list.filter((r) => r.ok).length;
      setNotice(`اكتمل التنفيذ: أُنشئ ${okCount} من أصل ${list.length} وتم تسجيل الناجحة في سجل الوجهات تلقائياً.`);
      await onRefreshState?.();
    } catch {
      setError('تعذر الاتصال بالخادم أثناء الإنشاء الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-center">
              <FolderPlus className="w-4 h-4 text-sky-700" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">11.3 منشئ المجموعات والقنوات بالدفعات (MTProto)</h2>
              <p className="text-xs text-slate-500">
                إنشاء حقيقي لمجموعات فائقة (Supergroups) أو قنوات عبر جلسة MTProto متصلة مع فاصل زمني آمن وتسجيل تلقائي في سجل الوجهات.
              </p>
            </div>
          </div>
          {connectedAccounts.length === 0 && onGoToVault && (
            <button
              type="button"
              onClick={onGoToVault}
              className="min-h-[38px] px-3.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
            >
              ربط حساب MTProto
            </button>
          )}
        </div>

        {connectedAccounts.length === 0 && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            لا توجد حالياً جلسات MTProto متصلة في مساحة العمل. اربط حساباً من <strong>1.1 نظرة عامة والجلسات</strong> لتشغيل الإنشاء الفعلي على تيليغرام.
          </div>
        )}

        {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>}
        {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1 text-slate-700">
              <span className="font-semibold">الحساب المنفّذ (MTProto)</span>
              <select
                value={effectiveAccountId}
                onChange={(e) => setAccountId(e.target.value)}
                disabled={connectedAccounts.length === 0}
                className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white disabled:bg-slate-50"
              >
                {connectedAccounts.length === 0 ? (
                  <option value="">لا يوجد حساب متصل</option>
                ) : (
                  connectedAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.displayName} ({acc.phone})
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="space-y-1 text-slate-700">
              <span className="font-semibold">نوع الكيان المراد إنشاؤه</span>
              <select
                value={chatType}
                onChange={(e) => setChatType(e.target.value as 'supergroup' | 'channel')}
                className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="supergroup">مجموعة فائقة (Supergroup)</option>
                <option value="channel">قناة بث (Channel)</option>
              </select>
            </label>

            <label className="space-y-1 text-slate-700">
              <span className="font-semibold">الفاصل الزمني بين كل إنشاء (ثانية)</span>
              <input
                type="number"
                min={1}
                max={120}
                value={delaySec}
                onChange={(e) => setDelaySec(Number(e.target.value) || 5)}
                className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
            </label>
          </div>

          <label className="block space-y-1 text-slate-700">
            <span className="font-semibold">عناوين المجموعات / القنوات (سطر لكل عنصر — {parsedTitles.length} جاهز)</span>
            <textarea
              rows={5}
              value={titlesRaw}
              onChange={(e) => setTitlesRaw(e.target.value)}
              placeholder={'مثال:\nمجتمع المبيعات 01\nمجتمع المبيعات 02\nقناة العروض الأسبوعية'}
              className="w-full p-3 rounded-lg border border-slate-300 bg-white text-sm leading-relaxed"
            />
          </label>

          <label className="block space-y-1 text-slate-700">
            <span className="font-semibold">الوصف المشترك (About — اختياري)</span>
            <input
              type="text"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              placeholder="نبذة تظهر في تعريف كل مجموعة أو قناة منشأة"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              تجنّب إنشاء أكثر من 5–10 مجموعات متتالية من نفس الحساب لتقليل مخاطر FloodWait.
            </span>
            <button
              type="submit"
              disabled={busy || connectedAccounts.length === 0 || parsedTitles.length === 0}
              className="min-h-[42px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold flex items-center gap-2"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderPlus className="w-4 h-4" />}
              <span>{busy ? 'جاري الإنشاء على تيليغرام...' : `بدء إنشاء ${parsedTitles.length} ${chatType === 'channel' ? 'قناة' : 'مجموعة'}`}</span>
            </button>
          </div>
        </form>
      </section>

      {results.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">نتائج الدفعة ({results.filter((r) => r.ok).length}/{results.length} ناجح)</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">الحالة</th>
                  <th className="py-2 px-3">العنوان</th>
                  <th className="py-2 px-3">معرف تيليغرام</th>
                  <th className="py-2 px-3">التفاصيل / الخطأ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.map((item, idx) => (
                  <tr key={`${item.title}-${idx}`}>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {item.ok ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          ناجح
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                          <XCircle className="w-3.5 h-3.5" />
                          فشل
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-900">{item.title}</td>
                    <td className="py-2 px-3 font-mono-tabular text-slate-700">{item.chatId || '—'}</td>
                    <td className="py-2 px-3 text-slate-600">{item.ok ? (item.handle || 'تم التسجيل في سجل الوجهات') : (item.error || 'خطأ غير معروف')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
