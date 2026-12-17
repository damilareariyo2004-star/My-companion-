import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Camera,
  Check,
  Clock,
  Compass,
  Flame,
  HeartHandshake,
  HelpCircle,
  ImagePlus,
  Lightbulb,
  Loader2,
  Mic,
  PhoneCall,
  Plus,
  Shield,
  Sparkles,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  BrainDumpCategory,
  BrainDumpItem,
  DotCandidateItem,
  DotDraftState,
} from '../types/companion';
import { BRAIN_DUMP_CARDS, formatClockTime, isItemSnoozedInFuture } from '../utils/routineEngine';
import { useContinuousRecorder } from '../hooks/useContinuousRecorder';
import { primeDotAudioPlayer } from '../services/dotVoice';
import { DotConfirmCard } from './DotConfirmCard';
import { playSound, playUiSound } from '../services/soundEngine';

interface BrainDumpViewProps {
  weekKey: string;
  items: BrainDumpItem[];
  nowTick: number;
  dotDraft?: DotDraftState | null;
  isSmartCapturing?: boolean;
  onOpenWeek?: () => void;
  onAddItem: (title: string, category: BrainDumpCategory) => void;
  onSmartCapture?: (rawText: string) => Promise<void>;
  onUpdateDotCleanedTranscript?: (nextText: string) => void;
  onApplyDotClarificationOption?: (option: string) => void;
  onToggleDotDraftSelect?: (tempId: string) => void;
  onUpdateDotDraftItem?: (tempId: string, patch: Partial<DotCandidateItem>) => void;
  onRemoveDotDraftItem?: (tempId: string) => void;
  onAddDotDraftItem?: () => void;
  onSaveDotDrafts?: () => void;
  onDiscardDotDrafts?: () => void;
  onToggleDone: (id: string) => void;
  onTogglePriority: (id: string) => void;
  onSnoozeItem: (item: BrainDumpItem) => void;
  onMoveCategory: (id: string, category: BrainDumpCategory) => void;
  onDeleteItem: (id: string) => void;
  onScheduleItem: (id: string, dueAtMs: number) => void;
  onCopyToToday?: (title: string) => void;
  onUploadImage?: (file: File, defaultDest: 'today' | 'brain_dump') => Promise<void> | void;
  onOpenHelp: () => void;
}

function defaultScheduleDatetimeLocal(): string {
  const dt = new Date(Date.now() + 2 * 3_600_000);
  dt.setMinutes(0, 0, 0);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function getCategoryIcon(category: Exclude<BrainDumpCategory, 'unsorted'>) {
  switch (category) {
    case 'top_priority':
      return <Compass className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'top3':
      return <Flame className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'contact':
      return <PhoneCall className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'schedule':
      return <CalendarClock className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'learn':
      return <BookOpen className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'create':
      return <Lightbulb className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'quick':
      return <Zap className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
    case 'self_care':
    default:
      return <HeartHandshake className="w-4 h-4 text-white" strokeWidth={2.3} aria-hidden="true" />;
  }
}

const DotMiniAvatar: React.FC<{ accentHex: string }> = ({ accentHex }) => (
  <svg
    viewBox="0 0 36 36"
    className="w-7 h-7 shrink-0"
    aria-hidden="true"
  >
    <circle cx="18" cy="18" r="15" fill={accentHex} opacity="0.14" />
    <circle cx="18" cy="18" r="10.5" fill={accentHex} />
    <circle cx="14.6" cy="16.4" r="1.4" fill="#FFFFFF" />
    <circle cx="21.4" cy="16.4" r="1.4" fill="#FFFFFF" />
    <path
      d="M14.5 20.5 Q18 23.2 21.5 20.5"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

function sortBrainDumpItems(list: BrainDumpItem[]): BrainDumpItem[] {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (Boolean(a.isPriority) !== Boolean(b.isPriority)) return a.isPriority ? -1 : 1;
    return a.clientCreatedAtMs - b.clientCreatedAtMs;
  });
}

export const BrainDumpView: React.FC<BrainDumpViewProps> = ({
  weekKey,
  items,
  nowTick,
  dotDraft,
  isSmartCapturing = false,
  onOpenWeek,
  onAddItem,
  onSmartCapture,
  onUpdateDotCleanedTranscript,
  onApplyDotClarificationOption,
  onToggleDotDraftSelect,
  onUpdateDotDraftItem,
  onRemoveDotDraftItem,
  onAddDotDraftItem,
  onSaveDotDrafts,
  onDiscardDotDrafts,
  onToggleDone,
  onTogglePriority,
  onSnoozeItem,
  onMoveCategory,
  onDeleteItem,
  onScheduleItem,
  onCopyToToday,
  onUploadImage,
  onOpenHelp,
}) => {
  const [quickCaptureText, setQuickCaptureText] = useState('');
  const [captureCategory, setCaptureCategory] = useState<BrainDumpCategory>('unsorted');
  const [schedulingItemId, setSchedulingItemId] = useState<string | null>(null);
  const [scheduleDatetime, setScheduleDatetime] = useState(defaultScheduleDatetimeLocal);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const recorder = useContinuousRecorder({
    onTranscriptReady: (transcript) => {
      const clean = transcript.trim();
      if (!clean) return;
      if (captureCategory === 'unsorted' && onSmartCapture) {
        void onSmartCapture(clean);
      } else {
        onAddItem(clean.slice(0, 200), captureCategory);
      }
    },
    onEmptyTranscript: () => {
      playUiSound('error');
    },
  });
  const isListening = recorder.status === 'recording';
  const isTranscribing = recorder.status === 'transcribing';

  const weekItems = useMemo(() => items.filter((i) => i.weekKey === weekKey), [items, weekKey]);
  const unsortedItems = useMemo(
    () => sortBrainDumpItems(weekItems.filter((i) => i.category === 'unsorted')),
    [weekItems]
  );

  const handleVoiceToggle = () => {
    if (isListening) {
      primeDotAudioPlayer();
      playUiSound('micStop');
      void recorder.finishRecording();
      return;
    }
    if (isTranscribing) return;
    primeDotAudioPlayer();
    playUiSound('micStart');
    void recorder.startRecording();
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickCaptureText.trim();
    if (!trimmed) {
      playSound('error');
      return;
    }
    onAddItem(trimmed.slice(0, 200), captureCategory);
    setQuickCaptureText('');
    setCaptureCategory('unsorted');
  };

  const handleSmartOrganize = async () => {
    const trimmed = quickCaptureText.trim();
    if (!trimmed || !onSmartCapture) {
      playSound('error');
      return;
    }
    primeDotAudioPlayer();
    playUiSound('primary');
    setQuickCaptureText('');
    await onSmartCapture(trimmed);
  };

  const handleImageSelected = async (file: File | undefined) => {
    if (!file || !onUploadImage) return;
    setUploadError(null);
    try {
      await onUploadImage(file, 'brain_dump');
    } catch (err: unknown) {
      playSound('error');
      setUploadError(err instanceof Error ? err.message : 'Could not read that photo.');
    }
  };

  const handleFocusCaptureForCategory = (cat: BrainDumpCategory) => {
    playSound('pop');
    setCaptureCategory(cat);
    captureInputRef.current?.focus();
    captureInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const renderSwipeableCardItem = (
    item: BrainDumpItem,
    isSchedule: boolean,
    compactMode: boolean
  ) => {
    const snoozedFuture = !item.done && isItemSnoozedInFuture(item.snoozedUntilMs, nowTick);
    const isScheduling = schedulingItemId === item.id;

    return (
      <li key={item.id} className="relative overflow-hidden rounded-[14px]">
        {/* Swipe Action Backdrop */}
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-between px-3.5 rounded-[14px] bg-gradient-to-r from-[#DCFCE7] via-[#F8FAFC] to-[#DBEAFE] dark:from-[#0F291E] dark:via-[#131D33] dark:to-[#1E325C]"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-[#15803D] dark:text-[#86EFAC]">
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            Done
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-[#1D4ED8] dark:text-[#93C5FD]">
            Snooze
            <Clock className="w-3.5 h-3.5" />
          </span>
        </div>

        <motion.div
          drag="x"
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.38}
          onDragEnd={(_, info) => {
            if (info.offset.x > 65) {
              onToggleDone(item.id);
            } else if (info.offset.x < -65) {
              playSound('pop');
              onSnoozeItem(item);
            }
          }}
          data-testid={`brain-dump-item-${item.id}`}
          className={`relative rounded-[14px] border-2 p-2.5 sm:p-3 space-y-1.5 touch-pan-y cursor-grab active:cursor-grabbing transition-colors ${
            item.done
              ? 'bg-[#F0FDF4] dark:bg-[#0F291E] border-[#BBF7D0] dark:border-[#166534]'
              : item.isPriority
              ? 'bg-[#FFFBEB] dark:bg-[#2B210B] border-[#FCD34D] dark:border-[#92400E]'
              : 'bg-white dark:bg-[#192642] border-white/90 dark:border-[#2A3E66] shadow-xs'
          }`}
        >
          {/* Line 1: Checkbox + Title */}
          <div className="flex items-start gap-2">
            <button
              type="button"
              role="checkbox"
              aria-checked={item.done}
              onClick={() => onToggleDone(item.id)}
              className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
            >
              <span
                className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                  item.done
                    ? 'bg-[#15803D] border-[#166534] text-white'
                    : item.isPriority
                    ? 'bg-white dark:bg-[#131D33] border-[#D97706] dark:border-[#F59E0B]'
                    : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]'
                }`}
              >
                {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />}
              </span>
              <span
                className={`text-sm font-black break-words leading-snug ${
                  item.done
                    ? 'line-through text-slate-600 dark:text-slate-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {item.title}
              </span>
            </button>
          </div>

          {/* Badges row when snoozed or scheduled */}
          {(snoozedFuture || (isSchedule && item.linkedReminderId)) && (
            <div className="flex flex-wrap items-center gap-1.5 pl-8">
              {snoozedFuture && item.snoozedUntilMs && (
                <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-[11px] font-black tabular-nums">
                  Snoozed until {formatClockTime(item.snoozedUntilMs)}
                </span>
              )}
              {isSchedule && item.linkedReminderId && (
                <span className="rounded-full bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC] px-2.5 py-0.5 text-[11px] font-black">
                  Reminder set
                </span>
              )}
            </div>
          )}

          {/* Line 2: Priority Star + Snooze + Schedule + Delete */}
          <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100 dark:border-[#243558]">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                aria-pressed={Boolean(item.isPriority)}
                aria-label={
                  item.isPriority
                    ? `Remove priority star from '${item.title}'`
                    : `Star '${item.title}' as priority`
                }
                data-testid={`star-btn-${item.id}`}
                onClick={() => onTogglePriority(item.id)}
                className={`min-h-[44px] min-w-[44px] px-2 rounded-[12px] inline-flex items-center justify-center gap-1 text-[11px] font-black transition ${
                  item.isPriority
                    ? 'bg-[#FEF3C7] dark:bg-[#451A03] text-[#B45309] dark:text-[#FCD34D]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#B45309] dark:hover:text-[#FCD34D] hover:bg-[#FEF3C7]/60 dark:hover:bg-[#451A03]/60'
                }`}
              >
                <Star
                  className="w-4 h-4"
                  strokeWidth={2.2}
                  fill={item.isPriority ? '#F59E0B' : 'none'}
                  aria-hidden="true"
                />
                {!compactMode && <span>{item.isPriority ? 'Starred' : 'Star'}</span>}
              </button>

              {!item.done && (
                <button
                  type="button"
                  aria-label={`Snooze '${item.title}'`}
                  data-testid={`snooze-btn-${item.id}`}
                  onClick={() => {
                    playSound('pop');
                    onSnoozeItem(item);
                  }}
                  className="min-h-[44px] min-w-[44px] px-2 rounded-[12px] inline-flex items-center justify-center gap-1 text-[11px] font-black text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF]/70 dark:hover:bg-[#1E325C] transition"
                >
                  <Clock className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  {!compactMode && <span>Snooze</span>}
                </button>
              )}

              {!item.done && onCopyToToday && (
                <button
                  type="button"
                  data-testid={`do-today-bd-${item.id}`}
                  aria-label={`Do '${item.title}' today`}
                  onClick={() => {
                    playSound('pop');
                    onCopyToToday(item.title);
                  }}
                  className="min-h-[44px] px-2.5 rounded-[12px] bg-[#DBEAFE] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#BFDBFE] dark:hover:bg-[#274074] text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap transition"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                  <span>Do today</span>
                </button>
              )}

              {isSchedule && !item.linkedReminderId && (
                <button
                  type="button"
                  data-testid={`set-time-btn-${item.id}`}
                  aria-label={`Set reminder time for '${item.title}'`}
                  onClick={() => {
                    playSound('pop');
                    setScheduleDatetime(defaultScheduleDatetimeLocal());
                    setSchedulingItemId(isScheduling ? null : item.id);
                  }}
                  className="min-h-[44px] px-2.5 rounded-[12px] bg-[#E0F2FE] dark:bg-[#0C4A6E] text-[#0369A1] dark:text-[#7DD3FC] hover:bg-[#BAE6FD] dark:hover:bg-[#075985] text-[11px] font-black inline-flex items-center gap-1 transition"
                >
                  <CalendarClock className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                  <span>Time</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDeleteItem(item.id)}
              aria-label={`Delete '${item.title}'`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[12px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#243558] shrink-0 transition"
            >
              <Trash2 className="w-4 h-4" strokeWidth={2.2} />
            </button>
          </div>

          {isSchedule && isScheduling && (
            <div className="pt-1.5 flex flex-col gap-2">
              <input
                type="datetime-local"
                value={scheduleDatetime}
                onChange={(e) => setScheduleDatetime(e.target.value)}
                aria-label={`Pick reminder date and time for ${item.title}`}
                className="companion-input w-full min-h-[44px] px-3 text-xs font-black"
              />
              <button
                type="button"
                onClick={() => {
                  const parsed = Date.parse(scheduleDatetime);
                  if (!Number.isNaN(parsed)) {
                    onScheduleItem(item.id, parsed);
                    setSchedulingItemId(null);
                  }
                }}
                className="chunky-btn chunky-btn-primary px-3 text-xs font-black"
              >
                Save reminder
              </button>
            </div>
          )}
        </motion.div>
      </li>
    );
  };

  return (
    <section aria-label="Brain Dump" data-testid="brain-dump-screen" className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
            Smart Capture &amp; Weekly Planner
          </p>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-100">
            Brain Dump
          </h1>
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
            Type, speak, or snap a note — Grow AI extracts multiple items so you can review and save where they belong.
          </p>
          {onOpenWeek && (
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onOpenWeek();
              }}
              data-testid="brain-dump-back-btn"
              className="mt-1.5 min-h-[44px] px-3.5 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] border-2 border-[#DCE6F8] dark:border-[#2A3E66] text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center gap-1.5 hover:bg-[#DBEAFE] dark:hover:bg-[#274074] transition active:translate-y-[2px]"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              <span>Week goals</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onOpenHelp();
          }}
          aria-label="Help for Brain Dump"
          className="chunky-btn chunky-btn-soft min-w-[44px] h-[44px] flex items-center justify-center shrink-0"
        >
          <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Single Quick Capture Box */}
      <form
        onSubmit={handleQuickAdd}
        data-testid="brain-dump-capture-box"
        className="chunky-card p-4 sm:p-5 space-y-3.5 border-[#1D4ED8]/40 dark:border-[#3B82F6]/45"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
            <span>Quick capture</span>
          </p>
          <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-[11px] font-black">
            {captureCategory === 'unsorted'
              ? 'Auto-sort ready'
              : `Into: ${BRAIN_DUMP_CARDS.find((c) => c.id === captureCategory)?.shortLabel}`}
          </span>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <input
            ref={captureInputRef}
            type="text"
            value={quickCaptureText}
            onChange={(e) => setQuickCaptureText(e.target.value)}
            placeholder={
              captureCategory === 'unsorted'
                ? 'Type anything — tasks, ideas, dates, routines, or notes...'
                : BRAIN_DUMP_CARDS.find((c) => c.id === captureCategory)?.placeholder ??
                  'Type or speak anything on your mind...'
            }
            maxLength={1000}
            aria-label="Quick capture for Brain Dump"
            className="companion-input flex-1 min-w-[180px] min-h-[46px] px-3.5 py-2 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleVoiceToggle}
              disabled={isTranscribing}
              data-testid="brain-dump-mic-btn"
              aria-label={isListening ? 'Finish voice capture' : 'Record a voice brain dump'}
              className={`chunky-btn min-w-[44px] px-3 flex items-center justify-center shrink-0 ${
                isListening ? 'chunky-btn-orange' : 'chunky-btn-soft'
              }`}
            >
              {isListening ? (
                <Check className="w-4 h-4 stroke-[3]" />
              ) : (
                <Mic className="w-4 h-4" strokeWidth={2.2} />
              )}
            </button>

            {onUploadImage && (
              <>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleImageSelected(file);
                  }}
                  className="hidden"
                  aria-hidden="true"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleImageSelected(file);
                  }}
                  className="hidden"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  data-testid="brain-dump-camera-btn"
                  onClick={() => {
                    playSound('pop');
                    setUploadError(null);
                    cameraInputRef.current?.click();
                  }}
                  aria-label="Take a photo with camera"
                  className="chunky-btn chunky-btn-soft min-w-[44px] px-3 flex items-center justify-center shrink-0"
                >
                  <Camera className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-testid="brain-dump-upload-photo-btn"
                  onClick={() => {
                    playSound('pop');
                    setUploadError(null);
                    imageInputRef.current?.click();
                  }}
                  aria-label="Upload photo of handwritten notes"
                  className="chunky-btn chunky-btn-soft min-w-[44px] px-3 flex items-center justify-center shrink-0"
                >
                  <ImagePlus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                </button>
              </>
            )}

            {onSmartCapture && captureCategory === 'unsorted' && (
              <button
                type="button"
                disabled={!quickCaptureText.trim() || isSmartCapturing}
                data-testid="brain-dump-smart-sort-btn"
                onClick={() => void handleSmartOrganize()}
                className="chunky-btn chunky-btn-primary px-3.5 text-xs font-black inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
                <span>{isSmartCapturing ? 'Sorting...' : 'Sort with Grow AI'}</span>
              </button>
            )}

            <button
              type="submit"
              disabled={!quickCaptureText.trim()}
              className={`chunky-btn px-3.5 text-xs font-black shrink-0 ${
                captureCategory !== 'unsorted' || !onSmartCapture
                  ? 'chunky-btn-primary'
                  : 'chunky-btn-soft'
              }`}
            >
              Add
            </button>
          </div>
        </div>

        {/* Continuous Voice Recording Status inside Brain Dump */}
        {isListening && (
          <div
            data-testid="brain-dump-recording-bar"
            className="rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#93C5FD] dark:border-[#3B82F6]/45 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#C2410C] animate-pulse" />
                <span className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                  Listening continuously...
                </span>
                <span className="text-xs font-black text-[#C2410C] dark:text-[#FDBA74] tabular-nums">
                  {recorder.elapsedFormatted}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#1D4ED8] dark:text-[#93C5FD]">
                {recorder.wakeLockActive && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white dark:bg-[#131D33] px-2 py-0.5">
                    <Shield className="w-3 h-3" aria-hidden="true" />
                    Awake
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('delete');
                    recorder.cancelRecording();
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] text-xs font-black text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  data-testid="brain-dump-mic-done-btn"
                  onClick={() => {
                    primeDotAudioPlayer();
                    playUiSound('micStop');
                    void recorder.finishRecording();
                  }}
                  className="min-h-[36px] px-3 rounded-xl bg-[#15803D] text-white text-xs font-black inline-flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                  <span>Done</span>
                </button>
              </div>
            </div>
            {recorder.liveTranscript && (
              <p className="rounded-xl bg-white dark:bg-[#131D33] px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                “{recorder.liveTranscript}”
              </p>
            )}
          </div>
        )}

        {(isTranscribing || isSmartCapturing) && !isListening && (
          <div className="rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#2A3E66] px-3.5 py-2.5 flex items-center gap-2 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>
              {isTranscribing
                ? 'Transcribing your voice note...'
                : 'Grow AI is reading and classifying your items...'}
            </span>
          </div>
        )}

        {recorder.recorderError && (
          <p role="status" className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74]">
            {recorder.recorderError}
          </p>
        )}

        {uploadError && (
          <p role="status" className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74]">
            {uploadError}
          </p>
        )}

        {/* Category Target Chips */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              setCaptureCategory('unsorted');
            }}
            className={`min-h-[44px] rounded-[14px] px-3 text-xs font-black border-2 transition ${
              captureCategory === 'unsorted'
                ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
            }`}
          >
            Unsorted
          </button>
          {BRAIN_DUMP_CARDS.map((card) => {
            const count = weekItems.filter((i) => i.category === card.id).length;
            const atLimit = card.maxItems !== undefined && count >= card.maxItems;
            const selected = captureCategory === card.id;
            return (
              <button
                key={card.id}
                type="button"
                disabled={atLimit}
                onClick={() => {
                  playSound('pop');
                  setCaptureCategory(card.id);
                }}
                style={
                  selected
                    ? { backgroundColor: card.accentHex, borderColor: card.accentHex, color: '#FFFFFF' }
                    : undefined
                }
                className={`min-h-[44px] rounded-[14px] px-3 text-xs font-black border-2 transition disabled:opacity-40 ${
                  selected
                    ? ''
                    : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                }`}
              >
                {card.shortLabel}
              </button>
            );
          })}
        </div>
      </form>

      {/* Review Before Saving (when triggered from Brain Dump text/voice/photo) */}
      {dotDraft &&
        dotDraft.targetContext === 'brain_dump' &&
        dotDraft.items.length > 0 &&
        onUpdateDotCleanedTranscript &&
        onToggleDotDraftSelect &&
        onUpdateDotDraftItem &&
        onSaveDotDrafts &&
        onDiscardDotDrafts && (
          <DotConfirmCard
            draft={dotDraft}
            isBusy={isSmartCapturing}
            onUpdateCleanedTranscript={onUpdateDotCleanedTranscript}
            onApplyClarificationOption={onApplyDotClarificationOption}
            onToggleSelect={onToggleDotDraftSelect}
            onUpdateItem={onUpdateDotDraftItem}
            onRemoveItem={onRemoveDotDraftItem}
            onAddItem={onAddDotDraftItem}
            onSaveSelected={onSaveDotDrafts}
            onDiscard={onDiscardDotDrafts}
          />
        )}

      {/* Unsorted Inbox with Swipe + Move Chips */}
      {unsortedItems.length > 0 && (
        <div
          data-testid="brain-dump-unsorted"
          className="chunky-card p-4 sm:p-5 space-y-3 border-[#93C5FD] dark:border-[#3B82F6]/50"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">Unsorted</h2>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Swipe right to finish, left to snooze, or tap a card chip to sort.
              </p>
            </div>
            <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black tabular-nums">
              {unsortedItems.length}
            </span>
          </div>

          <ul className="space-y-3">
            {unsortedItems.map((item) => (
              <li key={item.id} className="space-y-2">
                <ul className="list-none">
                  {renderSwipeableCardItem(item, false, false)}
                </ul>
                <div className="flex flex-wrap gap-1.5 pl-1">
                  {BRAIN_DUMP_CARDS.map((card) => {
                    const count = weekItems.filter((i) => i.category === card.id).length;
                    const disabled = card.maxItems !== undefined && count >= card.maxItems;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          playSound('pop');
                          onMoveCategory(item.id, card.id);
                        }}
                        className="min-h-[44px] rounded-[14px] bg-white dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#2A3E66] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] px-3 text-xs font-extrabold text-slate-700 dark:text-slate-200 transition disabled:opacity-40"
                      >
                        → {card.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 2-Column Grid of 8 Colored Category Cards */}
      <div
        data-testid="brain-dump-cards-grid"
        className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 items-start"
      >
        {BRAIN_DUMP_CARDS.map((card) => {
          const cardItems = sortBrainDumpItems(
            weekItems.filter((i) => i.category === card.id)
          );
          const atLimit = card.maxItems !== undefined && cardItems.length >= card.maxItems;
          const isSchedule = card.id === 'schedule';

          return (
            <div
              key={card.id}
              data-testid={`brain-dump-card-${card.id}`}
              style={
                {
                  '--card-bg-light': card.softBgHex,
                  '--card-border-light': card.borderHex,
                  '--card-accent': card.accentHex,
                } as React.CSSProperties
              }
              className="brain-dump-category-card rounded-[18px] border-2 p-3.5 sm:p-4 space-y-3 flex flex-col justify-between transition-colors"
            >
              {/* Card Header: Icon + Title + Count Badge + Add Focus Button */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    style={{ backgroundColor: card.accentHex }}
                    className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 shadow-xs"
                  >
                    {getCategoryIcon(card.id)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <span
                      data-testid={`brain-dump-count-${card.id}`}
                      className="rounded-full bg-white/90 dark:bg-white/15 px-2.5 py-0.5 text-xs font-black tabular-nums border border-white dark:border-white/20 text-[var(--card-accent)] dark:text-white"
                    >
                      {card.maxItems !== undefined
                        ? `${cardItems.length}/${card.maxItems}`
                        : cardItems.length}
                    </span>
                    {!atLimit && (
                      <button
                        type="button"
                        onClick={() => handleFocusCaptureForCategory(card.id)}
                        aria-label={`Add note to ${card.title}`}
                        className="min-h-[44px] min-w-[44px] -my-2 -mr-1.5 rounded-[12px] flex items-center justify-center text-[var(--card-accent)] dark:text-slate-100 hover:bg-white/70 dark:hover:bg-white/15 transition"
                      >
                        <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 leading-snug">
                    {card.title}
                  </h2>
                </div>
              </div>

              {/* Items List OR Dot Empty-State Line */}
              {cardItems.length === 0 ? (
                <div
                  data-testid={`brain-dump-empty-${card.id}`}
                  className="rounded-[14px] bg-white/80 dark:bg-[#131D33]/85 border border-white dark:border-[#243558] px-3 py-2.5 flex items-start gap-2.5"
                >
                  <DotMiniAvatar accentHex={card.accentHex} />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300 leading-snug">
                    {card.dotEmptyLine}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {cardItems.map((item) => renderSwipeableCardItem(item, isSchedule, true))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
