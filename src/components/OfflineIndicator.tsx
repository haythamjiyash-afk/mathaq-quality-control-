import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="no-print fixed bottom-20 lg:bottom-4 left-4 right-4 sm:right-auto sm:w-auto z-50 flex items-center gap-2.5 rounded-xl bg-[#4A200D] border border-[#C88A1E] px-4 py-2.5 text-xs font-medium text-[#FAF7F0] shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-[#E5A93B]" />
      <span>لا يوجد اتصال بالإنترنت حاليًا — يرجى إعادة الاتصال للاتصال بالخادم وحفظ البيانات.</span>
    </div>
  );
};
