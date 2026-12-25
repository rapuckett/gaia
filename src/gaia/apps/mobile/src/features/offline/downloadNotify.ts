// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { NotificationPermissionsStatus } from 'expo-notifications';

import { isolate } from '@webui/i18n/registry';

import type { Translate } from '@/i18n/useT';
import { whileSystemQuestion } from '@/platform/systemPanels';

import type { OfflineDownloadNotice } from '../../../optional-modules/gaia-offline-engine';
import { OFFLINE_MODELS, type OfflineModelKey } from './modelFiles';

/** Whether the phone lets GAIA say when a download ends: allowed, turned off, or the question itself failed. */
export type NotifyAnswer = { state: 'granted' } | { state: 'off' } | { state: 'unavailable'; reason: string };

export interface OfflineNotifier {
    /** What the phone allows now, without asking; null when it has never been asked. */
    read(): Promise<NotifyAnswer | null>;
    /** Asks once when the phone never has, then says what it allows. Never rejects: a failure is `unavailable`. */
    ask(): Promise<NotifyAnswer>;
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message ? error.message : String(error);
}

type NotificationsModule = typeof import('expo-notifications');

/** Allowed (provisional counts), refused, or null while iOS would still ask. */
function answerOf(status: NotificationPermissionsStatus, Notifications: NotificationsModule): NotifyAnswer | null {
    if (status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return { state: 'granted' };
    return status.status === Notifications.PermissionStatus.UNDETERMINED ? null : { state: 'off' };
}

/** expo-notifications, loaded on use as launchOrigin.ts does: the dev gallery and Jest have no native notification module. */
export const expoNotifier: OfflineNotifier = {
    read: async () => {
        try {
            const Notifications = await import('expo-notifications');
            return answerOf(await Notifications.getPermissionsAsync(), Notifications);
        } catch (error) {
            console.error('Could not read whether GAIA may send notifications', error);
            return { state: 'unavailable', reason: messageOf(error) };
        }
    },
    ask: async () => {
        try {
            const Notifications = await import('expo-notifications');
            const now = answerOf(await Notifications.getPermissionsAsync(), Notifications);
            if (now) return now;
            // The same options push asks for: iOS asks only once, so a narrower first ask would cost push its badge.
            const answer = await whileSystemQuestion(() => Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } }));
            return answerOf(answer, Notifications) ?? { state: 'off' };
        } catch (error) {
            console.error('Could not ask to send a notification when the offline model download ends', error);
            return { state: 'unavailable', reason: messageOf(error) };
        }
    },
};

/** The notification's words for one model's download, in the app's language. */
export function downloadNotice(t: Translate, key: OfflineModelKey): OfflineDownloadNotice {
    const model = isolate(OFFLINE_MODELS[key].name, 'ltr');
    return {
        readyTitle: t('mobileApp.offline.notify.readyTitle'),
        readyBody: t('mobileApp.offline.notify.readyBody', { model }),
        failedTitle: t('mobileApp.offline.notify.failedTitle'),
        failedBody: t('mobileApp.offline.notify.failedBody', { model }),
    };
}
