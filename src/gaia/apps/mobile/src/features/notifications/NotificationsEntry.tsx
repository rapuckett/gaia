// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '@/i18n/useT';
import { selectUnreadCount, useNotificationStore } from '@/state/notifications';
import { NavTile } from '@/features/nav/NavTile';
import { Badge, Icon, ListRow } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { Bell } from '@/ui/icons';

/** The drawer's Notifications row, with the unread count capped at 99+ as the web's bell is. */
export function NotificationsEntry({ active, onOpen, tile = false }: { active: boolean; onOpen: () => void; tile?: boolean }) {
    const t = useT();
    const unread = useNotificationStore(selectUnreadCount);
    const badge = unread > 0 ? <Badge shape="pill" label={unread > 99 ? '99+' : String(unread)} tone="accent" /> : undefined;
    const spoken = unread > 0 ? t('sidebar.notificationsUnread', { n: unread }) : t('sidebar.notifications');
    if (tile) {
        return <NavTile label={t('sidebar.notifications')} icon={Bell} active={active} onPress={onOpen} accessibilityLabel={spoken} trailing={badge} testID="drawer-notifications" />;
    }
    return (
        <ListRow
            title={t('sidebar.notifications')}
            accessibilityLabel={spoken}
            selected={active}
            titleMaxScale={TITLE_MAX_FONT_SCALE}
            leading={<Icon icon={Bell} size="sm" tone="secondary" />}
            trailing={badge}
            onPress={onOpen}
            testID="drawer-notifications"
        />
    );
}
