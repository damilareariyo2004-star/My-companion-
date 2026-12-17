import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type * as webpush from 'web-push';
import { FirestoreRest, readServiceAccount } from './firestoreRest.js';

export interface ScheduledReminderPayload {
  id: string;
  title: string;
  dueAtMs: number;
  triggerAtMs?: number;
  deadlineAtMs?: number;
  triggerMode?: 'exact' | 'advance' | 'before_deadline' | 'window_summary';
  notified?: boolean;
  snoozedUntilMs?: number;
  status: string;
  isVital: boolean;
  scope?: 'today' | 'week' | 'month';
  todayMode?: 'anytime' | 'before_time';
  repeatFrequencyMinutes?: number;
  itemType?: 'one_off' | 'repeating' | 'counted' | 'plan_ahead';
  leadDaysBefore?: number;
  leadTimesDays?: number[];
  reminderMode?: 'once' | 'daily_until_done' | 'keep_nudging';
  dueWindowEndMs?: number;
  notes?: string;
  isBrainDumpTop3?: boolean;
  clientCreatedAtMs?: number;
}

export interface ScheduledRoutinePayload {
  id: string;
  title: string;
  timeOfDay: string;
  repeatIntervalMinutes: number;
  defaultSnoozeMinutes?: number;
  active: boolean;
  doneToday: boolean;
  lastSnoozedAtMs?: number;
  snoozedUntilMs?: number;
}

export interface DeliveryLedgerEntry {
  sentAtMs?: number;
  attempts: number;
  lastAttemptAtMs: number;
  nextRetryAtMs?: number;
  lastErrorCode?: string;
}

export interface ClientScheduleState {
  ownerKey: string;
  subscription?: webpush.PushSubscription;
  fcmToken?: string;
  notificationPermissionGranted: boolean;
  subscriptionInvalidatedAtMs?: number;
  ianaTimeZone?: string;
  timezoneOffsetMinutes: number;
  morningBriefingEnabled: boolean;
  morningBriefingTime: string;
  planTomorrowEnabled: boolean;
  planTomorrowTime: string;
  sundayResetReminderEnabled: boolean;
  monthGoalsReminderEnabled: boolean;
  alarmStyleEnabled: boolean;
  openWeekDumpCount?: number;
  monthGoalsDone?: number;
  monthGoalsTotal?: number;
  reminders: ScheduledReminderPayload[];
  routines: ScheduledRoutinePayload[];
  deliveryLedger: Record<string, DeliveryLedgerEntry>;
  updatedAtMs: number;
  /** When the app last sent its schedule; used to expire yesterday's "done" flags. */
  scheduleSyncedAtMs?: number;
}

export type PushStorageMode = 'firestore' | 'kv' | 'local_file' | 'ephemeral_tmp' | 'memory';

export interface PushScheduleStoreOptions {
  filePath?: string;
  inMemoryOnly?: boolean;
  firestore?: FirestoreRest;
  kvUrl?: string;
  kvToken?: string;
}

const LEDGER_TTL_MS = 7 * 86_400_000;
const MAX_LEDGER_ENTRIES = 500;
const KV_OWNERS_SET_KEY = 'companion:push:owners:v1';
const KV_OWNER_PREFIX = 'companion:push:owner:v1:';
const KV_LEDGER_PREFIX = 'companion:push:ledger:v1:';
const KV_CLAIM_PREFIX = 'companion:push:claim:v1:';
const FS_OWNERS = 'pushSchedules';
const FS_LEDGERS = 'pushLedgers';
const FS_CLAIMS = 'pushClaims';

const docId = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const claimId = (ownerKey: string, key: string) => docId(`${ownerKey}|${key}`);
const withoutLedger = (state: ClientScheduleState) => JSON.stringify({ ...state, deliveryLedger: {} });

function normalizeOwnerState(raw: Partial<ClientScheduleState> & { ownerKey: string }): ClientScheduleState {
  const deliveryLedger: Record<string, DeliveryLedgerEntry> = {};
  if (raw.deliveryLedger && typeof raw.deliveryLedger === 'object') {
    for (const [k, v] of Object.entries(raw.deliveryLedger)) {
      if (v && typeof v === 'object') {
        deliveryLedger[k] = {
          sentAtMs: typeof v.sentAtMs === 'number' ? v.sentAtMs : undefined,
          attempts: typeof v.attempts === 'number' ? v.attempts : 0,
          lastAttemptAtMs: typeof v.lastAttemptAtMs === 'number' ? v.lastAttemptAtMs : 0,
          nextRetryAtMs: typeof v.nextRetryAtMs === 'number' ? v.nextRetryAtMs : undefined,
          lastErrorCode: typeof v.lastErrorCode === 'string' ? v.lastErrorCode : undefined,
        };
      }
    }
  }

  return {
    ownerKey: raw.ownerKey,
    subscription: raw.subscription,
    fcmToken: typeof raw.fcmToken === 'string' && raw.fcmToken.trim() ? raw.fcmToken.trim() : undefined,
    notificationPermissionGranted: raw.notificationPermissionGranted !== false,
    subscriptionInvalidatedAtMs:
      typeof raw.subscriptionInvalidatedAtMs === 'number' ? raw.subscriptionInvalidatedAtMs : undefined,
    ianaTimeZone: typeof raw.ianaTimeZone === 'string' && raw.ianaTimeZone.trim() ? raw.ianaTimeZone.trim() : undefined,
    timezoneOffsetMinutes:
      typeof raw.timezoneOffsetMinutes === 'number' && Number.isFinite(raw.timezoneOffsetMinutes)
        ? raw.timezoneOffsetMinutes
        : 0,
    morningBriefingEnabled: raw.morningBriefingEnabled !== false,
    morningBriefingTime:
      typeof raw.morningBriefingTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.morningBriefingTime)
        ? raw.morningBriefingTime
        : '06:00',
    planTomorrowEnabled: raw.planTomorrowEnabled !== false,
    planTomorrowTime:
      typeof raw.planTomorrowTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.planTomorrowTime)
        ? raw.planTomorrowTime
        : '21:00',
    sundayResetReminderEnabled: raw.sundayResetReminderEnabled !== false,
    monthGoalsReminderEnabled: raw.monthGoalsReminderEnabled !== false,
    alarmStyleEnabled: raw.alarmStyleEnabled !== false,
    openWeekDumpCount: Math.max(0, Math.round(Number(raw.openWeekDumpCount ?? 0) || 0)),
    monthGoalsDone: Math.max(0, Math.round(Number(raw.monthGoalsDone ?? 0) || 0)),
    monthGoalsTotal: Math.max(0, Math.round(Number(raw.monthGoalsTotal ?? 0) || 0)),
    reminders: Array.isArray(raw.reminders) ? raw.reminders.slice(0, 100) : [],
    routines: Array.isArray(raw.routines) ? raw.routines.slice(0, 50) : [],
    deliveryLedger,
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
    scheduleSyncedAtMs: typeof raw.scheduleSyncedAtMs === 'number' ? raw.scheduleSyncedAtMs : undefined,
  };
}

export function pruneDeliveryLedger(
  ledger: Record<string, DeliveryLedgerEntry>,
  nowMs: number
): Record<string, DeliveryLedgerEntry> {
  const entries = Object.entries(ledger).filter(([, entry]) => {
    const refTime = entry.sentAtMs ?? entry.lastAttemptAtMs ?? 0;
    return refTime > 0 && nowMs - refTime <= LEDGER_TTL_MS;
  });
  entries.sort((a, b) => {
    const aTime = a[1].sentAtMs ?? a[1].lastAttemptAtMs ?? 0;
    const bTime = b[1].sentAtMs ?? b[1].lastAttemptAtMs ?? 0;
    return bTime - aTime;
  });
  return Object.fromEntries(entries.slice(0, MAX_LEDGER_ENTRIES));
}

export function createDefaultOwnerState(ownerKey: string): ClientScheduleState {
  return normalizeOwnerState({ ownerKey });
}

export class PushScheduleStore {
  private readonly cache = new Map<string, ClientScheduleState>();
  private readonly storageMode: PushStorageMode;
  private readonly filePath: string | null;
  private readonly kvUrl: string | null;
  private readonly kvToken: string | null;
  private loadedFromDisk = false;
  private readonly firestore: FirestoreRest | null = null;

  constructor(options?: PushScheduleStoreOptions) {
    const envKvUrl = (options?.kvUrl ?? process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL ?? '').trim();
    const envKvToken = (
      options?.kvToken ??
      process.env.KV_REST_API_TOKEN ??
      process.env.UPSTASH_REDIS_REST_TOKEN ??
      ''
    ).trim();

    if (options?.inMemoryOnly) {
      this.storageMode = 'memory';
      this.filePath = null;
      this.kvUrl = null;
      this.kvToken = null;
      return;
    }

    // Explicit file or KV options (tests, local tools) take priority over server credentials.
    const serviceAccount = options?.filePath || options?.kvUrl || options?.inMemoryOnly ? null : readServiceAccount();
    if (options?.firestore || serviceAccount) {
      this.storageMode = 'firestore';
      this.firestore = options?.firestore ?? new FirestoreRest(serviceAccount!);
      this.filePath = null;
      this.kvUrl = null;
      this.kvToken = null;
      return;
    }

    if (envKvUrl && envKvToken) {
      this.storageMode = 'kv';
      this.kvUrl = envKvUrl.replace(/\/+$/, '');
      this.kvToken = envKvToken;
      this.filePath = null;
      return;
    }

    this.kvUrl = null;
    this.kvToken = null;
    if (options?.filePath) {
      this.storageMode = 'local_file';
      this.filePath = options.filePath;
    } else if (process.env.VERCEL === '1') {
      this.storageMode = 'ephemeral_tmp';
      this.filePath = path.join('/tmp', 'companion-push-store.json');
    } else {
      this.storageMode = 'local_file';
      this.filePath = path.resolve(process.cwd(), '.data', 'companion-push-store.json');
    }
  }

  getStorageInfo(): { storageMode: PushStorageMode; persistentCloudStore: boolean } {
    return {
      storageMode: this.storageMode,
      persistentCloudStore: this.storageMode === 'kv' || this.storageMode === 'firestore',
    };
  }

  // Errors are thrown, never swallowed: an unreadable record must not be replaced by an empty one.
  private async kvCommand<T = unknown>(parts: string[]): Promise<T | null> {
    if (!this.kvUrl || !this.kvToken) return null;
    const resp = await fetch(this.kvUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.kvToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(parts),
    });
    if (!resp.ok) throw new Error(`KV ${parts[0]} failed (${resp.status})`);
    const parsed = (await resp.json()) as { result?: T; error?: string };
    if (parsed.error) throw new Error(`KV ${parts[0]} failed`);
    return parsed.result ?? null;
  }

  private loadDiskIfNeeded(): void {
    if (this.loadedFromDisk || !this.filePath) return;
    this.loadedFromDisk = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as Record<string, Partial<ClientScheduleState>>;
      for (const [ownerKey, state] of Object.entries(parsed)) {
        if (state && typeof state === 'object') {
          this.cache.set(ownerKey, normalizeOwnerState({ ...state, ownerKey }));
        }
      }
    } catch {
      // Ignore corrupt disk snapshot and rebuild cleanly
    }
  }

  private persistDisk(): void {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const serializable: Record<string, ClientScheduleState> = {};
      for (const [k, v] of this.cache.entries()) {
        serializable[k] = v;
      }
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(serializable, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore disk write failure in read-only environments
    }
  }

  private hydrate(ownerKey: string, rawState: string, rawLedger?: string | null): ClientScheduleState {
    const parsed = JSON.parse(rawState) as Partial<ClientScheduleState>;
    const ledger = rawLedger ? (JSON.parse(rawLedger) as ClientScheduleState['deliveryLedger']) : parsed.deliveryLedger;
    return normalizeOwnerState({ ...parsed, deliveryLedger: ledger, ownerKey });
  }

  async getOwner(ownerKey: string): Promise<ClientScheduleState | null> {
    if (this.firestore) {
      const [owner, ledger] = await Promise.all([
        this.firestore.get(FS_OWNERS, docId(ownerKey)),
        this.firestore.get(FS_LEDGERS, docId(ownerKey)),
      ]);
      if (!owner) return null;
      return this.hydrate(ownerKey, String(owner.data.json), ledger ? String(ledger.data.json) : null);
    }

    if (this.storageMode === 'kv') {
      const [raw, ledger] = await Promise.all([
        this.kvCommand<string>(['GET', `${KV_OWNER_PREFIX}${ownerKey}`]),
        this.kvCommand<string>(['GET', `${KV_LEDGER_PREFIX}${ownerKey}`]),
      ]);
      return raw ? this.hydrate(ownerKey, raw, ledger) : null;
    }

    this.loadDiskIfNeeded();
    return this.cache.get(ownerKey) ?? null;
  }

  /** Saves the schedule and subscription. The delivery ledger is written only by the dispatcher. */
  async saveOwner(state: ClientScheduleState, referenceNowMs: number = Date.now()): Promise<void> {
    const cleaned: ClientScheduleState = {
      ...state,
      deliveryLedger: pruneDeliveryLedger(state.deliveryLedger, referenceNowMs),
      updatedAtMs: referenceNowMs,
    };

    if (this.firestore) {
      await this.firestore.set(FS_OWNERS, docId(cleaned.ownerKey), {
        ownerKey: cleaned.ownerKey,
        json: withoutLedger(cleaned),
        updatedAtMs: referenceNowMs,
      });
      return;
    }

    if (this.storageMode === 'kv') {
      await this.kvCommand(['SET', `${KV_OWNER_PREFIX}${cleaned.ownerKey}`, withoutLedger(cleaned)]);
      await this.kvCommand(['SADD', KV_OWNERS_SET_KEY, cleaned.ownerKey]);
      return;
    }

    this.loadDiskIfNeeded();
    this.cache.set(cleaned.ownerKey, cleaned);
    this.persistDisk();
  }

  async saveDeliveryLedger(state: ClientScheduleState, referenceNowMs: number = Date.now()): Promise<void> {
    const ledger = pruneDeliveryLedger(state.deliveryLedger, referenceNowMs);

    if (this.firestore) {
      await this.firestore.set(FS_LEDGERS, docId(state.ownerKey), {
        ownerKey: state.ownerKey,
        json: JSON.stringify(ledger),
      });
      // Drop claim records that are too old to matter.
      for (const key of Object.keys(state.deliveryLedger).filter((k) => !ledger[k])) {
        await this.firestore.remove(FS_CLAIMS, claimId(state.ownerKey, key));
      }
      return;
    }

    if (this.storageMode === 'kv') {
      await this.kvCommand(['SET', `${KV_LEDGER_PREFIX}${state.ownerKey}`, JSON.stringify(ledger)]);
      return;
    }

    await this.saveOwner({ ...state, deliveryLedger: ledger }, referenceNowMs);
  }

  /**
   * Atomically reserves one notification so overlapping or replayed scheduler calls
   * cannot send it twice. Local stores run in one process and rely on the ledger.
   */
  async claimDelivery(ownerKey: string, key: string, nowMs: number): Promise<boolean> {
    const lockedUntilMs = nowMs + 2 * 60_000;
    if (this.firestore) {
      const id = claimId(ownerKey, key);
      if (await this.firestore.setIf(FS_CLAIMS, id, { lockedUntilMs })) return true;
      const existing = await this.firestore.get(FS_CLAIMS, id);
      if (!existing || Number(existing.data.lockedUntilMs) > nowMs) return false;
      return this.firestore.setIf(FS_CLAIMS, id, { lockedUntilMs }, existing.updateTime);
    }
    if (this.storageMode === 'kv') {
      const ok = await this.kvCommand<string>(['SET', `${KV_CLAIM_PREFIX}${claimId(ownerKey, key)}`, '1', 'NX', 'EX', '120']);
      return ok === 'OK';
    }
    return true;
  }

  /** Keeps a claim locked until `lockedUntilMs` (long after success, briefly before a retry). */
  async settleDelivery(ownerKey: string, key: string, lockedUntilMs: number, nowMs: number): Promise<void> {
    if (this.firestore) {
      await this.firestore.set(FS_CLAIMS, claimId(ownerKey, key), { lockedUntilMs });
    } else if (this.storageMode === 'kv') {
      const seconds = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000));
      await this.kvCommand(['SET', `${KV_CLAIM_PREFIX}${claimId(ownerKey, key)}`, '1', 'EX', String(seconds)]);
    }
  }

  async listOwners(): Promise<ClientScheduleState[]> {
    if (this.firestore) {
      const [owners, ledgers] = await Promise.all([this.firestore.list(FS_OWNERS), this.firestore.list(FS_LEDGERS)]);
      const byOwner = new Map(ledgers.map((l) => [String(l.data.ownerKey), String(l.data.json)]));
      return owners.map((o) =>
        this.hydrate(String(o.data.ownerKey), String(o.data.json), byOwner.get(String(o.data.ownerKey)))
      );
    }

    if (this.storageMode === 'kv') {
      const ownerKeys = (await this.kvCommand<string[]>(['SMEMBERS', KV_OWNERS_SET_KEY])) ?? [];
      const loaded = await Promise.all(ownerKeys.slice(0, 500).map((key) => this.getOwner(key)));
      return loaded.filter((item): item is ClientScheduleState => item !== null);
    }

    this.loadDiskIfNeeded();
    return Array.from(this.cache.values());
  }

  async removeSubscription(ownerKey: string, referenceNowMs: number = Date.now()): Promise<void> {
    const existing = await this.getOwner(ownerKey);
    if (!existing) return;
    existing.subscription = undefined;
    existing.fcmToken = undefined;
    existing.subscriptionInvalidatedAtMs = referenceNowMs;
    await this.saveOwner(existing, referenceNowMs);
  }
}
