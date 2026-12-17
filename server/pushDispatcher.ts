import type * as webpush from 'web-push';
import { ensureVapidConfigured, sendWebPushNotification, type WebPushSendResult } from './vapid.js';
import type { ClientScheduleState, PushScheduleStore } from './pushStore.js';

export interface LocalWallClockParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
  dateKey: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  hhmm: string; // HH:MM
  lastDayOfMonth: number;
  startOfLocalDayNaiveUtcMs: number;
  usedIanaZone: boolean;
}

export interface DispatchSummary {
  evaluatedOwners: number;
  sent: number;
  removedStale: number;
  skippedDuplicates: number;
  failures: number;
  skippedUnconfigured: boolean;
}

export type PushSenderFn = (
  subscription: webpush.PushSubscription,
  payload: Record<string, unknown>
) => Promise<WebPushSendResult>;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getLocalWallClockParts(
  utcMs: number,
  ianaTimeZone?: string,
  fallbackOffsetMinutes: number = 0
): LocalWallClockParts {
  if (ianaTimeZone) {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: ianaTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hourCycle: 'h23',
      });
      const parts = fmt.formatToParts(new Date(utcMs));
      const map: Record<string, string> = {};
      for (const p of parts) {
        map[p.type] = p.value;
      }
      const year = parseInt(map.year || '', 10);
      const month = parseInt(map.month || '', 10);
      const day = parseInt(map.day || '', 10);
      const hour = parseInt(map.hour || '', 10) % 24;
      const minute = parseInt(map.minute || '', 10);
      const dayOfWeek = WEEKDAY_MAP[map.weekday || ''] ?? 0;

      if (
        Number.isFinite(year) &&
        Number.isFinite(month) &&
        Number.isFinite(day) &&
        Number.isFinite(hour) &&
        Number.isFinite(minute)
      ) {
        const yyyy = String(year).padStart(4, '0');
        const mm = String(month).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        const hh = String(hour).padStart(2, '0');
        const minStr = String(minute).padStart(2, '0');
        return {
          year,
          month,
          day,
          hour,
          minute,
          dayOfWeek,
          dateKey: `${yyyy}-${mm}-${dd}`,
          monthKey: `${yyyy}-${mm}`,
          hhmm: `${hh}:${minStr}`,
          lastDayOfMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
          startOfLocalDayNaiveUtcMs: Date.UTC(year, month - 1, day),
          usedIanaZone: true,
        };
      }
    } catch {
      // Invalid IANA zone string; fall back to numeric offset
    }
  }

  const offsetMin = Number.isFinite(fallbackOffsetMinutes) ? fallbackOffsetMinutes : 0;
  const localMs = utcMs - offsetMin * 60_000;
  const d = new Date(localMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const minStr = String(minute).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek: d.getUTCDay(),
    dateKey: `${yyyy}-${mm}-${dd}`,
    monthKey: `${yyyy}-${mm}`,
    hhmm: `${hh}:${minStr}`,
    lastDayOfMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
    startOfLocalDayNaiveUtcMs: Date.UTC(year, month - 1, day),
    usedIanaZone: false,
  };
}

export function resolveLocalTimeTodayUtcMs(
  localToday: LocalWallClockParts,
  targetHour: number,
  targetMinute: number,
  ianaTimeZone?: string,
  fallbackOffsetMinutes: number = 0
): number {
  const offsetMin = Number.isFinite(fallbackOffsetMinutes) ? fallbackOffsetMinutes : 0;
  let guessUtcMs =
    Date.UTC(localToday.year, localToday.month - 1, localToday.day, targetHour, targetMinute, 0, 0) +
    offsetMin * 60_000;

  if (localToday.usedIanaZone && ianaTimeZone) {
    const actual = getLocalWallClockParts(guessUtcMs, ianaTimeZone, offsetMin);
    const actualNaive =
      Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
    const desiredNaive =
      Date.UTC(localToday.year, localToday.month - 1, localToday.day, targetHour, targetMinute, 0, 0);
    const diffMs = actualNaive - desiredNaive;
    if (diffMs !== 0) {
      guessUtcMs -= diffMs;
    }
  }
  return guessUtcMs;
}

const MAX_RETRY_ATTEMPTS = 3;
// How late the outside scheduler may arrive and still deliver a reminder.
export const DELIVERY_GRACE_MS = 15 * 60_000;
const SENT_LOCK_MS = 8 * 86_400_000;

/** True from the target HH:MM until the grace period ends (same local day). */
function isDue(local: LocalWallClockParts, target: string): boolean {
  const [h, m] = target.split(':').map((n) => parseInt(n, 10));
  const lateMin = local.hour * 60 + local.minute - (h * 60 + m);
  return lateMin >= 0 && lateMin * 60_000 < DELIVERY_GRACE_MS;
}

export class PushDispatcher {
  private readonly store: PushScheduleStore;
  private readonly sender: PushSenderFn;
  private running = false;

  constructor(store: PushScheduleStore, sender: PushSenderFn = sendWebPushNotification) {
    this.store = store;
    this.sender = sender;
  }

  async dispatchDueNotifications(nowMs: number = Date.now()): Promise<DispatchSummary> {
    if (this.running) {
      return {
        evaluatedOwners: 0,
        sent: 0,
        removedStale: 0,
        skippedDuplicates: 0,
        failures: 0,
        skippedUnconfigured: false,
      };
    }

    if (this.sender === sendWebPushNotification && !ensureVapidConfigured()) {
      return {
        evaluatedOwners: 0,
        sent: 0,
        removedStale: 0,
        skippedDuplicates: 0,
        failures: 0,
        skippedUnconfigured: true,
      };
    }

    this.running = true;
    const summary: DispatchSummary = {
      evaluatedOwners: 0,
      sent: 0,
      removedStale: 0,
      skippedDuplicates: 0,
      failures: 0,
      skippedUnconfigured: false,
    };

    try {
      const owners = await this.store.listOwners();
      for (const state of owners) {
        if (!state.subscription || state.notificationPermissionGranted === false) continue;
        summary.evaluatedOwners += 1;
        try {
          await this.evaluateOwner(state, nowMs, summary);
        } catch (err: unknown) {
          summary.failures += 1;
          console.error('Reminder check failed for one device', err instanceof Error ? err.message : err);
        }
      }
      return summary;
    } finally {
      this.running = false;
    }
  }

  private async evaluateOwner(
    state: ClientScheduleState,
    nowMs: number,
    summary: DispatchSummary
  ): Promise<void> {
    if (!state.subscription) return;

    const local = getLocalWallClockParts(
      nowMs,
      state.ianaTimeZone,
      state.timezoneOffsetMinutes
    );
    const localHH = String(local.hour).padStart(2, '0');
    let stateDirty = false;
    let subscriptionStale = false;

    // "Done today" and snoozes sent on an earlier day must not silence today's routines.
    if (state.scheduleSyncedAtMs) {
      const synced = getLocalWallClockParts(state.scheduleSyncedAtMs, state.ianaTimeZone, state.timezoneOffsetMinutes);
      if (synced.dateKey !== local.dateKey) {
        state.routines = state.routines.map((r) => ({
          ...r,
          doneToday: false,
          snoozedUntilMs: undefined,
          lastSnoozedAtMs: undefined,
        }));
      }
    }

    const tryDispatchKey = async (key: string, payload: Record<string, unknown>): Promise<void> => {
      if (subscriptionStale || !state.subscription) return;
      const existing = state.deliveryLedger[key];
      if (existing?.sentAtMs) {
        summary.skippedDuplicates += 1;
        return;
      }
      if (existing?.nextRetryAtMs && existing.nextRetryAtMs > nowMs) {
        return;
      }
      if ((existing?.attempts ?? 0) >= MAX_RETRY_ATTEMPTS) {
        return;
      }

      if (!(await this.store.claimDelivery(state.ownerKey, key, nowMs))) {
        summary.skippedDuplicates += 1;
        return;
      }
      const result = await this.sender(state.subscription, payload);
      stateDirty = true;

      if (result.ok) {
        state.deliveryLedger[key] = {
          sentAtMs: nowMs,
          attempts: (existing?.attempts ?? 0) + 1,
          lastAttemptAtMs: nowMs,
        };
        summary.sent += 1;
        await this.store.settleDelivery(state.ownerKey, key, nowMs + SENT_LOCK_MS, nowMs);
        return;
      }

      if (result.stale) {
        subscriptionStale = true;
        summary.removedStale += 1;
        await this.store.removeSubscription(state.ownerKey, nowMs);
        return;
      }

      const attempts = (existing?.attempts ?? 0) + 1;
      state.deliveryLedger[key] = {
        attempts,
        lastAttemptAtMs: nowMs,
        nextRetryAtMs: nowMs + attempts * 30_000,
        lastErrorCode: result.code || 'PUSH_SEND_FAILED',
      };
      summary.failures += 1;
      await this.store.settleDelivery(state.ownerKey, key, nowMs + attempts * 30_000, nowMs);
    };

    // 1. Timed, Overdue, Plan-Ahead & Reminder-Mode Alerts
    for (const rem of state.reminders) {
      if (subscriptionStale) break;
      if (rem.status !== 'pending') continue;
      if (rem.snoozedUntilMs && rem.snoozedUntilMs > nowMs) continue;
      if (typeof rem.dueWindowEndMs === 'number' && rem.dueWindowEndMs > 0 && nowMs > rem.dueWindowEndMs) {
        continue;
      }

      if (rem.itemType === 'plan_ahead') {
        const remLocal = getLocalWallClockParts(
          rem.dueAtMs,
          state.ianaTimeZone,
          state.timezoneOffsetMinutes
        );
        const daysUntilDue = Math.round(
          (remLocal.startOfLocalDayNaiveUtcMs - local.startOfLocalDayNaiveUtcMs) / 86_400_000
        );
        const leadDays =
          Array.isArray(rem.leadTimesDays) && rem.leadTimesDays.length > 0
            ? Math.max(...rem.leadTimesDays, 0)
            : Math.max(1, rem.leadDaysBefore ?? 5);
        if (
          daysUntilDue >= 0 &&
          daysUntilDue <= leadDays &&
          (isDue(local, '08:30') || isDue(local, '19:00') || daysUntilDue === 0)
        ) {
          const paKey = `planahead:${rem.id}:${local.dateKey}:${localHH}`;
          const title =
            daysUntilDue === 0
              ? `Due today: ${rem.title}`
              : daysUntilDue === 2
              ? `In 2 days: ${rem.title}`
              : `Plan ahead (${daysUntilDue}d left): ${rem.title}`;
          const body = rem.notes ? `${rem.notes} · Tap Done when complete.` : 'Stays open until marked Done.';
          await tryDispatchKey(paKey, {
            kind: 'reminder',
            id: rem.id,
            title,
            body,
            tag: `planahead-${rem.id}-${local.dateKey}`,
            actions: [
              { action: 'done', title: 'Done' },
              { action: 'snooze', title: 'Snooze' },
            ],
          });
        }
      }

      if (rem.scope === 'week' || rem.scope === 'month' || rem.isBrainDumpTop3) {
        continue;
      }
      if (rem.todayMode === 'anytime') {
        continue;
      }

      if (rem.todayMode === 'before_time') {
        const freqMin = Math.max(1, Math.min(1440, rem.repeatFrequencyMinutes ?? 30));
        const freqMs = freqMin * 60_000;
        const isAdvanceMode = rem.triggerMode === 'advance' || rem.triggerMode === 'before_deadline';

        if (!isAdvanceMode) {
          // Exact time reminder (e.g., "in 3 minutes", "at 4:41 PM"): fire cleanly at dueAtMs
          if (nowMs >= rem.dueAtMs && nowMs - rem.dueAtMs < 12 * 3_600_000) {
            const firstWindowMs = Math.max(60_000, Math.min(freqMs, DELIVERY_GRACE_MS));
            if (nowMs - rem.dueAtMs < DELIVERY_GRACE_MS && nowMs - rem.dueAtMs < firstWindowMs) {
              const exactKey = `before-exact:${rem.id}:${rem.dueAtMs}`;
              await tryDispatchKey(exactKey, {
                kind: 'reminder',
                id: rem.id,
                title: `Reminder: ${rem.title}`,
                body: rem.notes || 'Scheduled reminder time reached. Tap Done or Snooze.',
                tag: `rem-${rem.id}`,
                renotify: true,
                actions: [
                  { action: 'done', title: 'Done' },
                  { action: 'snooze', title: 'Snooze' },
                ],
              });
            } else if ((rem.reminderMode ?? 'keep_nudging') === 'keep_nudging' && nowMs > rem.dueAtMs) {
              const overdueBase =
                rem.snoozedUntilMs && rem.snoozedUntilMs > rem.dueAtMs ? rem.snoozedUntilMs : rem.dueAtMs;
              const step = Math.floor((nowMs - overdueBase) / freqMs);
              if (step >= 1) {
                const key = `before-over:${rem.id}:${overdueBase}:step:${step}`;
                const overdueMin = Math.max(1, Math.floor((nowMs - rem.dueAtMs) / 60_000));
                await tryDispatchKey(key, {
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
          }
          continue;
        }

        if (nowMs > rem.dueAtMs && nowMs - rem.dueAtMs < 12 * 3_600_000) {
          const overdueBase =
            rem.snoozedUntilMs && rem.snoozedUntilMs > rem.dueAtMs ? rem.snoozedUntilMs : rem.dueAtMs;
          const step = Math.floor((nowMs - overdueBase) / freqMs);
          if (step >= 0) {
            const key = `before-over:${rem.id}:${overdueBase}:step:${step}`;
            const overdueMin = Math.max(1, Math.floor((nowMs - rem.dueAtMs) / 60_000));
            await tryDispatchKey(key, {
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
        } else if (nowMs <= rem.dueAtMs) {
          const startAnchor =
            rem.snoozedUntilMs && rem.snoozedUntilMs > (rem.clientCreatedAtMs ?? 0)
              ? rem.snoozedUntilMs
              : rem.clientCreatedAtMs || rem.dueAtMs;
          const step = Math.floor((nowMs - startAnchor) / freqMs);
          if (step >= 1) {
            const key = `before-pre:${rem.id}:${startAnchor}:step:${step}`;
            const minsLeft = Math.max(1, Math.round((rem.dueAtMs - nowMs) / 60_000));
            await tryDispatchKey(key, {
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
        continue;
      }

      const baseTrigger = typeof rem.triggerAtMs === 'number' && rem.triggerAtMs > 0 ? rem.triggerAtMs : rem.dueAtMs;
      const effectiveDue =
        rem.snoozedUntilMs && rem.snoozedUntilMs > baseTrigger ? rem.snoozedUntilMs : baseTrigger;
      const withinWindowOrDefault =
        typeof rem.dueWindowEndMs === 'number' && rem.dueWindowEndMs > 0
          ? nowMs <= rem.dueWindowEndMs
          : nowMs - effectiveDue < 12 * 3_600_000;

      if (effectiveDue <= nowMs && withinWindowOrDefault) {
        const overdueMin = Math.floor((nowMs - rem.dueAtMs) / 60_000);
        const mode = rem.reminderMode ?? (rem.isVital ? 'keep_nudging' : 'once');
        if (rem.isVital && state.alarmStyleEnabled) {
          const alarmStep = Math.floor((nowMs - effectiveDue) / (3 * 60_000));
          if (alarmStep >= 0 && alarmStep < 5) {
            const key = `alarm:${rem.id}:${effectiveDue}:step:${alarmStep}`;
            await tryDispatchKey(key, {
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
        } else if (mode === 'keep_nudging') {
          const repeatStep = Math.floor((nowMs - effectiveDue) / (15 * 60_000));
          const key = `rem:${rem.id}:${effectiveDue}:step:${repeatStep}`;
          const isOverdue = overdueMin >= 1;
          await tryDispatchKey(key, {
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
        } else if (mode === 'daily_until_done') {
          const key = `rem:${rem.id}:${effectiveDue}:day:${local.dateKey}`;
          if (nowMs - effectiveDue < DELIVERY_GRACE_MS || isDue(local, '09:00')) {
            await tryDispatchKey(key, {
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
          const key = `rem:${rem.id}:${effectiveDue}:once`;
          await tryDispatchKey(key, {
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

    // 2. Fixed daily routines with repeat interval escalation & snooze pause (DST-aware)
    for (const routine of state.routines) {
      if (subscriptionStale) break;
      if (!routine.active || routine.doneToday) continue;
      if (routine.snoozedUntilMs && routine.snoozedUntilMs > nowMs) continue;

      const [rH, rM] = routine.timeOfDay.split(':').map((n) => parseInt(n, 10));
      if (!Number.isFinite(rH) || !Number.isFinite(rM)) continue;

      const scheduledUtcMs = resolveLocalTimeTodayUtcMs(
        local,
        rH,
        rM,
        state.ianaTimeZone,
        state.timezoneOffsetMinutes
      );
      if (nowMs < scheduledUtcMs) continue;

      const intervalMs = Math.max(1, routine.repeatIntervalMinutes) * 60_000;
      const baseMs =
        routine.snoozedUntilMs && routine.snoozedUntilMs > scheduledUtcMs
          ? routine.snoozedUntilMs
          : routine.lastSnoozedAtMs && routine.lastSnoozedAtMs > scheduledUtcMs
          ? routine.lastSnoozedAtMs
          : scheduledUtcMs;

      const elapsedSteps = Math.floor((nowMs - baseMs) / intervalMs);
      if (elapsedSteps >= 0 && nowMs - (baseMs + elapsedSteps * intervalMs) < Math.min(intervalMs, DELIVERY_GRACE_MS)) {
        const key = `rt:${routine.id}:${local.dateKey}:step:${elapsedSteps}:${baseMs}`;
        const snoozeMins = routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes;
        await tryDispatchKey(key, {
          kind: 'routine',
          id: routine.id,
          title: `Routine Check-In: Have you done ${routine.title}?`,
          body: `Daily routine (${routine.timeOfDay}) · Tap Done or Snooze.`,
          tag: `rt-${routine.id}-${local.dateKey}`,
          actions: [
            { action: 'done', title: 'Done' },
            { action: 'snooze', title: `Snooze (${snoozeMins}m)` },
          ],
        });
      }
    }

    // 3. Morning Briefing
    if (!subscriptionStale && state.morningBriefingEnabled !== false && isDue(local, state.morningBriefingTime)) {
      const briefingKey = `briefing:${local.dateKey}:${state.morningBriefingTime}`;
      const vitalTasks = state.reminders.filter((r) => r.status === 'pending').slice(0, 4);
      const activeRoutines = state.routines.filter((r) => r.active && !r.doneToday).slice(0, 4);
      const parts: string[] = [];
      if (vitalTasks.length > 0) {
        parts.push(`Tasks: ${vitalTasks.map((t) => t.title).join(', ')}`);
      }
      if (activeRoutines.length > 0) {
        parts.push(`Routines: ${activeRoutines.map((r) => `${r.title} (${r.timeOfDay})`).join(', ')}`);
      }
      await tryDispatchKey(briefingKey, {
        kind: 'briefing',
        title: 'Morning Plan · Today’s Overview',
        body: parts.length > 0 ? parts.join(' · ') : 'Open Companion to capture your priorities for today.',
        tag: `briefing-${local.dateKey}`,
      });
    }

    // 4. Planner scheduled reminders & Today/Week/Month cadence nudges
    if (!subscriptionStale) {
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
      const monthDaysLeft = Math.max(0, local.lastDayOfMonth - local.day);
      const monthSummaryBody =
        monthTotal > 0
          ? `Month goals ${monthDone}/${monthTotal}, ${monthDaysLeft} ${monthDaysLeft === 1 ? 'day' : 'days'} left.`
          : `${openMonthCount} month ${openMonthCount === 1 ? 'item' : 'items'} open, ${monthDaysLeft} ${monthDaysLeft === 1 ? 'day' : 'days'} left.`;

      const nudgeSlot = ['08:00', '14:00', '19:00'].find((slot) => isDue(local, slot));
      if (openTodayCount > 0 && nudgeSlot) {
        const nudgeKey = `planner:today_nudge:${local.dateKey}:${nudgeSlot}`;
        const title =
          nudgeSlot === '08:00'
            ? `Morning check-in (${openTodayCount} for today)`
            : nudgeSlot === '14:00'
            ? `Afternoon check-in (${openTodayCount} left today)`
            : `Evening check-in (${openTodayCount} open before midnight)`;
        await tryDispatchKey(nudgeKey, {
          kind: 'planner',
          id: `today_nudge_${localHH}`,
          title,
          body: 'Items stay open until midnight — tap to review Today.',
          tag: `planner-today-nudge-${local.dateKey}-${localHH}`,
        });
      }

      if (local.dayOfWeek === 1 && isDue(local, '08:00')) {
        await tryDispatchKey(`planner:week_monday:${local.dateKey}`, {
          kind: 'planner',
          id: 'week_monday',
          title: 'Set your week',
          body:
            openWeekCount > 0
              ? `${openWeekCount} weekly items ready in Brain Dump & Week.`
              : 'Pick your week goals in Today → Week.',
          tag: `planner-week-monday-${local.dateKey}`,
        });
      }

      if (local.dayOfWeek === 3 && isDue(local, '12:00') && openWeekCount > 0) {
        await tryDispatchKey(`planner:week_wed:${local.dateKey}`, {
          kind: 'planner',
          id: 'week_wednesday',
          title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
          body: 'Midweek summary: review your Brain Dump and Week goals.',
          tag: `planner-week-wed-${local.dateKey}`,
        });
      }

      if (local.dayOfWeek === 5 && isDue(local, '17:00') && openWeekCount > 0) {
        await tryDispatchKey(`planner:week_fri:${local.dateKey}`, {
          kind: 'planner',
          id: 'week_friday',
          title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
          body: 'Friday summary: finish key Brain Dump & Week items before Sunday night.',
          tag: `planner-week-fri-${local.dateKey}`,
        });
      }

      if (local.dayOfWeek === 6 && isDue(local, '17:00') && openWeekCount > 0) {
        await tryDispatchKey(`planner:week_sat:${local.dateKey}`, {
          kind: 'planner',
          id: 'week_saturday',
          title: `Your week ends tomorrow, ${openWeekCount} ${openWeekCount === 1 ? 'item' : 'items'} left.`,
          body: 'Your week window ends Sunday night — review Brain Dump & Week.',
          tag: `planner-week-sat-${local.dateKey}`,
        });
      }

      if ((local.day === 8 || local.day === 15 || local.day === 22) && isDue(local, '09:00')) {
        await tryDispatchKey(`planner:month_checkin:${local.monthKey}:${local.day}`, {
          kind: 'planner',
          id: local.day === 15 ? 'month_halfway' : `month_checkin_${local.day}`,
          title:
            monthTotal > 0
              ? `Month goals ${monthDone}/${monthTotal}, ${monthDaysLeft} days left`
              : 'Month progress check-in',
          body: monthSummaryBody,
          tag: `planner-month-checkin-${local.monthKey}-${local.day}`,
        });
      }

      if (local.day === Math.max(2, local.lastDayOfMonth - 3) && isDue(local, '09:00')) {
        await tryDispatchKey(`planner:month_3d:${local.monthKey}`, {
          kind: 'planner',
          id: 'month_three_days_left',
          title: '3 days left this month',
          body: monthSummaryBody,
          tag: `planner-month-3d-${local.monthKey}`,
        });
      }

      if (local.day === local.lastDayOfMonth && isDue(local, '18:00')) {
        await tryDispatchKey(`planner:month_end:${local.monthKey}`, {
          kind: 'planner',
          id: 'month_end',
          title: 'Month-end review',
          body: 'Last day of the month! Reflect on your wins in Today → Month.',
          tag: `planner-month-end-${local.monthKey}`,
        });
      }

      if (state.planTomorrowEnabled && isDue(local, state.planTomorrowTime)) {
        await tryDispatchKey(`planner:plan_tomorrow:${local.dateKey}:${state.planTomorrowTime}`, {
          kind: 'planner',
          id: 'plan_tomorrow',
          title: 'Plan tomorrow',
          body: 'Take 2 minutes to set tomorrow’s quick wins and priorities.',
          tag: `planner-plan-tomorrow-${local.dateKey}`,
        });
      }

      if (state.sundayResetReminderEnabled && local.dayOfWeek === 0 && isDue(local, '18:00')) {
        await tryDispatchKey(`planner:sunday_reset:${local.dateKey}`, {
          kind: 'planner',
          id: 'sunday_reset',
          title: 'Reset your week: brain dump and week goals',
          body: 'Open Week view to reflect on last week, sort your brain dump, and set goals.',
          tag: `planner-sunday-reset-${local.dateKey}`,
        });
      }

      if (state.monthGoalsReminderEnabled && local.day === 1 && isDue(local, '08:00')) {
        await tryDispatchKey(`planner:month_goals:${local.monthKey}`, {
          kind: 'planner',
          id: 'month_goals',
          title: 'Set your month goals.',
          body: 'New month! Pick up to 10 big goals in Today → Month.',
          tag: `planner-month-goals-${local.monthKey}`,
        });
      }
    }

    if (stateDirty && !subscriptionStale) {
      await this.store.saveDeliveryLedger(state, nowMs);
    }
  }
}
