// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import {
    documentMeta,
    elapsed,
    failureHint,
    formatFullTimestamp,
    formatTimestamp,
    isIndexing,
    progressLabel,
    progressPercent,
    splitFailureReason,
} from '@webui/utils/documentLibrary.core';
import { isStandInFailure, serverFailureText, waitsForServerReturn } from '@webui/utils/documentFailure';
import { formatSize } from '@webui/utils/format';
import { heldImagesOf, heldImagesText, onlyWaits, readsSoon } from '@webui/utils/heldImages';

import type { DocumentListResponse, IndexProgress } from '@/api/client.types';
import { useT, timeWords } from '@/i18n/useT';
import { useLargeText } from '@/ui/theme/a11y';
import { Badge, Button, Disclosure, Icon, IconButton, ListRow, ProgressLine, Row, Sheet, Stack, Swap, Text, LockGroup } from '@/ui';
import { Eye, FileText, Link2, RotateCcw, Square, Trash2 } from '@/ui/icons';
import { useNeedsPc } from '@/features/states/useNeedsPc';

interface DocumentRowProps {
    document: DocumentListResponse['documents'][number];
    /** Set while the PC reports how far indexing has got. */
    progress?: IndexProgress;
    /** When the row was first seen indexing, and now, both epoch ms. */
    startedAt?: number;
    now: number;
    retrying: boolean;
    /** Where the document already is: the chat the library opened from, and the next new chat. */
    inChat?: boolean;
    inNextChat?: boolean;
    /** False when the library adds to the next new chat. */
    hasChat?: boolean;
    /** Set for a complete document not yet in the target: its chat's quoted title, null for the next chat. */
    attach?: { chatName: string | null; onAttach: (docId: string) => void; busy?: boolean };
    /** Set when the document can be previewed or shared from the phone; the phone never opens anything on the PC. */
    onPreview?: (docId: string, name: string) => void;
    onCancel: (docId: string) => void;
    onRetry: (docId: string) => void;
    onRemove: (docId: string) => void;
}

// Name (extension kept), then the state: size and when it was indexed, how far indexing has got, or why it failed.
export function DocumentRow({ document: doc, progress, startedAt, now, retrying, inChat = false, inNextChat = false, hasChat = false, attach, onPreview, onCancel, onRetry, onRemove }: DocumentRowProps) {
    const pc = useNeedsPc();
    const t = useT();
    const largeText = useLargeText();
    const [reasonOpen, setReasonOpen] = useState(false);
    const [nameOpen, setNameOpen] = useState(false);
    const status = doc.indexing_status || 'complete';
    const indexed = doc.indexed_at ? formatTimestamp(doc.indexed_at, timeWords(t)) : '';
    const full = doc.indexed_at ? formatFullTimestamp(doc.indexed_at, t) : '';
    const size = isolate(formatSize(doc.file_size), 'ltr');
    const running = isIndexing(status);
    // The sentence says it all, so a file that waits for a yes shows no badge and no error.
    const waitsFor = running ? null : heldImagesOf(doc);
    const held = waitsFor && heldImagesText(waitsFor, t);
    const failed = status === 'failed' && !held;
    const hint = failureHint(t, doc.error_kind);
    const serverReason = serverFailureText(doc.error_kind, t);
    const waiting = waitsForServerReturn(doc.error_kind);
    const standIn = isStandInFailure(doc.last_error);
    const reason = doc.last_error && !standIn && !hint && !serverReason ? splitFailureReason(doc.last_error) : null;
    // The one line the failed block shows under the badge; the badge reads the same words aloud.
    const shownLine = hint ?? serverReason ?? reason?.summary ?? t('mobileApp.docs.failedSeePc');
    const pct = progress ? progressPercent(progress) : null;
    const indexingText = startedAt ? t.hint(t('docs.indexingLabel'), elapsed(startedAt, now)) : t('docs.indexing');

    const meta = documentMeta(t, doc, { inThisChat: inChat, inNextChat, hasChat });

    const badge =
        failed ? (
            <Badge
                tone={waiting ? 'warning' : 'danger'}
                label={hint ? t('docs.cantRead') : waiting ? t('docs.waiting') : t('docs.failed')}
                accessibilityLabel={
                    hint ? `${t('docs.cantRead')}: ${hint}` : t(waiting ? 'docs.waitingAria' : 'docs.failedAria', { error: shownLine })
                }
            />
        ) : status === 'cancelled' ? (
            <Badge tone="neutral" label={t('docs.cancelled')} />
        ) : status === 'missing' ? (
            <Badge tone="warning" label={t('docs.missing')} />
        ) : null;

    const rowLabel = [doc.filename, ...(running || badge ? [] : [size, ...(full ? [t('docs.indexedAt', { time: full })] : [])]), ...(meta ? [meta] : []), ...(held ? [held] : [])].join(', ');

    const retryButton = (
        <Button locked={pc}
            size="sm"
            variant={hint ? 'secondary' : 'ghost'}
            icon={RotateCcw}
            label={retrying ? t('docs.retrying') : t('docs.retry')}
            accessibilityLabel={t('docs.retryAria', { name: doc.filename })}
            disabled={retrying}
            onPress={() => onRetry(doc.id)}
        />
    );

    const actions = running ? (
        <Button locked={pc} size="sm" variant="secondary" icon={Square} label={t('docs.cancel')} accessibilityLabel={t('docs.cancelIndexingAria', { name: doc.filename })} onPress={() => onCancel(doc.id)} />
    ) : (
        <Row gap="xs" wrap={largeText} testID="doc-actions">
            {failed && largeText ? retryButton : null}
            {attach && status === 'complete' ? (
                <IconButton locked={pc}
                    icon={Link2}
                    size="sm"
                    testID="doc-attach"
                    label={attach.chatName === null ? t('docs.attachNextAria', { name: doc.filename }) : t('docs.attachAria', { name: doc.filename, chat: attach.chatName })}
                    busy={attach.busy}
                    onPress={() => attach.onAttach(doc.id)}
                />
            ) : null}
            {onPreview && doc.filepath && status === 'complete' ? (
                <IconButton locked={pc} icon={Eye} label={t('mobileApp.docs.previewShare', { name: doc.filename })} size="sm" onPress={() => onPreview(doc.id, doc.filename)} />
            ) : null}
            <IconButton locked={pc} icon={Trash2} label={t('docs.removeAria', { name: doc.filename })} size="sm" onPress={() => onRemove(doc.id)} />
        </Row>
    );

    return (
        <LockGroup locked={pc} inset={16}>
            <Stack>
                <ListRow
                    title={isolate(doc.filename, 'ltr')}
                    subtitle={running || badge ? undefined : indexed ? `${size} · ${indexed}` : size}
                    detail={meta || undefined}
                    detailTone="muted"
                    leading={<Icon icon={FileText} size="md" tone="secondary" />}
                    titleEllipsize="middle"
                    titleLines={largeText ? 2 : 1}
                    // The whole name, where one line cuts it.
                    onPress={() => setNameOpen(true)}
                    trailing={largeText ? undefined : actions}
                    testID="doc-row-main"
                    accessibilityLabel={rowLabel}
                />
                <Sheet open={nameOpen} onClose={() => setNameOpen(false)} title={isolate(doc.filename, 'ltr')} />
                {badge ? (
                    <Stack paddingX="lg" paddingY="xs">
                        <Row gap="sm" align="center" wrap>
                            <Stack>{badge}</Stack>
                            {/* Not beside the name, where it leaves too little room for a file name to stay on one line. */}
                            {failed && !largeText ? retryButton : null}
                        </Row>
                    </Stack>
                ) : null}
                {largeText ? (
                    // Room above the icons, so a tap beside one never reaches the row and its sheet.
                    <Stack paddingX="lg" paddingY="md" align="start" testID="doc-actions-below">
                        {actions}
                    </Stack>
                ) : null}
                {running ? (
                    <Stack paddingX="lg" paddingY="xs">
                        <ProgressLine
                            value={pct === null ? undefined : pct / 100}
                            label={progress ? `${progressLabel(progress, t)}${pct === null ? '' : ` · ${isolate(`${pct}%`, 'ltr')}`}` : indexingText}
                        />
                    </Stack>
                ) : null}
                {waitsFor && held ? (
                    <Swap keyed={held}>
                        <Stack gap="xs" paddingX="lg" paddingY="xs" align="start" testID="doc-held">
                            <Text role="caption" tone={onlyWaits(waitsFor) ? 'muted' : 'warning'}>{held}</Text>
                            {readsSoon(waitsFor) ? null : (
                                <Button locked={pc}
                                    size="sm"
                                    variant="secondary"
                                    icon={RotateCcw}
                                    label={retrying ? t('docs.held.reading') : t('docs.held.readAgain')}
                                    accessibilityLabel={t('docs.held.aria', { action: t('docs.held.readAgain'), name: doc.filename })}
                                    disabled={retrying}
                                    onPress={() => onRetry(doc.id)}
                                />
                            )}
                        </Stack>
                    </Swap>
                ) : null}
                {failed ? (
                    <Stack gap="xs" paddingX="lg" paddingY="xs">
                        {hint ? <Text role="caption" tone="secondary">{hint}</Text> : null}
                        {serverReason ? <Text role="caption" tone="secondary">{serverReason}</Text> : null}
                        {reason && reason.more ? (
                            <Disclosure title={reason.summary} open={reasonOpen} onToggle={() => setReasonOpen((o) => !o)}>
                                <Text role="caption" tone="muted" dir="ltr" align="ltr">{reason.more}</Text>
                            </Disclosure>
                        ) : reason ? (
                            <Text role="caption" tone="muted" dir="ltr" align="ltr">{reason.summary}</Text>
                        ) : !hint && !serverReason ? (
                            <Text role="caption" tone="secondary">{t('mobileApp.docs.failedSeePc')}</Text>
                        ) : null}
                    </Stack>
                ) : null}
            </Stack>
        </LockGroup>
    );
}
