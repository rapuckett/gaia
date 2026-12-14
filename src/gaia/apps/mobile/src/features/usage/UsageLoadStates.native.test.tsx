// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { UsageReport } from '@/api/client.types';
import { describeLoadStates } from '@/test-support/loadStates';

import { USAGE_SCENES } from './devScenes';
import { UsageScreen } from './UsageScreen';

jest.mock('react-native-svg', () => {
    const shape = ({ children }: { children?: never }) => children ?? null;
    return { __esModule: true, default: shape, Circle: shape, G: shape, Line: shape, Path: shape, Rect: shape };
});

describeLoadStates({
    name: 'UsageScreen',
    screen: () => <UsageScreen onBack={() => undefined} />,
    emptyData: { usage: USAGE_SCENES.empty!.usage as UsageReport },
    emptyText: /No answers in the last/,
});
