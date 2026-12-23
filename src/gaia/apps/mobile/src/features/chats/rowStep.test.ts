// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@webui/i18n/translator';
import { runStepView } from '@webui/utils/runStep';

const t = translator('en');

describe('what a working chat row says', () => {
    it('says Reading with the file name while the step reads, and Working when the PC has not said', () => {
        expect(runStepView({ kind: 'tool', tool: 'read_file', status: 'Reading Halden.pdf' } as never, t)).toMatchObject({ act: 'read', word: 'Reading', detail: 'Halden.pdf' });
        expect(runStepView(undefined, t).word).toBe('Working');
    });
});
