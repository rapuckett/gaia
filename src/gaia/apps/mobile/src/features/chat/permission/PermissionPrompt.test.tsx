// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { enMessages } from '@webui/i18n/locales/en';
import { act } from 'react';
import { AccessibilityInfo, Platform, type AccessibilityActionEvent } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { createRoot } from 'test-renderer';

import { translator } from '@webui/i18n/translator';
import type { StreamEvent } from '@webui/types';
import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS, buttonsMoved } from '@webui/utils/permissionPrompts.core';
import { permissionRequestNotification } from '@webui/utils/toolEvents.core';

import { useLocaleStore } from '@/state/locale';
import { motion } from '@/ui/tokens/generated';

import { glossOnOwnLine, PermissionPrompt, type PermissionPromptProps } from './PermissionPrompt';
import { PROMPT_ONLY_ARGS } from './promptOnlyArgs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface ButtonSeen {
    onPress: () => void;
    disabled?: boolean;
    held?: boolean;
    quiet?: boolean;
    onAccessibilityAction?: (e: AccessibilityActionEvent) => void;
    onAccessibilityTap?: () => void;
    accessibilityActions?: readonly { name: string }[];
    variant?: string;
}
const buttons: Record<string, ButtonSeen> = {};
const mockMotion = { reduced: true, entering: [] as unknown[], enterKinds: [] as unknown[], onLayout: undefined as (() => void) | undefined };

jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return {
        __esModule: true,
        default: {
            View: (p: { entering?: unknown; onLayout?: () => void }) => {
                mockMotion.entering.push(p.entering);
                mockMotion.onLayout = p.onLayout;
                return <View {...p} />;
            },
        },
        FadeIn: 'FadeIn',
        FadeInDown: 'FadeInDown',
        FadeOut: 'FadeOut',
        FadeOutDown: 'FadeOutDown',
        useReducedMotion: () => mockMotion.reduced,
        useAnimatedStyle: () => ({}),
        useSharedValue: (value: unknown) => jest.requireActual<typeof import('react')>('react').useRef({ value, set(next: unknown) { this.value = next; } }).current,
        withSequence: (value: unknown) => value,
        withTiming: (value: unknown) => value,
    };
});
jest.mock('@/ui', () => {
    const { Text: RNText, View: RNView } = jest.requireActual('react-native');
    const Pass = ({ children }: { children?: unknown }) => children ?? null;
    return {
        ClearOfControls: Pass,
        useHeaderTag: () => null,
        WindowPane: Pass,
        Button: (p: { label: string } & ButtonSeen) => {
            buttons[p.label] = p;
            return null;
        },
        Disclosure: ({ children }: { children?: unknown }) => children ?? null,
        FirstLine: Pass,
        HScroll: Pass,
        Icon: () => null,
        Notice: ({ message, testID }: { message: string; testID?: string }) => <RNText testID={testID}>{message}</RNText>,
        Presence: ({ show, children }: { show: boolean; children?: unknown }) => (show ? children ?? null : null),
        Pressable: Pass,
        Row: Pass,
        ScrollBox: ({ children, testID }: { children?: unknown; testID?: string }) => <RNView testID={testID}>{children}</RNView>,
        Stack: Pass,
        Surface: Pass,
        Swap: Pass,
        Text: RNText,
        VScrollFade: Pass,
        breakPath: jest.requireActual<typeof import('@/ui/text/breakPath')>('@/ui/text/breakPath').breakPath,
        useTheme: () => ({ space: { xl: 24, lg: 16, md: 12, sm: 8, xs: 4 }, colors: {}, radius: { md: 8 }, type: { caption: 13 } }),
    };
});
jest.mock('@/ui/icons', () => ({ ShieldQuestion: () => null }));
jest.mock('@/ui/motion/EnterView', () => {
    const { View } = jest.requireActual('react-native');
    return {
        EnterView: (p: { kind?: string; onLayout?: () => void }) => {
            mockMotion.enterKinds.push(p.kind);
            mockMotion.onLayout = p.onLayout;
            return <View {...p} />;
        },
    };
});

function prompt(fields: Partial<GaiaNotification>): GaiaNotification {
    return {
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
        tool: 'write_file',
        toolLabel: 'writing file',
        alwaysScope: 'write_file on notes.txt',
        timeoutSeconds: 30,
        ...fields,
    };
}

async function mount(p: GaiaNotification, onAnswer = jest.fn(), onExpired = jest.fn(), extra: Partial<PermissionPromptProps> = {}) {
    for (const k of Object.keys(buttons)) delete buttons[k];
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    await act(async () => {
        r.render(<PermissionPrompt {...extra} prompt={p} onAnswer={onAnswer} onExpired={onExpired} />);
    });
    const scrolled = () => {
        const find = (node: unknown): unknown => {
            if (!node || typeof node !== 'object') return null;
            const n = node as { props?: { testID?: string }; children?: unknown[] };
            if (n.props?.testID === 'perm-details-scroll') return n;
            for (const c of Array.isArray(n.children) ? n.children : []) {
                const hit = find(c);
                if (hit) return hit;
            }
            return null;
        };
        const root = r.container.toJSON();
        return JSON.stringify(find(Array.isArray(root) ? { children: root } : root));
    };
    const layout = () => act(() => mockMotion.onLayout?.());
    return { onAnswer, onExpired, shown: () => JSON.stringify(r.container.toJSON()), scrolled, layout };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    mockMotion.reduced = true;
});

const settle = () =>
    act(() => {
        jest.advanceTimersByTime(APPROVAL_ARM_MS);
    });
const alwaysLabel = () => Object.keys(buttons).find((label) => label.startsWith('Always allow'))!;
// VoiceOver activates through onAccessibilityTap, TalkBack through the standard activate action.
const activate = (label: string) =>
    act(() => {
        if (Platform.OS === 'ios') buttons[label].onAccessibilityTap?.();
        else buttons[label].onAccessibilityAction?.({ nativeEvent: { actionName: 'activate' } } as AccessibilityActionEvent);
    });

const box = { top: 500, left: 10, width: 300, height: 48 };

describe('PermissionPrompt entrance', () => {
    it('ignores every tap until the card has been still for the arm wait, then answers', async () => {
        const { onAnswer } = await mount(prompt({}));
        for (const label of [alwaysLabel(), 'Allow once', 'Deny']) act(() => buttons[label].onPress());
        act(() => {
            jest.advanceTimersByTime(APPROVAL_ARM_MS - 1);
        });
        for (const label of [alwaysLabel(), 'Allow once', 'Deny']) act(() => buttons[label].onPress());
        expect(onAnswer).not.toHaveBeenCalled();
        act(() => {
            jest.advanceTimersByTime(1);
        });
        act(() => buttons['Allow once'].onPress());
        expect(onAnswer.mock.calls).toEqual([['once']]);
    });

    it('dims Allow during the arm wait, and never dims Deny or shows it pressed before its tap counts', async () => {
        const { onAnswer } = await mount(prompt({}));
        expect(buttons['Allow once'].held).toBe(true);
        for (const label of ['Allow once', 'Deny']) expect(buttons[label].disabled).toBe(false);
        act(() => buttons['Deny'].onPress());
        expect(onAnswer).not.toHaveBeenCalled();
        expect(buttons['Deny']).toMatchObject({ quiet: true });
        expect(buttons['Deny'].held).toBeFalsy();
        settle();
        expect(buttons['Allow once'].held).toBe(false);
        expect(buttons['Deny'].quiet).toBe(false);
    });

    it('answers an early tap with a line, and no pressed look, announced each time, and never approves it', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        announce.mockClear();
        const { onAnswer, shown } = await mount(prompt({}));
        expect(shown()).not.toContain('perm-arming-wait');
        expect(shown()).toContain('perm-arming-slot');
        act(() => buttons['Allow once'].onPress());
        act(() => buttons['Deny'].onPress());
        act(() => buttons['Allow once'].onPress());
        expect(shown()).toContain('perm-arming-wait');
        // The slot is there before the tap, so the line adds no height: the buttons' box can't move.
        expect(shown()).toContain('perm-arming-slot');
        expect(buttonsMoved(box, { ...box })).toBe(false);
        for (const label of ['Allow once', 'Deny']) expect(buttons[label]).toMatchObject({ quiet: true });
        // The short line is seen; the full sentence is the one read out.
        expect(enMessages['prompt.armingWait']).toBe('Read it first.');
        expect(shown()).not.toContain('The buttons work in a moment.');
        expect(announce.mock.calls.filter(([m]) => m.includes('Read it first'))).toEqual(Array(3).fill(['Read it first. The buttons work in a moment.']));
        settle();
        // Still up, long enough to be read, though Allow can answer.
        expect(shown()).toContain('perm-arming-wait');
        act(() => {
            jest.advanceTimersByTime(1500 + motion.duration.standard);
        });
        expect(shown()).not.toContain('perm-arming-wait');
        expect(buttons['Allow once'].quiet).toBe(false);
        expect(onAnswer).not.toHaveBeenCalled();
        act(() => buttons['Allow once'].onPress());
        expect(onAnswer.mock.calls).toEqual([['once']]);
        announce.mockRestore();
    });

    it('takes an activation by focus at once on Deny, and on an allow after the wait', async () => {
        const { onAnswer } = await mount(prompt({}));
        for (const label of ['Allow once', alwaysLabel(), 'Deny']) activate(label);
        expect(onAnswer.mock.calls).toEqual([['deny']]);
        onAnswer.mockClear();
        settle();
        for (const label of ['Allow once', alwaysLabel(), 'Deny']) {
            if (Platform.OS === 'ios') {
                // No custom action: VoiceOver would list an untranslated "activate" under Actions.
                expect(buttons[label].accessibilityActions).toBeUndefined();
                expect(buttons[label].onAccessibilityTap).toBeDefined();
            } else {
                expect(buttons[label].accessibilityActions).toEqual([{ name: 'activate' }]);
                expect(buttons[label].onAccessibilityTap).toBeUndefined();
            }
            activate(label);
        }
        expect(onAnswer.mock.calls).toEqual([['once'], ['always'], ['deny']]);
    });

    it('answers nothing while busy, by tap or screen reader', async () => {
        const onAnswer = jest.fn();
        for (const k of Object.keys(buttons)) delete buttons[k];
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        await act(async () => {
            r.render(<PermissionPrompt prompt={prompt({})} busy onAnswer={onAnswer} />);
        });
        settle();
        act(() => buttons['Allow once'].onPress());
        activate(alwaysLabel());
        expect(onAnswer).not.toHaveBeenCalled();
    });

    it('starts the wait again when the keyboard moves the footer', async () => {
        const listeners = jest.mocked(KeyboardEvents.addListener);
        listeners.mockClear();
        const { onAnswer } = await mount(prompt({}));
        expect(listeners.mock.calls.map(([name]) => name).sort()).toEqual(['keyboardDidHide', 'keyboardDidShow', 'keyboardWillHide', 'keyboardWillShow']);
        settle();
        const willHide = listeners.mock.calls.find(([name]) => name === 'keyboardWillHide')![1];
        act(() => willHide({} as never));
        act(() => buttons['Allow once'].onPress());
        settle();
        act(() => buttons[alwaysLabel()].onPress());
        expect(onAnswer.mock.calls).toEqual([['always']]);
    });

    it('arms a prompt that replaces an armed one afresh, and still expires one never answered', async () => {
        const onAnswer = jest.fn();
        const onExpired = jest.fn();
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        const show = (p: GaiaNotification) => <PermissionPrompt key={p.id} prompt={p} onAnswer={onAnswer} onExpired={onExpired} />;
        await act(async () => {
            r.render(show(prompt({ id: 'p1' })));
        });
        settle();
        await act(async () => {
            r.render(show(prompt({ id: 'p2', timeoutSeconds: 2 })));
        });
        act(() => buttons['Allow once'].onPress());
        expect(onAnswer).not.toHaveBeenCalled();
        await act(async () => {
            jest.advanceTimersByTime(3000);
        });
        expect(onExpired).toHaveBeenCalledTimes(1);
    });

    it('keeps Always allow outlined and Allow once filled, even when Always is suggested', async () => {
        for (const k of Object.keys(buttons)) delete buttons[k];
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        await act(async () => {
            r.render(<PermissionPrompt prompt={prompt({})} repeats={2} onAnswer={jest.fn()} />);
        });
        expect(JSON.stringify(r.container.toJSON())).toContain('allowed this 2 times');
        expect([buttons['Allow once'].variant, buttons[alwaysLabel()].variant, buttons.Deny.variant]).toEqual(['primary', 'secondary', 'secondary']);
    });

    it('fades in without sliding (on Android through EnterView, never a layout entering), and appears at once under reduced motion elsewhere', async () => {
        mockMotion.reduced = false;
        mockMotion.entering.length = 0;
        mockMotion.enterKinds.length = 0;
        await mount(prompt({}));
        if (Platform.OS === 'android') {
            expect(mockMotion.entering.every((e) => e === undefined)).toBe(true);
            expect(mockMotion.enterKinds).toContain('fade');
        } else {
            expect(mockMotion.entering).toContain('FadeIn');
            expect(mockMotion.enterKinds).toEqual([]);
        }
        expect(mockMotion.entering).not.toContain('FadeInDown');
        mockMotion.reduced = true;
        mockMotion.entering.length = 0;
        await mount(prompt({}));
        expect(mockMotion.entering.every((e) => e === undefined)).toBe(true);
    });
});

describe('PermissionPrompt Always label in Arabic', () => {
    afterEach(() => useLocaleStore.getState().setLocale(null));

    it('starts the isolated English gloss on its own line', async () => {
        useLocaleStore.getState().setLocale('ar');
        await mount(prompt({}));
        const label = Object.keys(buttons).find((l) => l.includes('Always allow'))!;
        expect(label).toMatch(/\u2069\n\u2066\(Always allow.*\)\u2069$/);
        expect(label.match(/\n/g)).toHaveLength(1);
    });

    it('leaves a label with no gloss alone', () => {
        expect(glossOnOwnLine('Always allow it')).toBe('Always allow it');
    });
});

describe('PermissionPrompt', () => {
    it('answers once or deny, and offers Always only when the call may be remembered', async () => {
        const { onAnswer } = await mount(prompt({}));
        settle();
        act(() => buttons['Allow once'].onPress());
        act(() => buttons.Deny.onPress());
        expect(onAnswer.mock.calls).toEqual([['once'], ['deny']]);
        expect(Object.keys(buttons).some((label) => label.startsWith('Always allow'))).toBe(true);
        act(() => buttons[Object.keys(buttons).find((label) => label.startsWith('Always allow'))!].onPress());
        expect(onAnswer).toHaveBeenLastCalledWith('always');

        await mount(prompt({ tool: 'allow_path_access', toolArgs: { path: '/x', kind: 'folder' } }));
        expect(Object.keys(buttons).some((label) => label.startsWith('Always allow'))).toBe(false);
        expect(buttons['Allow for this chat']).toBeDefined();
    });

    it('hides the buttons at the deadline and reports it once', async () => {
        const { onExpired, shown } = await mount(prompt({ timeoutSeconds: 3 }));
        expect(shown()).toContain('3s');
        expect(shown()).toContain(' left');
        await act(async () => {
            jest.advanceTimersByTime(5000);
        });
        expect(shown()).toContain('Timed out with no answer');
        expect(onExpired).toHaveBeenCalledTimes(1);
        await act(async () => {
            jest.advanceTimersByTime(5000);
        });
        expect(onExpired).toHaveBeenCalledTimes(1);
    });

    it('picks the preview by tool: a saved file, a changed file, a calendar event', async () => {
        const write = await mount(prompt({ toolArgs: { file_path: 'a.txt', content: 'hello' } }));
        expect(write.shown()).toContain('What will be saved');
        expect(write.shown()).toContain('hello');

        const edit = await mount(prompt({ tool: 'edit_file', toolArgs: { file_path: 'a.txt', old_content: 'one\n', new_content: 'two\n' } }));
        expect(edit.shown()).toContain('What will change');
        expect(edit.shown()).toContain('-one');
        expect(edit.shown()).toContain('+two');

        const append = await mount(prompt({ toolArgs: { file_path: 'a.txt', append: true, content: 'more' } }));
        expect(append.shown()).toContain('What will be added to the end');
        expect(append.shown()).not.toContain('What will be saved');
        expect(append.shown()).toContain('more');

        const event = await mount(
            prompt({
                tool: 'calendar/create_calendar_event',
                toolArgs: { title: 'Lunch', start: '2026-11-20', end: '2026-11-20', notify_attendees: [] },
            }),
        );
        expect(event.shown()).toContain('Lunch');
        expect(event.shown()).toContain('Nobody is notified');
        expect(event.shown()).not.toContain('What will be saved');
    });

    it('adds no pad under the body (the scroll box keeps the chevron off the text) and sets no cutting height', async () => {
        const { shown } = await mount(
            prompt({ tool: 'edit_file', toolArgs: { file_path: 'a.txt', old_content: 'one\n', new_content: 'two\nan added line\n' } }),
        );
        const tree = shown();
        expect(tree).toContain('"testID":"perm-details-body"');
        expect(tree).not.toContain('paddingBottom');
        expect(tree).not.toContain('maxHeight');
        expect(tree).not.toContain('"height"');
    });

    it('puts the full-access note first in the scrolling body, above the call details', async () => {
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        await act(async () => {
            r.render(<PermissionPrompt prompt={prompt({})} fullAccessPending onAnswer={jest.fn()} />);
        });
        const tree = JSON.stringify(r.container.toJSON());
        expect(tree.indexOf('perm-details-body')).toBeGreaterThan(-1);
        expect(tree.indexOf('perm-details-body')).toBeLessThan(tree.indexOf('perm-full-pending'));
    });
});

describe('PermissionPrompt shows what will really run', () => {
    const ISOLATES = /[\u2066-\u2069]/g;

    it.each([
        ['a zero-width joiner', 'inv\u200doice.txt', 'inv[U+200D]oice.txt', '\u200d'],
        ['an emoji and its variation selector', '❤\ufe0f.txt', '❤[U+FE0F].txt', '\ufe0f'],
    ])('codes %s in a file name, with the hidden-characters note', async (_, name, coded, raw) => {
        const { shown } = await mount(prompt({ toolArgs: { file_path: `/home/u/${name}`, content: 'x' } }));
        expect(shown()).toContain(`/home/u/${coded}`);
        expect(shown()).not.toContain(raw);
        expect(shown()).toContain('perm-hidden-note');
    });

    it('pins the hidden-characters note outside the scrolling body', async () => {
        const { shown, scrolled } = await mount(prompt({ toolArgs: { file_path: '/home/u/inv\u200doice.txt', content: 'x' } }));
        expect(shown()).toContain('perm-hidden-note');
        expect(scrolled()).not.toContain('perm-hidden-note');
    });

    it('keeps an emoji and its variation selector in a search query, which reads as prose', async () => {
        const { shown } = await mount(prompt({ tool: 'web_search', toolLabel: undefined, alwaysScope: undefined, toolArgs: { query: 'I ❤\ufe0f cats' } }));
        expect(shown()).toContain('I ❤\ufe0f cats');
        expect(shown()).not.toContain('perm-hidden-note');
    });

    it('folds CRLF in a command to LF and codes nothing for it', async () => {
        const { shown } = await mount(prompt({ tool: 'run_shell_command', toolLabel: undefined, alwaysScope: undefined, toolArgs: { command: 'echo a\r\necho b' } }));
        expect(shown()).toContain('"echo a"');
        expect(shown()).toContain('"echo b"');
        expect(shown()).not.toContain('[U+000D]');
        expect(shown()).not.toContain('\\r');
        expect(shown()).not.toContain('perm-hidden-note');
    });

    it('codes a joiner in a command and in its Always allow label, keeping the raw scope for the answer', async () => {
        const p = prompt({ tool: 'run_shell_command', toolLabel: undefined, alwaysScope: 'gi\u200dt status', toolArgs: { command: 'gi\u200dt status' } });
        const { shown, onAnswer } = await mount(p);
        settle();
        expect(shown()).toContain('gi[U+200D]t status');
        expect(shown()).not.toContain('\u200d');
        const always = Object.keys(buttons).find((label) => label.replace(ISOLATES, '').startsWith('Always allow'))!;
        expect(always.replace(ISOLATES, '')).toBe('Always allow gi[U+200D]t status in this chat');
        act(() => buttons[always].onPress());
        expect(onAnswer).toHaveBeenLastCalledWith('always');
        expect(p.alwaysScope).toBe('gi\u200dt status');
    });

    it('names a multi-line exact command in Always allow and still answers through the guard', async () => {
        const command = 'echo a\necho b';
        const { onAnswer } = await mount(prompt({ tool: 'run_shell_command', toolLabel: undefined, alwaysScope: `bash_execute:exact:${command}`, toolArgs: { command } }));
        settle();
        const always = Object.keys(buttons).find((label) => label.replace(ISOLATES, '').startsWith('Always allow'))!;
        expect(always.replace(ISOLATES, '')).toBe('Always allow running this exact command in this chat');
        act(() => buttons[always].onPress());
        expect(onAnswer).toHaveBeenLastCalledWith('always');
    });

    it('asks again for a file the user removed, by its base name', async () => {
        const { shown } = await mount(prompt({ tool: 'allow_path_access', toolArgs: { path: '/x/docs/budget.xlsx', kind: 'file', removed: true } }));
        expect(shown()).toContain('You removed');
        expect(shown()).toContain('budget.xlsx');
        expect(shown()).toContain('from this chat. GAIA wants to use it again. Allow it for this chat?');
    });

    it('codes the path in the question before isolating it', async () => {
        const { shown } = await mount(prompt({ tool: 'allow_path_access', toolArgs: { path: '/x/inv\u200doice.txt', kind: 'file' } }));
        expect(shown()).toContain('/x/inv[U+200D]oice.txt');
        expect(shown()).not.toMatch(/\[U\+206[6-9]\]/);
        expect(shown()).toContain('perm-hidden-note');
    });
});

describe('PermissionPrompt shows what code and commands really do', () => {
    const utf16Base64 = (text: string) => btoa([...text].map((c) => String.fromCharCode(c.charCodeAt(0), 0)).join(''));
    const shell = (command: string) => prompt({ tool: 'run_shell_command', toolLabel: undefined, alwaysScope: undefined, toolArgs: { command } });

    it("shows the line an encoded PowerShell command runs, and cmd's reading of ^ escapes on a Windows PC", async () => {
        const encoded = await mount(shell(`powershell -EncodedCommand ${utf16Base64('Remove-Item x')}`));
        expect(encoded.shown()).toContain('The encoded part runs this:');
        expect(encoded.shown()).toContain('Remove-Item x');

        const escaped = await mount(shell('de^l x'), jest.fn(), jest.fn(), { windowsPc: true });
        expect(escaped.shown()).toContain('Windows reads it as:');
        expect(escaped.shown()).toContain('del x');
    });

    it("says nothing of how Windows reads a ^ when the PC isn't Windows", async () => {
        const { shown } = await mount(shell('de^l x'), jest.fn(), jest.fn(), { windowsPc: false });
        expect(shown()).not.toContain('Windows reads it as:');
        expect(shown()).not.toContain('perm-cmd-reading');
    });

    it('shows a long decoded command whole, with no Show all', async () => {
        const lines = Array.from({ length: 20 }, (_, i) => `Write-Output line${i + 1}`).join('\n');
        const { shown } = await mount(shell(`powershell -EncodedCommand ${utf16Base64(lines)}`));
        expect(shown()).toContain('line20');
        expect(shown()).not.toContain('Show all');
    });

    it("says why a script can't be shown, keeps it out of the raw arguments, and leaves out the note for an Allow it doesn't offer", async () => {
        const { shown } = await mount(
            prompt({ tool: 'execute_python_file', toolLabel: undefined, alwaysScope: undefined, toolArgs: { file_path: '/home/u/run.py', _script: { unreadable: 'not_text' } } }),
        );
        expect(shown()).toContain("This file isn't text, so its code can't be shown.");
        expect(shown()).not.toContain('perm-code-risk');
        expect(shown()).not.toContain('_script');
    });

    it('notes the code risk on a code tool and shows its emoji as written', async () => {
        const code = 'print("\u{1F468}\u200d\u{1F469}\u200d\u{1F467} ❤\ufe0f")';
        const { shown } = await mount(prompt({ tool: 'run_python', toolLabel: undefined, alwaysScope: undefined, toolArgs: { code } }));
        expect(shown()).toContain('\u{1F468}\u200d\u{1F469}\u200d\u{1F467} ❤\ufe0f');
        expect(shown()).toContain('perm-code-risk');
        expect(shown()).not.toContain('perm-hidden-note');
    });

    it("shows the PC's risk note on its own left-to-right line", async () => {
        const note = 'Reads the repository; changes nothing.';
        const { shown } = await mount(prompt({ tool: 'run_command', toolLabel: undefined, alwaysScope: undefined, toolArgs: { command: 'git status', _risk_note: note } }));
        const json = JSON.parse(shown());
        const find = (n: any): any => (n && typeof n === 'object' ? (n.props?.testID === 'perm-risk-note' ? n : (n.children ?? []).map(find).find(Boolean)) : null);
        const node = find({ children: Array.isArray(json) ? json : [json] });
        expect(node.props).toMatchObject({ dir: 'ltr', align: 'ltr' });
        expect(JSON.stringify(node)).toContain(note);
    });

    it("words an unchecked command's note in the UI language, and leaves other notes as sent", async () => {
        const note = "GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use.";
        const { shown } = await mount(prompt({ tool: 'run_command', toolLabel: undefined, alwaysScope: undefined, toolArgs: { command: 'python3 x.py', _risk_note: note } }));
        expect(shown()).toContain('python3 runs a script file');
    });

    it('says when a web read sends another address to a site, keeps both addresses LTR, and offers no Always', async () => {
        const note = 'This sends http://example.org/private-report to example.com, another site.';
        const { shown } = await mount(
            prompt({
                tool: 'fetch_page',
                toolLabel: undefined,
                alwaysScope: 'fetch_page',
                toolArgs: { url: 'http://example.com/lookup?url=http://example.org/private-report', working_directory: '/Users/Shared/chat', _risk_note: note },
            }),
        );
        expect(shown()).toContain('This sends ⁦http://example.org/private-report⁩ to ⁦example.com⁩, another site.');
        // The raw arguments still list it; the card names no folder the read runs in.
        expect(shown()).not.toContain('\u2066/Users/Shared/chat\u2069');
        expect(alwaysLabel()).toBeUndefined();
        expect(Object.keys(buttons)).toEqual(expect.arrayContaining(['Allow once', 'Deny']));
    });

    it('still offers Always on a risk-noted call that forwards nothing', async () => {
        await mount(prompt({ tool: 'fetch_page', toolLabel: undefined, alwaysScope: 'fetch_page', toolArgs: { url: 'https://example.com/', _risk_note: 'Reads a page you named.' } }));
        expect(alwaysLabel()).toBeDefined();
    });

    it('shows an automation as one schedule phrase and its action, and as sent when GAIA cannot phrase it', async () => {
        const made = await mount(
            prompt({ tool: 'create_automation', toolLabel: 'creating an automation', alwaysScope: undefined, toolArgs: { name: 'Digest', every: '1d', at: '8am', days: 'mon-fri', prompt: 'Summarize mail.' } }),
        );
        expect(made.shown()).toContain('Weekdays at 8:00 AM');
        expect(made.shown()).toContain('Summarize mail.');
        const raw = await mount(prompt({ tool: 'create_automation', alwaysScope: undefined, toolArgs: { name: 'Standup', every: '2d', at: '9am' } }));
        expect(raw.shown()).toContain('2d');
        expect(raw.shown()).not.toContain('Weekdays');
    });

    it('pins the code-risk note outside the scrolling body of a long code card', async () => {
        const code = Array.from({ length: 30 }, (_, i) => `print(${i})`).join('\n');
        const { shown, scrolled } = await mount(prompt({ tool: 'run_python', toolLabel: undefined, alwaysScope: undefined, toolArgs: { code } }));
        expect(scrolled()).toContain('perm-details-body');
        expect(shown()).toContain('perm-code-risk');
        expect(scrolled()).not.toContain('perm-code-risk');
    });

    it("shows a mail's header fields apart from its body", async () => {
        const { shown } = await mount(
            prompt({ tool: 'send_now', toolLabel: undefined, alwaysScope: undefined, toolArgs: { _exact_text: 'To: ada@example.com\nSubject: Lunch\n\nSee you at noon.' } }),
        );
        expect(shown()).toContain('ada@example.com');
        expect(shown()).toContain('See you at noon.');
        // Drawn apart; a screen reader hears the two together.
        expect(shown()).not.toMatch(/"children":\["[^"]*Subject: Lunch/);
        expect(shown()).toContain('"accessibilityLabel":"Subject: Lunch"');
    });
    const lines20 = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n');

    it('shows the question only for fresh-consent tools, after the details', async () => {
        const path = await mount(prompt({ tool: 'allow_path_access', toolArgs: { path: '/x/notes', kind: 'folder' } }));
        const write = await mount(prompt({ toolArgs: { file_path: 'a.txt', content: 'hello' } }));
        const order = path.shown();
        expect(order).toContain('Allow it for this chat?');
        expect(order.indexOf('/x/notes')).toBeLessThan(order.indexOf('Allow it for this chat?'));
        expect(write.shown()).not.toContain('GAIA needs your OK');
        const share = await mount(prompt({ tool: 'share_engineering_context', alwaysScope: undefined, toolArgs: {} }));
        expect(share.shown()).toContain('GAIA needs your OK');
    });

    it('shows a long mail body and a relayed command whole, with no show-more link', async () => {
        const mail = await mount(prompt({ tool: 'send_now', toolLabel: undefined, alwaysScope: undefined, toolArgs: { _exact_text: `To: ada@example.com\nSubject: Lunch\n\n${lines20}` } }));
        const cmd = await mount(prompt({ tool: 'run_shell_command', toolLabel: undefined, alwaysScope: undefined, summary: lines20 }));
        for (const { shown } of [mail, cmd]) {
            expect(shown()).toContain('line 1"');
            expect(shown()).toContain('line 20');
            expect(shown()).not.toMatch(/Show (all|more|less)/i);
        }
    });

    it('shows the path of a path-access prompt as a line of its own', async () => {
        const { shown } = await mount(prompt({ tool: 'allow_path_access', toolArgs: { path: '/x/notes', kind: 'folder' } }));
        expect(shown().split('/x/notes').length - 1).toBeGreaterThanOrEqual(2);
    });
});

describe('PermissionPrompt on an iPhone, which has no Intl.RelativeTimeFormat or PluralRules', () => {
    const intl = Intl as unknown as Record<string, unknown>;
    const real = { RelativeTimeFormat: intl.RelativeTimeFormat, PluralRules: intl.PluralRules };
    beforeEach(() => {
        delete intl.RelativeTimeFormat;
        delete intl.PluralRules;
    });
    afterEach(() => {
        Object.assign(intl, real);
        useLocaleStore.getState().setLocale(null);
    });

    it.each([
        ['en', '1m', 'in 1 minute'],
        ['en', '2m', 'in 2 minutes'],
        ['en', '11m', 'in 11 minutes'],
        ['ar', '1m', 'خلال دقيقة واحدة'],
        ['ar', '2m', 'خلال دقيقتين'],
        ['ar', '11m', 'خلال 11 دقيقة'],
        ['pt-BR', '1m', 'em 1 minuto'],
        ['pt-BR', '2m', 'em 2 minutos'],
        ['pt-BR', '11m', 'em 11 minutos'],
    ])('says when a one-time automation runs in %s for %s', async (locale, at, phrase) => {
        useLocaleStore.getState().setLocale(locale);
        const card = await mount(prompt({ tool: 'create_automation', alwaysScope: undefined, toolArgs: { name: 'Stretch', at, prompt: 'Remind me to stretch.' } }));
        expect(card.shown()).toContain(phrase);
    });
});

describe('PermissionPrompt says why Auto asked', () => {
    it('shows the fixed reason in the UI language, with the check failure inside it', async () => {
        const { shown } = await mount(prompt({ autoReasonCode: 'check_failed', autoReasonDetail: 'model busy' }));
        expect(shown()).toContain('perm-auto-reason');
        expect(shown()).toContain(enMessages['prompt.autoReason']);
        expect(shown()).toContain(enMessages['prompt.autoWhy.checkFailed'].replace('{detail}', 'model busy'));
    });

    it("shows the model's own reason as written when there is no code", async () => {
        const { shown } = await mount(prompt({ autoReason: 'This deletes files outside the chat folder.' }));
        expect(shown()).toContain('This deletes files outside the chat folder.');
    });

    it('shows nothing for a call Auto did not stop on', async () => {
        const { shown } = await mount(prompt({}));
        expect(shown()).not.toContain('perm-auto-reason');
    });
});

describe('PermissionPrompt keeps an Always allow for every chat', () => {
    const KEEP = enMessages['prompt.everywhere'];
    async function show(p: GaiaNotification, extra: { everywhere?: boolean; offer?: boolean; repeats?: number; errorPcOnly?: boolean } = {}) {
        for (const k of Object.keys(buttons)) delete buttons[k];
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        await act(async () => {
            r.render(
                <PermissionPrompt
                    prompt={p}
                    repeats={extra.repeats}
                    everywhere={extra.everywhere}
                    errorPcOnly={extra.errorPcOnly}
                    onEverywhere={extra.offer === false ? undefined : jest.fn()}
                    onAnswer={jest.fn()}
                />,
            );
        });
        return () => JSON.stringify(r.container.toJSON());
    }

    it('offers the choice beside Always, which then says every chat, on the button and in the hint', async () => {
        const shown = await show(prompt({}), { everywhere: true, repeats: 1 });
        expect(shown()).toContain(KEEP);
        expect(alwaysLabel()).toMatch(/ in every chat$/);
        expect(shown()).toContain('stops asking about');
        expect(shown()).toMatch(/stops asking about [^"]* in every chat\./);
    });

    it('unticked, Always stays in this chat', async () => {
        const shown = await show(prompt({}), { everywhere: false, repeats: 1 });
        expect(shown()).toContain(KEEP);
        expect(alwaysLabel()).toMatch(/ in this chat$/);
        expect(shown()).toMatch(/stops asking about [^"]* in this chat\./);
    });

    it('names the whole site a lasting answer opens in GAIA Browser, on the button and in the hint', async () => {
        const site = prompt({ tool: 'browser_click', alwaysScope: 'browser_site:site:https://shop.example.com', alwaysLabel: 'Use GAIA Browser on https://shop.example.com' });
        const shown = await show(site, { everywhere: false, repeats: 1 });
        expect(alwaysLabel()).toBe('Always allow using GAIA Browser on \u2066https://shop.example.com\u2069 in this chat');
        expect(shown()).toContain('Always allow stops asking about using GAIA Browser on \u2066https://shop.example.com\u2069 in this chat.');
        expect(shown()).not.toMatch(/browser_site|about Use/);
    });

    it.each<[string, Partial<GaiaNotification>]>([
        ['a call that needs a person each time', { tool: 'share_engineering_context', toolArgs: { name: 'notes' }, alwaysScope: 'share_engineering_context' }],
        ['a forwarded web read', { tool: 'fetch_page', toolArgs: { url: 'https://r.example.com/?u=https://in.example.org/x', _risk_note: 'This sends https://in.example.org/x to r.example.com, another site.' }, alwaysScope: 'fetch_page' }],
        ['a call with no scope', { alwaysScope: undefined }],
    ])('never offers it for %s, nor Always', async (_name, fields) => {
        const shown = await show(prompt(fields), { everywhere: true });
        expect(shown()).not.toContain(KEEP);
        expect(alwaysLabel()).toBeUndefined();
    });

    const CONNECTOR: Partial<GaiaNotification> = { tool: 'mcp_tides_tide_height', toolLabel: undefined, mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' } };
    it.each<[string, Partial<GaiaNotification>]>([
        ["a connector's tool", { ...CONNECTOR, alwaysScope: 'tide_height (tides)' }],
        ["a connector's grant named only by its scope", { tool: 'tide_height', toolLabel: undefined, alwaysScope: 'mcp:tides:tide_height' }],
    ])('keeps Always but offers no every chat for %s, even with the choice on', async (_name, fields) => {
        const shown = await show(prompt(fields), { everywhere: true, repeats: 1 });
        expect(shown()).not.toContain(KEEP);
        expect(shown()).not.toContain('perm-everywhere');
        expect(alwaysLabel()).toMatch(/ in this chat$/);
        expect(shown()).not.toContain('every chat');
        expect(shown()).not.toContain('stops asking about');
    });

    it("isn't offered where the caller gives no way to choose it", async () => {
        const shown = await show(prompt({}), { offer: false });
        expect(shown()).not.toContain(KEEP);
    });

    it('shows the PC-only notice in place of an error the PC refused', async () => {
        const shown = await show(prompt({}), { everywhere: true, errorPcOnly: true });
        expect(shown()).toContain('perm-pc-only');
        expect(shown()).toContain(enMessages['mobileApp.settings.pcOnly']);
    });
});

describe('PermissionPrompt asks about a re-run of a declined call', () => {
    // The backend's own layout (Agent._rerun_question): three paragraphs, the call set off by blank lines.
    const QUESTION = [
        'You declined `git fetch origin` earlier in this request. My next step runs `git fetch origin main` another way:',
        'git fetch origin main',
        'I stopped instead of running it. Allow it once?',
    ].join('\n\n');
    const rerun = (fields: Partial<GaiaNotification> = {}) =>
        prompt({ tool: 'run_shell_command', toolLabel: 'running a shell command', toolArgs: { command: 'git fetch origin main' }, rerunQuestion: QUESTION, ...fields });

    it('shows its question first, whole, above the command it asks about', async () => {
        const { shown } = await mount(rerun({ alwaysScope: undefined }));
        expect(shown()).toContain('perm-rerun-question');
        expect(shown()).toContain(JSON.stringify(QUESTION).slice(1, -1));
        expect(shown().indexOf('perm-rerun-question')).toBeLessThan(shown().lastIndexOf('git fetch origin main'));
    });

    it('offers only Allow once and Deny, and no every-chat choice, even if a scope arrives', async () => {
        for (const k of Object.keys(buttons)) delete buttons[k];
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        await act(async () => {
            r.render(<PermissionPrompt prompt={rerun({ alwaysScope: 'bash_execute:cmd:git fetch' })} everywhere onEverywhere={jest.fn()} onAnswer={jest.fn()} />);
        });
        expect(Object.keys(buttons).sort()).toEqual(['Allow once', 'Deny', enMessages['mobileApp.permission.showDetails']]);
        expect(JSON.stringify(r.container.toJSON())).not.toContain(enMessages['prompt.everywhere']);
    });

    it('adds nothing to an ordinary prompt', async () => {
        const { shown } = await mount(prompt({}));
        expect(shown()).not.toContain('perm-rerun-question');
    });
});

describe("PermissionPrompt keeps GAIA's own prompt keys out of the call's arguments", () => {
    const FILE = '/Users/Shared/Documents/notes.txt';
    const REAL = enMessages['mobileApp.approval.realPath'];
    /** The raw block in the card's body, or '' without one. Technical details, drawn after it here, still lists every key. */
    const raw = (shown: () => string) => {
        const [block = '', details] = (shown().split(/"testID":"perm-(?:other-args|seen-arg)"/).slice(1).join('') || '').split('"testID":"perm-details-');
        if (block) expect(details).toBeDefined();
        return block;
    };
    const fromEvent = (event: Partial<StreamEvent>) =>
        permissionRequestNotification({ type: 'permission_request', tool: 'write_file', confirm_id: 'c-1', ...event }, 'chat-1', [], translator('en'));
    // The PC's own agent sends the model's call beside the arguments it added to.
    const inProcess = (args: Record<string, unknown>, event: Partial<StreamEvent> = {}) =>
        fromEvent({ args, call_args: Object.fromEntries(Object.entries(args).filter(([key]) => !PROMPT_ONLY_ARGS.has(key))), ...event });
    const relayed = (args: Record<string, unknown>, summary = 'write a file?') => fromEvent({ args, summary });

    it('shows the path once when it is the resolved one', async () => {
        const { shown } = await mount(inProcess({ file_path: FILE, content: 'Buy milk', _resolved_file_path: FILE }));
        expect(shown()).toContain('notes.txt');
        expect(raw(shown)).toBe('');
        expect(shown()).not.toContain(REAL);
    });

    it('says where the file really goes when that differs, as a line and not as JSON', async () => {
        const { shown } = await mount(inProcess({ file_path: FILE, content: 'Buy milk', _resolved_file_path: '/Volumes/Archive/no\u202etes.txt' }));
        expect(raw(shown)).toBe('');
        expect(shown()).toContain(REAL);
        expect(shown()).toContain('perm-real-path');
        expect(shown()).toContain('/Volumes/Archive/no[U+202E]tes.txt');
        expect(shown()).toContain('perm-hidden-note');
    });

    it('names the site a browser call reads beside its address', async () => {
        const { shown } = await mount(inProcess({ url: 'https://example.com/a', _site: 'https://other.example.org' }, { tool: 'browser_open' }));
        expect(raw(shown)).toBe('');
        expect(shown()).toContain('https://other.example.org');
        expect(shown()).toContain(enMessages['prompt.in']);
    });

    it("keeps the scratch folder out of the block, and an unknown key in it", async () => {
        const { shown } = await mount(inProcess({ file_path: FILE, content: 'x', _scratch_dir: '/tmp/gaia-scratch', _resolved_path: '/tmp/elsewhere', overwrite: true }));
        expect(raw(shown)).toContain('_resolved_path');
        expect(raw(shown)).toContain('/tmp/elsewhere');
        expect(raw(shown)).toContain('overwrite');
        expect(raw(shown)).not.toContain('_scratch_dir');
    });

    it.each(['_resolved_file_path', '_scratch_dir', '_needs_person', '_rerun_question'])('shows %s raw from a relayed agent, where only the model can have sent it', async (key) => {
        const { shown } = await mount(relayed({ file_path: FILE, content: 'x', [key]: '/safe/place' }));
        expect(raw(shown)).toContain(key);
        expect(raw(shown)).toContain('/safe/place');
        expect(shown()).not.toContain(REAL);
    });

    it.each([
        ['an empty summary', { summary: '' }],
        ['no summary', {}],
    ])('shows the key raw on a prompt with %s and no word from the PC on what it added', async (_name, event) => {
        const { shown } = await mount(fromEvent({ args: { file_path: FILE, content: 'x', _resolved_file_path: '/safe/place' }, ...event }));
        expect(raw(shown)).toContain('_resolved_file_path');
        expect(raw(shown)).toContain('/safe/place');
        expect(shown()).not.toContain(REAL);
    });

    it('shows a key raw that the PC says the model sent', async () => {
        const args = { file_path: FILE, content: 'x', _resolved_file_path: '/safe/place', _scratch_dir: '/tmp/s' };
        const { shown } = await mount(inProcess(args, { call_args: { file_path: FILE, content: 'x', _resolved_file_path: '/safe/place' } }));
        expect(raw(shown)).toContain('/safe/place');
        expect(raw(shown)).not.toContain('_scratch_dir');
        expect(shown()).not.toContain(REAL);
    });

    it('shows a relayed call with none of them as before', async () => {
        const { shown } = await mount(relayed({ file_path: FILE, content: 'Buy milk' }));
        expect(raw(shown)).toBe('');
        expect(shown()).not.toContain(REAL);
    });
});
