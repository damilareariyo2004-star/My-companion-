import React, { useState } from 'react';
import { ListTodo, MessageSquare, Sparkles, X } from 'lucide-react';
import type { CompressedImageResult } from '../utils/imageCompress';
import { MascotAvatar } from './CompanionMascot';
import { playUiSound } from '../services/soundEngine';
import { primeDotAudioPlayer } from '../services/dotVoice';

interface ImageActionCardProps {
  image: CompressedImageResult | null;
  isBusy?: boolean;
  onSaveTasksAndNotes: (image: CompressedImageResult) => Promise<void> | void;
  onHelpWithThis: (image: CompressedImageResult, note: string) => Promise<void> | void;
  onCancel: () => void;
}

export const ImageActionCard: React.FC<ImageActionCardProps> = ({
  image,
  isBusy = false,
  onSaveTasksAndNotes,
  onHelpWithThis,
  onCancel,
}) => {
  const [question, setQuestion] = useState('');

  if (!image) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="What should Grow AI do with this image?"
      data-testid="image-action-modal"
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="chunky-card w-full sm:max-w-md rounded-b-none sm:rounded-[26px] rounded-t-[26px] shadow-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <MascotAvatar mood="bouncing" tone="blue-on-white" className="w-10 h-10" />
            <div className="min-w-0">
              <p className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Grow AI · Photo ready</span>
              </p>
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100 truncate">
                What would you like me to do?
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playUiSound('drawerClose');
              onCancel();
            }}
            aria-label="Cancel photo upload"
            className="min-w-[44px] min-h-[44px] rounded-full border-2 border-[#DCE6F8] dark:border-[#243558] text-slate-600 dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] flex items-center justify-center shrink-0 transition"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="companion-subcard rounded-[18px] p-2 flex items-center justify-center max-h-56 overflow-hidden">
          <img
            src={image.dataUrl}
            alt="Uploaded notebook or screenshot preview"
            className="max-h-52 w-auto rounded-[12px] object-contain"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="image-help-note" className="block text-xs font-extrabold text-slate-600 dark:text-slate-300">
            Optional note for Grow AI (e.g. “Explain #2” or “Reply kindly”)
          </label>
          <input
            id="image-help-note"
            type="text"
            maxLength={240}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Leave blank to read the whole page..."
            className="companion-input w-full min-h-[44px] px-3.5 py-2 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            disabled={isBusy}
            data-testid="image-action-save-tasks"
            onClick={() => {
              primeDotAudioPlayer();
              playUiSound('primary');
              void onSaveTasksAndNotes(image);
            }}
            className="chunky-btn chunky-btn-primary w-full min-h-[48px] px-4 text-sm font-black inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <ListTodo className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>{isBusy ? 'Reading page...' : 'Save tasks & notes'}</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            data-testid="image-action-help-me"
            onClick={() => {
              primeDotAudioPlayer();
              playUiSound('primary');
              void onHelpWithThis(image, question.trim());
            }}
            className="chunky-btn chunky-btn-soft w-full min-h-[48px] px-4 text-sm font-black text-[#1D4ED8] dark:text-[#93C5FD] inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <MessageSquare className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span>Help me with this (Ask Grow AI)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
