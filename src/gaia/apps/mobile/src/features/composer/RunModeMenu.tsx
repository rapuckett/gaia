// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { View } from 'react-native';

import { isDownloading, modelState, PLACE_HUES, sameListedModel } from '@webui/components/modelMeta';
import { isolate } from '@webui/i18n/registry';
import { lostModelShort } from '@webui/utils/lostModel';
import { needsCloudConsent } from '@webui/utils/cloudConsent.core';
import { providerName, providerNotice, runModeOfProvider } from '@webui/utils/providerText';

import type { ProviderModel, RunModeId, RunModesView } from '@/api/client.types';
import { useActiveModel, useChangeRunMode, useDownloadModel, useProviderModels, useProviders, useRunModes, useSelectModel, type ProviderRow } from '@/data';
import { offlineEngineAvailable } from '@/features/offline/offlineStore';
import type { OfflineModelKey } from '@/features/offline/modelFiles';
import { isLost, LostModelNotice } from '@/features/model/LostModelNotice';
import { useLowDiskDownload } from '@/features/model/useLowDiskDownload';
import { PhoneModelGroup } from '@/features/offline/PhoneModelGroup';
import { openSettings } from '@/features/settings/openSettings';
import { useReadError } from '@/features/states/WaitsForPc';
import { hasTailnetRoute, useActiveConnection } from '@/features/pairing/routes';
import { usePcName } from '@/features/unreachable/usePcName';
import { useGaiaClient } from '@/data/GaiaClientProvider';
import { useWaitsForPc } from '@/state/pcReach';
import { describeHttpFailure, technicalDetail, useT, type Translate } from '@/i18n/useT';
import { Badge, Button, Divider, Icon, IconButton, ListRow, Ltr, Notice, Pressable, ProgressLine, Row, Sheet, Spinner, Stack, StatusDot, Swap, Text, useTheme, FirstLine, Presence, PRESSABLE_MIN_SIZE } from '@/ui';
import { hueColor } from '@/ui/lists/ChatIcon';
import { Check, ChevronDown, ChevronRight, Info, KeyRound, SlidersHorizontal } from '@/ui/icons';
import { joinLines } from '@/ui/text/catalogForms';

import { missedPoll, newStartWatch } from './downloadStart.core';
import { modelDetails } from './modelDetails';
import { ModelsWait } from './ModelsWait';
import { ReadFailed } from './ReadFailed';
import { activeRunMode, MODE_ICONS, modeShown, RUN_MODES, shownInPhoneMenus } from './runModes';
import { useColumnIndent } from './sheetColumn';

/** The id without its provider prefix or catalogue path, when the PC gave no friendly name. */
export function modelLabel(m: Pick<ProviderModel, 'id' | 'display_name'>): string {
    return m.display_name || m.id.slice(m.id.lastIndexOf('/') + 1);
}

const sameModel = (a: string | null | undefined, b: string | null | undefined) =>
    !!a && !!b && a.toLowerCase().replace(/^user\./, '') === b.toLowerCase().replace(/^user\./, '');


/** A mode or model picked while a reply runs, used from the next message; named as the chip names it. */
export interface QueuedPick {
    model: string;
    name: string;
    mode: RunModeId;
}

export interface SwitchNotice {
    message: string;
    /** The PC's own words, shown on their own line. */
    detail?: string;
}

/** The sentence names the model; the PC's reason goes on its own line. */
export function switchAfterFailed(model: string, err: unknown, t: Translate): SwitchNotice {
    return { message: t('mobileApp.error.switchAfterDownloadFailed', { model: isolate(model, 'ltr') }), detail: technicalDetail(err) };
}

/** A model row; `provider` is null for a model on the PC. */
type RowFn = (m: ProviderModel, provider: ProviderRow | null) => ReactElement;

/** Whether an open list draws the model in use with its own check, and whether as its first row. */
type Holds = 'first' | 'shown' | null;

/** One remote provider's models under its mode; Fireworks shows its ranked models until "Show all". */
function CloudGroup({ provider, open, row, showAll, onShowAll, kept, toSettings, heading, onFailure, saidAlready, inUse, onHolds }: {
    provider: ProviderRow;
    /** Cloud names each provider; the gateway is its own mode, so needs no heading. */
    heading: boolean;
    open: boolean;
    row: RowFn;
    showAll: boolean;
    onShowAll: () => void;
    kept: (id: string) => boolean;
    toSettings: (provider: string) => void;
    /** Reports this list's failure (null once gone), so lists failing alike say it once. */
    onFailure: (provider: string, text: string | null) => void;
    saidAlready: (text: string) => boolean;
    inUse: (id: string) => boolean;
    onHolds: (provider: string, holds: Holds) => void;
}) {
    const t = useT();
    const { space } = useTheme();
    const list = useProviderModels(provider.blocked || !provider.configured ? undefined : provider.id, open);
    const blocked = provider.blocked || !!list.data?.blocked;
    const models = (list.data?.models ?? []).filter((m) => m.available !== false);
    const collapsed = provider.id === 'fireworks' && !showAll && models.some((m) => m.rank !== null);
    const shown = collapsed ? models.filter((m) => m.rank !== null || kept(m.id)) : models;
    const keyed = !!provider.key_source;
    const error = useReadError(list.error);
    const failure = error ? describeHttpFailure(error, t).text : null;
    const listed = blocked || !provider.configured || error ? [] : shown;
    const holds: Holds = listed[0] && inUse(listed[0].id) ? 'first' : listed.some((m) => inUse(m.id)) ? 'shown' : null;
    useEffect(() => {
        onHolds(provider.id, holds);
        return () => onHolds(provider.id, null);
    }, [provider.id, holds, onHolds]);
    useEffect(() => {
        onFailure(provider.id, failure);
        return () => onFailure(provider.id, null);
    }, [provider.id, failure, onFailure]);
    return (
        <Stack gap="xs" testID={`model-group-${provider.id}`}>
            {heading ? (
                <Text role="label" weight="semibold" tone="secondary">
                    {providerName(t, provider)}
                </Text>
            ) : null}
            {blocked ? (
                <Text role="caption" tone="danger" testID={`model-blocked-${provider.id}`}>
                    {t('settings.privacy.localOnlyBlocked')}
                </Text>
            ) : !provider.configured ? (
                <View style={{ marginHorizontal: -space.lg }}>
                    <ListRow
                        title={t(keyed ? 'runMode.settings.checkKey' : 'modelMenu.addKey')}
                        subtitle={keyed ? t('modelMenu.replaceInSettings') : t('modelMenu.connectInSettings', { provider: providerName(t, provider) })}
                        subtitleLines={3}
                        leading={<Icon icon={KeyRound} size="sm" tone="secondary" scaled />}
                        onPress={() => toSettings(provider.id)}
                        testID={`model-menu-key-${provider.id}`}
                    />
                </View>
            ) : error ? (
                saidAlready(failure!) ? null : <ReadFailed error={error} />
            ) : list.isPending ? (
                <ModelsWait open={open} />
            ) : list.isSuccess && models.length === 0 ? (
                <Text role="caption" tone="secondary">
                    {t('modelMenu.noModels')}
                </Text>
            ) : (
                shown.map((m) => row(m, provider))
            )}
            {!blocked && collapsed && models.some((m) => m.rank === null && !kept(m.id)) ? (
                <View style={{ marginHorizontal: -space.lg }}>
                    <ListRow title={t('settings.model.showAll')} onPress={onShowAll} testID={`model-show-all-${provider.id}`} />
                </View>
            ) : null}
        </Stack>
    );
}

/** Whether the chat model of the Cloud or Gateway mode is one its provider no longer serves. */
function useChatGone(modes: RunModesView['modes'] | undefined, providers: ProviderRow[] | undefined, open: boolean) {
    const gone = (mode: RunModeId) => {
        const chat = modes?.find((m) => m.id === mode)?.chat;
        const provider = providers?.find((p) => p.id === chat?.provider && p.configured && !p.blocked);
        return { chat, id: provider?.id };
    };
    const cloud = gone('cloud');
    const gateway = gone('gateway');
    const cloudList = useProviderModels(cloud.id, open);
    const gatewayList = useProviderModels(gateway.id, open);
    return (mode: RunModeId) => {
        const [{ chat }, list] = mode === 'cloud' ? [cloud, cloudList] : [gateway, gatewayList];
        return !!chat && !!list.data?.models.some((m) => m.provider_missing && sameListedModel(chat.model, m.id));
    };
}

export interface RunModeMenuProps {
    /** This chat's cloud cost, shown under the Cloud row when the composer row has no room for it. */
    spendLine?: string | null;
    open: boolean;
    onClose: () => void;
    /** A reply is running: a mode or model picked now is used from the next message. */
    turnRunning: boolean;
    /** The model picked while a reply ran. */
    queued: QueuedPick | null;
    onQueue: (pick: QueuedPick | null) => void;
    /** Why the switch after a download failed; the chip shows a warning while it is set. */
    switchError: SwitchNotice | null;
    onSwitchError: (message: string | null, detail?: string) => void;
    /** Opens with these modes' model lists shown (developer gallery). */
    initialExpanded?: RunModeId[];
    /** Starts with this row's facts open (developer gallery). */
    initialInfoRow?: string;
    /** Shows this row as being switched to (developer gallery). */
    forceSwitching?: string;
    /** A model picked before it was on the PC, switched to once its download ends; held by the chip so it outlives the sheet. */
    pickAfterDownload: string | null;
    onPickAfterDownload: (model: string | null) => void;
    /** Picks this mode once the sheet has its data, as a tap on its row would (developer gallery). */
    initialPick?: RunModeId;
    /** The "On this phone" group, shown only in a build with the on-device engine. */
    phone?: PhonePlace;
}

/** Where the chat is and what crossing places does; the menu itself never moves a chat between places. */
export interface PhonePlace {
    /** The on-device model the chat runs on; null while it runs on the PC. */
    current: OfflineModelKey | null;
    /** A downloaded on-device model was chosen. */
    onChoose: (key: OfflineModelKey) => void;
    /** Runs before any PC model or mode is chosen; `go` makes the choice (a cross from the phone asks first). */
    beforePc?: (go: () => void) => void;
}

/** Where GAIA runs: Local, AMD LLM Gateway or Cloud, each mode's models, and the way to Settings › Run mode. */
export function RunModeMenu({ spendLine, open, onClose, turnRunning, queued, onQueue, switchError, onSwitchError, initialExpanded, initialInfoRow, forceSwitching, pickAfterDownload, onPickAfterDownload, initialPick, phone }: RunModeMenuProps) {
    const t = useT();
    const pcMissing = useGaiaClient() === null;
    const onPhone = !!phone && phone.current !== null;
    const phoneShown = !!phone && offlineEngineAvailable();
    const gate = (go: () => void) => (phone?.beforePc ? phone.beforePc(go) : go());
    const { colors, space } = useTheme();
    const indent = useColumnIndent();
    const active = useActiveModel().data;
    const providerList = useProviders();
    const providers = providerList.data?.providers;
    const modes = useRunModes(open);
    const select = useSelectModel();
    const change = useChangeRunMode();
    const { sendAsking, sheet } = useLowDiskDownload();
    const download = useDownloadModel(sendAsking);
    const local = useProviderModels('local', open || pickAfterDownload !== null);
    const away = useWaitsForPc();
    const pc = usePcName();
    const connection = useActiveConnection();
    const modesError = useReadError(modes.error);
    const chatGone = useChatGone(modes.data?.modes, providers, open);
    const providersError = useReadError(providerList.error);
    const localError = useReadError(local.error);
    const [listFailures, setListFailures] = useState<Record<string, string | null>>({});
    const onListFailure = useCallback((id: string, text: string | null) => setListFailures((x) => ((x[id] ?? null) === text ? x : { ...x, [id]: text })), []);
    const [listHolds, setListHolds] = useState<Record<string, Holds>>({});
    const onListHolds = useCallback((id: string, holds: Holds) => setListHolds((x) => ((x[id] ?? null) === holds ? x : { ...x, [id]: holds })), []);
    const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
    // A download asked for, waiting on the user's yes; `pick` switches to it once downloaded. `at` is the row it was asked on.
    const [askDownload, setAskDownload] = useState<{ model: ProviderModel; pick: boolean; at: 'mode' | 'row' } | null>(null);
    // A remote model or remote mode picked from a local model waits here on its provider's privacy notice.
    const [askCloud, setAskCloud] = useState<{ model: string; provider: ProviderRow; at: 'mode' | 'row'; mode: RunModeId } | null>(null);
    // A tapped model its provider no longer serves waits here for its own Use button.
    const [askGone, setAskGone] = useState<{ at: 'mode' | 'row'; mode: RunModeId; model: string; provider: string } | null>(null);
    const [expanded, setExpanded] = useState<Record<RunModeId, boolean>>({ local: false, gateway: false, cloud: false });
    const [showAll, setShowAll] = useState(false);
    // The row whose facts are open; a phone has no hover, so each row has an info button.
    const [infoRow, setInfoRow] = useState<string | null>(initialInfoRow ?? null);
    const startWatch = useRef(newStartWatch());
    const [wasOpen, setWasOpen] = useState(false);
    // While the chat runs on this phone, no PC model is the one in use.
    const current = onPhone ? null : (queued?.model ?? active?.model);
    const switchingTo = select.isPending ? select.variables : forceSwitching;
    const busy = select.isPending || change.isPending;

    // A fresh open starts clean; reset while rendering, not in an effect.
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setError(null);
            setAskDownload(null);
            setAskCloud(null);
            setAskGone(null);
            setShowAll(false);
            setInfoRow(initialInfoRow ?? null);
            setExpanded({ local: !!initialExpanded?.includes('local'), gateway: !!initialExpanded?.includes('gateway'), cloud: !!initialExpanded?.includes('cloud') });
        }
    }

    const cloudProviders = providers?.filter((p) => p.remote) ?? [];
    const providersIn = (mode: RunModeId) => cloudProviders.filter((p) => runModeOfProvider(p) === mode);
    const localModels = (local.data?.models ?? []).filter((m) => m.available !== false);
    const chatOf = (mode: RunModeId) => modes.data?.modes.find((m) => m.id === mode)?.chat ?? null;
    // The mode new messages run in: a queued pick already counts.
    const activeMode = onPhone ? null : activeRunMode(active);
    const currentMode: RunModeId | null = onPhone ? null : (queued?.mode ?? activeMode);

    const finish = () => {
        setAskCloud(null);
        setAskDownload(null);
        setAskGone(null);
        onClose();
    };

    /** Holds a tapped model that is no longer served: it says so, and nothing switches. */
    const holdGone = (ask: NonNullable<typeof askGone>) => {
        setError(null);
        setAskCloud(null);
        setAskDownload(null);
        setAskGone(ask);
    };

    /** Switch to *model* (named *name*, in *mode*): queued while a reply runs, else now. */
    const choose = (model: string, name: string, mode: RunModeId, gone?: boolean) => gate(() => chooseNow(model, name, mode, gone));
    const chooseNow = (model: string, name: string, mode: RunModeId, gone = false) => {
        setError(null);
        // A model its provider no longer serves keeps the sheet up, so its row can say so.
        const done = gone ? () => setAskCloud(null) : finish;
        if (turnRunning) {
            onQueue(sameModel(model, active?.model) ? null : { model, name, mode });
            done();
            return;
        }
        select.mutate(model, {
            onSuccess: () => {
                onSwitchError(null);
                done();
            },
            onError: (err) => setError(describeHttpFailure(err, t)),
        });
    };

    /** The switch once a picked model has downloaded; its failure goes to the chip, which outlives the sheet. */
    const switchAfterDownload = (model: string, name: string) => {
        if (turnRunning) {
            onQueue(sameModel(model, active?.model) ? null : { model, name, mode: 'local' });
            return;
        }
        select.mutate(model, {
            onSuccess: () => onSwitchError(null),
            onError: (err) => {
                const failed = switchAfterFailed(name, err, t);
                onSwitchError(failed.message, failed.detail);
            },
        });
    };

    /** Nothing moves to the cloud until "Use {model}" under its provider's notice is pressed. */
    const consented = (model: string, provider: ProviderRow, at: 'mode' | 'row') => {
        if (needsCloudConsent(provider, active, model, askCloud?.model)) {
            setAskDownload(null);
            setAskCloud({ model, provider, at, mode: runModeOfProvider(provider) });
            return false;
        }
        setAskCloud(null);
        return true;
    };

    const chooseCloud = (model: string, name: string, provider: ProviderRow, gone?: boolean) => {
        if (consented(model, provider, 'row')) choose(model, name, runModeOfProvider(provider), gone);
        else setAskGone(null);
    };

    const listedLocal = (id: string | undefined) => (id ? localModels.find((m) => sameListedModel(id, m.id)) : undefined);

    /** Switch to *mode* on its chat model; whatever stands in the way shows in its open list. `confirmed` comes from a Use button. */
    const pickMode = (mode: RunModeId, confirmed = false) => {
        if (mode === currentMode && !active?.lost) {
            finish();
            return;
        }
        setError(null);
        if (!confirmed) setAskGone(null);
        // Picking Local drops a cloud question still waiting.
        if (mode === 'local') setAskCloud(null);
        setExpanded((x) => ({ ...x, [mode]: true }));
        const chat = chatOf(mode);
        if (!chat) return;
        if (mode === 'local') {
            const hit = listedLocal(chat.model);
            if (!hit) {
                if (localModels.length > 0) setError({ text: t('runMode.modelNotListed.local', { name: chat.display_name }) });
                return;
            }
            if (modelState(hit) === 'not_downloaded') {
                if (isDownloading(hit)) return;
                setAskCloud(null);
                setAskDownload({ model: hit, pick: true, at: 'mode' });
                return;
            }
        } else {
            const provider = providersIn(mode).find((p) => p.id === chat.provider);
            if (!provider || provider.blocked || !provider.configured) return;
            if (!confirmed && mode !== currentMode && chatGone(mode)) {
                holdGone({ at: 'mode', mode, model: chat.model, provider: provider.id });
                return;
            }
            if (!consented(chat.model, provider, 'mode')) {
                setAskGone(null);
                return;
            }
        }
        const done = mode !== 'local' && chatGone(mode) ? () => setAskCloud(null) : finish;
        gate(() => {
            if (turnRunning) {
                onQueue({ model: chat.model, name: chat.display_name, mode });
                done();
                return;
            }
            change.mutate(
                { kind: 'select', mode },
                {
                    onSuccess: done,
                    onError: (err) => setError(describeHttpFailure(err, t)),
                },
            );
        });
    };

    useEffect(() => {
        // Until the request answers, the row still reads "not downloaded".
        if (!pickAfterDownload || !local.data || download.isPending) return;
        const picked = pickAfterDownload;
        const m = local.data.models.find((x) => x.id === picked);
        if (!m) {
            onPickAfterDownload(null);
            onSwitchError(t('modelMenu.autoSwitch.gone', { name: picked }));
            return;
        }
        if (isDownloading(m)) {
            startWatch.current.polls = 0;
            return;
        }
        if (m.download_progress?.state === 'error') {
            onPickAfterDownload(null);
            onSwitchError(t('mobileApp.model.downloadFailedShort', { model: isolate(modelLabel(m), 'ltr') }), m.download_progress.message || undefined);
        } else if (m.download_progress?.state === 'complete' || modelState(m) !== 'not_downloaded') {
            onPickAfterDownload(null);
            onSwitchError(null);
            switchAfterDownload(m.id, modelLabel(m));
        } else if (missedPoll(startWatch.current, local.dataUpdatedAt)) {
            onPickAfterDownload(null);
            onSwitchError(t('modelMenu.autoSwitch.neverStarted', { name: modelLabel(m) }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [local.data, local.dataUpdatedAt, download.isPending, pickAfterDownload]);

    const startDownload = (m: ProviderModel, pick: boolean) => {
        setAskDownload(null);
        setError(null);
        onSwitchError(null);
        if (pick) {
            onPickAfterDownload(m.id);
            startWatch.current = newStartWatch();
        }
        download.mutate(m.id, {
            onSuccess: (sent) => {
                if (!sent) onPickAfterDownload(null);
            },
            onError: (err) => {
                onPickAfterDownload(null);
                setError(describeHttpFailure(err, t));
            },
        });
    };

    const downloadNotice = (m: ProviderModel, pick: boolean) => (
        <Notice
            tone="info"
            message={joinLines([
                m.size_gb ? t('modelMenu.downloadConfirm', { name: modelLabel(m), size: isolate(`${m.size_gb} GB`, 'ltr') }) : t('modelMenu.downloadConfirmNoSize', { name: modelLabel(m) }),
                ...(pick ? [t('modelMenu.switchWhenDone')] : []),
            ], ' ')}
            action={{ label: t('modelMenu.download'), onPress: () => startDownload(m, pick) }}
            onDismiss={() => setAskDownload(null)}
            dismissLabel={t('modelMenu.cancel')}
            testID={`model-download-confirm-${m.id}`}
        />
    );

    const cloudNotice = (ask: { model: string; provider: ProviderRow }, name: string, gone?: boolean) => (
        <Notice
            tone="info"
            message={providerNotice(t, ask.provider)}
            action={{ label: t('modelMenu.useModel', { name }), onPress: () => (askCloud?.at === 'mode' ? pickMode(askCloud.mode, true) : chooseCloud(ask.model, name, ask.provider, gone)) }}
            onDismiss={() => setAskCloud(null)}
            dismissLabel={t('modelMenu.cancel')}
            testID={`model-consent-${ask.model}`}
        />
    );

    const goneNotice = (provider: ProviderRow, name: string, testID: string, use?: () => void) => (
        <Notice
            tone="warning"
            message={t('failedTurn.providerMissing', { provider: providerName(t, provider), model: isolate(name, 'ltr') })}
            action={use ? { label: t('modelMenu.useModel', { name }), onPress: use, busy } : undefined}
            testID={testID}
        />
    );

    const row: RowFn = (m, provider) => {
        const remote = !!provider;
        const state = modelState(m);
        const downloading = isDownloading(m);
        const needsDownload = !remote && state === 'not_downloaded' && !sameModel(current, m.id);
        const name = modelLabel(m);
        const switching = sameModel(switchingTo, m.id);
        const tag = remote ? null : m.support === 'verified' ? t('setup.label.verified') : m.support === 'untested' ? t('setup.label.untested') : null;
        const backendTag = remote || !m.backend_untested ? null : t('setup.label.untestedBackend');
        const tagTone = m.support === 'verified' ? 'success' : 'warning';
        const goneTag = remote && m.provider_missing ? t('modelMenu.providerUnavailable') : null;
        const percent = Math.round(m.download_progress?.percent ?? 0);
        const status = remote ? null : downloading ? t('modelMenu.downloading', { percent }) : needsDownload ? t('modelMenu.notDownloaded') : state === 'loaded' ? t('modelStatus.state.loaded') : t('modelMenu.ready');
        // One muted line under the name: size · tag · status; the ring and the dot stand for their status.
        const meta = [!remote && m.size_gb ? isolate(`${m.size_gb} GB`, 'ltr') : null, downloading ? isolate(`${percent}%`, 'ltr') : state === 'loaded' && !remote ? null : status]
            .filter((x): x is string => !!x)
            .join(' · ');
        const picked = sameModel(current, m.id);
        const held = !!provider && askGone?.at === 'row' && askGone.model === m.id && askGone.provider === provider.id;
        const onPress =
            downloading || busy
                ? undefined
                : () => {
                      if (provider && m.provider_missing && !picked) {
                          holdGone({ at: 'row', mode: runModeOfProvider(provider), model: m.id, provider: provider.id });
                          return;
                      }
                      setAskGone(null);
                      onPickAfterDownload(null);
                      if (provider) chooseCloud(m.id, name, provider, !!m.provider_missing);
                      else if (needsDownload) {
                          setAskCloud(null);
                          setAskDownload({ model: m, pick: true, at: 'row' });
                      } else choose(m.id, name, 'local');
                  };
        return (
            <Stack key={`${provider?.id ?? 'local'}:${m.id}`} gap="xs">
                {/* The info button lies over the first line's end, so every line below has the full width. */}
                <View style={{ marginStart: -(space.lg + indent), marginEnd: -space.lg, backgroundColor: picked ? colors.bgActive : 'transparent' }}>
                    <Pressable
                        onPress={onPress}
                        disabled={!onPress}
                        dimmed={false}
                        aria-selected={picked}
                        accessibilityLabel={[name, !remote && m.size_gb ? isolate(`${m.size_gb} GB`, 'ltr') : null, tag, backendTag, goneTag, status].filter(Boolean).join(', ')}
                        testID={`model-row-${m.id}`}
                    >
                        <View style={{ paddingStart: space.lg + indent, paddingEnd: space.lg, paddingVertical: space.md, minHeight: 48 }}>
                            <Row align="start">
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text role="ui" weight={picked ? 'semibold' : 'medium'} numberOfLines={2}>
                                        {name}
                                    </Text>
                                </View>
                                {switching || picked ? (
                                    <View style={{ marginStart: space.xs }}>
                                        <FirstLine role="ui">{switching ? <Spinner size="sm" /> : <Icon icon={Check} size="sm" tone="accent" scaled />}</FirstLine>
                                    </View>
                                ) : null}
                                {/* The info button's target, less the row's own end padding. */}
                                <View style={{ width: PRESSABLE_MIN_SIZE - space.lg }} />
                            </Row>
                            {tag || backendTag || goneTag ? (
                                <Row gap="xs" align="center" wrap>
                                    {tag ? <Badge label={tag} tone={tagTone} /> : null}
                                    {backendTag ? <Badge label={backendTag} tone="warning" /> : null}
                                    {goneTag ? <Badge label={goneTag} tone="warning" /> : null}
                                </Row>
                            ) : null}
                            {meta || downloading || (state === 'loaded' && !remote) ? (
                                <Row gap="xs" align="center" wrap>
                                    {meta ? (
                                        <Text role="caption" tone="muted">
                                            {meta}
                                        </Text>
                                    ) : null}
                                    {downloading ? <Spinner size="sm" /> : null}
                                    {state === 'loaded' && !remote ? <StatusDot tone="success" solid label={t('modelStatus.state.loaded')} /> : null}
                                </Row>
                            ) : null}
                        </View>
                    </Pressable>
                    <View style={{ position: 'absolute', top: space.md, end: 0 }}>
                        <FirstLine role="ui" markHeight={PRESSABLE_MIN_SIZE}>
                            <IconButton icon={Info} size="sm" scaled label={t('modelMenu.aboutModel', { name })} onPress={() => setInfoRow(infoRow === m.id ? null : m.id)} testID={`model-info-${m.id}`} />
                        </FirstLine>
                    </View>
                </View>
                {infoRow === m.id ? (
                    <Stack gap="xs" testID={`model-facts-${m.id}`}>
                        {modelDetails(m, remote, t).map((d) => (
                            <Text key={d} role="caption" tone="secondary">
                                {d}
                            </Text>
                        ))}
                        {m.placement?.warning ? (
                            <Text role="caption" tone="warning">
                                {m.placement.warning}
                            </Text>
                        ) : null}
                        <Text role="caption" tone="muted">
                            <Ltr>{m.id}</Ltr>
                        </Text>
                    </Stack>
                ) : null}
                {provider ? (
                    <Presence show={held || (picked && !!m.provider_missing)} kind="height">
                        {goneNotice(provider, name, `model-gone-${m.id}`, held && !picked ? () => {
                            onPickAfterDownload(null);
                            chooseCloud(m.id, name, provider, true);
                        } : undefined)}
                    </Presence>
                ) : null}
                {askDownload?.at === 'row' && askDownload.model.id === m.id ? downloadNotice(m, askDownload.pick) : null}
                {provider && askCloud?.at === 'row' && askCloud.model === m.id && askCloud.provider.id === provider.id ? cloudNotice(askCloud, name, !!m.provider_missing) : null}
            </Stack>
        );
    };

    /** The line under a mode's name: its chat model, or what stands in the way of using it. */
    const modeState = (mode: RunModeId): { text: string; warning: boolean; percent?: number } | null => {
        const chat = chatOf(mode);
        const name = chat?.display_name ?? null;
        if (active?.lost && !queued && mode === currentMode) return { text: `${lostModelShort(t, active.lost)} · ${isolate(active.lost.name, 'ltr')}`, warning: true };
        if (mode !== 'local') {
            const own = providersIn(mode);
            if (own.some((p) => p.blocked)) return { text: t('settings.privacy.localOnlyBlocked'), warning: true };
            if (providers && !own.some((p) => p.configured)) {
                if (mode === 'gateway') return { text: t('runMode.gatewayNotConnected'), warning: currentMode === 'gateway' };
                // A key that found no models was rejected, or the provider is listing none.
                const keyed = own.some((p) => p.key_source);
                return { text: t(keyed ? 'runMode.keyNotWorking' : 'runMode.needsKey'), warning: keyed || currentMode === 'cloud' };
            }
            if (name && chatGone(mode)) return { text: `${isolate(name, 'ltr')} · ${t('modelMenu.providerUnavailable')}`, warning: true };
            return name ? { text: name, warning: false } : null;
        }
        const hit = listedLocal(chat?.model);
        if (name && hit && isDownloading(hit)) {
            const percent = Math.round(hit.download_progress?.percent ?? 0);
            return { text: t('modelMenu.downloading', { percent }), warning: false, percent };
        }
        if (name && hit && modelState(hit) === 'not_downloaded') return { text: t('runMode.notDownloaded', { name }), warning: true };
        if (name && hit?.tight) return { text: t('runMode.tight', { name }), warning: true };
        return name ? { text: name, warning: false } : null;
    };

    const picked = useRef(false);
    const ready = !!modes.data && !!providers && (initialPick !== 'local' || !!local.data);
    useEffect(() => {
        if (!open || !initialPick || !ready || picked.current) return;
        picked.current = true;
        pickMode(initialPick);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, initialPick, ready]);

    const firstToDownload = (list: ProviderModel[]) => list.find((m) => !sameModel(current, m.id) && (modelState(m) === 'not_downloaded' || isDownloading(m)));
    // The models on this PC first; to download, the verified ones before the rest.
    const rank = (m: ProviderModel) => (sameModel(current, m.id) || (modelState(m) !== 'not_downloaded' && !isDownloading(m)) ? 0 : m.support === 'verified' ? 1 : 2);
    const ordered = [...localModels].sort((a, b) => rank(a) - rank(b));
    const firstDownload = firstToDownload(ordered);
    const unavailable = (local.data?.models ?? []).filter((m) => m.available === false).length;
    const toSettings = (provider?: string) => {
        onClose();
        openSettings('model', undefined, undefined, undefined, provider);
    };
    const cloudChat = chatOf('cloud')?.model;
    const kept = (id: string) => sameModel(current, id) || (!!cloudChat && sameListedModel(cloudChat, id));
    // The one in use first.
    const shownIn = (mode: RunModeId) =>
        providersIn(mode)
            .filter(shownInPhoneMenus)
            .sort((a, b) => Number(b.id === active?.provider) - Number(a.id === active?.provider));
    const shownModes = RUN_MODES.filter((mode) => modeShown(mode, providers ?? [], activeMode === 'gateway' ? 'gateway' : currentMode));

    const topError = modesError ?? providersError;
    const pcPart = pcMissing ? 'noPc' : away ? 'away' : 'pc';
    const modeRow = (mode: RunModeId) => {
        const state = modeState(mode);
        const name = t(`runMode.${mode}`);
        const chat = chatOf(mode);
        const askHere = askDownload?.at === 'mode' && mode === 'local' ? askDownload : null;
        const consentHere = askCloud?.at === 'mode' && askCloud.mode === mode ? askCloud : null;
        const switchingMode = change.isPending && change.variables?.mode === mode;
        const goneHere = askGone?.at === 'mode' && askGone.mode === mode && currentMode !== mode ? providersIn(mode).find((p) => p.id === askGone.provider) : undefined;
        const spendHere = mode === (activeMode === 'gateway' ? 'gateway' : 'cloud') && !!spendLine;
        // The open list's own check stands for the selection, so the header draws none.
        const localHolds: Holds = localError || !ordered.some((m) => sameModel(current, m.id)) ? null : sameModel(current, ordered[0]?.id) ? 'first' : 'shown';
        const holds = mode === 'local' ? [localHolds] : shownIn(mode).map((p) => listHolds[p.id] ?? null);
        const listChecks = expanded[mode] && holds.some(Boolean);
        // Nothing between the header and the selected row (a Cloud provider's name is): their fills join.
        const joined = expanded[mode] && currentMode === mode && mode !== 'cloud' && holds[0] === 'first' && !spendHere && state?.percent === undefined && !askHere && !consentHere && !goneHere;
        // A failure the top of the sheet already says is not repeated in the list.
        const localSaid = !!topError && !!localError && describeHttpFailure(topError, t).text === describeHttpFailure(localError, t).text;
        return (
            <Stack key={mode} gap="xs" testID={`run-mode-${mode}`}>
                <View style={{ marginHorizontal: -space.lg }}>
                    <ListRow
                        title={name}
                        subtitle={t(`runMode.${mode}Note`)}
                        subtitleLines={3}
                        detail={state?.text}
                        detailTone={state?.warning ? 'warning' : 'secondary'}
                        leading={<Icon icon={MODE_ICONS[mode]} size="sm" color={hueColor(colors, PLACE_HUES[mode])} scaled />}
                        accessory={switchingMode ? <Spinner size="sm" /> : currentMode === mode && !listChecks ? <Icon icon={Check} size="sm" tone="accent" scaled /> : undefined}
                        // The chevron rides in the row, so the selected fill runs under it too.
                        trailing={
                            // Its target reaches the sheet's edge, so the glyph lines up with the content's end.
                            <View style={{ marginEnd: -space.lg }}>
                                <IconButton
                                    icon={expanded[mode] ? ChevronDown : ChevronRight}
                                    size="sm"
                                    label={t(`runMode.showModels.${mode}`)}
                                    onPress={() => setExpanded((x) => ({ ...x, [mode]: !x[mode] }))}
                                    scaled
                                    testID={`run-mode-expand-${mode}`}
                                />
                            </View>
                        }
                        selected={currentMode === mode}
                        onPress={busy ? undefined : () => pickMode(mode)}
                        testID={`run-mode-row-${mode}`}
                    />
                </View>
                {spendHere ? (
                    <View style={{ paddingStart: indent }}>
                        <Text role="caption" tone="secondary" testID="run-mode-spend">{spendLine}</Text>
                    </View>
                ) : null}
                {state?.percent !== undefined ? <ProgressLine value={state.percent / 100} accessibilityLabel={state.text} /> : null}
                {askHere ? downloadNotice(askHere.model, askHere.pick) : null}
                {consentHere && chat ? cloudNotice(consentHere, chat.display_name) : null}
                {mode !== 'local' ? (
                    <Presence show={!!goneHere} kind="height">
                        {goneHere && chat ? goneNotice(goneHere, chat.display_name, `mode-gone-${mode}`, () => pickMode(mode, true)) : null}
                    </Presence>
                ) : null}
                {expanded[mode] ? (
                    <View style={{ paddingStart: indent, marginTop: joined ? -space.xs : 0 }} testID={joined ? `run-mode-joined-${mode}` : undefined}>
                        <Stack gap="sm" testID={`run-mode-models-${mode}`}>
                            {mode === 'local' ? (
                                <>
                                    {localError ? (localSaid ? null : <ReadFailed error={localError} />) : local.isPending ? <ModelsWait open={open} /> : null}
                                    {local.isSuccess && localModels.length === 0 ? (
                                        <Text role="caption" tone="secondary">
                                            {t('modelMenu.noModels')}
                                        </Text>
                                    ) : null}
                                    {ordered.map((m) => (
                                        <Stack key={m.id} gap="xs">
                                            {m === firstDownload ? (
                                                <Text role="caption" tone="muted">
                                                    {t('modelMenu.availableToDownload')}
                                                </Text>
                                            ) : null}
                                            {row(m, null)}
                                        </Stack>
                                    ))}
                                    {unavailable > 0 ? (
                                        <View style={{ marginHorizontal: -space.lg }}>
                                            <ListRow title={t.plural('modelMenu.unavailable', unavailable)} subtitleLines={2} onPress={() => toSettings()} testID="model-menu-unavailable" />
                                        </View>
                                    ) : null}
                                </>
                            ) : providerList.isPending ? (
                                <ModelsWait open={open} />
                            ) : (
                                shownIn(mode).map((p, i, all) => (
                                    <CloudGroup
                                        key={p.id}
                                        provider={p}
                                        heading={mode === 'cloud'}
                                        open={open && expanded[mode]}
                                        row={row}
                                        showAll={showAll}
                                        onShowAll={() => setShowAll(true)}
                                        kept={kept}
                                        toSettings={toSettings}
                                        onFailure={onListFailure}
                                        inUse={(id) => sameModel(current, id)}
                                        onHolds={onListHolds}
                                        saidAlready={(text) =>
                                            [topError, localError].some((e) => !!e && describeHttpFailure(e, t).text === text) || all.slice(0, i).some((other) => listFailures[other.id] === text)
                                        }
                                    />
                                ))
                            )}
                        </Stack>
                    </View>
                ) : null}
            </Stack>
        );
    };

    return (
        <Sheet open={open} onClose={finish} title={t('runMode.menuLabel')} scrollTestID="run-mode-sheet-scroll" footer={<Button variant="secondary" full label={t('modelMenu.cancel')} onPress={finish} />}>
            <Stack gap="sm">
                {queued ? (
                    <Text role="caption" tone="secondary" testID="model-menu-queued">
                        {t('modelChip.queuedTitle', { model: isolate(queued.name, 'ltr') })}
                    </Text>
                ) : turnRunning ? (
                    // With a model queued, the queued line above says it; this would repeat half of it.
                    <Text role="caption" tone="secondary">
                        {active?.model ? t('modelMenu.keepsModel', { model: active.display_name || active.model }) : t('modelMenu.keepsItsModel')}
                    </Text>
                ) : null}
                {switchError ? <Notice tone="danger" message={switchError.message} detail={switchError.detail} onDismiss={() => onSwitchError(null)} dismissLabel={t('modelChip.switchFailed')} testID="run-mode-switch-error" /> : null}
                <Presence show={isLost(active) && !queued && !onPhone}>{isLost(active) && !queued && !onPhone ? <LostModelNotice active={active} onUse={onClose} testID="run-mode-lost" /> : null}</Presence>
                {error ? <Notice tone="danger" message={error.text} detail={error.detail} testID="run-mode-error" /> : null}
                {phoneShown && phone ? (
                    <>
                        <PhoneModelGroup current={phone.current} onChoose={phone.onChoose} />
                        <Divider />
                    </>
                ) : null}
                <Swap keyed={pcPart}>
                    <Stack gap="sm">
                        {pcPart === 'noPc' ? (
                            <Text role="caption" tone="secondary" testID="run-mode-no-pc">
                                {t('mobileApp.noPc.needs')}
                            </Text>
                        ) : pcPart === 'away' ? (
                            <Stack gap="xs" testID="run-mode-away">
                                <Text role="label" weight="semibold">
                                    {t('mobileApp.unreachable.title', { pc })}
                                </Text>
                                <Text role="caption" tone="secondary">
                                    {t(hasTailnetRoute(connection) ? 'mobileApp.unreachable.bodyTailscale' : 'mobileApp.unreachable.body')}
                                </Text>
                            </Stack>
                        ) : (
                            <>
                                {topError ? <ReadFailed error={topError} testID="run-mode-load-error" /> : null}
                                {modes.data ? (
                                    <View accessibilityRole="list" accessibilityLabel={t('runMode.menuLabel')}>
                                        <Stack gap="sm">{shownModes.map(modeRow)}</Stack>
                                    </View>
                                ) : topError ? null : (
                                    <ModelsWait open={open} />
                                )}
                            </>
                        )}
                    </Stack>
                </Swap>
                <Divider />
                <View style={{ marginHorizontal: -space.lg }}>
                    <ListRow
                        title={t('runMode.customizeMenu')}
                        subtitle={t('runMode.customizeNote')}
                        subtitleLines={2}
                        leading={<Icon icon={SlidersHorizontal} size="sm" tone="secondary" scaled />}
                        onPress={() => {
                            onClose();
                            openSettings('mode');
                        }}
                        testID="run-mode-customize"
                    />
                </View>
                {sheet}
            </Stack>
        </Sheet>
    );
}
