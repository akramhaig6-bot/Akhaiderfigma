import React, { useMemo, useState } from 'react';
import { BarChart2, Bot, CalendarClock, LogIn, LogOut, Radio, Send, Trash2, Users, Vote } from 'lucide-react';
import type { BotTokenSummary, LiveTask, ScheduledPostEntry, TelegramAccount } from '../../types/omni';
import { GrowthHubExtensionsPanel } from './ops/GrowthHubExtensionsPanel';
import { apiFetch } from '../../lib/apiClient';

interface GrowthBoostViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  accounts: TelegramAccount[];
  botTokens: BotTokenSummary[];
  tasks: LiveTask[];
  scheduledPosts: ScheduledPostEntry[];
  onRefreshState: () => Promise<void>;
  onGoToVault: () => void;
  focusSection?: 'all' | 'scheduler' | 'boost';
}

export const GrowthBoostView: React.FC<GrowthBoostViewProps> = ({
  subModule,
  onChangeSubModule,
  accounts,
  botTokens,
  tasks,
  scheduledPosts,
  onRefreshState,
  onGoToVault,
  focusSection = 'all',
}) => {
  // 8.1 Rich Bot Publisher + Scheduled Posts + MTProto Boost
  const [selectedBotId, setSelectedBotId] = useState('');
  const [chatId, setChatId] = useState('');
  const [postText, setPostText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [buttonText, setButtonText] = useState('');
  const [buttonUrl, setButtonUrl] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [postBusy, setPostBusy] = useState(false);
  const [postStatus, setPostStatus] = useState('');
  const [postError, setPostError] = useState('');
  const [chatSummary, setChatSummary] = useState<{
    id: number;
    title?: string;
    username?: string;
    memberCount: number;
  } | null>(null);

  // 8.2 Real Bot API Poll Publisher + MTProto Mass Poll Voter
  const [pollChatId, setPollChatId] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('');
  const [pollBusy, setPollBusy] = useState(false);
  const [pollStatus, setPollStatus] = useState('');
  const [pollError, setPollError] = useState('');

  const [voteChannel, setVoteChannel] = useState('');
  const [voteMsgId, setVoteMsgId] = useState('');
  const [voteOptionNumber, setVoteOptionNumber] = useState(1);
  const [voteBusy, setVoteBusy] = useState(false);
  const [voteStatus, setVoteStatus] = useState('');
  const [voteError, setVoteError] = useState('');

  // 8.3 Auto Join / Leave MTProto (single + batch)
  const connectedAccounts = useMemo(() => accounts.filter((a) => a.hasConnectedSession), [accounts]);
  const [jlAccId, setJlAccId] = useState('');
  const [jlTarget, setJlTarget] = useState('');
  const [jlBusy, setJlBusy] = useState(false);
  const [jlStatus, setJlStatus] = useState('');
  const [jlError, setJlError] = useState('');

  // MTProto Views & Reactions Booster (8.1)
  const [boostChannel, setBoostChannel] = useState('');
  const [boostMsgId, setBoostMsgId] = useState('');
  const [boostEmoji, setBoostEmoji] = useState('👍');
  const [boostBusy, setBoostBusy] = useState(false);
  const [boostStatus, setBoostStatus] = useState('');
  const [boostError, setBoostError] = useState('');

  const activeBotId = selectedBotId || botTokens[0]?.id || '';
  const activeJlAccId = jlAccId || connectedAccounts[0]?.id || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">النشر المجدول، الاستطلاعات، وإدارة القنوات</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            نشر بالصور والأزرار وجدولة القنوات عبر Bot API، التصويت والمشاهدات والانضمام الجماعي عبر MTProto
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
          {[
            { id: 'views-reactions', label: '9.1-9.2 النشر والتعزيز' },
            { id: 'poll-voter', label: '10.1 الاستطلاعات والتصويت' },
            { id: 'auto-join-leave', label: '7.9 الانضمام والمغادرة' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubModule(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subModule === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {botTokens.length === 0 && subModule !== 'auto-join-leave' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 shrink-0" />
            <span>النشر الرسمي والاستطلاعات يتطلبان ربط بوت من @BotFather وتعيينه مشرفاً في القناة المستهدفة.</span>
          </div>
          <button
            type="button"
            onClick={onGoToVault}
            className="px-3.5 py-1.5 rounded-lg bg-amber-900 text-white font-semibold shrink-0"
          >
            ربط بوت في الخزينة
          </button>
        </div>
      )}

      {/* 9.1 Rich Channel Publisher, Scheduler, & 9.2 MTProto Boost */}
      {subModule === 'views-reactions' && (
        <div className="space-y-6 max-w-4xl">
          {focusSection !== 'boost' && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">نشر وجدولة منشورات غنية (صورة + أزرار CTA) عبر Bot API</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="growth-bot" className="block text-xs font-medium text-slate-700 mb-1">
                  البوت المربوط
                </label>
                <select
                  id="growth-bot"
                  value={activeBotId}
                  onChange={(e) => setSelectedBotId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {botTokens.length === 0 && <option value="">لا يوجد بوت مربوط</option>}
                  {botTokens.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.botName} ({b.botUsername})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="growth-chat-id" className="block text-xs font-medium text-slate-700 mb-1">
                  معرف القناة أو المجموعة (@channel أو Chat ID)
                </label>
                <input
                  id="growth-chat-id"
                  type="text"
                  placeholder="@my_channel"
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label htmlFor="growth-post-text" className="block text-xs font-medium text-slate-700 mb-1">
                نص المنشور أو الوصف المرفق مع الصورة
              </label>
              <textarea
                id="growth-post-text"
                rows={4}
                value={postText}
                onChange={(e) => setPostText(e.target.value)}
                placeholder="اكتب محتوى المنشور..."
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="growth-media-url" className="block text-xs font-medium text-slate-700 mb-1">
                  رابط الصورة المرفقة (اختياري)
                </label>
                <input
                  id="growth-media-url"
                  type="url"
                  placeholder="https://example.com/banner.jpg"
                  value={mediaUrl}
                  onChange={(e) => setMediaUrl(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label htmlFor="growth-btn-text" className="block text-xs font-medium text-slate-700 mb-1">
                  نص زر Inline (اختياري)
                </label>
                <input
                  id="growth-btn-text"
                  type="text"
                  placeholder="زيارة الموقع"
                  value={buttonText}
                  onChange={(e) => setButtonText(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="growth-btn-url" className="block text-xs font-medium text-slate-700 mb-1">
                  رابط الزر (URL)
                </label>
                <input
                  id="growth-btn-url"
                  type="url"
                  placeholder="https://example.com"
                  value={buttonUrl}
                  onChange={(e) => setButtonUrl(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label htmlFor="growth-schedule-at" className="block text-xs font-medium text-slate-700 mb-1">
                  وقت الجدولة التلقائية (للنشر لاحقاً)
                </label>
                <input
                  id="growth-schedule-at"
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={postBusy || !activeBotId || !chatId.trim()}
                  onClick={async () => {
                    setPostBusy(true);
                    setPostError('');
                    setPostStatus('');
                    setChatSummary(null);
                    try {
                      const res = await apiFetch(`/api/bots/${activeBotId}/chat-info`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ chatId: chatId.trim() }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'تعذر جلب إحصاءات القناة.');
                      setChatSummary(data.info);
                    } catch (err) {
                      setPostError(err instanceof Error ? err.message : 'فشل الاستعلام.');
                    } finally {
                      setPostBusy(false);
                    }
                  }}
                  className="min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5"
                >
                  <Radio className="w-4 h-4 text-sky-600" />
                  <span>فحص القناة</span>
                </button>

                <button
                  type="button"
                  disabled={postBusy || !activeBotId || !chatId.trim() || (!postText.trim() && !mediaUrl.trim())}
                  onClick={async () => {
                    setPostBusy(true);
                    setPostError('');
                    setPostStatus('');
                    try {
                      const res = await apiFetch(`/api/bots/${activeBotId}/post-rich`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          chatId: chatId.trim(),
                          text: postText.trim(),
                          mediaUrl: mediaUrl.trim() || undefined,
                          buttonText: buttonText.trim() || undefined,
                          buttonUrl: buttonUrl.trim() || undefined,
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'تعذر نشر المنشور عبر البوت.');
                      await onRefreshState();
                      setPostText('');
                      setMediaUrl('');
                      setButtonText('');
                      setButtonUrl('');
                      setPostStatus(`تم نشر المنشور فعلياً في ${chatId} بنجاح.`);
                    } catch (err) {
                      setPostError(err instanceof Error ? err.message : 'فشل النشر.');
                    } finally {
                      setPostBusy(false);
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  <span>نشر الآن</span>
                </button>

                <button
                  type="button"
                  disabled={
                    postBusy ||
                    !activeBotId ||
                    !chatId.trim() ||
                    (!postText.trim() && !mediaUrl.trim()) ||
                    !scheduleAt
                  }
                  onClick={async () => {
                    setPostBusy(true);
                    setPostError('');
                    setPostStatus('');
                    try {
                      const res = await apiFetch('/api/growth/scheduled-posts', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          botId: activeBotId,
                          chatId: chatId.trim(),
                          text: postText.trim(),
                          mediaUrl: mediaUrl.trim() || undefined,
                          buttonText: buttonText.trim() || undefined,
                          buttonUrl: buttonUrl.trim() || undefined,
                          scheduleAtIso: new Date(scheduleAt).toISOString(),
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'تعذر جدولة المنشور.');
                      await onRefreshState();
                      setScheduleAt('');
                      setPostStatus('تمت جدولة المنشور في قاعدة البيانات وسيُنشر تلقائياً في الموعد المحدد.');
                    } catch (err) {
                      setPostError(err instanceof Error ? err.message : 'فشل الجدولة.');
                    } finally {
                      setPostBusy(false);
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <CalendarClock className="w-4 h-4" />
                  <span>جدولة لاحقاً</span>
                </button>
              </div>
            </div>

            {chatSummary && (
              <div className="p-3.5 rounded-lg bg-slate-50 text-xs text-slate-800 font-mono-tabular">
                {chatSummary.title} — عدد الأعضاء الفعلي: <strong>{chatSummary.memberCount.toLocaleString('en-US')}</strong>
              </div>
            )}
            {postStatus && <div className="text-xs text-emerald-700 font-medium">{postStatus}</div>}
            {postError && <div className="text-xs text-rose-700 font-medium">{postError}</div>}

            {scheduledPosts.length > 0 && (
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">طابور المنشورات المجدولة ({scheduledPosts.length})</h3>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {scheduledPosts.map((sp) => (
                    <div key={sp.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-slate-900 font-mono-tabular">
                          {sp.chatId} · {sp.scheduleAtIso.slice(0, 16).replace('T', ' ')}
                        </div>
                        <div className="text-slate-600 truncate">{sp.text || sp.mediaUrl}</div>
                        {sp.lastError && <div className="text-rose-700">{sp.lastError}</div>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-semibold ${
                            sp.status === 'sent'
                              ? 'text-emerald-700'
                              : sp.status === 'failed'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {sp.status === 'sent' ? 'نُشر' : sp.status === 'failed' ? 'فشل' : 'قيد الانتظار'}
                        </span>
                        <button
                          type="button"
                          aria-label={`حذف منشور مجدول ${sp.chatId}`}
                          onClick={async () => {
                            setPostError('');
                            setPostStatus('');
                            try {
                              const res = await apiFetch(`/api/growth/scheduled-posts/${sp.id}`, { method: 'DELETE' });
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok) throw new Error(data.error || 'تعذر حذف المنشور المجدول.');
                              await onRefreshState();
                              setPostStatus('تم حذف المنشور المجدول.');
                            } catch (e) {
                              setPostError(e instanceof Error ? e.message : 'فشل حذف المنشور المجدول.');
                            }
                          }}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          )}

          {focusSection !== 'scheduler' && (
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              تعزيز المشاهدات والتفاعلات الفعلية عبر جلسات MTProto ({connectedAccounts.length} متصل)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                aria-label="معرف القناة للتعزيز"
                placeholder="@channel_username"
                value={boostChannel}
                onChange={(e) => setBoostChannel(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <input
                type="number"
                aria-label="رقم المنشور"
                min={1}
                placeholder="رقم المنشور (مثال: 42)"
                value={boostMsgId}
                onChange={(e) => setBoostMsgId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <select
                aria-label="الرمز التفاعلي"
                value={boostEmoji}
                onChange={(e) => setBoostEmoji(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="👍">👍 إعجاب + مشاهدة</option>
                <option value="❤️">❤️ قلب + مشاهدة</option>
                <option value="🔥">🔥 حماس + مشاهدة</option>
                <option value="">مشاهدة حقيقية فقط</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={boostBusy || connectedAccounts.length === 0 || !boostChannel.trim() || !boostMsgId.trim()}
                onClick={async () => {
                  setBoostBusy(true);
                  setBoostError('');
                  setBoostStatus('');
                  try {
                    const res = await apiFetch('/api/growth/react-post', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountIds: connectedAccounts.map((a) => a.id),
                        channel: boostChannel.trim(),
                        msgId: Number(boostMsgId),
                        emoji: boostEmoji || undefined,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر تنفيذ التعزيز.');
                    await onRefreshState();
                    setBoostStatus(
                      `تم تسجيل ${data.viewedCount ?? 0} مشاهدة حقيقية و ${data.reactedCount ?? 0} تفاعل على المنشور #${boostMsgId}.`
                    );
                  } catch (err) {
                    setBoostError(err instanceof Error ? err.message : 'فشل التعزيز.');
                  } finally {
                    setBoostBusy(false);
                  }
                }}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {boostBusy ? 'جاري التنفيذ عبر الجلسات...' : 'تنفيذ المشاهدة والتفاعل بجميع الجلسات'}
              </button>
              {boostStatus && <span className="text-xs text-emerald-700 font-medium">{boostStatus}</span>}
              {boostError && <span className="text-xs text-rose-700 font-medium">{boostError}</span>}
            </div>
          </div>
          )}
        </div>
      )}

      {/* 8.2 Real Poll Publisher + MTProto Mass Poll Voter */}
      {subModule === 'poll-voter' && (
        <div className="space-y-6 max-w-3xl">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">إنشاء ونشر استطلاع حقيقي عبر Bot API (sendPoll)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="poll-bot" className="block text-xs font-medium text-slate-700 mb-1">
                  البوت الناشر
                </label>
                <select
                  id="poll-bot"
                  value={activeBotId}
                  onChange={(e) => setSelectedBotId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {botTokens.length === 0 && <option value="">لا يوجد بوت مربوط</option>}
                  {botTokens.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.botName} ({b.botUsername})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="poll-chat" className="block text-xs font-medium text-slate-700 mb-1">
                  معرف القناة أو المجموعة
                </label>
                <input
                  id="poll-chat"
                  type="text"
                  placeholder="@channel_or_chat_id"
                  value={pollChatId}
                  onChange={(e) => setPollChatId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label htmlFor="poll-question" className="block text-xs font-medium text-slate-700 mb-1">
                سؤال الاستطلاع
              </label>
              <input
                id="poll-question"
                type="text"
                placeholder="ما رأيك في الميزة الجديدة؟"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label htmlFor="poll-options" className="block text-xs font-medium text-slate-700 mb-1">
                خيارات التصويت (خيار في كل سطر — 2 إلى 10 خيارات)
              </label>
              <textarea
                id="poll-options"
                rows={4}
                placeholder={'ممتازة جداً\nجيدة وتحتاج تطوير\nأفضل خيار بديل'}
                value={pollOptionsText}
                onChange={(e) => setPollOptionsText(e.target.value)}
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={pollBusy || !activeBotId || !pollChatId.trim() || !pollQuestion.trim()}
                onClick={async () => {
                  const options = pollOptionsText
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  if (options.length < 2) {
                    setPollError('أدخل خيارين على الأقل في أسطر منفصلة.');
                    return;
                  }
                  setPollBusy(true);
                  setPollError('');
                  setPollStatus('');
                  try {
                    const res = await apiFetch(`/api/bots/${activeBotId}/poll`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        chatId: pollChatId.trim(),
                        question: pollQuestion.trim(),
                        options,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر نشر الاستطلاع.');
                    await onRefreshState();
                    setPollStatus(`تم نشر الاستطلاع الفعلي بنجاح (Message ID: ${data.result?.message_id ?? 'OK'}).`);
                  } catch (err) {
                    setPollError(err instanceof Error ? err.message : 'فشل إرسال الاستطلاع.');
                  } finally {
                    setPollBusy(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <BarChart2 className="w-4 h-4" />
                <span>{pollBusy ? 'جاري النشر...' : 'نشر الاستطلاع الفعلي'}</span>
              </button>
              {pollStatus && <span className="text-xs text-emerald-700 font-medium">{pollStatus}</span>}
              {pollError && <span className="text-xs text-rose-700 font-medium">{pollError}</span>}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Vote className="w-5 h-5 text-sky-600" />
              <span>التصويت الجماعي على استطلاع عبر جلسات MTProto (SendVote)</span>
            </div>
            <p className="text-xs text-slate-600">
              توجيه جميع الجلسات المتصلة ({connectedAccounts.length}) للتصويت على خيار محدد في استطلاع منشور داخل قناة أو مجموعة.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                aria-label="معرف القناة للاستطلاع"
                placeholder="@channel_username"
                value={voteChannel}
                onChange={(e) => setVoteChannel(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <input
                type="number"
                aria-label="رقم رسالة الاستطلاع"
                min={1}
                placeholder="Message ID (مثال: 55)"
                value={voteMsgId}
                onChange={(e) => setVoteMsgId(e.target.value)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
              <input
                type="number"
                aria-label="رقم الخيار (ابتداءً من 1)"
                min={1}
                max={10}
                value={voteOptionNumber}
                onChange={(e) => setVoteOptionNumber(Number(e.target.value) || 1)}
                className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={voteBusy || connectedAccounts.length === 0 || !voteChannel.trim() || !voteMsgId.trim()}
                onClick={async () => {
                  setVoteBusy(true);
                  setVoteError('');
                  setVoteStatus('');
                  try {
                    const res = await apiFetch('/api/growth/vote-poll', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountIds: connectedAccounts.map((a) => a.id),
                        channel: voteChannel.trim(),
                        msgId: Number(voteMsgId),
                        optionIndex: Math.max(0, voteOptionNumber - 1),
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'تعذر التصويت على الاستطلاع.');
                    await onRefreshState();
                    setVoteStatus(`تم تسجيل ${data.votedCount ?? 0} تصويت فعلي على الخيار رقم ${voteOptionNumber}.`);
                  } catch (err) {
                    setVoteError(err instanceof Error ? err.message : 'فشل التصويت.');
                  } finally {
                    setVoteBusy(false);
                  }
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <Vote className="w-4 h-4" />
                <span>{voteBusy ? 'جاري التصويت...' : `تصويت بجميع الجلسات (${connectedAccounts.length})`}</span>
              </button>
              {voteStatus && <span className="text-xs text-emerald-700 font-medium">{voteStatus}</span>}
              {voteError && <span className="text-xs text-rose-700 font-medium">{voteError}</span>}
            </div>
          </div>
        </div>
      )}

      {/* 8.3 Real Fleet Summary & Single + Batch MTProto Auto Join/Leave */}
      {subModule === 'auto-join-leave' && (
        <div className="space-y-4 max-w-3xl">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">جاهزية الجلسات والبوتات للنشر</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-lg bg-slate-50">
                <div className="text-xs text-slate-500">الحسابات المتصلة</div>
                <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
                  {connectedAccounts.length}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-slate-50">
                <div className="text-xs text-slate-500">البوتات المربوطة</div>
                <div className="text-2xl font-bold font-mono-tabular text-sky-700 mt-1">{botTokens.length}</div>
              </div>
              <div className="p-4 rounded-lg bg-slate-50">
                <div className="text-xs text-slate-500">المهام المسجلة</div>
                <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">{tasks.length}</div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              الانضمام والمغادرة الفورية أو الجماعية (يدعم الروابط الخاصة t.me/+Hash)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                aria-label="الحساب المنفذ للانضمام"
                value={activeJlAccId}
                onChange={(e) => setJlAccId(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {connectedAccounts.length === 0 && <option value="">لا توجد جلسة متصلة</option>}
                {connectedAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} ({a.phone})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="معرف المجموعة أو رابط الدعوة الخاص"
                placeholder="@channel_or_group أو https://t.me/+InviteHash"
                value={jlTarget}
                onChange={(e) => setJlTarget(e.target.value)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-mono-tabular"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={jlBusy || !activeJlAccId || !jlTarget.trim()}
                onClick={async () => {
                  setJlBusy(true);
                  setJlError('');
                  setJlStatus('');
                  try {
                    const res = await apiFetch('/api/growth/join-leave', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ accountId: activeJlAccId, targetGroup: jlTarget.trim(), action: 'join' }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'فشل الانضمام.');
                    await onRefreshState();
                    setJlStatus(`تم الانضمام الفعلي إلى ${jlTarget}.`);
                  } catch (err) {
                    setJlError(err instanceof Error ? err.message : 'فشلت العملية.');
                  } finally {
                    setJlBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                <span>انضمام الآن</span>
              </button>

              <button
                type="button"
                disabled={jlBusy || !activeJlAccId || !jlTarget.trim()}
                onClick={async () => {
                  setJlBusy(true);
                  setJlError('');
                  setJlStatus('');
                  try {
                    const res = await apiFetch('/api/growth/join-leave', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ accountId: activeJlAccId, targetGroup: jlTarget.trim(), action: 'leave' }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'فشلت المغادرة.');
                    await onRefreshState();
                    setJlStatus(`تمت المغادرة الفعلية من ${jlTarget}.`);
                  } catch (err) {
                    setJlError(err instanceof Error ? err.message : 'فشلت العملية.');
                  } finally {
                    setJlBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>مغادرة</span>
              </button>

              <button
                type="button"
                disabled={jlBusy || connectedAccounts.filter((a) => a.state === 'Active' || a.state === 'Warming').length === 0 || !jlTarget.trim()}
                onClick={async () => {
                  const eligible = connectedAccounts.filter((a) => a.state === 'Active' || a.state === 'Warming');
                  setJlBusy(true);
                  setJlError('');
                  setJlStatus('');
                  try {
                    const res = await apiFetch('/api/growth/batch-join-leave', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountIds: eligible.map((a) => a.id),
                        targetGroup: jlTarget.trim(),
                        action: 'join',
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'فشل الانضمام الجماعي.');
                    await onRefreshState();
                    const skippedCount = Array.isArray(data.skipped) ? data.skipped.length : 0;
                    setJlStatus(
                      `تم انضمام ${data.successCount ?? 0} من أصل ${eligible.length} حساب مؤهل.` +
                        (skippedCount > 0 ? ` · متخطّى: ${skippedCount}` : '') +
                        (data.truncatedCount > 0 ? ` · مقتطع: ${data.truncatedCount}` : '') +
                        (data.abortedReason ? ` · ${data.abortedReason}` : '')
                    );
                  } catch (err) {
                    setJlError(err instanceof Error ? err.message : 'فشل الانضمام الجماعي.');
                  } finally {
                    setJlBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2"
              >
                <Users className="w-4 h-4" />
                <span>انضمام جماعي بالحسابات المؤهلة ({connectedAccounts.filter((a) => a.state === 'Active' || a.state === 'Warming').length})</span>
              </button>

              <button
                type="button"
                disabled={jlBusy || connectedAccounts.filter((a) => a.state === 'Active' || a.state === 'Warming').length === 0 || !jlTarget.trim()}
                onClick={async () => {
                  const eligible = connectedAccounts.filter((a) => a.state === 'Active' || a.state === 'Warming');
                  setJlBusy(true);
                  setJlError('');
                  setJlStatus('');
                  try {
                    const res = await apiFetch('/api/growth/batch-join-leave', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        accountIds: eligible.map((a) => a.id),
                        targetGroup: jlTarget.trim(),
                        action: 'leave',
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'فشلت المغادرة الجماعية.');
                    await onRefreshState();
                    setJlStatus(
                      `تمت مغادرة ${data.successCount ?? 0} جلسة بنجاح.` +
                        (data.abortedReason ? ` · ${data.abortedReason}` : '')
                    );
                  } catch (err) {
                    setJlError(err instanceof Error ? err.message : 'فشلت المغادرة الجماعية.');
                  } finally {
                    setJlBusy(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50 text-xs font-semibold flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>مغادرة جماعية</span>
              </button>
            </div>
            {jlStatus && <div className="text-xs text-emerald-700 font-medium">{jlStatus}</div>}
            {jlError && <div className="text-xs text-rose-700 font-medium">{jlError}</div>}
          </div>
        </div>
      )}
      {subModule !== 'auto-join-leave' && <GrowthHubExtensionsPanel accounts={accounts} botTokens={botTokens} />}
    </div>
  );
};
