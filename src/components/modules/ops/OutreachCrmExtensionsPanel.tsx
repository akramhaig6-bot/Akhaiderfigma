import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Edit3,
  FileText,
  FlaskConical,
  Power,
  Send,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import { resolveSpintax } from '../../../engine/omniLogic';
import {
  auditFirstMessagePolicy,
  estimateSpintaxVariations,
  validateSafeRegex,
} from '../../../engine/operationsLogic';

interface TemplateRow {
  id: string;
  name: string;
  category: string;
  body: string;
  usage_count?: number;
}

interface AutoRuleRow {
  id: string;
  name: string;
  match_mode: 'contains' | 'exact' | 'regex' | 'any';
  pattern: string;
  action: 'auto_reply' | 'draft' | 'handoff_human' | 'opt_out';
  response_text: string;
  priority?: number;
  business_hours_only?: number;
  max_replies_per_thread?: number;
  cooldown_minutes?: number;
  enabled: number;
}

interface SimResult {
  matched: boolean;
  source: string;
  action: string | null;
  optOutKeyword?: string;
  rule: AutoRuleRow | null;
}

interface OutreachCrmExtensionsPanelProps {
  activeSection?: 'messaging' | 'inbox' | 'all';
  onUseTemplate?: (body: string, category: string) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  all: 'الكل',
  cold_first: 'تواصل أول بارد',
  warm: 'تواصل دافئ',
  reactivation: 'إعادة تنشيط',
  welcome: 'ترحيب',
  snippet: 'رد سريع (Snippet)',
};

const ACTION_LABELS: Record<string, string> = {
  auto_reply: 'رد تلقائي',
  draft: 'صياغة مسودة',
  handoff_human: 'تسليم لمشغل بشري',
  opt_out: 'إلغاء اشتراك واستبعاد',
};

export const OutreachCrmExtensionsPanel: React.FC<OutreachCrmExtensionsPanelProps> = ({
  activeSection = 'all',
  onUseTemplate,
}) => {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [rules, setRules] = useState<AutoRuleRow[]>([]);
  const [catFilter, setCatFilter] = useState('all');
  const [loadError, setLoadError] = useState('');

  // Template form state (create/edit)
  const [editingTplId, setEditingTplId] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplCat, setTplCat] = useState('cold_first');
  const [tplBody, setTplBody] = useState('');
  const [tplError, setTplError] = useState('');
  const [tplSuccess, setTplSuccess] = useState('');
  const [confirmDeleteTplId, setConfirmDeleteTplId] = useState('');

  // Auto-responder rule form state (create/edit)
  const [editingRuleId, setEditingRuleId] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleMode, setRuleMode] = useState<'contains' | 'exact' | 'regex' | 'any'>('contains');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleAction, setRuleAction] = useState<'auto_reply' | 'draft' | 'handoff_human' | 'opt_out'>('auto_reply');
  const [ruleReply, setRuleReply] = useState('');
  const [ruleBusinessHours, setRuleBusinessHours] = useState(false);
  const [ruleMaxReplies, setRuleMaxReplies] = useState(2);
  const [ruleCooldownMin, setRuleCooldownMin] = useState(10);
  const [ruleError, setRuleError] = useState('');
  const [ruleSuccess, setRuleSuccess] = useState('');
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState('');

  // Simulator
  const [simMessage, setSimMessage] = useState('مرحباً، كم السعر؟');
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [tRes, rRes] = await Promise.all([
        apiFetch('/api/ops/messaging/templates'),
        apiFetch('/api/ops/messaging/auto-responder-rules'),
      ]);
      if (!tRes.ok) {
        const d = await tRes.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تحميل القوالب.');
      }
      if (!rRes.ok) {
        const d = await rRes.json().catch(() => ({}));
        throw new Error(d.error || 'تعذر تحميل قواعد الرد الآلي.');
      }
      setTemplates((await tRes.json()).templates ?? []);
      setRules((await rRes.json()).rules ?? []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const audit = tplBody.trim() ? auditFirstMessagePolicy(tplBody) : null;
  const spintaxVariations = tplBody.trim() ? estimateSpintaxVariations(tplBody) : 0;
  const spintaxPreview = tplBody.trim()
    ? resolveSpintax(tplBody, { الاسم: 'أحمد', name: 'Ahmed' }, 1)
    : '';
  const regexCheck =
    ruleMode === 'regex' && rulePattern.trim() ? validateSafeRegex(rulePattern.trim()) : { valid: true };

  const filteredTemplates = useMemo(
    () => (catFilter === 'all' ? templates : templates.filter((t) => t.category === catFilter)),
    [templates, catFilter]
  );

  const runSimulator = async () => {
    if (!simMessage.trim()) return;
    setSimBusy(true);
    setSimError('');
    try {
      const res = await apiFetch('/api/ops/messaging/simulate-responder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: simMessage }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذر تشغيل المحاكي.');
      setSimResult(data);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'فشل الاتصال بالمحاكي.');
    } finally {
      setSimBusy(false);
    }
  };

  const showTemplates = activeSection === 'all' || activeSection === 'messaging' || activeSection === 'inbox';
  const showRules = activeSection === 'all' || activeSection === 'messaging' || activeSection === 'inbox';

  const resetTemplateForm = () => {
    setEditingTplId('');
    setTplName('');
    setTplCat('cold_first');
    setTplBody('');
  };

  const resetRuleForm = () => {
    setEditingRuleId('');
    setRuleName('');
    setRuleMode('contains');
    setRulePattern('');
    setRuleAction('auto_reply');
    setRuleReply('');
    setRuleBusinessHours(false);
    setRuleMaxReplies(2);
    setRuleCooldownMin(10);
  };

  return (
    <div className="space-y-3 mt-6">
      {loadError && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {loadError}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Templates & First-Message Policy Checker */}
        {showTemplates && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">مكتبة القوالب ومدقق سياسة الرسالة الأولى</h3>
              </div>
              {editingTplId && (
                <button
                  type="button"
                  onClick={resetTemplateForm}
                  className="text-[11px] text-slate-500 hover:text-slate-800 underline"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setTplError('');
                setTplSuccess('');
                if (!tplName.trim() || !tplBody.trim()) {
                  setTplError('اسم القالب ونصه مطلوبان.');
                  return;
                }
                const r = await apiFetch('/api/ops/messaging/templates', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    id: editingTplId || undefined,
                    name: tplName.trim(),
                    category: tplCat,
                    body: tplBody.trim(),
                  }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setTplError(data.error || 'تعذر حفظ القالب.');
                  return;
                }
                setTemplates(data.templates ?? []);
                setTplSuccess(editingTplId ? 'تم تحديث القالب بنجاح.' : 'تم حفظ القالب بنجاح.');
                resetTemplateForm();
              }}
              className="space-y-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="اسم القالب"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  className="h-9 px-2.5 border border-slate-300 rounded-lg"
                />
                <select
                  value={tplCat}
                  onChange={(e) => setTplCat(e.target.value)}
                  className="h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="cold_first">تواصل أول بارد</option>
                  <option value="warm">تواصل دافئ</option>
                  <option value="reactivation">إعادة تنشيط</option>
                  <option value="welcome">ترحيب</option>
                  <option value="snippet">رد سريع (Snippet)</option>
                </select>
              </div>
              <textarea
                rows={3}
                placeholder="نص القالب (يدعم Spintax مثل {أهلاً|مرحباً} {الاسم})"
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
              {spintaxPreview && spintaxPreview !== tplBody.trim() && (
                <div className="p-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 space-y-0.5">
                  <div className="font-semibold">
                    معاينة Spintax (تقدير {spintaxVariations} تركيبة فريدة):
                  </div>
                  <div>{spintaxPreview}</div>
                </div>
              )}
              {audit && (
                <div
                  className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                    audit.passed
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    {audit.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    درجة سلامة الرسالة الأولى: {audit.score}/100 ({audit.charCount} حرف · {audit.lineCount} أسطر)
                  </div>
                  {audit.warnings.map((w) => (
                    <div key={w}>• {w}</div>
                  ))}
                </div>
              )}
              {tplError && <div className="text-rose-700 font-medium">{tplError}</div>}
              {tplSuccess && <div className="text-emerald-700 font-medium">{tplSuccess}</div>}
              <button
                type="submit"
                className="w-full h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
              >
                {editingTplId ? 'تحديث القالب' : 'حفظ القالب'}
              </button>
            </form>

            {/* Category Filter */}
            <div className="flex flex-wrap gap-1 pt-2 border-t border-slate-100">
              {Object.entries(CATEGORY_LABELS).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCatFilter(id)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                    catFilter === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
              {filteredTemplates.length === 0 ? (
                <p className="text-slate-500 py-2">لا توجد قوالب مطابقة لهذا التصنيف.</p>
              ) : (
                filteredTemplates.map((t) => (
                  <div key={t.id} className="py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {t.name}{' '}
                        <span className="text-slate-400 font-normal">
                          ({CATEGORY_LABELS[t.category] ?? t.category})
                          {typeof t.usage_count === 'number' && t.usage_count > 0 ? ` · ${t.usage_count} استخدام` : ''}
                        </span>
                      </div>
                      <p className="text-slate-600 truncate">{t.body}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {onUseTemplate && (
                        <button
                          type="button"
                          onClick={async () => {
                            onUseTemplate(t.body, t.category);
                            setTplSuccess(`أُدرج القالب «${t.name}» في المحرر.`);
                            try {
                              const ur = await apiFetch(`/api/ops/messaging/templates/${t.id}/use`, {
                                method: 'POST',
                              });
                              if (ur.ok) setTemplates((await ur.json()).templates ?? []);
                            } catch {
                              // ignore counter update failure
                            }
                          }}
                          className="px-2 py-1 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold flex items-center gap-1"
                        >
                          <Send className="w-3 h-3" />
                          استخدام
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTplId(t.id);
                          setTplName(t.name);
                          setTplCat(t.category);
                          setTplBody(t.body);
                          setTplError('');
                          setTplSuccess('');
                        }}
                        aria-label={`تعديل ${t.name}`}
                        className="text-slate-400 hover:text-sky-600 p-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteTplId === t.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await apiFetch(`/api/ops/messaging/templates/${t.id}`, { method: 'DELETE' });
                              const data = await r.json().catch(() => ({}));
                              if (!r.ok) {
                                setTplError(data.error || 'تعذر حذف القالب.');
                                return;
                              }
                              setTemplates(data.templates ?? []);
                              setConfirmDeleteTplId('');
                            }}
                            className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold text-[10px]"
                          >
                            تأكيد
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTplId('')}
                            className="px-1.5 py-0.5 rounded border border-slate-300 text-slate-600 text-[10px]"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTplId(t.id)}
                          aria-label={`حذف ${t.name}`}
                          className="text-slate-400 hover:text-rose-600 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* Auto-Responder, Opt-Out Rules & Live Simulator */}
        {showRules && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">قواعد الرد الآلي والتسليم للبشر وإلغاء الاشتراك</h3>
              </div>
              {editingRuleId && (
                <button
                  type="button"
                  onClick={resetRuleForm}
                  className="text-[11px] text-slate-500 hover:text-slate-800 underline"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setRuleError('');
                setRuleSuccess('');
                if (!ruleName.trim()) {
                  setRuleError('اسم القاعدة مطلوب.');
                  return;
                }
                if (ruleMode === 'regex' && !regexCheck.valid) {
                  setRuleError(regexCheck.reason || 'تعبير Regex غير آمن.');
                  return;
                }
                const r = await apiFetch('/api/ops/messaging/auto-responder-rules', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    id: editingRuleId || undefined,
                    name: ruleName.trim(),
                    matchMode: ruleMode,
                    pattern: rulePattern,
                    action: ruleAction,
                    responseText: ruleReply,
                    businessHoursOnly: ruleBusinessHours,
                    maxRepliesPerThread: ruleMaxReplies,
                    cooldownMinutes: ruleCooldownMin,
                  }),
                });
                const data = await r.json().catch(() => ({}));
                if (!r.ok) {
                  setRuleError(data.error || 'تعذر حفظ القاعدة.');
                  return;
                }
                setRules(data.rules ?? []);
                setRuleSuccess(editingRuleId ? 'تم تحديث القاعدة بنجاح.' : 'تم حفظ القاعدة بنجاح.');
                resetRuleForm();
              }}
              className="space-y-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="اسم القاعدة"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className="h-9 px-2.5 border border-slate-300 rounded-lg"
                />
                <select
                  value={ruleMode}
                  onChange={(e) => setRuleMode(e.target.value as typeof ruleMode)}
                  className="h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="contains">يحتوي على</option>
                  <option value="exact">مطابقة تامة</option>
                  <option value="regex">تعبير نمطي (Regex)</option>
                  <option value="any">أي رسالة</option>
                </select>
                <input
                  placeholder="الكلمة أو النمط"
                  dir={ruleMode === 'regex' ? 'ltr' : undefined}
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  className={`h-9 px-2.5 border border-slate-300 rounded-lg ${ruleMode === 'regex' ? 'font-mono-tabular' : ''}`}
                />
                <select
                  value={ruleAction}
                  onChange={(e) => setRuleAction(e.target.value as typeof ruleAction)}
                  className="h-9 px-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="auto_reply">رد تلقائي</option>
                  <option value="draft">صياغة مسودة</option>
                  <option value="handoff_human">تسليم لمشغل بشري</option>
                  <option value="opt_out">إلغاء اشتراك واستبعاد</option>
                </select>
              </div>
              {ruleMode === 'regex' && rulePattern.trim() && !regexCheck.valid && (
                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                  {regexCheck.reason}
                </div>
              )}
              <input
                placeholder="نص الرد (عند تفعيل الرد التلقائي)"
                value={ruleReply}
                onChange={(e) => setRuleReply(e.target.value)}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
              <div className="grid grid-cols-3 gap-2 items-center">
                <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ruleBusinessHours}
                    onChange={(e) => setRuleBusinessHours(e.target.checked)}
                    className="accent-sky-600"
                  />
                  أوقات العمل فقط
                </label>
                <label className="flex items-center gap-1 text-slate-600">
                  <span>حد الردود:</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={ruleMaxReplies}
                    onChange={(e) => setRuleMaxReplies(Math.max(1, Number(e.target.value) || 2))}
                    className="w-14 h-8 px-1.5 border border-slate-300 rounded font-mono-tabular"
                  />
                </label>
                <label className="flex items-center gap-1 text-slate-600">
                  <span>تهدئة (د):</span>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={ruleCooldownMin}
                    onChange={(e) => setRuleCooldownMin(Math.max(0, Number(e.target.value) || 0))}
                    className="w-14 h-8 px-1.5 border border-slate-300 rounded font-mono-tabular"
                  />
                </label>
              </div>
              {ruleError && ruleError !== (!regexCheck.valid ? regexCheck.reason : '') && (
                <div className="text-rose-700 font-medium">{ruleError}</div>
              )}
              {ruleSuccess && <div className="text-emerald-700 font-medium">{ruleSuccess}</div>}
              <button
                type="submit"
                className="w-full h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
              >
                {editingRuleId ? 'تحديث القاعدة' : 'حفظ القاعدة'}
              </button>
            </form>

            <div className="divide-y divide-slate-100 text-xs max-h-44 overflow-y-auto">
              {rules.length === 0 ? (
                <p className="text-slate-500 py-2">لا توجد قواعد رد آلي بعد.</p>
              ) : (
                rules.map((r) => {
                  const isEnabled = Boolean(r.enabled);
                  return (
                    <div
                      key={r.id}
                      className={`py-2 flex items-center justify-between gap-2 ${isEnabled ? '' : 'opacity-60'}`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900">
                          {r.name} ·{' '}
                          <span className="text-sky-700">{ACTION_LABELS[r.action] ?? r.action}</span>
                          {!isEnabled && <span className="text-slate-400 ms-1">(معطّلة)</span>}
                        </div>
                        <div className="text-slate-500 truncate">
                          {r.match_mode}: «{r.pattern || '*'}»
                          {r.business_hours_only ? ' · أوقات العمل' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={isEnabled ? `تعطيل ${r.name}` : `تفعيل ${r.name}`}
                          onClick={async () => {
                            const res = await apiFetch(
                              `/api/ops/messaging/auto-responder-rules/${r.id}/toggle`,
                              {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ enabled: !isEnabled }),
                              }
                            );
                            const data = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              setRuleError(data.error || 'تعذر تغيير حالة القاعدة.');
                              return;
                            }
                            setRules(data.rules ?? []);
                          }}
                          className={`p-1 rounded ${
                            isEnabled
                              ? 'text-emerald-600 hover:bg-emerald-50'
                              : 'text-slate-400 hover:bg-slate-100'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRuleId(r.id);
                            setRuleName(r.name);
                            setRuleMode(r.match_mode);
                            setRulePattern(r.pattern);
                            setRuleAction(r.action);
                            setRuleReply(r.response_text || '');
                            setRuleBusinessHours(Boolean(r.business_hours_only));
                            setRuleMaxReplies(Number(r.max_replies_per_thread ?? 2));
                            setRuleCooldownMin(Number(r.cooldown_minutes ?? 10));
                            setRuleError('');
                            setRuleSuccess('');
                          }}
                          aria-label={`تعديل ${r.name}`}
                          className="text-slate-400 hover:text-sky-600 p-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteRuleId === r.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await apiFetch(
                                  `/api/ops/messaging/auto-responder-rules/${r.id}`,
                                  { method: 'DELETE' }
                                );
                                const data = await res.json().catch(() => ({}));
                                if (!res.ok) {
                                  setRuleError(data.error || 'تعذر حذف القاعدة.');
                                  return;
                                }
                                setRules(data.rules ?? []);
                                setConfirmDeleteRuleId('');
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold text-[10px]"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRuleId('')}
                              className="px-1.5 py-0.5 rounded border border-slate-300 text-slate-600 text-[10px]"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRuleId(r.id)}
                            aria-label={`حذف ${r.name}`}
                            className="text-slate-400 hover:text-rose-600 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Live Auto-Responder & Opt-Out Simulator */}
            <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <FlaskConical className="w-3.5 h-3.5 text-sky-600" />
                محاكي الرد الآلي وحارس إلغاء الاشتراك
              </div>
              <div className="flex gap-2">
                <input
                  value={simMessage}
                  onChange={(e) => setSimMessage(e.target.value)}
                  placeholder="جرّب رسالة واردة (مثال: توقف أو كم السعر؟)"
                  className="flex-1 h-9 px-2.5 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={runSimulator}
                  className="h-9 px-3 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700 disabled:opacity-50"
                >
                  {simBusy ? 'جاري الفحص...' : 'محاكاة'}
                </button>
              </div>
              {simError && <div className="text-rose-700 font-medium">{simError}</div>}
              {simResult && (
                <div
                  className={`p-2.5 rounded-lg border space-y-1 ${
                    simResult.source === 'opt_out_guard'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : simResult.matched
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {simResult.source === 'opt_out_guard' ? (
                    <div className="font-semibold">
                      تم التقاط كلمة إلغاء اشتراك («{simResult.optOutKeyword}») — يُستبعد المستلم فوراً ويتوقف الإرسال.
                    </div>
                  ) : simResult.matched && simResult.rule ? (
                    <>
                      <div className="font-semibold">
                        طابقت القاعدة «{simResult.rule.name}» → الإجراء:{' '}
                        {ACTION_LABELS[simResult.action ?? ''] ?? simResult.action}
                      </div>
                      {simResult.rule.response_text && (
                        <div>الرد المقترح: {simResult.rule.response_text}</div>
                      )}
                    </>
                  ) : (
                    <div>لم تطابق الرسالة أي قاعدة أو كلمة إلغاء اشتراك — تُحوّل للمشغل البشري.</div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
