// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { Button, Stack, Text } from '@/ui';

const FOLDED_LINES = 2;

/** A skill's description, cut at two lines until the reader asks for the rest; "Show more" shows only when the text really takes more. */
export function SkillDescription({ text }: { text: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    const [measured, setMeasured] = useState<{ text: string; long: boolean } | null>(null);
    const long = measured?.text === text ? measured.long : null;
    const onLayout = (e: { nativeEvent: { lines: readonly unknown[] } }) => {
        const isLong = e.nativeEvent.lines.length > FOLDED_LINES;
        setMeasured((prev) => (prev?.text === text && prev.long === isLong ? prev : { text, long: isLong }));
    };
    return (
        <Stack gap="xs" align="start">
            {long === null ? (
                // Unclamped and invisible, measured once per text; the visible copy is clamped.
                <View style={{ position: 'absolute', opacity: 0, start: 0, end: 0 }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Text role="label" tone="secondary" onTextLayout={onLayout}>{text}</Text>
                </View>
            ) : null}
            <Text role="label" tone="secondary" numberOfLines={open ? undefined : FOLDED_LINES} largeLines={FOLDED_LINES}>{text}</Text>
            {long ? (
                <Button variant="secondary" size="sm" label={t(open ? 'settings.skills.less' : 'settings.skills.more')} onPress={() => setOpen(!open)} />
            ) : null}
        </Stack>
    );
}
