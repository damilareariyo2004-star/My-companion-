import test from 'node:test';
import assert from 'node:assert/strict';
import { detectInstallPlatform, shouldShowInstallBanner } from './pwaInstall';
import { selectBestBrowserVoice } from './voiceSelection';

test('detectInstallPlatform identifies iPhone Safari non-standalone vs standalone', () => {
  const iosSafari = detectInstallPlatform({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    matchMediaStandalone: false,
    navigatorStandalone: false,
  });
  assert.equal(iosSafari.isIOS, true);
  assert.equal(iosSafari.isIOSSafari, true);
  assert.equal(iosSafari.isStandalone, false);
  assert.equal(iosSafari.isAndroid, false);

  const iosStandalone = detectInstallPlatform({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    navigatorStandalone: true,
  });
  assert.equal(iosStandalone.isStandalone, true);
  assert.equal(iosStandalone.isIOSSafari, false);
});

test('detectInstallPlatform distinguishes iOS Chrome from iOS Safari and detects Android Chrome', () => {
  const iosChrome = detectInstallPlatform({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1',
  });
  assert.equal(iosChrome.isIOS, true);
  assert.equal(iosChrome.isIOSSafari, false);

  const androidChrome = detectInstallPlatform({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
  });
  assert.equal(androidChrome.isAndroid, true);
  assert.equal(androidChrome.isIOSSafari, false);
});

test('shouldShowInstallBanner respects standalone, dismissal, and platform eligibility', () => {
  assert.equal(
    shouldShowInstallBanner({
      isStandalone: true,
      isInstallable: true,
      isIOSSafari: true,
      isDismissed: false,
    }),
    false
  );
  assert.equal(
    shouldShowInstallBanner({
      isStandalone: false,
      isInstallable: true,
      isIOSSafari: false,
      isDismissed: true,
    }),
    false
  );
  assert.equal(
    shouldShowInstallBanner({
      isStandalone: false,
      isInstallable: true,
      isIOSSafari: false,
      isDismissed: false,
    }),
    true
  );
  assert.equal(
    shouldShowInstallBanner({
      isStandalone: false,
      isInstallable: false,
      isIOSSafari: true,
      isDismissed: false,
    }),
    true
  );
});

test('selectBestBrowserVoice picks natural female and male voices on iOS Safari and Android Chrome', () => {
  const iosVoices = [
    { name: 'Zarvox', lang: 'en-US', localService: true },
    { name: 'Fred', lang: 'en-US', localService: true },
    { name: 'Samantha', lang: 'en-US', localService: true },
    { name: 'Daniel (Enhanced)', lang: 'en-GB', localService: true },
    { name: 'Thomas', lang: 'fr-FR', localService: true },
  ];
  assert.equal(selectBestBrowserVoice(iosVoices, 'female')?.name, 'Samantha');
  assert.equal(selectBestBrowserVoice(iosVoices, 'male')?.name, 'Daniel (Enhanced)');

  const androidVoices = [
    { name: 'Google Deutsch', lang: 'de-DE', localService: false },
    { name: 'Google US English', lang: 'en-US', localService: false },
    { name: 'Google UK English Female', lang: 'en-GB', localService: false },
    { name: 'Google UK English Male', lang: 'en-GB', localService: false },
  ];
  assert.equal(selectBestBrowserVoice(androidVoices, 'female')?.name, 'Google UK English Female');
  assert.equal(
    selectBestBrowserVoice(
      androidVoices.filter((v) => v.name !== 'Google UK English Female'),
      'female'
    )?.name,
    'Google US English'
  );
  assert.equal(selectBestBrowserVoice(androidVoices, 'male')?.name, 'Google UK English Male');
});
