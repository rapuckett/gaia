// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** While the first message sends, the new-chat chips say they are busy (aria-disabled), stay undimmed, and do nothing. */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InternetChip } from '../InternetChip';
import { PrivateChip } from '../PrivateChip';
import { ResearchChip } from '../ResearchChip';
import { TryChips } from '../TryChips';
import { NEW_CHAT_RESEARCH, useChatStore } from '../../stores/chatStore';

beforeEach(() => {
    useChatStore.setState({ draftInternet: false, research: { [NEW_CHAT_RESEARCH]: true } });
});

describe('chips while the first message sends', () => {
    it('Try chips are aria-disabled, not disabled, and pick nothing', () => {
        const onPick = vi.fn();
        render(<TryChips cards={[]} onPick={onPick} disabled />);
        const chip = screen.getByRole('button', { name: /^Recipe:/ });
        expect(chip).toHaveAttribute('aria-disabled', 'true');
        expect(chip).toBeEnabled();
        fireEvent.click(chip);
        expect(onPick).not.toHaveBeenCalled();
    });

    it('Try chips pick again once sending is over', () => {
        const onPick = vi.fn();
        render(<TryChips cards={[]} onPick={onPick} />);
        const chip = screen.getByRole('button', { name: /^Recipe:/ });
        expect(chip).not.toHaveAttribute('aria-disabled');
        fireEvent.click(chip);
        expect(onPick).toHaveBeenCalledTimes(1);
    });

    it('the Private chip stays on and is aria-disabled', () => {
        const onOff = vi.fn();
        render(<PrivateChip on onOff={onOff} disabled />);
        const chip = screen.getByRole('button', { name: /Private/ });
        expect(chip).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(chip);
        expect(onOff).not.toHaveBeenCalled();
    });

    it('the Internet chip does not turn the internet back on', () => {
        render(<InternetChip disabled />);
        const chip = screen.getByRole('button', { name: /./ });
        expect(chip).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(chip);
        expect(useChatStore.getState().draftInternet).toBe(false);
    });

    it('the Research chip does not turn research off', () => {
        render(<ResearchChip sessionId={null} disabled />);
        const chip = screen.getByRole('button', { name: 'Research' });
        expect(chip).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(chip);
        expect(screen.getByRole('button', { name: 'Research' })).toBeInTheDocument();
    });
});
