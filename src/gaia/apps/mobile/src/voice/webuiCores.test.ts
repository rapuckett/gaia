// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterName, FOLLOW_UP_MS } from '@webui/voice/conversationRules.core';
import { VoiceTurnTap } from '@webui/voice/turnTap.core';

describe('voice cores', () => {
    it('import under the phone jest', () => {
        expect(afterName('Hey GAIA, what time is it')).toBe('what time is it');
        expect(FOLLOW_UP_MS).toBe(60_000);
        expect(typeof VoiceTurnTap).toBe('function');
    });
});
