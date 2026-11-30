export interface InstallPlatformInfo {
  isStandalone: boolean;
  isIOS: boolean;
  isSafari: boolean;
  isIOSSafari: boolean;
  isAndroid: boolean;
}

export function detectInstallPlatform(params: {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  matchMediaStandalone?: boolean;
  matchMediaFullscreen?: boolean;
  navigatorStandalone?: boolean;
}): InstallPlatformInfo {
  const ua = (params.userAgent || '').toLowerCase();
  const platform = (params.platform || '').toLowerCase();
  const maxTouchPoints = params.maxTouchPoints ?? 0;

  const isStandalone = Boolean(
    params.matchMediaStandalone ||
      params.matchMediaFullscreen ||
      params.navigatorStandalone === true
  );

  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (platform === 'macintel' && maxTouchPoints > 1);

  // Exclude non-Safari iOS WebKit wrappers (Chrome, Firefox, Edge, Opera, DuckDuckGo)
  const isSafari =
    /safari/.test(ua) && !/crios|fxios|edgios|opios|duckduckgo|chrome|android/.test(ua);

  const isIOSSafari = isIOS && isSafari && !isStandalone;
  const isAndroid = /android/.test(ua);

  return {
    isStandalone,
    isIOS,
    isSafari,
    isIOSSafari,
    isAndroid,
  };
}

export function shouldShowInstallBanner(params: {
  isStandalone: boolean;
  isInstallable: boolean;
  isIOSSafari: boolean;
  isDismissed: boolean;
}): boolean {
  if (params.isStandalone || params.isDismissed) {
    return false;
  }
  return Boolean(params.isInstallable || params.isIOSSafari);
}
