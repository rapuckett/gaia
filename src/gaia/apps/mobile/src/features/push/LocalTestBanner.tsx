// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { Linking } from 'react-native';

import { describeErrorWith, useT } from '@/i18n/useT';
import { Button, Notice, Presence, Stack, Text } from '@/ui';
import { Bell } from '@/ui/icons';


export const TEST_SENT_MS = 5_000;

type Outcome = { kind: 'sent' } | { kind: 'off' } | { kind: 'failed'; error: unknown } | null;

export interface LocalTestBannerViewProps {
    outcome: Outcome;
    busy: boolean;
    onTest: () => void;
    onOpenSettings: () => void;
}

/** "Show a test banner on this phone": checks the phone's own banners, never alerts sent from the PC. */
export function LocalTestBannerView({ outcome, busy, onTest, onOpenSettings }: LocalTestBannerViewProps) {
    const t = useT();
    return (
        <Stack gap="sm">
            <Button icon={Bell} label={t('mobileApp.notify.testLocal')} onPress={onTest} busy={busy} testID="notify-test-local" />
            <Text role="label" tone="muted">
                {t('mobileApp.notify.testLocal.help')}
            </Text>
            <Presence show={outcome?.kind === 'sent'} kind="height">
                <Text role="label" tone="secondary" testID="notify-test-sent">
                    {t('mobileApp.notify.testSent')}
                </Text>
            </Presence>
            <Presence show={outcome?.kind === 'off'} kind="height">
                <Notice
                    tone="warning"
                    message={t('mobileApp.notify.testOff')}
                    action={{ label: t('mobileApp.notify.openPhoneSettings'), onPress: onOpenSettings }}
                    testID="notify-test-off"
                />
            </Presence>
            <Presence show={outcome?.kind === 'failed'} kind="height">
                <Notice
                    tone="danger"
                    message={outcome?.kind === 'failed' ? t.compose((say) => say('mobileApp.notify.testFailed', { error: describeErrorWith(outcome.error, say) })) : ''}
                    testID="notify-test-failed"
                />
            </Presence>
        </Stack>
    );
}

export function LocalTestBanner() {
    const t = useT();
    const [outcome, setOutcome] = useState<Outcome>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (outcome?.kind !== 'sent') return;
        const timer = setTimeout(() => setOutcome(null), TEST_SENT_MS);
        return () => clearTimeout(timer);
    }, [outcome]);

    const test = async () => {
        setBusy(true);
        setOutcome(null);
        try {
            // Loaded on tap: expo-notifications has no native module in the settings screens' tests and previews.
            /* eslint-disable @typescript-eslint/no-require-imports */
            const { refreshPermission } = require('./pushService') as typeof import('./pushService');
            const { showTestBanner } = require('./testBanner') as typeof import('./testBanner');
            /* eslint-enable @typescript-eslint/no-require-imports */
            if ((await refreshPermission()) !== 'granted') {
                setOutcome({ kind: 'off' });
                return;
            }
            await showTestBanner(t('mobileApp.notify.testBody'));
            setOutcome({ kind: 'sent' });
        } catch (error) {
            console.error("Couldn't show the test banner", error);
            setOutcome({ kind: 'failed', error });
        } finally {
            setBusy(false);
        }
    };

    return (
        <LocalTestBannerView
            outcome={outcome}
            busy={busy}
            onTest={() => void test()}
            onOpenSettings={() => {
                Linking.openSettings().catch((error: unknown) => console.error("Couldn't open this app's page in the phone's Settings", error));
            }}
        />
    );
}
