// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, View, type TextInput, type ViewStyle } from 'react-native';

import { bracketParts } from '@webui/i18n/registry';
import { MAX_MESSAGE_CHARS } from '@webui/utils/messageLimits';
import { pickSkillCommand } from '@webui/utils/skillCommands.core';

import { plainFailure, useT } from '@/i18n/useT';
import { IconButton, Notice, Row, Stack, Surface, TextField } from '@/ui';
import { ArrowUp, AudioLines, Square } from '@/ui/icons';
import { INPUT_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { AttachButton } from './AttachButton';
import { AttachmentChips } from './AttachmentChips';
import { ChipFitContext } from './ChipFitContext';
import { CHIP_GAP, collapsedChips, type RoomId } from './chipRoom';
import { pickedFromPaste } from './pickFiles';
import { SkillMenu } from './SkillMenu';
import type { Attachments } from './useAttachments';

export interface ComposerProps {
    /** Give `value` and `onChange` together to control the text; leave both out to let the composer keep it. */
    value?: string;
    onChange?(value: string): void;
    /** Returns false to keep the text in the box, as when an answer matches none of a question's choices. */
    onSend(text: string): boolean | void;
    onStop?(): void;
    /** A reply is running: Send queues the next message and Stop appears. */
    running?: boolean;
    /** Replaces the placeholder: `composer.queueNext` while running, else `composer.placeholder`. */
    placeholder?: string;
    /** Why the box can't be used right now; shown as the hint under the box, and read aloud with the input. */
    disabledReason?: string;
    /** GAIA waits on a question: Send answers it instead of queueing. */
    answering?: boolean;
    /** The chat is being created: the text stays editable and Send waits. */
    starting?: boolean;
    /** Files attached to the message: the + button, a chip each, and their links go out with the text. */
    attachments?: Attachments;
    /** Opens the attach menu, with Paste image offered (developer gallery). */
    attachMenu?: { open?: boolean; paste?: boolean };
    /** The text input, for a screen that focuses it after filling the box. */
    inputRef?: Ref<ComponentRef<typeof TextInput>>;
    /** Turns the typed text into the message to send (research mode's `/research` prefix); attachments' links are added after. */
    wrap?(text: string): string;
    /** A promise when this send must first read something (research mode's skill list); a rejection keeps the message in the box. */
    prepare?(text: string): Promise<void> | null;
    leftControls?: ReactNode;
    rightControls?: ReactNode;
    /** Opens voice mode; its button takes Send's place while the box is empty. */
    onVoice?(): void;
}

// About the web box's 240 px cap at the body text size.
const MAX_LINES = 9;

// Row flow follows the layout direction, so Arabic mirrors without left/right.
// Attach, Stop and Send keep their size; the chips give way first.
const FIXED: ViewStyle = { flexDirection: 'row', alignItems: 'center', flexShrink: 0, gap: 8 };
const CHIPS: ViewStyle = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexGrow: 1, flexShrink: 1, minWidth: 0, gap: CHIP_GAP };
const GROUP: ViewStyle = { flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0, gap: CHIP_GAP };
// The other chips collapse to icons in chipRoom; none draw over another.
const LEFT: ViewStyle = { ...GROUP, flexShrink: 0 };

export function Composer({
    value,
    onChange,
    onSend,
    onStop,
    placeholder: placeholderText,
    running = false,
    answering = false,
    disabledReason,
    starting = false,
    onVoice,
    attachments,
    attachMenu,
    inputRef,
    wrap,
    prepare,
    leftControls,
    rightControls,
}: ComposerProps) {
    const t = useT();
    const [own, setOwn] = useState('');
    const [stopping, setStopping] = useState(false);
    const [prepareError, setPrepareError] = useState<unknown>(null);
    const preparing = useRef(false);
    const latest = useRef('');
    const [chipsWidth, setChipsWidth] = useState(0);
    const [fullWidths, setFullWidths] = useState<Partial<Record<RoomId, number>>>({});
    const text = value ?? own;
    useEffect(() => {
        latest.current = text;
    });
    const report = useCallback(
        (id: RoomId, width: number) => setFullWidths((prev) => (prev[id] === width ? prev : { ...prev, [id]: width })),
        [],
    );
    const chipFit = useMemo(() => ({ collapsed: collapsedChips(fullWidths, chipsWidth), report }), [fullWidths, chipsWidth, report]);

    // The web box takes pasted files of any type, as the desktop's does; a phone pastes through the attach menu.
    const addPicked = attachments?.add;
    useEffect(() => {
        if (Platform.OS !== 'web' || !addPicked || disabledReason) return;
        const onPaste = (e: ClipboardEvent) => {
            if (!(e.target as Element | null)?.closest?.('[data-testid="composer-input"]')) return;
            // Files win over text: apps often put the file's name on the clipboard beside it.
            const files = Array.from(e.clipboardData?.items ?? [])
                .filter((item) => item.kind === 'file')
                .map((item) => item.getAsFile())
                .filter((f): f is File => f !== null);
            if (files.length === 0) return;
            e.preventDefault();
            addPicked(pickedFromPaste(files));
        };
        document.addEventListener('paste', onPaste);
        return () => document.removeEventListener('paste', onPaste);
    }, [addPicked, disabledReason]);

    // Reset during render, so a later reply never starts out as Stopping.
    if (!running && stopping) setStopping(false);

    const setText = (next: string) => {
        if (prepareError) setPrepareError(null);
        if (value === undefined) setOwn(next);
        onChange?.(next);
    };

    const message = text.trim();
    // What goes out is the text plus a link for each uploaded file.
    // An answer to a waiting question is a reply, never a research topic.
    const outgoing = wrap && !answering ? wrap(message) : message;
    const sent = attachments ? attachments.compose(outgoing) : outgoing;
    const tooLong = sent.length > MAX_MESSAGE_CHARS;
    const hasContent = message.length > 0 || !!attachments?.hasUploaded;
    const refused = attachments?.items.filter((a) => a.error) ?? [];
    // First-strong isolates keep a Latin file name in one piece inside Arabic text.
    const refusedNames = refused.map((a) => `\u2068${a.name}\u2069`).join(t.bare('composer.refusedJoin'));
    const canSend = !disabledReason && !starting && !attachments?.uploading && hasContent && !tooLong && !refusedNames;

    // Clears without blurring, so the keyboard stays up for the next message.
    const deliver = (message: string) => {
        const out = wrap && !answering ? wrap(message) : message;
        if (onSend(attachments ? attachments.compose(out) : out) !== false) {
            setText('');
            attachments?.clear();
        }
    };

    const send = () => {
        if (!canSend || preparing.current) return;
        const wait = answering ? null : prepare?.(message);
        if (!wait) {
            deliver(message);
            return;
        }
        preparing.current = true;
        setPrepareError(null);
        wait.then(
            () => {
                // Edited during the wait: the box now holds the message the person means, so it stays unsent.
                if (latest.current.trim() === message) deliver(message);
            },
            (e: unknown) => setPrepareError(e),
        ).finally(() => {
            preparing.current = false;
        });
    };

    const stop = () => {
        setStopping(true);
        onStop?.();
    };

    // While a reply runs, an empty draft has nothing to queue, so Stop stands alone; a waiting question keeps Send.
    const showSend = !running || hasContent || !!answering;
    const showVoice = !!onVoice && showSend && !running && !hasContent && !answering && !disabledReason && !starting;
    const sendLabel = answering ? t('composer.sendAnswer') : running && message ? t('composer.queue') : t('composer.send');
    const spoken = disabledReason ?? placeholderText ?? (running ? t('composer.queueNext') : t('composer.placeholder'));
    // A placeholder can't draw the muted English half, so it shows the Arabic alone; screen readers get both.
    // A blocked box leaves it empty: the hint line below carries the reason in full.
    const placeholder = disabledReason ? '' : bracketParts(spoken)[0];

    return (
        <Stack gap="sm" paddingX="gutter" paddingY="md">
            {tooLong ? (
                <Notice
                    tone="danger"
                    title={t('composer.tooLong', {
                        sent: sent.length.toLocaleString(),
                        max: MAX_MESSAGE_CHARS.toLocaleString(),
                    })}
                    message={t('composer.tooLongHint')}
                    testID="composer-too-long"
                />
            ) : null}
            {refusedNames && hasContent ? (
                <Notice tone="danger" message={t.plural('composer.removeRefused', refused.length, { names: refusedNames })} testID="composer-refused" />
            ) : null}
            {prepareError ? <PrepareNotice error={prepareError} /> : null}
            {disabledReason ? null : <SkillMenu value={text} onPick={(name) => setText(pickSkillCommand(text, name))} />}
            <Surface tone="card" border radius="xl" padding="sm">
                <Stack gap="xs">
                    {attachments ? <AttachmentChips attachments={attachments} /> : null}
                    <TextField
                        value={text}
                        onChangeText={setText}
                        placeholder={placeholder}
                        accessibilityHint={spoken}
                        hint={disabledReason}
                        accessibilityLabel={t('composer.message')}
                        multiline
                        maxLines={MAX_LINES}
                        disabled={!!disabledReason}
                        bare
                        inputRef={inputRef}
                        maxFontSizeMultiplier={INPUT_MAX_FONT_SCALE}
                        testID="composer-input"
                    />
                    <Row gap="sm" align="center">
                        <View style={FIXED}>{attachments ? <AttachButton onPick={attachments.add} onError={attachments.addFailed} disabled={!!disabledReason} initialOpen={attachMenu?.open} showPaste={attachMenu?.paste} /> : null}</View>
                        <View style={CHIPS} testID="composer-controls" onLayout={(e) => setChipsWidth(e.nativeEvent.layout.width)}>
                            <ChipFitContext.Provider value={chipFit}>
                                <View style={LEFT}>{leftControls}</View>
                                <View style={GROUP}>{rightControls}</View>
                            </ChipFitContext.Provider>
                        </View>
                        <View style={FIXED} testID="composer-actions">
                            {running ? (
                                <IconButton
                                    variant="danger"
                                    icon={Square}
                                    label={stopping ? t('composer.stopping') : t('composer.stop')}
                                    onPress={stop}
                                    disabled={stopping}
                                    testID="composer-stop"
                                />
                            ) : null}
                            {showVoice ? (
                                <IconButton variant="primary" icon={AudioLines} label={t('voice.open')} onPress={onVoice} testID="composer-voice" />
                            ) : showSend ? (
                                <IconButton
                                    variant="primary"
                                    icon={ArrowUp}
                                    label={sendLabel}
                                    onPress={send}
                                    busy={starting}
                                    disabled={!canSend}
                                    testID="composer-send"
                                />
                            ) : null}
                        </View>
                    </Row>
                </Stack>
            </Surface>
        </Stack>
    );
}

function PrepareNotice({ error }: { error: unknown }) {
    const t = useT();
    const failure = plainFailure(t, 'composer.researchSkillsUnavailable', {}, error);
    return (
        <Notice
            tone="danger"
            message={failure.text}
            detail={failure.detail}
            testID="composer-research-skills"
        />
    );
}
