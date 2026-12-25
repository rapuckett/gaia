// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { Linking } from 'react-native';

import { whileSystemQuestion } from '@/platform/systemPanels';

/**
 * `denied` can still be asked again (Android after one refusal); `blocked` can't: only Settings turns it on.
 */
export type MicStatus = 'granted' | 'denied' | 'blocked' | 'undetermined';

export interface MicPermission {
    get(): Promise<MicStatus>;
    request(): Promise<MicStatus>;
    openSettings(): Promise<void>;
}

export function micStatusOf(r: { status: string; canAskAgain: boolean; granted: boolean }): MicStatus {
    if (r.granted || r.status === 'granted') return 'granted';
    if (r.status === 'undetermined') return 'undetermined';
    return r.canAskAgain ? 'denied' : 'blocked';
}

// The one place the backing lives: swap these three for the native module's check and request without touching callers.
export const micPermission: MicPermission = {
    get: async () => micStatusOf(await getRecordingPermissionsAsync()),
    request: async () => micStatusOf(await whileSystemQuestion(() => requestRecordingPermissionsAsync())),
    openSettings: () => Linking.openSettings(),
};
