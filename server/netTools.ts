import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';

const TELEGRAM_DCS = [
  { dc: 'DC1', host: '149.154.175.53', port: 443 },
  { dc: 'DC2', host: '149.154.167.51', port: 443 },
  { dc: 'DC3', host: '149.154.175.100', port: 443 },
  { dc: 'DC4', host: '149.154.167.91', port: 443 },
  { dc: 'DC5', host: '91.108.56.130', port: 443 },
];

export function isPrivateOrLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 127) return true; // Loopback
    if (a === 10) return true; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
    if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking RFC2544
    if (a >= 224) return true; // Multicast & reserved
    if (a === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (
      ip === '::1' ||
      ip === '::' ||
      ip === '0:0:0:0:0:0:0:1' ||
      ip === '0:0:0:0:0:0:0:0'
    ) {
      return true;
    }
    if (ip.startsWith('fe80:') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true;
    if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('ff')) return true;
    if (ip.startsWith('64:ff9b:') || ip.startsWith('100::')) return true;
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrLoopbackIp(ip.replace('::ffff:', ''));
    }
    // Deprecated IPv4-compatible IPv6 addresses like ::127.0.0.1
    if (ip.startsWith('::') && net.isIPv4(ip.slice(2))) {
      return isPrivateOrLoopbackIp(ip.slice(2));
    }
    return false;
  }
  return true;
}

export async function validateAndResolvePublicHost(
  host: string
): Promise<{ safe: boolean; reason?: string; address?: string; family?: 4 | 6 }> {
  const clean = host.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean || clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return { safe: false, reason: 'المضيف المحلي أو الداخلي غير مسموح به.' };
  }
  const ipVer = net.isIP(clean);
  if (ipVer === 4 || ipVer === 6) {
    if (isPrivateOrLoopbackIp(clean)) {
      return { safe: false, reason: 'عناوين الشبكة الداخلية أو Loopback محظورة أمنياً.' };
    }
    return { safe: true, address: clean, family: ipVer };
  }
  try {
    const resolved = await dns.lookup(clean, { all: true });
    if (resolved.length === 0) {
      return { safe: false, reason: 'تعذر حل اسم النطاق (DNS).' };
    }
    for (const addr of resolved) {
      if (isPrivateOrLoopbackIp(addr.address)) {
        return { safe: false, reason: 'اسم النطاق يشير إلى عنوان شبكة داخلي محظور.' };
      }
    }
    const first = resolved[0];
    return { safe: true, address: first.address, family: first.family === 6 ? 6 : 4 };
  } catch {
    return { safe: false, reason: 'تعذر الوصول إلى DNS للتحقق من عنوان الخادم.' };
  }
}

export async function validatePublicHost(host: string): Promise<{ safe: boolean; reason?: string }> {
  const res = await validateAndResolvePublicHost(host);
  return { safe: res.safe, reason: res.reason };
}

export async function postJsonPinned(params: {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
  resolvedAddress: string;
  resolvedFamily: 4 | 6;
}): Promise<{ status: number }> {
  const parsed = new URL(params.url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط ببروتوكول http أو https.');
  }
  const lib = parsed.protocol === 'https:' ? https : http;
  const bodyBuf = Buffer.from(params.body, 'utf8');

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          ...params.headers,
          'Content-Length': String(bodyBuf.length),
        },
        lookup: (_hostname, _options, callback) => {
          callback(null, params.resolvedAddress, params.resolvedFamily);
        },
        timeout: params.timeoutMs,
      },
      (res) => {
        // Drain response without buffering unbounded bodies; never follow redirects
        res.resume();
        resolve({ status: res.statusCode ?? 0 });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`انتهت مهلة الطلب (${params.timeoutMs}ms)`));
    });
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });
}

export async function measureTcpConnect(
  host: string,
  port: number,
  timeoutMs = 2500
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        error,
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'انتهت مهلة الاتصال TCP'));
    socket.once('error', (err) => finish(false, err.message));

    socket.connect(port, host);
  });
}

export async function probeSocks5Proxy(params: {
  host: string;
  port: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 3000;
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    let stage: 'greeting' | 'auth' = 'greeting';
    let rxBuffer = Buffer.alloc(0);

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        error,
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, 'انتهت مهلة مصافحة SOCKS5'));
    socket.once('error', (err) => finish(false, err.message));

    socket.once('connect', () => {
      const hasAuth = Boolean(params.username);
      const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
      socket.write(greeting);
    });

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      if (stage === 'greeting' && rxBuffer.length >= 2) {
        const ver = rxBuffer[0];
        const method = rxBuffer[1];
        rxBuffer = rxBuffer.subarray(2);
        if (ver !== 0x05) {
          finish(false, 'الخادم لا يدعم بروتوكول SOCKS5.');
          return;
        }
        if (method === 0x00) {
          finish(true);
          return;
        }
        if (method === 0x02) {
          if (!params.username) {
            finish(false, 'البروكسي يتطلب اسم مستخدم وكلمة مرور SOCKS5.');
            return;
          }
          stage = 'auth';
          const uBuf = Buffer.from(params.username, 'utf8').subarray(0, 255);
          const pBuf = Buffer.from(params.password || '', 'utf8').subarray(0, 255);
          const authPkt = Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf,
          ]);
          socket.write(authPkt);
          return;
        }
        finish(false, 'رفض البروكسي طرق المصادقة المتاحة (0xFF).');
      } else if (stage === 'auth' && rxBuffer.length >= 2) {
        const status = rxBuffer[1];
        if (status === 0x00) {
          finish(true);
        } else {
          finish(false, 'فشل التحقق من اسم المستخدم أو كلمة مرور SOCKS5.');
        }
      }
    });

    socket.connect(params.port, params.host);
  });
}

let cachedDcSnapshot: {
  checkedAt: number;
  avgPingMs: number;
  dcs: Array<{ dc: string; host: string; latencyMs: number; ok: boolean }>;
} | null = null;

export async function getRealTelegramDcTelemetry() {
  const now = Date.now();
  if (cachedDcSnapshot && now - cachedDcSnapshot.checkedAt < 15000) {
    return cachedDcSnapshot;
  }

  const results = await Promise.all(
    TELEGRAM_DCS.map(async (item) => {
      const probe = await measureTcpConnect(item.host, item.port, 1800);
      return {
        dc: item.dc,
        host: item.host,
        latencyMs: probe.latencyMs,
        ok: probe.ok,
      };
    })
  );

  const okList = results.filter((r) => r.ok);
  const avgPingMs =
    okList.length > 0 ? Math.round(okList.reduce((sum, r) => sum + r.latencyMs, 0) / okList.length) : 0;

  cachedDcSnapshot = {
    checkedAt: now,
    avgPingMs,
    dcs: results,
  };
  return cachedDcSnapshot;
}

function extractIpv4OrIpv6(body: string): string | undefined {
  const trimmed = body.trim();
  // Try JSON { ip: "..." }
  try {
    const parsed = JSON.parse(trimmed) as { ip?: string; origin?: string; query?: string };
    const candidate = (parsed.ip || parsed.query || parsed.origin || '').split(',')[0]?.trim();
    if (candidate && net.isIP(candidate)) return candidate;
  } catch {
    // fallback regex
  }
  const v4 = trimmed.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  if (v4 && net.isIP(v4[0])) return v4[0];
  return undefined;
}

export async function probeSocks5TelegramDc(params: {
  host: string;
  port: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
  targetHost?: string;
  targetPort?: number;
}): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 3500;
  const targetHost = params.targetHost ?? '149.154.167.51'; // Telegram DC2
  const targetPort = params.targetPort ?? 443;
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    let stage: 'greeting' | 'auth' | 'connect' = 'greeting';
    let rxBuffer = Buffer.alloc(0);

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        error,
      });
    };

    const sendConnect = () => {
      stage = 'connect';
      const tBuf = Buffer.from(targetHost, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(targetPort, 0);
      socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, tBuf.length]), tBuf, portBuf]));
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, 'انتهت مهلة الوصول إلى تيليغرام عبر SOCKS5'));
    socket.once('error', (err) => finish(false, err.message));
    socket.once('connect', () => {
      const hasAuth = Boolean(params.username);
      socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
    });

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      if (stage === 'greeting' && rxBuffer.length >= 2) {
        const ver = rxBuffer[0];
        const method = rxBuffer[1];
        rxBuffer = rxBuffer.subarray(2);
        if (ver !== 0x05) return finish(false, 'الخادم لا يدعم SOCKS5');
        if (method === 0x00) return sendConnect();
        if (method === 0x02) {
          if (!params.username) return finish(false, 'البروكسي يتطلب مصادقة SOCKS5');
          stage = 'auth';
          const uBuf = Buffer.from(params.username, 'utf8').subarray(0, 255);
          const pBuf = Buffer.from(params.password || '', 'utf8').subarray(0, 255);
          socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
          return;
        }
        return finish(false, 'رفض البروكسي طرق المصادقة (0xFF)');
      }
      if (stage === 'auth' && rxBuffer.length >= 2) {
        const status = rxBuffer[1];
        rxBuffer = rxBuffer.subarray(2);
        if (status !== 0x00) return finish(false, 'فشل التحقق من بيانات اعتماد SOCKS5');
        return sendConnect();
      }
      if (stage === 'connect' && rxBuffer.length >= 2) {
        const rep = rxBuffer[1];
        if (rep === 0x00) return finish(true);
        return finish(false, `تعذر التوجيه إلى تيليغرام DC2 (REP=${rep})`);
      }
    });

    socket.connect(params.port, params.host);
  });
}

export async function probeHttpProxyConnect(params: {
  host: string;
  port: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; latencyMs: number; telegramOk?: boolean; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 3500;
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    let rxText = '';

    const finish = (ok: boolean, error?: string, telegramOk = false) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        telegramOk,
        error,
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, 'انتهت مهلة مصافحة بروكسي HTTP'));
    socket.once('error', (err) => finish(false, err.message));
    socket.once('connect', () => {
      const authHeader =
        params.username !== undefined
          ? `Proxy-Authorization: Basic ${Buffer.from(`${params.username}:${params.password || ''}`).toString('base64')}\r\n`
          : '';
      socket.write(
        `CONNECT 149.154.167.51:443 HTTP/1.1\r\nHost: 149.154.167.51:443\r\n${authHeader}Connection: close\r\n\r\n`
      );
    });
    socket.on('data', (chunk) => {
      rxText += chunk.toString('utf8');
      const headerEnd = rxText.indexOf('\r\n\r\n');
      if (headerEnd !== -1) {
        const statusLine = rxText.split('\r\n')[0] || '';
        if (/407/.test(statusLine)) return finish(false, 'فشل مصادقة بروكسي HTTP (407 Proxy Authentication Required)');
        if (/200/.test(statusLine)) return finish(true, undefined, true);
        return finish(false, `رفض بروكسي HTTP نفق التوجيه (${statusLine.trim()})`);
      }
    });
    socket.once('end', () => {
      if (!settled) finish(false, 'أغلق بروكسي HTTP الاتصال قبل إكمال التوجيه');
    });

    socket.connect(params.port, params.host);
  });
}

const EXIT_IP_TARGETS = [
  { host: 'api.ipify.org', port: 80, path: '/?format=json' },
  { host: 'checkip.amazonaws.com', port: 80, path: '/' },
  { host: 'ifconfig.me', port: 80, path: '/ip' },
];

export async function probeSocks5ExitIp(params: {
  host: string;
  port: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
  targetIndex?: number;
}): Promise<{ ok: boolean; exitIp?: string; latencyMs: number; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 4000;
  const target = EXIT_IP_TARGETS[(params.targetIndex ?? 0) % EXIT_IP_TARGETS.length];
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    let stage: 'greeting' | 'auth' | 'connect' | 'http' = 'greeting';
    let rxBuffer = Buffer.alloc(0);

    const finish = (ok: boolean, exitIp?: string, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        exitIp,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        error,
      });
    };

    const sendSocksConnect = () => {
      stage = 'connect';
      const targetHost = Buffer.from(target.host, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(target.port, 0);
      const req = Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, targetHost.length]),
        targetHost,
        portBuf,
      ]);
      socket.write(req);
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => {
      finish(false, undefined, 'انتهت مهلة اتصال SOCKS5 أو جلب الـ IP الخارجي');
    });
    socket.once('error', (err) => finish(false, undefined, err.message));
    socket.once('end', () => {
      if (!settled) {
        const bodyIdx = rxBuffer.indexOf('\r\n\r\n');
        if (stage === 'http' && bodyIdx !== -1) {
          const body = rxBuffer.subarray(bodyIdx + 4).toString('utf8');
          const ip = extractIpv4OrIpv6(body);
          if (ip) {
            finish(true, ip);
            return;
          }
        }
        finish(false, undefined, 'أغلق البروكسي الاتصال دون إعادة عنوان IP خارجي صالح');
      }
    });

    socket.once('connect', () => {
      const hasAuth = Boolean(params.username);
      const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
      socket.write(greeting);
    });

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);

      if (stage === 'greeting' && rxBuffer.length >= 2) {
        const ver = rxBuffer[0];
        const method = rxBuffer[1];
        rxBuffer = rxBuffer.subarray(2);
        if (ver !== 0x05) {
          finish(false, undefined, 'الخادم لا يدعم SOCKS5');
          return;
        }
        if (method === 0x00) {
          sendSocksConnect();
          return;
        }
        if (method === 0x02) {
          if (!params.username) {
            finish(false, undefined, 'يتطلب البروكسي اسم مستخدم وكلمة مرور');
            return;
          }
          stage = 'auth';
          const uBuf = Buffer.from(params.username, 'utf8').subarray(0, 255);
          const pBuf = Buffer.from(params.password || '', 'utf8').subarray(0, 255);
          socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
          return;
        }
        finish(false, undefined, 'رفض البروكسي طريقة المصادقة');
        return;
      }

      if (stage === 'auth' && rxBuffer.length >= 2) {
        const status = rxBuffer[1];
        rxBuffer = rxBuffer.subarray(2);
        if (status !== 0x00) {
          finish(false, undefined, 'فشل مصادقة SOCKS5');
          return;
        }
        sendSocksConnect();
        return;
      }

      if (stage === 'connect' && rxBuffer.length >= 4) {
        const rep = rxBuffer[1];
        if (rep !== 0x00) {
          finish(false, undefined, `تعذر التوجيه عبر SOCKS5 (REP=${rep})`);
          return;
        }
        stage = 'http';
        rxBuffer = Buffer.alloc(0);
        socket.write(`GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nUser-Agent: curl/8.0\r\nConnection: close\r\n\r\n`);
        return;
      }

      if (stage === 'http') {
        const text = rxBuffer.toString('utf8');
        const bodyIdx = text.indexOf('\r\n\r\n');
        if (bodyIdx !== -1) {
          const body = text.slice(bodyIdx + 4);
          const ip = extractIpv4OrIpv6(body);
          if (ip) {
            finish(true, ip);
          }
        }
      }
    });

    socket.connect(params.port, params.host);
  });
}

export async function probeHttpProxyExitIp(params: {
  host: string;
  port: number;
  username?: string;
  password?: string;
  timeoutMs?: number;
  targetIndex?: number;
}): Promise<{ ok: boolean; exitIp?: string; latencyMs: number; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 4000;
  const target = EXIT_IP_TARGETS[(params.targetIndex ?? 0) % EXIT_IP_TARGETS.length];
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    let rxText = '';

    const finish = (ok: boolean, exitIp?: string, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({
        ok,
        exitIp,
        latencyMs: ok ? Math.max(1, Date.now() - start) : 0,
        error,
      });
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => {
      finish(false, undefined, 'انتهت مهلة الاتصال بالبروكسي HTTP أو جلب الـ IP الخارجي');
    });
    socket.once('error', (err) => finish(false, undefined, err.message));

    socket.once('connect', () => {
      const authHeader =
        params.username !== undefined
          ? `Proxy-Authorization: Basic ${Buffer.from(`${params.username}:${params.password || ''}`).toString('base64')}\r\n`
          : '';
      socket.write(
        `GET http://${target.host}${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nUser-Agent: curl/8.0\r\n${authHeader}Connection: close\r\n\r\n`
      );
    });

    socket.on('data', (chunk) => {
      rxText += chunk.toString('utf8');
      const idx = rxText.indexOf('\r\n\r\n');
      if (idx !== -1) {
        const headers = rxText.slice(0, idx);
        const body = rxText.slice(idx + 4);
        const statusLine = headers.split('\r\n')[0] || '';
        if (/407/.test(statusLine)) {
          finish(false, undefined, 'فشل مصادقة بروكسي HTTP (407)');
          return;
        }
        if (/^(HTTP\/\d\.\d\s+[45]\d\d)/.test(statusLine)) {
          finish(false, undefined, `خطأ من البروكسي HTTP (${statusLine.trim()})`);
          return;
        }
        const ip = extractIpv4OrIpv6(body);
        if (ip) {
          finish(true, ip);
        }
      }
    });

    socket.once('end', () => {
      if (!settled) {
        const idx = rxText.indexOf('\r\n\r\n');
        const body = idx !== -1 ? rxText.slice(idx + 4) : rxText;
        const ip = extractIpv4OrIpv6(body);
        if (ip) {
          finish(true, ip);
        } else {
          finish(false, undefined, 'انقطع الاتصال بالبروكسي HTTP دون إعادة عنوان IP صالح');
        }
      }
    });

    socket.connect(params.port, params.host);
  });
}

export async function probeProxyUnified(params: {
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
  timeoutMs?: number;
  checkTelegram?: boolean;
}): Promise<{ ok: boolean; latencyMs: number; telegramOk: boolean; exitIp?: string; reasonCode?: string; error?: string }> {
  const timeoutMs = params.timeoutMs ?? 3500;
  if (params.protocol === 'MTProto') {
    const tcp = await measureTcpConnect(params.host, params.port, timeoutMs);
    if (!tcp.ok) {
      return { ok: false, latencyMs: 0, telegramOk: false, reasonCode: 'mtproto_tcp_fail', error: tcp.error };
    }
    return { ok: true, latencyMs: tcp.latencyMs, telegramOk: true, reasonCode: 'mtproto_tcp_ok' };
  }
  if (params.protocol === 'HTTP') {
    const httpProbe = await probeHttpProxyConnect({
      host: params.host,
      port: params.port,
      username: params.username,
      password: params.password,
      timeoutMs,
    });
    if (!httpProbe.ok) {
      return { ok: false, latencyMs: 0, telegramOk: false, reasonCode: 'http_connect_fail', error: httpProbe.error };
    }
    return { ok: true, latencyMs: httpProbe.latencyMs, telegramOk: Boolean(httpProbe.telegramOk), reasonCode: 'http_connect_ok' };
  }
  // SOCKS5: full auth + Telegram DC2 route test
  const s5 = await probeSocks5TelegramDc({
    host: params.host,
    port: params.port,
    username: params.username,
    password: params.password,
    timeoutMs,
  });
  if (!s5.ok) {
    // Distinguish pure auth failure vs DC routing failure by running greeting probe
    const authOnly = await probeSocks5Proxy({
      host: params.host,
      port: params.port,
      username: params.username,
      password: params.password,
      timeoutMs: Math.min(2500, timeoutMs),
    });
    return {
      ok: false,
      latencyMs: 0,
      telegramOk: false,
      reasonCode: authOnly.ok ? 'telegram_dc_unreachable' : 'socks5_auth_fail',
      error: authOnly.ok ? s5.error : authOnly.error,
    };
  }
  return { ok: true, latencyMs: s5.latencyMs, telegramOk: true, reasonCode: 'socks5_telegram_ok' };
}

export async function probeProxyMultipleTimes(params: {
  protocol: 'SOCKS5' | 'HTTP' | 'MTProto';
  host: string;
  port: number;
  username?: string;
  password?: string;
  secret?: string;
  probesCount: number;
  timeoutMs?: number;
  intervalMs?: number;
}) {
  if (params.protocol === 'MTProto') {
    const tcp = await measureTcpConnect(params.host, params.port, params.timeoutMs ?? 3000);
    return [
      {
        ok: tcp.ok,
        latencyMs: tcp.latencyMs,
        telegramOk: tcp.ok,
        handshakeOnly: tcp.ok,
        error: tcp.error,
      },
    ];
  }
  const results = [];
  const count = Math.min(5, Math.max(1, params.probesCount));
  const waitMs = Math.min(5000, Math.max(0, Number(params.intervalMs ?? 0)));
  for (let i = 0; i < count; i++) {
    if (i > 0 && waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    let res: { ok: boolean; exitIp?: string; latencyMs: number; error?: string } | null = null;
    for (let t = 0; t < EXIT_IP_TARGETS.length; t++) {
      const attempt =
        params.protocol === 'SOCKS5'
          ? await probeSocks5ExitIp({
              host: params.host,
              port: params.port,
              username: params.username,
              password: params.password,
              timeoutMs: params.timeoutMs,
              targetIndex: t,
            })
          : await probeHttpProxyExitIp({
              host: params.host,
              port: params.port,
              username: params.username,
              password: params.password,
              timeoutMs: params.timeoutMs,
              targetIndex: t,
            });
      res = attempt;
      if (attempt.ok && attempt.exitIp) break;
      // Stop immediately on auth error or SOCKS5 protocol mismatch
      if (attempt.error && /407|مصادقة|SOCKS5/.test(attempt.error)) break;
    }
    if (res) results.push(res);
    if (i === 0 && (!res || !res.ok)) {
      break;
    }
  }
  return results;
}

export async function checkCaptchaProviderBalance(
  provider: '2captcha' | 'anti-captcha' | 'capmonster',
  apiKey: string
): Promise<{ ok: boolean; provider: string; balance?: number; currency?: string; error?: string }> {
  if (!apiKey.trim()) {
    return { ok: false, provider, error: 'مفتاح API للكابتشا غير مضبوط.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    if (provider === '2captcha') {
      const url = new URL('https://api.2captcha.com/getBalance');
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientKey: apiKey.trim() }),
        signal: controller.signal,
      });
      const rawText = await resp.text().catch(() => '');
      let data: { errorId?: number; errorDescription?: string; balance?: number } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        return { ok: false, provider, error: `استجابة غير صالحة من 2captcha (HTTP ${resp.status}).` };
      }
      if (!resp.ok || (data.errorId && data.errorId !== 0)) {
        return { ok: false, provider, error: data.errorDescription || `رفض مزود 2captcha المفتاح (HTTP ${resp.status}).` };
      }
      return { ok: true, provider, balance: Number(data.balance ?? 0), currency: 'USD' };
    }

    const endpoint =
      provider === 'anti-captcha'
        ? 'https://api.anti-captcha.com/getBalance'
        : 'https://api.capmonster.cloud/getBalance';

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientKey: apiKey.trim() }),
      signal: controller.signal,
    });
    const rawText = await resp.text().catch(() => '');
    let data: { errorId?: number; errorDescription?: string; balance?: number } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as typeof data) : {};
    } catch {
      return { ok: false, provider, error: `استجابة غير صالحة من ${provider} (HTTP ${resp.status}).` };
    }
    if (!resp.ok || (data.errorId && data.errorId !== 0)) {
      return { ok: false, provider, error: data.errorDescription || `رفض مزود ${provider} المفتاح (HTTP ${resp.status}).` };
    }
    return { ok: true, provider, balance: Number(data.balance ?? 0), currency: 'USD' };
  } catch (err) {
    return {
      ok: false,
      provider,
      error: err instanceof Error ? err.message : 'تعذر الاتصال بمزود الكابتشا.',
    };
  } finally {
    clearTimeout(timer);
  }
}
