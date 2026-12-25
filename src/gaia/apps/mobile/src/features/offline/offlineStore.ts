// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { type EventSubscription } from 'expo';
import { useSyncExternalStore } from 'react';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';
import { create } from 'zustand';

import { STALL_STUCK_S } from '@webui/components/setup/format';

import {
    offlineEngine,
    type OfflineDownloadEvent,
    type OfflineDownloadNotice,
    type OfflineDownloadPlan,
    type OfflineDownloadState,
    type OfflineEngineNative,
    type OfflineEngineSettings,
    type OfflineModelStatus,
    type OfflineRunRecord,
    type OfflineSuspectedCrash,
} from '../../../optional-modules/gaia-offline-engine';
import { OfflineEta } from './downloadText';
import { type DeviceFacts, modelFit } from './deviceFit';
import { expoNotifier, type NotifyAnswer, type OfflineNotifier } from './downloadNotify';
import { loadOptions, MAX_REPLY_TOKENS, TEMPERATURE } from './engineConfig';
import { inDemo } from '@/state/demo';

import { defaultModelKey, isModelKey, isOffered, modelKeyForFolder, OFFLINE_MODEL_KEYS, OFFLINE_MODELS, offeredModelKeys, type OfflineModelEntry, type OfflineModelKey } from './modelFiles';

const MODEL_KEY = 'gaia.mobile.offlineEngine.model';

// The dev gallery's stand-in for the native module; null everywhere else.
let galleryEngine: OfflineEngineNative | null = null;
const galleryListeners = new Set<() => void>();

/** Drives the offline screens with a fake engine in `/dev/offline` scenes; null puts the real module back. */
export function setGalleryOfflineEngine(native: OfflineEngineNative | null): void {
    stopFollowingDownloads();
    galleryEngine = native;
    galleryListeners.forEach((listener) => listener());
}

/** The store's one subscription to the engine's download events, made by followDownloads and kept until the engine changes. */
interface Following {
    native: OfflineEngineNative;
    events: EventSubscription;
    app: NativeEventSubscription;
    ticker: ReturnType<typeof setInterval> | null;
    /** The app is in the background, where nothing is drawn and no wait for a stall counts. */
    away: boolean;
}

let following: Following | null = null;

/** Stops following the downloads, for a gallery engine swap or a test's end; the next followDownloads starts again. */
export function stopFollowingDownloads(): void {
    if (!following) return;
    following.events.remove();
    following.app.remove();
    if (following.ticker) clearInterval(following.ticker);
    following = null;
    OFFLINE_MODEL_KEYS.forEach((key) => (lastMove[key] = null));
}

const subscribeGallery = (listener: () => void) => {
    galleryListeners.add(listener);
    return () => void galleryListeners.delete(listener);
};

let notifierOverride: OfflineNotifier | null = null;

/** Gallery scenes and tests answer the notification question themselves; null puts expo-notifications back. */
export function setOfflineNotifier(notifier: OfflineNotifier | null): void {
    notifierOverride = notifier;
}

const notifier = (): OfflineNotifier => notifierOverride ?? expoNotifier;

/** True while a gallery scene's fake engine stands in for the native module. */
export function useGalleryOfflineEngineSet(): boolean {
    return useSyncExternalStore(subscribeGallery, () => galleryEngine !== null);
}

function currentEngine(): OfflineEngineNative | null {
    return galleryEngine ?? offlineEngine();
}

/** Only an iOS build made with GAIA_OFFLINE_ENGINE=1 links the engine. */
export function offlineEngineLinked(): boolean {
    return currentEngine() !== null;
}

/** Whether the app shows on-device chat: never without the engine, and not in the demo, whose chats are all samples. */
export function offlineEngineAvailable(): boolean {
    return offlineEngineLinked() && !inDemo();
}

function engine(): OfflineEngineNative {
    const native = currentEngine();
    if (!native) throw new Error('This build has no offline engine. Build with GAIA_OFFLINE_ENGINE=1; see optional-modules/gaia-offline-engine/README.md.');
    return native;
}

/** The engine itself, for the eval runner's turns; throws, naming the build flag, in a build without it. */
export function offlineNative(): OfflineEngineNative {
    return engine();
}

const etas: Record<OfflineModelKey, OfflineEta> = { small: new OfflineEta(), large: new OfflineEta() };

/** A running download that has received nothing for this long says so, with Retry. */
export const STALL_MS = STALL_STUCK_S * 1000;
const STALL_TICK_MS = 5_000;

/** When each model's download last moved; time the app spent away never counts. */
const lastMove: Record<OfflineModelKey, { bytes: number; at: number } | null> = { small: null, large: null };

/** True when this download has sat still for STALL_MS; any new byte or change of phase starts the wait again. */
function trackStall(key: OfflineModelKey, download: OfflineDownloadState, now: number): boolean {
    if (download.phase !== 'downloading') {
        lastMove[key] = null;
        return false;
    }
    const last = lastMove[key];
    if (!last || download.receivedBytes > last.bytes) {
        lastMove[key] = { bytes: download.receivedBytes, at: now };
        return false;
    }
    return now - last.at >= STALL_MS;
}

/** One model's download, its estimate and its copied folder: each model keeps its own. */
export interface OfflineModelState {
    /** The model download as the engine last said; null until read. */
    download: OfflineDownloadState | null;
    /** Seconds left, once the download has run steadily for a minute. */
    eta: number | null;
    /** The model folder Finder copied into the app's Documents, while it waits to be used; null when there is none. */
    copied: string | null;
    /** True once the model folder in place came from a Finder copy rather than a download. */
    imported: boolean;
    /** Downloading, but nothing has arrived for STALL_MS while the app was open. */
    stalled: boolean;
}

const emptyModel = (): OfflineModelState => ({ download: null, eta: null, copied: null, imported: false, stalled: false });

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
    hydrated: boolean;
    phase: OfflinePhase;
    error: string | null;
    messages: OfflineMessage[];
    lastRun: OfflineRunRecord | null;
    /** The step the last offline run died in, while that is the run log's newest entry. */
    crash: OfflineSuspectedCrash | null;
    /** The model the picker is on, and the card follows. Saved on this phone. */
    selected: OfflineModelKey;
    /** The model in memory, or loading into it; null while none is. */
    loaded: OfflineModelKey | null;
    models: Record<OfflineModelKey, OfflineModelState>;
    /** What this phone has: memory read from the native side, and the free space where the models go. */
    device: DeviceFacts;
    /** Whether a finished or failed download can notify; null until read, and while the phone has never been asked. */
    notify: NotifyAnswer | null;
    /**
     * Starts a new chat on this phone with this model: unloads another, clears the last conversation, loads it, then sends
     * `first` once it is ready. Nothing from a PC chat is ever passed in.
     */
    begin(key: OfflineModelKey, first?: string): Promise<void>;
    /** Moves the picker; never moves while a model is loading or loaded, and never loads or downloads anything. */
    select(key: OfflineModelKey): void;
    modelFolder(key?: OfflineModelKey): string;
    modelStatus(key?: OfflineModelKey): OfflineModelStatus;
    /** runs.jsonl as a file:// URL, or null before the first run wrote to it. */
    runLogUrl(): string | null;
    /** Reads whether the last run died mid-step, for the offline screen to say so. */
    readCrash(): void;
    /**
     * Loads a model (the selected one unless told), after unloading any other. A phone that can't hold it is left as it is,
     * with its figures refreshed for the card to say why. `overrides` replaces engine switches for this load (the smoke run's A/B settings).
     */
    load(overrides?: OfflineEngineSettings, key?: OfflineModelKey): Promise<void>;
    /**
     * Loads a downloaded model ahead of a first message, so that message doesn't wait on the load. Idempotent; never
     * touches a conversation, and a model warmed this way unloads when the app goes to the background or iOS warns of memory.
     */
    warm(key: OfflineModelKey): Promise<void>;
    /** Unloads a model that warm loaded while no conversation is in it; a chat under way, or a model loaded by hand, stays. */
    releaseIdle(): Promise<void>;
    send(text: string): Promise<void>;
    stop(): void;
    reset(): Promise<void>;
    close(): Promise<void>;
    /**
     * Reads every model's download, free space and the phone's memory again, and makes sure the store follows the
     * downloads. Following outlives the screen that asked, so leaving a screen never stops or hides a download.
     */
    followDownloads(): void;
    /** Starts or resumes, then asks to notify when it ends (iOS shows its question once); `notice` is that notification's words. */
    startDownload(key?: OfflineModelKey, notice?: OfflineDownloadNotice): Promise<void>;
    pauseDownload(key?: OfflineModelKey): Promise<void>;
    /** A stopped download resumes; a stalled one is stopped and resumed from its resume data. */
    retryDownload(key?: OfflineModelKey, notice?: OfflineDownloadNotice): Promise<void>;
    /** Reads, without asking, whether a finished download can notify. */
    readNotify(): void;
    /** Marks a download that has sat still for STALL_MS; the follower calls it every few seconds while one runs. Only news from the engine clears it. */
    checkStalls(now?: number): void;
    /** "Use the copied model folder": moves it into place, then checks it as a download is checked. */
    importCopiedFolder(key?: OfflineModelKey): Promise<void>;
    /** Looks for the copied folder again, for once the copy has finished. */
    lookForCopied(key?: OfflineModelKey): void;
    /** Cancel, or Delete the model: unloads it first when it is the one loaded, then deletes its files and resume data. */
    deleteDownload(key?: OfflineModelKey): Promise<void>;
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

/** Patches one model's slice, leaving the other's as it is. */
function patchModel(key: OfflineModelKey, patch: Partial<OfflineModelState>) {
    return (s: OfflineState) => ({ models: { ...s.models, [key]: { ...s.models[key], ...patch } } });
}

/** A model whose pin is incomplete can't be fetched; say which part is missing instead of sending the native side a plan it refuses. */
function planOf(model: OfflineModelEntry): OfflineDownloadPlan {
    if (!model.plan) {
        throw new Error(`The ${model.name} download isn't pinned: its repo, revision, file, size or sha256 is cleared in SMALL_MODEL_PIN (modelFiles.ts).`);
    }
    return model.plan;
}

/** One line splitting a phone turn's wait, for the device log: what Rich feels as "the response takes a while". */
export function turnTimingLine(loadWaitSeconds: number, run: OfflineRunRecord): string {
    const s = (n: number | null) => (n === null ? 'unknown' : `${n.toFixed(1)} s`);
    const firstWord = run.ttftSeconds === null ? null : loadWaitSeconds + run.ttftSeconds;
    return (
        `GAIA phone turn (${run.model}): model load waited ${s(loadWaitSeconds)}, prompt read ${s(run.prefillSeconds)} ` +
        `(${run.promptTokens} tokens), first word after ${s(firstWord)}, ${run.generated} tokens written in ${s(run.decodeSeconds)}`
    );
}

// Release a warmed model when iOS may need its memory; listened to from the first warm-up on.
let idleRelease: NativeEventSubscription[] | null = null;

function armIdleRelease(): void {
    if (idleRelease) return;
    const release = () => void useOfflineStore.getState().releaseIdle();
    idleRelease = [
        AppState.addEventListener('change', (state) => {
            if (state === 'background') release();
        }),
        // react-native-web has no memory warning, and returns no subscription for it.
        ...(Platform.OS === 'web' ? [] : [AppState.addEventListener('memoryWarning', release)]),
    ];
}

/** Stops listening for the background and memory warnings, for a test's end. */
export function stopIdleRelease(): void {
    idleRelease?.forEach((sub) => sub.remove());
    idleRelease = null;
}

export const useOfflineStore = create<OfflineState>((set, get) => {
    const native = () => engine();
    // The load or unload under way, for a first message to wait on rather than be dropped.
    let settling: Promise<void> | null = null;
    const track = (work: Promise<void>): Promise<void> => {
        settling = work;
        return work.finally(() => {
            if (settling === work) settling = null;
        });
    };
    // The model warm loaded, until another load replaces it.
    let warmed: OfflineModelKey | null = null;

    /** Reads what this phone has; each figure is read apart so one that fails doesn't hide the rest. */
    const readDevice = (): void => {
        const facts: DeviceFacts = { physicalBytes: null, availableBytes: null, freeBytes: null };
        const failures: string[] = [];
        const read = (name: keyof DeviceFacts, measure: () => number) => {
            try {
                facts[name] = measure();
            } catch (error) {
                failures.push(reason(error));
            }
        };
        read('physicalBytes', () => native().physicalMemory());
        read('availableBytes', () => native().telemetry().availableBytes);
        read('freeBytes', () => native().freeSpace());
        set({ device: facts, ...(failures.length > 0 ? { error: failures.join('; ') } : {}) });
    };

    const readFree = (): void => {
        try {
            set((s) => ({ device: { ...s.device, freeBytes: native().freeSpace() } }));
        } catch (error) {
            set({ error: reason(error) });
        }
    };

    const readCopied = (key: OfflineModelKey): void => {
        try {
            set(patchModel(key, { copied: native().copiedModelFolder(OFFLINE_MODELS[key].folder) }));
        } catch (error) {
            set({ error: reason(error) });
        }
    };

    const take = (key: OfflineModelKey, download: OfflineDownloadState, now = Date.now()) =>
        set(patchModel(key, { download, eta: etas[key].update(download, now), stalled: trackStall(key, download, now) }));

    const downloading = () => OFFLINE_MODEL_KEYS.some((key) => get().models[key].download?.phase === 'downloading');

    const disarmTicker = () => {
        if (following?.ticker) clearInterval(following.ticker);
        if (following) following.ticker = null;
    };

    /** Checks for a stall every few seconds while a download runs and the app is open; stops itself when none runs. */
    const armTicker = () => {
        if (!following || following.away || following.ticker || !downloading()) return;
        const ticker = setInterval(() => {
            get().checkStalls();
            if (!downloading()) disarmTicker();
        }, STALL_TICK_MS);
        // Node's timers (Jest) have unref; the check alone must never keep a test run open.
        (ticker as { unref?: () => void }).unref?.();
        following.ticker = ticker;
    };

    return {
        hydrated: false,
        phase: 'closed',
        error: null,
        messages: [],
        lastRun: null,
        crash: null,
        selected: defaultModelKey(),
        loaded: null,
        models: { small: emptyModel(), large: emptyModel() },
        device: { physicalBytes: null, availableBytes: null, freeBytes: null },
        notify: null,

        begin: async (key, first) => {
            if (!isOffered(key)) {
                set({ error: `${OFFLINE_MODELS[key].name} isn't available in this version of GAIA yet. Choose another model.` });
                return;
            }
            const sentAt = Date.now();
            // A warm-up still loading: the message waits for it instead of being dropped.
            if ((get().phase === 'loading' || get().phase === 'closing') && settling) await settling;
            if (get().phase === 'loading' || get().phase === 'closing' || get().phase === 'replying') return;
            if (get().loaded !== null && get().loaded !== key) await get().close();
            if (get().phase === 'ready') await get().reset();
            else set({ messages: [] });
            if (get().selected !== key) {
                set({ selected: key });
                AsyncStorage.setItem(MODEL_KEY, key).catch((error: unknown) => set({ error: reason(error) }));
            }
            await get().load(undefined, key);
            const text = first?.trim();
            if (!text || get().phase !== 'ready') return;
            const loadWait = (Date.now() - sentAt) / 1000;
            await get().send(text);
            const run = get().lastRun;
            if (run) console.info(turnTimingLine(loadWait, run));
        },

        select: (key) => {
            if (get().phase !== 'closed' || get().selected === key || !isOffered(key)) return;
            set({ selected: key, error: null });
            AsyncStorage.setItem(MODEL_KEY, key).catch((error: unknown) => set({ error: reason(error) }));
        },

        modelFolder: (key = get().selected) => native().defaultModelFolder(OFFLINE_MODELS[key].folder),

        modelStatus: (key = get().selected) => native().modelStatus(get().modelFolder(key)),

        runLogUrl: () => native().runLogUrl(),

        readCrash: () => {
            try {
                set({ crash: native().lastCrash() });
            } catch (error) {
                set({ error: reason(error) });
            }
        },

        load: async (overrides, key = get().selected) => {
            if (get().phase === 'loading' || get().phase === 'closing' || get().phase === 'replying') return;
            if (get().phase === 'ready') {
                if (get().loaded === key) return;
                // One model in memory at a time: loading the other unloads this one first.
                await get().close();
                if (get().phase !== 'closed') return;
            }
            const model = OFFLINE_MODELS[key];
            // The phone's memory moves: read it again, and leave a model it can't hold alone for the card to explain.
            readDevice();
            const { device, models } = get();
            const fit = modelFit(model, { ...device, freeBytes: null }, models[key].download);
            if (!fit.ok) return;
            set({ phase: 'loading', loaded: key, error: null, crash: null });
            warmed = null;
            await track(
                (async () => {
                    try {
                        await native().load(loadOptions(model, get().modelFolder(key), overrides));
                        set({ phase: 'ready' });
                    } catch (error) {
                        set({ phase: 'closed', loaded: null, error: reason(error) });
                    }
                })(),
            );
        },

        warm: async (key) => {
            const { phase, loaded, messages, models } = get();
            if (!isOffered(key) || messages.length > 0 || models[key].download?.phase !== 'ready') return;
            if (phase !== 'closed' && !(phase === 'ready' && loaded !== key)) return;
            armIdleRelease();
            // One model in memory at a time: the other one goes before this one loads.
            if (phase === 'ready') {
                await get().close();
                if (get().phase !== 'closed') return;
            }
            await get().load(undefined, key);
            const { error } = get();
            if (get().phase === 'ready' && get().loaded === key) warmed = key;
            else if (get().phase === 'closed' && error) console.warn(`Could not load ${OFFLINE_MODELS[key].name} ahead of the first message (${error}); it loads when the message is sent.`);
        },

        releaseIdle: async () => {
            if (get().phase === 'ready' && get().messages.length === 0 && warmed !== null && warmed === get().loaded) await get().close();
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
            const engineNative = native();
            const pieces = engineNative.addListener('onPiece', (event) => {
                if (event.runId === runId) patchReply((m) => ({ text: m.text + event.text }));
            });
            try {
                const run = await engineNative.chat(runId, message, { maxNew: MAX_REPLY_TOKENS, temperature: TEMPERATURE });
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
            if (get().phase === 'replying') native().stop();
        },

        reset: async () => {
            if (get().phase !== 'ready') return;
            try {
                await native().reset();
                set({ messages: [], error: null });
            } catch (error) {
                set({ error: reason(error) });
            }
        },

        close: async () => {
            if (get().phase === 'closed' || get().phase === 'closing') return;
            set({ phase: 'closing' });
            await track(
                (async () => {
                    try {
                        await native().close();
                        set({ phase: 'closed', loaded: null, messages: [] });
                    } catch (error) {
                        set({ phase: 'closed', loaded: null, error: reason(error) });
                    }
                })(),
            );
        },

        followDownloads: () => {
            const engineNative = native();
            if (following?.native !== engineNative) {
                stopFollowingDownloads();
                const events = engineNative.addListener('onDownload', (event: OfflineDownloadEvent) => {
                    const key = modelKeyForFolder(event.model);
                    if (!key) return;
                    const before = get().models[key].download?.phase;
                    take(key, event);
                    // Free space moves only when files land or go; read it again on each change of phase.
                    if (before !== event.phase) {
                        readFree();
                        readCopied(key);
                    }
                    armTicker();
                });
                const app = AppState.addEventListener('change', (state) => {
                    if (!following) return;
                    following.away = state !== 'active';
                    if (following.away) return disarmTicker();
                    // Back from the background: progress is read afresh, and the stall wait starts again from now.
                    OFFLINE_MODEL_KEYS.forEach((key) => (lastMove[key] = null));
                    get().followDownloads();
                });
                following = { native: engineNative, events, app, ticker: null, away: false };
            }
            readDevice();
            for (const key of OFFLINE_MODEL_KEYS) {
                try {
                    take(key, engineNative.downloadState(OFFLINE_MODELS[key].folder));
                } catch (error) {
                    set({ error: reason(error) });
                }
                readCopied(key);
            }
            armTicker();
        },

        startDownload: async (key = get().selected, notice) => {
            set({ error: null });
            try {
                await native().startDownload(OFFLINE_MODELS[key].folder, planOf(OFFLINE_MODELS[key]), ...(notice ? [notice] : []));
            } catch (error) {
                set({ error: messageOf(error) });
                return;
            }
            get().followDownloads();
            // Asked once the download runs, so the question never holds it up; a refusal leaves it running.
            if (get().notify?.state !== 'granted') set({ notify: await notifier().ask() });
        },

        readNotify: () => {
            void notifier()
                .read()
                .then((notify) => set({ notify }));
        },

        retryDownload: async (key = get().selected, notice) => {
            set({ error: null });
            const { download, stalled } = get().models[key];
            if (download?.phase === 'downloading' && stalled) await get().pauseDownload(key);
            if (get().error) return;
            set(patchModel(key, { stalled: false }));
            lastMove[key] = null;
            await get().startDownload(key, notice);
        },

        // Only ever marks a stall: what clears one is news from the engine (take), which this can't have.
        checkStalls: (now = Date.now()) => {
            for (const key of OFFLINE_MODEL_KEYS) {
                const { download, stalled } = get().models[key];
                if (!download || stalled) continue;
                if (trackStall(key, download, now)) set(patchModel(key, { stalled: true }));
            }
        },

        pauseDownload: async (key = get().selected) => {
            try {
                await native().pauseDownload(OFFLINE_MODELS[key].folder);
            } catch (error) {
                set({ error: messageOf(error) });
            }
        },

        importCopiedFolder: async (key = get().selected) => {
            set({ error: null });
            try {
                await native().importCopiedFolder(OFFLINE_MODELS[key].folder, planOf(OFFLINE_MODELS[key]));
                set(patchModel(key, { imported: true }));
            } catch (error) {
                set({ error: messageOf(error) });
            }
            get().lookForCopied(key);
        },

        lookForCopied: (key = get().selected) => readCopied(key),

        deleteDownload: async (key = get().selected) => {
            // Only the loaded model is in the way; deleting another leaves the chat alone.
            if (get().loaded === key) await get().close();
            try {
                await native().deleteDownload(OFFLINE_MODELS[key].folder);
                readFree();
                set(patchModel(key, { imported: false }));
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
    };
});

/** From app start, so a download is followed (its stalls, its end) whatever screen is open; a no-op without the engine. */
export function followOfflineDownloads(): void {
    if (offlineEngineAvailable()) useOfflineStore.getState().followDownloads();
}

/** Reads the saved model; a build without the engine never touches storage for it. */
export function hydrateOfflineStore(): Promise<void> {
    if (!offlineEngineAvailable() || useOfflineStore.getState().hydrated) return Promise.resolve();
    return AsyncStorage.getItem(MODEL_KEY)
        .then((model) => {
            const fallback = defaultModelKey();
            if (model !== null && !(isModelKey(model) && isOffered(model))) console.error(`The saved offline model "${model}" is not one this build offers; the picker starts on ${fallback}.`);
            useOfflineStore.setState({ selected: isModelKey(model) && isOffered(model) ? model : fallback, hydrated: true });
        })
        .catch((err: unknown) => {
            console.error(`Could not read the saved offline model; the picker starts on ${defaultModelKey()}: ${err instanceof Error ? err.message : String(err)}`);
            useOfflineStore.setState({ hydrated: true });
        });
}

/** True when this phone can run at least one offered on-device model; a figure not read yet never rules one out. */
export function someModelFits(state: Pick<OfflineState, 'device' | 'models'>): boolean {
    return offeredModelKeys().some((key) => modelFit(OFFLINE_MODELS[key], state.device, state.models[key].download).ok);
}

/** An offered model on this phone, ready to load: the selected one first. */
export function downloadedModel(state: Pick<OfflineState, 'selected' | 'models'>): OfflineModelKey | null {
    if (isOffered(state.selected) && state.models[state.selected].download?.phase === 'ready') return state.selected;
    return offeredModelKeys().find((key) => state.models[key].download?.phase === 'ready') ?? null;
}

/** The Small model's download, finished or not, while the build doesn't offer it: kept, unused, until the person deletes it. */
export function withdrawnSmallDownload(state: Pick<OfflineState, 'models'>): OfflineDownloadState | null {
    const download = state.models.small.download;
    return !isOffered('small') && download && download.phase !== 'none' ? download : null;
}
