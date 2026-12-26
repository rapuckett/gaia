// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A scheduled run's divider reads as a plain label, not the raw stored marker.

import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MessageBubble } from '../MessageBubble';
import { stripIsolates } from '../../i18n/registry';
import { useChatStore } from '../../stores/chatStore';
import { resetUiLocale, setUiLocale } from '../../test/dates';
import type { Message } from '../../types';

const marker: Message = {
    id: 1,
    session_id: 'sess-1',
    role: 'system',
    content: '[schedule-run] Run #3 · 2026-11-12 09:00 UTC',
    created_at: '2026-11-12T09:00:00.000Z',
    rag_sources: null,
};

afterEach(resetUiLocale);

describe('MessageBubble scheduled-run divider', () => {
    it('shows a plain label in English', () => {
        const { container } = render(<MessageBubble message={marker} />);
        expect(container.textContent).toBe('Scheduled run 3 · 2026-11-12 09:00 UTC');
        expect(container.textContent).not.toContain('[schedule-run]');
    });

    it('ends an answer with the images it left out, in German', () => {
        setUiLocale('de');
        const content = `Two orders came in.\n\n${"Images GAIA didn't read: chart.png. When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in Settings › Models › Reading images."}`;
        const { container } = render(<MessageBubble message={{ ...marker, role: 'assistant', content }} />);
        const said = stripIsolates(container.textContent ?? '');
        expect(said).toContain('Two orders came in.');
        const notice = container.querySelector('.unread-images-notice')!;
        expect(stripIsolates(notice.textContent ?? '')).toContain('Bilder, die GAIA nicht gelesen hat: chart.png. Wenn GAIA von sich aus arbeitet');
        expect(container.querySelector('.md-content')?.textContent).not.toContain('chart.png');
        expect(said).not.toContain("Images GAIA didn't read");
    });

    it.each([
        ['an answer', { role: 'assistant' as const }],
        ['an automation', { automation: { kind: 'summary', name: 'Inbox digest' } as unknown as Message['automation'] }],
    ])('opens the setting from the notice under %s', (_what, over) => {
        useChatStore.setState({ settingsSection: null, settingsJump: null });
        const { container } = render(<MessageBubble message={{ ...marker, ...over, content: 'Two orders came in.\n\nImages GAIA didn\'t read: chart.png. When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in Settings › Models › Reading images.' }} />);
        expect(container.textContent).toContain('Two orders came in.');
        expect(container.textContent!.match(/Images GAIA didn't read/g)).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: 'Open “Reading images” in Settings' }));
        expect(useChatStore.getState().settingsJump).toEqual({ section: 'images', target: '#vision-model' });
    });

    it('shows the label in Arabic', () => {
        setUiLocale('ar');
        const { container } = render(<MessageBubble message={marker} />);
        expect(stripIsolates(container.textContent ?? '')).toContain('التشغيل المجدول 3');
        expect(container.textContent).not.toContain('[schedule-run]');
    });
});
