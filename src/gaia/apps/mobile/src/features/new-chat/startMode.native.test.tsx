// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Platform, View } from 'react-native';
import { create } from 'zustand';

import type { AllPermissions, DefaultPermissionMode, PermissionMode, Session } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { permissionsKeys } from '@/data';
import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { setNewChatChoices, useNewChatSwitches } from '@/features/composer/newChatChoices';
import { GateReachProvider } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { AUTO_SEND_MS } from '@/features/voice/dictation';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { ENDPOINT_FLOOR_MS } from '@/features/voice/voiceLoop';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useLocaleStore } from '@/state/locale';
import { useResearchStore } from '@/state/research';
import { readUnsent, writeUnsent } from '@/state/unsentMessages';
import { advance, CHAT, fakePc, mountChat, quit, READY, STARTING, type } from '@/test-support/unsentChat';

import { NewChatScreen } from './NewChatScreen';
import { MODE_SEEN_MS } from './usePageSwitches';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));
jest.mock('@/features/voice/useMicAccess', () => ({ useMicAccess: () => ({ ask: async () => 'granted', element: null }) }));
let speech: FakeSpeech;

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const POLLED_MS = 31_000;
const DRAFT_KEY = 'gaia:draft:new-chat:pc-a';
/** Long enough for an answer to be drawn, and well inside the time a new mode takes to count. */
const DRAWN_MS = 100;
const LABELS = { ask: 'perm.askLower', auto: 'perm.autoLower', workspace: 'perm.workspaceLower', full_access: 'perm.fullLower' } as const;
const saysIn = (code: string, mode: PermissionMode) => translator(code)('perm.chipAria', { mode: translator(code).bare(LABELS[mode]) });
const says = (mode: PermissionMode) => saysIn('en', mode);
const opts = { includeHiddenElements: true };
const chip = () => screen.getByTestId('permission-chip', opts).props.accessibilityLabel;
const box = () => screen.getByTestId('composer-input').props.value;
const connect = (id: string | null) => act(async () => useConnectionStore.setState({ connection: id ? { baseUrl: `https://${id}.local:4243`, pcId: id } : null }));
const pick = async (mode: PermissionMode) => {
    await fireEvent.press(screen.getByTestId('permission-chip', opts));
    await advance(1_000);
    await fireEvent.press(screen.getByTestId(`permission-${mode}`, opts));
    if (mode === 'full_access') await fireEvent.press(screen.getByText(t('env.turnOn'), opts));
    await advance(1_000);
};
const sendAgain = async (text: string) => {
    await fireEvent.press(screen.getByLabelText(t('queue.sendAgainAria', { text })));
    await advance(5_000);
};

function gate<T = void>() {
    let open!: (value: T) => void;
    const wait = new Promise<T>((done) => (open = done));
    return { wait, open };
}

type Page = 'start' | 'new' | 'both' | 'settings';
const usePage = create<{ page: Page }>(() => ({ page: 'start' }));
const go = async (page: Page) => {
    await act(async () => usePage.setState({ page }));
    await advance(1_000);
};

function App() {
    const page = usePage((s) => s.page);
    const pages = page === 'both' ? ['start', 'new'] : page === 'settings' ? [] : [page];
    return (
        <GateReachProvider value={null}>
            <PcReachHost />
            <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                {pages.map((id) => (
                    <View key={id} testID={id}>
                        <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} />
                    </View>
                ))}
            </SpeechOverride.Provider>
        </GateReachProvider>
    );
}

interface Setting {
    setting: unknown;
    own?: DefaultPermissionMode;
}

/** `setting` is what the phone reads ("New chats start in"); `own` the mode the PC really gives a chat it makes. */
function pcWith({ setting, own }: Setting) {
    const modes: Record<string, PermissionMode> = {};
    const order: string[] = [];
    const pc = Object.assign(fakePc(), {
        setting,
        own: own ?? ((typeof setting === 'string' ? setting : 'ask') as DefaultPermissionMode),
        order,
        /** Holds the next chat being made. */
        making: null as Promise<void> | null,
        refuseMode: null as Error | null,
        made: 0,
    });
    pc.client.listAllPermissions = async () => {
        const now = pc.setting;
        if (now instanceof Error) throw now;
        if (now instanceof Promise) return now as Promise<AllPermissions>;
        if (now === null) return null as unknown as AllPermissions;
        return { ...(now !== undefined && { default_mode: now }), sessions: [] } as unknown as AllPermissions;
    };
    pc.client.createSession = async (request) => {
        order.push('create');
        const id = pc.made++ === 0 ? CHAT : `chat-${pc.made}`;
        modes[id] = pc.own;
        if (pc.making) await pc.making;
        return { id, title: 'A chat', document_ids: [], private: request?.private } as unknown as Session;
    };
    pc.client.getPermissions = async (id) => ({ session_id: id, mode: modes[id] ?? 'ask', grants: [] });
    pc.client.setPermissionMode = async (id, mode) => {
        order.push(`mode:${mode}`);
        if (pc.refuseMode) throw pc.refuseMode;
        modes[id] = mode;
        return { session_id: id, mode, grants: [] };
    };
    const send = pc.client.sendMessage;
    pc.client.sendMessage = (id, text, ...rest) => {
        order.push(`send:${text}:${modes[id]}`);
        return send(id, text, ...rest);
    };
    return pc;
}

/** `others`: PCs with clients of their own, by id. */
async function start(setting: Setting, others: Record<string, ReturnType<typeof pcWith>> = {}) {
    const pc = pcWith(setting);
    const clients = Object.fromEntries(Object.entries(others).map(([id, other]) => [id, other.client]));
    const { order } = pc;
    let mounted!: Awaited<ReturnType<typeof mountChat>>;
    const show = async () => {
        mounted = await mountChat(pc.client, <App />, clients);
        await advance(2_000);
    };
    await show();
    /** The setting changes on the PC, and the phone reads it again. */
    const change = async (next: unknown) => {
        pc.setting = next;
        if (typeof next === 'string') pc.own = next as DefaultPermissionMode;
        await act(async () => void mounted.queryClient.invalidateQueries({ queryKey: permissionsKeys.overview }));
        await advance(DRAWN_MS);
    };
    return { pc, order, show, change };
}

const answer = (mode: DefaultPermissionMode) => ({ default_mode: mode, sessions: [] }) as AllPermissions;

describeNative('the mode a new chat starts in', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        usePage.setState({ page: 'start' });
        speech = new FakeSpeech();
        await connect('pc-a');
    });
    afterEach(async () => {
        await quit();
        setNewChatChoices();
        useLocaleStore.setState({ locale: null });
        useResearchStore.setState({ research: {} });
        jest.useRealTimers();
    });

    describe("is the PC's setting", () => {
        it.each(['ask', 'auto'] as const)('%s, shown before anything is sent, and the chat runs in it', async (mode) => {
            const { order } = await start({ setting: mode });
            expect(chip()).toBe(says(mode));
            expect(screen.queryByTestId('permission-confirm', opts)).toBeNull();
            expect(order).toEqual([]);
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', `send:First:${mode}`]);
        });

        it('and is set on the chat before the message when the PC gave it another', async () => {
            const { order } = await start({ setting: 'auto', own: 'full_access' });
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:auto', 'send:First:auto']);
        });

        it('read in Arabic with its own names', async () => {
            useLocaleStore.setState({ locale: 'ar' });
            await start({ setting: 'auto' });
            // A button's name leaves out the direction marks the text carries.
            expect(chip()).toBe(saysIn('ar', 'auto').replace(/[\u2066-\u2069]/g, ''));
            expect(chip()).toContain(translator('ar').bare('perm.autoLower'));
            expect(chip()).not.toBe(says('auto'));
        });
    });

    describe('is Ask when the setting', () => {
        it.each([
            ['failed to load', new GaiaApiError(500, 'permissions table is locked')],
            ['is missing on an older PC', undefined],
            ['comes as an empty answer', null],
            ['is a mode no chat starts in', 'workspace'],
            ['is unknown', 'yolo'],
            ['is not text', { mode: 'auto' }],
            ['names a property every object has', 'constructor'],
            ['has not arrived', new Promise(() => undefined)],
        ])('%s, whatever the PC gives the chat', async (_name, setting) => {
            const { order } = await start({ setting, own: 'full_access' });
            expect(chip()).toBe(says('ask'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('can no longer be read', async () => {
            const { pc, order, change } = await start({ setting: 'auto' });
            await change(new GaiaApiError(500, 'permissions table is locked'));
            expect(chip()).toBe(says('ask'));
            expect(pc.own).toBe('auto');
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });
    });

    describe('is Ask when the setting is Full access', () => {
        it('from the first time it is drawn', async () => {
            const read = gate<AllPermissions>();
            const { order } = await start({ setting: read.wait, own: 'full_access' });
            expect(chip()).toBe(says('ask'));
            await act(async () => read.open(answer('full_access')));
            for (const ms of [0, DRAWN_MS, MODE_SEEN_MS]) {
                await advance(ms);
                expect(chip()).toBe(says('ask'));
            }
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('at once, when the setting changes to it with the page open', async () => {
            const { order, change } = await start({ setting: 'auto' });
            await change('full_access');
            expect(chip()).toBe(says('ask'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('until the setting changes to Auto', async () => {
            const { order, change } = await start({ setting: 'full_access' });
            expect(chip()).toBe(says('ask'));
            await change('auto');
            expect(chip()).toBe(says('auto'));
            await advance(MODE_SEEN_MS);
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'send:First:auto']);
        });

        it('unless Full access is picked for that chat, which then runs in it', async () => {
            const { order } = await start({ setting: 'full_access' });
            await pick('full_access');
            expect(chip()).toBe(says('full_access'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'send:First:full_access']);
            await go('new');
            expect(chip()).toBe(says('ask'));
        });
    });

    describe('is the one shown when Send was pressed', () => {
        it('when the setting arrives while the chat is being made', async () => {
            const read = gate<AllPermissions>();
            const { pc, order } = await start({ setting: read.wait, own: 'full_access' });
            const making = gate();
            pc.making = making.wait;
            await type('First');
            await act(async () => read.open(answer('auto')));
            await advance(100);
            expect(chip()).toBe(says('ask'));
            await act(async () => making.open());
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it.each([
            ['auto', 'full_access'],
            ['auto', 'ask'],
            ['ask', 'auto'],
        ] as const)('when the setting goes from %s to %s while the chat is being made', async (shown, next) => {
            const { pc, order, change } = await start({ setting: shown });
            const making = gate();
            pc.making = making.wait;
            await type('First');
            await change(next);
            await act(async () => making.open());
            await advance(2_000);
            expect(order).toEqual(['create', `send:First:${shown}`]);
        });

        it('and the next chat follows the setting again', async () => {
            const { order, change } = await start({ setting: 'auto' });
            await type('First');
            await advance(2_000);
            await change('ask');
            await go('new');
            expect(chip()).toBe(says('ask'));
            await type('Second');
            await advance(2_000);
            expect(order).toEqual(['create', 'send:First:auto', 'create', 'send:Second:ask']);
        });
    });

    describe('while the chip is still changing', () => {
        it.each(['ask', 'full_access'] as const)('from %s to auto, is Ask, and the chip goes back to it', async (before) => {
            const { pc, order, change } = await start({ setting: before });
            await change('auto');
            expect(chip()).toBe(says('auto'));
            const making = gate();
            pc.making = making.wait;
            await type('First');
            expect(chip()).toBe(says('ask'));
            await advance(2_000);
            expect(chip()).toBe(says('ask'));
            await act(async () => making.open());
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('from auto to ask, is the new one at once', async () => {
            const { order, change } = await start({ setting: 'auto' });
            await change('ask');
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'send:First:ask']);
        });

        it('on its first read, is Ask', async () => {
            const read = gate<AllPermissions>();
            const { order } = await start({ setting: read.wait, own: 'full_access' });
            await act(async () => read.open(answer('auto')));
            await advance(DRAWN_MS);
            expect(chip()).toBe(says('auto'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it.each([
            ['not yet', -50, ['create', 'mode:ask', 'send:First:ask']],
            ['then', 50, ['create', 'send:First:auto']],
        ] as const)('is %s the new one just beside the moment it counts', async (_name, off, sent) => {
            const { order, change } = await start({ setting: 'ask' });
            await change('auto');
            await advance(MODE_SEEN_MS - DRAWN_MS + off);
            await type('First');
            await advance(2_000);
            expect(order).toEqual(sent);
        });

        it('a second time, is still the last one really read', async () => {
            const { order, change } = await start({ setting: 'ask' });
            await change('auto');
            await advance(MODE_SEEN_MS - 3 * DRAWN_MS);
            await change('ask');
            await change('auto');
            await advance(2 * DRAWN_MS);
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('is one picked by hand in that time', async () => {
            const { order, change } = await start({ setting: 'ask' });
            await fireEvent.changeText(screen.getByTestId('composer-input'), 'First');
            await fireEvent.press(screen.getByTestId('permission-chip', opts));
            await advance(1_000);
            await change('auto');
            await fireEvent.press(screen.getByTestId('permission-auto', opts));
            await fireEvent.press(screen.getByTestId('composer-send', opts));
            await advance(2_000);
            expect(order).toEqual(['create', 'send:First:auto']);
        });
    });

    describe('of a dictated message that sends itself', () => {
        /** Up to the start of the countdown. */
        const dictate = async () => {
            await fireEvent.press(screen.getByTestId('composer-dictate'));
            await advance(DRAWN_MS);
            await act(async () => speech.emitPartial('buy milk now'));
            await advance(ENDPOINT_FLOOR_MS);
            expect(screen.getByTestId('dictation-sending-soon')).toBeTruthy();
        };

        it('is the one shown when its countdown began, though the setting loosens long before its end', async () => {
            const { order, change } = await start({ setting: 'ask' });
            await dictate();
            await change('auto');
            await advance(AUTO_SEND_MS - 2 * DRAWN_MS);
            expect(chip()).toBe(says('auto'));
            expect(order).toEqual([]);
            await advance(3_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:buy milk now:ask']);
        });

        it('is the new one when the setting tightens', async () => {
            const { order, change } = await start({ setting: 'auto' });
            await dictate();
            await change('ask');
            await advance(AUTO_SEND_MS + 2_000);
            expect(order).toEqual(['create', 'send:buy milk now:ask']);
        });

        it('is one picked by hand during it', async () => {
            const { order } = await start({ setting: 'ask' });
            await dictate();
            await fireEvent.press(screen.getByTestId('permission-chip', opts));
            await advance(3 * DRAWN_MS);
            await fireEvent.press(screen.getByTestId('permission-auto', opts));
            expect(order).toEqual([]);
            await advance(AUTO_SEND_MS + 2_000);
            expect(order).toEqual(['create', 'mode:auto', 'send:buy milk now:auto']);
        });

        it('follows the setting again once the countdown is stopped', async () => {
            const { order, change } = await start({ setting: 'ask' });
            await dictate();
            await change('auto');
            await act(async () => speech.emitPartial('buy milk now and'));
            await advance(MODE_SEEN_MS + DRAWN_MS);
            await fireEvent.press(screen.getByTestId('composer-dictate'));
            await advance(1_000);
            await fireEvent.press(screen.getByTestId('composer-send'));
            await advance(2_000);
            expect(order).toEqual(['create', 'send:buy milk now and:auto']);
        });
    });

    describe('cannot be kept, so the message stays in the box and the page says so', () => {
        const refusal = () => screen.queryByText(t('mobileApp.newChat.modeChanged'));
        /** A `/name` message with Research on waits for the PC's skills before it goes. */
        const sendAfterSkills = async (pc: ReturnType<typeof pcWith>) => {
            const skills = gate<Awaited<ReturnType<typeof pc.client.listSkills>>>();
            pc.client.listSkills = () => skills.wait;
            await act(async () => useResearchStore.getState().setResearch(null, true));
            await type('/summarize it');
            return async () => {
                await act(async () => skills.open({ skills: [] } as unknown as Awaited<ReturnType<typeof pc.client.listSkills>>));
                await advance(1_000);
            };
        };
        const othersWait = () =>
            act(async () => {
                useNewChatSwitches.setState({ private: false, internet: true, mode: 'full_access' });
                useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: [{ id: 1, text: 'Theirs', state: 'failed' }] } });
            });

        it('when other messages came to wait in a looser mode', async () => {
            const { pc, order } = await start({ setting: 'ask' });
            const go = await sendAfterSkills(pc);
            await othersWait();
            expect(refusal()).toBeNull();
            await go();
            expect(refusal()).toBeTruthy();
            expect(box()).toBe('/summarize it');
            expect(chip()).toBe(says('full_access'));
            expect(order).toEqual([]);
            await fireEvent.changeText(screen.getByTestId('composer-input'), 'Something else');
            await advance(1_000);
            expect(refusal()).toBeNull();
        });

        it('when the waiting messages it would join have only just appeared', async () => {
            const { order } = await start({ setting: 'ask' });
            await othersWait();
            await advance(DRAWN_MS);
            await type('First');
            expect(refusal()).toBeTruthy();
            expect(box()).toBe('First');
            await advance(1_000);
            expect(order).toEqual([]);
            await fireEvent.press(screen.getByTestId('composer-send'));
            await advance(2_000);
            expect(refusal()).toBeNull();
            expect(order[0]).toBe('create');
            expect(order.at(-1)).toBe('send:First:full_access');
        });

        it('when another PC was picked, as the skills asked for were the last one\'s', async () => {
            const { pc, order } = await start({ setting: 'ask' });
            const go = await sendAfterSkills(pc);
            await connect('pc-b');
            await go();
            expect(refusal() ?? screen.queryByTestId('composer-research-skills')).toBeTruthy();
            expect(box()).toBe('/summarize it');
            expect(order).toEqual([]);
        });
    });

    describe('comes back with text kept over a restart', () => {
        const again = async (made: Awaited<ReturnType<typeof start>>) => {
            await advance(1_000);
            await quit();
            setNewChatChoices();
            made.pc.making = null;
            made.order.length = 0;
            await made.show();
        };

        it.each([
            ['a mode picked by hand', 'auto', 'ask', 'auto'],
            ["the PC's mode then", 'ask', null, 'auto'],
        ] as const)('whose chat was still being made, in %s', async (_name, setting, picked, later) => {
            const made = await start({ setting });
            if (picked) await pick(picked);
            made.pc.making = new Promise(() => undefined);
            await type('First');
            made.pc.setting = made.pc.own = later;
            await again(made);
            expect(box()).toBe('First');
            expect(chip()).toBe(says('ask'));
            await fireEvent.press(screen.getByTestId('composer-send'));
            await advance(2_000);
            expect(made.order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('whose chat was still being made, in its own mode beside messages the other page put in line', async () => {
            const { pc } = await start({ setting: 'ask' });
            pc.making = new Promise(() => undefined);
            await type('First');
            await act(async () => {
                useNewChatSwitches.setState({ mode: 'full_access' });
                useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: [{ id: 1, text: 'Theirs', state: 'queued' }] } });
            });
            await advance(1_000);
            expect(chip()).toBe(says('full_access'));
            expect(JSON.parse((await AsyncStorage.getItem(DRAFT_KEY)) ?? 'null')).toEqual({ text: 'First', mode: 'ask' });
        });

        it.each([
            ['auto', 'ask', 'ask'],
            ['ask', 'full_access', 'ask'],
            ['full_access', 'auto', 'auto'],
            ['workspace', 'auto', 'ask'],
        ] as const)('in %s that meets a text returned in %s, in %s', async (draft, returned, mode) => {
            await AsyncStorage.setItem(DRAFT_KEY, JSON.stringify({ text: 'First', mode: draft }));
            writeUnsent('pc-a', { undecided: {}, held: {}, box: 'Second', boxMode: returned });
            const saves = jest.mocked(AsyncStorage.setItem).mock.calls;
            const before = saves.length;
            await start({ setting: 'auto' });
            const saved = saves.slice(before).filter(([key, value]) => key === DRAFT_KEY && value.includes('Second')).map(([, value]) => JSON.parse(value).mode);
            expect(box()).toContain('First');
            expect(box()).toContain('Second');
            expect(chip()).toBe(says(mode));
            expect(new Set(saved)).toEqual(new Set([mode]));
        });

        it.each([
            ['in the mode picked for it', 'auto', 'ask', 'ask'],
            ['in Full access when that was picked for it', 'full_access', 'full_access', 'full_access'],
            ["in the PC's mode when none was picked", 'auto', null, 'auto'],
            ["in Ask when none was picked and the PC's is Full access", 'full_access', null, 'ask'],
        ] as const)('that was only typed, %s', async (_name, setting, picked, mode) => {
            const made = await start({ setting });
            if (picked) await pick(picked);
            await fireEvent.changeText(screen.getByTestId('composer-input'), 'First');
            await again(made);
            expect(box()).toBe('First');
            expect(chip()).toBe(says(mode));
        });

        it.each([
            ['the bare text an older app saved', 'Old text', 'Old text', 'auto'],
            ['bare text that reads as JSON', '{"text":"x"}', '{"text":"x"}', 'auto'],
            ['a mode this app does not know', JSON.stringify({ text: 'First', mode: 'yolo' }), 'First', 'ask'],
        ] as const)('from %s', async (_name, saved, text, mode) => {
            await AsyncStorage.setItem(DRAFT_KEY, saved);
            await start({ setting: 'auto' });
            expect(box()).toBe(text);
            expect(chip()).toBe(says(mode));
        });

        it.each([
            ['its mode', { boxMode: 'auto' }, 'ask', 'auto'],
            ['none, as an older app saved it', {}, 'auto', 'ask'],
        ] as const)('that was on its way back to the box with %s', async (_name, extra, setting, mode) => {
            writeUnsent('pc-a', { undecided: {}, held: {}, box: 'First', ...extra });
            await start({ setting });
            expect(box()).toBe('First');
            expect(chip()).toBe(says(mode));
        });
    });

    describe('picked by hand, wins', () => {
        it('over a setting that loads later', async () => {
            const read = gate<AllPermissions>();
            const { order } = await start({ setting: read.wait, own: 'full_access' });
            await pick('auto');
            await act(async () => read.open(answer('full_access')));
            await advance(100);
            expect(chip()).toBe(says('auto'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:auto', 'send:First:auto']);
        });

        it.each([
            ['ask', 'ask', 'auto'],
            ['auto', 'auto', 'ask'],
            ['auto', 'auto', 'full_access'],
            ['workspace', 'ask', 'full_access'],
            ['full_access', 'auto', 'ask'],
        ] as const)('%s, when the setting goes from %s to %s', async (mode, before, after) => {
            const { order, change } = await start({ setting: before });
            await pick(mode);
            await change(after);
            expect(chip()).toBe(says(mode));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', `mode:${mode}`, `send:First:${mode}`]);
        });

        it('for that chat only', async () => {
            const { order } = await start({ setting: 'auto' });
            await pick('ask');
            await type('First');
            await advance(2_000);
            await go('new');
            expect(chip()).toBe(says('auto'));
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('with the menu still open when the setting arrives', async () => {
            const read = gate<AllPermissions>();
            await start({ setting: read.wait });
            await fireEvent.press(screen.getByTestId('permission-chip', opts));
            await advance(1_000);
            await act(async () => read.open(answer('auto')));
            await advance(100);
            expect(chip()).toBe(says('auto'));
            await fireEvent.press(screen.getByTestId('permission-ask', opts));
            await advance(1_000);
            expect(chip()).toBe(says('ask'));
        });
    });

    describe('stays with a message that waits', () => {
        const wait = async (setting: DefaultPermissionMode, how: 'starting' | 'away') => {
            const made = await start({ setting });
            if (how === 'starting') made.pc.status = STARTING;
            else made.pc.up = false;
            await advance(POLLED_MS);
            expect(chip()).toBe(says(setting));
            await type('First');
            await advance(1_000);
            expect(made.order).toEqual([]);
            expect(useNewChatSwitches.getState().mode).toBe(setting);
            return made;
        };

        it.each([
            ['GAIA starts', 'starting'],
            ['the PC is away', 'away'],
        ] as const)('while %s, though the setting changes', async (_name, how) => {
            const { pc, order, change } = await wait('auto', how);
            await change('full_access');
            expect(chip()).toBe(says('auto'));
            pc.up = true;
            pc.status = READY;
            await advance(POLLED_MS);
            expect(order).toEqual(['create', 'mode:auto', 'send:First:auto']);
        });

        it('taken back to the box', async () => {
            const { change } = await wait('auto', 'starting');
            await change('full_access');
            await fireEvent.press(screen.getByLabelText(t('queue.editAria', { text: 'First' })));
            await advance(1_000);
            expect(box()).toBe('First');
            expect(chip()).toBe(says('auto'));
        });

        it.each([
            ['as it was written', (c: object) => c, 'auto'],
            ['by an older app, without a mode', (c: object) => ({ ...c, mode: undefined }), 'ask'],
        ] as const)('and was saved %s, over a restart', async (_name, edit, mode) => {
            const { pc, order, show } = await wait('auto', 'starting');
            await quit();
            const saved = await readUnsent('pc-a');
            writeUnsent('pc-a', { ...saved, newChat: edit(saved.newChat as object) });
            setNewChatChoices();
            pc.setting = pc.own = 'full_access';
            pc.status = READY;
            await show();
            await advance(POLLED_MS);
            expect(chip()).toBe(says(mode));
            expect(order).toEqual([]);
            await sendAgain('First');
            expect(order).toEqual(['create', `mode:${mode}`, `send:First:${mode}`]);
        });

        it.each([
            ['no choices at all', undefined],
            ['a mode this app does not know', { private: false, internet: true, mode: 'yolo', documents: [], folder: null }],
        ])('back in the box in Ask when it was saved with %s', async (_name, newChat) => {
            const { pc, order, show } = await wait('auto', 'starting');
            await quit();
            writeUnsent('pc-a', { ...(await readUnsent('pc-a')), newChat });
            setNewChatChoices();
            pc.setting = 'auto';
            pc.own = 'full_access';
            pc.status = READY;
            await show();
            await advance(POLLED_MS);
            expect(box()).toBe('First');
            expect(chip()).toBe(says('ask'));
            await fireEvent.press(screen.getByTestId('composer-send'));
            await advance(5_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('on both start pages, and only until its chat is made', async () => {
            const { pc, change } = await wait('auto', 'starting');
            await go('both');
            await change('ask');
            const on = (id: string) => within(screen.getByTestId(id)).getByTestId('permission-chip', opts).props.accessibilityLabel;
            expect([on('start'), on('new')]).toEqual([says('auto'), says('auto')]);
            pc.status = READY;
            await advance(POLLED_MS);
            expect(on('new')).toBe(says('ask'));
        });
    });

    it("stays that of the waiting messages a chat was started beside, though they are removed while it is being made", async () => {
        const { pc, order } = await start({ setting: 'auto' });
        pc.client.setInternet = async (id, on) => {
            order.push(`internet:${on}`);
            return { session_id: id, folders: [], internet: on, commands: [], commands_ready: true } as unknown as Awaited<ReturnType<typeof pc.client.setInternet>>;
        };
        await pick('full_access');
        await go('both');
        const on = (id: string) => within(screen.getByTestId(id));
        const shownOn = (id: string) => on(id).getByTestId('permission-chip', opts).props.accessibilityLabel;
        await act(async () => {
            useNewChatSwitches.setState({ private: true, internet: false, mode: 'ask' });
            useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: [{ id: 1, text: 'Theirs', state: 'failed' }] } });
        });
        await advance(1_000);
        expect(shownOn('start')).toBe(says('ask'));
        const making = gate();
        pc.making = making.wait;
        await fireEvent.changeText(on('start').getByTestId('composer-input'), 'First');
        await fireEvent.press(on('start').getByTestId('composer-send'));
        await advance(10);
        await fireEvent.press(on('new').getByLabelText(t('queue.removeAria', { text: 'Theirs' })));
        await advance(100);
        expect(shownOn('start')).toBe(says('ask'));
        await act(async () => making.open());
        await advance(2_000);
        expect(order).toEqual(['create', 'mode:ask', 'internet:false', 'send:First:ask']);
        // Its own pick was never used.
        expect(shownOn('start')).toBe(says('full_access'));
    });

    it('is the one picked while a later message waited behind it, also once that message is removed on the other page', async () => {
        const { pc, order } = await start({ setting: 'auto' });
        const making = gate();
        pc.making = making.wait;
        await type('First');
        await type('Second');
        await pick('ask');
        await go('both');
        const on = (id: string) => within(screen.getByTestId(id));
        await fireEvent.press(on('new').getByLabelText(t('queue.removeAria', { text: 'Second' })));
        await advance(100);
        const shown = () => on('start').getByTestId('permission-chip', opts).props.accessibilityLabel;
        expect(shown()).toBe(says('ask'));
        await act(async () => making.open());
        await advance(2_000);
        expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        // The next chat follows the setting.
        expect(shown()).toBe(says('auto'));
    });

    describe('is never the last PC\'s', () => {
        it.each([
            ['the setting', null],
            ['a mode picked by hand', 'full_access'],
        ] as const)('%s', async (_name, picked) => {
            const { pc, order } = await start({ setting: 'auto' });
            if (picked) await pick(picked);
            expect(chip()).toBe(says(picked ?? 'auto'));
            const read = gate<AllPermissions>();
            pc.setting = read.wait;
            await connect('pc-b');
            expect(chip()).toBe(says('ask'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('when its answer comes after the switch', async () => {
            const old = gate<AllPermissions>();
            const { pc } = await start({ setting: old.wait });
            pc.setting = 'ask';
            await connect('pc-b');
            await act(async () => old.open(answer('auto')));
            await advance(1_000);
            expect(chip()).toBe(says('ask'));
        });

        it('after signing out and pairing another', async () => {
            const { pc } = await start({ setting: 'auto' });
            await connect(null);
            await advance(100);
            pc.setting = new Promise(() => undefined);
            await connect('pc-b');
            await advance(100);
            expect(chip()).toBe(says('ask'));
        });

        it("but the new PC's own, in Ask until the chip has shown it", async () => {
            const other = pcWith({ setting: 'auto' });
            const { order } = await start({ setting: 'auto' }, { 'pc-b': other });
            await connect('pc-b');
            await advance(DRAWN_MS);
            expect(chip()).toBe(says('auto'));
            await type('First');
            await advance(2_000);
            expect(order).toEqual([]);
            expect(other.order).toEqual(['create', 'mode:ask', 'send:First:ask']);
        });

        it('and a chat being made on one PC reaches neither once the other is picked', async () => {
            const other = pcWith({ setting: 'auto' });
            const { pc, order } = await start({ setting: 'ask', own: 'full_access' }, { 'pc-b': other });
            const making = gate();
            pc.making = making.wait;
            await type('First');
            await connect('pc-b');
            await advance(DRAWN_MS);
            await act(async () => making.open());
            await advance(2_000);
            expect(order).toEqual(['create']);
            expect(other.order).toEqual([]);
            expect(chip()).toBe(says('auto'));
        });

        it('and a chat being made at the switch gets no mode and no message', async () => {
            const { pc, order } = await start({ setting: 'auto', own: 'full_access' });
            const making = gate();
            pc.making = making.wait;
            await type('First');
            await connect('pc-b');
            await act(async () => making.open());
            await advance(2_000);
            expect(order).toEqual(['create']);
        });
    });

    it('sends nothing when it cannot be set, and keeps it for the next try', async () => {
        const { pc, order, change } = await start({ setting: 'auto', own: 'full_access' });
        pc.refuseMode = new GaiaApiError(500, 'database is locked');
        await type('First');
        await advance(2_000);
        expect(order).toEqual(['create', 'mode:auto']);
        expect(box()).toBe('First');
        await change('full_access');
        expect(chip()).toBe(says('auto'));
        pc.refuseMode = null;
        await fireEvent.press(screen.getByTestId('composer-send'));
        await advance(2_000);
        expect(order).toEqual(['create', 'mode:auto', 'create', 'mode:auto', 'send:First:auto']);
    });
});
