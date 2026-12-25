// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Linking } from 'react-native';

import { openPairing } from '@/features/voice/pairRoute';
import { useT } from '@/i18n/useT';
import { useInDemo } from '@/state/demo';
import { Button, Card, Notice, Stack, Text } from '@/ui';

import { pushAvailable } from './pushConfig';
import { pushRowState, usePushStore, type PushRowState } from './pushStore';

export interface PushSettingsRowViewProps {
    /** `demo`: there is no PC to send anything, so nothing is asked for. */
    state: PushRowState | 'demo';
    /** A paired PC's own words for refusing this phone's registration; shown as is, under our sentence. */
    refusal?: string | null;
    onTurnOn: () => void;
    onOpenSettings: () => void;
    onPair: () => void;
}

/** "Notifications on this phone", in its four states, plus a build that has no push. */
export function PushSettingsRowView({ state, refusal, onTurnOn, onOpenSettings, onPair }: PushSettingsRowViewProps) {
    const t = useT();
    return (
        <Card testID={`push-row-${state}`}>
            <Stack gap="sm">
                <Text role="ui" weight="semibold" accessibilityRole="header">
                    {t('mobileApp.push.row.title')}
                </Text>
                {state === 'unreachable' ? (
                    <Notice tone="warning" message={t('mobileApp.push.row.unreachable')} />
                ) : (
                    <Text role="label" tone="secondary">
                        {t(
                            state === 'unavailable'
                                ? 'mobileApp.push.row.unavailable'
                                : state === 'on'
                                  ? 'mobileApp.push.row.on'
                                  : state === 'blocked'
                                    ? 'mobileApp.push.row.blocked'
                                    : state === 'demo'
                                      ? 'mobileApp.push.row.demo'
                                      : 'mobileApp.push.row.off',
                        )}
                    </Text>
                )}
                {state === 'on' && refusal != null ? (
                    <Notice tone="danger" message={t('mobileApp.push.row.pcRefused')} detail={refusal || undefined} testID="push-row-pc-refused" />
                ) : null}
                {state === 'not_asked' ? (
                    <Button variant="primary" label={t('mobileApp.push.ask.allow')} onPress={onTurnOn} testID="push-row-turn-on" />
                ) : null}
                {state === 'blocked' ? (
                    <Button label={t('mobileApp.push.row.openSettings')} onPress={onOpenSettings} testID="push-row-open-settings" />
                ) : null}
                {state === 'demo' ? <Button label={t('mobileApp.demo.pair')} onPress={onPair} testID="push-row-pair" /> : null}
            </Stack>
        </Card>
    );
}

export function PushSettingsRow() {
    const permission = usePushStore((s) => s.permission);
    const relay = usePushStore((s) => s.relay);
    const refusal = usePushStore((s) => s.refusal);
    const openExplainer = usePushStore((s) => s.openExplainer);
    const demo = useInDemo();
    return (
        <PushSettingsRowView
            state={demo ? 'demo' : pushRowState(pushAvailable(), permission, relay)}
            refusal={refusal}
            onTurnOn={() => openExplainer(false)}
            onOpenSettings={() => {
                Linking.openSettings().catch((error: unknown) => console.error("Couldn't open this app's page in the phone's Settings", error));
            }}
            onPair={() => void openPairing()}
        />
    );
}
