import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { playUiSound } from '../services/soundEngine';
import { CompanionLogo } from './CompanionLogo';

const InstallGuideSheet: React.FC<{
  open: boolean;
  isIOS: boolean;
  onClose: () => void;
}> = ({ open, isIOS, onClose }) => (
  <AnimatePresence>
    {open && (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-3 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwa-install-sheet-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            playUiSound('drawerClose');
            onClose();
          }
        }}
      >
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 18, scale: 0.98 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="chunky-card w-full max-w-sm p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <CompanionLogo className="w-9 h-9 rounded-[12px] shrink-0" />
              <div className="min-w-0">
                <h2 id="pwa-install-sheet-title" className="text-base font-black text-slate-900 dark:text-slate-100">
                  {isIOS ? 'Add Companion to Home Screen' : 'Install Companion on your phone'}
                </h2>
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Opens fullscreen like a native app
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                playUiSound('drawerClose');
                onClose();
              }}
              aria-label="Close install instructions"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-[14px] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C] shrink-0 transition"
            >
              <X className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>

          {isIOS ? (
            <ol className="space-y-2.5">
              <li className="companion-subcard px-3.5 py-3 flex items-center gap-3">
                <span className="w-7 h-7 rounded-full bg-[#1D4ED8] text-white text-xs font-black flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug flex-1">
                  Tap the <strong className="text-slate-900 dark:text-slate-100">Share</strong> button at the bottom of Safari
                </span>
                <Share className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </li>
              <li className="companion-subcard px-3.5 py-3 flex items-center gap-3">
                <span className="w-7 h-7 rounded-full bg-[#1D4ED8] text-white text-xs font-black flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug flex-1">
                  Tap <strong className="text-slate-900 dark:text-slate-100">“Add to Home Screen”</strong>
                </span>
                <PlusSquare className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </li>
            </ol>
          ) : (
            <ol className="space-y-2.5">
              <li className="companion-subcard px-3.5 py-3 flex items-center gap-3">
                <span className="w-7 h-7 rounded-full bg-[#1D4ED8] text-white text-xs font-black flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug flex-1">
                  Tap the browser <strong className="text-slate-900 dark:text-slate-100">Menu</strong> button
                </span>
                <MoreVertical className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </li>
              <li className="companion-subcard px-3.5 py-3 flex items-center gap-3">
                <span className="w-7 h-7 rounded-full bg-[#1D4ED8] text-white text-xs font-black flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200 leading-snug flex-1">
                  Tap <strong className="text-slate-900 dark:text-slate-100">“Install app”</strong> or{' '}
                  <strong className="text-slate-900 dark:text-slate-100">“Add to Home screen”</strong>
                </span>
                <Download className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </li>
            </ol>
          )}

          <button
            type="button"
            onClick={() => {
              playUiSound('primary');
              onClose();
            }}
            className="chunky-btn chunky-btn-primary w-full min-h-[48px] text-sm font-black"
          >
            Got it
          </button>
        </motion.div>
      </motion.div>
    )}
  </AnimatePresence>
);

export const InstallCompanionBanner: React.FC = () => {
  const { isInstallable, isInstalled, isIOSSafari, showBanner, install, dismissBanner } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <AnimatePresence>
        {showBanner && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            data-testid="install-companion-banner"
            className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-3"
          >
            <div className="chunky-card border-2 border-[#BFDBFE] dark:border-[#2A3E66] px-3.5 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2.5 shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <CompanionLogo className="w-9 h-9 rounded-[11px] shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">Install Companion</p>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                    {isIOSSafari
                      ? 'Add to your iPhone Home Screen'
                      : 'Open fullscreen & get instant alerts'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="banner-install-btn"
                  onClick={() => {
                    playUiSound('primary');
                    if (isInstallable) {
                      void install();
                    } else {
                      setShowGuide(true);
                    }
                  }}
                  className="chunky-btn chunky-btn-primary min-h-[44px] px-3.5 text-xs font-black inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {isInstallable ? (
                    <Download className="w-3.5 h-3.5" strokeWidth={2.4} aria-hidden="true" />
                  ) : (
                    <Smartphone className="w-3.5 h-3.5" strokeWidth={2.4} aria-hidden="true" />
                  )}
                  <span>Install App</span>
                </button>

                <button
                  type="button"
                  data-testid="banner-install-dismiss"
                  onClick={() => {
                    playUiSound('drawerClose');
                    dismissBanner();
                  }}
                  aria-label="Dismiss install banner"
                  className="min-w-[44px] min-h-[44px] rounded-[12px] flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-[#F0F6FF] dark:hover:bg-[#1E325C] hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] transition"
                >
                  <X className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <InstallGuideSheet open={showGuide} isIOS={isIOSSafari} onClose={() => setShowGuide(false)} />
    </>
  );
};

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <div
        data-testid="settings-installed-badge"
        className="inline-flex items-center gap-2 rounded-[14px] bg-[#DCFCE7] dark:bg-[#14532D] border border-[#BBF7D0] dark:border-[#166534] px-3.5 py-2 text-xs font-black text-[#15803D] dark:text-[#86EFAC]"
      >
        <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
        <span>Installed on this device</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="settings-install-btn"
        onClick={() => {
          playUiSound('primary');
          if (isInstallable) {
            void install();
          } else {
            setShowGuide(true);
          }
        }}
        className={`chunky-btn min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-xs font-black whitespace-nowrap shrink-0 ${
          isInstallable || isIOS ? 'chunky-btn-primary' : 'chunky-btn-soft'
        }`}
      >
        {isInstallable ? (
          <Download className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
        ) : (
          <Smartphone className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
        )}
        <span>{isInstallable ? 'Install App' : 'Install Companion on your phone'}</span>
      </button>

      <InstallGuideSheet open={showGuide} isIOS={isIOS} onClose={() => setShowGuide(false)} />
    </>
  );
};
