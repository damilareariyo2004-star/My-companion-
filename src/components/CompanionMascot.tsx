import React from 'react';
import { Sparkles } from 'lucide-react';

export type MascotMood = 'idle' | 'sleepy' | 'bouncing' | 'celebrating';

interface MascotAvatarProps {
  mood: MascotMood;
  tone?: 'blue-on-white' | 'white-on-blue';
  className?: string;
}

export const MascotAvatar: React.FC<MascotAvatarProps> = ({
  mood,
  tone = 'blue-on-white',
  className = 'w-14 h-14',
}) => {
  const isSleepy = mood === 'sleepy';
  const isBouncing = mood === 'bouncing';
  const isCelebrating = mood === 'celebrating';
  const onBlue = tone === 'white-on-blue';

  const haloOuter = onBlue
    ? '#FFFFFF'
    : isCelebrating
    ? '#DCFCE7'
    : '#DBEAFE';
  const ringStroke = onBlue
    ? '#DBEAFE'
    : isCelebrating
    ? '#15803D'
    : '#1D4ED8';
  const bodyFill = onBlue
    ? '#FFFFFF'
    : isCelebrating
    ? '#15803D'
    : '#1D4ED8';
  const featureStroke = onBlue ? '#1D4ED8' : '#FFFFFF';
  const sleepTextFill = onBlue ? '#DBEAFE' : '#2563EB';

  return (
    <div
      className={`relative shrink-0 flex items-center justify-center ${className} ${
        isBouncing || isCelebrating ? 'animate-mascot-bounce' : 'animate-mascot-float'
      }`}
    >
      <svg viewBox="0 0 80 80" className="w-full h-full overflow-visible" aria-hidden="true">
        <circle
          cx="40"
          cy="42"
          r="33"
          fill={haloOuter}
          opacity={onBlue ? '0.2' : '0.85'}
        />
        <circle
          cx="40"
          cy="42"
          r="25"
          fill={onBlue ? '#FFFFFF' : isCelebrating ? '#15803D' : '#2563EB'}
          opacity={onBlue ? '0.26' : '0.16'}
        />

        <path
          d="M 55 24 A 22 22 0 1 0 55 60"
          fill="none"
          stroke={ringStroke}
          strokeWidth="4.8"
          strokeLinecap="round"
          opacity={onBlue ? '0.68' : '0.32'}
        />

        <circle cx="40" cy="42" r="17" fill={bodyFill} />
        <circle
          cx="34"
          cy="34"
          r="5"
          fill={onBlue ? '#E3EDFF' : '#FFFFFF'}
          opacity={onBlue ? '0.75' : '0.22'}
        />

        {isSleepy ? (
          <>
            <path
              d="M 32 41 Q 34.5 43.5 37 41"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M 43 41 Q 45.5 43.5 48 41"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="40" cy="47.5" r="1.9" fill={featureStroke} opacity="0.8" />
            <text
              x="54"
              y="21"
              fill={sleepTextFill}
              fontSize="10"
              fontWeight="900"
              fontFamily="Nunito, sans-serif"
            >
              z
            </text>
            <text
              x="61"
              y="14"
              fill={sleepTextFill}
              fontSize="8"
              fontWeight="900"
              fontFamily="Nunito, sans-serif"
            >
              z
            </text>
          </>
        ) : isCelebrating || isBouncing ? (
          <>
            <path
              d="M 31.5 41 Q 34.5 37.5 37.5 41"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M 42.5 41 Q 45.5 37.5 48.5 41"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M 33.5 46 Q 40 52.5 46.5 46"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            {isCelebrating && (
              <>
                <circle cx="15" cy="20" r="3" fill="#F97316" />
                <circle cx="65" cy="18" r="2.8" fill="#22C55E" />
                <circle cx="66" cy="58" r="2.5" fill="#F97316" />
              </>
            )}
          </>
        ) : (
          <>
            <circle cx="34.5" cy="40.5" r="2.4" fill={featureStroke} />
            <circle cx="45.5" cy="40.5" r="2.4" fill={featureStroke} />
            <path
              d="M 35.5 46.5 Q 40 50.5 44.5 46.5"
              fill="none"
              stroke={featureStroke}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
    </div>
  );
};

interface CompanionMascotProps {
  mood: MascotMood;
  tip: string;
  variant?: 'hero' | 'card';
}

export const CompanionMascot: React.FC<CompanionMascotProps> = ({
  mood,
  tip,
  variant = 'hero',
}) => {
  const isSleepy = mood === 'sleepy';
  const isBouncing = mood === 'bouncing';
  const isCelebrating = mood === 'celebrating';

  if (variant === 'hero') {
    const hasTip = tip.trim().length > 0;
    return (
      <div
        data-testid="companion-mascot"
        className="flex items-center gap-3.5"
      >
        <MascotAvatar mood={mood} tone="white-on-blue" className="w-14 h-14 sm:w-16 sm:h-16" />

        {hasTip && (
          <div className="relative flex-1 min-w-0">
            {/* Speech Bubble Pointer */}
            <span
              aria-hidden="true"
              className="absolute -left-1.5 top-5 w-3.5 h-3.5 bg-white dark:bg-[#192642] rotate-45 rounded-[3px]"
            />
            <div className="relative rounded-2xl bg-white dark:bg-[#192642] px-4 py-3 shadow-[0_3px_0_#BFDBFE] dark:shadow-[0_3px_0_#243558]">
              <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                {tip}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="companion-mascot"
      className="chunky-card px-4 py-3.5 flex items-center gap-3.5"
    >
      <MascotAvatar mood={mood} tone="blue-on-white" className="w-14 h-14" />

      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1D4ED8] dark:text-[#93C5FD] flex items-center gap-1">
          <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>
            {isCelebrating
              ? 'Grow AI · All done!'
              : isBouncing
              ? 'Grow AI · Way to go!'
              : isSleepy
              ? 'Grow AI · Winding down'
              : 'Grow AI'}
          </span>
        </p>
        <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug">{tip}</p>
      </div>
    </div>
  );
};
