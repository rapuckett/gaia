// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { KIND_TEXT, type TileKind } from '@webui/utils/resourceChoices.core';
import type { Tile } from '@webui/utils/resourceTiles.core';

import { useT } from '@/i18n/useT';
import { Button, Ltr, Sheet, Stack, Text } from '@/ui';

/** What the desktop shows on hover: a tile's tip, with a button to hide it; a phone has no hover. */
export function ResourceTipSheet({ tile, onClose, onHide }: { tile: Tile | undefined; onClose: () => void; onHide: (kind: TileKind) => void }) {
    const t = useT();
    return (
        <Sheet open={tile !== undefined} onClose={onClose} title={tile ? t('mobileApp.resources.tileTip', { stat: tile.label }) : undefined}>
            {tile ? (
                <Stack gap="md">
                    {tile.value || tile.detail ? <Ltr>{[tile.value, tile.detail].filter(Boolean).join(' · ')}</Ltr> : null}
                    <Stack gap="xs">
                        {tile.tip.map((line) => (
                            <Text key={line} role="label" tone="secondary">
                                {line}
                            </Text>
                        ))}
                    </Stack>
                    <Button
                        variant="secondary"
                        label={t('resources.hideTile', { label: t(KIND_TEXT[tile.kind]) })}
                        onPress={() => onHide(tile.kind)}
                        testID="resource-tip-hide"
                    />
                </Stack>
            ) : null}
        </Sheet>
    );
}
