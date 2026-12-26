// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';

import { openVisionSettingText } from '@webui/utils/heldImages';

import { openLibrary } from '@/features/nav/libraryEntry';
import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { Button, Notice } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';

/** The images a run GAIA did on its own left out, and the way to what decides: the PC's setting, or the file in Documents. */
export function UnreadImagesNotice({ note, setting, documents }: { note: string; setting: boolean; documents: boolean }) {
    const t = useT();
    const largeText = useLargeText();
    if (!note) return null;
    return (
        <Notice
            tone="warning"
            role="note"
            message={note}
            action={setting ? { label: openVisionSettingText(t), onPress: () => openSettings('images', 'vision') } : undefined}
            testID="unread-images"
        >
            {documents ? <Button variant="secondary" label={t('unreadImages.openDocuments')} onPress={() => openLibrary(router)} full={largeText} shrink={false} /> : null}
        </Notice>
    );
}
