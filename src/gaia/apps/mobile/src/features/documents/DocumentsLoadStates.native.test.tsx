// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';

import { DocumentsScreen } from './DocumentsScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/platform/pickers', () => ({ pickDocuments: jest.fn(), pickPhotos: jest.fn() }));

describeLoadStates({
    name: 'DocumentsScreen',
    screen: () => <DocumentsScreen chatId={undefined} onBrowseFiles={() => undefined} onPreview={() => undefined} />,
    emptyData: { documents: { documents: [], total: 0, total_chunks: 0, total_size_bytes: 0 } },
    emptyText: /No documents yet/,
});
