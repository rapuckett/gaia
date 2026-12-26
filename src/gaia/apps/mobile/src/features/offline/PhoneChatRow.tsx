// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { Icon, ListRow, Presence } from '@/ui';
import { Smartphone } from '@/ui/icons';

import { offlineEngineAvailable, useOfflineStore } from './offlineStore';

/** The drawer's row for the chat on this phone, while it has messages: a phone icon and "On this phone", never taken for a PC chat. */
export function PhoneChatRow({ onOpen }: { onOpen: () => void }) {
    const t = useT();
    const first = useOfflineStore((s) => s.messages.find((m) => m.role === 'user')?.text ?? null);
    if (!offlineEngineAvailable() || first === null) return null;
    return (
        <Presence show kind="height">
            <ListRow
                title={first.replace(/\s+/g, ' ').trim() || t('mobileApp.offline.chatUntitled')}
                titleLines={1}
                wideTitle
                statusText={t('mobileApp.offline.where')}
                subtitle={t('mobileApp.offline.where')}
                leading={<Icon icon={Smartphone} size="sm" tone="secondary" />}
                onPress={onOpen}
                testID="drawer-phone-chat"
            />
        </Presence>
    );
}
