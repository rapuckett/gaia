// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { FLAGSHIP_FAST } from '@webui/utils/agentRecovery.core';

import type { Message } from '@/api/client.types';
import { agentProgramKeys, requireClient, useGaiaClient, useSetFlagshipAgent } from '@/data';
import { failureLine, programName } from '@/features/settings/panes/model/agentText';
import { openSettings } from '@/features/settings/openSettings';
import { isPcRefusal, PcOnlyNotice } from '@/features/settings/PcOnlyNotice';
import { useT } from '@/i18n/useT';
import { Button, Notice, Row, Stack, Text } from '@/ui';

/** Failure causes (`done.failure`) that mean the agent itself stopped. */
const AGENT_FAILED = 'agent_failed';

/** True for the newest failed reply the Fast and light agent itself stopped on. */
export function ranOnNative(message: Message, latest: boolean, busy: boolean): boolean {
    const program = (message as { agent_program?: string | null }).agent_program ?? message.agentProgram;
    return message.failed === true && message.failure === AGENT_FAILED && program === FLAGSHIP_FAST && latest && !busy;
}

/** Under a reply Fast and light failed: says which agent this chat runs on and offers the way to Full-featured. Nothing switches until asked. */
export function NativeAgentFailedNotice() {
    const t = useT();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const save = useSetFlagshipAgent();
    const [switching, setSwitching] = useState(false);
    const [switched, setSwitched] = useState(false);
    const [pcOnly, setPcOnly] = useState(false);
    const [missing, setMissing] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const live = useRef(true);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
        };
    }, []);
    const name = programName(FLAGSHIP_FAST);

    const usePython = async () => {
        setSwitching(true);
        setError(null);
        setMissing(false);
        setPcOnly(false);
        try {
            // Checked before saving: a Python agent that can't start must not replace the gaiacpp choice.
            const now = await queryClient.fetchQuery({ queryKey: agentProgramKeys.list, queryFn: ({ signal }) => requireClient(client).getAgentPrograms({ signal }), staleTime: 0 });
            if (!live.current) return;
            if (now.programs.find((p) => p.id === 'gaiapy')?.installed !== true) {
                setMissing(true);
                return;
            }
            await save.mutateAsync('gaiapy');
            if (live.current) setSwitched(true);
        } catch (err) {
            if (!live.current) return;
            if (isPcRefusal(err)) setPcOnly(true);
            else setError(err);
        } finally {
            if (live.current) setSwitching(false);
        }
    };

    if (switched) return <Notice tone="success" message={t('nativeFailed.switched')} role="status" testID="native-failed-switched" />;
    const failed = missing
        ? { text: t.compose((say) => say('newChat.agent.switchFailed', { error: say('newChat.agent.pythonMissing', { name }) })), detail: undefined }
        : error ? failureLine('newChat.agent.switchFailed', error, t) : null;
    return (
        <Stack gap="sm" testID="native-agent-failed">
            <Notice tone="info" message={t('nativeFailed.body', { name })} role="note" />
            {failed ? (
                <Stack gap="xs">
                    <Text role="label" tone="danger" accessibilityRole="alert">{failed.text}</Text>
                    {failed.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{failed.detail}</Text> : null}
                </Stack>
            ) : null}
            {pcOnly ? (
                <PcOnlyNotice testID="native-failed-pc-only" />
            ) : (
                <Row gap="sm" wrap stack>
                    <Button
                        label={t.bare('newChat.agent.usePython')}
                        accessibilityLabel={t('newChat.agent.usePython')}
                        variant="secondary"
                        size="sm"
                        disabled={switching}
                        onPress={() => void usePython()}
                        testID="native-failed-use-python"
                    />
                    <Button
                        label={t.compose((say) => say('failedTurn.openSettings', { tab: say('settings.section.model') }))}
                        variant="secondary"
                        size="sm"
                        disabled={switching}
                        onPress={() => openSettings('model')}
                        testID="native-failed-open-settings"
                    />
                </Row>
            )}
        </Stack>
    );
}
