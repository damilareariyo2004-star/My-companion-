import React, { useState } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { MascotAvatar, type MascotMood } from './CompanionMascot';
import { playSound } from '../services/soundEngine';

interface WelcomeTourModalProps {
  open: boolean;
  onFinish: () => void;
}

const STEPS: Array<{
  step: number;
  mood: MascotMood;
  headline: string;
  body: string;
}> = [
  {
    step: 1,
    mood: 'idle',
    headline: 'Say or type what you want to remember.',
    body: 'Tap the big microphone or type a quick note like “Remind me in 1 hour to finish my design.” Saved right away, even offline.',
  },
  {
    step: 2,
    mood: 'bouncing',
    headline: 'I remind you at the right time.',
    body: 'Companion picks out the exact clock time, alerts your phone, and follows up gently on daily routines until you check them off.',
  },
  {
    step: 3,
    mood: 'celebrating',
    headline: 'Check things off and grow your streak.',
    body: 'See everything for today on one calm timeline, stack days in a row, and wake up to your Morning plan.',
  },
];

export const WelcomeTourModal: React.FC<WelcomeTourModalProps> = ({ open, onFinish }) => {
  const [stepIndex, setStepIndex] = useState(0);

  if (!open) return null;

  const current = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  const handleClose = () => {
    playSound('pop');
    setStepIndex(0);
    onFinish();
  };

  const goNext = () => {
    playSound('pop');
    if (isLast) {
      handleClose();
    } else {
      setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
    }
  };

  const goPrev = () => {
    if (stepIndex > 0) {
      playSound('pop');
      setStepIndex((i) => Math.max(0, i - 1));
    }
  };

  return (
    <div
      data-testid="welcome-tour-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-tour-title"
    >
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="chunky-card w-full max-w-md p-6 space-y-6 overflow-hidden"
      >
        <div className="flex items-center justify-between">
          <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] px-3.5 py-1 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
            Welcome · {current.step} of {STEPS.length}
          </span>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Skip welcome tour"
            className="min-h-[44px] px-3.5 rounded-[14px] text-sm font-extrabold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] inline-flex items-center gap-1 transition"
          >
            <span>Skip</span>
            <X className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        {/* Swipeable Onboarding Card Area */}
        <AnimatePresence mode="wait">
          <motion.div
            key={current.step}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.25}
            onDragEnd={(_, info) => {
              if (info.offset.x < -55) goNext();
              else if (info.offset.x > 55) goPrev();
            }}
            initial={{ opacity: 0, x: 26 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -26 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-5 text-center cursor-grab active:cursor-grabbing select-none touch-pan-y"
          >
            <div className="mx-auto w-32 h-32 rounded-[18px] bg-[#E3EDFF] dark:bg-[#1E325C] border-2 border-[#DCE6F8] dark:border-[#2A3E66] flex items-center justify-center">
              <MascotAvatar mood={current.mood} tone="blue-on-white" className="w-24 h-24" />
            </div>

            <div className="space-y-2.5 px-1">
              <h2
                id="welcome-tour-title"
                className="text-2xl sm:text-[26px] font-black text-slate-900 dark:text-slate-100 leading-tight text-balance"
              >
                {current.headline}
              </h2>
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">{current.body}</p>
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Tappable Step Dots */}
        <div className="flex items-center justify-center gap-1" role="tablist" aria-label="Welcome steps">
          {STEPS.map((s, idx) => (
            <button
              key={s.step}
              type="button"
              role="tab"
              aria-selected={idx === stepIndex}
              aria-label={`Step ${s.step}`}
              onClick={() => {
                playSound('pop');
                setStepIndex(idx);
              }}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
            >
              <span
                className={`h-2.5 rounded-full transition-all duration-300 ${
                  idx === stepIndex
                    ? 'w-8 bg-[#1D4ED8] dark:bg-[#60A5FA]'
                    : 'w-2.5 bg-[#DCE6F8] dark:bg-[#243558]'
                }`}
              />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={goPrev}
              className="chunky-btn chunky-btn-soft px-5 font-extrabold text-sm"
            >
              Back
            </button>
          )}
          <button
            type="button"
            onClick={goNext}
            className="chunky-btn chunky-btn-primary flex-1 font-black text-base inline-flex items-center justify-center gap-2 px-5"
          >
            {isLast ? (
              <>
                <Check className="w-5 h-5 stroke-[3]" aria-hidden="true" />
                <span>Get started</span>
              </>
            ) : (
              <>
                <span>Continue</span>
                <ArrowRight className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </motion.div>
    </div>
  );
};
