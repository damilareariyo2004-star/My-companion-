import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import type * as webpush from 'web-push';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  getVapidStatus,
  sendWebPushNotification,
  type WebPushSendResult,
} from './vapid.js';
import {
  createDefaultOwnerState,
  PushScheduleStore,
  type ScheduledReminderPayload,
  type ScheduledRoutinePayload,
} from './pushStore.js';
import { PushDispatcher, type PushSenderFn } from './pushDispatcher.js';
import {
  hasExplicitReminderIntent,
  parseDeterministicTime,
  repairSpeechTimeArtifacts,
  resolveIsoInDeviceTimezone,
  type TimeZoneOptions,
} from '../src/utils/timeParser.js';

dotenv.config();

const VALID_DESTINATIONS = new Set(['today', 'week', 'month', 'routines', 'brain_dump']);
const VALID_CLASSIFICATIONS = new Set([
  'task',
  'scheduled_activity',
  'reminder',
  'routine',
  'project',
  'idea',
  'personal_note',
  'important_info',
]);
const VALID_TYPES = new Set(['one_off', 'repeating', 'counted', 'plan_ahead']);
const VALID_RECURRENCES = new Set(['none', 'daily', 'weekly', 'monthly']);
const VALID_MODES = new Set(['once', 'daily_until_done', 'keep_nudging']);
const VALID_DUMP_CATS = new Set([
  'unsorted',
  'top_priority',
  'contact',
  'schedule',
  'learn',
  'create',
  'top3',
  'quick',
  'self_care',
]);

function getFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
      return parsed.projectId ?? '';
    }
  } catch {
    // Ignore missing config in isolated tests
  }
  return '';
}

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public keys');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
  firebaseProjectId: string
): Promise<string | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !firebaseProjectId) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== firebaseProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) return null;
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;

    const certs = await getFirebaseCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const isValid = verifier.verify(cert, Buffer.from(parts[2], 'base64url'));
    return isValid ? payload.sub : null;
  } catch {
    return null;
  }
}

async function resolveOwnerKey(req: Request, firebaseProjectId: string): Promise<string | null> {
  const verifiedUid = await verifyFirebaseBearerToken(req.headers.authorization, firebaseProjectId);
  if (verifiedUid) return `uid:${verifiedUid}`;

  const bodyDeviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
  const queryDeviceId = typeof req.query?.deviceId === 'string' ? req.query.deviceId.trim() : '';
  const deviceId = bodyDeviceId || queryDeviceId;
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(deviceId)) {
    return `dev:${deviceId}`;
  }
  return null;
}

function inferClassificationFallback(destination: string, itemType: string, category?: string): string {
  if (destination === 'routines' || itemType === 'repeating') return 'routine';
  if (category === 'learn') return 'idea';
  if (category === 'create') return 'project';
  if (category === 'schedule') return 'scheduled_activity';
  if (destination === 'month') return 'project';
  if (destination === 'brain_dump') return 'personal_note';
  return 'task';
}

interface RawCandidateShape {
  destination?: string;
  classification?: string;
  brainDumpCategory?: string;
  title?: string;
  todayMode?: string;
  repeatFrequencyMinutes?: number;
  itemType?: string;
  targetCount?: number;
  recurrence?: string;
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode?: string;
  routineTimeOfDay?: string;
  routineIntervalMinutes?: number;
  hasExplicitDateTime?: boolean;
  needsTimeClarification?: boolean;
  triggerAtMs?: number;
  deadlineAtMs?: number;
  triggerMode?: string;
  dueAtIso?: string;
  isVital?: boolean;
  notes?: string;
  explanation?: string;
  uncertainReason?: string;
}

const CANDIDATE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    destination: {
      type: Type.STRING,
      enum: ['today', 'week', 'month', 'routines', 'brain_dump'],
    },
    classification: {
      type: Type.STRING,
      enum: [
        'task',
        'scheduled_activity',
        'reminder',
        'routine',
        'project',
        'idea',
        'personal_note',
        'important_info',
      ],
    },
    brainDumpCategory: {
      type: Type.STRING,
      enum: [
        'unsorted',
        'top_priority',
        'contact',
        'schedule',
        'learn',
        'create',
        'top3',
        'quick',
        'self_care',
      ],
    },
    title: { type: Type.STRING },
    todayMode: {
      type: Type.STRING,
      enum: ['anytime', 'before_time'],
    },
    repeatFrequencyMinutes: { type: Type.INTEGER },
    itemType: {
      type: Type.STRING,
      enum: ['one_off', 'repeating', 'counted', 'plan_ahead'],
    },
    targetCount: { type: Type.INTEGER },
    recurrence: {
      type: Type.STRING,
      enum: ['none', 'daily', 'weekly', 'monthly'],
    },
    leadDaysBefore: { type: Type.INTEGER },
    leadTimesDays: {
      type: Type.ARRAY,
      items: { type: Type.INTEGER },
    },
    reminderMode: {
      type: Type.STRING,
      enum: ['once', 'daily_until_done', 'keep_nudging'],
    },
    routineTimeOfDay: { type: Type.STRING },
    routineIntervalMinutes: { type: Type.INTEGER },
    hasExplicitDateTime: { type: Type.BOOLEAN },
    dueAtIso: { type: Type.STRING },
    isVital: { type: Type.BOOLEAN },
    notes: { type: Type.STRING },
    explanation: { type: Type.STRING },
    uncertainReason: { type: Type.STRING },
  },
  required: [
    'destination',
    'classification',
    'title',
    'itemType',
    'recurrence',
    'reminderMode',
    'hasExplicitDateTime',
    'dueAtIso',
    'isVital',
    'explanation',
  ],
};

function normalizeCandidateItem(
  it: RawCandidateShape,
  opts: {
    prefix: string;
    nowMs: number;
    idx: number;
    defaultDestination: string;
    explicitFreqMin?: number;
    explicitRelMin?: number;
    deterministicDueAtMs?: number | null;
    deterministicHasDeadline?: boolean;
    tz?: TimeZoneOptions;
    defaultReminderMode?: string;
    defaultExplanation?: string;
  }
) {
  const parsedDue = resolveIsoInDeviceTimezone(it.dueAtIso, opts.tz);
  let dueAtMs = parsedDue !== null ? parsedDue : opts.nowMs + 3_600_000;
  if (
    typeof opts.deterministicDueAtMs === 'number' &&
    Number.isFinite(opts.deterministicDueAtMs)
  ) {
    dueAtMs = opts.deterministicDueAtMs;
  } else if (
    opts.idx === 0 &&
    opts.explicitRelMin !== undefined &&
    Math.abs(dueAtMs - (opts.nowMs + opts.explicitRelMin * 60_000)) > 120_000
  ) {
    dueAtMs = opts.nowMs + opts.explicitRelMin * 60_000;
  }

  let destination = VALID_DESTINATIONS.has(it.destination ?? '')
    ? it.destination!
    : opts.defaultDestination;
  const itemType = VALID_TYPES.has(it.itemType ?? '')
    ? it.itemType!
    : destination === 'routines'
    ? 'repeating'
    : 'one_off';
  const recurrence = VALID_RECURRENCES.has(it.recurrence ?? '')
    ? it.recurrence!
    : destination === 'routines'
    ? 'daily'
    : 'none';
  const reminderMode = VALID_MODES.has(it.reminderMode ?? '')
    ? it.reminderMode!
    : opts.defaultReminderMode || 'once';
  let brainDumpCategory =
    destination === 'brain_dump'
      ? VALID_DUMP_CATS.has(it.brainDumpCategory ?? '')
        ? it.brainDumpCategory!
        : 'unsorted'
      : undefined;
  let classification = VALID_CLASSIFICATIONS.has(it.classification ?? '')
    ? it.classification!
    : inferClassificationFallback(destination, itemType, brainDumpCategory);

  const detTimed =
    typeof opts.deterministicDueAtMs === 'number' &&
    Number.isFinite(opts.deterministicDueAtMs);

  const hasExplicitDateTime = detTimed
    ? true
    : typeof it.hasExplicitDateTime === 'boolean'
    ? it.hasExplicitDateTime
    : destination === 'today' && it.todayMode === 'before_time';

  if (detTimed && destination === 'brain_dump') {
    destination = 'today';
    brainDumpCategory = undefined;
    if (classification === 'personal_note') classification = 'reminder';
  }

  const todayMode =
    destination === 'today'
      ? it.todayMode === 'before_time' || detTimed
        ? 'before_time'
        : 'anytime'
      : undefined;

  const aiFreq =
    typeof it.repeatFrequencyMinutes === 'number' && Number.isFinite(it.repeatFrequencyMinutes)
      ? Math.min(1440, Math.max(1, Math.round(it.repeatFrequencyMinutes)))
      : undefined;

  const repeatFrequencyMinutes =
    todayMode === 'before_time'
      ? opts.explicitFreqMin ??
        (opts.explicitRelMin !== undefined && (aiFreq === undefined || aiFreq === 30)
          ? opts.explicitRelMin
          : aiFreq ?? 30)
      : undefined;

  const triggerMode =
    typeof it.triggerMode === 'string' && (it.triggerMode === 'exact' || it.triggerMode === 'advance')
      ? it.triggerMode
      : opts.deterministicHasDeadline
      ? 'advance'
      : 'exact';

  const routineTimeOfDay =
    destination === 'routines' || classification === 'routine'
      ? typeof it.routineTimeOfDay === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(it.routineTimeOfDay.trim())
        ? it.routineTimeOfDay.trim()
        : '09:00'
      : undefined;

  const routineIntervalMinutes =
    destination === 'routines' || classification === 'routine'
      ? typeof it.routineIntervalMinutes === 'number' && Number.isFinite(it.routineIntervalMinutes)
        ? Math.min(1440, Math.max(5, Math.round(it.routineIntervalMinutes)))
        : 15
      : undefined;

  const targetCount =
    itemType === 'counted' && typeof it.targetCount === 'number' && Number.isFinite(it.targetCount)
      ? Math.min(200, Math.max(2, Math.round(it.targetCount)))
      : undefined;
  const leadDaysBefore =
    itemType === 'plan_ahead'
      ? Math.min(30, Math.max(1, Math.round(Number(it.leadDaysBefore ?? 5))))
      : undefined;
  const leadTimesDays =
    itemType === 'plan_ahead'
      ? Array.isArray(it.leadTimesDays) && it.leadTimesDays.length > 0
        ? Array.from(
            new Set(
              it.leadTimesDays
                .filter((d) => typeof d === 'number' && Number.isFinite(d))
                .map((d) => Math.min(90, Math.max(0, Math.round(d))))
            )
          )
            .sort((a, b) => b - a)
            .slice(0, 7)
        : [leadDaysBefore ?? 5, 2, 0]
      : undefined;

  return {
    tempId: `${opts.prefix}_${opts.nowMs}_${opts.idx}`,
    destination,
    classification,
    brainDumpCategory,
    title: String(it.title || '').trim().slice(0, 200),
    todayMode,
    repeatFrequencyMinutes,
    itemType,
    targetCount,
    recurrence,
    leadDaysBefore,
    leadTimesDays,
    reminderMode,
    routineTimeOfDay,
    routineIntervalMinutes,
    hasExplicitDateTime,
    needsTimeClarification: Boolean(it.needsTimeClarification),
    dueAtMs,
    dueAtIso: new Date(dueAtMs).toISOString(),
    triggerAtMs: typeof it.triggerAtMs === 'number' ? it.triggerAtMs : dueAtMs,
    deadlineAtMs: typeof it.deadlineAtMs === 'number' ? it.deadlineAtMs : dueAtMs,
    triggerMode,
    isVital: Boolean(it.isVital),
    notes: typeof it.notes === 'string' && it.notes.trim() ? it.notes.trim().slice(0, 300) : undefined,
    explanation: (it.explanation || opts.defaultExplanation || 'Organized by Grow AI').slice(0, 140),
    uncertainReason:
      typeof it.uncertainReason === 'string' && it.uncertainReason.trim()
        ? it.uncertainReason.trim().slice(0, 180)
        : undefined,
    selected: true,
  };
}

export interface CreateAppOptions {
  store?: PushScheduleStore;
  sender?: PushSenderFn;
}

export function createApp(options?: CreateAppOptions) {
  const firebaseProjectId = getFirebaseProjectId();
  const store = options?.store ?? new PushScheduleStore();
  const sender = options?.sender ?? sendWebPushNotification;
  const dispatcher = new PushDispatcher(store, sender);

  const app = express();
  app.use((_req: Request, res: Response, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: '12mb' }));

  // Express 4 does not catch async errors; report storage problems instead of hanging.
  const safe =
    (handler: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
      try {
        await handler(req, res);
      } catch (err: unknown) {
        console.error('Push request failed', err instanceof Error ? err.message : err);
        res.status(503).json({ ok: false, code: 'STORAGE_ERROR', error: 'Reminder storage is unavailable. Try again shortly.' });
      }
    };

  // /tmp on Vercel is wiped between runs, so never pretend a schedule was saved there.
  const storageReady = (res: Response): boolean => {
    if (store.getStorageInfo().storageMode !== 'ephemeral_tmp') return true;
    res.status(503).json({ ok: false, code: 'STORAGE_NOT_CONFIGURED', error: 'Reminder storage is not configured on the server.' });
    return false;
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    const vapid = getVapidStatus();
    const storage = store.getStorageInfo();
    res.json({
      ok: true,
      vapidConfigured: vapid.configured,
      storageMode: storage.storageMode,
      persistentCloudStore: storage.persistentCloudStore,
      schedulerSecretConfigured: Boolean((process.env.CRON_SECRET || '').trim()),
    });
  });

  app.get('/api/ai-status', (_req: Request, res: Response) => {
    const key = process.env.GEMINI_API_KEY;
    const connected = Boolean(key && key.trim().length > 10 && key !== 'MY_GEMINI_API_KEY');
    res.json({
      connected,
      label: connected ? 'Connected' : 'Not connected',
      whereToAdd: 'AI Studio Settings → Secrets (or .env / Vercel Env Vars)',
      model: 'gemini-4-hydrogen',
      secretName: 'GEMINI_API_KEY',
      setupHint: connected
        ? 'Grow AI capture, photo OCR, conversation, and voice are active.'
        : 'Add GEMINI_API_KEY in AI Studio Settings → Secrets (or in your local .env file) to enable Grow AI.',
    });
  });

  const handlePublicKey = (_req: Request, res: Response) => {
    const vapid = getVapidStatus();
    const storage = store.getStorageInfo();
    res.json({
      configured: vapid.configured,
      publicKey: vapid.publicKey,
      fcmConfigured: vapid.fcmConfigured,
      subjectConfigured: vapid.subjectConfigured,
      storageMode: storage.storageMode,
      persistentCloudStore: storage.persistentCloudStore,
      message: vapid.configured
        ? 'Background Web Push is ready.'
        : vapid.error || 'VAPID keys are not configured on the server.',
    });
  };

  app.get('/api/push/public-key', handlePublicKey);
  app.get('/api/push/vapid-public-key', handlePublicKey);

  app.get('/api/push/status', safe(async (req: Request, res: Response) => {
    const vapid = getVapidStatus();
    const storage = store.getStorageInfo();
    const ownerKey = await resolveOwnerKey(req, firebaseProjectId);
    const ownerState = ownerKey ? await store.getOwner(ownerKey) : null;

    res.json({
      configured: vapid.configured,
      fcmConfigured: vapid.fcmConfigured,
      subjectConfigured: vapid.subjectConfigured,
      storageMode: storage.storageMode,
      persistentCloudStore: storage.persistentCloudStore,
      hasSubscription: Boolean(ownerState?.subscription),
      hasFcmToken: Boolean(ownerState?.fcmToken),
      permissionGranted: ownerState ? ownerState.notificationPermissionGranted !== false : false,
      scheduledReminders: ownerState?.reminders.length ?? 0,
      scheduledRoutines: ownerState?.routines.length ?? 0,
      subscriptionInvalidated: Boolean(ownerState?.subscriptionInvalidatedAtMs && !ownerState?.subscription),
      message: !vapid.configured
        ? 'Server push keys (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured.'
        : ownerState?.subscription
        ? 'Device is registered for background push alerts.'
        : ownerState?.subscriptionInvalidatedAtMs
        ? 'Previous push subscription expired — tap Turn on phone reminders to re-register.'
        : 'Turn on phone reminders to register this device for background push.',
    });
  }));

  app.post('/api/push/subscribe', safe(async (req: Request, res: Response) => {
    if (!storageReady(res)) return;
    const ownerKey = await resolveOwnerKey(req, firebaseProjectId);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    if (req.body?.permissionGranted === false) {
      res.status(403).json({
        code: 'PERMISSION_NOT_GRANTED',
        error: 'Notification permission must be granted before subscribing.',
      });
      return;
    }

    const subscription = req.body?.subscription as webpush.PushSubscription | undefined;
    if (
      !subscription ||
      typeof subscription.endpoint !== 'string' ||
      !subscription.endpoint.startsWith('https://') ||
      !subscription.keys?.p256dh ||
      !subscription.keys?.auth
    ) {
      res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
      return;
    }

    const existing = (await store.getOwner(ownerKey)) ?? createDefaultOwnerState(ownerKey);
    existing.subscription = subscription;
    existing.notificationPermissionGranted = true;
    existing.subscriptionInvalidatedAtMs = undefined;
    if (typeof req.body?.fcmToken === 'string' && req.body.fcmToken.trim()) {
      existing.fcmToken = req.body.fcmToken.trim().slice(0, 512);
    }
    if (typeof req.body?.ianaTimeZone === 'string' && req.body.ianaTimeZone.trim()) {
      existing.ianaTimeZone = req.body.ianaTimeZone.trim().slice(0, 80);
    }
    if (typeof req.body?.timezoneOffsetMinutes === 'number' && Number.isFinite(req.body.timezoneOffsetMinutes)) {
      existing.timezoneOffsetMinutes = req.body.timezoneOffsetMinutes;
    }

    await store.saveOwner(existing);
    // One phone must not be registered twice (e.g. before and after signing in), or it gets every alert twice.
    for (const other of await store.listOwners()) {
      if (other.ownerKey !== ownerKey && other.subscription?.endpoint === subscription.endpoint) {
        await store.removeSubscription(other.ownerKey);
      }
    }
    const vapid = getVapidStatus();
    const storage = store.getStorageInfo();
    res.json({
      ok: true,
      configured: vapid.configured,
      storageMode: storage.storageMode,
      persistentCloudStore: storage.persistentCloudStore,
    });
  }));

  app.post('/api/push/unsubscribe', safe(async (req: Request, res: Response) => {
    const ownerKey = await resolveOwnerKey(req, firebaseProjectId);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }
    await store.removeSubscription(ownerKey);
    res.json({ ok: true });
  }));

  app.post('/api/push/sync-schedule', safe(async (req: Request, res: Response) => {
    if (!storageReady(res)) return;
    const ownerKey = await resolveOwnerKey(req, firebaseProjectId);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    const timezoneOffsetMinutes = Number(req.body?.timezoneOffsetMinutes ?? 0);
    const ianaTimeZone =
      typeof req.body?.ianaTimeZone === 'string' && req.body.ianaTimeZone.trim()
        ? req.body.ianaTimeZone.trim().slice(0, 80)
        : undefined;
    const morningBriefingTime =
      typeof req.body?.morningBriefingTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.morningBriefingTime)
        ? req.body.morningBriefingTime
        : '06:00';
    const planTomorrowTime =
      typeof req.body?.planTomorrowTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.planTomorrowTime)
        ? req.body.planTomorrowTime
        : '21:00';
    const morningBriefingEnabled = req.body?.morningBriefingEnabled !== false;
    const planTomorrowEnabled = req.body?.planTomorrowEnabled !== false;
    const sundayResetReminderEnabled = req.body?.sundayResetReminderEnabled !== false;
    const monthGoalsReminderEnabled = req.body?.monthGoalsReminderEnabled !== false;
    const alarmStyleEnabled = req.body?.alarmStyleEnabled !== false;
    const openWeekDumpCount = Math.max(0, Math.round(Number(req.body?.openWeekDumpCount ?? 0) || 0));
    const monthGoalsDone = Math.max(0, Math.round(Number(req.body?.monthGoalsDone ?? 0) || 0));
    const monthGoalsTotal = Math.max(0, Math.round(Number(req.body?.monthGoalsTotal ?? 0) || 0));

    const reminders = (
      Array.isArray(req.body?.reminders) ? req.body.reminders.slice(0, 100) : []
    ) as ScheduledReminderPayload[];
    const routines = (
      Array.isArray(req.body?.routines) ? req.body.routines.slice(0, 50) : []
    ) as ScheduledRoutinePayload[];

    const existing = (await store.getOwner(ownerKey)) ?? createDefaultOwnerState(ownerKey);
    existing.timezoneOffsetMinutes = Number.isFinite(timezoneOffsetMinutes) ? timezoneOffsetMinutes : 0;
    if (ianaTimeZone) existing.ianaTimeZone = ianaTimeZone;
    if (typeof req.body?.notificationPermissionGranted === 'boolean') {
      existing.notificationPermissionGranted = req.body.notificationPermissionGranted;
    }
    existing.morningBriefingEnabled = morningBriefingEnabled;
    existing.morningBriefingTime = morningBriefingTime;
    existing.planTomorrowEnabled = planTomorrowEnabled;
    existing.planTomorrowTime = planTomorrowTime;
    existing.sundayResetReminderEnabled = sundayResetReminderEnabled;
    existing.monthGoalsReminderEnabled = monthGoalsReminderEnabled;
    existing.alarmStyleEnabled = alarmStyleEnabled;
    existing.openWeekDumpCount = openWeekDumpCount;
    existing.monthGoalsDone = monthGoalsDone;
    existing.monthGoalsTotal = monthGoalsTotal;
    existing.reminders = reminders;
    existing.routines = routines;
    existing.scheduleSyncedAtMs = Date.now();

    await store.saveOwner(existing);

    res.json({
      ok: true,
      scheduledReminders: reminders.length,
      scheduledRoutines: routines.length,
    });
  }));

  app.post('/api/push/test', safe(async (req: Request, res: Response) => {
    const ownerKey = await resolveOwnerKey(req, firebaseProjectId);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    const vapid = getVapidStatus();
    if (!vapid.configured) {
      res.status(503).json({
        ok: false,
        code: 'VAPID_NOT_CONFIGURED',
        error: 'Push server keys (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY) are not configured yet.',
      });
      return;
    }

    const state = await store.getOwner(ownerKey);
    if (!state?.subscription) {
      res.status(404).json({
        ok: false,
        code: state?.subscriptionInvalidatedAtMs ? 'SUBSCRIPTION_EXPIRED' : 'NO_SUBSCRIPTION',
        error: state?.subscriptionInvalidatedAtMs
          ? 'Previous push subscription expired. Tap Turn on phone reminders to re-enable.'
          : 'No active background push subscription registered for this device yet.',
      });
      return;
    }

    if (state.notificationPermissionGranted === false) {
      res.status(403).json({
        ok: false,
        code: 'PERMISSION_NOT_GRANTED',
        error: 'Notification permission is not granted on this device.',
      });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 140) : 'Companion Test Alert';
    const body =
      typeof req.body?.body === 'string'
        ? req.body.body.slice(0, 280)
        : 'Background notifications are active on this device.';
    const kind = req.body?.kind === 'routine' ? 'routine' : 'briefing';

    const result: WebPushSendResult = await sender(state.subscription, {
      kind,
      id: typeof req.body?.id === 'string' ? req.body.id : 'test',
      title,
      body,
      tag: `companion-test-${Date.now()}`,
      actions:
        kind === 'routine'
          ? [
              { action: 'done', title: 'Done' },
              { action: 'snooze', title: 'Snooze' },
            ]
          : undefined,
    });

    if (result.stale) {
      await store.removeSubscription(ownerKey);
      res.status(410).json({
        ok: false,
        code: 'SUBSCRIPTION_EXPIRED',
        error: 'Push subscription expired or was revoked. Tap Turn on phone reminders to re-enable.',
      });
      return;
    }

    if (!result.ok) {
      res.status(502).json({
        ok: false,
        code: result.code || 'PUSH_SEND_FAILED',
        error: result.message || 'Push service rejected subscription.',
      });
      return;
    }

    res.json({
      ok: true,
      sent: true,
      sentCount: 1,
      message: 'Test background push sent! Check your notifications.',
    });
  }));

  // Called every minute by an outside scheduler. Without a secret it stays closed.
  // Replaying a request is harmless: each notification can only be claimed once.
  const handleCronDispatch = safe(async (req: Request, res: Response) => {
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    if (!cronSecret) {
      res.status(503).json({ ok: false, error: 'CRON_SECRET is not configured on the server.' });
      return;
    }
    const expected = Buffer.from(`Bearer ${cronSecret}`);
    const given = Buffer.from((req.headers.authorization || '').trim());
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      res.status(401).json({ ok: false, error: 'Unauthorized cron request.' });
      return;
    }
    if (!storageReady(res)) return;

    res.setHeader('Cache-Control', 'no-store');
    const summary = await dispatcher.dispatchDueNotifications();
    res.json({
      ok: !summary.skippedUnconfigured,
      ...summary,
    });
  });

  app.get('/api/cron/dispatch-reminders', handleCronDispatch);
  app.post('/api/cron/dispatch-reminders', handleCronDispatch);

  // --- Gemini High-Thinking Natural Language Reminder Parser ---
  app.post('/api/parse-capture', async (req: Request, res: Response) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();
    const localTimeString = typeof req.body?.localTimeString === 'string' ? req.body.localTimeString : nowIso;
    const timezoneOffsetMinutes = Number(req.body?.timezoneOffsetMinutes ?? 0);

    if (!text || text.length > 500) {
      res.status(400).json({ error: 'Capture text must be between 1 and 500 characters.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          `Current UTC time: ${nowIso}`,
          `User local time: ${localTimeString} (UTC offset minutes: ${timezoneOffsetMinutes})`,
          `User capture: "${text}"`,
        ].join('\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
          systemInstruction:
            'You are Companion, a personal reminder parser. Extract the concise, clear task title and the exact target reminder timestamp in ISO-8601 format (with the user timezone offset or Z) relative to the user local time provided. Determine if the task sounds vital/high-priority (isVital). Never invent unrelated tasks. If no specific time is implied, default to 1 hour from now or 9:00 AM tomorrow if it sounds like a next-day chore.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              dueAtIso: { type: Type.STRING },
              isVital: { type: Type.BOOLEAN },
              explanation: { type: Type.STRING },
            },
            required: ['title', 'dueAtIso', 'isVital', 'explanation'],
          },
        },
      });

      const rawJson = (response.text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({ error: 'Empty response from Gemini.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        title?: string;
        dueAtIso?: string;
        isVital?: boolean;
        explanation?: string;
      };

      const dueAtMs = Date.parse(parsed.dueAtIso ?? '');
      if (!parsed.title || Number.isNaN(dueAtMs)) {
        res.status(502).json({ error: 'Could not interpret timestamp from Gemini response.' });
        return;
      }

      res.json({
        title: parsed.title.trim().slice(0, 200),
        dueAtMs,
        dueAtIso: new Date(dueAtMs).toISOString(),
        isVital: Boolean(parsed.isVital),
        explanation: (parsed.explanation ?? 'Interpreted by Gemini').slice(0, 140),
        source: 'gemini',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Gemini request failed';
      res.status(502).json({ error: message });
    }
  });

  // --- Gemini Audio Transcription ---
  let preferredTranscribeModel: 'gemini-3.5-transcribe' | 'gemini-4-hydrogen' = 'gemini-3.5-transcribe';
  let preferredTranscribeApiVersion: 'v1beta' | undefined = 'v1beta';

  app.post('/api/transcribe-audio', async (req: Request, res: Response) => {
    const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');

    if (!cleanBase64 || cleanBase64.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Audio recording payload is empty or too large.' });
      return;
    }

    const baseMime = rawMime.split(';')[0].trim().toLowerCase();
    const normalizedMime =
      baseMime === 'audio/x-m4a' || baseMime === 'video/mp4'
        ? 'audio/mp4'
        : baseMime === 'video/webm'
        ? 'audio/webm'
        : baseMime;
    const mimeType = /^audio\/(webm|mp4|ogg|wav|mpeg|mp3|aac|flac|x-wav)$/i.test(normalizedMime)
      ? normalizedMime === 'audio/x-wav'
        ? 'audio/wav'
        : normalizedMime
      : 'audio/webm';

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    const candidates: Array<{
      model: 'gemini-3.5-transcribe' | 'gemini-4-hydrogen';
      apiVersion?: 'v1beta';
    }> =
      preferredTranscribeModel === 'gemini-4-hydrogen'
        ? [{ model: 'gemini-4-hydrogen' }]
        : [
            { model: 'gemini-3.5-transcribe', apiVersion: preferredTranscribeApiVersion },
            { model: 'gemini-4-hydrogen' },
          ];

    let lastErrMessage = 'Transcription failed';
    let lastStatus = 502;

    for (const candidate of candidates) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          ...(candidate.apiVersion ? { apiVersion: candidate.apiVersion } : {}),
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Transcribe this spoken voice note accurately into clean, natural English text. Preserve amounts, numbers, names, and time expressions. If there is only silence or background noise with no spoken words, return exactly "[silence]". Otherwise return only the transcript text.',
                },
                {
                  inlineData: {
                    mimeType,
                    data: cleanBase64,
                  },
                },
              ],
            },
          ],
        });

        preferredTranscribeModel = candidate.model;
        preferredTranscribeApiVersion = candidate.apiVersion;

        const rawOut = (response.text ?? '').trim();
        if (!rawOut || /^\[silence\]$/i.test(rawOut)) {
          res.json({ transcript: '', empty: true });
          return;
        }

        res.json({ transcript: rawOut.slice(0, 4000), model: candidate.model });
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Transcription failed';
        lastErrMessage = msg;
        if (msg.includes('404') || msg.includes('NOT_FOUND')) {
          preferredTranscribeModel = 'gemini-4-hydrogen';
          preferredTranscribeApiVersion = undefined;
          continue;
        }
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota')) {
          lastStatus = 429;
          break;
        }
        lastStatus = 502;
        break;
      }
    }

    res.status(lastStatus).json({
      error:
        lastStatus === 429
          ? 'Daily Gemini voice limit reached — using on-device speech or typing instead.'
          : lastErrMessage,
      quotaExceeded: lastStatus === 429,
    });
  });

  // --- Dot AI Interpreter (multi-item splitter + 8-kind classifier + privacy guard) ---
  app.post('/api/dot-interpret', async (req: Request, res: Response) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const isGratitude = req.body?.isGratitude === true;
    const allowGratitude = req.body?.allowGratitude === true;
    if (isGratitude && !allowGratitude) {
      res.status(403).json({ error: 'Gratitude entries are private and excluded from AI.' });
      return;
    }

    const rawUserName = typeof req.body?.userName === 'string' ? req.body.userName.trim() : '';
    const userName = rawUserName.split(/\s+/)[0]?.slice(0, 40) || 'the user';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();
    const localTimeString = typeof req.body?.localTimeString === 'string' ? req.body.localTimeString : nowIso;
    const timezoneOffsetMinutes = Number(req.body?.timezoneOffsetMinutes ?? 0);
    const ianaTimeZone =
      typeof req.body?.ianaTimeZone === 'string' && req.body.ianaTimeZone.trim()
        ? req.body.ianaTimeZone.trim().slice(0, 80)
        : undefined;
    const tz: TimeZoneOptions = {
      timezoneOffsetMinutes: Number.isFinite(timezoneOffsetMinutes) ? timezoneOffsetMinutes : 0,
      ianaTimeZone,
    };

    if (!text || text.length > 2000) {
      res.status(400).json({ error: 'Capture text must be between 1 and 2000 characters.' });
      return;
    }

    const repairedPre = repairSpeechTimeArtifacts(text).text || text;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const dotCorePersona = `You are Grow AI, ${userName}'s intelligent personal assistant. Turn spoken dictation or messy Brain Dump thoughts into accurate, preserved English items with clear classifications and destinations. Fix obvious speech-to-text typos using context, keep wording concise, and NEVER invent missing dates or deadlines.`;

      const runInterpret = () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            `Current UTC time: ${nowIso}`,
            `User local time: ${localTimeString} (IANA: ${ianaTimeZone || 'unknown'}, UTC offset minutes: ${timezoneOffsetMinutes})`,
            `Raw user dictation or note: "${text}"`,
            repairedPre !== text ? `Pre-cleaned time wording hint: "${repairedPre}"` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction: [
              dotCorePersona,
              '',
              'OUTPUT REQUIREMENTS:',
              '1. cleanedTranscript: Rewrite into clear natural English keeping the final intent, fixing obvious speech-to-text errors (e.g. "three minute tired ahead" -> "in 3 minutes"), and dropping speech fillers/stutters. Use AI for wording only; NEVER fabricate facts or dates the user did not express.',
              '2. dotNote: Warm 1-line summary note.',
              '3. clarificationQuestion & suggestedOptions: Leave empty unless a time/date/quantity is genuinely ambiguous or a reminder has no time specified.',
              '4. items (1 to 8 independent items): Split compound captures into clean separate items.',
              '5. classification (choose exact best match): "task", "scheduled_activity", "reminder", "routine", "project", "idea", "personal_note", or "important_info". If the user explicitly asked to set a reminder ("remind me", "set a reminder"), NEVER classify it as "personal_note" — always use "reminder".',
              '6. destination: Use "today", "week", "month", "routines" (for recurring daily habits/routines with routineTimeOfDay HH:MM and routineIntervalMinutes), or "brain_dump" (with best brainDumpCategory: unsorted, top_priority, top3, contact, schedule, learn, create, quick, self_care). Keep reminders on "today" unless they belong to "week" or "month".',
              '7. NEVER INVENT DATES: Set hasExplicitDateTime=true ONLY when the user gave an explicit date, clock time, day ("Friday", "tomorrow"), or relative offset ("in 3 min", "3 minutes ahead"). If a reminder has no date/time, set hasExplicitDateTime=false, todayMode="anytime", and ask when to remind them in clarificationQuestion. If a non-reminder note has no date/time, set hasExplicitDateTime=false and keep destination="brain_dump".',
              '8. If an interpretation or timing is uncertain, explain briefly in uncertainReason so the user confirms before saving.',
            ].join('\n'),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                cleanedTranscript: { type: Type.STRING },
                dotNote: { type: Type.STRING },
                clarificationQuestion: { type: Type.STRING },
                suggestedOptions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                items: {
                  type: Type.ARRAY,
                  items: CANDIDATE_ITEM_SCHEMA,
                },
              },
              required: ['cleanedTranscript', 'dotNote', 'items'],
            },
          },
        });

      let response;
      try {
        response = await runInterpret();
      } catch {
        await new Promise((r) => setTimeout(r, 450));
        response = await runInterpret();
      }

      const rawJson = (response.text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({ error: 'Empty response from Grow AI.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        cleanedTranscript?: string;
        dotNote?: string;
        clarificationQuestion?: string;
        suggestedOptions?: string[];
        items?: RawCandidateShape[];
      };

      const wordNums: Record<string, number> = {
        a: 1,
        an: 1,
        one: 1,
        two: 2,
        three: 3,
        four: 4,
        five: 5,
        six: 6,
        seven: 7,
        eight: 8,
        nine: 9,
        ten: 10,
        twelve: 12,
        fifteen: 15,
        twenty: 20,
        thirty: 30,
        forty: 40,
        'forty-five': 45,
      };
      const numPattern =
        '\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|forty-five';
      const parseQty = (tok: string): number | null => {
        const lowerTok = tok.trim().toLowerCase();
        if (/^\d+$/.test(lowerTok)) return parseInt(lowerTok, 10);
        return wordNums[lowerTok] ?? null;
      };

      const rawAiCleaned =
        typeof parsed.cleanedTranscript === 'string' && parsed.cleanedTranscript.trim()
          ? parsed.cleanedTranscript.trim().slice(0, 500)
          : repairedPre.slice(0, 500);
      const cleanedTranscriptText = (repairSpeechTimeArtifacts(rawAiCleaned).text || rawAiCleaned).slice(0, 500);

      const freqSourceText = `${cleanedTranscriptText} ${repairedPre}`;
      const explicitFreqMatch = freqSourceText.match(
        new RegExp(`\\bevery\\s+(${numPattern})\\s*(min(?:ute)?s?|hrs?|hours?)\\b`, 'i')
      );
      const explicitFreqQty = explicitFreqMatch ? parseQty(explicitFreqMatch[1]) : null;
      const explicitFreqMin =
        explicitFreqMatch && explicitFreqQty !== null
          ? Math.min(
              1440,
              Math.max(1, explicitFreqQty * (/^h/i.test(explicitFreqMatch[2]) ? 60 : 1))
            )
          : undefined;

      const baseNowParsed = Date.parse(nowIso);
      const nowMs = Number.isFinite(baseNowParsed) ? baseNowParsed : Date.now();
      const detTimeFromRaw = parseDeterministicTime(repairedPre, nowMs, tz);
      const detTime =
        detTimeFromRaw.dueAtMs !== null
          ? detTimeFromRaw
          : parseDeterministicTime(cleanedTranscriptText, nowMs, tz);
      const explicitRelMin =
        detTime.relativeMinutes !== null && detTime.relativeMinutes >= 1 && detTime.relativeMinutes < 30
          ? detTime.relativeMinutes
          : undefined;

      const rawItems = (Array.isArray(parsed.items) ? parsed.items : [])
        .slice(0, 8)
        .filter((it) => typeof it.title === 'string' && it.title.trim().length > 0);

      const items = rawItems.map((it, idx) => {
        const isSingleOrFirst = idx === 0;
        const detForItem = isSingleOrFirst && rawItems.length === 1 ? detTime : parseDeterministicTime(String(it.title || ''), nowMs, tz);
        const normalized = normalizeCandidateItem(it, {
          prefix: 'dot_ai',
          nowMs,
          idx,
          defaultDestination: hasExplicitReminderIntent(repairedPre) ? 'today' : 'brain_dump',
          explicitFreqMin,
          explicitRelMin,
          deterministicDueAtMs: detForItem.dueAtMs,
          deterministicHasDeadline: detForItem.hasDeadlineCue,
          tz,
          defaultExplanation: 'Cleaned & classified by Grow AI',
        });

        const itemLooksLikeReminder =
          normalized.classification === 'reminder' ||
          hasExplicitReminderIntent(repairedPre) ||
          hasExplicitReminderIntent(String(it.title || ''));
        if (
          itemLooksLikeReminder &&
          !normalized.hasExplicitDateTime &&
          detForItem.dueAtMs === null &&
          !/\b(anytime\s+today|anytime)\b/i.test(repairedPre)
        ) {
          normalized.destination = normalized.destination === 'week' || normalized.destination === 'month' ? normalized.destination : 'today';
          normalized.classification = 'reminder';
          normalized.brainDumpCategory = undefined;
          normalized.todayMode = normalized.destination === 'today' ? 'anytime' : undefined;
          normalized.needsTimeClarification = true;
          normalized.uncertainReason = 'Pick a reminder time or keep anytime today';
        }
        return normalized;
      });

      if (items.length === 0) {
        res.status(502).json({ error: 'Grow AI could not extract any items.' });
        return;
      }

      const missingTimeItem = items.find((it) => it.needsTimeClarification);
      const clarificationQuestion =
        typeof parsed.clarificationQuestion === 'string' && parsed.clarificationQuestion.trim()
          ? parsed.clarificationQuestion.trim().slice(0, 200)
          : missingTimeItem
          ? `When should I remind you about "${missingTimeItem.title}"?`
          : undefined;
      const suggestedOptions = Array.isArray(parsed.suggestedOptions)
        ? parsed.suggestedOptions
            .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
            .map((o) => o.trim().slice(0, 40))
            .slice(0, 3)
        : undefined;
      const dotNote =
        typeof parsed.dotNote === 'string' && parsed.dotNote.trim()
          ? parsed.dotNote.trim().slice(0, 140)
          : missingTimeItem
          ? 'Pick a time or choose anytime today'
          : clarificationQuestion
          ? 'I picked the most likely reading — please confirm'
          : 'I organized this for your review';

      res.json({
        rawTranscript: text,
        cleanedTranscript: cleanedTranscriptText,
        dotNote,
        clarificationQuestion,
        suggestedOptions,
        items,
        source: 'gemini',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Grow AI request failed';
      if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED') || message.includes('quota')) {
        res.json({ fallback: true, source: 'rule' });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  // --- Talking Dot TTS (/api/dot-speak) ---
  const ttsAudioCache = new Map<
    string,
    { audioBase64: string; mimeType: string; voiceName: string; expiresAt: number }
  >();
  let ttsRateLimitedUntilMs = 0;

  const isQuotaError = (err: unknown): boolean => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : 0;
    if (status === 429) return true;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return /429|RESOURCE_EXHAUSTED|quota|rate[- ]limit/i.test(msg);
  };

  const extractRetryDelaySec = (err: unknown): number => {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    const m = msg.match(/retry in\s+([\d.]+)s|"retryDelay"\s*:\s*"(\d+)s"/i);
    const parsed = m ? Math.ceil(Number(m[1] ?? m[2])) : 30;
    return Number.isFinite(parsed) ? Math.min(90, Math.max(15, parsed)) : 30;
  };

  app.post('/api/dot-speak', async (req: Request, res: Response) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 450) : '';
    const gender = req.body?.gender === 'male' ? 'male' : 'female';
    const tone =
      req.body?.tone === 'focused' || req.body?.tone === 'direct' ? req.body.tone : 'gentle';
    const requestedVoice = typeof req.body?.voiceName === 'string' ? req.body.voiceName.trim() : '';

    if (!text) {
      res.status(400).json({ error: 'Text is required for speech.' });
      return;
    }

    const allowedMale = new Set(['Puck', 'Charon', 'Fenrir']);
    const allowedFemale = new Set(['Kore', 'Aoede', 'Zephyr']);
    const voiceName =
      gender === 'male'
        ? allowedMale.has(requestedVoice)
          ? requestedVoice
          : 'Puck'
        : allowedFemale.has(requestedVoice)
        ? requestedVoice
        : 'Kore';

    const cacheKey = `${voiceName}|${tone}|${text.toLowerCase()}`;
    const cached = ttsAudioCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      ttsAudioCache.delete(cacheKey);
      ttsAudioCache.set(cacheKey, cached);
      res.json({
        audioBase64: cached.audioBase64,
        mimeType: cached.mimeType,
        voiceName: cached.voiceName,
        cached: true,
      });
      return;
    }

    const nowMs = Date.now();
    if (nowMs < ttsRateLimitedUntilMs) {
      const retryAfterSec = Math.max(1, Math.ceil((ttsRateLimitedUntilMs - nowMs) / 1000));
      res.json({ fallback: true, reason: 'rate_limited', retryAfterSec });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({ error: 'Voice service unavailable', fallback: true, reason: 'missing_key' });
      return;
    }

    const styleHint =
      tone === 'direct'
        ? 'Clear, crisp, natural, and direct personal assistant voice'
        : tone === 'focused'
        ? 'Calm, steady, encouraging, and focused personal assistant voice'
        : 'Warm, friendly, calm, and conversational personal assistant voice';

    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const ttsConfig = {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
      };

      let response;
      try {
        response = await ai.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text,
                  speechMetadata: {
                    style: styleHint,
                  },
                } as unknown as { text: string },
              ],
            },
          ],
          config: ttsConfig,
        });
      } catch (primaryErr: unknown) {
        const primaryStatus =
          typeof primaryErr === 'object' && primaryErr !== null && 'status' in primaryErr
            ? Number((primaryErr as { status?: unknown }).status)
            : 0;
        if (primaryStatus === 400 && !isQuotaError(primaryErr)) {
          response = await ai.models.generateContent({
            model: 'gemini-3.8-flash-lite-tts',
            contents: [{ role: 'user', parts: [{ text }] }],
            config: ttsConfig,
          });
        } else {
          throw primaryErr;
        }
      }

      const part = response.candidates?.[0]?.content?.parts?.[0];
      const audioBase64 = part?.inlineData?.data;
      const mimeType = part?.inlineData?.mimeType || 'audio/wav';

      if (typeof audioBase64 === 'string' && audioBase64.length > 32) {
        if (ttsAudioCache.size >= 60) {
          const oldestKey = ttsAudioCache.keys().next().value;
          if (oldestKey) ttsAudioCache.delete(oldestKey);
        }
        ttsAudioCache.set(cacheKey, {
          audioBase64,
          mimeType,
          voiceName,
          expiresAt: Date.now() + 15 * 60_000,
        });
        res.json({ audioBase64, mimeType, voiceName });
        return;
      }
      res.status(502).json({ error: 'Empty TTS audio returned', fallback: true, reason: 'empty_audio' });
    } catch (err: unknown) {
      if (isQuotaError(err)) {
        const retryAfterSec = extractRetryDelaySec(err);
        ttsRateLimitedUntilMs = Date.now() + retryAfterSec * 1000;
        res.json({ fallback: true, reason: 'rate_limited', retryAfterSec });
        return;
      }
      const errStatus =
        typeof err === 'object' && err !== null && 'status' in err
          ? String((err as { status?: unknown }).status)
          : 'unknown';
      res.status(502).json({
        error: 'TTS request failed',
        fallback: true,
        reason: `tts_${errStatus}`,
      });
    }
  });

  // --- Conversational AI Assistant ("Ask Dot" with structured multi-turn proposed actions) ---
  app.post('/api/dot-chat', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2500) : '';
    const imageBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const rawMime = typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType : 'image/jpeg';
    const imageMimeType = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(rawMime)
      ? rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime
      : 'image/jpeg';

    if (!message && !imageBase64) {
      res.status(400).json({ error: 'Please send a message or an image.' });
      return;
    }
    if (imageBase64.length > 8 * 1024 * 1024) {
      res.status(400).json({ error: 'Image is too large. Please choose a smaller photo.' });
      return;
    }

    const ctx = (req.body?.context && typeof req.body.context === 'object' ? req.body.context : {}) as {
      preferredName?: string;
      pronouns?: string;
      dailyFocus?: string;
      dotTone?: string;
      moodToday?: string;
      nowIso?: string;
      localTimeString?: string;
      timezoneOffsetMinutes?: number;
      todayTasks?: Array<{ title?: string; status?: string; timeLabel?: string }>;
      routines?: Array<{ title?: string; timeOfDay?: string; active?: boolean }>;
      brainDumpItems?: Array<{ title?: string; category?: string }>;
      pendingProposedActions?: RawCandidateShape[];
    };

    const nowIso = typeof ctx.nowIso === 'string' ? ctx.nowIso : new Date().toISOString();
    const localTimeString = typeof ctx.localTimeString === 'string' ? ctx.localTimeString : nowIso;
    const timezoneOffsetMinutes = Number(ctx.timezoneOffsetMinutes ?? 0);

    const firstName =
      typeof ctx.preferredName === 'string' && ctx.preferredName.trim()
        ? ctx.preferredName.trim().split(/\s+/)[0].slice(0, 40)
        : '';
    const pronouns = typeof ctx.pronouns === 'string' ? ctx.pronouns.trim().slice(0, 40) : '';
    const dailyFocus = typeof ctx.dailyFocus === 'string' ? ctx.dailyFocus.trim().slice(0, 240) : '';
    const tone =
      ctx.dotTone === 'focused' || ctx.dotTone === 'direct' ? ctx.dotTone : 'gentle';
    const moodToday = typeof ctx.moodToday === 'string' ? ctx.moodToday.trim().slice(0, 40) : '';

    const todaySummary =
      Array.isArray(ctx.todayTasks) && ctx.todayTasks.length > 0
        ? ctx.todayTasks
            .slice(0, 12)
            .map(
              (t) =>
                `- ${String(t.title || '').slice(0, 100)} (${t.status || 'pending'}${t.timeLabel ? `, ${t.timeLabel}` : ''})`
            )
            .join('\n')
        : 'No Today tasks scheduled yet.';

    const routineSummary =
      Array.isArray(ctx.routines) && ctx.routines.length > 0
        ? ctx.routines
            .slice(0, 10)
            .map((r) => `- ${String(r.title || '').slice(0, 80)} (${r.timeOfDay || 'daily'}${r.active === false ? ', paused' : ''})`)
            .join('\n')
        : 'No daily routines set.';

    const dumpSummary =
      Array.isArray(ctx.brainDumpItems) && ctx.brainDumpItems.length > 0
        ? ctx.brainDumpItems
            .slice(0, 10)
            .map((b) => `- ${String(b.title || '').slice(0, 100)} [${b.category || 'unsorted'}]`)
            .join('\n')
        : 'No open Brain Dump items.';

    const pendingActionsSummary =
      Array.isArray(ctx.pendingProposedActions) && ctx.pendingProposedActions.length > 0
        ? JSON.stringify(ctx.pendingProposedActions.slice(0, 8))
        : 'None';

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'Ask Grow AI service is not configured right now.',
        retryable: true,
      });
      return;
    }

    const toneInstructions =
      tone === 'direct'
        ? 'Be concise, practical, and direct with zero fluff.'
        : tone === 'focused'
        ? 'Be clear, structured, and focused on next actionable steps.'
        : 'Be warm, encouraging, calm, and deeply supportive like a thoughtful personal companion.';

    const systemInstruction = [
      `You are Grow AI, ${firstName || 'the user'}'s personal assistant inside the Companion planner app.`,
      toneInstructions,
      pronouns ? `User pronouns: ${pronouns}.` : '',
      dailyFocus ? `User's main daily focus/goals: ${dailyFocus}.` : '',
      moodToday ? `User's mood check-in today: ${moodToday}.` : '',
      `Current UTC time: ${nowIso}. Local time: ${localTimeString} (offset ${timezoneOffsetMinutes}m).`,
      '',
      'CURRENT PLANNER CONTEXT:',
      'Today tasks:',
      todaySummary,
      '',
      'Daily routines:',
      routineSummary,
      '',
      'Open Brain Dump notes:',
      dumpSummary,
      '',
      'UNCOMMITTED PROPOSED ACTIONS FROM EARLIER IN THIS CONVERSATION:',
      pendingActionsSummary,
      '',
      'CONVERSATIONAL ACTION RULES:',
      '- You can have natural multi-turn conversations: answer questions, solve uploaded notebook/screenshot problems, draft messages, or organize the user’s plans.',
      '- Whenever the user mentions tasks, projects, reminders, events, routines, ideas, or corrections to previous uncommitted proposed actions (changing deadlines, changing dates/times, changing priority/isVital, adding another reminder, removing an item), return the FULL updated list in `proposedActions`.',
      '- Preserve pending items that were NOT removed when the user asks to update one field (e.g., "Yes, but set the deadline to Friday" -> keep existing proposed item(s), update dueAtIso/hasExplicitDateTime/notes, or add the new reminder alongside it when they say "Also remind me tomorrow to...").',
      '- Never invent missing dates. Set hasExplicitDateTime=false if no date/time was expressed.',
      '- Set `confirmSave: true` ONLY when there are no uncertain items AND the user explicitly asks to confirm/save right now (e.g., "Yes, save them", "Go ahead and add those", "Confirmed") without simultaneously introducing unreviewed edits/uncertainties. Otherwise keep `confirmSave: false` so the user can review the Proposed Actions card first.',
      '- Always return `reply` (clean, helpful text) and `spokenReply` (short 1-2 sentence plain natural speech under 240 chars with zero markdown/bullets).',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const historyList = Array.isArray(req.body?.history)
        ? (req.body.history as Array<{ role?: string; content?: string }>)
            .slice(-10)
            .filter((h) => typeof h.content === 'string' && h.content.trim())
            .map((h) => ({
              role: h.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: String(h.content).slice(0, 1500) }],
            }))
        : [];

      const userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      if (imageBase64) {
        userParts.push({
          inlineData: {
            mimeType: imageMimeType,
            data: imageBase64,
          },
        });
      }
      userParts.push({
        text:
          message ||
          'Please read everything in this photo and help me work through or organize it.',
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [...historyList, { role: 'user', parts: userParts }],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              spokenReply: { type: Type.STRING },
              suggestedTaskTitle: { type: Type.STRING },
              confirmSave: { type: Type.BOOLEAN },
              proposedActions: {
                type: Type.ARRAY,
                items: CANDIDATE_ITEM_SCHEMA,
              },
            },
            required: ['reply', 'spokenReply'],
          },
        },
      });

      const rawJson = (response.text ?? '').trim();
      const parsed = rawJson
        ? (JSON.parse(rawJson) as {
            reply?: string;
            spokenReply?: string;
            suggestedTaskTitle?: string;
            confirmSave?: boolean;
            proposedActions?: RawCandidateShape[];
          })
        : {};

      const baseNowParsed = Date.parse(nowIso);
      const nowMs = Number.isFinite(baseNowParsed) ? baseNowParsed : Date.now();
      const chatTzOffset = Number(req.body?.timezoneOffsetMinutes ?? 0);
      const chatIanaTz =
        typeof req.body?.ianaTimeZone === 'string' && req.body.ianaTimeZone.trim()
          ? req.body.ianaTimeZone.trim().slice(0, 80)
          : undefined;
      const chatTz: TimeZoneOptions = {
        timezoneOffsetMinutes: Number.isFinite(chatTzOffset) ? chatTzOffset : 0,
        ianaTimeZone: chatIanaTz,
      };
      const proposedActions = Array.isArray(parsed.proposedActions)
        ? parsed.proposedActions
            .slice(0, 8)
            .filter((it) => typeof it.title === 'string' && it.title.trim().length > 0)
            .map((it, idx) => {
              const det = parseDeterministicTime(String(it.title || ''), nowMs, chatTz);
              return normalizeCandidateItem(it, {
                prefix: 'dot_chat',
                nowMs,
                idx,
                defaultDestination: 'today',
                deterministicDueAtMs: det.dueAtMs,
                deterministicHasDeadline: det.hasDeadlineCue,
                tz: chatTz,
                defaultExplanation: 'Proposed by Grow AI in conversation',
              });
            })
        : undefined;

      const hasUncertainty = Boolean(proposedActions?.some((p) => Boolean(p.uncertainReason)));
      const confirmSave = Boolean(
        parsed.confirmSave === true && proposedActions && proposedActions.length > 0 && !hasUncertainty
      );

      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim().slice(0, 3800)
          : 'I updated that for you — let me know if you want to adjust anything or save it.';
      const spokenReply =
        typeof parsed.spokenReply === 'string' && parsed.spokenReply.trim()
          ? parsed.spokenReply.trim().slice(0, 260)
          : reply.replace(/[*#`_]/g, '').slice(0, 220);

      res.json({
        reply,
        spokenReply,
        proposedActions: proposedActions && proposedActions.length > 0 ? proposedActions : undefined,
        confirmSave,
        suggestedTaskTitle:
          typeof parsed.suggestedTaskTitle === 'string' && parsed.suggestedTaskTitle.trim()
            ? parsed.suggestedTaskTitle.trim().slice(0, 160)
            : undefined,
        source: 'gemini',
      });
    } catch {
      res.status(502).json({
        error: 'Temporary issue reaching Grow AI.',
        retryable: true,
      });
    }
  });

  // --- Notebook & Image Analyzer (OCR + meaning preservation + non-invented dates) ---
  app.post('/api/analyze-image', async (req: Request, res: Response) => {
    const imageBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const rawMime = typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType : 'image/jpeg';
    const imageMimeType = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(rawMime)
      ? rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime
      : 'image/jpeg';
    const defaultDestination =
      req.body?.defaultDestination === 'brain_dump' ? 'brain_dump' : 'today';
    const userName =
      typeof req.body?.userName === 'string' && req.body.userName.trim()
        ? req.body.userName.trim().split(/\s+/)[0].slice(0, 40)
        : 'the user';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();
    const localTimeString = typeof req.body?.localTimeString === 'string' ? req.body.localTimeString : nowIso;
    const timezoneOffsetMinutes = Number(req.body?.timezoneOffsetMinutes ?? 0);
    const ianaTimeZone =
      typeof req.body?.ianaTimeZone === 'string' && req.body.ianaTimeZone.trim()
        ? req.body.ianaTimeZone.trim().slice(0, 80)
        : undefined;
    const tz: TimeZoneOptions = {
      timezoneOffsetMinutes: Number.isFinite(timezoneOffsetMinutes) ? timezoneOffsetMinutes : 0,
      ianaTimeZone,
    };

    if (!imageBase64 || imageBase64.length > 8 * 1024 * 1024) {
      res.status(400).json({ error: 'Please select a valid photo under 8 MB.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.json({ fallback: true, error: 'Gemini API key is not configured.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: imageMimeType,
                  data: imageBase64,
                },
              },
              {
                text: `User local time: ${localTimeString} (ISO: ${nowIso}, IANA: ${ianaTimeZone || 'unknown'}, UTC offset minutes: ${timezoneOffsetMinutes}). Read all handwritten or printed notes, screenshots, checklists, tasks, reminders, events, projects, ideas, and important info in this image for ${userName}. Split every separate task, bullet, or scheduled line into its own item and preserve any written dates and exact times. Default destination for undated notes: ${defaultDestination}.`,
              },
            ],
          },
        ],
        config: {
          systemInstruction: [
            `You are Grow AI, ${userName}'s personal assistant. Perform careful OCR and semantic reading on the uploaded image (handwritten notebook, sticky note, printed document, calendar/schedule, flyer, or screenshot).`,
            '1. summary: Accurate plain-English transcription/summary preserving all lines, tasks, dates, times, and original meaning.',
            '2. dotNote: Short friendly 1-line note summarizing what was found (e.g. "I pulled out 3 items with times from your photo").',
            '3. items: Extract 1 to 10 concrete independent items — NEVER lump separate checklist lines or multiple timed tasks into a single item. Classify each accurately as "task", "scheduled_activity", "reminder", "routine", "project", "idea", "personal_note", or "important_info". Keep the relevant date/time wording cleanly on the item or in notes when helpful.',
            '4. EXACT TIMES IN USER TIMEZONE: When a date, day ("tomorrow", "Friday"), or clock time ("2:30 PM", "at 5pm") is written for an item, set hasExplicitDateTime=true, destination="today" (or "week"/"month" if it fits), todayMode="before_time", and set dueAtIso to the exact local timestamp (including timezone offset).',
            '5. STRICT NO-FABRICATION RULE: NEVER invent missing dates or times—if no date/time is written on an item, set hasExplicitDateTime=false, todayMode="anytime", and prefer destination="brain_dump" (or defaultDestination). If the note explicitly says "remind" / "reminder" with no time, classify as "reminder" and set destination="today".',
            '6. If handwriting or a date is hard to read, note it briefly in uncertainReason so the user reviews before saving.',
          ].join('\n'),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              dotNote: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: CANDIDATE_ITEM_SCHEMA,
              },
            },
            required: ['summary', 'dotNote', 'items'],
          },
        },
      });

      const rawJson = (response.text ?? '').trim();
      const parsed = rawJson
        ? (JSON.parse(rawJson) as {
            summary?: string;
            dotNote?: string;
            items?: RawCandidateShape[];
          })
        : {};

      const baseNowParsed = Date.parse(nowIso);
      const nowMs = Number.isFinite(baseNowParsed) ? baseNowParsed : Date.now();
      const items = (Array.isArray(parsed.items) ? parsed.items : [])
        .slice(0, 10)
        .filter((it) => typeof it.title === 'string' && it.title.trim().length > 0)
        .map((it, idx) => {
          const itemSourceText = repairSpeechTimeArtifacts(
            `${String(it.title || '')} ${String(it.notes || '')}`.trim()
          ).text;
          const detForItem = parseDeterministicTime(itemSourceText, nowMs, tz);
          const relMin =
            detForItem.relativeMinutes !== null &&
            detForItem.relativeMinutes >= 1 &&
            detForItem.relativeMinutes < 30
              ? detForItem.relativeMinutes
              : undefined;
          const normalized = normalizeCandidateItem(it, {
            prefix: 'dot_img',
            nowMs,
            idx,
            defaultDestination,
            explicitRelMin: relMin,
            deterministicDueAtMs: detForItem.dueAtMs,
            deterministicHasDeadline: detForItem.hasDeadlineCue,
            tz,
            defaultReminderMode: 'daily_until_done',
            defaultExplanation: 'Extracted from your uploaded photo',
          });
          const itemLooksLikeReminder =
            normalized.classification === 'reminder' ||
            hasExplicitReminderIntent(itemSourceText);
          if (
            itemLooksLikeReminder &&
            !normalized.hasExplicitDateTime &&
            detForItem.dueAtMs === null &&
            !/\b(anytime\s+today|anytime)\b/i.test(itemSourceText)
          ) {
            normalized.destination =
              normalized.destination === 'week' || normalized.destination === 'month'
                ? normalized.destination
                : 'today';
            normalized.classification = 'reminder';
            normalized.brainDumpCategory = undefined;
            normalized.todayMode = normalized.destination === 'today' ? 'anytime' : undefined;
            normalized.needsTimeClarification = true;
            normalized.uncertainReason =
              normalized.uncertainReason || 'Pick a reminder time or keep anytime today';
          }
          return normalized;
        });

      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 800)
          : 'Notes from your photo';

      const finalItems =
        items.length > 0
          ? items
          : [
              normalizeCandidateItem(
                {
                  destination: defaultDestination,
                  classification: defaultDestination === 'brain_dump' ? 'personal_note' : 'task',
                  brainDumpCategory: defaultDestination === 'brain_dump' ? 'unsorted' : undefined,
                  title: summary.slice(0, 180),
                  todayMode: defaultDestination === 'today' ? 'anytime' : undefined,
                  itemType: 'one_off',
                  recurrence: 'none',
                  reminderMode: 'daily_until_done',
                  hasExplicitDateTime: false,
                  dueAtIso: new Date(nowMs + 3_600_000).toISOString(),
                  isVital: false,
                  explanation: 'Captured from your photo',
                },
                {
                  prefix: 'dot_img',
                  nowMs,
                  idx: 0,
                  defaultDestination,
                  tz,
                }
              ),
            ];

      const missingTimeItem = finalItems.find((it) => it.needsTimeClarification);
      const clarificationQuestion = missingTimeItem
        ? `When should I remind you about "${missingTimeItem.title}"?`
        : undefined;

      res.json({
        rawTranscript: 'Photo upload',
        cleanedTranscript: summary,
        dotNote:
          typeof parsed.dotNote === 'string' && parsed.dotNote.trim()
            ? parsed.dotNote.trim().slice(0, 140)
            : `I read ${finalItems.length} ${finalItems.length === 1 ? 'note' : 'notes'} from your photo`,
        clarificationQuestion,
        items: finalItems,
        source: 'gemini',
      });
    } catch {
      res.json({ fallback: true, error: 'Could not read that image right now.' });
    }
  });

  return {
    app,
    store,
    dispatcher,
    dispatchDueNotifications: (nowMs?: number) => dispatcher.dispatchDueNotifications(nowMs),
  };
}
