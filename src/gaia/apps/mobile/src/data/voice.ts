// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { checkVoiceSettings, VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';

import { GaiaError } from '@/api/errors';
import type { GaiaClient, VoiceSettings, VoiceSettingsUpdate } from '@/api/client.types';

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

const settingsQuery = (client: GaiaClient | null) => ({
    queryKey: queryKeys.voiceSettings,
    queryFn: async ({ signal }: { signal: AbortSignal }) => checked(checkVoiceSettings, await requireClient(client).getVoiceSettings({ signal })),
});

/** The saved voice-mode settings; the desktop and the terminal app share them. The phone's recognizer and voice are its own. */
export function useVoiceSettings() {
    const client = useGaiaClient();
    return useQuery<VoiceSettings>({ ...settingsQuery(client), enabled: client !== null });
}

/** Voice mode reads the settings at each start, and again after each tool result, since GAIA can change her own voice. */
export function fetchVoiceSettings(queryClient: QueryClient, client: GaiaClient): Promise<VoiceSettings> {
    return queryClient.fetchQuery({ ...settingsQuery(client), staleTime: 0 });
}

export async function saveVoiceSettings(queryClient: QueryClient, client: GaiaClient | null, change: VoiceSettingsUpdate): Promise<VoiceSettings> {
    const saved = checked(checkVoiceSettings, await requireClient(client).updateVoiceSettings(change));
    queryClient.setQueryData(queryKeys.voiceSettings, saved);
    await queryClient.invalidateQueries({ queryKey: queryKeys.voice });
    return saved;
}

export function useUpdateVoiceSettings() {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    return useMutation<VoiceSettings, Error, VoiceSettingsUpdate>({
        mutationFn: (change) => saveVoiceSettings(queryClient, client, change),
    });
}
