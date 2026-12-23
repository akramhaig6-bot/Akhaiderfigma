import React, { useState } from 'react';
import { KeyRound, LogOut, ShieldCheck, UserCheck, X } from 'lucide-react';
import { apiFetch, setActiveWorkspaceId, setInMemorySessionToken } from '../../lib/apiClient';
import type { OperatorContextSummary } from '../../types/omni';

interface OperatorAuthModalProps {
  open: boolean;
  onClose: () => void;
  operatorContext?: OperatorContextSummary;
  onAuthChanged: () => Promise<void>;
}

export const OperatorAuthModal: React.FC<OperatorAuthModalProps> = ({
  open,
  onClose,
  operatorContext,
  onAuthChanged,
}) => {
  const [tab, setTab] = useState<'login' | 'accept'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!open) return null;

  const isLocked = Boolean(operatorContext?.authRequired && !operatorContext?.authenticated);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          totpCode: totpCode.trim() || undefined,
          workspaceId: operatorContext?.activeWorkspaceId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تسجيل الدخول.');
      setInMemorySessionToken(data.token);
      if (data.activeWorkspaceId) {
        setActiveWorkspaceId(data.activeWorkspaceId);
      }
      setPassword('');
      setTotpCode('');
      await onAuthChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تسجيل الدخول.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/invitations/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviteToken: inviteToken.trim(),
          displayName: inviteDisplayName.trim(),
          password: invitePassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تفعيل الدعوة.');
      setNotice('تم تفعيل حساب المشغّل بنجاح. يمكنك تسجيل الدخول الآن بالبريد وكلمة المرور.');
      setEmail(data.user?.email || '');
      setInviteToken('');
      setInviteDisplayName('');
      setInvitePassword('');
      setTab('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قبول الدعوة.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/platform/auth/logout', { method: 'POST' });
      setInMemorySessionToken(null);
      await onAuthChanged();
      if (!operatorContext?.authRequired) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h2 id="auth-modal-title" className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-600" />
              <span>{isLocked ? 'بوابة دخول المنصة' : 'تبديل المشغّل وجلسة الوصول'}</span>
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              {operatorContext?.authMode === 'session_token'
                ? `مسجل كـ ${operatorContext.user.displayName} (${operatorContext.activeRoleNameAr})`
                : isLocked
                ? 'تم تفعيل قفل المصادقة من إعدادات المنصة. أدخل بيانات الحساب للمتابعة.'
                : 'الوضع الحالي: المالك المحلي التلقائي. يمكنك تجربة أو تبديل أي حساب مشغّل.'}
            </p>
          </div>
          {!isLocked && (
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق نافذة المصادقة"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {operatorContext?.authMode === 'session_token' && (
          <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{operatorContext.user.displayName}</div>
              <div className="text-xs text-slate-600 font-mono-tabular truncate" dir="ltr">
                {operatorContext.user.email}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleLogout}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 flex items-center gap-1.5 shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{operatorContext.authRequired ? 'تسجيل الخروج' : 'العودة للمالك المحلي'}</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError('');
            }}
            className={`min-h-[38px] text-xs font-medium rounded-md transition-colors ${
              tab === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تسجيل الدخول
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('accept');
              setError('');
            }}
            className={`min-h-[38px] text-xs font-medium rounded-md transition-colors ${
              tab === 'accept' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تفعيل دعوة برمز
          </button>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800">{error}</div>
        )}
        {notice && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800">
            {notice}
          </div>
        )}

        {tab === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-3">
            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
                البريد الإلكتروني
              </label>
              <input
                id="auth-email"
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@local.ak-telehup"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
                كلمة المرور
              </label>
              <input
                id="auth-password"
                type="password"
                required
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="auth-totp" className="block text-xs font-medium text-slate-700 mb-1">
                رمز المصادقة الثنائية TOTP (إذا كان مفعلاً)
              </label>
              <input
                id="auth-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                dir="ltr"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              <UserCheck className="w-4 h-4" />
              <span>{busy ? 'جاري التحقق...' : 'دخول بالحساب المحدد'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleAcceptInvitation} className="space-y-3">
            <div>
              <label htmlFor="invite-token" className="block text-xs font-medium text-slate-700 mb-1">
                رمز الدعوة (One-Time Invite Token)
              </label>
              <input
                id="invite-token"
                type="text"
                required
                dir="ltr"
                value={inviteToken}
                onChange={(e) => setInviteToken(e.target.value)}
                placeholder="أدخل رمز الدعوة..."
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="invite-name" className="block text-xs font-medium text-slate-700 mb-1">
                الاسم المعروض للمشغّل
              </label>
              <input
                id="invite-name"
                type="text"
                required
                value={inviteDisplayName}
                onChange={(e) => setInviteDisplayName(e.target.value)}
                placeholder="مثال: مشغل الحملات الأول"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="invite-pass" className="block text-xs font-medium text-slate-700 mb-1">
                كلمة المرور الجديدة (8 أحرف تشمل حرف إنجليزي ورقم)
              </label>
              <input
                id="invite-pass"
                type="password"
                required
                dir="ltr"
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
                placeholder="••••••••"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{busy ? 'جاري التفعيل...' : 'تفعيل الدعوة وإنشاء الحساب'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
