// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';

import { MemoryScreen } from './MemoryScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));

describeLoadStates({
    name: 'MemoryScreen',
    screen: () => <MemoryScreen onOpenUnreadImages={() => undefined} onBack={() => undefined} onOpenChat={() => undefined} />,
    emptyText: /./,
});
