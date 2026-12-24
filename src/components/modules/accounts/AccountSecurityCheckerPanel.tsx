import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Download,
  KeyRound,
  Layers,
  Link2,
  MessageCircleWarning,
  Phone,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ACCOUNT_ROLES_META,
  classifySpamBotRestriction,
  DEFAULT_ROLE_ELIGIBILITY_MATRIX,
  ELIGIBILITY_MODULE_LABELS,
  getHealthTier,
} from '../../../engine/accountVaultLogic';
import { sanitizeCsvCell } from '../../../engine/omniLogic';
import { apiFetch, buildEventsUrl } from '../../../lib/apiClient';
import type {
  AccountCheckReportEntry,
  AccountPool,
  AccountRole,
  ProxyNode,
  RoleEligibilityMatrix,
  TelegramAccount,
} from '../../../types/omni';

interface AccountSecurityCheckerPanelProps {
  accounts: TelegramAccount[];
  pools: AccountPool[];
  proxies?: ProxyNode[];
  roleMatrix: RoleEligibilityMatrix;
  selectedIds: string[];
  onRefreshState: () => Promise<void>;
}

export const AccountSecurityCheckerPanel: React.FC<AccountSecurityCheckerPanelProps> = ({
  accounts,
  pools,
  proxies = [],
  roleMatrix,
  selectedIds,
  onRefreshState,
}) => {
  const [section, setSection] = useState<'checker' | 'security' | 'pools_roles'>('checker');
  const [scheduledStatus, setScheduledStatus] = useState<{
    lastScheduledCheckAt: string | null;
    lastScheduledAuditAt: string | null;
    autoCheckIntervalMinutes: number;
    autoAuditUnknownSessionsHours: number;
  } | null>(null);

  // Unified Checker State
  const [scope, setScope] = useState<'selected' | 'pool' | 'all_active'>('all_active');
  const [checkerPoolId, setCheckerPoolId] = useState(pools[0]?.id ?? '');
  const [includePremium, setIncludePremium] = useState(true);
  const [includeChatsCount, setIncludeChatsCount] = useState(true);
  const [includeChannelsCount, setIncludeChannelsCount] = useState(true);
  const [include2fa, setInclude2fa] = useState(true);
  const [checkResults, setCheckResults] = useState<AccountCheckReportEntry[]>([]);
  const [historyReports, setHistoryReports] = useState<
    Array<{ id: string; scope: string; totalChecked: number; createdAt: string }>
  >([]);

  // Links & Phones Checker
  const [helperAccountId, setHelperAccountId] = useState(
    accounts.find((a) => a.hasConnectedSession)?.id ?? accounts[0]?.id ?? ''
  );
  const [linksText, setLinksText] = useState('');
  const [linksResult, setLinksResult] = useState<
    Array<{ link: string; valid: boolean; title?: string; kind?: string; error?: string }>
  >([]);
  const [phonesText, setPhonesText] = useState('');
  const [phonesResult, setPhonesResult] = useState<Array<{ phone: string; registered: boolean; username?: string }>>([]);

  // 2FA & Security Vault State
  const [secAccountId, setSecAccountId] = useState(accounts[0]?.id ?? '');
  const [twoFaMode, setTwoFaMode] = useState<'set' | 'change' | 'remove' | 'recovery_email'>('set');
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [pwdHint, setPwdHint] = useState('');
  const [recEmail, setRecEmail] = useState('');
  const [revealedPwd, setRevealedPwd] = useState('');

  // Pools, Tags & Role Matrix State
  const [poolName, setPoolName] = useState('');
  const [poolDesc, setPoolDesc] = useState('');
  const [poolTag, setPoolTag] = useState('');
  const [poolColor, setPoolColor] = useState('#0284c7');
  const [assignRole, setAssignRole] = useState<AccountRole>('worker');
  const [matrixDraft, setMatrixDraft] = useState<RoleEligibilityMatrix>(
    roleMatrix ?? DEFAULT_ROLE_ELIGIBILITY_MATRIX
  );

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // B1: Bulk 2FA Wizard & Status Filter
  const [onlyMissing2fa, setOnlyMissing2fa] = useState(false);
  const [bulk2faPwd, setBulk2faPwd] = useState('');
  const [bulk2faConfirmPwd, setBulk2faConfirmPwd] = useState('');
  const [bulk2faCurrPwd, setBulk2faCurrPwd] = useState('');
  const [bulk2faHint, setBulk2faHint] = useState('');
  const [bulk2faEmail, setBulk2faEmail] = useState('');
  const [bulk2faDelaySec, setBulk2faDelaySec] = useState(2);
  const [bulk2faAllowAllMissing, setBulk2faAllowAllMissing] = useState(false);
  const [confirmBulk2fa, setConfirmBulk2fa] = useState(false);
  const [bulk2faLogs, setBulk2faLogs] = useState<
    Array<{ accountId: string; phone: string; status: 'running' | 'ok' | 'error'; message?: string; warmingGuarded?: boolean }>
  >([]);

  // Inline confirms & editable SpamBot appeal
  const [confirmTerminateAccId, setConfirmTerminateAccId] = useState<string | null>(null);
  const [confirmDeletePoolId, setConfirmDeletePoolId] = useState<string | null>(null);
  const [appealTargetId, setAppealTargetId] = useState<string | null>(null);
  const [appealTextDraft, setAppealTextDraft] = useState(
    'Hello Telegram Support, my account was restricted mistakenly during ordinary communication. Kindly review and lift the restriction.'
  );

  // B2: Live Session Audit SSE Progress & Toast Alert
  const [auditProgress, setAuditProgress] = useState<{ scanned: number; total: number; flaggedAccounts: number } | null>(null);
  const [auditToast, setAuditToast] = useState('');

  useEffect(() => {
    setMatrixDraft(roleMatrix ?? DEFAULT_ROLE_ELIGIBILITY_MATRIX);
  }, [roleMatrix]);

  useEffect(() => {
    if (!secAccountId && accounts[0]?.id) setSecAccountId(accounts[0].id);
    if (!helperAccountId && accounts[0]?.id) setHelperAccountId(accounts[0].id);
  }, [accounts, secAccountId, helperAccountId]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch('/api/accounts-hub/scheduled-status');
        if (res.ok) {
          setScheduledStatus(await res.json());
        } else {
          const data = await res.json().catch(() => ({}));
          setErrorMsg(data.error || 'تعذر تحميل حالة الفحص المجدول.');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال لجلب حالة الفحص المجدول.');
      }
    })();
    if (section === 'checker') {
      void (async () => {
        try {
          const res = await apiFetch('/api/accounts-hub/checker/reports');
          if (res.ok) {
            const data = await res.json();
            setHistoryReports(data.reports ?? []);
          } else {
            const data = await res.json().catch(() => ({}));
            setErrorMsg(data.error || 'تعذر تحميل تقارير الفحص السابقة.');
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال لجلب تقارير الفحص السابقة.');
        }
      })();
    }
  }, [section]);

  // B1/B2: Listen to typed progress events on existing /api/events SSE stream
  useEffect(() => {
    if (section !== 'security') return;
    const es = new EventSource(buildEventsUrl());
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === 'session_audit_progress') {
          const scanned = Number(msg.scanned || 0);
          const total = Number(msg.total || 0);
          const flaggedAccounts = Number(msg.flaggedAccounts || 0);
          setAuditProgress(msg.done ? null : { scanned, total, flaggedAccounts });
        } else if (msg.type === 'session_audit_alert') {
          setAuditToast(`تنبيه فوري: تم رصد ${msg.suspiciousCount} جلسة مشبوهة على ${msg.phone}`);
        } else if (msg.type === 'bulk_2fa_progress') {
          const accountId = String(msg.accountId || '');
          const phone = String(msg.phone || accountId);
          const status = msg.status as 'running' | 'ok' | 'error';
          const message =
            status === 'ok'
              ? msg.warmingGuarded
                ? 'تم التفعيل (محمي بالتسخين — لم يُرقّى تلقائياً)'
                : `تم التفعيل (${msg.healthBefore ?? '?'}% → ${msg.healthAfter ?? '?'}%)`
              : status === 'error'
              ? String(msg.error || 'فشل')
              : 'جاري التنفيذ...';
          setBulk2faLogs((prev) => {
            const idx = prev.findIndex((p) => p.accountId === accountId);
            const entry = { accountId, phone, status, message, warmingGuarded: Boolean(msg.warmingGuarded) };
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = entry;
              return next;
            }
            return [entry, ...prev];
          });
        }
      } catch {
        // ignore malformed heartbeat
      }
    };
    es.onerror = () => {
      setAuditProgress(null);
    };
    return () => es.close();
  }, [section]);

  useEffect(() => {
    if (!revealedPwd) return;
    const timer = window.setTimeout(() => setRevealedPwd(''), 30000);
    return () => window.clearTimeout(timer);
  }, [revealedPwd]);

  const missing2faAccounts = accounts.filter((a) => !a.has2FA);
  const twoFaTableAccounts = onlyMissing2fa ? missing2faAccounts : accounts;
  const suspiciousFleetAccounts = accounts.filter((a) => (a.unknownSessionsCount ?? 0) > 0);
  const under70Accounts = accounts.filter(
    (a) => (a.healthScore ?? a.trustScore) < 70 && a.state !== 'Banned' && a.state !== 'Frozen'
  );

  const handleBulkWarmUnder70 = async () => {
    if (under70Accounts.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/bulk-operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: under70Accounts.map((a) => a.id), operation: 'start_warm' }),
      });
      if (!res.ok) throw new Error('تعذر إرسال الحسابات للتسخين الجماعي.');
      await onRefreshState();
      setNotice(`تم إرسال ${under70Accounts.length} حساب (<70%) إلى التسخين الجماعي.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التسخين الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSilentCheck = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const targetIds = scope === 'selected' && selectedIds.length > 0 ? selectedIds : undefined;
      const res = await apiFetch('/api/accounts/silent-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: targetIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ الفحص الصامت.');
      const checkedCount = Number(data.checkedCount ?? 0);
      const truncatedCount = Number(data.truncatedCount ?? 0);
      const okCount = Array.isArray(data.results)
        ? data.results.filter((r: { status?: string }) => r.status === 'active' || r.status === 'ok').length
        : 0;
      setNotice(
        `اكتمل الفحص الصامت لـ ${checkedCount} حساب (${okCount} سليم)${truncatedCount > 0 ? ` — تم تحديد الدفعة بحد أقصى 20 حساباً (متبقي ${truncatedCount}).` : '.'}`
      );
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل الفحص الصامت للحسابات.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulk2faWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0 && !bulk2faAllowAllMissing) {
      setErrorMsg('حدد حسابات من الجدول أو فعّل خيار «كل الحسابات بدون 2FA» صراحةً قبل التنفيذ.');
      return;
    }
    const targetIds = selectedIds.length > 0 ? selectedIds : missing2faAccounts.map((a) => a.id);
    if (targetIds.length === 0) {
      setErrorMsg('لا توجد حسابات محددة أو بدون 2FA للتنفيذ.');
      return;
    }
    if (bulk2faPwd.length < 8) {
      setErrorMsg('أدخل كلمة مرور 2FA جديدة لا تقل عن 8 أحرف.');
      return;
    }
    if (bulk2faPwd !== bulk2faConfirmPwd) {
      setErrorMsg('كلمتا المرور غير متطابقتين.');
      return;
    }
    if (!confirmBulk2fa) {
      setConfirmBulk2fa(true);
      return;
    }
    setConfirmBulk2fa(false);
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    setBulk2faLogs(
      targetIds.map((id) => {
        const acc = accounts.find((a) => a.id === id);
        return { accountId: id, phone: acc?.phone || id, status: 'running', message: 'في الانتظار...' };
      })
    );
    try {
      const res = await apiFetch('/api/accounts/bulk-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_2fa',
          accountIds: targetIds,
          newPassword: bulk2faPwd,
          currentPassword: bulk2faCurrPwd || undefined,
          hint: bulk2faHint || undefined,
          recoveryEmail: bulk2faEmail || undefined,
          delaySec: bulk2faDelaySec,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل معالج 2FA الجماعي.');
      await onRefreshState();
      setBulk2faPwd('');
      setBulk2faConfirmPwd('');
      setNotice(`اكتمل معالج 2FA: نجاح ${data.updatedCount ?? 0} من ${data.total ?? targetIds.length} حساب.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تنفيذ 2FA الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const handleTerminateAccountOthers = async (accountId: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${accountId}/sessions/terminate-others`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر إنهاء الجلسات الأخرى.');
      await onRefreshState();
      setNotice('تم إنهاء كافة الجلسات المشبوهة مع الحفاظ على جلسة هذه الأداة.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل إنهاء الجلسات.');
    } finally {
      setBusy(false);
    }
  };

  const deadProxyAccounts = accounts.filter((acc) => {
    if (acc.state === 'Proxy Dead') return true;
    if (!acc.proxyId || acc.residentialProxyMode) return false;
    const px = proxies.find((p) => p.id === acc.proxyId);
    return px?.status === 'dead';
  });

  const restrictedAppealCandidates = accounts.filter((acc) => {
    const cls = classifySpamBotRestriction(acc.spamBotSummary, acc.state, acc.unfreezeDate);
    return cls.category !== 'free' && cls.canAppeal;
  });

  const handleReplaceDeadProxiesBulk = async () => {
    if (deadProxyAccounts.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    let replaced = 0;
    try {
      for (const acc of deadProxyAccounts) {
        const res = await apiFetch(`/api/accounts-hub/accounts/${acc.id}/replace-dead-proxy`, {
          method: 'POST',
        });
        if (res.ok) replaced += 1;
      }
      await onRefreshState();
      setNotice(`تم استبدال البروكسي المعطوب لـ ${replaced} حساب تلقائياً بأقرب بروكسي سليم.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر استبدال البروكسي.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickSpamAppeal = async (accountId: string) => {
    const trimmed = appealTextDraft.trim();
    if (trimmed.length < 15) {
      setErrorMsg('أدخل نص التماس واضح (15 حرفاً على الأقل) قبل الإرسال.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts/${accountId}/spambot-appeal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appealText: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل إرسال الالتماس.');
      setAppealTargetId(null);
      await onRefreshState();
      setNotice(`تم إرسال التماس @SpamBot: ${data.reply ?? 'تم الإرسال'}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إرسال الالتماس.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunChecker = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/checker/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          accountIds: scope === 'selected' ? selectedIds : undefined,
          poolId: scope === 'pool' ? checkerPoolId : undefined,
          includePremium,
          includeChatsCount,
          includeChannelsCount,
          include2fa,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل الفاحص الموحد.');
      setCheckResults(data.results ?? []);
      await onRefreshState();
      const truncNote =
        typeof data.truncatedCount === 'number' && data.truncatedCount > 0
          ? ` (تم تخطي ${data.truncatedCount} حساب إضافي لتجاوز الحد الأقصى)`
          : '';
      setNotice(`اكتمل الفحص الموحد لـ ${data.totalChecked ?? 0} حساب وتم حفظ التقرير.${truncNote}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تشغيل الفاحص.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHistoryReport = async (reportId: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts-hub/checker/reports/${reportId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف التقرير.');
      setHistoryReports((prev) => prev.filter((r) => r.id !== reportId));
      setNotice('تم حذف تقرير الفحص.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حذف التقرير.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCheckCsv = () => {
    if (checkResults.length === 0) return;
    const lines = [
      'phone,displayName,resultStatus,authorized,isPremium,has2FA,chatsCount,channelsCount,spamSummary,checkedAt',
      ...checkResults.map((r) =>
        [
          sanitizeCsvCell(r.phone),
          sanitizeCsvCell(r.displayName),
          sanitizeCsvCell(r.resultStatus),
          r.authorized,
          r.isPremium ?? '',
          r.has2FA ?? '',
          r.chatsCount ?? '',
          r.channelsCount ?? '',
          sanitizeCsvCell(r.spamSummary || ''),
          sanitizeCsvCell(r.checkedAt),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `checker-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCheckLinks = async () => {
    const links = linksText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (links.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/checker/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: helperAccountId, links }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص الروابط.');
      setLinksResult(data.results ?? []);
      if (typeof data.truncatedCount === 'number' && data.truncatedCount > 0) {
        setNotice(`تم فحص أول دفعة فقط — تم تخطي ${data.truncatedCount} رابط إضافي.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل فحص الروابط.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckPhones = async () => {
    const phones = phonesText
      .split(/[\r\n,]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (phones.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/checker/phones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: helperAccountId, phones }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر فحص الأرقام.');
      setPhonesResult(data.results ?? []);
      if (data.cleanupFailed) {
        setNotice('تم الفحص لكن تعذر حذف بعض جهات الاتصال المؤقتة تلقائياً من الحساب — راجع جهات الاتصال.');
      }
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل فحص الأرقام.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secAccountId) return;
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${secAccountId}/2fa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: twoFaMode,
          currentPassword: currPwd || undefined,
          newPassword: newPwd || undefined,
          hint: pwdHint || undefined,
          recoveryEmail: recEmail || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل تحديث التحقق بخطوتين.');
      await onRefreshState();
      setCurrPwd('');
      setNewPwd('');
      setNotice('تم تحديث إعدادات 2FA في تيليغرام وحفظها مشفرة في الخزينة.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleReveal2fa = async () => {
    if (!secAccountId) return;
    setBusy(true);
    setErrorMsg('');
    setRevealedPwd('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${secAccountId}/2fa-secret`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر كشف كلمة المرور.');
      setRevealedPwd(data.password);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'مرفوض أمنياً.');
    } finally {
      setBusy(false);
    }
  };

  const handleAuditUnknown = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/audit-unknown-sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل تدقيق الجلسات.');
      await onRefreshState();
      setNotice(`تم تدقيق ${data.scanned ?? 0} حساب — تم رصد تنبيهات لدى ${data.flaggedAccounts ?? 0} حساب.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تدقيق الجلسات.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poolName.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/pools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: poolName.trim(),
          description: poolDesc.trim(),
          campaignTag: poolTag.trim(),
          color: poolColor,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل إنشاء المجمع.');
      await onRefreshState();
      setPoolName('');
      setPoolDesc('');
      setPoolTag('');
      setNotice(`تم إنشاء المجمع «${data.pool?.name ?? ''}».`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إنشاء المجمع.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePool = async (poolId: string) => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/pools/${poolId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف المجمع.');
      await onRefreshState();
      setNotice('تم حذف المجمع.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حذف المجمع.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSelectedRole = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : secAccountId ? [secAccountId] : [];
    if (ids.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: ids, role: assignRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تعيين الدور.');
      await onRefreshState();
      setNotice(`تم تعيين الدور لـ ${data.updatedCount ?? ids.length} حساب.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تعيين الدور.');
    } finally {
      setBusy(false);
    }
  };

  const toggleMatrixCell = (roleKey: AccountRole, moduleId: string) => {
    if (roleKey === 'reserve') return; // احتياطي دائماً مغلق لكل الوحدات
    const current = matrixDraft[roleKey] ?? [];
    const next = current.includes(moduleId)
      ? current.filter((m) => m !== moduleId)
      : [...current, moduleId];
    setMatrixDraft({ ...matrixDraft, [roleKey]: next });
  };

  const handleSaveMatrix = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/role-matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matrix: matrixDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ المصفوفة.');
      await onRefreshState();
      setNotice('تم حفظ مصفوفة أهلية الأدوار التشغيلية.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حفظ المصفوفة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit">
        {[
          { id: 'checker' as const, label: 'الفاحص الموحد والروابط والأرقام', icon: Activity },
          { id: 'security' as const, label: 'الأمان وخزينة 2FA وتدقيق الجلسات', icon: KeyRound },
          { id: 'pools_roles' as const, label: 'المجمعات والأدوار ومصفوفة الأهلية', icon: Layers },
        ].map((t) => {
          const Icon = t.icon;
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: Unified Checker + Links Checker + Phone Checker */}
      {section === 'checker' && (
        <div className="space-y-5">
          {/* B5: Health Tiers Summary Strip & One-Click <70% Bulk Warmup */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {([
                { label: 'ممتاز (90–100)', count: accounts.filter((a) => getHealthTier(a.healthScore ?? a.trustScore).key === 'excellent').length, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
                { label: 'جاهز (70–89)', count: accounts.filter((a) => getHealthTier(a.healthScore ?? a.trustScore).key === 'ready').length, cls: 'bg-sky-50 text-sky-700 border-sky-200' },
                { label: 'يحتاج تسخين (50–69)', count: accounts.filter((a) => getHealthTier(a.healthScore ?? a.trustScore).key === 'needs_warmup').length, cls: 'bg-amber-50 text-amber-800 border-amber-200' },
                { label: 'خطر مرتفع (<50)', count: accounts.filter((a) => getHealthTier(a.healthScore ?? a.trustScore).key === 'high_risk').length, cls: 'bg-rose-50 text-rose-700 border-rose-200' },
              ]).map((t) => (
                <span key={t.label} className={`px-2.5 py-1 rounded-lg border font-semibold ${t.cls}`}>
                  {t.label}: <span className="font-mono-tabular font-bold">{t.count}</span>
                </span>
              ))}
            </div>
            <button
              type="button"
              disabled={busy || under70Accounts.length === 0}
              onClick={handleBulkWarmUnder70}
              className="min-h-[36px] px-3.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-semibold"
            >
              إرسال الأقل من 70% للتسخين الجماعي ({under70Accounts.length})
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">الفاحص الموحد لحالة الحسابات</h2>
                <p className="text-xs text-slate-600">
                  يتحقق من التفويض، @SpamBot، حالة Premium، التحقق بخطوتين، وعدد المحادثات والقنوات في مرور واحد
                </p>
              </div>
              <div className="flex items-center gap-2">
                {checkResults.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCheckCsv}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير التقرير CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRunSilentCheck()}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
                  title="فحص صامت سريع للجلسات المتصلة دون مراسلة @SpamBot"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>فحص صامت سريع</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRunChecker}
                  className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'جاري الفحص...' : 'تشغيل الفاحص الموحد'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label htmlFor="chk-scope" className="block font-semibold text-slate-700 mb-1">
                  نطاق الفحص
                </label>
                <select
                  id="chk-scope"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'selected' | 'pool' | 'all_active')}
                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all_active">كل الحسابات غير المحظورة</option>
                  <option value="selected">المحددة في الجدول ({selectedIds.length})</option>
                  <option value="pool">مجمع محدد</option>
                </select>
              </div>

              {scope === 'pool' && (
                <div>
                  <label htmlFor="chk-pool" className="block font-semibold text-slate-700 mb-1">
                    المجمع
                  </label>
                  <select
                    id="chk-pool"
                    value={checkerPoolId}
                    onChange={(e) => setCheckerPoolId(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
                  >
                    {pools.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="sm:col-span-3 flex flex-wrap items-center gap-4 pt-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includePremium} onChange={(e) => setIncludePremium(e.target.checked)} />
                  <span>فحص Premium</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={include2fa} onChange={(e) => setInclude2fa(e.target.checked)} />
                  <span>فحص 2FA</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeChatsCount}
                    onChange={(e) => setIncludeChatsCount(e.target.checked)}
                  />
                  <span>عدد المحادثات</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeChannelsCount}
                    onChange={(e) => setIncludeChannelsCount(e.target.checked)}
                  />
                  <span>عدد القنوات</span>
                </label>
              </div>
            </div>

            {scheduledStatus && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <Clock className="w-3.5 h-3.5 text-sky-700" />
                  <span>الجدولة الدورية التلقائية للفحص والتدقيق</span>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono-tabular" dir="ltr">
                  <span>
                    Check every {scheduledStatus.autoCheckIntervalMinutes}m · Last:{' '}
                    {scheduledStatus.lastScheduledCheckAt ? scheduledStatus.lastScheduledCheckAt.slice(0, 16) : 'Pending'}
                  </span>
                  <span>
                    Audit every {scheduledStatus.autoAuditUnknownSessionsHours}h · Last:{' '}
                    {scheduledStatus.lastScheduledAuditAt ? scheduledStatus.lastScheduledAuditAt.slice(0, 16) : 'Pending'}
                  </span>
                </div>
              </div>
            )}

            {checkResults.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-3">الحساب</th>
                      <th className="py-2 px-3">النتيجة</th>
                      <th className="py-2 px-3">Premium</th>
                      <th className="py-2 px-3">2FA</th>
                      <th className="py-2 px-3">المحادثات / القنوات</th>
                      <th className="py-2 px-3">ملخص وتصنيف SpamBot</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {checkResults.map((r) => {
                      const cls = classifySpamBotRestriction(r.spamSummary);
                      return (
                        <tr key={r.accountId}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{r.displayName}</div>
                            <div className="font-mono-tabular text-slate-500" dir="ltr">
                              {r.phone}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">{r.resultStatus}</td>
                          <td className="py-2.5 px-3">{r.isPremium === undefined ? '—' : r.isPremium ? 'نعم' : 'لا'}</td>
                          <td className="py-2.5 px-3">{r.has2FA === undefined ? '—' : r.has2FA ? 'مفعّل' : 'لا'}</td>
                          <td className="py-2.5 px-3 font-mono-tabular">
                            {r.chatsCount ?? '—'} / {r.channelsCount ?? '—'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-xs">
                            <div className="font-semibold text-slate-800">{cls.labelAr}</div>
                            <div className="truncate">{r.spamSummary}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {restrictedAppealCandidates.length > 0 && (
              <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-3.5 space-y-2.5 text-xs">
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <MessageCircleWarning className="w-4 h-4" />
                  <span>حسابات مقيدة مؤهلة للالتماس الآلي عبر @SpamBot ({restrictedAppealCandidates.length})</span>
                </div>
                <div className="divide-y divide-amber-200/60 bg-white border border-amber-200 rounded-lg">
                  {restrictedAppealCandidates.map((acc) => {
                    const cls = classifySpamBotRestriction(acc.spamBotSummary, acc.state, acc.unfreezeDate);
                    return (
                      <div key={acc.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900">{acc.displayName}</span>{' '}
                          <span className="font-mono-tabular text-slate-500" dir="ltr">
                            ({acc.phone})
                          </span>
                          <div className="text-slate-600">{cls.labelAr} — {cls.recommendedActionAr}</div>
                        </div>
                        <button
                          type="button"
                          disabled={busy || !acc.hasConnectedSession}
                          onClick={() => setAppealTargetId(appealTargetId === acc.id ? null : acc.id)}
                          className="min-h-[32px] px-3 rounded-lg bg-amber-800 hover:bg-amber-900 disabled:opacity-50 text-white font-semibold"
                        >
                          مراجعة وإرسال التماس @SpamBot
                        </button>
                      </div>
                    );
                  })}
                </div>
                {appealTargetId && (
                  <div className="p-3 rounded-lg bg-white border border-amber-300 space-y-2">
                    <label className="block font-semibold text-amber-900">نص الالتماس المرسل إلى @SpamBot:</label>
                    <textarea
                      rows={2}
                      dir="ltr"
                      value={appealTextDraft}
                      onChange={(e) => setAppealTextDraft(e.target.value)}
                      className="w-full p-2 rounded border border-slate-300 text-left font-mono-tabular"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAppealTargetId(null)}
                        className="min-h-[32px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickSpamAppeal(appealTargetId)}
                        className="min-h-[32px] px-3 rounded-lg bg-amber-800 hover:bg-amber-900 text-white font-semibold"
                      >
                        تأكيد الإرسال
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {historyReports.length > 0 && (
              <div className="text-xs text-slate-600 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <span>آخر تقارير الفحص المحفوظة:</span>
                {historyReports.slice(0, 6).map((rep) => (
                  <span
                    key={rep.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono-tabular"
                    dir="ltr"
                  >
                    <span>
                      {rep.scope}: {rep.totalChecked} @ {rep.createdAt.slice(0, 16)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`حذف تقرير ${rep.id}`}
                      onClick={() => void handleDeleteHistoryReport(rep.id)}
                      className="text-slate-400 hover:text-rose-700"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Links Checker & Phone Numbers Checker */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-sky-700" />
                  <span>فحص روابط القنوات والمجموعات</span>
                </h3>
                <select
                  aria-label="حساب تنفيذ فحص الروابط"
                  value={helperAccountId}
                  onChange={(e) => setHelperAccountId(e.target.value)}
                  className="min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white max-w-[180px]"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={3}
                dir="ltr"
                value={linksText}
                onChange={(e) => setLinksText(e.target.value)}
                placeholder={'@telegram\nhttps://t.me/durov'}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono-tabular text-left"
              />
              <button
                type="button"
                disabled={busy || !linksText.trim()}
                onClick={handleCheckLinks}
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
              >
                فحص الروابط عبر تيليغرام
              </button>
              {linksResult.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-44 overflow-y-auto">
                  {linksResult.map((l, idx) => (
                    <div key={idx} className="p-2.5 flex items-center justify-between gap-2">
                      <span className="font-mono-tabular truncate" dir="ltr">
                        {l.link}
                      </span>
                      <span className={l.valid ? 'text-emerald-700 font-semibold' : 'text-rose-700'}>
                        {l.valid ? `${l.title} (${l.kind})` : l.error}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Phone className="w-4 h-4 text-sky-700" />
                  <span>فحص أرقام الهواتف على تيليغرام</span>
                </h3>
              </div>
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px]">
                تحذير مضاد للحظر: يستورد هذا الفاحص الأرقام مؤقتاً عبر ImportContacts ثم يحذفها؛ يُنصح باستخدام حساب فاحص مخصص ودفعات صغيرة.
              </div>
              <textarea
                rows={3}
                dir="ltr"
                value={phonesText}
                onChange={(e) => setPhonesText(e.target.value)}
                placeholder={'+966501234567\n+971509876543'}
                className="w-full p-2.5 rounded-lg border border-slate-300 font-mono-tabular text-left"
              />
              <button
                type="button"
                disabled={busy || !phonesText.trim()}
                onClick={handleCheckPhones}
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
              >
                فحص وجود الأرقام على تيليغرام
              </button>
              {phonesResult.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-44 overflow-y-auto">
                  {phonesResult.map((p, idx) => (
                    <div key={idx} className="p-2.5 flex items-center justify-between gap-2">
                      <span className="font-mono-tabular" dir="ltr">
                        {p.phone}
                      </span>
                      <span className={p.registered ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                        {p.registered ? `مسجل ${p.username ? `(${p.username})` : ''}` : 'غير مسجل'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Security Center & Encrypted 2FA Vault */}
      {section === 'security' && (
        <div className="space-y-5">
          <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-bold text-sm flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                <span>درع التشفير وحماية الجلسات النشط</span>
              </div>
              <p className="text-slate-300">
                تُخزن كلمات مرور 2FA وبيانات الجلسات بتشفير AES-256-GCM مع حماية الصلاحيات الحساسة وتدقيق دوري للجلسات الغريبة.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {deadProxyAccounts.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReplaceDeadProxiesBulk}
                  className="min-h-[38px] px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                >
                  استبدال تلقائي للبروكسي المعطوب ({deadProxyAccounts.length})
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleAuditUnknown}
                className="min-h-[38px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold"
              >
                تدقيق الجلسات الغريبة لكل الحسابات الآن
              </button>
            </div>
          </div>

          {/* B2: Instant Audit Alert Toast & SSE Progress Bar */}
          {auditToast && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2">
              <span className="font-semibold">{auditToast}</span>
              <button type="button" onClick={() => setAuditToast('')} className="text-rose-700 font-bold">
                إغلاق
              </button>
            </div>
          )}

          {auditProgress && auditProgress.total > 0 && (
            <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-sky-900">
                <span>جاري تدقيق الجلسات الغريبة لكل الأسطول...</span>
                <span className="font-mono-tabular">
                  {auditProgress.scanned} / {auditProgress.total} (تنبيهات: {auditProgress.flaggedAccounts})
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-sky-200 overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all"
                  style={{ width: `${Math.round((auditProgress.scanned / auditProgress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* B2: Fleet-Wide Suspicious Sessions Table */}
          {suspiciousFleetAccounts.length > 0 && (
            <div className="bg-white border border-rose-200 rounded-xl overflow-hidden text-xs">
              <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 font-bold text-rose-900 flex items-center justify-between">
                <span>حسابات بها جلسات مشبوهة فقط ({suspiciousFleetAccounts.length})</span>
                <span className="text-[11px] font-normal">الجلسة الحالية لهذه الأداة محمية ولن تُنهى أبداً</span>
              </div>
              <div className="divide-y divide-slate-200">
                {suspiciousFleetAccounts.map((acc) => (
                  <div key={acc.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">{acc.displayName}</span>{' '}
                      <span className="font-mono-tabular text-slate-500" dir="ltr">
                        ({acc.phone})
                      </span>{' '}
                      <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">
                        {acc.unknownSessionsCount} مشبوهة
                      </span>
                    </div>
                    {confirmTerminateAccId === acc.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            await handleTerminateAccountOthers(acc.id);
                            setConfirmTerminateAccId(null);
                          }}
                          className="min-h-[32px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold"
                        >
                          تأكيد الإنهاء
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTerminateAccId(null)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmTerminateAccId(acc.id)}
                        className="min-h-[32px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                      >
                        إنهاء الجلسات الأخرى
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* B1: Bulk 2FA Wizard & Status Overview */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">معالج 2FA الجماعي وحالة الأسطول</h3>
                <p className="text-slate-500 mt-0.5">
                  تفعيل محمي بالصلاحيات وتأخير زمني بين الحسابات — الحسابات في التسخين لا تُرقّى تلقائياً للإنتاج
                </p>
              </div>
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={onlyMissing2fa}
                  onChange={(e) => setOnlyMissing2fa(e.target.checked)}
                />
                <span>بدون 2FA فقط ({missing2faAccounts.length})</span>
              </label>
            </div>

            <form onSubmit={handleBulk2faWizard} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">كلمة المرور الجديدة (8+ أحرف)</label>
                <input
                  type="password"
                  dir="ltr"
                  minLength={8}
                  value={bulk2faPwd}
                  onChange={(e) => {
                    setBulk2faPwd(e.target.value);
                    setConfirmBulk2fa(false);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">تأكيد كلمة المرور</label>
                <input
                  type="password"
                  dir="ltr"
                  minLength={8}
                  value={bulk2faConfirmPwd}
                  onChange={(e) => {
                    setBulk2faConfirmPwd(e.target.value);
                    setConfirmBulk2fa(false);
                  }}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">الحالية (اختياري)</label>
                <input
                  type="password"
                  dir="ltr"
                  value={bulk2faCurrPwd}
                  onChange={(e) => setBulk2faCurrPwd(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">التأخير بين الحسابات (ث)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={bulk2faDelaySec}
                  onChange={(e) => setBulk2faDelaySec(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className={`min-h-[38px] px-4 rounded-lg disabled:opacity-50 text-white font-semibold ${
                  confirmBulk2fa ? 'bg-amber-700 hover:bg-amber-800' : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                {confirmBulk2fa
                  ? 'تأكيد التطبيق الجماعي'
                  : `تنفيذ (${selectedIds.length > 0 ? selectedIds.length : bulk2faAllowAllMissing ? missing2faAccounts.length : 0})`}
              </button>
              <div className="sm:col-span-2 lg:col-span-2">
                <input
                  type="email"
                  dir="ltr"
                  value={bulk2faEmail}
                  onChange={(e) => setBulk2faEmail(e.target.value)}
                  placeholder="بريد الاسترداد (اختياري)"
                  className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-2">
                <input
                  type="text"
                  value={bulk2faHint}
                  onChange={(e) => setBulk2faHint(e.target.value)}
                  placeholder="تلميح كلمة المرور (اختياري)"
                  className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300"
                />
              </div>
              {selectedIds.length === 0 && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulk2faAllowAllMissing}
                    onChange={(e) => setBulk2faAllowAllMissing(e.target.checked)}
                  />
                  <span>استهداف كل الحسابات بدون 2FA ({missing2faAccounts.length})</span>
                </label>
              )}
            </form>

            {bulk2faLogs.length > 0 && (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-40 overflow-y-auto">
                {bulk2faLogs.map((l) => (
                  <div key={l.accountId} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono-tabular" dir="ltr">
                      {l.status === 'running' ? '⏳' : l.status === 'ok' ? '✅' : '❌'} {l.phone}
                    </span>
                    <span className={l.status === 'error' ? 'text-rose-700' : 'text-slate-600'}>{l.message}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-60 overflow-y-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3">الحساب</th>
                    <th className="py-2 px-3">حالة 2FA</th>
                    <th className="py-2 px-3">آخر تغيير</th>
                    <th className="py-2 px-3">بريد الاسترداد</th>
                    <th className="py-2 px-3">ملاحظة الحماية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {twoFaTableAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-slate-500">
                        لا توجد حسابات مطابقة للفلتر الحالي.
                      </td>
                    </tr>
                  ) : (
                    twoFaTableAccounts.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 px-3">
                          <span className="font-semibold text-slate-900">{a.displayName}</span>{' '}
                          <span className="font-mono-tabular text-slate-500" dir="ltr">
                            {a.phone}
                          </span>
                        </td>
                        <td className="py-2 px-3">
                          {a.has2FA ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                              مفعّل
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                              غير مفعّل
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono-tabular text-slate-600" dir="ltr">
                          {a.twoFaUpdatedAt ? a.twoFaUpdatedAt.slice(0, 16).replace('T', ' ') : '—'}
                        </td>
                        <td className="py-2 px-3 font-mono-tabular text-slate-600" dir="ltr">
                          {a.hasRecoveryEmail ? a.recoveryEmailHint || 'مربوط' : '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {a.state === 'Warming' ? 'في التسخين (محمي من الترقية الآلية)' : 'جاهز للضبط'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900">إدارة التحقق بخطوتين (2FA Vault) وإعادة التوثيق</h3>
              <select
                aria-label="اختيار الحساب للأمان"
                value={secAccountId}
                onChange={(e) => {
                  setSecAccountId(e.target.value);
                  setRevealedPwd('');
                }}
                className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone}) — 2FA: {a.has2FA ? 'مفعّل' : 'لا'}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-100">
              <button
                type="button"
                disabled={busy || !secAccountId}
                onClick={handleReveal2fa}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
              >
                إظهار كلمة مرور 2FA المخزنة
              </button>
              {revealedPwd && (
                <div className="inline-flex items-center gap-2">
                  <code className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-mono-tabular" dir="ltr">
                    {revealedPwd}
                  </code>
                  <button
                    type="button"
                    onClick={() => setRevealedPwd('')}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                  >
                    إخفاء
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={busy || !secAccountId}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await apiFetch(`/api/accounts-hub/accounts/${secAccountId}/reauth`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ delayMinutes: 12 }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر إعادة التوثيق');
                    await onRefreshState();
                    setNotice(`تم تجديد الجلسة وجدولة إغلاق الجلسة القديمة خلال ${data.scheduledMinutes} دقيقة.`);
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'فشل إعادة التوثيق');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
              >
                تدوير الجلسة وإغلاق القديمة بعد 12د
              </button>
            </div>

            <form onSubmit={handleSubmit2fa} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="twofa-mode" className="block font-semibold text-slate-700 mb-1">
                  الإجراء
                </label>
                <select
                  id="twofa-mode"
                  value={twoFaMode}
                  onChange={(e) => setTwoFaMode(e.target.value as 'set' | 'change' | 'remove' | 'recovery_email')}
                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="set">تعيين كلمة مرور جديدة</option>
                  <option value="change">تغيير كلمة المرور الحالية</option>
                  <option value="remove">إزالة التحقق بخطوتين</option>
                  <option value="recovery_email">تعيين بريد الاسترداد</option>
                </select>
              </div>
              <div>
                <label htmlFor="twofa-curr" className="block font-semibold text-slate-700 mb-1">
                  كلمة المرور الحالية (إن وُجدت)
                </label>
                <input
                  id="twofa-curr"
                  type="password"
                  dir="ltr"
                  value={currPwd}
                  onChange={(e) => setCurrPwd(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                />
              </div>
              {(twoFaMode === 'set' || twoFaMode === 'change') && (
                <>
                  <div>
                    <label htmlFor="twofa-new" className="block font-semibold text-slate-700 mb-1">
                      كلمة المرور الجديدة
                    </label>
                    <input
                      id="twofa-new"
                      type="password"
                      dir="ltr"
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                    />
                  </div>
                  <div>
                    <label htmlFor="twofa-hint" className="block font-semibold text-slate-700 mb-1">
                      تلميح (اختياري)
                    </label>
                    <input
                      id="twofa-hint"
                      type="text"
                      value={pwdHint}
                      onChange={(e) => setPwdHint(e.target.value)}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
                    />
                  </div>
                </>
              )}
              {twoFaMode === 'recovery_email' && (
                <div>
                  <label htmlFor="twofa-email" className="block font-semibold text-slate-700 mb-1">
                    البريد الإلكتروني للاسترداد
                  </label>
                  <input
                    id="twofa-email"
                    type="email"
                    dir="ltr"
                    value={recEmail}
                    onChange={(e) => setRecEmail(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
                  />
                </div>
              )}
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || !secAccountId}
                  className="min-h-[40px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold"
                >
                  تنفيذ وتحديث خزينة 2FA
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: Pools, Roles & Eligibility Matrix */}
      {section === 'pools_roles' && (
        <div className="space-y-5">
          {/* Pools CRUD */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900">مجمعات الحسابات (Account Pools)</h3>
            <form onSubmit={handleCreatePool} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label htmlFor="pool-name" className="block font-semibold text-slate-700 mb-1">
                  اسم المجمع
                </label>
                <input
                  id="pool-name"
                  type="text"
                  required
                  placeholder="مجمع حملة العقارات"
                  value={poolName}
                  onChange={(e) => setPoolName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label htmlFor="pool-tag" className="block font-semibold text-slate-700 mb-1">
                  وسم الحملة
                </label>
                <input
                  id="pool-tag"
                  type="text"
                  placeholder="realestate-q1"
                  value={poolTag}
                  onChange={(e) => setPoolTag(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label htmlFor="pool-desc" className="block font-semibold text-slate-700 mb-1">
                  الوصف
                </label>
                <input
                  id="pool-desc"
                  type="text"
                  placeholder="مخصص للإرسال والتسخين المتدرج"
                  value={poolDesc}
                  onChange={(e) => setPoolDesc(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="لون المجمع"
                  value={poolColor}
                  onChange={(e) => setPoolColor(e.target.value)}
                  className="w-10 h-[38px] rounded border border-slate-300 bg-white p-0.5"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إنشاء مجمع</span>
                </button>
              </div>
            </form>

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {pools.length === 0 ? (
                <div className="p-5 text-center text-slate-500">لا توجد مجمعات أنشئت بعد.</div>
              ) : (
                pools.map((p) => {
                  const cnt = accounts.filter((a) => a.poolId === p.id).length;
                  return (
                    <div key={p.id} className="p-3.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: p.color || '#0284c7' }} />
                        <div>
                          <div className="font-semibold text-slate-900">
                            {p.name}{' '}
                            <span className="font-mono-tabular text-slate-500 font-normal">({cnt} حساب)</span>
                          </div>
                          {p.description && <div className="text-slate-500">{p.description}</div>}
                        </div>
                      </div>
                      {confirmDeletePoolId === p.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              await handleDeletePool(p.id);
                              setConfirmDeletePoolId(null);
                            }}
                            className="min-h-[30px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePoolId(null)}
                            className="min-h-[30px] px-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePoolId(p.id)}
                          aria-label={`حذف المجمع ${p.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Role Assignment & Eligibility Matrix */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">توزيع الأدوار ومصفوفة الأهلية التشغيلية</h3>
                <p className="text-slate-600">
                  تحدد المصفوفة الوحدات المسموح لكل دور بتشغيلها (الدور «احتياطي» يظل معزولاً بالكامل ولا يُستخدم في أي وحدة)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="تعيين دور للحسابات المحددة"
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value as AccountRole)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  {Object.entries(ACCOUNT_ROLES_META).map(([k, m]) => (
                    <option key={k} value={k}>
                      {m.labelAr}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || accounts.length === 0}
                  onClick={handleAssignSelectedRole}
                  className="min-h-[36px] px-3.5 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                >
                  تطبيق الدور ({selectedIds.length > 0 ? `${selectedIds.length} محدد` : 'الحساب النشط'})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <th className="py-2.5 px-3 font-semibold">الدور التشغيلي</th>
                    {ELIGIBILITY_MODULE_LABELS.map((m) => (
                      <th key={m.id} className="py-2.5 px-3 text-center font-semibold">
                        {m.labelAr}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(Object.keys(ACCOUNT_ROLES_META) as AccountRole[]).map((roleKey) => {
                    const meta = ACCOUNT_ROLES_META[roleKey];
                    const isReserve = roleKey === 'reserve';
                    const allowedList = isReserve ? [] : matrixDraft[roleKey] ?? [];
                    return (
                      <tr key={roleKey} className={isReserve ? 'bg-slate-50/80' : 'bg-white'}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{meta.labelAr}</div>
                          <div className="text-[11px] text-slate-500">{meta.descriptionAr}</div>
                        </td>
                        {ELIGIBILITY_MODULE_LABELS.map((mod) => {
                          const checked = !isReserve && allowedList.includes(mod.id);
                          return (
                            <td key={mod.id} className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                disabled={isReserve}
                                aria-label={`${meta.labelAr} - ${mod.labelAr}`}
                                checked={checked}
                                onChange={() => toggleMatrixCell(roleKey, mod.id)}
                                className="disabled:opacity-40"
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveMatrix}
                className="min-h-[40px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>حفظ مصفوفة الأهلية</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
