// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Notifications from 'expo-notifications';

import { presentation, showTestBanner } from './testBanner';

jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), scheduleNotificationAsync: jest.fn().mockResolvedValue('id') }));

const note = (data?: Record<string, unknown>) => ({ request: { content: { data } } }) as unknown as Notifications.Notification;

describe('the test banner', () => {
    it('is scheduled at once, titled GAIA, and flagged so it shows in the foreground', async () => {
        await showTestBanner('This is a test banner.');
        const call = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls[0][0];
        expect(call.trigger).toBeNull();
        expect(call.content).toMatchObject({ title: 'GAIA', body: 'This is a test banner.' });
        expect(presentation(note(call.content.data)).shouldShowBanner).toBe(true);
    });

    it('shows a test banner from the PC in the foreground too', () => {
        expect(presentation(note({ route: '/', gaiaPcTest: true })).shouldShowBanner).toBe(true);
    });

    it('leaves every other notification out of the foreground banner', () => {
        expect(presentation(note({})).shouldShowBanner).toBe(false);
        expect(presentation(note(undefined)).shouldShowBanner).toBe(false);
    });
});
