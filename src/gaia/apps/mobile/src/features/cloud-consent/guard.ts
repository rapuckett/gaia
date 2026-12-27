// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { shortModelName } from '@webui/utils/modelList.core';

import type { ActiveModel, AddFileOptions, GaiaClient, RequestOptions, Session } from '@/api/client.types';
import { IMAGE_READER_RETRY_MS, IMAGE_READER_TIMEOUT_MS, SEND_HEADER_TIMEOUT_MS } from '@/api/constants';
import { GaiaApiError, GaiaConsentDeclinedError, GaiaMemoryLocalOnlyError, GaiaStreamTimeoutError } from '@/api/errors';
import { allowCloud, allowImagesInChat, imageYeses, isCloudAllowed, isImagesYesInChat, lastImageCloud, loadCloudConsent, noteImageCloud } from '@/state/cloudConsent';
import { askConsent, holdForConsent, isOwnServer, isUnplacedServer, takeTurn, waitTurn, type Adding, type AskingChat, type ConsentAsk, type ConsentSubject, type JobKind, type ModelPlace } from '@/state/cloudConsentPrompt';
import { pcOf, useConnectionStore } from '@/state/connection';

const modelName = (model: string | null | undefined): string | null => (model ? shortModelName(model) : null);

/** Where a chat's next turn is answered, from the PC's own record of the chat. */
export function placeOfChat(session: Session): ModelPlace {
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
export function placeOfActive(active: ActiveModel): ModelPlace {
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
export function placeOfImages(active: ActiveModel): ModelPlace {
    if (active.images_remote === false) return { where: 'local' };
    if (active.images_remote === true) {
        const provider = active.images_provider || null;
        return { where: 'cloud', provider, name: active.images_provider_name || provider, model: null, network: active.images_provider_network ?? null };
    }
    // The PC can't tell: a cloud chat model is the likely reader, and a local one proves nothing.
    const place = placeOfActive(active);
    return place.where === 'cloud' ? place : { where: 'unknown' };
}

/** The same for a file added now. A PC that names the reader is taken at its word when it can't say where that is. */
const placeOfFileImages = (active: ActiveModel): ModelPlace =>
    active.image_reader && typeof active.images_remote !== 'boolean' ? { where: 'unknown' } : placeOfImages(active);

/** The reader a yes to `place` covers, by the name the PC holds it to; `named` is the one it uses now. */
const readerAt = (place: ModelPlace, named: string): string => (place.where === 'local' ? 'this_pc' : (rememberedAs(place) ?? named));

/** What the sheet needs to know about files the PC holds, or about how it runs a job. */
type OnPc = Pick<ConsentAsk, 'byPath' | 'subfolders' | 'rereads' | 'imagesPickedOnly'> & { held?: boolean };

const asked = (onPc?: () => OnPc): Pick<ConsentAsk, 'byPath' | 'subfolders' | 'rereads' | 'imagesPickedOnly' | 'again'> => {
    const { held, ...shown } = onPc?.() ?? {};
    return held ? { ...shown, again: true } : shown;
};

/** What a yes is remembered under; null when it can't be. A server the person added is not the same place once the PC reports it somewhere else. */
export function rememberedAs(place: ModelPlace): string | null {
    if (place.where !== 'cloud' || !place.provider) return null;
    if (isOwnServer(place.network)) return `${place.provider}@${place.network}`;
    if (isUnplacedServer(place)) return `${place.provider}@unplaced`;
    // A provider someone called "This PC" is not this PC.
    return place.provider === 'this_pc' ? `this_pc@${place.network ?? 'unplaced'}` : place.provider;
}

const identity = (place: Exclude<ModelPlace, { where: 'local' }>): string =>
    place.where === 'unknown' ? 'unknown' : place.provider ? `provider:${rememberedAs(place)}` : `unnamed:${place.name ?? ''}`;

/** FastFlowLM's builds, which run on the PC's NPU, are named for it. */
const runsOnNpu = (model: string | null | undefined): boolean => /-flm$/i.test(model ?? '');

/** An NPU model always reads its own images, so its "on this PC" says nothing about a chat on another model. */
const saidForNpuOnly = (active: ActiveModel, chatModel: string | null | undefined): boolean =>
    active.images_remote === false && runsOnNpu(active.model) && chatModel !== active.model;

/**
 * Where the images of a turn are read, for a chat answered at `answered` by `chatModel`.
 * The PC works this out for its active model, so its answer can be wrong for a chat that runs on another one.
 */
function placeOfTurnImages(active: ActiveModel, answered: ModelPlace, chatModel: string | null | undefined): ModelPlace {
    if (saidForNpuOnly(active, chatModel)) return { where: 'unknown' };
    const place = placeOfImages(active);
    if (place.where !== 'cloud' || active.images_remote === true) return place;
    // Only a likely reader, and only for a chat that same provider answers.
    return answered.where === 'cloud' && identity(answered) === identity(place) ? place : { where: 'unknown' };
}

/** A place that gets something, and what for. */
interface Need {
    place: ModelPlace;
    forImages?: ConsentAsk['forImages'];
}

/** What a turn needs a yes for. GAIA can open an image by itself in any turn, but not knowing who reads images only counts when the message carries something they could be in. */
function needsOf(answered: ModelPlace, images: ModelPlace, carried: Carried = null): Need[] {
    const asks = images.where === 'cloud' || (images.where === 'unknown' && carried !== null);
    if (!asks || (answered.where !== 'local' && identity(answered) === identity(images))) return [{ place: answered }];
    return [{ place: answered }, { place: images, forImages: { answeredHere: answered.where === 'local', onlyFiles: carried === 'files' } }];
}

const UPLOAD_LINK = /(!?)\[[^\]]*\]\(\/api\/files\/uploads\/([^)\s]+)\)/g;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?|avif)$/i;
/** The documents whose images and scanned pages the PC reads; it takes only the text of the others. */
const PAGED_FILE = /\.(pdf|pptx)$/i;

/** What a message links that the image reader could get: images, or only documents that can hold them. */
type Carried = 'images' | 'files' | null;

/** Reads the links to uploads that `composeWithLinks` writes. */
function carriedBy(text: string): Carried {
    const links = [...text.matchAll(UPLOAD_LINK)];
    if (links.some(([, mark, file]) => mark === '!' || IMAGE_FILE.test(file!))) return 'images';
    return links.some(([, , file]) => PAGED_FILE.test(file!)) ? 'files' : null;
}

interface BatchAnswer {
    key: string;
    /** What was agreed to for this call or batch alone, for the model that answers and for the one that reads images. */
    agreed: { answers?: string; images?: string };
    /** What the question named when it was agreed to. */
    adding?: Adding;
    declined: boolean;
}
const batches = new WeakMap<object, BatchAnswer>();
let batchCount = 0;
let callCount = 0;
/** For a call whose question no other call may share. */
const ownScope = (what: string) => `${what}${++callCount}`;

/** The answer shared by one add's files; a call that names no batch is its own. */
function batchAnswer(batch: object = {}): BatchAnswer {
    const known = batches.get(batch);
    if (known) return known;
    const fresh = { key: `file${++batchCount}`, agreed: {}, declined: false };
    batches.set(batch, fresh);
    return fresh;
}

async function inTime<T>(read: (options: RequestOptions) => Promise<T>, signal?: AbortSignal, ms = SEND_HEADER_TIMEOUT_MS): Promise<T> {
    const controller = new AbortController();
    let late = false;
    const limit = setTimeout(() => {
        late = true;
        controller.abort();
    }, ms);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    try {
        return await read({ signal: controller.signal });
    } catch (err) {
        if (late) throw new GaiaStreamTimeoutError('send', ms);
        throw err;
    } finally {
        clearTimeout(limit);
        signal?.removeEventListener('abort', abort);
    }
}

/**
 * The PC's client with one rule in front of every call that hands a model something: a provider outside GAIA
 * gets it only once the person allowed that provider for this PC, or those very files. Every such call goes through here, whatever screen,
 * queue or voice turn it comes from, so a new way to send needs no check of its own. `pc` is the PC's key (`pcOf`).
 */
export function withCloudConsent(client: GaiaClient, pc: string): GaiaClient {
    /** Every read of the active model, the app's own included, so the guard knows what the PC last said about images. */
    const readActive = async (options?: RequestOptions): Promise<ActiveModel> => {
        const active = await client.getActiveModel(options);
        const images = active.images_remote === true ? placeOfImages(active) : null;
        noteImageCloud(pc, images?.where === 'cloud' ? images : null);
        return active;
    };

    /** Resolves once the call may go; rejects with GaiaConsentDeclinedError, or the read's own failure. `scope` is what an answer that isn't remembered covers. */
    async function clear(
        about: ConsentSubject,
        scope: string,
        read: (options: RequestOptions) => Promise<Need[]>,
        signal?: AbortSignal,
        batch: Omit<BatchAnswer, 'key'> = { agreed: {}, declined: false },
        whatIsAdded?: () => Promise<Adding | undefined>,
        chatAsking?: () => AskingChat,
        onPc?: () => OnPc,
    ): Promise<void> {
        const declined = () => new GaiaConsentDeclinedError(about);
        if (batch.declined) throw declined();
        await loadCloudConsent();
        const thisCall = ownScope('call');
        // Read again on a document names no provider on its button, so it asks whatever was allowed before.
        const allowed = (saved: string | null) => !!saved && !onPc?.().held && isCloudAllowed(pc, saved);
        // Read again after every yes: the model may have changed on the PC while the sheet was open.
        for (;;) {
            const needs = await inTime(read, signal);
            const mayAsk = needs.some(({ place }) => {
                return place.where !== 'local' && !allowed(rememberedAs(place));
            });
            const adding = mayAsk ? await whatIsAdded?.() : undefined;
            if (signal?.aborted || pcOf(useConnectionStore.getState().connection) !== pc) throw declined();
            const chat = chatAsking?.();
            const open = needs.find(({ place, forImages }) => {
                if (place.where === 'local') return false;
                const saved = rememberedAs(place);
                if (allowed(saved)) return false;
                if (saved && forImages && chat) return !isImagesYesInChat(pc, chat.id, saved);
                // A yes to adding files is for those files alone, so only a saved one spares that question.
                if (saved && !forImages && about !== 'file') return true;
                return batch.agreed[forImages ? 'images' : 'answers'] !== identity(place) || (batch.adding === 'file' && adding === 'folder');
            });
            if (!open || open.place.where === 'local') return;
            const { place, forImages } = open;
            const id = identity(place);
            const remembered = rememberedAs(place);
            // Each chat, job or batch of files has its own question: an answer covers only what the sheet names.
            // In a chat, one that can't be remembered covers a single message.
            const key = `${id}:${about}:${chat && !remembered ? thisCall : scope}:${adding ?? ''}${forImages ? ':images' : ''}`;
            const endTurn = takeTurn(key);
            if (!endTurn) {
                if (!(await waitTurn(chat?.id, signal))) throw declined();
                // The answer ahead may have allowed this provider too.
                continue;
            }
            try {
                if (!(await askConsent({ key, about, place, adding, chat, forImages, ...asked(onPc) }, signal))) {
                    batch.declined = true;
                    throw declined();
                }
                batch.agreed[forImages ? 'images' : 'answers'] = id;
                batch.adding = adding;
                if (!remembered || place.where !== 'cloud' || about === 'file') continue;
                // A yes to reading images is no yes to answering: it counts for this chat, or this one job, and is never saved.
                if (!forImages) await allowCloud(pc, remembered, place.name ?? remembered);
                else if (chat) allowImagesInChat(pc, chat.id, remembered);
            } finally {
                endTurn();
            }
        }
    }

    /** Null when it can't be read in time, which must not hold up a message to a model on the PC. */
    const activeWithin = async (ms: number, options: RequestOptions): Promise<{ active: ActiveModel | null; late: boolean }> => {
        try {
            return { active: await inTime(readActive, options.signal, ms), late: false };
        } catch (err) {
            if (!options.signal?.aborted) console.warn('Could not ask the PC where images are read', err);
            return { active: null, late: err instanceof GaiaStreamTimeoutError };
        }
    };

    const askForChat = (sessionId: string, scope: string, needsFor: (chat: Promise<Session>, o: RequestOptions) => Promise<Need[]>, options?: RequestOptions) => {
        let title = '';
        const read = (o: RequestOptions) => {
            const chat = client.getSession(sessionId, o).then((s) => {
                title = s.title ?? '';
                return s;
            });
            return needsFor(chat, o);
        };
        return clear('chat', scope, read, options?.signal, undefined, undefined, () => ({ id: sessionId, title }));
    };
    /** For anything that starts or continues a turn, in which GAIA can open images. Resolves to whether the PC takes `images_allowed`. */
    const forTurn = async (sessionId: string, text: string, options?: RequestOptions): Promise<boolean> => {
        let limit = IMAGE_READER_TIMEOUT_MS;
        let takesYeses = false;
        await askForChat(sessionId, sessionId, async (chat, o) => {
            const [session, { active, late }] = await Promise.all([chat, activeWithin(limit, o)]);
            if (late) limit = IMAGE_READER_RETRY_MS;
            takesYeses = active?.takes_images_allowed === true;
            const answered = placeOfChat(session);
            // An older "on the PC" proves nothing now; an older cloud is still the likely reader.
            const images = active ? placeOfTurnImages(active, answered, session.effective_model) : (lastImageCloud(pc) ?? { where: 'unknown' as const });
            return needsOf(answered, images, carriedBy(text));
        }, options);
        return takesYeses;
    };
    /** A schedule or goal runs the same agent as a chat, so it can open images too. */
    const forJob = (kind: JobKind, options?: RequestOptions) => {
        let onPc: OnPc = {};
        const read = async (o: RequestOptions) => {
            const active = await readActive(o);
            onPc = active.unattended_images_picked_only === true ? { imagesPickedOnly: kind } : {};
            const answered = placeOfActive(active);
            return needsOf(answered, placeOfTurnImages(active, answered, active.model));
        };
        return clear('job', ownScope('job'), read, options?.signal, undefined, undefined, undefined, () => onPc);
    };
    /** Null when it isn't known: files then follow the active model, as they do outside a chat. */
    const modelOfChat = async (chat: string, options: RequestOptions): Promise<string | null> => {
        try {
            return (await inTime((o) => client.getSession(chat, o), options.signal, IMAGE_READER_TIMEOUT_MS)).effective_model ?? null;
        } catch (err) {
            if (!options.signal?.aborted) console.warn('Could not ask the PC which model a chat uses', err);
            return null;
        }
    };
    /** Resolves to the options to add with, which name the reader that was agreed to: the PC sends images to no other. */
    const forFile = async <T extends AddFileOptions>(options: T | undefined, adding: () => Promise<Adding | undefined>, onPc: OnPc = {}): Promise<T | undefined> => {
        const batch = batchAnswer(options?.batch);
        let reader: string | undefined;
        const read = async (o: RequestOptions): Promise<Need[]> => {
            const active = await readActive(o);
            const model = options?.forChat && saidForNpuOnly(active, null) ? await modelOfChat(options.forChat, o) : null;
            const place: ModelPlace = model && saidForNpuOnly(active, model) ? { where: 'unknown' } : placeOfFileImages(active);
            reader = active.image_reader ? readerAt(place, active.image_reader) : undefined;
            return [{ place }];
        };
        await clear('file', batch.key, read, options?.signal, batch, adding, undefined, () => ({ ...onPc, rereads: !!onPc.byPath && !reader }));
        return reader ? ({ ...options, imageReader: reader } as T) : options;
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
        const place = await inTime(async (o) => placeOfActive(await readActive(o)), options?.signal);
        if (options?.signal?.aborted || pcOf(useConnectionStore.getState().connection) !== pc) throw new GaiaConsentDeclinedError('job');
        if (place.where !== 'local') throw new GaiaMemoryLocalOnlyError();
    };

    /** Try again with another model: the PC allows one of its own, or the cloud model's own provider. */
    const placeOfRetry = (model: string) => async (session: Session, options: RequestOptions): Promise<ModelPlace> => {
        const local = await client.listProviderModels('local', options);
        if (local.models.some((m) => m.id === model)) return { where: 'local' };
        const place = placeOfChat(session);
        const same = place.where === 'cloud' && (session.effective_model === model || (!!place.provider && model.startsWith(`${place.provider}.`)));
        return same ? { ...place, model: modelName(model) } : { where: 'unknown' };
    };

    return {
        ...client,
        getActiveModel: readActive,
        async *sendMessage(sessionId, message, options) {
            const release = holdForConsent(sessionId);
            let takesYeses: boolean;
            try {
                takesYeses = await forTurn(sessionId, message, options);
            } finally {
                release();
            }
            yield* client.sendMessage(sessionId, message, { ...options, imagesAllowed: takesYeses ? imageYeses(pc, sessionId) : undefined });
        },
        async sendFollowUp(sessionId, text, options) {
            const takesYeses = await forTurn(sessionId, text, options);
            return client.sendFollowUp(sessionId, text, { ...options, imagesAllowed: takesYeses ? imageYeses(pc, sessionId) : undefined });
        },
        async sendUserInput(request, options) {
            await forTurn(request.session_id, '', options);
            return client.sendUserInput(request, options);
        },
        async compactChat(sessionId, ctxSize, options) {
            // Works on the chat's text alone, so no image is opened.
            await askForChat(sessionId, ownScope('compact'), async (chat) => [{ place: placeOfChat(await chat) }], options);
            return client.compactChat(sessionId, ctxSize, options);
        },
        async retryWith(sessionId, messageId, model, options) {
            // The PC answers again from what the turn gathered and runs no tools, so no image is opened.
            await askForChat(sessionId, ownScope('retry'), async (chat, o) => [{ place: await placeOfRetry(model)(await chat, o) }], options);
            return client.retryWith(sessionId, messageId, model, options);
        },
        async uploadDocument(file, options) {
            return client.uploadDocument(file, await forFile(options, picked(options)));
        },
        async uploadDocumentByPath(filepath, sessionId, options) {
            const agreed = await forFile(options, typed(filepath, sessionId, options), { byPath: true, subfolders: options?.batch?.subfolders });
            return client.uploadDocumentByPath(filepath, sessionId, agreed);
        },
        async indexFolder(folderPath, recursive, sessionId, options) {
            const agreed = await forFile(options, async () => 'folder', { byPath: true, subfolders: recursive });
            return client.indexFolder(folderPath, recursive, sessionId, agreed);
        },
        async reindexDocument(docId, options) {
            // Read on the PC or not at all: nothing leaves it, so nothing to ask.
            if (options?.imageReader === 'this_pc') return client.reindexDocument(docId, options);
            return client.reindexDocument(docId, await forFile(options, async () => 'file', { byPath: true, held: options?.held }));
        },
        async createSchedule(request, options) {
            await forJob('schedule', options);
            return client.createSchedule(request, options);
        },
        async editSchedule(name, request, options) {
            await forJob('schedule', options);
            return client.editSchedule(name, request, options);
        },
        async runSchedule(name, options) {
            await forJob('schedule', options);
            return client.runSchedule(name, options);
        },
        async updateScheduleStatus(name, status, options) {
            if (status === 'active') await forJob('schedule', options);
            return client.updateScheduleStatus(name, status, options);
        },
        async automationAction(ref, action, options) {
            if (action === 'resume') await forJob('automation', options);
            return client.automationAction(ref, action, options);
        },
        async createGoal(body, options) {
            await forJob('goal', options);
            return client.createGoal(body, options);
        },
        async approveGoal(goalId, options) {
            await forJob('goal', options);
            return client.approveGoal(goalId, options);
        },
        async retryGoal(goalId, options) {
            await forJob('goal', options);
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
