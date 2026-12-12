// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import { SheetScrollContext, ThemeProvider } from '@/ui';

import { PanelSection } from './PanelSection';
import { useSessionPanelStore } from './panelStore';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const scrollTo = jest.fn();
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });

function tree() {
    return (
        <ThemeProvider>
            <SheetScrollContext.Provider value={{ scrollTo }}>
                <PanelSection id="context" title="Context" summary={null}>
                    <Text>body</Text>
                </PanelSection>
            </SheetScrollContext.Provider>
        </ThemeProvider>
    );
}

describeNative('PanelSection reveal', () => {
    beforeEach(() => {
        scrollTo.mockClear();
        useSessionPanelStore.setState({ scrollRequest: null });
    });

    it('waits for the section to lay out, scrolls once, and scrolls again on a new reveal', async () => {
        useSessionPanelStore.getState().reveal('context');
        const view = await render(tree());
        const box = await screen.findByTestId('panel-section-context');
        expect(scrollTo).not.toHaveBeenCalled();

        await fireEvent(box, 'layout', layout(120));
        await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));

        await fireEvent(box, 'layout', layout(140));
        await view.rerender(tree());
        expect(scrollTo).toHaveBeenCalledTimes(1);

        await act(async () => useSessionPanelStore.getState().reveal('context'));
        await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
    });

    it('ignores a reveal aimed at another section', async () => {
        await render(tree());
        const box = await screen.findByTestId('panel-section-context');
        await fireEvent(box, 'layout', layout(120));
        await act(async () => useSessionPanelStore.getState().reveal('tools'));
        expect(scrollTo).not.toHaveBeenCalled();
    });
});
