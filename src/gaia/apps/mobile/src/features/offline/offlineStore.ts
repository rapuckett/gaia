// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { offlineEngine, type OfflineEngineNative, type OfflineModelStatus, type OfflineRunRecord } from '../../../optional-modules/gaia-offline-engine';
import { loadOptions, MAX_REPLY_TOKENS, TEMPERATURE } from './engineConfig';

const ENABLED_KEY = 'gaia.mobile.offlineEngine.enabled';

/** Only an iOS build made with GAIA_OFFLINE_ENGINE=1 links the engine; every other build shows nothing of it. */
export function offlineEngineAvailable(): boolean {
    return offlineEngine() !== null;
}

function engine(): OfflineEngineNative {
    const native = offlineEngine();
    if (!native) throw new Error('This build has no offline engine. Build with GAIA_OFFLINE_ENGINE=1; see optional-modules/gaia-offline-engine/README.md.');
    return native;
}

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
    /** A folder the developer chose instead of the default one; null uses Documents/OfflineModels. */
    folderOverride: string | null;
    phase: OfflinePhase;
    error: string | null;
    messages: OfflineMessage[];
    lastRun: OfflineRunRecord | null;
    setEnabled(on: boolean): Promise<void>;
    setFolderOverride(path: string | null): void;
    modelFolder(): string;
    modelStatus(): OfflineModelStatus;
    load(): Promise<void>;
    send(text: string): Promise<void>;
    stop(): void;
    reset(): Promise<void>;
    close(): Promise<void>;
}

let nextId = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(nextId++).toString(36)}`;

function reason(error: unknown): string {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && error.code) return error.code;
    return error instanceof Error ? error.message : String(error);
}

export const useOfflineStore = create<OfflineState>((set, get) => ({
    enabled: false,
    hydrated: false,
    folderOverride: null,
    phase: 'closed',
    error: null,
    messages: [],
    lastRun: null,

    setEnabled: async (on) => {
        set({ enabled: on });
        if (!on) await get().close();
        try {
            await AsyncStorage.setItem(ENABLED_KEY, on ? '1' : '0');
        } catch (error) {
            set({ error: reason(error) });
        }
    },

    setFolderOverride: (path) => set({ folderOverride: path && path.trim() ? path.trim() : null }),

    modelFolder: () => get().folderOverride ?? engine().defaultModelFolder(),

    modelStatus: () => engine().modelStatus(get().modelFolder()),

    load: async () => {
        if (get().phase !== 'closed') return;
        set({ phase: 'loading', error: null });
        try {
            await engine().load(loadOptions(get().modelFolder()));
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
