// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey, Params } from '../../i18n/registry';
import type { SetupCatalogEntry, SetupRunStatus, SetupTest } from '../../types';

/** The real chat ran on gaiacpp and that agent, not the model, failed it. */
export const onNative = (r: SetupTest) => r.job === 'agent' && r.agent === 'gaiacpp';

/** Failed tests of the parts setup needs; an optional extra's failure holds nothing up. */
export function requiredFailures(run: SetupRunStatus, catalog: SetupCatalogEntry[]): SetupTest[] {
    return (run.tests ?? []).filter((r) => r.state === 'failed'
        && !catalog.find((e) => e.id === r.subject)?.roles.some((role) => ['speech', 'voice', 'image_creation'].includes(role)));
}

/** The Test screen's title and the line under it: what is happening, or what went wrong. */
export function testHeading(run: SetupRunStatus, catalog: SetupCatalogEntry[]): { title: MessageKey; params?: Params; lede: MessageKey } {
    const lede = 'setup.download.ledeKept';
    if (run.state === 'cancelled') return { title: 'setup.test.titleStopped', lede };
    if (run.state !== 'failed') return { title: 'setup.test.title', lede: 'setup.test.lede' };
    const required = requiredFailures(run, catalog);
    if (required.some(onNative)) return { title: 'setup.test.titleNative', lede };
    if (required.some((r) => r.kind === 'memory' || r.kind === 'memory_in_use') && !required.some((r) => r.cause)) return { title: 'setup.test.titleMemory', lede };
    if (run.components?.agent === 'failed') return { title: 'setup.test.titleNoAgent', lede };
    return { title: 'setup.test.titleFailed', lede };
}
