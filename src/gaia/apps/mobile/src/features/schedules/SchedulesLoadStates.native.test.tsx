// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describeLoadStates } from '@/test-support/loadStates';
import { SheetScope } from '@/ui';

import { SchedulesScreen } from './SchedulesScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useNavigation: () => ({ canGoBack: () => false, goBack: jest.fn(), openDrawer: jest.fn(), toggleDrawer: jest.fn(), getParent: () => undefined }),
}));

describeLoadStates({
    name: 'SchedulesScreen',
    screen: () => <SchedulesScreen onOpenUnreadImages={() => undefined} onOpenChat={() => undefined} onOpenAutomations={() => undefined} />,
    emptyData: { schedules: [] },
    emptyText: 'No scheduled tasks yet',
    wrap: (children) => <SheetScope>{children}</SheetScope>,
});
