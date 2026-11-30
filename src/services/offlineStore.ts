import type {
  BrainDumpItem,
  Challenge30State,
  DotChatMessage,
  MoodLevel,
  MonthGoalItem,
  QuickWinItem,
  ReminderItem,
  RoutineItem,
  RoutineLogItem,
  UserPreferences,
  WeekGoalItem,
} from '../types/companion';

const STORAGE_KEY = 'companion_local_state_v2';
const DB_NAME = 'companion_offline_db';
const DB_VERSION = 3;
const STORE_NAME = 'app_state';
const AUDIO_CHUNKS_STORE = 'audio_draft_chunks';
const STATE_RECORD_KEY = 'singleton_v2';
const DEVICE_ID_KEY = 'companion_device_id';
const TOUR_SEEN_KEY = 'companion_welcome_tour_seen_v1';

export interface LocalSyncOperation {
  id: string;
  collection:
    | 'reminders'
    | 'routines'
    | 'routineLogs'
    | 'profile'
    | 'plannerItems'
    | 'plannerEntries'
    | 'chatMessages';
  action: 'upsert' | 'delete';
  docId: string;
  needsAiRefine?: boolean;
  createdAtMs: number;
}

export interface LocalCompanionState {
  reminders: ReminderItem[];
  routines: RoutineItem[];
  routineLogs: RoutineLogItem[];
  dailyMoods: Record<string, MoodLevel>;
  quickWins: QuickWinItem[];
  monthGoals: MonthGoalItem[];
  weekReflections: Record<string, string>;
  weekWords: Record<string, string>;
  weekResetChecks: Record<string, string[]>;
  monthReviews: Record<string, string>;
  weekGoals: WeekGoalItem[];
  brainDumpItems: BrainDumpItem[];
  challenge30: Challenge30State | null;
  chatMessages: DotChatMessage[];
  preferences: UserPreferences;
  syncQueue: LocalSyncOperation[];
  seeded: boolean;
}

export function createSafeId(prefix: string = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
    const fresh = createSafeId('dev');
    localStorage.setItem(DEVICE_ID_KEY, fresh);
    return fresh;
  } catch {
    return 'dev_local_companion_01';
  }
}

export function hasSeenWelcomeTour(): boolean {
  try {
    return localStorage.getItem(TOUR_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomeTourSeen(): void {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    // Ignore storage error
  }
}

export function resetWelcomeTourSeen(): void {
  try {
    localStorage.removeItem(TOUR_SEEN_KEY);
  } catch {
    // Ignore storage error
  }
}

export function buildEmptyState(): LocalCompanionState {
  return {
    reminders: [],
    routines: [],
    routineLogs: [],
    dailyMoods: {},
    quickWins: [],
    monthGoals: [],
    weekReflections: {},
    weekWords: {},
    weekResetChecks: {},
    monthReviews: {},
    weekGoals: [],
    brainDumpItems: [],
    challenge30: null,
    chatMessages: [],
    preferences: {
      morningBriefingTime: '06:00',
      morningBriefingEnabled: true,
      pushEnabled: false,
      lastBriefingDateKey: '',
      pendingSync: false,
      snoozeUsageCounts: {},
      soundEnabled: true,
      soundVolume: 0.7,
      vibrationEnabled: true,
      sundayRestEnabled: true,
      planTomorrowEnabled: true,
      planTomorrowTime: '21:00',
      sundayResetReminderEnabled: true,
      monthGoalsReminderEnabled: true,
      alarmStyleEnabled: true,
      aiAllowGratitude: false,
      preferredName: '',
      pronouns: '',
      dailyFocus: '',
      dotVoiceGender: 'female',
      dotTone: 'gentle',
      dotVoiceMuted: false,
      onboardingCompleted: false,
      lastPlanTomorrowDateKey: '',
      lastSundayResetDateKey: '',
      lastMonthGoalsDateKey: '',
    },
    syncQueue: [],
    seeded: false,
  };
}

export function normalizeLoadedState(raw: Partial<LocalCompanionState>): LocalCompanionState {
  const empty = buildEmptyState();
  const defaults = empty.preferences;
  return {
    reminders: Array.isArray(raw.reminders) ? raw.reminders : [],
    routines: Array.isArray(raw.routines) ? raw.routines : [],
    routineLogs: Array.isArray(raw.routineLogs) ? raw.routineLogs : [],
    dailyMoods: raw.dailyMoods && typeof raw.dailyMoods === 'object' ? raw.dailyMoods : {},
    quickWins: Array.isArray(raw.quickWins) ? raw.quickWins : [],
    monthGoals: Array.isArray(raw.monthGoals) ? raw.monthGoals : [],
    weekReflections:
      raw.weekReflections && typeof raw.weekReflections === 'object' ? raw.weekReflections : {},
    weekWords:
      raw.weekWords && typeof raw.weekWords === 'object' ? raw.weekWords : {},
    weekResetChecks:
      raw.weekResetChecks && typeof raw.weekResetChecks === 'object' ? raw.weekResetChecks : {},
    monthReviews:
      raw.monthReviews && typeof raw.monthReviews === 'object' ? raw.monthReviews : {},
    weekGoals: Array.isArray(raw.weekGoals) ? raw.weekGoals : [],
    brainDumpItems: Array.isArray(raw.brainDumpItems) ? raw.brainDumpItems : [],
    challenge30: raw.challenge30 && typeof raw.challenge30 === 'object' ? raw.challenge30 : null,
    chatMessages: Array.isArray(raw.chatMessages) ? raw.chatMessages : [],
    syncQueue: Array.isArray(raw.syncQueue) ? raw.syncQueue : [],
    seeded: Boolean(raw.seeded),
    preferences: {
      ...defaults,
      ...(raw.preferences || {}),
      morningBriefingEnabled: raw.preferences?.morningBriefingEnabled ?? true,
      soundEnabled: raw.preferences?.soundEnabled ?? true,
      soundVolume:
        typeof raw.preferences?.soundVolume === 'number' ? raw.preferences.soundVolume : 0.7,
      vibrationEnabled: raw.preferences?.vibrationEnabled ?? true,
      sundayRestEnabled: raw.preferences?.sundayRestEnabled ?? true,
      planTomorrowEnabled: raw.preferences?.planTomorrowEnabled ?? true,
      planTomorrowTime:
        typeof raw.preferences?.planTomorrowTime === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.preferences.planTomorrowTime)
          ? raw.preferences.planTomorrowTime
          : '21:00',
      sundayResetReminderEnabled: raw.preferences?.sundayResetReminderEnabled ?? true,
      monthGoalsReminderEnabled: raw.preferences?.monthGoalsReminderEnabled ?? true,
      alarmStyleEnabled: raw.preferences?.alarmStyleEnabled ?? true,
      aiAllowGratitude: Boolean(raw.preferences?.aiAllowGratitude ?? false),
      preferredName:
        typeof raw.preferences?.preferredName === 'string'
          ? raw.preferences.preferredName.slice(0, 80)
          : '',
      pronouns:
        typeof raw.preferences?.pronouns === 'string'
          ? raw.preferences.pronouns.slice(0, 40)
          : '',
      dailyFocus:
        typeof raw.preferences?.dailyFocus === 'string'
          ? raw.preferences.dailyFocus.slice(0, 300)
          : '',
      dotVoiceGender: raw.preferences?.dotVoiceGender === 'male' ? 'male' : 'female',
      dotTone:
        raw.preferences?.dotTone === 'focused' || raw.preferences?.dotTone === 'direct'
          ? raw.preferences.dotTone
          : 'gentle',
      dotVoiceMuted: Boolean(raw.preferences?.dotVoiceMuted ?? false),
      onboardingCompleted: Boolean(raw.preferences?.onboardingCompleted ?? false),
    },
  };
}

export function buildSeedState(): LocalCompanionState {
  return buildEmptyState();
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
        if (!db.objectStoreNames.contains(AUDIO_CHUNKS_STORE)) {
          db.createObjectStore(AUDIO_CHUNKS_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function loadLocalStateSync(): LocalCompanionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalCompanionState;
      if (parsed && Array.isArray(parsed.reminders)) {
        return normalizeLoadedState(parsed);
      }
    }
  } catch {
    // Ignore parse error
  }

  const initial = buildEmptyState();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
  } catch {
    // Ignore storage error
  }
  return initial;
}

export async function loadLocalState(): Promise<LocalCompanionState> {
  const syncFallback = loadLocalStateSync();

  try {
    const db = await openIdb();
    if (db) {
      const fromIdb = await new Promise<LocalCompanionState | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(STATE_RECORD_KEY);
        req.onsuccess = () => resolve((req.result as LocalCompanionState | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
      if (fromIdb && Array.isArray(fromIdb.reminders)) {
        return normalizeLoadedState(fromIdb);
      }
    }
  } catch {
    // Fall back to synchronous storage
  }

  await saveLocalState(syncFallback);
  return syncFallback;
}

export async function saveLocalState(state: LocalCompanionState): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota issues on fallback
  }

  try {
    const db = await openIdb();
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(state, STATE_RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // Ignore IDB errors
  }
}

export async function saveAudioDraftChunk(
  sessionId: string,
  chunkIndex: number,
  blob: Blob
): Promise<void> {
  try {
    const db = await openIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(AUDIO_CHUNKS_STORE, 'readwrite');
      const store = tx.objectStore(AUDIO_CHUNKS_STORE);
      const key = `${sessionId}::${String(chunkIndex).padStart(6, '0')}`;
      store.put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  }
}

export async function loadAudioDraftChunks(sessionId: string): Promise<Blob[]> {
  try {
    const db = await openIdb();
    if (!db) return [];
    return await new Promise<Blob[]>((resolve) => {
      const tx = db.transaction(AUDIO_CHUNKS_STORE, 'readonly');
      const store = tx.objectStore(AUDIO_CHUNKS_STORE);
      const prefix = `${sessionId}::`;
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const chunks: Blob[] = [];
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (cursor.value instanceof Blob) {
            chunks.push(cursor.value);
          }
          cursor.continue();
        } else {
          resolve(chunks);
        }
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function clearAudioDraftChunks(sessionId: string): Promise<void> {
  try {
    const db = await openIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(AUDIO_CHUNKS_STORE, 'readwrite');
      const store = tx.objectStore(AUDIO_CHUNKS_STORE);
      const prefix = `${sessionId}::`;
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      store.delete(range);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  }
}

