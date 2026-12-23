// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentRef, Ref } from 'react';
import type { View } from 'react-native';

import { formatBytes, ltrIn } from '@webui/components/setup/format';

import type { AgentDownload, FlagshipAgent } from '@/api/client.types';
import { agentName } from '@/features/settings/panes/model/agentText';
import { AgentDownloadRow } from '@/features/setup/steps/AgentDownloadRow';
import { useLocaleCode, useT } from '@/i18n/useT';
import { Button, Notice, Presence, Row, Stack, Swap, Text } from '@/ui';
import { Download } from '@/ui/icons';

/** The chosen agent can be downloaded to the PC: the line offers that beside Use Full-featured. */
export interface AgentFallbackDownload {
    sizeBytes: number | null;
    /** Null until Download is tapped (or a download the PC already runs is followed). */
    job: AgentDownload | null;
    onStart: () => void;
    interrupted: boolean;
    failure: unknown;
}

export interface AgentFallbackLineProps {
    available: FlagshipAgent;
    chosen: FlagshipAgent;
    saving: boolean;
    /** Why saving failed; the notice offers Try again. */
    error: { text: string; detail?: string } | null;
    onUse: () => void;
    /** Counts Send presses held until the switch: each one re-fades the button. */
    held: number;
    download?: AgentFallbackDownload;
    /** The button, for scrolling to it and moving screen-reader focus. */
    buttonRef?: Ref<ComponentRef<typeof View>>;
}

/** The chosen agent isn't on the PC: asks to use the available one for all chats. */
export function AgentFallbackLine({ available, chosen, saving, error, onUse, held, download, buttonRef }: AgentFallbackLineProps) {
    const t = useT();
    const locale = useLocaleCode();
    const name = agentName(chosen);
    const downloading = download?.job?.state === 'downloading';
    const useButton = (
        <Swap keyed={held}>
            <Button
                ref={buttonRef}
                label={t.bare('newChat.agent.usePython')}
                accessibilityLabel={t('newChat.agent.usePython')}
                variant={download ? 'secondary' : 'primary'}
                size="sm"
                busy={saving}
                disabled={saving}
                onPress={onUse}
                shrink={false}
                testID="agent-fallback-use"
            />
        </Swap>
    );
    return (
        <Stack gap="sm" testID="agent-fallback">
            <Text role="label" tone="secondary">
                {download
                    ? t.compose((say) => say('mobileApp.newChat.agentFallback.download', { name, available: agentName(available) }))
                    : t.compose((say) => say('mobileApp.newChat.agentFallback', { available: agentName(available), chosen: agentName(chosen) }))}
            </Text>
            {download ? (
                <Stack gap="sm">
                    {download.job ? (
                        <AgentDownloadRow job={download.job} name={chosen} onRetry={download.onStart} interrupted={download.interrupted} failure={download.failure} />
                    ) : (
                        <Row gap="sm" wrap stack>
                            <Button
                                label={download.sizeBytes ? t.bare('mobileApp.newChat.agentFallback.downloadSized', { name, size: ltrIn(locale, formatBytes(download.sizeBytes)) }) : t.bare('setup.agent.downloadNamed', { name })}
                                accessibilityLabel={download.sizeBytes ? t('mobileApp.newChat.agentFallback.downloadSized', { name, size: ltrIn(locale, formatBytes(download.sizeBytes)) }) : t('setup.agent.downloadNamed', { name })}
                                icon={Download}
                                variant="primary"
                                size="sm"
                                disabled={saving || downloading}
                                onPress={download.onStart}
                                shrink={false}
                                testID="agent-fallback-download"
                            />
                            {useButton}
                        </Row>
                    )}
                    {download.job ? <Row gap="sm">{useButton}</Row> : null}
                </Stack>
            ) : useButton}
            <Presence show={!!error} kind="height">
                {error ? (
                    <Notice
                        tone="danger"
                        message={t('newChat.agent.switchFailed', { error: error.text })}
                        detail={error.detail}
                        action={{ label: t('newChat.tryAgain'), onPress: onUse }}
                        testID="agent-fallback-error"
                    />
                ) : null}
            </Presence>
        </Stack>
    );
}
