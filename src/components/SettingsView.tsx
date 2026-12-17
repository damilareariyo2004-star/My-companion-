import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  ExternalLink,
  HelpCircle,
  Lock,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  MoonStar,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  UserRound,
  Vibrate,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AuthErrorInfo } from '../utils/authErrors';
import type { ThemeMode } from '../hooks/useTheme';
import type {
  DotTone,
  DotVoiceGender,
  NextReminderPreviewItem,
  ReminderItem,
  RoutineItem,
  RoutineLogItem,
  UserPreferences,
} from '../types/companion';
import {
  buildMorningBriefingSummary,
  formatTimeOfDay12h,
} from '../utils/routineEngine';
import { playSound, playUiSound, triggerAppVibration } from '../services/soundEngine';
import {
  getDotPlaybackState,
  previewDotVoice,
  primeDotAudioPlayer,
  stopDotSpeaking,
  subscribeDotPlaybackState,
  type DotPlaybackStatus,
} from '../services/dotVoice';
import { PWAInstallButton } from './PWAInstallButton';
import { fetchPushServerStatus, type PushServerStatus } from '../services/notifications';

interface SettingsViewProps {
  preferences: UserPreferences;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  nextReminders?: NextReminderPreviewItem[];
  user: User | null;
  isOnline: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  onBack: () => void;
  onUpdateBriefingTime: (hhmm: string) => void;
  onToggleMorningBriefingEnabled: (enabled: boolean) => void;
  onUpdateSoundSettings: (patch: {
    soundEnabled?: boolean;
    soundVolume?: number;
    vibrationEnabled?: boolean;
  }) => void;
  onUpdatePlannerSettings: (patch: Partial<UserPreferences>) => void;
  onSendBriefingNow: () => Promise<void>;
  onEnablePush: () => Promise<{ granted: boolean; message: string }>;
  onSendTestPush: () => Promise<string>;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenHelp: () => void;
  authErrorInfo?: AuthErrorInfo | null;
  isSigningIn?: boolean;
}

const BRIEFING_PRESETS = ['05:30', '06:00', '07:00', '08:00'];
const PRONOUN_OPTIONS = ['He / Him', 'She / Her', 'They / Them', 'Prefer not to say'];
const DOT_TONE_OPTIONS: Array<{ id: DotTone; label: string }> = [
  { id: 'gentle', label: 'Gentle' },
  { id: 'focused', label: 'Focused' },
  { id: 'direct', label: 'Direct' },
];
const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; Icon: React.FC<{ className?: string; strokeWidth?: number }> }> = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  label: string;
  testId?: string;
  onChange: (next: boolean) => void;
}> = ({ checked, label, testId, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    data-testid={testId}
    onClick={() => onChange(!checked)}
    className="relative inline-flex items-center min-h-[44px] py-1 shrink-0"
  >
    <span
      className={`relative inline-flex items-center h-9 w-16 rounded-full border-2 transition-colors duration-200 p-1 ${
        checked
          ? 'bg-[#1D4ED8] dark:bg-[#2563EB] border-[#1E40AF] dark:border-[#3B82F6]'
          : 'bg-slate-200 dark:bg-[#243558] border-slate-300 dark:border-[#334873]'
      }`}
    >
      <span
        className={`w-6 h-6 rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-7' : 'translate-x-0'
        }`}
      />
    </span>
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  themeMode,
  onChangeThemeMode,
  reminders,
  routines,
  routineLogs,
  nextReminders = [],
  user,
  isOnline,
  notificationPermission,
  onBack,
  onUpdateBriefingTime,
  onToggleMorningBriefingEnabled,
  onUpdateSoundSettings,
  onUpdatePlannerSettings,
  onSendBriefingNow,
  onEnablePush,
  onSendTestPush,
  onSignIn,
  onSignOut,
  onOpenHelp,
  authErrorInfo = null,
  isSigningIn = false,
}) => {
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [briefingSentNote, setBriefingSentNote] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<DotPlaybackStatus>(
    () => getDotPlaybackState().status
  );
  const [profileSavedNote, setProfileSavedNote] = useState(false);
  const [preferredNameDraft, setPreferredNameDraft] = useState(preferences.preferredName ?? '');
  const [pronounsDraft, setPronounsDraft] = useState(preferences.pronouns ?? '');
  const [dailyFocusDraft, setDailyFocusDraft] = useState(preferences.dailyFocus ?? '');
  const [aiStatus, setAiStatus] = useState<{
    connected: boolean | null;
    label: string;
    whereToAdd?: string;
  }>({ connected: null, label: 'Checking...' });
  const [pushServerStatus, setPushServerStatus] = useState<PushServerStatus | null>(null);

  useEffect(() => {
    return subscribeDotPlaybackState((snap) => {
      setPlaybackStatus(snap.status);
    });
  }, []);

  useEffect(() => {
    setPreferredNameDraft(preferences.preferredName ?? '');
  }, [preferences.preferredName]);

  useEffect(() => {
    setPronounsDraft(preferences.pronouns ?? '');
  }, [preferences.pronouns]);

  useEffect(() => {
    setDailyFocusDraft(preferences.dailyFocus ?? '');
  }, [preferences.dailyFocus]);

  useEffect(() => {
    let active = true;
    fetch('/api/ai-status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setAiStatus({
          connected: Boolean(data.connected),
          label: typeof data.label === 'string' ? data.label : data.connected ? 'Connected' : 'Not connected',
          whereToAdd: typeof data.whereToAdd === 'string' ? data.whereToAdd : undefined,
        });
      })
      .catch(() => {
        if (!active) return;
        setAiStatus({
          connected: false,
          label: 'Not connected',
          whereToAdd: 'AI Studio → Settings → Secrets (or .env locally)',
        });
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!isOnline) {
      setPushServerStatus(null);
      return;
    }
    void fetchPushServerStatus().then((status) => {
      if (active && status) {
        setPushServerStatus(status);
      }
    });
    return () => {
      active = false;
    };
  }, [isOnline, notificationPermission]);

  const morningEnabled = preferences.morningBriefingEnabled !== false;
  const soundEnabled = preferences.soundEnabled !== false;
  const soundVolume = typeof preferences.soundVolume === 'number' ? preferences.soundVolume : 0.7;
  const vibrationEnabled = preferences.vibrationEnabled !== false;
  const alarmStyleEnabled = preferences.alarmStyleEnabled !== false;
  const sundayRestEnabled = preferences.sundayRestEnabled !== false;
  const planTomorrowEnabled = preferences.planTomorrowEnabled !== false;
  const planTomorrowTime = preferences.planTomorrowTime || '21:00';
  const sundayResetReminderEnabled = preferences.sundayResetReminderEnabled !== false;
  const monthGoalsReminderEnabled = preferences.monthGoalsReminderEnabled !== false;
  const aiAllowGratitude = Boolean(preferences.aiAllowGratitude);

  const briefing = buildMorningBriefingSummary(reminders, routines, routineLogs, Date.now(), {
    includeCompletedRoutines: true,
  });

  const handleEnablePush = async () => {
    playSound('pop');
    const result = await onEnablePush();
    setPushFeedback(result.message);
    if (isOnline) {
      const updated = await fetchPushServerStatus();
      if (updated) setPushServerStatus(updated);
    }
  };

  const handleTestPush = async () => {
    playSound('pop');
    const msg = await onSendTestPush();
    setPushFeedback(msg);
    if (isOnline) {
      const updated = await fetchPushServerStatus();
      if (updated) setPushServerStatus(updated);
    }
  };

  const handleSendBriefing = async () => {
    playUiSound('tap');
    await onSendBriefingNow();
    setBriefingSentNote('Morning summary preview sent.');
    setTimeout(() => setBriefingSentNote(null), 4000);
  };

  const triggerVoiceSample = (gender: DotVoiceGender) => {
    primeDotAudioPlayer();
    void previewDotVoice(
      gender,
      preferences.dotTone ?? 'gentle',
      preferredNameDraft || user?.displayName || undefined,
      typeof preferences.soundVolume === 'number' ? preferences.soundVolume : 0.85,
      isOnline
    );
  };

  return (
    <section aria-label="Settings" data-testid="settings-screen" className="space-y-6">
      {/* Header with Back Arrow & Help */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => {
              playSound('pop');
              onBack();
            }}
            data-testid="settings-back-btn"
            aria-label="Go back"
            className="chunky-btn chunky-btn-soft min-w-[44px] h-[44px] flex items-center justify-center shrink-0 mt-0.5"
          >
            <ArrowLeft className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
          </button>
          <div className="space-y-1">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD]">
              Preferences &amp; Alerts
            </p>
            <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-slate-100">
              Settings
            </h1>
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
              Manage appearance, alerts, sounds, rest days, backup, and phone install.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            onOpenHelp();
          }}
          aria-label="Help for Settings"
          className="chunky-btn chunky-btn-soft min-w-[44px] h-[44px] flex items-center justify-center shrink-0"
        >
          <HelpCircle className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* SECTION 0A: APPEARANCE */}
      <div data-testid="settings-appearance-section" className="space-y-2.5">
        <p className="text-[11px] font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Appearance
        </p>

        <div className="chunky-card p-5 space-y-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
              {themeMode === 'dark' ? (
                <Moon className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              ) : themeMode === 'system' ? (
                <Monitor className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Sun className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-900 dark:text-slate-100">Theme</h2>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Choose Light, Dark, or follow your device setting
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {THEME_OPTIONS.map(({ id, label, Icon }) => {
              const active = themeMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`settings-theme-${id}`}
                  aria-pressed={active}
                  onClick={() => {
                    playUiSound('chip');
                    onChangeThemeMode(id);
                  }}
                  className={`min-h-[44px] rounded-[14px] border-2 px-3 text-xs font-black flex items-center justify-center gap-1.5 transition ${
                    active
                      ? 'bg-[#1D4ED8] border-[#1E40AF] text-white shadow-xs'
                      : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* SECTION 0: PERSONALIZATION & DOT'S VOICE */}
      <div data-testid="settings-personalization-section" className="space-y-2.5">
        <p className="text-[11px] font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Personalization &amp; Grow AI’s Voice
        </p>

        <div className="chunky-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <UserRound className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                  Your profile for Grow AI
                </h2>
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  How Grow AI addresses you, remembers your goals, and speaks aloud
                </p>
              </div>
            </div>
            {profileSavedNote && (
              <span className="text-xs font-black text-[#15803D] dark:text-[#86EFAC] shrink-0">
                Saved
              </span>
            )}
          </div>

          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-preferred-name"
                className="block text-xs font-extrabold text-slate-700 dark:text-slate-200"
              >
                Preferred name
              </label>
              <input
                id="settings-preferred-name"
                data-testid="settings-preferred-name"
                type="text"
                maxLength={80}
                value={preferredNameDraft}
                onChange={(e) => setPreferredNameDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = preferredNameDraft.trim();
                  if (trimmed !== (preferences.preferredName ?? '')) {
                    onUpdatePlannerSettings({ preferredName: trimmed });
                    setProfileSavedNote(true);
                    setTimeout(() => setProfileSavedNote(false), 2000);
                  }
                }}
                placeholder={user?.displayName?.split(/\s+/)[0] || 'What should Grow AI call you?'}
                className="companion-input w-full min-h-[44px] px-3.5 py-2 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-extrabold text-slate-700 dark:text-slate-200">
                Gender / Pronouns
              </span>
              <div className="flex flex-wrap gap-2">
                {PRONOUN_OPTIONS.map((opt) => {
                  const active = pronounsDraft === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        playSound('pop');
                        setPronounsDraft(opt);
                        onUpdatePlannerSettings({ pronouns: opt });
                        setProfileSavedNote(true);
                        setTimeout(() => setProfileSavedNote(false), 2000);
                      }}
                      className={`min-h-[44px] rounded-[14px] border-2 px-3 text-xs font-black transition ${
                        active
                          ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                          : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-daily-focus"
                className="block text-xs font-extrabold text-slate-700 dark:text-slate-200"
              >
                Main daily focus or goals
              </label>
              <textarea
                id="settings-daily-focus"
                data-testid="settings-daily-focus"
                rows={2}
                maxLength={300}
                value={dailyFocusDraft}
                onChange={(e) => setDailyFocusDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = dailyFocusDraft.trim();
                  if (trimmed !== (preferences.dailyFocus ?? '')) {
                    onUpdatePlannerSettings({ dailyFocus: trimmed });
                    setProfileSavedNote(true);
                    setTimeout(() => setProfileSavedNote(false), 2000);
                  }
                }}
                placeholder="e.g. Stay consistent with routines and finish key priorities calmly"
                className="companion-input w-full px-3.5 py-2.5 text-sm font-bold placeholder:text-slate-500 dark:placeholder:text-slate-400"
              />
            </div>

            <div className="pt-3 border-t border-[#DCE6F8] dark:border-[#243558] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">
                  Grow AI’s voice
                </span>
                <button
                  type="button"
                  data-testid="settings-preview-voice-btn"
                  onClick={() => {
                    playUiSound('tap');
                    triggerVoiceSample(preferences.dotVoiceGender === 'male' ? 'male' : 'female');
                  }}
                  className={`chunky-btn min-h-[44px] px-3.5 text-xs font-black inline-flex items-center gap-1.5 ${
                    playbackStatus === 'playing' ? 'chunky-btn-primary' : 'chunky-btn-soft'
                  }`}
                >
                  <Volume2
                    className={`w-4 h-4 ${
                      playbackStatus === 'playing'
                        ? 'text-white animate-pulse'
                        : 'text-[#1D4ED8] dark:text-[#93C5FD]'
                    }`}
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                  <span>
                    {playbackStatus === 'playing'
                      ? 'Speaking...'
                      : playbackStatus === 'loading'
                      ? 'Loading voice...'
                      : 'Preview voice'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['female', 'male'] as DotVoiceGender[]).map((g) => {
                  const active = (preferences.dotVoiceGender ?? 'female') === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      data-testid={`settings-voice-${g}`}
                      onClick={() => {
                        playUiSound('chip');
                        onUpdatePlannerSettings({ dotVoiceGender: g });
                        triggerVoiceSample(g);
                      }}
                      className={`min-h-[44px] rounded-[14px] border-2 px-3 text-xs font-black capitalize transition ${
                        active
                          ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                          : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                      }`}
                    >
                      {g} voice
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-extrabold text-slate-700 dark:text-slate-200">
                  Grow AI’s tone
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {DOT_TONE_OPTIONS.map((t) => {
                    const active = (preferences.dotTone ?? 'gentle') === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`settings-tone-${t.id}`}
                        onClick={() => {
                          playSound('pop');
                          onUpdatePlannerSettings({ dotTone: t.id });
                        }}
                        className={`min-h-[44px] rounded-[14px] border-2 px-2 text-xs font-black transition ${
                          active
                            ? 'bg-[#1D4ED8] border-[#1E40AF] text-white'
                            : 'bg-[#F4F8FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558] text-slate-700 dark:text-slate-200 hover:bg-[#E3EDFF] dark:hover:bg-[#1E325C]'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100">
                    Mute Grow AI’s spoken replies
                  </p>
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    {preferences.dotVoiceMuted
                      ? 'Grow AI replies silently in text'
                      : 'Grow AI speaks warm replies & confirmations aloud'}
                  </p>
                </div>
                <ToggleSwitch
                  checked={Boolean(preferences.dotVoiceMuted)}
                  label="Mute Grow AI spoken replies"
                  testId="settings-voice-mute-switch"
                  onChange={(next) => {
                    playSound('pop');
                    if (next) {
                      stopDotSpeaking();
                    } else {
                      primeDotAudioPlayer();
                    }
                    onUpdatePlannerSettings({ dotVoiceMuted: next });
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION A: NOTIFICATIONS */}
      <div data-testid="settings-notifications-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Notifications
        </p>

        {/* Blue "Turn on phone reminders" card */}
        <div
          data-testid="turn-on-reminders-banner"
          className="chunky-card-blue text-white p-5 space-y-3.5"
        >
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-[14px] bg-white/20 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-white" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-lg font-black tracking-tight">
                {notificationPermission === 'granted'
                  ? 'Phone reminders are on'
                  : 'Turn on phone reminders'}
              </h2>
              <p className="text-sm font-bold text-[#E3EDFF] leading-snug">
                {notificationPermission === 'granted'
                  ? 'Companion can alert you for reminders, routines, and morning summaries.'
                  : 'Tap below and choose “Allow” so Companion can notify you even when the app is closed.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {notificationPermission !== 'granted' ? (
              <button
                type="button"
                onClick={() => void handleEnablePush()}
                className="chunky-btn w-full bg-white dark:bg-[#0F172A] text-[#1D4ED8] dark:text-[#93C5FD] border-2 border-[#BFDBFE] dark:border-[#3B82F6]/50 shadow-[0_4px_0_#93C5FD] dark:shadow-[0_4px_0_#1E3A8A] font-black text-sm px-5"
              >
                Turn on phone reminders
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleTestPush()}
                  className="chunky-btn bg-white dark:bg-[#0F172A] text-[#1D4ED8] dark:text-[#93C5FD] border-2 border-[#BFDBFE] dark:border-[#3B82F6]/50 shadow-[0_4px_0_#93C5FD] dark:shadow-[0_4px_0_#1E3A8A] font-black text-xs px-4"
                >
                  Send test push
                </button>
                {pushServerStatus?.configured && !pushServerStatus?.hasSubscription && (
                  <button
                    type="button"
                    onClick={() => void handleEnablePush()}
                    className="chunky-btn bg-white/15 hover:bg-white/25 text-white border border-white/40 font-black text-xs px-4"
                  >
                    Re-sync device push
                  </button>
                )}
              </>
            )}
          </div>

          <div
            data-testid="push-status-summary"
            className="rounded-[12px] bg-white/15 px-3.5 py-2.5 text-[11px] font-bold text-[#E3EDFF] space-y-1"
          >
            <p>
              {!isOnline
                ? 'Offline mode: local timers & cached alerts work while open; background push and AI wait for internet.'
                : pushServerStatus?.configured === false
                ? 'Server push keys (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured yet — alerts work while Companion is open.'
                : pushServerStatus?.subscriptionInvalidated
                ? 'Previous push subscription expired — tap Re-sync device push above.'
                : pushServerStatus?.hasSubscription
                ? 'Background closed-app Web Push is active. Local open-app alerts also work offline.'
                : 'Closed-app push requires permission + internet; local timers still work offline while cached.'}
            </p>
            {isOnline && pushServerStatus?.storageMode === 'ephemeral_tmp' && (
              <p className="text-[#FDE68A]">
                Note: Serverless temporary storage active — add KV/Upstash env vars in production for durable push schedules across cold starts.
              </p>
            )}
          </div>

          {pushFeedback && (
            <p
              role="status"
              className="text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] bg-white dark:bg-[#0F172A] rounded-[14px] px-4 py-2.5"
            >
              {pushFeedback}
            </p>
          )}
        </div>

        {/* Notifications Card */}
        <div className="chunky-card divide-y-2 divide-[#DCE6F8]/80 dark:divide-[#243558] overflow-hidden">
          {/* Morning summary + time chips + Preview alert now */}
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <Sun className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-base font-black text-slate-900 dark:text-slate-100">Morning summary</p>
                  <p className="text-xs font-extrabold text-[#1D4ED8] dark:text-[#93C5FD] tabular-nums">
                    {morningEnabled
                      ? `Daily at ${formatTimeOfDay12h(preferences.morningBriefingTime)}`
                      : 'Off'}
                  </p>
                </div>
              </div>

              <ToggleSwitch
                checked={morningEnabled}
                label="Toggle morning summary"
                testId="morning-plan-switch"
                onChange={(next) => {
                  playSound('pop');
                  onToggleMorningBriefingEnabled(next);
                }}
              />
            </div>

            <div className={`space-y-2.5 transition-opacity ${morningEnabled ? '' : 'opacity-50 pointer-events-none'}`}>
              <label htmlFor="briefing-time" className="block text-xs font-extrabold text-slate-600 dark:text-slate-300">
                Choose morning time (5:30, 6:00, 7:00, 8:00)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {BRIEFING_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`briefing-chip-${preset}`}
                    onClick={() => {
                      playSound('pop');
                      onUpdateBriefingTime(preset);
                    }}
                    className={`chunky-btn px-3.5 text-xs font-black tabular-nums ${
                      preferences.morningBriefingTime === preset
                        ? 'chunky-btn-primary'
                        : 'chunky-btn-soft'
                    }`}
                  >
                    {formatTimeOfDay12h(preset)}
                  </button>
                ))}
                <input
                  id="briefing-time"
                  type="time"
                  value={preferences.morningBriefingTime}
                  aria-label="Custom morning summary time"
                  onChange={(e) => {
                    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) {
                      onUpdateBriefingTime(e.target.value);
                    }
                  }}
                  className="companion-input min-h-[44px] px-3 py-2 text-xs font-black"
                />
              </div>
            </div>

            <div className="companion-subcard p-3.5 space-y-1">
              <p className="text-[11px] font-black uppercase tracking-[0.06em] text-[#1D4ED8] dark:text-[#93C5FD]">
                Notification preview
              </p>
              <p className="text-sm font-black text-slate-900 dark:text-slate-100">{briefing.title}</p>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">{briefing.body}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="preview-alert-now-btn"
                onClick={() => void handleSendBriefing()}
                className="chunky-btn chunky-btn-soft px-4 text-xs font-black"
              >
                Preview alert now
              </button>
              {briefingSentNote && (
                <span className="text-xs font-black text-[#15803D] dark:text-[#86EFAC]">{briefingSentNote}</span>
              )}
            </div>
          </div>

          {/* Plan tomorrow */}
          <div className="px-5 py-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <MoonStar className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100">Plan tomorrow</p>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                    {planTomorrowEnabled
                      ? `Daily at ${formatTimeOfDay12h(planTomorrowTime)}`
                      : 'Off'}
                  </p>
                </div>
              </div>

              <ToggleSwitch
                checked={planTomorrowEnabled}
                label="Toggle Plan tomorrow reminder"
                testId="plan-tomorrow-switch"
                onChange={(next) => {
                  playSound('pop');
                  onUpdatePlannerSettings({ planTomorrowEnabled: next });
                }}
              />
            </div>

            {planTomorrowEnabled && (
              <div className="flex items-center gap-2.5 pl-1">
                <label htmlFor="plan-tomorrow-time" className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
                  Reminder time:
                </label>
                <input
                  id="plan-tomorrow-time"
                  data-testid="plan-tomorrow-time"
                  type="time"
                  value={planTomorrowTime}
                  onChange={(e) => {
                    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) {
                      onUpdatePlannerSettings({ planTomorrowTime: e.target.value });
                    }
                  }}
                  className="companion-input min-h-[44px] px-3 py-1.5 text-sm font-black"
                />
              </div>
            )}
          </div>

          {/* Sunday reset reminder */}
          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <CalendarClock className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Sunday reset</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Sunday at 6:00 PM · Brain dump &amp; week goals
                </p>
              </div>
            </div>

            <ToggleSwitch
              checked={sundayResetReminderEnabled}
              label="Toggle Sunday reset reminder"
              testId="sunday-reset-reminder-switch"
              onChange={(next) => {
                playSound('pop');
                onUpdatePlannerSettings({ sundayResetReminderEnabled: next });
              }}
            />
          </div>

          {/* Month goals reminder */}
          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <Calendar className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Month goals</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  1st of each month at 8:00 AM · Set your month goals
                </p>
              </div>
            </div>

            <ToggleSwitch
              checked={monthGoalsReminderEnabled}
              label="Toggle Month goals reminder"
              testId="month-goals-reminder-switch"
              onChange={(next) => {
                playSound('pop');
                onUpdatePlannerSettings({ monthGoalsReminderEnabled: next });
              }}
            />
          </div>

          {/* Alarm style */}
          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Alarm style</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Looping chime &amp; 3-min repeat alerts for Vital items
                </p>
              </div>
            </div>

            <ToggleSwitch
              checked={alarmStyleEnabled}
              label="Toggle Alarm style"
              testId="alarm-style-switch"
              onChange={(next) => {
                playSound('pop');
                onUpdatePlannerSettings({ alarmStyleEnabled: next });
              }}
            />
          </div>
        </div>

        {/* Next Reminders Card */}
        <div
          data-testid="settings-next-reminders-card"
          className="chunky-card p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-900 dark:text-slate-100">Next reminders</h2>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Upcoming alerts across Today, Week, Month &amp; Routines
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-0.5 text-xs font-black tabular-nums">
              {nextReminders.length}
            </span>
          </div>

          {nextReminders.length === 0 ? (
            <p className="rounded-[14px] bg-[#F4F8FF] dark:bg-[#192642] border-2 border-dashed border-[#DCE6F8] dark:border-[#2A3E66] px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
              No scheduled alerts queued yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {nextReminders.map((item) => {
                const badgeLabel =
                  item.category === 'today'
                    ? 'Today'
                    : item.category === 'week'
                    ? 'This week'
                    : item.category === 'month'
                    ? 'This month'
                    : item.category === 'plan_ahead'
                    ? 'Plan-ahead'
                    : item.category === 'routine'
                    ? 'Routine'
                    : 'Summary';
                return (
                  <li
                    key={item.id}
                    className="companion-subcard px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-white dark:bg-[#131D33] border border-[#DCE6F8] dark:border-[#2A3E66] text-[#1D4ED8] dark:text-[#93C5FD] px-2 py-0.5 text-[11px] font-black">
                          {badgeLabel}
                        </span>
                        <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">{item.title}</p>
                      </div>
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                        {item.subtitle}
                      </p>
                    </div>
                    <span className="rounded-full bg-[#DBEAFE] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] px-2.5 py-1 text-xs font-black tabular-nums shrink-0 whitespace-nowrap">
                      {item.timeLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* SECTION B: SOUND & FEEL */}
      <div data-testid="settings-sound-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Sound &amp; Feel
        </p>

        <div className="chunky-card divide-y-2 divide-[#DCE6F8]/80 dark:divide-[#243558] overflow-hidden">
          <div className="px-5 py-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  {soundEnabled ? (
                    <Volume2 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <VolumeX className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100">UI Sounds</p>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {soundEnabled ? 'Tactile tap sounds & completion chimes on' : 'Muted everywhere'}
                  </p>
                </div>
              </div>

              <ToggleSwitch
                checked={soundEnabled}
                label="Toggle UI Sounds"
                testId="sounds-switch"
                onChange={(next) => {
                  onUpdateSoundSettings({ soundEnabled: next });
                  if (next) setTimeout(() => playUiSound('chip', true), 20);
                }}
              />
            </div>

            <div className="space-y-2.5 pl-1">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="sound-volume-slider" className="text-xs font-extrabold text-slate-600 dark:text-slate-300">
                  Volume ({Math.round(soundVolume * 100)}%)
                </label>
                <button
                  type="button"
                  data-testid="test-sound-btn"
                  onClick={() => playSound('done', true)}
                  className="chunky-btn chunky-btn-soft px-4 text-xs font-black shrink-0"
                >
                  Test sound
                </button>
              </div>
              <input
                id="sound-volume-slider"
                data-testid="sound-volume-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={soundVolume}
                disabled={!soundEnabled}
                onChange={(e) => {
                  const vol = parseFloat(e.target.value);
                  onUpdateSoundSettings({ soundVolume: vol });
                }}
                className="w-full h-11 accent-[#1D4ED8] dark:accent-[#60A5FA] cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>

          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <Vibrate className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Vibration</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Gentle phone buzz when you finish tasks
                </p>
              </div>
            </div>

            <ToggleSwitch
              checked={vibrationEnabled}
              label="Toggle Vibration"
              testId="vibration-switch"
              onChange={(next) => {
                playSound('pop');
                onUpdateSoundSettings({ vibrationEnabled: next });
                if (next) setTimeout(() => triggerAppVibration('item'), 20);
              }}
            />
          </div>
        </div>
      </div>

      {/* SECTION C: REST DAY */}
      <div data-testid="settings-rest-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Rest Day
        </p>

        <div className="chunky-card px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
              <Coffee className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-black text-slate-900 dark:text-slate-100">Sunday rest &amp; reset</p>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Sundays never break routine streaks &amp; show weekly reset
              </p>
            </div>
          </div>

          <ToggleSwitch
            checked={sundayRestEnabled}
            label="Toggle Sunday rest and reset"
            testId="sunday-rest-switch"
            onChange={(next) => {
              playSound('pop');
              onUpdatePlannerSettings({ sundayRestEnabled: next });
            }}
          />
        </div>
      </div>

      {/* SECTION C2: AI & PRIVACY */}
      <div data-testid="settings-ai-privacy-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          AI &amp; Privacy
        </p>

        <div className="chunky-card divide-y-2 divide-[#DCE6F8]/80 dark:divide-[#243558] overflow-hidden">
          <div className="px-5 py-4 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100">Grow AI plan helper</p>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {aiStatus.connected
                      ? 'Gemini parses long voice notes and suggests scopes & reminders.'
                      : 'Using built-in offline smart rules right now.'}
                  </p>
                </div>
              </div>
              <span
                data-testid="ai-status-badge"
                className={`rounded-full px-3 py-1 text-xs font-black shrink-0 ${
                  aiStatus.connected
                    ? 'bg-[#DCFCE7] dark:bg-[#14532D] text-[#15803D] dark:text-[#86EFAC]'
                    : 'bg-[#FFF7ED] dark:bg-[#29170F] text-[#C2410C] dark:text-[#FDBA74] border border-[#FED7AA] dark:border-[#7C2D12]'
                }`}
              >
                {aiStatus.label}
              </span>
            </div>

            {aiStatus.connected === false && (
              <p className="companion-subcard px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 leading-relaxed">
                To connect Grow AI, add <code className="font-black text-[#1D4ED8] dark:text-[#93C5FD]">GEMINI_API_KEY</code>{' '}
                in <strong className="text-slate-900 dark:text-slate-100">{aiStatus.whereToAdd ?? 'AI Studio → Settings → Secrets'}</strong>{' '}
                (or <code className="font-black text-[#1D4ED8] dark:text-[#93C5FD]">.env</code> locally).
              </p>
            )}
          </div>

          <div className="px-5 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Include gratitude notes in AI</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {aiAllowGratitude
                    ? 'Allowed if you ever summarize your week with Grow AI.'
                    : 'Off by default — gratitude reflections never leave your phone for AI.'}
                </p>
              </div>
            </div>

            <ToggleSwitch
              checked={aiAllowGratitude}
              label="Include gratitude notes in AI"
              testId="ai-gratitude-switch"
              onChange={(next) => {
                playSound('pop');
                onUpdatePlannerSettings({ aiAllowGratitude: next });
              }}
            />
          </div>
        </div>
      </div>

      {/* SECTION D: ACCOUNT & BACKUP */}
      <div data-testid="settings-account-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Account &amp; Backup
        </p>

        <div className="chunky-card px-5 py-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-black text-slate-900 dark:text-slate-100">Cloud account</p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                  {user
                    ? 'Synced automatically with your Google account'
                    : 'Sign in with Google to sync automatically'}
                </p>
              </div>
            </div>
            {user && <CheckCircle2 className="w-5 h-5 text-[#15803D] dark:text-[#86EFAC] shrink-0" strokeWidth={2.2} aria-hidden="true" />}
          </div>

          {user ? (
            <div className="space-y-3">
              <div className="companion-subcard px-4 py-3">
                <p className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                  {user.displayName || 'Signed in'}
                </p>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">{user.email}</p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    playUiSound('tap');
                    void onSignOut();
                  }}
                  className="chunky-btn chunky-btn-soft inline-flex items-center gap-2 px-4 text-xs font-black text-slate-700 dark:text-slate-200"
                >
                  <LogOut className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <button
                type="button"
                disabled={isSigningIn}
                data-testid="settings-google-signin-btn"
                onClick={() => {
                  playSound('pop');
                  void onSignIn();
                }}
                className="chunky-btn chunky-btn-primary inline-flex items-center justify-center gap-2 px-5 text-sm font-black disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                <span>{isSigningIn ? 'Opening Google Sign-In...' : 'Sign in with Google to back up'}</span>
              </button>

              {authErrorInfo && (
                <div
                  role="alert"
                  data-testid="settings-auth-error"
                  className="rounded-[14px] bg-[#FFF7ED] dark:bg-[#29170F] border-2 border-[#FED7AA] dark:border-[#7C2D12] p-4 space-y-2.5 text-xs"
                >
                  <p className="font-black text-[#C2410C] dark:text-[#FDBA74]">{authErrorInfo.title}</p>
                  <p className="font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">{authErrorInfo.message}</p>

                  {authErrorInfo.actionType === 'unauthorized_domain' && authErrorInfo.hostname && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          if (navigator.clipboard?.writeText) {
                            void navigator.clipboard.writeText(authErrorInfo.hostname!).then(() => {
                              setCopiedHost(true);
                              setTimeout(() => setCopiedHost(false), 2500);
                            });
                          }
                        }}
                        className="min-h-[40px] rounded-xl bg-white dark:bg-[#192642] border-2 border-[#FED7AA] dark:border-[#7C2D12] px-3 text-xs font-black text-[#C2410C] dark:text-[#FDBA74] inline-flex items-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{copiedHost ? 'Copied domain!' : `Copy ${authErrorInfo.hostname}`}</span>
                      </button>
                      {authErrorInfo.consoleUrl && (
                        <a
                          href={authErrorInfo.consoleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] rounded-xl bg-[#1D4ED8] text-white px-3 text-xs font-black inline-flex items-center gap-1.5"
                        >
                          <span>Firebase Authorized Domains</span>
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}

                  {authErrorInfo.actionType === 'popup_blocked_iframe' && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] rounded-xl bg-[#1D4ED8] text-white px-3.5 text-xs font-black inline-flex items-center gap-1.5"
                    >
                      <span>Open Companion in new tab</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* SECTION E: INSTALL ON PHONE */}
      <div data-testid="settings-install-section" className="space-y-3">
        <p className="text-xs font-black uppercase tracking-[0.08em] text-[#1D4ED8] dark:text-[#93C5FD] px-1">
          Install on Phone
        </p>

        <div className="chunky-card px-5 py-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-[14px] bg-[#E3EDFF] dark:bg-[#1E325C] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-black text-slate-900 dark:text-slate-100">Install Companion on your phone</p>
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                Add Companion to your Home Screen on Android or iPhone so it launches fullscreen with instant reminders.
              </p>
            </div>
          </div>

          <PWAInstallButton />
        </div>
      </div>
    </section>
  );
};
