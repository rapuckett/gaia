// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';
import { dateLocale } from '@webui/i18n/translator';
import type { RateCard, UsageModel, UsageReport } from '@webui/types';
import { shortModelName } from '@webui/utils/modelList.core';
import { formatTokens, formatUsd, localSavings } from '@webui/utils/usage.core';

import { useT } from '@/i18n/useT';
import { Badge, Card, IconButton, Row, Sheet, Stack, Text } from '@/ui';
import { Info } from '@/ui/icons';
import { useSurfaceStyle } from '@/ui/layout/Surface';
import { useLargeText } from '@/ui/theme/a11y';
import { joinLines } from '@/ui/text/catalogForms';

import { answerTotal, floorMark, modelCost, modelSaved, percent, perMillion, showsMoney, tokenTotals } from './usageView';

const ltr = (text: string) => isolate(text, 'ltr');

/** A titled block with its (i) beside the title and a legend under it. */
export function Panel({ title, tip, legend, children, testID }: { title: string; tip?: string; legend?: ReactNode; children: ReactNode; testID?: string }) {
    const [open, setOpen] = useState(false);
    return (
        <Card padding="md" testID={testID}>
            <Stack gap="md">
                <Row gap="xs" justify="between">
                    <View style={{ flexShrink: 1 }}>
                        <Text role="label" weight="semibold" accessibilityRole="header">{title}</Text>
                    </View>
                    {tip ? <IconButton icon={Info} label={title} variant="ghost" onPress={() => setOpen(true)} testID={testID ? `${testID}-info` : undefined} /> : null}
                </Row>
                {legend}
                {children}
            </Stack>
            {tip ? (
                <Sheet open={open} onClose={() => setOpen(false)} title={title}>
                    <Stack paddingX="lg" paddingY="md">
                        <Text tone="secondary">{tip}</Text>
                    </Stack>
                </Sheet>
            ) : null}
        </Card>
    );
}

function Tile({ label, value, sub, success, testID }: { label: string; value: string; sub?: string; success?: boolean; testID: string }) {
    const card = useSurfaceStyle({ tone: 'card', radius: 'lg', padding: 'md', border: true });
    // Stacked, a tile is as tall as its words.
    const largeText = useLargeText();
    return (
        <View style={[largeText ? null : { flex: 1 }, card]} testID={testID}>
            <Stack gap="xs">
                <Text role="caption" tone="muted">{label}</Text>
                <Text role="title" weight="semibold" tone={success ? 'success' : undefined} dir="ltr" numberOfLines={1}>{value}</Text>
                {sub ? <Text role="caption" tone="muted">{sub}</Text> : null}
            </Stack>
        </View>
    );
}

/** Answers, Tokens, Cloud spend and what running local saved, two by two; one column at large text. */
export function KpiTiles({ report, card }: { report: UsageReport; card: RateCard | null }) {
    const t = useT();
    const { local, cloud } = report.totals;
    const answers = answerTotal(report);
    const tokens = tokenTotals(report);
    const saved = card ? localSavings(local, card) : null;
    const money = showsMoney(report, card);
    const localTokens = local.tokens_in + local.tokens_out;
    return (
        <Stack gap="md">
            <Row gap="md" align="stretch" stack>
                <Tile
                    testID="usage-kpi-answers"
                    label={t('usage.kpi.answers')}
                    value={answers.toLocaleString(dateLocale(t))}
                    sub={t('usage.kpi.answersSub', { pct: percent(local.answers, answers) })}
                />
                <Tile
                    testID="usage-kpi-tokens"
                    label={t('usage.kpi.tokens')}
                    value={formatTokens(tokens.total)}
                    sub={t('usage.kpi.tokensSub', { read: ltr(formatTokens(local.tokens_in + cloud.tokens_in)), written: ltr(formatTokens(local.tokens_out + cloud.tokens_out)) })}
                />
            </Row>
            <Row gap="md" align="stretch" stack>
                {money ? (
                    <Tile
                        testID="usage-kpi-cloud"
                        label={t('usage.kpi.cloud')}
                        value={`${floorMark(cloud.unpriced > 0)}${formatUsd(cloud.usd)}`}
                        sub={joinLines([t.plural('usage.kpi.cloudSub', cloud.answers), cloud.unpriced > 0 ? t.plural('usage.kpi.cloudUnpriced', cloud.unpriced) : null].filter((x): x is string => !!x), ' · ')}
                    />
                ) : null}
                {saved && card ? (
                    <Tile
                        testID="usage-kpi-saved"
                        success
                        label={t('usage.kpi.saved')}
                        value={`${floorMark(local.tokens_reuse_unknown > 0)}${formatUsd(saved.usd)}`}
                        sub={t('usage.kpi.savedSub', { model: ltr(card.model) })}
                    />
                ) : (
                    <Tile
                        testID="usage-kpi-local-tokens"
                        label={t('usage.kpi.localTokens')}
                        value={formatTokens(localTokens)}
                        sub={t('usage.kpi.localTokensSub', { pct: percent(localTokens, tokens.total) })}
                    />
                )}
            </Row>
        </Stack>
    );
}

function KeyValue({ label, value, testID }: { label: string; value: string; testID?: string }) {
    return (
        <Row justify="between" gap="md" align="start">
            <View style={{ flexShrink: 1 }}>
                <Text role="label" tone="secondary">{label}</Text>
            </View>
            <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>
                <Text role="label" mono dir="ltr" align="end" testID={testID}>{value}</Text>
            </View>
        </Row>
    );
}

/** What running local would have cost at the chosen price: new, reused and written tokens, and the total. */
export function SavedRows({ report, card }: { report: UsageReport; card: RateCard }) {
    const t = useT();
    const local = report.totals.local;
    const saved = localSavings(local, card);
    const unknownReuse = local.tokens_reuse_unknown > 0;
    const rows = [
        ['usage.saved.new', saved.fresh, card.input],
        ['usage.saved.reused', saved.reused, card.cached],
        ['usage.saved.written', saved.written, card.output],
    ] as const;
    const shown = rows.filter(([key]) => !(unknownReuse && key === 'usage.saved.reused'));
    return (
        <Stack gap="sm" testID="usage-saved-rows">
            {shown.map(([key, tokens, price]) => (
                <KeyValue key={key} label={t(key)} value={`${formatTokens(tokens)} × ${perMillion(price)} = ${formatUsd((tokens * price) / 1e6)}`} />
            ))}
            <KeyValue label={t('usage.saved.total')} value={formatUsd(saved.usd)} testID="usage-saved-total" />
            {unknownReuse ? <Text role="caption" tone="muted" testID="usage-reuse-unknown">{t('usage.saved.reuseUnknown')}</Text> : null}
            {local.uncounted > 0 ? <Text role="caption" tone="muted">{t.plural('usage.saved.uncounted', local.uncounted)}</Text> : null}
        </Stack>
    );
}

/** One card per model: where it ran, then the table's columns as rows. */
export function ModelCard({ model, card }: { model: UsageModel; card: RateCard | null }) {
    const t = useT();
    const cost = modelCost(model);
    const saved = model.local ? modelSaved(model, card) : null;
    return (
        <Card padding="md" testID={`usage-model-${model.model ?? 'unknown'}-${model.local ? 'local' : 'cloud'}`}>
            <Stack gap="sm">
                <Row gap="sm" justify="between">
                    <View style={{ flexShrink: 1 }}>
                        <Text role="label" weight="semibold" dir="ltr" align="ltr" numberOfLines={2}>{model.model ? shortModelName(model.model) : t('resources.theModel')}</Text>
                    </View>
                    <Badge label={t(model.local ? 'usage.table.thisPc' : 'usage.table.cloud')} tone={model.local ? 'accent' : 'neutral'} />
                </Row>
                <KeyValue label={t('usage.table.answers')} value={String(model.answers)} />
                <KeyValue label={t('usage.table.read')} value={formatTokens(model.tokens_in)} />
                <KeyValue label={t('usage.table.written')} value={formatTokens(model.tokens_out)} />
                <KeyValue label={t('usage.table.speed')} value={model.tokens_per_second != null ? t('usage.rate', { n: model.tokens_per_second.toFixed(1) }) : '–'} />
                <KeyValue label={t('usage.table.first')} value={model.first_token_seconds != null ? `${model.first_token_seconds.toFixed(1)} s` : '–'} />
                <Row justify="between" gap="md" align="start">
                    <View style={{ flexShrink: 1 }}>
                        <Text role="label" tone="secondary">{t('usage.table.cost')}</Text>
                    </View>
                    <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>
                        {model.local ? (
                            saved ? <Text role="label" align="end">{t('usage.table.saved', { usd: ltr(saved) })}</Text> : <Text role="label">–</Text>
                        ) : cost.kind === 'unpriced' ? (
                            <Text role="label" align="end">{t('usage.table.unpriced')}</Text>
                        ) : (
                            <Text role="label" mono dir="ltr" align="end">{cost.text}</Text>
                        )}
                    </View>
                </Row>
            </Stack>
        </Card>
    );
}
