import type { AkModuleId } from '../../src/types/omni';

export interface ApiModuleRequirement {
  moduleId: AkModuleId;
  level: 'read' | 'write';
}

const EXEMPT_EXACT_PATHS = new Set<string>([
  '/health',
  '/state',
  '/events',
  '/telemetry',
  '/platform/auth/me',
  '/platform/auth/login',
  '/platform/auth/logout',
  '/platform/auth/setup-owner',
  '/platform/auth/toggle-require',
  '/platform/invitations/accept',
  '/platform/approvals',
]);

export function isExemptApiPath(rawPath: string): boolean {
  const path = ((rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/').toLowerCase();
  return EXEMPT_EXACT_PATHS.has(path) || path.startsWith('/platform/auth/totp/');
}

export function resolveApiModuleRequirement(methodRaw: string, rawPath: string): ApiModuleRequirement | null {
  const method = (methodRaw || 'GET').toUpperCase();
  const path = ((rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/').toLowerCase();
  const level: 'read' | 'write' = method === 'GET' || method === 'HEAD' ? 'read' : 'write';

  if (isExemptApiPath(path)) return null;

  // Platform & System Administration
  if (path.startsWith('/platform/') || path === '/platform') {
    return { moduleId: 'platform', level };
  }
  if (path === '/settings/followup') {
    return { moduleId: 'messaging', level };
  }
  if (path === '/settings/auto-responder') {
    return { moduleId: 'inbox', level };
  }
  if (path.startsWith('/settings/') || path.startsWith('/system/') || path.startsWith('/backup/')) {
    return { moduleId: 'platform', level };
  }
  if (path === '/logs' || path.startsWith('/logs/')) {
    return { moduleId: 'analytics', level };
  }

  // Accounts Hub, Warmer & Health Protection
  if (
    path.includes('/spambot') ||
    path.startsWith('/blacklist') ||
    path.endsWith('/bulk-health-check') ||
    path.endsWith('/release-quarantine')
  ) {
    return { moduleId: 'health_protection', level };
  }
  if (
    /^\/accounts\/[^/]+\/(warm-action|warming)$/.test(path) ||
    /^\/accounts-hub\/accounts\/[^/]+\/warming-plan$/.test(path)
  ) {
    return { moduleId: 'warmer', level };
  }
  if (path.startsWith('/bots/')) {
    if (path.endsWith('/sync-inbox')) return { moduleId: 'inbox', level };
    if (path.endsWith('/post-rich')) return { moduleId: 'publishing', level };
    if (path.endsWith('/poll')) return { moduleId: 'engagement', level };
  }
  if (path.startsWith('/accounts-hub') || path.startsWith('/accounts') || path.startsWith('/fingerprints') || path.startsWith('/sms/') || path.startsWith('/api-keys') || path.startsWith('/bots')) {
    return { moduleId: 'accounts_hub', level };
  }

  // Proxies Hub
  if (path.startsWith('/proxies')) {
    return { moduleId: 'proxies_hub', level };
  }

  // Warmer
  if (path.startsWith('/warmer')) {
    return { moduleId: 'warmer', level };
  }

  // Scraper Hub
  if (path.startsWith('/scraper-hub') || path.startsWith('/scraper')) {
    return { moduleId: 'scraper', level };
  }

  // Audience & Leads
  if (path.startsWith('/leads/')) {
    if (path.endsWith('/dm-fallback')) {
      return { moduleId: 'messaging', level };
    }
    return { moduleId: 'audience', level };
  }
  if (path === '/leads' || path === '/ai/lead-score') {
    return { moduleId: 'audience', level };
  }

  // Growth / Adder / Publishing / Engagement / Creation Tools
  if (path.startsWith('/growth-hub/suppression') || path.startsWith('/growth-hub/failed-targets/blacklist')) {
    return { moduleId: 'health_protection', level };
  }
  if (path.startsWith('/growth-hub')) {
    return { moduleId: 'adder', level };
  }
  if (path.startsWith('/adder/')) {
    return { moduleId: 'creation_tools', level };
  }
  if (path.startsWith('/growth/')) {
    if (path.startsWith('/growth/vote-poll')) {
      return { moduleId: 'engagement', level };
    }
    if (path.startsWith('/growth/join-leave') || path.startsWith('/growth/batch-join-leave')) {
      return { moduleId: 'adder', level };
    }
    if (path.startsWith('/growth/neurocomment')) {
      return { moduleId: 'messaging', level };
    }
    return { moduleId: 'publishing', level };
  }

  // Messaging & Inbox
  if (path.startsWith('/campaigns') || path === '/ai/spintax') {
    return { moduleId: 'messaging', level };
  }
  if (path.startsWith('/inbox') || path === '/ai/inbox-reply') {
    return { moduleId: 'inbox', level };
  }

  // Tasks & Orchestrator
  if (path.startsWith('/tasks')) {
    return { moduleId: 'campaign_orchestrator', level };
  }

  // Operations Router (/api/ops/*)
  if (path.startsWith('/ops/')) {
    if (path === '/ops/overview' || path.startsWith('/ops/workflows') || path.startsWith('/ops/alerts')) {
      return { moduleId: 'campaign_orchestrator', level };
    }
    if (path.startsWith('/ops/proxies')) {
      return { moduleId: 'proxies_hub', level };
    }
    if (path.startsWith('/ops/health')) {
      return { moduleId: 'health_protection', level };
    }
    if (path.startsWith('/ops/data')) {
      return { moduleId: 'audience', level };
    }
    if (path.startsWith('/ops/growth')) {
      return { moduleId: 'adder', level };
    }
    if (path.startsWith('/ops/messaging')) {
      return { moduleId: 'messaging', level };
    }
    if (path.startsWith('/ops/publishing')) {
      return { moduleId: 'publishing', level };
    }
    if (path.startsWith('/ops/engagement')) {
      return { moduleId: 'engagement', level };
    }
    if (path.startsWith('/ops/creation')) {
      return { moduleId: 'creation_tools', level };
    }
    if (path.startsWith('/ops/inbox')) {
      return { moduleId: 'inbox', level };
    }
    if (path.startsWith('/ops/analytics')) {
      return { moduleId: 'analytics', level };
    }
    if (path.startsWith('/ops/platform') || path.startsWith('/ops/diagnostics')) {
      return { moduleId: 'platform', level };
    }
  }

  // Suite Extensions Router (/api/suite-ext/*)
  if (path.startsWith('/suite-ext/')) {
    if (path.startsWith('/suite-ext/sessions') || path.startsWith('/suite-ext/fingerprints')) {
      return { moduleId: 'accounts_hub', level };
    }
    if (path.startsWith('/suite-ext/scenarios')) {
      return { moduleId: 'warmer', level };
    }
    if (path.startsWith('/suite-ext/keyword-monitors') || path.startsWith('/suite-ext/discovery') || path.startsWith('/suite-ext/leads')) {
      return { moduleId: 'scraper', level };
    }
    if (path.startsWith('/suite-ext/media-templates')) {
      return { moduleId: 'messaging', level };
    }
    if (path.startsWith('/suite-ext/cloner-jobs')) {
      return { moduleId: 'creation_tools', level };
    }
    if (path.startsWith('/suite-ext/stories-archive')) {
      return { moduleId: 'publishing', level };
    }
    if (path.startsWith('/suite-ext/admin-helpers')) {
      return { moduleId: 'adder', level };
    }
  }

  return null;
}
