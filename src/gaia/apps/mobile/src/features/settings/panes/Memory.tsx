// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';

import { GaiaApiError } from '@/api/errors';
import { useAgentLineup, useHarness, useIsFastAgent, useMemorySettings, useUpdateMemorySettings } from '@/data';
import { useReadError } from '@/features/states/WaitsForPc';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { Card, Notice, SmallButton, Stack, Switch, Text, Presence } from '@/ui';

import { openSettings } from '../openSettings';
import { SettingsAnchor } from '../targets';
import { FastAgentNotice } from './FastAgentNotice';
import MemoryEmbedder from './MemoryEmbedder';
import MemorySummary from './MemorySummary';
import { useNeedsPc } from '@/features/states/useNeedsPc';

/** Memory on or off, and the way into the Memory screen. */
export default function Memory() {
    const pc = useNeedsPc();
    const t = useT();
    const router = useRouter();
    const settings = useMemorySettings();
    const update = useUpdateMemorySettings();
    const fast = useIsFastAgent();
    // The one agent searches chat memory by words; on an older PC only Fast and light does, and its notice says more.
    const oneAgent = useAgentLineup(false) === 'one';
    const readError = useReadError(settings.error);
    const error = update.error ?? readError;
    const refused = error instanceof GaiaApiError && error.status === 403;
    // Only the notice depends on it; the memory switch's own state still loads.
    const offInFeatures = useHarness().data?.parts.memory === false;

    return (
        <Stack gap="lg" padding="lg">
            <Text role="body" tone="secondary">
                {t('mobileApp.settings.memory.lede')}
            </Text>
            {offInFeatures ? (
                <Presence show kind="height">
                    <Notice
                        tone="info"
                        role="status"
                        message={t('settings.memory.offInFeatures')}
                        action={{ label: t('settings.memory.openFeatures'), onPress: () => openSettings('features', undefined, 'memory') }}
                        testID="memory-off-in-features"
                    />
                </Presence>
            ) : null}
            <Presence show={fast} kind="height">
                <FastAgentNotice message="settings.memory.fastAgentNotice" from="memory" testID="memory-fast-agent" />
            </Presence>
            <Presence show={oneAgent} kind="height">
                <Notice tone="info" role="status" message={t('settings.memory.searchNotice')} testID="memory-search-notice" />
            </Presence>
            <SettingsAnchor name="remember">
                <Card>
                    <Stack gap="md">
                        <Switch locked={pc}
                            label={t('settings.memory.remember')}
                            value={settings.data?.memory_enabled ?? false}
                            disabled={!settings.data || update.isPending || offInFeatures}
                            onValueChange={(on) => update.mutate({ memory_enabled: on })}
                            testID="memory-remember"
                        />
                        {refused ? (
                            <Presence show kind="height"><Notice tone="info" message={t('mobileApp.settings.pcOnly')} testID="memory-pc-only" /></Presence>
                        ) : error ? (
                            <Presence show kind="height"><Notice tone="danger" message={describeHttpFailure(error, t).text} detail={describeHttpFailure(error, t).detail} testID="memory-error" /></Presence>
                        ) : null}
                        <Stack gap="sm">
                            <Text role="label" tone="muted">
                                {t('settings.memory.dashboardHint')}
                            </Text>
                            <SmallButton variant="plain" label={t.bare('settings.memory.dashboard')} accessibilityLabel={t('settings.memory.dashboard')} onPress={() => router.push('/memory')} testID="memory-open-dashboard" />
                        </Stack>
                    </Stack>
                </Card>
            </SettingsAnchor>
            <Presence show={!fast} kind="height">
                <SettingsAnchor name="summarize">
                    <Card>
                        <MemorySummary />
                    </Card>
                </SettingsAnchor>
            </Presence>
            <Presence show={!fast} kind="height">
                <SettingsAnchor name="embedder">
                    <Card>
                        <MemoryEmbedder />
                    </Card>
                </SettingsAnchor>
            </Presence>
        </Stack>
    );
}
