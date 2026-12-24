// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';

import type { Translate } from '@/i18n/useT';
import type { Fact } from '@/ui';

import { size } from './downloadText';
import { OFFLINE_MODELS, type OfflineModelKey } from './modelFiles';

/** A model row's bullets. Only the label carries the English, and the value is bare, so each stays one line in Arabic too. */
export function modelFacts(t: Translate, key: OfflineModelKey): Fact[] {
    const { bytes, memory } = OFFLINE_MODELS[key];
    const need = memory.kind === 'physical' ? 'mobileApp.offline.stat.needsPhone' : 'mobileApp.offline.stat.needsFree';
    return [
        { label: `${t('mobileApp.offline.stat.download')}:`, value: size(bytes) },
        { label: `${t('mobileApp.offline.stat.memory')}:`, value: t.bare(need, { size: isolate(memory.label, 'ltr') }) },
    ];
}

/** The line under an experimental model's name. */
export function modelNote(t: Translate, key: OfflineModelKey): string | undefined {
    return OFFLINE_MODELS[key].experimental ? t('mobileApp.offline.smallNote', { model: isolate(OFFLINE_MODELS.large.name, 'ltr') }) : undefined;
}
