// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useContext, useState } from 'react';

import { providerName, providerNameFull, providerNotice } from '@webui/utils/providerText';

import type { ProviderId, ProviderModel } from '@/api/client.types';
import { ENDPOINTS } from '@/api/constants';
import { useDeviceRefused } from '@/api/routeAccess';
import {
    useActiveModel,
    useLocalModels,
    useLocalModelStatus,
    useProviderModels,
    useProviders,
    useRemoveProvider,
    useSelectModel,
    useSystemStatus,
} from '@/data';
import { PLACE_HUES } from '@webui/components/modelMeta';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { useT } from '@/i18n/useT';
import { KeysNeedPc } from '@/features/demo/KeysNeedPc';
import { useWaitsForPc } from '@/state/pcReach';
import { ModelServerDownNotice } from '@/features/model/ModelServerDownNotice';
import { useInDemo } from '@/state/demo';
import { Button, Card, Disclosure, Notice, PillTabs, Row, Spinner, Stack, Text, FirstLine, Presence } from '@/ui';
import { Cloud, Cpu, Plus, Trash2 } from '@/ui/icons';

import { useConfirmSheet } from '../../setup/sheets/ConfirmSheet';
import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { SettingsAnchor } from '../targets';
import { AddCloudProvider, SeedAddProvider } from './model/AddCloudProvider';
import { AgentChoice } from './model/AgentChoice';
import { CloudPrices } from './model/CloudPrices';
import { FeaturesChangedNotice } from '@/features/banners/HarnessNotice';

import { CloudSpending } from './model/CloudSpending';
import { GpuMemory } from './model/GpuMemory';
import { LocalDownloads } from './model/LocalDownloads';
import { LocalModels } from './model/LocalModels';
import { ModelInUse } from './model/ModelInUse';
import { ModelList } from './model/ModelList';
import { ProviderKey } from './model/ProviderKey';
import { errorText, isolate, modelLabel, sameModelId } from './model/modelText';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Memory for models, read from the PC only while "How this works" is open. */
function LocalMemory() {
    const t = useT();
    const status = useLocalModelStatus(false);
    const s = status.data;
    const memory = s?.memory ? isolate(`${s.memory.total_gb} GB (${s.memory.source})`) : s?.memory_error;
    if (!memory) return null;
    return <Text role="caption" tone="muted">{t('settings.model.memory', { memory })}</Text>;
}

// The Add provider tab's value; a provider's id is never this.
const ADDING = '+add';

export default function Model({ provider: requested }: { provider?: string }) {
    const pc = useNeedsPc();
    const t = useT();
    const demo = useInDemo();
    // The PC serves its provider list (with key details) only to itself; a paired phone isn't asked.
    const providersQuery = useProviders();
    const activeQuery = useActiveModel();
    const systemStatus = useSystemStatus();
    const select = useSelectModel();
    const localModels = useLocalModels(true);
    const [picked, setPicked] = useState<ProviderId | null>(null);
    const [howOpen, setHowOpen] = useState(false);
    const [switched, setSwitched] = useState<string | null>(null);
    const [inUseRow, setInUseRow] = useState<ProviderModel | null>(null);
    // A picked model its provider no longer serves, waiting for its own Use button; `where` is the control it was picked in.
    const [held, setHeld] = useState<{ model: string; where: 'list' | 'select' } | null>(null);
    // A dev scene opens on Add provider.
    const addSeed = useContext(SeedAddProvider);
    const [adding, setAdding] = useState(addSeed != null || requested === ADDING);
    // A provider just added or removed, said on the card the pane moves to.
    const [providerNote, setProviderNote] = useState<string | null>(null);
    const [removeRefused, setRemoveRefused] = useState(false);
    const remove = useRemoveProvider();
    const removeRouteRefused = useDeviceRefused('DELETE', ENDPOINTS.provider);
    const { ask, sheet } = useConfirmSheet();

    const providers = providersQuery.data?.providers;
    const active = activeQuery.data;
    const asked = providers?.find((p) => p.id === requested)?.id;
    const chosen: ProviderId = picked ?? asked ?? active?.provider ?? 'local';
    // The question goes once the model in use or the provider viewed changes.
    const [askedOn, setAskedOn] = useState('');
    const on = `${chosen}|${active?.model ?? ''}`;
    if (on !== askedOn) {
        setAskedOn(on);
        setHeld(null);
    }
    const provider = providers?.find((p) => p.id === chosen) ?? null;
    const blocked = !!provider?.blocked;
    const connected = !!provider && !blocked && provider.configured;
    const local = provider?.id === 'local';
    const serverHung = !!systemStatus.data && !systemStatus.data.lemonade_running && !!systemStatus.data.lemonade_error;
    const lemonadeError = providersQuery.data?.lemonadeError;
    const away = useWaitsForPc();
    // A status read before the PC went away says nothing about the model server now.
    const serverDown = !away && ((!!systemStatus.data && !systemStatus.data.lemonade_running) || !!lemonadeError);
    const serverDetail = lemonadeError || (systemStatus.data && !systemStatus.data.lemonade_running ? systemStatus.data.lemonade_error : null);

    const modelsQuery = useProviderModels(chosen, connected);
    const models = modelsQuery.data?.models;
    const modelsError = useReadError(modelsQuery.error);
    const activeError = useReadError(activeQuery.error);
    const providersError = useReadError(providersQuery.error);
    const listedInUse = models?.find((m) => sameModelId(active?.model, m.id));
    if (listedInUse && listedInUse !== inUseRow) setInUseRow(listedInUse);

    const ready = (models ?? []).filter((m) => m.available !== false && m.downloaded);
    const inCollapsedView = (m: ProviderModel) => m.rank !== null || sameModelId(m.id, active?.model);
    const ranked = ready.filter(inCollapsedView);
    const choices = !connected ? [] : chosen === 'fireworks' && ranked.some((m) => m.rank !== null) ? ranked : ready;

    const switchTo = (model: string) => {
        setSwitched(null);
        select.mutate(model, {
            onSuccess: () => {
                const m = models?.find((x) => x.id === model);
                setSwitched(t('settings.model.switched', { name: isolate(m ? modelLabel(m) : modelLabel({ id: model })) }));
            },
        });
    };

    const pick = (v: string) => {
        setProviderNote(null);
        setRemoveRefused(false);
        remove.reset();
        if (v === ADDING) {
            setAdding(true);
            return;
        }
        setAdding(false);
        setPicked(v as ProviderId);
    };

    const onRemoveProvider = async () => {
        if (!provider) return;
        const { id, name } = provider;
        const sure = await ask({
            title: t('settings.providers.removeAsk', { name: isolate(name) }),
            body: [t('settings.providers.removeBody', { name: isolate(name) })],
            confirmLabel: t('settings.providers.remove'),
            cancelLabel: t('settings.models.keep'),
            danger: true,
        });
        if (!sure) return;
        setProviderNote(null);
        remove.mutate(id, {
            onSuccess: () => {
                setPicked('local');
                setProviderNote(t('settings.providers.removed', { name: isolate(name) }));
            },
            onError: (err) => {
                if (isPcRefusal(err)) setRemoveRefused(true);
            },
        });
    };

    const pcOnly = isPcRefusal(providersError);
    const loadError = pcOnly || !providersError ? null : errorText(providersError, t);
    const row = listedInUse ?? (sameModelId(inUseRow?.id, active?.model) ? inUseRow : null);

    return (
        <Stack gap="lg" paddingX="lg" paddingY="md">
            {serverDown ? <ModelServerDownNotice detail={serverDetail} inPane /> : null}
            <FeaturesChangedNotice />
            <AgentChoice inSettings />
            <ModelInUse
                active={active}
                readFailed={!!activeError}
                row={row}
                localModels={localModels.data?.models}
                waitingServer={serverHung}
                choices={choices}
                busy={select.isPending}
                providerLabel={provider ? providerName(t, provider) : undefined}
                asked={held?.where === 'select' ? held.model : null}
                onAsk={(model) => setHeld(model ? { model, where: 'select' } : null)}
                onSwitch={switchTo}
            />
            {select.isPending ? (
                <Row align="start" gap="sm">
                    <FirstLine role="caption">
                        <Spinner />
                    </FirstLine>
                    <Text role="caption" tone="muted">{t('settings.ctx.applying')}</Text>
                </Row>
            ) : null}
            {switched ? <Presence show kind="height"><Notice tone="success" message={switched} /></Presence> : null}
            {select.error ? <Presence show kind="height"><Notice tone="danger" message={errorText(select.error, t)} /></Presence> : null}

            <Stack gap="sm">
                {pcOnly ? <PcOnlyNotice testID="model-providers-pc-only" /> : null}
                {providers ? (
                    <PillTabs
                        accessibilityLabel={t('settings.model.whereRuns')}
                        tabs={[
                            ...providers.map((p) => ({
                                value: p.id,
                                label: providerName(t, p),
                                accessibilityLabel: providerNameFull(t, p),
                                icon: p.remote ? Cloud : Cpu,
                                hue: PLACE_HUES[p.remote ? 'cloud' : 'local'],
                                dot: p.remote && p.configured ? t('settings.key.connectedDot') : undefined,
                                locked: p.blocked ? { reason: t('settings.privacy.localOnlyBlocked') } : undefined,
                            })),
                            { value: ADDING, label: t('settings.providers.add'), icon: Plus },
                        ]}
                        value={adding ? ADDING : chosen}
                        onChange={pick}
                        testID="model-providers"
                    />
                ) : null}
            </Stack>

            {!providers && !loadError && !pcOnly ? (
                <PcLoading quiet label={serverHung ? t('settings.model.waitingServer') : t('settings.loading')} />
            ) : null}
            {loadError ? (
                <Presence show kind="height"><Notice tone="danger" message={loadError} action={{ label: t('settings.key.checkAgain'), onPress: () => void providersQuery.refetch() }} /></Presence>
            ) : null}

            {adding && providers ? (
                <SettingsAnchor name="add-provider">
                    <Card padding="md">
                        {demo ? (
                            <KeysNeedPc title={t('settings.providers.addTitle')} />
                        ) : (
                            <AddCloudProvider
                                taken={providers.map((p) => p.id)}
                                onAdded={(id, name) => {
                                    setAdding(false);
                                    setPicked(id);
                                    setProviderNote(t('settings.providers.added', { name: isolate(name) }));
                                }}
                            />
                        )}
                    </Card>
                </SettingsAnchor>
            ) : provider ? (
                <Card padding="md">
                    <Stack gap="md">
                        {providerNote ? <Presence show kind="height"><Notice tone="success" message={providerNote} testID="model-provider-note" /></Presence> : null}
                        {provider.remote && (provider.custom || provider.privacy_notice.trim()) ? <Presence show kind="height"><Notice tone="info" role="note" message={providerNotice(t, provider)} /></Presence> : null}
                        {provider.custom ? <Text role="caption" tone="muted">{t('settings.providers.unverified')}</Text> : null}
                        {provider.custom ? (
                            <Stack gap="sm">
                                {provider.host ? (
                                    <Stack gap="xs">
                                        <Text role="label" weight="medium" tone="secondary">{t('settings.providers.address')}</Text>
                                        <Text role="caption" tone="muted" selectable testID="model-provider-address">{isolate(provider.host)}</Text>
                                    </Stack>
                                ) : null}
                                {removeRouteRefused || removeRefused ? (
                                    <PcOnlyNotice testID="model-provider-remove-pc-only" />
                                ) : (
                                    <Button locked={pc}
                                        variant="secondary"
                                        icon={Trash2}
                                        label={t('settings.providers.remove')}
                                        busy={remove.isPending}
                                        disabled={remove.isPending}
                                        onPress={() => void onRemoveProvider()}
                                        testID="model-provider-remove"
                                    />
                                )}
                                {remove.error && !isPcRefusal(remove.error) ? (
                                    <Presence show kind="height"><Notice tone="danger" message={errorText(remove.error, t)} testID="model-provider-remove-error" /></Presence>
                                ) : null}
                            </Stack>
                        ) : null}
                        {blocked ? <Presence show kind="height"><Notice tone="danger" message={t('settings.privacy.localOnlyBlocked')} /></Presence> : null}
                        <Disclosure title={t('settings.model.howItWorks')} open={howOpen} onToggle={() => setHowOpen((o) => !o)}>
                            <Stack gap="sm">
                                <Text role="caption" tone="muted">{t('mobileApp.settings.model.lede')}</Text>
                                {local ? <Text role="caption" tone="muted">{providerNotice(t, provider)}</Text> : null}
                                {local ? <Text role="caption" tone="muted">{t('settings.model.devices')}</Text> : null}
                                {local ? <LocalMemory /> : null}
                            </Stack>
                        </Disclosure>
                        {provider.remote && !provider.custom && !connected ? (
                            <Stack gap="sm">
                                <Text role="label" weight="medium" tone="secondary">{t('settings.model.prices')}</Text>
                                <CloudPrices provider={provider.id} />
                            </Stack>
                        ) : null}
                        {provider.remote && !blocked ? (
                            <SettingsAnchor name="cloud-key">
                                {demo ? <KeysNeedPc title={t('settings.key.title')} /> : <ProviderKey key={provider.id} provider={provider} connected={connected} />}
                            </SettingsAnchor>
                        ) : null}
                        {isPcRefusal(modelsError) ? (
                            <PcOnlyNotice testID="model-list-pc-only" />
                        ) : modelsError ? (
                            <Presence show kind="height"><Notice tone="danger" message={errorText(modelsError, t)} /></Presence>
                        ) : null}
                        {local && connected ? <LocalDownloads /> : null}
                        {connected ? (
                            <SettingsAnchor name="models-on-pc">
                                <ModelList
                                    provider={provider.id}
                                    remote={!!provider.remote}
                                    providerLabel={providerName(t, provider)}
                                    models={models}
                                    activeModel={active?.model}
                                    switching={select.isPending ? (select.variables ?? null) : null}
                                    asked={held?.where === 'list' ? held.model : null}
                                    onAsk={(model) => setHeld(model ? { model, where: 'list' } : null)}
                                    onUse={switchTo}
                                    onRefresh={() => void modelsQuery.refetch()}
                                />
                            </SettingsAnchor>
                        ) : null}
                        {local && connected ? <LocalModels /> : null}
                        {local && connected ? <GpuMemory /> : null}
                        {provider.remote ? <CloudSpending /> : null}
                    </Stack>
                </Card>
            ) : null}
            {sheet}
        </Stack>
    );
}
