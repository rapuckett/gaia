// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { LayoutAnimationConfig } from 'react-native-reanimated';

import { MAX_SESSION_TITLE_CHARS } from '@webui/utils/constants';
import { isPlaceholderTitle } from '@webui/utils/sessionTitle';

import { useGaiaClient } from '@/data/GaiaClientProvider';
import { useRenameSession, useSession, useTogglePrivate } from '@/data';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { WidthProbe } from '@/features/nav/WidthProbe';
import { exportChat } from '@/features/share/exportChat';
import { UnreachableSign, UnreachableSignButton } from '@/features/unreachable/UnreachableSign';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { ActionSheet, Icon, IconButton, PRESSABLE_MIN_SIZE, Presence, Pressable, Row, Stack, Swap, Text, TextField, useAppearance, useControlsRoom, useHeaderTag, useTheme } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { Activity, Check, Download, Ellipsis, Eye, EyeOff, PanelRight, X } from '@/ui/icons';

import { DocsBar } from './DocsBar';
import { HeaderError } from './HeaderError';
import { failureNotice } from './failureText';
import { fitHeader, headerLayouts, titleSample } from './headerFit';
import { PinnedArea } from './PinnedArea';
import { useKeyboardUp } from './useKeyboardUp';

/** Below this window width Download and the private toggle move into a More menu; a header with less room than that moves more. */
const NARROW_WIDTH = 400;
/** Below this the session-panel button moves into More too. */
const NARROWER_WIDTH = 360;

export interface ChatHeaderProps {
    sessionId: string;
    /** Shows the session-panel button when set; with none, the header has no such control. */
    onOpenSessionPanel?: () => void;
    /** Opens the document library for this chat; with none, the documents bar has no Manage link. */
    onManageDocuments?: () => void;
    /** Set where the title may give up its room for a while: true takes it off the screen, not from a screen reader. */
    titleAside?: boolean;
    /** Told the height a title on its own line takes; kept while it is aside. */
    onTitleHeight?(height: number): void;
    /** The screen draws the documents itself (`ChatDocs`). */
    docsElsewhere?: boolean;
}

/** The chat's header: the title (tap to rename), the resource and private toggles, and the documents bar. */
export function ChatHeader(props: ChatHeaderProps) {
    // Kept across chats, so switching never hides or rearranges a header that is already drawn.
    const [measures, setMeasures] = useState<Measures>({ room: null, sample: null, drawn: false });
    // Switching chats starts a fresh header, so an open rename never carries over to another chat.
    return <ChatHeaderForSession key={props.sessionId} {...props} measures={measures} setMeasures={setMeasures} />;
}

interface Measures {
    /** The width the title and the end buttons share. */
    room: number | null;
    /** The last title start measured, and its width. */
    sample: { text: string; width: number } | null;
    drawn: boolean;
}

type ForSessionProps = ChatHeaderProps & { measures: Measures; setMeasures: Dispatch<SetStateAction<Measures>> };

function ChatHeaderForSession({ sessionId, onOpenSessionPanel, onManageDocuments, titleAside, onTitleHeight, docsElsewhere, measures, setMeasures }: ForSessionProps) {
    const t = useT();
    const session = useSession(sessionId);
    const rename = useRenameSession();
    const togglePrivate = useTogglePrivate();
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState('');
    const resources = useAppearance((s) => s.showResources);
    const setResources = useAppearance((s) => s.setShowResources);
    const client = useGaiaClient();
    const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
    const [exporting, setExporting] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const { width } = useWindowDimensions();
    // At the largest text a second title line would push the message box under the keyboard.
    const keyboardUp = useKeyboardUp();
    const narrow = width < NARROW_WIDTH;
    const signShown = useUnreachableSignStore((s) => s.shown);
    // On a narrow phone the sign takes the session panel button's place, so the title loses no room to it.
    const signTakesPanel = narrow && width >= NARROWER_WIDTH && !!onOpenSessionPanel;
    const panelInMore = !!onOpenSessionPanel && (width < NARROWER_WIDTH || (signTakesPanel && signShown));

    const largeText = useLargeText();
    const { space } = useTheme();
    const tag = useHeaderTag();
    // The same placement as the header's row.
    const controls = useControlsRoom({ below: space.sm, margin: space.lg });

    const title = session.data?.title;
    const isPrivate = !!session.data?.private;

    const startEdit = () => {
        setDraft(title ?? '');
        setEditing(true);
    };
    const save = () => {
        const next = draft.trim().slice(0, MAX_SESSION_TITLE_CHARS).trim();
        setEditing(false);
        // An untouched draft never cuts an old over-long title.
        if (!next || draft === title || next === title) return;
        setError(null);
        rename.mutate(
            { sessionId, title: next },
            { onError: (err) => setError(failureNotice(err, t, { withReason: 'chat.renameFailed', noReason: 'mobileApp.chat.renameFailedShort' })) },
        );
    };
    const flipPrivate = () => {
        setError(null);
        togglePrivate.mutate(sessionId, {
            onError: (err) => setError(failureNotice(err, t, { withReason: 'chat.privateFailed', noReason: 'mobileApp.chat.privateFailedShort' })),
        });
    };

    const runExport = () => {
        if (!client) {
            setError({ text: t('mobileApp.chat.exportNeedsPc') });
            return;
        }
        setError(null);
        setExporting(true);
        exportChat(client, sessionId, title)
            .catch((err: unknown) => setError(describeHttpFailure(err, t)))
            .finally(() => setExporting(false));
    };

    const privateLabel = t(isPrivate ? 'composer.privateOff' : 'composer.privateOn');
    const exportLabel = t('chat.exportLabel');
    const shownTitle = isPlaceholderTitle(title) ? t('sidebar.newChat') : title;

    // At large text sizes the title has a line of its own, so the buttons take nothing from it.
    const inline = !largeText && !editing;
    const sample = session.data && shownTitle ? titleSample(shownTitle) : '';
    // Until a new title is measured the buttons stay as the last one left them, and only the title waits.
    const need = measures.sample?.width ?? PRESSABLE_MIN_SIZE;
    const titleHeld = inline && !!sample && measures.sample?.text !== sample;
    const layouts = headerLayouts(narrow, !!onOpenSessionPanel && !panelInMore);
    const fit = fitHeader(layouts, inline ? measures.room : null, need, signShown, PRESSABLE_MIN_SIZE, space.sm);
    const { layout } = fit;
    // Where it may not all fit, held unseen until first measured, so it never draws one layout and then another.
    const squeezed = controls.left > 0 || controls.right > 0 || (width < NARROWER_WIDTH && (!!tag || signShown));
    const unmeasured = inline && !measures.drawn && squeezed && (measures.room === null || titleHeld);
    useEffect(() => {
        if (!unmeasured && !measures.drawn) setMeasures((m) => ({ ...m, drawn: true }));
    }, [unmeasured, measures.drawn, setMeasures]);

    const resourcesLabel = t(resources ? 'resources.hide' : 'resources.show');
    const toggleResources = () => setResources(!resources);
    const panelButton = <IconButton icon={PanelRight} size="sm" label={t('sp.show')} onPress={onOpenSessionPanel} testID="session-panel-toggle" />;

    let titleNode: ReactNode;
    if (editing) {
        titleNode = (
            <Row gap="xs">
                <Stack flex={1}>
                    <TextField
                        value={draft}
                        onChangeText={(text) => setDraft(text.slice(0, MAX_SESSION_TITLE_CHARS))}
                        accessibilityLabel={t('chat.titleLabel')}
                        returnKeyType="done"
                        onSubmitEditing={save}
                        autoFocus
                        testID="chat-title-input"
                    />
                </Stack>
                <EditAction icon={Check} tone="accent" label={t('settings.advanced.save')} onPress={save} testID="chat-title-save" />
                <EditAction icon={X} tone="muted" label={t('msg.editCancel')} onPress={() => setEditing(false)} testID="chat-title-cancel" />
            </Row>
        );
    } else if (session.data && fit.title) {
        titleNode = (
            <Pressable
                onPress={startEdit}
                accessibilityRole="button"
                accessibilityLabel={shownTitle ? t('row.renameAria', { title: shownTitle }) : undefined}
                testID="chat-title"
            >
                <Text role="title" weight="semibold" numberOfLines={1} largeLines={keyboardUp ? 1 : 2}>
                    {shownTitle}
                </Text>
            </Pressable>
        );
    } else if (session.data) {
        // No room to draw it; a screen reader still reads it.
        titleNode = <View accessible accessibilityLabel={shownTitle} style={{ height: PRESSABLE_MIN_SIZE }} testID="chat-title-unseen" />;
    }

    if (titleAside !== undefined && !editing && session.data) {
        titleNode = (
            <>
                {/* A chat opens with its title already there. */}
                <LayoutAnimationConfig skipEntering>
                    <Presence show={!titleAside} kind="height">
                        <View testID="chat-title-room" onLayout={(e) => onTitleHeight?.(inline ? 0 : e.nativeEvent.layout.height)}>
                            {titleNode}
                        </View>
                    </Presence>
                </LayoutAnimationConfig>
                {titleAside ? <View accessible accessibilityLabel={shownTitle} style={{ position: 'absolute', width: '100%', height: 1 }} testID="chat-title-unseen" /> : null}
            </>
        );
    }

    const end = editing ? undefined : (
        <Row>
            {layout.activity ? <IconButton icon={Activity} size="sm" label={resourcesLabel} onPress={toggleResources} testID="resources-toggle" /> : null}
            {layout.more ? (
                <IconButton icon={Ellipsis} size="sm" label={t('chat.more')} onPress={() => setMoreOpen(true)} busy={exporting || togglePrivate.isPending} testID="header-more" />
            ) : (
                <>
                    <IconButton
                        icon={isPrivate ? EyeOff : Eye}
                        size="sm"
                        label={privateLabel}
                        onPress={flipPrivate}
                        busy={togglePrivate.isPending}
                        testID="private-toggle"
                    />
                    <IconButton icon={Download} size="sm" label={exportLabel} onPress={runExport} busy={exporting} testID="export-chat" />
                </>
            )}
            {signTakesPanel && (signShown || layout.panel) ? (
                <Swap keyed={signShown}>{signShown ? <UnreachableSignButton /> : panelButton}</Swap>
            ) : !signTakesPanel && layout.panel ? (
                panelButton
            ) : null}
        </Row>
    );

    return (
        <>
            {inline ? (
                <ScreenHeader
                    endInTitle
                    titleNode={
                        <View
                            testID="chat-header-room"
                            onLayout={(e) => {
                                const next = e.nativeEvent.layout.width;
                                setMeasures((m) => (m.room === next ? m : { ...m, room: next }));
                            }}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, opacity: unmeasured ? 0 : 1 }}
                        >
                            {/* Keyed, so a new title of the same width is still reported. */}
                            {sample ? (
                                <WidthProbe key={sample} onWidth={(w) => setMeasures((m) => ({ ...m, sample: { text: sample, width: w } }))} testID="chat-title-sample">
                                    <Text role="title" weight="semibold">
                                        {sample}
                                    </Text>
                                </WidthProbe>
                            ) : null}
                            <View testID="chat-title-slot" style={{ flex: 1, minWidth: 0, opacity: titleHeld ? 0 : 1 }}>
                                {titleNode}
                            </View>
                            <Row>
                                {signTakesPanel ? null : <UnreachableSign />}
                                {end}
                            </Row>
                        </View>
                    }
                />
            ) : (
                <ScreenHeader titleNode={titleNode} end={end} signInEnd={signTakesPanel && !editing} />
            )}
            {layout.more ? (
                <ActionSheet
                    open={moreOpen}
                    onClose={() => setMoreOpen(false)}
                    actions={[
                        ...(layout.activity ? [] : [{ label: resourcesLabel, icon: Activity, onPress: toggleResources, testID: 'resources-toggle' }]),
                        ...(onOpenSessionPanel && !layout.panel ? [{ label: t('sp.show'), icon: PanelRight, onPress: onOpenSessionPanel, testID: 'session-panel-toggle' }] : []),
                        { label: privateLabel, icon: isPrivate ? EyeOff : Eye, disabled: togglePrivate.isPending, onPress: flipPrivate, testID: 'private-toggle' },
                        { label: exportLabel, icon: Download, disabled: exporting, onPress: runExport, testID: 'export-chat' },
                    ]}
                />
            ) : null}
            {error ? <HeaderError error={error} onDismiss={() => setError(null)} /> : null}
            <PinnedArea sessionId={sessionId} />
            {docsElsewhere ? null : <DocsBar sessionId={sessionId} onFailed={setError} onManage={onManageDocuments} />}
        </>
    );
}

/** A rename-mode action with a toned glyph, as the desktop's inline edit: a gold check, a muted cross. */
function EditAction({ icon, tone, label, onPress, testID }: { icon: LucideIcon; tone: 'accent' | 'muted'; label: string; onPress: () => void; testID: string }) {
    return (
        <Pressable onPress={onPress} accessibilityLabel={label} testID={testID} round>
            <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                <Icon icon={icon} tone={tone} />
            </View>
        </Pressable>
    );
}
