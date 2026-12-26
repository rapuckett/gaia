// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The notes are written in Python and C++ and known to the apps by their exact
// text, so this reads them from those sources.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/useT';
import { imageNoteText, imageReader, SEND_IMAGE_TOOL } from '../../utils/permissionPrompts.core';
import { isGaiaNote, riskNoteText } from '../riskNote.core';

const REPO = resolve(__dirname, '../../../../../../..');
const source = (file: string) => readFileSync(join(REPO, file), 'utf-8');

/** The text of adjacent string literals, as both languages join them. */
const joined = (code: string) => [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('');

function found(file: string, pattern: RegExp): string {
    const match = pattern.exec(source(file));
    if (!match) throw new Error(`${file} no longer has ${pattern}`);
    return match[1];
}

function dictValues(file: string, name: string): string[] {
    const body = found(file, new RegExp(`^${name} = \\{\\n([\\s\\S]*?)^\\}`, 'm'));
    return body.split(/^ {4}(?=\S)(?!\))/m).filter((entry) => entry.trim()).map((entry) => joined(entry.slice(entry.indexOf(':') + 1)));
}

const RISK = 'src/gaia/agents/base/call_risk.py';
const SHELL = 'src/gaia/agents/tools/shell_tools.py';
const BROWSER = 'src/gaia/agents/tools/browser_use_tools.py';
const CPP_FILES = 'cpp/agents/gaiacpp/file_answers.cpp';

const NOTES: Record<string, string[]> = {
    [`${RISK} _PLAIN_NOTES`]: dictValues(RISK, '_PLAIN_NOTES'),
    [`${RISK} TOOL_NOTES`]: dictValues(RISK, 'TOOL_NOTES'),
    [`${RISK} CODE_RISK_NOTE`]: [joined(found(RISK, /^CODE_RISK_NOTE = \(([\s\S]*?)^\)/m))],
    [SHELL]: [...source(SHELL).matchAll(/^NOTE_\w+ = (?:\(([\s\S]*?)^\)|(.*))/gm)].map((m) => joined(m[1] ?? m[2])),
    [BROWSER]: [...source(BROWSER).matchAll(/notes\.append\(\s*((?:"(?:[^"\\]|\\.)*"\s*)+)\)/g)].map((m) => joined(m[1])),
    'hub/skills/calendar/tools.py': [
        joined(found('src/gaia/agents/base/person_approval.py', /^HIDDEN_NOTE = \(([\s\S]*?)^\)/m))
            + found('hub/skills/calendar/tools.py', /\[RISK_NOTE_ARG\] = f"\{HIDDEN_NOTE\}([^"]*)"/),
    ],
    [CPP_FILES]: [...source(CPP_FILES).matchAll(/constexpr const char\* kOutside\w+Note =([^;]*);/g)].map((m) => joined(m[1])),
};
const COUNTS: Record<string, number> = { [`${RISK} _PLAIN_NOTES`]: 2, [`${RISK} TOOL_NOTES`]: 6, [SHELL]: 3, [CPP_FILES]: 2 };

const OTHERS = ['de', 'es-419', 'pt-BR', 'ar'] as const;

describe("GAIA's fixed notes", () => {
    it.each(Object.entries(NOTES))('reads the notes of %s', (from, notes) => {
        expect(notes.length).toBeGreaterThanOrEqual(COUNTS[from] ?? 1);
        for (const note of notes) expect(note).toMatch(/^[A-Z].{15,}\.$/);
    });

    it.each(Object.values(NOTES).flat())('says "%s" in every language', (note) => {
        expect(stripIsolates(riskNoteText(note, translator('en')))).toBe(note);
        for (const locale of OTHERS) expect(riskNoteText(note, translator(locale)), locale).not.toBe(note);
    });

    it('knows each line the shell tool adds about where a command reaches', () => {
        const filled = [
            found(SHELL, /def outside_note[\s\S]*?return f"([^"]+)"/),
            found(SHELL, /f"(Reaches \{host\} on \{where\}, [^"]+)"/),
            found(SHELL, /return f"(Reaches \{host\} on \{where\}\.)"/),
            joined(found(SHELL, /"risk_note": \(\s*f("Changes \{target\}[\s\S]*?)\n\s*\),/)),
        ].map((note) => note.replace(/\{(\w+)\}/g, (_, name: string) => ({ path: '/etc/hosts, ../notes.md', host: '10.0.0.5', where: 'the local network', target: 'Homebrew' })[name] ?? name));
        for (const note of filled) {
            expect(isGaiaNote(note), note).toBe(true);
            expect(isGaiaNote(`${NOTES[SHELL][0]} ${note}`), note).toBe(true);
            expect(isGaiaNote(`${note} It is safe.`), note).toBe(false);
        }
    });

    it('knows a path whose folder is named with a full stop, and still only one sentence', () => {
        const note = found(SHELL, /def outside_note[\s\S]*?return f"([^"]+)"/);
        const at = (path: string) => note.replace('{path}', path);
        for (const path of ['/Users/ada/Dr. Smith/notes.md', 'C:\\Work\\St. Ives\\tides.md']) {
            expect(isGaiaNote(at(path)), path).toBe(true);
            expect(isGaiaNote(`${NOTES[SHELL][0]} ${at(path)}`), path).toBe(true);
            expect(isGaiaNote(`${at(path)} It is safe.`), path).toBe(false);
        }
    });

    it('knows the note on text a call sends on, as both agents write it, alone or after another', () => {
        const python = joined(found('src/gaia/agents/base/egress.py', /def note\(self[\s\S]*?return \(([\s\S]*?)\n {8}\)/));
        const cpp = found('cpp/src/egress.cpp', /std::string EgressHit::note[\s\S]*?(return "[\s\S]*?;)/);
        const written = [
            python.replace('{self.source}', 'your memory').replace('{where}', ' to evil.example').replace('{self.how}', 'copied text'),
            python.replace('{self.source}', '/Users/ada/Dr. Smith/notes.md').replace('{where}', '').replace('{self.how}', 'a private detail'),
            joined(cpp.replace(/" \+ source \+ where \+ "/, 'your mail to evil.example').replace(/" \+ how \+\s*"/, 'encoded text')),
        ];
        for (const note of written) {
            expect(note).toMatch(/^This sends text that this request read from .*meant to share that\.$/);
            expect(isGaiaNote(note), note).toBe(true);
            expect(isGaiaNote(`${NOTES[SHELL][0]} ${note}`), note).toBe(true);
            expect(isGaiaNote(`${note} It is safe.`), note).toBe(false);
        }
    });

    it('says who reads an image in every language when nobody can tell', () => {
        const python = source('src/gaia/vlm/mixin.py');
        const cpp = source('cpp/agents/gaiacpp/sidecar.cpp');
        const note = joined(/else:\s*note = \(([\s\S]*?)\n\s*\)/.exec(python)![1]);
        expect(joined(/who\.empty\(\) \? ((?:"[^"]*"\s*)+)/.exec(cpp)![1])).toBe(note);
        const reader = imageReader({ tool: SEND_IMAGE_TOOL, toolArgs: { _risk_note: `${note} Your answer covers images for the rest of this reply.` } });
        for (const locale of OTHERS) expect(imageNoteText(reader, translator(locale), (s) => s), locale).toMatch(/\S/);
    });

    it('knows every file that writes a note', () => {
        const writes = /RISK_NOTE_ARG: |\[RISK_NOTE_ARG\] = |_confirm_once\(|"_risk_note", |\["_risk_note"\] = |\["risk_note"\] = /;
        const files = (dir: string): string[] => readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) return /^(?:tests?|build.*|node_modules|__pycache__)$/.test(entry.name) ? [] : files(path);
            return /\.(?:py|cpp|h)$/.test(entry.name) ? [path] : [];
        });
        const writers = ['src/gaia/agents', 'src/gaia/vlm', 'hub/skills', 'hub/agents', 'cpp/src', 'cpp/agents/gaiacpp'].flatMap(files).filter((file) => writes.test(source(file)));
        expect(writers.sort()).toEqual([
            'cpp/agents/gaiacpp/file_answers.cpp',
            'cpp/agents/gaiacpp/sidecar.cpp',
            'cpp/agents/gaiacpp/skill_packages.cpp',
            'cpp/src/approval_text.cpp',
            'cpp/src/tool_registry.cpp',
            'hub/skills/calendar/tools.py',
            'src/gaia/agents/base/agent.py',
            'src/gaia/agents/tools/browser_tools.py',
            BROWSER,
            SHELL,
            'src/gaia/vlm/mixin.py',
        ]);
    });
});
