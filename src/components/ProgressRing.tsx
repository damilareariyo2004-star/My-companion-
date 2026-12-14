import React from 'react';

interface ProgressRingProps {
  completed: number;
  total: number;
  size?: number;
  strokeWidth?: number;
  labelMode?: 'percent' | 'fraction';
}

export const ProgressRing: React.FC<ProgressRingProps> = ({
  completed,
  total,
  size = 84,
  strokeWidth = 8,
  labelMode = 'percent',
}) => {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const offset = circumference * (1 - ratio);
  const allDone = total > 0 && completed >= total;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      aria-label={`${completed} of ${total} finished today`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ring-track)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={`transition-[stroke-dashoffset,color] duration-500 ease-out ${
            allDone ? 'text-[#15803D] dark:text-[#22C55E]' : 'text-[#1D4ED8] dark:text-[#3B82F6]'
          }`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={`${
            labelMode === 'fraction' ? 'text-[11px]' : 'text-lg'
          } font-black tabular-nums leading-none ${
            allDone ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#1D4ED8] dark:text-[#60A5FA]'
          }`}
        >
          {labelMode === 'fraction'
            ? `${completed}/${total}`
            : total === 0
            ? '0%'
            : `${Math.round(ratio * 100)}%`}
        </span>
      </div>
    </div>
  );
};
