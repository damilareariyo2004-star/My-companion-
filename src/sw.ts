/// <reference lib="webworker" />

import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);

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
  const tag = payload.tag || `companion-${kind}-${itemId || Date.now()}`;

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
    icon: '/pwa-192x192.png',
    badge: '/badge-ring.png',
    tag,
    renotify: Boolean(payload.renotify),
    requireInteraction: kind === 'routine' || kind === 'reminder' || kind === 'alarm' || kind === 'overdue',
    data: { kind, id: itemId },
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
  const data = (notification.data || {}) as { kind?: string; id?: string };
  notification.close();

  event.waitUntil(
    (async () => {
      try {
        const channel = new BroadcastChannel('companion-sw');
        channel.postMessage({
          type: 'NOTIFICATION_ACTION',
          action,
          kind: data.kind || 'reminder',
          id: data.id || '',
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
          });
          return;
        }
      }

      const query = data.id ? `/?sw_action=${encodeURIComponent(action)}&kind=${encodeURIComponent(data.kind || 'reminder')}&id=${encodeURIComponent(data.id)}` : '/';
      if (self.clients.openWindow) {
        await self.clients.openWindow(query);
      }
    })()
  );
});
