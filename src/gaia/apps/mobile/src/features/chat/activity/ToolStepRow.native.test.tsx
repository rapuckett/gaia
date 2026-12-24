// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { ToolStepRow } from './ToolStepRow';

const step: AgentStep = {
    id: 1, type: 'tool', label: 'Using tool', tool: 'transcribe_media', narration: 'Transcribing a.wav', detail: 'path: a.wav',
    result: 'done', active: false, success: true, timestamp: 1,
};

const flat = (style: unknown): Record<string, number> => Object.assign({}, ...[style].flat(9).filter(Boolean));

const borders = (node: { props: { style?: unknown }; children: unknown[] }): number =>
    (flat(node.props.style).borderWidth > 0 ? 1 : 0) +
    node.children.reduce<number>((n, c) => n + (typeof c === 'object' && c ? borders(c as never) : 0), 0);

describe('ToolStepRow detail', () => {
    it('opens to what was asked and the result, with the tool and arguments under Details', async () => {
        await render(<ToolStepRow step={step} now={0} testID="row" />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.getByTestId('step-input').props.children).toBe('a.wav');
        expect(screen.getByTestId('step-result-box')).toBeTruthy();
        expect(screen.getByTestId('step-result').props.children).toBe('done');
        expect(screen.queryByText('RESULT')).toBeNull();
        expect(screen.queryByText('ARGUMENTS')).toBeNull();
        expect(screen.queryByText('transcribe_media')).toBeNull();
        await fireEvent.press(screen.getByText(translator('en')('activity.details')));
        expect(screen.getByText('TOOL')).toBeTruthy();
        expect(screen.getByText('transcribe_media')).toBeTruthy();
    });

    it('puts no label over a failed result', async () => {
        await render(<ToolStepRow step={{ ...step, success: false, result: 'boom' }} now={0} testID="row" />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.queryByText('ERROR')).toBeNull();
        expect(screen.getByTestId('step-result').props.children).toBe('boom');
    });

    it('says how a command ended under Details', async () => {
        const run = { ...step, tool: 'run_shell_command', detail: 'command: false', commandOutput: { command: 'false', stdout: '', stderr: '', returnCode: 2, truncated: false } } as AgentStep;
        await render(<ToolStepRow step={run} now={0} testID="row" />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.queryByTestId('step-exit')).toBeNull();
        await fireEvent.press(screen.getByText(translator('en')('activity.details')));
        expect(screen.getByTestId('step-exit')).toBeTruthy();
    });

    it('keeps the result in one bordered box, height-limited and scrollable', async () => {
        await render(<ToolStepRow step={{ ...step, result: 'x\n'.repeat(500) }} now={0} testID="row" />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByTestId('row'));
        const box = screen.getByTestId('step-result-box');
        expect(borders(box)).toBe(1);
        const scroll = screen.getByTestId('step-result-scroll');
        expect(flat(scroll.props.style).maxHeight).toBe(240);
        expect(flat(scroll.props.style).borderWidth).toBeUndefined();
    });
});

describe('ToolStepRow failure reason', () => {
    const failed = { ...step, success: false, result: 'Permission denied' };

    it('shows the reason on the collapsed row, and once more in the result box when open', async () => {
        await render(<ToolStepRow step={failed} now={0} testID="row" />, { wrapper: ThemeProvider });
        expect(screen.getAllByText('Permission denied')).toHaveLength(1);
        expect(screen.getByTestId('row').props.accessibilityLabel).toContain('Permission denied');
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.getAllByText('Permission denied')).toHaveLength(2);
    });

    it('shows no failure line on a declined or not-run step', async () => {
        await render(<ToolStepRow step={{ ...failed, declined: true }} now={0} testID="row" />, { wrapper: ThemeProvider });
        expect(screen.queryByText('Permission denied')).toBeNull();
    });

    it('a declined step opens to no denial text, and is not labelled failed', async () => {
        await render(<ToolStepRow step={{ ...failed, declined: true, result: 'denied: declined by the user' }} now={0} testID="row" />, { wrapper: ThemeProvider });
        expect(screen.getByTestId('row').props.accessibilityLabel ?? '').not.toMatch(/failed/i);
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.queryByText('denied: declined by the user')).toBeNull();
    });
});
