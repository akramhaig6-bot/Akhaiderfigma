import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileBarChart2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../../lib/apiClient';
import type { ScrapeExtractOptions, ScrapeJobRecord } from '../../../types/omni';

const STATUS_AR: Record<string, string> = {
  pending: 'بالانتظار',
  running: 'جارٍ التنفيذ',
  paused: 'متوقف مؤقتاً',
  completed: 'مكتمل',
  partial: 'مكتمل جزئياً',
  failed: 'فشل',
  cancelled: 'ملغى',
};

const STATUS_CLASS: Record<string, string> = {
  pending: 'bg-slate-100 text-slate-700',
  running: 'bg-sky-50 text-sky-700',
  paused: 'bg-amber-50 text-amber-800',
  completed: 'bg-emerald-50 text-emerald-700',
  partial: 'bg-amber-50 text-amber-800',
  failed: 'bg-rose-50 text-rose-700',
  cancelled: 'bg-slate-100 text-slate-500',
};

const ENGAGEMENT_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'commenters', label: 'المعلّقون' },
  { key: 'reactors', label: 'المتفاعلون' },
  { key: 'senders', label: 'المرسلون' },
  { key: 'mentioned', label: 'المذكورون' },
];

function parseCheckpointProgress(job: ScrapeJobRecord): { done: number; total: number; errors: number } | null {
  if (!job.checkpointJson) return null;
  try {
    const parsed = JSON.parse(job.checkpointJson) as { completedTargets?: string[]; errors?: string[] };
    const done = Array.isArray(parsed.completedTargets) ? parsed.completedTargets.length : 0;
    const errors = Array.isArray(parsed.errors) ? parsed.errors.length : 0;
    if (done === 0 && errors === 0) return null;
    return { done, total: job.targets.length, errors };
  } catch {
    return null;
  }
}

interface ScraperJobsQueuePanelProps {
  onHandoff?: (target: 'adder' | 'messaging', payload?: { dbId?: string | null; leadIds?: string[] }) => void;
}

export const ScraperJobsQueuePanel: React.FC<ScraperJobsQueuePanelProps> = ({ onHandoff }) => {
  const [jobs, setJobs] = useState<ScrapeJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // C9: Live filter edit modal state
  const [editingJob, setEditingJob] = useState<ScrapeJobRecord | null>(null);
  const [draftFilters, setDraftFilters] = useState<ScrapeExtractOptions>({});
  const [blockedKeywordsInput, setBlockedKeywordsInput] = useState('');
  const [savingFilters, setSavingFilters] = useState(false);

  // C11: Post-scrape summary modal state
  const [summaryJob, setSummaryJob] = useState<ScrapeJobRecord | null>(null);

  // In-page delete confirmation (iframe-safe)
  const [confirmDeleteJob, setConfirmDeleteJob] = useState<ScrapeJobRecord | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const res = await apiFetch('/api/scraper-hub/jobs');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setJobs(data.jobs || []);
      } else {
        setErr(data.error || 'تعذر جلب المهام.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر جلب المهام.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const hasActiveJobs = jobs.some((j) => j.status === 'running' || j.status === 'pending');

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadJobs();
    }, 3500);
    return () => clearInterval(timer);
  }, [hasActiveJobs, loadJobs]);

  const act = async (jobId: string, action: 'pause' | 'resume' | 'cancel' | 'retry', body?: Record<string, unknown>) => {
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch(`/api/scraper-hub/jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'تعذر تنفيذ الإجراء على المهمة.');
      if (action === 'retry') {
        setMsg(body?.fullRestart ? 'تمت إعادة تشغيل المهمة بالكامل من الصفر.' : 'تمت متابعة المهمة من آخر نقطة حفظ (Checkpoint).');
      }
      await loadJobs();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل تنفيذ الإجراء.');
    }
  };

  const confirmRemove = async () => {
    if (!confirmDeleteJob) return;
    const job = confirmDeleteJob;
    setConfirmDeleteJob(null);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch(`/api/scraper-hub/jobs/${encodeURIComponent(job.id)}`, { method: 'DELETE' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'تعذر حذف المهمة.');
      setMsg(`تم حذف المهمة «${job.name}».`);
      await loadJobs();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'فشل حذف المهمة.');
    }
  };

  const openLiveFilterModal = (job: ScrapeJobRecord) => {
    setEditingJob(job);
    setDraftFilters({ ...(job.filters || {}) });
    setBlockedKeywordsInput(Array.isArray(job.filters?.blockedKeywords) ? job.filters.blockedKeywords.join(', ') : '');
  };

  const toggleDraftEngagement = (key: string) => {
    setDraftFilters((prev) => {
      const cur = Array.isArray(prev.engagementTypes) ? prev.engagementTypes : [];
      const next = cur.includes(key as never) ? cur.filter((x) => x !== key) : [...cur, key as never];
      return { ...prev, engagementTypes: next };
    });
  };

  const handleSaveLiveFilters = async () => {
    if (!editingJob) return;
    setSavingFilters(true);
    setErr('');
    setMsg('');
    try {
      const filtersToSave: ScrapeExtractOptions = {
        ...draftFilters,
        blockedKeywords: blockedKeywordsInput.split(/[,،]+/).map((s) => s.trim()).filter(Boolean),
      };
      const res = await apiFetch(`/api/scraper-hub/jobs/${encodeURIComponent(editingJob.id)}/filters`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: filtersToSave }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تحديث الفلاتر.');
      }
      setMsg(`تم تحديث فلاتر المهمة «${editingJob.name}» وسيُطبّق التغيير على الدفعات التالية.`);
      setEditingJob(null);
      await loadJobs();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر التحديث.');
    } finally {
      setSavingFilters(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">طابور تنفيذ مهام الجمع الخلفية</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {hasActiveJobs
              ? 'التحديث التلقائي مفعّل أثناء وجود مهام نشطة (كل 3.5 ثوانٍ)'
              : 'متابعة نقاط الحفظ (Checkpoints)، تعديل الفلاتر للمهام النشطة، وملخص ما بعد السحب والتسليم'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadJobs()}
          className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>تحديث</span>
        </button>
      </div>

      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{msg}</div>}

      {loading ? (
        <div className="text-center text-xs text-slate-500 py-8">جاري تحميل الطابور...</div>
      ) : jobs.length === 0 ? (
        <div className="text-center text-xs text-slate-500 py-10 border border-dashed border-slate-200 rounded-xl">
          لا توجد مهام جمع في الطابور بعد. أطلق أول مهمة من معالج 5.1.
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => {
            const cp = parseCheckpointProgress(job);
            const canEditFilters = job.status === 'pending' || job.status === 'running' || job.status === 'paused';
            const canRetry = job.status === 'failed' || job.status === 'partial' || job.status === 'cancelled';
            const pct = cp && cp.total > 0 ? Math.min(100, Math.round((cp.done / cp.total) * 100)) : 0;

            return (
              <div key={job.id} className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{job.name}</span>
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${STATUS_CLASS[job.status] || 'bg-slate-100'}`}>
                        {STATUS_AR[job.status] || job.status}
                      </span>
                      {job.dryRun && <span className="px-2 py-0.5 rounded text-[11px] bg-indigo-50 text-indigo-700 font-semibold">تجريبي</span>}
                      {job.pageCapHit && <span className="px-2 py-0.5 rounded text-[11px] bg-amber-50 text-amber-800">بلغ حد التصفح</span>}
                      {job.outputMode && job.outputMode !== 'merged' && (
                        <span className="px-2 py-0.5 rounded text-[11px] bg-slate-100 text-slate-700">{job.outputMode}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      الوضع: {job.mode} · الأهداف: {job.targets.length} · الحسابات: {job.accountIds.length} · الفترة: {job.timeWindow}
                      {cp ? ` · التقدم: ${cp.done}/${cp.total}` : ''}
                      {job.currentTarget ? ` · جاري: ${job.currentTarget}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canEditFilters && (
                      <button
                        type="button"
                        onClick={() => openLiveFilterModal(job)}
                        title="تعديل الفلاتر للدفعات التالية"
                        aria-label={`تعديل فلاتر ${job.name}`}
                        className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(job.status === 'completed' || job.status === 'partial') && (
                      <button
                        type="button"
                        onClick={() => setSummaryJob(job)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <FileBarChart2 className="w-3.5 h-3.5" />
                        <span>ملخص وتسليم</span>
                      </button>
                    )}
                    {job.status === 'running' && (
                      <button type="button" onClick={() => void act(job.id, 'pause')} aria-label={`إيقاف مؤقت ${job.name}`} className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-amber-700">
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {job.status === 'paused' && (
                      <button type="button" onClick={() => void act(job.id, 'resume')} aria-label={`استئناف ${job.name}`} className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-emerald-700">
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(job.status === 'running' || job.status === 'paused' || job.status === 'pending') && (
                      <button type="button" onClick={() => void act(job.id, 'cancel')} aria-label={`إلغاء ${job.name}`} className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-rose-700">
                        <Square className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canRetry && (
                      <>
                        <button
                          type="button"
                          onClick={() => void act(job.id, 'retry')}
                          aria-label={`متابعة ${job.name}`}
                          className="px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Play className="w-3 h-3" />
                          <span>متابعة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void act(job.id, 'retry', { fullRestart: true })}
                          aria-label={`إعادة كاملة ${job.name}`}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>إعادة كاملة</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteJob(job)}
                      aria-label={`حذف ${job.name}`}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-rose-50 text-slate-500 hover:text-rose-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {cp && cp.total > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>نقطة الحفظ (Checkpoint): {cp.done} من {cp.total} هدف</span>
                      <span className="font-mono-tabular">{pct}%</span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-sky-600 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs bg-slate-50 rounded-lg p-2.5">
                  <div>مجموع: <strong className="font-mono-tabular text-emerald-700">{job.collectedCount}</strong></div>
                  <div>مُثرى (Bio): <strong className="font-mono-tabular text-sky-700">{job.enrichedCount ?? 0}</strong></div>
                  <div>مستبعد: <strong className="font-mono-tabular text-amber-700">{job.excludedCount}</strong></div>
                  <div>مكرر: <strong className="font-mono-tabular text-slate-700">{job.duplicatedCount}</strong></div>
                  <div>أخطاء: <strong className="font-mono-tabular text-rose-700">{job.errorCount}</strong></div>
                </div>

                {job.previewSummary && (
                  <div className="text-[11px] bg-indigo-50/60 border border-indigo-100 rounded-lg p-2.5 text-indigo-900 flex flex-wrap gap-3">
                    <span>المفحوص: <strong>{job.previewSummary.totalScanned}</strong></span>
                    <span>بيوزرنيم: <strong>{job.previewSummary.withUsername}</strong></span>
                    <span>برقم هاتف: <strong>{job.previewSummary.withPhone}</strong></span>
                    <span>بصورة: <strong>{job.previewSummary.withPhoto}</strong></span>
                    <span>بوتات: <strong>{job.previewSummary.bots}</strong></span>
                    <span>Premium: <strong>{job.previewSummary.premium}</strong></span>
                  </div>
                )}

                {job.errorMessage && (
                  <div className="text-[11px] text-rose-700 bg-rose-50 rounded-lg px-2.5 py-1.5">{job.errorMessage}</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* C9: Live Filter Edit Modal */}
      {editingJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">تعديل الفلاتر للدفعات التالية — {editingJob.name}</h4>
              <button type="button" aria-label="إغلاق" onClick={() => setEditingJob(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              يُطبَّق التحديث تدريجياً على الدفعات القادمة دون إعادة تشغيل المهمة أو مسح السجلات المجمّعة سابقاً.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={draftFilters.excludeBots !== false} onChange={(e) => setDraftFilters({ ...draftFilters, excludeBots: e.target.checked })} />
                <span>استبعاد البوتات</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={Boolean(draftFilters.excludeAdmins)} onChange={(e) => setDraftFilters({ ...draftFilters, excludeAdmins: e.target.checked })} />
                <span>استبعاد المشرفين</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={Boolean(draftFilters.onlyWithUsername)} onChange={(e) => setDraftFilters({ ...draftFilters, onlyWithUsername: e.target.checked })} />
                <span>يوزرنيم فقط</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={Boolean(draftFilters.requirePhoto)} onChange={(e) => setDraftFilters({ ...draftFilters, requirePhoto: e.target.checked })} />
                <span>بصورة شخصية</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={Boolean(draftFilters.requirePhone)} onChange={(e) => setDraftFilters({ ...draftFilters, requirePhone: e.target.checked })} />
                <span>برقم هاتف</span>
              </label>
              <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200">
                <input type="checkbox" checked={Boolean(draftFilters.requireBio)} onChange={(e) => setDraftFilters({ ...draftFilters, requireBio: e.target.checked })} />
                <span>بـ Bio غير فارغ</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">الحد الأدنى للرسائل</label>
                <input
                  type="number"
                  min={0}
                  value={draftFilters.minMessagesCount ?? 0}
                  onChange={(e) => setDraftFilters({ ...draftFilters, minMessagesCount: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">عمق فحص المنشورات</label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  value={draftFilters.scanDepthPosts ?? 100}
                  onChange={(e) => setDraftFilters({ ...draftFilters, scanDepthPosts: Math.max(10, Number(e.target.value) || 100) })}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">فلتر التفاعل (Emoji)</label>
                <input
                  type="text"
                  value={draftFilters.reactionEmoji ?? ''}
                  onChange={(e) => setDraftFilters({ ...draftFilters, reactionEmoji: e.target.value })}
                  placeholder="مثال: 👍 أو 🔥"
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">كلمات محظورة (مفصولة بفاصلة أو Regex)</label>
                <input
                  type="text"
                  value={blockedKeywordsInput}
                  onChange={(e) => setBlockedKeywordsInput(e.target.value)}
                  placeholder="إعلان, bot, spam"
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300"
                />
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(draftFilters.useRegex)}
                  onChange={(e) => setDraftFilters({ ...draftFilters, useRegex: e.target.checked })}
                />
                <span>استخدام تعبير نمطي (Regex آمن)</span>
              </label>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="text-[11px] text-slate-600">أنواع التفاعل المطلوبة:</div>
              <div className="flex flex-wrap gap-2">
                {ENGAGEMENT_OPTIONS.map((opt) => {
                  const active = (draftFilters.engagementTypes || []).includes(opt.key as never);
                  return (
                    <label key={opt.key} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer">
                      <input type="checkbox" checked={active} onChange={() => toggleDraftEngagement(opt.key)} />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setEditingJob(null)} className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" disabled={savingFilters} onClick={() => void handleSaveLiveFilters()} className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                {savingFilters ? 'جاري الحفظ...' : 'حفظ وتطبيق فوراً'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* C11: Post-Scrape Summary & Handoff Modal */}
      {summaryJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">ملخص نتيجة السحب وتسليم الجمهور</h4>
              <button type="button" aria-label="إغلاق" onClick={() => setSummaryJob(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">{summaryJob.name} ({summaryJob.mode})</div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs bg-slate-50 rounded-xl p-3">
              <div><div className="text-slate-500">تم جمعه</div><div className="text-lg font-bold text-emerald-700 font-mono-tabular">{summaryJob.collectedCount}</div></div>
              <div><div className="text-slate-500">مُثرى (Bio)</div><div className="text-lg font-bold text-sky-700 font-mono-tabular">{summaryJob.enrichedCount ?? 0}</div></div>
              <div><div className="text-slate-500">مستبعد</div><div className="text-lg font-bold text-amber-700 font-mono-tabular">{summaryJob.excludedCount}</div></div>
              <div><div className="text-slate-500">مكرر</div><div className="text-lg font-bold text-slate-700 font-mono-tabular">{summaryJob.duplicatedCount}</div></div>
              <div><div className="text-slate-500">أخطاء</div><div className="text-lg font-bold text-rose-700 font-mono-tabular">{summaryJob.errorCount}</div></div>
            </div>
            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  const id = summaryJob.targetDbId;
                  setSummaryJob(null);
                  onHandoff?.('adder', { dbId: id });
                }}
                className="min-h-[40px] px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>إرسال لمحرك الإضافة (Adder)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = summaryJob.targetDbId;
                  setSummaryJob(null);
                  onHandoff?.('messaging', { dbId: id });
                }}
                className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>إرسال لحملات الرسائل (DM)</span>
              </button>
              {summaryJob.exportId ? (
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      `/api/scraper-hub/exports/${encodeURIComponent(summaryJob.exportId!)}/download`,
                      `${summaryJob.name || 'scrape-export'}.csv`
                    ).catch((e) => setErr(e instanceof Error ? e.message : 'تعذر تنزيل الملف.'))
                  }
                  className="min-h-[40px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل التصدير</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      `/api/scraper-hub/databases/${encodeURIComponent(summaryJob.targetDbId || 'all')}/export?format=csv&bom=1&links=1`,
                      `${summaryJob.name || 'scrape-results'}.csv`
                    ).catch((e) => setErr(e instanceof Error ? e.message : 'تعذر تصدير الملف.'))
                  }
                  className="min-h-[40px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير CSV</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* In-Page Delete Job Confirmation Modal */}
      {confirmDeleteJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-rose-200 max-w-sm w-full p-5 space-y-3 shadow-xl">
            <h4 className="text-sm font-bold text-rose-800">تأكيد حذف المهمة</h4>
            <p className="text-xs text-slate-600">
              هل تريد حذف المهمة «{confirmDeleteJob.name}» من سجل الطابور؟ لن تُحذف السجلات المحفوظة مسبقاً في قاعدة البيانات.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setConfirmDeleteJob(null)} className="min-h-[36px] px-3.5 rounded-lg border border-slate-200 text-xs">إلغاء</button>
              <button type="button" onClick={() => void confirmRemove()} className="min-h-[36px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold">حذف نهائي</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
