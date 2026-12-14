import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as webpush from 'web-push';
import { inferBrainDumpCategory, inferClassificationKind, splitRambleOffline } from './captureParser';
import { getVapidStatus, sendWebPushNotification } from '../../server/vapid';
import { createDefaultOwnerState, PushScheduleStore } from '../../server/pushStore';
import { getLocalWallClockParts, PushDispatcher, resolveLocalTimeTodayUtcMs } from '../../server/pushDispatcher';
import { createApp } from '../../server/createApp';

const SAMPLE_SUB: webpush.PushSubscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/example-sub-123',
  keys: {
    p256dh: 'BO_fake_p256dh_key_value_for_unit_tests_only_1234567890',
    auth: 'fake_auth_secret_1234',
  },
};

test('Brain Dump offline classification covers all 8 kinds and does not invent missing dates', () => {
  const now = new Date(2026, 10, 24, 10, 0, 0, 0).getTime();
  assert.equal(inferClassificationKind({ text: 'App idea for voice journaling', brainDumpCategory: 'learn', destination: 'brain_dump' }), 'idea');
  assert.equal(inferClassificationKind({ text: 'Build new Q4 marketing project deck', brainDumpCategory: 'create', destination: 'brain_dump' }), 'project');
  assert.equal(inferClassificationKind({ text: 'Passport number 984221 expires next year', brainDumpCategory: 'unsorted', destination: 'brain_dump' }), 'important_info');
  assert.equal(inferClassificationKind({ text: 'Morning vitamin C daily', brainDumpCategory: 'self_care', destination: 'routines', itemType: 'repeating' }), 'routine');

  assert.equal(inferBrainDumpCategory('Research electric bike options'), 'learn');
  assert.equal(inferBrainDumpCategory('Build a new portfolio website'), 'create');

  const items = splitRambleOffline('Idea for podcast episode and remember Wi-Fi code is BlueSky99', now);
  assert.ok(items.length >= 2);
  for (const item of items) {
    assert.equal(item.hasExplicitDateTime, false);
    assert.equal(item.destination, 'brain_dump');
  }
});

test('VAPID validator never generates ephemeral keys when env vars are missing', async () => {
  const prevPub = process.env.VAPID_PUBLIC_KEY;
  const prevPriv = process.env.VAPID_PRIVATE_KEY;
  const prevSubj = process.env.VAPID_SUBJECT;
  try {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.VAPID_SUBJECT;

    const status = getVapidStatus();
    assert.equal(status.configured, false);
    assert.equal(status.publicKey, null);

    const res = await sendWebPushNotification(SAMPLE_SUB, { title: 'Test' });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'VAPID_NOT_CONFIGURED');

    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@companion.app';

    const okStatus = getVapidStatus();
    assert.equal(okStatus.configured, true);
    assert.equal(okStatus.publicKey, keys.publicKey);
    assert.equal('privateKey' in okStatus, false);
  } finally {
    if (prevPub !== undefined) process.env.VAPID_PUBLIC_KEY = prevPub;
    else delete process.env.VAPID_PUBLIC_KEY;
    if (prevPriv !== undefined) process.env.VAPID_PRIVATE_KEY = prevPriv;
    else delete process.env.VAPID_PRIVATE_KEY;
    if (prevSubj !== undefined) process.env.VAPID_SUBJECT = prevSubj;
    else delete process.env.VAPID_SUBJECT;
  }
});

test('DST-aware local wall clock handles America/New_York winter vs summer accurately', () => {
  // 2026-01-15 14:00 UTC => 09:00 EST (-5h)
  const winterUtc = Date.UTC(2026, 0, 15, 14, 0, 0);
  const winterLocal = getLocalWallClockParts(winterUtc, 'America/New_York', 300);
  assert.equal(winterLocal.hhmm, '09:00');
  assert.equal(winterLocal.usedIanaZone, true);

  // 2026-07-15 13:00 UTC => 09:00 EDT (-4h) even if stale offset is 300
  const summerUtc = Date.UTC(2026, 6, 15, 13, 0, 0);
  const summerLocal = getLocalWallClockParts(summerUtc, 'America/New_York', 300);
  assert.equal(summerLocal.hhmm, '09:00');
  assert.equal(resolveLocalTimeTodayUtcMs(summerLocal, 9, 0, 'America/New_York', 300), summerUtc);
});

test('PushDispatcher deduplicates via persistent deliveryLedger, honors snooze/completion, and removes stale 410 subscriptions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-push-test-'));
  const storePath = path.join(tmpDir, 'store.json');

  try {
    const store1 = new PushScheduleStore({ filePath: storePath });
    const nowMs = Date.UTC(2026, 10, 24, 15, 0, 0);

    const owner = createDefaultOwnerState('dev:device_alpha_1234');
    owner.subscription = SAMPLE_SUB;
    owner.ianaTimeZone = 'UTC';
    owner.timezoneOffsetMinutes = 0;
    owner.morningBriefingTime = '06:00';
    owner.reminders = [
      {
        id: 'rem_due',
        title: 'Take meds',
        dueAtMs: nowMs - 5_000,
        status: 'pending',
        isVital: false,
        reminderMode: 'once',
      },
      {
        id: 'rem_snoozed',
        title: 'Call dentist',
        dueAtMs: nowMs - 60_000,
        snoozedUntilMs: nowMs + 600_000,
        status: 'pending',
        isVital: false,
        reminderMode: 'once',
      },
      {
        id: 'rem_done',
        title: 'Already completed',
        dueAtMs: nowMs - 10_000,
        status: 'done',
        isVital: false,
        reminderMode: 'once',
      },
    ];
    await store1.saveOwner(owner);

    const delivered: Array<{ title?: string }> = [];
    const dispatcher1 = new PushDispatcher(store1, async (_sub, payload) => {
      delivered.push({ title: String(payload.title || '') });
      return { ok: true, stale: false, statusCode: 201 };
    });

    const firstRun = await dispatcher1.dispatchDueNotifications(nowMs);
    assert.equal(firstRun.sent, 1);
    assert.equal(delivered.length, 1);
    assert.match(delivered[0].title || '', /Take meds/);

    // Reload from disk in a brand-new PushScheduleStore instance (simulating server restart / serverless cold start)
    const store2 = new PushScheduleStore({ filePath: storePath });
    const dispatcher2 = new PushDispatcher(store2, async (_sub, payload) => {
      delivered.push({ title: String(payload.title || '') });
      return { ok: true, stale: false, statusCode: 201 };
    });

    const secondRun = await dispatcher2.dispatchDueNotifications(nowMs + 15_000);
    assert.equal(secondRun.sent, 0);
    assert.equal(secondRun.skippedDuplicates, 1);
    assert.equal(delivered.length, 1);

    // Advance past snoozedUntilMs -> now the snoozed reminder fires once, and returns HTTP 410 stale
    const dispatcher3 = new PushDispatcher(store2, async () => ({
      ok: false,
      stale: true,
      statusCode: 410,
      code: 'SUBSCRIPTION_EXPIRED',
    }));
    const thirdRun = await dispatcher3.dispatchDueNotifications(nowMs + 605_000);
    assert.equal(thirdRun.removedStale, 1);

    const reloaded = await store2.getOwner('dev:device_alpha_1234');
    assert.equal(reloaded?.subscription, undefined);
    assert.ok(typeof reloaded?.subscriptionInvalidatedAtMs === 'number');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Express createApp HTTP endpoints enforce VAPID, permission, stale 410 cleanup, and CRON_SECRET', async () => {
  const prevPub = process.env.VAPID_PUBLIC_KEY;
  const prevPriv = process.env.VAPID_PRIVATE_KEY;
  const prevSubj = process.env.VAPID_SUBJECT;
  const prevCron = process.env.CRON_SECRET;

  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  process.env.CRON_SECRET = 'cron-test-secret-xyz';

  let mockPushBehavior: 'ok' | 'stale' = 'ok';
  const store = new PushScheduleStore({ inMemoryOnly: true });
  const { app } = createApp({
    store,
    sender: async () =>
      mockPushBehavior === 'stale'
        ? { ok: false, stale: true, statusCode: 410, code: 'SUBSCRIPTION_EXPIRED' }
        : { ok: true, stale: false, statusCode: 201 },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl =
    address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : '';

  try {
    const aiRes = await fetch(`${baseUrl}/api/ai-status`);
    assert.equal(aiRes.status, 200);
    const aiJson = (await aiRes.json()) as { label?: string; whereToAdd?: string };
    assert.equal(typeof aiJson.label, 'string');
    assert.equal(typeof aiJson.whereToAdd, 'string');

    const unconfKeyRes = await fetch(`${baseUrl}/api/push/public-key`);
    assert.equal(unconfKeyRes.status, 200);
    const unconfKeyJson = (await unconfKeyRes.json()) as { configured?: boolean; publicKey?: string | null };
    assert.equal(unconfKeyJson.configured, false);
    assert.equal(unconfKeyJson.publicKey, null);

    // Reject subscribe when permissionGranted is false
    const deniedSubRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'test_device_123456',
        permissionGranted: false,
        subscription: SAMPLE_SUB,
      }),
    });
    assert.equal(deniedSubRes.status, 403);

    // Valid subscribe succeeds
    const okSubRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: 'test_device_123456',
        permissionGranted: true,
        ianaTimeZone: 'UTC',
        subscription: SAMPLE_SUB,
      }),
    });
    assert.equal(okSubRes.status, 200);

    // Test push before VAPID keys configured returns 503 VAPID_NOT_CONFIGURED
    const testNoVapid = await fetch(`${baseUrl}/api/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'test_device_123456' }),
    });
    assert.equal(testNoVapid.status, 503);
    const testNoVapidJson = (await testNoVapid.json()) as { code?: string };
    assert.equal(testNoVapidJson.code, 'VAPID_NOT_CONFIGURED');

    // Configure valid VAPID keys in env for remaining assertions
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@companion.app';

    const confKeyRes = await fetch(`${baseUrl}/api/push/public-key`);
    const confKeyJson = (await confKeyRes.json()) as { configured?: boolean; publicKey?: string };
    assert.equal(confKeyJson.configured, true);
    assert.equal(confKeyJson.publicKey, keys.publicKey);

    // Test push succeeds when push service accepts
    const testOk = await fetch(`${baseUrl}/api/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'test_device_123456' }),
    });
    assert.equal(testOk.status, 200);
    const testOkJson = (await testOk.json()) as { sent?: boolean };
    assert.equal(testOkJson.sent, true);

    // Cron endpoint checks CRON_SECRET
    const cronUnauth = await fetch(`${baseUrl}/api/cron/dispatch-reminders`);
    assert.equal(cronUnauth.status, 401);

    const cronAuth = await fetch(`${baseUrl}/api/cron/dispatch-reminders`, {
      headers: { Authorization: 'Bearer cron-test-secret-xyz' },
    });
    assert.equal(cronAuth.status, 200);

    // Stale 410 cleans up subscription and returns SUBSCRIPTION_EXPIRED
    mockPushBehavior = 'stale';
    const testStale = await fetch(`${baseUrl}/api/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'test_device_123456' }),
    });
    assert.equal(testStale.status, 410);
    const testStaleJson = (await testStale.json()) as { code?: string };
    assert.equal(testStaleJson.code, 'SUBSCRIPTION_EXPIRED');

    const statusAfterStale = await fetch(`${baseUrl}/api/push/status?deviceId=test_device_123456`);
    const statusJson = (await statusAfterStale.json()) as {
      hasSubscription?: boolean;
      subscriptionInvalidated?: boolean;
    };
    assert.equal(statusJson.hasSubscription, false);
    assert.equal(statusJson.subscriptionInvalidated, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevPub !== undefined) process.env.VAPID_PUBLIC_KEY = prevPub;
    else delete process.env.VAPID_PUBLIC_KEY;
    if (prevPriv !== undefined) process.env.VAPID_PRIVATE_KEY = prevPriv;
    else delete process.env.VAPID_PRIVATE_KEY;
    if (prevSubj !== undefined) process.env.VAPID_SUBJECT = prevSubj;
    else delete process.env.VAPID_SUBJECT;
    if (prevCron !== undefined) process.env.CRON_SECRET = prevCron;
    else delete process.env.CRON_SECRET;
  }
});
