import React from 'react';
import {
  Activity,
  BarChart3,
  ChevronDown,
  Flame,
  Filter,
  Globe2,
  HeartPulse,
  Inbox,
  Layers,
  Megaphone,
  MessageSquare,
  Network,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { MODULES } from '../data/navigation';
import type { AkModuleId, ExecutionMode } from '../types/omni';

interface SidebarNavProps {
  activeModule: AkModuleId;
  activeSubModule: string;
  onSelect: (moduleId: AkModuleId, subModuleId: string) => void;
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
  executionMode: ExecutionMode;
  onChangeMode: (mode: ExecutionMode) => void;
}

const MODULE_ICONS: Record<AkModuleId, React.ReactNode> = {
  accounts_hub: <ShieldCheck className="w-4 h-4 shrink-0" />,
  proxies_hub: <Network className="w-4 h-4 shrink-0" />,
  warmer: <Flame className="w-4 h-4 shrink-0" />,
  health_protection: <HeartPulse className="w-4 h-4 shrink-0" />,
  scraper: <Globe2 className="w-4 h-4 shrink-0" />,
  audience: <Filter className="w-4 h-4 shrink-0" />,
  adder: <UserPlus className="w-4 h-4 shrink-0" />,
  messaging: <Send className="w-4 h-4 shrink-0" />,
  publishing: <Megaphone className="w-4 h-4 shrink-0" />,
  engagement: <Sparkles className="w-4 h-4 shrink-0" />,
  creation_tools: <Wrench className="w-4 h-4 shrink-0" />,
  campaign_orchestrator: <Activity className="w-4 h-4 shrink-0" />,
  inbox: <Inbox className="w-4 h-4 shrink-0" />,
  analytics: <BarChart3 className="w-4 h-4 shrink-0" />,
  platform: <Layers className="w-4 h-4 shrink-0" />,
};

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeModule,
  activeSubModule,
  onSelect,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  executionMode,
  onChangeMode,
}) => {
  const navContent = (
    <div className="flex flex-col h-full bg-white border-e border-slate-200">
      {/* Brand Title */}
      <div className="h-14 lg:h-16 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-sky-600 shrink-0" />
          <span className="text-base font-bold tracking-tight text-slate-900 truncate">
            Ak-TeleHup
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobileDrawer}
          aria-label="إغلاق القائمة"
          className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Mobile Execution Mode Switch inside Drawer */}
      <div className="md:hidden px-4 py-3 border-b border-slate-200 bg-slate-50">
        <p className="text-xs font-medium text-slate-600 mb-2">وضع التشغيل</p>
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(
            [
              { id: 'conservative', label: 'آمن' },
              { id: 'balanced', label: 'متوازن' },
              { id: 'aggressive', label: 'سريع' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChangeMode(m.id)}
              className={`min-h-[36px] text-xs font-medium rounded-md transition-colors ${
                executionMode === m.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Two-Tier Modular Navigation */}
      <nav aria-label="الوحدات الرئيسية" className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {MODULES.map((mod) => {
          const isModuleActive = activeModule === mod.id;
          return (
            <div key={mod.id} className="space-y-0.5">
              <button
                type="button"
                aria-expanded={isModuleActive}
                onClick={() => {
                  onSelect(mod.id, mod.subModules[0].id);
                  if (mobileDrawerOpen) onCloseMobileDrawer();
                }}
                className={`w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-sm font-medium transition-colors ${
                  isModuleActive
                    ? 'bg-sky-50 text-sky-900 font-semibold'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className={isModuleActive ? 'text-sky-600' : 'text-slate-500'}>
                    {MODULE_ICONS[mod.id]}
                  </span>
                  <span className="truncate">
                    {mod.number}. {mod.title}
                  </span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform ${
                    isModuleActive ? 'rotate-180 text-sky-600' : 'text-slate-400'
                  }`}
                />
              </button>

              {isModuleActive && (
                <div className="ps-7 pe-1 py-1 space-y-0.5">
                  {mod.subModules.map((sub) => {
                    const isSubActive = activeSubModule === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          onSelect(mod.id, sub.id);
                          if (mobileDrawerOpen) onCloseMobileDrawer();
                        }}
                        className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-md text-right text-xs flex items-center gap-2 transition-colors ${
                          isSubActive
                            ? 'bg-slate-900 text-white font-medium'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className="font-mono-tabular opacity-75 shrink-0">{sub.code}</span>
                        <span className="truncate">{sub.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop Static Sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 h-screen sticky top-0">{navContent}</aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={onCloseMobileDrawer}
            aria-hidden="true"
          />
          <div className="relative z-10 w-80 max-w-[85vw] h-full shadow-xl">{navContent}</div>
        </div>
      )}
    </>
  );
};
