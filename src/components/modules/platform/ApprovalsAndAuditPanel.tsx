import React, { useMemo, useState } from 'react';
import { Check, ClipboardCheck, FileSearch, Send, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { ALL_SENSITIVE_PERMISSIONS, SENSITIVE_PERMISSION_LABELS } from '../../../engine/platformRbacLogic';
import type { ApprovalRequest, RbacAuditEvent, SensitivePermission } from '../../../types/omni';

const DECISION_LABELS_AR: Record<RbacAuditEvent['decision'], string> = {
  allow: 'مسموح',
  deny: 'مرفوض',
  info: 'معلوماتي',
};

const ROLE_LABELS_AR: Record<string, string> = {
  owner: 'المالك',
  admin: 'مدير عام',
  supervisor: 'مشرف عمليات',
  operator: 'مشغّل',
  viewer: 'مشاهد فقط',
  invited: 'مدعو',
  anonymous: 'زائر',
  none: 'بدون عضوية',
  api_key: 'مفتاح API',
};

const TARGET_TYPE_LABELS_AR: Record<string, string> = {
  account: 'حساب',
  member: 'عضو',
  role: 'دور',
  invitation: 'دعوة',
  session: 'جلسة',
  workspace: 'مساحة عمل',
  approval: 'طلب موافقة',
  setting: 'إعداد',
  user: 'مستخدم',
  platform: 'المنصة',
  api_route: 'مسار API',
  system_settings: 'إعدادات النظام',
  captcha_balance: 'رصيد الكابتشا',
  webhook: 'خطاف ويب',
  platform_api_key: 'مفتاح API',
};

interface ApprovalsAndAuditPanelProps {
  approvalRequests: ApprovalRequest[];
  auditEvents: RbacAuditEvent[];
  onMutated: () => Promise<void>;
}

export const ApprovalsAndAuditPanel: React.FC<ApprovalsAndAuditPanelProps> = ({
  approvalRequests,
  auditEvents,
  onMutated,
}) => {
  const [actionType, setActionType] = useState<SensitivePermission>('export_sessions');
  const [targetResourceId, setTargetResourceId] = useState('');
  const [reason, setReason] = useState('');
  const [auditFilter, setAuditFilter] = useState<'all' | 'allow' | 'deny' | 'info'>('all');
  const [auditQuery, setAuditQuery] = useState('');

  const [confirmDecision, setConfirmDecision] = useState<{
    id: string;
    decision: 'approved' | 'rejected' | 'executed';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainResult, setChainResult] = useState<{
    valid: boolean;
    totalChecked: number;
    reason?: string | null;
    hmacKeyConfigured?: boolean;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmitApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetResourceId.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionType,
          targetResourceId: targetResourceId.trim(),
          targetSummary: `${SENSITIVE_PERMISSION_LABELS[actionType].labelAr} (${targetResourceId.trim()})`,
          reason: reason.trim() || 'طلب تنفيذ إجراء حساس وفق سياسات الصلاحيات',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إرسال الطلب.');
      setTargetResourceId('');
      setReason('');
      setNotice('تم تسجيل طلب الموافقة في طابور المراجعة الثنائية.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الإرسال.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (id: string, decision: 'approved' | 'rejected' | 'executed') => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/approvals/${id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          reviewNote: reviewNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تسجيل القرار.');
      setConfirmDecision(null);
      setReviewNote('');
      setNotice(
        decision === 'approved'
          ? 'تم اعتماد الطلب الحساس.'
          : decision === 'executed'
          ? 'تم وسم الطلب كمنفّذ.'
          : 'تم رفض الطلب الحساس.'
      );
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر القرار.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAuditChain = async () => {
    setVerifyingChain(true);
    setError('');
    setChainResult(null);
    try {
      const res = await apiFetch('/api/platform/audit/verify');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر التحقق من سلامة السلسلة.');
      setChainResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التحقق من سلسلة التدقيق.');
    } finally {
      setVerifyingChain(false);
    }
  };

  const filteredEvents = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return auditEvents.filter((ev) => {
      if (auditFilter !== 'all' && ev.decision !== auditFilter) return false;
      if (!q) return true;
      return (
        ev.action.toLowerCase().includes(q) ||
        ev.actorEmail.toLowerCase().includes(q) ||
        ev.targetId.toLowerCase().includes(q)
      );
    });
  }, [auditEvents, auditFilter, auditQuery]);

  return (
    <div className="space-y-6">
      {error && <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800">{error}</div>}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800">{notice}</div>
      )}

      {/* Dual Approval Request Form */}
      <form onSubmit={handleSubmitApproval} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-sky-600" />
            <span>طابور الموافقات الثنائية للعمليات الحساسة (Dual-Approval Queue)</span>
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            يتيح للمشغلين طلب موافقة المالك أو المدير قبل تنفيذ إجراءات حساسة مثل تصدير الجلسات أو الحذف أو استعادة النسخ.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="apr-action" className="block text-xs font-medium text-slate-700 mb-1">
              الإجراء الحساس
            </label>
            <select
              id="apr-action"
              value={actionType}
              onChange={(e) => setActionType(e.target.value as SensitivePermission)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
            >
              {ALL_SENSITIVE_PERMISSIONS.map((perm) => (
                <option key={perm} value={perm}>
                  {SENSITIVE_PERMISSION_LABELS[perm].labelAr}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="apr-target" className="block text-xs font-medium text-slate-700 mb-1">
              معرف المورد الهدف (حساب / مفتاح / نسخة)
            </label>
            <input
              id="apr-target"
              type="text"
              required
              dir="ltr"
              value={targetResourceId}
              onChange={(e) => setTargetResourceId(e.target.value)}
              placeholder="acc-101 / ws-default"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
            />
          </div>

          <div>
            <label htmlFor="apr-reason" className="block text-xs font-medium text-slate-700 mb-1">
              سبب الطلب
            </label>
            <input
              id="apr-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مراجعة تدقيقية أو نقل جلسة"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || !targetResourceId.trim()}
          className="min-h-[44px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2"
        >
          <Send className="w-4 h-4" />
          <span>تقديم طلب موافقة</span>
        </button>
      </form>

      {/* Approval Queue List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">طلبات الموافقة ({approvalRequests.length})</h3>
        </div>
        {approvalRequests.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">لا توجد طلبات موافقة في هذه المساحة.</div>
        ) : (
          <div className="divide-y divide-slate-200">
            {approvalRequests.map((req) => (
              <div key={req.id} className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{req.targetSummary}</span>
                    <span
                      className={`text-xs font-semibold ${
                        req.status === 'approved'
                          ? 'text-emerald-700'
                          : req.status === 'rejected'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {req.status === 'pending'
                        ? 'بانتظار المراجعة'
                        : req.status === 'approved'
                        ? 'تم الاعتماد'
                        : req.status === 'rejected'
                        ? 'مرفوض'
                        : 'منفذ'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{req.reason}</p>
                  <div className="text-[11px] text-slate-500">
                    مقدم الطلب: {req.requestedByName} ·{' '}
                    <span className="font-mono-tabular" dir="ltr">
                      {req.createdAt.slice(0, 19).replace('T', ' ')}
                    </span>
                    {req.reviewedByName && ` · المراجع: ${req.reviewedByName}`}
                  </div>
                </div>

                {req.status === 'pending' &&
                  (confirmDecision?.id === req.id ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="ملاحظة المراجع (اختياري)"
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecision(req.id, confirmDecision.decision)}
                          className={`min-h-[36px] px-3 rounded-lg text-white text-xs font-semibold ${
                            confirmDecision.decision === 'rejected'
                              ? 'bg-rose-600 hover:bg-rose-700'
                              : 'bg-emerald-600 hover:bg-emerald-700'
                          }`}
                        >
                          {confirmDecision.decision === 'rejected' ? 'تأكيد الرفض' : 'تأكيد الاعتماد'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setConfirmDecision(null);
                            setReviewNote('');
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDecision({ id: req.id, decision: 'approved' })}
                        className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>اعتماد</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDecision({ id: req.id, decision: 'rejected' })}
                        className="min-h-[38px] px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>رفض</span>
                      </button>
                    </div>
                  ))}

                {req.status === 'approved' &&
                  (confirmDecision?.id === req.id && confirmDecision.decision === 'executed' ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDecision(req.id, 'executed')}
                        className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                      >
                        تأكيد التنفيذ
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDecision(null)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDecision({ id: req.id, decision: 'executed' })}
                      className="min-h-[36px] px-3 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold shrink-0"
                    >
                      وسم كمنفّذ
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Hash-Chained Append-Only RBAC Audit Feed */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileSearch className="w-4 h-4 text-sky-600" />
              <span>سجل تدقيق الصلاحيات المتسلسل (Append-Only SHA-256 Audit Log)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              كل حدث صلاحيات أو عملية حساسة يرتبط رقمياً ببصمة الحدث السابق لمنع التلاعب.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={verifyingChain}
              onClick={() => void handleVerifyAuditChain()}
              className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>{verifyingChain ? 'جاري التحقق...' : 'تحقق من السلسلة'}</span>
            </button>
            <select
              aria-label="تصفية قرارات التدقيق"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value as 'all' | 'allow' | 'deny' | 'info')}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="all">كل القرارات</option>
              <option value="allow">مسموح</option>
              <option value="deny">مرفوض</option>
              <option value="info">معلوماتي</option>
            </select>
            <input
              type="search"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="بحث بالحدث أو البريد..."
              className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>

        {chainResult && (
          <div
            className={`px-4 sm:px-6 py-2.5 border-b text-xs ${
              chainResult.valid
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {chainResult.valid
              ? `سلسلة التدقيق سليمة ومتصلة (${chainResult.totalChecked} حدث).${
                  chainResult.hmacKeyConfigured ? ' محمية بتوقيع HMAC.' : ' (فعّل OMNI_ENCRYPTION_KEY لإضافة حماية HMAC.)'
                }`
              : `تم رصد خلل في سلسلة التدقيق بعد فحص ${chainResult.totalChecked} حدث: ${chainResult.reason || 'عدم تطابق البصمة.'}`}
          </div>
        )}

        {filteredEvents.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">لا توجد أحداث مطابقة للتصفية الحالية.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">التوقيت</th>
                  <th className="py-2.5 px-4 font-semibold">الفاعل والدور</th>
                  <th className="py-2.5 px-4 font-semibold">الحدث والهدف</th>
                  <th className="py-2.5 px-4 font-semibold">القرار</th>
                  <th className="py-2.5 px-4 font-semibold">بصمة السلسلة (SHA-256)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-600 whitespace-nowrap" dir="ltr">
                      {ev.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono-tabular text-slate-900" dir="ltr">
                        {ev.actorEmail}
                      </div>
                      <div className="text-[11px] text-slate-500">{ROLE_LABELS_AR[ev.actorRole] || ev.actorRole}</div>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono-tabular font-semibold text-slate-900" dir="ltr">
                        {ev.action}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        <span>{TARGET_TYPE_LABELS_AR[ev.targetType] || ev.targetType}: </span>
                        <span className="font-mono-tabular" dir="ltr">
                          {ev.targetId}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-semibold">
                      <span
                        className={
                          ev.decision === 'deny'
                            ? 'text-rose-700'
                            : ev.decision === 'allow'
                            ? 'text-emerald-700'
                            : 'text-sky-700'
                        }
                      >
                        {DECISION_LABELS_AR[ev.decision] || ev.decision}
                      </span>
                    </td>
                    <td
                      className="py-2.5 px-4 font-mono-tabular text-[11px] text-slate-500"
                      dir="ltr"
                      title={`prev: ${ev.prevHash} -> hash: ${ev.entryHash}`}
                    >
                      {ev.entryHash.slice(0, 16)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
