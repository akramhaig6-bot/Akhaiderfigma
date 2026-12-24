import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Play, Plus, RefreshCw, Trash2, Eye } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface GroupScenario {
  id: string;
  name: string;
  targetChat: string;
  accountIds: string[];
  scriptText: string;
  defaultDelaySec: number;
  jitterPct: number;
  reactionEmoji: string;
  status: string;
  lastRunAt: string | null;
}

interface ScenarioRun {
  id: string;
  scenarioId: string;
  status: string;
  stepsTotal: number;
  stepsSent: number;
  stepsFailed: number;
  startedAt: string;
}

interface DryRunStep {
  stepNumber: number;
  accountId: string;
  text: string;
  delayAfterSec: number;
  replyToStep: number | null;
}

export const GroupScenariosPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [scenarios, setScenarios] = useState<GroupScenario[]>([]);
  const [runs, setRuns] = useState<ScenarioRun[]>([]);
  const [name, setName] = useState('');
  const [targetChat, setTargetChat] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [scriptText, setScriptText] = useState(
    'السلام عليكم جميعاً [#12]\n[&] هل جربتم التحديث الجديد؟ [#10]\n[@] وعليكم السلام، نعم الأداء ممتاز جداً [#15]\n[%] شكراً لمشاركتك التجربة!'
  );
  const [defaultDelaySec, setDefaultDelaySec] = useState(15);
  const [jitterPct, setJitterPct] = useState(25);
  const [reactionEmoji, setReactionEmoji] = useState('👍');
  const [busy, setBusy] = useState(false);
  const [dryPreview, setDryPreview] = useState<DryRunStep[] | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/scenarios');
      if (res.ok) {
        const data = await res.json();
        setScenarios(data.scenarios || []);
        setRuns(data.runs || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleAcc = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          targetChat,
          accountIds: selectedIds,
          scriptText,
          defaultDelaySec,
          jitterPct,
          reactionEmoji,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ السيناريو.');
      setName('');
      setNotice('تم حفظ سيناريو المحادثة بنجاح.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحفظ.');
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async (id: string, dryRun: boolean) => {
    setBusy(true);
    setError('');
    setNotice('');
    setDryPreview(null);
    try {
      const res = await apiFetch(`/api/suite-ext/scenarios/${id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ السيناريو.');
      if (dryRun) {
        setDryPreview(data.steps || []);
        setNotice(`معاينة الخطوات (${(data.steps || []).length} خطوة — المدة التقديرية ${data.estimatedTotalSec || 0} ث).`);
      } else {
        setNotice(`اكتمل التشغيل: أُرسلت ${data.stepsSent}/${data.stepsTotal} رسائل${data.abortedReason ? ` (توقف: ${data.abortedReason})` : ''}.`);
        await loadData();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التشغيل.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/suite-ext/scenarios/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('تعذر حذف السيناريو.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الحذف.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">محرك سيناريوهات المجموعات المتعددة الحسابات</h2>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          يدعم وسوم التنسيق القياسية: <code className="bg-slate-100 px-1 rounded">[#15]</code> تأخير بالثواني ·{' '}
          <code className="bg-slate-100 px-1 rounded">[&]</code> إبقاء نفس الحساب ·{' '}
          <code className="bg-slate-100 px-1 rounded">[%]</code> العودة للحساب السابق ·{' '}
          <code className="bg-slate-100 px-1 rounded">[@]</code> أو <code className="bg-slate-100 px-1 rounded">[@2]</code> رد/اقتباس على رسالة سابقة.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">اسم السيناريو</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="حوار ترحيبي تجريبي"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">المجموعة الهدف (@username أو ID)</label>
            <input
              type="text"
              dir="ltr"
              required
              value={targetChat}
              onChange={(e) => setTargetChat(e.target.value)}
              placeholder="@my_group"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">التأخير الافتراضي (ث)</label>
            <input
              type="number"
              min={3}
              max={300}
              value={defaultDelaySec}
              onChange={(e) => setDefaultDelaySec(Number(e.target.value))}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">نسبة العشوائية Jitter (%)</label>
            <input
              type="number"
              min={0}
              max={80}
              value={jitterPct}
              onChange={(e) => setJitterPct(Number(e.target.value))}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">تفاعل إيموجي اختياري</label>
            <input
              type="text"
              value={reactionEmoji}
              onChange={(e) => setReactionEmoji(e.target.value)}
              placeholder="👍"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            الحسابات المشاركة ({selectedIds.length} محدد من أصل {connected.length} متصل)
          </label>
          {connected.length === 0 ? (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              لا توجد حسابات متصلة حالياً. اربط جلسة أولاً من مركز الحسابات.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto p-2 border border-slate-200 rounded-lg">
              {connected.map((a) => {
                const active = selectedIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleAcc(a.id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                      active ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {a.displayName} ({a.phone})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">نص السيناريو (سطر لكل رسالة)</label>
          <textarea
            rows={5}
            required
            value={scriptText}
            onChange={(e) => setScriptText(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
        </div>

        <button
          type="submit"
          disabled={busy || selectedIds.length === 0}
          className="min-h-[42px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>حفظ السيناريو</span>
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </form>

      {dryPreview && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">معاينة خطوات السيناريو</h3>
          <div className="space-y-1.5">
            {dryPreview.map((st) => (
              <div key={st.stepNumber} className="text-xs bg-white border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-tabular font-bold text-sky-700">#{st.stepNumber}</span>{' '}
                  <span className="text-slate-900">{st.text}</span>
                  {st.replyToStep && <span className="text-[11px] text-amber-700 ms-2">(رد على #{st.replyToStep})</span>}
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-500">تأخير: {st.delayAfterSec}ث · {st.accountId}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">السيناريوهات المحفوظة ({scenarios.length})</h3>
          <button type="button" onClick={() => void loadData()} className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </button>
        </div>

        {scenarios.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد سيناريوهات محفوظة بعد.</p>
        ) : (
          <div className="space-y-2">
            {scenarios.map((sc) => (
              <div key={sc.id} className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">{sc.name}</p>
                  <p className="text-xs text-slate-600">
                    الوجهة: <span dir="ltr" className="font-mono-tabular">{sc.targetChat}</span> · {sc.accountIds.length} حسابات · الحالة: {sc.status}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRun(sc.id, true)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" /> معاينة
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRun(sc.id, false)}
                    className="min-h-[36px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Play className="w-3.5 h-3.5" /> تشغيل
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(sc.id)}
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

        {runs.length > 0 && (
          <div className="border-t border-slate-200 pt-3 space-y-1.5">
            <h4 className="text-xs font-semibold text-slate-700">آخر عمليات التشغيل</h4>
            {runs.slice(0, 6).map((r) => (
              <div key={r.id} className="text-[11px] text-slate-600 flex items-center justify-between bg-slate-50 rounded px-2.5 py-1.5">
                <span>{r.scenarioId} — {r.status}</span>
                <span className="font-mono-tabular">نجح {r.stepsSent}/{r.stepsTotal} · فشل {r.stepsFailed}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
