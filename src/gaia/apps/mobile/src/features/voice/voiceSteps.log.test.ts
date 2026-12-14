// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { resetDiagLog, snapshot } from '@/features/diagnostics/diagLog';

import { logVoiceStep } from '../../../modules/gaia-speech';
import { voiceStep } from './voiceSteps';

jest.mock('../../../modules/gaia-speech', () => ({ logVoiceStep: jest.fn() }));

describe('voiceStep', () => {
    it("still sends its line to the phone's log, unchanged, and keeps a copy for Share diagnostics", () => {
        resetDiagLog();
        voiceStep('listen', 'start', { tag: 'en-US', partials: true });
        expect(logVoiceStep).toHaveBeenCalledWith('listen start {"tag":"en-US","partials":true}');
        expect(snapshot()).toEqual([expect.stringMatching(/^GAIA_VOICE_STEP \d+ listen start \{"tag":"en-US","partials":true\}$/)]);
    });
});
