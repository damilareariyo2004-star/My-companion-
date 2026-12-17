import type { DotTone, DotVoiceGender } from '../types/companion';
import { selectBestBrowserVoice } from '../utils/voiceSelection';
import { unlockAudioEngine } from './soundEngine';

export type DotPlaybackStatus = 'idle' | 'loading' | 'playing';

export interface DotPlaybackSnapshot {
  status: DotPlaybackStatus;
  messageId: string | null;
}

// Tiny 44-byte silent WAV (PCM 8kHz mono) used to unlock HTMLAudioElement synchronously on iOS Safari gestures
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudioEl: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let activeFetchController: AbortController | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let cachedBrowserVoices: SpeechSynthesisVoice[] = [];
let voiceInitAttached = false;
let speechSynthesisPrimed = false;
let clientTtsCooldownUntilMs = 0;
let speakGeneration = 0;
let playbackSnapshot: DotPlaybackSnapshot = { status: 'idle', messageId: null };
const listeners = new Set<(snap: DotPlaybackSnapshot) => void>();
const clientAudioCache = new Map<string, { audioBase64: string; mimeType: string }>();

function notifyPlayback(next: DotPlaybackSnapshot): void {
  playbackSnapshot = next;
  for (const listener of listeners) {
    try {
      listener(next);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getDotPlaybackState(): DotPlaybackSnapshot {
  return { ...playbackSnapshot };
}

export function subscribeDotPlaybackState(
  listener: (snap: DotPlaybackSnapshot) => void
): () => void {
  listeners.add(listener);
  listener(getDotPlaybackState());
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Attaches an early voiceschanged listener so mobile Chrome/Safari voices are cached
 * before the user triggers speech playback.
 */
export function initDotVoice(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || voiceInitAttached) {
    return;
  }
  voiceInitAttached = true;
  try {
    const synth = window.speechSynthesis;
    const refreshVoices = () => {
      try {
        const list = synth.getVoices();
        if (list.length > 0) {
          cachedBrowserVoices = list;
        }
      } catch {
        // Ignore getVoices issues
      }
    };
    refreshVoices();
    synth.addEventListener?.('voiceschanged', refreshVoices);
  } catch {
    // Ignore environments without full speechSynthesis support
  }
}

function revokeActiveObjectUrl(): void {
  if (currentObjectUrl && typeof URL !== 'undefined') {
    try {
      URL.revokeObjectURL(currentObjectUrl);
    } catch {
      // Ignore revoke errors
    }
    currentObjectUrl = null;
  }
}

function getSharedAudioPlayer(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (!sharedAudioEl) {
    const audio = document.createElement('audio');
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.preload = 'auto';
    audio.style.display = 'none';
    document.body?.appendChild(audio);
    sharedAudioEl = audio;
  }
  return sharedAudioEl;
}

/**
 * Must be called SYNCHRONOUSLY inside a user tap/click handler BEFORE awaiting any API request.
 * Unlocks both the shared HTMLAudioElement and browser SpeechSynthesis on iOS Safari / standalone PWAs.
 */
export function primeDotAudioPlayer(): void {
  initDotVoice();
  unlockAudioEngine();

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      const list = synth.getVoices();
      if (list.length > 0) {
        cachedBrowserVoices = list;
      }
      if (synth.paused) {
        synth.resume();
      }
      if (!speechSynthesisPrimed && !synth.speaking && !synth.pending) {
        speechSynthesisPrimed = true;
        const silentUtterance = new SpeechSynthesisUtterance(' ');
        silentUtterance.volume = 0;
        silentUtterance.rate = 10;
        activeUtterance = silentUtterance;
        silentUtterance.onend = () => {
          if (activeUtterance === silentUtterance) {
            activeUtterance = null;
          }
        };
        silentUtterance.onerror = () => {
          if (activeUtterance === silentUtterance) {
            activeUtterance = null;
          }
        };
        synth.speak(silentUtterance);
      }
    } catch {
      // Ignore speechSynthesis prime issues
    }
  }

  const audio = getSharedAudioPlayer();
  if (!audio) return;
  try {
    // Only prime synchronously if not already actively playing non-silent audio
    if (playbackSnapshot.status === 'playing' && !audio.paused) {
      return;
    }
    audio.muted = true;
    audio.src = SILENT_WAV_DATA_URI;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          // Pause silent prime immediately unless a real clip replaced it
          if (audio.src === SILENT_WAV_DATA_URI) {
            audio.pause();
            audio.currentTime = 0;
          }
          audio.muted = false;
        })
        .catch(() => {
          audio.muted = false;
        });
    } else {
      audio.muted = false;
    }
  } catch {
    audio.muted = false;
  }
}

export function stopDotSpeaking(): void {
  speakGeneration += 1;
  if (activeFetchController) {
    try {
      activeFetchController.abort();
    } catch {
      // Ignore abort errors
    }
    activeFetchController = null;
  }
  if (sharedAudioEl) {
    try {
      sharedAudioEl.onplaying = null;
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // Ignore cleanup errors
    }
  }
  revokeActiveObjectUrl();
  activeUtterance = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      // Only cancel when actually speaking/pending; calling cancel() while idle drops the next utterance on WebKit/Chrome.
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
    } catch {
      // Ignore synthesis cancel errors
    }
  }
  notifyPlayback({ status: 'idle', messageId: null });
}

export function isRawPcmMimeType(mimeType: string): boolean {
  return /audio\/(?:pcm|l16)/i.test(mimeType);
}

export function wrapPcmBytesAsWav(pcmBytes: Uint8Array, mimeType: string): Uint8Array {
  const rateMatch = mimeType.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;

  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const out = new Uint8Array(wavBuffer);
  out.set(pcmBytes, 44);
  return out;
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (isRawPcmMimeType(mimeType)) {
    const wavBytes = wrapPcmBytesAsWav(bytes, mimeType);
    const wavCopy = new Uint8Array(wavBytes.byteLength);
    wavCopy.set(wavBytes);
    const blob = new Blob([wavCopy], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

function speakWithBrowserSynthesis(
  text: string,
  gender: DotVoiceGender,
  volume: number,
  generation: number,
  messageId: string | null
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifyPlayback({ status: 'idle', messageId: null });
    return false;
  }
  if (generation !== speakGeneration) return false;
  try {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
    if (synth.paused) {
      synth.resume();
    }

    const startUtterance = (voices: SpeechSynthesisVoice[]) => {
      if (generation !== speakGeneration) return;
      if (voices.length > 0) {
        cachedBrowserVoices = voices;
      }
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 500));
      utterance.volume = Math.max(0.05, Math.min(1, volume));
      utterance.rate = 1.01;
      utterance.pitch = gender === 'male' ? 0.94 : 1.05;

      const bestVoice = selectBestBrowserVoice(voices, gender);
      if (bestVoice) {
        utterance.voice = bestVoice;
        utterance.lang = bestVoice.lang || 'en-US';
      } else {
        utterance.lang = 'en-US';
      }

      // Retain reference at module level so Safari/Chrome does not GC mid-speech
      activeUtterance = utterance;

      utterance.onstart = () => {
        if (generation === speakGeneration) {
          notifyPlayback({ status: 'playing', messageId });
        }
      };
      utterance.onend = () => {
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        if (generation === speakGeneration) {
          notifyPlayback({ status: 'idle', messageId: null });
        }
      };
      utterance.onerror = () => {
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        if (generation === speakGeneration) {
          notifyPlayback({ status: 'idle', messageId: null });
        }
      };

      if (synth.paused) {
        synth.resume();
      }
      synth.speak(utterance);
    };

    const initialVoices = synth.getVoices();
    const resolvedVoices = initialVoices.length > 0 ? initialVoices : cachedBrowserVoices;
    if (resolvedVoices.length > 0) {
      startUtterance(resolvedVoices);
      return true;
    }

    // Android Chrome often populates getVoices() asynchronously on first load
    let handled = false;
    const finishWait = () => {
      if (handled) return;
      handled = true;
      synth.removeEventListener?.('voiceschanged', onVoicesChanged);
      startUtterance(synth.getVoices());
    };
    const onVoicesChanged = () => {
      if (synth.getVoices().length > 0) {
        finishWait();
      }
    };
    synth.addEventListener?.('voiceschanged', onVoicesChanged);
    window.setTimeout(finishWait, 180);
    return true;
  } catch {
    if (generation === speakGeneration) {
      notifyPlayback({ status: 'idle', messageId: null });
    }
    return false;
  }
}

/**
 * Instant, zero-network Step 1 acknowledgement using browser SpeechSynthesis only.
 * Never consumes Gemini TTS quota or delays processing.
 */
export function speakQuickAcknowledgement(
  text: string,
  options: {
    gender?: DotVoiceGender;
    muted?: boolean;
    volume?: number;
  } = {}
): void {
  const clean = text.trim();
  if (!clean || options.muted) return;
  const volume =
    typeof options.volume === 'number' ? Math.max(0, Math.min(1, options.volume)) : 0.85;
  if (volume <= 0) return;

  const gender: DotVoiceGender = options.gender === 'male' ? 'male' : 'female';
  speakGeneration += 1;
  const currentGen = speakGeneration;

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
      if (synth.paused) {
        synth.resume();
      }
      const liveVoices = synth.getVoices();
      const voices = liveVoices.length > 0 ? liveVoices : cachedBrowserVoices;
      const utterance = new SpeechSynthesisUtterance(clean.slice(0, 120));
      utterance.volume = Math.max(0.05, Math.min(1, volume));
      utterance.rate = 1.04;
      utterance.pitch = gender === 'male' ? 0.94 : 1.05;
      const bestVoice = selectBestBrowserVoice(voices, gender);
      if (bestVoice) {
        utterance.voice = bestVoice;
        utterance.lang = bestVoice.lang || 'en-US';
      } else {
        utterance.lang = 'en-US';
      }
      activeUtterance = utterance;
      utterance.onstart = () => {
        if (currentGen === speakGeneration) {
          notifyPlayback({ status: 'playing', messageId: 'quick-ack' });
        }
      };
      utterance.onend = () => {
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        if (currentGen === speakGeneration) {
          notifyPlayback({ status: 'idle', messageId: null });
        }
      };
      utterance.onerror = () => {
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        if (currentGen === speakGeneration) {
          notifyPlayback({ status: 'idle', messageId: null });
        }
      };
      synth.speak(utterance);
    } catch {
      // Ignore browser synthesis issues silently
    }
  }
}

export async function speakAsDot(
  text: string,
  options: {
    gender?: DotVoiceGender;
    tone?: DotTone;
    muted?: boolean;
    volume?: number;
    isOnline?: boolean;
    messageId?: string | null;
  } = {}
): Promise<boolean> {
  const clean = text.trim();
  if (!clean || options.muted) return false;

  const volume = typeof options.volume === 'number' ? Math.max(0, Math.min(1, options.volume)) : 0.85;
  if (volume <= 0) return false;

  const gender: DotVoiceGender = options.gender === 'male' ? 'male' : 'female';
  const tone: DotTone =
    options.tone === 'focused' || options.tone === 'direct' ? options.tone : 'gentle';
  const messageId = options.messageId ?? null;

  stopDotSpeaking();
  const currentGen = speakGeneration;

  const clippedText = clean.slice(0, 420);
  const cacheKey = `${gender}|${tone}|${clippedText.toLowerCase()}`;
  let resolvedAudio: { audioBase64: string; mimeType: string } | null =
    clientAudioCache.get(cacheKey) ?? null;

  if (!resolvedAudio) {
    if (
      options.isOnline === false ||
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      Date.now() < clientTtsCooldownUntilMs
    ) {
      return speakWithBrowserSynthesis(clean, gender, volume, currentGen, messageId);
    }

    notifyPlayback({ status: 'loading', messageId });

    const controller = new AbortController();
    activeFetchController = controller;
    const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 11000) : null;

    try {
      const resp = await fetch('/api/dot-speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: clippedText,
          gender,
          tone,
        }),
      });

      if (activeFetchController === controller) {
        activeFetchController = null;
      }
      if (currentGen !== speakGeneration) return false;

      if (resp.ok) {
        const data = (await resp.json()) as {
          audioBase64?: string;
          mimeType?: string;
          fallback?: boolean;
          reason?: string;
          retryAfterSec?: number;
        };
        if (data.reason === 'rate_limited') {
          const cooldownSec = typeof data.retryAfterSec === 'number' && data.retryAfterSec > 0 ? data.retryAfterSec : 30;
          clientTtsCooldownUntilMs = Date.now() + cooldownSec * 1000;
        } else if (!data.fallback && typeof data.audioBase64 === 'string' && data.audioBase64.length > 32) {
          resolvedAudio = {
            audioBase64: data.audioBase64,
            mimeType: data.mimeType || 'audio/wav',
          };
          if (clientAudioCache.size >= 30) {
            const oldestKey = clientAudioCache.keys().next().value;
            if (oldestKey) clientAudioCache.delete(oldestKey);
          }
          clientAudioCache.set(cacheKey, resolvedAudio);
        }
      }
    } catch {
      if (activeFetchController === controller) {
        activeFetchController = null;
      }
    } finally {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    }
  }

  if (resolvedAudio && currentGen === speakGeneration) {
    const objectUrl = base64ToBlobUrl(resolvedAudio.audioBase64, resolvedAudio.mimeType);
    const audio = getSharedAudioPlayer();
    if (audio && currentGen === speakGeneration) {
      revokeActiveObjectUrl();
      currentObjectUrl = objectUrl;
      audio.muted = false;
      audio.volume = volume;
      audio.src = objectUrl;

      const played = await new Promise<boolean>((resolve) => {
        let settled = false;
        const settle = (ok: boolean) => {
          if (settled) return;
          settled = true;
          resolve(ok);
        };

        audio.onplaying = () => {
          if (currentGen === speakGeneration) {
            notifyPlayback({ status: 'playing', messageId });
          }
        };
        audio.onended = () => {
          revokeActiveObjectUrl();
          if (currentGen === speakGeneration) {
            notifyPlayback({ status: 'idle', messageId: null });
          }
          settle(true);
        };
        audio.onerror = () => {
          revokeActiveObjectUrl();
          if (currentGen === speakGeneration) {
            notifyPlayback({ status: 'idle', messageId: null });
          }
          settle(false);
        };

        audio
          .play()
          .then(() => {
            if (currentGen === speakGeneration && playbackSnapshot.status !== 'playing') {
              notifyPlayback({ status: 'playing', messageId });
            }
            settle(true);
          })
          .catch(() => {
            revokeActiveObjectUrl();
            if (currentGen === speakGeneration) {
              notifyPlayback({ status: 'idle', messageId: null });
            }
            settle(false);
          });
      });

      if (played || currentGen !== speakGeneration) {
        return played;
      }
    }
  }

  if (currentGen === speakGeneration) {
    return speakWithBrowserSynthesis(clean, gender, volume, currentGen, messageId);
  }
  return false;
}

export function buildDotVoicePreviewLine(preferredName?: string): string {
  const cleanName = preferredName?.trim().split(/\s+/)[0];
  return cleanName
    ? `Hey ${cleanName}, I'm Grow AI. Ready to make today feel calm and clear?`
    : `Hey there, I'm Grow AI. Ready to make today feel calm and clear?`;
}

export async function previewDotVoice(
  gender: DotVoiceGender,
  tone: DotTone,
  preferredName?: string,
  volume: number = 0.85,
  isOnline: boolean = true
): Promise<boolean> {
  const line = buildDotVoicePreviewLine(preferredName);
  return speakAsDot(line, {
    gender,
    tone,
    muted: false,
    volume,
    isOnline,
    messageId: 'voice-preview',
  });
}
