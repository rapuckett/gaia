// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { VoiceSettings, VoiceStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';

import { GaiaClientProvider } from './GaiaClientProvider';
import { queryKeys } from './queries';
import { useDownloadVoiceModel, useUpdateVoiceSettings, useVoiceSettings, useVoiceStatus } from './voice';

const SETTINGS: VoiceSettings = {
    language: null, asr_model: 'Whisper-Base', turn_taking: 'hands_free', silence_ms: 700,
    status_updates: true, captions: true, wake_word: true, volume: 80, chime: true,
};
const STATUS: VoiceStatus = {
    ready: true, language: 'en', asr_model: 'Whisper-Base', tts_model: 'kokoro-v1', speaks: true, models: [],
    turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: true, wake_word: true, volume: 80, chime: true,
};

function setup() {
    const client = createFakeClient({ voiceSettings: SETTINGS, voiceStatus: STATUS });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
        </QueryClientProvider>
    );
    return { client, queryClient, wrapper };
}

describe('voice data', () => {
    it('reads the status for a language and the saved settings', async () => {
        const { client, queryClient, wrapper } = setup();
        const spy = jest.spyOn(client, 'getVoiceStatus');
        const status = await renderHook(() => useVoiceStatus('ar'), { wrapper });
        const settings = await renderHook(() => useVoiceSettings(), { wrapper });
        await waitFor(() => expect(status.result.current.data).toEqual(STATUS));
        await waitFor(() => expect(settings.result.current.data).toEqual(SETTINGS));
        expect(spy).toHaveBeenCalledWith('ar', expect.anything());
        expect(queryClient.getQueryData(queryKeys.voiceStatus('ar'))).toEqual(STATUS);
        queryClient.clear();
    });

    it('a status without its volume fails with the field named, never a default', async () => {
        const { volume: _volume, ...old } = STATUS;
        const client = createFakeClient({ voiceStatus: old as VoiceStatus });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
        const status = await renderHook(() => useVoiceStatus('en'), { wrapper });
        await waitFor(() => expect(status.result.current.isError).toBe(true));
        expect(status.result.current.error).toMatchObject({
            messageKey: 'mobileApp.yourPc.voice.error.settings_invalid.body', params: { fields: 'volume' },
        });
        queryClient.clear();
    });

    it('a settings change saves, then re-reads the status and the settings', async () => {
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

    it('a model download re-reads both, and a refusal leaves them alone', async () => {
        const { client, queryClient, wrapper } = setup();
        const invalidated = jest.spyOn(queryClient, 'invalidateQueries');
        const download = await renderHook(() => useDownloadVoiceModel(), { wrapper });
        await act(async () => download.result.current.mutate('Whisper-Small'));
        await waitFor(() => expect(download.result.current.isSuccess).toBe(true));
        expect(client.voiceDownloads).toEqual(['Whisper-Small']);
        expect(invalidated).toHaveBeenCalledWith({ queryKey: queryKeys.voice });

        invalidated.mockClear();
        client.downloadVoiceModel = async () => {
            throw new Error('PC only');
        };
        await act(async () => download.result.current.mutate('Whisper-Small'));
        await waitFor(() => expect(download.result.current.isError).toBe(true));
        expect(invalidated).not.toHaveBeenCalled();
        queryClient.clear();
    });
});
