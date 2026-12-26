// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Platform, ScrollView, TextInput, View } from 'react-native';
import type { ComponentRef, ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate, type MessageKey } from '@webui/i18n/registry';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName, samePath } from '@webui/utils/documentPath.core';

import { sessionArtifactsPath } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useDirection, useT } from '@/i18n/useT';
import { useChatStreamStore } from '@/state/chatStreams';
import { Button, EmptyState, ErrorState, FileName, TitleBar, IconButton, LoadingState, Notice, Screen, SegmentedControl, Sheet, SheetScope, Stack, StatusDot, Text, UpButton, useTheme, WindowPane, type StatusTone } from '@/ui';
import { NUMBER_PAD_DONE_BAR_FOOTPRINT, NumberPadDoneBar, setNumberPadFocused } from '@/ui/controls/NumberPadDoneBar';
import { Check, Copy, FileText } from '@/ui/icons';
import { contentDir, inputAlign } from '@/ui/text/direction';
import { a11yVisibility } from '@/ui/theme/a11y';
import { fontFamily } from '@/ui/theme/fonts';
import { space } from '@/ui/tokens/space';

import { Markdown } from '../markdown/Markdown';
import { documentFailure, saveFailure } from './documentErrors';
import { useOpenDocument } from './openDocument';
import { followsEnd, turnDocuments } from './turnDocuments';
import { AUTOSAVE_MS, useArtifact } from './useArtifact';


/** Tapping Copy shows its answer this long. */
const COPIED_MS = 2000;

type CopyState = 'idle' | 'copied' | 'failed';

function useCopy(): [CopyState, (text: string) => void] {
    const [state, setState] = useState<CopyState>('idle');
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    const copy = useCallback((text: string) => {
        const done = (next: CopyState) => {
            setState(next);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => setState('idle'), COPIED_MS);
        };
        Clipboard.setStringAsync(text).then(
            () => done('copied'),
            (error: unknown) => {
                console.error('Copying the document failed', error);
                done('failed');
            },
        );
    }, []);
    return [state, copy];
}

type DocView = 'preview' | 'edit';

export interface DocumentViewProps {
    sessionId: string;
    path: string;
    onClose: () => void;
    /** Where the screen opens; Preview unless a scene asks for Edit. */
    initialView?: DocView;
    /** How long after typing stops an edit is saved; scenes hold it to show a state. */
    autosaveMs?: number;
    /** The PC is known not to take this phone's saves, as the device gate says; scenes set it. */
    editRefused?: boolean;
}

/** A document GAIA wrote, on its own full screen over the chat: its text as it is on the PC, or as GAIA writes it, and an editor that saves to the PC as its pane does. */
export function DocumentView(props: DocumentViewProps) {
    const t = useT();
    const { colors } = useTheme();
    // The screen decides what Back means: leave Edit first, and never drop unsaved text.
    const back = useRef<() => void>(props.onClose);
    const leave = useRef<() => void>(props.onClose);
    return (
        <Modal visible animationType="slide" presentationStyle="fullScreen" backdropColor={colors.bgPrimary} onRequestClose={() => back.current()} supportedOrientations={['portrait', 'landscape']}>
            <SafeAreaProvider>
                <SheetScope>
                    <View
                        style={{ flex: 1 }}
                        accessibilityViewIsModal
                        aria-modal
                        accessibilityLabel={t('docPane.label')}
                        onAccessibilityEscape={() => leave.current()}
                        testID="document-view"
                    >
                        <WindowPane>
                            <DocumentScreen {...props} backRef={back} leaveRef={leave} />
                        </WindowPane>
                        {/* The app's own bar sits in the window under this Modal, so the keyboard here needs its own. */}
                        <NumberPadDoneBar />
                    </View>
                </SheetScope>
            </SafeAreaProvider>
        </Modal>
    );
}

function ErrorFor({ error, onRetry }: { error: unknown; onRetry: () => void }) {
    const t = useT();
    const failure = documentFailure(error, t);
    return <ErrorState title={failure.text} detail={failure.detail} onRetry={failure.retry ? onRetry : undefined} />;
}

type Doc = ReturnType<typeof useArtifact>;

/** The PC pane's status, in its order and tones; where this phone can't edit, only what the PC itself did. */
function statusOf(doc: Doc, writing: boolean, ended: 'stopped' | 'declined' | null, editing: boolean): { key: MessageKey; tone: StatusTone } | null {
    if (writing) return { key: 'docPane.status.writing', tone: 'running' };
    if (ended === 'stopped' && doc.loaded.state !== 'ready') return { key: 'docPane.status.stopped', tone: 'attention' };
    if (ended === 'declined' && doc.loaded.state !== 'ready') return { key: 'docPane.status.declined', tone: 'idle' };
    if (doc.loaded.state === 'deleted') return { key: 'docPane.status.deleted', tone: 'attention' };
    if (!editing) return null;
    if (doc.conflict) return { key: 'docPane.status.changedOnDisk', tone: 'attention' };
    if (doc.saving === 'failed') return { key: 'docPane.status.notSaved', tone: 'attention' };
    if (doc.saving === 'saving') return { key: 'docPane.status.saving', tone: 'idle' };
    if (doc.merged) return { key: 'docPane.status.merged', tone: 'success' };
    if (doc.draft !== null) return { key: 'docPane.status.unsaved', tone: 'idle' };
    if (doc.saving === 'saved') return { key: 'docPane.status.saved', tone: 'success' };
    return null;
}

function Editor({ value, rtlUi, label, readOnly, onChange, onBlur }: { value: string; rtlUi: boolean; label: string; readOnly: boolean; onChange: (text: string) => void; onBlur: () => void }) {
    const { colors, type } = useTheme();
    const [focused, setFocused] = useState(false);
    // Until the user touches it, the caret sits at the start; at the end, iOS scrolls a long document to its last line on open.
    const [touched, setTouched] = useState(false);
    const rtl = contentDir(value, rtlUi ? 'rtl' : 'ltr') === 'rtl';
    // The iOS Done bar floats over the editor's bottom; the caret stays above it.
    const doneBar = Platform.OS === 'ios' && focused;
    useEffect(() => () => setNumberPadFocused(false), []);
    return (
        <View style={{ flex: 1, paddingBottom: doneBar ? NUMBER_PAD_DONE_BAR_FOOTPRINT : 0 }}>
            <TextInput
                value={value}
                onChangeText={onChange}
                multiline
                editable={!readOnly}
                autoCorrect={false}
                spellCheck={false}
                autoCapitalize="sentences"
                accessibilityLabel={label}
                // A multiline field has no return key to close the keyboard: Done does, as on the number pad.
                selection={touched ? undefined : { start: 0, end: 0 }}
                onFocus={() => { setFocused(true); setTouched(true); setNumberPadFocused(true); }}
                onBlur={() => { setFocused(false); setNumberPadFocused(false); onBlur(); }}
                selectionColor={colors.accentSolid}
                testID="document-editor"
                style={{
                    flex: 1,
                    textAlignVertical: 'top',
                    paddingHorizontal: space.gutter,
                    paddingTop: space.sm,
                    paddingBottom: space.lg,
                    color: colors.textPrimary,
                    fontFamily: fontFamily({ weight: 'regular', mono: false, display: false }),
                    fontSize: type.body,
                    lineHeight: Math.round(type.body * 1.5),
                    textAlign: inputAlign(rtl),
                    writingDirection: rtl ? 'rtl' : 'ltr',
                }}
            />
        </View>
    );
}

/** The name takes the header's whole row, on two lines at most, with the extension kept. */
function TitleName({ name, onCut }: { name: string; onCut: (cut: boolean) => void }) {
    return (
        <View style={{ minWidth: 0 }} testID="document-title-slot">
            <FileName role="title" weight="semibold" lines={2} align="ltr" onCut={onCut} testID="document-title">
                {name}
            </FileName>
        </View>
    );
}

/** The save status under the header: its tone's mark and the full text, wrapping; read out politely when it changes. */
function StatusLine({ tone, text }: { tone: StatusTone; text: string }) {
    return (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.xs }} testID="document-status">
            <View {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}>
                <StatusDot tone={tone} label={text} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text role="caption" tone="secondary">
                    {text}
                </Text>
            </View>
        </View>
    );
}

function LeaveSheet({ open, name, onStay, onLeave }: { open: boolean; name: string; onStay: () => void; onLeave: () => void }) {
    const t = useT();
    return (
        <Sheet
            open={open}
            onClose={onStay}
            title={t('mobileApp.docEdit.leave.title')}
            footer={
                <Stack gap="sm">
                    <Button label={t('mobileApp.docEdit.leave.stay')} variant="primary" full wrap onPress={onStay} testID="document-leave-stay" />
                    <Button label={t('mobileApp.docEdit.leave.go')} variant="secondary" full wrap onPress={onLeave} testID="document-leave-go" />
                </Stack>
            }
        >
            <Text role="body" tone="secondary">
                {t('mobileApp.docEdit.leave.body', { name: isolate(name, 'ltr') })}
            </Text>
        </Sheet>
    );
}

export function DocumentScreen({ sessionId, path, onClose, initialView = 'preview', autosaveMs = AUTOSAVE_MS, editRefused: refusedHere = false, backRef, leaveRef }: DocumentViewProps & { backRef?: { current: () => void }; leaveRef?: { current: () => void } }) {
    const t = useT();
    const rtlUi = useDirection() === 'rtl';
    const turn = useChatStreamStore((s) => s.turns[sessionId]);
    const { draft: turnDraft, writes } = useMemo(() => turnDocuments(turn?.events ?? [], turn !== undefined && turn.status !== 'idle'), [turn]);
    const live = turnDraft && samePath(turnDraft.path, path) ? turnDraft : null;
    const writing = live?.status === 'writing';
    const stopped = live?.status === 'stopped';
    const declined = live?.status === 'declined';
    const ended = stopped ? 'stopped' : declined ? 'declined' : null;
    const editRefused = useDeviceRefused('PUT', sessionArtifactsPath(sessionId, 'content')) || refusedHere;
    // The file on the PC may be newer once a write finished or the draft ended.
    const doc = useArtifact(sessionId, path, `${writes}:${writing ? 'writing' : 'idle'}`, writing, autosaveMs, editRefused);
    const unavailable = doc.refused;
    const [chosenView, setView] = useState<DocView>(initialView);
    const [paused, setPaused] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const [askLeave, setAskLeave] = useState(false);
    const [nameCut, setNameCut] = useState(false);
    const [copyState, copy] = useCopy();
    const [askedEmptyCopy, setAskedEmptyCopy] = useState(false);
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const stick = useRef(true);

    const loaded = doc.loaded;
    const shownDoc = loaded.state === 'ready' || loaded.state === 'deleted' ? loaded.doc : null;
    // A draft that never reached the PC is shown as it was left, under its notice.
    const unsavedDraft = live && !writing && loaded.state !== 'ready' ? live.text : null;
    const shown: string | null = writing ? live.text : unsavedDraft ?? doc.draft ?? shownDoc?.content ?? null;
    const name = visibleName(documentName(path));
    const kind = shownDoc?.kind ?? (/\.txt$/i.test(path) ? 'text' : 'markdown');
    const failed = loaded.state === 'failed' && !writing && !ended;
    const deleted = loaded.state === 'deleted';
    const readOnlyReason = doc.doc?.read_only_reason ?? null;
    const editable = loaded.state === 'ready' && readOnlyReason === null && !unavailable;
    const status = statusOf(doc, writing, ended, !unavailable);

    const copyLabel = t(copyState === 'copied' ? 'docPane.copied' : copyState === 'failed' ? 'docPane.copyFailed' : 'docPane.copy');
    useEffect(() => {
        if (copyState !== 'idle') AccessibilityInfo.announceForAccessibility(copyLabel);
    }, [copyState, copyLabel]);

    // GAIA started writing this file mid-edit: Preview takes over and the user's text waits.
    const [wasWritingView, setWasWritingView] = useState(writing);
    if (writing !== wasWritingView) {
        setWasWritingView(writing);
        setPaused(writing && chosenView === 'edit');
        if (writing) setView('preview');
    }
    // Edit only while it is possible; typed text keeps the editor even when saving it is not.
    const view: DocView = chosenView === 'edit' && (unavailable || (!editable && doc.draft === null)) ? 'preview' : chosenView;

    // Said once when GAIA starts the document and once when it is ready; the streaming text itself is never announced.
    const wasWriting = useRef(writing);
    useEffect(() => {
        if (writing && !wasWriting.current) AccessibilityInfo.announceForAccessibility(t('docPane.announce.writing', { name }));
        else if (!writing && wasWriting.current && !ended) AccessibilityInfo.announceForAccessibility(t('docPane.announce.ready', { name }));
        wasWriting.current = writing;
    }, [writing, ended, name, t]);

    // "Saved" is said once the person has left Edit, not on every pause in typing.
    const sayWhenSaved = useRef(false);
    useEffect(() => {
        if (!sayWhenSaved.current || view !== 'preview') return;
        if (doc.saving === 'saved' && doc.draft === null) {
            sayWhenSaved.current = false;
            AccessibilityInfo.announceForAccessibility(t('docPane.status.saved'));
        } else if (doc.saving === 'failed' || doc.conflict) {
            sayWhenSaved.current = false;
        }
    }, [view, doc.saving, doc.draft, doc.conflict, t]);

    const toPreview = () => {
        if (view === 'edit') sayWhenSaved.current = true;
        setView('preview');
        if (doc.draft !== null && !doc.conflict) doc.saveNow();
    };

    // Leaving saves first; text that can't be saved now is never left without asking.
    const canSave = !doc.conflict && doc.saving !== 'failed' && !unavailable && !writing;
    const requestLeave = () => {
        if (doc.draft === null && doc.saving !== 'saving') {
            onClose();
        } else if (doc.draft !== null && !canSave) {
            setAskLeave(true);
        } else {
            setLeaving(true);
            doc.saveNow();
        }
    };
    if (leaving && doc.draft !== null && (doc.conflict || doc.saving === 'failed' || doc.refused)) {
        setLeaving(false);
        setAskLeave(true);
    }
    useEffect(() => {
        if (leaving && doc.draft === null && doc.saving !== 'saving') onClose();
    }, [leaving, doc.draft, doc.saving, onClose]);

    const handleBack = () => {
        if (view === 'edit') toPreview();
        else requestLeave();
    };
    useEffect(() => {
        if (backRef) backRef.current = handleBack;
        // VoiceOver's scrub leaves the screen as Up does: saved first, or asked about.
        if (leaveRef) leaveRef.current = requestLeave;
    });

    const onEdit = (next: string) => {
        if (next === 'edit') {
            sayWhenSaved.current = false;
            setView('edit');
        } else {
            toPreview();
        }
    };

    const notice = (node: ReactNode) => (
        <Stack paddingX="lg" paddingY="xs">
            {node}
        </Stack>
    );
    const failure = doc.saving === 'failed' && !doc.refused ? saveFailure(doc.saveError, t) : null;
    const showViews = !unavailable && shown !== null && !failed && !(ended && loaded.state !== 'ready');

    return (
        <Screen
            banner={null}
            keyboard="avoid"
            header={
                <Stack paddingX="lg" paddingY="sm" gap="sm">
                    <TitleBar
                        start={<UpButton onPress={requestLeave} testID="document-back" />}
                        end={
                            <IconButton
                                icon={copyState === 'copied' ? Check : Copy}
                                scaled
                                label={copyLabel}
                                onPress={() => (shown !== null && shown.trim() !== '' ? copy(shown) : setAskedEmptyCopy(true))}
                                testID="document-copy"
                            />
                        }
                    >
                        <TitleName name={name} onCut={setNameCut} />
                    </TitleBar>
                    {status ? (
                        <StatusLine tone={status.tone} text={t(status.key)} />
                    ) : unavailable && loaded.state === 'ready' ? (
                        <Text role="caption" tone="muted" testID="document-edit-on-pc">
                            {t('mobileApp.docEdit.onPcOnly')}
                        </Text>
                    ) : null}
                    {showViews ? (
                        <SegmentedControl
                            accessibilityLabel={t('docPane.view.label')}
                            options={[
                                { value: 'preview', label: t.bare('docPane.view.preview'), accessibilityLabel: t('docPane.view.preview') },
                                { value: 'edit', label: t.bare('docPane.view.edit'), accessibilityLabel: t('docPane.view.edit'), disabled: !editable || writing },
                            ]}
                            value={writing ? 'preview' : view}
                            onChange={onEdit}
                            testID="document-views"
                        />
                    ) : null}
                </Stack>
            }
        >
            {askedEmptyCopy && (shown === null || shown.trim() === '') ? notice(<Notice tone="info" role="status" message={t('mobileApp.docs.nothingToCopy')} onDismiss={() => setAskedEmptyCopy(false)} />) : null}
            {copyState === 'failed' ? notice(<Notice tone="warning" message={t('docPane.copyFailed')} role="status" />) : null}
            {doc.conflict ? (
                <Stack paddingX="lg" paddingY="xs" gap="sm">
                    <Notice tone="warning" message={t('docPane.conflict.message')} testID="document-conflict" />
                    <Button label={t('docPane.conflict.keepMine')} variant="secondary" full wrap disabled={writing} onPress={doc.keepMine} testID="document-keep-mine" />
                    <Button label={t('docPane.conflict.useTheirs')} variant="secondary" full wrap onPress={doc.useTheirs} testID="document-use-theirs" />
                </Stack>
            ) : null}
            {failure ? (
                <Stack paddingX="lg" paddingY="xs" gap="sm">
                    <Notice tone="danger" message={failure.text} detail={failure.detail} testID="document-save-failed" />
                    <Button label={t('docPane.saveAgain')} variant="secondary" disabled={writing} onPress={doc.saveNow} testID="document-save-again" />
                </Stack>
            ) : null}
            {writing && paused ? notice(<Notice tone="info" message={t('docPane.paused')} role="status" testID="document-paused" />) : null}
            {stopped ? notice(<Notice tone="warning" message={t('docPane.stoppedNote')} role="status" testID="document-stopped" />) : null}
            {declined ? notice(<Notice tone="info" message={t('docPane.declinedNote')} role="status" testID="document-declined" />) : null}
            {deleted ? notice(<Notice tone="warning" message={t('docPane.deletedNote')} role="status" testID="document-deleted" />) : null}
            {readOnlyReason && !unavailable && view === 'preview' && !writing
                ? notice(<Notice tone="info" message={t(`docPane.readOnly.${readOnlyReason}`)} role="status" testID="document-read-only" />)
                : null}
            {failed ? (
                <ErrorFor error={loaded.error} onRetry={doc.retry} />
            ) : shown === null ? (
                <LoadingState title={t('docPane.loading')} />
            ) : view === 'edit' && !writing ? (
                <Editor value={shown} rtlUi={rtlUi} label={t('docPane.editorLabel', { name })} readOnly={!editable} onChange={doc.setDraft} onBlur={() => { if (doc.draft !== null && !doc.conflict) doc.saveNow(); }} />
            ) : shown.trim() === '' ? (
                <EmptyState title={t('docPane.emptyDocument')} icon={FileText} />
            ) : (
                <ScrollView
                    ref={scrollRef}
                    style={{ flex: 1 }}
                    contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
                    onScroll={(e) => {
                        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                        stick.current = followsEnd(contentSize.height, contentOffset.y, layoutMeasurement.height);
                    }}
                    scrollEventThrottle={64}
                    onContentSizeChange={() => {
                        if (writing && stick.current) scrollRef.current?.scrollToEnd({ animated: false });
                    }}
                    testID="document-body"
                >
                    {nameCut ? (
                        <Text role="caption" tone="secondary" selectable dir="ltr" align="ltr" testID="document-full-name">
                            {isolate(name, 'ltr')}
                        </Text>
                    ) : null}
                    {kind === 'text' ? (
                        <Text role="label" mono dir="auto" selectable>
                            {shown}
                        </Text>
                    ) : (
                        <Markdown text={shown} streaming={writing} file />
                    )}
                </ScrollView>
            )}
            <LeaveSheet open={askLeave} name={name} onStay={() => setAskLeave(false)} onLeave={() => { setAskLeave(false); onClose(); }} />
        </Screen>
    );
}

/** Mounted once in the chat screen: shows the document a card opened, and closes it when the chat does. */
export function DocumentViewHost({ sessionId }: { sessionId: string }) {
    const target = useOpenDocument((s) => s.target);
    const close = useOpenDocument((s) => s.close);
    useEffect(() => close, [sessionId, close]);
    if (!target || target.sessionId !== sessionId) return null;
    return <DocumentView key={target.path} sessionId={sessionId} path={target.path} onClose={close} />;
}
