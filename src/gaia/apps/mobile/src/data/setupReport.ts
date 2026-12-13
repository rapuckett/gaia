// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation } from '@tanstack/react-query';

import type { SetupReport } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import { requireClient } from './queries';

/** Writes the troubleshooting report on the PC; the phone gets the file's name and size, not the file. */
export function useSaveSetupReport() {
    const client = useGaiaClient();
    return useMutation<SetupReport, Error, void>({
        mutationFn: () => requireClient(client).createSetupReport(),
    });
}
