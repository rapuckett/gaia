// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';

import { useLocaleStore } from '@/state/locale';
import { NARROW_IPAD, people, prompt, shownWhenAllowed, SMALL_LARGE_TEXT, thirty, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';
import { SCROLL_FADE_WIDTH } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const twelve = (what: string) => Array.from({ length: 12 }, (_, i) => `${what} ${i + 1}`).join('\n');
const note = twelve('Release step');
const connector = { mcpServer: 'ops', mcpServerLabel: 'Ops', mcpTool: 'deploy' };
const again = { rerunQuestion: twelve('Run it again') };

/** Each call, and the last line of who or where it reaches. */
const REACHES: [string, GaiaNotification, RegExp[]][] = [
    ['everyone it goes to', prompt('deploy', { note, to: people }), [/person30@/]],
    ['people named deep inside an argument', prompt('deploy', { note, payload: { event: { attendees: people } } }), [/person30@/]],
    ['email addresses under any name', prompt('deploy', { note, loop_in: people.join('\n') }), [/person30@/]],
    ['web addresses under any name', prompt('deploy', { note, next: thirty((n) => `https://example.com/${n}`) }), [/example\.com\/30\b/]],
    ['paths under any name', prompt('deploy', { note, items: thirty((n) => `/srv/data/${n}`) }), [/data\/30\b/]],
    ["who a connector's command reaches", prompt('mcp_ops_deploy', { command: 'make ship', to: people }, connector), [/make ship/, /person30@/]],
    ["who a connector's code reaches", prompt('mcp_ops_deploy', { code: 'ship()', to: people }, connector), [/ship\(\)/, /person30@/]],
];

/** Each call, and the first line of each thing Allow waits for. */
const CALLS: [string, GaiaNotification, RegExp[]][] = [
    // A tool GAIA doesn't know, or one whose card lists every argument.
    ['a command', prompt('deploy', { note, command: 'make ship' }), [/make ship/]],
    ['a command of dev_server', prompt('browser-pane/dev_server', { name: note, action: 'start', command: 'npm start' }), [/npm start/]],
    ["a connector's command", prompt('mcp_ops_deploy', { note, command: 'make ship' }, connector), [/make ship/]],
    ["a connector's path and content", prompt('mcp_ops_deploy', { note, path: 'a.sh', content: twelve('saved') }, connector), [/a\.sh/, /saved 1$/]],
    ["a connector's old and new content", prompt('mcp_ops_deploy', { note, old_content: twelve('before'), new_content: twelve('after') }, connector), [/before 1$/, /after 1$/]],
    ["a connector's code", prompt('mcp_ops_deploy', { note, code: 'ship()' }, connector), [/ship\(\)/]],
    ['cmd', prompt('deploy', { note, cmd: 'make ship' }), [/make ship/]],
    ['argv as a list', prompt('deploy', { note, argv: ['make', 'ship', '--now'] }), [/"make"/, /"ship"/]],
    ['a script', prompt('deploy', { note, script: 'make ship' }), [/make ship/]],
    ['code', prompt('deploy', { note, code: 'ship()' }), [/ship\(\)/]],
    ['a command, a list, a script and code together', prompt('deploy', { note, code: twelve('ship'), script: twelve('pack'), argv: ['load'], command: twelve('make') }), [/ship 1$/, /pack 1$/, /"load"/, /make 1$/]],
    ['a path and its content', prompt('store', { note, path: 'a.sh', content: twelve('saved') }), [/a\.sh/, /saved 1$/]],
    ['a file path and its content', prompt('store', { note, file_path: 'a.sh', content: twelve('saved') }), [/a\.sh/, /saved 1$/]],
    ['old and new content', prompt('store', { note, old_content: twelve('before'), new_content: twelve('after') }), [/before 1$/, /after 1$/]],
    ['the first of its other arguments', prompt('deploy', { url: `https://example.com/${'a/'.repeat(120)}`, note, target: 'prod' }), [/Release step 1\b/]],
    ['a command after a content and a path', prompt('deploy', { content: twelve('saved'), path: 'a.sh', command: 'make ship' }), [/saved 1$/, /make ship/]],
    ['each of fourteen arguments', prompt('deploy', Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`berth_${i + 1}`, `Vessel ${i + 1}`]))), [/Vessel 1$/, /Vessel 14$/]],
    ['only a command, under a question', prompt('deploy', { command: 'make ship' }, again), [/make ship/]],
    ['only an address, under a question', prompt('deploy', { url: 'https://example.com' }, again), [/https:\/\/example\.com/]],
    // One of GAIA's own tools, given what it doesn't take.
    ['code beside a command', prompt('run_shell_command', { command: twelve('make'), code: 'ship()' }), [/make 1$/, /ship\(\)/]],
    ['code beside a write', prompt('write_file', { file_path: 'a.txt', content: twelve('saved'), code: 'ship()' }), [/saved 1$/, /ship\(\)/]],
    ['a write beside a command', prompt('run_shell_command', { command: twelve('make'), path: 'a.sh', content: 'saved' }), [/make 1$/, /saved/]],
    ['an edit beside a write', prompt('write_file', { file_path: 'a.txt', content: twelve('saved'), old_content: 'before', new_content: 'after' }), [/saved 1$/, /before/, /after/]],
    ['a write given to an edit', prompt('edit_file', { note, file_path: 'a.txt', content: 'saved' }), [/saved/]],
    ['a command beside an address', prompt('browser_open', { url: 'https://example.com', note, command: 'make ship' }), [/make ship/]],
    ['code beside an automation', prompt('create_automation', { name: 'Tidy', every: '1h', check: twelve('make'), code: 'ship()' }), [/ship\(\)/]],
    // Small calls, each under a question that fills the box.
    ...([
        ['deploy', { code: 'a\nb', x: 1 }, /\ba$/],
        ['deploy', { command: 'ls', x: 1 }, /\bls$/],
        ['deploy', { command: 'ls' }, /\bls$/],
        ['write_file', { file_path: 'a', content: ['x'] }, /"x"/],
        ['write_file', { file_path: 'a', content: 'x', zz: 'q' }, /^x$/],
        ['edit_file', { file_path: 'a', old_content: 'x', new_content: 1 }, /old_content.*x/],
        ['dev_server', { action: 'start', command: 'x' }, /\bx$/],
        ['remember', { fact: 'x', command: 'rm' }, /\brm$/],
        ['search_web', { query: 'c', command: 'rm' }, /\brm$/],
        ['save_note', { path: 'a', content: 'zz' }, /\bzz$/],
        ['mcp_a_b', { path: 'a', content: 'zz' }, /\bzz$/],
        ['mcp_a_b', { command: 'ls' }, /\bls$/],
        ['mcp_a_b', { code: 'x' }, /\bx$/],
        ['run_shell_command', { command: 'ls', zz: '1' }, /^ls$/],
        ['run_python', { code: 'x', zz: '1' }, /^x$/],
        ['constructor', { command: 'x' }, /\bx$/],
        ['mcp_a_b', { old_content: 'a', new_content: 'b' }, /(content: |^-)a$/],
    ] as [string, Record<string, unknown>, RegExp][]).map(([tool, args, what]): [string, GaiaNotification, RegExp[]] => [
        `${tool} ${JSON.stringify(args)}`,
        prompt(tool, args, { ...again, ...(tool === 'mcp_a_b' ? { mcpServer: 'a', mcpServerLabel: 'A', mcpTool: 'b' } : {}) }),
        [what],
    ]),
    ['where a browser task starts, under a question', prompt('browser_browse', { start_url: 'https://example.com', task: 'look' }, again), [/https:\/\/example\.com/, /look/]],
];

describeNative('Allow waits for the first lines of everything that may run or be saved', () => {
    withApprovalPhone();

    describe.each([
        ['on a usual phone', USUAL],
        ['at 320 by 568 with the largest text', SMALL_LARGE_TEXT],
    ])('%s', (_, phone) => {
        it.each([...CALLS, ...REACHES])('%s', async (_name, p, needed) => {
            const { drawn, shown } = await shownWhenAllowed(p, phone);
            const ends = needed.map((what) => {
                const found = drawn.find(({ text }) => what.test(text));
                if (!found) throw new Error(`${what} is not on the card: ${JSON.stringify(drawn.map(({ text }) => text))}`);
                return found.top + found.line;
            });
            expect(shown).not.toBeNull();
            expect(shown).toBeGreaterThanOrEqual(Math.max(...ends));
        });
    });

    it.each([
        ['prose', { target: 'prod', body: `${thirty((n) => `Paragraph ${n}`).join('\n')}\nsee https://example.com` }],
        ['a long script', { script: thirty((n) => `curl https://example.com/${n}\necho ${n}`).join('\n') }],
    ])('and for no more than the first lines of %s that mentions an address', async (_, args) => {
        const { drawn, shown } = await shownWhenAllowed(prompt('deploy', args), USUAL);
        const last = drawn.filter(({ text }) => /example\.com/.test(text)).at(-1)!;
        expect(shown).not.toBeNull();
        expect(shown).toBeLessThan(last.top);
    });

    it('and a list inside what runs keeps its own commas', async () => {
        const { drawn } = await shownWhenAllowed(prompt('deploy', { argv: ['make', { a: [1, 2], b: 'x' }, 'ship'] }), USUAL);
        const lines = drawn.map(({ text }) => text.replace(/^[^"\w{}[\]]+/, ''));
        expect(lines).toEqual(expect.arrayContaining(['"make"', '1,', '],', '}', '"ship"']));
        expect(lines).not.toContain('"make",');
        expect(lines).not.toContain('},');
    });

    describe.each(['en', 'ar'] as const)('two whole lines of the text itself, clear of the fade, whatever its heading takes, in %s', (lang) => {
        beforeEach(() => act(async () => useLocaleStore.getState().setLocale(lang)));
        afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));
        const file_path = '/Users/Shared/Studio/Documents/notes.txt';
        const alwaysScope = 'changes to files in /Users/Shared/Studio/Documents';
        const text = ['Call with Maya and Devon', ...Array.from({ length: 10 }, (_, i) => `Point ${i + 2}`)].join('\n');
        it.each<[string, GaiaNotification, RegExp, number]>([
            ['a save', prompt('write_file', { file_path, content: text }, { alwaysScope }), /^Call with Maya/, 2],
            ['a save of one short line', prompt('write_file', { file_path, content: 'Call Maya' }, { alwaysScope }), /^Call Maya/, 1],
            ['one file saved in a folder', prompt('write_files', { folder: '/Users/Shared/Studio/Documents', files: [{ path: file_path, content: text }] }), /^Call with Maya/, 2],
            ['a change', prompt('edit_file', { file_path, old_content: text, new_content: 'Nothing' }, { alwaysScope }), /Call with Maya/, 2],
            ['a long command', prompt('run_shell_command', { command: `echo Call with Maya and Devon\n${Array(4).fill(text).join('\n')}`, working_directory: '/Users/Shared/Studio/Documents' }), /^echo Call/, 2],
        ])('%s', async (_, p, what, rows) => {
            const { drawn, content, shown } = await shownWhenAllowed(p, NARROW_IPAD);
            const first = drawn.find((it) => what.test(it.text))!;
            const end = first.top + rows * first.line;
            const waits = end > NARROW_IPAD.view - SCROLL_FADE_WIDTH;
            expect(shown).not.toBeNull();
            // The end of the text has no fade.
            if (waits) expect(shown! >= content - 1 ? content : shown! - SCROLL_FADE_WIDTH).toBeGreaterThanOrEqual(end - 1);
            // And for no more than that.
            expect(shown).toBeLessThanOrEqual(Math.max(NARROW_IPAD.view, end + SCROLL_FADE_WIDTH + 12));
        });
    });
});
