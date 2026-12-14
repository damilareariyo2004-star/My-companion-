import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from 'firebase/messaging';
import { app, auth } from '../firebase';
import type { ReminderItem, RoutineItem, RoutineLogItem } from '../types/companion';
import { getLocalDateKey } from '../utils/routineEngine';
import { detectInstallPlatform } from '../utils/pwaInstall';
import { getOrCreateDeviceId } from './offlineStore';

export interface PushServerStatus {
  configured: boolean;
  fcmConfigured: boolean;
  storageMode: string;
  persistentCloudStore: boolean;
  hasSubscription: boolean;
  hasFcmToken: boolean;
  permissionGranted: boolean;
  scheduledReminders: number;
  scheduledRoutines: number;
  subscriptionInvalidated: boolean;
  message: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function subscriptionMatchesPublicKey(subscription: PushSubscription, publicKey: string): boolean {
  try {
    const appKeyBuffer = subscription.options?.applicationServerKey;
    if (!appKeyBuffer) return false;
    const currentBytes = new Uint8Array(appKeyBuffer);
    const targetBytes = urlBase64ToUint8Array(publicKey);
    return uint8ArraysEqual(currentBytes, targetBytes);
  } catch {
    return false;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    } catch {
      // Fall back to deviceId
    }
  }
  return headers;
}

export function isIOSBrowserNotStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const info = detectInstallPlatform({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    matchMediaStandalone: window.matchMedia?.('(display-mode: standalone)').matches,
    matchMediaFullscreen: window.matchMedia?.('(display-mode: fullscreen)').matches,
    navigatorStandalone: nav.standalone,
  });
  return info.isIOS && !info.isStandalone;
}

export async function fetchPushServerStatus(): Promise<PushServerStatus | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  try {
    const deviceId = getOrCreateDeviceId();
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/push/status?deviceId=${encodeURIComponent(deviceId)}`, {
      headers,
    });
    if (!res.ok) return null;
    return (await res.json()) as PushServerStatus;
  } catch {
    return null;
  }
}

export async function enableBackgroundPushNotifications(): Promise<{
  granted: boolean;
  endpoint: string;
  fcmToken: string;
  iosNeedsInstall?: boolean;
  vapidMissing?: boolean;
  message: string;
}> {
  if (isIOSBrowserNotStandalone()) {
    return {
      granted: false,
      endpoint: '',
      fcmToken: '',
      iosNeedsInstall: true,
      message: 'On iPhone, tap Share -> Add to Home Screen first so Lock Screen notifications work.',
    };
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      granted: false,
      endpoint: '',
      fcmToken: '',
      message: 'Notifications are not supported in this browser.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      granted: false,
      endpoint: '',
      fcmToken: '',
      message: 'Notification permission was denied. Allow notifications in browser site settings.',
    };
  }

  let endpoint = '';
  let fcmToken = '';
  let vapidMissing = false;
  const deviceId = getOrCreateDeviceId();

  try {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const registration = await navigator.serviceWorker.ready;
      const keyRes = await fetch('/api/push/public-key');
      if (keyRes.ok) {
        const keyData = (await keyRes.json()) as {
          configured?: boolean;
          publicKey?: string | null;
        };
        const publicKey = keyData.publicKey || '';
        if (keyData.configured === false || !publicKey) {
          vapidMissing = true;
        } else {
          let subscription = await registration.pushManager.getSubscription();
          if (subscription && !subscriptionMatchesPublicKey(subscription, publicKey)) {
            await subscription.unsubscribe().catch(() => {});
            subscription = null;
          }
          if (!subscription) {
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
          }

          // Obtain FCM token when Firebase Messaging + VITE_FIREBASE_VAPID_KEY are configured
          const fcmVapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
          if (fcmVapidKey && (await isMessagingSupported())) {
            try {
              const messaging = getMessaging(app);
              fcmToken = await getToken(messaging, {
                vapidKey: fcmVapidKey,
                serviceWorkerRegistration: registration,
              });
            } catch {
              // Web Push subscription remains active even if FCM registration is skipped
            }
          }

          endpoint = subscription.endpoint;
          const headers = await getAuthHeaders();
          const subRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              deviceId,
              permissionGranted: Notification.permission === 'granted',
              ianaTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              timezoneOffsetMinutes: new Date().getTimezoneOffset(),
              fcmToken: fcmToken || undefined,
              subscription: subscription.toJSON(),
            }),
          });
          if (!subRes.ok) {
            endpoint = '';
          }
        }
      }
    }
  } catch {
    // Foreground / local service worker notifications still operate
  }

  return {
    granted: true,
    endpoint,
    fcmToken,
    vapidMissing,
    message: endpoint
      ? 'Background push alerts enabled for this device.'
      : vapidMissing
      ? 'Notifications allowed while open or cached. Server VAPID push keys are not configured yet for closed-app delivery.'
      : 'Notifications enabled! Alerts will fire while Companion is open or cached.',
  };
}

export async function subscribeForegroundFCM(
  onForegroundMessage: (title: string, body: string) => void
): Promise<() => void> {
  try {
    if (!(await isMessagingSupported())) return () => {};
    const messaging = getMessaging(app);
    return onMessage(messaging, (payload) => {
      const title = payload.notification?.title || 'Companion';
      const body = payload.notification?.body || 'You have an active alert.';
      onForegroundMessage(title, body);
    });
  } catch {
    return () => {};
  }
}

export async function syncScheduleToServer(params: {
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  morningBriefingEnabled?: boolean;
  morningBriefingTime: string;
  planTomorrowEnabled?: boolean;
  planTomorrowTime?: string;
  sundayResetReminderEnabled?: boolean;
  monthGoalsReminderEnabled?: boolean;
  alarmStyleEnabled?: boolean;
  openWeekDumpCount?: number;
  monthGoalsDone?: number;
  monthGoalsTotal?: number;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const dateKey = getLocalDateKey();
  const deviceId = getOrCreateDeviceId();
  const headers = await getAuthHeaders();

  const payloadRoutines = params.routines.map((r) => {
    const todayLog = params.routineLogs.find((l) => l.routineId === r.id && l.dateKey === dateKey);
    return {
      id: r.id,
      title: r.title,
      timeOfDay: r.timeOfDay,
      repeatIntervalMinutes: r.repeatIntervalMinutes,
      defaultSnoozeMinutes: r.defaultSnoozeMinutes ?? r.repeatIntervalMinutes ?? 15,
      active: r.active,
      doneToday:
        todayLog?.status === 'done' || todayLog?.status === 'missed' || todayLog?.status === 'skipped',
      lastSnoozedAtMs: todayLog?.status === 'snoozed' ? todayLog.respondedAtMs : undefined,
      snoozedUntilMs: todayLog?.status === 'snoozed' ? todayLog.snoozedUntilMs : undefined,
    };
  });

  const permissionGranted =
    typeof Notification !== 'undefined' ? Notification.permission === 'granted' : false;

  try {
    await fetch('/api/push/sync-schedule', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        deviceId,
        notificationPermissionGranted: permissionGranted,
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        ianaTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        morningBriefingEnabled: params.morningBriefingEnabled ?? true,
        morningBriefingTime: params.morningBriefingTime,
        planTomorrowEnabled: params.planTomorrowEnabled ?? true,
        planTomorrowTime: params.planTomorrowTime ?? '21:00',
        sundayResetReminderEnabled: params.sundayResetReminderEnabled ?? true,
        monthGoalsReminderEnabled: params.monthGoalsReminderEnabled ?? true,
        alarmStyleEnabled: params.alarmStyleEnabled ?? true,
        openWeekDumpCount: Math.max(0, Math.round(params.openWeekDumpCount ?? 0)),
        monthGoalsDone: Math.max(0, Math.round(params.monthGoalsDone ?? 0)),
        monthGoalsTotal: Math.max(0, Math.round(params.monthGoalsTotal ?? 0)),
        reminders: params.reminders
          .filter((r) => r.status === 'pending')
          .map((r) => ({
            id: r.id,
            title: r.title,
            dueAtMs: r.dueAtMs,
            triggerAtMs: r.triggerAtMs ?? r.dueAtMs,
            deadlineAtMs: r.deadlineAtMs ?? r.dueAtMs,
            triggerMode: r.triggerMode ?? 'exact',
            notified: Boolean(r.notified),
            snoozedUntilMs: r.snoozedUntilMs,
            status: r.status,
            isVital: r.isVital,
            scope: r.scope ?? 'today',
            todayMode: r.todayMode,
            repeatFrequencyMinutes: r.repeatFrequencyMinutes,
            itemType: r.itemType ?? 'one_off',
            leadDaysBefore: r.leadDaysBefore,
            leadTimesDays: r.leadTimesDays,
            reminderMode: r.reminderMode,
            dueWindowEndMs: r.dueWindowEndMs,
            notes: r.notes,
            isBrainDumpTop3: r.isBrainDumpTop3,
            clientCreatedAtMs: r.clientCreatedAtMs,
          })),
        routines: payloadRoutines,
      }),
    });
  } catch {
    // Silent offline fallback; retried on reconnect
  }
}

export async function sendTestPushRequest(delaySeconds: number = 15): Promise<{
  ok: boolean;
  scheduled: boolean;
  sentCount: number;
  code?: string;
  message?: string;
}> {
  const deviceId = getOrCreateDeviceId();
  const headers = await getAuthHeaders();
  const res = await fetch('/api/push/test', {
    method: 'POST',
    headers,
    body: JSON.stringify({ deviceId, delaySeconds }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    sent?: boolean;
    scheduled?: boolean;
    sentCount?: number;
    code?: string;
    message?: string;
    error?: string;
  };

  if (!res.ok) {
    if (res.status === 410 && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const staleSub = await reg.pushManager?.getSubscription();
        await staleSub?.unsubscribe();
      } catch {
        // Ignore cleanup errors
      }
    }
    return {
      ok: false,
      scheduled: false,
      sentCount: 0,
      code: data.code,
      message: data.error || data.message || 'Could not reach push server.',
    };
  }

  return {
    ok: Boolean(data.sent || data.scheduled || data.ok),
    scheduled: Boolean(data.scheduled),
    sentCount: Number(data.sentCount ?? (data.sent || data.ok ? 1 : 0)),
    code: data.code,
    message: data.message,
  };
}

export async function dismissNotificationsByTag(tag: string): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const list = await reg.getNotifications({ tag });
    for (const n of list) {
      n.close();
    }
  } catch {
    // Ignore unsupported getNotifications environments
  }
}

export async function showSwNotification(options: {
  title: string;
  body: string;
  kind: 'reminder' | 'routine' | 'briefing' | 'alarm' | 'overdue' | 'planner';
  id: string;
  repeatMinutes?: number;
  tag?: string;
  renotify?: boolean;
  vibrate?: number[];
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const actions =
    options.kind === 'routine'
      ? [
          { action: 'done', title: 'Done' },
          { action: 'snooze', title: `Snooze (${options.repeatMinutes ?? 15}m)` },
        ]
      : options.kind === 'reminder' || options.kind === 'alarm' || options.kind === 'overdue'
      ? [
          { action: 'done', title: 'Done' },
          { action: 'snooze', title: 'Snooze' },
        ]
      : [];

  const tag = options.tag || `companion-${options.kind}-${options.id}`;
  const vibrate =
    options.vibrate ?? (options.kind === 'alarm' ? [500, 200, 500, 200, 800] : undefined);
  const needsInteraction =
    options.kind === 'routine' ||
    options.kind === 'reminder' ||
    options.kind === 'alarm' ||
    options.kind === 'overdue';

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      const notifOpts: NotificationOptions & {
        renotify?: boolean;
        vibrate?: number[];
        actions?: Array<{ action: string; title: string }>;
      } = {
        body: options.body,
        icon: '/icon-192.png',
        badge: '/badge-ring.png',
        tag,
        renotify: options.renotify ?? options.kind === 'alarm',
        requireInteraction: needsInteraction,
        data: { kind: options.kind, id: options.id, url: '/?tab=today' },
        actions,
      };
      if (vibrate) {
        notifOpts.vibrate = vibrate;
      }
      await reg.showNotification(options.title, notifOpts);
      return true;
    }
  } catch {
    // Fallback to Notification constructor
  }

  try {
    new Notification(options.title, {
      body: options.body,
      icon: '/icon-192.png',
      badge: '/badge-ring.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}
