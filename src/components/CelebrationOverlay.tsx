import React from 'react';
import { Award, Check, Trophy } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { triggerAppVibration } from '../services/soundEngine';

export interface CelebrationState {
  id: number;
  kind: 'item' | 'all' | 'milestone';
  label: string;
  milestoneDays?: number;
}

export function triggerHaptic(kind: 'item' | 'all' | 'milestone'): void {
  triggerAppVibration(kind);
}

const CONFETTI_PARTICLES = [
  { tx: '-110px', ty: '-82px', rot: '-160deg', color: '#15803D', w: 10, h: 10, round: false },
  { tx: '-74px', ty: '-105px', rot: '110deg', color: '#1D4ED8', w: 8, h: 14, round: false },
  { tx: '-34px', ty: '-118px', rot: '-90deg', color: '#F59E0B', w: 10, h: 10, round: true },
  { tx: '12px', ty: '-124px', rot: '140deg', color: '#2563EB', w: 12, h: 7, round: false },
  { tx: '54px', ty: '-112px', rot: '-125deg', color: '#15803D', w: 9, h: 9, round: true },
  { tx: '96px', ty: '-88px', rot: '170deg', color: '#F97316', w: 10, h: 12, round: false },
  { tx: '-132px', ty: '-36px', rot: '85deg', color: '#60A5FA', w: 11, h: 7, round: false },
  { tx: '132px', ty: '-38px', rot: '-95deg', color: '#E11D48', w: 9, h: 9, round: true },
  { tx: '-98px', ty: '28px', rot: '150deg', color: '#F59E0B', w: 8, h: 12, round: false },
  { tx: '98px', ty: '26px', rot: '-140deg', color: '#1D4ED8', w: 10, h: 10, round: false },
  { tx: '-56px', ty: '42px', rot: '-110deg', color: '#4ADE80', w: 8, h: 8, round: true },
  { tx: '58px', ty: '40px', rot: '130deg', color: '#60A5FA', w: 11, h: 7, round: false },
  { tx: '-150px', ty: '-68px', rot: '200deg', color: '#F97316', w: 9, h: 9, round: false },
  { tx: '152px', ty: '-66px', rot: '-190deg', color: '#4ADE80', w: 10, h: 8, round: true },
  { tx: '-16px', ty: '-94px', rot: '95deg', color: '#E11D48', w: 8, h: 12, round: false },
  { tx: '32px', ty: '-92px', rot: '-130deg', color: '#F59E0B', w: 9, h: 9, round: false },
];

interface CelebrationOverlayProps {
  celebration: CelebrationState | null;
}

export const CelebrationOverlay: React.FC<CelebrationOverlayProps> = ({ celebration }) => {
  return (
    <AnimatePresence>
      {celebration && (
        <motion.div
          key={celebration.id}
          initial={{ opacity: 0, y: 20, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.95 }}
          transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
          role="status"
          aria-live="polite"
          data-testid="celebration-confetti-overlay"
          className="fixed bottom-28 md:bottom-8 left-1/2 -translate-x-1/2 z-50 pointer-events-none"
        >
          <div className="relative">
            {CONFETTI_PARTICLES.slice(0, celebration.kind === 'item' ? 12 : 16).map((p, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                data-testid="confetti-piece"
                style={
                  {
                    '--tx': p.tx,
                    '--ty': p.ty,
                    '--rot': p.rot,
                    backgroundColor: p.color,
                    width: `${p.w}px`,
                    height: `${p.h}px`,
                    borderRadius: p.round ? '9999px' : '3px',
                  } as React.CSSProperties
                }
                className="animate-confetti-piece absolute left-1/2 top-1/2"
              />
            ))}

            {celebration.kind === 'milestone' ? (
              <div className="rounded-[18px] bg-[#1D4ED8] border-2 border-[#1E40AF] shadow-[0_4px_0_#1E3A8A] text-white px-5 py-3.5 flex items-center gap-3 whitespace-nowrap">
                <div className="w-9 h-9 rounded-[14px] bg-white/20 flex items-center justify-center shrink-0">
                  <Award className="w-5 h-5 text-white" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-black leading-tight">
                    {celebration.milestoneDays}-day streak milestone!
                  </p>
                  <p className="text-xs text-[#E3EDFF] font-bold">{celebration.label}</p>
                </div>
              </div>
            ) : celebration.kind === 'all' ? (
              <div className="rounded-[18px] bg-[#15803D] border-2 border-[#166534] shadow-[0_4px_0_#14532D] text-white px-5 py-3.5 flex items-center gap-3 whitespace-nowrap">
                <div className="w-9 h-9 rounded-[14px] bg-white/20 flex items-center justify-center shrink-0">
                  <Trophy className="w-4 h-4 text-white" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-black leading-tight">Everything done for today!</p>
                  <p className="text-xs text-white/90 font-bold">{celebration.label}</p>
                </div>
              </div>
            ) : (
              <div className="rounded-[18px] bg-[#15803D] border-2 border-[#166534] shadow-[0_4px_0_#14532D] text-white px-4 py-2.5 flex items-center gap-2.5 whitespace-nowrap">
                <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                </div>
                <span className="text-sm font-black">{celebration.label}</span>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
