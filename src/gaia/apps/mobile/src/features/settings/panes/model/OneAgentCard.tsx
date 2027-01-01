// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef } from 'react';

import { AGENT_WHY } from '@webui/components/setup/agentPrograms';

import type { AgentPrograms } from '@/api/client.types';
import { useAgentDownload, useAgentPrograms } from '@/data';
import { AgentDownloadRow } from '@/features/setup/steps/AgentDownloadRow';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { useT } from '@/i18n/useT';
import { Button, Card, Presence, Row, Stack, Text } from '@/ui';
import { Download } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { agentName, updateNote, type AgentLine } from './agentText';

/** The PC's one agent in Settings: shown only while it is missing, from another GAIA release, or downloading. */
export function OneAgentCard({ listing }: { listing: AgentPrograms }) {
    const pc = useNeedsPc();
    const t = useT();
    const { refetch } = useAgentPrograms();
    const download = useAgentDownload(() => void refetch());
    const { follow } = download;
    const followed = useRef(false);
    useEffect(() => {
        if (followed.current) return;
        followed.current = true;
        follow(listing.download);
    }, [listing, follow]);

    const agent = listing.programs.find((p) => p.id === 'gaiacpp');
    const name = agentName('gaiacpp', false);
    const pcOnly = isPcRefusal(download.failure);
    const job = pcOnly ? null : download.job;
    const active = job?.state === 'downloading' || job?.state === 'failed';
    const update = updateNote(agent, name, t);
    const missing = !!agent && !agent.installed;
    const why: AgentLine | null = update !== null ? { text: update }
        : !missing ? null
        : agent.can_download ? { text: t('newChat.agent.missing') }
        : agent.unavailable_code ? { text: t.compose((say) => say('setup.agent.cantDownload', { reason: say(AGENT_WHY[agent.unavailable_code!]) })) }
        : { text: t('mobileApp.newChat.agent.cantDownload', { name }), detail: agent.unavailable_reason ?? undefined };

    return (
        <Presence show={active || why !== null} kind="height">
            <Card padding="md">
                <Stack gap="md" testID="one-agent">
                    <Text role="ui" weight="semibold" accessibilityRole="header">{t('setup.agent.title')}</Text>
                    {why ? (
                        <Stack gap="xs">
                            <Text role="caption" tone="secondary">{why.text}</Text>
                            {why.detail ? <Text role="caption" tone="muted" dir="ltr" align="ltr" selectable>{why.detail}</Text> : null}
                        </Stack>
                    ) : null}
                    {pcOnly ? <PcOnlyNotice testID="one-agent-pc-only" /> : null}
                    {active && job ? (
                        <AgentDownloadRow job={job} name="gaiacpp" onRetry={() => void download.start()} interrupted={download.interrupted} failure={download.failure} />
                    ) : agent?.can_download && why ? (
                        <Row gap="sm">
                            <Button
                                locked={pc}
                                label={t(update !== null ? 'setup.agent.update' : 'setup.agent.download')}
                                accessibilityLabel={t(update !== null ? 'setup.agent.updateNamed' : 'setup.agent.downloadNamed', { name })}
                                icon={Download}
                                variant="secondary"
                                size="sm"
                                onPress={() => void download.start()}
                                testID="one-agent-download"
                            />
                        </Row>
                    ) : null}
                </Stack>
            </Card>
        </Presence>
    );
}
