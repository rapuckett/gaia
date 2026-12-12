// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, ScrollView, View } from 'react-native';
import type { ComponentRef } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate } from '@webui/i18n/registry';
import { middleTruncate } from '@webui/utils/format';
import { visibleName } from '@webui/utils/calendarApproval.core';
import { documentName, samePath } from '@webui/utils/documentPath.core';

import { useT } from '@/i18n/useT';
import { useChatStreamStore } from '@/state/chatStreams';
import { EmptyState, ErrorState, IconButton, LoadingState, Notice, Row, Screen, Stack, StatusDot, Text, UpButton } from '@/ui';
import { Check, Copy, FileText } from '@/ui/icons';

import { Markdown } from '../markdown/Markdown';
import { documentFailure } from './documentErrors';
import { useOpenDocument } from './openDocument';
import { followsEnd, turnDocuments } from './turnDocuments';
import { useArtifact } from './useArtifact';

/** Longer names are cut in the middle, so the extension stays visible. */
const NAME_CHARS = 22;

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

export interface DocumentViewProps {
    sessionId: string;
    path: string;
    onClose: () => void;
}

/** A document GAIA wrote, read-only on its own full screen over the chat: its text as it is on the PC, or as GAIA writes it. */
export function DocumentView(props: DocumentViewProps) {
    const t = useT();
    return (
        <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={props.onClose} supportedOrientations={['portrait', 'landscape']}>
            <SafeAreaProvider>
                <View style={{ flex: 1 }} accessibilityViewIsModal aria-modal accessibilityLabel={t('docPane.label')} testID="document-view">
                    <DocumentScreen {...props} />
                </View>
            </SafeAreaProvider>
        </Modal>
    );
}

function ErrorFor({ error, onRetry }: { error: unknown; onRetry: () => void }) {
    const t = useT();
    const failure = documentFailure(error, t);
    return <ErrorState title={failure.text} detail={failure.detail} onRetry={failure.retry ? onRetry : undefined} />;
}

export function DocumentScreen({ sessionId, path, onClose }: DocumentViewProps) {
    const t = useT();
    const turn = useChatStreamStore((s) => s.turns[sessionId]);
    const { draft: turnDraft, writes } = useMemo(() => turnDocuments(turn?.events ?? [], turn !== undefined && turn.status !== 'idle'), [turn]);
    const draft = turnDraft && samePath(turnDraft.path, path) ? turnDraft : null;
    const writing = draft?.status === 'writing';
    const stopped = draft?.status === 'stopped';
    const declined = draft?.status === 'declined';
    const unsaved = stopped || declined;
    // The file on the PC may be newer once a write finished or the draft ended.
    const { loaded, retry } = useArtifact(sessionId, path, `${writes}:${writing ? 'writing' : 'idle'}`);
    const [copyState, copy] = useCopy();
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const stick = useRef(true);

    const doc = loaded.state === 'ready' || loaded.state === 'deleted' ? loaded.doc : null;
    const shown = writing || (unsaved && !doc) ? draft.text : doc ? doc.content : null;
    const name = visibleName(documentName(path));
    const kind = doc?.kind ?? (/\.txt$/i.test(path) ? 'text' : 'markdown');
    const failed = loaded.state === 'failed' && !writing && !unsaved;
    const deleted = loaded.state === 'deleted';

    const copyLabel = t(copyState === 'copied' ? 'docPane.copied' : copyState === 'failed' ? 'docPane.copyFailed' : 'docPane.copy');
    useEffect(() => {
        if (copyState !== 'idle') AccessibilityInfo.announceForAccessibility(copyLabel);
    }, [copyState, copyLabel]);

    const status = writing
        ? ({ tone: 'running', key: 'docPane.status.writing' } as const)
        : stopped && loaded.state !== 'ready'
          ? ({ tone: 'attention', key: 'docPane.status.stopped' } as const)
          : declined && loaded.state !== 'ready'
            ? ({ tone: 'idle', key: 'docPane.status.declined' } as const)
            : deleted
            ? ({ tone: 'attention', key: 'docPane.status.deleted' } as const)
            : null;

    return (
        <Screen
            banner={null}
            header={
                <Stack paddingX="lg" paddingY="sm" gap="xs">
                    <Row gap="sm" accessibilityRole="header">
                        <UpButton onPress={onClose} testID="document-back" />
                        <Stack flex={1}>
                            <Text role="title" weight="semibold" numberOfLines={1} ellipsize="middle" dir="ltr" align="ltr">
                                {isolate(middleTruncate(name, NAME_CHARS), 'ltr')}
                            </Text>
                        </Stack>
                        <IconButton
                            icon={copyState === 'copied' ? Check : Copy}
                            label={copyLabel}
                            disabled={shown === null || shown.trim() === ''}
                            onPress={() => shown !== null && shown.trim() !== '' && copy(shown)}
                            testID="document-copy"
                        />
                    </Row>
                    {status ? <StatusDot tone={status.tone} label={t(status.key)} showLabel /> : null}
                </Stack>
            }
        >
            {copyState === 'failed' ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice tone="warning" message={t('docPane.copyFailed')} role="status" />
                </Stack>
            ) : null}
            {stopped ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice tone="warning" message={t('docPane.stoppedNote')} role="status" testID="document-stopped" />
                </Stack>
            ) : null}
            {declined ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice tone="info" message={t('docPane.declinedNote')} role="status" testID="document-declined" />
                </Stack>
            ) : null}
            {deleted ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice tone="warning" message={t('docPane.deletedNote')} role="status" testID="document-deleted" />
                </Stack>
            ) : null}
            {failed ? (
                <ErrorFor error={loaded.error} onRetry={retry} />
            ) : shown === null ? (
                <LoadingState title={t('docPane.loading')} />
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
                    {kind === 'text' ? (
                        <Text role="label" mono dir="auto" selectable>
                            {shown}
                        </Text>
                    ) : (
                        <Markdown text={shown} streaming={writing} file />
                    )}
                </ScrollView>
            )}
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
