// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { fromApiMessages } from '@webui/utils/chatStream';

import type { StreamEvent } from '@/api/client.types';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { ActivityTimeline } from './ActivityTimeline';
import { savedActivity } from './savedActivity';
import { stepsFromEvents } from './stepsFromEvents';

const t = translator('en');
const STAGES = ['Find the file', 'Read it', 'Summarize'];

const plan = (stage_statuses: string[]) => ({ type: 'plan', steps: STAGES, step_narrations: STAGES, stage_statuses }) as StreamEvent;
const EVENTS: StreamEvent[] = [
    plan(['in_progress', 'pending', 'pending']),
    { type: 'tool_start', tool: 'search_file', detail: 'notes' } as StreamEvent,
    { type: 'tool_result', tool: 'search_file', success: true, summary: 'ok' } as StreamEvent,
    plan(['completed', 'in_progress', 'pending']),
];

function expectOneOfThree() {
    expect(screen.getAllByTestId('plan-checklist')).toHaveLength(1);
    expect(screen.getByText('1 of 3 done')).toBeTruthy();
    expect(screen.getByLabelText('Done: Find the file')).toBeTruthy();
}

describe('the plan checklist on a turn', () => {
    it('ticks the finished stage while the turn runs, live or joined midway', async () => {
        await render(<ActivityTimeline steps={stepsFromEvents(EVENTS, t)} running />, { wrapper: ThemeProvider });
        expectOneOfThree();
        expect(screen.getByLabelText('Running: Read it')).toBeTruthy();
    });

    it('ticks it in a saved chat that was stopped', async () => {
        const [reply] = fromApiMessages([
            {
                id: 1,
                role: 'assistant',
                content: 'Cancelled.',
                agent_steps: [
                    { id: 1, type: 'plan', label: 'Created plan', timestamp: 0, planSteps: STAGES, stageStatuses: ['in_progress', 'pending', 'pending'] },
                    { id: 2, type: 'tool', tool: 'search_file', label: 'Using tool', timestamp: 1, success: true, result: 'ok' },
                    { id: 3, type: 'plan', label: 'Created plan', timestamp: 2, planSteps: STAGES, stageStatuses: ['completed', 'in_progress', 'pending'] },
                ],
            },
        ]);
        const activity = savedActivity(reply!);
        await render(<ActivityTimeline steps={activity.steps} stoppedShort={activity.ended !== undefined} />, { wrapper: ThemeProvider });
        // The finished turn is folded to one line.
        await fireEvent.press(screen.getByRole('button'));
        expectOneOfThree();
        expect(screen.getByLabelText('Stopped: Read it')).toBeTruthy();
    });
});
