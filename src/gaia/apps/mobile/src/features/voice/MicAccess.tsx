// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

import { useT } from '@/i18n/useT';
import { Button, Icon, Row, Screen, Stack, Text, FirstLine } from '@/ui';
import { CircleAlert, House, Mic } from '@/ui/icons';

type Os = 'ios' | 'android';

const osOf = (): Os => (Platform.OS === 'android' ? 'android' : 'ios');

/** Design's explainer before the system's microphone prompt: Continue raises the prompt. */
export function MicExplainer({ onContinue, onNotNow, busy, os = osOf() }: { onContinue: () => void; onNotNow: () => void; busy?: boolean; os?: Os }) {
    const t = useT();
    return (
        <Screen
            width="flow"
            banner={null}
            scroll
            footer={
                <Stack gap="sm">
                    <Button variant="primary" label={t('mobileApp.mic.continue')} onPress={onContinue} busy={busy} full testID="mic-continue" />
                    <Button variant="secondary" label={t('setup.again.notNow')} onPress={onNotNow} disabled={busy} full testID="mic-not-now" />
                </Stack>
            }
        >
            <Stack flex={1} gap="lg" padding="xl" justify="center" width="100%" testID="mic-explainer">
                <Stack align="center">
                    <Icon icon={Mic} size="xl" tone="accent" />
                </Stack>
                <Text role="title" weight="semibold" align="center">
                    {t('mobileApp.mic.title')}
                </Text>
                <Text role="body" tone="secondary" align="center">
                    {t('mobileApp.mic.body')}
                </Text>
                <Row gap="sm" align="start">
                    <FirstLine>
                        <Icon icon={House} size="md" tone="muted" />
                    </FirstLine>
                    <Stack flex={1}>
                        <Text role="body" tone="muted">
                            {t('mobileApp.mic.privacy')}
                        </Text>
                    </Stack>
                </Row>
                <Text role="body" tone="muted" align="center">
                    {t(os === 'android' ? 'mobileApp.mic.nextAndroid' : 'mobileApp.mic.nextIos')}
                </Text>
            </Stack>
        </Screen>
    );
}

/** In place of the voice error card and the dictation start when the permission is off for good; Settings is the only way out. */
export function MicDeniedCard({ onOpenSettings, onNotNow, os = osOf() }: { onOpenSettings: () => void; onNotNow: () => void; os?: Os }) {
    const t = useT();
    return (
        <Screen width="flow" banner={null} scroll>
            <Stack flex={1} gap="lg" padding="xl" align="center" justify="center" width="100%" testID="mic-denied">
                <Icon icon={CircleAlert} size="lg" tone="accent" />
                <Text role="title" weight="semibold" align="center">
                    {t('voice.error.mic_denied')}
                </Text>
                <Text role="body" tone="secondary" align="center">
                    {t(os === 'android' ? 'mobileApp.mic.deniedAndroid' : 'mobileApp.mic.deniedIos')}
                </Text>
                <Button variant="primary" label={t('mobileApp.localNetwork.openSettings')} onPress={onOpenSettings} full testID="mic-settings" />
                <Button variant="secondary" label={t('setup.again.notNow')} onPress={onNotNow} full testID="mic-denied-not-now" />
            </Stack>
        </Screen>
    );
}
