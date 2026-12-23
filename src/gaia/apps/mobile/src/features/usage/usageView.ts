// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '@webui/i18n/registry';
import { dateLocale, type Translate } from '@webui/i18n/translator';
import type { RateCard, UsageModel, UsageReport, UsageTimeSplit } from '@webui/types';
import { formatTokens, formatUsd, localSavings } from '@webui/utils/usage.core';

/** The parts of an answer's time, in the desktop's order. */
export const TIME_PARTS = ['loading', 'model', 'tools', 'other'] as const;

export interface DayTotal {
    date: string;
    local: number;
    cloud: number;
}

/** The gridline fractions of a token axis whose labels all differ: a small top has too few whole numbers for three. */
export function tokenTickFractions(top: number): number[] {
    const seen = new Set<string>();
    return [1, 0.5, 0].filter((f) => {
        const label = formatTokens(top * f);
        if (seen.has(label)) return false;
        seen.add(label);
        return true;
    });
}

export const dayTotals = (report: UsageReport): DayTotal[] =>
    report.by_day.map((d) => ({
        date: d.date,
        local: d.local.tokens_in + d.local.tokens_out,
        cloud: d.cloud.tokens_in + d.cloud.tokens_out,
    }));

export function tokenTotals(report: UsageReport): { local: number; cloud: number; total: number } {
    const { local, cloud } = report.totals;
    const l = local.tokens_in + local.tokens_out;
    const c = cloud.tokens_in + cloud.tokens_out;
    return { local: l, cloud: c, total: l + c };
}

export const answerTotal = (report: UsageReport): number => report.totals.local.answers + report.totals.cloud.answers;

/** Whole percent of `part` in `whole`; 0 when there is no whole. */
export const percent = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** The rate card the person picked, else the first (the lowest listed). */
/** No dollars until some work was paid for, or the person asks for a price. */
export function showsMoney(report: UsageReport, card: RateCard | null): boolean {
    return !!card || report.totals.cloud.usd > 0 || report.totals.cloud.unpriced > 0;
}

/** The chosen price, or null for "Don't price local work" (also while nothing is chosen). */
export function pickCard(report: UsageReport, model: string | null): RateCard | null {
    return report.rate_cards.find((c) => c.model === model) ?? null;
}

export function dayLabel(iso: string, t: Translate): string {
    return new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(t), { month: 'short', day: 'numeric' });
}

/** The bar a touch at `x` lands on, or null outside the plot. */
export function indexAt(x: number, left: number, plotWidth: number, count: number): number | null {
    if (count === 0 || plotWidth <= 0 || x < left || x > left + plotWidth) return null;
    return Math.min(count - 1, Math.floor(((x - left) / plotWidth) * count));
}

/** The one sentence a screen reader gets for the tokens chart. */
export function tokensSummary(report: UsageReport, t: Translate): string {
    const { local, total } = tokenTotals(report);
    return t('mobileApp.usage.chartSummary', {
        title: t('usage.tokensPerDay'),
        n: report.days,
        total: isolate(formatTokens(total), 'ltr'),
        pct: percent(local, total),
    });
}

export const timeTotal = (time: UsageTimeSplit): number => TIME_PARTS.reduce((sum, k) => sum + (time[k] ?? 0), 0);

export const timedModels = (models: UsageModel[]): UsageModel[] => models.filter((m) => m.time.answers > 0);

/** The "≥ " floor mark for a figure that counts only the answers that reported. */
export const floorMark = (floor: boolean): string => (floor ? '≥ ' : '');

/** A local model's saving, as the desktop's table prints it; null with no price card. */
export function modelSaved(m: UsageModel, card: RateCard | null): string | null {
    return card ? `${floorMark(m.tokens_reuse_unknown > 0)}${formatUsd(localSavings(m, card).usd)}` : null;
}

export function modelCost(m: UsageModel): { kind: 'unpriced' } | { kind: 'usd'; text: string } {
    if (m.unpriced === m.answers) return { kind: 'unpriced' };
    return { kind: 'usd', text: `${floorMark(m.unpriced > 0)}${formatUsd(m.usd ?? 0)}` };
}

/** The price pair a card shows in the picker. */
export const priceText = (c: RateCard): string => `$${c.input.toFixed(2)} / $${c.output.toFixed(2)}`;

/** A per-million price, with three places under a cent as the desktop's math rows print it. */
export const perMillion = (price: number): string => `$${price.toFixed(price < 0.01 ? 3 : 2)}/M`;
