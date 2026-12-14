import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  Clock,
  HelpCircle,
  Minus,
  Plus,
  Repeat,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ItemType,
  MoodLevel,
  MonthGoalItem,
  QuickWinItem,
  ReminderItem,
  ReminderMode,
  RoutineItem,
  RoutineLogItem,
  TodaySubView,
  WeekGoalItem,
} from '../types/companion';
import { formatExactTime } from '../utils/captureParser';
import {
  computeRoutineStreak,
  formatClockTime,
  formatDueWindowLabel,
  formatOverdueDuration,
  formatTimeOfDay12h,
  getLocalDateKey,
  getMonthKey,
  getRoutineColorOption,
  getScheduledMsForDateKey,
  getTodayScheduledMs,
  getWeekDaysMonToSun,
  getWeekKeyMonday,
  getYesterdayMissedItems,
  isItemSnoozedInFuture,
  isTodayItemOverdue,
  isTodayTimelineReminder,
} from '../utils/routineEngine';
import { EmptyStateIllustration } from './EmptyStateIllustration';
import { MonthPlannerSection } from './MonthPlannerSection';
import { ProgressRing } from './ProgressRing';
import type { SnoozeTarget } from './SnoozeModal';
import { WeekPlannerSection } from './WeekPlannerSection';
import { playSound } from '../services/soundEngine';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

import type { BrainDumpItem } from '../types/companion';

interface TodayViewProps {
  todaySubView: TodaySubView;
  onChangeSubView: (sub: TodaySubView) => void;
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  dailyMoods: Record<string, MoodLevel>;
  quickWins: QuickWinItem[];
  monthGoals: MonthGoalItem[];
  weekReflections: Record<string, string>;
  weekWords: Record<string, string>;
  weekResetChecks: Record<string, string[]>;
  monthReviews: Record<string, string>;
  weekGoals: WeekGoalItem[];
  brainDumpItems: BrainDumpItem[];
  sundayRestEnabled?: boolean;
  nowTick: number;
  onToggleReminderDone: (id: string) => void;
  onIncrementReminderCount: (id: string, delta: number) => void;
  onChangeReminderMode: (id: string, mode: ReminderMode) => void;
  onSkipReminderToday: (id: string) => void;
  onDeleteReminder: (id: string) => void;
  onRespondRoutine: (
    routine: RoutineItem,
    action: 'done' | 'not_yet' | 'skipped',
    dateKey?: string
  ) => void;
  onQuickSnooze15: (target: SnoozeTarget) => void;
  onOpenSnooze: (target: SnoozeTarget) => void;
  onDoMissedReminderNow: (id: string) => void;
  onDoMissedRoutineNow: (log: RoutineLogItem) => void;
  onSetMood: (dateKey: string, mood: MoodLevel) => void;
  onAddQuickWin: (dateKey: string, title: string) => void;
  onToggleQuickWin: (id: string) => void;
  onDeleteQuickWin: (id: string) => void;
  onAddMonthGoal: (monthKey: string, title: string, emoji?: string) => void;
  onToggleMonthGoal: (id: string) => void;
  onUpdateMonthGoal: (
    id: string,
    patch: { emoji?: string; progress?: number; done?: boolean }
  ) => void;
  onDeleteMonthGoal: (id: string) => void;
  onUpdateMonthReview: (monthKey: string, text: string) => void;
  onUpdateWeekReflection: (weekKey: string, text: string) => void;
  onUpdateWeekWord: (weekKey: string, word: string) => void;
  onToggleWeekResetItem: (weekKey: string, itemId: string) => void;
  onAddWeekGoal: (weekKey: string, title: string) => void;
  onToggleWeekGoal: (id: string) => void;
  onDeleteWeekGoal: (id: string) => void;
  onOpenBrainDump: () => void;
  onGoCapture: () => void;
  onOpenHelp: () => void;
  onCopyToToday?: (
    title: string,
    options?: { notes?: string; targetCount?: number; itemType?: ItemType }
  ) => void;
  onUpdateReminderLeadDays?: (id: string, leadTimesDays: number[]) => void;
}

interface TimelineEntry {
  key: string;
  sortMs: number;
  timeLabel: string;
  kind: 'reminder' | 'routine';
  title: string;
  isDone: boolean;
  isOverdue: boolean;
  overdueLabel: string | null;
  isSnoozedFuture: boolean;
  snoozedUntilMs?: number;
  snoozeCount: number;
  isSkipped: boolean;
  isVital?: boolean;
  streak: number;
  accentHex: string;
  reminder?: ReminderItem;
  routine?: RoutineItem;
}

const MOOD_OPTIONS: Array<{ id: MoodLevel; label: string; emoji: string }> = [
  { id: 'very_happy', label: 'Great', emoji: '😄' },
  { id: 'happy', label: 'Good', emoji: '🙂' },
  { id: 'okay', label: 'Okay', emoji: '😐' },
  { id: 'low', label: 'Low', emoji: '😔' },
  { id: 'sad', label: 'Rough', emoji: '😢' },
];

export const TodayView: React.FC<TodayViewProps> = ({
  todaySubView,
  onChangeSubView,
  reminders,
  routines,
  routineLogs,
  dailyMoods,
  quickWins,
  monthGoals,
  weekReflections,
  weekWords,
  weekResetChecks,
  monthReviews,
  weekGoals,
  brainDumpItems,
  sundayRestEnabled = true,
  nowTick,
  onToggleReminderDone,
  onIncrementReminderCount,
  onChangeReminderMode,
  onSkipReminderToday,
  onDeleteReminder,
  onRespondRoutine,
  onQuickSnooze15,
  onOpenSnooze,
  onDoMissedReminderNow,
  onDoMissedRoutineNow,
  onSetMood,
  onAddQuickWin,
  onToggleQuickWin,
  onDeleteQuickWin,
  onAddMonthGoal,
  onToggleMonthGoal,
  onUpdateMonthGoal,
  onDeleteMonthGoal,
  onUpdateMonthReview,
  onUpdateWeekReflection,
  onUpdateWeekWord,
  onToggleWeekResetItem,
  onAddWeekGoal,
  onToggleWeekGoal,
  onDeleteWeekGoal,
  onOpenBrainDump,
  onGoCapture,
  onOpenHelp,
  onCopyToToday,
  onUpdateReminderLeadDays,
}) => {
  const todayKey = getLocalDateKey(nowTick);
  const weekKey = getWeekKeyMonday(nowTick);
  const monthKey = getMonthKey(nowTick);

  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [quickWinDraft, setQuickWinDraft] = useState('');
  const [monthGoalDraft, setMonthGoalDraft] = useState('');
  const [weekGoalDraft, setWeekGoalDraft] = useState('');
  const [isMonthVoiceListening, setIsMonthVoiceListening] = useState(false);
  const monthRecRef = useRef<SpeechRecognitionLike | null>(null);

  const weekDays = useMemo(() => getWeekDaysMonToSun(nowTick), [nowTick]);
  const activeRoutines = useMemo(
    () => routines.filter((r) => r.active).sort((a, b) => a.timeOfDay.localeCompare(b.timeOfDay)),
    [routines]
  );
  const isViewingToday = selectedDateKey === todayKey;

  const yesterdayMissed = useMemo(
    () => getYesterdayMissedItems(reminders, routines, routineLogs, nowTick),
    [reminders, routines, routineLogs, nowTick]
  );
  const hasYesterdayMissed =
    isViewingToday &&
    (yesterdayMissed.missedReminders.length > 0 || yesterdayMissed.missedRoutines.length > 0);

  const handleToggleMonthVoice = () => {
    if (isMonthVoiceListening && monthRecRef.current) {
      playSound('micStop');
      monthRecRef.current.stop();
      setIsMonthVoiceListening(false);
      return;
    }

    const SpeechCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechCtor) {
      playSound('error');
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = navigator.language || 'en-US';
      rec.onresult = (event) => {
        let combined = '';
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript;
        }
        setMonthGoalDraft(combined.trimStart());
      };
      rec.onerror = () => {
        playSound('error');
        setIsMonthVoiceListening(false);
      };
      rec.onend = () => setIsMonthVoiceListening(false);
      monthRecRef.current = rec;
      rec.start();
      playSound('micStart');
      setIsMonthVoiceListening(true);
    } catch {
      playSound('error');
      setIsMonthVoiceListening(false);
    }
  };

  const todayTasks = reminders.filter(
    (r) =>
      isTodayTimelineReminder(r) &&
      (getLocalDateKey(r.dueAtMs) === todayKey || (r.status === 'pending' && r.dueAtMs < nowTick))
  );
  const doneTaskCount = todayTasks.filter((r) => r.status === 'done').length;
  const doneRoutineCount = activeRoutines.filter((rt) =>
    routineLogs.some(
      (l) =>
        l.routineId === rt.id &&
        l.dateKey === todayKey &&
        (l.status === 'done' || l.status === 'skipped')
    )
  ).length;
  const totalToday = todayTasks.length + activeRoutines.length;
  const completedToday = doneTaskCount + doneRoutineCount;
  const remainingToday = Math.max(0, totalToday - completedToday);

  const maxStreak = activeRoutines.reduce(
    (best, rt) => Math.max(best, computeRoutineStreak(rt.id, routineLogs, nowTick, sundayRestEnabled)),
    0
  );
  const encouragingLine =
    totalToday === 0
      ? 'Add one reminder or routine whenever you are ready.'
      : remainingToday === 0
      ? 'Everything for today is checked off — enjoy your free time!'
      : maxStreak > 0
      ? `${remainingToday} more to keep your ${maxStreak}-day streak alive.`
      : `${remainingToday} more ${remainingToday === 1 ? 'item' : 'items'} left for today.`;

  const overdueEntries: TimelineEntry[] = [];
  if (isViewingToday) {
    for (const rem of reminders) {
      if (!isTodayItemOverdue(rem, nowTick)) continue;
      overdueEntries.push({
        key: `ov_rem_${rem.id}`,
        sortMs: rem.dueAtMs,
        timeLabel: formatClockTime(rem.dueAtMs),
        kind: 'reminder',
        title: rem.title,
        isDone: false,
        isOverdue: true,
        overdueLabel: formatOverdueDuration(rem.dueAtMs, nowTick),
        isSnoozedFuture: false,
        snoozedUntilMs: rem.snoozedUntilMs,
        snoozeCount: rem.snoozeCount ?? 0,
        isSkipped: false,
        isVital: rem.isVital,
        streak: 0,
        accentHex: '#EA580C',
        reminder: rem,
      });
    }

    for (const rt of activeRoutines) {
      const log = routineLogs.find((l) => l.routineId === rt.id && l.dateKey === todayKey);
      if (log?.status === 'done' || log?.status === 'skipped' || log?.status === 'missed') continue;
      const snoozedFuture = isItemSnoozedInFuture(log?.snoozedUntilMs, nowTick);
      const scheduledMs = getTodayScheduledMs(rt.timeOfDay, nowTick);
      if (!snoozedFuture && nowTick > scheduledMs) {
        overdueEntries.push({
          key: `ov_rt_${rt.id}`,
          sortMs: scheduledMs,
          timeLabel: formatTimeOfDay12h(rt.timeOfDay),
          kind: 'routine',
          title: rt.title,
          isDone: false,
          isOverdue: true,
          overdueLabel: formatOverdueDuration(scheduledMs, nowTick),
          isSnoozedFuture: false,
          snoozedUntilMs: log?.snoozedUntilMs,
          snoozeCount: log?.snoozeCount ?? 0,
          isSkipped: false,
          streak: computeRoutineStreak(rt.id, routineLogs, nowTick, sundayRestEnabled),
          accentHex: getRoutineColorOption(rt.color).hex,
          routine: rt,
        });
      }
    }
    overdueEntries.sort((a, b) => a.sortMs - b.sortMs);
  }

  const overdueIds = new Set(overdueEntries.map((e) => (e.reminder ? e.reminder.id : e.routine?.id)));
  const timelineEntries: TimelineEntry[] = [];

  for (const rem of reminders) {
    if (!isTodayTimelineReminder(rem)) continue;
    if (getLocalDateKey(rem.dueAtMs) !== selectedDateKey) continue;
    if (isViewingToday && overdueIds.has(rem.id)) continue;

    const isDone = rem.status === 'done';
    const isAnytime = rem.todayMode === 'anytime';
    const snoozedFuture = !isDone && isItemSnoozedInFuture(rem.snoozedUntilMs, nowTick);
    const isOverdue = !isDone && isTodayItemOverdue(rem, nowTick);

    timelineEntries.push({
      key: `tl_rem_${rem.id}`,
      sortMs: rem.dueAtMs,
      timeLabel: isAnytime ? 'Anytime today' : formatClockTime(rem.dueAtMs),
      kind: 'reminder',
      title: rem.title,
      isDone,
      isOverdue,
      overdueLabel: isOverdue ? formatOverdueDuration(rem.dueAtMs, nowTick) : null,
      isSnoozedFuture: snoozedFuture,
      snoozedUntilMs: rem.snoozedUntilMs,
      snoozeCount: rem.snoozeCount ?? 0,
      isSkipped: false,
      isVital: rem.isVital,
      streak: 0,
      accentHex: '#1D4ED8',
      reminder: rem,
    });
  }

  for (const rt of activeRoutines) {
    const createdKey = getLocalDateKey(rt.clientCreatedAtMs || nowTick);
    const log = routineLogs.find((l) => l.routineId === rt.id && l.dateKey === selectedDateKey);
    if (!log && selectedDateKey < createdKey) continue;
    if (isViewingToday && overdueIds.has(rt.id)) continue;

    const scheduledMs = getScheduledMsForDateKey(rt.timeOfDay, selectedDateKey);
    const isDone = log?.status === 'done';
    const isSkipped = log?.status === 'skipped';
    const snoozedFuture = !isDone && !isSkipped && isItemSnoozedInFuture(log?.snoozedUntilMs, nowTick);
    const isOverdue =
      !isDone && !isSkipped && !snoozedFuture && selectedDateKey === todayKey && nowTick > scheduledMs;

    timelineEntries.push({
      key: `tl_rt_${rt.id}`,
      sortMs: scheduledMs,
      timeLabel: formatTimeOfDay12h(rt.timeOfDay),
      kind: 'routine',
      title: rt.title,
      isDone,
      isOverdue,
      overdueLabel: isOverdue ? formatOverdueDuration(scheduledMs, nowTick) : null,
      isSnoozedFuture: snoozedFuture,
      snoozedUntilMs: log?.snoozedUntilMs,
      snoozeCount: log?.snoozeCount ?? 0,
      isSkipped,
      streak: computeRoutineStreak(rt.id, routineLogs, nowTick, sundayRestEnabled),
      accentHex: getRoutineColorOption(rt.color).hex,
      routine: rt,
    });
  }

  timelineEntries.sort((a, b) => a.sortMs - b.sortMs);

  const selectedDayQuickWins = quickWins
    .filter((q) => q.dateKey === selectedDateKey)
    .sort((a, b) => a.clientCreatedAtMs - b.clientCreatedAtMs);
  const selectedMood = dailyMoods[selectedDateKey] ?? null;

  const currentWeekReflection = weekReflections[weekKey] ?? '';
  const currentWeekWord = weekWords[weekKey] ?? '';
  const currentWeekResetChecks = weekResetChecks[weekKey] ?? [];
  const currentMonthReview = monthReviews[monthKey] ?? '';

  const renderEntryActions = (entry: TimelineEntry, quick15Mode: boolean = false) => {
    if (entry.isDone) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-3 py-1 text-xs font-black">
          <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
          Done
        </span>
      );
    }
    if (entry.isSkipped) {
      return (
        <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-3 py-1 text-xs font-black">
          Skipped
        </span>
      );
    }

    if (entry.snoozeCount >= 3) {
      return (
        <div className="mt-3 rounded-[14px] bg-[#E3EDFF]/75 dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
            Do it now, or skip today?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (entry.reminder) onToggleReminderDone(entry.reminder.id);
                else if (entry.routine) onRespondRoutine(entry.routine, 'done', selectedDateKey);
              }}
              className="chunky-btn chunky-btn-done px-3.5 text-xs font-black"
            >
              Do it now
            </button>
            <button
              type="button"
              onClick={() => {
                if (entry.reminder) onSkipReminderToday(entry.reminder.id);
                else if (entry.routine) onRespondRoutine(entry.routine, 'skipped', selectedDateKey);
              }}
              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black"
            >
              Skip today
            </button>
          </div>
        </div>
      );
    }

    const target: SnoozeTarget = {
      kind: entry.kind,
      id: entry.reminder ? entry.reminder.id : entry.routine!.id,
      title: entry.title,
      defaultMinutes: entry.routine?.defaultSnoozeMinutes,
      currentSnoozeCount: entry.snoozeCount,
    };

    return (
      <div className="mt-3 flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => {
            if (entry.reminder) onToggleReminderDone(entry.reminder.id);
            else if (entry.routine) onRespondRoutine(entry.routine, 'done', selectedDateKey);
          }}
          className="chunky-btn chunky-btn-done flex-1 text-xs font-black inline-flex items-center justify-center gap-1.5"
        >
          <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
          <span>Done</span>
        </button>

        {quick15Mode ? (
          <button
            type="button"
            onClick={() => onQuickSnooze15(target)}
            className="chunky-btn chunky-btn-soft flex-1 text-xs font-black inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3"
          >
            <Clock className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            <span>Snooze 15 min</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onOpenSnooze(target);
            }}
            className="chunky-btn chunky-btn-soft flex-1 text-xs font-black inline-flex items-center justify-center gap-1.5 px-3"
          >
            <Clock className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            <span>Snooze</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <section aria-label="Today" className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#1D4ED8] dark:text-[#60A5FA]">
            {new Date(nowTick).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-50">Today</h1>
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            {todaySubView === 'day'
              ? 'Check off today’s tasks, quick wins, and daily mood.'
              : todaySubView === 'week'
              ? 'Look back with gratitude, set week goals, and clear your brain dump.'
              : 'Focus on up to 10 meaningful goals for this month.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onOpenHelp();
          }}
          aria-label="Help for Today"
          className="chunky-btn chunky-btn-soft min-w-[44px] h-[44px] flex items-center justify-center shrink-0"
        >
          <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Day | Week | Month Switch */}
      <div
        role="tablist"
        aria-label="Planner view"
        data-testid="today-subview-switch"
        className="chunky-card grid grid-cols-3 gap-1.5 p-1.5"
      >
        {(
          [
            { id: 'day', label: 'Day' },
            { id: 'week', label: 'Week' },
            { id: 'month', label: 'Month' },
          ] as const
        ).map((tab) => {
          const active = todaySubView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`today-subview-${tab.id}`}
              onClick={() => {
                playSound('pop');
                onChangeSubView(tab.id);
              }}
              className={`min-h-[44px] rounded-[14px] text-sm font-black transition active:translate-y-[2px] ${
                active
                  ? 'bg-[#1D4ED8] text-white border-2 border-[#1E40AF] shadow-[0_3px_0_#1E3A8A]'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-[#F4F8FF] dark:hover:bg-[#192642] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ========================= DAY VIEW ========================= */}
      {todaySubView === 'day' && (
        <div className="space-y-5">
          {/* Mon–Sun Week Strip */}
          <div
            data-testid="week-strip"
            aria-label="Week days"
            className="chunky-card grid grid-cols-7 gap-1.5 p-2"
          >
            {weekDays.map((slot) => {
              const isSelected = slot.dateKey === selectedDateKey;
              return (
                <button
                  key={slot.dateKey}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setSelectedDateKey(slot.dateKey);
                  }}
                  aria-pressed={isSelected}
                  className={`min-h-[58px] rounded-[14px] flex flex-col items-center justify-center gap-0.5 transition active:translate-y-[2px] ${
                    isSelected
                      ? 'bg-[#1D4ED8] text-white border-2 border-[#1E40AF] shadow-[0_3px_0_#1E3A8A]'
                      : slot.isToday
                      ? 'bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] font-black'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-[#F4F8FF] dark:hover:bg-[#192642]'
                  }`}
                >
                  <span className="text-[11px] font-extrabold">{slot.dayShort}</span>
                  <span className="text-base font-black tabular-nums leading-tight">
                    {slot.dayNumber}
                  </span>
                </button>
              );
            })}
          </div>

          {/* How are you feeling? 56px circles with 30px real mood emoji & 3px blue ring */}
          <div data-testid="mood-tracker-card" className="chunky-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-black text-slate-900 dark:text-slate-100">
                How are you feeling?
              </p>
              {selectedMood && (
                <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black">
                  {MOOD_OPTIONS.find((m) => m.id === selectedMood)?.label}
                </span>
              )}
            </div>
            <div className="grid grid-cols-5 gap-2">
              {MOOD_OPTIONS.map((option) => {
                const active = selectedMood === option.id;
                return (
                  <div key={option.id} className="flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={active}
                      aria-label={`Feeling ${option.label}`}
                      data-testid={`mood-face-${option.id}`}
                      onClick={() => {
                        playSound('pop');
                        onSetMood(selectedDateKey, option.id);
                      }}
                      className={`w-14 h-14 rounded-full flex items-center justify-center transition active:translate-y-[2px] ${
                        active
                          ? 'bg-[#E3EDFF] dark:bg-[#1E335C] ring-[3px] ring-[#1D4ED8] dark:ring-[#60A5FA] ring-offset-2 ring-offset-white dark:ring-offset-[#131D33]'
                          : 'bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] hover:bg-[#E3EDFF] dark:hover:bg-[#223458]'
                      }`}
                    >
                      <span aria-hidden="true" className="text-[30px] leading-none select-none">
                        {option.emoji}
                      </span>
                    </button>
                    <span
                      className={`text-[11px] font-black leading-none ${
                        active
                          ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {option.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Progress Ring Summary Card */}
          <div className="chunky-card p-5 flex items-center gap-5">
            <ProgressRing completed={completedToday} total={totalToday} size={86} strokeWidth={9} />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xl font-black text-slate-900 dark:text-slate-100 tabular-nums">
                {completedToday} of {totalToday} done
              </p>
              <p
                className="text-sm font-bold text-[#1D4ED8] dark:text-[#60A5FA]"
                data-testid="progress-encouragement"
              >
                {encouragingLine}
              </p>
            </div>
          </div>

          {/* Orange Overdue Section */}
          {isViewingToday && overdueEntries.length > 0 && (
            <div data-testid="overdue-section" className="space-y-3">
              <h2 className="text-base font-black text-[#C2410C] dark:text-[#FDBA74] flex items-center gap-2">
                <AlertCircle className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Overdue ({overdueEntries.length})</span>
              </h2>

              <ul className="space-y-3">
                {overdueEntries.map((entry) => (
                  <li key={entry.key} className="chunky-card-orange p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <div
                        className="w-11 h-11 rounded-full flex items-center justify-center text-white bg-[#C2410C] shrink-0 mt-0.5"
                        aria-hidden="true"
                      >
                        {entry.kind === 'routine' ? (
                          <Repeat className="w-5 h-5" strokeWidth={2.2} />
                        ) : (
                          <Bell className="w-5 h-5" strokeWidth={2.2} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-base font-black text-slate-900 dark:text-slate-100 break-words">
                            {entry.title}
                          </p>
                          {entry.reminder && (
                            <button
                              type="button"
                              onClick={() => onDeleteReminder(entry.reminder!.id)}
                              aria-label={`Delete '${entry.title}'`}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/80 dark:hover:bg-[#192642] shrink-0 transition"
                            >
                              <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold tabular-nums">
                          <span className="text-[#C2410C] dark:text-[#FDBA74]">
                            {entry.timeLabel}
                          </span>
                          {entry.overdueLabel && (
                            <span className="rounded-full bg-[#C2410C] text-white px-2.5 py-0.5 font-black">
                              {entry.overdueLabel}
                            </span>
                          )}
                          {entry.reminder?.todayMode === 'before_time' && (
                            <span className="rounded-full bg-[#FFF7ED] dark:bg-[#3A2111] text-[#C2410C] dark:text-[#FDBA74] border border-[#FED7AA] dark:border-[#7C3A16] px-2.5 py-0.5 font-black">
                              Every {entry.reminder.repeatFrequencyMinutes ?? 30}m
                            </span>
                          )}
                          {entry.snoozeCount > 0 && (
                            <span className="rounded-full bg-white dark:bg-[#192642] text-slate-700 dark:text-slate-300 border border-[#FED7AA] dark:border-[#7C3A16] px-2.5 py-0.5">
                              Snoozed {entry.snoozeCount} {entry.snoozeCount === 1 ? 'time' : 'times'}
                            </span>
                          )}
                        </div>

                        {renderEntryActions(entry, true)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* From Yesterday Catch-up Card */}
          {hasYesterdayMissed && (
            <div data-testid="missed-yesterday-card" className="chunky-card-orange p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-black text-[#C2410C] dark:text-[#FDBA74]">
                  From yesterday
                </h2>
                <span className="rounded-full bg-[#C2410C] text-white px-2.5 py-0.5 text-xs font-black tabular-nums">
                  {yesterdayMissed.missedReminders.length + yesterdayMissed.missedRoutines.length}
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Want to catch up on anything missed yesterday?
              </p>
              <ul className="space-y-2.5">
                {yesterdayMissed.missedReminders.map((rem) => (
                  <li
                    key={rem.id}
                    className="rounded-[14px] bg-white dark:bg-[#192642] border-2 border-[#FED7AA] dark:border-[#7C3A16] px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                        {rem.title}
                      </p>
                      <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                        Reminder from yesterday
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDoMissedReminderNow(rem.id)}
                      className="chunky-btn chunky-btn-done px-4 text-xs font-black inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                      <span>Do it now</span>
                    </button>
                  </li>
                ))}
                {yesterdayMissed.missedRoutines.map(({ log }) => (
                  <li
                    key={log.id}
                    className="rounded-[14px] bg-white dark:bg-[#192642] border-2 border-[#FED7AA] dark:border-[#7C3A16] px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                        {log.routineTitle}
                      </p>
                      <p className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                        Routine ({formatTimeOfDay12h(log.scheduledTime)})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDoMissedRoutineNow(log)}
                      className="chunky-btn chunky-btn-done px-4 text-xs font-black inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                      <span>Do it now</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Quick Wins Card */}
          <div data-testid="quick-wins-card" className="chunky-card p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                    Quick wins
                  </h2>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Small tasks you can finish fast
                  </p>
                </div>
              </div>
              {selectedDayQuickWins.length > 0 && (
                <span className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-xs font-black tabular-nums">
                  {selectedDayQuickWins.filter((q) => q.done).length}/{selectedDayQuickWins.length}
                </span>
              )}
            </div>

            {selectedDayQuickWins.length > 0 && (
              <ul className="space-y-2">
                {selectedDayQuickWins.map((win) => (
                  <li
                    key={win.id}
                    className={`rounded-[14px] border-2 px-3.5 py-2 flex items-center justify-between gap-2.5 transition ${
                      win.done
                        ? 'bg-[#DCFCE7]/50 dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
                        : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558]'
                    }`}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={win.done}
                      onClick={() => onToggleQuickWin(win.id)}
                      className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left"
                    >
                      <span
                        className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                          win.done
                            ? 'bg-[#15803D] border-[#166534] text-white'
                            : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]'
                        }`}
                      >
                        {win.done && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                      </span>
                      <span
                        className={`text-sm font-extrabold break-words ${
                          win.done
                            ? 'line-through text-slate-600 dark:text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {win.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteQuickWin(win.id)}
                      aria-label={`Delete quick win '${win.title}'`}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-[#131D33] shrink-0 transition"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = quickWinDraft.trim();
                if (!clean) {
                  playSound('error');
                  return;
                }
                onAddQuickWin(selectedDateKey, clean);
                setQuickWinDraft('');
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={quickWinDraft}
                onChange={(e) => setQuickWinDraft(e.target.value)}
                placeholder="Add a fast task (e.g. Reply to Sarah)..."
                maxLength={160}
                aria-label="Add quick win"
                className="companion-input flex-1 min-w-0 min-h-[46px] rounded-[14px] px-3.5 py-2 text-sm font-semibold"
              />
              <button
                type="submit"
                disabled={!quickWinDraft.trim()}
                className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Add</span>
              </button>
            </form>
          </div>

          {/* Vertical Day Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                {isViewingToday
                  ? 'Day timeline'
                  : new Date(
                      weekDays.find((w) => w.dateKey === selectedDateKey)?.ms ?? nowTick
                    ).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
              </h2>
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onGoCapture();
                }}
                className="min-h-[44px] px-3 rounded-[14px] inline-flex items-center gap-1.5 text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#E3EDFF]/70 dark:hover:bg-[#192642] whitespace-nowrap transition"
              >
                <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Add reminder</span>
              </button>
            </div>

            {timelineEntries.length === 0 && overdueEntries.length === 0 ? (
              <EmptyStateIllustration
                variant="today"
                title={isViewingToday ? 'Nothing planned for today' : 'Nothing scheduled on this day'}
                description="Add a quick reminder on Home and it will appear right along your day timeline."
                actionLabel="Add a reminder"
                onAction={onGoCapture}
              />
            ) : timelineEntries.length === 0 ? (
              <div className="chunky-card p-4 text-sm font-semibold text-slate-600 dark:text-slate-300">
                Everything else for today is in Overdue above.
              </div>
            ) : (
              <ul data-testid="day-timeline" className="space-y-3">
                {timelineEntries.map((entry, idx) => (
                  <li key={entry.key} className="flex items-stretch gap-3">
                    <div className="w-[68px] sm:w-[76px] pt-3.5 text-right shrink-0">
                      <span className="text-xs font-black tabular-nums text-slate-600 dark:text-slate-400 leading-snug">
                        {entry.timeLabel}
                      </span>
                    </div>

                    <div className="relative flex flex-col items-center pt-3 shrink-0">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={entry.isDone}
                        aria-label={`${entry.isDone ? 'Uncheck' : 'Complete'} '${entry.title}'`}
                        onClick={() => {
                          if (entry.reminder) onToggleReminderDone(entry.reminder.id);
                          else if (entry.routine && !entry.isDone)
                            onRespondRoutine(entry.routine, 'done', selectedDateKey);
                        }}
                        style={{
                          backgroundColor: entry.isDone ? '#15803D' : '#1D4ED8',
                        }}
                        className="relative z-10 w-11 h-11 rounded-full text-white flex items-center justify-center shadow-[0_3px_0_rgba(15,23,42,0.22)] transition active:translate-y-[2px]"
                      >
                        {entry.isDone ? (
                          <Check className="w-5 h-5 stroke-[3]" aria-hidden="true" />
                        ) : entry.kind === 'routine' ? (
                          <Repeat className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <Bell className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                        )}
                      </button>
                      {idx < timelineEntries.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="w-0.5 flex-1 bg-[#DCE6F8] dark:bg-[#243558] mt-1.5 rounded-full"
                        />
                      )}
                    </div>

                    <div
                      className={`flex-1 min-w-0 p-4 ${
                        entry.isDone ? 'chunky-card-done' : 'chunky-card'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1.5">
                          <p
                            className={`text-base font-black break-words ${
                              entry.isDone
                                ? 'line-through text-slate-600 dark:text-slate-400'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {entry.title}
                          </p>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold tabular-nums">
                            {entry.isSnoozedFuture && entry.snoozedUntilMs && (
                              <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 font-black">
                                Snoozed until {formatClockTime(entry.snoozedUntilMs)}
                              </span>
                            )}

                            {entry.snoozeCount > 0 && !entry.isDone && (
                              <span className="rounded-full bg-slate-100 dark:bg-[#192642] text-slate-700 dark:text-slate-300 px-2.5 py-0.5">
                                Snoozed {entry.snoozeCount} {entry.snoozeCount === 1 ? 'time' : 'times'}
                              </span>
                            )}

                            {entry.streak > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] dark:bg-[#2B190E] border border-[#FED7AA] dark:border-[#7C3A16] text-[#C2410C] dark:text-[#FDBA74] px-2.5 py-0.5 font-black">
                                <span aria-hidden="true">🔥</span>
                                {entry.streak}d
                              </span>
                            )}

                            {entry.reminder?.itemType === 'counted' && (entry.reminder.targetCount ?? 0) >= 2 && (
                              <span className="rounded-full bg-[#DBEAFE] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 font-black tabular-nums">
                                {entry.reminder.currentCount ?? 0}/{entry.reminder.targetCount}
                              </span>
                            )}

                            {entry.reminder?.itemType === 'repeating' && (
                              <span className="rounded-full bg-[#F4F8FF] dark:bg-[#192642] border border-[#DCE6F8] dark:border-[#243558] text-[#1D4ED8] dark:text-[#93C5FD] px-2 py-0.5 font-black">
                                Auto-resets
                              </span>
                            )}

                            {entry.reminder?.itemType === 'plan_ahead' && (
                              <span className="rounded-full bg-[#FFEDD5] dark:bg-[#3A2111] text-[#C2410C] dark:text-[#FDBA74] px-2 py-0.5 font-black">
                                Plan-ahead · {entry.reminder.leadDaysBefore ?? 5}d notice
                              </span>
                            )}

                            {entry.reminder?.todayMode === 'before_time' && (
                              <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2 py-0.5 font-black">
                                Before {formatClockTime(entry.reminder.dueAtMs)} · every{' '}
                                {entry.reminder.repeatFrequencyMinutes ?? 30}m
                              </span>
                            )}

                            {entry.reminder?.todayMode === 'anytime' && (
                              <span className="rounded-full bg-[#F4F8FF] dark:bg-[#192642] border border-[#DCE6F8] dark:border-[#243558] text-[#1D4ED8] dark:text-[#93C5FD] px-2 py-0.5 font-black">
                                Anytime today
                              </span>
                            )}

                            {entry.reminder && (
                              <span className="rounded-full bg-[#F4F8FF] dark:bg-[#192642] border border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-300 px-2 py-0.5 font-bold">
                                {formatDueWindowLabel('today', entry.reminder.dueWindowEndMs, nowTick)}
                              </span>
                            )}

                            {entry.reminder?.isVital && !entry.isDone && (
                              <span className="text-[#1D4ED8] dark:text-[#60A5FA] font-extrabold">
                                · Morning plan
                              </span>
                            )}

                            {entry.reminder && !isViewingToday && entry.reminder.todayMode !== 'anytime' && (
                              <span className="text-slate-600 dark:text-slate-400">
                                · {formatExactTime(entry.reminder.dueAtMs)}
                              </span>
                            )}
                          </div>

                          {entry.reminder?.notes && (
                            <p className="text-xs font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                              {entry.reminder.notes}
                            </p>
                          )}

                          {entry.reminder?.itemType === 'counted' &&
                            (entry.reminder.targetCount ?? 0) >= 2 && (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={(entry.reminder.currentCount ?? 0) <= 0}
                                  onClick={() => onIncrementReminderCount(entry.reminder!.id, -1)}
                                  aria-label={`Decrease count for '${entry.title}'`}
                                  className="chunky-btn chunky-btn-soft min-w-[40px] px-2.5 inline-flex items-center justify-center disabled:opacity-40"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] tabular-nums">
                                  {entry.reminder.currentCount ?? 0} of {entry.reminder.targetCount}
                                </span>
                                <button
                                  type="button"
                                  disabled={
                                    (entry.reminder.currentCount ?? 0) >=
                                    (entry.reminder.targetCount ?? 2)
                                  }
                                  onClick={() => onIncrementReminderCount(entry.reminder!.id, 1)}
                                  aria-label={`Add 1 to '${entry.title}'`}
                                  className="chunky-btn chunky-btn-primary px-3 text-xs font-black inline-flex items-center gap-1 disabled:opacity-45"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>+1</span>
                                </button>
                              </div>
                            )}
                        </div>

                        {entry.reminder && (
                          <button
                            type="button"
                            onClick={() => onDeleteReminder(entry.reminder!.id)}
                            aria-label={`Delete '${entry.title}'`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-[#E3EDFF]/60 dark:hover:bg-[#192642] shrink-0 transition"
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                          </button>
                        )}
                      </div>

                      {!entry.isDone && !entry.isSkipped ? (
                        renderEntryActions(entry, false)
                      ) : (
                        <div className="mt-2">{renderEntryActions(entry, false)}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ========================= WEEK VIEW ========================= */}
      {todaySubView === 'week' && (
        <WeekPlannerSection
          weekKey={weekKey}
          nowTick={nowTick}
          reminders={reminders}
          routines={routines}
          routineLogs={routineLogs}
          sundayRestEnabled={sundayRestEnabled}
          weekGoals={weekGoals}
          weekGoalDraft={weekGoalDraft}
          onChangeWeekGoalDraft={setWeekGoalDraft}
          weekReflection={currentWeekReflection}
          weekWord={currentWeekWord}
          weekResetChecks={currentWeekResetChecks}
          brainDumpItems={brainDumpItems}
          onAddWeekGoal={onAddWeekGoal}
          onToggleWeekGoal={onToggleWeekGoal}
          onDeleteWeekGoal={onDeleteWeekGoal}
          onUpdateWeekReflection={onUpdateWeekReflection}
          onUpdateWeekWord={onUpdateWeekWord}
          onToggleWeekResetItem={onToggleWeekResetItem}
          onOpenBrainDump={onOpenBrainDump}
          onToggleReminderDone={onToggleReminderDone}
          onIncrementReminderCount={onIncrementReminderCount}
          onChangeReminderMode={onChangeReminderMode}
          onDeleteReminder={onDeleteReminder}
          onOpenSnooze={onOpenSnooze}
          onCopyToToday={onCopyToToday}
        />
      )}

      {/* ========================= MONTH VIEW ========================= */}
      {todaySubView === 'month' && (
        <MonthPlannerSection
          monthKey={monthKey}
          nowTick={nowTick}
          reminders={reminders}
          routines={routines}
          routineLogs={routineLogs}
          quickWins={quickWins}
          dailyMoods={dailyMoods}
          monthGoals={monthGoals}
          monthReview={currentMonthReview}
          monthGoalDraft={monthGoalDraft}
          onChangeMonthGoalDraft={setMonthGoalDraft}
          isMonthVoiceListening={isMonthVoiceListening}
          onToggleMonthVoice={handleToggleMonthVoice}
          onAddMonthGoal={onAddMonthGoal}
          onToggleMonthGoal={onToggleMonthGoal}
          onUpdateMonthGoal={onUpdateMonthGoal}
          onDeleteMonthGoal={onDeleteMonthGoal}
          onUpdateMonthReview={onUpdateMonthReview}
          onToggleReminderDone={onToggleReminderDone}
          onIncrementReminderCount={onIncrementReminderCount}
          onChangeReminderMode={onChangeReminderMode}
          onDeleteReminder={onDeleteReminder}
          onOpenSnooze={onOpenSnooze}
          onCopyToToday={onCopyToToday}
          onUpdateReminderLeadDays={onUpdateReminderLeadDays}
        />
      )}
    </section>
  );
};
