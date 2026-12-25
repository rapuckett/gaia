// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { MAX_SESSION_TITLE_CHARS } from '@webui/utils/constants';
import { isPlaceholderTitle } from '@webui/utils/sessionTitle';

import { useGaiaClient } from '@/data/GaiaClientProvider';
import { useRenameSession, useSession, useTogglePrivate } from '@/data';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { exportChat } from '@/features/share/exportChat';
import { UnreachableSignButton } from '@/features/unreachable/UnreachableSign';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { ActionSheet, Icon, IconButton, Notice, Pressable, Row, Stack, Swap, Text, TextField, useAppearance } from '@/ui';
import { Activity, Check, Download, Ellipsis, Eye, EyeOff, PanelRight, X } from '@/ui/icons';

import { DocsBar } from './DocsBar';
import { failureNotice } from './failureText';
import { PinnedArea } from './PinnedArea';
import { useKeyboardUp } from './useKeyboardUp';

/** Below this window width Download and the private toggle move into a More menu, so the title keeps room. */
const NARROW_WIDTH = 400;
/** Below this the session-panel button moves into More too. */
const NARROWER_WIDTH = 360;

export interface ChatHeaderProps {
    sessionId: string;
    /** Shows the session-panel button when set; with none, the header has no such control. */
    onOpenSessionPanel?: () => void;
    /** Opens the document library for this chat; with none, the documents bar has no Manage link. */
    onManageDocuments?: () => void;
}

/** The chat's header: the title (tap to rename), the resource and private toggles, and the documents bar. */
export function ChatHeader(props: ChatHeaderProps) {
    // Switching chats starts a fresh header, so an open rename never carries over to another chat.
    return <ChatHeaderForSession key={props.sessionId} {...props} />;
}

function ChatHeaderForSession({ sessionId, onOpenSessionPanel, onManageDocuments }: ChatHeaderProps) {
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

    const titleNode = editing ? (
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
    ) : (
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

    const end = editing ? undefined : (
        <Row>
            <IconButton
                icon={Activity}
                size="sm"
                label={t(resources ? 'resources.hide' : 'resources.show')}
                onPress={() => setResources(!resources)}
                testID="resources-toggle"
            />
            {narrow ? (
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
            {signTakesPanel ? (
                <Swap keyed={signShown}>
                    {signShown ? <UnreachableSignButton /> : <IconButton icon={PanelRight} size="sm" label={t('sp.show')} onPress={onOpenSessionPanel} testID="session-panel-toggle" />}
                </Swap>
            ) : onOpenSessionPanel && !panelInMore ? (
                <IconButton
                    icon={PanelRight}
                    size="sm"
                    label={t('sp.show')}
                    onPress={onOpenSessionPanel}
                    testID="session-panel-toggle"
                />
            ) : null}
        </Row>
    );

    return (
        <>
            <ScreenHeader titleNode={session.data ? titleNode : undefined} end={end} signInEnd={signTakesPanel && !editing} />
            {narrow ? (
                <ActionSheet
                    open={moreOpen}
                    onClose={() => setMoreOpen(false)}
                    actions={[
                        ...(panelInMore ? [{ label: t('sp.show'), icon: PanelRight, onPress: onOpenSessionPanel, testID: 'session-panel-toggle' }] : []),
                        { label: privateLabel, icon: isPrivate ? EyeOff : Eye, disabled: togglePrivate.isPending, onPress: flipPrivate, testID: 'private-toggle' },
                        { label: exportLabel, icon: Download, disabled: exporting, onPress: runExport, testID: 'export-chat' },
                    ]}
                />
            ) : null}
            {error ? (
                <Stack paddingX="lg">
                    <Notice
                    tone="danger"
                    message={error.text}
                    detail={error.detail}
                    onDismiss={() => setError(null)}
                    dismissLabel={t('mobileApp.a11y.named', { action: t('banner.dismiss'), name: error.text })}
                    testID="header-error"
                />
                </Stack>
            ) : null}
            <PinnedArea sessionId={sessionId} />
            <DocsBar sessionId={sessionId} onFailed={setError} onManage={onManageDocuments} />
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
