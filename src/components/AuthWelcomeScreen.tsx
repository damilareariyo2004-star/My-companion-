import React, { useState } from 'react';
import { Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import type { AuthErrorInfo } from '../utils/authErrors';
import { CompanionLogo } from './CompanionLogo';
import { MascotAvatar } from './CompanionMascot';
import { playUiSound } from '../services/soundEngine';
import { primeDotAudioPlayer } from '../services/dotVoice';

interface AuthWelcomeScreenProps {
  isSigningIn: boolean;
  isOnline: boolean;
  authErrorInfo: AuthErrorInfo | null;
  onSignIn: () => Promise<void>;
}

export const AuthWelcomeScreen: React.FC<AuthWelcomeScreenProps> = ({
  isSigningIn,
  isOnline,
  authErrorInfo,
  onSignIn,
}) => {
  const [copiedHost, setCopiedHost] = useState(false);

  return (
    <div
      data-testid="auth-welcome-screen"
      className="relative min-h-[100dvh] overflow-hidden bg-gradient-to-b from-[#FFFFFF] via-[#F4F8FF] to-[#E3EDFF] dark:from-[#0B1220] dark:via-[#0F172A] dark:to-[#131D33] text-slate-900 dark:text-slate-100 flex flex-col justify-between px-5 sm:px-8 py-6 sm:py-10"
    >
      {/* Subtle atmospheric royal-blue glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[540px] h-[540px] rounded-full bg-[#2563EB]/[0.08] dark:bg-[#2563EB]/[0.16] blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-36 left-1/2 -translate-x-1/2 w-[480px] h-[340px] rounded-full bg-[#1D4ED8]/[0.10] dark:bg-[#1D4ED8]/[0.18] blur-3xl"
      />

      {/* Top minimal brand lockup */}
      <motion.header
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-md mx-auto flex items-center justify-center gap-2.5 pt-1"
      >
        <CompanionLogo className="w-8 h-8 rounded-[11px] shadow-sm" />
        <span className="text-sm font-black tracking-tight text-[#1D4ED8] dark:text-[#93C5FD]">Companion</span>
      </motion.header>

      {/* Centerpiece: Softly breathing Dot orb + editorial typography */}
      <main className="relative z-10 w-full max-w-md mx-auto flex-1 flex flex-col items-center justify-center text-center py-8 sm:py-10">
        <div className="relative flex items-center justify-center mb-9">
          {/* Outer atmospheric breathing ring */}
          <motion.span
            aria-hidden="true"
            animate={{ scale: [1, 1.14, 1], opacity: [0.35, 0.14, 0.35] }}
            transition={{ duration: 4.4, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute w-44 h-44 rounded-full bg-[#2563EB]/20 dark:bg-[#3B82F6]/20"
          />
          <motion.span
            aria-hidden="true"
            animate={{ scale: [1, 1.07, 1], opacity: [0.55, 0.28, 0.55] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
            className="absolute w-32 h-32 rounded-full bg-[#1D4ED8]/20 dark:bg-[#3B82F6]/25 border border-[#93C5FD]/60 dark:border-[#60A5FA]/40"
          />
          <motion.div
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut' }}
            className="relative w-24 h-24 rounded-full bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] shadow-[0_14px_34px_rgba(29,78,216,0.34)] ring-4 ring-white dark:ring-[#1E325C] flex items-center justify-center"
          >
            <MascotAvatar mood="idle" tone="white-on-blue" className="w-16 h-16" />
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-3.5 px-2"
        >
          <h1 className="text-[2.25rem] sm:text-[2.75rem] font-black tracking-[-0.03em] leading-[1.05] text-slate-950 dark:text-white">
            Companion
          </h1>
          <p className="text-base sm:text-lg font-bold text-slate-600 dark:text-slate-300 leading-relaxed max-w-xs sm:max-w-sm mx-auto">
            Catch every moment. Move through your day calmly.
          </p>
        </motion.div>
      </main>

      {/* Bottom-anchored Sign-In Action & Subtle Privacy Note */}
      <motion.footer
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-md mx-auto space-y-3.5 pb-safe"
      >
        {!isOnline && (
          <p className="rounded-[14px] bg-white/90 dark:bg-[#131D33]/90 border border-[#BFDBFE] dark:border-[#2A3E66] px-4 py-2.5 text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] text-center shadow-sm">
            Connect to the internet to continue with Google.
          </p>
        )}

        {authErrorInfo && (
          <div
            role="alert"
            data-testid="welcome-auth-error"
            className="rounded-[16px] bg-[#FFF7ED] dark:bg-[#29170F] border-2 border-[#FED7AA] dark:border-[#7C2D12] p-4 space-y-2.5 text-xs shadow-sm"
          >
            <p className="font-black text-[#C2410C] dark:text-[#FDBA74]">{authErrorInfo.title}</p>
            <p className="font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">{authErrorInfo.message}</p>

            {authErrorInfo.actionType === 'unauthorized_domain' && authErrorInfo.hostname && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('tap');
                    if (navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(authErrorInfo.hostname!).then(() => {
                        setCopiedHost(true);
                        setTimeout(() => setCopiedHost(false), 2500);
                      });
                    }
                  }}
                  className="min-h-[44px] rounded-xl bg-white dark:bg-[#192642] border-2 border-[#FED7AA] dark:border-[#7C2D12] px-3 text-xs font-black text-[#C2410C] dark:text-[#FDBA74] inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{copiedHost ? 'Copied domain!' : `Copy ${authErrorInfo.hostname}`}</span>
                </button>
                {authErrorInfo.consoleUrl && (
                  <a
                    href={authErrorInfo.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] rounded-xl bg-[#1D4ED8] text-white px-3 text-xs font-black inline-flex items-center gap-1.5"
                  >
                    <span>Firebase Authorized Domains</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}

            {authErrorInfo.actionType === 'popup_blocked_iframe' && typeof window !== 'undefined' && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] rounded-xl bg-[#1D4ED8] text-white px-3.5 text-xs font-black inline-flex items-center gap-1.5"
              >
                <span>Open Companion in new tab</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={isSigningIn || !isOnline}
          data-testid="welcome-google-signin-btn"
          onClick={() => {
            primeDotAudioPlayer();
            playUiSound('primary');
            void onSignIn();
          }}
          className="chunky-btn chunky-btn-primary w-full min-h-[56px] px-6 text-base font-black flex items-center justify-center gap-3 shadow-[0_6px_0_#1E3A8A,0_14px_28px_rgba(29,78,216,0.24)] disabled:opacity-60"
        >
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#FFFFFF"
              d="M21.35 11.1H12v3.8h5.35c-.45 2.3-2.3 3.85-5.35 3.85a6.5 6.5 0 1 1 0-13c1.65 0 3.15.6 4.25 1.65l2.8-2.8A10.45 10.45 0 0 0 12 1.5C6.2 1.5 1.5 6.2 1.5 12S6.2 22.5 12 22.5c6.05 0 10.05-4.25 10.05-10.2 0-.45-.05-.85-.1-1.2z"
            />
          </svg>
          <span>{isSigningIn ? 'Signing in with Google...' : 'Continue with Google'}</span>
        </button>

        <p className="text-xs font-bold text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5 text-center pt-0.5">
          <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#93C5FD] shrink-0" aria-hidden="true" />
          <span>Private to your Google account · Auto-syncs everywhere</span>
        </p>
      </motion.footer>
    </div>
  );
};
