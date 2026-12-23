import type {
  AkModuleId,
  ApprovalRequest,
  OperatorContextSummary,
  PlatformRole,
  PlatformSystemRoleSlug,
  SensitivePermission,
} from '../types/omni';

export const ALL_AK_MODULE_IDS: AkModuleId[] = [
  'accounts_hub',
  'proxies_hub',
  'warmer',
  'health_protection',
  'scraper',
  'audience',
  'adder',
  'messaging',
  'publishing',
  'engagement',
  'creation_tools',
  'campaign_orchestrator',
  'inbox',
  'analytics',
  'platform',
];

export const ALL_SENSITIVE_PERMISSIONS: SensitivePermission[] = [
  'view_phones',
  'export_sessions',
  'view_2fa_secrets',
  'delete_accounts',
  'transfer_ownership',
  'bulk_export',
  'export_proxy_credentials',
  'manage_api_keys',
];

export const SENSITIVE_PERMISSION_LABELS: Record<
  SensitivePermission,
  { labelAr: string; descriptionAr: string; riskLevel: 'medium' | 'high' | 'critical' }
> = {
  view_phones: {
    labelAr: 'كشف أرقام الهواتف الكاملة',
    descriptionAr: 'عرض أرقام الحسابات والجمهور غير المقنّعة داخل القوائم والتفاصيل',
    riskLevel: 'medium',
  },
  export_sessions: {
    labelAr: 'تصدير ملفات الجلسات (Session Export)',
    descriptionAr: 'استخراج StringSession أو حزمة الجلسة للاستخدام الخارجي',
    riskLevel: 'critical',
  },
  view_2fa_secrets: {
    labelAr: 'عرض أسرار المصادقة الثنائية (2FA)',
    descriptionAr: 'الاطلاع على كلمات مرور 2FA وأسرار الحسابات الحساسة',
    riskLevel: 'critical',
  },
  delete_accounts: {
    labelAr: 'حذف الحسابات نهائياً',
    descriptionAr: 'إزالة الحسابات أو تنفيذ حذف جماعي من مساحة العمل',
    riskLevel: 'high',
  },
  transfer_ownership: {
    labelAr: 'نقل الملكية واستعادة النسخ الكاملة',
    descriptionAr: 'استعادة لقطات قاعدة البيانات أو تعديل ملكية مساحة العمل',
    riskLevel: 'critical',
  },
  bulk_export: {
    labelAr: 'التصدير الجماعي للبيانات والجمهور',
    descriptionAr: 'تصدير قوائم الجمهور والتقارير خارجياً بدون أسرار الاتصال',
    riskLevel: 'medium',
  },
  export_proxy_credentials: {
    labelAr: 'تصدير بيانات اعتماد البروكسيات',
    descriptionAr: 'تصدير كلمات المرور ومفاتيح MTProto للبروكسيات كنص صريح خارج المنصة',
    riskLevel: 'critical',
  },
  manage_api_keys: {
    labelAr: 'إدارة مفاتيح API والتكاملات',
    descriptionAr: 'إضافة وحذف مفاتيح Telegram API ومفاتيح التكامل',
    riskLevel: 'high',
  },
};

export const MODULE_LABELS_AR: Record<AkModuleId, string> = {
  accounts_hub: 'مركز الحسابات',
  proxies_hub: 'مركز البروكسيات',
  warmer: 'محرك التسخين',
  health_protection: 'الصحة والحماية',
  scraper: 'جمع البيانات',
  audience: 'جودة البيانات',
  adder: 'النمو والدعوة',
  messaging: 'المراسلة',
  publishing: 'النشر',
  engagement: 'التفاعل',
  creation_tools: 'أدوات الإنشاء',
  campaign_orchestrator: 'منسّق الحملات',
  inbox: 'صندوق الوارد',
  analytics: 'التحليلات والسجلات',
  platform: 'المنصة',
};

function fullReadWriteMap(): Record<string, ('read' | 'write')[]> {
  const out: Record<string, ('read' | 'write')[]> = {};
  for (const m of ALL_AK_MODULE_IDS) {
    out[m] = ['read', 'write'];
  }
  return out;
}

function readOnlyMap(): Record<string, ('read' | 'write')[]> {
  const out: Record<string, ('read' | 'write')[]> = {};
  for (const m of ALL_AK_MODULE_IDS) {
    out[m] = ['read'];
  }
  return out;
}

export const SYSTEM_ROLE_DEFINITIONS: Array<{
  slug: PlatformSystemRoleSlug;
  nameAr: string;
  modulePermissions: Record<string, ('read' | 'write')[]>;
  sensitivePermissions: SensitivePermission[];
}> = [
  {
    slug: 'owner',
    nameAr: 'المالك (Owner)',
    modulePermissions: fullReadWriteMap(),
    sensitivePermissions: [...ALL_SENSITIVE_PERMISSIONS],
  },
  {
    slug: 'admin',
    nameAr: 'مدير عام (Admin)',
    modulePermissions: fullReadWriteMap(),
    sensitivePermissions: [
      'view_phones',
      'export_sessions',
      'delete_accounts',
      'bulk_export',
      'export_proxy_credentials',
      'manage_api_keys',
    ],
  },
  {
    slug: 'supervisor',
    nameAr: 'مشرف عمليات (Supervisor)',
    modulePermissions: {
      accounts_hub: ['read', 'write'],
      proxies_hub: ['read', 'write'],
      warmer: ['read', 'write'],
      health_protection: ['read', 'write'],
      scraper: ['read', 'write'],
      audience: ['read', 'write'],
      adder: ['read', 'write'],
      messaging: ['read', 'write'],
      publishing: ['read', 'write'],
      engagement: ['read', 'write'],
      creation_tools: ['read', 'write'],
      campaign_orchestrator: ['read', 'write'],
      inbox: ['read', 'write'],
      analytics: ['read'],
      platform: ['read'],
    },
    sensitivePermissions: ['view_phones', 'bulk_export'],
  },
  {
    slug: 'operator',
    nameAr: 'مشغل (Operator)',
    modulePermissions: {
      accounts_hub: ['read'],
      proxies_hub: ['read'],
      warmer: ['read', 'write'],
      health_protection: ['read'],
      scraper: ['read', 'write'],
      audience: ['read', 'write'],
      adder: ['read', 'write'],
      messaging: ['read', 'write'],
      publishing: ['read', 'write'],
      engagement: ['read', 'write'],
      creation_tools: ['read', 'write'],
      campaign_orchestrator: ['read', 'write'],
      inbox: ['read', 'write'],
      analytics: ['read'],
      platform: [],
    },
    sensitivePermissions: [],
  },
  {
    slug: 'viewer',
    nameAr: 'مشاهد فقط (Viewer)',
    modulePermissions: readOnlyMap(),
    sensitivePermissions: [],
  },
];

export function normalizeWorkspaceSlug(name: string, fallback = 'workspace'): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) return fallback;
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return (ascii || fallback).slice(0, 40);
}

export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, reason: 'كلمة المرور يجب أن لا تقل عن 8 أحرف.' };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { valid: false, reason: 'كلمة المرور يجب أن تحتوي على حرف إنجليزي واحد ورقم واحد على الأقل.' };
  }
  return { valid: true };
}

export function maskSensitivePhone(phone: string, canViewPhones: boolean): string {
  if (canViewPhones || !phone) return phone;
  const trimmed = phone.trim();
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function isMembershipActive(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return true;
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return true;
  return ts > nowMs;
}

export function computeEffectivePermissions(
  role: Pick<PlatformRole, 'modulePermissions' | 'sensitivePermissions' | 'slug'>,
  membershipExpiresAt?: string | null,
  nowMs = Date.now()
): {
  active: boolean;
  modulePermissions: Record<string, ('read' | 'write')[]>;
  sensitivePermissions: SensitivePermission[];
} {
  if (!isMembershipActive(membershipExpiresAt, nowMs)) {
    return {
      active: false,
      modulePermissions: {},
      sensitivePermissions: [],
    };
  }
  if (role.slug === 'owner') {
    return {
      active: true,
      modulePermissions: fullReadWriteMap(),
      sensitivePermissions: [...ALL_SENSITIVE_PERMISSIONS],
    };
  }
  return {
    active: true,
    modulePermissions: role.modulePermissions || {},
    sensitivePermissions: Array.isArray(role.sensitivePermissions) ? role.sensitivePermissions : [],
  };
}

export function hasModuleAccess(
  ctx: Pick<OperatorContextSummary, 'user' | 'activeRoleSlug' | 'effectiveModulePermissions' | 'membershipExpiresAt'>,
  moduleId: AkModuleId | string,
  level: 'read' | 'write' = 'read',
  nowMs = Date.now()
): boolean {
  if (!isMembershipActive(ctx.membershipExpiresAt, nowMs)) return false;
  if (ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner') return true;
  const perms = ctx.effectiveModulePermissions?.[moduleId] || [];
  if (level === 'read') {
    return perms.includes('read') || perms.includes('write');
  }
  return perms.includes('write');
}

export function hasSensitivePermission(
  ctx: Pick<OperatorContextSummary, 'user' | 'activeRoleSlug' | 'effectiveSensitivePermissions' | 'membershipExpiresAt'>,
  permission: SensitivePermission,
  nowMs = Date.now()
): boolean {
  if (!isMembershipActive(ctx.membershipExpiresAt, nowMs)) return false;
  if (ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner') return true;
  return ctx.effectiveSensitivePermissions.includes(permission);
}

export function canAccessAccountScope(
  ctx: Pick<OperatorContextSummary, 'user' | 'activeRoleSlug' | 'scopedAccountIds' | 'scopedFolderIds' | 'membershipExpiresAt'>,
  accountId: string,
  folderId?: number | null,
  nowMs = Date.now()
): boolean {
  if (!isMembershipActive(ctx.membershipExpiresAt, nowMs)) return false;
  if (ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner') return true;
  const hasAccScope = Array.isArray(ctx.scopedAccountIds) && ctx.scopedAccountIds.length > 0;
  const hasFolderScope = Array.isArray(ctx.scopedFolderIds) && ctx.scopedFolderIds.length > 0;
  if (!hasAccScope && !hasFolderScope) return true;
  if (hasAccScope && ctx.scopedAccountIds.includes(accountId)) return true;
  if (hasFolderScope && folderId !== null && folderId !== undefined && ctx.scopedFolderIds.includes(Number(folderId))) {
    return true;
  }
  return false;
}

export function canApproveRequest(
  ctx: Pick<OperatorContextSummary, 'user' | 'activeRoleSlug'> & {
    effectiveSensitivePermissions?: SensitivePermission[];
  },
  req: Pick<ApprovalRequest, 'requestedByUserId' | 'status'> & {
    actionType?: SensitivePermission;
  }
): { allowed: boolean; reason?: string } {
  if (req.status !== 'pending') {
    return { allowed: false, reason: 'الطلب لم يعد في حالة انتظار المراجعة.' };
  }
  const isOwner = ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner';
  if (!isOwner && ctx.activeRoleSlug !== 'admin') {
    return { allowed: false, reason: 'مراجعة واعتماد الطلبات الحساسة مقتصرة على المالك أو المدير العام.' };
  }
  if (req.requestedByUserId === ctx.user.id && !ctx.user.isPlatformOwner) {
    return { allowed: false, reason: 'لا يمكن لنفس مقدم الطلب اعتماد طلبه الحساس ذاتياً.' };
  }
  if (!isOwner && req.actionType && Array.isArray(ctx.effectiveSensitivePermissions)) {
    if (!ctx.effectiveSensitivePermissions.includes(req.actionType)) {
      return {
        allowed: false,
        reason: `لا يمكن لمدير المساحة اعتماد طلب (${req.actionType}) لأنه لا يملك هذه الصلاحية الحساسة.`,
      };
    }
  }
  return { allowed: true };
}
