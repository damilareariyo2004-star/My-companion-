export type CompanionSoundKind =
  | 'pop'
  | 'done'
  | 'allDone'
  | 'streakUp'
  | 'milestone'
  | 'snooze'
  | 'micStart'
  | 'micStop'
  | 'saved'
  | 'delete'
  | 'error'
  | 'overdue';

interface AudioConfig {
  enabled: boolean;
  volume: number; // 0..1
  vibrationEnabled: boolean;
}

let sharedCtx: AudioContext | null = null;
let audioUnlocked = false;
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
  gain.gain.linearRampToValueAtTime(level, start + Math.min(0.015, opts.duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, stop);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(stop + 0.01);
}

function playSoftWhoosh(ctx: AudioContext, startOffset: number, duration: number, ascending: boolean, peakGain: number): void {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() * 2 - 1) * 0.5;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.6;
  const start = ctx.currentTime + startOffset;
  const stop = start + duration;
  filter.frequency.setValueAtTime(ascending ? 420 : 1400, start);
  filter.frequency.exponentialRampToValueAtTime(ascending ? 1900 : 320, stop);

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
 * Generates short, soft, Duolingo-style feedback sounds offline via Web Audio API.
 * All sounds stay under 0.6 seconds and never fire before first user interaction or when muted.
 */
export function playSound(kind: CompanionSoundKind, forcePlay: boolean = false): void {
  if (!forcePlay && (!currentConfig.enabled || currentConfig.volume <= 0.01)) {
    return;
  }
  if (!audioUnlocked && !forcePlay) {
    return;
  }

  const ctx = unlockAudioEngine();
  if (!ctx) return;

  try {
    switch (kind) {
      case 'pop': {
        // Soft button/tab pop (~50ms)
        playTone(ctx, { freq: 520, endFreq: 310, startOffset: 0, duration: 0.055, type: 'sine', peakGain: 0.12 });
        break;
      }
      case 'done': {
        // Bright two-note rising ding (~260ms)
        playTone(ctx, { freq: 587.33, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.22 }); // D5
        playTone(ctx, { freq: 880, startOffset: 0.08, duration: 0.18, type: 'sine', peakGain: 0.24 }); // A5
        break;
      }
      case 'allDone': {
        // Happy rising arpeggio (~480ms)
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.2 }); // C5
        playTone(ctx, { freq: 659.25, startOffset: 0.08, duration: 0.11, type: 'triangle', peakGain: 0.2 }); // E5
        playTone(ctx, { freq: 783.99, startOffset: 0.16, duration: 0.12, type: 'triangle', peakGain: 0.22 }); // G5
        playTone(ctx, { freq: 1046.5, startOffset: 0.24, duration: 0.24, type: 'sine', peakGain: 0.26 }); // C6
        break;
      }
      case 'streakUp': {
        // Warm whoosh and sparkle (~420ms)
        playSoftWhoosh(ctx, 0, 0.22, true, 0.14);
        playTone(ctx, { freq: 698.46, startOffset: 0.06, duration: 0.12, type: 'triangle', peakGain: 0.18 }); // F5
        playTone(ctx, { freq: 1046.5, startOffset: 0.15, duration: 0.14, type: 'sine', peakGain: 0.2 }); // C6
        playTone(ctx, { freq: 1318.5, startOffset: 0.24, duration: 0.18, type: 'sine', peakGain: 0.22 }); // E6
        break;
      }
      case 'milestone': {
        // Short rewarding fanfare (~550ms)
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.11, type: 'triangle', peakGain: 0.22 }); // C5
        playTone(ctx, { freq: 659.25, startOffset: 0.09, duration: 0.11, type: 'triangle', peakGain: 0.22 }); // E5
        playTone(ctx, { freq: 783.99, startOffset: 0.18, duration: 0.12, type: 'triangle', peakGain: 0.23 }); // G5
        playTone(ctx, { freq: 1046.5, startOffset: 0.28, duration: 0.27, type: 'triangle', peakGain: 0.28 }); // C6
        playTone(ctx, { freq: 783.99, startOffset: 0.28, duration: 0.24, type: 'sine', peakGain: 0.14 }); // harmony
        break;
      }
      case 'snooze': {
        // Gentle falling bloop (~220ms)
        playTone(ctx, { freq: 540, endFreq: 300, startOffset: 0, duration: 0.2, type: 'sine', peakGain: 0.18 });
        break;
      }
      case 'micStart': {
        // Rising blip (~140ms)
        playTone(ctx, { freq: 440, endFreq: 720, startOffset: 0, duration: 0.13, type: 'sine', peakGain: 0.18 });
        break;
      }
      case 'micStop': {
        // Falling blip (~140ms)
        playTone(ctx, { freq: 660, endFreq: 400, startOffset: 0, duration: 0.13, type: 'sine', peakGain: 0.16 });
        break;
      }
      case 'saved': {
        // Cheerful saved chime (~280ms)
        playTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.1, type: 'sine', peakGain: 0.18 }); // E5
        playTone(ctx, { freq: 987.77, startOffset: 0.08, duration: 0.2, type: 'sine', peakGain: 0.2 }); // B5
        break;
      }
      case 'delete': {
        // Soft swoosh (~180ms)
        playSoftWhoosh(ctx, 0, 0.16, false, 0.14);
        playTone(ctx, { freq: 340, endFreq: 190, startOffset: 0, duration: 0.14, type: 'sine', peakGain: 0.1 });
        break;
      }
      case 'error': {
        // Gentle low double-tap (~240ms)
        playTone(ctx, { freq: 210, endFreq: 170, startOffset: 0, duration: 0.09, type: 'triangle', peakGain: 0.18 });
        playTone(ctx, { freq: 185, endFreq: 145, startOffset: 0.12, duration: 0.11, type: 'triangle', peakGain: 0.18 });
        break;
      }
      case 'overdue': {
        // Calm single tone (~320ms)
        playTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.3, type: 'sine', peakGain: 0.16 });
        break;
      }
    }
  } catch {
    // Ignore audio context edge cases safely
  }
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
      if (kind === 'tap') navigator.vibrate(12);
      else if (kind === 'item') navigator.vibrate(25);
      else if (kind === 'alarm') navigator.vibrate([500, 200, 500, 200, 800]);
      else navigator.vibrate([45, 55, 45, 55, 95]);
    }
  } catch {
    // Vibration unavailable
  }
}
