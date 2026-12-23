import React, { useMemo, useState } from 'react';
import { LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { evaluateAccountWarmingEligibility, parseBatchChatTargets } from '../../engine/warmingAndScraperLogic';
import type { BatchJoinTargetResult, InviteLinkCheckResult, TelegramAccount } from '../../types/omni';
import { apiFetch } from '../../lib/apiClient';

interface BatchJoinerPanelProps {
  accounts: TelegramAccount[];
  initialTargetsText?: string;
  onRefreshState: () => Promise<void>;
  onGoToVault: () => void;
}

export const BatchJoinerPanel: React.FC<BatchJoinerPanelProps> = ({
  accounts,
  initialTargetsText = '',
  onRefreshState,
  onGoToVault,
}) => {
  const connectedAccounts = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rawTargets, setRawTargets] = useState(initialTargetsText);
  const [action, setAction] = useState<'join' | 'leave'>('join');
  const [delayMs, setDelayMs] = useState(3000);
  const [maxDelayMs, setMaxDelayMs] = useState(6000);
  const [maxTargets, setMaxTargets] = useState(25);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [summaryMsg, setSummaryMsg] = useState('');
  const [results, setResults] = useState<BatchJoinTargetResult[]>([]);
  const [checkingInvites, setCheckingInvites] = useState(false);
  const [inviteChecks, setInviteChecks] = useState<InviteLinkCheckResult[]>([]);

  React.useEffect(() => {
    if (initialTargetsText.trim()) {
      setRawTargets((prev) => {
        const existing = new Set(parseBatchChatTargets(prev));
        const incoming = parseBatchChatTargets(initialTargetsText);
        const merged = Array.from(new Set([...existing, ...incoming]));
        return merged.join('\n');
      });
    }
  }, [initialTargetsText]);

  const parsedTargets = useMemo(() => parseBatchChatTargets(rawTargets, maxTargets), [rawTargets, maxTargets]);

  const eligibilityByAccount = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateAccountWarmingEligibility>>();
    for (const acc of connectedAccounts) {
      map.set(acc.id, evaluateAccountWarmingEligibility(acc, { requireConnected: true }));
    }
    return map;
  }, [connectedAccounts]);

  const eligibleAccounts = useMemo(
    () => connectedAccounts.filter((a) => eligibilityByAccount.get(a.id)?.eligible),
    [connectedAccounts, eligibilityByAccount]
  );

  const selectedCountForEstimate = selectedIds.length > 0 ? selectedIds.length : eligibleAccounts.length > 0 ? 1 : 0;
  const estDurationSec = useMemo(() => {
    const avgDelayMs = (delayMs + Math.max(delayMs, maxDelayMs)) / 2;
    return Math.round((parsedTargets.length * selectedCountForEstimate * avgDelayMs) / 1000);
  }, [parsedTargets.length, selectedCountForEstimate, delayMs, maxDelayMs]);

  const toggleAccount = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRunBatch = async () => {
    const activeIds =
      selectedIds.length > 0
        ? selectedIds.filter((id) => eligibilityByAccount.get(id)?.eligible)
        : eligibleAccounts[0]
        ? [eligibleAccounts[0].id]
        : [];
    if (activeIds.length === 0) {
      setErrorMsg('يرجى تحديد حساب مؤهل (جاهز وغير مقيد) واحد على الأقل.');
      return;
    }
    if (parsedTargets.length === 0) {
      setErrorMsg('أدخل معرف قناة أو رابط دعوة واحد على الأقل.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setSummaryMsg('');
    setResults([]);
    try {
      const res = await apiFetch('/api/scraper/batch-join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: activeIds,
          rawTargets,
          action,
          delayMs,
          maxDelayMs: Math.max(delayMs, maxDelayMs),
          maxTargets,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل تنفيذ العملية الجماعية.');
      setResults(Array.isArray(data.results) ? data.results : []);
      setSummaryMsg(
        `اكتملت العملية: ${data.successCount ?? 0} نجاح · ${data.failCount ?? 0} تعذر عبر ${data.targetsCount ?? parsedTargets.length} هدف.`
      );
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل الاتصال بالخادم.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            الانضمام والمغادرة الجماعية للقنوات والمجموعات
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            توزيع الانضمام أو المغادرة عبر عدة حسابات متصلة على قائمة قنوات أو روابط دعوة خاصة، مع تسجيل عداد الانضمامات لكل حساب.
          </p>
        </div>
        <span className="text-xs text-slate-500">
          الأهداف الصالحة:{' '}
          <strong className="font-mono-tabular text-slate-700">{parsedTargets.length}</strong>
        </span>
      </div>

      {connectedAccounts.length === 0 ? (
        <div className="p-4 rounded-xl bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <span>يتطلب الانضمام الجماعي حساباً متصلاً بجلسة MTProto فعلية.</span>
          <button
            type="button"
            onClick={onGoToVault}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold"
          >
            ربط حساب في الخزينة
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">
              الحسابات المنفذة ({selectedIds.length} محددة من {connectedAccounts.length} متصلة)
            </span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds((prev) =>
                  prev.length === eligibleAccounts.length ? [] : eligibleAccounts.map((a) => a.id)
                )
              }
              className="text-xs font-medium text-sky-700 hover:text-sky-800"
            >
              {selectedIds.length === eligibleAccounts.length && eligibleAccounts.length > 0
                ? 'إلغاء الكل'
                : `تحديد المؤهلين (${eligibleAccounts.length})`}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2.5">
            {connectedAccounts.map((acc) => {
              const checked = selectedIds.includes(acc.id);
              const elig = eligibilityByAccount.get(acc.id);
              const isEligible = Boolean(elig?.eligible);
              return (
                <label
                  key={acc.id}
                  title={!isEligible ? elig?.reasonAr || 'حساب غير مؤهل' : ''}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs ${
                    !isEligible
                      ? 'bg-amber-50/60 text-slate-400 cursor-not-allowed'
                      : checked
                      ? 'bg-sky-50 text-slate-900 cursor-pointer'
                      : 'hover:bg-slate-50 text-slate-700 cursor-pointer'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!isEligible}
                      onChange={() => isEligible && toggleAccount(acc.id)}
                      className="w-4 h-4 accent-sky-600 shrink-0"
                    />
                    <span className="truncate font-medium">
                      {acc.displayName}
                      {!isEligible && <span className="block text-[10px] text-amber-700 truncate">{elig?.reasonAr || 'غير مؤهل'}</span>}
                    </span>
                  </span>
                  <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                    {acc.dailyJoinsUsed ?? 0}/{acc.dailyJoinsCap ?? 15} اليوم
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label htmlFor="batch-join-action" className="block text-xs font-medium text-slate-700 mb-1.5">
            نوع العملية
          </label>
          <select
            id="batch-join-action"
            value={action}
            onChange={(e) => setAction(e.target.value === 'leave' ? 'leave' : 'join')}
            className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="join">انضمام للقنوات / روابط الدعوة (Join)</option>
            <option value="leave">مغادرة القنوات المحددة (Leave)</option>
          </select>
        </div>
        <div>
          <label htmlFor="batch-join-delay" className="block text-xs font-medium text-slate-700 mb-1.5">
            الفاصل الأدنى (400–30000 ms)
          </label>
          <input
            id="batch-join-delay"
            type="number"
            dir="ltr"
            min={400}
            max={30000}
            value={delayMs}
            onChange={(e) => setDelayMs(Math.max(400, Math.min(30000, Number(e.target.value) || 400)))}
            placeholder="900"
            className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
          />
        </div>
        <div>
          <label htmlFor="batch-join-delay-max" className="block text-xs font-medium text-slate-700 mb-1.5">
            الفاصل الأقصى (عشوائي ms)
          </label>
          <input
            id="batch-join-delay-max"
            type="number"
            dir="ltr"
            min={delayMs}
            max={30000}
            value={maxDelayMs}
            onChange={(e) => setMaxDelayMs(Math.max(delayMs, Math.min(30000, Number(e.target.value) || delayMs)))}
            placeholder="1400"
            className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
          />
        </div>
        <div>
          <label htmlFor="batch-join-max-targets" className="block text-xs font-medium text-slate-700 mb-1.5">
            سقف الأهداف (1–100 هدف)
          </label>
          <input
            id="batch-join-max-targets"
            type="number"
            min={1}
            max={100}
            value={maxTargets}
            onChange={(e) => setMaxTargets(Math.max(1, Math.min(100, Number(e.target.value) || 25)))}
            placeholder="25"
            className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
        </div>
      </div>

      <div>
        <label htmlFor="batch-join-targets" className="block text-xs font-medium text-slate-700 mb-1.5">
          قائمة القنوات أو المجموعات أو روابط الدعوة الخاصة (رابط في كل سطر — حتى {maxTargets} هدفاً)
        </label>
        <textarea
          id="batch-join-targets"
          rows={4}
          dir="ltr"
          value={rawTargets}
          onChange={(e) => setRawTargets(e.target.value)}
          placeholder={'@channel_one\nhttps://t.me/channel_two\nhttps://t.me/+InviteHashCode'}
          className="w-full p-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
        />
      </div>

      {estDurationSec > 45 && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
          تنبيه المدة: تقدير التنفيذ المتسلسل حوالي <strong>{Math.ceil(estDurationSec / 60)} دقيقة</strong> ({estDurationSec} ثانية). يُفضل تقسيم الأهداف على دفعات أصغر لتفادي انقطاع الطلب أو بلوغ مهلة المتصفح.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={checkingInvites || connectedAccounts.length === 0 || parsedTargets.length === 0}
          onClick={async () => {
            const activeAcc = selectedIds[0] || connectedAccounts[0]?.id;
            if (!activeAcc) return;
            setCheckingInvites(true);
            setErrorMsg('');
            try {
              const res = await apiFetch('/api/scraper-hub/check-invites', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accountId: activeAcc, targets: parsedTargets }),
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'تعذر فحص روابط الدعوة.');
              setInviteChecks(Array.isArray(data.results) ? data.results : []);
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'تعذر الفحص.');
            } finally {
              setCheckingInvites(false);
            }
          }}
          className="min-h-[44px] px-4 py-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-sky-900 text-xs font-semibold flex items-center gap-2 whitespace-nowrap"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{checkingInvites ? 'جاري فحص الروابط...' : 'فحص روابط الدعوة قبل الانضمام'}</span>
        </button>

        <button
          type="button"
          disabled={busy || connectedAccounts.length === 0 || parsedTargets.length === 0}
          onClick={handleRunBatch}
          className="min-h-[44px] px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap"
        >
          {action === 'join' ? <LogIn className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
          <span>
            {busy
              ? 'جاري التنفيذ المتسلسل...'
              : action === 'join'
              ? `بدء الانضمام الجماعي (${parsedTargets.length})`
              : `بدء المغادرة الجماعية (${parsedTargets.length})`}
          </span>
        </button>
        {summaryMsg && <span className="text-xs text-emerald-700 font-medium">{summaryMsg}</span>}
        {errorMsg && <span className="text-xs text-rose-700 font-medium">{errorMsg}</span>}
      </div>

      {inviteChecks.length > 0 && (
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
          {inviteChecks.map((chk) => {
            const badge: Record<InviteLinkCheckResult['status'], { label: string; cls: string }> = {
              valid: { label: 'صالح للانضمام', cls: 'bg-emerald-50 text-emerald-700' },
              already_joined: { label: 'منضم مسبقاً', cls: 'bg-sky-50 text-sky-700' },
              request_needed: { label: 'يتطلب موافقة', cls: 'bg-amber-50 text-amber-800' },
              expired: { label: 'منتهي الصلاحية', cls: 'bg-rose-50 text-rose-700' },
              invalid: { label: 'غير صالح', cls: 'bg-rose-50 text-rose-700' },
              error: { label: 'خطأ فحص', cls: 'bg-slate-100 text-slate-600' },
            };
            const b = badge[chk.status];
            return (
              <div key={chk.target} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span dir="ltr" className="font-mono text-slate-900">{chk.target}</span>
                  {chk.title && <span className="ms-2 text-slate-600">({chk.title})</span>}
                  {typeof chk.participantsCount === 'number' && (
                    <span className="ms-2 text-slate-400 font-mono-tabular">{chk.participantsCount} عضو</span>
                  )}
                </div>
                <span className={`px-2 py-0.5 rounded font-semibold ${b.cls}`}>
                  {b.label}{chk.error ? ` — ${chk.error}` : ''}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {results.length > 0 && (
        <div className="divide-y divide-slate-200 border-t border-slate-200 pt-2 max-h-60 overflow-y-auto">
          {results.map((r, idx) => (
            <div key={`${r.target}-${r.accountId}-${idx}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span dir="ltr" className="font-mono-tabular text-slate-900 font-medium truncate">
                  {r.target}
                </span>
                <span aria-hidden="true">·</span>
                <span dir="ltr" className="font-mono-tabular text-slate-500 shrink-0">
                  {r.accountPhone}
                </span>
              </div>
              <span className={r.ok ? 'text-emerald-700 font-medium shrink-0' : 'text-rose-700 font-medium shrink-0'}>
                {r.ok ? 'تم بنجاح' : r.error || 'تعذر التنفيذ'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
