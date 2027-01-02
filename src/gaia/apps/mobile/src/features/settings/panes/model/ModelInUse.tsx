// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ActiveModel, ProviderModel } from '@/api/client.types';
import { useRunModeSheet } from '@/features/composer/RunModeChip';
import { isLost, LostModelNotice } from '@/features/model/LostModelNotice';
import { PcLoading } from '@/features/states/WaitsForPc';
import { useT } from '@/i18n/useT';
import { Badge, Ltr, Notice, Row, Select, Stack, Surface, Text, Presence } from '@/ui';

import { SettingsAnchor } from '../../targets';
import { ContextCap } from './ContextCap';
import { ContextSize } from './ContextSize';
import { ThinkingLevel } from './ThinkingLevel';
import { ctxLabel, inUseName, isolate, modelLabel, sameModelId } from './modelText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

export interface ModelInUseProps {
    active: ActiveModel | undefined;
    /** Why the PC couldn't be asked, once it has failed. */
    readFailed: boolean;
    /** The in-use model's row, once a list held it; carries its device and size. */
    row: ProviderModel | null;
    /** The Local list, for the display name when the viewed provider's list doesn't hold the model. */
    localModels?: ProviderModel[];
    waitingServer: boolean;
    /** Models the Switch model select offers: ready to use, on the provider being viewed. */
    choices: ProviderModel[];
    busy: boolean;
    /** The viewed provider's name, for what a model it no longer serves says. */
    providerLabel?: string;
    /** The model no longer served that was picked, waiting for its own button. */
    asked?: string | null;
    onAsk?: (model: string | null) => void;
    onSwitch: (model: string) => void;
}

/** The answer to "what am I using?": the model, what it runs on, and its context size. */
export function ModelInUse({ active, readFailed, row, localModels, waitingServer, choices, busy, providerLabel, asked, onAsk, onSwitch }: ModelInUseProps) {
    const pc = useNeedsPc();
    const t = useT();
    const menu = useRunModeSheet();
    const lost = isLost(active) ? active : null;
    const model = active?.model ?? null;
    const remote = !!active?.remote;
    const offered = choices.some((m) => sameModelId(model, m.id));
    const downloaded = active?.downloaded ?? row?.downloaded;
    const stateKey = remote ? null
        : row?.state === 'loaded' ? 'settings.model.loaded'
        : downloaded === true ? 'settings.model.downloaded'
        : downloaded === false ? 'settings.model.notDownloaded'
        : null;
    const device = row?.placement?.device;
    const labels = choices.map((m) => modelLabel(m));
    const options = choices.map((m, i) => ({
        value: m.id,
        label: labels[i]!,
        description: labels.filter((l) => l === labels[i]).length > 1 ? m.id : undefined,
    }));
    const current = choices.find((m) => sameModelId(model, m.id))?.id;
    const held = choices.find((m) => m.id === asked && !sameModelId(model, m.id));
    const heldName = held ? modelLabel(held) : '';
    const choose = (id: string) => {
        const gone = !sameModelId(model, id) && !!choices.find((m) => m.id === id)?.provider_missing;
        onAsk?.(gone ? id : null);
        if (!gone) onSwitch(id);
    };

    return (
        <SettingsAnchor name="model-in-use">
            <Surface tone="card" radius="lg" padding="lg" border="accent">
                <Stack gap="md">
                    <Text role="caption" tone="muted" weight="semibold" accessibilityRole="header">
                        {t(lost ? 'settings.model.lastPickedTitle' : 'settings.model.inUseTitle')}
                    </Text>
                    {lost ? (
                        <Text role="title" weight="semibold" numberOfLines={1} ellipsize="tail" dir="ltr">
                            {lost.lost.name}
                        </Text>
                    ) : model ? (
                        <Text role="title" weight="semibold">
                            <Ltr>{inUseName(model, row, localModels, active?.display_name)}</Ltr>
                        </Text>
                    ) : active || readFailed ? (
                        <Text role="label" tone="muted">{t('settings.model.noneInUse')}</Text>
                    ) : (
                        <PcLoading label={waitingServer ? t('settings.model.waitingServer') : t('settings.loading')} />
                    )}
                    {active?.config_error ? <Presence show kind="height"><Notice tone="danger" message={active.config_error} /></Presence> : null}
                    <Presence show={!!lost}>{lost ? <LostModelNotice active={lost} onPick={() => menu.setOpen(true)} testID="model-in-use-lost" /> : null}</Presence>
                    {model && !lost && !remote && row?.available === false ? (
                        <Presence show kind="height"><Notice tone="danger" message={t('mobileApp.settings.model.inUseCantRun')} /></Presence>
                    ) : null}
                    {model && !lost ? (
                        <Row gap="sm" wrap>
                            {remote ? <Badge label={t.bare('settings.model.cloud')} accessibilityLabel={t('settings.model.cloud')} /> : null}
                            {remote && active?.provider_name ? <Badge label={active.provider_name} /> : null}
                            {device ? <Badge label={device.toUpperCase()} /> : null}
                            {stateKey ? <Badge label={t.bare(stateKey)} accessibilityLabel={t(stateKey)} tone={row?.state === 'loaded' ? 'success' : 'neutral'} /> : null}
                            {row?.fits === true ? <Badge label={t.bare('mobileApp.settings.model.fits')} accessibilityLabel={t('mobileApp.settings.model.fits')} tone="success" /> : null}
                            {row?.size_gb ? <Badge label={isolate(`${row.size_gb} GB`)} /> : null}
                            {remote && row?.context_length ? (
                                <Badge
                                    label={t.bare('settings.model.contextChip', { size: isolate(ctxLabel(row.context_length)) })}
                                    accessibilityLabel={t('settings.model.contextChip', { size: isolate(ctxLabel(row.context_length)) })}
                                />
                            ) : null}
                        </Row>
                    ) : null}
                    {choices.length > 1 || (choices.length === 1 && !offered) ? (
                        <Select locked={pc}
                            label={t('settings.model.switch')}
                            value={current}
                            options={options}
                            placeholder={t.bare('settings.model.switchPlaceholder')}
                            onChange={choose}
                            disabled={busy}
                            testID="model-switch"
                        />
                    ) : null}
                    <Presence show={!!held && !!providerLabel} kind="height">
                        {held && providerLabel ? (
                            <Notice
                                tone="warning"
                                message={t('failedTurn.providerMissing', { provider: providerLabel, model: isolate(heldName) })}
                                action={{ label: t('modelMenu.useModel', { name: heldName }), onPress: () => onSwitch(held.id), busy, locked: pc }}
                                testID="model-switch-gone"
                            />
                        ) : null}
                    </Presence>
                    {model && !lost && !remote && active?.downloaded !== false ? <ContextSize model={model} /> : null}
                    {model ? <ContextCap model={model} /> : null}
                    {model && !lost && !remote && active?.downloaded !== false ? <ThinkingLevel model={model} /> : null}
                </Stack>
            </Surface>
            {menu.sheet}
        </SettingsAnchor>
    );
}
