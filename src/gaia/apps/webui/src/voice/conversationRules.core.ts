// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The voice loop's text rules: wake word, quiet, stop words, yes/no and backchannels. No DOM, no stores. */

import { tEn } from '../i18n/translator';

const NO = /\b(no|nope|don'?t|do not|stop|cancel|deny|never ?mind)\b/i;
const YES = /\b(?:yes|yeah|yep|yup|sure(?: thing)?|of course|al(?:l ?)?right|ok|o k|okay|go ahead|do it|go for it|(?:allow|approve)(?: it)?)\b/gi;
/** What may come with a yes and change nothing: a filler, a courtesy, GAIA's name. */
const BESIDE_YES = /\b(?:u+m+|u+h+|er+m*|hey|please|thanks|thank you|gaia|gaya|gaea|gaiya|gaija|kaia|kaya|guya|gyah?)\b/gi;

/** A spoken answer to "yes or no?": true, false, or null when it was neither. A yes is the whole answer, never a word inside a longer one. */
export function yesOrNo(text: string): boolean | null {
    if (NO.test(text)) return false;
    const said = text.replace(/[\p{P}\s]+/gu, ' ');
    const besides = said.replace(YES, ' ');
    return besides !== said && besides.replace(BESIDE_YES, ' ').trim() === '' ? true : null;
}

const spokenWords = (text: string) =>
    text.toLowerCase().replace(/\bokay\b/g, 'ok').split(/[\s.,!?;:¿¡"()—–،؛؟-]+/).filter(Boolean);

/** Whether `text` is two or more words that stand together, in that order, in the question or its follow-up. */
function repeatsQuestion(text: string, spokenLines: readonly string[]): boolean {
    const said = spokenWords(text);
    if (said.length < 2) return false;
    const run = ` ${said.join(' ')} `;
    return [tEn('voice.askYesNo'), tEn('voice.yesOrNo'), ...spokenLines].some((line) => ` ${spokenWords(line).join(' ')} `.includes(run));
}

export interface HeardAnswer {
    text: string;
    /** The words began after GAIA finished asking. */
    afterSpeech: boolean;
    /** The request a yes could have allowed as the words began: its id, or its id, a NUL and its content. Null when none could be. */
    begunOn: string | null;
    /** The same, now that the words have ended. */
    now: string | null;
    /** The request GAIA asked about, when it has an id. */
    askedId?: string;
    /** GAIA's question and follow-up, as said in another language. */
    spokenLines?: readonly string[];
}

/**
 * What an utterance does to an open permission question, on the desktop and the phone. A no denies at any moment.
 * GAIA's own words are ignored. A yes allows only when it began after GAIA finished asking and the request she asked
 * about was on screen, unchanged and ready to allow, from its first word to its last; any other yes is refused.
 */
export function spokenApproval({ text, afterSpeech, begunOn, now, askedId, spokenLines = [] }: HeardAnswer): 'allow' | 'deny' | 'refused' | 'unclear' | 'ignore' {
    const answer = yesOrNo(text);
    if (answer === false) return 'deny';
    if (repeatsQuestion(text, spokenLines)) return 'ignore';
    if (answer === null) return 'unclear';
    const sameRequest = begunOn !== null && begunOn === now;
    const askedAbout = !askedId || now === askedId || !!now?.startsWith(`${askedId}\u0000`);
    return afterSpeech && sameRequest && askedAbout ? 'allow' : 'refused';
}

/** Words that mean yes or no in each UI language. `yesOrNo` reads only English so far; GAIA's spoken approval lines avoid all of these. */
export const ANSWER_WORDS: Record<'en' | 'de' | 'es-419' | 'pt-BR' | 'ar', { yes: readonly string[]; no: readonly string[] }> = {
    en: { yes: ['yes', 'yeah', 'yep', 'yup', 'sure', 'of course', 'alright', 'ok', 'okay', 'right', 'fine', 'go ahead', 'go on', 'go for it', 'do it', 'allow', 'approve'], no: ['no', 'nope', 'not', "don't", 'do not', 'stop', 'cancel', 'deny', 'never', 'wait', 'hold on'] },
    de: { yes: ['ja', 'jo', 'jawohl', 'ok', 'okay', 'klar', 'sicher', 'gern', 'gerne', 'genau', 'einverstanden', 'mach das', 'mach weiter', 'weitermachen', 'erlauben', 'erlaube'], no: ['nein', 'nee', 'nö', 'nicht', 'kein', 'keine', 'nie', 'niemals', 'stopp', 'stop', 'halt', 'warte', 'abbrechen', 'ablehnen'] },
    'es-419': { yes: ['sí', 'si', 'ok', 'okay', 'claro', 'dale', 'vale', 'bueno', 'adelante', 'hazlo', 'continúa', 'de acuerdo', 'permitir', 'permite'], no: ['no', 'nunca', 'tampoco', 'alto', 'detente', 'espera', 'cancela', 'cancelar', 'rechaza', 'rechazar'] },
    'pt-BR': { yes: ['sim', 'ok', 'okay', 'claro', 'certo', 'beleza', 'pode', 'isso mesmo', 'tudo bem', 'vá em frente', 'continue', 'permitir', 'permita'], no: ['não', 'nao', 'nunca', 'jamais', 'pare', 'espere', 'espera', 'cancela', 'cancelar', 'negar', 'recusar'] },
    ar: { yes: ['نعم', 'أجل', 'أيوه', 'ايوه', 'طيب', 'حسنا', 'تمام', 'موافق', 'أكيد', 'تابع', 'اسمح'], no: ['لا', 'كلا', 'لن', 'لم', 'ليس', 'توقف', 'انتظر', 'إلغاء', 'ارفض'] },
};

const QUIET = /\b(don'?t|do not|stop|quit|no need to) (respond|answer|reply|talk|speak|listen)(ing)?\b|\bnot talking to you\b|\b(be|stay|keep) quiet\b|\bignore (us|me|this|that)\b|\bgo (?:back )?to sleep\b|\bstand ?by\b|\bavoid speaking\b|\bgood ?night\b|\bgood ?bye\b|\bthat'?s all(?: for now)?\b|\bwe'?re done\b/i;
// Recognizers spell her name many ways, and sometimes fuse it with "hey" ("Hegaya").
const NAME = /\b(?:(?:hey|hi|hello|ok|okay|yo)[\s,]+)?(?:he|hey)?(?:gaia|gaya|gaea|gaiya|gaija|kaia|kaya|guya|gyah?)\b[\s,.!?:-]*/i;

/** A conversation stays open this long after GAIA last spoke; then she needs her name again. */
export const FOLLOW_UP_MS = 60_000;

/** Whether `text` asks GAIA to stay out of the conversation. */
export function asksForQuiet(text: string): boolean {
    return QUIET.test(text);
}

/** What follows GAIA's name (maybe nothing); null when she was not addressed. */
export function afterName(text: string): string | null {
    const hit = NAME.exec(text);
    return hit ? text.slice(hit.index + hit[0].length).trim() : null;
}

const STOP_LEAD = /^\W*(stop|wait|cancel|never ?mind|hold on|hang on|actually|no)\b[\s,.!-]*/i;

/** What follows a leading "stop" or "wait" (maybe nothing); null when `text` is not telling GAIA to stop. */
export function afterStopWord(text: string): string | null {
    const lead = STOP_LEAD.exec(text);
    if (!lead) return null;
    let rest = text.slice(lead[0].length);
    // "no, wait, stop" is still only a stop.
    for (let more = STOP_LEAD.exec(rest); more; more = STOP_LEAD.exec(rest)) rest = rest.slice(more[0].length);
    return rest.trim();
}

const IMAGE_PATH = /((?:[A-Za-z]:\\|\/)[^\n"<>|]*?\.(?:png|jpe?g|webp|gif))/i;

/** The picture a tool result names, if any. */
export function imageIn(result: string): string | undefined {
    return IMAGE_PATH.exec(result)?.[1];
}

const BACKCHANNELS = new Set(['yeah', 'yep', 'yes', 'ok', 'okay', 'right', 'sure', 'mhm', 'mm', 'hmm', 'uh', 'huh', 'i', 'see', 'got', 'it', 'cool', 'nice', 'great', 'wow', 'oh', 'ah']);
const FLOOR_WORDS = new Set(['stop', 'wait', 'no', 'hold', 'cancel', 'pause', 'quiet', 'enough']);

/** Whether `text` is only a listener's acknowledgment (mirrors gaia.voice.turns). */
export function isBackchannel(text: string): boolean {
    const tokens = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    if (tokens.length === 0 || tokens.length > 3) return false;
    if (tokens.some((t) => FLOOR_WORDS.has(t))) return false;
    return tokens.every((t) => BACKCHANNELS.has(t));
}
