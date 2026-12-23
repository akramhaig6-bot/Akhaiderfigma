import React, { useState } from 'react';
import { KeyRound, Lock, MailPlus, ShieldAlert, Trash2, Unlock, UserPlus } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type {
  AccountFolder,
  OperatorContextSummary,
  PlatformInvitation,
  PlatformRole,
  PlatformSessionSummary,
  TelegramAccount,
  WorkspaceMemberSummary,
} from '../../../types/omni';

interface PlatformUsersPanelProps {
  operatorContext?: OperatorContextSummary;
  ownerHasPassword: boolean;
  roles: PlatformRole[];
  members: WorkspaceMemberSummary[];
  invitations: PlatformInvitation[];
  sessions: PlatformSessionSummary[];
  accounts: TelegramAccount[];
  accountFolders: AccountFolder[];
  onMutated: () => Promise<void>;
}

export const PlatformUsersPanel: React.FC<PlatformUsersPanelProps> = ({
  operatorContext,
  ownerHasPassword,
  roles,
  members,
  invitations,
  sessions,
  accounts,
  accountFolders,
  onMutated,
}) => {
  const [ownerPasswordInput, setOwnerPasswordInput] = useState('');
  const [ownerReauthPassword, setOwnerReauthPassword] = useState('');
  const [ownerReauthTotp, setOwnerReauthTotp] = useState('');
  const [confirmDisableAuth, setConfirmDisableAuth] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpAuthUri?: string; otpauthUri?: string } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [disableTotpPassword, setDisableTotpPassword] = useState('');
  const [disableTotpCode, setDisableTotpCode] = useState('');
  const [confirmDisableTotp, setConfirmDisableTotp] = useState(false);

  // Create Operator directly
  const [opEmail, setOpEmail] = useState('');
  const [opName, setOpName] = useState('');
  const [opPass, setOpPass] = useState('');
  const [opRoleId, setOpRoleId] = useState('');
  const [opExpiresAt, setOpExpiresAt] = useState('');
  const [opFolderIds, setOpFolderIds] = useState<number[]>([]);
  const [opAccountIds, setOpAccountIds] = useState<string[]>([]);

  // Invite form
  const [invEmail, setInvEmail] = useState('');
  const [invRoleId, setInvRoleId] = useState('');
  const [invHours, setInvHours] = useState('48');
  const [createdInviteToken, setCreatedInviteToken] = useState('');

  // Inline confirmations for members / invitations / sessions
  const [pendingRoleChange, setPendingRoleChange] = useState<{ memberId: string; roleId: string; roleName: string } | null>(null);
  const [confirmToggleMemberId, setConfirmToggleMemberId] = useState<string | null>(null);
  const [confirmRevokeInviteId, setConfirmRevokeInviteId] = useState<string | null>(null);
  const [confirmRevokeSessionId, setConfirmRevokeSessionId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const defaultRoleId = opRoleId || roles.find((r) => r.slug === 'operator')?.id || roles[0]?.id || '';
  const defaultInvRoleId = invRoleId || roles.find((r) => r.slug === 'operator')?.id || roles[0]?.id || '';
  const needsOwnerReauth = ownerHasPassword && operatorContext?.authMode === 'session_token';
  const ownerEmailLabel = operatorContext?.user?.email || 'owner@ak-telehup.local';

  const formatInviteStatus = (status: string): string => {
    if (status === 'pending') return 'معلّقة';
    if (status === 'accepted') return 'مقبولة';
    if (status === 'revoked') return 'ملغاة';
    if (status === 'expired') return 'منتهية';
    return status;
  };

  const toggleFolderScope = (id: number) => {
    setOpFolderIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAccountScope = (id: string) => {
    setOpAccountIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleToggleRequireAuth = async (enable: boolean) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, unknown> = {
        enabled: enable,
        ownerPassword: ownerPasswordInput || undefined,
      };
      if (!enable && needsOwnerReauth) {
        if (ownerReauthPassword) payload.currentPassword = ownerReauthPassword;
        if (ownerReauthTotp.trim()) payload.totpCode = ownerReauthTotp.trim();
      }
      const res = await apiFetch('/api/platform/auth/toggle-require', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تغيير وضع قفل المصادقة.');
      setOwnerPasswordInput('');
      setOwnerReauthPassword('');
      setOwnerReauthTotp('');
      setConfirmDisableAuth(false);
      setNotice(
        enable
          ? 'تم تفعيل بوابة الدخول الإلزامية. احتفظ ببريد المالك وكلمة مروره قبل تسجيل الخروج.'
          : 'تمت إعادة الوضع المحلي التلقائي للمالك بدون شاشة دخول.'
      );
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التحديث.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetOwnerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, string> = { password: ownerPasswordInput };
      if (needsOwnerReauth) {
        if (ownerReauthPassword) payload.currentPassword = ownerReauthPassword;
        if (ownerReauthTotp.trim()) payload.totpCode = ownerReauthTotp.trim();
      }
      const res = await apiFetch('/api/platform/auth/setup-owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ كلمة مرور المالك.');
      setOwnerPasswordInput('');
      setOwnerReauthPassword('');
      setOwnerReauthTotp('');
      setNotice('تم تعيين وتشفير كلمة مرور المالك (scrypt).');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ كلمة المرور.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartTotp = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/platform/auth/totp/setup', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تهيئة TOTP.');
      setTotpSetup(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر بدء TOTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/auth/totp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpVerifyCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'رمز التحقق غير صحيح.');
      setTotpSetup(null);
      setTotpVerifyCode('');
      setNotice('تم تفعيل المصادقة الثنائية TOTP لحسابك بنجاح.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التفعيل.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableTotp = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, string> = {};
      if (disableTotpPassword) payload.password = disableTotpPassword;
      if (disableTotpCode.trim()) payload.totpCode = disableTotpCode.trim();
      const res = await apiFetch('/api/platform/auth/totp/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تعطيل المصادقة الثنائية.');
      setDisableTotpPassword('');
      setDisableTotpCode('');
      setConfirmDisableTotp(false);
      setNotice('تم تعطيل المصادقة الثنائية لهذا الحساب.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تعطيل المصادقة الثنائية.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: opEmail.trim(),
          displayName: opName.trim(),
          password: opPass,
          roleId: defaultRoleId,
          scopedFolderIds: opFolderIds,
          scopedAccountIds: opAccountIds,
          expiresAt: opExpiresAt ? new Date(opExpiresAt).toISOString() : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إنشاء المشغّل.');
      setOpEmail('');
      setOpName('');
      setOpPass('');
      setOpExpiresAt('');
      setOpFolderIds([]);
      setOpAccountIds([]);
      setNotice(
        `تمت إضافة المشغّل "${data.member?.displayName || ''}" وتحديد نطاق صلاحياته. (إذا كان البريد مسجلاً مسبقاً في المنصة فستبقى كلمة مروره الحالية كما هي).`
      );
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الإضافة.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateMember = async (memberId: string, patch: Record<string, unknown>, successMsg?: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/members/${memberId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث العضو.');
      setPendingRoleChange(null);
      setConfirmToggleMemberId(null);
      if (successMsg) setNotice(successMsg);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التحديث.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setCreatedInviteToken('');
    try {
      const res = await apiFetch('/api/platform/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: invEmail.trim(),
          roleId: defaultInvRoleId,
          expiresInHours: Number(invHours) || 48,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إنشاء الدعوة.');
      setCreatedInviteToken(data.inviteToken || '');
      setInvEmail('');
      setNotice('تم إنشاء دعوة مشغّل برمز صالح لمرة واحدة.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إنشاء الدعوة.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvitation = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/invitations/${id}/revoke`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إلغاء الدعوة.');
      setConfirmRevokeInviteId(null);
      setNotice('تم إلغاء الدعوة.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إلغاء الدعوة.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeSession = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/sessions/${id}/revoke`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إنهاء الجلسة.');
      setConfirmRevokeSessionId(null);
      setNotice('تم إنهاء الجلسة.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل إنهاء الجلسة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800">{error}</div>}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800">{notice}</div>
      )}

      {/* Auth Gate + Personal TOTP */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                {operatorContext?.authRequired ? (
                  <Lock className="w-4 h-4 text-amber-600" />
                ) : (
                  <Unlock className="w-4 h-4 text-emerald-600" />
                )}
                <span>بوابة تسجيل الدخول الاختيارية</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                الافتراضي هو وضع المالك المحلي التلقائي بدون شاشة دخول. عند تفعيل القفل، تصبح كل مسارات API محمية بجلسة دخول.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-800 shrink-0">
              {operatorContext?.authRequired ? 'مفعل (محمي)' : 'معطل (محلي)'}
            </span>
          </div>

          {needsOwnerReauth && (
            <div className="space-y-2 rounded-lg bg-amber-50 border border-amber-200 p-3">
              <div className="text-[11px] font-medium text-amber-900">
                لإعادة تعيين كلمة مرور المالك أو تعطيل بوابة الدخول الإلزامية، أدخل كلمة المرور الحالية أو رمز TOTP:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="password"
                  autoComplete="current-password"
                  value={ownerReauthPassword}
                  onChange={(e) => setOwnerReauthPassword(e.target.value)}
                  placeholder="كلمة المرور الحالية"
                  className="min-h-[38px] px-3 rounded-lg border border-amber-300 text-xs bg-white"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  dir="ltr"
                  value={ownerReauthTotp}
                  onChange={(e) => setOwnerReauthTotp(e.target.value)}
                  placeholder="أو رمز TOTP (6 أرقام)"
                  className="min-h-[38px] px-3 rounded-lg border border-amber-300 text-xs font-mono-tabular bg-white"
                />
              </div>
            </div>
          )}

          <form onSubmit={handleSetOwnerPassword} className="space-y-2">
            <label htmlFor="owner-pass-input" className="block text-xs font-medium text-slate-700">
              {ownerHasPassword ? `تحديث كلمة مرور المالك المحلي (${ownerEmailLabel})` : 'تعيين كلمة مرور المالك المحلي'}
            </label>
            <div className="flex gap-2">
              <input
                id="owner-pass-input"
                type="password"
                dir="ltr"
                value={ownerPasswordInput}
                onChange={(e) => setOwnerPasswordInput(e.target.value)}
                placeholder="8+ أحرف تشمل حرف إنجليزي ورقم"
                className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
              <button
                type="submit"
                disabled={busy || ownerPasswordInput.length < 8 || (needsOwnerReauth && !ownerReauthPassword && !ownerReauthTotp.trim())}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-xs font-semibold text-slate-800"
              >
                حفظ كلمة المرور
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {operatorContext?.authRequired ? (
              confirmDisableAuth ? (
                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-900">
                  <span>سيؤدي هذا لإزالة شاشة الدخول وإعادة الوضع المحلي المفتوح. هل أنت متأكد؟</span>
                  <button
                    type="button"
                    disabled={busy || (needsOwnerReauth && !ownerReauthPassword && !ownerReauthTotp.trim())}
                    onClick={() => handleToggleRequireAuth(false)}
                    className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold"
                  >
                    تأكيد التعطيل
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisableAuth(false)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700"
                  >
                    تراجع
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDisableAuth(true)}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                >
                  إرجاع الوضع المحلي التلقائي
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={busy || (!ownerHasPassword && ownerPasswordInput.length < 8)}
                onClick={() => handleToggleRequireAuth(true)}
                className="min-h-[40px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold"
              >
                تفعيل قفل تسجيل الدخول الإلزامي
              </button>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-sky-600" />
                <span>المصادقة الثنائية للحساب الحالي (TOTP 2FA)</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                حماية الجلسة برمز متغير كل 30 ثانية عبر Google Authenticator أو Authy.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-800 shrink-0">
              {operatorContext?.user?.totpEnabled ? 'مفعل' : 'غير مفعل'}
            </span>
          </div>

          {operatorContext?.user?.totpEnabled ? (
            <div className="space-y-2">
              {operatorContext.authMode === 'session_token' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={disableTotpPassword}
                    onChange={(e) => setDisableTotpPassword(e.target.value)}
                    placeholder="كلمة المرور الحالية (للتأكيد)"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    dir="ltr"
                    value={disableTotpCode}
                    onChange={(e) => setDisableTotpCode(e.target.value)}
                    placeholder="أو رمز TOTP حالي (6 أرقام)"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
                  />
                </div>
              )}
              {confirmDisableTotp ? (
                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-900">
                  <span>تأكيد تعطيل المصادقة الثنائية (TOTP) لهذا الحساب؟</span>
                  <button
                    type="button"
                    disabled={busy || (operatorContext.authMode === 'session_token' && !disableTotpPassword && !disableTotpCode.trim())}
                    onClick={handleDisableTotp}
                    className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold"
                  >
                    تأكيد التعطيل
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisableTotp(false)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-700"
                  >
                    تراجع
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy || (operatorContext.authMode === 'session_token' && !disableTotpPassword && !disableTotpCode.trim())}
                  onClick={() => setConfirmDisableTotp(true)}
                  className="min-h-[40px] px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-xs font-semibold text-rose-700"
                >
                  تعطيل TOTP لهذا الحساب
                </button>
              )}
            </div>
          ) : totpSetup ? (
            <form onSubmit={handleVerifyTotp} className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-xs text-slate-700">
                المفتاح السري (Base32):{' '}
                <span className="font-mono-tabular font-semibold text-slate-900 select-all" dir="ltr">
                  {totpSetup.secret}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 font-mono-tabular break-all" dir="ltr">
                {totpSetup.otpAuthUri || totpSetup.otpauthUri || ''}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  dir="ltr"
                  required
                  value={totpVerifyCode}
                  onChange={(e) => setTotpVerifyCode(e.target.value)}
                  placeholder="أدخل رمز 6 أرقام"
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[40px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                >
                  تأكيد وتفعيل
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartTotp}
              className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
            >
              إعداد وتفعيل TOTP الآن
            </button>
          )}
        </div>
      </div>

      {/* Add Operator + Create Invitation */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <form
          onSubmit={handleCreateMember}
          className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-sky-600" />
            <span>إضافة مشغّل وتحديد نطاق الحسابات/المجلدات والمدة</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="op-email" className="block text-xs font-medium text-slate-700 mb-1">
                البريد الإلكتروني
              </label>
              <input
                id="op-email"
                type="email"
                required
                dir="ltr"
                value={opEmail}
                onChange={(e) => setOpEmail(e.target.value)}
                placeholder="operator@team.local"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="op-name" className="block text-xs font-medium text-slate-700 mb-1">
                اسم المشغّل
              </label>
              <input
                id="op-name"
                type="text"
                required
                value={opName}
                onChange={(e) => setOpName(e.target.value)}
                placeholder="مثال: أحمد — فريق الإضافة"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="op-pass" className="block text-xs font-medium text-slate-700 mb-1">
                كلمة المرور الأولية
              </label>
              <input
                id="op-pass"
                type="password"
                required
                dir="ltr"
                value={opPass}
                onChange={(e) => setOpPass(e.target.value)}
                placeholder="8+ أحرف تشمل حرف ورقم"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="op-role" className="block text-xs font-medium text-slate-700 mb-1">
                الدور الوظيفي
              </label>
              <select
                id="op-role"
                value={defaultRoleId}
                onChange={(e) => setOpRoleId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="op-expiry" className="block text-xs font-medium text-slate-700 mb-1">
                تاريخ انتهاء الوصول المؤقت (اختياري — اتركه فارغاً للوصول الدائم)
              </label>
              <input
                id="op-expiry"
                type="datetime-local"
                dir="ltr"
                value={opExpiresAt}
                onChange={(e) => setOpExpiresAt(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
            </div>
          </div>

          {accountFolders.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">
                تقييد الوصول بمجلدات محددة (عدم التحديد = كل المجلدات):
              </div>
              <div className="flex flex-wrap gap-2">
                {accountFolders.map((f) => (
                  <label
                    key={f.id}
                    className="flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 rounded-md px-2.5 py-1 cursor-pointer bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={opFolderIds.includes(f.id)}
                      onChange={() => toggleFolderScope(f.id)}
                    />
                    <span>{f.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {accounts.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">
                أو تقييد بحسابات تيليغرام محددة ({opAccountIds.length} محدد):
              </div>
              <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 border border-slate-200 rounded-lg p-2">
                {accounts.map((acc) => (
                  <label key={acc.id} className="flex items-center gap-1.5 text-xs text-slate-700 truncate">
                    <input
                      type="checkbox"
                      checked={opAccountIds.includes(acc.id)}
                      onChange={() => toggleAccountScope(acc.id)}
                    />
                    <span className="truncate">{acc.displayName}</span>
                    <span className="font-mono-tabular text-slate-500 text-[11px]" dir="ltr">
                      {acc.phone}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold"
          >
            إضافة المشغّل للمساحة
          </button>
        </form>

        <form onSubmit={handleCreateInvitation} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <MailPlus className="w-4 h-4 text-sky-600" />
            <span>إنشاء دعوة لمرة واحدة</span>
          </h3>
          <div>
            <label htmlFor="inv-email" className="block text-xs font-medium text-slate-700 mb-1">
              بريد المدعو
            </label>
            <input
              id="inv-email"
              type="email"
              required
              dir="ltr"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder="invited@team.local"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
            />
          </div>
          <div>
            <label htmlFor="inv-role" className="block text-xs font-medium text-slate-700 mb-1">
              الدور المعين
            </label>
            <select
              id="inv-role"
              value={defaultInvRoleId}
              onChange={(e) => setInvRoleId(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nameAr}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="inv-hours" className="block text-xs font-medium text-slate-700 mb-1">
              صلاحية الدعوة (ساعات)
            </label>
            <input
              id="inv-hours"
              type="number"
              min={1}
              max={720}
              dir="ltr"
              value={invHours}
              onChange={(e) => setInvHours(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold"
          >
            توليد رمز الدعوة
          </button>

          {createdInviteToken && (
            <div className="bg-sky-50 border border-sky-200 rounded-lg p-3 space-y-1">
              <div className="text-[11px] font-semibold text-sky-900">انسخ رمز الدعوة (يظهر مرة واحدة فقط):</div>
              <div className="text-xs font-mono-tabular text-sky-950 break-all select-all" dir="ltr">
                {createdInviteToken}
              </div>
            </div>
          )}
        </form>
      </div>

      {/* Members Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">أعضاء مساحة العمل ({members.length})</h3>
        </div>
        <div className="divide-y divide-slate-200">
          {members.map((m) => (
            <div key={m.id} className="p-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{m.displayName}</span>
                  <span className="text-xs font-mono-tabular text-slate-500" dir="ltr">
                    {m.email}
                  </span>
                  {m.isPlatformOwner && <span className="text-xs text-sky-700 font-medium">مالك المنصة</span>}
                  {!m.isActive && <span className="text-xs text-rose-700 font-medium">معطل</span>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span>النطاق: {m.scopedAccountIds.length === 0 && m.scopedFolderIds.length === 0 ? 'كامل المساحة' : `${m.scopedAccountIds.length} حساب · ${m.scopedFolderIds.length} مجلد`}</span>
                  {m.expiresAt && (
                    <span className="font-mono-tabular text-amber-700" dir="ltr">
                      ينتهي: {m.expiresAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  )}
                  <span>TOTP: {m.totpEnabled ? 'مفعل' : 'لا'}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label={`دور ${m.displayName}`}
                  value={pendingRoleChange?.memberId === m.id ? pendingRoleChange.roleId : m.roleId}
                  disabled={busy || m.isPlatformOwner}
                  onChange={(e) => {
                    const nextRoleId = e.target.value;
                    if (nextRoleId === m.roleId) {
                      setPendingRoleChange(null);
                      return;
                    }
                    const nextRoleName = roles.find((r) => r.id === nextRoleId)?.nameAr || nextRoleId;
                    setPendingRoleChange({ memberId: m.id, roleId: nextRoleId, roleName: nextRoleName });
                  }}
                  className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white disabled:opacity-60"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nameAr}
                    </option>
                  ))}
                </select>
                {pendingRoleChange?.memberId === m.id && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    <span>تغيير إلى «{pendingRoleChange.roleName}»؟</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleUpdateMember(
                          m.id,
                          { roleId: pendingRoleChange.roleId },
                          `تم تغيير دور «${m.displayName}» إلى «${pendingRoleChange.roleName}».`
                        )
                      }
                      className="px-2 py-0.5 rounded bg-amber-700 text-white font-semibold disabled:opacity-50"
                    >
                      تأكيد
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingRoleChange(null)}
                      className="px-1.5 py-0.5 text-slate-600"
                    >
                      إلغاء
                    </button>
                  </span>
                )}
                {!m.isPlatformOwner &&
                  (confirmToggleMemberId === m.id ? (
                    <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900">
                      <span>{m.isActive ? `تعطيل «${m.displayName}»؟` : `إعادة تفعيل «${m.displayName}»؟`}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleUpdateMember(
                            m.id,
                            { isActive: !m.isActive },
                            m.isActive ? `تم تعطيل العضو «${m.displayName}».` : `تم تفعيل العضو «${m.displayName}».`
                          )
                        }
                        className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold disabled:opacity-50"
                      >
                        تأكيد
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmToggleMemberId(null)}
                        className="px-1.5 py-0.5 text-slate-600"
                      >
                        تراجع
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmToggleMemberId(m.id)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800"
                    >
                      {m.isActive ? 'تعطيل' : 'تفعيل'}
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Invitations & Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">سجل الدعوات ({invitations.length})</h3>
          </div>
          {invitations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">لا توجد دعوات مسجلة في هذه المساحة.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {invitations.map((inv) => (
                <div key={inv.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold font-mono-tabular text-slate-900 truncate" dir="ltr">
                      {inv.email}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {inv.roleNameAr || inv.roleId} · الحالة: {formatInviteStatus(inv.status)}
                    </div>
                  </div>
                  {inv.status === 'pending' &&
                    (confirmRevokeInviteId === inv.id ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRevokeInvitation(inv.id)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          تأكيد الإلغاء
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeInviteId(null)}
                          className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRevokeInviteId(inv.id)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 font-medium shrink-0"
                      >
                        إلغاء الدعوة
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-slate-500" />
              <span>الجلسات المفتوحة ({sessions.length})</span>
            </h3>
          </div>
          {sessions.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">لا توجد جلسات دخول نشطة عبر التوكن حالياً.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {sessions.map((s) => (
                <div key={s.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {s.userDisplayName}{' '}
                      {s.isCurrent && <span className="text-emerald-700 font-medium">(جلستك الحالية)</span>}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular truncate" dir="ltr">
                      {s.ipAddress} · {s.lastSeenAt.slice(0, 19).replace('T', ' ')}
                    </div>
                  </div>
                  {!s.revokedAt ? (
                    confirmRevokeSessionId === s.id ? (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {s.isCurrent && (
                          <span className="text-[11px] font-medium text-amber-800">
                            تحذير: سيُخرجك هذا من الجلسة الحالية!
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRevokeSession(s.id)}
                          className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          تأكيد الإنهاء
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeSessionId(null)}
                          className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRevokeSessionId(s.id)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 font-medium flex items-center gap-1 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إلغاء</span>
                      </button>
                    )
                  ) : (
                    <span className="text-xs text-slate-400">ملغاة</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
