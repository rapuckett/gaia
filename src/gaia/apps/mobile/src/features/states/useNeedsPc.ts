// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { usePcReach } from '@/state/pcReach';
import type { Locked } from '@/ui';

/** For a control that acts on the PC: pass it as `locked`, whether or not the PC can be reached. */
export function useNeedsPc(): Locked & { away: boolean } {
    const t = useT();
    const away = usePcReach() === 'unreachable';
    return { reason: t('mobileApp.unreachable.needsPc'), away };
}
