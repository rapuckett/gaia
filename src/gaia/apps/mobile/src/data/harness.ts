// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { HarnessUpdate, HarnessView } from '@/api/client.types';
import { HARNESS_BUSY_POLL_MS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';

import { useGaiaClient } from './GaiaClientProvider';
import { modelMenuKeys } from './modelMenu';
import { modelKeys } from './models';
import { requireClient } from './queries';

export const harnessKeys = {
    all: ['harness'] as const,
};

/** The PC's refusal code for a Features change (`features_chat_busy`, …), or null. */
export function harnessRefusal(err: unknown): string | null {
    const status = err instanceof GaiaApiError ? err.body?.status : undefined;
    return typeof status === 'string' ? status : null;
}

/** How much of the GAIA agent runs (Settings › Features). Read again every 2 s while the PC says a chat is answering. */
export function useHarness(enabled = true) {
    const client = useGaiaClient();
    return useQuery<HarnessView>({
        queryKey: harnessKeys.all,
        enabled: client !== null && enabled,
        queryFn: ({ signal }) => requireClient(client).getHarness({ signal }),
        refetchInterval: (query) => (query.state.data?.busy ? HARNESS_BUSY_POLL_MS : false),
    });
}

/** Saves a Features mode and its parts; a swapped chat model refreshes the model everywhere. */
export function useUpdateHarness() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const modelMoved = () => {
        void queryClient.invalidateQueries({ queryKey: modelMenuKeys.active });
        void queryClient.invalidateQueries({ queryKey: modelKeys.local });
    };
    return useMutation<HarnessView, Error, HarnessUpdate>({
        mutationFn: (body) => requireClient(client).updateHarness(body),
        onSuccess: (view) => {
            queryClient.setQueryData(harnessKeys.all, view);
            if (view.chat_model_changed) modelMoved();
        },
        onError: (err) => {
            // A failed change may still have been saved: show what the PC has now.
            void queryClient.invalidateQueries({ queryKey: harnessKeys.all });
            if (harnessRefusal(err) === 'features_restart_failed') modelMoved();
        },
    });
}

/** Marks the lighter-mode notice seen, so the PC stops offering it. */
export function useHarnessNoticeSeen() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<HarnessView, Error, void>({
        mutationFn: () => requireClient(client).postHarnessNotice(),
        onSuccess: (view) => queryClient.setQueryData(harnessKeys.all, view),
    });
}
