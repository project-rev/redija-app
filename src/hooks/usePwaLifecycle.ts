import { useCallback, useEffect, useRef, useState } from 'react';
import {
  dismissInstallBanner,
  isAppMarkedInstalled,
  isInstallBannerDismissed,
  isIosSafari,
  isStandaloneMode,
  markAppInstalled,
  registerPwaServiceWorker,
  type BeforeInstallPromptEvent,
} from '@/core/pwa/pwaManager';

export function usePwaLifecycle() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => isStandaloneMode() || isAppMarkedInstalled(),
  );
  const [isDismissed, setIsDismissed] = useState<boolean>(() => isInstallBannerDismissed());
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isApplyingUpdate, setIsApplyingUpdate] = useState(false);
  const applyUpdateFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      markAppInstalled();
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const onCustomSwUpdate = (event: Event) => {
      const custom = event as CustomEvent<{ applyUpdate?: () => void }>;
      applyUpdateFnRef.current = custom.detail?.applyUpdate ?? (() => window.location.reload());
      setUpdateAvailable(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('redija:sw-update-available', onCustomSwUpdate);

    // Registra o Service Worker em produção (e também se suportado fora de dev HMR)
    if (import.meta.env.PROD) {
      void registerPwaServiceWorker({
        onUpdateAvailable: (applyFn) => {
          applyUpdateFnRef.current = applyFn;
          setUpdateAvailable(true);
        },
      });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('redija:sw-update-available', onCustomSwUpdate);
    };
  }, []);

  const showInstallBanner = !isInstalled && !isDismissed && Boolean(deferredPrompt);
  const showIosInstallTip = !isInstalled && !isDismissed && !deferredPrompt && isIosSafari();

  const handleInstall = useCallback(async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      markAppInstalled();
      setIsInstalled(true);
    }
    setDeferredPrompt(null);
  }, [deferredPrompt]);

  const handleDismissInstall = useCallback(() => {
    dismissInstallBanner();
    setIsDismissed(true);
  }, []);

  const handleReloadToUpdate = useCallback(async (saveBeforeReload?: () => Promise<void>) => {
    setIsApplyingUpdate(true);
    try {
      if (saveBeforeReload) {
        await saveBeforeReload();
      }
    } finally {
      const applyFn = applyUpdateFnRef.current;
      if (applyFn) {
        applyFn();
      } else {
        window.location.reload();
      }
    }
  }, []);

  const handleDismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  return {
    showInstallBanner,
    showIosInstallTip,
    updateAvailable,
    isApplyingUpdate,
    handleInstall,
    handleDismissInstall,
    handleReloadToUpdate,
    handleDismissUpdate,
  };
}
