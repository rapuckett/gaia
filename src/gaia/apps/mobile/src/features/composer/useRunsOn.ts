// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo } from 'react';

import { useActiveModel } from '@/data';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';

import type { ComposerOptions } from './composerOptions';

/** The + menu's "Runs on" row: where chat runs now, which opens Settings › Run mode, where Local or Cloud is chosen. */
export function useRunsOn(): NonNullable<ComposerOptions['runsOn']> {
    const t = useT();
    const active = useActiveModel().data;
    const mode = active?.model ? (active.remote ? 'cloud' : 'local') : null;
    return useMemo(
        () => ({
            place: mode ? t('mobileApp.composer.runsOnPlace', { mode: t(`runMode.${mode}`) }) : t('env.notKnownYet'),
            onOpen: () => openSettings('mode'),
        }),
        [mode, t],
    );
}
