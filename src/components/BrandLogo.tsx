import React, { useState } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'light' | 'dark';
  showSubtitle?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  variant = 'light',
  showSubtitle = true,
}) => {
  const [svgFailed, setSvgFailed] = useState(false);

  const imgBoxCls =
    size === 'lg'
      ? 'w-20 h-20 rounded-2xl'
      : size === 'sm'
        ? 'w-9 h-9 rounded-xl'
        : 'w-11 h-11 rounded-xl';

  const titleCls =
    size === 'lg'
      ? 'text-xl sm:text-2xl'
      : size === 'sm'
        ? 'text-sm'
        : 'text-base';

  const textPrimary = variant === 'dark' ? 'text-[#FAF3E3]' : 'text-[#3A1214]';
  const textAccent = variant === 'dark' ? 'text-[#F7D070]' : 'text-[#8E1422]';
  const textSub = variant === 'dark' ? 'text-[#F3E2C1]/85' : 'text-[#6E4B35]';

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        className={`${imgBoxCls} overflow-hidden shrink-0 border-2 border-[#D8A33E]/80 bg-gradient-to-b from-[#FFFDF8] to-[#F7E9CE] shadow-sm flex items-center justify-center p-1`}
      >
        {!svgFailed ? (
          <img
            src={`${import.meta.env.BASE_URL}icon.svg`}
            alt="شعار إنتاج المذاق — مطاعم المذاق اليمني"
            onError={() => setSvgFailed(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <svg
            viewBox="0 0 64 64"
            className="w-full h-full"
            aria-label="شعار قبعة الطاهي — مطاعم المذاق اليمني"
            role="img"
          >
            <path
              d="M20 26c0-6.6 5.4-12 12-12 4.1 0 7.8 2.1 10 5.3 1.4-.8 3-1.3 4.7-1.3 5.1 0 9.3 4.2 9.3 9.3 0 4.4-3.1 8.1-7.2 9v5.7H15.2v-5.7C11.1 34.4 8 30.7 8 26.3c0-5.1 4.2-9.3 9.3-9.3 1 0 1.9.2 2.7.5"
              fill="#D99B26"
            />
            <rect
              x="15"
              y="44"
              width="34"
              height="7"
              rx="3"
              fill="#8E1422"
            />
            <path
              d="M12 54c12 4.5 28 4.5 40 0"
              stroke="#C88A1E"
              strokeWidth="2.5"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        )}
      </div>

      <div className="min-w-0">
        <div className={`${titleCls} font-extrabold font-display leading-tight truncate ${textPrimary}`}>
          {variant === 'light' && size === 'sm' && !showSubtitle
            ? 'مطاعم المذاق اليمني'
            : 'إنتاج المذاق'}
        </div>
        {showSubtitle && (
          <div className="flex items-center gap-1.5 text-[11px] leading-tight truncate mt-0.5">
            <span className={`font-semibold ${textAccent}`}>فريق الإنتاج</span>
            <span className={textSub} aria-hidden="true">·</span>
            <span className={textSub}>مطاعم المذاق اليمني</span>
          </div>
        )}
      </div>
    </div>
  );
};
