// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';

import { isolate } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { forgetCloudProvider, loadCloudConsent, useCloudConsentStore } from '@/state/cloudConsent';
import { pcOf, useConnectionStore } from '@/state/connection';
import { AnimatedRow, AnimatedRows, Card, Notice, Presence, Row, SmallButton, Stack, Text } from '@/ui';

const NONE: Readonly<Record<string, string>> = {};

/** Settings › Privacy: the providers allowed for the PC in use, each with "Ask again". */
export function AllowedProviders() {
    const pc = pcOf(useConnectionStore((s) => s.connection));
    return pc ? <AllowedList pc={pc} /> : null;
}

export function AllowedList({ pc }: { pc: string }) {
    const t = useT();
    const loaded = useCloudConsentStore((s) => s.loaded);
    const providers = useCloudConsentStore((s) => s.allowed[pc]) ?? NONE;
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        void loadCloudConsent();
    }, []);

    const askAgain = (provider: string) => {
        setFailed(false);
        forgetCloudProvider(pc, provider).catch((err: unknown) => {
            console.error('Could not save that a cloud provider is asked about again', err);
            setFailed(true);
        });
    };
    const rows = Object.entries(providers).sort(([, a], [, b]) => a.localeCompare(b));
    return (
        <Card>
            <Stack gap="sm">
                <Text role="label" weight="medium" accessibilityRole="header">
                    {t('mobileApp.cloudConsent.allowedTitle')}
                </Text>
                {loaded ? (
                    <Text role="caption" tone="secondary">
                        {t(rows.length === 0 ? 'mobileApp.cloudConsent.allowedNone' : 'mobileApp.cloudConsent.allowedLine')}
                    </Text>
                ) : null}
                <AnimatedRows>
                    {rows.map(([id, name]) => (
                        <AnimatedRow key={id}>
                            <Row gap="sm" justify="between" align="center">
                                <Stack flex={1}>
                                    <Text role="label">{isolate(name, 'ltr')}</Text>
                                </Stack>
                                <SmallButton
                                    label={t('mobileApp.cloudConsent.askAgain')}
                                    accessibilityLabel={t('mobileApp.cloudConsent.askAgainFor', { provider: isolate(name, 'ltr') })}
                                    onPress={() => askAgain(id)}
                                />
                            </Row>
                        </AnimatedRow>
                    ))}
                </AnimatedRows>
                <Presence show={failed} kind="height">
                    <Notice tone="danger" message={t('mobileApp.cloudConsent.askAgainFailed')} />
                </Presence>
            </Stack>
        </Card>
    );
}
