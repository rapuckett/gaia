// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState, type ReactNode } from 'react';
import { Alert, AppState, Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { setAppActivity } from '@/state/appActivity';
import { useLocaleStore } from '@/state/locale';
import { QUESTION_SHOWS_MS, systemAlert, whileSystemPanel, whileSystemQuestion } from '@/platform/systemPanels';
import { ThemeProvider } from '@/ui';
import { isCovered } from '@/ui/overlays/covers';
import { SheetHost, SheetScope } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ImagePreview } from '../cards/ImagePreview';
import { ImageViewer } from '../messages/ImageViewer';
import { drawablePrompt, FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const mockModal = { backdropColor: undefined as unknown };
jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children, backdropColor }: { children?: ReactNode; backdropColor?: unknown }) => {
        mockModal.backdropColor = backdropColor;
        return children ?? null;
    },
}));
// Its native command does not exist here.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => ({ __esModule: true, default: () => null }));
let mockFocused = true;
jest.mock('@/platform/useScreenFocused', () => ({ useScreenFocused: () => mockFocused }));

const prompt = (fields: Partial<GaiaNotification>): GaiaNotification => ({
    id: 'p1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: '', message: '', timestamp: 0, read: false, dismissed: false, priority: 'high', timeoutSeconds: 600, ...fields,
});
const shell = (command: string, more: Record<string, unknown> = {}) => prompt({ tool: 'run_shell_command', toolArgs: { command, ...more } });

const answered = jest.fn();
type Allowable = { current: (() => string | null) | null };
const app = (card: ReactNode, beside?: ReactNode) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>
                {card}
                {beside}
            </SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);
const card = (p: GaiaNotification, maxHeight = 560, allowableRef?: Allowable) => <PermissionPrompt prompt={p} maxHeight={maxHeight} onAnswer={answered} allowableRef={allowableRef} />;
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const still = () => wait(APPROVAL_ARM_MS + 50);
const at = (id: string, y: number, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
const holds = (height: number) => fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, height);
const drag = async (y: number) => {
    const box = screen.getByTestId('perm-preview-scroll');
    const to = { nativeEvent: { contentOffset: { x: 0, y } } };
    await fireEvent(box, 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    await fireEvent.scroll(box, to);
    await fireEvent(box, 'scrollEndDrag', to);
    await fireEvent(box, 'momentumScrollEnd', to);
};
const HIDDEN = { includeHiddenElements: true };
/** Presses Allow, also where a sheet keeps the card from a screen reader. */
const tap = async () => {
    await fireEvent.press(screen.getByTestId('perm-allow', HIDDEN));
    return answered.mock.calls.length > 0;
};
const hint = () => screen.queryByTestId('perm-scroll-first');
const text = () => JSON.stringify(screen.toJSON()).replace(/\u200b/g, '');

let saved: ReturnType<typeof Dimensions.get>;
const size = (window: object) => act(async () => Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1, ...window } }));
beforeAll(async () => {
    saved = Dimensions.get('window');
    await size({});
});
beforeEach(() => {
    jest.useFakeTimers();
    answered.mockClear();
});
afterEach(() => jest.useRealTimers());
afterAll(() => Dimensions.set({ window: saved }));

describeNative('Allow while something is over the card', () => {
    const SHEET = { id: 's1', open: true, onClose: jest.fn(), dismissible: true };
    let appState: PropertyDescriptor | undefined;
    let tellAppState: (() => void)[] = [];
    const setAppState = (state: string) => {
        Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => state });
        tellAppState.forEach((tell) => tell());
    };
    beforeEach(() => {
        tellAppState = [];
        appState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
        jest.spyOn(AppState, 'addEventListener').mockImplementation((_, tell) => {
            tellAppState.push(tell as () => void);
            return { remove: jest.fn() } as never;
        });
    });
    afterEach(async () => {
        jest.restoreAllMocks();
        if (appState) Object.defineProperty(AppState, 'currentState', appState);
        mockFocused = true;
        await act(async () => {
            setAppActivity({ drawerOpen: false });
            sheetStore.reset();
        });
    });

    const element = () => app(card(shell('ls')));
    it.each<[string, () => void, () => void]>([
        ['the menu', () => setAppActivity({ drawerOpen: true }), () => setAppActivity({ drawerOpen: false })],
        ['a sheet', () => sheetStore.present(SHEET), () => { sheetStore.release('s1'); sheetStore.finished('s1'); }],
        ['another app', () => setAppState('background'), () => setAppState('active')],
        ['a system alert', () => setAppState('inactive'), () => setAppState('active')],
        ['another screen', () => { mockFocused = false; }, () => { mockFocused = true; }],
    ])('waits, and starts its wait over once it is gone: %s', async (_, cover, uncover) => {
        await act(async () => cover());
        await render(element());
        await still();
        await still();
        expect(await tap()).toBe(false);
        await fireEvent.press(screen.getByTestId('perm-deny', HIDDEN));
        expect(answered.mock.calls).toEqual([['deny']]);
        answered.mockClear();
        await act(async () => uncover());
        await screen.rerender(element());
        expect(await tap()).toBe(false);
        await still();
        expect(await tap()).toBe(true);
    });

    it('waits again when it is covered after it was ready', async () => {
        await render(element());
        await still();
        await act(async () => setAppActivity({ drawerOpen: true }));
        expect(await tap()).toBe(false);
        await act(async () => setAppActivity({ drawerOpen: false }));
        expect(await tap()).toBe(false);
        await still();
        expect(await tap()).toBe(true);
    });

    const IMAGE = { uri: 'data:image/png;base64,AA==', mime: 'image/png', base64: 'AA==' };
    it.each<[string, ReactNode]>([
        ['a picture GAIA made', <ImagePreview key="i" image={IMAGE as never} onClose={jest.fn()} />],
        ['an attached picture', <ImageViewer key="v" images={[{ name: 'a.png', url: '/a.png' }] as never} index={0} onIndex={jest.fn()} onClose={jest.fn()} />],
        ['any other window', <SheetScope key="w">{null}</SheetScope>],
    ])('waits under a full-screen window: %s', async (_, over) => {
        await render(app(card(shell('ls')), over));
        await still();
        await still();
        expect(await tap()).toBe(false);
        await screen.rerender(element());
        expect(isCovered(undefined)).toBe(false);
        await still();
        expect(await tap()).toBe(true);
    });

    describe("while one of the phone's own panels is up", () => {
        let settle: () => void;
        const show = (way = whileSystemPanel) => act(async () => { void way(() => new Promise<void>((resolve) => { settle = resolve; })); });
        const touch = () => fireEvent(screen.getByTestId('perm-card', HIDDEN), 'touchStart');
        /** Leaves the app and comes back. */
        const leave = async () => {
            await act(async () => setAppState('background'));
            await act(async () => setAppState('active'));
        };
        const long = async () => {
            await render(app(card(shell(LONG, { working_directory: FOLDER }))));
            await at('perm-lead-part', 0, 40);
            await at('perm-lead-folder', 300, 40);
            await at('perm-preview-scroll', 0, 120);
            await holds(400);
            await still();
            await drag(280);
            await still();
        };
        afterEach(() => act(async () => settle?.()));

        it.each([['under a card that shows already', false], ['before the card arrives', true]])('waits, with Deny live, then starts over: %s', async (_, first) => {
            if (first) await show();
            await render(element());
            await still();
            if (!first) await show();
            await still();
            expect(await tap()).toBe(false);
            await fireEvent.press(screen.getByTestId('perm-deny', HIDDEN));
            expect(answered.mock.calls).toEqual([['deny']]);
            answered.mockClear();
            await act(async () => settle());
            expect(await tap()).toBe(false);
            await still();
            expect(await tap()).toBe(true);
        });

        it.each<[string, () => Promise<unknown>]>([
            ['a panel', async () => { await show(); await act(async () => settle()); }],
            ['the app left', leave],
        ])('asks for all of it to be seen again after %s', async (_, over) => {
            await long();
            await drag(0);
            await still();
            await over();
            await still();
            expect(await tap()).toBe(false);
            expect(hint()).toBeTruthy();
            await drag(280);
            await still();
            expect(await tap()).toBe(true);
        });

        it('keeps what was seen when the phone had nothing to ask', async () => {
            await long();
            await drag(0);
            await show(whileSystemQuestion);
            expect(await tap()).toBe(false);
            await act(async () => settle());
            await still();
            expect(await tap()).toBe(true);
        });

        it('starts the wait over for one that came and went at once', async () => {
            jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons![0]!.onPress!());
            await render(element());
            await still();
            await act(async () => systemAlert('a', undefined, [{ text: 'OK' }]));
            expect(await tap()).toBe(false);
            await still();
            expect(await tap()).toBe(true);
        });

        it('keeps waiting for a new panel when an old one never said it closed', async () => {
            await render(element());
            await show();
            const old = settle;
            await leave();
            await show();
            await touch();
            await still();
            expect(await tap()).toBe(false);
            await act(async () => settle());
            await still();
            expect(await tap()).toBe(true);
            old();
        });

        it('does not stay blocked by a question the phone never shows', async () => {
            await render(element());
            await show(whileSystemQuestion);
            await still();
            expect(await tap()).toBe(false);
            await wait(QUESTION_SHOWS_MS);
            await still();
            expect(await tap()).toBe(true);
        });

        it('waits until an alert is answered', async () => {
            const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
            await render(element());
            await act(async () => systemAlert('a', undefined, [{ text: 'OK' }]));
            await leave();
            await still();
            expect(await tap()).toBe(false);
            await act(async () => alert.mock.calls[0]![2]![0]!.onPress!());
            await still();
            expect(await tap()).toBe(true);
        });

        it('does not stay blocked by a panel that never says it closed', async () => {
            await render(element());
            await show();
            await touch();
            await still();
            expect(await tap()).toBe(false);
            await leave();
            await still();
            // iOS may still show the panel, until the card itself is touched.
            if (Platform.OS === 'ios') {
                expect(await tap()).toBe(false);
                await touch();
                expect(await tap()).toBe(false);
                await still();
            }
            expect(await tap()).toBe(true);
        });

        // VoiceOver's double tap comes with no touch.
        (Platform.OS === 'ios' ? it : it.skip)('takes a second VoiceOver tap, never the first, under a panel that never says it closed', async () => {
            await render(element());
            await show();
            const activate = () => act(async () => screen.getByTestId('perm-allow').props.onAccessibilityTap());
            await activate();
            await still();
            await activate();
            expect(answered).not.toHaveBeenCalled();
            await leave();
            await still();
            await activate();
            expect(answered).not.toHaveBeenCalled();
            await still();
            expect(answered).not.toHaveBeenCalled();
            await activate();
            expect(answered.mock.calls).toEqual([['once']]);
        });

        it('opens the full-screen page only once it is gone', async () => {
            await size({ width: 320, height: 568, fontScale: 2 });
            await show();
            await render(app(card(shell(LONG), 300)));
            await at('perm-head', 0, 60);
            await at('perm-answers', 0, 400);
            await wait(FULL_SCREEN_SETTLE_MS + 50);
            expect(screen.queryByTestId('perm-modal')).toBeNull();
            await act(async () => settle());
            await wait(FULL_SCREEN_SETTLE_MS + 50);
            expect(screen.getByTestId('perm-modal')).toBeTruthy();
            await size({});
        });
    });

    it('does not wait in a window of its own for what is under that window', async () => {
        await act(async () => setAppActivity({ drawerOpen: true }));
        await render(app(<SheetScope>{card(shell('ls'))}</SheetScope>));
        await still();
        expect(await tap()).toBe(true);
    });

    it('does not count what lay under it as seen', async () => {
        await act(async () => setAppActivity({ drawerOpen: true }));
        await render(app(card(shell('ls'))));
        await at('perm-lead-part', 0, 40);
        await at('perm-preview-scroll', 0, 80);
        await holds(400);
        await still();
        await act(async () => setAppActivity({ drawerOpen: false }));
        await fireEvent.scroll(screen.getByTestId('perm-preview-scroll'), { nativeEvent: { contentOffset: { x: 0, y: 300 } } });
        await still();
        expect(await tap()).toBe(false);
        expect(hint()).toBeTruthy();
    });
});

describeNative('a finger held down while the wait runs out', () => {
    const p = prompt({ tool: 'edit_file', toolArgs: { file_path: '/Users/Shared/a.md', old_content: 'a', new_content: 'b' }, alwaysScope: 'edit_file on a.md', changesScope: 'changes to files in /Users/Shared' });
    const hold = async (id: string, during: () => Promise<unknown>) => {
        const node = screen.getByTestId(id, HIDDEN);
        const touch = { persist: () => undefined, currentTarget: { measure: () => undefined }, nativeEvent: { pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: performance.now(), touches: [], changedTouches: [] } };
        await fireEvent(node, 'responderGrant', touch);
        await during();
        await fireEvent(node, 'responderRelease', touch);
    };
    it.each([['perm-allow', 'once'], ['perm-always', 'always'], ['perm-always-changes', 'always_changes']])('%s does not answer until it is pressed again', async (id, choice) => {
        await render(app(card(p)));
        if (id === 'perm-always-changes') await fireEvent.press(within(screen.getByTestId('perm-more', HIDDEN)).getByRole('button', HIDDEN));
        await act(async () => setAppActivity({ drawerOpen: true }));
        await act(async () => setAppActivity({ drawerOpen: false }));
        await hold(id, still);
        expect(answered).not.toHaveBeenCalled();
        // Nor when the wait started over under it.
        await hold(id, async () => {
            await act(async () => setAppActivity({ drawerOpen: true }));
            await act(async () => setAppActivity({ drawerOpen: false }));
            await still();
        });
        expect(answered).not.toHaveBeenCalled();
        await hold(id, async () => undefined);
        expect(answered.mock.calls).toEqual([[choice]]);
    });
    it('waits again once Keep under More choices is ticked', async () => {
        function Ticked() {
            const [everywhere, setEverywhere] = useState(false);
            // Keep sits under More choices where Always allow covers this chat only.
            return <PermissionPrompt prompt={{ ...p, alwaysScope: 'new files in /Users/Shared' }} maxHeight={560} onAnswer={answered} everywhere={everywhere} onEverywhere={setEverywhere} />;
        }
        await render(app(<Ticked />));
        await fireEvent.press(within(screen.getByTestId('perm-more', HIDDEN)).getByRole('button', HIDDEN));
        await still();
        await fireEvent.press(within(screen.getByTestId('perm-more', HIDDEN)).getByRole('checkbox', HIDDEN));
        await fireEvent.press(screen.getByTestId('perm-always-changes', HIDDEN));
        expect(answered).not.toHaveBeenCalled();
        await still();
        await fireEvent.press(screen.getByTestId('perm-always-changes', HIDDEN));
        expect(answered.mock.calls).toEqual([['always_changes']]);
    });
    it('still denies', async () => {
        await render(app(card(p)));
        await hold('perm-deny', still);
        expect(answered.mock.calls).toEqual([['deny']]);
    });
});

const utf16Base64 = (s: string) => Buffer.from(s, 'utf16le').toString('base64');
const LONG = Array.from({ length: 30 }, (_, i) => `echo "step ${i + 1}"`).join('\n');
const FOLDER = '/Users/Shared/reports';

describeNative('Allow waits until these have been in view', () => {
    const image = prompt({ tool: 'send_image_to_cloud', summary: 'Send this image to Fireworks AI?', toolArgs: { path: '/Users/Shared/a.png', question: 'What does it say?' } });
    const unknown = prompt({ tool: 'frob_widget', toolArgs: { to: 'ana@example.com' } });
    it.each<[string, GaiaNotification, string]>([
        ['the folder a command runs in', shell('ls', { working_directory: FOLDER }), 'perm-lead-folder'],
        ['the folder of a command the PC only sums up', prompt({ tool: 'run_shell_command', summary: `ls\n(in ${FOLDER})` }), 'perm-lead-part'],
        ['where the path really leads', prompt({ tool: 'write_file', toolArgs: { file_path: '/Users/Shared/a.md', content: 'x', _resolved_file_path: `${FOLDER}/a.md` }, addedArgs: ['_resolved_file_path'] }), 'perm-lead-real-path'],
        ['where a list of files really leads', prompt({ tool: 'write_files', toolArgs: { folder: '/Users/Shared', files: [{ path: '/Users/Shared/a.md', content: 'x' }, { path: '/Users/Shared/b.md', content: 'y' }], _resolved_file_path: FOLDER }, addedArgs: ['_resolved_file_path'] }), 'perm-lead-real-path'],
        ['the folder a lasting answer covers', prompt({ tool: 'edit_file', toolArgs: { file_path: `${FOLDER}/a.md`, old_content: 'a', new_content: 'b' }, alwaysScope: `changes to files in ${FOLDER}` }), 'perm-lead-grant'],
        ['the folder files are saved in', prompt({ tool: 'write_files', toolArgs: { folder: FOLDER, files: [{ path: `${FOLDER}/a.md`, content: 'x' }] } }), 'perm-lead-folder'],
        ['what encoded PowerShell runs', shell(`powershell -EncodedCommand ${utf16Base64('Remove-Item x')}`), 'perm-lead-decoded'],
        ['how Windows reads a command', shell('d^el notes.txt'), 'perm-lead-reading'],
        ['what an encoded check of an automation runs', prompt({ tool: 'create_automation', toolArgs: { name: 'Tidy', every: '1h', check: `powershell -EncodedCommand ${utf16Base64('Remove-Item x')}` } }), 'perm-lead-decoded'],
        ["how Windows reads an automation's check", prompt({ tool: 'edit_automation', toolArgs: { ref: 'Tidy', check: 'd^el notes.txt' } }), 'perm-lead-reading'],
        ['the path of a script', prompt({ tool: 'execute_python_file', toolArgs: { file_path: '/Users/Shared/a.py', _script: { text: 'print(1)', hidden_lines: 0 } } }), 'perm-lead-detail'],
        ['the image a model reads', image, 'perm-lead-detail'],
        ['what GAIA asks about it', image, 'perm-lead-row'],
        ['who an unknown tool reaches', unknown, 'perm-lead-row'],
        ['the path an unknown tool is given', prompt({ tool: 'frob_widget', toolArgs: { start_in: '/Users/Shared/a' } }), 'perm-lead-row'],
    ])('%s', async (_, p, id) => {
        await render(app(card(p)));
        await at('perm-preview-scroll', 0, 120);
        await holds(400);
        await at(id, 300, 40);
        await still();
        expect(await tap()).toBe(false);
        expect(hint()).toHaveTextContent('Scroll inside the gray box.');
        await drag(270);
        await still();
        expect(await tap()).toBe(true);
    });

    it.each<[string, GaiaNotification]>([
        ['a script with other arguments', prompt({ tool: 'execute_python_file', toolLabel: 'running script', toolArgs: { file_path: '/Users/Shared/a.py', args: '--all', _script: { text: 'print(1)', hidden_lines: 0 } } })],
        ['a file saved with other arguments', prompt({ tool: 'write_file', toolLabel: 'writing file', toolArgs: { file_path: '/Users/Shared/a.md', content: 'x', mode: 'fast' } })],
    ])('%s: what runs or is saved, not only where it starts', async (_, p) => {
        await render(app(card(p)));
        await at('perm-preview-scroll', 0, 120);
        await holds(400);
        await at('perm-lead-part', 300, 60);
        if (screen.queryByTestId('perm-lead-row')) {
            await at('perm-lead-row', 0, 60);
            await at('perm-lead-text', 10, 30);
        }
        // Its first line only just shows.
        await drag(215);
        await still();
        expect(await tap()).toBe(false);
        await drag(270);
        await still();
        expect(await tap()).toBe(true);
    });

    it('who an unknown tool reaches, to the last', async () => {
        await render(app(card(unknown)));
        await at('perm-preview-scroll', 0, 120);
        await holds(400);
        await at('perm-lead-row', 0, 300);
        await still();
        expect(await tap()).toBe(false);
        await drag(150);
        await still();
        expect(await tap()).toBe(false);
        await drag(280);
        await still();
        expect(await tap()).toBe(true);
    });

    it('with a long command drawn under them, never above', async () => {
        await render(app(card(shell(`powershell -EncodedCommand ${utf16Base64('Remove-Item x')}`, { working_directory: FOLDER }))));
        const shown = text();
        for (const line of [FOLDER, 'Remove-Item x']) {
            expect(shown.indexOf(line)).toBeGreaterThan(-1);
            expect(shown.indexOf(line)).toBeLessThan(shown.indexOf('powershell -EncodedCommand'));
        }
    });
});

describeNative('a joiner that does not show', () => {
    const joined = '/srv/\u062F\u0627\u0631\u200C';
    it.each<[string, GaiaNotification]>([
        ['a path of a tool GAIA does not know', prompt({ tool: 'frob_widget', toolArgs: { attach: joined, note: 'x' } })],
        ['a path among others', prompt({ tool: 'frob_widget', toolArgs: { attach: ['/srv/a', joined], note: 'x' } })],
        ['where a download is saved', prompt({ tool: 'download_file', toolArgs: { url: 'https://example.com', save_to: joined } })],
    ])('shows as a code at the end of %s', async (_, p) => {
        await render(app(card(p)));
        expect(text()).toContain('[U+200C]');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it('stays as written at the end of a word in a sentence', async () => {
        await render(app(card(prompt({ tool: 'frob_widget', toolArgs: { body: '\u062F\u0627\u0631\u200C \u062F\u0627\u0631', x: 'y' } }))));
        expect(text()).not.toContain('[U+200C]');
    });
});

describeNative('a call with a great many arguments', () => {
    const many = (count: number) => prompt({ tool: 'frob_widget', toolArgs: Object.fromEntries(Array.from({ length: count }, (_, i) => [`berth_${i + 1}`, `Vessel ${i + 1}`])) });
    const rows = () => screen.getAllByTestId('perm-lead-row').length;

    it('draws them a part at a time, and is allowed only once all are laid out', async () => {
        const ref: Allowable = { current: null };
        await render(app(card(many(450), 560, ref)));
        const drawn = [rows()];
        while (screen.queryByTestId('perm-args-end')) {
            await still();
            expect(ref.current?.()).toBeFalsy();
            await at('perm-args-end', 0, 0);
            drawn.push(rows());
        }
        expect(drawn).toEqual([80, 160, 240, 320, 400, 450, 450]);
        await still();
        expect(ref.current?.()).toBeTruthy();
    });

    it.each([450, 3000])('can be denied before the rest is drawn: %i arguments', async (count) => {
        await render(app(card(many(count))));
        await still();
        expect(rows()).toBe(80);
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(answered.mock.calls).toEqual([['deny']]);
    });

    it('shows only the start of 3,000, and can only be denied', async () => {
        const t = ((key: string) => key) as unknown as Parameters<typeof drawablePrompt>[1];
        const ref: Allowable = { current: null };
        await render(app(card(drawablePrompt(many(3000), Object.assign(t, { bare: t, plural: t }), false), 560, ref)));
        await still();
        expect(rows()).toBeLessThan(80);
        expect(screen.getByTestId('perm-cut-short')).toBeTruthy();
        expect(ref.current?.()).toBeFalsy();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(answered.mock.calls).toEqual([['deny']]);
    });
});

describeNative('the box on the full-screen page', () => {
    const boxHeight = () => screen.getByTestId('perm-preview').props.style[0].maxHeight as number;
    const scrollPage = (y: number) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll'), { nativeEvent: { contentOffset: { x: 0, y } } });
    /** A folder, then a long command 400 points down, on a page `region` tall. */
    const open = async (region: number) => {
        await render(app(card(shell(LONG, { working_directory: FOLDER }), 300)));
        await at('perm-head', 0, 24);
        await at('perm-answers', 0, 260);
        await holds(900);
        await wait(FULL_SCREEN_SETTLE_MS + 100);
        const lay = async () => {
            await at('perm-modal-scroll', 0, region);
            await at('perm-page-heading', 0, 40);
            await at('perm-lead-folder', 0, 40);
            await at('perm-lead-part', 400, 450);
            await holds(900);
            await at('perm-preview-scroll', 0, boxHeight());
            await at('perm-modal-pinned', 0, boxHeight() + 50);
        };
        await lay();
        // A box that stops being pinned is drawn anew, and then again without the room for its count.
        await lay();
        await lay();
    };

    it('holds everything Allow waits for and still leaves the rest of a long command to scroll', async () => {
        await open(250);
        await at('perm-page-notes', 0, 60);
        expect(boxHeight()).toBeGreaterThanOrEqual(8 + 400 + 24);
        expect(boxHeight()).toBeLessThan(600);
        expect(screen.getByTestId('perm-preview-more')).toHaveTextContent(/more lines/);
        // Pinned, it would hide its own end and every answer.
        expect(screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices).toBeUndefined();
    });

    it('lets Allow be reached by scrolling the page alone, and says which way', async () => {
        await open(250);
        await still();
        expect(await tap()).toBe(false);
        expect(hint()).toHaveTextContent('Scroll down to see it all.');
        await scrollPage(800);
        await still();
        expect(await tap()).toBe(false);
        expect(hint()).toHaveTextContent('Scroll up to see it all.');
        await scrollPage(350);
        await still();
        await still();
        expect(hint()).toBeNull();
        await scrollPage(800);
        expect(await tap()).toBe(true);
    });

    it('counts nothing for its own details, and forgets nothing for them', async () => {
        await open(800);
        await still();
        await still();
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await screen.findByTestId('perm-details-sheet');
        expect(await tap()).toBe(false);
        await fireEvent.press(screen.getByTestId('perm-details-sheet-close'));
        await wait(1000);
        expect(hint()).toBeNull();
        expect(await tap()).toBe(true);
    });

    it('has its own color behind it as it leaves', async () => {
        await open(400);
        const { backgroundColor } = StyleSheet.flatten(screen.getByTestId('perm-modal').props.style);
        expect(backgroundColor).toBeTruthy();
        expect(mockModal.backdropColor).toBe(backgroundColor);
    });

    it('covers no button with the pinned box', async () => {
        await open(800);
        const sticks = () => screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices;
        expect(sticks()).toEqual([1]);
        await at('perm-page-notes', 0, 700);
        await at('perm-modal-pinned', 0, boxHeight() + 50);
        expect(sticks()).toBeUndefined();
    });

    it('puts what the countdown says on a page that scrolls once the answers are measured, and keeps the time with Deny', async () => {
        await open(300);
        const inBar = (id: string) => within(screen.getByTestId('perm-modal-bar')).queryByTestId(id);
        expect(screen.queryByTestId('perm-timer-note')).toBeNull();
        expect(inBar('perm-timer')).toHaveTextContent(/Denied automatically/);
        await at('perm-page-notes', 0, 50);
        await at('perm-page-answer-once', 0, 50);
        await at('perm-page-answer-deny', 0, 50);
        expect(within(screen.getByTestId('perm-page-answers')).getByTestId('perm-timer-note')).toHaveTextContent(/Denied automatically/);
        expect(inBar('perm-timer')).toHaveTextContent(/left$/);
        expect(inBar('perm-deny')).toBeTruthy();
        // The room it frees doesn't bring the sentence back into the bar.
        await at('perm-modal-scroll', 0, 400);
        expect(screen.getByTestId('perm-timer-note')).toBeTruthy();
        expect(inBar('perm-timer')).toHaveTextContent(/left$/);
    });

    it('says to scroll while anything is below, which holds nothing back', async () => {
        await open(800);
        await still();
        await still();
        const more = () => screen.queryByTestId('perm-scroll-more');
        expect(more()).toBeNull();
        await fireEvent(screen.getByTestId('perm-modal-scroll'), 'contentSizeChange', 342, 1200);
        expect(more()).toHaveTextContent('Scroll down to see it all.');
        expect(hint()).toBeNull();
        expect(await tap()).toBe(true);
        await scrollPage(400);
        await wait(400);
        expect(more()).toBeNull();
    });

    it('stays pinned where all of that fits', async () => {
        await open(800);
        expect(screen.getByTestId('perm-modal-scroll').props.stickyHeaderIndices).toEqual([1]);
        await still();
        await still();
        expect(await tap()).toBe(true);
    });
});

describeNative('a script the PC could not send whole', () => {
    const run = (script: object) => prompt({ tool: 'execute_python_file', alwaysScope: 'execute_python_file', toolArgs: { file_path: '/Users/Shared/a.py', _script: script } });
    it.each([
        ['cut', { text: 'print(1)', hidden_lines: 12 }, "Part of this request is too long to show, so it can't be allowed."],
        ['unreadable', { unreadable: 'not_text' }, "This script can't be read, so it can't be allowed."],
    ])('can only be denied, and says why: %s', async (_, script, why) => {
        const allowable: Allowable = { current: null };
        await render(app(card(run(script), 560, allowable)));
        await still();
        await still();
        for (const id of ['perm-allow', 'perm-always']) expect(screen.queryByTestId(id)).toBeNull();
        expect(allowable.current?.() ?? null).toBeNull();
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(new RegExp(why));
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(answered.mock.calls).toEqual([['deny']]);
    });

    it('can be allowed when it is all there', async () => {
        await render(app(card(run({ text: 'print(1)', hidden_lines: 0 }))));
        await at('perm-lead-detail', 0, 20);
        await at('perm-lead-part', 30, 20);
        await at('perm-preview-scroll', 0, 100);
        await holds(60);
        await still();
        await still();
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
        expect(await tap()).toBe(true);
    });
});

describeNative('the whole name of one file saved outside the chat', () => {
    const NAME = `${'a very long name '.repeat(8)}that ends in .exe`;
    const file = prompt({ tool: 'write_file', toolArgs: { file_path: `${FOLDER}/${NAME}`, content: 'x', _risk_note: "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back." } });
    afterEach(() => size({}));

    it('is in the box, and needed, once large text cuts the heading', async () => {
        await size({ fontScale: 2 });
        await render(app(card(file)));
        expect(screen.getByTestId('perm-file-name')).toHaveTextContent(NAME);
        await at('perm-preview-scroll', 0, 120);
        await holds(400);
        await at('perm-lead-file-name', 0, 200);
        await still();
        expect(await tap()).toBe(false);
        await drag(200);
        await still();
        expect(await tap()).toBe(true);
    });

    it('is not said twice where the heading shows it whole', async () => {
        await render(app(card(file)));
        expect(screen.queryByTestId('perm-file-name')).toBeNull();
    });
});

describeNative('a joiner that hides in an address', () => {
    it('shows as its code, with the note', async () => {
        await render(app(card(prompt({ tool: 'frob_widget', toolArgs: { size: 3, person: 'al\u200cice@x.com' } }))));
        expect(text()).toContain('al[U+200C]ice@x.com');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });
});

describeNative('Always allow names a tool', () => {
    const plain = (s: string) => s.replace(/[\u2066-\u2069\u200e\u2060]/g, '').replace(/\u00a0/g, ' ');
    const always = () => {
        const label = screen.getByTestId('perm-always');
        return { shown: plain(JSON.stringify(screen.toJSON())), spoken: plain(String(label.props.accessibilityLabel)) };
    };
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it('with breaks a narrow button can wrap at, and speaks it without them', async () => {
        await render(app(card(prompt({ tool: 'calendar/create_calendar_event', toolArgs: { title: 'Lunch', start: '2026-12-24T12:00:00Z', end: '2026-12-24T13:00:00Z' }, alwaysScope: 'calendar/create_calendar_event' }))));
        expect(always().shown).toContain('calendar/\u200bcreate_\u200bcalendar_\u200bevent');
        expect(always().spoken).toContain('calendar/create_calendar_event');
    });

    it('and which of two servers offers it, in the language of each half', async () => {
        const tide = (server: string) => prompt({ tool: `mcp_${server}_tide_height`, mcpServer: server, mcpServerLabel: server, mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, alwaysScope: `tide_height from ${server}` });
        await act(async () => useLocaleStore.getState().setLocale('de'));
        await render(app(card(tide('north'))));
        expect(always().shown).toContain('immer erlauben: tide_height von north');
        await screen.rerender(app(card(tide('south'))));
        expect(always().shown).toContain('immer erlauben: tide_height von south');
        await act(async () => useLocaleStore.getState().setLocale('ar'));
        expect(always().shown).toContain('tide_height \u0645\u0646 south');
        expect(always().shown).toContain('Always allow tide_height from south in this chat');
    });

    it.each<[string, Partial<GaiaNotification>, string]>([
        ['a connector two servers share', { tool: 'mcp_north_tide_height', mcpServer: 'north', mcpServerLabel: 'North', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, alwaysScope: 'tide_height from North', alwaysLabel: 'tide_height' }, 'Always allow tide_height from North in this chat'],
        ['a connector', { tool: 'mcp_north_tide_height', mcpServer: 'north', mcpServerLabel: 'North', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, alwaysScope: 'mcp_north_tide_height', alwaysLabel: 'Tide height' }, 'Always allow tide_height in this chat'],
        ['a file', { tool: 'edit_file', toolLabel: 'editing file', toolArgs: { file_path: 'a.md', old_content: 'a', new_content: 'b' }, alwaysScope: 'edit_file on a.md' }, 'Always allow editing a.md in this chat'],
        ['a command', { tool: 'run_shell_command', toolArgs: { command: 'ls -la' }, alwaysScope: 'bash_execute:cmd:ls' }, 'Always allow running ls commands in this chat'],
    ])('in the same words aloud as on the button: %s', async (_, fields, words) => {
        await render(app(card(prompt(fields))));
        const button = screen.getByTestId('perm-always');
        const shown = plain(within(button).getByText(/Always/).props.children as string).replace(/\u200b/g, '');
        expect(shown).toBe(words);
        expect(plain(String(button.props.accessibilityLabel ?? shown))).toBe(words);
    });

    it('with a code for what does not show in the names of a connector and its tool, seen and spoken', async () => {
        await render(app(card(prompt({ tool: 'mcp_north_x', mcpServer: 'north', mcpServerLabel: 'No\u200Brth', mcpTool: 'read\u202Eetirw', toolArgs: { harbour: 'Whitby' }, alwaysScope: 'read\u202Eetirw from No\u200Brth' }))));
        const button = screen.getByTestId('perm-always');
        const shown = within(button).getByText(/Always/).props.children as string;
        for (const words of [shown, String(button.props.accessibilityLabel ?? shown)]) {
            expect(plain(words).replace(/\u200b/g, '')).toContain('read[U+202E]etirw from No[U+200B]rth');
            expect(words).not.toMatch(/\u202E|No\u200B/);
        }
        await still();
        await fireEvent.press(button);
        expect(answered.mock.calls).toEqual([['always']]);
    });

    it('and does not repeat the tool before what a summed-up call is given', async () => {
        await render(app(card(prompt({ tool: 'mcp_tides_tide_height', mcpServer: 'tides', mcpServerLabel: 'Tides', mcpTool: 'tide_height', summary: 'tide height \u00B7 harbour: Whitby' }))));
        expect(text()).toContain('harbour: Whitby');
        expect(text()).not.toContain('tide height \u00B7');
    });
});
