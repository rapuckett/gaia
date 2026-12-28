// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The words that can be wider than a line at large text sizes, alone or with their punctuation, with `|` where each may break.
// Text.tsx keeps a break only in a word that doesn't fit its box.
const GERMAN = `
    Da|ten|schutz ge|spei|cher|ten Nach|rich|ten
    Ant|wort|sta|tis|tik Ant|wor|ten Arbeits|spei|cher Auf|be|wah|ren auf|be|wahrst auf|ge|schnappt Auf|zeich|nun|gen Augen|sym|bol aus|ge|schal|tet
    aus|ge|las|sen Aus|ge|wo|gen Aus|füh|rungs|mo|dus Aus|las|tung aus|schal|ten Auto|ma|tisch Auto|ma|ti|sie|run|gen be|ant|wor|ten Be|ar|bei|ten Be|die|nungs|hil|fen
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
    ab|bre|chen ab|ge|bro|chen ab|ge|gli|chen ab|ge|lau|fen ab|ge|lehnt ab|ge|ris|sen ab|ge|schlos|sen ab|ge|schnit|ten ab|ge|wie|sen Ab|küh|len
    ab|schlie|ßen ab|spie|len ab|stür|zen ab|zu|ru|fen ab|zu|schlie|ßen Ac|counts Ad|mi|ni|stra|tor Ak|ku|be|trieb Ak|ti|vie|ren Ak|ti|vi|tä|ten
    Ak|tua|li|sie|re ak|tua|li|sie|ren ak|tua|li|siert ak|zep|tiert All|ge|mein An|bie|ters an|for|dern an|ge|bo|ten an|ge|for|dert an|ge|ge|ben
    an|ge|hal|ten an|ge|ho|ben an|ge|hängt an|ge|kom|men an|ge|zeigt an|mel|den an|mel|dest An|mel|dung An|mel|dun|gen an|neh|men An|pas|sen
    an|rich|ten Ant|wort ant|wor|test ant|wor|tet An|wen|dungs an|zei|gen an|zu|he|ben an|zu|hän|gen an|zu|hö|ren an|zu|mel|den an|zu|ru|fen
    an|zu|se|hen an|zu|wen|den an|zu|zei|gen Ap|pli|ca|tion ap|pli|ca|tions Ar|beits|pro|fil ar|chi|vie|ren Au|di|ence auf|bau|en auf|be|wahrt
    auf|ge|baut auf|ge|führt auf|ge|führ|tes auf|ge|hört auf|ge|lis|tet auf|ge|tre|ten auf|neh|men auf|tau|chen auf|zu|neh|men aus|füh|ren
    Aus|ga|ben Aus|ga|be|preis aus|ge|blen|det aus|ge|fal|len aus|ge|führt aus|ge|lie|fert aus|ge|schlos|sen aus|ge|stat|tet aus|ge|wer|tet
    aus|ge|wählt aus|schal|test aus|zu|füh|ren Au|then|ti|ca|tion Au|then|ti|fi|zie|rung Au|tho|ri|za|tion Back|end Back|ends be|ant|wor|tet
    Be|ar|bei|te be|ar|bei|tet Be|deu|tun|gen Be|en|den be|gin|nen be|gon|nen be|hal|ten bei|be|hal|ten bei|zu|fü|gen be|kom|men
    be|nach|rich|ti|gen Be|nut|zer be|ob|ach|ten be|rech|nen be|rech|net be|schrei|ben Be|schrei|bung be|schä|digt be|schäf|tigt be|stan|den
    be|stä|ti|gen Be|stä|ti|gung be|treibst Bib|lio|thek Bild|mo|dell Bild|mo|del|le Bild|schirm Bi|när|da|tei Brow|sers bubble|wrap Chan|nels
    Chat|mo|dell Chat|mo|dells Chat|ver|lauf Check|out Cli|ent|schlüs|sel Com|mit|ten com|mit|tet Com|pu|ter Con|nec|tions Con|nec|tor Con|nec|tors
    con|sum|ers Con|trol|ler Cre|ate Dash|board Da|tei|for|ma|te Da|tei|ty|pen Da|ten|trä|ger de|ak|ti|viert di|rec|to|ry Dis|tri|bu|tion
    Do|ku|men|te Do|ku|ment|typ Down|load Down|loads durch|such|bar durch|sucht ein|be|zie|hen ein|be|zo|gen Ein|ga|be|feld Ein|ga|be|preis
    ein|ge|bet|tet ein|ge|rech|net Ein|ge|reiht Ein|ge|schal|tet ein|ge|stellt ein|rich|ten Ein|rich|tung ein|schal|ten ein|schal|test
    Ein|stel|lung ein|zu|gren|zen ein|zu|rich|ten ein|zu|schal|ten ein|zu|stel|len Em|bed|ding emp|fan|gen emp|foh|len En|gi|neer|ing ent|fer|nen
    ent|gan|gen ent|hal|ten Ent|schul|di|ge ent|sper|ren Er|for|der|lich er|ken|nen Er|kennt|nis er|le|di|gen er|rei|chen er|scheint er|stel|len
    er|war|tet Er|wei|tert er|wäh|nen er|zeu|gen er|zwun|gen Eva|lu|ie|rung Ex|pe|ri|men|tell Ex|ter|nal Feh|ler|su|che fehl|schla|gen
    fehl|schlägt fest|ge|legt fest|stel|len Fire|works Fol|gen|des For|ma|tie|rung fort|fährst Fort|schritt fort|set|zen fort|zu|fah|ren
    fort|zu|set|zen Frei|ga|ben frei|zu|ge|ben Funk|tio|nen funk|tio|niert Fä|hig|kei|ten ge|blie|ben ge|braucht ge|dros|selt Ge|dächt|nis
    ge|fun|den Ge|kop|pelt Ge|kop|pel|ten ge|le|se|nen ge|macht ge|mel|det ge|mes|sen Ge|ne|rate Ge|ne|ra|tor Ge|plant ge|schlos|sen Ge|schäfts
    Ge|schätzt ge|sen|det ge|spei|chert ge|spro|chen ge|star|tet ge|stoppt ge|sto|ßen ge|tes|tet ge|wech|selt ge|wei|gert ge|wor|den ge|wäh|ren
    ge|öff|net Go|ver|nance Grö|ßen|li|mit güns|tigs|tes Hard|ware Heim|netz|werk her|aus|zu|hal|ten her|ge|stellt her|un|ter|lädt Hilfs|agents
    hin|ar|bei|ten hin|ter|ein|an|der Hin|zu|fü|gen hin|zu|fügst hin|zu|zu|fü|gen hoch|ge|la|den hoch|la|den im|por|tie|ren im|por|tierst
    im|por|tiert in|de|xie|ren In|di|zie|ren In|fo|be|reich In|for|ma|ti|o|nen in|iti|a|li|siert In|ko|gni|to ins|ge|samt In|stal|la|ti|on
    in|stal|lie|ren in|stal|liert in|te|gra|tion In|te|gra|tions ir|gend|wo|hin ka|putt|geht Kar|ten|typ klas|si|schen Kon|fi|denz
    kon|so|li|diert Kopp|lung Kopp|lungs|code Kopp|lungs|link Kor|rek|tur lang|sa|mer Lauf|pro|to|koll Leer|zei|len Le|mon|ade Lis|ten|preis
    Man|dant Man|dan|ten Mark|down Ma|xi|mum Mes|sage Mes|sages Mes|sa|ging Mi|cro|soft Mit|ar|bei|ten|de Mit|tei|lun|gen Mo|dell|lis|te
    Mo|dell|ser|vers möch|test Nach|fra|ge Nach|richt Netz|werk Netz|werk|zeit Nut|zungs|kon|tin|gent Or|ga|ni|sa|ti|ons|ver|zeich|nis Over|view
    Pa|pier|korb Pas|sa|gen pas|sie|ren pau|sie|ren Per|mis|sions Per|so|nal Pla|ti|nen|sen|sor Pro|ble|me Pro|ble|men Pro|gramm Pro|gram|me
    Pro|to|kol|le Pro|zes|sor Pro|zes|sors Prü|fun|gen Quell|codes raus|ge|gan|gen Re|ac|tions re|cher|chie|ren re|gis|tra|tion Re|gis|trie|rung
    re|mem|ber re|pa|rie|ren Re|po|si|to|ry Re|ran|ker Ru|he|zu|stand Rück|gän|gig Schalt|flä|che Schalt|flä|chen schief|ge|lau|fen schlie|ßen
    Schlüs|sel Schlüs|sels Schnel|le|re schnells|ten schrei|ben Schwe|rer Schät|zung Schät|zun|gen Screen|shots Se|kun|den Set|tings Sit|zun|gen
    Smart|phone Smart|phones Soft|ware Spei|cher|grö|ße spei|chern Spei|cher|platz Sprach|aus|ga|be spre|chen Stan|dard Stan|dard|kon|to
    Stan|dard|wert Stan|dard|wer|te statt|des|sen Steck|do|se Sub|scrip|tion Test|ban|ner Text|da|tei Text|ver|si|on To|ken|zahl tran|skri|bie|ren
    Um|ge|bung um|ge|stellt um|stel|len um|wan|deln um|zu|stel|len un|be|grenzt un|be|kannt un|be|rührt un|ter|bro|chen Un|ter|gren|ze
    un|ter|schei|den un|ter|stützt un|ver|än|dert ver|bes|sern Ver|bes|se|rung Ver|bin|den ver|bin|det ver|bor|gen ver|füg|bar ver|ges|sen
    Ver|glei|chen ver|hin|dern ver|hin|dert ver|knüpft ver|las|sen ver|schlüs|selt ver|scho|ben Ver|spä|tet Ver|steck|te Ver|such ver|su|chen
    ver|trau|en Ver|trau|lich ver|ur|sa|chen ver|wal|ten ver|wen|den ver|wen|det Ver|zeich|nis ver|än|dern ver|än|dert vor|be|rei|tet
    vor|be|rei|te|ten vor|ge|le|sen vor|ge|nom|men vor|han|den vor|schla|gen vor|schlägt vor|zu|le|sen War|te|zeit wech|seln week|days
    weg|wech|selst Wei|ter|lau|fen wei|ter|ma|chen wei|ter|machst wei|ter|zu|ma|chen Werk|zeu|ge wi|der|ru|fen Wie|der|ho|len wie|der|holt
    Work|flow Work|flows Work|space Ziel|grup|pe zu|ge|stimmt zu|grei|fen zu|rück|ge|ge|ben zu|rück|ge|mel|det zu|rück|ge|setzt zu|rück|kommst
    zu|rück|set|zen zu|rück|setzt zu|rück|stel|len zu|rück|zu|ho|len zu|rück|zu|set|zen zu|rück|zu|wech|seln zu|sam|men zu|stim|men Zu|stim|mung
    zu|ver|läs|sig Än|de|rung Än|de|run|gen ÜBER|FÄL|LIG über|las|tet Über|neh|men über|nom|men über|schrei|ben über|schrit|ten Über|sprun|gen
    über|ste|hen
    Be|reit Da|tei|en En|dung er|neut For|mat Gren|ze Of|fice Power|Point spei|chere ver|su|che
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
    ac|cept|ed ac|counts ad|vanced af|ter|noon an|swer an|swered an|swer|ing any|where ap|ply|ing au|di|ence back|ends be|gin|ning brows|er can|celed
    cer|tif|i|cate chang|es chan|nels check|ing clip|board com|mand com|mit|ted com|put|er con|nec|tor con|tin|u|ing con|trol|ler cor|rupt|ed cre|ate
    cre|at|ing cus|tom|ize dam|aged dis|cov|ery doc|u|ment down|load es|sen|tials es|ti|mat|ed es|ti|mates es|ti|mat|ing ev|ery|thing ex|ceed|ed
    ex|clud|ed ex|pect|ed ex|ten|sion fire|works for|got|ten gate|way gen|er|at|ed gen|er|a|tor guar|an|tee hap|pened hap|pen|ing hard|ware
    in|cog|ni|to in|dex|ing ini|tial|ized keep|ing key|board lan|guag|es lem|on|ade mea|sured mea|sur|ing mem|o|ries mes|sage mes|sag|es mi|cro|soft
    net|work open|ing oth|er|wise over|due OVER|DUE over|view pack|ag|es pas|sages pass|word pre|served prob|lems pro|ces|sor pro|duced pro|grams
    pro|vid|er reach|able re|ac|tions read|ing re|build|ing rec|og|nize re|cov|ered re|freshed re|in|forced re|mind|ed re|mind|ers re|moved
    re|pos|i|to|ry re|quired re|search re|spons|es re|start|ing re|try|ing run|ning sched|ule sched|uled send|ing set|tings short|ened
    at|tach for|mat Of|fice Power|Point tran|scribe
    some|thing spend|ing stop|ping sup|port|ed switch|ing to|ken|iz|er trun|cat|ed un|do|ing un|fin|ished up|load|ing week|days work|flow work|flows
`;

// Spanish and Portuguese have the words of the attachment chips' statuses so far.
const SPANISH = `
    Ábre|lo Ad|jun|ta Agré|ga|le an|ti|guo ar|chi|vo ar|chi|vos có|di|go ex|ten|sión for|ma|to guár|da|lo ima|gen in|tén|ta|lo lí|mi|te
    Su|bien|do trans|cri|bir
`;
const PORTUGUESE = `
    Adi|cio|ne an|ti|go ar|qui|vo ar|qui|vos có|di|go con|se|gue En|vi|an|do ex|ten|são for|ma|to ima|gem li|mi|te no|va|men|te Pron|to
    trans|cre|ver
`;

function breaker(words: string): (text: string) => string {
    const byWord = new Map<string, string>();
    for (const entry of words.trim().split(/\s+/)) {
        const soft = entry.replace(/\|/g, '\u00AD');
        // A word reads the same at the start of a sentence and inside one.
        for (const form of [soft, soft[0].toUpperCase() + soft.slice(1), soft[0].toLowerCase() + soft.slice(1)]) byWord.set(form.replace(/\u00AD/g, ''), form);
    }
    // A {placeholder} is a name the message is filled by, never a word to break.
    return (text) => text.replace(/\{[^{}]*\}|\p{L}{6,}/gu, (word) => byWord.get(word) ?? word);
}

/** `text` with a soft hyphen at each place a listed German word may break. Every other word is left whole. */
export const germanBreaks = breaker(GERMAN);

/** `germanBreaks` for US English. */
export const englishBreaks = breaker(ENGLISH);

/** `englishBreaks`, for the English it shows, and Spanish words. */
export const spanishBreaks = breaker(ENGLISH + SPANISH);

/** `englishBreaks`, for the English it shows, and Portuguese words. */
export const portugueseBreaks = breaker(ENGLISH + PORTUGUESE);
