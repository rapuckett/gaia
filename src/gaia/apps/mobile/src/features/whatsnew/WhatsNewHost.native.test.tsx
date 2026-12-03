// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { tEn } from '@webui/i18n/translator';

import type { WhatsNewStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { WhatsNewHost } from './WhatsNewHost';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const DUE: WhatsNewStatus = {
    due: true,
    version: '0.26.0',
    highlights: { version: '0.26.0', url: 'https://github.com/amd/gaia/releases/tag/v0.26.0', new: ['A new thing'], fixed: ['A fixed thing'], more: 2 },
};

function mount(client: ReturnType<typeof createFakeClient>) {
    return render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <WhatsNewHost />
                </ThemeProvider>
            </GaiaClientProvider>
        </SafeAreaProvider>,
    );
}

const shownTitles = () => Object.values(sheetStore.getState().entries).filter((e) => e.open).map((e) => e.title);

describeNative('WhatsNewHost', () => {
    beforeEach(() => sheetStore.reset());

    it('records the list as shown, then opens it', async () => {
        const client = createFakeClient({ whatsNew: DUE });
        await mount(client);
        await waitFor(() => expect(shownTitles()).toEqual([tEn('whatsNew.title')]));
        expect(client.whatsNewMarks.count).toBe(1);
    });

    it('shows nothing when no list is due, and never marks one shown', async () => {
        const client = createFakeClient({ whatsNew: { due: false, version: '0.26.0', highlights: null } });
        await mount(client);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(shownTitles()).toEqual([]);
        expect(client.whatsNewMarks.count).toBe(0);
    });

    it('stays quiet when the PC says another app already showed it (409)', async () => {
        const client = createFakeClient({ whatsNew: DUE, whatsNewShownError: new GaiaApiError(409, 'settled') });
        await mount(client);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(shownTitles()).toEqual([]);
    });
});
