// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';

import type { DocumentListResponse, DocumentResponse, IndexFolderResponse } from '@/api/client.types';
import { GaiaApiError, GaiaConsentDeclinedError } from '@/api/errors';
import { useAddDocument, useAddPcPath, useSetupPreflight } from '@/data';
import { queryKeys } from '@/data/queries';
import { partlyAdded } from '@/features/cloud-consent/partlyAdded';
import { describeError, describeHttpFailure, plainOr, useT } from '@/i18n/useT';
import { pickDocuments, pickPhotos, type PickedFile } from '@/platform/pickers';
import { inDemo } from '@/state/demo';
import { ActionSheet, Button, Notice, Presence, ProgressLine, Row, Sheet, Stack, Switch, Text, TextField, useSheetDraft, type SheetCloseReason, LockGroup } from '@/ui';
import { FileText, FolderOpen, Image as ImageIcon, Pencil, Plus } from '@/ui/icons';
import { isolateUnit, type MessageKey, type Params } from '@webui/i18n/registry';
import type { Translate } from '@webui/i18n/translator';
import { describeFolderResult, failureHint, folderNamesCause } from '@webui/utils/documentLibrary.core';
import { cleanPastedPath } from '@webui/utils/pastedPath';
import { examplePath } from '@webui/utils/platform';
import { isStandInFailure, serverNotAddedText } from '@webui/utils/documentFailure';
import { heldImagesOf, heldImagesText } from '@webui/utils/heldImages';
import { describeUploadError, unsupportedTypeMessage, type UploadErrorInput, type UploadErrorView } from '@webui/utils/uploadErrors.core';

import { fileRefusalText, isFileRefusal, isKnownRefusalCode } from '../files/fileRefusal';
import { useTypeFirst } from '../states/useTypeFirst';
import { useNextChatDocs } from './nextChatDocs';
import { phonePathExample } from './phonePathExample';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { joinLines } from '@/ui/text/catalogForms';

// One line at a time: the indexing status, the result of the last add, or why it failed.
export type AddLine =
    | { kind: 'busy'; name: string; folder?: boolean }
    | { kind: 'done'; message: string }
    | { kind: 'folder'; message: string; added: boolean; detail?: string }
    | { kind: 'unreadable'; message: string }
    | { kind: 'failed'; error: UploadErrorView; detail?: string }
    | { kind: 'refused'; message: string; title?: string; detail?: string }
    | { kind: 'picker'; message: string }
    | { kind: 'canceled'; message: string; detail?: string }
    | { kind: 'unsupported'; message: string };

/** A catalog message the screen translates itself. */
export interface StartMessage {
    key: MessageKey;
    params?: Params;
}

/** Dev gallery only: the line a scene opens with, in what production stores before it is translated. */
export type AddStart =
    | { kind: 'busy'; name: string; folder?: boolean }
    | { kind: 'done' | 'unreadable'; message: StartMessage }
    | { kind: 'folder'; name: string; result: IndexFolderResponse }
    | { kind: 'failed'; upload: Omit<UploadErrorInput, 'error'> & { error: string | StartMessage } }
    | { kind: 'canceled'; added: string[]; left: string[] }
    | { kind: 'refused' | 'picker' | 'unsupported'; cause: unknown };

function resolveStart(t: Translate, start: AddStart): AddLine {
    switch (start.kind) {
        case 'busy':
            return start;
        case 'folder':
            return folderLine(t, start.name, start.result);
        case 'done':
        case 'unreadable':
            return { kind: start.kind, message: t(start.message.key, start.message.params) };
        case 'failed': {
            const { error, ...rest } = start.upload;
            return failedAdd(t, { ...rest, error: typeof error === 'string' ? error : t(error.key, error.params) }, typeof error === 'string');
        }
        case 'canceled':
            return { kind: 'canceled', message: start.added.length > 0 ? partlyAdded(t, start.added, start.left) : t('mobileApp.cloudConsent.fileStopped') };
        case 'refused':
            return isFileRefusal(start.cause) ? refusedLine(t, start.cause) : { kind: 'refused', ...refusalFailure(t, start.cause) };
        default:
            return { kind: start.kind, message: describeError(start.cause, t) };
    }
}

// When the add failed with no reason of ours, `describeUploadError` echoes the PC's sentence as its text; the phone never shows it.
function failedAdd(t: Translate, input: UploadErrorInput, fromPc: boolean): AddLine {
    const view = describeUploadError(t, input);
    if (fromPc && input.error && view.detail === input.error) {
        // The 'bug' view is the indexing failure; a refusal's sentence is ours to show.
        if (view.icon === 'bug') return { kind: 'unreadable', message: t('mobileApp.docs.notAddedNoKind', { name: isolateUnit(input.filename) }) };
        return { kind: 'failed', error: { ...view, detail: t('docs.indexFailedDetail') }, detail: input.error };
    }
    return { kind: 'failed', error: view };
}

// The PC's English reason for the first unreadable file goes in `detail`, never inside the translated sentence; its stand-in sentence gives way to nothing when the notice names the cause, else the kind's hint.
function folderLine(t: Translate, name: string, result: IndexFolderResponse, recursive = false): AddLine {
    const first = result.failed > 0 ? result.errors[0]?.split('\n')[0] : undefined;
    const kind = result.failures?.[0]?.kind;
    const reason = isStandInFailure(first) ? (folderNamesCause(kind) ? undefined : failureHint(t, kind)) : first;
    return { kind: 'folder', message: describeFolderResult(t, isolateUnit(name), { ...result, errors: [] }, recursive), added: result.indexed > 0, detail: reason };
}

function refusalFailure(t: Translate, cause: unknown): { message: string; detail?: string } {
    const { text, detail } = describeHttpFailure(cause, t);
    return { message: text, detail };
}

// A code this app words is fully translated; the PC's sentence for any other code is shown as a detail line.
function refusedLine(t: Translate, error: GaiaApiError): AddLine {
    if (isKnownRefusalCode(error)) return { kind: 'refused', title: t('docs.locationRefused'), message: fileRefusalText(error, t) };
    return { kind: 'refused', message: t('docs.locationRefused'), detail: error.detail };
}

/** The last part of a typed path, for messages; the path itself is sent as typed. */
function pathName(path: string): string {
    return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
}

interface AddDocumentsProps {
    // The chat documents are attached to; null leaves them for the next new chat.
    chatId: string | null;
    chatName: string | null;
    // Called when an add starts, so the screen can clear its own library line.
    onStart?: () => void;
    // Opens the PC's file browser for the chat; unset, or with no chat, leaves the button out.
    onBrowse?: (chatId: string) => void;
    // The open chat, whose folders the PC reads a typed path from; unset leaves the path box out.
    pcChatId?: string | null;
    // Dev gallery only: the line shown on open, and the text in the path box.
    initialLine?: AddStart;
    initialPath?: string;
    // The add sheet's state lives in the screen, so its empty state can open it too.
    menuOpen: boolean;
    onMenuOpenChange: (open: boolean) => void;
    // False leaves the Add button to the screen; the sheet and the add line stay here.
    showButton?: boolean;
}

export function AddDocuments({ chatId, chatName, onStart, onBrowse, pcChatId, initialLine, initialPath, menuOpen, onMenuOpenChange, showButton = true }: AddDocumentsProps) {
    const pc = useNeedsPc();
    const t = useT();
    const add = useAddDocument();
    const addPath = useAddPcPath();
    const preflight = useSetupPreflight();
    const queryClient = useQueryClient();
    const holdForNextChat = useNextChatDocs((s) => s.add);
    const [line, setLine] = useState<AddLine | null>(() => (initialLine ? resolveStart(t, initialLine) : null));
    const [path, setPath, clearPath] = useSheetDraft('documents-add:path', initialPath ?? '');
    const [pathOpen, setPathOpen] = useState(false);
    const typeFirst = useTypeFirst(path, t('formNeed.folderPath'));
    const pathField = useRef<ComponentRef<typeof TextInput>>(null);
    const [includeSubfolders, setIncludeSubfolders, clearSubfolders] = useSheetDraft('documents-add:subfolders', false);
    const busy = line?.kind === 'busy';
    const pcOs = preflight.data?.os;
    // The example follows the PC's way of writing paths; darwin is a Mac too.
    const pathExample = pcOs == null ? undefined : phonePathExample(examplePath(/darwin/i.test(pcOs) ? 'Mac' : pcOs));

    function attachFailed(filename: string, attachError: Error): AddLine {
        const error = plainOr(t, 'docs.attachFailedAfterIndex', { chat: chatName ?? '' }, attachError);
        return { kind: 'failed', error: describeUploadError(t, { filename, error }) };
    }

    function indexedLine(document: DocumentResponse, filename: string, attachError: Error | null): AddLine {
        const name = isolateUnit(document.filename || filename);
        const held = heldImagesOf(document);
        if (document.indexing_status === 'failed' && held) return { kind: 'unreadable', message: heldImagesText(held, t) };
        if (document.indexing_status === 'failed') return { kind: 'unreadable', message: serverNotAddedText(document.error_kind, name, t) ?? t('docs.notAdded', { name }) };
        if (attachError) return attachFailed(filename, attachError);
        if (!chatId) holdForNextChat([document.id]);
        const attached = chatId ? t('docs.attached', { name, chat: chatName ?? '' }) : t('docs.willAttach', { name });
        // The PC matches by content, so a renamed copy comes back as the file already in the library.
        const sameAs = document.filename && document.filename !== filename && queryClient.getQueryData<DocumentListResponse>(queryKeys.documents)?.documents.some((d) => d.id === document.id) ? document.filename : null;
        return { kind: 'done', message: sameAs ? joinLines([t('docs.sameContents', { name: isolateUnit(filename), existing: isolateUnit(sameAs) }), attached], ' ') : attached };
    }

    // The PC's answer as it sent it, through the same formatting as a picked file's.
    function failedLine(err: unknown, filename: string): AddLine {
        if (err instanceof GaiaConsentDeclinedError) return { kind: 'canceled', message: describeError(err, t) };
        // An app build without uploads can't send a file to a paired PC; the request wraps its error, so look at the cause too.
        const refusal = [err, err instanceof Error ? err.cause : null].find((e) => (e as { code?: string } | null)?.code === 'unsupported_body');
        if (refusal) return { kind: 'unsupported', message: describeError(refusal, t) };
        if (isFileRefusal(err)) return refusedLine(t, err);
        const api = err instanceof GaiaApiError ? err : null;
        const kind = typeof api?.body?.status === 'string' ? api.body.status : null;
        const failure = describeHttpFailure(err, t);
        const error = kind === 'too_large' ? t('docs.tooLargeDetail', { max: String(api?.body?.max_mb) }) : failure.detail ?? failure.text;
        return failedAdd(t, { filename, error, status: api?.status, kind }, kind !== 'too_large' && !!failure.detail);
    }

    async function addOne(file: PickedFile, batch: { files: number }): Promise<{ line: AddLine; added: boolean }> {
        const unsupported = unsupportedTypeMessage(file.name);
        if (unsupported) return { line: { kind: 'failed', error: describeUploadError(t, { filename: file.name, error: unsupported }) }, added: false };
        setLine({ kind: 'busy', name: file.name });
        try {
            const { document, attachError } = await add.mutateAsync({ file, chatId, batch });
            return { line: indexedLine(document, file.name, attachError), added: document.indexing_status !== 'failed' };
        } catch (err) {
            return { line: failedLine(err, file.name), added: false };
        }
    }

    // Only the person's Add sends the path; the PC decides whether this chat may read it.
    async function submitPath() {
        const typed = path.trim();
        if (busy) return;
        if (!typed) {
            typeFirst.flag();
            pathField.current?.focus();
            return;
        }
        setPathOpen(false);
        if (!pcChatId) {
            setLine({ kind: 'unreadable', message: t('mobileApp.docs.pathNoPc', { screen: t('mobileApp.pairing.pcs.title') }) });
            return;
        }
        onStart?.();
        const name = pathName(cleanPastedPath(typed));
        setLine({ kind: 'busy', name });
        let next: AddLine;
        let added = false;
        try {
            const out = await addPath.mutateAsync({ path: typed, readChatId: pcChatId, chatId, onFolder: () => setLine({ kind: 'busy', name, folder: true }), recursive: includeSubfolders });
            if (out.kind === 'folder') {
                const ids = out.result.documents.map((d) => d.id);
                if (!chatId && ids.length > 0) holdForNextChat(ids);
                next = out.attachError ? attachFailed(name, out.attachError) : folderLine(t, name, out.result, includeSubfolders);
                added = true;
            } else {
                next = indexedLine(out.document, name, out.attachError);
                added = out.document.indexing_status !== 'failed';
            }
        } catch (err) {
            next = failedLine(err, name);
        }
        setLine(next);
        // A failed add keeps the typed path, so trying again is one tap.
        if (added) {
            clearPath();
            clearSubfolders();
        }
    }

    async function run(pick: () => Promise<PickedFile[]>) {
        // Before the picker opens: it leaves a copy of what is picked in the app's cache.
        if (inDemo()) {
            setLine({ kind: 'picker', message: t('mobileApp.demo.needs.attach') });
            return;
        }
        let files: PickedFile[];
        try {
            files = await pick();
        } catch (err) {
            setLine({ kind: 'picker', message: describeError(err, t) });
            return;
        }
        if (files.length === 0) return;
        onStart?.();
        let result: AddLine | null = null;
        const batch = { files: files.length };
        const names = { added: [] as string[], left: [] as string[] };
        const lines: AddLine[] = [];
        for (const file of files) {
            const { line: next, added } = await addOne(file, batch);
            names[added ? 'added' : 'left'].push(file.name);
            lines.push(next);
            // The first failure stays on screen; later successes don't hide it.
            if (!result || result.kind === 'done') result = next;
        }
        // The model can change partway: a Cancel then stops only the files that hadn't gone yet.
        if (lines.some((l) => l.kind === 'canceled') && !lines.every((l) => l.kind === 'canceled')) {
            const problem = lines.find((l) => l.kind !== 'canceled' && l.kind !== 'done');
            const detail = problem?.kind === 'failed' ? problem.error.detail : problem && 'message' in problem ? problem.message : undefined;
            result = { kind: 'canceled', message: partlyAdded(t, names.added, names.left), detail };
        }
        setLine(result);
    }

    const sheetActions = [
        { label: t('mobileApp.docs.add.photos'), icon: ImageIcon, disabled: busy, locked: pc, testID: 'docs-add-photos', onPress: () => void run(pickPhotos) },
        { label: t('mobileApp.docs.add.files'), icon: FileText, disabled: busy, locked: pc, testID: 'docs-add-file', onPress: () => void run(pickDocuments) },
        ...(onBrowse && chatId ? [{ label: t('chat.browseFiles'), icon: FolderOpen, disabled: busy, locked: pc, testID: 'docs-browse', onPress: () => onBrowse(chatId) }] : []),
        ...(pcChatId ? [{ label: t('mobileApp.docs.add.path'), icon: Pencil, disabled: busy, locked: pc, testID: 'docs-add-path', onPress: () => setPathOpen(true) }] : []),
    ];

    return (
        <Stack gap="sm">
            {showButton ? <AddButton onPress={() => onMenuOpenChange(true)} /> : null}
            <ActionSheet open={menuOpen} onClose={() => onMenuOpenChange(false)} title={t('mobileApp.docs.add')} actions={sheetActions} />
            <Sheet
                open={pathOpen}
                onClose={(reason?: SheetCloseReason) => {
                    // A blur-close keeps the typed path; the user's own close drops it.
                    if (reason !== 'blur') {
                        clearPath();
                        clearSubfolders();
                    }
                    setPathOpen(false);
                }}
                title={t('mobileApp.docs.add.path')}
            >
                <Stack gap="sm">
                    <LockGroup locked={pc}>
                        <Row gap="sm" align="center" stack>
                            <Stack flex={1}>
                                <TextField locked={pc}
                                    value={path}
                                    onChangeText={setPath}
                                    placeholder={pathExample}
                                    accessibilityLabel={t('docs.pathLabel')}
                                    literal
                                    url
                                    returnKeyType="go"
                                    onSubmitEditing={() => void submitPath()}
                                    inputRef={pathField}
                                    error={typeFirst.error}
                                    errorTone={typeFirst.tone}
                                    testID="docs-path"
                                />
                            </Stack>
                            <Button locked={pc} label={t('docs.index')} variant="secondary" disabled={busy} onPress={() => void submitPath()} testID="docs-path-add" />
                        </Row>
                    </LockGroup>
                    <Switch value={includeSubfolders} onValueChange={setIncludeSubfolders} label={t('docs.includeSubfolders')} disabled={busy} testID="docs-path-subfolders" />
                </Stack>
            </Sheet>
            {line?.kind === 'busy' ? (
                <Stack gap="xs">
                    <Text role="caption" tone="secondary">
                        {line.folder ? t('docs.indexingFolder', { name: isolateUnit(line.name) }) : t('docs.indexingFile', { name: isolateUnit(line.name) })}
                    </Text>
                    <ProgressLine />
                </Stack>
            ) : null}
            {line?.kind === 'done' ? <Notice tone="success" role="note" message={line.message} onDismiss={() => setLine(null)} /> : null}
            {line?.kind === 'folder' ? (
                <Notice tone={line.added ? 'success' : 'info'} role="status" message={line.message} detail={line.detail} onDismiss={() => setLine(null)} dismissLabel={t('docs.dismissFolder')} />
            ) : null}
            <Presence show={line?.kind === 'canceled'}>
                {line?.kind === 'canceled' ? <Notice tone="info" role="status" message={line.message} detail={line.detail} onDismiss={() => setLine(null)} /> : null}
            </Presence>
            {line?.kind === 'unsupported' ? <Notice tone="warning" message={line.message} onDismiss={() => setLine(null)} /> : null}
            {line?.kind === 'unreadable' || line?.kind === 'picker' ? (
                <Notice tone="danger" message={line.message} onDismiss={() => setLine(null)} />
            ) : null}
            {line?.kind === 'refused' ? <Notice tone="warning" title={line.title} message={line.message} detail={line.detail} onDismiss={() => setLine(null)} /> : null}
            {line?.kind === 'failed' ? (
                <Notice
                    tone={line.error.icon === 'warning' ? 'warning' : 'danger'}
                    title={line.error.title}
                    message={line.error.detail}
                    detail={line.detail}
                    onDismiss={() => setLine(null)}
                />
            ) : null}
        </Stack>
    );
}

/** The one Add button; the empty state shows the same one under its message. */
export function AddButton({ onPress, full }: { onPress: () => void; full?: boolean }) {
    const pc = useNeedsPc();
    const t = useT();
    return <Button locked={pc} label={t('mobileApp.docs.add')} icon={Plus} variant="secondary" full={full} testID="docs-add" onPress={onPress} />;
}
