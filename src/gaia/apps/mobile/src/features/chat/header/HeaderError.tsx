// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { Notice, Stack } from '@/ui';

/** A failed header action, with a way to close it. */
export function HeaderError({ error, onDismiss }: { error: { text: string; detail?: string }; onDismiss: () => void }) {
    const t = useT();
    return (
        <Stack paddingX="lg">
            <Notice
                tone="danger"
                message={error.text}
                detail={error.detail}
                onDismiss={onDismiss}
                dismissLabel={t('mobileApp.a11y.named', { action: t('banner.dismiss'), name: error.text })}
                testID="header-error"
            />
        </Stack>
    );
}
