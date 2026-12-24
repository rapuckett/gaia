// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { Badge } from '@/ui';

/** On-device models carry an "Early" tag until the phone eval passes; turning this off removes it everywhere at once. */
export const ON_DEVICE_EARLY = true;

/** The neutral "Early" tag after an on-device model's name, the Run mode card's title and the composer chip's sheet. */
export function EarlyBadge({ early = ON_DEVICE_EARLY }: { /** Tests only. */ early?: boolean }) {
    const t = useT();
    if (!early) return null;
    return <Badge label={t('mobileApp.models.early')} accessibilityLabel={t('mobileApp.models.earlyLabel')} tone="neutral" />;
}

/** The PC's "Experimental" tag, on an on-device model that makes more mistakes. */
export function ExperimentalBadge() {
    const t = useT();
    return <Badge label={t('setup.label.experimental')} tone="warning" />;
}
