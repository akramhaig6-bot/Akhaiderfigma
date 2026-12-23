import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit3,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { ApiKeyEntry, ProxyNode, TelegramAccount } from '../../../types/omni';
import { ProxyEditDrawer, type ProxyPoolOption, type ProxyProviderOption } from './ProxyEditDrawer';

interface ProxyVaultPanelProps {
  proxies: ProxyNode[];
  accounts?: TelegramAccount[];
  apiKeys?: ApiKeyEntry[];
  encryptionKeyConfigured?: boolean;
  onRefreshState: () => Promise<void>;
}

const PROXY_TYPE_LABELS: Record<string, string> = {
  residential: 'سكني',
  mobile: 'جوال',
  isp: 'ISP',
  datacenter: 'داتا سنتر',
};

const PAGE_SIZE = 25;

function isExpiringWithinDays(iso?: string | null, days = 7): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t - Date.now() <= days * 86_400_000;
}

function isExpiredDate(iso?: string | null): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t < Date.now();
}

export const ProxyVaultPanel: React.FC<ProxyVaultPanelProps> = ({
  proxies,
  accounts = [],
  apiKeys = [],
  encryptionKeyConfigured = true,
  onRefreshState,
}) => {
  // Pools & providers loaded for selectors & badges
  const [pools, setPools] = useState<ProxyPoolOption[]>([]);
  const [providers, setProviders] = useState<ProxyProviderOption[]>([]);

  // Add single proxy form
  const [protocol, setProtocol] = useState<'SOCKS5' | 'HTTP' | 'MTProto'>('SOCKS5');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('1080');
  const [country, setCountry] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [newPoolId, setNewPoolId] = useState('');
  const [newProviderId, setNewProviderId] = useState('');
  const [newProxyType, setNewProxyType] = useState<'residential' | 'mobile' | 'isp' | 'datacenter'>('datacenter');

  // Bulk import
  const [bulkText, setBulkText] = useState('');
  const [bulkProtocol, setBulkProtocol] = useState<'SOCKS5' | 'HTTP' | 'MTProto'>('SOCKS5');
  const [bulkPoolId, setBulkPoolId] = useState('');
  const [bulkProviderId, setBulkProviderId] = useState('');
  const [bulkUpdateExisting, setBulkUpdateExisting] = useState(false);
  const [bulkSkipProbe, setBulkSkipProbe] = useState(false);

  // Busy & messages
  const [busy, setBusy] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Filters, search, sort, pagination
  const [search, setSearch] = useState('');
  const [filterProtocol, setFilterProtocol] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterPool, setFilterPool] = useState('all');
  const [sortBy, setSortBy] = useState<'default' | 'latency' | 'accounts' | 'country'>('default');
  const [page, setPage] = useState(1);

  // Selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkActionPool, setBulkActionPool] = useState('');
  const [bulkActionProvider, setBulkActionProvider] = useState('');

  // Modals / Drawers
  const [editingProxy, setEditingProxy] = useState<ProxyNode | null>(null);
  const [accountsModalProxy, setAccountsModalProxy] = useState<ProxyNode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProxyNode | null>(null);
  const [deleteMode, setDeleteMode] = useState<'failover' | 'mark_dead' | 'direct'>('mark_dead');
  const [confirmDirectDelete, setConfirmDirectDelete] = useState(false);

  const loadMeta = async () => {
    try {
      const [poolRes, provRes] = await Promise.all([
        apiFetch('/api/ops/proxies/pools'),
        apiFetch('/api/ops/proxies/providers'),
      ]);
      if (poolRes.ok) {
        const pd = await poolRes.json();
        setPools((pd.pools || []).map((x: { id: string; name: string }) => ({ id: x.id, name: x.name })));
      }
      if (provRes.ok) {
        const prd = await provRes.json();
        setProviders((prd.providers || []).map((x: { id: string; name: string }) => ({ id: x.id, name: x.name })));
      }
    } catch {
      // non-fatal for table display
    }
  };

  useEffect(() => {
    void loadMeta();
  }, [proxies.length]);

  // Derived KPI metrics
  const kpis = useMemo(() => {
    const online = proxies.filter((p) => p.status === 'online' && !p.disabled && !p.quarantineReason).length;
    const dead = proxies.filter((p) => p.status === 'dead').length;
    const quarantined = proxies.filter((p) => Boolean(p.quarantineReason) || Boolean(p.disabled)).length;
    const validIds = new Set(proxies.map((p) => p.id));
    const coveredAccounts = accounts.filter((a) => a.proxyId && validIds.has(a.proxyId)).length;
    const exposedAccounts = accounts.length - coveredAccounts;
    const coveragePct = accounts.length > 0 ? Math.round((coveredAccounts / accounts.length) * 100) : 100;
    const expiringSoon = proxies.filter((p) => isExpiringWithinDays(p.expiresAt, 7)).length;
    return { total: proxies.length, online, dead, quarantined, coveredAccounts, exposedAccounts, coveragePct, expiringSoon };
  }, [proxies, accounts]);

  const poolNameMap = useMemo(() => new Map(pools.map((p) => [p.id, p.name])), [pools]);
  const providerNameMap = useMemo(() => new Map(providers.map((p) => [p.id, p.name])), [providers]);

  const filteredProxies = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = proxies.filter((p) => {
      if (filterProtocol !== 'all' && p.protocol !== filterProtocol) return false;
      if (filterPool !== 'all') {
        if (filterPool === '__none__' && p.poolId) return false;
        if (filterPool !== '__none__' && p.poolId !== filterPool) return false;
      }
      if (filterStatus === 'online' && p.status !== 'online') return false;
      if (filterStatus === 'standby' && p.status !== 'standby') return false;
      if (filterStatus === 'dead' && p.status !== 'dead') return false;
      if (filterStatus === 'quarantined' && !p.quarantineReason) return false;
      if (filterStatus === 'disabled' && !p.disabled) return false;
      if (filterStatus === 'expiring' && !isExpiringWithinDays(p.expiresAt, 7)) return false;
      if (q) {
        const hay = [
          p.host,
          String(p.port),
          p.country,
          p.protocol,
          p.exitIp || '',
          ...(p.tags ?? []),
          p.poolId ? poolNameMap.get(p.poolId) || '' : '',
          p.providerId ? providerNameMap.get(p.providerId) || '' : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortBy === 'latency') {
      return [...list].sort((a, b) => (a.status === 'dead' ? 999999 : a.latencyMs) - (b.status === 'dead' ? 999999 : b.latencyMs));
    }
    if (sortBy === 'accounts') {
      return [...list].sort((a, b) => b.assignedAccountCount - a.assignedAccountCount);
    }
    if (sortBy === 'country') {
      return [...list].sort((a, b) => (a.country || '').localeCompare(b.country || '', 'ar'));
    }
    return list;
  }, [proxies, search, filterProtocol, filterStatus, filterPool, sortBy, poolNameMap, providerNameMap]);

  const totalPages = Math.max(1, Math.ceil(filteredProxies.length / PAGE_SIZE));
  const pagedProxies = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredProxies.slice(start, start + PAGE_SIZE);
  }, [filteredProxies, page, totalPages]);

  const handleCreateProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    if (!host.trim()) {
      setError('أدخل عنوان الخادم (Host أو IP عام).');
      return;
    }
    const numPort = Number(port);
    if (!Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
      setError('أدخل منفذ Port صحيح بين 1 و 65535.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch('/api/proxies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol,
          host: host.trim(),
          port: numPort,
          country: country.trim() || 'خارجي',
          username: username.trim() || undefined,
          password: password.trim() || undefined,
          secret: secret.trim() || undefined,
          poolId: newPoolId || null,
          providerId: newProviderId || null,
          proxyType: newProxyType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إضافة البروكسي.');
      setHost('');
      setUsername('');
      setPassword('');
      setSecret('');
      await onRefreshState();
      setNotice(
        data.probe?.ok
          ? `تمت الإضافة والفحص بنجاح (${data.probe.latencyMs}ms).`
          : `أُضيف البروكسي لكنه فشل في الفحص ووُضع في الحجر: ${data.probe?.error || 'غير متاح'}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالبروكسي.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkImport = async () => {
    if (!bulkText.trim()) return;
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/proxies/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: bulkText,
          defaultProtocol: bulkProtocol,
          poolId: bulkPoolId || undefined,
          providerId: bulkProviderId || undefined,
          updateExisting: bulkUpdateExisting,
          skipProbe: bulkSkipProbe,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر الاستيراد الجماعي.');
      setBulkText('');
      await onRefreshState();
      const parts = [
        `${data.savedCount ?? 0} جديد`,
        data.updatedCount ? `${data.updatedCount} محدّث` : '',
        !bulkSkipProbe ? `${data.onlineCount ?? 0} متصل` : '',
        !bulkSkipProbe ? `${data.deadCount ?? 0} ساقط` : '',
        data.skippedDuplicate ? `${data.skippedDuplicate} مكرر تم تجاوزه` : '',
        data.skippedUnsafe ? `${data.skippedUnsafe} مرفوض أمنياً` : '',
        data.invalidLinesCount ? `${data.invalidLinesCount} سطر غير صالح` : '',
        data.truncatedCount ? `${data.truncatedCount} تم اقتصاصه (الحد 200)` : '',
      ].filter(Boolean);
      setNotice(`نتيجة الاستيراد الجماعي: ${parts.join(' · ')}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاستيراد الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckAll = async (onlyIds?: string[]) => {
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/proxies/check-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(onlyIds && onlyIds.length > 0 ? { ids: onlyIds } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر فحص البروكسيات.');
      await onRefreshState();
      setNotice(
        `اكتمل الفحص (${data.checked ?? proxies.length}): ${data.online ?? 0} متصل · ${data.dead ?? 0} ساقط` +
          (data.failedOver ? ` · ${data.failedOver} تحويل تلقائي` : '') +
          (data.orphaned ? ` · ${data.orphaned} حساب بلا بديل` : '')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فحص البروكسيات.');
    } finally {
      setBusy(false);
    }
  };

  const handleSingleCheck = async (px: ProxyNode) => {
    setCheckingId(px.id);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch(`/api/proxies/${encodeURIComponent(px.id)}/check`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل فحص البروكسي.');
      await onRefreshState();
      setNotice(
        data.probe?.ok
          ? `البروكسي ${px.host}:${px.port} متصل (${data.probe.latencyMs}ms).`
          : `البروكسي ${px.host}:${px.port} غير متاح: ${data.probe?.error || 'فشل الاتصال'}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل فحص البروكسي.');
    } finally {
      setCheckingId(null);
    }
  };

  const runBulkAction = async (
    action: 'delete_unused_dead' | 'assign_pool' | 'assign_provider' | 'quarantine' | 'clear_quarantine' | 'disable' | 'enable',
    extra: Record<string, unknown> = {}
  ) => {
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/proxies/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ids: selectedIds, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ الإجراء الجماعي.');
      await onRefreshState();
      if (action === 'delete_unused_dead') {
        setNotice(`تم تنظيف ${data.deletedCount ?? 0} بروكسي ساقط غير مرتبط.`);
      } else {
        setNotice(`تم تطبيق الإجراء على ${data.updatedCount ?? 0} بروكسي.`);
      }
      setSelectedIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تنفيذ الإجراء الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportSelected = async () => {
    setNotice('');
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/proxies/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تصدير بيانات البروكسيات (يتطلب صلاحية export_proxy_credentials).');
      const blob = new Blob([data.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename || 'proxies.txt';
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`تم تصدير ${data.count} بروكسي إلى ملف ${data.filename}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تصدير الملف.');
    } finally {
      setBusy(false);
    }
  };

  const openDeleteModal = (px: ProxyNode) => {
    setDeleteTarget(px);
    setDeleteMode(px.assignedAccountCount > 0 ? 'failover' : 'mark_dead');
    setConfirmDirectDelete(false);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const qs = new URLSearchParams({ mode: deleteMode });
      if (deleteMode === 'direct' && confirmDirectDelete) qs.set('confirmDirect', 'true');
      const res = await apiFetch(`/api/proxies/${encodeURIComponent(deleteTarget.id)}?${qs.toString()}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حذف البروكسي.');
      setDeleteTarget(null);
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      await onRefreshState();
      setNotice(
        `تم حذف البروكسي.` +
          (data.failedOverAccounts ? ` تم تحويل ${data.failedOverAccounts} حساب لبديل سليم.` : '') +
          (data.markedDeadAccounts ? ` تم تعليق ${data.markedDeadAccounts} حساب (Proxy Dead).` : '') +
          (data.affectedApiKeys ? ` تم فك ربط ${data.affectedApiKeys} مفتاح API.` : '')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف البروكسي.');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelectAllPage = () => {
    const pageIds = pagedProxies.map((p) => p.id);
    const allSelected = pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const deleteTargetAccounts = useMemo(
    () => (deleteTarget ? accounts.filter((a) => a.proxyId === deleteTarget.id) : []),
    [deleteTarget, accounts]
  );
  const deleteTargetKeys = useMemo(
    () => (deleteTarget ? apiKeys.filter((k) => k.boundProxyId === deleteTarget.id) : []),
    [deleteTarget, apiKeys]
  );
  const linkedAccountsForModal = useMemo(
    () => (accountsModalProxy ? accounts.filter((a) => a.proxyId === accountsModalProxy.id) : []),
    [accountsModalProxy, accounts]
  );

  return (
    <div className="space-y-4">
      {/* Encryption warning banner */}
      {!encryptionKeyConfigured && (
        <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            <span className="font-bold">تنبيه أمان التخزين: </span>
            مفتاح التشفير <span className="font-mono-tabular font-semibold">OMNI_ENCRYPTION_KEY</span> غير مفعّل في بيئة الخادم حالياً؛ تُحفظ كلمات مرور البروكسيات ومفاتيح Secret بدون تشفير إضافي داخل قاعدة البيانات. يُوصى بتفعيله قبل التشغيل الإنتاجي.
          </div>
        </div>
      )}

      {/* KPI Ribbon */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'إجمالي البروكسيات', value: kpis.total, tone: 'text-slate-900', filter: 'all' },
          { label: 'متصلة وسليمة', value: kpis.online, tone: 'text-emerald-700', filter: 'online' },
          { label: 'ساقطة', value: kpis.dead, tone: 'text-rose-700', filter: 'dead' },
          { label: 'محجورة / معطلة', value: kpis.quarantined, tone: 'text-amber-700', filter: 'quarantined' },
          { label: 'تغطية الحسابات', value: `${kpis.coveragePct}%`, tone: kpis.coveragePct >= 90 ? 'text-emerald-700' : 'text-amber-700', filter: null },
          { label: 'حسابات بلا بروكسي', value: kpis.exposedAccounts, tone: kpis.exposedAccounts > 0 ? 'text-rose-700' : 'text-emerald-700', filter: null },
        ].map((card) => (
          <button
            key={card.label}
            type="button"
            disabled={!card.filter}
            onClick={() => {
              if (card.filter) {
                setFilterStatus(card.filter);
                setPage(1);
              }
            }}
            className="p-3 rounded-xl bg-white border border-slate-200 text-start hover:border-slate-300 disabled:hover:border-slate-200 transition-colors"
          >
            <div className="text-[11px] text-slate-500">{card.label}</div>
            <div className={`text-lg font-bold font-mono-tabular mt-0.5 ${card.tone}`}>{card.value}</div>
          </button>
        ))}
      </div>

      {/* Add Single Proxy */}
      <form onSubmit={handleCreateProxy} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              إضافة وفحص بروكسي فعلي{' '}
              <span dir="ltr" className="inline-block">(SOCKS5 / HTTP / MTProto)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">يُختبر التوجيه الفعلي نحو مراكز بيانات تيليغرام (DC2) مع منع التكرار وعزل البروكسيات الفاشلة تلقائياً.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || kpis.dead === 0}
              onClick={() => runBulkAction('delete_unused_dead')}
              className="min-h-[38px] px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-xs font-medium text-rose-700"
            >
              تنظيف الساقط غير المستخدم
            </button>
            <button
              type="button"
              disabled={busy || proxies.length === 0}
              onClick={() => handleCheckAll()}
              className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>فحص الكل</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <select
            aria-label="بروتوكول البروكسي"
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as 'SOCKS5' | 'HTTP' | 'MTProto')}
            className="lg:col-span-3 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="SOCKS5">SOCKS5 (موصى به)</option>
            <option value="MTProto">MTProto</option>
            <option value="HTTP">HTTP (فحص فقط)</option>
          </select>
          <input
            type="text"
            dir="ltr"
            aria-label="عنوان الخادم Host"
            placeholder="Host / IP (مثال: 198.51.100.10)"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            className="lg:col-span-4 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-right"
          />
          <input
            type="number"
            aria-label="المنفذ Port"
            placeholder="1080"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            className="lg:col-span-2 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
          <input
            type="text"
            aria-label="الدولة"
            placeholder="الدولة (SA / DE)"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="lg:col-span-3 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
          />
          {protocol === 'MTProto' ? (
            <input
              type="text"
              dir="ltr"
              aria-label="مفتاح MTProto Secret"
              placeholder="32 hex أو dd... أو ee..."
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              className="sm:col-span-2 lg:col-span-9 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-right"
            />
          ) : (
            <>
              <input
                type="text"
                dir="ltr"
                aria-label="اسم المستخدم (اختياري)"
                placeholder="Username (اختياري)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="lg:col-span-5 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-right"
              />
              <input
                type="password"
                dir="ltr"
                aria-label="كلمة المرور (اختياري)"
                placeholder="Password (اختياري)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="lg:col-span-4 min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-right"
              />
            </>
          )}
          <button
            type="submit"
            disabled={busy}
            className="sm:col-span-2 lg:col-span-3 min-h-[42px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{busy ? 'جاري الفحص...' : 'إضافة وفحص'}</span>
          </button>
        </div>

        {/* Optional metadata row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <select
            aria-label="تصنيف نوع البروكسي"
            value={newProxyType}
            onChange={(e) => setNewProxyType(e.target.value as 'residential' | 'mobile' | 'isp' | 'datacenter')}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-slate-50"
          >
            <option value="datacenter">نوع: مركز بيانات (Datacenter)</option>
            <option value="residential">نوع: سكني (Residential)</option>
            <option value="mobile">نوع: جوال (Mobile)</option>
            <option value="isp">نوع: ISP ثابت</option>
          </select>
          <select
            aria-label="تعيين إلى مجمع"
            value={newPoolId}
            onChange={(e) => setNewPoolId(e.target.value)}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-slate-50"
          >
            <option value="">المجمع: غير محدد</option>
            {pools.map((p) => (
              <option key={p.id} value={p.id}>المجمع: {p.name}</option>
            ))}
          </select>
          <select
            aria-label="تعيين إلى مزود"
            value={newProviderId}
            onChange={(e) => setNewProviderId(e.target.value)}
            className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-slate-50"
          >
            <option value="">المزود: غير محدد</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>المزود: {p.name}</option>
            ))}
          </select>
        </div>

        {protocol === 'HTTP' && (
          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>تنبيه مهم: بروتوكول HTTP لا يعمل مباشرة مع جلسات MTProto الخاصة بتيليغرام. استخدمه للفحص فقط أو اختر SOCKS5 / MTProto للربط بالحسابات.</span>
          </div>
        )}
        {notice && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium flex items-center gap-2"><CheckCircle2 className="w-4 h-4 shrink-0" /><span>{notice}</span></div>}
        {error && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-center gap-2"><ShieldAlert className="w-4 h-4 shrink-0" /><span>{error}</span></div>}
      </form>

      {/* Bulk Proxy Importer */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">استيراد وفحص جماعي (حتى 200 بروكسي في الدفعة)</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="البروتوكول الافتراضي للاستيراد"
              value={bulkProtocol}
              onChange={(e) => setBulkProtocol(e.target.value as 'SOCKS5' | 'HTTP' | 'MTProto')}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="SOCKS5">SOCKS5</option>
              <option value="HTTP">HTTP</option>
              <option value="MTProto">MTProto</option>
            </select>
            <select
              aria-label="المجمع المستهدف للاستيراد"
              value={bulkPoolId}
              onChange={(e) => setBulkPoolId(e.target.value)}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">بدون مجمع</option>
              {pools.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select
              aria-label="المزود المستهدف للاستيراد"
              value={bulkProviderId}
              onChange={(e) => setBulkProviderId(e.target.value)}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">بدون مزود</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed flex flex-wrap items-center gap-1.5">
          <span>يدعم:</span>
          <code dir="ltr" className="font-mono-tabular bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[11px] text-slate-800">host:port</code>
          <code dir="ltr" className="font-mono-tabular bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[11px] text-slate-800">host:port:user:pass</code>
          <span>(يحفظ النقطتين داخل كلمة المرور)،</span>
          <code dir="ltr" className="font-mono-tabular bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[11px] text-slate-800">socks5://user:pass@host:port</code>
          <span>وروابط</span>
          <code dir="ltr" className="font-mono-tabular bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[11px] text-slate-800">https://t.me/proxy?server=...&amp;port=...&amp;secret=...</code>
        </p>
        <textarea
          rows={3}
          dir="ltr"
          aria-label="قائمة البروكسيات للاستيراد الجماعي"
          placeholder={'socks5://user:pass@1.2.3.4:1080\nhttps://t.me/proxy?server=1.2.3.4&port=443&secret=dd00000000000000000000000000000000'}
          value={bulkText}
          onChange={(e) => setBulkText(e.target.value)}
          className="w-full p-3 rounded-lg border border-slate-300 text-xs font-mono-tabular text-left"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={bulkUpdateExisting} onChange={(e) => setBulkUpdateExisting(e.target.checked)} />
              <span>تحديث السجلات المكررة بدلاً من تجاوزها</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={bulkSkipProbe} onChange={(e) => setBulkSkipProbe(e.target.checked)} />
              <span>حفظ فوري كاحتياطي بدون فحص مسبق</span>
            </label>
          </div>
          <button
            type="button"
            disabled={busy || !bulkText.trim()}
            onClick={handleBulkImport}
            className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {busy ? 'جاري المعالجة...' : 'استيراد القائمة الجماعية'}
          </button>
        </div>
      </div>

      {/* Filter / Search / Sort Bar + Bulk Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="بحث في البروكسيات"
              placeholder="بحث بالعنوان، الدولة، الوسم، IP الخروج، المجمع..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-[40px] ps-9 pe-3 rounded-lg border border-slate-300"
            />
          </div>
          <select
            aria-label="تصفية حسب البروتوكول"
            value={filterProtocol}
            onChange={(e) => {
              setFilterProtocol(e.target.value);
              setPage(1);
            }}
            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">كل البروتوكولات</option>
            <option value="SOCKS5">SOCKS5</option>
            <option value="MTProto">MTProto</option>
            <option value="HTTP">HTTP</option>
          </select>
          <select
            aria-label="تصفية حسب الحالة"
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              setPage(1);
            }}
            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">كل الحالات</option>
            <option value="online">متصل</option>
            <option value="standby">احتياطي</option>
            <option value="dead">ساقط</option>
            <option value="quarantined">محجور</option>
            <option value="disabled">معطّل</option>
            <option value="expiring">قريب الانتهاء (7 أيام)</option>
          </select>
          <select
            aria-label="ترتيب البروكسيات"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'default' | 'latency' | 'accounts' | 'country')}
            className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 bg-white"
          >
            <option value="default">الترتيب: الأحدث</option>
            <option value="latency">الكمون (الأسرع أولاً)</option>
            <option value="accounts">الحسابات المربوطة</option>
            <option value="country">الدولة</option>
          </select>
        </div>

        {pools.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setFilterPool('all');
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md border ${filterPool === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              كل المجمعات
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterPool('__none__');
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-md border ${filterPool === '__none__' ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              غير مصنف
            </button>
            {pools.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setFilterPool(p.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md border ${filterPool === p.id ? 'bg-sky-600 text-white border-sky-600' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}

        {/* Bulk action toolbar when items selected */}
        {selectedIds.length > 0 && (
          <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-sky-900">محدد: {selectedIds.length} بروكسي</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCheckAll(selectedIds)}
                className="min-h-[34px] px-2.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-slate-800"
              >
                فحص المحدد
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkAction('clear_quarantine')}
                className="min-h-[34px] px-2.5 rounded-md bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-700"
              >
                رفع الحجر
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkAction('quarantine')}
                className="min-h-[34px] px-2.5 rounded-md bg-white border border-amber-300 hover:bg-amber-50 text-amber-700"
              >
                حجر
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkAction('disable')}
                className="min-h-[34px] px-2.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-slate-700"
              >
                تعطيل
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runBulkAction('enable')}
                className="min-h-[34px] px-2.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-slate-700"
              >
                تفعيل
              </button>
              {pools.length > 0 && (
                <select
                  aria-label="نقل المحدد إلى مجمع"
                  value={bulkActionPool}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBulkActionPool('');
                    if (val) void runBulkAction('assign_pool', { poolId: val === '__clear__' ? null : val });
                  }}
                  className="min-h-[34px] px-2 rounded-md border border-slate-300 bg-white"
                >
                  <option value="">نقل لمجمع...</option>
                  <option value="__clear__">إزالة من المجمع</option>
                  {pools.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              {providers.length > 0 && (
                <select
                  aria-label="نقل المحدد إلى مزود"
                  value={bulkActionProvider}
                  onChange={(e) => {
                    const val = e.target.value;
                    setBulkActionProvider('');
                    if (val) void runBulkAction('assign_provider', { providerId: val === '__clear__' ? null : val });
                  }}
                  className="min-h-[34px] px-2 rounded-md border border-slate-300 bg-white"
                >
                  <option value="">نقل لمزود...</option>
                  <option value="__clear__">إزالة المزود</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleExportSelected}
                className="min-h-[34px] px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="min-h-[34px] px-2 rounded-md text-slate-600 hover:bg-slate-200"
              >
                إلغاء التحديد
              </button>
            </div>
          </div>
        )}

        {/* Table Header / Rows */}
        {pagedProxies.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            {proxies.length === 0
              ? 'لا توجد بروكسيات مضافة حتى الآن — ابدأ بإضافة بروكسي SOCKS5 أو MTProto أعلاه.'
              : 'لا توجد بروكسيات مطابقة لمرشّحات البحث الحالية.'}
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-3 w-10">
                    <input
                      type="checkbox"
                      aria-label="تحديد كل البروكسيات في الصفحة"
                      checked={pagedProxies.length > 0 && pagedProxies.every((p) => selectedIds.includes(p.id))}
                      onChange={toggleSelectAllPage}
                    />
                  </th>
                  <th className="p-3 font-semibold text-start">البروكسي والمصادقة</th>
                  <th className="p-3 font-semibold text-start">الموقع والتصنيف</th>
                  <th className="p-3 font-semibold text-start">الحالة والكمون</th>
                  <th className="p-3 font-semibold text-start">الحسابات</th>
                  <th className="p-3 font-semibold text-start">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pagedProxies.map((px) => {
                  const expired = isExpiredDate(px.expiresAt);
                  const expiringSoon = !expired && isExpiringWithinDays(px.expiresAt, 7);
                  return (
                    <tr key={px.id} className={`hover:bg-slate-50/70 ${px.disabled ? 'opacity-60' : ''}`}>
                      <td className="p-3">
                        <input
                          type="checkbox"
                          aria-label={`تحديد ${px.host}:${px.port}`}
                          checked={selectedIds.includes(px.id)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds((prev) => [...prev, px.id]);
                            else setSelectedIds((prev) => prev.filter((id) => id !== px.id));
                          }}
                        />
                      </td>
                      <td className="p-3">
                        <div className="font-mono-tabular font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{px.protocol}://{px.host}:{px.port}</span>
                          {px.hasAuth && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              <Lock className="w-2.5 h-2.5" />
                              {px.usernameMasked || 'Auth'}
                            </span>
                          )}
                          {px.secret && (
                            <span className="text-[10px] font-medium text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
                              Secret ✓
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                          {px.exitIp && <span className="font-mono-tabular">IP الخروج: {px.exitIp}</span>}
                          {px.lastCheckedAt && (
                            <span>آخر فحص: {new Date(px.lastCheckedAt).toLocaleString('ar-SA-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' })}</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="text-slate-900 font-medium">{px.country || 'خارجي'}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px]">
                          {px.proxyType && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                              {PROXY_TYPE_LABELS[px.proxyType] || px.proxyType}
                            </span>
                          )}
                          {px.poolId && poolNameMap.get(px.poolId) && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
                              {poolNameMap.get(px.poolId)}
                            </span>
                          )}
                          {px.providerId && providerNameMap.get(px.providerId) && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {providerNameMap.get(px.providerId)}
                            </span>
                          )}
                          {px.tags?.map((t) => (
                            <span key={t} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">#{t}</span>
                          ))}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-semibold px-2 py-0.5 rounded border text-[11px] ${
                              px.status === 'online'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : px.status === 'standby'
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {px.status === 'online' ? 'متصل' : px.status === 'standby' ? 'احتياطي' : 'ساقط'}
                          </span>
                          <span className="font-mono-tabular text-slate-600">
                            {px.status === 'dead' ? '—' : `${px.latencyMs}ms`}
                          </span>
                          {px.telegramOk === true && (
                            <span title="وصول مؤكد إلى DC تيليغرام" className="text-emerald-600">
                              <ShieldCheck className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px]">
                          {px.quarantineReason && (
                            <span className="text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded" title={px.quarantineReason}>
                              محجور: {px.quarantineReason.slice(0, 28)}
                            </span>
                          )}
                          {px.disabled && (
                            <span className="text-slate-700 bg-slate-200 px-1.5 py-0.5 rounded">معطّل</span>
                          )}
                          {expired && (
                            <span className="text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">منتهي</span>
                          )}
                          {expiringSoon && (
                            <span className="text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">قريب الانتهاء</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => setAccountsModalProxy(px)}
                          className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-slate-800 hover:text-sky-700"
                        >
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          <span>{px.assignedAccountCount}</span>
                        </button>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={checkingId === px.id}
                            onClick={() => handleSingleCheck(px)}
                            aria-label={`فحص ${px.host}`}
                            title="إعادة فحص الآن"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-600 hover:text-sky-700 hover:bg-sky-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${checkingId === px.id ? 'animate-spin' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProxy(px)}
                            aria-label={`تعديل ${px.host}`}
                            title="تعديل البيانات والإعدادات"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteModal(px)}
                            aria-label={`حذف بروكسي ${px.host}`}
                            title="حذف"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
            <span>
              عرض {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredProxies.length)} من {filteredProxies.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 disabled:opacity-50"
              >
                السابق
              </button>
              <span className="font-mono-tabular px-2">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[34px] px-3 rounded-lg border border-slate-300 disabled:opacity-50"
              >
                التالي
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Edit Drawer */}
      <ProxyEditDrawer
        proxy={editingProxy}
        pools={pools}
        providers={providers}
        onClose={() => setEditingProxy(null)}
        onSaved={async (msg) => {
          await onRefreshState();
          setNotice(msg);
        }}
      />

      {/* Bound Accounts Modal */}
      {accountsModalProxy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40" role="dialog" aria-modal="true">
          <div className="bg-white rounded-xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                الحسابات المربوطة بـ <span className="font-mono-tabular">{accountsModalProxy.host}:{accountsModalProxy.port}</span>
              </h3>
              <button type="button" onClick={() => setAccountsModalProxy(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            {linkedAccountsForModal.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد حسابات مربوطة بهذا البروكسي حالياً.</p>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                {linkedAccountsForModal.map((a) => (
                  <li key={a.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">{a.displayName}</div>
                      <div className="font-mono-tabular text-slate-500">{a.phone}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">{a.state}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Safe Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40" role="dialog" aria-modal="true">
          <div className="bg-white rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-rose-700">تأكيد حذف البروكسي</h3>
                <p className="font-mono-tabular text-slate-600 mt-0.5">{deleteTarget.protocol}://{deleteTarget.host}:{deleteTarget.port}</p>
              </div>
              <button type="button" onClick={() => setDeleteTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            {(deleteTargetAccounts.length > 0 || deleteTargetKeys.length > 0) ? (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  يوجد <strong className="font-mono-tabular">{deleteTargetAccounts.length}</strong> حساب
                  {deleteTargetKeys.length > 0 && <> و <strong className="font-mono-tabular">{deleteTargetKeys.length}</strong> مفتاح API</>} مربوط بهذا البروكسي. اختر كيفية التعامل مع الحسابات:
                </div>
                <div className="space-y-2">
                  <label className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                    <input type="radio" name="deleteMode" checked={deleteMode === 'failover'} onChange={() => setDeleteMode('failover')} className="mt-0.5" />
                    <div>
                      <div className="font-semibold text-slate-900">تحويل تلقائي إلى بروكسي بديل سليم (موصى به)</div>
                      <div className="text-slate-500">يُربط كل حساب بأقل بروكسي مؤهل حِملاً؛ إن لم يوجد بديل يُعلّق الحساب كـ Proxy Dead.</div>
                    </div>
                  </label>
                  <label className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer">
                    <input type="radio" name="deleteMode" checked={deleteMode === 'mark_dead'} onChange={() => setDeleteMode('mark_dead')} className="mt-0.5" />
                    <div>
                      <div className="font-semibold text-slate-900">تعليق الحسابات (Proxy Dead) ومنع الاتصال المباشر</div>
                      <div className="text-slate-500">يحمي عنوان IP الحقيقي للخادم حتى تعيّن بروكسي جديد يدوياً.</div>
                    </div>
                  </label>
                  <label className="flex items-start gap-2 p-2.5 rounded-lg border border-rose-200 bg-rose-50/40 cursor-pointer">
                    <input type="radio" name="deleteMode" checked={deleteMode === 'direct'} onChange={() => setDeleteMode('direct')} className="mt-0.5" />
                    <div>
                      <div className="font-semibold text-rose-800">فصل للاتصال المباشر (متاح للمالك/المدير فقط)</div>
                      <div className="text-rose-700">سيُكشف عنوان IP الخادم عند تشغيل الحسابات!</div>
                    </div>
                  </label>
                  {deleteMode === 'direct' && (
                    <label className="flex items-center gap-2 text-rose-800 font-medium px-2 cursor-pointer">
                      <input type="checkbox" checked={confirmDirectDelete} onChange={(e) => setConfirmDirectDelete(e.target.checked)} />
                      <span>أؤكد وعيي بالمخاطر وأوافق على فصل الحسابات للاتصال المباشر.</span>
                    </label>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-slate-600">هذا البروكسي غير مرتبط بأي حساب أو مفتاح API. هل تريد حذفه نهائياً مع سجل فحصه؟</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[38px] px-4 rounded-lg border border-slate-300 text-slate-700 font-medium"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy || (deleteMode === 'direct' && deleteTargetAccounts.length > 0 && !confirmDirectDelete)}
                onClick={confirmDelete}
                className="min-h-[38px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'جاري الحذف...' : 'تأكيد الحذف'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
