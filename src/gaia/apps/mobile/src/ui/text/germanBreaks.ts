// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The long German words that are wider than a line at large text sizes, with `|` where each may break.
const WORDS = `
    Da|ten|schutz ge|spei|cher|ten Nach|rich|ten
    Ant|wort|sta|tis|tik Ant|wor|ten Arbeits|spei|cher Auf|be|wah|ren auf|be|wahrst auf|ge|schnappt Auf|zeich|nun|gen Augen|sym|bol aus|ge|schal|tet
    Aus|ge|wo|gen Aus|füh|rungs|mo|dus Aus|las|tung aus|schal|ten Auto|ma|tisch Auto|ma|ti|sie|run|gen be|ant|wor|ten Be|ar|bei|ten Be|die|nungs|hil|fen
    be|nach|rich|tigt Be|nach|rich|ti|gun|gen Be|rech|ti|gun|gen Brow|ser|ver|laufs Chat|mo|del|le Chat|über|grei|fend chat|über|grei|fen|des
    Da|ten|schutz|er|klä|rung de|ak|ti|vie|ren Diag|no|se|zei|len Dik|tier|spra|chen Do|ku|ment|bib|lio|thek Do|ku|ment|su|che Durch|su|chen Dy|na|mi|sche
    Ein|bet|tungs|mo|dell ein|ge|rich|tet ein|ge|schränkt ein|schließ|lich Ein|stel|lun|gen Ent|wick|ler|mo|dus Er|in|ne|run|gen er|reich|bar
    Ex|pe|ri|men|tel|le Feh|ler|be|richt fehl|ge|schla|gen Frei|spre|chen ge|ant|wor|tet Ge|dächt|nis|zu|griff ge|schrie|ben Ge|schwin|dig|keit
    ge|spei|cher|te Ge|spro|che|ne her|un|ter|la|den Hin|ter|grund|dienst Hin|ter|grund|zie|le hin|zu|ge|fügt ken|nen|zu|ler|nen Kon|text|fens|ter
    Kor|rek|tu|ren Kor|rek|tur|tests Laut|spre|cher Le|se|zei|chen Leis|tungs|auf|nah|me meist|be|such|ten meist|ge|nutz|ten Mo|dell|aus|wah|len
    Mo|dell|ser|ver per|so|na|li|sie|ren per|sön|li|cher Pro|fil|ein|rich|tung Pro|jekt|ord|ner Re|po|si|to|ries Res|sour|cen|nut|zung
    Schreib|ge|schütz|te Schreib|ge|schwin|dig|keit Schreib|vor|gang selbst|stän|dig Sprach|aus|ga|be|mo|dell Sprach|er|ken|nung
    Sprach|er|ken|nungs|mo|dell Sprach|funk|ti|on Spre|cher|wech|sel Sta|tus|mel|dun|gen Sys|tem|er|ken|nung Sys|tem|in|for|ma|ti|o|nen Tech|ni|sche
    Um|ge|bungs|in|for|ma|ti|o|nen Um|ge|bungs|va|ri|a|ble Un|ge|tes|te|tes Un|ter|hal|tun|gen Un|ter|hal|tungs|da|ten Un|ter|hal|tungs|ver|lauf
    Ver|bin|dung Ver|bun|den ver|trau|li|che ver|wen|de|te Ver|wen|dung Voll|stän|dig vor|ge|schla|gen vor|zu|schla|gen weg|zu|las|sen Wesent|li|che
    wie|der|her|zu|stel|len Wis|sens|brow|ser Wis|sens|ein|trä|ge zu|sam|men|fas|sen
`;

const BY_WORD = new Map<string, string>();
for (const entry of WORDS.trim().split(/\s+/)) {
    const soft = entry.replace(/\|/g, '\u00AD');
    // A word reads the same at the start of a sentence and inside one.
    for (const form of [soft, soft[0].toUpperCase() + soft.slice(1), soft[0].toLowerCase() + soft.slice(1)]) BY_WORD.set(form.replace(/\u00AD/g, ''), form);
}

/** `text` with a soft hyphen at each place a listed word may break. Every other word is left whole. */
export function germanBreaks(text: string): string {
    return text.replace(/\p{L}{8,}/gu, (word) => BY_WORD.get(word) ?? word);
}
