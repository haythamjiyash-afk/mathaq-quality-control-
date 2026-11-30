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
  const [imgFailed, setImgFailed] = useState(false);

  const imgBoxCls =
    size === 'lg'
      ? 'w-20 h-20 rounded-2xl'
      : size === 'sm'
        ? 'w-9 h-9 rounded-lg'
        : 'w-11 h-11 rounded-xl';

  const titleCls =
    size === 'lg'
      ? 'text-xl sm:text-2xl'
      : size === 'sm'
        ? 'text-sm'
        : 'text-base';

  const textPrimary = variant === 'dark' ? 'text-[#FAF7F0]' : 'text-[#3B1E10]';
  const textAccent = variant === 'dark' ? 'text-[#E5A93B]' : 'text-[#9E1B2B]';
  const textSub = variant === 'dark' ? 'text-[#E6DCC8]/85' : 'text-[#6B4B3A]';

  return (
    <div className="flex items-center gap-3 min-w-0">
      <div
        className={`${imgBoxCls} overflow-hidden shrink-0 border-2 border-[#C88A1E]/70 bg-[#FAF7F0] shadow-sm flex items-center justify-center`}
      >
        {!imgFailed ? (
          <img
            src={`${import.meta.env.BASE_URL}assets/aistudio/IMG_2026-07-04-13-50-14-125_c0c8994b.jpg`}
            alt="شعار إنتاج المذاق — مطاعم المذاق اليمني"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover object-center scale-110"
          />
        ) : (
          <img
            src={`${import.meta.env.BASE_URL}icon.svg`}
            alt="شعار إنتاج المذاق — مطاعم المذاق اليمني"
            className="w-full h-full object-contain"
          />
        )}
      </div>

      <div className="min-w-0">
        <div className={`${titleCls} font-extrabold font-display leading-tight truncate ${textPrimary}`}>
          إنتاج المذاق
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
