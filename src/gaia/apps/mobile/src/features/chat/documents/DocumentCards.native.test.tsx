// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { DocumentCard } from './DocumentCards';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('a document card, for a screen reader', () => {
    it.each([
        ['writing', 'Writing…'],
        ['ready', 'Document · Open'],
        ['stopped', translator('en')('docPane.card.stopped')],
        ['declined', translator('en')('docPane.card.declined')],
    ] as const)('says the %s state in its label', async (status, word) => {
        await render(
            <ThemeProvider>
                <DocumentCard path="/Users/Shared/GAIA demo/trip-plan.md" status={status} onOpen={() => {}} />
            </ThemeProvider>,
        );
        expect(screen.getByRole('button', { name: `Open trip-plan.md: ${word}` })).toBeTruthy();
    });
});
