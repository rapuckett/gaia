// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { voiceStep } from '@/features/voice/voiceSteps';
import { ThemeProvider } from '@/ui';

import { DiagnosticsCard } from './DiagnosticsCard';
import { resetDiagLog } from './diagLog';
import { drawerDiag } from './drawerDiag';
import { diagnosticsFileName, shareDiagnostics } from './shareDiagnostics';

const mockFiles = new Map<string, string>();
const mockShared: string[] = [];
jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache', document: 'file:///documents' },
    File: class {
        uri: string;
        constructor(folder: string, name: string) {
            this.uri = `${folder}/${name}`;
        }
        get exists() {
            return mockFiles.has(this.uri);
        }
        create() {
            mockFiles.set(this.uri, '');
        }
        delete() {
            mockFiles.delete(this.uri);
        }
        async write(text: string) {
            mockFiles.set(this.uri, text);
        }
    },
}));
jest.mock('expo-sharing', () => ({
    isAvailableAsync: jest.fn(async () => true),
    // Read while the sheet is open: the file is deleted once it closes.
    shareAsync: jest.fn(async (uri: string) => {
        mockShared.push(mockFiles.get(uri) ?? '');
    }),
}));
jest.mock('@/features/offline/eval/buildInfo', () => ({
    buildInfo: () => ({ version: '0.28.1', number: '47', commit: null }),
    deviceInfo: () => ({ model: 'iPhone17,2', model_name: 'iPhone 16 Pro Max', os_version: '26.1', device_class: 'iphone16promax', memory_bytes: 8e9 }),
}));

const NOW = new Date('2026-12-13T17:05:12.345Z');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

beforeEach(() => {
    resetDiagLog();
    mockFiles.clear();
    mockShared.length = 0;
    (Sharing.shareAsync as jest.Mock).mockClear();
});

describe('shareDiagnostics', () => {
    it('shares one text file with the header, the menu lines and the voice lines, then deletes it', async () => {
        drawerDiag('drawer-open');
        drawerDiag('scroll', { y: 0, content: 2400, frame: 600 });
        voiceStep('listen', 'start', { partials: true });
        await shareDiagnostics(NOW);

        expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/gaia-diagnostics-20261213-170512.txt', { mimeType: 'text/plain' });
        const [body] = mockShared;
        expect(body.split('\n').slice(0, 7)).toEqual([
            'GAIA diagnostics',
            'App: 0.28.1 (build 47)',
            `OS: ${Platform.OS} 26.1`,
            'Device: iPhone17,2 (iPhone 16 Pro Max)',
            'Time: 2026-12-13T17:05:12.345Z',
            'Saved copy: ok',
            'Lines: the newest 2000, oldest first',
        ]);
        expect(body).toMatch(/^GAIA_DRAWER_SCROLL \d+ drawer-open$/m);
        expect(body).toMatch(/^GAIA_DRAWER_SCROLL \d+ scroll y=0 content=2400 frame=600$/m);
        expect(body).toMatch(/^GAIA_VOICE_STEP \d+ listen start \{"partials":true\}$/m);
        expect(mockFiles.size).toBe(0);
    });

    it('names the file by the time in UTC', () => {
        expect(diagnosticsFileName(NOW)).toBe('gaia-diagnostics-20261213-170512.txt');
    });
});

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    );
}

describeNative('Share diagnostics on Settings > Developer', () => {
    it('opens the share sheet in one tap', async () => {
        drawerDiag('drawer-open');
        await render(<DiagnosticsCard />, { wrapper });
        await fireEvent.press(screen.getByTestId('developer-diagnostics-share'));
        await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
        expect(mockShared[0]).toMatch(/drawer-open/);
        expect(screen.queryByTestId('developer-diagnostics-failed')).toBeNull();
    });

    it("says why when the phone can't share, instead of doing nothing", async () => {
        (Sharing.isAvailableAsync as jest.Mock).mockResolvedValueOnce(false);
        await render(<DiagnosticsCard />, { wrapper });
        await fireEvent.press(screen.getByTestId('developer-diagnostics-share'));
        await waitFor(() => expect(screen.getByTestId('developer-diagnostics-failed')).toHaveTextContent(/Diagnostics couldn't be shared: .*This phone has no share sheet for files\./));
        expect(Sharing.shareAsync).not.toHaveBeenCalled();
    });
});
