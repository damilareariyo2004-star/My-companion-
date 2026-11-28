import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { playSound } from '../services/soundEngine';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          playSound('pop');
          void install();
        }}
        className="chunky-btn chunky-btn-primary inline-flex items-center gap-1.5 px-3.5 text-xs font-black whitespace-nowrap shrink-0"
      >
        <Download className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
        <span>Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            playSound('pop');
            setShowGuide(true);
          }}
          className="chunky-btn chunky-btn-soft inline-flex items-center gap-1.5 px-3 text-xs font-black whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
          <span>Install</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="chunky-card w-full max-w-sm p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 id="ios-install-title" className="text-lg font-black text-slate-900">
                  Add Companion to Home Screen
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    playSound('pop');
                    setShowGuide(false);
                  }}
                  aria-label="Close install instructions"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-[#1D4ED8] hover:bg-[#E3EDFF]"
                >
                  <X className="w-5 h-5" strokeWidth={2.2} />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm font-bold text-slate-600 leading-relaxed list-decimal list-inside">
                <li>Tap the <strong className="text-slate-900">Share</strong> button at the bottom of Safari.</li>
                <li>Scroll down and tap <strong className="text-slate-900">Add to Home Screen</strong>.</li>
                <li>Tap <strong className="text-slate-900">Add</strong> to open Companion like a real app.</li>
              </ol>
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  setShowGuide(false);
                }}
                className="chunky-btn chunky-btn-primary w-full text-sm font-black"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
