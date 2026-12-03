// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';

import type { DocumentListResponse } from '@/api/client.types';
import { ThemeProvider } from '@/ui';

import { LibraryDocuments } from './LibraryDocuments';

const doc = (n: number) => ({
    id: `d${n}`, filename: `file${n}.pdf`, filepath: `/x/file${n}.pdf`, file_size: 1, chunk_count: 1, indexed_at: '2026-11-16T09:00:00Z', indexing_status: 'complete',
}) as DocumentListResponse['documents'][number];

function show(documents: DocumentListResponse['documents'], handlers: Partial<{ onAttach: jest.Mock; onChoose: jest.Mock }> = {}) {
    return render(
        <LibraryDocuments documents={documents} attachedIds={[]} onAttach={handlers.onAttach ?? jest.fn()} onRemove={jest.fn()} onChoose={handlers.onChoose ?? jest.fn()} />,
        { wrapper: ThemeProvider },
    );
}

describe('LibraryDocuments', () => {
    it('shows nothing for an empty library', async () => {
        await show([]);
        expect(screen.queryByText(/in your library/)).toBeNull();
    });

    it('offers the whole library: Attach all passes every id, Choose opens the picker', async () => {
        const onAttach = jest.fn();
        const onChoose = jest.fn();
        await show([doc(1), doc(2)], { onAttach, onChoose });
        expect(screen.getByText('2 documents in your library. Attach the ones you want to search here.')).toBeTruthy();
        await fireEvent.press(screen.getByText('Attach all 2'));
        expect(onAttach).toHaveBeenCalledWith(['d1', 'd2']);
        await fireEvent.press(screen.getByText('Choose'));
        expect(onChoose).toHaveBeenCalledTimes(1);
    });

    it('a single document offers Attach it and no Choose', async () => {
        await show([doc(1)]);
        expect(screen.getByText('Attach it')).toBeTruthy();
        expect(screen.queryByText('Choose')).toBeNull();
    });
});
