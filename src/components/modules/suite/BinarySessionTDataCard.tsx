import React, { useState } from 'react';
import { Download, FileArchive, Upload } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

export const BinarySessionTDataCard: React.FC<{
  accounts: TelegramAccount[];
  onRefreshState: () => Promise<void>;
}> = ({ accounts, onRefreshState }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportFormat, setExportFormat] = useState<'telethon_sqlite' | 'pyrogram_sqlite' | 'tdata'>('telethon_sqlite');
  const [passcode, setPasscode] = useState('');
  const [importKind, setImportKind] = useState<'sqlite' | 'tdata_zip'>('tdata_zip');
  const [importPhone, setImportPhone] = useState('');
  const [importName, setImportName] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const handleExport = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : connected.slice(0, 1).map((a) => a.id);
    if (ids.length === 0) {
      setError('لا يوجد حساب متصل محدد للتصدير الثنائي.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/suite-ext/sessions/export-binary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: ids, format: exportFormat, passcode: passcode || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'تعذر تصدير الأرشيف الثنائي.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ak-telehup-${exportFormat}-${ids.length}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice(`تم تنزيل حزمة ${exportFormat} الثنائية لعدد ${ids.length} حساب.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل التصدير.');
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      setError('اختر ملف .session أو أرشيف tdata.zip أولاً.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذرت قراءة الملف.'));
        reader.readAsDataURL(importFile);
      });
      const res = await apiFetch('/api/suite-ext/sessions/import-binary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: base64,
          kind: importKind,
          passcode: passcode || undefined,
          phone: importPhone || undefined,
          displayName: importName || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل استيراد الملف الثنائي.');
      await onRefreshState();
      setImportFile(null);
      setImportPhone('');
      setImportName('');
      setNotice(`تم استيراد جلسة ${data.detectedFormat} (DC ${data.dcId}) بنجاح.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاستيراد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
        <FileArchive className="w-5 h-5 text-sky-600" />
        <span>التصدير والاستيراد الثنائي الحقيقي (TData ZIP &amp; SQLite .session)</span>
      </div>
      <p className="text-xs text-slate-600">
        يُنتج ملفات <strong>Telegram Desktop TData</strong> ثنائية فعلية (<code className="bg-slate-100 px-1 rounded">TDF$ + AES-256-IGE + key_datas</code>) أو ملفات <strong>SQLite .session</strong> قياسية متوافقة مع Telethon وPyrogram v2 مع ملف الـ JSON المرافق.
      </p>

      {/* Export section */}
      <div className="border border-slate-200 rounded-lg p-3 space-y-3 bg-slate-50">
        <h3 className="text-xs font-semibold text-slate-800">تصدير ثنائي (ZIP)</h3>
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
          {connected.map((a) => {
            const active = selectedIds.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedIds((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))}
                className={`px-2 py-1 rounded text-[11px] border ${
                  active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {a.displayName} ({a.phone})
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'telethon_sqlite' | 'pyrogram_sqlite' | 'tdata')} className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="telethon_sqlite">Telethon SQLite (.session + JSON)</option>
            <option value="pyrogram_sqlite">Pyrogram v2 SQLite (.session + JSON)</option>
            <option value="tdata">Telegram Desktop TData الثنائي (ZIP)</option>
          </select>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="كلمة مرور TData المحلية (اختياري)"
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
          />
          <button
            type="button"
            disabled={busy || connected.length === 0}
            onClick={() => void handleExport()}
            className="min-h-[38px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> تنزيل الحزمة الثنائية
          </button>
        </div>
      </div>

      {/* Import section */}
      <form onSubmit={handleImport} className="border border-slate-200 rounded-lg p-3 space-y-3">
        <h3 className="text-xs font-semibold text-slate-800">استيراد ملف .session ثنائي أو أرشيف tdata.zip</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select value={importKind} onChange={(e) => setImportKind(e.target.value as 'sqlite' | 'tdata_zip')} className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white">
            <option value="tdata_zip">أرشيف TData ZIP</option>
            <option value="sqlite">ملف SQLite (.session)</option>
          </select>
          <input type="text" dir="ltr" value={importPhone} onChange={(e) => setImportPhone(e.target.value)} placeholder="رقم الهاتف (اختياري)" className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs text-left" />
          <input type="text" value={importName} onChange={(e) => setImportName(e.target.value)} placeholder="اسم الحساب (اختياري)" className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs" />
          <label className="min-h-[38px] px-2.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer hover:bg-slate-100">
            <Upload className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span className="truncate">{importFile ? importFile.name : 'اختر الملف...'}</span>
            <input type="file" accept=".session,.zip" className="hidden" onChange={(e) => setImportFile(e.target.files?.[0] || null)} />
          </label>
        </div>
        <button type="submit" disabled={busy || !importFile} className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold">
          استيراد وربط الجلسة
        </button>
      </form>

      {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
      {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
};
