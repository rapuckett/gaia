// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { Message } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { MessageListView } from './MessageList';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const t = translator('en');
const at = '2026-12-11T09:00:00Z';
const row = (id: number, role: Message['role'], content: string): Message => ({ id, session_id: 's', role, content, created_at: at, rag_sources: null });

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('a schedule chat', () => {
    it('shows each run marker as a divider and still hides other system messages', async () => {
        await render(
            <ThemeProvider>
                <MessageListView
                    messages={[
                        row(1, 'system', '[schedule-run] Run #2 · 2026-12-11 09:00 UTC'),
                        row(3, 'system', 'Schedule paused.'),
                    ]}
                />
            </ThemeProvider>,
        );
        const caption = t('msg.scheduledRun', { n: '⁦2⁩', time: '⁦2026-12-11 09:00 UTC⁩' });
        expect(screen.getByText(caption)).toBeTruthy();
        expect(screen.queryByText(/Schedule paused/)).toBeNull();
        expect(screen.queryByText(/\[schedule-run\]/)).toBeNull();
    });
});
