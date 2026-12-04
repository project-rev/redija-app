// =====================================================================
// RedijaApp — Gerenciador PWA: Instalação, Atualização e Offline (RDJ-04)
// =====================================================================

export const PWA_INSTALL_DISMISS_KEY = 'redija:pwa_install_dismissed_until';
export const PWA_INSTALL_DISMISS_DAYS = 30;
export const PWA_INSTALLED_KEY = 'redija:pwa_installed';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function isStandaloneMode(win: Window = window): boolean {
  try {
    if (win.matchMedia?.('(display-mode: standalone)').matches) {
      return true;
    }
    const nav = win.navigator as Navigator & { standalone?: boolean };
    if (nav.standalone === true) {
      return true;
    }
  } catch {
    // Ignore in non-browser environments
  }
  return false;
}

export function isAppMarkedInstalled(storage: Storage | null = safeLocalStorage()): boolean {
  if (!storage) return false;
  return storage.getItem(PWA_INSTALLED_KEY) === 'true';
}

export function markAppInstalled(storage: Storage | null = safeLocalStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PWA_INSTALLED_KEY, 'true');
  } catch {
    // Ignore storage quota errors
  }
}

export function isInstallBannerDismissed(
  nowMs: number = Date.now(),
  storage: Storage | null = safeLocalStorage(),
): boolean {
  if (!storage) return false;
  const raw = storage.getItem(PWA_INSTALL_DISMISS_KEY);
  if (!raw) return false;
  const until = Number(raw);
  if (Number.isNaN(until)) return false;
  return nowMs < until;
}

export function dismissInstallBanner(
  nowMs: number = Date.now(),
  storage: Storage | null = safeLocalStorage(),
): number {
  const until = nowMs + PWA_INSTALL_DISMISS_DAYS * 24 * 60 * 60 * 1000;
  if (storage) {
    try {
      storage.setItem(PWA_INSTALL_DISMISS_KEY, String(until));
    } catch {
      // Ignore storage errors
    }
  }
  return until;
}

export function isIosSafari(userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  const ua = userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|Chrome/i.test(ua);
  return isIos && isSafari;
}

export function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export interface ServiceWorkerRegistrationHandle {
  applyUpdate: () => void;
  checkForUpdates: () => Promise<void>;
}

/**
 * Registra `/sw.js` e notifica quando há nova versão aguardando ativação (`waiting`),
 * sem nunca recarregar automaticamente durante uma edição em andamento (`RDJ-04.3`).
 */
export async function registerPwaServiceWorker(callbacks: {
  onUpdateAvailable: (applyUpdate: () => void) => void;
}): Promise<ServiceWorkerRegistrationHandle | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

    let reloading = false;
    const triggerReloadOnControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };

    const makeApplyUpdate = (worker: ServiceWorker | null) => () => {
      if (!worker) {
        window.location.reload();
        return;
      }
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        triggerReloadOnControllerChange,
        { once: true },
      );
      worker.postMessage({ type: 'SKIP_WAITING' });
    };

    if (registration.waiting) {
      callbacks.onUpdateAvailable(makeApplyUpdate(registration.waiting));
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          callbacks.onUpdateAvailable(makeApplyUpdate(registration.waiting ?? installing));
        }
      });
    });

    return {
      applyUpdate: makeApplyUpdate(registration.waiting),
      checkForUpdates: async () => {
        await registration.update();
      },
    };
  } catch {
    return null;
  }
}
