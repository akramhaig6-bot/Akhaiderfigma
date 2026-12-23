import React, { useMemo, useState } from 'react';
import { Eye, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  ALL_AK_MODULE_IDS,
  ALL_SENSITIVE_PERMISSIONS,
  MODULE_LABELS_AR,
  SENSITIVE_PERMISSION_LABELS,
  computeEffectivePermissions,
  maskSensitivePhone,
} from '../../../engine/platformRbacLogic';
import type {
  OperatorContextSummary,
  PlatformRole,
  SensitivePermission,
  WorkspaceMemberSummary,
} from '../../../types/omni';

interface PlatformRbacPanelProps {
  operatorContext?: OperatorContextSummary;
  roles: PlatformRole[];
  members: WorkspaceMemberSummary[];
  onMutated: () => Promise<void>;
}

export const PlatformRbacPanel: React.FC<PlatformRbacPanelProps> = ({
  operatorContext,
  roles,
  members,
  onMutated,
}) => {
  const [roleNameAr, setRoleNameAr] = useState('');
  const [roleSlug, setRoleSlug] = useState('');
  const [modulePerms, setModulePerms] = useState<Record<string, ('read' | 'write')[]>>({
    campaign_orchestrator: ['read'],
    warmer: ['read', 'write'],
    scraper: ['read'],
    audience: ['read'],
  });
  const [sensitivePerms, setSensitivePerms] = useState<SensitivePermission[]>([]);

  // Interactive Permission Previewer state
  const [previewMode, setPreviewMode] = useState<'role' | 'member'>('role');
  const [previewId, setPreviewId] = useState('');

  const [confirmDeleteRoleId, setConfirmDeleteRoleId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const actorIsOwner =
    !operatorContext || operatorContext.user.isPlatformOwner || operatorContext.activeRoleSlug === 'owner';
  const actorAllowedSensitive = useMemo(
    () => new Set(operatorContext?.effectiveSensitivePermissions || ALL_SENSITIVE_PERMISSIONS),
    [operatorContext]
  );

  const toggleModuleRight = (modId: string, right: 'read' | 'write') => {
    setModulePerms((prev) => {
      const current = new Set(prev[modId] || []);
      if (current.has(right)) {
        current.delete(right);
      } else {
        current.add(right);
        if (right === 'write') current.add('read');
      }
      return { ...prev, [modId]: Array.from(current) };
    });
  };

  const toggleSensitivePerm = (perm: SensitivePermission) => {
    setSensitivePerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleNameAr.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/platform/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nameAr: roleNameAr.trim(),
          slug: roleSlug.trim() || undefined,
          modulePermissions: modulePerms,
          sensitivePermissions: sensitivePerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الدور المخصص.');
      setRoleNameAr('');
      setRoleSlug('');
      setNotice(`تم إنشاء الدور المخصص "${data.role?.nameAr}" بنجاح.`);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل حفظ الدور.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRole = async (roleId: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/platform/roles/${roleId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف الدور.');
      setConfirmDeleteRoleId(null);
      setNotice('تم حذف الدور المخصص.');
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف.');
    } finally {
      setBusy(false);
    }
  };

  const selectedPreview = useMemo(() => {
    if (previewMode === 'member' && members.length > 0) {
      const mem = members.find((m) => m.id === previewId) || members[0];
      const role = roles.find((r) => r.id === mem.roleId) || roles[0];
      if (!role) return null;
      const eff = computeEffectivePermissions(role, mem.expiresAt);
      return {
        title: `${mem.displayName} (${role.nameAr})`,
        scopeText:
          mem.scopedAccountIds.length === 0 && mem.scopedFolderIds.length === 0
            ? 'كامل مساحة العمل'
            : `${mem.scopedAccountIds.length} حساب محدد · ${mem.scopedFolderIds.length} مجلد محدد`,
        expiresAt: mem.expiresAt,
        ...eff,
      };
    }
    const role = roles.find((r) => r.id === previewId) || roles[0];
    if (!role) return null;
    const eff = computeEffectivePermissions(role, null);
    return {
      title: role.nameAr,
      scopeText: 'بحسب عضوية كل مشغّل',
      expiresAt: null,
      ...eff,
    };
  }, [previewMode, previewId, roles, members]);

  return (
    <div className="space-y-6">
      {error && <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800">{error}</div>}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800">{notice}</div>
      )}

      {/* Interactive Permission Previewer */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Eye className="w-4 h-4 text-sky-600" />
              <span>أداة معاينة الصلاحيات الفورية (Interactive Permission Previewer)</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              اختبر النتيجة الفعلية لأي دور أو مشغّل: الوحدات المتاحة، الصلاحيات الحساسة، إخفاء الهواتف، ونطاق الوصول.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="نوع المعاينة"
              value={previewMode}
              onChange={(e) => {
                setPreviewMode(e.target.value as 'role' | 'member');
                setPreviewId('');
              }}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="role">معاينة حسب الدور</option>
              <option value="member">معاينة حسب العضو</option>
            </select>
            <select
              aria-label="العنصر المراد معاينته"
              value={previewId}
              onChange={(e) => setPreviewId(e.target.value)}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              {previewMode === 'role'
                ? roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nameAr}
                    </option>
                  ))
                : members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.roleNameAr})
                    </option>
                  ))}
            </select>
          </div>
        </div>

        {selectedPreview && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">الحالة والتوصيف</div>
                <div className="text-xs font-semibold text-slate-900 mt-1">{selectedPreview.title}</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  {selectedPreview.active ? 'صلاحية نشطة' : 'منتهية الصلاحية (وصول محجوب)'}
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">نطاق الحسابات والمجلدات</div>
                <div className="text-xs font-semibold text-slate-900 mt-1">{selectedPreview.scopeText}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">معاينة عرض رقم الهاتف</div>
                <div className="text-xs font-semibold font-mono-tabular text-slate-900 mt-1" dir="ltr">
                  {maskSensitivePhone('+966501234567', selectedPreview.sensitivePermissions.includes('view_phones'))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {ALL_AK_MODULE_IDS.map((modId) => {
                const rights = selectedPreview.modulePermissions[modId] || [];
                return (
                  <div key={modId} className="border border-slate-200 rounded-lg p-2.5 text-xs">
                    <div className="font-medium text-slate-900 truncate">{MODULE_LABELS_AR[modId]}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {rights.length === 0
                        ? 'محجوب'
                        : `${rights.includes('read') ? 'قراءة' : ''}${rights.includes('write') ? ' + تعديل' : ''}`}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2">
              {ALL_SENSITIVE_PERMISSIONS.map((perm) => {
                const granted = selectedPreview.sensitivePermissions.includes(perm);
                return (
                  <div
                    key={perm}
                    className={`border rounded-lg px-2.5 py-1.5 text-xs ${
                      granted
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    {SENSITIVE_PERMISSION_LABELS[perm].labelAr}: {granted ? 'مسموح' : 'مقيد'}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Create Custom Role */}
      <form onSubmit={handleCreateCustomRole} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Plus className="w-4 h-4 text-sky-600" />
          <span>إنشاء دور مخصص بمصفوفة صلاحيات الوحدات والعمليات الحساسة</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="role-name-ar" className="block text-xs font-medium text-slate-700 mb-1">
              اسم الدور المخصص
            </label>
            <input
              id="role-name-ar"
              type="text"
              required
              value={roleNameAr}
              onChange={(e) => setRoleNameAr(e.target.value)}
              placeholder="مثال: مراقب الجودة والجمهور"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label htmlFor="role-slug" className="block text-xs font-medium text-slate-700 mb-1">
              المعرّف البرمجي Slug (اختياري)
            </label>
            <input
              id="role-slug"
              type="text"
              dir="ltr"
              value={roleSlug}
              onChange={(e) => setRoleSlug(e.target.value)}
              placeholder="qa_specialist"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
            />
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-800 mb-2">مصفوفة الوصول للوحدات الـ 15:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {ALL_AK_MODULE_IDS.map((modId) => {
              const rights = modulePerms[modId] || [];
              return (
                <div key={modId} className="flex items-center justify-between border border-slate-200 rounded-lg px-3 py-2">
                  <span className="text-xs font-medium text-slate-800">{MODULE_LABELS_AR[modId]}</span>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rights.includes('read')}
                        onChange={() => toggleModuleRight(modId, 'read')}
                      />
                      <span>قراءة</span>
                    </label>
                    <label className="flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rights.includes('write')}
                        onChange={() => toggleModuleRight(modId, 'write')}
                      />
                      <span>كتابة</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-800 mb-2">الصلاحيات الحساسة السبع:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ALL_SENSITIVE_PERMISSIONS.map((perm) => {
              const canGrant = actorIsOwner || actorAllowedSensitive.has(perm);
              return (
                <label
                  key={perm}
                  className={`flex items-start gap-2 border border-slate-200 rounded-lg p-2.5 ${
                    canGrant ? 'cursor-pointer hover:bg-slate-50' : 'opacity-50 cursor-not-allowed bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!canGrant}
                    checked={sensitivePerms.includes(perm)}
                    onChange={() => toggleSensitivePerm(perm)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {SENSITIVE_PERMISSION_LABELS[perm].labelAr}
                      {!canGrant && <span className="text-[10px] text-amber-700 font-normal"> (لا تملكها لمنحها)</span>}
                    </div>
                    <div className="text-[11px] text-slate-500">{SENSITIVE_PERMISSION_LABELS[perm].descriptionAr}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || !roleNameAr.trim()}
          className="min-h-[44px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold"
        >
          حفظ الدور المخصص
        </button>
      </form>

      {/* Existing Roles List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-600" />
            <span>الأدوار القياسية والمخصصة ({roles.length})</span>
          </h3>
        </div>
        <div className="divide-y divide-slate-200">
          {roles.map((r) => (
            <div key={r.id} className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{r.nameAr}</span>
                  <span className="text-xs font-mono-tabular text-slate-500" dir="ltr">
                    {r.slug}
                  </span>
                  <span className="text-xs text-slate-500">{r.isSystem ? 'دور نظام ثابت' : 'دور مخصص'}</span>
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  الصلاحيات الحساسة: {r.sensitivePermissions.length}/7 · الوحدات المسموحة:{' '}
                  {Object.values(r.modulePermissions).filter((v) => v.length > 0).length}/15
                </div>
              </div>
              {!r.isSystem &&
                (confirmDeleteRoleId === r.id ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteRole(r.id)}
                      className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      تأكيد الحذف
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteRoleId(null)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteRoleId(r.id)}
                    className="min-h-[38px] px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700 flex items-center gap-1.5 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف الدور</span>
                  </button>
                ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
