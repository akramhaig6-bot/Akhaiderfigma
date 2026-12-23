import React, { useCallback, useEffect, useState } from 'react';
import { FolderPlus, RefreshCw, Save, Settings2, Trash2 } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type {
  RecipientTarget,
  RecipientTargetGroup,
  ScraperModuleSettings,
  TelegramAccount,
} from '../../../types/omni';

export const ScraperRecipientTargetsPanel: React.FC<{ connectedAccounts: TelegramAccount[] }> = ({
  connectedAccounts,
}) => {
  const [accountId, setAccountId] = useState(connectedAccounts[0]?.id || '');
  const [groups, setGroups] = useState<RecipientTargetGroup[]>([]);
  const [targets, setTargets] = useState<RecipientTarget[]>([]);
  const [filterGroup, setFilterGroup] = useState('all');
  const [newGroupName, setNewGroupName] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadAll = useCallback(async () => {
    const q = filterGroup === 'unclassified' ? '?unclassified=1' : filterGroup !== 'all' ? `?groupId=${encodeURIComponent(filterGroup)}` : '';
    const [gRes, tRes] = await Promise.all([
      apiFetch('/api/scraper-hub/target-groups'),
      apiFetch(`/api/scraper-hub/targets${q}`),
    ]);
    if (gRes.ok) setGroups((await gRes.json()).groups || []);
    if (tRes.ok) setTargets((await tRes.json()).targets || []);
  }, [filterGroup]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSync = async () => {
    const acc = accountId || connectedAccounts[0]?.id;
    if (!acc) { setErr('اختر حساباً متصلاً أولاً.'); return; }
    setSyncing(true); setErr(''); setMsg('');
    try {
      const res = await apiFetch('/api/scraper-hub/targets/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: acc }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر المزامنة.');
      setMsg(`تم تحديث ${data.count} هدف قابل للنشر.`);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر المزامنة.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim()) return;
    setErr('');
    try {
      const res = await apiFetch('/api/scraper-hub/target-groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newGroupName.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر إنشاء مجموعة المستلمين.');
      setNewGroupName('');
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر إنشاء المجموعة.');
    }
  };

  const handleAssign = async (targetId: string, groupId: string) => {
    setErr('');
    try {
      const res = await apiFetch(`/api/scraper-hub/targets/${targetId}/group`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: groupId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تصنيف الهدف.');
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل تصنيف الهدف.');
    }
  };

  const handleDeleteGroup = async (id: string) => {
    setErr('');
    try {
      const res = await apiFetch(`/api/scraper-hub/target-groups/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف المجموعة.');
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل حذف المجموعة.');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">مجموعات المستلمين والأهداف القابلة للنشر</h3>
          <p className="text-xs text-slate-500">تحديث حوارات الحساب لسحب القنوات/المجموعات القابلة للنشر وتصنيفها مع فلتر غير المصنّفة</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={accountId || connectedAccounts[0]?.id || ''} onChange={(e) => setAccountId(e.target.value)} className="min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs bg-white">
            {connectedAccounts.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
            {connectedAccounts.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
          </select>
          <button type="button" disabled={syncing} onClick={() => void handleSync()} className="min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{syncing ? 'جاري التحديث...' : 'تحديث الحوارات'}</span>
          </button>
        </div>
      </div>

      {err && <div className="p-2.5 rounded-lg bg-rose-50 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-2.5 rounded-lg bg-emerald-50 text-xs text-emerald-800">{msg}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <input type="text" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} placeholder="اسم مجموعة مستلمين جديدة" className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs" />
        <button type="button" onClick={() => void handleCreateGroup()} className="min-h-[36px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1">
          <FolderPlus className="w-3.5 h-3.5" /> إنشاء مجموعة
        </button>
        <select value={filterGroup} onChange={(e) => setFilterGroup(e.target.value)} className="min-h-[36px] px-2 rounded-lg border border-slate-300 text-xs bg-white ms-auto">
          <option value="all">كل الأهداف</option>
          <option value="unclassified">غير مصنّفة فقط</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.targetCount})</option>)}
        </select>
      </div>

      {groups.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {groups.map((g) => (
            <span key={g.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-xs">
              <span>{g.name} ({g.targetCount})</span>
              <button type="button" onClick={() => void handleDeleteGroup(g.id)} aria-label={`حذف مجموعة ${g.name}`} className="text-slate-400 hover:text-rose-600">
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {targets.length === 0 ? (
        <p className="text-xs text-slate-500 text-center py-6">لا توجد أهداف قابلة للنشر مسجلة. اربط حساباً واضغط «تحديث الحوارات».</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2">العنوان</th>
                <th className="py-2 px-2">المعرف</th>
                <th className="py-2 px-2">النوع</th>
                <th className="py-2 px-2">المشتركين</th>
                <th className="py-2 px-2">المجموعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {targets.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 px-2 font-medium text-slate-900">{t.title}</td>
                  <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{t.username || t.chatId}</td>
                  <td className="py-2 px-2 text-slate-600">{t.chatType}</td>
                  <td className="py-2 px-2 font-mono-tabular">{t.membersCount}</td>
                  <td className="py-2 px-2">
                    <select value={t.groupId || ''} onChange={(e) => void handleAssign(t.id, e.target.value)} className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px]">
                      <option value="">غير مصنّف</option>
                      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const ScraperSettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<ScraperModuleSettings | null>(null);
  const [newApiKey, setNewApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    void (async () => {
      const res = await apiFetch('/api/scraper-hub/settings');
      if (res.ok) setSettings((await res.json()).settings);
    })();
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true); setErr(''); setMsg('');
    try {
      const res = await apiFetch('/api/scraper-hub/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...settings, ...(newApiKey.trim() ? { phoneVerifyApiKey: newApiKey.trim() } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الإعدادات.');
      setSettings(data.settings);
      setNewApiKey('');
      setMsg('تم حفظ إعدادات السحب وجودة البيانات بنجاح.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر الحفظ.');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500">جاري تحميل الإعدادات...</div>;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 max-w-3xl">
      <div className="flex items-center gap-2">
        <Settings2 className="w-4 h-4 text-sky-600" />
        <h3 className="text-sm font-bold text-slate-900">إعدادات وحدة السحب وجودة البيانات</h3>
      </div>

      {err && <div className="p-2.5 rounded-lg bg-rose-50 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-2.5 rounded-lg bg-emerald-50 text-xs text-emerald-800">{msg}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
          <input type="checkbox" checked={settings.defaultExcludeBots} onChange={(e) => setSettings({ ...settings, defaultExcludeBots: e.target.checked })} />
          <span>استبعاد البوتات افتراضياً</span>
        </label>
        <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
          <input type="checkbox" checked={settings.defaultExcludeDeleted} onChange={(e) => setSettings({ ...settings, defaultExcludeDeleted: e.target.checked })} />
          <span>استبعاد الحسابات المحذوفة افتراضياً</span>
        </label>
        <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
          <input type="checkbox" checked={settings.defaultOnlyUsername} onChange={(e) => setSettings({ ...settings, defaultOnlyUsername: e.target.checked })} />
          <span>اشتراط اليوزرنيم افتراضياً</span>
        </label>
        <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
          <input type="checkbox" checked={settings.defaultIncludeBom} onChange={(e) => setSettings({ ...settings, defaultIncludeBom: e.target.checked })} />
          <span>إضافة UTF-8 BOM افتراضياً لتصدير CSV</span>
        </label>
        <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
          <input type="checkbox" checked={settings.defaultIncludeLinks} onChange={(e) => setSettings({ ...settings, defaultIncludeLinks: e.target.checked })} />
          <span>إضافة عمود روابط t.me افتراضياً</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <label className="block text-slate-600 mb-1">أقصى مهام متزامنة (1–8)</label>
          <input type="number" min={1} max={8} value={settings.maxConcurrentJobs} onChange={(e) => setSettings({ ...settings, maxConcurrentJobs: Number(e.target.value) || 2 })} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">التأخير بين الطلبات (ms)</label>
          <input type="number" min={100} max={10000} value={settings.fetchDelayMs} onChange={(e) => setSettings({ ...settings, fetchDelayMs: Number(e.target.value) || 400 })} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">إعادة المحاولات (0–5)</label>
          <input type="number" min={0} max={5} value={settings.maxRetries} onChange={(e) => setSettings({ ...settings, maxRetries: Number(e.target.value) || 0 })} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular" />
        </div>
        <div>
          <label className="block text-slate-600 mb-1">صيغة التصدير الافتراضية</label>
          <select value={settings.defaultExportFormat} onChange={(e) => setSettings({ ...settings, defaultExportFormat: e.target.value as 'csv' | 'xlsx' | 'json' })} className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
            <option value="xlsx">Excel (XLSX)</option>
            <option value="csv">CSV</option>
            <option value="json">JSON</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-600 mb-1">الفاصل الافتراضي لـ CSV</label>
          <select value={settings.defaultCsvDelimiter} onChange={(e) => setSettings({ ...settings, defaultCsvDelimiter: e.target.value as ',' | ';' })} className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
            <option value=",">فاصلة (,)</option>
            <option value=";">فاصلة منقوطة (;)</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-600 mb-1">رمز الدولة الافتراضي</label>
          <input type="text" value={settings.defaultCountryCode} onChange={(e) => setSettings({ ...settings, defaultCountryCode: e.target.value })} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono" dir="ltr" />
        </div>
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-2.5 text-xs">
        <label className="block text-slate-700 font-semibold">مزود فحص الأرقام</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select value={settings.phoneVerifyProvider} onChange={(e) => setSettings({ ...settings, phoneVerifyProvider: e.target.value as 'mtproto' | 'custom_api' })} className="min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white">
            <option value="mtproto">MTProto (مباشر بدون مفتاح خارجي)</option>
            <option value="custom_api">خدمة خارجية (Custom API)</option>
          </select>
          <input
            type="password"
            value={newApiKey}
            onChange={(e) => setNewApiKey(e.target.value)}
            placeholder={settings.hasPhoneVerifyApiKey ? `مفتاح محفوظ: ${settings.phoneVerifyApiKeyMasked}` : 'مفتاح Bearer API اختياري للفحص الخارجي'}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300"
          />
        </div>
        {settings.phoneVerifyProvider === 'custom_api' && (
          <div className="space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
            <label className="block text-slate-700 font-medium">رابط نقطة الفحص الخارجية (HTTPS/HTTP عام)</label>
            <input
              type="url"
              dir="ltr"
              value={settings.phoneVerifyApiUrl || ''}
              onChange={(e) => setSettings({ ...settings, phoneVerifyApiUrl: e.target.value })}
              placeholder="https://api.example.com/v1/telegram/check-phones"
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono text-left bg-white"
            />
            <p className="text-[11px] text-slate-600 leading-relaxed">
              يرسل النظام طلب <span className="font-mono">POST</span> بصيغة <span className="font-mono">{'{ phones: string[] }'}</span> ويتوقع رداً بصيغة{' '}
              <span className="font-mono">{'{ results: [{ phone, registered, userId?, username?, displayName? }] }'}</span>. تُحظر العناوين المحلية والخاصة تلقائياً للحماية.
            </p>
          </div>
        )}
      </div>

      <button type="button" disabled={saving} onClick={() => void handleSave()} className="min-h-[42px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5">
        <Save className="w-3.5 h-3.5" />
        <span>{saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
      </button>
    </div>
  );
};
