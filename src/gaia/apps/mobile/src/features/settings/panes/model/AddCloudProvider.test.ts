// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { PROVIDER_PRESETS } from './AddCloudProvider';

const WEBUI_ADD = join(resolve(__dirname, '../../../../../..'), 'webui/src/components/settings/AddCloudProvider.tsx');

describe('provider presets', () => {
    it("are the PC's, by id, name and address", () => {
        const block = /export const PROVIDER_PRESETS = \[([\s\S]*?)\] as const;/.exec(readFileSync(WEBUI_ADD, 'utf-8'));
        if (!block) throw new Error('PROVIDER_PRESETS not found in webui settings/AddCloudProvider.tsx; update this test');
        const theirs = [...block[1]!.matchAll(/\{ id: '([^']+)', name: '([^']+)', baseUrl: '([^']+)' \}/g)].map(([, id, name, baseUrl]) => ({ id, name, baseUrl }));
        expect(theirs.length).toBeGreaterThan(0);
        expect(PROVIDER_PRESETS).toEqual(theirs);
    });
});
