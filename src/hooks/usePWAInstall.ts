import { useEffect, useState } from 'react';
import { detectInstallPlatform, shouldShowInstallBanner } from '../utils/pwaInstall';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_STORAGE_KEY = 'companion_install_banner_dismissed_v1';

interface PwaGlobalSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  isIOSSafari: boolean;
  isAndroid: boolean;
  isDismissed: boolean;
}

function readDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function computeSnapshot(
  deferredPrompt: BeforeInstallPromptEvent | null,
  forceInstalled = false
): PwaGlobalSnapshot {
  if (typeof window === 'undefined') {
    return {
      deferredPrompt: null,
      isInstalled: forceInstalled,
      isIOS: false,
      isIOSSafari: false,
      isAndroid: false,
      isDismissed: false,
    };
  }

  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const fullscreenMedia = window.matchMedia?.('(display-mode: fullscreen)').matches ?? false;
  const navStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const platform = detectInstallPlatform({
    userAgent: window.navigator.userAgent || '',
    platform: window.navigator.platform || '',
    maxTouchPoints: window.navigator.maxTouchPoints || 0,
    matchMediaStandalone: standaloneMedia || forceInstalled,
    matchMediaFullscreen: fullscreenMedia,
    navigatorStandalone: navStandalone,
  });

  return {
    deferredPrompt,
    isInstalled: platform.isStandalone,
    isIOS: platform.isIOS,
    isIOSSafari: platform.isIOSSafari,
    isAndroid: platform.isAndroid,
    isDismissed: readDismissed(),
  };
}

let globalPrompt: BeforeInstallPromptEvent | null = null;
let globalForceInstalled = false;
let initialized = false;
const subscribers = new Set<(snap: PwaGlobalSnapshot) => void>();

function notifySubscribers(): void {
  const snap = computeSnapshot(globalPrompt, globalForceInstalled);
  for (const cb of subscribers) {
    try {
      cb(snap);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function ensurePwaListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    globalForceInstalled = true;
    globalPrompt = null;
    notifySubscribers();
  });

  const media = window.matchMedia?.('(display-mode: standalone)');
  if (media && typeof media.addEventListener === 'function') {
    media.addEventListener('change', () => {
      notifySubscribers();
    });
  }
}

if (typeof window !== 'undefined') {
  ensurePwaListeners();
}

export function usePWAInstall() {
  const [snap, setSnap] = useState<PwaGlobalSnapshot>(() =>
    computeSnapshot(globalPrompt, globalForceInstalled)
  );

  useEffect(() => {
    ensurePwaListeners();
    setSnap(computeSnapshot(globalPrompt, globalForceInstalled));
    const listener = (next: PwaGlobalSnapshot) => setSnap(next);
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const promptEvent = globalPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        globalForceInstalled = true;
        globalPrompt = null;
        notifySubscribers();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const dismissBanner = () => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
      } catch {
        // Ignore storage errors
      }
    }
    notifySubscribers();
  };

  const isInstallable = Boolean(snap.deferredPrompt);
  const showBanner = shouldShowInstallBanner({
    isStandalone: snap.isInstalled,
    isInstallable,
    isIOSSafari: snap.isIOSSafari,
    isDismissed: snap.isDismissed,
  });

  return {
    isInstallable,
    isInstalled: snap.isInstalled,
    isIOS: snap.isIOS,
    isIOSSafari: snap.isIOSSafari,
    isAndroid: snap.isAndroid,
    isDismissed: snap.isDismissed,
    showBanner,
    install,
    dismissBanner,
  };
}
