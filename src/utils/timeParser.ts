export interface TimeZoneOptions {
  timezoneOffsetMinutes?: number;
  ianaTimeZone?: string;
}

export interface DeterministicTimeResult {
  dueAtMs: number | null;
  matchedPhrases: string[];
  relativeMinutes: number | null;
  hasDeadlineCue: boolean;
  confidence: 'high' | 'low';
  explicitDayOnly: boolean;
}

export const SHARED_NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  'forty-five': 45,
  fifty: 50,
  sixty: 60,
};

export const SHARED_NUMBER_WORD_PATTERN =
  '\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|fifty|sixty';

export function parseTimeQuantity(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(clean)) {
    const val = parseFloat(clean);
    return Number.isFinite(val) ? val : null;
  }
  return SHARED_NUMBER_WORDS[clean] ?? null;
}

function normalizeUnit(rawUnit: string, qty: number): string {
  const lower = rawUnit.toLowerCase();
  if (lower.startsWith('h')) return qty === 1 ? 'hour' : 'hours';
  if (lower.startsWith('d')) return qty === 1 ? 'day' : 'days';
  return qty === 1 ? 'minute' : 'minutes';
}

/**
 * Repairs common speech-to-text recognition errors around relative times and reminder durations
 * before showing "Grow AI's version" or running deterministic time parsing.
 * Example: "set a reminder for three minute tired ahead" -> "set a reminder in 3 minutes".
 */
export function repairSpeechTimeArtifacts(rawText: string): { text: string; changed: boolean } {
  const original = rawText.trim();
  if (!original) return { text: '', changed: false };

  let working = original;

  // Normalize spoken "half an hour ahead / tired ahead / from now"
  working = working.replace(
    /(?:\bfor\s+)?\bhalf\s+(?:an?\s+)?hour\s+(?:(?:tired|tried|tied|time|the)\s+)?(?:ahead|a\s+head|from\s+now|later)\b/gi,
    'in half an hour'
  );

  // Repair "<qty> <unit> [tired|tried|tied|time|the|to|and] ahead" -> "in <qty> <unit>"
  working = working.replace(
    new RegExp(
      `(?:\\bfor\\s+)?\\b(${SHARED_NUMBER_WORD_PATTERN})\\s+(minutes?|mins?|hours?|hrs?|days?)\\s+(?:tired|tried|tied|time|the|to|and)\\s+(?:a\\s+)?ahead\\b`,
      'gi'
    ),
    (full, numTok: string, unit: string) => {
      const qty = parseTimeQuantity(numTok);
      if (qty === null || qty <= 0) return full;
      return `in ${qty} ${normalizeUnit(unit, qty)}`;
    }
  );

  // Repair "[for] <qty> <unit> ahead / a head / from now / later" -> "in <qty> <unit>"
  working = working.replace(
    new RegExp(
      `(?:\\bfor\\s+)?\\b(${SHARED_NUMBER_WORD_PATTERN})\\s+(minutes?|mins?|hours?|hrs?|days?)\\s+(?:ahead|a\\s+head|from\\s+now|later)\\b`,
      'gi'
    ),
    (full, numTok: string, unit: string) => {
      const qty = parseTimeQuantity(numTok);
      if (qty === null || qty <= 0) return full;
      return `in ${qty} ${normalizeUnit(unit, qty)}`;
    }
  );

  // Collapse duplicate prepositions created by repairs, e.g. "for in 3 minutes", "in in 3 minutes", "to in 3 minutes"
  working = working
    .replace(/\b(?:for|to)\s+in\s+(\d+(?:\.\d+)?\s+(?:minutes?|hours?|days?)|half\s+an\s+hour)\b/gi, 'in $1')
    .replace(/\bin\s+in\s+/gi, 'in ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    text: working,
    changed: working.toLowerCase() !== original.toLowerCase(),
  };
}

export function hasExplicitReminderIntent(text: string): boolean {
  return /\b(?:remind\s+me|set\s+(?:a\s+)?reminder|reminder\b|don'?t\s+forget)\b/i.test(text);
}

interface WallClockParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  dayOfWeek: number; // 0-6
}

const WEEKDAY_SHORT_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function hasRemoteTzOptions(tz?: TimeZoneOptions): boolean {
  if (!tz) return false;
  if (typeof tz.ianaTimeZone === 'string' && tz.ianaTimeZone.trim().length > 0) return true;
  return typeof tz.timezoneOffsetMinutes === 'number' && Number.isFinite(tz.timezoneOffsetMinutes);
}

function getWallParts(utcMs: number, tz?: TimeZoneOptions): WallClockParts {
  if (!hasRemoteTzOptions(tz)) {
    const d = new Date(utcMs);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      dayOfWeek: d.getDay(),
    };
  }

  if (tz?.ianaTimeZone) {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz.ianaTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hourCycle: 'h23',
      });
      const map: Record<string, string> = {};
      for (const p of fmt.formatToParts(new Date(utcMs))) {
        map[p.type] = p.value;
      }
      const year = parseInt(map.year || '', 10);
      const month = parseInt(map.month || '', 10);
      const day = parseInt(map.day || '', 10);
      const hour = parseInt(map.hour || '', 10) % 24;
      const minute = parseInt(map.minute || '', 10);
      const dayOfWeek = WEEKDAY_SHORT_MAP[map.weekday || ''] ?? 0;
      if (
        Number.isFinite(year) &&
        Number.isFinite(month) &&
        Number.isFinite(day) &&
        Number.isFinite(hour) &&
        Number.isFinite(minute)
      ) {
        return { year, month, day, hour, minute, dayOfWeek };
      }
    } catch {
      // Fall back to numeric offset
    }
  }

  const offsetMin =
    typeof tz?.timezoneOffsetMinutes === 'number' && Number.isFinite(tz.timezoneOffsetMinutes)
      ? tz.timezoneOffsetMinutes
      : 0;
  const shifted = new Date(utcMs - offsetMin * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dayOfWeek: shifted.getUTCDay(),
  };
}

function makeUtcMsFromWall(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz?: TimeZoneOptions
): number {
  if (!hasRemoteTzOptions(tz)) {
    return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
  }

  const offsetMin =
    typeof tz?.timezoneOffsetMinutes === 'number' && Number.isFinite(tz.timezoneOffsetMinutes)
      ? tz.timezoneOffsetMinutes
      : 0;
  let guessUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) + offsetMin * 60_000;

  if (tz?.ianaTimeZone) {
    const actual = getWallParts(guessUtcMs, { ianaTimeZone: tz.ianaTimeZone });
    const desiredNaive = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const actualNaive = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
    const diffMs = actualNaive - desiredNaive;
    if (diffMs !== 0) {
      guessUtcMs -= diffMs;
    }
  }

  return guessUtcMs;
}

function parseClockParts(
  rawHour: string,
  rawMinute: string | undefined,
  rawMeridiem: string | undefined
): { hour: number; minute: number } | null {
  let hour = parseInt(rawHour, 10);
  const minute = rawMinute ? parseInt(rawMinute, 10) : 0;
  if (Number.isNaN(hour) || Number.isNaN(minute) || minute < 0 || minute > 59) return null;

  const meridiem = rawMeridiem?.toLowerCase();
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  if (!meridiem && hour > 23) return null;
  if (hour < 0 || hour > 23) return null;
  return { hour, minute };
}

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Resolves an ISO timestamp string into epoch milliseconds, interpreting offsetless ISO strings
 * ("YYYY-MM-DDTHH:MM(:SS)") in the user's device timezone instead of server UTC.
 */
export function resolveIsoInDeviceTimezone(
  isoString: string | undefined | null,
  tz?: TimeZoneOptions
): number | null {
  const raw = typeof isoString === 'string' ? isoString.trim() : '';
  if (!raw) return null;

  const hasExplicitOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (hasExplicitOffset) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  const naiveMatch = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (naiveMatch) {
    const year = parseInt(naiveMatch[1], 10);
    const month = parseInt(naiveMatch[2], 10);
    const day = parseInt(naiveMatch[3], 10);
    const hour = naiveMatch[4] ? parseInt(naiveMatch[4], 10) : 9;
    const minute = naiveMatch[5] ? parseInt(naiveMatch[5], 10) : 0;
    if (
      year >= 2000 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour >= 0 &&
      hour <= 23 &&
      minute >= 0 &&
      minute <= 59
    ) {
      return makeUtcMsFromWall(year, month, day, hour, minute, tz);
    }
  }

  const fallback = Date.parse(raw);
  return Number.isFinite(fallback) ? fallback : null;
}

/**
 * Deterministic time parser that works identically on browser clients and UTC Node servers
 * using device timezone options when supplied.
 */
export function parseDeterministicTime(
  rawText: string,
  nowMs: number = Date.now(),
  tz?: TimeZoneOptions
): DeterministicTimeResult {
  const repaired = repairSpeechTimeArtifacts(rawText).text || rawText;
  const text = repaired.trim();
  const lower = text.toLowerCase();
  const matchedPhrases: string[] = [];

  if (!text) {
    return {
      dueAtMs: null,
      matchedPhrases: [],
      relativeMinutes: null,
      hasDeadlineCue: false,
      confidence: 'low',
      explicitDayOnly: false,
    };
  }

  const nowWall = getWallParts(nowMs, tz);

  // 1. Half an hour
  const halfHourMatch = text.match(/\bin\s+(?:a\s+)?half\s+(?:an?\s+)?hour\b/i);
  if (halfHourMatch) {
    matchedPhrases.push(halfHourMatch[0]);
    return {
      dueAtMs: nowMs + 30 * 60_000,
      matchedPhrases,
      relativeMinutes: 30,
      hasDeadlineCue: false,
      confidence: 'high',
      explicitDayOnly: false,
    };
  }

  // 2. Relative durations: "in 3 minutes", "in 1 hour", "in 45 minutes", "in 2 days"
  const relMatch = text.match(
    new RegExp(
      `\\bin\\s+(${SHARED_NUMBER_WORD_PATTERN})\\s+(minutes?|mins?|hours?|hrs?|days?)\\b`,
      'i'
    )
  );
  if (relMatch) {
    const qty = parseTimeQuantity(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (qty !== null && qty > 0) {
      let multiplier = 60_000;
      let relativeMinutes: number | null = null;
      if (unit.startsWith('h')) {
        multiplier = 3_600_000;
        relativeMinutes = Math.round(qty * 60);
      } else if (unit.startsWith('d')) {
        multiplier = 86_400_000;
      } else {
        relativeMinutes = Math.max(1, Math.round(qty));
      }
      matchedPhrases.push(relMatch[0]);
      return {
        dueAtMs: nowMs + Math.round(qty * multiplier),
        matchedPhrases,
        relativeMinutes,
        hasDeadlineCue: false,
        confidence: 'high',
        explicitDayOnly: false,
      };
    }
  }

  // 3. Day + explicit time: "tomorrow at 7am", "today at 14:30", "tonight at 8:15 pm"
  const dayTimeMatch = text.match(
    /\b(today|tomorrow|tonight)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i
  );
  if (dayTimeMatch) {
    const dayWord = dayTimeMatch[1].toLowerCase();
    const parsed = parseClockParts(dayTimeMatch[2], dayTimeMatch[3], dayTimeMatch[4]);
    if (parsed) {
      let { hour } = parsed;
      if (dayWord === 'tonight' && !dayTimeMatch[4] && hour < 12) {
        hour += 12;
      }
      const dayOffset = dayWord === 'tomorrow' ? 1 : 0;
      const dueAtMs = makeUtcMsFromWall(
        nowWall.year,
        nowWall.month,
        nowWall.day + dayOffset,
        hour,
        parsed.minute,
        tz
      );
      matchedPhrases.push(dayTimeMatch[0]);
      return {
        dueAtMs,
        matchedPhrases,
        relativeMinutes: null,
        hasDeadlineCue: false,
        confidence: dayTimeMatch[4] || parsed.hour >= 13 ? 'high' : 'low',
        explicitDayOnly: false,
      };
    }
  }

  // 4. Explicit month-name date + optional time: "Nov 28 at 3pm", "December 4, 2:30 PM", "4th May at 10am"
  const monthNameDateMatch = text.match(
    /\b(?:on\s+)?(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))(?:(?:,|\s+at|\s+@)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?\b/i
  );
  if (monthNameDateMatch) {
    const rawMonth = (monthNameDateMatch[1] || monthNameDateMatch[4] || '').toLowerCase();
    const rawDay = monthNameDateMatch[2] || monthNameDateMatch[3];
    const monthNum = MONTH_NAMES[rawMonth];
    const dayNum = rawDay ? parseInt(rawDay, 10) : NaN;
    if (monthNum && Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31) {
      let hour = 9;
      let minute = 0;
      let explicitDayOnly = true;
      let confidence: 'high' | 'low' = 'high';
      if (monthNameDateMatch[5]) {
        const clk = parseClockParts(monthNameDateMatch[5], monthNameDateMatch[6], monthNameDateMatch[7]);
        if (clk) {
          hour = clk.hour;
          minute = clk.minute;
          explicitDayOnly = false;
          if (!monthNameDateMatch[7] && hour >= 1 && hour <= 12) confidence = 'low';
        }
      }
      let targetMs = makeUtcMsFromWall(nowWall.year, monthNum, dayNum, hour, minute, tz);
      if (targetMs < nowMs - 86_400_000 * 30) {
        targetMs = makeUtcMsFromWall(nowWall.year + 1, monthNum, dayNum, hour, minute, tz);
      }
      matchedPhrases.push(monthNameDateMatch[0]);
      return {
        dueAtMs: targetMs,
        matchedPhrases,
        relativeMinutes: null,
        hasDeadlineCue: false,
        confidence,
        explicitDayOnly,
      };
    }
  }

  // 5. Explicit deadline: "before 3 PM", "by 5:30pm", "until noon", "before 15:00", or bare "by 8:45"
  const deadlineMatch = text.match(
    /\b(?:before|by|until|due\s+by)\s+(?:(noon|midnight)|(\d{1,2})(?::(\d{2}))?\s*(am|pm)|(\d{1,2}):(\d{2})|(\d{1,2}))\b/i
  );
  if (deadlineMatch) {
    let hour = 12;
    let minute = 0;
    let valid = false;
    let isAmbiguousBare = false;
    if (deadlineMatch[1]) {
      const word = deadlineMatch[1].toLowerCase();
      hour = word === 'midnight' ? 23 : 12;
      minute = word === 'midnight' ? 59 : 0;
      valid = true;
    } else if (deadlineMatch[2] && deadlineMatch[4]) {
      const parsed = parseClockParts(deadlineMatch[2], deadlineMatch[3], deadlineMatch[4]);
      if (parsed) {
        hour = parsed.hour;
        minute = parsed.minute;
        valid = true;
      }
    } else if (deadlineMatch[5] && deadlineMatch[6]) {
      const parsed = parseClockParts(deadlineMatch[5], deadlineMatch[6], undefined);
      if (parsed) {
        hour = parsed.hour;
        minute = parsed.minute;
        valid = true;
        if (hour >= 1 && hour <= 12) isAmbiguousBare = true;
      }
    } else if (deadlineMatch[7]) {
      const parsed = parseClockParts(deadlineMatch[7], undefined, undefined);
      if (parsed) {
        hour = parsed.hour;
        minute = parsed.minute;
        valid = true;
        if (hour >= 1 && hour <= 12) isAmbiguousBare = true;
      }
    }
    if (valid) {
      let dayOffset = 0;
      let resolvedHour = hour;
      if (isAmbiguousBare && resolvedHour >= 1 && resolvedHour <= 11) {
        const amMs = makeUtcMsFromWall(
          nowWall.year,
          nowWall.month,
          nowWall.day,
          resolvedHour,
          minute,
          tz
        );
        if (amMs <= nowMs) {
          resolvedHour += 12;
        }
      }
      let targetMs = makeUtcMsFromWall(
        nowWall.year,
        nowWall.month,
        nowWall.day + dayOffset,
        resolvedHour,
        minute,
        tz
      );
      if (targetMs <= nowMs && !/\btoday\b/i.test(lower)) {
        dayOffset = 1;
        targetMs = makeUtcMsFromWall(
          nowWall.year,
          nowWall.month,
          nowWall.day + dayOffset,
          resolvedHour,
          minute,
          tz
        );
      }
      matchedPhrases.push(deadlineMatch[0]);
      return {
        dueAtMs: targetMs,
        matchedPhrases,
        relativeMinutes: null,
        hasDeadlineCue: true,
        confidence: isAmbiguousBare ? 'low' : 'high',
        explicitDayOnly: false,
      };
    }
  }

  // 6. Weekday (+ optional daypart or clock time): "next Friday at 2pm", "Monday morning", "on Friday"
  const weekdayMatch = text.match(
    /\b(?:(next|this|on)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?|\s+(morning|afternoon|evening|night))?/i
  );
  if (weekdayMatch && !/\bevery\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(lower)) {
    const targetDow = WEEKDAY_NAMES[weekdayMatch[2].toLowerCase()];
    if (targetDow !== undefined) {
      let dayDelta = (targetDow - nowWall.dayOfWeek + 7) % 7;
      if (dayDelta === 0 && weekdayMatch[1]?.toLowerCase() === 'next') {
        dayDelta = 7;
      } else if (dayDelta === 0 && !weekdayMatch[3] && !weekdayMatch[6]) {
        dayDelta = 7;
      }
      let hour = 9;
      let minute = 0;
      let explicitDayOnly = true;
      let confidence: 'high' | 'low' = 'high';
      if (weekdayMatch[3]) {
        const clk = parseClockParts(weekdayMatch[3], weekdayMatch[4], weekdayMatch[5]);
        if (clk) {
          hour = clk.hour;
          minute = clk.minute;
          explicitDayOnly = false;
          if (!weekdayMatch[5] && hour >= 1 && hour <= 12) confidence = 'low';
        }
      } else if (weekdayMatch[6]) {
        const part = weekdayMatch[6].toLowerCase();
        hour = part === 'afternoon' ? 14 : part === 'evening' || part === 'night' ? 19 : 9;
        explicitDayOnly = false;
      }
      let targetMs = makeUtcMsFromWall(
        nowWall.year,
        nowWall.month,
        nowWall.day + dayDelta,
        hour,
        minute,
        tz
      );
      if (targetMs <= nowMs) {
        targetMs = makeUtcMsFromWall(
          nowWall.year,
          nowWall.month,
          nowWall.day + dayDelta + 7,
          hour,
          minute,
          tz
        );
      }
      matchedPhrases.push(weekdayMatch[0]);
      return {
        dueAtMs: targetMs,
        matchedPhrases,
        relativeMinutes: null,
        hasDeadlineCue: false,
        confidence,
        explicitDayOnly,
      };
    }
  }

  // 7. Standalone clock time: "at 7am", "at 4:40", "at 6:30 pm", "at 16:00", or "4:40 PM"
  const timeOnlyMatch =
    text.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i) ||
    text.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)\b/i) ||
    text.match(/\b(\d{1,2})\s*(am|pm)\b/i);
  if (timeOnlyMatch) {
    let rawHr: string;
    let rawMin: string | undefined;
    let rawAp: string | undefined;
    if (timeOnlyMatch[0].toLowerCase().startsWith('at')) {
      rawHr = timeOnlyMatch[1];
      rawMin = timeOnlyMatch[2];
      rawAp = timeOnlyMatch[3];
    } else if (timeOnlyMatch[2] && /^\d{2}$/.test(timeOnlyMatch[2])) {
      rawHr = timeOnlyMatch[1];
      rawMin = timeOnlyMatch[2];
      rawAp = timeOnlyMatch[3];
    } else {
      rawHr = timeOnlyMatch[1];
      rawMin = undefined;
      rawAp = timeOnlyMatch[2];
    }

    const parsed = parseClockParts(rawHr, rawMin, rawAp);
    if (parsed) {
      let hour = parsed.hour;
      const isAmbiguousBare = !rawAp && hour >= 1 && hour <= 12;
      if (isAmbiguousBare && hour <= 11) {
        const amMs = makeUtcMsFromWall(
          nowWall.year,
          nowWall.month,
          nowWall.day,
          hour,
          parsed.minute,
          tz
        );
        if (amMs <= nowMs) {
          hour += 12;
        }
      }
      let targetMs = makeUtcMsFromWall(
        nowWall.year,
        nowWall.month,
        nowWall.day,
        hour,
        parsed.minute,
        tz
      );
      if (targetMs <= nowMs) {
        targetMs = makeUtcMsFromWall(
          nowWall.year,
          nowWall.month,
          nowWall.day + 1,
          hour,
          parsed.minute,
          tz
        );
      }
      matchedPhrases.push(timeOnlyMatch[0]);
      return {
        dueAtMs: targetMs,
        matchedPhrases,
        relativeMinutes: null,
        hasDeadlineCue: false,
        confidence: isAmbiguousBare ? 'low' : 'high',
        explicitDayOnly: false,
      };
    }
  }

  // 8. Coarse dayparts: "tomorrow morning", "tomorrow evening", "tonight", "this evening", "tomorrow"
  const coarseMatch = text.match(
    /\b(tomorrow\s+morning|tomorrow\s+afternoon|tomorrow\s+evening|tomorrow\s+night|tomorrow|tonight|this\s+evening|this\s+afternoon|this\s+morning)\b/i
  );
  if (coarseMatch) {
    const phrase = coarseMatch[1].toLowerCase().replace(/\s+/g, ' ');
    let targetMs: number;
    if (phrase.startsWith('tomorrow')) {
      const hour = phrase.includes('afternoon')
        ? 14
        : phrase.includes('evening') || phrase.includes('night')
        ? 19
        : 8;
      targetMs = makeUtcMsFromWall(nowWall.year, nowWall.month, nowWall.day + 1, hour, 0, tz);
    } else if (phrase === 'this morning') {
      targetMs = makeUtcMsFromWall(nowWall.year, nowWall.month, nowWall.day, 9, 0, tz);
      if (targetMs <= nowMs) targetMs = nowMs + 30 * 60_000;
    } else if (phrase === 'this afternoon') {
      targetMs = makeUtcMsFromWall(nowWall.year, nowWall.month, nowWall.day, 15, 0, tz);
      if (targetMs <= nowMs) targetMs = nowMs + 3_600_000;
    } else {
      targetMs = makeUtcMsFromWall(nowWall.year, nowWall.month, nowWall.day, 20, 0, tz);
      if (targetMs <= nowMs) targetMs = nowMs + 3_600_000;
    }
    matchedPhrases.push(coarseMatch[0]);
    return {
      dueAtMs: targetMs,
      matchedPhrases,
      relativeMinutes: null,
      hasDeadlineCue: false,
      confidence: 'high',
      explicitDayOnly: false,
    };
  }

  return {
    dueAtMs: null,
    matchedPhrases: [],
    relativeMinutes: null,
    hasDeadlineCue: false,
    confidence: 'low',
    explicitDayOnly: false,
  };
}
