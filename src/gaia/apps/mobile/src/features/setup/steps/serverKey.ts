// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { GaiaApiError } from '@/api/errors';
import { requireClient, useGaiaClient, useSwitchToYourServer } from '@/data';
import { describeHttpFailure, type Translate } from '@/i18n/useT';

/** Saving the model server's key failed; `cause` is null when the PC knows no address for that server. */
export class ServerKeyError extends Error {
    constructor(readonly cause: unknown) {
        super(cause == null ? 'The PC has no address saved for its model server.' : 'The model server key was not saved.');
        this.name = 'ServerKeyError';
    }
}

/**
 * webui's `saveServerKey`: keeps the PC's model server and swaps its key, e.g. for its admin key. The key goes only
 * in the request body, confirmed, since the user's own press sends it; nothing here keeps it.
 */
export function useSaveServerKey() {
    const client = useGaiaClient();
    const switcher = useSwitchToYourServer();
    const [reading, setReading] = useState(false);
    const save = async (key: string): Promise<void> => {
        setReading(true);
        let url: string | null;
        try {
            const target = await requireClient(client).getLemonadeTarget();
            url = target.saved_base_url ?? target.base_url;
        } catch (err) {
            throw new ServerKeyError(err);
        } finally {
            setReading(false);
        }
        if (!url) throw new ServerKeyError(null);
        try {
            await switcher.send(url, key);
        } catch (err) {
            throw new ServerKeyError(err);
        }
    };
    return { save, isPending: reading || switcher.isPending };
}

/** A failure in plain words; a failed key save says there's no address, or gives the PC's one sentence for a failed check. */
export function serverKeyFailure(err: unknown, t: Translate): { text: string; detail?: string } {
    if (!(err instanceof ServerKeyError)) return describeHttpFailure(err, t);
    const cause = err.cause;
    if (cause == null) return { text: t('setup.fail.noServerUrl') };
    if (cause instanceof GaiaApiError && cause.status === 422) return { text: t('mobileApp.settings.serverProbeFailed') };
    if (cause instanceof GaiaApiError && cause.status === 429) return { text: t('mobileApp.approveOnPc.tooSoon') };
    return describeHttpFailure(cause, t);
}
