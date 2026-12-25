// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { SCROLL_FADE_WIDTH, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

type Node = ReturnType<typeof screen.getByTestId>;
type Allowable = { current: (() => string | null) | null };

/** A phone: its window and text size, the characters and height of a line of code, and the height of the box. */
interface Phone {
    width: number;
    height: number;
    fontScale: number;
    columns: number;
    line: number;
    view: number;
    page: boolean;
    /** How far each drag goes: a line, unless given. */
    step?: number;
}
const USUAL: Phone = { width: 390, height: 844, fontScale: 1, columns: 40, line: 18, view: 140, page: false };
const SMALL_LARGE_TEXT: Phone = { width: 320, height: 568, fontScale: 2, columns: 16, line: 36, view: 170, page: true };

/** The smallest phone at the largest text there is, with a low box. */
const SMALLEST: Phone = { width: 320, height: 568, fontScale: 3.1, columns: 14, line: 40, view: 130, page: true };

/** A narrow window on an iPad at the largest text. */
const NARROW_IPAD: Phone = { width: 377, height: 1158, fontScale: 3.1, columns: 20, line: 40, view: 415, page: false, step: 4 };

interface Drawn {
    text: string;
    top: number;
    line: number;
    /** The bottom of its last line, wrapped as it is. */
    bottom: number;
}

/** Lays the preview out from what it draws, line by line: every part gets the place a phone would give it. */
async function layOut({ columns, line, view }: Phone) {
    const drawn: Drawn[] = [];
    const leads: { node: Node; y: number; height: number }[] = [];
    const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map((child) => textOf(child as Node | string)).join(''));
    const place = (node: Node, y: number, top: number): number => {
        const style = (StyleSheet.flatten(node.props.style) ?? {}) as ViewStyle;
        const padding = typeof style.padding === 'number' ? style.padding : 0;
        const gap = typeof style.gap === 'number' ? style.gap : 0;
        let height = 0;
        if (node.type === 'Text') {
            const text = textOf(node).replace(/[\u200b\u2066-\u2069]/g, '').replace(/\u00a0/g, ' ');
            height = text.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / columns)), 0) * line;
            drawn.push({ text, top, line, bottom: top + height });
        } else {
            const parts = node.children.filter((child) => typeof child !== 'string') as Node[];
            if (style.flexDirection === 'row') height = 2 * padding + Math.max(0, ...parts.map((child) => place(child, padding, top + padding)));
            else {
                let at = padding;
                parts.forEach((child, i) => {
                    at += (i ? gap : 0) + place(child, at + (i ? gap : 0), top + at + (i ? gap : 0));
                });
                height = at + padding;
            }
        }
        if (/^perm-lead-/.test(String(node.props.testID ?? ''))) leads.push({ node, y, height });
        return height;
    };
    const content = place(screen.getByTestId('perm-preview-content'), 0, 0);
    const lay = (node: Node, y: number, height: number) => fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
    for (const { node, y, height } of leads) await lay(node, y, height);
    await lay(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 0, line);
    await lay(screen.getByTestId('perm-preview-content'), 0, content);
    await lay(screen.getByTestId('perm-preview-scroll'), 0, view);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, content);
    return { drawn, content };
}

const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

/** Drags down the request a little at a time until Allow opens: how far the box had shown by then, or null when it never does. */
async function shownWhenAllowed(p: GaiaNotification, phone: Phone): Promise<{ drawn: Drawn[]; content: number; shown: number | null }> {
    await act(async () => Dimensions.set({ window: { width: phone.width, height: phone.height, fontScale: phone.fontScale, scale: 2 } }));
    const allowableRef: Allowable = { current: null };
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: phone.width, height: phone.height }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={phone.page ? 300 : 560} keepClear={56} onAnswer={jest.fn()} allowableRef={allowableRef} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    const size = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
    if (phone.page) {
        await size('perm-head', 48);
        await size('perm-answers', 260);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
        await wait(FULL_SCREEN_SETTLE_MS);
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        await size('perm-modal-scroll', phone.height);
        await size('perm-page-heading', 120);
        await size('perm-modal-pinned', phone.view + 60);
    }
    const { drawn, content } = await layOut(phone);
    const box = screen.getByTestId('perm-preview-scroll');
    const to = (event: string, y: number) => fireEvent(box, event, { nativeEvent: { contentOffset: { x: 0, y } } });
    const end = Math.max(0, content - phone.view);
    for (let y = 0; ; y = Math.min(end, y + (phone.step ?? phone.line))) {
        if (y) {
            await to('scrollBeginDrag', y);
            await to('scroll', y);
            await to('scrollEndDrag', y);
            await to('momentumScrollEnd', y);
        }
        // Read first, then Allow's own wait.
        for (let i = 0; i < 3; i++) await wait(APPROVAL_ARM_MS + 50);
        if (allowableRef.current?.()) return { drawn, content, shown: y + phone.view };
        if (y >= end) return { drawn, content, shown: null };
    }
}

const prompt = (tool: string, toolArgs: Record<string, unknown>, more: Partial<GaiaNotification> = {}): GaiaNotification => ({
    id: 'p1',
    type: 'permission_request',
    agentId: 'gaia',
    agentName: 'GAIA',
    title: '',
    message: '',
    timestamp: 0,
    read: false,
    dismissed: false,
    priority: 'high',
    timeoutSeconds: 600,
    tool,
    toolArgs,
    ...more,
});
const twelve = (what: string) => Array.from({ length: 12 }, (_, i) => `${what} ${i + 1}`).join('\n');
const note = twelve('Release step');
const connector = { mcpServer: 'ops', mcpServerLabel: 'Ops', mcpTool: 'deploy' };
const again = { rerunQuestion: twelve('Run it again') };

const thirty = (what: (n: number) => string) => Array.from({ length: 30 }, (_, i) => what(i + 1));
const people = thirty((n) => `person${n}@example.com`);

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

const longHost = `https://docs.example.com.${'harbor.'.repeat(35)}example.net/x`;
const inside = { addedArgs: ['_site'] };
const guests = people.slice(0, 14);
const mailed = (more = '') => prompt('send_email', { _exact_text: `From: me@example.com\nTo: ${guests.join(', ')}\nSubject: Hi\n${more}\nFirst words\nline two\nline three` });
const saveTo = `/srv/${'reports/'.repeat(50)}last.pdf`;
const event = { title: 'Harbor review', start: '2026-12-26T10:00:00', end: '2026-12-26T11:00:00', calendar_account: 'me@example.com', location: 'Pier 4', notify_attendees: guests };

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
        ['deploy', { code: 'a\nb', x: 1 }, /^a$/],
        ['deploy', { command: 'ls', x: 1 }, /\bls$/],
        ['deploy', { command: 'ls' }, /^ls$/],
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
    let saved: ReturnType<typeof Dimensions.get>;
    const hold = globalThis as { holdPreviewLayout?: boolean };
    beforeEach(() => {
        saved = Dimensions.get('window');
        hold.holdPreviewLayout = true;
        jest.useFakeTimers();
    });
    afterEach(async () => {
        jest.useRealTimers();
        hold.holdPreviewLayout = false;
        await act(async () => Dimensions.set({ window: saved }));
    });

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
                // The first words of a body, or the whole of a value.
                expect(shown).toBeGreaterThanOrEqual(/First words/.test(what.source) ? found.top + found.line : found.bottom);
            }
        });
    });

    it.each([
        ['prose', { target: 'prod', body: `${thirty((n) => `Paragraph ${n}`).join('\n')}\nsee https://example.com` }],
        ['a script', { script: thirty((n) => `curl https://example.com/${n}`).join('\n') }],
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
            ['a command', prompt('run_shell_command', { command: `echo Call with Maya and Devon\n${text}`, working_directory: '/Users/Shared/Studio/Documents' }), /^echo Call/, 2],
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
