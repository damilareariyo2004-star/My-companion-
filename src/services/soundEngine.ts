export type CompanionSoundKind =
  | 'tap'
  | 'tab'
  | 'chip'
  | 'primary'
  | 'pop'
  | 'done'
  | 'allDone'
  | 'streakUp'
  | 'milestone'
  | 'snooze'
  | 'drawerOpen'
  | 'drawerClose'
  | 'micStart'
  | 'micStop'
  | 'saved'
  | 'delete'
  | 'error'
  | 'overdue';

export type UiSoundType = CompanionSoundKind;

interface AudioConfig {
  enabled: boolean;
  volume: number; // 0..1
  vibrationEnabled: boolean;
}

let sharedCtx: AudioContext | null = null;
let audioUnlocked = false;
let autoUnlockAttached = false;
let currentConfig: AudioConfig = {
  enabled: true,
  volume: 0.7,
  vibrationEnabled: true,
};

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

export function setSoundPreferences(opts: Partial<AudioConfig>): void {
  currentConfig = {
    enabled: opts.enabled ?? currentConfig.enabled,
    volume:
      typeof opts.volume === 'number'
        ? Math.min(1, Math.max(0, opts.volume))
        : currentConfig.volume,
    vibrationEnabled: opts.vibrationEnabled ?? currentConfig.vibrationEnabled,
  };
}

export function getSoundPreferences(): AudioConfig {
  return { ...currentConfig };
}

export function unlockAudioEngine(): AudioContext | null {
  audioUnlocked = true;
  if (typeof window === 'undefined') return null;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;

  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }

  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function ensureAudioAutoUnlock(): void {
  if (typeof window === 'undefined' || autoUnlockAttached) return;
  autoUnlockAttached = true;

  const handleGesture = () => {
    unlockAudioEngine();
  };

  window.addEventListener('pointerdown', handleGesture, { passive: true, capture: true });
  window.addEventListener('touchstart', handleGesture, { passive: true, capture: true });
  window.addEventListener('keydown', handleGesture, { passive: true, capture: true });
}

if (typeof window !== 'undefined') {
  ensureAudioAutoUnlock();
}

function playTone(
  ctx: AudioContext,
  opts: {
    freq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    type?: OscillatorType;
    peakGain: number;
  }
): void {
  const start = ctx.currentTime + opts.startOffset;
  const stop = start + opts.duration;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, start);
  if (opts.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), stop);
  }

  const level = Math.max(0.0001, opts.peakGain * currentConfig.volume);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(level, start + Math.min(0.014, opts.duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, stop);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(stop + 0.01);
}

function playSoftWhoosh(
  ctx: AudioContext,
  startOffset: number,
  duration: number,
  ascending: boolean,
  peakGain: number
): void {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() * 2 - 1) * 0.45;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.6;
  const start = ctx.currentTime + startOffset;
  const stop = start + duration;
  filter.frequency.setValueAtTime(ascending ? 440 : 1400, start);
  filter.frequency.exponentialRampToValueAtTime(ascending ? 1950 : 320, stop);

  const gain = ctx.createGain();
  const level = Math.max(0.0001, peakGain * currentConfig.volume);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(level, start + duration * 0.35);
  gain.gain.exponentialRampToValueAtTime(0.0001, stop);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  noise.start(start);
  noise.stop(stop + 0.01);
}

/**
 * Plays crisp tactile Web Audio UI sound effects and subtle 10ms haptics when enabled.
 */
export function playUiSound(kind: UiSoundType, forcePlay: boolean = false): void {
  if (!forcePlay && (!currentConfig.enabled || currentConfig.volume <= 0.01)) {
    return;
  }

  // Unlock/resume on direct user gestures even if an initial passive listener missed a frame
  const ctx = unlockAudioEngine();
  if (!ctx || (!audioUnlocked && !forcePlay)) return;

  // Tactile light haptic pairing on interactive UI controls
  if (
    kind === 'tap' ||
    kind === 'tab' ||
    kind === 'chip' ||
    kind === 'primary' ||
    kind === 'pop' ||
    kind === 'drawerOpen' ||
    kind === 'drawerClose' ||
    kind === 'micStart' ||
    kind === 'micStop' ||
    kind === 'saved' ||
    kind === 'snooze'
  ) {
    triggerAppVibration('tap');
  }

  try {
    switch (kind) {
      case 'tap':
      case 'pop': {
        // Subtle crisp marimba/bubble tap (~52ms)
        playTone(ctx, { freq: 560, endFreq: 340, startOffset: 0, duration: 0.052, type: 'sine', peakGain: 0.13 });
        break;
      }
      case 'tab': {
        // Light two-stage crisp tab switch click-pop (~65ms)
        playTone(ctx, { freq: 480, endFreq: 680, startOffset: 0, duration: 0.055, type: 'triangle', peakGain: 0.11 });
        break;
      }
      case 'chip': {
        // Airy crisp chip selection tick (~55ms)
        playTone(ctx, { freq: 690, endFreq: 860, startOffset: 0, duration: 0.055, type: 'sine', peakGain: 0.12 });
        break;
      }
      case 'primary': {
        // Confident warm action double-note (~120ms)
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.055, type: 'triangle', peakGain: 0.14 });
        playTone(ctx, { freq: 783.99, startOffset: 0.045, duration: 0.08, type: 'sine', peakGain: 0.15 });
        break;
      }
      case 'drawerOpen': {
        // Gentle ascending open cue (~140ms)
        playSoftWhoosh(ctx, 0, 0.12, true, 0.09);
        playTone(ctx, { freq: 523.25, endFreq: 784, startOffset: 0.02, duration: 0.11, type: 'sine', peakGain: 0.11 });
        break;
      }
      case 'drawerClose': {
        // Soft descending close cue (~130ms)
        playSoftWhoosh(ctx, 0, 0.11, false, 0.08);
        playTone(ctx, { freq: 620, endFreq: 380, startOffset: 0, duration: 0.1, type: 'sine', peakGain: 0.09 });
        break;
      }
      case 'done': {
        // Soft celebratory rising chime (~260ms)
        playTone(ctx, { freq: 587.33, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.21 });
        playTone(ctx, { freq: 880, startOffset: 0.08, duration: 0.18, type: 'sine', peakGain: 0.23 });
        break;
      }
      case 'allDone': {
        // Happy rising arpeggio (~480ms)
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.2 });
        playTone(ctx, { freq: 659.25, startOffset: 0.08, duration: 0.11, type: 'triangle', peakGain: 0.2 });
        playTone(ctx, { freq: 783.99, startOffset: 0.16, duration: 0.12, type: 'triangle', peakGain: 0.22 });
        playTone(ctx, { freq: 1046.5, startOffset: 0.24, duration: 0.24, type: 'sine', peakGain: 0.25 });
        break;
      }
      case 'streakUp': {
        playSoftWhoosh(ctx, 0, 0.22, true, 0.13);
        playTone(ctx, { freq: 698.46, startOffset: 0.06, duration: 0.12, type: 'triangle', peakGain: 0.18 });
        playTone(ctx, { freq: 1046.5, startOffset: 0.15, duration: 0.14, type: 'sine', peakGain: 0.2 });
        playTone(ctx, { freq: 1318.5, startOffset: 0.24, duration: 0.18, type: 'sine', peakGain: 0.22 });
        break;
      }
      case 'milestone': {
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.22 });
        playTone(ctx, { freq: 659.25, startOffset: 0.09, duration: 0.11, type: 'triangle', peakGain: 0.22 });
        playTone(ctx, { freq: 783.99, startOffset: 0.18, duration: 0.12, type: 'triangle', peakGain: 0.23 });
        playTone(ctx, { freq: 1046.5, startOffset: 0.28, duration: 0.27, type: 'triangle', peakGain: 0.28 });
        playTone(ctx, { freq: 783.99, startOffset: 0.28, duration: 0.24, type: 'sine', peakGain: 0.14 });
        break;
      }
      case 'snooze': {
        // Gentle falling chime (~200ms)
        playTone(ctx, { freq: 540, endFreq: 300, startOffset: 0, duration: 0.19, type: 'sine', peakGain: 0.17 });
        break;
      }
      case 'micStart': {
        // Rising mic cue (~130ms)
        playTone(ctx, { freq: 440, endFreq: 740, startOffset: 0, duration: 0.13, type: 'sine', peakGain: 0.18 });
        break;
      }
      case 'micStop': {
        // Falling mic cue (~130ms)
        playTone(ctx, { freq: 680, endFreq: 400, startOffset: 0, duration: 0.13, type: 'sine', peakGain: 0.16 });
        break;
      }
      case 'saved': {
        playTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.1, type: 'sine', peakGain: 0.18 });
        playTone(ctx, { freq: 987.77, startOffset: 0.08, duration: 0.2, type: 'sine', peakGain: 0.2 });
        break;
      }
      case 'delete': {
        playSoftWhoosh(ctx, 0, 0.15, false, 0.13);
        playTone(ctx, { freq: 340, endFreq: 190, startOffset: 0, duration: 0.13, type: 'sine', peakGain: 0.1 });
        break;
      }
      case 'error': {
        playTone(ctx, { freq: 210, endFreq: 170, startOffset: 0, duration: 0.09, type: 'triangle', peakGain: 0.18 });
        playTone(ctx, { freq: 185, endFreq: 145, startOffset: 0.12, duration: 0.11, type: 'triangle', peakGain: 0.18 });
        break;
      }
      case 'overdue': {
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.28, type: 'sine', peakGain: 0.16 });
        break;
      }
    }
  } catch {
    // Ignore audio context edge cases safely
  }
}

export function playSound(kind: CompanionSoundKind, forcePlay: boolean = false): void {
  playUiSound(kind, forcePlay);
}

let alarmLoopInterval: ReturnType<typeof setInterval> | null = null;

function playAlarmBurst(): void {
  if (!currentConfig.enabled || currentConfig.volume <= 0.01) return;
  const ctx = unlockAudioEngine();
  if (!ctx) return;

  try {
    playTone(ctx, { freq: 880, startOffset: 0, duration: 0.14, type: 'triangle', peakGain: 0.28 });
    playTone(ctx, { freq: 1174.66, startOffset: 0.16, duration: 0.14, type: 'triangle', peakGain: 0.3 });
    playTone(ctx, { freq: 880, startOffset: 0.34, duration: 0.14, type: 'triangle', peakGain: 0.28 });
    playTone(ctx, { freq: 1174.66, startOffset: 0.5, duration: 0.22, type: 'sine', peakGain: 0.32 });
  } catch {
    // Ignore audio context edge cases
  }
}

export function startAlarmLoop(): void {
  if (alarmLoopInterval !== null) return;
  playAlarmBurst();
  triggerAppVibration('alarm');
  alarmLoopInterval = setInterval(() => {
    playAlarmBurst();
    triggerAppVibration('alarm');
  }, 1900);
}

export function stopAlarmLoop(): void {
  if (alarmLoopInterval !== null) {
    clearInterval(alarmLoopInterval);
    alarmLoopInterval = null;
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
      if (!nav.userActivation || nav.userActivation.hasBeenActive) {
        navigator.vibrate(0);
      }
    }
  } catch {
    // Ignore stop vibration error
  }
}

export function triggerAppVibration(kind: 'tap' | 'item' | 'all' | 'milestone' | 'alarm'): void {
  if (!currentConfig.vibrationEnabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
      if (nav.userActivation && !nav.userActivation.hasBeenActive) return;
      if (kind === 'tap') navigator.vibrate(10);
      else if (kind === 'item') navigator.vibrate(25);
      else if (kind === 'alarm') navigator.vibrate([500, 200, 500, 200, 800]);
      else navigator.vibrate([45, 55, 45, 55, 95]);
    }
  } catch {
    // Vibration unavailable
  }
}
