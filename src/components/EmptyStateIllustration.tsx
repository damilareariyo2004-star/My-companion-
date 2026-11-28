import React from 'react';
import { Calendar, CalendarCheck2, Mic, Repeat } from 'lucide-react';
import { playSound } from '../services/soundEngine';

interface EmptyStateIllustrationProps {
  variant: 'home' | 'today' | 'routines' | 'history';
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyStateIllustration: React.FC<EmptyStateIllustrationProps> = ({
  variant,
  title,
  description,
  actionLabel,
  onAction,
}) => {
  const Icon =
    variant === 'home'
      ? Mic
      : variant === 'today'
      ? CalendarCheck2
      : variant === 'routines'
      ? Repeat
      : Calendar;

  return (
    <div className="chunky-card p-6 sm:p-8 text-center flex flex-col items-center space-y-4">
      <div className="w-16 h-16 rounded-full bg-[#E3EDFF] border-2 border-[#DCE6F8] text-[#1D4ED8] flex items-center justify-center">
        <Icon className="w-7 h-7" strokeWidth={2.2} aria-hidden="true" />
      </div>

      <div className="space-y-1 max-w-xs">
        <h3 className="text-lg font-black text-slate-900">{title}</h3>
        <p className="text-sm font-bold text-slate-600 leading-relaxed">{description}</p>
      </div>

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onAction();
          }}
          className="chunky-btn chunky-btn-primary font-black text-sm px-6 py-2.5"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
