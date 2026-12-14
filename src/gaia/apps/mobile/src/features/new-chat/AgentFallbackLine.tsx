// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import type { FlagshipAgent } from '@/api/client.types';
import { AgentMenu } from '@/features/composer';
import { agentName } from '@/features/settings/panes/model/agentText';
import { useT } from '@/i18n/useT';
import { Button, Row, Stack, Text } from '@/ui';

/** Says which agent this chat uses because the chosen one isn't on the PC; Change opens the agent sheet. */
export function AgentFallbackLine({ available, chosen }: { available: FlagshipAgent; chosen: FlagshipAgent }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Stack gap="xs" testID="agent-fallback">
            <Row gap="sm" align="center" wrap>
                <Stack flex={1}>
                    <Text role="label" tone="secondary" accessibilityRole="summary">
                        {t.compose((say) => say('mobileApp.newChat.agentFallback', { available: agentName(available), chosen: agentName(chosen) }))}
                    </Text>
                </Stack>
                <Button label={t('mobileApp.newChat.agentFallback.change')} variant="secondary" size="sm" onPress={() => setOpen(true)} shrink={false} testID="agent-fallback-change" />
            </Row>
            <AgentMenu open={open} onClose={() => setOpen(false)} current={chosen} />
        </Stack>
    );
}
