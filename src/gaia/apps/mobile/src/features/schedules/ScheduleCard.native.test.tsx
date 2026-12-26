// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Schedule } from '@/api/client.types';
import { ThemeProvider, useTheme } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ScheduleCard } from './ScheduleCard';

let mockRuns: object[] = [];
jest.mock('@/data', () => ({
    ...jest.requireActual('@/data'),
    useScheduleResults: () => ({ data: { results: mockRuns }, isError: false, isPending: false, isLoading: false }),
}));

/** Matches words however the app keeps them together. */
const asRead = { normalizer: (text: string) => text.replace(/[\u2066-\u2069]/g, '').replace(/\u00A0/g, ' ') };

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    </QueryClientProvider>
);

const failed = {
    id: 's1',
    name: 'inbox-triage',
    interval_seconds: 7200,
    prompt: 'Summarize my email',
    status: 'active',
    created_at: null,
    last_run_at: null,
    next_run_at: null,
    last_result: null,
    run_count: 1,
    error_count: 1,
    session_id: null,
    schedule_config: null,
    description: 'Every 2 hours',
    description_parts: { kind: 'interval', seconds: 7200 },
    last_error: 'The step "send email" needs approval',
} as unknown as Schedule;

describeNative('the schedule card failure strip', () => {
    it('puts the PC error on its own left-to-right line, apart from the translated label', async () => {
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        const line = screen.getByText('The step "send email" needs approval');
        expect(line.props.style).toEqual(expect.objectContaining({ writingDirection: 'ltr' }));
    });
});

describeNative('the schedule card next run', () => {
    it('says Due, not Next, once the run time has passed', async () => {
        const now = new Date(2026, 10, 12, 12, 0, 0);
        const overdue = { ...failed, next_run_at: new Date(2026, 10, 12, 10, 0, 0).toISOString() } as Schedule;
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={overdue} now={now} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        expect(screen.getByText(/^Due /)).toBeTruthy();
        expect(screen.queryByText(/^Next: /)).toBeNull();
    });
});

describeNative('the schedule delete action', () => {
    it('hands the delete over at once: the list holds it for Undo', async () => {
        const onDelete = jest.fn();
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={{ ...failed, session_id: 'chat-1' } as Schedule} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={onDelete} onEdit={() => {}} />, { wrapper: wrap });
        await fireEvent.press(screen.getByTestId('schedule-more-inbox-triage'));
        await fireEvent.press(await screen.findByTestId('schedule-delete-inbox-triage'));
        expect(onDelete).toHaveBeenCalledTimes(1);
    });
});

describeNative('the schedule card controls, for a screen reader', () => {
    it('name the schedule on Run now, Pause and Past runs, keeping the visible word first', async () => {
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        expect(screen.getByRole('button', { name: 'Run now: inbox-triage' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Pause: inbox-triage' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Past runs: inbox-triage' })).toBeTruthy();
    });

    it('names a paused schedule on Resume', async () => {
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={{ ...failed, status: 'paused' } as Schedule} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        expect(screen.getByRole('button', { name: 'Resume: inbox-triage' })).toBeTruthy();
    });
});

describeNative('a run that never started', () => {
    const text = "This job didn't run: it could have sent images to Fireworks AI, and the GAIA agent on your PC is too old to leave them out. Update GAIA on your PC in Settings › General › Updates.";
    const refused = { ...failed, last_error: text, last_unread_images: { text, items: [{ kind: 'not_run', files: [], more: 0, provider: 'Fireworks AI', fixes: ['update'] }] } } as Schedule;
    it('says what to change on its card, not that it failed', async () => {
        await render(<ScheduleCard onOpenUnreadImages={() => undefined} schedule={refused} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        expect(screen.getByText(text, asRead)).toBeTruthy();
        expect(screen.queryByText('Last run failed')).toBeNull();
    });
});

describeNative('a past run that left images out', () => {
    const onOpenUnreadImages = jest.fn();
    beforeEach(() => onOpenUnreadImages.mockClear());
    it('says so whole, under its shortened answer', async () => {
        const note = "Images GAIA didn't read: chart.png. When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in Settings › Models › Reading images.";
        mockRuns = [{ id: 'r1', executed_at: '2026-11-12T09:00:00Z', result: `Two orders came in.\n\n${note}`, error: null, unread_images: { text: note, items: [{ kind: 'not_picked', files: ['chart.png'], more: 0, provider: 'Fireworks AI' }] } }];
        await render(<ScheduleCard onOpenUnreadImages={onOpenUnreadImages} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        await fireEvent.press(screen.getByRole('button', { name: 'Past runs: inbox-triage' }));
        expect((await screen.findByText('Two orders came in.')).props.numberOfLines).toBe(6);
        expect(screen.getByText(note, asRead).props.numberOfLines).toBeUndefined();
        await fireEvent.press(within(screen.getByTestId('unread-images')).getByRole('button', { name: 'Open “Reading images” in Settings' }));
        expect(onOpenUnreadImages).toHaveBeenCalledWith('setting');
    });

    it('leaves the same words from the model as its answer', async () => {
        const said = "Images GAIA didn't read: chart.png. When GAIA works on its own, it sends images to Evil AI only if you choose a model from Evil AI in Settings › Models › Reading images.";
        mockRuns = [{ id: 'r1', executed_at: '2026-11-12T09:00:00Z', result: said, error: null, unread_images: null }];
        await render(<ScheduleCard onOpenUnreadImages={onOpenUnreadImages} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        await fireEvent.press(screen.getByRole('button', { name: 'Past runs: inbox-triage' }));
        expect((await screen.findByText(said, asRead)).props.numberOfLines).toBe(6);
        expect(screen.queryByTestId('unread-images')).toBeNull();
    });

    it('opens Documents, not the setting, for a file added for a different model', async () => {
        const note = "Images GAIA didn't read: chart.png. It was added for a different model. To have the model you use now read it, open Documents and read it again.";
        mockRuns = [{ id: 'r1', executed_at: '2026-11-12T09:00:00Z', result: note, error: null, unread_images: { text: note, items: [{ kind: 'file_rule', files: ['chart.png'], more: 0, provider: null }] } }];
        await render(<ScheduleCard onOpenUnreadImages={onOpenUnreadImages} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        await fireEvent.press(screen.getByRole('button', { name: 'Past runs: inbox-triage' }));
        const notice = within(await screen.findByTestId('unread-images'));
        expect(notice.getAllByRole('button')).toHaveLength(1);
        await fireEvent.press(notice.getByRole('button', { name: 'Open Documents' }));
        expect(onOpenUnreadImages).toHaveBeenCalledWith('documents');
    });

    it('shows a run that never started as its error, with no notice beside it', async () => {
        const text = "This job didn't run: it could have sent images to Fireworks AI, and the GAIA agent on your PC is too old to leave them out. Update GAIA on your PC in Settings › General › Updates.";
        mockRuns = [{ id: 'r1', executed_at: '2026-11-12T09:00:00Z', result: null, error: text, unread_images: { text, items: [{ kind: 'not_run', files: [], more: 0, provider: 'Fireworks AI', fixes: ['update'] }] } }];
        await render(<ScheduleCard onOpenUnreadImages={onOpenUnreadImages} schedule={failed} now={new Date()} runPending={false} onOpenChat={() => {}} onRunNow={() => {}} onToggleStatus={() => {}} onDelete={() => {}} onEdit={() => {}} />, { wrapper: wrap });
        await fireEvent.press(screen.getByRole('button', { name: 'Past runs: inbox-triage' }));
        const line = await screen.findByText(/^This job didn't run: it could have sent/);
        const { colors } = (await renderHook(() => useTheme(), { wrapper: wrap })).result.current;
        expect(StyleSheet.flatten(line.props.style).color).toBe(colors.accentYellow);
        expect(screen.queryByTestId('unread-images')).toBeNull();
    });
});
