// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { shortModelName } from '@webui/utils/modelList.core';

import type { ActiveModel, AddFileOptions, GaiaClient, RequestOptions, Session } from '@/api/client.types';
import { SEND_HEADER_TIMEOUT_MS } from '@/api/constants';
import { GaiaApiError, GaiaConsentDeclinedError, GaiaMemoryLocalOnlyError, GaiaStreamTimeoutError } from '@/api/errors';
import { allowCloud, isCloudAllowed, loadCloudConsent } from '@/state/cloudConsent';
import { askConsent, holdForConsent, isOwnServer, isUnplacedServer, type Adding, type ConsentSubject, type ModelPlace, type ProviderNetwork } from '@/state/cloudConsentPrompt';
import { pcOf, useConnectionStore } from '@/state/connection';

const modelName = (model: string | null | undefined): string | null => (model ? shortModelName(model) : null);

/** Fields a newer PC adds; one that is missing means it can't tell. */
interface ReportedNetwork {
    inference_provider_network?: ProviderNetwork;
}
type ReportedActive = ActiveModel &
    ReportedNetwork & {
        inference_provider?: string | null;
        inference_provider_name?: string | null;
        /** Where images and scanned pages are read: true when they may leave the PC. */
        images_remote?: boolean | null;
        images_provider?: string | null;
        images_provider_name?: string | null;
        images_provider_network?: ProviderNetwork;
    };

/** Where a chat's next turn is answered, from the PC's own record of the chat. */
export function placeOfChat(session: Session & ReportedNetwork): ModelPlace {
    if (session.inference_remote === false) return { where: 'local' };
    if (session.inference_remote !== true) return { where: 'unknown' };
    const provider = session.inference_provider || null;
    return {
        where: 'cloud',
        provider,
        name: session.inference_provider_name || provider,
        model: modelName(session.effective_model),
        network: session.inference_provider_network ?? null,
    };
}

/** Where a job outside any chat runs: on the PC's chosen model. */
export function placeOfActive(active: ReportedActive): ModelPlace {
    // `remote` alone never means local: it is also false when the PC isn't sure.
    if (!active.remote && active.inference_remote !== true) return active.inference_remote === false ? { where: 'local' } : { where: 'unknown' };
    const model = active.display_name || modelName(active.model);
    const network = active.inference_provider_network ?? null;
    if (active.inference_provider !== undefined) {
        const provider = active.inference_provider || null;
        return { where: 'cloud', provider, name: active.inference_provider_name || provider, model, network };
    }
    // An older PC: a provider the person added has no id of its own here; its models carry it as their prefix.
    const prefix = active.model?.includes('.') ? active.model.slice(0, active.model.indexOf('.')) : null;
    const provider = (active.provider !== 'local' ? active.provider : prefix) || null;
    return { where: 'cloud', provider, name: active.provider_name || provider, model, network };
}

/** Where the images and scanned pages of an added file are read, which can be another model than the chat's. */
export function placeOfImages(active: ReportedActive): ModelPlace {
    if (active.images_remote === false) return { where: 'local' };
    if (active.images_remote === true) {
        const provider = active.images_provider || null;
        return { where: 'cloud', provider, name: active.images_provider_name || provider, model: null, network: active.images_provider_network ?? null };
    }
    // The PC can't tell: a cloud chat model is the likely reader, and a local one proves nothing.
    const place = placeOfActive(active);
    return place.where === 'cloud' ? place : { where: 'unknown' };
}

/** What a yes is remembered under; null when it can't be. A server the person added is not the same place once the PC reports it somewhere else. */
export function rememberedAs(place: ModelPlace): string | null {
    if (place.where !== 'cloud' || !place.provider) return null;
    if (isOwnServer(place.network)) return `${place.provider}@${place.network}`;
    return isUnplacedServer(place) ? `${place.provider}@unplaced` : place.provider;
}

const identity = (place: Exclude<ModelPlace, { where: 'local' }>): string =>
    place.where === 'unknown' ? 'unknown' : place.provider ? `provider:${rememberedAs(place)}` : `unnamed:${place.name ?? ''}`;

interface BatchAnswer {
    key: string;
    agreed: string | null;
    declined: boolean;
}
const batches = new WeakMap<object, BatchAnswer>();
let batchCount = 0;

/** The answer shared by one add's files; a call that names no batch is its own. */
function batchAnswer(batch: object = {}): BatchAnswer {
    const known = batches.get(batch);
    if (known) return known;
    const fresh = { key: `file${++batchCount}`, agreed: null, declined: false };
    batches.set(batch, fresh);
    return fresh;
}

async function inTime<T>(read: (options: RequestOptions) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const controller = new AbortController();
    let late = false;
    const limit = setTimeout(() => {
        late = true;
        controller.abort();
    }, SEND_HEADER_TIMEOUT_MS);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    try {
        return await read({ signal: controller.signal });
    } catch (err) {
        if (late) throw new GaiaStreamTimeoutError('send', SEND_HEADER_TIMEOUT_MS);
        throw err;
    } finally {
        clearTimeout(limit);
        signal?.removeEventListener('abort', abort);
    }
}

/**
 * The PC's client with one rule in front of every call that hands a model something: a provider outside GAIA
 * gets it only once the person allowed that provider for this PC. Every such call goes through here, whatever screen,
 * queue or voice turn it comes from, so a new way to send needs no check of its own. `pc` is the PC's key (`pcOf`).
 */
export function withCloudConsent(client: GaiaClient, pc: string): GaiaClient {
    /** Resolves once the call may go; rejects with GaiaConsentDeclinedError, or the read's own failure. `scope` is what an answer that isn't remembered covers. */
    async function clear(
        about: ConsentSubject,
        scope: string,
        read: (options: RequestOptions) => Promise<ModelPlace>,
        signal?: AbortSignal,
        batch: Pick<BatchAnswer, 'agreed' | 'declined'> = { agreed: null, declined: false },
        whatIsAdded?: () => Promise<Adding | undefined>,
    ): Promise<void> {
        const declined = () => new GaiaConsentDeclinedError(about);
        if (batch.declined) throw declined();
        await loadCloudConsent();
        // Read again after every yes: the model may have changed on the PC while the sheet was open.
        for (;;) {
            const place = await inTime(read, signal);
            const adding = place.where === 'unknown' ? await whatIsAdded?.() : undefined;
            if (signal?.aborted || pcOf(useConnectionStore.getState().connection) !== pc) throw declined();
            if (place.where === 'local') return;
            const id = identity(place);
            const remembered = rememberedAs(place);
            if (remembered ? isCloudAllowed(pc, remembered) : batch.agreed === id) return;
            // An unnamed place is asked for each chat, job or batch of files on its own; a named provider's answer covers them all.
            if (!(await askConsent({ key: remembered ? id : `${id}:${scope}`, about, place, adding }, signal))) {
                batch.declined = true;
                throw declined();
            }
            batch.agreed = id;
            if (remembered && place.where === 'cloud') await allowCloud(pc, remembered, place.name ?? remembered);
        }
    }

    const readChat = (sessionId: string) => async (options: RequestOptions) => placeOfChat(await client.getSession(sessionId, options));
    const forChat = (sessionId: string, options?: RequestOptions) => clear('chat', sessionId, readChat(sessionId), options?.signal);
    const forJob = (options?: RequestOptions) => clear('job', 'job', async (o) => placeOfActive(await client.getActiveModel(o)), options?.signal);
    const forFile = (options: AddFileOptions | undefined, adding: () => Promise<Adding | undefined>) => {
        const batch = batchAnswer(options?.batch);
        return clear('file', batch.key, async (o) => placeOfImages(await client.getActiveModel(o)), options?.signal, batch, adding);
    };
    const picked = (options?: AddFileOptions) => async (): Promise<Adding | undefined> => {
        const files = options?.batch?.files;
        return files === undefined ? undefined : files === 1 ? 'file' : 'files';
    };
    /** Only the PC knows whether a typed path is a folder: it lists one, and answers 404 for anything else. Not knowing only makes the question less exact. */
    const typed = (path: string, sessionId: string, options?: AddFileOptions) => async (): Promise<Adding | undefined> => {
        if (options?.batch?.files !== undefined) return picked(options)();
        try {
            await inTime((o) => client.browseFiles(sessionId, path, o), options?.signal);
            return 'folder';
        } catch (err) {
            return err instanceof GaiaApiError && err.status === 404 ? 'file' : undefined;
        }
    };

    /** Memory cleanup reads older chats, which are promised to stay on the PC: refused, never asked about, whatever was allowed. */
    const forMemory = async (options?: RequestOptions) => {
        const place = await inTime(async (o) => placeOfActive(await client.getActiveModel(o)), options?.signal);
        if (options?.signal?.aborted || pcOf(useConnectionStore.getState().connection) !== pc) throw new GaiaConsentDeclinedError('job');
        if (place.where !== 'local') throw new GaiaMemoryLocalOnlyError();
    };

    /** Try again with another model: the PC allows one of its own, or the cloud model's own provider. */
    const readRetry = (sessionId: string, model: string) => async (options: RequestOptions): Promise<ModelPlace> => {
        const [local, session] = await Promise.all([client.listProviderModels('local', options), client.getSession(sessionId, options)]);
        if (local.models.some((m) => m.id === model)) return { where: 'local' };
        const place = placeOfChat(session);
        const same = place.where === 'cloud' && (session.effective_model === model || (!!place.provider && model.startsWith(`${place.provider}.`)));
        return same ? { ...place, model: modelName(model) } : { where: 'unknown' };
    };

    return {
        ...client,
        async *sendMessage(sessionId, message, options) {
            const release = holdForConsent(sessionId);
            try {
                await forChat(sessionId, options);
            } finally {
                release();
            }
            yield* client.sendMessage(sessionId, message, options);
        },
        async sendFollowUp(sessionId, text, options) {
            await forChat(sessionId, options);
            return client.sendFollowUp(sessionId, text, options);
        },
        async sendUserInput(request, options) {
            await forChat(request.session_id, options);
            return client.sendUserInput(request, options);
        },
        async retryWith(sessionId, messageId, model, options) {
            await clear('chat', sessionId, readRetry(sessionId, model), options?.signal);
            return client.retryWith(sessionId, messageId, model, options);
        },
        async uploadDocument(file, options) {
            await forFile(options, picked(options));
            return client.uploadDocument(file, options);
        },
        async uploadDocumentByPath(filepath, sessionId, options) {
            await forFile(options, typed(filepath, sessionId, options));
            return client.uploadDocumentByPath(filepath, sessionId, options);
        },
        async indexFolder(folderPath, recursive, sessionId, options) {
            await forFile(options, async () => 'folder');
            return client.indexFolder(folderPath, recursive, sessionId, options);
        },
        async reindexDocument(docId, options) {
            await forFile(options, async () => 'file');
            return client.reindexDocument(docId, options);
        },
        async createSchedule(request, options) {
            await forJob(options);
            return client.createSchedule(request, options);
        },
        async editSchedule(name, request, options) {
            await forJob(options);
            return client.editSchedule(name, request, options);
        },
        async runSchedule(name, options) {
            await forJob(options);
            return client.runSchedule(name, options);
        },
        async updateScheduleStatus(name, status, options) {
            if (status === 'active') await forJob(options);
            return client.updateScheduleStatus(name, status, options);
        },
        async automationAction(ref, action, options) {
            if (action === 'resume') await forJob(options);
            return client.automationAction(ref, action, options);
        },
        async createGoal(body, options) {
            await forJob(options);
            return client.createGoal(body, options);
        },
        async approveGoal(goalId, options) {
            await forJob(options);
            return client.approveGoal(goalId, options);
        },
        async retryGoal(goalId, options) {
            await forJob(options);
            return client.retryGoal(goalId, options);
        },
        async consolidateMemory(options) {
            await forMemory(options);
            return client.consolidateMemory(options);
        },
        async reconcileMemory(options) {
            await forMemory(options);
            return client.reconcileMemory(options);
        },
    };
}
