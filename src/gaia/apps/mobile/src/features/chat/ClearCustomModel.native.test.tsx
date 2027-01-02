// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';

import type { ActiveModel, Message, Settings } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { MessageActionsContext } from './messages/MessageActionsContext';
import { SavedReplyErrors } from './ReplyErrors';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const ID = 'fireworks.glm-5p3-flash';
const failed = (over: Partial<Message> = {}): Message => ({
    id: 7, session_id: 's', role: 'assistant', content: `Error: Model '${ID}' was not found.`, created_at: '2026-11-24T10:00:00Z', rag_sources: null, failed: true, failure: 'model_unavailable', stats: { model: ID } as Message['stats'], ...over,
});
const custom = { provider: 'fireworks', model: ID, is_custom: true, remote: true } as ActiveModel;

async function show({ message = failed(), active = custom, latest = true, busy = false, refusal = undefined as Error | undefined } = {}) {
    const client = createFakeClient();
    let now = active;
    jest.spyOn(client, 'getActiveModel').mockImplementation(async () => now);
    const update = jest.spyOn(client, 'updateSettings').mockImplementation(async () => {
        if (refusal) throw refusal;
        now = { ...now, model: 'picked', is_custom: false };
        return {} as Settings;
    });
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <MessageActionsContext.Provider value={{ send: () => true, retry: jest.fn(), busy }}>
                        <SavedReplyErrors message={message} latest={latest} />
                    </MessageActionsContext.Provider>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    return update;
}

const button = () => screen.queryByText(t('failedTurn.clearCustomModel'));
const press = async () => {
    await fireEvent.press(screen.getByText(t('failedTurn.clearCustomModel')));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
};

describeNative('a reply that failed on a custom model ID', () => {
    it('clears that exact ID and says so', async () => {
        const update = await show();
        await press();
        expect(update.mock.calls.map(([patch]) => patch)).toEqual([{ custom_model: '', expected_custom_model: ID }]);
        expect(screen.getByText(t('failedTurn.customModelCleared'))).toBeTruthy();
        expect(button()).toBeNull();
    });

    it('gives the button 44 pt to tap', async () => {
        await show();
        const target = screen.getByRole('button', { name: t('failedTurn.clearCustomModel') });
        const heights = [target, target.parent, target.parent?.parent].map((node) => (StyleSheet.flatten(node?.props.style) as ViewStyle | undefined)?.minHeight);
        expect(heights).toContain(44);
    });

    it.each([
        ['another model is set', { active: { ...custom, model: 'other' } }],
        ['the model was picked from the list', { active: { ...custom, is_custom: false } }],
        ['the reply is not the newest', { latest: false }],
        ['a reply is running', { busy: true }],
        ['the failure is something else', { message: failed({ failure: undefined, content: 'Error: the context is full' }) }],
    ])('offers nothing when %s', async (_name, options) => {
        await show(options);
        expect(button()).toBeNull();
    });

    const refused = (status: string) => new GaiaApiError(409, status, undefined, undefined, { status });

    it('says nothing was cleared when the ID changed meanwhile', async () => {
        await show({ refusal: refused('custom_model_changed') });
        await press();
        expect(screen.getByText(t('failedTurn.customModelChanged'))).toBeTruthy();
    });

    it('asks for another model first when clearing would keep this one', async () => {
        await show({ refusal: refused('custom_model_needs_pick') });
        await press();
        expect(screen.getByText(t('failedTurn.customModelNeedsPick'))).toBeTruthy();
        expect(button()).toBeTruthy();
    });

    it('sends an older PC\'s refusal to the PC, without asking again', async () => {
        const update = await show({ refusal: new GaiaApiError(403, "A paired device can't change expected_custom_model. Change it on the PC.") });
        await press();
        expect(screen.getByText(t('mobileApp.settings.pcOnly'))).toBeTruthy();
        expect(button()).toBeNull();
        expect(update).toHaveBeenCalledTimes(1);
    });
});
