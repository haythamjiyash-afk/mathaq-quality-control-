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

  const badgeBoxCls =
    size === 'lg'
      ? 'w-28 h-24 sm:w-32 sm:h-28 rounded-2xl'
      : size === 'sm'
        ? 'w-12 h-11 rounded-xl'
        : 'w-16 h-14 rounded-xl';

  const titleCls =
    size === 'lg'
      ? 'text-xl sm:text-2xl'
      : size === 'sm'
        ? 'text-sm'
        : 'text-base';

  const textPrimary = variant === 'dark' ? 'text-[#FAF3E3]' : 'text-[#2A140B]';
  const textAccent = variant === 'dark' ? 'text-[#F7D070]' : 'text-[#D61C24]';
  const textSub = variant === 'dark' ? 'text-[#F3E2C1]/85' : 'text-[#6A4A38]';

  const renderEmblemSvg = () => (
    <svg
      viewBox="0 0 180 130"
      className="w-full h-full"
      aria-label="شعار المذاق اليمني — Al Mathaq AL yemeni"
      role="img"
    >
      {/* الغطاء الأحمر المقبب */}
      <path
        d="M52 54 C52 24, 128 24, 128 54 Z"
        fill="#D61C24"
      />
      {/* مقبض الغطاء */}
      <path
        d="M84 26 L80 18 L100 18 L96 26 Z"
        fill="#D61C24"
      />
      {/* خطوط إضاءة على الغطاء الأحمر */}
      <path
        d="M66 51 C67 34, 77 29, 84 29 M80 51 C81 33, 87 29, 90 29 M96 51 C96 33, 98 29, 98 29 M111 51 C109 34, 102 29, 96 29"
        stroke="#FFF8EA"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
        opacity="0.85"
      />

      {/* قطعة اللحم / المندي الذهبية البارزة */}
      <path
        d="M46 58 C68 53, 108 53, 134 57 L134 74 L46 74 Z"
        fill="#F28C00"
      />
      <path
        d="M52 55 L31 46 C27 44, 23 48, 25 52 L48 63 Z"
        fill="#F5A623"
      />
      <circle cx="27" cy="49" r="3.5" fill="#FFF8EA" opacity="0.7" />
      <path
        d="M58 65 C74 60, 96 61, 106 66 C94 71, 72 71, 58 65 Z"
        stroke="#FFF8EA"
        strokeWidth="2.2"
        fill="none"
        opacity="0.8"
      />

      {/* وعاء الطهي الداكن */}
      <path
        d="M36 74 L144 74 C149 74, 151 79, 145 82 L136 85 L131 104 L49 104 L44 85 L35 82 C29 79, 31 74, 36 74 Z"
        fill="#4D4A48"
      />
      <path
        d="M55 82 H74 M56 89 H72 M58 96 H70 M124 81 V94 H114"
        stroke="#F5EFE6"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
        opacity="0.75"
      />

      {/* عبارة المذاق اليمني باللون الأحمر */}
      <text
        x="90"
        y="117"
        textAnchor="middle"
        fill="#D61C24"
        fontSize="13"
        fontWeight="800"
        fontFamily="Tahoma, Arial, sans-serif"
      >
        المذاق اليمني
      </text>

      {/* عبارة Al Mathaq AL yemeni باللون الذهبي */}
      <text
        x="90"
        y="128"
        textAnchor="middle"
        fill="#E08E00"
        fontSize="9.5"
        fontWeight="700"
        fontFamily="Arial, sans-serif"
      >
        Al Mathaq AL yemeni
      </text>
    </svg>
  );

  return (
    <div className="flex items-center gap-3 min-w-0">
      <div
        className={`${badgeBoxCls} overflow-hidden shrink-0 border border-[#E6D4B2] bg-[#FAF5EB] shadow-xs flex items-center justify-center p-1.5`}
      >
        {!imgFailed ? (
          <img
            src={`${import.meta.env.BASE_URL}logo-mathaq.png`}
            alt="شعار المذاق اليمني — Al Mathaq AL yemeni"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          renderEmblemSvg()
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
            <span className={`font-bold ${textAccent}`}>فريق الإنتاج</span>
            <span className={textSub} aria-hidden="true">·</span>
            <span className={textSub}>مطاعم المذاق اليمني</span>
          </div>
        )}
      </div>
    </div>
  );
};
