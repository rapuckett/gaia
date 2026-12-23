// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SetupRunStatus } from '@webui/types';

import { ThemeProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { SetupLogsEntry } from './SetupLogs';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const run = { logs: { download: ['one line'] } } as unknown as SetupRunStatus;

const look = (node: { props: { style?: unknown } }) => JSON.stringify(node.props.style ?? null);

describeNative('SetupLogsEntry', () => {
    beforeEach(() => sheetStore.reset());

    it('is a button that opens the sheet, and nothing opens it by itself', async () => {
        await render(<SetupLogsEntry run={run} />, { wrapper: wrap });
        expect(sheetStore.getState().active).toBeUndefined();
        fireEvent.press(screen.getByRole('button', { name: 'Logs and report' }));
        const { active, entries } = sheetStore.getState();
        expect(entries[active!]).toMatchObject({ open: true, title: 'Logs and report' });
    });

    it('takes the danger tone on a failure and still does not open itself', async () => {
        const calm = await render(<SetupLogsEntry run={run} />, { wrapper: wrap });
        const before = look(screen.getByTestId('setup-logs-entry'));
        await calm.unmount();
        await render(<SetupLogsEntry run={run} failed />, { wrapper: wrap });
        expect(look(screen.getByTestId('setup-logs-entry'))).not.toBe(before);
        expect(sheetStore.getState().active).toBeUndefined();
        expect(sheetStore.getState().queue).toEqual([]);
    });
});
