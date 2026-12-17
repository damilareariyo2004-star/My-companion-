import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, HelpCircle, Pencil, Plus, Trash2, X } from 'lucide-react';
import type {
  BrainDumpCategory,
  ClassificationKind,
  DotCandidateItem,
  DotDestination,
  DotDraftState,
  ItemType,
  RecurrenceCycle,
  ReminderMode,
  TodayMode,
} from '../types/companion';
import { BRAIN_DUMP_CARDS, formatClockTime, formatTimeOfDay12h } from '../utils/routineEngine';
import { formatExactTime } from '../utils/captureParser';
import { MascotAvatar } from './CompanionMascot';
import { primeDotAudioPlayer } from '../services/dotVoice';
import { playUiSound } from '../services/soundEngine';

interface DotConfirmCardProps {
  draft: DotDraftState;
  isBusy?: boolean;
  onUpdateCleanedTranscript: (nextText: string) => void;
  onApplyClarificationOption?: (option: string) => void;
  onToggleSelect: (tempId: string) => void;
  onUpdateItem: (tempId: string, patch: Partial<DotCandidateItem>) => void;
  onRemoveItem?: (tempId: string) => void;
  onAddItem?: () => void;
  onSaveSelected: () => void;
  onDiscard: () => void;
}

const DESTINATION_LABELS: Record<DotDestination, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  routines: 'Routines',
  brain_dump: 'Brain Dump',
};

const CLASSIFICATION_LABELS: Record<ClassificationKind, string> = {
  task: 'Task',
  scheduled_activity: 'Scheduled',
  reminder: 'Reminder',
  routine: 'Routine',
  project: 'Project',
  idea: 'Idea',
  personal_note: 'Personal note',
  important_info: 'Important info',
};

const TYPE_LABELS: Record<ItemType, string> = {
  one_off: 'One-off',
  repeating: 'Repeating',
  counted: 'Counted',
  plan_ahead: 'Plan-ahead',
};

const MODE_LABELS: Record<ReminderMode, string> = {
  once: 'Remind once',
  daily_until_done: 'Daily until done',
  keep_nudging: 'Keep nudging',
};

const FREQ_PRESETS = [
  { minutes: 5, label: 'Every 5 min' },
  { minutes: 15, label: 'Every 15 min' },
  { minutes: 30, label: 'Every 30 min' },
  { minutes: 60, label: 'Every 1 hour' },
];

const LEAD_DAY_PRESETS = [
  { day: 7, label: '7d before' },
  { day: 5, label: '5d before' },
  { day: 2, label: '2d before' },
  { day: 1, label: '1d before' },
  { day: 0, label: 'Due day' },
];

function formatLeadList(item: DotCandidateItem): string {
  const list =
    Array.isArray(item.leadTimesDays) && item.leadTimesDays.length > 0
      ? item.leadTimesDays
      : [item.leadDaysBefore ?? 5, 2, 0];
  return Array.from(new Set(list))
    .sort((a, b) => b - a)
    .map((d) => (d === 0 ? 'due day' : `${d}d`))
    .join(', ');
}

function toDateTimeLocalValue(ms: number): string {
  const dt = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}`;
}

export function DotConfirmCard({
  draft,
  isBusy = false,
  onUpdateCleanedTranscript,
  onApplyClarificationOption,
  onToggleSelect,
  onUpdateItem,
  onRemoveItem,
  onAddItem,
  onSaveSelected,
  onDiscard,
}: DotConfirmCardProps) {
  const { items, rawTranscript, cleanedTranscript, dotNote, clarificationQuestion, suggestedOptions } = draft;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showYouSaid, setShowYouSaid] = useState(false);
  const [isEditingCleaned, setIsEditingCleaned] = useState(false);
  const [showCustomTimeInput, setShowCustomTimeInput] = useState(false);
  const [customLeadInput, setCustomLeadInput] = useState<string>('');
  const cleanedInputRef = useRef<HTMLTextAreaElement | null>(null);
  const selectedCount = items.filter((it) => it.selected).length;
  const missingTimeItem = items.find((it) => it.needsTimeClarification);

  useEffect(() => {
    setShowYouSaid(false);
    setIsEditingCleaned(false);
    setShowCustomTimeInput(false);
    setEditingId(null);
  }, [rawTranscript]);

  useEffect(() => {
    if (isEditingCleaned) {
      setTimeout(() => cleanedInputRef.current?.focus(), 20);
    }
  }, [isEditingCleaned]);

  if (items.length === 0) return null;

  const hasQuestion = Boolean(clarificationQuestion && clarificationQuestion.trim());
  const headerSubline = dotNote?.trim() || (hasQuestion ? 'I spotted one detail to confirm' : 'I cleaned this up for you');

  return (
    <section
      data-testid="dot-confirm-card"
      className="chunky-card border-[#93C5FD] dark:border-[#3B82F6]/45 bg-white dark:bg-[#131D33] p-4 sm:p-5 space-y-3.5"
    >
      {/* Dot Identity Header: Dot avatar + "Dot" + short natural line */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <MascotAvatar mood={hasQuestion ? 'idle' : 'bouncing'} tone="blue-on-white" className="w-11 h-11" />
          <div className="min-w-0">
            <h2 className="text-base font-black text-slate-900 dark:text-slate-100 leading-tight">Grow AI</h2>
            <p className="text-xs sm:text-sm font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] mt-0.5 break-words">
              {headerSubline}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDiscard}
          aria-label="Discard draft"
          className="w-11 h-11 rounded-full border-2 border-[#DCE6F8] dark:border-[#243558] text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] flex items-center justify-center shrink-0 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Block 1: "You said" (raw, collapsed by default) */}
      <div
        data-testid="dot-you-said-block"
        className="companion-subcard overflow-hidden"
      >
        <button
          type="button"
          data-testid="dot-you-said-toggle"
          aria-expanded={showYouSaid}
          onClick={() => setShowYouSaid((v) => !v)}
          className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-[#EFF6FF]/60 dark:hover:bg-[#1E325C]/60 transition"
        >
          <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            You said
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD]">
            <span>{showYouSaid ? 'Hide' : 'Show'}</span>
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${showYouSaid ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>
        {showYouSaid && (
          <p
            data-testid="dot-raw-transcript"
            className="px-3.5 pb-3 pt-0.5 text-xs font-semibold text-slate-600 dark:text-slate-300 break-words leading-relaxed"
          >
            “{rawTranscript}”
          </p>
        )}
      </div>

      {/* Block 2: "Dot's version" (editable, with one-tap edit) */}
      <div
        data-testid="dot-version-block"
        className="rounded-2xl border-2 border-[#93C5FD] dark:border-[#3B82F6]/45 bg-[#EFF6FF]/75 dark:bg-[#1E325C]/55 p-3.5 space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] dark:text-[#93C5FD]">
            Grow AI&apos;s version
          </span>
          <button
            type="button"
            data-testid="dot-version-edit-btn"
            onClick={() => setIsEditingCleaned((v) => !v)}
            className="min-h-[44px] px-3 rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-white dark:bg-[#131D33] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center gap-1.5 hover:bg-[#F8FAFF] dark:hover:bg-[#192642] transition"
          >
            {isEditingCleaned ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Done</span>
              </>
            ) : (
              <>
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Edit</span>
              </>
            )}
          </button>
        </div>

        {isEditingCleaned ? (
          <textarea
            ref={cleanedInputRef}
            data-testid="dot-version-input"
            rows={2}
            maxLength={500}
            value={cleanedTranscript}
            onChange={(e) => onUpdateCleanedTranscript(e.target.value)}
            aria-label="Edit Grow AI's cleaned version"
            className="companion-input w-full px-3 py-2 text-sm font-bold"
          />
        ) : (
          <p
            data-testid="dot-cleaned-text"
            onClick={() => setIsEditingCleaned(true)}
            className="text-base font-black text-slate-900 dark:text-slate-100 leading-snug break-words cursor-pointer"
          >
            {cleanedTranscript}
          </p>
        )}
      </div>

      {/* Optional Clarification Prompt (ONLY when truly ambiguous) */}
      {hasQuestion && (
        <div
          data-testid="dot-clarification-box"
          className="rounded-2xl border-2 border-[#FDBA74] dark:border-[#7C2D12] bg-[#FFF7ED] dark:bg-[#29170F] p-3.5 space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <HelpCircle className="w-4 h-4 text-[#C2410C] dark:text-[#FDBA74] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="text-[11px] font-black uppercase tracking-wider text-[#C2410C] dark:text-[#FDBA74]">
                Quick check from Grow AI
              </p>
              <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">{clarificationQuestion}</p>
            </div>
          </div>
          {Array.isArray(suggestedOptions) && suggestedOptions.length > 0 && onApplyClarificationOption && (
            <div className="flex flex-wrap gap-2">
              {suggestedOptions.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onApplyClarificationOption(opt)}
                  className="min-h-[44px] px-3.5 rounded-xl border-2 border-[#FDBA74] dark:border-[#7C2D12] bg-white dark:bg-[#192642] text-xs font-black text-[#C2410C] dark:text-[#FDBA74] hover:bg-[#FFEDD5] dark:hover:bg-[#3A2014] transition"
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          {missingTimeItem && onApplyClarificationOption && (
            <div className="space-y-2 pt-0.5" data-testid="dot-missing-time-actions">
              <div className="flex flex-wrap gap-2">
                {['In 15 min', 'In 1 hour', 'Today 5:00 PM', 'Tomorrow 9:00 AM'].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => onApplyClarificationOption(opt)}
                    className="min-h-[44px] px-3 rounded-xl border-2 border-[#FDBA74] dark:border-[#7C2D12] bg-white dark:bg-[#192642] text-xs font-black text-[#C2410C] dark:text-[#FDBA74] hover:bg-[#FFEDD5] dark:hover:bg-[#3A2014] transition"
                  >
                    {opt}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowCustomTimeInput((v) => !v)}
                  className="min-h-[44px] px-3 rounded-xl border-2 border-[#FDBA74] dark:border-[#7C2D12] bg-white dark:bg-[#192642] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#EFF6FF] dark:hover:bg-[#1E325C] transition"
                >
                  Pick exact time...
                </button>
                <button
                  type="button"
                  data-testid="dot-keep-anytime-today"
                  onClick={() => onApplyClarificationOption('Keep anytime today')}
                  className="min-h-[44px] px-3 rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-[#EFF6FF] dark:bg-[#1E325C] text-xs font-black text-[#1E3A8A] dark:text-[#BFDBFE] hover:bg-[#DBEAFE] dark:hover:bg-[#253D6E] transition"
                >
                  Keep anytime today
                </button>
              </div>
              {showCustomTimeInput && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="datetime-local"
                    aria-label="Pick exact reminder date and time"
                    value={toDateTimeLocalValue(missingTimeItem.dueAtMs)}
                    onChange={(e) => {
                      const ms = new Date(e.target.value).getTime();
                      if (Number.isFinite(ms)) {
                        onApplyClarificationOption(`exact:${ms}`);
                      }
                    }}
                    className="companion-input min-h-[44px] px-3 py-2 text-xs font-bold"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="space-y-2.5">
        {items.map((item) => {
          const isEditing = editingId === item.tempId;
          const todayMode: TodayMode =
            item.todayMode ?? (item.destination === 'today' ? 'anytime' : 'anytime');
          const effLeads =
            Array.isArray(item.leadTimesDays) && item.leadTimesDays.length > 0
              ? item.leadTimesDays
              : [item.leadDaysBefore ?? 5, 2, 0];

          return (
            <div
              key={item.tempId}
              className={`rounded-2xl border-2 p-3.5 transition-colors ${
                item.selected
                  ? 'border-[#93C5FD] dark:border-[#3B82F6]/45 bg-[#F8FAFF] dark:bg-[#192642]'
                  : 'border-[#E2E8F0] dark:border-[#243558] bg-[#F8FAFC] dark:bg-[#131D33] opacity-65'
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onToggleSelect(item.tempId)}
                      aria-label={`Select ${item.title}`}
                      className={`mt-0.5 w-8 h-8 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                        item.selected
                          ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                          : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]/50 text-transparent'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 break-words">
                      {item.title}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-lg bg-[#DBEAFE] dark:bg-[#1E325C] px-2 py-0.5 text-[11px] font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                        {DESTINATION_LABELS[item.destination]}
                        {item.destination === 'brain_dump' && item.brainDumpCategory
                          ? ` · ${
                              BRAIN_DUMP_CARDS.find((c) => c.id === item.brainDumpCategory)
                                ?.shortLabel ?? 'Unsorted'
                            }`
                          : ''}
                      </span>

                      {item.classification && (
                        <span
                          data-testid={`dot-item-kind-${item.tempId}`}
                          className="rounded-lg bg-[#EEF2FF] dark:bg-[#1E2B4D] border border-[#C7D2FE] dark:border-[#374878] px-2 py-0.5 text-[11px] font-black text-[#4338CA] dark:text-[#A5B4FC]"
                        >
                          {CLASSIFICATION_LABELS[item.classification]}
                        </span>
                      )}

                      {item.destination === 'routines' ? (
                        <span className="rounded-lg bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                          Daily at {formatTimeOfDay12h(item.routineTimeOfDay || '08:00')} · every{' '}
                          {item.routineIntervalMinutes ?? 15} min
                        </span>
                      ) : (
                        <span className="rounded-lg bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
                          {TYPE_LABELS[item.itemType]}
                          {item.itemType === 'counted' && item.targetCount
                            ? ` (0/${item.targetCount})`
                            : ''}
                          {item.itemType === 'plan_ahead' ? ` (${formatLeadList(item)})` : ''}
                          {item.itemType === 'repeating' && item.recurrence !== 'none'
                            ? ` (${item.recurrence})`
                            : ''}
                        </span>
                      )}

                      {item.destination === 'today' && todayMode === 'before_time' && (
                        <span
                          data-testid={`dot-item-exact-time-${item.tempId}`}
                          className="rounded-lg bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[11px] font-bold text-[#1D4ED8] dark:text-[#93C5FD]"
                        >
                          {item.triggerMode === 'advance' &&
                          typeof item.triggerAtMs === 'number' &&
                          item.triggerAtMs < item.dueAtMs
                            ? `Alert ${formatExactTime(item.triggerAtMs)} · before ${formatClockTime(item.dueAtMs)}`
                            : formatExactTime(item.dueAtMs)}
                          {/\bevery\b/i.test(rawTranscript) && item.repeatFrequencyMinutes
                            ? ` · every ${item.repeatFrequencyMinutes}m`
                            : ''}
                        </span>
                      )}

                      {item.destination === 'today' && todayMode === 'anytime' && (
                        <span className="rounded-lg bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                          {item.needsTimeClarification
                            ? 'Time needed · or keep anytime today'
                            : 'Anytime today · nudges 8a, 2p, 7p'}
                        </span>
                      )}

                      {item.destination !== 'brain_dump' &&
                        item.destination !== 'today' &&
                        item.destination !== 'routines' && (
                          <span className="rounded-lg bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            {MODE_LABELS[item.reminderMode]} ·{' '}
                            {item.hasExplicitDateTime === false
                              ? 'No fixed date'
                              : formatExactTime(item.dueAtMs)}
                          </span>
                        )}

                      {item.isVital && (
                        <span className="rounded-lg bg-[#FFEDD5] dark:bg-[#29170F] border border-transparent dark:border-[#7C2D12] px-2 py-0.5 text-[11px] font-black text-[#C2410C] dark:text-[#FDBA74]">
                          Vital
                        </span>
                      )}
                    </div>
                    {item.uncertainReason && (
                      <p className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-[#FFF7ED] dark:bg-[#29170F] border border-[#FDBA74] dark:border-[#7C2D12] px-2 py-0.5 text-[11px] font-extrabold text-[#C2410C] dark:text-[#FDBA74]">
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Needs confirmation: {item.uncertainReason}</span>
                      </p>
                    )}
                    {item.notes && (
                      <p className="mt-1 text-xs font-bold text-[#1D4ED8] dark:text-[#93C5FD]">{item.notes}</p>
                    )}
                    {item.explanation &&
                      !/^(?:Before |Anytime today|This week|This month|Brain Dump)/i.test(
                        item.explanation.trim()
                      ) && (
                        <p className="mt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {item.explanation}
                        </p>
                      )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingId(isEditing ? null : item.tempId)}
                    className="min-h-[44px] px-3 rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-white dark:bg-[#131D33] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center gap-1 hover:bg-[#EFF6FF] dark:hover:bg-[#1E325C] transition"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {isEditing ? 'Hide' : 'Change'}
                  </button>
                  {onRemoveItem && items.length > 1 && (
                    <button
                      type="button"
                      data-testid={`dot-remove-item-${item.tempId}`}
                      aria-label={`Remove ${item.title}`}
                      onClick={() => {
                        playUiSound('delete');
                        onRemoveItem(item.tempId);
                      }}
                      className="min-h-[44px] min-w-[44px] rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-white dark:bg-[#131D33] text-slate-500 dark:text-slate-400 hover:text-[#C2410C] dark:hover:text-[#FDBA74] flex items-center justify-center transition"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {isEditing && (
                <div className="mt-3 pt-3 border-t border-[#DCE6F8] dark:border-[#2A3E66] space-y-3">
                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                      Title
                    </label>
                    <input
                      type="text"
                      value={item.title}
                      maxLength={200}
                      onChange={(e) => onUpdateItem(item.tempId, { title: e.target.value })}
                      className="companion-input w-full px-3 py-2 text-sm font-bold"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                      Destination
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      {(['today', 'week', 'month', 'routines', 'brain_dump'] as DotDestination[]).map(
                        (dest) => (
                          <button
                            key={dest}
                            type="button"
                            onClick={() =>
                              onUpdateItem(item.tempId, {
                                destination: dest,
                                classification:
                                  dest === 'routines'
                                    ? 'routine'
                                    : item.classification === 'routine'
                                    ? 'task'
                                    : item.classification,
                                brainDumpCategory:
                                  dest === 'brain_dump'
                                    ? item.brainDumpCategory ?? 'unsorted'
                                    : undefined,
                                todayMode:
                                  dest === 'today' ? item.todayMode ?? 'anytime' : undefined,
                                routineTimeOfDay:
                                  dest === 'routines' ? item.routineTimeOfDay ?? '08:00' : undefined,
                                routineIntervalMinutes:
                                  dest === 'routines' ? item.routineIntervalMinutes ?? 15 : undefined,
                              })
                            }
                            className={`min-h-[44px] rounded-xl border-2 text-xs font-extrabold transition ${
                              item.destination === dest
                                ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                                : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                            }`}
                          >
                            {DESTINATION_LABELS[dest]}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                      Item classification
                    </label>
                    <select
                      value={item.classification ?? 'task'}
                      onChange={(e) =>
                        onUpdateItem(item.tempId, {
                          classification: e.target.value as ClassificationKind,
                        })
                      }
                      className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                    >
                      {(Object.keys(CLASSIFICATION_LABELS) as ClassificationKind[]).map((kind) => (
                        <option key={kind} value={kind}>
                          {CLASSIFICATION_LABELS[kind]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {item.destination === 'brain_dump' && (
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                        Brain Dump Category
                      </label>
                      <select
                        value={item.brainDumpCategory ?? 'unsorted'}
                        onChange={(e) =>
                          onUpdateItem(item.tempId, {
                            brainDumpCategory: e.target.value as BrainDumpCategory,
                          })
                        }
                        className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                      >
                        <option value="unsorted">Unsorted</option>
                        {BRAIN_DUMP_CARDS.map((card) => (
                          <option key={card.id} value={card.id}>
                            {card.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {item.destination === 'routines' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3">
                      <div>
                        <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                          Daily time
                        </label>
                        <input
                          type="time"
                          value={item.routineTimeOfDay ?? '08:00'}
                          onChange={(e) =>
                            onUpdateItem(item.tempId, {
                              routineTimeOfDay: e.target.value || '08:00',
                            })
                          }
                          className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                          Repeat check-in interval (min)
                        </label>
                        <select
                          value={item.routineIntervalMinutes ?? 15}
                          onChange={(e) =>
                            onUpdateItem(item.tempId, {
                              routineIntervalMinutes: Number(e.target.value) || 15,
                            })
                          }
                          className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                        >
                          <option value={5}>Every 5 minutes</option>
                          <option value={10}>Every 10 minutes</option>
                          <option value={15}>Every 15 minutes</option>
                          <option value={30}>Every 30 minutes</option>
                          <option value={60}>Every 1 hour</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {item.destination === 'today' && (
                    <div className="space-y-2.5">
                      <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Today mode
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          data-testid={`dot-today-mode-anytime-${item.tempId}`}
                          onClick={() =>
                            onUpdateItem(item.tempId, {
                              todayMode: 'anytime',
                              reminderMode: 'daily_until_done',
                            })
                          }
                          className={`min-h-[44px] rounded-xl border-2 text-xs font-extrabold px-3 transition ${
                            todayMode === 'anytime'
                              ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                              : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                          }`}
                        >
                          Anytime today
                        </button>
                        <button
                          type="button"
                          data-testid={`dot-today-mode-before-${item.tempId}`}
                          onClick={() =>
                            onUpdateItem(item.tempId, {
                              todayMode: 'before_time',
                              repeatFrequencyMinutes: item.repeatFrequencyMinutes ?? 30,
                              reminderMode: 'keep_nudging',
                            })
                          }
                          className={`min-h-[44px] rounded-xl border-2 text-xs font-extrabold px-3 transition ${
                            todayMode === 'before_time'
                              ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                              : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                          }`}
                        >
                          Before a time
                        </button>
                      </div>

                      {todayMode === 'anytime' ? (
                        <p className="rounded-xl bg-[#EFF6FF] dark:bg-[#1E325C]/60 border border-[#DCE6F8] dark:border-[#2A3E66] px-3 py-2 text-[11px] font-bold text-[#1E3A8A] dark:text-[#BFDBFE]">
                          No clock time · Gently nudges at 8 AM, 2 PM, and 7 PM until Done. Never
                          marks overdue before midnight.
                        </p>
                      ) : (
                        <div className="space-y-2 rounded-xl bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3">
                          <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Reminder frequency until deadline
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {FREQ_PRESETS.map((preset) => {
                              const active = (item.repeatFrequencyMinutes ?? 30) === preset.minutes;
                              return (
                                <button
                                  key={preset.minutes}
                                  type="button"
                                  onClick={() =>
                                    onUpdateItem(item.tempId, {
                                      repeatFrequencyMinutes: preset.minutes,
                                    })
                                  }
                                  className={`min-h-[44px] px-3 rounded-xl border-2 text-xs font-extrabold transition ${
                                    active
                                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                                      : 'bg-[#F8FAFF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                            <label className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-[#F8FAFF] dark:bg-[#192642] px-2.5 text-xs font-extrabold text-slate-900 dark:text-slate-100">
                              <span>Custom min</span>
                              <input
                                type="number"
                                min={1}
                                max={1440}
                                value={item.repeatFrequencyMinutes ?? 30}
                                onChange={(e) => {
                                  const mins = Math.max(
                                    1,
                                    Math.min(1440, Number(e.target.value) || 30)
                                  );
                                  onUpdateItem(item.tempId, { repeatFrequencyMinutes: mins });
                                }}
                                aria-label="Custom reminder frequency in minutes"
                                className="w-14 bg-white dark:bg-[#131D33] rounded-lg border border-[#DCE6F8] dark:border-[#2A3E66] px-2 py-1 text-xs font-black text-center text-[#1D4ED8] dark:text-[#93C5FD]"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {item.destination !== 'brain_dump' && item.destination !== 'routines' && (
                    <>
                      <div>
                        <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                          Item Type
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {(['one_off', 'repeating', 'counted', 'plan_ahead'] as ItemType[]).map(
                            (tp) => (
                              <button
                                key={tp}
                                type="button"
                                onClick={() =>
                                  onUpdateItem(item.tempId, {
                                    itemType: tp,
                                    targetCount:
                                      tp === 'counted' ? item.targetCount ?? 2 : undefined,
                                    leadDaysBefore:
                                      tp === 'plan_ahead' ? item.leadDaysBefore ?? 5 : undefined,
                                    leadTimesDays:
                                      tp === 'plan_ahead'
                                        ? item.leadTimesDays ?? [5, 2, 0]
                                        : undefined,
                                    recurrence:
                                      tp === 'repeating' && item.recurrence === 'none'
                                        ? item.destination === 'month'
                                          ? 'monthly'
                                          : item.destination === 'week'
                                          ? 'weekly'
                                          : 'daily'
                                        : item.recurrence,
                                  })
                                }
                                className={`min-h-[44px] rounded-xl border-2 text-xs font-extrabold transition ${
                                  item.itemType === tp
                                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                                    : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                                }`}
                              >
                                {TYPE_LABELS[tp]}
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {item.itemType === 'plan_ahead' && (
                        <div className="rounded-xl bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-3 space-y-2">
                          <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Advance reminder days (choose any)
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {LEAD_DAY_PRESETS.map((preset) => {
                              const active = effLeads.includes(preset.day);
                              return (
                                <button
                                  key={preset.day}
                                  type="button"
                                  onClick={() => {
                                    const next = active
                                      ? effLeads.filter((d) => d !== preset.day)
                                      : [...effLeads, preset.day];
                                    const sanitized =
                                      next.length > 0
                                        ? Array.from(new Set(next)).sort((a, b) => b - a)
                                        : [0];
                                    onUpdateItem(item.tempId, {
                                      leadTimesDays: sanitized,
                                      leadDaysBefore: Math.max(...sanitized, 1),
                                    });
                                  }}
                                  className={`min-h-[44px] px-3 rounded-xl border-2 text-xs font-extrabold transition ${
                                    active
                                      ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                                      : 'bg-[#F8FAFF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1E3A8A] dark:text-[#93C5FD]'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="number"
                              min={0}
                              max={90}
                              placeholder="Custom days"
                              value={customLeadInput}
                              onChange={(e) => setCustomLeadInput(e.target.value)}
                              aria-label="Custom advance reminder days"
                              className="companion-input w-28 min-h-[44px] px-3 py-1.5 text-xs font-bold"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const parsed = parseInt(customLeadInput, 10);
                                if (!Number.isFinite(parsed) || parsed < 0 || parsed > 90) return;
                                const next = Array.from(new Set([...effLeads, parsed])).sort(
                                  (a, b) => b - a
                                );
                                onUpdateItem(item.tempId, {
                                  leadTimesDays: next,
                                  leadDaysBefore: Math.max(...next, 1),
                                });
                                setCustomLeadInput('');
                              }}
                              className="min-h-[44px] px-3 rounded-xl border-2 border-[#DCE6F8] dark:border-[#2A3E66] bg-[#EFF6FF] dark:bg-[#1E325C] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]"
                            >
                              Add day
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {item.itemType === 'counted' && (
                          <div>
                            <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                              Target count
                            </label>
                            <input
                              type="number"
                              min={2}
                              max={200}
                              value={item.targetCount ?? 2}
                              onChange={(e) =>
                                onUpdateItem(item.tempId, {
                                  targetCount: Math.max(2, Math.min(200, Number(e.target.value) || 2)),
                                })
                              }
                              className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                            />
                          </div>
                        )}

                        {(item.itemType === 'repeating' || item.itemType === 'plan_ahead') && (
                          <div>
                            <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                              Repeat cycle
                            </label>
                            <select
                              value={item.recurrence}
                              onChange={(e) =>
                                onUpdateItem(item.tempId, {
                                  recurrence: e.target.value as RecurrenceCycle,
                                })
                              }
                              className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                            >
                              <option value="none">One-time plan</option>
                              <option value="daily">Daily</option>
                              <option value="weekly">Weekly</option>
                              <option value="monthly">Monthly</option>
                            </select>
                          </div>
                        )}

                        {!(item.destination === 'today' && todayMode === 'anytime') && (
                          <div>
                            <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                              {item.destination === 'today' && todayMode === 'before_time'
                                ? 'Before deadline time'
                                : 'First reminder time'}
                            </label>
                            <input
                              type="datetime-local"
                              value={toDateTimeLocalValue(item.dueAtMs)}
                              onChange={(e) => {
                                const ms = new Date(e.target.value).getTime();
                                if (Number.isFinite(ms)) {
                                  onUpdateItem(item.tempId, {
                                    dueAtMs: ms,
                                    dueAtIso: new Date(ms).toISOString(),
                                  });
                                }
                              }}
                              className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-end">
                        <div className="flex-1">
                          <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                            Notes / amount
                          </label>
                          <input
                            type="text"
                            maxLength={240}
                            placeholder="Optional e.g. 5,000 naira"
                            value={item.notes ?? ''}
                            onChange={(e) =>
                              onUpdateItem(item.tempId, {
                                notes: e.target.value || undefined,
                              })
                            }
                            className="companion-input w-full min-h-[44px] px-3 py-2 text-xs font-bold"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateItem(item.tempId, { isVital: !item.isVital })
                          }
                          className={`min-h-[44px] px-3 rounded-xl border-2 text-xs font-black transition ${
                            item.isVital
                              ? 'bg-[#FFEDD5] dark:bg-[#29170F] border-[#FDBA74] dark:border-[#7C2D12] text-[#C2410C] dark:text-[#FDBA74]'
                              : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#2A3E66] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {item.isVital ? 'Vital priority ON' : 'Mark Vital'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {onAddItem && (
          <button
            type="button"
            data-testid="dot-add-another-item"
            onClick={() => {
              playUiSound('tap');
              onAddItem();
            }}
            className="w-full min-h-[44px] rounded-2xl border-2 border-dashed border-[#93C5FD] dark:border-[#3B82F6]/50 bg-[#F8FAFF] dark:bg-[#192642]/60 hover:bg-[#EFF6FF] dark:hover:bg-[#1E325C] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center justify-center gap-1.5 transition"
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} aria-hidden="true" />
            <span>Add another item</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2.5 pt-1">
        <button
          type="button"
          disabled={selectedCount === 0 || isBusy}
          onClick={() => {
            primeDotAudioPlayer();
            playUiSound('primary');
            onSaveSelected();
          }}
          data-testid="dot-confirm-save"
          className="chunky-btn chunky-btn-primary flex-1 min-h-[46px] px-4 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <Check className="w-4 h-4" />
          {selectedCount > 1 ? `Save ${selectedCount} items` : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => {
            playUiSound('drawerClose');
            onDiscard();
          }}
          data-testid="dot-confirm-discard"
          className="chunky-btn chunky-btn-soft min-h-[46px] px-4 text-sm font-extrabold text-slate-700 dark:text-slate-200"
        >
          Discard
        </button>
      </div>
    </section>
  );
}
