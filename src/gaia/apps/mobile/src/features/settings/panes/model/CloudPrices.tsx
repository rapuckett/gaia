// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { priceSourceLine } from '@webui/utils/priceSource.core';

import { useCloudPrices } from '@/data';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { plainFailure, useT } from '@/i18n/useT';
import { Divider, Notice, Stack, Text } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { priceText } from './modelText';

/** A provider's list prices, read only; shown before it is connected. */
export function CloudPrices({ provider }: { provider: string }) {
    const t = useT();
    const prices = useCloudPrices(provider, true);
    const readError = useReadError(prices.error);
    const list = prices.data;

    if (isPcRefusal(readError)) return <PcOnlyNotice testID="prices-pc-only" />;
    if (readError) {
        const { text, detail } = plainFailure(t, 'settings.price.loadFailed', {}, readError, 'reason');
        return <Notice tone="danger" message={text} detail={detail} />;
    }
    if (!list) {
        return (
            <PcLoading role="caption" label={t('settings.price.loading')} />
        );
    }
    if (list.models.length === 0) {
        // The note is the server's own text, so it keeps its own direction on a line of its own.
        return (
            <Stack gap="xs">
                <Text role="caption" tone="muted">{t('settings.price.unknownSentence')}</Text>
                {list.note ? <Text role="caption" tone="muted" dir="auto">{list.note}</Text> : null}
            </Stack>
        );
    }
    return (
        <Stack gap="sm">
            {list.models.map((m, i) => (
                <Stack key={m.model} gap="xs">
                    {i > 0 ? <Divider /> : null}
                    <Text role="ui" weight="medium">{m.name}</Text>
                    {m.note ? <Text role="caption" tone="muted">{m.note}</Text> : null}
                    <Text role="caption" tone="secondary">{priceText(m.price, t)}</Text>
                </Stack>
            ))}
            <Text role="caption" tone="muted">{t('settings.price.payProvider')}</Text>
            {list.source ? <Text role="caption" tone="muted">{priceSourceLine(list.source, provider, t)}</Text> : null}
        </Stack>
    );
}
