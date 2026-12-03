// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { AgentStep } from '@webui/types';

import { ThemeProvider } from '@/ui';

import { ToolStepRow } from './ToolStepRow';

const step: AgentStep = {
    id: 1, type: 'tool', label: 'Using tool', tool: 'transcribe_media', narration: 'Transcribing a.wav', detail: 'path: a.wav',
    result: 'done', active: false, success: true, timestamp: 1,
};

describe('ToolStepRow detail', () => {
    it('opens to the tool beside a small-caps label, then arguments and result in boxes', async () => {
        await render(<ToolStepRow step={step} now={0} testID="row" />, { wrapper: ThemeProvider });
        expect(screen.queryByText('ARGUMENTS')).toBeNull();
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.getByText('TOOL')).toBeTruthy();
        expect(screen.getByText('transcribe_media')).toBeTruthy();
        const args = screen.getByTestId('step-arguments-box');
        expect(args).toBeTruthy();
        expect(screen.getByText('ARGUMENTS')).toBeTruthy();
        expect(screen.getByText('path: a.wav')).toBeTruthy();
        expect(screen.getByTestId('step-result-box')).toBeTruthy();
        expect(screen.getByText('RESULT')).toBeTruthy();
        expect(screen.getByTestId('step-result').props.children).toBe('done');
    });

    it('labels a failed result ERROR', async () => {
        await render(<ToolStepRow step={{ ...step, success: false, result: 'boom' }} now={0} testID="row" />, { wrapper: ThemeProvider });
        await fireEvent.press(screen.getByTestId('row'));
        expect(screen.getByText('ERROR')).toBeTruthy();
    });
});
