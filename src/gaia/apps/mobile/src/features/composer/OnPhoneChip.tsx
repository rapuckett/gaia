// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { IconButton, Row } from '@/ui';
import { Smartphone, X } from '@/ui/icons';

import { ControlChip } from './ControlChip';

/**
 * Says the chat runs on this phone, in the composer's row: a tap opens the model sheet. In New chat, ✕ goes back to the PC;
 * an existing chat has no ✕, since leaving its place starts a new chat.
 */
export function OnPhoneChip({ onPress, onClear }: { onPress: () => void; onClear?: () => void }) {
    const t = useT();
    return (
        <Row gap="xs" align="center">
            <ControlChip
                label={t('mobileApp.composer.chip.onPhone')}
                icon={Smartphone}
                chip="model"
                menu
                onPress={onPress}
                accessibilityLabel={t('mobileApp.composer.chip.onPhoneLabel')}
                testID="on-phone-chip"
            />
            {onClear ? <IconButton icon={X} size="sm" label={t('mobileApp.composer.chip.onPhoneClear')} onPress={onClear} testID="on-phone-chip-clear" /> : null}
        </Row>
    );
}
