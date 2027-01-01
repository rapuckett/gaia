// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { commandsAskNote, permissionChipView } from '@webui/utils/permissionChip.core';

import type { CommandsAskReason, PermissionMode, SessionPermissions } from '@/api/client.types';
import { describeHttpFailure, plainOr, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { permissionRefusal } from '@/features/chat/header/failureText';
import { useWaitsForPc } from '@/state/pcReach';
import { Button, ListRow, Notice, Sheet, Stack, Text } from '@/ui';
import { FolderLock, ShieldAlert, ShieldCheck, ShieldHalf, ShieldQuestion } from '@/ui/icons';

import { ControlChip } from './ControlChip';

export interface PermissionChipProps {
    /** Null while the chat's saved mode is unread. */
    mode: PermissionMode | null;
    /** The read of the saved mode failed. */
    readFailed?: boolean;
    /** Workspace mode: why commands still ask (this PC has no sandbox for them); null when they run sandboxed. */
    commandsAsk?: CommandsAskReason | null;
    /** Saves the mode, resolving to the saved view; a rejection shows in the menu as an alert. */
    onChange: (mode: PermissionMode) => void | Promise<Pick<SessionPermissions, 'mode' | 'commands_ask'> | void>;
    /** Reads the saved mode again after a failed save, which may still have been stored. */
    onReread?: () => Promise<unknown>;
    /** A tool question is waiting in this chat: full access or Auto starts from the next step. */
    promptWaiting?: boolean;
    disabled?: boolean;
    /** Starts with the menu open (developer gallery). */
    initialOpen?: boolean;
    /** Starts showing this failed save (developer gallery). */
    initialError?: unknown;
}

function failureOf(err: unknown, t: Parameters<typeof describeHttpFailure>[1]): { text: string; detail?: string; refused?: boolean } {
    const refusal = permissionRefusal(err);
    return refusal ? { text: refusal, refused: true } : describeHttpFailure(err, t);
}

/** The chat's permission mode: ask, Auto (GAIA decides what to ask about), Workspace (the chat's folders without asking) or full access. Full access asks once more before it turns on. */
export function PermissionChip({ mode, readFailed = false, commandsAsk = null, onChange, onReread, promptWaiting, disabled, initialOpen = false, initialError }: PermissionChipProps) {
    const t = useT();
    const pc = useNeedsPc();
    const [open, setOpen] = useState(initialOpen);
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState<{ text: string; detail?: string; refused?: boolean } | null>(() => (initialError ? failureOf(initialError, t) : null));
    const view = permissionChipView(mode, readFailed);
    const full = view.state === 'full_access';
    const commandsNote = mode ? commandsAskNote({ mode, commands_ask: commandsAsk }) : null;
    const modes = [
        { mode: 'ask' as const, label: t('perm.ask'), note: t('perm.askNote') },
        { mode: 'auto' as const, label: t('perm.auto'), note: t('perm.autoNote') },
        { mode: 'workspace' as const, label: t('perm.workspace'), note: t('perm.workspaceNote') },
        { mode: 'full_access' as const, label: t('perm.full'), note: t('perm.fullNote') },
    ];
    const apply = async (next: PermissionMode) => {
        if (next === 'full_access' && !full && !confirming) {
            setConfirming(true);
            return;
        }
        setConfirming(false);
        setError(null);
        try {
            const saved = await onChange(next);
            // Keep the menu up so a note about what still asks is seen.
            const stillAsks = saved ? commandsAskNote(saved) !== null : false;
            if (!((next === 'full_access' || next === 'auto') && promptWaiting) && !stillAsks) setOpen(false);
        } catch (err) {
            const failed = failureOf(err, t);
            let message = failed.text;
            if (onReread) {
                try {
                    await onReread();
                } catch (e) {
                    message = `${message} ${plainOr(t, 'perm.rereadFailed', {}, e)}`;
                }
            }
            setError({ text: message, detail: failed.detail, refused: failed.refused });
        }
    };
    const away = useWaitsForPc() && mode === null;
    if (away) {
        return (
            <>
                <ControlChip
                    label={t.bare('settings.section.permissions')}
                    icon={ShieldQuestion}
                    chip="permission"
                    menu
                    expanded={open}
                    disabled={disabled}
                    onPress={() => setOpen(true)}
                    accessibilityLabel={t('env.permission')}
                    testID="permission-chip"
                />
                <Sheet open={open} onClose={() => setOpen(false)} title={t('env.permission')}>
                    <Stack gap="sm">
                        <Text role="body" testID="permission-away">{t('mobileApp.unreachable.permission')}</Text>
                        <Button variant="secondary" label={t('mobile.close')} onPress={() => setOpen(false)} testID="permission-cancel" />
                    </Stack>
                </Sheet>
            </>
        );
    }

    return (
        <>
            <ControlChip
                label={t.bare(view.labelKey)}
                icon={view.warning ? ShieldAlert : view.state === 'auto' ? ShieldHalf : view.state === 'workspace' ? FolderLock : ShieldCheck}
                chip="permission"
                menu
                expanded={open}
                warning={view.warning}
                faceKey={view.state}
                disabled={disabled}
                onPress={() => {
                    setConfirming(false);
                    setError(null);
                    setOpen(true);
                }}
                accessibilityLabel={view.unread ? t('perm.chipAriaUnread', { state: t.bare(view.labelKey) }) : t('perm.chipAria', { mode: t.bare(view.modeKey) })}
                testID="permission-chip"
            />
            <Sheet open={open} onClose={() => setOpen(false)} title={t('env.permission')}>
                <Stack gap="sm">
                    {modes.map((m) => (
                        <Stack key={m.mode} gap="sm">
                            <ListRow
                                title={m.label}
                                subtitle={m.note}
                                subtitleLines={3}
                                checked={m.mode === mode}
                                selected={m.mode === mode}
                                onPress={() => void apply(m.mode)}
                                testID={`permission-${m.mode}`}
                            />
                            {m.mode === 'workspace' && commandsNote && !confirming ? <Notice tone="info" role="status" message={t(commandsNote)} testID="permission-commands-ask" /> : null}
                        </Stack>
                    ))}
                    {confirming ? (
                        <Notice
                            tone="warning"
                            message={t('env.fullAccessWarn')}
                            action={{ label: t('env.turnOn'), onPress: () => void apply('full_access'), locked: pc }}
                            testID="permission-confirm"
                        />
                    ) : null}
                    {(full || view.state === 'auto') && promptWaiting && !confirming ? (
                        <Notice tone="info" role="note" message={t(full ? 'perm.fullPendingNote' : 'perm.autoPendingNote')} testID="permission-pending" />
                    ) : null}
                    {error ? <Notice tone={error.refused ? 'warning' : 'danger'} message={error.text} detail={error.detail} testID="permission-error" /> : null}
                    <Button variant="secondary" label={t('modelMenu.cancel')} onPress={() => setOpen(false)} testID="permission-cancel" />
                </Stack>
            </Sheet>
        </>
    );
}
