// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ActiveModel, ProviderModel } from '@/api/client.types';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ModelInUse } from './ModelInUse';

jest.mock('@/features/composer/RunModeChip', () => ({ useRunModeSheet: () => ({ setOpen: jest.fn(), sheet: null }) }));
jest.mock('@/features/states/useNeedsPc', () => ({ useNeedsPc: () => undefined }));
jest.mock('./ContextCap', () => ({ ContextCap: () => null }));
jest.mock('./ContextSize', () => ({ ContextSize: () => null }));
jest.mock('./ThinkingLevel', () => ({ ThinkingLevel: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const model = (id: string, extra: Partial<ProviderModel> = {}): ProviderModel => ({
    id,
    display_name: id,
    context_length: null,
    downloaded: true,
    labels: [],
    rank: null,
    note: null,
    evidence: null,
    available: true,
    ...extra,
});
const active: ActiveModel = { provider: 'fireworks', model: 'now', display_name: 'now', label: null, remote: true, inference_remote: true, is_default: false, downloaded: true };

function Held({ onSwitch }: { onSwitch: (id: string) => void }) {
    const [asked, setAsked] = useState<string | null>(null);
    return <ModelInUse active={active} readFailed={false} row={null} waitingServer={false} providerLabel="Fireworks AI" choices={[model('now'), model('fine'), model('old', { provider_missing: true })]} busy={false} asked={asked} onAsk={setAsked} onSwitch={onSwitch} />;
}

const mount = (onSwitch: jest.Mock) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <Held onSwitch={onSwitch} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );

const choose = async (id: string) => {
    await fireEvent.press(screen.getByTestId('model-switch'));
    await fireEvent.press(await screen.findByTestId(`model-switch-option-${id}`, {}, { timeout: 5000 }));
};

describeNative('Switch model in Settings', () => {
    it('says a model is no longer offered and switches only on the button', async () => {
        const onSwitch = jest.fn();
        await mount(onSwitch);
        await choose('old');
        // The choice sheet hides the page until it has closed.
        expect(await screen.findByText(/^Fireworks AI doesn't offer .*old.* any more/, {}, { timeout: 5000 })).toBeTruthy();
        expect(onSwitch).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByRole('button', { name: /^Use .*old/ }));
        expect(onSwitch).toHaveBeenCalledWith('old');
    });

    it('takes the message away when another model is chosen', async () => {
        const onSwitch = jest.fn();
        await mount(onSwitch);
        await choose('old');
        await choose('fine');
        expect(screen.queryByText(/doesn't offer/)).toBeNull();
        expect(onSwitch.mock.calls).toEqual([['fine']]);
    });
});
