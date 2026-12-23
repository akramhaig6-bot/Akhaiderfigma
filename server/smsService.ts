import { SMS_COUNTRIES, type SmsProviderId } from '../src/engine/accountVaultLogic';

const SMS_PROVIDER_HOSTS: Record<SmsProviderId, string> = {
  'sms-activate': 'https://api.sms-activate.ae/stubs/handler_api.php',
  '5sim': 'https://5sim.net/v1',
  'vak-sms': 'https://vak-sms.com/api',
};

function resolveCountryMeta(countryId: string) {
  return SMS_COUNTRIES.find((c) => c.id === countryId) ?? SMS_COUNTRIES[0];
}

async function readJsonSafe<T>(res: Response): Promise<T | null> {
  const text = await res.text().catch(() => '');
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function checkSmsProviderBalance(
  provider: SmsProviderId,
  apiKey: string
): Promise<{ ok: boolean; balance?: number; currency?: string; error?: string }> {
  if (!apiKey.trim()) {
    return { ok: false, error: 'مفتاح API لمزود الأرقام مطلوب.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    if (provider === 'sms-activate') {
      const url = `${SMS_PROVIDER_HOSTS['sms-activate']}?api_key=${encodeURIComponent(apiKey.trim())}&action=getBalance`;
      const res = await fetch(url, { signal: controller.signal });
      const text = (await res.text()).trim();
      if (text.startsWith('ACCESS_BALANCE:')) {
        const balance = Number(text.split(':')[1]);
        return { ok: true, balance: Number.isFinite(balance) ? balance : 0, currency: 'RUB/USD' };
      }
      return { ok: false, error: text || 'تعذر التحقق من رصيد SMS-Activate.' };
    }

    if (provider === '5sim') {
      const res = await fetch(`${SMS_PROVIDER_HOSTS['5sim']}/user/profile`, {
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      const data = await readJsonSafe<{ balance?: number; detail?: string }>(res);
      if (!res.ok || !data || typeof data.balance !== 'number') {
        return { ok: false, error: data?.detail || `فشل التحقق من 5SIM (HTTP ${res.status})` };
      }
      return { ok: true, balance: data.balance, currency: 'RUB' };
    }

    const res = await fetch(
      `${SMS_PROVIDER_HOSTS['vak-sms']}/getBalance/?apiKey=${encodeURIComponent(apiKey.trim())}`,
      { signal: controller.signal }
    );
    const data = await readJsonSafe<{ balance?: number; error?: string }>(res);
    if (!res.ok || !data || typeof data.balance !== 'number') {
      return { ok: false, error: data?.error || `تعذر قراءة رصيد VAK-SMS (HTTP ${res.status}).` };
    }
    return { ok: true, balance: data.balance, currency: 'RUB' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'انتهت مهلة الاتصال بمزود الأرقام الافتراضية.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function rentSmsVirtualNumber(params: {
  provider: SmsProviderId;
  apiKey: string;
  countryId: string;
  operator?: string;
}): Promise<{ ok: boolean; activationId?: string; phoneNumber?: string; cost?: number; error?: string }> {
  if (!params.apiKey.trim()) {
    return { ok: false, error: 'أدخل مفتاح API لمزود الأرقام الافتراضية أولاً.' };
  }
  const country = resolveCountryMeta(params.countryId);
  const operator = (params.operator || 'any').trim() || 'any';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    if (params.provider === 'sms-activate') {
      const qs = new URLSearchParams({
        api_key: params.apiKey.trim(),
        action: 'getNumber',
        service: 'tg',
        country: country.smsActivateCode,
      });
      if (operator !== 'any') qs.set('operator', operator);
      const res = await fetch(`${SMS_PROVIDER_HOSTS['sms-activate']}?${qs.toString()}`, {
        signal: controller.signal,
      });
      const text = (await res.text()).trim();
      if (text.startsWith('ACCESS_NUMBER:')) {
        const [, activationId, rawNum] = text.split(':');
        const phoneNumber = rawNum.startsWith('+') ? rawNum : `+${rawNum}`;
        return { ok: true, activationId, phoneNumber, cost: 0 };
      }
      return { ok: false, error: `رفض SMS-Activate الطلب: ${text}` };
    }

    if (params.provider === '5sim') {
      const url = `${SMS_PROVIDER_HOSTS['5sim']}/user/buy/activation/${encodeURIComponent(
        country.fiveSimName
      )}/${encodeURIComponent(operator)}/telegram`;
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${params.apiKey.trim()}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      const text = await res.text();
      let data: { id?: number; phone?: string; price?: number; detail?: string } = {};
      try {
        data = JSON.parse(text);
      } catch {
        return { ok: false, error: text || `تعذر شراء رقم من 5SIM (HTTP ${res.status})` };
      }
      if (!res.ok || !data.id || !data.phone) {
        return { ok: false, error: data.detail || text || 'لا توجد أرقام متاحة حالياً في 5SIM.' };
      }
      return {
        ok: true,
        activationId: String(data.id),
        phoneNumber: data.phone.startsWith('+') ? data.phone : `+${data.phone}`,
        cost: Number(data.price ?? 0),
      };
    }

    const qs = new URLSearchParams({
      apiKey: params.apiKey.trim(),
      service: 'tg',
      country: params.countryId,
    });
    if (operator !== 'any') qs.set('operator', operator);
    const res = await fetch(`${SMS_PROVIDER_HOSTS['vak-sms']}/getNumber/?${qs.toString()}`, {
      signal: controller.signal,
    });
    const data = await readJsonSafe<{ tel?: number | string; idNum?: string; price?: number; error?: string }>(res);
    if (!res.ok || !data?.tel || !data?.idNum) {
      return { ok: false, error: data?.error || `تعذر حجز رقم Telegram من VAK-SMS (HTTP ${res.status}).` };
    }
    const rawTel = String(data.tel);
    return {
      ok: true,
      activationId: data.idNum,
      phoneNumber: rawTel.startsWith('+') ? rawTel : `+${rawTel}`,
      cost: Number(data.price ?? 0),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'فشل الاتصال بمزود الأرقام الافتراضية.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function pollSmsActivationCode(params: {
  provider: SmsProviderId;
  apiKey: string;
  activationId: string;
}): Promise<{ status: 'waiting' | 'code_received' | 'cancelled'; code?: string; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    if (params.provider === 'sms-activate') {
      const qs = new URLSearchParams({
        api_key: params.apiKey.trim(),
        action: 'getStatus',
        id: params.activationId,
      });
      const res = await fetch(`${SMS_PROVIDER_HOSTS['sms-activate']}?${qs.toString()}`, {
        signal: controller.signal,
      });
      const text = (await res.text()).trim();
      if (text.startsWith('STATUS_OK:')) {
        return { status: 'code_received', code: text.slice('STATUS_OK:'.length).trim() };
      }
      if (text === 'STATUS_CANCEL') {
        return { status: 'cancelled' };
      }
      return { status: 'waiting' };
    }

    if (params.provider === '5sim') {
      const res = await fetch(
        `${SMS_PROVIDER_HOSTS['5sim']}/user/check/${encodeURIComponent(params.activationId)}`,
        {
          headers: {
            Authorization: `Bearer ${params.apiKey.trim()}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        }
      );
      const data = await readJsonSafe<{
        status?: string;
        sms?: Array<{ code?: string }>;
      }>(res);
      if (!res.ok || !data) {
        return { status: 'waiting', error: `تعذر التحقق من 5SIM (HTTP ${res.status})` };
      }
      if (data.sms && data.sms.length > 0 && data.sms[0].code) {
        return { status: 'code_received', code: data.sms[0].code };
      }
      if (data.status === 'CANCELED' || data.status === 'TIMEOUT' || data.status === 'BANNED') {
        return { status: 'cancelled' };
      }
      return { status: 'waiting' };
    }

    const qs = new URLSearchParams({
      apiKey: params.apiKey.trim(),
      idNum: params.activationId,
    });
    const res = await fetch(`${SMS_PROVIDER_HOSTS['vak-sms']}/getSmsCode/?${qs.toString()}`, {
      signal: controller.signal,
    });
    const data = await readJsonSafe<{ smsCode?: string | null; error?: string }>(res);
    if (!res.ok || !data) {
      return { status: 'waiting', error: `تعذر استعلام كود VAK-SMS (HTTP ${res.status})` };
    }
    if (data.smsCode) {
      return { status: 'code_received', code: String(data.smsCode).trim() };
    }
    return { status: 'waiting', error: data.error };
  } catch (err) {
    return {
      status: 'waiting',
      error: err instanceof Error ? err.message : 'تعذر استعلام حالة الكود.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function cancelSmsActivation(params: {
  provider: SmsProviderId;
  apiKey: string;
  activationId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    if (params.provider === 'sms-activate') {
      const qs = new URLSearchParams({
        api_key: params.apiKey.trim(),
        action: 'setStatus',
        status: '8',
        id: params.activationId,
      });
      const res = await fetch(`${SMS_PROVIDER_HOSTS['sms-activate']}?${qs.toString()}`, {
        signal: controller.signal,
      });
      const text = (await res.text().catch(() => '')).trim();
      if (!res.ok || !text.startsWith('ACCESS_CANCEL')) {
        return { ok: false, error: text || `فشل إلغاء الرقم في SMS-Activate (HTTP ${res.status}).` };
      }
      return { ok: true };
    }

    if (params.provider === '5sim') {
      const res = await fetch(
        `${SMS_PROVIDER_HOSTS['5sim']}/user/cancel/${encodeURIComponent(params.activationId)}`,
        {
          headers: {
            Authorization: `Bearer ${params.apiKey.trim()}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        const errText = (await res.text().catch(() => '')).trim();
        return { ok: false, error: errText || `فشل إلغاء التفعيل في 5SIM (HTTP ${res.status}).` };
      }
      return { ok: true };
    }

    const qs = new URLSearchParams({
      apiKey: params.apiKey.trim(),
      status: 'end',
      idNum: params.activationId,
    });
    const res = await fetch(`${SMS_PROVIDER_HOSTS['vak-sms']}/setStatus/?${qs.toString()}`, {
      signal: controller.signal,
    });
    const data = await readJsonSafe<{ status?: string; error?: string }>(res);
    if (!res.ok || data?.error || (data?.status && data.status !== 'update')) {
      return { ok: false, error: data?.error || `فشل إلغاء الرقم في VAK-SMS (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'تعذر إلغاء التفعيل.' };
  } finally {
    clearTimeout(timer);
  }
}
