// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// How GAIA's own messages are drawn. Only words from the catalog change: a name, a path or a person's words put into a message stay as they are.
import { isolate, setLineListener } from '@webui/i18n/registry';

import { markName, unmarked } from './fitBreaks';
import { englishBreaks, germanBreaks, portugueseBreaks, spanishBreaks } from './wordBreaks';

/** `glued` keeps each › with the step before it; `broken` also lets a long word break. Both mark names, for `fitBreaks`. */
export interface DrawnForms {
    glued: string;
    broken: string;
}

const LIMIT = 4000;
const LISTS: Record<string, (text: string) => string> = { de: germanBreaks, 'es-419': spanishBreaks, 'pt-BR': portugueseBreaks };
const forms = new Map<string, DrawnForms>();
const glue = (text: string) => text.replace(/ ›/g, '\u00A0›');

setLineListener((line, code, again, named) => {
    if (!named && !line.includes('›') && !/\p{L}{6}/u.test(line)) return;
    // A language without a list of its own gets the English one, for the English it shows.
    const breaks = LISTS[code] ?? englishBreaks;
    const glued = again(glue, markName);
    const broken = again((template) => breaks(glue(template)), markName);
    keep(line, { glued, broken });
});

function keep(line: string, drawn: DrawnForms) {
    if (drawn.broken === line) return;
    // The newest last, so the oldest is the one to go.
    forms.delete(line);
    forms.set(line, drawn);
    if (forms.size > LIMIT) forms.delete(forms.keys().next().value as string);
}

/** `parts` put together as one line that is still drawn as GAIA's messages are; a part that isn't one stays as it is. */
export function joinLines(parts: readonly string[], separator: string): string {
    const line = parts.join(separator);
    const of = (form: keyof DrawnForms) => parts.map((part) => forms.get(part)?.[form] ?? part).join(separator);
    keep(line, { glued: of('glued'), broken: of('broken') });
    return line;
}

/** Draws `line` with each of `names` kept whole and left to right; the line itself is unchanged. */
export function keepInLine(line: string, names: readonly string[]) {
    const own = forms.get(line) ?? { glued: line, broken: line };
    // An empty pattern would match between every character.
    const given = names.filter(Boolean);
    if (!given.length || unmarked(own.glued) !== own.glued) return;
    // Longest first, so a path is marked as one and not again at its last part.
    const any = given.sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const mark = (text: string) => text.replace(new RegExp(any, 'g'), (name) => markName(isolate(name, 'ltr')));
    keep(line, { glued: mark(own.glued), broken: mark(own.broken) });
}

/** The drawn forms of `line`, when it is one of GAIA's messages that has any. */
export function drawnForms(line: string): DrawnForms | undefined {
    return forms.get(line);
}
