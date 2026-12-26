// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { isolate, translateDraw } from '@webui/i18n/registry';
import { shortModelName } from '@webui/utils/modelList.core';
import { WINDOWS } from '@webui/utils/usage.core';

import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import { useClearUsage, useLoadGate, useUsage } from '@/data';
import { NeedsPc } from '@/features/pairing/NeedsPc';
import { useReadError, WaitsForPc } from '@/features/states/WaitsForPc';
import { useWaitsForPc } from '@/state/pcReach';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { plainFailure, useT } from '@/i18n/useT';
import { ActionSheet, Button, EmptyState, ErrorState, Notice, Screen, SegmentedControl, Select, Skeleton, Stack, Swap, Text, useTheme } from '@/ui';
import { ChartColumn, Trash2 } from '@/ui/icons';

import { PcOnlyAction } from '../logs/PcOnlyAction';
import { SettingsHeader } from '../settings/SettingsHeader';
import { LegendItem, PickedDay, SpeedChart, SpeedLegend, TimeSplit, TokensChart, useTimeLegend } from './UsageCharts';
import { KpiTiles, ModelCard, Panel, SavedRows } from './UsageParts';
import { answerTotal, pickCard, priceText } from './usageView';
import { useNeedsPc } from '@/features/states/useNeedsPc';

function Loading({ label }: { label: string }) {
    return (
        <Stack gap="md" accessible accessibilityRole="progressbar" accessibilityLabel={label} testID="usage-loading">
            <Stack gap="md" dir="ltr">
                {[0, 1].map((row) => (
                    <View key={row} style={{ flexDirection: 'row', gap: 12 }}>
                        <View style={{ flex: 1 }}><Skeleton height={88} /></View>
                        <View style={{ flex: 1 }}><Skeleton height={88} /></View>
                    </View>
                ))}
                <Skeleton height={168} />
            </Stack>
        </Stack>
    );
}

export function UsageScreen(props: Parameters<typeof UsageScreenPage>[0]) {
    return (
        <PageReads>
            <UsageScreenPage {...props} />
        </PageReads>
    );
}

/** The PC's usage on the phone: answers, tokens, speed and cost over 7, 30 or 90 days. */
function UsageScreenPage({ onBack, initialDays = 30, initialPrice = null }: { onBack: () => void; initialDays?: (typeof WINDOWS)[number]; initialPrice?: string | null }) {
    const pc = useNeedsPc();
    const t = useT();
    const { colors } = useTheme();
    const [days, setDays] = useState<(typeof WINDOWS)[number]>(initialDays);
    const [cardModel, setCardModel] = useState<string | null>(initialPrice);
    const [picked, setPicked] = useState<{ days: number; index: number } | null>(null);
    const [confirming, setConfirming] = useState(false);
    const usage = useUsage(days);
    const gate = useLoadGate([usage]);
    const gateError = useReadError(gate.phase === 'failed' ? gate.error : null);
    const away = useWaitsForPc();
    const clear = useClearUsage();
    const clearRefused = useDeviceRefused('DELETE', ENDPOINTS.usage);
    const timeLegend = useTimeLegend();
    const report = usage.data;
    const card = report ? pickCard(report, cardModel) : null;
    const answers = report ? answerTotal(report) : 0;
    const pickedIndex = report && picked?.days === report.days ? picked.index : null;
    const modelName = (m: string | null) => (m ? isolate(shortModelName(m), 'ltr') : t('resources.theModel'));
    const place = (local: boolean) => t(local ? 'usage.table.thisPc' : 'usage.table.cloud');
    const clearFailure = clear.isError ? plainFailure(t, 'usage.clear.failed', undefined, clear.error, 'reason') : null;

    const speedSeries = report?.speed_by_day ?? [];
    const speedSummary = speedSeries
        .map((s) => `${modelName(s.model)} ${t('usage.rate', { n: (s.days[s.days.length - 1]?.tokens_per_second ?? 0).toFixed(1) })}`)
        .join(', ');

    let body;
    if (gateError) {
        const plain = plainFailure(t, 'usage.error', undefined, gateError, 'reason');
        body = <ErrorState title={plain.text} detail={plain.detail} onRetry={gate.retry} />;
    } else if (gate.phase === 'noPc') {
        body = <NeedsPc />;
    } else if (!report && away) {
        body = <WaitsForPc />;
    } else if (!report) {
        body = <Loading label={t('usage.loading')} />;
    } else if (answers === 0) {
        body = <EmptyState icon={ChartColumn} title={t('mobileApp.usage.emptyTitle', { n: days })} message={t('mobileApp.usage.emptyHint')} />;
    } else {
        body = (
            <Stack gap="lg">
                <KpiTiles report={report} card={card} />

                <Panel
                    testID="usage-tokens"
                    title={t('usage.tokensPerDay')}
                    legend={
                        <Stack gap="xs" dir="ltr">
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                                <LegendItem color={colors.accentCyan} label={t('usage.legend.local')} />
                                <LegendItem color={colors.accentSolid} label={t('usage.legend.cloud')} />
                            </View>
                        </Stack>
                    }
                >
                    <PickedDay report={report} index={pickedIndex} />
                    <TokensChart report={report} picked={pickedIndex} onPick={(index) => setPicked(index === null ? null : { days: report.days, index })} />
                </Panel>

                <Panel
                    testID="usage-time"
                    title={t('usage.time')}
                    tip={t('usage.time.tip')}
                    legend={
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                            {timeLegend.map((p) => <LegendItem key={p.key} color={p.color} label={p.label} />)}
                        </View>
                    }
                >
                    <TimeSplit
                        label={t('usage.time')}
                        models={report.models.map((m) => ({ name: `${modelName(m.model)} · ${place(m.local)}`, place: String(m.local), time: m.time }))}
                    />
                </Panel>

                <Panel testID="usage-speed" title={t('usage.speed')} tip={t('usage.speed.tip')} legend={speedSeries.length > 0 ? <SpeedLegend series={speedSeries} /> : undefined}>
                    {speedSeries.length > 0 ? (
                        <SpeedChart report={report} series={speedSeries} summary={`${t('usage.speed')}: ${speedSummary}`} />
                    ) : (
                        <Text role="caption" tone="muted">{t('usage.speed.none')}</Text>
                    )}
                </Panel>

                {card ? (
                    <Panel testID="usage-saved" title={t('usage.saved')} tip={t('usage.saved.tip', { source: report.price_source })}>
                        <SavedRows report={report} card={card} />
                    </Panel>
                ) : null}

                <Stack gap="md">
                    {report.models.map((m) => <ModelCard key={`${m.model}-${m.local}`} model={m} card={card} />)}
                </Stack>

                <Stack gap="sm" align="start">
                    {clearRefused ? (
                        <PcOnlyAction label={t('usage.clear')} icon={Trash2} detail={t('mobileApp.settings.pcOnly')} full={false} testID="usage-clear-pc" />
                    ) : (
                        <Button locked={pc} label={t('usage.clear')} variant="danger" icon={Trash2} wrap onPress={() => setConfirming(true)} busy={clear.isPending} testID="usage-clear" />
                    )}
                    {clearFailure ? <Notice tone="danger" message={clearFailure.text} detail={clearFailure.detail} testID="usage-clear-failed" /> : null}
                </Stack>
            </Stack>
        );
    }

    return (
        <Screen
            scroll
            header={
                <SettingsHeader
                    title={translateDraw(t.locale, 'usage.title')}
                    backLabel={t('setup.back')}
                    onBack={onBack}
                    titleEnd={<Text role="caption" tone="muted">{t('usage.staysHere')}</Text>}
                />
            }
        >
            <Stack gap="lg" paddingX="gutter" paddingY="md">
                <ShownAsOf />
                <SegmentedControl locked={pc}
                    options={WINDOWS.map((n) => ({ value: String(n), label: t.bare('usage.days', { n }), accessibilityLabel: t('usage.days', { n }) }))}
                    value={String(days)}
                    onChange={(v) => setDays(Number(v) as (typeof WINDOWS)[number])}
                    accessibilityLabel={t('usage.range')}
                    testID="usage-range"
                />
                {report && report.rate_cards.length > 0 ? (
                    <Select locked={pc}
                        label={t('usage.priceAs')}
                        value={card?.model ?? ''}
                        onChange={(model) => setCardModel(model || null)}
                        options={[{ value: '', label: t.bare('usage.noPrice') }, ...report.rate_cards.map((c, i) => ({
                            value: c.model,
                            label: `${i === 0 ? t.bare('usage.lowest', { model: isolate(c.model, 'ltr') }) : isolate(c.model, 'ltr')} · ${isolate(priceText(c), 'ltr')}`,
                        }))]}
                        testID="usage-price-as"
                    />
                ) : null}
                <Swap keyed={gateError ? 'failed' : gate.phase === 'noPc' ? 'noPc' : report ? (answers === 0 ? 'empty' : 'data') : away ? 'away' : 'loading'}>{body}</Swap>
            </Stack>
            <ActionSheet
                open={confirming}
                onClose={() => setConfirming(false)}
                message={t('usage.clear.confirm')}
                actions={[
                    {
                        label: t('usage.clear.yes'),
                        icon: Trash2,
                        destructive: true,
                        locked: pc,
                        onPress: () => {
                            setConfirming(false);
                            clear.mutate();
                        },
                    },
                ]}
            />
        </Screen>
    );
}
