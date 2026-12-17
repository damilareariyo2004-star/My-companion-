export type ReminderStatus = 'pending' | 'done' | 'missed';
export type ParserSource = 'rule' | 'gemini' | 'manual';

export type ItemScope = 'today' | 'week' | 'month';
export type TodayMode = 'anytime' | 'before_time';
export type ItemType = 'one_off' | 'repeating' | 'counted' | 'plan_ahead';
export type ReminderMode = 'once' | 'daily_until_done' | 'keep_nudging';
export type RecurrenceCycle = 'none' | 'daily' | 'weekly' | 'monthly';
export type TriggerMode = 'exact' | 'advance';

export type MoodLevel = 'very_happy' | 'happy' | 'okay' | 'low' | 'sad';

export type TodaySubView = 'day' | 'week' | 'month' | 'brain-dump';

export type BrainDumpCategory =
  | 'unsorted'
  | 'top_priority'
  | 'contact'
  | 'schedule'
  | 'learn'
  | 'create'
  | 'top3'
  | 'quick'
  | 'self_care';

export interface QuickWinItem {
  id: string;
  ownerId: string;
  dateKey: string; // YYYY-MM-DD
  title: string;
  done: boolean;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface MonthGoalItem {
  id: string;
  ownerId: string;
  monthKey: string; // YYYY-MM
  title: string;
  done: boolean;
  emoji?: string;
  progress?: number; // 0 to 100
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface WeekGoalItem {
  id: string;
  ownerId: string;
  weekKey: string; // Monday YYYY-MM-DD
  title: string;
  done: boolean;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface BrainDumpItem {
  id: string;
  ownerId: string;
  weekKey: string; // Monday YYYY-MM-DD
  category: BrainDumpCategory;
  title: string;
  done: boolean;
  isPriority?: boolean;
  snoozedUntilMs?: number;
  linkedReminderId?: string;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface Challenge30State {
  id: string;
  ownerId: string;
  habitTitle: string;
  whyItMatters: string;
  startDateKey: string; // YYYY-MM-DD
  completedDateKeys: string[]; // Up to 30 YYYY-MM-DD strings
  completedChallenge?: 'yes' | 'mostly' | null;
  tryNextMonth?: 'yes' | 'new' | null;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface ReminderItem {
  id: string;
  ownerId: string;
  rawText: string;
  title: string;
  dueAtMs: number;
  dueAtIso: string;
  status: ReminderStatus;
  source: ParserSource;
  isVital: boolean;
  scope?: ItemScope;
  todayMode?: TodayMode;
  repeatFrequencyMinutes?: number;
  itemType?: ItemType;
  targetCount?: number;
  currentCount?: number;
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode?: ReminderMode;
  recurrence?: RecurrenceCycle;
  dueWindowEndMs?: number;
  notes?: string;
  isBrainDumpTop3?: boolean;
  lastResetPeriodKey?: string;
  snoozeCount?: number;
  snoozedUntilMs?: number;
  color?: string;
  triggerAtMs?: number;
  deadlineAtMs?: number;
  triggerMode?: TriggerMode;
  notified?: boolean;
  pendingSync?: boolean;
  needsAiRefine?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export interface RoutineItem {
  id: string;
  ownerId: string;
  title: string;
  timeOfDay: string; // HH:MM 24h
  repeatIntervalMinutes: number;
  defaultSnoozeMinutes?: number;
  color?: string;
  active: boolean;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export type RoutineLogStatus = 'done' | 'missed' | 'pending' | 'snoozed' | 'skipped';

export interface RoutineLogItem {
  id: string;
  ownerId: string;
  routineId: string;
  routineTitle: string;
  dateKey: string; // YYYY-MM-DD
  scheduledTime: string; // HH:MM
  status: RoutineLogStatus;
  attempts: number;
  respondedAtMs: number;
  snoozeCount?: number;
  snoozedUntilMs?: number;
  caughtUp?: boolean;
  pendingSync?: boolean;
  clientCreatedAtMs: number;
  clientUpdatedAtMs: number;
}

export type DotVoiceGender = 'female' | 'male';
export type DotTone = 'gentle' | 'focused' | 'direct';
export type CaptureIntent = 'capture' | 'chat';

export type ClassificationKind =
  | 'task'
  | 'scheduled_activity'
  | 'reminder'
  | 'routine'
  | 'project'
  | 'idea'
  | 'personal_note'
  | 'important_info';

export interface DotChatMessage {
  id: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  imageSummary?: string;
  localImageDataUrl?: string; // Stored only locally for UI thumbnail preview; never uploaded to Firestore
  actionSummary?: string;
  proposedActions?: DotCandidateItem[]; // Local interactive draft proposals in Ask Dot before confirming
  actionsCommitted?: boolean;
  isError?: boolean; // Transient local UI retry indicator; never synced to Firestore
  retryText?: string; // Transient prompt to resend if user taps retry
  pendingSync?: boolean;
  clientCreatedAtMs: number;
}

export interface UserPreferences {
  morningBriefingTime: string; // HH:MM default 06:00
  morningBriefingEnabled?: boolean;
  pushEnabled: boolean;
  lastBriefingDateKey: string;
  snoozeUsageCounts?: Record<string, number>;
  soundEnabled?: boolean;
  soundVolume?: number; // 0 to 1
  vibrationEnabled?: boolean;
  sundayRestEnabled?: boolean;
  planTomorrowEnabled?: boolean;
  planTomorrowTime?: string; // HH:MM default 21:00
  sundayResetReminderEnabled?: boolean;
  monthGoalsReminderEnabled?: boolean;
  alarmStyleEnabled?: boolean;
  aiAllowGratitude?: boolean;
  preferredName?: string;
  pronouns?: string;
  dailyFocus?: string;
  dotVoiceGender?: DotVoiceGender;
  dotTone?: DotTone;
  dotVoiceMuted?: boolean;
  onboardingCompleted?: boolean;
  lastPlanTomorrowDateKey?: string;
  lastSundayResetDateKey?: string;
  lastMonthGoalsDateKey?: string;
  pendingSync?: boolean;
}

export interface ParsedCaptureResult {
  title: string;
  dueAtMs: number;
  dueAtIso: string;
  confidence: 'high' | 'low';
  source: ParserSource;
  isVital: boolean;
  matchedPhrase: string;
  scope?: ItemScope;
  todayMode?: TodayMode;
  repeatFrequencyMinutes?: number;
  itemType?: ItemType;
  targetCount?: number;
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode?: ReminderMode;
  recurrence?: RecurrenceCycle;
  notes?: string;
  triggerAtMs?: number;
  deadlineAtMs?: number;
  triggerMode?: TriggerMode;
  hasExplicitScopeOrTime?: boolean;
}

export type DotDestination = 'today' | 'week' | 'month' | 'routines' | 'brain_dump';

export interface DotCandidateItem {
  tempId: string;
  destination: DotDestination;
  classification?: ClassificationKind;
  brainDumpCategory?: BrainDumpCategory;
  title: string;
  todayMode?: TodayMode;
  repeatFrequencyMinutes?: number;
  routineTimeOfDay?: string; // HH:MM for destination === 'routines'
  routineIntervalMinutes?: number;
  itemType: ItemType;
  targetCount?: number;
  recurrence: RecurrenceCycle;
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode: ReminderMode;
  dueAtMs: number;
  dueAtIso: string;
  hasExplicitDateTime?: boolean;
  needsTimeClarification?: boolean;
  anytimeAccepted?: boolean;
  triggerAtMs?: number;
  deadlineAtMs?: number;
  triggerMode?: TriggerMode;
  isVital: boolean;
  notes?: string;
  explanation?: string;
  uncertainReason?: string;
  selected: boolean;
}

export interface CleanedDictationResult {
  rawText: string;
  cleanedText: string;
  hadCorrections: boolean;
  clarificationQuestion?: string;
  suggestedOptions?: string[];
}

export interface DotClarificationPrompt {
  question: string;
  suggestedTitle: string;
  suggestedDestination: DotDestination;
  suggestedBrainDumpCategory?: BrainDumpCategory;
}

export interface DotDraftState {
  rawTranscript: string;
  cleanedTranscript: string;
  dotNote: string;
  clarificationQuestion?: string;
  suggestedOptions?: string[];
  yesNoClarification?: DotClarificationPrompt;
  items: DotCandidateItem[];
  source: 'gemini' | 'rule';
  targetContext?: 'home' | 'brain_dump';
}

export interface NextReminderPreviewItem {
  id: string;
  title: string;
  subtitle: string;
  category: 'today' | 'week' | 'month' | 'plan_ahead' | 'routine' | 'briefing';
  nextAtMs: number;
  timeLabel: string;
}

export interface DueRoutinePrompt {
  routine: RoutineItem;
  log?: RoutineLogItem;
  attempts: number;
  scheduledMs: number;
  nextPromptMs: number;
  isDueNow: boolean;
}

export type AppTab = 'capture' | 'today' | 'brain-dump' | 'routines' | 'progress' | 'settings';
