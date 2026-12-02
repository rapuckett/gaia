// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { checkVoiceSettings, checkVoiceStatus, VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';

import { GaiaError } from '@/api/errors';
import type { VoiceModelDownloaded, VoiceSettings, VoiceSettingsUpdate, VoiceStatus } from '@/api/client.types';

import { useGaiaClient } from './GaiaClientProvider';
import { queryKeys, requireClient } from './queries';

/** An unusable answer becomes an error with the translated body; the field names go in params for the details line. */
function checked<T>(check: (raw: T) => T, raw: T): T {
    try {
        return check(raw);
    } catch (err) {
        if (!(err instanceof VoiceReplyInvalidError)) throw err;
        throw new GaiaError('mobileApp.yourPc.voice.error.settings_invalid.body', { fields: err.fields.join(', ') }, { cause: err });
    }
}

/** Whether voice is ready for the app's language, with its models and saved settings. */
export function useVoiceStatus(lang: string) {
    const client = useGaiaClient();
    return useQuery<VoiceStatus>({
        queryKey: queryKeys.voiceStatus(lang),
        enabled: client !== null,
        queryFn: async ({ signal }) => checked(checkVoiceStatus, await requireClient(client).getVoiceStatus(lang, { signal })),
    });
}

/** The saved voice settings; the desktop and the terminal app share them. */
export function useVoiceSettings() {
    const client = useGaiaClient();
    return useQuery<VoiceSettings>({
        queryKey: queryKeys.voiceSettings,
        enabled: client !== null,
        queryFn: async ({ signal }) => checked(checkVoiceSettings, await requireClient(client).getVoiceSettings({ signal })),
    });
}

// Status carries the settings it derives from, so a change to either re-reads both.
export function useUpdateVoiceSettings() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<VoiceSettings, Error, VoiceSettingsUpdate>({
        mutationFn: async (change) => checked(checkVoiceSettings, await requireClient(client).updateVoiceSettings(change)),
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
