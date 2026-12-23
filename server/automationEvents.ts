import { appendLogEntry, opsRepo } from './db';
import {
  matchTelegramNotificationEvent,
  matchWebhookEventSubscription,
} from '../src/engine/operationsLogic';
import { postJsonPinned, validateAndResolvePublicHost } from './netTools';

export interface OperationalEventInput {
  workspaceId?: string;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  category: string;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
  payload?: Record<string, unknown>;
}

/**
 * Send a plain operational alert message to a configured Telegram chat via Bot API.
 */
export async function sendTelegramAlertMessage(params: {
  botToken: string;
  chatId: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> {
  const token = params.botToken.trim();
  const chatId = params.chatId.trim();
  if (!token || !chatId) {
    return { ok: false, error: 'توكن البوت أو معرف المحادثة (chat_id) غير مكتمل.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: params.text.slice(0, 3900),
        disable_web_page_preview: true,
      }),
    });
    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      return { ok: false, error: `Telegram API HTTP ${response.status}: ${raw.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'تعذر الاتصال بواجهة Telegram Bot API.' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Unified Automation Event Hub:
 * 1) Persists an operational alert row in SQLite
 * 2) Dispatches HMAC-SHA256 signed webhooks to all matching enabled endpoints
 * 3) Optionally forwards critical/warning alerts to the configured Telegram Bot chat
 */
export async function emitOperationalEvent(event: OperationalEventInput): Promise<{
  alertId: string;
  webhooksDispatched: number;
  telegramSent: boolean;
}> {
  const alertId = opsRepo.createOperationalAlert(
    {
      severity: event.severity,
      category: event.category,
      title: event.title,
      message: event.message,
    },
    event.workspaceId
  );

  // 1) Fire matching signed webhooks asynchronously (SSRF-guarded)
  let webhooksDispatched = 0;
  try {
    const endpoints = opsRepo.listEnabledWebhookEndpointsForEvent(event.eventType, event.workspaceId) as Array<{
      id: string;
      url: string;
      events: string[];
    }>;
    const envelope = {
      event: event.eventType,
      alertId,
      severity: event.severity,
      category: event.category,
      title: event.title,
      message: event.message,
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      data: event.payload ?? {},
      timestamp: new Date().toISOString(),
      source: 'Ak-TeleHup',
    };

    for (const ep of endpoints) {
      if (!matchWebhookEventSubscription(ep.events, event.eventType)) continue;
      const signed = opsRepo.signWebhookPayload(ep.id, envelope, event.workspaceId);
      if (!signed) continue;
      webhooksDispatched += 1;
      void (async () => {
        try {
          const parsed = new URL(signed.url);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('بروتوكول غير مسموح');
          const hostCheck = await validateAndResolvePublicHost(parsed.hostname);
          if (!hostCheck.safe || !hostCheck.address || !hostCheck.family) {
            throw new Error(hostCheck.reason || 'عنوان Webhook محظور أمنياً.');
          }
          const res = await postJsonPinned({
            url: signed.url,
            body: signed.body,
            timeoutMs: 8_000,
            resolvedAddress: hostCheck.address,
            resolvedFamily: hostCheck.family,
            headers: {
              'Content-Type': 'application/json',
              'X-AkTeleHup-Signature': `sha256=${signed.signature}`,
              'X-AkTeleHup-Timestamp': signed.timestamp,
              'X-AkTeleHup-Event': event.eventType,
            },
          });
          const ok = res.status >= 200 && res.status < 300;
          opsRepo.recordWebhookDelivery(
            {
              endpointId: ep.id,
              eventType: event.eventType,
              payloadJson: signed.body,
              signature: signed.signature,
              httpStatus: res.status,
              ok,
              errorMessage: ok ? null : `HTTP ${res.status}`,
            },
            event.workspaceId
          );
        } catch (err) {
          opsRepo.recordWebhookDelivery(
            {
              endpointId: ep.id,
              eventType: event.eventType,
              payloadJson: signed.body,
              signature: signed.signature,
              httpStatus: null,
              ok: false,
              errorMessage: err instanceof Error ? err.message : 'فشل التسليم',
            },
            event.workspaceId
          );
        }
      })();
    }
  } catch {
    // Non-fatal webhook dispatch error
  }

  // 2) Forward to Telegram Bot alert channel when enabled & severity passes threshold
  let telegramSent = false;
  try {
    const notif = opsRepo.getNotificationSettings(event.workspaceId);
    const botToken = opsRepo.getUnsealedNotificationBotToken(event.workspaceId);
    if (
      notif.telegramEnabled &&
      botToken &&
      notif.telegramChatId &&
      matchTelegramNotificationEvent(event.severity, notif.minSeverity)
    ) {
      const prefix = event.severity === 'critical' ? '🚨' : event.severity === 'warning' ? '⚠️' : 'ℹ️';
      const msg = `${prefix} [${event.eventType}] ${event.title}\n${event.message}`;
      telegramSent = true;
      void sendTelegramAlertMessage({ botToken, chatId: notif.telegramChatId, text: msg }).then((res) => {
        if (!res.ok) {
          appendLogEntry('System', 'alerts', `تعذر إرسال تنبيه تيليغرام: ${res.error}`, 'warning');
        }
      });
    }
  } catch {
    // Non-fatal alert forwarding
  }

  return { alertId, webhooksDispatched, telegramSent };
}
