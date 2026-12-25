// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { Notice, Presence } from '@/ui';

import { useConfirmSheet } from '../setup/sheets/ConfirmSheet';
import { size } from './downloadText';
import { OFFLINE_MODELS } from './modelFiles';
import { useOfflineStore, withdrawnSmallDownload } from './offlineStore';

/**
 * Says why a Small model already on this phone is no longer offered, and that its download is kept unused. `manage` offers
 * Delete (Settings and the offline screen); elsewhere, such as the Runs on sheet, it says where to delete it.
 */
export function SmallWithdrawnNotice({ manage = false }: { manage?: boolean }) {
    const t = useT();
    const download = useOfflineStore(withdrawnSmallDownload);
    const { ask, sheet } = useConfirmSheet();
    if (!download) return null;
    const model = OFFLINE_MODELS.small;
    const bytes = download.phase === 'ready' ? download.totalBytes || model.bytes : download.receivedBytes;
    const name = isolate(model.name, 'ltr');
    const confirmDelete = async () => {
        const ok = await ask({
local: true,
            title: t('mobileApp.offline.model.deleteTitle'),
            body: [t('mobileApp.offline.model.deleteBody', { size: size(bytes) })],
            confirmLabel: t('mobileApp.offline.download.delete'),
            cancelLabel: t('mobileApp.offline.download.keep'),
            danger: true,
        });
        if (ok) await useOfflineStore.getState().deleteDownload('small');
    };
    return (
        <>
            <Presence show kind="height">
                <Notice
                    tone="info"
                    message={t('mobileApp.offline.smallWithdrawn.body', { name, size: size(bytes) })}
                    detail={manage ? undefined : t('mobileApp.offline.smallWithdrawn.whereToDelete')}
                    action={manage ? { label: t('mobileApp.offline.download.delete'), onPress: () => void confirmDelete() } : undefined}
                    testID="offline-small-withdrawn"
                />
            </Presence>
            {sheet}
        </>
    );
}
