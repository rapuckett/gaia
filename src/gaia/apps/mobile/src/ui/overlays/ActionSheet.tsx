// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { useT } from '@/i18n/useT';
import { Button } from '../controls/Button';
import { Icon } from '../controls/Icon';
import { LockBox, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Row, Stack } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { Text } from '../text/Text';
import { Sheet } from './Sheet';

export interface SheetAction {
    label: string;
    icon?: LucideIcon;
    /** Drawn in the icon slot instead of `icon`, at the same size (20). */
    leading?: ReactNode;
    destructive?: boolean;
    disabled?: boolean;
    /** Held rows stay in the sheet and a tap shows why. */
    locked?: Locked;
    testID?: string;
    onPress: () => void;
}

export interface ActionSheetProps {
    open: boolean;
    onClose: () => void;
    actions: SheetAction[];
    title?: string;
    /** A note under the title, shown in full: what the actions will do. */
    message?: string;
}

// Picking an action closes the sheet first, then runs it.
export function ActionSheet({ open, onClose, actions, title, message }: ActionSheetProps) {
    const t = useT();
    return (
        <Sheet open={open} onClose={onClose} title={title}>
            <Stack gap="xs">
                {message ? (
                    <Text role="body" tone="secondary">
                        {message}
                    </Text>
                ) : null}
                {actions.map((a) => (
                    <SheetRow key={a.label} action={a} onClose={onClose} />
                ))}
                <Button label={t('modelMenu.cancel')} variant="secondary" full onPress={onClose} />
            </Stack>
        </Sheet>
    );
}

function SheetRow({ action: a, onClose }: { action: SheetAction; onClose: () => void }) {
    const lock = useLockable(a.locked);
    // A row held for the PC already fades whole, so it keeps its colors.
    const off = a.disabled || (lock.held && !lock.away);
    return (
        <View>
            <LockBox locked={a.locked}>
                <Pressable
                    accessibilityLabel={a.label}
                    accessibilityHint={lock.held ? a.locked?.reason : undefined}
                    testID={a.testID}
                    locked={lock.held}
                    disabled={a.disabled && !lock.held}
                    dimmed={lock.held ? false : a.disabled}
                    onPress={() => {
                        if (lock.held) return lock.press();
                        onClose();
                        a.onPress();
                    }}
                >
                    <Row gap="md" align="start">
                        {a.leading ? (
                            <FirstLine role="body">{a.leading}</FirstLine>
                        ) : a.icon ? (
                            <FirstLine role="body">
                                <Icon icon={a.icon} size="md" tone={a.destructive ? 'danger' : 'secondary'} />
                            </FirstLine>
                        ) : null}
                        <Text role="body" tone={off ? 'muted' : a.destructive ? 'danger' : 'primary'} numberOfLines={2}>
                            {a.label}
                        </Text>
                    </Row>
                </Pressable>
            </LockBox>
            <LockReason reason={lock.shown?.reason ?? null} />
        </View>
    );
}
