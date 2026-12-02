// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { withoutSpokenTags } from './spokenLead';

describe('withoutSpokenTags', () => {
    it('shows the spoken summary as the first paragraph, then the detail, with no tags', () => {
        expect(withoutSpokenTags('<spoken>It is sunny.</spoken>\n\n**High** of 72.')).toBe('It is sunny.\n\n**High** of 72.');
    });

    it('leaves an answer with no spoken block as it is', () => {
        expect(withoutSpokenTags('Plain <b>answer</b>.\n')).toBe('Plain <b>answer</b>.\n');
    });

    it('shows nothing while the opening tag is still arriving, and the words once inside it', () => {
        expect(withoutSpokenTags('<spo')).toBe('');
        expect(withoutSpokenTags('<spoken>It is sun')).toBe('It is sun');
    });

    it('keeps a spoken block with no detail', () => {
        expect(withoutSpokenTags('<spoken>Done.</spoken>')).toBe('Done.');
    });
});
