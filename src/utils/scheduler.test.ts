import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { FirestoreRest } from '../../server/firestoreRest';
import { createDefaultOwnerState, PushScheduleStore } from '../../server/pushStore';
import { PushDispatcher } from '../../server/pushDispatcher';
import { createApp } from '../../server/createApp';

const SUB = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } };
const OK = { ok: true, stale: false, statusCode: 201 };

/** In-memory stand-in for the parts of the Firestore REST API the server uses. */
function fakeFirestore() {
  const docs = new Map<string, { fields: unknown; updateTime: string }>();
  let version = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') {
      return Response.json({ access_token: 't', expires_in: 3600 });
    }
    if (url.hostname !== 'firestore.googleapis.com') return realFetch(input, init);
    const name = url.pathname.split('/documents/')[1];
    const found = docs.get(name);
    if (init.method === 'DELETE') {
      docs.delete(name);
      return Response.json({});
    }
    if (init.method === 'PATCH') {
      const mustBeNew = url.searchParams.get('currentDocument.exists') === 'false';
      const expected = url.searchParams.get('currentDocument.updateTime');
      if (mustBeNew && found) return Response.json({ error: { status: 'ALREADY_EXISTS' } }, { status: 409 });
      if (expected && found?.updateTime !== expected) {
        return Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 400 });
      }
      docs.set(name, { fields: JSON.parse(String(init.body)).fields, updateTime: `v${++version}` });
      return Response.json({});
    }
    if (!name.includes('/')) {
      const documents = [...docs].filter(([k]) => k.startsWith(`${name}/`)).map(([, v]) => v);
      return Response.json({ documents });
    }
    return found ? Response.json(found) : Response.json({}, { status: 404 });
  }) as typeof fetch;
  return { docs, restore: () => void (globalThis.fetch = realFetch) };
}

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const firestoreStore = () =>
  new PushScheduleStore({
    firestore: new FirestoreRest({ project_id: 'test', client_email: 'a@b.c', private_key: privateKey }),
  });

function owner(nowMs: number) {
  const state = createDefaultOwnerState('dev:scheduler_test_1');
  state.subscription = SUB;
  state.ianaTimeZone = 'UTC';
  state.morningBriefingEnabled = false;
  state.planTomorrowEnabled = false;
  state.reminders = [
    { id: 'r1', title: 'Pray', dueAtMs: nowMs, status: 'pending', isVital: false, reminderMode: 'once' },
  ];
  return state;
}

test('Firestore store: overlapping scheduler calls send each reminder once, and it survives restarts', async () => {
  const fake = fakeFirestore();
  try {
    const now = Date.UTC(2026, 11, 15, 10, 30);
    await firestoreStore().saveOwner(owner(now), now);
    let sends = 0;
    const sender = async () => {
      sends += 1;
      return OK;
    };
    // Two separate server instances at the same moment
    await Promise.all([
      new PushDispatcher(firestoreStore(), sender).dispatchDueNotifications(now),
      new PushDispatcher(firestoreStore(), sender).dispatchDueNotifications(now),
    ]);
    assert.equal(sends, 1);
    // A later replay on a cold instance
    await new PushDispatcher(firestoreStore(), sender).dispatchDueNotifications(now + 60_000);
    assert.equal(sends, 1);
  } finally {
    fake.restore();
  }
});

test('a sync arriving during dispatch does not lose the ledger or the new schedule', async () => {
  const fake = fakeFirestore();
  try {
    const now = Date.UTC(2026, 11, 15, 10, 30);
    const store = firestoreStore();
    await store.saveOwner(owner(now), now);
    let sends = 0;
    await new PushDispatcher(store, async () => {
      sends += 1;
      const fresh = (await firestoreStore().getOwner('dev:scheduler_test_1'))!;
      fresh.openWeekDumpCount = 7;
      await firestoreStore().saveOwner(fresh, now);
      return OK;
    }).dispatchDueNotifications(now);
    const after = (await store.getOwner('dev:scheduler_test_1'))!;
    assert.equal(after.openWeekDumpCount, 7);
    assert.equal(Object.keys(after.deliveryLedger).length, 1);
    assert.equal(sends, 1);
  } finally {
    fake.restore();
  }
});

test('late scheduler runs still deliver within the grace period, but not after it', async () => {
  for (const [lateMinutes, expected] of [[0, 1], [9, 1], [20, 0]]) {
    const store = new PushScheduleStore({ inMemoryOnly: true });
    const slot = Date.UTC(2026, 11, 15, 6, 0);
    const state = owner(slot);
    state.reminders = [];
    state.morningBriefingEnabled = true;
    state.morningBriefingTime = '06:00';
    await store.saveOwner(state, slot);
    const run = await new PushDispatcher(store, async () => OK).dispatchDueNotifications(slot + lateMinutes * 60_000);
    assert.equal(run.sent, expected, `${lateMinutes} minutes late`);
  }
});

test("yesterday's done routine rings again today even if the app stayed closed", async () => {
  const store = new PushScheduleStore({ inMemoryOnly: true });
  const today = Date.UTC(2026, 11, 15, 5, 0);
  const state = owner(today);
  state.reminders = [];
  state.scheduleSyncedAtMs = today - 86_400_000;
  state.routines = [
    { id: 'rt1', title: 'Devotion', timeOfDay: '05:00', repeatIntervalMinutes: 30, active: true, doneToday: true },
  ];
  await store.saveOwner(state, today);
  const run = await new PushDispatcher(store, async () => OK).dispatchDueNotifications(today);
  assert.equal(run.sent, 1);
});

test('the scheduler endpoint stays closed when CRON_SECRET is missing or wrong', async () => {
  const previous = process.env.CRON_SECRET;
  const { app } = createApp({ store: new PushScheduleStore({ inMemoryOnly: true }), sender: async () => OK });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/api/cron/dispatch-reminders`;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(url)).status, 503);
    process.env.CRON_SECRET = 'right';
    assert.equal((await fetch(url, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
});

test('exact under-5-minute before_time reminders fire promptly at dueAtMs without waiting 5 minutes', async () => {
  const store = new PushScheduleStore({ inMemoryOnly: true });
  const createdAt = Date.UTC(2026, 11, 15, 16, 38, 0);
  const dueAt = createdAt + 3 * 60_000; // 16:41
  const state = owner(dueAt);
  state.reminders = [
    {
      id: 'rem_3m',
      title: 'Stretch breaks',
      dueAtMs: dueAt,
      triggerAtMs: dueAt,
      deadlineAtMs: dueAt,
      triggerMode: 'exact',
      status: 'pending',
      isVital: false,
      scope: 'today',
      todayMode: 'before_time',
      repeatFrequencyMinutes: 3,
      reminderMode: 'keep_nudging',
      clientCreatedAtMs: createdAt,
    },
  ];
  await store.saveOwner(state, createdAt);

  const payloads: Array<{ title?: string }> = [];
  const dispatcher = new PushDispatcher(store, async (_sub, payload) => {
    payloads.push({ title: String(payload.title || '') });
    return OK;
  });

  // Before due time: should not fire early
  const early = await dispatcher.dispatchDueNotifications(createdAt + 120_000);
  assert.equal(early.sent, 0);

  // At exact due time (16:41): fires Reminder: Stretch breaks
  const exact = await dispatcher.dispatchDueNotifications(dueAt);
  assert.equal(exact.sent, 1);
  assert.equal(payloads.length, 1);
  assert.match(payloads[0].title || '', /^Reminder: Stretch breaks/);
});

