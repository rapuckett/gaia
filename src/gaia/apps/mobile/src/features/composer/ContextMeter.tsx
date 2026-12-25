// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { pluralKey } from '@webui/i18n/registry';
import { contextPct } from '@webui/utils/contextMeter.core';
import { formatTokens } from '@webui/utils/format';

import type { ContextUsage } from '@/api/client.types';
import { useContextFit } from '@/data';
import { useT } from '@/i18n/useT';
import { Button, Ltr, Notice, Presence, Pressable, Row, Sheet, Stack, Text, useTheme } from '@/ui';

import { ChipMeasure, useChipCollapsed } from './ChipFitContext';

const PARTS = [
    { key: 'system', label: 'ctx.meter.part.system' },
    { key: 'tools', label: 'ctx.meter.part.tools' },
    { key: 'documents', label: 'ctx.meter.part.documents' },
    { key: 'history', label: 'ctx.meter.part.history' },
    { key: 'query', label: 'ctx.meter.part.query' },
    { key: 'thinking', label: 'ctx.meter.part.thinking' },
    { key: 'other', label: 'ctx.meter.part.other' },
] as const;

/** Parts listed only when they hold something. */
const SHOWN_WHEN_USED: ReadonlySet<string> = new Set(['query', 'thinking', 'other']);

export interface ContextMeterProps {
    usage: ContextUsage | null;
    /** Opens the chat's panel, where the context and performance details are. */
    onDetails?: () => void;
    /** Opens the chat's panel at its context size picker. */
    onChangeSize?: () => void;
    /** Starts with the breakdown sheet open (developer gallery). */
    initialOpen?: boolean;
}

/** How full the model's context window is; tap for what fills it. */
export function ContextMeter({ usage, onDetails, onChangeSize, initialOpen = false }: ContextMeterProps) {
    const t = useT();
    const { colors, radius } = useTheme();
    const [open, setOpen] = useState(initialOpen);
    const barless = useChipCollapsed('meter');
    const wordless = useChipCollapsed('meterWord');
    if (!usage) return null;

    const pct = contextPct(usage);
    const warn = usage.at_risk.length > 0;
    const partColor = {
        system: colors.accentBlue,
        tools: colors.accentPurple,
        documents: colors.accentGreen,
        history: colors.accentSolid,
        query: colors.accentCyan,
        thinking: colors.accentYellow,
        other: colors.textMuted,
    };
    const capped = usage.model_window != null && usage.model_window > usage.window;
    const aria = t.compose((say) => {
        const fill = say('ctx.meter.aria', { pct, used: formatTokens(usage.used), window: formatTokens(usage.window) });
        return capped ? `${fill} (${say('ctx.meter.capNote', { gaia: formatTokens(usage.window), model: formatTokens(usage.model_window!) })})` : fill;
    });
    const hint = capped
        ? t('ctx.meter.titleCapped', { gaia: formatTokens(usage.window), model: formatTokens(usage.model_window!) })
        : t('ctx.meter.title');

    const reading = (noBar: boolean, noWord = false) => (
        <Row gap="sm">
            {noWord ? null : (
                <Text role="caption" tone={warn ? 'warning' : 'secondary'} compact>
                    {t('ctx.meter.word')}
                </Text>
            )}
            {noBar ? null : (
                <View
                    style={{
                        width: 40,
                        height: 4,
                        borderRadius: radius.full,
                        backgroundColor: colors.bgActive,
                        overflow: 'hidden',
                    }}
                >
                    <View
                        style={{
                            width: `${pct}%`,
                            height: 4,
                            backgroundColor: warn ? colors.accentYellow : colors.accentSolid,
                        }}
                    />
                </View>
            )}
            <Text role="caption" tone={warn ? 'warning' : 'secondary'} compact>
                <Ltr>{`${pct}%`}</Ltr>
            </Text>
        </Row>
    );

    return (
        <>
            <ChipMeasure id="meter">{reading(false)}</ChipMeasure>
            <ChipMeasure id="meterWord">{reading(true, true)}</ChipMeasure>
            <Presence show>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityLabel={aria}
                accessibilityHint={hint}
                aria-expanded={open}
                aria-haspopup="dialog"
                inline
                testID="context-meter"
            >
                {reading(barless, wordless)}
            </Pressable>
            </Presence>
            <Sheet open={open} onClose={() => setOpen(false)} title={t('ctx.meter.window')}>
                <Breakdown
                    usage={usage}
                    colors={partColor}
                    onDetails={onDetails ? () => { setOpen(false); onDetails(); } : undefined}
                    onChangeSize={onChangeSize ? () => { setOpen(false); onChangeSize(); } : undefined}
                />
            </Sheet>
        </>
    );
}

function Breakdown({ usage, colors: partColor, onDetails, onChangeSize }: { usage: ContextUsage; colors: Record<(typeof PARTS)[number]['key'], string>; onDetails?: () => void; onChangeSize?: () => void }) {
    const t = useT();
    const { colors, radius } = useTheme();
    const free = Math.max(0, usage.window - usage.used - usage.reply_reserve);
    const modelWindow = usage.model_window != null && usage.model_window > usage.window ? usage.model_window : null;
    const setup = usage.system + usage.tools;
    const mostlySetup = usage.used > 0 && setup / usage.used >= 0.6;
    return (
        <Stack gap="md">
            <Text role="body">
                <Text role="body" weight="semibold">
                    <Ltr>{formatTokens(usage.used)}</Ltr>
                </Text>{' '}
                {t.bare('ctx.of')} <Ltr>{formatTokens(usage.window)}</Ltr> {t.bare('ctx.tokensWord')}
            </Text>
            {modelWindow ? (
                <Text role="caption" tone="secondary">
                    {t('ctx.meter.capNote', { gaia: formatTokens(usage.window), model: formatTokens(modelWindow) })}
                </Text>
            ) : null}
            {mostlySetup ? (
                <Text role="caption" tone="secondary">
                    {t('ctx.meter.mostlySetup', {
                        setup: formatTokens(setup),
                        chat: formatTokens(usage.history + usage.query + usage.documents),
                    })}
                </Text>
            ) : null}
            <View
                style={{
                    flexDirection: 'row',
                    height: 8,
                    borderRadius: radius.full,
                    backgroundColor: colors.bgActive,
                    overflow: 'hidden',
                }}
            >
                {PARTS.map(({ key }) => (
                    <View
                        key={key}
                        style={{
                            width: `${((usage[key] ?? 0) / usage.window) * 100}%`,
                            backgroundColor: partColor[key],
                        }}
                    />
                ))}
            </View>
            <Stack gap="sm">
                {PARTS.filter(({ key }) => !SHOWN_WHEN_USED.has(key) || (usage[key] ?? 0) > 0).map(({ key, label }) => (
                    <Row key={key} gap="sm" justify="between">
                        <Row gap="sm">
                            <View
                                style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: radius.full,
                                    backgroundColor: partColor[key],
                                }}
                            />
                            <Text role="body">{t(label)}</Text>
                        </Row>
                        <Text role="body">
                            <Ltr>{formatTokens(usage[key] ?? 0)}</Ltr>
                        </Text>
                    </Row>
                ))}
                <Row gap="sm" justify="between">
                    <Text role="caption" tone="secondary">
                        {t('ctx.meter.reserve')}
                    </Text>
                    <Text role="caption" tone="secondary">
                        <Ltr>{formatTokens(usage.reply_reserve)}</Ltr>
                    </Text>
                </Row>
                <Row gap="sm" justify="between">
                    <Text role="caption" tone="secondary">
                        {t('ctx.freeRow')}
                    </Text>
                    <Text role="caption" tone="secondary">
                        <Ltr>{formatTokens(free)}</Ltr>
                    </Text>
                </Row>
            </Stack>
            <Text role="caption" tone="secondary">
                {t.compose((say) =>
                    [
                        say(pluralKey('ctx.meter.inView', usage.turns_in_view), {
                            n: usage.turns_in_view,
                        }),
                        usage.turns_summarized
                            ? say(pluralKey('ctx.meter.summarized', usage.turns_summarized), {
                                  n: usage.turns_summarized,
                              })
                            : '',
                        usage.turns_hidden > 0
                            ? say(pluralKey('ctx.meter.hidden', usage.turns_hidden), {
                                  n: usage.turns_hidden,
                              })
                            : '',
                        '. ',
                        say(usage.measured?.source === 'provider' ? 'ctx.meter.measuredProvider' : usage.measured ? 'ctx.meter.measured' : usage.tokenizer?.exact ? 'ctx.meter.exact' : 'ctx.meter.estimates'),
                        ' ',
                        say('ctx.meter.saved'),
                    ].join(''),
                )}
            </Text>
            {onDetails ? <Button variant="secondary" label={t('ctx.meter.details')} onPress={onDetails} testID="context-details" /> : null}
            {onChangeSize ? <Button variant="secondary" label={t('ctx.meter.changeSize')} onPress={onChangeSize} testID="context-change-size" /> : null}
        </Stack>
    );
}

/** One line above the box when older turns are about to leave the model's view; details on request. Where the chat summarizes, it says they fold into a summary instead. */
export function ContextWarning({ usage, sessionId }: { usage: ContextUsage | null; sessionId: string }) {
    const t = useT();
    const [open, setOpen] = useState(false);
    // Dismissed for these turns only; another turn coming up to the edge shows it again.
    const [dismissed, setDismissed] = useState<string | null>(null);
    const atRisk = !!usage && usage.at_risk.length > 0;
    const fit = useContextFit(sessionId, { enabled: atRisk, live: false });
    if (!usage || usage.at_risk.length === 0) return null;
    const key = usage.at_risk.join('\n');
    if (dismissed === key) return null;
    const summarized = fit.data?.summaries.available === true;
    return (
        <Stack paddingX="lg">
            <Notice
                tone="warning"
                message={
                    open
                        ? `${t.plural(summarized ? 'ctx.meter.warningSummarized' : 'ctx.meter.warning', usage.at_risk.length)} ${usage.at_risk.map((q) => `“${q}”`).join(', ')}. ${t('ctx.meter.warningSaved')}`
                        : t(summarized ? 'ctx.warning.shortSummarized' : 'ctx.warning.short')
                }
                action={{
                    label: open ? t('ctx.warning.hideDetails') : t('ctx.warning.details'),
                    onPress: () => setOpen((v) => !v),
                }}
                onDismiss={() => {
                    setDismissed(key);
                    setOpen(false);
                }}
                testID="context-warning"
            />
        </Stack>
    );
}
