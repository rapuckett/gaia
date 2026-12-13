// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import SchedulesGalleryRoute from '@/app/dev/schedules';

import { SCHEDULE_SCENES } from './devScenes';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

let mockState: string | undefined;
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
    useNavigation: () => ({ canGoBack: () => false, goBack: jest.fn(), openDrawer: jest.fn(), toggleDrawer: jest.fn(), getParent: () => undefined }),
}));
// The real provider waits on font files the test environment doesn't have; SheetScope hosts the New schedule sheet.
jest.mock('@/ui', () => {
    const actual = jest.requireActual('@/ui');
    const { SafeAreaProvider } = jest.requireActual('react-native-safe-area-context');
    const { createElement } = jest.requireActual('react');
    return {
        ...actual,
        UIProvider: ({ children }: { children: unknown }) =>
            createElement(SafeAreaProvider, { initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } } }, createElement(actual.ThemeProvider, null, createElement(actual.SheetScope, null, children))),
    };
});
jest.mock('@/features/dev/devGallery', () => ({ devGalleryEnabled: () => true }));

// react-native-web’s DOM can't be mounted by the component test renderer.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// An open sheet hides the screen behind it from accessibility queries.
const hidden = { includeHiddenElements: true };

describeNative('schedules gallery route', () => {
    it.each(Object.keys(SCHEDULE_SCENES))('renders %s', async (name) => {
        mockState = name;
        await render(<SchedulesGalleryRoute />);
        expect(await screen.findByText('Scheduled', hidden)).toBeTruthy();
    });

    it('delete-undo hides the deleted schedule and offers Undo', async () => {
        mockState = 'delete-undo';
        await render(<SchedulesGalleryRoute />);
        expect(await screen.findByText('Deleted "daily-summary".')).toBeTruthy();
        expect(screen.getByText('Undo')).toBeTruthy();
    });

    it('new-valid previews the weekday schedule it was typed as, not every hour', async () => {
        mockState = 'new-valid';
        await render(<SchedulesGalleryRoute />);
        await waitFor(() => expect(screen.getAllByText(/Weekdays/, hidden).length).toBeGreaterThan(1));
        // The one 'Every hour' left is the preset chip, not the preview.
        expect(screen.queryAllByText('Every hour', hidden)).toHaveLength(1);
    });

    it('names the scenes when the state is unknown', async () => {
        mockState = 'nope';
        await render(<SchedulesGalleryRoute />);
        expect(screen.getByText('No schedules scene "nope"')).toBeTruthy();
    });
});
