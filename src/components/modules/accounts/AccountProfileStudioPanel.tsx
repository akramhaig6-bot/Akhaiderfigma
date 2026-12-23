import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  History,
  ImagePlus,
  Images,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCog,
  Wand2,
} from 'lucide-react';
import {
  applyAutomationDisclosure,
  generateUniqueUsername,
  validateProfileSafety,
  validateTelegramBio,
  validateTelegramUsername,
} from '../../../engine/accountVaultLogic';
import { apiFetch, buildEventsUrl } from '../../../lib/apiClient';
import type {
  AccountDraftItem,
  AccountPhotoEntry,
  AccountPrivacySettings,
  AccountProfileHistoryItem,
  AccountProfileTemplate,
  TelegramAccount,
} from '../../../types/omni';

interface AccountProfileStudioPanelProps {
  accounts: TelegramAccount[];
  selectedIds: string[];
  profileTemplates: AccountProfileTemplate[];
  onRefreshState: () => Promise<void>;
}

const DEFAULT_PRIVACY: AccountPrivacySettings = {
  phoneNumber: 'contacts',
  lastSeen: 'everybody',
  profilePhoto: 'everybody',
  chatInvite: 'contacts',
  forwards: 'everybody',
  phoneCall: 'contacts',
};

const PRIVACY_LABELS: Array<{ key: keyof AccountPrivacySettings; label: string }> = [
  { key: 'phoneNumber', label: 'رقم الهاتف' },
  { key: 'lastSeen', label: 'آخر ظهور وحالة الاتصال' },
  { key: 'profilePhoto', label: 'الصورة الشخصية' },
  { key: 'chatInvite', label: 'الدعوة إلى المجموعات والقنوات' },
  { key: 'forwards', label: 'إعادة التوجيه وربط الحساب' },
  { key: 'phoneCall', label: 'المكالمات الصوتية' },
];

export const AccountProfileStudioPanel: React.FC<AccountProfileStudioPanelProps> = ({
  accounts,
  selectedIds,
  profileTemplates,
  onRefreshState,
}) => {
  const [applyScope, setApplyScope] = useState<'single' | 'bulk'>(selectedIds.length > 1 ? 'bulk' : 'single');
  const [targetAccountId, setTargetAccountId] = useState(accounts[0]?.id ?? '');
  const [draftMode, setDraftMode] = useState(true);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [birthdate, setBirthdate] = useState('');
  const [personalChannel, setPersonalChannel] = useState('');
  const [avatarBase64, setAvatarBase64] = useState<string | null>(null);
  const [removeAllAvatars, setRemoveAllAvatars] = useState(false);
  const [useRandomFromTemplates, setUseRandomFromTemplates] = useState(false);
  const [automationDisclosure, setAutomationDisclosure] = useState(false);
  const [slowModeDelayMs, setSlowModeDelayMs] = useState<number>(1500);
  const [draftItems, setDraftItems] = useState<AccountDraftItem[]>([]);
  const [duplicateMatches, setDuplicateMatches] = useState<Array<{ id: string; phone: string; displayName: string }>>([]);
  const [accountPhotos, setAccountPhotos] = useState<AccountPhotoEntry[]>([]);
  const [profileHistory, setProfileHistory] = useState<AccountProfileHistoryItem[]>([]);

  // AI Profile Generator
  const [aiNiche, setAiNiche] = useState('التجارة الإلكترونية والتقنية');
  const [aiGender, setAiGender] = useState<'any' | 'male' | 'female'>('any');
  const [aiLang, setAiLang] = useState<'ar' | 'en'>('ar');
  const [aiAvatarHint, setAiAvatarHint] = useState('');

  // Privacy Studio
  const [privacy, setPrivacy] = useState<AccountPrivacySettings>(DEFAULT_PRIVACY);

  // Profile Templates Manager
  const [tplName, setTplName] = useState('');
  const [tplKind, setTplKind] = useState<AccountProfileTemplate['kind']>('full_persona');
  const [tplGender, setTplGender] = useState<'any' | 'male' | 'female'>('any');
  const [tplFirsts, setTplFirsts] = useState('');
  const [tplLasts, setTplLasts] = useState('');
  const [tplBios, setTplBios] = useState('');

  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [tplBusy, setTplBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // B8: Bulk Folder Avatars + TXT Names/Bios + Delay + SSE Progress
  const [bulkAvatars, setBulkAvatars] = useState<string[]>([]);
  const [bulkNames, setBulkNames] = useState<string[]>([]);
  const [bulkBios, setBulkBios] = useState<string[]>([]);
  const [bulkDelaySec, setBulkDelaySec] = useState(2);
  const [confirmAllBulkStudio, setConfirmAllBulkStudio] = useState(false);
  const [confirmDeletePhotoId, setConfirmDeletePhotoId] = useState<string | null>(null);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState<string | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ index: number; total: number; phone: string; status: string } | null>(null);

  const selectedAccount = accounts.find((a) => a.id === targetAccountId) ?? accounts[0] ?? null;

  useEffect(() => {
    if (!targetAccountId && accounts[0]?.id) {
      setTargetAccountId(accounts[0].id);
    }
  }, [targetAccountId, accounts]);

  const loadAccountStudioExtras = async (accountId: string) => {
    try {
      const [photosRes, histRes] = await Promise.all([
        apiFetch(`/api/accounts-hub/accounts/${accountId}/photos`),
        apiFetch(`/api/accounts-hub/accounts/${accountId}/profile-history`),
      ]);
      if (photosRes.ok) {
        const pData = await photosRes.json();
        setAccountPhotos(pData.photos ?? []);
        if (!avatarBase64 && Array.isArray(pData.duplicateMatches)) {
          setDuplicateMatches(pData.duplicateMatches);
        }
      } else {
        const errBody = await photosRes.json().catch(() => ({}));
        setErrorMsg(errBody.error || 'تعذر تحميل صور البروفايل للحساب.');
      }
      if (histRes.ok) {
        const hData = await histRes.json();
        setProfileHistory(hData.history ?? []);
      } else {
        const errBody = await histRes.json().catch(() => ({}));
        setErrorMsg(errBody.error || 'تعذر تحميل سجل تغييرات البروفايل.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل بيانات استوديو البروفايل.');
    }
  };

  useEffect(() => {
    if (selectedAccount && applyScope === 'single') {
      const parts = (selectedAccount.displayName || '').split(' ');
      setFirstName(parts[0] || '');
      setLastName(parts.slice(1).join(' '));
      setUsername((selectedAccount.username || '').replace(/^@/, ''));
      setBio(selectedAccount.bio || '');
      setBirthdate(selectedAccount.birthdate || '');
      setPersonalChannel(selectedAccount.personalChannel || '');
      setPrivacy(selectedAccount.privacySettings ?? DEFAULT_PRIVACY);
      void loadAccountStudioExtras(selectedAccount.id);
    }
  }, [selectedAccount?.id, applyScope]);

  // B8: SSE progress listener for bulk profile updates
  useEffect(() => {
    const es = new EventSource(buildEventsUrl());
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === 'profile_bulk_progress') {
          const index = Number(msg.index || 0);
          const total = Number(msg.total || 0);
          setBulkProgress(
            index >= total && msg.status !== 'running'
              ? null
              : { index, total, phone: String(msg.phone || ''), status: String(msg.status || '') }
          );
        }
      } catch {
        // ignore
      }
    };
    es.onerror = () => {
      setBulkProgress(null);
    };
    return () => es.close();
  }, []);

  const handleBulkImagesUpload = async (files: FileList | null) => {
    if (!files) return;
    const loaded: string[] = [];
    for (const file of Array.from(files).slice(0, 50)) {
      if (!file.type.startsWith('image/')) continue;
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsDataURL(file);
      });
      if (dataUrl) loaded.push(dataUrl);
    }
    setBulkAvatars(loaded);
  };

  const handleTxtLinesUpload = async (file: File | null, setter: (lines: string[]) => void) => {
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    setter(lines);
  };

  const bulkTxtSafetyWarning = (() => {
    for (const nm of bulkNames) {
      const check = validateProfileSafety({ firstName: nm });
      if (!check.valid) return `تحذير اسم (${nm}): ${check.errors[0]}`;
    }
    for (const b of bulkBios) {
      const check = validateProfileSafety({ bio: b });
      if (!check.valid) return `تحذير نبذة: ${check.errors[0]}`;
    }
    return '';
  })();

  const handleRunBulkStudio = async () => {
    if (selectedIds.length === 0 && !confirmAllBulkStudio) {
      setErrorMsg('حدد حسابات من الجدول أو فعّل خيار «تطبيق على كل الحسابات» صراحةً قبل التنفيذ.');
      return;
    }
    const targetIds = selectedIds.length > 0 ? selectedIds : accounts.map((a) => a.id);
    if (targetIds.length === 0) {
      setErrorMsg('لا توجد حسابات مستهدفة.');
      return;
    }
    if (bulkAvatars.length === 0 && bulkNames.length === 0 && bulkBios.length === 0) {
      setErrorMsg('ارفع صوراً أو ملف أسماء TXT أو ملف نبذ TXT أولاً.');
      return;
    }
    if (bulkTxtSafetyWarning) {
      setErrorMsg(bulkTxtSafetyWarning);
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/profiles/bulk-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: selectedIds.length > 0 ? selectedIds : undefined,
          confirmAll: selectedIds.length === 0 && confirmAllBulkStudio,
          avatarsBase64: bulkAvatars,
          names: bulkNames,
          bios: bulkBios,
          delaySec: Math.max(1, bulkDelaySec),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر التحديث الجماعي.');
      await onRefreshState();
      const localNote =
        typeof data.localOnlyCount === 'number' && data.localOnlyCount > 0
          ? ` (${data.localOnlyCount} حُفظت محلياً فقط لعدم اتصال الجلسة)`
          : '';
      const truncNote =
        typeof data.truncatedCount === 'number' && data.truncatedCount > 0
          ? ` · تخطي ${data.truncatedCount} حساب إضافي لتجاوز الحد الأقصى`
          : '';
      setNotice(
        `اكتمل التحديث الجماعي للبروفايلات: نجاح ${data.updatedCount ?? 0} من ${data.total ?? targetIds.length} حساب.${localNote}${truncNote}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل التحديث الجماعي.');
    } finally {
      setBusy(false);
    }
  };

  const bioValidation = validateTelegramBio(bio);
  const usernameValidation = validateTelegramUsername(username);
  const safetyValidation = validateProfileSafety({ firstName, lastName, username, bio });
  const bioLength = [...bio.trim()].length;

  const checkAvatarDuplicates = async (dataUrl: string) => {
    try {
      const res = await apiFetch('/api/accounts-hub/check-duplicate-avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: dataUrl,
          excludeAccountId: applyScope === 'single' ? selectedAccount?.id : undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setDuplicateMatches(data.duplicateMatches ?? []);
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || 'تعذر فحص تكرار الصورة الرمزية.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بفاحص تكرار الصور.');
    }
  };

  const handleAvatarFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarBase64(reader.result);
        setRemoveAllAvatars(false);
        void checkAvatarDuplicates(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateCanvasAvatar = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = [
      ['#0f172a', '#0284c7'],
      ['#1e1b4b', '#4f46e5'],
      ['#064e3b', '#059669'],
      ['#3f1d38', '#be185d'],
    ];
    const [bg1, bg2] = palette[Math.floor(Math.random() * palette.length)];
    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, bg1);
    grad.addColorStop(1, bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.arc(196, 62, 54, 0, Math.PI * 2);
    ctx.fill();

    const initials = `${(firstName || selectedAccount?.displayName || 'AK').slice(0, 1)}${(lastName || 'T').slice(0, 1)}`.toUpperCase();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 92px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, 128, 136);

    const pngDataUrl = canvas.toDataURL('image/png');
    setAvatarBase64(pngDataUrl);
    setRemoveAllAvatars(false);
    setNotice('تم توليد صورة رمزية PNG عبر Canvas وتجهيزها للرفع.');
    void checkAvatarDuplicates(pngDataUrl);
  };

  const handleGenerateAiProfile = async () => {
    setAiBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch('/api/accounts-hub/ai-generate-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ niche: aiNiche, gender: aiGender, language: aiLang }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر توليد الملف الشخصي.');
      setFirstName(data.firstName || '');
      setLastName(data.lastName || '');
      setBio((data.bio || '').slice(0, 70));
      setUsername((data.usernameSuggestion || '').replace(/^@/, ''));
      setAiAvatarHint(data.avatarConcept || '');
      setNotice(
        data.source === 'ai'
          ? 'تم توليد ملف شخصي بالذكاء الاصطناعي في وضع المسودة — راجعه ثم اضغط حفظ دفعة واحدة.'
          : 'تم توليد شخصية متناسقة من القوالب الذكية في وضع المسودة.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل توليد الملف بالذكاء الاصطناعي.');
    } finally {
      setAiBusy(false);
    }
  };

  const buildDraftPreview = (): AccountDraftItem[] => {
    const targets =
      applyScope === 'bulk'
        ? selectedIds.length > 0
          ? accounts.filter((a) => selectedIds.includes(a.id))
          : accounts
        : selectedAccount
        ? [selectedAccount]
        : [];
    const allFirsts = profileTemplates.flatMap((t) => t.firstNames ?? []);
    const allLasts = profileTemplates.flatMap((t) => t.lastNames ?? []);
    const allBios = profileTemplates.flatMap((t) => t.bioTemplates ?? []);
    const existingUsernames = accounts.map((a) => a.username).filter(Boolean);

    return targets.map((acc, i) => {
      const f =
        applyScope === 'bulk' && useRandomFromTemplates && allFirsts.length > 0
          ? allFirsts[i % allFirsts.length]
          : firstName.trim() || acc.displayName.split(' ')[0] || '';
      const l =
        applyScope === 'bulk' && useRandomFromTemplates && allLasts.length > 0
          ? allLasts[(i * 3) % allLasts.length]
          : lastName.trim();
      const rawBio =
        applyScope === 'bulk' && useRandomFromTemplates && allBios.length > 0
          ? allBios[i % allBios.length]
          : bio.trim();
      const finalBio = applyAutomationDisclosure(rawBio, automationDisclosure);
      const u =
        applyScope === 'single'
          ? username.trim()
          : (acc.username || '').replace(/^@/, '') || generateUniqueUsername(f || 'acc', l || 'ops', existingUsernames, 100 + i);
      const safety = validateProfileSafety({ firstName: f, lastName: l, username: u, bio: finalBio });
      return {
        accountId: acc.id,
        phone: acc.phone,
        firstName: f,
        lastName: l,
        username: u,
        bio: finalBio,
        birthdate: birthdate.trim(),
        personalChannel: personalChannel.trim(),
        avatarBase64: applyScope === 'single' ? avatarBase64 || undefined : undefined,
        warning: safety.warnings[0],
        error: safety.errors[0],
      };
    });
  };

  const handleApplyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!safetyValidation.valid) {
      setErrorMsg(safetyValidation.errors[0] || 'بيانات الملف الشخصي لا تطابق شروط الأمان.');
      return;
    }

    if (draftMode) {
      const preview = buildDraftPreview();
      if (preview.length === 0) {
        setErrorMsg('لا توجد حسابات مستهدفة لإنشاء المسودة.');
        return;
      }
      setDraftItems(preview);
      setNotice(`تم تجهيز مسودة لـ ${preview.length} حساب. راجع البيانات في الجدول أدناه ثم اضغط «تنفيذ المسودة المعتمدة».`);
      return;
    }

    const finalBio = applyAutomationDisclosure(bio.trim(), automationDisclosure);
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      if (applyScope === 'bulk') {
        if (selectedIds.length === 0 && !confirmAllBulkStudio) {
          throw new Error('حدد حسابات من الجدول أو فعّل خيار «تطبيق على كل الحسابات» أولاً.');
        }
        const ids = selectedIds.length > 0 ? selectedIds : accounts.map((a) => a.id);
        if (ids.length === 0) throw new Error('لا توجد حسابات مستهدفة.');
        const res = await apiFetch('/api/accounts-hub/bulk-profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accountIds: ids,
            firstName: firstName.trim() || undefined,
            lastName: lastName.trim() || undefined,
            bio: finalBio || undefined,
            birthdate: birthdate.trim() || undefined,
            personalChannel: personalChannel.trim() || undefined,
            useRandomFromTemplates,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'فشل التطبيق الجماعي.');
        const okCount = (data.results ?? []).filter((r: { ok: boolean }) => r.ok).length;
        const truncNote =
          typeof data.truncatedCount === 'number' && data.truncatedCount > 0
            ? ` (تم تخطي ${data.truncatedCount} حساب إضافي)`
            : '';
        await onRefreshState();
        setNotice(`تم تحديث الملف الشخصي لـ ${okCount} من ${data.results?.length ?? 0} حساب دفعة واحدة.${truncNote}`);
      } else {
        if (!selectedAccount) throw new Error('اختر حساباً أولاً.');
        const res = await apiFetch(`/api/accounts-hub/accounts/${selectedAccount.id}/profile-full`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            username: username.trim(),
            bio: finalBio,
            birthdate: birthdate.trim() || null,
            personalChannel: personalChannel.trim() || null,
            avatarBase64,
            removeAllAvatars,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'فشل تحديث الملف الشخصي.');
        await onRefreshState();
        await loadAccountStudioExtras(selectedAccount.id);
        setAvatarBase64(null);
        setNotice(`تم إرسال جميع تعديلات الملف الشخصي لحساب ${selectedAccount.displayName} دفعة واحدة إلى تيليغرام.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الملف الشخصي.');
    } finally {
      setBusy(false);
    }
  };

  const handleCommitDraftItems = async () => {
    if (draftItems.length === 0) return;
    const blocking = draftItems.find((d) => !validateProfileSafety(d).valid);
    if (blocking) {
      setErrorMsg(`يوجد خطأ أمان في حساب ${blocking.phone}: ${validateProfileSafety(blocking).errors[0]}`);
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    let okCount = 0;
    try {
      for (let i = 0; i < draftItems.length; i++) {
        const item = draftItems[i];
        const res = await apiFetch(`/api/accounts-hub/accounts/${item.accountId}/profile-full`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firstName: item.firstName,
            lastName: item.lastName,
            username: item.username,
            bio: item.bio,
            birthdate: item.birthdate || null,
            personalChannel: item.personalChannel || null,
            avatarBase64: item.avatarBase64 || null,
            removeAllAvatars,
          }),
        });
        if (res.ok) okCount += 1;
        if (slowModeDelayMs > 0 && i < draftItems.length - 1) {
          await new Promise((r) => setTimeout(r, slowModeDelayMs));
        }
      }
      await onRefreshState();
      if (selectedAccount) await loadAccountStudioExtras(selectedAccount.id);
      setDraftItems([]);
      setAvatarBase64(null);
      setNotice(`تم اعتماد وتنفيذ مسودة ${okCount} من أصل ${draftItems.length} حساب بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تنفيذ المسودة.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadExtraPhoto = async (file: File | null) => {
    if (!file || !selectedAccount) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      setBusy(true);
      setErrorMsg('');
      try {
        const res = await apiFetch(`/api/accounts-hub/accounts/${selectedAccount.id}/photos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imagesBase64: [reader.result] }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'تعذر رفع الصورة.');
        if (Array.isArray(data.duplicateMatches)) setDuplicateMatches(data.duplicateMatches);
        await onRefreshState();
        await loadAccountStudioExtras(selectedAccount.id);
        setNotice('تمت إضافة الصورة إلى معرض صور الحساب على تيليغرام.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'فشل رفع الصورة.');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDeleteGalleryPhoto = async (photoId: string) => {
    if (!selectedAccount) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${selectedAccount.id}/photos/${photoId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حذف الصورة.');
      await onRefreshState();
      await loadAccountStudioExtras(selectedAccount.id);
      setNotice('تم حذف الصورة من حساب تيليغرام.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حذف الصورة.');
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackProfile = async (historyId: string) => {
    if (!selectedAccount) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/accounts-hub/accounts/${selectedAccount.id}/profile-rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historyId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فشل التراجع عن التعديل.');
      await onRefreshState();
      await loadAccountStudioExtras(selectedAccount.id);
      setNotice('تمت استعادة نسخة الملف الشخصي السابقة بنجاح.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر التراجع.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePrivacy = async () => {
    setBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      if (applyScope === 'bulk') {
        if (selectedIds.length === 0 && !confirmAllBulkStudio) {
          throw new Error('حدد حسابات من الجدول أو فعّل خيار «تطبيق على كل الحسابات» أولاً.');
        }
        const ids = selectedIds.length > 0 ? selectedIds : accounts.map((a) => a.id);
        if (ids.length === 0) throw new Error('لا توجد حسابات مستهدفة.');
        const res = await apiFetch('/api/accounts-hub/bulk-privacy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountIds: ids, privacy }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'فشل تطبيق الخصوصية الجماعي.');
        const okCount = (data.results ?? []).filter((r: { ok: boolean }) => r.ok).length;
        const truncNote =
          typeof data.truncatedCount === 'number' && data.truncatedCount > 0
            ? ` (تم تخطي ${data.truncatedCount} حساب إضافي)`
            : '';
        await onRefreshState();
        setNotice(`تم تطبيق قواعد الخصوصية على ${okCount} حساب.${truncNote}`);
      } else {
        if (!selectedAccount) throw new Error('اختر حساباً أولاً.');
        const res = await apiFetch(`/api/accounts-hub/accounts/${selectedAccount.id}/privacy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(privacy),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'فشل تحديث الخصوصية.');
        await onRefreshState();
        setNotice(`تم تحديث قواعد الخصوصية لحساب ${selectedAccount.displayName} على تيليغرام.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث الخصوصية.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setTplBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/accounts-hub/profile-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tplName.trim(),
          kind: tplKind,
          gender: tplGender,
          firstNames: tplFirsts
            .split(/[\n,،]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          lastNames: tplLasts
            .split(/[\n,،]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          bioTemplates: tplBios
            .split(/\n+/)
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ القالب.');
      await onRefreshState();
      setTplName('');
      setTplFirsts('');
      setTplLasts('');
      setTplBios('');
      setNotice(`تم حفظ قالب الهوية «${data.template?.name ?? ''}».`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل إنشاء القالب.');
    } finally {
      setTplBusy(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    setTplBusy(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/accounts-hub/profile-templates/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حذف قالب الهوية.');
      await onRefreshState();
      setNotice('تم حذف قالب الهوية.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل حذف قالب الهوية.');
    } finally {
      setTplBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* AI Profile Generator + Target Scope */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserCog className="w-5 h-5 text-sky-700" />
              <span>استوديو الملف الشخصي الكامل ووضع المسودة</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              جهّز كل تعديلات الاسم والمعرف والنبذة وتاريخ الميلاد والقناة الشخصية والصورة ثم أرسلها دفعة واحدة لتفادي استهلاك الحدود
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setApplyScope('single')}
              className={`min-h-[34px] px-3 rounded-md font-semibold ${
                applyScope === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              حساب محدد
            </button>
            <button
              type="button"
              onClick={() => setApplyScope('bulk')}
              className={`min-h-[34px] px-3 rounded-md font-semibold ${
                applyScope === 'bulk' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              تطبيق جماعي ({selectedIds.length > 0 ? selectedIds.length : accounts.length})
            </button>
          </div>
        </div>

        {/* AI Generator Bar */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs">
          <div>
            <label htmlFor="ai-niche" className="block font-semibold text-slate-700 mb-1">
              مجال الهوية (AI)
            </label>
            <input
              id="ai-niche"
              type="text"
              value={aiNiche}
              onChange={(e) => setAiNiche(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white"
            />
          </div>
          <div>
            <label htmlFor="ai-gender" className="block font-semibold text-slate-700 mb-1">
              الجنس
            </label>
            <select
              id="ai-gender"
              value={aiGender}
              onChange={(e) => setAiGender(e.target.value as 'any' | 'male' | 'female')}
              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="any">متنوع</option>
              <option value="male">ذكر</option>
              <option value="female">أنثى</option>
            </select>
          </div>
          <div>
            <label htmlFor="ai-lang" className="block font-semibold text-slate-700 mb-1">
              اللغة
            </label>
            <select
              id="ai-lang"
              value={aiLang}
              onChange={(e) => setAiLang(e.target.value as 'ar' | 'en')}
              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </div>
          <button
            type="button"
            disabled={aiBusy}
            onClick={handleGenerateAiProfile}
            className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-300" />
            <span>{aiBusy ? 'جاري التوليد...' : 'توليد هوية متكاملة بالذكاء الاصطناعي'}</span>
          </button>
        </div>
        {aiAvatarHint && (
          <div className="text-xs text-slate-600 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
            مقترح الصورة الشخصية المولد: <strong className="text-slate-900">{aiAvatarHint}</strong>
          </div>
        )}

        {/* B8: Bulk Folder Avatars + TXT Names/Bios Importer with SSE Progress */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <Images className="w-4 h-4 text-sky-700" />
              <span>محرر البروفايل الجماعي بالملفات والمجلدات (توزيع صور مختلفة لكل حساب)</span>
            </div>
            <span className="text-slate-500">
              المستهدف: {selectedIds.length > 0 ? selectedIds.length : accounts.length} حساب
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="min-h-[38px] px-3 rounded-lg border border-dashed border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer font-semibold">
              <ImagePlus className="w-3.5 h-3.5 text-sky-700" />
              <span>{bulkAvatars.length > 0 ? `تم تحميل ${bulkAvatars.length} صورة` : 'رفع مجلد / صور متعددة'}</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => void handleBulkImagesUpload(e.target.files)}
                className="hidden"
              />
            </label>
            <label className="min-h-[38px] px-3 rounded-lg border border-dashed border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer font-semibold">
              <span>{bulkNames.length > 0 ? `أسماء: ${bulkNames.length} سطر` : 'استيراد أسماء (.txt)'}</span>
              <input
                type="file"
                accept=".txt"
                onChange={(e) => void handleTxtLinesUpload(e.target.files?.[0] ?? null, setBulkNames)}
                className="hidden"
              />
            </label>
            <label className="min-h-[38px] px-3 rounded-lg border border-dashed border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer font-semibold">
              <span>{bulkBios.length > 0 ? `نبذ: ${bulkBios.length} سطر` : 'استيراد نبذ (.txt)'}</span>
              <input
                type="file"
                accept=".txt"
                onChange={(e) => void handleTxtLinesUpload(e.target.files?.[0] ?? null, setBulkBios)}
                className="hidden"
              />
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={30}
                aria-label="تأخير بين الحسابات بالثواني"
                value={bulkDelaySec}
                onChange={(e) => setBulkDelaySec(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 min-h-[38px] px-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunBulkStudio()}
                className="flex-1 min-h-[38px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold"
              >
                توزيع وتطبيق
              </button>
            </div>
          </div>
          {selectedIds.length === 0 && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-800 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmAllBulkStudio}
                onChange={(e) => setConfirmAllBulkStudio(e.target.checked)}
              />
              <span>أؤكد رغبتي في التطبيق الجماعي على كل الحسابات ({accounts.length})</span>
            </label>
          )}
          {bulkTxtSafetyWarning && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">
              {bulkTxtSafetyWarning}
            </div>
          )}
          {bulkProgress && bulkProgress.total > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-semibold text-sky-900">
                <span dir="ltr">{bulkProgress.phone}</span>
                <span className="font-mono-tabular">{bulkProgress.index} / {bulkProgress.total}</span>
              </div>
              <div className="w-full h-2 rounded-full bg-sky-200 overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all"
                  style={{ width: `${Math.round((bulkProgress.index / bulkProgress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Main Profile Form */}
        <form onSubmit={handleApplyProfile} className="space-y-4">
          {applyScope === 'single' ? (
            <div>
              <label htmlFor="prof-target-acc" className="block text-xs font-semibold text-slate-700 mb-1">
                الحساب المستهدف
              </label>
              <select
                id="prof-target-acc"
                value={targetAccountId}
                onChange={(e) => setTargetAccountId(e.target.value)}
                className="w-full sm:max-w-md min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
              >
                {accounts.length === 0 && <option value="">لا توجد حسابات مسجلة</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone}) {a.hasConnectedSession ? '' : '— غير متصل'}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={useRandomFromTemplates}
                onChange={(e) => setUseRandomFromTemplates(e.target.checked)}
              />
              <span>توزيع أسماء ونبذ عشوائية متفردة من قوالب الهوية على كل حساب تلقائياً</span>
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label htmlFor="stu-first" className="block font-semibold text-slate-700 mb-1">
                الاسم الأول
              </label>
              <input
                id="stu-first"
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label htmlFor="stu-last" className="block font-semibold text-slate-700 mb-1">
                الاسم الأخير
              </label>
              <input
                id="stu-last"
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="stu-user" className="block font-semibold text-slate-700">
                  اسم المستخدم (بدون @)
                </label>
                {applyScope === 'single' && (
                  <button
                    type="button"
                    onClick={() =>
                      setUsername(
                        generateUniqueUsername(
                          firstName || selectedAccount?.displayName || 'acct',
                          lastName || 'ops',
                          accounts.map((a) => a.username),
                          Math.floor(100 + Math.random() * 899)
                        )
                      )
                    }
                    className="text-[11px] text-sky-700 hover:underline font-semibold flex items-center gap-1"
                  >
                    <Wand2 className="w-3 h-3" />
                    <span>توليد فريد</span>
                  </button>
                )}
              </div>
              <input
                id="stu-user"
                type="text"
                dir="ltr"
                disabled={applyScope === 'bulk'}
                placeholder={applyScope === 'bulk' ? 'يولّد تلقائياً عند الحاجة في المسودة' : 'username_123'}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left disabled:bg-slate-100"
              />
              {!usernameValidation.valid && username.trim() && (
                <p className="text-[11px] text-rose-700 mt-1">{usernameValidation.reason}</p>
              )}
            </div>
            <div>
              <label htmlFor="stu-birth" className="block font-semibold text-slate-700 mb-1">
                تاريخ الميلاد
              </label>
              <input
                id="stu-birth"
                type="date"
                dir="ltr"
                value={birthdate}
                onChange={(e) => setBirthdate(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono-tabular"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="stu-chan" className="block font-semibold text-slate-700 mb-1">
                القناة الشخصية المرتبطة بالملف (Personal Channel)
              </label>
              <input
                id="stu-chan"
                type="text"
                dir="ltr"
                placeholder="@my_channel"
                value={personalChannel}
                onChange={(e) => setPersonalChannel(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono-tabular text-left"
              />
            </div>
          </div>

          <div className="text-xs">
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="stu-bio" className="font-semibold text-slate-700">
                النبذة التعريفية (Bio — حد تيليغرام 70 حرفاً)
              </label>
              <span
                className={`font-mono-tabular font-semibold ${
                  bioValidation.valid ? 'text-slate-500' : 'text-rose-700'
                }`}
              >
                {bioLength} / 70
              </span>
            </div>
            <textarea
              id="stu-bio"
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="اكتب النبذة التعريفية..."
              className={`w-full p-3 rounded-lg border text-xs ${
                bioValidation.valid ? 'border-slate-300' : 'border-rose-500 bg-rose-50/40'
              }`}
            />
            {!bioValidation.valid && <p className="text-rose-700 mt-1">{bioValidation.reason}</p>}
          </div>

          {!safetyValidation.valid && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {safetyValidation.errors[0]}
            </div>
          )}

          {applyScope === 'single' && (
            <div className="space-y-3 p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
                  <ImagePlus className="w-4 h-4 text-sky-700" />
                  <span>رفع صورة شخصية جديدة</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => handleAvatarFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <button
                  type="button"
                  onClick={handleGenerateCanvasAvatar}
                  className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-sky-700" />
                  <span>توليد صورة PNG (Canvas)</span>
                </button>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-700">
                  <input
                    type="checkbox"
                    checked={removeAllAvatars}
                    onChange={(e) => {
                      setRemoveAllAvatars(e.target.checked);
                      if (e.target.checked) setAvatarBase64(null);
                    }}
                  />
                  <span>إزالة جميع الصور الحالية</span>
                </label>
              </div>
              {avatarBase64 && (
                <div className="flex items-center gap-3 pt-1">
                  <img src={avatarBase64} alt="معاينة الصورة" className="w-12 h-12 rounded-xl border border-slate-300 object-cover" />
                  <span className="text-emerald-700 font-semibold">تم تجهيز الصورة الجديدة للرفع</span>
                </div>
              )}
              {duplicateMatches.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  تنبيه تكرار بصمة الصورة: نفس الصورة مستخدمة لدى{' '}
                  {duplicateMatches.map((m) => `${m.displayName} (${m.phone})`).join('، ')}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={draftMode} onChange={(e) => setDraftMode(e.target.checked)} />
                <span>تفعيل وضع المسودة (مراجعة وتعديل كل حساب قبل الإرسال)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={automationDisclosure}
                  onChange={(e) => setAutomationDisclosure(e.target.checked)}
                />
                <span>إضافة إفصاح [حساب آلي] في النبذة</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={busy || accounts.length === 0 || !safetyValidation.valid}
              className="min-h-[42px] px-5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {busy
                ? 'جاري الإرسال...'
                : draftMode
                ? 'تجهيز ومعاينة المسودة'
                : 'حفظ دفعة واحدة إلى تيليغرام'}
            </button>
          </div>
        </form>

        {/* Interactive Draft Review & Per-Account Override Table */}
        {draftItems.length > 0 && (
          <div className="border border-sky-200 rounded-xl overflow-hidden bg-sky-50/30 space-y-3 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900">
                  جدول مراجعة المسودة قبل التنفيذ ({draftItems.length} حساب)
                </div>
                <div className="text-slate-600">
                  يمكنك تعديل أي حقل لكل حساب على حدة وتحديد فاصل الأمان الزمني ثم اعتماد الإرسال
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="slow-mode-delay" className="text-slate-700 font-semibold">
                  الوضع البطيء الآمن:
                </label>
                <select
                  id="slow-mode-delay"
                  value={slowModeDelayMs}
                  onChange={(e) => setSlowModeDelayMs(Number(e.target.value))}
                  className="min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-mono-tabular"
                >
                  <option value={0}>فوري (0ms)</option>
                  <option value={1500}>آمن (1.5ث بين الحسابات)</option>
                  <option value={3000}>محافظ (3ث بين الحسابات)</option>
                </select>
                <button
                  type="button"
                  onClick={() => setDraftItems([])}
                  className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700"
                >
                  مسح المسودة
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCommitDraftItems}
                  className="min-h-[34px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                >
                  تنفيذ المسودة المعتمدة إلى تيليغرام
                </button>
              </div>
            </div>

            <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3">الحساب</th>
                    <th className="py-2 px-3">الاسم الأول / الأخير</th>
                    <th className="py-2 px-3">المعرّف (@)</th>
                    <th className="py-2 px-3">النبذة التعريفية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {draftItems.map((item, idx) => (
                    <tr key={item.accountId}>
                      <td className="py-2 px-3 font-mono-tabular text-slate-700" dir="ltr">
                        {item.phone}
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={item.firstName}
                            onChange={(e) => {
                              const next = [...draftItems];
                              next[idx] = { ...item, firstName: e.target.value };
                              setDraftItems(next);
                            }}
                            className="w-24 px-2 py-1 rounded border border-slate-300"
                          />
                          <input
                            type="text"
                            value={item.lastName}
                            onChange={(e) => {
                              const next = [...draftItems];
                              next[idx] = { ...item, lastName: e.target.value };
                              setDraftItems(next);
                            }}
                            className="w-24 px-2 py-1 rounded border border-slate-300"
                          />
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          dir="ltr"
                          value={item.username}
                          onChange={(e) => {
                            const next = [...draftItems];
                            next[idx] = { ...item, username: e.target.value };
                            setDraftItems(next);
                          }}
                          className="w-36 px-2 py-1 rounded border border-slate-300 font-mono-tabular text-left"
                        />
                      </td>
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          maxLength={70}
                          value={item.bio}
                          onChange={(e) => {
                            const next = [...draftItems];
                            next[idx] = { ...item, bio: e.target.value };
                            setDraftItems(next);
                          }}
                          className="w-full min-w-[200px] px-2 py-1 rounded border border-slate-300"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Multi-Photo Gallery & Profile Rollback History (Single Scope) */}
        {applyScope === 'single' && selectedAccount && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
            <div className="border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Images className="w-4 h-4 text-sky-700" />
                  <span>معرض صور الحساب ({accountPhotos.length})</span>
                </span>
                <label className="min-h-[30px] px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة صورة للمعرض</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => void handleUploadExtraPhoto(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              {accountPhotos.length === 0 ? (
                <div className="text-slate-500 py-3 text-center">
                  لا توجد صور شخصية مسجلة أو الجلسة غير متصلة حالياً.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {accountPhotos.map((p) => (
                    <div
                      key={p.id}
                      className="px-3 py-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                    >
                      <div className="font-mono-tabular text-slate-700" dir="ltr">
                        Photo #{p.id} {p.isCurrent ? '(الحالية)' : ''} · DC{p.dcId}
                      </div>
                      {confirmDeletePhotoId === p.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              await handleDeleteGalleryPhoto(p.id);
                              setConfirmDeletePhotoId(null);
                            }}
                            className="text-white bg-rose-600 hover:bg-rose-700 px-2 py-0.5 rounded font-semibold"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePhotoId(null)}
                            className="text-slate-600 hover:underline"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeletePhotoId(p.id)}
                          className="text-rose-700 hover:underline font-semibold"
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <History className="w-4 h-4 text-sky-700" />
                <span>سجل التعديلات والتراجع الفوري ({profileHistory.length})</span>
              </div>
              {profileHistory.length === 0 ? (
                <div className="text-slate-500 py-3 text-center">
                  لا توجد نسخ تاريخية بعد — يُحفظ سجل تلقائياً قبل أي تعديل.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {profileHistory.map((h) => (
                    <div
                      key={h.id}
                      className="px-3 py-2 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {[h.firstName, h.lastName].filter(Boolean).join(' ') || 'بدون اسم'}
                        </div>
                        <div className="text-slate-500 truncate">{h.bio || 'بدون نبذة'}</div>
                      </div>
                      {confirmRollbackId === h.id ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              await handleRollbackProfile(h.id);
                              setConfirmRollbackId(null);
                            }}
                            className="min-h-[28px] px-2.5 rounded bg-sky-700 text-white font-semibold"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRollbackId(null)}
                            className="min-h-[28px] px-2 rounded border border-slate-300 font-semibold"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmRollbackId(h.id)}
                          className="min-h-[28px] px-2.5 rounded border border-slate-300 hover:bg-slate-50 font-semibold flex items-center gap-1 shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>استرجاع</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bulk Privacy Studio */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-sky-700" />
              <span>محرك الخصوصية الشامل (Privacy Controls)</span>
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              تطبيق سياسة خصوصية موحدة على الحساب المحدد أو الحسابات المحددة جماعياً
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {PRIVACY_LABELS.map((item) => (
            <div key={item.key} className="p-3 rounded-lg border border-slate-200 space-y-1.5">
              <label htmlFor={`studio-priv-${item.key}`} className="block font-semibold text-slate-800">
                {item.label}
              </label>
              <select
                id={`studio-priv-${item.key}`}
                value={privacy[item.key]}
                onChange={(e) =>
                  setPrivacy({
                    ...privacy,
                    [item.key]: e.target.value as AccountPrivacySettings['phoneNumber'],
                  })
                }
                className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="everybody">الجميع (Everybody)</option>
                <option value="contacts">جهات الاتصال فقط (Contacts)</option>
                <option value="nobody">لا أحد (Nobody)</option>
              </select>
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={busy || accounts.length === 0}
            onClick={handleSavePrivacy}
            className="min-h-[40px] px-5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {applyScope === 'bulk' ? 'تطبيق الخصوصية جماعياً' : 'حفظ الخصوصية للحساب المحدد'}
          </button>
        </div>
      </div>

      {/* Name Lists & Bio Templates */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-bold text-slate-900">قوائم الأسماء وقوالب النبذ والشخصيات</h3>
        <form onSubmit={handleCreateTemplate} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label htmlFor="tpl-name" className="block font-semibold text-slate-700 mb-1">
              اسم القالب
            </label>
            <input
              id="tpl-name"
              type="text"
              required
              placeholder="قائمة أسماء خليجية"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label htmlFor="tpl-kind" className="block font-semibold text-slate-700 mb-1">
              النوع
            </label>
            <select
              id="tpl-kind"
              value={tplKind}
              onChange={(e) => setTplKind(e.target.value as AccountProfileTemplate['kind'])}
              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="full_persona">شخصية متكاملة</option>
              <option value="name_list">قائمة أسماء</option>
              <option value="bio_template">قوالب نبذة</option>
            </select>
          </div>
          <div>
            <label htmlFor="tpl-gender" className="block font-semibold text-slate-700 mb-1">
              الفئة
            </label>
            <select
              id="tpl-gender"
              value={tplGender}
              onChange={(e) => setTplGender(e.target.value as 'any' | 'male' | 'female')}
              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="any">عام</option>
              <option value="male">ذكور</option>
              <option value="female">إناث</option>
            </select>
          </div>
          <div>
            <label htmlFor="tpl-firsts" className="block font-semibold text-slate-700 mb-1">
              الأسماء الأولى (مفصولة بفاصلة)
            </label>
            <input
              id="tpl-firsts"
              type="text"
              placeholder="سعد, خالد, فهد, عمر"
              value={tplFirsts}
              onChange={(e) => setTplFirsts(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label htmlFor="tpl-lasts" className="block font-semibold text-slate-700 mb-1">
              الأسماء الأخيرة (مفصولة بفاصلة)
            </label>
            <input
              id="tpl-lasts"
              type="text"
              placeholder="القحطاني, العتيبي, الدوسري"
              value={tplLasts}
              onChange={(e) => setTplLasts(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label htmlFor="tpl-bios" className="block font-semibold text-slate-700 mb-1">
              قوالب النبذة (سطر لكل نبذة)
            </label>
            <textarea
              id="tpl-bios"
              rows={2}
              placeholder="استشارات تسويق وتجارة إلكترونية"
              value={tplBios}
              onChange={(e) => setTplBios(e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-300"
            />
          </div>
          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={tplBusy}
              className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tplBusy ? 'جاري الحفظ...' : 'حفظ قالب الهوية'}</span>
            </button>
          </div>
        </form>

        <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
          {profileTemplates.length === 0 ? (
            <div className="p-5 text-center text-xs text-slate-500">
              لا توجد قوالب محفوظة بعد. أضف قائمة أسماء ونبذ لتوزيعها تلقائياً على الحسابات.
            </div>
          ) : (
            profileTemplates.map((tpl) => (
              <div key={tpl.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {tpl.name} · <span className="text-sky-700">{tpl.kind}</span>
                  </div>
                  <div className="text-slate-600">
                    أسماء أولى ({tpl.firstNames.length}) · أسماء أخيرة ({tpl.lastNames.length}) · نبذ ({tpl.bioTemplates.length})
                  </div>
                </div>
                {confirmDeleteTplId === tpl.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={tplBusy}
                      onClick={async () => {
                        await handleDeleteTemplate(tpl.id);
                        setConfirmDeleteTplId(null);
                      }}
                      className="min-h-[30px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
                    >
                      تأكيد الحذف
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTplId(null)}
                      className="min-h-[30px] px-2 rounded-lg border border-slate-300 hover:bg-slate-50 font-semibold"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteTplId(tpl.id)}
                    aria-label={`حذف قالب ${tpl.name}`}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
