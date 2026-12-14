import React from 'react';
import { HelpCircle, PlayCircle, X } from 'lucide-react';
import type { AppTab } from '../types/companion';
import { playSound } from '../services/soundEngine';

interface ScreenHelpModalProps {
  open: boolean;
  tab: AppTab;
  onClose: () => void;
  onReplayTour: () => void;
}

const HELP_CONTENT: Record<
  AppTab,
  { title: string; summary: string; points: string[] }
> = {
  capture: {
    title: 'How Home works',
    summary: 'Save any thought, task, or timed reminder in seconds.',
    points: [
      'Tap the big white microphone to speak, or tap "or type instead".',
      'Say or write naturally like “in 1 hour” or “tomorrow at 7am” — Companion sets the exact clock time.',
      'Your Next up card (with today’s progress ring) and Your streak card sit right underneath.',
    ],
  },
  today: {
    title: 'How Today works',
    summary: 'Switch between Day, Week, and Month to plan at any scale.',
    points: [
      'In Day: check in with your 5 mood faces, tick off Quick wins, and follow your timeline.',
      'In Week: jot down what you are grateful for, set Week goals, and open Brain Dump anytime.',
      'In Month: pick up to 10 big goals by typing or speaking.',
    ],
  },
  'brain-dump': {
    title: 'How Brain Dump works',
    summary: 'Capture everything on your mind and sort it into 8 weekly cards.',
    points: [
      'Use Quick capture to add thoughts to Unsorted, or tap any category chip.',
      'Items placed in Top 3 for this week stay inside Brain Dump with no clock alarm — tap Do today anytime to copy one to Today.',
      'Items in Things I need to schedule include a Set time button to become timed reminders.',
    ],
  },
  routines: {
    title: 'How Routines work',
    summary: 'Build daily habits, run a 30-day challenge, and rest on Sundays.',
    points: [
      'Add a daily habit, pick its time, and respond Done or Snooze when Companion checks in.',
      'Start a 30-Day Challenge with your "why" and fill today’s circle as you go.',
      'Sunday is Rest day by default so taking a breather never breaks your streak.',
    ],
  },
  progress: {
    title: 'How Progress works',
    summary: 'Track your weekly momentum, routine streaks, and milestone badges.',
    points: [
      'See how many tasks and routines you finished this week compared to last week.',
      'Check your daily Mon–Sun bars to spot your strongest days.',
      'Collect 3, 7, 14, 30, and 100-day milestone badges on every routine.',
    ],
  },
  settings: {
    title: 'How Settings works',
    summary: 'Adjust alerts, sounds, Sunday rest, backup, and phone install.',
    points: [
      'Turn on phone reminders and pick when your Morning summary, Plan tomorrow, Sunday reset, and Month goals arrive.',
      'Control Sound, Vibration, Volume, and Alarm style for Vital tasks.',
      'Back up to Google anytime or install Companion to your home screen for offline use.',
    ],
  },
};

export const ScreenHelpModal: React.FC<ScreenHelpModalProps> = ({
  open,
  tab,
  onClose,
  onReplayTour,
}) => {
  if (!open) return null;
  const info = HELP_CONTENT[tab];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="screen-help-title"
    >
      <div className="chunky-card w-full max-w-md p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <h2 id="screen-help-title" className="text-lg font-black text-slate-900 dark:text-slate-100">
                {info.title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold">{info.summary}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onClose();
            }}
            aria-label="Close help"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-slate-600 dark:text-slate-300 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] transition shrink-0"
          >
            <X className="w-5 h-5" strokeWidth={2.2} />
          </button>
        </div>

        <ol className="space-y-3">
          {info.points.map((point, idx) => (
            <li
              key={idx}
              className="companion-subcard flex items-start gap-3 p-3.5 text-sm font-semibold text-slate-700 dark:text-slate-200 leading-relaxed"
            >
              <span className="w-6 h-6 rounded-full bg-[#1D4ED8] text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                {idx + 1}
              </span>
              <span>{point}</span>
            </li>
          ))}
        </ol>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onClose();
              onReplayTour();
            }}
            className="chunky-btn chunky-btn-soft flex-1 font-extrabold text-sm px-4 inline-flex items-center justify-center gap-2"
          >
            <PlayCircle className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>View welcome tour</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onClose();
            }}
            className="chunky-btn chunky-btn-primary flex-1 font-black text-sm px-4"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
