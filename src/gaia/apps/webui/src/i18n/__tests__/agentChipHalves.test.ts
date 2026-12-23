// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The composer chip reads "agent · feature level": the two halves must never be the same word. */

import { describe, expect, it } from 'vitest';
import { stripIsolates, translateBare } from '../registry';

const MODES = ['light', 'balanced', 'full'] as const;

describe.each(['en', 'de', 'es-419', 'pt-BR', 'ar'])('the agent and feature level names in %s', (code) => {
    const say = (key: Parameters<typeof translateBare>[1]) => stripIsolates(translateBare(code, key));

    it.each(MODES)('differ for the full-featured agent and the %s level', (mode) => {
        expect(say('setup.agent.gaiapy')).not.toBe(say(`features.mode.${mode}.name`));
    });

    it.each(MODES)('differ for the fast agent and the %s level', (mode) => {
        expect(say('setup.agent.gaiacpp')).not.toBe(say(`features.mode.${mode}.name`));
    });
});
