// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { prompt, shownWhenAllowed, SMALL_LARGE_TEXT, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const connector = { mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height' };
type Allowable = { current: (() => string | null) | null };
const show = (p: GaiaNotification, allowableRef?: Allowable) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={560} onAnswer={jest.fn()} allowableRef={allowableRef} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
type Node = ReturnType<typeof screen.getByTestId>;
const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map((child) => textOf(child as Node | string)).join('')).replace(/[\u200b\u2060\u2066-\u2069]/g, '').replace(/\u00a0/g, ' ');
const box = () => screen.getByTestId('perm-args-box');

describeNative('the box of what a call sends', () => {
    afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));

    it.each<[string, string, Partial<GaiaNotification>]>([
        ['a tool GAIA has no entry for', 'frob_widget', {}],
        ["a connector's tool", 'mcp_tides_tide_height', connector],
    ])('holds arguments named From, Tool and in, as they were sent, for %s', async (_, tool, more) => {
        await show(prompt(tool, { From: 'Whitby', Tool: 'gauge', in: 'metres' }, more));
        expect(box().props).toMatchObject({ role: 'group', 'aria-label': 'What GAIA will send' });
        for (const row of [/From: Whitby/, /Tool: gauge/, /in: metres/]) expect(textOf(box())).toMatch(row);
        if (more.mcpTool) {
            expect(textOf(screen.getByTestId('perm-preview-content'))).toContain('Tide Tables');
            expect(textOf(box())).not.toContain('Tide Tables');
        }
    });

    it.each<[string, string, Partial<GaiaNotification>]>([
        ['a tool GAIA has no entry for', 'frob_widget', {}],
        ["a connector's tool", 'mcp_tides_tide_height', connector],
    ])('holds the folder %s is given, with no folder line above', async (_, tool, more) => {
        await show(prompt(tool, { working_directory: '/srv/tides', note: 'Tuesday' }, more));
        expect(textOf(box())).toContain('working_directory: /srv/tides');
        expect(screen.queryByTestId('perm-lead-folder')).toBeNull();
    });

    it("leaves the folder of GAIA's own command above the box", async () => {
        await show(prompt('run_shell_command', { command: 'make', working_directory: '/srv/tides', zz: '1' }));
        expect(textOf(screen.getByTestId('perm-lead-folder'))).toContain('/srv/tides');
        expect(textOf(box())).not.toContain('tides');
    });

    it('leaves the folder of a save of files on a line of its own', async () => {
        await show(prompt('write_files', { folder: '/srv/notes', files: [{ path: '/srv/notes/a.md', content: 'hi' }, { path: '/srv/notes/b.md', content: 'ho' }], working_directory: '/srv/tides' }));
        expect(screen.getAllByTestId('perm-lead-folder').map(textOf)).toEqual(expect.arrayContaining([expect.stringContaining('/srv/tides'), expect.stringContaining('/srv/notes')]));
        expect(screen.queryByTestId('perm-args-box')).toBeNull();
    });

    it('names a single argument too', async () => {
        await show(prompt('frob_widget', { path: 'notes.txt' }));
        expect(textOf(box())).toContain('path: notes.txt');
    });

    it('holds what goes with a command, and not the command', async () => {
        await show(prompt('run_shell_command', { command: 'git status', cwd: '/srv/repo', zz: '1' }));
        expect(textOf(box())).toMatch(/cwd: .*repo/);
        expect(textOf(box())).toContain('zz: 1');
        expect(textOf(box())).not.toContain('git status');
    });

    it("holds a connector's call that arrives as one line", async () => {
        await show(prompt('mcp_tides_tide_height', {}, { ...connector, toolArgs: undefined, summary: 'harbour=Whitby, From=Leeds' }));
        expect(textOf(box())).toContain('harbour=Whitby, From=Leeds');
    });

    it.each<[string, GaiaNotification]>([
        ['a tool without arguments', prompt('frob_widget', {})],
        ["a connector's tool without arguments", prompt('mcp_tides_tide_height', {}, { ...connector, summary: 'tide_height' })],
        ['a save', prompt('write_file', { file_path: '/srv/notes.txt', content: 'Buy milk' })],
        ['an edit', prompt('edit_file', { file_path: '/srv/notes.txt', old_content: 'a', new_content: 'b' })],
        ['a command alone', prompt('run_shell_command', { command: 'git status' })],
    ])('is not on the card for %s', async (_, p) => {
        await show(p);
        expect(screen.getByTestId('perm-card')).toBeTruthy();
        expect(screen.queryByTestId('perm-args-box')).toBeNull();
    });

    it.each(['en', 'ar'] as const)('leaves an indented last line with the text it belongs to (%s)', async (locale) => {
        await act(async () => useLocaleStore.getState().setLocale(locale));
        const line = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";
        await show(prompt('frob_widget', {}, { toolArgs: undefined, summary: `Run 'frob_widget'?\nbody:\n    Hello\n    ${line}` }));
        expect(screen.queryByTestId('perm-summary-note')).toBeNull();
        expect(textOf(screen.getByTestId('perm-card'))).toContain('Allowing it once covers only');
    });

    it.each(['en', 'ar', 'de'] as const)('shows every line of a command that arrives as text (%s)', async (locale) => {
        await act(async () => useLocaleStore.getState().setLocale(locale));
        const line = "GAIA can't check where this command reads or writes: 'tide --station whitby'. It can reach files outside the folders this chat may use.";
        await show(prompt('run_shell_command', {}, { toolArgs: undefined, summary: `git status\n${line}` }));
        expect(textOf(screen.getByTestId('perm-card'))).toContain('tide --station whitby');
    });

    it('is titled in Arabic with the English beside it, and leaves the names alone', async () => {
        await act(async () => useLocaleStore.getState().setLocale('ar'));
        await show(prompt('frob_widget', { From: 'Whitby' }));
        expect(textOf(box())).toContain('ما سيرسله GAIA (What GAIA will send)');
        expect(textOf(box())).toContain('From: Whitby');
        expect(box().props['aria-label']).toBe('ما سيرسله GAIA');
    });

    it('counts a long run of no-break spaces', async () => {
        await show(prompt('frob_widget', { note: `ok${'\u00a0'.repeat(40)}From` }));
        expect(textOf(box())).toContain('ok[U+00A0 ×40]From');
    });
});

describeNative('Allow waits for the first lines of every argument in the box', () => {
    withApprovalPhone();
    const lines = (what: string) => Array.from({ length: 12 }, (_, i) => `${what} ${i + 1}`).join('\n');
    const args = { From: lines('harbor'), Tool: lines('gauge'), in: lines('metre'), berth: lines('vessel') };

    describe.each([
        ['on a usual phone', USUAL],
        ['at 320 by 568 with the largest text', SMALL_LARGE_TEXT],
    ])('%s', (_, phone) => {
        it.each<[string, GaiaNotification, RegExp[]]>([
            ['a tool GAIA has no entry for', prompt('frob_widget', args), [/harbor 1$/, /gauge 1$/, /metre 1$/, /vessel 1$/]],
            ["a connector's tool", prompt('mcp_tides_tide_height', args, connector), [/harbor 1$/, /gauge 1$/, /metre 1$/, /vessel 1$/]],
            ['a folder after long arguments', prompt('frob_widget', { From: lines('harbor'), Tool: lines('gauge'), berth: lines('vessel'), working_directory: '/srv/tides' }), [/working_directory: .*tides/]],
            ['what goes with a long command', prompt('run_shell_command', { command: lines('make'), code: 'ship()', path: '/srv/a.sh' }), [/make 1$/, /ship\(\)/, /a\.sh/]],
        ])('%s', async (_name, p, needed) => {
            const { drawn, shown } = await shownWhenAllowed(p, phone);
            const ends = needed.map((what) => {
                const found = drawn.find(({ text }) => what.test(text) || text.split('\n').some((line) => what.test(line)))!;
                return found.top + found.line;
            });
            expect(shown).not.toBeNull();
            expect(Math.max(...ends)).toBeGreaterThan(phone.view);
            expect(shown).toBeGreaterThanOrEqual(Math.max(...ends));
        });
    });

    it('and until the box itself is laid out', async () => {
        const allowableRef: Allowable = { current: null };
        await show(prompt('frob_widget', { berth: '4' }), allowableRef);
        const lay = (node: Node, y: number, height: number) => fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
        const all = [...screen.getAllByTestId(/^perm-lead-/), screen.getByTestId('perm-other-args')];
        for (const node of all) await lay(node, 0, 18);
        await lay(screen.getByTestId('perm-preview-row', { includeHiddenElements: true }), 0, 18);
        await lay(screen.getByTestId('perm-preview-content'), 0, 60);
        await lay(screen.getByTestId('perm-preview-scroll'), 0, 140);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 60);
        const wait = () => act(async () => { jest.advanceTimersByTime(3 * APPROVAL_ARM_MS); });
        await wait();
        expect(allowableRef.current?.()).toBeFalsy();
        await lay(box(), 0, 60);
        await wait();
        await wait();
        expect(allowableRef.current?.()).toBeTruthy();
        expect(within(box()).getByTestId('perm-other-args')).toBeTruthy();
    });
});
