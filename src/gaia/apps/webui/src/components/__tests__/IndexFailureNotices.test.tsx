// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Documents a saved answer's turn couldn't index, worded from the catalog under the answer. */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { IndexFailureNotices } from '../ChatNotices';
import { useChatStore } from '../../stores/chatStore';
import { stripIsolates } from '../../i18n/registry';
import { fromApiMessages } from '../../utils/chatStream';

const RAW = 'embedding model failed: status 404';

beforeEach(() => {
    useChatStore.setState({ locale: 'en' });
});

describe('IndexFailureNotices', () => {
    it('gives a known kind its fix and an unnamed failure the PC error as a detail line', () => {
        const { container } = render(
            <IndexFailureNotices
                failures={[
                    { doc: 'scan.pdf', error_kind: 'encrypted', error: 'PDF is encrypted' },
                    { doc: 'notes.md', error_kind: null, error: RAW },
                    { doc: 'big.pdf', error_kind: 'model_server_down' },
                ]}
            />,
        );
        const text = stripIsolates(container.textContent ?? '');
        expect(text).toContain("scan.pdf couldn't be added: GAIA can't read it. The PDF needs a password to open.");
        expect(text).not.toContain('PDF is encrypted');
        expect(text).toContain("notes.md couldn't be added. GAIA tries it again with your next message.");
        expect(screen.getByText(RAW)).toBeTruthy();
        expect(text).toContain("big.pdf couldn't be added: GAIA's model server isn't answering.");
    });

    it('reads the saved field off an API message, and an old message has none', () => {
        const [saved, old] = fromApiMessages([
            { id: 1, role: 'assistant', content: 'ok', index_failures: [{ doc: 'a.pdf', error_kind: 'empty' }] },
            { id: 2, role: 'assistant', content: 'ok\n\nFailed to index old.pdf: boom' },
        ]);
        expect(saved.indexFailures).toEqual([{ doc: 'a.pdf', error_kind: 'empty' }]);
        expect(old.indexFailures).toBeUndefined();
        expect(old.content).toBe('ok\n\nFailed to index old.pdf: boom');
    });
});
