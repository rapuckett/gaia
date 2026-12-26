// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { MemoryStats } from '@/api/client.types';
import { ThemeProvider } from '@/ui';

import { FooterStats } from './FooterStats';
import { StatCards } from './StatCards';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

// What gaiacpp sends: the figures it doesn't track are null.
const NULLS: MemoryStats = {
    knowledge: { total: 3, total_retrievals: null, by_category: {}, by_context: {}, sensitive_count: 0, entity_count: null, avg_confidence: null, oldest: null, newest: null },
    conversations: { total_turns: null, total_sessions: null, first_session: null, last_session: null },
    tools: { total_calls: null, unique_tools: null, overall_success_rate: null, total_errors: null },
    temporal: { upcoming_count: null, overdue_count: null },
    db_size_bytes: null,
};

const wrap = (node: React.ReactElement) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{node}</ThemeProvider>
        </SafeAreaProvider>,
    );

describeNative('memory stats with figures gaiacpp does not track', () => {
    it("shows a dash for every figure it doesn't track, never null or 0%", async () => {
        await wrap(
            <>
                <StatCards stats={NULLS} activity={[]} />
                <FooterStats stats={NULLS} />
            </>,
        );
        for (const id of ['retrieved', 'sessions', 'tools', 'success']) expect(screen.getByTestId(`memory-stat-${id}`)).toHaveTextContent(/—/);
        for (const id of ['memory-stat-cards', 'memory-footer-stats']) {
            expect(screen.getByTestId(id)).not.toHaveTextContent(/null|NaN|undefined|0%/);
        }
    });
});

describeNative('memory stat labels at the largest text sizes', () => {
    it('stop at 2x, so a word stays whole in its tile', async () => {
        await wrap(<StatCards stats={NULLS} activity={[]} />);
        for (const label of ['Stored', 'Success rate']) expect(screen.getByText(label).props.maxFontSizeMultiplier).toBe(2);
    });
});
