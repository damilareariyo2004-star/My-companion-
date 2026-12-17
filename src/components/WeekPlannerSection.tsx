import React from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  Clock,
  Heart,
  Layers,
  ListChecks,
  Minus,
  Plus,
  Repeat,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type {
  BrainDumpItem,
  ItemType,
  ReminderItem,
  ReminderMode,
  RoutineItem,
  RoutineLogItem,
  WeekGoalItem,
} from '../types/companion';
import {
  SUNDAY_RESET_CHECKLIST_ITEMS,
  WEEK_WORD_SUGGESTIONS,
  formatClockTime,
  formatDueWindowLabel,
  getWeekDateRangeLabel,
  getWeekDaysMonToSun,
  getWeekNumberInYear,
  getWeekStreakDots,
  isItemSnoozedInFuture,
} from '../utils/routineEngine';
import type { SnoozeTarget } from './SnoozeModal';
import { ProgressRing } from './ProgressRing';
import { playSound } from '../services/soundEngine';

interface WeekPlannerSectionProps {
  weekKey: string;
  nowTick: number;
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  sundayRestEnabled: boolean;
  weekGoals: WeekGoalItem[];
  weekGoalDraft: string;
  onChangeWeekGoalDraft: (val: string) => void;
  weekReflection: string;
  weekWord: string;
  weekResetChecks: string[];
  brainDumpItems: BrainDumpItem[];
  onAddWeekGoal: (weekKey: string, title: string) => void;
  onToggleWeekGoal: (id: string) => void;
  onDeleteWeekGoal: (id: string) => void;
  onUpdateWeekReflection: (weekKey: string, text: string) => void;
  onUpdateWeekWord: (weekKey: string, word: string) => void;
  onToggleWeekResetItem: (weekKey: string, itemId: string) => void;
  onOpenBrainDump: () => void;
  onToggleReminderDone: (id: string) => void;
  onIncrementReminderCount: (id: string, delta: number) => void;
  onChangeReminderMode: (id: string, mode: ReminderMode) => void;
  onDeleteReminder: (id: string) => void;
  onOpenSnooze: (target: SnoozeTarget) => void;
  onCopyToToday?: (
    title: string,
    options?: { notes?: string; targetCount?: number; itemType?: ItemType }
  ) => void;
}

export const WeekPlannerSection: React.FC<WeekPlannerSectionProps> = ({
  weekKey,
  nowTick,
  reminders,
  routines,
  routineLogs,
  sundayRestEnabled,
  weekGoals,
  weekGoalDraft,
  onChangeWeekGoalDraft,
  weekReflection,
  weekWord,
  weekResetChecks,
  brainDumpItems,
  onAddWeekGoal,
  onToggleWeekGoal,
  onDeleteWeekGoal,
  onUpdateWeekReflection,
  onUpdateWeekWord,
  onToggleWeekResetItem,
  onOpenBrainDump,
  onToggleReminderDone,
  onIncrementReminderCount,
  onChangeReminderMode,
  onDeleteReminder,
  onOpenSnooze,
  onCopyToToday,
}) => {
  const weekNumber = getWeekNumberInYear(nowTick);
  const weekDateRange = getWeekDateRangeLabel(weekKey);
  const weekDays = getWeekDaysMonToSun(nowTick);
  const weekDots = getWeekStreakDots(
    routines,
    routineLogs,
    reminders,
    nowTick,
    sundayRestEnabled
  );

  const currentWeekGoals = weekGoals
    .filter((g) => g.weekKey === weekKey)
    .sort((a, b) => a.clientCreatedAtMs - b.clientCreatedAtMs);
  const doneGoalsCount = currentWeekGoals.filter((g) => g.done).length;
  const weekGoalsPct =
    currentWeekGoals.length === 0
      ? 0
      : Math.round((doneGoalsCount / currentWeekGoals.length) * 100);

  const resetDoneCount = SUNDAY_RESET_CHECKLIST_ITEMS.filter((item) =>
    weekResetChecks.includes(item.id)
  ).length;

  const ringTotal = currentWeekGoals.length + SUNDAY_RESET_CHECKLIST_ITEMS.length;
  const ringCompleted = doneGoalsCount + resetDoneCount;

  const currentWeekDumpCount = brainDumpItems.filter((i) => i.weekKey === weekKey).length;
  const currentWeekTopPriority = brainDumpItems.find(
    (i) => i.weekKey === weekKey && i.category === 'top_priority'
  );
  const weekScopedReminders = reminders
    .filter((r) => r.scope === 'week' && !r.isBrainDumpTop3)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return a.dueAtMs - b.dueAtMs;
    });

  return (
    <div data-testid="today-week-view" className="space-y-5">
      {/* Week Hero Card: Week Number, 7-day Strip, Progress Ring & Word of the Week */}
      <div
        data-testid="week-hero-card"
        className="chunky-card-blue text-white p-5 sm:p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#BFDBFE]">
              {weekDateRange}
            </p>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight">
              Week {weekNumber}
            </h2>
            <p className="text-xs font-bold text-[#E3EDFF]">
              {ringCompleted} of {ringTotal} weekly goals &amp; reset checks done
            </p>
          </div>

          <div className="bg-white dark:bg-[#131D33] rounded-[18px] p-2 shrink-0 shadow-xs">
            <ProgressRing completed={ringCompleted} total={ringTotal} size={74} strokeWidth={8} />
          </div>
        </div>

        {/* 7-Day Mon-Sun Activity Strip */}
        <div
          data-testid="week-hero-7day-strip"
          className="grid grid-cols-7 gap-1.5 rounded-[14px] bg-white/15 p-2"
        >
          {weekDots.map((dot, idx) => {
            const slot = weekDays[idx];
            return (
              <div
                key={dot.dateKey}
                className={`rounded-[12px] py-2 flex flex-col items-center justify-center gap-1 ${
                  dot.isToday
                    ? 'bg-white dark:bg-[#0F172A] text-[#1D4ED8] dark:text-[#60A5FA]'
                    : 'text-white'
                }`}
              >
                <span className="text-[11px] font-black uppercase">{dot.dayShort}</span>
                <span className="text-xs font-black tabular-nums">{slot?.dayNumber}</span>
                <span
                  aria-label={`${dot.dayShort}: ${dot.state}`}
                  className={`w-2.5 h-2.5 rounded-full ${
                    dot.state === 'done'
                      ? 'bg-[#4ADE80]'
                      : dot.state === 'rest'
                      ? 'bg-[#FDE68A]'
                      : dot.state === 'missed'
                      ? 'bg-[#FB923C]'
                      : dot.isToday
                      ? 'bg-[#1D4ED8] dark:bg-[#60A5FA]'
                      : 'bg-white/35'
                  }`}
                />
              </div>
            );
          })}
        </div>

        {/* Word of the Week */}
        <div className="rounded-[14px] bg-white/15 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="word-of-the-week-input"
              className="text-xs font-black uppercase tracking-[0.06em] text-[#E3EDFF] flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              <span>Word of the week</span>
            </label>
            {weekWord.trim() && (
              <span
                data-testid="week-word-saved-pill"
                className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-[11px] font-black"
              >
                Saved
              </span>
            )}
          </div>

          <input
            id="word-of-the-week-input"
            data-testid="week-word-input"
            type="text"
            value={weekWord}
            onChange={(e) => onUpdateWeekWord(weekKey, e.target.value)}
            placeholder="Pick one anchor word (e.g. Steady)..."
            maxLength={40}
            className="w-full min-h-[44px] rounded-[12px] bg-white dark:bg-[#0F172A] text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 border-2 border-transparent focus:border-[#93C5FD] px-3.5 py-2 text-sm font-black focus:outline-none transition"
          />

          <div className="flex flex-wrap gap-1.5">
            {WEEK_WORD_SUGGESTIONS.map((word) => {
              const selected = weekWord.trim().toLowerCase() === word.toLowerCase();
              return (
                <button
                  key={word}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    onUpdateWeekWord(weekKey, word);
                  }}
                  className={`min-h-[36px] rounded-full px-3 text-xs font-black transition ${
                    selected
                      ? 'bg-white text-[#1D4ED8]'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {word}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Checkable Week Goals Card + Progress Bar */}
      <div data-testid="week-goals-card" className="chunky-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Target className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">Week goals</h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Key outcomes for this week
              </p>
            </div>
          </div>
          {currentWeekGoals.length > 0 && (
            <span className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-xs font-black tabular-nums">
              {doneGoalsCount}/{currentWeekGoals.length}
            </span>
          )}
        </div>

        {/* Week Goals Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-black tabular-nums">
            <span className="text-slate-600 dark:text-slate-400">
              {doneGoalsCount} of {currentWeekGoals.length} completed
            </span>
            <span className="text-[#15803D] dark:text-[#4ADE80]">{weekGoalsPct}%</span>
          </div>
          <div className="w-full h-3 rounded-full bg-[#E3EDFF] dark:bg-[#192642] overflow-hidden border border-[#DCE6F8] dark:border-[#243558]">
            <div
              data-testid="week-goals-progress-bar"
              style={{ width: `${weekGoalsPct}%` }}
              className="h-full bg-[#15803D] dark:bg-[#22C55E] rounded-full transition-all duration-300"
            />
          </div>
        </div>

        {currentWeekGoals.length > 0 && (
          <ul className="space-y-2.5">
            {currentWeekGoals.map((goal) => (
              <li
                key={goal.id}
                className={`rounded-[14px] border-2 px-3.5 py-2 flex items-center justify-between gap-2.5 transition ${
                  goal.done
                    ? 'bg-[#DCFCE7]/50 dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
                    : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558]'
                }`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={goal.done}
                  onClick={() => onToggleWeekGoal(goal.id)}
                  className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left"
                >
                  <span
                    className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                      goal.done
                        ? 'bg-[#15803D] border-[#166534] text-white'
                        : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]'
                    }`}
                  >
                    {goal.done && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                  </span>
                  <span
                    className={`text-sm font-extrabold break-words ${
                      goal.done
                        ? 'line-through text-slate-600 dark:text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {goal.title}
                  </span>
                </button>
                {!goal.done && onCopyToToday && (
                  <button
                    type="button"
                    data-testid={`do-today-wg-${goal.id}`}
                    aria-label={`Copy '${goal.title}' to Today`}
                    onClick={() => {
                      playSound('pop');
                      onCopyToToday(goal.title);
                    }}
                    className="min-h-[44px] px-2.5 rounded-[12px] bg-[#DBEAFE] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#BFDBFE] dark:hover:bg-[#274378] text-[11px] font-black inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                    <span>Do today</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteWeekGoal(goal.id)}
                  aria-label={`Delete week goal '${goal.title}'`}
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
            const clean = weekGoalDraft.trim();
            if (!clean) {
              playSound('error');
              return;
            }
            onAddWeekGoal(weekKey, clean);
            onChangeWeekGoalDraft('');
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={weekGoalDraft}
            onChange={(e) => onChangeWeekGoalDraft(e.target.value)}
            placeholder="Add a goal for this week..."
            maxLength={160}
            aria-label="Add week goal"
            className="companion-input flex-1 min-w-0 min-h-[46px] rounded-[14px] px-3.5 py-2 text-sm font-semibold"
          />
          <button
            type="submit"
            disabled={!weekGoalDraft.trim()}
            className="chunky-btn chunky-btn-primary px-4 text-xs font-black inline-flex items-center gap-1 shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Add</span>
          </button>
        </form>
      </div>

      {/* This Week's Scoped Reminders (Counted, Repeating, Plan-Ahead, One-off) */}
      <div data-testid="week-reminders-card" className="chunky-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                This week’s tasks &amp; targets
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Open until Sunday night · Nudges Mon, Wed, Fri, Sat &amp; Sun
              </p>
            </div>
          </div>
          {weekScopedReminders.length > 0 && (
            <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black tabular-nums">
              {weekScopedReminders.filter((r) => r.status === 'done').length}/{weekScopedReminders.length}
            </span>
          )}
        </div>

        {weekScopedReminders.length === 0 ? (
          <p className="rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-dashed border-[#DCE6F8] dark:border-[#2A3E66] px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Speak or type something like “Reach out to 2 people this week” on Home and Grow AI will place it here.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {weekScopedReminders.map((rem) => {
              const isDone = rem.status === 'done';
              const isCounted = rem.itemType === 'counted' && (rem.targetCount ?? 0) >= 2;
              const currentCount = rem.currentCount ?? 0;
              const targetCount = rem.targetCount ?? 2;
              const snoozedFuture = !isDone && isItemSnoozedInFuture(rem.snoozedUntilMs, nowTick);

              return (
                <li
                  key={rem.id}
                  data-testid={`week-reminder-${rem.id}`}
                  className={`rounded-[16px] border-2 p-3.5 space-y-2.5 transition ${
                    isDone
                      ? 'bg-[#DCFCE7]/50 dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
                      : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p
                        className={`text-sm font-black break-words ${
                          isDone
                            ? 'line-through text-slate-600 dark:text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {rem.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
                        <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD]">
                          {formatDueWindowLabel('week', rem.dueWindowEndMs, nowTick)}
                        </span>
                        {isCounted && (
                          <span
                            data-testid={`counted-badge-${rem.id}`}
                            className="rounded-full bg-[#DBEAFE] dark:bg-[#1E335C] px-2.5 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums"
                          >
                            {currentCount}/{targetCount}
                          </span>
                        )}
                        {rem.itemType === 'repeating' && (
                          <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center gap-1">
                            <Repeat className="w-3 h-3" aria-hidden="true" />
                            Auto-resets
                          </span>
                        )}
                        {rem.itemType === 'plan_ahead' && (
                          <span className="rounded-full bg-[#FFEDD5] dark:bg-[#3A2111] px-2 py-0.5 text-[#C2410C] dark:text-[#FDBA74]">
                            Plan-ahead · {rem.leadDaysBefore ?? 5}d notice
                          </span>
                        )}
                        {snoozedFuture && rem.snoozedUntilMs && (
                          <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] px-2 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD]">
                            Snoozed until {formatClockTime(rem.snoozedUntilMs)}
                          </span>
                        )}
                      </div>
                      {rem.notes && (
                        <p className="text-xs font-semibold text-[#1D4ED8] dark:text-[#93C5FD]">
                          {rem.notes}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteReminder(rem.id)}
                      aria-label={`Delete '${rem.title}'`}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-[#131D33] shrink-0 transition"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                    </button>
                  </div>

                  {isCounted && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onIncrementReminderCount(rem.id, -1)}
                        disabled={currentCount <= 0}
                        aria-label={`Decrease count for '${rem.title}'`}
                        className="chunky-btn chunky-btn-soft min-w-[44px] px-3 inline-flex items-center justify-center disabled:opacity-40"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <div className="flex-1 h-3 rounded-full bg-white dark:bg-[#0F172A] border border-[#DCE6F8] dark:border-[#243558] overflow-hidden">
                        <div
                          style={{
                            width: `${Math.min(100, Math.round((currentCount / targetCount) * 100))}%`,
                          }}
                          className={`h-full rounded-full transition-all ${
                            isDone ? 'bg-[#15803D] dark:bg-[#22C55E]' : 'bg-[#1D4ED8] dark:bg-[#3B82F6]'
                          }`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onIncrementReminderCount(rem.id, 1)}
                        disabled={currentCount >= targetCount}
                        data-testid={`counted-plus-${rem.id}`}
                        aria-label={`Add 1 to '${rem.title}'`}
                        className="chunky-btn chunky-btn-primary px-3.5 text-xs font-black inline-flex items-center gap-1 disabled:opacity-45"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+1</span>
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleReminderDone(rem.id)}
                      className={`chunky-btn px-3.5 text-xs font-black inline-flex items-center gap-1.5 ${
                        isDone ? 'chunky-btn-soft text-[#15803D] dark:text-[#4ADE80]' : 'chunky-btn-done'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                      <span>{isDone ? 'Done (undo)' : 'Done'}</span>
                    </button>

                    {!isDone && (
                      <button
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          onOpenSnooze({
                            kind: 'reminder',
                            id: rem.id,
                            title: rem.title,
                            currentSnoozeCount: rem.snoozeCount ?? 0,
                          });
                        }}
                        className="chunky-btn chunky-btn-soft px-3 text-xs font-black inline-flex items-center gap-1"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Snooze</span>
                      </button>
                    )}

                    {!isDone && onCopyToToday && (
                      <button
                        type="button"
                        data-testid={`do-today-wr-${rem.id}`}
                        aria-label={`Copy '${rem.title}' to Today`}
                        onClick={() => {
                          playSound('pop');
                          onCopyToToday(rem.title, {
                            notes: rem.notes,
                            targetCount: rem.targetCount,
                            itemType: rem.itemType,
                          });
                        }}
                        className="min-h-[44px] px-3 rounded-[14px] bg-[#DBEAFE] dark:bg-[#1E335C] border-2 border-[#93C5FD] dark:border-[#3B82F6] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#BFDBFE] dark:hover:bg-[#274378] text-xs font-black inline-flex items-center gap-1 whitespace-nowrap transition"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                        <span>Do today</span>
                      </button>
                    )}

                    <select
                      aria-label={`Nudge mode for '${rem.title}'`}
                      value={rem.reminderMode ?? 'daily_until_done'}
                      onChange={(e) =>
                        onChangeReminderMode(rem.id, e.target.value as ReminderMode)
                      }
                      className="companion-input min-h-[44px] rounded-[14px] px-2.5 text-xs font-bold"
                    >
                      <option value="once">Remind once</option>
                      <option value="daily_until_done">Daily until done</option>
                      <option value="keep_nudging">Keep nudging</option>
                    </select>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Saved Gratitude Card */}
      <div data-testid="week-reflection-card" className="chunky-card p-5 space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Heart className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                What were you grateful for last week?
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Week of {weekDays[0]?.dayShort} {weekDays[0]?.dayNumber}
              </p>
            </div>
          </div>

          {weekReflection.trim().length > 0 && (
            <span
              data-testid="gratitude-saved-badge"
              className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-xs font-black shrink-0"
            >
              Saved
            </span>
          )}
        </div>
        <textarea
          rows={3}
          value={weekReflection}
          onChange={(e) => onUpdateWeekReflection(weekKey, e.target.value)}
          placeholder="Write one person, win, or quiet moment you appreciated..."
          maxLength={1000}
          aria-label="What were you grateful for last week?"
          className="companion-input w-full rounded-[14px] px-4 py-3 text-sm font-semibold leading-relaxed"
        />
      </div>

      {/* Sunday Reset Checklist Card */}
      <div data-testid="sunday-reset-card" className="chunky-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <ListChecks className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                Sunday reset checklist
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Four calm steps to set up your week
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black tabular-nums">
            {resetDoneCount}/{SUNDAY_RESET_CHECKLIST_ITEMS.length}
          </span>
        </div>

        <ul className="space-y-2">
          {SUNDAY_RESET_CHECKLIST_ITEMS.map((item) => {
            const checked = weekResetChecks.includes(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  data-testid={`sunday-reset-item-${item.id}`}
                  onClick={() => onToggleWeekResetItem(weekKey, item.id)}
                  className={`w-full min-h-[46px] rounded-[14px] border-2 px-3.5 py-2 flex items-center gap-3 text-left transition ${
                    checked
                      ? 'bg-[#DCFCE7]/50 dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
                      : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] hover:border-[#93C5FD] dark:hover:border-[#3B82F6]'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                      checked
                        ? 'bg-[#15803D] border-[#166534] text-white'
                        : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]'
                    }`}
                  >
                    {checked && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                  </span>
                  <span
                    className={`text-sm font-extrabold ${
                      checked
                        ? 'line-through text-slate-600 dark:text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Small Dashed "Open Brain Dump" Link */}
      <button
        type="button"
        data-testid="open-brain-dump-link"
        onClick={() => {
          playSound('pop');
          onOpenBrainDump();
        }}
        className="w-full min-h-[48px] rounded-[14px] border-2 border-dashed border-[#93C5FD] dark:border-[#3B82F6] bg-[#F4F8FF] dark:bg-[#131D33] hover:bg-[#E3EDFF] dark:hover:bg-[#192642] px-4 py-3 flex items-center justify-between gap-3 text-left transition active:translate-y-[2px]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Layers className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" strokeWidth={2.2} aria-hidden="true" />
          <div className="min-w-0">
            <span className="text-sm font-black text-[#1D4ED8] dark:text-[#60A5FA]">
              Open Brain Dump
            </span>
            <span className="ml-2 text-xs font-semibold text-slate-600 dark:text-slate-400 truncate">
              {currentWeekTopPriority
                ? `· Priority: ${currentWeekTopPriority.title}`
                : currentWeekDumpCount > 0
                ? `· ${currentWeekDumpCount} ${currentWeekDumpCount === 1 ? 'note' : 'notes'}`
                : '· Weekly cards & top 3'}
            </span>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  );
};
