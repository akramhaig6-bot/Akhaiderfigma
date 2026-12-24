import React, { useEffect, useState } from 'react';
import { Brush, Copy, Download, Link2, Pencil, Power, QrCode, RefreshCw, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { GROWTH_METHODS_CATALOG } from '../../../engine/growthLogic';
import type { TelegramAccount } from '../../../types/omni';

interface DestRow {
  id: string;
  title: string;
  handle: string;
  chat_type: 'basic_group' | 'supergroup' | 'channel';
  member_count: number;
  capacity_limit: number;
  rotate_after_members: number;
  priority?: number;
  group_name?: string;
  posts_count?: number;
  age_days?: number;
  activity_score?: number;
  can_add_members?: number;
  can_post?: number;
  tags_json?: string;
  daily_add_limit?: number;
  rotate_target_id?: string | null;
}

interface LinkRow {
  id: string;
  label: string;
  url: string;
  source_tag?: string;
  campaign_tag?: string;
  member_limit?: number;
  expires_at?: string;
  requires_approval?: number;
  joins_count?: number;
  requests_count?: number;
  approved_count?: number;
  rejected_count?: number;
  conversionRate?: number;
  status?: string;
  telegram_managed?: number;
  forced_sub_channel?: string;
}

export const GrowthDestinationsPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const [dests, setDests] = useState<DestRow[]>([]);
  const [title, setTitle] = useState('');
  const [handle, setHandle] = useState('');
  const [chatType, setChatType] = useState<'basic_group' | 'supergroup' | 'channel'>('supergroup');
  const [members, setMembers] = useState(0);
  const [rotateAt, setRotateAt] = useState(0);
  const [priority, setPriority] = useState(5);
  const [groupName, setGroupName] = useState('');
  const [tagsCsv, setTagsCsv] = useState('');
  const [dailyAddLimit, setDailyAddLimit] = useState(150);
  const [selectedAccId, setSelectedAccId] = useState('');
  const [editingDest, setEditingDest] = useState<DestRow | null>(null);
  const [notice, setNotice] = useState('');

  const connected = accounts.filter((a) => a.hasConnectedSession);
  const activeAcc = selectedAccId || connected[0]?.id || '';

  const load = async () => {
    const r = await apiFetch('/api/growth-hub/destinations');
    if (r.ok) setDests((await r.json()).destinations ?? []);
  };
  useEffect(() => { void load(); }, []);

  const addDest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setNotice('');
    try {
      const r = await apiFetch('/api/ops/growth/destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), handle: handle.trim(), chatType, memberCount: members, rotateAfterMembers: rotateAt }),
      });
      if (r.ok) {
        const data = await r.json();
        const putRes = await apiFetch(`/api/growth-hub/destinations/${data.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            priority,
            groupName,
            rotateAfterMembers: rotateAt,
            dailyAddLimit,
            tags: tagsCsv.split(',').map((t) => t.trim()).filter(Boolean),
          }),
        });
        await load();
        setTitle(''); setHandle(''); setMembers(0); setRotateAt(0); setGroupName(''); setTagsCsv('');
        setNotice(putRes.ok ? 'تم حفظ الوجهة وقواعد السعة والتدوير.' : 'تم إنشاء الوجهة لكن تعذر حفظ بعض خصائص السعة.');
      } else {
        const d = await r.json().catch(() => ({}));
        setNotice(d.error || 'تعذر إضافة الوجهة.');
      }
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء إضافة الوجهة.');
    }
  };

  const inspectLive = async (id: string) => {
    setNotice('');
    try {
      const r = await apiFetch(`/api/growth-hub/destinations/${id}/inspect-live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: activeAcc }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setDests(d.destinations ?? []);
        setNotice(`فحص حي: ${d.live.memberCount} عضو · إضافة أعضاء: ${d.live.canAddMembers ? 'مسموح' : 'غير مسموح'} · منشورات: ${d.live.postsCount}`);
      } else setNotice(d.error || 'تعذر الفحص الحي.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء الفحص الحي.');
    }
  };

  const cleanService = async (id: string) => {
    setNotice('');
    try {
      const r = await apiFetch(`/api/growth-hub/destinations/${id}/clean-service`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: activeAcc, scanLimit: 100 }),
      });
      const d = await r.json().catch(() => ({}));
      setNotice(r.ok ? `تم تنظيف ${d.deleted} رسالة خدمة من أصل ${d.scanned} رسالة.` : d.error || 'تعذر التنظيف.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء تنظيف رسائل الخدمة.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Users className="w-4 h-4 text-sky-600" />
            <span>سجل الوجهات وقواعد السعة (200 عادية / 200,000 فائقة / أول 200 للقناة)</span>
          </div>
          {connected.length > 0 && (
            <select value={activeAcc} onChange={(e) => setSelectedAccId(e.target.value)} className="h-8 px-2 text-xs rounded-lg border border-slate-300 bg-white">
              {connected.map((a) => <option key={a.id} value={a.id}>فحص عبر {a.phone}</option>)}
            </select>
          )}
        </div>
        <form onSubmit={addDest} className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <input required placeholder="اسم الوجهة" value={title} onChange={(e) => setTitle(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input placeholder="@handle" value={handle} onChange={(e) => setHandle(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <select value={chatType} onChange={(e) => setChatType(e.target.value as typeof chatType)} className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white">
            <option value="supergroup">مجموعة فائقة (200,000)</option>
            <option value="basic_group">مجموعة عادية (200)</option>
            <option value="channel">قناة (أول 200 مباشرة)</option>
          </select>
          <input type="number" min={0} placeholder="الأعضاء الحاليون" value={members || ''} onChange={(e) => setMembers(Number(e.target.value) || 0)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <input type="number" min={0} placeholder="التدوير بعد (عضو)" value={rotateAt || ''} onChange={(e) => setRotateAt(Number(e.target.value) || 0)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <input type="number" min={1} max={10} placeholder="الأولوية 1-10" value={priority} onChange={(e) => setPriority(Number(e.target.value) || 5)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <input placeholder="المجموعة/التصنيف" value={groupName} onChange={(e) => setGroupName(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input placeholder="وسوم (مفصولة بفاصلة)" value={tagsCsv} onChange={(e) => setTagsCsv(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input type="number" min={10} placeholder="السقف اليومي للوجهة" value={dailyAddLimit} onChange={(e) => setDailyAddLimit(Number(e.target.value) || 150)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <button type="submit" className="col-span-2 sm:col-span-3 h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold">إضافة وحفظ الوجهة</button>
        </form>
        {notice && <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg p-2.5">{notice}</div>}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {dests.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">لا توجد وجهات مسجلة حالياً.</p>
        ) : (
          dests.map((d) => (
            <div key={d.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-bold text-sm text-slate-900">
                  {d.title} {d.handle ? <span className="font-mono-tabular font-normal text-slate-500">({d.handle})</span> : null}
                  {d.group_name ? <span className="text-[11px] font-normal text-sky-700"> · {d.group_name}</span> : null}
                </div>
                <div className="text-slate-600 font-mono-tabular">
                  {d.chat_type === 'channel' ? 'قناة' : d.chat_type === 'basic_group' ? 'عادية' : 'فائقة'} ·{' '}
                  {d.member_count.toLocaleString('en-US')} / {d.capacity_limit.toLocaleString('en-US')} · تدوير: {d.rotate_after_members || 'غير محدد'} · أولوية: {d.priority ?? 5} · منشورات: {d.posts_count ?? 0}
                </div>
                <div className="text-[11px] text-slate-500">
                  صلاحية الإضافة: <strong className={d.can_add_members ? 'text-emerald-700' : 'text-rose-700'}>{d.can_add_members ? 'نعم' : 'لا'}</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => void inspectLive(d.id)} disabled={!activeAcc} className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1 disabled:opacity-40">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>فحص الصلاحية والصحة</span>
                </button>
                <button type="button" onClick={() => void cleanService(d.id)} disabled={!activeAcc} className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1 disabled:opacity-40">
                  <Brush className="w-3.5 h-3.5 text-amber-600" />
                  <span>تنظيف رسائل الخدمة</span>
                </button>
                <button type="button" onClick={() => setEditingDest({ ...d })} className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1">
                  <Pencil className="w-3.5 h-3.5 text-sky-600" />
                  <span>تعديل</span>
                </button>
                <button
                  type="button"
                  aria-label={`حذف ${d.title}`}
                  onClick={async () => {
                    try {
                      const r = await apiFetch(`/api/ops/growth/destinations/${d.id}`, { method: 'DELETE' });
                      if (!r.ok) {
                        const data = await r.json().catch(() => ({}));
                        setNotice(data.error || `تعذر حذف الوجهة «${d.title}».`);
                        return;
                      }
                      await load();
                      setNotice(`تم حذف الوجهة «${d.title}».`);
                    } catch {
                      setNotice('تعذر الاتصال بالخادم أثناء حذف الوجهة.');
                    }
                  }}
                  className="h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editingDest && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEditingDest(null)}>
          <div className="bg-white rounded-xl p-5 space-y-3 max-w-md w-full shadow-xl text-xs" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-sm font-bold text-slate-900">تعديل إعدادات الوجهة: {editingDest.title}</h4>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span>الأولوية (1–10)</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={editingDest.priority ?? 5}
                  onChange={(e) => setEditingDest({ ...editingDest, priority: Number(e.target.value) || 5 })}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span>السقف اليومي</span>
                <input
                  type="number"
                  min={10}
                  value={editingDest.daily_add_limit ?? 150}
                  onChange={(e) => setEditingDest({ ...editingDest, daily_add_limit: Number(e.target.value) || 150 })}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span>التدوير بعد (عضو)</span>
                <input
                  type="number"
                  min={0}
                  value={editingDest.rotate_after_members ?? 0}
                  onChange={(e) => setEditingDest({ ...editingDest, rotate_after_members: Number(e.target.value) || 0 })}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </label>
              <label className="space-y-1">
                <span>التصنيف/المجموعة</span>
                <input
                  value={editingDest.group_name ?? ''}
                  onChange={(e) => setEditingDest({ ...editingDest, group_name: e.target.value })}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg"
                />
              </label>
              <label className="space-y-1 col-span-2">
                <span>وجهة التدوير التلقائي التالية (عند بلوغ السعة)</span>
                <select
                  value={editingDest.rotate_target_id ?? ''}
                  onChange={(e) => setEditingDest({ ...editingDest, rotate_target_id: e.target.value || null })}
                  className="w-full h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">تلقائي (الوجهة الجاهزة التالية)</option>
                  {dests
                    .filter((x) => x.id !== editingDest.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.title} {x.handle ? `(${x.handle})` : ''}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingDest(null)} className="h-9 px-4 rounded-lg border border-slate-300">إلغاء</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const r = await apiFetch(`/api/growth-hub/destinations/${editingDest.id}`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        priority: editingDest.priority ?? 5,
                        dailyAddLimit: editingDest.daily_add_limit ?? 150,
                        rotateAfterMembers: editingDest.rotate_after_members ?? 0,
                        groupName: editingDest.group_name ?? '',
                        rotateTargetId: editingDest.rotate_target_id || null,
                      }),
                    });
                    if (r.ok) {
                      await load();
                      setEditingDest(null);
                      setNotice('تم تحديث إعدادات الوجهة ووجهة التدوير التلقائي.');
                    } else {
                      const d = await r.json().catch(() => ({}));
                      setNotice(d.error || 'تعذر حفظ تعديلات الوجهة.');
                    }
                  } catch {
                    setNotice('تعذر الاتصال بالخادم أثناء حفظ تعديلات الوجهة.');
                  }
                }}
                className="h-9 px-4 rounded-lg bg-sky-600 text-white font-semibold"
              >
                حفظ التعديلات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const GrowthMethodsAndLinksPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [dests, setDests] = useState<DestRow[]>([]);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; method_type: string; title: string; source_tag: string; status?: string; target_count: number; converted_count: number }>>([]);
  const [qrModal, setQrModal] = useState<{ label: string; url: string; qrDataUrl: string } | null>(null);
  const [notice, setNotice] = useState('');

  // Link Form
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [sourceTag, setSourceTag] = useState('');
  const [campaignTag, setCampaignTag] = useState('');
  const [memberLimit, setMemberLimit] = useState(0);
  const [expiresAt, setExpiresAt] = useState('');
  const [requiresApproval, setRequiresApproval] = useState(true);
  const [forcedSubChannel, setForcedSubChannel] = useState('');

  // Live MTProto & Bulk
  const [liveAccId, setLiveAccId] = useState('');
  const [liveDestId, setLiveDestId] = useState('');
  const [liveTarget, setLiveTarget] = useState('');
  const [bulkTags, setBulkTags] = useState('');

  // Method campaign tracker (referral / contest / cross-promo)
  const [mTitle, setMTitle] = useState('');
  const [mType, setMType] = useState('referral_contest');
  const [mSource, setMSource] = useState('');

  const connected = accounts.filter((a) => a.hasConnectedSession);
  const activeAcc = liveAccId || connected[0]?.id || '';

  const load = async () => {
    const [lr, mr, dr] = await Promise.all([
      apiFetch('/api/growth-hub/invite-links'),
      apiFetch('/api/growth-hub/methods'),
      apiFetch('/api/growth-hub/destinations'),
    ]);
    if (lr.ok) setLinks((await lr.json()).links ?? []);
    if (mr.ok) setCampaigns((await mr.json()).campaigns ?? []);
    if (dr.ok) setDests((await dr.json()).destinations ?? []);
  };
  useEffect(() => { void load(); }, []);

  const saveLocalLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !url.trim()) return;
    setNotice('');
    try {
      const r = await apiFetch('/api/ops/growth/invite-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, url, sourceTag, memberLimit, expiresAt: expiresAt || undefined, requiresApproval }),
      });
      if (r.ok) {
        const d = await r.json();
        const putRes = await apiFetch(`/api/growth-hub/invite-links/${d.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ campaignTag, forcedSubChannel, memberLimit, expiresAt: expiresAt || null, requiresApproval }),
        });
        await load();
        setLabel(''); setUrl(''); setSourceTag(''); setCampaignTag(''); setForcedSubChannel('');
        setNotice(putRes.ok ? 'تم حفظ رابط الدعوة بكامل خصائصه.' : 'تم إنشاء الرابط لكن تعذر حفظ بعض خصائص التتبع.');
      } else {
        const d = await r.json().catch(() => ({}));
        setNotice(d.error || 'تعذر حفظ رابط الدعوة.');
      }
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء حفظ رابط الدعوة.');
    }
  };

  const createLiveLink = async () => {
    if (!activeAcc || !liveTarget.trim()) return;
    setNotice('');
    try {
      const r = await apiFetch('/api/growth-hub/invite-links/create-live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: activeAcc,
          destinationId: liveDestId || undefined,
          targetGroup: liveTarget.trim(),
          label: label.trim() || `رابط ${sourceTag || 'جديد'}`,
          sourceTag,
          campaignTag,
          requestNeeded: requiresApproval,
          usageLimit: memberLimit,
          expiresDays: 30,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { await load(); setNotice(`تم إنشاء رابط حي على تيليغرام: ${d.live.link}`); }
      else setNotice(d.error || 'تعذر الإنشاء الحي.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء إنشاء رابط الدعوة الحي.');
    }
  };

  const bulkCreate = async () => {
    if (!url.trim() || !bulkTags.trim()) return;
    setNotice('');
    try {
      const r = await apiFetch('/api/growth-hub/invite-links/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: url, prefix: label || 'حملة', tagsCsv: bulkTags, memberLimit, expiresAt: expiresAt || undefined, requiresApproval, campaignTag }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { await load(); setBulkTags(''); setNotice(`تم إنشاء ${d.createdCount} رابط مخصّص للمصادر دفعة واحدة.`); }
      else setNotice(d.error || 'فشل الإنشاء الجماعي.');
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء الإنشاء الجماعي للروابط.');
    }
  };

  const showQr = async (link: LinkRow) => {
    try {
      const r = await apiFetch(`/api/ops/growth/invite-links/${link.id}/qr`);
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setQrModal({ label: d.label, url: link.url, qrDataUrl: d.qrDataUrl });
      } else {
        setNotice(d.error || 'تعذر توليد رمز QR للرابط.');
      }
    } catch {
      setNotice('تعذر الاتصال بالخادم أثناء توليد رمز QR.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Growth Methods Picker Catalog */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">منتقي طرق النمو الـ 12 مع السقوف الموثّقة (الأولوية للموافقة المسبقة)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {GROWTH_METHODS_CATALOG.map((m) => (
            <div key={m.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="font-bold text-slate-900">{m.titleAr}</div>
                <span className={`text-[10px] font-semibold shrink-0 ${m.riskLevel === 'low' ? 'text-emerald-700' : m.riskLevel === 'medium' ? 'text-amber-700' : 'text-rose-700'}`}>
                  {m.riskLevel === 'low' ? 'مخاطرة منخفضة' : m.riskLevel === 'medium' ? 'متوسطة' : 'مرتفعة'}
                </span>
              </div>
              <div className="text-[11px] font-medium text-sky-800">{m.documentedCapAr}</div>
              <div className="text-[11px] text-slate-600">{m.communityTipAr}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Invite Links Manager */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Link2 className="w-4 h-4 text-sky-600" />
            <span>مدير روابط الدعوة وQR والإنشاء الجماعي والحي (MTProto)</span>
          </div>
          <button type="button" onClick={() => void load()} className="text-xs text-slate-600 flex items-center gap-1 hover:text-slate-900">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </button>
        </div>

        <form onSubmit={saveLocalLink} className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <input placeholder="اسم الرابط" value={label} onChange={(e) => setLabel(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input placeholder="وسم المصدر (إعلان/شريك)" value={sourceTag} onChange={(e) => setSourceTag(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input placeholder="وسم الحملة" value={campaignTag} onChange={(e) => setCampaignTag(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <input type="number" min={0} max={99999} placeholder="حد الأعضاء (0–99999)" value={memberLimit || ''} onChange={(e) => setMemberLimit(Number(e.target.value) || 0)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <input dir="ltr" placeholder="https://t.me/+..." value={url} onChange={(e) => setUrl(e.target.value)} className="col-span-2 h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular text-left" />
          <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
          <input dir="ltr" placeholder="@forced_sub_channel" value={forcedSubChannel} onChange={(e) => setForcedSubChannel(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular text-left" />
          <label className="flex items-center gap-1.5 col-span-2 cursor-pointer">
            <input type="checkbox" checked={requiresApproval} onChange={(e) => setRequiresApproval(e.target.checked)} className="accent-sky-600" />
            <span>وضع طلب الانضمام (موافقة المشرف قبل الدخول)</span>
          </label>
          <button type="submit" className="col-span-2 h-9 rounded-lg bg-slate-900 text-white font-semibold">حفظ رابط الدعوة محلياً</button>
        </form>

        {/* Live & Bulk actions */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100">
          <div className="flex flex-wrap gap-2">
            <select aria-label="حساب إنشاء الرابط الحي" value={activeAcc} onChange={(e) => setLiveAccId(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg bg-white">
              {connected.length === 0 ? <option value="">لا توجد جلسة</option> : connected.map((a) => <option key={a.id} value={a.id}>{a.phone}</option>)}
            </select>
            <select
              aria-label="اختيار وجهة مسجلة"
              value={liveDestId}
              onChange={(e) => {
                const v = e.target.value;
                setLiveDestId(v);
                const found = dests.find((x) => x.id === v);
                if (found?.handle) setLiveTarget(found.handle);
              }}
              className="h-9 px-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">وجهة مخصصة</option>
              {dests.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
            <input placeholder="@القناة/المجموعة لإنشاء رابط حي" value={liveTarget} onChange={(e) => setLiveTarget(e.target.value)} className="flex-1 min-w-[140px] h-9 px-2.5 border border-slate-300 rounded-lg font-mono-tabular" />
            <button type="button" disabled={!activeAcc || !liveTarget.trim()} onClick={() => void createLiveLink()} className="h-9 px-3 rounded-lg bg-sky-600 text-white font-semibold disabled:opacity-40">
              إنشاء حي (MTProto)
            </button>
          </div>
          <div className="flex gap-2">
            <input placeholder="وسوم مصادر جماعية (twitter,ads,partner)" value={bulkTags} onChange={(e) => setBulkTags(e.target.value)} className="flex-1 h-9 px-2.5 border border-slate-300 rounded-lg" />
            <button type="button" disabled={!url.trim() || !bulkTags.trim()} onClick={() => void bulkCreate()} className="h-9 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold disabled:opacity-40">
              إنشاء جماعي
            </button>
          </div>
        </div>

        {notice && <div className="text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg p-2.5">{notice}</div>}

        <div className="divide-y divide-slate-100 text-xs">
          {links.length === 0 ? (
            <p className="py-4 text-center text-slate-500">لا توجد روابط دعوة مضافة بعد.</p>
          ) : (
            links.map((l) => (
              <div key={l.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-slate-900">
                    {l.label} {l.source_tag ? `· ${l.source_tag}` : ''}{' '}
                    <span className={l.status === 'revoked' ? 'text-rose-600' : 'text-emerald-700'}>
                      ({l.status === 'revoked' ? 'مُلغى' : 'نشط'})
                    </span>
                    {l.requires_approval ? <span className="text-indigo-700"> · بموافقة</span> : null}
                    {l.telegram_managed ? <span className="text-sky-700"> · حي MTProto</span> : null}
                  </div>
                  <div className="text-slate-500 font-mono-tabular">
                    منضمون: {l.joins_count ?? 0} · طلبات: {l.requests_count ?? 0} · مقبول: {l.approved_count ?? 0} · مرفوض: {l.rejected_count ?? 0} · تحويل: {l.conversionRate ?? 0}%
                    {l.member_limit ? ` · الحد: ${l.member_limit}` : ''}
                    {l.forced_sub_channel ? ` · اشتراك إجباري: ${l.forced_sub_channel}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => void showQr(l)} aria-label={`QR لـ ${l.label}`} className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-lg">
                    <QrCode className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={l.status === 'revoked' ? `تفعيل ${l.label}` : `إلغاء ${l.label}`}
                    onClick={async () => {
                      const reactivate = l.status === 'revoked';
                      try {
                        const r = await apiFetch(`/api/growth-hub/invite-links/${l.id}/revoke-live`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ accountId: activeAcc, targetGroup: liveTarget || undefined, reactivate }),
                        });
                        const d = await r.json().catch(() => ({}));
                        setNotice(r.ok ? (reactivate ? 'تم إعادة تفعيل رابط الدعوة.' : 'تم إلغاء رابط الدعوة.') : (d.error || 'تعذر تغيير حالة رابط الدعوة.'));
                        if (r.ok) await load();
                      } catch {
                        setNotice('تعذر الاتصال بالخادم أثناء تغيير حالة رابط الدعوة.');
                      }
                    }}
                    className={`p-1.5 rounded-lg ${l.status === 'revoked' ? 'text-emerald-600 hover:bg-emerald-50' : 'text-amber-600 hover:bg-amber-50'}`}
                  >
                    <Power className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`حذف ${l.label}`}
                    onClick={async () => {
                      try {
                        const r = await apiFetch(`/api/ops/growth/invite-links/${l.id}`, { method: 'DELETE' });
                        const d = await r.json().catch(() => ({}));
                        setNotice(r.ok ? 'تم حذف رابط الدعوة.' : (d.error || 'تعذر حذف رابط الدعوة.'));
                        if (r.ok) await load();
                      } catch {
                        setNotice('تعذر الاتصال بالخادم أثناء حذف رابط الدعوة.');
                      }
                    }}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Referral / Contest / Cross-Promo tracker */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">برامج الإحالة والمسابقات ومواضع الترويج المتبادل</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
          <input placeholder="عنوان الحملة/التبادل" value={mTitle} onChange={(e) => setMTitle(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <select value={mType} onChange={(e) => setMType(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg bg-white">
            <option value="referral_contest">مسابقة / برنامج إحالة</option>
            <option value="cross_promo">ترويج متبادل</option>
            <option value="forced_sub_gate">بوابة اشتراك إجباري</option>
          </select>
          <input placeholder="وسم المصدر" value={mSource} onChange={(e) => setMSource(e.target.value)} className="h-9 px-2.5 border border-slate-300 rounded-lg" />
          <button
            type="button"
            disabled={!mTitle.trim()}
            onClick={async () => {
              try {
                const r = await apiFetch('/api/growth-hub/methods', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ title: mTitle, methodType: mType, sourceTag: mSource }),
                });
                const d = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setNotice(d.error || 'تعذر إضافة حملة النمو.');
                  return;
                }
                setCampaigns(d.campaigns ?? []);
                setMTitle('');
                setMSource('');
                setNotice('تمت إضافة حملة النمو.');
              } catch {
                setNotice('تعذر الاتصال بالخادم أثناء إضافة حملة النمو.');
              }
            }}
            className="h-9 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-40"
          >
            إضافة حملة نمو
          </button>
        </div>
        {campaigns.length > 0 && (
          <div className="divide-y divide-slate-100 text-xs">
            {campaigns.map((c) => (
              <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{c.title}</strong> · {c.method_type} {c.source_tag ? `· ${c.source_tag}` : ''}{' '}
                  <span className="text-slate-500 font-mono-tabular">({c.converted_count}/{c.target_count || '∞'})</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={`حالة ${c.title}`}
                    value={c.status || 'active'}
                    onChange={async (e) => {
                      try {
                        const r = await apiFetch(`/api/growth-hub/methods/${c.id}`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ status: e.target.value }),
                        });
                        const d = await r.json().catch(() => ({}));
                        if (!r.ok) {
                          setNotice(d.error || 'تعذر تحديث حالة حملة النمو.');
                          return;
                        }
                        setCampaigns(d.campaigns ?? []);
                      } catch {
                        setNotice('تعذر الاتصال بالخادم أثناء تحديث الحالة.');
                      }
                    }}
                    className="h-7 px-1.5 border border-slate-200 rounded bg-white text-[11px]"
                  >
                    <option value="active">نشطة</option>
                    <option value="paused">موقوفة</option>
                    <option value="completed">مكتملة</option>
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await apiFetch(`/api/growth-hub/methods/${c.id}`, {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ convertedCount: (c.converted_count || 0) + 1 }),
                        });
                        const d = await r.json().catch(() => ({}));
                        if (!r.ok) {
                          setNotice(d.error || 'تعذر تحديث عداد التحويل.');
                          return;
                        }
                        setCampaigns(d.campaigns ?? []);
                      } catch {
                        setNotice('تعذر الاتصال بالخادم أثناء تحديث التحويل.');
                      }
                    }}
                    className="h-7 px-2 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold"
                  >
                    +1 تحويل
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await apiFetch(`/api/growth-hub/methods/${c.id}`, { method: 'DELETE' });
                        const d = await r.json().catch(() => ({}));
                        if (!r.ok) {
                          setNotice(d.error || `تعذر حذف «${c.title}».`);
                          return;
                        }
                        setCampaigns(d.campaigns ?? []);
                      } catch {
                        setNotice('تعذر الاتصال بالخادم أثناء الحذف.');
                      }
                    }}
                    className="text-slate-400 hover:text-rose-600 p-1"
                    aria-label={`حذف ${c.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {qrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setQrModal(null)}>
          <div className="bg-white rounded-xl p-5 space-y-3 text-center max-w-xs w-full shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-sm font-bold text-slate-900">{qrModal.label}</h4>
            <img src={qrModal.qrDataUrl} alt={`QR ${qrModal.label}`} className="mx-auto rounded-lg border border-slate-200" />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(qrModal.url);
                    setNotice('تم نسخ رابط الدعوة إلى الحافظة.');
                  } catch {
                    setNotice(qrModal.url);
                  }
                }}
                className="h-9 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold flex items-center justify-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" /> نسخ الرابط
              </button>
              <a
                href={qrModal.qrDataUrl}
                download={`${qrModal.label.replace(/\s+/g, '-')}-qr.png`}
                className="h-9 rounded-lg border border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100 font-semibold flex items-center justify-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> تنزيل PNG
              </a>
            </div>
            <button type="button" onClick={() => setQrModal(null)} className="w-full h-9 rounded-lg bg-slate-900 text-white text-xs font-semibold">إغلاق</button>
          </div>
        </div>
      )}
    </div>
  );
};
