// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { FactList, FirstLine, Icon, Notice, Presence, Pressable, ProgressLine, Row, SmallButton, Stack, Text, useTheme } from '@/ui';
import { Check, Smartphone } from '@/ui/icons';

import { fitReason, modelFit } from './deviceFit';
import { downloadNotice } from './downloadNotify';
import { size, statusLine } from './downloadText';
import { EarlyBadge, ExperimentalBadge, ON_DEVICE_EARLY } from './early';
import { OFFLINE_MODELS, offeredModelKeys, type OfflineModelKey } from './modelFiles';
import { modelFacts, modelNote } from './modelText';
import { useOfflineStore } from './offlineStore';

const ICON_BOX = 16;

export interface PhoneModelGroupProps {
    /** The on-device model the chat or new chat is on; null while it runs on the PC. */
    current: OfflineModelKey | null;
    /** A downloaded model was tapped. */
    onChoose: (key: OfflineModelKey) => void;
    /** Tests only: the "Early" tag's flag. */
    early?: boolean;
    /** The models listed; the offered ones unless told (the eval runner lists every model). */
    keys?: readonly OfflineModelKey[];
}

/**
 * The picker's "On this phone" group: each on-device model as a row. Downloaded is one tap; downloading shows its progress and
 * Pause; one that fits but isn't here offers Download; one this phone can't hold stays listed, disabled, with the reason in numbers.
 */
export function PhoneModelGroup({ current, onChoose, early, keys = offeredModelKeys() }: PhoneModelGroupProps) {
    const t = useT();
    const { colors, space } = useTheme();
    const device = useOfflineStore((s) => s.device);
    const models = useOfflineStore((s) => s.models);
    const storeError = useOfflineStore((s) => s.error);
    const store = useOfflineStore.getState;
    const showEarly = early ?? ON_DEVICE_EARLY;
    // The row whose tap needs a download first; it says so under the row.
    const [hint, setHint] = useState<OfflineModelKey | null>(null);
    // Only a press here shows the store's error, so an older one from elsewhere never lands in the sheet.
    const [pressed, setPressed] = useState(false);
    useEffect(() => {
        store().followDownloads();
    }, [store]);

    const fits = keys.map((key) => modelFit(OFFLINE_MODELS[key], device, models[key].download));
    const noneFit = fits.every((fit) => !fit.ok) && keys.every((key) => models[key].download?.phase !== 'ready');

    const row = (key: OfflineModelKey, index: number) => {
        const model = OFFLINE_MODELS[key];
        const { download, eta, imported, stalled } = models[key];
        const phase = download?.phase ?? 'none';
        const fit = fits[index]!;
        const ready = phase === 'ready' && (fit.ok || fit.kind === 'storage');
        const refusal = ready ? null : fitReason(t, model, fit);
        const name = isolate(model.name, 'ltr');
        const picked = current === key;
        const percent = download && download.totalBytes > 0 ? Math.min(100, Math.floor((download.receivedBytes / download.totalBytes) * 100)) : 0;
        const facts = modelFacts(t, key);
        const note = modelNote(t, key);
        const tag = model.experimental ? t('setup.label.experimental') : showEarly ? t('mobileApp.models.earlyLabel') : null;
        // The bullets say the size; this line is only what has happened to it.
        const meta = ready
            ? t('mobileApp.offline.model.downloaded')
            : refusal
              ? refusal
              : phase === 'none'
                ? null
                : phase === 'downloading' && !stalled
                  ? t('mobileApp.models.phone.downloading', { n: isolate(String(percent), 'ltr') })
                  : (statusLine(download!, eta, t, name, imported, stalled)?.text ?? null);
        const metaTone = refusal ? 'warning' : phase === 'stopped' || stalled ? 'warning' : 'muted';
        const act = (run: () => Promise<void>) => () => {
            setPressed(true);
            setHint(null);
            void run();
        };
        const action =
            refusal || ready ? null : phase === 'none' ? (
                <SmallButton label={t('modelMenu.download')} accessibilityLabel={`${t('modelMenu.download')} ${model.name}`} onPress={act(() => store().startDownload(key, downloadNotice(t, key)))} testID={`phone-model-download-${key}`} />
            ) : phase === 'downloading' && !stalled ? (
                <SmallButton label={t('mobileApp.offline.download.pause')} onPress={act(() => store().pauseDownload(key))} testID={`phone-model-pause-${key}`} />
            ) : phase === 'paused' ? (
                <SmallButton label={t('mobileApp.offline.download.resume')} onPress={act(() => store().startDownload(key, downloadNotice(t, key)))} testID={`phone-model-resume-${key}`} />
            ) : phase === 'stopped' || stalled ? (
                <SmallButton label={t('mobileApp.offline.download.retry')} onPress={act(() => store().retryDownload(key, downloadNotice(t, key)))} testID={`phone-model-retry-${key}`} />
            ) : null;
        const onPress = refusal ? undefined : ready ? () => onChoose(key) : () => setHint(key);
        return (
            <Stack key={key} gap="xs">
                {/* The action sits under the row: beside it, the bullets would wrap. */}
                <View style={{ backgroundColor: picked ? colors.bgActive : 'transparent' }}>
                    <View>
                        <Pressable
                            onPress={onPress}
                            disabled={!onPress}
                            aria-selected={picked}
                            accessibilityLabel={[model.name, tag, note, ...facts.map((f) => `${f.label} ${f.value}`), meta].filter(Boolean).join(', ')}
                            testID={`phone-model-row-${key}`}
                        >
                            <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm, minHeight: 48 }}>
                                <Row gap="md" align="start">
                                    <FirstLine role="ui">
                                        <View style={{ width: ICON_BOX, height: ICON_BOX, alignItems: 'center', justifyContent: 'center' }}>
                                            {picked ? <Icon icon={Check} size="sm" tone="accent" /> : null}
                                        </View>
                                    </FirstLine>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Row gap="xs" align="center" wrap>
                                            <Text role="ui" weight={picked ? 'semibold' : 'medium'} tone={refusal ? 'muted' : undefined} numberOfLines={2}>
                                                {model.name}
                                            </Text>
                                            {model.experimental ? <ExperimentalBadge /> : <EarlyBadge early={showEarly} />}
                                        </Row>
                                        {note ? (
                                            <Text role="caption" tone="muted" testID={`phone-model-note-${key}`}>
                                                {note}
                                            </Text>
                                        ) : null}
                                        <FactList facts={facts} testID={`phone-model-facts-${key}`} />
                                        {meta ? (
                                            <Text role="caption" tone={metaTone} testID={`phone-model-meta-${key}`}>
                                                {meta}
                                            </Text>
                                        ) : null}
                                    </View>
                                </Row>
                            </View>
                        </Pressable>
                    </View>
                    {action ? <View style={{ alignSelf: 'flex-start', marginStart: space.lg + ICON_BOX + space.md, marginBottom: space.xs }}>{action}</View> : null}
                </View>
                {phase === 'downloading' && !stalled ? (
                    <Presence show kind="height">
                        <Stack paddingX="lg">
                            <ProgressLine value={percent / 100} accessibilityLabel={meta ?? ''} />
                        </Stack>
                    </Presence>
                ) : null}
                {hint === key ? (
                    <Presence show kind="height">
                        <Stack paddingX="lg">
                            <Text role="caption" tone="secondary" testID={`phone-model-hint-${key}`}>
                                {t('mobileApp.models.phone.downloadFirst', { name })}
                            </Text>
                        </Stack>
                    </Presence>
                ) : null}
            </Stack>
        );
    };

    return (
        <Stack gap="xs" testID="phone-model-group">
            <Row gap="sm" align="center">
                <Icon icon={Smartphone} size="sm" tone="secondary" />
                <Text role="label" weight="semibold" tone="secondary" accessibilityRole="header">
                    {t('mobileApp.offline.where')}
                </Text>
            </Row>
            {noneFit ? (
                <Text role="caption" tone="muted" testID="phone-model-none-fit">
                    {t('mobileApp.models.phone.noneFit')}
                </Text>
            ) : (
                <>
                    <Text role="caption" tone="secondary">
                        {t('mobileApp.models.phone.lede')}
                    </Text>
                    {!showEarly ? null : (
                        <Text role="caption" tone="muted" testID="phone-model-early-lede">
                            {t('mobileApp.models.phone.earlyLede')}
                        </Text>
                    )}
                </>
            )}
            {keys.map(row)}
            {pressed && storeError ? (
                <Presence show kind="height">
                    <Notice tone="danger" message={t('mobileApp.offline.failed', { reason: isolate(storeError, 'ltr') })} testID="phone-model-error" />
                </Presence>
            ) : null}
        </Stack>
    );
}
