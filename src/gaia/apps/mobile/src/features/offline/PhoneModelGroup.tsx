// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { isolate } from '@webui/i18n/registry';

import { useColumnIndent } from '@/features/composer/sheetColumn';
import { useT } from '@/i18n/useT';
import { FirstLine, Icon, Notice, Presence, Pressable, ProgressLine, Row, SmallButton, Stack, Text, useTheme } from '@/ui';
import { Check, Smartphone } from '@/ui/icons';

import { fitReason, modelFit } from './deviceFit';
import { downloadNotice } from './downloadNotify';
import { size, statusLine } from './downloadText';
import { EarlyBadge, ON_DEVICE_EARLY } from './early';
import { OFFLINE_MODELS, offeredModelKeys, type OfflineModelKey } from './modelFiles';
import { useOfflineStore } from './offlineStore';
import { SmallWithdrawnNotice } from './SmallWithdrawnNotice';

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
 * Where none fits and none has a download, one line says so instead of a refused row per model.
 */
export function PhoneModelGroup({ current, onChoose, early, keys = offeredModelKeys() }: PhoneModelGroupProps) {
    const t = useT();
    const { colors, space } = useTheme();
    const indent = useColumnIndent();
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

    const nothing = noneFit && keys.every((key) => (models[key].download?.phase ?? 'none') === 'none');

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
        const meta = ready
            ? t('mobileApp.models.phone.onPhone', { size: size(download?.totalBytes || model.bytes) })
            : refusal
              ? refusal
              : phase === 'none'
                ? t('mobileApp.models.phone.notDownloaded', { size: size(model.bytes) })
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginStart: -(space.lg + indent), marginEnd: -space.lg, paddingEnd: space.lg, backgroundColor: picked ? colors.bgActive : 'transparent' }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Pressable
                            onPress={onPress}
                            disabled={!onPress}
                            aria-selected={picked}
                            accessibilityLabel={[model.name, showEarly ? t('mobileApp.models.earlyLabel') : null, meta].filter(Boolean).join(', ')}
                            testID={`phone-model-row-${key}`}
                        >
                            <View style={{ paddingStart: space.lg + indent, paddingVertical: space.sm, minHeight: 48 }}>
                                <Row gap="md" align="start">
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Row gap="xs" align="center" wrap>
                                            <Text role="ui" weight={picked ? 'semibold' : 'medium'} tone={refusal ? 'muted' : undefined} numberOfLines={2}>
                                                {model.name}
                                            </Text>
                                            <EarlyBadge early={showEarly} />
                                        </Row>
                                    </View>
                                    {picked ? (
                                        <FirstLine role="ui">
                                            <Icon icon={Check} size="sm" tone="accent" scaled />
                                        </FirstLine>
                                    ) : null}
                                </Row>
                                {meta ? (
                                    <Text role="caption" tone={metaTone} testID={`phone-model-meta-${key}`}>
                                        {meta}
                                    </Text>
                                ) : null}
                            </View>
                        </Pressable>
                    </View>
                    {action}
                </View>
                {phase === 'downloading' && !stalled ? (
                    <Presence show kind="height">
                        <ProgressLine value={percent / 100} accessibilityLabel={meta ?? ''} />
                    </Presence>
                ) : null}
                {hint === key ? (
                    <Presence show kind="height">
                        <Text role="caption" tone="secondary" testID={`phone-model-hint-${key}`}>
                            {t('mobileApp.models.phone.downloadFirst', { name })}
                        </Text>
                    </Presence>
                ) : null}
            </Stack>
        );
    };

    return (
        <Stack gap="xs" testID="phone-model-group">
            <Row gap="md" align="start">
                <FirstLine role="label">
                    <Icon icon={Smartphone} size="sm" tone="secondary" scaled />
                </FirstLine>
                <Text role="label" weight="semibold" tone="secondary" accessibilityRole="header">
                    {t('mobileApp.offline.where')}
                </Text>
            </Row>
            <View style={{ paddingStart: indent }}>
                <Stack gap="xs">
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
                    {nothing ? null : keys.map(row)}
                    {keys.includes('small') ? null : <SmallWithdrawnNotice />}
                    {pressed && storeError ? (
                        <Presence show kind="height">
                            <Notice tone="danger" message={t('mobileApp.offline.failed', { reason: isolate(storeError, 'ltr') })} testID="phone-model-error" />
                        </Presence>
                    ) : null}
                </Stack>
            </View>
        </Stack>
    );
}
