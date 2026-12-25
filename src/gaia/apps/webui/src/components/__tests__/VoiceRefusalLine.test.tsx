// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from '../../stores/chatStore';
import { VOICE_ERROR_TEXT } from '../../voice/errors';
import { VOICE_ERROR_CODES } from '../../voice/protocol';
import { VoiceRefusalLine } from '../ChatNotices';

beforeEach(() => act(() => useChatStore.setState({ locale: 'en' })));

describe('VoiceRefusalLine', () => {
    it('leads in, then reuses the voice screen reason', () => {
        render(<VoiceRefusalLine code="mic_denied" onAction={() => {}} />);
        const line = screen.getByRole('note');
        expect(line).toHaveTextContent("Voice mode didn't start: Microphone access is off.");
        expect(line).not.toHaveAttribute('role', 'alert');
    });

    it('ends the reason with one full stop, never two', () => {
        const { rerender } = render(<VoiceRefusalLine code="mic_busy" />);
        expect(screen.getByRole('note').textContent).toMatch(/app\.$/);
        expect(screen.getByRole('note').textContent).not.toMatch(/\.\.$/);
        rerender(<VoiceRefusalLine code="mic_missing" />);
        expect(screen.getByRole('note').textContent).toMatch(/found\.$/);
    });

    it('carries the screen action, and only when the refusal has one', () => {
        const act1 = vi.fn();
        const { rerender } = render(<VoiceRefusalLine code="model_missing" onAction={act1} />);
        fireEvent.click(screen.getByRole('button', { name: 'Download' }));
        expect(act1).toHaveBeenCalledTimes(1);
        rerender(<VoiceRefusalLine code="mic_busy" onAction={act1} />);
        expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        rerender(<VoiceRefusalLine code="cloud_model" onAction={act1} />);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it.each(['de', 'es-419', 'pt-BR', 'ar'] as const)('has its own lead-in in %s', (locale) => {
        act(() => useChatStore.setState({ locale }));
        render(<VoiceRefusalLine code="mic_busy" />);
        expect(screen.getByRole('note').textContent).not.toMatch(/^Voice mode didn't start/);
    });

    it('brackets the English once for the whole Arabic line', () => {
        act(() => useChatStore.setState({ locale: 'ar' }));
        render(<VoiceRefusalLine code="mic_busy" />);
        const text = screen.getByRole('note').textContent ?? '';
        expect(text.match(/\(/g)).toHaveLength(1);
        expect(text).toContain("Voice mode didn't start: Your microphone is in use by another app.");
    });

    it('has a reason for every refusal code', () => {
        for (const code of VOICE_ERROR_CODES) expect(VOICE_ERROR_TEXT[code].title).toBeTruthy();
    });
});
