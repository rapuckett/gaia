// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Notes on files the documents library kept or refused, said in the reader's language. */

import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryNotices } from '../ChatNotices';
import { useChatStore } from '../../stores/chatStore';
import { stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/translator';
import { LIBRARY_NOTICE_KEYS, LIBRARY_REASON_KEYS, libraryNoticeText } from '../../utils/libraryNotices.core';
import { statusText } from '../../utils/streamSteps.core';
import { fromApiMessages } from '../../utils/chatStream';

const NOT_ADDED = { key: 'library.notAdded', params: { name: 'run.exe', reason: { ref: 'library.reason.unsupportedType', params: { ext: '.exe' } } } };
const COPIED = { key: 'library.copied', params: { name: 'notes.md', path: '/Users/ada/Desktop/notes.md' } };
// A row saved before notices had keys: English from the PC, shown as saved.
const OLD = 'schedule-fall.xlsx was kept in your documents library for this chat.';

beforeEach(() => {
    useChatStore.setState({ locale: 'en' });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('LibraryNotices', () => {
    it('says a keyed notice from the catalog, its reason filled in', () => {
        const { container } = render(<LibraryNotices notices={[NOT_ADDED]} />);
        expect(stripIsolates(container.textContent ?? '')).toBe(
            "run.exe was indexed for this answer, but couldn't be added to your documents, so later chats won't find it: GAIA can't index .exe files.",
        );
    });

    it('shows a notice saved before notices had keys as it was saved', () => {
        const { container } = render(<LibraryNotices notices={[OLD, COPIED]} />);
        const [old, copied] = container.querySelectorAll('.library-notices > div');
        expect(old.textContent).toBe(OLD);
        expect(stripIsolates(copied.textContent ?? '')).toContain('Changes to /Users/ada/Desktop/notes.md won');
    });

    it('keeps names and paths left to right, breaking a path only between folders', () => {
        const { container } = render(<LibraryNotices notices={[COPIED]} />);
        const [name, path] = container.querySelectorAll('bdi[dir="ltr"]');
        expect(name.textContent).toBe('notes.md');
        expect([...path.querySelectorAll('.file-path-part')].map((p) => p.textContent)).toEqual(['/', 'Users/', 'ada/', 'Desktop/', 'notes.md']);
    });

    it('says it in Arabic, with nothing Latin but the name and extension', () => {
        useChatStore.setState({ locale: 'ar' });
        const { container } = render(<LibraryNotices notices={[NOT_ADDED]} />);
        const own = [...(container.querySelector('.library-notices > div')?.childNodes ?? [])]
            .filter((n) => !(n instanceof HTMLElement && n.matches('.i18n-gloss, i18n-label')))
            .map((n) => (n instanceof HTMLElement && n.tagName === 'BDI' ? '' : n.textContent))
            .join('');
        expect(own).toContain('لا يمكن فهرسة ملفات');
        expect(own).not.toMatch(/[A-Za-z]/);
    });

    it('fails loudly on a key or reason this build does not know', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => render(<LibraryNotices notices={[{ key: 'library.madeUp', params: {} }]} />)).toThrow(/Unknown library notice key "library.madeUp"/);
        expect(() => render(<LibraryNotices notices={[{ key: 'library.notAdded', params: { name: 'a', reason: { ref: 'library.reason.madeUp' } } }]} />)).toThrow(/Unknown library notice reason/);
    });

    it('has every key and reason in every language', () => {
        for (const code of ['en', 'de', 'es-419', 'pt-BR', 'ar']) {
            const t = translator(code);
            for (const reason of LIBRARY_REASON_KEYS) {
                for (const key of LIBRARY_NOTICE_KEYS) {
                    const text = libraryNoticeText(t, { key, params: { name: 'a.md', path: '/x/a.md', existing: 'b.md', reason: { ref: reason, params: { ext: '.exe' } } } });
                    expect(text).not.toMatch(/\{\w+\}|library\./);
                }
            }
        }
    });

    it('reads keyed and old notices off an API message', () => {
        const [msg] = fromApiMessages([{ id: 1, role: 'user', content: 'hi', library_notices: [OLD, NOT_ADDED] }] as never);
        expect(msg.libraryNotices).toEqual([OLD, NOT_ADDED]);
    });

    it('says the live warning from its key', () => {
        const text = statusText({ type: 'status', status: 'warning', ...NOT_ADDED } as never, translator('en'));
        expect(stripIsolates(text)).toContain("GAIA can't index .exe files.");
    });

    it('says the agent-indexed copy notice in Arabic from its key, led by the Arabic sentence', () => {
        const text = stripIsolates(statusText({ type: 'status', status: 'warning', ...COPIED } as never, translator('ar')));
        expect(text).toContain('يقع notes.md خارج المجلدات');
        expect(text.startsWith('يقع notes.md')).toBe(true);
    });
});
