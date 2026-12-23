import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  applyColumnMappingToRows,
  buildImportErrorsCsv,
  buildTabularPreview,
  splitCsvLine,
  type ColumnMapping,
  type CsvDelimiter,
  type ImportRowError,
  type ParsedTabularPreview,
} from '../../../engine/scraperLogic';
import type { ScrapeDatabaseSummary } from '../../../types/omni';

interface ScraperImportExportPanelProps {
  onRefreshState: () => Promise<void>;
}

const MAP_FIELDS: Array<{ key: keyof ColumnMapping; label: string }> = [
  { key: 'username', label: 'معرف اليوزرنيم / الرابط' },
  { key: 'phone', label: 'رقم الهاتف' },
  { key: 'userId', label: 'Telegram User ID' },
  { key: 'displayName', label: 'الاسم الكامل' },
  { key: 'firstName', label: 'الاسم الأول' },
  { key: 'lastName', label: 'الاسم الأخير' },
  { key: 'bio', label: 'البايو / النبذة' },
  { key: 'sourceGroup', label: 'المصدر / المجموعة' },
  { key: 'tags', label: 'الوسوم' },
  { key: 'notes', label: 'ملاحظات' },
];

const quoteCsv = (c: string) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);

export const ScraperImportExportPanel: React.FC<ScraperImportExportPanelProps> = ({ onRefreshState }) => {
  const [dbs, setDbs] = useState<ScrapeDatabaseSummary[]>([]);
  const [allMatrixRows, setAllMatrixRows] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);
  const [preview, setPreview] = useState<ParsedTabularPreview | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(',');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [targetDbId, setTargetDbId] = useState('');
  const [newDbName, setNewDbName] = useState('');
  const [defaultTags, setDefaultTags] = useState('');
  const [fileLabel, setFileLabel] = useState('');
  const [rawTextCache, setRawTextCache] = useState('');

  // XLSX multi-sheet support
  const [workbookCache, setWorkbookCache] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');

  // Export options
  const [exportDbId, setExportDbId] = useState('all');
  const [exportDelimiter, setExportDelimiter] = useState<',' | ';'>(',');
  const [exportBom, setExportBom] = useState(true);
  const [exportLinks, setExportLinks] = useState(true);

  const [allErrors, setAllErrors] = useState<ImportRowError[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch('/api/scraper-hub/databases');
        if (res.ok) {
          const data = await res.json();
          setDbs(data.databases || []);
        }
      } catch {
        // non-fatal
      }
    })();
  }, []);

  const applyMatrix = (matrix: string[][], headerFlag: boolean, delim: CsvDelimiter) => {
    if (matrix.length === 0) return;
    const headers = headerFlag ? matrix[0] : matrix[0].map((_, idx) => `عمود ${idx + 1}`);
    const dataRows = headerFlag ? matrix.slice(1) : matrix;
    const csvSynth = [headers, ...dataRows.slice(0, 4)].map((r) => r.map(quoteCsv).join(',')).join('\n');
    const pv = buildTabularPreview(csvSynth, ',');
    setPreview({
      delimiter: delim,
      headers,
      rows: dataRows.slice(0, 4),
      totalRows: dataRows.length,
      suggestedMapping: pv.suggestedMapping,
    });
    setMapping(pv.suggestedMapping);
    setHasHeader(headerFlag);
    setAllMatrixRows(matrix);
  };

  const loadFromRawText = (text: string, overrideDelim?: CsvDelimiter, overrideHeader?: boolean) => {
    const pv = buildTabularPreview(text, overrideDelim);
    setDelimiter(pv.delimiter);
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    const matrix = lines.map((l) => splitCsvLine(l, pv.delimiter));
    const looksHeader = overrideHeader !== undefined
      ? overrideHeader
      : pv.headers.length > 0 && !pv.headers[0].startsWith('عمود ');
    applyMatrix(matrix, looksHeader, pv.delimiter);
  };

  const loadWorkbookSheet = (wb: XLSX.WorkBook, sheetName: string, headerFlag = true) => {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) throw new Error('الورقة المختارة غير موجودة.');
    const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: '' })
      .map((row) => row.map((c) => String(c ?? '').trim()))
      .filter((row) => row.some(Boolean));
    if (matrix.length === 0) throw new Error('ورقة البيانات المختارة فارغة.');
    setSelectedSheet(sheetName);
    applyMatrix(matrix, headerFlag, ',');
  };

  const handleToggleHeader = (nextHasHeader: boolean) => {
    if (rawTextCache) {
      loadFromRawText(rawTextCache, delimiter, nextHasHeader);
    } else if (allMatrixRows.length > 0) {
      applyMatrix(allMatrixRows, nextHasHeader, delimiter);
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setErr(''); setMsg(''); setAllErrors([]); setFileLabel(file.name);
    setWorkbookCache(null); setSheetNames([]); setSelectedSheet('');
    if (file.size > 10 * 1024 * 1024) {
      setErr('حجم الملف يتجاوز الحد المسموح به (10 ميجابايت).');
      return;
    }
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls') {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array', cellFormula: false, cellHTML: false, cellText: false });
        if (!wb.SheetNames || wb.SheetNames.length === 0) throw new Error('الملف لا يحتوي على أوراق بيانات.');
        setRawTextCache('');
        setWorkbookCache(wb);
        setSheetNames(wb.SheetNames);
        loadWorkbookSheet(wb, wb.SheetNames[0], true);
      } else if (ext === 'json') {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : [];
        if (list.length === 0) throw new Error('ملف JSON لا يحتوي على مصفوفة سجلات.');
        const headers = Object.keys(list[0] as Record<string, unknown>).filter(
          (k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype'
        );
        const rows = list.map((obj) => headers.map((h) => String((obj as Record<string, unknown>)[h] ?? '')));
        setRawTextCache('');
        applyMatrix([headers, ...rows], true, ',');
      } else {
        const text = await file.text();
        setRawTextCache(text);
        loadFromRawText(text);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر قراءة الملف.');
    }
  };

  const downloadErrorsCsv = () => {
    if (allErrors.length === 0) return;
    const csv = buildImportErrorsCsv(allErrors);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import-errors-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportSubmit = async () => {
    const dataRows = hasHeader ? allMatrixRows.slice(1) : allMatrixRows;
    if (!preview || dataRows.length === 0) return;
    setErr(''); setMsg('');
    if (importMode === 'replace' && !confirmReplace) {
      setErr('يرجى تفعيل مربع تأكيد الاستبدال قبل تنفيذ الاستبدال الكامل.');
      return;
    }

    const mapped = applyColumnMappingToRows(dataRows, mapping, {
      hasHeader,
      defaultSourceGroup: fileLabel || 'استيراد ملف',
      dbId: targetDbId || undefined,
      defaultTags: defaultTags.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
    });
    setAllErrors(mapped.errors);

    if (mapped.validLeads.length === 0) {
      setErr('لم ينتج أي سجل صالح بعد ربط الأعمدة. راجع الاختيارات وأرقام الأسطر أدناه.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiFetch('/api/scraper-hub/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leads: mapped.validLeads,
          mode: importMode,
          targetDbId: targetDbId || null,
          newDbName: !targetDbId ? newDbName.trim() : '',
          tags: defaultTags.split(/[,،]+/).map((t) => t.trim()).filter(Boolean),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ السجلات.');
      const supText = Number(data.suppressedCount) > 0 ? ` · مستبعد بقائمة الحجب: ${data.suppressedCount}` : '';
      setMsg(
        `تم استيراد ${data.importedCount} سجل بنجاح (${mapped.errors.length} أخطاء أسطر${supText} · ${mapped.detectedGroups.length} مجموعات مكتشفة).`
      );
      setConfirmReplace(false);
      setNewDbName('');
      await onRefreshState();
      const dbRes = await apiFetch('/api/scraper-hub/databases');
      if (dbRes.ok) setDbs((await dbRes.json()).databases || []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الاستيراد.');
    } finally {
      setBusy(false);
    }
  };

  const triggerExport = async (format: 'csv' | 'xlsx' | 'json') => {
    setErr('');
    try {
      const params = new URLSearchParams({
        format,
        delimiter: exportDelimiter,
        bom: exportBom ? '1' : '0',
        links: exportLinks ? '1' : '0',
      });
      const res = await apiFetch(`/api/scraper-hub/databases/${encodeURIComponent(exportDbId)}/export?${params.toString()}`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر التصدير.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leads-${exportDbId}-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setMsg(`تم تنزيل التصدير بصيغة ${format.toUpperCase()} بنجاح.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر التصدير.');
    }
  };

  return (
    <div className="space-y-5">
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}

      {/* Upload + Auto-mapping */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>استيراد متقدم (XLSX / XLSM / CSV / JSON / TXT) مع ربط الأعمدة</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">كشف تلقائي للفاصل وأوراق Excel ومعاينة 4 صفوف قبل الحفظ</p>
          </div>
          <label className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>اختيار ملف</span>
            <input
              type="file"
              accept=".csv,.tsv,.txt,.json,.xlsx,.xlsm,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleFileChange(file);
              }}
            />
          </label>
        </div>

        {preview && (
          <div className="space-y-4 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-slate-700">الملف: {fileLabel} ({preview.totalRows} صف)</span>
              <label className="flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded border border-slate-200 bg-slate-50">
                <input
                  type="checkbox"
                  checked={hasHeader}
                  onChange={(e) => handleToggleHeader(e.target.checked)}
                />
                <span>الصف الأول عناوين أعمدة</span>
              </label>
              {sheetNames.length > 1 && workbookCache && (
                <label className="flex items-center gap-1.5">
                  <span>ورقة Excel:</span>
                  <select
                    value={selectedSheet}
                    onChange={(e) => {
                      try {
                        loadWorkbookSheet(workbookCache, e.target.value, hasHeader);
                      } catch (ex) {
                        setErr(ex instanceof Error ? ex.message : 'تعذر قراءة الورقة.');
                      }
                    }}
                    className="px-2 py-1 rounded border border-slate-300 bg-white"
                  >
                    {sheetNames.map((sn) => <option key={sn} value={sn}>{sn}</option>)}
                  </select>
                </label>
              )}
              {rawTextCache && (
                <label className="flex items-center gap-1.5">
                  <span>الفاصل:</span>
                  <select
                    value={delimiter}
                    onChange={(e) => loadFromRawText(rawTextCache, e.target.value as CsvDelimiter, hasHeader)}
                    className="px-2 py-1 rounded border border-slate-300 bg-white"
                  >
                    <option value=",">فاصلة (,)</option>
                    <option value=";">فاصلة منقوطة (;)</option>
                    <option value={'\t'}>Tab</option>
                  </select>
                </label>
              )}
            </div>

            {/* Column Mapping Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
              {MAP_FIELDS.map((f) => (
                <div key={f.key}>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">{f.label}</label>
                  <select
                    value={mapping[f.key] ?? ''}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [f.key]: e.target.value === '' ? undefined : Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white text-[11px]"
                  >
                    <option value="">— تجاهل —</option>
                    {preview.headers.map((h, i) => (
                      <option key={`${h}-${i}`} value={i}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {/* 4-row Live Preview */}
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-[11px] text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    {preview.headers.map((h, i) => <th key={i} className="py-1.5 px-2 whitespace-nowrap">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.map((r, ri) => (
                    <tr key={ri}>
                      {preview.headers.map((_, ci) => <td key={ci} className="py-1.5 px-2 text-slate-700 whitespace-nowrap max-w-[160px] truncate">{r[ci] || '—'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Merge vs Replace + DB Target */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <select value={targetDbId} onChange={(e) => setTargetDbId(e.target.value)} className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
                <option value="">إنشاء قاعدة جديدة...</option>
                {dbs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              {!targetDbId && (
                <input type="text" value={newDbName} onChange={(e) => setNewDbName(e.target.value)} placeholder="اسم قاعدة البيانات الجديدة" className="min-h-[38px] px-3 rounded-lg border border-slate-300" />
              )}
              <input type="text" value={defaultTags} onChange={(e) => setDefaultTags(e.target.value)} placeholder="وسوم مرفقة" className="min-h-[38px] px-3 rounded-lg border border-slate-300" />
              <select value={importMode} onChange={(e) => { setImportMode(e.target.value as 'merge' | 'replace'); setConfirmReplace(false); }} className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
                <option value="merge">دمج مع الموجود (Merge)</option>
                <option value="replace">استبدال القاعدة (Replace)</option>
              </select>
            </div>

            {importMode === 'replace' && (
              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 cursor-pointer">
                <input type="checkbox" checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)} />
                <span>أؤكد استبدال السجلات الحالية في القاعدة المختارة بالكامل (يتطلب صلاحية حساسة).</span>
              </label>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleImportSubmit()}
              className="min-h-[42px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {busy ? 'جاري الاستيراد...' : 'تنفيذ الاستيراد بعد ربط الأعمدة'}
            </button>
          </div>
        )}

        {allErrors.length > 0 && (
          <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-3 space-y-2 text-[11px] text-amber-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold">ملخص الأسطر المرفوضة ({allErrors.length}):</div>
              <button
                type="button"
                onClick={downloadErrorsCsv}
                className="px-2.5 py-1 rounded border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 font-semibold flex items-center gap-1"
              >
                <Download className="w-3 h-3" />
                <span>تنزيل الأسطر المرفوضة CSV</span>
              </button>
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1">
              {allErrors.slice(0, 30).map((er, i) => (
                <div key={i}>سطر {er.lineNumber}: {er.reason} — <span className="font-mono text-slate-600">{er.rawPreview}</span></div>
              ))}
              {allErrors.length > 30 && (
                <div className="text-slate-600">... و {allErrors.length - 30} أخطاء إضافية في ملف CSV القابل للتنزيل.</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Advanced Export */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
          <Download className="w-4 h-4 text-sky-600" />
          <span>تصدير احترافي (XLSX مع ورقة KPI / CSV مع UTF-8 BOM / JSON)</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <select value={exportDbId} onChange={(e) => setExportDbId(e.target.value)} className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
            <option value="all">كل السجلات</option>
            {dbs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.leadCount})</option>)}
          </select>
          <select value={exportDelimiter} onChange={(e) => setExportDelimiter(e.target.value as ',' | ';')} className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
            <option value=",">فاصلة (,)</option>
            <option value=";">فاصلة منقوطة (;)</option>
          </select>
          <label className="flex items-center gap-2 px-3 rounded-lg border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={exportBom} onChange={(e) => setExportBom(e.target.checked)} />
            <span>UTF-8 BOM (لدعم العربية في Excel)</span>
          </label>
          <label className="flex items-center gap-2 px-3 rounded-lg border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={exportLinks} onChange={(e) => setExportLinks(e.target.checked)} />
            <span>إضافة عمود روابط t.me</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void triggerExport('xlsx')} className="min-h-[40px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">تصدير Excel (XLSX + KPI)</button>
          <button type="button" onClick={() => void triggerExport('csv')} className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold">تصدير CSV</button>
          <button type="button" onClick={() => void triggerExport('json')} className="min-h-[40px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold">تصدير JSON</button>
        </div>
      </div>
    </div>
  );
};
