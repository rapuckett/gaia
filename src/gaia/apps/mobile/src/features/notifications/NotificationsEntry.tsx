// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { selectUnreadCount, useNotificationStore } from '@/state/notifications';
import { Badge, Icon, IconButton, ListRow } from '@/ui';
import { View } from 'react-native';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { Bell } from '@/ui/icons';

/** The drawer's Notifications row, with the unread count capped at 99+ as the web's bell is. */
export function NotificationsEntry({ active, onOpen, compact }: { active: boolean; onOpen: () => void; compact?: boolean }) {
    const t = useT();
    const unread = useNotificationStore(selectUnreadCount);
    if (compact) {
        return (
            <View>
                <IconButton
                    icon={Bell}
                    variant={active ? 'filled' : 'outlined'}
                    label={unread > 0 ? t('sidebar.notificationsUnread', { n: unread }) : t('sidebar.notifications')}
                    onPress={onOpen}
                    testID="drawer-notifications"
                />
                {unread > 0 ? (
                    <View pointerEvents="none" style={{ position: 'absolute', top: 2, end: 0 }}>
                        <Badge shape="pill" label={unread > 99 ? '99+' : String(unread)} tone="accent" />
                    </View>
                ) : null}
            </View>
        );
    }
    return (
        <ListRow
            title={t('sidebar.notifications')}
            accessibilityLabel={unread > 0 ? t('sidebar.notificationsUnread', { n: unread }) : t('sidebar.notifications')}
            selected={active}
            titleMaxScale={TITLE_MAX_FONT_SCALE}
            leading={<Icon icon={Bell} size="sm" tone="secondary" />}
            trailing={unread > 0 ? <Badge shape="pill" label={unread > 99 ? '99+' : String(unread)} tone="accent" /> : undefined}
            onPress={onOpen}
            testID="drawer-notifications"
        />
    );
}
