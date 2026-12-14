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
const TWO = [tool(1), tool(2, { tool: 'web_search' })];

function finishExits() {
    act(() => { vi.advanceTimersByTime(DURATION.fast + EXIT_MARGIN); });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('turn end', () => {
    it('cross-fades the live timeline into its summary, so it never jumps', () => {
        const props = { steps: TWO, isActive: false };
        const { container, rerender } = render(<AgentActivity {...props} running />);
        expect(container.querySelector('.flow-steps.live')).not.toBeNull();
        expect(container.querySelector('.flow-steps-summary')).toBeNull();

        rerender(<AgentActivity {...props} running={false} />);
        // The summary is there at once; the live timeline is still drawn, but hidden from assistive tech.
        expect(container.querySelector('.flow-steps.folded .flow-steps-summary')).not.toBeNull();
        const live = container.querySelector('.flow-steps.live')!;
        expect(live).not.toBeNull();
        expect(live.closest('.presence')).toHaveClass('is-exiting');
        expect(live.closest('[aria-hidden="true"]')).not.toBeNull();

        finishExits();
        expect(container.querySelector('.flow-steps.live')).toBeNull();
        expect(container.querySelector('.flow-steps.folded .flow-steps-summary')).not.toBeNull();
    });

    it('draws a run that was never live plainly, with no wrapper', () => {
        const { container } = render(<AgentActivity steps={TWO} isActive={false} />);
        expect(container.querySelector('.flow-group-swap')).toBeNull();
        expect(container.querySelector('.flow-steps.folded')).not.toBeNull();
    });
});

describe('the live line', () => {
    const line = (text: string) => <span>{text}</span>;

    it('keeps its node and does not re-animate when its text changes', () => {
        const props = { steps: TWO, isActive: false, running: true };
        const { container, rerender } = render(<AgentActivity {...props} liveLine={line('Reading')} />);
        const node = container.querySelector('.flow-live-line')!;
        const wrapper = node.closest('.presence')!;
        const before = wrapper.className;
        expect(wrapper).not.toHaveClass('is-entering');

        rerender(<AgentActivity {...props} liveLine={line('Searching')} />);
        expect(container.querySelector('.flow-live-line')).toBe(node);
        expect(node).toHaveTextContent('Searching');
        expect(node.closest('.presence')).toBe(wrapper);
        expect(wrapper.className).toBe(before);
    });

    it('fades out when it goes away, then is gone', () => {
        const props = { steps: TWO, isActive: false, running: true };
        const { container, rerender } = render(<AgentActivity {...props} liveLine={line('Reading')} />);
        rerender(<AgentActivity {...props} liveLine={false} />);
        const node = container.querySelector('.flow-live-line')!;
        expect(node.closest('.presence')).toHaveClass('is-exiting');
        expect(node.closest('[aria-hidden="true"]')).not.toBeNull();
        finishExits();
        expect(container.querySelector('.flow-live-line')).toBeNull();
    });

    it('fades in when it comes back after a running call ends', () => {
        const props = { steps: [tool(1), tool(2, { tool: 'web_search', active: true })], isActive: true, running: true };
        const { container, rerender } = render(<AgentActivity {...props} liveLine={line('Reading')} />);
        expect(container.querySelector('.flow-live-line')).toBeNull();
        rerender(<AgentActivity {...props} steps={TWO} isActive={false} liveLine={line('Reading')} />);
        expect(container.querySelector('.flow-live-line')!.closest('.presence')).toHaveClass('is-entering');
    });
});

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
