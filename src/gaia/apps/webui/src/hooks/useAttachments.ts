// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Translate } from '../i18n/useT';
import { useT } from '../i18n/useT';
import * as api from '../services/api';
import { log } from '../utils/logger';
import { composeWithLinks } from '../utils/attachmentLinks';
import { usePickedElementsStore } from '../stores/pickedElementsStore';
import { holdUndo } from '../stores/undoStore';
import { isolate } from '../i18n/registry';
import { isMediaFile } from '../utils/mediaFiles';
import { retryableUploadStatus, uploadRefusalText } from '../utils/uploadErrors';
import type { Attachment, UploadedAttachment } from '../types';
import type { PageElementWire } from '../../services/browser-pane/contract';

// Leave capacity for the chat and status requests during a large drop.
const PARALLEL_UPLOADS = 4;
type LocalAttachment = Attachment & { file: File };

/** Files attached to the message being composed, uploaded in selection order. */
export interface UseAttachments {
    attachments: Attachment[];
    addFiles: (files: File[]) => void;
    /** A later pick with matching metadata might be a different file. */
    similar: File[];
    resolveSimilar: (include: boolean) => void;
    /** Try only interrupted uploads, preserving file order and completed transfers. */
    retryFailed: () => void;
    /** Takes pasted files of any type; returns true when it consumed the paste. */
    handlePaste: (e: React.ClipboardEvent) => boolean;
    remove: (id: string | string[]) => void;
    clear: () => void;
    /** Capture only completed links for a failed first send, without retaining the files. */
    uploadedFiles: () => UploadedAttachment[];
    restoreUploaded: (files: UploadedAttachment[]) => void;
    /** True when at least one attachment has uploaded. */
    hasUploaded: boolean;
    hasImage: boolean;
    uploading: boolean;
    /** The message text with markdown links to the uploaded files appended. */
    compose: (text: string) => string;
    /** The chips picked in the browser pane, for the request being sent; clears them. */
    takeElements: () => PageElementWire[] | undefined;
}

/** The upload refusal in the chosen language; a refusal this build doesn't know shows the server's own words. */
function uploadErrorText(err: unknown, t: Translate): string {
    if (err instanceof SyntaxError || err instanceof TypeError || (err instanceof api.ApiError && err.httpStatus === 0)) {
        return t('composer.upload.unconfirmed');
    }
    if (!(err instanceof api.ApiError)) return err instanceof Error ? err.message : t('composer.uploadFailed');
    return uploadRefusalText(err.reason, err.body, err.message, t);
}

function screenshotName(): string {
    return `screenshot-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
}

export function useAttachments(): UseAttachments {
    const t = useT();
    const [attachments, setAttachments] = useState<Attachment[]>([]);
    const [similar, setSimilar] = useState<File[]>([]);
    const mounted = useRef(true);
    const current = useRef<Attachment[]>([]);
    current.current = attachments;
    const uploads = useRef(new Map<string, AbortController>());
    const waiting = useRef<LocalAttachment[]>([]);
    // Removed chips waiting out their Undo; an upload that ends meanwhile still lands on them.
    const held = useRef(new Map<string, Attachment>());
    // Bumped when the message is sent or cleared, so an Undo for an earlier one restores nothing.
    const generation = useRef(0);
    const patch = useCallback((id: string, update: (a: Attachment) => Attachment) => {
        setAttachments((prev) => prev.map((a) => (a.id === id ? update(a) : a)));
        const gone = held.current.get(id);
        if (gone) held.current.set(id, update(gone));
    }, []);
    const release = useCallback(() => {
        waiting.current = [];
        for (const controller of uploads.current.values()) controller.abort();
        uploads.current.clear();
        for (const item of current.current) if (item.url) URL.revokeObjectURL(item.url);
        current.current = [];
    }, []);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            release();
        };
    }, [release]);

    const upload = useCallback(async function run(attachment: LocalAttachment): Promise<void> {
        const controller = new AbortController();
        uploads.current.set(attachment.id, controller);
        try {
            const result = attachment.isMedia
                ? await api.uploadMedia(attachment.file, (progress) => {
                    if (!mounted.current || controller.signal.aborted) return;
                    patch(attachment.id, (a) => ({ ...a, progress }));
                }, controller.signal)
                : await api.uploadFile(attachment.file, controller.signal);
            if (!mounted.current || controller.signal.aborted) return;
            patch(attachment.id, (a) => ({ ...a, uploading: false, uploaded: true, serverUrl: result.url }));
        } catch (err) {
            if (controller.signal.aborted) return;
            log.chat.error(`Upload failed: ${attachment.name}`, err);
            if (!mounted.current) return;
            const message = uploadErrorText(err, t);
            const retryable = err instanceof api.ApiError
                ? retryableUploadStatus(err.httpStatus)
                : err instanceof SyntaxError || err instanceof TypeError;
            patch(attachment.id, (a) => ({ ...a, uploading: false, error: message, retryable }));
        } finally {
            // A cleared batch must never release a slot belonging to the next draft.
            if (uploads.current.delete(attachment.id)) {
                // A chip waiting out its Undo keeps its place in the queue but does not start.
                const at = waiting.current.findIndex((w) => !held.current.has(w.id));
                const [next] = at < 0 ? [] : waiting.current.splice(at, 1);
                if (next) void run(next);
            }
        }
    }, [t, patch]);

    const schedule = useCallback((items: LocalAttachment[]) => {
        for (const item of items) {
            if (uploads.current.size < PARALLEL_UPLOADS) void upload(item);
            else waiting.current.push(item);
        }
    }, [upload]);

    const retryFailed = useCallback(() => {
        const retries = current.current.filter((a): a is LocalAttachment => !!(a.file && a.retryable && a.error))
            .map((a) => ({ ...a, uploading: true, error: undefined, progress: undefined, retryable: false }));
        if (!retries.length) return;
        const byId = new Map(retries.map((a) => [a.id, a]));
        const reset = (items: Attachment[]) => items.map((a) => byId.get(a.id) ?? a);
        // A second activation before React paints must not queue these files twice.
        current.current = reset(current.current);
        setAttachments(reset);
        schedule(retries);
    }, [schedule]);

    const enqueue = useCallback((files: File[], confirmed = false) => {
        const key = (file: File) => JSON.stringify([file.webkitRelativePath, file.name, file.size, file.lastModified]);
        // Files still available to retry can become links without a new pick.
        const retained = current.current.filter((a) => !a.error || a.retryable);
        const picked = new Set(retained.map((a) => a.file));
        const previous = new Set(retained.map((a) => a.fileKey));
        const added: LocalAttachment[] = [];
        const check: File[] = [];
        for (const file of files) {
            if (picked.has(file)) continue;
            picked.add(file);
            // Never discard a distinct file in a single drop. Across picks the
            // browser gives us fresh File objects, so ask about apparent repeats.
            if (!confirmed && previous.has(key(file))) {
                check.push(file);
                continue;
            }
            const isImage = file.type.startsWith('image/');
            const attachment: LocalAttachment = {
                id: `attach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                file,
                fileKey: key(file),
                name: file.name || (isImage ? screenshotName() : 'file'),
                url: isImage ? URL.createObjectURL(file) : '',
                uploading: true,
                uploaded: false,
                isImage,
                isMedia: isMediaFile(file.name),
            };
            added.push(attachment);
        }
        if (check.length) setSimilar((prev) => [...new Set([...prev, ...check])]);
        if (!added.length) return;
        current.current = [...current.current, ...added];
        setAttachments((prev) => [...prev, ...added]);
        schedule(added);
    }, [schedule]);

    const addFiles = useCallback((files: File[]) => enqueue(files), [enqueue]);
    const resolveSimilar = (include: boolean) => {
        if (include) enqueue(similar, true);
        setSimilar([]);
    };

    const handlePaste = useCallback((e: React.ClipboardEvent): boolean => {
        // Files win over text: apps often put the file's name on the clipboard beside it.
        const files = Array.from(e.clipboardData?.items ?? [])
            .filter((item) => item.kind === 'file')
            .map((item) => item.getAsFile())
            .filter((f): f is File => f !== null);
        if (files.length === 0) return false;
        e.preventDefault();
        addFiles(files);
        return true;
    }, [addFiles]);

    const remove = useCallback((id: string | string[]) => {
        if (Array.isArray(id)) {
            // A bulk removal of failed uploads has nothing worth an Undo.
            const ids = new Set(id);
            const keep = (a: Attachment) => !ids.has(a.id);
            waiting.current = waiting.current.filter(keep);
            for (const item of current.current) {
                if (keep(item)) continue;
                uploads.current.get(item.id)?.abort();
                if (item.url) URL.revokeObjectURL(item.url);
            }
            current.current = current.current.filter(keep);
            setAttachments((prev) => prev.filter(keep));
            return;
        }
        const at = current.current.findIndex((a) => a.id === id);
        if (at < 0) return;
        const gone = current.current[at];
        const made = generation.current;
        held.current.set(id, gone);
        current.current = current.current.filter((a) => a.id !== id);
        setAttachments((prev) => prev.filter((a) => a.id !== id));
        holdUndo({
            message: { key: 'undo.attachmentRemoved', params: { name: isolate(gone.name, 'ltr') } },
            onUndo: () => {
                const back = held.current.get(id);
                held.current.delete(id);
                if (!back || made !== generation.current || !mounted.current) return;
                const queued = waiting.current.findIndex((w) => w.id === id);
                if (queued >= 0 && uploads.current.size < PARALLEL_UPLOADS) void upload(waiting.current.splice(queued, 1)[0]);
                setAttachments((prev) => {
                    if (prev.some((a) => a.id === id)) return prev;
                    const next = [...prev];
                    next.splice(Math.min(at, next.length), 0, back);
                    return next;
                });
            },
            onCommit: () => {
                const done = held.current.get(id) ?? gone;
                held.current.delete(id);
                waiting.current = waiting.current.filter((a) => a.id !== id);
                uploads.current.get(id)?.abort();
                if (done.url) URL.revokeObjectURL(done.url);
            },
        });
    }, [upload]);

    const clear = useCallback(() => {
        generation.current += 1;
        release();
        setSimilar([]);
        setAttachments([]);
    }, [release]);

    const uploadedFiles = () => attachments.flatMap(({ id, name, fileKey, isImage, isMedia, uploaded, serverUrl }) =>
        uploaded && serverUrl ? [{ id, name, fileKey, isImage, isMedia, serverUrl }] : []);
    const restoreUploaded = (files: UploadedAttachment[]) => {
        if (!files.length) return;
        const restored = files.map((f) => ({ ...f, url: '', uploading: false, uploaded: true }));
        current.current = [...current.current, ...restored];
        setAttachments((prev) => [...prev, ...restored]);
    };

    const compose = useCallback((text: string) => {
        const uploaded = attachments.filter((a): a is Attachment & { serverUrl: string } => a.uploaded && !!a.serverUrl);
        return composeWithLinks(text, uploaded, t('composer.mediaPrompt'));
    }, [attachments, t]);

    return {
        attachments,
        addFiles,
        similar,
        resolveSimilar,
        retryFailed,
        handlePaste,
        remove,
        clear,
        uploadedFiles,
        restoreUploaded,
        hasUploaded: attachments.some((a) => a.uploaded),
        hasImage: attachments.some((a) => a.uploaded && a.isImage),
        uploading: attachments.some((a) => a.uploading),
        compose,
        takeElements: usePickedElementsStore.getState().take,
    };
}
