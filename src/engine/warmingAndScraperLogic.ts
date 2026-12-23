import type {
  AudienceLead,
  WarmingDaySpec,
  WarmingPlanProgress,
  WarmingPlanType,
} from '../types/omni';
import { normalizeTelegramHandle } from './omniLogic';

export function getWarmingPlanTotalDays(planType: WarmingPlanType): number {
  switch (planType) {
    case '14d':
      return 14;
    case '21d':
      return 21;
    case '30d':
      return 30;
  }
}

export function buildGradualWarmingMatrix(planType: WarmingPlanType, customTotalDays?: number): WarmingDaySpec[] {
  const totalDays =
    typeof customTotalDays === 'number' && Number.isFinite(customTotalDays) && customTotalDays >= 1
      ? Math.max(1, Math.min(90, Math.round(customTotalDays)))
      : getWarmingPlanTotalDays(planType);
  const matrix: WarmingDaySpec[] = [];

  for (let day = 1; day <= totalDays; day++) {
    const ratio = day / totalDays;
    let phase: WarmingDaySpec['phase'] = 'passive_read';
    let channelReads = 2;
    let reactions = 0;
    let meshChats = 0;
    let joinTargets = 0;

    if (ratio <= 0.25) {
      phase = 'passive_read';
      channelReads = Math.min(4, 2 + Math.floor(day / 2));
      reactions = day >= 2 ? 1 : 0;
      meshChats = 0;
      joinTargets = 0;
    } else if (ratio <= 0.55) {
      phase = 'light_social';
      channelReads = 4;
      reactions = 2;
      meshChats = 1;
      joinTargets = day % 2 === 0 ? 1 : 0;
    } else if (ratio <= 0.85) {
      phase = 'mesh_join';
      channelReads = 5;
      reactions = 3;
      meshChats = 2;
      joinTargets = 1;
    } else {
      phase = 'production_ready';
      channelReads = 5;
      reactions = 4;
      meshChats = 2;
      joinTargets = 2;
    }

    matrix.push({
      day,
      phase,
      channelReads,
      reactions,
      meshChats,
      joinTargets,
      maxActions: channelReads + reactions + meshChats + joinTargets,
    });
  }

  return matrix;
}

export function getWarmingDaySpec(
  plan: Pick<WarmingPlanProgress, 'currentDay' | 'totalDays' | 'dailyMatrix' | 'planType'>
): WarmingDaySpec {
  const matrix =
    Array.isArray(plan.dailyMatrix) && plan.dailyMatrix.length > 0
      ? plan.dailyMatrix
      : buildGradualWarmingMatrix(plan.planType, plan.totalDays);
  const clampedDay = Math.max(1, Math.min(matrix.length, plan.currentDay || 1));
  return matrix[clampedDay - 1] ?? matrix[0];
}

export function isWarmingPlanDueForDay(
  lastExecutedAtIso: string | null | undefined,
  nowMs = Date.now(),
  cooldownHours = 23
): boolean {
  if (!lastExecutedAtIso) return true;
  const ts = Date.parse(lastExecutedAtIso);
  if (!Number.isFinite(ts)) return true;
  const clampedHours = Math.max(1, Math.min(168, Number(cooldownHours) || 23));
  const cooldownMs = clampedHours * 60 * 60 * 1000;
  return nowMs - ts >= cooldownMs;
}

export function calculateWarmingCompletionPct(
  plan: Pick<WarmingPlanProgress, 'currentDay' | 'totalDays' | 'isCompleted'>
): number {
  if (plan.isCompleted) return 100;
  const total = Math.max(1, plan.totalDays);
  const completedDays = Math.max(0, Math.min(total, (plan.currentDay || 1) - 1));
  return Math.round((completedDays / total) * 100);
}

export function getWarmingPhaseLabelAr(phase: WarmingDaySpec['phase']): string {
  switch (phase) {
    case 'passive_read':
      return 'قراءة سلبية وتصفح آمن';
    case 'light_social':
      return 'تفاعلات خفيفة ورسالة بينية';
    case 'mesh_join':
      return 'ربط بيني متدرج وانضمام';
    case 'production_ready':
      return 'جاهزية قصوى للإنتاج';
  }
}

export function parseBatchChatTargets(rawText: string, maxTargets = 25): string[] {
  const lines = rawText
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && !s.startsWith('#'));

  const seen = new Set<string>();
  const targets: string[] = [];

  for (const line of lines) {
    const normalized = normalizeTelegramHandle(line);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(normalized);
    if (targets.length >= maxTargets) break;
  }

  return targets;
}

export function filterScrapedLeads(
  leads: AudienceLead[],
  opts: {
    excludeBots?: boolean;
    onlyWithUsername?: boolean;
    minMessageLength?: number;
  }
): AudienceLead[] {
  return leads.filter((l) => {
    if (opts.excludeBots && (l.isBot || l.isDeleted)) return false;
    if (opts.onlyWithUsername && !l.username.trim()) return false;
    if (opts.minMessageLength && opts.minMessageLength > 0) {
      const len = (l.recentMessage ?? '').trim().length;
      if (len < opts.minMessageLength) return false;
    }
    return true;
  });
}

export function computeTrustBreakdown(acc: {
  sessionAgeDays: number;
  has2FA: boolean;
  hasAvatar: boolean;
  hasBio: boolean;
  warmingHours: number;
}) {
  const agePts = Math.min(25, Math.round(acc.sessionAgeDays * 0.5));
  const twoFaPts = acc.has2FA ? 20 : 0;
  const avatarPts = acc.hasAvatar ? 10 : 0;
  const bioPts = acc.hasBio ? 10 : 0;
  const warmPts = Math.min(20, Math.round(acc.warmingHours * 1.25));
  return {
    basePts: 15,
    agePts,
    twoFaPts,
    avatarPts,
    bioPts,
    warmPts,
  };
}

/** Single source of truth readiness threshold aligned with getHealthTier ('ready' = 70-89). */
export const UNIFIED_READINESS_THRESHOLD = 70;

export interface WarmingEligibilityResult {
  eligible: boolean;
  reasonCode?:
    | 'banned'
    | 'frozen'
    | 'session_revoked'
    | 'peer_flood'
    | 'flood_wait'
    | 'quarantined'
    | 'proxy_dead'
    | 'reserve_role'
    | 'disabled'
    | 'archived'
    | 'disconnected';
  reasonAr?: string;
}

/** Blocks unsafe or restricted accounts from entering live/gradual warming or P2P mesh chats. */
export function evaluateAccountWarmingEligibility(
  account: {
    state: string;
    role?: string;
    isDisabled?: boolean;
    isArchived?: boolean;
    hasConnectedSession?: boolean;
  },
  opts: { requireConnected?: boolean } = {}
): WarmingEligibilityResult {
  if (account.isDisabled) {
    return { eligible: false, reasonCode: 'disabled', reasonAr: 'الحساب معطّل ولا يمكن تسخينه.' };
  }
  if (account.isArchived) {
    return { eligible: false, reasonCode: 'archived', reasonAr: 'الحساب مؤرشف — أعده أولاً قبل التسخين.' };
  }
  if (account.role === 'reserve') {
    return { eligible: false, reasonCode: 'reserve_role', reasonAr: 'حساب احتياطي (Reserve) معزول تماماً عن التسخين والتشغيل.' };
  }
  switch (account.state) {
    case 'Banned':
      return { eligible: false, reasonCode: 'banned', reasonAr: 'الحساب محظور نهائياً من تيليغرام.' };
    case 'Frozen':
      return { eligible: false, reasonCode: 'frozen', reasonAr: 'الحساب مجمّد — لا يمكن تسخينه قبل رفع التجميد.' };
    case 'Session Revoked':
      return { eligible: false, reasonCode: 'session_revoked', reasonAr: 'انتهت الجلسة أو تم إلغاؤها — أعد التوثيق أولاً.' };
    case 'PeerFlood':
      return { eligible: false, reasonCode: 'peer_flood', reasonAr: 'الحساب مقيّد بـ PeerFlood — يجب الانتظار وفحص @SpamBot أولاً.' };
    case 'FloodWait':
      return { eligible: false, reasonCode: 'flood_wait', reasonAr: 'الحساب في فترة انتظار FloodWait — أوقف التسخين مؤقتاً.' };
    case 'Quarantined':
      return { eligible: false, reasonCode: 'quarantined', reasonAr: 'الحساب في الحجر الصحي — لا يُسمح بالتسخين قبل فك الحجر.' };
    case 'Proxy Dead':
      return { eligible: false, reasonCode: 'proxy_dead', reasonAr: 'البروكسي متوقف — استبدل البروكسي قبل التسخين.' };
  }
  if (opts.requireConnected && !account.hasConnectedSession) {
    return { eligible: false, reasonCode: 'disconnected', reasonAr: 'الحساب لا يملك جلسة MTProto متصلة.' };
  }
  return { eligible: true };
}

export function formatWarmingCooldownRemaining(
  lastExecutedAtIso: string | null | undefined,
  cooldownHours = 23,
  nowMs = Date.now()
): { due: boolean; remainingMs: number; labelAr: string } {
  if (!lastExecutedAtIso) return { due: true, remainingMs: 0, labelAr: 'جاهز للتنفيذ الآن' };
  const ts = Date.parse(lastExecutedAtIso);
  if (!Number.isFinite(ts)) return { due: true, remainingMs: 0, labelAr: 'جاهز للتنفيذ الآن' };
  const clampedHours = Math.max(1, Math.min(168, Number(cooldownHours) || 23));
  const cooldownMs = clampedHours * 60 * 60 * 1000;
  const remainingMs = Math.max(0, cooldownMs - (nowMs - ts));
  if (remainingMs <= 0) {
    return { due: true, remainingMs: 0, labelAr: 'جاهز للتنفيذ الآن' };
  }
  const totalMin = Math.ceil(remainingMs / 60000);
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const labelAr = hrs > 0 ? `متبقي ${hrs} س و ${mins} د` : `متبقي ${mins} دقيقة`;
  return { due: false, remainingMs, labelAr };
}

const DIVERSE_MESH_DIALOGUES: ReadonlyArray<[string, string]> = [
  ['السلام عليكم، كيف حالك اليوم؟', 'وعليكم السلام أهلاً بك، بخير والحمد لله!'],
  ['صباح الخير، هل تابعت آخر الأخبار اليوم؟', 'صباح النور، نعم كانت هناك تطورات مثيرة للاهتمام.'],
  ['مساء الخير، كيف تسير الأمور معك هذا الأسبوع؟', 'مساء النور، كل شيء يسير بشكل ممتاز شكراً لسؤالك.'],
  ['مرحباً، هل لديك وقت قصير للحديث لاحقاً؟', 'أهلاً وسهلاً، بالتأكيد راسلني عندما تكون جاهزاً.'],
  ['يعطيك العافية، كيف كان يومك؟', 'الله يعافيك، يوم هادئ وإيجابي والحمد لله.'],
  ['أهلاً، ما رأيك في الأجواء اليوم؟', 'يا هلا، الجو رائع جداً اليوم ومناسب للخروج.'],
  ['هلا والله، من زمان ما سمعنا أخبارك.', 'هلا بك، مشغول شوي الفترة الأخيرة لكن الأمور تمام.'],
  ['السلام عليكم، أتمنى لك يوماً موفقاً ومليئاً بالخير.', 'وعليكم السلام، ولك بالمثل يا رب تسلم.'],
  ['صباح الورد، هل بدأت يومك بالقهوة؟', 'صباح النور، أكيد القهوة أول شيء قبل العمل.'],
  ['مساء العافية، هل شاهدت المباراة أمس؟', 'مساء النور، نعم كانت ممتعة جداً في الشوط الثاني.'],
  ['مرحباً، هل تعرف تطبيقاً مفيداً لتنظيم الملاحظات؟', 'أهلاً، أستخدم التطبيق الافتراضي بصراحة سريع وبسيط.'],
  ['تحياتي الطيبة، كيف الأمور عندكم؟', 'حياك الله، كل شيء تمام ونسأل عنكم.'],
  ['أهلاً، هل تنصح بكتاب خفيف للقراءة نهاية الأسبوع؟', 'أهلاً بك، سأرسل لك اسم كتاب أعجبني جداً مؤخراً.'],
  ['السلام عليكم، وصلتك التحديثات الجديدة؟', 'وعليكم السلام، نعم لاحظت تحسينات جميلة في الأداء.'],
  ['مساء الخير، أي خطط لعطلة نهاية الأسبوع؟', 'مساء الورد، راحة واستجمام إن شاء الله مع الأهل.'],
  ['يا هلا، طمّنا عليك كيف الصحة؟', 'الله يسلمك، بألف خير ونعمة والحمد لله.'],
];

export function pickDiverseMeshDialogue(seed = Math.floor(Math.random() * 10000)): { line1: string; line2: string } {
  const idx = Math.abs(Math.floor(seed)) % DIVERSE_MESH_DIALOGUES.length;
  const pair = DIVERSE_MESH_DIALOGUES[idx];
  return { line1: pair[0], line2: pair[1] };
}

const SAFE_REACTION_EMOJIS = ['👍', '❤️', '🔥', '👏', '🎉', '👌'];

export function pickDiverseReactionEmoji(preferred: string | undefined, seed = Math.floor(Math.random() * 100)): string | undefined {
  if (!preferred || !preferred.trim()) return undefined;
  const trimmed = preferred.trim();
  if (trimmed !== 'auto' && Math.abs(seed) % 3 === 0) {
    return trimmed;
  }
  return SAFE_REACTION_EMOJIS[Math.abs(Math.floor(seed)) % SAFE_REACTION_EMOJIS.length];
}

export function computeDiverseHumanDelayMs(minSec: number, maxSec: number, rand = Math.random()): number {
  const lo = Math.max(0.5, minSec);
  const hi = Math.max(lo, maxSec);
  // Subtle triangular-like spread for more natural timing than rigid uniform intervals
  const clamped = Math.max(0, Math.min(1, rand));
  return Math.round((lo + (hi - lo) * clamped) * 1000);
}

