import React from 'react';
import { Building2, Menu, OctagonAlert, Play, ShieldAlert, UserCheck } from 'lucide-react';
import type { ExecutionMode, OperatorContextSummary, WorkspaceSummary } from '../types/omni';

interface TopCommandBarProps {
  moduleTitle: string;
  subModuleTitle: string;
  activeWorkers: number;
  maxWorkers: number;
  memoryMb: number | null;
  pingMs: number | null;
  executionMode: ExecutionMode;
  onChangeMode: (mode: ExecutionMode) => void;
  hasRunningTasks: boolean;
  killSwitchTriggered: boolean;
  onTriggerKillSwitch: () => void;
  onResumeAll: () => void;
  onOpenMobileMenu: () => void;
  workspaces: WorkspaceSummary[];
  currentWorkspaceId: string;
  onSwitchWorkspace: (workspaceId: string) => void;
  operatorContext?: OperatorContextSummary;
  onOpenAuthModal: () => void;
}

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  moduleTitle,
  subModuleTitle,
  activeWorkers,
  maxWorkers,
  memoryMb,
  pingMs,
  executionMode,
  onChangeMode,
  hasRunningTasks,
  killSwitchTriggered,
  onTriggerKillSwitch,
  onResumeAll,
  onOpenMobileMenu,
  workspaces,
  currentWorkspaceId,
  onSwitchWorkspace,
  operatorContext,
  onOpenAuthModal,
}) => {
  const pingLabel = pingMs !== null ? `${pingMs}ms` : '—';
  const memLabel = memoryMb !== null ? `${memoryMb}MB` : '—';
  const [confirmKill, setConfirmKill] = React.useState(false);
  const canUseKillSwitch =
    !operatorContext ||
    Boolean(operatorContext.user?.isPlatformOwner) ||
    ['owner', 'admin', 'supervisor'].includes(operatorContext.activeRoleSlug || '');

  return (
    <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3">
      {/* Zone 1: Mobile Menu Trigger + Dynamic Breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="فتح قائمة الوحدات"
          className="lg:hidden min-h-[44px] min-w-[44px] -mr-1.5 flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 truncate">
            <span className="truncate">{moduleTitle}</span>
            <span className="text-slate-400 font-normal hidden sm:inline">/</span>
            <span className="text-slate-600 font-medium truncate hidden sm:inline">{subModuleTitle}</span>
          </div>
          <div className="text-[11px] text-slate-500 flex items-center gap-2 truncate">
            <span>{hasRunningTasks ? 'عمليات خلفية نشطة' : killSwitchTriggered ? 'وضع الإيقاف الطارئ' : 'وضع الاستعداد'}</span>
            <span aria-hidden="true" className="hidden md:inline">·</span>
            <span className="font-mono-tabular hidden md:inline">DC1-DC5: {pingLabel}</span>
          </div>
        </div>
      </div>

      {/* Zone 2: Workspace Switcher + Telemetry + Execution Mode */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {workspaces.length > 0 && (
          <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg px-2 py-1 bg-slate-50">
            <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0 hidden sm:block" />
            <select
              aria-label="تبديل مساحة العمل"
              value={currentWorkspaceId}
              onChange={(e) => onSwitchWorkspace(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-800 focus:outline-none max-w-[115px] sm:max-w-[160px] truncate"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name} ({ws.accountCount ?? 0})
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={onOpenAuthModal}
          className="hidden sm:flex min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs text-slate-700 items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          title="تبديل المشغّل أو حالة الجلسة"
        >
          <UserCheck className="w-3.5 h-3.5 text-sky-600 shrink-0" />
          <span className="font-medium max-w-[100px] truncate">
            {operatorContext?.user?.displayName || 'المالك المحلي'}
          </span>
        </button>

        <div className="hidden xl:flex items-center gap-3 text-xs text-slate-600 border-s border-slate-200 ps-3">
          <span className="font-mono-tabular">Ping {pingLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            الخيوط {activeWorkers}/{maxWorkers}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">الذاكرة {memLabel}</span>
        </div>

        <div
          role="group"
          aria-label="وضع سرعة التشغيل"
          className="hidden md:flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          {(
            [
              { id: 'conservative', label: 'آمن' },
              { id: 'balanced', label: 'متوازن' },
              { id: 'aggressive', label: 'سريع' },
            ] as const
          ).map((item) => {
            const active = executionMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeMode(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Zone 3: Global Kill-Switch with Inline Confirmation */}
        {killSwitchTriggered ? (
          <button
            type="button"
            disabled={!canUseKillSwitch}
            onClick={onResumeAll}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>استئناف العمليات</span>
          </button>
        ) : confirmKill ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setConfirmKill(false);
                onTriggerKillSwitch();
              }}
              className="min-h-[36px] px-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold whitespace-nowrap"
            >
              تأكيد الإيقاف
            </button>
            <button
              type="button"
              onClick={() => setConfirmKill(false)}
              className="min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs"
            >
              إلغاء
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmKill(true)}
            disabled={!hasRunningTasks || !canUseKillSwitch}
            aria-label="زر الإيقاف الطارئ العام"
            title={!canUseKillSwitch ? 'متاح للمالك أو المدير أو المشرف فقط' : undefined}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              hasRunningTasks && canUseKillSwitch
                ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            {hasRunningTasks ? <OctagonAlert className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
            <span className="hidden sm:inline">إيقاف طارئ شامل</span>
            <span className="sm:hidden">إيقاف</span>
          </button>
        )}
      </div>
    </header>
  );
};
