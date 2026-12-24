// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { shortModelName } from '@webui/utils/modelList.core';

import type { ActiveModel, GaiaClient, RequestOptions, Session } from '@/api/client.types';
import { SEND_HEADER_TIMEOUT_MS } from '@/api/constants';
import { GaiaConsentDeclinedError, GaiaStreamTimeoutError } from '@/api/errors';
import { allowCloud, isCloudAllowed, loadCloudConsent } from '@/state/cloudConsent';
import { askConsent, holdForConsent, type ConsentSubject, type ModelPlace } from '@/state/cloudConsentPrompt';
import { pcOf, useConnectionStore } from '@/state/connection';

const modelName = (model: string | null | undefined): string | null => (model ? shortModelName(model) : null);

/** Where a chat's next turn is answered, from the PC's own record of the chat. */
export function placeOfChat(session: Session): ModelPlace {
    if (session.inference_remote === false) return { where: 'local' };
    if (session.inference_remote !== true) return { where: 'unknown' };
    const provider = session.inference_provider || null;
    return { where: 'cloud', provider, name: session.inference_provider_name || provider, model: modelName(session.effective_model) };
}

/** Where a job outside any chat runs: on the PC's chosen model. */
export function placeOfActive(active: ActiveModel): ModelPlace {
    if (active.remote || active.inference_remote === true) {
        // A provider the person added has no id of its own here; its models carry it as their prefix.
        const prefix = active.model?.includes('.') ? active.model.slice(0, active.model.indexOf('.')) : null;
        const provider = (active.provider !== 'local' ? active.provider : prefix) || null;
        return { where: 'cloud', provider, name: active.provider_name || provider, model: active.display_name || modelName(active.model) };
    }
    return active.inference_remote === false ? { where: 'local' } : { where: 'unknown' };
}

const identity = (place: Exclude<ModelPlace, { where: 'local' }>): string =>
    place.where === 'unknown' ? 'unknown' : place.provider ? `provider:${place.provider}` : `unnamed:${place.name ?? ''}`;

async function readInTime(read: (options: RequestOptions) => Promise<ModelPlace>, signal?: AbortSignal): Promise<ModelPlace> {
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
 * The PC's client with one rule in front of every call that hands a model something from this phone: a cloud provider
 * gets it only once the person allowed that provider for this PC. Every such call goes through here, whatever screen,
 * queue or voice turn it comes from, so a new way to send needs no check of its own. `pc` is the PC's key (`pcOf`).
 */
export function withCloudConsent(client: GaiaClient, pc: string): GaiaClient {
    /** Resolves once the call may go; rejects with GaiaConsentDeclinedError, or the read's own failure. */
    async function clear(about: ConsentSubject, chat: string | null, read: (options: RequestOptions) => Promise<ModelPlace>, signal?: AbortSignal): Promise<void> {
        const release = chat === null ? null : holdForConsent(chat);
        const declined = () => new GaiaConsentDeclinedError(about);
        try {
            await loadCloudConsent();
            let agreed: string | null = null;
            // Read again after every yes: the model may have changed on the PC while the sheet was open.
            for (;;) {
                const place = await readInTime(read, signal);
                if (signal?.aborted || pcOf(useConnectionStore.getState().connection) !== pc) throw declined();
                if (place.where === 'local') return;
                const id = identity(place);
                const provider = place.where === 'cloud' ? place.provider : null;
                if (provider ? isCloudAllowed(pc, provider) : agreed === id) return;
                // An unnamed place is asked for each chat on its own; a named provider's answer covers them all.
                const key = provider ? id : `${id}:${chat ?? about}`;
                if (!(await askConsent({ key, about, place }, signal))) throw declined();
                agreed = id;
                if (place.where === 'cloud' && provider) await allowCloud(pc, provider, place.name ?? provider);
            }
        } finally {
            release?.();
        }
    }

    const readChat = (sessionId: string) => async (options: RequestOptions) => placeOfChat(await client.getSession(sessionId, options));
    const forChat = (sessionId: string, options?: RequestOptions) => clear('chat', sessionId, readChat(sessionId), options?.signal);
    const forJob = (options?: RequestOptions) => clear('job', null, async (o) => placeOfActive(await client.getActiveModel(o)), options?.signal);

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
            await forChat(sessionId, options);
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
            await forJob(options);
            return client.consolidateMemory(options);
        },
        async reconcileMemory(options) {
            await forJob(options);
            return client.reconcileMemory(options);
        },
    };
}
