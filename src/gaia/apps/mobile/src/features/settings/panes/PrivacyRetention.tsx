// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useChatRetention } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Disclosure, Notice, Stack, Text } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';

/** When GAIA deletes old chats, as the PC has it set. Read only: the phone has no way to change it yet. */
export function PrivacyRetention({ initialOpen = false }: { initialOpen?: boolean }) {
    const t = useT();
    const [open, setOpen] = useState(initialOpen);
    const retention = useChatRetention();
    const failure = retention.error && !isPcRefusal(retention.error) ? describeHttpFailure(retention.error, t) : null;
    const days = retention.data?.days;
    return (
        <SettingsAnchor name="retention" onTarget={() => setOpen(true)}>
            <Disclosure boxed title={t('settings.privacy.retention')} open={open} onToggle={() => setOpen((o) => !o)} headerTestID="privacy-retention-toggle">
                <Stack gap="md">
                    <Text role="label" tone="muted">
                        {t('settings.retention.hint')}
                    </Text>
                    {isPcRefusal(retention.error) ? (
                        <PcOnlyNotice testID="retention-pc-only" />
                    ) : failure ? (
                        <Notice tone="danger" message={failure.text} detail={failure.detail} testID="retention-read-error" />
                    ) : null}
                    {days !== undefined ? (
                        <Text role="body" weight="medium" testID="retention-value">
                            {days > 0 ? `${t('settings.retention.enable')} ${isolate(`${days} ${t('settings.retention.daysUnit')}`, 'ltr')}` : t('mobileApp.settings.off')}
                        </Text>
                    ) : null}
                </Stack>
            </Disclosure>
        </SettingsAnchor>
    );
}
