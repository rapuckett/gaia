// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The long words that are wider than a line at large text sizes, with `|` where each may break.
const GERMAN = `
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

// US English, divided as Merriam-Webster divides them.
const ENGLISH = `
    ac|ces|si|bil|i|ty ad|min|is|tra|tor af|ter|wards ap|pear|ance ap|pli|ca|tion ap|pli|ca|tions at|tach|ments au|then|ti|ca|tion au|tho|ri|za|tion
    au|to|mat|i|cal|ly au|to|ma|tion au|to|ma|tions back|ground book|marked book|marks book|mark|ing break|down can|di|dates ca|pa|bil|i|ties
    char|ac|ters check|points com|mands com|men|tary com|par|ing com|par|i|son com|pat|i|ble com|po|nent com|put|ers con|fig|ured con|fig|u|ra|tion
    con|fir|ma|tion con|fi|dence con|fi|den|tial con|nect|ed con|nect|ing con|nec|tion con|nec|tions con|nec|tors con|sol|i|date con|sol|i|dat|ed
    con|sol|i|dat|ing con|sum|ers con|tra|dict|ed con|ver|sa|tion con|ver|sa|tions co|op|er|a|tive cre|den|tials cus|tom|ized dash|board del|e|gat|ing
    de|bug|ging de|scrip|tion de|vel|op|ers dis|card|ing dis|con|nect dis|con|nect|ed dis|con|nect|ing dis|cov|ered dis|miss|ing dis|tri|bu|tion
    di|ag|nos|tics doc|u|ments doc|u|men|ta|tion down|grade down|loads down|load|ed down|load|ing em|bed|ded em|bed|ding em|bed|dings em|ploy|ees
    en|gi|neer|ing en|vi|ron|ment ex|e|cut|able ex|per|i|men|tal gen|er|a|tion gov|er|nance head|phones im|prove|ment in|com|plete in|for|ma|tion
    in|gre|di|ents in|struc|tions in|ter|rupt|ed in|te|gra|tion in|te|gra|tions in|ves|ti|gates key|bind|ings knowl|edge light|weight main|te|nance
    mega|bytes mes|sag|ing mi|cro|phone mi|cro|phones no|ti|fi|ca|tion no|ti|fi|ca|tions on|board|ing or|ga|ni|za|tion or|ga|ni|za|tion|al over|load|ed
    pass|words per|for|mance per|ma|nent|ly per|mis|sion per|mis|sions per|son|al|iza|tion per|son|al|ize pref|er|ence pref|er|ences pre|sen|ta|tion
    pro|cess|ing quan|ti|za|tion rec|og|ni|tion rec|om|mend|ed rec|on|cil|ing reg|is|tra|tion reg|is|tra|tions re|con|nect re|con|nect|ed
    re|con|nect|ing re|cord|ings re|fresh|ing re|in|stall|ing re|mem|ber re|mem|bered re|mem|bers re|place|ment re|pos|i|to|ries re|spond|ing
    re|spon|sive sand|boxed screen|shot screen|shots search|able sep|a|rat|ing some|where spread|sheet spread|sheets sub|scrip|tion suc|cess|ful|ly
    sug|ges|tion sug|ges|tions sum|ma|ries sum|ma|rize sum|ma|rized sum|ma|rizes sum|ma|riz|ing su|per|sed|ed tem|per|a|ture tran|scribed tran|scribes
    tran|scrib|ing tran|scrip|tion trou|ble|shoot|ing un|avail|able un|changed un|com|mit|ted un|der|stand un|der|stand|ing un|ex|pect|ed
    un|ex|pect|ed|ly un|plugged un|reach|able un|read|able un|sup|port|ed un|touched Wednes|day work|books work|space work|spaces
`;

function breaker(words: string): (text: string) => string {
    const byWord = new Map<string, string>();
    for (const entry of words.trim().split(/\s+/)) {
        const soft = entry.replace(/\|/g, '\u00AD');
        // A word reads the same at the start of a sentence and inside one.
        for (const form of [soft, soft[0].toUpperCase() + soft.slice(1), soft[0].toLowerCase() + soft.slice(1)]) byWord.set(form.replace(/\u00AD/g, ''), form);
    }
    return (text) => text.replace(/\p{L}{8,}/gu, (word) => byWord.get(word) ?? word);
}

/** `text` with a soft hyphen at each place a listed German word may break. Every other word is left whole. */
export const germanBreaks = breaker(GERMAN);

/** `germanBreaks` for US English. */
export const englishBreaks = breaker(ENGLISH);
