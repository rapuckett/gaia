// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useId } from 'react';
import { File } from 'expo-file-system';

import { composeWithLinks } from '@webui/utils/attachmentLinks';
import { isMediaFile } from '@webui/utils/mediaFiles';
import { uploadRefusalText } from '@webui/utils/uploadErrors';

import { GaiaApiError } from '@/api/errors';
import { useGaiaClient, requireClient } from '@/data';
import { describeError, useT } from '@/i18n/useT';
import { attachedIn, beginUpload, boxOf, changeAttached, dropAttached, endUpload, releasePasted, useAttachedIn, type Attachment } from '@/state/attachments';
import { currentOwner, useOwner } from '@/state/owner';

import type { PickedFile } from './pickFiles';

export type { Attachment };

/** Files attached to the message being composed, uploaded to the PC as soon as they are added. */
export interface Attachments {
    /** Whose box these are in: an Undo offered in one must not outlive a change of it. */
    box?: string;
    items: Attachment[];
    add(files: PickedFile[]): void;
    /** A chip for something that never reached the upload, such as a camera that is off. */
    addFailed(name: string, message: string): void;
    remove(id: string): void;
    /** Puts a removed attachment back at its place; one still uploading when it went uploads again. */
    restore(item: Attachment, index: number): void;
    clear(): void;
    uploading: boolean;
    /** At least one file has uploaded, so a message may go out with no words. */
    hasUploaded: boolean;
    /** The text with a link for each uploaded file. */
    compose(text: string): string;
}

const newId = () => `attach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** The chat's attachments, kept while another chat shows. A page with no chat yet has its own, for as long as the page lasts. */
export function useAttachments(chat?: string): Attachments {
    const t = useT();
    const client = useGaiaClient();
    const owner = useOwner();
    const page = useId();
    const box = boxOf(owner, chat ?? `new ${page}`);
    const items = useAttachedIn(box);
    const ownsBox = chat === undefined;
    useEffect(() => (ownsBox ? () => dropAttached(box) : undefined), [ownsBox, box]);

    const upload = useCallback(
        async (a: Attachment) => {
            const patch = (change: Partial<Attachment>) => changeAttached(box, (now) => (now.some((i) => i.id === a.id) ? now.map((i) => (i.id === a.id ? { ...i, ...change } : i)) : now));
            const controller = beginUpload(a.id);
            try {
                const blob = a.blob ?? new File(a.uri);
                let percent: number | undefined;
                const onUploadProgress = (sent: number, total: number) => {
                    const next = Math.min(100, Math.floor((sent / total) * 100));
                    if (next === percent || controller.signal.aborted) return;
                    percent = next;
                    patch({ progress: next });
                };
                const result = await requireClient(client).uploadFile(blob, a.name, { signal: controller.signal, onUploadProgress });
                if (!controller.signal.aborted) patch({ status: 'uploaded', serverUrl: result.url });
            } catch (err) {
                if (controller.signal.aborted) return;
                const body = err instanceof GaiaApiError ? err.body : null;
                const reason = typeof body?.status === 'string' ? body.status : null;
                patch({ status: 'failed', error: uploadRefusalText(reason, body, describeError(err, t), t) });
            } finally {
                endUpload(a.id, controller);
            }
        },
        [box, client, t],
    );

    const add = useCallback(
        (files: PickedFile[]) => {
            // Picked for a PC the app has left since: it goes to no other one.
            if (currentOwner() !== owner) {
                files.forEach(releasePasted);
                return;
            }
            // The same file picked twice is one chip; a refused one may be tried again.
            const keyOf = (f: PickedFile) => (f.size === undefined ? f.uri : `${f.name}|${f.size}|${f.modified ?? ''}`);
            const seen = new Set<string>();
            const fresh = files
                .filter((f) => {
                    const key = keyOf(f);
                    if (seen.has(key) || attachedIn(box).some((p) => p.key === key && p.status !== 'failed')) {
                        releasePasted(f);
                        return false;
                    }
                    seen.add(key);
                    return true;
                })
                .map((f): Attachment => ({
                    key: keyOf(f),
                    id: newId(),
                    name: f.name,
                    uri: f.uri,
                    blob: f.blob,
                    isImage: !!f.mimeType?.startsWith('image/'),
                    isMedia: isMediaFile(f.name),
                    status: 'uploading',
                }));
            if (fresh.length === 0) return;
            changeAttached(box, (now) => [...now.filter((p) => !fresh.some((a) => a.key === p.key)), ...fresh]);
            fresh.forEach((a) => void upload(a));
        },
        [box, owner, upload],
    );

    const addFailed = useCallback(
        (name: string, message: string) => {
            if (currentOwner() !== owner) return;
            const id = newId();
            changeAttached(box, (now) => [...now, { id, key: id, name, uri: '', isImage: false, isMedia: false, status: 'failed', error: message }]);
        },
        [box, owner],
    );

    const remove = useCallback((id: string) => changeAttached(box, (now) => now.filter((a) => a.id !== id)), [box]);

    const restore = useCallback(
        (a: Attachment, index: number) => {
            if (currentOwner() !== owner || attachedIn(box).some((p) => p.id === a.id)) return;
            // A pasted file's object URL was revoked with its chip.
            const back: Attachment =
                a.blob && typeof URL.createObjectURL === 'function'
                    ? { ...a, uri: URL.createObjectURL(a.blob) }
                    : a;
            const again = back.status === 'uploading' ? { ...back, progress: undefined } : back;
            changeAttached(box, (now) => [...now.slice(0, index), again, ...now.slice(index)]);
            if (again.status === 'uploading') void upload(again);
        },
        [box, owner, upload],
    );

    const clear = useCallback(() => dropAttached(box), [box]);

    const compose = useCallback(
        (text: string) =>
            composeWithLinks(
                text,
                items.filter((a): a is Attachment & { serverUrl: string } => a.status === 'uploaded' && !!a.serverUrl),
                t('composer.mediaPrompt'),
            ),
        [items, t],
    );

    return {
        box,
        items,
        add,
        addFailed,
        remove,
        restore,
        clear,
        uploading: items.some((a) => a.status === 'uploading'),
        hasUploaded: items.some((a) => a.status === 'uploaded'),
        compose,
    };
}
