import type { AccountState, AkModuleId, ModuleId } from '../types/omni';

export interface SubModuleItem {
  id: string;
  code: string;
  label: string;
}

export interface ModuleItem {
  id: AkModuleId;
  number: string;
  title: string;
  subModules: SubModuleItem[];
}

export interface AccountStateMeta {
  labelAr: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  dotColor: string;
  descriptionAr: string;
}

export const ACCOUNT_STATE_META: Record<AccountState, AccountStateMeta> = {
  Active: {
    labelAr: 'نشط',
    textColor: 'text-emerald-700',
    bgColor: 'bg-emerald-50',
    borderColor: 'border-emerald-200',
    dotColor: 'bg-emerald-500',
    descriptionAr: 'الحساب جاهز ويعمل بشكل طبيعي ضمن المهام والحملات.',
  },
  Warming: {
    labelAr: 'تسخين',
    textColor: 'text-sky-700',
    bgColor: 'bg-sky-50',
    borderColor: 'border-sky-200',
    dotColor: 'bg-sky-500',
    descriptionAr: 'الحساب يخضع لخطة تسخين تدريجي لرفع موثوقيته.',
  },
  FloodWait: {
    labelAr: 'انتظار FloodWait',
    textColor: 'text-amber-700',
    bgColor: 'bg-amber-50',
    borderColor: 'border-amber-200',
    dotColor: 'bg-amber-500',
    descriptionAr: 'تقييد مؤقت من تيليغرام نتيجة كثرة الطلبات؛ يُعاد تفعيله تلقائياً بعد انتهاء المهلة.',
  },
  Quarantined: {
    labelAr: 'حجر احترازي',
    textColor: 'text-orange-700',
    bgColor: 'bg-orange-50',
    borderColor: 'border-orange-200',
    dotColor: 'bg-orange-500',
    descriptionAr: 'موقوف مؤقتاً للمراجعة أو لحين تحرير الحجر يدوياً أو تلقائياً.',
  },
  PeerFlood: {
    labelAr: 'تقييد مراسلة',
    textColor: 'text-rose-700',
    bgColor: 'bg-rose-50',
    borderColor: 'border-rose-200',
    dotColor: 'bg-rose-500',
    descriptionAr: 'مقيّد من بدء محادثات جديدة مع غير جهات الاتصال (PeerFlood).',
  },
  Frozen: {
    labelAr: 'مجمّد',
    textColor: 'text-indigo-700',
    bgColor: 'bg-indigo-50',
    borderColor: 'border-indigo-200',
    dotColor: 'bg-indigo-500',
    descriptionAr: 'الحساب مجمّد من تيليغرام أو يتطلب استئنافاً عبر @SpamBot.',
  },
  'Proxy Dead': {
    labelAr: 'بروكسي متوقف',
    textColor: 'text-slate-700',
    bgColor: 'bg-slate-100',
    borderColor: 'border-slate-300',
    dotColor: 'bg-slate-500',
    descriptionAr: 'فشل الاتصال بالبروكسي المربوط بالحساب؛ يرجى استبداله أو فحصه.',
  },
  'Session Revoked': {
    labelAr: 'جلسة منتهية',
    textColor: 'text-red-700',
    bgColor: 'bg-red-50',
    borderColor: 'border-red-200',
    dotColor: 'bg-red-500',
    descriptionAr: 'تم إلغاء الجلسة أو تسجيل الخروج منها؛ يلزم إعادة التوثيق.',
  },
  Banned: {
    labelAr: 'محظور',
    textColor: 'text-red-900',
    bgColor: 'bg-red-100',
    borderColor: 'border-red-300',
    dotColor: 'bg-red-700',
    descriptionAr: 'الحساب محظور نهائياً من خوادم تيليغرام.',
  },
};

export const MODULES: ModuleItem[] = [
  {
    id: 'accounts_hub',
    number: '1',
    title: 'مركز الحسابات المتكامل',
    subModules: [
      { id: 'sessions', code: '1.1', label: 'نظرة عامة والجلسات' },
      { id: 'profile-studio', code: '1.2', label: 'الهوية والخصوصية' },
      { id: 'security-checker', code: '1.3', label: 'الفاحص الموحد والأمان 2FA' },
      { id: 'converter', code: '1.4', label: 'المحوّل والبوتات' },
      { id: 'api-gen', code: '1.5', label: 'مفاتيح API' },
      { id: 'fingerprints', code: '1.6', label: 'بصمات الأجهزة' },
      { id: 'sms-reg', code: '1.7', label: 'التسجيل عبر SMS' },
      { id: 'account-logs', code: '1.8', label: 'السجلات والإعدادات' },
    ],
  },
  {
    id: 'proxies_hub',
    number: '2',
    title: 'البروكسيات والشبكة',
    subModules: [{ id: 'proxies', code: '2.1', label: 'مجمع البروكسيات والفحص' }],
  },
  {
    id: 'warmer',
    number: '3',
    title: 'مختبر الجاهزية والتسخين',
    subModules: [
      { id: 'auto-browse', code: '3.1', label: 'التسخين التدريجي والتصفح' },
      { id: 'mesh-chat', code: '3.2', label: 'محادثات الشبكة الداخلية' },
      { id: 'identity', code: '3.3', label: 'مؤشر الثقة ومعايير الهوية' },
      { id: 'scenarios', code: '3.4', label: 'سيناريوهات المحادثات' },
    ],
  },
  {
    id: 'health_protection',
    number: '4',
    title: 'الصحة والحماية',
    subModules: [
      { id: 'spambot', code: '4.1', label: 'فحص SpamBot والاستئناف' },
      { id: 'health-map', code: '4.2', label: 'خريطة صحة الحسابات' },
      { id: 'blacklist', code: '4.3', label: 'القائمة السوداء' },
    ],
  },
  {
    id: 'scraper',
    number: '5',
    title: 'محرك السحب والاكتشاف',
    subModules: [
      { id: 'dashboard', code: '5.0', label: 'لوحة البيانات والمؤشرات' },
      { id: 'members-chat', code: '5.1', label: 'منشئ مهمة الجمع (6 خطوات)' },
      { id: 'group-finder', code: '5.2', label: 'الاكتشاف ومجموعات الأهداف' },
      { id: 'import-export', code: '5.3', label: 'الاستيراد والتصدير (XLSX/CSV)' },
      { id: 'media-archive', code: '5.4', label: 'أرشفة المنشورات والوسائط' },
      { id: 'batch-join', code: '5.5', label: 'الانضمام الدُفعي' },
      { id: 'databases', code: '5.6', label: 'قواعد البيانات والشرائح' },
      { id: 'jobs', code: '5.7', label: 'طابور تنفيذ المهام' },
      { id: 'cleaner-exports', code: '5.8', label: 'المنظّف والصادرات' },
      { id: 'settings', code: '5.9', label: 'إعدادات السحب وجودة البيانات' },
      { id: 'keyword-monitor', code: '5.10', label: 'مراقب الكلمات اللحظي' },
      { id: 'discovery-geo', code: '5.11', label: 'الاكتشاف الجغرافي والـ Bio' },
    ],
  },
  {
    id: 'audience',
    number: '6',
    title: 'مختبر البيانات والجمهور',
    subModules: [
      { id: 'list-manager', code: '6.1', label: 'مدير القوائم' },
      { id: 'filters', code: '6.2', label: 'الفلاتر الـ 12 الذكية' },
      { id: 'ai-scoring', code: '6.3', label: 'التقييم بالذكاء الاصطناعي' },
      { id: 'phone-checker', code: '6.4', label: 'فاحص أرقام الهواتف' },
    ],
  },
  {
    id: 'adder',
    number: '7',
    title: 'النمو والدعوة والإضافة',
    subModules: [
      { id: 'dashboard', code: '7.0', label: 'لوحة النمو والتنبيهات' },
      { id: 'campaign-builder', code: '7.1', label: 'الدعوة المباشرة والوتيرة' },
      { id: 'rotation', code: '7.2', label: 'خوارزميات التدوير والأهلية' },
      { id: 'destinations', code: '7.3', label: 'إدارة الوجهات والسعة' },
      { id: 'methods', code: '7.4', label: 'طرق النمو والروابط وQR' },
      { id: 'join-requests', code: '7.5', label: 'طلبات الانضمام والفرز' },
      { id: 'results', code: '7.6', label: 'النتائج والاحتفاظ والتدقيق' },
      { id: 'onboarding', code: '7.7', label: 'استقبال الأعضاء والامتثال' },
      { id: 'settings', code: '7.8', label: 'إعدادات النمو وسياسات الأخطاء' },
      { id: 'auto-join-leave', code: '7.9', label: 'الانضمام والمغادرة التلقائية' },
      { id: 'admin-invite', code: '7.10', label: 'الإضافة عبر المشرفين' },
    ],
  },
  {
    id: 'messaging',
    number: '8',
    title: 'حملات المراسلة والاستقطاب',
    subModules: [
      { id: 'dm-campaigns', code: '8.1', label: 'حملات الرسائل المباشرة' },
      { id: 'sequences', code: '8.2', label: 'تسلسلات المتابعة' },
      { id: 'media-notes', code: '8.3', label: 'الصوت والفيديو الدائري' },
    ],
  },
  {
    id: 'publishing',
    number: '9',
    title: 'النشر المجدول والمحتوى',
    subModules: [
      { id: 'scheduler', code: '9.1', label: 'جدولة المنشورات' },
      { id: 'views-reactions', code: '9.2', label: 'المشاهدات والتفاعلات' },
      { id: 'stories-cloner', code: '9.3', label: 'نسخ وأرشيف القصص' },
    ],
  },
  {
    id: 'engagement',
    number: '10',
    title: 'التفاعل والاستطلاعات',
    subModules: [{ id: 'poll-voter', code: '10.1', label: 'التصويت في الاستطلاعات' }],
  },
  {
    id: 'creation_tools',
    number: '11',
    title: 'أدوات الإنشاء والتحويل',
    subModules: [
      { id: 'group-cloner', code: '11.1', label: 'استنساخ المجموعات' },
      { id: 'converter', code: '11.2', label: 'محوّل الجلسات' },
      { id: 'batch-creator', code: '11.3', label: 'منشئ المجموعات بالدفعات' },
    ],
  },
  {
    id: 'campaign_orchestrator',
    number: '12',
    title: 'منسّق الحملات والقيادة',
    subModules: [
      { id: 'overview', code: '12.1', label: 'نظرة عامة' },
      { id: 'live-monitor', code: '12.2', label: 'المراقبة الحية' },
      { id: 'health-map', code: '12.3', label: 'خريطة صحة الحسابات' },
    ],
  },
  {
    id: 'inbox',
    number: '13',
    title: 'صندوق الوارد الموحد',
    subModules: [{ id: 'unified-inbox', code: '13.1', label: 'المحادثات والرد الذكي' }],
  },
  {
    id: 'analytics',
    number: '14',
    title: 'التحليلات والتقارير',
    subModules: [
      { id: 'campaign-reports', code: '14.1', label: 'تقارير الحملات' },
      { id: 'account-perf', code: '14.2', label: 'أداء الحسابات' },
      { id: 'export-center', code: '14.3', label: 'مركز التصدير' },
    ],
  },
  {
    id: 'platform',
    number: '15',
    title: 'إدارة المنصة والنظام',
    subModules: [
      { id: 'workspaces', code: '15.1', label: 'مساحات العمل' },
      { id: 'users', code: '15.2', label: 'المستخدمون والمشغلون' },
      { id: 'rbac', code: '15.3', label: 'الأدوار والصلاحيات' },
      { id: 'approvals', code: '15.4', label: 'الموافقات وسجل التدقيق' },
      { id: 'backup', code: '15.5', label: 'النسخ الاحتياطي' },
      { id: 'system-settings', code: '15.6', label: 'إعدادات النظام' },
    ],
  },
];

const LEGACY_MAP: Record<string, { moduleId: AkModuleId; fallbackSub: string }> = {
  command: { moduleId: 'campaign_orchestrator', fallbackSub: 'overview' },
  vault: { moduleId: 'accounts_hub', fallbackSub: 'sessions' },
  outreach: { moduleId: 'messaging', fallbackSub: 'dm-campaigns' },
  growth: { moduleId: 'publishing', fallbackSub: 'views-reactions' },
  infrastructure: { moduleId: 'platform', fallbackSub: 'system-settings' },
};

export function resolveModuleSelection(
  moduleId: ModuleId,
  subModuleId?: string
): { moduleId: AkModuleId; subModuleId: string } {
  // Handle legacy origins cleanly
  if (moduleId in LEGACY_MAP) {
    if (moduleId === 'infrastructure' && subModuleId === 'proxies') {
      return { moduleId: 'proxies_hub', subModuleId: 'proxies' };
    }
    if (moduleId === 'infrastructure' && subModuleId === 'blacklist') {
      return { moduleId: 'health_protection', subModuleId: 'blacklist' };
    }
    if (moduleId === 'infrastructure' && subModuleId === 'scheduler') {
      return { moduleId: 'publishing', subModuleId: 'scheduler' };
    }
    if (moduleId === 'outreach' && subModuleId === 'unified-inbox') {
      return { moduleId: 'inbox', subModuleId: 'unified-inbox' };
    }
    if (moduleId === 'growth' && subModuleId === 'poll-voter') {
      return { moduleId: 'engagement', subModuleId: 'poll-voter' };
    }
    if (moduleId === 'growth' && subModuleId === 'auto-join-leave') {
      return { moduleId: 'adder', subModuleId: 'auto-join-leave' };
    }
    if (moduleId === 'vault' && subModuleId === 'spambot') {
      return { moduleId: 'health_protection', subModuleId: 'spambot' };
    }
    if (moduleId === 'command' && subModuleId === 'health-map') {
      return { moduleId: 'health_protection', subModuleId: 'health-map' };
    }
    const mapped = LEGACY_MAP[moduleId];
    const targetMod = MODULES.find((m) => m.id === mapped.moduleId) ?? MODULES[0];
    const foundSub = subModuleId ? targetMod.subModules.find((s) => s.id === subModuleId) : undefined;
    return {
      moduleId: targetMod.id,
      subModuleId: foundSub?.id ?? mapped.fallbackSub ?? targetMod.subModules[0].id,
    };
  }

  const targetMod = MODULES.find((m) => m.id === moduleId) ?? MODULES[0];
  const normalizedSub =
    targetMod.id === 'scraper' && subModuleId === 'geo-radar' ? 'import-export' : subModuleId;
  const foundSub = normalizedSub ? targetMod.subModules.find((s) => s.id === normalizedSub) : undefined;
  return {
    moduleId: targetMod.id,
    subModuleId: foundSub?.id ?? targetMod.subModules[0].id,
  };
}
