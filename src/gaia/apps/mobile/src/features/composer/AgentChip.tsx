// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ref } from '@webui/i18n/registry';
import { AGENT_OPTIONS } from '@webui/components/setup/agentPrograms';
import { isFastAgent } from '@webui/utils/agentRecovery.core';

import type { FlagshipAgent } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { privacyKeys, useHarness, useSetFlagshipAgent, useSettings } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { isPcRefusal } from '@/features/settings/PcOnlyNotice';
import { openChat } from '@/features/nav/navigation';
import { failureLine, programName } from '@/features/settings/panes/model/agentText';
import { useT, type Translate } from '@/i18n/useT';
import { Button, Chip, Divider, ListRow, Notice, Sheet, Spinner, Stack } from '@/ui';
import { Feather } from '@/ui/icons';

import { ControlChip } from './ControlChip';

const NOTES = { gaiapy: 'agentMenu.gaiapyNote', gaiacpp: 'agentMenu.gaiacppNote' } as const;

interface BusyChat {
    id: string;
    title: string;
    waiting: boolean;
}

/** The chats a refused switch names, none when the PC named none. */
function busyChats(err: unknown): BusyChat[] {
    const chats = err instanceof GaiaApiError && err.body?.status === 'agent_switch_chat_busy' ? err.body.chats : null;
    if (!Array.isArray(chats)) return [];
    return chats.flatMap((c: Record<string, unknown>) =>
        typeof c?.id === 'string' ? [{ id: c.id, title: typeof c.title === 'string' ? c.title : '', waiting: c.waiting === true }] : [],
    );
}

/** The PC's reason a switch was refused, in our words; its own text goes on the detail line. */
function refusal(err: unknown, t: Translate): { text: string; detail?: string } {
    const status = err instanceof GaiaApiError ? err.body?.status : undefined;
    const chats = busyChats(err);
    if (status === 'agent_switch_chat_busy') {
        const waiting = chats.length > 0 && chats.every((c) => c.waiting);
        return { text: waiting ? t.plural('setup.agent.error.chatWaiting', chats.length) : t('setup.agent.error.chatBusy') };
    }
    if (status === 'agent_switch_setup_busy') return { text: t('setup.agent.error.setupBusy') };
    if (status === 'agent_switch_terminal_busy') return { text: t('setup.agent.error.terminalBusy') };
    if (status === 'gaiacpp_not_installed') return { text: t('setup.agent.error.notInstalled', { name: programName('gaiacpp') }) };
    return failureLine('setup.agent.saveFailed', err, t);
}

/** The Fast and light chip's menu: switch the agent, name the chats that block it, or open the agent's settings. */
export function AgentMenu({ open, onClose, current }: { open: boolean; onClose: () => void; current: FlagshipAgent }) {
    const t = useT();
    const queryClient = useQueryClient();
    const save = useSetFlagshipAgent();
    const [failure, setFailure] = useState<{ text: string; detail?: string; chats: BusyChat[] } | null>(null);
    const [pcOnly, setPcOnly] = useState(false);
    const mode = useHarness(open).data?.mode;

    const choose = (id: FlagshipAgent) => {
        if (id === current) return onClose();
        setFailure(null);
        setPcOnly(false);
        save.mutate(id, {
            onSuccess: (saved) => {
                queryClient.setQueryData(privacyKeys.settings, saved);
                onClose();
            },
            onError: (err) => (isPcRefusal(err) ? setPcOnly(true) : setFailure({ ...refusal(err, t), chats: busyChats(err) })),
        });
    };

    return (
        <Sheet open={open} onClose={onClose} title={t('agentMenu.label')} footer={<Button variant="secondary" full label={t('modelMenu.cancel')} onPress={onClose} />}>
            <Stack gap="sm">
                {pcOnly ? <Notice tone="info" message={t('mobileApp.settings.pcOnly')} testID="agent-menu-pc-only" /> : null}
                {failure ? (
                    <Notice tone="danger" message={failure.text} detail={failure.detail} testID="agent-menu-error">
                        {failure.chats.length > 0 ? (
                            <Stack gap="xs">
                                {failure.chats.map((chat) => (
                                    <Button
                                        key={chat.id}
                                        size="sm"
                                        variant="secondary"
                                        wrap
                                        label={t('setup.agent.openBusyChat', { title: chat.title || t('docs.untitledChat') })}
                                        onPress={() => {
                                            onClose();
                                            openChat(router, chat.id);
                                        }}
                                        testID={`agent-menu-chat-${chat.id}`}
                                    />
                                ))}
                            </Stack>
                        ) : null}
                    </Notice>
                ) : null}
                {AGENT_OPTIONS.map((o) => {
                    const saving = save.isPending && save.variables === o.id;
                    return (
                        <View key={o.id} aria-busy={saving} style={{ opacity: save.isPending && !saving ? 0.45 : 1 }}>
                            <ListRow
                                title={t(o.label)}
                                subtitle={t(NOTES[o.id])}
                                subtitleLines={3}
                                checked={current === o.id}
                                trailing={saving ? <Spinner size="sm" /> : undefined}
                                onPress={save.isPending ? undefined : () => choose(o.id)}
                                testID={`agent-menu-${o.id}`}
                            />
                        </View>
                    );
                })}
                <Divider />
                {mode ? (
                    <ListRow
                        title={t('agentMenu.features', { mode: ref(`features.mode.${mode}.name`) })}
                        subtitle={t('agentMenu.featuresNote')}
                        subtitleLines={2}
                        onPress={() => {
                            onClose();
                            openSettings('features');
                        }}
                        testID="agent-menu-features"
                    />
                ) : null}
                <ListRow
                    title={t('agentMenu.settings')}
                    onPress={() => {
                        onClose();
                        openSettings('model');
                    }}
                    testID="agent-menu-settings"
                />
            </Stack>
        </Sheet>
    );
}

/** Says so while the Fast and light agent answers, with a menu to switch back; the default agent shows nothing. `line` is the new chat's labelled form at the end of the folder line; the default is the open chat's icon-only-when-tight chip. */
export function AgentChip({ line = false }: { line?: boolean }) {
    const t = useT();
    const settings = useSettings();
    const [open, setOpen] = useState(false);
    const agent = settings.data?.flagship_agent;
    const mode = useHarness(isFastAgent(agent)).data?.mode;
    if (!isFastAgent(agent)) return null;
    const title = [t('composer.agentFastTitle'), mode ? t('agentMenu.features', { mode: ref(`features.mode.${mode}.name`) }) : ''].filter(Boolean).map((part, i, all) => (i < all.length - 1 && !/[.!?]$/.test(part) ? `${part}.` : part)).join(' ');
    const menu = <AgentMenu open={open} onClose={() => setOpen(false)} current={agent as FlagshipAgent} />;
    if (line) {
        return (
            <>
                <Chip
                    label={t.bare('setup.agent.gaiacpp')}
                    accessibilityLabel={t('setup.agent.gaiacpp')}
                    hint={title}
                    icon={Feather}
                    onPress={() => setOpen(true)}
                    testID="agent-line"
                />
                {menu}
            </>
        );
    }
    return (
        <>
            <ControlChip
                label={t.bare('setup.agent.gaiacpp')}
                accessibilityLabel={t('setup.agent.gaiacpp')}
                accessibilityHint={title}
                icon={Feather}
                chip="agent"
                menu
                expanded={open}
                onPress={() => setOpen(true)}
                testID="agent-chip"
            />
            {menu}
        </>
    );
}
