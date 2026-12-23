// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Nothing in the activity timeline pops: the live run gives way to its summary, and what is removed fades out. */

import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentActivity } from '../AgentActivity';
import { DURATION, EXIT_MARGIN } from '../motion/spec';
import type { AgentStep } from '../../types';

vi.mock('../../services/api');

const tool = (id: number, over: Partial<AgentStep> = {}): AgentStep => ({
    id, type: 'tool', label: 'Using tool', tool: 'read_file', active: false, success: true, result: 'ok', timestamp: id, ...over,
});

function finishExits() {
    act(() => { vi.advanceTimersByTime(DURATION.fast + EXIT_MARGIN); });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('what is removed fades out', () => {
    it('keeps a collapsed tool detail through its exit', () => {
        const { container } = render(<AgentActivity steps={[tool(1)]} isActive={false} />);
        const header = container.querySelector('.flow-tool-header')!;
        fireEvent.click(header);
        expect(container.querySelector('.flow-tool-detail')).not.toBeNull();
        fireEvent.click(header);
        const detail = container.querySelector('.flow-tool-detail')!;
        expect(detail.closest('.presence')).toHaveClass('is-exiting');
        expect(detail.closest('[aria-hidden="true"]')).not.toBeNull();
        finishExits();
        expect(container.querySelector('.flow-tool-detail')).toBeNull();
    });

    it('fades the stdout block out when a replaced output has none', () => {
        const output = { command: 'ls', stdout: 'a\nb', stderr: '', returnCode: 0 };
        const step = tool(1, { tool: 'run_shell_command', commandOutput: output } as Partial<AgentStep>);
        const { container, rerender } = render(<AgentActivity steps={[step]} isActive={false} />);
        fireEvent.click(container.querySelector('.flow-tool-header')!);
        expect(container.querySelector('.cmd-stdout')).not.toBeNull();

        rerender(<AgentActivity steps={[{ ...step, commandOutput: { ...output, stdout: '' } } as AgentStep]} isActive={false} />);
        expect(container.querySelector('.cmd-stdout')!.closest('.presence')).toHaveClass('is-exiting');
        finishExits();
        expect(container.querySelector('.cmd-stdout')).toBeNull();
    });

    it('fades the vision offer out once the step no longer needs the model', () => {
        const step = tool(1, { tool: 'answer_question_about_image', success: false, needsModel: 'vision' });
        const { container, rerender } = render(<AgentActivity steps={[step]} isActive={false} />);
        expect(container.querySelector('.flow-tool-offer')).not.toBeNull();
        rerender(<AgentActivity steps={[{ ...step, needsModel: undefined }]} isActive={false} />);
        expect(container.querySelector('.flow-tool-offer')!.closest('.presence')).toHaveClass('is-exiting');
        finishExits();
        expect(container.querySelector('.flow-tool-offer')).toBeNull();
    });
});
