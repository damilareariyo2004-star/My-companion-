import * as webpushModule from 'web-push';

// Works whether Node exposes web-push's functions directly or only on the default export.
const webpush = ((webpushModule as unknown as { default?: typeof webpushModule }).default ??
  webpushModule) as typeof webpushModule;

export interface VapidStatus {
  configured: boolean;
  publicKey: string | null;
  fcmConfigured: boolean;
  subjectConfigured: boolean;
  error?: string;
}

export interface WebPushSendResult {
  ok: boolean;
  stale: boolean;
  statusCode?: number;
  code?: 'VAPID_NOT_CONFIGURED' | 'SUBSCRIPTION_EXPIRED' | 'VAPID_REJECTED' | 'PUSH_SEND_FAILED';
  message?: string;
}

const URL_SAFE_BASE64_RE = /^[A-Za-z0-9_-]+$/;
let lastConfiguredSignature = '';

function isValidVapidSubject(subject: string): boolean {
  return subject.startsWith('mailto:') || subject.startsWith('https://');
}

export function getVapidStatus(): VapidStatus {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || '').trim();
  const fcmVapidKey = (process.env.VITE_FIREBASE_VAPID_KEY || '').trim();

  const fcmConfigured = Boolean(fcmVapidKey.length >= 20 && URL_SAFE_BASE64_RE.test(fcmVapidKey));
  const subjectConfigured = isValidVapidSubject(subject);

  if (!publicKey || !privateKey) {
    return {
      configured: false,
      publicKey: null,
      fcmConfigured,
      subjectConfigured,
      error: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set in server environment variables.',
    };
  }

  if (!URL_SAFE_BASE64_RE.test(publicKey) || publicKey.length < 40 || !URL_SAFE_BASE64_RE.test(privateKey) || privateKey.length < 30) {
    return {
      configured: false,
      publicKey: null,
      fcmConfigured,
      subjectConfigured,
      error: 'Configured VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY has an invalid format.',
    };
  }

  const effectiveSubject = subjectConfigured ? subject : 'mailto:notifications@companion.app';
  const signature = `${effectiveSubject}|${publicKey}|${privateKey}`;
  if (signature !== lastConfiguredSignature) {
    try {
      webpush.setVapidDetails(effectiveSubject, publicKey, privateKey);
      lastConfiguredSignature = signature;
    } catch (err: unknown) {
      lastConfiguredSignature = '';
      return {
        configured: false,
        publicKey: null,
        fcmConfigured,
        subjectConfigured,
        error: err instanceof Error ? err.message : 'Invalid VAPID key pair.',
      };
    }
  }

  return {
    configured: true,
    publicKey,
    fcmConfigured,
    subjectConfigured,
  };
}

export function ensureVapidConfigured(): boolean {
  return getVapidStatus().configured;
}

export async function sendWebPushNotification(
  subscription: webpush.PushSubscription,
  payload: Record<string, unknown>,
  options?: { urgency?: 'very-low' | 'low' | 'normal' | 'high'; ttlSeconds?: number }
): Promise<WebPushSendResult> {
  const status = getVapidStatus();
  if (!status.configured) {
    return {
      ok: false,
      stale: false,
      statusCode: 503,
      code: 'VAPID_NOT_CONFIGURED',
      message: status.error || 'VAPID keys are not configured on the server.',
    };
  }

  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), {
      TTL: options?.ttlSeconds ?? 3600,
      urgency: options?.urgency ?? 'high',
    });
    return { ok: true, stale: false, statusCode: 201 };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : undefined;
    const message = err instanceof Error ? err.message : 'Web Push delivery failed';

    if (statusCode === 404 || statusCode === 410) {
      return {
        ok: false,
        stale: true,
        statusCode,
        code: 'SUBSCRIPTION_EXPIRED',
        message: 'Push subscription is expired or revoked.',
      };
    }
    if (statusCode === 401 || statusCode === 403) {
      return {
        ok: false,
        stale: false,
        statusCode,
        code: 'VAPID_REJECTED',
        message: 'Push service rejected VAPID credentials.',
      };
    }
    return {
      ok: false,
      stale: false,
      statusCode,
      code: 'PUSH_SEND_FAILED',
      message,
    };
  }
}
