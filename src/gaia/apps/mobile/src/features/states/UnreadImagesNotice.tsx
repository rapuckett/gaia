// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { openVisionSettingText } from '@webui/utils/heldImages';

import { openSettings } from '@/features/settings/openSettings';
import { useT } from '@/i18n/useT';
import { Notice } from '@/ui';

/** The images a run GAIA did on its own left out, and the way to the PC's setting where that one decides. */
export function UnreadImagesNotice({ note, setting }: { note: string; setting: boolean }) {
    const t = useT();
    return (
        <Notice
            tone="warning"
            role="note"
            message={note}
            action={setting ? { label: openVisionSettingText(t), onPress: () => openSettings('images', 'vision') } : undefined}
            testID="unread-images"
        />
    );
}
