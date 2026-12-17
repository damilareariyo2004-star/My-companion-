import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ClassificationKind,
  DotCandidateItem,
  DotChatMessage,
  DotDestination,
  DotTone,
  DotVoiceGender,
} from '../types/companion';
import { compressImageFile, type CompressedImageResult } from '../utils/imageCompress';
import { formatExactTime } from '../utils/captureParser';
import { formatTimeOfDay12h } from '../utils/routineEngine';
import { MascotAvatar } from './CompanionMascot';
import { playUiSound } from '../services/soundEngine';
import {
  getDotPlaybackState,
  primeDotAudioPlayer,
  speakAsDot,
  stopDotSpeaking,
  subscribeDotPlaybackState,
  type DotPlaybackSnapshot,
} from '../services/dotVoice';
import { useContinuousRecorder } from '../hooks/useContinuousRecorder';

interface DotChatDrawerProps {
  open: boolean;
  messages: DotChatMessage[];
  isThinking: boolean;
  preferredName?: string;
  dotTone?: DotTone;
  dotVoiceGender?: DotVoiceGender;
  dotVoiceMuted?: boolean;
  soundVolume?: number;
  isOnline?: boolean;
  onToggleMute: () => void;
  onSendMessage: (text: string, image?: CompressedImageResult) => Promise<void>;
  onRetryMessage?: (failedMsg: DotChatMessage) => Promise<void>;
  onUpdateProposedAction?: (
    messageId: string,
    tempId: string,
    patch: Partial<DotCandidateItem>
  ) => void;
  onRemoveProposedAction?: (messageId: string, tempId: string) => void;
  onConfirmProposedActions?: (messageId: string) => void;
  onDismissProposedActions?: (messageId: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

const STARTER_CHIPS = [
  'What should I focus on first today?',
  'Help me draft a polite reply message',
  'Break down my biggest task into 3 steps',
];

export const DotChatDrawer: React.FC<DotChatDrawerProps> = ({
  open,
  messages,
  isThinking,
  preferredName,
  dotTone = 'gentle',
  dotVoiceGender = 'female',
  dotVoiceMuted = false,
  soundVolume = 0.85,
  isOnline = true,
  onToggleMute,
  onSendMessage,
  onRetryMessage,
  onUpdateProposedAction,
  onRemoveProposedAction,
  onConfirmProposedActions,
  onDismissProposedActions,
  onClearHistory,
  onClose,
}) => {
  const [inputText, setInputText] = useState('');
  const [attachedImage, setAttachedImage] = useState<CompressedImageResult | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [playback, setPlayback] = useState<DotPlaybackSnapshot>(() => getDotPlaybackState());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  const recorder = useContinuousRecorder({
    onTranscriptReady: (transcript) => {
      const clean = transcript.trim();
      if (!clean) return;
      void onSendMessage(clean);
    },
    onEmptyTranscript: () => {
      playUiSound('error');
    },
  });

  useEffect(() => {
    return subscribeDotPlaybackState(setPlayback);
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      playUiSound('drawerOpen');
    }
    wasOpenRef.current = open;
    if (open) {
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      }, 60);
    } else if (recorder.status === 'recording') {
      recorder.cancelRecording();
    }
  }, [open, messages.length, isThinking, recorder]);

  if (!open) return null;

  const firstName = preferredName?.trim().split(/\s+/)[0];
  const toneLabel =
    dotTone === 'direct' ? 'Direct' : dotTone === 'focused' ? 'Focused' : 'Gentle';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFile(file);
      setAttachedImage(compressed);
      playUiSound('chip');
    } catch (err: unknown) {
      playUiSound('error');
      setUploadError(err instanceof Error ? err.message : 'Could not read image.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed && !attachedImage) return;
    primeDotAudioPlayer();
    playUiSound('primary');
    const imgToSend = attachedImage || undefined;
    setInputText('');
    setAttachedImage(null);
    setUploadError(null);
    await onSendMessage(trimmed, imgToSend);
    inputRef.current?.focus();
  };

  const handleReplayBubble = (msg: DotChatMessage) => {
    if (playback.messageId === msg.id && playback.status === 'playing') {
      playUiSound('tap');
      stopDotSpeaking();
      return;
    }
    primeDotAudioPlayer();
    playUiSound('tap');
    void speakAsDot(msg.content, {
      gender: dotVoiceGender,
      tone: dotTone,
      muted: false,
      volume: soundVolume,
      isOnline,
      messageId: msg.id,
    });
  };

  const isRecording = recorder.status === 'recording';
  const isTranscribing = recorder.status === 'transcribing';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ask Grow AI assistant"
      data-testid="dot-chat-drawer"
      className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
    >
      <div className="w-full md:max-w-2xl h-[90vh] md:h-[82vh] bg-[#F8FAFF] dark:bg-[#0B1220] rounded-t-[26px] md:rounded-[26px] border-2 border-[#DCE6F8] dark:border-[#243558] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <header className="bg-white dark:bg-[#131D33] border-b-2 border-[#DCE6F8] dark:border-[#243558] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <MascotAvatar
              mood={isThinking || playback.status === 'playing' ? 'bouncing' : 'idle'}
              tone="blue-on-white"
              className="w-10 h-10"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-slate-900 dark:text-slate-100">Ask Grow AI</h2>
                <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-[11px] font-black">
                  {toneLabel}
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                {isThinking
                  ? 'Grow AI is thinking...'
                  : playback.status === 'playing'
                  ? 'Grow AI is speaking...'
                  : firstName
                  ? `Personal AI assistant for ${firstName}`
                  : 'Ask anything, speak, or upload a page'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                playUiSound('tap');
                if (!dotVoiceMuted) {
                  stopDotSpeaking();
                } else {
                  primeDotAudioPlayer();
                }
                onToggleMute();
              }}
              data-testid="chat-mute-toggle"
              aria-label={dotVoiceMuted ? 'Unmute Grow AI voice' : 'Mute Grow AI voice'}
              aria-pressed={!dotVoiceMuted}
              className={`min-h-[44px] min-w-[44px] px-2.5 rounded-[14px] border-2 flex items-center justify-center gap-1 text-xs font-black transition ${
                dotVoiceMuted
                  ? 'bg-slate-100 dark:bg-[#192642] border-slate-200 dark:border-[#243558] text-slate-600 dark:text-slate-300'
                  : 'bg-[#E3EDFF] dark:bg-[#1E325C] border-[#BFDBFE] dark:border-[#3B82F6]/45 text-[#1D4ED8] dark:text-[#93C5FD]'
              }`}
            >
              {dotVoiceMuted ? (
                <VolumeX className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Volume2 className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              )}
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  playUiSound('delete');
                  stopDotSpeaking();
                  onClearHistory();
                }}
                aria-label="Clear chat history"
                className="min-h-[44px] min-w-[44px] rounded-[14px] border-2 border-[#DCE6F8] dark:border-[#243558] bg-white dark:bg-[#192642] text-slate-600 dark:text-slate-300 hover:text-[#C2410C] dark:hover:text-[#FDBA74] flex items-center justify-center transition"
              >
                <Trash2 className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              data-testid="chat-close-btn"
              onClick={() => {
                playUiSound('drawerClose');
                stopDotSpeaking();
                onClose();
              }}
              aria-label="Close Ask Grow AI chat"
              className="min-h-[44px] min-w-[44px] rounded-[14px] border-2 border-[#DCE6F8] dark:border-[#243558] bg-white dark:bg-[#192642] text-slate-700 dark:text-slate-200 hover:text-[#1D4ED8] dark:hover:text-[#93C5FD] flex items-center justify-center transition"
            >
              <X className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Chat History */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
          {messages.length === 0 ? (
            <div className="space-y-4 py-4">
              <div className="chunky-card p-5 space-y-2 text-center">
                <div className="flex justify-center">
                  <MascotAvatar mood="idle" tone="blue-on-white" className="w-14 h-14" />
                </div>
                <p className="text-base font-black text-slate-900 dark:text-slate-100">
                  {firstName ? `Hey ${firstName}, how can I help right now?` : 'How can I help right now?'}
                </p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed max-w-sm mx-auto">
                  Speak with the mic, type a question, or snap a notebook page — I&apos;ll answer and talk it through with you.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
                  Try asking
                </p>
                <div className="flex flex-col gap-2">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => {
                        primeDotAudioPlayer();
                        playUiSound('chip');
                        void onSendMessage(chip);
                      }}
                      className="min-h-[44px] rounded-[14px] bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#243558] hover:border-[#1D4ED8] dark:hover:border-[#60A5FA] px-4 py-2.5 text-left text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] flex items-center gap-2 transition"
                    >
                      <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{chip}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isThisMsgPlaying =
                !isUser && playback.messageId === msg.id && playback.status === 'playing';
              const isThisMsgLoading =
                !isUser && playback.messageId === msg.id && playback.status === 'loading';

              return (
                <div
                  key={msg.id}
                  data-testid={`chat-msg-${msg.role}`}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-[18px] px-4 py-3 space-y-2 border-2 ${
                      isUser
                        ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                        : msg.isError
                        ? 'bg-[#FFF7ED] dark:bg-[#29170F] border-[#FED7AA] dark:border-[#7C2D12] text-slate-900 dark:text-slate-100'
                        : 'bg-white dark:bg-[#131D33] border-[#DCE6F8] dark:border-[#243558] text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {!isUser && (
                      <div className="flex items-center justify-between gap-3">
                        <p
                          className={`text-[11px] font-black uppercase tracking-[0.06em] ${
                            msg.isError ? 'text-[#C2410C] dark:text-[#FDBA74]' : 'text-[#1D4ED8] dark:text-[#93C5FD]'
                          }`}
                        >
                          Grow AI
                        </p>

                        {!msg.isError && (
                          <button
                            type="button"
                            data-testid={`chat-replay-${msg.id}`}
                            onClick={() => handleReplayBubble(msg)}
                            aria-label={
                              isThisMsgPlaying
                                ? 'Stop speaking message'
                                : 'Play Grow AI reply aloud'
                            }
                            className={`min-w-[36px] min-h-[36px] -my-1.5 -mr-1.5 px-2 rounded-xl flex items-center justify-center gap-1 text-[11px] font-black transition ${
                              isThisMsgPlaying
                                ? 'bg-[#1D4ED8] text-white'
                                : 'text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                            }`}
                          >
                            {isThisMsgLoading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Volume2
                                className={`w-3.5 h-3.5 ${isThisMsgPlaying ? 'animate-pulse' : ''}`}
                                strokeWidth={2.2}
                                aria-hidden="true"
                              />
                            )}
                            {isThisMsgPlaying && <span>Stop</span>}
                          </button>
                        )}
                      </div>
                    )}

                    {msg.localImageDataUrl && (
                      <img
                        src={msg.localImageDataUrl}
                        alt="Uploaded page preview"
                        className="max-h-44 rounded-[12px] border border-white/25 object-contain"
                      />
                    )}

                    {!msg.localImageDataUrl && msg.imageSummary && (
                      <p
                        className={`text-[11px] font-bold rounded-lg px-2.5 py-1 ${
                          isUser
                            ? 'bg-white/15 text-[#E3EDFF]'
                            : 'bg-[#F4F8FF] dark:bg-[#192642] text-[#1D4ED8] dark:text-[#93C5FD]'
                        }`}
                      >
                        Photo: {msg.imageSummary}
                      </p>
                    )}

                    {msg.isError && onRetryMessage ? (
                      <button
                        type="button"
                        data-testid="chat-retry-btn"
                        onClick={() => {
                          primeDotAudioPlayer();
                          playUiSound('tap');
                          void onRetryMessage(msg);
                        }}
                        className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#192642] border border-[#FED7AA] dark:border-[#7C2D12] px-3 py-2 text-left text-sm font-black text-[#C2410C] dark:text-[#FDBA74] inline-flex items-center gap-2 hover:bg-[#FFEDD5] dark:hover:bg-[#3A2014] transition"
                      >
                        <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                        <span>{msg.content}</span>
                      </button>
                    ) : (
                      <p className="text-sm font-semibold whitespace-pre-wrap break-words leading-relaxed">
                        {msg.content}
                      </p>
                    )}

                    {/* Conversational Dot Proposed Actions Review Card */}
                    {!isUser && Array.isArray(msg.proposedActions) && msg.proposedActions.length > 0 && (
                      <div
                        data-testid={`chat-proposed-actions-${msg.id}`}
                        className="mt-2 rounded-[14px] border-2 border-[#93C5FD] dark:border-[#3B82F6]/45 bg-[#F4F8FF] dark:bg-[#192642] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black uppercase tracking-wider text-[#1D4ED8] dark:text-[#93C5FD]">
                            {msg.actionsCommitted ? 'Saved to planner' : 'Proposed items (review before saving)'}
                          </span>
                          {msg.actionsCommitted && (
                            <span className="rounded-full bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC] px-2 py-0.5 text-[10px] font-black inline-flex items-center gap-1">
                              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                              Saved
                            </span>
                          )}
                        </div>

                        <div className="space-y-2">
                          {msg.proposedActions.map((act) => {
                            const kindLabel: Record<ClassificationKind, string> = {
                              task: 'Task',
                              scheduled_activity: 'Scheduled',
                              reminder: 'Reminder',
                              routine: 'Routine',
                              project: 'Project',
                              idea: 'Idea',
                              personal_note: 'Note',
                              important_info: 'Info',
                            };
                            return (
                              <div
                                key={act.tempId}
                                className="rounded-xl bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] p-2.5 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <input
                                    type="text"
                                    disabled={Boolean(msg.actionsCommitted)}
                                    value={act.title}
                                    onChange={(e) =>
                                      onUpdateProposedAction?.(msg.id, act.tempId, {
                                        title: e.target.value,
                                      })
                                    }
                                    aria-label="Edit proposed action title"
                                    className="flex-1 min-w-0 bg-transparent text-xs font-black text-slate-900 dark:text-slate-100 focus:outline-none border-b border-transparent focus:border-[#1D4ED8]"
                                  />
                                  {!msg.actionsCommitted && onRemoveProposedAction && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        playUiSound('delete');
                                        onRemoveProposedAction(msg.id, act.tempId);
                                      }}
                                      aria-label={`Remove ${act.title}`}
                                      className="p-1 text-slate-500 hover:text-[#C2410C] dark:text-slate-400"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black">
                                  {act.classification && (
                                    <span className="rounded-md bg-[#EEF2FF] dark:bg-[#1E2B4D] text-[#4338CA] dark:text-[#A5B4FC] px-1.5 py-0.5">
                                      {kindLabel[act.classification] ?? act.classification}
                                    </span>
                                  )}
                                  {!msg.actionsCommitted && onUpdateProposedAction ? (
                                    <select
                                      value={act.destination}
                                      onChange={(e) => {
                                        const nextDest = e.target.value as DotDestination;
                                        onUpdateProposedAction(msg.id, act.tempId, {
                                          destination: nextDest,
                                          todayMode:
                                            nextDest === 'today' ? act.todayMode ?? 'anytime' : undefined,
                                          brainDumpCategory:
                                            nextDest === 'brain_dump'
                                              ? act.brainDumpCategory ?? 'unsorted'
                                              : undefined,
                                          routineTimeOfDay:
                                            nextDest === 'routines' ? act.routineTimeOfDay ?? '08:00' : undefined,
                                          routineIntervalMinutes:
                                            nextDest === 'routines' ? act.routineIntervalMinutes ?? 15 : undefined,
                                        });
                                      }}
                                      aria-label={`Destination for ${act.title}`}
                                      className="rounded-md bg-[#DBEAFE] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-1.5 py-0.5"
                                    >
                                      <option value="today">Today</option>
                                      <option value="week">This week</option>
                                      <option value="month">This month</option>
                                      <option value="routines">Routines</option>
                                      <option value="brain_dump">Brain Dump</option>
                                    </select>
                                  ) : (
                                    <span className="rounded-md bg-[#DBEAFE] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-1.5 py-0.5">
                                      {act.destination}
                                    </span>
                                  )}

                                  {act.destination === 'routines' ? (
                                    <span className="rounded-md bg-[#F4F8FF] dark:bg-[#192642] text-slate-700 dark:text-slate-200 px-1.5 py-0.5">
                                      Daily at {formatTimeOfDay12h(act.routineTimeOfDay || '08:00')}
                                    </span>
                                  ) : act.destination !== 'brain_dump' ? (
                                    <span className="rounded-md bg-[#F4F8FF] dark:bg-[#192642] text-slate-700 dark:text-slate-200 px-1.5 py-0.5">
                                      {act.hasExplicitDateTime === false
                                        ? 'No fixed time'
                                        : formatExactTime(act.dueAtMs)}
                                    </span>
                                  ) : null}

                                  {!msg.actionsCommitted && onUpdateProposedAction ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateProposedAction(msg.id, act.tempId, {
                                          isVital: !act.isVital,
                                        })
                                      }
                                      className={`rounded-md px-1.5 py-0.5 transition ${
                                        act.isVital
                                          ? 'bg-[#FFEDD5] dark:bg-[#431407] text-[#C2410C] dark:text-[#FDBA74]'
                                          : 'bg-slate-100 dark:bg-[#192642] text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {act.isVital ? 'Vital priority' : 'Normal'}
                                    </button>
                                  ) : (
                                    act.isVital && (
                                      <span className="rounded-md bg-[#FFEDD5] text-[#C2410C] px-1.5 py-0.5">
                                        Vital
                                      </span>
                                    )
                                  )}
                                </div>

                                {act.uncertainReason && (
                                  <p className="text-[10px] font-extrabold text-[#C2410C] dark:text-[#FDBA74]">
                                    Needs confirmation: {act.uncertainReason}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {!msg.actionsCommitted && onConfirmProposedActions && (
                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              data-testid={`chat-confirm-actions-${msg.id}`}
                              onClick={() => {
                                primeDotAudioPlayer();
                                playUiSound('primary');
                                onConfirmProposedActions(msg.id);
                              }}
                              className="chunky-btn chunky-btn-primary flex-1 min-h-[40px] px-3 text-xs font-black inline-flex items-center justify-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                              <span>
                                Confirm &amp; Save ({msg.proposedActions.length})
                              </span>
                            </button>
                            {onDismissProposedActions && (
                              <button
                                type="button"
                                data-testid={`chat-dismiss-actions-${msg.id}`}
                                onClick={() => {
                                  playUiSound('tap');
                                  onDismissProposedActions(msg.id);
                                }}
                                className="chunky-btn chunky-btn-soft min-h-[40px] px-3 text-xs font-black"
                              >
                                Dismiss
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {isThinking && (
            <div className="flex justify-start">
              <div className="rounded-[18px] bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#243558] px-4 py-3 flex items-center gap-2.5 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Grow AI is thinking...</span>
              </div>
            </div>
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#131D33] border-t-2 border-[#DCE6F8] dark:border-[#243558] p-3 sm:p-4 space-y-2.5 shrink-0"
        >
          {uploadError && (
            <p className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] px-1">{uploadError}</p>
          )}
          {recorder.recorderError && (
            <p className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] px-1">
              {recorder.recorderError}
            </p>
          )}

          {attachedImage && (
            <div className="companion-subcard flex items-center justify-between gap-2 p-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={attachedImage.dataUrl}
                  alt="Attached photo"
                  className="w-11 h-11 rounded-[10px] object-cover border border-[#DCE6F8] dark:border-[#2A3E66]"
                />
                <span className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD] truncate">
                  {attachedImage.fileName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap');
                  setAttachedImage(null);
                }}
                aria-label="Remove attached photo"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {isRecording ? (
            <div
              data-testid="chat-recording-bar"
              className="rounded-[16px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-[#93C5FD] dark:border-[#3B82F6]/45 p-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-3 h-3 rounded-full bg-[#C2410C] dark:bg-[#FB923C] animate-pulse shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">Listening to you...</p>
                  <p className="text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] tabular-nums">
                    {recorder.elapsedFormatted}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="chat-mic-cancel-btn"
                  onClick={() => {
                    playUiSound('delete');
                    recorder.cancelRecording();
                  }}
                  className="chunky-btn chunky-btn-soft min-h-[44px] px-3 text-xs font-black text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="chat-mic-done-btn"
                  onClick={() => {
                    primeDotAudioPlayer();
                    playUiSound('micStop');
                    void recorder.finishRecording();
                  }}
                  className="chunky-btn chunky-btn-done min-h-[44px] px-3.5 text-xs font-black inline-flex items-center gap-1"
                >
                  <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </div>
            </div>
          ) : isTranscribing ? (
            <div className="companion-subcard p-3 flex items-center gap-2 text-xs font-black text-[#1D4ED8] dark:text-[#93C5FD]">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Got it, preparing your message...</span>
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => {
                  playUiSound('tap');
                  fileInputRef.current?.click();
                }}
                aria-label="Upload photo to Ask Grow AI"
                className="chunky-btn chunky-btn-soft min-w-[46px] min-h-[46px] flex items-center justify-center shrink-0"
              >
                <Camera className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="chat-mic-btn"
                disabled={isThinking}
                onClick={() => {
                  primeDotAudioPlayer();
                  playUiSound('micStart');
                  void recorder.startRecording();
                }}
                aria-label="Speak to Ask Grow AI"
                className="chunky-btn chunky-btn-soft min-w-[46px] min-h-[46px] flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <Mic className="w-5 h-5 text-[#1D4ED8] dark:text-[#93C5FD]" strokeWidth={2.2} aria-hidden="true" />
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                maxLength={2000}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit(e);
                  }
                }}
                data-testid="chat-composer-input"
                placeholder="Ask Grow AI or tap mic to speak..."
                aria-label="Ask Grow AI message"
                className="companion-input flex-1 min-w-0 min-h-[46px] max-h-28 resize-none px-3.5 py-2.5 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
              />

              <button
                type="submit"
                disabled={isThinking || (!inputText.trim() && !attachedImage)}
                data-testid="chat-send-btn"
                aria-label="Send message to Grow AI"
                className="chunky-btn chunky-btn-primary min-w-[48px] min-h-[46px] px-3.5 flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <Send className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
