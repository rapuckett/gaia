// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useState } from 'react';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useSetExperimentalBackends } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, Notice, Sheet, Stack, Switch, Text, Presence } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Dev scenes only: opens the switch with its confirm sheet up, or as the PC's refusal leaves it. */
export const SeedExperimental = createContext<'confirm' | 'refused' | null>(null);

/** Offers Lemonade backends GAIA hasn't tested. Turning it on asks first; turning it off doesn't, since a choice already made keeps working. */
export function ExperimentalBackendsSwitch({ enabled, disabled = false, onChanged }: { enabled: boolean; disabled?: boolean; onChanged?: () => void }) {
    const pc = useNeedsPc();
    const t = useT();
    const save = useSetExperimentalBackends();
    const refused = useDeviceRefused('PUT', ENDPOINTS.modelServerExperimental);
    const seed = useContext(SeedExperimental);
    const [asking, setAsking] = useState(seed === 'confirm');

    if (refused || seed === 'refused' || isPcRefusal(save.error)) {
        return (
            <Stack gap="xs">
                <Text role="label" weight="medium">{t('settings.server.experimental')}</Text>
                <PcOnlyNotice testID="advanced-experimental-pc-only" />
            </Stack>
        );
    }

    const change = (on: boolean) => {
        setAsking(false);
        save.mutate(on, { onSuccess: onChanged });
    };

    return (
        <Stack gap="sm">
            <Switch locked={pc}
                label={t('settings.server.experimental')}
                description={t('settings.server.experimentalHint')}
                descriptionBelow
                value={enabled}
                disabled={disabled || save.isPending}
                onValueChange={(on) => (on ? setAsking(true) : change(false))}
                testID="advanced-experimental"
            />
            {save.isError ? <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(save.error, t).text} testID="advanced-experimental-error" /></Presence> : null}
            <Sheet
                open={asking}
                onClose={() => setAsking(false)}
                title={t('settings.server.experimentalConfirmTitle')}
                footer={
                    <Stack gap="sm">
                        <Button locked={pc} full label={t('settings.server.experimentalConfirm')} onPress={() => change(true)} testID="advanced-experimental-confirm" />
                        <Button variant="secondary" full label={t('modelMenu.cancel')} onPress={() => setAsking(false)} testID="advanced-experimental-cancel" />
                    </Stack>
                }
            >
                <Text role="body">{t('settings.server.experimentalConfirmBody')}</Text>
            </Sheet>
        </Stack>
    );
}
