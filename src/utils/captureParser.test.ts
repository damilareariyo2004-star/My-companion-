import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCaptureDraftSpokenText,
  classifyCaptureIntentOffline,
  classifyDotChatFailure,
  cleanSpokenDictationOffline,
  formatExactTime,
  formatPersonalizedConfirmation,
  interpretCaptureOffline,
  parseCaptureOffline,
  parsePhotoSummaryItemsOffline,
  refinePhotoCandidateItems,
  splitRambleOffline,
} from './captureParser';
import {
  buildDotVoicePreviewLine,
  isRawPcmMimeType,
  wrapPcmBytesAsWav,
} from '../services/dotVoice';
import { computeScaledDimensions, isSupportedImageFile } from './imageCompress';

const BASE_NOW = new Date(2026, 10, 24, 12, 30, 0, 0).getTime(); // Nov 24, 2026 12:30 PM

test('parses "remind me in 1 hour to finish my design" accurately', () => {
  const parsed = parseCaptureOffline('remind me in 1 hour to finish my design', BASE_NOW);
  assert.equal(parsed.title, 'Finish my design');
  assert.equal(parsed.dueAtMs, BASE_NOW + 60 * 60_000);
  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.source, 'rule');
  assert.equal(parsed.scope, 'today');
  assert.equal(parsed.itemType, 'one_off');
});

test('parses "tomorrow at 7am take blood pressure pill" accurately', () => {
  const parsed = parseCaptureOffline('tomorrow at 7am take blood pressure pill', BASE_NOW);
  const expected = new Date(2026, 10, 25, 7, 0, 0, 0).getTime();
  assert.equal(parsed.dueAtMs, expected);
  assert.equal(parsed.title, 'Take blood pressure pill');
  assert.equal(parsed.confidence, 'high');
});

test('parses "in 25 mins call plumber" and "in half an hour check oven"', () => {
  const p1 = parseCaptureOffline('in 25 mins call plumber', BASE_NOW);
  assert.equal(p1.dueAtMs, BASE_NOW + 25 * 60_000);
  assert.equal(p1.title, 'Call plumber');

  const p2 = parseCaptureOffline('in half an hour check oven', BASE_NOW);
  assert.equal(p2.dueAtMs, BASE_NOW + 30 * 60_000);
  assert.equal(p2.title, 'Check oven');
});

test('flags vital tasks and complex sentences for Gemini refinement', () => {
  const complex = parseCaptureOffline('vital remind me two hours before my flight tomorrow if traffic is bad', BASE_NOW);
  assert.equal(complex.isVital, true);
  assert.equal(complex.confidence, 'low');
});

test('detects counted items like "reach out to 2 people this week"', () => {
  const parsed = parseCaptureOffline('reach out to 2 people this week', BASE_NOW);
  assert.equal(parsed.scope, 'week');
  assert.equal(parsed.itemType, 'counted');
  assert.equal(parsed.targetCount, 2);
});

test('detects plan-ahead monthly items with notes and lead days', () => {
  const parsed = parseCaptureOffline('give my pastor 5,000 naira monthly', BASE_NOW);
  assert.equal(parsed.scope, 'month');
  assert.equal(parsed.itemType, 'plan_ahead');
  assert.equal(parsed.recurrence, 'monthly');
  assert.equal(parsed.leadDaysBefore, 5);
  assert.equal(parsed.reminderMode, 'daily_until_done');
  assert.ok(parsed.notes?.includes('5,000 naira'));
});

test('splits multi-item voice rambles across Today, Week, Month, and Brain Dump for unclear notes', () => {
  const items = splitRambleOffline(
    'Call dentist today at 4pm; reach out to 2 people this week; give my pastor 5,000 naira monthly; buy new sketchbook',
    BASE_NOW
  );
  assert.equal(items.length, 4);
  assert.equal(items[0].destination, 'today');
  assert.equal(items[0].todayMode, 'before_time');
  assert.equal(items[0].itemType, 'one_off');
  assert.equal(items[1].destination, 'week');
  assert.equal(items[1].itemType, 'counted');
  assert.equal(items[1].targetCount, 2);
  assert.equal(items[2].destination, 'month');
  assert.equal(items[2].itemType, 'plan_ahead');
  assert.equal(items[2].recurrence, 'monthly');
  assert.deepEqual(items[2].leadTimesDays, [5, 2, 0]);
  assert.equal(items[3].destination, 'brain_dump');
  assert.equal(items[3].brainDumpCategory, 'unsorted');
});

test('parses "before 3 PM" deadline with custom frequency and "anytime today"', () => {
  const beforeItem = parseCaptureOffline('finish my design before 3 PM every 15 min', BASE_NOW);
  assert.equal(beforeItem.scope, 'today');
  assert.equal(beforeItem.todayMode, 'before_time');
  assert.equal(beforeItem.repeatFrequencyMinutes, 15);
  assert.equal(beforeItem.title, 'Finish my design');
  assert.equal(beforeItem.dueAtMs, new Date(2026, 10, 24, 15, 0, 0, 0).getTime());

  const anytimeItem = parseCaptureOffline('tidy workspace today', BASE_NOW);
  assert.equal(anytimeItem.scope, 'today');
  assert.equal(anytimeItem.todayMode, 'anytime');
});

test('cleans fillers and self-corrections keeping final intent and Dot title without inventing details', () => {
  const cleaned = cleanSpokenDictationOffline('um uh pray at 7 no no sorry pray by 845 pm');
  assert.equal(cleaned.cleanedText, 'Pray by 8:45 PM');
  assert.equal(cleaned.hadCorrections, true);
  assert.equal(cleaned.clarificationQuestion, undefined);

  const interpreted = interpretCaptureOffline('um uh pray at 7 no no sorry pray by 8:45 pm', BASE_NOW);
  assert.equal(interpreted.cleanedTranscript, 'Pray by 8:45 PM');
  assert.equal(interpreted.items[0].title, 'Pray by 8:45 PM');
  assert.equal(interpreted.clarificationQuestion, undefined);
  assert.equal(interpreted.items[0].dueAtMs, new Date(2026, 10, 24, 20, 45, 0, 0).getTime());
});

test('sets 5-minute reminders and word-number frequencies without falling back to 30-minute default', () => {
  const fiveMin = parseCaptureOffline('Remind me in five minutes to stretch', BASE_NOW);
  assert.equal(fiveMin.dueAtMs, BASE_NOW + 5 * 60_000);
  assert.equal(fiveMin.todayMode, 'before_time');
  assert.equal(fiveMin.repeatFrequencyMinutes, 5);
  assert.equal(fiveMin.title, 'Stretch');

  const everyFive = parseCaptureOffline('finish slides before 3 PM every five minutes', BASE_NOW);
  assert.equal(everyFive.repeatFrequencyMinutes, 5);
});

test('flags genuinely ambiguous times with a clarification question and stays silent when clear', () => {
  const ambiguous = interpretCaptureOffline('pray by 8:45', BASE_NOW);
  assert.ok(ambiguous.clarificationQuestion?.includes('8:45 AM or 8:45 PM'));
  assert.deepEqual(ambiguous.suggestedOptions, ['8:45 AM', '8:45 PM']);

  const clear = interpretCaptureOffline('pray by 8:45 PM', BASE_NOW);
  assert.equal(clear.clarificationQuestion, undefined);
});

test('formats exact time labels for today and tomorrow', () => {
  const todayLabel = formatExactTime(BASE_NOW + 3_600_000, BASE_NOW);
  assert.ok(todayLabel.startsWith('Today · '));

  const tomorrowLabel = formatExactTime(new Date(2026, 10, 25, 7, 0, 0, 0).getTime(), BASE_NOW);
  assert.ok(tomorrowLabel.startsWith('Tomorrow · '));
});

test('routes task/reminder commands to capture and questions/advice to Ask Dot chat', () => {
  assert.equal(classifyCaptureIntentOffline('Remind me to eat at 11 AM'), 'capture');
  assert.equal(classifyCaptureIntentOffline('Add call Sarah to Brain Dump'), 'capture');
  assert.equal(classifyCaptureIntentOffline('Pray by 8:45 PM'), 'capture');
  assert.equal(classifyCaptureIntentOffline('Buy milk'), 'capture');

  assert.equal(classifyCaptureIntentOffline('Help me draft this email to my boss'), 'chat');
  assert.equal(classifyCaptureIntentOffline('I feel overwhelmed today, what should I focus on?'), 'chat');
  assert.equal(classifyCaptureIntentOffline('Can you explain how to prioritize my week?'), 'chat');
  assert.equal(classifyCaptureIntentOffline('What are three quick wins I can finish right now?'), 'chat');
});

test('formats personalized spoken confirmations respecting name, tone, and timed reminder time', () => {
  const gentle = formatPersonalizedConfirmation(
    'Jimmy Okoro',
    [{ title: 'Eat lunch', destination: 'today' }],
    'gentle'
  );
  assert.equal(gentle, 'Got it, Jimmy! I added Eat lunch to Today for you.');

  const timedGentle = formatPersonalizedConfirmation(
    'Jimmy Okoro',
    [
      {
        title: 'Take break',
        destination: 'today',
        todayMode: 'before_time',
        dueAtMs: new Date(2026, 10, 24, 11, 45, 0, 0).getTime(),
      },
    ],
    'gentle'
  );
  assert.equal(timedGentle, "Okay, Jimmy, I've set a reminder for 11:45 AM. You're all set.");

  const direct = formatPersonalizedConfirmation(
    'Jimmy',
    [{ title: 'Call Sarah', destination: 'brain_dump' }],
    'direct'
  );
  assert.equal(direct, 'Saved, Jimmy. Call Sarah is in Brain Dump.');
});

test('distinguishes online API errors from true offline state in Ask Dot chat', () => {
  const onlineErr = classifyDotChatFailure(true, 'Jimmy');
  assert.equal(onlineErr.isOffline, false);
  assert.equal(onlineErr.isError, true);
  assert.equal(onlineErr.content, "I didn't catch that—tap to retry.");
  assert.ok(!onlineErr.content.toLowerCase().includes('offline'));

  const offlineErr = classifyDotChatFailure(false, 'Jimmy');
  assert.equal(offlineErr.isOffline, true);
  assert.equal(offlineErr.isError, true);
  assert.ok(offlineErr.content.includes('offline'));
});

test('builds personalized Grow AI voice preview greeting', () => {
  assert.equal(
    buildDotVoicePreviewLine('Jimmy Okoro'),
    "Hey Jimmy, I'm Grow AI. Ready to make today feel calm and clear?"
  );
  assert.equal(
    buildDotVoicePreviewLine(),
    "Hey there, I'm Grow AI. Ready to make today feel calm and clear?"
  );
});

test('imageCompress helpers validate image types and scale large dimensions proportionally', () => {
  assert.equal(isSupportedImageFile({ type: 'image/jpeg', name: 'notes.jpg' }), true);
  assert.equal(isSupportedImageFile({ type: '', name: 'page.PNG' }), true);
  assert.equal(isSupportedImageFile({ type: 'application/pdf', name: 'doc.pdf' }), false);

  assert.deepEqual(computeScaledDimensions(2800, 1400, 1400), { width: 1400, height: 700 });
  assert.deepEqual(computeScaledDimensions(800, 600, 1400), { width: 800, height: 600 });
});

test('repairs speech-to-text "three minute tired ahead" and parses 3-minute reminders deterministically', async () => {
  const { repairSpeechTimeArtifacts, parseDeterministicTime } = await import('./timeParser');

  const rep1 = repairSpeechTimeArtifacts('set a reminder for three minute tired ahead');
  assert.equal(rep1.text, 'set a reminder in 3 minutes');

  const rep2 = repairSpeechTimeArtifacts('I feel tired right now');
  assert.equal(rep2.text, 'I feel tired right now');

  const draft = interpretCaptureOffline('set a reminder for three minute tired ahead', BASE_NOW);
  assert.equal(draft.cleanedTranscript, 'Reminder in 3 minutes');
  assert.equal(draft.items[0].destination, 'today');
  assert.equal(draft.items[0].classification, 'reminder');
  assert.equal(draft.items[0].todayMode, 'before_time');
  assert.equal(draft.items[0].triggerMode, 'exact');
  assert.equal(draft.items[0].repeatFrequencyMinutes, 3);
  assert.equal(draft.items[0].hasExplicitDateTime, true);
  assert.equal(draft.items[0].dueAtMs, BASE_NOW + 3 * 60_000);

  const exactAhead = parseCaptureOffline('set a reminder for 3 minutes ahead to drink water', BASE_NOW);
  assert.equal(exactAhead.dueAtMs, BASE_NOW + 3 * 60_000);
  assert.equal(exactAhead.title, 'Drink water');
  assert.equal(exactAhead.todayMode, 'before_time');
  assert.equal(exactAhead.repeatFrequencyMinutes, 3);

  // Device timezone offset test (e.g. UTC+1 -> timezoneOffsetMinutes = -60)
  const utcNow = Date.UTC(2026, 10, 24, 15, 0, 0); // 16:00 in UTC+1
  const at440 = parseDeterministicTime('call Alex at 4:40', utcNow, { timezoneOffsetMinutes: -60 });
  assert.equal(at440.dueAtMs, Date.UTC(2026, 10, 24, 15, 40, 0)); // 16:40 UTC+1 === 15:40 UTC
});

test('asks for a time when a reminder has no time instead of saving as personal_note anytime today', () => {
  const draft = interpretCaptureOffline('set a reminder to call Mom', BASE_NOW);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].destination, 'today');
  assert.equal(draft.items[0].classification, 'reminder');
  assert.equal(draft.items[0].hasExplicitDateTime, false);
  assert.equal(draft.items[0].needsTimeClarification, true);
  assert.ok(draft.clarificationQuestion?.includes('When should I remind you about'));
});

test('wraps raw PCM Gemini TTS audio into valid RIFF WAV headers and builds spoken capture prompts', () => {
  assert.equal(isRawPcmMimeType('audio/L16;codec=pcm;rate=24000'), true);
  assert.equal(isRawPcmMimeType('audio/pcm;rate=16000'), true);
  assert.equal(isRawPcmMimeType('audio/wav'), false);

  const pcm = new Uint8Array([1, 2, 3, 4]);
  const wav = wrapPcmBytesAsWav(pcm, 'audio/L16;codec=pcm;rate=24000');
  assert.equal(wav.byteLength, 48);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint32(40, true), 4);

  const timedDraft = interpretCaptureOffline('remind me in 3 minutes to stretch', BASE_NOW);
  const spokenTimed = buildCaptureDraftSpokenText(timedDraft, BASE_NOW);
  assert.ok(spokenTimed.includes('Stretch'));
  assert.ok(spokenTimed.includes('12:33 PM'));

  const clarificationDraft = interpretCaptureOffline('set a reminder to call Mom', BASE_NOW);
  assert.equal(
    buildCaptureDraftSpokenText(clarificationDraft, BASE_NOW),
    clarificationDraft.clarificationQuestion
  );
});

test('extracts separate photo-note items with exact times in device timezone and preserves undated notes', () => {
  const photoText = [
    '- Call dentist at 4:40 PM',
    '- Submit slides tomorrow at 9:00 AM',
    '- Buy watercolor sketchpad',
    '- Set a reminder to email Sarah',
  ].join('\n');

  const items = parsePhotoSummaryItemsOffline(photoText, BASE_NOW, 'today');
  assert.equal(items.length, 4);

  assert.equal(items[0].destination, 'today');
  assert.equal(items[0].todayMode, 'before_time');
  assert.equal(items[0].hasExplicitDateTime, true);
  assert.equal(items[0].dueAtMs, new Date(2026, 10, 24, 16, 40, 0, 0).getTime());

  assert.equal(items[1].destination, 'today');
  assert.equal(items[1].todayMode, 'before_time');
  assert.equal(items[1].hasExplicitDateTime, true);
  assert.equal(items[1].dueAtMs, new Date(2026, 10, 25, 9, 0, 0, 0).getTime());

  // Undated photo task keeps no invented time
  assert.equal(items[2].hasExplicitDateTime, false);
  assert.equal(items[2].todayMode, 'anytime');

  // Reminder on photo without time triggers clarification
  assert.equal(items[3].classification, 'reminder');
  assert.equal(items[3].needsTimeClarification, true);

  // refinePhotoCandidateItems upgrades unparsed AI-returned items deterministically
  const refined = refinePhotoCandidateItems(
    [
      {
        tempId: 'img_0',
        destination: 'brain_dump',
        classification: 'personal_note',
        brainDumpCategory: 'unsorted',
        title: 'Pick up meds at 5:15 PM',
        itemType: 'one_off',
        recurrence: 'none',
        reminderMode: 'daily_until_done',
        dueAtMs: BASE_NOW + 3_600_000,
        dueAtIso: new Date(BASE_NOW + 3_600_000).toISOString(),
        hasExplicitDateTime: false,
        isVital: false,
        selected: true,
      },
    ],
    BASE_NOW
  );
  assert.equal(refined[0].destination, 'today');
  assert.equal(refined[0].todayMode, 'before_time');
  assert.equal(refined[0].hasExplicitDateTime, true);
  assert.equal(refined[0].dueAtMs, new Date(2026, 10, 24, 17, 15, 0, 0).getTime());
});

