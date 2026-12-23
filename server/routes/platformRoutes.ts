import { Router, type Request, type Response } from 'express';
import {
  ALL_SENSITIVE_PERMISSIONS,
  canAccessAccountScope,
  canApproveRequest,
  hasSensitivePermission,
  validatePasswordStrength,
} from '../../src/engine/platformRbacLogic';
import { getAccountById, getFullClientState, platformRepo } from '../db';
import type { OperatorContextSummary, SensitivePermission } from '../../src/types/omni';

export interface PlatformRequest extends Request {
  operatorContext?: OperatorContextSummary;
  bearerToken?: string;
}

const loginIpAttempts = new Map<string, { count: number; resetAt: number }>();

const ipLimiterCleanup = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginIpAttempts.entries()) {
    if (v.resetAt <= now) loginIpAttempts.delete(k);
  }
}, 5 * 60_000);
ipLimiterCleanup.unref?.();

function checkIpRateLimit(bucket: string, ip: string, maxAttempts = 25, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  const key = `${bucket}:${ip || 'unknown'}`;
  const entry = loginIpAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    if (loginIpAttempts.size > 10_000) {
      for (const [k, v] of loginIpAttempts.entries()) {
        if (v.resetAt <= now) loginIpAttempts.delete(k);
      }
    }
    loginIpAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

function checkIpLoginRateLimit(ip: string): boolean {
  return checkIpRateLimit('login', ip, 25, 10 * 60_000);
}

function getCtx(req: Request): OperatorContextSummary {
  const pReq = req as PlatformRequest;
  return (
    pReq.operatorContext ??
    platformRepo.resolveOperatorContext({
      bearerToken: pReq.bearerToken,
      requestedWorkspaceId: req.header('X-Workspace-Id') || 'ws-default',
    })
  );
}

function requireAdminOrOwner(ctx: OperatorContextSummary, res: Response): boolean {
  if (ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner' || ctx.activeRoleSlug === 'admin') {
    return true;
  }
  platformRepo.appendRbacAuditEvent({
    workspaceId: ctx.activeWorkspaceId,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email,
    actorRole: ctx.activeRoleSlug,
    action: 'platform.admin_check',
    targetType: 'platform',
    targetId: ctx.activeWorkspaceId,
    decision: 'deny',
    details: { reason: 'Requires Owner or Admin role' },
  });
  res.status(403).json({ error: 'هذا الإجراء متاح فقط للمالك أو المدير العام.' });
  return false;
}

export function createPlatformRouter(): Router {
  const router = Router();

  // API-103: Auth Context
  router.get('/auth/me', (req, res) => {
    const ctx = getCtx(req);
    const allWorkspaces = platformRepo.listWorkspaces(true);
    const workspaces = !ctx.authenticated
      ? []
      : ctx.user.isPlatformOwner
      ? allWorkspaces
      : allWorkspaces.filter((w) => platformRepo.listAccessibleWorkspaceIds(ctx.user.id).has(w.id));
    res.json({
      operatorContext: ctx,
      ownerHasPassword: platformRepo.ownerHasPasswordSet(),
      workspaces,
    });
  });

  // API-104: Setup or update Owner password
  router.post('/auth/setup-owner', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    if (!checkIpRateLimit('setup-owner', ip, 10, 10 * 60_000)) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح للمحاولات. انتظر بضع دقائق.' });
    }
    const ctx = getCtx(req);
    if (!ctx.user.isPlatformOwner && ctx.activeRoleSlug !== 'owner') {
      return res.status(403).json({ error: 'إعداد كلمة مرور المالك مقتصر على المالك فقط.' });
    }
    const { password, currentPassword, totpCode } = (req.body || {}) as {
      password?: string;
      currentPassword?: string;
      totpCode?: string;
    };
    if (platformRepo.ownerHasPasswordSet() && ctx.authMode === 'session_token') {
      const verified = platformRepo.verifyUserReauth(ctx.user.id, { password: currentPassword, totpCode });
      if (!verified) {
        return res.status(403).json({
          error: 'يتطلب تغيير كلمة مرور المالك تأكيد كلمة المرور الحالية أو رمز TOTP حالي.',
        });
      }
    }
    const check = validatePasswordStrength(password || '');
    if (!check.valid) {
      return res.status(400).json({ error: check.reason });
    }
    platformRepo.ensureOwnerHasPassword(password!);
    platformRepo.appendRbacAuditEvent({
      workspaceId: ctx.activeWorkspaceId,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email,
      actorRole: ctx.activeRoleSlug,
      action: 'auth.owner_password_set',
      targetType: 'user',
      targetId: 'usr-owner-local',
      decision: 'allow',
    });
    return res.json({ ok: true, ownerHasPassword: true, state: getFullClientState(ctx) });
  });

  // API-105: Login (supports testing user sessions even while authRequired=false)
  router.post('/auth/login', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    if (!checkIpLoginRateLimit(ip)) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح لمحاولات الدخول. انتظر بضع دقائق.' });
    }
    try {
      const { email, password, totpCode, workspaceId } = (req.body || {}) as {
        email?: string;
        password?: string;
        totpCode?: string;
        workspaceId?: string;
      };
      if (!email?.trim() || !password) {
        return res.status(400).json({ error: 'البريد الإلكتروني وكلمة المرور مطلوبان.' });
      }
      const result = platformRepo.authenticateCredentials({
        email,
        password,
        totpCode,
        ipAddress: ip,
        userAgent: req.header('User-Agent') || '',
        preferredWorkspaceId: workspaceId || req.header('X-Workspace-Id') || 'ws-default',
      });
      const nextCtx = platformRepo.resolveOperatorContext({
        bearerToken: result.token,
        requestedWorkspaceId: result.activeWorkspaceId,
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: nextCtx.activeWorkspaceId,
        actorUserId: result.user.id,
        actorEmail: result.user.email,
        actorRole: nextCtx.activeRoleSlug,
        action: 'auth.login',
        targetType: 'session',
        targetId: result.sessionId,
        decision: 'allow',
        details: { ip },
      });
      return res.json({
        token: result.token,
        user: result.user,
        activeWorkspaceId: nextCtx.activeWorkspaceId,
        operatorContext: nextCtx,
      });
    } catch (err) {
      return res.status(401).json({ error: err instanceof Error ? err.message : 'فشل تسجيل الدخول.' });
    }
  });

  // API-106: Logout
  router.post('/auth/logout', (req, res) => {
    const pReq = req as PlatformRequest;
    const ctx = getCtx(req);
    if (pReq.bearerToken) {
      platformRepo.revokeSessionByToken(pReq.bearerToken);
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'auth.logout',
        targetType: 'session',
        targetId: ctx.user.id,
        decision: 'info',
      });
    }
    const fallbackCtx = platformRepo.resolveOperatorContext({ requestedWorkspaceId: ctx.activeWorkspaceId });
    return res.json({ ok: true, operatorContext: fallbackCtx });
  });

  // API-107: Toggle requirePlatformAuth
  router.post('/auth/toggle-require', (req, res) => {
    const ctx = getCtx(req);
    if (!ctx.user.isPlatformOwner && ctx.activeRoleSlug !== 'owner') {
      return res.status(403).json({ error: 'تفعيل أو إيقاف بوابة الدخول مقتصر على المالك فقط.' });
    }
    const { enabled, ownerPassword, currentPassword, totpCode } = (req.body || {}) as {
      enabled?: boolean;
      ownerPassword?: string;
      currentPassword?: string;
      totpCode?: string;
    };
    const nextEnabled = Boolean(enabled);
    if (!nextEnabled && ctx.authMode === 'session_token' && platformRepo.ownerHasPasswordSet()) {
      const verified = platformRepo.verifyUserReauth(ctx.user.id, { password: currentPassword, totpCode });
      if (!verified) {
        return res.status(403).json({
          error: 'يتطلب تعطيل بوابة الدخول الإلزامية تأكيد كلمة المرور الحالية أو رمز TOTP حالي.',
        });
      }
    }
    if (nextEnabled && !platformRepo.ownerHasPasswordSet()) {
      if (!ownerPassword) {
        return res.status(400).json({ error: 'يرجى تعيين كلمة مرور للمالك قبل تفعيل قفل تسجيل الدخول.' });
      }
      const check = validatePasswordStrength(ownerPassword);
      if (!check.valid) return res.status(400).json({ error: check.reason });
      platformRepo.ensureOwnerHasPassword(ownerPassword);
    }
    platformRepo.setPlatformAuthRequired(nextEnabled);
    platformRepo.appendRbacAuditEvent({
      workspaceId: ctx.activeWorkspaceId,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email,
      actorRole: ctx.activeRoleSlug,
      action: 'auth.toggle_require',
      targetType: 'setting',
      targetId: 'requirePlatformAuth',
      decision: 'allow',
      details: { enabled: nextEnabled },
    });
    const updatedCtx = platformRepo.resolveOperatorContext({
      bearerToken: (req as PlatformRequest).bearerToken,
      requestedWorkspaceId: ctx.activeWorkspaceId,
    });
    return res.json({ authRequired: nextEnabled, operatorContext: updatedCtx, state: getFullClientState(updatedCtx) });
  });

  // API-108..110: TOTP 2FA setup / verify / disable
  router.post('/auth/totp/setup', (req, res) => {
    const ctx = getCtx(req);
    if (ctx.authMode === 'session_token' && ctx.user.totpEnabled) {
      const { password, totpCode } = (req.body || {}) as { password?: string; totpCode?: string };
      const verified = platformRepo.verifyUserReauth(ctx.user.id, { password, totpCode });
      if (!verified) {
        return res.status(403).json({
          error: 'يتطلب إعادة إعداد المصادقة الثنائية تأكيد كلمة المرور الحالية أو رمز TOTP حالي.',
        });
      }
    }
    const setup = platformRepo.setupUserTotp(ctx.user.id);
    return res.json(setup);
  });

  router.post('/auth/totp/verify', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    if (!checkIpRateLimit('totp-verify', ip, 10, 10 * 60_000)) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح لمحاولات رمز التحقق. انتظر بضع دقائق.' });
    }
    try {
      const ctx = getCtx(req);
      const { code } = (req.body || {}) as { code?: string };
      platformRepo.verifyAndEnableUserTotp(ctx.user.id, code || '');
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'auth.totp_enabled',
        targetType: 'user',
        targetId: ctx.user.id,
        decision: 'allow',
      });
      return res.json({ ok: true, state: getFullClientState(ctx) });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تفعيل المصادقة الثنائية.' });
    }
  });

  router.post('/auth/totp/disable', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    if (!checkIpRateLimit('totp-disable', ip, 10, 10 * 60_000)) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح للمحاولات. انتظر بضع دقائق.' });
    }
    const ctx = getCtx(req);
    const { password, totpCode } = (req.body || {}) as { password?: string; totpCode?: string };
    if (ctx.authMode === 'session_token' && ctx.user.totpEnabled) {
      const verified = platformRepo.verifyUserReauth(ctx.user.id, { password, totpCode });
      if (!verified) {
        return res.status(403).json({
          error: 'يتطلب تعطيل المصادقة الثنائية تأكيد كلمة المرور الحالية أو رمز TOTP حالي.',
        });
      }
    }
    platformRepo.disableUserTotp(ctx.user.id);
    platformRepo.appendRbacAuditEvent({
      workspaceId: ctx.activeWorkspaceId,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email,
      actorRole: ctx.activeRoleSlug,
      action: 'auth.totp_disabled',
      targetType: 'user',
      targetId: ctx.user.id,
      decision: 'allow',
    });
    return res.json({ ok: true, state: getFullClientState(ctx) });
  });

  // API-111..114: Workspaces CRUD
  router.get('/workspaces', (req, res) => {
    const ctx = getCtx(req);
    const all = platformRepo.listWorkspaces(true);
    if (ctx.user.isPlatformOwner) {
      return res.json({ workspaces: all });
    }
    const allowedIds = platformRepo.listAccessibleWorkspaceIds(ctx.user.id);
    res.json({ workspaces: all.filter((w) => allowedIds.has(w.id)) });
  });

  router.post('/workspaces', (req, res) => {
    const ctx = getCtx(req);
    if (!ctx.user.isPlatformOwner && ctx.activeRoleSlug !== 'owner') {
      return res.status(403).json({ error: 'إنشاء مساحات عمل جديدة مقتصر على المالك فقط.' });
    }
    try {
      const { name, description, timezone, currency } = (req.body || {}) as {
        name?: string;
        description?: string;
        timezone?: string;
        currency?: string;
      };
      const workspace = platformRepo.createWorkspace({
        name: name || '',
        description,
        timezone,
        currency,
        ownerUserId: ctx.user.id,
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: workspace.id,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'workspace.create',
        targetType: 'workspace',
        targetId: workspace.id,
        decision: 'allow',
        details: { name: workspace.name },
      });
      const allWorkspaces = platformRepo.listWorkspaces(true);
      const visibleWorkspaces = ctx.user.isPlatformOwner
        ? allWorkspaces
        : allWorkspaces.filter((w) => platformRepo.listAccessibleWorkspaceIds(ctx.user.id).has(w.id));
      res.json({ workspace, workspaces: visibleWorkspaces, state: getFullClientState(ctx) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء مساحة العمل.' });
    }
  });

  router.patch('/workspaces/:id', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    if (!ctx.user.isPlatformOwner && req.params.id !== ctx.activeWorkspaceId) {
      return res.status(403).json({ error: 'تعديل مساحات العمل الأخرى مقتصر على مالك المنصة فقط.' });
    }
    try {
      const workspace = platformRepo.updateWorkspace(req.params.id, req.body || {});
      platformRepo.appendRbacAuditEvent({
        workspaceId: workspace.id,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'workspace.update',
        targetType: 'workspace',
        targetId: workspace.id,
        decision: 'allow',
      });
      const allWorkspaces = platformRepo.listWorkspaces(true);
      const visibleWorkspaces = ctx.user.isPlatformOwner
        ? allWorkspaces
        : allWorkspaces.filter((w) => platformRepo.listAccessibleWorkspaceIds(ctx.user.id).has(w.id));
      res.json({ workspace, workspaces: visibleWorkspaces, state: getFullClientState(ctx) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث مساحة العمل.' });
    }
  });

  router.delete('/workspaces/:id', (req, res) => {
    const ctx = getCtx(req);
    if (!ctx.user.isPlatformOwner) {
      return res.status(403).json({ error: 'حذف مساحة العمل مقتصر على مالك المنصة فقط.' });
    }
    try {
      platformRepo.deleteWorkspaceIfEmpty(req.params.id);
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'workspace.delete',
        targetType: 'workspace',
        targetId: req.params.id,
        decision: 'allow',
      });
      res.json({ workspaces: platformRepo.listWorkspaces(true), state: getFullClientState(ctx) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حذف مساحة العمل.' });
    }
  });

  // API-115: Platform Overview (Users, Members, Roles, Invitations, Sessions, Approvals, Audit)
  router.get('/overview', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    const pReq = req as PlatformRequest;
    const wsId = ctx.activeWorkspaceId;
    const allWorkspaces = platformRepo.listWorkspaces(true);
    const allowedWsIds = ctx.user.isPlatformOwner ? null : platformRepo.listAccessibleWorkspaceIds(ctx.user.id);
    res.json({
      workspaceId: wsId,
      ownerHasPassword: platformRepo.ownerHasPasswordSet(),
      workspaces: allowedWsIds ? allWorkspaces.filter((w) => allowedWsIds.has(w.id)) : allWorkspaces,
      roles: platformRepo.listRoles(wsId),
      members: platformRepo.listWorkspaceMembers(wsId),
      users: platformRepo.listPlatformUsers(ctx.user.isPlatformOwner ? undefined : wsId),
      invitations: platformRepo.listInvitations(wsId),
      sessions: platformRepo.listSessions(pReq.bearerToken, ctx.user.isPlatformOwner ? undefined : wsId),
      approvalRequests: platformRepo.listApprovalRequests(wsId),
      auditEvents: platformRepo.listRbacAuditEvents(wsId, 120),
    });
  });

  // API-116..117: Members & Scope Assignments
  router.post('/members', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    try {
      const { email, displayName, password, roleId, scopedAccountIds, scopedFolderIds, expiresAt } = (req.body ||
        {}) as {
        email?: string;
        displayName?: string;
        password?: string;
        roleId?: string;
        scopedAccountIds?: string[];
        scopedFolderIds?: number[];
        expiresAt?: string | null;
      };
      const passCheck = validatePasswordStrength(password || '');
      if (!passCheck.valid) return res.status(400).json({ error: passCheck.reason });
      const member = platformRepo.createUserWithMembership(ctx.activeWorkspaceId, {
        email: email || '',
        displayName: displayName || '',
        password: password!,
        roleId: roleId || '',
        scopedAccountIds,
        scopedFolderIds,
        expiresAt,
        actorIsOwner: ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner',
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'member.create',
        targetType: 'member',
        targetId: member.id,
        decision: 'allow',
        details: { email: member.email, roleSlug: member.roleSlug },
      });
      res.json({ member, members: platformRepo.listWorkspaceMembers(ctx.activeWorkspaceId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إضافة المشغّل.' });
    }
  });

  router.patch('/members/:id', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    try {
      const member = platformRepo.updateMembership(ctx.activeWorkspaceId, req.params.id, {
        ...(req.body || {}),
        actorIsOwner: ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner',
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'member.update',
        targetType: 'member',
        targetId: member.id,
        decision: 'allow',
        details: { roleSlug: member.roleSlug, isActive: member.isActive, expiresAt: member.expiresAt },
      });
      res.json({ member, members: platformRepo.listWorkspaceMembers(ctx.activeWorkspaceId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تحديث صلاحيات العضو.' });
    }
  });

  // API-118..120: Invitations
  router.post('/invitations', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    try {
      const { email, roleId, scopedAccountIds, scopedFolderIds, expiresInHours } = (req.body || {}) as {
        email?: string;
        roleId?: string;
        scopedAccountIds?: string[];
        scopedFolderIds?: number[];
        expiresInHours?: number;
      };
      const result = platformRepo.createInvitation(ctx.activeWorkspaceId, {
        email: email || '',
        roleId: roleId || '',
        scopedAccountIds,
        scopedFolderIds,
        expiresInHours,
        invitedByUserId: ctx.user.id,
        invitedByName: ctx.user.displayName,
        actorIsOwner: ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner',
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'invitation.create',
        targetType: 'invitation',
        targetId: result.invitation.id,
        decision: 'allow',
        details: { email: result.invitation.email },
      });
      res.json({ ...result, invitations: platformRepo.listInvitations(ctx.activeWorkspaceId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء الدعوة.' });
    }
  });

  router.post('/invitations/:id/revoke', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    platformRepo.revokeInvitation(ctx.activeWorkspaceId, req.params.id);
    platformRepo.appendRbacAuditEvent({
      workspaceId: ctx.activeWorkspaceId,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email,
      actorRole: ctx.activeRoleSlug,
      action: 'invitation.revoke',
      targetType: 'invitation',
      targetId: req.params.id,
      decision: 'allow',
    });
    res.json({ invitations: platformRepo.listInvitations(ctx.activeWorkspaceId) });
  });

  router.post('/invitations/accept', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    if (!checkIpRateLimit('invite-accept', ip, 15, 10 * 60_000)) {
      return res.status(429).json({ error: 'تم تجاوز الحد المسموح لمحاولات قبول الدعوة. انتظر بضع دقائق.' });
    }
    try {
      const { inviteToken, displayName, password } = (req.body || {}) as {
        inviteToken?: string;
        displayName?: string;
        password?: string;
      };
      const check = validatePasswordStrength(password || '');
      if (!check.valid) return res.status(400).json({ error: check.reason });
      const accepted = platformRepo.acceptInvitation({
        inviteToken: inviteToken || '',
        displayName: displayName || '',
        password: password!,
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: accepted.workspaceId,
        actorUserId: accepted.user.id,
        actorEmail: accepted.user.email,
        actorRole: 'invited',
        action: 'invitation.accept',
        targetType: 'user',
        targetId: accepted.user.id,
        decision: 'allow',
      });
      return res.json(accepted);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر قبول الدعوة.' });
    }
  });

  // API-121..122: Roles CRUD
  router.post('/roles', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    try {
      const role = platformRepo.upsertCustomRole(ctx.activeWorkspaceId, req.body || {}, {
        isPlatformOwner: ctx.user.isPlatformOwner,
        activeRoleSlug: ctx.activeRoleSlug,
        effectiveSensitivePermissions: ctx.effectiveSensitivePermissions,
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'role.upsert',
        targetType: 'role',
        targetId: role.id,
        decision: 'allow',
        details: { slug: role.slug, sensitiveCount: role.sensitivePermissions.length },
      });
      res.json({ role, roles: platformRepo.listRoles(ctx.activeWorkspaceId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الدور.' });
    }
  });

  router.delete('/roles/:id', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    try {
      platformRepo.deleteCustomRole(ctx.activeWorkspaceId, req.params.id);
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'role.delete',
        targetType: 'role',
        targetId: req.params.id,
        decision: 'allow',
      });
      res.json({ roles: platformRepo.listRoles(ctx.activeWorkspaceId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حذف الدور.' });
    }
  });

  // API-123: Revoke Session
  router.post('/sessions/:id/revoke', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    const revoked = platformRepo.revokeSession(
      req.params.id,
      ctx.user.isPlatformOwner ? undefined : ctx.activeWorkspaceId
    );
    if (!revoked) {
      return res.status(404).json({ error: 'الجلسة غير موجودة ضمن هذه المساحة أو تم إلغاؤها مسبقاً.' });
    }
    platformRepo.appendRbacAuditEvent({
      workspaceId: ctx.activeWorkspaceId,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email,
      actorRole: ctx.activeRoleSlug,
      action: 'session.revoke',
      targetType: 'session',
      targetId: req.params.id,
      decision: 'allow',
    });
    res.json({
      sessions: platformRepo.listSessions(
        (req as PlatformRequest).bearerToken,
        ctx.user.isPlatformOwner ? undefined : ctx.activeWorkspaceId
      ),
    });
  });

  // API-124..125: Approval Requests Queue
  router.post('/approvals', (req, res) => {
    try {
      const ctx = getCtx(req);
      const { actionType, targetResourceId, targetSummary, reason } = (req.body || {}) as {
        actionType?: SensitivePermission;
        targetResourceId?: string;
        targetSummary?: string;
        reason?: string;
      };
      if (!actionType || !targetResourceId?.trim()) {
        return res.status(400).json({ error: 'نوع الإجراء الحساس والمعرف الهدف مطلوبان.' });
      }
      if (!ALL_SENSITIVE_PERMISSIONS.includes(actionType)) {
        return res.status(400).json({ error: 'نوع الإجراء الحساس غير صالح.' });
      }
      const approval = platformRepo.createApprovalRequest(ctx.activeWorkspaceId, {
        actionType,
        targetResourceId: targetResourceId.trim(),
        targetSummary: targetSummary?.trim() || `${actionType} · ${targetResourceId}`,
        requestedByUserId: ctx.user.id,
        requestedByName: ctx.user.displayName,
        reason: reason || 'طلب تنفيذ إجراء حساس وفق صلاحيات المساحة',
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'approval.create',
        targetType: 'approval',
        targetId: approval.id,
        decision: 'info',
        details: { actionType, targetResourceId },
      });
      return res.json({ approval, approvalRequests: platformRepo.listApprovalRequests(ctx.activeWorkspaceId) });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرسال طلب الموافقة.' });
    }
  });

  router.post('/approvals/:id/decision', (req, res) => {
    const ctx = getCtx(req);
    const all = platformRepo.listApprovalRequests(ctx.activeWorkspaceId);
    const existing = all.find((a) => a.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'طلب الموافقة غير موجود.' });
    const rawDecision = (req.body || {})?.decision;
    if (rawDecision === 'executed' && existing.status === 'approved') {
      const isOwner = ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner';
      if (!isOwner && ctx.activeRoleSlug !== 'admin') {
        return res.status(403).json({ error: 'وسم الطلب كمنفّذ مقتصر على المالك أو المدير العام.' });
      }
      if (!isOwner && !ctx.effectiveSensitivePermissions.includes(existing.actionType)) {
        return res.status(403).json({ error: 'لا تملك الصلاحية الحساسة اللازمة لوسم هذا الطلب كمنفّذ.' });
      }
    } else {
      const guard = canApproveRequest(ctx, existing);
      if (!guard.allowed) {
        platformRepo.appendRbacAuditEvent({
          workspaceId: ctx.activeWorkspaceId,
          actorUserId: ctx.user.id,
          actorEmail: ctx.user.email,
          actorRole: ctx.activeRoleSlug,
          action: 'approval.decision',
          targetType: 'approval',
          targetId: existing.id,
          decision: 'deny',
          details: { reason: guard.reason },
        });
        return res.status(403).json({ error: guard.reason });
      }
    }
    const { decision, reviewNote } = (req.body || {}) as {
      decision?: string;
      reviewNote?: string;
    };
    if (decision !== 'approved' && decision !== 'rejected' && decision !== 'executed') {
      return res.status(400).json({ error: 'قيمة القرار غير صالحة (approved | rejected | executed).' });
    }
    const nextStatus = decision;
    try {
      const updated = platformRepo.resolveApprovalRequest(ctx.activeWorkspaceId, existing.id, {
        status: nextStatus,
        reviewedByUserId: ctx.user.id,
        reviewedByName: ctx.user.displayName,
        reviewNote,
      });
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: `approval.${nextStatus}`,
        targetType: 'approval',
        targetId: existing.id,
        decision: 'allow',
        details: { actionType: existing.actionType, targetResourceId: existing.targetResourceId },
      });
      return res.json({ approval: updated, approvalRequests: platformRepo.listApprovalRequests(ctx.activeWorkspaceId) });
    } catch (err) {
      return res.status(409).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة الطلب.' });
    }
  });

  // Verify append-only RBAC audit hash chain integrity
  router.get('/audit/verify', (req, res) => {
    const ctx = getCtx(req);
    if (!requireAdminOrOwner(ctx, res)) return;
    const verification = platformRepo.verifyRbacAuditChain();
    if (!ctx.user.isPlatformOwner) {
      return res.json({
        valid: verification.valid,
        totalChecked: verification.totalChecked,
        reason: verification.valid ? null : 'تم اكتشاف خلل في سلسلة التدقيق؛ راجع مالك المنصة.',
        hmacKeyConfigured: verification.hmacKeyConfigured,
      });
    }
    return res.json(verification);
  });

  return router;
}

export function enforceSensitivePermission(
  req: Request,
  res: Response,
  permission: SensitivePermission,
  targetType: string,
  targetId: string
): boolean {
  const ctx = getCtx(req);
  const allowed = hasSensitivePermission(ctx, permission);
  platformRepo.appendRbacAuditEvent({
    workspaceId: ctx.activeWorkspaceId,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email,
    actorRole: ctx.activeRoleSlug,
    action: `sensitive.${permission}`,
    targetType,
    targetId,
    decision: allowed ? 'allow' : 'deny',
  });
  if (!allowed) {
    res.status(403).json({
      error: `صلاحية "${permission}" مطلوبة لهذا الإجراء الحساس. يمكنك تقديم طلب موافقة من تبويب المنصة.`,
      requiredPermission: permission,
    });
    return false;
  }
  return true;
}

export function enforceAccountScope(
  req: Request,
  res: Response,
  accountIds: string | string[]
): boolean {
  const ctx = (req as PlatformRequest).operatorContext;
  if (!ctx || ctx.user.isPlatformOwner || ctx.activeRoleSlug === 'owner' || ctx.authMode === 'api_key') {
    return true;
  }
  const hasAccScope = Array.isArray(ctx.scopedAccountIds) && ctx.scopedAccountIds.length > 0;
  const hasFolderScope = Array.isArray(ctx.scopedFolderIds) && ctx.scopedFolderIds.length > 0;
  if (!hasAccScope && !hasFolderScope) return true;

  const ids = (Array.isArray(accountIds) ? accountIds : [accountIds])
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  for (const id of ids) {
    const acc = getAccountById(id, false);
    if (!acc) continue; // let route handler return 404 when account does not exist
    if (!canAccessAccountScope(ctx, acc.id, acc.folderId)) {
      platformRepo.appendRbacAuditEvent({
        workspaceId: ctx.activeWorkspaceId,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email,
        actorRole: ctx.activeRoleSlug,
        action: 'account.scope.deny',
        targetType: 'account',
        targetId: acc.id,
        decision: 'deny',
        details: { path: req.path },
      });
      res.status(403).json({ error: 'هذا الحساب خارج النطاق المسموح لمستخدمك.' });
      return false;
    }
  }
  return true;
}
