// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';

import { ThemeProvider } from '@/ui';

import { PolicyDetails } from './NotificationCenterScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const alert = (reason: string) => ({ id: 'n1', type: 'policy_alert', tool: 'delete_file', reason }) as unknown as GaiaNotification;

describeNative('policy alert reason row', () => {
    it('drops the row when the reason is the alert body', async () => {
        await render(<ThemeProvider><PolicyDetails n={alert('Deleting files is restricted.')} body="  Deleting files is restricted. " /></ThemeProvider>);
        expect(screen.queryByText('Reason')).toBeNull();
        expect(screen.queryByText(/Deleting files/)).toBeNull();
    });

    it('labels a different reason "Reason", without a colon', async () => {
        await render(<ThemeProvider><PolicyDetails n={alert('Rule R-12 forbids deletes.')} body="Blocked: delete_file is restricted by policy." /></ThemeProvider>);
        expect(screen.getByText('Reason')).toBeTruthy();
        expect(screen.getByText(/Rule R-12 forbids deletes\./)).toBeTruthy();
    });
});
