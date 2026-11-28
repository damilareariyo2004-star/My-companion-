import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import * as webpush from 'web-push';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Load Firebase projectId for optional Bearer ID token verification
let firebaseProjectId = '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
    firebaseProjectId = parsed.projectId ?? '';
  }
} catch {
  firebaseProjectId = '';
}

// --- VAPID Web Push setup (real closed-app notifications on Android Chrome) ---
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:companion@example.com';
let vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
let vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '';

if (!vapidPublicKey || !vapidPrivateKey) {
  const generated = webpush.generateVAPIDKeys();
  vapidPublicKey = generated.publicKey;
  vapidPrivateKey = generated.privateKey;
}

webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

// --- Cached Google public X.509 certificates for Firebase ID token verification ---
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

async function verifyFirebaseBearerToken(authHeader: string | undefined): Promise<string | null> {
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
      email_verified?: boolean;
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

// --- In-memory Scheduled Push Registry ---
interface ScheduledReminderPayload {
  id: string;
  title: string;
  dueAtMs: number;
  snoozedUntilMs?: number;
  status: string;
  isVital: boolean;
  scope?: 'today' | 'week' | 'month';
  todayMode?: 'anytime' | 'before_time';
  repeatFrequencyMinutes?: number;
  itemType?: 'one_off' | 'repeating' | 'counted' | 'plan_ahead';
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode?: 'once' | 'daily_until_done' | 'keep_nudging';
  dueWindowEndMs?: number;
  notes?: string;
  isBrainDumpTop3?: boolean;
  clientCreatedAtMs?: number;
}

interface ScheduledRoutinePayload {
  id: string;
  title: string;
  timeOfDay: string;
  repeatIntervalMinutes: number;
  defaultSnoozeMinutes?: number;
  active: boolean;
  doneToday: boolean;
  lastSnoozedAtMs?: number;
  snoozedUntilMs?: number;
}

interface ClientScheduleState {
  ownerKey: string;
  subscription?: webpush.PushSubscription;
  timezoneOffsetMinutes: number;
  morningBriefingTime: string;
  planTomorrowEnabled: boolean;
  planTomorrowTime: string;
  sundayResetReminderEnabled: boolean;
  monthGoalsReminderEnabled: boolean;
  alarmStyleEnabled: boolean;
  openWeekDumpCount?: number;
  monthGoalsDone?: number;
  monthGoalsTotal?: number;
  reminders: ScheduledReminderPayload[];
  routines: ScheduledRoutinePayload[];
  firedKeys: Set<string>;
}

const scheduleStore = new Map<string, ClientScheduleState>();

async function resolveOwnerKey(req: Request): Promise<string | null> {
  const verifiedUid = await verifyFirebaseBearerToken(req.headers.authorization);
  if (verifiedUid) return `uid:${verifiedUid}`;

  const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(deviceId)) {
    return `dev:${deviceId}`;
  }
  return null;
}

async function dispatchWebPush(
  subscription: webpush.PushSubscription,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), {
      TTL: 60 * 60,
      urgency: 'high',
    });
    return true;
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      return false;
    }
    return false;
  }
}

// Scheduled server ticker: dispatches due/overdue reminders, vital alarms, repeating routine check-ins, Morning Briefing, and planner reminders
setInterval(() => {
  const now = Date.now();
  for (const state of scheduleStore.values()) {
    if (!state.subscription) continue;

    // Compute user's local date/time using their reported timezoneOffsetMinutes
    const localMs = now - state.timezoneOffsetMinutes * 60_000;
    const localDate = new Date(localMs);
    const yyyy = localDate.getUTCFullYear();
    const mm = String(localDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(localDate.getUTCDate()).padStart(2, '0');
    const localDateKey = `${yyyy}-${mm}-${dd}`;
    const localMonthKey = `${yyyy}-${mm}`;
    const localHH = String(localDate.getUTCHours()).padStart(2, '0');
    const localMM = String(localDate.getUTCMinutes()).padStart(2, '0');
    const localHHMM = `${localHH}:${localMM}`;
    const localDayOfWeek = localDate.getUTCDay(); // 0 = Sun
    const localDayOfMonth = localDate.getUTCDate();
    const localLastDayOfMonth = new Date(Date.UTC(yyyy, localDate.getUTCMonth() + 1, 0)).getUTCDate();
    const startOfLocalDayMs = Date.UTC(yyyy, localDate.getUTCMonth(), localDayOfMonth);

    // 1. Timed, Overdue, Plan-Ahead & Reminder-Mode Alerts
    for (const rem of state.reminders) {
      if (rem.status !== 'pending') continue;
      if (rem.snoozedUntilMs && rem.snoozedUntilMs > now) continue;
      if (typeof rem.dueWindowEndMs === 'number' && rem.dueWindowEndMs > 0 && now > rem.dueWindowEndMs) {
        continue;
      }

      // Plan-ahead advance lead-day nudges (customizable leadTimesDays or default 5, 2, 0)
      if (rem.itemType === 'plan_ahead') {
        const remLocal = new Date(rem.dueAtMs - state.timezoneOffsetMinutes * 60_000);
        const startOfRemLocalDayMs = Date.UTC(
          remLocal.getUTCFullYear(),
          remLocal.getUTCMonth(),
          remLocal.getUTCDate()
        );
        const daysUntilDue = Math.round((startOfRemLocalDayMs - startOfLocalDayMs) / 86_400_000);
        const leadDays = Array.isArray(rem.leadTimesDays) && rem.leadTimesDays.length > 0
          ? Math.max(...rem.leadTimesDays, 0)
          : Math.max(1, rem.leadDaysBefore ?? 5);
        if (daysUntilDue >= 0 && daysUntilDue <= leadDays && (localHHMM === '08:30' || localHHMM === '19:00' || daysUntilDue === 0)) {
          const paKey = `planahead:${rem.id}:${localDateKey}:${localHH}`;
          if (!state.firedKeys.has(paKey)) {
            state.firedKeys.add(paKey);
            const title =
              daysUntilDue === 0
                ? `Due today: ${rem.title}`
                : daysUntilDue === 2
                ? `In 2 days: ${rem.title}`
                : `Plan ahead (${daysUntilDue}d left): ${rem.title}`;
            const body = rem.notes ? `${rem.notes} · Tap Done when complete.` : 'Stays open until marked Done.';
            void dispatchWebPush(state.subscription, {
              kind: 'reminder',
              id: rem.id,
              title,
              body,
              tag: `planahead-${rem.id}-${localDateKey}`,
              actions: [
                { action: 'done', title: 'Done' },
                { action: 'snooze', title: 'Snooze' },
              ],
            });
          }
        }
      }

      // Week and Month items never send individual per-item alarms (covered by weekly/monthly summaries & plan_ahead)
      if (rem.scope === 'week' || rem.scope === 'month' || rem.isBrainDumpTop3) {
        continue;
      }

      // Today items: "anytime" mode nudges through the day (8 AM / 2 PM / 7 PM) and is NEVER overdue before midnight
      if (rem.todayMode === 'anytime') {
        continue;
      }

      // Today "before_time" mode: custom reminder frequency before deadline, and Overdue nudges after deadline
      if (rem.todayMode === 'before_time') {
        const freqMin = Math.max(5, Math.min(1440, rem.repeatFrequencyMinutes ?? 30));
        const freqMs = freqMin * 60_000;
        if (now > rem.dueAtMs && now - rem.dueAtMs < 12 * 3_600_000) {
          const overdueBase =
            rem.snoozedUntilMs && rem.snoozedUntilMs > rem.dueAtMs ? rem.snoozedUntilMs : rem.dueAtMs;
          const step = Math.floor((now - overdueBase) / freqMs);
          if (step >= 0) {
            const key = `before-over:${rem.id}:${overdueBase}:step:${step}`;
            if (!state.firedKeys.has(key)) {
              state.firedKeys.add(key);
              const overdueMin = Math.max(1, Math.floor((now - rem.dueAtMs) / 60_000));
              void dispatchWebPush(state.subscription, {
                kind: 'overdue',
                id: rem.id,
                title: `Overdue (${overdueMin} min): ${rem.title}`,
                body: `Nudging every ${freqMin} min until Done or Snooze.`,
                tag: `before-over-${rem.id}`,
                renotify: true,
                actions: [
                  { action: 'done', title: 'Done' },
                  { action: 'snooze', title: 'Snooze' },
                ],
              });
            }
          }
        } else if (now <= rem.dueAtMs) {
          const startAnchor =
            rem.snoozedUntilMs && rem.snoozedUntilMs > (rem.clientCreatedAtMs ?? 0)
              ? rem.snoozedUntilMs
              : rem.clientCreatedAtMs || rem.dueAtMs;
          const step = Math.floor((now - startAnchor) / freqMs);
          if (step >= 1) {
            const key = `before-pre:${rem.id}:${startAnchor}:step:${step}`;
            if (!state.firedKeys.has(key)) {
              state.firedKeys.add(key);
              const minsLeft = Math.max(1, Math.round((rem.dueAtMs - now) / 60_000));
              void dispatchWebPush(state.subscription, {
                kind: 'reminder',
                id: rem.id,
                title: `Before deadline: ${rem.title}`,
                body: `${minsLeft} min left · Every ${freqMin} min until Done.`,
                tag: `before-pre-${rem.id}`,
                actions: [
                  { action: 'done', title: 'Done' },
                  { action: 'snooze', title: 'Snooze' },
                ],
              });
            }
          }
        }
        continue;
      }

      const effectiveDue =
        rem.snoozedUntilMs && rem.snoozedUntilMs > rem.dueAtMs ? rem.snoozedUntilMs : rem.dueAtMs;
      const withinWindowOrDefault =
        typeof rem.dueWindowEndMs === 'number' && rem.dueWindowEndMs > 0
          ? now <= rem.dueWindowEndMs
          : now - effectiveDue < 12 * 3_600_000;

      if (effectiveDue <= now && withinWindowOrDefault) {
        const overdueMin = Math.floor((now - rem.dueAtMs) / 60_000);
        const mode = rem.reminderMode ?? (rem.isVital ? 'keep_nudging' : 'once');
        if (rem.isVital && state.alarmStyleEnabled) {
          const alarmStep = Math.floor((now - effectiveDue) / (3 * 60_000));
          if (alarmStep >= 0 && alarmStep < 5) {
            const key = `alarm:${rem.id}:${effectiveDue}:step:${alarmStep}`;
            if (!state.firedKeys.has(key)) {
              state.firedKeys.add(key);
              void dispatchWebPush(state.subscription, {
                kind: 'alarm',
                id: rem.id,
                title: `Alarm: ${rem.title}`,
                body:
                  overdueMin >= 1
                    ? `Vital task overdue by ${overdueMin} min · Tap Done or Snooze.`
                    : 'Vital task due now · Tap Done or Snooze.',
                tag: `companion-alarm-${rem.id}`,
                renotify: true,
                vibrate: [500, 200, 500, 200, 800],
                actions: [
                  { action: 'done', title: 'Done' },
                  { action: 'snooze', title: 'Snooze' },
                ],
              });
            }
          }
        } else if (mode === 'keep_nudging') {
          const repeatStep = Math.floor((now - effectiveDue) / (15 * 60_000));
          const key = `rem:${rem.id}:${effectiveDue}:step:${repeatStep}`;
          if (!state.firedKeys.has(key)) {
            state.firedKeys.add(key);
            const isOverdue = overdueMin >= 1;
            void dispatchWebPush(state.subscription, {
              kind: isOverdue ? 'overdue' : 'reminder',
              id: rem.id,
              title: isOverdue
                ? `Overdue (${overdueMin} min): ${rem.title}`
                : `Reminder: ${rem.title}`,
              body: isOverdue ? 'Tap Done or Snooze to reschedule.' : 'Scheduled Companion reminder.',
              tag: `rem-${rem.id}`,
              actions: [
                { action: 'done', title: 'Done' },
                { action: 'snooze', title: 'Snooze' },
              ],
            });
          }
        } else if (mode === 'daily_until_done') {
          const key = `rem:${rem.id}:${effectiveDue}:day:${localDateKey}`;
          if (!state.firedKeys.has(key) && (now - effectiveDue < 90_000 || localHHMM === '09:00')) {
            state.firedKeys.add(key);
            void dispatchWebPush(state.subscription, {
              kind: 'reminder',
              id: rem.id,
              title: `Reminder: ${rem.title}`,
              body: rem.notes ? `${rem.notes} · Daily nudge until Done.` : 'Still open in your planner window.',
              tag: `rem-${rem.id}`,
              actions: [
                { action: 'done', title: 'Done' },
                { action: 'snooze', title: 'Snooze' },
              ],
            });
          }
        } else {
          // mode === 'once'
          const key = `rem:${rem.id}:${effectiveDue}:once`;
          if (!state.firedKeys.has(key)) {
            state.firedKeys.add(key);
            void dispatchWebPush(state.subscription, {
              kind: 'reminder',
              id: rem.id,
              title: `Reminder: ${rem.title}`,
              body: rem.notes || 'Scheduled Companion reminder.',
              tag: `rem-${rem.id}`,
              actions: [
                { action: 'done', title: 'Done' },
                { action: 'snooze', title: 'Snooze' },
              ],
            });
          }
        }
      }
    }

    // 2. Fixed daily routines with repeat interval escalation & snooze pause
    for (const routine of state.routines) {
      if (!routine.active || routine.doneToday) continue;
      if (routine.snoozedUntilMs && routine.snoozedUntilMs > now) continue;
      const [rH, rM] = routine.timeOfDay.split(':').map((n) => parseInt(n, 10));
      const scheduledLocal = new Date(localMs);
      scheduledLocal.setUTCHours(rH, rM, 0, 0);
      const scheduledUtcMs = scheduledLocal.getTime() + state.timezoneOffsetMinutes * 60_000;

      if (now < scheduledUtcMs) continue;
      const intervalMs = Math.max(1, routine.repeatIntervalMinutes) * 60_000;
      const baseMs =
        routine.snoozedUntilMs && routine.snoozedUntilMs > scheduledUtcMs
          ? routine.snoozedUntilMs
          : routine.lastSnoozedAtMs && routine.lastSnoozedAtMs > scheduledUtcMs
          ? routine.lastSnoozedAtMs
          : scheduledUtcMs;
      const elapsedSteps = Math.floor((now - baseMs) / intervalMs);
      if (elapsedSteps >= 0 && now - (baseMs + elapsedSteps * intervalMs) < 90_000) {
        const key = `rt:${routine.id}:${localDateKey}:step:${elapsedSteps}:${baseMs}`;
        if (!state.firedKeys.has(key)) {
          state.firedKeys.add(key);
          const snoozeMins = routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes;
          void dispatchWebPush(state.subscription, {
            kind: 'routine',
            id: routine.id,
            title: `Routine Check-In: Have you done ${routine.title}?`,
            body: `Daily routine (${routine.timeOfDay}) · Tap Done or Snooze.`,
            tag: `rt-${routine.id}-${localDateKey}`,
            actions: [
              { action: 'done', title: 'Done' },
              { action: 'snooze', title: `Snooze (${snoozeMins}m)` },
            ],
          });
        }
      }
    }

    // 3. Morning Briefing
    if (localHHMM === state.morningBriefingTime) {
      const briefingKey = `briefing:${localDateKey}:${state.morningBriefingTime}`;
      if (!state.firedKeys.has(briefingKey)) {
        state.firedKeys.add(briefingKey);
        const vitalTasks = state.reminders.filter((r) => r.status === 'pending').slice(0, 4);
        const activeRoutines = state.routines.filter((r) => r.active && !r.doneToday).slice(0, 4);
        const parts: string[] = [];
        if (vitalTasks.length > 0) {
          parts.push(`Tasks: ${vitalTasks.map((t) => t.title).join(', ')}`);
        }
        if (activeRoutines.length > 0) {
          parts.push(`Routines: ${activeRoutines.map((r) => `${r.title} (${r.timeOfDay})`).join(', ')}`);
        }
        void dispatchWebPush(state.subscription, {
          kind: 'briefing',
          title: 'Morning Plan · Today’s Overview',
          body: parts.length > 0 ? parts.join(' · ') : 'Open Companion to capture your priorities for today.',
          tag: `briefing-${localDateKey}`,
        });
      }
    }

    // 4. Planner scheduled reminders & Today/Week/Month cadence nudges
    const openTodayCount = state.reminders.filter(
      (r) => r.status === 'pending' && (r.scope ?? 'today') === 'today' && !r.isBrainDumpTop3
    ).length;
    const openWeekCount =
      state.reminders.filter(
        (r) => r.status === 'pending' && r.scope === 'week' && !r.isBrainDumpTop3
      ).length + Math.max(0, state.openWeekDumpCount ?? 0);
    const openMonthCount = state.reminders.filter(
      (r) => r.status === 'pending' && r.scope === 'month'
    ).length;
    const monthDone = state.monthGoalsDone ?? 0;
    const monthTotal = state.monthGoalsTotal ?? 0;
    const monthDaysLeft = Math.max(0, localLastDayOfMonth - localDayOfMonth);
    const monthSummaryBody =
      monthTotal > 0
        ? `Month goals ${monthDone}/${monthTotal}, ${monthDaysLeft} ${monthDaysLeft === 1 ? 'day' : 'days'} left.`
        : `${openMonthCount} month ${openMonthCount === 1 ? 'item' : 'items'} open, ${monthDaysLeft} ${monthDaysLeft === 1 ? 'day' : 'days'} left.`;

    if (openTodayCount > 0 && (localHHMM === '08:00' || localHHMM === '14:00' || localHHMM === '19:00')) {
      const nudgeKey = `planner:today_nudge:${localDateKey}:${localHHMM}`;
      if (!state.firedKeys.has(nudgeKey)) {
        state.firedKeys.add(nudgeKey);
        const title =
          localHHMM === '08:00'
            ? `Morning check-in (${openTodayCount} for today)`
            : localHHMM === '14:00'
            ? `Afternoon check-in (${openTodayCount} left today)`
            : `Evening check-in (${openTodayCount} open before midnight)`;
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: `today_nudge_${localHH}`,
          title,
          body: 'Items stay open until midnight — tap to review Today.',
          tag: `planner-today-nudge-${localDateKey}-${localHH}`,
        });
      }
    }

    if (localDayOfWeek === 1 && localHHMM === '08:00') {
      const key = `planner:week_monday:${localDateKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'week_monday',
          title: 'Set your week',
          body: openWeekCount > 0 ? `${openWeekCount} weekly items ready in Brain Dump & Week.` : 'Pick your week goals in Today → Week.',
          tag: `planner-week-monday-${localDateKey}`,
        });
      }
    }

    if (localDayOfWeek === 3 && localHHMM === '12:00' && openWeekCount > 0) {
      const key = `planner:week_wed:${localDateKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'week_wednesday',
          title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
          body: 'Midweek summary: review your Brain Dump and Week goals.',
          tag: `planner-week-wed-${localDateKey}`,
        });
      }
    }

    if (localDayOfWeek === 5 && localHHMM === '17:00' && openWeekCount > 0) {
      const key = `planner:week_fri:${localDateKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'week_friday',
          title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
          body: 'Friday summary: finish key Brain Dump & Week items before Sunday night.',
          tag: `planner-week-fri-${localDateKey}`,
        });
      }
    }

    if (localDayOfWeek === 6 && localHHMM === '17:00' && openWeekCount > 0) {
      const key = `planner:week_sat:${localDateKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'week_saturday',
          title: `Your week ends tomorrow, ${openWeekCount} ${openWeekCount === 1 ? 'item' : 'items'} left.`,
          body: 'Your week window ends Sunday night — review Brain Dump & Week.',
          tag: `planner-week-sat-${localDateKey}`,
        });
      }
    }

    if ((localDayOfMonth === 8 || localDayOfMonth === 15 || localDayOfMonth === 22) && localHHMM === '09:00') {
      const key = `planner:month_checkin:${localMonthKey}:${localDayOfMonth}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: localDayOfMonth === 15 ? 'month_halfway' : `month_checkin_${localDayOfMonth}`,
          title: monthTotal > 0 ? `Month goals ${monthDone}/${monthTotal}, ${monthDaysLeft} days left` : 'Month progress check-in',
          body: monthSummaryBody,
          tag: `planner-month-checkin-${localMonthKey}-${localDayOfMonth}`,
        });
      }
    }

    if (localDayOfMonth === Math.max(2, localLastDayOfMonth - 3) && localHHMM === '09:00') {
      const key = `planner:month_3d:${localMonthKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'month_three_days_left',
          title: '3 days left this month',
          body: monthSummaryBody,
          tag: `planner-month-3d-${localMonthKey}`,
        });
      }
    }

    if (localDayOfMonth === localLastDayOfMonth && localHHMM === '18:00') {
      const key = `planner:month_end:${localMonthKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'month_end',
          title: 'Month-end review',
          body: 'Last day of the month! Reflect on your wins in Today → Month.',
          tag: `planner-month-end-${localMonthKey}`,
        });
      }
    }

    if (state.planTomorrowEnabled && localHHMM === state.planTomorrowTime) {
      const key = `planner:plan_tomorrow:${localDateKey}:${state.planTomorrowTime}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'plan_tomorrow',
          title: 'Plan tomorrow',
          body: 'Take 2 minutes to set tomorrow’s quick wins and priorities.',
          tag: `planner-plan-tomorrow-${localDateKey}`,
        });
      }
    }

    if (state.sundayResetReminderEnabled && localDayOfWeek === 0 && localHHMM === '18:00') {
      const key = `planner:sunday_reset:${localDateKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'sunday_reset',
          title: 'Reset your week: brain dump and week goals',
          body: 'Open Week view to reflect on last week, sort your brain dump, and set goals.',
          tag: `planner-sunday-reset-${localDateKey}`,
        });
      }
    }

    if (state.monthGoalsReminderEnabled && localDayOfMonth === 1 && localHHMM === '08:00') {
      const key = `planner:month_goals:${localMonthKey}`;
      if (!state.firedKeys.has(key)) {
        state.firedKeys.add(key);
        void dispatchWebPush(state.subscription, {
          kind: 'planner',
          id: 'month_goals',
          title: 'Set your month goals.',
          body: 'New month! Pick up to 10 big goals in Today → Month.',
          tag: `planner-month-goals-${localMonthKey}`,
        });
      }
    }
  }
}, 15_000);

// --- Express App ---
async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/ai-status', (_req: Request, res: Response) => {
    const key = process.env.GEMINI_API_KEY;
    const connected = Boolean(key && key.trim().length > 10 && key !== 'MY_GEMINI_API_KEY');
    res.json({
      connected,
      model: 'gemini-4-hydrogen',
      secretName: 'GEMINI_API_KEY',
      setupHint: connected
        ? 'Dot AI planning and audio transcription are active.'
        : 'Add GEMINI_API_KEY in AI Studio Settings → Secrets (or in your local .env file) to enable Dot AI.',
    });
  });

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.json({ publicKey: vapidPublicKey });
  });

  app.post('/api/push/subscribe', async (req: Request, res: Response) => {
    const ownerKey = await resolveOwnerKey(req);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    const subscription = req.body?.subscription as webpush.PushSubscription | undefined;
    if (!subscription || typeof subscription.endpoint !== 'string' || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
      return;
    }

    const existing = scheduleStore.get(ownerKey) ?? {
      ownerKey,
      timezoneOffsetMinutes: 0,
      morningBriefingTime: '06:00',
      planTomorrowEnabled: true,
      planTomorrowTime: '21:00',
      sundayResetReminderEnabled: true,
      monthGoalsReminderEnabled: true,
      alarmStyleEnabled: true,
      reminders: [],
      routines: [],
      firedKeys: new Set<string>(),
    };
    existing.subscription = subscription;
    scheduleStore.set(ownerKey, existing);
    res.json({ ok: true });
  });

  app.post('/api/push/sync-schedule', async (req: Request, res: Response) => {
    const ownerKey = await resolveOwnerKey(req);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    const timezoneOffsetMinutes = Number(req.body?.timezoneOffsetMinutes ?? 0);
    const morningBriefingTime =
      typeof req.body?.morningBriefingTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.morningBriefingTime)
        ? req.body.morningBriefingTime
        : '06:00';
    const planTomorrowTime =
      typeof req.body?.planTomorrowTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(req.body.planTomorrowTime)
        ? req.body.planTomorrowTime
        : '21:00';
    const planTomorrowEnabled = req.body?.planTomorrowEnabled !== false;
    const sundayResetReminderEnabled = req.body?.sundayResetReminderEnabled !== false;
    const monthGoalsReminderEnabled = req.body?.monthGoalsReminderEnabled !== false;
    const alarmStyleEnabled = req.body?.alarmStyleEnabled !== false;
    const openWeekDumpCount = Math.max(0, Math.round(Number(req.body?.openWeekDumpCount ?? 0) || 0));
    const monthGoalsDone = Math.max(0, Math.round(Number(req.body?.monthGoalsDone ?? 0) || 0));
    const monthGoalsTotal = Math.max(0, Math.round(Number(req.body?.monthGoalsTotal ?? 0) || 0));

    const reminders = Array.isArray(req.body?.reminders) ? req.body.reminders.slice(0, 100) : [];
    const routines = Array.isArray(req.body?.routines) ? req.body.routines.slice(0, 50) : [];

    const existing = scheduleStore.get(ownerKey) ?? {
      ownerKey,
      timezoneOffsetMinutes,
      morningBriefingTime,
      planTomorrowEnabled,
      planTomorrowTime,
      sundayResetReminderEnabled,
      monthGoalsReminderEnabled,
      alarmStyleEnabled,
      openWeekDumpCount: 0,
      monthGoalsDone: 0,
      monthGoalsTotal: 0,
      reminders: [],
      routines: [],
      firedKeys: new Set<string>(),
    };

    existing.timezoneOffsetMinutes = Number.isFinite(timezoneOffsetMinutes) ? timezoneOffsetMinutes : 0;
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
    scheduleStore.set(ownerKey, existing);

    res.json({ ok: true, scheduledReminders: reminders.length, scheduledRoutines: routines.length });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    const ownerKey = await resolveOwnerKey(req);
    if (!ownerKey) {
      res.status(400).json({ error: 'Valid deviceId or Firebase auth token required.' });
      return;
    }

    const state = scheduleStore.get(ownerKey);
    if (!state?.subscription) {
      res.status(404).json({ error: 'No active background push subscription registered for this device yet.' });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 140) : 'Companion Test Alert';
    const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 280) : 'Background notifications are active on this device.';
    const kind = req.body?.kind === 'routine' ? 'routine' : 'briefing';

    const sent = await dispatchWebPush(state.subscription, {
      kind,
      id: typeof req.body?.id === 'string' ? req.body.id : 'test',
      title,
      body,
      tag: `companion-test-${Date.now()}`,
      actions:
        kind === 'routine'
          ? [
              { action: 'done', title: 'Done' },
              { action: 'not_yet', title: 'Not yet (+15m)' },
            ]
          : undefined,
    });

    if (!sent) {
      res.status(502).json({ error: 'Push service rejected subscription. Re-enable notifications.' });
      return;
    }
    res.json({ ok: true });
  });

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
              title: {
                type: Type.STRING,
                description: 'Short, actionable task title without time filler words, max 160 chars.',
              },
              dueAtIso: {
                type: Type.STRING,
                description: 'Exact target ISO-8601 date-time string.',
              },
              isVital: {
                type: Type.BOOLEAN,
                description: 'True if urgent, vital, medical, flight, deadline, or priority.',
              },
              explanation: {
                type: Type.STRING,
                description: 'One short plain-English phrase explaining how the time was resolved.',
              },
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

  // --- Gemini Audio Transcription (continuous recording review before saving) ---
  app.post('/api/transcribe-audio', async (req: Request, res: Response) => {
    const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');

    if (!cleanBase64 || cleanBase64.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Audio recording payload is empty or too large.' });
      return;
    }

    const mimeType = /^audio\/(webm|mp4|ogg|wav|mpeg|aac|flac)(;.*)?$/i.test(rawMime)
      ? rawMime.split(';')[0]
      : 'audio/webm';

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
        model: 'gemini-3.5-transcribe',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe this spoken voice note accurately into clean, natural English text. Preserve amounts, numbers, names, and time expressions. Return only the transcript text.',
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

      const transcript = (response.text ?? '').trim();
      if (!transcript) {
        res.status(502).json({ error: 'Could not transcribe audio.' });
        return;
      }

      res.json({ transcript: transcript.slice(0, 4000) });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      res.status(502).json({ error: message });
    }
  });

  // --- Dot AI Interpreter (personal assistant cleaner + multi-item splitter + privacy guard) ---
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

    if (!text || text.length > 2000) {
      res.status(400).json({ error: 'Capture text must be between 1 and 2000 characters.' });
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

      const dotCorePersona = `You are Dot, ${userName}'s personal assistant. You turn messy spoken dictation into clean, accurate English and structured plans. Keep the user's final intent, drop false starts and corrections, never invent details, and flag anything uncertain.`;

      const runInterpret = () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            `Current UTC time: ${nowIso}`,
            `User local time: ${localTimeString} (UTC offset minutes: ${timezoneOffsetMinutes})`,
            `Raw user dictation or note: "${text}"`,
          ].join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction: [
              dotCorePersona,
              '',
              'OUTPUT REQUIREMENTS:',
              '1. cleanedTranscript: Rewrite the raw dictation into clear, natural English keeping ONLY the final intent (e.g. "Pray by 8:45 PM", "Call Sarah in 5 minutes"). Drop fillers ("um", "uh", "like"), stutters, and self-corrections ("no no sorry", "wait actually"). Fix obvious speech-to-text errors (e.g. "8 45 pm" -> "8:45 PM"). NEVER add details the user did not say.',
              '2. dotNote: A warm short 1-line note from Dot such as "I cleaned this up for you" when clear, or "I picked the most likely time — please check" if flagging something uncertain.',
              '3. clarificationQuestion & suggestedOptions: Leave clarificationQuestion as "" (empty) and suggestedOptions as [] whenever intent is clear. ONLY ask ONE brief question when a time, date, or number is truly ambiguous (e.g. bare "at 8" with no AM/PM or conflicting numbers without a clear correction).',
              '4. items (1 to 8 concrete items): Every item title MUST come from your cleaned natural English (e.g. "Pray by 8:45 PM"), NEVER the raw transcript.',
              '5. STRICT SCOPE RULES: File items ONLY in the scope explicitly mentioned ("today", "week", "month"). Unclear thoughts with no explicit Today/clock time, Week, or Month cue MUST go to destination "brain_dump" (brainDumpCategory: "unsorted", "top_priority", "top3", "contact", "schedule", "learn", "create", "quick", or "self_care").',
              '6. TIMING & FREQUENCY: For "today" items set todayMode: "before_time" when a specific time, deadline ("before 3 PM", "by 8:45 PM"), or relative offset ("in 5 minutes") is spoken, OR "anytime" when no time is mentioned. If the user states a frequency ("every 5 minutes", "every five minutes", "every 15 min", "every hour"), set repeatFrequencyMinutes to that exact number. If the user asks for a short relative reminder ("Remind me in five minutes"), set dueAtIso to exactly 5 minutes from now AND set repeatFrequencyMinutes to 5 (never force the 30-minute default over a spoken 5-minute reminder). Only default repeatFrequencyMinutes to 30 for deadlines like "before 3 PM" with no custom interval.',
              '7. Set itemType ("one_off", "repeating", "counted" -> targetCount, or "plan_ahead" -> leadDaysBefore=5, leadTimesDays=[5,2,0]), recurrence, reminderMode, dueAtIso, isVital, notes, and brief explanation.',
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
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      destination: {
                        type: Type.STRING,
                        enum: ['today', 'week', 'month', 'brain_dump'],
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
                      dueAtIso: { type: Type.STRING },
                      isVital: { type: Type.BOOLEAN },
                      notes: { type: Type.STRING },
                      explanation: { type: Type.STRING },
                      uncertainReason: { type: Type.STRING },
                    },
                    required: ['destination', 'title', 'itemType', 'recurrence', 'reminderMode', 'dueAtIso', 'isVital', 'explanation'],
                  },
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
        res.status(502).json({ error: 'Empty response from Dot.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as {
        cleanedTranscript?: string;
        dotNote?: string;
        clarificationQuestion?: string;
        suggestedOptions?: string[];
        items?: Array<{
          destination?: string;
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
          dueAtIso?: string;
          isVital?: boolean;
          notes?: string;
          explanation?: string;
          uncertainReason?: string;
        }>;
      };

      const validDestinations = new Set(['today', 'week', 'month', 'brain_dump']);
      const validTypes = new Set(['one_off', 'repeating', 'counted', 'plan_ahead']);
      const validRecurrences = new Set(['none', 'daily', 'weekly', 'monthly']);
      const validModes = new Set(['once', 'daily_until_done', 'keep_nudging']);
      const validDumpCats = new Set([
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

      const cleanedTranscriptText =
        typeof parsed.cleanedTranscript === 'string' && parsed.cleanedTranscript.trim()
          ? parsed.cleanedTranscript.trim().slice(0, 500)
          : text.slice(0, 500);

      const freqSourceText = `${cleanedTranscriptText} ${text}`;
      const explicitFreqMatch = freqSourceText.match(
        new RegExp(`\\bevery\\s+(${numPattern})\\s*(min(?:ute)?s?|hrs?|hours?)\\b`, 'i')
      );
      const explicitFreqQty = explicitFreqMatch ? parseQty(explicitFreqMatch[1]) : null;
      const explicitFreqMin =
        explicitFreqMatch && explicitFreqQty !== null
          ? Math.min(
              1440,
              Math.max(5, explicitFreqQty * (/^h/i.test(explicitFreqMatch[2]) ? 60 : 1))
            )
          : undefined;

      const explicitRelMatch = cleanedTranscriptText.match(
        new RegExp(`\\bin\\s+(${numPattern})\\s*(minutes?|mins?)\\b`, 'i')
      );
      const explicitRelQty = explicitRelMatch ? parseQty(explicitRelMatch[1]) : null;
      const explicitRelMin =
        explicitRelQty !== null && explicitRelQty >= 5 && explicitRelQty < 30
          ? explicitRelQty
          : undefined;

      const baseNowParsed = Date.parse(nowIso);
      const nowMs = Number.isFinite(baseNowParsed) ? baseNowParsed : Date.now();
      const items = (Array.isArray(parsed.items) ? parsed.items : [])
        .slice(0, 8)
        .filter((it) => typeof it.title === 'string' && it.title.trim().length > 0)
        .map((it, idx) => {
          const parsedDue = Date.parse(it.dueAtIso ?? '');
          let dueAtMs = Number.isFinite(parsedDue) ? parsedDue : nowMs + 3_600_000;
          if (idx === 0 && explicitRelMin !== undefined && Math.abs(dueAtMs - (nowMs + explicitRelMin * 60_000)) > 120_000) {
            dueAtMs = nowMs + explicitRelMin * 60_000;
          }
          const destination = validDestinations.has(it.destination ?? '') ? it.destination! : 'brain_dump';
          const itemType = validTypes.has(it.itemType ?? '') ? it.itemType! : 'one_off';
          const recurrence = validRecurrences.has(it.recurrence ?? '') ? it.recurrence! : 'none';
          const reminderMode = validModes.has(it.reminderMode ?? '') ? it.reminderMode! : 'once';
          const todayMode =
            destination === 'today'
              ? it.todayMode === 'before_time'
                ? 'before_time'
                : 'anytime'
              : undefined;
          const aiFreq =
            typeof it.repeatFrequencyMinutes === 'number' && Number.isFinite(it.repeatFrequencyMinutes)
              ? Math.min(1440, Math.max(5, Math.round(it.repeatFrequencyMinutes)))
              : undefined;
          const repeatFrequencyMinutes =
            todayMode === 'before_time'
              ? explicitFreqMin ??
                (explicitRelMin !== undefined && (aiFreq === undefined || aiFreq === 30)
                  ? explicitRelMin
                  : aiFreq ?? 30)
              : undefined;
          const brainDumpCategory =
            destination === 'brain_dump'
              ? validDumpCats.has(it.brainDumpCategory ?? '')
                ? it.brainDumpCategory!
                : 'unsorted'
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
            tempId: `dot_ai_${nowMs}_${idx}`,
            destination,
            brainDumpCategory,
            title: String(it.title).trim().slice(0, 200),
            todayMode,
            repeatFrequencyMinutes,
            itemType,
            targetCount,
            recurrence,
            leadDaysBefore,
            leadTimesDays,
            reminderMode,
            dueAtMs,
            dueAtIso: new Date(dueAtMs).toISOString(),
            isVital: Boolean(it.isVital),
            notes: typeof it.notes === 'string' && it.notes.trim() ? it.notes.trim().slice(0, 300) : undefined,
            explanation: (it.explanation ?? 'Cleaned by Dot').slice(0, 140),
            uncertainReason:
              typeof it.uncertainReason === 'string' && it.uncertainReason.trim()
                ? it.uncertainReason.trim().slice(0, 180)
                : undefined,
            selected: true,
          };
        });

      if (items.length === 0) {
        res.status(502).json({ error: 'Dot could not extract any items.' });
        return;
      }

      const clarificationQuestion =
        typeof parsed.clarificationQuestion === 'string' && parsed.clarificationQuestion.trim()
          ? parsed.clarificationQuestion.trim().slice(0, 200)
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
          : clarificationQuestion
          ? 'I picked the most likely reading — please confirm'
          : 'I cleaned this up for you';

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
      const message = err instanceof Error ? err.message : 'Dot AI request failed';
      if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED') || message.includes('quota')) {
        res.json({ fallback: true, source: 'rule' });
        return;
      }
      res.status(502).json({ error: message });
    }
  });

  if (!IS_PROD) {
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (
                  (id.endsWith('/vite/dist/client/client.mjs') || id.includes('@vite/client')) &&
                  code.includes('async connect(handlers) {')
                ) {
                  return {
                    code: code
                      .replace('async connect(handlers) {', 'async connect(handlers) { return;')
                      .replace('await wsTransport.disconnect();', '/* HMR WebSocket disabled */')
                      .replace('wsTransport.send(data);', '/* HMR WebSocket disabled */'),
                    map: null,
                  };
                }
                return undefined;
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Companion server listening on http://localhost:${PORT}`);
  });
}

void startServer();
