import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type {
  BrainDumpCategory,
  BrainDumpItem,
  Challenge30State,
  DotChatMessage,
  DotTone,
  DotVoiceGender,
  ItemScope,
  ItemType,
  MoodLevel,
  MonthGoalItem,
  QuickWinItem,
  RecurrenceCycle,
  ReminderItem,
  ReminderMode,
  RoutineItem,
  RoutineLogItem,
  TodayMode,
  UserPreferences,
  WeekGoalItem,
} from '../types/companion';
import type { LocalCompanionState, LocalSyncOperation } from './offlineStore';

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export interface PlannerItemCloudPayload {
  id: string;
  ownerId: string;
  kind: 'quick_win' | 'month_goal' | 'week_goal' | 'brain_dump';
  scopeKey: string;
  category?: BrainDumpCategory;
  title: string;
  done: boolean;
  isPriority?: boolean;
  snoozedUntilMs?: number;
  emoji?: string;
  progress?: number;
  linkedReminderId?: string;
}

export interface PlannerEntryCloudPayload {
  id: string;
  ownerId: string;
  kind: 'mood' | 'reflection' | 'challenge' | 'week_word' | 'week_reset' | 'month_review';
  scopeKey: string;
  moodValue?: MoodLevel;
  textValue?: string;
  habitTitle?: string;
  whyItMatters?: string;
  completedDays?: string[];
  checkedIds?: string[];
  completedChoice?: 'yes' | 'mostly';
  tryNextChoice?: 'yes' | 'new';
}

export async function upsertUserProfileInCloud(
  uid: string,
  email: string,
  displayName: string,
  prefs: UserPreferences
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const snoozeUsageJson = JSON.stringify(prefs.snoozeUsageCounts ?? {}).slice(0, 500);
  const planTomorrowTime =
    typeof prefs.planTomorrowTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(prefs.planTomorrowTime)
      ? prefs.planTomorrowTime
      : '21:00';
  const dotVoiceGender: DotVoiceGender = prefs.dotVoiceGender === 'male' ? 'male' : 'female';
  const dotTone: DotTone =
    prefs.dotTone === 'focused' || prefs.dotTone === 'direct' ? prefs.dotTone : 'gentle';
  const prefFields = {
    email: email.slice(0, 320),
    displayName: (displayName || 'Companion User').slice(0, 120),
    morningBriefingTime: prefs.morningBriefingTime,
    pushEnabled: Boolean(prefs.pushEnabled),
    snoozeUsageJson,
    morningBriefingEnabled: prefs.morningBriefingEnabled ?? true,
    soundEnabled: prefs.soundEnabled ?? true,
    soundVolume: typeof prefs.soundVolume === 'number' ? Math.min(1, Math.max(0, prefs.soundVolume)) : 0.7,
    vibrationEnabled: prefs.vibrationEnabled ?? true,
    sundayRestEnabled: prefs.sundayRestEnabled ?? true,
    planTomorrowEnabled: prefs.planTomorrowEnabled ?? true,
    planTomorrowTime,
    sundayResetReminderEnabled: prefs.sundayResetReminderEnabled ?? true,
    monthGoalsReminderEnabled: prefs.monthGoalsReminderEnabled ?? true,
    alarmStyleEnabled: prefs.alarmStyleEnabled ?? true,
    aiAllowGratitude: Boolean(prefs.aiAllowGratitude ?? false),
    preferredName: typeof prefs.preferredName === 'string' ? prefs.preferredName.trim().slice(0, 80) : '',
    pronouns: typeof prefs.pronouns === 'string' ? prefs.pronouns.trim().slice(0, 40) : '',
    dailyFocus: typeof prefs.dailyFocus === 'string' ? prefs.dailyFocus.trim().slice(0, 300) : '',
    dotVoiceGender,
    dotTone,
    dotVoiceMuted: Boolean(prefs.dotVoiceMuted ?? false),
    onboardingCompleted: Boolean(prefs.onboardingCompleted ?? false),
  };
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: sanitizeId(uid),
        ...prefFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...prefFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertChatMessageInCloud(uid: string, msg: DotChatMessage): Promise<void> {
  const id = sanitizeId(msg.id);
  const path = `users/${uid}/chatMessages/${id}`;
  const ref = doc(db, 'users', uid, 'chatMessages', id);
  const safeContent = (msg.content || '').trim().slice(0, 4000) || '...';
  const imageSummary =
    typeof msg.imageSummary === 'string' && msg.imageSummary.trim()
      ? msg.imageSummary.trim().slice(0, 300)
      : undefined;
  const actionSummary =
    typeof msg.actionSummary === 'string' && msg.actionSummary.trim()
      ? msg.actionSummary.trim().slice(0, 240)
      : undefined;
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: safeContent,
        ...(imageSummary ? { imageSummary } : {}),
        ...(actionSummary ? { actionSummary } : {}),
        clientCreatedAtMs: Math.max(0, Math.round(msg.clientCreatedAtMs || Date.now())),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        content: safeContent,
        ...(imageSummary ? { imageSummary } : {}),
        ...(actionSummary ? { actionSummary } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteChatMessageInCloud(uid: string, messageId: string): Promise<void> {
  const id = sanitizeId(messageId);
  const path = `users/${uid}/chatMessages/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'chatMessages', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertReminderInCloud(uid: string, item: ReminderItem): Promise<void> {
  const id = sanitizeId(item.id);
  const path = `users/${uid}/reminders/${id}`;
  const ref = doc(db, 'users', uid, 'reminders', id);
  const snoozeCount = Math.min(500, Math.max(0, Math.round(item.snoozeCount ?? 0)));
  const snoozedUntilMs = Math.max(0, Math.round(item.snoozedUntilMs ?? 0));
  const color = (item.color || '').slice(0, 24);
  const scope = item.scope;
  const todayMode = item.todayMode === 'anytime' || item.todayMode === 'before_time' ? item.todayMode : undefined;
  const repeatFrequencyMinutes =
    typeof item.repeatFrequencyMinutes === 'number' && Number.isFinite(item.repeatFrequencyMinutes)
      ? Math.min(1440, Math.max(1, Math.round(item.repeatFrequencyMinutes)))
      : undefined;
  const itemType = item.itemType;
  const targetCount =
    typeof item.targetCount === 'number' && Number.isFinite(item.targetCount)
      ? Math.min(1000, Math.max(1, Math.round(item.targetCount)))
      : undefined;
  const currentCount =
    typeof item.currentCount === 'number' && Number.isFinite(item.currentCount)
      ? Math.min(1000, Math.max(0, Math.round(item.currentCount)))
      : undefined;
  const leadDaysBefore =
    typeof item.leadDaysBefore === 'number' && Number.isFinite(item.leadDaysBefore)
      ? Math.min(90, Math.max(0, Math.round(item.leadDaysBefore)))
      : undefined;
  const leadTimesDays = Array.isArray(item.leadTimesDays)
    ? Array.from(
        new Set(
          item.leadTimesDays
            .filter((d): d is number => typeof d === 'number' && Number.isFinite(d))
            .map((d) => Math.min(90, Math.max(0, Math.round(d))))
        )
      )
        .sort((a, b) => b - a)
        .slice(0, 7)
    : undefined;
  const reminderMode = item.reminderMode;
  const recurrence = item.recurrence;
  const dueWindowEndMs =
    typeof item.dueWindowEndMs === 'number' && Number.isFinite(item.dueWindowEndMs)
      ? Math.max(0, Math.round(item.dueWindowEndMs))
      : undefined;
  const notes = typeof item.notes === 'string' && item.notes.trim() ? item.notes.trim().slice(0, 500) : undefined;
  const lastResetPeriodKey =
    typeof item.lastResetPeriodKey === 'string' && item.lastResetPeriodKey.trim()
      ? item.lastResetPeriodKey.trim().slice(0, 16)
      : undefined;
  const triggerAtMs =
    typeof item.triggerAtMs === 'number' && Number.isFinite(item.triggerAtMs)
      ? Math.max(0, Math.round(item.triggerAtMs))
      : undefined;
  const deadlineAtMs =
    typeof item.deadlineAtMs === 'number' && Number.isFinite(item.deadlineAtMs)
      ? Math.max(0, Math.round(item.deadlineAtMs))
      : undefined;
  const triggerMode =
    item.triggerMode === 'exact' || item.triggerMode === 'advance' ? item.triggerMode : undefined;
  const notified = typeof item.notified === 'boolean' ? item.notified : undefined;
  const optionalFields = {
    ...(color ? { color } : {}),
    ...(scope ? { scope } : {}),
    ...(todayMode ? { todayMode } : {}),
    ...(repeatFrequencyMinutes !== undefined ? { repeatFrequencyMinutes } : {}),
    ...(itemType ? { itemType } : {}),
    ...(targetCount !== undefined ? { targetCount } : {}),
    ...(currentCount !== undefined ? { currentCount } : {}),
    ...(leadDaysBefore !== undefined ? { leadDaysBefore } : {}),
    ...(leadTimesDays !== undefined ? { leadTimesDays } : {}),
    ...(reminderMode ? { reminderMode } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(dueWindowEndMs !== undefined ? { dueWindowEndMs } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(typeof item.isBrainDumpTop3 === 'boolean' ? { isBrainDumpTop3: item.isBrainDumpTop3 } : {}),
    ...(lastResetPeriodKey !== undefined ? { lastResetPeriodKey } : {}),
    ...(triggerAtMs !== undefined ? { triggerAtMs } : {}),
    ...(deadlineAtMs !== undefined ? { deadlineAtMs } : {}),
    ...(triggerMode !== undefined ? { triggerMode } : {}),
    ...(notified !== undefined ? { notified } : {}),
  };
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        rawText: item.rawText.slice(0, 500) || item.title.slice(0, 500) || 'Reminder',
        title: item.title.slice(0, 200) || 'Reminder',
        dueAtMs: Math.max(0, Math.round(item.dueAtMs)),
        dueAtIso: item.dueAtIso.slice(0, 40),
        status: item.status,
        source: item.source,
        isVital: Boolean(item.isVital),
        snoozeCount,
        snoozedUntilMs,
        ...optionalFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: item.title.slice(0, 200) || 'Reminder',
        dueAtMs: Math.max(0, Math.round(item.dueAtMs)),
        dueAtIso: item.dueAtIso.slice(0, 40),
        isVital: Boolean(item.isVital),
        status: item.status,
        snoozeCount,
        snoozedUntilMs,
        ...optionalFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteReminderInCloud(uid: string, reminderId: string): Promise<void> {
  const id = sanitizeId(reminderId);
  const path = `users/${uid}/reminders/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reminders', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertRoutineInCloud(uid: string, routine: RoutineItem): Promise<void> {
  const id = sanitizeId(routine.id);
  const path = `users/${uid}/routines/${id}`;
  const ref = doc(db, 'users', uid, 'routines', id);
  const defaultSnoozeMinutes = Math.min(1440, Math.max(1, Math.round(routine.defaultSnoozeMinutes ?? routine.repeatIntervalMinutes ?? 15)));
  const color = (routine.color || '#2563EB').slice(0, 24);
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        title: routine.title.slice(0, 160) || 'Daily routine',
        timeOfDay: routine.timeOfDay,
        repeatIntervalMinutes: Math.min(180, Math.max(1, Math.round(routine.repeatIntervalMinutes))),
        defaultSnoozeMinutes,
        color,
        active: Boolean(routine.active),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: routine.title.slice(0, 160) || 'Daily routine',
        timeOfDay: routine.timeOfDay,
        repeatIntervalMinutes: Math.min(180, Math.max(1, Math.round(routine.repeatIntervalMinutes))),
        defaultSnoozeMinutes,
        color,
        active: Boolean(routine.active),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteRoutineInCloud(uid: string, routineId: string): Promise<void> {
  const id = sanitizeId(routineId);
  const path = `users/${uid}/routines/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'routines', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertRoutineLogInCloud(
  uid: string,
  log: RoutineLogItem,
  parentRoutine?: RoutineItem
): Promise<void> {
  const id = sanitizeId(log.id);
  const routineId = sanitizeId(log.routineId);
  const path = `users/${uid}/routineLogs/${id}`;
  const ref = doc(db, 'users', uid, 'routineLogs', id);
  const routineRef = doc(db, 'users', uid, 'routines', routineId);
  const snoozeCount = Math.min(500, Math.max(0, Math.round(log.snoozeCount ?? 0)));
  const snoozedUntilMs = Math.max(0, Math.round(log.snoozedUntilMs ?? 0));
  const caughtUp = Boolean(log.caughtUp);
  try {
    const routineSnap = await getDoc(routineRef);
    if (!routineSnap.exists()) {
      const routineToCreate: RoutineItem = parentRoutine
        ? { ...parentRoutine, id: routineId, ownerId: uid }
        : {
            id: routineId,
            ownerId: uid,
            title: log.routineTitle.slice(0, 160) || 'Daily routine',
            timeOfDay: log.scheduledTime || '08:00',
            repeatIntervalMinutes: 15,
            defaultSnoozeMinutes: 15,
            color: '#2563EB',
            active: true,
            clientCreatedAtMs: log.clientCreatedAtMs || Date.now(),
            clientUpdatedAtMs: Date.now(),
          };
      await upsertRoutineInCloud(uid, routineToCreate);
    }

    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        routineId,
        routineTitle: log.routineTitle.slice(0, 160) || 'Daily routine',
        dateKey: log.dateKey,
        scheduledTime: log.scheduledTime,
        status: log.status,
        attempts: Math.min(500, Math.max(0, Math.round(log.attempts))),
        snoozeCount,
        snoozedUntilMs,
        caughtUp,
        respondedAtMs: Math.max(0, Math.round(log.respondedAtMs)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const currentStatus = existing.data()?.status;
      if (currentStatus === 'done') return; // Terminal state lock respected
      await updateDoc(ref, {
        status: log.status,
        attempts: Math.min(500, Math.max(0, Math.round(log.attempts))),
        snoozeCount,
        snoozedUntilMs,
        caughtUp,
        respondedAtMs: Math.max(0, Math.round(log.respondedAtMs)),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertPlannerItemInCloud(
  uid: string,
  item: PlannerItemCloudPayload
): Promise<void> {
  const id = sanitizeId(item.id);
  const path = `users/${uid}/plannerItems/${id}`;
  const ref = doc(db, 'users', uid, 'plannerItems', id);
  const linkedReminderId = item.linkedReminderId ? sanitizeId(item.linkedReminderId) : '';
  const snoozedUntilMs = Math.max(0, Math.round(item.snoozedUntilMs ?? 0));
  const emoji = typeof item.emoji === 'string' ? item.emoji.slice(0, 16) : undefined;
  const progress =
    typeof item.progress === 'number'
      ? Math.min(100, Math.max(0, Math.round(item.progress)))
      : undefined;
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        kind: item.kind,
        scopeKey: item.scopeKey.slice(0, 16),
        ...(item.category ? { category: item.category } : {}),
        title: item.title.slice(0, 200) || 'Untitled',
        done: Boolean(item.done),
        ...(typeof item.isPriority === 'boolean' ? { isPriority: item.isPriority } : {}),
        ...(snoozedUntilMs > 0 ? { snoozedUntilMs } : {}),
        ...(emoji ? { emoji } : {}),
        ...(progress !== undefined ? { progress } : {}),
        ...(linkedReminderId ? { linkedReminderId } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...(item.category ? { category: item.category } : {}),
        title: item.title.slice(0, 200) || 'Untitled',
        done: Boolean(item.done),
        isPriority: Boolean(item.isPriority),
        snoozedUntilMs,
        ...(emoji ? { emoji } : {}),
        ...(progress !== undefined ? { progress } : {}),
        linkedReminderId,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePlannerItemInCloud(uid: string, itemId: string): Promise<void> {
  const id = sanitizeId(itemId);
  const path = `users/${uid}/plannerItems/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'plannerItems', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertPlannerEntryInCloud(
  uid: string,
  entry: PlannerEntryCloudPayload
): Promise<void> {
  const id = sanitizeId(entry.id);
  const path = `users/${uid}/plannerEntries/${id}`;
  const ref = doc(db, 'users', uid, 'plannerEntries', id);
  const safeDays = Array.isArray(entry.completedDays)
    ? entry.completedDays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 30)
    : undefined;
  const safeCheckedIds = Array.isArray(entry.checkedIds)
    ? entry.checkedIds.filter((x) => typeof x === 'string' && x.length > 0).map((x) => x.slice(0, 40)).slice(0, 20)
    : undefined;
  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        kind: entry.kind,
        scopeKey: entry.scopeKey.slice(0, 16),
        ...(entry.moodValue ? { moodValue: entry.moodValue } : {}),
        ...(typeof entry.textValue === 'string' ? { textValue: entry.textValue.slice(0, 1000) } : {}),
        ...(typeof entry.habitTitle === 'string' ? { habitTitle: entry.habitTitle.slice(0, 160) } : {}),
        ...(typeof entry.whyItMatters === 'string' ? { whyItMatters: entry.whyItMatters.slice(0, 500) } : {}),
        ...(safeDays ? { completedDays: safeDays } : {}),
        ...(safeCheckedIds ? { checkedIds: safeCheckedIds } : {}),
        ...(entry.completedChoice ? { completedChoice: entry.completedChoice } : {}),
        ...(entry.tryNextChoice ? { tryNextChoice: entry.tryNextChoice } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...(entry.moodValue ? { moodValue: entry.moodValue } : {}),
        ...(typeof entry.textValue === 'string' ? { textValue: entry.textValue.slice(0, 1000) } : {}),
        ...(typeof entry.habitTitle === 'string' ? { habitTitle: entry.habitTitle.slice(0, 160) } : {}),
        ...(typeof entry.whyItMatters === 'string' ? { whyItMatters: entry.whyItMatters.slice(0, 500) } : {}),
        ...(safeDays ? { completedDays: safeDays } : {}),
        ...(safeCheckedIds ? { checkedIds: safeCheckedIds } : {}),
        ...(entry.completedChoice ? { completedChoice: entry.completedChoice } : {}),
        ...(entry.tryNextChoice ? { tryNextChoice: entry.tryNextChoice } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePlannerEntryInCloud(uid: string, entryId: string): Promise<void> {
  const id = sanitizeId(entryId);
  const path = `users/${uid}/plannerEntries/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'plannerEntries', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function savePushSubscriptionInCloud(
  uid: string,
  subId: string,
  endpoint: string,
  fcmToken: string
): Promise<void> {
  const id = sanitizeId(subId);
  const path = `users/${uid}/pushSubscriptions/${id}`;
  const ref = doc(db, 'users', uid, 'pushSubscriptions', id);
  try {
    const existing = await getDoc(ref);
    const platformLabel =
      (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : 'web').slice(
        0,
        40
      ) || 'web';
    if (!existing.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        endpoint: endpoint.slice(0, 1000),
        fcmToken: fcmToken.slice(0, 500),
        platform: platformLabel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        endpoint: endpoint.slice(0, 1000),
        fcmToken: fcmToken.slice(0, 500),
        platform: platformLabel,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeToUserVault(
  uid: string,
  callbacks: {
    onReminders: (items: ReminderItem[]) => void;
    onRoutines: (items: RoutineItem[]) => void;
    onRoutineLogs: (items: RoutineLogItem[]) => void;
    onPlannerItems?: (items: {
      quickWins: QuickWinItem[];
      monthGoals: MonthGoalItem[];
      weekGoals: WeekGoalItem[];
      brainDumpItems: BrainDumpItem[];
    }) => void;
    onPlannerEntries?: (entries: {
      dailyMoods: Record<string, MoodLevel>;
      weekReflections: Record<string, string>;
      weekWords: Record<string, string>;
      weekResetChecks: Record<string, string[]>;
      monthReviews: Record<string, string>;
      challenge30: Challenge30State | null;
    }) => void;
    onPreferences: (prefs: Partial<UserPreferences>, meta?: { exists: boolean }) => void;
    onChatMessages?: (messages: DotChatMessage[]) => void;
    onError?: (err: Error) => void;
  }
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];

  const handleErr = (op: OperationType, p: string) => (err: unknown) => {
    try {
      handleFirestoreError(err, op, p);
    } catch (wrapped) {
      callbacks.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
    }
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          let snoozeUsageCounts: Record<string, number> | undefined;
          if (typeof data.snoozeUsageJson === 'string') {
            try {
              const parsed = JSON.parse(data.snoozeUsageJson) as Record<string, number>;
              if (parsed && typeof parsed === 'object') {
                snoozeUsageCounts = parsed;
              }
            } catch {
              // Ignore malformed JSON
            }
          }
          callbacks.onPreferences(
            {
              morningBriefingTime: typeof data.morningBriefingTime === 'string' ? data.morningBriefingTime : '06:00',
              pushEnabled: Boolean(data.pushEnabled),
              ...(typeof data.morningBriefingEnabled === 'boolean' ? { morningBriefingEnabled: data.morningBriefingEnabled } : {}),
              ...(typeof data.soundEnabled === 'boolean' ? { soundEnabled: data.soundEnabled } : {}),
              ...(typeof data.soundVolume === 'number' ? { soundVolume: data.soundVolume } : {}),
              ...(typeof data.vibrationEnabled === 'boolean' ? { vibrationEnabled: data.vibrationEnabled } : {}),
              ...(typeof data.sundayRestEnabled === 'boolean' ? { sundayRestEnabled: data.sundayRestEnabled } : {}),
              ...(typeof data.planTomorrowEnabled === 'boolean' ? { planTomorrowEnabled: data.planTomorrowEnabled } : {}),
              ...(typeof data.planTomorrowTime === 'string' ? { planTomorrowTime: data.planTomorrowTime } : {}),
              ...(typeof data.sundayResetReminderEnabled === 'boolean' ? { sundayResetReminderEnabled: data.sundayResetReminderEnabled } : {}),
              ...(typeof data.monthGoalsReminderEnabled === 'boolean' ? { monthGoalsReminderEnabled: data.monthGoalsReminderEnabled } : {}),
              ...(typeof data.alarmStyleEnabled === 'boolean' ? { alarmStyleEnabled: data.alarmStyleEnabled } : {}),
              ...(typeof data.aiAllowGratitude === 'boolean' ? { aiAllowGratitude: data.aiAllowGratitude } : {}),
              ...(typeof data.preferredName === 'string' ? { preferredName: data.preferredName } : {}),
              ...(typeof data.pronouns === 'string' ? { pronouns: data.pronouns } : {}),
              ...(typeof data.dailyFocus === 'string' ? { dailyFocus: data.dailyFocus } : {}),
              ...(data.dotVoiceGender === 'female' || data.dotVoiceGender === 'male'
                ? { dotVoiceGender: data.dotVoiceGender }
                : {}),
              ...(data.dotTone === 'gentle' || data.dotTone === 'focused' || data.dotTone === 'direct'
                ? { dotTone: data.dotTone }
                : {}),
              ...(typeof data.dotVoiceMuted === 'boolean' ? { dotVoiceMuted: data.dotVoiceMuted } : {}),
              ...(typeof data.onboardingCompleted === 'boolean'
                ? { onboardingCompleted: data.onboardingCompleted }
                : {}),
              ...(snoozeUsageCounts ? { snoozeUsageCounts } : {}),
            },
            { exists: true }
          );
        } else {
          callbacks.onPreferences({}, { exists: false });
        }
      },
      handleErr(OperationType.GET, `users/${uid}`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'reminders'), where('ownerId', '==', uid)),
      (snap) => {
        const items: ReminderItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            rawText: String(data.rawText || ''),
            title: String(data.title || ''),
            dueAtMs: Number(data.dueAtMs || 0),
            dueAtIso: String(data.dueAtIso || ''),
            status: (data.status as ReminderItem['status']) || 'pending',
            source: (data.source as ReminderItem['source']) || 'rule',
            isVital: Boolean(data.isVital),
            snoozeCount: typeof data.snoozeCount === 'number' ? data.snoozeCount : 0,
            snoozedUntilMs: typeof data.snoozedUntilMs === 'number' ? data.snoozedUntilMs : undefined,
            color: typeof data.color === 'string' ? data.color : undefined,
            scope: typeof data.scope === 'string' ? (data.scope as ItemScope) : undefined,
            todayMode: data.todayMode === 'anytime' || data.todayMode === 'before_time' ? (data.todayMode as TodayMode) : undefined,
            repeatFrequencyMinutes: typeof data.repeatFrequencyMinutes === 'number' ? data.repeatFrequencyMinutes : undefined,
            itemType: typeof data.itemType === 'string' ? (data.itemType as ItemType) : undefined,
            targetCount: typeof data.targetCount === 'number' ? data.targetCount : undefined,
            currentCount: typeof data.currentCount === 'number' ? data.currentCount : undefined,
            leadDaysBefore: typeof data.leadDaysBefore === 'number' ? data.leadDaysBefore : undefined,
            leadTimesDays: Array.isArray(data.leadTimesDays)
              ? data.leadTimesDays.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 7)
              : undefined,
            reminderMode: typeof data.reminderMode === 'string' ? (data.reminderMode as ReminderMode) : undefined,
            recurrence: typeof data.recurrence === 'string' ? (data.recurrence as RecurrenceCycle) : undefined,
            dueWindowEndMs: typeof data.dueWindowEndMs === 'number' ? data.dueWindowEndMs : undefined,
            notes: typeof data.notes === 'string' ? data.notes : undefined,
            isBrainDumpTop3: typeof data.isBrainDumpTop3 === 'boolean' ? data.isBrainDumpTop3 : undefined,
            lastResetPeriodKey: typeof data.lastResetPeriodKey === 'string' ? data.lastResetPeriodKey : undefined,
            triggerAtMs: typeof data.triggerAtMs === 'number' ? data.triggerAtMs : undefined,
            deadlineAtMs: typeof data.deadlineAtMs === 'number' ? data.deadlineAtMs : undefined,
            triggerMode:
              data.triggerMode === 'exact' || data.triggerMode === 'advance'
                ? data.triggerMode
                : undefined,
            notified: typeof data.notified === 'boolean' ? data.notified : undefined,
            pendingSync: false,
            clientCreatedAtMs: Number(data.dueAtMs || Date.now()),
            clientUpdatedAtMs: Date.now(),
          };
        });
        callbacks.onReminders(items);
      },
      handleErr(OperationType.LIST, `users/${uid}/reminders`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'routines'), where('ownerId', '==', uid)),
      (snap) => {
        const items: RoutineItem[] = snap.docs.map((d) => {
          const data = d.data();
          const createdTs = data.createdAt?.toMillis?.();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            title: String(data.title || ''),
            timeOfDay: String(data.timeOfDay || '08:00'),
            repeatIntervalMinutes: Number(data.repeatIntervalMinutes || 15),
            defaultSnoozeMinutes: typeof data.defaultSnoozeMinutes === 'number' ? data.defaultSnoozeMinutes : Number(data.repeatIntervalMinutes || 15),
            color: typeof data.color === 'string' ? data.color : '#2563EB',
            active: Boolean(data.active),
            pendingSync: false,
            clientCreatedAtMs: typeof createdTs === 'number' ? createdTs : Date.now(),
            clientUpdatedAtMs: Date.now(),
          };
        });
        callbacks.onRoutines(items);
      },
      handleErr(OperationType.LIST, `users/${uid}/routines`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'routineLogs'), where('ownerId', '==', uid)),
      (snap) => {
        const items: RoutineLogItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            routineId: String(data.routineId || ''),
            routineTitle: String(data.routineTitle || ''),
            dateKey: String(data.dateKey || ''),
            scheduledTime: String(data.scheduledTime || '08:00'),
            status: (data.status as RoutineLogItem['status']) || 'pending',
            attempts: Number(data.attempts || 0),
            snoozeCount: typeof data.snoozeCount === 'number' ? data.snoozeCount : 0,
            snoozedUntilMs: typeof data.snoozedUntilMs === 'number' ? data.snoozedUntilMs : undefined,
            caughtUp: Boolean(data.caughtUp),
            respondedAtMs: Number(data.respondedAtMs || 0),
            pendingSync: false,
            clientCreatedAtMs: Number(data.respondedAtMs || Date.now()),
            clientUpdatedAtMs: Date.now(),
          };
        });
        callbacks.onRoutineLogs(items);
      },
      handleErr(OperationType.LIST, `users/${uid}/routineLogs`)
    )
  );

  if (callbacks.onPlannerItems) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'plannerItems'), where('ownerId', '==', uid)),
        (snap) => {
          const quickWins: QuickWinItem[] = [];
          const monthGoals: MonthGoalItem[] = [];
          const weekGoals: WeekGoalItem[] = [];
          const brainDumpItems: BrainDumpItem[] = [];
          for (const d of snap.docs) {
            const data = d.data();
            const createdMs = data.createdAt?.toMillis?.() ?? Date.now();
            const updatedMs = data.updatedAt?.toMillis?.() ?? Date.now();
            const kind = String(data.kind || '');
            const scopeKey = String(data.scopeKey || '');
            const title = String(data.title || '');
            const done = Boolean(data.done);
            const ownerId = String(data.ownerId || uid);
            if (kind === 'quick_win') {
              quickWins.push({
                id: d.id,
                ownerId,
                dateKey: scopeKey,
                title,
                done,
                pendingSync: false,
                clientCreatedAtMs: createdMs,
                clientUpdatedAtMs: updatedMs,
              });
            } else if (kind === 'month_goal') {
              monthGoals.push({
                id: d.id,
                ownerId,
                monthKey: scopeKey,
                title,
                done,
                emoji: typeof data.emoji === 'string' && data.emoji ? data.emoji : undefined,
                progress: typeof data.progress === 'number' ? data.progress : undefined,
                pendingSync: false,
                clientCreatedAtMs: createdMs,
                clientUpdatedAtMs: updatedMs,
              });
            } else if (kind === 'week_goal') {
              weekGoals.push({
                id: d.id,
                ownerId,
                weekKey: scopeKey,
                title,
                done,
                pendingSync: false,
                clientCreatedAtMs: createdMs,
                clientUpdatedAtMs: updatedMs,
              });
            } else if (kind === 'brain_dump') {
              brainDumpItems.push({
                id: d.id,
                ownerId,
                weekKey: scopeKey,
                category: (data.category as BrainDumpCategory) || 'unsorted',
                title,
                done,
                isPriority: Boolean(data.isPriority),
                snoozedUntilMs:
                  typeof data.snoozedUntilMs === 'number' && data.snoozedUntilMs > 0
                    ? data.snoozedUntilMs
                    : undefined,
                linkedReminderId: typeof data.linkedReminderId === 'string' && data.linkedReminderId ? data.linkedReminderId : undefined,
                pendingSync: false,
                clientCreatedAtMs: createdMs,
                clientUpdatedAtMs: updatedMs,
              });
            }
          }
          callbacks.onPlannerItems?.({ quickWins, monthGoals, weekGoals, brainDumpItems });
        },
        handleErr(OperationType.LIST, `users/${uid}/plannerItems`)
      )
    );
  }

  if (callbacks.onPlannerEntries) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'plannerEntries'), where('ownerId', '==', uid)),
        (snap) => {
          const dailyMoods: Record<string, MoodLevel> = {};
          const weekReflections: Record<string, string> = {};
          const weekWords: Record<string, string> = {};
          const weekResetChecks: Record<string, string[]> = {};
          const monthReviews: Record<string, string> = {};
          let challenge30: Challenge30State | null = null;
          for (const d of snap.docs) {
            const data = d.data();
            const kind = String(data.kind || '');
            const scopeKey = String(data.scopeKey || '');
            if (kind === 'mood' && data.moodValue) {
              dailyMoods[scopeKey] = data.moodValue as MoodLevel;
            } else if (kind === 'reflection' && typeof data.textValue === 'string') {
              weekReflections[scopeKey] = data.textValue;
            } else if (kind === 'week_word' && typeof data.textValue === 'string') {
              weekWords[scopeKey] = data.textValue;
            } else if (kind === 'week_reset' && Array.isArray(data.checkedIds)) {
              weekResetChecks[scopeKey] = data.checkedIds.filter(
                (x): x is string => typeof x === 'string'
              );
            } else if (kind === 'month_review' && typeof data.textValue === 'string') {
              monthReviews[scopeKey] = data.textValue;
            } else if (kind === 'challenge') {
              const createdMs = data.createdAt?.toMillis?.() ?? Date.now();
              const updatedMs = data.updatedAt?.toMillis?.() ?? Date.now();
              challenge30 = {
                id: d.id,
                ownerId: String(data.ownerId || uid),
                habitTitle: String(data.habitTitle || ''),
                whyItMatters: String(data.whyItMatters || ''),
                startDateKey: scopeKey,
                completedDateKeys: Array.isArray(data.completedDays)
                  ? data.completedDays.filter((x): x is string => typeof x === 'string')
                  : [],
                completedChallenge: (data.completedChoice as Challenge30State['completedChallenge']) ?? null,
                tryNextMonth: (data.tryNextChoice as Challenge30State['tryNextMonth']) ?? null,
                pendingSync: false,
                clientCreatedAtMs: createdMs,
                clientUpdatedAtMs: updatedMs,
              };
            }
          }
          callbacks.onPlannerEntries?.({
            dailyMoods,
            weekReflections,
            weekWords,
            weekResetChecks,
            monthReviews,
            challenge30,
          });
        },
        handleErr(OperationType.LIST, `users/${uid}/plannerEntries`)
      )
    );
  }

  if (callbacks.onChatMessages) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'chatMessages'), where('ownerId', '==', uid)),
        (snap) => {
          const messages: DotChatMessage[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                ownerId: String(data.ownerId || uid),
                role: (data.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
                content: String(data.content || ''),
                imageSummary:
                  typeof data.imageSummary === 'string' && data.imageSummary ? data.imageSummary : undefined,
                actionSummary:
                  typeof data.actionSummary === 'string' && data.actionSummary ? data.actionSummary : undefined,
                pendingSync: false,
                clientCreatedAtMs: Number(data.clientCreatedAtMs || Date.now()),
              };
            })
            .sort((a, b) => a.clientCreatedAtMs - b.clientCreatedAtMs);
          callbacks.onChatMessages?.(messages);
        },
        handleErr(OperationType.LIST, `users/${uid}/chatMessages`)
      )
    );
  }

  return () => {
    for (const u of unsubs) u();
  };
}

function findPlannerItemPayload(state: LocalCompanionState, uid: string, docId: string): PlannerItemCloudPayload | null {
  const qw = state.quickWins.find((i) => i.id === docId);
  if (qw) {
    return { id: qw.id, ownerId: uid, kind: 'quick_win', scopeKey: qw.dateKey, title: qw.title, done: qw.done };
  }
  const mg = state.monthGoals.find((i) => i.id === docId);
  if (mg) {
    return {
      id: mg.id,
      ownerId: uid,
      kind: 'month_goal',
      scopeKey: mg.monthKey,
      title: mg.title,
      done: mg.done,
      emoji: mg.emoji,
      progress: mg.progress,
    };
  }
  const wg = state.weekGoals.find((i) => i.id === docId);
  if (wg) {
    return { id: wg.id, ownerId: uid, kind: 'week_goal', scopeKey: wg.weekKey, title: wg.title, done: wg.done };
  }
  const bd = state.brainDumpItems.find((i) => i.id === docId);
  if (bd) {
    return {
      id: bd.id,
      ownerId: uid,
      kind: 'brain_dump',
      scopeKey: bd.weekKey,
      category: bd.category,
      title: bd.title,
      done: bd.done,
      isPriority: bd.isPriority,
      snoozedUntilMs: bd.snoozedUntilMs,
      linkedReminderId: bd.linkedReminderId,
    };
  }
  return null;
}

function findPlannerEntryPayload(state: LocalCompanionState, uid: string, docId: string): PlannerEntryCloudPayload | null {
  if (docId.startsWith('mood_')) {
    const dateKey = docId.slice(5);
    const mood = state.dailyMoods[dateKey];
    if (!mood) return null;
    return { id: docId, ownerId: uid, kind: 'mood', scopeKey: dateKey, moodValue: mood };
  }
  if (docId.startsWith('reflection_')) {
    const weekKey = docId.slice(11);
    const textValue = state.weekReflections[weekKey];
    if (typeof textValue !== 'string') return null;
    return { id: docId, ownerId: uid, kind: 'reflection', scopeKey: weekKey, textValue };
  }
  if (docId.startsWith('weekword_') || docId.startsWith('word_')) {
    const weekKey = docId.startsWith('weekword_') ? docId.slice(9) : docId.slice(5);
    const textValue = state.weekWords[weekKey];
    if (typeof textValue !== 'string') return null;
    return { id: docId, ownerId: uid, kind: 'week_word', scopeKey: weekKey, textValue };
  }
  if (docId.startsWith('weekreset_') || docId.startsWith('reset_')) {
    const weekKey = docId.startsWith('weekreset_') ? docId.slice(10) : docId.slice(6);
    const checkedIds = state.weekResetChecks[weekKey];
    if (!Array.isArray(checkedIds)) return null;
    return { id: docId, ownerId: uid, kind: 'week_reset', scopeKey: weekKey, checkedIds };
  }
  if (docId.startsWith('monthreview_') || docId.startsWith('review_')) {
    const monthKey = docId.startsWith('monthreview_') ? docId.slice(12) : docId.slice(7);
    const textValue = state.monthReviews[monthKey];
    if (typeof textValue !== 'string') return null;
    return { id: docId, ownerId: uid, kind: 'month_review', scopeKey: monthKey, textValue };
  }
  if (state.challenge30 && state.challenge30.id === docId) {
    return {
      id: state.challenge30.id,
      ownerId: uid,
      kind: 'challenge',
      scopeKey: state.challenge30.startDateKey,
      habitTitle: state.challenge30.habitTitle,
      whyItMatters: state.challenge30.whyItMatters,
      completedDays: state.challenge30.completedDateKeys,
      ...(state.challenge30.completedChallenge ? { completedChoice: state.challenge30.completedChallenge } : {}),
      ...(state.challenge30.tryNextMonth ? { tryNextChoice: state.challenge30.tryNextMonth } : {}),
    };
  }
  return null;
}

/**
 * Processes queued offline operations when internet returns:
 * 1. Refines complex offline captures with Gemini when online
 * 2. Syncs routines before routineLogs to satisfy Firestore relational exists() rules
 */
export async function flushOfflineQueue(
  uid: string | null,
  email: string,
  displayName: string,
  state: LocalCompanionState
): Promise<{ nextState: LocalCompanionState; refinedCount: number; syncedCount: number }> {
  let updatedReminders = [...state.reminders];
  const remainingQueue: LocalSyncOperation[] = [];
  let refinedCount = 0;
  let syncedCount = 0;

  for (let i = 0; i < updatedReminders.length; i++) {
    const rem = updatedReminders[i];
    if (rem.needsAiRefine && rem.status === 'pending') {
      try {
        const resp = await fetch('/api/parse-capture', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: rem.rawText,
            nowIso: new Date(rem.clientCreatedAtMs).toISOString(),
            localTimeString: new Date(rem.clientCreatedAtMs).toString(),
            timezoneOffsetMinutes: new Date().getTimezoneOffset(),
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            title: string;
            dueAtMs: number;
            dueAtIso: string;
            isVital: boolean;
          };
          updatedReminders[i] = {
            ...rem,
            title: data.title,
            dueAtMs: data.dueAtMs,
            dueAtIso: data.dueAtIso,
            isVital: data.isVital,
            source: 'gemini',
            needsAiRefine: false,
            pendingSync: true,
            clientUpdatedAtMs: Date.now(),
          };
          refinedCount++;
        }
      } catch {
        // Still offline or server unavailable; keep needsAiRefine for next retry
      }
    }
  }

  if (!uid) {
    return {
      nextState: {
        ...state,
        reminders: updatedReminders,
      },
      refinedCount,
      syncedCount,
    };
  }

  const orderRank: Record<LocalSyncOperation['collection'], number> = {
    profile: 0,
    routines: 1,
    reminders: 2,
    routineLogs: 3,
    plannerItems: 4,
    plannerEntries: 5,
    chatMessages: 6,
  };
  const orderedOps = [...state.syncQueue].sort(
    (a, b) => orderRank[a.collection] - orderRank[b.collection]
  );

  for (const op of orderedOps) {
    try {
      if (op.collection === 'profile') {
        await upsertUserProfileInCloud(uid, email, displayName, state.preferences);
        syncedCount++;
      } else if (op.collection === 'routines') {
        if (op.action === 'delete') {
          await deleteRoutineInCloud(uid, op.docId);
        } else {
          const routine = state.routines.find((r) => r.id === op.docId);
          if (routine) await upsertRoutineInCloud(uid, { ...routine, ownerId: uid });
        }
        syncedCount++;
      } else if (op.collection === 'reminders') {
        if (op.action === 'delete') {
          await deleteReminderInCloud(uid, op.docId);
        } else {
          const rem = updatedReminders.find((r) => r.id === op.docId);
          if (rem) await upsertReminderInCloud(uid, { ...rem, ownerId: uid });
        }
        syncedCount++;
      } else if (op.collection === 'routineLogs') {
        const log = state.routineLogs.find((l) => l.id === op.docId);
        if (log) {
          const parentRoutine = state.routines.find((r) => r.id === log.routineId);
          await upsertRoutineLogInCloud(uid, { ...log, ownerId: uid }, parentRoutine);
        }
        syncedCount++;
      } else if (op.collection === 'plannerItems') {
        if (op.action === 'delete') {
          await deletePlannerItemInCloud(uid, op.docId);
        } else {
          const payload = findPlannerItemPayload(state, uid, op.docId);
          if (payload) await upsertPlannerItemInCloud(uid, payload);
        }
        syncedCount++;
      } else if (op.collection === 'plannerEntries') {
        if (op.action === 'delete') {
          await deletePlannerEntryInCloud(uid, op.docId);
        } else {
          const payload = findPlannerEntryPayload(state, uid, op.docId);
          if (payload) await upsertPlannerEntryInCloud(uid, payload);
        }
        syncedCount++;
      } else if (op.collection === 'chatMessages') {
        if (op.action === 'delete') {
          await deleteChatMessageInCloud(uid, op.docId);
        } else {
          const msg = state.chatMessages.find((m) => m.id === op.docId);
          if (msg) await upsertChatMessageInCloud(uid, { ...msg, ownerId: uid });
        }
        syncedCount++;
      }
    } catch {
      remainingQueue.push(op);
    }
  }

  const allDone = remainingQueue.length === 0;
  if (allDone) {
    updatedReminders = updatedReminders.map((r) => ({ ...r, pendingSync: false, ownerId: uid }));
  }

  return {
    nextState: {
      ...state,
      reminders: updatedReminders,
      routines: state.routines.map((r) => ({ ...r, pendingSync: !allDone && r.pendingSync, ownerId: uid })),
      routineLogs: state.routineLogs.map((l) => ({ ...l, pendingSync: !allDone && l.pendingSync, ownerId: uid })),
      quickWins: state.quickWins.map((i) => ({ ...i, pendingSync: !allDone && i.pendingSync, ownerId: uid })),
      monthGoals: state.monthGoals.map((i) => ({ ...i, pendingSync: !allDone && i.pendingSync, ownerId: uid })),
      weekGoals: state.weekGoals.map((i) => ({ ...i, pendingSync: !allDone && i.pendingSync, ownerId: uid })),
      brainDumpItems: state.brainDumpItems.map((i) => ({ ...i, pendingSync: !allDone && i.pendingSync, ownerId: uid })),
      chatMessages: state.chatMessages.map((m) => ({ ...m, pendingSync: !allDone && m.pendingSync, ownerId: uid })),
      challenge30: state.challenge30
        ? { ...state.challenge30, pendingSync: !allDone && state.challenge30.pendingSync, ownerId: uid }
        : null,
      preferences: { ...state.preferences, pendingSync: false },
      syncQueue: remainingQueue,
    },
    refinedCount,
    syncedCount,
  };
}
