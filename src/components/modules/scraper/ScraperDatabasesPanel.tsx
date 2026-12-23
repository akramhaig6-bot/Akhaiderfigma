import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Eye,
  GitMerge,
  Pencil,
  Plus,
  Scissors,
  Search,
  Settings,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { AudienceLead, ScrapeDatabaseSummary } from '../../../types/omni';

interface ScraperDatabasesPanelProps {
  leads: AudienceLead[];
  onRefreshState: () => Promise<void>;
}

const DB_PAGE_SIZE = 10;
const LEADS_PAGE_SIZE = 25;

export const ScraperDatabasesPanel: React.FC<ScraperDatabasesPanelProps> = ({ leads, onRefreshState }) => {
  const [dbs, setDbs] = useState<ScrapeDatabaseSummary[]>([]);
  const [newName, setNewName] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newBasis, setNewBasis] = useState<'legitimate_interest' | 'explicit_consent'>('legitimate_interest');

  const [dbSearch, setDbSearch] = useState('');
  const [dbPage, setDbPage] = useState(1);

  const [allLeadSearch, setAllLeadSearch] = useState('');
  const [allLeadPage, setAllLeadPage] = useState(1);

  const [mergeSelected, setMergeSelected] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('');

  const [subSource, setSubSource] = useState('');
  const [subExclude, setSubExclude] = useState('');
  const [subName, setSubName] = useState('');

  const [splitTarget, setSplitTarget] = useState('__all__');
  const [splitBy, setSplitBy] = useState<'language' | 'country'>('language');

  // Edit DB metadata + feedback modal
  const [editingDb, setEditingDb] = useState<ScrapeDatabaseSummary | null>(null);
  const [editDbName, setEditDbName] = useState('');
  const [editDbDesc, setEditDbDesc] = useState('');
  const [editDbTags, setEditDbTags] = useState('');
  const [editDbBasis, setEditDbBasis] = useState<'legitimate_interest' | 'explicit_consent'>('legitimate_interest');
  const [editDbReplyPct, setEditDbReplyPct] = useState(0);
  const [editDbReportPct, setEditDbReportPct] = useState(0);

  // Safe DB delete confirmation modal
  const [deletingDb, setDeletingDb] = useState<ScrapeDatabaseSummary | null>(null);
  const [deleteLeadsToo, setDeleteLeadsToo] = useState(false);

  // In-DB lead viewer modal with bulk actions
  const [viewingDb, setViewingDb] = useState<ScrapeDatabaseSummary | null>(null);
  const [dbLeads, setDbLeads] = useState<AudienceLead[]>([]);
  const [dbLeadsLoading, setDbLeadsLoading] = useState(false);
  const [dbLeadSearch, setDbLeadSearch] = useState('');
  const [dbLeadPage, setDbLeadPage] = useState(1);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkTagInput, setBulkTagInput] = useState('');
  const [bulkMoveDbId, setBulkMoveDbId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Record edit modal
  const [editingLead, setEditingLead] = useState<AudienceLead | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editDbId, setEditDbId] = useState('');

  // Wipe all double confirmation
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wiping, setWiping] = useState(false);

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadDbs = useCallback(async () => {
    try {
      const res = await apiFetch('/api/scraper-hub/databases');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDbs(data.databases || []);
      } else {
        setErr(data.error || 'تعذر تحميل قواعد البيانات.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الاتصال لجلب قواعد البيانات.');
    }
  }, []);

  useEffect(() => {
    void loadDbs();
  }, [loadDbs]);

  const filteredDbs = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    if (!q) return dbs;
    return dbs.filter((d) =>
      d.name.toLowerCase().includes(q) ||
      (d.description || '').toLowerCase().includes(q) ||
      (d.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [dbs, dbSearch]);

  const dbTotalPages = Math.max(1, Math.ceil(filteredDbs.length / DB_PAGE_SIZE));
  const pagedDbs = filteredDbs.slice((dbPage - 1) * DB_PAGE_SIZE, dbPage * DB_PAGE_SIZE);

  const filteredAllLeads = useMemo(() => {
    const q = allLeadSearch.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter((l) =>
      l.displayName.toLowerCase().includes(q) ||
      (l.username || '').toLowerCase().includes(q) ||
      (l.phone || '').toLowerCase().includes(q) ||
      (l.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [leads, allLeadSearch]);

  const allLeadTotalPages = Math.max(1, Math.ceil(filteredAllLeads.length / LEADS_PAGE_SIZE));
  const pagedAllLeads = filteredAllLeads.slice((allLeadPage - 1) * LEADS_PAGE_SIZE, allLeadPage * LEADS_PAGE_SIZE);

  const filteredDbLeads = useMemo(() => {
    const q = dbLeadSearch.trim().toLowerCase();
    if (!q) return dbLeads;
    return dbLeads.filter((l) =>
      l.displayName.toLowerCase().includes(q) ||
      (l.username || '').toLowerCase().includes(q) ||
      (l.phone || '').toLowerCase().includes(q) ||
      (l.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [dbLeads, dbLeadSearch]);

  const dbLeadTotalPages = Math.max(1, Math.ceil(filteredDbLeads.length / LEADS_PAGE_SIZE));
  const pagedDbLeads = filteredDbLeads.slice((dbLeadPage - 1) * LEADS_PAGE_SIZE, dbLeadPage * LEADS_PAGE_SIZE);

  const loadViewingDbLeads = async (db: ScrapeDatabaseSummary) => {
    setDbLeadsLoading(true);
    setErr('');
    try {
      const res = await apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(db.id)}/leads`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر جلب سجلات القاعدة.');
      setDbLeads(Array.isArray(data.leads) ? data.leads : []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر جلب السجلات.');
    } finally {
      setDbLeadsLoading(false);
    }
  };

  const openDbViewer = async (db: ScrapeDatabaseSummary) => {
    setViewingDb(db);
    setDbLeadSearch('');
    setDbLeadPage(1);
    setSelectedLeadIds([]);
    setBulkTagInput('');
    setBulkMoveDbId('');
    await loadViewingDbLeads(db);
  };

  const runBulkAction = async (payload: { addTags?: string[]; moveToDbId?: string | null; delete?: boolean }) => {
    if (!viewingDb || selectedLeadIds.length === 0) return;
    setBulkBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch('/api/scraper-hub/leads/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: selectedLeadIds, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ الإجراء الجماعي.');
      setMsg(`تم تنفيذ الإجراء على ${data.affected ?? selectedLeadIds.length} سجل.`);
      setSelectedLeadIds([]);
      setBulkTagInput('');
      await Promise.all([loadViewingDbLeads(viewingDb), loadDbs(), onRefreshState()]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل الإجراء الجماعي.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCreate = async () => {
    setErr(''); setMsg('');
    if (!newName.trim()) { setErr('أدخل اسم قاعدة البيانات.'); return; }
    const res = await apiFetch('/api/scraper-hub/databases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newName.trim(),
        tags: newTags.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
        legalBasis: newBasis,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data.error || 'تعذر إنشاء القاعدة.'); return; }
    setNewName(''); setNewTags('');
    setMsg('تم إنشاء قاعدة البيانات بنجاح.');
    await loadDbs();
  };

  const openEditDb = (db: ScrapeDatabaseSummary) => {
    setEditingDb(db);
    setEditDbName(db.name);
    setEditDbDesc(db.description || '');
    setEditDbTags((db.tags || []).join(', '));
    setEditDbBasis(db.legalBasis === 'explicit_consent' ? 'explicit_consent' : 'legitimate_interest');
    setEditDbReplyPct(db.replyRatePct || 0);
    setEditDbReportPct(db.reportRatePct || 0);
  };

  const saveEditDb = async () => {
    if (!editingDb) return;
    setErr(''); setMsg('');
    try {
      const [metaRes, fbRes] = await Promise.all([
        apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(editingDb.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: editDbName.trim(),
            description: editDbDesc.trim(),
            tags: editDbTags.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
            legalBasis: editDbBasis,
          }),
        }),
        apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(editingDb.id)}/feedback`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            replyRatePct: Number(editDbReplyPct) || 0,
            reportRatePct: Number(editDbReportPct) || 0,
          }),
        }),
      ]);
      if (!metaRes.ok) {
        const d = await metaRes.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر حفظ بيانات القاعدة.');
      }
      if (!fbRes.ok) {
        const d = await fbRes.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تحديث معدلات الأداء.');
      }
      setEditingDb(null);
      setMsg(`تم تحديث إعدادات ومؤشرات القاعدة «${editDbName.trim()}».`);
      await loadDbs();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل التحديث.');
    }
  };

  const confirmDeleteDb = async () => {
    if (!deletingDb) return;
    const db = deletingDb;
    const withLeads = deleteLeadsToo;
    setDeletingDb(null);
    setDeleteLeadsToo(false);
    setErr(''); setMsg('');
    const res = await apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(db.id)}?deleteLeads=${withLeads ? '1' : '0'}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(data.error || 'تعذر حذف القاعدة.');
      return;
    }
    setMergeSelected((prev) => prev.filter((id) => id !== db.id));
    setMsg(withLeads ? `تم حذف القاعدة «${db.name}» مع سجلاتها.` : `تم حذف القاعدة «${db.name}» مع الاحتفاظ بالسجلات.`);
    await Promise.all([loadDbs(), onRefreshState()]);
  };

  const handleMerge = async () => {
    setErr(''); setMsg('');
    if (mergeSelected.length < 2 || !mergeName.trim()) {
      setErr('اختر قاعدتين على الأقل واكتب اسماً للقاعدة المدمجة.');
      return;
    }
    const res = await apiFetch('/api/scraper-hub/databases/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDbIds: mergeSelected, targetName: mergeName.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data.error || 'تعذر الدمج.'); return; }
    setMergeSelected([]); setMergeName('');
    setMsg('تم دمج قواعد البيانات وإزالة التكرار المعياري.');
    await Promise.all([loadDbs(), onRefreshState()]);
  };

  const handleSubtract = async () => {
    setErr(''); setMsg('');
    if (!subSource || !subExclude || !subName.trim()) {
      setErr('حدد القاعدة الأساسية وقاعدة الاستبعاد والاسم الجديد.');
      return;
    }
    const res = await apiFetch('/api/scraper-hub/databases/subtract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDbId: subSource, excludeDbId: subExclude, targetName: subName.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data.error || 'تعذر تنفيذ الطرح.'); return; }
    setSubName('');
    setMsg('تم إنشاء قاعدة بيانات مصفاة بعد طرح قائمة الاستبعاد.');
    await Promise.all([loadDbs(), onRefreshState()]);
  };

  const handleSplit = async () => {
    setErr(''); setMsg('');
    const res = await apiFetch('/api/scraper-hub/databases/split', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceDbId: splitTarget, by: splitBy }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(data.error || 'تعذر التقسيم.'); return; }
    setMsg(`تم تقسيم البيانات إلى ${(data.created || []).length} قواعد فرعية.`);
    await Promise.all([loadDbs(), onRefreshState()]);
  };

  const openEdit = (l: AudienceLead) => {
    setEditingLead(l);
    setEditDisplayName(l.displayName);
    setEditPhone(l.phone || '');
    setEditBio(l.bio || '');
    setEditTags((l.tags || []).join(', '));
    setEditNotes(l.notes || '');
    setEditDbId(l.dbId || '');
  };

  const saveEdit = async () => {
    if (!editingLead) return;
    setErr('');
    const res = await apiFetch(`/api/scraper-hub/leads/${encodeURIComponent(editingLead.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: editDisplayName,
        phone: editPhone,
        bio: editBio,
        tags: editTags.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
        notes: editNotes,
        dbId: editDbId || null,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(d.error || 'تعذر تحديث بيانات السجل.');
      return;
    }
    setEditingLead(null);
    setMsg('تم تحديث بيانات السجل.');
    await Promise.all([loadDbs(), onRefreshState()]);
    if (viewingDb) await loadViewingDbLeads(viewingDb);
  };

  const handleExportDb = async (dbId: string, format: 'csv' | 'xlsx') => {
    setErr('');
    try {
      const res = await apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(dbId)}/export?format=${format}&bom=1&links=1`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تصدير قاعدة البيانات.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leads-${dbId}-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setMsg(`تم تنزيل التصدير بصيغة ${format.toUpperCase()} بنجاح.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تصدير قاعدة البيانات.');
    }
  };

  const handleWipeAll = async () => {
    setErr('');
    if (wipeConfirmText !== 'DELETE_ALL') {
      setErr('اكتب DELETE_ALL للتأكيد.');
      return;
    }
    setWiping(true);
    try {
      // Mandatory auto-backup — abort wipe completely if backup fails
      const backupRes = await apiFetch('/api/scraper-hub/databases/all/export?format=json');
      if (!backupRes.ok) {
        const bd = await backupRes.json().catch(() => ({}));
        setErr(bd.error || 'فشل تنزيل النسخة الاحتياطية JSON — تم إلغاء المسح لحماية البيانات.');
        return;
      }
      const blob = await backupRes.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leads-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const res = await apiFetch('/api/scraper-hub/wipe-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmText: wipeConfirmText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error || 'تعذر المسح.'); return; }
      setWipeOpen(false);
      setWipeConfirmText('');
      setMsg(`تم تصدير نسخة احتياطية ومسح ${data.deletedLeads ?? 0} سجل.`);
      await Promise.all([loadDbs(), onRefreshState()]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل تنزيل النسخة الاحتياطية — تم إلغاء المسح.');
    } finally {
      setWiping(false);
    }
  };

  return (
    <div className="space-y-5">
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}

      {/* Create Named DB */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Database className="w-4 h-4 text-sky-600" />
            <span>إنشاء قاعدة بيانات مسماة (مع الأساس القانوني والمصدر)</span>
          </h3>
          <button
            type="button"
            onClick={() => setWipeOpen(true)}
            className="text-xs font-semibold text-rose-700 hover:text-rose-900 flex items-center gap-1"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>مسح كافة البيانات</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="اسم القاعدة الجديدة" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs" />
          <input type="text" value={newTags} onChange={(e) => setNewTags(e.target.value)} placeholder="وسوم (مفصولة بفاصلة)" className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs" />
          <select value={newBasis} onChange={(e) => setNewBasis(e.target.value as 'legitimate_interest' | 'explicit_consent')} className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="legitimate_interest">مصلحة مشروعة</option>
            <option value="explicit_consent">موافقة صريحة</option>
          </select>
          <button type="button" onClick={() => void handleCreate()} className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            <span>إنشاء قاعدة</span>
          </button>
        </div>
      </div>

      {/* Databases Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">قواعد البيانات المسماة ({filteredDbs.length})</h3>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={dbSearch}
              onChange={(e) => { setDbSearch(e.target.value); setDbPage(1); }}
              placeholder="بحث في القواعد..."
              className="min-h-[34px] pr-8 pl-3 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>
        {pagedDbs.length === 0 ? (
          <p className="text-xs text-slate-500 py-5 text-center">لا توجد قواعد بيانات مطابقة. أنشئ واحدة أعلاه أو من معالج الجمع.</p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">اختيار</th>
                    <th className="py-2 px-2">الاسم</th>
                    <th className="py-2 px-2">السجلات</th>
                    <th className="py-2 px-2">أرقام موثقة / غير مفحوصة</th>
                    <th className="py-2 px-2">معدل الرد / البلاغ</th>
                    <th className="py-2 px-2">الأساس القانوني</th>
                    <th className="py-2 px-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedDbs.map((db) => (
                    <tr key={db.id}>
                      <td className="py-2 px-2">
                        <input
                          type="checkbox"
                          checked={mergeSelected.includes(db.id)}
                          onChange={() =>
                            setMergeSelected((prev) =>
                              prev.includes(db.id) ? prev.filter((id) => id !== db.id) : [...prev, db.id]
                            )
                          }
                        />
                      </td>
                      <td className="py-2 px-2">
                        <div className="font-semibold text-slate-900">{db.name}</div>
                        {db.description && <div className="text-[10px] text-slate-400 truncate max-w-[200px]">{db.description}</div>}
                        {db.tags.length > 0 && <div className="text-[10px] text-slate-500">{db.tags.join(' · ')}</div>}
                      </td>
                      <td className="py-2 px-2 font-mono-tabular">{db.leadCount}</td>
                      <td className="py-2 px-2 font-mono-tabular">
                        <span className="text-emerald-700 font-semibold">{db.verifiedPhonesCount}</span>
                        <span className="text-slate-400"> / {db.unverifiedPhonesCount ?? 0}</span>
                      </td>
                      <td className="py-2 px-2 font-mono-tabular text-slate-600">{db.replyRatePct}% / {db.reportRatePct}%</td>
                      <td className="py-2 px-2 text-slate-600">{db.legalBasis === 'explicit_consent' ? 'موافقة صريحة' : 'مصلحة مشروعة'}</td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openDbViewer(db)}
                            title="استعراض سجلات القاعدة"
                            aria-label={`عرض سجلات ${db.name}`}
                            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-sky-700"
                          >
                            <Eye className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditDb(db)}
                            title="تعديل بيانات ومؤشرات القاعدة"
                            aria-label={`تعديل قاعدة ${db.name}`}
                            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-700"
                          >
                            <Settings className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => void handleExportDb(db.id, 'xlsx')} className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] flex items-center gap-1">
                            <Download className="w-3 h-3" /> XLSX
                          </button>
                          <button type="button" onClick={() => void handleExportDb(db.id, 'csv')} className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px]">CSV</button>
                          <button
                            type="button"
                            onClick={() => { setDeletingDb(db); setDeleteLeadsToo(false); }}
                            aria-label={`حذف قاعدة ${db.name}`}
                            className="p-1.5 rounded border border-slate-200 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dbTotalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                <span>صفحة {dbPage} من {dbTotalPages}</span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={dbPage <= 1} onClick={() => setDbPage((p) => p - 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">السابق</button>
                  <button type="button" disabled={dbPage >= dbTotalPages} onClick={() => setDbPage((p) => p + 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">التالي</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Merge / Subtract / Split operations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5"><GitMerge className="w-3.5 h-3.5 text-sky-600" /> دمج قواعد البيانات ({mergeSelected.length} محددة)</h4>
          <input type="text" value={mergeName} onChange={(e) => setMergeName(e.target.value)} placeholder="اسم القاعدة المدمجة" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" />
          <button type="button" onClick={() => void handleMerge()} className="w-full min-h-[38px] rounded-lg bg-slate-900 text-white text-xs font-semibold">دمج المحدد بدون تكرار</button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h4 className="text-xs font-bold text-slate-900">طرح قائمة استبعاد</h4>
          <div className="grid grid-cols-2 gap-1.5">
            <select value={subSource} onChange={(e) => setSubSource(e.target.value)} className="min-h-[36px] px-2 rounded-lg border border-slate-300 text-[11px] bg-white">
              <option value="">الأساسية...</option>
              {dbs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select value={subExclude} onChange={(e) => setSubExclude(e.target.value)} className="min-h-[36px] px-2 rounded-lg border border-slate-300 text-[11px] bg-white">
              <option value="">الاستبعاد...</option>
              {dbs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <input type="text" value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="اسم النتيجة" className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs" />
          <button type="button" onClick={() => void handleSubtract()} className="w-full min-h-[38px] rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold">تنفيذ الطرح</button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5"><Scissors className="w-3.5 h-3.5 text-indigo-600" /> تقسيم تلقائي</h4>
          <select value={splitTarget} onChange={(e) => setSplitTarget(e.target.value)} className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="__all__">كافة السجلات ({leads.length})</option>
            {dbs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.leadCount})</option>)}
          </select>
          <select value={splitBy} onChange={(e) => setSplitBy(e.target.value as 'language' | 'country')} className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="language">حسب اللغة (عربي/إنجليزي)</option>
            <option value="country">حسب رمز الدولة</option>
          </select>
          <button type="button" onClick={() => void handleSplit()} className="w-full min-h-[38px] rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">تقسيم إلى قواعد فرعية</button>
        </div>
      </div>

      {/* All Records with Search & Pagination */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">تعديل السجلات وإضافة الوسوم والملاحظات ({filteredAllLeads.length})</h3>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={allLeadSearch}
              onChange={(e) => { setAllLeadSearch(e.target.value); setAllLeadPage(1); }}
              placeholder="بحث بالاسم أو اليوزر أو الهاتف..."
              className="min-h-[34px] pr-8 pl-3 rounded-lg border border-slate-300 text-xs"
            />
          </div>
        </div>
        {pagedAllLeads.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">لا توجد سجلات مطابقة.</p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">الاسم</th>
                    <th className="py-2 px-2">اليوزر</th>
                    <th className="py-2 px-2">الهاتف</th>
                    <th className="py-2 px-2">الدور</th>
                    <th className="py-2 px-2">الوسوم</th>
                    <th className="py-2 px-2">تعديل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedAllLeads.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-2 font-medium text-slate-900">{l.displayName}</td>
                      <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{l.username || '—'}</td>
                      <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{l.phone || '—'}</td>
                      <td className="py-2 px-2 text-slate-600">{l.role || (l.isAdmin ? 'admin' : 'member')}</td>
                      <td className="py-2 px-2 text-slate-500">{(l.tags || []).join(', ') || '—'}</td>
                      <td className="py-2 px-2">
                        <button type="button" onClick={() => openEdit(l)} className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 flex items-center gap-1">
                          <Pencil className="w-3 h-3" /> تعديل
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {allLeadTotalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                <span>صفحة {allLeadPage} من {allLeadTotalPages}</span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={allLeadPage <= 1} onClick={() => setAllLeadPage((p) => p - 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">السابق</button>
                  <button type="button" disabled={allLeadPage >= allLeadTotalPages} onClick={() => setAllLeadPage((p) => p + 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">التالي</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit DB Metadata & Feedback Modal */}
      {editingDb && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">تعديل قاعدة البيانات: {editingDb.name}</h4>
              <button type="button" aria-label="إغلاق" onClick={() => setEditingDb(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input type="text" value={editDbName} onChange={(e) => setEditDbName(e.target.value)} placeholder="اسم القاعدة" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" />
            <textarea rows={2} value={editDbDesc} onChange={(e) => setEditDbDesc(e.target.value)} placeholder="الوصف والمصدر" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <input type="text" value={editDbTags} onChange={(e) => setEditDbTags(e.target.value)} placeholder="وسوم (مفصولة بفاصلة)" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" />
            <select value={editDbBasis} onChange={(e) => setEditDbBasis(e.target.value as 'legitimate_interest' | 'explicit_consent')} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
              <option value="legitimate_interest">مصلحة مشروعة</option>
              <option value="explicit_consent">موافقة صريحة</option>
            </select>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">معدل الرد %</label>
                <input type="number" min={0} max={100} value={editDbReplyPct} onChange={(e) => setEditDbReplyPct(Number(e.target.value) || 0)} className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">معدل البلاغ %</label>
                <input type="number" min={0} max={100} value={editDbReportPct} onChange={(e) => setEditDbReportPct(Number(e.target.value) || 0)} className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingDb(null)} className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" onClick={() => void saveEditDb()} className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold">حفظ التغييرات</button>
            </div>
          </div>
        </div>
      )}

      {/* Safe DB Delete Confirmation Modal */}
      {deletingDb && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-rose-200 max-w-md w-full p-5 space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-rose-800">حذف قاعدة البيانات: {deletingDb.name}</h4>
            <p className="text-xs text-slate-600">تحتوي هذه القاعدة على <strong>{deletingDb.leadCount}</strong> سجل. اختر طريقة الحذف:</p>
            <label className="flex items-start gap-2 p-2.5 rounded-lg border border-rose-200 bg-rose-50/60 text-xs text-rose-900 cursor-pointer">
              <input type="checkbox" checked={deleteLeadsToo} onChange={(e) => setDeleteLeadsToo(e.target.checked)} className="mt-0.5" />
              <span>حذف جميع السجلات المرتبطة بهذه القاعدة نهائياً أيضاً (يتطلب صلاحية حساسة). عند إلغاء التحديد ستبقى السجلات دون قاعدة مسماة.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeletingDb(null)} className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" onClick={() => void confirmDeleteDb()} className="min-h-[38px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold">
                {deleteLeadsToo ? 'حذف القاعدة والسجلات' : 'حذف القاعدة فقط'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-DB Lead Viewer Modal with Bulk Actions */}
      {viewingDb && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-4xl w-full p-5 space-y-4 shadow-xl max-h-[90vh] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">سجلات قاعدة البيانات: {viewingDb.name}</h4>
                <p className="text-[11px] text-slate-500">الإجمالي: {dbLeads.length} · المطابق للبحث: {filteredDbLeads.length}</p>
              </div>
              <button type="button" aria-label="إغلاق" onClick={() => setViewingDb(null)} className="p-1.5 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dbLeadSearch}
                  onChange={(e) => { setDbLeadSearch(e.target.value); setDbLeadPage(1); }}
                  placeholder="بحث داخل القاعدة..."
                  className="w-full min-h-[36px] pr-8 pl-3 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              {selectedLeadIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                  <span className="font-semibold text-slate-700">محدد: {selectedLeadIds.length}</span>
                  <input
                    type="text"
                    value={bulkTagInput}
                    onChange={(e) => setBulkTagInput(e.target.value)}
                    placeholder="وسم للإضافة"
                    className="h-7 px-2 rounded border border-slate-300 text-[11px] w-28"
                  />
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkTagInput.trim()}
                    onClick={() => void runBulkAction({ addTags: bulkTagInput.split(/[,،]+/).map((t) => t.trim()).filter(Boolean) })}
                    className="h-7 px-2 rounded bg-sky-600 text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40"
                  >
                    <Tag className="w-3 h-3" /> وسم
                  </button>
                  <select
                    value={bulkMoveDbId}
                    onChange={(e) => setBulkMoveDbId(e.target.value)}
                    className="h-7 px-2 rounded border border-slate-300 text-[11px] bg-white"
                  >
                    <option value="">نقل إلى...</option>
                    <option value="__none__">بدون قاعدة</option>
                    {dbs.filter((d) => d.id !== viewingDb.id).map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={bulkBusy || !bulkMoveDbId}
                    onClick={() => void runBulkAction({ moveToDbId: bulkMoveDbId === '__none__' ? null : bulkMoveDbId })}
                    className="h-7 px-2 rounded bg-slate-800 text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    نقل
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void runBulkAction({ delete: true })}
                    className="h-7 px-2 rounded bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    حذف المحدد
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-y-auto flex-1 border border-slate-200 rounded-xl">
              {dbLeadsLoading ? (
                <div className="text-center text-xs text-slate-500 py-10">جاري تحميل سجلات القاعدة...</div>
              ) : pagedDbLeads.length === 0 ? (
                <div className="text-center text-xs text-slate-500 py-10">لا توجد سجلات مطابقة داخل هذه القاعدة.</div>
              ) : (
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-2 w-8">
                        <input
                          type="checkbox"
                          checked={pagedDbLeads.length > 0 && pagedDbLeads.every((l) => selectedLeadIds.includes(l.id))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedLeadIds(Array.from(new Set([...selectedLeadIds, ...pagedDbLeads.map((l) => l.id)])));
                            } else {
                              const pageSet = new Set(pagedDbLeads.map((l) => l.id));
                              setSelectedLeadIds(selectedLeadIds.filter((id) => !pageSet.has(id)));
                            }
                          }}
                        />
                      </th>
                      <th className="py-2 px-2">الاسم</th>
                      <th className="py-2 px-2">اليوزر</th>
                      <th className="py-2 px-2">الهاتف</th>
                      <th className="py-2 px-2">الوسوم</th>
                      <th className="py-2 px-2">تعديل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedDbLeads.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 px-2">
                          <input
                            type="checkbox"
                            checked={selectedLeadIds.includes(l.id)}
                            onChange={() =>
                              setSelectedLeadIds((prev) =>
                                prev.includes(l.id) ? prev.filter((id) => id !== l.id) : [...prev, l.id]
                              )
                            }
                          />
                        </td>
                        <td className="py-2 px-2 font-medium text-slate-900">{l.displayName}</td>
                        <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{l.username || '—'}</td>
                        <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{l.phone || '—'}</td>
                        <td className="py-2 px-2 text-slate-500">{(l.tags || []).join(', ') || '—'}</td>
                        <td className="py-2 px-2">
                          <button type="button" onClick={() => openEdit(l)} className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50">تعديل</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {dbLeadTotalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>صفحة {dbLeadPage} من {dbLeadTotalPages}</span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={dbLeadPage <= 1} onClick={() => setDbLeadPage((p) => p - 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">السابق</button>
                  <button type="button" disabled={dbLeadPage >= dbLeadTotalPages} onClick={() => setDbLeadPage((p) => p + 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40">التالي</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit Lead Modal */}
      {editingLead && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-slate-900">تعديل سجل: {editingLead.displayName}</h4>
            <input type="text" value={editDisplayName} onChange={(e) => setEditDisplayName(e.target.value)} placeholder="الاسم" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" />
            <input type="text" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="الهاتف" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" dir="ltr" />
            <textarea rows={2} value={editBio} onChange={(e) => setEditBio(e.target.value)} placeholder="البايو / النبذة" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <input type="text" value={editTags} onChange={(e) => setEditTags(e.target.value)} placeholder="وسوم (مفصولة بفاصلة)" className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs" />
            <textarea rows={2} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} placeholder="ملاحظات داخلية" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <select value={editDbId} onChange={(e) => setEditDbId(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs bg-white">
              <option value="">بدون قاعدة مسماة</option>
              {dbs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingLead(null)} className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" onClick={() => void saveEdit()} className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold">حفظ التعديلات</button>
            </div>
          </div>
        </div>
      )}

      {/* Wipe All Double-Confirmation Modal */}
      {wipeOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-rose-200 max-w-md w-full p-5 space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-rose-800">تأكيد مزدوج: مسح جميع السجلات</h4>
            <p className="text-xs text-slate-600">سيتم تحميل نسخة احتياطية JSON تلقائياً قبل المسح النهائي (ولن يُنفذ المسح إذا فشل التنزيل). اكتب <code className="font-mono font-bold">DELETE_ALL</code> للمتابعة:</p>
            <input type="text" value={wipeConfirmText} onChange={(e) => setWipeConfirmText(e.target.value)} placeholder="DELETE_ALL" className="w-full min-h-[40px] px-3 rounded-lg border border-rose-300 text-xs font-mono" dir="ltr" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={wiping} onClick={() => { setWipeOpen(false); setWipeConfirmText(''); }} className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" disabled={wiping} onClick={() => void handleWipeAll()} className="min-h-[38px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold">
                {wiping ? 'جاري النسخ والمسح...' : 'نسخ احتياطي ثم مسح الكل'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
