import React, { useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BookOpenCheck,
  CalendarDays,
  Check,
  Clock,
  Mic,
  MicOff,
  Minus,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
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
} from '../types/companion';
import {
  MONTH_GOAL_EMOJIS,
  MONTH_GOAL_TEMPLATES,
  formatClockTime,
  formatDueWindowLabel,
  getEffectiveLeadTimesDays,
  getMonthCalendarGrid,
  getMonthDaysRemaining,
  isItemSnoozedInFuture,
} from '../utils/routineEngine';
import { formatExactTime } from '../utils/captureParser';
import type { SnoozeTarget } from './SnoozeModal';
import { ProgressRing } from './ProgressRing';
import { playSound } from '../services/soundEngine';

interface MonthPlannerSectionProps {
  monthKey: string;
  nowTick: number;
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  quickWins: QuickWinItem[];
  dailyMoods: Record<string, MoodLevel>;
  monthGoals: MonthGoalItem[];
  monthReview: string;
  monthGoalDraft: string;
  onChangeMonthGoalDraft: (val: string) => void;
  isMonthVoiceListening: boolean;
  onToggleMonthVoice: () => void;
  onAddMonthGoal: (monthKey: string, title: string, emoji?: string) => void;
  onToggleMonthGoal: (id: string) => void;
  onUpdateMonthGoal: (id: string, patch: { emoji?: string; progress?: number; done?: boolean }) => void;
  onDeleteMonthGoal: (id: string) => void;
  onUpdateMonthReview: (monthKey: string, text: string) => void;
  onToggleReminderDone: (id: string) => void;
  onIncrementReminderCount: (id: string, delta: number) => void;
  onChangeReminderMode: (id: string, mode: ReminderMode) => void;
  onDeleteReminder: (id: string) => void;
  onOpenSnooze: (target: SnoozeTarget) => void;
  onCopyToToday?: (
    title: string,
    options?: { notes?: string; targetCount?: number; itemType?: ItemType }
  ) => void;
  onUpdateReminderLeadDays?: (id: string, leadTimesDays: number[]) => void;
}

const PROGRESS_STEPS = [0, 25, 50, 75, 100];
const MONTH_LEAD_DAY_PRESETS = [
  { day: 7, label: '7d' },
  { day: 5, label: '5d' },
  { day: 2, label: '2d' },
  { day: 1, label: '1d' },
  { day: 0, label: 'Due day' },
];

export const MonthPlannerSection: React.FC<MonthPlannerSectionProps> = ({
  monthKey,
  nowTick,
  reminders,
  routines,
  routineLogs,
  quickWins,
  dailyMoods,
  monthGoals,
  monthReview,
  monthGoalDraft,
  onChangeMonthGoalDraft,
  isMonthVoiceListening,
  onToggleMonthVoice,
  onAddMonthGoal,
  onToggleMonthGoal,
  onUpdateMonthGoal,
  onDeleteMonthGoal,
  onUpdateMonthReview,
  onToggleReminderDone,
  onIncrementReminderCount,
  onChangeReminderMode,
  onDeleteReminder,
  onOpenSnooze,
  onCopyToToday,
  onUpdateReminderLeadDays,
}) => {
  const [selectedEmoji, setSelectedEmoji] = useState<string>('🎯');
  const [emojiPickerGoalId, setEmojiPickerGoalId] = useState<string | null>(null);

  const monthStats = getMonthDaysRemaining(nowTick);
  const calendarGrid = getMonthCalendarGrid(
    monthKey,
    reminders,
    routines,
    routineLogs,
    quickWins,
    dailyMoods,
    nowTick
  );

  const currentMonthGoals = monthGoals
    .filter((g) => g.monthKey === monthKey)
    .sort((a, b) => a.clientCreatedAtMs - b.clientCreatedAtMs);
  const monthDoneCount = currentMonthGoals.filter((g) => g.done).length;
  const monthProgressPct =
    currentMonthGoals.length === 0
      ? 0
      : Math.round(
          currentMonthGoals.reduce((sum, g) => {
            const p = typeof g.progress === 'number' ? g.progress : g.done ? 100 : 0;
            return sum + (g.done ? 100 : p);
          }, 0) / currentMonthGoals.length
        );

  const existingTitleSet = new Set(currentMonthGoals.map((g) => g.title.trim().toLowerCase()));
  const monthScopedReminders = reminders
    .filter((r) => r.scope === 'month')
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return a.dueAtMs - b.dueAtMs;
    });

  return (
    <div data-testid="today-month-view" className="space-y-5">
      {/* Month Hero Card: Days Left vs Goals Done */}
      <div
        data-testid="month-hero-card"
        className="chunky-card-blue text-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#BFDBFE]">
              {monthStats.monthLabel}
            </p>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight">Month focus</h2>
            <p className="text-xs font-bold text-[#E3EDFF]">
              Day {monthStats.dayOfMonth} of {monthStats.totalDays}
            </p>
          </div>

          <div className="bg-white dark:bg-[#131D33] rounded-[18px] p-2 shrink-0 shadow-xs">
            <ProgressRing
              completed={monthDoneCount}
              total={currentMonthGoals.length}
              size={74}
              strokeWidth={8}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[14px] bg-white/15 px-4 py-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#BFDBFE]">
              Days left
            </p>
            <p className="text-xl font-black tabular-nums mt-0.5">
              {monthStats.daysLeft} {monthStats.daysLeft === 1 ? 'day' : 'days'}
            </p>
          </div>
          <div className="rounded-[14px] bg-white/15 px-4 py-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#BFDBFE]">
              Goals done
            </p>
            <p className="text-xl font-black tabular-nums mt-0.5">
              {monthDoneCount} / {currentMonthGoals.length}
            </p>
          </div>
        </div>
      </div>

      {/* Check-in Heatmap Calendar */}
      <div data-testid="month-heatmap-card" className="chunky-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <CalendarDays className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                Check-in calendar
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Daily tasks, routines, quick wins &amp; mood check-ins
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-xs font-black tabular-nums">
            {calendarGrid.days.filter((d) => !d.isFuture && d.level > 0).length} active
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1.5 text-center">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, idx) => (
            <span
              key={idx}
              className="text-[11px] font-black text-slate-500 dark:text-slate-400 uppercase py-0.5"
            >
              {d}
            </span>
          ))}
          {Array.from({ length: calendarGrid.leadingEmptyDays }).map((_, idx) => (
            <span key={`empty_${idx}`} className="h-9" aria-hidden="true" />
          ))}
          {calendarGrid.days.map((cell) => {
            const bgClass = cell.isFuture
              ? 'bg-slate-50 dark:bg-[#0F172A] text-slate-400 dark:text-slate-500 border-slate-200 dark:border-[#1E2B45]'
              : cell.level === 3
              ? 'bg-[#15803D] text-white border-[#166534]'
              : cell.level === 2
              ? 'bg-[#2563EB] text-white border-[#1D4ED8]'
              : cell.level === 1
              ? 'bg-[#DBEAFE] dark:bg-[#1E3A8A] text-[#1D4ED8] dark:text-[#BFDBFE] border-[#93C5FD] dark:border-[#2563EB]'
              : 'bg-[#F8FAFC] dark:bg-[#192642] text-slate-600 dark:text-slate-300 border-[#DCE6F8] dark:border-[#243558]';
            return (
              <div
                key={cell.dateKey}
                title={`${cell.dateKey}: ${cell.completedCount} check-ins`}
                className={`h-9 rounded-[10px] border-2 flex items-center justify-center text-xs font-black tabular-nums ${bgClass} ${
                  cell.isToday
                    ? 'ring-2 ring-[#1D4ED8] dark:ring-[#60A5FA] ring-offset-1 ring-offset-white dark:ring-offset-[#131D33]'
                    : ''
                }`}
              >
                {cell.dayNumber}
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-400">
          <span>Less</span>
          <span className="w-3 h-3 rounded bg-[#F8FAFC] dark:bg-[#192642] border border-[#DCE6F8] dark:border-[#243558]" />
          <span className="w-3 h-3 rounded bg-[#DBEAFE] dark:bg-[#1E3A8A] border border-[#93C5FD] dark:border-[#2563EB]" />
          <span className="w-3 h-3 rounded bg-[#2563EB]" />
          <span className="w-3 h-3 rounded bg-[#15803D]" />
          <span>More</span>
        </div>
      </div>

      {/* Month Goals Card with Templates, Emoji Picker, Progress & Input */}
      <div data-testid="month-goals-card" className="chunky-card p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#1D4ED8] dark:text-[#60A5FA]">
              {monthStats.monthLabel}
            </p>
            <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">Month goals</h2>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Up to 10 big goals — tap templates, pick an emoji, or track progress.
            </p>
          </div>
          <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-3 py-1 text-xs font-black tabular-nums shrink-0">
            {currentMonthGoals.length}/10
          </span>
        </div>

        {/* Overall Month Goals Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-black tabular-nums">
            <span className="text-slate-600 dark:text-slate-400">
              {monthDoneCount} of {currentMonthGoals.length} completed
            </span>
            <span className="text-[#15803D] dark:text-[#4ADE80]">{monthProgressPct}%</span>
          </div>
          <div className="w-full h-3.5 rounded-full bg-[#E3EDFF] dark:bg-[#192642] overflow-hidden border border-[#DCE6F8] dark:border-[#243558]">
            <div
              data-testid="month-goals-progress-bar"
              style={{ width: `${monthProgressPct}%` }}
              className="h-full bg-[#15803D] dark:bg-[#22C55E] rounded-full transition-all duration-300"
            />
          </div>
        </div>

        {/* Quick Goal Template Chips */}
        {currentMonthGoals.length < 10 && (
          <div data-testid="month-goal-templates" className="space-y-2">
            <p className="text-xs font-black uppercase tracking-[0.06em] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              <span>1-tap goal ideas</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {MONTH_GOAL_TEMPLATES.map((tpl) => {
                const alreadyAdded = existingTitleSet.has(tpl.title.toLowerCase());
                return (
                  <button
                    key={tpl.title}
                    type="button"
                    disabled={alreadyAdded}
                    onClick={() => onAddMonthGoal(monthKey, tpl.title, tpl.emoji)}
                    className="min-h-[44px] rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] hover:bg-[#E3EDFF] dark:hover:bg-[#223458] px-3 text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 transition disabled:opacity-45"
                  >
                    <span aria-hidden="true">{tpl.emoji}</span>
                    <span>{tpl.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Goal Cards with Emoji & Progress */}
        {currentMonthGoals.length > 0 && (
          <ul className="space-y-3">
            {currentMonthGoals.map((goal) => {
              const goalEmoji = goal.emoji || '🎯';
              const goalProgress = goal.done
                ? 100
                : typeof goal.progress === 'number'
                ? goal.progress
                : 0;
              const isPickingEmoji = emojiPickerGoalId === goal.id;

              return (
                <li
                  key={goal.id}
                  data-testid={`month-goal-card-${goal.id}`}
                  className={`rounded-[16px] border-2 p-3.5 space-y-3 transition ${
                    goal.done
                      ? 'bg-[#DCFCE7]/50 dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
                      : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={goal.done}
                        aria-label={`${goal.done ? 'Uncheck' : 'Complete'} month goal '${goal.title}'`}
                        onClick={() => onToggleMonthGoal(goal.id)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
                      >
                        <span
                          className={`w-8 h-8 rounded-full border-2 flex items-center justify-center transition ${
                            goal.done
                              ? 'bg-[#15803D] border-[#166534] text-white'
                              : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]'
                          }`}
                        >
                          {goal.done && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          setEmojiPickerGoalId(isPickingEmoji ? null : goal.id);
                        }}
                        aria-label={`Change emoji for '${goal.title}'`}
                        className="min-h-[44px] min-w-[44px] rounded-[12px] bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#2A3E66] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] flex items-center justify-center text-xl shrink-0 transition"
                      >
                        <span>{goalEmoji}</span>
                      </button>

                      <span
                        className={`text-sm font-extrabold break-words min-w-0 ${
                          goal.done
                            ? 'line-through text-slate-600 dark:text-slate-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {goal.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2.5 py-0.5 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums">
                        {goalProgress}%
                      </span>
                      {!goal.done && onCopyToToday && (
                        <button
                          type="button"
                          data-testid={`do-today-mg-${goal.id}`}
                          aria-label={`Copy '${goal.title}' to Today`}
                          onClick={() => {
                            playSound('pop');
                            onCopyToToday(goal.title);
                          }}
                          className="min-h-[44px] px-2.5 rounded-[12px] bg-[#DBEAFE] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#BFDBFE] dark:hover:bg-[#274378] text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap transition"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                          <span>Do today</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteMonthGoal(goal.id)}
                        aria-label={`Delete month goal '${goal.title}'`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-[#131D33] shrink-0 transition"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>

                  {/* Inline Emoji Picker */}
                  {isPickingEmoji && (
                    <div className="flex flex-wrap gap-1.5 rounded-[12px] bg-white dark:bg-[#131D33] p-2 border border-[#DCE6F8] dark:border-[#2A3E66]">
                      {MONTH_GOAL_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => {
                            playSound('pop');
                            onUpdateMonthGoal(goal.id, { emoji: em });
                            setEmojiPickerGoalId(null);
                          }}
                          className={`min-h-[44px] min-w-[44px] rounded-[10px] text-xl flex items-center justify-center transition ${
                            em === goalEmoji
                              ? 'bg-[#E3EDFF] dark:bg-[#1E335C] ring-2 ring-[#1D4ED8] dark:ring-[#60A5FA]'
                              : 'hover:bg-slate-100 dark:hover:bg-[#192642]'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Per-Goal Progress Bar & 0-100 Step Buttons */}
                  <div className="space-y-2 pl-1">
                    <div className="w-full h-2.5 rounded-full bg-white dark:bg-[#0F172A] overflow-hidden border border-[#DCE6F8] dark:border-[#243558]">
                      <div
                        style={{ width: `${goalProgress}%` }}
                        className={`h-full rounded-full transition-all duration-300 ${
                          goal.done ? 'bg-[#15803D] dark:bg-[#22C55E]' : 'bg-[#1D4ED8] dark:bg-[#3B82F6]'
                        }`}
                      />
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {PROGRESS_STEPS.map((step) => {
                        const active = goalProgress === step;
                        return (
                          <button
                            key={step}
                            type="button"
                            onClick={() =>
                              onUpdateMonthGoal(goal.id, {
                                progress: step,
                                done: step === 100,
                              })
                            }
                            className={`min-h-[36px] rounded-[10px] text-[11px] font-black tabular-nums border transition ${
                              active
                                ? step === 100
                                  ? 'bg-[#15803D] border-[#166534] text-white'
                                  : 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                                : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-slate-700 dark:text-slate-300 hover:bg-[#E3EDFF] dark:hover:bg-[#223458]'
                            }`}
                          >
                            {step}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {currentMonthGoals.length < 10 ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = monthGoalDraft.trim();
              if (!clean) {
                playSound('error');
                return;
              }
              onAddMonthGoal(monthKey, clean, selectedEmoji);
              onChangeMonthGoalDraft('');
            }}
            className="space-y-2.5 pt-1"
          >
            <div className="grid grid-cols-5 sm:flex sm:flex-wrap gap-1.5">
              {MONTH_GOAL_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setSelectedEmoji(em);
                  }}
                  aria-label={`Use ${em} for new month goal`}
                  className={`min-h-[44px] sm:min-w-[44px] rounded-[12px] text-lg flex items-center justify-center border-2 transition ${
                    selectedEmoji === em
                      ? 'bg-[#E3EDFF] dark:bg-[#1E335C] border-[#1D4ED8] dark:border-[#60A5FA]'
                      : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] hover:bg-white dark:hover:bg-[#223458]'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={monthGoalDraft}
                onChange={(e) => onChangeMonthGoalDraft(e.target.value)}
                placeholder="Add a month goal..."
                maxLength={160}
                aria-label="Add month goal"
                className="companion-input flex-1 min-w-0 min-h-[46px] rounded-[14px] px-3.5 py-2 text-sm font-semibold"
              />
              <button
                type="button"
                onClick={onToggleMonthVoice}
                aria-label={isMonthVoiceListening ? 'Stop voice input' : 'Speak month goal'}
                data-testid="month-goal-mic-btn"
                className={`chunky-btn min-w-[44px] px-3 flex items-center justify-center shrink-0 ${
                  isMonthVoiceListening ? 'chunky-btn-orange' : 'chunky-btn-soft'
                }`}
              >
                {isMonthVoiceListening ? (
                  <MicOff className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Mic className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                )}
              </button>
              <button
                type="submit"
                disabled={!monthGoalDraft.trim()}
                className="chunky-btn chunky-btn-primary px-4 text-xs font-black inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>
          </form>
        ) : (
          <p className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] bg-[#E3EDFF] dark:bg-[#1E335C] rounded-[14px] px-4 py-2.5 text-center">
            All 10 month goal slots are filled — stay focused on these big wins!
          </p>
        )}
      </div>

      {/* This Month's Plan-Ahead & Scoped Reminders */}
      <div data-testid="month-reminders-card" className="chunky-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                This month’s plan-ahead &amp; recurring items
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                {formatDueWindowLabel('month', undefined, nowTick)} · Nudges 1st, 8th, 15th, 22nd,
                3 days before end &amp; ahead of due day
              </p>
            </div>
          </div>
          {monthScopedReminders.length > 0 && (
            <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black tabular-nums">
              {monthScopedReminders.filter((r) => r.status === 'done').length}/{monthScopedReminders.length}
            </span>
          )}
        </div>

        {monthScopedReminders.length === 0 ? (
          <p className="rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-dashed border-[#DCE6F8] dark:border-[#2A3E66] px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Monthly bills, giving, or big monthly plans you speak on Home appear here with advance reminders.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {monthScopedReminders.map((rem) => {
              const isDone = rem.status === 'done';
              const isCounted = rem.itemType === 'counted' && (rem.targetCount ?? 0) >= 2;
              const currentCount = rem.currentCount ?? 0;
              const targetCount = rem.targetCount ?? 2;
              const snoozedFuture = !isDone && isItemSnoozedInFuture(rem.snoozedUntilMs, nowTick);

              return (
                <li
                  key={rem.id}
                  data-testid={`month-reminder-${rem.id}`}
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
                          {formatDueWindowLabel('month', rem.dueWindowEndMs, nowTick)}
                        </span>
                        <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-slate-700 dark:text-slate-300">
                          {formatExactTime(rem.dueAtMs, nowTick)}
                        </span>
                        {rem.itemType === 'plan_ahead' && (
                          <span className="rounded-full bg-[#FFEDD5] dark:bg-[#3A2111] px-2 py-0.5 text-[#C2410C] dark:text-[#FDBA74]">
                            Plan-ahead ·{' '}
                            {getEffectiveLeadTimesDays(rem)
                              .map((d) => (d === 0 ? 'due day' : `${d}d`))
                              .join(', ')}
                          </span>
                        )}
                        {(rem.itemType === 'repeating' || rem.recurrence === 'monthly') && (
                          <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center gap-1">
                            <Repeat className="w-3 h-3" aria-hidden="true" />
                            Monthly auto-reset
                          </span>
                        )}
                        {isCounted && (
                          <span className="rounded-full bg-[#DBEAFE] dark:bg-[#1E335C] px-2.5 py-0.5 text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums">
                            {currentCount}/{targetCount}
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
                        aria-label={`Add 1 to '${rem.title}'`}
                        className="chunky-btn chunky-btn-primary px-3.5 text-xs font-black inline-flex items-center gap-1 disabled:opacity-45"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+1</span>
                      </button>
                    </div>
                  )}

                  {rem.itemType === 'plan_ahead' && !isDone && onUpdateReminderLeadDays && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] font-black text-slate-600 dark:text-slate-400 mr-1">
                        Advance nudges:
                      </span>
                      {MONTH_LEAD_DAY_PRESETS.map((preset) => {
                        const leads = getEffectiveLeadTimesDays(rem);
                        const active = leads.includes(preset.day);
                        return (
                          <button
                            key={preset.day}
                            type="button"
                            onClick={() => {
                              playSound('pop');
                              const next = active
                                ? leads.filter((d) => d !== preset.day)
                                : [...leads, preset.day];
                              onUpdateReminderLeadDays(
                                rem.id,
                                next.length > 0 ? next : [0]
                              );
                            }}
                            className={`min-h-[36px] rounded-xl px-2.5 text-[11px] font-black border transition ${
                              active
                                ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                                : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-slate-700 dark:text-slate-300 hover:bg-[#E3EDFF] dark:hover:bg-[#223458]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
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
                        data-testid={`do-today-mr-${rem.id}`}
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

      {/* Month-End Review Card */}
      <div data-testid="month-review-card" className="chunky-card p-5 space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                Month-end review
              </h2>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Biggest wins, lessons, and what to carry forward
              </p>
            </div>
          </div>

          {monthReview.trim().length > 0 && (
            <span
              data-testid="month-review-saved-badge"
              className="rounded-full bg-[#DCFCE7] dark:bg-[#0F291E] text-[#15803D] dark:text-[#4ADE80] px-2.5 py-0.5 text-xs font-black shrink-0"
            >
              Saved
            </span>
          )}
        </div>

        <textarea
          rows={3}
          value={monthReview}
          onChange={(e) => onUpdateMonthReview(monthKey, e.target.value)}
          placeholder="Write what went well this month and one thing to carry into next month..."
          maxLength={1000}
          aria-label="Month-end review"
          className="companion-input w-full rounded-[14px] px-4 py-3 text-sm font-semibold leading-relaxed"
        />
      </div>
    </div>
  );
};
