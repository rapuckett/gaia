// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef } from 'react';
import type { ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

import { translateDraw } from '@webui/i18n/registry';

import { leaveSettings } from '@/features/nav/settingsReturn';
import { NeedsPcPage, usePcMissing } from '@/features/pairing/NeedsPc';
import { PageReads, ShownAsOf } from '@/features/states/ShownAsOf';
import { useT } from '@/i18n/useT';
import { Button, ErrorState, IconButton, NUMBER_PAD_DONE_BAR_FOOTPRINT, Screen, Stack } from '@/ui';
import { ArrowLeft, X } from '@/ui/icons';

import { isSectionId, SETTINGS_SECTIONS, type SectionId } from './sections';
import { rememberSection } from './lastSection';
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
                onPress={() => router.replace({ pathname: '/settings/[section]', params: { section: from, inside: '1' } })}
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
    const params = useLocalSearchParams<{ section: string; target?: string; from?: string; provider?: string; inside?: string; crash?: string }>();

    // Skills is reached from the menu, chats and links alike; Back always lands on the list, where Abilities holds it.
    const goBack = () => {
        if (params.section === 'skills') {
            rememberSection('skills');
            router.dismissTo('/settings');
        } else if (router.canGoBack()) router.back();
        else router.replace('/settings');
    };
    if (!isSectionId(params.section)) {
        return (
            <Screen header={<SettingsHeader title={translateDraw(t.locale, 'settings.title')} backLabel={t('setup.back')} onBack={goBack} />}>
                <ErrorState title={t('errorBoundary.title')} message={String(params.section)} />
            </Screen>
        );
    }

    const section = params.section;
    const Pane = CRASH_ENABLED && params.crash === '1' ? Crash : SETTINGS_SECTIONS[section].pane;
    const from = isSectionId(params.from) ? params.from : null;
    // The list goes back under this section first, so a later visit doesn't land on it.
    const close = () => {
        if (router.canDismiss()) router.dismissAll();
        leaveSettings(router);
    };
    const header = (
        <>
            <SettingsHeader
                title={translateDraw(t.locale, SETTINGS_SECTIONS[section].titleKey)}
                backLabel={t('setup.back')}
                onBack={goBack}
                end={params.inside ? null : <IconButton icon={X} label={t('settings.close')} onPress={close} testID="settings-section-close" />}
            />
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
                    {SETTINGS_SECTIONS[section].local ? (
                        <Pane provider={params.provider} />
                    ) : (
                        <PageReads>
                            <ShownAsOf />
                            <Pane provider={params.provider} />
                        </PageReads>
                    )}
                </SectionErrorBoundary>
            </SettingsTargets>
        </Screen>
    );
}
