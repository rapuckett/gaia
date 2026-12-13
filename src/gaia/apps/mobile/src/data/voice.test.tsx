// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { VoiceSettings } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { queryKeys } from './queries';
import { useUpdateVoiceSettings, useVoiceSettings } from './voice';

const SETTINGS: VoiceSettings = {
    language: null, asr_model: 'Whisper-Base', turn_taking: 'hands_free', silence_ms: 700,
    status_updates: true, captions: true, wake_word: true, volume: 80, chime: true,
};

function setup() {
    const client = createFakeClient({ voiceSettings: SETTINGS });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    return { client, queryClient, wrapper };
}

describe('voice data', () => {
    it('reads the saved settings', async () => {
        const { queryClient, wrapper } = setup();
        const settings = await renderHook(() => useVoiceSettings(), { wrapper });
        await waitFor(() => expect(settings.result.current.data).toEqual(SETTINGS));
        queryClient.clear();
    });

    it('settings without the chime fail with the field named, never a default', async () => {
        const { chime: _chime, ...old } = SETTINGS;
        const client = createFakeClient({ voiceSettings: old as VoiceSettings });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
        const settings = await renderHook(() => useVoiceSettings(), { wrapper });
        await waitFor(() => expect(settings.result.current.isError).toBe(true));
        expect(settings.result.current.error).toMatchObject({ messageKey: 'mobileApp.yourPc.voice.error.settings_invalid.body', params: { fields: expect.stringContaining('chime') } });
        queryClient.clear();
    });

    it('a settings change saves, then re-reads the settings', async () => {
        const { client, queryClient, wrapper } = setup();
        const invalidated = jest.spyOn(queryClient, 'invalidateQueries');
        const update = await renderHook(() => useUpdateVoiceSettings(), { wrapper });
        await act(async () => update.result.current.mutate({ volume: 30 }));
        await waitFor(() => expect(update.result.current.isSuccess).toBe(true));
        expect((await client.getVoiceSettings()).volume).toBe(30);
        expect(queryClient.getQueryData<VoiceSettings>(queryKeys.voiceSettings)?.volume).toBe(30);
        expect(invalidated).toHaveBeenCalledWith({ queryKey: queryKeys.voice });
        queryClient.clear();
    });
});
