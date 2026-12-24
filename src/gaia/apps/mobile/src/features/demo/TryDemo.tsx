// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { GaiaError } from '@/api/errors';
import { getPairingService } from '@/features/pairing/registry';
import type { PairedPc } from '@/features/pairing/service';
import { describeError, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { beginDemo, useDemoStore } from '@/state/demo';
import { Button, Presence, Stack, Text } from '@/ui';

import { FieldLine } from '../states/FieldLine';

/** The one rule for offering and starting it. A PC this phone is forgetting no longer counts. */
function noPcPaired(pcs: readonly PairedPc[]): boolean {
    const { connection, restored, forgottenPc } = useConnectionStore.getState();
    return restored && !connection && pcs.every((pc) => pc.id === forgottenPc?.id);
}

/**
 * Starts the demo; rejects, changing nothing, while any PC is paired with this phone. A pairing still waiting for Allow is
 * canceled; one the PC allowed at that very moment is listed after the demo, and never connected during it.
 */
export async function startDemo(): Promise<void> {
    const pairing = getPairingService();
    if (!noPcPaired(await pairing.list())) throw new GaiaError('mobileApp.demo.notWhilePaired');
    // Not waited for: telling the PC can take as long as the network does.
    pairing.cancel().catch((e: unknown) => console.error('Could not cancel the pairing that was waiting when the demo started', e));
    beginDemo();
}

/** "Try a demo", on the pairing screens of a phone with no PC paired. */
export function TryDemo() {
    const t = useT();
    const connected = useConnectionStore((s) => s.connection !== null);
    const forgottenId = useConnectionStore((s) => s.forgottenPc?.id ?? null);
    const [free, setFree] = useState(false);
    const failed = useDemoStore((s) => s.failed);
    const [error, setError] = useState<string>();
    useEffect(() => {
        let live = true;
        getPairingService()
            .list()
            .then((pcs) => live && setFree(noPcPaired(pcs)))
            .catch((e: unknown) => console.error('Could not tell whether a PC is paired, so the demo is not offered', e));
        return () => {
            live = false;
        };
    }, [forgottenId]);
    const start = () => {
        setError(undefined);
        startDemo().catch((e: unknown) => setError(describeError(e, t)));
    };
    return (
        <Presence show={free && !connected}>
            <Stack gap="xs">
                <Button variant="secondary" label={t('mobileApp.demo.try')} onPress={start} full testID="try-demo" />
                <Text role="label" tone="muted" align="center">
                    {t('mobileApp.demo.tryHint')}
                </Text>
                <FieldLine message={error ?? (failed ? t('mobileApp.demo.startFailed') : undefined)} />
            </Stack>
        </Presence>
    );
}
