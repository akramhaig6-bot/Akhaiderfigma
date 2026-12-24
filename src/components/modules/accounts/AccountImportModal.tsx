import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { ACCOUNT_ROLES_META } from '../../../engine/accountVaultLogic';
import { generateRandomDeviceFingerprint, sanitizeCsvCell } from '../../../engine/omniLogic';
import type {
  AccountFolder,
  AccountPool,
  AccountRole,
  ApiKeyEntry,
  DeviceFingerprintRecord,
  ProxyNode,
  SessionFormat,
} from '../../../types/omni';

export type ImportModalMode = 'phone' | 'qr' | 'session' | 'batch';

interface BatchReportRow {
  lineNumber: number;
  phone: string;
  status: 'succeeded' | 'duplicate' | 'failed';
  message: string;
  accountId?: string;
}

interface BatchImportReport {
  succeeded: number;
  failed: number;
  duplicates: number;
  totalProcessed: number;
  rows: BatchReportRow[];
}

interface ArchiveSummary {
  sessionFiles: string[];
  jsonFiles: string[];
  textOrCsvFiles: string[];
  tdataRoots: string[];
  totalSizeBytes: number;
}

interface AccountImportModalProps {
  open: boolean;
  initialMode: ImportModalMode;
  onClose: () => void;
  apiKeys: ApiKeyEntry[];
  proxies: ProxyNode[];
  fingerprints: DeviceFingerprintRecord[];
  folders: AccountFolder[];
  pools: AccountPool[];
  onRefreshState: () => Promise<void>;
}

export const AccountImportModal: React.FC<AccountImportModalProps> = ({
  open,
  initialMode,
  onClose,
  apiKeys,
  proxies,
  fingerprints,
  folders,
  pools,
  onRefreshState,
}) => {
  const [mode, setMode] = useState<ImportModalMode>(initialMode);
  const [apiKeyId, setApiKeyId] = useState(apiKeys[0]?.id ?? '');
  const [proxyId, setProxyId] = useState(apiKeys[0]?.boundProxyId ?? '');
  const [fingerprintId, setFingerprintId] = useState('');
  const [residentialProxyMode, setResidentialProxyMode] = useState(false);

  // Post-import organization options
  const [targetPoolId, setTargetPoolId] = useState('');
  const [targetFolderId, setTargetFolderId] = useState('1');
  const [targetRole, setTargetRole] = useState<AccountRole>('worker');
  const [tagsInput, setTagsInput] = useState('');
  const [autoAssignProxies, setAutoAssignProxies] = useState(false);
  const [autoWarm, setAutoWarm] = useState(false);

  // Phone Login state
  const [phoneStep, setPhoneStep] = useState<1 | 2 | 3>(1);
  const [loginToken, setLoginToken] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [twoFaInput, setTwoFaInput] = useState('');
  const [fingerprintSeed, setFingerprintSeed] = useState(0);

  // QR Login state
  const [qrSessionId, setQrSessionId] = useState('');
  const [qrSvg, setQrSvg] = useState('');
  const [qrUrl, setQrUrl] = useState('');
  const [qrNeeds2fa, setQrNeeds2fa] = useState(false);
  const [qrPassword, setQrPassword] = useState('');

  // Single Session Import state
  const [sessionText, setSessionText] = useState('');
  const [sessionFormat, setSessionFormat] = useState<SessionFormat>('StringSession');

  // Batch Import state
  const [batchText, setBatchText] = useState('');
  const [validateViaTelegram, setValidateViaTelegram] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [batchReport, setBatchReport] = useState<BatchImportReport | null>(null);
  const [archiveSummary, setArchiveSummary] = useState<ArchiveSummary | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [proxyGateBusy, setProxyGateBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const handleTestProxyGate = async () => {
    setProxyGateBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/proxy-gate-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proxyId: proxyId || null,
          residentialProxyMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'فشل فحص بوابة البروكسي قبل الدخول.');
        return;
      }
      setNoticeMsg(
        residentialProxyMode
          ? 'تم اجتياز بوابة الفحص (وضع البروكسي المنزلي مفعّل).'
          : proxyId
          ? 'البروكسي المحدد جاهز ومتصل ببوابة تيليغرام.'
          : 'لا يوجد بروكسي محدد — تم اعتماد وضع الاتصال المباشر.'
      );
      await onRefreshState();
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لفحص البروكسي.');
    } finally {
      setProxyGateBusy(false);
    }
  };

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, [mode, open]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setErrorMsg('');
      setNoticeMsg('');
      setPhoneStep(1);
      setLoginToken('');
      setOtpInput('');
      setTwoFaInput('');
      setQrSessionId('');
      setQrSvg('');
      setQrUrl('');
      setQrNeeds2fa(false);
      setQrPassword('');
      setBatchReport(null);
      setArchiveSummary(null);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  useEffect(() => {
    if (!apiKeyId && apiKeys[0]?.id) {
      setApiKeyId(apiKeys[0].id);
      if (apiKeys[0].boundProxyId) setProxyId(apiKeys[0].boundProxyId);
    }
  }, [apiKeyId, apiKeys]);

  if (!open) return null;

  const parsedTags = tagsInput
    .split(/[,،]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const previewFp = generateRandomDeviceFingerprint(fingerprintSeed);

  const handlePhoneSubmit = async () => {
    setErrorMsg('');
    setNoticeMsg('');
    setBusy(true);
    try {
      if (phoneStep === 1) {
        const res = await apiFetch('/api/accounts/login/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: phoneInput,
            displayName: displayNameInput || phoneInput,
            apiKeyId,
            proxyId: proxyId || null,
            autoAssignProxy: autoAssignProxies,
            fingerprintSeed,
            fingerprintId: fingerprintId ? Number(fingerprintId) : null,
            residentialProxyMode,
            enforceProxyGate: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'فشل إرسال رمز التحقق.');
        setLoginToken(data.loginToken);
        setPhoneStep(2);
      } else if (phoneStep === 2) {
        const res = await apiFetch('/api/accounts/login/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loginToken, code: otpInput }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'رمز التحقق غير صحيح.');
        if (data.needs2FA) {
          setPhoneStep(3);
        } else {
          await applyPostImportMetadata(data.account?.id);
          await onRefreshState();
          setNoticeMsg('تم تسجيل الدخول وحفظ الجلسة المشفرة بنجاح.');
          setPhoneStep(1);
        }
      } else {
        const res = await apiFetch('/api/accounts/login/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loginToken, password: twoFaInput }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'كلمة مرور 2FA غير صحيحة.');
        await applyPostImportMetadata(data.account?.id);
        await onRefreshState();
        setNoticeMsg('تم تسجيل الدخول مع التحقق بخطوتين وحفظ الجلسة بنجاح.');
        setPhoneStep(1);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إتمام تسجيل الدخول.');
    } finally {
      setBusy(false);
    }
  };

  const applyPostImportMetadata = async (accountId?: string) => {
    if (!accountId) return;
    const warnings: string[] = [];
    const checkPost = async (label: string, promise: Promise<Response>) => {
      try {
        const res = await promise;
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          warnings.push(`${label}: ${data.error || 'فشل'}`);
        }
      } catch {
        warnings.push(`${label}: خطأ اتصال`);
      }
    };
    if (targetPoolId) {
      await checkPost('المجمع', apiFetch('/api/accounts-hub/pools/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], poolId: targetPoolId }),
      }));
    }
    if (targetRole !== 'worker') {
      await checkPost('الدور', apiFetch('/api/accounts-hub/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], role: targetRole }),
      }));
    }
    if (parsedTags.length > 0) {
      await checkPost('الوسوم', apiFetch('/api/accounts-hub/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], mode: 'add', tags: parsedTags }),
      }));
    }
    if (targetFolderId !== '1') {
      await checkPost('المجلد', apiFetch('/api/accounts/move-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], folderId: Number(targetFolderId) }),
      }));
    }
    if (autoWarm) {
      await checkPost('التسخين التلقائي', apiFetch('/api/accounts-hub/bulk-operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountIds: [accountId], operation: 'start_warm' }),
      }));
    }
    if (warnings.length > 0) {
      setErrorMsg(`تم استيراد الحساب لكن تعذر تطبيق بعض الإعدادات اللاحقة: ${warnings.join(' · ')}`);
    }
  };

  const handleStartQr = async () => {
    setErrorMsg('');
    setNoticeMsg('');
    setBusy(true);
    setQrNeeds2fa(false);
    try {
      const res = await apiFetch('/api/accounts-hub/qr/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKeyId,
          proxyId: proxyId || null,
          autoAssignProxy: autoAssignProxies,
          fingerprintId: fingerprintId ? Number(fingerprintId) : null,
          residentialProxyMode,
          poolId: targetPoolId || null,
          role: targetRole,
          tags: parsedTags,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر توليد رمز QR.');
      setQrSessionId(data.qrSessionId);
      setQrSvg(data.qrSvg);
      setQrUrl(data.loginUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل توليد رمز QR.');
    } finally {
      setBusy(false);
    }
  };

  const handlePollQr = async () => {
    if (!qrSessionId) return;
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/accounts-hub/qr/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qrSessionId,
          password: qrNeeds2fa ? qrPassword : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر التحقق من المسح.');
      if (data.status === 'waiting') {
        if (data.qrSvg) setQrSvg(data.qrSvg);
        setNoticeMsg('في انتظار مسح الرمز من تطبيق تيليغرام...');
      } else if (data.status === 'needs_2fa') {
        setQrNeeds2fa(true);
        setNoticeMsg('تم مسح الرمز! أدخل كلمة مرور 2FA لإتمام الدخول.');
      } else if (data.status === 'authorized') {
        await onRefreshState();
        setQrSvg('');
        setQrSessionId('');
        setNoticeMsg(`تم ربط الحساب عبر QR بنجاح (${data.account?.phone || ''}).`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر التحقق من حالة QR.');
    } finally {
      setBusy(false);
    }
  };

  const handleSingleSessionImport = async () => {
    setErrorMsg('');
    setNoticeMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/accounts/import-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionString: sessionText,
          apiKeyId,
          proxyId: proxyId || null,
          autoAssignProxy: autoAssignProxies,
          format: sessionFormat,
          fingerprintId: fingerprintId ? Number(fingerprintId) : null,
          residentialProxyMode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل استيراد الجلسة.');
      await applyPostImportMetadata(data.account?.id);
      await onRefreshState();
      setSessionText('');
      setNoticeMsg('تم تحويل الجلسة والتحقق منها وحفظها مشفرة.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر استيراد الجلسة.');
    } finally {
      setBusy(false);
    }
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          const idx = reader.result.indexOf(',');
          resolve(idx >= 0 ? reader.result.slice(idx + 1) : reader.result);
        } else {
          resolve('');
        }
      };
      reader.onerror = () => reject(new Error(`تعذر قراءة الملف ${file.name}`));
      reader.readAsDataURL(file);
    });

  const handleArchiveOrFolderUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg('');
    setNoticeMsg('');
    setBatchReport(null);
    setArchiveSummary(null);

    const filesArr = Array.from(fileList);
    const totalBytes = filesArr.reduce((s, f) => s + f.size, 0);
    if (totalBytes > 50 * 1024 * 1024) {
      setErrorMsg('الحجم الإجمالي للملفات أو الأرشيف يتجاوز الحد المسموح به (50 ميجابايت).');
      return;
    }

    const zipFile = filesArr.length === 1 && filesArr[0].name.toLowerCase().endsWith('.zip') ? filesArr[0] : null;
    const hasBinaryOrFolder =
      Boolean(zipFile) ||
      filesArr.some(
        (f) =>
          f.name.toLowerCase().endsWith('.session') ||
          Boolean((f as File & { webkitRelativePath?: string }).webkitRelativePath)
      );

    if (!hasBinaryOrFolder) {
      const chunks: string[] = [];
      for (const file of filesArr) {
        const text = await file.text();
        if (text.trim()) chunks.push(text.trim());
      }
      const merged = chunks.join('\n');
      setBatchText((prev) => (prev.trim() ? `${prev.trim()}\n${merged}` : merged));
      return;
    }

    setBusy(true);
    try {
      let bodyPayload: Record<string, unknown>;
      if (zipFile) {
        const archiveBase64 = await readFileAsBase64(zipFile);
        bodyPayload = { archiveBase64 };
      } else {
        const encodedFiles: Array<{
          path: string;
          contentText?: string;
          contentBase64?: string;
          sizeBytes: number;
        }> = [];
        for (const f of filesArr.slice(0, 300)) {
          const relPath = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          const lower = relPath.toLowerCase();
          if (lower.endsWith('.json') || lower.endsWith('.txt') || lower.endsWith('.csv')) {
            encodedFiles.push({ path: relPath, contentText: await f.text(), sizeBytes: f.size });
          } else {
            encodedFiles.push({ path: relPath, contentBase64: await readFileAsBase64(f), sizeBytes: f.size });
          }
        }
        bodyPayload = { files: encodedFiles };
      }

      const res = await apiFetch('/api/accounts-hub/import-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...bodyPayload,
          apiKeyId,
          fingerprintId: fingerprintId ? Number(fingerprintId) : null,
          proxyId: proxyId || null,
          autoAssignProxies,
          residentialProxyMode,
          poolId: targetPoolId || null,
          folderId: Number(targetFolderId),
          tags: parsedTags,
          role: targetRole,
          autoWarm,
          validateViaTelegram,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر معالجة الأرشيف أو المجلد.');
      if (data.archiveSummary) setArchiveSummary(data.archiveSummary);
      const truncatedFiles = !zipFile && filesArr.length > 300 ? filesArr.length - 300 : 0;
      if (data.report) {
        setBatchReport(data.report);
        setNoticeMsg(
          `تم استيراد الأرشيف: نجح ${data.report.succeeded} · مكرر ${data.report.duplicates} · فشل ${data.report.failed}${
            truncatedFiles > 0 ? ` · تنبيه: تم تجاهل ${truncatedFiles} ملفاً إضافياً لتجاوز حد 300 ملف.` : ''
          }`
        );
      } else if (truncatedFiles > 0) {
        setNoticeMsg(`تنبيه: تمت معالجة أول 300 ملف فقط وتجاهل ${truncatedFiles} ملفاً إضافياً.`);
      }
      await onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل استيراد الأرشيف أو المجلد.');
    } finally {
      setBusy(false);
    }
  };

  const handleBatchImport = async () => {
    setErrorMsg('');
    setNoticeMsg('');
    setBatchReport(null);
    setBusy(true);
    try {
      const res = await apiFetch('/api/accounts-hub/batch-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawPayload: batchText,
          apiKeyId,
          fingerprintId: fingerprintId ? Number(fingerprintId) : null,
          proxyId: proxyId || null,
          autoAssignProxies,
          residentialProxyMode,
          poolId: targetPoolId || null,
          folderId: Number(targetFolderId),
          tags: parsedTags,
          role: targetRole,
          autoWarm,
          validateViaTelegram,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'فشل الاستيراد الجماعي.');
      setBatchReport(data.report);
      await onRefreshState();
      setNoticeMsg(
        `اكتمل الاستيراد: نجح ${data.report.succeeded} · مكرر ${data.report.duplicates} · فشل ${data.report.failed}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاستيراد الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const exportBatchErrorsCsv = () => {
    if (!batchReport) return;
    const failedRows = batchReport.rows.filter((r) => r.status !== 'succeeded');
    const lines = [
      'lineNumber,phone,status,message',
      ...failedRows.map(
        (r) =>
          `${r.lineNumber},${sanitizeCsvCell(r.phone)},${sanitizeCsvCell(r.status)},${sanitizeCsvCell(r.message)}`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-wizard-title"
        className="w-full sm:max-w-3xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4 max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 id="import-wizard-title" className="text-base font-bold text-slate-900">
              معالج إضافة واستيراد الحسابات
            </h2>
            <p className="text-xs text-slate-500">
              تسجيل بالهاتف أو QR أو استيراد جلسات مفردة وجماعية مع منع التكرار وتشفير الجلسات تلقائياً
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الاستيراد"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-xl">
          {[
            { id: 'phone' as const, label: 'رقم الهاتف + OTP', icon: Smartphone },
            { id: 'qr' as const, label: 'رمز QR', icon: QrCode },
            { id: 'session' as const, label: 'جلسة نصية', icon: KeyRound },
            { id: 'batch' as const, label: 'استيراد جماعي / ملف', icon: FileSpreadsheet },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setErrorMsg('');
                  setNoticeMsg('');
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Shared API / Proxy / Fingerprint & Post-Import Options */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="imp-api" className="block text-[11px] font-semibold text-slate-700 mb-1">
                مفتاح API
              </label>
              <select
                id="imp-api"
                value={apiKeyId}
                onChange={(e) => setApiKeyId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                {apiKeys.length === 0 && <option value="">لا يوجد مفتاح API</option>}
                {apiKeys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.appTitle} ({k.apiId})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="imp-proxy" className="block text-[11px] font-semibold text-slate-700">
                  البروكسي المربوط
                </label>
                <button
                  type="button"
                  disabled={proxyGateBusy || busy}
                  onClick={() => void handleTestProxyGate()}
                  className="text-[10px] font-semibold text-sky-700 hover:underline disabled:opacity-50"
                >
                  {proxyGateBusy ? 'جاري الفحص...' : 'فحص البروكسي قبل الدخول'}
                </button>
              </div>
              <select
                id="imp-proxy"
                disabled={residentialProxyMode}
                value={proxyId}
                onChange={(e) => setProxyId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs disabled:opacity-50"
              >
                <option value="">اتصال مباشر / بدون بروكسي</option>
                {proxies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.protocol} · {p.host}:{p.port} ({p.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="imp-fp" className="block text-[11px] font-semibold text-slate-700 mb-1">
                بصمة الجهاز
              </label>
              <select
                id="imp-fp"
                value={fingerprintId}
                onChange={(e) => setFingerprintId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="">توليد تلقائي ({previewFp.deviceModel})</option>
                {fingerprints.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    {f.name} ({f.platform})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div>
              <label htmlFor="imp-pool" className="block text-[11px] font-semibold text-slate-700 mb-1">
                المجمع المستهدف
              </label>
              <select
                id="imp-pool"
                value={targetPoolId}
                onChange={(e) => setTargetPoolId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="">بدون مجمع</option>
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="imp-folder" className="block text-[11px] font-semibold text-slate-700 mb-1">
                المجلد
              </label>
              <select
                id="imp-folder"
                value={targetFolderId}
                onChange={(e) => setTargetFolderId(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                {folders.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="imp-role" className="block text-[11px] font-semibold text-slate-700 mb-1">
                الدور التشغيلي
              </label>
              <select
                id="imp-role"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value as AccountRole)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              >
                {Object.entries(ACCOUNT_ROLES_META).map(([roleKey, meta]) => (
                  <option key={roleKey} value={roleKey}>
                    {meta.labelAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="imp-tags" className="block text-[11px] font-semibold text-slate-700 mb-1">
                الوسوم (مفصولة بفاصلة)
              </label>
              <input
                id="imp-tags"
                type="text"
                placeholder="مبيعات, خليجي"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 pt-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={residentialProxyMode}
                onChange={(e) => setResidentialProxyMode(e.target.checked)}
              />
              <span>وضع البروكسي المنزلي (تجاوز بوابة فحص البروكسي)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAssignProxies}
                onChange={(e) => setAutoAssignProxies(e.target.checked)}
              />
              <span>ربط بروكسي سليم تلقائياً</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoWarm}
                onChange={(e) => setAutoWarm(e.target.checked)}
              />
              <span>بدء التسخين التلقائي بعد الإضافة</span>
            </label>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {noticeMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
        )}

        {/* Mode 1: Phone + OTP + 2FA */}
        {mode === 'phone' && (
          <div className="space-y-3">
            {phoneStep === 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="wiz-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    رقم الهاتف الدولي
                  </label>
                  <input
                    id="wiz-phone"
                    type="tel"
                    dir="ltr"
                    placeholder="+966501234567"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
                  />
                </div>
                <div>
                  <label htmlFor="wiz-name" className="block text-xs font-medium text-slate-700 mb-1">
                    تسمية محلية (اختياري)
                  </label>
                  <input
                    id="wiz-name"
                    type="text"
                    placeholder="حساب الحملة 1"
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
            )}
            {phoneStep === 2 && (
              <div>
                <label htmlFor="wiz-otp" className="block text-xs font-medium text-slate-700 mb-1">
                  رمز التحقق المرسل من تيليغرام إلى <span className="font-mono-tabular">{phoneInput}</span>
                </label>
                <input
                  id="wiz-otp"
                  type="text"
                  dir="ltr"
                  placeholder="12345"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular text-left"
                />
              </div>
            )}
            {phoneStep === 3 && (
              <div>
                <label htmlFor="wiz-2fa" className="block text-xs font-medium text-slate-700 mb-1">
                  كلمة مرور التحقق بخطوتين (2FA)
                </label>
                <input
                  id="wiz-2fa"
                  type="password"
                  value={twoFaInput}
                  onChange={(e) => setTwoFaInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            )}
            <div className="flex items-center justify-between pt-2">
              {!fingerprintId ? (
                <button
                  type="button"
                  onClick={() => setFingerprintSeed((s) => s + 1)}
                  className="text-xs text-slate-600 hover:text-slate-900 underline"
                >
                  تدوير بصمة الجهاز العشوائية ({previewFp.deviceModel})
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handlePhoneSubmit}
                className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {busy
                  ? 'جاري الاتصال...'
                  : phoneStep === 1
                  ? 'فحص البروكسي وإرسال الرمز'
                  : 'تأكيد تسجيل الدخول'}
              </button>
            </div>
          </div>
        )}

        {/* Mode 2: QR Code Login */}
        {mode === 'qr' && (
          <div className="space-y-4">
            {!qrSvg ? (
              <div className="p-6 border border-dashed border-slate-300 rounded-xl text-center space-y-3">
                <p className="text-xs text-slate-600">
                  يُولّد الخادم رمز QR حقيقي عبر MTProto لمسحه من تطبيق تيليغرام (الإعدادات &gt; الأجهزة &gt; ربط جهاز).
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStartQr}
                  className="min-h-[42px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{busy ? 'جاري توليد الرمز...' : 'توليد رمز QR الآن'}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-5 p-4 border border-slate-200 rounded-xl bg-slate-50">
                <div className="bg-white p-3 rounded-xl border border-slate-200 shrink-0">
                  <img
                    alt="رمز QR لتسجيل الدخول إلى تيليغرام"
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`}
                    className="w-40 h-40 object-contain"
                  />
                </div>
                <div className="space-y-3 flex-1 min-w-0">
                  <div className="text-xs text-slate-700">
                    امسح الرمز عبر تطبيق تيليغرام ثم اضغط التحقق من المسح.
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-500 truncate" dir="ltr">
                    {qrUrl}
                  </div>
                  {qrNeeds2fa && (
                    <div>
                      <label htmlFor="qr-2fa" className="block text-xs font-medium text-slate-700 mb-1">
                        كلمة مرور 2FA للحساب
                      </label>
                      <input
                        id="qr-2fa"
                        type="password"
                        value={qrPassword}
                        onChange={(e) => setQrPassword(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handlePollQr}
                      className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      <span>{qrNeeds2fa ? 'تأكيد كلمة مرور 2FA' : 'التحقق من حالة المسح'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleStartQr}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-700"
                    >
                      تحديث الرمز
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mode 3: Single Session Import */}
        {mode === 'session' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="single-fmt" className="block text-xs font-medium text-slate-700 mb-1">
                  صيغة الجلسة المصدر
                </label>
                <select
                  id="single-fmt"
                  value={sessionFormat}
                  onChange={(e) => setSessionFormat(e.target.value as SessionFormat)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  <option value="StringSession">StringSession (GramJS)</option>
                  <option value="Telethon">Telethon StringSession</option>
                  <option value="Pyrogram">Pyrogram StringSession</option>
                  <option value="JSON">JSON (dc_id + auth_key_hex)</option>
                  <option value="TData">TData JSON Bundle</option>
                </select>
              </div>
              <div className="sm:col-span-2 flex items-end justify-end">
                <button
                  type="button"
                  disabled={busy || !sessionText.trim()}
                  onClick={handleSingleSessionImport}
                  className="min-h-[40px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {busy ? 'جاري التحقق والاستيراد...' : 'استيراد وتحقق فعلي عبر MTProto'}
                </button>
              </div>
            </div>
            <textarea
              rows={4}
              dir="ltr"
              aria-label="نص الجلسة"
              value={sessionText}
              onChange={(e) => setSessionText(e.target.value)}
              placeholder="1BVtsOHoBu..."
              className="w-full p-3 rounded-lg border border-slate-300 text-xs font-mono-tabular text-left"
            />
          </div>
        )}

        {/* Mode 4: Batch Multi-Account / Drag & Drop Import + Report */}
        {mode === 'batch' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  void handleArchiveOrFolderUpload(e.dataTransfer.files);
                }}
                className={`sm:col-span-3 block border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                  dragActive ? 'border-sky-500 bg-sky-50' : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
                }`}
              >
                <input
                  type="file"
                  multiple
                  accept=".zip,.txt,.csv,.json,.session"
                  className="sr-only"
                  onChange={(e) => void handleArchiveOrFolderUpload(e.target.files)}
                />
                <div className="flex items-center justify-center gap-2 text-slate-500 mb-1.5">
                  <Upload className="w-4 h-4" />
                  <FileArchive className="w-4 h-4 text-sky-700" />
                </div>
                <div className="text-xs font-semibold text-slate-800">
                  اسحب وأفلت أرشيف ZIP (حتى 50MB) أو ملفات .session / .json / CSV / TXT
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  يفك ضغط ZIP تلقائياً ويطابق أزواج .session + .json ويستخرج بيانات Telethon SQLite ويكشف TData
                </div>
              </label>

              <label className="border-2 border-dashed border-slate-300 hover:border-sky-500 rounded-xl p-4 text-center cursor-pointer bg-slate-50/50 flex flex-col items-center justify-center gap-1.5">
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(e) => void handleArchiveOrFolderUpload(e.target.files)}
                />
                <FolderOpen className="w-5 h-5 text-sky-700" />
                <span className="text-xs font-semibold text-slate-800">استيراد مجلد كامل</span>
                <span className="text-[11px] text-slate-500">TData أو مجلد جلسات</span>
              </label>
            </div>

            {archiveSummary && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
                <span className="font-bold text-slate-900">ملخص الأرشيف المفحوص:</span>
                <span className="font-mono-tabular">جلسات (.session): {archiveSummary.sessionFiles.length}</span>
                <span className="font-mono-tabular">ملفات JSON: {archiveSummary.jsonFiles.length}</span>
                <span className="font-mono-tabular">ملفات CSV/TXT: {archiveSummary.textOrCsvFiles.length}</span>
                <span className="font-mono-tabular">مجلدات TData: {archiveSummary.tdataRoots.length}</span>
                <span className="font-mono-tabular" dir="ltr">
                  {(archiveSummary.totalSizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            )}

            <textarea
              rows={4}
              dir="ltr"
              aria-label="بيانات الاستيراد الجماعي"
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder={'+966501112233,1BVtsOHo...,Pass2FA,Account 1\n[{"phone":"+971501234567","session":"1BVtsOHo...","twoFaPassword":"secret"}]'}
              className="w-full p-3 rounded-lg border border-slate-300 text-xs font-mono-tabular text-left"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={validateViaTelegram}
                  onChange={(e) => setValidateViaTelegram(e.target.checked)}
                />
                <span>التحقق الفعلي من كل جلسة عبر تيليغرام أثناء الاستيراد</span>
              </label>

              <button
                type="button"
                disabled={busy || !batchText.trim()}
                onClick={handleBatchImport}
                className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {busy ? 'جاري الاستيراد الجماعي...' : 'بدء الاستيراد الجماعي مع منع التكرار'}
              </button>
            </div>

            {batchReport && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-slate-900">تقرير الاستيراد:</span>
                    <span className="text-emerald-700 font-mono-tabular">نجح: {batchReport.succeeded}</span>
                    <span className="text-amber-700 font-mono-tabular">مكرر: {batchReport.duplicates}</span>
                    <span className="text-rose-700 font-mono-tabular">فشل: {batchReport.failed}</span>
                  </div>
                  {batchReport.rows.some((r) => r.status !== 'succeeded') && (
                    <button
                      type="button"
                      onClick={exportBatchErrorsCsv}
                      className="text-sky-700 hover:text-sky-900 font-semibold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير الأخطاء CSV</span>
                    </button>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                  {batchReport.rows.map((r, i) => (
                    <div key={`${r.lineNumber}-${i}`} className="px-3.5 py-2 flex items-center justify-between text-xs gap-2">
                      <span className="font-mono-tabular text-slate-500">سطر #{r.lineNumber}</span>
                      <span className="font-mono-tabular text-slate-800" dir="ltr">
                        {r.phone || '-'}
                      </span>
                      <span
                        className={`font-semibold ${
                          r.status === 'succeeded'
                            ? 'text-emerald-700'
                            : r.status === 'duplicate'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {r.message}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
