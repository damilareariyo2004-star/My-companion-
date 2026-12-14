import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { CompanionLogo } from './CompanionLogo';

interface SplashScreenProps {
  onComplete: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFadingOut(true), 3100);
    const doneTimer = setTimeout(() => onComplete(), 3500);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <motion.div
      data-testid="splash-screen"
      initial={{ opacity: 1 }}
      animate={{ opacity: fadingOut ? 0 : 1 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      onClick={() => onComplete()}
      role="status"
      aria-label="Companion loading"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-b from-[#DCEBFF] via-[#EFF6FF] to-white dark:from-[#0B1220] dark:via-[#0F172A] dark:to-[#131D33] px-6 cursor-pointer select-none"
    >
      <div className="flex flex-col items-center text-center space-y-6">
        <motion.div
          initial={{ scale: 0.86, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-[30px] shadow-[0_8px_0_#1E3A8A,0_24px_48px_-12px_rgba(29,78,216,0.38)]"
        >
          <CompanionLogo className="w-24 h-24 sm:w-28 sm:h-28" animated />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.65, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-1.5"
        >
          <p className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white">
            Companion
          </p>
          <p className="text-base font-extrabold text-[#1D4ED8] dark:text-[#93C5FD]">
            Catch every moment
          </p>
        </motion.div>
      </div>
    </motion.div>
  );
};
