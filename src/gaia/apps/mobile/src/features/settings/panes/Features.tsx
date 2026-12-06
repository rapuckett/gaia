// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';

import { isolate, ref, type MessageKey } from '@webui/i18n/registry';

import type { HarnessModeId, HarnessPartId, HarnessParts, HarnessUpdate, HarnessView } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { harnessRefusal, useHarness, useUpdateHarness } from '@/data';
import { describeHttpFailure, serverText, useT, type Translate } from '@/i18n/useT';
import { Card, Disclosure, FirstLine, Notice, Pressable, Row, SmallButton, Spinner, Stack, Switch, Text, useTheme } from '@/ui';
import { RotateCcw } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { reasonFreeWith } from './model/agentText';

const MODES: HarnessModeId[] = ['light', 'balanced', 'full'];

const AUTO_WHY: Record<string, MessageKey> = {
    ram: 'features.auto.why.ram',
    model: 'features.auto.why.model',
    unknown_ram: 'features.auto.why.unknownRam',
    cloud: 'features.auto.why.cloud',
};

const SAVE_ERRORS: Record<string, MessageKey> = {
    features_chat_busy: 'features.error.chatBusy',
    features_setup_busy: 'features.error.setupBusy',
    features_restart_failed: 'features.error.restartFailed',
    features_invalid: 'features.error.failed',
};

/** "0.8 GB": binary, one decimal, as the PC measures; kept left to right in Arabic. */
export function savedGb(mb: number): string {
    return isolate(`${(mb / 1024).toFixed(1)} GB`, 'ltr');
}

const ramText = (gb: number) => isolate(`${Math.round(gb)} GB`, 'ltr');

/** A refused Features change in our words, never the PC's sentence; a network failure says so with its detail. */
export function harnessSaveError(err: unknown, t: Translate): { text: string; detail?: string } {
    const code = harnessRefusal(err);
    if (code) return { text: t(SAVE_ERRORS[code] ?? 'features.error.failed') };
    if (err instanceof GaiaNetworkError) return describeHttpFailure(err, t);
    return { text: t('features.error.failed'), detail: serverText(err) };
}

/** What Automatic picked and why, or what it would pick. */
function autoText(view: HarnessView, t: Translate): string {
    const mode = ref(`features.mode.${view.auto ? view.mode : view.recommended}.name`);
    if (!view.auto) return t('features.auto.pick', { mode });
    const key = AUTO_WHY[view.auto_reason ?? ''];
    if (!key) return t(`features.mode.${view.mode}.name`);
    if (key === 'features.auto.why.ram' && view.ram_gb != null) return t(key, { mode, ram: ramText(view.ram_gb) });
    return t(key, { mode, model: view.chat_model ?? '' });
}

/** The Recommended tag: the mode GAIA suggests for this PC's memory or chat model. */
function recommendedText(view: HarnessView, t: Translate): string {
    if (view.recommended_reason === 'ram' && view.ram_gb != null) return t('features.tag.recommendedRam', { ram: ramText(view.ram_gb) });
    if (view.recommended_reason === 'model' && view.chat_model) return t('features.tag.recommendedModel', { model: view.chat_model });
    if (view.recommended_reason === 'cloud') return t('features.tag.recommendedCloud');
    return t('features.tag.recommended');
}

/** A change on its way to the PC: shown at once, since applying it reloads models. */
type Pending = { mode: HarnessUpdate['mode'] } | { part: HarnessPartId; on: boolean };

interface ModeOption {
    value: string;
    label: string;
    description: string;
    disabled: boolean;
}

/** The mode radio list: `ChoiceList`'s look, with a spinner on the row that is being applied. */
function ModeChoices({ options, value, busy, onChange, accessibilityLabel, testID }: { options: ModeOption[]; value: string; busy: string | null; onChange: (value: string) => void; accessibilityLabel: string; testID: string }) {
    const { colors, space } = useTheme();
    return (
        <View testID={testID} accessibilityLabel={accessibilityLabel} accessibilityRole="radiogroup" style={{ gap: space.xs }}>
            {options.map((o) => {
                const on = value === o.value;
                const applying = busy === o.value;
                return (
                    <Pressable
                        key={o.value}
                        testID={`${testID}-option-${o.value}`}
                        onPress={() => !o.disabled && onChange(o.value)}
                        accessibilityRole="radio"
                        accessibilityLabel={`${o.label}. ${o.description}`}
                        disabled={o.disabled}
                        dimmed={false}
                        aria-checked={on}
                        aria-busy={applying}
                    >
                        <Row gap="md" align="start">
                            <FirstLine role="ui" inset={space.sm}>
                                <View style={{ width: 22, height: 22, marginTop: 2, borderWidth: 2, borderRadius: 11, borderColor: on ? colors.accentSolid : colors.border, opacity: o.disabled && !on ? 0.4 : 1, alignItems: 'center', justifyContent: 'center' }}>
                                    {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentSolid }} /> : null}
                                </View>
                            </FirstLine>
                            <View style={{ flex: 1, minWidth: 0, paddingVertical: space.sm }}>
                                <Row gap="sm">
                                    <Text role="ui" tone={o.disabled && !on ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                        {o.label}
                                    </Text>
                                    {applying ? <Spinner size="sm" /> : null}
                                </Row>
                                <Text role="caption" tone="muted">
                                    {o.description}
                                </Text>
                            </View>
                        </Row>
                    </Pressable>
                );
            })}
        </View>
    );
}

/** The parts that differ from `mode`, which is what the PC keeps as overrides. */
function overridesFor(view: HarnessView, mode: HarnessModeId, parts: HarnessParts): Partial<HarnessParts> {
    const shipped = view.modes[mode];
    return Object.fromEntries(view.part_ids.filter((p) => parts[p] !== shipped[p]).map((p) => [p, parts[p]]));
}

/** Settings › Features: Automatic, Light, Balanced or Full, and each part on its own. */
export default function Features() {
    const t = useT();
    const harness = useHarness();
    const update = useUpdateHarness();
    const [saveError, setSaveError] = useState<{ at: 'modes' | 'parts'; error: Error } | null>(null);
    // Opens by itself when parts are customized, until the person toggles it.
    const [customizeOpen, setCustomizeOpen] = useState<boolean | null>(null);
    const [pending, setPending] = useState<Pending | null>(null);
    const view = harness.data;

    if (harness.error && !view) {
        if (isPcRefusal(harness.error)) {
            return (
                <Stack gap="lg" padding="lg">
                    <PcOnlyNotice testID="features-pc-only" />
                </Stack>
            );
        }
        const text = t.compose((say) => say('features.loadFailed', { reason: reasonFreeWith(harness.error, say) }));
        return (
            <Stack gap="lg" padding="lg">
                <Notice tone="danger" message={text} detail={serverText(harness.error)} action={{ label: t('features.retry'), onPress: () => void harness.refetch() }} testID="features-load-error" />
            </Stack>
        );
    }
    if (!view) {
        return (
            <Stack padding="lg">
                <Row gap="sm">
                    <Spinner size="sm" />
                    <Text role="body" tone="secondary">
                        {t('settings.loading')}
                    </Text>
                </Row>
            </Stack>
        );
    }

    const save = (at: 'modes' | 'parts', body: HarnessUpdate, change: Pending) => {
        if (update.isPending) return;
        setSaveError(null);
        setPending(change);
        update.mutate(body, { onError: (error) => setSaveError({ at, error }), onSettled: () => setPending(null) });
    };
    const pendingMode = pending && 'mode' in pending ? pending.mode : null;

    const locked = view.busy || update.isPending;
    const customized = Object.keys(view.overrides).length > 0;
    // Automatic stays automatic: a reset or a part switch keeps it.
    const target: HarnessUpdate['mode'] = view.auto ? 'auto' : view.mode;
    const modeName = ref(view.auto ? 'features.mode.auto.name' : `features.mode.${view.mode}.name`);
    const agentName = ref(view.harness === 'gaiacpp' ? 'setup.agent.gaiacpp' : 'setup.agent.gaiapy');
    const noTextBuild = !view.image_reading_available;
    // On Full-featured, Memory keeps the search model loaded while it is on.
    const docsOffFrees = view.harness === 'gaiacpp' || !view.parts.memory;

    const modeLine = (mode: HarnessModeId) => {
        const lines: string[] = [];
        const tags = [view.auto && view.mode === mode ? t('features.tag.inUse') : null, view.recommended === mode ? recommendedText(view, t) : null].filter((x): x is string => !!x);
        if (tags.length) lines.push(tags.join(' · '));
        lines.push(t(`features.mode.${mode}.what`));
        const saved = view.mode_saved_mb[mode] ?? 0;
        if (mode === 'full') lines.push(t('features.mode.full.memory'));
        else if (saved > 0) lines.push(`${t('features.savesAbout')} ${savedGb(saved)}`);
        return lines.join('\n');
    };

    const partNote = (part: HarnessPartId): string => {
        const applies = view.applies_to[part]?.includes(view.harness) ?? false;
        const lines = [part === 'image_reading' && noTextBuild ? t('features.part.image_reading.whatNoTextBuild') : t(`features.part.${part}.what`)];
        if (applies && part === 'memory' && view.harness === 'gaiapy') {
            lines.push(`${t.compose((say) => say('features.part.searchModel', { other: say('features.part.document_search.name') }))} ${savedGb(view.embedder_mb)}`);
        }
        if (applies && part === 'document_search' && docsOffFrees) lines.push(`${t('features.part.document_search.frees')} ${savedGb(view.embedder_mb)}`);
        if (!applies) lines.push(t('features.notForAgent', { agent: agentName }));
        if (part === 'image_reading' && noTextBuild) {
            lines.push(view.chat_model ? t('features.part.image_reading.noTextBuild', { model: view.chat_model }) : t('features.part.image_reading.noTextBuildAny'));
        }
        return lines.join('\n');
    };

    const errorAt = (at: 'modes' | 'parts') => {
        if (saveError?.at !== at) return null;
        if (isPcRefusal(saveError.error)) return <PcOnlyNotice testID={`features-${at}-pc-only`} />;
        const line = harnessSaveError(saveError.error, t);
        return <Notice tone="danger" message={line.text} detail={line.detail} testID={`features-${at}-error`} />;
    };

    return (
        <Stack gap="lg" padding="lg">
            <Text role="body" tone="secondary">
                {t('features.lede')}
            </Text>
            {view.busy ? <Notice tone="info" role="status" message={t('features.busy')} testID="features-busy" /> : null}
            <Card>
                <ModeChoices
                    accessibilityLabel={t('features.modesLabel')}
                    value={pendingMode ?? (view.auto ? 'auto' : view.mode)}
                    busy={pendingMode}
                    options={[
                        { value: 'auto', label: t('features.mode.auto.name'), description: autoText(view, t), disabled: locked },
                        ...MODES.map((mode) => ({ value: mode, label: t(`features.mode.${mode}.name`), description: modeLine(mode), disabled: locked })),
                    ]}
                    onChange={(value) => {
                        const picked = value === 'auto' ? view.auto : !view.auto && view.mode === value;
                        if (!picked || customized) save('modes', { mode: value as HarnessUpdate['mode'], overrides: {} }, { mode: value as HarnessUpdate['mode'] });
                    }}
                    testID="features-modes"
                />
            </Card>
            {errorAt('modes')}
            {customized ? (
                <Stack gap="sm" testID="features-customized">
                    <Text role="label" tone="secondary">
                        {t('features.customizedFrom', { mode: modeName })}
                    </Text>
                    <Row>
                        <SmallButton variant="plain" icon={RotateCcw} label={t('features.resetTo', { mode: modeName })} disabled={locked} onPress={() => save('modes', { mode: target, overrides: {} }, { mode: target })} testID="features-reset" />
                    </Row>
                </Stack>
            ) : null}
            <Disclosure title={t('features.customize')} open={customizeOpen ?? customized} onToggle={() => setCustomizeOpen(!(customizeOpen ?? customized))} boxed testID="features-customize" headerTestID="features-customize-toggle">
                <Stack gap="md">
                    {view.part_ids.map((part) => (
                        <Switch
                            key={part}
                            label={t(`features.part.${part}.name`)}
                            description={partNote(part)}
                            descriptionBelow
                            value={pending && 'part' in pending && pending.part === part ? pending.on : view.parts[part]}
                            disabled={locked}
                            onValueChange={(on) => save('parts', { mode: target, overrides: overridesFor(view, view.mode, { ...view.parts, [part]: on }) }, { part, on })}
                            testID={`features-part-${part}`}
                        />
                    ))}
                </Stack>
            </Disclosure>
            {errorAt('parts')}
            <Stack gap="xs" testID="features-status">
                {update.isPending ? <Spinner size="sm" /> : null}
                {view.chat_model_changed ? (
                    <Text role="label" tone="secondary">
                        {t('features.chatModelNow', { model: isolate(view.chat_model_changed.to, 'ltr') })}
                    </Text>
                ) : null}
                {view.saved_mb > 0 ? (
                    <Text role="label" tone="secondary">
                        {`${t('features.savedVsFull')} ${savedGb(view.saved_mb)}`}
                    </Text>
                ) : null}
                <Text role="label" tone="muted">
                    {t('features.appliesNextMessage')}
                </Text>
                {view.not_freed?.length ? (
                    <Text role="label" tone="muted">
                        {t('features.notFreed')}
                    </Text>
                ) : null}
            </Stack>
        </Stack>
    );
}
