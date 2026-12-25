// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A sent message shows an attachment cut in the middle with "…", its extension in view and the whole name in the title (#7713). */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AttachmentLink } from '../AttachmentLink';
import attachmentCss from '../AttachmentLink.css?raw';

const LONG = 'a-very-long-meeting-recording-from-the-planning-session-with-dana-and-the-whole-team.wav';

describe('AttachmentLink', () => {
    it('splits a long file name so its extension stays whole, with the whole name in the title', () => {
        render(<AttachmentLink href="/api/files/uploads/recording.wav">{LONG}</AttachmentLink>);

        const button = screen.getByRole('button', { name: LONG });
        expect(button).toHaveAttribute('title', LONG);
        expect(button.querySelector('.split-name-head')).toHaveAttribute('data-cut', 'name');
        expect(button.querySelector('.split-name-tail')?.textContent?.endsWith('.wav')).toBe(true);
    });

    it('shows a short file name whole', () => {
        render(<AttachmentLink href="/api/files/uploads/notes.txt">notes.txt</AttachmentLink>);

        const button = screen.getByRole('button', { name: 'notes.txt' });
        expect(button).toHaveTextContent('notes.txt');
        expect(button.querySelector('.split-name')).toBeNull();
    });

    it('does not wrap the name mid-word', () => {
        const rule = attachmentCss.match(/\.attachment-link\s*\{([^}]*)\}/)?.[1] ?? '';
        expect(rule).toMatch(/white-space:\s*nowrap/);
        expect(rule).toMatch(/overflow:\s*hidden/);
    });
});
