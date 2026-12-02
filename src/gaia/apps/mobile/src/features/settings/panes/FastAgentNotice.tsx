// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { Notice } from '@/ui';

import { openSettings } from '../openSettings';

/** What a setting can't do on Fast and light, with the way to Settings › Agent & model. */
export function FastAgentNotice({ message, from, testID }: { message: MessageKey; from: 'memory' | 'images'; testID: string }) {
    const t = useT();
    return (
        <Notice
            tone="info"
            role="status"
            message={t(message)}
            action={{
                label: t('mobileApp.settings.changeAgent'),
                onPress: () => openSettings('model', undefined, from),
            }}
            testID={testID}
        />
    );
}
