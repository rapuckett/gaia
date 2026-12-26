// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { openVisionSettingText } from '@webui/utils/heldImages';

import { useT } from '@/i18n/useT';
import { Button, Notice } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';

export type UnreadImagesPlace = 'setting' | 'documents';

/** The images a run GAIA did on its own left out, and the way to what decides: the PC's setting, or the file in Documents. */
export function UnreadImagesNotice({ note, setting, documents, onOpen }: { note: string; setting: boolean; documents: boolean; onOpen: (place: UnreadImagesPlace) => void }) {
    const t = useT();
    const largeText = useLargeText();
    if (!note) return null;
    return (
        <Notice
            tone="warning"
            role="note"
            message={note}
            action={setting ? { label: openVisionSettingText(t), onPress: () => onOpen('setting') } : undefined}
            testID="unread-images"
        >
            {documents ? <Button variant="secondary" label={t('unreadImages.openDocuments')} onPress={() => onOpen('documents')} full={largeText} shrink={false} /> : null}
        </Notice>
    );
}
