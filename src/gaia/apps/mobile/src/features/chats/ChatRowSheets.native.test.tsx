// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatRowSheets } from './ChatRowSheets';
import type { ChatRow } from './chatList';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const FRAME = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describeNative('the chat row menu', () => {
    it("draws the chat's own icon in the Change icon row", async () => {
        const row = { id: 'a', title: 'Trip', icon: 'code', iconHue: 'violet', active: false, unread: false, dot: null, place: 0, private: false, pinned: false, unsent: 0, failed: 0, word: null } as ChatRow;
        await render(
            <SafeAreaProvider initialMetrics={FRAME}>
                <ThemeProvider>
                    <SheetHost>
                        <ChatRowSheets target={{ row, mode: 'menu' }} onTarget={() => {}} onRename={() => {}} onChangeIcon={() => Promise.resolve()} onSetPinned={() => {}} onDelete={() => {}} onCopy={() => {}} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        expect(await screen.findByTestId('row-change-icon-leading', { includeHiddenElements: true })).toBeTruthy();
    });
});
