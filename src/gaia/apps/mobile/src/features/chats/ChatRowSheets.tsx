// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { MAX_SESSION_TITLE_CHARS } from '@webui/utils/constants';

import { describeErrorWith, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import {
    ActionSheet,
    Button,
    CHAT_HUES,
    CHAT_ICON_NAMES,
    chatHue,
    chatIconName,
    ChatIcon,
    hueColor,
    Icon,
    Notice,
    Presence,
    Pressable,
    Row,
    Sheet,
    Stack,
    Text,
    TextField,
    useSheetDraft,
    useTheme,
    type ChatHue,
    type ChatIconName,
    type SheetAction,
    type SheetCloseReason, LockGroup
} from '@/ui';
import { Check, Copy, Hash, Pencil, Pin, PinOff, Trash2 } from '@/ui/icons';

import { deleteConfirmLabel, renamedTitle, rowActions, type ChatRow, type RowAction } from './chatList';

export type RowSheet = { row: ChatRow; mode: 'menu' | 'rename' | 'icon' | 'delete' };

export interface ChatRowSheetsProps {
    target: RowSheet | null;
    onTarget: (target: RowSheet | null) => void;
    onRename: (id: string, title: string) => void;
    onChangeIcon: (id: string, icon: ChatIconName | 'auto', hue?: ChatHue) => Promise<void>;
    onSetPinned: (id: string, pinned: boolean) => void;
    onDelete: (id: string) => void;
    onCopy: (kind: 'copyId' | 'copyTitle', row: ChatRow) => void;
}

const ICONS = { rename: Pencil, pin: Pin, unpin: PinOff, copyId: Hash, copyTitle: Copy, delete: Trash2 } as const;

/** The "⋯" menu and the two steps it opens: the rename field and the delete confirm. */
export function ChatRowSheets({ target, onTarget, onRename, onChangeIcon, onSetPinned, onDelete, onCopy }: ChatRowSheetsProps) {
    const t = useT();
    const pc = useNeedsPc();
    const close = () => onTarget(null);
    const row = target?.row;
    if (!row) return null;
    const label: Record<RowAction, string> = {
        rename: t('row.rename'),
        changeIcon: t('chatIcon.change'),
        pin: t('row.pin'),
        unpin: t('row.unpin'),
        copyId: t('row.copySessionId'),
        copyTitle: t('row.copyTitle'),
        delete: t('row.delete'),
    };
    const run: Record<RowAction, () => void> = {
        rename: () => onTarget({ row, mode: 'rename' }),
        changeIcon: () => onTarget({ row, mode: 'icon' }),
        pin: () => onSetPinned(row.id, true),
        unpin: () => onSetPinned(row.id, false),
        copyId: () => onCopy('copyId', row),
        copyTitle: () => onCopy('copyTitle', row),
        delete: () => onTarget({ row, mode: 'delete' }),
    };
    const actions: SheetAction[] = rowActions(row).map((a) => ({
        label: label[a],
        ...(a === 'changeIcon' ? { leading: <Row testID="row-change-icon-leading"><ChatIcon name={row.icon} hue={row.iconHue} size={20} /></Row> } : { icon: ICONS[a] }),
        destructive: a === 'delete',
        onPress: run[a],
    }));
    const confirmLabel = deleteConfirmLabel(row, t);

    return (
        <>
            <ActionSheet open={target.mode === 'menu'} onClose={close} actions={actions} title={t('row.actions')} />
            <ActionSheet
                open={target.mode === 'delete'}
                onClose={close}
                message={t('row.deleteMemoryNote')}
                actions={[
                    {
                        label: confirmLabel,
                        icon: Trash2,
                        destructive: true,
                        testID: 'row-delete-confirm',
                        locked: pc,
                        onPress: () => onDelete(row.id),
                    },
                ]}
            />
            {target.mode === 'icon' ? <IconSheet key={row.id} row={row} onClose={close} onPick={(icon, hue) => onChangeIcon(row.id, icon, hue)} /> : null}
            {target.mode === 'rename' ? (
                <RenameSheet key={row.id} row={row} onClose={close} onSave={(title) => onRename(row.id, title)} />
            ) : null}
        </>
    );
}

function RenameSheet({ row, onClose, onSave }: { row: ChatRow; onClose: () => void; onSave: (title: string) => void }) {
    const t = useT();
    const [draft, setDraft, clearDraft] = useSheetDraft(`chat-rename:${row.id}`, row.title);
    const pc = useNeedsPc();
    const finish = (reason?: SheetCloseReason) => {
        if (reason !== 'blur') clearDraft();
        onClose();
    };
    const save = () => {
        const title = renamedTitle(draft, row.title);
        finish();
        if (title) onSave(title);
    };
    return (
        <Sheet open onClose={finish} title={t('row.rename')}>
            <Stack gap="md">
                <LockGroup locked={pc}>
                    <Stack gap="md">
                        <TextField locked={pc}
                            value={draft}
                            onChangeText={(text) => setDraft(text.slice(0, MAX_SESSION_TITLE_CHARS))}
                            accessibilityLabel={t('row.renameAria', { title: row.title })}
                            returnKeyType="done"
                            onSubmitEditing={save}
                            autoFocus
                        />
                        <Row gap="sm" stack>
                            <Button label={t('row.cancelRename')} variant="secondary" onPress={() => finish()} />
                            <Button locked={pc} label={t('row.saveName')} onPress={save} />
                        </Row>
                    </Stack>
                </LockGroup>
            </Stack>
        </Sheet>
    );
}

/** Picks a chat's icon and color from the shared set; a tap saves at once and the sheet stays open, a failure shows in it and puts the choice back. */
function IconSheet({ row, onClose, onPick }: { row: ChatRow; onClose: () => void; onPick: (icon: ChatIconName | 'auto', hue?: ChatHue) => Promise<void> }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const [choice, setChoice] = useState(() => {
        const icon = chatIconName(row.icon);
        return { icon, hue: chatHue(row.iconHue, icon) };
    });
    const [failure, setFailure] = useState<unknown>(null);
    const save = (next: { icon: ChatIconName; hue: ChatHue }, icon: ChatIconName, hue?: ChatHue) => {
        const before = choice;
        setChoice(next);
        setFailure(null);
        onPick(icon, hue).catch((e: unknown) => {
            setChoice(before);
            setFailure(e);
        });
    };
    const auto = () => {
        onPick('auto').then(
            () => onClose(),
            (e: unknown) => setFailure(e),
        );
    };
    return (
        <Sheet open onClose={() => onClose()} title={t('chatIcon.title')}>
            <Stack gap="md">
                <Text role="label" tone="muted" accessibilityRole="header">
                    {t('chatIcon.icon')}
                </Text>
                <ScrollView style={{ maxHeight: 264 }} testID="chat-icon-grid">
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                        {CHAT_ICON_NAMES.map((name) => {
                            const on = name === choice.icon;
                            return (
                                <View key={name} style={{ width: `${100 / 6}%` }}>
                                    <Pressable minSize={44} aria-checked={on} accessibilityRole="radio" accessibilityLabel={t(`chatIcon.name.${name}`)} onPress={() => save({ icon: name, hue: chatHue(undefined, name) }, name)} testID={`chat-icon-${name}`}>
                                        <View
                                            style={{
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                aspectRatio: 1,
                                                margin: 2,
                                                borderRadius: radius.md,
                                                borderWidth: 2,
                                                borderColor: on ? hueColor(colors, choice.hue) : 'transparent',
                                                backgroundColor: on ? colors.bgActive : 'transparent',
                                            }}
                                        >
                                            <ChatIcon name={name} hue={on ? choice.hue : 'neutral'} size={22} />
                                        </View>
                                    </Pressable>
                                </View>
                            );
                        })}
                    </View>
                </ScrollView>
                <Text role="label" tone="muted" accessibilityRole="header">
                    {t('chatIcon.color')}
                </Text>
                <Row gap="xs" wrap>
                    {CHAT_HUES.map((h) => {
                        const on = h === choice.hue;
                        return (
                            <Pressable key={h} minSize={44} aria-checked={on} accessibilityRole="radio" accessibilityLabel={t(`chatIcon.hue.${h}`)} onPress={() => save({ icon: choice.icon, hue: h }, choice.icon, h)} testID={`chat-hue-${h}`}>
                                <View
                                    style={{
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: 44,
                                        height: 44,
                                        borderRadius: radius.full,
                                        borderWidth: 2,
                                        borderColor: on ? hueColor(colors, h) : 'transparent',
                                    }}
                                >
                                    <View style={{ alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: radius.full, backgroundColor: hueColor(colors, h) }}>
                                        {on ? <Icon icon={Check} size="sm" tone="inverse" /> : null}
                                    </View>
                                </View>
                            </Pressable>
                        );
                    })}
                </Row>
                <Presence show={!!failure} kind="height">
                    <Notice tone="danger" message={t.compose((say) => say('chatIcon.failed', { error: describeErrorWith(failure, say) }))} testID="chat-icon-error" />
                </Presence>
                <Row gap="sm" stack>
                    {row.iconCustom ? <Button variant="secondary" label={t('chatIcon.auto')} onPress={auto} testID="chat-icon-auto" /> : null}
                    <Button label={t('cards.done')} onPress={() => onClose()} testID="chat-icon-done" />
                </Row>
            </Stack>
        </Sheet>
    );
}
