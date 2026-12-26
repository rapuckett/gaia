// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// How GAIA's own messages are drawn. Only words from the catalog change: a name, a path or a person's words put into a message stay as they are.
import { setLineListener } from '@webui/i18n/registry';

import { germanBreaks } from './germanBreaks';

/** `glued` keeps each › with the step before it; `broken` also lets a long German word break. */
export interface DrawnForms {
    glued: string;
    broken: string;
}

const LIMIT = 2000;
const forms = new Map<string, DrawnForms>();
const glue = (text: string) => text.replace(/ ›/g, '\u00A0›');

setLineListener((line, code, again) => {
    const german = code === 'de';
    if (!line.includes('›') && !(german && /\p{L}{8}/u.test(line))) return;
    const glued = again(glue);
    const broken = german ? again((template) => germanBreaks(glue(template))) : glued;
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

/** The drawn forms of `line`, when it is one of GAIA's messages that has any. */
export function drawnForms(line: string): DrawnForms | undefined {
    return forms.get(line);
}
