import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearAudioDraftChunks,
  createSafeId,
  loadAudioDraftChunks,
  saveAudioDraftChunk,
} from '../services/offlineStore';

export type RecorderStatus = 'idle' | 'recording' | 'transcribing';

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

export function formatRecordingTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio blob'));
    reader.readAsDataURL(blob);
  });
}

interface UseContinuousRecorderOptions {
  onTranscriptReady?: (rawTranscript: string) => void;
  onEmptyTranscript?: () => void;
}

export function useContinuousRecorder(options: UseContinuousRecorderOptions = {}) {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [chunkCount, setChunkCount] = useState(0);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [reviewTranscript, setReviewTranscript] = useState<string | null>(null);
  const [recorderError, setRecorderError] = useState('');

  const onTranscriptReadyRef = useRef(options.onTranscriptReady);
  onTranscriptReadyRef.current = options.onTranscriptReady;
  const onEmptyTranscriptRef = useRef(options.onEmptyTranscript);
  onEmptyTranscriptRef.current = options.onEmptyTranscript;

  const sessionIdRef = useRef<string>('');
  const isRecordingRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const chunkCounterRef = useRef(0);
  const finalSpeechRef = useRef('');
  const interimSpeechRef = useRef('');
  const timerIntervalRef = useRef<number | null>(null);
  const startedAtMsRef = useRef<number>(0);

  const releaseWakeLock = useCallback(async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    setWakeLockActive(false);
    if (lock && !lock.released) {
      try {
        await lock.release();
      } catch {
        // Ignore release errors
      }
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock) {
        const sentinel = await nav.wakeLock.request('screen');
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const stopTracksAndTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    const stream = mediaStreamRef.current;
    mediaStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
    }
    void releaseWakeLock();
  }, [releaseWakeLock]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isRecordingRef.current) {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      isRecordingRef.current = false;
      stopTracksAndTimer();
    };
  }, [requestWakeLock, stopTracksAndTimer]);

  const startRecording = useCallback(async () => {
    if (isRecordingRef.current || status === 'transcribing') return;

    setRecorderError('');
    setReviewTranscript(null);
    setLiveTranscript('');
    setElapsedSeconds(0);
    setChunkCount(0);
    chunksRef.current = [];
    chunkCounterRef.current = 0;
    finalSpeechRef.current = '';
    interimSpeechRef.current = '';

    const sessionId = createSafeId('rec');
    sessionIdRef.current = sessionId;
    isRecordingRef.current = true;
    startedAtMsRef.current = Date.now();
    setStatus('recording');

    void requestWakeLock();

    timerIntervalRef.current = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtMsRef.current) / 1000));
    }, 250);

    // 1. Capture resilient chunked audio via MediaRecorder (never stops on silence)
    let hasMediaRecorder = false;
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!isRecordingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;

        const mimeCandidates = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg;codecs=opus',
        ];
        const preferredMime =
          typeof MediaRecorder.isTypeSupported === 'function'
            ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
            : '';

        const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            const idx = chunkCounterRef.current++;
            chunksRef.current.push(ev.data);
            setChunkCount(chunksRef.current.length);
            void saveAudioDraftChunk(sessionId, idx, ev.data);
          }
        };

        recorder.start(1000);
        hasMediaRecorder = true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (/notallowed|permission|denied/i.test(msg)) {
          setRecorderError('Microphone permission was blocked — allow mic access or type below.');
        }
      }
    }

    // 2. Live Web Speech fallback (auto-restarts on silence until Done is tapped)
    const SpeechRecCtor =
      (window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionInstanceLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
      }).SpeechRecognition ||
      (window as unknown as {
        webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
      }).webkitSpeechRecognition;

    let hasSpeechRec = false;
    if (SpeechRecCtor) {
      try {
        const recognition = new SpeechRecCtor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = navigator.language || 'en-US';

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          let newFinals = '';
          let currentInterim = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript ?? '';
            if (res.isFinal) {
              newFinals += `${piece} `;
            } else {
              currentInterim += piece;
            }
          }
          if (newFinals) {
            finalSpeechRef.current = `${finalSpeechRef.current} ${newFinals}`.trim();
          }
          interimSpeechRef.current = currentInterim.trim();
          const combined = `${finalSpeechRef.current} ${interimSpeechRef.current}`.trim();
          setLiveTranscript(combined);
        };

        recognition.onerror = () => {
          // Keep MediaRecorder running continuously; auto-restart speech if temporary silence/no-speech
        };

        recognition.onend = () => {
          // Never auto-stop on silence: preserve any trailing interim words and restart while active
          if (interimSpeechRef.current) {
            finalSpeechRef.current = `${finalSpeechRef.current} ${interimSpeechRef.current}`.trim();
            interimSpeechRef.current = '';
          }
          if (isRecordingRef.current) {
            try {
              recognition.start();
            } catch {
              // Ignore rapid restart error
            }
          }
        };

        recognition.start();
        recognitionRef.current = recognition;
        hasSpeechRec = true;
      } catch {
        // SpeechRecognition unavailable
      }
    }

    if (!hasMediaRecorder && !hasSpeechRec) {
      isRecordingRef.current = false;
      stopTracksAndTimer();
      setStatus('idle');
      setRecorderError((prev) => prev || 'Microphone access is unavailable in this browser. Type your note below instead.');
    }
  }, [requestWakeLock, status, stopTracksAndTimer]);

  const finishRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setStatus('transcribing');

    const sessionId = sessionIdRef.current;
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (mr && mr.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 1500);
        mr.onstop = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        try {
          if (typeof mr.requestData === 'function' && mr.state === 'recording') {
            mr.requestData();
          }
          mr.stop();
        } catch {
          window.clearTimeout(timeout);
          resolve();
        }
      });
    }

    stopTracksAndTimer();

    const fallbackTranscript = `${finalSpeechRef.current} ${interimSpeechRef.current}`.trim();
    let audioChunks = chunksRef.current;
    if (audioChunks.length === 0 && sessionId) {
      audioChunks = await loadAudioDraftChunks(sessionId);
    }

    let finalTranscript = fallbackTranscript;
    let transcribeFailureNote = '';

    if (audioChunks.length > 0 && typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const mimeType = audioChunks[0]?.type || 'audio/webm';
        const fullBlob = new Blob(audioChunks, { type: mimeType });
        if (fullBlob.size > 0 && fullBlob.size <= 7_500_000) {
          const audioBase64 = await blobToBase64(fullBlob);
          const resp = await fetch('/api/transcribe-audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, mimeType }),
          });
          if (resp.ok) {
            const data = (await resp.json()) as { transcript?: string; empty?: boolean };
            if (typeof data.transcript === 'string' && data.transcript.trim()) {
              finalTranscript = data.transcript.trim();
            }
          } else {
            const errData = (await resp.json().catch(() => ({}))) as { error?: string; quotaExceeded?: boolean };
            if (errData.quotaExceeded) {
              transcribeFailureNote = 'Daily voice limit reached — type your note below instead.';
            } else if (typeof errData.error === 'string' && errData.error.trim()) {
              transcribeFailureNote = 'Voice transcription had a connection hiccup — tap mic again or type below.';
            }
          }
        }
      } catch {
        transcribeFailureNote = 'Voice transcription could not reach the server — type your note below or try again.';
      }
    }

    if (sessionId) {
      void clearAudioDraftChunks(sessionId);
    }
    chunksRef.current = [];

    setStatus('idle');
    if (finalTranscript) {
      setRecorderError('');
      if (onTranscriptReadyRef.current) {
        setReviewTranscript(null);
        onTranscriptReadyRef.current(finalTranscript);
      } else {
        setReviewTranscript(finalTranscript);
      }
    } else {
      setReviewTranscript(null);
      setRecorderError(
        transcribeFailureNote || 'No speech detected — speak clearly for a moment, then tap Done (or type below).'
      );
      onEmptyTranscriptRef.current?.();
    }
  }, [stopTracksAndTimer]);

  const cancelRecording = useCallback(() => {
    isRecordingRef.current = false;
    const sessionId = sessionIdRef.current;
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.onstop = null;
        mr.stop();
      } catch {
        // Ignore
      }
    }
    stopTracksAndTimer();
    chunksRef.current = [];
    finalSpeechRef.current = '';
    interimSpeechRef.current = '';
    setLiveTranscript('');
    setElapsedSeconds(0);
    setChunkCount(0);
    setReviewTranscript(null);
    setRecorderError('');
    setStatus('idle');
    if (sessionId) {
      void clearAudioDraftChunks(sessionId);
    }
  }, [stopTracksAndTimer]);

  const clearReview = useCallback(() => {
    setReviewTranscript(null);
    setLiveTranscript('');
    setRecorderError('');
  }, []);

  return {
    status,
    elapsedSeconds,
    elapsedFormatted: formatRecordingTimer(elapsedSeconds),
    chunkCount,
    wakeLockActive,
    liveTranscript,
    reviewTranscript,
    setReviewTranscript,
    recorderError,
    startRecording,
    finishRecording,
    cancelRecording,
    clearReview,
  };
}
