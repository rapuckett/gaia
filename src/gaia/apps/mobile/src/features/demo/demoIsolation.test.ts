// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { readFileSync } from 'fs';
import { join } from 'path';

import type { GaiaClient } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { diagLine, snapshot } from '@/features/diagnostics/diagLog';
import { useAlertSettings } from '@/state/alertSettings';
import { appStorage, storageSide } from '@/state/appStorage';
import { attachedIn, beginUpload, boxOf, changeAttached } from '@/state/attachments';
import { useDemoStore } from '@/state/demo';
import { useLastChatStore } from '@/state/lastChat';
import { removeRetiredKeys } from '@/state/retiredKeys';
import { useNotificationStore } from '@/state/notifications';
import { saveSetting, useSaveFailedStore } from '@/state/saveFailed';
import { createScheduleAnnouncer } from '@/state/scheduleAlerts';
import { ROOT, sources, stores } from '@/test-support/appSources';

import { CLEARED_STORES, CLEARING, enterDemoState, leaveDemoState, RESTORED_STORES } from './appState';
import { createDemoClient, STREAM_METHODS } from './demoClient';
import { DemoRefusal } from './refusal';

const filesWith = (pattern: RegExp) => sources().filter(({ code }) => pattern.test(code)).map(({ file }) => file).sort();

/** Stores the demo neither clears nor puts back, and why. */
const PHONE_STORES: Record<string, string> = {
    useAppearance: "the phone's own setting",
    useLocaleStore: "the phone's own setting",
    useVoicePrefs: "the phone's own setting",
    useLanguageSwitch: 'follows the language setting',
    useSystemSwitch: 'follows the language setting',
    useDirectionNotice: 'follows the language setting',
    useConnectionStore: 'null for as long as the demo runs',
    useDemoStore: 'the demo itself',
    useCloudConsentStore: 'the answers stay under their PC: none is read without one, and the demo client never asks',
    useRouteChoiceStore: "which of a paired PC's addresses answers; nothing is chosen without a PC",
    useForgetNoticeStore: 'shown only on Your PCs, which leaves the demo',
    useOfflineStore: 'on-device chat is hidden in the demo',
    useOfflineEvalStore: 'on-device chat is hidden in the demo',
    useQuickTourStore: 'whether this phone has seen the quick tour; the demo never shows it, so never reads or saves it',
};

/** Files that may use AsyncStorage directly, and why the demo can't write through them. */
const DIRECT_STORAGE: Record<string, string> = {
    'state/appStorage.ts': 'the one the demo holds in memory',
    'state/retiredKeys.ts': 'only removes keys, at launch',
    'state/locale.ts': "the phone's own setting",
    'state/systemLanguage.ts': "the phone's own setting",
    'ui/theme/appearanceStore.ts': "the phone's own setting",
    'features/voice/voicePrefs.ts': "the phone's own setting",
    'state/newChatDraft.ts': 'keyed by the paired PC; writes nothing in the demo',
    'state/unsentMessages.ts': 'keyed by the paired PC; writes nothing in the demo',
    'state/pcLastReached.ts': 'keyed by the paired PC; writes nothing in the demo',
    'features/setup/steps/agentPick.ts': 'keyed by the paired PC; writes nothing in the demo',
    'state/cloudConsent.ts': 'keyed by the paired PC; only the PC client asks and saves an answer',
    'features/pairing/pinnedPairingService.ts': 'pairing, which leaves the demo',
    'features/pairing/localNetwork.ts': 'pairing, which leaves the demo',
    'features/offline/offlineStore.ts': 'on-device chat is hidden in the demo',
    'features/offline/eval/evalRunner.ts': 'on-device chat is hidden in the demo',
};

/** Files that reach a network without GaiaClient, and why they can't in the demo. */
const DIRECT_NETWORK: Record<string, string> = {
    'api/http.ts': 'the PC client, built only from a connection',
    'app/_layout.tsx': 'builds the PC client from a connection; the demo has none',
    'platform/fetch.ts': 'the transport itself',
    'platform/fetch.web.ts': 'the transport itself',
    'platform/formFile.web.ts': 'web only: reads a file the person picked',
    'platform/pinnedFetch.ts': 'the transport itself',
    'features/chat/cards/generatedImage.ts': 'asks nothing without a connection',
    'features/chat/messages/uploadedFile.ts': 'asks nothing without a connection',
    'features/pairing/localNetwork.ts': 'pairing, which leaves the demo',
    'features/pairing/pinnedPairingService.ts': 'pairing, which leaves the demo',
    'features/pairing/routeKeeper.ts': 'probes only the connected PC',
    'features/push/pcPushClient.ts': 'PushHost is not mounted in the demo',
    'features/push/pushService.ts': 'PushHost is not mounted in the demo',
    'features/push/relayClient.ts': 'PushHost is not mounted in the demo',
};

/** Every file that can put something on the phone's disk, what it is, and who clears it. */
const DISK: Record<string, string> = {
    'features/audio/playPcAudio.ts': 'cache/pc-audio: when playback ends, and sweepTempFiles',
    'features/chat/cards/ImagePreview.tsx': 'cache/gaia-image-*: when the share sheet closes, and sweepTempFiles',
    'features/composer/pickFiles.ts': "cache/pasted, through pastedFile; the system pickers' own copies, which the system clears. Neither runs in the demo",
    'features/diagnostics/diagLog.ts': 'documents/diagnostics: kept, a ring of its own that skips the demo',
    'features/diagnostics/shareDiagnostics.ts': 'cache/gaia-diagnostics-*: when the share sheet closes',
    'features/files/cache.ts': 'cache/pc-files: when the viewer closes, and sweepTempFiles',
    'features/files/shareTemp.ts': 'cache/pasted: sweepTempFiles; never written in the demo',
    'features/offline/eval/evalExport.ts': 'cache/offline-eval-*: when the share sheet closes; hidden in the demo',
    'features/share/exportChat.ts': 'cache/chat-exports: sweepTempFiles',
    'platform/pickers.ts': "the system pickers' own copies, which the system clears; never opened in the demo",
};

/** Files that only read one the person picked or the app cached. */
const DISK_READERS = ['features/composer/useAttachments.ts', 'platform/fetch.ts', 'platform/formFile.ts'];

const DISK_USE = /from 'expo-(file-system|image-picker|document-picker|image-manipulator|sqlite)[^']*'/;
const DISK_WRITE = /\.(write|create|copy|move)\(|downloadFileAsync|launch(ImageLibrary|Camera)Async|getDocumentAsync/;

/** What else outlives a screen: every variable, and every list, object, Map and Set a file keeps and changes for itself, and why none carries anything between the demo and a PC. */
const MODULE_STATE: Record<string, [names: string, why: string]> = {
    'data/chatStream.ts': ['runs subscribers foregroundListeners awaitingReply watches', 'dropAllTurns ends every turn both ways; the rest ends with its screen or its call'],
    'data/queries.ts': ['statusHealthByClient', 'by query cache, and the demo has its own'],
    'data/schedules.ts': ['statusChanges', 'by query cache, and the demo has its own'],
    'features/audio/appSound.ts': ['playing lastEnded', 'only when a sound last played'],
    'features/audio/playPcAudio.ts': ['current calls audioModeSet', 'stopPcAudio, both ways'],
    'features/audio/readAloudStore.ts': ['run', 'stopped both ways'],
    'features/chat/ChatGallery.tsx': ['sceneTimers', 'the dev gallery'],
    'features/chat/documents/useArtifact.ts': ['unsaved', 'dropUnsavedDocuments, both ways'],
    'features/chat/markdown/math/texToSvg.ts': ['cache', 'a drawing by its formula, seen only by a message with that formula'],
    'features/chat/messages/jumpToMessage.ts': ['current', 'the mounted chat, let go with it'],
    'features/chat/messages/uploadedImage.ts': ['cache', 'forgetUploadedImages, both ways'],
    'features/chat/permission/useApprovalArm.ts': ['lastWait', 'a counter'],
    'features/chat/sendToOpenChat.ts': ['open', 'the mounted chat, let go with it'],
    'features/cloud-consent/guard.ts': ['batches batchCount callCount', "the PC client's own; the demo client has no guard"],
    'features/composer/composerQueue.ts': ['checking restoring unsettledSince', 'end with their call, which writes nothing on the other side; forgetUnsettled, both ways'],
    'features/composer/keepKeyboard.ts': ['typingIn', 'the id of the chat the cursor moves to, used once and only by that chat'],
    'features/connectors/browserSignIn.ts': ['slots', 'a sign-in ends with its screen; the demo starts none'],
    'features/demo/appState.ts': ['putBack', 'the demo itself'],
    'features/devices/changeText.ts': ['warned', 'which console warnings were given'],
    'features/devices/devicePrompts.ts': ['tooSoonTimers', 'each only ends a "too soon" note'],
    'features/diagnostics/diagLog.ts': ['lines store loading saveTimer watchingAppState saveProblem', 'the log skips the demo'],
    'features/model/ModelRestoreNotice.tsx': ['dismissedThisLaunch', "a PC's own notices, closed; the demo has none"],
    'features/nav/openedChat.ts': ['opened', 'the id of the open chat and whose it is, so the other side is never asked for it'],
    'features/nav/settingsReturn.tsx': ['outside within', 'forgetSettingsReturn, both ways'],
    'features/offline/eval/evalRunner.ts': ['session nextId', 'on-device chat is hidden in the demo'],
    'features/offline/modelFiles.ts': ['smallOffered', 'on-device chat is hidden in the demo'],
    'features/offline/offlineStore.ts': ['galleryEngine galleryListeners following notifierOverride lastMove nextId idleRelease', 'on-device chat is hidden in the demo'],
    'features/pairing/registry.ts': ['current', 'the pairing service'],
    'features/pairing/unpairListeners.ts': ['listeners wipeListeners', 'who is told of an unpairing'],
    'features/push/pushService.ts': ['queue installed', 'PushHost is not mounted in the demo'],
    'features/settings/lastSection.ts': ['current', 'rememberSection(null), both ways'],
    'features/setup/reopenSetup.ts': ['reopen', 'the mounted setup gate, let go with it'],
    'features/voice/dictation.ts': ['lastRun', 'a counter'],
    'features/voice/voiceLoop.ts': ['sessionCount', 'a counter'],
    'features/voice/voiceSteps.ts': ['recent', 'step names and times for the log, never what was said'],
    'platform/hardwareKeyboard.ts': ['source soft inUse softUp subscriptions keys watchers keyListeners', "the phone's keyboard"],
    'platform/pinnedFetch.ts': ['lastId deviceGone networkFailure', 'the transport itself'],
    'platform/windowControls.ts': ['report followed subscriptions watchers', 'what the system draws over the window'],
    'platform/systemPanels.ts': ['panels times away listeners watching', "what of the phone's own is over the app now, gone as each closes"],
    'state/appStorage.ts': ['current waiting visit', 'which side is in use'],
    'state/attachments.ts': ['uploads', 'dropAllAttached ends every upload, both ways'],
    'state/cloudConsent.ts': ['loading writes', 'answers under their PC, in order'],
    'state/cloudConsentPrompt.ts': ['waiting settling dropped sentByItself', 'cancelConsentAsks, both ways'],
    'state/eventArrival.ts': ['ARRIVED', 'by event object'],
    'state/modelNeeded.ts': ['waiting ready', 'settled, and forgetModelChecks, both ways'],
    'state/notifications.ts': ['feeding', 'on once the feed runs'],
    'state/pcLastReached.ts': ['lastWrite queue', 'by PC; written by none of the demo'],
    'state/permissionPrompts.ts': ['deadlines', 'forgetPromptDeadlines, both ways'],
    'state/pickLoad.ts': ['generation', 'a counter'],
    'state/routeChoice.ts': ['wanted', 'the route keeper, which does nothing without a PC'],
    'state/systemLanguage.ts': ['firstCheck giveUp', "the phone's own setting"],
    'state/undecidedSends.ts': ['lastId', 'a counter'],
    'state/unsavedReplies.ts': ['made', 'a counter'],
    'state/unsentMessages.ts': ['queue', 'saves by PC, in order'],
    'ui/controls/locked.tsx': ['tapped dismissers touch', 'the reasons on screen, gone with their controls'],
    'ui/controls/NumberPadDoneBar.tsx': ['focused listeners', 'the focused field'],
    'ui/overlays/covers.ts': ['windows listeners', 'the native windows open now, gone as each closes'],
    'ui/overlays/sheetDrafts.ts': ['drafts', 'reset, both ways'],
    'ui/overlays/sheetStore.ts': ['state listeners', 'reset, both ways'],
    'ui/text/catalogForms.ts': ['forms', 'drawn forms, found only by the very same line'],
};

/** At the top of a file: `let x`, or a list, object, Map or Set. */
const HELD = /^(?:export )?(?:let (\w+)|const (\w+)(?:: .+?)? = (new (?:Weak)?(?:Map|Set)(?:<.*>)?\(\);|[[{]|new (?:Weak)?(?:Map|Set)\b))/gm;

/** Whether the file writes into `name`; one it only reads is a constant. A change made by another file isn't seen. */
const changes = (code: string, name: string) =>
    new RegExp(
        `(?<![\\w.])${name}(?:(?:\\.\\w+|\\[[^\\]\\n]+\\])+ ?(?:[-+*/|&?]{0,2}=(?![=>])|\\+\\+|--)|\\.(?:push|pop|shift|unshift|splice|sort|reverse|set|add|delete|clear)\\()|(?:delete |\\+\\+|--|Object\\.assign\\()${name}\\b`,
    ).test(code);

const keptBy = (code: string) => [...code.matchAll(HELD)].filter((m) => m[1] || m[3]!.endsWith('();') || changes(code, m[2]!)).map((m) => m[1] ?? m[2]!);

/** What each of those files saves under: the keys it spells out, then what it passes to setItem. */
const SAVED_KEYS: Record<string, string> = {
    'state/appStorage.ts': 'key, key: string',
    'state/retiredKeys.ts': 'gaia:browse-without-pc',
    'state/locale.ts': 'gaia.locale, gaia.deviceLocale, KEY',
    'state/systemLanguage.ts': 'gaia.systemSwitchShown, SEEN_DEVICE_LOCALE_KEY, SHOWN_KEY',
    'ui/theme/appearanceStore.ts': 'gaia.appearance, KEY',
    'features/voice/voicePrefs.ts': 'gaia.mobile.voicePrefs, KEY',
    'state/newChatDraft.ts': 'gaia:draft:new-chat:${pcId}, newChatDraftKey(pcId)',
    'state/unsentMessages.ts': 'gaia:draft:unsent:${pcId}, keyOf(pcId)',
    'state/pcLastReached.ts': 'gaia:pc-last-reached, KEY',
    'features/setup/steps/agentPick.ts': 'keyFor(pcId)',
    'state/cloudConsent.ts': 'gaia:cloud-consent, KEY',
    'features/pairing/pinnedPairingService.ts': 'gaia:paired-pcs, gaia:install-marker, INSTALL_MARKER_KEY, STORAGE_KEY',
    'features/pairing/localNetwork.ts': 'gaia:local-network, STORAGE_KEY',
    'features/offline/offlineStore.ts': 'gaia.mobile.offlineEngine.model, MODEL_KEY',
    'features/offline/eval/evalRunner.ts': 'gaia.mobile.offlineEval.run.${key}, evalStorageKey(run.model)',
};

const OTHER_STORAGE = /\b(localStorage|sessionStorage|indexedDB)\b|(?:from |require\(|import\()'[^']*(?:sqlite|mmkv|secure-store|keychain|realm)[^']*'/;

const NETWORK = /import [^;]*\b(platformFetch|pinnedFetch|GaiaTransport|createHttpClient)\b[^;]*;|from 'expo\/fetch'|require\('expo\/fetch'\)|(?<![\w.'"`/])fetch\(|\b(globalThis|window|global)\.fetch\b|new (WebSocket|XMLHttpRequest|EventSource)\b/;

describe('what the demo has to cover', () => {
    it('decides for every store whether the demo clears it, puts it back or leaves it', () => {
        const names = stores().map(({ name }) => name);
        expect(names.length).toBeGreaterThan(30);
        expect([...Object.keys(CLEARED_STORES), ...Object.keys(RESTORED_STORES), ...Object.keys(PHONE_STORES)].sort()).toEqual(names.sort());
    });

    it('decides for everything a file keeps outside a store', () => {
        const kept = Object.fromEntries(sources().map(({ file, code }) => [file, keptBy(code).join(' ')]).filter(([, names]) => names));
        expect(kept).toEqual(Object.fromEntries(Object.entries(MODULE_STATE).map(([file, [names]]) => [file, names])));
    });

    it('lets nothing in any store cross, in or out', () => {
        type Store = { getState(): Record<string, unknown>; setState(next: Record<string, unknown>): void };
        const all = stores().map(({ file, name }) => ({ name, store: (jest.requireActual(join(ROOT, file)) as Record<string, Store>)[name]! }));
        const holding = (mark: string) => all.filter(({ store }) => mark in store.getState()).map(({ name }) => name).sort();
        const mark = (key: string, names: string[]) => all.filter(({ name }) => names.includes(name)).forEach(({ store }) => store.setState({ [key]: true }));
        const own = [...Object.keys(CLEARED_STORES), ...Object.keys(RESTORED_STORES)];
        // These two start the demo without what they hold, by field, so a made-up field says nothing of them.
        const byField = ['useSaveFailedStore', 'useNewChatRoomStore'];
        const back = Object.keys(RESTORED_STORES).filter((name) => !byField.includes(name)).sort();
        mark('fromPc', own.filter((name) => !byField.includes(name)));
        enterDemoState();
        expect(holding('fromPc')).toEqual(back);
        mark('fromDemo', own.filter((name) => !byField.includes(name)));
        leaveDemoState();
        expect(holding('fromDemo')).toEqual([]);
        expect(holding('fromPc')).toEqual(back);
        for (const { name, store } of all) if (back.includes(name)) (store as unknown as { setState(s: unknown, replace: true): void; getInitialState(): unknown }).setState((store as unknown as { getInitialState(): unknown }).getInitialState(), true);
    });

    it('knows every file that saves without going through appStorage', () => {
        expect(filesWith(/@react-native-async-storage\/async-storage/)).toEqual(Object.keys(DIRECT_STORAGE).sort());
        expect(filesWith(OTHER_STORAGE)).toEqual([]);
    });

    it('knows every key those files save under', () => {
        const keys = (code: string) => {
            const passed = [...code.matchAll(/(?:set|merge)Item\(([^,\n]+),/g)].map((m) => m[1]!);
            return [...new Set([...[...code.matchAll(/['"`](gaia[:.][^'"`]*)['"`]/g)].map((m) => m[1]!), ...passed.sort()])].join(', ');
        };
        expect(Object.fromEntries(sources().filter(({ file }) => file in DIRECT_STORAGE).map(({ file, code }) => [file, keys(code)]))).toEqual(SAVED_KEYS);
    });

    it('knows every file that can reach a network without the client', () => {
        expect(filesWith(NETWORK)).toEqual(Object.keys(DIRECT_NETWORK).sort());
    });

    it('knows every file that writes to disk, and who clears what it writes', () => {
        expect(filesWith(DISK_USE)).toEqual([...Object.keys(DISK), ...DISK_READERS].sort());
        const readers = sources().filter(({ file }) => DISK_READERS.includes(file));
        for (const { file, code } of readers) expect(`${file}: ${DISK_WRITE.test(code)}`).toBe(`${file}: false`);
    });

    it('imports no transport and no storage of its own', () => {
        const own = sources(join(ROOT, 'features/demo'));
        expect(own.length).toBeGreaterThan(0);
        for (const { code } of own) expect(code).not.toMatch(/platform\/(fetch|pinnedFetch)|api\/(http|fake)|gaia-transport|async-storage/);
    });
});

/** Arguments the sweep must get right for a method to answer at all. */
const ARGS: Record<string, unknown[]> = {
    getFileStatus: [['a']],
    createSession: [{}],
    updateSession: ['a', {}],
    getMemoryActivity: [30],
    getUsage: [30],
    listMemoryKnowledge: [{}],
    createSchedule: [{ name: 'a', interval: 'daily', prompt: 'b' }],
    editSchedule: ['a', { interval: 'daily' }],
};

describe('the demo client', () => {
    it('answers or says it needs the PC for every method, and never hangs', async () => {
        const client = createDemoClient() as unknown as Record<string, (...args: unknown[]) => unknown>;
        const names = Object.entries(createFakeClient()).filter(([, v]) => typeof v === 'function').map(([k]) => k);
        expect(names.length).toBeGreaterThan(200);
        const wrong: string[] = [];
        for (const name of names) {
            if (name === 'watchSessionEvents') continue;
            try {
                const answer = client[name]!(...(ARGS[name] ?? ['a', 'b', 'c']));
                await ((STREAM_METHODS as readonly string[]).includes(name) ? (answer as AsyncGenerator).next() : (answer as Promise<unknown>));
            } catch (e) {
                // A sample that isn't there answers as the PC does; everything else says it needs the PC.
                if (!(e instanceof DemoRefusal) && !(e instanceof GaiaApiError && e.status === 404)) wrong.push(`${name}: ${String(e)}`);
            }
        }
        expect(wrong).toEqual([]);
    });

    it('knows which methods stream', () => {
        const types = readFileSync(join(ROOT, 'api/client.types.ts'), 'utf8');
        expect([...STREAM_METHODS].sort()).toEqual([...types.matchAll(/^ {4}(\w+)\([^)]*\): AsyncIterable</gm)].map((m) => m[1]).sort());
    });

    it('keeps the event stream open until it is let go, and can be awaited', async () => {
        const client: GaiaClient = createDemoClient();
        expect(await Promise.resolve(client)).toBeDefined();
        const stop = new AbortController();
        const next = client.watchSessionEvents({ signal: stop.signal })[Symbol.asyncIterator]().next();
        stop.abort();
        expect((await next).done).toBe(true);
    });
});

describe('app state across the demo', () => {
    beforeEach(() => AsyncStorage.clear());

    it("hides what was saved, saves nothing, and puts the person's choices back", async () => {
        await AsyncStorage.setItem('gaia:last-session', 'real-chat');
        useAlertSettings.setState({ hydrated: true, sound: true });
        await Promise.resolve();
        const before = await AsyncStorage.multiGet(await AsyncStorage.getAllKeys());
        const writes = jest.spyOn(AsyncStorage, 'setItem').mockClear();
        const removals = jest.spyOn(AsyncStorage, 'removeItem').mockClear();

        enterDemoState();
        await useLastChatStore.getState().load();
        expect(useLastChatStore.getState().lastChatId).toBe('demo-garden');
        useLastChatStore.getState().remember('demo-chat');
        useAlertSettings.getState().update({ sound: false });
        await appStorage.setItem('anything', 'demo');
        expect(await appStorage.getItem('gaia:last-session')).toBe('demo-chat');
        leaveDemoState();
        await Promise.resolve();

        expect(writes).not.toHaveBeenCalled();
        expect(removals).not.toHaveBeenCalled();
        expect(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())).toEqual(before);
        expect(await appStorage.getItem('anything')).toBeNull();
        expect(useAlertSettings.getState().sound).toBe(true);
        expect(useLastChatStore.getState().lastChatId).toBeNull();
        expect(useLastChatStore.getState().loaded).toBe(false);
    });

    it('clears notifications both ways', () => {
        const item = { id: 'n' } as never;
        useNotificationStore.setState({ items: [item] });
        enterDemoState();
        expect(useNotificationStore.getState().items).toEqual([]);
        useNotificationStore.setState({ items: [item] });
        leaveDemoState();
        expect(useNotificationStore.getState().items).toEqual([]);
    });

    it('drops attached files and ends their uploads both ways', () => {
        const file = { id: 'f', key: 'f', name: 'a.pdf', uri: 'file:///a.pdf', isImage: false, isMedia: false, status: 'uploading' } as const;
        for (const cross of [enterDemoState, leaveDemoState]) {
            const box = boxOf('pc-a', 'chat');
            changeAttached(box, () => [file]);
            const upload = beginUpload('f');
            cross();
            expect(attachedIn(box)).toEqual([]);
            expect(upload.signal.aborted).toBe(true);
        }
    });

    it("keeps a real setting's failed save for after the demo", () => {
        const retry = async () => undefined;
        useSaveFailedStore.setState({ retries: { theme: retry } });
        enterDemoState();
        expect(useSaveFailedStore.getState().retries).toEqual({});
        leaveDemoState();
        expect(useSaveFailedStore.getState().retries).toEqual({ theme: retry });
        useSaveFailedStore.setState({ retries: {} });
    });

    describe('when a clear throws', () => {
        const real = CLEARING.turns!;
        const quiet = jest.spyOn(console, 'error');
        beforeEach(() => {
            quiet.mockImplementation(() => undefined);
            CLEARING.turns = () => {
                throw new Error('stuck');
            };
        });
        afterEach(() => {
            CLEARING.turns = real;
            quiet.mockReset();
        });

        it('entering undoes itself and says so to the caller', () => {
            const device = storageSide();
            useAlertSettings.setState({ sound: true });
            expect(enterDemoState).toThrow('stuck');
            expect(storageSide()).toBe(device);
            expect(useAlertSettings.getState().sound).toBe(true);
        });

        it('leaving still clears the rest, puts the choices back and releases storage', () => {
            const device = storageSide();
            CLEARING.turns = real;
            useAlertSettings.setState({ sound: true });
            enterDemoState();
            useAlertSettings.setState({ sound: false });
            useNotificationStore.setState({ items: [{ id: 'n' } as never] });
            CLEARING.turns = () => {
                throw new Error('stuck');
            };
            leaveDemoState();
            expect(useNotificationStore.getState().items).toEqual([]);
            expect(useAlertSettings.getState().sound).toBe(true);
            expect(storageSide()).toBe(device);
        });
    });

    describe('work that outlives the side it began on', () => {
        const KEY = 'gaia-schedule-announced-errors';
        const announce = () => createScheduleAnnouncer(jest.fn(), jest.fn());
        const list = [{ id: 's1', error_count: 2, run_count: 3 }] as never;

        it('begun in the demo, never reaches the phone', async () => {
            enterDemoState();
            const late = announce();
            leaveDemoState();
            await late(list);
            expect(await AsyncStorage.getItem(KEY)).toBeNull();
        });

        it('begun before the demo, is saved on the phone', async () => {
            const late = announce();
            enterDemoState();
            await late(list);
            expect(await appStorage.getItem(KEY)).toBeNull();
            leaveDemoState();
            expect(await AsyncStorage.getItem(KEY)).toBe('{"s1":2}');
        });

        it('a save that fails in the demo but began before it is offered again after it', async () => {
            const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
            let fail!: (e: Error) => void;
            saveSetting('notification settings', () => new Promise((_, reject) => (fail = reject)));
            enterDemoState();
            fail(new Error('disk full'));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(useSaveFailedStore.getState().retries).toEqual({});
            leaveDemoState();
            expect(Object.keys(useSaveFailedStore.getState().retries)).toEqual(['notification settings']);
            useSaveFailedStore.setState({ retries: {} });
            quiet.mockRestore();
        });

        it("a demo save that finishes late can't clear a real failure", async () => {
            const retry = async () => undefined;
            useSaveFailedStore.setState({ retries: { 'notification settings': retry } });
            enterDemoState();
            saveSetting('notification settings', () => appStorage.setItem('k', 'demo'));
            leaveDemoState();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(useSaveFailedStore.getState().retries).toEqual({ 'notification settings': retry });
            useSaveFailedStore.setState({ retries: {} });
        });
    });

    it('writes nothing to the diagnostics log', () => {
        const before = snapshot().length;
        useDemoStore.setState({ phase: 'on' });
        diagLine('GAIA_VOICE_STEP', 'step');
        useDemoStore.setState({ phase: 'off' });
        expect(snapshot()).toHaveLength(before);
    });

    it('removes the key an earlier version kept for looking around with no PC', async () => {
        await AsyncStorage.setItem('gaia:browse-without-pc', '1');
        await removeRetiredKeys();
        expect(await AsyncStorage.getAllKeys()).toEqual([]);
    });
});
