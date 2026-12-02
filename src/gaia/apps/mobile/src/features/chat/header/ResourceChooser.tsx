// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { HARDWARE_KINDS, KIND_TEXT, MODEL_KINDS, tileVisible, type TempUnit, type TileKind } from '@webui/utils/resourceChoices.core';

import { useT } from '@/i18n/useT';
import { ListRow, SegmentedControl, Sheet, SmallButton, Stack, Switch, Text } from '@/ui';

import { useResourceChoices } from './resourceChoices';

const UNITS: readonly TempUnit[] = ['C', 'F'];

/** Which stats the strip shows, whether new ones appear on their own, and the temperature unit. */
export function ResourceChooser({ open, onClose }: { open: boolean; onClose: () => void }) {
    const t = useT();
    const s = useResourceChoices();

    const note = (kind: TileKind): string | undefined => {
        if (s.off.includes(kind)) return t('resources.chooser.off');
        if (s.closed.includes(kind)) return t('resources.chooser.closed');
        if (s.auto && !s.shown.includes(kind)) return t('resources.chooser.whenActive');
        return undefined;
    };

    const group = (title: string, kinds: readonly TileKind[]) => (
        <Stack>
            <Text role="caption" weight="semibold" tone="muted" accessibilityRole="header">
                {title}
            </Text>
            {kinds.map((kind) => (
                <ListRow
                    key={kind}
                    title={t(KIND_TEXT[kind])}
                    subtitle={note(kind)}
                    checked={tileVisible(s, kind)}
                    onPress={() => s.setTile(kind, !tileVisible(s, kind))}
                    testID={`resource-choice-${kind}`}
                />
            ))}
        </Stack>
    );

    return (
        <Sheet open={open} onClose={onClose} title={t('resources.choose')}>
            <Stack gap="md">
                <Switch value={s.auto} onValueChange={s.setAuto} label={t('resources.chooser.auto')} testID="resource-choice-auto" />
                {group(t('resources.chooser.pc'), HARDWARE_KINDS)}
                {group(t('resources.chooser.model'), MODEL_KINDS)}
                <Stack gap="xs">
                    <Text role="label">{t('resources.chooser.unit')}</Text>
                    <SegmentedControl
                        options={UNITS.map((unit) => ({ value: unit, label: `°${unit}` }))}
                        value={s.unit}
                        onChange={(unit) => s.setUnit(unit as TempUnit)}
                        accessibilityLabel={t('resources.chooser.unit')}
                        testID="resource-choice-unit"
                    />
                </Stack>
                <Stack align="start">
                    <SmallButton variant="plain" label={t('resources.chooser.reset')} onPress={() => s.resetTiles(true)} testID="resource-choice-reset" />
                </Stack>
            </Stack>
        </Sheet>
    );
}
