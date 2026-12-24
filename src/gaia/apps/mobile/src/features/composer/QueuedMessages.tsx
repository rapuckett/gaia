// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { splitUploadedImages } from '@webui/utils/messageImages';

import { useCallback, useEffect, useRef, useState } from 'react';

import { GaiaApiError, GaiaError } from '@/api/errors';
import { describeHttpFailure, useT, type Translate } from '@/i18n/useT';
import { useWindowDimensions, View } from 'react-native';

import { UndoBar, useUndo } from '@/features/undo';
import { AnimatedRow, AnimatedRows, Button, Icon, IconButton, Presence, Row, Stack, Text, useTheme } from '@/ui';
import { VScrollFade } from '@/ui/layout/VScrollFade';
import { Image as ImageIcon, Pencil, RotateCcw, X } from '@/ui/icons';

import { wasDeclined, type HeldMessage } from './composerQueue';

/** What the list keeps while the message box grows: a card's text, its Remove and its Edit. */
export const QUEUE_ROOM = 112;
/** The most of the window the list takes; past it, it scrolls inside itself. */
const QUEUE_MAX_FRACTION = 0.4;

/** Whether any of these shows as a card; one going out right now already shows in the chat. */
export const showsCards = (items: readonly HeldMessage[]) => items.some((m) => m.state !== 'starting');

export interface QueuedMessagesProps {
    items: readonly HeldMessage[];
    onRemove(id: number): void;
    /** Takes a waiting or failed message out of the line and back into the message box. */
    onEdit?(id: number): void;
    /** Puts a removed message back at its place when Undo is pressed. */
    onRestore?(item: HeldMessage, index: number): void;
    onRetry(id: number): void;
    /** Absent when no running reply can take a message. */
    onSteer?(id: number): void;
    /** A reply is running in this chat, so queued messages wait for it. */
    replying: boolean;
    /** GAIA is still starting, so queued messages wait for it. */
    starting?: boolean;
    /** The chat refused the last try as busy, so the queue waits and tries again. */
    busyRetry?: boolean;
    /** Points kept clear above the first row, opening with it. */
    spaceAbove?: number;
    /** The most points the list may take, where something else needs the space. */
    maxHeight?: number;
    /** Told the height of the Undo bar, which never shrinks. */
    onUndoHeight?(height: number): void;
    /** Developer gallery: removes this message once on mount, so the Undo bar shows without a tap. */
    seedRemove?: number;
}

function stateLine(item: HeldMessage, { replying, starting, busyRetry }: Pick<QueuedMessagesProps, 'replying' | 'starting' | 'busyRetry'>, t: Translate): string {
    switch (item.state) {
        case 'failed':
            return t(wasDeclined(item) ? 'mobileApp.cloudConsent.jobStopped' : 'queue.notSentBare');
        case 'queued':
            if (item.note) return t('queue.steerRefused');
            if (replying) return t('queue.queued');
            if (starting) return t('queue.starting');
            return t(busyRetry ? 'queue.busy' : 'queue.next');
        case 'sending':
            return t('queue.sending');
        default:
            return t('queue.delivered');
    }
}

/** Our own wording for a failure (when it has any) and the PC's or the system's raw text. Rows saved as a plain string show it as the detail. */
function failureLines(item: HeldMessage, t: Translate): { text?: string; detail?: string } {
    const f = item.failure;
    if (!f) {
        const e = item.error;
        if (e === undefined || typeof e === 'string') return { detail: e };
        return { text: t(e.key, e.params), detail: e.detail };
    }
    const error = f.status === undefined ? new GaiaError(f.messageKey, f.params) : new GaiaApiError(f.status, f.detail ?? '', f.messageKey, f.params);
    const { text, detail } = describeHttpFailure(error, t);
    return { text, detail: detail ?? f.detail };
}

function FailureDetail({ item, t }: { item: HeldMessage; t: Translate }) {
    const { text, detail } = failureLines(item, t);
    return (
        <>
            {text ? (
                <Text role="label" tone="secondary" testID={`queued-reason-${item.id}`}>
                    {text}
                </Text>
            ) : null}
            {detail ? (
                <Text role="caption" tone="muted" mono dir="ltr" align="ltr" testID={`queued-error-${item.id}`}>
                    {detail}
                </Text>
            ) : null}
        </>
    );
}

/** Messages typed while GAIA answers, oldest first. */
export function QueuedMessages({ items, onRemove, onEdit, onRestore, onRetry, onSteer, replying, starting, busyRetry = false, spaceAbove, maxHeight, onUndoHeight, seedRemove }: QueuedMessagesProps) {
    const t = useT();
    const noop = useCallback(() => Promise.resolve(), []);
    const restore = useCallback((r: { item: HeldMessage; index: number }) => onRestore?.(r.item, r.index), [onRestore]);
    // The removal is applied at once, so nothing is sent during the hold; Undo puts the message back where it was.
    const undo = useUndo<{ item: HeldMessage; index: number }>({ commit: noop, onUndo: restore });
    const remove = (item: HeldMessage) => {
        const index = items.findIndex((m) => m.id === item.id);
        onRemove(item.id);
        if (onRestore) undo.defer({ item, index }, t('mobileApp.undo.queuedRemoved'));
    };
    const seeded = useRef(false);
    useEffect(() => {
        const item = items.find((m) => m.id === seedRemove);
        if (!item || seeded.current) return;
        seeded.current = true;
        remove(item);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <>
            <QueuedList items={items} onRemove={remove} onEdit={onEdit} onRetry={onRetry} onSteer={onSteer} replying={replying} starting={starting} busyRetry={busyRetry} spaceAbove={spaceAbove} maxHeight={maxHeight} />
            <View onLayout={(e) => onUndoHeight?.(e.nativeEvent.layout.height)}>
                <UndoBar undo={undo} testID="queued-undo-bar" />
            </View>
        </>
    );
}

interface QueuedListProps extends Omit<QueuedMessagesProps, 'onRemove' | 'onRestore' | 'onUndoHeight' | 'seedRemove'> {
    onRemove(item: HeldMessage): void;
}

function QueuedList({ items, onRemove, onEdit, onRetry, onSteer, replying, starting, busyRetry = false, spaceAbove = 0, maxHeight }: QueuedListProps) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const { height: windowHeight } = useWindowDimensions();
    const [lastHeight, setLastHeight] = useState(0);
    // A message going out right now already shows in the chat.
    const shown = items.filter((m) => m.state !== 'starting');
    return (
        // The cards give way to the message box, never the other way round; the newest stays in view.
        <VScrollFade maxHeight={maxHeight ?? Math.round(windowHeight * QUEUE_MAX_FRACTION)} style={{ flexShrink: 1, minHeight: 0 }} pinLast={lastHeight} keyboardShouldPersistTaps="handled" testID="queued-list">
        <Presence show={shown.length > 0} kind="height">
        <Stack paddingX="lg" testID="queued-messages" accessibilityRole="list">
            <AnimatedRows style={{ gap: space.sm, paddingTop: spaceAbove }}>
            {shown.map((item, i) => {
                // An uploaded picture is a link line in the text; it reads as a file chip, not raw markdown.
                const { text, images } = splitUploadedImages(item.text);
                const label = text || images.map((img) => img.name).join(', ');
                // Declining is the person's choice, so nothing here looks like a failure.
                const declined = wasDeclined(item);
                const failed = item.state === 'failed' && !declined;
                return (
                <AnimatedRow key={item.id} kind="slideUp">
                <View
                    testID={`queued-${item.id}`}
                    onLayout={i === shown.length - 1 ? (e) => setLastHeight(e.nativeEvent.layout.height) : undefined}
                    style={{
                        backgroundColor: colors.bgSecondary,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: failed ? colors.danger : colors.border,
                        borderStyle: item.state === 'queued' ? 'dashed' : 'solid',
                        paddingHorizontal: space.sm,
                        paddingVertical: space.sm,
                    }}
                >
                    <Stack gap="xs">
                        <Row gap="sm" align="center">
                            <Stack flex={1}>
                                {text ? (
                                    <Text role="ui" numberOfLines={declined ? 2 : 1} largeLines={2}>
                                        {text}
                                    </Text>
                                ) : null}
                                {images.length > 0 ? (
                                    <Row gap="xs" wrap>
                                        {images.map((img) => (
                                            <View
                                                key={img.src}
                                                testID={`queued-chip-${item.id}`}
                                                style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', paddingHorizontal: space.sm, paddingVertical: 1, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border }}
                                            >
                                                <Icon icon={ImageIcon} size="sm" tone="secondary" />
                                                <Text role="caption" tone="secondary" numberOfLines={1} dir="auto">
                                                    {img.name}
                                                </Text>
                                            </View>
                                        ))}
                                    </Row>
                                ) : null}
                            </Stack>
                            {item.state === 'queued' || item.state === 'failed' ? (
                                <IconButton
                                    icon={X}
                                    size="sm"
                                    label={t('queue.removeAria', { text: label })}
                                    onPress={() => onRemove(item)}
                                    testID={`queued-remove-${item.id}`}
                                />
                            ) : null}
                        </Row>
                        <Row gap="sm" align="center" wrap testID={`queued-actions-${item.id}`}>
                            {item.state === 'failed' ? (
                                <Button
                                    label={t('queue.sendAgain')}
                                    accessibilityLabel={t('queue.sendAgainAria', { text: label })}
                                    icon={RotateCcw}
                                    variant="ghost"
                                    size="sm"
                                    onPress={() => onRetry(item.id)}
                                    testID={`queued-retry-${item.id}`}
                                />
                            ) : null}
                            {item.state === 'queued' && onSteer ? (
                                <Button
                                    label={t('queue.steer')}
                                    variant="ghost"
                                    size="sm"
                                    onPress={() => onSteer(item.id)}
                                    testID={`queued-steer-${item.id}`}
                                />
                            ) : null}
                            {onEdit && (item.state === 'queued' || item.state === 'failed') ? (
                                <Button
                                    label={t('queue.edit')}
                                    accessibilityLabel={t('queue.editAria', { text: label })}
                                    icon={Pencil}
                                    variant="ghost"
                                    size="sm"
                                    onPress={() => onEdit(item.id)}
                                    testID={`queued-edit-${item.id}`}
                                />
                            ) : null}
                        </Row>
                        <Text role="caption" tone={failed ? 'danger' : 'secondary'} testID={`queued-status-${item.id}`}>
                            {stateLine(item, { replying, starting, busyRetry }, t)}
                        </Text>
                        {failed ? <FailureDetail item={item} t={t} /> : null}
                    </Stack>
                </View>
                </AnimatedRow>
                );
            })}
            </AnimatedRows>
        </Stack>
        </Presence>
        </VScrollFade>
    );
}
