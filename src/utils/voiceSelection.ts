import type { DotVoiceGender } from '../types/companion';

export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

const NOVELTY_OR_ROBOTIC_RE =
  /\b(espeak|albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|pipe organ|superstar|trinoids|whisper|wobble|zarvox|kathy|junior|ralph)\b/i;

const FEMALE_PRIORITY_NAMES = [
  'samantha',
  'ava',
  'nicky',
  'allison',
  'google us english',
  'google uk english female',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'serena',
  'kate',
  'martha',
  'aria',
  'jenny',
  'susan',
  'emma',
  'fiona',
  'zoe',
];

const MALE_PRIORITY_NAMES = [
  'daniel',
  'aaron',
  'google uk english male',
  'arthur',
  'alex',
  'oliver',
  'gordon',
  'rishi',
  'david',
  'mark',
  'james',
  'ryan',
  'guy',
  'christopher',
  'andrew',
  'fred',
];

const FEMALE_HINT_RE =
  /\b(female|woman|samantha|ava|nicky|allison|victoria|karen|moira|tessa|serena|kate|martha|aria|jenny|susan|emma|fiona|zoe|zira|sfg|tpf|iob)\b/i;

const MALE_HINT_RE =
  /\b(male|man|daniel|aaron|arthur|alex|oliver|gordon|rishi|david|mark|james|ryan|guy|christopher|andrew|fred|george|tpd|rjs)\b/i;

function scoreVoice(voice: VoiceLike, gender: DotVoiceGender): number {
  const nameLower = (voice.name || '').toLowerCase();
  const langLower = (voice.lang || '').toLowerCase();

  let score = 0;

  // Strongly prefer English voices
  if (langLower === 'en-us' || langLower === 'en_us') score += 45;
  else if (langLower === 'en-gb' || langLower === 'en_gb') score += 40;
  else if (langLower.startsWith('en')) score += 30;
  else score -= 80;

  // Penalize robotic / novelty system voices
  if (NOVELTY_OR_ROBOTIC_RE.test(nameLower)) score -= 120;
  if (/\bcompact\b/i.test(nameLower)) score -= 10;

  // Quality tiers across iOS Safari & Android Chrome
  if (/\b(enhanced|premium|natural|neural|siri)\b/i.test(nameLower)) score += 35;
  if (/\bgoogle\b/i.test(nameLower)) score += 28;
  if (voice.localService) score += 6;

  // Gender matching & priority rank
  const preferredList = gender === 'male' ? MALE_PRIORITY_NAMES : FEMALE_PRIORITY_NAMES;
  const preferredMatchIdx = preferredList.findIndex((token) => nameLower.includes(token));
  if (preferredMatchIdx !== -1) {
    score += 120 - preferredMatchIdx * 3;
  }

  if (gender === 'male') {
    if (MALE_HINT_RE.test(nameLower)) score += 40;
    if (FEMALE_HINT_RE.test(nameLower)) score -= 70;
  } else {
    if (FEMALE_HINT_RE.test(nameLower)) score += 40;
    if (MALE_HINT_RE.test(nameLower)) score -= 70;
  }

  return score;
}

export function selectBestBrowserVoice<T extends VoiceLike>(
  voices: T[],
  gender: DotVoiceGender
): T | null {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  const englishVoices = voices.filter((v) => /^en([-_]|$)/i.test(v.lang || ''));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  let best: T | null = null;
  let bestScore = -Infinity;

  for (const voice of pool) {
    const s = scoreVoice(voice, gender);
    if (s > bestScore) {
      bestScore = s;
      best = voice;
    }
  }

  return best;
}
