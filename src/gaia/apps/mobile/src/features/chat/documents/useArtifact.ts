// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { mergeText } from '@webui/utils/mergeText';

import type { DocumentContent, DocumentEvent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useGaiaClient } from '@/data/GaiaClientProvider';

export type LoadedDocument =
    | { state: 'loading' }
    | { state: 'ready'; doc: DocumentContent }
    | { state: 'deleted'; doc: DocumentContent }
    | { state: 'failed'; error: unknown };

export type Saving = 'idle' | 'saving' | 'saved' | 'failed';

/** Wait before following a dropped change stream again. */
export const WATCH_RETRY_MS = 2000;

/** How long after the last keystroke an edit is saved, as on the PC. */
export const AUTOSAVE_MS = 800;

/** Text typed over a document that has not reached the PC, kept while the document is off screen. */
export interface UnsavedDocument {
    text: string;
    /** The version of the file the text was typed over. */
    base: string;
}

const unsaved = new Map<string, UnsavedDocument>();
const unsavedKey = (chat: string, path: string) => `${chat}\n${path}`;

export function keepUnsavedDocument(chat: string, path: string, draft: UnsavedDocument): void {
    unsaved.set(unsavedKey(chat, path), draft);
}

export function takeUnsavedDocument(chat: string, path: string): UnsavedDocument | undefined {
    const key = unsavedKey(chat, path);
    const draft = unsaved.get(key);
    unsaved.delete(key);
    return draft;
}

export function dropUnsavedDocument(chat: string, path: string): void {
    unsaved.delete(unsavedKey(chat, path));
}

export const dropUnsavedDocuments = (): void => unsaved.clear();

/** The PC won't take a save from this phone: a 403 with no document `status` (not this device's to do), or a PC too old to have the route (405). */
export function isEditRefused(err: unknown): boolean {
    if (!(err instanceof GaiaApiError)) return false;
    return (err.status === 403 && typeof err.body?.status !== 'string') || err.status === 405;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
}

/**
 * One of a chat's documents, as the PC's document pane keeps it: what is on the PC, what the user
 * typed over it, and how the two stand. It is read on open and again when `refresh` changes or the PC
 * reports a change, and saves the user's text once typing pauses, never over a version the user has
 * not seen and never while GAIA is writing the same file.
 */
export function useArtifact(sessionId: string, path: string, refresh: string | number, writing: boolean, autosaveMs: number = AUTOSAVE_MS, refusedAhead = false) {
    const client = useGaiaClient();
    const [loaded, setLoadedState] = useState<LoadedDocument>({ state: 'loading' });
    /** The user's text while it differs from the file's. */
    const [draft, setDraftState] = useState<string | null>(null);
    const [saving, setSaving] = useState<Saving>('idle');
    const [saveError, setSaveError] = useState<unknown>(null);
    /** The file's version on the PC once it has moved past the one being edited. */
    const [conflict, setConflictState] = useState<string | null>(null);
    /** The newer version on the PC was just folded into what the user is typing. */
    const [merged, setMerged] = useState(false);
    /** The PC won't take saves from this phone: known ahead from the device gate, or learned from a refused save. */
    const [refusedBySave, setRefused] = useState(false);
    const refused = refusedAhead || refusedBySave;
    const refusedRef = useRef(refused);

    // Refs hold what an async callback must read when it runs, not when it was made.
    const loadedRef = useRef(loaded);
    const draftRef = useRef(draft);
    const conflictRef = useRef(conflict);
    const setLoaded = (next: LoadedDocument) => { loadedRef.current = next; setLoadedState(next); };
    const setDraft = (next: string | null) => { draftRef.current = next; setDraftState(next); };
    const setConflict = (next: string | null) => { conflictRef.current = next; setConflictState(next); };
    /** The text of the save in flight; one save runs at a time. */
    const inFlight = useRef<string | null>(null);
    const saveAgain = useRef(false);
    /** The newest version the watch reported while a save was in flight. */
    const seenWhileSaving = useRef<string | null>(null);
    const mounted = useRef(true);
    /** The version reopened text was typed over, when the file has moved on from it since. */
    const typedOver = useRef<string | null>(null);
    const writingRef = useRef(writing);
    useLayoutEffect(() => {
        writingRef.current = writing;
        refusedRef.current = refused;
    });
    /** The newest `save`, for a save that queues the next one when it answers. */
    const saveRef = useRef<(baseVersion?: string) => void>(() => {});

    /** Read the file again. Unsaved text survives unless *discard* says the user gave it up. */
    const load = useCallback((discard = false) => {
        if (!client) return () => {};
        let current = true;
        client.readArtifact(sessionId, path).then(
            (doc) => {
                if (!current) return;
                const shown = loadedRef.current;
                const mine = draftRef.current;
                if (!discard && mine !== null && shown.state === 'ready') {
                    if (shown.doc.version === doc.version) return;
                    // Edits to different lines both stand; edits to the same lines are the user's to settle.
                    const both = mergeText(shown.doc.content, mine, doc.content);
                    if (both === null) {
                        setConflict(doc.version);
                        return;
                    }
                    setLoaded({ state: 'ready', doc });
                    setDraft(both.text === doc.content ? null : both.text);
                    setConflict(null);
                    setMerged(true);
                    return;
                }
                setLoaded({ state: 'ready', doc });
                if (discard || mine === null) {
                    setDraft(null);
                    setConflict(null);
                    setSaving('idle');
                    setSaveError(null);
                }
            },
            (error: unknown) => {
                if (!current) return;
                console.warn('Could not open the document', error);
                setLoaded({ state: 'failed', error });
            },
        );
        return () => { current = false; };
    }, [client, sessionId, path]);

    // Open: the file, plus anything typed here earlier that never reached the PC.
    useEffect(() => {
        mounted.current = true;
        // A draft GAIA is still writing isn't on the PC yet; reading now only fails until the tool finishes.
        if (!client || writingRef.current) return;
        let current = true;
        const kept = takeUnsavedDocument(sessionId, path);
        client.readArtifact(sessionId, path).then(
            (doc) => {
                if (!current) return;
                setLoaded({ state: 'ready', doc });
                if (kept && kept.text !== doc.content) {
                    setDraft(kept.text);
                    if (kept.base !== doc.version) {
                        typedOver.current = kept.base;
                        setConflict(doc.version);
                    }
                }
            },
            (error: unknown) => {
                if (!current) return;
                console.warn('Could not open the document', error);
                if (kept) keepUnsavedDocument(sessionId, path, kept);
                setLoaded({ state: 'failed', error });
            },
        );
        return () => { current = false; };
    }, [client, sessionId, path]);

    // A write finished or a draft ended: what is on the PC may be newer than what is shown.
    const seenRefresh = useRef(refresh);
    useEffect(() => {
        if (refresh === seenRefresh.current) return;
        seenRefresh.current = refresh;
        if (writing) return;
        // A read that failed, such as one made before the file existed, starts over without its error.
        if (loadedRef.current.state === 'failed') setLoaded({ state: 'loading' });
        return load();
    }, [refresh, writing, load]);

    const save = useCallback((baseVersion?: string) => {
        const text = draftRef.current;
        const cur = loadedRef.current;
        if (!client || text === null || cur.state !== 'ready') return;
        if (writingRef.current || refusedRef.current) return;
        // Only the user's answer to the conflict saves over a file that moved on.
        if (baseVersion === undefined && conflictRef.current !== null) return;
        if (inFlight.current !== null) {
            saveAgain.current = true;
            return;
        }
        inFlight.current = text;
        seenWhileSaving.current = null;
        if (mounted.current) {
            setSaving('saving');
            setSaveError(null);
        }
        client.saveArtifact(sessionId, path, text, baseVersion ?? cur.doc.version).then(
            (saved) => {
                dropUnsavedDocument(sessionId, path);
                if (!mounted.current) return;
                setLoaded({ state: 'ready', doc: { ...cur.doc, content: text, version: saved.version, size: saved.size, modified: saved.modified } });
                // Typing went on while the save was in flight: that text is still unsaved.
                if (draftRef.current === text) setDraft(null);
                setConflict(null);
                setSaving('saved');
                // Something other than this save changed the file meanwhile.
                if (seenWhileSaving.current !== null && seenWhileSaving.current !== saved.version) load();
            },
            (error: unknown) => {
                if (!mounted.current) {
                    console.error('Could not save the document while leaving it; the text is kept for when it is reopened', error);
                    return;
                }
                const version = error instanceof GaiaApiError && error.body?.status === 'conflict' ? error.body.version : undefined;
                if (typeof version === 'string') {
                    setConflict(version);
                    setSaving('idle');
                } else {
                    console.error('Could not save the document', error);
                    if (isEditRefused(error)) setRefused(true);
                    setSaveError(error);
                    setSaving('failed');
                }
            },
        ).finally(() => {
            inFlight.current = null;
            const again = saveAgain.current;
            saveAgain.current = false;
            if (again && mounted.current && draftRef.current !== null && conflictRef.current === null) saveRef.current();
        });
    }, [client, sessionId, path, load]);
    useLayoutEffect(() => {
        saveRef.current = save;
    }, [save]);

    const watched = loaded.state === 'ready' || loaded.state === 'deleted';
    useEffect(() => {
        if (!client || !watched) return;
        const ctl = new AbortController();
        const onEvent = (event: DocumentEvent) => {
            const cur = loadedRef.current;
            if (cur.state !== 'ready' && cur.state !== 'deleted') return;
            if (event.type === 'deleted') {
                setLoaded({ state: 'deleted', doc: cur.doc });
                return;
            }
            if (event.type === 'error') {
                // The file can't be read any more; reading it again says why.
                if (draftRef.current === null) load();
                return;
            }
            if (inFlight.current !== null) {
                // Probably this save landing; settled against its version when it answers.
                seenWhileSaving.current = event.version;
                return;
            }
            if (cur.state === 'ready' && event.version === cur.doc.version) return;
            load();
        };
        void (async () => {
            while (!ctl.signal.aborted) {
                try {
                    for await (const event of client.watchArtifact(sessionId, path, { signal: ctl.signal })) {
                        onEvent(event);
                        if (event.type === 'error') return;
                    }
                    return;
                } catch (error) {
                    if (ctl.signal.aborted) return;
                    console.warn('Lost the watch on a document; following it again', error);
                }
                await pause(WATCH_RETRY_MS, ctl.signal);
            }
        })();
        return () => ctl.abort();
    }, [client, sessionId, path, watched, load]);

    // Autosave: once typing pauses, unless the file moved on in a way the user must settle or GAIA is writing it.
    const doc = loaded.state === 'ready' ? loaded.doc : null;
    const version = doc?.version;
    useEffect(() => {
        if (draft === null || conflict !== null || version === undefined || writing || refused) return;
        const timer = setTimeout(() => save(), autosaveMs);
        return () => clearTimeout(timer);
    }, [draft, conflict, version, writing, refused, save, autosaveMs]);

    // The phone may be closed for good once it goes to the background: save what can be saved now.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (next) => {
            if (next === 'background') save();
        });
        return () => sub.remove();
    }, [save]);

    // Leaving with unsaved text: save it if that is allowed now, and keep it for the next open either way.
    useEffect(() => () => {
        mounted.current = false;
        const text = draftRef.current;
        const cur = loadedRef.current;
        if (text === null || cur.state !== 'ready') return;
        // Text reopened over a newer file was typed over an older one; it must open in conflict again.
        const stale = conflictRef.current !== null && conflictRef.current === cur.doc.version;
        keepUnsavedDocument(sessionId, path, { text, base: stale ? (typedOver.current ?? '') : cur.doc.version });
        save();
    }, [sessionId, path, save]);

    return {
        loaded,
        doc,
        draft,
        setDraft: (text: string) => { setDraft(doc && text === doc.content ? null : text); setSaving('idle'); setMerged(false); },
        saving,
        saveError,
        conflict,
        merged,
        refused,
        saveNow: () => save(),
        keepMine: () => { if (conflictRef.current) save(conflictRef.current); },
        useTheirs: () => { dropUnsavedDocument(sessionId, path); load(true); },
        retry: () => { setLoaded({ state: 'loading' }); load(); },
    };
}
