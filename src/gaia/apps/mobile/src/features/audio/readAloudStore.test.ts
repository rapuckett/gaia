// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaApiError, GaiaConfigError } from '@/api/errors';
import { shouldRetryQuery } from '@/data/queryRetry';
import { FakeSpeech } from '@/features/voice/fakeSpeech';

import { useReadAloudStore, type ReadAloudVoice } from './readAloudStore';

const VOICE: ReadAloudVoice = { language: null, appLocale: 'en', voiceId: 'fake.en-US.ava', rate: 1.25 };
const ticks = async (n = 4) => {
    for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('reading a reply aloud on the phone', () => {
    afterEach(() => useReadAloudStore.setState({ messageId: null, status: null, error: null }));

    it("speaks each piece with the phone's own voice, then ends", async () => {
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        const reading = useReadAloudStore.getState().read(speech, 's:1', 'First part.\n\nSecond part.', VOICE);
        expect(useReadAloudStore.getState()).toMatchObject({ messageId: 's:1', status: 'loading' });
        await reading;
        await ticks();
        expect(speech.spoken.length).toBeGreaterThan(0);
        // Read by hand: playback, which plays on silent.
        for (const piece of speech.spoken) expect(piece).toMatchObject({ tag: 'en-US', voiceId: 'fake.en-US.ava', rate: 1.25, ambient: false });
        expect(speech.spoken.map((p) => p.text).join(' ')).toMatch(/First part\.[\s\S]*Second part\./);
        expect(useReadAloudStore.getState().status).toBe('playing');
        speech.finishSpeaking(true);
        expect(useReadAloudStore.getState()).toMatchObject({ messageId: null, status: null, error: null });
    });

    it('Stop stops the phone voice at once', async () => {
        const speech = new FakeSpeech();
        speech.holdSpeech = true;
        await useReadAloudStore.getState().read(speech, 's:1', 'One.\n\nTwo.', VOICE);
        useReadAloudStore.getState().stop();
        expect(speech.stopSpeakingCalls).toBeGreaterThan(0);
        expect(useReadAloudStore.getState()).toMatchObject({ messageId: null, status: null });
    });

    it('a language with no offline voice says so instead of reading', async () => {
        const speech = new FakeSpeech();
        speech.speech['ar-SA'] = { ok: false, reason: 'no_offline_voice', language: 'ar-SA' };
        await useReadAloudStore.getState().read(speech, 's:1', 'مرحبا', { ...VOICE, language: 'ar-SA', voiceId: null });
        expect(useReadAloudStore.getState().error).toEqual({ messageId: 's:1', kind: 'phone', cause: { reason: 'no_offline_voice', language: 'ar-SA' } });
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });

    it('only code has nothing to read', async () => {
        const speech = new FakeSpeech();
        await useReadAloudStore.getState().read(speech, 's:1', '```\nls -la\n```', VOICE);
        expect(useReadAloudStore.getState().error).toMatchObject({ kind: 'nothing' });
        expect(speech.spoken).toEqual([]);
    });
});

describe('shouldRetryQuery', () => {
    it('shows a refusal at once and retries a server failure twice', () => {
        expect(shouldRetryQuery(0, new GaiaApiError(404, 'Not Found'))).toBe(false);
        expect(shouldRetryQuery(0, new GaiaApiError(403, 'no'))).toBe(false);
        expect(shouldRetryQuery(0, new GaiaConfigError('mobileApp.error.noConnection'))).toBe(false);
        expect(shouldRetryQuery(1, new GaiaApiError(503, 'down'))).toBe(true);
        expect(shouldRetryQuery(2, new GaiaApiError(503, 'down'))).toBe(false);
    });
});
