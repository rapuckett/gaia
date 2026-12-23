// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SetupRail } from '../SetupRail';

const steps = [{ id: 'check', label: 'Check', status: 'failed' as const, shown: true }];

describe('SetupRail Logs control', () => {
    it('takes the danger class on a failed step', () => {
        render(<SetupRail steps={steps} helpOpen={false} onHelp={() => undefined} failed />);
        expect(screen.getByRole('button', { name: 'Logs and report' }).classList.contains('is-failed')).toBe(true);
    });

    it('stays plain when nothing failed', () => {
        render(<SetupRail steps={steps} helpOpen={false} onHelp={() => undefined} />);
        expect(screen.getByRole('button', { name: 'Logs and report' }).classList.contains('is-failed')).toBe(false);
    });
});
