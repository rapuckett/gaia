// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT, type Translate } from '@/i18n/useT';
import { Button } from '@/ui';
import { Eye } from '@/ui/icons';

/** What stands in for a sensitive memory's text until it is shown; the text itself is never rendered or labeled. */
export const sensitiveName = (t: Translate): string => t.bare('mem.about.sensitiveMemory');

/** The control that shows one hidden sensitive memory, as the PC's "Sensitive — show". */
export function SensitiveReveal({ onReveal, testID }: { onReveal: () => void; testID?: string }) {
    const t = useT();
    return (
        <Button
            label={t.bare('mem.about.showSensitive')}
            accessibilityLabel={`${t('mem.about.showSensitive')}: ${t('mem.about.sensitiveMemory')}`}
            icon={Eye}
            variant="secondary"
            size="sm"
            onPress={onReveal}
            testID={testID}
        />
    );
}
