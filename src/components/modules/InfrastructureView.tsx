import React, { useEffect, useState } from 'react';
import { CalendarClock, Globe, Lock, Plus, ShieldBan, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import type { ApiKeyEntry, BlacklistRule, ProxyNode, TelegramAccount, WorkSchedule } from '../../types/omni';
import { ProxyPoolCheckerPanel } from './ProxyPoolCheckerPanel';
import { SystemSettingsPanel } from './SystemSettingsPanel';
import { ProxyHubExtensionsPanel } from './ops/ProxyHubExtensionsPanel';
import { ProxyVaultPanel } from './proxies/ProxyVaultPanel';

interface InfrastructureViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  proxies: ProxyNode[];
  accounts?: TelegramAccount[];
  apiKeys?: ApiKeyEntry[];
  encryptionKeyConfigured?: boolean;
  blacklist: BlacklistRule[];
  schedule: WorkSchedule;
  onRefreshState: () => Promise<void>;
  embedded?: boolean;
}

const ALL_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const TIMEZONE_PRESETS = [
  { label: 'الرياض (Asia/Riyadh)', value: 'Asia/Riyadh' },
  { label: 'دبي (Asia/Dubai)', value: 'Asia/Dubai' },
  { label: 'القاهرة (Africa/Cairo)', value: 'Africa/Cairo' },
  { label: 'إسطنبول (Europe/Istanbul)', value: 'Europe/Istanbul' },
  { label: 'توقيت عالمي (UTC)', value: 'UTC' },
];

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function formatClockInTz(tz: string, date: Date): { valid: boolean; text: string } {
  try {
    const formatted = new Intl.DateTimeFormat('ar-SA-u-nu-latn', {
      timeZone: tz || 'UTC',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
    return { valid: true, text: formatted };
  } catch {
    return { valid: false, text: 'منطقة زمنية غير معروفة (استخدم صيغة IANA مثل Asia/Riyadh)' };
  }
}

export const InfrastructureView: React.FC<InfrastructureViewProps> = ({
  subModule,
  onChangeSubModule,
  proxies,
  accounts = [],
  apiKeys = [],
  encryptionKeyConfigured = true,
  blacklist,
  schedule,
  onRefreshState,
  embedded = false,
}) => {
  // 10.2 Blacklist + Bulk black_list.txt
  const [blType, setBlType] = useState<'keyword' | 'userId' | 'username'>('keyword');
  const [blScope, setBlScope] = useState<'global' | 'adder_only' | 'dm'>('global');
  const [blValue, setBlValue] = useState('');
  const [blReason, setBlReason] = useState('');
  const [blBulkText, setBlBulkText] = useState('');
  const [blBulkNotice, setBlBulkNotice] = useState('');
  const [blBulkErr, setBlBulkErr] = useState('');
  const [blBusy, setBlBusy] = useState(false);
  const [blSearch, setBlSearch] = useState('');
  const [blScopeFilter, setBlScopeFilter] = useState<'ALL' | 'global' | 'adder_only' | 'dm'>('ALL');
  const [blPage, setBlPage] = useState(1);
  const [confirmDeleteBlId, setConfirmDeleteBlId] = useState<string | null>(null);

  // 10.3 Schedule + Live TZ clock
  const [schedMsg, setSchedMsg] = useState('');
  const [schedBusy, setSchedBusy] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());

  useEffect(() => {
    if (subModule !== 'scheduler') return;
    const id = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(id);
  }, [subModule]);

  // 10.4 AES-GCM Export & Restore
  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [backupStatus, setBackupStatus] = useState('');
  const [backupError, setBackupError] = useState('');

  const handleUpdateSchedule = async (next: WorkSchedule) => {
    setSchedBusy(true);
    setSchedMsg('');
    try {
      const res = await apiFetch('/api/settings/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (res.ok) {
        await onRefreshState();
        setSchedMsg('تم حفظ الجدولة الزمنية في SQLite.');
      } else {
        const d = await res.json().catch(() => ({}));
        setSchedMsg(d.error || 'تعذر حفظ الجدولة الزمنية.');
      }
    } catch {
      setSchedMsg('تعذر الاتصال بالخادم أثناء حفظ الجدولة الزمنية.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleExportEncryptedBackup = async () => {
    setBackupError('');
    setBackupStatus('');
    if (backupPassword.length < 6) {
      setBackupError('يرجى إدخال كلمة مرور من 6 أحرف على الأقل.');
      return;
    }
    try {
      const res = await apiFetch('/api/backup/export-raw');
      const snapshot = await res.json();
      if (!res.ok) throw new Error('تعذر سحب لقطة قاعدة البيانات.');

      const payload = JSON.stringify(snapshot);
      const enc = new TextEncoder();
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(backupPassword), 'PBKDF2', false, [
        'deriveKey',
      ]);
      const aesKey = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );
      const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(payload));
      const toBase64 = (buf: ArrayBuffer | Uint8Array) =>
        btoa(String.fromCharCode(...new Uint8Array(buf instanceof ArrayBuffer ? buf : buf.buffer)));

      const encryptedDoc = JSON.stringify(
        {
          format: 'TelegramOmniSuite-AES-GCM-v4',
          salt: toBase64(salt),
          iv: toBase64(iv),
          ciphertext: toBase64(cipherBuffer),
        },
        null,
        2
      );
      const blob = new Blob([encryptedDoc], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `omni-backup-${new Date().toISOString().slice(0, 10)}.omni.enc.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupStatus('تم تشفير وتنزيل كامل قاعدة البيانات (.omni.enc.json).');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'فشل التشفير والتنزيل.');
    }
  };

  const handleRestoreEncryptedBackup = async (file: File) => {
    setBackupError('');
    setBackupStatus('');
    if (!restorePassword) {
      setBackupError('أدخل كلمة مرور فك التشفير قبل اختيار الملف.');
      return;
    }
    try {
      const raw = await file.text();
      const doc = JSON.parse(raw) as { format?: string; salt?: string; iv?: string; ciphertext?: string };
      if (!doc.salt || !doc.iv || !doc.ciphertext) {
        throw new Error('ملف النسخة الاحتياطية غير صالح.');
      }
      const enc = new TextEncoder();
      const dec = new TextDecoder();
      const salt = fromBase64(doc.salt);
      const iv = fromBase64(doc.iv);
      const ciphertext = fromBase64(doc.ciphertext);

      const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(restorePassword), 'PBKDF2', false, [
        'deriveKey',
      ]);
      const aesKey = await crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt: salt as BufferSource, iterations: 100000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );
      const plainBuffer = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        aesKey,
        ciphertext as BufferSource
      );
      const snapshot = JSON.parse(dec.decode(plainBuffer));

      const res = await apiFetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر استعادة قاعدة البيانات.');
      await onRefreshState();
      setBackupStatus('تم فك التشفير واستعادة جميع البيانات إلى SQLite بنجاح.');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'كلمة المرور غير صحيحة أو الملف تالف.');
    }
  };

  const liveClock = formatClockInTz(schedule.timezone, nowClock);

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">البنية التحتية والأمان</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              فحص SOCKS5 Auth و MTProto Secret مع حماية SSRF، استيراد القوائم السوداء، المنطقة الزمنية، ونسخ AES-GCM
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            {[
              { id: 'proxies', label: '2.1 البروكسيات' },
              { id: 'blacklist', label: '4.3 القائمة السوداء' },
              { id: 'scheduler', label: '9.1 الجدولة الزمنية' },
              { id: 'backup', label: '15.5 النسخ والاستعادة' },
              { id: 'system-settings', label: '15.6 إعدادات النظام' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeSubModule(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2.1 Upgraded Proxies Vault + Rotational Checker */}
      {subModule === 'proxies' && (
        <div className="space-y-4">
          <ProxyVaultPanel
            proxies={proxies}
            accounts={accounts}
            apiKeys={apiKeys}
            encryptionKeyConfigured={encryptionKeyConfigured}
            onRefreshState={onRefreshState}
          />
          <ProxyPoolCheckerPanel onRefreshState={onRefreshState} />
        </div>
      )}

      {/* 4.3 Global Blacklist + Bulk black_list.txt Importer */}
      {subModule === 'blacklist' && (() => {
        const BL_PAGE_SIZE = 25;
        const q = blSearch.trim().toLowerCase();
        const filteredBl = blacklist.filter((r) => {
          const rScope = r.scope || 'global';
          if (blScopeFilter !== 'ALL' && rScope !== blScopeFilter) return false;
          if (!q) return true;
          return r.value.toLowerCase().includes(q) || (r.reason || '').toLowerCase().includes(q);
        });
        const totalBlPages = Math.max(1, Math.ceil(filteredBl.length / BL_PAGE_SIZE));
        const safeBlPage = Math.min(blPage, totalBlPages);
        const blItems = filteredBl.slice((safeBlPage - 1) * BL_PAGE_SIZE, safeBlPage * BL_PAGE_SIZE);
        const scopeLabel = (s?: string) =>
          s === 'adder_only' ? 'الإضافة فقط' : s === 'dm' ? 'الرسائل الخاصة' : 'شامل';

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <ShieldBan className="w-5 h-5 text-rose-600" />
                <span>القائمة السوداء الموحدة ({blacklist.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <select
                  aria-label="نوع القاعدة"
                  value={blType}
                  onChange={(e) => setBlType(e.target.value as 'keyword' | 'userId' | 'username')}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="keyword">كلمة في الاسم/النبذة</option>
                  <option value="username">معرف @username</option>
                  <option value="userId">رقم User ID</option>
                </select>
                <select
                  aria-label="نطاق التطبيق"
                  value={blScope}
                  onChange={(e) => setBlScope(e.target.value as 'global' | 'adder_only' | 'dm')}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="global">شامل (الكل)</option>
                  <option value="adder_only">الإضافة للمجموعات فقط</option>
                  <option value="dm">الرسائل الخاصة فقط</option>
                </select>
                <input
                  type="text"
                  aria-label="القيمة المحظورة"
                  placeholder="القيمة..."
                  value={blValue}
                  onChange={(e) => setBlValue(e.target.value)}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  aria-label="سبب الحظر"
                  placeholder="سبب الحظر..."
                  value={blReason}
                  onChange={(e) => setBlReason(e.target.value)}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
                />
                <button
                  type="button"
                  disabled={blBusy || !blValue.trim()}
                  onClick={async () => {
                    setBlBusy(true);
                    setBlBulkErr('');
                    try {
                      const res = await apiFetch('/api/blacklist', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          type: blType,
                          scope: blScope,
                          value: blValue.trim(),
                          reason: blReason.trim() || 'حظر يدوي',
                        }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data.error || 'تعذر إضافة القاعدة.');
                      setBlValue('');
                      setBlReason('');
                      await onRefreshState();
                    } catch (err) {
                      setBlBulkErr(err instanceof Error ? err.message : 'فشل الإضافة.');
                    } finally {
                      setBlBusy(false);
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  إضافة للقائمة السوداء
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">استيراد ملف black_list.txt جماعياً (حتى 1000 قاعدة/دفعة مع منع التكرار)</h3>
                <label className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-800 flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>رفع ملف نصي</span>
                  <input
                    type="file"
                    accept=".txt,.csv"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setBlBulkText(await f.text());
                    }}
                  />
                </label>
              </div>
              <textarea
                rows={3}
                aria-label="محتوى القائمة السوداء الجماعية"
                placeholder={'@spam_account\n123456789\nكلمة_محظورة'}
                value={blBulkText}
                onChange={(e) => setBlBulkText(e.target.value)}
                className="w-full p-3 rounded-lg border border-slate-300 text-xs font-mono-tabular"
              />
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={blBusy || !blBulkText.trim()}
                  onClick={async () => {
                    setBlBusy(true);
                    setBlBulkNotice('');
                    setBlBulkErr('');
                    try {
                      const res = await apiFetch('/api/blacklist/bulk', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          rawText: blBulkText,
                          defaultType: blType,
                          scope: blScope,
                          reason: blReason.trim() || 'استيراد black_list.txt',
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'تعذر الاستيراد.');
                      setBlBulkText('');
                      await onRefreshState();
                      setBlBulkNotice(
                        `تمت معالجة وحفظ ${data.addedCount} قاعدة${
                          data.truncatedCount > 0 ? ` (تنبيه: تم تجاوز ${data.truncatedCount} قاعدة إضافية عن حد الدفعة 1000)` : ''
                        }.`
                      );
                    } catch (err) {
                      setBlBulkErr(err instanceof Error ? err.message : 'فشل الاستيراد.');
                    } finally {
                      setBlBusy(false);
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  استيراد وحفظ القائمة
                </button>
                {blBulkNotice && <span className="text-xs text-emerald-700 font-medium">{blBulkNotice}</span>}
                {blBulkErr && <span className="text-xs text-rose-700 font-medium">{blBulkErr}</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="بحث في القائمة السوداء"
                placeholder="ابحث في القواعد..."
                value={blSearch}
                onChange={(e) => {
                  setBlSearch(e.target.value);
                  setBlPage(1);
                }}
                className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
              />
              <select
                aria-label="تصفية حسب النطاق"
                value={blScopeFilter}
                onChange={(e) => {
                  setBlScopeFilter(e.target.value as 'ALL' | 'global' | 'adder_only' | 'dm');
                  setBlPage(1);
                }}
                className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="ALL">كل النطاقات ({blacklist.length})</option>
                <option value="global">شامل</option>
                <option value="adder_only">الإضافة فقط</option>
                <option value="dm">الرسائل الخاصة</option>
              </select>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {blItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">لا توجد قواعد حظر مطابقة للتصفية الحالية.</div>
              ) : (
                blItems.map((rule) => (
                  <div key={rule.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{rule.value}</span>
                        <span className="text-slate-500">· {rule.type}</span>
                        <span className="text-sky-700 font-medium">· {scopeLabel(rule.scope)}</span>
                      </div>
                      <div className="text-slate-600">{rule.reason}</div>
                    </div>
                    {confirmDeleteBlId === rule.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBlId(null)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-slate-700"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setBlBulkErr('');
                            try {
                              const r = await apiFetch(`/api/blacklist/${rule.id}`, { method: 'DELETE' });
                              if (!r.ok) {
                                const d = await r.json().catch(() => ({}));
                                setBlBulkErr(d.error || `تعذر حذف القاعدة «${rule.value}».`);
                                return;
                              }
                              setConfirmDeleteBlId(null);
                              await onRefreshState();
                            } catch {
                              setBlBulkErr('تعذر الاتصال بالخادم أثناء حذف القاعدة.');
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-rose-700 text-white font-semibold"
                        >
                          تأكيد الحذف
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBlId(rule.id)}
                        aria-label={`حذف قاعدة ${rule.value}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {totalBlPages > 1 && (
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  صفحة <strong className="font-mono-tabular">{safeBlPage}</strong> من <strong className="font-mono-tabular">{totalBlPages}</strong> ({filteredBl.length} قاعدة)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeBlPage <= 1}
                    onClick={() => setBlPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                  >
                    السابق
                  </button>
                  <button
                    type="button"
                    disabled={safeBlPage >= totalBlPages}
                    onClick={() => setBlPage((p) => Math.min(totalBlPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                  >
                    التالي
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 10.3 Scheduler + IANA Timezone Presets & Live Clock */}
      {subModule === 'scheduler' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4 max-w-3xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <CalendarClock className="w-5 h-5 text-sky-600" />
              <span>الجدولة الزمنية (محفوظة في SQLite)</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-mono-tabular px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
              <Globe className="w-3.5 h-3.5 text-sky-600" />
              <span className={liveClock.valid ? 'text-slate-800' : 'text-rose-700'}>{liveClock.text}</span>
            </div>
          </div>

          <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              disabled={schedBusy}
              checked={schedule.enabled}
              onChange={(e) => handleUpdateSchedule({ ...schedule, enabled: e.target.checked })}
              className="w-4 h-4 accent-sky-600"
            />
            <span>تقييد تشغيل الحملات ضمن ساعات العمل المحددة</span>
          </label>

          <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg px-3 py-2 space-y-2">
            <label className="flex items-center gap-2 min-h-[36px] text-sm text-indigo-900 cursor-pointer">
              <input
                type="checkbox"
                disabled={schedBusy}
                checked={Boolean(schedule.nightLockEnabled)}
                onChange={(e) => handleUpdateSchedule({ ...schedule, nightLockEnabled: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
              <span>
                قفل الليل الصارم ({schedule.nightLockStartHour || '00:00'} – {schedule.nightLockEndHour || '06:00'}): يُوقِف التدوير والإضافة تلقائياً حتى لو وُجدت نافذة خاصة للحساب
              </span>
            </label>
            <div className="flex flex-wrap items-center gap-3 text-xs text-indigo-950 ps-6">
              <label className="flex items-center gap-1.5">
                <span>من:</span>
                <input
                  id="night-lock-start"
                  type="time"
                  disabled={schedBusy}
                  value={schedule.nightLockStartHour || '00:00'}
                  onChange={(e) => handleUpdateSchedule({ ...schedule, nightLockStartHour: e.target.value || '00:00' })}
                  className="h-9 px-2.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span>إلى:</span>
                <input
                  id="night-lock-end"
                  type="time"
                  disabled={schedBusy}
                  value={schedule.nightLockEndHour || '06:00'}
                  onChange={(e) => handleUpdateSchedule({ ...schedule, nightLockEndHour: e.target.value || '06:00' })}
                  className="h-9 px-2.5 rounded-lg border border-indigo-200 bg-white font-mono-tabular"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="sched-start" className="block text-xs font-medium text-slate-700 mb-1">
                بداية العمل
              </label>
              <input
                id="sched-start"
                type="time"
                value={schedule.startHour}
                onChange={(e) => handleUpdateSchedule({ ...schedule, startHour: e.target.value })}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="sched-end" className="block text-xs font-medium text-slate-700 mb-1">
                نهاية العمل
              </label>
              <input
                id="sched-end"
                type="time"
                value={schedule.endHour}
                onChange={(e) => handleUpdateSchedule({ ...schedule, endHour: e.target.value })}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="sched-tz" className="block text-xs font-medium text-slate-700 mb-1">
                المنطقة الزمنية (IANA)
              </label>
              <input
                id="sched-tz"
                type="text"
                value={schedule.timezone}
                onChange={(e) => handleUpdateSchedule({ ...schedule, timezone: e.target.value })}
                placeholder="Asia/Riyadh"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {TIMEZONE_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                disabled={schedBusy}
                onClick={() => handleUpdateSchedule({ ...schedule, timezone: preset.value })}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                  schedule.timezone === preset.value
                    ? 'bg-sky-50 border-sky-600 text-sky-900 font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {ALL_DAYS.map((day) => {
              const active = schedule.activeDays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  disabled={schedBusy}
                  onClick={() => {
                    const nextDays = active
                      ? schedule.activeDays.filter((d) => d !== day)
                      : [...schedule.activeDays, day];
                    handleUpdateSchedule({ ...schedule, activeDays: nextDays });
                  }}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
          {schedMsg && <div className="text-xs text-emerald-700 font-medium">{schedMsg}</div>}
        </div>
      )}

      {/* 10.4 AES-GCM Export & Decrypt-Restore */}
      {subModule === 'backup' && (
        <div className="space-y-4 max-w-3xl">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Lock className="w-5 h-5 text-sky-600" />
              <span>تصدير نسخة مشفرة (AES-GCM 256-bit)</span>
            </div>
            <p className="text-xs text-slate-600">
              جلب لقطة كاملة من قاعدة بيانات SQLite وتشفيرها محلياً عبر PBKDF2 + AES-GCM 256-bit قبل التنزيل.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="password"
                aria-label="كلمة مرور التشفير"
                placeholder="كلمة مرور التشفير (6+ أحرف)..."
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
              <button
                type="button"
                onClick={handleExportEncryptedBackup}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold shrink-0"
              >
                تشفير وتنزيل النسخة
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">استعادة نسخة مشفرة (.omni.enc.json)</h3>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="password"
                aria-label="كلمة مرور فك التشفير"
                placeholder="كلمة مرور فك التشفير..."
                value={restorePassword}
                onChange={(e) => setRestorePassword(e.target.value)}
                className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
              <label className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                <Upload className="w-4 h-4" />
                <span>اختيار واستعادة الملف</span>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) await handleRestoreEncryptedBackup(file);
                  }}
                />
              </label>
            </div>
            {backupStatus && <div className="text-xs text-emerald-700 font-medium">{backupStatus}</div>}
            {backupError && <div className="text-xs text-rose-700 font-medium">{backupError}</div>}
          </div>
        </div>
      )}

      {/* 2.1 Extended Proxy Pools, Providers & Smart Distribution */}
      {subModule === 'proxies' && <ProxyHubExtensionsPanel onRefreshState={onRefreshState} />}
      {/* 10.5 Extended System Settings */}
      {subModule === 'system-settings' && <SystemSettingsPanel onRefreshState={onRefreshState} />}
    </div>
  );
};
