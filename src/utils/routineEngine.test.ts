import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRAIN_DUMP_CARDS,
  buildMorningBriefingSummary,
  computeDueWindowEndMs,
  computeNextEscalationMs,
  computeNextScheduledReminders,
  computeRoutineStats,
  computeRoutineStreak,
  computeWeeklyProgress,
  evaluateBeforeTimeNudges,
  evaluateDueRoutines,
  evaluateDueVitalAlarms,
  evaluatePlanAheadNudges,
  evaluateScheduledPlannerTriggers,
  formatNotificationTitle,
  formatOverdueDuration,
  getChallengeDayNumber,
  getDailyWarmLine,
  getLocalDateKey,
  getMilestoneHit,
  getMonthCalendarGrid,
  getMonthDaysRemaining,
  getSmartSnoozeSuggestion,
  getSnoozePresets,
  getHomeHeroGreeting,
  getNextUpEntry,
  getWeekDateRangeLabel,
  getWeekDaysMonToSun,
  getWeekKeyMonday,
  getWeekNumberInYear,
  getWeekStreakDots,
  getYesterdayMissedItems,
  incrementCountedReminder,
  isSundayDateKey,
  isTodayItemOverdue,
  isTodayTimelineReminder,
  rolloverEndOfDayMissedItems,
  shouldAllowAiForContent,
} from './routineEngine';
import type {
  BrainDumpItem,
  Challenge30State,
  MonthGoalItem,
  ReminderItem,
  RoutineItem,
  RoutineLogItem,
  UserPreferences,
} from '../types/companion';

const NOV_24_0830 = new Date(2026, 10, 24, 8, 30, 0, 0).getTime(); // Tuesday Nov 24, 2026
const NOV_24_1930 = new Date(2026, 10, 24, 19, 30, 0, 0).getTime(); // Evening 7:30 PM

function makeLog(
  routineId: string,
  dayOffset: number,
  status: RoutineLogItem['status'] = 'done',
  refMs: number = NOV_24_0830
): RoutineLogItem {
  const d = new Date(refMs);
  d.setDate(d.getDate() + dayOffset);
  const key = getLocalDateKey(d.getTime());
  return {
    id: `log_${routineId}_${key}`,
    ownerId: 'u1',
    routineId,
    routineTitle: 'Take vitamins',
    dateKey: key,
    scheduledTime: '08:00',
    status,
    attempts: 1,
    respondedAtMs: d.getTime(),
    clientCreatedAtMs: d.getTime(),
    clientUpdatedAtMs: d.getTime(),
  };
}

test('escalates repeat check-ins every 15 minutes when Not yet is selected', () => {
  const scheduled = new Date(2026, 10, 24, 8, 0, 0, 0).getTime();
  assert.equal(computeNextEscalationMs(scheduled, 0, 15), scheduled);
  assert.equal(computeNextEscalationMs(scheduled, 1, 15), scheduled + 15 * 60_000);
  assert.equal(computeNextEscalationMs(scheduled, 2, 15), scheduled + 30 * 60_000);
});

test('evaluates due routines and respects snoozed / done / skipped states', () => {
  const routines: RoutineItem[] = [
    {
      id: 'rt1',
      ownerId: 'u1',
      title: 'Take vitamins',
      timeOfDay: '08:00',
      repeatIntervalMinutes: 15,
      active: true,
      clientCreatedAtMs: NOV_24_0830,
      clientUpdatedAtMs: NOV_24_0830,
    },
    {
      id: 'rt2',
      ownerId: 'u1',
      title: 'Evening journal',
      timeOfDay: '21:00',
      repeatIntervalMinutes: 15,
      active: true,
      clientCreatedAtMs: NOV_24_0830,
      clientUpdatedAtMs: NOV_24_0830,
    },
  ];

  const due1 = evaluateDueRoutines(routines, [], NOV_24_0830);
  assert.equal(due1.length, 2);
  assert.equal(due1[0].isDueNow, true);
  assert.equal(due1[1].isDueNow, false);

  const snoozedLogs: RoutineLogItem[] = [
    {
      id: 'log1',
      ownerId: 'u1',
      routineId: 'rt1',
      routineTitle: 'Take vitamins',
      dateKey: getLocalDateKey(NOV_24_0830),
      scheduledTime: '08:00',
      status: 'snoozed',
      attempts: 1,
      snoozedUntilMs: new Date(2026, 10, 24, 8, 40, 0, 0).getTime(),
      respondedAtMs: new Date(2026, 10, 24, 8, 25, 0, 0).getTime(),
      clientCreatedAtMs: NOV_24_0830,
      clientUpdatedAtMs: NOV_24_0830,
    },
  ];
  const due2 = evaluateDueRoutines(routines, snoozedLogs, NOV_24_0830);
  assert.equal(due2[0].isDueNow, false);
  assert.equal(due2[0].nextPromptMs, new Date(2026, 10, 24, 8, 40, 0, 0).getTime());

  // Skipped routine for today is excluded from due prompts
  const skippedLogs: RoutineLogItem[] = [makeLog('rt1', 0, 'skipped')];
  const due3 = evaluateDueRoutines(routines, skippedLogs, NOV_24_0830);
  assert.equal(due3.length, 1);
  assert.equal(due3[0].routine.id, 'rt2');
});

test('builds morning briefing summarizing vital tasks and routines', () => {
  const reminders: ReminderItem[] = [
    {
      id: 'rem1',
      ownerId: 'u1',
      rawText: 'Finish design',
      title: 'Finish design',
      dueAtMs: NOV_24_0830 + 3_600_000,
      dueAtIso: new Date(NOV_24_0830 + 3_600_000).toISOString(),
      status: 'pending',
      source: 'rule',
      isVital: true,
      clientCreatedAtMs: NOV_24_0830,
      clientUpdatedAtMs: NOV_24_0830,
    },
  ];
  const routines: RoutineItem[] = [
    {
      id: 'rt1',
      ownerId: 'u1',
      title: 'Hydrate',
      timeOfDay: '08:00',
      repeatIntervalMinutes: 15,
      active: true,
      clientCreatedAtMs: NOV_24_0830,
      clientUpdatedAtMs: NOV_24_0830,
    },
  ];
  const briefing = buildMorningBriefingSummary(reminders, routines, [], NOV_24_0830);
  assert.ok(briefing.title.includes('1 task, 1 routine'));
  assert.ok(briefing.body.includes('Finish design'));
  assert.ok(briefing.body.includes('Hydrate'));
});

test('computes consecutive streaks, weekly skip day preservation, best streak, and evening warning', () => {
  const createdMs = new Date(2026, 10, 10, 8, 0, 0, 0).getTime();
  const routine: RoutineItem = {
    id: 'rt1',
    ownerId: 'u1',
    title: 'Stretch',
    timeOfDay: '08:00',
    repeatIntervalMinutes: 15,
    active: true,
    clientCreatedAtMs: createdMs,
    clientUpdatedAtMs: createdMs,
  };

  // Done 0, skipped -1 (Monday), done -2, -3 -> streak 3 (skip keeps streak alive without inflating count)
  const logsWithSkip: RoutineLogItem[] = [
    makeLog('rt1', 0, 'done'),
    makeLog('rt1', -1, 'skipped'),
    makeLog('rt1', -2, 'done'),
    makeLog('rt1', -3, 'done'),
  ];
  assert.equal(computeRoutineStreak('rt1', logsWithSkip, NOV_24_0830), 3);

  const statsWithSkip = computeRoutineStats(routine, logsWithSkip, NOV_24_0830);
  assert.equal(statsWithSkip.currentStreak, 3);
  assert.equal(statsWithSkip.bestStreak, 3);
  assert.equal(statsWithSkip.skipsUsedThisWeek, 1);
  assert.equal(statsWithSkip.skipsRemainingThisWeek, 0);
  assert.equal(statsWithSkip.canUseSkipToday, false);
  assert.equal(statsWithSkip.heatmapDays.length, 84);

  // Evening warning appears when >= 6 PM, streak > 0, and not done today
  const ongoingStreakLogs = [-1, -2, -3, -4].map((d) => makeLog('rt1', d, 'done'));
  const eveningStats = computeRoutineStats(routine, ongoingStreakLogs, NOV_24_1930);
  assert.equal(eveningStats.currentStreak, 4);
  assert.equal(eveningStats.skipsRemainingThisWeek, 1);
  assert.equal(eveningStats.canUseSkipToday, true);
  assert.ok(eveningStats.eveningStreakWarning?.includes('keep your 4-day streak'));

  // Broken streak shows warm encouragement + preserves bestStreak
  const oldBestLogs = [-3, -4, -5, -6, -7].map((d) => makeLog('rt1', d, 'done'));
  const brokenStats = computeRoutineStats(routine, oldBestLogs, NOV_24_0830);
  assert.equal(brokenStats.currentStreak, 0);
  assert.equal(brokenStats.bestStreak, 5);
  assert.ok(brokenStats.brokenEncouragement?.includes('5 days'));
});

test('detects streak milestones at 3, 7, 14, 30, 100', () => {
  assert.equal(getMilestoneHit(3, 2), 3);
  assert.equal(getMilestoneHit(7, 6), 7);
  assert.equal(getMilestoneHit(14, 13), 14);
  assert.equal(getMilestoneHit(30, 29), 30);
  assert.equal(getMilestoneHit(100, 99), 100);
  assert.equal(getMilestoneHit(8, 7), null);
});

test('formats live overdue durations and smart snooze presets', () => {
  const dueMs = NOV_24_0830 - 25 * 60_000;
  assert.equal(formatOverdueDuration(dueMs, NOV_24_0830), 'Overdue by 25 min');
  assert.equal(formatOverdueDuration(NOV_24_0830 - 90 * 60_000, NOV_24_0830), 'Overdue by 1h 30m');

  assert.equal(getSmartSnoozeSuggestion({ '10': 2, '30': 5, '60': 1 }, 15), 30);
  assert.equal(getSmartSnoozeSuggestion({}, 15), 15);

  const presets = getSnoozePresets(NOV_24_0830);
  assert.equal(presets.length, 5);
  assert.equal(presets[0].label, '10 min');
  assert.equal(presets[3].label, 'Tonight 8 PM');
  assert.equal(presets[4].label, 'Tomorrow morning');
});

test('rolls over undone past items to missed at end of day and surfaces yesterday missed items', () => {
  const yesterdayMs = new Date(2026, 10, 23, 14, 0, 0, 0).getTime();
  const createdTwoDaysAgo = new Date(2026, 10, 22, 7, 0, 0, 0).getTime();
  const reminders: ReminderItem[] = [
    {
      id: 'rem_yest',
      ownerId: 'u1',
      rawText: 'Pay bill',
      title: 'Pay bill',
      dueAtMs: yesterdayMs,
      dueAtIso: new Date(yesterdayMs).toISOString(),
      status: 'pending',
      source: 'rule',
      isVital: true,
      clientCreatedAtMs: yesterdayMs,
      clientUpdatedAtMs: yesterdayMs,
    },
  ];
  const routines: RoutineItem[] = [
    {
      id: 'rt_yest',
      ownerId: 'u1',
      title: 'Read 10 pages',
      timeOfDay: '20:00',
      repeatIntervalMinutes: 15,
      active: true,
      clientCreatedAtMs: createdTwoDaysAgo,
      clientUpdatedAtMs: createdTwoDaysAgo,
    },
  ];

  const rollover = rolloverEndOfDayMissedItems(reminders, routines, [], NOV_24_0830);
  assert.equal(rollover.changed, true);
  assert.equal(rollover.nextReminders[0].status, 'missed');
  assert.ok(rollover.nextLogs.some((l) => l.routineId === 'rt_yest' && l.status === 'missed'));

  const yesterdayMissed = getYesterdayMissedItems(
    rollover.nextReminders,
    routines,
    rollover.nextLogs,
    NOV_24_0830
  );
  assert.equal(yesterdayMissed.missedReminders.length, 1);
  assert.equal(yesterdayMissed.missedRoutines.length, 1);
});

test('computes Mon-Sun week slots and weekly progress comparison', () => {
  const slots = getWeekDaysMonToSun(NOV_24_0830);
  assert.equal(slots.length, 7);
  assert.equal(slots[0].dayShort, 'Mon');
  assert.equal(slots[6].dayShort, 'Sun');

  const remToday: ReminderItem = {
    id: 'r1',
    ownerId: 'u1',
    rawText: 'Call mom',
    title: 'Call mom',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    status: 'done',
    source: 'rule',
    isVital: false,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const remLastWeek: ReminderItem = {
    id: 'r0',
    ownerId: 'u1',
    rawText: 'Old task',
    title: 'Old task',
    dueAtMs: NOV_24_0830 - 7 * 86_400_000,
    dueAtIso: new Date(NOV_24_0830 - 7 * 86_400_000).toISOString(),
    status: 'missed',
    source: 'rule',
    isVital: false,
    clientCreatedAtMs: NOV_24_0830 - 7 * 86_400_000,
    clientUpdatedAtMs: NOV_24_0830 - 7 * 86_400_000,
  };

  const weekly = computeWeeklyProgress([remToday, remLastWeek], [], [], NOV_24_0830);
  assert.equal(weekly.thisWeekChecked, 1);
  assert.equal(weekly.thisWeekPercent, 100);
  assert.equal(weekly.lastWeekPercent, 0);
  assert.equal(weekly.trend, 'up');
  assert.equal(weekly.dailyBreakdown.length, 7);
});

test('computes Home greeting, Next Up priority item, and Mon-Sun streak dot strip', () => {
  assert.equal(
    getHomeHeroGreeting(3, 'Tamla', NOV_24_0830),
    'Grow AI: Good morning, Tamla! You have 3 things today.'
  );
  assert.equal(
    getHomeHeroGreeting(0, 'Tamla Lee', NOV_24_1930),
    'Grow AI: Good evening, Tamla! You are all caught up today.'
  );

  const overdueRem: ReminderItem = {
    id: 'r_ov',
    ownerId: 'u1',
    rawText: 'Pay rent',
    title: 'Pay rent',
    dueAtMs: NOV_24_0830 - 15 * 60_000,
    dueAtIso: new Date(NOV_24_0830 - 15 * 60_000).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: false,
    clientCreatedAtMs: NOV_24_0830 - 30 * 60_000,
    clientUpdatedAtMs: NOV_24_0830 - 30 * 60_000,
  };
  const upcomingRt: RoutineItem = {
    id: 'rt_next',
    ownerId: 'u1',
    title: 'Stretch',
    timeOfDay: '09:00',
    repeatIntervalMinutes: 15,
    active: true,
    clientCreatedAtMs: NOV_24_0830 - 86_400_000,
    clientUpdatedAtMs: NOV_24_0830 - 86_400_000,
  };

  const nextUp = getNextUpEntry([overdueRem], [upcomingRt], [], NOV_24_0830);
  assert.ok(nextUp);
  assert.equal(nextUp.id, 'r_ov');
  assert.equal(nextUp.isOverdue, true);
  assert.equal(nextUp.overdueLabel, 'Overdue by 15 min');

  const doneMondayLog = makeLog('rt_next', -1, 'done', NOV_24_0830);
  const dots = getWeekStreakDots([upcomingRt], [doneMondayLog], [], NOV_24_0830);
  assert.equal(dots.length, 7);
  assert.equal(dots[0].state, 'done'); // Monday done
  assert.equal(dots[1].isToday, true); // Tuesday today
  assert.equal(dots[1].state, 'pending');
  assert.equal(dots[2].state, 'future'); // Wednesday future
});


test('Sunday rest day never breaks a streak and marks heatmap Sundays as rest', () => {
  // Monday Nov 23, 2026: day before was Sunday Nov 22!
  const mondayNov23 = new Date(2026, 10, 23, 10, 0, 0, 0).getTime();
  const createdMs = new Date(2026, 10, 18, 8, 0, 0, 0).getTime();
  const routine: RoutineItem = {
    id: 'rt_sun',
    ownerId: 'u1',
    title: 'Journal',
    timeOfDay: '08:00',
    repeatIntervalMinutes: 15,
    active: true,
    clientCreatedAtMs: createdMs,
    clientUpdatedAtMs: createdMs,
  };
  // Done Fri (-3) & Sat (-2), nothing on Sunday (-1 -> Nov 22), Done Mon (0 -> Nov 23)
  assert.equal(isSundayDateKey('2026-11-22'), true);
  const logs: RoutineLogItem[] = [
    makeLog('rt_sun', -3, 'done', mondayNov23),
    makeLog('rt_sun', -2, 'done', mondayNov23),
    makeLog('rt_sun', 0, 'done', mondayNov23),
  ];
  assert.equal(computeRoutineStreak('rt_sun', logs, mondayNov23, true), 3);
  assert.equal(computeRoutineStreak('rt_sun', logs, mondayNov23, false), 1);

  const stats = computeRoutineStats(routine, logs, mondayNov23, true);
  const sunCell = stats.heatmapDays.find((c) => c.dateKey === '2026-11-22');
  assert.equal(sunCell?.state, 'rest');
});

test('evaluates Vital 3-minute alarms up to 5 repeats and formats distinct alert titles', () => {
  const dueMs = new Date(2026, 10, 24, 9, 0, 0, 0).getTime();
  const vitalRem: ReminderItem = {
    id: 'rem_v1',
    ownerId: 'u1',
    rawText: 'Take medicine',
    title: 'Take medicine',
    dueAtMs: dueMs,
    dueAtIso: new Date(dueMs).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: true,
    clientCreatedAtMs: dueMs - 60_000,
    clientUpdatedAtMs: dueMs - 60_000,
  };

  const atDue = evaluateDueVitalAlarms([vitalRem], dueMs, true);
  assert.equal(atDue.length, 1);
  assert.equal(atDue[0].repeatStep, 0);

  const atMin9 = evaluateDueVitalAlarms([vitalRem], dueMs + 9 * 60_000, true);
  assert.equal(atMin9[0].repeatStep, 3);

  // Stops after 5 repeats (step 5 at +15 min is ignored)
  const atMin15 = evaluateDueVitalAlarms([vitalRem], dueMs + 15 * 60_000, true);
  assert.equal(atMin15.length, 0);

  assert.equal(formatNotificationTitle({ kind: 'alarm', itemTitle: 'Take medicine' }), 'Alarm: Take medicine');
  assert.equal(formatNotificationTitle({ kind: 'reminder', itemTitle: 'Buy milk' }), 'Reminder: Buy milk');
  assert.equal(
    formatNotificationTitle({ kind: 'overdue', itemTitle: 'Buy milk', overdueMin: 12 }),
    'Overdue (12 min): Buy milk'
  );
  assert.equal(
    formatNotificationTitle({ kind: 'routine', itemTitle: 'Stretch' }),
    'Routine Check-In: Have you done Stretch?'
  );
});

test('evaluates Plan tomorrow, Sunday reset, and 1st-of-month planner triggers and 30-day challenge progress', () => {
  const prefs: UserPreferences = {
    morningBriefingTime: '06:00',
    pushEnabled: true,
    lastBriefingDateKey: '',
    planTomorrowEnabled: true,
    planTomorrowTime: '21:00',
    sundayResetReminderEnabled: true,
    monthGoalsReminderEnabled: true,
  };

  // Sunday Nov 1, 2026 at 08:00 AM -> month_goals!
  const sunNov1_0800 = new Date(2026, 10, 1, 8, 0, 0, 0).getTime();
  const triggersMorning = evaluateScheduledPlannerTriggers(prefs, sunNov1_0800);
  assert.equal(triggersMorning.length, 1);
  assert.equal(triggersMorning[0].id, 'month_goals');

  // Sunday Nov 1, 2026 at 18:00 -> sunday_reset!
  const sunNov1_1800 = new Date(2026, 10, 1, 18, 0, 0, 0).getTime();
  const triggersReset = evaluateScheduledPlannerTriggers(prefs, sunNov1_1800);
  assert.equal(triggersReset[0].id, 'sunday_reset');

  // Any day at 21:00 -> plan_tomorrow!
  const nov24_2100 = new Date(2026, 10, 24, 21, 0, 0, 0).getTime();
  const triggersNight = evaluateScheduledPlannerTriggers(prefs, nov24_2100);
  assert.equal(triggersNight[0].id, 'plan_tomorrow');

  const ch: Challenge30State = {
    id: 'ch1',
    ownerId: 'u1',
    habitTitle: 'Read 10 mins',
    whyItMatters: 'Calm my mind',
    startDateKey: '2026-11-20',
    completedDateKeys: ['2026-11-20', '2026-11-21'],
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  assert.equal(getChallengeDayNumber(ch, NOV_24_0830), 3);

  // Sunday on Home streak strip always shows as 'rest' when sundayRestEnabled is true
  const dotsWithRest = getWeekStreakDots([], [], [], NOV_24_0830, true);
  assert.equal(dotsWithRest[6].dayShort, 'Sun');
  assert.equal(dotsWithRest[6].state, 'rest');

  // Offline warm line changes across days deterministically
  const lineDay1 = getDailyWarmLine(NOV_24_0830);
  const lineDay2 = getDailyWarmLine(NOV_24_0830 + 86_400_000);
  assert.ok(lineDay1.length > 10);
  assert.notEqual(lineDay1, lineDay2);
});



test('weekly progress does not report +100% vs last week when prior week has no data', () => {
  const remToday: ReminderItem = {
    id: 'r_curr',
    ownerId: 'u1',
    rawText: 'Hydrate',
    title: 'Hydrate',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    status: 'done',
    source: 'rule',
    isVital: false,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const weekly = computeWeeklyProgress([remToday], [], [], NOV_24_0830);
  assert.equal(weekly.lastWeekTotal, 0);
  assert.equal(weekly.hasPriorWeekData, false);
  assert.equal(weekly.deltaPercent, 0);
  assert.equal(weekly.trend, 'same');
});

test('morning briefing preview counts active routines even after completed today when includeCompletedRoutines is true', () => {
  const rt: RoutineItem = {
    id: 'rt_done_today',
    ownerId: 'u1',
    title: 'Take vitamins',
    timeOfDay: '07:00',
    repeatIntervalMinutes: 15,
    active: true,
    clientCreatedAtMs: NOV_24_0830 - 86_400_000,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const doneTodayLog = makeLog('rt_done_today', 0, 'done', NOV_24_0830);
  const preview = buildMorningBriefingSummary([], [rt], [doneTodayLog], NOV_24_0830, {
    includeCompletedRoutines: true,
  });
  assert.equal(preview.activeRoutines.length, 1);
  assert.ok(preview.title.includes('1 routine'));
});

test('computes week number, date range, days left in month, and month heatmap calendar', () => {
  assert.equal(getWeekNumberInYear(NOV_24_0830), 48);
  assert.equal(getWeekDateRangeLabel('2026-11-23'), 'Nov 23 – 29');

  const monthStats = getMonthDaysRemaining(NOV_24_0830);
  assert.equal(monthStats.dayOfMonth, 24);
  assert.equal(monthStats.totalDays, 30);
  assert.equal(monthStats.daysLeft, 6);

  const remDone: ReminderItem = {
    id: 'r_m1',
    ownerId: 'u1',
    rawText: 'Walk',
    title: 'Walk',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    status: 'done',
    source: 'rule',
    isVital: false,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const grid = getMonthCalendarGrid(
    '2026-11',
    [remDone],
    [],
    [],
    [],
    { '2026-11-24': 'very_happy' },
    NOV_24_0830
  );
  assert.equal(grid.days.length, 30);
  // Nov 1, 2026 is a Sunday -> 6 leading Mon-Sat empty slots
  assert.equal(grid.leadingEmptyDays, 6);
  const nov24 = grid.days.find((d) => d.dateKey === '2026-11-24');
  assert.ok(nov24);
  assert.equal(nov24.isToday, true);
  assert.equal(nov24.completedCount, 2);
  assert.equal(nov24.level, 2);
});



test('keeps Week, Month, and Brain Dump Top 3 out of Today timeline & Next Up', () => {
  const todayRem: ReminderItem = {
    id: 'r_today',
    ownerId: 'u1',
    rawText: 'Pay internet',
    title: 'Pay internet',
    dueAtMs: NOV_24_0830 + 60 * 60_000,
    dueAtIso: new Date(NOV_24_0830 + 60 * 60_000).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: false,
    scope: 'today',
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const weekRem: ReminderItem = {
    ...todayRem,
    id: 'r_week',
    title: 'Reach out to 2 people',
    scope: 'week',
    itemType: 'counted',
    targetCount: 2,
    currentCount: 0,
    dueAtMs: NOV_24_0830 - 60_000,
  };
  const monthRem: ReminderItem = {
    ...todayRem,
    id: 'r_month',
    title: 'Give pastor 5,000 naira',
    scope: 'month',
    itemType: 'plan_ahead',
    dueAtMs: NOV_24_0830 - 120_000,
  };
  const bdTop3Rem: ReminderItem = {
    ...todayRem,
    id: 'r_bd3',
    title: 'Top 3 vital',
    scope: 'week',
    isVital: true,
    isBrainDumpTop3: true,
    dueAtMs: NOV_24_0830 - 180_000,
  };

  const all = [todayRem, weekRem, monthRem, bdTop3Rem];
  const todayOnly = all.filter(isTodayTimelineReminder);
  assert.deepEqual(
    todayOnly.map((r) => r.id),
    ['r_today']
  );

  const nextUp = getNextUpEntry(all, [], [], NOV_24_0830);
  assert.equal(nextUp?.id, 'r_today');
});

test('computes scope due windows and auto-resets repeating items on period rollover', () => {
  const nov24Window = computeDueWindowEndMs('today', NOV_24_0830);
  assert.equal(
    nov24Window,
    new Date(2026, 10, 24, 23, 59, 59, 999).getTime()
  );

  const weekWindow = computeDueWindowEndMs('week', NOV_24_0830); // Sun Nov 29
  assert.equal(
    weekWindow,
    new Date(2026, 10, 29, 23, 59, 59, 999).getTime()
  );

  const monthWindow = computeDueWindowEndMs('month', NOV_24_0830); // Nov 30
  assert.equal(
    monthWindow,
    new Date(2026, 10, 30, 23, 59, 59, 999).getTime()
  );

  // Even at 19:30, a Today item due at 08:30 stays pending until midnight!
  const openAt1930: ReminderItem = {
    id: 'r_open',
    ownerId: 'u1',
    rawText: 'Clean desk',
    title: 'Clean desk',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    dueWindowEndMs: nov24Window,
    status: 'pending',
    source: 'rule',
    isVital: false,
    scope: 'today',
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const sameDayRoll = rolloverEndOfDayMissedItems([openAt1930], [], [], NOV_24_1930);
  assert.equal(sameDayRoll.changed, false);
  assert.equal(sameDayRoll.nextReminders[0].status, 'pending');

  // Repeating item completed yesterday resets to pending for today
  const yesterdayMorning = new Date(2026, 10, 23, 8, 0, 0, 0).getTime();
  const repeatingRem: ReminderItem = {
    id: 'r_rep',
    ownerId: 'u1',
    rawText: 'Water plants',
    title: 'Water plants',
    dueAtMs: yesterdayMorning,
    dueAtIso: new Date(yesterdayMorning).toISOString(),
    dueWindowEndMs: computeDueWindowEndMs('today', yesterdayMorning),
    status: 'done',
    source: 'rule',
    isVital: false,
    scope: 'today',
    itemType: 'repeating',
    recurrence: 'daily',
    lastResetPeriodKey: '2026-11-23',
    clientCreatedAtMs: yesterdayMorning,
    clientUpdatedAtMs: yesterdayMorning,
  };
  const nextDayRoll = rolloverEndOfDayMissedItems([repeatingRem], [], [], NOV_24_0830);
  assert.equal(nextDayRoll.changed, true);
  assert.equal(nextDayRoll.nextReminders[0].status, 'pending');
  assert.equal(nextDayRoll.nextReminders[0].lastResetPeriodKey, '2026-11-24');
});

test('increments counted items and auto-completes at target', () => {
  const counted: ReminderItem = {
    id: 'r_cnt',
    ownerId: 'u1',
    rawText: 'Reach out to 2 people',
    title: 'Reach out to 2 people',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: false,
    scope: 'week',
    itemType: 'counted',
    targetCount: 2,
    currentCount: 0,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };

  const step1 = incrementCountedReminder(counted, 1, NOV_24_0830);
  assert.equal(step1.currentCount, 1);
  assert.equal(step1.status, 'pending');

  const step2 = incrementCountedReminder(step1, 1, NOV_24_0830);
  assert.equal(step2.currentCount, 2);
  assert.equal(step2.status, 'done');

  const stepBack = incrementCountedReminder(step2, -1, NOV_24_0830);
  assert.equal(stepBack.currentCount, 1);
  assert.equal(stepBack.status, 'pending');
});

test('evaluates plan-ahead nudges, Today/Week/Month triggers, and gratitude AI opt-out', () => {
  const dueNov29 = new Date(2026, 10, 29, 9, 0, 0, 0).getTime(); // 5 days after Nov 24
  const planAheadRem: ReminderItem = {
    id: 'r_pa',
    ownerId: 'u1',
    rawText: 'Give pastor 5,000 naira',
    title: 'Give pastor 5,000 naira',
    dueAtMs: dueNov29,
    dueAtIso: new Date(dueNov29).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: false,
    scope: 'month',
    itemType: 'plan_ahead',
    leadDaysBefore: 5,
    notes: 'Amount: 5,000 naira',
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };

  const at5d = evaluatePlanAheadNudges([planAheadRem], NOV_24_0830);
  assert.equal(at5d.length, 1);
  assert.equal(at5d[0].milestoneKind, 'lead_start');

  const nov27 = new Date(2026, 10, 27, 9, 0, 0, 0).getTime();
  const at2d = evaluatePlanAheadNudges([planAheadRem], nov27);
  assert.equal(at2d[0].milestoneKind, 'two_days_before');

  const prefs: UserPreferences = {
    morningBriefingTime: '06:00',
    pushEnabled: true,
    lastBriefingDateKey: '',
    aiAllowGratitude: false,
  };
  const openToday: ReminderItem = {
    ...planAheadRem,
    id: 'r_td',
    scope: 'today',
    itemType: 'one_off',
    dueAtMs: NOV_24_0830,
  };
  const nudges14 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 24, 14, 0, 0, 0).getTime(),
    [openToday]
  );
  assert.ok(nudges14.some((t) => t.id === 'today_nudge_14'));

  const wed12 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 25, 12, 0, 0, 0).getTime(),
    [{ ...openToday, id: 'r_wk', scope: 'week' }]
  );
  assert.ok(wed12.some((t) => t.id === 'week_wednesday'));

  const monthEnd18 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 30, 18, 0, 0, 0).getTime(),
    [planAheadRem]
  );
  assert.ok(monthEnd18.some((t) => t.id === 'month_end'));

  assert.equal(shouldAllowAiForContent('gratitude', false), false);
  assert.equal(shouldAllowAiForContent('gratitude', true), true);
  assert.equal(shouldAllowAiForContent('capture', false), true);
});

test('enforces Today anytime vs before_time overdue rules, Week/Month summary triggers, Top 3 label, and Next reminders preview', () => {
  // Brain Dump Top 3 renamed cleanly without Auto Vital
  const top3Card = BRAIN_DUMP_CARDS.find((c) => c.id === 'top3');
  assert.equal(top3Card?.title, 'Top 3 for this week');
  assert.ok(!top3Card?.placeholder.toLowerCase().includes('vital'));

  // Anytime today item is NEVER overdue before midnight
  const anytimeRem: ReminderItem = {
    id: 'r_any',
    ownerId: 'u1',
    rawText: 'Clean desk',
    title: 'Clean desk',
    dueAtMs: NOV_24_0830,
    dueAtIso: new Date(NOV_24_0830).toISOString(),
    status: 'pending',
    source: 'rule',
    isVital: false,
    scope: 'today',
    todayMode: 'anytime',
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  assert.equal(isTodayItemOverdue(anytimeRem, NOV_24_1930), false);

  // Before a time nudges every 15m before deadline, and marks Overdue after deadline
  const before3PmMs = new Date(2026, 10, 24, 15, 0, 0, 0).getTime();
  const created1230Ms = new Date(2026, 10, 24, 12, 30, 0, 0).getTime();
  const beforeRem: ReminderItem = {
    ...anytimeRem,
    id: 'r_bef',
    title: 'Finish design',
    dueAtMs: before3PmMs,
    dueAtIso: new Date(before3PmMs).toISOString(),
    todayMode: 'before_time',
    repeatFrequencyMinutes: 15,
    clientCreatedAtMs: created1230Ms,
    clientUpdatedAtMs: created1230Ms,
  };
  assert.equal(isTodayItemOverdue(beforeRem, created1230Ms + 20 * 60_000), false);
  const preNudges = evaluateBeforeTimeNudges([beforeRem], created1230Ms + 20 * 60_000);
  assert.equal(preNudges.length, 1);
  assert.equal(preNudges[0].isOverdue, false);
  assert.equal(preNudges[0].step, 1);

  assert.equal(isTodayItemOverdue(beforeRem, before3PmMs + 10 * 60_000), true);
  const overdueNudges = evaluateBeforeTimeNudges([beforeRem], before3PmMs + 10 * 60_000);
  assert.equal(overdueNudges.length, 1);
  assert.equal(overdueNudges[0].isOverdue, true);
  assert.ok(overdueNudges[0].title.includes('Overdue'));

  // Week summary counts Brain Dump + Week items (Wed/Fri/Sat 5 PM)
  const prefs: UserPreferences = {
    morningBriefingTime: '06:00',
    pushEnabled: true,
    lastBriefingDateKey: '',
  };
  const weekKey = getWeekKeyMonday(NOV_24_0830);
  const bdItem: BrainDumpItem = {
    id: 'bd1',
    ownerId: 'u1',
    weekKey,
    category: 'unsorted',
    title: 'Call bank',
    done: false,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const fri17 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 27, 17, 0, 0, 0).getTime(),
    [],
    [bdItem],
    []
  );
  assert.ok(fri17.some((t) => t.id === 'week_friday' && t.title.includes('1 week item still open')));

  const sat17 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 28, 17, 0, 0, 0).getTime(),
    [],
    [bdItem],
    []
  );
  assert.ok(sat17.some((t) => t.id === 'week_saturday'));

  // Month 8th/15th/22nd and 3 days left summary
  const monthGoal: MonthGoalItem = {
    id: 'mg1',
    ownerId: 'u1',
    monthKey: '2026-11',
    title: 'Read 2 books',
    done: true,
    clientCreatedAtMs: NOV_24_0830,
    clientUpdatedAtMs: NOV_24_0830,
  };
  const nov8 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 8, 9, 0, 0, 0).getTime(),
    [],
    [],
    [monthGoal]
  );
  assert.ok(nov8.some((t) => t.id === 'month_checkin_8' && t.title.includes('1/1')));

  const nov27 = evaluateScheduledPlannerTriggers(
    prefs,
    new Date(2026, 10, 27, 9, 0, 0, 0).getTime(),
    [],
    [],
    [monthGoal]
  );
  assert.ok(nov27.some((t) => t.id === 'month_three_days_left'));

  // Next reminders preview returns chronological items
  const nextList = computeNextScheduledReminders({
    preferences: prefs,
    reminders: [anytimeRem, beforeRem],
    routines: [],
    routineLogs: [],
    brainDumpItems: [bdItem],
    monthGoals: [monthGoal],
    nowMs: NOV_24_0830,
  });
  assert.ok(nextList.length >= 4);
  for (let i = 1; i < nextList.length; i++) {
    assert.ok(nextList[i].nextAtMs >= nextList[i - 1].nextAtMs);
  }
});



