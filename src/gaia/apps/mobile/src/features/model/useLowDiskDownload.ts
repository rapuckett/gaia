// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback } from 'react';

import type { SendAsking } from '@/data/lowDisk';
import { useT } from '@/i18n/useT';

import { useConfirmSheet } from '../setup/sheets/ConfirmSheet';
import { serverConfirmRequest, setupConfirmFrom } from '../setup/sheets/setupConfirm';

/** `sendAsking` for a one-model download; render `sheet` once. The flag goes only after a yes, and only with that request. */
export function useLowDiskDownload() {
    const t = useT();
    const { ask, sheet } = useConfirmSheet();
    const sendAsking = useCallback<SendAsking>(
        async (send) => {
            try {
                await send(false);
            } catch (err) {
                const detail = setupConfirmFrom(err);
                if (detail?.code !== 'low_disk' || detail.acknowledge !== 'acknowledge_low_disk') throw err;
                if (!(await ask({ ...serverConfirmRequest(detail, t, { oneModel: true }), cancelLabel: t('setup.cancel') }))) return false;
                await send(true);
            }
            return true;
        },
        [ask, t],
    );
    return { sendAsking, sheet };
}
