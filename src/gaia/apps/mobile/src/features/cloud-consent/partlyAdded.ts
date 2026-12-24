// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolateUnit } from '@webui/i18n/registry';

import type { Translate } from '@/i18n/useT';

const SHOWN = 3;

const list = (t: Translate, names: readonly string[]): string => {
    const shown = names.slice(0, SHOWN).map((name) => isolateUnit(name)).join(', ');
    return names.length > SHOWN ? t.plural('mobileApp.cloudConsent.filesMore', names.length - SHOWN, { names: shown }) : shown;
};

/** What a Cancel partway through several files left: some may already have gone, so it names both sides and never says nothing was sent. */
export function partlyAdded(t: Translate, added: readonly string[], left: readonly string[]): string {
    const notAdded = t('mobileApp.cloudConsent.filesNotAdded', { names: list(t, left) });
    return added.length > 0 ? `${t('mobileApp.cloudConsent.filesAdded', { names: list(t, added) })} ${notAdded}` : notAdded;
}
