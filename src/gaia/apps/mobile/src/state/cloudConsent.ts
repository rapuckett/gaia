// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import type { ModelPlace } from './cloudConsentPrompt';

// The cloud providers the person allowed for each paired PC. Sent only to the PC they were given for, by id (`imageYeses`), and never logged.
const KEY = 'gaia:cloud-consent';

/** Provider names by provider id, by PC (`pcOf`). */
type Allowed = Readonly<Record<string, Readonly<Record<string, string>>>>;

interface CloudConsentState {
    allowed: Allowed;
    loaded: boolean;
    /** Providers that may read one chat's images, by PC and chat. Never saved, and never a yes to anything else. */
    imageReaders: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
    /** The cloud each PC last said reads its images, by PC; none once it said anything else. Never saved, and no yes. */
    lastImageCloud: Readonly<Record<string, CloudPlace>>;
}

type CloudPlace = Extract<ModelPlace, { where: 'cloud' }>;

export const useCloudConsentStore = create<CloudConsentState>(() => ({ allowed: {}, loaded: false, imageReaders: {}, lastImageCloud: {} }));

function parse(raw: string | null): Allowed {
    if (!raw) return {};
    const all: unknown = JSON.parse(raw);
    if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('not a list of allowed providers');
    const clean: Record<string, Record<string, string>> = {};
    for (const [pc, providers] of Object.entries(all)) {
        if (!providers || typeof providers !== 'object') continue;
        clean[pc] = Object.fromEntries(Object.entries(providers).filter((e): e is [string, string] => typeof e[1] === 'string'));
    }
    return clean;
}

let loading: Promise<void> | null = null;

/** Reads what was allowed on an earlier launch; an answer that can't be read counts as not given, so it is asked again. */
export function loadCloudConsent(): Promise<void> {
    loading ??= (async () => {
        let allowed: Allowed = {};
        try {
            allowed = parse(await AsyncStorage.getItem(KEY));
        } catch (err) {
            console.warn('Could not read which cloud providers were allowed; asking again', err);
        }
        useCloudConsentStore.setState({ allowed, loaded: true });
    })();
    return loading;
}

let writes: Promise<unknown> = Promise.resolve();

/** One change at a time, on the loaded list; rejects when it could not be saved, which `keepUnsaved` says still counts until the app closes. */
function change(edit: (allowed: Allowed) => Allowed, { keepUnsaved }: { keepUnsaved: boolean }): Promise<void> {
    const run = writes.then(async () => {
        await loadCloudConsent();
        const next = edit(useCloudConsentStore.getState().allowed);
        if (keepUnsaved) useCloudConsentStore.setState({ allowed: next });
        await AsyncStorage.setItem(KEY, JSON.stringify(next));
        if (!keepUnsaved) useCloudConsentStore.setState({ allowed: next });
    });
    writes = run.catch(() => undefined);
    return run;
}

const own = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
    record && Object.hasOwn(record, key) ? record[key] : undefined;

export function isCloudAllowed(pc: string, provider: string): boolean {
    return own(own(useCloudConsentStore.getState().allowed, pc), provider) !== undefined;
}

/** Whether the person let this provider read the images of this chat, since the app started. */
export function isImagesYesInChat(pc: string, chat: string, provider: string): boolean {
    return own(own(useCloudConsentStore.getState().imageReaders, pc), chat)?.includes(provider) ?? false;
}

/** What a PC takes in one message (`ChatRequest.images_allowed`). */
const MAX_YESES = 64;
const MAX_YES_LENGTH = 128;

/** Every provider that may read images in this chat: those with a yes in it, then those allowed for whole chats on this PC. */
export function imageYeses(pc: string, chat: string): string[] {
    const { allowed, imageReaders } = useCloudConsentStore.getState();
    const yeses = new Set([...(own(own(imageReaders, pc), chat) ?? []), ...Object.keys(own(allowed, pc) ?? {})]);
    return [...yeses].filter((key) => key.length <= MAX_YES_LENGTH).slice(0, MAX_YESES);
}

export function allowImagesInChat(pc: string, chat: string, provider: string): void {
    if (isImagesYesInChat(pc, chat, provider)) return;
    useCloudConsentStore.setState(({ imageReaders: all }) => ({
        imageReaders: { ...all, [pc]: { ...all[pc], [chat]: [...(own(all[pc], chat) ?? []), provider] } },
    }));
}

function forgetImageReaders(pc: string): void {
    useCloudConsentStore.setState(({ imageReaders: { [pc]: _gone, ...rest } }) => ({ imageReaders: rest }));
}

export function noteImageCloud(pc: string, place: CloudPlace | null): void {
    useCloudConsentStore.setState(({ lastImageCloud: { [pc]: _old, ...rest } }) => ({ lastImageCloud: place ? { ...rest, [pc]: place } : rest }));
}

/** For when the PC can't be asked right now. */
export function lastImageCloud(pc: string): CloudPlace | null {
    return own(useCloudConsentStore.getState().lastImageCloud, pc) ?? null;
}

/** Remembers a yes for this provider on this PC; one that can't be saved holds until the app closes. */
export async function allowCloud(pc: string, provider: string, name: string): Promise<void> {
    try {
        await change((all) => ({ ...all, [pc]: { ...all[pc], [provider]: name } }), { keepUnsaved: true });
    } catch (err) {
        console.warn('Could not save that a cloud provider was allowed; it is asked again at the next launch', err);
    }
}

/** "Ask again": rejects when it could not be saved, and the provider stays in the list to try again. */
export function forgetCloudProvider(pc: string, provider: string): Promise<void> {
    forgetImageReaders(pc);
    return change((all) => {
        const { [provider]: _gone, ...rest } = all[pc] ?? {};
        return { ...all, [pc]: rest };
    }, { keepUnsaved: false });
}

/** The PC was removed from this phone. Its answers stop counting even when that can't be saved: asking once more is the safe side. */
export function forgetPcConsent(pc: string): Promise<void> {
    forgetImageReaders(pc);
    noteImageCloud(pc, null);
    return change(({ [pc]: _gone, ...rest }) => rest, { keepUnsaved: true });
}

export function wipeCloudConsent(): Promise<void> {
    useCloudConsentStore.setState({ imageReaders: {}, lastImageCloud: {} });
    return change(() => ({}), { keepUnsaved: true });
}

/** Test seam: as at launch. */
export function resetCloudConsentForTest(): void {
    loading = null;
    writes = Promise.resolve();
    useCloudConsentStore.setState({ allowed: {}, loaded: false, imageReaders: {}, lastImageCloud: {} });
}
