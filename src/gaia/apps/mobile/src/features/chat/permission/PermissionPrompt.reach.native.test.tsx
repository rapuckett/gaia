// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';

import { useLocaleStore } from '@/state/locale';
import { people, prompt, shownWhenAllowed, SMALLEST, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const note = Array.from({ length: 12 }, (_, i) => `Release step ${i + 1}`).join('\n');
const longHost = `https://docs.example.com.${'harbor.'.repeat(35)}example.net/x`;
const inside = { addedArgs: ['_site'] };
const guests = people.slice(0, 14);
const mailed = (more = '') => prompt('send_email', { _exact_text: `From: me@example.com\nTo: ${guests.join(', ')}\nSubject: Hi\n${more}\nFirst words\nline two\nline three` });
const saveTo = `/srv/${'reports/'.repeat(50)}last.pdf`;
const event = { title: 'Harbor review', start: '2026-12-26T10:00:00', end: '2026-12-26T11:00:00', calendar_account: 'me@example.com', location: 'Pier 4', notify_attendees: guests };

const does = {
    check: Array.from({ length: 12 }, (_, i) => `echo First words of check ${i + 1}`).join('\n'),
    say: Array.from({ length: 12 }, (_, i) => (i ? `Say ${i + 1}` : 'First words to say')).join('\n'),
    prompt: Array.from({ length: 12 }, (_, i) => (i ? `Step ${i + 1}` : 'First words of prompt')).join('\n'),
};

/** Each call with a long value that says where it goes, and texts that must have shown to their ends. */
const TO_THE_END: [string, GaiaNotification, RegExp[]][] = [
    ['an address GAIA opens', prompt('open_url', { url: longHost }), [/example\.net/]],
    ['an address GAIA reads', prompt('fetch_page', { url: longHost }), [/example\.net/]],
    ['an address the browser opens', prompt('browser_open', { url: longHost }), [/example\.net/]],
    ['where a browser task starts', prompt('browser_browse', { start_url: longHost, task: 'look' }), [/example\.net/]],
    ['the site a page is on', prompt('browser_open', { url: 'https://example.com', _site: longHost }, inside), [/example\.net/]],
    ['the site a click is on', prompt('browser_click', { ref: 'e1', _site: longHost }, inside), [/example\.net/]],
    ['where a download is saved', prompt('download_file', { url: 'https://example.com/a', save_to: saveTo }), [/last\.pdf/]],
    ['where a download comes from', prompt('download_file', { url: longHost, save_to: '/srv/a' }), [/example\.net/, /srv\/a$/]],
    ['every file an upload sends', prompt('browser_upload', { ref: 'e1', paths: Array.from({ length: 10 }, (_, i) => `/srv/file${i + 1}.pdf`), _site: 'https://example.com' }, inside), Array.from({ length: 10 }, (_, i) => new RegExp(`file${i + 1}\\.pdf`))],
    ['where a recording is transcribed to', prompt('transcribe_media', { path: '/srv/a.mp4', output_path: saveTo }), [/last\.pdf/]],
    ['where a command is told to run', prompt('run_shell_command', { command: 'ls', cwd: saveTo }), [/last\.pdf/]],
    ['a host under a plain name', prompt('deploy', { note, via: `${'harbor.'.repeat(35)}example.net` }), [/example\.net/]],
    ['everyone an email goes to, and its first words', mailed(), [/person14@/, /First words/]],
    ['every file an email carries', mailed(`Attachments: ${Array.from({ length: 14 }, (_, i) => `file${i + 1}.pdf`).join(', ')}\n`), [/person14@/, /file14\.pdf/, /First words/]],
    ["an event's title and its guests", prompt('calendar/create_calendar_event', event), [/Harbor review/, /person14@/]],
    ...(['create_automation', 'edit_automation'] as const).flatMap((tool): [string, GaiaNotification, RegExp[]][] => {
        const base = tool === 'create_automation' ? { name: 'Tidy', every: '1h' } : { ref: 'Tidy' };
        const { check, say, prompt: ask } = does;
        return [
            [`what ${tool} checks and asks`, prompt(tool, { ...base, check, prompt: ask }), [/First words of check 1$/, /First words of prompt/]],
            [`what ${tool} checks and says`, prompt(tool, { ...base, check, say }), [/First words of check 1$/, /First words to say/]],
            [`what ${tool} checks, says and asks`, prompt(tool, { ...base, ...does }), [/First words of check 1$/, /First words to say/, /First words of prompt/]],
        ];
    }),
];

describeNative('Allow waits', () => {
    withApprovalPhone();

    describe.each([
        ['on a usual phone', USUAL, 'en'],
        ['at 320 by 568 with the largest text, in English', SMALLEST, 'en'],
        ['at 320 by 568 with the largest text, in Arabic', SMALLEST, 'ar'],
    ] as const)('to the end of where it goes, which can always be reached, %s', (_, phone, lang) => {
        beforeEach(() => act(async () => useLocaleStore.getState().setLocale(lang)));
        afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));
        it.each(TO_THE_END)('%s', async (_name, p, needed) => {
            const { drawn, shown } = await shownWhenAllowed(p, phone);
            expect(shown).not.toBeNull();
            for (const what of needed) {
                const found = drawn.find(({ text }) => what.test(text));
                if (!found) throw new Error(`${what} is not on the card: ${JSON.stringify(drawn.map(({ text }) => text))}`);
                // The first words of a text, or the whole of a value.
                expect(shown).toBeGreaterThanOrEqual(/First words/.test(what.source) ? found.top + found.line : found.bottom);
            }
        });
    });
});
