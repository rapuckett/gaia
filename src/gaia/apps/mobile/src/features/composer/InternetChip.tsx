// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { Globe } from '@/ui/icons';

import { ControlChip } from './ControlChip';

/** New-chat internet switch, so a task can stay offline from its first turn. It always names its state; off is the highlighted one. */
export function InternetChip({ on, onChange, disabled }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
    const t = useT();
    const state = t.compose((say) => `${say('env.internet')}: ${say(on ? 'env.on' : 'env.off')}`);
    return (
        <ControlChip
            label={state}
            icon={Globe}
            chip="internet"
            active={!on}
            disabled={disabled}
            onPress={() => onChange(!on)}
            accessibilityLabel={`${t('env.internetFor')}: ${t(on ? 'env.on' : 'env.off')}`}
            accessibilityHint={on ? undefined : t('env.blocked')}
            testID="internet-chip"
        />
    );
}
