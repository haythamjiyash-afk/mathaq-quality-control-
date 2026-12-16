import React, { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ compact?: boolean; darkSurface?: boolean }> = ({
  compact = false,
  darkSurface = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (Capacitor.isNativePlatform() || isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`no-print inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition active:scale-[0.98] whitespace-nowrap shrink-0 min-h-[40px] ${
          darkSurface
            ? 'bg-[#C88A1E] text-[#2A150B] hover:bg-[#D99B2B]'
            : 'bg-[#9E1B2B] text-white hover:bg-[#7F1422]'
        } ${compact ? 'px-3 py-1.5 text-xs' : 'w-full px-4 py-2 text-sm'}`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>تثبيت التطبيق</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`no-print inline-flex items-center justify-center gap-2 rounded-lg border font-semibold transition whitespace-nowrap shrink-0 min-h-[40px] ${
            darkSurface
              ? 'border-[#C88A1E]/50 bg-[#4A200D] text-[#FAF7F0] hover:bg-[#5E2A12]'
              : 'border-[#C88A1E]/40 bg-[#FDF6E7] text-[#4A200D] hover:bg-[#F9EBD0]'
          } ${compact ? 'px-3 py-1.5 text-xs' : 'w-full px-4 py-2 text-sm'}`}
        >
          <Download className="w-4 h-4 shrink-0 text-[#C88A1E]" />
          <span>تثبيت على آيفون</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#2A150B]/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-[#E6DCC8] text-[#2A150B]">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تثبيت التطبيق على الآيفون والآيباد
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-2 rounded-lg text-[#6B4B3A] hover:bg-[#FAF7F0]"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-3 text-sm text-[#4A200D] leading-relaxed">
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-bold text-[#9E1B2B]">1.</span>
                  <span>
                    اضغط على زر <strong>المشاركة</strong> <Share className="inline w-4 h-4 mx-1 text-[#9E1B2B]" /> في شريط متصفح Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-bold text-[#9E1B2B]">2.</span>
                  <span>مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية</strong> (Add to Home Screen).</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono-num font-bold text-[#9E1B2B]">3.</span>
                  <span>اضغط <strong>إضافة</strong> ليفتح النظام بملء الشاشة كتطبيق مستقل.</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-[#9E1B2B] py-2.5 text-sm font-semibold text-white hover:bg-[#7F1422] min-h-[44px]"
              >
                فهمت
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
