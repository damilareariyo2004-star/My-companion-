import React from 'react';
import { BellRing, Check, Clock, ShieldAlert } from 'lucide-react';
import type { ReminderItem } from '../types/companion';
import { formatClockTime, formatOverdueDuration } from '../utils/routineEngine';
import { CompanionMascot } from './CompanionMascot';

interface VitalAlarmOverlayProps {
  reminder: ReminderItem | null;
  nowTick: number;
  onDone: (id: string) => void;
  onSnooze15: (reminder: ReminderItem) => void;
  onOpenSnooze: (reminder: ReminderItem) => void;
}

export const VitalAlarmOverlay: React.FC<VitalAlarmOverlayProps> = ({
  reminder,
  nowTick,
  onDone,
  onSnooze15,
  onOpenSnooze,
}) => {
  if (!reminder) return null;

  const isOverdue = nowTick - reminder.dueAtMs >= 60_000;
  const subStatus = isOverdue
    ? formatOverdueDuration(reminder.dueAtMs, nowTick)
    : `Due at ${formatClockTime(reminder.dueAtMs)}`;

  return (
    <div
      data-testid="vital-alarm-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="vital-alarm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 dark:bg-black/75 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-md rounded-[20px] bg-white dark:bg-[#131D33] border-2 border-[#FED7AA] dark:border-[#7C2D12] shadow-[0_4px_0_#FDBA74] dark:shadow-[0_4px_0_#7C2D12] overflow-hidden">
        <div className="bg-[#C2410C] text-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-black uppercase tracking-wider">
              <BellRing className="w-4 h-4 animate-bounce" strokeWidth={2.2} aria-hidden="true" />
              <span>Vital Alarm</span>
            </span>
            <span className="rounded-full bg-white dark:bg-[#192642] text-[#C2410C] dark:text-[#FDBA74] px-3 py-1 text-xs font-black">
              {subStatus}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <CompanionMascot
              mood="bouncing"
              tip="Tap Mark Done or Snooze when ready."
              variant="hero"
            />
          </div>

          <div className="space-y-1">
            <p className="text-xs font-extrabold text-[#FFEDD5] uppercase tracking-wider flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              <span>Alarm: {reminder.title}</span>
            </p>
            <h2 id="vital-alarm-title" className="text-2xl font-black leading-tight break-words">
              {reminder.title}
            </h2>
          </div>
        </div>

        <div className="p-6 space-y-3 bg-white dark:bg-[#131D33]">
          <button
            type="button"
            onClick={() => onDone(reminder.id)}
            className="chunky-btn chunky-btn-done w-full text-base font-black flex items-center justify-center gap-2"
          >
            <Check className="w-5 h-5 stroke-[3]" aria-hidden="true" />
            <span>Mark Done</span>
          </button>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onSnooze15(reminder)}
              className="chunky-btn chunky-btn-soft text-xs font-black flex items-center justify-center gap-1.5"
            >
              <Clock className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              <span>Snooze 15 min</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenSnooze(reminder)}
              className="chunky-btn chunky-btn-soft text-xs font-black"
            >
              Other snooze...
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
