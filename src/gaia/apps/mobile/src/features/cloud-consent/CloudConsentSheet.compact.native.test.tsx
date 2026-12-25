// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { MODEL_SCENES } from '@/features/model/devScenes';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';
import { ThemeProvider } from '@/ui';

import { ConsentSheet } from './CloudConsentHost';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HIDDEN = { includeHiddenElements: true };
const window = Dimensions.get('window');
const device = Dimensions.get('screen');

const get = (id: string) => screen.getByTestId(id, HIDDEN);
const layout = (id: string, height: number) => fireEvent(get(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });

describeNative('a consent sheet on a small phone with large text', () => {
    beforeEach(async () => {
        await act(async () => Dimensions.set({ window: { ...window, width: 320, height: 568 }, screen: { ...device, width: 320, height: 568 } }));
    });
    afterEach(async () => {
        await act(async () => sheetStore.reset());
        await act(async () => Dimensions.set({ window, screen: device }));
    });

    it.each(['consent-images', 'consent-images-unknown-files'] as const)('%s puts Continue after the whole explanation', async (scene) => {
        const ask = MODEL_SCENES[scene].consent!;
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <ConsentSheet ask={ask} onAnswer={() => undefined} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        await layout('sheet-title-box', 210);
        await layout('sheet-footer', 185);
        await layout('sheet-content', 700);
        const scroller = within(get('sheet-scroll'));
        expect(scroller.getByTestId('cloud-consent-continue', HIDDEN)).toBeTruthy();
        expect(scroller.getByTestId('cloud-consent-cancel', HIDDEN)).toBeTruthy();
        const drawn = JSON.stringify(screen.toJSON());
        expect(drawn.indexOf('cloud-consent-chat')).toBeGreaterThan(-1);
        expect(drawn.indexOf('cloud-consent-chat')).toBeLessThan(drawn.indexOf('cloud-consent-continue'));
    });
});
