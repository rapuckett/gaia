// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';
import type { StartScreen } from '@webui/types';
import { chipFolders } from '@webui/utils/chatFolders.core';

import { useSessionEnvironment } from '@/data';
import { FolderPicker } from '@/features/chat/session-panel/FolderPicker';
import { useT } from '@/i18n/useT';
import { Chip, Icon, Pressable, Row, Sheet, Stack, Text, useTheme } from '@/ui';
import { Folder, Plus, X } from '@/ui/icons';

import { ChipMeasure, useChipCollapsed } from './ChipFitContext';
import { ControlChip } from './ControlChip';
import { useNextChatFolder } from './nextChatFolder';

/**
 * Where the new chat's agent works and, when the agent can be held to it, "Add a folder": the folder picked
 * waits here and is given to the chat as it is made, as on the desktop. GAIA's own folder is not named.
 */
export function FolderChip({ folder, initialPicking = false }: { folder: StartScreen['working_folder'] | undefined; initialPicking?: boolean }) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const iconOnly = useChipCollapsed('folder');
    const picked = useNextChatFolder((s) => s.path);
    const setPicked = useNextChatFolder((s) => s.set);
    const [picking, setPicking] = useState(initialPicking);
    if (!folder) return null;
    const named = !folder.gaia_folder;
    const where = folder.gaia_folder ? t('folderChip.worksInOwn', { path: folder.path }) : t('folderChip.worksIn', { path: folder.path });
    const name = named ? folder.name : t('folderChip.gaiaFolder');
    const content = (compact: boolean) => (
        <Row gap="xs">
            <Icon icon={Folder} size="sm" tone="secondary" label={compact ? where : undefined} />
            {compact ? null : (
                <Text role="label" tone="secondary" numberOfLines={1} compact dir="auto">
                    {name}
                </Text>
            )}
        </Row>
    );
    const chip = (
        <View testID="folder-chip" accessible accessibilityLabel={where} accessibilityHint={folder.choosable || named ? undefined : t('folderChip.ownFixedHint')} style={{ flexShrink: 0 }}>
            <ChipMeasure id="folder">{content(false)}</ChipMeasure>
            {content(iconOnly)}
        </View>
    );
    if (!folder.choosable) return chip;

    const pickedName = picked ? baseName(picked) : '';
    return (
        <Stack gap="xs">
            <Row gap="sm" wrap>
                {named ? chip : null}
                {picked ? (
                    <Pressable onPress={() => setPicked(null)} accessibilityLabel={t('folderChip.remove', { name: pickedName })} accessibilityHint={t('folderChip.picked', { path: picked })} testID="folder-picked-clear">
                        <View
                            testID="folder-picked"
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                alignSelf: 'flex-start',
                                maxWidth: '100%',
                                minHeight: 32,
                                gap: space.xs,
                                paddingStart: 12,
                                paddingEnd: 8,
                                borderRadius: radius.full,
                                borderWidth: 1,
                                borderColor: colors.accentSolid,
                                backgroundColor: colors.accentDim,
                            }}
                        >
                            <Icon icon={Folder} size="sm" tone="accent" />
                            <View style={{ flexShrink: 1 }}>
                                <Text role="label" numberOfLines={1} compact dir="auto">
                                    {pickedName}
                                </Text>
                            </View>
                            <Icon icon={X} size="sm" tone="muted" />
                        </View>
                    </Pressable>
                ) : (
                    <Chip label={t('folderChip.add')} hint={t('folderChip.addHint')} icon={Plus} onPress={() => setPicking(true)} testID="folder-add" />
                )}
            </Row>
            {picked ? (
                <Text role="caption" tone="muted" testID="folder-picked-path">
                    {isolate(picked, 'ltr')}
                </Text>
            ) : null}
            <Sheet open={picking} onClose={() => setPicking(false)} title={t('pick.title')}>
                {picking ? (
                    <FolderPicker
                        inSheet
                        sessionId={null}
                        onClose={() => setPicking(false)}
                        onPick={(path) => {
                            setPicked(path);
                            setPicking(false);
                        }}
                    />
                ) : null}
            </Sheet>
        </Stack>
    );
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** The folders the user gave a chat, then its working folder, beside the model in its composer; tap to see them all. Hidden when there is none. */
export function SessionFolderChip({ sessionId, live, onOpen }: { sessionId: string; live?: boolean; onOpen: () => void }) {
    const t = useT();
    const env = useSessionEnvironment(sessionId, { enabled: true, live }).data;
    const folders = chipFolders(env?.folders ?? []);
    const [folder, ...others] = folders;
    if (!folder) return null;
    return (
        <ControlChip
            label={baseName(folder.path)}
            count={others.length > 0 ? `+${others.length}` : undefined}
            icon={Folder}
            chip="folder"
            value="auto"
            onPress={onOpen}
            accessibilityLabel={t('folderChip.show', { name: folders.map((f) => baseName(f.path)).join(', ') })}
            accessibilityHint={folders.map((f) => t(f.source === 'added' ? 'folderChip.picked' : 'folderChip.worksIn', { path: f.path })).join('\n')}
            testID="session-folder-chip"
        />
    );
}
