import React from 'react';

interface CompanionLogoProps {
  className?: string;
  animated?: boolean;
}

export const CompanionLogo: React.FC<CompanionLogoProps> = ({
  className = 'w-8 h-8',
  animated = false,
}) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      className={className}
      aria-hidden="true"
    >
      <rect width="512" height="512" rx="120" fill="#1D4ED8" />
      <g transform="translate(241,256) scale(3.6)">
        <circle
          cx="43"
          cy="0"
          r="14.5"
          fill="#fff"
          opacity=".28"
          className={animated ? 'animate-pulse-dot' : undefined}
        />
        <path
          d="M31.5 -24.6A40 40 0 1 0 31.5 24.6"
          fill="none"
          stroke="#DBEAFE"
          strokeWidth="15"
          strokeLinecap="round"
          className={animated ? 'animate-draw-ring' : undefined}
        />
        <circle cx="43" cy="0" r="7.2" fill="#fff" />
      </g>
    </svg>
  );
};
