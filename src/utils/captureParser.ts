import type {
  BrainDumpCategory,
  CaptureIntent,
  ClassificationKind,
  DotCandidateItem,
  DotClarificationPrompt,
  DotDestination,
  DotDraftState,
  DotTone,
  ItemScope,
  ItemType,
  ParsedCaptureResult,
  RecurrenceCycle,
  ReminderMode,
  TodayMode,
  TriggerMode,
} from '../types/companion';
import { computeDueWindowEndMs } from './routineEngine';
import {
  hasExplicitReminderIntent,
  parseDeterministicTime,
  repairSpeechTimeArtifacts,
  type TimeZoneOptions,
} from './timeParser';

const NUMBER_WORDS: Record<string, number> = {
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
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  'forty-five': 45,
};

const NUMBER_WORD_PATTERN =
  '\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|forty-five';

const COUNTED_NOUNS =
  '(?:people|persons|friends|clients|customers|contacts|calls|emails|messages|texts|tasks|glasses|cups|pages|chapters|times|workouts|steps|invites|leads|applications)';

function parseQuantity(token: string): number | null {
  const clean = token.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(clean)) {
    return parseFloat(clean);
  }
  return NUMBER_WORDS[clean] ?? null;
}

function capitalizeSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const CORRECTION_MARKER_REGEX =
  /\b(?:no,?\s+no,?\s+sorry|no,?\s+sorry|wait,?\s+no|wait,?\s+actually|actually,?\s+no|sorry,?\s+i\s+meant?|i\s+meant?|scratch\s+that)\b/i;

const BARE_TIME_OR_DURATION_REGEX =
  /^(?:(?:at|by|before|until|around|in|every|for)\s+)?(?:(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?)|(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|forty-five|half(?:\s+an?)?)\s+(?:minutes?|mins?|hours?|hrs?|days?))|(?:today|tomorrow|tonight|noon|midnight))(?:\s*(?:am|pm))?$/i;

function applySelfCorrections(text: string): { resolved: string; hadCorrection: boolean } {
  let current = text;
  let hadCorrection = false;

  // Iterate left-to-right in case the user corrected themselves more than once
  for (let i = 0; i < 4; i++) {
    const m = current.match(CORRECTION_MARKER_REGEX);
    if (!m || m.index === undefined) break;
    hadCorrection = true;

    const before = current.slice(0, m.index).replace(/[,.\-:\s]+$/, '').trim();
    const after = current
      .slice(m.index + m[0].length)
      .replace(/^[,.\-:\s]+/, '')
      .trim();

    if (!after) {
      current = before;
      continue;
    }

    if (BARE_TIME_OR_DURATION_REGEX.test(after) && before) {
      // Replace just the trailing time/duration phrase inside `before`, keeping the task intact
      const replacedTime = before
        .replace(
          /\s*(?:\b(?:at|by|before|until|around)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\bin\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|forty-five|half(?:\s+an?)?)\s+(?:minutes?|mins?|hours?|hrs?|days?)|\b(?:today|tomorrow|tonight|noon|midnight))\s*$/i,
          ''
        )
        .trim();
      const base = replacedTime || before;
      const needsPreposition =
        /^\d{1,2}(?::\d{2})?\s*(?:am|pm)?$/i.test(after) &&
        !/\b(?:at|by|before|until)\s*$/i.test(base);
      const prepositionMatch = before.match(/\b(at|by|before|until)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*$/i);
      const prep = prepositionMatch ? `${prepositionMatch[1]} ` : 'at ';
      current = `${base}${needsPreposition ? ` ${prep}` : ' '}${after}`.replace(/\s{2,}/g, ' ').trim();
    } else {
      // Full clause restart: preserve a leading "remind me to" / "i need to" only if `after` lacks one and needs context
      const leadMatch = before.match(
        /^(?:(?:please|hey\s+dot|dot)\s+)?(remind me(?:\s+(?:in\s+\S+\s+\S+|to))?|i\s+(?:need|have|want)\s+to)\b/i
      );
      const afterHasVerbCue =
        /^(?:remind me|i\s+(?:need|have|want)|pray|call|email|text|send|buy|finish|do|check|take|meet|pay|give|book|schedule|write|read|clean|study|work|reach|stretch|drink|go|get|make|review|prepare)\b/i.test(
          after
        );
      if (leadMatch && !afterHasVerbCue && !/^(?:to|in|at|by|before)\b/i.test(after)) {
        current = `${leadMatch[1]} ${after}`.trim();
      } else {
        current = after;
      }
    }
  }

  return { resolved: current, hadCorrection };
}

/**
 * Cleans messy spoken dictation into clear natural English while keeping the user's FINAL intent
 * and flagging genuinely ambiguous times or numbers.
 */
export function cleanSpokenDictationOffline(rawInput: string): import('../types/companion').CleanedDictationResult {
  const rawText = rawInput.trim();
  if (!rawText) {
    return { rawText: '', cleanedText: '', hadCorrections: false };
  }

  let working = rawText
    // Normalize spoken a.m. / p.m.
    .replace(/\b([ap])\.?\s*m\.?\b/gi, (_, ap: string) => ap.toUpperCase() + 'M')
    // Fix spaced or unpunctuated speech-to-text times like "8 45 pm" or "845 pm"
    .replace(/\b(1[0-2]|[1-9])\s+(\d{2})\s*(AM|PM)\b/gi, (_, h: string, min: string, ap: string) => {
      const mNum = parseInt(min, 10);
      return mNum <= 59 ? `${h}:${min} ${ap.toUpperCase()}` : `${h} ${min} ${ap.toUpperCase()}`;
    })
    .replace(/\b(1[0-2]|[1-9])([0-5]\d)\s*(AM|PM)\b/gi, (_, h: string, min: string, ap: string) => {
      return `${h}:${min} ${ap.toUpperCase()}`;
    })
    // Normalize 8:45pm -> 8:45 PM
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*(AM|PM)\b/gi, (_, t: string, ap: string) => `${t} ${ap.toUpperCase()}`);

  // Strip hesitation fillers
  working = working
    .replace(/\b(?:um+|uh+|er+|ah+|hmm+|you know|sort of|kind of|basically|literally)\b/gi, ' ')
    .replace(/(?:,\s*like\s*,|^\s*like\s+|\blike\s+(?=(?:um|uh|at|in|to|tomorrow|today|tonight|maybe)\b))/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Resolve self-corrections keeping final intent
  const { resolved, hadCorrection } = applySelfCorrections(working);
  working = resolved;

  // Strip accidental leading/trailing fillers and consecutive repeated words ("pray pray" -> "pray")
  working = working
    .replace(/^(?:so|well|okay|ok|hey\s+grow\s+ai|grow\s+ai|hey\s+dot|dot)[,:\s]+/i, '')
    .replace(/\b([a-z]{1,16})\s+\1\b/gi, '$1')
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.\-:\s]+/, '')
    .trim();

  // Repair speech-to-text time artifacts ("three minute tired ahead" -> "in 3 minutes")
  const repairedTime = repairSpeechTimeArtifacts(working);
  working = repairedTime.text || working;

  // Turn "five minutes" -> "5 minutes" for crisp display when paired with time/frequency cues
  working = working.replace(
    new RegExp(`\\b(in|every)\\s+(${NUMBER_WORD_PATTERN})\\s+(minutes?|mins?|hours?|hrs?)\\b`, 'gi'),
    (full, prep: string, numTok: string, unit: string) => {
      const qty = parseQuantity(numTok);
      if (qty === null) return full;
      const lowerUnit = unit.toLowerCase().startsWith('h')
        ? qty === 1
          ? 'hour'
          : 'hours'
        : qty === 1
        ? 'minute'
        : 'minutes';
      return `${prep.toLowerCase()} ${qty} ${lowerUnit}`;
    }
  );

  // Strip wrapper "remind me to X" -> clean natural English while preserving reminder intent if no verb follows
  let displayClean = working;
  if (/^(?:please\s+)?(?:remind me to|remember to|don'?t forget to|set a reminder to)\s+/i.test(displayClean)) {
    displayClean = displayClean.replace(
      /^(?:please\s+)?(?:remind me to|remember to|don'?t forget to|set a reminder to)\s+/i,
      ''
    );
  } else if (
    /^(?:please\s+)?(?:set\s+(?:a\s+)?reminder(?:\s+for)?|remind\s+me)\s+(in\s+|at\s+|before\s+|by\s+|tomorrow\b|today\b|tonight\b)/i.test(
      displayClean
    )
  ) {
    displayClean = displayClean.replace(
      /^(?:please\s+)?(?:set\s+(?:a\s+)?reminder(?:\s+for)?|remind\s+me)\s+/i,
      'Reminder '
    );
  }
  displayClean = capitalizeSentence(displayClean || working || rawText);

  // Detect genuine uncertainty (never ask questions unless truly ambiguous)
  let clarificationQuestion: string | undefined;
  let suggestedOptions: string[] | undefined;

  const choiceMatch = displayClean.match(
    new RegExp(`\\b(${NUMBER_WORD_PATTERN})\\s+or\\s+(${NUMBER_WORD_PATTERN})(?:\\s*(AM|PM|minutes?|mins?|hours?|hrs?))?\\b`, 'i')
  );
  if (choiceMatch) {
    const optA = `${choiceMatch[1]}${choiceMatch[3] ? ` ${choiceMatch[3]}` : ''}`.trim();
    const optB = `${choiceMatch[2]}${choiceMatch[3] ? ` ${choiceMatch[3]}` : ''}`.trim();
    clarificationQuestion = `Which one did you mean: ${optA} or ${optB}?`;
    suggestedOptions = [optA, optB];
  } else {
    const bareClockMatch = displayClean.match(
      /\b(?:at|by|before|until)\s+(1[0-2]|[1-9])(?::([0-5]\d))?(?!:\d)(?!\s*(?:AM|PM|am|pm|o'?clock))\b/i
    );
    const hasDaypartHint = /\b(morning|afternoon|evening|night|tonight|noon|midnight)\b/i.test(displayClean);
    if (bareClockMatch && !hasDaypartHint) {
      const hr = bareClockMatch[1];
      const minPart = bareClockMatch[2] ? `:${bareClockMatch[2]}` : ':00';
      clarificationQuestion = `Did you mean ${hr}${minPart} AM or ${hr}${minPart} PM?`;
      suggestedOptions = [`${hr}${minPart} AM`, `${hr}${minPart} PM`];
    }
  }

  return {
    rawText,
    cleanedText: displayClean,
    hadCorrections: hadCorrection || displayClean.toLowerCase() !== rawText.toLowerCase(),
    clarificationQuestion,
    suggestedOptions,
  };
}

function cleanTaskTitle(rawText: string, matchedPhrases: string[]): string {
  let result = rawText;

  for (const phrase of matchedPhrases) {
    if (phrase) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(escaped, 'ig'), ' ');
    }
  }

  result = result
    .replace(
      /^(please\s+)?(i\s+(?:also\s+)?(?:need|have|want|got)\s+to|remind\s+me|remember|don'?t\s+forget|set\s+(?:a\s+)?reminder|reminder|note\s+to\s+self)\s*(to|that|about|for)?\s*/i,
      ''
    )
    .replace(/\b(vital|urgent|important|priority)\s*[:,-]?\s*/i, '')
    .replace(/\banytime\s+today\b/gi, '')
    .replace(/\s+(to|for)\s*$/i, '')
    .replace(/^\s*(to|about|that|also|and|then)\s+/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.\-:\s]+|[,.\-:\s]+$/g, '')
    .trim();

  if (!result) {
    result = hasExplicitReminderIntent(rawText) || matchedPhrases.length > 0 ? 'Reminder' : rawText.trim();
  }

  return capitalizeSentence(result).slice(0, 200);
}

function extractRepeatFrequencyMinutes(text: string): {
  minutes?: number;
  matchedPhrase?: string;
} {
  const halfHr = text.match(/\bevery\s+(?:half\s+(?:an\s+)?hour|30\s*m(?:ins?|inutes?)?)\b/i);
  if (halfHr) {
    return { minutes: 30, matchedPhrase: halfHr[0] };
  }
  const everyUnit = text.match(
    new RegExp(
      `\\bevery\\s+(${NUMBER_WORD_PATTERN})?\\s*(minutes?|mins?|m|hours?|hrs?|hr)\\b`,
      'i'
    )
  );
  if (everyUnit) {
    const rawQty = everyUnit[1];
    const unit = everyUnit[2].toLowerCase();
    const qty = rawQty ? parseQuantity(rawQty) : 1;
    if (qty !== null && qty > 0) {
      const mins = unit.startsWith('h') ? Math.round(qty * 60) : Math.round(qty);
      if (mins >= 1 && mins <= 1440) {
        return { minutes: mins, matchedPhrase: everyUnit[0] };
      }
    }
  }
  return {};
}

function detectRecurrence(lower: string): RecurrenceCycle {
  if (/\b(every\s+day|daily|each\s+day)\b/i.test(lower)) return 'daily';
  if (
    /\b(every\s+week|weekly|each\s+week|every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i.test(
      lower
    )
  ) {
    return 'weekly';
  }
  if (/\b(every\s+month|monthly|each\s+month|once\s+a\s+month)\b/i.test(lower)) return 'monthly';
  return 'none';
}

function detectScope(lower: string, recurrence: RecurrenceCycle): {
  scope: ItemScope;
  hasExplicitWeekOrMonth: boolean;
} {
  if (
    /\b(this\s+month|month\s+goal|by\s+(?:the\s+)?end\s+of\s+(?:the\s+)?month|month\s+end|monthly)\b/i.test(
      lower
    ) ||
    recurrence === 'monthly'
  ) {
    return { scope: 'month', hasExplicitWeekOrMonth: true };
  }
  if (
    /\b(this\s+week|before\s+this\s+week\s+runs\s+out|week\s+runs\s+out|end\s+of\s+(?:this\s+)?week|week\s+goal|by\s+sunday|before\s+sunday|next\s+few\s+days|sometime\s+this\s+week|weekly)\b/i.test(
      lower
    ) ||
    recurrence === 'weekly'
  ) {
    return { scope: 'week', hasExplicitWeekOrMonth: true };
  }
  return { scope: 'today', hasExplicitWeekOrMonth: false };
}

export function computeExactVsAdvanceTrigger(params: {
  utterance: string;
  targetMs: number;
  nowMs: number;
}): { triggerAtMs: number; deadlineAtMs: number; triggerMode: TriggerMode } {
  const { utterance, targetMs, nowMs } = params;
  const lower = utterance.toLowerCase();

  // Explicit advance phrase like "2 hours before" or "15 minutes before"
  const customAdvanceMatch = lower.match(
    new RegExp(`\\b(${NUMBER_WORD_PATTERN})\\s+(minutes?|mins?|hours?|hrs?)\\s+before\\b`, 'i')
  );
  if (customAdvanceMatch) {
    const qty = parseQuantity(customAdvanceMatch[1]);
    if (qty !== null && qty > 0) {
      const leadMs = customAdvanceMatch[2].toLowerCase().startsWith('h')
        ? Math.round(qty * 3_600_000)
        : Math.round(qty * 60_000);
      return {
        triggerAtMs: Math.max(nowMs + 60_000, targetMs - leadMs),
        deadlineAtMs: targetMs,
        triggerMode: 'advance',
      };
    }
  }

  // Exact clock/time phrases explicitly requesting exact moment ("at", "once it is", "by", "in")
  const hasExplicitExactCue = /\b(?:once\s+it\s+is|at|in)\b/i.test(lower);
  const hasBeforeDeadlineCue =
    /\bbefore\s+(?:(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?)|noon|midnight)\b/i.test(lower) &&
    !/\bbefore\s+(?:this\s+)?week\b/i.test(lower) &&
    !/\bbefore\s+sunday\b/i.test(lower);

  if (hasBeforeDeadlineCue && !hasExplicitExactCue) {
    const diffMs = targetMs - nowMs;
    if (diffMs <= 60_000) {
      return { triggerAtMs: targetMs, deadlineAtMs: targetMs, triggerMode: 'advance' };
    }
    if (diffMs < 30 * 60_000) {
      return {
        triggerAtMs: Math.round(nowMs + diffMs / 2),
        deadlineAtMs: targetMs,
        triggerMode: 'advance',
      };
    }
    return {
      triggerAtMs: targetMs - 20 * 60_000,
      deadlineAtMs: targetMs,
      triggerMode: 'advance',
    };
  }

  return {
    triggerAtMs: targetMs,
    deadlineAtMs: targetMs,
    triggerMode: 'exact',
  };
}

export function formatRelativeCountdown(targetMs: number, nowMs: number): string {
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'right now';
  const totalMinutes = Math.max(1, Math.round(diffMs / 60_000));
  if (totalMinutes < 60) {
    return totalMinutes === 1 ? 'in 1 minute' : `in ${totalMinutes} minutes`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const hourStr = hours === 1 ? '1 hour' : `${hours} hours`;
  if (mins === 0) return `in ${hourStr}`;
  const minStr = mins === 1 ? '1 minute' : `${mins} minutes`;
  return `in ${hourStr} ${minStr}`;
}

function extractTargetCount(text: string): number | undefined {
  const countRegex = new RegExp(
    `\\b(\\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)\\s+${COUNTED_NOUNS}\\b`,
    'i'
  );
  const m = text.match(countRegex);
  if (m) {
    const qty = parseQuantity(m[1]);
    if (qty !== null && qty >= 2 && qty <= 200) {
      return Math.round(qty);
    }
  }
  const timesRegex = /\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+times\b/i;
  const tm = text.match(timesRegex);
  if (tm) {
    const qty = parseQuantity(tm[1]);
    if (qty !== null && qty >= 2 && qty <= 50) {
      return Math.round(qty);
    }
  }
  return undefined;
}

function extractAmountOrNote(text: string): string | undefined {
  const moneyMatch = text.match(
    /(?:₦|\$|€|£)?\s?\d[\d,]*(?:\.\d{1,2})?\s*(?:naira|ngn|dollars?|usd|euros?|pounds?)\b|(?:₦|\$|€|£)\s?\d[\d,]*(?:\.\d{1,2})?/i
  );
  if (moneyMatch) {
    return `Amount: ${moneyMatch[0].trim()}`;
  }
  return undefined;
}

function detectPlanAhead(lower: string, recurrence: RecurrenceCycle): {
  isPlanAhead: boolean;
  leadDaysBefore?: number;
  leadTimesDays?: number[];
} {
  const explicitLead = lower.match(/\b(\d+)\s+days?\s+(?:before|ahead|early|notice)\b/i);
  if (explicitLead) {
    const days = Math.max(1, Math.min(30, parseInt(explicitLead[1], 10) || 5));
    const list = Array.from(new Set([days, ...(days > 2 ? [2] : []), 0])).sort((a, b) => b - a);
    return { isPlanAhead: true, leadDaysBefore: days, leadTimesDays: list };
  }
  const hasFinancialOrPlanKeyword =
    /\b(give|giving|tithe|offering|pastor|church|rent|bill|bills|invoice|subscription|renew|renewal|insurance|tax|birthday|anniversary|gift|salary|allowance|transfer|budget|naira|ngn|usd|dollars?|plan\s+ahead)\b/i.test(
      lower
    );
  if (hasFinancialOrPlanKeyword || recurrence === 'monthly') {
    if (
      /\b(give|giving|pastor|tithe|rent|bill|bills|subscription|renew|birthday|anniversary|gift|transfer|naira|ngn|usd|dollars?|plan\s+ahead)\b/i.test(
        lower
      )
    ) {
      return { isPlanAhead: true, leadDaysBefore: 5, leadTimesDays: [5, 2, 0] };
    }
  }
  return { isPlanAhead: false };
}

/**
 * Deterministic offline rule-based parser for common reminder sentences.
 * Handles relative intervals, clock times, deadlines ("before 3 PM"), custom frequencies,
 * dayparts, scopes (today/week/month), item types, and reminder modes.
 */
export function parseCaptureOffline(rawInput: string, nowMs: number = Date.now()): ParsedCaptureResult {
  const preCleaned = cleanSpokenDictationOffline(rawInput);
  const text = (preCleaned.cleanedText || rawInput).trim();
  const lower = text.toLowerCase();
  const isVital = /\b(vital|urgent|important|must|priority|critical)\b/i.test(lower);

  const matchedPhrases: string[] = [];
  const freqExtract = extractRepeatFrequencyMinutes(text);
  if (freqExtract.matchedPhrase) {
    matchedPhrases.push(freqExtract.matchedPhrase);
  }

  const timeParsed = parseDeterministicTime(text, nowMs);
  let dueAtMs: number | null = timeParsed.dueAtMs;
  let confidence: 'high' | 'low' = timeParsed.confidence;
  const hasDeadlineCue = timeParsed.hasDeadlineCue;
  const relativeMinutes: number | null = timeParsed.relativeMinutes;
  matchedPhrases.push(...timeParsed.matchedPhrases);

  const recurrence = detectRecurrence(lower);
  const { scope, hasExplicitWeekOrMonth } = detectScope(lower, recurrence);
  const targetCount = extractTargetCount(text);
  const planAhead = detectPlanAhead(lower, recurrence);
  const notes = extractAmountOrNote(text);

  const hasAnytimeCue = /\b(anytime\s+today|anytime)\b/i.test(lower);
  const hasExplicitTodayCue =
    /\b(today|tonight|this\s+(?:morning|afternoon|evening)|anytime(?:\s+today)?|tomorrow|yesterday)\b/i.test(
      lower
    );

  let itemType: ItemType = 'one_off';
  if (planAhead.isPlanAhead) {
    itemType = 'plan_ahead';
  } else if (targetCount && targetCount >= 2) {
    itemType = 'counted';
  } else if (recurrence !== 'none') {
    itemType = 'repeating';
  }

  const hasExplicitClockOrRelTime = dueAtMs !== null;
  let todayMode: TodayMode | undefined;
  let repeatFrequencyMinutes = freqExtract.minutes;
  if (scope === 'today') {
    if ((hasDeadlineCue || (hasExplicitClockOrRelTime && !hasAnytimeCue)) && itemType !== 'counted') {
      todayMode = 'before_time';
      if (repeatFrequencyMinutes === undefined) {
        if (relativeMinutes !== null && relativeMinutes >= 1 && relativeMinutes < 30) {
          repeatFrequencyMinutes = relativeMinutes;
        } else {
          repeatFrequencyMinutes = 30;
        }
      }
    } else {
      todayMode = 'anytime';
    }
  }

  let reminderMode: ReminderMode = 'once';
  if (
    /\b(keep\s+nudging|nag\s+me|repeat\s+until|alarm)\b/i.test(lower) ||
    isVital ||
    todayMode === 'before_time'
  ) {
    reminderMode = 'keep_nudging';
  } else if (itemType === 'plan_ahead' || scope === 'week' || scope === 'month' || todayMode === 'anytime') {
    reminderMode = 'daily_until_done';
  }

  // Fallback for time when none matched explicitly
  if (dueAtMs === null) {
    if (scope === 'month') {
      const endOfMonth = computeDueWindowEndMs('month', nowMs);
      const dt = new Date(endOfMonth);
      dt.setHours(9, 0, 0, 0);
      dueAtMs = dt.getTime();
      confidence = 'high';
    } else if (scope === 'week') {
      const morning = new Date(nowMs);
      morning.setHours(9, 0, 0, 0);
      if (morning.getTime() <= nowMs) morning.setTime(nowMs + 60 * 60_000);
      dueAtMs = morning.getTime();
      confidence = 'high';
    } else if (hasExplicitTodayCue) {
      const endOfToday = computeDueWindowEndMs('today', nowMs);
      dueAtMs = Math.min(endOfToday, nowMs + 60 * 60_000);
      confidence = 'high';
    } else {
      dueAtMs = nowMs + 60 * 60_000;
      confidence = 'low';
    }
  }

  // Flag complex multi-clause sentences for Gemini refinement when online
  const hasComplexClauses =
    !hasDeadlineCue &&
    /\b(before|after|unless|when|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|if)\b/i.test(
      lower
    );
  if (hasComplexClauses || /\bif\b/i.test(lower)) {
    confidence = 'low';
  }

  const hasExplicitScopeOrTime = Boolean(
    hasExplicitClockOrRelTime ||
      hasExplicitTodayCue ||
      hasExplicitWeekOrMonth ||
      recurrence !== 'none' ||
      itemType === 'plan_ahead' ||
      itemType === 'counted'
  );

  const title = cleanTaskTitle(text, matchedPhrases);
  const triggerInfo =
    scope === 'today' && todayMode === 'before_time'
      ? computeExactVsAdvanceTrigger({ utterance: text, targetMs: dueAtMs, nowMs })
      : { triggerAtMs: dueAtMs, deadlineAtMs: dueAtMs, triggerMode: 'exact' as TriggerMode };

  return {
    title,
    dueAtMs,
    dueAtIso: new Date(dueAtMs).toISOString(),
    triggerAtMs: triggerInfo.triggerAtMs,
    deadlineAtMs: triggerInfo.deadlineAtMs,
    triggerMode: triggerInfo.triggerMode,
    confidence,
    source: 'rule',
    isVital,
    matchedPhrase: matchedPhrases[0] ?? '',
    scope,
    todayMode,
    repeatFrequencyMinutes,
    itemType,
    targetCount,
    leadDaysBefore: planAhead.leadDaysBefore,
    leadTimesDays: planAhead.leadTimesDays,
    reminderMode,
    recurrence,
    notes,
    hasExplicitScopeOrTime,
  };
}

export function inferBrainDumpCategory(text: string): BrainDumpCategory | null {
  const lower = text.toLowerCase();
  if (/\b(top\s+priority|main\s+focus|number\s+one|#1\s+focus)\b/i.test(lower)) return 'top_priority';
  if (/\b(learn|research|study|read\s+about|course|tutorial|look\s+into|remember\s+that|important\s+info|gate\s+code|wifi|password|policy|reference)\b/i.test(lower)) return 'learn';
  if (/\b(create|build|design|write|paint|craft|record|project|idea|brainstorm|concept|prototype)\b/i.test(lower)) return 'create';
  if (
    /\b(self\s*care|rest|massage|nap|walk\s+in\s+the\s+park|treat\s+myself|journal|relax|for\s+myself|pamper)\b/i.test(
      lower
    )
  ) {
    return 'self_care';
  }
  if (/\b(need\s+to\s+schedule|book\s+appointment|find\s+a\s+date|schedule\s+with)\b/i.test(lower)) {
    return 'schedule';
  }
  if (/\b(call|text|email|reach\s+out|contact|reply\s+to)\b/i.test(lower)) {
    return 'contact';
  }
  return null;
}

const BRAIN_DUMP_CARD_LABELS: Record<BrainDumpCategory, string> = {
  unsorted: 'Brain dump — quick thoughts',
  top_priority: 'This week my #1 priority is',
  contact: 'People to contact',
  schedule: 'Things to schedule',
  learn: 'Things to learn / research',
  create: 'Things to make or build',
  top3: 'Top 3 for this week',
  quick: 'Quick tasks (<10 mins)',
  self_care: 'This week I will take care of myself by',
};

function hasExplicitRoutineCue(lower: string): boolean {
  return /\b(routine|habit|every\s+day|daily\s+routine)\b/i.test(lower);
}

export function inferClassificationKind(params: {
  text: string;
  destination: DotDestination;
  todayMode?: TodayMode;
  itemType?: ItemType;
  brainDumpCategory?: BrainDumpCategory;
}): ClassificationKind {
  const lower = params.text.toLowerCase();
  if (params.destination === 'routines' || hasExplicitRoutineCue(lower)) return 'routine';
  if (/\b(project|presentation|capstone|thesis|campaign|portfolio|launch)\b/i.test(lower)) {
    return 'project';
  }
  if (/\b(idea|brainstorm|concept|maybe\s+try|what\s+if)\b/i.test(lower)) {
    return 'idea';
  }
  if (
    /\b(important|remember\s+that|gate\s+code|wifi|password|pin|account\s+number|passport|license|id\s+number|confirmation\s+(?:code|number)|insurance|serial|address|policy|reference)\b/i.test(
      lower
    )
  ) {
    return 'important_info';
  }
  if (params.destination === 'today' && params.todayMode === 'before_time') {
    if (
      /\b(meeting|appointment|flight|dinner|lunch|session|interview|class|dentist|doctor|visit|event|wedding)\b/i.test(
        lower
      )
    ) {
      return 'scheduled_activity';
    }
    return /\bremind\b/i.test(lower) ? 'reminder' : 'reminder';
  }
  if (params.destination === 'brain_dump') {
    if (params.brainDumpCategory === 'schedule') return 'scheduled_activity';
    if (params.brainDumpCategory === 'learn') return 'important_info';
    if (params.brainDumpCategory === 'create') return 'idea';
    if (params.brainDumpCategory === 'self_care' || params.brainDumpCategory === 'unsorted') {
      return /\b(note|journal|feeling|thought|gratitude|remember)\b/i.test(lower)
        ? 'personal_note'
        : params.brainDumpCategory === 'unsorted'
        ? 'personal_note'
        : 'task';
    }
    return 'task';
  }
  if (/\bremind\b/i.test(lower) || params.itemType === 'plan_ahead') return 'reminder';
  return 'task';
}

/**
 * Offline fallback for Dot voice ramble interpreter.
 * Cleans filler & self-corrections first, splits multi-thought notes on sentence/clause boundaries,
 * and returns draft items ready for Dot's review card before saving.
 */
export function splitRambleOffline(
  rawInput: string,
  nowMs: number = Date.now(),
  explicitReminderHint: boolean = false
): DotCandidateItem[] {
  const preCleaned = cleanSpokenDictationOffline(rawInput);
  const cleaned = preCleaned.cleanedText.trim();
  if (!cleaned) return [];

  const clauses = cleaned
    .split(/\s*(?:[\n;]+|[.!?]+\s+|\band\s+also\b|\band\s+remember\b|\balso\s+i\s+need\b|\bthen\s+i\s+(?:also\s+)?need\b|\bplus\b|,\s*(?:and\s+)?(?:also|then|remember\s+to|i\s+need\s+to|don'?t\s+forget\s+to))\s*/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);

  const pieces = clauses.length > 0 ? clauses : [cleaned];

  return pieces.map((piece, idx) => {
    const parsed = parseCaptureOffline(piece, nowMs);
    const lower = piece.toLowerCase();
    const explicitDumpCat = inferBrainDumpCategory(lower);
    const explicitBrainDumpPhrase = /\bbrain\s*dump\b/i.test(lower);
    const explicitReminder =
      hasExplicitReminderIntent(lower) ||
      (pieces.length === 1 && (explicitReminderHint || hasExplicitReminderIntent(rawInput)));
    const isTimed =
      parsed.todayMode === 'before_time' ||
      Boolean(parsed.matchedPhrase && parsed.scope === 'today');

    let destination: DotDestination = parsed.scope ?? 'today';
    let brainDumpCategory: BrainDumpCategory | undefined;

    if (hasExplicitRoutineCue(lower) && !isTimed) {
      destination = 'routines';
    } else if (explicitReminder) {
      destination = parsed.scope === 'week' || parsed.scope === 'month' ? parsed.scope : 'today';
    } else if (
      explicitBrainDumpPhrase ||
      (!isTimed &&
        !parsed.hasExplicitScopeOrTime &&
        parsed.itemType === 'one_off' &&
        (pieces.length > 1 || Boolean(explicitDumpCat)))
    ) {
      destination = 'brain_dump';
      brainDumpCategory = explicitDumpCat ?? 'unsorted';
    } else if (
      !parsed.hasExplicitScopeOrTime &&
      parsed.itemType === 'one_off' &&
      !isTimed &&
      pieces.length === 1
    ) {
      // Single open-ended phrase without explicit destination/time: suggest Brain Dump (or explicit category) for Yes/No check
      destination = 'brain_dump';
      brainDumpCategory = explicitDumpCat ?? 'unsorted';
    }

    const itemType: ItemType = parsed.itemType ?? 'one_off';
    const scopeForDesc: ItemScope =
      destination === 'month' ? 'month' : destination === 'week' ? 'week' : 'today';
    const todayMode = destination === 'today' ? parsed.todayMode ?? 'anytime' : undefined;
    const repeatFrequencyMinutes =
      todayMode === 'before_time' ? parsed.repeatFrequencyMinutes ?? 30 : undefined;

    const hints: string[] = [];
    if (destination === 'routines') {
      hints.push('Daily Routine');
    } else if (destination === 'brain_dump') {
      hints.push(
        `Brain Dump (${brainDumpCategory === 'unsorted' ? 'Unsorted' : brainDumpCategory?.replace('_', ' ') || 'Unsorted'})`
      );
    } else {
      const triggerClock = parsed.triggerAtMs
        ? new Date(parsed.triggerAtMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : null;
      const dueClock = new Date(parsed.dueAtMs).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
      hints.push(
        scopeForDesc === 'month'
          ? 'This month'
          : scopeForDesc === 'week'
          ? 'This week'
          : todayMode === 'before_time'
          ? parsed.triggerMode === 'advance' && triggerClock
            ? `Alert at ${triggerClock} · Before ${dueClock}`
            : `At ${dueClock} · every ${repeatFrequencyMinutes}m`
          : 'Anytime today'
      );
    }
    if (itemType === 'counted' && parsed.targetCount) {
      hints.push(`Counted 0/${parsed.targetCount}`);
    } else if (itemType === 'plan_ahead') {
      const leadList = parsed.leadTimesDays?.length ? parsed.leadTimesDays : [parsed.leadDaysBefore ?? 5, 2, 0];
      hints.push(`Plan ahead (${leadList.map((d) => (d === 0 ? 'due day' : `${d}d`)).join(', ')})`);
    } else if (itemType === 'repeating' && destination !== 'routines') {
      hints.push(`Repeating (${parsed.recurrence || 'daily'})`);
    }

    // For a single clean deadline/reminder phrase (like "Pray by 8:45 PM"), prefer Dot's natural cleaned phrasing if concise
    const conciseNatural =
      pieces.length === 1 &&
      piece.length <= 64 &&
      !/[;,]/.test(piece) &&
      !/\b(?:remind me|don'?t forget|set a reminder|every \d|every (?:one|two|three|four|five|ten|fifteen|twenty|thirty))\b/i.test(
        piece
      ) &&
      /\b(?:by|before|at)\s+\d{1,2}/i.test(piece)
        ? capitalizeSentence(piece)
        : undefined;

    const hasExplicitDateTime = Boolean(
      todayMode === 'before_time' ||
        itemType === 'plan_ahead' ||
        (parsed.matchedPhrase && parsed.confidence === 'high')
    );
    const hasAnytimeExplicit = /\b(anytime\s+today|anytime)\b/i.test(lower);
    const needsTimeClarification = Boolean(
      explicitReminder && destination === 'today' && !hasExplicitDateTime && !hasAnytimeExplicit
    );
    const classification: ClassificationKind = needsTimeClarification
      ? 'reminder'
      : inferClassificationKind({
          text: piece,
          destination,
          todayMode,
          itemType,
          brainDumpCategory,
        });
    const dt = new Date(parsed.dueAtMs);
    const routineTimeOfDay =
      destination === 'routines'
        ? hasExplicitDateTime
          ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
          : '08:00'
        : undefined;
    const routineIntervalMinutes =
      destination === 'routines' ? parsed.repeatFrequencyMinutes ?? 15 : undefined;

    return {
      tempId: `dot_${nowMs}_${idx}`,
      destination,
      classification,
      brainDumpCategory,
      title: conciseNatural || parsed.title || capitalizeSentence(piece),
      todayMode,
      repeatFrequencyMinutes,
      routineTimeOfDay,
      routineIntervalMinutes,
      itemType,
      targetCount: parsed.targetCount,
      recurrence: parsed.recurrence ?? 'none',
      leadDaysBefore: parsed.leadDaysBefore,
      leadTimesDays: parsed.leadTimesDays,
      reminderMode: parsed.reminderMode ?? 'once',
      dueAtMs: parsed.dueAtMs,
      dueAtIso: parsed.dueAtIso,
      hasExplicitDateTime,
      needsTimeClarification,
      triggerAtMs: parsed.triggerAtMs,
      deadlineAtMs: parsed.deadlineAtMs,
      triggerMode: parsed.triggerMode,
      isVital: parsed.isVital,
      notes: parsed.notes,
      explanation: hints.join(' · '),
      uncertainReason:
        preCleaned.clarificationQuestion ??
        (needsTimeClarification ? 'Pick a reminder time or keep anytime today' : undefined),
      selected: true,
    };
  });
}

function detectYesNoClarification(
  cleanedText: string,
  items: DotCandidateItem[]
): DotClarificationPrompt | undefined {
  if (items.length !== 1) return undefined;
  const item = items[0];
  const lower = cleanedText.toLowerCase();

  // Never interrupt explicit Brain Dump commands or explicit timed/routine captures
  if (/\bbrain\s*dump\b/i.test(lower)) return undefined;
  if (item.destination === 'routines' || hasExplicitRoutineCue(lower)) return undefined;
  if (item.destination === 'today' && item.todayMode === 'before_time') return undefined;

  const explicitDumpCat = inferBrainDumpCategory(lower);

  // Ambiguous "before this week runs out" / "this week" paired with personal care/self-care intent
  if (
    item.destination === 'week' &&
    explicitDumpCat === 'self_care'
  ) {
    const cardLabel = BRAIN_DUMP_CARD_LABELS.self_care;
    return {
      question: `Should I add "${item.title}" to "${cardLabel}" in your Brain Dump?`,
      suggestedTitle: item.title,
      suggestedDestination: 'brain_dump',
      suggestedBrainDumpCategory: 'self_care',
    };
  }

  // Standalone open-ended utterance without explicit scope, time, or destination command
  const hasExplicitPlaceCue = /\b(?:today|this\s+week|this\s+month|every|routine|habit)\b/i.test(
    lower
  );
  if (
    !hasExplicitPlaceCue &&
    item.itemType === 'one_off' &&
    item.destination === 'brain_dump'
  ) {
    const cat = item.brainDumpCategory ?? 'unsorted';
    if (cat !== 'unsorted') {
      const cardLabel = BRAIN_DUMP_CARD_LABELS[cat];
      return {
        question: `Should I add "${item.title}" to "${cardLabel}" in your Brain Dump?`,
        suggestedTitle: item.title,
        suggestedDestination: 'brain_dump',
        suggestedBrainDumpCategory: cat,
      };
    }
    return {
      question: `Should I add "${item.title}" to Today or keep it in your Brain Dump?`,
      suggestedTitle: item.title,
      suggestedDestination: 'today',
    };
  }

  return undefined;
}

export function interpretCaptureOffline(
  rawInput: string,
  nowMs: number = Date.now()
): DotDraftState {
  const cleaned = cleanSpokenDictationOffline(rawInput);
  const items = splitRambleOffline(
    cleaned.cleanedText || rawInput,
    nowMs,
    hasExplicitReminderIntent(rawInput)
  );
  const missingTimeItem = items.find((it) => it.needsTimeClarification);
  const yesNoClarification =
    cleaned.clarificationQuestion || missingTimeItem
      ? undefined
      : detectYesNoClarification(cleaned.cleanedText || rawInput, items);

  // If yesNoClarification prefers Brain Dump self_care or Today, align default item preview
  if (yesNoClarification) {
    items[0] = {
      ...items[0],
      destination: yesNoClarification.suggestedDestination,
      brainDumpCategory: yesNoClarification.suggestedBrainDumpCategory,
    };
  }

  const clarificationQuestion =
    cleaned.clarificationQuestion ??
    (missingTimeItem ? `When should I remind you about "${missingTimeItem.title}"?` : undefined);

  const dotNote = cleaned.clarificationQuestion
    ? 'I picked the most likely time — please check'
    : missingTimeItem
    ? 'Pick a time or choose anytime today'
    : yesNoClarification
    ? 'Quick check before I save this'
    : 'I cleaned this up for you';
  return {
    rawTranscript: cleaned.rawText,
    cleanedTranscript: cleaned.cleanedText || rawInput.trim(),
    dotNote,
    clarificationQuestion,
    suggestedOptions: cleaned.suggestedOptions,
    yesNoClarification,
    items,
    source: 'rule',
  };
}

export function formatExactTime(ms: number, nowMs: number = Date.now()): string {
  const target = new Date(ms);
  const now = new Date(nowMs);

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDiff = Math.round((startOfTarget - startOfToday) / 86_400_000);

  const timeStr = target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (dayDiff === 0) return `Today · ${timeStr}`;
  if (dayDiff === 1) return `Tomorrow · ${timeStr}`;
  if (dayDiff === -1) return `Yesterday · ${timeStr}`;

  const dateStr = target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${dateStr} · ${timeStr}`;
}

const EXPLICIT_CAPTURE_COMMAND_REGEX =
  /\b(?:remind me|set a reminder|remember to|don'?t forget to|note to self|add\s+.+\s+to\s+(?:brain\s*dump|today|this\s+week|this\s+month|my\s+week|my\s+month|routines?)|put\s+.+\s+(?:in|on)\s+(?:brain\s*dump|today))\b/i;

const EXPLICIT_TIME_COMMAND_REGEX =
  /\b(?:at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|by\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|before\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|in\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|half\s+an?)\s+(?:minutes?|mins?|hours?|hrs?)|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)\s+(?:minutes?|mins?|hours?|hrs?)\s+(?:(?:tired|tried|tied|time)\s+)?(?:ahead|from\s+now)|every\s+(?:day|morning|night|week|month|\d+\s*(?:mins?|minutes?|hours?))|tomorrow\s+(?:at|morning|afternoon|evening|night))\b/i;

const CONVERSATIONAL_CHAT_REGEX =
  /^(?:hey\s+(?:grow\s+ai|dot)[\s,]+|(?:grow\s+ai|dot)[\s,]+)?(?:help\s+me\b|can\s+you\b|could\s+you\b|would\s+you\b|will\s+you\b|what\s+(?:should|can|do|is|are|was|were|would)\b|how\s+(?:do|can|should|would|to)\b|why\s+(?:do|did|is|are|am)\b|who\s+is\b|when\s+(?:is|should|was|do)\b|where\s+(?:is|can|should)\b|explain\b|draft\b|write\s+(?:me|a|an|this)\b|rewrite\b|polish\b|summarize\b|summarise\b|give\s+me\s+(?:advice|tips|ideas)\b|talk\s+to\s+me\b|suggest\b|brainstorm\b|solve\b|calculate\b|tell\s+me\b|i\s+(?:feel|am\s+feeling|'m\s+feeling)\b|i'?m\s+(?:stressed|anxious|overwhelmed|tired|sad|stuck|low|nervous|worried)\b)/i;

/**
 * Classifies whether a user utterance should route to Dot's task/reminder capture flow
 * or open the conversational "Ask Dot" assistant drawer.
 * Explicit task/reminder commands always stay on 'capture' so existing workflows never regress.
 */
export function classifyCaptureIntentOffline(rawInput: string): CaptureIntent {
  const clean = rawInput.trim();
  if (!clean) return 'capture';

  if (EXPLICIT_CAPTURE_COMMAND_REGEX.test(clean)) {
    return 'capture';
  }

  // Questions or conversational assistance without explicit reminder scheduling go to Ask Dot
  if (clean.endsWith('?') && !EXPLICIT_TIME_COMMAND_REGEX.test(clean)) {
    return 'chat';
  }

  if (CONVERSATIONAL_CHAT_REGEX.test(clean) && !EXPLICIT_TIME_COMMAND_REGEX.test(clean)) {
    return 'chat';
  }

  // Mid-sentence explicit help/drafting prompts like "I got an angry message, help me reply"
  if (
    /\b(?:help\s+me\s+(?:draft|write|reply|figure|plan|understand|solve)|what\s+should\s+i\s+(?:do|focus|say|reply)|give\s+me\s+advice)\b/i.test(
      clean
    ) &&
    !EXPLICIT_TIME_COMMAND_REGEX.test(clean)
  ) {
    return 'chat';
  }

  return 'capture';
}

const DESTINATION_SPOKEN_LABELS: Record<DotDestination, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  routines: 'Routines',
  brain_dump: 'Brain Dump',
};

export function formatPersonalizedConfirmation(
  preferredName: string | undefined | null,
  items: Array<{
    title: string;
    destination?: DotDestination;
    todayMode?: TodayMode;
    dueAtMs?: number;
    triggerAtMs?: number;
    deadlineAtMs?: number;
    triggerMode?: TriggerMode;
  }>,
  tone: DotTone = 'gentle',
  nowMs?: number
): string {
  const firstName = preferredName?.trim().split(/\s+/)[0];
  const nameComma = firstName ? `, ${firstName}` : '';

  if (items.length === 0) {
    return firstName ? `All saved, ${firstName}.` : 'All saved.';
  }

  if (items.length === 1) {
    const item = items[0];
    const destLabel = item.destination ? DESTINATION_SPOKEN_LABELS[item.destination] : 'your planner';

    if (
      item.destination === 'today' &&
      item.todayMode === 'before_time' &&
      typeof item.dueAtMs === 'number' &&
      Number.isFinite(item.dueAtMs)
    ) {
      const deadlineMs = item.deadlineAtMs ?? item.dueAtMs;
      const alertMs =
        item.triggerMode === 'advance' && typeof item.triggerAtMs === 'number'
          ? item.triggerAtMs
          : item.dueAtMs;
      const timeText = new Date(deadlineMs).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
      });
      const alertText = new Date(alertMs).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
      });

      if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
        const countdown = alertMs > nowMs ? formatRelativeCountdown(alertMs, nowMs) : '';
        const countdownSuffix = countdown ? `—that's ${countdown}` : '';
        const namePart = firstName ? ` ${firstName}` : '';
        if (item.triggerMode === 'advance' && alertMs < deadlineMs) {
          return `Done${namePart}, I'll alert you at ${alertText} before your ${timeText} deadline${countdownSuffix}.`;
        }
        return `Done${namePart}, I've set your reminder to ${item.title.toLowerCase()} at ${timeText}${countdownSuffix}.`;
      }

      if (tone === 'direct') {
        return `Set${nameComma}. ${item.title} at ${timeText}.`;
      }
      if (tone === 'focused') {
        return `Got it${nameComma}. Reminder set for ${timeText}: ${item.title}.`;
      }
      return `Okay${nameComma}, I've set a reminder for ${timeText}. You're all set.`;
    }

    if (tone === 'direct') {
      return `Saved${nameComma}. ${item.title} is in ${destLabel}.`;
    }
    if (tone === 'focused') {
      return `Locked in${nameComma}: ${item.title} for ${destLabel}.`;
    }
    return `Got it${nameComma}! I added ${item.title} to ${destLabel} for you.`;
  }

  if (tone === 'direct') {
    return `Saved ${items.length} items${nameComma}.`;
  }
  if (tone === 'focused') {
    return `All set${nameComma} — ${items.length} items added to your plan.`;
  }
  return `Got it${nameComma}! I saved all ${items.length} items to your planner.`;
}

export function classifyDotChatFailure(
  isNavigatorOnline: boolean,
  preferredName?: string | null
): { isOffline: boolean; isError: boolean; content: string; spokenReply: string } {
  const firstName = preferredName?.trim().split(/\s+/)[0];
  if (!isNavigatorOnline) {
    const offlineContent = firstName
      ? `You appear to be offline right now, ${firstName}. Once you're back online, tap below to send this to Grow AI.`
      : `You appear to be offline right now. Once you're back online, tap below to send this to Grow AI.`;
    return {
      isOffline: true,
      isError: true,
      content: offlineContent,
      spokenReply: offlineContent,
    };
  }
  const retryText = "I didn't catch that—tap to retry.";
  return {
    isOffline: false,
    isError: true,
    content: retryText,
    spokenReply: "I didn't catch that. Tap to retry.",
  };
}

export function buildCaptureDraftSpokenText(
  draft: Pick<DotDraftState, 'items' | 'clarificationQuestion' | 'dotNote'>,
  nowMs: number = Date.now()
): string {
  if (draft.clarificationQuestion && draft.clarificationQuestion.trim()) {
    return draft.clarificationQuestion.trim();
  }
  if (draft.items.length === 1) {
    const item = draft.items[0];
    if (
      item.destination === 'today' &&
      item.todayMode === 'before_time' &&
      typeof item.dueAtMs === 'number' &&
      Number.isFinite(item.dueAtMs)
    ) {
      return `I heard ${item.title}, ${formatExactTime(item.dueAtMs, nowMs)}. Tap Save when you're ready.`;
    }
    return `Got it: ${item.title}. Review and tap Save when you're ready.`;
  }
  if (draft.items.length > 1) {
    return `I organized ${draft.items.length} items for you. Review them and tap Save when you're ready.`;
  }
  return draft.dotNote?.trim() || '';
}

export function refinePhotoCandidateItems(
  items: DotCandidateItem[],
  nowMs: number = Date.now(),
  tz?: TimeZoneOptions
): DotCandidateItem[] {
  return items.map((item) => {
    const combinedText = `${item.title} ${item.notes ?? ''}`.trim();
    const repaired = repairSpeechTimeArtifacts(combinedText).text || combinedText;
    const det = parseDeterministicTime(repaired, nowMs, tz);
    const looksLikeReminder =
      item.classification === 'reminder' || hasExplicitReminderIntent(repaired);

    let next: DotCandidateItem = { ...item };

    if (det.dueAtMs !== null) {
      const dueMs = det.dueAtMs;
      const shouldPromoteFromBrainDump = next.destination === 'brain_dump';
      const nextDestination = shouldPromoteFromBrainDump ? 'today' : next.destination;
      const nextTodayMode =
        nextDestination === 'today' ? 'before_time' : next.todayMode;
      const nextFreq =
        nextTodayMode === 'before_time'
          ? det.relativeMinutes !== null && det.relativeMinutes >= 1 && det.relativeMinutes < 30
            ? det.relativeMinutes
            : next.repeatFrequencyMinutes ?? 30
          : next.repeatFrequencyMinutes;

      next = {
        ...next,
        destination: nextDestination,
        brainDumpCategory: nextDestination === 'brain_dump' ? next.brainDumpCategory : undefined,
        classification:
          shouldPromoteFromBrainDump && next.classification === 'personal_note'
            ? looksLikeReminder
              ? 'reminder'
              : 'task'
            : next.classification,
        todayMode: nextTodayMode,
        dueAtMs: !next.hasExplicitDateTime || !next.dueAtMs ? dueMs : next.dueAtMs,
        dueAtIso:
          !next.hasExplicitDateTime || !next.dueAtMs
            ? new Date(dueMs).toISOString()
            : next.dueAtIso,
        triggerAtMs:
          !next.hasExplicitDateTime || !next.triggerAtMs ? dueMs : next.triggerAtMs,
        deadlineAtMs:
          !next.hasExplicitDateTime || !next.deadlineAtMs ? dueMs : next.deadlineAtMs,
        triggerMode: next.triggerMode ?? (det.hasDeadlineCue ? 'advance' : 'exact'),
        hasExplicitDateTime: true,
        needsTimeClarification: false,
        repeatFrequencyMinutes: nextFreq,
      };
    } else if (
      looksLikeReminder &&
      !next.hasExplicitDateTime &&
      !/\b(anytime\s+today|anytime)\b/i.test(repaired)
    ) {
      const nextDestination =
        next.destination === 'week' || next.destination === 'month' ? next.destination : 'today';
      next = {
        ...next,
        destination: nextDestination,
        classification: 'reminder',
        brainDumpCategory: undefined,
        todayMode: nextDestination === 'today' ? 'anytime' : next.todayMode,
        needsTimeClarification: true,
        uncertainReason: next.uncertainReason || 'Pick a reminder time or keep anytime today',
      };
    }

    return next;
  });
}

export function parsePhotoSummaryItemsOffline(
  summaryText: string,
  nowMs: number = Date.now(),
  defaultDestination: 'today' | 'brain_dump' = 'today',
  tz?: TimeZoneOptions
): DotCandidateItem[] {
  const lines = summaryText
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]+|\d+[.)]|\[[ xX]?\])\s*/, '').trim())
    .filter((line) => line.length >= 2);

  if (lines.length === 0) return [];

  const extracted: DotCandidateItem[] = [];
  for (const line of lines) {
    const pieces = splitRambleOffline(line, nowMs, hasExplicitReminderIntent(line));
    for (const p of pieces) {
      let adjusted = { ...p, tempId: `dot_img_${nowMs}_${extracted.length}` };
      if (
        !adjusted.hasExplicitDateTime &&
        !adjusted.needsTimeClarification &&
        defaultDestination === 'today' &&
        adjusted.destination === 'brain_dump' &&
        !adjusted.brainDumpCategory?.match(/^(top_priority|top3|contact|schedule|learn|create|quick|self_care)$/)
      ) {
        adjusted = {
          ...adjusted,
          destination: 'today',
          classification: 'task',
          brainDumpCategory: undefined,
          todayMode: 'anytime',
        };
      }
      extracted.push(adjusted);
    }
  }

  return refinePhotoCandidateItems(extracted.slice(0, 10), nowMs, tz);
}


