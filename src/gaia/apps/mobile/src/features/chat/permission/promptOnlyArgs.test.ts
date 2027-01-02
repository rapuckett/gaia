// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PROMPT_ONLY_ARGS } from './promptOnlyArgs';

const GAIA = resolve(__dirname, '../../../../../..');
const source = (file: string) => readFileSync(join(GAIA, file), 'utf-8');

it('names exactly the keys tool_grants.py calls PROMPT_ONLY_ARGS', () => {
    const list = /^PROMPT_ONLY_ARGS = frozenset\(\s*\{([^}]*)\}/m.exec(source('agents/base/tool_grants.py'));
    const constants = source('agents/base/call_risk.py') + source('agents/base/tool_grants.py');
    const keys = list![1]!
        .replace(/#[^\n]*/g, '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => /^"([^"]+)"$/.exec(name)?.[1]
            ?? new RegExp(`^${name} = "([^"]+)"`, 'm').exec(constants)?.[1]
            ?? `${name} not found`);
    expect(keys.length).toBeGreaterThan(0);
    expect([...PROMPT_ONLY_ARGS].sort()).toEqual(keys.sort());
});
