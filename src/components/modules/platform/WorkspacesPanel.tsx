import React, { useState } from 'react';
import { Archive, Building2, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { WorkspaceSummary } from '../../../types/omni';

interface WorkspacesPanelProps {
  workspaces: WorkspaceSummary[];
  currentWorkspaceId: string;
  onSwitchWorkspace: (workspaceId: string) => void;
  onMutated: () => Promise<void>;
}

const TIMEZONES = ['Asia/Riyadh', 'Asia/Dubai', 'Africa/Cairo', 'Europe/Istanbul', 'UTC'];
const CURRENCIES = ['USD', 'SAR', 'AED', 'EUR'];

export const WorkspacesPanel: React.FC<WorkspacesPanelProps> = ({
  workspaces,
  currentWorkspaceId,
  onSwitchWorkspace,
  onMutated,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [timezone, setTimezone] = useState('Asia/Riyadh');
  const [currency, setCurrency] = useState('USD');
  const [confirmAction, setConfirmAction] = useState<{ id: string; type: 'archive' | 'delete' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          timezone,
          currency,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إنشاء مساحة العمل.');
      setName('');
      setDescription('');
      setNotice(`تم إنشاء مساحة العمل "${data.workspace?.name}" بعزل بيانات كامل.`);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء الإنشاء.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleArchive = async (ws: WorkspaceSummary) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const nextStatus = ws.status === 'active' ? 'archived' : 'active';
      const res = await apiFetch(`/api/platform/workspaces/${ws.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحديث حالة مساحة العمل.');
      setConfirmAction(null);
      setNotice(nextStatus === 'archived' ? `تمت أرشفة "${ws.name}".` : `تمت إعادة تنشيط "${ws.name}".`);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التحديث.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (ws: WorkspaceSummary) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/workspaces/${ws.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف مساحة العمل.');
      setConfirmAction(null);
      if (currentWorkspaceId === ws.id) {
        onSwitchWorkspace('ws-default');
      }
      setNotice(`تم حذف مساحة العمل "${ws.name}".`);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-600" />
            <span>إنشاء مساحة عمل معزولة (Multi-Workspace Isolation)</span>
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            كل مساحة عمل تعزل الحسابات، البروكسيات، المهام، الجمهور، الرسائل، والإعدادات بالكامل في SQLite.
          </p>
        </div>

        {error && <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800">{error}</div>}
        {notice && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800">
            {notice}
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div className="lg:col-span-2">
            <label htmlFor="ws-name" className="block text-xs font-medium text-slate-700 mb-1">
              اسم مساحة العمل
            </label>
            <input
              id="ws-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: قطاع التسويق - الخليج"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="ws-tz" className="block text-xs font-medium text-slate-700 mb-1">
              المنطقة الزمنية
            </label>
            <select
              id="ws-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              dir="ltr"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ws-currency" className="block text-xs font-medium text-slate-700 mb-1">
              العملة المرجعية
            </label>
            <select
              id="ws-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              dir="ltr"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular bg-white"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="min-h-[44px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إنشاء المساحة</span>
          </button>

          <div className="sm:col-span-2 lg:col-span-5">
            <label htmlFor="ws-desc" className="block text-xs font-medium text-slate-700 mb-1">
              الوصف التشغيلي (اختياري)
            </label>
            <input
              id="ws-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="نطاق العمل، الفريق المسؤول، أو الملاحظات"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
        </form>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">مساحات العمل المسجلة ({workspaces.length})</h3>
        </div>
        <div className="divide-y divide-slate-200">
          {workspaces.map((ws) => {
            const isCurrent = ws.id === currentWorkspaceId;
            return (
              <div
                key={ws.id}
                className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{ws.name}</span>
                    {ws.isDefault && <span className="text-xs text-sky-700 font-medium">افتراضية</span>}
                    {isCurrent && <span className="text-xs text-emerald-700 font-semibold">نشطة الآن</span>}
                    {ws.status === 'archived' && <span className="text-xs text-amber-700 font-medium">مؤرشفة</span>}
                  </div>
                  {ws.description && <p className="text-xs text-slate-600">{ws.description}</p>}
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="font-mono-tabular" dir="ltr">
                      {ws.id}
                    </span>
                    <span>·</span>
                    <span className="font-mono-tabular">الحسابات: {ws.accountCount ?? 0}</span>
                    <span>·</span>
                    <span className="font-mono-tabular">الأعضاء: {ws.memberCount ?? 0}</span>
                    <span>·</span>
                    <span className="font-mono-tabular" dir="ltr">
                      {ws.timezone} · {ws.currency}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isCurrent || ws.status === 'archived'}
                    onClick={() => onSwitchWorkspace(ws.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
                      isCurrent
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-40'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isCurrent ? 'محددة حالياً' : 'تفعيل المساحة'}</span>
                  </button>

                  {!ws.isDefault && (() => {
                    const blockingCount = ws.blockingDataCount ?? ws.accountCount ?? 0;
                    const dc = ws.dataCounts;
                    const deleteTitle =
                      blockingCount > 0
                        ? dc
                          ? `لا يمكن الحذف لوجود بيانات مرتبطة (حسابات: ${dc.accounts}، جمهور: ${dc.leads}، بروكسيات: ${dc.proxies}، مهام: ${dc.tasks}، محادثات: ${dc.threads})`
                          : 'يجب تفريغ البيانات المرتبطة أولاً قبل الحذف'
                        : 'حذف مساحة العمل';
                    return (
                      <>
                        {confirmAction?.id === ws.id && confirmAction.type === 'archive' ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleToggleArchive(ws)}
                              className="min-h-[34px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                            >
                              {ws.status === 'active' ? 'تأكيد الأرشفة' : 'تأكيد الاستعادة'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmAction(null)}
                              className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-xs text-slate-600"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmAction({ id: ws.id, type: 'archive' })}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>{ws.status === 'active' ? 'أرشفة' : 'استعادة'}</span>
                          </button>
                        )}

                        {confirmAction?.id === ws.id && confirmAction.type === 'delete' ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDelete(ws)}
                              className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmAction(null)}
                              className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-xs text-slate-600"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy || blockingCount > 0}
                            title={deleteTitle}
                            onClick={() => setConfirmAction({ id: ws.id, type: 'delete' })}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-xs font-medium text-rose-700 flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
