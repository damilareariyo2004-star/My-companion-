import React from 'react';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Award,
  HelpCircle,
  Minus,
  TrendingUp,
} from 'lucide-react';
import type { ReminderItem, RoutineItem, RoutineLogItem } from '../types/companion';
import {
  MILESTONE_DAYS,
  computeRoutineStats,
  computeWeeklyProgress,
  getRoutineColorOption,
} from '../utils/routineEngine';
import { EmptyStateIllustration } from './EmptyStateIllustration';
import { playSound } from '../services/soundEngine';

interface ProgressViewProps {
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  onBackHome: () => void;
  onOpenRoutines: () => void;
  onOpenHelp: () => void;
}

export const ProgressView: React.FC<ProgressViewProps> = ({
  reminders,
  routines,
  routineLogs,
  onBackHome,
  onOpenRoutines,
  onOpenHelp,
}) => {
  const nowMs = Date.now();
  const weekly = computeWeeklyProgress(reminders, routines, routineLogs, nowMs);
  const routineSummaries = routines.map((rt) => ({
    routine: rt,
    stats: computeRoutineStats(rt, routineLogs, nowMs),
    colorOpt: getRoutineColorOption(rt.color),
  }));

  return (
    <section aria-label="Progress" className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onBackHome();
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-black text-[#1D4ED8] dark:text-[#93C5FD] hover:text-[#2563EB] dark:hover:text-[#BFDBFE] transition"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Back to Home</span>
          </button>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-100">
            Progress
          </h1>
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
            See how this week is going and celebrate your daily streaks.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onOpenHelp();
          }}
          aria-label="Help for Progress"
          className="chunky-btn chunky-btn-soft min-w-[44px] flex items-center justify-center shrink-0"
        >
          <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Weekly Review Card */}
      <div
        data-testid="weekly-review-card"
        className="chunky-card p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                Weekly review
              </h2>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Mon – Sun this week
              </p>
            </div>
          </div>

          <span
            data-testid="weekly-comparison-badge"
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-black tabular-nums ${
              !weekly.hasPriorWeekData
                ? 'bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD]'
                : weekly.trend === 'up'
                ? 'bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC]'
                : weekly.trend === 'down'
                ? 'bg-[#FFEDD5] dark:bg-[#431407] text-[#C2410C] dark:text-[#FDBA74]'
                : 'bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD]'
            }`}
          >
            {!weekly.hasPriorWeekData ? (
              <Minus className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            ) : weekly.trend === 'up' ? (
              <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            ) : weekly.trend === 'down' ? (
              <ArrowDownRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Minus className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            )}
            <span>
              {!weekly.hasPriorWeekData
                ? 'First week'
                : weekly.deltaPercent > 0
                ? `+${weekly.deltaPercent}% vs last week`
                : weekly.deltaPercent < 0
                ? `${weekly.deltaPercent}% vs last week`
                : 'Same as last week'}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="companion-subcard p-4">
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Checked off</p>
            <p className="text-2xl font-black text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {weekly.thisWeekChecked}
              <span className="text-sm font-bold text-slate-600 dark:text-slate-400">
                {' '}
                / {weekly.thisWeekTotal}
              </span>
            </p>
          </div>
          <div className="companion-subcard p-4">
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Week complete</p>
            <p className="text-2xl font-black text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums mt-0.5">
              {weekly.thisWeekPercent}%
            </p>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-2 pt-1">
          {weekly.dailyBreakdown.map((day) => {
            const ratio = day.totalCount === 0 ? 0 : day.doneCount / day.totalCount;
            const heightPct = day.totalCount === 0 ? 12 : Math.max(18, Math.round(ratio * 100));
            return (
              <div key={day.dateKey} className="flex flex-col items-center gap-1.5">
                <div className="w-full h-16 rounded-[14px] bg-[#F0F6FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] flex items-end p-1">
                  <div
                    style={{ height: `${heightPct}%` }}
                    className={`w-full rounded-[10px] transition-all duration-300 ${
                      day.totalCount === 0
                        ? 'bg-slate-200 dark:bg-slate-700'
                        : ratio >= 1
                        ? 'bg-[#15803D] dark:bg-[#22C55E]'
                        : ratio > 0
                        ? 'bg-[#1D4ED8] dark:bg-[#3B82F6]'
                        : 'bg-[#E3EDFF] dark:bg-[#1E325C]'
                    }`}
                  />
                </div>
                <span className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                  {day.dayShort}
                </span>
              </div>
            );
          })}
        </div>

        <p className="text-sm font-extrabold text-slate-700 dark:text-slate-100 bg-[#E3EDFF] dark:bg-[#1E325C] rounded-[14px] px-4 py-3 border-2 border-[#DCE6F8] dark:border-[#2A3E66] leading-snug">
          {weekly.summarySentence}
        </p>
      </div>

      {/* Routine Streaks & Milestones */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
            Streaks &amp; milestones
          </h2>
          {routineSummaries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onOpenRoutines();
              }}
              className="min-h-[44px] px-3 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] hover:text-[#2563EB] dark:hover:text-[#BFDBFE] transition"
            >
              Manage routines →
            </button>
          )}
        </div>

        {routineSummaries.length === 0 ? (
          <EmptyStateIllustration
            variant="routines"
            title="No habit streaks yet"
            description="Create a daily routine to track 12-week consistency and unlock 3, 7, 14, 30, and 100-day badges."
            actionLabel="Go to Routines"
            onAction={onOpenRoutines}
          />
        ) : (
          <ul className="space-y-3">
            {routineSummaries.map(({ routine, stats, colorOpt }) => (
              <li key={routine.id} className="chunky-card p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0"
                      style={{ backgroundColor: colorOpt.hex }}
                      aria-hidden="true"
                    />
                    <p className="text-base font-black text-slate-900 dark:text-slate-100 truncate">
                      {routine.title}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] dark:bg-[#29170F] border border-[#FED7AA] dark:border-[#7C2D12] text-[#C2410C] dark:text-[#FDBA74] px-3 py-1 text-xs font-black tabular-nums shrink-0">
                    <span aria-hidden="true">🔥</span>
                    {stats.currentStreak}d
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span>Best streak: {stats.bestStreak} days</span>
                  <span aria-hidden="true">·</span>
                  <span>Consistency: {stats.consistencyPercent}%</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {MILESTONE_DAYS.map((m) => {
                    const earned = stats.bestStreak >= m;
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-black ${
                          earned
                            ? 'bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC]'
                            : 'bg-slate-100 dark:bg-[#192642] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <Award className="w-3 h-3" strokeWidth={2.2} aria-hidden="true" />
                        {m}d
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
