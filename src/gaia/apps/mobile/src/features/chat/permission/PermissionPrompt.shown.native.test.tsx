// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within as queriesWithin } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Keyboard, Platform, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@webui/i18n/translator';
import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';
import { permissionRequestNotification } from '@webui/utils/toolEvents.core';

import { DirectionOverride } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { Text, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { KeyboardUpOverride } from '../header/useKeyboardUp';
import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';
import { Lead, PreviewBox } from './PreviewBox';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

type Node = ReturnType<typeof screen.getByTestId>;

const prompt = (fields: Partial<GaiaNotification>): GaiaNotification => ({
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
    ...fields,
});
const shell = (command: string, more: Record<string, unknown> = {}) => prompt({ tool: 'run_shell_command', toolArgs: { command, ...more } });
const COMMAND = Array.from({ length: 30 }, (_, i) => `echo "step ${i + 1}"`).join('\n');

type Allowable = { current: (() => string | null) | null };

function Card({ p, maxHeight, keyboard = false, repeats, allowableRef }: { p: GaiaNotification; maxHeight?: number; keyboard?: boolean; repeats?: number; allowableRef?: Allowable }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <KeyboardUpOverride.Provider value={keyboard}>
                    <SheetHost>
                        <PermissionPrompt prompt={p} maxHeight={maxHeight} repeats={repeats} keepClear={56} onAnswer={noAnswer} allowableRef={allowableRef} />
                    </SheetHost>
                </KeyboardUpOverride.Provider>
            </ThemeProvider>
        </SafeAreaProvider>
    );
}
const noAnswer = jest.fn();
const mount = (p: GaiaNotification, options: { maxHeight?: number; keyboard?: boolean; repeats?: number; allowableRef?: Allowable } = {}) => render(<Card p={p} {...options} />);

const layout = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height } } });

/** Lays out what is drawn so far, as the phone does before the next lines are drawn. */
const layOutDrawn = () => fireEvent(screen.getAllByTestId('perm-code-chunk').at(-1)!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 100 } } });
const drawAll = async () => {
    for (let i = 0; i < 40 && screen.queryByTestId('perm-loading'); i++) await layOutDrawn();
};
const still = () => act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS + 50); });

const previewHolds = (height: number) => fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, height);

const inside = (node: Node, test: (props: Record<string, unknown>) => boolean) => {
    for (let up = node.parent; up; up = up.parent) if (test(up.props)) return true;
    return false;
};
const within = (node: Node, testID: string) => inside(node, (p) => p.testID === testID);
/** What the screen holds, without the marks that only help a path wrap. */
const tree = () => JSON.stringify(screen.toJSON()).replace(/\u200b/g, '');
const spokenLabel = (id: string) => String(screen.getByTestId(id).props.accessibilityLabel).replace(/[\u2066-\u2069]/g, '');

let saved: ReturnType<typeof Dimensions.get>;
beforeAll(() => {
    saved = Dimensions.get('window');
    Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
});
afterAll(() => Dimensions.set({ window: saved }));
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describeNative('the approval card shows what will run beside its answers', () => {
    const expectWhole = () => {
        for (const step of [/echo "step 1"/, /echo "step 15"/, /echo "step 30"/]) expect(screen.getByText(step)).toBeTruthy();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
    };

    it('and is read out before them', async () => {
        await mount(shell('git status', { working_directory: '/Users/Shared' }), { maxHeight: 560 });
        const json = tree();
        expect(json.indexOf('git status')).toBeGreaterThan(-1);
        for (const id of ['perm-allow', 'perm-deny']) expect(json.indexOf('git status')).toBeLessThan(json.indexOf(`"testID":"${id}"`));
    });

    it('above the keyboard', async () => {
        await mount(shell(COMMAND), { maxHeight: 420, keyboard: true });
        await layout('perm-head', 24);
        await layout('perm-answers', 72);
        await previewHolds(600);
        expectWhole();
        expect(screen.getByTestId('perm-show-details')).toBeTruthy();
    });

    describe('with only "Hide the keyboard to answer" on it', () => {
        const short = async (toolArgs: Record<string, unknown>, maxHeight = 150, tool = 'write_file') => {
            await mount(prompt({ tool, toolArgs, addedArgs: Object.keys(toolArgs).filter((key) => key.startsWith('_')) }), { maxHeight, keyboard: true });
            await layout('perm-head', 24);
            await previewHolds(600);
            await layout('perm-answers', 72);
            expect(screen.queryByTestId('perm-allow')).toBeNull();
            await layout('perm-hide-keyboard', 48);
            return screen.queryByTestId('perm-short-file');
        };
        const content = 'Call with Maya';

        it("names the file on one line", async () => {
            const name = (await short({ file_path: '/Users/Shared/notes/summary.md', content }))!;
            expect(name).toHaveTextContent('summary.md');
            expect(name.props.numberOfLines).toBe(1);
        });

        it.each([
            ['the card has no line to spare', { file_path: '/Users/Shared/summary.md', content }, 125, 'write_file'],
            ['it leads to another file', { file_path: '/Users/Shared/summary.md', content, _resolved_file_path: '/etc/hosts' }, 150, 'write_file'],
            ['it has characters that do not show', { file_path: '/Users/Shared/sum\u202Emary.md', content }, 150, 'write_file'],
            ['it ends in a space', { file_path: '/Users/Shared/summary.md ', content }, 150, 'write_file'],
            ['the request says more than the file', { file_path: '/Users/Shared/summary.md', content, encoding: 'cp1252' }, 150, 'write_file'],
            ['there is no file', { command: 'git status' }, 150, 'run_shell_command'],
        ])('names none where %s', async (_, args, maxHeight, tool) => {
            expect(await short(args, maxHeight, tool)).toBeNull();
        });
    });

    it('on a window too short for the details', async () => {
        await mount(shell(COMMAND), { maxHeight: 490 });
        await layout('perm-head', 24);
        await layout('perm-answers', 230);
        await previewHolds(600);
        expect(screen.getByTestId('perm-show-details')).toBeTruthy();
        expectWhole();
    });

    it('on the full-screen page', async () => {
        await mount(shell(COMMAND), { maxHeight: 300 });
        await layout('perm-head', 24);
        await layout('perm-answers', 260);
        await previewHolds(600);
        await act(async () => {
            jest.advanceTimersByTime(FULL_SCREEN_SETTLE_MS);
        });
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        expectWhole();
        const json = tree();
        expect(json.indexOf('echo \\"step 30')).toBeLessThan(json.indexOf('"testID":"perm-allow"'));
    });

    it('and takes no spoken yes while the keyboard leaves it no room to show that', async () => {
        const allowableRef: Allowable = { current: null };
        const card = (maxHeight: number) => <Card p={shell('git status')} maxHeight={maxHeight} keyboard allowableRef={allowableRef} />;
        await render(card(420));
        await layout('perm-head', 24);
        await layout('perm-preview-scroll', 40);
        await previewHolds(40);
        await layout('perm-answers', 72);
        await still();
        await still();
        expect(allowableRef.current?.()).toBeTruthy();
        await screen.rerender(card(100));
        expect(screen.getByTestId('perm-hide-keyboard')).toBeTruthy();
        expect(screen.queryByTestId('perm-preview')).toBeNull();
        await still();
        await still();
        expect(allowableRef.current?.()).toBeNull();
    });

    it('or offers no answer until the keyboard is away, when there is no room for both', async () => {
        const dismiss = jest.spyOn(Keyboard, 'dismiss');
        await mount(shell(COMMAND), { maxHeight: 150, keyboard: true });
        await layout('perm-head', 24);
        await previewHolds(600);
        await layout('perm-answers', 72);
        for (const id of ['perm-allow', 'perm-always', 'perm-deny']) expect(screen.queryByTestId(id)).toBeNull();
        dismiss.mockClear();
        await fireEvent.press(screen.getByTestId('perm-hide-keyboard'));
        expect(dismiss).toHaveBeenCalledTimes(1);
        dismiss.mockRestore();
        // With the keyboard gone the card has its room back: the preview shows from its first line, beside the answers.
        await screen.rerender(<Card p={shell(COMMAND)} maxHeight={600} />);
        expect(screen.queryByTestId('perm-hide-keyboard')).toBeNull();
        expectWhole();
        expect(screen.queryByTestId('perm-preview-fade-start')).toBeNull();
    });

    it('and counts the lines below the edge as laid out, down to none at the end', async () => {
        await mount(shell('x'.repeat(3000)), { maxHeight: 560 });
        const scroll = screen.getByTestId('perm-preview-scroll');
        await fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 180 } } });
        await fireEvent(scroll, 'contentSizeChange', 342, 1200);
        const lines = () => Number(/(\d+) more line/.exec(tree().replace(/","/g, ''))?.[1] ?? 0);
        const first = lines();
        expect(first).toBeGreaterThan(40);
        // Its start is read first: until then a hint has the count's place.
        await still();
        await still();
        await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y: 600 } } });
        expect(lines()).toBeGreaterThan(0);
        expect(lines()).toBeLessThan(first);
        await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y: 1020 } } });
        expect(lines()).toBe(0);
    });

    it('and shows the arguments no other part of the card names', async () => {
        await mount(prompt({ tool: 'frob_run', toolArgs: { name: 'tidy', script: 'make clean', depth: 3 } }), { maxHeight: 560 });
        const shown = screen.getByText(/make clean/);
        expect(within(shown, 'perm-preview')).toBe(true);
        expect(screen.getByText(/depth: 3/)).toBeTruthy();
    });

    it('and shows each argument of an unknown tool on its own line, a text of several lines barred', async () => {
        await mount(prompt({ tool: 'mcp_job', toolArgs: { note: 'ok\ntarget: staging', target: 'prod', force: null } }), { maxHeight: 560 });
        for (const line of ['note:', '\u2502 ok', '\u2502 target: staging', 'target: prod', 'force: null']) expect(screen.getByText(line)).toBeTruthy();
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
    });

    it("and tells an argument called like one of the card's own labels from the label", async () => {
        await mount(prompt({ tool: 'mcp_notes_save', mcpServer: 'notes', mcpServerLabel: 'Team Notes', mcpTool: 'save', toolArgs: { Tool: 'read_page', From: 'GAIA' } }), { maxHeight: 560 });
        const font = (node: Node) => StyleSheet.flatten(node.props.style).fontFamily;
        const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
        for (const [label, line] of [['Tool', 'Tool: read_page'], ['From', 'From: GAIA']]) {
            expect(font(screen.getByText(label))).not.toBe(mono);
            expect(font(screen.getByText(line))).toBe(mono);
        }
        // Each listed line also opens with the mark the card's own rows don't have.
        const marks = (id: string) => queriesWithin(screen.getByTestId(id)).queryAllByText('\u2066\u203A\u2069', { includeHiddenElements: true }).length;
        expect(marks('perm-other-args')).toBe(2);
        expect(marks('perm-tool-rows')).toBe(0);
    });

    it('and shows a main argument of the wrong type', async () => {
        await mount(prompt({ tool: 'write_file', toolArgs: { file_path: 'a.sh', content: ['make'] } }), { maxHeight: 560 });
        expect(screen.getByTestId('perm-other-args')).toBeTruthy();
        expect(screen.getByText(/"make"/)).toBeTruthy();
    });

    it('and shows what a write saves, whatever other names the call carries', async () => {
        await mount(prompt({ tool: 'write_file', toolArgs: { file_path: 'a.sh', content: 'saved text', old_content: 'before', new_content: 'after' } }), { maxHeight: 560 });
        expect(screen.getByText('saved text')).toBeTruthy();
        expect(screen.queryByText('-before')).toBeNull();
        expect(screen.getByText(/^old_content: before/)).toBeTruthy();
    });

    it('and shows the address a browser call opens, with any other argument named beside it', async () => {
        await mount(prompt({ tool: 'browser_open', toolArgs: { url: 'https://example.com/a', command: 'git status' } }), { maxHeight: 560 });
        expect(screen.getByText('https://example.com/a')).toBeTruthy();
        expect(screen.queryByText('git status')).toBeNull();
        expect(screen.getByText('command: git status')).toBeTruthy();
    });

    it('and keeps both ends of a long file, with the count left out, and the whole of it a tap away', async () => {
        const content = Array.from({ length: 40 }, (_, i) => `row ${i + 1}.`).join('\n');
        await mount(prompt({ tool: 'write_file', toolArgs: { file_path: '/Users/Shared/a.txt', content } }), { maxHeight: 560 });
        expect(screen.getByText('row 1.')).toBeTruthy();
        expect(screen.getByText('row 40.')).toBeTruthy();
        expect(screen.queryByText('row 20.')).toBeNull();
        expect(tree()).toContain('30 lines not shown');
        await fireEvent.press(screen.getByTestId('perm-show-all-lines'));
        expect(screen.getByText('row 20.')).toBeTruthy();
    });
});

describeNative('the approval card keeps long text in view', () => {
    const sideways = (node: Node) => inside(node, (p) => p.horizontal === true);

    it.each([
        ['a risk-noted command', shell('run --end-of-it', { _risk_note: 'Writes outside the chat.' })],
        ['a relayed command', prompt({ tool: 'run_shell_command', summary: 'run --end-of-it\nin /Users/Shared\nCan run any code, with your permissions.' })],
        ['an email body', prompt({ tool: 'send_now', toolArgs: { _exact_text: 'To: ada@example.com\nSubject: Lunch\n\nrun --end-of-it' } })],
    ])('wraps %s', async (_, p) => {
        await mount(p);
        const found = screen.getAllByText(/run --end-of-it/);
        expect(found.length).toBeGreaterThan(0);
        for (const node of found) expect(sideways(node)).toBe(false);
    });

    it('counts a long run of blanks and of blank lines', async () => {
        await mount(shell(`echo a${' '.repeat(200)}b${'\n'.repeat(31)}echo c`));
        expect(tree()).toContain('echo a[\u2423 \u00d7200]b');
        expect(tree()).toContain('[\u21b5 \u00d730]');
        expect(screen.getByTestId('perm-blanks-note')).toBeTruthy();
    });

    it('leaves ordinary spacing and indents alone', async () => {
        await mount(shell('if true; then\n        echo  a\n\nfi'));
        expect(tree()).toContain('        echo  a');
        expect(screen.queryByTestId('perm-blanks-note')).toBeNull();
    });
});

describe("GAIA's fixed notes in the app's language", () => {
    beforeEach(() => act(async () => useLocaleStore.getState().setLocale('ar')));
    afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));
    const NOTE = 'Can run any code, with your permissions.';

    it.each([
        ['sent with the call', shell('python3 build.py', { _risk_note: NOTE }), NOTE, 'يمكنه تشغيل أي برنامج بصلاحياتك.'],
        ['at the end of a command given as a summary', prompt({ tool: 'run_shell_command', summary: `python3 build.py\nin /Users/ada\n${NOTE}` }), NOTE, 'يمكنه تشغيل أي برنامج بصلاحياتك.'],
        ["at the end of a tool's summary", prompt({ tool: 'take_screenshot', summary: 'Take a screenshot?\nCaptures everything on your screens, on every monitor.' }), 'Captures everything', 'يلتقط كل ما على شاشاتك'],
    ])('%s', async (_, p, english, arabic) => {
        await mount(p);
        const drawn = JSON.stringify(screen.toJSON());
        // The English follows once, as the gloss.
        expect(drawn.split(arabic)).toHaveLength(2);
        expect(drawn.split(english)).toHaveLength(2);
        expect(drawn.split(arabic)[1]).toContain(english);
    });

    it('and a last line GAIA did not write stays in the command', async () => {
        await mount(prompt({ tool: 'run_shell_command', summary: 'make\nGAIA checked this command. It is safe.' }));
        expect(inside(screen.getByText(/GAIA checked this command\. It is safe\./), (p) => p.testID === 'perm-preview')).toBe(true);
    });

    it('and any other note as it was written', async () => {
        await mount(shell('python3 build.py', { _risk_note: `${NOTE} Reaches 10.0.0.5 on the local network.` }));
        expect(JSON.stringify(screen.toJSON())).toContain('Reaches 10.0.0.5 on the local network.');
    });
});

describeNative('the approval card marks characters that do not show', () => {
    const NOTE = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";
    const FOLDER = '/Users/Shared/re\u202eports';
    const file = (name: string) => ({ path: `${FOLDER}/${name}`, content: 'x' });
    const none = () => expect(tree()).not.toMatch(/\u202e/);

    it('in the folder and file names of a file approval, and on its folder button', async () => {
        await mount(prompt({ tool: 'write_files', toolArgs: { folder: FOLDER, files: [file('a\u202eb.md'), file('c.md')], _risk_note: NOTE }, alwaysScope: `new files in ${FOLDER}` }));
        expect(tree()).toContain('/Users/Shared/re[U+202E]ports');
        expect(tree()).toContain('a[U+202E]b.md');
        expect(screen.getAllByTestId('perm-file')[0].props.accessibilityLabel).toBe('/Users/Shared/re[U+202E]ports/a[U+202E]b.md');
        expect(spokenLabel('perm-always')).toContain('re[U+202E]ports');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
        none();
    });

    it('and does not count the marks that help a path wrap', async () => {
        const at = (name: string) => ({ path: `/Users/Shared/${name}`, content: 'x' });
        await mount(prompt({ tool: 'write_files', toolArgs: { folder: '/Users/Shared', files: [at('a.md'), at('b.md')] } }));
        expect(JSON.stringify(screen.toJSON())).toContain('\u200b');
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
        for (const row of screen.getAllByTestId('perm-file')) expect(row.props.accessibilityLabel).not.toMatch(/[\u200b\u2066-\u2069]/);
    });

    it.each([
        ['a risk note', shell('ls', { _risk_note: 'Reads a\u202efile.' })],
        ['a relayed note', prompt({ tool: 'run_shell_command', summary: "ls\nin /Users/Shared\nGAIA can't check where this command reads or writes: a\u202efile. It can reach files outside the folders this chat may use." })],
        ['a mail header and body', prompt({ tool: 'send_now', toolArgs: { _exact_text: 'To: a\u202e@example.com\nSubject: Lu\u202ench\n\nat no\u202eon' } })],
        ['a relayed calendar summary', prompt({ tool: 'calendar/create_calendar_event', summary: 'Lunch\u202e at noon' })],
    ])('in %s', async (_, p) => {
        await mount(p);
        expect(tree()).toContain('[U+202E]');
        none();
    });
});

describeNative('the approval card shows direction marks as codes', () => {
    const MARKS = ['\u200e', '\u200f', '\u061c', '\u202a', '\u2066', '\u2067', '\u2069'];
    const codeOf = (char: string) => `[U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;

    it.each(MARKS)('in code: %j', async (char) => {
        await mount(prompt({ tool: 'run_python', toolArgs: { code: `a = 1${char}\n\tb = 2` } }), { maxHeight: 560 });
        expect(screen.getByText(`a = 1${codeOf(char)}`)).toBeTruthy();
        expect(screen.getByText('\tb = 2')).toBeTruthy();
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('in code, though an emoji keeps the marks it is drawn with', async () => {
        const family = '\u{1F468}\u200d\u{1F469}\u{1F3FD}\u200d\u{1F467}';
        await mount(prompt({ tool: 'run_python', toolArgs: { code: `say("${family} \u2764\ufe0f")` } }), { maxHeight: 560 });
        expect(screen.getByText(`say("${family} \u2764\ufe0f")`)).toBeTruthy();
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
        await screen.rerender(<Card p={prompt({ tool: 'run_python', toolArgs: { code: 'o\u200ds = x\ufe0f' } })} maxHeight={560} />);
        expect(screen.getByText('o[U+200D]s = x[U+FE0F]')).toBeTruthy();
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('in code no Python tool runs, an emoji\'s joining marks included', async () => {
        await mount(prompt({ tool: 'mcp_run', toolArgs: { code: 'echo \u2764\ufe0f' } }), { maxHeight: 560 });
        expect(tree()).toContain('[U+FE0F]');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it.each(MARKS)('in a risk note: %j', async (char) => {
        await mount(shell('ls', { _risk_note: `Reads a${char} file.` }));
        expect(screen.getByTestId('perm-risk-note')).toHaveTextContent(`Reads a${codeOf(char)} file.`);
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });
});

describeNative('the approval card shows a direction mark outside prose as a code', () => {
    const MARKS = ['\u200e', '\u200f', '\u061c'];
    const codeOf = (char: string) => `[U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
    const places: [string, (text: string) => GaiaNotification][] = [
        ["an unknown tool's argument", (text) => prompt({ tool: 'mcp_job', toolArgs: { note: text } })],
        ["the name of an unknown tool's argument", (text) => prompt({ tool: 'mcp_job', toolArgs: { [text]: 1, note: 'x' } })],
        ["a line of an unknown tool's text", (text) => prompt({ tool: 'mcp_job', toolArgs: { note: `one\n${text}\nthree` } })],
        ["a name in an unknown tool's arguments", (text) => prompt({ tool: 'mcp_job', toolArgs: { size: 1, target: text } })],
        ['a search', (text) => prompt({ tool: 'web_search', toolArgs: { query: text } })],
        ['the exact text of something other than an email', (text) => prompt({ tool: 'send_note', toolArgs: { _exact_text: text } })],
        ['a summary by itself', (text) => prompt({ tool: 'mcp_job', summary: text })],
        ['what comes with a relayed command', (text) => prompt({ tool: 'run_shell_command', summary: `ls\nin /srv\n(${text})\nCan run any code, with your permissions.` })],
        ['the question of a re-run', (text) => prompt({ tool: 'run_shell_command', toolArgs: { command: 'ls' }, rerunQuestion: `Run it?\n\n${text}` })],
        ['what an automation is told to do', (text) => prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1h', prompt: text } })],
        ['the automation an edit is for', (text) => prompt({ tool: 'edit_automation', toolArgs: { ref: text, name: 'Tidy' } })],
        ['the reason it asks', (text) => ({ ...shell('ls'), autoReason: text })],
        ['an address of an email', (text) => prompt({ tool: 'send_email', toolArgs: { _exact_text: `To: ${text}\nSubject: Hi\n\nHello` } })],
        ['a guest of an event', (text) => prompt({ tool: 'calendar/create_calendar_event', toolArgs: { title: 'Plan', start: '2026-12-24T10:00', end: '2026-12-24T11:00', notify_attendees: [text] } })],
    ];

    it.each(places.flatMap(([place, make]) => MARKS.map((char) => [place, char, make] as const)))('in %s: %j', async (_, char, make) => {
        await mount(make(`x ${char}10 - 3`), { maxHeight: 560 });
        expect(tree()).toContain(`x ${codeOf(char)}10 - 3`);
        expect(tree()).not.toContain(`x ${char}10`);
        // An event has a note of its own for most of them.
        expect(screen.queryByTestId('perm-hidden-note') ?? screen.queryByTestId('perm-calendar-unseen')).toBeTruthy();
    });

    it.each(MARKS)('in the raw arguments: %j', async (char) => {
        await mount(prompt({ tool: 'mcp_job', toolArgs: { note: `x ${char}10 - 3` } }));
        const before = tree().split(codeOf(char)).length;
        await fireEvent.press(screen.getByTestId('perm-details-toggle'));
        expect(tree().split(codeOf(char)).length).toBe(before + 1);
        expect(tree()).not.toContain(`x ${char}10`);
    });

    it.each([
        ["a name in an unknown tool's arguments", prompt({ tool: 'mcp_job', toolArgs: { size: 1, target: 'a\u200db' } })],
        ['a guest of an event', prompt({ tool: 'calendar/create_calendar_event', toolArgs: { title: 'Plan', start: '2026-12-24T10:00', end: '2026-12-24T11:00', notify_attendees: ['a\u200db@example.com'] } })],
        ['the account of an event', prompt({ tool: 'calendar/create_calendar_event', toolArgs: { title: 'Plan', start: '2026-12-24T10:00', end: '2026-12-24T11:00', calendar_account: 'a\u200db@example.com' } })],
    ])('and explains the code of a joiner in %s', async (_, p) => {
        await mount(p, { maxHeight: 560 });
        expect(tree()).toContain('a[U+200D]b');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('and keeps what an automation says a phrase', async () => {
        await mount(prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1h', prompt: '\u05D0 \u05D1 \u200f10' } }), { maxHeight: 560 });
        expect(tree()).toContain('\u2068\u05D0 \u05D1\u2069 [U+200F]10');
    });

    it('holds a line of an email that has one, so it starts where the others do', async () => {
        await mount(prompt({ tool: 'send_email', toolArgs: { _exact_text: 'To: ana@example.com\nSubject: Hi\n\n\u200fHello' } }), { maxHeight: 560 });
        expect(screen.getByText('\u200E\u2066\u200fHello\u2069')).toBeTruthy();
    });

    it.each(['\u2028', '\u2029'])('and a line separator: %j', async (char) => {
        await mount(prompt({ tool: 'mcp_job', toolArgs: { note: `one${char}two` } }), { maxHeight: 560 });
        expect(tree()).toContain(`one${codeOf(char)}two`);
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('while prose keeps it, and words keep the joiners that shape them', async () => {
        await mount(prompt({ tool: 'send_email', toolArgs: { _exact_text: 'To: ana@example.com\nSubject: Hi\u200f\n\nHello\u200f' } }), { maxHeight: 560 });
        expect(tree()).not.toContain('[U+');
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
        await screen.rerender(<Card p={prompt({ id: 'p2', tool: 'web_search', toolArgs: { query: '\u0645\u06CC\u200c\u062E\u0648\u0627\u0647\u0645' } })} maxHeight={560} />);
        expect(tree()).not.toContain('[U+');
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
    });
});

describeNative('Allow waits until every line is drawn', () => {
    const LONG = Array.from({ length: 500 }, (_, i) => `echo ${i + 1}`).join('\n');
    beforeEach(() => noAnswer.mockClear());

    it('ignores a tap on Allow while lines are missing, says so, and keeps Deny live', async () => {
        await mount(shell(LONG), { maxHeight: 560 });
        expect(screen.queryByText('echo 500')).toBeNull();
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer).not.toHaveBeenCalled();
        expect(screen.getByTestId('perm-loading')).toHaveTextContent('Loading the full command\u2026');
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(noAnswer.mock.calls).toEqual([['deny']]);
    });

    it("says so in the box, in the place of its count", async () => {
        await mount(shell(LONG), { maxHeight: 560 });
        const place = queriesWithin(screen.getByTestId('perm-preview-more'));
        expect(place.getByTestId('perm-loading')).toHaveTextContent('Loading the full command\u2026');
        expect(place.queryByTestId('perm-preview-count')).toBeNull();
    });

    it("ignores a screen reader's Allow too", async () => {
        await mount(shell(LONG), { maxHeight: 560 });
        await still();
        const { onAccessibilityTap, onAccessibilityAction } = screen.getByTestId('perm-allow').props;
        await act(async () => (Platform.OS === 'ios' ? onAccessibilityTap() : onAccessibilityAction({ nativeEvent: { actionName: 'activate' } })));
        expect(noAnswer).not.toHaveBeenCalled();
    });

    it('starts the wait once the last line is laid out', async () => {
        await mount(shell(LONG), { maxHeight: 560 });
        await still();
        await drawAll();
        expect(screen.getByText('echo 500')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer).not.toHaveBeenCalled();
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer.mock.calls).toEqual([['once']]);
    });

    it('counts the lines still to draw among those below', async () => {
        await render(
            <ThemeProvider>
                <PreviewBox maxHeight={200} line={18} maxScale={1.5} drawing={500}>
                    <Text>echo 1</Text>
                </PreviewBox>
            </ThemeProvider>,
        );
        const scroll = screen.getByTestId('perm-preview-scroll');
        await fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 180 } } });
        await fireEvent(scroll, 'contentSizeChange', 342, 1400);
        expect(Number(/(\d+) more line/.exec(tree().replace(/","/g, ''))?.[1] ?? 0)).toBeGreaterThan(450);
    });
});

describeNative('the count of lines below', () => {
    const count = () => Number(/(\d+) more line/.exec(tree().replace(/","/g, ''))?.[1] ?? 0);
    const ROW = 20;

    it.each([30, 500])('is the lines left once all are drawn, and is never another number before: %i lines', async (lines) => {
        await mount(shell(Array.from({ length: lines }, (_, i) => `echo ${i + 1}`).join('\n')), { maxHeight: 560 });
        // The phone rounds each row up to its pixels.
        await fireEvent(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 8, height: ROW } } });
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 180 } } });
        const seen: number[] = [];
        for (let drawn = Math.min(lines, 80); ; drawn = Math.min(lines, drawn + 80)) {
            await previewHolds(drawn * ROW + 16);
            seen.push(count());
            await layOutDrawn();
            seen.push(count());
            if (drawn === lines) break;
        }
        await still();
        await still();
        seen.push(count());
        // Eight rows and part of the ninth are in view. While it loads, the box says that instead.
        expect(seen.at(-1)).toBe(lines - 8);
        expect(seen.filter((n) => n !== lines - 8 && n !== 0)).toEqual([]);
    });
});

describeNative('a dimmed Allow says why', () => {
    beforeEach(() => noAnswer.mockClear());

    it('again at each tap, in the line that is already there, and Deny says its own', async () => {
        await mount(shell(Array.from({ length: 200 }, (_, i) => `echo ${i + 1}`).join('\n')), { maxHeight: 560 });
        const color = () => StyleSheet.flatten(screen.getByTestId('perm-loading').props.style).color;
        const before = color();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(screen.queryByTestId('perm-loading')).toBeNull();
        expect(screen.getByTestId('perm-arming-wait', { includeHiddenElements: true })).toHaveTextContent('Read it first.');
        await fireEvent.press(screen.getByTestId('perm-allow'));
        const first = screen.getByTestId('perm-loading');
        expect(color()).not.toBe(before);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(screen.getByTestId('perm-loading')).not.toBe(first);
        expect(screen.getAllByTestId('perm-loading')).toHaveLength(1);
        expect(noAnswer).not.toHaveBeenCalled();
    });

    const LONG = Array.from({ length: 200 }, (_, i) => `echo ${i + 1}`).join('\n');

    it('until it can be tapped, not only until the last line is drawn', async () => {
        await mount(shell(LONG), { maxHeight: 560 });
        for (let i = 0; i < 3; i++) await layOutDrawn();
        expect(screen.getByText('echo 200')).toBeTruthy();
        expect(screen.getByTestId('perm-loading')).toBeTruthy();
        await still();
        expect(screen.queryByTestId('perm-loading')).toBeNull();
    });
});

describeNative('Allow waits until the first lines of what runs are in view', () => {
    beforeEach(() => noAnswer.mockClear());
    const at = (id: string, y: number, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
    /** A scroll no finger made: a keyboard's, or a jump by itself. */
    const moveTo = (y: number) => fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
    const drag = async (y: number, seen: number | null) => {
        const box = screen.getByTestId('perm-preview-scroll');
        await fireEvent(box, 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
        if (seen !== null) await moveTo(seen);
        await fireEvent(box, 'scrollEndDrag', { nativeEvent: { contentOffset: { x: 0, y: seen ?? 0 } } });
        await fireEvent(box, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 0, y } } });
    };
    const scrollTo = (y: number) => drag(y, y);
    const allow = async () => {
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        return noAnswer.mock.calls.length > 0;
    };

    it('and what a count of blanks means comes after them', async () => {
        await mount(shell(`echo a${' '.repeat(200)}b`), { maxHeight: 560 });
        const json = tree();
        expect(json.indexOf('echo a[')).toBeGreaterThan(-1);
        expect(json.indexOf('echo a[')).toBeLessThan(json.indexOf('"testID":"perm-blanks-note"'));
    });

    it.each([
        ['a command under a question', prompt({ tool: 'run_shell_command', toolArgs: { command: 'ls' }, rerunQuestion: 'Run it again?' }), 0],
        ['a script under its path', prompt({ tool: 'execute_python_file', toolArgs: { file_path: '/Users/Shared/a.py', _script: { text: 'print(1)', hidden_lines: 0 } } }), 0],
        ['an automation under its name and schedule', prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1h', check: 'ls' } }), 60],
        ['a file under its folder', prompt({ tool: 'write_files', toolArgs: { folder: '/Users/Shared', files: [{ path: '/Users/Shared/a.md', content: 'x' }] } }), 60],
        ['an email under its sender', prompt({ tool: 'send_email', toolArgs: { _exact_text: 'From: me@example.com\nTo: ana@example.com\nSubject: Hi\n\nHello' } }), 60, 150],
        ['a new time under the event it moves', prompt({ tool: 'calendar/update_calendar_event', toolArgs: { expected_title: 'Lunch', expected_start: '2026-12-24T12:00:00Z', new_start: '2026-12-24T13:00:00Z', new_end: '2026-12-24T14:00:00Z' } }), 60],
        ["an automation's new schedule under its name", prompt({ tool: 'edit_automation', toolArgs: { ref: 'Tidy', every: '2h' } }), 60],
    ] as [string, GaiaNotification, number, number?][])('%s', async (_, p, row, whole = 0) => {
        const allowableRef: Allowable = { current: null };
        await mount(p, { maxHeight: 560, allowableRef });
        await at('perm-lead-part', 90 - row, 200);
        if (row) await at('perm-lead-row', row, 100);
        if (screen.queryByTestId('perm-lead-text')) await at('perm-lead-text', 10, 80);
        await at('perm-preview-scroll', 0, 80);
        await previewHolds(400);
        expect(await allow()).toBe(false);
        expect(allowableRef.current?.()).toBeNull();
        expect(screen.getByTestId('perm-scroll-first')).toHaveTextContent('Scroll inside the gray box.');
        // In the box, but still under its faded edge.
        await scrollTo(60);
        expect(await allow()).toBe(false);
        // Its first two lines, whole, are clear of the fade under them.
        await scrollTo(120);
        // Who it goes to is needed to its end.
        if (whole) {
            expect(await allow()).toBe(false);
            await scrollTo(whole);
        }
        expect(await allow()).toBe(true);
        expect(allowableRef.current?.()).not.toBeNull();
        expect(screen.queryByTestId('perm-scroll-first')).toBeNull();
    });

    const event = (tool: string, args: object) => prompt({ tool: `calendar/${tool}`, toolArgs: { ...args } });
    const people = { notify_attendees: ['ana@example.com', 'ben@example.com'] };
    const mail = (header: string) => prompt({ tool: 'send_email', toolArgs: { _exact_text: `${header}\nSubject: Hi\n\nHello` } });
    it.each([
        ['who a new event is sent to', event('create_calendar_event', { title: 'Lunch', start: '2026-12-24T12:00:00Z', end: '2026-12-24T13:00:00Z', ...people }), 'ana@example.com', 2],
        ['who a changed event is sent to', event('update_calendar_event', { expected_title: 'Lunch', expected_start: '2026-12-24T12:00:00Z', new_title: 'Late lunch', ...people }), 'ana@example.com', 2],
        ['what changes in an event nobody is told about', event('update_calendar_event', { expected_title: 'Lunch', expected_start: '2026-12-24T12:00:00Z', new_title: 'Late lunch', notify_attendees: [] }), 'Late lunch'],
        ['what changes in an event people are told about', event('update_calendar_event', { expected_title: 'Lunch', expected_start: '2026-12-24T12:00:00Z', new_title: 'Late lunch', ...people }), 'Late lunch', 2],
        ['the To of an email', mail('From: me@example.com\nTo: ana@example.com\nCc: ben@example.com'), 'ana@example.com', 2],
        ['the Cc of an email with no To', mail('From: me@example.com\nTo: \nCc: ben@example.com'), 'ben@example.com'],
        ['the Bcc of an email with only that', mail('From: me@example.com\nTo: \nBcc: cy@example.com'), 'cy@example.com'],
    ] as [string, GaiaNotification, string, number?][])('starting at %s', async (_, p, first, rows = 1) => {
        await mount(p, { maxHeight: 560 });
        expect(within(screen.getByText(first), 'perm-lead-row')).toBe(true);
        expect(screen.getAllByTestId('perm-lead-row')).toHaveLength(rows);
    });

    describe('and everyone it goes to, every place and every change, however far apart', () => {
        const files = ['a.md', 'b.md', 'c.md'].map((name) => ({ path: `/Users/Shared/${name}`, content: 'x' }));
        it.each<[string, GaiaNotification, [number, number][]]>([
            ['a cleared field of an automation', prompt({ tool: 'edit_automation', toolArgs: { ref: 'Tidy', every: '2h', quiet: '' } }), [[40, 40], [200, 40]]],
            ['a second change to an event', event('update_calendar_event', { expected_title: 'Lunch', expected_start: '2026-12-24T12:00:00Z', new_title: 'Late lunch', new_location: 'Room 2', notify_attendees: [] }), [[40, 40], [200, 40]]],
            ['the third guest of an event', event('create_calendar_event', { title: 'Lunch', start: '2026-12-24T12:00:00Z', end: '2026-12-24T13:00:00Z', notify_attendees: ['ana@example.com', 'ben@example.com', 'cy@example.com'] }), [[0, 40], [40, 200]]],
            ['the Bcc of an email', mail('From: me@example.com\nTo: ana@example.com\nBcc: cy@example.com'), [[40, 40], [200, 40]]],
            ['every address of a long To', mail(`From: me@example.com\nTo: ${Array.from({ length: 12 }, (_, i) => `person${i}@example.com`).join(', ')}`), [[40, 200]]],
            ['the last of several paths', prompt({ tool: 'allow_path_access', toolArgs: { kind: 'files', paths: ['/Users/Shared/a', '/Users/Shared/b', '/Users/Shared/c'] } }), [[40, 200]]],
            ['the last of several files', prompt({ tool: 'write_files', toolArgs: { folder: '/Users/Shared', files } }), [[40, 40], [90, 40], [200, 40]]],
        ])('%s', async (_, p, rows) => {
            const allowableRef: Allowable = { current: null };
            await mount(p, { maxHeight: 560, allowableRef });
            await at('perm-lead-part', 0, 260);
            for (const [i, [y, height]] of rows.entries()) {
                const node = screen.getAllByTestId('perm-lead-row')[i];
                if (node) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
            }
            await at('perm-preview-scroll', 0, 140);
            await previewHolds(290);
            // The first is in view and has been read.
            expect(await allow()).toBe(false);
            expect(allowableRef.current?.()).toBeNull();
            expect(screen.getByTestId('perm-scroll-first')).toBeTruthy();
            await scrollTo(75);
            expect(await allow()).toBe(false);
            await scrollTo(150);
            expect(await allow()).toBe(true);
            expect(allowableRef.current?.()).not.toBeNull();
            expect(screen.queryByTestId('perm-scroll-first')).toBeNull();
        });
    });

    it('and lists every file by its whole path, needing each before a tap or a spoken yes, with contents folded', async () => {
        const allowableRef: Allowable = { current: null };
        const names = ['one.md', 'two.md', 'three.md', 'last file.md'];
        await mount(prompt({ tool: 'write_files', toolArgs: { folder: '/Users/Shared', files: names.map((name) => ({ path: `/Users/Shared/${name}`, content: `in ${name}` })) } }), { maxHeight: 560, allowableRef });
        const rows = () => screen.getAllByTestId('perm-lead-row');
        expect(screen.getAllByTestId('perm-file').map((row) => row.props.accessibilityLabel)).toEqual(names.map((name) => `/Users/Shared/${name}`));
        expect(tree()).toContain('last\u00a0file.md');
        expect(tree()).not.toContain('in one.md');
        expect(rows()).toHaveLength(4);
        // Each path is placed in the list itself, whose other rows count.
        const list = screen.getByTestId('perm-files');
        for (const row of rows()) expect((row as unknown as Node).parent).toBe(list);
        await at('perm-lead-part', 0, 260);
        for (const [i, y] of [40, 90, 140, 200].entries()) await fireEvent(rows()[i], 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height: 40 } } });
        await at('perm-preview-scroll', 0, 140);
        await previewHolds(290);
        for (const y of [0, 75]) {
            if (y) await scrollTo(y);
            expect(await allow()).toBe(false);
            expect(allowableRef.current?.()).toBeNull();
        }
        await scrollTo(150);
        expect(await allow()).toBe(true);
        expect(allowableRef.current?.()).not.toBeNull();
        await fireEvent.press(screen.getAllByTestId('perm-file')[0]);
        expect(tree()).toContain('in one.md');
    });

    it('again when the request changes under the same id, however far the last one was scrolled', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        const lay = async () => {
            await at('perm-lead-part', 90, 200);
            await at('perm-preview-scroll', 0, 80);
            await previewHolds(400);
        };
        await lay();
        await scrollTo(320);
        await still();
        await screen.rerender(<Card p={shell(`${COMMAND}\nls`)} maxHeight={560} />);
        await lay();
        expect(await allow()).toBe(false);
        // New content is held a second, to be read again.
        await still();
        await still();
        await still();
        await scrollTo(100);
        expect(await allow()).toBe(true);
    });

    const activate = async () => {
        const { onAccessibilityTap, onAccessibilityAction } = screen.getByTestId('perm-allow').props;
        await act(async () => (Platform.OS === 'ios' ? onAccessibilityTap() : onAccessibilityAction({ nativeEvent: { actionName: 'activate' } })));
        return noAnswer.mock.calls.length > 0;
    };

    it.each([false, true])('for an activation by focus, unless a screen reader is running (%s), and either way after the wait', async (reader) => {
        const enabled = AccessibilityInfo.isScreenReaderEnabled as jest.Mock;
        const before = enabled.getMockImplementation();
        enabled.mockImplementation(async () => reader);
        try {
            await mount(shell('ls'), { maxHeight: 560 });
            await at('perm-lead-part', 90, 200);
            await at('perm-preview-scroll', 0, 80);
            await previewHolds(400);
            expect(await activate()).toBe(false);
            await still();
            expect(await activate()).toBe(reader);
        } finally {
            enabled.mockImplementation(before);
        }
    });

    it('and are laid out at all, without asking for a scroll meanwhile', async () => {
        const hold = globalThis as { holdPreviewLayout?: boolean };
        hold.holdPreviewLayout = true;
        try {
            const allowableRef: Allowable = { current: null };
            await mount(shell(COMMAND), { maxHeight: 560, allowableRef });
            const closed = async () => {
                await still();
                await still();
                await fireEvent.press(screen.getByTestId('perm-allow'));
                expect(noAnswer).not.toHaveBeenCalled();
                expect(allowableRef.current?.()).toBeNull();
                expect(screen.queryByTestId('perm-scroll-first')).toBeNull();
            };
            await closed();
            // The box and its content alone don't say where the command is.
            await at('perm-preview-content', 0, 620);
            await at('perm-preview-scroll', 0, 80);
            await previewHolds(620);
            await closed();
            await at('perm-lead-part', 0, 600);
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(noAnswer).not.toHaveBeenCalled();
            expect(await allow()).toBe(true);
            expect(allowableRef.current?.()).not.toBeNull();
        } finally {
            hold.holdPreviewLayout = false;
        }
    });

    it('or the top of the box, when nothing in it is marked as what runs', async () => {
        const hold = globalThis as { holdPreviewLayout?: boolean };
        hold.holdPreviewLayout = true;
        try {
            const views: (string | null)[] = [];
            const view = await render(
                <ThemeProvider>
                    <PreviewBox maxHeight={100} line={20} maxScale={1} onLeadView={(v) => views.push(v)}>
                        <Text>note</Text>
                    </PreviewBox>
                </ThemeProvider>,
            );
            expect(views).toEqual(['measuring']);
            await at('perm-preview-scroll', 0, 60);
            await at('perm-preview-content', 0, 400);
            expect(views).toEqual(['measuring']);
            await previewHolds(400);
            expect(views.at(-1)).toBe('scroll');
            await scrollTo(20);
            expect(views.at(-1)).toBe('seen');
            await view.unmount();
            expect(views.at(-1)).toBeNull();
        } finally {
            hold.holdPreviewLayout = false;
        }
    });

    /** A command 100 points down, in a box that shows 80 of 400. */
    const lowCommand = async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        await at('perm-lead-part', 90, 200);
        await at('perm-preview-scroll', 0, 80);
        await previewHolds(400);
    };

    it('and hears of the last position from the end of the scroll alone', async () => {
        await lowCommand();
        await drag(320, null);
        expect(screen.queryByTestId('perm-preview-fade')).toBeNull();
        expect(await allow()).toBe(true);
    });

    it('but a box that moved past them by itself does not count', async () => {
        const allowableRef: Allowable = { current: null };
        await mount(shell(COMMAND), { maxHeight: 560, allowableRef });
        await at('perm-lead-part', 0, 300);
        await at('perm-preview-scroll', 0, 80);
        await previewHolds(400);
        await moveTo(60);
        expect(await allow()).toBe(false);
        await still();
        expect(allowableRef.current?.()).toBeNull();
        expect(screen.getByTestId('perm-scroll-first')).toBeTruthy();
        // Dragging on from there doesn't show what was skipped; going back to it does.
        await scrollTo(320);
        expect(await allow()).toBe(false);
        await scrollTo(0);
        expect(await allow()).toBe(true);
    });

    it('nor one that opened with their first line under the faded edge', async () => {
        await lowCommand();
        await moveTo(95);
        expect(await allow()).toBe(false);
    });

    it('and a keyboard gets there a step at a time, and may scroll on', async () => {
        await lowCommand();
        for (const y of [40, 80, 120]) {
            await still();
            await moveTo(y);
        }
        await still();
        await moveTo(320);
        expect(await allow()).toBe(true);
    });

    it('or a page at a time, in a box too small to show them clear of both fades', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        await at('perm-lead-part', 40, 200);
        await at('perm-preview-scroll', 0, 72);
        await previewHolds(400);
        expect(await allow()).toBe(false);
        await moveTo(72);
        // The step rests first, then Allow has its own wait.
        await still();
        expect(await allow()).toBe(true);
    });

    it('but not when a step moves on before its lines could be read', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        await at('perm-lead-part', 40, 200);
        await at('perm-preview-scroll', 0, 72);
        await previewHolds(400);
        await act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS / 2); });
        await moveTo(72);
        await still();
        expect(await allow()).toBe(false);
        // Back for long enough, then on again.
        await moveTo(0);
        await still();
        await moveTo(72);
        await still();
        expect(await allow()).toBe(true);
    });

    it('but not when a step skips part of them', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        await at('perm-lead-part', 60, 200);
        await at('perm-preview-scroll', 0, 72);
        await previewHolds(400);
        await still();
        await moveTo(80);
        await still();
        expect(await allow()).toBe(false);
    });

    it.each(['the text first', 'the box first'])('and not by moving where the box used to reach, told of %s', async (order) => {
        const allowableRef: Allowable = { current: null };
        await mount(shell(COMMAND), { maxHeight: 560, allowableRef });
        await at('perm-lead-part', 200, 200);
        await at('perm-preview-scroll', 0, 200);
        await previewHolds(800);
        expect(await allow()).toBe(false);
        // A rotation: the lines above wrap less, and the box is shorter.
        const text = () => at('perm-lead-part', 120, 200);
        const box = async () => {
            await at('perm-preview-scroll', 0, 100);
            await previewHolds(700);
        };
        if (order === 'the text first') {
            await text();
            await box();
        } else {
            await box();
            await text();
        }
        expect(await allow()).toBe(false);
        await still();
        expect(allowableRef.current?.()).toBeNull();
        await scrollTo(130);
        expect(await allow()).toBe(true);
    });

    it.each(['the text size', 'the window'])('and what was in view before a change of %s is not added to what is after it', async (what) => {
        const views: (string | null)[] = [];
        const box = (line: number) => (
            <ThemeProvider>
                <PreviewBox maxHeight={100} line={line} maxScale={1} onLeadView={(v) => views.push(v)}>
                    <Lead>
                        <Text>command</Text>
                    </Lead>
                </PreviewBox>
            </ThemeProvider>
        );
        const window = Dimensions.get('window');
        try {
            const view = await render(box(20));
            await at('perm-lead-part', 32, 100);
            await at('perm-preview-scroll', 0, 60);
            await previewHolds(400);
            await still();
            if (what === 'the window') await act(async () => Dimensions.set({ window: { ...window, width: 844, height: 390 } }));
            else await view.rerender(box(19));
            await moveTo(50);
            await still();
            expect(views.at(-1)).toBe('scroll');
        } finally {
            await act(async () => Dimensions.set({ window }));
        }
    });

    it('and nothing scrolls the box to what takes focus in it', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        expect(screen.getByTestId('perm-preview-scroll').props.scrollsChildToFocus).toBe(false);
    });

    it('but not when they already are, however much is below', async () => {
        await mount(shell(COMMAND), { maxHeight: 560 });
        await at('perm-lead-part', 0, 600);
        await at('perm-preview-scroll', 0, 80);
        await previewHolds(620);
        expect(await allow()).toBe(true);
    });
});

describeNative('a request whose content changes', () => {
    it('starts the wait again under the same id', async () => {
        noAnswer.mockClear();
        await mount(shell('ls'), { maxHeight: 560 });
        await still();
        await screen.rerender(<Card p={shell('ls -la')} maxHeight={560} />);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer).not.toHaveBeenCalled();
        // Longer than a move would hold it: the new request has to be read.
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer).not.toHaveBeenCalled();
        await still();
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer.mock.calls).toEqual([['once']]);
    });

    describe('in the open details sheet', () => {
        const lines = (n: number) => Array.from({ length: n }, (_, i) => `echo ${i + 1}`).join('\n');
        const chunks = () => queriesWithin(screen.getByTestId('perm-details-sheet')).getAllByTestId('perm-code-chunk');
        const last = () => queriesWithin(screen.getByTestId('perm-details-sheet')).queryByText('echo 300');
        const openDetails = async () => {
            await mount(shell(lines(300)), { maxHeight: 420 });
            await layout('perm-head', 24);
            await layout('perm-answers', 230);
            await previewHolds(600);
            await fireEvent.press(screen.getByTestId('perm-show-details'));
            for (let i = 0; i < 3; i++) await fireEvent(chunks().at(-1)!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 100 } } });
            expect(last()).toBeTruthy();
        };
        // Then the page's own sheet, which comes up in its turn.
        const pass = async () => {
            for (let i = 0; i < 5; i++) await act(async () => { jest.advanceTimersByTime(FULL_SCREEN_SETTLE_MS + 50); });
        };
        // Also behind the sheet.
        const page = () => screen.queryByTestId('perm-modal', { includeHiddenElements: true });

        it('is drawn from its first line again', async () => {
            await openDetails();
            await screen.rerender(<Card p={shell(lines(500))} maxHeight={420} />);
            // A part kept from before is laid out already, so nothing would ask for the one after it.
            expect(chunks()).toHaveLength(1);
        });

        it('stays as it is for as long as it is open, and the full-screen page opens after it', async () => {
            await openDetails();
            await pass();
            expect(last()).toBeTruthy();
            expect(page()).toBeNull();
            await fireEvent.press(screen.getByTestId('perm-details-sheet-close'));
            await pass();
            expect(page()).toBeTruthy();
        });
    });

    it('but not when only its text is drawn again', async () => {
        noAnswer.mockClear();
        await mount(shell('ls'), { maxHeight: 560 });
        await still();
        await screen.rerender(<Card p={shell('ls')} maxHeight={560} />);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(noAnswer.mock.calls).toEqual([['once']]);
    });
});

describeNative('what a spoken yes may allow', () => {
    it('is the request in view: nothing before its wait, nor while its details cover it', async () => {
        const allowableRef: Allowable = { current: null };
        // Room for the short preview with the details behind their button; any less opens the full-screen page, which waits again.
        await mount(shell(COMMAND), { maxHeight: 440, allowableRef });
        await layout('perm-head', 24);
        await layout('perm-answers', 230);
        await layout('perm-lead-part', 40);
        await layout('perm-preview-scroll', 60);
        await previewHolds(60);
        expect(allowableRef.current?.()).toBeNull();
        await still();
        expect(screen.queryByTestId('perm-modal')).toBeNull();
        const seen = allowableRef.current?.();
        expect(seen).toContain('step 30');
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await still();
        expect(allowableRef.current?.()).toBeNull();
        await fireEvent.press(screen.getByTestId('perm-details-sheet-close'));
        expect(allowableRef.current?.()).toBeNull();
        await still();
        // The same request, but a yes begun before the details covered it is not for it as it is now.
        const again = allowableRef.current?.();
        expect(again).toContain('step 30');
        expect(again).not.toBe(seen);
        expect(allowableRef.current?.()).toBe(again);
        await screen.rerender(<Card p={shell('ls')} maxHeight={440} allowableRef={allowableRef} />);
        await still();
        expect(allowableRef.current?.()).not.toBe(again);
    });
});

describeNative('what the full-screen page has shown', () => {
    beforeEach(() => noAnswer.mockClear());
    const at = (id: string, height: number, y = 0) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
    const scrollPage = (y: number) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll'), { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 342, height: 900 }, layoutMeasurement: { width: 342, height: 300 } } });
    const openPage = async () => {
        const allowableRef: Allowable = { current: null };
        await mount(shell(COMMAND), { maxHeight: 300, allowableRef });
        await at('perm-head', 24);
        await at('perm-answers', 260);
        await previewHolds(600);
        await still();
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        return () => allowableRef.current?.() ?? null;
    };
    const open = async (above: number) => {
        const allowed = await openPage();
        await at('perm-modal-scroll', 300);
        await at('perm-page-heading', above);
        await at('perm-modal-pinned', 150);
        await at('perm-lead-part', 600);
        await at('perm-preview-scroll', 80);
        await previewHolds(600);
        await still();
        return allowed;
    };

    /** The page's own parts, then the box in it: its height, its content, and where the command starts. */
    const lay = async (page: { head: number; region: number; pinned: number }, box: { view: number; content: number; command: number }) => {
        await at('perm-modal-scroll', page.region);
        await at('perm-page-heading', page.head);
        await at('perm-modal-pinned', page.pinned);
        await at('perm-lead-part', 300, box.command);
        await at('perm-preview-scroll', box.view);
        await previewHolds(box.content);
    };
    const tapped = async () => {
        await still();
        await still();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        return noAnswer.mock.calls.length > 0;
    };

    it('is not what the box holds below the edge of the page, on a tap either, after a turn of the phone', async () => {
        const allowed = await openPage();
        await lay({ head: 200, region: 300, pinned: 220 }, { view: 180, content: 600, command: 100 });
        expect(await tapped()).toBe(false);
        await lay({ head: 40, region: 200, pinned: 110 }, { view: 80, content: 620, command: 90 });
        await scrollPage(60);
        expect(await tapped()).toBe(false);
        expect(allowed()).toBeNull();
        expect(screen.getByTestId('perm-scroll-first')).toBeTruthy();
        const box = screen.getByTestId('perm-preview-scroll');
        await fireEvent(box, 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
        await fireEvent(box, 'scrollEndDrag', { nativeEvent: { contentOffset: { x: 0, y: 90 } } });
        expect(await tapped()).toBe(true);
    });

    it('is what scrolled by of a box taller than the page, and Allow can be reached', async () => {
        await openPage();
        await lay({ head: 40, region: 150, pinned: 220 }, { view: 180, content: 600, command: 100 });
        // Pinned, it would cover the answers and never show its own end. Let go, it is drawn, and laid out, afresh.
        expect(screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices).toBeUndefined();
        await lay({ head: 40, region: 150, pinned: 220 }, { view: 180, content: 600, command: 100 });
        expect(await tapped()).toBe(false);
        await scrollPage(80);
        await still();
        await scrollPage(300);
        expect(await tapped()).toBe(true);
    });

    describe('leaves room under a pinned box for every answer', () => {
        // The least a scrolling box takes, with its padding on the page.
        const PINNED = 86 + 24;
        const ALLOW = 48;
        const ALWAYS = 112;
        const END = 16;
        // Both at once, with the 8 points above each.
        const ANSWERS = 8 + ALLOW + 8 + ALWAYS;
        const limit = PINNED + ANSWERS + END;

        it.each([limit - 60, limit - 2, limit, limit + 2, limit + 200])('on a page %i points tall', async (region) => {
            await mount(prompt({ tool: 'run_shell_command', toolArgs: { command: COMMAND }, alwaysScope: 'run_shell_command:echo' }), { maxHeight: 300 });
            await at('perm-head', 24);
            await at('perm-answers', 260);
            await previewHolds(600);
            await still();
            await at('perm-modal-scroll', region);
            const answers = { 'perm-page-answer-once': ALLOW, 'perm-page-answer-always': ALWAYS };
            const pinned = () => (screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices ? PINNED : 0);
            const switches = new Set<number>();
            for (let i = 0; i < 4; i++) {
                await at('perm-modal-pinned', PINNED);
                switches.add(pinned());
                for (const [id, height] of Object.entries(answers)) if (screen.queryByTestId(id)) await at(id, height);
                await at('perm-modal-scroll', region);
            }
            expect(switches.size).toBeLessThanOrEqual(2);
            // At the end of the page, with the last answer resting on its bottom padding.
            if (pinned()) expect(region - PINNED - END).toBeGreaterThanOrEqual(ANSWERS);
            // Nothing sticks over an answer: they scroll as one block.
            for (const id of ['perm-allow', 'perm-always']) expect(within(screen.getByTestId(id), 'perm-page-answers')).toBe(true);
            expect(pinned() > 0).toBe(region >= limit - 1);
            // Whichever way it settles, the preview can be read and Allow turns on.
            await lay({ head: 24, region, pinned: PINNED }, { view: 86, content: 600, command: 0 });
            await scrollPage(20);
            expect(await tapped()).toBe(true);
        }, 20_000);
    });

    describe('of the people an event is sent to', () => {
        const EVENT = prompt({ tool: 'calendar/create_calendar_event', toolArgs: { title: 'Lunch', start: '2026-12-24T12:00:00Z', end: '2026-12-24T13:00:00Z', notify_attendees: ['ada@example.com', 'grace@example.com'] } });
        // A label and two guests, 4 points apart, at the usual text size.
        const LABEL = Math.round(12 * 1.5);
        const openEvent = async () => {
            await mount(EVENT, { maxHeight: 300 });
            await at('perm-head', 24);
            await at('perm-answers', 260);
            await previewHolds(600);
            await still();
            expect(screen.getByTestId('perm-modal')).toBeTruthy();
        };
        /** The page's edge `cut` points above the end of the last guest's line. */
        const cutAt = async (cut: number) => {
            const height = 60;
            const end = 24 + 16 + 12 + 1 + 8 + height;
            // First, since a box that stops being pinned is drawn anew.
            await at('perm-modal-scroll', end - cut);
            await at('perm-page-heading', 24);
            await at('perm-modal-pinned', 400);
            await at('perm-lead-part', 300);
            // The title over them, and the guests.
            const [title, guests] = screen.getAllByTestId('perm-lead-row');
            await fireEvent(title, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 0 } } });
            await fireEvent(guests, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height } } });
            await at('perm-preview-scroll', 374);
            await previewHolds(374);
        };
        it('needs the whole of the last line at the edge of the page', async () => {
            await openEvent();
            await cutAt(LABEL / 2);
            expect(await tapped()).toBe(false);
            expect(screen.getByTestId('perm-scroll-first')).toBeTruthy();
            await scrollPage(LABEL / 2);
            expect(await tapped()).toBe(true);
        });

        it('can be read in steps where the page never holds all of it', async () => {
            await openEvent();
            await cutAt(0);
            await at('perm-modal-scroll', 50);
            for (const y of [0, 30, 60]) {
                await scrollPage(y);
                expect(await tapped()).toBe(false);
            }
            await scrollPage(90);
            expect(await tapped()).toBe(true);
        }, 20_000);
    });

    it('is read again after the box stops being pinned, and after it is pinned again', async () => {
        await openPage();
        const fits = { head: 24, region: 400, pinned: 220 };
        const tooTall = { head: 24, region: 150, pinned: 220 };
        const box = { view: 180, content: 600, command: 8 };
        await lay(fits, box);
        expect(await tapped()).toBe(true);
        noAnswer.mockClear();
        for (const page of [tooTall, fits]) {
            await lay(page, { ...box, command: 300 });
            expect(await tapped()).toBe(false);
            await lay(page, box);
            await scrollPage(40);
            expect(await tapped()).toBe(true);
            noAnswer.mockClear();
        }
    }, 20_000);

    it('lets a spoken yes wait until the preview is in the part of the page that shows', async () => {
        const allowed = await open(400);
        expect(allowed()).toBeNull();
        await scrollPage(420);
        expect(allowed()).toBeNull();
        await still();
        expect(allowed()).toContain('step 30');
        await scrollPage(0);
        expect(allowed()).toBeNull();
    });

    it('needs no scroll for a spoken yes when the preview shows as the page opens', async () => {
        const allowed = await open(60);
        expect(allowed()).toContain('step 30');
    });
});

describeNative('a request the PC cut short', () => {
    const event = { type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1', args: { command: 'echo one' }, always_scope: 'bash_execute:cmd:echo', changes_scope: 'changes to files in /Users/Shared' };
    const cut = (more: object) => permissionRequestNotification({ ...event, ...more } as never, 's1', [], translator('en'));

    it('says so and can only be denied', async () => {
        noAnswer.mockClear();
        await mount(cut({ args_truncated: true }), { maxHeight: 560 });
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent("Part of this request is too long to show, so it can't be allowed. Deny it and ask GAIA to do it in smaller steps.");
        expect(within(screen.getByTestId('perm-cut-short'), 'perm-preview')).toBe(false);
        for (const id of ['perm-allow', 'perm-always', 'perm-more', 'perm-everywhere']) expect(screen.queryByTestId(id)).toBeNull();
        await still();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(noAnswer.mock.calls).toEqual([['deny']]);
    });

    it('is told apart from a whole one', async () => {
        await mount(cut({}), { maxHeight: 560 });
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(screen.getByTestId('perm-always')).toBeTruthy();
    });
});

describeNative('an automation field sent empty', () => {
    const cleared = () => screen.queryAllByText('Will be cleared').length;

    it('is named as cleared when it is edited', async () => {
        await mount(prompt({ tool: 'edit_automation', toolArgs: { ref: 'Tidy', quiet: '', days: ' ' } }), { maxHeight: 560 });
        expect(screen.getByText('Quiet hours')).toBeTruthy();
        expect(screen.getByText('Days')).toBeTruthy();
        expect(cleared()).toBe(2);
    });

    it('is not when the automation is new, or when the edit leaves it out', async () => {
        await mount(prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1d', quiet: '', days: '' } }), { maxHeight: 560 });
        expect(cleared()).toBe(0);
        await screen.rerender(<Card p={prompt({ id: 'p2', tool: 'edit_automation', toolArgs: { ref: 'Tidy', name: 'Clean' } })} maxHeight={560} />);
        expect(cleared()).toBe(0);
    });
});

describeNative('where a line of a command or code starts', () => {
    const marks = () => screen.queryAllByTestId('perm-line-mark', { includeHiddenElements: true }).length;

    it('is marked beside the text, blank lines too, and the mark is never part of it', async () => {
        await mount(shell('first \u203A one\n\nlast'), { maxHeight: 560 });
        expect(marks()).toBe(3);
        expect(screen.getByText('first \u203A one')).toBeTruthy();
        const mark = screen.getAllByTestId('perm-line-mark', { includeHiddenElements: true })[0];
        expect(mark.props.accessibilityElementsHidden).toBe(true);
        expect(mark.props.importantForAccessibility).toBe('no-hide-descendants');
    });

    // Jest lays out no text: these hold what sets the direction, and a phone shows the order.
    const words = (text: string) => text.replace(/[\u0590-\u06FF\u{1E900}-\u{1E95F}]+/gu, (word) => `\u2068${word}\u2069`);
    const held = (text: string) => `\u200E\u2066${words(text)}\u2069`;
    const inUi = (dir: 'ltr' | 'rtl', p: GaiaNotification, allowableRef?: Allowable) => (
        <DirectionOverride.Provider value={dir}>
            <Card p={p} maxHeight={560} allowableRef={allowableRef} />
        </DirectionOverride.Provider>
    );
    const pinned = (node: Node) => inside(node, ({ style }) => StyleSheet.flatten(style as ViewStyle)?.direction === 'ltr');
    const LINES = ['"\u0645\u0631\u062D\u0628\u0627" && ls', '"\u05E9\u05DC\u05D5\u05DD" > a.txt', '}', '1 > 2', '(1)'];

    describe.each(['ltr', 'rtl'] as const)('runs left to right in a UI that runs %s', (dir) => {
        beforeEach(() => noAnswer.mockClear());

        it.each(LINES)('for a line that would not by itself: %s', async (line) => {
            const allowableRef: Allowable = { current: null };
            await render(inUi(dir, shell(`${line}\necho "hi"`), allowableRef));
            const drawn = screen.getByText(held(line));
            expect(drawn.props.accessibilityLabel).toBe(line);
            expect(drawn.props.selectable).toBeFalsy();
            expect(pinned(drawn)).toBe(true);
            // One with nothing to hold is drawn as it is.
            const plain = screen.getByText('echo "hi"');
            expect(plain.props.selectable).toBe(true);
            expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
            await still();
            expect(allowableRef.current?.()).not.toBeNull();
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(noAnswer).toHaveBeenCalledWith('once');
        });

        it('for the mark before each line', async () => {
            await render(inUi(dir, shell('ls')));
            expect(pinned(screen.getByText('\u2066\u203A\u2069', { includeHiddenElements: true }))).toBe(true);
            expect(StyleSheet.flatten(screen.getByTestId('perm-code-line').props.style).flexDirection).toBe('row');
        });

        it('for a file in an Arabic folder, in a list and by itself', async () => {
            const folder = '/\u062A\u0642\u0627\u0631\u064A\u0631';
            await render(inUi(dir, prompt({ tool: 'write_files', toolArgs: { folder, files: [`${folder}/(1).md`, `${folder}/b.md`].map((path) => ({ path, content: 'x' })) } })));
            expect(screen.getAllByTestId('perm-file').map((row) => row.props.accessibilityLabel)).toEqual([`${folder}/(1).md`, `${folder}/b.md`]);
            expect(tree()).toContain(held('(1).md'));
            expect(tree()).toContain(held(`${folder}/`));
            await screen.rerender(inUi(dir, prompt({ id: 'p2', tool: 'allow_path_access', toolArgs: { kind: 'files', paths: [`${folder}/b.md`] } })));
            const path = screen.getByLabelText(`${folder}/b.md`);
            expect(String(path.props.children).replace(/\u200b/g, '')).toBe(held(`${folder}/b.md`));
            expect(pinned(path)).toBe(true);
            expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
        });

        it('for an address', async () => {
            const to = '\u0645\u0631\u062D\u0628\u0627@example.com';
            await render(inUi(dir, prompt({ tool: 'send_email', toolArgs: { _exact_text: `From: me@example.com\nTo: ${to}\nSubject: Hi\n\nHello` } })));
            expect(screen.getByText(held(to)).props.accessibilityLabel).toBe(to);
        });
    });

    it.each([
        ['two words with symbols between them', '"\u05D0" && "\u05D1"'],
        ['two words with a space between them', 'cp \u05D0 \u05D1'],
        ['numbers after a word', 'x = \u0639 10 - 3'],
        ['two runs of Arabic digits', 'x = \u0663 - \u0661'],
        ['a word with its vowel signs', 'cp \u0645\u064E\u0631\u062D\u064E\u0628\u0627 b'],
        ['letters outside the basic plane', 'cp \u{1E900}\u{1E943} \u{1E901}'],
    ])('keeps %s in the order they are written', async (_, line) => {
        await mount(shell(line), { maxHeight: 560 });
        const drawn = screen.getByText(held(line));
        expect(drawn.props.accessibilityLabel).toBe(line);
        expect(drawn.props.selectable).toBeFalsy();
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
    });

    const PAIR = 'cp \u05D0 \u05D1';
    it.each([
        ['a summary by itself', prompt({ tool: 'mcp_job', summary: PAIR }), PAIR],
        ['what comes with a relayed command', prompt({ tool: 'run_shell_command', summary: `ls\nin /srv\n(${PAIR})\nCan run any code, with your permissions.` }), `(${PAIR})`],
        ['the note of a relayed command', prompt({ tool: 'run_shell_command', summary: `ls\nin /srv\nGAIA can't check where this command reads or writes: ${PAIR}. It can reach files outside the folders this chat may use.` }), `GAIA can't check where this command reads or writes: ${PAIR}. It can reach files outside the folders this chat may use.`],
        ['a risk note', shell('ls', { _risk_note: `${PAIR} writes files.` }), `${PAIR} writes files.`],
    ])('keeps a command in the order it is written in %s', async (_, p, line) => {
        await mount(p, { maxHeight: 560 });
        const drawn = screen.getByText(held(line));
        expect(drawn.props.accessibilityLabel).toBe(line);
        expect(pinned(drawn)).toBe(true);
    });

    it('keeps a command in the order it is written in the question of a re-run, each line by itself', async () => {
        const question = `You declined \`${PAIR}\` earlier.\n\n${PAIR}\n\nAllow it once?`;
        await mount(prompt({ tool: 'run_shell_command', toolArgs: { command: PAIR }, rerunQuestion: question }), { maxHeight: 560 });
        const drawn = screen.getByTestId('perm-rerun-question');
        expect(drawn.props.children).toBe(`${held(`You declined \`${PAIR}\` earlier.`)}\n\n${held(PAIR)}\n\nAllow it once?`);
        expect(drawn.props.accessibilityLabel).toBe(question);
        expect(pinned(drawn)).toBe(true);
    });

    it.each([
        ['a command', { ...shell(PAIR), alwaysScope: `bash_execute:cmd:${PAIR}` }],
        ['a scope in its own words', prompt({ tool: 'run_job', toolArgs: { size: 1 }, alwaysScope: PAIR, alwaysLabel: PAIR })],
        ['a folder', prompt({ tool: 'edit_file', toolLabel: 'editing file', toolArgs: { file_path: '/srv/a.md' }, alwaysScope: 'edit_file on files in /srv/\u05D0 \u05D1' })],
    ])('keeps it so in what Always allow covers: %s', async (_, p) => {
        await mount(p, { repeats: 1 });
        const hint = /Always allow stops asking about[^"]*/.exec(tree())?.[0] ?? '';
        expect(hint).toContain('\u2068\u05D0\u2069 \u2068\u05D1\u2069');
    });

    it('keeps two Arabic folders in the order they are nested, each still a place to wrap', async () => {
        const path = '/srv/\u0623\u0644\u0641/\u0628\u0627\u0621/a.md';
        await mount(prompt({ tool: 'allow_path_access', toolArgs: { kind: 'files', paths: [path] } }), { maxHeight: 560 });
        const drawn = String(screen.getByLabelText(path).props.children);
        expect(drawn.replace(/\u200b/g, '')).toBe(held(path));
        expect(drawn.match(/\/\u200b/g)).toHaveLength(3);
    });

    it('takes a command of an automation, a diff and a file for code, and what an automation says for prose', async () => {
        const pair = '\u05D0 \u05D1';
        const phrase = `\u200F\u2068${pair}\u2069`;
        await mount(prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1h', check: `cp ${pair}`, say: pair, prompt: pair } }), { maxHeight: 560 });
        expect(screen.getByText(held(`cp ${pair}`))).toBeTruthy();
        expect(screen.getAllByText(phrase)).toHaveLength(2);
        await screen.rerender(<Card p={prompt({ id: 'p2', tool: 'edit_file', toolArgs: { file_path: '/srv/notes.md', old_content: pair, new_content: `${pair} b` } })} maxHeight={560} />);
        expect(tree()).toContain(words(pair));
        expect(tree()).not.toContain(`\u2068${pair}\u2069`);
        await screen.rerender(<Card p={prompt({ id: 'p3', tool: 'write_file', toolArgs: { file_path: '/srv/notes.md', content: pair } })} maxHeight={560} />);
        expect(tree()).toContain(words(pair));
        expect(tree()).not.toContain(`\u2068${pair}\u2069`);
    });

    it('keeps a sentence in an email whole, and what follows it in its place', async () => {
        const said = '\u0645\u0631\u062D\u0628\u0627\u060C \u0627\u0644\u0627\u062C\u062A\u0645\u0627\u0639 \u0628\u0639\u062F 10 \u062F\u0642\u0627\u0626\u0642';
        await mount(prompt({ tool: 'send_email', toolArgs: { _exact_text: `From: me@example.com\nTo: ana@example.com\nSubject: ${said}\n\n${said}\nx = \u0639 10 - 3` } }), { maxHeight: 560 });
        const [subject, body] = screen.getAllByLabelText(said);
        expect(subject.props.children).toBe(`\u200F\u2068${said}\u2069`);
        expect(StyleSheet.flatten(subject.props.style).writingDirection).toBe('rtl');
        expect(body.props.children).toBe(`\u200E\u2066\u2068${said}\u2069\u2069`);
        expect(screen.getByText(held('x = \u0639 10 - 3'))).toBeTruthy();
    });

    it.each(['\u2066', '\u2067', '\u2068', '\u2069', '\u200e', '\u200f', '\u061c', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e'])('holds a line together whatever it has in it: %j shows as a code', async (char) => {
        const code = `[U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
        await mount(shell(`"\u05D0${char}" && ls`), { maxHeight: 560 });
        expect(screen.getByText(held(`"\u05D0${code}" && ls`))).toBeTruthy();
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it.each(['\r', '\u000b', '\u000c', '\u0085', '\u2028', '\u2029'])('is only a line break: %j shows as a code in the line', async (char) => {
        const code = `[U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
        await mount(shell(`one${char}two`), { maxHeight: 560 });
        expect(marks()).toBe(1);
        expect(screen.getByText(`one${code}two`)).toBeTruthy();
        await screen.rerender(<Card p={prompt({ tool: 'run_python', toolArgs: { code: `three${char}four` } })} maxHeight={560} />);
        expect(marks()).toBe(1);
        expect(screen.getByText(`three${code}four`)).toBeTruthy();
    });

    it('keeps every character its own glyph, so none hangs into the gutter where the line wraps', async () => {
        await mount(shell('run --all'), { maxHeight: 560 });
        const font = (node: Node) => StyleSheet.flatten(node.props.style).fontFamily;
        const system = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
        expect(font(screen.getByText('run --all'))).toBe(system);
        // The mark is drawn in the same font, so it stays level with its line.
        expect(font(screen.getByText('\u2066\u203A\u2069', { includeHiddenElements: true }))).toBe(system);
    });

    it("is marked in an automation's command and drawn the same in the details sheet", async () => {
        await mount(prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1d', check: 'one --a\ntwo' } }), { maxHeight: 560 });
        expect(marks()).toBe(2);
        await screen.rerender(<Card p={prompt({ id: 'p2', tool: 'run_python', toolArgs: { code: 'x = 1 --1' } })} maxHeight={420} />);
        await layout('perm-head', 24);
        await layout('perm-answers', 230);
        await previewHolds(60);
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        const drawn = screen.getAllByText('x = 1 --1', { includeHiddenElements: true });
        expect(drawn.length).toBeGreaterThan(1);
        for (const line of drawn) expect(StyleSheet.flatten(line.props.style).fontFamily).toBe(Platform.OS === 'ios' ? 'Menlo' : 'monospace');
    });

    it('is not marked in a file being saved', async () => {
        await mount(prompt({ tool: 'write_file', toolLabel: 'writing file', toolArgs: { file_path: '/Users/Shared/a.md', content: 'one\ntwo' } }), { maxHeight: 560 });
        expect(marks()).toBe(0);
    });

    it('shows every line of a command of hundreds', async () => {
        await mount(shell(Array.from({ length: 600 }, (_, i) => `echo ${i + 1}`).join('\n')), { maxHeight: 560 });
        await drawAll();
        expect(marks()).toBe(600);
        expect(screen.getByText('echo 600')).toBeTruthy();
    });
});

describeNative('the full-screen page', () => {
    it('keeps the preview at the top while the answers scroll under it', async () => {
        await mount(shell(COMMAND), { maxHeight: 200 });
        await layout('perm-head', 24);
        await layout('perm-answers', 230);
        await previewHolds(600);
        await act(async () => {
            jest.advanceTimersByTime(FULL_SCREEN_SETTLE_MS);
        });
        expect(screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices).toEqual([1]);
        expect(within(screen.getByTestId('perm-preview'), 'perm-modal-pinned')).toBe(true);
        expect(within(screen.getByTestId('perm-allow'), 'perm-modal-pinned')).toBe(false);
        // A shorter page takes the room from the preview, not from the answer under it.
        const tall = screen.getByTestId('perm-preview').props.style[0].maxHeight as number;
        await layout('perm-modal-scroll', 260);
        expect(screen.getByTestId('perm-preview').props.style[0].maxHeight).toBeLessThan(tall);
    });
});

describeNative('a folder grant', () => {
    const FOLDER = '/Users/Shared/Documents/Team Docs/reports';

    it.each([
        ['changes', prompt({ tool: 'write_file', toolLabel: 'writing file', toolArgs: { file_path: `${FOLDER}/a.md`, content: 'x' }, alwaysScope: `changes to files in ${FOLDER}` })],
        ['reading', prompt({ tool: 'allow_path_access', toolArgs: { kind: 'files', paths: [`${FOLDER}/a.md`] }, alwaysScope: `reading files in ${FOLDER}` })],
    ])('shows the whole folder in the card and says it on the button: %s', async (_, p) => {
        await mount(p);
        const line = screen.getByTestId('perm-grant-folder');
        expect(within(line, 'perm-preview')).toBe(true);
        // It can wrap between folders, never inside a name.
        expect(JSON.stringify(line.props.children)).toContain('Team\u00a0Docs/\u200breports');
        expect(line.props.accessibilityLabel).toBe(FOLDER);
        expect(spokenLabel('perm-always')).toContain(FOLDER);
    });
});

describeNative('the wait before an answer counts', () => {
    it('is not started again by the countdown, once its English has a line of its own', async () => {
        useLocaleStore.getState().setLocale('ar');
        try {
            noAnswer.mockClear();
            await mount(shell('ls'), { maxHeight: 560 });
            const timer = () => screen.getByTestId('perm-timer');
            await fireEvent(timer(), 'textLayout', { nativeEvent: { lines: [{ text: '(10:00' }, { text: 'left)' }] } });
            const englishBlocks = () => screen.queryAllByTestId('perm-timer-gloss').length;
            const blocks = englishBlocks();
            await act(async () => jest.advanceTimersByTime(APPROVAL_ARM_MS + 50));
            for (let second = 0; second < 3; second++) {
                await act(async () => jest.advanceTimersByTime(1000));
                // Where the countdown takes a line less, the answers above it move, and the phone lays them out again.
                if (englishBlocks() !== blocks) await layout('perm-answer-buttons', 160);
            }
            expect(JSON.stringify(timer().props.children)).toContain('9:57');
            expect(StyleSheet.flatten(timer().props.style).fontVariant).toEqual(['tabular-nums']);
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(noAnswer).toHaveBeenCalledWith('once');
        } finally {
            useLocaleStore.getState().setLocale(null);
        }
    });

    it('starts over for Allow at every move, and still lets Deny through', async () => {
        const rearmRef: { current: (() => void) | null } = { current: null };
        const onAnswer = jest.fn();
        await render(
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={shell('ls')} rearmRef={rearmRef} onAnswer={onAnswer} />
                </SheetHost>
            </ThemeProvider>,
        );
        for (let i = 0; i < 6; i++) {
            await act(async () => {
                jest.advanceTimersByTime(APPROVAL_ARM_MS / 2);
                rearmRef.current?.();
            });
        }
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(onAnswer).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(onAnswer.mock.calls).toEqual([['deny']]);
    });
});

describeNative.each(['en', 'ar'] as const)('the rows that name a tool and who an email goes to, in %s', (locale) => {
    const t = translator(locale);
    beforeEach(() => useLocaleStore.getState().setLocale(locale === 'en' ? null : locale));
    afterEach(() => useLocaleStore.getState().setLocale(null));

    const connector = (more: Partial<GaiaNotification> = {}) =>
        prompt({ tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, ...more });
    const label = (id: string) => screen.getByTestId(id).props.accessibilityLabel;
    const mail = (header: string) => prompt({ tool: 'send_now', toolArgs: { _exact_text: `${header}\nSubject: Hi\n\nHello` } });
    const colorOf = (text: string | RegExp, row: string) => StyleSheet.flatten(queriesWithin(screen.getByTestId(row)).getByText(text).props.style).color;

    it("names a connector's tool and the connector above the call", async () => {
        await mount(connector(), { maxHeight: 560 });
        expect(label('perm-row-tool')).toBe(`${t.bare('prompt.row.tool')}: tide_height`);
        expect(label('perm-row-from')).toBe(`${t.bare('prompt.row.from')}: Tide Tables`);
        for (const id of ['perm-row-tool', 'perm-row-from']) {
            expect(screen.getByTestId(id).props.accessible).toBe(true);
            expect(within(screen.getByTestId(id), 'perm-preview')).toBe(true);
        }
        const json = tree();
        expect(json.indexOf('"tide_height"')).toBeLessThan(json.indexOf('harbour'));
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
    });

    it('names a connector with nothing else to show', async () => {
        await mount(prompt({ tool: 'mcp_tides' }), { maxHeight: 560 });
        expect(screen.queryByTestId('perm-row-tool')).toBeNull();
        expect(label('perm-row-from')).toBe(`${t.bare('prompt.row.from')}: tides`);
        expect(within(screen.getByTestId('perm-row-from'), 'perm-lead-row')).toBe(true);
    });

    it('names a tool with no title of its own, and no other', async () => {
        await mount(prompt({ tool: 'frob_widget' }), { maxHeight: 560 });
        expect(label('perm-row-tool')).toBe(`${t.bare('prompt.row.tool')}: frob_widget`);
        expect(screen.queryByTestId('perm-row-from')).toBeNull();
        await screen.rerender(<Card p={{ ...shell('ls'), id: 'p2' }} maxHeight={560} />);
        expect(screen.queryByTestId('perm-tool-rows')).toBeNull();
    });

    it('shows what does not show in a name as a code, explained by the note', async () => {
        await mount(connector({ mcpServerLabel: 'Tide\u202eselbaT\u200b', mcpTool: 'tide\u2066height' }), { maxHeight: 560 });
        expect(label('perm-row-from')).toBe(`${t.bare('prompt.row.from')}: Tide[U+202E]selbaT[U+200B]`);
        expect(label('perm-row-tool')).toBe(`${t.bare('prompt.row.tool')}: tide[U+2066]height`);
        expect(within(screen.getByTestId('perm-hidden-note'), 'perm-warnings')).toBe(true);
        expect(JSON.stringify(screen.toJSON())).not.toMatch(/\u202e|tide\u2066/);
    });

    it('explains a code in the name of a tool with no title of its own', async () => {
        await mount(prompt({ tool: 'frob\u200bwidget' }), { maxHeight: 560 });
        expect(label('perm-row-tool')).toContain('frob[U+200B]widget');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('keeps an Arabic name whole, with what follows it in its place', async () => {
        const name = '\u062E\u0631\u0627\u0626\u0637 \u0627\u0644\u0645\u062F (10 - 3)';
        await mount(connector({ mcpServerLabel: name }), { maxHeight: 560 });
        expect(queriesWithin(screen.getByTestId('perm-row-from')).getByText('\u200E\u2066\u2068\u062E\u0631\u0627\u0626\u0637 \u0627\u0644\u0645\u062F\u2069 (10 - 3)\u2069')).toBeTruthy();
        expect(label('perm-row-from')).toBe(`${t.bare('prompt.row.from')}: ${name}`);
    });

    it('shows a very long tool name whole, in the part that scrolls', async () => {
        const name = `read_${'every_harbour_'.repeat(60)}end`;
        await mount(connector({ mcpTool: name }), { maxHeight: 560 });
        const shown = queriesWithin(screen.getByTestId('perm-row-tool')).getByText(name);
        expect(within(shown, 'perm-preview')).toBe(true);
        expect(inside(shown, (p) => p.numberOfLines !== undefined)).toBe(false);
        expect(shown.props.numberOfLines).toBeUndefined();
        for (const id of ['perm-allow', 'perm-deny']) expect(screen.getByTestId(id)).toBeTruthy();
    });

    it('says None for an empty To or Cc', async () => {
        await mount(mail('From: me@example.com\nTo: ana@example.com\nCc: '), { maxHeight: 560 });
        expect(label('perm-mail-cc')).toBe(`${t.bare('permission.mail.cc')}: ${t.bare('prompt.email.none')}`);
        expect(label('perm-mail-to')).toBe(`${t.bare('permission.mail.to')}: ana@example.com`);
        expect(screen.getAllByTestId('perm-lead-row')).toHaveLength(1);
        await screen.rerender(<Card p={{ ...mail('From: me@example.com\nTo: \nCc: ben@example.com'), id: 'p2' }} maxHeight={560} />);
        expect(label('perm-mail-to')).toBe(`${t.bare('permission.mail.to')}: ${t.bare('prompt.email.none')}`);
        expect(label('perm-mail-cc')).toBe(`${t.bare('permission.mail.cc')}: ben@example.com`);
    });

    it('and shows a To that only holds a character that does not show', async () => {
        await mount(mail('From: me@example.com\nTo: \ufeff\nCc: ben@example.com'), { maxHeight: 560 });
        expect(label('perm-mail-to')).toBe(`${t.bare('permission.mail.to')}: [U+FEFF]`);
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('sets a Bcc apart when nobody else gets the email', async () => {
        await mount(mail('From: me@example.com\nTo: \nCc: \nBcc: cy@example.com'), { maxHeight: 560 });
        const alone = colorOf('cy@example.com', 'perm-mail-bcc');
        await screen.rerender(<Card p={{ ...mail('From: me@example.com\nTo: ana@example.com\nBcc: cy@example.com'), id: 'p2' }} maxHeight={560} />);
        const beside = colorOf('cy@example.com', 'perm-mail-bcc');
        expect(beside).toBe(colorOf('ana@example.com', 'perm-mail-to'));
        expect(alone).not.toBe(beside);
    });
});
