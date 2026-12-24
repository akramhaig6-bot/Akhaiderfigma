import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Filter,
  FlaskConical,
  Link2,
  Play,
  Plus,
  Power,
  QrCode,
  Repeat,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { BotTokenSummary, TelegramAccount } from '../../../types/omni';

interface DestinationRow {
  id: string;
  title: string;
  handle: string;
  chat_type: 'basic_group' | 'supergroup' | 'channel';
  member_count: number;
  capacity_limit: number;
  status: string;
}

interface InviteLinkRow {
  id: string;
  label: string;
  url: string;
  source_tag: string;
  member_limit: number;
  joins_count: number;
  requests_count: number;
  approved_count: number;
  rejected_count?: number;
  status?: string;
  conversionRate: number;
}

interface JoinRequestRow {
  id: string;
  applicant_name: string;
  applicant_username: string;
  has_avatar: number;
  status: string;
  decision_reason: string;
}

interface ForwarderRow {
  id: number;
  source_peer: string;
  target_peer: string;
  mode: string;
  replace_text: string;
  enabled: number;
}

interface InterceptorRow {
  id: number;
  source_peer: string;
  keywords_csv: string;
  exclude_csv: string;
  action: string;
  target_peer: string;
  enabled: number;
}

interface ReputationRow {
  id: string;
  channel_handle: string;
  posted_count: number;
  deleted_count: number;
  failed_count?: number;
  replies_count?: number;
  auto_blacklist_threshold: number;
  status: string;
}

interface GrowthHubExtensionsPanelProps {
  accounts?: TelegramAccount[];
  botTokens?: BotTokenSummary[];
}

export const GrowthHubExtensionsPanel: React.FC<GrowthHubExtensionsPanelProps> = ({
  accounts = [],
  botTokens = [],
}) => {
  const connectedAccounts = accounts.filter((a) => Boolean(a.hasConnectedSession));
  const [liveAccountId, setLiveAccountId] = useState('');
  const [livePassBusy, setLivePassBusy] = useState(false);
  const [liveBotId, setLiveBotId] = useState('');
  const [liveChatId, setLiveChatId] = useState('');
  const [liveUserId, setLiveUserId] = useState('');
  const [liveJrBusy, setLiveJrBusy] = useState(false);

  const [destinations, setDestinations] = useState<DestinationRow[]>([]);
  const [links, setLinks] = useState<InviteLinkRow[]>([]);
  const [requests, setRequests] = useState<JoinRequestRow[]>([]);
  const [forwarders, setForwarders] = useState<ForwarderRow[]>([]);
  const [interceptors, setInterceptors] = useState<InterceptorRow[]>([]);
  const [reputation, setReputation] = useState<ReputationRow[]>([]);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Destinations
  const [destTitle, setDestTitle] = useState('');
  const [destHandle, setDestHandle] = useState('');
  const [destType, setDestType] = useState<'basic_group' | 'supergroup' | 'channel'>('supergroup');
  const [destMembers, setDestMembers] = useState(0);

  // Invite Links
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkSource, setLinkSource] = useState('');
  const [qrModal, setQrModal] = useState<{ label: string; qrDataUrl: string } | null>(null);

  // Forwarders + Live Rule Tester
  const [fwdSource, setFwdSource] = useState('');
  const [fwdTarget, setFwdTarget] = useState('');
  const [fwdMode, setFwdMode] = useState('copy');
  const [testSample, setTestSample] = useState('عرض جديد اليوم! تابع التفاصيل عبر https://t.me/example_channel');
  const [testStripLinks, setTestStripLinks] = useState(true);
  const [testFind, setTestFind] = useState('');
  const [testReplace, setTestReplace] = useState('');
  const [testHeader, setTestHeader] = useState('📌 ملخص القناة');
  const [testAttribution, setTestAttribution] = useState('@my_brand');
  const [testResult, setTestResult] = useState<{ allowed: boolean; text: string; reason?: string } | null>(null);

  // Interceptors
  const [intSource, setIntSource] = useState('');
  const [intKeywords, setIntKeywords] = useState('');
  const [intExclude, setIntExclude] = useState('');
  const [intAction, setIntAction] = useState('forward');
  const [intTarget, setIntTarget] = useState('');

  // Channel Reputation
  const [repHandle, setRepHandle] = useState('');
  const [repDeleted, setRepDeleted] = useState(0);
  const [repThreshold, setRepThreshold] = useState(3);

  // Join Requests
  const [jrName, setJrName] = useState('');
  const [jrUsername, setJrUsername] = useState('');
  const [jrHasAvatar, setJrHasAvatar] = useState(true);
  const [jrRequireAvatar, setJrRequireAvatar] = useState(false);
  const [jrRequireUsername, setJrRequireUsername] = useState(false);
  const [jrBlockedWords, setJrBlockedWords] = useState('spam, scam, airdrop');

  const load = useCallback(async () => {
    const [dRes, lRes, jRes, fRes, iRes, rRes] = await Promise.all([
      apiFetch('/api/ops/growth/destinations'),
      apiFetch('/api/ops/growth/invite-links'),
      apiFetch('/api/ops/growth/join-requests'),
      apiFetch('/api/ops/publishing/forwarders'),
      apiFetch('/api/ops/publishing/interceptors'),
      apiFetch('/api/ops/engagement/reputation'),
    ]);
    if (dRes.ok) setDestinations((await dRes.json()).destinations ?? []);
    if (lRes.ok) setLinks((await lRes.json()).links ?? []);
    if (jRes.ok) setRequests((await jRes.json()).requests ?? []);
    if (fRes.ok) setForwarders((await fRes.json()).forwarders ?? []);
    if (iRes.ok) setInterceptors((await iRes.json()).interceptors ?? []);
    if (rRes.ok) setReputation((await rRes.json()).channels ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const showQr = async (id: string) => {
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/ops/growth/invite-links/${id}/qr`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(d.error || 'تعذر توليد رمز QR لرابط الدعوة.');
        return;
      }
      setQrModal({ label: d.label, qrDataUrl: d.qrDataUrl });
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم أثناء توليد رمز QR.');
    }
  };

  const pendingIds = requests.filter((r) => r.status === 'pending').map((r) => r.id);

  const runForwarderTest = async () => {
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ops/publishing/forwarders/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sampleText: testSample,
          rules: {
            stripLinks: testStripLinks,
            findReplace: testFind.trim() ? [{ find: testFind.trim(), replace: testReplace }] : [],
            header: testHeader,
            attributionSource: testAttribution,
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(d.error || 'تعذر اختبار قاعدة التحويل.');
        return;
      }
      setTestResult(d);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم أثناء اختبار قاعدة التحويل.');
    }
  };

  const updateLinkStats = async (link: InviteLinkRow, patch: { joinsCount?: number; status?: string }) => {
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/ops/growth/invite-links/${link.id}/stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(d.error || 'تعذر تحديث إحصاءات رابط الدعوة.');
        return;
      }
      setLinks(d.links ?? []);
      setNotice('تم تحديث إحصاءات وحالة رابط الدعوة.');
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم أثناء تحديث رابط الدعوة.');
    }
  };

  const bulkDecideJoinRequests = async (status: 'approved' | 'rejected') => {
    if (pendingIds.length === 0) return;
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/ops/growth/join-requests/bulk-decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: pendingIds,
          status,
          reason: status === 'approved' ? 'قبول جماعي يدوي' : 'رفض جماعي يدوي',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر تنفيذ القرار الجماعي على طلبات الانضمام.');
        return;
      }
      setRequests(data.requests ?? []);
      setNotice(`تم تنفيذ القرار الجماعي على ${data.updated} طلب انضمام.`);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم أثناء معالجة طلبات الانضمام.');
    }
  };

  return (
    <div className="space-y-5 mt-6">
      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="text-rose-700 font-semibold">
            إخفاء
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-700 font-semibold">
            إخفاء
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Destinations Registry */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">سجل الوجهات وقواعد السعة (200 / 200,000)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!destTitle.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/growth/destinations', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ title: destTitle, handle: destHandle, chatType: destType, memberCount: destMembers }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر تسجيل الوجهة.');
                  return;
                }
                setDestinations(data.destinations ?? []);
                setDestTitle('');
                setDestHandle('');
                setDestMembers(0);
                setNotice('تم تسجيل الوجهة مع تطبيق سقف السعة التلقائي.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء تسجيل الوجهة.');
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs"
          >
            <input placeholder="اسم القناة أو المجموعة" value={destTitle} onChange={(e) => setDestTitle(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="@المعرف" value={destHandle} onChange={(e) => setDestHandle(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <select value={destType} onChange={(e) => setDestType(e.target.value as typeof destType)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="supergroup">مجموعة فائقة (200k)</option>
              <option value="basic_group">مجموعة عادية (200)</option>
              <option value="channel">قناة (إضافة أول 200)</option>
            </select>
            <input type="number" min={0} placeholder="عدد الأعضاء" value={destMembers || ''} onChange={(e) => setDestMembers(Number(e.target.value) || 0)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="col-span-2 h-9 rounded-lg bg-slate-900 text-white font-semibold">إضافة وجهة</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
            {destinations.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد وجهات مسجلة حالياً.</p>
            ) : (
              destinations.map((d) => {
                const pct = d.capacity_limit > 0 ? Math.min(100, Math.round((d.member_count / d.capacity_limit) * 100)) : 0;
                return (
                  <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{d.title} {d.handle ? `(${d.handle})` : ''}</div>
                      <div className="text-slate-500 font-mono-tabular">
                        {d.chat_type} · {d.member_count.toLocaleString('en-US')} / {d.capacity_limit.toLocaleString('en-US')} ({pct}%)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/growth/destinations/${d.id}`, { method: 'DELETE' });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || `تعذر حذف الوجهة «${d.title}».`);
                            return;
                          }
                          setDestinations(data.destinations ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء حذف الوجهة.');
                        }
                      }}
                      aria-label={`حذف ${d.title}`}
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Invite Links Manager + QR + Quick Stats/Revoke */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">مدير روابط الدعوة ورموز QR والتتبع</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!linkLabel.trim() || !linkUrl.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/growth/invite-links', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ label: linkLabel, url: linkUrl, sourceTag: linkSource }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر حفظ رابط الدعوة.');
                  return;
                }
                setLinks(data.links ?? []);
                setLinkLabel('');
                setLinkUrl('');
                setLinkSource('');
                setNotice('تم حفظ رابط الدعوة بنجاح.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء حفظ رابط الدعوة.');
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs"
          >
            <input placeholder="اسم الرابط" value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="وسم المصدر" value={linkSource} onChange={(e) => setLinkSource(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="https://t.me/+..." value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} className="col-span-2 h-9 px-2 border border-slate-300 rounded-lg font-mono-tabular" />
            <button type="submit" className="col-span-2 h-9 rounded-lg bg-slate-900 text-white font-semibold">حفظ رابط الدعوة</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
            {links.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد روابط دعوة مضافة بعد.</p>
            ) : (
              links.map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {l.label} {l.source_tag ? `· ${l.source_tag}` : ''}{' '}
                      <span className={l.status === 'revoked' ? 'text-rose-600' : 'text-emerald-700'}>
                        ({l.status === 'revoked' ? 'مُلغى' : 'نشط'})
                      </span>
                    </div>
                    <div className="text-slate-500 font-mono-tabular truncate">
                      انضمام: {l.joins_count ?? 0} · تحويل: {l.conversionRate ?? 0}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateLinkStats(l, { joinsCount: (l.joins_count ?? 0) + 1 })}
                      title="تسجيل انضمام +1"
                      className="px-1.5 py-1 rounded border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() => updateLinkStats(l, { status: l.status === 'revoked' ? 'active' : 'revoked' })}
                      aria-label={l.status === 'revoked' ? `تفعيل ${l.label}` : `إلغاء ${l.label}`}
                      className={`p-1.5 rounded-lg ${l.status === 'revoked' ? 'text-emerald-600 hover:bg-emerald-50' : 'text-amber-600 hover:bg-amber-50'}`}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => showQr(l.id)} aria-label={`QR لـ ${l.label}`} className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-lg">
                      <QrCode className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/growth/invite-links/${l.id}`, { method: 'DELETE' });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || `تعذر حذف الرابط «${l.label}».`);
                            return;
                          }
                          setLinks(data.links ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء حذف رابط الدعوة.');
                        }
                      }}
                      aria-label={`حذف ${l.label}`}
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Forwarder / Reposter Rules + Live Rule Tester */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">محرك الإعادة والنسخ التلقائي (Forwarder) ومختبر القواعد</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!fwdSource.trim() || !fwdTarget.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/publishing/forwarders', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ sourcePeer: fwdSource, targetPeer: fwdTarget, mode: fwdMode }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر حفظ قاعدة إعادة النشر.');
                  return;
                }
                setForwarders(data.forwarders ?? []);
                setFwdSource('');
                setFwdTarget('');
                setNotice('تم حفظ قاعدة إعادة النشر.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء حفظ قاعدة إعادة النشر.');
              }
            }}
            className="grid grid-cols-3 gap-2 text-xs"
          >
            <input placeholder="المصدر @channel" value={fwdSource} onChange={(e) => setFwdSource(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="الوجهة @target" value={fwdTarget} onChange={(e) => setFwdTarget(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <select value={fwdMode} onChange={(e) => setFwdMode(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="copy">نسخ بلا مصدر</option>
              <option value="forward">تحويل أصلي</option>
              <option value="rewrite">إعادة صياغة</option>
            </select>
            <button type="submit" className="col-span-3 h-9 rounded-lg bg-slate-900 text-white font-semibold">حفظ قاعدة الإعادة</button>
          </form>
          <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 flex flex-wrap items-center gap-2 text-xs">
            <select
              value={liveAccountId || connectedAccounts[0]?.id || ''}
              onChange={(e) => setLiveAccountId(e.target.value)}
              className="flex-1 min-w-[140px] h-8 px-2 rounded-lg border border-slate-300 bg-white"
            >
              {connectedAccounts.length === 0 ? (
                <option value="">لا يوجد حساب MTProto متصل</option>
              ) : (
                connectedAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>{acc.displayName} ({acc.phone})</option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={livePassBusy || connectedAccounts.length === 0}
              onClick={async () => {
                const aid = liveAccountId || connectedAccounts[0]?.id;
                if (!aid) return;
                setLivePassBusy(true);
                setErrorMsg('');
                try {
                  const r = await apiFetch('/api/ops/publishing/forwarders/run-once', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ accountId: aid, messagesPerSource: 3, kind: 'both' }),
                  });
                  const d = await r.json().catch(() => ({}));
                  if (!r.ok) {
                    setErrorMsg(d.error || 'تعذر تشغيل الجولة الحية.');
                  } else {
                    setNotice(
                      `نتيجة الجولة الحية (MTProto): تحويل ${d.forwarded ?? 0} · اعتراض ${d.intercepted ?? 0} · أخطاء ${Array.isArray(d.errors) ? d.errors.length : 0}`
                    );
                  }
                } catch {
                  setErrorMsg('تعذر الاتصال بالخادم أثناء تشغيل الجولة الحية.');
                } finally {
                  setLivePassBusy(false);
                }
              }}
              className="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1"
            >
              <Play className="w-3.5 h-3.5" />
              {livePassBusy ? 'جاري الفحص...' : 'تشغيل جولة حية الآن (MTProto)'}
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs max-h-40 overflow-y-auto">
            {forwarders.length === 0 ? (
              <p className="text-slate-500 py-1.5">لا توجد قواعد إعادة نشر مسجلة.</p>
            ) : (
              forwarders.map((f) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                  <span className={`font-mono-tabular ${f.enabled ? 'text-slate-800' : 'text-slate-400 line-through'}`}>
                    {f.source_peer} → {f.target_peer} ({f.mode})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/publishing/forwarders/${f.id}/toggle`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ enabled: !f.enabled }),
                          });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر تبديل حالة قاعدة الإعادة.');
                            return;
                          }
                          setForwarders(data.forwarders ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء تحديث قاعدة الإعادة.');
                        }
                      }}
                      aria-label={f.enabled ? 'إيقاف القاعدة' : 'تفعيل القاعدة'}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        f.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {f.enabled ? 'مفعّلة' : 'موقوفة'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/publishing/forwarders/${f.id}`, { method: 'DELETE' });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر حذف قاعدة الإعادة.');
                            return;
                          }
                          setForwarders(data.forwarders ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء حذف قاعدة الإعادة.');
                        }
                      }}
                      aria-label="حذف قاعدة إعادة"
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Live Forwarder Rule Tester */}
          <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-slate-800">
              <FlaskConical className="w-3.5 h-3.5 text-sky-600" />
              مختبر تحويل النصوص الحي (Forwarder Tester)
            </div>
            <textarea
              rows={2}
              value={testSample}
              onChange={(e) => setTestSample(e.target.value)}
              placeholder="ألصق نصاً تجريبياً من قناة المصدر..."
              className="w-full p-2 border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input value={testFind} onChange={(e) => setTestFind(e.target.value)} placeholder="بحث عن نص" className="h-8 px-2 border border-slate-300 rounded-lg" />
              <input value={testReplace} onChange={(e) => setTestReplace(e.target.value)} placeholder="استبدال بـ" className="h-8 px-2 border border-slate-300 rounded-lg" />
              <input value={testHeader} onChange={(e) => setTestHeader(e.target.value)} placeholder="ترويسة" className="h-8 px-2 border border-slate-300 rounded-lg" />
              <input value={testAttribution} onChange={(e) => setTestAttribution(e.target.value)} placeholder="الإسناد @handle" className="h-8 px-2 border border-slate-300 rounded-lg" />
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input type="checkbox" checked={testStripLinks} onChange={(e) => setTestStripLinks(e.target.checked)} className="accent-sky-600" />
                إزالة الروابط تلقائياً
              </label>
              <button type="button" onClick={runForwarderTest} className="h-8 px-3 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700">
                اختبار التحويل
              </button>
            </div>
            {testResult && (
              <div className={`p-2.5 rounded-lg border whitespace-pre-wrap ${testResult.allowed ? 'bg-slate-50 border-slate-200 text-slate-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                {testResult.allowed ? testResult.text : `محجوب: ${testResult.reason}`}
              </div>
            )}
          </div>
        </section>

        {/* Interceptor Rules CRUD */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-bold text-slate-900">قواعد الاعتراض والتوجيه حسب الكلمات المفتاحية (Interceptor)</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!intSource.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/publishing/interceptors', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    sourcePeer: intSource,
                    keywordsCsv: intKeywords,
                    excludeCsv: intExclude,
                    action: intAction,
                    targetPeer: intTarget,
                  }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر حفظ قاعدة الاعتراض.');
                  return;
                }
                setInterceptors(data.interceptors ?? []);
                setIntSource('');
                setIntKeywords('');
                setIntExclude('');
                setIntTarget('');
                setNotice('تم حفظ قاعدة الاعتراض بنجاح.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء حفظ قاعدة الاعتراض.');
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs"
          >
            <input placeholder="المصدر @channel" value={intSource} onChange={(e) => setIntSource(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <select value={intAction} onChange={(e) => setIntAction(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg">
              <option value="forward">إعادة توجيه</option>
              <option value="notify">تنبيه المشغل</option>
              <option value="save_lead">حفظ كعميل محتمل</option>
              <option value="copy">نسخ مخصّص</option>
            </select>
            <input placeholder="كلمات التضمين (مفصولة بفاصلة)" value={intKeywords} onChange={(e) => setIntKeywords(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="كلمات الاستبعاد (اختياري)" value={intExclude} onChange={(e) => setIntExclude(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="الوجهة المستهدفة @target" value={intTarget} onChange={(e) => setIntTarget(e.target.value)} className="col-span-2 h-9 px-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="col-span-2 h-9 rounded-lg bg-slate-900 text-white font-semibold">إضافة قاعدة اعتراض</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
            {interceptors.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد قواعد اعتراض مضافة بعد.</p>
            ) : (
              interceptors.map((rule) => (
                <div key={rule.id} className="py-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className={`font-semibold ${rule.enabled ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                      {rule.source_peer} → {rule.target_peer || 'تنبيه داخلي'} ({rule.action})
                    </div>
                    <div className="text-slate-500">
                      تضمين: {rule.keywords_csv || 'الكل'} {rule.exclude_csv ? `· استبعاد: ${rule.exclude_csv}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/publishing/interceptors/${rule.id}/toggle`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ enabled: !rule.enabled }),
                          });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر تبديل حالة قاعدة الاعتراض.');
                            return;
                          }
                          setInterceptors(data.interceptors ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء تحديث قاعدة الاعتراض.');
                        }
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        rule.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {rule.enabled ? 'نشطة' : 'معطّلة'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/publishing/interceptors/${rule.id}`, { method: 'DELETE' });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر حذف قاعدة الاعتراض.');
                            return;
                          }
                          setInterceptors(data.interceptors ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء حذف قاعدة الاعتراض.');
                        }
                      }}
                      aria-label="حذف قاعدة اعتراض"
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Channel Reputation & Auto-Blacklist */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-bold text-slate-900">سمعة القنوات والحظر التلقائي عند الحذف</h3>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!repHandle.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/engagement/reputation', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    channelHandle: repHandle,
                    deletedCount: repDeleted,
                    autoBlacklistThreshold: Math.max(1, repThreshold),
                  }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر تسجيل القناة في سجل السمعة.');
                  return;
                }
                setReputation(data.channels ?? []);
                setRepHandle('');
                setRepDeleted(0);
                setNotice(data.autoBlacklisted ? 'تجاوزت القناة عتبة الحذف وأُضيفت تلقائياً للقائمة السوداء.' : 'تم تسجيل القناة في سجل السمعة.');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء تسجيل القناة.');
              }
            }}
            className="grid grid-cols-4 gap-2 text-xs"
          >
            <input placeholder="@القناة" value={repHandle} onChange={(e) => setRepHandle(e.target.value)} className="col-span-2 h-9 px-2 border border-slate-300 rounded-lg" />
            <input type="number" min={0} placeholder="المحذوفات" value={repDeleted || ''} onChange={(e) => setRepDeleted(Number(e.target.value) || 0)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input type="number" min={1} placeholder="عتبة الحظر" value={repThreshold} onChange={(e) => setRepThreshold(Number(e.target.value) || 3)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <button type="submit" className="col-span-4 h-9 rounded-lg bg-slate-900 text-white font-semibold">تسجيل القناة</button>
          </form>
          <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
            {reputation.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد قنوات مراقَبة بعد.</p>
            ) : (
              reputation.map((c) => (
                <div key={c.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="font-mono-tabular text-slate-900">{c.channel_handle}</strong> · منشور: {c.posted_count} · حذف: {c.deleted_count}/{c.auto_blacklist_threshold} ·{' '}
                    <span className={c.status === 'blacklisted' ? 'text-rose-700 font-semibold' : 'text-emerald-700'}>
                      {c.status === 'blacklisted' ? 'محظورة تلقائياً' : 'نشطة'}
                    </span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/engagement/reputation/${c.id}/bump`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ posted: 1 }),
                          });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر تحديث عداد المنشورات.');
                            return;
                          }
                          setReputation(data.channels ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء تحديث العداد.');
                        }
                      }}
                      className="px-2 py-0.5 rounded border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50"
                    >
                      +1 منشور
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/engagement/reputation/${c.id}/bump`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ deleted: 1 }),
                          });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || 'تعذر تحديث عداد المحذوفات.');
                            return;
                          }
                          setReputation(data.channels ?? []);
                          if (data.autoBlacklisted) {
                            setNotice(`تم إدراج ${data.channelHandle} تلقائياً في القائمة السوداء لتجاوز عتبة الحذف.`);
                          }
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء تحديث العداد.');
                        }
                      }}
                      className="px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-[11px] text-rose-700 hover:bg-rose-100"
                    >
                      +1 محذوف
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg('');
                        try {
                          const r = await apiFetch(`/api/ops/engagement/reputation/${c.id}`, { method: 'DELETE' });
                          const data = await r.json().catch(() => ({}));
                          if (!r.ok) {
                            setErrorMsg(data.error || `تعذر حذف القناة «${c.channel_handle}».`);
                            return;
                          }
                          setReputation(data.channels ?? []);
                        } catch {
                          setErrorMsg('تعذر الاتصال بالخادم أثناء حذف القناة.');
                        }
                      }}
                      aria-label={`حذف ${c.channel_handle}`}
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Join Requests (Always Visible!) */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Plus className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-900">
                طلبات الانضمام والمعالجة التلقائية ({pendingIds.length} معلق)
              </h3>
            </div>
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                disabled={pendingIds.length === 0}
                onClick={() => bulkDecideJoinRequests('approved')}
                className="px-2 py-1 rounded bg-emerald-50 text-emerald-700 font-semibold disabled:opacity-40"
              >
                قبول الكل
              </button>
              <button
                type="button"
                disabled={pendingIds.length === 0}
                onClick={() => bulkDecideJoinRequests('rejected')}
                className="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold disabled:opacity-40"
              >
                رفض الكل
              </button>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!jrName.trim()) return;
              setErrorMsg('');
              try {
                const r = await apiFetch('/api/ops/growth/join-requests', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    applicantName: jrName,
                    applicantUsername: jrUsername,
                    hasAvatar: jrHasAvatar,
                  }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setErrorMsg(data.error || 'تعذر إضافة طلب الانضمام.');
                  return;
                }
                setRequests(data.requests ?? []);
                setJrName('');
                setJrUsername('');
              } catch {
                setErrorMsg('تعذر الاتصال بالخادم أثناء إضافة طلب الانضمام.');
              }
            }}
            className="grid grid-cols-2 gap-2 text-xs"
          >
            <input placeholder="اسم المتقدم" value={jrName} onChange={(e) => setJrName(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <input placeholder="@username (اختياري)" value={jrUsername} onChange={(e) => setJrUsername(e.target.value)} className="h-9 px-2 border border-slate-300 rounded-lg" />
            <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
              <input type="checkbox" checked={jrHasAvatar} onChange={(e) => setJrHasAvatar(e.target.checked)} className="accent-sky-600" />
              يمتلك صورة شخصية
            </label>
            <button type="submit" className="h-9 rounded-lg bg-slate-900 text-white font-semibold">إضافة طلب انضمام</button>
          </form>

          {/* Auto-process rule settings */}
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={jrRequireAvatar} onChange={(e) => setJrRequireAvatar(e.target.checked)} className="accent-sky-600" />
                اشتراط صورة شخصية
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={jrRequireUsername} onChange={(e) => setJrRequireUsername(e.target.checked)} className="accent-sky-600" />
                اشتراط اسم مستخدم
              </label>
            </div>
            <div className="flex gap-2">
              <input
                value={jrBlockedWords}
                onChange={(e) => setJrBlockedWords(e.target.value)}
                placeholder="كلمات محظورة (مفصولة بفاصلة)"
                className="flex-1 h-8 px-2 border border-slate-300 rounded-lg bg-white"
              />
              <button
                type="button"
                onClick={async () => {
                  const words = jrBlockedWords
                    .split(',')
                    .map((w) => w.trim())
                    .filter(Boolean);
                  setErrorMsg('');
                  try {
                    const r = await apiFetch('/api/ops/growth/join-requests/auto-process', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        requireAvatar: jrRequireAvatar,
                        requireUsername: jrRequireUsername,
                        blockedWords: words,
                      }),
                    });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok) {
                      setErrorMsg(data.error || 'تعذر تشغيل المعالجة التلقائية للطلبات.');
                      return;
                    }
                    setRequests(data.requests ?? []);
                    setNotice(`المعالجة التلقائية: فُحص ${data.processed} طلب (قُبل ${data.approved} · رُفض ${data.rejected}).`);
                  } catch {
                    setErrorMsg('تعذر الاتصال بالخادم أثناء المعالجة التلقائية.');
                  }
                }}
                className="h-8 px-3 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700"
              >
                تشغيل المعالجة التلقائية
              </button>
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200 space-y-2 text-xs">
            <div className="font-semibold text-indigo-900">قرار حي عبر Telegram Bot API (approve/declineChatJoinRequest)</div>
            <div className="grid grid-cols-3 gap-1.5">
              <select
                value={liveBotId || botTokens[0]?.id || ''}
                onChange={(e) => setLiveBotId(e.target.value)}
                className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white"
              >
                {botTokens.length === 0 ? (
                  <option value="">لا يوجد بوت</option>
                ) : (
                  botTokens.map((b) => (
                    <option key={b.id} value={b.id}>@{b.botUsername || b.id}</option>
                  ))
                )}
              </select>
              <input
                placeholder="chat_id"
                value={liveChatId}
                onChange={(e) => setLiveChatId(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
              <input
                placeholder="user_id"
                value={liveUserId}
                onChange={(e) => setLiveUserId(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
            </div>
            <div className="flex gap-2">
              {([true, false] as const).map((approve) => (
                <button
                  key={String(approve)}
                  type="button"
                  disabled={liveJrBusy || botTokens.length === 0 || !liveChatId.trim() || !liveUserId.trim()}
                  onClick={async () => {
                    setLiveJrBusy(true);
                    setErrorMsg('');
                    try {
                      const r = await apiFetch('/api/ops/growth/join-requests/live-decide', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          botId: liveBotId || botTokens[0]?.id,
                          chatId: liveChatId.trim(),
                          userId: liveUserId.trim(),
                          approve,
                        }),
                      });
                      const d = await r.json().catch(() => ({}));
                      if (r.ok) {
                        setNotice(`تم ${approve ? 'قبول' : 'رفض'} طلب الانضمام عبر تيليغرام.`);
                      } else {
                        setErrorMsg(d.error || 'تعذر تنفيذ القرار.');
                      }
                    } catch {
                      setErrorMsg('تعذر الاتصال بالخادم أثناء تنفيذ القرار الحي.');
                    } finally {
                      setLiveJrBusy(false);
                    }
                  }}
                  className={`h-8 px-3 rounded-lg font-semibold disabled:opacity-50 ${
                    approve ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-rose-600 text-white hover:bg-rose-700'
                  }`}
                >
                  {approve ? 'قبول حي (Bot)' : 'رفض حي (Bot)'}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 text-xs max-h-44 overflow-y-auto">
            {requests.length === 0 ? (
              <p className="text-slate-500 py-2">لا توجد طلبات انضمام مسجلة حالياً.</p>
            ) : (
              requests.map((req) => (
                <div key={req.id} className="flex items-center justify-between py-2 gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {req.applicant_name} {req.applicant_username ? `(${req.applicant_username})` : ''}
                    </div>
                    <div className="text-slate-500">
                      {req.status === 'approved' ? 'مقبول' : req.status === 'rejected' ? 'مرفوض' : 'معلّق'}
                      {req.decision_reason ? ` · ${req.decision_reason}` : ''}
                    </div>
                  </div>
                  {req.status === 'pending' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label="قبول"
                        onClick={async () => {
                          setErrorMsg('');
                          try {
                            const r = await apiFetch(`/api/ops/growth/join-requests/${req.id}/decide`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: 'approved' }),
                            });
                            const data = await r.json().catch(() => ({}));
                            if (!r.ok) {
                              setErrorMsg(data.error || 'تعذر قبول طلب الانضمام.');
                              return;
                            }
                            setRequests(data.requests ?? []);
                          } catch {
                            setErrorMsg('تعذر الاتصال بالخادم أثناء قبول الطلب.');
                          }
                        }}
                        className="text-emerald-600 hover:bg-emerald-50 p-1 rounded"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="رفض"
                        onClick={async () => {
                          setErrorMsg('');
                          try {
                            const r = await apiFetch(`/api/ops/growth/join-requests/${req.id}/decide`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: 'rejected' }),
                            });
                            const data = await r.json().catch(() => ({}));
                            if (!r.ok) {
                              setErrorMsg(data.error || 'تعذر رفض طلب الانضمام.');
                              return;
                            }
                            setRequests(data.requests ?? []);
                          } catch {
                            setErrorMsg('تعذر الاتصال بالخادم أثناء رفض الطلب.');
                          }
                        }}
                        className="text-rose-600 hover:bg-rose-50 p-1 rounded"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {qrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-xs w-full text-center space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-slate-900">{qrModal.label}</h4>
            <img src={qrModal.qrDataUrl} alt={`QR ${qrModal.label}`} className="mx-auto rounded-lg border border-slate-200" />
            <button type="button" onClick={() => setQrModal(null)} className="w-full h-9 rounded-lg bg-slate-900 text-white text-xs font-semibold">
              إغلاق
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
