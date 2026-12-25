// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { middleTruncate } from '@webui/utils/format';

import { useSettings } from '@/data';
import { PcLoading, useReadError } from '@/features/states/WaitsForPc';
import { technicalDetail, useT } from '@/i18n/useT';
import { Card, Disclosure, Ltr, Notice, Stack, Text } from '@/ui';

import { isPcRefusal, PcOnlyNotice } from '../../PcOnlyNotice';
import { SettingsAnchor } from '../../targets';
import { CustomModel } from './CustomModel';
import { RawDetails } from './errors';
import { LemonadeTarget } from './LemonadeTarget';
import { ModelServerPanel } from './ModelServerPanel';

/** A collapsed card with an optional hint under its title; the body mounts when opened. */
function SettingCard({ title, hint, open, onToggle, trailing, testID, children }: {
    title: string;
    hint?: ReactNode;
    open: boolean;
    onToggle: () => void;
    trailing?: ReactNode;
    testID: string;
    children: ReactNode;
}) {
    return (
        <Card padding="lg" testID={testID}>
            <Stack gap="md">
                <Stack gap="xs">
                    <Disclosure title={title} open={open} onToggle={onToggle} trailing={trailing} headerTestID={`${testID}-toggle`} />
                    {hint ? <Text role="caption" tone="muted">{hint}</Text> : null}
                </Stack>
                {open ? children : null}
            </Stack>
        </Card>
    );
}

/** The model server's address, backend and choice, and the custom model ID. */
export function ServerControlsSlot() {
    return (
        <>
            <ModelServerCard />
            <CustomModelCard />
        </>
    );
}

function ModelServerCard() {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <SettingsAnchor name="model-server" onTarget={() => setOpen(true)}>
            <SettingCard
                title={t('settings.advanced.serverTitle')}
                hint={t('settings.advanced.serverHint')}
                open={open}
                onToggle={() => setOpen((v) => !v)}
                testID="advanced-model-server"
            >
                <Stack gap="lg">
                    <Stack gap="md">
                        <Text role="title" accessibilityRole="header">{t('settings.advanced.modelServer')}</Text>
                        <ModelServerPanel />
                    </Stack>
                    <LemonadeTarget />
                </Stack>
            </SettingCard>
        </SettingsAnchor>
    );
}

function CustomModelCard() {
    const t = useT();
    const [open, setOpen] = useState(false);
    const settings = useSettings();
    const readError = useReadError(settings.error);
    const saved = settings.data?.custom_model;
    return (
        <SettingsAnchor name="custom-model" onTarget={() => setOpen(true)}>
            <SettingCard
                title={t('settings.advanced.customTitle')}
                hint={saved ? <View accessible accessibilityLabel={saved}><Ltr>{middleTruncate(saved, 64)}</Ltr></View> : t('settings.advanced.customHint')}
                open={open}
                onToggle={() => setOpen((v) => !v)}
                testID="advanced-custom"
            >
                {settings.data ? (
                    <CustomModel settings={settings.data} />
                ) : !readError ? (
                    <PcLoading label={t('settings.loading')} />
                ) : isPcRefusal(settings.error) ? (
                    <PcOnlyNotice testID="advanced-custom-pc-only" />
                ) : (
                    <Stack gap="sm">
                        <Notice tone="warning" message={t('mobileApp.settings.modelActionFailed')} />
                        <RawDetails text={technicalDetail(settings.error)} />
                    </Stack>
                )}
            </SettingCard>
        </SettingsAnchor>
    );
}
