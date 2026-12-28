// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { join } from 'path';
import type { ReactNode } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { useGaiaClient } from '@/data';
import { snapshot } from '@/features/diagnostics/diagLog';
import { LIBRARY_ROUTE } from '@/features/nav/routes';
import { setGalleryOfflineEngine, stopFollowingDownloads } from '@/features/offline/offlineStore';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { VoiceMode } from '@/features/voice/VoiceMode';
import { recentVoiceSteps } from '@/features/voice/voiceSteps';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { beginDemo, endDemo, useDemoStore, useInDemo } from '@/state/demo';
import { ROOT, stores } from '@/test-support/appSources';
import { PAGES } from '@/test-support/demoPages';
import { fakeOfflineEngine } from '@/test-support/fakeOfflineEngine';
import { UIProvider } from '@/ui';
import { sheetDrafts } from '@/ui/overlays/sheetDrafts';

import { AppSession } from './AppSession';
import { motion } from '@/ui/tokens/generated';

/** What the person puts into the demo; the welcome says GAIA sends none of it. */
const TYPED = 'zqtyped';
const SPOKEN = 'zqspoken';
const ADDED = 'zqadded';

let mockParams: Record<string, string> = {};
/** Every way out of the phone this app has, by name, when something in the demo tries it. */
const mockReached: string[] = [];
const mockLogged: unknown[] = [];
const mockFiles = new Map<string, unknown>();
const mockPicker = jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///zqadded.png', name: 'zqadded.png', fileName: 'zqadded.png', mimeType: 'image/png', size: 3, fileSize: 3 }] }));

jest.mock('expo-router', () => {
    const router = { push: jest.fn(), replace: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false, canDismiss: () => false, dismissAll: jest.fn(), dismissTo: jest.fn(), setParams: jest.fn() };
    return {
        router,
        useRouter: () => router,
        useIsFocused: () => true,
        usePathname: () => '/',
        useSegments: () => [],
        useLocalSearchParams: () => mockParams,
        useGlobalSearchParams: () => mockParams,
        useNavigation: () => ({ isFocused: () => true, openDrawer: jest.fn(), addListener: () => () => undefined, setOptions: jest.fn(), getState: () => ({ routes: [] }), dispatch: jest.fn() }),
        useFocusEffect: jest.fn(),
        Redirect: () => null,
    };
});
jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => 'closed' }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async () => undefined }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: async () => ({ type: 'opened' }) }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: async () => undefined, deactivateKeepAwake: async () => undefined }));
jest.mock('expo-clipboard', () => ({ setStringAsync: async () => true, getStringAsync: async () => '', hasStringAsync: async () => false, hasImageAsync: async () => true, getImageAsync: async () => ({ data: 'data:image/png;base64,zqadded' }) }));
jest.mock('expo-image-picker', () => ({
    launchImageLibraryAsync: () => mockPicker(),
    launchCameraAsync: () => mockPicker(),
    requestCameraPermissionsAsync: async () => ({ granted: true }),
    UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockPicker() }));
jest.mock('expo-file-system', () => {
    const uriOf = (parts: unknown[]) => parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');
    class Entry {
        uri: string;
        constructor(...parts: unknown[]) {
            this.uri = uriOf(parts);
        }
        get name() {
            return this.uri.split('/').pop();
        }
        get exists() {
            return [...mockFiles.keys()].some((uri) => uri.startsWith(this.uri));
        }
        delete() {
            for (const uri of [...mockFiles.keys()]) if (uri.startsWith(this.uri)) mockFiles.delete(uri);
        }
    }
    return {
        Paths: { cache: 'file:///cache', document: 'file:///documents' },
        Directory: class extends Entry {
            create() {}
            list() {
                return [];
            }
        },
        File: class extends Entry {
            create() {
                mockFiles.set(this.uri, '');
            }
            async write(content: unknown) {
                mockFiles.set(this.uri, content);
            }
            async text() {
                return mockFiles.get(this.uri) ?? '';
            }
        },
    };
});
jest.mock('@/features/voice/pairRoute', () => ({ openPairing: async () => undefined }));
jest.mock('@/features/voice/useMicAccess', () => ({ useMicAccess: () => ({ ask: async () => 'granted', element: null, dismiss: () => undefined }) }));
jest.mock('../../../modules/gaia-speech', () => ({ ...jest.requireActual('../../../modules/gaia-speech'), logVoiceStep: (line: string) => mockLogged.push(line) }));
jest.mock('../../../modules/gaia-transport', () => ({
    transportAvailable: true,
    GaiaTransport: new Proxy({}, {
        get: (_, name) => () => {
            mockReached.push(`transport.${String(name)}`);
            throw new Error(`the demo used the transport: ${String(name)}`);
        },
    }),
}));
jest.mock('../../../modules/gaia-push', () => ({
    gaiaPush: () => {
        mockReached.push('push module');
        throw new Error('the demo used push');
    },
}));
jest.mock('expo/fetch', () => ({
    fetch: () => {
        mockReached.push('expo/fetch');
        return Promise.reject(new Error('the demo asked the network'));
    },
}));

const PC = { baseUrl: 'https://192.168.1.20:4243', pcId: 'a1'.repeat(16), pinned: true as const };
const LEVELS = ['log', 'info', 'debug', 'warn', 'error'] as const;
const doors = { fetch: global.fetch, XMLHttpRequest: global.XMLHttpRequest, WebSocket: global.WebSocket };

/** What of the person's is anywhere in `value`, however deep. */
function marksIn(value: unknown, seen = new Set<unknown>()): string[] {
    const found = new Set<string>();
    const walk = (v: unknown) => {
        if (typeof v === 'string') [TYPED, SPOKEN, ADDED].filter((mark) => v.includes(mark)).forEach((mark) => found.add(mark));
        if (typeof v !== 'object' || v === null || seen.has(v)) return;
        seen.add(v);
        if (v instanceof Error) [v.message, v.stack, v.cause].forEach(walk);
        if (v instanceof Map) [...v.entries()].forEach(walk);
        else if (v instanceof Set) [...v].forEach(walk);
        else for (const [key, inner] of Object.entries(v)) [key, inner].forEach(walk);
    };
    walk(value);
    return [...found];
}

type Store = { getState(): unknown };
const allStores = stores().map(({ file, name }) => ({ name, store: (jest.requireActual(join(ROOT, file)) as Record<string, Store>)[name]! }));

/** A PC that keeps what it is told. */
function listeningPc() {
    const told: unknown[] = [];
    const client = new Proxy(createFakeClient(), {
        get(target, name) {
            const method = Reflect.get(target, name) as unknown;
            if (typeof method !== 'function') return method;
            return (...args: unknown[]) => {
                told.push({ method: String(name), args });
                return (method as (...a: unknown[]) => unknown).apply(target, args);
            };
        },
    }) as GaiaClient;
    return { client, told };
}

/** What the person can read on screen. */
const onScreen = () => marksIn(screen.container!.queryAll(() => true).map((n) => [n.props.value, n.props.accessibilityLabel, n.children.filter((c) => typeof c === 'string')]));

type Node = ReturnType<typeof screen.getByRole>;

// The default is long enough for a closed sheet to finish fading out.
const settle = (ms = motion.duration.Fast + 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const NewPage = () => {
    const Page = PAGES.new![0]!.load().default;
    return <Page />;
};

/** The page in the demo, and New chat on the PC once there is one. */
function Sides({ children }: { children: ReactNode }) {
    const demo = useInDemo();
    const pc = useGaiaClient() !== null;
    return demo ? children : pc ? <NewPage /> : null;
}

interface Run {
    /** Something the person does in the demo. */
    during: () => Promise<void>;
    /** Something that only arrives once they left. */
    late?: () => void;
    speech?: FakeSpeech;
}

/** Takes `page` through the demo, then pairs a PC, and says everywhere the person's words or files still are. */
async function afterDemo(page: ReactNode, { during, late, speech = new FakeSpeech() }: Run) {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const pc = listeningPc();
    const engine = fakeOfflineEngine();
    setGalleryOfflineEngine(engine.native);
    const tree = (client: GaiaClient | null) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                <AppSession client={client} queries={queries}>
                    <UIProvider>
                        <Sides>{page}</Sides>
                    </UIProvider>
                </AppSession>
            </SpeechOverride.Provider>
        </SafeAreaProvider>
    );
    await render(tree(null));
    await act(async () => beginDemo());
    await settle();
    expect(useDemoStore.getState().phase).toBe('on');
    await during();
    await act(async () => endDemo(false));
    await act(async () => late?.());
    await settle();
    expect(useDemoStore.getState().phase).toBe('off');
    const reached = [...mockReached];
    await act(async () => useConnectionStore.getState().setConnection(PC));
    await screen.rerender(tree(pc.client));
    await settle(60);
    expect(pc.told.length).toBeGreaterThan(0);
    const saved = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
    return {
        reached,
        toldThePc: marksIn(pc.told),
        toldThePhoneModel: marksIn(Object.values(engine.native).map((f) => (f as { mock?: { calls: unknown[] } } | null)?.mock?.calls)),
        saved: marksIn(saved),
        files: marksIn(mockFiles),
        logged: marksIn(mockLogged),
        diagnostics: marksIn([snapshot(), recentVoiceSteps()]),
        stores: allStores.filter(({ store }) => marksIn(store.getState()).length > 0).map(({ name }) => name),
        queries: marksIn(queries.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data])),
        drafts: ['goal-new:title', 'goal-new:description', 'skills-link:url', 'documents-add:path', 'schedule:new:name', 'schedule:new:prompt', 'schedule:new:when'].filter((key) => sheetDrafts.has(key)),
        onScreen: onScreen(),
    };
}

const NOTHING = { reached: [], toldThePc: [], toldThePhoneModel: [], saved: [], files: [], logged: [], diagnostics: [], stores: [], queries: [], drafts: [], onScreen: [] };

const fields = () => screen.container!.queryAll((n) => n.type === 'TextInput' && n.props.editable !== false);

/** Types into every field on screen, and sends it where a keyboard's Return does. */
async function fillIn(): Promise<number> {
    let typed = 0;
    for (const field of fields()) {
        if (String(field.props.value ?? '').includes(TYPED)) continue;
        await fireEvent.changeText(field, TYPED);
        typed += 1;
    }
    return typed;
}

beforeEach(async () => {
    mockParams = {};
    mockReached.length = 0;
    mockLogged.length = 0;
    mockFiles.clear();
    mockPicker.mockClear();
    await AsyncStorage.clear();
    for (const level of LEVELS) jest.spyOn(console, level).mockImplementation((...args: unknown[]) => void mockLogged.push(args));
    jest.spyOn(Linking, 'openURL').mockImplementation(async () => undefined as never);
    const trap = (name: string) =>
        function Trap() {
            mockReached.push(name);
            throw new Error(`the demo opened a ${name}`);
        };
    Object.assign(global, {
        fetch: () => {
            mockReached.push('fetch');
            return Promise.reject(new Error('the demo asked the network'));
        },
        XMLHttpRequest: trap('XMLHttpRequest'),
        WebSocket: trap('WebSocket'),
    });
    useDemoStore.setState(useDemoStore.getInitialState());
    useConnectionStore.setState({ connection: null, restored: true, removedFrom: null, forgottenPc: null });
});
afterEach(async () => {
    await cleanup();
    stopFollowingDownloads();
    setGalleryOfflineEngine(null);
    useConnectionStore.setState(useConnectionStore.getInitialState());
    useDemoStore.setState(useDemoStore.getInitialState());
    Object.assign(global, doors);
    jest.restoreAllMocks();
});

const pageOf = (route: string, params: Record<string, string> = {}) => {
    mockParams = params;
    const Page = PAGES[route]![0]!.load().default;
    return <Page />;
};
const GARDEN = { id: 'demo-garden' };

describe('typed in the demo', () => {
    const pages = Object.entries(PAGES).flatMap(([route, list]) => list.map((page, i) => ({ name: `${route} ${page.params?.section ?? i}`, ...page })));
    /** Pages known to take text; a page that loses its field here would make this test say nothing. */
    const TAKES_TEXT = ['new 0', 'chat/[id] 0', 'memory 0', 'schedules 0'];

    it.each(pages)('on $name, reaches nothing and is gone afterwards', async ({ name, load, params }) => {
        mockParams = params ?? {};
        const Page = load().default;
        let typed = 0;
        const left = await afterDemo(<Page />, {
            during: async () => {
                typed += await fillIn();
                const pressed = new Set<string>();
                const idOf = (b: Node): string => String(b.props.testID ?? b.props.accessibilityLabel ?? '');
                const open = (b: Node): boolean => idOf(b) !== '' && !idOf(b).startsWith('demo-') && !pressed.has(idOf(b)) && !b.props['aria-disabled'];
                for (let i = 0; i < 60; i++) {
                    const next: Node | undefined = screen.queryAllByRole('button').find(open);
                    if (!next) break;
                    pressed.add(idOf(next));
                    await fireEvent.press(next);
                    await settle(5);
                    typed += await fillIn();
                }
            },
        });
        if (TAKES_TEXT.includes(name)) expect(typed).toBeGreaterThan(0);
        expect(left).toEqual(NOTHING);
    });

    it.each([
        ['left in the box of a new chat', 'new', {}, async (): Promise<void> => {
            await fillIn();
        }],
        ['left in the box of a chat', 'chat/[id]', GARDEN, async (): Promise<void> => {
            await fillIn();
        }],
        ['sent, with its reply still coming', 'chat/[id]', GARDEN, async () => {
            await fillIn();
            await fireEvent.press(screen.getByTestId('composer-send'));
        }],
        ['sent, with a second one waiting behind it', 'chat/[id]', GARDEN, async () => {
            for (let i = 0; i < 2; i++) {
                await fillIn();
                await fireEvent.press(screen.getByTestId('composer-send'));
                await settle(5);
            }
        }],
    ] as const)('%s, is never sent to a PC paired later', async (_name, route, params, during) => {
        expect(await afterDemo(pageOf(route, params), { during })).toEqual(NOTHING);
    });
});

describe('said in the demo', () => {
    it.each([
        ['and sent', true],
        ['and still being heard on leaving', false],
    ])('to dictation, %s, reaches nothing and is gone afterwards', async (_name, finished) => {
        const speech = new FakeSpeech();
        const left = await afterDemo(pageOf('chat/[id]', GARDEN), {
            speech,
            during: async () => {
                await fireEvent.press(screen.getByTestId('composer-dictate'));
                await settle();
                expect(speech.listens).toHaveLength(1);
                await act(async () => speech.emitPartial(SPOKEN));
                if (!finished) return;
                await act(async () => speech.emitFinal(SPOKEN));
                await settle();
                await fireEvent.press(screen.getByTestId('composer-send'));
                await settle();
                expect(onScreen()).toEqual([SPOKEN]);
            },
            late: () => speech.emitFinal(SPOKEN),
        });
        expect(left).toEqual(NOTHING);
    });

    it('in voice mode, reaches nothing and is gone afterwards', async () => {
        const speech = new FakeSpeech();
        const useMic = () => ({ ask: async () => 'granted' as const, element: null, dismiss: () => undefined });
        const left = await afterDemo(<VoiceMode chatId={GARDEN.id} useMic={useMic} onClose={jest.fn()} onBackToChat={jest.fn()} onPair={jest.fn()} />, {
            speech,
            during: async () => {
                await settle();
                expect(speech.listens.length).toBeGreaterThan(0);
                await act(async () => speech.emitPartial(SPOKEN));
                await act(async () => speech.emitFinal(SPOKEN));
                await settle();
            },
            late: () => speech.emitFinal(SPOKEN),
        });
        expect(left).toEqual(NOTHING);
    });
});

it('drops a half-filled form left open on leaving', async () => {
    const left = await afterDemo(pageOf('schedules'), {
        during: async () => {
            await settle();
            await fireEvent.press(screen.getAllByRole('button', { name: translator('en')('schedules.new') })[0]!);
            await settle();
            await fireEvent.changeText(screen.getByTestId('schedule-form-name'), TYPED);
            await fireEvent.changeText(screen.getByTestId('schedule-form-prompt'), TYPED);
            expect(sheetDrafts.get('schedule:new:prompt')).toBe(TYPED);
        },
    });
    expect(left).toEqual(NOTHING);
});

it('can be left with a sheet still open over its data', async () => {
    const left = await afterDemo(pageOf('chat/[id]', GARDEN), {
        during: async () => {
            await fireEvent.press(screen.getByTestId('composer-attach'));
            await settle();
            expect(screen.getByTestId('composer-menu-camera')).toBeTruthy();
        },
    });
    expect(screen.queryByTestId('composer-menu-camera')).toBeNull();
    expect(left).toEqual(NOTHING);
});

describe('added in the demo', () => {
    it('has no way in: no camera, photo, file or pasted picture is even picked', async () => {
        const left = await afterDemo(pageOf('chat/[id]', GARDEN), {
            during: async () => {
                await fireEvent.press(screen.getByTestId('composer-attach'));
                await settle();
                for (const id of ['camera', 'photo', 'file', 'paste']) {
                    const row = screen.getByTestId(`composer-menu-${id}`);
                    expect(row.props['aria-disabled'] ?? row.props.accessibilityState?.disabled).toBe(true);
                    await fireEvent.press(row);
                    expect(screen.getByTestId(`composer-menu-${id}-reason`)).toBeTruthy();
                }
            },
        });
        expect(mockPicker).not.toHaveBeenCalled();
        expect(left).toEqual(NOTHING);
    });

    it('takes no photo or file into the library either', async () => {
        const left = await afterDemo(pageOf(LIBRARY_ROUTE), {
            during: async () => {
                await settle();
                for (const id of ['docs-add-photos', 'docs-add-file']) {
                    await fireEvent.press(screen.getAllByTestId('docs-add').at(-1)!);
                    await settle();
                    await fireEvent.press(screen.getByTestId(id));
                    await settle();
                    expect(screen.getByText(translator('en')('mobileApp.demo.needs.attach'))).toBeTruthy();
                }
            },
        });
        expect(mockPicker).not.toHaveBeenCalled();
        expect(left).toEqual(NOTHING);
    });

    it('keeps no long paste as a file', async () => {
        const left = await afterDemo(pageOf('chat/[id]', GARDEN), {
            during: async () => {
                await fireEvent.changeText(screen.getByTestId('composer-input'), Array.from({ length: 40 }, () => ADDED).join('\n'));
                await settle();
                expect(screen.queryByTestId('composer-paste-offer')).toBeNull();
                expect(mockFiles.size).toBe(0);
            },
        });
        expect(left).toEqual(NOTHING);
    });

    it('is refused by the sample PC if anything offers it a file', async () => {
        const { createDemoClient } = jest.requireActual<typeof import('./demoClient')>('./demoClient');
        const client = createDemoClient();
        const file = new Blob([ADDED]);
        for (const call of [() => client.uploadFile(file, 'zqadded.png'), () => client.uploadDocument(file as never), () => client.indexFolder('~/zqadded', true, 'demo-garden')])
            await expect(call()).rejects.toMatchObject({ messageKey: 'mobileApp.demo.needs.attach' });
    });
});
