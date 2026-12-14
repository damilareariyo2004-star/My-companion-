/// <reference lib="webworker" />

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

const NETWORK_ONLY_ORIGINS = new Set([
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'fcmregistrations.googleapis.com',
  'accounts.google.com',
  'apis.google.com',
]);

// Never cache or interfere with backend /api/* calls, Firebase real-time sync, or Google OAuth
registerRoute(
  ({ url }) =>
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/') ||
    NETWORK_ONLY_ORIGINS.has(url.hostname),
  new NetworkOnly()
);

cleanupOutdatedCaches();
const manifestEntries = self.__WB_MANIFEST || [];
precacheAndRoute(manifestEntries);

// Serve precached SPA shell offline in production builds
const hasPrecachedIndex = manifestEntries.some((entry) => {
  const entryUrl = typeof entry === 'string' ? entry : entry.url;
  return entryUrl === 'index.html' || entryUrl === '/index.html';
});
if (hasPrecachedIndex) {
  try {
    registerRoute(
      new NavigationRoute(createHandlerBoundToURL('/index.html'), {
        denylist: [/^\/api\//, /^\/__\//],
      })
    );
  } catch {
    // Ignore if navigation fallback URL is unavailable in dev mode
  }
}

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'companion-fonts-cache',
  })
);

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

interface PushPayload {
  kind?: string;
  id?: string;
  title?: string;
  body?: string;
  tag?: string;
  url?: string;
  renotify?: boolean;
  vibrate?: number[];
  actions?: Array<{ action: string; title: string }>;
  notification?: {
    title?: string;
    body?: string;
  };
  data?: Record<string, string>;
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload: PushPayload = {};
  try {
    payload = event.data.json() as PushPayload;
  } catch {
    payload = { title: 'Companion', body: event.data.text() };
  }

  const title = payload.title || payload.notification?.title || 'Companion';
  const body = payload.body || payload.notification?.body || 'You have an active reminder.';
  const kind = payload.kind || payload.data?.kind || 'reminder';
  const itemId = payload.id || payload.data?.id || '';
  const targetUrl = payload.url || payload.data?.url || '/?tab=today';
  const tag = payload.tag || itemId || `companion-${kind}-${Date.now()}`;

  const actions =
    payload.actions ??
    (kind === 'routine' || kind === 'reminder' || kind === 'alarm' || kind === 'overdue'
      ? [
          { action: 'done', title: 'Done' },
          { action: 'snooze', title: 'Snooze' },
        ]
      : []);

  const notifOptions: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
    actions?: Array<{ action: string; title: string }>;
  } = {
    body,
    icon: '/icon-192.png',
    badge: '/badge-ring.png',
    tag,
    renotify: payload.renotify ?? true,
    requireInteraction: kind === 'routine' || kind === 'reminder' || kind === 'alarm' || kind === 'overdue',
    data: { kind, id: itemId, url: targetUrl },
    actions,
  };
  if (Array.isArray(payload.vibrate)) {
    notifOptions.vibrate = payload.vibrate;
  }

  event.waitUntil(self.registration.showNotification(title, notifOptions));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const data = (notification.data || {}) as { kind?: string; id?: string; url?: string };
  notification.close();

  const targetUrl = data.url || '/?tab=today';

  event.waitUntil(
    (async () => {
      try {
        const channel = new BroadcastChannel('companion-sw');
        channel.postMessage({
          type: 'NOTIFICATION_ACTION',
          action,
          kind: data.kind || 'reminder',
          id: data.id || '',
          url: targetUrl,
          timestamp: Date.now(),
        });
        channel.close();
      } catch {
        // Ignore BroadcastChannel errors
      }

      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({
            type: 'NOTIFICATION_ACTION',
            action,
            kind: data.kind || 'reminder',
            id: data.id || '',
            url: targetUrl,
          });
          return;
        }
      }

      const separator = targetUrl.includes('?') ? '&' : '?';
      const query = data.id
        ? `${targetUrl}${separator}sw_action=${encodeURIComponent(action)}&kind=${encodeURIComponent(data.kind || 'reminder')}&id=${encodeURIComponent(data.id)}`
        : targetUrl;
      if (self.clients.openWindow) {
        await self.clients.openWindow(query);
      }
    })()
  );
});
