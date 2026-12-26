// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { notifyManager } from '@tanstack/react-query';

import { isolate, isolateUnit, translateDraw } from '@webui/i18n/registry';
import { FILTER_AFTER, filterNeedle, matchesName } from '@webui/utils/documentLibrary.core';
import { heldImagesOf, heldImagesText, readHere } from '@webui/utils/heldImages';

import type { DocumentListResponse } from '@/api/client.types';
import { GaiaConsentDeclinedError } from '@/api/errors';
import { useAttachDocument, useCancelIndexing, useDocumentRemoval, useDocuments, useHarness, useIndexingView, useLoadGate, type IndexingSeed, useReindexDocument, useSession } from '@/data';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { openSettings } from '@/features/settings/openSettings';
import { useReadError } from '@/features/states/WaitsForPc';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { plainOr, useT } from '@/i18n/useT';
import { LoadGateView } from '@/features/states/LoadGateView';
import { Icon, ListSkeleton, Notice, Row, Screen, SearchField, SectionHeader, SectionList, Stack, Text, useTheme } from '@/ui';
import { FileText } from '@/ui/icons';

import { AddButton, AddDocuments, type AddStart, type StartMessage } from './AddDocuments';
import { DocumentRow } from './DocumentRow';
import { libraryStats } from './libraryStats';
import { loadFailedText } from './loadFailedText';
import { useAnnounceHeldChange } from './useAnnounceHeldChange';
import { useNextChatDocs } from './nextChatDocs';
import { TargetChooser, type LibraryTarget } from './TargetChooser';

export interface DocumentsScreenProps {
    // The chat the library was opened from, if any.
    chatId?: string;
    // Opens the PC's file browser for a chat.
    onBrowseFiles?: (chatId: string) => void;
    // Opens a library document's preview and share screen, from the chat the library was opened from.
    onPreview?: (chatId: string, docId: string, name: string) => void;
    // Dev gallery only: opens the screen already in a transient state.
    initial?: LibraryStart;
}

export interface LibraryStart {
    target?: LibraryTarget;
    note?: StartMessage;
    // A failed action: the message and the error filled into it, translated like production's.
    error?: StartMessage & { cause: unknown };
    // A document id: its removal is waiting on Undo.
    removing?: string;
    add?: AddStart;
    // The text in the PC path box.
    path?: string;
    // A frozen clock and when each row began indexing, so the elapsed time is the same on every shot.
    indexing?: IndexingSeed;
    // The text in the filter box.
    filter?: string;
}

function startError(t: ReturnType<typeof useT>, error: LibraryStart['error']): string | null {
    if (!error) return null;
    return plainOr(t, error.key, error.params, error.cause);
}

// A failed library action (remove, cancel) shows here until dismissed; only one shows at a time.
export function useActionError(first: string | null = null) {
    const [error, setError] = useState<string | null>(first);
    return { error, report: setError, dismiss: () => setError(null) };
}

interface OpenChat {
    id: string;
    /** Quoted, for messages. */
    name: string;
    title: string;
    documentIds: readonly string[];
    /** False until the chat has loaded, while which documents it holds is still unknown. */
    loaded: boolean;
}

export function DocumentsScreen(props: DocumentsScreenProps) {
    return (
        <PageReads>
            <DocumentsScreenPage {...props} />
        </PageReads>
    );
}

function DocumentsScreenPage({ chatId, onBrowseFiles, onPreview, initial }: DocumentsScreenProps) {
    return chatId ? <ChatLibrary chatId={chatId} onBrowseFiles={onBrowseFiles} onPreview={onPreview} initial={initial} /> : <Library chat={null} initial={initial} />;
}

function ChatLibrary({ chatId, onBrowseFiles, onPreview, initial }: { chatId: string; onBrowseFiles?: (chatId: string) => void; onPreview?: DocumentsScreenProps['onPreview']; initial?: LibraryStart }) {
    const t = useT();
    const session = useSession(chatId);
    const title = session.data?.title || t.bare('docs.untitledChat');
    return <Library chat={{ id: chatId, title, name: `“${title}”`, documentIds: session.data?.document_ids ?? [], loaded: session.data !== undefined }} onBrowseFiles={onBrowseFiles} onPreview={onPreview} initial={initial} />;
}

function Library({ chat, onBrowseFiles, onPreview, initial }: { chat: OpenChat | null; onBrowseFiles?: (chatId: string) => void; onPreview?: DocumentsScreenProps['onPreview']; initial?: LibraryStart }) {
    const t = useT();
    const { space } = useTheme();
    const query = useDocuments();
    const gate = useLoadGate([query]);
    const readError = useReadError(query.error);
    // Document search off under Settings › Features: the PC refuses adds, so none are offered.
    const docsOff = useHarness().data?.parts.document_search === false;
    const [target, setTarget] = useState<LibraryTarget>(initial?.target ?? 'chat');
    const action = useActionError(startError(t, initial?.error));
    const [note, setNote] = useState<string | null>(initial?.note ? t(initial.note.key, initial.note.params) : null);
    const attachDocument = useAttachDocument();
    const [attaching, setAttaching] = useState<ReadonlySet<string>>(new Set());
    const attachingRef = useRef(new Set<string>());
    const nextIds = useNextChatDocs((s) => s.ids);
    const addNext = useNextChatDocs((s) => s.add);
    // The open chat when documents go there, else null: the next new chat.
    const targetChat = chat && target === 'chat' ? chat : null;
    const removal = useDocumentRemoval((r, error) => action.report(plainOr(t, 'docs.deleteFailed', { name: r.name }, error)));
    const startRemoving = initial?.removing;
    useEffect(() => {
        if (startRemoving) removal.remove({ id: startRemoving, name: nameOfStart(query.data?.documents, startRemoving) });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startRemoving, !!query.data]);
    const cancel = useCancelIndexing();
    const reindex = useReindexDocument();
    const all = query.data?.documents ?? [];
    const documents = all.filter((d) => d.id !== removal.pending?.id);
    const view = useIndexingView(all, initial?.indexing);
    useAnnounceHeldChange(documents);
    const stats = libraryStats(documents, t);
    const [menuOpen, setMenuOpen] = useState(false);
    const [filter, setFilter] = useState(initial?.filter ?? '');
    const needle = filterNeedle(filter, documents.length);
    const shown = documents.filter((d) => matchesName(d.filename, needle));
    const nameOf = (id: string) => all.find((d) => d.id === id)?.filename ?? id;
    const onCancel = (id: string) => {
        action.dismiss();
        cancel.mutate(id, { onError: (e) => action.report(plainOr(t, 'docs.cancelFailed', { name: nameOf(id) }, e)) });
    };
    const onRetry = (id: string) => {
        action.dismiss();
        const doc = all.find((d) => d.id === id);
        const waits = heldImagesOf(doc);
        reindex.mutate(
            // A row that says the images stay on the PC keeps to it, whoever reads them by the time of the tap.
            { id, ...(waits && readHere(waits) ? { imageReader: waits.reader } : doc?.images_held ? { held: true } : {}) },
            {
                onSuccess: (read) => {
                    const held = heldImagesOf(read);
                    if (held) action.report(heldImagesText(held, t));
                },
                onError: (e) => action.report(e instanceof GaiaConsentDeclinedError ? t('mobileApp.cloudConsent.jobStopped') : plainOr(t, 'docs.retryFailed', { name: nameOf(id) }, e)),
            },
        );
    };
    const onRemove = (id: string) => {
        action.dismiss();
        removal.remove({ id, name: nameOf(id) });
    };
    const onAttach = (id: string) => {
        action.dismiss();
        setNote(null);
        if (!targetChat) {
            addNext([id]);
            setNote(t('docs.willAttach', { name: nameOf(id) }));
            return;
        }
        const key = attachKey(targetChat.id, id);
        if (attachingRef.current.has(key)) return;
        attachingRef.current.add(key);
        setAttaching((cur) => new Set(cur).add(key));
        const done = () => {
            attachingRef.current.delete(key);
            setAttaching((cur) => new Set([...cur].filter((x) => x !== key)));
        };
        // `mutateAsync`: `mutate` callbacks run only for the last of several taps.
        attachDocument.mutateAsync({ sessionId: targetChat.id, docId: id }).then(
            () => {
                // Queued behind the list's own update, so the button doesn't turn back before the row moves.
                notifyManager.schedule(done);
                setNote(t('docs.attached', { name: isolateUnit(nameOf(id)), chat: targetChat.name }));
            },
            (e: Error) => {
                done();
                action.report(plainOr(t, 'docs.attachFailed', { name: nameOf(id), chat: targetChat.name }, e));
            },
        );
    };
    const attachedIds = targetChat ? targetChat.documentIds : nextIds;
    const sections = documentGroups(shown, attachedIds, !!targetChat, t);
    const loadFailed = readError ? loadFailedText(t, readError) : null;
    const retry = { label: t('docs.loadRetry'), onPress: () => void query.refetch() };
    const empty = documents.length === 0;
    const adder = <AddDocuments showButton={!empty} menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} chatId={targetChat?.id ?? null} chatName={chat?.name ?? null} onStart={action.dismiss} onBrowse={onBrowseFiles} pcChatId={chat?.id ?? null} initialLine={initial?.add} initialPath={initial?.path} />;

    const top = (
        <>
            {query.data ? (
                <Stack gap="md" paddingX="gutter" paddingY="sm" testID="docs-top">
                    {docsOff ? (
                        <Notice
                            tone="info"
                            role="status"
                            message={t('docs.offInFeatures')}
                            action={{ label: t('docs.openFeatures'), onPress: () => openSettings('features') }}
                            testID="docs-off-in-features"
                        />
                    ) : null}
                    <TargetChooser chatTitle={chat?.title ?? null} target={target} onChange={setTarget} />
                    {chat ? null : (
                        <Text role="caption" tone="muted" testID="docs-intro">
                            {t('docs.nextChatOnly')}
                        </Text>
                    )}
                    {docsOff ? null : adder}
                </Stack>
            ) : null}
            {removal.pending ? (
                <Stack paddingX="gutter" paddingY="sm">
                    <Notice
                        tone="info"
                        role="note"
                        message={t('docs.removed', { name: isolate(removal.pending.name, 'ltr') })}
                        action={{ label: t('docs.undo'), onPress: removal.undo }}
                    />
                </Stack>
            ) : null}
        </>
    );
    const header = <ScreenHeader title={translateDraw(t.locale, 'docs.title')} />;

    return (
        <Screen header={header}>
            <SectionList<(typeof shown)[number], DocSection>
                sections={sections}
                stickySectionHeadersEnabled={false}
                renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
                keyExtractor={(d) => d.id}
                accessibilityLabel={t('docs.title')}
                contentContainerStyle={{ paddingBottom: space.xl, flexGrow: empty ? 1 : undefined }}
                ListEmptyComponent={
                    // The list clones this element with onLayout, which a Fragment rejects.
                    <View style={{ flexGrow: 1 }}>
                        <LoadGateView gate={gate} skeleton={<ListSkeleton rows={4} />} describe={(e) => loadFailedText(t, e)} />
                        {query.data && empty ? (
                            <Stack flex={1} align="center" justify="center" gap="md" padding="xl" testID="docs-empty">
                                <Icon icon={FileText} size="lg" tone="muted" />
                                <Text role="title" weight="semibold" align="center">
                                    {t('docs.empty')}
                                </Text>
                                <Text tone="secondary" align="center">
                                    {t('docs.emptyHintPhone')}
                                </Text>
                                {docsOff ? null : (
                                    <Row justify="center">
                                        <AddButton onPress={() => setMenuOpen(true)} />
                                    </Row>
                                )}
                            </Stack>
                        ) : null}
                    </View>
                }
                ListHeaderComponent={
                    <>
                        <ShownAsOf />
                        {top}
                        <Stack gap="sm" paddingX="gutter" paddingY="sm">
                            {note ? <Notice tone="success" role="note" message={note} onDismiss={() => setNote(null)} /> : null}
                            {loadFailed && !empty ? <Notice tone="danger" message={loadFailed.text} detail={loadFailed.detail} action={retry} /> : null}
                            {action.error ? <Notice tone="danger" message={action.error} onDismiss={action.dismiss} dismissLabel={t('docs.dismissError')} /> : null}
                            {documents.length > FILTER_AFTER ? (
                                <SearchField value={filter} onChangeText={setFilter} placeholder={t.bare('docs.filterPlaceholder')} accessibilityLabel={t('docs.filterAria')} testID="docs-filter" />
                            ) : null}
                            {needle && shown.length === 0 ? (
                                <Text role="caption" tone="muted" testID="docs-filter-none">
                                    {t('docs.filterNone', { text: isolate(filter.trim(), 'ltr') })}
                                </Text>
                            ) : null}
                            {stats ? (
                                <Row gap="sm" wrap>
                                    <Text role="caption" tone="secondary">
                                        {`${stats.readable} · ${isolate(stats.size, 'ltr')}`}
                                    </Text>
                                    {stats.unreadable ? (
                                        <Text role="caption" tone="danger">
                                            {stats.unreadable}
                                        </Text>
                                    ) : null}
                                    {stats.serverWaiting ? (
                                        <Text role="caption" tone="warning">
                                            {stats.serverWaiting}
                                        </Text>
                                    ) : null}
                                    {stats.needsRetry ? (
                                        <Text role="caption" tone="danger">
                                            {stats.needsRetry}
                                        </Text>
                                    ) : null}
                                </Row>
                            ) : null}
                        </Stack>
                    </>
                }
                renderItem={({ item }) => (
                    <DocumentRow
                        document={item}
                        progress={view.progress[item.id]}
                        startedAt={view.startedAt[item.id]}
                        now={view.now}
                        retrying={reindex.isPending && reindex.variables.id === item.id}
                        inChat={!!targetChat?.documentIds.includes(item.id)}
                        inNextChat={nextIds.includes(item.id)}
                        hasChat={!!targetChat}
                        // Until the chat loads it can't say which documents it holds, so nothing is offered that could be a duplicate.
                        attach={docsOff || (targetChat && !targetChat.loaded) || attachedIds.includes(item.id) ? undefined : { chatName: targetChat?.name ?? null, onAttach, busy: !!targetChat && attaching.has(attachKey(targetChat.id, item.id)) }}
                        onPreview={chat && onPreview ? (docId, name) => onPreview(chat.id, docId, name) : undefined}
                        onCancel={onCancel}
                        onRetry={onRetry}
                        onRemove={onRemove}
                    />
                )}
            />
        </Screen>
    );
}

const attachKey = (chatId: string, docId: string) => `${chatId}\n${docId}`;

interface DocSection {
    key: string;
    title: string;
    data: DocumentListResponse['documents'];
}

// What the target already holds first, then the rest of the library; an empty group has no header.
export function documentGroups(docs: DocumentListResponse['documents'], attachedIds: readonly string[], hasChat: boolean, t: ReturnType<typeof useT>): DocSection[] {
    const here = docs.filter((d) => attachedIds.includes(d.id));
    const other = docs.filter((d) => !attachedIds.includes(d.id));
    return [
        { key: 'here', title: hasChat ? t('docs.group.here') : t('docs.group.next'), data: here },
        { key: 'other', title: here.length > 0 ? t('docs.group.other') : t('docs.group.all'), data: other },
    ].filter((g) => g.data.length > 0);
}

function nameOfStart(docs: readonly { id: string; filename: string }[] | undefined, id: string): string {
    return docs?.find((d) => d.id === id)?.filename ?? id;
}
