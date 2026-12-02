// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { VoiceModelDownloaded, VoiceSettings, VoiceSettingsUpdate, VoiceStatus } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import { queryKeys, requireClient } from './queries';

/** Whether voice is ready for the app's language, with its models and saved settings. */
export function useVoiceStatus(lang: string) {
    const client = useGaiaClient();
    return useQuery<VoiceStatus>({
        queryKey: queryKeys.voiceStatus(lang),
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getVoiceStatus(lang, { signal }),
    });
}

/** The saved voice settings; the desktop and the terminal app share them. */
export function useVoiceSettings() {
    const client = useGaiaClient();
    return useQuery<VoiceSettings>({
        queryKey: queryKeys.voiceSettings,
        enabled: client !== null,
        queryFn: ({ signal }) => requireClient(client).getVoiceSettings({ signal }),
    });
}

// Status carries the settings it derives from, so a change to either re-reads both.
export function useUpdateVoiceSettings() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<VoiceSettings, Error, VoiceSettingsUpdate>({
        mutationFn: (change) => requireClient(client).updateVoiceSettings(change),
        onSuccess: (saved) => {
            queryClient.setQueryData(queryKeys.voiceSettings, saved);
            return queryClient.invalidateQueries({ queryKey: queryKeys.voice });
        },
    });
}

export function useDownloadVoiceModel() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<VoiceModelDownloaded, Error, string>({
        mutationFn: (model) => requireClient(client).downloadVoiceModel(model),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.voice }),
    });
}
