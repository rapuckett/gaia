// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import type { LoadGate } from '@/data/loadGate';
import { createFakeClient } from '@/api/fake';
import { ThemeProvider } from '@/ui';

import { LoadGateView } from './LoadGateView';

const suite = Platform.OS === 'web' ? describe.skip : describe;
const frame = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

function view(error: unknown) {
    const gate: LoadGate = { phase: 'failed', error, retry: jest.fn() };
    return render(
        <GaiaClientProvider client={createFakeClient({})}>
            <SafeAreaProvider initialMetrics={frame}>
                <ThemeProvider>
                    <LoadGateView gate={gate} skeleton={null} />
                </ThemeProvider>
            </SafeAreaProvider>
        </GaiaClientProvider>,
    );
}

suite('LoadGateView failed screen', () => {
    it('splits an unreachable PC into a short title and a body line', async () => {
        await view(new GaiaNetworkError('http://pc', new Error('timed out')));
        expect(await screen.findByText("Can't reach GAIA on your PC")).toBeTruthy();
        expect(screen.getByText("Check that it's on and reachable from this phone.")).toBeTruthy();
    });

    it("keeps a PC's own failure sentence as the title", async () => {
        await view(new GaiaApiError(500, 'the PC failed'));
        expect(await screen.findByText('Try again')).toBeTruthy();
        expect(screen.queryByText("Check that it's on and reachable from this phone.")).toBeNull();
    });
});
