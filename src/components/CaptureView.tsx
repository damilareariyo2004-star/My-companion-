import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  Calendar,
  CalendarDays,
  Camera,
  Check,
  Clock,
  HelpCircle,
  Keyboard,
  Layers,
  MessageSquare,
  Mic,
  Moon,
  Send,
  Shield,
  Sparkles,
  Square,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BrainDumpCategory,
  DotCandidateItem,
  DotDraftState,
  ReminderItem,
  RoutineItem,
  RoutineLogItem,
} from '../types/companion';
import { formatExactTime } from '../utils/captureParser';
import {
  BRAIN_DUMP_CARDS,
  computeRoutineStats,
  formatClockTime,
  getDailyWarmLine,
  getHomeHeroGreeting,
  getNextUpEntry,
  getWeekStreakDots,
  isSundayMs,
} from '../utils/routineEngine';
import { useContinuousRecorder } from '../hooks/useContinuousRecorder';
import { CompanionMascot, MascotAvatar, type MascotMood } from './CompanionMascot';
import { DotConfirmCard } from './DotConfirmCard';
import { ProgressRing } from './ProgressRing';
import type { SnoozeTarget } from './SnoozeModal';
import { playSound, playUiSound } from '../services/soundEngine';
import { primeDotAudioPlayer } from '../services/dotVoice';

interface CaptureViewProps {
  isOnline: boolean;
  isParsingOnline: boolean;
  displayName?: string | null;
  completedTodayCount: number;
  totalTodayCount: number;
  remainingTodayCount: number;
  weekProgress: { done: number; total: number };
  monthProgress: { done: number; total: number };
  lastCaptured: ReminderItem | null;
  dotDraft: DotDraftState | null;
  recentReminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  nowTick: number;
  mascotMood: MascotMood;
  streakPulseToken: number;
  micTriggerToken: number;
  pendingMicStart?: boolean;
  onConsumeMicStart?: () => void;
  sundayRestEnabled?: boolean;
  onCaptureSubmit: (rawText: string) => Promise<void>;
  onUpdateDotCleanedTranscript: (nextText: string) => void;
  onApplyDotClarificationOption: (option: string) => void;
  onToggleDotDraftSelect: (tempId: string) => void;
  onUpdateDotDraftItem: (tempId: string, patch: Partial<DotCandidateItem>) => void;
  onRemoveDotDraftItem?: (tempId: string) => void;
  onAddDotDraftItem?: () => void;
  onSaveDotDrafts: () => void;
  onDiscardDotDrafts: () => void;
  onShiftTime: (id: string, deltaMinutes: number) => void;
  onSetDueAt: (id: string, newMs: number) => void;
  onToggleVital: (id: string) => void;
  onToggleReminderDone: (id: string) => void;
  onRespondRoutineDone: (routine: RoutineItem) => void;
  onOpenSnooze: (target: SnoozeTarget) => void;
  onDeleteReminder: (id: string) => void;
  onOpenToday: () => void;
  onOpenWeekView: () => void;
  onOpenMonthView: () => void;
  onOpenRoutines: () => void;
  onOpenProgress: () => void;
  onSaveReminderToBrainDump: (title: string, category: BrainDumpCategory) => void;
  onOpenHelp: () => void;
  dotVoiceMuted?: boolean;
  onToggleDotVoiceMute?: () => void;
  onOpenAskDot: () => void;
  onUploadImage: (file: File, defaultDest: 'today' | 'brain_dump') => Promise<void> | void;
}

const EXAMPLE_PROMPTS = [
  'Remind me in 1 hour to finish my design',
  'Tomorrow at 7am take blood pressure pill',
  'Vital: send client proposal at 4:30pm',
];

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export const CaptureView: React.FC<CaptureViewProps> = ({
  isOnline,
  isParsingOnline,
  displayName,
  completedTodayCount,
  totalTodayCount,
  remainingTodayCount,
  weekProgress,
  monthProgress,
  lastCaptured,
  dotDraft,
  recentReminders,
  routines,
  routineLogs,
  nowTick,
  mascotMood,
  streakPulseToken,
  micTriggerToken,
  pendingMicStart = false,
  onConsumeMicStart,
  sundayRestEnabled = true,
  onCaptureSubmit,
  onUpdateDotCleanedTranscript,
  onApplyDotClarificationOption,
  onToggleDotDraftSelect,
  onUpdateDotDraftItem,
  onRemoveDotDraftItem,
  onAddDotDraftItem,
  onSaveDotDrafts,
  onDiscardDotDrafts,
  onShiftTime,
  onSetDueAt,
  onToggleVital,
  onToggleReminderDone,
  onRespondRoutineDone,
  onOpenSnooze,
  onDeleteReminder,
  onOpenToday,
  onOpenWeekView,
  onOpenMonthView,
  onOpenRoutines,
  onOpenProgress,
  onSaveReminderToBrainDump,
  onOpenHelp,
  dotVoiceMuted = false,
  onToggleDotVoiceMute,
  onOpenAskDot,
  onUploadImage,
}) => {
  const [inputText, setInputText] = useState('');
  const [showTypeInput, setShowTypeInput] = useState(false);
  const [editingTime, setEditingTime] = useState(false);
  const [animateFlame, setAnimateFlame] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const dotCardAnchorRef = useRef<HTMLDivElement | null>(null);
  const lastMicTokenRef = useRef(micTriggerToken);
  const lastStreakTokenRef = useRef(streakPulseToken);

  const recorder = useContinuousRecorder({
    onTranscriptReady: (transcript) => {
      setShowTypeInput(false);
      setEditingTime(false);
      void onCaptureSubmit(transcript);
    },
    onEmptyTranscript: () => {
      setShowTypeInput(true);
      setTimeout(() => inputRef.current?.focus(), 60);
    },
  });
  const isListening = recorder.status === 'recording';
  const isTranscribing = recorder.status === 'transcribing';

  useEffect(() => {
    if (dotDraft && dotDraft.items.length > 0) {
      const t = window.setTimeout(() => {
        dotCardAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
      return () => window.clearTimeout(t);
    }
  }, [dotDraft]);

  useEffect(() => {
    if (streakPulseToken !== lastStreakTokenRef.current) {
      lastStreakTokenRef.current = streakPulseToken;
      setAnimateFlame(true);
      const t = setTimeout(() => setAnimateFlame(false), 900);
      return () => clearTimeout(t);
    }
  }, [streakPulseToken]);

  const handleMicOrbTap = () => {
    if (recorder.status === 'recording') {
      primeDotAudioPlayer();
      playUiSound('micStop');
      void recorder.finishRecording();
      return;
    }
    if (recorder.status === 'transcribing') return;
    primeDotAudioPlayer();
    playUiSound('micStart');
    void recorder.startRecording();
  };

  useEffect(() => {
    if (pendingMicStart && recorder.status === 'idle') {
      onConsumeMicStart?.();
      playUiSound('micStart');
      void recorder.startRecording();
    }
  }, [pendingMicStart, onConsumeMicStart, recorder.status, recorder.startRecording]);

  useEffect(() => {
    if (micTriggerToken !== lastMicTokenRef.current) {
      lastMicTokenRef.current = micTriggerToken;
      if (recorder.status === 'recording') {
        playUiSound('micStop');
        void recorder.finishRecording();
      } else if (recorder.status === 'idle') {
        playUiSound('micStart');
        void recorder.startRecording();
      }
    }
  }, [micTriggerToken, recorder.status, recorder.startRecording, recorder.finishRecording]);

  const handleOpenTypeInstead = () => {
    playUiSound('tap');
    setShowTypeInput((v) => !v);
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) {
      playUiSound('error');
      return;
    }

    primeDotAudioPlayer();
    playUiSound('primary');
    setInputText('');
    setShowTypeInput(false);
    setEditingTime(false);
    await onCaptureSubmit(trimmed);
  };

  const greetingText = useMemo(
    () => getHomeHeroGreeting(remainingTodayCount, displayName, nowTick),
    [remainingTodayCount, displayName, nowTick]
  );

  const nextUp = useMemo(
    () => getNextUpEntry(recentReminders, routines, routineLogs, nowTick),
    [recentReminders, routines, routineLogs, nowTick]
  );

  const streakOverview = useMemo(() => {
    const active = routines.filter((r) => r.active);
    let current = 0;
    let best = 0;
    for (const rt of active) {
      const s = computeRoutineStats(rt, routineLogs, nowTick, sundayRestEnabled);
      if (s.currentStreak > current) current = s.currentStreak;
      if (s.bestStreak > best) best = s.bestStreak;
    }
    const dots = getWeekStreakDots(routines, routineLogs, recentReminders, nowTick, sundayRestEnabled);
    return { current, best, dots };
  }, [routines, routineLogs, recentReminders, nowTick, sundayRestEnabled]);

  const showSundayResetCard = sundayRestEnabled && isSundayMs(nowTick);

  const currentConfirmed = lastCaptured
    ? recentReminders.find((r) => r.id === lastCaptured.id) ?? lastCaptured
    : null;

  return (
    <section aria-label="Home" className="space-y-5">
      {/* Compact Top Bar Title + Daily Warm Line + Progress + Help */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.06em] text-[#1D4ED8] dark:text-[#60A5FA]">
            {new Date(nowTick).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
            <span aria-hidden="true"> · </span>
            <span>{isOnline ? 'Ready' : 'Reconnecting'}</span>
          </p>
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-50">Home</h1>
          <p data-testid="daily-warm-line" className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            {getDailyWarmLine(nowTick)}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onOpenProgress();
            }}
            aria-label="Open weekly progress"
            className="chunky-btn chunky-btn-soft px-3.5 inline-flex items-center gap-1.5 text-xs font-black"
          >
            <BarChart3 className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Progress</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onOpenHelp();
            }}
            aria-label="Help for Home"
            className="chunky-btn chunky-btn-soft min-w-[44px] h-[44px] flex items-center justify-center shrink-0"
          >
            <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Big Blue Hero Card: Mascot Speech Bubble + Voice Mute + Large White Mic Orb */}
      <div
        data-testid="home-hero-card"
        className="chunky-card-blue text-white p-5 sm:p-6 space-y-6"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <CompanionMascot mood={mascotMood} tip={greetingText} variant="hero" />
          </div>
          {onToggleDotVoiceMute && (
            <button
              type="button"
              data-testid="home-voice-mute-btn"
              onClick={() => {
                playSound('pop');
                if (dotVoiceMuted) {
                  primeDotAudioPlayer();
                }
                onToggleDotVoiceMute();
              }}
              aria-pressed={!dotVoiceMuted}
              aria-label={dotVoiceMuted ? 'Unmute Grow AI spoken replies' : 'Mute Grow AI spoken replies'}
              className="min-w-[44px] min-h-[44px] rounded-[14px] bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center shrink-0 transition active:translate-y-[2px]"
            >
              {dotVoiceMuted ? (
                <VolumeX className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Volume2 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {/* Large White Mic Orb with Two Slow 3s Ripple Rings */}
        <div className="flex flex-col items-center justify-center pt-1 pb-1 gap-3.5">
          <div className="relative flex items-center justify-center my-2">
            <span
              aria-hidden="true"
              className={`animate-mic-ripple absolute w-24 h-24 rounded-full pointer-events-none ${
                isListening ? 'bg-white/45' : 'bg-white/25'
              }`}
            />
            <span
              aria-hidden="true"
              style={{ animationDelay: '1.5s' }}
              className={`animate-mic-ripple absolute w-24 h-24 rounded-full pointer-events-none ${
                isListening ? 'bg-white/35' : 'bg-white/15'
              }`}
            />

            <button
              type="button"
              onClick={handleMicOrbTap}
              disabled={isTranscribing}
              aria-pressed={isListening}
              aria-label={isListening ? 'Done recording' : 'Tap to speak a reminder'}
              data-testid="hero-mic-orb"
              className={`relative z-10 w-24 h-24 rounded-full bg-white text-[#1D4ED8] flex items-center justify-center transition-transform duration-150 active:translate-y-[3px] disabled:opacity-70 ${
                isListening
                  ? 'ring-4 ring-[#E3EDFF] shadow-[0_6px_0_#93C5FD] scale-105'
                  : 'animate-orb-breathe'
              }`}
            >
              {isListening ? (
                <Square className="w-9 h-9 fill-[#C2410C] text-[#C2410C]" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Mic className="w-10 h-10" strokeWidth={2.2} aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-base font-black text-white">
              {isListening
                ? 'Listening...'
                : isTranscribing || isParsingOnline
                ? 'Got it, setting that up...'
                : 'Tap to speak'}
            </span>
            <span
              data-testid="mic-status-pill"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-black transition ${
                isListening
                  ? 'bg-[#C2410C] text-white'
                  : isTranscribing || isParsingOnline
                  ? 'bg-white text-[#1D4ED8]'
                  : 'bg-[#E3EDFF] text-[#1D4ED8]'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isListening ? 'bg-white animate-pulse' : 'bg-[#1D4ED8]'
                }`}
                aria-hidden="true"
              />
              <span>
                {isListening
                  ? recorder.elapsedFormatted
                  : isTranscribing
                  ? 'Transcribing'
                  : isParsingOnline
                  ? 'Setting up'
                  : 'Ready'}
              </span>
            </span>
          </div>

          {/* Active Continuous Recording Panel: Dot Identity, Running Timer, Screen Awake/Chunks, Big Done & Cancel */}
          {isListening && (
            <div
              data-testid="continuous-recording-controls"
              className="w-full rounded-[18px] bg-white dark:bg-[#131D33] text-slate-900 dark:text-slate-100 border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-4 space-y-3"
            >
              <div className="flex items-center gap-2.5">
                <MascotAvatar mood="idle" tone="blue-on-white" className="w-9 h-9" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black text-[#172554] dark:text-slate-100">Grow AI</p>
                  <p className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                    Listening... speak naturally, pause anytime. Tap Done when you finish.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#C2410C] animate-pulse" />
                  <span
                    data-testid="recording-timer"
                    className="text-xl font-black text-[#C2410C] dark:text-[#FDBA74] tabular-nums"
                  >
                    {recorder.elapsedFormatted}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold text-[#1D4ED8] dark:text-[#93C5FD]">
                  {recorder.wakeLockActive && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] px-2.5 py-0.5">
                      <Shield className="w-3 h-3" aria-hidden="true" />
                      Screen awake
                    </span>
                  )}
                  <span className="rounded-full bg-[#F4F8FF] dark:bg-[#192642] border border-[#DCE6F8] dark:border-[#2A3E66] px-2.5 py-0.5 tabular-nums">
                    {recorder.chunkCount} {recorder.chunkCount === 1 ? 'chunk' : 'chunks'} saved
                  </span>
                </div>
              </div>

              {recorder.liveTranscript && (
                <p className="rounded-[12px] bg-[#F4F8FF] dark:bg-[#0F172A] border border-[#DCE6F8] dark:border-[#243558] px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  “{recorder.liveTranscript}”
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="mic-done-btn"
                  onClick={() => {
                    primeDotAudioPlayer();
                    playUiSound('micStop');
                    void recorder.finishRecording();
                  }}
                  className="chunky-btn chunky-btn-done min-h-[46px] text-sm font-black inline-flex items-center justify-center gap-1.5"
                >
                  <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                  <span>Done</span>
                </button>
                <button
                  type="button"
                  data-testid="mic-cancel-btn"
                  onClick={() => {
                    playUiSound('delete');
                    recorder.cancelRecording();
                  }}
                  className="chunky-btn chunky-btn-soft min-h-[46px] text-sm font-black inline-flex items-center justify-center gap-1.5"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
          )}

          {/* Dot automatic refining status (immediately after Done) */}
          {(isTranscribing || isParsingOnline) && !isListening && (
            <div
              data-testid="dot-refining-status"
              className="w-full rounded-[18px] bg-white dark:bg-[#131D33] text-slate-900 dark:text-slate-100 border-2 border-[#DCE6F8] dark:border-[#2A3E66] px-4 py-3 flex items-center gap-3"
            >
              <MascotAvatar mood="bouncing" tone="blue-on-white" className="w-10 h-10" />
              <div className="min-w-0">
                <p className="text-xs font-black text-[#172554] dark:text-slate-100">Grow AI</p>
                <p className="text-xs font-extrabold text-[#1D4ED8] dark:text-[#60A5FA]">
                  {isTranscribing
                    ? 'Listening to your recording...'
                    : 'Got it, setting that up...'}
                </p>
              </div>
            </div>
          )}

          {!isListening && !isTranscribing && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleOpenTypeInstead}
                data-testid="type-instead-link"
                className="min-h-[44px] px-3.5 rounded-[14px] text-sm font-extrabold text-[#E3EDFF] hover:text-white hover:bg-white/10 inline-flex items-center gap-1.5 underline underline-offset-4 transition active:translate-y-[2px]"
              >
                <Keyboard className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>{showTypeInput ? 'Hide typing box' : 'or type instead'}</span>
              </button>

              <button
                type="button"
                data-testid="home-ask-dot-btn"
                onClick={() => {
                  primeDotAudioPlayer();
                  playUiSound('drawerOpen');
                  onOpenAskDot();
                }}
                className="min-h-[44px] px-3.5 rounded-[14px] bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-black text-white inline-flex items-center gap-1.5 transition active:translate-y-[2px]"
              >
                <MessageSquare className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Ask Grow AI</span>
              </button>

              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setImageError(null);
                  try {
                    await onUploadImage(file, 'today');
                  } catch (err: unknown) {
                    playSound('error');
                    setImageError(
                      err instanceof Error ? err.message : 'Could not read that photo.'
                    );
                  }
                }}
                className="hidden"
                aria-hidden="true"
              />
              <button
                type="button"
                data-testid="home-upload-photo-btn"
                onClick={() => {
                  playSound('pop');
                  setImageError(null);
                  imageInputRef.current?.click();
                }}
                className="min-h-[44px] px-3.5 rounded-[14px] bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-black text-white inline-flex items-center gap-1.5 transition active:translate-y-[2px]"
              >
                <Camera className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Upload photo</span>
              </button>
            </div>
          )}

          {imageError && (
            <p
              role="status"
              className="w-full text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] bg-[#FFF7ED] dark:bg-[#2B190E] border border-[#FED7AA] dark:border-[#7C3A16] rounded-[14px] px-4 py-2.5 text-center"
            >
              {imageError}
            </p>
          )}
        </div>

        {/* Expanded Typing Capture Area (inside Hero when toggled or active) */}
        {showTypeInput && !isListening && !isTranscribing && (
          <form
            onSubmit={handleSubmit}
            className="rounded-[18px] bg-white dark:bg-[#131D33] text-slate-900 dark:text-slate-100 border-2 border-[#DCE6F8] dark:border-[#2A3E66] p-4 space-y-3.5"
          >
            <label htmlFor="quick-capture-input" className="sr-only">
              What do you want to remember?
            </label>
            <textarea
              ref={inputRef}
              id="quick-capture-input"
              rows={2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit(e);
                }
              }}
              placeholder='Type: "Finish slides at 4pm; reach out to 2 people this week"'
              maxLength={1000}
              className="companion-input w-full min-h-[76px] resize-none rounded-[14px] px-4 py-3 text-base font-semibold leading-relaxed"
            />

            <button
              type="submit"
              disabled={!inputText.trim() || isParsingOnline}
              className="chunky-btn chunky-btn-primary w-full px-5 font-black text-base flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              <span>{isParsingOnline ? 'Grow AI is checking...' : 'Review & Save'}</span>
            </button>

            <div className="space-y-2 pt-0.5">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-400">Tap an example:</p>
              <div className="flex flex-wrap gap-2">
                {EXAMPLE_PROMPTS.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      setInputText(example);
                      inputRef.current?.focus();
                    }}
                    className="min-h-[44px] rounded-[14px] bg-[#E3EDFF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#2A3E66] px-3 py-1.5 text-xs font-bold text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#DBEAFE] dark:hover:bg-[#223458] transition text-left"
                  >
                    “{example}”
                  </button>
                ))}
              </div>
            </div>
          </form>
        )}

        {recorder.recorderError && (
          <p
            role="status"
            className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] bg-[#FFF7ED] dark:bg-[#2B190E] border border-[#FED7AA] dark:border-[#7C3A16] rounded-[14px] px-4 py-3"
          >
            {recorder.recorderError}
          </p>
        )}
      </div>

      {/* Dot Confirm Card (Save / Change before items are committed) */}
      {dotDraft && dotDraft.items.length > 0 && dotDraft.targetContext !== 'brain_dump' && (
        <div ref={dotCardAnchorRef}>
          <DotConfirmCard
            draft={dotDraft}
            isBusy={isParsingOnline}
            onUpdateCleanedTranscript={onUpdateDotCleanedTranscript}
            onApplyClarificationOption={onApplyDotClarificationOption}
            onToggleSelect={onToggleDotDraftSelect}
            onUpdateItem={onUpdateDotDraftItem}
            onRemoveItem={onRemoveDotDraftItem}
            onAddItem={onAddDotDraftItem}
            onSaveSelected={onSaveDotDrafts}
            onDiscard={onDiscardDotDrafts}
          />
        </div>
      )}

      {/* Instant Confirmation Card (appears cleanly after adding a reminder) */}
      {currentConfirmed && (
        <div
          data-testid="confirmation-card"
          role="region"
          aria-label="Reminder confirmation"
          className="chunky-card p-5 space-y-4 border-[#1D4ED8] dark:border-[#3B82F6]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#1D4ED8] dark:text-[#60A5FA] font-black">
                <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Reminder set</span>
                {currentConfirmed.source === 'gemini' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] px-2.5 py-0.5">
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    Smart time
                  </span>
                )}
              </div>
              <h2 className="text-xl font-black text-slate-900 dark:text-slate-100 break-words">
                {currentConfirmed.title}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onDeleteReminder(currentConfirmed.id)}
              aria-label={`Remove '${currentConfirmed.title}'`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-[#E3EDFF]/60 dark:hover:bg-[#192642] transition shrink-0"
            >
              <Trash2 className="w-4 h-4" strokeWidth={2.2} />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm bg-[#E3EDFF]/65 dark:bg-[#192642] rounded-[14px] px-4 py-3 border-2 border-[#DCE6F8] dark:border-[#2A3E66]">
            <Clock className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" strokeWidth={2.2} aria-hidden="true" />
            <span className="tabular-nums font-black text-[#1D4ED8] dark:text-[#93C5FD]">
              {formatExactTime(currentConfirmed.dueAtMs)}
            </span>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              ({new Date(currentConfirmed.dueAtMs).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} at{' '}
              {formatClockTime(currentConfirmed.dueAtMs)})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onShiftTime(currentConfirmed.id, 15);
              }}
              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black whitespace-nowrap"
            >
              +15 min
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onShiftTime(currentConfirmed.id, 60);
              }}
              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black whitespace-nowrap"
            >
              +1 hour
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                setEditingTime((v) => !v);
              }}
              className="chunky-btn chunky-btn-soft px-3.5 text-xs font-black whitespace-nowrap"
            >
              Change time
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                onToggleVital(currentConfirmed.id);
              }}
              aria-pressed={currentConfirmed.isVital}
              className={`chunky-btn px-3.5 text-xs font-black inline-flex items-center gap-1.5 whitespace-nowrap ${
                currentConfirmed.isVital ? 'chunky-btn-primary' : 'chunky-btn-soft'
              }`}
            >
              <Star className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              <span>{currentConfirmed.isVital ? 'In Morning plan' : 'Add to Morning plan'}</span>
            </button>
          </div>

          {editingTime && (
            <div className="pt-1">
              <label
                htmlFor="edit-confirm-time"
                className="block text-xs font-extrabold text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Pick a date and time
              </label>
              <input
                id="edit-confirm-time"
                type="datetime-local"
                value={toDatetimeLocalValue(currentConfirmed.dueAtMs)}
                onChange={(e) => {
                  const parsed = Date.parse(e.target.value);
                  if (!Number.isNaN(parsed)) {
                    onSetDueAt(currentConfirmed.id, parsed);
                  }
                }}
                className="companion-input w-full min-h-[48px] rounded-[14px] px-3.5 py-2 text-sm font-bold"
              />
            </div>
          )}

          {/* Optional quick file into Brain Dump */}
          <div className="pt-2.5 border-t border-[#DCE6F8] dark:border-[#243558] space-y-2">
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" strokeWidth={2.2} aria-hidden="true" />
              <span>Also save to Brain Dump:</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onSaveReminderToBrainDump(currentConfirmed.title, 'unsorted');
                }}
                className="min-h-[44px] rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] px-3 text-xs font-extrabold text-slate-700 dark:text-slate-200 transition"
              >
                Unsorted
              </button>
              {BRAIN_DUMP_CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    onSaveReminderToBrainDump(currentConfirmed.title, card.id);
                  }}
                  className="min-h-[44px] rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] px-3 text-xs font-extrabold text-slate-700 dark:text-slate-200 transition"
                >
                  {card.shortLabel}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Sunday Rest & Reset Card */}
      {showSundayResetCard && (
        <button
          type="button"
          data-testid="sunday-reset-card"
          onClick={() => {
            playSound('pop');
            onOpenWeekView();
          }}
          className="chunky-card w-full text-left p-5 flex items-center justify-between gap-4 border-[#93C5FD] dark:border-[#2E4F8A] transition active:translate-y-[2px]"
        >
          <div className="space-y-1 min-w-0">
            <span className="inline-flex items-center rounded-full bg-[#1D4ED8] text-white px-2.5 py-0.5 text-[11px] font-black uppercase tracking-[0.06em]">
              Sunday Rest Day
            </span>
            <h2 className="text-lg font-black text-slate-900 dark:text-slate-100 pt-0.5">
              Reset your week
            </h2>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Streaks stay safe today. Reflect, clear your brain dump, and set week goals.
            </p>
          </div>
          <span className="w-11 h-11 rounded-[14px] bg-[#1D4ED8] text-white flex items-center justify-center shrink-0">
            <ArrowRight className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
          </span>
        </button>
      )}

      {/* Next Up Card with Small Progress Ring */}
      <div
        data-testid="next-up-card"
        className={`${nextUp?.isOverdue ? 'chunky-card-orange' : 'chunky-card'} p-5 space-y-4`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div data-testid="next-up-progress-ring" className="shrink-0">
              <ProgressRing
                completed={completedTodayCount}
                total={totalTodayCount}
                size={48}
                strokeWidth={5}
                labelMode="fraction"
              />
            </div>
            <p
              className={`text-xs font-black uppercase tracking-[0.06em] ${
                nextUp?.isOverdue
                  ? 'text-[#C2410C] dark:text-[#FDBA74]'
                  : 'text-[#1D4ED8] dark:text-[#60A5FA]'
              }`}
            >
              Next up
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onOpenToday();
            }}
            className="min-h-[44px] inline-flex items-center gap-1 text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] hover:text-[#2563EB] dark:hover:text-[#93C5FD] shrink-0"
          >
            <span>See Today</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        {nextUp ? (
          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h2 className="text-xl font-black text-slate-900 dark:text-slate-100 break-words">
                  {nextUp.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold tabular-nums">
                  <span
                    className={
                      nextUp.isOverdue
                        ? 'text-[#C2410C] dark:text-[#FDBA74]'
                        : 'text-slate-600 dark:text-slate-300'
                    }
                  >
                    {nextUp.timeLabel}
                  </span>
                  {nextUp.overdueLabel && (
                    <span className="rounded-full bg-[#C2410C] text-white px-2.5 py-0.5 font-black">
                      {nextUp.overdueLabel}
                    </span>
                  )}
                  {nextUp.isSnoozedFuture && nextUp.snoozedUntilMs && (
                    <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E335C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 font-black">
                      Snoozed until {formatClockTime(nextUp.snoozedUntilMs)}
                    </span>
                  )}
                </div>
              </div>

              {nextUp.reminder && (
                <button
                  type="button"
                  onClick={() => onDeleteReminder(nextUp.reminder!.id)}
                  aria-label={`Delete '${nextUp.title}'`}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/80 dark:hover:bg-[#192642] shrink-0 transition"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  if (nextUp.reminder) onToggleReminderDone(nextUp.reminder.id);
                  else if (nextUp.routine) onRespondRoutineDone(nextUp.routine);
                }}
                className="chunky-btn chunky-btn-done font-black text-sm inline-flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                <span>Done</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  onOpenSnooze({
                    kind: nextUp.kind,
                    id: nextUp.id,
                    title: nextUp.title,
                    defaultMinutes: nextUp.defaultSnoozeMinutes,
                    currentSnoozeCount: nextUp.snoozeCount,
                  });
                }}
                className="chunky-btn chunky-btn-soft font-black text-sm inline-flex items-center justify-center gap-1.5"
              >
                <Clock className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Snooze</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
              All clear right now — tap the white microphone above or type a new note.
            </p>
            <button
              type="button"
              onClick={() => {
                playSound('pop');
                setShowTypeInput(true);
                setTimeout(() => inputRef.current?.focus(), 40);
              }}
              className="chunky-btn chunky-btn-soft px-4 text-xs font-black shrink-0"
            >
              Add note
            </button>
          </div>
        )}
      </div>

      {/* Week & Month One-Line Progress Links (keep scopes separate) */}
      <div
        data-testid="home-scope-progress-lines"
        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
      >
        <button
          type="button"
          data-testid="home-week-progress-line"
          aria-label={`Week ${weekProgress.done} of ${weekProgress.total} done, open Today Week`}
          onClick={() => {
            playSound('pop');
            onOpenWeekView();
          }}
          className="chunky-card px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#93C5FD] dark:hover:border-[#3B82F6] transition active:translate-y-[2px]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-[12px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black text-slate-900 dark:text-slate-100 truncate tabular-nums">
                Week · {weekProgress.done}/{weekProgress.total} done
              </p>
              <p className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                Open Today → Week
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="home-month-progress-line"
          aria-label={`Month ${monthProgress.done} of ${monthProgress.total} done, open Today Month`}
          onClick={() => {
            playSound('pop');
            onOpenMonthView();
          }}
          className="chunky-card px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#93C5FD] dark:hover:border-[#3B82F6] transition active:translate-y-[2px]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-[12px] bg-[#E3EDFF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black text-slate-900 dark:text-slate-100 truncate tabular-nums">
                Month · {monthProgress.done}/{monthProgress.total} done
              </p>
              <p className="text-[11px] font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                Open Today → Month
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0" aria-hidden="true" />
        </button>
      </div>

      {/* Your Streak Card */}
      <div data-testid="home-streak-card" className="chunky-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-12 h-12 rounded-[14px] bg-[#FFF7ED] dark:bg-[#2B190E] border-2 border-[#FED7AA] dark:border-[#7C3A16] flex items-center justify-center shrink-0 ${
                animateFlame ? 'animate-flame-sparkle' : ''
              }`}
              aria-hidden="true"
            >
              <span className="text-2xl leading-none select-none">🔥</span>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-[0.06em] text-[#C2410C] dark:text-[#FDBA74]">
                Your streak
              </p>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className="text-2xl font-black text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                  {streakOverview.current} {streakOverview.current === 1 ? 'day' : 'days'}
                </p>
                <span className="text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  Best: {streakOverview.best}d
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onOpenRoutines();
            }}
            className="min-h-[44px] px-2.5 rounded-[14px] text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#E3EDFF]/70 dark:hover:bg-[#192642] inline-flex items-center gap-1 transition shrink-0 whitespace-nowrap"
          >
            <span>12-week history</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        {/* Mon-Sun Dot Strip */}
        <div className="grid grid-cols-7 gap-2 pt-1">
          {streakOverview.dots.map((dot) => (
            <div key={dot.dateKey} className="flex flex-col items-center gap-1.5">
              <span
                data-testid={`streak-dot-${dot.dayShort.toLowerCase()}`}
                data-state={dot.state}
                className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-black transition ${
                  dot.state === 'done'
                    ? 'bg-[#15803D] border-2 border-[#166534] text-white'
                    : dot.state === 'rest'
                    ? 'bg-[#F4F8FF] dark:bg-[#192642] border-2 border-dashed border-[#93C5FD] dark:border-[#3B82F6] text-[#1D4ED8] dark:text-[#60A5FA]'
                    : dot.state === 'missed'
                    ? 'bg-[#FFF7ED] dark:bg-[#2B190E] border-2 border-[#FDBA74] dark:border-[#9A3412] text-[#C2410C] dark:text-[#FDBA74]'
                    : dot.isToday
                    ? 'bg-[#E3EDFF] dark:bg-[#1E335C] border-2 border-[#1D4ED8] dark:border-[#60A5FA] text-[#1D4ED8] dark:text-[#93C5FD]'
                    : 'bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#DCE6F8] dark:border-[#243558] text-slate-600 dark:text-slate-400'
                }`}
              >
                {dot.state === 'done' ? (
                  <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                ) : dot.state === 'rest' ? (
                  <Moon className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  dot.dayInitial
                )}
              </span>
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                {dot.state === 'rest' ? 'Rest' : dot.dayShort}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
