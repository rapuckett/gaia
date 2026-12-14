// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef } from 'react';
import type { ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

import { NeedsPcPage, usePcMissing } from '@/features/pairing/NeedsPc';
import { useT } from '@/i18n/useT';
import { Button, ErrorState, NUMBER_PAD_DONE_BAR_FOOTPRINT, Screen, Stack } from '@/ui';
import { ArrowLeft } from '@/ui/icons';

import { isMovedSection, MOVED_SECTIONS } from './movedSections';
import { isSectionId, SETTINGS_SECTIONS, type SectionId } from './sections';
import { SectionErrorBoundary } from './SectionErrorBoundary';
import { SettingsHeader } from './SettingsHeader';
import { SettingsTargets } from './targets';

// Kept clear under a focused number field: the field gap, the 44 pt Save, a margin and the Done bar with the float above the keyboard.
export const SAVE_CLEARANCE = 16 + 44 + 32 + NUMBER_PAD_DONE_BAR_FOOTPRINT;

// A static web export is not a dev bundle, so the crash demo is also switchable at build time.
const CRASH_ENABLED = __DEV__ || process.env.EXPO_PUBLIC_SETTINGS_CRASH === '1';

function Crash(): never {
    throw new Error('Forced settings crash (?crash=1)');
}

/** The "Back to {section}" link a deep link from another section shows under the header. */
export function BackToSection({ from }: { from: SectionId }) {
    const t = useT();
    const router = useRouter();
    return (
        <Stack paddingX="lg" align="start">
            <Button
                variant="ghost"
                size="sm"
                icon={ArrowLeft}
                label={t.compose((say) => say('settings.backTo', { section: say(SETTINGS_SECTIONS[from].titleKey) }))}
                onPress={() => router.replace({ pathname: '/settings/[section]', params: { section: from } })}
            />
        </Stack>
    );
}

export function SettingsSectionScreen() {
    const t = useT();
    const router = useRouter();
    const queryClient = useQueryClient();
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const pcMissing = usePcMissing();
    const params = useLocalSearchParams<{ section: string; target?: string; from?: string; provider?: string; crash?: string }>();

    const goBack = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
    if (isMovedSection(params.section)) return <Redirect href={MOVED_SECTIONS[params.section]} />;
    if (!isSectionId(params.section)) {
        return (
            <Screen header={<SettingsHeader title={t('settings.title')} backLabel={t('setup.back')} onBack={goBack} />}>
                <ErrorState title={t('errorBoundary.title')} message={String(params.section)} />
            </Screen>
        );
    }

    const section = params.section;
    const Pane = CRASH_ENABLED && params.crash === '1' ? Crash : SETTINGS_SECTIONS[section].pane;
    const from = isSectionId(params.from) ? params.from : null;
    const header = (
        <>
            <SettingsHeader title={t(SETTINGS_SECTIONS[section].titleKey)} backLabel={t('setup.back')} onBack={goBack} />
            {from ? <BackToSection from={from} /> : null}
        </>
    );
    if (pcMissing && !SETTINGS_SECTIONS[section].local) {
        return <NeedsPcPage header={header} width="reading" />;
    }

    return (
        <Screen
            scroll
            keyboard="avoid"
            keyboardOffset={SAVE_CLEARANCE}
            scrollRef={scrollRef}
            scrollTestID="settings-scroll"
            header={header}
        >
            <SettingsTargets key={`${section}:${params.target ?? ''}`} section={section} target={params.target} scrollRef={scrollRef}>
                <SectionErrorBoundary key={section} area={`settings.${section}`} onReload={() => void queryClient.resetQueries()}>
                    <Pane provider={params.provider} />
                </SectionErrorBoundary>
            </SettingsTargets>
        </Screen>
    );
}
