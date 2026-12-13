// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

import {
    offlineEngine,
    type OfflineDownloadState,
    type OfflineEngineNative,
    type OfflineEngineSettings,
    type OfflineModelStatus,
    type OfflineRunRecord,
    type OfflineSuspectedCrash,
} from '../../../optional-modules/gaia-offline-engine';
import { OfflineEta } from './downloadText';
import { loadOptions, MAX_REPLY_TOKENS, TEMPERATURE } from './engineConfig';
import { MODEL_PLAN } from './modelFiles';

const ENABLED_KEY = 'gaia.mobile.offlineEngine.enabled';

// The dev gallery's stand-in for the native module; null everywhere else.
let galleryEngine: OfflineEngineNative | null = null;
const galleryListeners = new Set<() => void>();

/** Drives the offline screens with a fake engine in `/dev/offline` scenes; null puts the real module back. */
export function setGalleryOfflineEngine(native: OfflineEngineNative | null): void {
    galleryEngine = native;
    galleryListeners.forEach((listener) => listener());
}

const subscribeGallery = (listener: () => void) => {
    galleryListeners.add(listener);
    return () => void galleryListeners.delete(listener);
};

/** True while a gallery scene's fake engine stands in for the native module. */
export function useGalleryOfflineEngineSet(): boolean {
    return useSyncExternalStore(subscribeGallery, () => galleryEngine !== null);
}

function currentEngine(): OfflineEngineNative | null {
    return galleryEngine ?? offlineEngine();
}

/** Only an iOS build made with GAIA_OFFLINE_ENGINE=1 links the engine; every other build shows nothing of it. */
export function offlineEngineAvailable(): boolean {
    return currentEngine() !== null;
}

function engine(): OfflineEngineNative {
    const native = currentEngine();
    if (!native) throw new Error('This build has no offline engine. Build with GAIA_OFFLINE_ENGINE=1; see optional-modules/gaia-offline-engine/README.md.');
    return native;
}

const eta = new OfflineEta();

export interface OfflineMessage {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    stopped?: boolean;
    /** The engine's error name, when the reply failed. */
    failed?: string;
}

/** closed: no model in memory; ready: loaded, waiting for a message. */
export type OfflinePhase = 'closed' | 'loading' | 'ready' | 'replying' | 'closing';

interface OfflineState {
    /** The hidden developer switch: off, the offline chat can't be opened. */
    enabled: boolean;
    hydrated: boolean;
    phase: OfflinePhase;
    error: string | null;
    messages: OfflineMessage[];
    lastRun: OfflineRunRecord | null;
    /** The step the last offline run died in, while that is the run log's newest entry. */
    crash: OfflineSuspectedCrash | null;
    /** The model download as the engine last said; null until read. */
    download: OfflineDownloadState | null;
    /** Free bytes where the model goes; null until read. */
    free: number | null;
    /** Seconds left, once the download has run steadily for a minute. */
    eta: number | null;
    /** The model folder Finder copied into the app's Documents, while it waits to be used; null when there is none. */
    copied: string | null;
    /** True once the model folder in place came from a Finder copy rather than a download. */
    imported: boolean;
    setEnabled(on: boolean): Promise<void>;
    modelFolder(): string;
    modelStatus(): OfflineModelStatus;
    /** runs.jsonl as a file:// URL, or null before the first run wrote to it. */
    runLogUrl(): string | null;
    /** Reads whether the last run died mid-step, for the offline screen to say so. */
    readCrash(): void;
    /** `overrides` replaces engine switches for this load (the smoke run's A/B settings). */
    load(overrides?: OfflineEngineSettings): Promise<void>;
    send(text: string): Promise<void>;
    stop(): void;
    reset(): Promise<void>;
    close(): Promise<void>;
    /** Reads the download and free space, then follows the download's events until the returned function is called. */
    watchDownload(): () => void;
    startDownload(): Promise<void>;
    pauseDownload(): Promise<void>;
    /** "Use the copied model folder": moves it into place, then checks it as a download is checked. */
    importCopiedFolder(): Promise<void>;
    /** Looks for the copied folder again, for once Finder has finished. */
    lookForCopied(): void;
    /** Cancel, or Delete the model: unloads it first, then deletes the files and their resume data. */
    deleteDownload(): Promise<void>;
    /** Every visit starts a new conversation; the model stays loaded. */
    newChat(): Promise<void>;
}

let nextId = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(nextId++).toString(36)}`;

/** The downloader's refusals carry the reason in the message, not the code. */
function messageOf(error: unknown): string {
    return error instanceof Error && error.message ? error.message : String(error);
}

function reason(error: unknown): string {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && error.code) return error.code;
    return error instanceof Error ? error.message : String(error);
}

export const useOfflineStore = create<OfflineState>((set, get) => ({
    enabled: false,
    hydrated: false,
    phase: 'closed',
    error: null,
    messages: [],
    lastRun: null,
    crash: null,
    download: null,
    free: null,
    eta: null,
    copied: null,
    imported: false,

    setEnabled: async (on) => {
        set({ enabled: on });
        if (!on) await get().close();
        try {
            await AsyncStorage.setItem(ENABLED_KEY, on ? '1' : '0');
        } catch (error) {
            set({ error: reason(error) });
        }
    },

    modelFolder: () => engine().defaultModelFolder(),

    modelStatus: () => engine().modelStatus(get().modelFolder()),

    runLogUrl: () => engine().runLogUrl(),

    readCrash: () => {
        try {
            set({ crash: engine().lastCrash() });
        } catch (error) {
            set({ error: reason(error) });
        }
    },

    load: async (overrides) => {
        if (get().phase !== 'closed') return;
        set({ phase: 'loading', error: null, crash: null });
        try {
            await engine().load(loadOptions(get().modelFolder(), overrides));
            set({ phase: 'ready' });
        } catch (error) {
            set({ phase: 'closed', error: reason(error) });
        }
    },

    send: async (text) => {
        const message = text.trim();
        if (!message || get().phase !== 'ready') return;
        const runId = newId('run');
        const replyId = newId('reply');
        set((s) => ({
            phase: 'replying',
            error: null,
            messages: [...s.messages, { id: newId('user'), role: 'user', text: message }, { id: replyId, role: 'assistant', text: '' }],
        }));
        const patchReply = (patch: (m: OfflineMessage) => Partial<OfflineMessage>) =>
            set((s) => ({ messages: s.messages.map((m) => (m.id === replyId ? { ...m, ...patch(m) } : m)) }));
        const native = engine();
        const pieces = native.addListener('onPiece', (event) => {
            if (event.runId === runId) patchReply((m) => ({ text: m.text + event.text }));
        });
        try {
            const run = await native.chat(runId, message, { maxNew: MAX_REPLY_TOKENS, temperature: TEMPERATURE });
            patchReply(() => ({ stopped: run.stopped }));
            set({ lastRun: run });
        } catch (error) {
            patchReply(() => ({ failed: reason(error) }));
            set({ error: reason(error) });
        } finally {
            pieces.remove();
            if (get().phase === 'replying') set({ phase: 'ready' });
        }
    },

    stop: () => {
        if (get().phase === 'replying') engine().stop();
    },

    reset: async () => {
        if (get().phase !== 'ready') return;
        try {
            await engine().reset();
            set({ messages: [], error: null });
        } catch (error) {
            set({ error: reason(error) });
        }
    },

    close: async () => {
        if (get().phase === 'closed' || get().phase === 'closing') return;
        set({ phase: 'closing' });
        try {
            await engine().close();
            set({ phase: 'closed', messages: [] });
        } catch (error) {
            set({ phase: 'closed', error: reason(error) });
        }
    },

    watchDownload: () => {
        const native = engine();
        const take = (download: OfflineDownloadState) => set({ download, eta: eta.update(download, Date.now()) });
        try {
            take(native.downloadState());
            set({ free: native.freeSpace(), copied: native.copiedModelFolder() });
        } catch (error) {
            set({ error: reason(error) });
        }
        const events = native.addListener('onDownload', (download) => {
            const before = get().download?.phase;
            take(download);
            // Free space moves only when files land or go; read it again on each change of phase.
            if (before !== download.phase) {
                try {
                    set({ free: native.freeSpace(), copied: native.copiedModelFolder() });
                } catch (error) {
                    set({ error: reason(error) });
                }
            }
        });
        return () => events.remove();
    },

    startDownload: async () => {
        set({ error: null });
        try {
            await engine().startDownload(MODEL_PLAN);
        } catch (error) {
            set({ error: messageOf(error) });
        }
    },

    pauseDownload: async () => {
        try {
            await engine().pauseDownload();
        } catch (error) {
            set({ error: messageOf(error) });
        }
    },

    importCopiedFolder: async () => {
        set({ error: null });
        try {
            await engine().importCopiedFolder(MODEL_PLAN);
            set({ imported: true });
        } catch (error) {
            set({ error: messageOf(error) });
        }
        get().lookForCopied();
    },

    lookForCopied: () => {
        try {
            set({ copied: engine().copiedModelFolder() });
        } catch (error) {
            set({ error: reason(error) });
        }
    },

    deleteDownload: async () => {
        await get().close();
        try {
            await engine().deleteDownload();
            set({ free: engine().freeSpace(), imported: false });
        } catch (error) {
            set({ error: messageOf(error) });
        }
    },

    newChat: async () => {
        const { phase, messages } = get();
        if (messages.length === 0) return;
        if (phase === 'ready') return get().reset();
        if (phase === 'closed') set({ messages: [] });
    },
}));

/** Reads the saved switch; a build without the engine never touches storage for it. */
export function hydrateOfflineStore(): Promise<void> {
    if (!offlineEngineAvailable() || useOfflineStore.getState().hydrated) return Promise.resolve();
    return AsyncStorage.getItem(ENABLED_KEY)
        .then((raw) => useOfflineStore.setState({ enabled: raw === '1', hydrated: true }))
        .catch((err: unknown) => {
            console.error(`Could not read the offline engine switch; it stays off: ${err instanceof Error ? err.message : String(err)}`);
            useOfflineStore.setState({ hydrated: true });
        });
}
