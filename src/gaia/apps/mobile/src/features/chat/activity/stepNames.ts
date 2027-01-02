// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { AgentStep } from '@webui/types';
import { argRows } from '@webui/utils/agentActivity.core';

import { keepInLine } from '@/ui/text/catalogForms';

const EXTENSION = /\.(txt|md|mdx|pdf|docx?|xlsx?|pptx?|csv|tsv|json|ya?ml|toml|xml|html?|css|[cm]?[jt]sx?|py|cpp|c|h|hpp|go|rs|java|kt|swift|sh|ps1|log|ini|cfg|conf|lock|db|sqlite|rtf|odt|ods|odp|pages|numbers|key|png|jpe?g|gif|webp|svg|heic|mp3|wav|m4a|flac|ogg|mp4|mov|mkv|webm|srt|vtt|zip|tar|gz)$/i;
// `~/x`, `./x`, `…/x`, `C:\x`, `\\pc\x`, or `/a/b`: a lone `/help` is a command.
const ROOTED = /^(?:(?:~|\.{1,2}|…)[\\/]|[A-Za-z]:\\|\\\\|\/[^/]+\/)./;
const WEB = /:\/\/|@|^www\.|^[\w-]+(\.[\w-]+)*\.(com|org|net|io|ai|dev|co|edu|gov|uk|de)(:\d+)?([\\/]|$)/i;
const TOKEN = /[^\s"'`“”‘’«»()[\]{}<>,;|=\u2066-\u2069]+/g;
const PATH_KEY = /path|file|folder|^dir|^(source|destination|target)$/i;

function isFile(token: string): boolean {
    if (token.startsWith('-') || WEB.test(token)) return false;
    return ROOTED.test(token) || (EXTENSION.test(token) && !token.startsWith('.'));
}

/** The names the step's own arguments give, as the line may show them: whole, shortened or the last part alone. */
function argumentNames(line: string, detail: string): string[] {
    return argRows(detail).flatMap(({ key, value }) => {
        if (!key || !PATH_KEY.test(key) || WEB.test(value)) return [];
        const parts = value.split(/[\\/]/).filter(Boolean);
        const separator = value.includes('\\') ? '\\' : '/';
        const forms = [value, `…${separator}${parts.slice(-2).join(separator)}`, parts.at(-1) ?? ''];
        const found = forms.find((form) => form.length > 2 && line.includes(form));
        return found ? [found] : [];
    });
}

/** The file names and paths in a step's line. */
export function lineNames(line: string, step?: AgentStep): string[] {
    const known = step?.detail ? argumentNames(line, step.detail) : [];
    const seen = (line.match(TOKEN) ?? []).map((token) => token.replace(/(?::\d+)*[.:!?]*$/, '')).filter(isFile);
    return [...new Set([...known, ...seen.filter((token) => !known.some((name) => name.includes(token)))])];
}

/** `line`, unchanged, with its file names marked to be drawn whole. */
export function keepStepNames(line: string, step?: AgentStep): string {
    const names = lineNames(line, step);
    if (names.length) keepInLine(line, names);
    return line;
}
