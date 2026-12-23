import React, { useCallback, useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Check,
  Download,
  Edit2,
  Filter,
  FolderArchive,
  Layers,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  applyColumnMappingToRows,
  buildBomCsv,
  buildTabularPreview,
  filterLeadsStandalone,
  mergeAndCleanLeadLists,
  splitCsvLine,
} from '../../../engine/scraperLogic';
import type { AudienceLead, ScrapeExportRecord, StandaloneCleanerFilters } from '../../../types/omni';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function parseCsvFileToLeads(file: File): Promise<AudienceLead[]> {
  const text = await file.text();
  const pv = buildTabularPreview(text);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  const hasHeader = pv.headers.length > 0 && !pv.headers[0].startsWith('عمود ');
  const rows = (hasHeader ? lines.slice(1) : lines).map((l) => splitCsvLine(l, pv.delimiter));
  const mapped = applyColumnMappingToRows(rows, pv.suggestedMapping, {
    hasHeader,
    defaultSourceGroup: file.name,
  });
  return mapped.validLeads;
}

const DEFAULT_CLEANER: StandaloneCleanerFilters = {
  excludeBots: true,
  excludeDeleted: true,
  excludeAdmins: false,
  requireUsername: false,
  requirePhoto: false,
  requirePhone: false,
  requireBio: false,
  activeLastSeenOnly: false,
  deduplicate: true,
  blockedKeywords: '',
  useRegex: false,
  minMessagesCount: 0,
};

interface ScraperCleanerAndExportsPanelProps {
  onRefreshState?: () => Promise<void>;
}

export const ScraperCleanerAndExportsPanel: React.FC<ScraperCleanerAndExportsPanelProps> = ({
  onRefreshState,
}) => {
  const [subTab, setSubTab] = useState<'cleaner' | 'merger' | 'exports'>('cleaner');

  // C6: Standalone cleaner state
  const [singleFileName, setSingleFileName] = useState('');
  const [singleLeads, setSingleLeads] = useState<AudienceLead[]>([]);
  const [filters, setFilters] = useState<StandaloneCleanerFilters>(DEFAULT_CLEANER);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // C7: Multi-CSV merger state
  const [mergeFiles, setMergeFiles] = useState<Array<{ name: string; leads: AudienceLead[] }>>([]);
  const [mergeName, setMergeName] = useState('merged-clean-leads');

  // C12: Exports manager state
  const [exportsList, setExportsList] = useState<ScrapeExportRecord[]>([]);
  const [exportsLoading, setExportsLoading] = useState(false);
  const [selectedExportIds, setSelectedExportIds] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<'newest' | 'largest' | 'name'>('newest');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteExp, setConfirmDeleteExp] = useState<ScrapeExportRecord | null>(null);
  const [retentionDays, setRetentionDays] = useState(30);
  const [retentionMaxCount, setRetentionMaxCount] = useState(200);
  const [retentionBusy, setRetentionBusy] = useState(false);

  const loadExports = useCallback(async () => {
    setExportsLoading(true);
    try {
      const res = await apiFetch('/api/scraper-hub/exports');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setExportsList(data.exports || []);
      } else {
        setErr(data.error || 'تعذر تحميل قائمة التصديرات.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الاتصال لجلب التصديرات.');
    } finally {
      setExportsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'exports') void loadExports();
  }, [subTab, loadExports]);

  const cleanerResult = useMemo(
    () => filterLeadsStandalone(singleLeads, filters),
    [singleLeads, filters]
  );

  const mergerResult = useMemo(
    () => mergeAndCleanLeadLists(mergeFiles.map((f) => f.leads), filters),
    [mergeFiles, filters]
  );

  const sortedExports = useMemo(() => {
    const copy = [...exportsList];
    if (sortBy === 'largest') return copy.sort((a, b) => b.sizeBytes - a.sizeBytes);
    if (sortBy === 'name') return copy.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return copy.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [exportsList, sortBy]);

  const handleSaveExportRecord = async (name: string, leadsToSave: AudienceLead[]) => {
    setErr('');
    setMsg('');
    if (leadsToSave.length === 0) {
      setErr('لا توجد سجلات صالحة للحفظ.');
      return;
    }
    const csv = buildBomCsv(leadsToSave, { delimiter: ',', includeLinks: true, includePhone: true, withBom: true });
    const safeFile = `${name.replace(/[^\w\u0600-\u06FF-]+/g, '_') || 'clean-export'}.csv`;
    const res = await apiFetch('/api/scraper-hub/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        filename: safeFile,
        format: 'csv',
        leadCount: leadsToSave.length,
        contentText: csv,
      }),
    });
    if (res.ok) {
      setMsg(`تم حفظ «${name}» في مدير الصادرات (${leadsToSave.length} سجل).`);
      void loadExports();
    } else {
      const d = await res.json().catch(() => ({}));
      setErr(d.error || 'تعذر حفظ الملف.');
    }
  };

  const handleSaveToLeadsDb = async (leadsToSave: AudienceLead[], label: string) => {
    setErr('');
    setMsg('');
    if (leadsToSave.length === 0) return;
    const res = await apiFetch('/api/scraper-hub/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leads: leadsToSave, mode: 'merge', newDbName: label }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      setMsg(`تم حفظ ${d.importedCount ?? leadsToSave.length} سجل صراحةً في قاعدة البيانات «${label}».`);
      if (onRefreshState) await onRefreshState();
    } else {
      setErr(d.error || 'تعذر الحفظ في قاعدة البيانات.');
    }
  };

  const handleDownloadSelectedZip = async () => {
    if (selectedExportIds.length === 0) return;
    setErr('');
    const zip = new JSZip();
    let added = 0;
    for (const id of selectedExportIds) {
      const meta = exportsList.find((e) => e.id === id);
      if (!meta) continue;
      const res = await apiFetch(`/api/scraper-hub/exports/${encodeURIComponent(id)}/download`);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        zip.file(meta.filename || `${meta.name}.${meta.format || 'csv'}`, buf);
        added += 1;
      }
    }
    if (added === 0) {
      setErr('تعذر تنزيل الملفات المحددة.');
      return;
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `ak-exports-${Date.now()}.zip`);
    setMsg(`تم تنزيل أرشيف ZIP يحتوي على ${added} ملفات.`);
  };

  const handleRunRetention = async () => {
    setRetentionBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch('/api/scraper-hub/exports/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxAgeDays: retentionDays, maxCount: retentionMaxCount }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تنظيف الصادرات القديمة.');
      setExportsList(data.exports || []);
      setSelectedExportIds([]);
      setMsg(`تم تطبيق سياسة الاحتفاظ وحذف ${data.deletedCount ?? 0} ملف تصدير قديم.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل تطبيق سياسة الاحتفاظ.');
    } finally {
      setRetentionBusy(false);
    }
  };

  const renderFiltersGrid = () => (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
        {[
          { key: 'excludeBots', label: 'استبعاد البوتات' },
          { key: 'excludeDeleted', label: 'استبعاد المحذوفين' },
          { key: 'excludeAdmins', label: 'استبعاد المشرفين' },
          { key: 'requireUsername', label: 'يوزرنيم فقط' },
          { key: 'requirePhoto', label: 'بصورة شخصية' },
          { key: 'requirePhone', label: 'برقم هاتف صالح' },
          { key: 'requireBio', label: 'بـ Bio غير فارغ' },
          { key: 'activeLastSeenOnly', label: 'نشط مؤخراً فقط' },
          { key: 'deduplicate', label: 'إزالة المكرر' },
        ].map((item) => (
          <label
            key={item.key}
            className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
          >
            <input
              type="checkbox"
              checked={Boolean(filters[item.key as keyof StandaloneCleanerFilters])}
              onChange={(e) => setFilters((prev) => ({ ...prev, [item.key]: e.target.checked }))}
              className="accent-sky-600"
            />
            <span>{item.label}</span>
          </label>
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs items-center">
        <input
          type="text"
          value={filters.blockedKeywords}
          onChange={(e) => setFilters((prev) => ({ ...prev, blockedKeywords: e.target.value }))}
          placeholder="10. كلمات محظورة (مفصولة بفاصلة أو Regex)"
          className="min-h-[38px] px-3 rounded-lg border border-slate-300 sm:col-span-2"
        />
        <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50 min-h-[38px]">
          <input
            type="checkbox"
            checked={Boolean(filters.useRegex)}
            onChange={(e) => setFilters((prev) => ({ ...prev, useRegex: e.target.checked }))}
            className="accent-sky-600"
          />
          <span>تفعيل Regex آمن</span>
        </label>
        <input
          type="number"
          min={0}
          value={filters.minMessagesCount || 0}
          onChange={(e) =>
            setFilters((prev) => ({ ...prev, minMessagesCount: Math.max(0, Number(e.target.value) || 0) }))
          }
          placeholder="حد أدنى للرسائل"
          className="min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'cleaner' as const, label: 'منظّف CSV المستقل (10 فلاتر)', icon: Filter },
          { id: 'merger' as const, label: 'دمج عدة ملفات CSV + تنظيف', icon: Layers },
          { id: 'exports' as const, label: 'مدير الصادرات وZIP', icon: FolderArchive },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
                subTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}

      {/* C6: Standalone CSV Cleaner */}
      {subTab === 'cleaner' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">منظّف CSV المستقل (في الذاكرة دون تعديل قاعدة البيانات)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                ارفع ملف CSV/TSV/TXT، طبّق 10 فلاتر مع معاينة حية، ثم صدّر الملف النظيف دون المساس بجدول العملاء إلا بطلب صريح.
              </p>
            </div>
            <label className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>رفع ملف CSV للتنظيف</span>
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const parsed = await parseCsvFileToLeads(file);
                    setSingleFileName(file.name);
                    setSingleLeads(parsed);
                    setMsg(`تمت قراءة ${parsed.length} سجل من «${file.name}» للمعاينة المستقلة.`);
                    setErr('');
                  } catch {
                    setErr('تعذر تحليل الملف.');
                  }
                }}
              />
            </label>
          </div>

          {renderFiltersGrid()}

          {singleLeads.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 rounded-lg p-3">
                <span>الملف: <strong>{singleFileName}</strong></span>
                <span>الإجمالي: <strong className="font-mono-tabular">{cleanerResult.totalInput}</strong></span>
                <span className="text-emerald-700">المتبقي: <strong className="font-mono-tabular">{cleanerResult.cleaned.length}</strong></span>
                <span className="text-rose-700">المستبعد: <strong className="font-mono-tabular">{cleanerResult.removedTotal}</strong></span>
                <span className="text-slate-500">
                  (مكرر: {cleanerResult.breakdown.duplicates} · بوتات: {cleanerResult.breakdown.bots} · كلمات: {cleanerResult.breakdown.blockedKeyword})
                </span>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-[11px] text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2">الاسم</th>
                      <th className="py-1.5 px-2">المعرف</th>
                      <th className="py-1.5 px-2">الهاتف</th>
                      <th className="py-1.5 px-2">آخر ظهور</th>
                      <th className="py-1.5 px-2">البايو</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cleanerResult.cleaned.slice(0, 6).map((l) => (
                      <tr key={l.id}>
                        <td className="py-1.5 px-2 font-medium">{l.displayName}</td>
                        <td className="py-1.5 px-2 font-mono text-sky-700" dir="ltr">{l.username || '—'}</td>
                        <td className="py-1.5 px-2 font-mono" dir="ltr">{l.phone || '—'}</td>
                        <td className="py-1.5 px-2">{l.lastSeen}</td>
                        <td className="py-1.5 px-2 truncate max-w-[180px]">{l.bio || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const csv = buildBomCsv(cleanerResult.cleaned, { delimiter: ',', includeLinks: true, includePhone: true, withBom: true });
                    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `cleaned-${singleFileName || 'leads.csv'}`);
                  }}
                  className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تنزيل CSV منظّف</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveExportRecord(`منظّف — ${singleFileName}`, cleanerResult.cleaned)}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>حفظ في مدير الصادرات</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveToLeadsDb(cleanerResult.cleaned, `منظّف: ${singleFileName}`)}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ صريح في قاعدة البيانات</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* C7: Multi-CSV Merge + Auto-clean */}
      {subTab === 'merger' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">دمج عدة ملفات CSV وتنظيفها تلقائياً</h3>
              <p className="text-xs text-slate-500 mt-0.5">ارفع ملفين أو أكثر، يزيل التكرار عبر المعرّف واليوزرنيم والهاتف ويطبّق الفلاتر المختارة.</p>
            </div>
            <div className="flex items-center gap-2">
              {mergeFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMergeFiles([])}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                >
                  مسح الملفات
                </button>
              )}
              <label className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>إضافة ملفات CSV</span>
                <input
                  type="file"
                  accept=".csv,.tsv,.txt"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files.length === 0) return;
                    const loaded: Array<{ name: string; leads: AudienceLead[] }> = [];
                    for (const f of files) {
                      loaded.push({ name: f.name, leads: await parseCsvFileToLeads(f) });
                    }
                    setMergeFiles((prev) => [...prev, ...loaded]);
                    setMsg(`تمت إضافة ${loaded.length} ملفات للدمج.`);
                  }}
                />
              </label>
            </div>
          </div>

          {mergeFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {mergeFiles.map((f, idx) => (
                <span key={`${f.name}-${idx}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-xs">
                  <span>{f.name} ({f.leads.length})</span>
                  <button
                    type="button"
                    onClick={() => setMergeFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          {renderFiltersGrid()}

          {mergeFiles.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 rounded-lg p-3">
                <span>عدد الملفات: <strong>{mergerResult.fileCount}</strong></span>
                <span>إجمالي الصفوف: <strong className="font-mono-tabular">{mergerResult.totalInput}</strong></span>
                <span className="text-emerald-700">النتيجة الصافية: <strong className="font-mono-tabular">{mergerResult.cleaned.length}</strong></span>
                <span className="text-amber-700">مكرر محذوف: <strong className="font-mono-tabular">{mergerResult.breakdown.duplicates}</strong></span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={mergeName}
                  onChange={(e) => setMergeName(e.target.value)}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs"
                  placeholder="اسم الملف المدمج"
                />
                <button
                  type="button"
                  onClick={() => {
                    const csv = buildBomCsv(mergerResult.cleaned, { delimiter: ',', includeLinks: true, includePhone: true, withBom: true });
                    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${mergeName || 'merged'}.csv`);
                  }}
                  className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تنزيل الملف المدمج</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveExportRecord(mergeName || 'merged-leads', mergerResult.cleaned)}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold"
                >
                  حفظ في مدير الصادرات
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveToLeadsDb(mergerResult.cleaned, mergeName || 'merged-leads')}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ في قاعدة البيانات</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* C12: Exports Manager with Rename, Size, Sort, Multi-Select JSZip */}
      {subTab === 'exports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">مدير الصادرات وملفات السحب المحفوظة</h3>
              <p className="text-xs text-slate-500 mt-0.5">إعادة التسمية، الفرز، معاينة الأحجام، وتنزيل عدة ملفات كأرشيف ZIP واحد.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'largest' | 'name')}
                className="min-h-[36px] px-2 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="newest">الأحدث أولاً</option>
                <option value="largest">الأكبر حجماً</option>
                <option value="name">حسب الاسم</option>
              </select>
              {selectedExportIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleDownloadSelectedZip()}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>تنزيل المحدد ZIP ({selectedExportIds.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadExports()}
                className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تحديث</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <span className="font-semibold text-slate-700">سياسة الاحتفاظ بالصادرات:</span>
            <label className="flex items-center gap-1">
              <span>أقصى عمر (أيام):</span>
              <input type="number" min={1} max={365} value={retentionDays} onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 30))} className="w-16 h-7 px-2 rounded border border-slate-300 bg-white font-mono-tabular" />
            </label>
            <label className="flex items-center gap-1">
              <span>أقصى عدد ملفات:</span>
              <input type="number" min={10} max={2000} value={retentionMaxCount} onChange={(e) => setRetentionMaxCount(Math.max(10, Number(e.target.value) || 200))} className="w-20 h-7 px-2 rounded border border-slate-300 bg-white font-mono-tabular" />
            </label>
            <button type="button" disabled={retentionBusy} onClick={() => void handleRunRetention()} className="h-7 px-3 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold disabled:opacity-50">
              {retentionBusy ? 'جاري التنظيف...' : 'تنظيف القديم الآن'}
            </button>
          </div>

          {exportsLoading ? (
            <div className="text-center text-xs text-slate-500 py-8">جاري تحميل الصادرات...</div>
          ) : sortedExports.length === 0 ? (
            <div className="text-center text-xs text-slate-500 py-10 border border-dashed border-slate-200 rounded-xl">
              لا توجد ملفات صادرات محفوظة بعد. يتم حفظ الصادرات تلقائياً بعد اكتمال مهام السحب أو من المنظّف.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2 w-8">
                      <input
                        type="checkbox"
                        checked={selectedExportIds.length === sortedExports.length && sortedExports.length > 0}
                        onChange={(e) =>
                          setSelectedExportIds(e.target.checked ? sortedExports.map((x) => x.id) : [])
                        }
                      />
                    </th>
                    <th className="py-2 px-2">الاسم</th>
                    <th className="py-2 px-2">الصيغة</th>
                    <th className="py-2 px-2">السجلات</th>
                    <th className="py-2 px-2">الحجم</th>
                    <th className="py-2 px-2">التاريخ</th>
                    <th className="py-2 px-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedExports.map((exp) => (
                    <tr key={exp.id}>
                      <td className="py-2 px-2">
                        <input
                          type="checkbox"
                          checked={selectedExportIds.includes(exp.id)}
                          onChange={() =>
                            setSelectedExportIds((prev) =>
                              prev.includes(exp.id) ? prev.filter((id) => id !== exp.id) : [...prev, exp.id]
                            )
                          }
                        />
                      </td>
                      <td className="py-2 px-2 font-medium text-slate-900">
                        {editingId === exp.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              className="px-2 py-1 rounded border border-slate-300 text-xs"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                setErr('');
                                try {
                                  const res = await apiFetch(`/api/scraper-hub/exports/${encodeURIComponent(exp.id)}`, {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ name: editingName }),
                                  });
                                  const data = await res.json().catch(() => ({}));
                                  if (!res.ok) throw new Error(data.error || 'تعذر إعادة تسمية الملف.');
                                  setEditingId(null);
                                  setMsg('تم تحديث اسم التصدير.');
                                  void loadExports();
                                } catch (e) {
                                  setErr(e instanceof Error ? e.message : 'فشل تحديث اسم التصدير.');
                                }
                              }}
                              className="p-1 text-emerald-700"
                              aria-label="حفظ الاسم"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span>{exp.name}</span>
                        )}
                      </td>
                      <td className="py-2 px-2 uppercase font-mono">{exp.format}</td>
                      <td className="py-2 px-2 font-mono-tabular">{exp.leadCount}</td>
                      <td className="py-2 px-2 font-mono-tabular">{formatBytes(exp.sizeBytes)}</td>
                      <td className="py-2 px-2 text-slate-500 font-mono-tabular">
                        {(exp.createdAt || '').slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setErr('');
                              try {
                                const res = await apiFetch(`/api/scraper-hub/exports/${encodeURIComponent(exp.id)}/download`);
                                if (!res.ok) {
                                  const d = await res.json().catch(() => ({}));
                                  throw new Error(d.error || 'تعذر تنزيل الملف.');
                                }
                                const blob = await res.blob();
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = exp.filename || `${exp.name}.${exp.format || 'csv'}`;
                                document.body.appendChild(a);
                                a.click();
                                document.body.removeChild(a);
                                URL.revokeObjectURL(url);
                              } catch (e) {
                                setErr(e instanceof Error ? e.message : 'فشل تنزيل التصدير.');
                              }
                            }}
                            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-sky-700"
                            title="تنزيل"
                            aria-label="تنزيل"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(exp.id);
                              setEditingName(exp.name);
                            }}
                            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 text-slate-600"
                            title="إعادة تسمية"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExp(exp)}
                            className="p-1.5 rounded border border-slate-200 hover:bg-rose-50 text-rose-600"
                            title="حذف"
                            aria-label={`حذف ${exp.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {confirmDeleteExp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-rose-200 max-w-sm w-full p-5 space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-rose-800">تأكيد حذف التصدير</h4>
            <p className="text-xs text-slate-600">هل تريد حذف الملف «{confirmDeleteExp.name}» نهائياً من مدير الصادرات؟</p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setConfirmDeleteExp(null)} className="min-h-[36px] px-3.5 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmDeleteExp;
                  setConfirmDeleteExp(null);
                  setErr('');
                  try {
                    const res = await apiFetch(`/api/scraper-hub/exports/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'تعذر حذف التصدير.');
                    setSelectedExportIds((prev) => prev.filter((id) => id !== target.id));
                    setMsg('تم حذف التصدير.');
                    void loadExports();
                  } catch (e) {
                    setErr(e instanceof Error ? e.message : 'فشل حذف التصدير.');
                  }
                }}
                className="min-h-[36px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
              >
                حذف نهائي
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
