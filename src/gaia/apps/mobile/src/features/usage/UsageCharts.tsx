// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable as ChartPress, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import { isolate } from '@webui/i18n/registry';
import type { UsageReport, UsageSpeedSeries } from '@webui/types';
import { formatTokens, niceMax, runs } from '@webui/utils/usage.core';
import { shortModelName } from '@webui/utils/modelList.core';

import { useT } from '@/i18n/useT';
import { FirstLine, Row, Stack, Text, useTheme } from '@/ui';
import { a11yVisibility, LARGE_TEXT_SCALE } from '@/ui/theme/a11y';
import { wordWidth } from '@/ui/text/fitBreaks';
import { maxScaleFor } from '@/ui/text/Text';

import { dayLabel, dayTotals, indexAt, TIME_PARTS, timeTotal, tokenTickFractions, tokensSummary } from './usageView';

const LEFT = 48;
const RIGHT = 6;
const TOP = 16;

/** Series colors in the desktop's order. */
function useSeriesColors() {
    const { colors } = useTheme();
    return [colors.accentCyan, colors.accentGreen, colors.accentBlue, colors.accentPurple];
}

function Dot({ color }: { color: string }) {
    const { radius } = useTheme();
    return <View style={{ width: 10, height: 10, borderRadius: radius.full, backgroundColor: color }} />;
}

export function LegendItem({ color, label }: { color: string; label: string }) {
    return (
        // Shrinks inside its wrapping line, so a long label wraps in the card instead of running out of it.
        <View style={{ flexShrink: 1 }}>
            <Row gap="xs" align="start">
                <FirstLine role="caption">
                    <Dot color={color} />
                </FirstLine>
                <View style={{ flexShrink: 1 }}>
                    <Text role="caption" tone="secondary">{label}</Text>
                </View>
            </Row>
        </View>
    );
}

/** The dates under a chart, never wrapped: the middle one goes first, and two that still don't fit are drawn smaller. */
export function DateAxis({ dates }: { dates: string[] }) {
    const { type, space } = useTheme();
    const { fontScale, width: screenWidth } = useWindowDimensions();
    const [width, setWidth] = useState(0);
    const row = useRef<ComponentRef<typeof View>>(null);
    // Read before the first paint, so no date is seen to come or go.
    useLayoutEffect(() => {
        const measured = (row.current as unknown as { offsetWidth?: number } | null)?.offsetWidth;
        if (measured) setWidth(measured);
    }, [screenWidth, fontScale]);
    const size = type.caption * Math.min(fontScale, maxScaleFor('caption') ?? fontScale);
    const fits = (shown: string[]) => shown.reduce((sum, date) => sum + wordWidth(date, { size, heavy: false }), space.sm * (shown.length - 1)) <= width;
    const ends = dates.length > 1 ? [dates[0]!, dates[dates.length - 1]!] : dates;
    const all = dates.length > 2 ? [dates[0]!, dates[Math.floor((dates.length - 1) / 2)]!, dates[dates.length - 1]!] : ends;
    // Unmeasured, large text keeps to the two ends.
    const three = width ? fits(all) : fontScale < LARGE_TEXT_SCALE;
    const small = width > 0 && !three && !fits(ends);
    return (
        <View ref={row}>
            <Row justify="between" dir="ltr">
                {(three ? all : ends).map((date) => (
                    <Text key={date} role="caption" tone="muted" numberOfLines={1} compact={small}>{date}</Text>
                ))}
            </Row>
        </View>
    );
}

/** A chart is drawn left to right in every language, like the desktop's. */
function ChartFrame({ height, summary, onTouch, children, testID }: {
    height: number;
    summary: string;
    onTouch?: (x: number, width: number) => void;
    children: (width: number) => ReactNode;
    testID: string;
}) {
    const [width, setWidth] = useState(0);
    return (
        <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={summary}
            testID={testID}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
            style={{ direction: 'ltr', height }}
        >
            <ChartPress
                accessible={false}
                testID={`${testID}-touch`}
                onPress={(e) => onTouch?.(e.nativeEvent.locationX, width)}
                style={{ height }}
            >
                <View {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })} style={{ height }}>
                    {width > 0 ? children(width) : null}
                </View>
            </ChartPress>
        </View>
    );
}

function YTicks({ top, height, bottom }: { top: number; height: number; bottom: number }) {
    const y = (v: number) => height - bottom - (v / top) * (height - bottom - TOP);
    return (
        <>
            {tokenTickFractions(top).map((f) => (
                <View key={f} pointerEvents="none" style={{ position: 'absolute', left: 0, width: LEFT - 6, top: y(top * f) - 8 }}>
                    <Text role="caption" tone="muted" align="end" compact numberOfLines={1}>{formatTokens(top * f)}</Text>
                </View>
            ))}
        </>
    );
}

const CHART_HEIGHT = 168;
/** Room for the speed chart's "Slower" in any language, on one line. */
const SLOWER_W = 110;

/** Stacked bars, one per day: this PC under the cloud. A tap picks a day; the screen shows its numbers. */
export function TokensChart({ report, picked, onPick }: { report: UsageReport; picked: number | null; onPick: (index: number | null) => void }) {
    const t = useT();
    const { colors } = useTheme();
    const days = dayTotals(report);
    const top = niceMax(Math.max(...days.map((d) => d.local + d.cloud), 0));
    const bottom = 2;
    const y = (v: number) => CHART_HEIGHT - bottom - (v / top) * (CHART_HEIGHT - bottom - TOP);
    return (
        <Stack gap="xs">
            <ChartFrame
                height={CHART_HEIGHT}
                summary={tokensSummary(report, t)}
                testID="usage-tokens-chart"
                onTouch={(x, width) => {
                    const i = indexAt(x, LEFT, width - LEFT - RIGHT, days.length);
                    onPick(i === null || i === picked ? null : i);
                }}
            >
                {(width) => {
                    const slot = (width - LEFT - RIGHT) / days.length;
                    const bar = Math.max(2, slot * 0.68);
                    return (
                        <>
                            <Svg width={width} height={CHART_HEIGHT}>
                                {tokenTickFractions(top).map((f) => (
                                    <Line key={f} x1={LEFT} x2={width - RIGHT} y1={y(top * f)} y2={y(top * f)} stroke={colors.borderLight} strokeWidth={1} />
                                ))}
                                {days.map((d, i) => {
                                    const x = LEFT + i * slot + (slot - bar) / 2;
                                    const dim = picked !== null && picked !== i ? 0.4 : 1;
                                    return (
                                        <G key={d.date}>
                                            {d.local > 0 ? <Rect x={x} y={y(d.local)} width={bar} height={CHART_HEIGHT - bottom - y(d.local)} rx={1} fill={colors.accentCyan} opacity={dim} /> : null}
                                            {d.cloud > 0 ? <Rect x={x} y={y(d.local + d.cloud)} width={bar} height={y(d.local) - y(d.local + d.cloud)} rx={1} fill={colors.accentSolid} opacity={dim} /> : null}
                                        </G>
                                    );
                                })}
                            </Svg>
                            <YTicks top={top} height={CHART_HEIGHT} bottom={bottom} />
                        </>
                    );
                }}
            </ChartFrame>
            <DateAxis dates={days.map((d) => dayLabel(d.date, t))} />
        </Stack>
    );
}

/** The numbers of the picked day, where the desktop shows a hover tip. */
export function PickedDay({ report, index }: { report: UsageReport; index: number | null }) {
    const t = useT();
    const day = index === null ? undefined : dayTotals(report)[index];
    return (
        <View style={{ minHeight: 22, justifyContent: 'center' }} testID="usage-picked-day">
            {day ? (
                <Text role="caption" tone="secondary">
                    {`${dayLabel(day.date, t)}: ${t('usage.legend.local')} ${isolate(formatTokens(day.local), 'ltr')} · ${t('usage.legend.cloud')} ${isolate(formatTokens(day.cloud), 'ltr')}`}
                </Text>
            ) : (
                <Text role="caption" tone="muted">{t('mobileApp.usage.tapHint')}</Text>
            )}
        </View>
    );
}

const PART_COLOR = ['textMuted', 'accentCyan', 'accentYellow', 'accentPurple'] as const;

export function useTimeLegend() {
    const t = useT();
    const { colors } = useTheme();
    return TIME_PARTS.map((k, i) => ({ key: k, color: colors[PART_COLOR[i]!], label: t(`usage.time.${k}`) }));
}

/** One bar per model across Loading, Model, Tools and GAIA, with its average seconds at the end. */
export function TimeSplit({ models, label }: { models: { name: string; place: string; time: UsageReport['models'][number]['time'] }[]; label: string }) {
    const { colors, radius } = useTheme();
    const rows = models.filter((m) => m.time.answers > 0);
    const longest = Math.max(...rows.map((m) => timeTotal(m.time)), 0.001);
    const summary = `${label}: ${rows.map((m) => `${m.name} ${timeTotal(m.time).toFixed(1)} s`).join(', ')}`;
    return (
        <Stack gap="md" accessible accessibilityLabel={summary} testID="usage-time-split">
            {rows.map((m) => {
                const sum = timeTotal(m.time);
                return (
                    <Stack key={`${m.name}-${m.place}`} gap="xs">
                        <Text role="label" tone="secondary" numberOfLines={2}>{m.name}</Text>
                        <Row gap="sm">
                            <View style={{ flex: 1, height: 12 }}>
                                <View style={{ width: `${(sum / longest) * 100}%`, height: 12, flexDirection: 'row', borderRadius: radius.sm, overflow: 'hidden' }}>
                                    {TIME_PARTS.map((k, i) =>
                                        (m.time[k] ?? 0) > 0 ? <View key={k} style={{ flex: m.time[k] ?? 0, backgroundColor: colors[PART_COLOR[i]!] }} /> : null,
                                    )}
                                </View>
                            </View>
                            <Text role="caption" tone="secondary" tabular>{isolate(`${sum.toFixed(1)} s`, 'ltr')}</Text>
                        </Row>
                    </Stack>
                );
            })}
        </Stack>
    );
}

/** One line per local model by day; a day more than 15% slower than before gets a shaded band. */
export function SpeedChart({ report, series, summary }: { report: UsageReport; series: UsageSpeedSeries[]; summary: string }) {
    const t = useT();
    const { colors } = useTheme();
    const tones = useSeriesColors();
    const H = 160;
    const bottom = 2;
    const dates = report.by_day.map((d) => d.date);
    const top = niceMax(Math.max(...series.flatMap((s) => s.days.map((p) => p.tokens_per_second)), 0) * 1.1);
    const slower = [...new Set(series.flatMap((s) => s.days.filter((p) => p.slower).map((p) => p.date)))];
    return (
        <Stack gap="xs">
            <Text role="caption" tone="muted" dir="ltr">{t('usage.rateUnit')}</Text>
            <ChartFrame height={H} summary={summary} testID="usage-speed-chart">
                {(width) => {
                    const x = (date: string) => LEFT + (dates.length === 1 ? 0 : dates.indexOf(date) / (dates.length - 1)) * (width - LEFT - RIGHT);
                    const y = (v: number) => H - bottom - (v / top) * (H - bottom - TOP);
                    const band = Math.max(6, (width - LEFT - RIGHT) / Math.max(1, dates.length - 1));
                    const bands = runs(slower, dates).map((run) => ({ x0: x(run[0]!) - band / 2, x1: x(run[run.length - 1]!) + band / 2, key: run[0]! }));
                    return (
                        <>
                            <Svg width={width} height={H}>
                                {[0, 0.5, 1].map((f) => (
                                    <Line key={f} x1={LEFT} x2={width - RIGHT} y1={y(top * f)} y2={y(top * f)} stroke={colors.borderLight} strokeWidth={1} />
                                ))}
                                {bands.map((b) => (
                                    <Rect key={b.key} x={Math.max(LEFT, b.x0)} y={TOP} width={Math.min(width - RIGHT, b.x1) - Math.max(LEFT, b.x0)} height={H - bottom - TOP} fill={colors.accentYellowDim} />
                                ))}
                                {series.map((s, i) => {
                                    const color = tones[i % tones.length]!;
                                    const segments: string[] = [];
                                    let pen = '';
                                    dates.forEach((date) => {
                                        const p = s.days.find((d) => d.date === date);
                                        if (!p) {
                                            if (pen) segments.push(pen);
                                            pen = '';
                                            return;
                                        }
                                        pen += `${pen ? 'L' : 'M'}${x(date).toFixed(1)} ${y(p.tokens_per_second).toFixed(1)} `;
                                    });
                                    if (pen) segments.push(pen);
                                    return (
                                        <G key={s.model}>
                                            {segments.map((d) => <Path key={d} d={d} fill="none" stroke={color} strokeWidth={2} />)}
                                            {s.days.map((p) => <Circle key={p.date} cx={x(p.date)} cy={y(p.tokens_per_second)} r={2.6} fill={color} />)}
                                        </G>
                                    );
                                })}
                            </Svg>
                            {[0, 0.5, 1].map((f) => (
                                <View key={f} pointerEvents="none" style={{ position: 'absolute', left: 0, width: LEFT - 6, top: y(top * f) - 8 }}>
                                    <Text role="caption" tone="muted" align="end" compact numberOfLines={1}>{Math.round(top * f)}</Text>
                                </View>
                            ))}
                            {bands.map((b) => (
                                // Starts at its band, and moves in from the chart's edge rather than being cut there.
                                <View key={b.key} pointerEvents="none" style={{ position: 'absolute', left: Math.max(0, Math.min(Math.max(LEFT, b.x0), width - RIGHT - SLOWER_W)), top: 0, width: SLOWER_W }}>
                                    <Text role="caption" tone="warning" weight="semibold" align="ltr" compact numberOfLines={1}>{t('usage.speed.slower')}</Text>
                                </View>
                            ))}
                        </>
                    );
                }}
            </ChartFrame>
            <DateAxis dates={(dates.length > 1 ? [dates[0]!, dates[dates.length - 1]!] : dates).map((d) => dayLabel(d, t))} />
        </Stack>
    );
}

/** The prompt-size band each line was compared within, beside its color. */
export function SpeedLegend({ series }: { series: UsageSpeedSeries[] }) {
    const t = useT();
    const tones = useSeriesColors();
    return (
        <Row wrap gap="md">
            {series.map((s, i) => (
                <LegendItem key={s.model} color={tones[i % tones.length]!} label={`${isolate(shortModelName(s.model), 'ltr')} · ${t(`usage.speed.band.${s.prompt_band}`)}`} />
            ))}
        </Row>
    );
}
