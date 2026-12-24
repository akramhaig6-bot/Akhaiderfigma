import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, Users, Play } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface AdminHelperRow {
  id: string;
  destChat: string;
  accountId: string;
  isCreator: boolean;
  canInviteUsers: boolean;
  status: string;
  lastError: string | null;
}

export const AdminInvitePanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [destChat, setDestChat] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [helpers, setHelpers] = useState<AdminHelperRow[]>([]);
  const [primaryAccId, setPrimaryAccId] = useState('');
  const [promoteHandle, setPromoteHandle] = useState('');
  const [promoteAccId, setPromoteAccId] = useState('');
  const [usernamesText, setUsernamesText] = useState('');
  const [delaySec, setDelaySec] = useState(6);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [batchResult, setBatchResult] = useState<{ attempted: number; succeeded: number; failed: number; blockedAccounts: string[] } | null>(null);

  const loadHelpers = useCallback(async (chat?: string) => {
    try {
      const q = chat?.trim() ? `?destChat=${encodeURIComponent(chat.trim())}` : '';
      const res = await apiFetch(`/api/suite-ext/admin-helpers${q}`);
      if (res.ok) {
        const data = await res.json();
        setHelpers(data.helpers || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadHelpers();
  }, [loadHelpers]);

  const handleScan = async () => {
    if (!destChat.trim() || selectedIds.length === 0) {
      setError('أدخل معرف المجموعة الهدف واختر الحسابات المراد فحص صلاحيتها.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/admin-helpers/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destChat, accountIds: selectedIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص الصلاحيات.');
      const ready = (data.helpers || []).filter((h: { canInviteUsers: boolean }) => h.canInviteUsers).length;
      setNotice(`تم فحص ${(data.helpers || []).length} حساب — المؤهلون للإضافة كمشرفين: ${ready}.`);
      await loadHelpers(destChat);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الفحص.');
    } finally {
      setBusy(false);
    }
  };

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/admin-helpers/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primaryAccountId: primaryAccId || connected[0]?.id,
          destChat,
          helperUsernameOrPhone: promoteHandle,
          helperAccountId: promoteAccId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذرت الترقية.');
      setNotice('تم منح صلاحية إضافة الأعضاء للحساب المساعد بنجاح.');
      setPromoteHandle('');
      await loadHelpers(destChat);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الترقية.');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const readyHelpers = helpers.filter((h) => h.destChat.toLowerCase().includes(destChat.trim().replace(/^@/, '').toLowerCase()) && h.canInviteUsers).map((h) => h.accountId);
    const fallbacks = selectedIds.filter((id) => !readyHelpers.includes(id));
    setBusy(true);
    setError('');
    setNotice('');
    setBatchResult(null);
    try {
      const res = await apiFetch('/api/suite-ext/admin-helpers/invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destChat,
          usernames: usernamesText.split(/[\n,،]+/).map((s) => s.trim()).filter(Boolean),
          helperAccountIds: readyHelpers.length > 0 ? readyHelpers : selectedIds,
          fallbackAccountIds: fallbacks,
          delaySec,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ الإضافة.');
      setBatchResult({
        attempted: data.attempted,
        succeeded: data.succeeded,
        failed: data.failed,
        blockedAccounts: data.blockedAccounts || [],
      });
      setNotice(`اكتملت الدفعة: نجح ${data.succeeded}/${data.attempted}.`);
      await loadHelpers(destChat);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التشغيل.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">مسار الإضافة المؤتمتة عبر المشرفين (Invite via Admin)</h2>
        </div>
        <p className="text-xs text-slate-600">
          يفحص صلاحية <code className="bg-slate-100 px-1 rounded">inviteUsers</code> الفعلية لكل حساب، يدعم ترقية حسابات مساعدة، ويدوّر بين المشرفين والحسابات الاحتياطية تلقائياً عند ظهور <code className="bg-slate-100 px-1 rounded">CHAT_ADMIN_REQUIRED</code>.
        </p>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">المجموعة الهدف</label>
          <input
            type="text"
            dir="ltr"
            value={destChat}
            onChange={(e) => setDestChat(e.target.value)}
            placeholder="@target_supergroup"
            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm text-left"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {connected.map((a) => {
            const active = selectedIds.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedIds((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium border ${
                  active ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {a.displayName} ({a.phone})
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleScan()}
          className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
        >
          <Users className="w-4 h-4" /> فحص صلاحيات الإشراف للحسابات المحددة
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </div>

      <form onSubmit={handlePromote} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-sky-600" /> ترقية حساب مساعد (صلاحية inviteUsers فقط)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={primaryAccId || connected[0]?.id || ''} onChange={(e) => setPrimaryAccId(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
            {connected.map((a) => <option key={a.id} value={a.id}>المالك/المرقِّي: {a.displayName}</option>)}
          </select>
          <input
            type="text"
            dir="ltr"
            required
            value={promoteHandle}
            onChange={(e) => setPromoteHandle(e.target.value)}
            placeholder="@helper_username أو الهاتف"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-left"
          />
          <select value={promoteAccId} onChange={(e) => setPromoteAccId(e.target.value)} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="">ربط بحساب داخلي (اختياري)</option>
            {connected.map((a) => <option key={a.id} value={a.id}>{a.displayName} ({a.phone})</option>)}
          </select>
        </div>
        <button type="submit" disabled={busy || !destChat.trim()} className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold">
          منح صلاحية الدعوة
        </button>
      </form>

      <form onSubmit={handleInviteBatch} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">تشغيل دفعة إضافة عبر المشرفين مع تحويل احتياطي تلقائي</h3>
        <textarea
          rows={3}
          dir="ltr"
          required
          value={usernamesText}
          onChange={(e) => setUsernamesText(e.target.value)}
          placeholder="@user1, @user2, @user3"
          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-left"
        />
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="number"
            min={2}
            max={120}
            value={delaySec}
            onChange={(e) => setDelaySec(Number(e.target.value))}
            className="w-32 min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
          <span className="text-xs text-slate-600">ثانية بين كل إضافة</span>
          <button type="submit" disabled={busy || !destChat.trim()} className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5" /> بدء الدفعة
          </button>
        </div>
        {batchResult && (
          <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono-tabular">
            محاولات: {batchResult.attempted} · نجح: {batchResult.succeeded} · فشل: {batchResult.failed} · حسابات تم عزلها: {batchResult.blockedAccounts.length}
          </div>
        )}
      </form>

      {helpers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">سجل الحسابات المساعدة ({helpers.length})</h3>
          {helpers.map((h) => (
            <div key={h.id} className="text-xs border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap justify-between gap-2">
              <span className="font-mono-tabular text-slate-800">{h.destChat} · {h.accountId}</span>
              <span className={h.canInviteUsers ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                {h.isCreator ? 'مالك' : h.canInviteUsers ? 'مشرف مؤهل للدعوة' : h.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
