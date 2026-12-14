// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentRef, Ref } from 'react';
import type { View } from 'react-native';

import type { FlagshipAgent } from '@/api/client.types';
import { agentName } from '@/features/settings/panes/model/agentText';
import { useT } from '@/i18n/useT';
import { Button, Notice, Presence, Stack, Swap, Text } from '@/ui';

export interface AgentFallbackLineProps {
    available: FlagshipAgent;
    chosen: FlagshipAgent;
    saving: boolean;
    /** Why saving failed; the notice offers Try again. */
    error: { text: string; detail?: string } | null;
    onUse: () => void;
    /** Counts Send presses held until the switch: each one re-fades the button. */
    held: number;
    /** The button, for scrolling to it and moving screen-reader focus. */
    buttonRef?: Ref<ComponentRef<typeof View>>;
}

/** The chosen agent isn't on the PC: asks to use the available one for all chats. */
export function AgentFallbackLine({ available, chosen, saving, error, onUse, held, buttonRef }: AgentFallbackLineProps) {
    const t = useT();
    return (
        <Stack gap="sm" testID="agent-fallback">
            <Text role="label" tone="secondary">
                {t.compose((say) => say('mobileApp.newChat.agentFallback', { available: agentName(available), chosen: agentName(chosen) }))}
            </Text>
            <Swap keyed={held}>
                <Button
                    ref={buttonRef}
                    label={t.bare('newChat.agent.usePython')}
                    accessibilityLabel={t('newChat.agent.usePython')}
                    variant="primary"
                    size="sm"
                    busy={saving}
                    disabled={saving}
                    onPress={onUse}
                    shrink={false}
                    testID="agent-fallback-use"
                />
            </Swap>
            {error ? (
                <Presence show kind="height">
                    <Notice
                        tone="danger"
                        message={t('newChat.agent.switchFailed', { error: error.text })}
                        detail={error.detail}
                        action={{ label: t('newChat.tryAgain'), onPress: onUse }}
                        testID="agent-fallback-error"
                    />
                </Presence>
            ) : null}
        </Stack>
    );
}
