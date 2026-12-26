// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolateUnit } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { ActionSheet, Pressable, Row, Stack, Text } from '@/ui';
import { TITLE_MAX_FONT_SCALE, useLargeText } from '@/ui/theme/a11y';

export type LibraryTarget = 'chat' | 'next';

interface TargetChooserProps {
    // The open chat's title; null when no chat is open.
    chatTitle: string | null;
    target: LibraryTarget;
    onChange: (target: LibraryTarget) => void;
}

// Where documents added here go: the open chat or the next new chat, with a Change link inside a chat.
// One line, until large text: then the title wraps whole and Change goes underneath when both don't fit.
export function TargetChooser({ chatTitle, target, onChange }: TargetChooserProps) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const largeText = useLargeText();
    if (chatTitle === null) {
        return (
            <Text tone="secondary" testID="docs-target" maxScale={TITLE_MAX_FONT_SCALE}>
                {t('mobileApp.docs.addsToNext')}
            </Text>
        );
    }
    const quoted = `“${chatTitle}”`;
    const value = (
        <Text weight="semibold" numberOfLines={1} testID="docs-target-value" maxScale={TITLE_MAX_FONT_SCALE}>
            {target === 'chat' ? t('mobileApp.docs.addsTo', { title: isolateUnit(chatTitle) }) : t('mobileApp.docs.addsToNext')}
        </Text>
    );
    return (
        <Row gap="sm" align="center" wrap={largeText} justify={largeText ? 'between' : undefined} testID="docs-target">
            {largeText ? value : <Stack flex={1}>{value}</Stack>}
            <Pressable accessibilityLabel={t('mobileApp.docs.targetChangeAria')} testID="docs-target-change" onPress={() => setOpen(true)}>
                <Text tone="accent" maxScale={TITLE_MAX_FONT_SCALE}>{t('mobileApp.docs.targetChange')}</Text>
            </Pressable>
            <ActionSheet
                open={open}
                onClose={() => setOpen(false)}
                title={t('docs.addTo')}
                actions={[
                    { label: t.bare('docs.thisChat', { chat: quoted }), testID: 'docs-target-chat', onPress: () => onChange('chat') },
                    { label: t('docs.nextChat'), testID: 'docs-target-next', onPress: () => onChange('next') },
                ]}
            />
        </Row>
    );
}
