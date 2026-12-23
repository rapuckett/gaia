// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as Notifications from 'expo-notifications';

const TEST_FLAG = 'gaiaLocalTest';
/** Set by the iOS notification extension on a test banner this phone asked its PC for. */
const PC_TEST_FLAG = 'gaiaPcTest';

/** How a notification shows while GAIA is open: pushes go to Notification Center only (the app's own banners cover a chat in view), test banners show as banners. */
export function presentation(notification: Notifications.Notification): Notifications.NotificationBehavior {
    const data = notification.request.content.data;
    const test = data?.[TEST_FLAG] === true || data?.[PC_TEST_FLAG] === true;
    return { shouldShowBanner: test, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: !test };
}

/** A local banner now, foreground included, to check that this phone can show GAIA's banners; it says nothing about alerts from the PC. */
export async function showTestBanner(body: string): Promise<void> {
    Notifications.setNotificationHandler({ handleNotification: async (notification) => presentation(notification) });
    await Notifications.scheduleNotificationAsync({ content: { title: 'GAIA', body, data: { [TEST_FLAG]: true } }, trigger: null });
}
