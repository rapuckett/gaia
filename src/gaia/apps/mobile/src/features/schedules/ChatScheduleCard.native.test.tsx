// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Automation } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { automationRepeatPhrase } from '@webui/utils/automationSchedule.core';

import { ChatScheduleCard } from './ChatScheduleCard';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const item: Automation = { id: 'a1', name: 'water-reminder', kind: 'reminder', heartbeat: false, paused: false, every_seconds: 3600, next_at: 1_900_000_000, last_run_at: 0, runs: 0, prompt: '', say: 'Drink water', check: '', quiet: '', days: '', failures: 0 };

describeNative('a chat-made schedule, for a screen reader', () => {
    it('names the schedule on Pause and Delete', async () => {
        await render(<ChatScheduleCard item={item} now={new Date()} onTogglePaused={() => {}} onDelete={() => {}} />, { wrapper: wrap });
        expect(screen.getByRole('button', { name: 'Pause: water-reminder' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Delete: water-reminder' })).toBeTruthy();
    });

    it('names a paused one on Resume', async () => {
        await render(<ChatScheduleCard item={{ ...item, paused: true }} now={new Date()} onTogglePaused={() => {}} onDelete={() => {}} />, { wrapper: wrap });
        expect(screen.getByRole('button', { name: 'Resume: water-reminder' })).toBeTruthy();
    });
});

describeNative('a chat-made schedule with no next run', () => {
    it('words no time of day for a daily repeat', async () => {
        const unknown = { ...item, every_seconds: 86400, days: 'mon,tue,wed,thu,fri', next_at: 0 };
        await render(<ChatScheduleCard item={unknown} now={new Date()} onTogglePaused={() => {}} onDelete={() => {}} />, { wrapper: wrap });
        expect(screen.getByText(automationRepeatPhrase(unknown, translator('en'))!)).toBeTruthy();
        expect(screen.queryByText(/\d:\d\d/)).toBeNull();
    });
});
