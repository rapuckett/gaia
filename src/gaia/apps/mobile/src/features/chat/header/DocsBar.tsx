// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { LayoutAnimationConfig } from 'react-native-reanimated';

import { pluralKey } from '@webui/i18n/registry';
import { dateLocale } from '@webui/i18n/translator';
import { needsRetry, waitsForServerReturn } from '@webui/utils/documentFailure';
import { indexLimitHit, PASSAGES_AT_ONCE, SEARCHED_AT_ONCE } from '@webui/utils/docsLimits.core';
import { heldImagesOf, heldImagesText } from '@webui/utils/heldImages';

import type { DocumentListResponse } from '@/api/client.types';
import { useDetachDocument, useDocuments, useSession } from '@/data';
import { ltr, useDirection, useT } from '@/i18n/useT';
import { FileName, Button, Icon, IconButton, Notice, Pressable, Presence, Row, Surface, Text, FirstLine, useTheme, VScrollFade } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';
import { TITLE_MAX_FONT_SCALE, useLargeText } from '@/ui/theme/a11y';
import { typeScale } from '@/ui/tokens/type';
import { CircleAlert, CircleCheck, FileText, X } from '@/ui/icons';

import { failureNotice } from './failureText';

type LibraryDocument = DocumentListResponse['documents'][number];

const COLLAPSED_PILLS = 3;
const DIMMED = { opacity: 0.55 };
const PILL = { maxWidth: '100%' } as const;
const NAME = { flexShrink: 1, minWidth: 0 } as const;
const SHRINKS = { flexShrink: 1, minHeight: 0 } as const;
const UNSEEN = { position: 'absolute', width: '100%', height: 1 } as const;
/** A pill's name stops growing here, or one file fills the header. */
const PILL_MAX_FONT_SCALE = 1.6;

/** `count` is the line above the pills, `pills` everything under it at its own height, `pill` and `next` the first two pills. */
export type DocsPart = 'count' | 'pills' | 'pill' | 'next';

/** How much of a pill shows its first line: the inset, the border and one line of the name. */
export function usePillFirstLine(): number {
    const { fontScale } = useWindowDimensions();
    const { space } = useTheme();
    const rtl = useDirection() === 'rtl';
    return space.xs + 1 + lineHeightOf(typeScale.body, 'body', rtl) * Math.min(fontScale, PILL_MAX_FONT_SCALE);
}

export interface DocsFit {
    /** The count line is out of the way for now; a screen reader still reads it. */
    aside?: boolean;
    /** Names keep to one line. */
    oneLine?: boolean;
    /** The bar's cap; past it the pills scroll. */
    maxHeight?: number;
    /** Space under the bar, outside its cap. */
    gapBelow?: number;
    /** Told each part's height: 0 with no documents, else kept while it is aside or on one line. */
    onHeight?(part: DocsPart, height: number): void;
}

interface DocsBarProps extends DocsFit {
    sessionId: string;
    onFailed: (failure: { text: string; detail?: string }) => void;
    onManage?: () => void;
}

/** The documents in this chat, under the header; renders nothing when there are none. Given less height than it needs, its pills scroll. */
export function DocsBar({ sessionId, onFailed, onManage, aside = false, oneLine = false, maxHeight, gapBelow, onHeight }: DocsBarProps) {
    const t = useT();
    const largeText = useLargeText();
    const { space } = useTheme();
    const { height: windowHeight } = useWindowDimensions();
    const session = useSession(sessionId);
    const library = useDocuments();
    const detach = useDetachDocument();
    const [expanded, setExpanded] = useState(false);
    const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
    const inFlight = useRef(new Set<string>());

    const ids = new Set(session.data?.document_ids ?? []);
    const docs = (library.data?.documents ?? [])
        .filter((d) => ids.has(d.id))
        .sort((a, b) => (b.last_accessed_at || b.indexed_at || '').localeCompare(a.last_accessed_at || a.indexed_at || ''));
    // A removed pill stays busy until the chat's list drops it, so it never turns back to normal on the way out.
    if (session.data && [...removing].some((id) => !ids.has(id))) setRemoving(new Set([...removing].filter((id) => ids.has(id))));
    const shown = docs.length > 0;
    useEffect(() => {
        if (shown) return;
        for (const part of ['count', 'pills', 'pill', 'next'] as const) onHeight?.(part, 0);
    }, [shown, onHeight]);
    if (!shown) return <Presence show={false} />;
    const measure = (part: DocsPart) => (e: LayoutChangeEvent) => onHeight?.(part, e.nativeEvent.layout.height);

    const failedDocs = docs.filter((d) => d.indexing_status === 'failed');
    const failedCount = failedDocs.length;
    const waitingCount = failedDocs.filter((d) => waitsForServerReturn(d.error_kind)).length;
    const retryCount = failedDocs.filter((d) => needsRetry(d.error_kind)).length;
    const unreadableCount = failedCount - waitingCount - retryCount;
    const summaryTone = unreadableCount + retryCount > 0 ? 'danger' : waitingCount > 0 ? 'warning' : 'success';
    const readable = docs.length - failedCount;
    const label = t.compose((say) =>
        [
            readable > 0 ? say(pluralKey('docsBar.count', readable), { n: readable }) : null,
            unreadableCount > 0 ? say(pluralKey('docsBar.failed', unreadableCount), { n: unreadableCount }) : null,
            waitingCount > 0 ? say(pluralKey('docsBar.serverWaiting', waitingCount), { n: waitingCount }) : null,
            retryCount > 0 ? say(pluralKey('docsBar.needsRetry', retryCount), { n: retryCount }) : null,
        ]
            .filter(Boolean)
            .join(' · '),
    );
    const countLabel = failedCount > 0 ? label : t.plural('docsBar.aria', readable);
    const byId = new Map(docs.map((d) => [d.id, d]));
    const loadOrder = (session.data?.document_ids ?? []).flatMap((id) => {
        const d = byId.get(id);
        return d && d.indexing_status !== 'failed' ? [d] : [];
    });
    const limitHit = indexLimitHit(loadOrder);
    const visible = expanded ? docs : docs.slice(0, COLLAPSED_PILLS);
    const hidden = docs.length - COLLAPSED_PILLS;

    const remove = (doc: LibraryDocument) => {
        if (inFlight.current.has(doc.id)) return;
        inFlight.current.add(doc.id);
        setRemoving((cur) => new Set(cur).add(doc.id));
        // `mutateAsync`: `mutate` callbacks run only for the last of several removals.
        detach.mutateAsync({ sessionId, docId: doc.id }).then(
            () => {
                inFlight.current.delete(doc.id);
                if (docs.length - 1 <= COLLAPSED_PILLS) setExpanded(false);
            },
            (err: unknown) => {
                inFlight.current.delete(doc.id);
                setRemoving((cur) => new Set([...cur].filter((id) => id !== doc.id)));
                onFailed(failureNotice(err, t, { withReason: 'chat.detachFailed', noReason: 'mobileApp.chat.detachFailedShort' }, { name: ltr(doc.filename) }));
            },
        );
    };

    return (
        // Removing the last document takes the whole bar, so it fades too.
        <Presence show style={SHRINKS}>
        <View style={[SHRINKS, { paddingHorizontal: space.lg, paddingVertical: space.xs, gap: space.xs, maxHeight, marginBottom: gapBelow }]} testID="docs-bar">
            <LayoutAnimationConfig skipEntering>
                <Presence show={!aside} kind="height">
                    <View onLayout={measure('count')} testID="docs-count">
                    <Row align="start" gap="xs">
                        <FirstLine role="label" maxScale={TITLE_MAX_FONT_SCALE}>
                            <Icon icon={failedCount > 0 ? CircleAlert : CircleCheck} size="sm" tone={summaryTone} />
                        </FirstLine>
                        <Text role="label" tone="secondary" maxScale={TITLE_MAX_FONT_SCALE} accessibilityLabel={countLabel}>
                            {label}
                        </Text>
                    </Row>
                    </View>
                </Presence>
            </LayoutAnimationConfig>
            {aside ? <View accessible accessibilityLabel={countLabel} style={UNSEEN} testID="docs-count-unseen" /> : null}
            <VScrollFade maxHeight={windowHeight} style={SHRINKS} keyboardShouldPersistTaps="handled" testID="docs-scroll">
                <View onLayout={oneLine ? undefined : measure('pills')} style={{ gap: space.xs }} testID="docs-pills">
                    <Row gap="xs" wrap align="center">
                        {visible.map((doc) => {
                            const failed = doc.indexing_status === 'failed';
                            const busy = removing.has(doc.id);
                            const held = heldImagesOf(doc);
                            return (
                                <Presence key={doc.id} show style={PILL}>
                                <View testID={`doc-pill-${doc.id}`} style={[PILL, busy && DIMMED]} onLayout={oneLine ? undefined : doc === visible[0] ? measure('pill') : doc === visible[1] ? measure('next') : undefined}>
                                <Surface tone="card" radius={largeText ? 'md' : 'full'} border padding="xs" testID={`doc-pill-surface-${doc.id}`}>
                                    <Row gap="xs">
                                        {/* In a view of its own, so a long name can't squeeze the mark. */}
                                        <View>
                                            <Icon icon={failed ? CircleAlert : FileText} size="sm" tone={failed ? (waitsForServerReturn(doc.error_kind) ? 'warning' : 'danger') : 'secondary'} />
                                        </View>
                                        {/* Gives way to the mark and the button, so a long name is cut inside the pill. */}
                                        <View style={NAME}>
                                            <Pressable
                                                accessibilityRole="text"
                                                accessibilityLabel={held ? `${doc.filename}. ${heldImagesText(held, t)}` : failed ? t(waitsForServerReturn(doc.error_kind) ? 'docsBar.serverTitle' : needsRetry(doc.error_kind) ? 'docsBar.busyTitle' : 'docsBar.failedTitle', { name: doc.filename }) : doc.filename}
                                                minSize={32}
                                            >
                                                <FileName lines={largeText && !oneLine ? 2 : 1} maxScale={PILL_MAX_FONT_SCALE}>{doc.filename}</FileName>
                                            </Pressable>
                                        </View>
                                        <IconButton
                                            icon={X}
                                            size="sm"
                                            label={t('docsBar.remove', { name: doc.filename })}
                                            busy={busy}
                                            onPress={() => remove(doc)}
                                        />
                                    </Row>
                                </Surface>
                                </View>
                                </Presence>
                            );
                        })}
                        {!expanded && hidden > 0 ? (
                            <Button variant="secondary" size="sm" label={t('docsBar.more', { n: hidden })} onPress={() => setExpanded(true)} />
                        ) : null}
                        {expanded && hidden > 0 ? (
                            <Button variant="secondary" size="sm" label={t('docsBar.less')} onPress={() => setExpanded(false)} />
                        ) : null}
                        {onManage ? <Button variant="secondary" label={t('docsBar.manage')} onPress={onManage} testID="docs-manage" /> : null}
                    </Row>
                    {limitHit ? (
                        <Notice
                            tone="warning"
                            testID="docs-past-limit"
                            role="status"
                            message={
                                limitHit === 'size'
                                    ? t('docsBar.pastSize', { passages: PASSAGES_AT_ONCE.toLocaleString(dateLocale(t)), n: readable })
                                    : t('docsBar.pastCap', { limit: SEARCHED_AT_ONCE, n: readable })
                            }
                        />
                    ) : null}
                </View>
            </VScrollFade>
        </View>
        </Presence>
    );
}
