// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ImageSettings, ImageSettingsUpdate } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import type { SendAsking } from './lowDisk';
import { requireClient } from './queries';

export const imageKeys = {
    settings: ['images', 'settings'] as const,
};

/** The image model, size and steps; the terminal app shares them, so each screen re-reads them on mount. */
/** `skip` leaves the read alone, for Fast and light, which never uses these settings. */
export function useImageSettings(skip = false) {
    const client = useGaiaClient();
    return useQuery<ImageSettings>({
        queryKey: imageKeys.settings,
        enabled: client !== null && !skip,
        refetchInterval: (query) => (query.state.data?.models.some((m) => isDownloading(m.download_progress?.state)) ? IMAGE_DOWNLOAD_POLL_MS : false),
        queryFn: ({ signal }) => requireClient(client).getImageSettings({ signal }),
    });
}

/** How often Settings re-reads the image models while one downloads (the desktop's 2 s). */
export const IMAGE_DOWNLOAD_POLL_MS = 2000;

export function isDownloading(state: string | undefined): boolean {
    return state === 'starting' || state === 'downloading';
}

/** Starts an image model's download on the PC, then re-reads the models for its progress. */
export function useDownloadImageModel(sendAsking: SendAsking) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<unknown, Error, string>({
        mutationFn: (model) => sendAsking((acknowledgeLowDisk) => requireClient(client).downloadModel(model, { acknowledgeLowDisk })),
        onSuccess: () => queryClient.invalidateQueries({ queryKey: imageKeys.settings }),
    });
}

export function useUpdateImageSettings() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<ImageSettings, Error, ImageSettingsUpdate>({
        mutationFn: (change) => requireClient(client).updateImageSettings(change),
        onSuccess: (saved) => queryClient.setQueryData(imageKeys.settings, saved),
    });
}
