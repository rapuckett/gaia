// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';

import { ConnectorsScreen } from './ConnectorsScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

describeLoadStates({
    name: 'ConnectorsScreen',
    screen: () => <ConnectorsScreen />,
    emptyData: { connectors: [] },
    emptyText: 'No connectors yet',
});
