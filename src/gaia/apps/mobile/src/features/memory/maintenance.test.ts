// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaApiError, GaiaMemoryLocalOnlyError } from '@/api/errors';
import { translator } from '@/i18n/useT';

import { failureNotice, MAINTENANCE_ACTIONS } from './maintenance';

describe('maintenance failureNotice', () => {
    const t = translator('en');

    it('puts the PC text on the detail line for every action, not in the sentence', () => {
        for (const action of MAINTENANCE_ACTIONS) {
            const n = failureNotice(action, new GaiaApiError(500, 'Database is locked'), t);
            expect(n.tone).toBe('danger');
            expect(n.detail).toBe('Database is locked');
            expect(n.text).not.toContain('locked');
            expect(n.text).toMatch(/^Couldn't .*\.$/);
        }
    });

    it('reads the same whether the phone or the PC refuses cleanup on a cloud model', () => {
        const sentence = 'Memory cleanup reads your older chats, so it only runs on a model on your PC. Switch to one first.';
        const byPhone = failureNotice('consolidate', new GaiaMemoryLocalOnlyError(), t);
        expect(byPhone).toEqual({ tone: 'danger', text: "Couldn't consolidate sessions.", detail: sentence });
        expect(failureNotice('consolidate', new GaiaApiError(409, sentence), t)).toEqual(byPhone);
    });
});
