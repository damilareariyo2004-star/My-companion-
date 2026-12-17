import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Bell,
  CalendarCheck2,
  Check,
  Home,
  Layers,
  MessageSquare,
  Mic,
  Repeat,
  Settings,
  X,
} from 'lucide-react';
import { auth, firebaseConfig, googleProvider } from './firebase';
import { classifyGoogleSignInError, type AuthErrorInfo } from './utils/authErrors';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useTheme } from './hooks/useTheme';
import {
  deleteChatMessageInCloud,
  deletePlannerEntryInCloud,
  deletePlannerItemInCloud,
  deleteReminderInCloud,
  deleteRoutineInCloud,
  flushOfflineQueue,
  savePushSubscriptionInCloud,
  subscribeToUserVault,
  upsertChatMessageInCloud,
  upsertPlannerEntryInCloud,
  upsertPlannerItemInCloud,
  upsertReminderInCloud,
  upsertRoutineInCloud,
  upsertRoutineLogInCloud,
  upsertUserProfileInCloud,
} from './services/firebaseSync';
import {
  dismissNotificationsByTag,
  enableBackgroundPushNotifications,
  showSwNotification,
  subscribeForegroundFCM,
  syncScheduleToServer,
} from './services/notifications';
import {
  ensureAudioAutoUnlock,
  playSound,
  playUiSound,
  setSoundPreferences,
  startAlarmLoop,
  stopAlarmLoop,
} from './services/soundEngine';
import {
  initDotVoice,
  primeDotAudioPlayer,
  speakAsDot,
  stopDotSpeaking,
} from './services/dotVoice';
import {
  buildEmptyState,
  createSafeId,
  getOrCreateDeviceId,
  hasSeenWelcomeTour,
  loadLocalState,
  loadLocalStateSync,
  markWelcomeTourSeen,
  saveLocalState,
  type LocalCompanionState,
} from './services/offlineStore';
import type {
  AppTab,
  BrainDumpCategory,
  BrainDumpItem,
  Challenge30State,
  DotCandidateItem,
  DotChatMessage,
  DotDraftState,
  DotTone,
  DotVoiceGender,
  ItemScope,
  ItemType,
  MoodLevel,
  MonthGoalItem,
  QuickWinItem,
  ReminderItem,
  ReminderMode,
  RoutineItem,
  RoutineLogItem,
  TodaySubView,
  UserPreferences,
  WeekGoalItem,
} from './types/companion';
import {
  buildCaptureDraftSpokenText,
  classifyCaptureIntentOffline,
  classifyDotChatFailure,
  formatExactTime,
  formatPersonalizedConfirmation,
  interpretCaptureOffline,
  parseCaptureOffline,
  refinePhotoCandidateItems,
} from './utils/captureParser';
import { parseDeterministicTime } from './utils/timeParser';
import { compressImageFile, type CompressedImageResult } from './utils/imageCompress';
import {
  ROUTINE_COLORS,
  buildMorningBriefingSummary,
  computeDueWindowEndMs,
  computeNextScheduledReminders,
  computeRoutineStreak,
  computeTotalOpenWeekCount,
  evaluateBeforeTimeNudges,
  evaluateDueRoutines,
  evaluateDueVitalAlarms,
  evaluatePlanAheadNudges,
  evaluateScheduledPlannerTriggers,
  formatClockTime,
  formatNotificationTitle,
  formatTimeOfDay12h,
  getLocalDateKey,
  getMilestoneHit,
  getMonthKey,
  getRecurrencePeriodKey,
  getTodayScheduledMs,
  getWeekKeyMonday,
  incrementCountedReminder,
  isItemSnoozedInFuture,
  isSameLocalDay,
  isTodayItemOverdue,
  isTodayTimelineReminder,
  rolloverEndOfDayMissedItems,
  shouldAllowAiForContent,
} from './utils/routineEngine';
import { AuthWelcomeScreen } from './components/AuthWelcomeScreen';
import { BrainDumpView } from './components/BrainDumpView';
import { CaptureView } from './components/CaptureView';
import { InstallCompanionBanner } from './components/PWAInstallButton';
import {
  CelebrationOverlay,
  triggerHaptic,
  type CelebrationState,
} from './components/CelebrationOverlay';
import { CompanionLogo } from './components/CompanionLogo';
import { MascotAvatar, type MascotMood } from './components/CompanionMascot';
import { DotChatDrawer } from './components/DotChatDrawer';
import { ImageActionCard } from './components/ImageActionCard';
import { OnboardingFlow } from './components/OnboardingFlow';
import { ProgressRing } from './components/ProgressRing';
import { ProgressView } from './components/ProgressView';
import { RoutinesView } from './components/RoutinesView';
import { ScreenHelpModal } from './components/ScreenHelpModal';
import { SettingsView } from './components/SettingsView';
import { SnoozeModal, type SnoozeTarget } from './components/SnoozeModal';
import { SplashScreen } from './components/SplashScreen';
import { TodayView } from './components/TodayView';
import { VitalAlarmOverlay } from './components/VitalAlarmOverlay';
import { WelcomeTourModal } from './components/WelcomeTourModal';

function isAutostartMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('autostart') === '1';
}

export default function App() {
  const isOnline = useOnlineStatus();
  const { themeMode, setThemeMode } = useTheme();
  const autostart = useMemo(() => isAutostartMode(), []);

  const [showSplash, setShowSplash] = useState(() => !autostart);
  const [showTour, setShowTour] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [celebration, setCelebration] = useState<CelebrationState | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<SnoozeTarget | null>(null);
  const [mascotBouncing, setMascotBouncing] = useState(false);
  const [micTriggerToken, setMicTriggerToken] = useState(0);
  const [pendingMicStart, setPendingMicStart] = useState(false);
  const [streakPulseToken, setStreakPulseToken] = useState(0);

  const [activeTab, setActiveTab] = useState<AppTab>('capture');
  const [todaySubView, setTodaySubView] = useState<TodaySubView>('day');
  const [state, setState] = useState<LocalCompanionState>(() => loadLocalStateSync());
  const [hydrated, setHydrated] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudProfileChecked, setCloudProfileChecked] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authErrorInfo, setAuthErrorInfo] = useState<AuthErrorInfo | null>(null);

  const [isParsingOnline, setIsParsingOnline] = useState(false);
  const [dotDraftState, setDotDraftState] = useState<DotDraftState | null>(null);
  const [lastCaptured, setLastCaptured] = useState<ReminderItem | null>(null);
  const [askDotOpen, setAskDotOpen] = useState(false);
  const [isDotChatThinking, setIsDotChatThinking] = useState(false);
  const [pendingUploadedImage, setPendingUploadedImage] = useState<CompressedImageResult | null>(null);
  const [pendingImageDefaultDest, setPendingImageDefaultDest] = useState<'today' | 'brain_dump'>('today');
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [activeTestPromptId, setActiveTestPromptId] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const firedLocalAlertsRef = useRef<Set<string>>(new Set());
  const seenOverdueIdsRef = useRef<Set<string> | null>(null);
  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mascotTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRolloverKeyRef = useRef<string>('');
  const lastMainTabRef = useRef<AppTab>('capture');
  const stateRef = useRef(state);
  stateRef.current = state;

  // Sync audio preferences and unlock Web Audio on first user interaction
  useEffect(() => {
    setSoundPreferences({
      enabled: state.preferences.soundEnabled !== false,
      volume: typeof state.preferences.soundVolume === 'number' ? state.preferences.soundVolume : 0.7,
      vibrationEnabled: state.preferences.vibrationEnabled !== false,
    });
  }, [
    state.preferences.soundEnabled,
    state.preferences.soundVolume,
    state.preferences.vibrationEnabled,
  ]);

  useEffect(() => {
    ensureAudioAutoUnlock();
    initDotVoice();
  }, []);

  const handleSplashDone = useCallback(() => {
    setShowSplash(false);
    if (!autostart && !hasSeenWelcomeTour()) {
      setShowTour(true);
    }
  }, [autostart]);

  const handleFinishTour = useCallback(() => {
    markWelcomeTourSeen();
    setShowTour(false);
  }, []);

  const triggerMascotBounce = useCallback(() => {
    if (mascotTimerRef.current) clearTimeout(mascotTimerRef.current);
    setMascotBouncing(true);
    mascotTimerRef.current = setTimeout(() => setMascotBouncing(false), 1200);
  }, []);

  const triggerCelebration = useCallback(
    (
      kind: 'item' | 'all' | 'milestone',
      label: string,
      milestoneDays?: number,
      soundOverride?: 'streakUp'
    ) => {
      if (celebrationTimerRef.current) {
        clearTimeout(celebrationTimerRef.current);
      }
      if (kind === 'milestone') playSound('milestone');
      else if (kind === 'all') playSound('allDone');
      else if (soundOverride === 'streakUp') playSound('streakUp');
      else playSound('done');

      triggerHaptic(kind);
      triggerMascotBounce();
      const id = Date.now();
      setCelebration({ id, kind, label, milestoneDays });
      celebrationTimerRef.current = setTimeout(() => {
        setCelebration((curr) => (curr?.id === id ? null : curr));
      }, 1500);
    },
    [triggerMascotBounce]
  );

  const evaluateCompletionCelebration = useCallback(
    (
      nextReminders: ReminderItem[],
      nextRoutines: RoutineItem[],
      nextLogs: RoutineLogItem[],
      soundOverride?: 'streakUp'
    ) => {
      const now = Date.now();
      const todayKey = getLocalDateKey(now);
      const todayTasks = nextReminders.filter(
        (r) =>
          isTodayTimelineReminder(r) &&
          (isSameLocalDay(r.dueAtMs, now) || (r.status === 'pending' && r.dueAtMs < now))
      );
      const activeRoutines = nextRoutines.filter((r) => r.active);
      const doneTasks = todayTasks.filter((r) => r.status === 'done').length;
      const doneRoutines = activeRoutines.filter((rt) =>
        nextLogs.some(
          (l) => l.routineId === rt.id && l.dateKey === todayKey && (l.status === 'done' || l.status === 'skipped')
        )
      ).length;
      const total = todayTasks.length + activeRoutines.length;
      const completed = doneTasks + doneRoutines;

      if (total > 0 && completed >= total) {
        triggerCelebration('all', 'You checked off everything for today!');
      } else {
        triggerCelebration('item', 'Marked done!', undefined, soundOverride);
      }
    },
    [triggerCelebration]
  );

  const handleSelectTab = useCallback((tab: AppTab) => {
    playUiSound('tab');
    if (tab !== 'settings') {
      lastMainTabRef.current = tab;
    }
    setActiveTab(tab);
    setCelebration(null);
  }, []);

  const showToast = useCallback((msg: string) => {
    setBannerMessage(msg);
    setTimeout(() => {
      setBannerMessage((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  // 1. Load offline IndexedDB state immediately on mount
  useEffect(() => {
    let mounted = true;
    void loadLocalState().then((loaded) => {
      if (!mounted) return;
      setState(loaded);
      setHydrated(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Persist every local state change to IndexedDB immediately
  useEffect(() => {
    if (!hydrated) return;
    void saveLocalState(state);
  }, [state, hydrated]);

  // 2. Firebase Auth listener + redirect completion
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        setAuthErrorInfo(null);
      } else {
        setCloudProfileChecked(false);
      }
    });
    void getRedirectResult(auth).catch((err: unknown) => {
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      const classified = classifyGoogleSignInError(err, {
        hostname: window.location.hostname,
        inIframe,
        projectId: firebaseConfig.projectId,
      });
      if (classified.actionType !== 'cancelled') {
        setAuthErrorInfo(classified);
      }
    });
    return () => unsub();
  }, []);

  // 3. Real-time Firestore sync when signed in & online
  useEffect(() => {
    if (!authReady || !user) return;
    let initialProfileCreated = false;

    const unsub = subscribeToUserVault(user.uid, {
      onReminders: (cloudReminders) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'reminders').map((q) => q.docId)
          );
          const localPending = prev.reminders.filter((r) => pendingIds.has(r.id));
          const merged = [
            ...localPending,
            ...cloudReminders.filter((c) => !pendingIds.has(c.id)),
          ].sort((a, b) => a.dueAtMs - b.dueAtMs);
          return { ...prev, reminders: merged };
        });
      },
      onRoutines: (cloudRoutines) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'routines').map((q) => q.docId)
          );
          const localPending = prev.routines.filter((r) => pendingIds.has(r.id));
          const merged = [
            ...localPending,
            ...cloudRoutines.filter((c) => !pendingIds.has(c.id)),
          ];
          return { ...prev, routines: merged };
        });
      },
      onRoutineLogs: (cloudLogs) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'routineLogs').map((q) => q.docId)
          );
          const localPending = prev.routineLogs.filter((l) => pendingIds.has(l.id));
          const merged = [
            ...localPending,
            ...cloudLogs.filter((c) => !pendingIds.has(c.id)),
          ];
          return { ...prev, routineLogs: merged };
        });
      },
      onPlannerItems: (cloudItems) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'plannerItems').map((q) => q.docId)
          );
          return {
            ...prev,
            quickWins: [
              ...prev.quickWins.filter((i) => pendingIds.has(i.id)),
              ...cloudItems.quickWins.filter((c) => !pendingIds.has(c.id)),
            ],
            monthGoals: [
              ...prev.monthGoals.filter((i) => pendingIds.has(i.id)),
              ...cloudItems.monthGoals.filter((c) => !pendingIds.has(c.id)),
            ],
            weekGoals: [
              ...prev.weekGoals.filter((i) => pendingIds.has(i.id)),
              ...cloudItems.weekGoals.filter((c) => !pendingIds.has(c.id)),
            ],
            brainDumpItems: [
              ...prev.brainDumpItems.filter((i) => pendingIds.has(i.id)),
              ...cloudItems.brainDumpItems.filter((c) => !pendingIds.has(c.id)),
            ],
          };
        });
      },
      onPlannerEntries: (cloudEntries) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'plannerEntries').map((q) => q.docId)
          );
          const nextMoods = { ...cloudEntries.dailyMoods };
          for (const [k, v] of Object.entries(prev.dailyMoods)) {
            if (pendingIds.has(`mood_${k}`)) nextMoods[k] = v;
          }
          const nextReflections = { ...cloudEntries.weekReflections };
          for (const [k, v] of Object.entries(prev.weekReflections)) {
            if (pendingIds.has(`reflection_${k}`)) nextReflections[k] = v;
          }
          const nextWeekWords = { ...cloudEntries.weekWords };
          for (const [k, v] of Object.entries(prev.weekWords)) {
            if (pendingIds.has(`word_${k}`) || pendingIds.has(`weekword_${k}`)) nextWeekWords[k] = v;
          }
          const nextWeekResetChecks = { ...cloudEntries.weekResetChecks };
          for (const [k, v] of Object.entries(prev.weekResetChecks)) {
            if (pendingIds.has(`reset_${k}`) || pendingIds.has(`weekreset_${k}`)) nextWeekResetChecks[k] = v;
          }
          const nextMonthReviews = { ...cloudEntries.monthReviews };
          for (const [k, v] of Object.entries(prev.monthReviews)) {
            if (pendingIds.has(`review_${k}`) || pendingIds.has(`monthreview_${k}`)) nextMonthReviews[k] = v;
          }
          const nextChallenge = pendingIds.has('challenge_30_active')
            ? prev.challenge30
            : cloudEntries.challenge30;
          return {
            ...prev,
            dailyMoods: nextMoods,
            weekReflections: nextReflections,
            weekWords: nextWeekWords,
            weekResetChecks: nextWeekResetChecks,
            monthReviews: nextMonthReviews,
            challenge30: nextChallenge,
          };
        });
      },
      onPreferences: (prefs, meta) => {
        if (meta?.exists) {
          setState((prev) => ({
            ...prev,
            preferences: { ...prev.preferences, ...prefs },
          }));
        } else if (!initialProfileCreated) {
          initialProfileCreated = true;
          void upsertUserProfileInCloud(
            user.uid,
            user.email || '',
            user.displayName || '',
            stateRef.current.preferences
          ).catch(() => {});
        }
        setCloudProfileChecked(true);
      },
      onChatMessages: (cloudMessages) => {
        setState((prev) => {
          const pendingIds = new Set(
            prev.syncQueue.filter((q) => q.collection === 'chatMessages').map((q) => q.docId)
          );
          const localThumbs = new Map(
            prev.chatMessages
              .filter((m) => Boolean(m.localImageDataUrl))
              .map((m) => [m.id, m.localImageDataUrl!])
          );
          const mergedCloud = cloudMessages.map((c) => ({
            ...c,
            localImageDataUrl: localThumbs.get(c.id),
          }));
          const merged = [
            ...prev.chatMessages.filter((m) => pendingIds.has(m.id)),
            ...mergedCloud.filter((c) => !pendingIds.has(c.id)),
          ].sort((a, b) => a.clientCreatedAtMs - b.clientCreatedAtMs);
          return { ...prev, chatMessages: merged };
        });
      },
    });

    return () => unsub();
  }, [authReady, user]);

  // 3b. End-of-day rollover to 'missed' on load & midnight cross
  useEffect(() => {
    if (!hydrated) return;
    const todayKey = getLocalDateKey(nowTick);
    if (lastRolloverKeyRef.current === todayKey) return;
    lastRolloverKeyRef.current = todayKey;

    const curr = stateRef.current;
    const rolled = rolloverEndOfDayMissedItems(
      curr.reminders,
      curr.routines,
      curr.routineLogs,
      nowTick,
      curr.preferences.sundayRestEnabled !== false
    );
    if (!rolled.changed) return;

    setState((prev) => ({
      ...prev,
      reminders: rolled.nextReminders,
      routineLogs: rolled.nextLogs,
    }));

    if (isOnline && user) {
      for (const remId of rolled.updatedReminderIds) {
        const rem = rolled.nextReminders.find((r) => r.id === remId);
        if (rem) void upsertReminderInCloud(user.uid, rem).catch(() => {});
      }
      for (const logId of rolled.updatedLogIds) {
        const log = rolled.nextLogs.find((l) => l.id === logId);
        const rt = log ? curr.routines.find((r) => r.id === log.routineId) : undefined;
        if (log) void upsertRoutineLogInCloud(user.uid, log, rt).catch(() => {});
      }
    }
  }, [hydrated, nowTick, isOnline, user]);

  // 4. Automatic Offline -> Online Queue Flush + Schedule Sync
  const runSync = useCallback(async () => {
    if (!isOnline || !hydrated) return;
    const current = stateRef.current;
    const hasWork =
      current.syncQueue.length > 0 || current.reminders.some((r) => r.needsAiRefine);

    if (hasWork) {
      const { nextState, refinedCount, syncedCount } = await flushOfflineQueue(
        user?.uid ?? null,
        user?.email ?? '',
        user?.displayName ?? '',
        current
      );
      setState(nextState);
      if (refinedCount > 0 || syncedCount > 0) {
        showToast(
          `Backed up ${syncedCount > 0 ? `${syncedCount} items` : 'updates'}${
            refinedCount > 0 ? ` · ${refinedCount} times updated` : ''
          }`
        );
      }
    }

    const curMonthKey = getMonthKey(Date.now());
    const curMonthGoals = stateRef.current.monthGoals.filter((g) => g.monthKey === curMonthKey);
    await syncScheduleToServer({
      reminders: stateRef.current.reminders,
      routines: stateRef.current.routines,
      routineLogs: stateRef.current.routineLogs,
      morningBriefingTime: stateRef.current.preferences.morningBriefingTime,
      planTomorrowEnabled: stateRef.current.preferences.planTomorrowEnabled,
      planTomorrowTime: stateRef.current.preferences.planTomorrowTime,
      sundayResetReminderEnabled: stateRef.current.preferences.sundayResetReminderEnabled,
      monthGoalsReminderEnabled: stateRef.current.preferences.monthGoalsReminderEnabled,
      alarmStyleEnabled: stateRef.current.preferences.alarmStyleEnabled,
      openWeekDumpCount: computeTotalOpenWeekCount(
        stateRef.current.reminders,
        stateRef.current.brainDumpItems,
        Date.now()
      ),
      monthGoalsDone: curMonthGoals.filter((g) => g.done).length,
      monthGoalsTotal: curMonthGoals.length,
    });
  }, [isOnline, hydrated, user, showToast]);

  useEffect(() => {
    if (isOnline && hydrated) {
      void runSync();
    }
  }, [isOnline, hydrated, user, runSync]);

  // Sync schedule to backend whenever items or planner prefs change while online
  useEffect(() => {
    if (!hydrated || !isOnline) return;
    const now = Date.now();
    const curMonthKey = getMonthKey(now);
    const curMonthGoals = state.monthGoals.filter((g) => g.monthKey === curMonthKey);
    void syncScheduleToServer({
      reminders: state.reminders,
      routines: state.routines,
      routineLogs: state.routineLogs,
      morningBriefingTime: state.preferences.morningBriefingTime,
      planTomorrowEnabled: state.preferences.planTomorrowEnabled,
      planTomorrowTime: state.preferences.planTomorrowTime,
      sundayResetReminderEnabled: state.preferences.sundayResetReminderEnabled,
      monthGoalsReminderEnabled: state.preferences.monthGoalsReminderEnabled,
      alarmStyleEnabled: state.preferences.alarmStyleEnabled,
      openWeekDumpCount: computeTotalOpenWeekCount(state.reminders, state.brainDumpItems, now),
      monthGoalsDone: curMonthGoals.filter((g) => g.done).length,
      monthGoalsTotal: curMonthGoals.length,
    });
  }, [
    hydrated,
    isOnline,
    state.reminders,
    state.routines,
    state.routineLogs,
    state.brainDumpItems,
    state.monthGoals,
    state.preferences.morningBriefingTime,
    state.preferences.planTomorrowEnabled,
    state.preferences.planTomorrowTime,
    state.preferences.sundayResetReminderEnabled,
    state.preferences.monthGoalsReminderEnabled,
    state.preferences.alarmStyleEnabled,
  ]);

  // 5. Routine response handler (supports Done, Not yet, Missed, Skipped, and Catch-up)
  const handleRespondRoutine = useCallback(
    (
      routine: RoutineItem,
      action: 'done' | 'not_yet' | 'missed' | 'skipped',
      dateKeyOverride?: string,
      snoozeMinutesOverride?: number,
      snoozedUntilOverride?: number
    ) => {
      const now = Date.now();
      const dateKey = dateKeyOverride ?? getLocalDateKey(now);
      const logId = `log_${routine.id}_${dateKey}`;
      const ownerId = user?.uid ?? 'local';

      const existing = stateRef.current.routineLogs.find((l) => l.id === logId);
      if (existing?.status === 'done') return;

      const prevStreak = computeRoutineStreak(routine.id, stateRef.current.routineLogs, now);
      const nextStatus: RoutineLogItem['status'] = action === 'not_yet' ? 'snoozed' : action;
      const isSnoozeAction = action === 'not_yet';
      const snoozeMins = snoozeMinutesOverride ?? routine.repeatIntervalMinutes;
      const nextSnoozedUntilMs = isSnoozeAction
        ? snoozedUntilOverride ?? now + snoozeMins * 60_000
        : undefined;

      const updatedLog: RoutineLogItem = {
        id: logId,
        ownerId,
        routineId: routine.id,
        routineTitle: routine.title,
        dateKey,
        scheduledTime: routine.timeOfDay,
        status: nextStatus,
        attempts: (existing?.attempts ?? 0) + (action === 'skipped' ? 0 : 1),
        snoozeCount: isSnoozeAction ? (existing?.snoozeCount ?? 0) + 1 : existing?.snoozeCount ?? 0,
        snoozedUntilMs: nextSnoozedUntilMs,
        caughtUp: action === 'done' && existing?.status === 'missed' ? true : existing?.caughtUp,
        respondedAtMs: now,
        pendingSync: !isOnline || !user,
        clientCreatedAtMs: existing?.clientCreatedAtMs ?? now,
        clientUpdatedAtMs: now,
      };

      const nextLogsSnapshot = existing
        ? stateRef.current.routineLogs.map((l) => (l.id === logId ? updatedLog : l))
        : [updatedLog, ...stateRef.current.routineLogs];

      setState((prev) => {
        const prevExisting = prev.routineLogs.find((l) => l.id === logId);
        if (prevExisting?.status === 'done') return prev;

        const nextLogs = prevExisting
          ? prev.routineLogs.map((l) => (l.id === logId ? updatedLog : l))
          : [updatedLog, ...prev.routineLogs];

        let nextQueue = prev.syncQueue;
        if (!isOnline || !user) {
          const needsRoutineSync =
            (routine.ownerId === 'local' || Boolean(routine.pendingSync)) &&
            !prev.syncQueue.some(
              (q) => q.collection === 'routines' && q.docId === routine.id && q.action === 'upsert'
            );
          nextQueue = [
            ...prev.syncQueue.filter((q) => !(q.collection === 'routineLogs' && q.docId === logId)),
            ...(needsRoutineSync
              ? [
                  {
                    id: createSafeId('op'),
                    collection: 'routines' as const,
                    action: 'upsert' as const,
                    docId: routine.id,
                    createdAtMs: now,
                  },
                ]
              : []),
            {
              id: createSafeId('op'),
              collection: 'routineLogs' as const,
              action: 'upsert' as const,
              docId: logId,
              createdAtMs: now,
            },
          ];
        }

        return {
          ...prev,
          routineLogs: nextLogs,
          syncQueue: nextQueue,
        };
      });

      setActiveTestPromptId((curr) => (curr === routine.id ? null : curr));

      if (action === 'done') {
        const curr = stateRef.current;
        const newStreak = computeRoutineStreak(routine.id, nextLogsSnapshot, now);
        const streakIncreased = newStreak > prevStreak;
        if (streakIncreased) {
          setStreakPulseToken((t) => t + 1);
        }
        const milestone = getMilestoneHit(newStreak, prevStreak);
        if (milestone) {
          triggerCelebration('milestone', `${routine.title} — ${newStreak} days in a row!`, milestone);
        } else {
          evaluateCompletionCelebration(
            curr.reminders,
            curr.routines,
            nextLogsSnapshot,
            streakIncreased ? 'streakUp' : undefined
          );
        }
      } else if (action === 'skipped') {
        playSound('delete');
        showToast('Skip day used — your streak stays safe!');
      } else if (action === 'not_yet') {
        playSound('snooze');
        showToast(`Snoozed until ${formatClockTime(nextSnoozedUntilMs!)}.`);
      }

      if (isOnline && user) {
        void upsertRoutineLogInCloud(user.uid, updatedLog, routine).catch(() => {});
      }
    },
    [isOnline, user, showToast, evaluateCompletionCelebration, triggerCelebration]
  );

  // 6. Toggle reminder done/pending (also catches up 'missed' -> 'done')
  const handleToggleReminderDone = useCallback(
    (id: string) => {
      const now = Date.now();
      const currentTarget = stateRef.current.reminders.find((r) => r.id === id);
      if (!currentTarget) return;

      const nextStatus: ReminderItem['status'] = currentTarget.status === 'done' ? 'pending' : 'done';
      const updatedItem: ReminderItem = {
        ...currentTarget,
        status: nextStatus,
        snoozedUntilMs: nextStatus === 'done' ? undefined : currentTarget.snoozedUntilMs,
        pendingSync: !isOnline || !user,
        clientUpdatedAtMs: now,
      };
      const nextRemindersSnapshot = stateRef.current.reminders.map((r) =>
        r.id === id ? updatedItem : r
      );

      setState((prev) => {
        const nextReminders = prev.reminders.map((r) => (r.id === id ? updatedItem : r));
        const nextBrainDumpItems = prev.brainDumpItems.map((b) =>
          b.linkedReminderId === id
            ? { ...b, done: nextStatus === 'done', clientUpdatedAtMs: now }
            : b
        );
        const nextQueue =
          isOnline && user
            ? prev.syncQueue
            : [
                ...prev.syncQueue.filter((q) => !(q.collection === 'reminders' && q.docId === id)),
                {
                  id: createSafeId('op'),
                  collection: 'reminders' as const,
                  action: 'upsert' as const,
                  docId: id,
                  createdAtMs: now,
                },
              ];

        return {
          ...prev,
          reminders: nextReminders,
          brainDumpItems: nextBrainDumpItems,
          syncQueue: nextQueue,
        };
      });

      if (nextStatus === 'done') {
        void dismissNotificationsByTag(`companion-alarm-${id}`);
        void dismissNotificationsByTag(`companion-reminder-${id}`);
        void dismissNotificationsByTag(`companion-overdue-${id}`);
        const curr = stateRef.current;
        evaluateCompletionCelebration(nextRemindersSnapshot, curr.routines, curr.routineLogs);
      }

      if (isOnline && user) {
        void upsertReminderInCloud(user.uid, updatedItem).catch(() => {});
      }
    },
    [isOnline, user, evaluateCompletionCelebration]
  );

  const handleSkipReminderToday = useCallback(
    (id: string) => {
      const now = Date.now();
      const target = stateRef.current.reminders.find((r) => r.id === id);
      if (!target) return;
      const updatedItem: ReminderItem = {
        ...target,
        status: 'missed',
        snoozedUntilMs: undefined,
        pendingSync: !isOnline || !user,
        clientUpdatedAtMs: now,
      };
      setState((prev) => ({
        ...prev,
        reminders: prev.reminders.map((r) => (r.id === id ? updatedItem : r)),
        syncQueue:
          isOnline && user
            ? prev.syncQueue
            : [
                ...prev.syncQueue.filter((q) => !(q.collection === 'reminders' && q.docId === id)),
                {
                  id: createSafeId('op'),
                  collection: 'reminders' as const,
                  action: 'upsert' as const,
                  docId: id,
                  createdAtMs: now,
                },
              ],
      }));
      playSound('delete');
      showToast('Skipped for today.');
      if (isOnline && user) {
        void upsertReminderInCloud(user.uid, updatedItem).catch(() => {});
      }
    },
    [isOnline, user, showToast]
  );

  // 6b. Unified Snooze confirmation handler
  const handleConfirmSnooze = useCallback(
    (target: SnoozeTarget, untilMs: number, minutesBucket: number) => {
      const now = Date.now();
      setSnoozeTarget(null);

      // Record smart snooze preference usage
      setState((prev) => {
        const prevCounts = prev.preferences.snoozeUsageCounts ?? {};
        const key = String(minutesBucket);
        const nextCounts = { ...prevCounts, [key]: (prevCounts[key] ?? 0) + 1 };
        const nextPrefs = {
          ...prev.preferences,
          snoozeUsageCounts: nextCounts,
          pendingSync: !isOnline || !user,
        };
        if (isOnline && user) {
          void upsertUserProfileInCloud(
            user.uid,
            user.email || '',
            user.displayName || '',
            nextPrefs
          ).catch(() => {});
        }
        return { ...prev, preferences: nextPrefs };
      });

      if (target.kind === 'reminder') {
        const rem = stateRef.current.reminders.find((r) => r.id === target.id);
        if (!rem) return;
        const updatedItem: ReminderItem = {
          ...rem,
          snoozedUntilMs: untilMs,
          snoozeCount: (rem.snoozeCount ?? 0) + 1,
          pendingSync: !isOnline || !user,
          clientUpdatedAtMs: now,
        };
        setState((prev) => ({
          ...prev,
          reminders: prev.reminders.map((r) => (r.id === rem.id ? updatedItem : r)),
          syncQueue:
            isOnline && user
              ? prev.syncQueue
              : [
                  ...prev.syncQueue.filter((q) => !(q.collection === 'reminders' && q.docId === rem.id)),
                  {
                    id: createSafeId('op'),
                    collection: 'reminders' as const,
                    action: 'upsert' as const,
                    docId: rem.id,
                    createdAtMs: now,
                  },
                ],
        }));
        void dismissNotificationsByTag(`companion-alarm-${rem.id}`);
        void dismissNotificationsByTag(`companion-reminder-${rem.id}`);
        void dismissNotificationsByTag(`companion-overdue-${rem.id}`);
        showToast(`Snoozed until ${formatClockTime(untilMs)}.`);
        playSound('snooze');
        if (isOnline && user) {
          void upsertReminderInCloud(user.uid, updatedItem).catch(() => {});
        }
      } else if (target.kind === 'brain_dump') {
        const dumpItem = stateRef.current.brainDumpItems.find((i) => i.id === target.id);
        if (!dumpItem) return;
        const updatedDump: BrainDumpItem = {
          ...dumpItem,
          snoozedUntilMs: untilMs,
          pendingSync: !isOnline || !user,
          clientUpdatedAtMs: now,
        };
        setState((prev) => ({
          ...prev,
          brainDumpItems: prev.brainDumpItems.map((i) => (i.id === dumpItem.id ? updatedDump : i)),
          syncQueue:
            isOnline && user
              ? prev.syncQueue
              : [
                  ...prev.syncQueue.filter(
                    (q) => !(q.collection === 'plannerItems' && q.docId === dumpItem.id)
                  ),
                  {
                    id: createSafeId('op'),
                    collection: 'plannerItems' as const,
                    action: 'upsert' as const,
                    docId: dumpItem.id,
                    createdAtMs: now,
                  },
                ],
        }));
        showToast(`Snoozed until ${formatClockTime(untilMs)}.`);
        playSound('snooze');
        if (isOnline && user) {
          void upsertPlannerItemInCloud(user.uid, {
            id: updatedDump.id,
            ownerId: user.uid,
            kind: 'brain_dump',
            scopeKey: updatedDump.weekKey,
            category: updatedDump.category,
            title: updatedDump.title,
            done: updatedDump.done,
            linkedReminderId: updatedDump.linkedReminderId,
            isPriority: updatedDump.isPriority,
            snoozedUntilMs: updatedDump.snoozedUntilMs,
          }).catch(() => {});
        }
      } else {
        const rt = stateRef.current.routines.find((r) => r.id === target.id);
        if (!rt) return;
        handleRespondRoutine(rt, 'not_yet', undefined, minutesBucket, untilMs);
      }
    },
    [isOnline, user, showToast, handleRespondRoutine]
  );

  const handleQuickSnooze15 = useCallback(
    (target: SnoozeTarget) => {
      handleConfirmSnooze(target, Date.now() + 15 * 60_000, 15);
    },
    [handleConfirmSnooze]
  );

  // 7. Listen to Service Worker Notification action clicks + Foreground FCM
  useEffect(() => {
    const processSwAction = (msg: { action?: string; kind?: string; id?: string }) => {
      if (!msg?.id || !msg?.action) return;
      if (msg.kind === 'routine') {
        const routine = stateRef.current.routines.find((r) => r.id === msg.id);
        if (routine) {
          if (msg.action === 'done') handleRespondRoutine(routine, 'done');
          else if (msg.action === 'not_yet' || msg.action === 'snooze') {
            const mins = routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes;
            handleRespondRoutine(routine, 'not_yet', undefined, mins, Date.now() + mins * 60_000);
          }
        }
      } else if (msg.kind === 'reminder' || msg.kind === 'alarm' || msg.kind === 'overdue') {
        if (msg.action === 'done') {
          handleToggleReminderDone(msg.id);
        } else if (msg.action === 'snooze') {
          const untilMs = Date.now() + 15 * 60_000;
          const rem = stateRef.current.reminders.find((r) => r.id === msg.id);
          if (rem) {
            const updated: ReminderItem = {
              ...rem,
              snoozedUntilMs: untilMs,
              snoozeCount: (rem.snoozeCount ?? 0) + 1,
              clientUpdatedAtMs: Date.now(),
            };
            setState((prev) => ({
              ...prev,
              reminders: prev.reminders.map((r) => (r.id === msg.id ? updated : r)),
            }));
            void dismissNotificationsByTag(`companion-alarm-${msg.id}`);
            void dismissNotificationsByTag(`companion-reminder-${msg.id}`);
            void dismissNotificationsByTag(`companion-overdue-${msg.id}`);
            if (isOnline && user) {
              void upsertReminderInCloud(user.uid, updated).catch(() => {});
            }
            showToast(`Snoozed until ${formatClockTime(untilMs)}.`);
          }
        }
      } else if (msg.kind === 'planner') {
        if (msg.id.startsWith('sunday_reset')) {
          setActiveTab('today');
          setTodaySubView('week');
        } else if (msg.id.startsWith('month_goals')) {
          setActiveTab('today');
          setTodaySubView('month');
        } else if (msg.id.startsWith('plan_tomorrow')) {
          setActiveTab('today');
          setTodaySubView('day');
        }
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('companion-sw');
      channel.onmessage = (event) => {
        if (event.data?.type === 'NOTIFICATION_ACTION') {
          processSwAction(event.data);
        }
      };
    }

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NOTIFICATION_ACTION') {
        processSwAction(event.data);
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    const params = new URLSearchParams(window.location.search);
    const swAction = params.get('sw_action');
    const swKind = params.get('kind');
    const swId = params.get('id');
    if (swAction && swId && hydrated) {
      processSwAction({ action: swAction, kind: swKind || 'reminder', id: swId });
      window.history.replaceState({}, '', '/');
    }

    let unsubFcm = () => {};
    void subscribeForegroundFCM((title, body) => {
      showToast(`${title}: ${body}`);
    }).then((u) => {
      unsubFcm = u;
    });

    return () => {
      channel?.close();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      unsubFcm();
    };
  }, [hydrated, isOnline, user, handleRespondRoutine, handleToggleReminderDone, showToast]);

  // 8. Foreground check-in & overdue notification scheduler (runs every 15s)
  const duePrompts = useMemo(
    () => evaluateDueRoutines(state.routines, state.routineLogs, nowTick),
    [state.routines, state.routineLogs, nowTick]
  );

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setNowTick(now);

      const curr = stateRef.current;
      const dateKey = getLocalDateKey(now);

      // Detect Today items that just became overdue while the app is open
      const activeOverdueIds = new Set<string>();
      for (const rem of curr.reminders) {
        if (isTodayItemOverdue(rem, now)) activeOverdueIds.add(`rem_${rem.id}`);
      }
      for (const rt of curr.routines) {
        if (!rt.active) continue;
        const log = curr.routineLogs.find((l) => l.routineId === rt.id && l.dateKey === dateKey);
        if (log?.status === 'done' || log?.status === 'skipped' || log?.status === 'missed') continue;
        if (isItemSnoozedInFuture(log?.snoozedUntilMs, now)) continue;
        if (now > getTodayScheduledMs(rt.timeOfDay, now)) activeOverdueIds.add(`rt_${rt.id}`);
      }
      if (seenOverdueIdsRef.current === null) {
        seenOverdueIdsRef.current = activeOverdueIds;
      } else {
        let newlyOverdue = false;
        for (const oid of activeOverdueIds) {
          if (!seenOverdueIdsRef.current.has(oid)) {
            newlyOverdue = true;
            seenOverdueIdsRef.current.add(oid);
          }
        }
        if (newlyOverdue) {
          playSound('overdue');
        }
      }

      const alarmStyleOn = curr.preferences.alarmStyleEnabled !== false;

      // 1) Check Vital Alarms (repeat every 3m up to 5 times, strong vibration, same tag + renotify)
      const dueVitalAlarms = evaluateDueVitalAlarms(curr.reminders, now, alarmStyleOn);
      const vitalAlarmIds = new Set(dueVitalAlarms.map((v) => v.reminder.id));
      for (const alarmEval of dueVitalAlarms) {
        const key = `vital_${alarmEval.reminder.id}_${alarmEval.effectiveDueMs}_step_${alarmEval.repeatStep}`;
        if (!firedLocalAlertsRef.current.has(key)) {
          firedLocalAlertsRef.current.add(key);
          void showSwNotification({
            title: formatNotificationTitle({ kind: 'alarm', itemTitle: alarmEval.reminder.title }),
            body: `Vital task (${alarmEval.repeatStep + 1}/5) · Tap Done or Snooze.`,
            kind: 'alarm',
            id: alarmEval.reminder.id,
            tag: alarmEval.tag,
            renotify: true,
            vibrate: [500, 200, 500, 200, 800],
          });
        }
      }

      // 1b) Before-a-time Today items (custom frequency until deadline, then keeps nudging overdue)
      const beforeTimeNudges = evaluateBeforeTimeNudges(curr.reminders, now);
      const beforeTimeIds = new Set(beforeTimeNudges.map((n) => n.reminder.id));
      for (const n of beforeTimeNudges) {
        const key = `bt_${n.reminder.id}_${n.isOverdue ? 'ov' : 'pre'}_${n.step}`;
        if (!firedLocalAlertsRef.current.has(key)) {
          firedLocalAlertsRef.current.add(key);
          void showSwNotification({
            title: n.title,
            body: n.body,
            kind: n.isOverdue ? 'overdue' : 'reminder',
            id: n.reminder.id,
            tag: n.tag,
            renotify: true,
          });
        }
      }

      // 2) Check due reminders respecting due window and reminderMode
      for (const rem of curr.reminders) {
        if (rem.status !== 'pending') continue;
        if (vitalAlarmIds.has(rem.id)) continue;
        if (beforeTimeIds.has(rem.id)) continue;
        if (rem.todayMode === 'before_time' || rem.todayMode === 'anytime') continue;
        if (isItemSnoozedInFuture(rem.snoozedUntilMs, now)) continue;
        const scope: ItemScope = rem.scope ?? 'today';
        // Week and Month items never send per-item alarm floods; they use Week/Month summaries & plan_ahead lead nudges
        if (scope === 'week' || scope === 'month') continue;
        const windowEndMs = rem.dueWindowEndMs ?? computeDueWindowEndMs(scope, rem.dueAtMs);
        if (now > windowEndMs) continue;

        const effectiveDue =
          rem.snoozedUntilMs && rem.snoozedUntilMs > rem.dueAtMs ? rem.snoozedUntilMs : rem.dueAtMs;
        if (effectiveDue > now) continue;

        const mode: ReminderMode = rem.reminderMode ?? 'keep_nudging';

        let key = '';
        if (mode === 'once') {
          if (now - effectiveDue > 6 * 3_600_000) continue;
          key = `rem_once_${rem.id}_${effectiveDue}`;
        } else if (mode === 'daily_until_done') {
          key = `rem_daily_${rem.id}_${dateKey}`;
        } else {
          if (now - effectiveDue >= 12 * 3_600_000) continue;
          const repeatStep = Math.floor((now - effectiveDue) / (15 * 60_000));
          key = `rem_${rem.id}_${effectiveDue}_step_${repeatStep}`;
        }

        if (!firedLocalAlertsRef.current.has(key)) {
          firedLocalAlertsRef.current.add(key);
          const overdueMin = Math.max(0, Math.floor((now - rem.dueAtMs) / 60_000));
          const notifKind = overdueMin >= 1 ? 'overdue' : 'reminder';
          void showSwNotification({
            title: formatNotificationTitle({
              kind: notifKind,
              itemTitle: rem.title,
              overdueMin,
            }),
            body:
              rem.notes ||
              (overdueMin >= 1 ? 'Tap Done or Snooze.' : formatClockTime(rem.dueAtMs)),
            kind: notifKind,
            id: rem.id,
          });
        }
      }

      // 2b) Plan-ahead nudges (leadDaysBefore, 2 days before, due day, daily until Done)
      const planAheadNudges = evaluatePlanAheadNudges(curr.reminders, now);
      for (const nudge of planAheadNudges) {
        const key = `plan_ahead_${nudge.reminder.id}_${dateKey}_${nudge.milestoneKind}`;
        if (!firedLocalAlertsRef.current.has(key)) {
          firedLocalAlertsRef.current.add(key);
          void showSwNotification({
            title: nudge.title,
            body: nudge.body,
            kind: 'reminder',
            id: nudge.reminder.id,
          });
        }
      }

      // 3) Check due daily routines
      const currentDue = evaluateDueRoutines(curr.routines, curr.routineLogs, now);
      for (const prompt of currentDue) {
        if (!prompt.isDueNow) continue;
        const stepKey = `rt_${prompt.routine.id}_${dateKey}_${prompt.attempts}_${Math.floor(
          prompt.nextPromptMs / 60_000
        )}`;
        if (!firedLocalAlertsRef.current.has(stepKey)) {
          firedLocalAlertsRef.current.add(stepKey);
          void showSwNotification({
            title: formatNotificationTitle({ kind: 'routine', itemTitle: prompt.routine.title }),
            body: `Daily routine (${formatTimeOfDay12h(prompt.routine.timeOfDay)}) · Tap Done or Snooze.`,
            kind: 'routine',
            id: prompt.routine.id,
            repeatMinutes: prompt.routine.defaultSnoozeMinutes ?? prompt.routine.repeatIntervalMinutes,
          });
        }
      }

      // 4) Check Morning plan time
      const hh = String(new Date(now).getHours()).padStart(2, '0');
      const mm = String(new Date(now).getMinutes()).padStart(2, '0');
      if (
        curr.preferences.morningBriefingEnabled !== false &&
        `${hh}:${mm}` === curr.preferences.morningBriefingTime &&
        curr.preferences.lastBriefingDateKey !== dateKey
      ) {
        const briefing = buildMorningBriefingSummary(curr.reminders, curr.routines, curr.routineLogs, now);
        setState((prev) => ({
          ...prev,
          preferences: { ...prev.preferences, lastBriefingDateKey: dateKey },
        }));
        void showSwNotification({
          title: formatNotificationTitle({ kind: 'briefing', itemTitle: briefing.title }),
          body: briefing.body,
          kind: 'briefing',
          id: `briefing_${dateKey}`,
        });
      }

      // 5) Check scheduled planner reminders (Today 8AM/2PM/7PM, Plan tomorrow, Week Mon/Wed/Fri/Sat/Sun, Month 1st/8th/15th/22nd/-3d/end)
      const plannerTriggers = evaluateScheduledPlannerTriggers(
        curr.preferences,
        now,
        curr.reminders,
        curr.brainDumpItems,
        curr.monthGoals
      );
      if (plannerTriggers.length > 0) {
        setState((prev) => {
          const nextPrefs = { ...prev.preferences };
          for (const t of plannerTriggers) {
            if (t.id === 'plan_tomorrow') nextPrefs.lastPlanTomorrowDateKey = t.dateKeyOrMonthKey;
            if (t.id === 'sunday_reset') nextPrefs.lastSundayResetDateKey = t.dateKeyOrMonthKey;
            if (t.id === 'month_goals') nextPrefs.lastMonthGoalsDateKey = t.dateKeyOrMonthKey;
          }
          return { ...prev, preferences: nextPrefs };
        });
        for (const t of plannerTriggers) {
          const triggerKey = `planner_${t.id}_${t.dateKeyOrMonthKey}`;
          if (!firedLocalAlertsRef.current.has(triggerKey)) {
            firedLocalAlertsRef.current.add(triggerKey);
            void showSwNotification({
              title: formatNotificationTitle({ kind: 'planner', itemTitle: t.title }),
              body: t.body,
              kind: 'planner',
              id: `${t.id}_${t.dateKeyOrMonthKey}`,
            });
          }
        }
      }
    }, 15_000);

    return () => clearInterval(timer);
  }, []);

  // Foreground Vital Alarm Looping Sound Management
  const activeVitalAlarms = useMemo(
    () => evaluateDueVitalAlarms(state.reminders, nowTick, state.preferences.alarmStyleEnabled !== false),
    [state.reminders, nowTick, state.preferences.alarmStyleEnabled]
  );
  const activeVitalAlarm = !showSplash && activeVitalAlarms.length > 0 ? activeVitalAlarms[0].reminder : null;

  useEffect(() => {
    if (activeVitalAlarm && state.preferences.soundEnabled !== false) {
      startAlarmLoop();
    } else {
      stopAlarmLoop();
    }
    return () => stopAlarmLoop();
  }, [activeVitalAlarm, state.preferences.soundEnabled]);

  // --- Ask Dot Conversational Assistant & Multimodal Image Upload ---
  const commitDotCandidateItems = useCallback(
    (
      candidates: DotCandidateItem[],
      source: 'gemini' | 'rule',
      options?: { speakConfirmation?: boolean; customToast?: string }
    ) => {
      const selected = candidates.filter((i) => i.selected && i.title.trim());
      if (selected.length === 0) return;

      const now = Date.now();
      const ownerId = user?.uid ?? 'local';
      const weekKey = getWeekKeyMonday(now);
      const newReminders: ReminderItem[] = [];
      const newBrainDumpItems: BrainDumpItem[] = [];
      const newRoutines: RoutineItem[] = [];
      const newSyncOps: LocalCompanionState['syncQueue'] = [];

      for (let idx = 0; idx < selected.length; idx++) {
        const draft = selected[idx];
        if (draft.destination === 'brain_dump') {
          const category: BrainDumpCategory = draft.brainDumpCategory ?? 'unsorted';
          const bdItem: BrainDumpItem = {
            id: createSafeId('bd'),
            ownerId,
            weekKey,
            category,
            title: draft.title.trim().slice(0, 200),
            done: false,
            isPriority: Boolean(draft.isVital) || undefined,
            pendingSync: !isOnline || !user,
            clientCreatedAtMs: now,
            clientUpdatedAtMs: now,
          };
          newBrainDumpItems.push(bdItem);
          if (!isOnline || !user) {
            newSyncOps.push({
              id: createSafeId('op'),
              collection: 'plannerItems',
              action: 'upsert',
              docId: bdItem.id,
              createdAtMs: now,
            });
          }
        } else if (draft.destination === 'routines') {
          const timeOfDay =
            typeof draft.routineTimeOfDay === 'string' &&
            /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.routineTimeOfDay)
              ? draft.routineTimeOfDay
              : '08:00';
          const repeatIntervalMinutes = Math.max(
            5,
            Math.min(180, Math.round(draft.routineIntervalMinutes ?? 15))
          );
          const colorIdx = (stateRef.current.routines.length + idx) % ROUTINE_COLORS.length;
          const rt: RoutineItem = {
            id: createSafeId('rt'),
            ownerId,
            title: draft.title.trim().slice(0, 160),
            timeOfDay,
            repeatIntervalMinutes,
            defaultSnoozeMinutes: repeatIntervalMinutes,
            color: ROUTINE_COLORS[colorIdx].hex,
            active: true,
            pendingSync: !isOnline || !user,
            clientCreatedAtMs: now,
            clientUpdatedAtMs: now,
          };
          newRoutines.push(rt);
          if (!isOnline || !user) {
            newSyncOps.push({
              id: createSafeId('op'),
              collection: 'routines',
              action: 'upsert',
              docId: rt.id,
              createdAtMs: now,
            });
          }
        } else {
          const scope: ItemScope =
            draft.destination === 'month'
              ? 'month'
              : draft.destination === 'week'
              ? 'week'
              : 'today';
          const dueAtMs = Number.isFinite(draft.dueAtMs) ? draft.dueAtMs : now + 3_600_000;
          const dueWindowEndMs = computeDueWindowEndMs(scope, dueAtMs);
          const effTodayMode = scope === 'today' ? draft.todayMode ?? 'anytime' : undefined;
          const effFreqMin =
            effTodayMode === 'before_time'
              ? Math.max(1, Math.min(1440, draft.repeatFrequencyMinutes ?? 30))
              : undefined;
          const effTriggerAtMs =
            typeof draft.triggerAtMs === 'number' && Number.isFinite(draft.triggerAtMs)
              ? draft.triggerAtMs
              : dueAtMs;
          const effDeadlineAtMs =
            typeof draft.deadlineAtMs === 'number' && Number.isFinite(draft.deadlineAtMs)
              ? draft.deadlineAtMs
              : dueAtMs;
          const effTriggerMode = draft.triggerMode ?? 'exact';
          const effLeadList =
            draft.itemType === 'plan_ahead'
              ? Array.isArray(draft.leadTimesDays) && draft.leadTimesDays.length > 0
                ? draft.leadTimesDays
                : [Math.max(1, draft.leadDaysBefore ?? 5), 2, 0]
              : undefined;
          const remId = createSafeId('rem');
          const reminder: ReminderItem = {
            id: remId,
            ownerId,
            rawText: draft.title.trim().slice(0, 500),
            title: draft.title.trim().slice(0, 200),
            dueAtMs,
            dueAtIso: new Date(dueAtMs).toISOString(),
            triggerAtMs: effTriggerAtMs,
            deadlineAtMs: effDeadlineAtMs,
            triggerMode: effTriggerMode,
            status: 'pending',
            source,
            isVital: Boolean(draft.isVital),
            snoozeCount: 0,
            scope,
            todayMode: effTodayMode,
            repeatFrequencyMinutes: effFreqMin,
            itemType: draft.itemType,
            targetCount:
              draft.itemType === 'counted' ? Math.max(2, draft.targetCount ?? 2) : undefined,
            currentCount: draft.itemType === 'counted' ? 0 : undefined,
            leadDaysBefore:
              draft.itemType === 'plan_ahead' ? Math.max(1, draft.leadDaysBefore ?? 5) : undefined,
            leadTimesDays: effLeadList,
            reminderMode: draft.reminderMode,
            recurrence: draft.recurrence,
            dueWindowEndMs,
            notes: draft.notes?.trim() ? draft.notes.trim().slice(0, 240) : undefined,
            lastResetPeriodKey:
              draft.itemType === 'repeating' ||
              (draft.itemType === 'plan_ahead' && draft.recurrence !== 'none')
                ? getRecurrencePeriodKey(draft.recurrence, scope, dueAtMs)
                : undefined,
            pendingSync: !isOnline || !user,
            clientCreatedAtMs: now,
            clientUpdatedAtMs: now,
          };
          newReminders.push(reminder);
          if (!isOnline || !user) {
            newSyncOps.push({
              id: createSafeId('op'),
              collection: 'reminders',
              action: 'upsert',
              docId: remId,
              createdAtMs: now,
            });
          }
        }
      }

      setState((prev) => {
        const dedupedKeys = new Set(newSyncOps.map((op) => `${op.collection}:${op.docId}`));
        return {
          ...prev,
          reminders: [...newReminders, ...prev.reminders],
          routines: [...prev.routines, ...newRoutines],
          brainDumpItems: [...prev.brainDumpItems, ...newBrainDumpItems],
          syncQueue: [
            ...prev.syncQueue.filter((q) => !dedupedKeys.has(`${q.collection}:${q.docId}`)),
            ...newSyncOps,
          ],
        };
      });

      const firstToday =
        newReminders.find((r) => isTodayTimelineReminder(r)) ?? newReminders[0] ?? null;
      if (firstToday) {
        setLastCaptured(firstToday);
      }

      playSound('saved');
      showToast(
        options?.customToast ??
          (selected.length === 1
            ? `Saved "${selected[0].title}"`
            : `Saved ${selected.length} items across your planner`)
      );

      if (options?.speakConfirmation !== false) {
        const prefs = stateRef.current.preferences;
        const spokenConfirmation = formatPersonalizedConfirmation(
          prefs.preferredName || user?.displayName,
          selected.map((s) => ({
            title: s.title,
            destination: s.destination === 'routines' ? 'today' : s.destination,
            todayMode: s.todayMode,
            dueAtMs: s.dueAtMs,
          })),
          prefs.dotTone ?? 'gentle'
        );
        void speakAsDot(spokenConfirmation, {
          gender: prefs.dotVoiceGender ?? 'female',
          tone: prefs.dotTone ?? 'gentle',
          muted: Boolean(prefs.dotVoiceMuted),
          volume: typeof prefs.soundVolume === 'number' ? prefs.soundVolume : 0.85,
          isOnline,
        });
      }

      if (isOnline && user) {
        for (const rem of newReminders) {
          void upsertReminderInCloud(user.uid, rem).catch(() => {});
        }
        for (const rt of newRoutines) {
          void upsertRoutineInCloud(user.uid, rt).catch(() => {});
        }
        for (const bd of newBrainDumpItems) {
          void upsertPlannerItemInCloud(user.uid, {
            id: bd.id,
            ownerId: user.uid,
            kind: 'brain_dump',
            scopeKey: bd.weekKey,
            category: bd.category,
            title: bd.title,
            done: bd.done,
            isPriority: bd.isPriority,
            linkedReminderId: bd.linkedReminderId,
          }).catch(() => {});
        }
      }
    },
    [isOnline, user, showToast]
  );

  const fetchDotChatReply = useCallback(
    async (
      messageContent: string,
      priorHistory: Array<{ role: string; content: string }>,
      image?: CompressedImageResult,
      pendingProposalMessage?: DotChatMessage | null
    ): Promise<{
      replyText: string;
      spokenText: string;
      proposedActions?: DotCandidateItem[];
      confirmSave?: boolean;
      isError: boolean;
      isOfflineFailure: boolean;
    }> => {
      const now = Date.now();
      const prefs = stateRef.current.preferences;
      const firstName =
        prefs.preferredName?.trim().split(/\s+/)[0] ||
        user?.displayName?.trim().split(/\s+/)[0] ||
        '';
      const navOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;

      if (!navOnline) {
        const offlineFail = classifyDotChatFailure(false, firstName);
        return {
          replyText: offlineFail.content,
          spokenText: offlineFail.spokenReply,
          isError: true,
          isOfflineFailure: true,
        };
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 28000);
      try {
        const todayKey = getLocalDateKey(now);
        const weekKey = getWeekKeyMonday(now);
        const todayTasks = stateRef.current.reminders
          .filter((r) => isTodayTimelineReminder(r))
          .slice(0, 12)
          .map((r) => ({
            title: r.title,
            status: r.status,
            timeLabel: r.todayMode === 'anytime' ? 'Anytime today' : formatExactTime(r.dueAtMs, now),
          }));
        const openDump = stateRef.current.brainDumpItems
          .filter((b) => b.weekKey === weekKey && !b.done)
          .slice(0, 10)
          .map((b) => ({ title: b.title, category: b.category }));
        const activeRoutines = stateRef.current.routines
          .filter((r) => r.active)
          .slice(0, 10)
          .map((r) => ({ title: r.title, timeOfDay: r.timeOfDay }));

        const resp = await fetch('/api/dot-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: messageContent,
            imageBase64: image?.base64,
            imageMimeType: image?.mimeType,
            history: priorHistory,
            pendingProposedActions: pendingProposalMessage?.proposedActions ?? [],
            nowIso: new Date(now).toISOString(),
            localTimeString: new Date(now).toString(),
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
            ianaTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            context: {
              preferredName: prefs.preferredName || user?.displayName || '',
              pronouns: prefs.pronouns || '',
              dailyFocus: prefs.dailyFocus || '',
              dotTone: prefs.dotTone ?? 'gentle',
              moodToday: stateRef.current.dailyMoods[todayKey] || '',
              todayTasks,
              brainDumpItems: openDump,
              routines: activeRoutines,
            },
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            reply?: string;
            spokenReply?: string;
            proposedActions?: DotCandidateItem[];
            confirmSave?: boolean;
          };
          if (typeof data.reply === 'string' && data.reply.trim()) {
            const replyText = data.reply.trim();
            const spokenText =
              typeof data.spokenReply === 'string' && data.spokenReply.trim()
                ? data.spokenReply.trim()
                : replyText.slice(0, 220);
            const proposedActions = Array.isArray(data.proposedActions) && data.proposedActions.length > 0
              ? data.proposedActions
              : undefined;
            return {
              replyText,
              spokenText,
              proposedActions,
              confirmSave: Boolean(data.confirmSave),
              isError: false,
              isOfflineFailure: false,
            };
          }
        }
      } catch {
        // Handled cleanly as retryable below
      } finally {
        window.clearTimeout(timeoutId);
      }

      const currentNavOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;
      const fail = classifyDotChatFailure(currentNavOnline, firstName);
      return {
        replyText: fail.content,
        spokenText: fail.spokenReply,
        isError: true,
        isOfflineFailure: fail.isOffline,
      };
    },
    [isOnline, user]
  );

  const handleSendDotChatMessage = useCallback(
    async (text: string, image?: CompressedImageResult) => {
      const cleanText = text.trim();
      if (!cleanText && !image) return;
      const now = Date.now();
      const ownerId = user?.uid ?? 'local';
      const prefs = stateRef.current.preferences;
      const navOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;

      const userMsg: DotChatMessage = {
        id: createSafeId('msg'),
        ownerId,
        role: 'user',
        content: cleanText || 'Please read this photo and help me with it.',
        imageSummary: image ? `Photo (${image.fileName})` : undefined,
        localImageDataUrl: image?.dataUrl,
        pendingSync: !navOnline || !user,
        clientCreatedAtMs: now,
      };

      const validHistoryMsgs = stateRef.current.chatMessages.filter((m) => !m.isError);
      const priorHistory = validHistoryMsgs.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const latestPendingProposal =
        [...validHistoryMsgs]
          .reverse()
          .find(
            (m) =>
              m.role === 'assistant' &&
              !m.actionsCommitted &&
              Array.isArray(m.proposedActions) &&
              m.proposedActions.length > 0
          ) ?? null;

      setState((prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, userMsg],
        syncQueue:
          navOnline && user
            ? prev.syncQueue
            : [
                ...prev.syncQueue,
                {
                  id: createSafeId('op'),
                  collection: 'chatMessages' as const,
                  action: 'upsert' as const,
                  docId: userMsg.id,
                  createdAtMs: now,
                },
              ],
      }));

      if (navOnline && user) {
        void upsertChatMessageInCloud(user.uid, userMsg).catch(() => {});
      }

      setIsDotChatThinking(true);
      const result = await fetchDotChatReply(
        userMsg.content,
        priorHistory,
        image,
        latestPendingProposal
      );

      const replyNow = Date.now();
      let actionsToAttach = result.proposedActions;
      let commitNow = false;

      if (result.confirmSave && !result.isError) {
        const candidatePool =
          actionsToAttach && actionsToAttach.length > 0
            ? actionsToAttach
            : latestPendingProposal?.proposedActions ?? [];
        const hasUncertain = candidatePool.some((c) => Boolean(c.uncertainReason));
        if (candidatePool.length > 0 && !hasUncertain) {
          commitDotCandidateItems(candidatePool, 'gemini', { speakConfirmation: false });
          actionsToAttach = candidatePool;
          commitNow = true;
        }
      }

      const assistantMsg: DotChatMessage = {
        id: createSafeId('msg'),
        ownerId,
        role: 'assistant',
        content: result.replyText,
        proposedActions: actionsToAttach,
        actionsCommitted: commitNow || undefined,
        actionSummary:
          commitNow && actionsToAttach
            ? `Saved ${actionsToAttach.length} item${actionsToAttach.length === 1 ? '' : 's'}`
            : undefined,
        isError: result.isError || undefined,
        retryText: result.isError ? userMsg.content : undefined,
        pendingSync: !result.isError && (!navOnline || !user),
        clientCreatedAtMs: replyNow,
      };

      setState((prev) => {
        // Supersede older uncommitted proposal card when Dot returns an updated proposal list
        const updatedHistory =
          actionsToAttach && latestPendingProposal
            ? prev.chatMessages.map((m) =>
                m.id === latestPendingProposal.id
                  ? { ...m, proposedActions: undefined }
                  : m
              )
            : prev.chatMessages;
        return {
          ...prev,
          chatMessages: [...updatedHistory, assistantMsg],
          syncQueue:
            result.isError || (navOnline && user)
              ? prev.syncQueue
              : [
                  ...prev.syncQueue,
                  {
                    id: createSafeId('op'),
                    collection: 'chatMessages' as const,
                    action: 'upsert' as const,
                    docId: assistantMsg.id,
                    createdAtMs: replyNow,
                  },
                ],
        };
      });

      setIsDotChatThinking(false);
      playUiSound(result.isError ? 'error' : 'saved');

      if (!result.isError && navOnline && user) {
        void upsertChatMessageInCloud(user.uid, assistantMsg).catch(() => {});
      }

      if (!result.isError) {
        void speakAsDot(result.spokenText, {
          gender: prefs.dotVoiceGender ?? 'female',
          tone: prefs.dotTone ?? 'gentle',
          muted: Boolean(prefs.dotVoiceMuted),
          volume: typeof prefs.soundVolume === 'number' ? prefs.soundVolume : 0.85,
          isOnline: navOnline,
          messageId: assistantMsg.id,
        });
      }
    },
    [commitDotCandidateItems, fetchDotChatReply, isOnline, user]
  );

  const handleUpdateChatProposedAction = useCallback(
    (messageId: string, tempId: string, patch: Partial<DotCandidateItem>) => {
      setState((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages.map((m) =>
          m.id === messageId && Array.isArray(m.proposedActions)
            ? {
                ...m,
                proposedActions: m.proposedActions.map((act) =>
                  act.tempId === tempId ? { ...act, ...patch } : act
                ),
              }
            : m
        ),
      }));
    },
    []
  );

  const handleRemoveChatProposedAction = useCallback((messageId: string, tempId: string) => {
    setState((prev) => ({
      ...prev,
      chatMessages: prev.chatMessages.map((m) =>
        m.id === messageId && Array.isArray(m.proposedActions)
          ? {
              ...m,
              proposedActions: m.proposedActions.filter((act) => act.tempId !== tempId),
            }
          : m
      ),
    }));
  }, []);

  const handleConfirmChatProposedActions = useCallback(
    (messageId: string) => {
      const targetMsg = stateRef.current.chatMessages.find((m) => m.id === messageId);
      if (!targetMsg || targetMsg.actionsCommitted || !targetMsg.proposedActions?.length) return;
      commitDotCandidateItems(targetMsg.proposedActions, 'gemini', { speakConfirmation: true });
      setState((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages.map((m) =>
          m.id === messageId
            ? {
                ...m,
                actionsCommitted: true,
                actionSummary: `Saved ${targetMsg.proposedActions!.length} item${
                  targetMsg.proposedActions!.length === 1 ? '' : 's'
                }`,
              }
            : m
        ),
      }));
    },
    [commitDotCandidateItems]
  );

  const handleDismissChatProposedActions = useCallback((messageId: string) => {
    setState((prev) => ({
      ...prev,
      chatMessages: prev.chatMessages.map((m) =>
        m.id === messageId ? { ...m, proposedActions: undefined } : m
      ),
    }));
  }, []);

  const handleRetryDotChatMessage = useCallback(
    async (failedMsg: DotChatMessage) => {
      const prompt = failedMsg.retryText?.trim();
      if (!prompt) return;
      const ownerId = user?.uid ?? 'local';
      const prefs = stateRef.current.preferences;
      const navOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;

      const priorHistory = stateRef.current.chatMessages
        .filter((m) => m.id !== failedMsg.id && !m.isError)
        .slice(-10)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

      setState((prev) => ({
        ...prev,
        chatMessages: prev.chatMessages.filter((m) => m.id !== failedMsg.id),
      }));

      setIsDotChatThinking(true);
      const result = await fetchDotChatReply(prompt, priorHistory);
      const replyNow = Date.now();
      const assistantMsg: DotChatMessage = {
        id: createSafeId('msg'),
        ownerId,
        role: 'assistant',
        content: result.replyText,
        proposedActions: result.proposedActions,
        isError: result.isError || undefined,
        retryText: result.isError ? prompt : undefined,
        pendingSync: !result.isError && (!navOnline || !user),
        clientCreatedAtMs: replyNow,
      };

      setState((prev) => ({
        ...prev,
        chatMessages: [...prev.chatMessages, assistantMsg],
        syncQueue:
          result.isError || (navOnline && user)
            ? prev.syncQueue
            : [
                ...prev.syncQueue,
                {
                  id: createSafeId('op'),
                  collection: 'chatMessages' as const,
                  action: 'upsert' as const,
                  docId: assistantMsg.id,
                  createdAtMs: replyNow,
                },
              ],
      }));

      setIsDotChatThinking(false);
      playUiSound(result.isError ? 'error' : 'saved');

      if (!result.isError && navOnline && user) {
        void upsertChatMessageInCloud(user.uid, assistantMsg).catch(() => {});
      }

      if (!result.isError) {
        void speakAsDot(result.spokenText, {
          gender: prefs.dotVoiceGender ?? 'female',
          tone: prefs.dotTone ?? 'gentle',
          muted: Boolean(prefs.dotVoiceMuted),
          volume: typeof prefs.soundVolume === 'number' ? prefs.soundVolume : 0.85,
          isOnline: navOnline,
          messageId: assistantMsg.id,
        });
      }
    },
    [fetchDotChatReply, isOnline, user]
  );

  const handleClearChatHistory = useCallback(() => {
    const existingIds = stateRef.current.chatMessages.map((m) => m.id);
    setState((prev) => ({
      ...prev,
      chatMessages: [],
      syncQueue: prev.syncQueue.filter((q) => q.collection !== 'chatMessages'),
    }));
    if (isOnline && user) {
      for (const msgId of existingIds) {
        void deleteChatMessageInCloud(user.uid, msgId).catch(() => {});
      }
    }
    showToast('Ask Grow AI chat cleared.');
  }, [isOnline, user, showToast]);

  const handlePickImageFile = useCallback(
    async (file: File, defaultDest: 'today' | 'brain_dump') => {
      const compressed = await compressImageFile(file);
      setPendingImageDefaultDest(defaultDest);
      setPendingUploadedImage(compressed);
      playSound('pop');
    },
    []
  );

  const handleSaveTasksFromImage = useCallback(
    async (image: CompressedImageResult) => {
      setIsAnalyzingImage(true);
      const now = Date.now();
      const targetContext = pendingImageDefaultDest === 'brain_dump' ? 'brain_dump' : 'home';
      const tz = {
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        ianaTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
      let nextDraft: DotDraftState | null = null;

      if (isOnline) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 20000);
        try {
          const resp = await fetch('/api/analyze-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              imageBase64: image.base64,
              imageMimeType: image.mimeType,
              defaultDestination: pendingImageDefaultDest,
              userName: stateRef.current.preferences.preferredName || user?.displayName || '',
              nowIso: new Date(now).toISOString(),
              localTimeString: new Date(now).toString(),
              timezoneOffsetMinutes: tz.timezoneOffsetMinutes,
              ianaTimeZone: tz.ianaTimeZone,
            }),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              rawTranscript?: string;
              cleanedTranscript?: string;
              dotNote?: string;
              clarificationQuestion?: string;
              items?: DotCandidateItem[];
              fallback?: boolean;
            };
            if (!data.fallback && Array.isArray(data.items) && data.items.length > 0) {
              const refinedItems = refinePhotoCandidateItems(data.items, now, tz);
              const missingTimeItem = refinedItems.find((it) => it.needsTimeClarification);
              const clarificationQuestion =
                typeof data.clarificationQuestion === 'string' && data.clarificationQuestion.trim()
                  ? data.clarificationQuestion.trim()
                  : missingTimeItem
                  ? `When should I remind you about "${missingTimeItem.title}"?`
                  : undefined;
              nextDraft = {
                rawTranscript: data.rawTranscript || `Photo: ${image.fileName}`,
                cleanedTranscript: data.cleanedTranscript || `Notes from ${image.fileName}`,
                dotNote:
                  data.dotNote ||
                  (clarificationQuestion
                    ? 'Pick a time or choose anytime today'
                    : 'I read this from your photo'),
                clarificationQuestion,
                items: refinedItems,
                source: 'gemini',
                targetContext,
              };
            }
          }
        } catch {
          // Graceful fallback below
        } finally {
          window.clearTimeout(timeoutId);
        }
      }

      if (!nextDraft) {
        nextDraft = {
          rawTranscript: `Photo: ${image.fileName}`,
          cleanedTranscript: `Review notes from ${image.fileName}`,
          dotNote: isOnline
            ? 'Could not read handwriting clearly — edit or type the items below'
            : 'Offline right now — type the notes you want to save from this photo',
          items: [
            {
              tempId: createSafeId('dot_img'),
              destination: pendingImageDefaultDest,
              classification: pendingImageDefaultDest === 'brain_dump' ? 'personal_note' : 'task',
              brainDumpCategory: pendingImageDefaultDest === 'brain_dump' ? 'unsorted' : undefined,
              title: `Notes from ${image.fileName.replace(/\.[^.]+$/, '')}`.slice(0, 120),
              todayMode: pendingImageDefaultDest === 'today' ? 'anytime' : undefined,
              itemType: 'one_off',
              recurrence: 'none',
              reminderMode: 'daily_until_done',
              dueAtMs: now + 3_600_000,
              dueAtIso: new Date(now + 3_600_000).toISOString(),
              hasExplicitDateTime: false,
              isVital: false,
              explanation: 'Ready to edit and save',
              uncertainReason: 'Verify text read from image before saving',
              selected: true,
            },
          ],
          source: 'rule',
          targetContext,
        };
      }

      setIsAnalyzingImage(false);
      setPendingUploadedImage(null);
      setDotDraftState(nextDraft);
      setActiveTab(targetContext === 'brain_dump' ? 'brain-dump' : 'capture');
      playSound('saved');

      const prefs = stateRef.current.preferences;
      if (!prefs.dotVoiceMuted) {
        const spokenPhotoPrompt = buildCaptureDraftSpokenText(nextDraft, now);
        if (spokenPhotoPrompt) {
          const navOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;
          void speakAsDot(spokenPhotoPrompt, {
            gender: prefs.dotVoiceGender ?? 'female',
            tone: prefs.dotTone ?? 'gentle',
            muted: false,
            volume: typeof prefs.soundVolume === 'number' ? prefs.soundVolume : 0.85,
            isOnline: navOnline,
          });
        }
      }
    },
    [isOnline, pendingImageDefaultDest, user]
  );

  const handleHelpWithImage = useCallback(
    async (image: CompressedImageResult, note: string) => {
      setPendingUploadedImage(null);
      setAskDotOpen(true);
      await handleSendDotChatMessage(
        note || 'Please read this photo and help me work through it step-by-step.',
        image
      );
    },
    [handleSendDotChatMessage]
  );

  const handleCompleteOnboarding = useCallback(
    (data: {
      preferredName: string;
      pronouns: string;
      dailyFocus: string;
      dotVoiceGender: DotVoiceGender;
      dotTone: DotTone;
    }) => {
      setState((prev) => {
        const nextPrefs: UserPreferences = {
          ...prev.preferences,
          preferredName: data.preferredName,
          pronouns: data.pronouns,
          dailyFocus: data.dailyFocus,
          dotVoiceGender: data.dotVoiceGender,
          dotTone: data.dotTone,
          onboardingCompleted: true,
          pendingSync: !isOnline || !user,
        };
        if (isOnline && user) {
          void upsertUserProfileInCloud(
            user.uid,
            user.email || '',
            user.displayName || '',
            nextPrefs
          ).catch(() => {});
        }
        return {
          ...prev,
          preferences: nextPrefs,
        };
      });
      const firstName = data.preferredName.trim().split(/\s+/)[0];
      void speakAsDot(
        `Welcome ${firstName}! Let's make today feel calm and clear.`,
        {
          gender: data.dotVoiceGender,
          tone: data.dotTone,
          muted: Boolean(stateRef.current.preferences.dotVoiceMuted),
          volume: typeof stateRef.current.preferences.soundVolume === 'number' ? stateRef.current.preferences.soundVolume : 0.85,
          isOnline,
        }
      );
    },
    [isOnline, user]
  );

  // --- Capture & Dot Confirm Card Actions ---
  const handleCaptureSubmit = async (
    rawText: string,
    targetContext: 'home' | 'brain_dump' = 'home'
  ) => {
    const cleanText = rawText.trim();
    if (!cleanText) return;

    if (targetContext === 'home' && classifyCaptureIntentOffline(cleanText) === 'chat') {
      setAskDotOpen(true);
      await handleSendDotChatMessage(cleanText);
      return;
    }

    const now = Date.now();
    let draftState: DotDraftState = {
      ...interpretCaptureOffline(cleanText, now),
      targetContext,
    };

    if (isOnline && shouldAllowAiForContent('capture', stateRef.current.preferences.aiAllowGratitude)) {
      setIsParsingOnline(true);
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 9000);
      try {
        const resp = await fetch('/api/dot-interpret', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            text: cleanText,
            targetContext,
            userName: stateRef.current.preferences.preferredName || user?.displayName || '',
            nowIso: new Date(now).toISOString(),
            localTimeString: new Date(now).toString(),
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
            ianaTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            isGratitude: false,
            allowGratitude: Boolean(stateRef.current.preferences.aiAllowGratitude),
          }),
        });
        if (resp.ok) {
          const aiData = (await resp.json()) as {
            rawTranscript?: string;
            cleanedTranscript?: string;
            dotNote?: string;
            clarificationQuestion?: string;
            suggestedOptions?: string[];
            source?: 'gemini' | 'rule';
            items?: DotCandidateItem[];
          };
          if (Array.isArray(aiData.items) && aiData.items.length > 0) {
            const cleanedFromAi =
              typeof aiData.cleanedTranscript === 'string' && aiData.cleanedTranscript.trim()
                ? aiData.cleanedTranscript.trim()
                : draftState.cleanedTranscript;
            const clarificationFromAi =
              typeof aiData.clarificationQuestion === 'string' &&
              aiData.clarificationQuestion.trim()
                ? aiData.clarificationQuestion.trim()
                : undefined;
            draftState = {
              rawTranscript: cleanText,
              cleanedTranscript: cleanedFromAi,
              dotNote:
                typeof aiData.dotNote === 'string' && aiData.dotNote.trim()
                  ? aiData.dotNote.trim()
                  : clarificationFromAi
                  ? 'I picked the most likely reading — please confirm'
                  : 'I cleaned this up for you',
              clarificationQuestion: clarificationFromAi,
              suggestedOptions: Array.isArray(aiData.suggestedOptions)
                ? aiData.suggestedOptions
                : undefined,
              items: aiData.items,
              source: aiData.source === 'gemini' ? 'gemini' : 'rule',
              targetContext,
            };
          }
        }
      } catch {
        // Keep resilient offline interpretCaptureOffline draft
      } finally {
        window.clearTimeout(timeoutId);
        setIsParsingOnline(false);
      }
    }

    if (draftState.items.length === 0) {
      const fallbackParsed = parseCaptureOffline(cleanText, now);
      draftState = {
        ...draftState,
        items: [
          {
            tempId: createSafeId('dot'),
            destination: fallbackParsed.hasExplicitScopeOrTime
              ? fallbackParsed.scope ?? 'today'
              : 'brain_dump',
            classification: fallbackParsed.hasExplicitScopeOrTime ? 'task' : 'personal_note',
            brainDumpCategory: fallbackParsed.hasExplicitScopeOrTime ? undefined : 'unsorted',
            title: fallbackParsed.title,
            itemType: fallbackParsed.itemType ?? 'one_off',
            todayMode:
              fallbackParsed.scope === 'today' ? fallbackParsed.todayMode ?? 'anytime' : undefined,
            repeatFrequencyMinutes: fallbackParsed.repeatFrequencyMinutes,
            targetCount: fallbackParsed.targetCount,
            recurrence: fallbackParsed.recurrence ?? 'none',
            leadDaysBefore: fallbackParsed.leadDaysBefore,
            leadTimesDays: fallbackParsed.leadTimesDays,
            reminderMode: fallbackParsed.reminderMode ?? 'daily_until_done',
            dueAtMs: fallbackParsed.dueAtMs,
            dueAtIso: fallbackParsed.dueAtIso,
            hasExplicitDateTime: fallbackParsed.hasExplicitScopeOrTime,
            isVital: fallbackParsed.isVital,
            notes: fallbackParsed.notes,
            explanation: 'Ready to save',
            selected: true,
          },
        ],
      };
    }

    playSound('pop');
    setDotDraftState(draftState);

    const prefs = stateRef.current.preferences;
    if (!prefs.dotVoiceMuted) {
      const spokenDraftPrompt = buildCaptureDraftSpokenText(draftState, now);
      if (spokenDraftPrompt) {
        const navOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : isOnline;
        void speakAsDot(spokenDraftPrompt, {
          gender: prefs.dotVoiceGender ?? 'female',
          tone: prefs.dotTone ?? 'gentle',
          muted: false,
          volume: typeof prefs.soundVolume === 'number' ? prefs.soundVolume : 0.85,
          isOnline: navOnline,
        });
      }
    }
  };

  const handleUpdateDotCleanedTranscript = (nextText: string) => {
    setDotDraftState((prev) => {
      if (!prev) return null;
      const trimmedForTitle = nextText.trim();
      const updatedItems =
        prev.items.length === 1 && trimmedForTitle
          ? prev.items.map((it, idx) =>
              idx === 0 ? { ...it, title: trimmedForTitle.slice(0, 200) } : it
            )
          : prev.items;
      return {
        ...prev,
        cleanedTranscript: nextText,
        items: updatedItems,
      };
    });
  };

  const handleApplyDotClarificationOption = (option: string) => {
    const now = Date.now();
    setDotDraftState((prev) => {
      if (!prev) return null;
      const optTrim = option.trim();

      if (/^keep\s+anytime\s+today$/i.test(optTrim)) {
        playSound('pop');
        return {
          ...prev,
          dotNote: 'Set for anytime today',
          clarificationQuestion: undefined,
          suggestedOptions: undefined,
          items: prev.items.map((it) =>
            it.needsTimeClarification
              ? {
                  ...it,
                  destination: 'today',
                  todayMode: 'anytime',
                  hasExplicitDateTime: false,
                  needsTimeClarification: false,
                  anytimeAccepted: true,
                  reminderMode: 'daily_until_done',
                  uncertainReason: undefined,
                }
              : it
          ),
        };
      }

      let explicitPickedMs: number | null = null;
      let explicitRelMin: number | null = null;
      if (optTrim.startsWith('exact:')) {
        const ms = Number(optTrim.slice(6));
        if (Number.isFinite(ms)) {
          explicitPickedMs = ms;
        }
      } else if (prev.items.some((it) => it.needsTimeClarification)) {
        const det = parseDeterministicTime(optTrim, now);
        if (det.dueAtMs !== null) {
          explicitPickedMs = det.dueAtMs;
          explicitRelMin = det.relativeMinutes;
        }
      }

      if (explicitPickedMs !== null) {
        playSound('pop');
        const targetMs = explicitPickedMs;
        const targetIso = new Date(targetMs).toISOString();
        const nextItems = prev.items.map((it) => {
          if (!it.needsTimeClarification) return it;
          const nextFreq =
            explicitRelMin !== null && explicitRelMin >= 1 && explicitRelMin < 30
              ? explicitRelMin
              : it.repeatFrequencyMinutes ?? 30;
          return {
            ...it,
            destination: 'today' as const,
            classification: it.classification ?? ('reminder' as const),
            todayMode: 'before_time' as const,
            dueAtMs: targetMs,
            dueAtIso: targetIso,
            triggerAtMs: targetMs,
            deadlineAtMs: targetMs,
            triggerMode: 'exact' as const,
            hasExplicitDateTime: true,
            needsTimeClarification: false,
            anytimeAccepted: false,
            repeatFrequencyMinutes: nextFreq,
            reminderMode: 'keep_nudging' as const,
            uncertainReason: undefined,
          };
        });
        return {
          ...prev,
          dotNote: 'Got it — updated time',
          clarificationQuestion: undefined,
          suggestedOptions: undefined,
          items: nextItems,
        };
      }

      let updatedText = prev.cleanedTranscript;
      if (/\b(?:AM|PM)\b/i.test(optTrim)) {
        updatedText = updatedText.replace(
          /\b(?:at|by|before|until)\s+\d{1,2}(?::\d{2})?\b(?!\s*(?:AM|PM))/i,
          (match) => `${match.replace(/\d{1,2}(?::\d{2})?$/, '').trim()} ${optTrim}`
        );
      } else if (/\bor\b/i.test(updatedText)) {
        updatedText = updatedText.replace(
          /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)\s+or\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)(?:\s*(?:AM|PM|minutes?|mins?|hours?|hrs?))?\b/i,
          optTrim
        );
      }
      const reparsed = interpretCaptureOffline(updatedText, now);
      playSound('pop');
      return {
        rawTranscript: prev.rawTranscript,
        cleanedTranscript: reparsed.cleanedTranscript || updatedText,
        dotNote: 'Got it — updated for you',
        clarificationQuestion: undefined,
        suggestedOptions: undefined,
        items: reparsed.items.length > 0 ? reparsed.items : prev.items,
        source: prev.source,
        targetContext: prev.targetContext,
      };
    });
  };

  const handleToggleDotDraftSelect = (tempId: string) => {
    setDotDraftState((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((item) =>
              item.tempId === tempId ? { ...item, selected: !item.selected } : item
            ),
          }
        : null
    );
  };

  const handleUpdateDotDraftItem = (tempId: string, patch: Partial<DotCandidateItem>) => {
    setDotDraftState((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((item) => (item.tempId === tempId ? { ...item, ...patch } : item)),
          }
        : null
    );
  };

  const handleRemoveDotDraftItem = (tempId: string) => {
    setDotDraftState((prev) => {
      if (!prev) return null;
      const nextItems = prev.items.filter((i) => i.tempId !== tempId);
      return nextItems.length > 0 ? { ...prev, items: nextItems } : null;
    });
  };

  const handleAddDotDraftItem = () => {
    const now = Date.now();
    setDotDraftState((prev) => {
      if (!prev) return null;
      const dest = prev.targetContext === 'brain_dump' ? 'brain_dump' : 'today';
      const newItem: DotCandidateItem = {
        tempId: createSafeId('dot'),
        destination: dest,
        classification: dest === 'brain_dump' ? 'personal_note' : 'task',
        brainDumpCategory: dest === 'brain_dump' ? 'unsorted' : undefined,
        title: 'New item',
        todayMode: dest === 'today' ? 'anytime' : undefined,
        itemType: 'one_off',
        recurrence: 'none',
        reminderMode: 'daily_until_done',
        dueAtMs: now + 3_600_000,
        dueAtIso: new Date(now + 3_600_000).toISOString(),
        hasExplicitDateTime: false,
        isVital: false,
        selected: true,
      };
      return {
        ...prev,
        items: [...prev.items, newItem],
      };
    });
  };

  const handleDiscardDotDrafts = () => {
    playSound('delete');
    setDotDraftState(null);
  };

  const handleSaveDotDrafts = () => {
    if (!dotDraftState) return;
    commitDotCandidateItems(dotDraftState.items, dotDraftState.source);
    setDotDraftState(null);
  };

  const handleIncrementReminderCount = (id: string, delta: number) => {
    const now = Date.now();
    const target = stateRef.current.reminders.find((r) => r.id === id);
    if (!target) return;
    const updated = incrementCountedReminder(target, delta, now);
    const syncedUpdated: ReminderItem = {
      ...updated,
      pendingSync: !isOnline || !user,
    };
    const nextRemindersSnapshot = stateRef.current.reminders.map((r) =>
      r.id === id ? syncedUpdated : r
    );
    setState((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) => (r.id === id ? syncedUpdated : r)),
      syncQueue:
        isOnline && user
          ? prev.syncQueue
          : [
              ...prev.syncQueue.filter((q) => !(q.collection === 'reminders' && q.docId === id)),
              {
                id: createSafeId('op'),
                collection: 'reminders' as const,
                action: 'upsert' as const,
                docId: id,
                createdAtMs: now,
              },
            ],
    }));
    if (target.status !== 'done' && syncedUpdated.status === 'done') {
      const curr = stateRef.current;
      evaluateCompletionCelebration(nextRemindersSnapshot, curr.routines, curr.routineLogs);
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertReminderInCloud(user.uid, syncedUpdated).catch(() => {});
    }
  };

  const handleChangeReminderMode = (id: string, mode: ReminderMode) => {
    playSound('pop');
    handleUpdateReminder(id, (r) => ({ ...r, reminderMode: mode }));
  };

  const handleUpdateReminder = (id: string, updater: (r: ReminderItem) => ReminderItem) => {
    const now = Date.now();
    let updated: ReminderItem | null = null;
    setState((prev) => ({
      ...prev,
      reminders: prev.reminders.map((r) => {
        if (r.id !== id) return r;
        updated = updater({ ...r, pendingSync: !isOnline || !user, clientUpdatedAtMs: now });
        return updated;
      }),
      syncQueue:
        isOnline && user
          ? prev.syncQueue
          : [
              ...prev.syncQueue.filter((q) => !(q.collection === 'reminders' && q.docId === id)),
              {
                id: createSafeId('op'),
                collection: 'reminders',
                action: 'upsert',
                docId: id,
                createdAtMs: now,
              },
            ],
    }));
    if (updated && isOnline && user) {
      void upsertReminderInCloud(user.uid, updated).catch(() => {});
    }
  };

  const handleDeleteReminder = (id: string) => {
    playSound('delete');
    setState((prev) => ({
      ...prev,
      reminders: prev.reminders.filter((r) => r.id !== id),
      syncQueue:
        isOnline && user
          ? prev.syncQueue.filter((q) => q.docId !== id)
          : [
              ...prev.syncQueue.filter((q) => q.docId !== id),
              {
                id: createSafeId('op'),
                collection: 'reminders',
                action: 'delete',
                docId: id,
                createdAtMs: Date.now(),
              },
            ],
    }));
    if (lastCaptured?.id === id) setLastCaptured(null);
    if (isOnline && user) {
      void deleteReminderInCloud(user.uid, id).catch(() => {});
    }
  };

  // --- Routine Actions ---
  const handleAddRoutine = (
    title: string,
    timeOfDay: string,
    repeatIntervalMinutes: number,
    color: string = ROUTINE_COLORS[0].hex,
    defaultSnoozeMinutes: number = 15
  ) => {
    const now = Date.now();
    const id = createSafeId('rt');
    const routine: RoutineItem = {
      id,
      ownerId: user?.uid ?? 'local',
      title: title.slice(0, 160),
      timeOfDay,
      repeatIntervalMinutes,
      defaultSnoozeMinutes,
      color,
      active: true,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      routines: [...prev.routines, routine],
      syncQueue:
        isOnline && user
          ? prev.syncQueue
          : [
              ...prev.syncQueue,
              {
                id: createSafeId('op'),
                collection: 'routines',
                action: 'upsert',
                docId: id,
                createdAtMs: now,
              },
            ],
    }));

    if (isOnline && user) {
      void upsertRoutineInCloud(user.uid, routine).catch(() => {});
    }
    playSound('saved');
    showToast(`Added "${routine.title}" for ${formatTimeOfDay12h(timeOfDay)} each day.`);
  };

  const handleUpdateRoutine = (id: string, patch: Partial<RoutineItem>) => {
    const now = Date.now();
    let updated: RoutineItem | null = null;
    setState((prev) => ({
      ...prev,
      routines: prev.routines.map((r) => {
        if (r.id !== id) return r;
        updated = { ...r, ...patch, pendingSync: !isOnline || !user, clientUpdatedAtMs: now };
        return updated;
      }),
      syncQueue:
        isOnline && user
          ? prev.syncQueue
          : [
              ...prev.syncQueue.filter((q) => !(q.collection === 'routines' && q.docId === id)),
              {
                id: createSafeId('op'),
                collection: 'routines' as const,
                action: 'upsert' as const,
                docId: id,
                createdAtMs: now,
              },
            ],
    }));
    if (updated && isOnline && user) {
      void upsertRoutineInCloud(user.uid, updated).catch(() => {});
    }
  };

  const handleToggleRoutineActive = (id: string) => {
    const rt = stateRef.current.routines.find((r) => r.id === id);
    if (rt) handleUpdateRoutine(id, { active: !rt.active });
  };

  const handleDeleteRoutine = (id: string) => {
    playSound('delete');
    setState((prev) => ({
      ...prev,
      routines: prev.routines.filter((r) => r.id !== id),
      syncQueue:
        isOnline && user
          ? prev.syncQueue.filter((q) => q.docId !== id)
          : [
              ...prev.syncQueue.filter((q) => q.docId !== id),
              {
                id: createSafeId('op'),
                collection: 'routines',
                action: 'delete',
                docId: id,
                createdAtMs: Date.now(),
              },
            ],
    }));
    if (isOnline && user) {
      void deleteRoutineInCloud(user.uid, id).catch(() => {});
    }
  };

  const handleTriggerCheckIn = async (routine: RoutineItem) => {
    setActiveTestPromptId(routine.id);
    await showSwNotification({
      title: `Have you done ${routine.title}?`,
      body: `Daily routine (${formatTimeOfDay12h(routine.timeOfDay)}) · Tap Done or Snooze.`,
      kind: 'routine',
      id: routine.id,
      repeatMinutes: routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes,
    });
  };

  // --- Morning Briefing, Sound & Push Actions ---
  const handleUpdateBriefingTime = (hhmm: string) => {
    setState((prev) => {
      const nextPrefs = { ...prev.preferences, morningBriefingTime: hhmm, pendingSync: !isOnline || !user };
      if (isOnline && user) {
        void upsertUserProfileInCloud(user.uid, user.email || '', user.displayName || '', nextPrefs).catch(
          () => {}
        );
      }
      return {
        ...prev,
        preferences: nextPrefs,
      };
    });
  };

  const handleToggleMorningBriefingEnabled = (enabled: boolean) => {
    setState((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, morningBriefingEnabled: enabled },
    }));
  };

  const handleUpdateSoundSettings = (patch: {
    soundEnabled?: boolean;
    soundVolume?: number;
    vibrationEnabled?: boolean;
  }) => {
    setState((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        ...patch,
      },
    }));
  };

  const handleUpdatePlannerSettings = (patch: Partial<UserPreferences>) => {
    setState((prev) => {
      const nextPrefs = {
        ...prev.preferences,
        ...patch,
        pendingSync: !isOnline || !user,
      };
      if (isOnline && user) {
        void upsertUserProfileInCloud(
          user.uid,
          user.email || '',
          user.displayName || '',
          nextPrefs
        ).catch(() => {});
      }
      return { ...prev, preferences: nextPrefs };
    });
  };

  // --- Planner Actions (Mood, Quick Wins, Month/Week Goals, Week Reflection, Brain Dump, 30-Day Challenge) ---
  const queuePlannerSyncOp = (
    prevQueue: LocalCompanionState['syncQueue'],
    collection: 'plannerItems' | 'plannerEntries',
    action: 'upsert' | 'delete',
    docId: string,
    now: number
  ) =>
    isOnline && user
      ? prevQueue
      : [
          ...prevQueue.filter((q) => !(q.collection === collection && q.docId === docId)),
          { id: createSafeId('op'), collection, action, docId, createdAtMs: now },
        ];

  const handleSetMood = (dateKey: string, mood: MoodLevel) => {
    const now = Date.now();
    const docId = `mood_${dateKey}`;
    setState((prev) => ({
      ...prev,
      dailyMoods: { ...prev.dailyMoods, [dateKey]: mood },
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerEntries', 'upsert', docId, now),
    }));
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: docId,
        ownerId: user.uid,
        kind: 'mood',
        scopeKey: dateKey,
        moodValue: mood,
      }).catch(() => {});
    }
  };

  const handleAddQuickWin = (dateKey: string, title: string) => {
    const now = Date.now();
    const id = createSafeId('qw');
    const item: QuickWinItem = {
      id,
      ownerId: user?.uid ?? 'local',
      dateKey,
      title: title.slice(0, 160),
      done: false,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      quickWins: [...prev.quickWins, item],
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('saved');
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id,
        ownerId: user.uid,
        kind: 'quick_win',
        scopeKey: dateKey,
        title: item.title,
        done: false,
      }).catch(() => {});
    }
  };

  const handleToggleQuickWin = (id: string) => {
    const now = Date.now();
    const target = stateRef.current.quickWins.find((q) => q.id === id);
    if (!target) return;
    const nextDone = !target.done;
    const updated: QuickWinItem = { ...target, done: nextDone, clientUpdatedAtMs: now };
    setState((prev) => ({
      ...prev,
      quickWins: prev.quickWins.map((q) => (q.id === id ? updated : q)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (nextDone) {
      triggerCelebration('item', 'Quick win done!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'quick_win',
        scopeKey: updated.dateKey,
        title: updated.title,
        done: updated.done,
      }).catch(() => {});
    }
  };

  const handleDeleteQuickWin = (id: string) => {
    const now = Date.now();
    playSound('delete');
    setState((prev) => ({
      ...prev,
      quickWins: prev.quickWins.filter((q) => q.id !== id),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'delete', id, now),
    }));
    if (isOnline && user) {
      void deletePlannerItemInCloud(user.uid, id).catch(() => {});
    }
  };

  const handleAddMonthGoal = (monthKey: string, title: string, emoji: string = '🎯') => {
    const existingCount = stateRef.current.monthGoals.filter((g) => g.monthKey === monthKey).length;
    if (existingCount >= 10) {
      playSound('error');
      return;
    }
    const now = Date.now();
    const id = createSafeId('mg');
    const goal: MonthGoalItem = {
      id,
      ownerId: user?.uid ?? 'local',
      monthKey,
      title: title.slice(0, 160),
      done: false,
      emoji,
      progress: 0,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      monthGoals: [...prev.monthGoals, goal],
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('saved');
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id,
        ownerId: user.uid,
        kind: 'month_goal',
        scopeKey: monthKey,
        title: goal.title,
        done: false,
        emoji: goal.emoji,
        progress: goal.progress,
      }).catch(() => {});
    }
  };

  const handleToggleMonthGoal = (id: string) => {
    const now = Date.now();
    const target = stateRef.current.monthGoals.find((g) => g.id === id);
    if (!target) return;
    const nextDone = !target.done;
    const updated: MonthGoalItem = {
      ...target,
      done: nextDone,
      progress: nextDone ? 100 : 0,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      monthGoals: prev.monthGoals.map((g) => (g.id === id ? updated : g)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (nextDone) {
      triggerCelebration('item', 'Month goal checked off!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'month_goal',
        scopeKey: updated.monthKey,
        title: updated.title,
        done: updated.done,
        emoji: updated.emoji,
        progress: updated.progress,
      }).catch(() => {});
    }
  };

  const handleUpdateMonthGoal = (
    id: string,
    patch: { emoji?: string; progress?: number; done?: boolean }
  ) => {
    const now = Date.now();
    const target = stateRef.current.monthGoals.find((g) => g.id === id);
    if (!target) return;
    const nextProgress =
      typeof patch.progress === 'number'
        ? Math.max(0, Math.min(100, patch.progress))
        : target.progress ?? (target.done ? 100 : 0);
    const nextDone =
      typeof patch.done === 'boolean' ? patch.done : nextProgress === 100 ? true : target.done;
    const updated: MonthGoalItem = {
      ...target,
      emoji: patch.emoji ?? target.emoji,
      progress: nextDone ? 100 : nextProgress,
      done: nextDone,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      monthGoals: prev.monthGoals.map((g) => (g.id === id ? updated : g)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (!target.done && nextDone) {
      triggerCelebration('item', 'Month goal complete!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'month_goal',
        scopeKey: updated.monthKey,
        title: updated.title,
        done: updated.done,
        emoji: updated.emoji,
        progress: updated.progress,
      }).catch(() => {});
    }
  };

  const handleDeleteMonthGoal = (id: string) => {
    const now = Date.now();
    playSound('delete');
    setState((prev) => ({
      ...prev,
      monthGoals: prev.monthGoals.filter((g) => g.id !== id),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'delete', id, now),
    }));
    if (isOnline && user) {
      void deletePlannerItemInCloud(user.uid, id).catch(() => {});
    }
  };

  const handleUpdateMonthReview = (monthKey: string, text: string) => {
    const now = Date.now();
    const docId = `review_${monthKey}`;
    const trimmed = text.slice(0, 1000);
    setState((prev) => ({
      ...prev,
      monthReviews: { ...prev.monthReviews, [monthKey]: trimmed },
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerEntries', 'upsert', docId, now),
    }));
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: docId,
        ownerId: user.uid,
        kind: 'month_review',
        scopeKey: monthKey,
        textValue: trimmed,
      }).catch(() => {});
    }
  };

  const handleUpdateWeekReflection = (weekKey: string, text: string) => {
    const now = Date.now();
    const docId = `reflection_${weekKey}`;
    setState((prev) => ({
      ...prev,
      weekReflections: { ...prev.weekReflections, [weekKey]: text.slice(0, 1000) },
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerEntries', 'upsert', docId, now),
    }));
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: docId,
        ownerId: user.uid,
        kind: 'reflection',
        scopeKey: weekKey,
        textValue: text.slice(0, 1000),
      }).catch(() => {});
    }
  };

  const handleUpdateWeekWord = (weekKey: string, word: string) => {
    const now = Date.now();
    const docId = `word_${weekKey}`;
    const clean = word.slice(0, 40);
    setState((prev) => ({
      ...prev,
      weekWords: { ...prev.weekWords, [weekKey]: clean },
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerEntries', 'upsert', docId, now),
    }));
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: docId,
        ownerId: user.uid,
        kind: 'week_word',
        scopeKey: weekKey,
        textValue: clean,
      }).catch(() => {});
    }
  };

  const handleToggleWeekResetItem = (weekKey: string, itemId: string) => {
    const now = Date.now();
    const docId = `reset_${weekKey}`;
    const currentList = stateRef.current.weekResetChecks[weekKey] ?? [];
    const exists = currentList.includes(itemId);
    const nextList = exists
      ? currentList.filter((id) => id !== itemId)
      : [...currentList, itemId];
    setState((prev) => ({
      ...prev,
      weekResetChecks: { ...prev.weekResetChecks, [weekKey]: nextList },
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerEntries', 'upsert', docId, now),
    }));
    if (!exists) {
      triggerCelebration('item', 'Reset step checked!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: docId,
        ownerId: user.uid,
        kind: 'week_reset',
        scopeKey: weekKey,
        checkedIds: nextList,
      }).catch(() => {});
    }
  };

  const handleAddWeekGoal = (weekKey: string, title: string) => {
    const now = Date.now();
    const id = createSafeId('wg');
    const goal: WeekGoalItem = {
      id,
      ownerId: user?.uid ?? 'local',
      weekKey,
      title: title.slice(0, 160),
      done: false,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      weekGoals: [...prev.weekGoals, goal],
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('saved');
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id,
        ownerId: user.uid,
        kind: 'week_goal',
        scopeKey: weekKey,
        title: goal.title,
        done: false,
      }).catch(() => {});
    }
  };

  const handleToggleWeekGoal = (id: string) => {
    const now = Date.now();
    const target = stateRef.current.weekGoals.find((g) => g.id === id);
    if (!target) return;
    const nextDone = !target.done;
    const updated: WeekGoalItem = { ...target, done: nextDone, clientUpdatedAtMs: now };
    setState((prev) => ({
      ...prev,
      weekGoals: prev.weekGoals.map((g) => (g.id === id ? updated : g)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (nextDone) {
      triggerCelebration('item', 'Week goal done!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'week_goal',
        scopeKey: updated.weekKey,
        title: updated.title,
        done: updated.done,
      }).catch(() => {});
    }
  };

  const handleDeleteWeekGoal = (id: string) => {
    const now = Date.now();
    playSound('delete');
    setState((prev) => ({
      ...prev,
      weekGoals: prev.weekGoals.filter((g) => g.id !== id),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'delete', id, now),
    }));
    if (isOnline && user) {
      void deletePlannerItemInCloud(user.uid, id).catch(() => {});
    }
  };

  const handleCopyToToday = (
    title: string,
    options?: { notes?: string; targetCount?: number; itemType?: ItemType }
  ) => {
    const now = Date.now();
    const remId = createSafeId('rem');
    const isCounted =
      options?.itemType === 'counted' && typeof options.targetCount === 'number' && options.targetCount >= 2;
    const reminder: ReminderItem = {
      id: remId,
      ownerId: user?.uid ?? 'local',
      rawText: title.slice(0, 500),
      title: title.slice(0, 200),
      dueAtMs: now,
      dueAtIso: new Date(now).toISOString(),
      status: 'pending',
      source: 'manual',
      isVital: false,
      snoozeCount: 0,
      scope: 'today',
      todayMode: 'anytime',
      itemType: isCounted ? 'counted' : 'one_off',
      targetCount: isCounted ? options?.targetCount : undefined,
      currentCount: isCounted ? 0 : undefined,
      reminderMode: 'daily_until_done',
      dueWindowEndMs: computeDueWindowEndMs('today', now),
      notes: options?.notes,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      reminders: [reminder, ...prev.reminders],
      syncQueue:
        isOnline && user
          ? prev.syncQueue
          : [
              ...prev.syncQueue,
              {
                id: createSafeId('op'),
                collection: 'reminders' as const,
                action: 'upsert' as const,
                docId: remId,
                createdAtMs: now,
              },
            ],
    }));
    playSound('saved');
    showToast(`Copied "${reminder.title}" into Today (Anytime today).`);
    if (isOnline && user) {
      void upsertReminderInCloud(user.uid, reminder).catch(() => {});
    }
  };

  const handleUpdateReminderLeadDays = (id: string, leadTimesDays: number[]) => {
    const sanitized = Array.from(
      new Set(
        leadTimesDays
          .filter((d) => typeof d === 'number' && Number.isFinite(d) && d >= 0 && d <= 90)
          .map((d) => Math.round(d))
      )
    ).sort((a, b) => b - a);
    const finalLeads = sanitized.length > 0 ? sanitized : [0];
    handleUpdateReminder(id, (r) => ({
      ...r,
      leadTimesDays: finalLeads,
      leadDaysBefore: Math.max(...finalLeads, 1),
    }));
  };

  const handleAddBrainDumpItem = (title: string, category: BrainDumpCategory) => {
    const now = Date.now();
    const weekKey = getWeekKeyMonday(now);
    const currWeekItems = stateRef.current.brainDumpItems.filter((i) => i.weekKey === weekKey);
    if (category === 'top_priority' && currWeekItems.some((i) => i.category === 'top_priority')) {
      playSound('error');
      return;
    }
    if (category === 'top3' && currWeekItems.filter((i) => i.category === 'top3').length >= 3) {
      playSound('error');
      return;
    }

    const id = createSafeId('bd');
    const item: BrainDumpItem = {
      id,
      ownerId: user?.uid ?? 'local',
      weekKey,
      category,
      title: title.slice(0, 200),
      done: false,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      brainDumpItems: [...prev.brainDumpItems, item],
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('saved');
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: item.id,
        ownerId: user.uid,
        kind: 'brain_dump',
        scopeKey: weekKey,
        category: item.category,
        title: item.title,
        done: false,
      }).catch(() => {});
    }
  };

  const handleToggleBrainDumpItem = (id: string) => {
    const now = Date.now();
    const target = stateRef.current.brainDumpItems.find((i) => i.id === id);
    if (!target) return;
    const nextDone = !target.done;
    const updated: BrainDumpItem = { ...target, done: nextDone, clientUpdatedAtMs: now };
    setState((prev) => ({
      ...prev,
      brainDumpItems: prev.brainDumpItems.map((i) => (i.id === id ? updated : i)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (nextDone) {
      triggerCelebration('item', 'Note checked off!');
    } else {
      playSound('pop');
    }
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'brain_dump',
        scopeKey: updated.weekKey,
        category: updated.category,
        title: updated.title,
        done: updated.done,
        linkedReminderId: updated.linkedReminderId,
        isPriority: updated.isPriority,
        snoozedUntilMs: updated.snoozedUntilMs,
      }).catch(() => {});
    }
  };

  const handleToggleBrainDumpPriority = (id: string) => {
    const now = Date.now();
    const target = stateRef.current.brainDumpItems.find((i) => i.id === id);
    if (!target) return;
    const nextPriority = !target.isPriority;
    const updated: BrainDumpItem = { ...target, isPriority: nextPriority, clientUpdatedAtMs: now };
    setState((prev) => ({
      ...prev,
      brainDumpItems: prev.brainDumpItems.map((i) => (i.id === id ? updated : i)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('pop');
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'brain_dump',
        scopeKey: updated.weekKey,
        category: updated.category,
        title: updated.title,
        done: updated.done,
        linkedReminderId: updated.linkedReminderId,
        isPriority: updated.isPriority,
        snoozedUntilMs: updated.snoozedUntilMs,
      }).catch(() => {});
    }
  };

  const handleMoveBrainDumpCategory = (id: string, category: BrainDumpCategory) => {
    const now = Date.now();
    const target = stateRef.current.brainDumpItems.find((i) => i.id === id);
    if (!target) return;

    const updated: BrainDumpItem = {
      ...target,
      category,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      brainDumpItems: prev.brainDumpItems.map((i) => (i.id === id ? updated : i)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    if (isOnline && user) {
      void upsertPlannerItemInCloud(user.uid, {
        id: updated.id,
        ownerId: user.uid,
        kind: 'brain_dump',
        scopeKey: updated.weekKey,
        category: updated.category,
        title: updated.title,
        done: updated.done,
        linkedReminderId: updated.linkedReminderId,
        isPriority: updated.isPriority,
        snoozedUntilMs: updated.snoozedUntilMs,
      }).catch(() => {});
    }
  };

  const handleDeleteBrainDumpItem = (id: string) => {
    const now = Date.now();
    playSound('delete');
    setState((prev) => ({
      ...prev,
      brainDumpItems: prev.brainDumpItems.filter((i) => i.id !== id),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'delete', id, now),
    }));
    if (isOnline && user) {
      void deletePlannerItemInCloud(user.uid, id).catch(() => {});
    }
  };

  const handleScheduleBrainDumpItem = (id: string, dueAtMs: number) => {
    const now = Date.now();
    const target = stateRef.current.brainDumpItems.find((i) => i.id === id);
    if (!target) return;
    const remId = createSafeId('rem');
    const reminder: ReminderItem = {
      id: remId,
      ownerId: user?.uid ?? 'local',
      rawText: target.title,
      title: target.title,
      dueAtMs,
      dueAtIso: new Date(dueAtMs).toISOString(),
      status: 'pending',
      source: 'manual',
      isVital: false,
      snoozeCount: 0,
      scope: 'today',
      itemType: 'one_off',
      reminderMode: 'once',
      dueWindowEndMs: computeDueWindowEndMs('today', dueAtMs),
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };
    const updatedDump: BrainDumpItem = {
      ...target,
      linkedReminderId: remId,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      reminders: [reminder, ...prev.reminders],
      brainDumpItems: prev.brainDumpItems.map((i) => (i.id === id ? updatedDump : i)),
      syncQueue: queuePlannerSyncOp(prev.syncQueue, 'plannerItems', 'upsert', id, now),
    }));
    playSound('saved');
    showToast(`Scheduled reminder: ${formatExactTime(dueAtMs)}`);
    if (isOnline && user) {
      void upsertReminderInCloud(user.uid, reminder).catch(() => {});
      void upsertPlannerItemInCloud(user.uid, {
        id: updatedDump.id,
        ownerId: user.uid,
        kind: 'brain_dump',
        scopeKey: updatedDump.weekKey,
        category: updatedDump.category,
        title: updatedDump.title,
        done: updatedDump.done,
        linkedReminderId: remId,
      }).catch(() => {});
    }
  };

  const handleStartChallenge = (habitTitle: string, whyItMatters: string) => {
    const now = Date.now();
    const challenge: Challenge30State = {
      id: 'challenge_30_active',
      ownerId: user?.uid ?? 'local',
      habitTitle: habitTitle.slice(0, 120),
      whyItMatters: whyItMatters.slice(0, 240),
      startDateKey: getLocalDateKey(now),
      completedDateKeys: [],
      completedChallenge: null,
      tryNextMonth: null,
      pendingSync: !isOnline || !user,
      clientCreatedAtMs: now,
      clientUpdatedAtMs: now,
    };
    setState((prev) => ({
      ...prev,
      challenge30: challenge,
      syncQueue: queuePlannerSyncOp(
        prev.syncQueue,
        'plannerEntries',
        'upsert',
        'challenge_30_active',
        now
      ),
    }));
    playSound('saved');
    showToast(`30-Day Challenge started: ${challenge.habitTitle}`);
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: 'challenge_30_active',
        ownerId: user.uid,
        kind: 'challenge',
        scopeKey: challenge.startDateKey,
        habitTitle: challenge.habitTitle,
        whyItMatters: challenge.whyItMatters,
        completedDays: [],
      }).catch(() => {});
    }
  };

  const handleToggleChallengeToday = () => {
    const curr = stateRef.current.challenge30;
    if (!curr) return;
    const now = Date.now();
    const todayKey = getLocalDateKey(now);
    const hasToday = curr.completedDateKeys.includes(todayKey);
    const nextDays = hasToday
      ? curr.completedDateKeys.filter((d) => d !== todayKey)
      : [...curr.completedDateKeys, todayKey].slice(0, 30);

    const updated: Challenge30State = {
      ...curr,
      completedDateKeys: nextDays,
      clientUpdatedAtMs: now,
    };

    setState((prev) => ({
      ...prev,
      challenge30: updated,
      syncQueue: queuePlannerSyncOp(
        prev.syncQueue,
        'plannerEntries',
        'upsert',
        'challenge_30_active',
        now
      ),
    }));

    if (!hasToday) {
      if (nextDays.length >= 30) {
        triggerCelebration('milestone', '30-Day Challenge Complete!', 30);
      } else {
        triggerCelebration('item', `Day ${nextDays.length} of 30 done!`, undefined, 'streakUp');
      }
    } else {
      playSound('pop');
    }

    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: 'challenge_30_active',
        ownerId: user.uid,
        kind: 'challenge',
        scopeKey: updated.startDateKey,
        habitTitle: updated.habitTitle,
        whyItMatters: updated.whyItMatters,
        completedDays: updated.completedDateKeys,
        completedChoice: updated.completedChallenge ?? undefined,
        tryNextChoice: updated.tryNextMonth ?? undefined,
      }).catch(() => {});
    }
  };

  const handleUpdateChallengeReflection = (patch: {
    completedChallenge?: 'yes' | 'mostly' | null;
    tryNextMonth?: 'yes' | 'new' | null;
  }) => {
    const curr = stateRef.current.challenge30;
    if (!curr) return;
    const now = Date.now();
    const updated: Challenge30State = { ...curr, ...patch, clientUpdatedAtMs: now };
    setState((prev) => ({
      ...prev,
      challenge30: updated,
      syncQueue: queuePlannerSyncOp(
        prev.syncQueue,
        'plannerEntries',
        'upsert',
        'challenge_30_active',
        now
      ),
    }));
    if (isOnline && user) {
      void upsertPlannerEntryInCloud(user.uid, {
        id: 'challenge_30_active',
        ownerId: user.uid,
        kind: 'challenge',
        scopeKey: updated.startDateKey,
        habitTitle: updated.habitTitle,
        whyItMatters: updated.whyItMatters,
        completedDays: updated.completedDateKeys,
        completedChoice: updated.completedChallenge ?? undefined,
        tryNextChoice: updated.tryNextMonth ?? undefined,
      }).catch(() => {});
    }
  };

  const handleResetChallenge = () => {
    const now = Date.now();
    setState((prev) => ({
      ...prev,
      challenge30: null,
      syncQueue: queuePlannerSyncOp(
        prev.syncQueue,
        'plannerEntries',
        'delete',
        'challenge_30_active',
        now
      ),
    }));
    if (isOnline && user) {
      void deletePlannerEntryInCloud(user.uid, 'challenge_30_active').catch(() => {});
    }
  };

  const handleSendBriefingNow = async () => {
    const briefing = buildMorningBriefingSummary(
      state.reminders,
      state.routines,
      state.routineLogs,
      Date.now(),
      { includeCompletedRoutines: true }
    );
    const shown = await showSwNotification({
      title: briefing.title,
      body: briefing.body,
      kind: 'briefing',
      id: `manual_${Date.now()}`,
    });
    if (!shown) {
      showToast(`${briefing.title} — ${briefing.body}`);
    }
  };

  const handleEnablePush = async () => {
    const res = await enableBackgroundPushNotifications();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotificationPermission(Notification.permission);
    }
    if (res.granted) {
      setState((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, pushEnabled: true },
      }));
      if (user) {
        void upsertUserProfileInCloud(user.uid, user.email || '', user.displayName || '', {
          ...state.preferences,
          pushEnabled: true,
        }).catch(() => {});
        if (res.endpoint || res.fcmToken) {
          void savePushSubscriptionInCloud(
            user.uid,
            getOrCreateDeviceId(),
            res.endpoint,
            res.fcmToken
          ).catch(() => {});
        }
      }
    }
    return { granted: res.granted, message: res.message };
  };

  const handleSendTestPush = async (): Promise<string> => {
    if (isOnline) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (user) {
          headers.Authorization = `Bearer ${await user.getIdToken()}`;
        }
        const resp = await fetch('/api/push/test', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            deviceId: getOrCreateDeviceId(),
            title: 'Companion Reminders Active',
            body: 'Your background reminders and morning plan are active on this device.',
          }),
        });
        if (resp.ok) return 'Background Web Push test sent to this device.';
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string; code?: string };
        if (errBody.code === 'SUBSCRIPTION_EXPIRED') {
          return 'Push subscription expired — tap "Turn on phone reminders" again to refresh.';
        }
        if (errBody.code === 'VAPID_NOT_CONFIGURED') {
          const localShown = await showSwNotification({
            title: 'Companion Local Reminder Active',
            body: 'Server Web Push keys are not configured yet; local device alerts work while cached.',
            kind: 'briefing',
            id: `test_${Date.now()}`,
          });
          return localShown
            ? 'Local notification shown (server Web Push VAPID keys are not configured yet).'
            : errBody.error || 'Web Push VAPID keys are not configured on the server yet.';
        }
      } catch {
        // Fallback to local SW notification below
      }
    }
    const localShown = await showSwNotification({
      title: 'Companion Reminders Active',
      body: isOnline
        ? 'Reminders are working on this device.'
        : 'Offline right now — local alerts work while Companion is cached; background server push resumes online.',
      kind: 'briefing',
      id: `test_${Date.now()}`,
    });
    return localShown
      ? isOnline
        ? 'Local test reminder displayed.'
        : 'Offline local reminder displayed (background push requires internet).'
      : 'Tap "Turn on reminders" first and choose Allow.';
  };

  // --- Auth Actions ---
  const handleSignIn = async () => {
    setAuthErrorInfo(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in with Google.');
    } catch (err: unknown) {
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      const info = classifyGoogleSignInError(err, {
        hostname: window.location.hostname,
        inIframe,
        projectId: firebaseConfig.projectId,
      });
      if (info.actionType === 'retry_redirect') {
        showToast(info.title);
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: unknown) {
          const fallbackInfo = classifyGoogleSignInError(redirectErr, {
            hostname: window.location.hostname,
            inIframe,
            projectId: firebaseConfig.projectId,
          });
          setAuthErrorInfo(fallbackInfo);
          showToast(fallbackInfo.title);
          return;
        }
      }
      setAuthErrorInfo(info);
      showToast(info.title);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    stopDotSpeaking();
    stopAlarmLoop();
    setAskDotOpen(false);
    setDotDraftState(null);
    setLastCaptured(null);
    setPendingUploadedImage(null);
    setSnoozeTarget(null);
    setCelebration(null);
    setCloudProfileChecked(false);
    setActiveTab('capture');
    setState(buildEmptyState());
    await signOut(auth);
    showToast('Signed out cleanly.');
  };

  // --- Summary stats & Overdue count badge ---
  const todayStats = useMemo(() => {
    const now = nowTick;
    const todayKey = getLocalDateKey(now);
    const todayTasks = state.reminders.filter(
      (r) =>
        isTodayTimelineReminder(r) &&
        (isSameLocalDay(r.dueAtMs, now) || (r.status === 'pending' && r.dueAtMs < now))
    );
    const activeRoutines = state.routines.filter((r) => r.active);
    const doneTasks = todayTasks.filter((r) => r.status === 'done').length;
    const doneRoutines = activeRoutines.filter((rt) =>
      state.routineLogs.some(
        (l) => l.routineId === rt.id && l.dateKey === todayKey && (l.status === 'done' || l.status === 'skipped')
      )
    ).length;

    const overdueTasksCount = state.reminders.filter((r) => isTodayItemOverdue(r, now)).length;
    const overdueRoutinesCount = activeRoutines.filter((rt) => {
      const log = state.routineLogs.find((l) => l.routineId === rt.id && l.dateKey === todayKey);
      if (log?.status === 'done' || log?.status === 'skipped' || log?.status === 'missed') return false;
      if (isItemSnoozedInFuture(log?.snoozedUntilMs, now)) return false;
      return now > getTodayScheduledMs(rt.timeOfDay, now);
    }).length;

    const weekKey = getWeekKeyMonday(now);
    const weekRems = state.reminders.filter((r) => r.scope === 'week' && !r.isBrainDumpTop3);
    const weekGoalsForWeek = state.weekGoals.filter((g) => g.weekKey === weekKey);
    const weekDone =
      weekRems.filter((r) => r.status === 'done').length +
      weekGoalsForWeek.filter((g) => g.done).length;
    const weekTotal = weekRems.length + weekGoalsForWeek.length;

    const monthKey = getMonthKey(now);
    const monthRems = state.reminders.filter((r) => r.scope === 'month');
    const monthGoalsForMonth = state.monthGoals.filter((g) => g.monthKey === monthKey);
    const monthDone =
      monthRems.filter((r) => r.status === 'done').length +
      monthGoalsForMonth.filter((g) => g.done).length;
    const monthTotal = monthRems.length + monthGoalsForMonth.length;

    return {
      pendingTasks: todayTasks.length - doneTasks,
      completed: doneTasks + doneRoutines,
      total: todayTasks.length + activeRoutines.length,
      overdueCount: overdueTasksCount + overdueRoutinesCount,
      weekProgress: { done: weekDone, total: weekTotal },
      monthProgress: { done: monthDone, total: monthTotal },
    };
  }, [state.reminders, state.routines, state.routineLogs, state.weekGoals, state.monthGoals, nowTick]);

  const nextRemindersPreview = useMemo(
    () =>
      computeNextScheduledReminders({
        preferences: state.preferences,
        reminders: state.reminders,
        routines: state.routines,
        routineLogs: state.routineLogs,
        brainDumpItems: state.brainDumpItems,
        monthGoals: state.monthGoals,
        nowMs: nowTick,
      }),
    [
      state.preferences,
      state.reminders,
      state.routines,
      state.routineLogs,
      state.brainDumpItems,
      state.monthGoals,
      nowTick,
    ]
  );

  // --- Mascot Mood & Friendly Tip ---
  const mascotState = useMemo((): { mood: MascotMood; tip: string } => {
    const hour = new Date(nowTick).getHours();
    if (todayStats.total > 0 && todayStats.completed >= todayStats.total) {
      return {
        mood: 'celebrating',
        tip: 'Everything for today is checked off! Great job taking care of your day.',
      };
    }
    if (mascotBouncing) {
      return {
        mood: 'bouncing',
        tip: 'Nice work! Keep that calm momentum going.',
      };
    }
    if (hour >= 21 || hour < 9) {
      return {
        mood: 'sleepy',
        tip:
          hour < 9
            ? 'Good morning! Ease into your day — tap the mic whenever a thought pops up.'
            : 'Winding down for tonight. Drop any last thought here so you can rest easy.',
      };
    }
    if (todayStats.overdueCount > 0) {
      return {
        mood: 'idle',
        tip: `${todayStats.overdueCount} ${
          todayStats.overdueCount === 1 ? 'item is' : 'items are'
        } overdue in Today — tap Done or Snooze anytime.`,
      };
    }
    return {
      mood: 'idle',
      tip: 'Tap the big blue mic to speak, or tap an example phrase below.',
    };
  }, [nowTick, todayStats, mascotBouncing]);

  const dueRoutinesNowCount = useMemo(
    () => duePrompts.filter((p) => p.isDueNow).length,
    [duePrompts]
  );

  const desktopNavItems: Array<{
    id: AppTab;
    label: string;
    icon: React.ReactNode;
    count?: number;
    isOverdueBadge?: boolean;
  }> = [
    { id: 'capture', label: 'Home', icon: <Home className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" /> },
    {
      id: 'today',
      label: 'Today',
      icon: <CalendarCheck2 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />,
      count: todayStats.overdueCount > 0 ? todayStats.overdueCount : undefined,
      isOverdueBadge: todayStats.overdueCount > 0,
    },
    { id: 'brain-dump', label: 'Brain Dump', icon: <Layers className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" /> },
    {
      id: 'routines',
      label: 'Routines',
      icon: <Repeat className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />,
      count: dueRoutinesNowCount > 0 ? dueRoutinesNowCount : undefined,
    },
    { id: 'progress', label: 'Progress', icon: <BarChart3 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" /> },
  ];

  const activeSidebarRoutines = duePrompts.filter((p) => p.isDueNow);
  const briefingSummary = buildMorningBriefingSummary(
    state.reminders,
    state.routines,
    state.routineLogs,
    nowTick
  );

  const handleCenterMicTap = () => {
    primeDotAudioPlayer();
    playUiSound('micStart');
    lastMainTabRef.current = 'capture';
    setCelebration(null);
    if (activeTab === 'capture') {
      setMicTriggerToken((t) => t + 1);
    } else {
      setActiveTab('capture');
      setPendingMicStart(true);
    }
  };

  const remainingTodayCount = Math.max(0, todayStats.total - todayStats.completed);

  if (showSplash) {
    return (
      <div className="min-h-screen bg-[#F0F6FF] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100">
        <SplashScreen onComplete={handleSplashDone} />
      </div>
    );
  }

  if (!authReady || !hydrated || (user && isOnline && !cloudProfileChecked)) {
    return (
      <div
        data-testid="companion-loading-screen"
        className="min-h-screen bg-[#F0F6FF] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center gap-4 px-4"
      >
        <MascotAvatar mood="bouncing" tone="blue-on-white" className="w-16 h-16" />
        <p className="text-sm font-black text-[#1D4ED8] dark:text-[#60A5FA]">
          Opening your Companion space...
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthWelcomeScreen
        isSigningIn={isSigningIn}
        isOnline={isOnline}
        authErrorInfo={authErrorInfo}
        onSignIn={handleSignIn}
      />
    );
  }

  if (!state.preferences.onboardingCompleted) {
    return (
      <OnboardingFlow
        defaultName={user.displayName || ''}
        initialGender={state.preferences.dotVoiceGender ?? 'female'}
        initialTone={state.preferences.dotTone ?? 'gentle'}
        soundVolume={state.preferences.soundVolume ?? 0.85}
        isOnline={isOnline}
        onComplete={handleCompleteOnboarding}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F0F6FF] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 flex flex-col relative transition-colors duration-200">
      <WelcomeTourModal open={showTour && !showSplash} onFinish={handleFinishTour} />

      <ScreenHelpModal
        open={helpOpen}
        tab={activeTab}
        onClose={() => setHelpOpen(false)}
        onReplayTour={() => setShowTour(true)}
      />

      <SnoozeModal
        target={snoozeTarget}
        snoozeUsageCounts={state.preferences.snoozeUsageCounts}
        onClose={() => setSnoozeTarget(null)}
        onConfirmSnooze={handleConfirmSnooze}
      />

      <CelebrationOverlay celebration={celebration} />

      <VitalAlarmOverlay
        reminder={activeVitalAlarm}
        nowTick={nowTick}
        onDone={handleToggleReminderDone}
        onSnooze15={(rem) =>
          handleQuickSnooze15({
            kind: 'reminder',
            id: rem.id,
            title: rem.title,
            currentSnoozeCount: rem.snoozeCount ?? 0,
          })
        }
        onOpenSnooze={(rem) =>
          setSnoozeTarget({
            kind: 'reminder',
            id: rem.id,
            title: rem.title,
            currentSnoozeCount: rem.snoozeCount ?? 0,
          })
        }
      />

      {/* Top Bar — Clean Chunky Brand Header */}
      <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border-b-2 border-[#DCE6F8] dark:border-[#243558] transition-colors duration-200">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-6">
          <button
            type="button"
            onClick={() => handleSelectTab('capture')}
            className="min-h-[44px] inline-flex items-center gap-2.5 text-lg font-black tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0"
          >
            <CompanionLogo className="w-9 h-9 rounded-[14px] shadow-sm" />
            <span>Companion</span>
          </button>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1.5">
            {desktopNavItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[44px] px-3.5 rounded-[14px] text-sm font-extrabold transition-all duration-150 whitespace-nowrap shrink-0 flex items-center gap-2 active:translate-y-[2px] ${
                    isActive
                      ? 'bg-[#1D4ED8] text-white border-2 border-[#1E40AF] shadow-[0_2px_0_#1E3A8A]'
                      : 'text-[#1D4ED8] dark:text-[#93C5FD] border-2 border-transparent hover:bg-[#E3EDFF] dark:hover:bg-[#192642]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-black tabular-nums leading-none ${
                        item.isOverdueBadge
                          ? 'bg-[#C2410C] text-white'
                          : isActive
                          ? 'bg-white text-[#1D4ED8]'
                          : 'bg-[#1D4ED8] text-white'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Single 44px square Settings Gear button (identical on every screen) */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              data-testid="settings-gear-btn"
              onClick={() =>
                handleSelectTab(activeTab === 'settings' ? lastMainTabRef.current : 'settings')
              }
              aria-label="Open settings"
              aria-current={activeTab === 'settings' ? 'page' : undefined}
              className={`w-[44px] h-[44px] min-h-[44px] rounded-[14px] border-2 flex items-center justify-center transition-all duration-150 active:translate-y-[2px] ${
                activeTab === 'settings'
                  ? 'bg-[#1D4ED8] border-[#1E40AF] text-white shadow-[0_2px_0_#1E3A8A]'
                  : 'bg-[#F0F6FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#2A3E66] text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#E3EDFF] dark:hover:bg-[#223458]'
              }`}
            >
              <Settings className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Cross-platform dismissible PWA Install Banner (auto-hides in standalone mode) */}
      <InstallCompanionBanner />

      {/* Non-intrusive Status / Auth Notice Banner */}
      {(bannerMessage || authErrorInfo) && (
        <div className="relative z-10 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-3 space-y-2">
          {bannerMessage && (
            <div
              role="status"
              className="chunky-card px-4 py-2.5 text-xs font-extrabold text-slate-800 dark:text-slate-100"
            >
              {bannerMessage}
            </div>
          )}
          {authErrorInfo && (
            <div
              role="alert"
              className="chunky-card-orange px-4 py-3 text-xs font-extrabold text-[#C2410C] dark:text-[#FDBA74] flex items-start justify-between gap-3"
            >
              <div className="space-y-0.5 min-w-0">
                <p className="font-black">{authErrorInfo.title}</p>
                <p className="font-bold text-slate-700 dark:text-slate-300">{authErrorInfo.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setAuthErrorInfo(null)}
                aria-label="Dismiss sign-in notice"
                className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-[#C2410C] dark:text-[#FDBA74] hover:bg-white/60 dark:hover:bg-white/10 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-nav-safe">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] lg:gap-8 items-start">
          {/* Primary Active Screen with Snappy Page Transition */}
          <div className="min-w-0">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              >
                {activeTab === 'capture' && (
                  <CaptureView
                    isOnline={isOnline}
                    isParsingOnline={isParsingOnline}
                    displayName={state.preferences.preferredName || user?.displayName}
                    completedTodayCount={todayStats.completed}
                    totalTodayCount={todayStats.total}
                    remainingTodayCount={remainingTodayCount}
                    weekProgress={todayStats.weekProgress}
                    monthProgress={todayStats.monthProgress}
                    lastCaptured={lastCaptured}
                    dotDraft={dotDraftState}
                    recentReminders={state.reminders}
                    routines={state.routines}
                    routineLogs={state.routineLogs}
                    nowTick={nowTick}
                    mascotMood={mascotState.mood}
                    streakPulseToken={streakPulseToken}
                    micTriggerToken={micTriggerToken}
                    pendingMicStart={pendingMicStart}
                    onConsumeMicStart={() => setPendingMicStart(false)}
                    sundayRestEnabled={state.preferences.sundayRestEnabled !== false}
                    onCaptureSubmit={(txt) => handleCaptureSubmit(txt, 'home')}
                    onUpdateDotCleanedTranscript={handleUpdateDotCleanedTranscript}
                    onApplyDotClarificationOption={handleApplyDotClarificationOption}
                    onToggleDotDraftSelect={handleToggleDotDraftSelect}
                    onUpdateDotDraftItem={handleUpdateDotDraftItem}
                    onRemoveDotDraftItem={handleRemoveDotDraftItem}
                    onAddDotDraftItem={handleAddDotDraftItem}
                    onSaveDotDrafts={handleSaveDotDrafts}
                    onDiscardDotDrafts={handleDiscardDotDrafts}
                    onShiftTime={(id, delta) =>
                      handleUpdateReminder(id, (r) => {
                        const nextMs = r.dueAtMs + delta * 60_000;
                        return { ...r, dueAtMs: nextMs, dueAtIso: new Date(nextMs).toISOString() };
                      })
                    }
                    onSetDueAt={(id, newMs) =>
                      handleUpdateReminder(id, (r) => ({
                        ...r,
                        dueAtMs: newMs,
                        dueAtIso: new Date(newMs).toISOString(),
                      }))
                    }
                    onToggleVital={(id) =>
                      handleUpdateReminder(id, (r) => ({ ...r, isVital: !r.isVital }))
                    }
                    onToggleReminderDone={handleToggleReminderDone}
                    onRespondRoutineDone={(rt) => handleRespondRoutine(rt, 'done')}
                    onOpenSnooze={(t) => setSnoozeTarget(t)}
                    onDeleteReminder={handleDeleteReminder}
                    onOpenToday={() => handleSelectTab('today')}
                    onOpenWeekView={() => {
                      setTodaySubView('week');
                      handleSelectTab('today');
                    }}
                    onOpenMonthView={() => {
                      setTodaySubView('month');
                      handleSelectTab('today');
                    }}
                    onOpenRoutines={() => handleSelectTab('routines')}
                    onOpenProgress={() => handleSelectTab('progress')}
                    onSaveReminderToBrainDump={handleAddBrainDumpItem}
                    onOpenHelp={() => setHelpOpen(true)}
                    dotVoiceMuted={Boolean(state.preferences.dotVoiceMuted)}
                    onToggleDotVoiceMute={() => {
                      const nextMuted = !state.preferences.dotVoiceMuted;
                      if (nextMuted) stopDotSpeaking();
                      handleUpdatePlannerSettings({ dotVoiceMuted: nextMuted });
                    }}
                    onOpenAskDot={() => setAskDotOpen(true)}
                    onUploadImage={handlePickImageFile}
                  />
                )}

                {activeTab === 'today' && (
                  <TodayView
                    todaySubView={todaySubView}
                    onChangeSubView={(sub) => setTodaySubView(sub)}
                    reminders={state.reminders}
                    routines={state.routines}
                    routineLogs={state.routineLogs}
                    dailyMoods={state.dailyMoods}
                    quickWins={state.quickWins}
                    monthGoals={state.monthGoals}
                    weekReflections={state.weekReflections}
                    weekWords={state.weekWords}
                    weekResetChecks={state.weekResetChecks}
                    monthReviews={state.monthReviews}
                    weekGoals={state.weekGoals}
                    brainDumpItems={state.brainDumpItems}
                    sundayRestEnabled={state.preferences.sundayRestEnabled !== false}
                    nowTick={nowTick}
                    onToggleReminderDone={handleToggleReminderDone}
                    onIncrementReminderCount={handleIncrementReminderCount}
                    onChangeReminderMode={handleChangeReminderMode}
                    onSkipReminderToday={handleSkipReminderToday}
                    onDeleteReminder={handleDeleteReminder}
                    onRespondRoutine={(routine, action, dateKey) =>
                      handleRespondRoutine(routine, action, dateKey)
                    }
                    onQuickSnooze15={handleQuickSnooze15}
                    onOpenSnooze={(t) => setSnoozeTarget(t)}
                    onDoMissedReminderNow={(id) => handleToggleReminderDone(id)}
                    onDoMissedRoutineNow={(log) => {
                      const rt = state.routines.find((r) => r.id === log.routineId);
                      if (rt) handleRespondRoutine(rt, 'done', log.dateKey);
                    }}
                    onSetMood={handleSetMood}
                    onAddQuickWin={handleAddQuickWin}
                    onToggleQuickWin={handleToggleQuickWin}
                    onDeleteQuickWin={handleDeleteQuickWin}
                    onAddMonthGoal={handleAddMonthGoal}
                    onToggleMonthGoal={handleToggleMonthGoal}
                    onUpdateMonthGoal={handleUpdateMonthGoal}
                    onDeleteMonthGoal={handleDeleteMonthGoal}
                    onUpdateMonthReview={handleUpdateMonthReview}
                    onUpdateWeekReflection={handleUpdateWeekReflection}
                    onUpdateWeekWord={handleUpdateWeekWord}
                    onToggleWeekResetItem={handleToggleWeekResetItem}
                    onAddWeekGoal={handleAddWeekGoal}
                    onToggleWeekGoal={handleToggleWeekGoal}
                    onDeleteWeekGoal={handleDeleteWeekGoal}
                    onOpenBrainDump={() => handleSelectTab('brain-dump')}
                    onGoCapture={() => handleSelectTab('capture')}
                    onOpenHelp={() => setHelpOpen(true)}
                    onCopyToToday={handleCopyToToday}
                    onUpdateReminderLeadDays={handleUpdateReminderLeadDays}
                  />
                )}

                {activeTab === 'brain-dump' && (
                  <BrainDumpView
                    weekKey={getWeekKeyMonday(nowTick)}
                    items={state.brainDumpItems}
                    nowTick={nowTick}
                    dotDraft={dotDraftState}
                    isSmartCapturing={isParsingOnline}
                    onOpenWeek={() => {
                      setTodaySubView('week');
                      handleSelectTab('today');
                    }}
                    onAddItem={handleAddBrainDumpItem}
                    onSmartCapture={(txt) => handleCaptureSubmit(txt, 'brain_dump')}
                    onUpdateDotCleanedTranscript={handleUpdateDotCleanedTranscript}
                    onApplyDotClarificationOption={handleApplyDotClarificationOption}
                    onToggleDotDraftSelect={handleToggleDotDraftSelect}
                    onUpdateDotDraftItem={handleUpdateDotDraftItem}
                    onRemoveDotDraftItem={handleRemoveDotDraftItem}
                    onAddDotDraftItem={handleAddDotDraftItem}
                    onSaveDotDrafts={handleSaveDotDrafts}
                    onDiscardDotDrafts={handleDiscardDotDrafts}
                    onToggleDone={handleToggleBrainDumpItem}
                    onTogglePriority={handleToggleBrainDumpPriority}
                    onSnoozeItem={(item) =>
                      setSnoozeTarget({
                        kind: 'brain_dump',
                        id: item.id,
                        title: item.title,
                      })
                    }
                    onMoveCategory={handleMoveBrainDumpCategory}
                    onDeleteItem={handleDeleteBrainDumpItem}
                    onScheduleItem={handleScheduleBrainDumpItem}
                    onCopyToToday={(title) => handleCopyToToday(title)}
                    onUploadImage={handlePickImageFile}
                    onOpenHelp={() => setHelpOpen(true)}
                  />
                )}

                {activeTab === 'routines' && (
                  <RoutinesView
                    routines={state.routines}
                    routineLogs={state.routineLogs}
                    duePrompts={duePrompts}
                    activeTestPromptId={activeTestPromptId}
                    streakPulseToken={streakPulseToken}
                    challenge30={state.challenge30}
                    sundayRestEnabled={state.preferences.sundayRestEnabled !== false}
                    nowTick={nowTick}
                    onAddRoutine={handleAddRoutine}
                    onUpdateRoutine={handleUpdateRoutine}
                    onToggleRoutineActive={handleToggleRoutineActive}
                    onDeleteRoutine={handleDeleteRoutine}
                    onRespondRoutine={(routine, action) => handleRespondRoutine(routine, action)}
                    onOpenSnooze={(t) => setSnoozeTarget(t)}
                    onTriggerCheckIn={handleTriggerCheckIn}
                    onStartChallenge={handleStartChallenge}
                    onToggleChallengeToday={handleToggleChallengeToday}
                    onUpdateChallengeReflection={handleUpdateChallengeReflection}
                    onResetChallenge={handleResetChallenge}
                    onOpenHelp={() => setHelpOpen(true)}
                  />
                )}

                {activeTab === 'progress' && (
                  <ProgressView
                    reminders={state.reminders}
                    routines={state.routines}
                    routineLogs={state.routineLogs}
                    onBackHome={() => handleSelectTab('capture')}
                    onOpenRoutines={() => handleSelectTab('routines')}
                    onOpenHelp={() => setHelpOpen(true)}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsView
                    preferences={state.preferences}
                    themeMode={themeMode}
                    onChangeThemeMode={setThemeMode}
                    reminders={state.reminders}
                    routines={state.routines}
                    routineLogs={state.routineLogs}
                    nextReminders={nextRemindersPreview}
                    user={user}
                    isOnline={isOnline}
                    notificationPermission={notificationPermission}
                    onBack={() =>
                      handleSelectTab(
                        lastMainTabRef.current === 'settings' ? 'capture' : lastMainTabRef.current
                      )
                    }
                    onUpdateBriefingTime={handleUpdateBriefingTime}
                    onToggleMorningBriefingEnabled={handleToggleMorningBriefingEnabled}
                    onUpdateSoundSettings={handleUpdateSoundSettings}
                    onUpdatePlannerSettings={handleUpdatePlannerSettings}
                    onSendBriefingNow={handleSendBriefingNow}
                    onEnablePush={handleEnablePush}
                    onSendTestPush={handleSendTestPush}
                    onSignIn={handleSignIn}
                    onSignOut={handleSignOut}
                    onOpenHelp={() => setHelpOpen(true)}
                    authErrorInfo={authErrorInfo}
                    isSigningIn={isSigningIn}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Desktop Live Companion Glance Rail */}
          <aside aria-label="Daily overview" className="hidden lg:block space-y-5 sticky top-24">
            <div className="chunky-card p-4 flex items-center justify-between gap-3 border-[#93C5FD] dark:border-[#2E4F8A]">
              <div className="flex items-center gap-2.5 min-w-0">
                <MascotAvatar mood="idle" tone="blue-on-white" className="w-10 h-10 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-900 dark:text-slate-100">Ask Grow AI</p>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 truncate">
                    Chat, draft, or solve a photo
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="rail-ask-dot-btn"
                onClick={() => {
                  primeDotAudioPlayer();
                  playUiSound('drawerOpen');
                  setAskDotOpen(true);
                }}
                className="chunky-btn chunky-btn-primary px-3.5 text-xs font-black inline-flex items-center gap-1.5 shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open</span>
              </button>
            </div>

            {activeTab !== 'routines' && activeSidebarRoutines.length > 0 && (
              <div className="chunky-card p-5 space-y-3 border-[#1D4ED8] dark:border-[#3B82F6]">
                <p className="text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] flex items-center gap-1.5">
                  <Bell className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Routine check-in</span>
                </p>
                {activeSidebarRoutines.slice(0, 2).map((p) => (
                  <div key={p.routine.id} className="space-y-2.5 pt-1">
                    <p className="text-base font-black text-slate-900 dark:text-slate-100">
                      Have you done {p.routine.title}?
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleRespondRoutine(p.routine, 'done')}
                        className="chunky-btn chunky-btn-done text-xs font-black"
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          setSnoozeTarget({
                            kind: 'routine',
                            id: p.routine.id,
                            title: p.routine.title,
                            defaultMinutes:
                              p.routine.defaultSnoozeMinutes ?? p.routine.repeatIntervalMinutes,
                            currentSnoozeCount: p.log?.snoozeCount ?? 0,
                          });
                        }}
                        className="chunky-btn chunky-btn-soft text-xs font-black"
                      >
                        Snooze
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeTab !== 'today' && (
              <div className="chunky-card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-black text-slate-900 dark:text-slate-100">
                    Today’s progress
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleSelectTab('today')}
                    className="min-h-[44px] px-2 text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] hover:text-[#2563EB] dark:hover:text-[#93C5FD]"
                  >
                    Open Today
                  </button>
                </div>

                <div className="flex items-center gap-4">
                  <ProgressRing
                    completed={todayStats.completed}
                    total={todayStats.total}
                    size={68}
                    strokeWidth={7}
                  />
                  <div className="min-w-0">
                    <p className="text-base font-black text-slate-900 dark:text-slate-100 tabular-nums">
                      {todayStats.completed} of {todayStats.total} done
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 font-semibold">
                      {todayStats.total === 0
                        ? 'Nothing scheduled yet'
                        : `${briefingSummary.todayTasks.length} ${
                            briefingSummary.todayTasks.length === 1 ? 'task' : 'tasks'
                          } · ${briefingSummary.activeRoutines.length} ${
                            briefingSummary.activeRoutines.length === 1 ? 'routine' : 'routines'
                          } left`}
                    </p>
                  </div>
                </div>

                {state.reminders.filter((r) => isTodayTimelineReminder(r) && r.status === 'pending')
                  .length > 0 && (
                  <ul className="space-y-2">
                    {state.reminders
                      .filter((r) => isTodayTimelineReminder(r) && r.status === 'pending')
                      .sort((a, b) => a.dueAtMs - b.dueAtMs)
                      .slice(0, 4)
                      .map((r) => {
                        const snoozedFuture = isItemSnoozedInFuture(r.snoozedUntilMs, nowTick);
                        const isOverdue = isTodayItemOverdue(r, nowTick);
                        return (
                          <li
                            key={r.id}
                            className={`rounded-[14px] border-2 px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                              isOverdue
                                ? 'bg-[#FFF7ED] dark:bg-[#2B190E] border-[#FED7AA] dark:border-[#7C3A16]'
                                : 'bg-[#F0F6FF] dark:bg-[#192642] border-[#DCE6F8] dark:border-[#243558]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                                {r.title}
                              </p>
                              <p
                                className={`text-[11px] font-bold tabular-nums ${
                                  isOverdue
                                    ? 'text-[#C2410C] dark:text-[#FDBA74]'
                                    : snoozedFuture
                                    ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {snoozedFuture && r.snoozedUntilMs
                                  ? `Snoozed until ${formatClockTime(r.snoozedUntilMs)}`
                                  : r.todayMode === 'anytime'
                                  ? 'Anytime today'
                                  : `${formatExactTime(r.dueAtMs)}${isOverdue ? ' · Overdue' : ''}`}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleToggleReminderDone(r.id)}
                              aria-label={`Complete '${r.title}'`}
                              className="min-h-[44px] min-w-[44px] rounded-[14px] bg-white dark:bg-[#131D33] border-2 border-[#DCE6F8] dark:border-[#2E436E] text-[#1D4ED8] dark:text-[#60A5FA] hover:border-[#15803D] hover:bg-[#DCFCE7] dark:hover:bg-[#0F291E] hover:text-[#15803D] dark:hover:text-[#4ADE80] flex items-center justify-center shrink-0 transition"
                            >
                              <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                            </button>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>
            )}

            {activeTab !== 'settings' && (
              <div className="chunky-card p-5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">
                    Morning summary
                  </h2>
                  <span className="tabular-nums text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA]">
                    {state.preferences.morningBriefingEnabled === false
                      ? 'Off'
                      : formatTimeOfDay12h(state.preferences.morningBriefingTime)}
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                  {todayStats.total > 0 && todayStats.completed === todayStats.total
                    ? 'All caught up! Everything scheduled for today is checked off.'
                    : briefingSummary.body}
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectTab('settings')}
                  className="min-h-[44px] text-xs font-black text-[#1D4ED8] dark:text-[#60A5FA] hover:text-[#2563EB] dark:hover:text-[#93C5FD]"
                >
                  Settings &amp; alerts →
                </button>
              </div>
            )}

            {activeTab !== 'progress' && (
              <div className="chunky-card p-5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">
                    Weekly progress
                  </h2>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Review streaks &amp; badges
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectTab('progress')}
                  className="chunky-btn chunky-btn-soft px-4 text-xs font-black"
                >
                  Open
                </button>
              </div>
            )}
          </aside>
        </div>
      </main>

      {/* Mobile Floating Rounded Pill Tab Bar: Home | Today | mic | Brain Dump | Routines */}
      <nav
        aria-label="Mobile navigation"
        data-testid="floating-pill-tabbar"
        className="md:hidden fixed bottom-3 left-3 right-3 z-40 rounded-full bg-white/95 dark:bg-[#131D33]/95 backdrop-blur-md border-2 border-[#DCE6F8] dark:border-[#243558] shadow-[0_4px_0_#DCE6F8,0_12px_28px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_0_#070D19,0_12px_28px_rgba(0,0,0,0.45)] px-2 pb-safe transition-colors duration-200"
      >
        <div className="grid grid-cols-5 min-h-[68px] py-1.5 items-center">
          {/* Tab 1: Home */}
          <button
            type="button"
            onClick={() => handleSelectTab('capture')}
            aria-current={activeTab === 'capture' ? 'page' : undefined}
            className="h-full min-h-[44px] flex flex-col items-center justify-center gap-1 transition active:translate-y-[2px]"
          >
            <span
              className={`px-3.5 py-1 rounded-full inline-flex items-center justify-center relative transition-colors ${
                activeTab === 'capture'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#1D4ED8] dark:text-[#60A5FA]'
              }`}
            >
              <Home className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-none whitespace-nowrap ${
                activeTab === 'capture'
                  ? 'font-black text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'font-semibold text-slate-700 dark:text-slate-300'
              }`}
            >
              Home
            </span>
          </button>

          {/* Tab 2: Today (with Orange Overdue Count Badge) */}
          <button
            type="button"
            onClick={() => handleSelectTab('today')}
            aria-current={activeTab === 'today' ? 'page' : undefined}
            className="h-full min-h-[44px] flex flex-col items-center justify-center gap-1 transition relative active:translate-y-[2px]"
          >
            <span
              className={`px-3.5 py-1 rounded-full inline-flex items-center justify-center relative transition-colors ${
                activeTab === 'today'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#1D4ED8] dark:text-[#60A5FA]'
              }`}
            >
              <CalendarCheck2 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              {todayStats.overdueCount > 0 && (
                <span
                  key={todayStats.overdueCount}
                  data-testid="today-overdue-badge"
                  className="animate-badge-pop absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-[#C2410C] text-white text-[10px] font-black px-1 flex items-center justify-center tabular-nums border-2 border-white dark:border-[#131D33]"
                >
                  {todayStats.overdueCount}
                </span>
              )}
            </span>
            <span
              className={`text-[11px] leading-none whitespace-nowrap ${
                activeTab === 'today'
                  ? 'font-black text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'font-semibold text-slate-700 dark:text-slate-300'
              }`}
            >
              Today
            </span>
          </button>

          {/* Raised Center Mic Orb Button */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={handleCenterMicTap}
              aria-label="Speak a reminder"
              data-testid="tabbar-center-mic"
              className="-mt-6 w-14 h-14 rounded-full bg-[#1D4ED8] text-white border-2 border-[#1E40AF] shadow-[0_4px_0_#1E3A8A] ring-4 ring-[#F0F6FF] dark:ring-[#0B1220] flex items-center justify-center active:translate-y-[3px] transition"
            >
              <Mic className="w-6 h-6" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>

          {/* Tab 3: Brain Dump */}
          <button
            type="button"
            onClick={() => handleSelectTab('brain-dump')}
            aria-current={activeTab === 'brain-dump' ? 'page' : undefined}
            className="h-full min-h-[44px] flex flex-col items-center justify-center gap-1 transition active:translate-y-[2px]"
          >
            <span
              className={`px-3.5 py-1 rounded-full inline-flex items-center justify-center relative transition-colors ${
                activeTab === 'brain-dump'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#1D4ED8] dark:text-[#60A5FA]'
              }`}
            >
              <Layers className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <span
              className={`text-[11px] leading-none whitespace-nowrap ${
                activeTab === 'brain-dump'
                  ? 'font-black text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'font-semibold text-slate-700 dark:text-slate-300'
              }`}
            >
              Brain Dump
            </span>
          </button>

          {/* Tab 4: Routines */}
          <button
            type="button"
            onClick={() => handleSelectTab('routines')}
            aria-current={activeTab === 'routines' ? 'page' : undefined}
            className="h-full min-h-[44px] flex flex-col items-center justify-center gap-1 transition relative active:translate-y-[2px]"
          >
            <span
              className={`px-3.5 py-1 rounded-full inline-flex items-center justify-center relative transition-colors ${
                activeTab === 'routines'
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-[#1D4ED8] dark:text-[#60A5FA]'
              }`}
            >
              <Repeat className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
              {dueRoutinesNowCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-[#1D4ED8] text-white text-[10px] font-black px-1 flex items-center justify-center tabular-nums border-2 border-white dark:border-[#131D33]">
                  {dueRoutinesNowCount}
                </span>
              )}
            </span>
            <span
              className={`text-[11px] leading-none whitespace-nowrap ${
                activeTab === 'routines'
                  ? 'font-black text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'font-semibold text-slate-700 dark:text-slate-300'
              }`}
            >
              Routines
            </span>
          </button>
        </div>
      </nav>

      <ImageActionCard
        image={pendingUploadedImage}
        isBusy={isAnalyzingImage}
        onSaveTasksAndNotes={handleSaveTasksFromImage}
        onHelpWithThis={handleHelpWithImage}
        onCancel={() => {
          if (!isAnalyzingImage) setPendingUploadedImage(null);
        }}
      />

      <DotChatDrawer
        open={askDotOpen}
        messages={state.chatMessages}
        isThinking={isDotChatThinking}
        preferredName={state.preferences.preferredName || user?.displayName || undefined}
        dotTone={state.preferences.dotTone ?? 'gentle'}
        dotVoiceGender={state.preferences.dotVoiceGender ?? 'female'}
        dotVoiceMuted={Boolean(state.preferences.dotVoiceMuted)}
        soundVolume={typeof state.preferences.soundVolume === 'number' ? state.preferences.soundVolume : 0.85}
        isOnline={isOnline}
        onToggleMute={() => {
          const nextMuted = !state.preferences.dotVoiceMuted;
          if (nextMuted) stopDotSpeaking();
          handleUpdatePlannerSettings({ dotVoiceMuted: nextMuted });
        }}
        onSendMessage={handleSendDotChatMessage}
        onRetryMessage={handleRetryDotChatMessage}
        onUpdateProposedAction={handleUpdateChatProposedAction}
        onRemoveProposedAction={handleRemoveChatProposedAction}
        onConfirmProposedActions={handleConfirmChatProposedActions}
        onDismissProposedActions={handleDismissChatProposedActions}
        onClearHistory={handleClearChatHistory}
        onClose={() => setAskDotOpen(false)}
      />
    </div>
  );
}
