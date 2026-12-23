import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Edit3,
  Flame,
  FolderPlus,
  Layers,
  Lock,
  MoreHorizontal,
  Pause,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ACCOUNT_STATE_META } from '../../../data/navigation';
import {
  ACCOUNT_ROLES_META,
  ALL_ACCOUNT_ROLES,
  DEFAULT_ACCOUNT_FILTERS,
  doesProxyMatchAccountCountry,
  extractPhoneCountryCode,
  filterAndSortAccounts,
  getCountryCodeLabel,
  type AccountAdvancedFilterOptions,
} from '../../../engine/accountVaultLogic';
import { apiFetch } from '../../../lib/apiClient';
import type {
  AccountFolder,
  AccountPool,
  AccountRole,
  AccountSavedView,
  ProxyNode,
  TelegramAccount,
  WarmingPlanProgress,
} from '../../../types/omni';

export type AccountTableColumnId =
  | 'account'
  | 'state'
  | 'health'
  | 'proxy'
  | 'pool'
  | 'tags'
  | 'role'
  | 'joinedPanelAt'
  | 'lastProfileEditAt'
  | 'currentModule'
  | 'premium'
  | 'actions';

const COLUMN_DEFS: Array<{ id: AccountTableColumnId; label: string }> = [
  { id: 'account', label: 'الحساب والهاتف والمعرّف' },
  { id: 'state', label: 'الحالة' },
  { id: 'health', label: 'الثقة والمخاطرة' },
  { id: 'proxy', label: 'البروكسي' },
  { id: 'pool', label: 'المجمع والمجلد' },
  { id: 'tags', label: 'الوسوم' },
  { id: 'role', label: 'الدور' },
  { id: 'joinedPanelAt', label: 'تاريخ الانضمام للوحة' },
  { id: 'lastProfileEditAt', label: 'آخر تعديل للملف' },
  { id: 'currentModule', label: 'الوحدة النشطة' },
  { id: 'premium', label: 'Premium' },
  { id: 'actions', label: 'إجراءات سريعة' },
];

const DEFAULT_VISIBLE_COLUMNS: AccountTableColumnId[] = [
  'account',
  'state',
  'health',
  'proxy',
  'pool',
  'tags',
  'role',
  'joinedPanelAt',
  'currentModule',
  'actions',
];

interface BulkResultEntry {
  accountId: string;
  phone: string;
  ok: boolean;
  message: string;
}

interface AccountsTableExplorerProps {
  accounts: TelegramAccount[];
  folders: AccountFolder[];
  pools: AccountPool[];
  proxies: ProxyNode[];
  savedViews: AccountSavedView[];
  warmingPlans?: WarmingPlanProgress[];
  filters: AccountAdvancedFilterOptions;
  onChangeFilters: (next: AccountAdvancedFilterOptions) => void;
  selectedIds: string[];
  onChangeSelectedIds: (ids: string[]) => void;
  onOpenCard: (acc: TelegramAccount) => void;
  onOpenContacts: (acc: TelegramAccount) => void;
  onOpenExportSession: (accountId: string) => void;
  onNavigateSubModule: (subId: string) => void;
  onRefreshState: () => Promise<void>;
}

export const AccountsTableExplorer: React.FC<AccountsTableExplorerProps> = ({
  accounts,
  folders,
  pools,
  proxies,
  savedViews,
  warmingPlans = [],
  filters,
  onChangeFilters,
  selectedIds,
  onChangeSelectedIds,
  onOpenCard,
  onOpenContacts,
  onOpenExportSession,
  onNavigateSubModule,
  onRefreshState,
}) => {
  const [visibleCols, setVisibleCols] = useState<AccountTableColumnId[]>(DEFAULT_VISIBLE_COLUMNS);
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [advFiltersOpen, setAdvFiltersOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState('#0284c7');

  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);

  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [bulkPanelMode, setBulkPanelMode] = useState<
    null | 'proxy' | 'pool' | 'tags' | 'role' | '2fa'
  >(null);
  const [bulkProxyId, setBulkProxyId] = useState('');
  const [bulkPoolId, setBulkPoolId] = useState('');
  const [bulkTagsText, setBulkTagsText] = useState('');
  const [bulkTagsOp, setBulkTagsOp] = useState<'add_tags' | 'remove_tags'>('add_tags');
  const [bulkRole, setBulkRole] = useState<AccountRole>('worker');
  const [bulk2faNew, setBulk2faNew] = useState('');
  const [bulk2faCurrent, setBulk2faCurrent] = useState('');
  const [targetMoveFolderId, setTargetMoveFolderId] = useState('1');

  const [busy, setBusy] = useState(false);
  const [progressState, setProgressState] = useState<{ label: string; completed: number; total: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [bulkReport, setBulkReport] = useState<{ title: string; rows: BulkResultEntry[] } | null>(null);
  const [confirmDeleteBulk, setConfirmDeleteBulk] = useState(false);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<number | null>(null);
  const [confirmDeleteViewId, setConfirmDeleteViewId] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [filters.counterFilter]);

  const proxyAccountCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of accounts) {
      if (a.proxyId) counts[a.proxyId] = (counts[a.proxyId] ?? 0) + 1;
    }
    return counts;
  }, [accounts]);

  const warmingMap = useMemo(() => {
    const m = new Map<string, WarmingPlanProgress>();
    for (const wp of warmingPlans) m.set(wp.accountId, wp);
    return m;
  }, [warmingPlans]);

  const filteredAccounts = useMemo(() => filterAndSortAccounts(accounts, filters), [accounts, filters]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedAccounts = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAccounts.slice(start, start + pageSize);
  }, [filteredAccounts, safePage, pageSize]);

  const allPageSelected =
    pagedAccounts.length > 0 && pagedAccounts.every((a) => selectedIds.includes(a.id));
  const allMatchingSelected =
    filteredAccounts.length > 0 && filteredAccounts.every((a) => selectedIds.includes(a.id));

  const countryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of accounts) {
      const code = a.phoneCountryCode || extractPhoneCountryCode(a.phone);
      if (code) set.add(code);
    }
    return Array.from(set).sort();
  }, [accounts]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const a of accounts) {
      for (const t of a.tags ?? []) {
        if (t.trim()) set.add(t.trim());
      }
    }
    return Array.from(set).sort();
  }, [accounts]);

  const poolMap = useMemo(() => {
    const m = new Map<string, AccountPool>();
    for (const p of pools) m.set(p.id, p);
    return m;
  }, [pools]);

  const folderMap = useMemo(() => {
    const m = new Map<number, AccountFolder>();
    for (const f of folders) m.set(f.id, f);
    return m;
  }, [folders]);

  const proxyMap = useMemo(() => {
    const m = new Map<string, ProxyNode>();
    for (const p of proxies) m.set(p.id, p);
    return m;
  }, [proxies]);

  const toggleColumn = (col: AccountTableColumnId) => {
    setVisibleCols((prev) =>
      prev.includes(col)
        ? prev.length > 2
          ? prev.filter((c) => c !== col)
          : prev
        : [...prev, col]
    );
  };

  const toggleRow = (id: string) => {
    onChangeSelectedIds(
      selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]
    );
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newFolderName.trim(), color: newFolderColor }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إنشاء المجلد.');
      await onRefreshState();
      setNewFolderName('');
      setNewFolderOpen(false);
      setNotice(`تم إنشاء مجلد «${data.folder?.name ?? ''}».`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل إنشاء المجلد.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFolder = async (folderId: number) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts/folders/${folderId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حذف المجلد.');
      if (filters.folderId === folderId) {
        onChangeFilters({ ...filters, folderId: 'all' });
      }
      await onRefreshState();
      setNotice('تم حذف المجلد ونقل الحسابات للمجلد الافتراضي.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف المجلد.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newViewName.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newViewName.trim(),
          filtersJson: JSON.stringify(filters),
          visibleColumnsJson: JSON.stringify(visibleCols),
          sortBy: filters.sortBy,
          sortDir: filters.sortDir,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ العرض.');
      await onRefreshState();
      setNewViewName('');
      setSaveViewOpen(false);
      setNotice('تم حفظ العرض المخصص.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ العرض.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyView = (view: AccountSavedView) => {
    try {
      const parsedFilters = JSON.parse(view.filtersJson) as Partial<AccountAdvancedFilterOptions>;
      onChangeFilters({ ...DEFAULT_ACCOUNT_FILTERS, ...parsedFilters });
    } catch {
      // keep current filters
    }
    try {
      const cols = JSON.parse(view.visibleColumnsJson) as AccountTableColumnId[];
      if (Array.isArray(cols) && cols.length > 0) setVisibleCols(cols);
    } catch {
      // keep columns
    }
    setPage(1);
    setNotice(`تم تطبيق العرض «${view.name}».`);
  };

  const handleDeleteView = async (viewId: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts-hub/views/${viewId}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر حذف العرض المحفوظ.');
      }
      setConfirmDeleteViewId(null);
      await onRefreshState();
      setNotice('تم حذف العرض المحفوظ.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف العرض المحفوظ.');
    } finally {
      setBusy(false);
    }
  };

  const runBulkOperation = async (
    operation:
      | 'assign_proxy'
      | 'assign_pool'
      | 'set_role'
      | 'add_tags'
      | 'remove_tags'
      | 'start_warm'
      | 'pause_warm'
      | 'stop_warm'
      | 'quarantine'
      | 'release_quarantine'
      | 'lift_spam'
      | 'disable'
      | 'enable'
      | 'archive'
      | 'unarchive'
      | 'delete',
    label: string,
    targetIds: string[] = selectedIds,
    extra: Record<string, unknown> = {}
  ) => {
    if (targetIds.length === 0) return;
    setBusy(true);
    setProgressState({ label, completed: 0, total: targetIds.length });
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/bulk-operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: targetIds, operation, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ العملية الجماعية.');
      setProgressState({ label, completed: targetIds.length, total: targetIds.length });
      await onRefreshState();
      if (operation === 'delete') onChangeSelectedIds([]);
      setBulkPanelMode(null);
      setBulkMenuOpen(false);
      setBulkReport({ title: label, rows: data.results ?? [] });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تنفيذ الإجراء الجماعي.');
    } finally {
      setBusy(false);
      setProgressState(null);
    }
  };

  const handleAutoDistributeProxies = async (ids?: string[]) => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/auto-distribute-proxies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: ids && ids.length > 0 ? ids : undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر توزيع البروكسيات.');
      await onRefreshState();
      setNotice(`تم توزيع البروكسيات السليمة تلقائياً على ${data.updated ?? 0} حساب.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التوزيع التلقائي.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkChecker = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    setProgressState({ label: 'الفحص السريع الموحد', completed: 0, total: ids.length });
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/checker/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'selected',
          accountIds: ids,
          includePremium: true,
          include2fa: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل الفحص.');
      setProgressState({ label: 'الفحص السريع الموحد', completed: ids.length, total: ids.length });
      await onRefreshState();
      setBulkReport({
        title: 'نتائج الفحص السريع الموحد',
        rows: (data.results ?? []).map(
          (r: { accountId: string; phone: string; authorized: boolean; resultStatus: string; spamSummary: string }) => ({
            accountId: r.accountId,
            phone: r.phone,
            ok: r.authorized,
            message: `${r.resultStatus} — ${r.spamSummary}`,
          })
        ),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل الفحص.');
    } finally {
      setBusy(false);
      setProgressState(null);
    }
  };

  const handleBulkExport = async (format: 'csv' | 'json') => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/export-structured', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: selectedIds, format }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر التصدير.');
      const blob = new Blob([data.content], { type: data.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename;
      a.click();
      URL.revokeObjectURL(url);
      setBulkMenuOpen(false);
      setNotice(`تم تصدير ${selectedIds.length} حساب بصيغة ${format.toUpperCase()}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التصدير.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkReauth = async () => {
    const queue = selectedIds.slice(0, 15);
    const skippedCount = Math.max(0, selectedIds.length - queue.length);
    setBusy(true);
    setErrorMsg('');
    setProgressState({ label: 'إعادة توثيق الجلسات', completed: 0, total: queue.length });
    try {
      const rows: BulkResultEntry[] = [];
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i];
        const acc = accounts.find((a) => a.id === id);
        try {
          const res = await apiFetch(`/api/accounts-hub/accounts/${id}/reauth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delayMinutes: 12 }),
          });
          const data = await res.json();
          rows.push({
            accountId: id,
            phone: acc?.phone || id,
            ok: res.ok,
            message: res.ok ? `مجدول خلال ${data.scheduledMinutes} دقيقة` : data.error || 'فشل',
          });
        } catch (err) {
          rows.push({
            accountId: id,
            phone: acc?.phone || id,
            ok: false,
            message: err instanceof Error ? err.message : 'فشل',
          });
        }
        setProgressState({ label: 'إعادة توثيق الجلسات', completed: i + 1, total: queue.length });
      }
      await onRefreshState();
      setBulkMenuOpen(false);
      if (skippedCount > 0) {
        setNotice(`تمت معالجة أول 15 حساباً فقط — تبقّى ${skippedCount} حساباً لم يُرسل لإعادة التوثيق.`);
      }
      setBulkReport({ title: 'إعادة توثيق الجلسات الجماعية', rows });
    } finally {
      setBusy(false);
      setProgressState(null);
    }
  };

  const handleBulk2faApply = async () => {
    if (!bulk2faNew.trim()) {
      setErrorMsg('أدخل كلمة مرور 2FA الجديدة.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_2fa',
          accountIds: selectedIds,
          newPassword: bulk2faNew,
          currentPassword: bulk2faCurrent || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل تعيين 2FA.');
      await onRefreshState();
      setBulk2faNew('');
      setBulk2faCurrent('');
      setBulkPanelMode(null);
      if (Array.isArray(data.results)) {
        setBulkReport({
          title: 'نتائج تعيين التحقق بخطوتين (2FA)',
          rows: data.results.map(
            (r: { accountId: string; phone: string; status: string; error?: string }) => ({
              accountId: r.accountId,
              phone: r.phone,
              ok: r.status === 'ok',
              message: r.status === 'ok' ? 'تم تحديث كلمة مرور 2FA بنجاح' : r.error || 'فشل التحديث',
            })
          ),
        });
      }
      const truncNote = data.truncatedCount > 0 ? ` (تم تجاهل ${data.truncatedCount} حساباً لتجاوز الحد 50)` : '';
      setNotice(`تم تعيين التحقق بخطوتين لـ ${data.updatedCount ?? 0} من ${Math.min(selectedIds.length, 50)} حساب.${truncNote}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تعيين 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkMoveFolder = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts/move-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: selectedIds, folderId: Number(targetMoveFolderId) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر نقل المجلد.');
      await onRefreshState();
      setNotice(`تم نقل ${data.movedCount ?? selectedIds.length} حساب إلى المجلد المحدد.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر نقل الحسابات.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickProxyChange = async (accountId: string, nextProxyId: string) => {
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts/${accountId}/proxy`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proxyId: nextProxyId || null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر تحديث البروكسي.');
      }
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل ربط البروكسي.');
    }
  };

  const handleReplaceDeadProxyRow = async (accountId: string) => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${accountId}/replace-dead-proxy`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر استبدال البروكسي.');
      await onRefreshState();
      setNotice(`تم استبدال البروكسي تلقائياً إلى ${data.proxy?.host}:${data.proxy?.port}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل استبدال البروكسي.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickPoolChange = async (accountId: string, nextPoolId: string) => {
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/pools/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], poolId: nextPoolId || null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر تحديث المجمع.');
      }
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تعيين المجمع.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Folders, Pools, Views & Search/Filters Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        {/* Folders Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onChangeFilters({ ...filters, folderId: 'all' });
              setPage(1);
            }}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border transition-colors ${
              filters.folderId === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="يعرض عدد الحسابات غير المؤرشفة عند تصفية الكل"
          >
            كل المجلدات (<span className="font-mono-tabular">{accounts.filter((a) => !a.isArchived).length}</span> نشط/غير مؤرشف · {accounts.length} إجمالي)
          </button>

          {folders.map((f) => (
            <div
              key={f.id}
              className={`inline-flex items-center rounded-lg border transition-colors ${
                filters.folderId === f.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onChangeFilters({ ...filters, folderId: f.id });
                  setPage(1);
                }}
                className="min-h-[34px] px-3 text-xs font-medium flex items-center gap-1.5"
              >
                <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: f.color || '#0284c7' }} />
                <span>{f.name}</span>
                <span className="font-mono-tabular opacity-75">({f.accountCount})</span>
              </button>
              {!f.isSystem &&
                (confirmDeleteFolderId === f.id ? (
                  <div className="inline-flex items-center gap-1 pe-1.5 ps-1 text-[11px]">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await handleDeleteFolder(f.id);
                        setConfirmDeleteFolderId(null);
                      }}
                      className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold"
                    >
                      تأكيد
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFolderId(null)}
                      className="px-1 py-0.5 rounded text-slate-400 hover:text-slate-700"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={`حذف مجلد ${f.name}`}
                    onClick={() => setConfirmDeleteFolderId(f.id)}
                    className={`pe-2 ps-1 min-h-[34px] flex items-center ${
                      filters.folderId === f.id ? 'text-slate-300 hover:text-white' : 'text-slate-400 hover:text-rose-600'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ))}
            </div>
          ))}

          <button
            type="button"
            onClick={() => setNewFolderOpen((v) => !v)}
            className="min-h-[34px] px-2.5 rounded-lg border border-dashed border-slate-300 hover:border-slate-400 text-xs text-slate-700 flex items-center gap-1"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>مجلد جديد</span>
          </button>

          {pools.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 ms-auto">
              <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5" />
                <span>المجمع:</span>
              </span>
              <select
                aria-label="تصفية حسب المجمع"
                value={filters.poolId}
                onChange={(e) => {
                  onChangeFilters({ ...filters, poolId: e.target.value });
                  setPage(1);
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
              >
                <option value="all">جميع المجمعات</option>
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {newFolderOpen && (
          <form onSubmit={handleCreateFolder} className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              required
              placeholder="اسم المجلد الجديد..."
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs"
            />
            <input
              type="color"
              aria-label="لون المجلد"
              value={newFolderColor}
              onChange={(e) => setNewFolderColor(e.target.value)}
              className="w-10 h-[38px] rounded border border-slate-300 bg-white p-0.5"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold"
            >
              حفظ المجلد
            </button>
          </form>
        )}

        {/* Search, Sort, Saved Views, Columns & Advanced Filter Toggle */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="بحث في الحسابات"
              placeholder="بحث بالاسم أو الرقم أو المعرف أو الوسوم..."
              value={filters.query}
              onChange={(e) => {
                onChangeFilters({ ...filters, query: e.target.value });
                setPage(1);
              }}
              className="w-full min-h-[38px] pr-9 pl-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          <select
            aria-label="الترتيب حسب"
            value={`${filters.sortBy}:${filters.sortDir}`}
            onChange={(e) => {
              const [sortBy, sortDir] = e.target.value.split(':') as [
                AccountAdvancedFilterOptions['sortBy'],
                'asc' | 'desc',
              ];
              onChangeFilters({ ...filters, sortBy, sortDir });
            }}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
          >
            <option value="joinedPanelAt:desc">الأحدث انضماماً للوحة</option>
            <option value="healthScore:desc">الأعلى درجة ثقة</option>
            <option value="riskScore:desc">الأعلى مخاطرة</option>
            <option value="sessionAgeDays:desc">الأكبر عمراً</option>
            <option value="lastProfileEditAt:desc">الأحدث تعديلاً للملف</option>
            <option value="displayName:asc">الاسم (أ-ي)</option>
          </select>

          <button
            type="button"
            onClick={() => setAdvFiltersOpen((v) => !v)}
            className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 ${
              advFiltersOpen
                ? 'border-sky-600 bg-sky-50 text-sky-900'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>فلاتر متقدمة</span>
          </button>

          {/* Column Picker Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setColPickerOpen((v) => !v)}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>الأعمدة</span>
            </button>
            {colPickerOpen && (
              <div className="absolute left-0 top-11 z-30 w-60 bg-white border border-slate-200 rounded-xl shadow-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 pb-1 border-b border-slate-100">
                  <span>إظهار / إخفاء الأعمدة</span>
                  <button
                    type="button"
                    onClick={() => setColPickerOpen(false)}
                    aria-label="إغلاق قائمة الأعمدة"
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {COLUMN_DEFS.map((col) => (
                    <label key={col.id} className="flex items-center gap-2 text-xs text-slate-700 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={visibleCols.includes(col.id)}
                        onChange={() => toggleColumn(col.id)}
                      />
                      <span>{col.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSaveViewOpen((v) => !v)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-sky-700" />
            <span>حفظ العرض</span>
          </button>
        </div>

        {/* Saved Views Strip */}
        {(savedViews.length > 0 || saveViewOpen) && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            {saveViewOpen && (
              <form onSubmit={handleSaveView} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  required
                  placeholder="اسم العرض المحفوظ (مثال: حسابات الخليج الجاهزة)"
                  value={newViewName}
                  onChange={(e) => setNewViewName(e.target.value)}
                  className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[36px] px-4 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                >
                  حفظ العرض الحالي
                </button>
                <button
                  type="button"
                  onClick={() => setSaveViewOpen(false)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600"
                >
                  إلغاء
                </button>
              </form>
            )}

            {savedViews.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500 font-medium">العروض المحفوظة:</span>
                {savedViews.map((v) => (
                  <div
                    key={v.id}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyView(v)}
                      className="px-2.5 py-1 hover:text-sky-700 font-medium"
                    >
                      {v.name}
                    </button>
                    {confirmDeleteViewId === v.id ? (
                      <span className="inline-flex items-center gap-1 pe-1.5 text-[11px]">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteView(v.id)}
                          className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold"
                        >
                          تأكيد
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteViewId(null)}
                          className="px-1 py-0.5 text-slate-500"
                        >
                          إلغاء
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`حذف العرض ${v.name}`}
                        onClick={() => setConfirmDeleteViewId(v.id)}
                        className="pe-2 ps-0.5 text-slate-400 hover:text-rose-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Quick Role Tag Filter Strip (A1 / Feature 1.4) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-[11px]">
          <span className="font-semibold text-slate-500 ml-1">وسم الدور:</span>
          <button
            type="button"
            onClick={() => {
              onChangeFilters({ ...filters, role: 'all' });
              setPage(1);
            }}
            className={`px-2.5 py-1 rounded-full border font-semibold transition-colors ${
              filters.role === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            الكل
          </button>
          {ALL_ACCOUNT_ROLES.map((rKey) => {
            const rMeta = ACCOUNT_ROLES_META[rKey];
            const isSelected = filters.role === rKey;
            const shortLabel = rMeta.labelAr.replace(/\s*\(.*?\)\s*/g, '').trim();
            return (
              <button
                key={rKey}
                type="button"
                onClick={() => {
                  onChangeFilters({ ...filters, role: isSelected ? 'all' : rKey });
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold whitespace-nowrap transition-colors ${
                  isSelected
                    ? 'ring-2 ring-slate-900/20 ' + rMeta.badgeClass
                    : rMeta.badgeClass + ' opacity-85 hover:opacity-100'
                }`}
                title={rMeta.descriptionAr}
              >
                <span aria-hidden="true">{rMeta.badgeEmoji}</span>
                <span>{rMeta.badgeTag}</span>
                <span className="opacity-75">{shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Advanced Multi-Facet Filters */}
        {advFiltersOpen && (
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <div>
              <label htmlFor="flt-role" className="block text-[11px] font-semibold text-slate-600 mb-1">
                الدور التشغيلي
              </label>
              <select
                id="flt-role"
                value={filters.role}
                onChange={(e) => {
                  onChangeFilters({ ...filters, role: e.target.value as AccountRole | 'all' });
                  setPage(1);
                }}
                className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">كل الأدوار</option>
                {Object.entries(ACCOUNT_ROLES_META).map(([key, meta]) => (
                  <option key={key} value={key}>
                    {meta.labelAr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="flt-tag" className="block text-[11px] font-semibold text-slate-600 mb-1">
                الوسم (Tag)
              </label>
              <select
                id="flt-tag"
                value={filters.tag}
                onChange={(e) => {
                  onChangeFilters({ ...filters, tag: e.target.value });
                  setPage(1);
                }}
                className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">كل الوسوم</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="flt-proxy" className="block text-[11px] font-semibold text-slate-600 mb-1">
                البروكسي
              </label>
              <select
                id="flt-proxy"
                value={filters.proxyId}
                onChange={(e) => {
                  onChangeFilters({ ...filters, proxyId: e.target.value });
                  setPage(1);
                }}
                className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">الكل</option>
                <option value="none">بدون بروكسي مخصص</option>
                {proxies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.host}:{p.port}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="flt-country" className="block text-[11px] font-semibold text-slate-600 mb-1">
                كود الدولة
              </label>
              <select
                id="flt-country"
                value={filters.countryCode}
                onChange={(e) => {
                  onChangeFilters({ ...filters, countryCode: e.target.value });
                  setPage(1);
                }}
                className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">كل الدول</option>
                {countryOptions.map((c) => (
                  <option key={c} value={c}>
                    {getCountryCodeLabel(c)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="flt-minage" className="block text-[11px] font-semibold text-slate-600 mb-1">
                نطاق العمر (أيام)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  id="flt-minage"
                  type="number"
                  min={0}
                  placeholder="من"
                  value={filters.minAgeDays ?? ''}
                  onChange={(e) => {
                    onChangeFilters({
                      ...filters,
                      minAgeDays: e.target.value === '' ? null : Number(e.target.value),
                    });
                    setPage(1);
                  }}
                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-200 font-mono-tabular"
                />
                <input
                  type="number"
                  min={0}
                  aria-label="الحد الأقصى للعمر بالأيام"
                  placeholder="إلى"
                  value={filters.maxAgeDays ?? ''}
                  onChange={(e) => {
                    onChangeFilters({
                      ...filters,
                      maxAgeDays: e.target.value === '' ? null : Number(e.target.value),
                    });
                    setPage(1);
                  }}
                  className="w-full min-h-[36px] px-2 rounded-lg border border-slate-200 font-mono-tabular"
                />
              </div>
            </div>

            <div className="flex flex-col justify-between gap-1.5">
              <label className="inline-flex items-center gap-1.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={filters.premiumOnly}
                  onChange={(e) => {
                    onChangeFilters({ ...filters, premiumOnly: e.target.checked });
                    setPage(1);
                  }}
                />
                <span className="font-semibold text-slate-700">Premium فقط</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  onChangeFilters(DEFAULT_ACCOUNT_FILTERS);
                  setPage(1);
                }}
                className="text-right text-sky-700 hover:text-sky-900 font-semibold"
              >
                إعادة ضبط الفلاتر
              </button>
            </div>
          </div>
        )}
      </div>

      {progressState && (
        <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-2 text-xs">
          <div className="flex items-center justify-between font-semibold text-sky-900">
            <span>جاري التنفيذ: {progressState.label}</span>
            <span className="font-mono-tabular" dir="ltr">
              {progressState.completed} / {progressState.total}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-sky-200 overflow-hidden">
            <div
              className="h-full bg-sky-600 transition-all"
              style={{
                width: `${Math.max(12, Math.round((progressState.completed / Math.max(1, progressState.total)) * 100))}%`,
              }}
            />
          </div>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="إخفاء الإشعار">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} aria-label="إخفاء الخطأ">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Rich Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="bg-slate-900 text-white rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-3">
              <span>
                المحدد: <strong className="font-mono-tabular">{selectedIds.length}</strong> حساب
              </span>
              {!allMatchingSelected && filteredAccounts.length > selectedIds.length && (
                <button
                  type="button"
                  onClick={() => onChangeSelectedIds(filteredAccounts.map((a) => a.id))}
                  className="text-sky-300 hover:underline font-semibold"
                >
                  تحديد كل المطابقين ({filteredAccounts.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => onChangeSelectedIds([])}
                className="text-slate-300 hover:text-white"
              >
                إلغاء التحديد
              </button>
            </div>

            {/* Primary Bulk Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setBulkPanelMode(bulkPanelMode === 'proxy' ? null : 'proxy')}
                className="min-h-[34px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 font-medium"
              >
                البروكسي
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAutoDistributeProxies(selectedIds)}
                className="min-h-[34px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 font-medium"
              >
                توزيع بروكسي ذكي
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setBulkPanelMode(bulkPanelMode === 'pool' ? null : 'pool')}
                className="min-h-[34px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 font-medium"
              >
                إلى المجمع
              </button>
              <button
                type="button"
                disabled={busy}
                title="يفتح دفتر جهات الاتصال لأول حساب محدد"
                onClick={() => {
                  const first = accounts.find((a) => a.id === selectedIds[0]);
                  if (first) onOpenContacts(first);
                }}
                className="min-h-[34px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 font-medium flex items-center gap-1"
              >
                <Users className="w-3.5 h-3.5" />
                <span>جهات الاتصال (أول حساب)</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkOperation('start_warm', 'بدء التسخين الجماعي')}
                className="min-h-[34px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 font-semibold flex items-center gap-1"
              >
                <Flame className="w-3.5 h-3.5" />
                <span>بدء التسخين</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkOperation('pause_warm', 'إيقاف مؤقت للتسخين')}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                title="إيقاف مؤقت للتسخين"
              >
                <Pause className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkOperation('stop_warm', 'إنهاء التسخين')}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700"
                title="إنهاء التسخين"
              >
                <Square className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleBulkChecker(selectedIds)}
                className="min-h-[34px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 font-semibold flex items-center gap-1"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>الفحص</span>
              </button>

              {/* Grouped More Actions Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setBulkMenuOpen((v) => !v)}
                  className="min-h-[34px] px-3 rounded-lg bg-slate-700 hover:bg-slate-600 font-semibold flex items-center gap-1"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                  <span>المزيد</span>
                  <ChevronDown className="w-3 h-3" />
                </button>

                {bulkMenuOpen && (
                  <div className="absolute left-0 top-10 z-40 w-72 bg-white text-slate-900 border border-slate-200 rounded-xl shadow-2xl p-2 space-y-2 text-xs">
                    <div className="px-2 pt-1 text-[11px] font-bold text-slate-500">المجلدات والملف الشخصي</div>
                    <div className="px-2 flex items-center gap-1.5">
                      <select
                        aria-label="المجلد الهدف"
                        value={targetMoveFolderId}
                        onChange={(e) => setTargetMoveFolderId(e.target.value)}
                        className="flex-1 min-h-[32px] px-2 rounded border border-slate-200 bg-white text-xs"
                      >
                        {folders.map((f) => (
                          <option key={f.id} value={String(f.id)}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleBulkMoveFolder}
                        className="min-h-[32px] px-2.5 rounded bg-slate-900 text-white font-semibold"
                      >
                        نقل
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMenuOpen(false);
                        onNavigateSubModule('profile-studio');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-sky-700" />
                      <span>توليد/تعديل الملف الشخصي جماعياً</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMenuOpen(false);
                        setBulkPanelMode('tags');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <Tag className="w-3.5 h-3.5 text-slate-600" />
                      <span>إضافة / إزالة وسوم</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMenuOpen(false);
                        setBulkPanelMode('role');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <Users className="w-3.5 h-3.5 text-slate-600" />
                      <span>تعيين الدور التشغيلي</span>
                    </button>

                    <div className="px-2 pt-1 border-t border-slate-100 text-[11px] font-bold text-slate-500">
                      الجلسة والحماية وإجراءات تيليغرام
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMenuOpen(false);
                        setBulkPanelMode('2fa');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <Lock className="w-3.5 h-3.5 text-slate-600" />
                      <span>تعيين كلمة مرور 2FA جماعياً</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleBulkReauth}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                      <span>إعادة توثيق (Re-Auth) للجلسات</span>
                    </button>
                    <div className="grid grid-cols-3 gap-1 px-1">
                      <button
                        type="button"
                        onClick={() => runBulkOperation('quarantine', 'نقل للحجر 72س')}
                        className="py-1.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 font-medium"
                      >
                        حجر
                      </button>
                      <button
                        type="button"
                        onClick={() => runBulkOperation('release_quarantine', 'فك الحجر')}
                        className="py-1.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-800 font-medium"
                      >
                        فك حجر
                      </button>
                      <button
                        type="button"
                        onClick={() => runBulkOperation('lift_spam', 'رفع تقييد السبام')}
                        className="py-1.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
                      >
                        رفع السبام
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMenuOpen(false);
                        onNavigateSubModule('converter');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2"
                    >
                      <Shield className="w-3.5 h-3.5 text-indigo-700" />
                      <span>إجراءات تيليغرام الجماعية والمحوّل</span>
                    </button>

                    <div className="px-2 pt-1 border-t border-slate-100 text-[11px] font-bold text-slate-500">
                      تصدير البيانات ومنطقة الخطر
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-1">
                      <button
                        type="button"
                        onClick={() => handleBulkExport('csv')}
                        className="py-1.5 rounded border border-slate-200 hover:bg-slate-50 font-medium flex items-center justify-center gap-1"
                      >
                        <Download className="w-3 h-3" />
                        <span>تصدير CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkExport('json')}
                        className="py-1.5 rounded border border-slate-200 hover:bg-slate-50 font-medium flex items-center justify-center gap-1"
                      >
                        <Download className="w-3 h-3" />
                        <span>تصدير JSON</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-1">
                      <button
                        type="button"
                        onClick={() => runBulkOperation('disable', 'تعطيل الحسابات')}
                        className="py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                      >
                        تعطيل
                      </button>
                      <button
                        type="button"
                        onClick={() => runBulkOperation('enable', 'تفعيل الحسابات')}
                        className="py-1.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
                      >
                        تفعيل
                      </button>
                      <button
                        type="button"
                        onClick={() => runBulkOperation('archive', 'أرشفة الحسابات')}
                        className="py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium flex items-center justify-center gap-1"
                      >
                        <Archive className="w-3 h-3" />
                        <span>أرشفة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => runBulkOperation('unarchive', 'فك الأرشفة')}
                        className="py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium"
                      >
                        فك الأرشفة
                      </button>
                    </div>
                    {confirmDeleteBulk ? (
                      <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 space-y-1.5">
                        <div className="text-[11px] font-semibold text-rose-800">
                          تأكيد حذف {selectedIds.length} حساب نهائياً؟ لا يمكن التراجع.
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setConfirmDeleteBulk(false);
                              await runBulkOperation('delete', 'حذف الحسابات المحددة');
                            }}
                            className="flex-1 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                          >
                            نعم، احذف نهائياً
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBulk(false)}
                            className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBulk(true)}
                        className="w-full py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف المحدد نهائياً</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Inline Sub-Panels for Bulk Inputs */}
          {bulkPanelMode === 'proxy' && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="اختيار بروكسي جماعي"
                value={bulkProxyId}
                onChange={(e) => setBulkProxyId(e.target.value)}
                className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white"
              >
                <option value="">إزالة البروكسي (اتصال مباشر)</option>
                {proxies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.protocol} · {p.host}:{p.port} ({p.status}) · {proxyAccountCounts[p.id] ?? p.assignedAccountCount ?? 0} حساب
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runBulkOperation('assign_proxy', 'ربط البروكسي الجماعي', selectedIds, {
                    proxyId: bulkProxyId || null,
                  })
                }
                className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 font-semibold"
              >
                تطبيق البروكسي
              </button>
            </div>
          )}

          {bulkPanelMode === 'pool' && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="اختيار المجمع المستهدف"
                value={bulkPoolId}
                onChange={(e) => setBulkPoolId(e.target.value)}
                className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white"
              >
                <option value="">بدون مجمع</option>
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runBulkOperation('assign_pool', 'نقل الحسابات للمجمع', selectedIds, {
                    poolId: bulkPoolId || null,
                  })
                }
                className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 font-semibold"
              >
                تعيين المجمع
              </button>
            </div>
          )}

          {bulkPanelMode === 'tags' && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="عملية الوسوم"
                value={bulkTagsOp}
                onChange={(e) => setBulkTagsOp(e.target.value as 'add_tags' | 'remove_tags')}
                className="min-h-[36px] px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white"
              >
                <option value="add_tags">إضافة وسوم</option>
                <option value="remove_tags">إزالة وسوم</option>
              </select>
              <input
                type="text"
                placeholder="مثال: خليجي, vip, مبيعات"
                value={bulkTagsText}
                onChange={(e) => setBulkTagsText(e.target.value)}
                className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const parsedTags = bulkTagsText
                    .split(/[,،]+/)
                    .map((t) => t.trim())
                    .filter(Boolean);
                  if (parsedTags.length === 0) {
                    setErrorMsg('أدخل وسماً واحداً على الأقل قبل التطبيق.');
                    return;
                  }
                  runBulkOperation(
                    bulkTagsOp,
                    bulkTagsOp === 'add_tags' ? 'إضافة وسوم' : 'إزالة وسوم',
                    selectedIds,
                    { tags: parsedTags }
                  );
                }}
                className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 font-semibold"
              >
                تطبيق الوسوم
              </button>
            </div>
          )}

          {bulkPanelMode === 'role' && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="الدور الجديد"
                value={bulkRole}
                onChange={(e) => setBulkRole(e.target.value as AccountRole)}
                className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white"
              >
                {Object.entries(ACCOUNT_ROLES_META).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.labelAr} — {m.descriptionAr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runBulkOperation('set_role', 'تعيين الدور التشغيلي', selectedIds, { role: bulkRole })
                }
                className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 font-semibold"
              >
                حفظ الدور
              </button>
            </div>
          )}

          {bulkPanelMode === '2fa' && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2 text-xs">
              <input
                type="password"
                dir="ltr"
                placeholder="New 2FA password..."
                value={bulk2faNew}
                onChange={(e) => setBulk2faNew(e.target.value)}
                className="flex-1 min-w-[160px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white text-left"
              />
              <input
                type="password"
                dir="ltr"
                placeholder="Current 2FA (if any)"
                value={bulk2faCurrent}
                onChange={(e) => setBulk2faCurrent(e.target.value)}
                className="flex-1 min-w-[160px] min-h-[36px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-white text-left"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleBulk2faApply}
                className="min-h-[36px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 font-semibold"
              >
                تطبيق 2FA
              </button>
            </div>
          )}
        </div>
      )}

      {/* Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-3">
            <span>
              المعروض:{' '}
              <strong className="font-mono-tabular text-slate-900">
                {pagedAccounts.length} / {filteredAccounts.length}
              </strong>{' '}
              (إجمالي {accounts.length})
            </span>
            {allPageSelected && !allMatchingSelected && filteredAccounts.length > pagedAccounts.length && (
              <button
                type="button"
                onClick={() => onChangeSelectedIds(filteredAccounts.map((a) => a.id))}
                className="text-sky-700 hover:underline font-semibold"
              >
                تحديد كل الـ {filteredAccounts.length} حساب المطابقين للفلتر
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="page-size-select" className="text-slate-500">
              لكل صفحة:
            </label>
            <select
              id="page-size-select"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as 25 | 50 | 100);
                setPage(1);
              }}
              className="min-h-[30px] px-2 rounded border border-slate-200 bg-white font-mono-tabular"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>

        {filteredAccounts.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {accounts.length === 0
              ? 'لا توجد حسابات مسجلة حالياً. استخدم أزرار «دخول بالهاتف» أو «استيراد جماعي» في الأعلى لإضافة حسابات.'
              : 'لا توجد حسابات مطابقة لمعايير الفلترة الحالية.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      aria-label="تحديد جميع حسابات الصفحة الحالية"
                      checked={allPageSelected}
                      onChange={(e) => {
                        const pageIds = pagedAccounts.map((a) => a.id);
                        if (e.target.checked) {
                          onChangeSelectedIds(Array.from(new Set([...selectedIds, ...pageIds])));
                        } else {
                          onChangeSelectedIds(selectedIds.filter((id) => !pageIds.includes(id)));
                        }
                      }}
                    />
                  </th>
                  {visibleCols.includes('account') && <th className="py-2.5 px-3 font-semibold">الحساب والهاتف</th>}
                  {visibleCols.includes('state') && <th className="py-2.5 px-3 font-semibold">الحالة</th>}
                  {visibleCols.includes('health') && <th className="py-2.5 px-3 font-semibold">الثقة / المخاطرة</th>}
                  {visibleCols.includes('proxy') && <th className="py-2.5 px-3 font-semibold">البروكسي</th>}
                  {visibleCols.includes('pool') && <th className="py-2.5 px-3 font-semibold">المجمع والمجلد</th>}
                  {visibleCols.includes('tags') && <th className="py-2.5 px-3 font-semibold">الوسوم</th>}
                  {visibleCols.includes('role') && <th className="py-2.5 px-3 font-semibold">الدور</th>}
                  {visibleCols.includes('joinedPanelAt') && <th className="py-2.5 px-3 font-semibold">انضم للوحة</th>}
                  {visibleCols.includes('lastProfileEditAt') && (
                    <th className="py-2.5 px-3 font-semibold">آخر تعديل ملف</th>
                  )}
                  {visibleCols.includes('currentModule') && <th className="py-2.5 px-3 font-semibold">الوحدة الحالية</th>}
                  {visibleCols.includes('premium') && <th className="py-2.5 px-3 font-semibold">Premium</th>}
                  {visibleCols.includes('actions') && <th className="py-2.5 px-3 font-semibold">إجراءات سريعة</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pagedAccounts.map((acc) => {
                  const meta = ACCOUNT_STATE_META[acc.state];
                  const health = acc.healthScore ?? acc.trustScore;
                  const risk = acc.riskScore ?? 100 - health;
                  const pool = acc.poolId ? poolMap.get(acc.poolId) : null;
                  const folder = folderMap.get(acc.folderId ?? 1);
                  const proxy = acc.proxyId ? proxyMap.get(acc.proxyId) : null;
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-3 align-top">
                        <input
                          type="checkbox"
                          aria-label={`تحديد ${acc.displayName}`}
                          checked={selectedIds.includes(acc.id)}
                          onChange={() => toggleRow(acc.id)}
                        />
                      </td>

                      {visibleCols.includes('account') && (
                        <td className="py-3 px-3 align-top min-w-[200px]">
                          <button
                            type="button"
                            onClick={() => onOpenCard(acc)}
                            className="text-right group space-y-0.5"
                          >
                            <div className="font-semibold text-slate-900 group-hover:text-sky-700 flex items-center gap-1.5">
                              <span>{acc.displayName}</span>
                              {acc.isPremium && <span className="text-[11px] font-bold text-sky-700">★</span>}
                              {acc.has2FA && <Lock className="w-3 h-3 text-emerald-700" />}
                            </div>
                            <div className="font-mono-tabular text-slate-500" dir="ltr">
                              {acc.phone} {acc.username ? `· ${acc.username}` : ''}
                            </div>
                          </button>
                        </td>
                      )}

                      {visibleCols.includes('state') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className={`font-semibold ${meta.textColor}`}>{meta.labelAr}</div>
                          {warmingMap.get(acc.id) && (
                            <div className="text-[11px] text-indigo-700 font-mono-tabular">
                              خطة {warmingMap.get(acc.id)!.planType} ({warmingMap.get(acc.id)!.currentDay}/
                              {warmingMap.get(acc.id)!.totalDays})
                            </div>
                          )}
                          {acc.isDisabled && <div className="text-[11px] text-rose-700">معطّل</div>}
                          {(acc.unknownSessionsCount ?? 0) > 0 && (
                            <div className="text-[11px] text-rose-700 font-semibold">
                              جلسات مجهولة: {acc.unknownSessionsCount}
                            </div>
                          )}
                        </td>
                      )}

                      {visibleCols.includes('health') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className="font-mono-tabular font-bold text-slate-900">
                            {health}%{' '}
                            <span className="text-[11px] font-normal text-slate-500">/ خطر {risk}%</span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-tabular">
                            عمر {acc.sessionAgeDays}ي · إضافة {acc.dailyAddsUsed}/{acc.dailyAddsCap}
                          </div>
                        </td>
                      )}

                      {visibleCols.includes('proxy') && (
                        <td className="py-3 px-3 align-top min-w-[175px]">
                          {acc.residentialProxyMode ? (
                            <span className="text-sky-700 font-semibold">بروكسي منزلي</span>
                          ) : (
                            <div className="space-y-1">
                              <select
                                aria-label={`بروكسي ${acc.displayName}`}
                                value={acc.proxyId ?? ''}
                                onChange={(e) => handleQuickProxyChange(acc.id, e.target.value)}
                                className="w-full min-h-[32px] px-2 rounded-md border border-slate-200 bg-white text-[11px] font-mono-tabular"
                              >
                                <option value="">بدون بروكسي</option>
                                {proxies.map((p) => {
                                  const load = proxyAccountCounts[p.id] ?? p.assignedAccountCount ?? 0;
                                  const geoMatch = doesProxyMatchAccountCountry(acc.phone, p.country);
                                  return (
                                    <option key={p.id} value={p.id}>
                                      {p.protocol} · {p.host}:{p.port} ({load} حساب){geoMatch ? ' · مطابق للدولة' : ''}
                                    </option>
                                  );
                                })}
                              </select>
                              {(proxy?.status === 'dead' || acc.state === 'Proxy Dead') && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleReplaceDeadProxyRow(acc.id)}
                                  className="text-[11px] font-semibold text-rose-700 hover:underline"
                                >
                                  استبدال المعطوب تلقائياً
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}

                      {visibleCols.includes('pool') && (
                        <td className="py-3 px-3 align-top min-w-[130px]">
                          <select
                            aria-label={`مجمع ${acc.displayName}`}
                            value={acc.poolId ?? ''}
                            onChange={(e) => handleQuickPoolChange(acc.id, e.target.value)}
                            className="w-full min-h-[32px] px-2 rounded-md border border-slate-200 bg-white text-[11px]"
                          >
                            <option value="">بدون مجمع</option>
                            {pools.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          {folder && <div className="text-[11px] text-slate-500 mt-0.5">{folder.name}</div>}
                        </td>
                      )}

                      {visibleCols.includes('tags') && (
                        <td className="py-3 px-3 align-top max-w-[160px]">
                          {(acc.tags ?? []).length > 0 ? (
                            <span className="text-slate-700">{acc.tags!.join(' · ')}</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}

                      {visibleCols.includes('role') && (() => {
                        const rMeta = ACCOUNT_ROLES_META[acc.role || 'worker'] ?? ACCOUNT_ROLES_META.worker;
                        return (
                          <td className="py-3 px-3 align-top whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${rMeta.badgeClass}`}
                              title={rMeta.descriptionAr}
                            >
                              <span aria-hidden="true">{rMeta.badgeEmoji}</span>
                              <span>{rMeta.badgeTag}</span>
                              <span className="font-normal opacity-80">· {rMeta.labelAr}</span>
                            </span>
                          </td>
                        );
                      })()}

                      {visibleCols.includes('joinedPanelAt') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap font-mono-tabular text-[11px] text-slate-500" dir="ltr">
                          {(acc.joinedPanelAt || acc.lastCheckedAt || '').slice(0, 10)}
                        </td>
                      )}

                      {visibleCols.includes('lastProfileEditAt') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap font-mono-tabular text-[11px] text-slate-500" dir="ltr">
                          {acc.lastProfileEditAt ? acc.lastProfileEditAt.slice(0, 10) : '—'}
                        </td>
                      )}

                      {visibleCols.includes('currentModule') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap text-slate-700">
                          {acc.currentModule || 'متاح'}
                        </td>
                      )}

                      {visibleCols.includes('premium') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap font-semibold">
                          {acc.isPremium ? <span className="text-sky-700">نعم</span> : <span className="text-slate-400">لا</span>}
                        </td>
                      )}

                      {visibleCols.includes('actions') && (
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenCard(acc)}
                              className="min-h-[32px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 font-medium text-slate-800"
                            >
                              البطاقة
                            </button>
                            <button
                              type="button"
                              onClick={() => runBulkOperation('start_warm', 'تسخين الحساب', [acc.id])}
                              title="بدء التسخين"
                              className="min-h-[32px] px-2 rounded-md border border-slate-200 hover:bg-indigo-50 text-indigo-700"
                            >
                              <Flame className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBulkChecker([acc.id])}
                              title="فحص الحساب"
                              className="min-h-[32px] px-2 rounded-md border border-slate-200 hover:bg-sky-50 text-sky-700"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                            </button>
                            {acc.hasConnectedSession && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenContacts(acc)}
                                  title="جهات الاتصال"
                                  className="min-h-[32px] px-2 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-700"
                                >
                                  <Users className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenExportSession(acc.id)}
                                  title="تصدير الجلسة"
                                  className="min-h-[32px] px-2 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-700"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span>
              صفحة <strong className="font-mono-tabular">{safePage}</strong> من{' '}
              <strong className="font-mono-tabular">{totalPages}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 bg-white disabled:opacity-40 flex items-center gap-1"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>السابق</span>
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 bg-white disabled:opacity-40 flex items-center gap-1"
              >
                <span>التالي</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bulk Operation Results Modal */}
      {bulkReport && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4 max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>{bulkReport.title}</span>
              </h3>
              <button
                type="button"
                onClick={() => setBulkReport(null)}
                aria-label="إغلاق تقرير العملية"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 text-xs">
              {bulkReport.rows.map((r, idx) => (
                <div key={`${r.accountId}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <span className="font-mono-tabular text-slate-700" dir="ltr">
                    {r.phone}
                  </span>
                  <span className={r.ok ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                    {r.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
