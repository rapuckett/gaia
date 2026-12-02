// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AgentChoice } from '@/features/settings/panes/model/AgentChoice';
import { useT } from '@/i18n/useT';
import { Button, Stack, Text } from '@/ui';

import { SetupFooter } from '../SetupFooter';
import type { SetupStepContext } from '../SetupScreen';
import { useAgentPick } from './agentPick';
import { usePlanOpeners } from './planOpeners';

/** Cloud's Change agent: only the agent picker, so the Cloud choice stays; Continue goes on to the provider and key. */
export function AgentScreen({ ctx, close }: { ctx: SetupStepContext; close: () => void }) {
    const t = useT();
    const { pick, setPick } = useAgentPick();
    const { openKey } = usePlanOpeners();
    return (
        <Stack gap="md">
            <Text role="title" weight="semibold" accessibilityRole="header">{t('setup.agent.chooseTitle')}</Text>
            <AgentChoice disabled={ctx.locked} pending={pick?.id ?? null} onPending={setPick} />
            <SetupFooter>
                <Button variant="secondary" label={t('setup.back')} onPress={close} />
                <Button
                    variant="primary"
                    label={t('setup.continue')}
                    disabled={ctx.locked}
                    onPress={() => {
                        close();
                        openKey?.();
                    }}
                    testID="agent-screen-continue"
                />
            </SetupFooter>
        </Stack>
    );
}
