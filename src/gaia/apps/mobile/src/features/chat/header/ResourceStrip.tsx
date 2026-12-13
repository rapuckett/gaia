// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';
import { KIND_TEXT, tileVisible, type TileKind } from '@webui/utils/resourceChoices.core';
import {
    activeHardware,
    activeModelKinds,
    buildModelTiles,
    buildTiles,
    modelStats,
    type Tile,
} from '@webui/utils/resourceTiles.core';

import { useActiveModel, useChatPerformance, useLocalModels, useResourceUsage } from '@/data';
import { useChatEvents, useChatStatus } from '@/state/chatStreamSelectors';
import { useT } from '@/i18n/useT';
import { useScreenFocused } from '@/platform/useScreenFocused';
import { Card, IconButton, Notice, Pressable, Row, ScrollFade, SmallButton, Stack, Text, useTheme } from '@/ui';
import { SlidersHorizontal, X } from '@/ui/icons';
import { inUseName } from '@/features/settings/panes/model/modelText';

import { ResourceChooser } from './ResourceChooser';
import { ResourceTipSheet } from './ResourceTipSheet';
import { useResourceChoices } from './resourceChoices';
import { warningsFirst } from './resourceOrder';
import { useLiveSpeed } from './useLiveSpeed';

/** This PC's stats, then the model's, in one row that scrolls sideways; a tap on a tile shows its tip and hides it. */
export function ResourceStrip({ sessionId = '', onClose, initial, holdHint = false }: { sessionId?: string; onClose: () => void; initial?: { chooser?: boolean; tip?: TileKind }; holdHint?: boolean }) {
    const t = useT();
    const { colors } = useTheme();
    const focused = useScreenFocused();
    const { data: usage, error } = useResourceUsage(true, { focused });
    const choices = useResourceChoices();
    const [chooserOpen, setChooserOpen] = useState(initial?.chooser ?? false);
    const [tipKind, setTipKind] = useState<TileKind | null>(initial?.tip ?? null);

    const events = useChatEvents(sessionId);
    const busy = useChatStatus(sessionId) !== 'idle';
    const perf = useChatPerformance(sessionId, { enabled: sessionId !== '', live: busy });
    const stats = useMemo(() => modelStats(perf.data?.turns ?? []), [perf.data]);
    const active = useActiveModel();
    const localModels = useLocalModels(true);
    const live = useLiveSpeed(sessionId, events, busy);
    const writing = live != null;

    const { showHardware, reveal } = choices;
    useEffect(() => showHardware(), [showHardware]);
    useEffect(() => {
        if (usage?.ready) reveal(activeHardware(usage), true);
    }, [usage, reveal]);
    useEffect(() => {
        reveal(activeModelKinds(stats), true);
        // Only a new answer can add stats; its id is the change to watch.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stats?.lastId, reveal]);
    useEffect(() => {
        if (writing) reveal(['speed'], true);
    }, [writing, reveal]);

    const hardware = usage?.ready ? buildTiles(t, usage, choices.unit) : [];
    const modelName = (id: string) => inUseName(id, null, localModels.data?.models, active.data?.model === id ? active.data.display_name : null);
    const model = buildModelTiles(t, stats, live, modelName);
    const shown = (tile: Tile) => tileVisible(choices, tile.kind);
    const tiles = warningsFirst([...hardware.filter(shown), ...model.filter(shown)], usage);
    const known = hardware.length + model.length > 0;
    const tipTile = tipKind ? [...hardware, ...model].find((tile) => tile.kind === tipKind) : undefined;
    const lastClosed = choices.lastClosed ? t(KIND_TEXT[choices.lastClosed]) : null;

    return (
        <>
            {lastClosed ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice tone="info" role="status" message={t('resources.tileHidden', { label: lastClosed })} testID="resources-hidden-tile">
                        <Row gap="sm" wrap>
                            <SmallButton label={t('resources.undo')} onPress={choices.undoClose} testID="resources-undo" />
                            <SmallButton label={t('resources.keepHidden')} onPress={choices.keepHidden} testID="resources-keep-hidden" />
                            {choices.auto && choices.closes >= 2 ? (
                                <SmallButton label={t('resources.stopNew')} onPress={() => choices.setAuto(false)} testID="resources-stop-new" />
                            ) : null}
                        </Row>
                    </Notice>
                </Stack>
            ) : choices.hint === 'showing' && !holdHint ? (
                <Stack paddingX="lg" paddingY="xs">
                    <Notice
                        tone="info"
                        role="status"
                        message={t('resources.hint')}
                        onDismiss={choices.dismissHint}
                        dismissLabel={t('resources.gotIt')}
                        testID="resources-hint"
                    >
                        <Row gap="sm" wrap>
                            <SmallButton label={t('resources.gotIt')} onPress={choices.dismissHint} testID="resources-got-it" />
                            <SmallButton
                                label={t('resources.turnOff')}
                                onPress={() => {
                                    choices.dismissHint();
                                    onClose();
                                }}
                                testID="resources-turn-off"
                            />
                        </Row>
                    </Notice>
                </Stack>
            ) : null}
            <Stack paddingX="lg" paddingY="xs">
                <Card padding="sm">
                    <Row gap="sm" align="center">
                        <View style={{ flex: 1, minWidth: 0 }}>
                            {tiles.length > 0 ? (
                                <ScrollFade background={colors.bgCard} testID="resources-tiles" contentContainerStyle={{ gap: 4, alignItems: 'center' }}>
                                    {tiles.map((tile) => (
                                        <TileButton key={tile.key} tile={tile} onPress={() => setTipKind(tile.kind)} />
                                    ))}
                                </ScrollFade>
                            ) : known ? (
                                <Text role="label" tone="muted">
                                    {t('resources.noneShown')}
                                </Text>
                            ) : (
                                <Text role="label" tone="muted" numberOfLines={1} accessibilityLabel={error ? t('resources.error') : undefined}>
                                    {error ? t('resources.error') : t('resources.reading')}
                                </Text>
                            )}
                            {error && known ? (
                                <Text role="label" tone="muted" numberOfLines={1} accessibilityLabel={t('resources.error')}>
                                    {t('resources.error')}
                                </Text>
                            ) : null}
                        </View>
                        <IconButton icon={SlidersHorizontal} size="sm" label={t('resources.choose')} onPress={() => setChooserOpen(true)} testID="resources-choose" />
                        <IconButton icon={X} size="sm" label={t('mobileApp.resources.closeStrip')} onPress={onClose} testID="resources-close" />
                    </Row>
                </Card>
            </Stack>
            <ResourceChooser open={chooserOpen} onClose={() => setChooserOpen(false)} />
            <ResourceTipSheet
                tile={tipTile}
                onClose={() => setTipKind(null)}
                onHide={(kind) => {
                    choices.close(kind);
                    setTipKind(null);
                }}
            />
        </>
    );
}

function TileButton({ tile, onPress }: { tile: Tile; onPress: () => void }) {
    const reading = [tile.value, tile.detail].filter(Boolean).join(' · ');
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={`${tile.label}${tile.name ? ` (${tile.name})` : ''}, ${reading}`}
            testID={`resource-tile-${tile.key}`}
        >
            <Stack paddingX="sm" paddingY="xs">
                <Text role="caption" tone="muted">
                    {tile.label}
                </Text>
                <Row gap="xs" align="center">
                    {tile.value ? (
                        <Text role="label" weight="semibold" tone={tile.warn ? 'danger' : 'primary'}>
                            {isolate(tile.value, 'ltr')}
                        </Text>
                    ) : null}
                    {tile.detail ? (
                        <Text role="caption" tone={tile.warn ? 'danger' : 'muted'}>
                            {isolate(tile.detail, 'ltr')}
                        </Text>
                    ) : null}
                </Row>
            </Stack>
        </Pressable>
    );
}
