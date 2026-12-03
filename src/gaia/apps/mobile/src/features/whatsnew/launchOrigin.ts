// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

/** True when a notification tap or a link opened the app this launch; What's new then waits for the next launch. */
export async function launchedFromOutside(): Promise<boolean> {
    if (Platform.OS === 'web') return false;
    // Loaded on use: the dev gallery mounts the sheet without the native notification module.
    const Notifications = await import('expo-notifications');
    if (Notifications.getLastNotificationResponse() !== null) return true;
    const Linking = await import('expo-linking');
    return (await Linking.getInitialURL()) !== null;
}
