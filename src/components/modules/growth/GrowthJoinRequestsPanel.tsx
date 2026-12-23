import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../../lib/apiClient';
import type { BotTokenSummary } from '../../../types/omni';

interface JoinRequestRow {
  id: string;
  destination_id?: string | null;
  applicant_name: string;
  applicant_username?: string | null;
  applicant_bio?: string | null;
  has_avatar: number;
  status: string;
  decision_reason?: string;
  created_at?: string;
}

export const GrowthJoinRequestsPanel: React.FC<{ botTokens: BotTokenSummary[] }> = ({ botTokens }) => {
  const [requests, setRequests] = useState<JoinRequestRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [hasAvatar, setHasAvatar] = useState(true);
  const [mode, setMode] = useState<'rules' | 'approve_all' | 'manual'>('rules');
  const [requireAvatar, setRequireAvatar] = useState(false);
  const [requireUsername, setRequireUsername] = useState(false);
  const [requireSub, setRequireSub] = useState(false);
  const [blockBots, setBlockBots] = useState(true);
  const [blockScam, setBlockScam] = useState(true);
  const [blockedWords, setBlockedWords] = useState('');
  const [allowedScripts, setAllowedScripts] = useState<Array<'arabic' | 'latin' | 'cyrillic' | 'cjk'>>(['arabic', 'latin']);
  const [delayMin, setDelayMin] = useState(5);
  const [delayMax, setDelayMax] = useState(15);

  const [destinations, setDestinations] = useState<Array<{ id: string; title: string; handle: string }>>([]);
  const [selectedDestId, setSelectedDestId] = useState('');
  const [executeLive, setExecuteLive] = useState(false);

  const [testBotId, setTestBotId] = useState('');
  const [testChatId, setTestChatId] = useState('');
  const [liveUserId, setLiveUserId] = useState('');
  const [notice, setNotice] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const activeBotId = testBotId || botTokens[0]?.id || '';

  const load = async () => {
    setErrMsg('');
    try {
      const [r, dr, rr] = await Promise.all([
        apiFetch('/api/ops/growth/join-requests'),
        apiFetch('/api/growth-hub/destinations'),
        apiFetch('/api/growth-hub/join-requests/rules'),
      ]);
      if (r.ok) setRequests((await r.json()).requests ?? []);
      else setErrMsg('تعذر تحميل قائمة طلبات الانضمام.');
      if (dr.ok) setDestinations((await dr.json()).destinations ?? []);
      if (rr.ok) {
        const rules = ((await rr.json()).rules ?? []) as Array<Record<string, unknown>>;
        const matched = selectedDestId ? rules.find((x) => String(x.destination_id) === selectedDestId) : null;
        if (matched) {
          setMode((String(matched.review_mode || 'rules') as typeof mode));
          setRequireAvatar(Boolean(matched.require_avatar));
          setRequireUsername(Boolean(matched.require_username));
          setRequireSub(Boolean(matched.require_subscription));
          setBlockedWords(String(matched.blocked_words_csv || ''));
          setDelayMin(Number(matched.human_delay_min_sec ?? 5));
          setDelayMax(Number(matched.human_delay_max_sec ?? 15));
        }
      }
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'تعذر الاتصال بالخادم.');
    }
  };
  useEffect(() => { void load(); }, []);

  const addRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch('/api/ops/growth/join-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicantName: name.trim(),
          applicantUsername: username.trim(),
          hasAvatar,
          destinationId: selectedDestId || undefined,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setRequests(d.requests ?? []);
        setName(''); setUsername('');
        setNotice('تمت إضافة طلب الانضمام إلى الطابور.');
      } else {
        setErrMsg(d.error || 'تعذر إضافة الطلب.');
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل الاتصال بالخادم.');
    }
  };

  const saveDestRules = async () => {
    if (!selectedDestId) {
      setErrMsg('اختر وجهة أولاً لحفظ قواعد الفرز الخاصة بها.');
      return;
    }
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch(`/api/growth-hub/join-requests/rules/${selectedDestId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewMode: mode,
          requireAvatar,
          requireUsername,
          requireSubscription: requireSub,
          blockedWordsCsv: blockedWords,
          humanDelayMinSec: delayMin,
          humanDelayMaxSec: delayMax,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) setNotice('تم حفظ قواعد الفرز لهذه الوجهة بنجاح.');
      else setErrMsg(d.error || 'تعذر حفظ القواعد.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل حفظ القواعد.');
    }
  };

  const runAutoProcess = async () => {
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch('/api/growth-hub/join-requests/auto-process-advanced', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          requireAvatar,
          requireUsername,
          requireSubscription: requireSub,
          blockObviousBots: blockBots,
          blockScamNames: blockScam,
          blockedWords: blockedWords.split(',').map((w) => w.trim()).filter(Boolean),
          allowedScripts,
          humanDelayMinSec: delayMin,
          humanDelayMaxSec: delayMax,
          destinationId: selectedDestId || undefined,
          executeLive,
          botId: executeLive ? activeBotId : undefined,
          chatId: executeLive ? testChatId.trim() : undefined,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setRequests(d.requests ?? []);
        const modeNote = d.localOnly
          ? ' (محلياً فقط — لم يُرسل إلى تيليغرام)'
          : d.liveErrors
          ? ` (مع ${d.liveErrors} خطأ أثناء التنفيذ الحي)`
          : ' (تم التنفيذ عبر Bot API)';
        setNotice(`المعالجة المتقدمة: فُحص ${d.processed} طلب (قُبل ${d.approved} · رُفض ${d.rejected} · مراجعة يدوية ${d.review})${modeNote}.`);
      } else {
        setErrMsg(d.error || 'تعذرت المعالجة.');
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل تشغيل الفرز التلقائي.');
    }
  };

  const bulkDecide = async (ids: string[], status: 'approved' | 'rejected') => {
    if (ids.length === 0) return;
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch('/api/ops/growth/join-requests/bulk-decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, status, reason: 'قرار جماعي من مدير الطلبات' }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setRequests(d.requests ?? []);
        setSelectedIds([]);
        setNotice(`تم تنفيذ القرار محلياً على ${ids.length} طلب.`);
      } else {
        setErrMsg(d.error || 'تعذر تنفيذ القرار الجماعي.');
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'فشل تنفيذ القرار الجماعي.');
    }
  };

  const testBot = async () => {
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch('/api/growth-hub/join-requests/test-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: activeBotId, chatId: testChatId.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) setNotice(`البوت يعمل بنجاح على "${d.info?.title}" (${d.info?.memberCount} عضو).`);
      else setErrMsg(d.error || 'فشل اختبار البوت.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر اختبار البوت.');
    }
  };

  const liveDecide = async (approve: boolean) => {
    setErrMsg('');
    setNotice('');
    try {
      const r = await apiFetch('/api/ops/growth/join-requests/live-decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: activeBotId, chatId: testChatId.trim(), userId: liveUserId.trim(), approve }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) setNotice(`تم ${approve ? 'قبول' : 'رفض'} الطلب حياً عبر Bot API.`);
      else setErrMsg(d.error || 'تعذر القرار الحي.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر تنفيذ القرار الحي.');
    }
  };

  const toggleScript = (s: 'arabic' | 'latin' | 'cyrillic' | 'cjk') => {
    setAllowedScripts((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  const pendingIds = requests.filter((r) => r.status === 'pending').map((r) => r.id);

  return (
    <div className="space-y-5">
      {/* Add Applicant + Export */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">مدير طلبات الانضمام متعدد القنوات ({pendingIds.length} معلق)</h2>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                void downloadAuthenticatedFile('/api/growth-hub/join-requests/export?format=csv', 'join-requests.csv').catch((e) =>
                  setNotice(e instanceof Error ? e.message : 'تعذر تصدير CSV.')
                );
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 flex items-center gap-1 text-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={() => {
                void downloadAuthenticatedFile('/api/growth-hub/join-requests/export?format=xlsx', 'join-requests.xlsx').catch((e) =>
                  setNotice(e instanceof Error ? e.message : 'تعذر تصدير Excel.')
                );
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 flex items-center gap-1 text-slate-700 font-semibold"
            >
              <Download className="w-3.5 h-3.5" /> Excel
            </button>
            <button type="button" disabled={pendingIds.length === 0} onClick={() => void bulkDecide(selectedIds.length ? selectedIds : pendingIds, 'approved')} className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-40">
              قبول ({selectedIds.length || pendingIds.length})
            </button>
            <button type="button" disabled={pendingIds.length === 0} onClick={() => void bulkDecide(selectedIds.length ? selectedIds : pendingIds, 'rejected')} className="h-8 px-2.5 rounded-lg bg-rose-600 text-white font-semibold disabled:opacity-40">
              رفض ({selectedIds.length || pendingIds.length})
            </button>
          </div>
        </div>

        <form onSubmit={addRequest} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
          <input placeholder="اسم المتقدم" value={name} onChange={(e) => setName(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input placeholder="@username (اختياري)" value={username} onChange={(e) => setUsername(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={hasAvatar} onChange={(e) => setHasAvatar(e.target.checked)} className="accent-sky-600" />
            <span>يمتلك صورة شخصية</span>
          </label>
          <button type="submit" className="h-9 rounded-lg bg-slate-900 text-white font-semibold">إضافة طلب للطابور</button>
        </form>

        {/* Advanced Auto-Process Rules */}
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800">قواعد الموافقة التلقائية وفلاتر الفرز (الأبجدية / البوتات / السبام / التأخير البشري)</span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="تخصيص الوجهة"
                value={selectedDestId}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedDestId(v);
                  const dest = destinations.find((d) => d.id === v);
                  if (dest?.handle && !testChatId) setTestChatId(dest.handle);
                }}
                className="h-8 px-2 rounded border border-slate-300 bg-white"
              >
                <option value="">كل الوجهات (قاعدة عامة)</option>
                {destinations.map((d) => (
                  <option key={d.id} value={d.id}>{d.title}{d.handle ? ` (${d.handle})` : ''}</option>
                ))}
              </select>
              <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-8 px-2 rounded border border-slate-300 bg-white">
                <option value="rules">تطبيق القواعد والفرز</option>
                <option value="approve_all">قبول الكل تلقائياً</option>
                <option value="manual">مراجعة يدوية فقط</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              { label: 'حظر البوتات الواضحة', val: blockBots, set: setBlockBots },
              { label: 'حظر الأسماء الاحتيالية', val: blockScam, set: setBlockScam },
              { label: 'اشتراط صورة شخصية', val: requireAvatar, set: setRequireAvatar },
              { label: 'اشتراط اسم مستخدم', val: requireUsername, set: setRequireUsername },
              { label: 'فحص الاشتراك الإجباري', val: requireSub, set: setRequireSub },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={item.val} onChange={(e) => item.set(e.target.checked)} className="accent-sky-600" />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-600">الأبجديات المسموحة:</span>
            {([['arabic', 'عربي'], ['latin', 'لاتيني'], ['cyrillic', 'سيريلي'], ['cjk', 'آسيوي']] as const).map(([code, lbl]) => (
              <button key={code} type="button" onClick={() => toggleScript(code)} className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${allowedScripts.includes(code) ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-600 border-slate-300'}`}>
                {lbl}
              </button>
            ))}
            <span className="text-slate-600 mr-2">تأخير بشري (ثانية):</span>
            <input type="number" min={0} max={300} value={delayMin} onChange={(e) => setDelayMin(Number(e.target.value) || 0)} className="w-14 h-7 px-1.5 border border-slate-300 rounded bg-white font-mono-tabular" />
            <span>–</span>
            <input type="number" min={0} max={600} value={delayMax} onChange={(e) => setDelayMax(Number(e.target.value) || 0)} className="w-14 h-7 px-1.5 border border-slate-300 rounded bg-white font-mono-tabular" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input placeholder="كلمات محظورة (مفصولة بفاصلة)" value={blockedWords} onChange={(e) => setBlockedWords(e.target.value)} className="flex-1 min-w-[180px] h-8 px-2.5 border border-slate-300 rounded-lg bg-white" />
            <label className="flex items-center gap-1.5 cursor-pointer px-2">
              <input type="checkbox" checked={executeLive} onChange={(e) => setExecuteLive(e.target.checked)} className="accent-indigo-600" />
              <span>تنفيذ حي عبر Bot API</span>
            </label>
            {selectedDestId && (
              <button type="button" onClick={() => void saveDestRules()} className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold">
                حفظ قواعد الوجهة
              </button>
            )}
            <button type="button" onClick={() => void runAutoProcess()} className="h-8 px-4 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700">
              تشغيل الفرز التلقائي
            </button>
          </div>
          {!executeLive && (
            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
              وضع المحاكاة/الطابور المحلي: سيُطبَّق القرار على الطلبات المحفوظة في القاعدة فقط. فعّل «تنفيذ حي عبر Bot API» وأدخل معرف البوت والقناة لتنفيذ القرارات على تيليغرام فعلياً.
            </div>
          )}
        </div>

        {/* Bot Permission Test & Live Decision */}
        <div className="p-3.5 rounded-lg bg-indigo-50/60 border border-indigo-200 space-y-2 text-xs">
          <div className="font-bold text-indigo-950">اختبار صلاحيات البوت والقرار الحي عبر Bot API</div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select value={activeBotId} onChange={(e) => setTestBotId(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white">
              {botTokens.length === 0 ? <option value="">لا يوجد بوت</option> : botTokens.map((b) => <option key={b.id} value={b.id}>@{b.botUsername || b.id}</option>)}
            </select>
            <input placeholder="chat_id / @channel" value={testChatId} onChange={(e) => setTestChatId(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white font-mono-tabular" />
            <input placeholder="user_id (للقرار الحي)" value={liveUserId} onChange={(e) => setLiveUserId(e.target.value)} className="h-8 px-2 border border-slate-300 rounded-lg bg-white font-mono-tabular" />
            <div className="flex gap-1">
              <button type="button" disabled={!activeBotId || !testChatId.trim()} onClick={() => void testBot()} className="flex-1 h-8 rounded-lg border border-indigo-300 bg-white text-indigo-900 font-semibold disabled:opacity-40 flex items-center justify-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" /> اختبار
              </button>
              <button type="button" disabled={!activeBotId || !testChatId.trim() || !liveUserId.trim()} onClick={() => void liveDecide(true)} className="px-2 h-8 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-40">قبول</button>
              <button type="button" disabled={!activeBotId || !testChatId.trim() || !liveUserId.trim()} onClick={() => void liveDecide(false)} className="px-2 h-8 rounded-lg bg-rose-600 text-white font-semibold disabled:opacity-40">رفض</button>
            </div>
          </div>
        </div>

        {notice && <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg p-2.5">{notice}</div>}
        {errMsg && <div className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{errMsg}</div>}
      </div>

      {/* Queue List */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
        {requests.length === 0 ? (
          <p className="p-6 text-center text-slate-500">لا توجد طلبات انضمام في الطابور حالياً.</p>
        ) : (
          requests.map((req) => (
            <div key={req.id} className="p-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {req.status === 'pending' && (
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(req.id)}
                    onChange={() => setSelectedIds((p) => (p.includes(req.id) ? p.filter((x) => x !== req.id) : [...p, req.id]))}
                    className="accent-sky-600"
                  />
                )}
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{req.applicant_name} {req.applicant_username ? `(${req.applicant_username})` : ''}</div>
                  <div className="text-slate-500">
                    {req.status === 'approved' ? 'مقبول' : req.status === 'rejected' ? 'مرفوض' : 'معلّق'}
                    {req.decision_reason ? ` · ${req.decision_reason}` : ''}
                  </div>
                </div>
              </div>
              {req.status === 'pending' && (
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="قبول" onClick={() => void bulkDecide([req.id], 'approved')} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded"><CheckCircle2 className="w-4 h-4" /></button>
                  <button type="button" aria-label="رفض" onClick={() => void bulkDecide([req.id], 'rejected')} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"><XCircle className="w-4 h-4" /></button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
