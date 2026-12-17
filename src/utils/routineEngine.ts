import type {
  BrainDumpCategory,
  BrainDumpItem,
  Challenge30State,
  DueRoutinePrompt,
  ItemScope,
  MonthGoalItem,
  MoodLevel,
  NextReminderPreviewItem,
  QuickWinItem,
  RecurrenceCycle,
  ReminderItem,
  RoutineItem,
  RoutineLogItem,
  UserPreferences,
} from '../types/companion';

export interface RoutineColorOption {
  hex: string;
  name: string;
  softBg: string;
}

export const ROUTINE_COLORS: RoutineColorOption[] = [
  { hex: '#2563EB', name: 'Sky Blue', softBg: '#DBEAFE' },
  { hex: '#0D9488', name: 'Ocean Teal', softBg: '#CCFBF1' },
  { hex: '#7C3AED', name: 'Iris Violet', softBg: '#EDE9FE' },
  { hex: '#E11D48', name: 'Berry Rose', softBg: '#FFE4E6' },
  { hex: '#4F46E5', name: 'Indigo', softBg: '#E0E7FF' },
  { hex: '#D97706', name: 'Warm Gold', softBg: '#FEF3C7' },
];

export const MILESTONE_DAYS = [3, 7, 14, 30, 100] as const;

export function getRoutineColorOption(hex?: string): RoutineColorOption {
  return ROUTINE_COLORS.find((c) => c.hex.toLowerCase() === (hex || '').toLowerCase()) ?? ROUTINE_COLORS[0];
}

export function getLocalDateKey(ms: number = Date.now()): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getMonthKey(ms: number = Date.now()): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function isSundayDateKey(dateKey: string): boolean {
  const [y, m, d] = dateKey.split('-').map((n) => parseInt(n, 10));
  if (!y || !m || !d) return false;
  return new Date(y, m - 1, d, 12, 0, 0, 0).getDay() === 0;
}

export function isSundayMs(ms: number = Date.now()): boolean {
  return new Date(ms).getDay() === 0;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalDateKey(dt.getTime());
}

export function parseTimeOfDay(hhmm: string): { hours: number; minutes: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return { hours: 9, minutes: 0 };
  return {
    hours: parseInt(match[1], 10),
    minutes: parseInt(match[2], 10),
  };
}

export function getScheduledMsForDateKey(hhmm: string, dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map((n) => parseInt(n, 10));
  const { hours, minutes } = parseTimeOfDay(hhmm);
  const dt = new Date(y, m - 1, d, hours, minutes, 0, 0);
  return dt.getTime();
}

export function getTodayScheduledMs(hhmm: string, nowMs: number = Date.now()): number {
  const { hours, minutes } = parseTimeOfDay(hhmm);
  const d = new Date(nowMs);
  d.setHours(hours, minutes, 0, 0);
  return d.getTime();
}

export function formatTimeOfDay12h(hhmm: string): string {
  const { hours, minutes } = parseTimeOfDay(hhmm);
  const period = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${String(minutes).padStart(2, '0')} ${period}`;
}

export function formatClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function isItemSnoozedInFuture(snoozedUntilMs: number | undefined, nowMs: number = Date.now()): boolean {
  return typeof snoozedUntilMs === 'number' && snoozedUntilMs > nowMs;
}

export function formatOverdueDuration(dueMs: number, nowMs: number = Date.now()): string {
  const diffMin = Math.max(1, Math.floor((nowMs - dueMs) / 60_000));
  if (diffMin < 60) {
    return `Overdue by ${diffMin} min`;
  }
  if (diffMin < 24 * 60) {
    const hours = Math.floor(diffMin / 60);
    const remMin = diffMin % 60;
    return remMin === 0 ? `Overdue by ${hours} hr` : `Overdue by ${hours}h ${remMin}m`;
  }
  const days = Math.floor(diffMin / (24 * 60));
  return `Overdue by ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function computeNextEscalationMs(
  scheduledMs: number,
  attempts: number,
  repeatIntervalMinutes: number
): number {
  const intervalMs = Math.max(1, repeatIntervalMinutes) * 60_000;
  return scheduledMs + Math.max(0, attempts) * intervalMs;
}

export function evaluateDueRoutines(
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now()
): DueRoutinePrompt[] {
  const dateKey = getLocalDateKey(nowMs);
  const prompts: DueRoutinePrompt[] = [];

  for (const routine of routines) {
    if (!routine.active) continue;
    const todayLog = logs.find((l) => l.routineId === routine.id && l.dateKey === dateKey);
    if (todayLog?.status === 'done' || todayLog?.status === 'missed' || todayLog?.status === 'skipped') {
      continue;
    }

    const scheduledMs = getTodayScheduledMs(routine.timeOfDay, nowMs);
    const attempts = todayLog?.attempts ?? 0;

    let nextPromptMs: number;
    if (todayLog && todayLog.status === 'snoozed' && todayLog.snoozedUntilMs && todayLog.snoozedUntilMs > 0) {
      nextPromptMs = todayLog.snoozedUntilMs;
    } else if (todayLog && todayLog.status === 'snoozed' && todayLog.respondedAtMs > 0) {
      nextPromptMs = todayLog.respondedAtMs + routine.repeatIntervalMinutes * 60_000;
    } else {
      nextPromptMs = computeNextEscalationMs(scheduledMs, attempts, routine.repeatIntervalMinutes);
    }

    const isDueNow = nowMs >= scheduledMs && nowMs >= nextPromptMs;
    prompts.push({
      routine,
      log: todayLog,
      attempts,
      scheduledMs,
      nextPromptMs,
      isDueNow,
    });
  }

  return prompts.sort((a, b) => a.scheduledMs - b.scheduledMs);
}

export function isSameLocalDay(msA: number, msB: number): boolean {
  return getLocalDateKey(msA) === getLocalDateKey(msB);
}

export interface WeekDaySlot {
  dateKey: string;
  dayShort: string;
  dayNumber: number;
  ms: number;
  isToday: boolean;
}

export function getWeekDaysMonToSun(referenceMs: number = Date.now()): WeekDaySlot[] {
  const todayKey = getLocalDateKey(Date.now());
  const d = new Date(referenceMs);
  d.setHours(12, 0, 0, 0);
  const dayOfWeek = d.getDay(); // 0 Sun .. 6 Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);

  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const slots: WeekDaySlot[] = [];
  for (let i = 0; i < 7; i++) {
    const slot = new Date(monday);
    slot.setDate(monday.getDate() + i);
    const dateKey = getLocalDateKey(slot.getTime());
    slots.push({
      dateKey,
      dayShort: labels[i],
      dayNumber: slot.getDate(),
      ms: slot.getTime(),
      isToday: dateKey === todayKey,
    });
  }
  return slots;
}

export function getWeekKeyMonday(referenceMs: number = Date.now()): string {
  return getWeekDaysMonToSun(referenceMs)[0].dateKey;
}

export function computeRoutineStreak(
  routineId: string,
  logs: RoutineLogItem[],
  nowMs: number = Date.now(),
  sundayRestEnabled: boolean = true
): number {
  const statusByDate = new Map<string, RoutineLogItem['status']>();
  for (const log of logs) {
    if (log.routineId === routineId) {
      statusByDate.set(log.dateKey, log.status);
    }
  }
  if (statusByDate.size === 0) return 0;

  const cursor = new Date(nowMs);
  cursor.setHours(12, 0, 0, 0);

  const todayKey = getLocalDateKey(cursor.getTime());
  const todayStatus = statusByDate.get(todayKey);
  if (todayStatus !== 'done') {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const key = getLocalDateKey(cursor.getTime());
    const st = statusByDate.get(key);
    if (st === 'done') {
      streak++;
    } else if (st === 'skipped') {
      // Skip day keeps the streak alive without breaking
    } else if (sundayRestEnabled && isSundayDateKey(key)) {
      // Sunday is a rest & reset day and never breaks a streak
    } else {
      break;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export interface HeatmapDayCell {
  dateKey: string;
  state: 'done' | 'missed' | 'skipped' | 'rest' | 'pending' | 'future' | 'before';
  isToday: boolean;
}

export interface RoutineStats {
  currentStreak: number;
  bestStreak: number;
  skipsUsedThisWeek: number;
  skipsRemainingThisWeek: number;
  canUseSkipToday: boolean;
  todayStatus: RoutineLogItem['status'] | 'pending';
  consistencyPercent: number;
  doneCountInWindow: number;
  missedCountInWindow: number;
  heatmapDays: HeatmapDayCell[];
  eveningStreakWarning: string | null;
  brokenEncouragement: string | null;
}

export function getMilestoneHit(newStreak: number, prevStreak: number): number | null {
  for (let i = MILESTONE_DAYS.length - 1; i >= 0; i--) {
    const milestone = MILESTONE_DAYS[i];
    if (newStreak >= milestone && prevStreak < milestone) {
      return milestone;
    }
  }
  return null;
}

export function computeRoutineStats(
  routine: RoutineItem,
  logs: RoutineLogItem[],
  nowMs: number = Date.now(),
  sundayRestEnabled: boolean = true
): RoutineStats {
  const routineLogs = logs.filter((l) => l.routineId === routine.id);
  const logByDate = new Map<string, RoutineLogItem>();
  for (const log of routineLogs) {
    logByDate.set(log.dateKey, log);
  }

  const todayKey = getLocalDateKey(nowMs);
  const createdKey = getLocalDateKey(routine.clientCreatedAtMs || nowMs);
  const todayLog = logByDate.get(todayKey);
  const todayStatus: RoutineLogItem['status'] | 'pending' = todayLog?.status ?? 'pending';

  const currentStreak = computeRoutineStreak(routine.id, logs, nowMs, sundayRestEnabled);

  // Best streak chronologically across all recorded logs + today
  const sortedDates = Array.from(logByDate.keys()).sort();
  let bestStreak = currentStreak;
  if (sortedDates.length > 0) {
    const startKey = sortedDates[0] < createdKey ? sortedDates[0] : createdKey;
    let cursorKey = startKey;
    let run = 0;
    for (let i = 0; i < 400 && cursorKey <= todayKey; i++) {
      const st = logByDate.get(cursorKey)?.status;
      if (st === 'done') {
        run++;
        if (run > bestStreak) bestStreak = run;
      } else if (st === 'skipped' || (sundayRestEnabled && isSundayDateKey(cursorKey))) {
        // Skip or Sunday rest keeps streak alive
      } else if (cursorKey < todayKey) {
        run = 0;
      }
      cursorKey = addDaysToDateKey(cursorKey, 1);
    }
  }

  // Skips used in current Mon-Sun week
  const weekDays = getWeekDaysMonToSun(nowMs);
  const skipsUsedThisWeek = weekDays.filter((slot) => logByDate.get(slot.dateKey)?.status === 'skipped').length;
  const skipsRemainingThisWeek = Math.max(0, 1 - skipsUsedThisWeek);
  const canUseSkipToday =
    routine.active && skipsRemainingThisWeek > 0 && todayStatus !== 'done' && todayStatus !== 'skipped';

  // 12-week Mon-Sun grid ending on this week's Sunday (84 cells)
  const weekSundayKey = weekDays[6].dateKey;
  const gridStartKey = addDaysToDateKey(weekSundayKey, -83);
  const heatmapDays: HeatmapDayCell[] = [];
  let doneCountInWindow = 0;
  let missedCountInWindow = 0;

  let cursor = gridStartKey;
  for (let i = 0; i < 84; i++) {
    const isToday = cursor === todayKey;
    const log = logByDate.get(cursor);
    let state: HeatmapDayCell['state'];

    if (cursor > todayKey) {
      state = 'future';
    } else if (log?.status === 'done') {
      state = 'done';
      doneCountInWindow++;
    } else if (log?.status === 'skipped') {
      state = 'skipped';
    } else if (sundayRestEnabled && isSundayDateKey(cursor) && (cursor >= createdKey || isToday)) {
      state = 'rest';
    } else if (log?.status === 'missed') {
      state = 'missed';
      missedCountInWindow++;
    } else if (cursor < createdKey) {
      state = 'before';
    } else if (isToday) {
      state = 'pending';
    } else {
      state = 'missed';
      missedCountInWindow++;
    }

    heatmapDays.push({ dateKey: cursor, state, isToday });
    cursor = addDaysToDateKey(cursor, 1);
  }

  const totalEligible = doneCountInWindow + missedCountInWindow;
  const consistencyPercent = totalEligible === 0 ? (todayStatus === 'done' ? 100 : 0) : Math.round((doneCountInWindow / totalEligible) * 100);

  const hour = new Date(nowMs).getHours();
  const isTodaySundayRest = sundayRestEnabled && isSundayDateKey(todayKey);
  const eveningStreakWarning =
    routine.active &&
    !isTodaySundayRest &&
    hour >= 18 &&
    todayStatus !== 'done' &&
    todayStatus !== 'skipped' &&
    currentStreak > 0
      ? `Finish before midnight to keep your ${currentStreak}-day streak.`
      : null;

  const brokenEncouragement =
    routine.active &&
    !isTodaySundayRest &&
    currentStreak === 0 &&
    bestStreak > 0 &&
    todayStatus !== 'done' &&
    todayStatus !== 'skipped'
      ? `Fresh start today! Your best was ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'} — one tap starts a new streak.`
      : null;

  return {
    currentStreak,
    bestStreak,
    skipsUsedThisWeek,
    skipsRemainingThisWeek,
    canUseSkipToday,
    todayStatus,
    consistencyPercent,
    doneCountInWindow,
    missedCountInWindow,
    heatmapDays,
    eveningStreakWarning,
    brokenEncouragement,
  };
}

export function getSmartSnoozeSuggestion(
  usageCounts: Record<string, number> | undefined,
  fallbackMinutes: number = 15
): number {
  if (!usageCounts) return fallbackMinutes;
  let bestMin = fallbackMinutes;
  let bestScore = 0;
  for (const [minKey, count] of Object.entries(usageCounts)) {
    const mins = parseInt(minKey, 10);
    if (!Number.isFinite(mins) || mins < 1) continue;
    if (count > bestScore) {
      bestScore = count;
      bestMin = mins;
    }
  }
  return bestMin;
}

export interface SnoozePresetOption {
  id: string;
  label: string;
  sublabel: string;
  targetMs: number;
  minutesBucket: number;
}

export function getSnoozePresets(nowMs: number = Date.now()): SnoozePresetOption[] {
  const tonight = new Date(nowMs);
  tonight.setHours(20, 0, 0, 0);
  if (tonight.getTime() <= nowMs + 5 * 60_000) {
    tonight.setDate(tonight.getDate() + 1);
  }
  const tonightMinutes = Math.max(5, Math.round((tonight.getTime() - nowMs) / 60_000));

  const tomorrowMorning = new Date(nowMs);
  tomorrowMorning.setDate(tomorrowMorning.getDate() + 1);
  tomorrowMorning.setHours(8, 0, 0, 0);
  const tomorrowMinutes = Math.max(30, Math.round((tomorrowMorning.getTime() - nowMs) / 60_000));

  return [
    {
      id: '10m',
      label: '10 min',
      sublabel: formatClockTime(nowMs + 10 * 60_000),
      targetMs: nowMs + 10 * 60_000,
      minutesBucket: 10,
    },
    {
      id: '30m',
      label: '30 min',
      sublabel: formatClockTime(nowMs + 30 * 60_000),
      targetMs: nowMs + 30 * 60_000,
      minutesBucket: 30,
    },
    {
      id: '60m',
      label: '1 hour',
      sublabel: formatClockTime(nowMs + 60 * 60_000),
      targetMs: nowMs + 60 * 60_000,
      minutesBucket: 60,
    },
    {
      id: 'tonight',
      label: 'Tonight 8 PM',
      sublabel: tonight.toLocaleDateString([], { weekday: 'short' }),
      targetMs: tonight.getTime(),
      minutesBucket: tonightMinutes,
    },
    {
      id: 'tomorrow',
      label: 'Tomorrow morning',
      sublabel: '8:00 AM',
      targetMs: tomorrowMorning.getTime(),
      minutesBucket: tomorrowMinutes,
    },
  ];
}

export function isTodayTimelineReminder(rem: ReminderItem): boolean {
  return (rem.scope ?? 'today') === 'today' && !rem.isBrainDumpTop3;
}

export function isTodayItemOverdue(rem: ReminderItem, nowMs: number = Date.now()): boolean {
  if (!isTodayTimelineReminder(rem)) return false;
  if (rem.status !== 'pending') return false;
  if (isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs)) return false;
  if (rem.todayMode === 'anytime') return false;
  const deadlineMs = rem.deadlineAtMs ?? rem.dueAtMs;
  return deadlineMs < nowMs;
}

export function computeTotalOpenWeekCount(
  reminders: ReminderItem[],
  brainDumpItems: BrainDumpItem[] = [],
  nowMs: number = Date.now()
): number {
  const currentWeekKey = getWeekKeyMonday(nowMs);
  const openWeekReminders = reminders.filter(
    (r) => r.scope === 'week' && !r.isBrainDumpTop3 && r.status === 'pending'
  ).length;
  const openBrainDump = brainDumpItems.filter(
    (b) => !b.done && (!b.weekKey || b.weekKey === currentWeekKey)
  ).length;
  return openWeekReminders + openBrainDump;
}

export function computeDueWindowEndMs(scope: ItemScope = 'today', referenceMs: number = Date.now()): number {
  const dt = new Date(referenceMs);
  if (scope === 'today') {
    dt.setHours(23, 59, 59, 999);
    return dt.getTime();
  }
  if (scope === 'week') {
    const dayOfWeek = dt.getDay(); // 0 = Sun .. 6 = Sat
    const diffToSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    dt.setDate(dt.getDate() + diffToSunday);
    dt.setHours(23, 59, 59, 999);
    return dt.getTime();
  }
  // month -> last day of that month at 23:59:59.999
  return new Date(dt.getFullYear(), dt.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
}

export function formatDueWindowLabel(
  scope: ItemScope = 'today',
  dueWindowEndMs?: number,
  referenceMs: number = Date.now()
): string {
  if (scope === 'today') return 'Ends midnight';
  if (scope === 'week') return 'Ends Sunday night';
  const endMs = dueWindowEndMs ?? computeDueWindowEndMs('month', referenceMs);
  const label = new Date(endMs).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Ends ${label}`;
}

export function getRecurrencePeriodKey(
  recurrence: RecurrenceCycle = 'none',
  scope: ItemScope = 'today',
  nowMs: number = Date.now()
): string {
  const eff =
    recurrence !== 'none'
      ? recurrence
      : scope === 'month'
      ? 'monthly'
      : scope === 'week'
      ? 'weekly'
      : 'daily';
  if (eff === 'monthly') return getMonthKey(nowMs);
  if (eff === 'weekly') return getWeekKeyMonday(nowMs);
  return getLocalDateKey(nowMs);
}

export function advanceDueDateForCurrentPeriod(
  dueAtMs: number,
  recurrence: RecurrenceCycle,
  scope: ItemScope,
  nowMs: number
): { nextDueAtMs: number; nextWindowEndMs: number; nextPeriodKey: string } {
  const eff: RecurrenceCycle =
    recurrence !== 'none'
      ? recurrence
      : scope === 'month'
      ? 'monthly'
      : scope === 'week'
      ? 'weekly'
      : 'daily';

  const orig = new Date(dueAtMs);
  const curr = new Date(nowMs);
  let target = new Date(curr);

  if (eff === 'daily') {
    target.setHours(orig.getHours(), orig.getMinutes(), 0, 0);
  } else if (eff === 'weekly') {
    const origDow = (orig.getDay() + 6) % 7; // 0 Mon .. 6 Sun
    const monKey = getWeekKeyMonday(nowMs);
    const [y, m, d] = monKey.split('-').map((n) => parseInt(n, 10));
    target = new Date(y, m - 1, d + origDow, orig.getHours(), orig.getMinutes(), 0, 0);
  } else {
    const maxDays = new Date(curr.getFullYear(), curr.getMonth() + 1, 0).getDate();
    const day = Math.min(orig.getDate(), maxDays);
    target = new Date(curr.getFullYear(), curr.getMonth(), day, orig.getHours(), orig.getMinutes(), 0, 0);
  }

  return {
    nextDueAtMs: target.getTime(),
    nextWindowEndMs: computeDueWindowEndMs(scope, target.getTime()),
    nextPeriodKey: getRecurrencePeriodKey(eff, scope, nowMs),
  };
}

export function incrementCountedReminder(
  rem: ReminderItem,
  delta: number,
  nowMs: number = Date.now()
): ReminderItem {
  const target = Math.max(1, rem.targetCount ?? 1);
  const current = Math.max(0, Math.min(target, (rem.currentCount ?? 0) + delta));
  const nextStatus: ReminderItem['status'] = current >= target ? 'done' : 'pending';
  return {
    ...rem,
    currentCount: current,
    targetCount: target,
    status: nextStatus,
    snoozedUntilMs: nextStatus === 'done' ? undefined : rem.snoozedUntilMs,
    pendingSync: true,
    clientUpdatedAtMs: nowMs,
  };
}

export function shouldAllowAiForContent(
  kind: 'capture' | 'gratitude',
  aiAllowGratitude?: boolean
): boolean {
  if (kind === 'gratitude') {
    return Boolean(aiAllowGratitude);
  }
  return true;
}

export function rolloverEndOfDayMissedItems(
  reminders: ReminderItem[],
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now(),
  sundayRestEnabled: boolean = true
): {
  changed: boolean;
  nextReminders: ReminderItem[];
  nextLogs: RoutineLogItem[];
  updatedReminderIds: string[];
  updatedLogIds: string[];
} {
  const todayKey = getLocalDateKey(nowMs);
  const updatedReminderIds: string[] = [];
  const updatedLogIds: string[] = [];

  const nextReminders = reminders.map((rem) => {
    const scope: ItemScope = rem.scope ?? 'today';
    const isRepeating =
      rem.itemType === 'repeating' ||
      (rem.itemType === 'plan_ahead' && rem.recurrence && rem.recurrence !== 'none');

    if (isRepeating) {
      const effRecurrence: RecurrenceCycle =
        rem.recurrence && rem.recurrence !== 'none'
          ? rem.recurrence
          : scope === 'month'
          ? 'monthly'
          : scope === 'week'
          ? 'weekly'
          : 'daily';
      const currentPeriodKey = getRecurrencePeriodKey(effRecurrence, scope, nowMs);
      const itemPeriodKey =
        rem.lastResetPeriodKey || getRecurrencePeriodKey(effRecurrence, scope, rem.dueAtMs);
      const windowEndMs = rem.dueWindowEndMs ?? computeDueWindowEndMs(scope, rem.dueAtMs);

      if (currentPeriodKey > itemPeriodKey || nowMs > windowEndMs) {
        const advanced = advanceDueDateForCurrentPeriod(rem.dueAtMs, effRecurrence, scope, nowMs);
        updatedReminderIds.push(rem.id);
        return {
          ...rem,
          status: 'pending' as const,
          dueAtMs: advanced.nextDueAtMs,
          dueAtIso: new Date(advanced.nextDueAtMs).toISOString(),
          dueWindowEndMs: advanced.nextWindowEndMs,
          lastResetPeriodKey: advanced.nextPeriodKey,
          currentCount: rem.targetCount ? 0 : rem.currentCount,
          snoozedUntilMs: undefined,
          pendingSync: true,
          clientUpdatedAtMs: nowMs,
        };
      }
      return rem;
    }

    if (rem.status !== 'pending') return rem;
    if (isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs)) return rem;
    const windowEndMs = rem.dueWindowEndMs ?? computeDueWindowEndMs(scope, rem.dueAtMs);
    if (nowMs > windowEndMs) {
      updatedReminderIds.push(rem.id);
      return {
        ...rem,
        status: 'missed' as const,
        pendingSync: true,
        clientUpdatedAtMs: nowMs,
      };
    }
    return rem;
  });

  const nextLogs = [...logs];
  const logIndexByKey = new Map<string, number>();
  nextLogs.forEach((l, idx) => {
    logIndexByKey.set(`${l.routineId}__${l.dateKey}`, idx);
  });

  for (const routine of routines) {
    if (!routine.active) continue;
    const createdKey = getLocalDateKey(routine.clientCreatedAtMs || nowMs);
    const lookbackStartKey = addDaysToDateKey(todayKey, -14);
    const startKey = createdKey > lookbackStartKey ? createdKey : lookbackStartKey;

    let cursor = startKey;
    for (let i = 0; i < 15 && cursor < todayKey; i++) {
      if (sundayRestEnabled && isSundayDateKey(cursor)) {
        cursor = addDaysToDateKey(cursor, 1);
        continue;
      }
      const compositeKey = `${routine.id}__${cursor}`;
      const existingIdx = logIndexByKey.get(compositeKey);
      if (existingIdx === undefined) {
        const logId = `log_${routine.id}_${cursor}`;
        const missedLog: RoutineLogItem = {
          id: logId,
          ownerId: routine.ownerId,
          routineId: routine.id,
          routineTitle: routine.title,
          dateKey: cursor,
          scheduledTime: routine.timeOfDay,
          status: 'missed',
          attempts: 0,
          respondedAtMs: getScheduledMsForDateKey(routine.timeOfDay, cursor),
          pendingSync: true,
          clientCreatedAtMs: nowMs,
          clientUpdatedAtMs: nowMs,
        };
        nextLogs.push(missedLog);
        logIndexByKey.set(compositeKey, nextLogs.length - 1);
        updatedLogIds.push(logId);
      } else {
        const existingLog = nextLogs[existingIdx];
        if (
          (existingLog.status === 'pending' || existingLog.status === 'snoozed') &&
          !isItemSnoozedInFuture(existingLog.snoozedUntilMs, nowMs)
        ) {
          nextLogs[existingIdx] = {
            ...existingLog,
            status: 'missed',
            pendingSync: true,
            clientUpdatedAtMs: nowMs,
          };
          updatedLogIds.push(existingLog.id);
        }
      }
      cursor = addDaysToDateKey(cursor, 1);
    }
  }

  return {
    changed: updatedReminderIds.length > 0 || updatedLogIds.length > 0,
    nextReminders,
    nextLogs,
    updatedReminderIds,
    updatedLogIds,
  };
}

export interface YesterdayMissedResult {
  yesterdayKey: string;
  missedReminders: ReminderItem[];
  missedRoutines: Array<{ log: RoutineLogItem; routine?: RoutineItem }>;
}

export function getYesterdayMissedItems(
  reminders: ReminderItem[],
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now()
): YesterdayMissedResult {
  const yesterdayKey = addDaysToDateKey(getLocalDateKey(nowMs), -1);
  const missedReminders = reminders
    .filter(
      (r) =>
        isTodayTimelineReminder(r) &&
        r.status === 'missed' &&
        getLocalDateKey(r.dueAtMs) === yesterdayKey
    )
    .sort((a, b) => a.dueAtMs - b.dueAtMs);

  const missedRoutines = logs
    .filter((l) => l.status === 'missed' && l.dateKey === yesterdayKey && !l.caughtUp)
    .map((log) => ({
      log,
      routine: routines.find((r) => r.id === log.routineId),
    }))
    .sort((a, b) => a.log.scheduledTime.localeCompare(b.log.scheduledTime));

  return {
    yesterdayKey,
    missedReminders,
    missedRoutines,
  };
}

export interface WeeklyProgressSummary {
  thisWeekChecked: number;
  thisWeekTotal: number;
  thisWeekPercent: number;
  lastWeekChecked: number;
  lastWeekTotal: number;
  lastWeekPercent: number;
  hasPriorWeekData: boolean;
  deltaPercent: number;
  trend: 'up' | 'down' | 'same';
  summarySentence: string;
  dailyBreakdown: Array<{
    dateKey: string;
    dayShort: string;
    doneCount: number;
    totalCount: number;
  }>;
}

export function computeWeeklyProgress(
  reminders: ReminderItem[],
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now()
): WeeklyProgressSummary {
  const todayKey = getLocalDateKey(nowMs);
  const thisWeekSlots = getWeekDaysMonToSun(nowMs);
  const lastWeekRefMs = new Date(thisWeekSlots[0].ms - 3 * 86_400_000).getTime();
  const lastWeekSlots = getWeekDaysMonToSun(lastWeekRefMs);

  const countRange = (slots: WeekDaySlot[], capAtToday: boolean) => {
    let checked = 0;
    let total = 0;
    const dailyBreakdown: WeeklyProgressSummary['dailyBreakdown'] = [];

    for (const slot of slots) {
      if (capAtToday && slot.dateKey > todayKey) {
        dailyBreakdown.push({ dateKey: slot.dateKey, dayShort: slot.dayShort, doneCount: 0, totalCount: 0 });
        continue;
      }

      const dayReminders = reminders.filter(
        (r) => isTodayTimelineReminder(r) && getLocalDateKey(r.dueAtMs) === slot.dateKey
      );
      const remDone = dayReminders.filter((r) => r.status === 'done').length;

      let rtDone = 0;
      let rtTotal = 0;
      for (const rt of routines) {
        if (!rt.active) continue;
        const createdKey = getLocalDateKey(rt.clientCreatedAtMs || nowMs);
        const log = logs.find((l) => l.routineId === rt.id && l.dateKey === slot.dateKey);
        if (!log && slot.dateKey < createdKey) continue;
        if (log?.status === 'skipped') continue;
        rtTotal++;
        if (log?.status === 'done') rtDone++;
      }

      const dayDone = remDone + rtDone;
      const dayTotal = dayReminders.length + rtTotal;
      checked += dayDone;
      total += dayTotal;
      dailyBreakdown.push({
        dateKey: slot.dateKey,
        dayShort: slot.dayShort,
        doneCount: dayDone,
        totalCount: dayTotal,
      });
    }

    const percent = total === 0 ? 0 : Math.round((checked / total) * 100);
    return { checked, total, percent, dailyBreakdown };
  };

  const curr = countRange(thisWeekSlots, true);
  const prev = countRange(lastWeekSlots, false);

  const hasPriorWeekData = prev.total > 0;
  const deltaPercent = hasPriorWeekData ? curr.percent - prev.percent : 0;
  const trend: WeeklyProgressSummary['trend'] =
    !hasPriorWeekData ? 'same' : deltaPercent > 0 ? 'up' : deltaPercent < 0 ? 'down' : 'same';

  let summarySentence: string;
  if (curr.total === 0) {
    summarySentence = 'Add a reminder on Home or a daily routine to start tracking your week.';
  } else if (!hasPriorWeekData) {
    summarySentence =
      curr.checked > 0
        ? `Great start! You checked off ${curr.checked} ${curr.checked === 1 ? 'item' : 'items'} so far this week.`
        : 'Your week is ready — check off your first task or routine today.';
  } else if (deltaPercent > 0) {
    summarySentence = `Nice momentum! You completed ${curr.checked} items this week, up ${deltaPercent}% from last week.`;
  } else if (deltaPercent < 0) {
    summarySentence = `You completed ${curr.checked} items this week (${Math.abs(deltaPercent)}% below last week) — every small win counts.`;
  } else {
    summarySentence = `Steady pace! You matched last week at ${curr.percent}% completion with ${curr.checked} items done.`;
  }

  return {
    thisWeekChecked: curr.checked,
    thisWeekTotal: curr.total,
    thisWeekPercent: curr.percent,
    lastWeekChecked: prev.checked,
    lastWeekTotal: prev.total,
    lastWeekPercent: prev.percent,
    hasPriorWeekData,
    deltaPercent,
    trend,
    summarySentence,
    dailyBreakdown: curr.dailyBreakdown,
  };
}

export function buildMorningBriefingSummary(
  reminders: ReminderItem[],
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now(),
  options?: { includeCompletedRoutines?: boolean }
): {
  title: string;
  body: string;
  vitalTasks: ReminderItem[];
  todayTasks: ReminderItem[];
  activeRoutines: RoutineItem[];
} {
  const dateKey = getLocalDateKey(nowMs);
  const includeCompletedRoutines = Boolean(options?.includeCompletedRoutines);
  const pendingToday = reminders
    .filter(
      (r) => isTodayTimelineReminder(r) && r.status === 'pending' && isSameLocalDay(r.dueAtMs, nowMs)
    )
    .sort((a, b) => a.dueAtMs - b.dueAtMs);

  const vitalTasks = reminders
    .filter(
      (r) =>
        r.status === 'pending' &&
        isTodayTimelineReminder(r) &&
        (r.isVital || isSameLocalDay(r.dueAtMs, nowMs))
    )
    .sort((a, b) => {
      if (a.isVital !== b.isVital) return a.isVital ? -1 : 1;
      return a.dueAtMs - b.dueAtMs;
    });

  const activeRoutines = routines
    .filter((r) => {
      if (!r.active) return false;
      if (includeCompletedRoutines) return true;
      const doneOrSkipped = logs.some(
        (l) => l.routineId === r.id && l.dateKey === dateKey && (l.status === 'done' || l.status === 'skipped')
      );
      return !doneOrSkipped;
    })
    .sort((a, b) => a.timeOfDay.localeCompare(b.timeOfDay));

  const lines: string[] = [];
  if (vitalTasks.length > 0) {
    lines.push(
      `Tasks: ${vitalTasks
        .slice(0, 4)
        .map((t) =>
          t.todayMode === 'anytime'
            ? `${t.title} (Anytime today)`
            : `${t.title} (${formatClockTime(t.dueAtMs)})`
        )
        .join(', ')}`
    );
  }
  if (activeRoutines.length > 0) {
    lines.push(
      `Routines: ${activeRoutines
        .slice(0, 4)
        .map((r) => `${r.title} (${formatTimeOfDay12h(r.timeOfDay)})`)
        .join(', ')}`
    );
  }

  const body =
    lines.length > 0
      ? lines.join(' · ')
      : 'Nothing scheduled yet today. Go to Home to add your first reminder.';

  const taskWord = vitalTasks.length === 1 ? 'task' : 'tasks';
  const routineWord = activeRoutines.length === 1 ? 'routine' : 'routines';

  return {
    title: `Morning Plan (${vitalTasks.length} ${taskWord}, ${activeRoutines.length} ${routineWord})`,
    body,
    vitalTasks,
    todayTasks: pendingToday,
    activeRoutines,
  };
}

export function getHomeHeroGreeting(
  remainingCount: number,
  displayName?: string | null,
  nowMs: number = Date.now()
): string {
  const hour = new Date(nowMs).getHours();
  const part =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const cleanName = displayName?.trim().split(/\s+/)[0];
  const prefix = cleanName ? `${part}, ${cleanName}!` : `${part}!`;

  if (remainingCount <= 0) {
    return `Grow AI: ${prefix} You are all caught up today.`;
  }
  const thingWord = remainingCount === 1 ? 'thing' : 'things';
  return `Grow AI: ${prefix} You have ${remainingCount} ${thingWord} today.`;
}

export interface NextUpEntry {
  kind: 'reminder' | 'routine';
  id: string;
  title: string;
  dueMs: number;
  timeLabel: string;
  isOverdue: boolean;
  overdueLabel: string | null;
  isSnoozedFuture: boolean;
  snoozedUntilMs?: number;
  snoozeCount: number;
  defaultSnoozeMinutes?: number;
  reminder?: ReminderItem;
  routine?: RoutineItem;
}

export function getNextUpEntry(
  reminders: ReminderItem[],
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  nowMs: number = Date.now()
): NextUpEntry | null {
  const todayKey = getLocalDateKey(nowMs);
  const candidates: Array<NextUpEntry & { priorityBucket: number }> = [];

  for (const rem of reminders) {
    if (rem.status !== 'pending') continue;
    if (!isTodayTimelineReminder(rem)) continue;
    const snoozedFuture = isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs);
    const effectiveMs =
      snoozedFuture && rem.snoozedUntilMs ? rem.snoozedUntilMs : rem.dueAtMs;
    const isOverdue = isTodayItemOverdue(rem, nowMs);
    const isAnytime = rem.todayMode === 'anytime';
    candidates.push({
      priorityBucket: isOverdue ? 0 : isAnytime ? 2 : 1,
      kind: 'reminder',
      id: rem.id,
      title: rem.title,
      dueMs: effectiveMs,
      timeLabel: isAnytime && !snoozedFuture ? 'Anytime today' : formatExactTime(effectiveMs),
      isOverdue,
      overdueLabel: isOverdue ? formatOverdueDuration(rem.dueAtMs, nowMs) : null,
      isSnoozedFuture: snoozedFuture,
      snoozedUntilMs: rem.snoozedUntilMs,
      snoozeCount: rem.snoozeCount ?? 0,
      reminder: rem,
    });
  }

  for (const rt of routines) {
    if (!rt.active) continue;
    const log = logs.find((l) => l.routineId === rt.id && l.dateKey === todayKey);
    if (log?.status === 'done' || log?.status === 'skipped' || log?.status === 'missed') {
      continue;
    }
    const scheduledMs = getTodayScheduledMs(rt.timeOfDay, nowMs);
    const snoozedFuture = isItemSnoozedInFuture(log?.snoozedUntilMs, nowMs);
    const effectiveMs =
      snoozedFuture && log?.snoozedUntilMs ? log.snoozedUntilMs : scheduledMs;
    const isOverdue = !snoozedFuture && nowMs > scheduledMs;

    candidates.push({
      priorityBucket: isOverdue ? 0 : 1,
      kind: 'routine',
      id: rt.id,
      title: rt.title,
      dueMs: effectiveMs,
      timeLabel: formatTimeOfDay12h(rt.timeOfDay),
      isOverdue,
      overdueLabel: isOverdue ? formatOverdueDuration(scheduledMs, nowMs) : null,
      isSnoozedFuture: snoozedFuture,
      snoozedUntilMs: log?.snoozedUntilMs,
      snoozeCount: log?.snoozeCount ?? 0,
      defaultSnoozeMinutes: rt.defaultSnoozeMinutes ?? rt.repeatIntervalMinutes,
      routine: rt,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.priorityBucket !== b.priorityBucket) return a.priorityBucket - b.priorityBucket;
    return a.dueMs - b.dueMs;
  });

  const { priorityBucket: _, ...best } = candidates[0];
  return best;
}

export interface WeekStreakDot {
  dateKey: string;
  dayShort: string;
  dayInitial: string;
  isToday: boolean;
  state: 'done' | 'missed' | 'rest' | 'pending' | 'future';
}

export function getWeekStreakDots(
  routines: RoutineItem[],
  logs: RoutineLogItem[],
  reminders: ReminderItem[],
  nowMs: number = Date.now(),
  sundayRestEnabled: boolean = true
): WeekStreakDot[] {
  const todayKey = getLocalDateKey(nowMs);
  const weekSlots = getWeekDaysMonToSun(nowMs);
  const activeRoutines = routines.filter((r) => r.active);

  return weekSlots.map((slot) => {
    const dayInitial = slot.dayShort.slice(0, 1);
    const isSlotToday = slot.dateKey === todayKey;
    const isSunday = isSundayDateKey(slot.dateKey);
    if (slot.dateKey > todayKey) {
      return {
        dateKey: slot.dateKey,
        dayShort: slot.dayShort,
        dayInitial,
        isToday: isSlotToday,
        state: sundayRestEnabled && isSunday ? 'rest' : 'future',
      };
    }

    const dayLogs = logs.filter((l) => l.dateKey === slot.dateKey);
    const hasDoneRoutine = dayLogs.some((l) => l.status === 'done' || l.status === 'skipped');
    const hasDoneReminder = reminders.some(
      (r) => r.status === 'done' && getLocalDateKey(r.dueAtMs) === slot.dateKey
    );
    const hasMissedLog = dayLogs.some((l) => l.status === 'missed');
    const hasAnyRoutineCreatedBefore = activeRoutines.some(
      (rt) => getLocalDateKey(rt.clientCreatedAtMs || nowMs) <= slot.dateKey
    );

    let state: WeekStreakDot['state'];
    if (hasDoneRoutine || hasDoneReminder) {
      state = 'done';
    } else if (sundayRestEnabled && isSundayDateKey(slot.dateKey)) {
      state = 'rest';
    } else if (isSlotToday) {
      state = 'pending';
    } else if (hasMissedLog || hasAnyRoutineCreatedBefore) {
      state = 'missed';
    } else {
      state = 'future';
    }

    return {
      dateKey: slot.dateKey,
      dayShort: slot.dayShort,
      dayInitial,
      isToday: isSlotToday,
      state,
    };
  });
}

function formatExactTime(dueAtMs: number): string {
  const d = new Date(dueAtMs);
  const datePart = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${datePart}, ${timePart}`;
}

export interface BrainDumpCardConfig {
  id: Exclude<BrainDumpCategory, 'unsorted'>;
  title: string;
  shortLabel: string;
  placeholder: string;
  maxItems?: number;
  helper?: string;
  accentHex: string;
  softBgHex: string;
  borderHex: string;
  dotEmptyLine: string;
}

export const BRAIN_DUMP_CARDS: BrainDumpCardConfig[] = [
  {
    id: 'top_priority',
    title: 'Top priority for the week',
    shortLabel: 'Priority',
    placeholder: 'The one thing that matters most...',
    maxItems: 1,
    helper: 'Just one main focus for this week.',
    accentHex: '#1D4ED8',
    softBgHex: '#DBEAFE',
    borderHex: '#93C5FD',
    dotEmptyLine: 'Pick the single win that makes this week feel great.',
  },
  {
    id: 'top3',
    title: 'Top 3 for this week',
    shortLabel: 'Top 3',
    placeholder: 'Top 3 priority for this week...',
    maxItems: 3,
    helper: 'Stays in Brain Dump with no clock alarm — tap Do today anytime.',
    accentHex: '#4F46E5',
    softBgHex: '#E0E7FF',
    borderHex: '#A5B4FC',
    dotEmptyLine: 'Pick up to 3 weekly priorities here without cluttering Today.',
  },
  {
    id: 'contact',
    title: 'I need to contact',
    shortLabel: 'Contact',
    placeholder: 'Call or message someone...',
    accentHex: '#0D9488',
    softBgHex: '#CCFBF1',
    borderHex: '#5EEAD4',
    dotEmptyLine: 'Anyone waiting on a quick text or call?',
  },
  {
    id: 'schedule',
    title: 'Things I need to schedule',
    shortLabel: 'Schedule',
    placeholder: 'Appointment or event to book...',
    helper: 'Tap Set time to make a reminder.',
    accentHex: '#0284C7',
    softBgHex: '#E0F2FE',
    borderHex: '#7DD3FC',
    dotEmptyLine: 'Park dates to book, then tap Set time later.',
  },
  {
    id: 'learn',
    title: 'Things to learn or research',
    shortLabel: 'Learn',
    placeholder: 'Topic, guide, or skill...',
    accentHex: '#7C3AED',
    softBgHex: '#EDE9FE',
    borderHex: '#C4B5FD',
    dotEmptyLine: 'Save curiosity sparks here without losing focus.',
  },
  {
    id: 'create',
    title: 'Things I want to work on or create',
    shortLabel: 'Create',
    placeholder: 'Project, craft, or idea...',
    accentHex: '#E11D48',
    softBgHex: '#FFE4E6',
    borderHex: '#FDA4AF',
    dotEmptyLine: 'Room for a project, craft, or bright idea.',
  },
  {
    id: 'quick',
    title: 'Quick tasks',
    shortLabel: 'Quick',
    placeholder: 'Fast 5-minute errand...',
    accentHex: '#D97706',
    softBgHex: '#FEF3C7',
    borderHex: '#FCD34D',
    dotEmptyLine: 'Fast 5-minute errands you can knock out anytime.',
  },
  {
    id: 'self_care',
    title: 'This week I will take care of myself by',
    shortLabel: 'Self-care',
    placeholder: 'Rest, walk, stretch, or treat...',
    accentHex: '#15803D',
    softBgHex: '#DCFCE7',
    borderHex: '#86EFAC',
    dotEmptyLine: 'Don’t forget one gentle thing just for you.',
  },
];

export function getChallengeDayNumber(
  challenge: Challenge30State | null,
  nowMs: number = Date.now()
): number {
  if (!challenge) return 1;
  const todayKey = getLocalDateKey(nowMs);
  const doneToday = challenge.completedDateKeys.includes(todayKey);
  const completedCount = challenge.completedDateKeys.length;
  if (completedCount >= 30) return 30;
  return Math.min(30, doneToday ? completedCount : completedCount + 1);
}

export interface DueVitalAlarmEvaluation {
  reminder: ReminderItem;
  effectiveDueMs: number;
  repeatStep: number; // 0..4 (up to 5 notifications, every 3 min)
  tag: string;
}

export function evaluateDueVitalAlarms(
  reminders: ReminderItem[],
  nowMs: number = Date.now(),
  alarmStyleEnabled: boolean = true
): DueVitalAlarmEvaluation[] {
  if (!alarmStyleEnabled) return [];
  const results: DueVitalAlarmEvaluation[] = [];

  for (const rem of reminders) {
    if (!rem.isVital || rem.status !== 'pending') continue;
    if (isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs)) continue;
    const baseFireMs = rem.triggerAtMs ?? rem.dueAtMs;
    const effectiveDueMs =
      rem.snoozedUntilMs && rem.snoozedUntilMs > baseFireMs ? rem.snoozedUntilMs : baseFireMs;
    if (effectiveDueMs <= nowMs && nowMs - effectiveDueMs < 12 * 3_600_000) {
      const step = Math.floor((nowMs - effectiveDueMs) / (3 * 60_000));
      if (step >= 0 && step < 5) {
        results.push({
          reminder: rem,
          effectiveDueMs,
          repeatStep: step,
          tag: `companion-alarm-${rem.id}`,
        });
      }
    }
  }

  return results.sort((a, b) => a.effectiveDueMs - b.effectiveDueMs);
}

export function formatNotificationTitle(params: {
  kind: 'reminder' | 'routine' | 'briefing' | 'alarm' | 'overdue' | 'planner';
  itemTitle: string;
  overdueMin?: number;
}): string {
  switch (params.kind) {
    case 'alarm':
      return `Alarm: ${params.itemTitle}`;
    case 'overdue':
      return params.overdueMin && params.overdueMin >= 1
        ? `Overdue (${params.overdueMin} min): ${params.itemTitle}`
        : `Overdue: ${params.itemTitle}`;
    case 'routine':
      return `Routine Check-In: Have you done ${params.itemTitle}?`;
    case 'briefing':
      return `Morning Plan · ${params.itemTitle}`;
    case 'planner':
      return params.itemTitle;
    case 'reminder':
    default:
      return `Reminder: ${params.itemTitle}`;
  }
}

export interface BeforeTimeNudgeEvaluation {
  reminder: ReminderItem;
  isOverdue: boolean;
  step: number;
  freqMinutes: number;
  title: string;
  body: string;
  tag: string;
}

export function evaluateBeforeTimeNudges(
  reminders: ReminderItem[],
  nowMs: number = Date.now()
): BeforeTimeNudgeEvaluation[] {
  const results: BeforeTimeNudgeEvaluation[] = [];

  for (const rem of reminders) {
    if (!isTodayTimelineReminder(rem) || rem.status !== 'pending') continue;
    if (rem.todayMode !== 'before_time') continue;
    if (isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs)) continue;

    const freqMinutes = Math.max(5, Math.min(1440, rem.repeatFrequencyMinutes ?? 30));
    const freqMs = freqMinutes * 60_000;

    const deadlineMs = rem.deadlineAtMs ?? rem.dueAtMs;
    const alertMs = rem.triggerAtMs ?? rem.dueAtMs;

    if (nowMs > deadlineMs) {
      const overdueBase =
        rem.snoozedUntilMs && rem.snoozedUntilMs > deadlineMs ? rem.snoozedUntilMs : deadlineMs;
      const step = Math.floor((nowMs - overdueBase) / freqMs);
      if (step >= 0 && nowMs - deadlineMs < 12 * 3_600_000) {
        const overdueMin = Math.max(1, Math.floor((nowMs - deadlineMs) / 60_000));
        results.push({
          reminder: rem,
          isOverdue: true,
          step,
          freqMinutes,
          title: formatNotificationTitle({
            kind: 'overdue',
            itemTitle: rem.title,
            overdueMin,
          }),
          body: `Past ${formatClockTime(deadlineMs)} deadline · Nudging every ${freqMinutes} min until Done or Snooze.`,
          tag: `before-time-overdue-${rem.id}`,
        });
      }
    } else if (rem.triggerMode === 'advance' && alertMs <= nowMs && alertMs < deadlineMs) {
      const minsLeft = Math.max(1, Math.round((deadlineMs - nowMs) / 60_000));
      results.push({
        reminder: rem,
        isOverdue: false,
        step: 1,
        freqMinutes,
        title: `Heads up before ${formatClockTime(deadlineMs)}: ${rem.title}`,
        body: `${minsLeft} min until your ${formatClockTime(deadlineMs)} deadline.`,
        tag: `before-time-pre-${rem.id}`,
      });
    } else {
      const startAnchor =
        rem.snoozedUntilMs && rem.snoozedUntilMs > rem.clientCreatedAtMs
          ? rem.snoozedUntilMs
          : rem.clientCreatedAtMs || alertMs;
      const elapsed = nowMs - startAnchor;
      const step = Math.floor(elapsed / freqMs);
      if (step >= 1) {
        const minsLeft = Math.max(1, Math.round((deadlineMs - nowMs) / 60_000));
        results.push({
          reminder: rem,
          isOverdue: false,
          step,
          freqMinutes,
          title: `Before ${formatClockTime(deadlineMs)}: ${rem.title}`,
          body: `${minsLeft} min left · Reminding every ${freqMinutes} min until Done.`,
          tag: `before-time-pre-${rem.id}`,
        });
      }
    }
  }

  return results.sort((a, b) => a.reminder.dueAtMs - b.reminder.dueAtMs);
}

export interface ScheduledPlannerTrigger {
  id:
    | 'plan_tomorrow'
    | 'sunday_reset'
    | 'month_goals'
    | 'today_nudge_08'
    | 'today_nudge_14'
    | 'today_nudge_19'
    | 'week_monday'
    | 'week_wednesday'
    | 'week_friday'
    | 'week_saturday'
    | 'month_checkin_8'
    | 'month_halfway'
    | 'month_checkin_22'
    | 'month_three_days_left'
    | 'month_end';
  title: string;
  body: string;
  dateKeyOrMonthKey: string;
}

export interface PlanAheadNudgeEvaluation {
  reminder: ReminderItem;
  daysUntilDue: number;
  milestoneKind: 'lead_start' | 'two_days_before' | 'due_today' | 'daily_until_done';
  title: string;
  body: string;
}

export function getEffectiveLeadTimesDays(rem: ReminderItem): number[] {
  if (Array.isArray(rem.leadTimesDays) && rem.leadTimesDays.length > 0) {
    return Array.from(
      new Set(
        rem.leadTimesDays
          .filter((d) => typeof d === 'number' && Number.isFinite(d) && d >= 0 && d <= 90)
          .map((d) => Math.round(d))
      )
    ).sort((a, b) => b - a);
  }
  const lead = Math.max(1, rem.leadDaysBefore ?? 5);
  return Array.from(new Set([lead, ...(lead > 2 ? [2] : []), 0])).sort((a, b) => b - a);
}

export function evaluatePlanAheadNudges(
  reminders: ReminderItem[],
  nowMs: number = Date.now()
): PlanAheadNudgeEvaluation[] {
  const nowDt = new Date(nowMs);
  const startOfTodayMs = new Date(
    nowDt.getFullYear(),
    nowDt.getMonth(),
    nowDt.getDate(),
    0,
    0,
    0,
    0
  ).getTime();
  const results: PlanAheadNudgeEvaluation[] = [];

  for (const rem of reminders) {
    if (rem.status !== 'pending' || rem.itemType !== 'plan_ahead') continue;
    if (isItemSnoozedInFuture(rem.snoozedUntilMs, nowMs)) continue;
    const dueDt = new Date(rem.dueAtMs);
    const startOfDueMs = new Date(
      dueDt.getFullYear(),
      dueDt.getMonth(),
      dueDt.getDate(),
      0,
      0,
      0,
      0
    ).getTime();
    const daysUntilDue = Math.round((startOfDueMs - startOfTodayMs) / 86_400_000);
    const leadDaysList = getEffectiveLeadTimesDays(rem);
    const maxLead = Math.max(...leadDaysList, 0);

    if (daysUntilDue < 0 || daysUntilDue > maxLead) continue;

    let milestoneKind: PlanAheadNudgeEvaluation['milestoneKind'] = 'daily_until_done';
    let title = `Plan ahead: ${rem.title}`;
    let body = rem.notes
      ? `${rem.notes} · Due in ${daysUntilDue} days`
      : `Due in ${daysUntilDue} days · Tap Done when handled.`;

    if (daysUntilDue === 0) {
      milestoneKind = 'due_today';
      title = `Due today: ${rem.title}`;
      body = rem.notes ? `${rem.notes} · Due today!` : 'Scheduled for today · Tap Done when complete.';
    } else if (daysUntilDue === 2) {
      milestoneKind = 'two_days_before';
      title = `In 2 days: ${rem.title}`;
      body = rem.notes ? `${rem.notes} · 2 days ahead` : '2 days until due · Prepare ahead.';
    } else if (daysUntilDue === maxLead) {
      milestoneKind = 'lead_start';
      title = `Upcoming (${maxLead}d ahead): ${rem.title}`;
      body = rem.notes
        ? `${rem.notes} · ${maxLead} days notice`
        : `${maxLead} days ahead reminder · Stays open until done.`;
    }

    results.push({
      reminder: rem,
      daysUntilDue,
      milestoneKind,
      title,
      body,
    });
  }

  return results;
}

export function evaluateScheduledPlannerTriggers(
  preferences: UserPreferences,
  nowMs: number = Date.now(),
  reminders: ReminderItem[] = [],
  brainDumpItems: BrainDumpItem[] = [],
  monthGoals: MonthGoalItem[] = []
): ScheduledPlannerTrigger[] {
  const dt = new Date(nowMs);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const hhmm = `${hh}:${mm}`;
  const dateKey = getLocalDateKey(nowMs);
  const monthKey = getMonthKey(nowMs);
  const weekKey = getWeekKeyMonday(nowMs);
  const dayOfWeek = dt.getDay(); // 0 = Sun, 1 = Mon, 3 = Wed, 5 = Fri, 6 = Sat
  const dayOfMonth = dt.getDate();
  const lastDayOfMonth = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(0, lastDayOfMonth - dayOfMonth);
  const triggers: ScheduledPlannerTrigger[] = [];

  const openAnytimeTodayCount = reminders.filter(
    (r) =>
      isTodayTimelineReminder(r) &&
      r.status === 'pending' &&
      (r.todayMode ?? 'anytime') === 'anytime'
  ).length;
  const openTodayAllCount = reminders.filter(
    (r) => isTodayTimelineReminder(r) && r.status === 'pending'
  ).length;
  const openWeekCount = computeTotalOpenWeekCount(reminders, brainDumpItems, nowMs);
  const openMonthCount = reminders.filter(
    (r) => r.scope === 'month' && r.status === 'pending'
  ).length;
  const currentMonthGoals = monthGoals.filter((g) => g.monthKey === monthKey);
  const monthGoalsDone = currentMonthGoals.filter((g) => g.done).length;
  const monthGoalsTotal = currentMonthGoals.length;

  // Anytime Today nudges at 8 AM, 2 PM, 7 PM
  if (openAnytimeTodayCount > 0 || openTodayAllCount > 0) {
    const countToShow = openAnytimeTodayCount > 0 ? openAnytimeTodayCount : openTodayAllCount;
    if (hhmm === '08:00') {
      triggers.push({
        id: 'today_nudge_08',
        title: `Morning check-in (${countToShow} for today)`,
        body: 'Today items stay open until midnight — tap to review.',
        dateKeyOrMonthKey: dateKey,
      });
    } else if (hhmm === '14:00') {
      triggers.push({
        id: 'today_nudge_14',
        title: `Afternoon check-in (${countToShow} left today)`,
        body: 'Quick afternoon nudge for your open items today.',
        dateKeyOrMonthKey: dateKey,
      });
    } else if (hhmm === '19:00') {
      triggers.push({
        id: 'today_nudge_19',
        title: `Evening check-in (${countToShow} open before midnight)`,
        body: 'Wrap up what you can tonight, or snooze to tomorrow.',
        dateKeyOrMonthKey: dateKey,
      });
    }
  }

  const planTomorrowTime = preferences.planTomorrowTime || '21:00';
  if (
    preferences.planTomorrowEnabled !== false &&
    hhmm === planTomorrowTime &&
    preferences.lastPlanTomorrowDateKey !== dateKey
  ) {
    triggers.push({
      id: 'plan_tomorrow',
      title: 'Plan tomorrow',
      body: 'Take 2 minutes to set tomorrow’s quick wins and priorities.',
      dateKeyOrMonthKey: dateKey,
    });
  }

  // Week nudges (single summary notification, never 1 push per item):
  // Mon 8 AM: Set your week | Wed 12 PM & Fri 5 PM: X week items still open | Sat 5 PM: ends tomorrow | Sun 6 PM: weekly reset & review
  if (dayOfWeek === 1 && hhmm === '08:00') {
    triggers.push({
      id: 'week_monday',
      title: 'Set your week',
      body:
        openWeekCount > 0
          ? `${openWeekCount} weekly ${openWeekCount === 1 ? 'item' : 'items'} ready — pick your focus in Brain Dump & Week.`
          : 'New week! Set your week goals and priority in Today → Week.',
      dateKeyOrMonthKey: weekKey,
    });
  }
  if (dayOfWeek === 3 && hhmm === '12:00' && openWeekCount > 0) {
    triggers.push({
      id: 'week_wednesday',
      title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
      body: 'Midweek summary: review your Brain Dump and Week goals.',
      dateKeyOrMonthKey: dateKey,
    });
  }
  if (dayOfWeek === 5 && hhmm === '17:00' && openWeekCount > 0) {
    triggers.push({
      id: 'week_friday',
      title: `${openWeekCount} week ${openWeekCount === 1 ? 'item' : 'items'} still open.`,
      body: 'Friday summary: finish key Brain Dump & Week items before Sunday night.',
      dateKeyOrMonthKey: dateKey,
    });
  }
  if (dayOfWeek === 6 && hhmm === '17:00' && openWeekCount > 0) {
    triggers.push({
      id: 'week_saturday',
      title: `Your week ends tomorrow, ${openWeekCount} ${openWeekCount === 1 ? 'item' : 'items'} left.`,
      body: 'Wrap up what matters or copy an item into Today.',
      dateKeyOrMonthKey: dateKey,
    });
  }

  if (
    preferences.sundayResetReminderEnabled !== false &&
    dayOfWeek === 0 &&
    hhmm === '18:00' &&
    preferences.lastSundayResetDateKey !== dateKey
  ) {
    triggers.push({
      id: 'sunday_reset',
      title: 'Reset your week: brain dump and week goals',
      body: 'Sunday 6 PM review: celebrate wins, clear Brain Dump, and set next week.',
      dateKeyOrMonthKey: dateKey,
    });
  }

  // Month nudges: 1st 8 AM, 8th/15th/22nd 9 AM progress summary, 3 days before month end 9 AM, last day 6 PM
  if (
    preferences.monthGoalsReminderEnabled !== false &&
    dayOfMonth === 1 &&
    hhmm === '08:00' &&
    preferences.lastMonthGoalsDateKey !== monthKey
  ) {
    triggers.push({
      id: 'month_goals',
      title: 'Set your month goals.',
      body: '1st of the month! Pick up to 10 big goals in Today → Month.',
      dateKeyOrMonthKey: monthKey,
    });
  }

  const monthSummaryBody =
    monthGoalsTotal > 0
      ? `Month goals ${monthGoalsDone}/${monthGoalsTotal}, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.`
      : `${openMonthCount} month ${openMonthCount === 1 ? 'item' : 'items'} open, ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.`;

  if (dayOfMonth === 8 && hhmm === '09:00') {
    triggers.push({
      id: 'month_checkin_8',
      title:
        monthGoalsTotal > 0
          ? `Month goals ${monthGoalsDone}/${monthGoalsTotal}, ${daysLeft} days left`
          : 'Month check-in',
      body: monthSummaryBody,
      dateKeyOrMonthKey: `${monthKey}-08`,
    });
  }
  if (dayOfMonth === 15 && hhmm === '09:00') {
    triggers.push({
      id: 'month_halfway',
      title:
        monthGoalsTotal > 0
          ? `Month goals ${monthGoalsDone}/${monthGoalsTotal}, ${daysLeft} days left`
          : 'Month halfway check-in',
      body: monthSummaryBody,
      dateKeyOrMonthKey: monthKey,
    });
  }
  if (dayOfMonth === 22 && hhmm === '09:00') {
    triggers.push({
      id: 'month_checkin_22',
      title:
        monthGoalsTotal > 0
          ? `Month goals ${monthGoalsDone}/${monthGoalsTotal}, ${daysLeft} days left`
          : 'Month check-in',
      body: monthSummaryBody,
      dateKeyOrMonthKey: `${monthKey}-22`,
    });
  }
  if (dayOfMonth === Math.max(2, lastDayOfMonth - 3) && hhmm === '09:00') {
    triggers.push({
      id: 'month_three_days_left',
      title: '3 days left this month',
      body: monthSummaryBody,
      dateKeyOrMonthKey: `${monthKey}-3d`,
    });
  }
  if (dayOfMonth === lastDayOfMonth && hhmm === '18:00') {
    triggers.push({
      id: 'month_end',
      title: 'Month-end review',
      body:
        monthGoalsTotal > 0
          ? `Final day! Month goals ${monthGoalsDone}/${monthGoalsTotal} — write your month review.`
          : 'Last day of the month! Capture your wins and lessons in Today → Month.',
      dateKeyOrMonthKey: monthKey,
    });
  }

  return triggers;
}

function formatUpcomingTimeLabel(ms: number, nowMs: number): string {
  const dt = new Date(ms);
  const now = new Date(nowMs);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const dayDiff = Math.round((startTarget - startToday) / 86_400_000);
  const clock = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (dayDiff === 0) return `Today, ${clock}`;
  if (dayDiff === 1) return `Tomorrow, ${clock}`;
  const datePart = dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${datePart}, ${clock}`;
}

function nextTimeSlotAfter(hour: number, minute: number, nowMs: number): number {
  const dt = new Date(nowMs);
  dt.setHours(hour, minute, 0, 0);
  if (dt.getTime() <= nowMs) {
    dt.setDate(dt.getDate() + 1);
  }
  return dt.getTime();
}

function nextWeekdayTimeAfter(targetDow: number, hour: number, minute: number, nowMs: number): number {
  const dt = new Date(nowMs);
  dt.setHours(hour, minute, 0, 0);
  const diff = (targetDow - dt.getDay() + 7) % 7;
  dt.setDate(dt.getDate() + diff);
  if (dt.getTime() <= nowMs) {
    dt.setDate(dt.getDate() + 7);
  }
  return dt.getTime();
}

function nextMonthDayTimeAfter(
  getDayForMonth: (year: number, monthIndex: number) => number,
  hour: number,
  minute: number,
  nowMs: number
): number {
  const now = new Date(nowMs);
  for (let offset = 0; offset <= 2; offset++) {
    const year = now.getFullYear() + Math.floor((now.getMonth() + offset) / 12);
    const month = (now.getMonth() + offset) % 12;
    const day = getDayForMonth(year, month);
    const dt = new Date(year, month, day, hour, minute, 0, 0);
    if (dt.getTime() > nowMs) return dt.getTime();
  }
  return nowMs + 30 * 86_400_000;
}

export function computeNextScheduledReminders(params: {
  preferences: UserPreferences;
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  brainDumpItems: BrainDumpItem[];
  monthGoals: MonthGoalItem[];
  nowMs?: number;
  limit?: number;
}): NextReminderPreviewItem[] {
  const {
    preferences,
    reminders,
    routines,
    routineLogs,
    brainDumpItems,
    monthGoals,
    nowMs = Date.now(),
    limit = 10,
  } = params;
  const items: NextReminderPreviewItem[] = [];
  const todayKey = getLocalDateKey(nowMs);
  const monthKey = getMonthKey(nowMs);

  // 1. Morning summary & Plan tomorrow
  if (preferences.morningBriefingEnabled !== false) {
    const { hours, minutes } = parseTimeOfDay(preferences.morningBriefingTime || '06:00');
    const nextMs = nextTimeSlotAfter(hours, minutes, nowMs);
    items.push({
      id: 'preview-morning',
      title: 'Morning Plan summary',
      subtitle: 'Daily overview of Today tasks & routines',
      category: 'briefing',
      nextAtMs: nextMs,
      timeLabel: formatUpcomingTimeLabel(nextMs, nowMs),
    });
  }
  if (preferences.planTomorrowEnabled !== false) {
    const { hours, minutes } = parseTimeOfDay(preferences.planTomorrowTime || '21:00');
    const nextMs = nextTimeSlotAfter(hours, minutes, nowMs);
    items.push({
      id: 'preview-plan-tomorrow',
      title: 'Plan tomorrow prompt',
      subtitle: '2-minute evening preview',
      category: 'briefing',
      nextAtMs: nextMs,
      timeLabel: formatUpcomingTimeLabel(nextMs, nowMs),
    });
  }

  // 2. Active routines
  for (const rt of routines) {
    if (!rt.active) continue;
    const todayLog = routineLogs.find((l) => l.routineId === rt.id && l.dateKey === todayKey);
    const { hours, minutes } = parseTimeOfDay(rt.timeOfDay);
    let nextMs: number;
    if (todayLog?.status === 'done' || todayLog?.status === 'skipped') {
      const tomorrow = new Date(nowMs);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(hours, minutes, 0, 0);
      nextMs = tomorrow.getTime();
    } else if (todayLog?.status === 'snoozed' && todayLog.snoozedUntilMs && todayLog.snoozedUntilMs > nowMs) {
      nextMs = todayLog.snoozedUntilMs;
    } else {
      const todayAt = getTodayScheduledMs(rt.timeOfDay, nowMs);
      nextMs = todayAt > nowMs ? todayAt : nowMs + 60_000;
    }
    items.push({
      id: `preview-rt-${rt.id}`,
      title: rt.title,
      subtitle: `Routine · repeats every ${rt.repeatIntervalMinutes} min if Not yet`,
      category: 'routine',
      nextAtMs: nextMs,
      timeLabel: formatUpcomingTimeLabel(nextMs, nowMs),
    });
  }

  // 3. Today pending items (Before a time + Anytime today)
  let hasAnytimePending = false;
  for (const rem of reminders) {
    if (!isTodayTimelineReminder(rem) || rem.status !== 'pending') continue;
    if (rem.todayMode === 'before_time') {
      const freqMin = Math.max(5, rem.repeatFrequencyMinutes ?? 30);
      const alertTargetMs = rem.triggerAtMs ?? rem.dueAtMs;
      const deadlineMs = rem.deadlineAtMs ?? rem.dueAtMs;
      const nextMs =
        rem.snoozedUntilMs && rem.snoozedUntilMs > nowMs
          ? rem.snoozedUntilMs
          : alertTargetMs > nowMs
          ? rem.triggerMode === 'advance'
            ? alertTargetMs
            : Math.min(alertTargetMs, nowMs + freqMin * 60_000)
          : deadlineMs > nowMs
          ? Math.min(deadlineMs, nowMs + freqMin * 60_000)
          : nowMs + freqMin * 60_000;
      items.push({
        id: `preview-rem-${rem.id}`,
        title: rem.title,
        subtitle:
          rem.triggerMode === 'advance'
            ? `Alert at ${formatClockTime(alertTargetMs)} · Before ${formatClockTime(deadlineMs)}`
            : `Before ${formatClockTime(deadlineMs)} · every ${freqMin} min`,
        category: 'today',
        nextAtMs: nextMs,
        timeLabel: formatUpcomingTimeLabel(nextMs, nowMs),
      });
    } else {
      hasAnytimePending = true;
    }
  }
  if (hasAnytimePending) {
    const slots = [8, 14, 19].map((h) => nextTimeSlotAfter(h, 0, nowMs));
    const nextAnytimeMs = Math.min(...slots);
    items.push({
      id: 'preview-anytime-today',
      title: 'Anytime today check-in',
      subtitle: 'Nudges at 8 AM, 2 PM, 7 PM until Done',
      category: 'today',
      nextAtMs: nextAnytimeMs,
      timeLabel: formatUpcomingTimeLabel(nextAnytimeMs, nowMs),
    });
  }

  // 4. Plan-ahead items (custom lead days)
  for (const rem of reminders) {
    if (rem.status !== 'pending' || rem.itemType !== 'plan_ahead') continue;
    const leads = getEffectiveLeadTimesDays(rem);
    const dueDt = new Date(rem.dueAtMs);
    const upcomingLeads = leads
      .map((d) => {
        const dt = new Date(dueDt.getFullYear(), dueDt.getMonth(), dueDt.getDate() - d, 9, 0, 0, 0);
        return { d, ms: dt.getTime() };
      })
      .filter((entry) => entry.ms > nowMs)
      .sort((a, b) => a.ms - b.ms);
    if (upcomingLeads.length > 0) {
      const nextLead = upcomingLeads[0];
      items.push({
        id: `preview-pa-${rem.id}`,
        title: rem.title,
        subtitle:
          nextLead.d === 0 ? 'Plan-ahead due day' : `Plan-ahead · ${nextLead.d} days before`,
        category: 'plan_ahead',
        nextAtMs: nextLead.ms,
        timeLabel: formatUpcomingTimeLabel(nextLead.ms, nowMs),
      });
    }
  }

  // 5. Week summary cadence
  const openWeekCount = computeTotalOpenWeekCount(reminders, brainDumpItems, nowMs);
  const monMs = nextWeekdayTimeAfter(1, 8, 0, nowMs);
  items.push({
    id: 'preview-week-mon',
    title: 'Set your week',
    subtitle: 'Weekly Monday summary · never per-item alarms',
    category: 'week',
    nextAtMs: monMs,
    timeLabel: formatUpcomingTimeLabel(monMs, nowMs),
  });
  if (openWeekCount > 0) {
    const wedMs = nextWeekdayTimeAfter(3, 12, 0, nowMs);
    const friMs = nextWeekdayTimeAfter(5, 17, 0, nowMs);
    const satMs = nextWeekdayTimeAfter(6, 17, 0, nowMs);
    const nextWeekSummary = [
      { id: 'wed', title: `${openWeekCount} week item${openWeekCount === 1 ? '' : 's'} still open`, ms: wedMs },
      { id: 'fri', title: `${openWeekCount} week item${openWeekCount === 1 ? '' : 's'} still open`, ms: friMs },
      { id: 'sat', title: `Your week ends tomorrow, ${openWeekCount} left`, ms: satMs },
    ].sort((a, b) => a.ms - b.ms)[0];
    items.push({
      id: `preview-week-${nextWeekSummary.id}`,
      title: nextWeekSummary.title,
      subtitle: 'Single weekly summary (Brain Dump & Week goals)',
      category: 'week',
      nextAtMs: nextWeekSummary.ms,
      timeLabel: formatUpcomingTimeLabel(nextWeekSummary.ms, nowMs),
    });
  }
  if (preferences.sundayResetReminderEnabled !== false) {
    const sunMs = nextWeekdayTimeAfter(0, 18, 0, nowMs);
    items.push({
      id: 'preview-week-sun',
      title: 'Weekly reset & review',
      subtitle: 'Sunday 6 PM · Brain Dump & Week goals',
      category: 'week',
      nextAtMs: sunMs,
      timeLabel: formatUpcomingTimeLabel(sunMs, nowMs),
    });
  }

  // 6. Month schedule
  const currentMonthGoals = monthGoals.filter((g) => g.monthKey === monthKey);
  const doneG = currentMonthGoals.filter((g) => g.done).length;
  const totalG = currentMonthGoals.length;
  const monthProgressNote =
    totalG > 0 ? `Progress summary (${doneG}/${totalG} goals)` : 'Monthly progress check-in';

  const firstMs = nextMonthDayTimeAfter(() => 1, 8, 0, nowMs);
  const m8Ms = nextMonthDayTimeAfter(() => 8, 9, 0, nowMs);
  const m15Ms = nextMonthDayTimeAfter(() => 15, 9, 0, nowMs);
  const m22Ms = nextMonthDayTimeAfter(() => 22, 9, 0, nowMs);
  const m3DaysLeftMs = nextMonthDayTimeAfter(
    (y, m) => Math.max(2, new Date(y, m + 1, 0).getDate() - 3),
    9,
    0,
    nowMs
  );
  const mEndMs = nextMonthDayTimeAfter((y, m) => new Date(y, m + 1, 0).getDate(), 18, 0, nowMs);

  const nextMonthEvents = [
    ...(preferences.monthGoalsReminderEnabled !== false
      ? [{ id: 'm1', title: 'Set your month goals', subtitle: '1st of month · 8:00 AM', ms: firstMs }]
      : []),
    { id: 'm8', title: 'Month check-in (8th)', subtitle: monthProgressNote, ms: m8Ms },
    { id: 'm15', title: 'Month halfway check-in', subtitle: monthProgressNote, ms: m15Ms },
    { id: 'm22', title: 'Month check-in (22nd)', subtitle: monthProgressNote, ms: m22Ms },
    { id: 'm3d', title: '3 days left in month', subtitle: monthProgressNote, ms: m3DaysLeftMs },
    { id: 'mend', title: 'Last-day month review', subtitle: 'Wrap up month goals & reflections', ms: mEndMs },
  ].sort((a, b) => a.ms - b.ms);

  for (const ev of nextMonthEvents.slice(0, 2)) {
    items.push({
      id: `preview-month-${ev.id}`,
      title: ev.title,
      subtitle: ev.subtitle,
      category: 'month',
      nextAtMs: ev.ms,
      timeLabel: formatUpcomingTimeLabel(ev.ms, nowMs),
    });
  }

  return items.sort((a, b) => a.nextAtMs - b.nextAtMs).slice(0, limit);
}

const DAILY_WARM_LINES = [
  'One small step right now makes the rest of today feel lighter.',
  'Calm focus beats rushing — pick one thing that matters.',
  'Everything you write down is one less thing to carry in your head.',
  'Slow progress is still progress. Take today one task at a time.',
  'Clear out the little wins early and give yourself room to breathe.',
  'Kindness to yourself keeps habits alive longer than pressure.',
  'Notice what goes well today, even the quiet five-minute wins.',
  'A steady pace today builds a week you can feel proud of.',
  'Start small: two minutes on one task often unlocks the whole day.',
  'Your future self will thank you for writing that reminder down.',
  'Keep today simple — a few clear steps are plenty.',
  'Rest when you need it, check off what you can, and let the rest wait.',
  'Consistency comes from showing up gently, not being perfect.',
  'Take a deep breath — you are right where you need to start.',
];

export function getDailyWarmLine(nowMs: number = Date.now()): string {
  const dt = new Date(nowMs);
  const startOfYear = new Date(dt.getFullYear(), 0, 0).getTime();
  const dayOfYear = Math.max(0, Math.floor((nowMs - startOfYear) / 86_400_000));
  return DAILY_WARM_LINES[dayOfYear % DAILY_WARM_LINES.length];
}

export function getWeekNumberInYear(referenceMs: number = Date.now()): number {
  const dt = new Date(referenceMs);
  dt.setHours(0, 0, 0, 0);
  dt.setDate(dt.getDate() + 3 - ((dt.getDay() + 6) % 7));
  const week1 = new Date(dt.getFullYear(), 0, 4);
  return (
    1 +
    Math.round(
      ((dt.getTime() - week1.getTime()) / 86_400_000 - 3 + ((week1.getDay() + 6) % 7)) / 7
    )
  );
}

export function getWeekDateRangeLabel(weekKey: string): string {
  const [y, m, d] = weekKey.split('-').map((n) => parseInt(n, 10));
  if (!y || !m || !d) return weekKey;
  const mon = new Date(y, m - 1, d, 12, 0, 0, 0);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const startLabel = mon.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const endLabel =
    mon.getMonth() === sun.getMonth()
      ? String(sun.getDate())
      : sun.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${startLabel} – ${endLabel}`;
}

export interface SundayResetItemDef {
  id: string;
  label: string;
}

export const SUNDAY_RESET_CHECKLIST_ITEMS: SundayResetItemDef[] = [
  { id: 'review_wins', label: 'Celebrate 1 win from last week' },
  { id: 'clear_dump', label: 'Sort any loose Brain Dump notes' },
  { id: 'pick_priority', label: 'Choose your #1 focus for the week' },
  { id: 'preview_schedule', label: 'Check reminders & routines ahead' },
];

export const WEEK_WORD_SUGGESTIONS = ['Calm', 'Focus', 'Steady', 'Kind', 'Bold', 'Rest'];

export function getMonthDaysRemaining(nowMs: number = Date.now()): {
  daysLeft: number;
  totalDays: number;
  dayOfMonth: number;
  monthLabel: string;
} {
  const dt = new Date(nowMs);
  const year = dt.getFullYear();
  const month = dt.getMonth();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const dayOfMonth = dt.getDate();
  const daysLeft = Math.max(0, totalDays - dayOfMonth);
  const monthLabel = dt.toLocaleDateString([], { month: 'long', year: 'numeric' });
  return { daysLeft, totalDays, dayOfMonth, monthLabel };
}

export const MONTH_GOAL_EMOJIS = ['🎯', '💪', '📚', '💰', '🧘', '🏠', '🎨', '🌱', '⏰', '✨'];

export const MONTH_GOAL_TEMPLATES: Array<{ title: string; emoji: string }> = [
  { title: 'Move my body 3x/week', emoji: '💪' },
  { title: 'Read 2 books', emoji: '📚' },
  { title: 'Save $200', emoji: '💰' },
  { title: 'Sleep by 10:30 PM', emoji: '⏰' },
  { title: 'Declutter 1 room', emoji: '🏠' },
  { title: 'Cook 4 nights/week', emoji: '🌱' },
];

export interface MonthHeatmapDayCell {
  dateKey: string;
  dayNumber: number;
  completedCount: number;
  level: 0 | 1 | 2 | 3;
  isToday: boolean;
  isFuture: boolean;
}

export function getMonthCalendarGrid(
  monthKey: string,
  reminders: ReminderItem[],
  routines: RoutineItem[],
  routineLogs: RoutineLogItem[],
  quickWins: QuickWinItem[],
  dailyMoods: Record<string, MoodLevel>,
  nowMs: number = Date.now()
): {
  leadingEmptyDays: number;
  days: MonthHeatmapDayCell[];
} {
  const [yStr, mStr] = monthKey.split('-');
  const year = parseInt(yStr, 10) || new Date(nowMs).getFullYear();
  const monthNum = (parseInt(mStr, 10) || new Date(nowMs).getMonth() + 1) - 1;
  const firstDay = new Date(year, monthNum, 1, 12, 0, 0, 0);
  const totalDays = new Date(year, monthNum + 1, 0).getDate();
  const leadingEmptyDays = (firstDay.getDay() + 6) % 7;
  const todayKey = getLocalDateKey(nowMs);
  const activeRoutineIds = new Set(routines.filter((r) => r.active).map((r) => r.id));

  const days: MonthHeatmapDayCell[] = [];
  for (let day = 1; day <= totalDays; day++) {
    const dt = new Date(year, monthNum, day, 12, 0, 0, 0);
    const dateKey = getLocalDateKey(dt.getTime());
    const isToday = dateKey === todayKey;
    const isFuture = dateKey > todayKey;

    if (isFuture) {
      days.push({
        dateKey,
        dayNumber: day,
        completedCount: 0,
        level: 0,
        isToday,
        isFuture,
      });
      continue;
    }

    const doneRems = reminders.filter(
      (r) => r.status === 'done' && getLocalDateKey(r.dueAtMs) === dateKey
    ).length;
    const doneRoutines = routineLogs.filter(
      (l) =>
        l.dateKey === dateKey &&
        l.status === 'done' &&
        (activeRoutineIds.size === 0 || activeRoutineIds.has(l.routineId))
    ).length;
    const doneWins = quickWins.filter((w) => w.dateKey === dateKey && w.done).length;
    const hasMood = Boolean(dailyMoods[dateKey]);

    const completedCount = doneRems + doneRoutines + doneWins + (hasMood ? 1 : 0);
    const level: 0 | 1 | 2 | 3 =
      completedCount >= 4 ? 3 : completedCount >= 2 ? 2 : completedCount >= 1 ? 1 : 0;

    days.push({
      dateKey,
      dayNumber: day,
      completedCount,
      level,
      isToday,
      isFuture,
    });
  }

  return { leadingEmptyDays, days };
}
