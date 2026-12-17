import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Briefcase,
  Check,
  HeartPulse,
  Layers,
  Lightbulb,
  Loader2,
  Plus,
  Repeat,
  Sparkles,
  Volume2,
  Wind,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { DotTone, DotVoiceGender } from '../types/companion';
import { MascotAvatar } from './CompanionMascot';
import {
  getDotPlaybackState,
  previewDotVoice,
  primeDotAudioPlayer,
  stopDotSpeaking,
  subscribeDotPlaybackState,
  type DotPlaybackStatus,
} from '../services/dotVoice';
import { playUiSound } from '../services/soundEngine';

interface OnboardingFlowProps {
  defaultName?: string;
  initialGender?: DotVoiceGender;
  initialTone?: DotTone;
  soundVolume?: number;
  isOnline: boolean;
  onComplete: (data: {
    preferredName: string;
    pronouns: string;
    dailyFocus: string;
    dotVoiceGender: DotVoiceGender;
    dotTone: DotTone;
  }) => void;
}

const PRONOUN_OPTIONS = ['He / Him', 'She / Her', 'They / Them', 'Prefer not to say'];

const FOCUS_CHIPS: Array<{
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'Classes & Study', label: 'Classes & Study', icon: BookOpen },
  { id: 'Work & Projects', label: 'Work & Projects', icon: Briefcase },
  { id: 'Daily Routines', label: 'Daily Routines', icon: Repeat },
  { id: 'Health & Fitness', label: 'Health & Fitness', icon: HeartPulse },
  { id: 'Creative Ideas', label: 'Creative Ideas', icon: Lightbulb },
  { id: 'Stay Organized', label: 'Stay Organized', icon: Layers },
  { id: 'Mental Calm', label: 'Mental Calm', icon: Wind },
  { id: 'Reminders & Errands', label: 'Reminders & Errands', icon: Bell },
];

const TONE_OPTIONS: Array<{ id: DotTone; label: string; desc: string }> = [
  { id: 'gentle', label: 'Gentle', desc: 'Warm, encouraging & calm' },
  { id: 'focused', label: 'Focused', desc: 'Clear, structured & steady' },
  { id: 'direct', label: 'Direct', desc: 'Short, crisp & to the point' },
];

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  defaultName = '',
  initialGender = 'female',
  initialTone = 'gentle',
  soundVolume = 0.85,
  isOnline,
  onComplete,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [preferredName, setPreferredName] = useState(() =>
    defaultName.trim().split(/\s+/)[0] || ''
  );
  const [pronouns, setPronouns] = useState('Prefer not to say');
  const [selectedFocuses, setSelectedFocuses] = useState<string[]>(['Daily Routines']);
  const [customFocusInput, setCustomFocusInput] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [dotVoiceGender, setDotVoiceGender] = useState<DotVoiceGender>(initialGender);
  const [dotTone, setDotTone] = useState<DotTone>(initialTone);
  const [playbackStatus, setPlaybackStatus] = useState<DotPlaybackStatus>(
    () => getDotPlaybackState().status
  );

  useEffect(() => {
    return subscribeDotPlaybackState((snap) => {
      setPlaybackStatus(snap.status);
    });
  }, []);

  const toggleFocusChip = (label: string) => {
    playUiSound('chip');
    setSelectedFocuses((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label]
    );
  };

  const handleAddCustomFocus = () => {
    const trimmed = customFocusInput.trim().slice(0, 60);
    if (!trimmed) return;
    playUiSound('chip');
    setSelectedFocuses((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setCustomFocusInput('');
    setShowCustomInput(false);
  };

  const handleTriggerVoiceSample = (
    nextGender: DotVoiceGender = dotVoiceGender,
    nextTone: DotTone = dotTone
  ) => {
    // Synchronously unlock shared <audio> element inside user tap BEFORE awaiting TTS API
    primeDotAudioPlayer();
    void previewDotVoice(nextGender, nextTone, preferredName, soundVolume, isOnline);
  };

  const handleFinish = () => {
    stopDotSpeaking();
    primeDotAudioPlayer();
    playUiSound('primary');
    const customTrim = customFocusInput.trim();
    const combinedFocus = customTrim
      ? Array.from(new Set([...selectedFocuses, customTrim]))
      : selectedFocuses;
    onComplete({
      preferredName: preferredName.trim() || defaultName.trim().split(/\s+/)[0] || 'Friend',
      pronouns: pronouns.trim() || 'Prefer not to say',
      dailyFocus: combinedFocus.join(', '),
      dotVoiceGender,
      dotTone,
    });
  };

  const stepHeading =
    step === 1
      ? 'Meet Grow AI'
      : step === 2
      ? 'What do you want to focus on?'
      : "Choose Grow AI's voice & vibe";

  const previewButtonLabel =
    playbackStatus === 'playing'
      ? 'Speaking...'
      : playbackStatus === 'loading'
      ? 'Loading voice...'
      : 'Preview Voice';

  return (
    <div
      data-testid="onboarding-flow"
      className="min-h-[100dvh] bg-gradient-to-b from-[#FFFFFF] via-[#F4F8FF] to-[#E8F0FE] dark:from-[#0B1220] dark:via-[#0F172A] dark:to-[#131D33] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center px-4 py-7 sm:py-10"
    >
      <div className="w-full max-w-lg space-y-5">
        {/* Progress & Step Header */}
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-3 min-w-0">
            <MascotAvatar mood="bouncing" tone="blue-on-white" className="w-11 h-11 shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
                Step {step} of 3
              </p>
              <h1 className="text-xl font-black text-slate-900 dark:text-slate-100 truncate">{stepHeading}</h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            {[1, 2, 3].map((idx) => (
              <span
                key={idx}
                className={`h-2.5 rounded-full transition-all duration-300 ${
                  step === idx
                    ? 'w-7 bg-[#1D4ED8] dark:bg-[#60A5FA]'
                    : step > idx
                    ? 'w-2.5 bg-[#60A5FA] dark:bg-[#3B82F6]'
                    : 'w-2.5 bg-[#DCE6F8] dark:bg-[#243558]'
                }`}
              />
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div
              key="onboarding-step-1"
              data-testid="onboarding-step-1"
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="chunky-card p-6 space-y-5"
            >
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                Hey there — I&apos;m <strong className="text-[#1D4ED8] dark:text-[#93C5FD]">Grow AI</strong>, your personal assistant. What should I call you?
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="onboarding-name"
                  className="block text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]"
                >
                  Your preferred name
                </label>
                <input
                  id="onboarding-name"
                  data-testid="onboarding-name-input"
                  type="text"
                  maxLength={80}
                  value={preferredName}
                  onChange={(e) => setPreferredName(e.target.value)}
                  placeholder="First name or nickname"
                  className="companion-input w-full min-h-[50px] px-4 py-2.5 text-base font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
                  Pronouns (optional)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {PRONOUN_OPTIONS.map((opt) => {
                    const selected = pronouns === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          playUiSound('chip');
                          setPronouns(opt);
                        }}
                        className={`min-h-[44px] rounded-[14px] border-2 px-3 text-xs font-black transition ${
                          selected
                            ? 'bg-[#1D4ED8] border-[#1E40AF] text-white shadow-[0_3px_0_#1E3A8A]'
                            : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                data-testid="onboarding-next-btn"
                onClick={() => {
                  playUiSound('primary');
                  setStep(2);
                }}
                className="chunky-btn chunky-btn-primary w-full min-h-[52px] text-base font-black inline-flex items-center justify-center gap-2"
              >
                <span>Next: Daily Focus</span>
                <ArrowRight className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
              </button>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="onboarding-step-2"
              data-testid="onboarding-step-2"
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="chunky-card p-6 space-y-5"
            >
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                Pick as many as you like{preferredName.trim() ? `, ${preferredName.trim().split(/\s+/)[0]}` : ''}. Grow AI will tailor suggestions around them.
              </p>

              <div className="grid grid-cols-2 gap-2.5" data-testid="onboarding-focus-grid">
                {FOCUS_CHIPS.map((chip) => {
                  const Icon = chip.icon;
                  const active = selectedFocuses.includes(chip.label);
                  return (
                    <motion.button
                      key={chip.id}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      onClick={() => toggleFocusChip(chip.label)}
                      aria-pressed={active}
                      className={`min-h-[54px] rounded-[16px] border-2 px-3.5 py-2.5 flex items-center gap-2.5 text-left transition ${
                        active
                          ? 'bg-[#1D4ED8] border-[#1E40AF] text-white shadow-[0_3px_0_#1E3A8A]'
                          : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-800 dark:text-slate-100 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                          active ? 'bg-white/20 text-white' : 'bg-white dark:bg-[#131D33] text-[#1D4ED8] dark:text-[#93C5FD]'
                        }`}
                      >
                        <Icon className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                      </span>
                      <span className="text-xs font-black leading-tight">{chip.label}</span>
                    </motion.button>
                  );
                })}

                {/* Custom Focus Chip Trigger / Display */}
                {selectedFocuses
                  .filter((f) => !FOCUS_CHIPS.some((c) => c.label === f))
                  .map((customLabel) => (
                    <motion.button
                      key={customLabel}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      onClick={() => toggleFocusChip(customLabel)}
                      aria-pressed={true}
                      className="min-h-[54px] rounded-[16px] border-2 px-3.5 py-2.5 flex items-center gap-2.5 text-left bg-[#1D4ED8] border-[#1E40AF] text-white shadow-[0_3px_0_#1E3A8A]"
                    >
                      <span className="w-8 h-8 rounded-[10px] bg-white/20 text-white flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                      </span>
                      <span className="text-xs font-black leading-tight truncate">{customLabel}</span>
                    </motion.button>
                  ))}

                <button
                  type="button"
                  data-testid="onboarding-custom-focus-btn"
                  onClick={() => {
                    playUiSound('chip');
                    setShowCustomInput((v) => !v);
                  }}
                  className="min-h-[54px] rounded-[16px] border-2 border-dashed border-[#93C5FD] dark:border-[#3B82F6]/50 bg-white dark:bg-[#131D33] px-3.5 py-2.5 flex items-center gap-2.5 text-left text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#F4F8FF] dark:hover:bg-[#192642] transition"
                >
                  <span className="w-8 h-8 rounded-[10px] bg-[#E3EDFF] dark:bg-[#1E325C] flex items-center justify-center shrink-0">
                    <Plus className="w-4 h-4" strokeWidth={2.4} aria-hidden="true" />
                  </span>
                  <span className="text-xs font-black">Custom</span>
                </button>
              </div>

              {showCustomInput && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={60}
                    data-testid="onboarding-custom-focus-input"
                    value={customFocusInput}
                    onChange={(e) => setCustomFocusInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomFocus();
                      }
                    }}
                    placeholder="Type a custom focus..."
                    className="companion-input flex-1 min-h-[44px] px-3.5 text-sm font-bold"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomFocus}
                    className="chunky-btn chunky-btn-primary px-4 text-xs font-black"
                  >
                    Add
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('tap');
                    setStep(1);
                  }}
                  className="chunky-btn chunky-btn-soft min-h-[50px] px-4 text-sm font-black inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  data-testid="onboarding-next-voice-btn"
                  onClick={() => {
                    playUiSound('primary');
                    setStep(3);
                  }}
                  className="chunky-btn chunky-btn-primary flex-1 min-h-[50px] text-base font-black inline-flex items-center justify-center gap-2"
                >
                  <span>Next: Grow AI&apos;s Voice</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="onboarding-step-3"
              data-testid="onboarding-step-3"
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="chunky-card p-6 space-y-5"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
                    Grow AI&apos;s Voice
                  </span>
                  <button
                    type="button"
                    data-testid="onboarding-preview-voice-btn"
                    onClick={() => {
                      playUiSound('tap');
                      handleTriggerVoiceSample(dotVoiceGender, dotTone);
                    }}
                    className={`chunky-btn min-h-[44px] px-3.5 text-xs font-black inline-flex items-center gap-1.5 ${
                      playbackStatus === 'playing'
                        ? 'chunky-btn-primary'
                        : 'chunky-btn-soft'
                    }`}
                  >
                    {playbackStatus === 'loading' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8] dark:text-[#93C5FD]" aria-hidden="true" />
                    ) : (
                      <Volume2
                        className={`w-4 h-4 ${
                          playbackStatus === 'playing' ? 'text-white animate-pulse' : 'text-[#1D4ED8] dark:text-[#93C5FD]'
                        }`}
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    )}
                    <span>{previewButtonLabel}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {(['female', 'male'] as DotVoiceGender[]).map((g) => {
                    const active = dotVoiceGender === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        data-testid={`onboarding-voice-${g}`}
                        onClick={() => {
                          playUiSound('chip');
                          setDotVoiceGender(g);
                          handleTriggerVoiceSample(g, dotTone);
                        }}
                        className={`min-h-[62px] rounded-[16px] border-2 p-3.5 text-left transition ${
                          active
                            ? 'bg-[#1D4ED8] border-[#1E40AF] text-white shadow-[0_3px_0_#1E3A8A]'
                            : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-800 dark:text-slate-100 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                        }`}
                      >
                        <p className="text-sm font-black capitalize">{g} voice</p>
                        <p
                          className={`text-[11px] font-bold ${
                            active ? 'text-[#DBEAFE]' : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {g === 'female' ? 'Warm & expressive' : 'Calm & grounded'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <span className="block text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
                  Grow AI&apos;s Vibe
                </span>
                <div className="space-y-2">
                  {TONE_OPTIONS.map((t) => {
                    const active = dotTone === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`onboarding-tone-${t.id}`}
                        onClick={() => {
                          playUiSound('chip');
                          setDotTone(t.id);
                        }}
                        className={`w-full min-h-[52px] rounded-[16px] border-2 px-4 py-2.5 flex items-center justify-between gap-3 text-left transition ${
                          active
                            ? 'bg-[#E3EDFF] dark:bg-[#1E325C] border-[#1D4ED8] dark:border-[#60A5FA] text-slate-900 dark:text-white'
                            : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-800 dark:text-slate-100 hover:bg-[#E3EDFF]/50 dark:hover:bg-[#1E325C]/60'
                        }`}
                      >
                        <div>
                          <p className="text-sm font-black">{t.label}</p>
                          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{t.desc}</p>
                        </div>
                        <span
                          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                              : 'bg-white dark:bg-[#131D33] border-[#93C5FD] dark:border-[#3B82F6]/50 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    stopDotSpeaking();
                    playUiSound('tap');
                    setStep(2);
                  }}
                  className="chunky-btn chunky-btn-soft min-h-[50px] px-4 text-sm font-black inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  data-testid="onboarding-finish-btn"
                  onClick={handleFinish}
                  className="chunky-btn chunky-btn-primary flex-1 min-h-[50px] text-base font-black inline-flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Enter Companion</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
