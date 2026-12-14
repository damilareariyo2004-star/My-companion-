import React, { useState } from 'react';
import { Clock, Moon, Sparkles, Sun, X } from 'lucide-react';
import { getSmartSnoozeSuggestion, getSnoozePresets } from '../utils/routineEngine';
import { playUiSound } from '../services/soundEngine';

export interface SnoozeTarget {
  kind: 'reminder' | 'routine' | 'brain_dump';
  id: string;
  title: string;
  defaultMinutes?: number;
  currentSnoozeCount?: number;
}

interface SnoozeModalProps {
  target: SnoozeTarget | null;
  snoozeUsageCounts?: Record<string, number>;
  onClose: () => void;
  onConfirmSnooze: (target: SnoozeTarget, untilMs: number, minutesBucket: number) => void;
}

export const SnoozeModal: React.FC<SnoozeModalProps> = ({
  target,
  snoozeUsageCounts,
  onClose,
  onConfirmSnooze,
}) => {
  const [customMinutes, setCustomMinutes] = useState('20');
  const [showCustom, setShowCustom] = useState(false);

  if (!target) return null;

  const nowMs = Date.now();
  const usualMinutes = target.defaultMinutes ?? getSmartSnoozeSuggestion(snoozeUsageCounts, 15);
  const usualUntilMs = nowMs + usualMinutes * 60_000;
  const presets = getSnoozePresets(nowMs);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.min(1440, Math.max(1, parseInt(customMinutes, 10) || 15));
    onConfirmSnooze(target, nowMs + mins * 60_000, mins);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="snooze-modal-title"
    >
      <div className="chunky-card w-full max-w-md p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-wider text-[#1D4ED8] dark:text-[#93C5FD]">
              {target.kind === 'brain_dump'
                ? 'Snooze brain dump note'
                : target.kind === 'routine'
                ? 'Snooze routine'
                : 'Snooze reminder'}
            </p>
            <h2 id="snooze-modal-title" className="text-lg font-black text-slate-900 dark:text-slate-100 truncate">
              {target.title}
            </h2>
            {(target.currentSnoozeCount ?? 0) > 0 && (
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Snoozed {target.currentSnoozeCount}{' '}
                {target.currentSnoozeCount === 1 ? 'time' : 'times'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              playUiSound('drawerClose');
              onClose();
            }}
            aria-label="Close snooze options"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] transition shrink-0"
          >
            <X className="w-5 h-5" strokeWidth={2.2} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onConfirmSnooze(target, usualUntilMs, usualMinutes)}
          className="chunky-btn chunky-btn-primary w-full px-4 py-3 flex items-center justify-between"
        >
          <span className="inline-flex items-center gap-2 text-sm font-black">
            <Sparkles className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Your usual: {usualMinutes} min</span>
          </span>
          <span className="text-xs font-bold text-[#E3EDFF] tabular-nums">
            Until {new Date(usualUntilMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onConfirmSnooze(target, preset.targetMs, preset.minutesBucket)}
              className="chunky-btn chunky-btn-soft px-3.5 py-2.5 text-left flex flex-col justify-center"
            >
              <span className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                {preset.id === 'tonight' ? (
                  <Moon className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
                ) : preset.id === 'tomorrow' ? (
                  <Sun className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
                )}
                <span>{preset.label}</span>
              </span>
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums pl-5">
                {preset.sublabel}
              </span>
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              playUiSound('chip');
              setShowCustom((v) => !v);
            }}
            className={`chunky-btn border-2 px-3.5 py-2.5 text-left flex flex-col justify-center ${
              showCustom
                ? 'bg-[#E3EDFF] dark:bg-[#1E325C] border-[#1D4ED8] dark:border-[#60A5FA] shadow-[0_4px_0_#93C5FD] dark:shadow-[0_4px_0_#1D4ED8]'
                : 'chunky-btn-soft'
            }`}
          >
            <span className="text-sm font-black text-[#1D4ED8] dark:text-[#93C5FD]">Custom</span>
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Pick exact minutes</span>
          </button>
        </div>

        {showCustom && (
          <form onSubmit={handleCustomSubmit} className="flex items-center gap-2 pt-1">
            <label htmlFor="custom-snooze-mins" className="sr-only">
              Custom snooze minutes
            </label>
            <input
              id="custom-snooze-mins"
              type="number"
              min={1}
              max={1440}
              value={customMinutes}
              onChange={(e) => setCustomMinutes(e.target.value)}
              className="companion-input w-28 min-h-[44px] px-3 py-2 text-base font-black tabular-nums"
            />
            <span className="text-xs font-extrabold text-slate-600 dark:text-slate-300">minutes</span>
            <button
              type="submit"
              className="chunky-btn chunky-btn-primary ml-auto px-4 py-2 text-xs font-black"
            >
              Set snooze
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
