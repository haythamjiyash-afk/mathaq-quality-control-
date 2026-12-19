import React, { useEffect, useState } from 'react';

export const SplashScreen: React.FC = () => {
  const [visible, setVisible] = useState(() => {
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('almathaq_splash_shown') === '1') {
        return false;
      }
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('almathaq_splash_shown', '1');
      }
    } catch {
      // ignore storage errors
    }
    const fadeTimer = setTimeout(() => setFading(true), 450);
    const hideTimer = setTimeout(() => setVisible(false), 750);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#3B1E10] text-[#FAF7F0] transition-opacity duration-300 ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="flex flex-col items-center gap-5 px-6 text-center">
        <div className="w-28 h-28 rounded-3xl overflow-hidden shadow-2xl ring-2 ring-[#C88A1E] bg-[#F4F1E0] flex items-center justify-center p-1">
          <img
            src={`${import.meta.env.BASE_URL}logo-mathaq.png`}
            alt="شعار مطاعم المذاق اليمني"
            onError={(e) => {
              const target = e.currentTarget;
              if (!target.dataset.fallback) {
                target.dataset.fallback = '1';
                target.src = `${import.meta.env.BASE_URL}pwa-192x192.png`;
              }
            }}
            className="w-full h-full object-contain"
          />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-[#FAF7F0]">
            مطاعم المذاق اليمني
          </h1>
          <p className="text-xs font-semibold tracking-wide text-[#E5A93B]">
            Al Mathaq Al Yemeni
          </p>
          <p className="text-sm text-[#E6DCC8]/90">
            نظام الرقابة والتقييم التشغيلي لصالة الإنتاج
          </p>
        </div>
        <div className="w-32 h-1 rounded-full bg-[#241007] overflow-hidden mt-2">
          <div className="h-full w-2/3 bg-gradient-to-r from-[#9E1B2B] via-[#C88A1E] to-[#E5A93B] rounded-full animate-pulse" />
        </div>
      </div>
    </div>
  );
};
