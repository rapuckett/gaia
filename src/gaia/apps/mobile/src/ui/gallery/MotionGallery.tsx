// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { useT } from '@/i18n/useT';
import { Button, Card, Chip, Notice, Presence, AnimatedRow, AnimatedRows, Screen, Stack, Swap, Text, useMotion } from '..';

const ROWS = ['a', 'b', 'c'] as const;

// Dev-only scene: its labels (Motion, fade, height, slideDown) name the kinds being shown and stay in English; the rest are catalog keys.
/** The enter and exit primitives toggling, starting shown or hidden. */
export function MotionGallery({ initial = true }: { initial?: boolean }) {
    const t = useT();
    const { reduced } = useMotion();
    const [shown, setShown] = useState(initial);
    const [rows, setRows] = useState<number>(initial ? 3 : 1);
    const toggle = () => setShown((v) => !v);
    return (
        <Screen scroll>
            <Stack gap="lg" padding="lg">
                <Text role="title">{reduced ? 'Reduce Motion' : 'Motion'}</Text>
                <Button label={shown ? t('msg.showLess') : t('msg.showAll')} onPress={toggle} testID="motion-toggle" />
                <Card>
                    <Stack gap="sm">
                        <Text role="label">fade</Text>
                        <Presence show={shown}>
                            <Notice tone="info" message={t('settings.privacy.deleteWarning')} testID="motion-notice" />
                        </Presence>
                        <Text role="label">height</Text>
                        <Presence show={shown} kind="height">
                            <Text tone="danger">{t('settings.errors.notInstalledTitle')}</Text>
                        </Presence>
                        <Text role="label">slideDown</Text>
                        <Presence show={shown} kind="slideDown">
                            <Chip label={t('folderChip.add')} />
                        </Presence>
                        <Swap keyed={shown}>
                            <Text>{shown ? t('msg.showAll') : t('msg.showLess')}</Text>
                        </Swap>
                    </Stack>
                </Card>
                <Button label={rows < ROWS.length ? t('folderChip.add') : t('queue.remove')} onPress={() => setRows((n) => (n < ROWS.length ? n + 1 : 1))} testID="motion-rows" />
                <AnimatedRows>
                    {ROWS.slice(0, rows).map((id) => (
                        <AnimatedRow key={id}>
                            <Text>{id}</Text>
                        </AnimatedRow>
                    ))}
                </AnimatedRows>
            </Stack>
        </Screen>
    );
}
