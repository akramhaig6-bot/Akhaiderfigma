const WORKSPACE_STORAGE_KEY = 'ak_telehup_workspace_id';

let inMemorySessionToken: string | null = null;
function readStoredWorkspaceId(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(WORKSPACE_STORAGE_KEY) || 'ws-default';
    }
  } catch {
    // Fallback to default workspace when storage is blocked in restricted contexts
  }
  return 'ws-default';
}
let activeWorkspaceId = readStoredWorkspaceId();
let interceptorInstalled = false;
let authRequiredListener: (() => void) | null = null;
let cachedNativeFetch: typeof window.fetch | null = null;

function getNativeFetch(): typeof window.fetch {
  if (!cachedNativeFetch && typeof window !== 'undefined') {
    cachedNativeFetch = window.fetch.bind(window);
  }
  return cachedNativeFetch || fetch;
}

export function getActiveWorkspaceId(): string {
  return activeWorkspaceId;
}

export function setActiveWorkspaceId(wsId: string): void {
  activeWorkspaceId = wsId || 'ws-default';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, activeWorkspaceId);
    }
  } catch {
    // Keep active workspace in memory when storage is unavailable
  }
}

export function getInMemorySessionToken(): string | null {
  return inMemorySessionToken;
}

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function setOnAuthRequiredListener(fn: (() => void) | null): void {
  authRequiredListener = fn;
}

export function buildEventsUrl(): string {
  const params = new URLSearchParams();
  params.set('workspaceId', activeWorkspaceId);
  if (inMemorySessionToken) {
    params.set('token', inMemorySessionToken);
  }
  return `/api/events?${params.toString()}`;
}

export async function downloadAuthenticatedFile(url: string, fallbackFilename: string): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || 'تعذر تنزيل الملف.');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8''|"?)([^";]+)"?/i);
  const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(objUrl);
}

export interface ApiFetchOptions extends RequestInit {
  retryOnNetworkError?: boolean;
}

function isSameOriginApiUrl(urlStr: string): boolean {
  if (urlStr.startsWith('/api/')) return true;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return urlStr.startsWith(`${window.location.origin}/api/`);
  }
  return false;
}

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  if (err instanceof Error && /failed to fetch|networkerror|load failed/i.test(err.message)) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function apiFetch(input: RequestInfo | URL, init?: ApiFetchOptions): Promise<Response> {
  const nativeFetch = getNativeFetch();
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const isApiCall = isSameOriginApiUrl(urlStr);
  const { retryOnNetworkError, ...fetchInit } = init ?? {};

  if (!isApiCall) {
    return nativeFetch(input, fetchInit);
  }

  const method = (fetchInit.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const shouldRetry = retryOnNetworkError ?? (method === 'GET' || method === 'HEAD');

  const headers = new Headers(fetchInit.headers || (input instanceof Request ? input.headers : undefined));
  if (!headers.has('X-Workspace-Id')) {
    headers.set('X-Workspace-Id', activeWorkspaceId);
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  const doFetch = () => nativeFetch(input, { ...fetchInit, headers });

  let res: Response;
  try {
    res = await doFetch();
  } catch (err) {
    if (!shouldRetry || fetchInit.signal?.aborted || !isTransientNetworkError(err)) {
      throw err;
    }
    await sleep(350);
    res = await doFetch();
  }

  if (res.status === 401 && !urlStr.includes('/api/platform/auth/login')) {
    try {
      const cloned = await res.clone().json();
      if (cloned?.authRequired) {
        authRequiredListener?.();
      }
    } catch {
      // ignore JSON parse issues
    }
  }
  return res;
}

export function installApiFetchInterceptor(): void {
  if (interceptorInstalled || typeof window === 'undefined') return;
  interceptorInstalled = true;
  getNativeFetch();

  try {
    const ownDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (ownDesc && ownDesc.configurable === false) {
      return;
    }
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      writable: true,
      value: apiFetch,
    });
  } catch {
    // Host environment locked window.fetch (e.g., proxy getter-only non-configurable);
    // explicit apiFetch callers continue to attach workspace and auth headers safely.
  }
}
