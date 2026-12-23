// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ThemeProvider } from '@/ui';

import type { RailStep } from './flow';
import { SetupRail } from './SetupRail';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const wrap = ({ children }: { children: React.ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

const steps: RailStep[] = [
    { id: 'plan', status: 'done', shown: false, reachable: true },
    { id: 'check', status: 'failed', shown: false, reachable: true },
    { id: 'download', status: 'current', shown: true, reachable: true },
    { id: 'test', status: 'pending', shown: false, reachable: false },
    { id: 'ready', status: 'pending', shown: false, reachable: false },
] as RailStep[];

describeNative('SetupRail', () => {
    it('draws a ring for done and failed, and says each step\'s state', async () => {
        await render(<SetupRail steps={steps} onOpen={() => undefined} />, { wrapper: wrap });
        expect(screen.getByTestId('status-ring-ready')).toBeTruthy();
        expect(screen.getByTestId('status-ring-failed')).toBeTruthy();
        expect(screen.getAllByLabelText(/: Done$/)).toHaveLength(1);
        expect(screen.getAllByLabelText(/: Failed$/)).toHaveLength(1);
        expect(screen.getAllByLabelText(/: Current$/)).toHaveLength(1);
        expect(screen.getAllByLabelText(/: Not started$/)).toHaveLength(2);
    });
});
