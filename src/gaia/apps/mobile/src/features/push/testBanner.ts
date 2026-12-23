// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Notifications from 'expo-notifications';

const TEST_FLAG = 'gaiaLocalTest';

/** How a notification shows while GAIA is open: pushes go to Notification Center only (the app's own banners cover a chat in view), the test banner shows as a banner. */
export function presentation(notification: Notifications.Notification): Notifications.NotificationBehavior {
    const test = notification.request.content.data?.[TEST_FLAG] === true;
    return { shouldShowBanner: test, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: !test };
}

/** A local banner now, foreground included, to check that this phone can show GAIA's banners; it says nothing about alerts from the PC. */
export async function showTestBanner(body: string): Promise<void> {
    Notifications.setNotificationHandler({ handleNotification: async (notification) => presentation(notification) });
    await Notifications.scheduleNotificationAsync({ content: { title: 'GAIA', body, data: { [TEST_FLAG]: true } }, trigger: null });
}
