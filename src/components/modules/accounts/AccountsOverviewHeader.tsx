import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  computeOverviewCounters,
  type OverviewCounterFilter,
} from '../../../engine/accountVaultLogic';
import type { AccountSecurityAlert, TelegramAccount } from '../../../types/omni';

interface AccountsOverviewHeaderProps {
  accounts: TelegramAccount[];
  alerts: AccountSecurityAlert[];
  activeCounterFilter: OverviewCounterFilter;
  onSelectCounterFilter: (filter: OverviewCounterFilter) => void;
  onOpenImportModal: (mode: 'phone' | 'qr' | 'session' | 'batch') => void;
  onAuditUnknownSessions: () => Promise<void>;
  onRefreshState: () => Promise<void>;
  auditBusy?: boolean;
}

const COUNTER_TILES: Array<{
  id: OverviewCounterFilter;
  label: string;
  accentText: string;
  activeBorder: string;
}> = [
  { id: 'active', label: 'نشط', accentText: 'text-emerald-700', activeBorder: 'border-emerald-600 bg-emerald-50/60' },
  { id: 'running', label: 'قيد التنفيذ', accentText: 'text-sky-700', activeBorder: 'border-sky-600 bg-sky-50/60' },
  { id: 'warming', label: 'قيد التسخين', accentText: 'text-indigo-700', activeBorder: 'border-indigo-600 bg-indigo-50/60' },
  { id: 'quarantined', label: 'في الحجر', accentText: 'text-orange-700', activeBorder: 'border-orange-600 bg-orange-50/60' },
  { id: 'spam_restricted', label: 'تقييد الرسائل المزعجة', accentText: 'text-amber-700', activeBorder: 'border-amber-600 bg-amber-50/60' },
  { id: 'frozen', label: 'مجمد', accentText: 'text-slate-700', activeBorder: 'border-slate-700 bg-slate-100' },
  { id: 'invalid', label: 'غير صالح', accentText: 'text-rose-700', activeBorder: 'border-rose-600 bg-rose-50/60' },
  { id: 'needs_reauth', label: 'يحتاج إعادة توثيق', accentText: 'text-rose-800', activeBorder: 'border-rose-700 bg-rose-50/60' },
];

export const AccountsOverviewHeader: React.FC<AccountsOverviewHeaderProps> = ({
  accounts,
  alerts,
  activeCounterFilter,
  onSelectCounterFilter,
  onOpenImportModal,
  onAuditUnknownSessions,
  onRefreshState,
  auditBusy,
}) => {
  const [alertBusyId, setAlertBusyId] = useState<string | null>(null);
  const [alertError, setAlertError] = useState('');
  const [showAllAlerts, setShowAllAlerts] = useState(false);

  const counters = computeOverviewCounters(accounts);
  const openAlerts = alerts.filter((a) => a.status === 'open');
  const droppedCount = accounts.filter(
    (a) => a.state === 'Session Revoked' || a.state === 'Banned' || a.state === 'Proxy Dead'
  ).length;
  const tempLockedCount = accounts.filter(
    (a) => a.state === 'FloodWait' || a.state === 'PeerFlood' || a.state === 'Quarantined'
  ).length;

  const handleResolveAlert = async (
    alert: AccountSecurityAlert,
    action: 'confirm' | 'terminate' | 'dismiss'
  ) => {
    setAlertBusyId(alert.id);
    setAlertError('');
    try {
      const res = await apiFetch(`/api/accounts-hub/alerts/${alert.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          accountId: alert.accountId,
          sessionHash: alert.sessionHash,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر معالجة التنبيه.');
      await onRefreshState();
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : 'تعذر معالجة التنبيه.');
    } finally {
      setAlertBusyId(null);
    }
  };

  return (
    <section className="space-y-4">
      {/* Quick Import & Summary Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">مركز إدارة الحسابات</h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>
                الإجمالي: <strong className="font-mono-tabular text-slate-900">{counters.total}</strong>
              </span>
              <span>
                الحسابات المميزة (Premium):{' '}
                <strong className="font-mono-tabular text-sky-700">{counters.premiumCount}</strong>
              </span>
              <span>
                متوسط العمر:{' '}
                <strong className="font-mono-tabular text-slate-900">{counters.avgAgeDays} يوم</strong>
              </span>
              <span>
                متوسط درجة المخاطرة:{' '}
                <strong
                  className={`font-mono-tabular ${
                    counters.avgRiskScore >= 50
                      ? 'text-rose-700'
                      : counters.avgRiskScore >= 30
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {counters.avgRiskScore}/100
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenImportModal('phone')}
              className="min-h-[42px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-4 h-4" />
              <span>دخول بالهاتف</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenImportModal('qr')}
              className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4 text-sky-700" />
              <span>دخول عبر QR</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenImportModal('session')}
              className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <KeyRound className="w-4 h-4 text-slate-600" />
              <span>استيراد جلسة نصية</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenImportModal('batch')}
              className="min-h-[42px] px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>استيراد جماعي CSV/JSON</span>
            </button>
          </div>
        </div>

        {/* 8 Clickable Status Counter Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 pt-1">
          {COUNTER_TILES.map((tile) => {
            const count = counters[tile.id as keyof typeof counters] as number;
            const isActive = activeCounterFilter === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectCounterFilter(isActive ? 'all' : tile.id)}
                className={`text-right p-3 rounded-lg border transition-colors min-h-[72px] flex flex-col justify-between ${
                  isActive
                    ? tile.activeBorder
                    : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                <span className="text-[11px] font-medium text-slate-600 leading-tight">{tile.label}</span>
                <span className={`text-xl font-bold font-mono-tabular ${tile.accentText}`}>{count}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-500">
          تُحتسب البطاقات من الحسابات غير المؤرشفة، وقد يتقاطع حساب واحد بين أكثر من بطاقة (مثل «نشط» و«يحتاج إعادة توثيق» عند وجود جلسات غريبة).
        </p>

        {activeCounterFilter !== 'all' && (
          <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <span className="text-slate-700">
              الفلتر السريع النشط:{' '}
              <strong>{COUNTER_TILES.find((t) => t.id === activeCounterFilter)?.label}</strong>
            </span>
            <button
              type="button"
              onClick={() => onSelectCounterFilter('all')}
              className="text-sky-700 hover:text-sky-900 font-semibold"
            >
              عرض جميع الحسابات
            </button>
          </div>
        )}
      </div>

      {/* Security & Operational Alerts Strip */}
      {(openAlerts.length > 0 || droppedCount > 0 || tempLockedCount > 0) && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="font-semibold">شريط التنبيهات الفورية:</span>
              <span>
                حسابات سقطت / متوقفة: <strong className="font-mono-tabular">{droppedCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                جلسات غريبة مفتوحة: <strong className="font-mono-tabular">{openAlerts.length}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                تقييد مؤقت / حجر: <strong className="font-mono-tabular">{tempLockedCount}</strong>
              </span>
            </div>
            <button
              type="button"
              disabled={auditBusy}
              onClick={onAuditUnknownSessions}
              className="min-h-[36px] px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/60 text-xs font-semibold text-amber-900 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditBusy ? 'animate-spin' : ''}`} />
              <span>{auditBusy ? 'جاري التدقيق...' : 'فحص الجلسات المجهولة الآن'}</span>
            </button>
          </div>

          {alertError && (
            <div className="text-xs text-rose-700 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{alertError}</span>
            </div>
          )}

          {openAlerts.length > 0 && (
            <div className="divide-y divide-amber-200/80 bg-white rounded-lg border border-amber-200">
              {(showAllAlerts ? openAlerts : openAlerts.slice(0, 5)).map((alert) => (
                <div
                  key={alert.id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900">
                      {alert.title}{' '}
                      <span className="font-mono-tabular text-slate-500" dir="ltr">
                        ({alert.accountPhone})
                      </span>
                    </div>
                    <p className="text-slate-600 truncate">{alert.details}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={alertBusyId === alert.id}
                      onClick={() => handleResolveAlert(alert, 'confirm')}
                      className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span>تأكيد الملكية</span>
                    </button>
                    {alert.sessionHash && (
                      <button
                        type="button"
                        disabled={alertBusyId === alert.id}
                        onClick={() => handleResolveAlert(alert, 'terminate')}
                        className="min-h-[34px] px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>إنهاء الجلسة</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={alertBusyId === alert.id}
                      onClick={() => handleResolveAlert(alert, 'dismiss')}
                      className="min-h-[34px] px-2.5 rounded-md text-slate-500 hover:bg-slate-100"
                    >
                      تجاهل
                    </button>
                  </div>
                </div>
              ))}
              {openAlerts.length > 5 && (
                <div className="p-2.5 flex items-center justify-between text-xs bg-amber-50/40 text-amber-900">
                  <span>
                    {showAllAlerts
                      ? `يتم عرض جميع التنبيهات (${openAlerts.length})`
                      : `يتم عرض أول 5 من أصل ${openAlerts.length} تنبيه`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllAlerts((v) => !v)}
                    className="font-semibold text-amber-900 hover:underline"
                  >
                    {showAllAlerts ? 'طي القائمة' : `عرض الكل (${openAlerts.length})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
