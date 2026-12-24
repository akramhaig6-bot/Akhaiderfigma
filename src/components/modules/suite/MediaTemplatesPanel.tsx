import React, { useCallback, useEffect, useState } from 'react';
import { Mic, Send, Trash2, Upload, Video } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import type { TelegramAccount } from '../../../types/omni';

interface MediaTemplate {
  id: string;
  name: string;
  mediaType: 'voice' | 'video_note' | 'audio' | 'video';
  mimeType: string;
  fileName: string;
  durationSec: number;
  sizeBytes: number;
  captionTemplate: string;
  createdAt: string;
}

export const MediaTemplatesPanel: React.FC<{ accounts: TelegramAccount[] }> = ({ accounts }) => {
  const connected = accounts.filter((a) => a.hasConnectedSession);
  const [templates, setTemplates] = useState<MediaTemplate[]>([]);
  const [name, setName] = useState('');
  const [mediaType, setMediaType] = useState<'voice' | 'video_note' | 'audio' | 'video'>('voice');
  const [durationSec, setDurationSec] = useState(10);
  const [captionTemplate, setCaptionTemplate] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sendAccountId, setSendAccountId] = useState('');
  const [sendTarget, setSendTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadTemplates = useCallback(async () => {
    try {
      const res = await apiFetch('/api/suite-ext/media-templates');
      if (res.ok) {
        const data = await res.json();
        setTemplates(data.templates || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('اختر ملف صوت أو فيديو أولاً.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذرت قراءة الملف.'));
        reader.readAsDataURL(selectedFile);
      });
      const res = await apiFetch('/api/suite-ext/media-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mediaType,
          mimeType: selectedFile.type || (mediaType === 'voice' ? 'audio/ogg' : 'video/mp4'),
          fileName: selectedFile.name,
          base64Data,
          durationSec,
          captionTemplate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ القالب.');
      setName('');
      setSelectedFile(null);
      setCaptionTemplate('');
      setNotice('تم حفظ قالب الوسائط بنجاح.');
      await loadTemplates();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الرفع.');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async (templateId: string) => {
    const accId = sendAccountId || connected[0]?.id || '';
    if (!accId || !sendTarget.trim()) {
      setError('اختر حساباً متصلاً وأدخل وجهة الإرسال (@username أو ID).');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/suite-ext/media-templates/${templateId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: accId, targetPeer: sendTarget }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر الإرسال.');
      setNotice(`تم إرسال القالب بنجاح (#${data.messageId}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الإرسال.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/suite-ext/media-templates/${id}`, { method: 'DELETE' });
      await loadTemplates();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <form onSubmit={handleUpload} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Mic className="w-5 h-5 text-sky-600" />
          <h2 className="text-base font-semibold text-slate-900">مكتبة الرسائل الصوتية والفيديو الدائري (Voice &amp; Video Notes)</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="اسم القالب (مثلاً: ترحيب صوتي)"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
          />
          <select
            value={mediaType}
            onChange={(e) => setMediaType(e.target.value as 'voice' | 'video_note' | 'audio' | 'video')}
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
          >
            <option value="voice">رسالة صوتية (Voice Note - OGG/OPUS)</option>
            <option value="video_note">فيديو دائري (Round Video Note - MP4)</option>
            <option value="audio">ملف صوتي عادي (MP3/M4A)</option>
            <option value="video">فيديو عادي (MP4/WebM)</option>
          </select>
          <input
            type="number"
            min={1}
            max={600}
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
            placeholder="المدة بالثواني"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          <label className="min-h-[42px] px-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center gap-2 text-xs text-slate-700 cursor-pointer hover:bg-slate-100">
            <Upload className="w-4 h-4 text-sky-600" />
            <span className="truncate">{selectedFile ? `${selectedFile.name} (${Math.round(selectedFile.size / 1024)} KB)` : 'اختر ملف (حد أقصى 18MB)'}</span>
            <input
              type="file"
              accept="audio/*,video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            />
          </label>
          <input
            type="text"
            value={captionTemplate}
            onChange={(e) => setCaptionTemplate(e.target.value)}
            placeholder="وصف اختياري (للملفات العادية فقط)"
            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
          />
        </div>

        <button type="submit" disabled={busy || !selectedFile} className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold">
          حفظ قالب الوسائط
        </button>

        {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
        {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
      </form>

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">القوالب المحفوظة ({templates.length})</h3>
          <div className="flex flex-wrap gap-2">
            <select value={sendAccountId || connected[0]?.id || ''} onChange={(e) => setSendAccountId(e.target.value)} className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs bg-white">
              {connected.length === 0 && <option value="">لا يوجد حساب متصل</option>}
              {connected.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
            </select>
            <input
              type="text"
              dir="ltr"
              value={sendTarget}
              onChange={(e) => setSendTarget(e.target.value)}
              placeholder="@target_user أو @group"
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 text-xs text-left"
            />
          </div>
        </div>

        {templates.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد قوالب صوت أو فيديو دائري بعد.</p>
        ) : (
          <div className="space-y-2">
            {templates.map((t) => (
              <div key={t.id} className="border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  {t.mediaType === 'video_note' || t.mediaType === 'video' ? (
                    <Video className="w-4 h-4 text-sky-600" />
                  ) : (
                    <Mic className="w-4 h-4 text-emerald-600" />
                  )}
                  <div>
                    <p className="font-semibold text-slate-900">{t.name}</p>
                    <p className="text-slate-500 font-mono-tabular">
                      {t.mediaType} · {Math.round(t.sizeBytes / 1024)} KB · {t.durationSec}s
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || connected.length === 0}
                    onClick={() => void handleSend(t.id)}
                    className="min-h-[34px] px-3 rounded-lg bg-slate-900 disabled:opacity-50 text-white font-semibold flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" /> إرسال
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(t.id)}
                    aria-label="حذف"
                    className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
