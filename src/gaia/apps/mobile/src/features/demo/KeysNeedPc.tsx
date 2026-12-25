// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { Notice, Stack, Text } from '@/ui';

/** In place of every key or token form in the demo, so no key can be typed here. */
export function KeysNeedPc({ title, token }: { title?: string; token?: boolean }) {
    const t = useT();
    return (
        <Stack gap="sm">
            {title ? <Text role="label" weight="medium" tone="secondary" accessibilityRole="header">{title}</Text> : null}
            <Notice tone="info" role="note" message={t(token ? 'mobileApp.demo.needs.token' : 'mobileApp.demo.needs.keys')} testID="demo-keys-need-pc" />
        </Stack>
    );
}
