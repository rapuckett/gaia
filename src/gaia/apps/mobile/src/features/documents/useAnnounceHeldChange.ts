// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { heldImagesOf, heldImagesText } from '@webui/utils/heldImages';

import type { DocumentListResponse } from '@/api/client.types';
import { useT } from '@/i18n/useT';

/** Reads a row's new sentence aloud when who reads its images changed. One reader serves every row, so it is said once. */
export function useAnnounceHeldChange(documents: DocumentListResponse['documents']) {
    const t = useT();
    const shown = useRef<ReadonlyMap<string, string>>(new Map());
    useEffect(() => {
        const now = new Map(documents.flatMap((doc) => {
            const held = heldImagesOf(doc);
            return held ? [[doc.id, heldImagesText(held, t)] as const] : [];
        }));
        const changed = [...now].find(([id, text]) => (shown.current.get(id) ?? text) !== text);
        shown.current = now;
        if (changed && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibilityWithOptions(changed[1], { queue: true });
    }, [documents, t]);
}
