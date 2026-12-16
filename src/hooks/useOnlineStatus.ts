import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    let removeCapListener: (() => Promise<void>) | null = null;
    if (Capacitor.isNativePlatform()) {
      Network.getStatus()
        .then((status) => {
          setIsOnline(Boolean(status.connected));
        })
        .catch(() => {
          // ignore if unavailable
        });
      Network.addListener('networkStatusChange', (status) => {
        setIsOnline(Boolean(status.connected));
      })
        .then((handle) => {
          removeCapListener = () => handle.remove();
        })
        .catch(() => {
          // ignore if unavailable
        });
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (removeCapListener) {
        removeCapListener().catch(() => {});
      }
    };
  }, []);

  return isOnline;
}
