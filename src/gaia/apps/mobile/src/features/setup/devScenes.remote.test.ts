// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { facts } from '@webui/components/setup/detected';
import { initialSelection } from '@webui/components/setup/selection';

import { SETUP_SCENES } from './devScenes';

describe('the remote model server scenes', () => {
    it('lists both GPUs and no NPU in what setup found', () => {
        const { setupPlan, preflight } = SETUP_SCENES['check/found-remote']!.data;
        const f = facts(setupPlan!, preflight && !(preflight instanceof Error) ? preflight : null);
        expect(f.graphics).toContain('AMD Radeon PRO W7900');
        expect(f.graphics).toContain('AMD Radeon PRO W7800');
        expect(f.npu).toBeNull();
    });

    it('leaves an image model already on the server unticked until it is picked', () => {
        const plan = SETUP_SCENES['models/remote']!.data.setupPlan!;
        expect(initialSelection(plan).ticked.has('Flux-2-Klein-4B')).toBe(false);
    });
});
