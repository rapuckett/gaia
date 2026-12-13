// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { keepTogether } from '@webui/i18n/registry';

import { GaiaClientProvider } from '@/data';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { translator } from '@/i18n/useT';
import { IconButton, Row, ThemeProvider } from '@/ui';
import { Copy } from '@/ui/icons';

import { ReadAloudButton, ReadAloudErrorNotice, useReadAloud, type ReadAloudControl } from './ReadAloud';
import { useReadAloudStore } from './readAloudStore';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    </QueryClientProvider>
);

const control = (extra: Partial<ReadAloudControl>): ReadAloudControl => ({ active: false, loading: false, label: 'Read aloud', toggle: () => undefined, ...extra });

describeNative('read aloud polish', () => {
    afterEach(() => useReadAloudStore.setState({ messageId: null, status: null, error: null }));

    it("folds the phone voice's own words under a closed Details with its own left-to-right line", async () => {
        const text = 'AVSpeechSynthesizer stopped: the audio session was interrupted (-11800).';
        useReadAloudStore.setState({ error: { messageId: 'm', kind: 'other', cause: new Error(text) } });
        await render(<ReadAloudErrorNotice messageId="m" />, { wrapper: wrap });
        expect(screen.getByText(t('readAloud.error.other'))).toBeTruthy();
        expect(screen.queryByText(text)).toBeNull();
        await fireEvent.press(screen.getByTestId('read-aloud-details-toggle'));
        expect(screen.getByTestId('read-aloud-details-text')).toHaveTextContent(text, { exact: false });
        expect(screen.getByLabelText(t('mobileApp.readAloud.dismissError'))).toBeTruthy();
    });

    it("says how to add a voice when the phone has none for the language, and never mentions the PC", async () => {
        useReadAloudStore.setState({ error: { messageId: 'm', kind: 'phone', cause: { reason: 'no_offline_voice', language: 'ar-SA' } } });
        await render(<ReadAloudErrorNotice messageId="m" />, { wrapper: wrap });
        const body = Platform.OS === 'android' ? 'mobileApp.voice.noVoice.android' : 'mobileApp.voice.noVoice.ios';
        expect(screen.getByText(t(body, { language: keepTogether('ar-SA') }))).toBeTruthy();
        expect(screen.queryByText(/PC/)).toBeNull();
        expect(screen.getByLabelText(t('mobileApp.readAloud.dismissError'))).toBeTruthy();
    });

    it("the speaker reads on the phone's own voice and never asks the PC to speak", async () => {
        const speech = new FakeSpeech();
        const pc = { speak: jest.fn(), getSpeechModel: jest.fn(), getSpeechSettings: jest.fn().mockResolvedValue({ speed: 100, auto: false, voices: [] }) };
        const Speaker = () => <ReadAloudButton control={useReadAloud('s:1', 'Read me, please.')} testID="speaker" />;
        await render(
            <GaiaClientProvider client={pc as never}>
                <SpeechOverride.Provider value={{ speech, os: 'ios' }}>
                    <Speaker />
                </SpeechOverride.Provider>
            </GaiaClientProvider>,
            { wrapper: wrap },
        );
        await fireEvent.press(screen.getByTestId('speaker'));
        await waitFor(() => expect(speech.spoken.map((s) => s.text)).toEqual(['Read me, please.']));
        expect(pc.speak).not.toHaveBeenCalled();
        expect(pc.getSpeechModel).not.toHaveBeenCalled();
    });

    it('keeps the row still while generating: the ring is an overlay, not a sibling in the row', async () => {
        const row = (c: ReadAloudControl) => (
            <Row testID="row">
                <ReadAloudButton control={c} />
                <IconButton icon={Copy} label="Copy" size="sm" />
            </Row>
        );
        const view = await render(row(control({})), { wrapper: wrap });
        const count = () => screen.getByTestId('row').children.length;
        const idle = count();
        expect(screen.queryByTestId('read-aloud-ring')).toBeNull();
        await act(async () => view.rerender(row(control({ loading: true, active: true, label: 'Stop reading' }))));
        expect(count()).toBe(idle);
        const ring = screen.getByTestId('read-aloud-ring');
        expect(ring.props.pointerEvents).toBe('none');
        expect(screen.getByLabelText('Stop reading')).toBeTruthy();
        expect(ring.parent?.props['aria-busy']).toBe(true);
    });

    it('announces the preparing line once when generation starts', async () => {
        const preparing = translator('en')('readAloud.preparing');
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        const view = await render(<ReadAloudButton control={control({})} />, { wrapper: wrap });
        announce.mockClear();
        const loading = control({ loading: true, active: true, label: 'Stop reading' });
        await act(async () => view.rerender(<ReadAloudButton control={loading} />));
        await act(async () => view.rerender(<ReadAloudButton control={{ ...loading }} />));
        if (Platform.OS === 'ios') expect(announce.mock.calls).toEqual([[preparing]]);
        else {
            expect(announce).not.toHaveBeenCalled();
            expect(screen.getByLabelText(preparing).props.accessibilityLiveRegion).toBe('polite');
        }
        announce.mockRestore();
    });
});
