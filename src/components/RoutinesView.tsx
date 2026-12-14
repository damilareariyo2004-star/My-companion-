import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BellRing,
  Check,
  ChevronRight,
  Clock,
  HelpCircle,
  History,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  Challenge30State,
  DueRoutinePrompt,
  RoutineItem,
  RoutineLogItem,
} from '../types/companion';
import {
  ROUTINE_COLORS,
  computeRoutineStats,
  formatClockTime,
  formatOverdueDuration,
  formatTimeOfDay12h,
  getChallengeDayNumber,
  getLocalDateKey,
  getRoutineColorOption,
  getTodayScheduledMs,
  isItemSnoozedInFuture,
} from '../utils/routineEngine';
import { EmptyStateIllustration } from './EmptyStateIllustration';
import type { SnoozeTarget } from './SnoozeModal';
import { playSound } from '../services/soundEngine';

interface RoutinesViewProps {
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  duePrompts: DueRoutinePrompt[];
  activeTestPromptId: string | null;
  streakPulseToken: number;
  challenge30: Challenge30State | null;
  sundayRestEnabled?: boolean;
  nowTick: number;
  onAddRoutine: (
    title: string,
    timeOfDay: string,
    repeatIntervalMinutes: number,
    color: string,
    defaultSnoozeMinutes: number
  ) => void;
  onUpdateRoutine: (id: string, patch: Partial<RoutineItem>) => void;
  onToggleRoutineActive: (id: string) => void;
  onDeleteRoutine: (id: string) => void;
  onRespondRoutine: (routine: RoutineItem, action: 'done' | 'not_yet' | 'missed' | 'skipped') => void;
  onOpenSnooze: (target: SnoozeTarget) => void;
  onTriggerCheckIn: (routine: RoutineItem) => Promise<void>;
  onStartChallenge: (habitTitle: string, whyItMatters: string) => void;
  onToggleChallengeToday: () => void;
  onUpdateChallengeReflection: (patch: {
    completedChallenge?: 'yes' | 'mostly' | null;
    tryNextMonth?: 'yes' | 'new' | null;
  }) => void;
  onResetChallenge: () => void;
  onOpenHelp: () => void;
}

const REPEAT_OPTIONS = [5, 10, 15, 30, 60];
const DEFAULT_SNOOZE_OPTIONS = [5, 10, 15, 30, 60];
const CHALLENGE_PRESETS = ['10-min walk', 'Drink 8 glasses', 'No phone in bed', 'Stretch 5 min'];

export const RoutinesView: React.FC<RoutinesViewProps> = ({
  routines,
  routineLogs,
  duePrompts,
  activeTestPromptId,
  streakPulseToken,
  challenge30,
  sundayRestEnabled = true,
  nowTick,
  onAddRoutine,
  onUpdateRoutine,
  onToggleRoutineActive,
  onDeleteRoutine,
  onRespondRoutine,
  onOpenSnooze,
  onTriggerCheckIn,
  onStartChallenge,
  onToggleChallengeToday,
  onUpdateChallengeReflection,
  onResetChallenge,
  onOpenHelp,
}) => {
  const [title, setTitle] = useState('');
  const [timeOfDay, setTimeOfDay] = useState('08:00');
  const [repeatMinutes, setRepeatMinutes] = useState(15);
  const [defaultSnoozeMinutes, setDefaultSnoozeMinutes] = useState(15);
  const [selectedColor, setSelectedColor] = useState(ROUTINE_COLORS[0].hex);
  const [detailRoutineId, setDetailRoutineId] = useState<string | null>(null);
  const [heatmapRoutineId, setHeatmapRoutineId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(routines.length === 0);
  const [animateFlame, setAnimateFlame] = useState(false);
  const [challengeHabitDraft, setChallengeHabitDraft] = useState('');
  const [challengeWhyDraft, setChallengeWhyDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastPulseRef = useRef(streakPulseToken);

  const todayKey = getLocalDateKey(nowTick);

  useEffect(() => {
    if (streakPulseToken !== lastPulseRef.current) {
      lastPulseRef.current = streakPulseToken;
      setAnimateFlame(true);
      const t = setTimeout(() => setAnimateFlame(false), 900);
      return () => clearTimeout(t);
    }
  }, [streakPulseToken]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) {
      playSound('error');
      return;
    }
    onAddRoutine(clean, timeOfDay, repeatMinutes, selectedColor, defaultSnoozeMinutes);
    setTitle('');
    setShowAddForm(false);
  };

  const renderHeatmapGrid = (routine: RoutineItem) => {
    const stats = computeRoutineStats(routine, routineLogs, nowTick, sundayRestEnabled);
    const weeks: Array<typeof stats.heatmapDays> = [];
    for (let w = 0; w < 12; w++) {
      weeks.push(stats.heatmapDays.slice(w * 7, w * 7 + 7));
    }

    return (
      <div data-testid="routine-heatmap-card" className="chunky-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
              12-week history
            </h2>
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
              {routine.title} · {stats.doneCountInWindow} done · {stats.missedCountInWindow} missed
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-black text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums">
              {stats.consistencyPercent}%
            </p>
            <p className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
              Consistency
            </p>
          </div>
        </div>

        {routines.length > 1 && !detailRoutineId && (
          <div className="flex flex-wrap gap-1.5">
            {routines.map((r) => {
              const active = r.id === routine.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setHeatmapRoutineId(r.id);
                  }}
                  className={`min-h-[44px] rounded-[14px] px-3.5 py-1.5 text-xs font-black border-2 transition ${
                    active
                      ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                      : 'bg-[#F0F6FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                  }`}
                >
                  {r.title}
                </button>
              );
            })}
          </div>
        )}

        <div className="max-w-[460px] space-y-1.5">
          {(['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const).map((dayLabel, dayIdx) => (
            <div
              key={`${dayLabel}-${dayIdx}`}
              className="grid grid-cols-[16px_repeat(12,minmax(0,1fr))] gap-1.5 items-center"
            >
              <span className="text-[10px] font-black text-slate-600 dark:text-slate-400 text-center select-none">
                {dayLabel}
              </span>
              {weeks.map((week, wIdx) => {
                const cell = week[dayIdx];
                if (!cell) return <div key={wIdx} />;
                let cls = 'bg-slate-100 dark:bg-[#192642]';
                if (cell.state === 'done') cls = 'bg-[#15803D] dark:bg-[#22C55E]';
                else if (cell.state === 'missed') cls = 'bg-[#FED7AA] dark:bg-[#9A3412]';
                else if (cell.state === 'skipped') cls = 'bg-[#93C5FD] dark:bg-[#2563EB]';
                else if (cell.state === 'rest')
                  cls = 'bg-[#DBEAFE] dark:bg-[#1E325C] border border-[#93C5FD] dark:border-[#3B82F6]/50';
                else if (cell.state === 'pending')
                  cls = 'bg-[#E3EDFF] dark:bg-[#1E325C] border border-[#1D4ED8]/40 dark:border-[#60A5FA]/50';
                else if (cell.state === 'future') cls = 'bg-slate-50 dark:bg-[#0F172A] opacity-50';

                return (
                  <div
                    key={cell.dateKey}
                    title={`${cell.dateKey}: ${cell.state}`}
                    className={`aspect-square w-full rounded-[5px] ${cls} ${
                      cell.isToday
                        ? 'ring-2 ring-[#1D4ED8] dark:ring-[#60A5FA] ring-offset-1 ring-offset-white dark:ring-offset-[#131D33]'
                        : ''
                    }`}
                  />
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-extrabold text-slate-600 dark:text-slate-300 pt-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#15803D] dark:bg-[#22C55E]" aria-hidden="true" />
            Done
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#FED7AA] dark:bg-[#9A3412]" aria-hidden="true" />
            Missed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#93C5FD] dark:bg-[#2563EB]" aria-hidden="true" />
            Skip day
          </span>
          {sundayRestEnabled && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-3 h-3 rounded-sm bg-[#DBEAFE] dark:bg-[#1E325C] border border-[#93C5FD] dark:border-[#3B82F6]/50"
                aria-hidden="true"
              />
              Rest
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-sm border-2 border-[#1D4ED8] dark:border-[#60A5FA] bg-white dark:bg-[#131D33]"
              aria-hidden="true"
            />
            Today
          </span>
        </div>
      </div>
    );
  };

  const detailRoutine = detailRoutineId
    ? routines.find((r) => r.id === detailRoutineId) ?? null
    : null;

  // --- Routine Detail Screen ---
  if (detailRoutine) {
    const stats = computeRoutineStats(detailRoutine, routineLogs, nowTick, sundayRestEnabled);
    const colorOpt = getRoutineColorOption(detailRoutine.color);
    const todayLog = routineLogs.find(
      (l) => l.routineId === detailRoutine.id && l.dateKey === todayKey
    );

    return (
      <section aria-label={`${detailRoutine.title} details`} className="space-y-5">
        <div
          data-testid="routine-detail-header"
          style={{ backgroundColor: colorOpt.hex }}
          className="rounded-[18px] border-2 border-black/15 dark:border-white/15 shadow-[0_4px_0_rgba(15,23,42,0.22)] text-white p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                setDetailRoutineId(null);
              }}
              className="min-h-[44px] rounded-[14px] bg-white/20 hover:bg-white/30 px-4 text-xs font-black inline-flex items-center gap-1.5 transition"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              <span>All routines</span>
            </button>

            <div className="flex items-center gap-2">
              {stats.todayStatus === 'done' && (
                <span className="rounded-full bg-[#DCFCE7] text-[#15803D] px-3 py-1 text-xs font-black inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                  <span>Done today</span>
                </span>
              )}
              {stats.todayStatus === 'skipped' && (
                <span className="rounded-full bg-white text-[#1D4ED8] px-3 py-1 text-xs font-black">
                  Skipped today
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">{detailRoutine.title}</h1>
            <p className="text-xs font-bold text-white/90">
              Every day at {formatTimeOfDay12h(detailRoutine.timeOfDay)} · Default snooze{' '}
              {detailRoutine.defaultSnoozeMinutes ?? detailRoutine.repeatIntervalMinutes}m
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-[14px] bg-white/15 px-4 py-3">
              <p className="text-xs font-extrabold text-white/90 flex items-center gap-1">
                <span aria-hidden="true">🔥</span>
                <span>Current</span>
              </p>
              <p className="text-2xl sm:text-3xl font-black tabular-nums mt-0.5">
                {stats.currentStreak} day streak
              </p>
            </div>
            <div className="rounded-[14px] bg-white/15 px-4 py-3">
              <p className="text-xs font-extrabold text-white/90">Best streak</p>
              <p className="text-2xl sm:text-3xl font-black tabular-nums mt-0.5">
                {stats.bestStreak} {stats.bestStreak === 1 ? 'day' : 'days'}
              </p>
            </div>
          </div>

          {stats.todayStatus !== 'done' && stats.todayStatus !== 'skipped' && (
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onRespondRoutine(detailRoutine, 'done')}
                className="chunky-btn flex-1 bg-white text-[#15803D] border-2 border-[#BBF7D0] shadow-[0_4px_0_#BBF7D0] px-4 text-sm font-black inline-flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                <span>Done</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onOpenSnooze({
                    kind: 'routine',
                    id: detailRoutine.id,
                    title: detailRoutine.title,
                    defaultMinutes:
                      detailRoutine.defaultSnoozeMinutes ?? detailRoutine.repeatIntervalMinutes,
                    currentSnoozeCount: todayLog?.snoozeCount ?? 0,
                  });
                }}
                className="chunky-btn flex-1 bg-white/20 hover:bg-white/30 text-white px-4 text-sm font-black inline-flex items-center justify-center gap-1.5"
              >
                <Clock className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Snooze</span>
              </button>
              {stats.canUseSkipToday && (
                <button
                  type="button"
                  onClick={() => onRespondRoutine(detailRoutine, 'skipped')}
                  className="chunky-btn bg-white/20 hover:bg-white/30 text-white px-4 text-xs font-black inline-flex items-center justify-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Skip left ({stats.skipsRemainingThisWeek})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {renderHeatmapGrid(detailRoutine)}

        <div className="chunky-card p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
            Routine settings
          </h2>

          <div className="space-y-2">
            <p className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
              Routine color
            </p>
            <div className="flex flex-wrap gap-2.5">
              {ROUTINE_COLORS.map((c) => {
                const active = c.hex.toLowerCase() === colorOpt.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      onUpdateRoutine(detailRoutine.id, { color: c.hex });
                    }}
                    aria-label={`Color ${c.name}`}
                    aria-pressed={active}
                    style={{ backgroundColor: c.hex }}
                    className={`w-11 h-11 rounded-full flex items-center justify-center text-white transition ${
                      active
                        ? 'ring-3 ring-offset-2 ring-slate-900 dark:ring-slate-100 ring-offset-white dark:ring-offset-[#131D33] scale-105'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    {active && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="detail-default-snooze"
                className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Default snooze length
              </label>
              <select
                id="detail-default-snooze"
                value={detailRoutine.defaultSnoozeMinutes ?? detailRoutine.repeatIntervalMinutes}
                onChange={(e) =>
                  onUpdateRoutine(detailRoutine.id, { defaultSnoozeMinutes: Number(e.target.value) })
                }
                className="companion-input w-full min-h-[44px] px-4 py-2 text-sm font-bold"
              >
                {DEFAULT_SNOOZE_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} minutes
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="detail-time-edit"
                className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Daily time
              </label>
              <input
                id="detail-time-edit"
                type="time"
                value={detailRoutine.timeOfDay}
                onChange={(e) => {
                  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) {
                    onUpdateRoutine(detailRoutine.id, { timeOfDay: e.target.value });
                  }
                }}
                className="companion-input w-full min-h-[44px] px-4 py-2 text-sm font-bold"
              />
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Compute aggregate Big Streak Hero Card numbers
  const allStats = routines.map((rt) => ({
    routine: rt,
    stats: computeRoutineStats(rt, routineLogs, nowTick, sundayRestEnabled),
  }));
  const topCurrentStreak = allStats.reduce((max, s) => Math.max(max, s.stats.currentStreak), 0);
  const topBestStreak = allStats.reduce((max, s) => Math.max(max, s.stats.bestStreak), 0);
  const totalSkipsLeft = allStats.reduce((sum, s) => sum + s.stats.skipsRemainingThisWeek, 0);

  const featuredRoutine =
    (heatmapRoutineId && routines.find((r) => r.id === heatmapRoutineId)) || routines[0] || null;

  const activeCheckIns = duePrompts.filter(
    (p) => p.isDueNow || p.routine.id === activeTestPromptId
  );
  const sortedLogs = [...routineLogs].sort((a, b) => b.respondedAtMs - a.respondedAtMs);

  return (
    <section aria-label="Routines" className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
            Daily Habits &amp; Streaks
          </p>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-100">
            Routines
          </h1>
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
            Things you do every day — finish one to grow your streak.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onOpenHelp();
          }}
          aria-label="Help for Routines"
          className="chunky-btn chunky-btn-soft min-w-[44px] flex items-center justify-center shrink-0"
        >
          <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Big Streak Hero Card */}
      <div data-testid="routines-streak-card" className="chunky-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`w-14 h-14 rounded-[14px] bg-[#FFF7ED] dark:bg-[#29170F] border-2 border-[#FED7AA] dark:border-[#7C2D12] flex items-center justify-center shrink-0 ${
                animateFlame ? 'animate-flame-sparkle' : ''
              }`}
            >
              <span className="text-[30px] leading-none" role="img" aria-label="Streak fire">
                🔥
              </span>
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-[#C2410C] dark:text-[#FDBA74]">
                Current streak
              </p>
              <p className="text-3xl font-black text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
                {topCurrentStreak} {topCurrentStreak === 1 ? 'day' : 'days'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playSound('pop');
              setShowAddForm((v) => !v);
              setTimeout(() => titleInputRef.current?.focus(), 40);
            }}
            className="chunky-btn chunky-btn-primary px-4 text-xs font-black inline-flex items-center gap-1.5 shrink-0"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>{showAddForm ? 'Close' : 'Add routine'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="companion-subcard px-4 py-2.5">
            <p className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
              Best streak
            </p>
            <p className="text-lg font-black text-slate-900 dark:text-slate-100 tabular-nums">
              {topBestStreak} {topBestStreak === 1 ? 'day' : 'days'}
            </p>
          </div>
          <div className="companion-subcard px-4 py-2.5">
            <p className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
              Skip days left
            </p>
            <p className="text-lg font-black text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums">
              {routines.length === 0 ? 1 : totalSkipsLeft} this week
            </p>
          </div>
        </div>
      </div>

      {/* 30-Day Challenge Card */}
      <div data-testid="challenge-30-card" className="chunky-card p-5 sm:p-6 space-y-4">
        {!challenge30 ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const habit = challengeHabitDraft.trim();
              if (!habit) {
                playSound('error');
                return;
              }
              onStartChallenge(habit, challengeWhyDraft.trim());
              setChallengeHabitDraft('');
              setChallengeWhyDraft('');
            }}
            className="space-y-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <Award className="w-6 h-6" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                    30-Day Challenge
                  </h2>
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    Pick one habit to focus on for 30 days.
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-3 py-1 text-xs font-black shrink-0">
                Not started
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[...routines.map((r) => r.title), ...CHALLENGE_PRESETS]
                .filter((val, idx, arr) => arr.indexOf(val) === idx)
                .slice(0, 6)
                .map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      setChallengeHabitDraft(preset);
                    }}
                    className={`min-h-[44px] rounded-[14px] px-3.5 text-xs font-black border-2 transition ${
                      challengeHabitDraft === preset
                        ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                        : 'bg-[#F0F6FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
            </div>

            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="challenge-habit-input"
                  className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1"
                >
                  One habit
                </label>
                <input
                  id="challenge-habit-input"
                  type="text"
                  value={challengeHabitDraft}
                  onChange={(e) => setChallengeHabitDraft(e.target.value)}
                  placeholder="e.g. Read 10 pages every evening"
                  maxLength={120}
                  className="companion-input w-full min-h-[44px] px-3.5 py-2 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
                />
              </div>
              <div>
                <label
                  htmlFor="challenge-why-input"
                  className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Why it matters
                </label>
                <input
                  id="challenge-why-input"
                  type="text"
                  value={challengeWhyDraft}
                  onChange={(e) => setChallengeWhyDraft(e.target.value)}
                  placeholder="So I wind down calm and sleep deeper"
                  maxLength={240}
                  className="companion-input w-full min-h-[44px] px-3.5 py-2 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!challengeHabitDraft.trim()}
              data-testid="start-challenge-btn"
              className="chunky-btn chunky-btn-primary w-full text-sm font-black"
            >
              Start 30-Day Challenge
            </button>
          </form>
        ) : (
          (() => {
            const doneCount = challenge30.completedDateKeys.length;
            const doneToday = challenge30.completedDateKeys.includes(todayKey);
            const dayNum = getChallengeDayNumber(challenge30, nowTick);
            const isComplete30 = doneCount >= 30;
            const activeTodaySlotIdx = isComplete30
              ? 29
              : doneToday
              ? Math.max(0, doneCount - 1)
              : doneCount;

            return (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-[11px] font-black">
                        <Award className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                        30-Day Challenge
                      </span>
                      <span
                        data-testid="challenge-day-label"
                        className="rounded-full bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC] px-2.5 py-0.5 text-[11px] font-black tabular-nums"
                      >
                        Day {dayNum} of 30
                      </span>
                    </div>
                    <h2 className="text-lg font-black text-slate-900 dark:text-slate-100 pt-1 break-words">
                      {challenge30.habitTitle}
                    </h2>
                    {challenge30.whyItMatters && (
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        Why it matters: {challenge30.whyItMatters}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      onResetChallenge();
                    }}
                    aria-label="Reset 30-Day Challenge"
                    className="min-h-[44px] min-w-[44px] rounded-[14px] bg-[#F0F6FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] flex items-center justify-center shrink-0 transition"
                  >
                    <RotateCcw className="w-4 h-4" strokeWidth={2.2} />
                  </button>
                </div>

                {/* 30 Day Circles (6 x 5 Grid) */}
                <div
                  data-testid="challenge-30-grid"
                  className="grid grid-cols-6 gap-2 max-w-[360px]"
                >
                  {Array.from({ length: 30 }, (_, idx) => {
                    const isFilled = idx < doneCount;
                    const isTodayCircle = !isComplete30 && idx === activeTodaySlotIdx;
                    const dayNumber = idx + 1;

                    if (isTodayCircle) {
                      return (
                        <button
                          key={dayNumber}
                          type="button"
                          data-testid="challenge-today-circle"
                          aria-pressed={doneToday}
                          aria-label={`Day ${dayNumber} (Today) — ${
                            doneToday ? 'Done today' : 'Tap to complete today'
                          }`}
                          onClick={() => onToggleChallengeToday()}
                          className={`aspect-square rounded-full border-2 flex items-center justify-center text-xs font-black transition active:scale-95 ${
                            doneToday
                              ? 'bg-[#15803D] border-[#166534] text-white shadow-[0_3px_0_#166534]'
                              : 'bg-[#E3EDFF] dark:bg-[#1E325C] border-[#1D4ED8] dark:border-[#60A5FA] text-[#1D4ED8] dark:text-[#93C5FD] ring-2 ring-[#93C5FD] dark:ring-[#3B82F6] ring-offset-1 ring-offset-white dark:ring-offset-[#131D33] hover:bg-[#DBEAFE] dark:hover:bg-[#274074]'
                          }`}
                        >
                          {doneToday ? (
                            <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                          ) : (
                            dayNumber
                          )}
                        </button>
                      );
                    }

                    return (
                      <div
                        key={dayNumber}
                        aria-label={`Day ${dayNumber} ${isFilled ? 'done' : 'upcoming'}`}
                        className={`aspect-square rounded-full border-2 flex items-center justify-center text-xs font-black tabular-nums ${
                          isFilled
                            ? 'bg-[#15803D] border-[#166534] text-white'
                            : 'bg-[#F0F6FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isFilled ? (
                          <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                        ) : (
                          dayNumber
                        )}
                      </div>
                    );
                  })}
                </div>

                {!isComplete30 && (
                  <button
                    type="button"
                    onClick={() => onToggleChallengeToday()}
                    className={`chunky-btn w-full text-xs font-black inline-flex items-center justify-center gap-1.5 ${
                      doneToday ? 'chunky-btn-soft text-[#15803D] dark:text-[#86EFAC]' : 'chunky-btn-done'
                    }`}
                  >
                    <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                    <span>{doneToday ? `Day ${dayNum} checked off today!` : `Tap to mark Day ${dayNum} done`}</span>
                  </button>
                )}

                {isComplete30 && (
                  <div
                    data-testid="challenge-reflection-card"
                    className="rounded-[18px] bg-[#E3EDFF] dark:bg-[#1E325C] border-2 border-[#93C5FD] dark:border-[#3B82F6]/60 p-4 space-y-3"
                  >
                    <p className="text-sm font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                      30 days reached! How did your challenge go?
                    </p>

                    <div className="space-y-1.5">
                      <p className="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                        Did you complete the challenge?
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { val: 'yes', label: 'Yes, completed!' },
                            { val: 'mostly', label: 'Mostly there' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.val}
                            type="button"
                            onClick={() => {
                              playSound('pop');
                              onUpdateChallengeReflection({ completedChallenge: opt.val });
                            }}
                            className={`chunky-btn text-xs font-black ${
                              challenge30.completedChallenge === opt.val
                                ? 'chunky-btn-done'
                                : 'chunky-btn-soft'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                        Will you try it next month?
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { val: 'yes', label: 'Yes, again!' },
                            { val: 'new', label: 'Pick a new one' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.val}
                            type="button"
                            onClick={() => {
                              playSound('pop');
                              onUpdateChallengeReflection({ tryNextMonth: opt.val });
                            }}
                            className={`chunky-btn text-xs font-black ${
                              challenge30.tryNextMonth === opt.val
                                ? 'chunky-btn-primary'
                                : 'chunky-btn-soft'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        )}
      </div>

      {/* Live "Have you done X?" Check-In Banner(s) */}
      {activeCheckIns.map((prompt) => {
        const isOverdue = nowTick > prompt.scheduledMs;
        const snoozeCount = prompt.log?.snoozeCount ?? 0;
        return (
          <div
            key={prompt.routine.id}
            role="alertdialog"
            aria-label={`Routine check-in for ${prompt.routine.title}`}
            className={`${isOverdue ? 'chunky-card-orange' : 'chunky-card'} p-5 space-y-4`}
          >
            <div className="space-y-1">
              <p
                className={`text-xs font-black flex items-center gap-1.5 ${
                  isOverdue ? 'text-[#C2410C] dark:text-[#FDBA74]' : 'text-[#1D4ED8] dark:text-[#93C5FD]'
                }`}
              >
                <BellRing className="w-4 h-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>
                  {isOverdue
                    ? formatOverdueDuration(prompt.scheduledMs, nowTick)
                    : 'Routine check-in'}{' '}
                  · {formatTimeOfDay12h(prompt.routine.timeOfDay)}
                  {prompt.attempts > 0 ? ` · Try #${prompt.attempts + 1}` : ''}
                </span>
              </p>
              <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">
                Have you done {prompt.routine.title}?
              </h2>
            </div>

            {snoozeCount >= 3 ? (
              <div className="rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                  Do it now, or skip today?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRespondRoutine(prompt.routine, 'done')}
                    className="chunky-btn chunky-btn-done px-4 text-xs font-black"
                  >
                    Do it now
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondRoutine(prompt.routine, 'skipped')}
                    className="chunky-btn chunky-btn-soft px-4 text-xs font-black"
                  >
                    Skip today
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onRespondRoutine(prompt.routine, 'done')}
                  className="chunky-btn chunky-btn-done font-black text-sm flex items-center justify-center gap-2"
                >
                  <Check className="w-5 h-5 stroke-[3]" aria-hidden="true" />
                  <span>Done</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    onOpenSnooze({
                      kind: 'routine',
                      id: prompt.routine.id,
                      title: prompt.routine.title,
                      defaultMinutes:
                        prompt.routine.defaultSnoozeMinutes ?? prompt.routine.repeatIntervalMinutes,
                      currentSnoozeCount: snoozeCount,
                    });
                  }}
                  className="chunky-btn chunky-btn-soft font-black text-sm flex items-center justify-center gap-2"
                >
                  <Clock className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Snooze</span>
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* Add Daily Routine Form */}
      {showAddForm && (
        <form onSubmit={handleSubmit} className="chunky-card p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
            Add a daily routine
          </h2>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="routine-title"
                className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
              >
                What do you want to do every day?
              </label>
              <input
                ref={titleInputRef}
                id="routine-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Take evening vitamins"
                maxLength={160}
                required
                className="companion-input w-full min-h-[44px] px-4 py-2.5 text-base font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="routine-time"
                  className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Daily time
                </label>
                <input
                  id="routine-time"
                  type="time"
                  value={timeOfDay}
                  onChange={(e) => setTimeOfDay(e.target.value)}
                  required
                  className="companion-input w-full min-h-[44px] px-4 py-2.5 text-base font-bold"
                />
              </div>

              <div>
                <label
                  htmlFor="routine-repeat"
                  className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Ask again if busy
                </label>
                <select
                  id="routine-repeat"
                  value={repeatMinutes}
                  onChange={(e) => setRepeatMinutes(Number(e.target.value))}
                  className="companion-input w-full min-h-[44px] pl-4 pr-8 py-2.5 text-sm font-bold"
                >
                  {REPEAT_OPTIONS.map((mins) => (
                    <option key={mins} value={mins}>
                      Every {mins} min
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="routine-snooze"
                  className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Default snooze
                </label>
                <select
                  id="routine-snooze"
                  value={defaultSnoozeMinutes}
                  onChange={(e) => setDefaultSnoozeMinutes(Number(e.target.value))}
                  className="companion-input w-full min-h-[44px] pl-4 pr-8 py-2.5 text-sm font-bold"
                >
                  {DEFAULT_SNOOZE_OPTIONS.map((mins) => (
                    <option key={mins} value={mins}>
                      {mins} min
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
                Routine color
              </p>
              <div className="flex flex-wrap gap-2">
                {ROUTINE_COLORS.map((c) => {
                  const active = c.hex === selectedColor;
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setSelectedColor(c.hex);
                      }}
                      aria-label={`Choose color ${c.name}`}
                      aria-pressed={active}
                      style={{ backgroundColor: c.hex }}
                      className={`w-11 h-11 rounded-full flex items-center justify-center text-white transition ${
                        active
                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-slate-100 ring-offset-white dark:ring-offset-[#131D33] scale-105'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {active && <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={!title.trim()}
            className="chunky-btn chunky-btn-primary w-full font-black text-base flex items-center justify-center gap-2"
          >
            <Plus className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            <span>Add Daily Routine</span>
          </button>
        </form>
      )}

      {/* Routine Cards */}
      <div className="space-y-3">
        <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
          Your daily routines
        </h2>
        {routines.length === 0 ? (
          <EmptyStateIllustration
            variant="routines"
            title="No daily routines yet"
            description="Add a habit you do each day — like stretching, medicine, or reading — and build your daily streak."
            actionLabel="Create first routine"
            onAction={() => {
              setShowAddForm(true);
              setTimeout(() => titleInputRef.current?.focus(), 40);
            }}
          />
        ) : (
          <ul className="space-y-3">
            {routines
              .slice()
              .sort((a, b) => a.timeOfDay.localeCompare(b.timeOfDay))
              .map((routine) => {
                const stats = computeRoutineStats(routine, routineLogs, nowTick, sundayRestEnabled);
                const colorOpt = getRoutineColorOption(routine.color);
                const todayLog = routineLogs.find(
                  (l) => l.routineId === routine.id && l.dateKey === todayKey
                );
                const isDone = stats.todayStatus === 'done';
                const isSkipped = stats.todayStatus === 'skipped';
                const isSnoozedFuture =
                  !isDone && !isSkipped && isItemSnoozedInFuture(todayLog?.snoozedUntilMs, nowTick);
                const scheduledMs = getTodayScheduledMs(routine.timeOfDay, nowTick);
                const isOverdue =
                  routine.active && !isDone && !isSkipped && !isSnoozedFuture && nowTick > scheduledMs;
                const snoozeCount = todayLog?.snoozeCount ?? 0;

                return (
                  <li
                    key={routine.id}
                    className={`p-4 sm:p-5 space-y-3 ${
                      isOverdue
                        ? 'chunky-card-orange'
                        : isDone
                        ? 'chunky-card-done'
                        : 'chunky-card'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          setDetailRoutineId(routine.id);
                        }}
                        className="flex-1 min-w-0 text-left flex items-start gap-3 group"
                      >
                        <span
                          className="w-11 h-11 rounded-full text-white flex items-center justify-center shrink-0 mt-0.5 font-black text-sm shadow-[0_3px_0_rgba(15,23,42,0.18)]"
                          style={{ backgroundColor: colorOpt.hex }}
                          aria-hidden="true"
                        >
                          {stats.currentStreak > 0 ? stats.currentStreak : routine.title.slice(0, 1).toUpperCase()}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`text-base font-black group-hover:text-[#1D4ED8] dark:group-hover:text-[#93C5FD] transition truncate ${
                                routine.active
                                  ? 'text-slate-900 dark:text-slate-100'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {routine.title}
                            </span>
                            <ChevronRight
                              className="w-4 h-4 text-slate-500 dark:text-slate-400 group-hover:text-[#1D4ED8] dark:group-hover:text-[#93C5FD] shrink-0"
                              strokeWidth={2.2}
                              aria-hidden="true"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold tabular-nums text-slate-600 dark:text-slate-300">
                            <span>{formatTimeOfDay12h(routine.timeOfDay)}</span>

                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] dark:bg-[#29170F] border border-[#FED7AA] dark:border-[#7C2D12] text-[#C2410C] dark:text-[#FDBA74] px-2.5 py-0.5 font-black">
                              <span aria-hidden="true">🔥</span>
                              {stats.currentStreak}
                            </span>

                            {isSnoozedFuture && todayLog?.snoozedUntilMs && (
                              <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 font-black">
                                Snoozed until {formatClockTime(todayLog.snoozedUntilMs)}
                              </span>
                            )}

                            {isOverdue && (
                              <span className="rounded-full bg-[#C2410C] text-white px-2.5 py-0.5 font-black">
                                {formatOverdueDuration(scheduledMs, nowTick)}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            playSound('pop');
                            onToggleRoutineActive(routine.id);
                          }}
                          aria-label={`${routine.active ? 'Pause' : 'Resume'} '${routine.title}'`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] bg-[#F0F6FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] transition"
                        >
                          {routine.active ? <Pause className="w-4 h-4" strokeWidth={2.2} /> : <Play className="w-4 h-4" strokeWidth={2.2} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRoutine(routine.id)}
                          aria-label={`Delete routine '${routine.title}'`}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#192642] transition"
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                        </button>
                      </div>
                    </div>

                    {stats.eveningStreakWarning && (
                      <p className="text-xs font-black text-[#C2410C] dark:text-[#FDBA74] bg-white dark:bg-[#29170F] border-2 border-[#FED7AA] dark:border-[#7C2D12] rounded-[14px] px-3.5 py-2">
                        {stats.eveningStreakWarning}
                      </p>
                    )}

                    {routine.active && (
                      isDone ? (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC] px-3 py-1.5 text-xs font-black">
                            <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                            Done today
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              playSound('pop');
                              setDetailRoutineId(routine.id);
                            }}
                            className="min-h-[44px] px-3 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] hover:text-[#2563EB] dark:hover:text-[#BFDBFE] transition"
                          >
                            Edit settings →
                          </button>
                        </div>
                      ) : isSkipped ? (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-3 py-1.5 text-xs font-black">
                            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                            Skip day used — streak safe!
                          </span>
                          <button
                            type="button"
                            onClick={() => onRespondRoutine(routine, 'done')}
                            className="min-h-[44px] px-3 text-xs font-black text-[#15803D] dark:text-[#86EFAC]"
                          >
                            Mark Done
                          </button>
                        </div>
                      ) : snoozeCount >= 3 ? (
                        <div className="rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                            Do it now, or skip today?
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onRespondRoutine(routine, 'done')}
                              className="chunky-btn chunky-btn-done px-3.5 text-xs font-black"
                            >
                              Do it now
                            </button>
                            <button
                              type="button"
                              onClick={() => onRespondRoutine(routine, 'skipped')}
                              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black"
                            >
                              Skip today
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 pt-1">
                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => onRespondRoutine(routine, 'done')}
                              className="chunky-btn chunky-btn-done px-4 text-xs font-black inline-flex items-center justify-center gap-1.5"
                            >
                              <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                              <span>Done</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                playSound('pop');
                                onOpenSnooze({
                                  kind: 'routine',
                                  id: routine.id,
                                  title: routine.title,
                                  defaultMinutes:
                                    routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes,
                                  currentSnoozeCount: snoozeCount,
                                });
                              }}
                              className="chunky-btn chunky-btn-soft px-4 text-xs font-black inline-flex items-center justify-center gap-1.5"
                            >
                              <Clock className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                              <span>Snooze</span>
                            </button>
                          </div>

                          <div className={`grid gap-2.5 ${stats.canUseSkipToday ? 'grid-cols-2' : 'grid-cols-1'}`}>
                            {stats.canUseSkipToday && (
                              <button
                                type="button"
                                onClick={() => onRespondRoutine(routine, 'skipped')}
                                className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black whitespace-nowrap"
                              >
                                Skip today
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                playSound('pop');
                                void onTriggerCheckIn(routine);
                              }}
                              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black whitespace-nowrap"
                            >
                              Ask now
                            </button>
                          </div>
                        </div>
                      )
                    )}
                  </li>
                );
              })}
          </ul>
        )}
      </div>

      {/* 12-Week History Grid Always Visible When Routines Exist */}
      {featuredRoutine && renderHeatmapGrid(featuredRoutine)}

      {/* Recent Check-In History */}
      {sortedLogs.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <History className="w-4 h-4 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
              <span>Check-in log</span>
            </h2>
            <span className="text-xs font-extrabold tabular-nums text-slate-600 dark:text-slate-300">
              {sortedLogs.filter((l) => l.status === 'done').length} done ·{' '}
              {sortedLogs.filter((l) => l.status === 'missed').length} missed
            </span>
          </div>

          <ul className="chunky-card divide-y-2 divide-[#DCE6F8]/60 dark:divide-[#243558] overflow-hidden">
            {sortedLogs.slice(0, 10).map((log) => (
              <li key={log.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                    {log.routineTitle}
                  </p>
                  <p className="text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                    {log.dateKey} · {formatTimeOfDay12h(log.scheduledTime)} · {log.attempts}{' '}
                    {log.attempts === 1 ? 'check-in' : 'check-ins'}
                  </p>
                </div>

                <div className="shrink-0">
                  {log.status === 'done' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] dark:bg-[#14532D] px-2.5 py-1 text-xs font-black text-[#15803D] dark:text-[#86EFAC]">
                      <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                      Done
                    </span>
                  )}
                  {log.status === 'skipped' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] px-2.5 py-1 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                      <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                      Skipped
                    </span>
                  )}
                  {log.status === 'missed' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] dark:bg-[#29170F] border border-[#FED7AA] dark:border-[#7C2D12] px-2.5 py-1 text-xs font-black text-[#C2410C] dark:text-[#FDBA74]">
                      <XCircle className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                      Missed
                    </span>
                  )}
                  {log.status === 'snoozed' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] px-2.5 py-1 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                      <Clock className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                      Snoozed
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
