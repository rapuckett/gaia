// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve, sep } from 'path';

import type { GaiaClient } from '@/api/client.types';
import { GaiaError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { diagLine, snapshot } from '@/features/diagnostics/diagLog';
import { useAlertSettings } from '@/state/alertSettings';
import { appStorage } from '@/state/appStorage';
import { useDemoStore } from '@/state/demo';
import { useLastChatStore } from '@/state/lastChat';
import { removeRetiredKeys } from '@/state/retiredKeys';
import { useNotificationStore } from '@/state/notifications';
import { useSaveFailedStore } from '@/state/saveFailed';

import { CLEARED_STORES, enterDemoState, leaveDemoState, RESTORED_STORES } from './appState';
import { createDemoClient, STREAM_METHODS } from './demoClient';

const ROOT = resolve(__dirname, '../..');

function sources(dir = ROOT): { file: string; code: string }[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        const file = relative(ROOT, path).split(sep).join('/');
        if (statSync(path).isDirectory()) return ['app/dev', 'test-support'].includes(file) || name.startsWith('__') ? [] : sources(path);
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/scenes\.tsx?$/i.test(name) ? [{ file, code: readFileSync(path, 'utf8') }] : [];
    });
}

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
    useForgetNoticeStore: 'shown only on Your PCs, which leaves the demo',
    useOfflineStore: 'on-device chat is hidden in the demo',
    useOfflineEvalStore: 'on-device chat is hidden in the demo',
};

/** Files that may use AsyncStorage directly, and why the demo can't write through them. */
const DIRECT_STORAGE: Record<string, string> = {
    'state/appStorage.ts': 'the one the demo holds in memory',
    'state/retiredKeys.ts': 'only removes keys, at launch',
    'state/locale.ts': "the phone's own setting",
    'state/systemLanguage.ts': "the phone's own setting",
    'ui/theme/appearanceStore.ts': "the phone's own setting",
    'features/voice/voicePrefs.ts': "the phone's own setting",
    'state/newChatDraft.ts': 'keyed by the paired PC; writes nothing without one',
    'state/pcLastReached.ts': 'keyed by the paired PC; writes nothing without one',
    'features/setup/steps/agentPick.ts': 'keyed by the paired PC; writes nothing without one',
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

const NETWORK = /import [^;]*\b(platformFetch|pinnedFetch|GaiaTransport|createHttpClient)\b[^;]*;|from 'expo\/fetch'|require\('expo\/fetch'\)|(?<![\w.'"`/])fetch\(|\b(globalThis|window|global)\.fetch\b|new (WebSocket|XMLHttpRequest|EventSource)\b/;

describe('what the demo has to cover', () => {
    it('decides for every store whether the demo clears it, puts it back or leaves it', () => {
        const stores = sources().flatMap(({ code }) => [...code.matchAll(/export const (use\w+) = create[<(]/g)].map((m) => m[1]));
        expect(stores.length).toBeGreaterThan(30);
        expect([...Object.keys(CLEARED_STORES), ...Object.keys(RESTORED_STORES), ...Object.keys(PHONE_STORES)].sort()).toEqual(stores.sort());
    });

    it('knows every file that saves without going through appStorage', () => {
        expect(filesWith(/@react-native-async-storage\/async-storage/)).toEqual(Object.keys(DIRECT_STORAGE).sort());
    });

    it('knows every file that can reach a network without the client', () => {
        expect(filesWith(NETWORK)).toEqual(Object.keys(DIRECT_NETWORK).sort());
    });

    it('imports no transport and no storage of its own', () => {
        const own = sources(join(ROOT, 'features/demo'));
        expect(own.length).toBeGreaterThan(0);
        for (const { code } of own) expect(code).not.toMatch(/platform\/(fetch|pinnedFetch)|api\/(http|fake)|gaia-transport|async-storage/);
    });
});

describe('the demo client', () => {
    it('answers or says it needs the PC for every method, and never hangs', async () => {
        const client = createDemoClient() as unknown as Record<string, (...args: unknown[]) => unknown>;
        const names = Object.entries(createFakeClient()).filter(([, v]) => typeof v === 'function').map(([k]) => k);
        expect(names.length).toBeGreaterThan(200);
        for (const name of names) {
            if (name === 'watchSessionEvents') continue;
            const answer = client[name]!('a', 'b', 'c');
            const settled = (STREAM_METHODS as readonly string[]).includes(name) ? (answer as AsyncGenerator).next() : (answer as Promise<unknown>);
            await settled.catch((e: unknown) => {
                expect(e).toBeInstanceOf(GaiaError);
                expect((e as GaiaError).messageKey).toBe('mobileApp.noPc.needs');
            });
        }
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
        expect(useLastChatStore.getState().lastChatId).toBeNull();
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

    it("keeps a real setting's failed save for after the demo", () => {
        const retry = async () => undefined;
        useSaveFailedStore.setState({ retries: { theme: retry } });
        enterDemoState();
        expect(useSaveFailedStore.getState().retries).toEqual({});
        leaveDemoState();
        expect(useSaveFailedStore.getState().retries).toEqual({ theme: retry });
        useSaveFailedStore.setState({ retries: {} });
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
