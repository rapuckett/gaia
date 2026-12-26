// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import { PLACE_HUES, sameListedModel } from '@webui/components/modelMeta';
import { isolate } from '@webui/i18n/registry';
import { needsCloudConsent } from '@webui/utils/cloudConsent.core';
import { GATEWAY_PROVIDER, providerName, providerNotice, runModeOfProvider } from '@webui/utils/providerText';

import type { ProviderModel, RunMode as Mode, RunModeId } from '@/api/client.types';
import { isPcAwayError } from '@/api/errors';
import { useActiveModel, useActiveRuns, useChangeRunMode, useIsFastAgent, useProviderLists, useProviders, useRunModes, type ProviderRow, type RunModeChange } from '@/data';
import { useRunModeSheet } from '@/features/composer/RunModeChip';
import { isLost, LostModelNotice } from '@/features/model/LostModelNotice';
import { MODE_ICONS, modeShown } from '@/features/composer/runModes';
import { offlineEngineAvailable } from '@/features/offline/offlineStore';
import { PhoneRunModeCard } from '@/features/offline/PhoneRunModeCard';
import { PcVoiceGroup } from '@/features/voice/PcVoiceGroup';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { describeHttpFailure, serverText, useT } from '@/i18n/useT';
import { useWaitsForPc } from '@/state/pcReach';
import { Badge, Card, Icon, Notice, Row, Select, SmallButton, Spinner, Stack, Text, Presence, useTheme } from '@/ui';
import { hueColor } from '@/ui/lists/ChatIcon';
import { RotateCcw } from '@/ui/icons';

import { openSettings } from '../openSettings';
import { isPcRefusal, PcOnlyNotice } from '../PcOnlyNotice';
import { reasonFreeWith } from './model/agentText';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { joinLines } from '@/ui/text/catalogForms';

const FULL_AGENT_ONLY = new Set(['speech_to_text', 'images']);
/** The PC's speech and voice models, grouped by capability, not by model id. */
const PC_VOICE_CAPS = new Set(['speech_to_text', 'read_aloud']);

/** Local models a mode can run now: downloaded, and runnable on this PC. */
function usable(m: ProviderModel, remote: boolean): boolean {
    return m.available !== false && (remote || m.downloaded);
}

/** Settings › Run mode: the PC's modes (Local, AMD LLM Gateway, Cloud), then, in a build with the engine, the models on this phone, which need no PC. */
export default function RunMode() {
    return <PcRunModes after={offlineEngineAvailable() ? <PhoneRunModeCard /> : null} />;
}

/** The PC's modes, each one's chat model, what stays on the PC, and Reset to defaults. */
function PcRunModes({ after }: { /** The card that follows the PC's, shown whatever state the PC is in. */ after: ReactNode }) {
    const pc = useNeedsPc();
    const t = useT();
    const { colors } = useTheme();
    const modes = useRunModes();
    const modesError = useReadError(modes.error);
    const away = useWaitsForPc();
    const providers = useProviders();
    const rows = providers.data?.providers;
    const lists = useProviderLists(rows);
    const active = useActiveModel().data;
    const menu = useRunModeSheet();
    const turnRunning = (useActiveRuns().data?.session_ids.length ?? 0) > 0;
    const change = useChangeRunMode();
    const isFastAgent = useIsFastAgent();
    const [failed, setFailed] = useState<{ mode: RunModeId; error: Error } | null>(null);
    // "Use Cloud" from a local model waits here on the provider's privacy notice.
    const [askCloud, setAskCloud] = useState<{ model: string; provider: ProviderRow; change: RunModeChange } | null>(null);

    const send = (next: RunModeChange) => {
        setFailed(null);
        setAskCloud(null);
        change.mutate(next, { onError: (error) => setFailed({ mode: next.mode, error }) });
    };

    /** A change that would move chat to the cloud asks first, as the composer's menu does. */
    const sendAfterConsent = (next: RunModeChange, model: string, provider: ProviderRow | undefined) => {
        if (provider && needsCloudConsent(provider, active, model, askCloud?.model)) {
            setAskCloud({ model, provider, change: next });
            return;
        }
        send(next);
    };

    if (modesError && !modes.data) {
        const line = { text: t.compose((say) => say('runMode.settings.loadFailed', { reason: reasonFreeWith(modes.error, say) })), detail: serverText(modes.error) };
        return (
            <Stack gap="lg" padding="lg">
                {isPcRefusal(modes.error) ? (
                    <PcOnlyNotice testID="run-mode-pc-only" />
                ) : (
                    <Notice tone="danger" message={line.text} detail={line.detail} action={{ label: t('runMode.settings.retry'), onPress: () => void modes.refetch() }} testID="run-mode-load-error" />
                )}
                {after}
            </Stack>
        );
    }
    if (!modes.data) {
        return (
            <Stack padding="lg" gap="lg">
                <PcLoading role="body" tone="secondary" label={t('settings.loading')} />
                {after}
            </Stack>
        );
    }

    const card = (mode: Mode) => {
        // The gateway shows only where this network reaches it, or while it is in use.
        if (!modeShown(mode.id, rows ?? [], mode.active ? mode.id : null)) return null;
        const cloud = mode.id !== 'local';
        const gateway = mode.id === 'gateway';
        const keyProvider = gateway ? GATEWAY_PROVIDER : 'fireworks';
        const own = (rows ?? []).filter((p) => runModeOfProvider(p) === mode.id);
        const blocked = cloud && own.some((p) => p.blocked);
        const connected = own.filter((p) => !p.remote || p.configured);
        const needsKey = cloud && !blocked && !!rows && connected.length === 0;
        // A key is saved but found no models: rejected, or the provider is listing none.
        const keyNotWorking = needsKey && own.some((p) => p.key_source);
        const modeLists = lists.filter((l) => runModeOfProvider(l.provider) === mode.id);
        const choices = modeLists.map((l) => ({ ...l, models: (l.data?.models ?? []).filter((m) => usable(m, cloud)) }));
        const current = choices.flatMap((l) => l.models).find((m) => sameListedModel(mode.chat.model, m.id));
        const listsLoaded = modeLists.length > 0 && modeLists.every((l) => l.data && !l.error);
        const notDownloaded = !cloud && listsLoaded && !current;
        const canUse = !blocked && !needsKey && !notDownloaded;
        const chatProvider = cloud ? rows?.find((p) => p.id === mode.chat.provider) : undefined;
        const provider = mode.chat.provider_name ?? (chatProvider ? providerName(t, chatProvider) : mode.chat.provider);
        const busy = change.isPending;
        const working = busy && change.variables?.mode === mode.id;
        const optionLabel = (m: ProviderModel) => {
            const base = m.display_name || m.id.slice(m.id.lastIndexOf('/') + 1);
            const tags = [m.backend_untested && t.bare('setup.label.untestedBackend'), m.experimental && t.bare('setup.label.experimental')].filter(Boolean);
            const name = joinLines([base, ...tags.filter((x): x is string => !!x)], ' · ');
            const label = m.rank ? t.bare('runMode.settings.recommended', { name }) : m.tight ? t.bare('runMode.settings.tight', { name }) : name;
            return cloud && choices.length > 1 ? `${providerName(t, choices.find((l) => l.models.includes(m))!.provider)} · ${label}` : label;
        };
        const options = choices.flatMap((l) => l.models.map((m) => ({ value: m.id, label: optionLabel(m) })));
        const err = failed?.mode === mode.id ? failed.error : null;
        const errLine = err && !isPcRefusal(err) ? describeHttpFailure(err, t) : null;
        const settingsOf = (target: string) => openSettings('model', undefined, 'mode', undefined, target);
        const capRow = (c: Mode['capabilities'][number]) => {
            const fastAgentOff = isFastAgent && FULL_AGENT_ONLY.has(c.id);
            const keywordDocs = isFastAgent && c.id === 'documents';
            const unavailable = fastAgentOff ? 'fast_agent' : c.unavailable;
            const cloudNote = !fastAgentOff && !keywordDocs ? c.cloud_note : null;
            return (
                <Stack key={c.id} gap="xs" testID={`run-mode-cap-${mode.id}-${c.id}`}>
                    <Text role="label" weight="medium" tone="secondary">
                        {t(`runMode.cap.${c.id}`)}
                    </Text>
                    <Row gap="sm" align="center" wrap>
                        <Text role="body" tone={!keywordDocs && (unavailable || !c.model) ? 'muted' : 'primary'}>
                            {keywordDocs
                                ? t('runMode.documents.keywordOnly')
                                : unavailable || !c.model
                                  ? t(`runMode.unavailable.${unavailable ?? 'platform'}`)
                                  : joinLines([t('runMode.settings.onThisPc'), isolate(c.display_name ?? c.model, 'ltr')], ' · ')}
                        </Text>
                        {c.settings && !unavailable ? (
                            <SmallButton variant="plain" label={t('runMode.settings.change')} accessibilityLabel={`${t('runMode.settings.change')}: ${t(`runMode.cap.${c.id}`)}`} onPress={() => openSettings(c.settings!, undefined, 'mode')} />
                        ) : null}
                    </Row>
                    {cloudNote ? (
                        <Text role="caption" tone="muted">
                            {t(`runMode.cloudWhy.${cloudNote}`, { provider })}
                        </Text>
                    ) : null}
                </Stack>
            );
        };
        const voiceCaps = mode.capabilities.filter((c) => PC_VOICE_CAPS.has(c.id));
        return (
            <Card key={mode.id} testID={`run-mode-card-${mode.id}`}>
                <Stack gap="md">
                    <Row gap="sm" align="center" wrap>
                        <Row gap="xs" align="center">
                            <Icon icon={MODE_ICONS[mode.id]} size="sm" color={hueColor(colors, PLACE_HUES[mode.id])} />
                            <Text role="title" weight="semibold" accessibilityRole="header">
                                {t(`runMode.${mode.id}`)}
                            </Text>
                            {mode.active && !active?.lost ? <Badge label={t('runMode.settings.inUse')} tone="accent" /> : null}
                        </Row>
                        <Row gap="xs" wrap>
                            {!mode.active ? (
                                <SmallButton locked={pc}
                                    variant="primary"
                                    label={t(`runMode.settings.use.${mode.id}`)}
                                    disabled={!canUse || turnRunning || busy}
                                    onPress={() => sendAfterConsent({ kind: 'select', mode: mode.id }, mode.chat.model, chatProvider)}
                                    testID={`run-mode-use-${mode.id}`}
                                />
                            ) : null}
                            <SmallButton locked={pc}
                                variant="plain"
                                icon={RotateCcw}
                                label={t('runMode.settings.reset')}
                                accessibilityLabel={mode.chat.customized ? `${t('runMode.settings.reset')}. ${t('runMode.settings.resetTitle', { name: isolate(mode.chat.default_display_name, 'ltr') })}` : `${t('runMode.settings.reset')}. ${t('runMode.settings.resetNothing')}`}
                                disabled={!mode.chat.customized || busy || (mode.active && turnRunning)}
                                onPress={() => send({ kind: 'reset', mode: mode.id })}
                                testID={`run-mode-reset-${mode.id}`}
                            />
                        </Row>
                    </Row>
                    <Text role="body" tone="secondary">
                        {t(`runMode.${mode.id}Note`)}
                    </Text>
                    {blocked ? (
                        <Presence show kind="height"><Notice tone="warning" role="status" message={t('settings.privacy.localOnlyBlocked')} action={{ label: t('runMode.settings.openPrivacy'), onPress: () => openSettings('privacy') }} testID="run-mode-blocked" /></Presence>
                    ) : null}
                    {needsKey ? (
                        <Presence show kind="height">
                            <Notice
                                tone="warning"
                                role="status"
                                message={t(gateway ? 'runMode.settings.gatewayNotConnected' : keyNotWorking ? 'runMode.settings.keyNotWorking' : 'runMode.settings.needsKey')}
                                action={{
                                    label: t(gateway ? 'runMode.settings.connect' : keyNotWorking ? 'runMode.settings.checkKey' : 'runMode.settings.addKey'),
                                    onPress: () => openSettings('model', 'cloud-key', 'mode', undefined, keyProvider),
                                }}
                                testID="run-mode-needs-key"
                            />
                        </Presence>
                    ) : null}
                    {notDownloaded ? (
                        <Presence show kind="height">
                            <Notice
                                tone="warning"
                                role="status"
                                message={t('runMode.settings.notDownloaded', { name: isolate(mode.chat.display_name, 'ltr') })}
                                action={{ label: t('runMode.settings.download'), onPress: () => settingsOf('local') }}
                                testID="run-mode-not-downloaded"
                            />
                        </Presence>
                    ) : null}
                    {modeLists
                        .filter((l) => l.error && !(away && isPcAwayError(l.error)))
                        .map((l) => {
                            const line = describeHttpFailure(l.error, t);
                            return <Notice key={l.provider.id} tone="danger" message={line.text} detail={line.detail} />;
                        })}
                    {askCloud && askCloud.change.mode === mode.id ? (
                        <Presence show kind="height">
                            <Notice
                                tone="info"
                                message={providerNotice(t, askCloud.provider)}
                                action={{ label: t('modelMenu.useModel', { name: isolate(mode.chat.display_name, 'ltr') }), onPress: () => sendAfterConsent(askCloud.change, askCloud.model, askCloud.provider), locked: pc }}
                                onDismiss={() => setAskCloud(null)}
                                dismissLabel={t('modelMenu.cancel')}
                                testID={`run-mode-consent-${mode.id}`}
                            />
                        </Presence>
                    ) : null}
                    {err && isPcRefusal(err) ? <PcOnlyNotice testID={`run-mode-pc-only-${mode.id}`} /> : null}
                    {errLine ? <Presence show kind="height"><Notice tone="danger" message={errLine.text} detail={errLine.detail} testID={`run-mode-error-${mode.id}`} /></Presence> : null}
                    <Stack gap="xs">
                        {options.length > 0 ? (
                            <Select locked={pc}
                                label={t('runMode.settings.chat')}
                                value={current?.id}
                                placeholder={t.bare('runMode.settings.notListed', { name: mode.chat.display_name })}
                                options={options}
                                disabled={busy || (mode.active && turnRunning)}
                                onChange={(chat) => {
                                    if (sameListedModel(mode.chat.model, chat)) return;
                                    const next: RunModeChange = { kind: 'update', mode: mode.id, chat };
                                    // Only the mode in use moves the chat now; another mode's pick is just saved.
                                    if (mode.active) sendAfterConsent(next, chat, chatProvider);
                                    else send(next);
                                }}
                                testID={`run-mode-chat-${mode.id}`}
                            />
                        ) : (
                            <Stack gap="xs">
                                <Text role="label" weight="medium" tone="secondary">
                                    {t('runMode.settings.chat')}
                                </Text>
                                <Text role="body" dir="ltr">
                                    {mode.chat.display_name}
                                </Text>
                            </Stack>
                        )}
                        <Row>
                            <SmallButton variant="plain" label={t('runMode.settings.moreModels')} onPress={() => settingsOf(cloud ? (connected[0]?.id ?? keyProvider) : 'local')} testID={`run-mode-more-${mode.id}`} />
                        </Row>
                        {working ? <Spinner size="sm" /> : null}
                    </Stack>
                    {mode.capabilities.filter((c) => !PC_VOICE_CAPS.has(c.id)).map(capRow)}
                    {voiceCaps.length > 0 ? <PcVoiceGroup testID={`run-mode-pc-voice-${mode.id}`}>{voiceCaps.map(capRow)}</PcVoiceGroup> : null}
                </Stack>
            </Card>
        );
    };

    return (
        <Stack gap="lg" padding="lg">
            <Text role="body" tone="secondary">
                {t('runMode.settings.lede')}
            </Text>
            <Presence show={isLost(active)}>{isLost(active) ? <LostModelNotice active={active} onPick={() => menu.setOpen(true)} testID="run-mode-lost" /> : null}</Presence>
            {menu.sheet}
            {turnRunning ? (
                <Text role="label" tone="secondary" testID="run-mode-turn-running">
                    {t('runMode.settings.turnRunning')}
                </Text>
            ) : null}
            {modes.data.modes.map(card)}
            {after}
        </Stack>
    );
}
