import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';
import type {
  AccountFolder,
  ApprovalRequest,
  OperatorContextSummary,
  PlatformInvitation,
  PlatformRole,
  PlatformSessionSummary,
  RbacAuditEvent,
  TelegramAccount,
  WorkspaceMemberSummary,
  WorkspaceSummary,
} from '../../types/omni';
import { ApprovalsAndAuditPanel } from './platform/ApprovalsAndAuditPanel';
import { PlatformRbacPanel } from './platform/PlatformRbacPanel';
import { PlatformUsersPanel } from './platform/PlatformUsersPanel';
import { WorkspacesPanel } from './platform/WorkspacesPanel';

interface PlatformViewProps {
  subModule: string;
  onChangeSubModule: (subId: string) => void;
  currentWorkspaceId: string;
  onSwitchWorkspace: (workspaceId: string) => void;
  operatorContext?: OperatorContextSummary;
  accounts: TelegramAccount[];
  accountFolders: AccountFolder[];
  onRefreshState: () => Promise<void>;
}

interface PlatformOverviewResponse {
  workspaceId: string;
  ownerHasPassword: boolean;
  workspaces: WorkspaceSummary[];
  roles: PlatformRole[];
  members: WorkspaceMemberSummary[];
  invitations: PlatformInvitation[];
  sessions: PlatformSessionSummary[];
  approvalRequests: ApprovalRequest[];
  auditEvents: RbacAuditEvent[];
}

export const PlatformView: React.FC<PlatformViewProps> = ({
  subModule,
  onChangeSubModule,
  currentWorkspaceId,
  onSwitchWorkspace,
  operatorContext,
  accounts,
  accountFolders,
  onRefreshState,
}) => {
  const [overview, setOverview] = useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadOverview = useCallback(async (isManualRefresh = false) => {
    setLoadError('');
    if (isManualRefresh) setRefreshing(true);
    try {
      const res = await apiFetch('/api/platform/overview');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل بيانات المنصة.');
      setOverview(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview, currentWorkspaceId]);

  const handleMutated = useCallback(async () => {
    await Promise.all([loadOverview(), onRefreshState()]);
  }, [loadOverview, onRefreshState]);

  const tabs = [
    { id: 'workspaces', label: '15.1 مساحات العمل' },
    { id: 'users', label: '15.2 المستخدمون والجلسات' },
    { id: 'rbac', label: '15.3 الأدوار والصلاحيات' },
    { id: 'approvals', label: '15.4 الموافقات وسجل التدقيق' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">إدارة المنصة والعزل والصلاحيات</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            عزل مساحات العمل، المشغّلون، أدوار RBAC، الطابور الثنائي للموافقات، وسجل التدقيق المشفر
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeSubModule(t.id)}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  subModule === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadOverview(true)}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'جاري التحديث...' : 'تحديث'}</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          جاري تحميل بيانات الحوكمة والصلاحيات...
        </div>
      ) : loadError || !overview ? (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-sm text-rose-800">
          {loadError || 'تعذر تحميل بيانات المنصة.'}
        </div>
      ) : (
        <>
          {(subModule === 'workspaces' || !['workspaces', 'users', 'rbac', 'approvals'].includes(subModule)) && (
            <WorkspacesPanel
              workspaces={overview.workspaces}
              currentWorkspaceId={currentWorkspaceId}
              onSwitchWorkspace={onSwitchWorkspace}
              onMutated={handleMutated}
            />
          )}

          {subModule === 'users' && (
            <PlatformUsersPanel
              operatorContext={operatorContext}
              ownerHasPassword={overview.ownerHasPassword}
              roles={overview.roles}
              members={overview.members}
              invitations={overview.invitations}
              sessions={overview.sessions}
              accounts={accounts}
              accountFolders={accountFolders}
              onMutated={handleMutated}
            />
          )}

          {subModule === 'rbac' && (
            <PlatformRbacPanel
              operatorContext={operatorContext}
              roles={overview.roles}
              members={overview.members}
              onMutated={handleMutated}
            />
          )}

          {subModule === 'approvals' && (
            <ApprovalsAndAuditPanel
              approvalRequests={overview.approvalRequests}
              auditEvents={overview.auditEvents}
              onMutated={handleMutated}
            />
          )}
        </>
      )}
    </div>
  );
};
