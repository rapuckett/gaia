// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { useT } from '@/i18n/useT';
import { isolate } from '@webui/i18n/registry';
import { Button, Notice, Presence, Stack } from '@/ui';

interface DemoConnectProps {
    /** The service, as its row names it. */
    name: string;
    label: string;
    accessibilityLabel?: string;
    testID: string;
}

/** A Connect button in the demo: signing in happens with a PC, so a tap says that. */
export function DemoConnect({ name, label, accessibilityLabel, testID }: DemoConnectProps) {
    const t = useT();
    const [asked, setAsked] = useState(false);
    return (
        <Stack gap="sm">
            <Stack align="start">
                <Button size="sm" variant="secondary" wrap label={label} accessibilityLabel={accessibilityLabel} onPress={() => setAsked(true)} testID={testID} />
            </Stack>
            <Presence show={asked} kind="height">
                <Notice tone="info" role="status" message={t('mobileApp.demo.needs.connect', { service: isolate(name, 'ltr') })} testID={`${testID}-needs-pc`} />
            </Presence>
        </Stack>
    );
}
