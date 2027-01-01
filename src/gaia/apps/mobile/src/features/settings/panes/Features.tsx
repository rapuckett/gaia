// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate, ref, type MessageKey } from '@webui/i18n/registry';
import { overridesFor, partReasons } from '@webui/utils/harnessParts.core';

import type { HarnessModeId, HarnessPartId, HarnessUpdate, HarnessView } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { harnessRefusal, useHarness, useHasAgentChoice, useUpdateHarness } from '@/data';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { describeHttpFailure, serverText, useT, type Translate } from '@/i18n/useT';
import { Card, ChoiceList, Disclosure, Notice, Row, SmallButton, Spinner, Stack, Switch, Text, Presence } from '@/ui';
import { joinLines } from '@/ui/text/catalogForms';
import { RotateCcw } from '@/ui/icons';

import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { reasonFreeWith } from './model/agentText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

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

/** Automatic's line, with a note when GAIA hasn't measured the chat model at this size. */
function autoLine(view: HarnessView, t: Translate): string {
    const text = autoText(view, t);
    return view.auto && !view.measured && view.chat_model ? joinLines([text, t('features.notMeasured', { model: view.chat_model })], ' ') : text;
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

/** Settings › Features: Automatic, Light, Balanced or Full, and each part on its own. */
export default function Features() {
    const pc = useNeedsPc();
    const t = useT();
    const harness = useHarness();
    const twoAgents = useHasAgentChoice();
    const fast = twoAgents && harness.data?.harness === 'gaiacpp';
    const update = useUpdateHarness();
    const [saveError, setSaveError] = useState<{ at: 'modes' | 'parts'; error: Error } | null>(null);
    // Opens by itself when parts are customized, until the person toggles it.
    const [customizeOpen, setCustomizeOpen] = useState<boolean | null>(null);
    const [pending, setPending] = useState<Pending | null>(null);
    const view = harness.data;
    const loadError = useReadError(harness.error);

    if (loadError && !view) {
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
                <PcLoading role="body" tone="secondary" label={t('settings.loading')} />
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
    // On an older PC, Full-featured's Memory keeps the search model loaded while it is on; Fast and light searches by words and needs none.
    const docsOffFrees = !fast && (view.harness === 'gaiacpp' || !view.parts.memory);

    const modeLine = (mode: HarnessModeId) => {
        const lines: string[] = [];
        const tags = [view.auto && view.mode === mode ? t('features.tag.inUse') : null, view.recommended === mode ? recommendedText(view, t) : null].filter((x): x is string => !!x);
        if (tags.length) lines.push(joinLines(tags, ' · '));
        lines.push(t(`features.mode.${mode}.what`));
        const saved = view.mode_saved_mb[mode] ?? 0;
        if (mode === 'full') lines.push(t('features.mode.full.memory'));
        else if (saved > 0) lines.push(joinLines([t('features.savesAbout'), savedGb(saved)], ' '));
        return joinLines(lines, '\n');
    };

    const partNote = (part: HarnessPartId): string => {
        const applies = view.applies_to[part]?.includes(view.harness) ?? false;
        const reasons = partReasons(view, part);
        const lines = [part === 'image_reading' && noTextBuild ? t('features.part.image_reading.whatNoTextBuild') : part === 'document_search' && fast ? t('features.part.document_search.whatWords') : t(`features.part.${part}.what`)];
        if (applies && part === 'memory' && view.harness === 'gaiapy') {
            lines.push(`${t.compose((say) => say('features.part.searchModel', { other: say('features.part.document_search.name') }))} ${savedGb(view.embedder_mb)}`);
        }
        if (applies && part === 'document_search' && docsOffFrees) lines.push(joinLines([t('features.part.document_search.frees'), savedGb(view.embedder_mb)], ' '));
        if (!applies && twoAgents) lines.push(t('features.notForAgent', { agent: agentName }));
        else if (reasons.length) lines.push(joinLines(reasons.map((r) => t(r.key, r.params)), ' '));
        if (part === 'image_reading' && noTextBuild) {
            lines.push(view.chat_model ? t('features.part.image_reading.noTextBuild', { model: view.chat_model }) : t('features.part.image_reading.noTextBuildAny'));
        }
        return joinLines(lines, '\n');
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
            {view.busy ? <Presence show kind="height"><Notice tone="info" role="status" message={t('features.busy')} testID="features-busy" /></Presence> : null}
            <Card>
                <ChoiceList locked={pc}
                    accessibilityLabel={t('features.modesLabel')}
                    value={pendingMode ?? (view.auto ? 'auto' : view.mode)}
                    options={[
                        { value: 'auto', label: t('features.mode.auto.name'), description: autoLine(view, t), disabled: locked, busy: pendingMode === 'auto' },
                        ...MODES.map((mode) => ({ value: mode, label: t(`features.mode.${mode}.name`), description: modeLine(mode), disabled: locked, busy: pendingMode === mode })),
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
                        <SmallButton locked={pc} variant="plain" icon={RotateCcw} label={t('features.resetTo', { mode: modeName })} disabled={locked} onPress={() => save('modes', { mode: target, overrides: {} }, { mode: target })} testID="features-reset" />
                    </Row>
                </Stack>
            ) : null}
            <Disclosure title={t('features.customize')} open={customizeOpen ?? customized} onToggle={() => setCustomizeOpen(!(customizeOpen ?? customized))} boxed testID="features-customize" headerTestID="features-customize-toggle">
                <Stack gap="md">
                    {view.part_ids.map((part) => (
                        <Switch locked={pc}
                            key={part}
                            label={t(`features.part.${part}.name`)}
                            description={partNote(part)}
                            descriptionBelow
                            value={pending && 'part' in pending && pending.part === part ? pending.on : view.parts[part]}
                            disabled={locked}
                            onValueChange={(on) => save('parts', { mode: target, overrides: overridesFor(view, { ...view.parts, [part]: on }) }, { part, on })}
                            testID={`features-part-${part}`}
                        />
                    ))}
                </Stack>
            </Disclosure>
            {errorAt('parts')}
            <Stack gap="xs" testID="features-status">
                {update.isPending && !pendingMode ? <Spinner size="sm" /> : null}
                {view.chat_model_changed ? (
                    <Text role="label" tone="secondary">
                        {t('features.chatModelNow', { model: isolate(view.chat_model_changed.to, 'ltr') })}
                    </Text>
                ) : null}
                {view.saved_mb > 0 ? (
                    <Text role="label" tone="secondary">
                        {joinLines([t('features.savedVsFull'), savedGb(view.saved_mb)], ' ')}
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
