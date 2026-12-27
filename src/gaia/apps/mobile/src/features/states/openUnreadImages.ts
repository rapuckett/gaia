// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { openLibrary } from '@/features/nav/libraryEntry';
import { openSettings } from '@/features/settings/openSettings';

import type { UnreadImagesPlace } from './UnreadImagesNotice';

/** Opens what decides about images a run left out: the PC's image setting, or the file in Documents. */
export function openUnreadImages(place: UnreadImagesPlace): void {
    if (place === 'setting') openSettings('images', 'vision');
    else openLibrary(router);
}
